import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, renameSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { restorePairedBackupSnapshot } from "../../src/governance/recovery.ts";
import { inspectPairedBackupTraceIdentity } from "../../src/runtime/pi-sdk/index.ts";

export const digest = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

export function oldInstallation(root: string) {
  root = realpathSync.native(root);
  assert.equal(digest(path.join(root, "package-lock.json")), "f3a4f7e06b22afe1c53c9cfdb31c7574d8f032468106eb60d5c415aeb2a86006");
  const entry = "tests/runtime/in-flight-revocation-batch3.ts";
  for (const [dir, version] of [[root, "1.10.0"], [process.cwd(), "1.12.0"]] as const) {

    for (const pkg of ["pi-ai", "pi-durable"]) {
      const folder = path.join(dir, "node_modules/@earendil-works", pkg);
      const loaded = fileURLToPath(execFileSync(process.execPath, ["--input-type=module", "-e",
        "console.log(import.meta.resolve(process.argv[1]))", "@earendil-works/" + pkg],
        { cwd: path.dirname(path.resolve(dir, entry)), encoding: "utf8" }).trim());
      console.log(version, loaded);
      assert.ok(loaded.startsWith(folder + path.sep));
      assert.equal(JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")).version, version);
    }
  }
  return { child: path.join(root, entry), load: (file: string) => import(pathToFileURL(path.join(root, file)).href) };
}

export async function transfer(old: ReturnType<typeof oldInstallation>, dir: string) {
  const recovery = await old.load("src/governance/recovery.ts");
  const sdk = await old.load("src/runtime/pi-sdk/index.ts");
  const data = path.join(dir, "data"), copy = path.join(dir, "backup");
  const previous = path.join(dir, "old");
  renameSync(data, previous);
  const manifest = await recovery.createPairedBackupSnapshot(previous, copy,
    sdk.inspectPairedBackupTraceIdentity, sdk.checkpointPairedBackupTrace);
  const receipt = digest(path.join(copy, "paired-backup-manifest.json"));
  assert.deepEqual(await recovery.verifyPairedBackupManifest(copy, sdk.inspectPairedBackupTraceIdentity), manifest);
  const result = await restorePairedBackupSnapshot(data, copy, inspectPairedBackupTraceIdentity, receipt);
  assert.deepEqual(result.manifest, manifest);
}

export function compareRecovery(dir: string, mode: string) {
  function read(name: string) {
    const db = new DatabaseSync(path.join(dir, name, "aegis-gov.sqlite"), { readOnly: true });
    try {
      return {
        drafts: db.prepare("SELECT entity_id,event_key,details_json FROM audit_events WHERE entity_type='memory_save_draft' AND event_key='pending' ORDER BY seq").all(),
        bills: db.prepare("SELECT request_id,state,upper_mu FROM budget_reservations ORDER BY request_id").all(),
      };
    } finally { db.close(); }
  }
  const before = read("backup"), after = read("data");
  if (mode.includes("retry")) {
    assert.equal(before.bills.length, 1);
    assert.equal(before.bills[0]?.state, "HELD");
    assert.deepEqual(after.bills, before.bills);
  }
  if (!mode.startsWith("resume-c1")) assert.deepEqual(after.drafts, before.drafts);
  const count = /c1|c5|tamper-round/.test(mode) ? 1 : 0;
  assert.equal(after.drafts.length, count);
  console.log(mode, "drafts", count, "budget", after.bills.map(row => row.state));
}
