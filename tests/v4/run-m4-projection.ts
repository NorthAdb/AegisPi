// No Pi or production account: run the real L1/L2/L3 projections against
// a synthetic local Vault, an empty report gap and an in-process webpage.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createResearchTask, finishResearchTask, startResearchTask } from "../../src/governance/research.ts";
import { fireDueTodoReminders } from "../../src/governance/todos.ts";
import { revokeVaultPolicy } from "../../src/governance/vault-ledger.ts";
import { createCognitiveDisclosure } from "../../src/runtime/cognitive-disclosure.ts";
import { createResearchEvidence } from "../../src/runtime/research-evidence.ts";
import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";
import { createRadarScheduler } from "../../src/runtime/radar-scheduler.ts";
import { createWatchRuntime, type WatchServices } from "../../src/runtime/watch-runtime.ts";
import { a, b, epoch, gap, minute, model, rule } from "./m4-store-fixture.ts";

const db = openGovernanceDb(":memory:").db;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "m4-view-")));
const root = join(base, "Vault");
const dataDir = join(base, "data");
mkdirSync(root); mkdirSync(dataDir);
ensureVaultStructure(root, dataDir);
const actor = { principalId: "owner", scopeId: "scope:default" };
db.exec("INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json) VALUES(" +
  "'scope:default',1,1,'[\"owner\"]'); INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) " +
  "VALUES('watch-fixture','trace','ACTIVE')");
let trustProfile: "standard" | "strict" = "standard";
const vault = createVaultWorkspace({ dataDir, owner: actor, legacyRoot: () => undefined,
  preferences: () => ({ trustProfile, vaultRoot: root }) });
const owner = { ...actor, vaultBinding: vault.binding(db, actor).id };
let reads = 0, modelAttempts = 0, assertions = 0;
let now = Date.UTC(2026, 11, 12, 6), page = a, status = 200;
let release: (() => void) | undefined;
let pause: Promise<void> | undefined;
// Two controlled barriers separate the web origins of the two flows. A
// pending request in either lane must not postpone the *next* poll of the
// other; all triggers still go through the one existing radar entry point.
const latch = () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  return { pending, release };
};
const slowWatch = latch(), slowFeed = latch();
let watchTurns = 0, feedTurns = 0;
const observed = async (predicate: () => boolean) => {
  const end = performance.now() + 8_000;
  while (!predicate() && performance.now() < end) await new Promise(resolve => setTimeout(resolve, 10));
  return predicate();
};
const server = createServer(async (req, res) => {
  if (req.url === "/slow") {
    if (++watchTurns === 1) await slowWatch.pending;
    res.writeHead(200, { "Content-Type": "text/plain;charset=utf-8" }).end(a);
    return;
  }
  if (req.url === "/feed" || req.url === "/slow-feed") {
    ++feedTurns;
    if (req.url === "/slow-feed") await slowFeed.pending;
    res.writeHead(200, { "Content-Type": "application/rss+xml" }).end(
      '<?xml version="1.0"?><rss version="2.0"><channel><item><title>News</title>' +
      '<link>https://example.org/a</link><guid>fixture:1</guid></item></channel></rss>');
    return;
  }
  assert.equal(req.url, "/reference");
  reads++;
  await pause;
  res.writeHead(status, { "Content-Type": "text/plain;charset=utf-8" });
  res.end(page);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address === "object");
const web = "http://127.0.0.1:" + address.port;
const price = { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
  syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 };
const slot = { ...model, priceSchedule: price, maxTokens: 4096, contextWindow: 32768, outboundAuthorized: true };
const host = { govDb: db, isAcceptingCommands: true, runtimeEpoch: epoch, config: {
  now: () => now, vaultWorkspace: vault, modelSlots: [slot], webFetchFixture: { loopbackOrigins: [web] },
  vault: { registeredSecretMarkersForAudit: () => [] },
} } as unknown as ReturnType<WatchServices["host"]>;
const guard = (s: string) => assert.ok(!s.includes("not-in-projection"));
const shutdown = new AbortController();
const service = createWatchRuntime({ host: () => host, guard, ensure: () => ({ root }), shutdown: shutdown.signal,
  emit() {}, permission: scope => createCognitiveDisclosure(host, scope, "router", () => root, guard),
  async analyze(scope, input) {
    assert.deepEqual(scope, owner);
    assert.ok(input.authorized());
    input.check(slot);
    assert.ok(input.payload.includes(a));
    for (const part of ["/reference", gap, "是否实测"]) assert.ok(!input.payload.includes(part));
    modelAttempts++;
    // Even a correct quote is not a trusted result if billing is absent.
    return { value: JSON.stringify({ evidenceQuote: page }), costMu: 60 };
  } });
const post = async (op: string, value: object): Promise<any> => service.service(owner)(op, value);
const eq = (a: unknown, b: unknown) => { assert.deepEqual(a, b); assertions++; };
try {
  const req = randomUUID(), question = "Cobalt 3.7 在 Linux 下是否实测？";
  const task = createResearchTask(db, { ...owner, runtimeEpoch: epoch, receipt: req, intentHash: sha256Hex(req), now,
    request: { entry: "chat", question, materials: [], pages: [], itemIds: [], extraPages: [], urls: [],
      tools: ["locate"], target: model, maxTools: 1, maxModels: 1, maxCostMu: 100, deadlineAt: now + minute }, snapshots: [] });
  const report = createResearchEvidence(host, owner).report(startResearchTask(db, task, now));
  finishResearchTask(db, task, { status: "partial", reason: "missing_source", report: { ...report, question }, now });
  const origin = { kind: "research", taskId: task.taskId, revision: task.revision, gapIndex: report.nextChecks.indexOf(gap) };
  assert.ok(origin.gapIndex >= 0);
  const intent = { origin, receipt: randomUUID(), url: web + "/reference", rule, intervalMinutes: 1,
    quoteTarget: null, reviewAt: null };
  const preview = await post("preview", { origin });
  eq(preview.decision.text, gap);
  eq((await post("list", {})).watches, []);
  const created = await post("create", intent);
  const watchId = created.watch.watchId;
  const key = { watchId, ruleVersion: 1 };
  const check = { ...key, checkId: randomUUID() };
  eq(created.watch.canCheck, true);
  eq(created.watch.first, null);
  eq((await post("create", intent)).watch.watchId, watchId);
  eq((await post("receipt", { receipt: intent.receipt })).watch.watchId, watchId);
  await assert.rejects(post("create", { ...intent, intervalMinutes: 60 }), /watch_receipt_conflict/);
  await assert.rejects(post("create", { ...intent, receipt: randomUUID(), rule: { ...rule, scope: "Windows" } }), /watch_blocked/);
  eq(reads, 0);
  const first = (await post("check", check)).check;
  eq([first.outcome, first.notified, first.assessment.status, first.assessment.value], ["baseline", false, "unmet", 2]);
  eq((await post("check", check)).check, first);
  await assert.rejects(post("check", { ...key, checkId: randomUUID() }), /watch_rate_limited/);
  now += minute - 1;
  await service.poll();
  eq(reads, 1);
  page = b; now++;
  await Promise.all([service.poll(), service.poll(owner)]);
  eq(reads, 2);
  const info = (await post("detail", { watchId })).watch;
  eq([info.first.versionId, info.latest.previousVersionId], [first.versionId, first.versionId]);
  eq([info.latest.trigger, info.latest.outcome, info.latest.notified, info.latest.delivered], ["scheduled", "met", true, false]);
  // The real Vault and source resolver must recheck the current profile
  // before a due fetch or any reminder, not only at creation.
  trustProfile = "strict";
  now += minute;
  await service.poll();
  eq([reads, modelAttempts], [2, 0]);
  eq(fireDueTodoReminders(db, now), []);
  await assert.rejects(post("detail", { watchId }), /watch_not_found/);
  trustProfile = "standard";
  eq(fireDueTodoReminders(db, now), [actor.principalId]);
  eq(fireDueTodoReminders(db, now), []);
  eq((await post("detail", { watchId })).watch.latest.delivered, true);
  eq((await post("locate", { watchId, checkId: check.checkId })).quote, a);
  page = a; status = 404; now += minute;
  await service.poll(owner);
  const offline = (await post("detail", { watchId })).watch;
  eq([offline.latest.outcome, offline.latest.reason, offline.lastKnown.assessment.value], ["unknown", "url_unavailable", 4]);
  eq((await post("locate", { watchId, checkId: info.latest.checkId })).quote, b);
  status = 200; now += minute;
  pause = new Promise(resolve => { release = resolve; });
  const waiting = once(server, "request");
  const inFlight = post("check", { ...key, checkId: randomUUID() });
  await waiting;
  await assert.rejects(post("check", { ...key, checkId: randomUUID() }), /watch_busy/);
  await post("cancel", key);
  release!();
  const cancelled = (await inFlight).watch;
  eq([cancelled.active, cancelled.latest.outcome, cancelled.latest.reason], [false, "interrupted", "cancelled"]);
  eq((await post("cancel", key)).watch.active, false);
  now += minute;
  await service.poll(owner);
  eq([reads, modelAttempts], [4, 0]);

  let enqueues = 0;
  // Use 06:00 UTC for this isolated scheduler: outside the Wiki maintenance
  // window and before the morning briefing. No external services involved.
  const radarHost = { ...host, config: { ...host.config, zone: "Etc/UTC" } } as typeof host;
  const radar = createRadarScheduler({ host: () => radarHost, owner: () => owner, assertActive: () => ({ root }), guard,
    wiki: () => assert.fail("unexpected wiki"), writer: () => assert.fail("unexpected write"),
    permission: () => assert.fail("unexpected model"), analyze: async () => assert.fail("unexpected model"),
    enqueue() { enqueues++; return "test"; }, emit() {} });
  const original = radar.console(owner);
  const { watch: slow } = await post("create", { ...intent, receipt: randomUUID(), url: web + "/slow" });
  const independence: boolean[] = [];
  try {
    now += minute;
    const first = radar.poll();
    assert(await observed(() => watchTurns === 1));
    const feed = { kind: "rss", name: "news", intervalMinutes: 60, target: web + "/feed" };
    const source = await original.save(feed);
    assert(source);
    const wakeA = [radar.poll(), radar.poll(), radar.poll()];
    independence.push(await observed(() => enqueues === 1));
    slowWatch.release();
    await Promise.all([first, ...wakeA]);
    eq([watchTurns, feedTurns, enqueues], [1, 1, 1]);
    assert(original.delete(source.source_id));
    await original.save({ ...feed, target: web + "/slow-feed" });
    assert(await observed(() => feedTurns === 2));
    now += minute;
    const wakeB = [radar.poll(), radar.poll(), radar.poll()];
    independence.push(await observed(() => watchTurns === 2));
    slowFeed.release();
    await Promise.all(wakeB);
    eq([watchTurns, feedTurns, enqueues], [2, 2, 2]);
  } finally {
    slowWatch.release(); slowFeed.release();
    await radar.stop();
  }
  now += minute;
  await radar.poll();
  eq([watchTurns, feedTurns, enqueues], [2, 2, 2]);
  await post("cancel", { watchId: slow.watchId, ruleVersion: 1 });
  eq(independence, [true, true]);

  const { target } = await post("options", {});
  eq(target?.reserveMu, 100);
  const opt = { ...intent, receipt: randomUUID(), quoteTarget: target };
  const quote = (await post("create", opt)).watch;
  const send = { watchId: quote.watchId, ruleVersion: 1, checkId: randomUUID() };
  const prior = slot.baseUrl;
  slot.baseUrl = "http://127.0.0.1:8";
  await assert.rejects(post("check", send), /watch_blocked/);
  await assert.rejects(post("create", { ...opt, receipt: randomUUID() }), /watch_blocked/);
  eq([reads, modelAttempts], [4, 0]);
  slot.baseUrl = prior;
  price.syntheticFixedUpperMu = 101;
  await assert.rejects(post("check", send), /watch_blocked/);
  price.syntheticFixedUpperMu = 100;
  const unpaid = (await post("check", send)).check;
  eq([modelAttempts, unpaid.outcome, unpaid.reason, unpaid.notified], [1, "unknown", "billing_unconfirmed", false]);
  revokeVaultPolicy(db, owner);
  const history = await post("detail", { watchId: quote.watchId });
  eq([history.watch.canRevise, history.watch.canCheck], [false, false]);
  now += minute;
  await service.poll();
  eq([reads, modelAttempts], [5, 1]);
  const delivered = Number(db.prepare("SELECT count(*) n FROM audit_events WHERE event_type='todo_reminder_fired'").get()?.n);
  eq(delivered, 1);
  db.exec("UPDATE scopes SET allowed_principals_json='[]'; UPDATE scopes SET allowed_principals_json='[\"owner\"]'");
  await assert.rejects(post("detail", { watchId }), /watch_not_found/);
  eq((await post("list", {})).watches, []);
  console.log(JSON.stringify({ status: "PASS", assertions, reads, modelAttempts, delivered, independence, watchTurns, feedTurns, enqueues }));
} finally {
  release?.();
  shutdown.abort(); await service.drain();
  server.closeAllConnections(); server.close();
  db.close(); rmSync(base, { recursive: true, force: true, maxRetries: 3 });
}
