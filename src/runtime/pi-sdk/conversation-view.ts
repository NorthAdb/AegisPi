import { continuationPrompt } from "./text-continuation.ts";
import { AssistantEntry, UserEntry, type Conversation } from "@earendil-works/pi-durable";
import { publicAttachment, readAttachmentReferences, type ConversationAttachments } from "../../capabilities/attachments/store.ts";

export interface ConversationLiveSummary {
  contextTokens?: number;
  messages: Array<{
    attachments?: ReturnType<typeof publicAttachment>[];
    attachmentRedacted?: boolean;
    role: string;
    content: unknown;
    entryId?: number;
    canBranch?: true;
    failed?: boolean;
    stopped?: boolean;
    stopCode?: "disclosure_denied";
    truncated?: boolean;
    continuation?:boolean;
    timestamp?: number;
    durationMs?: number;
    toolResult?: { callId: string; name: string; failed: boolean };
    usage?: { modelId: string; input: number; output: number; cacheRead: number; cacheWrite: number };
  }>;
  livePartial: { text: string; thinking?: string; attempt: number; pendingText?: boolean } | null;
  activeTools: Array<{ callId: string; name: string; status: string }>;
  foreground?: { running: boolean; canContinue: boolean; continueKey?: string; local?: boolean; reviewLocal?: boolean; compacting?: boolean };
}

export function projectMessages(
  ctxView: Awaited<ReturnType<Conversation["context"]>>,
  conversationId: string,
  runtimeEpoch: string,
  store?: Pick<ConversationAttachments, "get">,
): ConversationLiveSummary["messages"] {
  const entries = new Map(ctxView.contributions.flatMap((batch, index) =>
    batch.map((message) => [message, ctxView.entries[index]!] as const)));
  const projected: ConversationLiveSummary["messages"] = ctxView.messages.map((m) => {
    const entry = entries.get(m);
    const attachmentInput = store && m.role === "user" && typeof m.content === "string" ?
      readAttachmentReferences(m.content) : undefined;
    const attachments = attachmentInput?.ids.flatMap((id) => {
      const row = store?.get(id);
      return row && row.deleted_at === null && row.runtime_epoch === runtimeEpoch &&
        row.conversation_id === conversationId ? [publicAttachment(row)] : [];
    });
    return {
      role: m.role,
      content: attachmentInput?.text ?? m.content,
      ...(attachmentInput?.ids.length ? { attachments, attachmentRedacted: attachments?.length !== attachmentInput.ids.length } : {}),
      ...(entry ? { entryId: Number(entry.id), ...(UserEntry.is(entry) && (!attachmentInput?.ids.length || attachments?.length === attachmentInput.ids.length) ? { canBranch: true as const } : {}) } : {}),
      ...(typeof m.timestamp === "number" ? { timestamp: m.timestamp } : {}),
      ...(m.role === "assistant" && typeof m.durationMs === "number" ? { durationMs: m.durationMs } : {}),
      ...(m.role === "assistant" && m.stopReason === "aborted" ? { stopped: true } : {}),
      ...(m.role === "assistant" && (m.stopReason === "aborted" || m.stopReason === "error") && m.errorMessage === "disclosure_denied"
        ? { stopCode: "disclosure_denied" as const } : {}),
      ...(m.role === "assistant" && m.stopReason === "length" ? { truncated: true } : {}),
      ...(m.role === "assistant" && (m.stopReason === "error" || m.stopReason === "aborted") ? { failed: true } : {}),
      ...(m.role === "assistant" && m.usage && m.stopReason !== "error" && m.stopReason !== "aborted" ? {
        usage: { modelId: m.model, input: m.usage.input, output: m.usage.output,
          cacheRead: m.usage.cacheRead ?? 0, cacheWrite: m.usage.cacheWrite ?? 0 },
      } : {}),
      ...(m.role === "toolResult" ? { toolResult: { callId: m.toolCallId, name: m.toolName, failed: m.isError } } : {}),
    };
  });

  // Pi commits interrupted entries but deliberately excludes them from model
  // context. Restore only visible text to the UI, never reasoning or tool calls.
  const edited = new Set(ctxView.entries.flatMap(entry => entry.edits?.map(edit => edit.target) ?? []));
  for (let i=projected.length-1;i>0;i--) {
    const input=projected[i]!;
    if (input.role!=="user" || input.content!==continuationPrompt || !projected[i-1]?.truncated) continue;
    const entry=ctxView.entries.find(e=>Number(e.id)===input.entryId);
    const original=ctxView.entries.find(e=>Number(e.id)===projected[i-1]!.entryId);
    if (entry?.byTaskId!==undefined && original?.byTaskId===entry.byTaskId) {
      projected.splice(i,1);
      if (projected[i]?.role==="assistant") projected[i]!.continuation=true;
    }
  }
  const interrupted = ctxView.entries.flatMap(entry => {
    if (!AssistantEntry.is(entry) || edited.has(entry.id)) return [];
    return (entry.model ?? []).flatMap(message => {
      if (message.role !== "assistant" || message.stopReason !== "aborted") return [];
      const content = message.content.filter(block => block.type === "text").map(block => block.text).join("");
      return content.trim() ? [{ role: "assistant", timestamp: message.timestamp, content,
        entryId: Number(entry.id), stopped: true, failed: true,
        ...(message.errorMessage === "disclosure_denied" ? { stopCode: "disclosure_denied" as const } : {}) }] : [];
    });
  });
  if (!interrupted.length) return projected;
  const result: ConversationLiveSummary["messages"] = [];
  let i = 0;
  for (const message of projected) {
    if (message.role === "user" && message.entryId !== undefined) {
      while (i < interrupted.length && interrupted[i]!.entryId < message.entryId) result.push(interrupted[i++]!);
    }
    result.push(message);
  }
  return result.concat(interrupted.slice(i));
}
