import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { openCognitiveFixture, tokens } from "../fakes/cognitive-fixture.ts";
import { startFakeModelServer } from "../fakes/client.ts";

// Keep the historical program below node_modules' parent. Both releases use the same SDK.
const root = mkdtempSync(path.resolve(".tmp-v41-restore-"));
const legacy = path.join(root, "release");
const archive = path.join(root, "release.tar");
const backup = path.join(root, "快照", "双库");
const original = path.join(root, "原实例");
const restored = path.join(root, "独立恢复");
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
  const epoch = seed.host.runtimeEpoch;
  try {
    assert.equal(seed.host.govDb.prepare("PRAGMA user_version").get()?.user_version, 24);
    writeFileSync(path.join(original, source), "合成资料");
    const conversation = await seed.host.createManagedConversation();
    const file = seed.host.uploadAttachment({ principalId: "owner", runtimeEpoch: epoch,
      conversationId: String(conversation.id) }, "样本.txt", "text/plain", payload);
    assert.ok(file && "attachmentId" in file);
    attachmentId = file.attachmentId;
  } finally { await seed.close(); }

  // cpSync on Windows can corrupt non-ASCII directory names with the locked Node.
  function copyEntry(from: string, to: string) {
    const stat = lstatSync(from);
    if (stat.isDirectory()) {
      mkdirSync(to, { recursive: true });
      for (const name of readdirSync(from)) copyEntry(path.join(from, name), path.join(to, name));
    } else {
      assert.ok(stat.isFile());
      mkdirSync(path.dirname(to), { recursive: true });
      copyFileSync(from, to);
    }
  }
  function copyResources(from: string, to: string) {
    for (const name of resources) copyEntry(path.join(from, name), path.join(to, name));
  }
  const extras = path.join(root, "快照", "库外文件");
  copyResources(original, extras);
  const manifest = await recovery.createPairedBackupSnapshot(data(original), backup, inspect, sdk.checkpointPairedBackupTrace);
  assert.deepEqual(await recovery.verifyPairedBackupManifest(backup, inspect), manifest);

  async function check(open: typeof openCognitiveFixture, dir: string, version: number) {
    const fixture = await open(data(dir), vault(dir), fake.baseUrl);
    try {
      const { host, origin } = fixture;
      assert.equal(host.govDb.prepare("PRAGMA user_version").get()?.user_version, version);
      assert.equal(host.runtimeEpoch, epoch);
      assert.equal(host.startupReport.pairedCheck.ok, true);
      assert.equal(host.govDb.prepare("SELECT blocked FROM vault_recovery WHERE id=1").get()?.blocked, dir === restored ? 1 : 0);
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

  await check(openCognitiveFixture, original, 25);
  await check(openCognitiveFixture, original, 25);
  assert.deepEqual(await recovery.verifyPairedBackupManifest(backup, inspect), manifest);
  await recovery.restorePairedBackupSnapshot(data(restored), backup, inspect);
  copyResources(extras, restored);
  await check(old.openCognitiveFixture, restored, 24);
  assert.deepEqual(await recovery.verifyPairedBackupManifest(backup, inspect), manifest);
  assert.equal((await fake.stats()).totalPhysicalRequests, 0);
  console.log("PASS ae1b43e 24→25→25, clean v24 restore, Chinese paths, login, attachment ACL, settings, workspace, Vault blocked, zero requests");
} finally {
  await fake.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
