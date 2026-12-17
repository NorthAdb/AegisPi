import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createPairedBackupSnapshot, restorePairedBackupSnapshot, verifyPairedBackupManifest } from "../../src/governance/recovery.ts";
import { observeVaultSource, rotateVaultBinding, vaultPolicyRevision, vaultSourceAt, vaultVersion } from "../../src/governance/vault-ledger.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { checkpointPairedBackupTrace, inspectPairedBackupTraceIdentity } from "../../src/runtime/pi-sdk/index.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";
import { historicalV19 } from "../migration/historical-v19.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegis-vault-upgrade-"));
const dataDir = path.join(root, "live");
const backup = path.join(root, "snapshot");
const gov = path.join(dataDir, "aegis-gov.sqlite");
const prior = path.join(root, "old.sqlite");
const owner = { principalId: "owner", scopeId: "scope:default", vaultBinding: "alpha" };
const sample = { kind: "file", path: "wiki/topics/Note.md", digest: "a".repeat(64), restriction: "normal" as const, fileId: "1:4:10" };
const schema = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
const insert = (db: DatabaseSync, id: string, kind = "vault_read", source = "*") =>
  db.prepare(`INSERT INTO model_disclosure_grants VALUES(?,'owner','scope:default',?,?,
    'fake-local','fixture','http://127.0.0.1:1','router',1,NULL)`).run(id, kind, source);
const active = (db: DatabaseSync) => db.prepare(
  "SELECT grant_id FROM model_disclosure_grants WHERE revoked_at IS NULL ORDER BY grant_id").all().map(row => row.grant_id);
const fake = await startFakeModelServer(path.join(root, "fake"));

try {
  const empty = openGovernanceDb(":memory:").db;
  assert.equal(schema(empty), 24);
  observeVaultSource(empty, owner, { ...sample, restriction: "local-only" });
  const alternate = observeVaultSource(empty, owner, { ...sample, path: "wiki/topics/note.md", fileId: "1:6:10" });
  assert.equal(alternate.restriction, process.platform === "win32" ? "local-only" : "normal");
  empty.close();
  const legacy = (await historicalV19(root)).openGovernanceDb(prior).db;
  assert.equal(schema(legacy), 19);
  legacy.exec("INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES('scope:default',1,1)");
  insert(legacy, "wildcard");
  insert(legacy, "path", "vault_read", "vault:wiki/topics/Old.md");
  insert(legacy, "unrelated", "memory");
  legacy.exec(`CREATE TRIGGER interrupt BEFORE UPDATE OF revoked_at ON model_disclosure_grants
    BEGIN SELECT RAISE(ABORT,'fixture interrupted'); END`);
  legacy.close();
  assert.throws(() => openGovernanceDb(prior), /fixture interrupted/);
  const failed = new DatabaseSync(prior);
  assert.equal(schema(failed), 19);
  assert.equal(failed.prepare("SELECT 1 FROM sqlite_schema WHERE name='vault_versions'").get(), undefined);
  assert.deepEqual(active(failed), ["path", "unrelated", "wildcard"]);
  failed.exec("DROP TRIGGER interrupt");
  failed.close();
  for (let i = 0; i < 2; i++) {
    const { db } = openGovernanceDb(prior);
    assert.equal(schema(db), 24);
    assert.deepEqual(active(db), ["unrelated"]);
    assert.equal(db.prepare("SELECT count(*) n FROM vault_revocations").get()?.n, 2);
    assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE event_key='migrate:vault-authority:20'").get()?.n, 1);
    db.close();
  }

  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedModelIds: ["fixture"],
    allowedBaseUrls: [fake.baseUrl], priceVersion: "fixture" }, "SYNTHETIC_LEDGER_FIXTURE");
  const host = await AegisHostRuntime.start({ dataDir, vault, egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId: "fixture", baseUrl: fake.baseUrl,
      contextWindow: 8192, maxTokens: 128, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 } } ],
  });
  try {
    const db = host.govDb;
    rotateVaultBinding(db, owner.principalId, owner.scopeId, owner.vaultBinding);
    insert(db, "binding");
    const before = vaultPolicyRevision(db, owner);
    for (const binding of ["beta", "alpha"]) rotateVaultBinding(db, owner.principalId, owner.scopeId, binding);
    assert.notEqual(vaultPolicyRevision(db, owner), before);
    assert.ok(!active(db).includes("binding"));
    const a = observeVaultSource(db, owner, { ...sample, restriction: "private" });
    assert.equal(observeVaultSource(db, owner, sample).versionId, a.versionId);
    const b = observeVaultSource(db, owner, { ...sample, digest: "b".repeat(64) });
    const returned = observeVaultSource(db, owner, sample);
    assert.equal(returned.restriction, "private");
    assert.equal(returned.sourceId, a.sourceId);
    assert.notEqual(returned.versionId, a.versionId);
    assert.equal(vaultVersion(db, owner, b.versionId)?.current, false);
    for (const key of ["principalId", "scopeId", "vaultBinding"]) {
      assert.equal(vaultVersion(db, { ...owner, [key]: "another" }, a.versionId), null);
    }
    const child = { ...sample, fileId: "1:5:10", path: "wiki/topics/Summary.md", parents: [returned.versionId] };
    assert.equal(observeVaultSource(db, owner, child).restriction, "private");
    assert.equal(observeVaultSource(db, owner, { ...child, parents: ["untracked"] }).restriction, "unknown");
    insert(db, "at-backup");
  } finally { await host.close(); }

  const manifest = await createPairedBackupSnapshot(dataDir, backup, inspectPairedBackupTraceIdentity, checkpointPairedBackupTrace);
  const current = openGovernanceDb(gov).db;
  const source = vaultSourceAt(current, owner, sample.path)!;
  const moved = { ...sample, path: "wiki/topics/Renamed.md" };
  const renamed = observeVaultSource(current, owner, moved);
  assert.equal(renamed.sourceId, source.sourceId);
  assert.equal(renamed.restriction, "private");
  assert.equal(vaultVersion(current, owner, source.versionId)?.current, false);
  observeVaultSource(current, owner, { ...moved, restriction: "local-only" });
  insert(current, "after-backup");
  current.exec("UPDATE scopes SET cancelled=1 WHERE scope_id='scope:default'");
  assert.ok(!active(current).includes("after-backup"));
  const revision = vaultPolicyRevision(current, owner);
  current.close();
  await restorePairedBackupSnapshot(dataDir, backup, inspectPairedBackupTraceIdentity);
  assert.deepEqual(await verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity), manifest);
  const restored = openGovernanceDb(gov).db;
  assert.equal(schema(restored), 24);
  assert.equal(restored.prepare("SELECT cancelled FROM scopes WHERE scope_id='scope:default'").get()?.cancelled, 1);
  assert.equal(restored.prepare("SELECT count(*) n FROM vault_revocations WHERE grant_id IN ('at-backup','after-backup')").get()?.n, 2);
  assert.ok(!active(restored).includes("at-backup"));
  assert.notEqual(vaultPolicyRevision(restored, owner), revision);
  assert.equal(observeVaultSource(restored, owner, { ...moved, fileId: "1:7:10" }).restriction, "local-only");
  assert.equal(observeVaultSource(restored, owner, { ...sample, fileId: "1:8:10" }).restriction, "private");
  assert.equal(observeVaultSource(restored, owner, { ...sample, path: "new.md", fileId: "1:9:10" }).restriction, "normal");
  assert.equal(restored.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  restored.close();

  const missing = path.join(root, "missing-current");
  await restorePairedBackupSnapshot(missing, backup, inspectPairedBackupTraceIdentity);
  const uncertain = openGovernanceDb(path.join(missing, "aegis-gov.sqlite")).db;
  assert.equal(observeVaultSource(uncertain, owner, sample).restriction, "unknown");
  assert.ok(!active(uncertain).includes("at-backup"));
  uncertain.close();
  assert.equal((await fake.stats()).totalPhysicalRequests, 0);
  console.log(JSON.stringify({ status: "PASS", node: process.version, sqlite: process.versions.sqlite,
    schema: [19, 24, 24], interruptedSchema: 19, oldGrantsRevoked: 2, unrelatedPreserved: 1,
    pairedRestore: "merged", missingCurrent: "blocked", modelRequests: 0 }));
} finally {
  await fake.stop();
  await rmDirWithRetry(root);
}
