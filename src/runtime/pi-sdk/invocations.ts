import type { Api, Model, Models } from "@earendil-works/pi-ai";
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
