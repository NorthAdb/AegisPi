import { checkRecordedSourceReadStillAuthorized, listConversationSources, getSourceReadRevocationWatermark } from "../governance/policy.ts";
import type { WebServerConfig } from "./server.ts";

export interface ConversationSourceScope {
  runtimeEpoch: string;
  conversationId: string;
  principalId: string;
  scopeId: string;
}

// A related worker can restrict its parent, but its sources must never appear in the parent's list.
export function reviewConversationSources(host: WebServerConfig["host"], scope: ConversationSourceScope, now = Date.now()) {
  const { conversationId, runtimeEpoch, principalId, scopeId } = scope;
  const boundTask = host.getConversationBudgetTaskId(conversationId, runtimeEpoch);
  const related = new Set([conversationId]);
  if (boundTask) {
    const rows = host.govDb.prepare(
      "SELECT DISTINCT conversation_id FROM budget_task_bindings WHERE runtime_epoch = ? AND owner_task_id = ?",
    ).all(runtimeEpoch, boundTask) as Array<{ conversation_id: string }>;
    for (const row of rows) related.add(row.conversation_id);
  }

  const authorizedSources: ReturnType<typeof listConversationSources> = [];
  const checked = new Set<string>();
  const revokedIds: string[] = [];
  for (const id of related) {
    for (const source of listConversationSources(host.govDb, runtimeEpoch, id)) {
      if (checked.has(source.record_id)) continue;
      checked.add(source.record_id);
      const access = checkRecordedSourceReadStillAuthorized(host.govDb, { principalId, scopeId, source, now });
      if (!access.ok) revokedIds.push(source.record_id);
      else if (id === conversationId && source.source_type!=="managed_directory") authorizedSources.push(source);
    }
  }
  return { boundTask, relatedConvIds: related, authorizedSources, revokedSourceCount: revokedIds.length, revokedIds };
}

// Compare identities, not counts. Swapping one unavailable source for another
// must purge buffered frames, while adding a readable source should not.
export function conversationRevocationWatermark(
  host: WebServerConfig["host"], scope: Omit<ConversationSourceScope, "scopeId">, now: number,
): string {
  const row = host.govDb.prepare(
    "SELECT scope_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?",
  ).get(scope.runtimeEpoch, scope.conversationId) as { scope_id: string } | undefined;
  const scopeId = row?.scope_id ?? "scope:default";
  const { revokedIds } = reviewConversationSources(host, { ...scope, scopeId }, now);
  return JSON.stringify([scopeId, getSourceReadRevocationWatermark(host.govDb, scope.principalId, scopeId), revokedIds.sort()]);
}
