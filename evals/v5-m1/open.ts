import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { copyFixture } from "../../tests/support/copy-fixture.ts";
import { generationFile, sdkGeneration } from "../../src/governance/generation.ts";
import { createPairedBackupSnapshot, restorePairedBackupSnapshot, verifyPairedBackupManifest } from "../../src/governance/recovery.ts";

const arrivals: string[] = [];
// Observe the actual upstream functions, including the inner database open. Never veto an open.
Object.assign(globalThis, { observePairOpen: (kind: string) => arrivals.push(kind) });
registerHooks({ load(url, context, next) {
  const loaded = next(url, context);
  if (!url.includes("/@earendil-works/") || !url.endsWith("/sqlite/node.js")) return loaded;
  const source = String(loaded.source).replace(/export async function (openNodeSqlite\w+)\(path, options = \{\}\) \{/g,
    (entry, kind) => entry + "globalThis.observePairOpen('" + kind + "');");
  return { ...loaded, source };
} });
const { openCognitiveFixture } = await import("../../tests/fakes/cognitive-fixture.ts");
const { checkpointPairedBackupTrace: checkpoint, inspectPairedBackupTraceIdentity: inspect } =
  await import("../../src/runtime/pi-sdk/index.ts");
if (process.argv[2] === "--cut") {
  const fixture = await openCognitiveFixture(path.join(process.argv[3]!, "live"),
    path.join(process.argv[3]!, "vault"), "http://127.0.0.1:1/v1");
  await fixture.host.createManagedConversation();
  process.exit(86); // Leave real, uncheckpointed committed pages behind.
}
const root = mkdtempSync(path.join(tmpdir(), "aegis-m1-"));
const live = path.join(root, "live"), vault = path.join(root, "vault"), backup = path.join(root, "backup");
mkdirSync(vault);
async function start(dir: string) {
  const fixture = await openCognitiveFixture(dir, vault, "http://127.0.0.1:1/v1");
  try { return fixture.host.runtimeEpoch; } finally { await fixture.close(); }
}
const expected = ["openNodeSqliteStorage", "openNodeSqliteDatabase"];
// Linux explicitly reopens the database to truncate WAL on clean shutdown.
const liveCalls = process.platform === "win32" ? expected : [...expected, "openNodeSqliteDatabase"];
function observed(label: string, calls = expected) {
  console.log(sdkGeneration, label, arrivals);
  assert.deepEqual(arrivals.splice(0), calls);
}
const epoch = await start(live);
observed("fresh", liveCalls);
assert.equal(await start(live), epoch);
observed("reopen", liveCalls);
// A normal reopen retains the choice. A backup cannot attest subsequent
// revocations, even on the same machine and with the same directory identity.
const choice = new DatabaseSync(path.join(live,"aegis-gov.sqlite"));
choice.exec(`
  INSERT INTO projects(project_id,principal_id,scope_id,name,goal,created_at,updated_at)
    VALUES('p','owner','scope:default','demo','goal',1,1);
  INSERT INTO directory_bindings VALUES('d','owner','scope:default','p','root','entity',1,NULL);
  INSERT INTO continuity_grants(grant_id,principal_id,scope_id,scope_epoch,project_id,binding_id,generation,
    operation,purpose,account_digest,version_digest,include_future,exclusions,revision,created_at)
    VALUES('g','owner','scope:default',1,'p','d',1,'delegate','local',hex(zeroblob(32)),hex(zeroblob(32)),0,'ordinary-v1',1,1);
`);
choice.close();
assert.equal(await start(live),epoch);
observed("restart before snapshot",liveCalls);
const cut = spawnSync(process.execPath, [process.argv[1]!, "--cut", root], { encoding: "utf8", windowsHide: true });
assert.equal(cut.status, 86, cut.stderr);
assert.ok(statSync(path.join(live, "pi-durable.sqlite-wal")).size > 0);
const marker = path.join(live, generationFile);
const original = readFileSync(marker);
writeFileSync(marker, JSON.stringify({ ...JSON.parse(original.toString()), sdk: "1.10.1" }));
await rejectLive(live);
writeFileSync(marker, original);
const manifest = await createPairedBackupSnapshot(live, backup, inspect, checkpoint);
observed("backup with checkpoint", ["openNodeSqliteDatabase", ...expected]);
assert.equal((await verifyPairedBackupManifest(backup, inspect)).runtime_epoch, epoch);
observed("verify");
const target = path.join(root, "target");
const later = new DatabaseSync(path.join(live,"aegis-gov.sqlite"));
assert.equal(later.prepare("UPDATE continuity_grants SET revoked_at=2 WHERE revoked_at IS NULL").run().changes,1);
later.close();
assert.equal((await restorePairedBackupSnapshot(target, backup, inspect)).reconfirmContinuity,1);
const restored = new DatabaseSync(path.join(target,"aegis-gov.sqlite"), {readOnly:true});
assert.ok(restored.prepare("SELECT revoked_at FROM continuity_grants WHERE grant_id='g'").get()?.revoked_at);
restored.close();
observed("restore");
assert.equal(await start(target), epoch);
observed("restored", liveCalls);
function digest(dir: string) { return readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile()).map(e =>
  [e.name, createHash("sha256").update(readFileSync(path.join(dir, e.name))).digest("hex")]); }
async function rejectLive(dir: string) {
  const before = digest(dir);
  await assert.rejects(start(dir), /generation|interrupted/);
  await assert.rejects(createPairedBackupSnapshot(dir, path.join(root, "forbidden"), inspect, checkpoint), /generation|interrupted/);
  await assert.rejects(restorePairedBackupSnapshot(dir, backup, inspect), /generation|interrupted/);
  assert.deepEqual(digest(dir), before);
  observed(path.basename(dir) + " startup/backup/restore unchanged", []);
}
for (const change of [{ sdk: "1.13.0" }, { lock: "wrong" }, { files: [] }]) {
  writeFileSync(marker, JSON.stringify({ ...JSON.parse(original.toString()), ...change }));
  await rejectLive(live);
}
writeFileSync(marker, original);
const moved = path.join(root, "moved");
renameSync(live, moved);
copyFixture(moved, live);
await rejectLive(live);
renameSync(marker, marker + ".missing");
await rejectLive(live);
writeFileSync(path.join(moved, ".paired-restore-pending"), "interrupted");
await rejectLive(moved);
const file = path.join(backup, "paired-backup-manifest.json");
for (const change of [{ sdk_lock: "wrong" }, { version: 1 }, { governance_watermark: -1 }, { trace_sha256: "wrong" }]) {
  writeFileSync(file, JSON.stringify({ ...manifest, ...change }));
  const before = digest(backup);
  await assert.rejects(verifyPairedBackupManifest(backup, inspect), /generation|digest|watermark/);
  await assert.rejects(restorePairedBackupSnapshot(path.join(root, "bad"), backup, inspect), /generation|digest|watermark/);
  assert.deepEqual(digest(backup), before);
  observed(JSON.stringify(change) + " verify/restore unchanged", []);
}
const old = { ...manifest, version: 1, sdk_lock: undefined };
writeFileSync(file, JSON.stringify(old));
const receipt = createHash("sha256").update(readFileSync(file)).digest("hex");
await assert.rejects(restorePairedBackupSnapshot(target, backup, inspect, receipt), /empty/);
await assert.rejects(verifyPairedBackupManifest(backup, inspect, "wrong"), /digest/);
await assert.rejects(verifyPairedBackupManifest(backup, inspect, receipt), /generation/);
observed("wrong direction, schema or receipt", []);
const other = path.join(root, "other");
assert.notEqual(await start(other), epoch);
observed("independent epoch", liveCalls);
const trace = path.join(backup, "pi-durable.sqlite");
copyFileSync(path.join(other, "pi-durable.sqlite"), trace);
writeFileSync(file, JSON.stringify({ ...manifest, trace_sha256: createHash("sha256").update(readFileSync(trace)).digest("hex") }));
await assert.rejects(restorePairedBackupSnapshot(path.join(root, "unpaired"), backup, inspect), /identity/);
observed("same generation, valid digest but wrong trace rejected after scratch observation");
console.log("V02 PASS", root);
