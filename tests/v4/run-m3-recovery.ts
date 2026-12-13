// R03: real host, official Pi adapter, actual same-origin requests. The only
// child we interrupt is the one started here for a fresh synthetic directory.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { revokeOrCancelScope } from "../../src/governance/effects.ts";
import { openOperatorSettings } from "../../src/governance/operator-settings.ts";
import { getPairedManifest } from "../../src/governance/recovery.ts";
import type { ResearchKey, ResearchStatus } from "../../src/governance/research.ts";
import { createCognitivePipeline } from "../../src/runtime/cognitive-pipeline.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer, type FakeModelHandle } from "../fakes/client.ts";
import { eventually, owner, router, tokens, worker } from "../v3/cognitive-fixture.ts";
import { rmDirWithRetry } from "../week2/cli-helpers.ts";

const cuts = ["reserved", "unknown", "result", "before-terminal", "after-terminal"] as const;
type Cut = typeof cuts[number];
const controls = ["resume", "binding", "version", "fingerprint", "revoked", "expired", "mismatch", "cancel"] as const;
type Control = typeof controls[number];
const page = "wiki/topics/Maple.md";
const body = "# Maple\nMaple 4.2 声明支持 Windows arm64。\n";
const finish = JSON.stringify({ tool: "finish" });
const locate = JSON.stringify({ tool: "locate", index: 0 });
const data = (dir: string) => join(dir, "data");
const vaultRoot = (dir: string) => join(dir, "vault");
const keyOf = (task: ResearchKey) => ({ taskId: task.taskId, revision: task.revision });
const totals = async (fake: FakeModelHandle) => (await fake.stats()).totalPhysicalRequests;

function seed(dir: string) {
  const vault = vaultRoot(dir);
  mkdirSync(vault);
  ensureVaultStructure(vault, data(dir));
  writeFileSync(join(vault, page), body, { flag: "wx" });
}

// The victim does not throw, close the database, advance Pi or drain the
// event loop at a cut. A missing signal or barrier timeout is a failed test.
function barrier(at: Cut): never {
  writeSync(1, "research-cut:" + at + "\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 45_000);
  throw new Error("M3 barrier expired");
}

async function boot(dir: string, baseUrl: string, clock: { now: number }, cut?: Cut) {
  const dataDir = data(dir), root = vaultRoot(dir);
  const vault = new HostCredentialVault();
  const egressPolicy = { stage: 3 as const };
  const workspace = createVaultWorkspace({ dataDir, owner, legacyRoot: () => undefined,
    preferences: () => ({ trustProfile: "standard", vaultRoot: root }) });
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [baseUrl],
    allowedModelIds: [router, worker], priceVersion: "fixture" }, "SYNTHETIC_M3_MODEL", egressPolicy);
  const operatorSettings = openOperatorSettings(dataDir, {
    defaults: { routerModelId: router, workerModelId: worker, routerMaxTokens: 4096, workerMaxTokens: 4096,
      gmailMailbox: null, githubWritesEnabled: false, trustProfile: "standard", vaultRoot: root },
    modelChoices: [router, worker], outputLimits: { router: 4096, worker: 4096 },
    gmailMailboxes: [], githubWritesAvailable: false,
  });
  let host: AegisHostRuntime;
  const options = { host: () => host, vault: workspace, ...owner,
    researchCheckpoint(at: "result" | "before-terminal" | "after-terminal") {
      if (at === cut) barrier(at);
    } };
  const pipeline = createCognitivePipeline(options);
  const roles = [["router", router], ["worker", worker]] as const;
  host = await AegisHostRuntime.start({
    dataDir, vault, egressPolicy, durableExtensions: [pipeline.extension], vaultWorkspace: workspace,
    now: () => clock.now, settleTimeoutMs: 500,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    consoleCredentials: new Map(Object.entries(tokens)),
    modelSlots: roles.map(([slotName, modelId]) => ({
      slotName, modelId, provider: "fake-local", baseUrl, contextWindow: 32_768, maxTokens: 4096,
      credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
    })),
    beforeResume(ready) { host = ready; workspace.attach(ready.govDb); },
    onReservationRecorded(info) {
      if (cut === "reserved" && info.ownerTaskId.startsWith("research:")) barrier(cut);
    },
  });
  return { host, pipeline, operatorSettings };
}

type Detail = ResearchKey & {
  steps: { step: number; status: string }[];
  status: ResearchStatus; reason: string | null; pauseRequested: boolean; report: unknown | null;
  usage: { models: number; tools: number; settledMu: number; conservativeMu: number; heldMu: number;
    remainingMu: number; unresolved: number };
};
type Reply = { ok: boolean; task?: Detail; error?: string };

async function open(dir: string, baseUrl: string, clock: { now: number }, cut?: Cut) {
  const { host, pipeline, operatorSettings } = await boot(dir, baseUrl, clock, cut);
  let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
  async function close() {
    try { await pipeline.stop(); }
    finally { try { await web?.close(); } finally { await host.close(); } }
  }
  try {
    assert.equal(host.startupReport.pairedCheck.ok, true);
    assert.equal(host.health, "READY");
    pipeline.kick();
    web = await startWebServer({ host, cognitive: pipeline, operatorSettings, uiMode: "stage2", port: 0,
      consoleToken: tokens.owner, consoleTokens: { observer: tokens.observer } });
    const origin = web.baseUrl;
    const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ token: tokens.owner }) });
    assert.equal(login.status, 200);
    await login.json();
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    async function post(action: string, input: object) {
      const response = await fetch(origin + "/api/v3/research/" + action, {
        method: "POST", headers: { origin, cookie, "content-type": "application/json" },
        body: JSON.stringify(input), signal: AbortSignal.timeout(20_000),
      });
      assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/iu);
      const reply = await response.json() as Reply;
      return { code: response.status, reply };
    }
    async function command(action: string, input: object) {
      const { code, reply } = await post(action, input);
      assert.ok(code >= 200 && code < 300 && reply.ok && reply.task,
        "research/" + action + ": " + code + " " + (reply.error ?? "no task"));
      return reply.task;
    }
    const create = () => command("create", { receipt: randomUUID(), entry: "chat",
      question: "Maple 4.2 声明支持哪种平台？", itemIds: [], pages: [page], extraPages: [], urls: [],
      tools: ["locate"], slotName: "router", provider: "fake-local", modelId: router,
      maxTools: 3, maxModels: 3, maxCostMu: 20_000, deadlineAt: clock.now + 300_000 });
    async function wait(key: ResearchKey, expected: ResearchStatus) {
      return eventually(async () => {
        const detail = await command("detail", keyOf(key));
        if (detail.status === expected) return detail;
        assert.ok(["queued", "running", "paused"].includes(detail.status),
          "unexpected state: " + detail.status + " " + (detail.reason ?? ""));
        return undefined;
      });
    }
    return { host, close, create, post, command, wait };
  } catch (error) { await close(); throw error; }
}

// This projection uses raw governance rows, not the product accounting or
// state transition functions. Do not open the Pi database with SQL.
function ledger(db: DatabaseSync) {
  const rows = db.prepare(`SELECT task_id,revision,pi_task_id,conversation_id,runtime_epoch,owner_task_id,
    status,reason,report_json FROM research_tasks`).all();
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  const key = { taskId: String(row.task_id), revision: Number(row.revision) };
  assert.equal(key.revision, 1);
  assert.ok(Number(row.pi_task_id) > 0 && row.conversation_id);
  const steps = db.prepare(`SELECT step,status,request_id,input_hash FROM research_steps
    WHERE kind='model' ORDER BY step`).all();
  const reservations = db.prepare(`SELECT request_id,state,actual_mu,upper_mu,task_account,day_account,
    json_extract(binding_json,'$.piTaskId') AS pi FROM budget_reservations WHERE owner_task_id=? ORDER BY reserved_at,request_id`)
    .all(row.owner_task_id!);
  assert.equal(steps.length, reservations.length);
  for (const step of steps) {
    const reservation = reservations.find(r => r.request_id === step.request_id);
    assert.ok(reservation);
    assert.equal(reservation.upper_mu, 100);
    assert.match(String(step.input_hash), /^[0-9a-f]{64}$/u);
    const binding = db.prepare(`SELECT conversation_id,owner_task_id FROM budget_task_bindings
      WHERE runtime_epoch=? AND binding_kind='PI_TASK' AND binding_key=?`).get(row.runtime_epoch!, String(reservation.pi));
    assert.equal(binding?.conversation_id, row.conversation_id);
    assert.equal(binding?.owner_task_id, row.owner_task_id);
  }
  const reports = db.prepare("SELECT COUNT(*) n FROM research_tasks WHERE json_type(report_json)='object'").get()?.n;
  const results = steps.filter(s => s.status === "succeeded").length;
  const settledMu = reservations.reduce((n, r) => n + (r.state === "SETTLED" ? Number(r.actual_mu) : 0), 0);
  const conservativeMu = reservations.reduce((n, r) => n + (r.state === "CHARGED_BOUND" ? Number(r.actual_mu) : 0), 0);
  const heldMu = reservations.reduce((n, r) => n + (r.state === "HELD" ? Number(r.upper_mu) : 0), 0);
  for (const field of ["task_account", "day_account"]) {
    const account = db.prepare("SELECT held_mu,charged_mu FROM budget_accounts WHERE account_id=?")
      .get(reservations[0]![field]!);
    assert.equal(account?.held_mu, heldMu);
    assert.equal(account?.charged_mu, settledMu + conservativeMu);
  }
  const record = { status: String(row.status), reason: row.reason, reports: Number(reports), results,
    models: steps.length, settledMu, heldMu, conservativeMu };
  return { key, record, requests: steps.map(s => s.request_id), piTask: Number(row.pi_task_id), report: row.report_json };
}

function persisted(dir: string) {
  const db = new DatabaseSync(join(data(dir), "aegis-gov.sqlite"), { readOnly: true });
  try { return ledger(db); } finally { db.close(); }
}

async function interrupt(dir: string, fake: FakeModelHandle, cut: Cut, now: number) {
  await fake.queue({ clear: true, scripts: [cut === "unknown"
    ? { kind: "hold_then_text", holdBarrierKey: cut, text: finish } : { kind: "text", text: finish }] });
  const proc = spawn(process.execPath, [fileURLToPath(import.meta.url), "--victim", dir, fake.baseUrl, cut, String(now)],
    { stdio: ["ignore", "pipe", "inherit"], timeout: 60_000, windowsHide: true });
  const closed = once(proc, "close");
  let stdout = "";
  const seen = new Promise<void>(resolve => {
    proc.stdout.setEncoding("utf8").on("data", chunk => {
      stdout += chunk;
      if (stdout.includes("research-cut:" + cut + "\n")) resolve();
    });
  });
  try {
    const earlyExit = closed.then(() => { throw new Error("Research victim exited before " + cut); });
    const signal = cut === "unknown"
      ? fake.waitBarrier(cut, 30_000).then(result => { assert.ok(result.arrived, "missing physical arrival"); })
      : seen;
    await Promise.race([signal, earlyExit]);
    assert.equal(proc.kill("SIGKILL"), true);
    const [code, reason] = await closed;
    assert.equal(code, null);
    assert.equal(reason, "SIGKILL");
  } finally {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
    await closed;
    if (cut === "unknown") await fake.releaseBarrier(cut);
  }
}

async function killScenario(dir: string, fake: FakeModelHandle, cut: Cut) {
  seed(dir);
  const base = Date.now();
  const arrived = await totals(fake);
  await interrupt(dir, fake, cut, base);
  const before = persisted(dir);
  const calls = cut === "reserved" ? 0 : 1;
  const unknown = cut === "reserved" || cut === "unknown";
  const committed = cut === "after-terminal";
  assert.equal((await totals(fake)) - arrived, calls);
  assert.deepEqual(before.record, {
    status: committed ? "completed" : "running", reason: committed ? "scope_complete" : null,
    reports: committed ? 1 : 0, results: unknown ? 0 : 1, models: 1,
    settledMu: unknown ? 0 : 60, heldMu: unknown ? 100 : 0, conservativeMu: 0,
  });
  const expected = {
    status: unknown ? "partial" as const : "completed" as const, reason: unknown ? "step_unknown" : "scope_complete",
    reports: 1, results: unknown ? 0 : 1, models: 1,
    settledMu: unknown ? 0 : 60, heldMu: 0, conservativeMu: unknown ? 100 : 0,
  };
  const runs = [];
  let report = before.report;
  for (let n = 1; n <= 2; n++) {
    // The ledger's original deadline is now past; host startup performs
    // the normal HELD -> CHARGED_BOUND transition, not a fixture UPDATE.
    const f = await open(dir, fake.baseUrl, { now: base + n * 1_000 });
    try {
      const restored = await f.wait(before.key, expected.status);
      assert.equal(restored.reason, expected.reason);
      assert.equal(restored.usage.models, 1);
      assert.equal(restored.usage.tools, 0);
      assert.equal(restored.usage.heldMu, 0);
      assert.equal(restored.usage.settledMu, expected.settledMu);
      assert.equal(restored.usage.conservativeMu, expected.conservativeMu);
      assert.equal(restored.usage.remainingMu, unknown ? 19_900 : 19_940);
      assert.equal(restored.usage.unresolved, unknown ? 1 : 0);
      assert.ok(restored.report);
      const projected = restored.report as { steps: { step: number; status: string }[]; reason: string };
      assert.equal(projected.reason, expected.reason);
      const progression = (rows: { step: number; status: string }[]) => rows.map(s => [s.step, s.status]);
      assert.deepEqual(progression(projected.steps), [[1, unknown ? "unknown" : "succeeded"]]);
      assert.deepEqual(progression(restored.steps), progression(projected.steps));
      assert.deepEqual(await f.command("detail", before.key), restored);
      const after = ledger(f.host.govDb);
      assert.deepEqual(after.key, before.key);
      assert.deepEqual(after.requests, before.requests);
      assert.deepEqual(after.record, expected);
      if (report !== null) assert.equal(after.report, report);
      report = after.report;
      const stored = JSON.parse(String(report)) as { steps: { step: number; status: string }[] };
      assert.deepEqual(progression(stored.steps), progression(restored.steps));
      await f.host.syncPairedManifestWatermark();
      const manifest = getPairedManifest(f.host.govDb)!;
      assert.ok((JSON.parse(manifest.known_pi_task_ids_json) as number[]).includes(after.piTask));
      assert.equal(f.host.govDb.prepare(`SELECT COUNT(*) n FROM audit_events
        WHERE entity_type='budget_reservation' AND entity_id=? AND event_type IN ('budget_settled','budget_charged_bound')`)
        .get(after.requests[0]!)?.n, 1);
    } finally { await f.close(); }
    const after = persisted(dir);
    assert.deepEqual(after.record, expected);
    assert.deepEqual(after.requests, before.requests);
    assert.equal(after.report, report);
    const actual = (await totals(fake)) - arrived;
    assert.equal(actual, calls);
    runs.push({ restart: n, calls: actual, ...after.record });
  }
  console.log(JSON.stringify({ cut, before: { ...before.record, calls }, restarts: runs }));
}

async function exerciseControl(dir: string, fake: FakeModelHandle, mode: Control) {
  seed(dir);
  const barrierKey = "control-" + mode;
  const base = Date.now();
  const arrived = await totals(fake);
  await fake.queue({ clear: true, scripts: [{ kind: "hold_then_text", text: locate, holdBarrierKey: barrierKey },
    { kind: "text", text: finish }] });
  const first = await open(dir, fake.baseUrl, { now: base });
  let key: ResearchKey;
  try {
    const task = await first.create();
    key = keyOf(task);
    assert.ok((await fake.waitBarrier(barrierKey, 30_000)).arrived);
    assert.equal(ledger(first.host.govDb).record.heldMu, 100);
    if (mode === "cancel") {
      assert.equal((await first.command("cancel", key)).status, "cancelled");
      assert.equal((await first.command("cancel", key)).status, "cancelled");
      await fake.releaseBarrier(barrierKey);
      assert.equal((await first.command("detail", key)).status, "cancelled");
    } else {
      assert.equal((await first.command("pause", key)).pauseRequested, true);
      assert.equal((await first.command("pause", key)).pauseRequested, true);
      await fake.releaseBarrier(barrierKey);
      const paused = await first.wait(key, "paused");
      assert.equal(paused.pauseRequested, false);
      assert.equal(paused.usage.models, 1);
      assert.equal(paused.usage.settledMu, 60);
      assert.equal(paused.usage.remainingMu, 19_940);
    }
    if (mode === "fingerprint") {
      // Simulate a damaged input digest in our isolated governance fixture.
      // A matching page and user cannot justify reusing a broken checkpoint.
      const damaged = first.host.govDb.prepare(`UPDATE research_steps SET input_hash=
        (CASE substr(input_hash,1,1) WHEN '0' THEN '1' ELSE '0' END) || substr(input_hash,2)
        WHERE task_id=? AND revision=? AND step=1 AND status='succeeded'`).run(key.taskId, key.revision);
      assert.equal(damaged.changes, 1);
    }
    if (mode === "revoked") {
      const revoked = revokeOrCancelScope(first.host.govDb, {
        scopeId: owner.scopeId, actorId: owner.principalId, reason: "fixture", now: base + 1,
      });
      assert.equal(revoked.ok, true);
    }
  } finally {
    await fake.releaseBarrier(barrierKey);
    await first.close();
  }
  assert.equal((await totals(fake)) - arrived, 1);
  const prior = persisted(dir);
  assert.equal(prior.record.status, mode === "cancel" ? "cancelled" : "paused");
  if (mode === "mismatch") {
    // Move the closed fixture trace as opaque files. No Pi tables or file
    // headers are read. Keep the real governance side untouched.
    const trace = join(data(dir), "pi-durable.sqlite");
    assert.ok(existsSync(trace));
    for (const suffix of ["", "-shm", "-wal"]) {
      if (existsSync(trace + suffix)) renameSync(trace + suffix, join(dir, "retained.sqlite" + suffix));
    }
    const { host } = await boot(dir, fake.baseUrl, { now: base + 1_000 });
    try {
      assert.equal(host.startupReport.pairedCheck.ok, false);
      assert.equal(host.health, "NEEDS_ATTENTION");
      assert.equal(host.isAcceptingCommands, false);
      assert.deepEqual(ledger(host.govDb).record, prior.record);
    } finally { await host.close(); }
  } else {
    if (mode === "binding") {
      renameSync(vaultRoot(dir), join(dir, "prior-vault"));
      seed(dir); // new directory identity, same path and bytes
    }
    if (mode === "version") writeFileSync(join(vaultRoot(dir), page), body + "此版本需要另行核对。\n");
    const now = base + (mode === "expired" ? 300_000 : 1_000);
    const f = await open(dir, fake.baseUrl, { now });
    try {
      if (mode === "resume") {
        const paused = await f.command("detail", key);
        assert.equal(paused.status, "paused");
        assert.equal(paused.usage.settledMu, 60);
        await f.command("resume", key);
        const completed = await f.wait(key, "completed");
        assert.equal(completed.usage.models, 2);
        assert.equal(completed.usage.tools, 1);
        assert.equal(completed.usage.settledMu, 120);
        assert.equal(completed.usage.remainingMu, 19_880);
        assert.ok(completed.report);
        const result = ledger(f.host.govDb);
        assert.equal(result.record.reports, 1);
        assert.equal(result.requests[0], prior.requests[0]);
        assert.equal(result.record.results, 2);
      } else if (mode === "fingerprint") {
        await f.command("resume", key);
        const blocked = await f.wait(key, "blocked");
        assert.equal(blocked.usage.tools, 0);
        assert.equal(blocked.usage.models, 1);
        assert.equal(blocked.usage.settledMu, 60);
        assert.equal(blocked.report, null);
        const after = ledger(f.host.govDb);
        assert.deepEqual(after.requests, prior.requests);
        assert.equal(after.record.reports, 0);
      } else {
        const { code, reply } = await f.post("resume", key);
        if (mode === "expired") {
          assert.equal(code, 200);
          assert.equal(reply.ok, true);
          assert.equal(reply.task?.status, "partial");
          assert.equal(reply.task?.reason, "deadline");
          assert.equal(reply.task?.usage.tools, 0);
          assert.ok(reply.task?.report);
        } else if (mode === "cancel") {
          assert.equal(code, 409);
          assert.equal(reply.error, "research_stale");
          assert.equal(reply.ok, false);
        } else {
          assert.ok(code === 403 || code === 404);
          assert.equal(reply.ok, false);
          assert.equal(reply.task, undefined);
        }
        const state = ledger(f.host.govDb);
        assert.deepEqual(state.requests, prior.requests);
        assert.equal(state.record.models, 1);
        if (mode === "cancel") {
          assert.equal((await f.command("detail", key)).status, "cancelled");
          assert.equal(state.record.status, "cancelled");
          assert.equal(state.record.results, 0);
          assert.equal(state.record.reports, 0);
          assert.equal(state.record.heldMu, 0);
          // Aborted transports retain the conservative bound. Only a trusted
          // late usage record can settle the exact amount instead.
          assert.ok((state.record.conservativeMu === 100 && state.record.settledMu === 0) ||
            (state.record.conservativeMu === 0 && state.record.settledMu === 60));
          assert.equal(f.host.govDb.prepare(`SELECT COUNT(*) n FROM audit_events
            WHERE entity_type='budget_reservation' AND entity_id=? AND event_type IN ('budget_settled','budget_charged_bound')`)
            .get(prior.requests[0]!)?.n, 1);
        } else {
          assert.equal(state.record.status, mode === "expired" ? "partial" : "paused");
          assert.equal(state.record.reports, mode === "expired" ? 1 : 0);
          assert.equal(state.record.settledMu, 60);
          if (mode === "binding" || mode === "version" || mode === "revoked") {
            const detail = await f.post("detail", key);
            assert.equal(detail.reply.task, undefined);
            assert.equal(detail.reply.ok, false);
          }
        }
      }
    } finally { await f.close(); }
  }
  const calls = (await totals(fake)) - arrived;
  assert.equal(calls, mode === "resume" ? 2 : 1);
  console.log(JSON.stringify({ control: mode, calls, before: prior.record, after: persisted(dir).record }));
}

async function run() {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), "aegis-m3-recovery-"));
  const fake = await startFakeModelServer(join(root, "model"));
  try {
    for (const cut of cuts) await killScenario(makeDir(root, cut), fake, cut);
    for (const mode of controls) await exerciseControl(makeDir(root, mode), fake, mode);
    console.log(JSON.stringify({ status: "PASS", strongKills: cuts.length, restartsPerCut: 2, controlCases: controls,
      node: process.version, sqlite: process.versions.sqlite, platform: process.platform }));
  } finally {
    try { await fake.stop(); } finally { await rmDirWithRetry(root); }
  }
}

function makeDir(root: string, name: string) {
  mkdirSync(join(root, name));
  return join(root, name);
}

if (process.argv[2] === "--victim") {
  const cut = process.argv[5] as Cut;
  assert.ok(cuts.includes(cut));
  const app = await open(process.argv[3]!, process.argv[4]!, { now: Number(process.argv[6]) }, cut);
  await app.create();
  // Keep the actual host alive; its caller owns the crash boundary.
} else await run();
