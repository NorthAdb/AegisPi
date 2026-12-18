import type { AssistantMessage, AssistantMessageEventStream, ToolCall } from "@earendil-works/pi-ai";
import { createStreamingSecretScanner, type SlotMarkerSpec } from "../../governance/leak-scanner.ts";

type StreamEvent = Parameters<AssistantMessageEventStream["push"]>[0];

function createSecretProjection(markers: readonly SlotMarkerSpec[]) {
  const blocks = new Map<number, { text: string; scanner: ReturnType<typeof createStreamingSecretScanner> }>();
  const completedTools = new Map<number, ToolCall>();
  const completedText = new Map<number, { original: string; redacted: string }>();
  const complete = (value: string) => {
    const scanner = createStreamingSecretScanner(markers);
    return scanner.write(value) + scanner.flush();
  };
  const safeTool = (call: ToolCall, pending: boolean): ToolCall => {
    const project = pending ? (value: string) => createStreamingSecretScanner(markers).write(value) : complete;
    const clean = { ...call, id: project(call.id), name: project(call.name), arguments: {} };
    if (call.thoughtSignature) clean.thoughtSignature = complete(call.thoughtSignature);
    if (call.namespace) clean.namespace = complete(call.namespace);
    if (call.argumentsError) clean.argumentsError = pending ? "Invalid tool arguments" : complete(call.argumentsError);
    if (pending) return clean;
    const containsSecret = (value: unknown): boolean => typeof value === "string" ? complete(value) !== value :
      value !== null && typeof value === "object" &&
        Object.entries(value).some(([key, nested]) => complete(key) !== key || containsSecret(nested));
    if (containsSecret(call.arguments) || clean.id !== call.id || clean.name !== call.name ||
        clean.namespace !== call.namespace) {
      clean.argumentsError = "Tool call blocked by credential boundary";
    } else {
      clean.arguments = structuredClone(call.arguments);
    }
    return clean;
  };
  const safeMessage = (message: AssistantMessage, pending: boolean): AssistantMessage => ({
    ...message,
    ...(message.errorMessage ? { errorMessage: complete(message.errorMessage) } : {}),
    ...(message.responseId ? { responseId: complete(message.responseId) } : {}),
    ...(message.responseModel ? { responseModel: complete(message.responseModel) } : {}),
    ...(message.rawStopReason ? { rawStopReason: complete(message.rawStopReason) } : {}),
    ...(message.diagnostics ? { diagnostics: message.diagnostics.filter((entry) => {
      const text = JSON.stringify(entry);
      return complete(text) === text;
    }) } : {}),
    content: message.content.map((block, index) => {
      if (block.type === "toolCall") return pending && completedTools.has(index) ?
        structuredClone(completedTools.get(index)!) : safeTool(block, pending);
      const original = block.type === "text" ? block.text : block.thinking;
      const buffered = pending ? blocks.get(index)?.text : undefined;
      const cached = pending ? completedText.get(index) : undefined;
      const redacted = buffered ?? (cached?.original === original ? cached.redacted : complete(original));
      if (pending && buffered === undefined && cached?.original !== original) completedText.set(index, { original, redacted });
      if (block.type === "text") return {
        ...block, text: redacted,
        ...(block.textSignature ? { textSignature: complete(block.textSignature) } : {}),
      };
      return {
        ...block, thinking: redacted,
        ...(block.thinkingSignature ? { thinkingSignature: complete(block.thinkingSignature) } : {}),
      };
    }),
  });
  const projectEvent = (event: StreamEvent): StreamEvent => {
    switch (event.type) {
      case "done":
        return { ...event, message: safeMessage(event.message, false) };
      case "error":
        return { ...event, error: safeMessage(event.error, false) };
      case "text_delta":
      case "thinking_delta": {
        let block = blocks.get(event.contentIndex);
        if (!block) {
          block = { text: "", scanner: createStreamingSecretScanner(markers) };
          blocks.set(event.contentIndex, block);
        }
        const delta = block.scanner.write(event.delta);
        block.text += delta;
        return { ...event, delta, partial: safeMessage(event.partial, true) };
      }
      case "text_end":
      case "thinking_end":
        blocks.delete(event.contentIndex);
        const redacted = complete(event.content);
        completedText.set(event.contentIndex, { original: event.content, redacted });
        return { ...event, content: redacted, partial: safeMessage(event.partial, true) };
      case "toolcall_delta":
        // A partial JSON argument may contain a credential encoded with JSON escapes.
        return { ...event, delta: "", partial: safeMessage(event.partial, true) };
      case "toolcall_end": {
        const toolCall = safeTool(event.toolCall, false);
        completedTools.set(event.contentIndex, toolCall);
        return { ...event, toolCall: structuredClone(toolCall), partial: safeMessage(event.partial, true) };
      }
      default:
        return { ...event, partial: safeMessage(event.partial, true) };
    }
  };
  return { projectEvent, projectResult: (result: AssistantMessage) => safeMessage(result, false) };
}

/** Project credentials out before the host observers or Pi receive provider output. */
export function installStreamPipeline(
  stream: AssistantMessageEventStream,
  markers: readonly SlotMarkerSpec[],
  observers: { mayPublish?(): boolean; onEvent(event: StreamEvent): void; onResult(result: AssistantMessage): void },
): AssistantMessageEventStream {
  const projection = markers.length ? createSecretProjection(markers) : undefined;
  const push = stream.push.bind(stream);
  const end = stream.end.bind(stream);
  // Once authority is lost, never resume a partial response. Preserve the
  // reservation and usage metadata, suppress all content and tool calls.
  let revoked = false;
  const blocked = () => revoked ||= observers.mayPublish?.() === false;
  const aborted = (message: AssistantMessage): AssistantMessage => ({
    role: "assistant", api: message.api, provider: message.provider, model: message.model, usage: message.usage,
    timestamp: message.timestamp, stopReason: "aborted", errorMessage: "disclosure_denied", content: [],
  });
  function publish(event: StreamEvent) {
    if (blocked()) {
      if (event.type !== "done" && event.type !== "error") return;
      event = { type: "error", reason: "aborted", error: aborted(event.type === "done" ? event.message : event.error) };
    }
    observers.onEvent(event);
    push(event);
  }
  // Vault authorization reopens every referenced file. Coalesce adjacent
  // sanitized deltas, never authorization decisions. Every publication,
  // including the timer flush, still requires a fresh authorization.
  type Delta = Extract<StreamEvent, { type: "text_delta" | "thinking_delta" | "toolcall_delta" }>;
  let pending: Delta | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let first = true;
  let windowMs = 250;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const next = pending;
    pending = undefined;
    if (next) {
      const started = performance.now();
      publish(next);
      // A projected frame also revalidates transcript and run visibility.
      // Leave two read passes plus a transport turn between timed publishes.
      // The first chunk, block boundaries and terminal flush remain immediate.
      windowMs = Math.min(3000, Math.max(250, Math.ceil((performance.now() - started) * 3)));
      first = false;
    }
  }
  stream.push = (event) => {
    const safe = projection ? projection.projectEvent(event) : event;
    if (observers.mayPublish && projection &&
        (safe.type === "text_delta" || safe.type === "thinking_delta" || safe.type === "toolcall_delta")) {
      if (pending && (pending.type !== safe.type || pending.contentIndex !== safe.contentIndex)) flush();
      pending = { ...safe, delta: (pending?.delta ?? "") + safe.delta };
      // A slow downstream snapshot can outlast the entire debounce window.
      // Start the next window at the first queued delta, never at the last
      // publish. Otherwise every buffered SDK chunk forces another sync read
      // before the transport gets a turn to drain.
      if (first || pending.delta.length >= 16384) flush();
      else timer ??= setTimeout(() => {
        try { flush(); }
        catch { revoked = true; } // Async observer failure cannot reopen the stream.
      }, windowMs);
      return;
    }
    flush();
    publish(safe);
  };
  stream.end = (result) => {
    flush();
    if (result && blocked()) result = aborted(result);
    const safeResult = result && projection ? projection.projectResult(result) : result;
    if (safeResult) observers.onResult(safeResult);
    end(safeResult);
  };
  return stream;
}
