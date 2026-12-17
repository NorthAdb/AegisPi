// Host-only storage fixtures. No model, network, operator directory or live Vault.
// Sentinel interpretation is tested separately; each persistence case supplies
// independent, already-reviewed facts and checks the actual bytes afterwards.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "../../src/governance/canonical.ts";
import {
  beginResearchStep, createResearchTask, finishResearchStep, finishResearchTask, startResearchTask,
  type ResearchSnapshot, type ResearchTask,
} from "../../src/governance/research.ts";
import { registerWatchTodoAuthority } from "../../src/governance/todos.ts";
import { rotateVaultBinding, type VaultOwner } from "../../src/governance/vault-ledger.ts";
import { createWatchStore, type Watch, type WatchBasis, type WatchJudgment, type WatchRule } from "../../src/governance/watch.ts";

export const owner = { principalId: "owner", scopeId: "scope:default", vaultBinding: "alpha" };
export const epoch = "watch-fixture", now = Date.UTC(2026, 11, 12, 8), minute = 60_000;
export const model = { provider: "fake-local", slotName: "router" as const, modelId: "fixture", baseUrl: "http://127.0.0.1:9" };
export const rule: WatchRule = { subject: "Cobalt 3.7", scope: "Linux", metric: "CPU", operator: "gte", threshold: 4, unit: "核" };
export const a = "Cobalt 3.7 Linux CPU: 2 核。", b = "Cobalt 3.7 Linux CPU: 4 核。";
export const url = "https://example.invalid/specs";
export const gap = "待复验：Cobalt 3.7 Linux";
export const schema = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
export const platform = { node: process.version, sqlite: process.versions.sqlite, platform: process.platform };

export function identity(db: DatabaseSync) {
  db.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json)
    VALUES('scope:default',1,1,'["owner","other"]');
    INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('watch-fixture','trace','ACTIVE')`);
  rotateVaultBinding(db, owner.principalId, owner.scopeId, owner.vaultBinding);
}
// This synthetic authority models *only* the L1 read boundary. The runtime
// suite separately re-opens actual publications and their source chains.
export function authorizeFixture(db: DatabaseSync) {
  registerWatchTodoAuthority(db, (owner, id, delivering) => {
    const repo = createWatchStore(db), w = repo.get(owner, id);
    return Boolean(w && (!delivering || repo.canRun(w)));
  });
}

export function clean(db: DatabaseSync) {
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
}

export function report(db: DatabaseSync, actor: VaultOwner = owner, runtimeEpoch = epoch, receipt = "research") {
  const content = "Cobalt 3.7 supports Linux.";
  const ref = { sourceId: "project-notes", versionId: "notes-3", contentSha256: sha256Hex(content) };
  const source = { ...ref, kind: "wiki" as const, id: "wiki/topics/Cobalt.md" };
  const snapshot: ResearchSnapshot = { ...ref, source, kind: "wiki", content, parents: [], basis: "wiki_file",
    capturedAt: now, coverage: "complete", restriction: "normal" };
  const task = createResearchTask(db, { ...actor, runtimeEpoch, receipt, intentHash: sha256Hex(receipt), now,
    request: { entry: "chat", question: "Cobalt 3.7 在 Linux 下是否实测？", materials: [source], itemIds: [],
      pages: [source.id], extraPages: [], urls: [], tools: ["locate"], target: model, maxTools: 2,
      maxModels: 1, maxCostMu: 100, deadlineAt: now + minute }, snapshots: [snapshot] });
  startResearchTask(db, task, now);
  const step = { step: 1, kind: "tool" as const, action: "locate", inputHash: sha256Hex("locator"), now };
  beginResearchStep(db, task, step);
  finishResearchStep(db, task, { ...step, status: "succeeded", result: { found: true, index: 0 } });
  return finishResearchTask(db, task, { status: "completed", reason: "checked",
    report: { question: task.request.question, claims: [], nextChecks: [gap] }, now });
}
export function intent(task: ResearchTask, receipt = "watch", page = url) {
  const originSnapshot: WatchBasis = { versionId: task.taskId + ":1", fingerprint: sha256Hex(gap), text: gap,
    subject: "Cobalt 3.7", scope: "Linux", reason: task.request.question, condition: null, quotes: [], anchors: [],
    checkedAt: now, reviewAt: null, state: "current" };
  return { principalId: task.principalId, scopeId: task.scopeId, vaultBinding: task.vaultBinding,
    runtimeEpoch: task.runtimeEpoch, receipt, intentHash: sha256Hex(receipt + ":" + page),
    origin: { kind: "research" as const, taskId: task.taskId, revision: task.revision, gapIndex: 0 },
    originSnapshot, url: page, quoteTarget: null, quoteReserveMu: null, rule, reviewAt: null, intervalMinutes: 1, now };
}

export function observation(text: string, quote: string, value: number, status: "met" | "unmet", at: number) {
  const startByte = Buffer.byteLength(text.slice(0, text.indexOf(quote)));
  const assessment: WatchJudgment = { status, value, quote, startByte,
    endByte: startByte + Buffer.byteLength(quote), reason: "reviewed" };
  return { text, coverage: "extracted" as const, assessment, now: at };
}
export const low = (time: number) => observation(a, a, 2, "unmet", time);
export const high = (time: number) => observation(b, b, 4, "met", time);
export function observe(db: DatabaseSync, w: Watch, checkId: string, input: ReturnType<typeof observation>) {
  const repo = createWatchStore(db);
  assert.equal(repo.begin(w, { checkId, trigger: "manual", now: input.now }).replay, false);
  return repo.finish(w, checkId, input);
}

export function stopHere(marker: string): never {
  writeSync(1, marker + "\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);
  throw new Error("watch interruption timed out");
}
export async function killAt(module: string, file: string, marker: string) {
  const child = spawn(process.execPath, [fileURLToPath(module), "--victim", file, marker],
    { stdio: ["ignore", "pipe", "inherit"], windowsHide: true, timeout: 40_000 });
  let received = "";
  child.stdout.setEncoding("utf8").on("data", chunk => {
    received += chunk;
    if (received === marker + "\n") child.kill("SIGKILL");
  });
  const [code, signal] = await once(child, "close");
  assert.equal(received, marker + "\n");
  assert.equal(code, null);
  assert.equal(signal, "SIGKILL");
}
