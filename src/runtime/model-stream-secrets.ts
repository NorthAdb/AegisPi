import type { AssistantMessage, AssistantMessageEventStream, ToolCall } from "@earendil-works/pi-ai";
import { createStreamingSecretScanner, type SlotMarkerSpec } from "../governance/leak-scanner.ts";

/** Project safe copies before Pi consumes either a partial snapshot or a terminal message. */
export function protectModelStream(stream: AssistantMessageEventStream, markers: readonly SlotMarkerSpec[]) {
  if (markers.length === 0) return stream;
  const blocks = new Map<number, { text: string; scanner: ReturnType<typeof createStreamingSecretScanner> }>();
  const completedTools = new Map<number, ToolCall>();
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
      const buffered = pending ? blocks.get(index)?.text : undefined;
      if (block.type === "text") return {
        ...block, text: buffered ?? complete(block.text),
        ...(block.textSignature ? { textSignature: complete(block.textSignature) } : {}),
      };
      return {
        ...block, thinking: buffered ?? complete(block.thinking),
        ...(block.thinkingSignature ? { thinkingSignature: complete(block.thinkingSignature) } : {}),
      };
    }),
  });
  const push = stream.push.bind(stream);
  const end = stream.end.bind(stream);
  stream.push = (event) => {
    switch (event.type) {
      case "done":
        return push({ ...event, message: safeMessage(event.message, false) });
      case "error":
        return push({ ...event, error: safeMessage(event.error, false) });
      case "text_delta":
      case "thinking_delta": {
        let block = blocks.get(event.contentIndex);
        if (!block) {
          block = { text: "", scanner: createStreamingSecretScanner(markers) };
          blocks.set(event.contentIndex, block);
        }
        const delta = block.scanner.write(event.delta);
        block.text += delta;
        return push({ ...event, delta, partial: safeMessage(event.partial, true) });
      }
      case "text_end":
      case "thinking_end":
        blocks.delete(event.contentIndex);
        return push({ ...event, content: complete(event.content), partial: safeMessage(event.partial, true) });
      case "toolcall_delta":
        // A partial JSON argument may contain a credential encoded with JSON escapes.
        return push({ ...event, delta: "", partial: safeMessage(event.partial, true) });
      case "toolcall_end": {
        const toolCall = safeTool(event.toolCall, false);
        completedTools.set(event.contentIndex, toolCall);
        return push({ ...event, toolCall: structuredClone(toolCall), partial: safeMessage(event.partial, true) });
      }
      default:
        return push({ ...event, partial: safeMessage(event.partial, true) });
    }
  };
  stream.end = (result) => end(result && safeMessage(result, false));
  return stream;
}
