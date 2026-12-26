import { copyFixture } from "../support/copy-fixture.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { openCognitiveFixture, owner, tokens } from "../fakes/cognitive-fixture.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { reserveBudget, settleProviderUsage } from "../../src/governance/budget.ts";
import { summarizeUsage } from "../../src/governance/usage.ts";
import { revokeModelDisclosureGrant } from "../../src/governance/policy.ts";
import * as current from "../../src/governance/recovery.ts";
import { installV25 } from "../support/install-v25.ts";
import { digest, oldInstallation } from "../../evals/v5-m1/cross.ts";
import { inspectPairedBackupTraceIdentity } from "../../src/runtime/pi-sdk/index.ts";
import { startFakeModelServer } from "../fakes/client.ts";

// Keep the two historical releases below the old lock.
const root = mkdtempSync(path.resolve(".tmp-v41-restore-"));
const bridge = installV25(root);
const legacy = path.join(bridge, "release");
const archive = path.join(root, "release.tar");
const backup = path.join(root, "快照", "双库");
const original = path.join(root, "原实例");
const restored = path.join(root, "独立恢复");
const candidate = path.join(root, "候选恢复");
const data = (dir: string) => path.join(dir, "数据");
const vault = (dir: string) => path.join(dir, "资料库");
const settings = "operator-settings.json";
const resources = ["数据/attachments", "数据/" + settings, "资料库", "工作区"];
const source = "资料库/wiki/topics/样本.md";
const workspace = "工作区/README.md";
const payload = Buffer.from("合成附件");
const config = JSON.stringify({ trustProfile: "strict", routerMaxTokens: 2048 });
const fake = await startFakeModelServer(path.join(root, "fake"));

// The paired manifest identifies the lineage, not the compatible release.
function schema(dir: string) {
  const db = new DatabaseSync(path.join(dir, "aegis-gov.sqlite"), { readOnly: true });
  try { return db.prepare("PRAGMA user_version").get()?.user_version; }
  finally { db.close(); }
}

function seedUnknown(db: DatabaseSync, epoch: string, conversationId: string, id: string) {
  db.prepare(`INSERT INTO proposals(proposal_id,runtime_epoch,conversation_id,tool_task_id,call_id,scope_id,
    tool_name,target,head_rev,created_at) VALUES(?,?,?,'task',?,?,'fixture','local',1,?)`)
    .run(id, epoch, conversationId, id, owner.scopeId, Date.now());
  db.prepare("INSERT INTO draft_revisions VALUES(?,1,'{}','fixture',1,1,1)").run(id);
  db.prepare(`INSERT INTO approvals(approval_id,proposal_id,revision,nonce_digest,expires_at,state,principal_id)
    VALUES(?,?,1,?,1,'APPROVED','owner')`).run(id, id, id);
  db.prepare("INSERT INTO effects(effect_id,approval_id,state,claimed_at) VALUES(?,?,'UNKNOWN',1)").run(id, id);
}

try {
  const { load: loadBridge } = oldInstallation(bridge);
  const prior = await loadBridge("tests/fakes/cognitive-fixture.ts");
  const v25 = await loadBridge("src/governance/recovery.ts");
  const boundary = await loadBridge("src/runtime/pi-sdk/index.ts");
  mkdirSync(legacy);
  execFileSync("git", ["archive", "--format=tar", "-o", archive, "ae1b43ec53f8a51cbbbf848b1c6ca6095ca2fc0d",
    "src", "package.json", "tests/fakes", "tests/support"]);
  execFileSync("tar", ["-xf", archive, "-C", legacy]);
  const load = (file: string) => import(pathToFileURL(path.join(legacy, file)).href);
  const old: typeof import("../fakes/cognitive-fixture.ts") = await load("tests/fakes/cognitive-fixture.ts");
  const recovery: typeof import("../../src/governance/recovery.ts") = await load("src/governance/recovery.ts");
  const sdk: typeof import("../../src/runtime/pi-sdk/index.ts") = await load("src/runtime/pi-sdk/index.ts");
  const policy: typeof import("../../src/governance/policy.ts") = await load("src/governance/policy.ts");
  const inspect = sdk.inspectPairedBackupTraceIdentity;
  mkdirSync(data(original), { recursive: true });
  mkdirSync(vault(original));
  mkdirSync(path.join(original, "工作区"));
  writeFileSync(path.join(original, workspace), "合成工作区");
  writeFileSync(path.join(data(original), settings), config);
  const seed = await old.openCognitiveFixture(data(original), vault(original), fake.baseUrl);
  let revoked: string, active: string;
  let attachmentId: string;
  let conversationId: string;
  const epoch = seed.host.runtimeEpoch;
  try {
    assert.equal(seed.host.govDb.prepare("PRAGMA user_version").get()?.user_version, 24);
    writeFileSync(path.join(original, source), "合成资料");
    const conversation = await seed.host.createManagedConversation();
    conversationId = String(conversation.id);
    const file = seed.host.uploadAttachment({ principalId: "owner", runtimeEpoch: epoch,
      conversationId: String(conversation.id) }, "样本.txt", "text/plain", payload);
    assert.ok(file && "attachmentId" in file);
    attachmentId = file.attachmentId;
    const grant = (sourceId: string) => policy.grantModelDisclosure(seed.host.govDb, {
      ...owner, sourceId, sourceType: "vault_read", provider: "fake-local", modelId: "fixture",
      baseUrl: fake.baseUrl, slotName: "router", now: Date.now(),
    }).grant_id;
    revoked = grant("before");
    active = grant("after");
    assert.equal(policy.revokeModelDisclosureGrant(seed.host.govDb,
      { grantId: revoked, reason: "fixture", now: Date.now() }), 1);
    seedUnknown(seed.host.govDb, epoch, conversationId, "before");
  } finally { await seed.close(); }

  function copyResources(from: string, to: string) {
    for (const name of resources) copyFixture(path.join(from, name), path.join(to, name));
  }
  const extras = path.join(root, "快照", "库外文件");
  copyResources(original, extras);
  const manifest = await recovery.createPairedBackupSnapshot(data(original), backup, inspect, sdk.checkpointPairedBackupTrace);
  assert.deepEqual(await recovery.verifyPairedBackupManifest(backup, inspect), manifest);

  const damaged = path.join(root, "快照", "损坏对照");
  copyFixture(backup, damaged);
  assert.throws(()=>copyFixture(backup,damaged),{code:"EEXIST"});
  assert.deepEqual(await v25.verifyPairedBackupManifest(damaged, inspect), manifest);
  writeFileSync(path.join(damaged,"paired-backup-manifest.json"),JSON.stringify({...manifest,trace_sha256:"0".repeat(64)}));
  await assert.rejects(v25.restorePairedBackupSnapshot(data(path.join(root, "拒绝恢复")),damaged,inspect),/digest mismatch/);
  await assert.rejects(current.restorePairedBackupSnapshot(data(path.join(root, "拒绝跨代")), damaged,
    inspectPairedBackupTraceIdentity), /generation/);
  assert.deepEqual(await recovery.verifyPairedBackupManifest(backup, inspect), manifest);
  const create = { action: "create", receipt: "restore-create", name: "合成项目", goal: "验证配对恢复" } as const;
  let projectId: string;
  async function check(open: typeof openCognitiveFixture, dir: string, version: number, seedChanges = false) {
    const fixture = await open(data(dir), vault(dir), fake.baseUrl);
    try {
      const { host, origin } = fixture;
      assert.equal(host.govDb.prepare("PRAGMA user_version").get()?.user_version, version);
      assert.equal(host.runtimeEpoch, epoch);
      assert.equal(host.startupReport.pairedCheck.ok, true);
      assert.equal(host.govDb.prepare("SELECT blocked FROM vault_recovery WHERE id=1").get()?.blocked, dir === original ? 0 : 1);
      const db = host.govDb;
      if (version >= 25) {
        const store = createProjectStore(db, actor => actor.principalId === owner.principalId);
        if (seedChanges) {
          projectId = store.save(owner, create).projectId;
          store.save(owner, { action: "entries", receipt: "restore-decision", projectId, expectedRevision: 1,
            entries: [{ kind: "decision", status: "confirmed", origin: "personal_judgment", body: "保留旧快照" }] });
          const now = Date.now();
          for (const requestId of ["known", "pending"]) {
            reserveBudget(db, { requestId, ownerTaskId: "restore-router", runtimeEpoch: epoch, conversationId,
              purpose: "router", upperMu: 10, now, binding: {} });
          }
          settleProviderUsage(db, { requestId: "known", actualMu: 1, now, eventKey: "restore:known",
            evidenceRef: "fixture", usage: { input: 13, output: 7, cacheRead: 1, cacheWrite: 2 } });
          db.prepare("INSERT INTO vault_revocations VALUES('removed',?,?,?)").run(owner.principalId, owner.scopeId, now);
          assert.equal(revokeModelDisclosureGrant(db, { grantId: active, reason: "fixture", now }), 1);
          seedUnknown(db, epoch, conversationId, "after");
        }
        assert.equal(store.get(owner, projectId).entries[0]?.body, "保留旧快照");
        assert.equal(store.save(owner, create).projectId, projectId);
        assert.equal(store.list(owner).length, 1);
        const usage = summarizeUsage(db, owner.principalId, "", "").lifetime;
        assert.deepEqual([usage.total, usage.pending], [23, 1]);
        assert.ok(db.prepare("SELECT 1 FROM vault_revocations WHERE grant_id='removed'").get());
      } else {
        assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='projects'").get(), undefined);
      }
      // The empty target cannot inherit records created after its snapshot.
      // Recovery must nevertheless retire the grant active in the old pair.
      const effects = db.prepare("SELECT effect_id,state FROM effects ORDER BY effect_id").all();
      assert.deepEqual(effects.map(row => [row.effect_id, row.state]),
        version >= 25 ? [["after", "UNKNOWN"], ["before", "UNKNOWN"]] : [["before", "UNKNOWN"]]);
      for (const id of [revoked, active]) {
        assert.ok(db.prepare(`SELECT 1 FROM model_disclosure_grants g JOIN vault_revocations v USING(grant_id)
          WHERE g.grant_id=? AND g.revoked_at IS NOT NULL`).get(id));
      }
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      assert.equal(readFileSync(path.join(data(dir), settings), "utf8"), config);
      assert.equal(readFileSync(path.join(dir, source), "utf8"), "合成资料");
      assert.equal(readFileSync(path.join(dir, workspace), "utf8"), "合成工作区");
      assert.deepEqual(host.accessAttachment(attachmentId, "owner")?.bytes, payload);
      assert.equal(host.accessAttachment(attachmentId, "observer"), null);
      const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ token: tokens.owner }) });
      assert.equal(login.status, 200);
      await login.body?.cancel();
    } finally { await fixture.close(); }
  }

  assert.equal(schema(backup), 24);
  await check(prior.openCognitiveFixture, original, 25, true);
  await check(prior.openCognitiveFixture, original, 25);
  const latest = path.join(root, "升级后快照", "双库");
  const latestExtras = path.join(root, "升级后快照", "库外文件");
  copyResources(original, latestExtras);
  const snapshot = await v25.createPairedBackupSnapshot(data(original), latest,
    boundary.inspectPairedBackupTraceIdentity, boundary.checkpointPairedBackupTrace);
  const receipt = digest(path.join(latest, "paired-backup-manifest.json"));
  assert.deepEqual(await v25.verifyPairedBackupManifest(latest, boundary.inspectPairedBackupTraceIdentity), snapshot);
  assert.equal(schema(latest), 25);
  assert.equal(existsSync(data(candidate)), false);
  await current.restorePairedBackupSnapshot(data(candidate), latest, inspectPairedBackupTraceIdentity, receipt);
  assert.equal(schema(data(candidate)), 26);
  assert.equal(schema(latest), 25);
  assert.equal(digest(path.join(latest, "paired-backup-manifest.json")), receipt);
  copyResources(latestExtras, candidate);
  await check(openCognitiveFixture, candidate, 26);
  assert.deepEqual(await recovery.verifyPairedBackupManifest(backup, inspect), manifest);
  assert.equal(schema(backup), 24);
  assert.equal(existsSync(data(restored)), false);
  await recovery.restorePairedBackupSnapshot(data(restored), backup, inspect);
  assert.equal(schema(data(restored)), 24);
  copyResources(extras, restored);
  await check(old.openCognitiveFixture, restored, 24);
  assert.deepEqual(await current.verifyPairedBackupManifest(latest, inspectPairedBackupTraceIdentity, receipt), snapshot);
  assert.deepEqual(await recovery.verifyPairedBackupManifest(backup, inspect), manifest);
  assert.equal((await fake.stats()).totalPhysicalRequests, 0);
  console.log("PASS ae1b43e 24→25→26, clean v26 + v24 restores, project replay, usage 23 + 1 pending, UNKNOWN before + after upgrade, both grants revoked on rollback, Chinese paths, login, attachment ACL, settings, workspace, Vault blocked, zero requests");
} finally {
  await fake.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
