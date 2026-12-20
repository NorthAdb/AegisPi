import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { persistBudgetTaskBinding, reserveBudget, settleBudgetReservation } from "../../src/governance/budget.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb, withImmediateTx } from "../../src/governance/db.ts";
import {
  attachResearchConversation, beginResearchStep, bindResearchTask, createResearchTask, getResearchTask,
  researchCanRead, researchSnapshots, researchUsage, startResearchTask,
} from "../../src/governance/research.ts";
import { createPersonalTodo, fireDueTodoReminders, listPersonalTodos } from "../../src/governance/todos.ts";
import { observeVaultSource, rotateVaultBinding, vaultPolicyRevision } from "../../src/governance/vault-ledger.ts";
import { createWatchStore } from "../../src/governance/watch.ts";
import { migrateWatches } from "../../src/governance/watch-schema.ts";
import { createWikiRevisions } from "../../src/governance/wiki-revisions.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";
import {
  authorizeFixture, clean, epoch, high, identity, intent, killAt, low, minute, model, now, observe, owner, platform, report, schema, stopHere,
} from "./store-fixture.ts";

const signed = "fe8f8232d09785f55d68a9df51518ed5129d9c50";
const reviewed = "1c6623cbf703653dd3463a0ac1ad6aed0aef475f";
const tables22 = ["runtime_epochs", "scopes", "vault_versions", "vault_policy", "vault_revocations",
  "model_disclosure_grants", "budget_accounts", "budget_reservations", "personal_todos", "cognitive_items",
  "wiki_revisions", "wiki_revision_events", "wiki_frozen_sources", "audit_events"];
const tables23 = [...tables22, "research_tasks", "research_steps", "research_snapshots", "conversation_scopes",
  "budget_task_bindings"];
function take(db: DatabaseSync, tables: string[]) {
  return tables.map(t => db.prepare("SELECT * FROM " + t + " ORDER BY 1,2").all());
}

// Build with the real historical initializers. Do not alter PRAGMA or drop
// new tables from a current database to approximate an old checkpoint.
async function historical(root: string, commit: typeof signed | typeof reviewed) {
  const dir = path.join(root, commit.slice(0, 8));
  mkdirSync(dir);
  const files = ["db.ts", "wiki-index-schema.ts", "wiki-revision-schema.ts"];
  if (commit === reviewed) files.push("research-schema.ts");
  for (const name of files) {
    writeFileSync(path.join(dir, name), execFileSync("git", ["show", commit + ":src/governance/" + name],
      { windowsHide: true }), { flag: "wx" });
  }
  writeFileSync(path.join(dir, "package.json"), '{"type":"module"}', { flag: "wx" });
  const source: typeof import("../../src/governance/db.ts") = await import(pathToFileURL(path.join(dir, "db.ts")).href);
  return source.openGovernanceDb;
}

function seedM2(db: DatabaseSync) {
  assert.equal(schema(db), 22);
  identity(db);
  db.exec(`INSERT INTO model_disclosure_grants VALUES('earlier','owner','scope:default','vault_read','prior',
    'fake-local','fixture','http://127.0.0.1:9','router',1,NULL);
    UPDATE model_disclosure_grants SET revoked_at=2 WHERE grant_id='earlier'`);
  reserveBudget(db, { requestId: "settled", ownerTaskId: "legacy", runtimeEpoch: epoch, conversationId: "1",
    purpose: "router", now, upperMu: 100, binding: {} });
  settleBudgetReservation(db, { requestId: "settled", actualMu: 37, now, eventKey: "old-bill" });
  assert.ok(createPersonalTodo(db, { ...owner, title: "旧版待办", now, remindAt: now, dedupeKey: "old" }).ok);
  assert.deepEqual(fireDueTodoReminders(db, now), ["owner"]);

  const content = "Cobalt 3.7 supports Linux.", digest = sha256Hex(content);
  const raw = "raw/2026-12/cobalt";
  const source = observeVaultSource(db, owner, { path: raw + "/source.md", digest, restriction: "normal" });
  observeVaultSource(db, owner, { path: "wiki/topics/Internal.md", digest, restriction: "local-only" });
  const item = createCognitiveStore(db).enqueue(owner, { kind: "text", hash: digest, title: "旧决定",
    text: content, url: null, now }).item;
  db.prepare("UPDATE cognitive_items SET raw_rel_path=?,status='READY' WHERE item_id=?").run(raw, item.item_id);
  const ref = { versionId: source.versionId, sourceId: source.sourceId, basis: "archived_body" as const, contentSha256: digest };
  const revisions = createWikiRevisions(db);
  const row = revisions.put(owner, { origin_kind: "ingest", origin_id: item.item_id,
    target_rel_path: "wiki/topics/Cobalt.md", base_content_sha256: null, proposed_content: content,
    unified_diff: "+" + content, wikilinks_json: "[]", index_summary: content }, {
    snapshots: [{ ...ref, content, capturedAt: now, coverage: "complete", kind: "text", restriction: "normal", parents: [] }],
    claims: [{ claimId: "adopted", subject: "Cobalt", text: content, appliesTo: { platform: "Linux", version: "3.7" },
      origin: "external_claim", anchors: [{ ...ref, startByte: 0, endByte: Buffer.byteLength(content) }],
      assessment: { support: "supported" }, gaps: [], checkedAt: now }],
  }, vaultPolicyRevision(db, owner));
  assert.ok(revisions.beginWrite(owner, row.proposal_id, row.fingerprint));
  const page = observeVaultSource(db, owner, { path: row.target_rel_path, fileId: "fixture-file", digest,
    restriction: "normal", parents: [source.versionId] });
  assert.ok(revisions.finish(owner, row.proposal_id, "APPLIED"));
  return { proposalId: row.proposal_id, versionId: page.versionId, content };
}

function seedM3(db: DatabaseSync) {
  assert.equal(schema(db), 23);
  const completed = report(db);
  const running = createResearchTask(db, { ...owner, runtimeEpoch: epoch, receipt: "running",
    intentHash: sha256Hex("running"), now, request: { ...completed.request, materials: [], pages: [] } });
  const conversationId = "301", piTaskId = 401;
  db.prepare("INSERT INTO conversation_scopes VALUES(?,?,?,?,?)").run(
    epoch, conversationId, owner.scopeId, owner.principalId, now);
  attachResearchConversation(db, running, conversationId, now);
  bindResearchTask(db, running, { piTaskId, conversationId, now });
  persistBudgetTaskBinding(db, { runtimeEpoch: epoch, bindingKind: "PI_TASK", bindingKey: String(piTaskId), conversationId,
    ownerTaskId: running.ownerTaskId, purpose: "router", now });
  startResearchTask(db, running, now);
  beginResearchStep(db, running, { step: 1, kind: "model", action: "decide", inputHash: sha256Hex("decision"), now });
  reserveBudget(db, { requestId: "unconfirmed", runtimeEpoch: epoch, ownerTaskId: running.ownerTaskId, conversationId,
    purpose: "router", upperMu: 100, binding: { ...model, piTaskId }, now });
  assert.equal(researchUsage(db, running).heldMu, 100);
  return { completed, running };
}

function victim(file: string) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL");
  migrateWatches(db, (connection, fn) => withImmediateTx(connection, () => {
    fn();
    assert.equal(schema(db), 24);
    assert.equal(db.isTransaction, true);
    return stopHere("v24-before-commit");
  }));
  assert.fail("migration did not reach precommit");
}
async function migration(root: string) {
  const m2 = await historical(root, signed);
  const m3 = await historical(root, reviewed);
  const blank = path.join(root, "blank.sqlite");
  for (let pass = 0; pass < 2; pass++) {
    const { db } = openGovernanceDb(blank);
    try {
      assert.equal(schema(db), 25);
      assert.equal(db.prepare("SELECT count(*) AS n FROM watches").get()?.n, 0);
      clean(db);
    } finally { db.close(); }
  }
  for (const direct of [false, true]) {
    const file = path.join(root, direct ? "direct.sqlite" : "staged.sqlite");
    const old = m2(file).db;
    const decision = seedM2(old);
    let before = take(old, tables22);
    old.close();
    let tasks: ReturnType<typeof seedM3> | undefined;
    if (!direct) {
      const middle = m3(file).db;
      assert.deepEqual(take(middle, tables22), before);
      tasks = seedM3(middle);
      before = take(middle, tables23);
      middle.close();
      await killAt(import.meta.url, file, "v24-before-commit");
      for (let pass = 0; pass < 2; pass++) {
        const interrupted = new DatabaseSync(file);
        try {
          assert.equal(schema(interrupted), 23);
          assert.deepEqual(take(interrupted, tables23), before);
          assert.equal(interrupted.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'watch%'").get()?.n, 0);
          clean(interrupted);
        } finally { interrupted.close(); }
      }
      const collision = new DatabaseSync(file);
      collision.exec("CREATE TABLE watch_reminders(conflict TEXT)");
      collision.close();
      assert.throws(() => openGovernanceDb(file), /watch_reminders/u);
      const failed = new DatabaseSync(file);
      try {
        assert.equal(schema(failed), 23);
        assert.deepEqual(take(failed, tables23), before);
        assert.deepEqual(failed.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'watch%'").all().map(r => r.name),
          ["watch_reminders"]);
        failed.exec("DROP TABLE watch_reminders");
      } finally { failed.close(); }
    }
    const tables = direct ? tables22 : tables23;
    // v25 adds nullable usage metadata. Every pre-existing value must survive unchanged.
    for (const reservation of before[tables.indexOf("budget_reservations")]!) {
      Object.assign(reservation, { principal_id: null, scope_id: null, root_conversation_id: null,
        usage_kind: null, send_evidence: null });
    }
    for (let pass = 0; pass < 2; pass++) {
      const { db, pragmas } = openGovernanceDb(file);
      try {
        assert.equal(schema(db), 25);
        assert.equal(pragmas.synchronous, 2);
        assert.equal(pragmas.foreignKeys, 1);
        assert.equal(pragmas.journalMode, "wal");
        assert.deepEqual(take(db, tables), before);
        assert.equal(listPersonalTodos(db, owner).length, 1);
        assert.deepEqual(fireDueTodoReminders(db, now + minute), []);
        assert.equal(createWikiRevisions(db).appliedEvidence(owner, decision.proposalId, decision.versionId)
          ?.snapshots[0]?.content, decision.content);
        assert.equal(db.prepare("SELECT count(*) n FROM watches").get()?.n, 0);
        if (tasks) {
          assert.equal(getResearchTask(db, tasks.running)?.status, "running");
          assert.deepEqual(researchUsage(db, tasks.running).unresolved, ["unconfirmed"]);
          assert.equal(researchUsage(db, tasks.running).heldMu, 100);
          assert.deepEqual(getResearchTask(db, tasks.completed)?.report, tasks.completed.report);
          assert.equal(researchSnapshots(db, tasks.completed)[0]?.content, decision.content);
        }
        clean(db);
      } finally { db.close(); }
    }
  }
  console.log(JSON.stringify({ status: "PASS", schema: [22, 23, 25, 25], direct: [22, 25], blank: [25, 25],
    interrupted: 23, collision: 23, reopenedAfterKill: 2, preservedTables: [tables22.length, tables23.length],
    retained: { heldMu: 100, settledMu: 37, oldReminders: 1, published: 1, running: 1, completed: 1 }, ...platform }));
}

// A separate real host + Pi lock/manifest test. A paired backup is not a
// backup of Markdown or a reconciliation of charges incurred after backup.
async function paired(root: string) {
  const { openCognitiveFixture } = await import("../fakes/cognitive-fixture.ts");
  const { createPairedBackupSnapshot, restorePairedBackupSnapshot, verifyPairedBackupManifest } =
    await import("../../src/governance/recovery.ts");
  const { checkpointPairedBackupTrace, inspectPairedBackupTraceIdentity } = await import("../../src/runtime/pi-sdk/index.ts");
  const data = path.join(root, "live"), vault = path.join(root, "vault"), backup = path.join(root, "backup");
  mkdirSync(vault);
  const note = path.join(vault, "review.md");
  writeFileSync(note, "before");
  const fixture = await openCognitiveFixture(data, vault, model.baseUrl, undefined, { now });
  const runtimeEpoch = fixture.host.runtimeEpoch;
  await fixture.close();
  // Seed synthetic M3/M4 records only while the real host is stopped.
  // Its live source resolver is never replaced; the H04 host gate separately
  // verifies the real publication, research, authority and notification flow.
  const gov = path.join(data, "aegis-gov.sqlite");
  const db = openGovernanceDb(gov).db;
  authorizeFixture(db);
  const synthetic = { ...owner, vaultBinding: String(db.prepare(
    "SELECT binding FROM vault_policy WHERE principal_id=? AND scope_id=?").get(owner.principalId, owner.scopeId)?.binding) };
  const facts = ["watch_rules", "watch_checks", "watch_events", "watch_reminders", "watch_versions", "watch_bodies",
    "personal_todos", "research_snapshots", "budget_reservations", "budget_accounts"];
  let saved: ReturnType<typeof take>, task: ReturnType<typeof report>, watchId: string;
  try {
    task = report(db, synthetic, runtimeEpoch);
    const watch = createWatchStore(db).create(intent(task));
    watchId = watch.watchId;
    observe(db, watch, "first", low(now));
    assert.equal(observe(db, watch, "changed", high(now + minute)).notify, true);
    assert.deepEqual(fireDueTodoReminders(db, now + minute), [owner.principalId]);
    reserveBudget(db, { runtimeEpoch, requestId: "paired-before", conversationId: "1",
      ownerTaskId: "paired-test", purpose: "router", upperMu: 100, now, binding: {} });
    settleBudgetReservation(db, { requestId: "paired-before", actualMu: 37, eventKey: "paired-bill", now });
    saved = take(db, facts);
  } finally { db.close(); }
  const manifest = await createPairedBackupSnapshot(data, backup, inspectPairedBackupTraceIdentity, checkpointPairedBackupTrace);
  writeFileSync(note, "manual edit");
  const live = openGovernanceDb(gov).db;
  try {
    rotateVaultBinding(live, owner.principalId, owner.scopeId, "other");
    live.exec("INSERT INTO vault_revocations VALUES('later','owner','scope:default',1)");
    reserveBudget(live, { runtimeEpoch: task.runtimeEpoch, requestId: "paired-after", conversationId: "1",
      ownerTaskId: "paired-test", purpose: "router", upperMu: 100, now, binding: {} });
    settleBudgetReservation(live, { requestId: "paired-after", actualMu: 41, eventKey: "later-bill", now });
  } finally { live.close(); }
  const result = await restorePairedBackupSnapshot(data, backup, inspectPairedBackupTraceIdentity);
  assert.deepEqual(await verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity), manifest);
  const archived = new DatabaseSync(path.join(result.rollbackDirectory, "aegis-gov.sqlite"), { readOnly: true });
  try {
    assert.equal(archived.prepare("SELECT actual_mu FROM budget_reservations WHERE request_id='paired-after'").get()?.actual_mu, 41);
  } finally { archived.close(); }
  const restored = openGovernanceDb(gov).db;
  try {
    assert.equal(schema(restored), 25);
    authorizeFixture(restored);
    assert.equal(readFileSync(note, "utf8"), "manual edit");
    rotateVaultBinding(restored, synthetic.principalId, synthetic.scopeId, synthetic.vaultBinding);
    assert.deepEqual(take(restored, facts), saved);
    assert.equal(restored.prepare("SELECT read_revoked FROM watches WHERE watch_id=?").get(watchId)?.read_revoked, 1);
    assert.equal(restored.prepare("SELECT count(*) n FROM vault_revocations WHERE grant_id='later'").get()?.n, 1);
    assert.equal(restored.prepare("SELECT actual_mu FROM budget_reservations WHERE request_id='paired-before'").get()?.actual_mu, 37);
    assert.equal(restored.prepare("SELECT actual_mu FROM budget_reservations WHERE request_id='paired-after'").get(), undefined);
    assert.equal(getResearchTask(restored, task)?.status, "completed");
    assert.equal(researchCanRead(restored, task), false);
    const repo = createWatchStore(restored);
    assert.equal(repo.get(synthetic, watchId), null);
    assert.deepEqual(repo.dueOwners(now + 2 * minute), []);
    assert.deepEqual(listPersonalTodos(restored, owner), []);
    assert.deepEqual(fireDueTodoReminders(restored, now + 2 * minute), []);
    clean(restored);
  } finally { restored.close(); }
  console.log(JSON.stringify({ status: "PASS", schema: 25, paired: "restored", oldRefsReadable: false,
    laterRevocation: "retained", watchChecks: 2, watchReminders: 1, vaultEdit: "untouched", restoredMu: 37,
    afterBackupMuOnlyInRollbackCopy: 41, automaticReconciliation: false, ...platform }));
}

if (process.argv[2] === "--victim") victim(process.argv[3]!);
else {
  const root = mkdtempSync(path.join(tmpdir(), "aegis-m4-migration-"));
  try {
    if (process.argv.includes("--paired")) await paired(root);
    else await migration(root);
  } finally { await rmDirWithRetry(root); }
}
