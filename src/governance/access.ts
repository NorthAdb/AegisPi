import type { DatabaseSync } from "node:sqlite";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "./approvals.ts";

export function hasActiveScopeAccess(db: DatabaseSync, scopeId: string, principalId: string): boolean {
  const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(scopeId) as ScopeRow | undefined;
  return Boolean(scope && scope.cancelled === 0 && isPrincipalAuthorizedForScope(scope, principalId));
}

export function hasConversationAccess(
  db: DatabaseSync,
  params: { runtimeEpoch: string; conversationId: string; principalId: string; scopeId?: string },
): boolean {
  const row = db.prepare(
    "SELECT principal_id, scope_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?",
  ).get(params.runtimeEpoch, params.conversationId) as { principal_id: string; scope_id: string } | undefined;
  return Boolean(
    row && row.principal_id === params.principalId &&
    (params.scopeId === undefined || params.scopeId === row.scope_id) &&
    hasActiveScopeAccess(db, row.scope_id, params.principalId),
  );
}
