import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, openCognitiveFixture } from "../../tests/fakes/cognitive-fixture.ts";
import { copyFixture } from "../../tests/support/copy-fixture.ts";
import { restorePairedBackupSnapshot } from "../../src/governance/recovery.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { beginImport, checkGeneration } from "../../src/governance/generation.ts";
import { chargeBoundExpiredReservations, correctChargedBoundReservation } from "../../src/governance/budget.ts";
import { inspectPairedBackupTraceIdentity } from "../../src/runtime/pi-sdk/index.ts";
import { digest, oldInstallation } from "./cross.ts";

const old = oldInstallation(process.argv[2]!);
const original = process.argv[3]!;
const root = mkdtempSync(join(tmpdir(), "aegis-v25-import-"));
console.log(root);
const prior = await old.load("src/governance/recovery.ts");
const sdk = await old.load("src/runtime/pi-sdk/index.ts");
const fake = await startFakeModelServer(join(root, "fake"));
function copy(input: string, dest: string) {
  copyFixture(input, dest);
  for (const e of readdirSync(dest, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) chmodSync(join(e.parentPath, e.name), 0o600);
  }
}
try {
  for (const name of ["waiting", "answered"]) {
    const dir = join(root, name);
    const pair = join(dir, "backup"), data = join(dir, "data"), vault = join(dir, "vault");
    copy(join(original, name), pair);
    const receipt = digest(join(pair, "paired-backup-manifest.json"));
    const manifest = await prior.verifyPairedBackupManifest(pair, sdk.inspectPairedBackupTraceIdentity);
    // Governance-only control: restore under the old lock, close the old
    // host, then use only its L3 trace observer alongside the new governance.
    const control = join(dir,"governance-only");
    await prior.restorePairedBackupSnapshot(control, pair, sdk.inspectPairedBackupTraceIdentity);
    const file = join(control,"aegis-gov.sqlite");
    const snapshot = (db: DatabaseSync) => ["projects","project_entries","project_sources","memory_notes",
      "memory_tombstones","wiki_proposals","cognitive_items","budget_accounts","budget_reservations",
      "approvals","effects","conversation_sources","model_disclosure_grants","audit_events"].map(table =>
        db.prepare("SELECT * FROM " + table + " ORDER BY rowid").all());
    const originalGov = new DatabaseSync(file,{readOnly:true});
    assert.equal(originalGov.prepare("PRAGMA user_version").get()?.user_version,25);
    const rows = snapshot(originalGov);
    originalGov.close();
    for (let round=0; round<2; round++) {
      const upgraded = openGovernanceDb(file).db;
      try {
        assert.equal(upgraded.prepare("PRAGMA user_version").get()?.user_version,26);
        assert.deepEqual(snapshot(upgraded),rows);
        assert.equal(upgraded.prepare("SELECT count(*) n FROM continuity_grants").get()?.n,0);
        assert.deepEqual(upgraded.prepare("PRAGMA foreign_key_check").all(),[]);
        assert.equal(await sdk.inspectPairedBackupTraceIdentity(join(control,"pi-durable.sqlite")),manifest.trace_identity);
      } finally { upgraded.close(); }
    }
    console.log(name,"1.10.0/v26 governance-only",rows.map(r=>r.length));
    await assert.rejects(restorePairedBackupSnapshot(data, pair, inspectPairedBackupTraceIdentity), /generation/);
    await restorePairedBackupSnapshot(data, pair, inspectPairedBackupTraceIdentity, receipt);
    assert.equal(checkGeneration(data), "staged");
    if (name === "waiting") {
      const interrupted = join(dir, "interrupted");
      await restorePairedBackupSnapshot(interrupted, pair, inspectPairedBackupTraceIdentity, receipt);
      beginImport(interrupted);
      const late = join(dir,"before-resume");
      await restorePairedBackupSnapshot(late, pair, inspectPairedBackupTraceIdentity, receipt);
      await assert.rejects(AegisHostRuntime.start({
        smtpConfig: {host:"127.0.0.1",port:9,fromAddress:"test@local.test"},
        dataDir: late, vault: new HostCredentialVault(), modelSlots: [], egressPolicy:{stage:3},
        beforeResume(host) {
          assert.equal(host.runtimeEpoch,manifest.runtime_epoch);
          assert.ok(host.startupReport.pairedCheck.ok);
          throw Error("cut before scheduling");
        },
      }), /cut before scheduling/);
      assert.throws(() => checkGeneration(late), /generation/);
      assert.throws(() => checkGeneration(interrupted), /generation/);
      await assert.rejects(restorePairedBackupSnapshot(interrupted, pair, inspectPairedBackupTraceIdentity, receipt), /generation/);
    }
    const db = new DatabaseSync(join(data, "aegis-gov.sqlite"), { readOnly: true });
    const budget = "SELECT state,upper_mu,actual_mu,binding_json FROM budget_reservations WHERE request_id='held'";
    const held = db.prepare(budget).get()!;
    assert.equal(held.state, "HELD");
    assert.equal(held.upper_mu, 10);
    db.close();
    copy(join(original, "original", "vault"), vault);
    const settings = "operator-settings.json";
    copyFixture(join(original, "original", "data", settings), join(data, settings));
    assert.equal(readFileSync(join(vault, "wiki/topics/sample.md"), "utf8"), "# MySQL\n锁已完成");
    const answered = name === "answered";
    const before = (await fake.stats()).totalPhysicalRequests;
    await fake.queue({ clear: true, scripts: [{ kind: "text", text: "Synthetic summary" }] });
    for (let round = 0; round < 2; round++) {
      const f = await openCognitiveFixture(data, vault, fake.baseUrl);
      try {
        const { host } = f;
        assert.equal(host.runtimeEpoch, manifest.runtime_epoch);
        assert.ok(host.startupReport.pairedCheck.ok);
        const gov = host.govDb;
        assert.equal(gov.prepare("PRAGMA user_version").get()?.user_version, 26);
        assert.equal(gov.prepare("SELECT count(*) n FROM continuity_grants").get()?.n,0);
        assert.deepEqual(snapshot(gov).slice(0,7),rows.slice(0,7));
        for (const where of ["projects WHERE state_revision=2", "conversation_sources WHERE source_type='project_context'",
          "memory_tombstones WHERE note_id='old-note'", "model_disclosure_grants WHERE slot_name='*'",
          "wiki_proposals WHERE status='PENDING'", "approvals WHERE state='PENDING'", "effects WHERE state='UNKNOWN'"]) {
          assert.equal(gov.prepare("SELECT count(*) n FROM " + where).get()?.n, 1, where);
        }
        if (answered) {
          await host.deliverPendingOutbox();
          await eventually(async () => gov.prepare("SELECT 1 FROM decision_signal_outbox WHERE state='ACKED'").get());
          await eventually(async () => (await fake.stats()).totalPhysicalRequests === before + 1);
        }
        assert.equal(gov.prepare("SELECT consumed_count FROM business_decisions").get()?.consumed_count, Number(answered));
        // Fresh M0 runs can still be within the five-minute settlement interval.
        const due = gov.prepare("SELECT settle_due_at FROM budget_reservations WHERE request_id='held'").get()!;
        chargeBoundExpiredReservations(gov, { requestId: "held", now: Number(due.settle_due_at) });
        const bill = gov.prepare(budget).get()!;
        assert.equal(bill.binding_json, held.binding_json);
        assert.equal(bill.upper_mu, 10);
        assert.equal(bill.state, "CHARGED_BOUND");
        const result = correctChargedBoundReservation(gov, { requestId: "held", actualMu: 4, billEventKey: "synthetic:late",
          evidenceRef: "synthetic", actorId: "owner", now: Math.max(Date.now(), Number(due.settle_due_at) + 1) });
        assert.equal(result.duplicate, round === 1);
        assert.equal(result.deltaMu, round === 0 ? -6 : 0);
        assert.equal(result.actualMu, 4);
        console.log(name, round, result);
      } finally { await f.close(); }
      assert.equal((await fake.stats()).totalPhysicalRequests - before, Number(answered));
    }
    const rollback = join(dir, "rollback");
    await prior.restorePairedBackupSnapshot(rollback, pair, sdk.inspectPairedBackupTraceIdentity);
    const restored = new DatabaseSync(join(rollback, "aegis-gov.sqlite"), { readOnly: true });
    assert.deepEqual(restored.prepare(budget).get(), held);
    restored.close();
    assert.equal(digest(join(original, name, "paired-backup-manifest.json")), receipt);
  }
} finally { await fake.stop(); }
