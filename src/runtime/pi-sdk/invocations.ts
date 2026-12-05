import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Api, Model, Models } from "@earendil-works/pi-ai";
import type { Conversation, Harness, SubmissionDraft } from "@earendil-works/pi-durable";
import type { HostPhaseTelemetry } from "../telemetry.ts";

interface OfflineSummary {
  // The caller supplies the governed model provider and has registered this task's budget owner.
  models: Models;
  model: Model<Api>;
  telemetry: HostPhaseTelemetry;
  taskId: number;
  systemPrompt: string;
  payload: string;
  timestamp: number;
  signal: AbortSignal;
  maxTokens: number;
}

export async function invokeOfflineSummary(input: OfflineSummary): Promise<string | null> {
  return await input.telemetry.startSpan({
    name: "pi.durable.phase",
    attributes: { "task.id": input.taskId, "task.name": "aegis.host.summary", phase: "summarize" },
  }, async (telemetry) => {
    const result = await input.models.completeSimple(input.model, {
      systemPrompt: input.systemPrompt,
      messages: [{ role: "user", content: input.payload, timestamp: input.timestamp }],
    }, { telemetry, signal: input.signal, maxTokens: input.maxTokens });
    return result.stopReason === "stop"
      ? result.content.flatMap((item) => item.type === "text" ? [item.text] : []).join("")
      : null;
  });
}

export async function invokeOfflineStructured<T>(input: OfflineSummary, validate: (value: unknown) => T): Promise<T | null> {
  const text = await invokeOfflineSummary(input);
  return text === null ? null : validate(JSON.parse(text));
}

/** Submit through the managed conversation's normal admission path. */
export async function startDurableJob(conversation: Conversation, draft: SubmissionDraft) {
  const submission = await conversation.submit(draft, BACKGROUND_CONTEXT);
  return { id: Number(submission.id), wait: () => submission.wait(BACKGROUND_CONTEXT) };
}

/** Release scheduling after the host finishes startup reconciliation. */
export function resumeDurableJobs(harness: Harness): void {
  harness.resume();
}
