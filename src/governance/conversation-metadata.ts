import type { DatabaseSync } from "node:sqlite";
import { withImmediateTx, writeAuditEvent } from "./db.ts";

export type ConversationIdentity = { runtimeEpoch: string; conversationId: string; principalId: string };
export type ConversationMetadata = {
  title: string | null;
  title_source: "auto" | "manual" | null;
  archived_at: number | null;
  deleted_at: number | null;
  indexed_through_id: number | null;
  updated_at: number;
};

export function getConversationMetadata(db: DatabaseSync, target: ConversationIdentity): ConversationMetadata | undefined {
  return db.prepare(`
    SELECT * FROM conversation_metadata
    WHERE runtime_epoch = ? AND conversation_id = ? AND principal_id = ?
  `).get(target.runtimeEpoch, target.conversationId, target.principalId) as ConversationMetadata | undefined;
}

function ensureMetadata(db: DatabaseSync, target: ConversationIdentity, now: number) {
  db.prepare(`
    INSERT OR IGNORE INTO conversation_metadata(runtime_epoch, conversation_id, principal_id, scope_id, updated_at)
    SELECT runtime_epoch, conversation_id, principal_id, scope_id, ?
    FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ? AND principal_id = ?
  `).run(now, target.runtimeEpoch, target.conversationId, target.principalId);
}

export function changeConversationMetadata(db: DatabaseSync, target: ConversationIdentity, patch: {
  title?: string; archived?: boolean; delete?: true;
}, now: number): ConversationMetadata | undefined {
  return withImmediateTx(db, () => {
    ensureMetadata(db, target, now);
    const before = getConversationMetadata(db, target);
    if (!before || before.deleted_at !== null) return undefined;
    const archivedAt = patch.archived === undefined ? before.archived_at : patch.archived ? before.archived_at ?? now : null;
    const title = patch.title ?? before.title;
    const titleSource = patch.title === undefined ? before.title_source : "manual";
    db.prepare(`
      UPDATE conversation_metadata SET title = ?, title_source = ?, archived_at = ?, deleted_at = ?, updated_at = ?
      WHERE runtime_epoch = ? AND conversation_id = ? AND principal_id = ? AND deleted_at IS NULL
    `).run(title, titleSource, archivedAt, patch.delete ? now : null, now,
      target.runtimeEpoch, target.conversationId, target.principalId);
    writeAuditEvent(db, { entityType: "conversation", entityId: target.conversationId, eventKey: crypto.randomUUID(),
      eventType: patch.delete ? "conversation_soft_deleted" : "conversation_metadata_updated", occurredAt: now,
      details: { runtimeEpoch: target.runtimeEpoch, titleChanged: patch.title !== undefined, archived: archivedAt !== null } });
    return getConversationMetadata(db, target);
  });
}

export function purgeConversationSearch(db: DatabaseSync, target: ConversationIdentity): void {
  withImmediateTx(db, () => {
    db.prepare(`DELETE FROM conversation_messages_fts WHERE runtime_epoch = ? AND conversation_id = ? AND principal_id = ?`)
      .run(target.runtimeEpoch, target.conversationId, target.principalId);
    db.prepare(`UPDATE conversation_metadata SET indexed_through_id = NULL
      WHERE runtime_epoch = ? AND conversation_id = ? AND principal_id = ? AND indexed_through_id IS NOT NULL`)
      .run(target.runtimeEpoch, target.conversationId, target.principalId);
  });
}

export function advanceConversationIndex(db: DatabaseSync, target: ConversationIdentity, update: {
  cursor: number; title?: string; rows: Array<{ entryId: number; text: string }>; now: number; reset: boolean;
}): void {
  withImmediateTx(db, () => {
    ensureMetadata(db, target, update.now);
    const before = getConversationMetadata(db, target);
    if (!before || before.deleted_at !== null) return;
    if (update.reset) db.prepare(`DELETE FROM conversation_messages_fts WHERE runtime_epoch = ? AND conversation_id = ? AND principal_id = ?`)
      .run(target.runtimeEpoch, target.conversationId, target.principalId);
    const append = db.prepare(`
      INSERT INTO conversation_messages_fts(normalized, message, runtime_epoch, conversation_id, principal_id, entry_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const row of update.rows) {
      append.run(normalizeConversationSearch(row.text), row.text, target.runtimeEpoch, target.conversationId, target.principalId, row.entryId);
    }
    const title = before.title ?? update.title ?? null;
    db.prepare(`
      UPDATE conversation_metadata SET title = ?, title_source = ?, indexed_through_id = ?,
        updated_at = CASE WHEN ? > COALESCE(indexed_through_id, 0) THEN ? ELSE updated_at END
      WHERE runtime_epoch = ? AND conversation_id = ? AND principal_id = ?
    `).run(title, before.title_source ?? (title ? "auto" : null), update.cursor, update.cursor, update.now,
      target.runtimeEpoch, target.conversationId, target.principalId);
  });
}

export function normalizeConversationSearch(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

export const excludeBackgroundConversations = `AND NOT EXISTS (
  SELECT 1 FROM budget_task_bindings bg
  WHERE bg.runtime_epoch = c.runtime_epoch AND bg.binding_kind = 'CONVERSATION'
    AND bg.binding_key = c.conversation_id AND bg.owner_task_id LIKE 'cognitive:%'
)`;

export function findConversationMatches(db: DatabaseSync, target: Omit<ConversationIdentity, "conversationId">, terms: string[],
  includeBackground = false) {
  const long = terms.filter((term) => Array.from(term).length >= 3);
  const short = terms.filter((term) => Array.from(term).length < 3);
  const exact = long.map((term) => '"' + term.replaceAll('"', '""') + '"').join(" AND ");
  const titleTerms = terms.map(() => "instr(lower(m.title), ?) > 0").join(" AND ");
  const messageTerms = [
    ...(long.length ? ["conversation_messages_fts MATCH ?"] : []),
    ...short.map(() => "instr(normalized, ?) > 0"),
  ].join(" AND ");
  return db.prepare(`
    WITH matches AS (
      SELECT conversation_id, message, CAST(entry_id AS INTEGER) AS entry_id, 0 AS title_hit
      FROM conversation_messages_fts WHERE runtime_epoch = ? AND principal_id = ? AND (${messageTerms})
      UNION ALL
      SELECT m.conversation_id, m.title, 0, 1 FROM conversation_metadata m
      WHERE m.runtime_epoch = ? AND m.principal_id = ? AND m.deleted_at IS NULL AND (${titleTerms})
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY conversation_id ORDER BY title_hit DESC, entry_id DESC) AS position FROM matches
    )
    SELECT ranked.conversation_id, ranked.message, m.title, m.archived_at, c.scope_id
    FROM ranked JOIN conversation_metadata m
      ON m.conversation_id = ranked.conversation_id AND m.runtime_epoch = ? AND m.principal_id = ?
    JOIN conversation_scopes c ON c.runtime_epoch = m.runtime_epoch AND c.conversation_id = m.conversation_id
    WHERE ranked.position = 1 AND m.deleted_at IS NULL AND c.principal_id = m.principal_id
      ${includeBackground ? "" : excludeBackgroundConversations}
    ORDER BY ranked.title_hit DESC, m.updated_at DESC, CAST(m.conversation_id AS INTEGER) DESC
  `).all(target.runtimeEpoch, target.principalId, ...(long.length ? [exact] : []), ...short,
    target.runtimeEpoch, target.principalId, ...terms, target.runtimeEpoch, target.principalId) as Array<{
      conversation_id: string; message: string; title: string | null; archived_at: number | null; scope_id: string;
    }>;
}
