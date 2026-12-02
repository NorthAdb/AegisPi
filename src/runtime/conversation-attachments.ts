import type { Context as ModelContext, ImageContent, TextContent } from "@earendil-works/pi-ai";
import {
  ConversationAttachments, readAttachmentReferences, type AttachmentRow, type AttachmentTarget,
} from "../capabilities/attachments/store.ts";
import { AttachmentError } from "../capabilities/attachments/images.ts";

export function attachmentDestination(slot: { provider: string; modelId: string; baseUrl: string }) {
  return JSON.stringify([slot.provider, slot.modelId, slot.baseUrl.replace(/\/+$/, "")]);
}

export function attachmentBelongsTo(row: AttachmentRow | undefined, target: AttachmentTarget): row is AttachmentRow {
  return Boolean(row && row.deleted_at === null && row.runtime_epoch === target.runtimeEpoch &&
    row.conversation_id === target.conversationId && row.principal_id === target.principalId && row.scope_id === target.scopeId);
}

export function hydrateAttachmentInputs(context: ModelContext, store: ConversationAttachments, target: AttachmentTarget,
  destination: string, textOnly: boolean): ModelContext {
  let changed = false;
  const latestUser = context.messages.findLastIndex((message) => message.role === "user");
  const messages = context.messages.map((msg, index) => {
    if (msg.role !== "user" || typeof msg.content !== "string") return msg;
    const { text, ids } = readAttachmentReferences(msg.content);
    if (!ids.length) return msg;
    changed = true;
    if (textOnly || index !== latestUser) return { ...msg, content: text };
    const content: (TextContent | ImageContent)[] = [{ type: "text", text }];
    for (const id of ids) {
      const row = store.get(id);
      if (!attachmentBelongsTo(row, target) || row.model_destination !== destination || !row.chat_key_digest) {
        throw new AttachmentError("attachment_disclosure_denied");
      }
      const bytes = store.read(row);
      if (row.kind === "image") content.push({ type: "image", data: bytes.toString("base64"), mimeType: row.mime_type });
      else content.push({ type: "text", text: JSON.stringify({
        type: "untrusted_user_attachment", filename: row.filename,
        injectionWarning: JSON.parse(row.warnings_json), text: row.extracted_text_preview,
      }) });
    }
    return { ...msg, content };
  });
  return changed ? { ...context, messages } : context;
}
