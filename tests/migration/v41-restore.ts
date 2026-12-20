import { copyFixture } from "../support/copy-fixture.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { openCognitiveFixture, owner, tokens } from "../fakes/cognitive-fixture.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { reserveBudget, settleProviderUsage } from "../../src/governance/budget.ts";
import { summarizeUsage } from "../../src/governance/usage.ts";
import * as current from "../../src/governance/recovery.ts";
import { checkpointPairedBackupTrace, inspectPairedBackupTraceIdentity } from "../../src/runtime/pi-sdk/index.ts";
import { startFakeModelServer } from "../fakes/client.ts";

// Keep the historical program below node_modules' parent. Both releases use the same SDK.
const root = mkdtempSync(path.resolve(".tmp-v41-restore-"));
const legacy = path.join(root, "release");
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

try {
  mkdirSync(legacy);
  execFileSync("git", ["archive", "--format=tar", "-o", archive, "ae1b43ec53f8a51cbbbf848b1c6ca6095ca2fc0d",
    "src", "package.json", "tests/fakes", "tests/support"]);
  execFileSync("tar", ["-xf", archive, "-C", legacy]);
  const load = (file: string) => import(pathToFileURL(path.join(legacy, file)).href);
  const old: typeof import("../fakes/cognitive-fixture.ts") = await load("tests/fakes/cognitive-fixture.ts");
  const recovery: typeof import("../../src/governance/recovery.ts") = await load("src/governance/recovery.ts");
  const sdk: typeof import("../../src/runtime/pi-sdk/index.ts") = await load("src/runtime/pi-sdk/index.ts");
  const inspect = sdk.inspectPairedBackupTraceIdentity;
  mkdirSync(data(original), { recursive: true });
  mkdirSync(vault(original));
  mkdirSync(path.join(original, "工作区"));
  writeFileSync(path.join(original, workspace), "合成工作区");
  writeFileSync(path.join(data(original), settings), config);
  const seed = await old.openCognitiveFixture(data(original), vault(original), fake.baseUrl);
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
  assert.deepEqual(await current.verifyPairedBackupManifest(damaged, inspect), manifest);
  writeFileSync(path.join(damaged,"paired-backup-manifest.json"),JSON.stringify({...manifest,trace_sha256:"0".repeat(64)}));
  await assert.rejects(current.restorePairedBackupSnapshot(data(candidate),damaged,inspect),/digest mismatch/);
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
      if (version === 25) {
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
          db.prepare(`INSERT INTO proposals(proposal_id,runtime_epoch,conversation_id,tool_task_id,call_id,scope_id,
            tool_name,target,head_rev,created_at) VALUES('p',?,?,'task','call',?,'fixture','local',1,?)`)
            .run(epoch, conversationId, owner.scopeId, now);
          db.exec(`INSERT INTO draft_revisions VALUES('p',1,'{}','fixture',1,1,1);
            INSERT INTO approvals(approval_id,proposal_id,revision,nonce_digest,expires_at,state,principal_id)
              VALUES('a','p',1,'fixture',1,'APPROVED','owner');
            INSERT INTO effects(effect_id,approval_id,state,claimed_at) VALUES('effect','a','UNKNOWN',1)`);
        }
        assert.equal(store.get(owner, projectId).entries[0]?.body, "保留旧快照");
        assert.equal(store.save(owner, create).projectId, projectId);
        assert.equal(store.list(owner).length, 1);
        const usage = summarizeUsage(db, owner.principalId, "", "").lifetime;
        assert.deepEqual([usage.total, usage.pending], [23, 1]);
        assert.ok(db.prepare("SELECT 1 FROM vault_revocations WHERE grant_id='removed'").get());
        assert.equal(db.prepare("SELECT state FROM effects WHERE effect_id='effect'").get()?.state, "UNKNOWN");
      } else {
        assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='projects'").get(), undefined);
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

  await check(openCognitiveFixture, original, 25, true);
  await check(openCognitiveFixture, original, 25);
  const latest = path.join(root, "升级后快照", "双库");
  const latestExtras = path.join(root, "升级后快照", "库外文件");
  copyResources(original, latestExtras);
  const snapshot = await current.createPairedBackupSnapshot(data(original), latest,
    inspectPairedBackupTraceIdentity, checkpointPairedBackupTrace);
  await current.restorePairedBackupSnapshot(data(candidate), latest, inspectPairedBackupTraceIdentity);
  copyResources(latestExtras, candidate);
  await check(openCognitiveFixture, candidate, 25);
  assert.deepEqual(await recovery.verifyPairedBackupManifest(backup, inspect), manifest);
  await recovery.restorePairedBackupSnapshot(data(restored), backup, inspect);
  copyResources(extras, restored);
  await check(old.openCognitiveFixture, restored, 24);
  assert.deepEqual(await current.verifyPairedBackupManifest(latest, inspectPairedBackupTraceIdentity), snapshot);
  assert.deepEqual(await recovery.verifyPairedBackupManifest(backup, inspect), manifest);
  assert.equal((await fake.stats()).totalPhysicalRequests, 0);
  console.log("PASS ae1b43e 24→25→25, clean v25 + v24 restores, project replay, usage 23 + 1 pending, UNKNOWN, revocation, Chinese paths, login, attachment ACL, settings, workspace, Vault blocked, zero requests");
} finally {
  await fake.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
