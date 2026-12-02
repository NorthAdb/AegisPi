import type { DatabaseSync } from "node:sqlite";
import { hasConversationAccess } from "./access.ts";

export function isShadowConversation(db: DatabaseSync, conversationId: string): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM audit_events WHERE entity_type = 'shadow_identity' AND entity_id = ?
    UNION ALL SELECT 1 FROM shadow_runs WHERE shadow_conversation_id = ?
    LIMIT 1
  `).get(conversationId, conversationId));
}

export function hasProductionConversation(
  db: DatabaseSync,
  target: { runtimeEpoch: string; conversationId: string; principalId?: string; scopeId?: string },
): boolean {
  if (isShadowConversation(db, target.conversationId)) return false;
  const row = db.prepare(`
    SELECT c.principal_id FROM conversation_scopes c JOIN runtime_epochs e USING (runtime_epoch)
      LEFT JOIN conversation_metadata m USING (runtime_epoch, conversation_id)
    WHERE c.runtime_epoch = ? AND c.conversation_id = ? AND e.status = 'ACTIVE' AND m.deleted_at IS NULL
  `).get(target.runtimeEpoch, target.conversationId);
  return typeof row?.principal_id === "string" && hasConversationAccess(db, {
    ...target, principalId: target.principalId ?? row.principal_id,
  });
}
