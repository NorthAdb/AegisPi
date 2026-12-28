import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import {
  chargeBoundExpiredReservations, correctChargedBoundReservation, reserveBudget, settleBudgetReservation,
} from "../../src/governance/budget.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { revokeVaultPolicy, rotateVaultBinding } from "../../src/governance/vault-ledger.ts";
import {
  createPersonalTodo, fireDueTodoReminders, getAuthorizedPersonalTodo, listActiveTodoReminders, listPersonalTodos,
  registerWatchTodoAuthority, setPersonalTodoStatus, updatePersonalTodo,
} from "../../src/governance/todos.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createWatchStore, type WatchJudgment } from "../../src/governance/watch.ts";
import {
  a, authorizeFixture, b, clean, epoch, high, identity, intent, killAt, low, minute, model, now, observation,
  observe, owner, platform, report, rule, schema, stopHere, url,
} from "./store-fixture.ts";

const unknown: WatchJudgment = { value: null, quote: null, startByte: null, endByte: null,
  status: "unknown", reason: "suggestion_unavailable" };
function setup(file = ":memory:", authorized = true) {
  const { db } = openGovernanceDb(file);
  assert.equal(schema(db), 5000);
  identity(db);
  if (authorized) authorizeFixture(db);
  const task = report(db), repo = createWatchStore(db);
  assert.deepEqual(repo.list(owner), []);
  const w = repo.create(intent(task));
  return { db, task, repo, w };
}

function deferredFairness() {
  const { db, task, repo, w } = setup();
  try {
    // Four batches of ten unavailable origins become eligible again after
    // four 15s ticks. A newer, overdue watch must precede that second pass.
    for (let i = 1; i < 40; i++) repo.create({ ...intent(task, randomUUID()), now: now + i });
    const ready = repo.create({ ...intent(task, randomUUID()), now: now + 40 });
    for (let i = 0; i < 4; i++) {
      const at = now + minute + 100 + i * 15_000;
      const batch = repo.due(owner, at);
      assert.equal(batch.length, 10);
      if (!i) assert.equal(batch[0]!.watchId, w.watchId);
      for (const item of batch) {
        assert.notEqual(item.watchId, ready.watchId);
        assert.ok(repo.defer(item, at));
      }
    }
    assert.equal(repo.due(owner, now + 2 * minute + 100)[0]!.watchId, ready.watchId);
    assert.equal(repo.latest(w), null);
  } finally { db.close(); }
}

// An unconfirmed observation is neither a new numeric baseline nor an
// already-delivered change. A fresh check may later confirm those same bytes.
function delayedConfirmation() {
  for (const baseline of ["unmet", "met", "unknown"]) {
    const { db, repo, w } = setup();
    try {
      const first = baseline === "unmet" ? low(now) : baseline === "met" ? high(now) :
        { ...low(now), assessment: unknown };
      assert.equal(observe(db, w, "first", first).notify, false);
      const pending = observe(db, w, "pending", { ...high(now + minute), assessment: unknown });
      assert.equal(pending.notify, false);
      assert.equal(pending.check.outcome, "unknown");
      assert.equal(repo.lastKnown(w)?.assessment?.status ?? "unknown", baseline);
      assert.equal(repo.snapshot(w, pending.check.versionId!)?.text, b);
      const confirmed = observe(db, w, "confirmed", high(now + 2 * minute));
      assert.equal(confirmed.check.versionId, pending.check.versionId);
      assert.equal(confirmed.notify, baseline === "unmet", "same B confirmed after unknown; previous " + baseline);
      if (baseline === "unmet") {
        const row = db.prepare("SELECT * FROM watch_events WHERE event_id=?").get(confirmed.check.eventId);
        assert.equal(row?.kind, "confirmed");
        assert.equal(repo.snapshot(w, String(row.previous_version_id))?.text, a);
        assert.equal(repo.snapshot(w, String(row.version_id))?.text, b);
      }
      assert.equal(observe(db, w, "again", high(now + 3 * minute)).notify, false);
      assert.equal(db.prepare("SELECT count(*) n FROM watch_reminders").get()?.n, baseline === "unmet" ? 1 : 0);
      clean(db);
    } finally { db.close(); }
  }
}

// Identical copy, time, owner, URL and check ID are intentional. The link
// from the authorized event, not text matching or the last check, identifies
// the two user-facing hints; an ordinary radar todo has no such link.
function watchHints() {
  const { db, task, repo, w } = setup();
  try {
    const other = repo.create(intent(task, "second"));
    for (const item of [w, other]) observe(db, item, "baseline", low(now));
    observe(db, w, "additional", low(due));
    const at = due + minute;
    const first = observe(db, w, "shared", high(at)).check;
    const second = observe(db, other, "shared", high(at)).check;
    assert.ok(first.todoId && second.todoId);
    const expected = new Map([
      [first.todoId, { suffix: w.watchId.slice(-8), seq: 3 }],
      [second.todoId, { suffix: other.watchId.slice(-8), seq: 2 }],
    ]);
    const params = { principalId: owner.principalId, todoId: first.todoId };
    const plain = getAuthorizedPersonalTodo(db, params);
    assert.ok(plain);
    assert.equal(Object.hasOwn(plain, "watchHint"), false);
    const radar = createPersonalTodo(db, { ...owner, dedupeKey: "ordinary-radar", title: plain.title,
      notes: plain.notes, sourceLabel: "关注复查", now: at, remindAt: at });
    assert.ok(radar.ok);
    const list = () => listPersonalTodos(db, owner);
    const active = () => listActiveTodoReminders(db, owner.principalId);
    const hints = (rows: ReturnType<typeof list>) => {
      const projected = new Map<string, unknown>();
      for (const row of rows) {
        if (row.todoId === radar.todo.todoId) assert.equal(Object.hasOwn(row, "watchHint"), false);
        else projected.set(row.todoId, Reflect.get(row, "watchHint"));
      }
      return projected;
    };
    const before = list();
    assert.equal(before.length, 3);
    const sameInstant = before.filter(r => r.createdAt === at && expected.has(r.todoId)).length;
    assert.ok(before.every(r => r.title === plain.title && r.notes === plain.notes));
    assert.deepEqual(hints(before), expected);
    const projected = hints(before).size;
    assert.deepEqual(active(), []);
    assert.deepEqual(fireDueTodoReminders(db, at), [owner.principalId]);
    assert.deepEqual(fireDueTodoReminders(db, at), []);
    assert.deepEqual(hints(active()), expected);
    const delivered = hints(active()).size;
    assert.equal(notifications(db), 3);
    assert.deepEqual(listPersonalTodos(db, { principalId: "other" }), []);
    assert.deepEqual(listActiveTodoReminders(db, "other"), []);
    // Later checks, edits and completion do not reinterpret the issued event.
    observe(db, other, "later", high(at + minute));
    const edit = updatePersonalTodo(db, { ...params, now: at + minute + 1, title: "复验" });
    assert.ok(edit.ok);
    assert.equal(Object.hasOwn(edit.todo, "watchHint"), false);
    assert.deepEqual(hints(list()), expected);
    const done = setPersonalTodoStatus(db, { ...params, now: at + minute + 2, status: "DONE" });
    assert.ok(done.ok);
    assert.equal(Object.hasOwn(done.todo, "watchHint"), false);
    assert.deepEqual(hints(listPersonalTodos(db, { ...owner, status: "DONE" })).get(first.todoId), expected.get(first.todoId));
    assert.deepEqual(hints(active()), new Map([[second.todoId, expected.get(second.todoId)]]));
    const rows = db.prepare("SELECT * FROM personal_todos").all();
    const audit = db.prepare("SELECT details_json FROM audit_events WHERE entity_type='personal_todo'").all();
    const stored = [...rows, ...audit].filter(r => /watchHint|watch_hint|watch_id|watchId/u.test(JSON.stringify(r))).length;
    const copy = JSON.stringify(rows.map(r => [r.title, r.notes, r.source_label]));
    for (const id of [w.watchId, other.watchId]) assert.ok(!copy.includes(id.slice(-8)));
    const fields = new Set(["principalId", "scopeId", "runtimeEpoch", "conversationId", "remindAt", "version"]);
    for (const row of audit) {
      const data = JSON.parse(String(row.details_json));
      assert.ok(Object.keys(data).every(key => fields.has(key)));
      assert.equal(data.principalId, owner.principalId);
      assert.equal(data.scopeId, owner.scopeId);
    }
    // A source read failure hides the complete affected projection. Merely
    // revoking model disclosure must not hide authorized local history.
    registerWatchTodoAuthority(db, (actor, id) => id === w.watchId && Boolean(repo.get(actor, id)));
    assert.deepEqual(hints(list()), new Map([[first.todoId, expected.get(first.todoId)]]));
    assert.deepEqual(active().map(r => r.todoId), [radar.todo.todoId]);
    authorizeFixture(db);
    revokeVaultPolicy(db, owner);
    assert.deepEqual(hints(list()), expected);
    for (const binding of ["beta", "alpha"]) {
      rotateVaultBinding(db, owner.principalId, owner.scopeId, binding);
      assert.deepEqual(list().map(r => r.todoId), [radar.todo.todoId]);
      assert.deepEqual(active().map(r => r.todoId), [radar.todo.todoId]);
    }
    const measured = { sameInstant, projected, delivered, afterRegrant: hints(list()).size,
      ordinary: active().length, stored };
    assert.deepEqual(measured, { sameInstant: 2, projected: 2, delivered: 2, afterRegrant: 0, ordinary: 1, stored: 0 });
    clean(db);
    return measured;
  } finally { db.close(); }
}

function noResolver() {
  const { db, repo, w } = setup(":memory:", false);
  try {
    observe(db, w, "A", low(now));
    assert.equal(observe(db, w, "B", high(now + minute)).notify, true);
    assert.equal(repo.canRead(w), true);
    assert.equal(db.prepare("SELECT count(*) n FROM watch_reminders").get()?.n, 1);
    // Scope and stored binding alone cannot establish current read access
    // to all local originals. A disconnected host must fail closed.
    assert.deepEqual(fireDueTodoReminders(db, now + minute), []);
    assert.deepEqual(listPersonalTodos(db, owner), []);
    clean(db);
  } finally { db.close(); }
}

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const due = now + minute;
const start = (checkId: string, at = due, trigger: "manual" | "scheduled" = "manual") => ({ checkId, now: at, trigger });
const cost0 = { requests: 0, heldMu: 0, settledMu: 0, conservativeMu: 0, unresolved: 0 };
const count = (db: DatabaseSync, table: string) => Number(db.prepare("SELECT count(*) n FROM " + table).get()?.n);
const totals = (db: DatabaseSync) => ["watch_checks", "watch_versions", "watch_bodies", "watch_events",
  "watch_reminders", "personal_todos"].map(name => count(db, name));
const notifications = (db: DatabaseSync) => Number(db.prepare(
  "SELECT count(*) n FROM audit_events WHERE event_type='todo_reminder_fired'").get()?.n);

function explicit() {
  const { db, repo, w, task } = setup();
  try {
    assert.deepEqual(totals(db), [0, 0, 0, 0, 0, 0]);
    assert.deepEqual(repo.create(intent(task)), w);
    assert.deepEqual(repo.receipt(owner, "watch"), w);
    assert.throws(() => repo.create(intent(task, "watch", url + "2")), /watch_receipt_conflict/u);
    const bad = intent(task, "bad");
    for (const candidate of [{ ...bad, runtimeEpoch: "old" }, { ...bad, vaultBinding: "unknown" },
      { ...bad, origin: { ...bad.origin, revision: 2 } }, { ...bad, origin: { ...bad.origin, gapIndex: 1 } },
      { ...bad, origin: { kind: "wiki" as const, proposalId: "not-published", claimId: "claim" } }]) {
      assert.throws(() => repo.create(candidate), /watch_blocked/u);
    }
    for (const candidate of [{ ...bad, intervalMinutes: 0 }, { ...bad, intervalMinutes: 1441 },
      { ...bad, quoteReserveMu: 100 }, { ...bad, quoteTarget: model },
      { ...bad, quoteTarget: model, quoteReserveMu: 0 }]) {
      assert.throws(() => repo.create(candidate), /watch_invalid/u);
    }
    assert.equal(count(db, "watches"), 1);
    assert.equal(count(db, "watch_rules"), 1);
    const store = createCognitiveStore(db);
    const ordinary = (text: string) => store.enqueue(owner, { kind: "url", hash: digest(text), title: "旧投递", url, text, now });
    const first = ordinary(a);
    assert.equal(first.duplicate, false);
    assert.deepEqual(repo.due(owner, due - 1), []);
    assert.deepEqual(repo.dueOwners(due), [owner]);
    assert.throws(() => repo.begin(w, start("early", now, "scheduled")), /watch_rate_limited/u);
    assert.throws(() => repo.begin(w, { ...start("billed", now), ownerTaskId: "cognitive:radar:" + randomUUID() }), /watch_blocked/u);
    const prefix = "资料\n";
    const layout = prefix + a + "\n第 2 版页尾";
    const observations = [low(now), low(due), observation(layout, a, 2, "unmet", now + 2 * minute),
      high(now + 3 * minute), high(now + 4 * minute)];
    for (const [i, input] of observations.entries()) {
      const id = "fact" + i;
      const trigger = i === 0 ? "manual" : "scheduled";
      const request = start(id, input.now, trigger);
      if (i > 0) assert.deepEqual(repo.due(owner, input.now).map(r => r.watchId), [w.watchId]);
      const current = repo.begin(w, request);
      assert.equal(current.replay, false);
      assert.equal(current.check.status, "running");
      assert.equal(repo.begin(w, request).replay, true);
      assert.throws(() => repo.begin(w, start("concurrent", input.now)), /watch_busy/u);
      assert.deepEqual(repo.dueOwners(input.now + minute), []);
      const { check, notify } = repo.finish(w, id, input);
      assert.equal(check.outcome, ["baseline", "unchanged", "unmet", "met", "unchanged"][i]);
      assert.equal(check.seq, i + 1);
      assert.equal(Boolean(check.eventId), i === 2 || i === 3);
      assert.equal(notify, i === 3);
      assert.equal(Boolean(check.todoId), notify);
      assert.equal(repo.finish(w, id, { ...input, now: input.now + 15 }).notify, false);
      assert.deepEqual(repo.begin(w, request), { replay: true, check });
      assert.throws(() => repo.begin(w, start(id, input.now, trigger === "manual" ? "scheduled" : "manual")),
        /watch_receipt_conflict/u);
      assert.throws(() => repo.finish(w, id, i >= 3 ? low(input.now) : high(input.now)), /watch_receipt_conflict/u);
      assert.throws(() => repo.begin(w, start("early", input.now + minute - 1)), /watch_rate_limited/u);
      assert.deepEqual(repo.cost(w, id), cost0);
      const body = repo.snapshot(w, check.versionId!);
      assert.ok(body);
      assert.equal(body.version, [1, 1, 2, 3, 3][i]);
      assert.equal(body.text, input.text);
      assert.equal(body.contentSha256, digest(input.text));
      assert.equal(body.coverage, "extracted");
      assert.equal(body.format, "utf-8");
      assert.equal(check.previousVersionId, repo.check(w, "fact" + (i - 1))?.versionId ?? null);
      const proof = check.assessment!;
      assert.equal(Buffer.from(body.text).subarray(proof.startByte!, proof.endByte!).toString(), i < 3 ? a : b);
      assert.equal(proof.startByte, i === 2 ? Buffer.byteLength(prefix) : 0);
      assert.deepEqual(fireDueTodoReminders(db, input.now), notify ? ["owner"] : []);
      assert.deepEqual(fireDueTodoReminders(db, input.now), []);
    }
    assert.deepEqual(totals(db), [5, 3, 3, 2, 1, 1]);
    assert.deepEqual(repo.history(w, 2).map(r => r.seq), [5, 4]);
    assert.deepEqual(repo.history(w, 2, 4).map(r => r.seq), [3, 2]);
    assert.deepEqual(repo.history(w, 2, 2).map(r => r.seq), [1]);
    assert.throws(() => repo.history(w, 101), /watch_invalid/u);
    assert.deepEqual(ordinary(b), { duplicate: true, item: first.item });
    assert.equal(count(db, "cognitive_items"), 1);
    assert.equal(first.item.capture_text, a);
    assert.equal(notifications(db), 1);
    const todos = listActiveTodoReminders(db, owner.principalId);
    assert.deepEqual(todos.map(t => t.todoId), [repo.check(w, "fact3")!.todoId]);
    assert.doesNotMatch(JSON.stringify(todos), /Cobalt|Linux|example\.invalid/u);
    assert.equal(count(db, "budget_reservations"), 0);
    clean(db);
  } finally { db.close(); }
}

function returnTrip() {
  const { db, repo, w, task } = setup();
  try {
    const first = observe(db, w, "A", low(now));
    const second = observe(db, w, "B", high(due));
    const third = observe(db, w, "A2", low(now + 2 * minute));
    assert.deepEqual([first.notify, second.notify, third.notify], [false, true, false]);
    assert.deepEqual(totals(db), [3, 3, 2, 2, 1, 1]);
    assert.notEqual(first.check.versionId, third.check.versionId);
    assert.equal(repo.first(w)?.checkId, "A");
    assert.equal(repo.latest(w)?.checkId, "A2");
    const a2 = repo.snapshot(w, third.check.versionId!);
    assert.equal(a2?.parentVersionId, second.check.versionId);
    assert.equal(a2?.contentSha256, repo.snapshot(w, first.check.versionId!)?.contentSha256);
    const again = observe(db, w, "B2", high(now + 3 * minute));
    assert.equal(again.notify, true);
    assert.notEqual(again.check.eventId, second.check.eventId);
    assert.notEqual(again.check.todoId, second.check.todoId);
    assert.equal(observe(db, w, "B3", high(now + 4 * minute)).notify, false);
    assert.deepEqual(totals(db), [5, 4, 2, 3, 2, 2]);
    assert.deepEqual(fireDueTodoReminders(db, now + 4 * minute), ["owner"]);
    assert.equal(notifications(db), 2);
    const sibling = repo.create(intent(task, "sibling"));
    assert.equal(sibling.sourceId, w.sourceId);
    assert.equal(repo.snapshot(sibling, first.check.versionId!), null);
    const prior = observe(db, sibling, "B", high(now + 5 * minute));
    assert.equal(prior.check.versionId, again.check.versionId);
    assert.equal(prior.notify, false);
    assert.equal(observe(db, sibling, "A", low(now + 6 * minute)).notify, false);
    const original = observe(db, w, "B4", high(now + 7 * minute));
    assert.equal(original.notify, false);
    assert.equal(original.check.outcome, "unchanged");
    assert.equal(original.check.eventId, null);
    assert.equal(original.check.previousVersionId, again.check.versionId);
    assert.equal(observe(db, sibling, "B2", high(now + 8 * minute)).notify, true);
    assert.deepEqual(totals(db), [9, 6, 2, 5, 3, 3]);
    assert.deepEqual(fireDueTodoReminders(db, now + 9 * minute), ["owner"]);
    assert.equal(notifications(db), 3);
    clean(db);
  } finally { db.close(); }
}

// Storage-only impact identities. Each row supplies an independently
// specified observation; changing the subject/scope here does not grant the
// runtime permission to detach a watch from its selected upstream premise.
function factIdentity() {
  const ram = { ...rule, metric: "RAM", unit: "GiB" };
  const ram4 = "Cobalt 3.7 Linux RAM: 4 GiB。", ram5 = "Cobalt 3.7 Linux RAM: 5 GiB。";
  const gpu = "Cobalt 3.7 Linux GPU: 4 核。", unit = "Cobalt 3.7 Linux CPU: 4 线程。";
  const version = "Cobalt 3.8 Linux CPU: 4 核。", scope = "Cobalt 3.7 Windows CPU: 4 核。";
  const formatted = "Cobalt 3.7 Linux CPU: 4.0 核。", higher = "Cobalt 3.7 Linux CPU: 5 核。";
  const lower = { ...rule, threshold: 3 };
  type Event = "rule" | "both" | "content" | "confirmed";
  type Case = [name: string, initial: string, next: typeof rule, body: string, quote: string, value: number,
    event: Event | null, notify: boolean, pending?: [string, Event], status?: "met" | "unmet"];
  const cases: Case[] = [
    ["equal RAM", b + ram4, ram, b + ram4, ram4, 4, "rule", true],
    ["added RAM", b, ram, b + ram4, ram4, 4, "both", true],
    ["larger RAM", b + ram5, ram, b + ram5, ram5, 5, "rule", true],
    ["RAM confirmed", b + ram4, ram, b + ram4, ram4, 4, "confirmed", true, [b + ram4, "rule"]],
    ["added then confirmed", b, ram, b + ram4, ram4, 4, "confirmed", true, [b + ram4, "both"]],
    ["threshold only", b, lower, b, b, 4, "rule", false],
    ["operator only", b, { ...rule, operator: "eq" }, b, b, 4, "rule", false],
    ["same after unknown", b, lower, b, b, 4, null, false, [b, "rule"]],
    ["metric only", b + gpu, { ...rule, metric: "GPU" }, b + gpu, gpu, 4, "rule", true],
    ["unit only", b, { ...rule, unit: "线程" }, unit, unit, 4, "both", true],
    ["subject only", b, { ...rule, subject: "Cobalt 3.8" }, version, version, 4, "both", true],
    ["scope only", b, { ...rule, scope: "Windows" }, scope, scope, 4, "both", true],
    ["different but unmet", b + ram4, { ...ram, threshold: 5 }, b + ram4, ram4, 4, "rule", false, undefined, "unmet"],
    ["same reformatted", b, lower, formatted, formatted, 4, "both", false],
    ["value only", b, rule, higher, higher, 5, "content", true],
    ["new bytes after unknown", b + ram4, ram, ram4, ram4, 4, "content", true, [b + ram4, "rule"]],
  ];
  let events = 0, reminders = 0, delayed = 0, replayed = 0, duplicates = 0;
  for (const [name, initial, next, body, quote, value, event, notify, pending, status = "met"] of cases) {
    const { db, repo, w } = setup();
    try {
      const first = observe(db, w, "cpu", observation(initial, b, 4, "met", now));
      assert.equal(first.check.outcome, "baseline");
      assert.equal(first.notify, false);
      const revised = repo.revise(w, { rule: next, intervalMinutes: 1, reviewAt: null, now: now + 1 });
      if (pending) {
        const trial = observe(db, revised, "unknown", { ...observation(pending[0], b, 4, "met", due), assessment: unknown });
        assert.equal(trial.check.outcome, "unknown");
        assert.equal(trial.notify, false);
        assert.equal(repo.lastKnown(revised)?.checkId, "cpu");
        assert.deepEqual(fireDueTodoReminders(db, due), []);
        delayed++;
      }
      const at = pending ? due + minute : due;
      const input = observation(body, quote, value, status, at);
      const result = observe(db, revised, "fresh", input);
      assert.equal(result.notify, notify, name);
      assert.equal(result.check.outcome, event ? status : "unchanged", name);
      assert.equal(Boolean(result.check.todoId), notify, name);
      const rows = db.prepare(`SELECT event_id,kind,check_id,rule_version,previous_version_id,version_id
        FROM watch_events WHERE watch_id=? ORDER BY created_at`).all(w.watchId);
      assert.deepEqual(rows.map(r => r.kind), [...(pending ? [pending[1]] : []), ...(event ? [event] : [])], name);
      assert.equal(new Set(rows.map(r => r.event_id)).size, rows.length);
      if (event) {
        const last = rows.at(-1)!;
        assert.deepEqual([last.event_id, last.check_id, last.rule_version, last.version_id],
          [result.check.eventId, "fresh", revised.ruleVersion, result.check.versionId]);
        assert.equal(last.previous_version_id, event === "confirmed" ? first.check.versionId : result.check.previousVersionId);
      } else assert.equal(result.check.eventId, null);
      const links = db.prepare("SELECT event_id,todo_id,rule_version FROM watch_reminders WHERE watch_id=?").all(w.watchId);
      assert.deepEqual(links.map(r => [r.event_id, r.todo_id, r.rule_version]),
        notify ? [[result.check.eventId, result.check.todoId, revised.ruleVersion]] : []);
      assert.deepEqual(fireDueTodoReminders(db, at), notify ? [owner.principalId] : []);
      assert.equal(notifications(db), Number(notify));
      events += rows.length;
      reminders += notifications(db);
      assert.deepEqual(repo.begin(revised, start("fresh", at + 1)), { check: result.check, replay: true });
      assert.deepEqual(repo.finish(revised, "fresh", { ...input, now: at + 1 }), { check: result.check, notify: false });
      replayed++;
      const repeat = observe(db, revised, "again", { ...input, now: at + minute });
      assert.equal(repeat.notify, false);
      assert.equal(repeat.check.eventId, null);
      assert.deepEqual(fireDueTodoReminders(db, at + minute), []);
      assert.equal(count(db, "watch_events"), rows.length);
      assert.equal(count(db, "personal_todos"), Number(notify));
      assert.equal(count(db, "watch_reminders"), Number(notify));
      duplicates += notifications(db) - Number(notify);
      clean(db);
    } finally { db.close(); }
  }
  const measured = { cases: cases.length, events, reminders, delayed, replayed, duplicates };
  assert.deepEqual(measured, { cases: 16, events: 19, reminders: 11, delayed: 4, replayed: 16, duplicates: 0 });
  return measured;
}

function revisions() {
  const { db, repo, w } = setup();
  try {
    const initial = observe(db, w, "first", low(now));
    const change = { rule: { ...rule, threshold: 2 }, reviewAt: null, intervalMinutes: 1, now: now + 1 };
    const second = repo.revise(w, change);
    assert.equal(second.ruleVersion, 2);
    assert.deepEqual(repo.revise(second, change), second);
    assert.throws(() => repo.begin(w, start("old", due)), /watch_stale/u);
    assert.throws(() => repo.begin(second, start("first", due)), /watch_receipt_conflict/u);
    const verified = observation(a, a, 2, "met", now + 1);
    const hit = observe(db, second, "rule", verified);
    assert.equal(hit.notify, true);
    assert.equal(hit.check.versionId, initial.check.versionId);
    assert.equal(db.prepare("SELECT kind FROM watch_events WHERE check_id='rule'").get()?.kind, "rule");
    assert.deepEqual(fireDueTodoReminders(db, now + 1), ["owner"]);
    const third = repo.revise(second, { ...change, rule: { ...rule, threshold: 1 }, now: now + 2 });
    assert.equal(observe(db, third, "also", { ...verified, now: now + 2 }).notify, false);
    const fourth = repo.revise(third, { ...change, rule: third.rule, intervalMinutes: 2, reviewAt: due, now: now + 3 });
    assert.throws(() => repo.begin(fourth, start("fast", now + 2 * minute + 1)), /watch_rate_limited/u);
    assert.equal(observe(db, fourth, "timing", { ...verified, now: now + 2 * minute + 2 }).check.eventId, null);
    const prefix = "修订：\n";
    const layout = observation(prefix + a, a, 2, "met", now + 5 * minute);
    assert.equal(observe(db, fourth, "same", layout).notify, false);
    assert.deepEqual(totals(db), [5, 2, 2, 3, 1, 1]);
    assert.equal(notifications(db), 1);
    assert.deepEqual(repo.history(fourth).map(c => c.ruleVersion), [4, 4, 3, 2, 1]);
    assert.deepEqual(repo.history(fourth).map(c => c.rule.threshold), [1, 1, 1, 2, 4]);
    const changed = repo.revise(fourth, { ...change, rule, now: now + 6 * minute });
    assert.equal(observe(db, changed, "both", high(now + 6 * minute)).notify, true);
    assert.equal(db.prepare("SELECT kind FROM watch_events WHERE check_id='both'").get()?.kind, "both");
    clean(db);
  } finally { db.close(); }
}

function authority() {
  const other = { ...owner, principalId: "other" };
  for (const issue of ["vault", "scope", "epoch", "acl", "runtime"]) {
    const { db, repo, w, task } = setup();
    try {
      rotateVaultBinding(db, other.principalId, other.scopeId, other.vaultBinding);
      const first = observe(db, w, "A", low(now));
      const second = observe(db, w, "B", high(due));
      const todoId = second.check.todoId!;
      const todo = { todoId, principalId: owner.principalId };
      assert.ok(getAuthorizedPersonalTodo(db, todo));
      assert.equal(getAuthorizedPersonalTodo(db, { ...other, todoId }), null);
      for (const imposter of [other, { ...owner, scopeId: "other" }, { ...owner, vaultBinding: "other" }]) {
        const forged = { ...w, ...imposter };
        assert.equal(repo.get(imposter, w.watchId), null);
        assert.equal(repo.receipt(imposter, w.receipt), null);
        assert.equal(repo.canRead(forged), false);
        assert.equal(repo.canRun(forged), false);
        assert.deepEqual(repo.history(forged), []);
        assert.equal(repo.snapshot(forged, first.check.versionId!), null);
        assert.equal(repo.cost(forged, "B"), null);
        assert.throws(() => repo.create({ ...intent(task, "wrong"), ...imposter }), /watch_blocked/u);
      }
      assert.equal(repo.begin(w, start("late", now + 2 * minute)).replay, false);
      if (issue === "vault") {
        for (const binding of ["beta", "alpha"]) rotateVaultBinding(db, owner.principalId, owner.scopeId, binding);
      } else if (issue === "scope") {
        db.exec("UPDATE scopes SET cancelled=1; UPDATE scopes SET cancelled=0");
      } else if (issue === "epoch") {
        db.exec("UPDATE scopes SET scope_epoch=scope_epoch+1");
      } else if (issue === "acl") {
        db.exec(`UPDATE scopes SET allowed_principals_json='["other"]';
          UPDATE scopes SET allowed_principals_json='["owner","other"]'`);
      } else {
        db.exec(`UPDATE runtime_epochs SET status='RETIRED';
          INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('new','trace2','ACTIVE')`);
      }
      assert.throws(() => repo.finish(w, "late", low(now + 2 * minute)), /watch_blocked/u);
      assert.equal(repo.interrupt(w, "late", "revoked", now + 2 * minute), true);
      assert.equal(repo.interrupt(w, "late", "revoked", now + 2 * minute), false);
      assert.equal(repo.get(owner, w.watchId), null);
      assert.equal(repo.receipt(owner, w.receipt), null);
      assert.throws(() => repo.create(intent(task)), /watch_blocked/u);
      assert.deepEqual(repo.list(owner), []);
      assert.deepEqual(repo.history(w), []);
      assert.deepEqual(repo.dueOwners(now + 4 * minute), []);
      assert.equal(repo.snapshot(w, second.check.versionId!), null);
      assert.equal(getAuthorizedPersonalTodo(db, todo), null);
      assert.equal(updatePersonalTodo(db, { ...todo, now: due, title: "changed" }).ok, false);
      assert.equal(setPersonalTodoStatus(db, { ...todo, now: due, status: "DONE" }).ok, false);
      assert.deepEqual(listPersonalTodos(db, owner), []);
      assert.deepEqual(fireDueTodoReminders(db, now + 3 * minute), []);
      assert.deepEqual(listActiveTodoReminders(db, owner.principalId), []);
      assert.equal(notifications(db), 0);
      assert.deepEqual(totals(db), [3, 2, 2, 1, 1, 1]);
      if (issue !== "runtime") assert.equal(db.prepare("SELECT read_revoked FROM watches").get()?.read_revoked, 1);
      clean(db);
    } finally { db.close(); }
  }
  const { db, repo, w } = setup();
  try {
    const first = observe(db, w, "A", low(now));
    repo.begin(w, start("next"));
    revokeVaultPolicy(db, owner);
    assert.equal(repo.canRead(w), true);
    assert.equal(repo.snapshot(w, first.check.versionId!)?.text, a);
    assert.equal(repo.canRun(w), false);
    assert.throws(() => repo.finish(w, "next", high(due)), /watch_blocked/u);
    repo.interrupt(w, "next", "disclosure_revoked", due);
    assert.deepEqual(repo.dueOwners(now + 4 * minute), []);
    assert.equal(repo.cancel(w, now + 3 * minute).active, false);
    assert.deepEqual(totals(db), [2, 1, 1, 0, 0, 0]);
    clean(db);
  } finally { db.close(); }
}

function invalidAndUnknown() {
  const { db, repo, w } = setup();
  try {
    assert.equal(observe(db, w, "empty", { ...low(now), assessment: unknown }).notify, false);
    assert.equal(repo.lastKnown(w), null);
    assert.equal(repo.first(w)?.checkId, "empty");
    const valid = high(due);
    repo.begin(w, start("retry"));
    for (const candidate of [{ ...valid, coverage: "truncated" as const },
      { ...valid, text: null }, { ...valid, text: a },
      { ...valid, assessment: { ...valid.assessment, endByte: b.length } },
      { ...valid, assessment: { ...valid.assessment, value: 2 } }]) {
      assert.throws(() => repo.finish(w, "retry", candidate), /watch_invalid/u);
      assert.equal(repo.latest(w)?.status, "running");
      assert.deepEqual(totals(db), [2, 1, 1, 0, 0, 0]);
    }
    const hit = repo.finish(w, "retry", valid);
    assert.equal(hit.notify, false);
    assert.equal(hit.check.outcome, "baseline");
    repo.begin(w, start("absent", now + 2 * minute));
    const missing = repo.finish(w, "absent", { text: null, assessment: unknown, now: now + 2 * minute });
    assert.equal(missing.check.outcome, "unknown");
    assert.equal(missing.check.versionId, null);
    assert.equal(repo.lastKnown(w)?.checkId, "retry");
    assert.equal(repo.get(w, w.watchId)?.baselineVersionId, hit.check.versionId);
    assert.equal(observe(db, w, "restored", high(now + 3 * minute)).notify, false);
    db.prepare("UPDATE watch_bodies SET content=? WHERE content_sha256=?").run(Buffer.from("lost"), digest(b));
    assert.equal(repo.snapshot(w, hit.check.versionId!), null);
    assert.equal(repo.snapshot(w, repo.first(w)!.versionId!)?.text, a);
    repo.begin(w, start("damaged", now + 4 * minute));
    assert.throws(() => repo.finish(w, "damaged", high(now + 4 * minute)), /watch_stale/u);
    assert.equal(repo.snapshot(w, hit.check.versionId!), null);
    assert.equal(repo.interrupt(w, "damaged", "unavailable", now + 4 * minute), true);
    assert.deepEqual(totals(db), [5, 2, 2, 1, 0, 0]);
    clean(db);
  } finally { db.close(); }
}

function recheck() {
  const { db, repo, w } = setup();
  try {
    observe(db, w, "A", low(now));
    const hit = observe(db, w, "B", high(due));
    const params = { principalId: owner.principalId, todoId: hit.check.todoId! };
    const ordinary = createPersonalTodo(db, { ...owner, title: "日常", now: due, remindAt: due, dedupeKey: "ordinary" });
    assert.ok(ordinary.ok);
    let local = true;
    let delivery = true;
    let attempts = 0;
    registerWatchTodoAuthority(db, (actor, id, delivering) => {
      attempts++;
      if (!local) throw new Error("local_read_unavailable");
      return actor.principalId === owner.principalId && actor.scopeId === owner.scopeId &&
        actor.vaultBinding === owner.vaultBinding && id === w.watchId &&
        (!delivering || (delivery && db.isTransaction));
    });
    assert.ok(getAuthorizedPersonalTodo(db, params));
    local = false;
    assert.equal(repo.canRead(w), true);
    assert.equal(getAuthorizedPersonalTodo(db, params), null);
    assert.deepEqual(listPersonalTodos(db, owner).map(t => t.todoId), [ordinary.todo.todoId]);
    assert.deepEqual(fireDueTodoReminders(db, due), ["owner"]);
    assert.deepEqual(listActiveTodoReminders(db, owner.principalId).map(t => t.todoId), [ordinary.todo.todoId]);
    assert.equal(notifications(db), 1);
    local = true;
    delivery = false;
    assert.ok(getAuthorizedPersonalTodo(db, params));
    assert.deepEqual(fireDueTodoReminders(db, due + 1), []);
    delivery = true;
    assert.deepEqual(fireDueTodoReminders(db, due + 2), ["owner"]);
    assert.equal(notifications(db), 2);
    assert.equal(listActiveTodoReminders(db, owner.principalId).length, 2);
    local = false;
    assert.equal(listActiveTodoReminders(db, owner.principalId).length, 1);
    assert.equal(attempts >= 9, true);
    clean(db);
  } finally { db.close(); }
}

function fairScheduling() {
  const { db, repo, task } = setup();
  try {
    for (let n = 1; n < 12; n++) repo.create(intent(task, "watch" + n));
    const other = { ...owner, principalId: "other" };
    rotateVaultBinding(db, other.principalId, other.scopeId, other.vaultBinding);
    const parallel = repo.create(intent(report(db, other, epoch, "second")));
    const first = repo.list(owner, 6);
    const next = repo.list(owner, 6, first.at(-1)!);
    assert.equal(new Set(first.concat(next).map(r => r.watchId)).size, 12);
    assert.notEqual(first[0]!.sourceId, parallel.sourceId);
    assert.deepEqual(repo.list(owner, 1, next.at(-1)!), []);
    assert.deepEqual(repo.dueOwners(due - 1), []);
    assert.deepEqual(repo.dueOwners(due), [other, owner]);
    const batch = repo.due(owner, due);
    assert.equal(batch.length, 10);
    for (const watch of batch) {
      assert.equal(repo.defer(watch, due), true);
      assert.equal(repo.defer(watch, due + minute), false);
    }
    const later = repo.due(owner, due);
    assert.equal(later.length, 2);
    assert.equal(new Set(batch.concat(later).map(r => r.watchId)).size, 12);
    assert.equal(count(db, "watch_checks"), 0);
    repo.begin(parallel, start("scheduled", due, "scheduled"));
    assert.equal(repo.defer(parallel, due), false);
    assert.deepEqual(repo.dueOwners(due), [owner]);
    revokeVaultPolicy(db, owner);
    assert.deepEqual(repo.dueOwners(due + minute), []);
    assert.equal(repo.interrupt(parallel, "scheduled", "cancelled", due), true);
    assert.deepEqual(repo.dueOwners(due + minute), [other]);
    db.exec("UPDATE vault_recovery SET blocked=1");
    assert.deepEqual(repo.dueOwners(due + minute), []);
    assert.throws(() => repo.begin(parallel, start("later", due + minute)), /watch_blocked/u);
    clean(db);
  } finally { db.close(); }
}

function cancelled() {
  for (const action of ["cancel", "revise"]) {
    const { db, repo, w } = setup();
    try {
      observe(db, w, "first", low(now));
      const hit = observe(db, w, "second", high(due));
      repo.begin(w, start("later", now + 2 * minute));
      const at = now + 2 * minute + 5;
      const result = action === "cancel" ? repo.cancel(w, at) : repo.revise(w, {
        rule: { ...rule, threshold: 5 }, intervalMinutes: 1, reviewAt: null, now: at,
      });
      assert.equal(result.active, action !== "cancel");
      if (action === "cancel") assert.deepEqual(repo.cancel(w, at + 1), result);
      assert.equal(repo.check(w, "later")?.reason, action === "cancel" ? "cancelled" : "rule_changed");
      assert.equal(repo.finish(w, "second", high(due)).notify, false);
      assert.throws(() => repo.finish(w, "later", low(at)), /watch_stale/u);
      assert.throws(() => repo.begin(w, start("stale", at + minute)), /watch_stale/u);
      assert.equal(repo.begin(w, start("later", at)).replay, true);
      assert.deepEqual(fireDueTodoReminders(db, at), []);
      assert.equal(notifications(db), 0);
      assert.equal(repo.snapshot(w, hit.check.versionId!)?.text, b);
      assert.equal(listPersonalTodos(db, owner).length, 1);
      assert.deepEqual(totals(db), [3, 2, 2, 1, 1, 1]);
      clean(db);
    } finally { db.close(); }
  }
}

function charge(db: DatabaseSync, ownerTaskId: string, conversationId: string, requestId: string, at: number) {
  db.prepare("INSERT INTO conversation_scopes VALUES(?,?,?,?,?)").run(
    epoch, conversationId, owner.scopeId, owner.principalId, at);
  reserveBudget(db, { runtimeEpoch: epoch, requestId, ownerTaskId, conversationId,
    purpose: "router", upperMu: 100, now: at, settleTimeoutMs: 500, binding: {} });
}
function financial() {
  const { db, repo, task, w } = setup();
  try {
    const paid = repo.create({ ...intent(task, "paid"), quoteTarget: model, quoteReserveMu: 100 });
    const ownerTaskId = "cognitive:radar:" + randomUUID();
    repo.begin(paid, { ...start("same"), ownerTaskId });
    repo.begin(w, start("same"));
    charge(db, ownerTaskId, "88", "watch-fee", due);
    assert.deepEqual(repo.cost(paid, "same"), { ...cost0, requests: 1, heldMu: 100, unresolved: 1 });
    assert.deepEqual(repo.cost(w, "same"), cost0);
    assert.equal(repo.cost(w, "missing"), null);
    repo.cancel(paid, due + 200);
    assert.equal(repo.cost(paid, "same")?.heldMu, 100);
    assert.deepEqual(chargeBoundExpiredReservations(db, { now: due + 499 }), []);
    assert.deepEqual(chargeBoundExpiredReservations(db, { now: due + 500 }), ["watch-fee"]);
    assert.deepEqual(repo.cost(paid, "same"), { ...cost0, requests: 1, conservativeMu: 100, unresolved: 1 });
    const bill = { requestId: "watch-fee", billEventKey: "bill", actualMu: 60, actorId: "owner",
      evidenceRef: "fixture:confirmed", now: due + 700 };
    assert.equal(correctChargedBoundReservation(db, bill).deltaMu, -40);
    assert.equal(correctChargedBoundReservation(db, bill).duplicate, true);
    assert.deepEqual(repo.cost(paid, "same"), { ...cost0, requests: 1, settledMu: 60 });
    assert.throws(() => repo.finish(paid, "same", high(due + 800)), /watch_stale/u);
    assert.equal(count(db, "budget_reservations"), 1);
    assert.deepEqual(totals(db), [2, 0, 0, 0, 0, 0]);
    db.exec("UPDATE conversation_scopes SET principal_id='other' WHERE conversation_id='88'");
    assert.throws(() => repo.cost(paid, "same"), /watch_blocked/u);
    clean(db);
  } finally { db.close(); }
}

// Re-checking the very same bytes after a new grant is a new capture,
// not permission to read a prior generation's metadata or version IDs.
function newGeneration() {
  for (const change of ["binding", "acl", "scopeEpoch", "runtimeEpoch"]) {
    const { db, repo, w } = setup();
    try {
      const before = observe(db, w, "orig", low(now));
      if (change === "binding") {
        for (const binding of ["beta", "alpha"]) rotateVaultBinding(db, owner.principalId, owner.scopeId, binding);
      } else if (change === "acl") {
        db.exec(`UPDATE scopes SET allowed_principals_json='["other"]';
          UPDATE scopes SET allowed_principals_json='["owner","other"]'`);
      } else if (change === "scopeEpoch") db.exec("UPDATE scopes SET scope_epoch=scope_epoch+1");
      else db.exec(`UPDATE runtime_epochs SET status='RETIRED';
        INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('new','trace2','ACTIVE')`);
      const task = report(db, owner, change === "runtimeEpoch" ? "new" : epoch, "fresh-task");
      const fresh = repo.create(intent(task, "fresh"));
      assert.equal(repo.canRead(w), false);
      const after = observe(db, fresh, "now", low(due));
      assert.equal(after.notify, false);
      assert.equal(after.check.outcome, "baseline");
      assert.notEqual(after.check.versionId, before.check.versionId, change + ": old version reference");
      assert.equal(repo.snapshot(fresh, before.check.versionId!), null);
      const current = repo.snapshot(fresh, after.check.versionId!);
      assert.equal(current?.capturedAt, due);
      assert.equal(current?.checkId, "now");
      assert.equal(current?.parentVersionId, null);
      assert.equal(current?.version, 1);
      assert.equal(repo.snapshot(w, before.check.versionId!), null);
      assert.deepEqual(totals(db), [2, 2, 2, 0, 0, 0]);
      clean(db);
    } finally { db.close(); }
  }
}

// All contenders open independent file-backed connections and cross the same
// ready barrier. Losers cannot submit work merely because they saw a row.
type Race = "same" | "trigger" | "commit";
async function contender() {
  const { file, mode, index } = workerData as { file: string; mode: Race; index: number };
  const db = openGovernanceDb(file).db;
  try {
    const repo = createWatchStore(db), watch = repo.receipt(owner, "watch")!;
    const go = once(parentPort!, "message");
    parentPort!.postMessage("ready");
    await go;
    if (mode === "commit") {
      parentPort!.postMessage(repo.finish(watch, "B", high(due)).notify ? "emit" : "ignore");
    } else {
      const request = mode === "same" || index === 0 ? start("B") : start("other", due, "scheduled");
      const { replay } = repo.begin(watch, request);
      parentPort!.postMessage(replay ? "replay" : "run");
    }
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "watch_busy") throw error;
    parentPort!.postMessage("busy");
  } finally { db.close(); }
}
async function race(root: string, mode: Race) {
  const file = path.join(root, "race-" + mode + ".sqlite");
  const { db, repo, w } = setup(file);
  try {
    observe(db, w, "A", low(now));
    if (mode === "commit") repo.begin(w, start("B"));
    const workers = [0, 1].map(index => new Worker(new URL(import.meta.url), { workerData: { file, mode, index } }));
    try {
      await Promise.all(workers.map(async worker => assert.deepEqual(await once(worker, "message"), ["ready"])));
      const results = workers.map(worker => once(worker, "message"));
      const exits = workers.map(worker => once(worker, "exit"));
      for (const worker of workers) worker.postMessage("go");
      assert.deepEqual((await Promise.all(results)).flat().sort(),
        mode === "commit" ? ["emit", "ignore"] : mode === "same" ? ["replay", "run"] : ["busy", "run"]);
      assert.deepEqual(await Promise.all(exits), [[0], [0]]);
    } finally { await Promise.all(workers.map(worker => worker.terminate())); }
    const id = repo.latest(w)!.checkId;
    if (mode !== "commit") assert.equal(repo.finish(w, id, high(due)).notify, true);
    assert.deepEqual(totals(db), [2, 2, 2, 1, 1, 1]);
    assert.deepEqual(fireDueTodoReminders(db, due), ["owner"]);
    assert.deepEqual(fireDueTodoReminders(db, due), []);
    assert.equal(notifications(db), 1);
    clean(db);
  } finally { db.close(); }
}

const cuts = ["reserved", "todo-inside", "committed", "delivered"] as const;
type Cut = typeof cuts[number];
function victim(file: string, point: Cut) {
  const db = openGovernanceDb(file).db;
  authorizeFixture(db);
  const repo = createWatchStore(db);
  const watch = repo.receipt(owner, "paid")!;
  const ownerTaskId = "cognitive:radar:" + randomUUID();
  repo.begin(watch, { ...start("B"), ownerTaskId });
  charge(db, ownerTaskId, "101", "physical", due);
  if (point === "reserved") stopHere(point);
  settleBudgetReservation(db, { requestId: "physical", actualMu: 60, eventKey: "real-settlement", now: due });
  if (point === "todo-inside") {
    db.function("watch_cut", () => {
      assert.equal(db.isTransaction, true);
      return stopHere(point);
    });
    db.exec(`CREATE TEMP TRIGGER after_projection AFTER INSERT ON watch_reminders
      BEGIN SELECT watch_cut(); END`);
  }
  assert.equal(repo.finish(watch, "B", high(due)).notify, true);
  if (point === "committed") stopHere(point);
  assert.deepEqual(fireDueTodoReminders(db, due), ["owner"]);
  stopHere(point);
}
async function interruption(root: string, point: Cut) {
  const file = path.join(root, point + ".sqlite");
  const initial = setup(file);
  try {
    initial.repo.cancel(initial.w, now);
    const paid = initial.repo.create({ ...intent(initial.task, "paid"), quoteTarget: model, quoteReserveMu: 100 });
    observe(initial.db, paid, "A", low(now));
  } finally { initial.db.close(); }
  await killAt(import.meta.url, file, point);
  const committed = point === "committed" || point === "delivered";
  for (let pass = 0; pass < 2; pass++) {
    const db = openGovernanceDb(file).db;
    try {
      authorizeFixture(db);
      const repo = createWatchStore(db), w = repo.receipt(owner, "paid")!;
      const current = due + 2 * minute + pass;
      assert.equal(repo.recover(current), !committed && !pass ? 1 : 0);
      assert.equal(repo.check(w, "B")?.status, committed ? "finished" : "interrupted");
      assert.equal(repo.begin(w, start("B", current)).replay, true);
      if (committed) assert.equal(repo.finish(w, "B", high(current)).notify, false);
      else {
        assert.equal(repo.latest(w)?.reason, "host_interrupted");
        assert.deepEqual(repo.dueOwners(current), []);
        assert.throws(() => repo.finish(w, "B", high(current)), /watch_stale/u);
      }
      assert.deepEqual(totals(db), committed ? [2, 2, 2, 1, 1, 1] : [2, 1, 1, 0, 0, 0]);
      assert.deepEqual(fireDueTodoReminders(db, current), point === "committed" && !pass ? ["owner"] : []);
      assert.equal(notifications(db), committed ? 1 : 0);
      assert.deepEqual(chargeBoundExpiredReservations(db, { now: current }), pass || point !== "reserved" ? [] : ["physical"]);
      assert.deepEqual(repo.cost(w, "B"), point === "reserved" ?
        { ...cost0, requests: 1, unresolved: 1, conservativeMu: 100 } : { ...cost0, requests: 1, settledMu: 60 });
      assert.equal(count(db, "budget_reservations"), 1);
      assert.equal(repo.receipt(owner, "watch")?.active, false);
      assert.equal(repo.recover(current + 1), 0);
      clean(db);
    } finally { db.close(); }
  }
}

if (!isMainThread) await contender();
else if (process.argv[2] === "--victim") victim(process.argv[3]!, process.argv[4] as Cut);
else {
  const root = mkdtempSync(path.join(tmpdir(), "aegis-m4-watch-"));
  try {
    deferredFairness();
    delayedConfirmation();
    noResolver();
    const hints = watchHints();
    explicit();
    returnTrip();
    revisions();
    const impact = factIdentity();
    authority();
    newGeneration();
    recheck();
    invalidAndUnknown();
    fairScheduling();
    cancelled();
    financial();
    for (const mode of ["same", "trigger", "commit"] as const) await race(root, mode);
    for (const cut of cuts) await interruption(root, cut);
    console.log(JSON.stringify({ status: "PASS", schema: 5000, delayedConfirmation: 3, observations: 5,
      versions: 3, returnTrip: [3, 2, 1], retrigger: 2, races: 3, killPoints: cuts.length,
      reopensPerPoint: 2, watchHints: hints, factIdentity: impact, ...platform }));
  } finally { await rmDirWithRetry(root); }
}
