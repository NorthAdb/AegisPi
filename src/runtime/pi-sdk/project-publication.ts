import type { AssistantMessage, AssistantMessageEventStream } from "@earendil-works/pi-ai";

// A producer-side check cannot retract an event already in Pi's queue.
// Read through the existing stream, without mutating its events or the usage
// observed by the original settlement callback. Never reopen a revoked stream.
export function projectPublication(allowed: () => boolean) {
  let revoked = false;
  function live() {
    if (revoked) return false;
    try { if (allowed()) return true; } catch { /* fail closed */ }
    revoked = true;
    return false;
  }
  function check(message: AssistantMessage): AssistantMessage {
    if (live()) return message;
    return {
      role:"assistant",api:message.api,provider:message.provider,model:message.model,
      timestamp:message.timestamp,usage:message.usage,stopReason:"aborted",
      errorMessage:"disclosure_denied",content:[],
    };
  }
  async function result(pending: Promise<AssistantMessage>) {
    return check(await pending);
  }
  function stream(source: AssistantMessageEventStream) {
    const read = source.result.bind(source);
    const iterator = source[Symbol.asyncIterator].bind(source);
    source.result = () => result(read());
    source[Symbol.asyncIterator] = async function* () {
      // Only forward the terminal event. Partial objects can be mutated by
      // the provider after delivery and held in a LiveDoc or an SSE buffer.
      for await (const event of { [Symbol.asyncIterator]: iterator }) {
        if (event.type !== "done" && event.type !== "error") { live(); continue; }
        const message = event.type === "done" ? event.message : event.error;
        if (live()) yield event;
        else yield { type:"error" as const, reason:"aborted" as const, error:check(message) };
      }
    };
    return source;
  }
  return {stream,result};
}
