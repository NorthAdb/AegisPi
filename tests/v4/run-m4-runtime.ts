// H01/H02 through a real HTTP console, scheduler, Pi adapter, account ledger
// and todo delivery. Only the webpage and the local provider are synthetic.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setBudgetAccountLimit } from "../../src/governance/budget.ts";
import { fireDueTodoReminders } from "../../src/governance/todos.ts";
import { revokeVaultPolicy } from "../../src/governance/vault-ledger.ts";
import { owner, router } from "../v3/cognitive-fixture.ts";
import { approve, archive, check, intent, model, pageA, pageB, rule, startLab, statement } from "./m4-http-fixture.ts";

const lab = await startLab();
const { state, url, fake, vault } = lab;
let api: Awaited<ReturnType<typeof lab.open>> | undefined;
try {
  const client = api = await lab.open();
  const { host, call, json } = client;
  const db = host.govDb;
  const total = async () => (await fake.stats()).totalPhysicalRequests;
  const count = (sql: string) => Number(db.prepare("SELECT count(*) n FROM " + sql).get()?.n);
  const totals = () => [count("watch_reminders"), count("audit_events WHERE event_type='todo_reminder_fired'")];
  let cancelled = 0;
  const cancel = async (watchId: string, ruleVersion = 1) => {
    const request = { watchId, ruleVersion };
    assert.equal((await json("/watch/cancel", request)).watch.active, false);
    assert.equal((await json("/watch/cancel", request)).watch.active, false);
    cancelled++;
  };
  const detail = (watchId: string) => json("/watch/detail", { watchId });
  async function reject(route: string, payload: object, code: number, reason?: string) {
    const response = await call("/watch/" + route, payload);
    assert.equal(response.status, code, route);
    assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/iu);
    const data = await response.json();
    if (reason) assert.equal(data.error, "watch_" + reason);
    for (const literal of [statement, pageA, pageB, url]) assert(!JSON.stringify(data).includes(literal));
  }
  const advance = async (body: string, ms = 60_001) => {
    state.body = body;
    await client.tick(state.now += ms);
  };
  // A normal inbox item remains one archive even when a separate user
  // decision later authorizes checking that exact URL repeatedly.
  const ordinary = await archive(client, fake, url, pageA);
  const frozen = readFileSync(join(vault, ordinary.rawPath, "source.md"));
  const offset = state.requests;
  assert.equal(offset, 1);
  const local = await archive(client, fake);
  const { origin, path } = await approve(client, fake, local.itemId);
  const saved = readFileSync(join(vault, path));
  assert.equal(state.requests, offset);
  const chosen = await json("/watch/preview", { origin });
  assert.equal(chosen.decision.text, statement);
  assert.equal((await json("/watch/list", {})).watches.length, 0);
  assert.equal((await call("/watch/options", {}, null)).status, 401);
  assert.equal((await call("/watch/options", {}, undefined, lab.webOrigin)).status, 403);
  const input = intent(origin, url);
  await reject("create", { ...input, forced: true }, 400);
  await reject("create", { ...input, intervalMinutes: 0 }, 400);
  await reject("create", { ...input, url: url + "#fragment" }, 400);
  await reject("create", { ...input, rule: { ...rule, scope: "Windows" } }, 403);
  await reject("choices", { proposalId: randomUUID() }, 404);
  assert.equal(count("watches"), 0);
  const before = await total();
  const pair = await Promise.all([json("/watch/create", input), json("/watch/create", input)]);
  const watchId: string = pair[0].watch.watchId;
  const key = { watchId, ruleVersion: 1 };
  assert.equal(pair[1].watch.watchId, watchId);
  assert.equal((await json("/watch/receipt", { receipt: input.receipt })).watch.watchId, watchId);
  await reject("create", { ...input, intervalMinutes: 2 }, 409, "receipt_conflict");
  assert.deepEqual([state.requests, count("watches"), count("watch_checks")], [offset, 1, 0]);
  const first = check(watchId);
  const a = (await json("/watch/check", first)).check;
  assert.deepEqual([a.outcome, a.assessment.value, a.notified], ["baseline", 2, false]);
  assert.deepEqual((await json("/watch/check", first)).check, a);
  await reject("check", check(watchId), 409, "rate_limited");
  await advance(pageA, 59_999);
  assert.equal(state.requests, offset + 1);
  await advance(pageA, 1);
  await advance(pageA + "\nOther news.");
  assert.deepEqual(totals(), [0, 0]);
  // At the exact automatic tick, another manual request may not win a
  // second slot. Complete the original GET only after observing exclusion.
  const waiting = lab.hold();
  const firing = advance(pageB);
  await waiting;
  const running = (await detail(watchId)).watch.latest;
  assert.deepEqual([running.trigger, running.status], ["scheduled", "running"]);
  await reject("check", check(watchId), 409, "busy");
  await reject("check", { ...key, checkId: running.checkId }, 409, "receipt_conflict");
  const again = await json("/cognitive/capture-batch", { text: url });
  assert.deepEqual([again.items.length, again.items[0].duplicate, again.items[0].id], [1, true, ordinary.itemId]);
  assert.deepEqual(readFileSync(join(vault, ordinary.rawPath, "source.md")), frozen);
  lab.release(); await firing;
  fireDueTodoReminders(db, state.now);
  assert.deepEqual(totals(), [1, 1]);
  await advance(pageB);
  const entries = (await detail(watchId)).history.reverse();
  assert.deepEqual(entries.map((e: { outcome: string }) => e.outcome),
    ["baseline", "unchanged", "unmet", "met", "unchanged"]);
  assert.deepEqual(entries.map((e: { notified: boolean }) => e.notified), [false, false, false, true, false]);
  assert.equal(entries[3].delivered, true);
  assert.equal(new Set(entries.map((e: { checkId: string }) => e.checkId)).size, 5);
  assert.equal(new Set(entries.map((e: { versionId: string }) => e.versionId)).size, 3);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    assert.equal(e.previousVersionId, entries[i - 1]?.versionId ?? null);
    assert.deepEqual([e.cost.requests, e.cost.settledMu, e.coverage], [0, 0, "extracted"]);
    assert.equal((await json("/watch/locate", { watchId, checkId: e.checkId })).quote, i < 3 ? pageA : pageB);
  }
  assert.equal(state.requests, offset + 5);
  assert.deepEqual(readFileSync(join(vault, ordinary.rawPath, "source.md")), frozen);
  assert.equal(count("watch_events"), 2);
  await cancel(watchId);
  await advance(pageA);
  assert.equal(state.requests, offset + 5);
  assert.equal(await total(), before);
  assert.deepEqual(totals(), [1, 1]);

  const change = (await json("/watch/create", intent(origin, url))).watch.watchId;
  const original = check(change);
  const old = (await json("/watch/check", original)).check;
  assert.equal(old.assessment.status, "unmet");
  const revised = { watchId: change, ruleVersion: 1, rule: { ...rule, threshold: 2 }, intervalMinutes: 1, reviewAt: null };
  await json("/watch/revise", revised);
  await reject("check", original, 409, "stale");
  await reject("check", { ...original, ruleVersion: 2 }, 409, "receipt_conflict");
  const reassess = check(change, 2);
  const fresh = (await json("/watch/check", reassess)).check;
  assert.deepEqual([fresh.outcome, fresh.changed, fresh.notified, fresh.versionId], ["met", true, true, old.versionId]);
  assert.equal((await json("/watch/check", reassess)).check.checkId, reassess.checkId);
  assert.equal(count("watch_events WHERE kind='rule'"), 1);
  fireDueTodoReminders(db, state.now);
  assert.deepEqual(totals(), [2, 2]);
  await json("/watch/revise", { ...revised, ruleVersion: 2, intervalMinutes: 2 });
  await reject("check", check(change, 3), 409, "rate_limited");
  await cancel(change, 3);
  for (const action of ["cancel", "revise"]) {
    const id = (await json("/watch/create", intent(origin, url))).watch.watchId;
    const start = check(id);
    const pending = lab.hold();
    const work = json("/watch/check", start);
    await pending;
    assert.equal((await json("/watch/check", start)).check.status, "running");
    if (action === "cancel") await cancel(id);
    else await json("/watch/revise", { ...revised, watchId: id });
    lab.release();
    const record = (await work).check;
    assert.deepEqual([record.outcome, record.reason, record.versionId], ["interrupted",
      action === "cancel" ? "cancelled" : "rule_changed", null]);
    if (action === "revise") await cancel(id, 2);
  }
  const localObservations = count("watch_checks WHERE status='finished'");
  assert.equal(localObservations, 7);
  assert.equal(await total(), before);
  assert.deepEqual(totals(), [2, 2]);

  // Only a specifically accepted live quotation destination may inspect
  // the public webpage. The server, never matched/confidence, compares it.
  const { target } = await json("/watch/options", {});
  assert.equal(target.reserveMu, 100);
  const paid = () => json("/watch/create", { ...intent(origin, url), quoteTarget: target });
  await reject("create", { ...intent(origin, url), quoteTarget: { ...target, reserveMu: 99 } }, 403);
  const quoted = (await paid()).watch.watchId;
  const manual = check(quoted);
  const slot = host.config.modelSlots.find(s => s.slotName === "router")!;
  const probes = state.requests;
  for (const patch of [{ outboundAuthorized: false }, { priceSchedule: null }, { baseUrl: lab.webOrigin }]) {
    const prior = { ...slot };
    Object.assign(slot, patch);
    try { await reject("check", manual, 403, "blocked"); }
    finally { Object.assign(slot, prior); }
  }
  assert.deepEqual([state.requests, await total()], [probes, before]);
  const evidence = JSON.stringify({ evidenceQuote: pageB });
  const masks = [statement, path, local.rawPath, url, pageA, pageB];
  await fake.queue({ watchMarkers: masks, scripts: [
    model({ matched: true, confidence: 1, reason: "at least 4", evidenceQuote: pageA }),
    { kind: "text", modelId: router, text: evidence + "\n" + evidence },
    { kind: "text", modelId: router, text: "\x60\x60\x60json\n" + evidence + "\n\x60\x60\x60" },
  ] });
  const firstQuote = (await json("/watch/check", manual)).check;
  assert.deepEqual([firstQuote.assessment.status, firstQuote.assessment.value, firstQuote.notified], ["unmet", 2, false]);
  await advance(pageA);
  const repeated = (await detail(quoted)).watch.latest;
  assert.equal(repeated.trigger, "scheduled");
  assert.equal(repeated.versionId, firstQuote.versionId);
  assert.deepEqual(repeated.assessment, firstQuote.assessment);
  assert.deepEqual([repeated.outcome, repeated.notified, await total()], ["unchanged", false, before + 1]);
  assert.deepEqual(repeated.cost, { requests: 0, settledMu: 0, heldMu: 0, conservativeMu: 0, unresolved: 0 });
  await advance(pageB);
  assert.equal((await detail(quoted)).watch.latest.outcome, "unknown");
  assert.deepEqual(totals(), [2, 2]);
  await advance(pageB);
  const history = (await detail(quoted)).history.reverse();
  assert.equal(history.length, 4);
  const paidChecks = history.filter((c: { checkId: string }) => c.checkId !== repeated.checkId);
  assert.equal(paidChecks.length, 3);
  assert.deepEqual([paidChecks[2].assessment.value, paidChecks[2].outcome, paidChecks[2].notified], [4, "met", true]);
  const sent = (await fake.stats()).records.slice(before);
  assert.equal(sent.length, 3);
  for (const [i, record] of sent.entries()) {
    assert.deepEqual(paidChecks[i].cost, { requests: 1, settledMu: 60, heldMu: 0, conservativeMu: 0, unresolved: 0 });
    assert.ok(record.markerHits?.[i ? pageB : pageA]);
    for (const text of [statement, path, local.rawPath, url, i ? pageA : pageB]) assert.equal(record.markerHits?.[text] ?? 0, 0);
  }
  const reservations = db.prepare("SELECT upper_mu, actual_mu, day_account FROM budget_reservations " +
    "WHERE owner_task_id IN (SELECT owner_task_id FROM watch_checks)").all();
  assert.equal(reservations.length, 3);
  for (const row of reservations) assert.deepEqual([row.upper_mu, row.actual_mu], [100, 60]);
  fireDueTodoReminders(db, state.now);
  assert.deepEqual(totals(), [3, 3]);
  await cancel(quoted);
  // Lower only this isolated fixture's existing daily ceiling, never raise
  // it. One microdollar short must prevent a new physical request.
  const day = String(reservations[0]!.day_account);
  const ledger = db.prepare("SELECT held_mu,charged_mu FROM budget_accounts WHERE account_id=?").get(day)!;
  setBudgetAccountLimit(db, { accountId: day, kind: "DAY", now: state.now,
    limitMu: Number(ledger.held_mu) + Number(ledger.charged_mu) + 99 });
  const restricted = (await paid()).watch.watchId;
  const insufficient = (await json("/watch/check", check(restricted))).check;
  assert.equal(insufficient.outcome, "unknown");
  assert.equal(insufficient.notified, false);
  assert.equal(await total(), before + 3);
  const binding = db.prepare("SELECT vault_binding FROM watches WHERE watch_id=?").get(restricted)!;
  revokeVaultPolicy(db, { ...owner, vaultBinding: String(binding.vault_binding) });
  const oldReads = state.requests;
  await advance(pageB);
  assert.equal(state.requests, oldReads);
  assert.equal((await detail(restricted)).watch.canCheck, false);
  assert.equal(await total(), before + 3);
  assert.deepEqual(totals(), [3, 3]);
  assert.deepEqual(readFileSync(join(vault, path)), saved);
  const scheduled = count("watch_checks WHERE trigger_kind='scheduled'");
  assert.equal(scheduled, 7);
  console.log(JSON.stringify({ status: "PASS", hostChecks: count("watch_checks"), scheduled, localObservations,
    modelObservations: paidChecks.length, approvedModelRequests: sent.length, rejectedTargets: 4,
    ordinaryDuplicates: Number(again.items[0].duplicate), todos: totals()[0], deliveryEvents: totals()[1], cancelled, late: 2, revoked: 1 }));
} finally {
  lab.release();
  try { await api?.close(); } finally { await lab.close(); }
}
