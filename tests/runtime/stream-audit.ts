import assert from "node:assert/strict";
import { ensureScope, registerConversationScope } from "../../src/governance/approvals.ts";
import { openGovernanceDb, writeAuditEvent } from "../../src/governance/db.ts";
import { ensureActiveEpochAndManifest } from "../../src/governance/recovery.ts";
import { answerBusinessDecision, listBusinessDecisionsForPrincipal, markBusinessDecisionConsumed, proposeOrGetBusinessDecision } from "../../src/governance/decisions.ts";
import { bindConversationRunTask, finishConversationRun, listAuthorizedAuditLog, listConversationRunsForPrincipal, startOrUpdateConversationRun } from "../../src/governance/runs.ts";
import { grantSourceRead } from "../../src/governance/policy.ts";
import { revokeOrCancelScope } from "../../src/governance/effects.ts";
import { exportAuthorizedMemoryMarkdown, upsertMemoryNote } from "../../src/capabilities/memory/store.ts";
import { confirmRoutineDraft, createOrUpdateRoutineDraft } from "../../src/capabilities/timers/routines.ts";
import type { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";

const { db } = openGovernanceDb(":memory:");
const now = Date.UTC(2026, 10, 28, 8);
const runtimeEpoch = ensureActiveEpochAndManifest(db, now).epoch.runtime_epoch;
const owner = { runtimeEpoch, conversationId: "11", scopeId: "shared", principalId: "owner" };
ensureScope(db, { scopeId: owner.scopeId, allowedPrincipals: ["owner", "other"], allowedTools: ["routine_create"], allowedTargets: ["*"] });
registerConversationScope(db, { ...owner, now });

const decision = proposeOrGetBusinessDecision(db, {
  ...owner, toolTaskId: "2", callId: "call", signalKey: "key", question: "Synthetic question", now,
});
const answer = { decisionId: decision.decision_id, expectedVersion: 1, answerText: "Synthetic answer", answerSource: "inbox" as const, now };
assert.equal(listBusinessDecisionsForPrincipal(db, { principalId: "other", runtimeEpoch }).length, 0);
assert.equal(answerBusinessDecision(db, { ...answer, actorPrincipalId: "other" }).ok, false);
assert.equal(answerBusinessDecision(db, { ...answer, actorPrincipalId: "owner" }).ok, true);
assert.equal(markBusinessDecisionConsumed(db, { decisionId: decision.decision_id, now })?.consumed_count, 1);
assert.equal(markBusinessDecisionConsumed(db, { decisionId: decision.decision_id, now: now + 1 })?.consumed_count, 1);

writeAuditEvent(db, {
  entityType: "approval", entityId: "private", eventKey: "expired", eventType: "approval_expired", occurredAt: now,
  details: { runtimeEpoch, conversationId: owner.conversationId, scopeId: owner.scopeId },
});
assert.equal(listAuthorizedAuditLog(db, { principalId: "other", activeRuntimeEpoch: runtimeEpoch }).items.length, 0);

{
  const web = await startWebServer({ port: 0,
    defaultPrincipalId: "configured-owner", consoleTokens: { owner: "synthetic-test-token" }, now: () => now,
    host: { govDb: db, runtimeEpoch, config: {}, onConversationChange: () => () => {} } as unknown as AegisHostRuntime,
  });
  try {
    const headers = { Origin: web.baseUrl, "Content-Type": "application/json", Connection: "close" };
    const login = await fetch(web.baseUrl + "/api/auth/login", {
      method: "POST", headers, body: JSON.stringify({ token: "synthetic-test-token" }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    assert.ok(cookie);
    {
      const blocked = await fetch(web.baseUrl + "/api/persona", { method: "PUT", headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ contentText: "Unauthorized persona update" }),
      });
      assert.equal(blocked.status, 403);
    }
  } finally {
    await web.close();
  }
}
for (let i = 0; i < 500; i++) {
  writeAuditEvent(db, {
    entityType: "business_decision", entityId: "other-item", eventKey: String(i),
    eventType: "business_decision_answered", occurredAt: now, details: { principalId: "other" },
  });
}
const firstPage = listAuthorizedAuditLog(db, { principalId: "owner", activeRuntimeEpoch: runtimeEpoch });
const ownerItems = firstPage.nextBeforeSeq
  ? listAuthorizedAuditLog(db, { principalId: "owner", activeRuntimeEpoch: runtimeEpoch, beforeSeq: firstPage.nextBeforeSeq }).items
  : firstPage.items;
assert.ok(ownerItems.some((event) => event.entityId === "private"));

const drafted = createOrUpdateRoutineDraft(db, {
  ...owner, name: "Synthetic routine", prompt: "Summarize synthetic inputs",
  timezone: "Asia/Hong_Kong", scheduleSpec: { kind: "daily", hour: 9, minute: 0 }, now,
});
assert.ok(drafted.ok);
const confirmation = {
  draftId: drafted.draft.draftId, expectedVersion: drafted.draft.version, expectedPreviewHash: drafted.draft.previewHash,
  principalId: "owner", confirmIdempotencyKey: "confirm", rememberRule: true, now,
};
db.exec("CREATE TRIGGER test_draft_confirmation BEFORE UPDATE ON routine_drafts WHEN NEW.state='CONFIRMED' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
assert.throws(() => confirmRoutineDraft(db, confirmation), /synthetic failure/);
assert.equal(db.prepare("SELECT count(*) AS n FROM routines").get()?.n, 0);
assert.equal(db.prepare("SELECT count(*) AS n FROM approval_rules").get()?.n, 0);
db.exec("DROP TRIGGER test_draft_confirmation");
assert.equal(confirmRoutineDraft(db, confirmation).ok, true);
assert.equal(confirmRoutineDraft(db, confirmation).ok, true);
assert.equal(db.prepare("SELECT count(*) AS n FROM routines").get()?.n, 1);

const firstRun = startOrUpdateConversationRun(db, { ...owner, runId: "first", now });
const nextRun = startOrUpdateConversationRun(db, { ...owner, runId: "next", now: now + 100 });
bindConversationRunTask(db, runtimeEpoch, "41", firstRun.run_id);
bindConversationRunTask(db, runtimeEpoch, "42", nextRun.run_id);
finishConversationRun(db, { runId: firstRun.run_id, status: "DONE", now: now + 200 });
db.exec("INSERT INTO budget_accounts VALUES ('task','TASK',1000,0,70,0),('day','DAY',1000,0,70,0)");
db.prepare(`INSERT INTO budget_reservations (request_id, runtime_epoch, conversation_id, owner_task_id, purpose,
  task_account, day_account, charge_day, zone, binding_json, upper_mu, actual_mu, reserved_at, settle_due_at, state)
  VALUES ('request', ?, ?, 'task', 'router', 'task', 'day',
  '2026-11-28', 'Asia/Hong_Kong', '{"piTaskId":41}', 100, 70, ?, ?, 'SETTLED')`)
  .run(runtimeEpoch, owner.conversationId, now + 105, now + 1000);
// A task ID alone cannot authorize attribution, even within a shared scope.
const bindReservation = db.prepare(`UPDATE budget_reservations
  SET principal_id=?, scope_id=?, root_conversation_id=? WHERE request_id='request'`);
for (const identity of [null, ["other", owner.scopeId, owner.conversationId],
  [owner.principalId, "different", owner.conversationId], [owner.principalId, owner.scopeId, "12"]]) {
  if (identity) bindReservation.run(...identity);
  assert.deepEqual(listConversationRunsForPrincipal(db, owner).map(r => r.cost.requestCount), [0, 0]);
}
bindReservation.run(owner.principalId, owner.scopeId, owner.conversationId);
const receipts = listConversationRunsForPrincipal(db, owner);
assert.deepEqual(receipts.map((r) => [r.runId, r.status, r.cost.attributed, r.cost.settledMu]), [
  ["next", "RUNNING", false, 0], ["first", "DONE", true, 70],
]);

upsertMemoryNote(db, { operator: true, ...owner, noteId: "note", domain: "default", tier: "L1", title: "Synthetic title", body: "Synthetic text", now });
grantSourceRead(db, { ...owner, sourceType: "memory", resourceId: "memory:default", operations: ["read"], now });
assert.equal(exportAuthorizedMemoryMarkdown(db, { ...owner, now }).noteCount, 1);
assert.ok(revokeOrCancelScope(db, { scopeId: owner.scopeId, actorId: "owner", markCancelled: true, reason: "fixture", now: now + 1 }).ok);
assert.equal(exportAuthorizedMemoryMarkdown(db, { ...owner, now: now + 2 }).noteCount, 0);
db.close();
console.log("UX audit governance regressions passed");
