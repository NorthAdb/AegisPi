import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { reserveBudget, settleBudgetReservation } from "../../src/governance/budget.ts";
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
import { rmDirWithRetry } from "../support/cli-helpers.ts";
import {
  authorizeFixture, clean, epoch, high, identity, intent, killAt, low, minute, model, now, observe, owner, platform, report, schema, stopHere,
} from "./store-fixture.ts";

function take(db: DatabaseSync, tables: string[]) {
  return tables.map(t => db.prepare("SELECT * FROM " + t + " ORDER BY 1,2").all());
}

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
  await assert.rejects(restorePairedBackupSnapshot(data, backup, inspectPairedBackupTraceIdentity), /separate empty/);
  const target = path.join(root, "restored");
  await restorePairedBackupSnapshot(target, backup, inspectPairedBackupTraceIdentity);
  assert.deepEqual(await verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity), manifest);
  const archived = new DatabaseSync(gov, { readOnly: true });
  try {
    assert.equal(archived.prepare("SELECT actual_mu FROM budget_reservations WHERE request_id='paired-after'").get()?.actual_mu, 41);
  } finally { archived.close(); }
  const restored = openGovernanceDb(path.join(target, "aegis-gov.sqlite")).db;
  let watchChecks: number, watchReminders: number;
  try {
    assert.equal(schema(restored), 5000);
    authorizeFixture(restored);
    assert.equal(readFileSync(note, "utf8"), "manual edit");
    rotateVaultBinding(restored, synthetic.principalId, synthetic.scopeId, synthetic.vaultBinding);
    assert.deepEqual(take(restored, facts), saved);
    watchChecks = Number(restored.prepare("SELECT count(*) n FROM watch_checks").get()?.n);
    watchReminders = Number(restored.prepare("SELECT count(*) n FROM watch_reminders").get()?.n);
    assert.deepEqual([watchChecks, watchReminders], [2, 1]);
    assert.equal(restored.prepare("SELECT read_revoked FROM watches WHERE watch_id=?").get(watchId)?.read_revoked, 1);
    assert.equal(restored.prepare("SELECT count(*) n FROM vault_recovery WHERE blocked=1").get()?.n, 1);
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
  console.log(JSON.stringify({ status: "PASS", schema: 5000, paired: "restored", oldRefsReadable: false,
    snapshotBlocked: true, watchChecks, watchReminders, vaultEdit: "untouched", restoredMu: 37,
    afterBackupMuOnlyInSource: 41, automaticReconciliation: false, ...platform }));
}

{
  const root = mkdtempSync(path.join(tmpdir(), "aegis-m4-migration-"));
  try {
    await paired(root);
  } finally { await rmDirWithRetry(root); }
}
