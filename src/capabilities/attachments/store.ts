import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { withImmediateTx, writeAuditEvent } from "../../governance/db.ts";
import { IMAGE_INPUT_LIMITS, isImageMime } from "../../governance/image-input.ts";
import { quarantinedReasons, scanMemoryText } from "../../governance/scanner.ts";
import { extractAttachmentText } from "./documents.ts";
import { AttachmentError, validateAttachmentImage } from "./images.ts";

export const ATTACHMENT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const referencePrefix = "\n\n[aegis_attachment_refs:";
export const containsAttachmentReference = (text: string) => text.includes("[aegis_attachment_refs:");
const marker = /\n\n\[aegis_attachment_refs:([a-f0-9,-]+)\]$/;
const imageExtensions = new Map([[".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".webp", "image/webp"]]);

export function encodeAttachmentReferences(text: string, ids: string[]) {
  return ids.length ? text + referencePrefix + ids.join(",") + "]" : text;
}

export function readAttachmentReferences(content: string) {
  const match = marker.exec(content);
  return match ? { text: content.slice(0, match.index), ids: match[1]!.split(",") } : { text: content, ids: [] };
}

export type AttachmentTarget = { runtimeEpoch: string; conversationId: string; principalId: string; scopeId: string };
export type AttachmentRow = {
  attachment_id: string; runtime_epoch: string; conversation_id: string; principal_id: string; scope_id: string;
  kind: "image" | "text_document"; filename: string; mime_type: string; size_bytes: number;
  width: number | null; height: number | null; sha256: string; storage_rel_path: string;
  extracted_text_preview: string | null; warnings_json: string; model_destination: string | null;
  chat_key_digest: string | null; created_at: number; deleted_at: number | null;
};

export function publicAttachment(row: AttachmentRow) {
  return { attachmentId: row.attachment_id, kind: row.kind, filename: row.filename, mimeType: row.mime_type,
    sizeBytes: row.size_bytes, width: row.width, height: row.height, warnings: JSON.parse(row.warnings_json) as string[] };
}

const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

export class ConversationAttachments {
  readonly #root: string;
  readonly #db: DatabaseSync;
  readonly #guard: (value: Buffer | string) => void;
  constructor(dataDir: string, db: DatabaseSync, guard: (value: Buffer | string) => void) {
    this.#root = path.join(realpathSync(dataDir), "attachments");
    this.#db = db;
    this.#guard = guard;
  }

  #file(id: string) {
    if (!ATTACHMENT_ID.test(id)) throw new AttachmentError("invalid_attachment_id");
    const info = lstatSync(this.#root);
    if (!info.isDirectory() || info.isSymbolicLink() || path.relative(realpathSync(this.#root), this.#root)) {
      throw new AttachmentError("invalid_attachment_storage");
    }
    return path.join(this.#root, id + ".bin");
  }

  get(id: string): AttachmentRow | undefined {
    if (!ATTACHMENT_ID.test(id)) return undefined;
    return this.#db.prepare("SELECT * FROM conversation_attachments WHERE attachment_id = ?").get(id) as AttachmentRow | undefined;
  }

  upload(target: AttachmentTarget, filename: string, mime: string, original: Buffer, now: number) {
    if (!filename || filename.length > 160 || filename === "." || filename === ".." ||
        /[\/\\:\p{Cc}\p{Cf}]/u.test(filename) || !original.length) throw new AttachmentError("invalid_attachment_filename");
    this.#guard(filename);
    const extension = path.extname(filename).toLowerCase();
    const knownImage = imageExtensions.get(extension);
    let bytes = original;
    let metadata: { kind: AttachmentRow["kind"]; mime: string; width?: number; height?: number; text?: string };
    const warnings: string[] = [];
    if (knownImage || isImageMime(mime)) {
      if (knownImage !== mime || !isImageMime(mime)) throw new AttachmentError("image_mime_mismatch");
      const image = validateAttachmentImage(mime, original);
      bytes = image.bytes;
      metadata = { kind: "image", mime, width: image.width, height: image.height };
    } else {
      const result = extractAttachmentText(filename, original);
      metadata = { kind: "text_document", mime: result.mime, text: result.text };
      if (result.truncated) warnings.push("document_text_truncated");
      warnings.push(...quarantinedReasons(scanMemoryText(result.text)));
      this.#guard(result.text);
    }
    this.#guard(bytes);
    const pending = this.#db.prepare(`
      SELECT count(*) AS count FROM conversation_attachments WHERE runtime_epoch = ? AND conversation_id = ?
        AND principal_id = ? AND deleted_at IS NULL AND chat_key_digest IS NULL
    `).get(target.runtimeEpoch, target.conversationId, target.principalId)?.count;
    if (Number(pending) >= 16) throw new AttachmentError("attachment_staging_limit");
    mkdirSync(this.#root, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const file = this.#file(id);
    writeFileSync(file, bytes, { flag: "wx", flush: true, mode: 0o600 });
    try {
      this.#db.prepare(`
        INSERT INTO conversation_attachments(attachment_id,runtime_epoch,conversation_id,principal_id,scope_id,
          kind,filename,mime_type,size_bytes,width,height,sha256,storage_rel_path,extracted_text_preview,warnings_json,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(id, target.runtimeEpoch, target.conversationId, target.principalId, target.scopeId, metadata.kind, filename, metadata.mime,
        bytes.length, metadata.width ?? null, metadata.height ?? null, digest(bytes), id + ".bin", metadata.text ?? null, JSON.stringify(warnings), now);
    } catch (error) {
      unlinkSync(file);
      throw error;
    }
    return publicAttachment(this.get(id)!);
  }

  read(row: AttachmentRow): Buffer {
    if (row.deleted_at !== null || row.storage_rel_path !== row.attachment_id + ".bin") throw new AttachmentError("attachment_unavailable");
    const file = this.#file(row.attachment_id);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size !== row.size_bytes) {
      throw new AttachmentError("attachment_integrity_failed");
    }
    const bytes = readFileSync(file);
    if (digest(bytes) !== row.sha256) throw new AttachmentError("attachment_integrity_failed");
    return bytes;
  }

  bind(target: AttachmentTarget, ids: string[], destination: string, chatKey: string, now: number) {
    if (!ids.length || ids.length > IMAGE_INPUT_LIMITS.maxImagesPerMessage || new Set(ids).size !== ids.length) {
      throw new AttachmentError("invalid_attachment_selection");
    }
    const key = digest(chatKey);
    withImmediateTx(this.#db, () => {
      const attach = this.#db.prepare("UPDATE conversation_attachments SET model_destination = ?, chat_key_digest = ? WHERE attachment_id = ?");
      for (const id of ids) {
        const row = this.get(id);
        if (!row || row.deleted_at !== null || row.principal_id !== target.principalId ||
            row.runtime_epoch !== target.runtimeEpoch || row.conversation_id !== target.conversationId ||
            (row.chat_key_digest !== null && (row.chat_key_digest !== key || row.model_destination !== destination))) {
          throw new AttachmentError("attachment_unavailable");
        }
        if (row.chat_key_digest === null) {
          attach.run(destination, key, id);
          writeAuditEvent(this.#db, { entityType: "attachment", entityId: id, eventKey: "bind", eventType: "attachment_disclosure_bound",
            occurredAt: now, details: { runtimeEpoch: target.runtimeEpoch, conversationId: target.conversationId,
              principalId: target.principalId, kind: row.kind, destination: JSON.parse(destination) } });
        }
      }
    });
  }

  discardStaged(row: AttachmentRow, now: number) {
    this.#db.prepare(`
      UPDATE conversation_attachments SET deleted_at = ?, extracted_text_preview = NULL
      WHERE attachment_id = ? AND deleted_at IS NULL AND chat_key_digest IS NULL
    `).run(now, row.attachment_id);
    this.purge(now);
  }

  purge(now: number) {
    const rows = this.#db.prepare(`
      SELECT attachment_id FROM conversation_attachments WHERE deleted_at IS NOT NULL AND purged_at IS NULL
    `).all();
    const record = this.#db.prepare("UPDATE conversation_attachments SET purged_at = ? WHERE attachment_id = ?");
    for (const row of rows) {
      try { unlinkSync(this.#file(String(row.attachment_id))); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") continue; }
      record.run(now, String(row.attachment_id));
    }
  }

  recover(now: number) {
    this.purge(now);
    if (!existsSync(this.#root)) return;
    for (const entry of readdirSync(this.#root, { withFileTypes: true })) {
      const id = entry.name.slice(0, -4);
      if (entry.isFile() && entry.name === id + ".bin" && ATTACHMENT_ID.test(id) && !this.get(id)) unlinkSync(this.#file(id));
    }
  }
}
