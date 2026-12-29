// H04. Independent recovery inventory, not a backup utility. The only inputs
// are this fixture's approved loopback page, temporary hosts and model servers.
// Never open the execution engine's tables or infer authority from an index.
import { copyFixture } from "../support/copy-fixture.ts";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createPairedBackupSnapshot, restorePairedBackupSnapshot, verifyPairedBackupManifest } from "../../src/governance/recovery.ts";
import { checkpointPairedBackupTrace, inspectPairedBackupTraceIdentity } from "../../src/runtime/pi-sdk/index.ts";
import { startFakeModelServer, type FakeModelHandle } from "../fakes/client.ts";
import { eventually, router, startCognitiveFixture, triage, worker } from "../fakes/cognitive-fixture.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

type Host = Awaited<ReturnType<typeof startCognitiveFixture>>;
type Assets = {
  itemId: string; raw: string; source: string; path: string; proposalId: string; claimId: string;
  sourceId: string; versionId: string; watchId: string; taskId: string; paused: string;
};
const categories = ["original", "accepted", "decision", "provenance", "report", "history"] as const;
const statement = "Cobalt 3.7 supports Linux.";
const question = "Cobalt 3.7 在 Linux 下是否实测？";
const rule = { subject: "Cobalt 3.7", scope: "Linux", metric: "CPU", operator: "gte", threshold: 4, unit: "核" };
const pages = ["Cobalt 3.7 Linux CPU: 2 核。", "Cobalt 3.7 Linux CPU: 4 核。"] as const;
const gov = "aegis-gov.sqlite";
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "m4-assets-")));
const live = join(root, "host");
const vault = join(root, "Vault");
const inspect = inspectPairedBackupTraceIdentity;
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const digest = (...values: unknown[]) => hash(JSON.stringify(values));
let now = new Date().setUTCHours(6, 0, 0, 0); // Fixture zone is UTC; outside the maintenance/nightly summary windows.
let requests = 0, page: string = pages[0];
const web = createServer((req, res) => {
  requests++;
  if (req.method !== "GET" || req.url !== "/cpu") return void res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(page);
});

async function research(api: Host, fake: FakeModelHandle, itemId: string, action: "reserve" | "first" | "switch") {
  const hold = action === "reserve";
  const modelId = action === "switch" ? worker : router;
  await fake.queue({ watchMarkers: [statement, question], scripts: [hold
    ? { kind: "hold_then_text", modelId, text: JSON.stringify({ tool: "locate", index: 0 }), holdBarrierKey: "h04" }
    : { kind: "text", modelId, text: JSON.stringify({ tool: "finish" }) }] });
  const { task } = await api.json("/research/create", {
    receipt: randomUUID(), entry: "selection", itemIds: [itemId], pages: [], extraPages: [], urls: [], question,
    tools: ["locate"], maxTools: 3, maxModels: 3, maxCostMu: 20_000, deadlineAt: now + 300_000,
    slotName: action === "switch" ? "worker" : "router", modelId, provider: "fake-local",
  });
  const key = { taskId: task.taskId, revision: task.revision };
  assert.equal(key.revision, 1);
  if (hold) {
    try {
      assert((await fake.waitBarrier("h04", 30_000)).arrived);
      assert.equal((await api.json("/research/pause", key)).task.pauseRequested, true);
    } finally { await fake.releaseBarrier("h04"); }
  }
  const result = await eventually(async () => {
    const { task: current } = await api.json("/research/detail", key);
    if (current.status === "queued" || current.status === "running") return false;
    assert.equal(current.status, hold ? "paused" : "completed");
    return current;
  });
  assert.equal(result.modelId, modelId);
  assert.equal(result.usage.models, 1);
  assert.equal(result.usage.heldMu, 0);
  assert.equal(result.usage.settledMu, 60);
  if (!hold) {
    assert.equal(result.report.claims.length, 1);
    const [claim] = result.report.claims;
    assert.equal(claim.text, statement);
    assert.equal(claim.origin, "external_claim");
    assert.equal((await api.json("/research/locate", { ...key, claimId: claim.claimId, index: 0 })).quote, statement);
  }
  return result;
}

async function seed(api: Host, fake: FakeModelHandle, url: string): Promise<Assets> {
  await fake.queue({ scripts: [{ kind: "text", modelId: router,
    text: JSON.stringify({ ...triage("skim"), takeaways: [statement] }) }] });
  const captured = await api.json("/cognitive/capture-batch", { text: statement });
  assert.equal(captured.items.length, 1);
  const itemId = captured.items[0].id;
  const ready = () => eventually(async () => {
    const { item } = await api.json("/cognitive/items/" + itemId);
    assert.notEqual(item.status, "FAILED");
    return item.status === "READY" && !item.compileRequested && item;
  });
  const { source, rawPath } = await ready();
  assert.match(rawPath, /^raw\/\d{4}-\d{2}\/[a-z0-9-]+$/u);
  assert(source.endsWith("\n\n" + statement + "\n"));
  const result = await research(api, fake, itemId, "first");
  const [{ sourceId, versionId }] = result.report.claims[0].anchors;
  await fake.queue({ scripts: [{ kind: "text", modelId: worker,
    text: JSON.stringify({ content: "# Cobalt\n" + statement + "\n", summary: "Cobalt release." }) }] });
  await api.json("/cognitive/items/" + itemId + "/compile-wiki", {});
  await ready();
  const { proposals } = await api.json("/wiki/proposals?status=PENDING&origin_kind=ingest");
  assert.equal(proposals.length, 1);
  const [{ id: proposalId, path }] = proposals;
  assert.match(path, /^wiki\/topics\/[^/\\]+\.md$/u);
  const route = "/wiki/proposals/" + proposalId;
  const { proposal, reviewRef } = await api.json(route + "/review", {});
  assert.equal(proposal.canApply, true);
  assert.equal(proposal.claims.length, 1);
  const [claim] = proposal.claims;
  assert.equal(claim.text, statement);
  assert.equal(claim.anchors[0].sourceId, sourceId);
  assert.equal(claim.anchors[0].versionId, versionId);
  assert.equal((await api.json(route + "/apply", { reviewRef })).proposal.status, "APPLIED");

  const { watch } = await api.json("/watch/create", { receipt: randomUUID(),
    origin: { kind: "wiki", proposalId, claimId: claim.claimId }, url, rule,
    intervalMinutes: 1, reviewAt: null, quoteTarget: null });
  assert.equal(watch.ruleVersion, 1);
  assert.equal(requests, 0);
  await api.json("/watch/check", { watchId: watch.watchId, ruleVersion: 1, checkId: randomUUID() });
  assert.equal(requests, 1);
  page = pages[1];
  await api.tick(now += 61_000);
  assert.equal(requests, 2);
  const pending = await research(api, fake, itemId, "reserve");
  assert.notEqual(pending.taskId, result.taskId);
  return { itemId, raw: rawPath + "/source.md", source, path, proposalId, claimId: claim.claimId,
    sourceId, versionId, watchId: watch.watchId, taskId: result.taskId, paused: pending.taskId };
}

function read<T>(directory: string, fn: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(existsSync(join(directory,"paired-backup-manifest.json")) ? pathToFileURL(join(directory,gov)).href + "?immutable=1" : join(directory,gov), { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA query_only=ON;");
    assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 5000);
    assert.equal(db.prepare("PRAGMA quick_check").get()?.quick_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    return fn(db);
  } finally { db.close(); }
}

function history(db: DatabaseSync, a: Assets) {
  const w = db.prepare(`SELECT w.watch_id,w.spec_json,w.spec_hash,w.source_id,w.baseline_version_id,w.last_check_id,
    w.vault_binding,w.principal_id,w.scope_id,r.rule_version,r.rule_json,r.rule_hash,r.interval_minutes
    FROM watches w JOIN watch_rules r USING(watch_id,rule_version) WHERE w.watch_id=?`).get(a.watchId)!;
  assert.deepEqual([w.principal_id, w.scope_id, w.rule_version, w.interval_minutes], ["owner", "scope:default", 1, 1]);
  assert.equal(hash(String(w.spec_json)), w.spec_hash);
  assert.equal(hash(String(w.rule_json)), w.rule_hash);
  assert.deepEqual(JSON.parse(String(w.rule_json)), rule);
  const spec = JSON.parse(String(w.spec_json));
  assert.deepEqual(spec.origin, { kind: "wiki", proposalId: a.proposalId, claimId: a.claimId });
  assert.equal(spec.originSnapshot.text, statement);
  assert.equal(spec.originSnapshot.anchors[0].versionId, a.versionId);
  assert.deepEqual(spec.originSnapshot.quotes, [statement]);
  const rows = db.prepare(`SELECT c.seq,c.status,c.trigger_kind,c.previous_version_id,c.outcome,c.assessment_json,c.rule_version,
    v.version_id,v.version,v.check_id,v.parent_version_id,v.content_sha256,v.coverage,v.captured_at,v.source_id,b.content
    FROM watch_checks c JOIN watch_versions v USING(watch_id,check_id,version_id)
    JOIN watch_bodies b USING(principal_id,scope_id,vault_binding,source_id,content_sha256)
    WHERE c.watch_id=? ORDER BY c.seq`).all(a.watchId);
  assert.equal(db.prepare("SELECT count(*) n FROM watch_checks").get()?.n, 2);
  assert.equal(rows.length, 2);
  const [first, second] = [rows[0]!, rows[1]!];
  assert.notEqual(first.check_id, second.check_id);
  assert.notEqual(first.version_id, second.version_id);
  assert.equal(w.last_check_id, second.check_id);
  assert.equal(w.baseline_version_id, second.version_id);
  for (const [i, body] of pages.entries()) {
    const row = rows[i]!;
    const prior = i === 0 ? null : first.version_id;
    assert.deepEqual([row.seq, row.version, row.rule_version, row.source_id, row.parent_version_id, row.previous_version_id],
      [i + 1, i + 1, 1, w.source_id, prior, prior]);
    assert.deepEqual([row.status, row.trigger_kind, row.outcome, row.coverage],
      ["finished", i ? "scheduled" : "manual", i ? "met" : "baseline", "extracted"]);
    assert(row.content instanceof Uint8Array && Buffer.from(row.content).equals(Buffer.from(body)));
    assert.equal(row.content_sha256, hash(body));
    const judgment = JSON.parse(String(row.assessment_json));
    assert.deepEqual([judgment.status, judgment.value, judgment.quote, judgment.startByte, judgment.endByte],
      [i ? "met" : "unmet", i ? 4 : 2, body, 0, Buffer.byteLength(body)]);
  }
  const events = db.prepare(`SELECT e.event_id,e.check_id,e.rule_version,e.kind,e.previous_version_id,e.version_id,t.todo_id
    FROM watch_events e JOIN watch_reminders m USING(watch_id,rule_version,event_id)
    JOIN personal_todos t USING(todo_id) WHERE e.watch_id=?`).all(a.watchId);
  assert.equal(db.prepare("SELECT count(*) n FROM watch_events").get()?.n, 1);
  assert.equal(events.length, 1);
  const e = events[0]!;
  assert(e.todo_id && e.event_id);
  assert.deepEqual([e.kind, e.rule_version, e.check_id, e.previous_version_id, e.version_id],
    ["content", 1, second.check_id, first.version_id, second.version_id]);
  return digest(w, rows, events);
}

// First establish the expected content, cardinality, links and fees from known inputs.
// Only then use a digest to detect any change across later independent observations.
function inventory(directory: string, files: string, a: Assets) {
  return read(directory, db => {
    const raw = join(files, a.raw);
    const item = db.prepare("SELECT content_sha256,raw_rel_path FROM cognitive_items WHERE item_id=?").get(a.itemId)!;
    assert.equal(item.content_sha256, hash(statement));
    assert.equal(item.raw_rel_path + "/source.md", a.raw);
    const original = existsSync(raw) ? readFileSync(raw, "utf8") : null;
    if (original !== null) assert.equal(original, a.source);

    const wiki = readFileSync(join(files, a.path), "utf8");
    const log = readFileSync(join(files, "wiki/log.md"), "utf8");
    assert.equal(wiki.split(statement).length - 1, 1);
    assert.equal(log.split(a.proposalId).length - 1, 1);
    const decision = db.prepare(`SELECT status,origin_kind,origin_id,revision,decided_at,target_rel_path,
      candidate_sha256,proposed_content,fingerprint,evidence_sha256,evidence_json FROM wiki_revisions
      WHERE proposal_id=?`).get(a.proposalId)!;
    assert.deepEqual([decision.status, decision.origin_kind, decision.origin_id, decision.revision, decision.target_rel_path],
      ["APPLIED", "ingest", a.itemId, 1, a.path]);
    assert(decision.decided_at && decision.fingerprint);
    assert.equal(decision.candidate_sha256, hash(wiki));
    assert.equal(decision.proposed_content, wiki);
    const published = db.prepare("SELECT version_id FROM vault_versions WHERE path=? AND digest=? AND kind='file'")
      .all(a.path, hash(wiki));
    assert.equal(published.length, 1);
    const receipts = db.prepare("SELECT event FROM wiki_revision_events WHERE proposal_id=? ORDER BY event")
      .all(a.proposalId).map(row => row.event);
    assert.deepEqual(receipts, ["wiki_proposal_created", "wiki_proposal_updated", "wiki_published:" + published[0]!.version_id]);

    const source = db.prepare(`SELECT source_id,version_id,content,content_sha256,basis,coverage FROM wiki_frozen_sources
      WHERE version_id=? AND source_id=? AND basis='archived_body'`).get(a.versionId, a.sourceId)!;
    assert.equal(source.coverage, "complete");
    assert.equal(hash(String(decision.evidence_json)), decision.evidence_sha256);
    const claim = JSON.parse(String(decision.evidence_json)).claims[0];
    assert.deepEqual([claim.text, claim.claimId, claim.origin, claim.appliesTo.version, claim.appliesTo.platform],
      [statement, a.claimId, "external_claim", "3.7", "Linux"]);
    const snapshot = db.prepare("SELECT source_id,version_id,content,content_sha256 FROM research_snapshots WHERE task_id=?")
      .get(a.taskId)!;
    for (const row of [source, snapshot]) {
      assert(row.content instanceof Uint8Array && Buffer.from(row.content).equals(Buffer.from(statement)));
      assert.equal(row.content_sha256, hash(statement));
      assert.deepEqual([row.source_id, row.version_id], [a.sourceId, a.versionId]);
    }
    function ledger(id: string, state: "paused" | "completed") {
      const rows = db.prepare(`SELECT t.status,t.reason,t.revision,t.request_hash,t.report_json,t.pi_task_id,
        s.request_id,s.status AS step,b.state,b.actual_mu FROM research_tasks t
        JOIN research_steps s USING(task_id,revision) JOIN budget_reservations b ON b.request_id=s.request_id
        WHERE t.task_id=? AND s.kind='model'`).all(id);
      assert.equal(rows.length, 1);
      const row = rows[0]!;
      assert.deepEqual([row.status, row.revision, row.step, row.state, row.actual_mu], [state, 1, "succeeded", "SETTLED", 60]);
      assert(row.pi_task_id !== null && row.request_id);
      return row;
    }
    const task = ledger(a.taskId, "completed");
    const report = JSON.parse(String(task.report_json));
    assert.equal(report.question, question);
    assert.equal(report.claims[0].text, statement);
    assert.deepEqual(report.claims[0].quotes, [statement]);
    for (const anchor of [claim.anchors[0], report.claims[0].anchors[0]]) {
      assert.deepEqual([anchor.sourceId, anchor.versionId, anchor.contentSha256, anchor.basis, anchor.startByte, anchor.endByte],
        [a.sourceId, a.versionId, hash(statement), "archived_body", 0, Buffer.byteLength(statement)]);
    }
    const pending = ledger(a.paused, "paused");
    assert.equal(pending.reason, "user_paused");
    assert.equal(pending.report_json, null);
    return {
      original: original === null ? null : digest(item, original), accepted: digest(wiki, published),
      decision: digest(decision, receipts, log), provenance: digest(source, claim), report: digest(task, snapshot),
      history: history(db, a), inFlight: digest(pending),
    };
  });
}

function indexSize(db: DatabaseSync) {
  return ["wiki_index_docs", "wiki_index_blocks", "wiki_index_fts"].map(table =>
    Number(db.prepare("SELECT count(*) AS n FROM " + table).get()?.n));
}
function activeGrants(db: DatabaseSync) {
  return db.prepare("SELECT count(*) n FROM model_disclosure_grants WHERE source_type='vault_read' AND revoked_at IS NULL").get()?.n;
}
function revoked(db: DatabaseSync) {
  return db.prepare("SELECT revoked_at FROM vault_revocations WHERE grant_id='h04-later'").get()?.revoked_at;
}

async function exercise(a: FakeModelHandle, b: FakeModelHandle, origin: string) {
  const start = (model: FakeModelHandle) => startCognitiveFixture(live, vault, model.baseUrl, origin, { now });
  const first = await start(a);
  let refs: Assets;
  try { refs = await seed(first, a, origin + "/cpu"); }
  finally { await first.close(); }
  const before = inventory(live, vault, refs);
  assert(categories.every(name => before[name]));
  assert.deepEqual((await a.stats()).records.map(r => r.model), [router, router, worker, router]);
  assert.equal((await b.stats()).totalPhysicalRequests, 0);

  // Simulate an unavailable engine by omission in a new offline copy. Never
  // remove the live trace, reinterpret it or try to execute from half a pair.
  const original = join(root, "original-pair");
  const vaultBackup = join(root, "independent-vault");
  copyFixture(vault, vaultBackup);
  await createPairedBackupSnapshot(live, original, inspect, checkpointPairedBackupTrace);
  const offline = join(root, "no-engine");
  mkdirSync(offline);
  for (const name of [gov, "paired-backup-manifest.json"]) copyFileSync(join(original, name), join(offline, name));
  assert.deepEqual(inventory(offline, vaultBackup, refs), before);
  await assert.rejects(verifyPairedBackupManifest(offline, inspect), /Invalid backup directory/);
  const refused = join(root, "refused");
  mkdirSync(refused);
  await assert.rejects(restorePairedBackupSnapshot(refused, offline, inspect), /Invalid backup directory/);
  assert(!existsSync(join(refused, gov)));
  assert.equal((await a.stats()).totalPhysicalRequests, 4);
  assert.equal((await b.stats()).totalPhysicalRequests, 0);

  // New owner-approved destination, new work. Reading the old result must
  // not send anything or implicitly resume an old, paid checkpoint.
  assert.notEqual(a.baseUrl, b.baseUrl);
  const next = await start(b);
  let changed: string;
  try {
    const previous = await next.json("/research/detail", { taskId: refs.taskId, revision: 1 });
    assert.equal(previous.task.modelId, router);
    assert.equal(previous.task.report.claims[0].text, statement);
    assert.equal((await b.stats()).totalPhysicalRequests, 0);
    changed = (await research(next, b, refs.itemId, "switch")).taskId;
    assert.notEqual(changed, refs.taskId);
  } finally { await next.close(); }
  const newCalls = (await b.stats()).records;
  assert.deepEqual(newCalls.map(r => r.model), [worker]);
  assert(newCalls[0]!.markerHits?.[question] && newCalls[0]!.markerHits?.[statement]);
  assert.deepEqual(inventory(live, vault, refs), before);
  const backup = join(root, "latest-pair");
  const pair = await createPairedBackupSnapshot(live, backup, inspect, checkpointPairedBackupTrace);
  assert.deepEqual(inventory(backup, vaultBackup, refs), before);

  // A later synthetic tombstone, not an authorization grant. The only
  // destructive mutation is to derived index rows in our disposable host.
  const edit = new DatabaseSync(join(live, gov));
  try {
    edit.exec("PRAGMA foreign_keys=ON");
    assert(indexSize(edit).every(size => size > 0));
    assert.equal(activeGrants(edit), 0);
    edit.prepare("INSERT INTO vault_revocations VALUES('h04-later','owner','scope:default',?)").run(now);
    edit.exec("DELETE FROM wiki_index_docs");
    assert.deepEqual(indexSize(edit), [0, 0, 0]);
  } finally { edit.close(); }
  assert.deepEqual(inventory(live, vault, refs), before);
  const rebuilt = await start(b);
  try {
    const search = await rebuilt.json("/wiki/search", { query: "Cobalt" });
    const hit = search.hits.find((h: { text: string }) => h.text.includes(statement));
    assert(hit, "production search must find the original claim after rebuilding the index");
    assert((await rebuilt.json("/wiki/locate", { ref: hit.ref })).text.includes(statement));
  } finally { await rebuilt.close(); }
  assert.deepEqual(inventory(live, vault, refs), before);
  const rebuiltCounts = read(live, db => {
    assert.equal(activeGrants(db), 0);
    assert.equal(revoked(db), now);
    return indexSize(db);
  });
  assert(rebuiltCounts.every(size => size > 0));

  // Restore both official databases. The backed-up Vault remains separate;
  // restoring its bytes does not grant access to old task or watch handles.
  const savedIndex = read(backup, indexSize);
  assert(savedIndex.every(size => size > 0));
  const discard = new DatabaseSync(join(live, gov));
  try {
    discard.exec("PRAGMA foreign_keys=ON; DELETE FROM wiki_index_docs");
    assert.deepEqual(indexSize(discard), [0, 0, 0]);
  } finally { discard.close(); }
  await assert.rejects(restorePairedBackupSnapshot(live, backup, inspect), /separate empty/);
  assert.equal(read(live, revoked), now);
  const target = join(root, "separate");
  const restored = await restorePairedBackupSnapshot(target, backup, inspect);
  assert.deepEqual(restored.manifest, pair);
  assert.deepEqual(await verifyPairedBackupManifest(backup, inspect), pair);
  const files = join(root, "restored-vault");
  copyFixture(vaultBackup, files);
  assert.deepEqual(inventory(target, files, refs), before);
  read(target, db => {
    assert.deepEqual(indexSize(db), savedIndex);
    assert.equal(revoked(db), undefined);
    assert.equal(db.prepare("SELECT blocked FROM vault_recovery").get()?.blocked,1);
    assert.equal(activeGrants(db), 0);
    assert.equal(db.prepare("SELECT binding FROM vault_policy WHERE principal_id='owner' AND scope_id='scope:default'").get()?.binding, null);
    assert.equal(db.prepare("SELECT read_revoked FROM watches WHERE watch_id=?").get(refs.watchId)?.read_revoked, 1);
    const tasks = db.prepare("SELECT task_id,read_revoked FROM research_tasks").all();
    assert.deepEqual(tasks.map(t => t.task_id).sort(), [refs.taskId, refs.paused, changed].sort());
    assert(tasks.every(t => t.read_revoked === 1));
    const charges = db.prepare("SELECT b.actual_mu FROM research_steps s JOIN budget_reservations b USING(request_id)" +
      " WHERE s.kind='model' AND b.state='SETTLED'").all();
    assert.deepEqual(charges.map(c => c.actual_mu), [60, 60, 60]);
  });

  // Missing-file control. Frozen excerpts, index rows and a valid knowledge
  // page are NOT replacements for the actual original archive.
  const partial = join(root, "missing-source");
  copyFixture(vaultBackup, partial, join(vaultBackup, refs.raw));
  const incomplete = inventory(target, partial, refs);
  const missing = categories.filter(key => incomplete[key] === null);
  assert.deepEqual(missing, ["original"]);
  assert.deepEqual(incomplete, { ...before, original: null });
  assert.equal((await a.stats()).totalPhysicalRequests, 4);
  assert.equal((await b.stats()).totalPhysicalRequests, 1);
  assert.equal(requests, 2);
  console.log(JSON.stringify({ id: "M4_ASSETS", status: "PASS", groups: 5, categories,
    preflight: 6, offline: 6, switched: 6, rebuilt: 6, restored: 6, incomplete: 5, missing,
    missingItem: "capture/source.md", affected: ["provenance", "report", "history"],
    inFlight: 1, inFlightReason: "engine_unavailable", pairedRefusal: true, resumed: 0,
    rebuiltCounts, oldRefsReadable: false, snapshotBlocked: true, activeGrants: 0,
    modelRequests: [4, 1], observations: 2, versions: 2, events: 1, reminders: 1, researchSettledMu: 180 }));
}

let a: FakeModelHandle | undefined, b: FakeModelHandle | undefined;
try {
  mkdirSync(vault);
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  const address = web.address();
  assert(address && typeof address !== "string");
  a = await startFakeModelServer(join(root, "router"));
  b = await startFakeModelServer(join(root, "worker"));
  await exercise(a, b, "http://127.0.0.1:" + address.port);
} finally {
  web.close();
  try { await a?.stop(); }
  finally { try { await b?.stop(); } finally { await rmDirWithRetry(root); } }
}
