import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import {
  BudgetDeniedError, chargeBoundExpiredReservations, correctChargedBoundReservation, getBudgetAccount,
  persistBudgetTaskBinding, releaseBudgetReservation, reserveBudget, settleBudgetReservation,
  type ReserveBudgetParams,
} from "../../src/governance/budget.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb, withImmediateTx } from "../../src/governance/db.ts";
import { migrateResearch } from "../../src/governance/research-schema.ts";
import {
  attachResearchConversation, beginResearchStep, bindResearchTask, createResearchTask,
  finishResearchStep, finishResearchTask, getResearchReceipt, getResearchTask, listResearchTasks,
  pauseResearchTask, pendingResearchTasks, requestResearchPause, researchBilling, researchCanRead, researchCanRun,
  researchSnapshot, researchSnapshots, researchSteps, researchUsage, startResearchTask,
  type ResearchRequest, type ResearchSnapshot, type ResearchTask,
} from "../../src/governance/research.ts";
import { observeVaultSource, rotateVaultBinding, vaultPolicyRevision } from "../../src/governance/vault-ledger.ts";
import { createWikiRevisions } from "../../src/governance/wiki-revisions.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const owner = { principalId: "owner", scopeId: "scope:default", vaultBinding: "alpha" };
const runtimeEpoch = "test-epoch", now = Date.UTC(2026, 11, 13, 10);
const model = { provider: "fake-local", modelId: "fixture", baseUrl: "http://127.0.0.1:9", slotName: "router" as const };
const request: ResearchRequest = {
  entry: "chat", question: "Maple 4.2 在 Windows 验证过吗？",
  itemIds: [], pages: [], extraPages: [], materials: [], urls: [], tools: ["locate", "search"], target: model,
  maxTools: 2, maxModels: 2, maxCostMu: 200, deadlineAt: now + 60_000,
};
const schema = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
function identity(db: DatabaseSync) {
  db.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json)
    VALUES('scope:default',1,1,'["owner","other"]');
    INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('test-epoch','trace','ACTIVE');`);
  rotateVaultBinding(db, owner.principalId, owner.scopeId, owner.vaultBinding);
}
function storage(file = ":memory:") {
  const db = openGovernanceDb(file).db;
  assert.equal(schema(db), 25);
  identity(db);
  return db;
}
function intent(receipt: string, changes: Partial<ResearchRequest> = {}) {
  return { ...owner, runtimeEpoch, receipt, intentHash: sha256Hex(receipt), request: { ...request, ...changes }, now };
}
function running(db: DatabaseSync, id: number, changes: Partial<ResearchRequest> = {}, at = now) {
  const task = createResearchTask(db, { ...intent("receipt-" + id, changes), now: at });
  const conversationId = String(30_000 + id);
  db.prepare("INSERT INTO conversation_scopes VALUES(?,?,?,?,?)").run(
    runtimeEpoch, conversationId, owner.scopeId, owner.principalId, at);
  attachResearchConversation(db, task, conversationId, at);
  bindResearchTask(db, task, { piTaskId: id, conversationId, now: at });
  persistBudgetTaskBinding(db, { runtimeEpoch, bindingKind: "PI_TASK", bindingKey: String(id), conversationId,
    ownerTaskId: task.ownerTaskId, purpose: "router", now: at });
  return startResearchTask(db, task, at);
}
function attempt(task: ResearchTask, requestId: string): ReserveBudgetParams {
  return { requestId, runtimeEpoch, ownerTaskId: task.ownerTaskId, conversationId: task.conversationId!,
    upperMu: 100, purpose: "router", now, settleTimeoutMs: 500,
    binding: { ...model, piTaskId: task.piTaskId } };
}
function start(step: number, action = "decide", kind: "model" | "tool" = "model") {
  return { step, kind, action, inputHash: sha256Hex(action + ":" + step), now };
}
function settle(db: DatabaseSync, requestId: string, actualMu = 100) {
  return settleBudgetReservation(db, { requestId, actualMu, eventKey: "usage:" + requestId, now });
}
const done = { status: "succeeded" as const, result: { found: true } };
const costs = { tools: 0, models: 0, settledMu: 0, heldMu: 0, conservativeMu: 0, remainingMu: 200, unresolved: [] };
function clean(db: DatabaseSync) {
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
}

// An actual signed M2 initializer; never downgrade PRAGMA user_version by hand.
async function migration(root: string) {
  const base = "fe8f8232d09785f55d68a9df51518ed5129d9c50";
  for (const file of ["db.ts", "wiki-revision-schema.ts", "wiki-index-schema.ts"]) {
    writeFileSync(path.join(root, file), execFileSync("git", ["show", base + ":src/governance/" + file],
      { windowsHide: true }), { flag: "wx" });
  }
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }), { flag: "wx" });
  const legacy: typeof import("../../src/governance/db.ts") = await import(pathToFileURL(path.join(root, "db.ts")).href);
  const file = path.join(root, "historical.sqlite");
  const db = legacy.openGovernanceDb(file).db;
  assert.equal(schema(db), 22);
  identity(db);
  db.exec(`INSERT INTO model_disclosure_grants VALUES('old','owner','scope:default','vault_read','old-source',
    'fake-local','fixture','http://127.0.0.1:9','router',1,NULL);
    UPDATE model_disclosure_grants SET revoked_at=2 WHERE grant_id='old';`);
  reserveBudget(db, { runtimeEpoch, requestId: "legacy", conversationId: "1", ownerTaskId: "legacy",
    purpose: "router", upperMu: 100, now, binding: {} });
  settle(db, "legacy", 37);
  const text = "旧决定。", digest = sha256Hex(text);
  const source = observeVaultSource(db, owner, { path: "raw/2026/legacy/source.md", digest, restriction: "normal" });
  observeVaultSource(db, owner, { path: "wiki/topics/Private.md", digest, restriction: "local-only" });
  const store = createCognitiveStore(db);
  const item = store.enqueue(owner, { kind: "text", title: "历史", text, hash: digest, url: null }).item;
  db.prepare("UPDATE cognitive_items SET raw_rel_path='raw/2026/legacy',status='READY' WHERE item_id=?").run(item.item_id);
  const input = { origin_id: item.item_id, target_rel_path: "wiki/topics/Legacy.md", base_content_sha256: null,
    proposed_content: text, unified_diff: "+" + text, wikilinks_json: "[]", index_summary: text };
  assert.ok(store.putProposal(owner, { ...input, origin_kind: "lint" }));
  const ref = { sourceId: source.sourceId, versionId: source.versionId, contentSha256: digest, basis: "archived_body" as const };
  const row = createWikiRevisions(db).put(owner, { ...input, origin_kind: "ingest" }, {
    snapshots: [{ ...ref, content: text, capturedAt: 1, coverage: "complete", kind: "text", restriction: "normal", parents: [] }],
    claims: [{ claimId: "decision", text, subject: "legacy", appliesTo: {}, origin: "personal_judgment",
      anchors: [{ ...ref, startByte: 0, endByte: Buffer.byteLength(text) }], assessment: {}, gaps: [], checkedAt: 1 }],
  }, vaultPolicyRevision(db, owner));
  assert.ok(store.decideProposal(owner, row.proposal_id, "REJECTED"));
  const tables = ["runtime_epochs", "scopes", "vault_policy", "vault_versions", "vault_revocations",
    "model_disclosure_grants", "budget_accounts", "budget_reservations", "cognitive_items", "wiki_proposals",
    "wiki_revisions", "wiki_frozen_sources"];
  const preserved = (d: DatabaseSync) => tables.map(name => d.prepare("SELECT * FROM " + name + " ORDER BY 1,2").all());
  const before = preserved(db);
  db.exec("CREATE TABLE research_snapshots(interrupt TEXT)");
  db.close();
  assert.throws(() => openGovernanceDb(file), /research_snapshots/u);
  const after = new DatabaseSync(file);
  try {
    assert.equal(schema(after), 22);
    assert.deepEqual(preserved(after), before);
    assert.deepEqual(after.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'research_%'").all().map(r => r.name),
      ["research_snapshots"]);
    after.exec("DROP TABLE research_snapshots");
  } finally { after.close(); }
  // v25 adds nullable usage metadata. Every pre-existing value must survive unchanged.
  for (const reservation of before[tables.indexOf("budget_reservations")]!) {
    Object.assign(reservation, { principal_id: null, scope_id: null, root_conversation_id: null,
      usage_kind: null, send_evidence: null });
  }
  for (let i = 0; i < 2; i++) {
    const { db: current, pragmas } = openGovernanceDb(file);
    try {
      assert.equal(schema(current), 25);
      assert.equal(pragmas.synchronous, 2);
      assert.equal(pragmas.journalMode, "wal");
      assert.equal(pragmas.foreignKeys, 1);
      assert.deepEqual(preserved(current), before);
      assert.equal(researchBilling(current, "legacy"), null);
      assert.equal(createCognitiveStore(current).getProposal(owner, row.proposal_id)?.status, "REJECTED");
      assert.ok(createWikiRevisions(current).verify(owner, row.proposal_id));
      clean(current);
    } finally { current.close(); }
  }
  return legacy;
}

function bounds() {
  const db = storage();
  try {
    const a = running(db, 1);
    const b = running(db, 2, { maxCostMu: 199 });
    for (const task of [a, b]) {
      const first = start(1), second = start(2, "subcall");
      const id = task === a ? "first" : "other";
      assert.equal(beginResearchStep(db, task, first).reused, false);
      assert.throws(() => beginResearchStep(db, task, second), /research_stale/u);
      assert.throws(() => beginResearchStep(db, task, { ...first, inputHash: "7".repeat(64) }), /research_stale/u);
      const params = attempt(task, id);
      const held = reserveBudget(db, params);
      assert.equal(held.taskAccountAfter.held_mu, 100);
      assert.equal(held.dayAccountAfter.held_mu, 100);
      assert.equal(researchSteps(db, task)[0]!.requestId, id);
      assert.throws(() => reserveBudget(db, attempt(task, id + ":duplicate")), /research_blocked/u);
      assert.equal(settle(db, id).duplicate, false);
      assert.equal(settle(db, id).duplicate, true);
      finishResearchStep(db, task, { ...first, ...done });
      assert.equal(beginResearchStep(db, task, first).reused, true);
      assert.equal(beginResearchStep(db, task, second).reused, false);
      if (task === a) {
        reserveBudget(db, attempt(task, "second"));
        settle(db, "second");
        finishResearchStep(db, task, { ...second, ...done });
        assert.throws(() => beginResearchStep(db, task, start(3)), /research_model_limit/u);
        assert.deepEqual(researchUsage(db, task), { ...costs, models: 2, settledMu: 200, remainingMu: 0 });
      } else {
        assert.throws(() => reserveBudget(db, attempt(task, "too-expensive")), /research_cost_limit/u);
        assert.equal(getBudgetAccount(db, held.taskAccountBefore.account_id)?.held_mu, 0);
        assert.equal(getBudgetAccount(db, held.dayAccountBefore.account_id)?.held_mu, 0);
        assert.equal(researchSteps(db, task)[1]!.requestId, null);
        assert.deepEqual(researchUsage(db, task), { ...costs, models: 2, settledMu: 100, remainingMu: 99 });
        finishResearchStep(db, task, { ...second, status: "failed" });
        finishResearchTask(db, task, { status: "partial", reason: "research_cost_limit", now });
      }
    }
    const tool = running(db, 3);
    for (const n of [1, 2]) {
      const step = start(n, "locate", "tool");
      beginResearchStep(db, tool, step);
      finishResearchStep(db, tool, { ...step, ...done });
    }
    assert.throws(() => beginResearchStep(db, tool, start(3, "locate", "tool")), /research_tool_limit/u);
    assert.throws(() => beginResearchStep(db, tool, start(3, "web", "tool")), /research_blocked/u);
    assert.deepEqual(researchUsage(db, tool), { ...costs, tools: 2 });

    const retry = running(db, 4);
    beginResearchStep(db, retry, start(1));
    reserveBudget(db, attempt(retry, "not-sent"));
    releaseBudgetReservation(db, { requestId: "not-sent", reason: "pre_transport", evidenceRef: "test:pre_send", now });
    finishResearchStep(db, retry, { ...start(1), status: "failed" });
    beginResearchStep(db, retry, start(2));
    reserveBudget(db, attempt(retry, "retry"));
    settle(db, "retry", 37);
    finishResearchStep(db, retry, { ...start(2), ...done });
    assert.deepEqual([researchBilling(db, "not-sent"), researchBilling(db, "retry")], [
      { state: "RELEASED", upperMu: 100, actualMu: 0, corrected: false },
      { state: "SETTLED", upperMu: 100, actualMu: 37, corrected: false },
    ]);
    assert.throws(() => beginResearchStep(db, retry, start(3)), /research_model_limit/u);
    assert.deepEqual(researchUsage(db, retry), { ...costs, models: 2, settledMu: 37, remainingMu: 163 });

    const stale = running(db, 5);
    const p = attempt(stale, "authority");
    beginResearchStep(db, stale, start(1));
    for (const bad of [{ ownerTaskId: "other" }, { runtimeEpoch: "retired" }, { conversationId: "other" },
      { binding: {} }, { binding: { ...p.binding, modelId: "other" } }, { purpose: "worker" as const }]) {
      assert.throws(() => reserveBudget(db, { ...p, ...bad }));
    }
    assert.throws(() => reserveBudget(db, { ...p, upperMu: -1 }), /integer microUSD/u);
    assert.equal(researchSteps(db, stale)[0]!.requestId, null);
    assert.throws(() => reserveBudget(db, { ...p, now: request.deadlineAt }), /research_deadline/u);
    reserveBudget(db, { ...p, now: request.deadlineAt - 1 });
    settle(db, p.requestId, 45);
    assert.throws(() => finishResearchStep(db, stale, { ...start(1), ...done, now: request.deadlineAt }), /research_deadline/u);
    assert.throws(() => finishResearchTask(db, stale, { status: "completed", reason: "late", report: {}, now: request.deadlineAt }),
      /research_deadline/u);
    finishResearchTask(db, stale, { status: "partial", reason: "deadline", now: request.deadlineAt });
    assert.equal(researchUsage(db, stale).settledMu, 45);
    const expired = running(db, 6);
    for (const t of [request.deadlineAt, request.deadlineAt + 1]) {
      assert.throws(() => beginResearchStep(db, expired, { ...start(1), now: t }), /research_deadline/u);
    }
    clean(db);
  } finally { db.close(); }
}

function recovery(root: string) {
  const file = path.join(root, "resume.sqlite");
  let db = storage(file);
  try {
    const paused = running(db, 10), lost = running(db, 11), cancel = running(db, 12);
    for (const [task, id] of [[paused, "pause"], [lost, "lost"], [cancel, "cancel"]] as const) {
      beginResearchStep(db, task, start(1));
      reserveBudget(db, attempt(task, id));
    }
    assert.equal(requestResearchPause(db, paused, now).pauseRequested, true);
    assert.equal(requestResearchPause(db, paused, now).pauseRequested, true);
    assert.throws(() => pauseResearchTask(db, paused, "pending", now), /research_stale/u);
    settle(db, "pause", 60);
    finishResearchStep(db, paused, { ...start(1), ...done });
    assert.equal(pauseResearchTask(db, paused, "checkpoint", now).status, "paused");
    assert.equal(finishResearchTask(db, cancel, { status: "cancelled", reason: "user", now }).status, "cancelled");
    assert.equal(settle(db, "cancel", 50).duplicate, false);
    assert.equal(settle(db, "cancel", 50).duplicate, true);
    assert.equal(finishResearchStep(db, cancel, { ...start(1), ...done }).result, null);
    assert.equal(finishResearchTask(db, cancel, { status: "completed", reason: "late", report: {}, now }).status, "cancelled");
    assert.equal(researchUsage(db, cancel).settledMu, 50);
    assert.throws(() => startResearchTask(db, cancel, now), /research_stale/u);
    assert.throws(() => reserveBudget(db, attempt(cancel, "after-cancel")), /research_blocked/u);
    for (let restart = 0; restart < 2; restart++) {
      db.close();
      db = openGovernanceDb(file).db;
      assert.equal(getResearchTask(db, paused)?.pauseRequested, false);
      assert.equal(getResearchTask(db, paused)?.status, "paused");
      assert.equal(researchUsage(db, paused).remainingMu, 140);
      assert.equal(getResearchTask(db, cancel)?.status, "cancelled");
      assert.deepEqual(researchUsage(db, lost), { ...costs, models: 1, heldMu: 100, remainingMu: 100, unresolved: ["lost"] });
      assert.throws(() => reserveBudget(db, attempt(lost, "replay")), /research_blocked/u);
      finishResearchStep(db, lost, { ...start(1), status: "unknown" });
      finishResearchTask(db, lost, { status: "partial", reason: "unknown", now });
      assert.equal(researchSteps(db, lost).length, 1);
      assert.equal(pendingResearchTasks(db, runtimeEpoch).length, 1);
    }
    assert.deepEqual(researchBilling(db, "lost"), { state: "HELD", upperMu: 100, actualMu: null, corrected: false });
    assert.deepEqual(chargeBoundExpiredReservations(db, { now: now + 499 }), []);
    assert.deepEqual(chargeBoundExpiredReservations(db, { now: now + 500 }), ["lost"]);
    assert.deepEqual(chargeBoundExpiredReservations(db, { now: now + 501 }), []);
    assert.deepEqual(researchUsage(db, lost), { ...costs, models: 1, conservativeMu: 100, remainingMu: 100, unresolved: ["lost"] });
    const bill = { requestId: "lost", actualMu: 80, billEventKey: "bill:1", evidenceRef: "fixture:bill", actorId: "owner", now: now + 600 };
    assert.deepEqual(researchBilling(db, "lost"), { state: "CHARGED_BOUND", upperMu: 100, actualMu: 100, corrected: false });
    const same = { ...bill, billEventKey: "bill:exact", actualMu: 100, now: now + 550 };
    assert.equal(correctChargedBoundReservation(db, same).deltaMu, 0);
    assert.deepEqual(researchBilling(db, "lost"), { state: "CHARGED_BOUND", upperMu: 100, actualMu: 100, corrected: true });
    assert.deepEqual(researchUsage(db, lost), { ...costs, models: 1, settledMu: 100, remainingMu: 100 });
    assert.equal(correctChargedBoundReservation(db, bill).deltaMu, -20);
    assert.equal(correctChargedBoundReservation(db, bill).duplicate, true);
    assert.deepEqual(researchBilling(db, "lost"), { state: "CHARGED_BOUND", upperMu: 100, actualMu: 80, corrected: true });
    assert.deepEqual(researchUsage(db, lost), { ...costs, models: 1, settledMu: 80, remainingMu: 120 });
    assert.equal(getResearchTask(db, lost)?.status, "partial");
    startResearchTask(db, paused, now + 1_000);
    assert.deepEqual(beginResearchStep(db, paused, { ...start(1), now: now + 1_001 }).step.result, done.result);
    assert.equal(researchUsage(db, paused).models, 1);
    const finished = finishResearchTask(db, paused, { status: "completed", reason: "done", report: { gaps: ["not tested"] }, now });
    assert.deepEqual(finished.report, { gaps: ["not tested"] });
    clean(db);
  } finally { db.close(); }
}

// A2: independent calendar boundaries (Hong Kong is UTC+8 in December).
// Compare the original ledger directly, including which day retained a hold.
function crossDay(root: string) {
  const midnight = Date.UTC(2026, 11, 13, 16), sent = midnight - 300;
  const originalDay = "acct:day:Asia/Hong_Kong:2026-12-13";
  const nextDay = "acct:day:Asia/Hong_Kong:2026-12-14";
  const observed = [];
  for (const mode of ["exact", "short", "held"] as const) {
    const file = path.join(root, "calendar-" + mode + ".sqlite");
    const limit = mode === "short" ? 199 : 200;
    let db = storage(file);
    const reopen = () => { db.close(); db = openGovernanceDb(file).db; clean(db); };
    const balance = (account: string) => {
      const row = db.prepare("SELECT held_mu,charged_mu,limit_mu FROM budget_accounts WHERE account_id=?").get(account);
      return row && [row.held_mu, row.charged_mu, row.limit_mu];
    };
    try {
      const task = running(db, 27, { maxCostMu: limit, deadlineAt: midnight + 60_000 }, sent);
      const taskAccount = "acct:task:" + task.ownerTaskId;
      const pay = (requestId: string, at: number) => reserveBudget(db, {
        ...attempt(task, requestId), zone: "Asia/Hong_Kong", now: at, defaultTaskLimitMu: 200, defaultDayLimitMu: 100,
      });
      const settleAt = (requestId: string, at: number) => settleBudgetReservation(db, {
        requestId, actualMu: 100, eventKey: "usage:" + requestId, now: at,
      });
      beginResearchStep(db, task, { ...start(1), now: sent });
      pay("yesterday", sent);
      assert.deepEqual(balance(originalDay), [100, 0, 100]);
      if (mode !== "held") {
        settleAt("yesterday", sent + 10);
        finishResearchStep(db, task, { ...start(1), ...done, now: sent + 11 });
        pauseResearchTask(db, task, "checkpoint", sent + 12);
      }
      reopen();
      assert.deepEqual(chargeBoundExpiredReservations(db, { now: midnight + 199 }), []);
      assert.equal(balance(nextDay), undefined);
      const usage = researchUsage(db, task);
      assert.equal(usage.remainingMu, limit - 100);
      assert.equal(usage.models, 1);
      assert.equal(usage.heldMu, mode === "held" ? 100 : 0);
      assert.equal(usage.settledMu, mode === "held" ? 0 : 100);
      if (mode === "held") {
        assert.deepEqual(usage.unresolved, ["yesterday"]);
        assert.deepEqual(balance(originalDay), [100, 0, 100]);
        assert.deepEqual(balance(taskAccount), [100, 0, 200]);
        assert.throws(() => pay("repeat", midnight + 199), /research_blocked/u);
        assert.deepEqual(chargeBoundExpiredReservations(db, { now: midnight + 200 }), ["yesterday"]);
        finishResearchTask(db, task, { status: "partial", reason: "step_unknown", now: midnight + 200 });
        assert.throws(() => startResearchTask(db, task, midnight + 201), /research_stale/u);
      } else {
        startResearchTask(db, task, midnight + 200);
        beginResearchStep(db, task, { ...start(2), now: midnight + 201 });
        if (mode === "exact") {
          pay("today", midnight + 202);
          assert.deepEqual(balance(nextDay), [100, 0, 100]);
          settleAt("today", midnight + 203);
          finishResearchStep(db, task, { ...start(2), ...done, now: midnight + 204 });
          finishResearchTask(db, task, { status: "completed", reason: "checked", report: {}, now: midnight + 205 });
        } else {
          assert.throws(() => pay("over-cap", midnight + 202), /research_cost_limit/u);
          finishResearchStep(db, task, { ...start(2), status: "failed", now: midnight + 204 });
          finishResearchTask(db, task, { status: "partial", reason: "cost_limit", now: midnight + 205 });
        }
      }
      for (const at of [midnight + 1_000, midnight + 2_000]) {
        reopen();
        assert.deepEqual(chargeBoundExpiredReservations(db, { now: at }), []);
        assert.deepEqual(balance(originalDay), [0, 100, 100]);
        assert.deepEqual(balance(nextDay), mode === "exact" ? [0, 100, 100] : undefined);
        assert.deepEqual(balance(taskAccount), [0, mode === "exact" ? 200 : 100, 200]);
        const current = researchUsage(db, task);
        assert.deepEqual(researchUsage(db, task), current);
        assert.equal(current.conservativeMu, mode === "held" ? 100 : 0);
        assert.equal(current.heldMu, 0);
        assert.equal(current.remainingMu, mode === "exact" ? 0 : limit - 100);
        assert.equal(current.settledMu, mode === "held" ? 0 : mode === "exact" ? 200 : 100);
        assert.deepEqual(current.unresolved, mode === "held" ? ["yesterday"] : []);
        const events = db.prepare(`SELECT event_type FROM audit_events WHERE entity_type='budget_reservation'
          AND entity_id='yesterday' AND event_type IN ('budget_settled','budget_charged_bound')`).all();
        assert.deepEqual(events.map(e => e.event_type), [mode === "held" ? "budget_charged_bound" : "budget_settled"]);
        assert.deepEqual(db.prepare("SELECT charge_day FROM budget_reservations ORDER BY reserved_at").all().map(r => r.charge_day),
          mode === "exact" ? ["2026-12-13", "2026-12-14"] : ["2026-12-13"]);
      }
      observed.push({ mode, reservations: db.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n,
        remainingMu: researchUsage(db, task).remainingMu, conservativeMu: researchUsage(db, task).conservativeMu });
    } finally { db.close(); }
  }
  return observed;
}

// A3: durable accounting and cancellation are independent. Reverse the
// ordering on both sides of reopening, including a duplicate late delivery.
function cancelRace(root: string) {
  const orders = ["cancel-first", "usage-first"] as const;
  for (const order of orders) {
    const file = path.join(root, order + ".sqlite");
    let db = storage(file);
    const reopen = () => { db.close(); db = openGovernanceDb(file).db; clean(db); };
    try {
      const task = running(db, 29);
      beginResearchStep(db, task, start(1));
      reserveBudget(db, attempt(task, "inflight"));
      const cancel = (at: number) => finishResearchTask(db, task, { status: "cancelled", reason: "user_cancelled", now: at });
      const bill = (at: number) => settleBudgetReservation(db, {
        requestId: "inflight", actualMu: 60, eventKey: "usage:inflight", now: at,
      });
      if (order === "cancel-first") assert.equal(cancel(now + 5).status, "cancelled");
      else assert.equal(bill(now + 5).duplicate, false);
      reopen();
      if (order === "cancel-first") {
        assert.equal(researchUsage(db, task).heldMu, 100);
        assert.equal(bill(now + 10).duplicate, false);
      } else {
        assert.equal(researchUsage(db, task).settledMu, 60);
        assert.equal(cancel(now + 10).status, "cancelled");
      }
      for (const at of [now + 20, now + 1_000]) {
        reopen();
        assert.equal(cancel(at).status, "cancelled");
        assert.equal(bill(at).duplicate, true);
        const late = finishResearchStep(db, task, { ...start(1), ...done, now: at });
        assert.equal(late.status, "unknown");
        assert.equal(late.result, null);
        assert.equal(getResearchTask(db, task)?.report, null);
        assert.deepEqual(pendingResearchTasks(db, runtimeEpoch), []);
        assert.throws(() => startResearchTask(db, task, at), /research_stale/u);
        assert.throws(() => reserveBudget(db, { ...attempt(task, "next"), now: at }), /research_blocked/u);
        assert.deepEqual(chargeBoundExpiredReservations(db, { now: at }), []);
        assert.deepEqual(researchUsage(db, task), { ...costs, models: 1, remainingMu: 140, settledMu: 60 });
        assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n, 1);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_events WHERE event_type='budget_settled'").get()?.n, 1);
        const balances = db.prepare("SELECT held_mu,charged_mu FROM budget_accounts").all();
        assert.deepEqual(balances.map(row => [row.held_mu, row.charged_mu]), [[0, 60], [0, 60]]);
      }
    } finally { db.close(); }
  }
  return orders;
}

function authority() {
  const db = storage();
  try {
    const content = "旧判断。\r\n🙂", contentSha256 = sha256Hex(content);
    const source = { kind: "wiki" as const, id: "wiki/topics/Fixture.md", sourceId: "s1", versionId: "v1", contentSha256 };
    const snapshot: ResearchSnapshot = { source, content, capturedAt: now, contentSha256, sourceId: "s1", versionId: "v1",
      restriction: "normal", parents: [], kind: "wiki", coverage: "complete", basis: "wiki_file" };
    const initial = { ...intent("original", { materials: [source], pages: [source.id] }), snapshots: [snapshot] };
    assert.throws(() => createResearchTask(db, { ...initial, snapshots: [{ ...snapshot, content: "changed" }] }), /research_stale/u);
    assert.equal(getResearchReceipt(db, owner, "original"), null);
    const a = createResearchTask(db, initial);
    assert.equal(getResearchReceipt(db, owner, "original")?.taskId, a.taskId);
    assert.equal(getResearchReceipt(db, { ...owner, principalId: "other" }, "original"), null);
    assert.deepEqual(createResearchTask(db, initial), a);
    assert.throws(() => createResearchTask(db, { ...initial, intentHash: sha256Hex("different") }), /research_receipt_conflict/u);
    assert.equal(listResearchTasks(db, owner).length, 1);
    assert.deepEqual(researchSnapshot(db, a, "v1"), snapshot);
    startResearchTask(db, a, now);
    const lookup = start(1, "locate", "tool");
    beginResearchStep(db, a, lookup);
    assert.throws(() => finishResearchStep(db, a, { ...lookup, ...done, snapshot: { ...snapshot, capturedAt: now + 1 } }), /research_stale/u);
    assert.equal(researchSteps(db, a)[0]?.status, "started");
    assert.equal(finishResearchStep(db, a, { ...lookup, ...done, snapshot }).status, "succeeded");
    assert.deepEqual(researchSnapshots(db, a), [snapshot]);
    assert.throws(() => createResearchTask(db, { ...intent("revision"), parent: a }), /research_stale/u);
    finishResearchTask(db, a, { status: "partial", reason: "needs_more", report: { gaps: [1] }, now });
    const b = createResearchTask(db, { ...intent("revision"), parent: a });
    assert.equal(b.taskId, a.taskId);
    assert.equal(b.revision, 2);
    assert.notEqual(b.ownerTaskId, a.ownerTaskId);
    assert.deepEqual(researchSnapshots(db, b), []);
    assert.throws(() => createResearchTask(db, { ...intent("stale"), parent: a }), /research_stale/u);
    assert.deepEqual(getResearchTask(db, a)?.report, { gaps: [1] });

    db.exec(`INSERT INTO model_disclosure_grants VALUES('fixture','owner','scope:default','vault_read','id',
      'fake-local','fixture','http://127.0.0.1:9','router',1,NULL);`);
    const c = running(db, 21);
    assert.equal(researchCanRun(db, c), true);
    db.exec("UPDATE model_disclosure_grants SET revoked_at=2 WHERE grant_id='fixture'");
    assert.equal(researchCanRun(db, c), false);
    assert.equal(researchCanRead(db, c), true);
    assert.deepEqual(researchSnapshots(db, a), [snapshot]);
    assert.throws(() => beginResearchStep(db, c, start(1)), /research_blocked/u);
    rotateVaultBinding(db, owner.principalId, owner.scopeId, "different");
    rotateVaultBinding(db, owner.principalId, owner.scopeId, owner.vaultBinding);
    assert.equal(researchCanRead(db, a), false);
    assert.equal(researchSnapshot(db, a, "v1"), null);
    assert.deepEqual(listResearchTasks(db, owner), []);
    assert.throws(() => createResearchTask(db, initial), /research_blocked/u);
    const d = running(db, 22);
    db.exec(`UPDATE scopes SET allowed_principals_json='["other"]';
      UPDATE scopes SET allowed_principals_json='["owner","other"]';`);
    assert.equal(researchCanRead(db, d), false);
    assert.equal(getResearchTask(db, d)?.readRevoked, true);
    const e = running(db, 23);
    db.exec("UPDATE runtime_epochs SET status='RETIRED'");
    assert.equal(researchCanRun(db, e), false);
    assert.throws(() => beginResearchStep(db, e, start(1)), /research_blocked/u);
    clean(db);
  } finally { db.close(); }
}

// A legal replacement character and a damaged octet must not become the
// same frozen evidence simply because permissive UTF-8 decoding looks alike.
function snapshotBytes() {
  const db = storage();
  try {
    const content = "Maple\uFFFD";
    const contentSha256 = sha256Hex(content);
    const source = { kind: "wiki" as const, id: "wiki/topics/Bytes.md", sourceId: "s2", versionId: "v2", contentSha256 };
    const good: ResearchSnapshot = { source, content, capturedAt: now, contentSha256, sourceId: "s2", versionId: "v2",
      restriction: "normal", parents: [], kind: "wiki", coverage: "complete", basis: "wiki_file" };
    const task = createResearchTask(db, { ...intent("bytes", { pages: [source.id], materials: [source] }), snapshots: [good] });
    assert.deepEqual(researchSnapshot(db, task, "v2"), good);
    const broken = Buffer.concat([Buffer.from("Maple"), Buffer.from([0xff])]);
    assert.equal(broken.toString("utf8"), content);
    const changed = db.prepare("UPDATE research_snapshots SET content=? WHERE task_id=? AND revision=? AND version_id=?")
      .run(broken, task.taskId, task.revision, source.versionId);
    assert.equal(changed.changes, 1);
    assert.throws(() => researchSnapshot(db, task, "v2"), /research_stale/u);
    assert.throws(() => researchSnapshots(db, task), /research_stale/u);
  } finally { db.close(); }
}

function accountLimits() {
  for (const [field, expected] of [["defaultTaskLimitMu", "task_budget_exceeded"],
    ["defaultDayLimitMu", "day_budget_exceeded"]] as const) {
    const db = storage();
    try {
      const task = running(db, 1);
      beginResearchStep(db, task, start(1));
      assert.throws(() => reserveBudget(db, { ...attempt(task, "over"), [field]: 99 }),
        (e: unknown) => e instanceof BudgetDeniedError && e.code === expected);
      assert.equal(researchSteps(db, task)[0]?.requestId, null);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n, 0);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_accounts WHERE held_mu>0").get()?.n, 0);
    } finally { db.close(); }
  }
  for (const pool of ["prod", "summary", "shadow"]) {
    const db = storage();
    try {
      const task = running(db, 2);
      beginResearchStep(db, task, start(1));
      db.prepare("INSERT INTO budget_pool_bindings VALUES(?,?,?,?,?)")
        .run(runtimeEpoch, task.ownerTaskId, owner.principalId, owner.scopeId, pool);
      const send = () => reserveBudget(db, attempt(task, pool));
      if (pool === "prod") assert.equal(send().reservation.upper_mu, 100);
      else {
        assert.throws(send, /research_blocked/u);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n, 0);
      }
    } finally { db.close(); }
  }
}

// Two independent SQLite connections cross the same start barrier. No
// process-local mutex or mocked reservation decision is involved.
async function race(root: string, sameTask: boolean) {
  const file = path.join(root, sameTask ? "request.sqlite" : "day.sqlite");
  const db = storage(file);
  try {
    const a = running(db, 1, { maxCostMu: 100 });
    const b = sameTask ? a : running(db, 2, { maxCostMu: 100 });
    beginResearchStep(db, a, start(1));
    if (!sameTask) beginResearchStep(db, b, start(1));
    const workers = [a, b].map((t, index) => new Worker(new URL(import.meta.url), {
      workerData: { file, params: { ...attempt(t, "race-" + index), defaultDayLimitMu: sameTask ? 200 : 100 } },
    }));
    try {
      await Promise.all(workers.map(async w => assert.deepEqual(await once(w, "message"), ["ready"])));
      const received = workers.map(w => once(w, "message"));
      const exited = workers.map(w => once(w, "exit"));
      for (const w of workers) w.postMessage("reserve");
      const outcomes = (await Promise.all(received)).flat().sort();
      assert.deepEqual(outcomes, [sameTask ? "invalid_binding" : "day_budget_exceeded", "reserved"].sort());
      assert.deepEqual(await Promise.all(exited), [[0], [0]]);
    } finally { await Promise.all(workers.map(w => w.terminate())); }
    const rows = db.prepare("SELECT request_id,day_account FROM budget_reservations").all();
    assert.equal(rows.length, 1);
    const day = String(rows[0]!.day_account);
    assert.equal(getBudgetAccount(db, day)?.held_mu, 100);
    settle(db, String(rows[0]!.request_id));
    assert.equal(getBudgetAccount(db, day)?.charged_mu, 100);
    assert.equal(getBudgetAccount(db, day)?.held_mu, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM research_steps WHERE request_id IS NOT NULL").get()?.n, 1);
    clean(db);
  } finally { db.close(); }
}
async function contender() {
  const { file, params } = workerData as { file: string; params: ReserveBudgetParams };
  const db = openGovernanceDb(file).db;
  try {
    const go = once(parentPort!, "message");
    parentPort!.postMessage("ready");
    await go;
    reserveBudget(db, params);
    parentPort!.postMessage("reserved");
  } catch (error) {
    if (!(error instanceof BudgetDeniedError)) throw error;
    parentPort!.postMessage(error.code);
  } finally { db.close(); }
}

// Separate from R03's whole-host gate. Stop SQLite with the transaction
// still on the stack and verify the committed side of each boundary twice.
const points = ["migration", "first-account", "reserved", "step-inside", "step-after",
  "terminal-inside", "terminal-after", "snapshot-inside", "snapshot-after"] as const;
type Point = typeof points[number];
const webSource = "https://example.invalid/reference";
function samplePage(): ResearchSnapshot {
  const content = "Maple 支持 Windows。", contentSha256 = sha256Hex(content);
  const ids = { versionId: "fixture-web", sourceId: "source-web", contentSha256 };
  return { ...ids, content, source: { kind: "web", id: webSource, ...ids }, capturedAt: now, kind: "web",
    basis: "archived_body", restriction: "normal", coverage: "extracted", parents: [] };
}
function victim(file: string, point: Point) {
  function barrier(): never {
    writeSync(1, point + "\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);
    throw new Error("storage interruption timed out");
  }
  if (point === "migration") {
    const db = new DatabaseSync(file);
    db.exec("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL");
    migrateResearch(db, (connection, migrate) => withImmediateTx(connection, () => {
      migrate();
      assert.equal(schema(db), 23);
      assert.equal(db.isTransaction, true);
      return barrier();
    }));
    assert.fail("migration did not reach COMMIT boundary");
  }
  const db = openGovernanceDb(file).db;
  const task = getResearchReceipt(db, owner, "receipt-40")!;
  db.function("stop_at_write", () => {
    assert.equal(db.isTransaction, true);
    return barrier();
  });
  if (point.startsWith("snapshot-")) {
    if (point === "snapshot-inside") db.exec(`CREATE TEMP TRIGGER hold_snapshot AFTER INSERT ON research_snapshots
      BEGIN SELECT stop_at_write(); END`);
    finishResearchStep(db, task, { ...start(1, "web", "tool"), ...done, snapshot: samplePage() });
    assert.equal(point, "snapshot-after");
    return barrier();
  }
  reserveBudget(db, { ...attempt(task, "paid"), injectFaultAfterFirstAccount: point === "first-account" ? barrier : undefined });
  if (point === "reserved") return barrier();
  settle(db, "paid", 60);
  if (point === "step-inside") db.exec(`CREATE TEMP TRIGGER hold_step AFTER UPDATE OF status ON research_steps
    WHEN new.status='succeeded' BEGIN SELECT stop_at_write(); END`);
  finishResearchStep(db, task, { ...start(1), ...done });
  if (point === "step-after") return barrier();
  if (point === "terminal-inside") db.exec(`CREATE TEMP TRIGGER hold_terminal AFTER UPDATE OF status ON research_tasks
    WHEN new.status='completed' BEGIN SELECT stop_at_write(); END`);
  finishResearchTask(db, task, { status: "completed", reason: "checked", report: { checked: 1 }, now });
  assert.equal(point, "terminal-after");
  return barrier();
}

async function interruptDb(file: string, point: Point) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--store-victim", file, point],
    { stdio: ["ignore", "pipe", "inherit"], timeout: 40_000, windowsHide: true });
  let marker = "";
  child.stdout.setEncoding("utf8").on("data", chunk => {
    marker += chunk;
    if (marker === point + "\n") child.kill("SIGKILL");
  });
  const [code, signal] = await once(child, "close");
  assert.equal(marker, point + "\n");
  assert.equal(code, null);
  assert.equal(signal, "SIGKILL");
}

async function storageCrashes(root: string, legacy: typeof import("../../src/governance/db.ts")) {
  const outcomes: { at: Point; observations: number }[] = [];
  for (const point of points) {
    const file = path.join(root, point + ".sqlite");
    const schemaCut = point === "migration", web = point.startsWith("snapshot-");
    const db = schemaCut ? legacy.openGovernanceDb(file).db : storage(file);
    try {
      if (schemaCut) {
        assert.equal(schema(db), 22);
        identity(db);
      } else {
        const task = running(db, 40, web ? { tools: ["web"], urls: [webSource] } : {});
        beginResearchStep(db, task, web ? start(1, "web", "tool") : start(1));
      }
    } finally { db.close(); }
    await interruptDb(file, point);
    const observed = { at: point, observations: 0 };
    for (let pass = 0; pass < 2; pass++) {
      const current = schemaCut ? new DatabaseSync(file) : openGovernanceDb(file).db;
      try {
        clean(current);
        if (schemaCut) {
          assert.equal(schema(current), 22);
          assert.equal(current.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name LIKE 'research_%'").get()?.n, 0);
          assert.equal(current.prepare("SELECT binding FROM vault_policy").get()?.binding, "alpha");
        } else {
          const task = getResearchReceipt(current, owner, "receipt-40")!;
          const steps = researchSteps(current, task);
          const committedStep = ["step-after", "terminal-inside", "terminal-after", "snapshot-after"].includes(point);
          assert.equal(task.status, point === "terminal-after" ? "completed" : "running");
          assert.deepEqual(task.report, point === "terminal-after" ? { checked: 1 } : null);
          assert.equal(steps.length, 1);
          assert.equal(steps[0]?.status, committedStep ? "succeeded" : "started");
          assert.deepEqual(steps[0]?.result, committedStep ? done.result : null);
          assert.deepEqual(researchSnapshots(current, task), point === "snapshot-after" ? [samplePage()] : []);
          const noHold = web || point === "first-account";
          assert.equal(steps[0]?.requestId, noHold ? null : "paid");
          const held = point === "reserved" ? 100 : 0;
          const charged = noHold || held ? 0 : 60;
          const accounts = current.prepare("SELECT held_mu,charged_mu FROM budget_accounts").all();
          assert.equal(accounts.length, noHold ? 0 : 2);
          for (const account of accounts) {
            assert.equal(account.held_mu, held);
            assert.equal(account.charged_mu, charged);
          }
          const usage = researchUsage(current, task);
          assert.equal(usage.heldMu, held);
          assert.equal(usage.settledMu, charged);
          assert.equal(usage.remainingMu, 200 - held - charged);
          assert.equal(current.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n, noHold ? 0 : 1);
          assert.equal(current.prepare("SELECT COUNT(*) n FROM audit_events WHERE event_type='budget_reserved'").get()?.n,
            noHold ? 0 : 1);
        }
        observed.observations++;
      } finally { current.close(); }
    }
    if (schemaCut) {
      const retried = openGovernanceDb(file).db;
      try { assert.equal(schema(retried), 25); clean(retried); } finally { retried.close(); }
    }
    outcomes.push(observed);
  }
  return outcomes;
}

async function paired(root: string) {
  const { openCognitiveFixture } = await import("../fakes/cognitive-fixture.ts");
  const { createPairedBackupSnapshot, restorePairedBackupSnapshot, verifyPairedBackupManifest } =
    await import("../../src/governance/recovery.ts");
  const { checkpointPairedBackupTrace, inspectPairedBackupTraceIdentity } = await import("../../src/runtime/pi-sdk/index.ts");
  const data = path.join(root, "live"), vault = path.join(root, "vault"), backup = path.join(root, "backup");
  mkdirSync(vault);
  const fixture = await openCognitiveFixture(data, vault, model.baseUrl);
  const content = "旧版本通过。", contentSha256 = sha256Hex(content);
  const source = { kind: "wiki" as const, id: "wiki/topics/Fixture.md", sourceId: "s1", versionId: "v1", contentSha256 };
  const snapshot: ResearchSnapshot = { source, content, contentSha256, sourceId: "s1", versionId: "v1", capturedAt: now,
    restriction: "normal", parents: [], kind: "wiki", coverage: "complete", basis: "wiki_file" };
  let completed: ResearchTask, queued: ResearchTask;
  try {
    const db = fixture.host.govDb;
    const actor = { ...owner, runtimeEpoch: fixture.host.runtimeEpoch, vaultBinding: String(db.prepare(
      "SELECT binding FROM vault_policy WHERE principal_id=? AND scope_id=?").get(owner.principalId, owner.scopeId)?.binding) };
    const task = createResearchTask(db, { ...intent("finished", { materials: [source], pages: [source.id] }), ...actor,
      snapshots: [snapshot] });
    startResearchTask(db, task, now);
    const lookup = start(1, "locate", "tool");
    beginResearchStep(db, task, lookup);
    finishResearchStep(db, task, { ...lookup, ...done });
    completed = finishResearchTask(db, task, { status: "completed", report: { gaps: ["new version"] }, reason: "checked", now });
    queued = createResearchTask(db, { ...intent("queued"), ...actor });
  } finally { await fixture.close(); }
  const manifest = await createPairedBackupSnapshot(data, backup, inspectPairedBackupTraceIdentity, checkpointPairedBackupTrace);
  const gov = path.join(data, "aegis-gov.sqlite");
  const current = openGovernanceDb(gov).db;
  try {
    rotateVaultBinding(current, owner.principalId, owner.scopeId, "other");
    current.exec(`INSERT INTO vault_revocations VALUES('later','owner','scope:default',1)`);
  } finally { current.close(); }
  await restorePairedBackupSnapshot(data, backup, inspectPairedBackupTraceIdentity);
  assert.deepEqual(await verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity), manifest);
  const db = openGovernanceDb(gov).db;
  try {
    assert.equal(schema(db), 25);
    rotateVaultBinding(db, owner.principalId, owner.scopeId, completed.vaultBinding);
    assert.equal(getResearchTask(db, completed)?.status, "completed");
    assert.deepEqual(getResearchTask(db, completed)?.report, completed.report);
    assert.equal(researchUsage(db, completed).tools, 1);
    assert.equal(db.prepare("SELECT count(*) n FROM research_snapshots").get()?.n, 1);
    assert.equal(db.prepare("SELECT count(*) n FROM vault_revocations WHERE grant_id='later'").get()?.n, 1);
    assert.equal(researchCanRead(db, completed), false);
    assert.equal(researchSnapshot(db, completed, source.versionId), null);
    assert.throws(() => startResearchTask(db, queued, now), /research_blocked/u);
    clean(db);
  } finally { db.close(); }
}

if (!isMainThread) await contender();
else if (process.argv[2] === "--store-victim") victim(process.argv[3]!, process.argv[4] as Point);
else {
  const root = mkdtempSync(path.join(tmpdir(), "aegis-research-"));
  const platform = { node: process.version, sqlite: process.versions.sqlite, platform: process.platform };
  try {
    if (process.argv.includes("--paired")) {
      await paired(root);
      console.log(JSON.stringify({ status: "PASS", schema: 25, paired: "restored", oldRefsReadable: false,
        staleQueuedResumable: false, laterRevocation: "retained", ...platform }));
    } else {
      const legacy = await migration(root);
      const storageInterruptions = await storageCrashes(root, legacy);
      bounds();
      accountLimits();
      recovery(root);
      const calendar = crossDay(root), cancelOrders = cancelRace(root);
      authority();
      snapshotBytes();
      await race(root, true);
      await race(root, false);
      console.log(JSON.stringify({ status: "PASS", schema: [22, 25, 25], interrupted: 22, unchangedTables: 12,
        reservations: { worstMu: 100, cap200: 2, cap199: 1, chargedAfterCorrection: 80, chargedAfterCancel: 50 },
        limits: { tools: 2, models: 2, deadline: "exclusive" }, races: { oneStep: 1, oneDay: 1 },
        storageInterruptions, calendar, cancelOrders, restarts: 2, staleReadReferences: 0, ...platform }));
    }
  } finally { await rmDirWithRetry(root); }
}
