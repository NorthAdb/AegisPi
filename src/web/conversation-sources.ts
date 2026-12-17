import { checkRecordedSourceReadStillAuthorized, listConversationSources } from "../governance/policy.ts";
import type { WebServerConfig } from "./server.ts";

export interface ConversationSourceScope {
  runtimeEpoch: string;
  conversationId: string;
  principalId: string;
  scopeId: string;
}

// A related worker can restrict its parent, but its sources must never appear in the parent's list.
export function reviewConversationSources(host: WebServerConfig["host"], scope: ConversationSourceScope) {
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
  let revokedSourceCount = 0;
  for (const id of related) {
    for (const source of listConversationSources(host.govDb, runtimeEpoch, id)) {
      if (checked.has(source.record_id)) continue;
      checked.add(source.record_id);
      const access = checkRecordedSourceReadStillAuthorized(host.govDb, { principalId, scopeId, source });
      if (!access.ok) revokedSourceCount++;
      else if (id === conversationId) authorizedSources.push(source);
    }
  }
  return { boundTask, relatedConvIds: related, authorizedSources, revokedSourceCount };
}
