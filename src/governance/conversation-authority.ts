import type { DatabaseSync } from "node:sqlite";
import { hasConversationAccess } from "./access.ts";

export function isShadowConversation(db: DatabaseSync, conversationId: string): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM audit_events WHERE entity_type = 'shadow_identity' AND entity_id = ?
    LIMIT 1
  `).get(conversationId));
}

// Task adapters need production access. Interactive actions must additionally
// exclude execution identities, even after their service is switched off.
const executionOwner = `(b.owner_task_id LIKE 'cognitive:%' OR b.owner_task_id LIKE 'research:%')`;
function excludeOwners(condition: string) {
  return `AND NOT EXISTS (
    SELECT 1 FROM budget_task_bindings b WHERE b.runtime_epoch = c.runtime_epoch
      AND b.binding_kind = 'CONVERSATION' AND b.binding_key = c.conversation_id AND ${condition}
  )`;
}

export const excludeBackgroundConversations = excludeOwners(executionOwner);
// Only the explicit management listing can include ordinary ingestion metadata.
export const excludePrivateExecutions = excludeOwners(`(b.owner_task_id LIKE 'cognitive:quote:%'
  OR b.owner_task_id LIKE 'cognitive:radar:%' OR b.owner_task_id LIKE 'research:%')`);

type Target = { runtimeEpoch: string; conversationId: string };

function hasExecutionOwner(db: DatabaseSync, target: Target): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM budget_task_bindings b WHERE b.runtime_epoch = ?
    AND b.binding_kind = 'CONVERSATION' AND b.binding_key = ? AND ${executionOwner}`)
    .get(target.runtimeEpoch, target.conversationId));
}

export function isExecutionConversation(db: DatabaseSync, target: Target): boolean {
  return isShadowConversation(db, target.conversationId) || hasExecutionOwner(db, target);
}

export function hasInteractiveAccess(db: DatabaseSync, target: Parameters<typeof hasConversationAccess>[1]): boolean {
  return hasConversationAccess(db, target) && !isExecutionConversation(db, target);
}

export function hasInteractiveConversation(db: DatabaseSync, target: Target & { principalId?: string; scopeId?: string }): boolean {
  return !hasExecutionOwner(db, target) && hasProductionConversation(db, target);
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

export const MODEL_PROBE_SCOPE_PREFIX = "scope:model-test:";

export function ordinaryGeneration(db:DatabaseSync,target:Target & {principalId:string;scopeId:string}) {
  return !target.scopeId.startsWith(MODEL_PROBE_SCOPE_PREFIX) && hasInteractiveConversation(db,target);
}
