import assert from "node:assert/strict";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { chargeBoundExpiredReservations, correctChargedBoundReservation, getBudgetAccount, reserveBudget,
  settleProviderUsage, listBudgetDenialsForConversation } from "../../src/governance/budget.ts";
import { summarizeLowCacheCost } from "../../src/governance/runs.ts";

const { db } = openGovernanceDb(":memory:");
try {
  db.exec("INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('test','fixture','ACTIVE')");
  const now = Date.parse("2026-01-02T15:59:59Z");
  const base = { runtimeEpoch: "test", ownerTaskId: "a", conversationId: "7", purpose: "router" as const,
    upperMu: 304916, now, defaultDayLimitMu: 609832, defaultTaskLimitMu: 1000000, binding: {}, settleTimeoutMs: 100 };
  const { reservation } = reserveBudget(db, { ...base, requestId: "late" });
  reserveBudget(db, { ...base, requestId: "manual" });
  assert.throws(() => reserveBudget(db, { ...base, requestId: "denied" }), /Insufficient day/);
  const denial = listBudgetDenialsForConversation(db, "7", "test")[0]!;
  assert.equal(denial.upperMu, 304916);
  assert.equal(denial.availableMu, 0);
  assert.equal(chargeBoundExpiredReservations(db, { now: now + 2000 }).length, 2);
  const bill = { requestId: "late", actualMu: 363, eventKey: "usage:late", evidenceRef: "fixture", now: now + 3000,
    usage: { input: 137, output: 256, cacheRead: 2304, cacheWrite: 0 } };
  settleProviderUsage(db, { ...bill, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
  assert.equal(getBudgetAccount(db, reservation.day_account)?.charged_mu, 609832);
  settleProviderUsage(db, bill);
  settleProviderUsage(db, { ...bill, actualMu: 1, eventKey: "another" });
  correctChargedBoundReservation(db, { ...bill, requestId: "manual", actualMu: base.upperMu,
    actorId: "provider", billEventKey: "manual:1" });
  settleProviderUsage(db, { ...bill, requestId: "manual", eventKey: "usage:manual" });
  for (const id of [reservation.day_account, reservation.task_account]) {
    assert.equal(getBudgetAccount(db, id)?.charged_mu, 305279);
    assert.equal(getBudgetAccount(db, id)?.held_mu, 0);
  }
  assert.equal(db.prepare("SELECT output_tokens FROM budget_reservations WHERE request_id='late'").get()?.output_tokens, 256);
  assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE event_type='budget_bill_corrected'").get()?.n, 2);
  const row = { upper_mu: 304916, input_tokens: 100, cache_read_tokens: 1, cache_write_tokens: 0 };
  assert.deepEqual(summarizeLowCacheCost([
    { ...row, state: "SETTLED", actual_mu: 363 }, { ...row, state: "CHARGED_BOUND", actual_mu: 304916 },
  ]), { chargedMu: 363, lowHitMu: 363, percent: 100 });
  console.log("Late usage, original accounts, denial, duplicate, prior bill and cache totals PASS");
} finally { db.close(); }
