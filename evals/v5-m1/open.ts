import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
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
const root = mkdtempSync(path.join(tmpdir(), "aegis-m1-"));
const live = path.join(root, "live"), vault = path.join(root, "vault"), backup = path.join(root, "backup");
mkdirSync(vault);
async function start(dir: string) {
  const fixture = await openCognitiveFixture(dir, vault, "http://127.0.0.1:1/v1");
  try { return fixture.host.runtimeEpoch; } finally { await fixture.close(); }
}
const expected = ["openNodeSqliteStorage", "openNodeSqliteDatabase"];
function observed(label: string, calls = expected) {
  console.log(sdkGeneration, label, arrivals);
  assert.deepEqual(arrivals.splice(0), calls);
}
const epoch = await start(live);
observed("fresh");
assert.equal(await start(live), epoch);
observed("reopen");
const manifest = await createPairedBackupSnapshot(live, backup, inspect, checkpoint);
observed("backup");
assert.equal((await verifyPairedBackupManifest(backup, inspect)).runtime_epoch, epoch);
observed("verify");
const target = path.join(root, "target");
await restorePairedBackupSnapshot(target, backup, inspect);
observed("restore");
assert.equal(await start(target), epoch);
observed("restored");
const digest = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile()).map(e =>
  [e.name, createHash("sha256").update(readFileSync(path.join(dir, e.name))).digest("hex")]);
async function rejectLive(dir: string) {
  const before = digest(dir);
  await assert.rejects(start(dir), /generation|interrupted/);
  await assert.rejects(createPairedBackupSnapshot(dir, path.join(root, "forbidden"), inspect, checkpoint), /generation|interrupted/);
  await assert.rejects(restorePairedBackupSnapshot(dir, backup, inspect), /generation|interrupted/);
  assert.deepEqual(digest(dir), before);
  observed(path.basename(dir) + " startup/backup/restore unchanged", []);
}
const marker = path.join(live, generationFile);
const original = readFileSync(marker);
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
observed("wrong direction or receipt", []);
console.log("V02 PASS", root);
