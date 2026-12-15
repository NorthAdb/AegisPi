import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AssistantEntry, UserEntry, type Conversation, type Cursor, type EntryId } from "@earendil-works/pi-durable";
import { readAttachmentReferences } from "../capabilities/attachments/store.ts";

export const RESTRICTED_CONVERSATION_TEXT = "[restricted_content_redacted_after_source_revocation]";

export interface TranscriptMessage {
  entryId: number;
  role: "user" | "assistant";
  timestamp: number;
  text: string;
}

export async function readTranscriptEntries(conversation: Conversation, after = 0) {
  const messages: TranscriptMessage[] = [];
  let cursor: Cursor | undefined;
  let latest = after;
  do {
    const page = await conversation.entries({ order: "ascending", minEntryId: (after + 1) as EntryId },
      128, cursor, BACKGROUND_CONTEXT);
    for (const entry of page.items) {
      latest = Math.max(latest, Number(entry.id));
      if (!UserEntry.is(entry) && !AssistantEntry.is(entry)) continue;
      for (const message of entry.model ?? []) {
        if (message.role !== "user" && message.role !== "assistant") continue;
        if (message.role === "assistant" && (message.stopReason === "aborted" || message.stopReason === "error")) continue;
        const text = typeof message.content === "string" ? readAttachmentReferences(message.content).text :
          message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
        if (text.trim()) messages.push({ entryId: Number(entry.id), role: message.role, timestamp: message.timestamp, text });
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return { latest, messages };
}

export function sanitizeConversationText(text: string, markers: readonly string[]): string {
  const safe = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, "");
  for (const marker of markers) {
    if (marker && (text.includes(marker) || text.includes(encodeURIComponent(marker)) ||
        text.includes(Buffer.from(marker).toString("base64")))) return "[credential_redacted]";
  }
  return safe
    .replace(/(?<![a-f0-9])[a-f0-9]{32}(?![a-f0-9])/gi, "[credential_redacted]")
    .replace(/\b(?:sk-|tvly-|gh[pousr]_|github_pat_|AIza)[A-Za-z0-9_-]{12,}\b/g, "[credential_redacted]")
    .replace(/(\b(?:authorization|api[-_ ]?key|password|secret|access[-_ ]?token)\s*[:=]\s*)(?:Bearer\s+)?["']?[^\s"',;]+/gi,
      "$1[credential_redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, "Bearer [credential_redacted]");
}

export function defaultConversationTitle(text: string): string | undefined {
  const cleaned = text.replace(/^(?:请先读取(?: Vault |工作区)文件 \x60[^\x60\r\n]+\x60(?:\r?\n|$))+/u, "").replace(/\[credential_redacted\]/g, "").normalize("NFKC")
    .replace(/^[\s>#*_`-]+/u, "").replace(/[\r\n\t]+/gu, " ").replace(/\s+/gu, " ").trim();
  const graphemes = [...new Intl.Segmenter().segment(cleaned)];
  if (graphemes.length <= 28) return cleaned || undefined;
  const truncated = cleaned.slice(0, graphemes[27]!.index).trimEnd();
  const wordBoundary = truncated.lastIndexOf(" ");
  return (wordBoundary >= 18 ? truncated.slice(0, wordBoundary) : truncated) + "…";
}

export function conversationMarkdown(title: string, createdAt: number, messages: TranscriptMessage[]): string {
  const lines = [`# ${title.replace(/[<>]/g, "")}`, "", `创建时间 ${new Date(createdAt).toISOString()}`, ""];
  for (const message of messages) {
    lines.push(`## ${message.role === "user" ? "用户" : "助手"}`, "");
    if (Number.isFinite(message.timestamp)) lines.push(new Date(message.timestamp).toISOString(), "");
    lines.push(message.text, "");
  }
  return lines.join("\n");
}
