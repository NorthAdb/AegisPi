import {fileHistory} from "../../src/governance/file-history.ts";
import {sha256Hex} from "../../src/governance/canonical.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash,randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { checkInstalledPair, inspectPairedBackupTraceIdentity } from "../../src/runtime/pi-sdk/trace-boundary.ts";
import { verifyPairedBackupManifest } from "../../src/governance/recovery.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const root = mkdtempSync(join(tmpdir(), "fresh-pair-"));
const head = ".aegis-generation.json", gov = "aegis-gov.sqlite", pi = "pi-durable.sqlite";
const receipt = "paired-backup-manifest.json";
const digest = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
function snapshot(dir: string) {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
    .map(f => [f.parentPath, f.name, digest(join(f.parentPath, f.name))]).sort();
}
function reject(dir: string) {
  const before = snapshot(dir);
  assert.throws(() => checkInstalledPair(dir));
  assert.deepEqual(snapshot(dir), before);
}
for (const option of ["--pause-outbox", "--s6-observe-dir", "--fault-after-import-install-before-receipt"]) {
  const child = spawnSync(process.execPath, ["src/index.ts", "--data-dir", join(root, "unused"), option, "x","--check-installation"],
    { encoding: "utf8", timeout: 90_000, env: Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^AEGISPI_/i.test(k))) });
  assert.equal(child.status,1);
  assert.match(child.stderr,/Test instrumentation is unavailable/);
}
function cli(dir: string, args: string[], cut = "") {
  // Kill the real entry before generation publication during installation and restore.
  const hook = `import fs from "node:fs"; import {syncBuiltinESMExports} from "node:module";
    const original = fs.writeFileSync;
    fs.writeFileSync = (file,...args) => {
      if (file === ${JSON.stringify(join(dir, head))}) process.exit(87);
      return original(file,...args);
    };
    const copy = fs.copyFileSync;
    fs.copyFileSync = (from,to,...args) => {
      if (${JSON.stringify(cut)} === "between" && to === ${JSON.stringify(join(dir, pi))}) process.exit(87);
      return copy(from,to,...args);
    };
    syncBuiltinESMExports();`;
  const child = spawnSync(process.execPath, [...(cut ? ["--import", "data:text/javascript," + encodeURIComponent(hook)] : []),
    "src/index.ts", "--data-dir", dir, ...args], { encoding: "utf8", timeout: 90_000,
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^AEGISPI_/i.test(k))) });
  assert.equal(child.status, cut ? 87 : 0, child.stderr);
  return child.stdout;
}

try {
  const fresh = join(root, "新 实例"), backup = join(root, "snapshot"), target = join(root, "restored");
  for (const name of ["unknown", gov, pi, pi + "-wal", gov + "-shm", gov + "-journal", head, "operator-settings.json"]) {
    const dir = mkdtempSync(join(root, "unknown-"));
    writeFileSync(join(dir, name), "{}");
    reject(dir);
  }
  const failed = join(root, "install-cut");
  cli(failed, ["--initialize-only"], "before-marker");
  assert(existsSync(join(failed, gov)) && existsSync(join(failed, pi)));
  reject(failed);
  cli(fresh, ["--initialize-only"]);
  assert.equal(checkInstalledPair(fresh), "current");
  const marker = join(fresh, head), bytes = readFileSync(marker);
  const identity = JSON.parse(bytes.toString());
  assert.equal(identity.sdk, "1.12.0");
  assert.equal(identity.lock, digest("package-lock.json"));
  for (const key of ["sdk", "lock", "build", "root", "files"]) {
    writeFileSync(marker, JSON.stringify({ ...identity, [key]: "wrong" }));
    reject(fresh);
  }
  writeFileSync(marker, bytes);
  const db = new DatabaseSync(pathToFileURL(join(fresh, gov)).href + "?immutable=1", { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 5000);
    assert.equal(db.prepare("PRAGMA application_id").get()?.application_id, 0x41475035);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("SELECT blocked FROM vault_recovery WHERE id=1").get()?.blocked, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM continuity_grants").get()?.n, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'shadow_%' OR name LIKE 'skill_candidate%' OR name IN ('dreaming_runs','memory_dreaming_suggestions')").get()?.n, 0);
  } finally { db.close(); }
  const source = new DatabaseSync(join(fresh, gov));
  try {
    source.exec("INSERT INTO sessions VALUES ('synthetic-token','owner',4102444800000,NULL)");
    for (const state of ["READY", "SUBMITTING", "SUCCEEDED", "UNKNOWN"]) {
      source.prepare("INSERT INTO proposals SELECT ?,runtime_epoch,'1','1',?,'scope:default','email','fixture',1,0,1 FROM paired_manifest")
        .run(state, state);
      source.prepare("INSERT INTO draft_revisions VALUES (?,1,'{}','digest',1,1,1)").run(state);
      source.prepare("INSERT INTO approvals(approval_id,proposal_id,revision,nonce_digest,expires_at,state) VALUES (?,?,1,?,2,'APPROVED')")
        .run(state, state, state);
      source.prepare("INSERT INTO effects(effect_id,approval_id,state,receipt_ref) VALUES (?,?,?,?)")
        .run(state, state, state, state === "SUCCEEDED" ? "receipt" : null);
      source.prepare("INSERT INTO signal_outbox(approval_id,signal_key,state) VALUES (?,?,'PENDING')").run(state, state);
    }
  } finally { source.close(); }
  process.env.AEGISPI_MASTER_KEY=randomBytes(32).toString("hex");
  const history=fileHistory(fresh);
  history.configure(true);
  const prior="isolated optional version",next="updated optional version";
  const evidence={principalId:"owner",scopeId:"scope:default",projectId:"demo",source:"fixture",directory:"demo",
    generation:1,path:"demo.md",receipt:"edit",before:sha256Hex(prior),after:sha256Hex(next)};
  assert.equal(history.save(evidence,prior,next),"saved");
  const manifest = JSON.parse(cli(fresh, ["--paired-backup", backup]));
  assert.deepEqual(readdirSync(backup).sort(),[gov,pi,receipt].sort());
  assert.deepEqual(history.read(evidence),{before:prior,after:next});
  assert.equal(manifest.version, 3);
  assert.equal(manifest.sdk_lock, identity.lock);
  assert.equal(manifest.build_identity, identity.build);
  const before = snapshot(backup);
  const verify = () => verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity);
  for (const invalid of [{ version: 1 }, { version: 2 }, { sdk_lock: "" }, { build_identity: "x" },
    { runtime_epoch: "x" }, { trace_identity: "x" }, { governance_watermark: -1 }]) {
    writeFileSync(join(backup, receipt), JSON.stringify({ ...manifest, ...invalid }));
    await assert.rejects(verify());
  }
  writeFileSync(join(backup, receipt), JSON.stringify(manifest, null, 2) + "\n");
  const cut = join(root, "restore-cut");
  cli(cut, ["--restore-paired-backup", backup], "before-marker");
  assert(existsSync(join(cut, ".paired-restore-pending")));
  reject(cut);
  const half = join(root, "half");
  cli(half, ["--restore-paired-backup", backup], "between");
  assert(existsSync(join(half, gov)) && !existsSync(join(half, pi)));
  reject(half);
  cli(target, ["--restore-paired-backup", backup]);
  assert.equal(checkInstalledPair(target), "current");
  const recovered = new DatabaseSync(pathToFileURL(join(target, gov)).href + "?immutable=1", { readOnly: true });
  try {
    assert.deepEqual(recovered.prepare("PRAGMA foreign_key_check").all(), []);
    assert.deepEqual(recovered.prepare("SELECT effect_id,state,receipt_ref FROM effects ORDER BY effect_id").all()
      .map(row => [row.effect_id, row.state, row.receipt_ref]), [
      ["READY", "QUARANTINED", null], ["SUBMITTING", "UNKNOWN", null],
      ["SUCCEEDED", "SUCCEEDED", "receipt"], ["UNKNOWN", "UNKNOWN", null],
    ]);
    assert.equal(recovered.prepare("SELECT count(*) n FROM signal_outbox WHERE state='ISOLATED'").get()?.n, 4);
    assert.ok(recovered.prepare("SELECT revoked_at FROM sessions WHERE token_digest='synthetic-token'").get()?.revoked_at);
    assert.equal(recovered.prepare("SELECT count(*) n FROM audit_events WHERE event_type='snapshot_restricted'").get()?.n, 1);
  } finally { recovered.close(); }
  const restored = snapshot(target);
  const missing=fileHistory(target);
  assert(!missing.status().enabled);
  assert.throws(()=>missing.read(evidence));
  assert(!existsSync(join(target,"file-history-v1")));
  console.log("PASS paired backup excludes optional history, restored access disabled");
  const blocked = spawnSync(process.execPath, ["src/index.ts", "--data-dir", target, "--initialize-only"],
    { encoding: "utf8", timeout: 30_000 });
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /NEEDS_ATTENTION: snapshot_restricted/);
  assert.deepEqual(snapshot(target), restored);
  assert.deepEqual(snapshot(backup), before);
  // The trace is from the correct epoch but predates the committed governance watermark.
  const savedGov = readFileSync(join(backup, gov));
  const ahead = new DatabaseSync(join(backup, gov));
  try { ahead.exec("UPDATE paired_manifest SET last_trace_watermark=last_trace_watermark+1000"); }
  finally { ahead.close(); }
  writeFileSync(join(backup, receipt), JSON.stringify({ ...manifest, governance_sha256: digest(join(backup, gov)) }));
  await assert.rejects(verify(), /watermark/);
  writeFileSync(join(backup, gov), savedGov);
  const other = join(root, "other");
  cli(other, ["--initialize-only"]);
  // Overwrite only a synthetic file, keeping its file ID. Reject the unrelated anchor.
  writeFileSync(join(target, pi), readFileSync(join(other, pi)));
  reject(target);
  copyFileSync(join(other, pi), join(backup, pi));
  writeFileSync(join(backup, receipt), JSON.stringify({ ...manifest, trace_sha256: digest(join(backup, pi)) }));
  await assert.rejects(verify(), /identity/);
  console.log(JSON.stringify({ status: "PASS", schema: 5000, rejectedManifestVariants: 7, cuts: 3, swappedTrace: true }));
} finally { await rmDirWithRetry(root); }
