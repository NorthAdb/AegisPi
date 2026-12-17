import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { removeTestScratch } from "../support/scratch.ts";

const baseline = process.argv[2];
if (!baseline) throw Error("Pass the trusted 1.6.0 source tree with dependencies installed");
for (const [base, expected] of [[baseline, "1.6.0"], [".", "1.10.0"]] as const) {
  const file = path.resolve(base, "node_modules/@earendil-works/pi-durable/package.json");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).version, expected);
}
const root = mkdtempSync(path.join(tmpdir(), "aegis-sdk-pair-"));
const data = path.join(root, "live"), vault = path.join(root, "vault"), backup = path.join(root, "backup");
mkdirSync(vault);
async function load(base: string) {
  const moduleAt = (file: string) => import(pathToFileURL(path.resolve(base, file)).href);
  const { openCognitiveFixture } = await moduleAt("tests/fakes/cognitive-fixture.ts");
  const { createPairedBackupSnapshot, verifyPairedBackupManifest, restorePairedBackupSnapshot } = await moduleAt("src/governance/recovery.ts");
  const { inspectPairedBackupTraceIdentity: inspect, checkpointPairedBackupTrace: checkpoint } = await moduleAt("src/runtime/pi-sdk/index.ts");
  return {
    backup: () => createPairedBackupSnapshot(data, backup, inspect, checkpoint),
    verify: () => verifyPairedBackupManifest(backup, inspect),
    restore: () => restorePairedBackupSnapshot(data, backup, inspect),
    async epoch() {
      const fixture = await openCognitiveFixture(data, vault, "http://127.0.0.1:1/v1");
      try { return fixture.host.runtimeEpoch; } finally { await fixture.close(); }
    },
  };
}
const old = await load(baseline), candidate = await load(".");
const epoch = await old.epoch();
assert.ok(epoch);
const manifest = await old.backup();
assert.deepEqual(await candidate.verify(), manifest);
assert.equal(await candidate.epoch(), epoch);
assert.equal(await candidate.epoch(), epoch);
assert.deepEqual(await old.verify(), manifest);
await old.restore();
assert.equal(await old.epoch(), epoch);
removeTestScratch(root, "aegis-sdk-pair-");
console.log("paired upgrade, reopen and rollback PASS");
