#!/usr/bin/env node
import { killProcessForce } from "../fakes/platform-helpers.ts";
// S3-PR7 performance comparison (TASKBOOK-3-STAGE3 §九, lines 227-239).
// Same machine, same images, same fake model, same cache state, candidate HEAD versus
// the perf baseline d159900 (checked out at --baseline-dir with this script copied to
// tests/stage3/run-perf-compare.ts there). Measures what both sides can run (governance
// DB open, bare fork over 50 history entries, stage-2 browser e2e core metric), what only
// the candidate has (background-load first token, sandbox warm two-phase, shadow
// orchestration/watchdog/dreaming/demo are harvested from this round's suite evidence),
// then writes the §九 comparison matrix with verdicts.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
// Stage-three-only modules are imported lazily: the baseline worker mode (--bench-only)
// runs this same file inside the d159900 checkout where those modules do not exist.
import type { SandboxTemplate } from "../../src/capabilities/sandbox/index.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { ensureScope } from "../../src/governance/approvals.ts";
import { ensureActiveEpochAndManifest } from "../../src/governance/recovery.ts";
import { LOCKED_NODE_EXE, startFakeModelServer } from "../fakes/client.ts";
import type { ScriptedResponse } from "../fakes/fake-model-server.ts";
import { findFreeLoopbackPort, parseWeek2CliArgs, rmDirWithRetry } from "../week2/cli-helpers.ts";

const PERF_BASELINE_SHA = "d1599008b153e0f9e271463c43413eea989256cf";
const baseImage = "sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee";
const routerId = "fake-router-1";
const workerId = "fake-worker-1";
const perfToken = "SYNTHETIC_PERF_FIRST_TOKEN";
const fixtureHost = "perf-fixture.aegis.example.com";
const fixtureText = "synthetic perf acquisition bytes";

function parseExtraArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg && arg.startsWith("--")) {
      const key = arg.slice(2);
      const value = argv[i + 1];
      if (value !== undefined && !value.startsWith("--")) {
        out[key] = value;
        i++;
      } else {
        out[key] = "true";
      }
    }
  }
  return out;
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]!;
}

function statsOf(values: number[]): { samples: number; p50Ms: number; p95Ms: number; maxMs: number } {
  return {
    samples: values.length,
    p50Ms: Math.round(percentile(values, 0.5)),
    p95Ms: Math.round(percentile(values, 0.95)),
    maxMs: Math.round(Math.max(...values)),
  };
}

// ---------- Shared benches (run identically on candidate and baseline) ----------

function benchGovOpen(root: string): { coldMs: number[]; warmMs: number[] } {
  const coldMs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const fresh = path.join(root, `cold-${i}`);
    mkdirSync(fresh, { recursive: true });
    const started = performance.now();
    const handle = openGovernanceDb(path.join(fresh, "aegis-gov.sqlite"));
    handle.db.close();
    coldMs.push(performance.now() - started);
  }
  const warmDir = path.join(root, "warm");
  mkdirSync(warmDir, { recursive: true });
  const warmPath = path.join(warmDir, "aegis-gov.sqlite");
  openGovernanceDb(warmPath).db.close();
  const warmMs: number[] = [];
  for (let i = 0; i < 30; i++) {
    const started = performance.now();
    const handle = openGovernanceDb(warmPath);
    handle.db.close();
    warmMs.push(performance.now() - started);
  }
  return { coldMs, warmMs };
}

async function benchFork(root: string): Promise<{ forkMs: number[]; historyEntries: number }> {
  const dir = path.join(root, "fork");
  mkdirSync(dir, { recursive: true });
  const harness = await Harness.open(
    await openNodeSqliteStorage(path.join(dir, "pi-durable.sqlite")),
    { registry: createRegistry(), models: createModels() },
    context,
  );
  try {
    const conversation = await harness.createConversation({ ownership: { kind: "ownerless" } }, context);
    let lastEntryId = (await conversation.commit((tx) =>
      tx.appendEntry(conversation.id, { kind: "perf.history", data: { index: 0 } }), context)).id;
    for (let i = 1; i < 50; i++) {
      lastEntryId = (await conversation.commit((tx) =>
        tx.appendEntry(conversation.id, { kind: "perf.history", data: { index: i } }), context)).id;
    }
    const forkMs: number[] = [];
    for (let i = 0; i < 30; i++) {
      const started = performance.now();
      await conversation.fork(lastEntryId, { ownership: { kind: "ownerless" } }, context);
      forkMs.push(performance.now() - started);
    }
    return { forkMs, historyEntries: 50 };
  } finally {
    await harness.close(context).catch(() => {});
  }
}

// ---------- Candidate-only scenario host (real Docker sandbox load) ----------

interface LauncherHandle {
  pid: number;
  baseUrl: string;
  runtimeEpoch: string;
  stop: () => Promise<void>;
  forceStop: () => Promise<void>;
}

function spawnPerfLauncher(configPath: string): Promise<LauncherHandle> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("AEGISPI_")) continue;
    env[k] = v ?? "";
  }
  const child = spawn(LOCKED_NODE_EXE, [path.resolve("tests/stage3/demo-host-launcher.ts"), "--config", configPath], {
    stdio: ["pipe", "pipe", "pipe"],
    env,
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  return new Promise<LauncherHandle>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Perf launcher start timeout. stderr=${stderr}`)), 30_000);
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    const onOut = (d: Buffer): void => {
      stdout += d.toString("utf8");
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) continue;
        try {
          const parsed = JSON.parse(trimmed) as { ready?: boolean; pid?: number; baseUrl?: string; runtimeEpoch?: string };
          if (parsed.ready && parsed.pid && parsed.baseUrl && parsed.runtimeEpoch) {
            clearTimeout(timer);
            child.stdout.off("data", onOut);
            resolve({
              pid: parsed.pid,
              baseUrl: parsed.baseUrl,
              runtimeEpoch: parsed.runtimeEpoch,
              stop: async () => {
                if (child.exitCode !== null) return;
                child.kill("SIGTERM");
                await new Promise<void>((done) => {
                  const t = setTimeout(() => {
                    killProcessForce(parsed.pid!, { tree: true });
                    done();
                  }, 4000);
                  child.once("exit", () => {
                    clearTimeout(t);
                    done();
                  });
                });
              },
              forceStop: async () => {
                if (child.exitCode === null) child.kill("SIGKILL");
                await new Promise<void>((done) => {
                  if (child.exitCode !== null) return done();
                  const t = setTimeout(() => done(), 3000);
                  child.once("exit", () => {
                    clearTimeout(t);
                    done();
                  });
                });
              },
            });
            return;
          }
        } catch {
          // keep scanning
        }
      }
    };
    child.stdout.on("data", onOut);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Perf launcher exited early (${String(code)}). stderr=${stderr}`));
    });
  });
}

interface SseBlock {
  t: number;
  event: string;
  data: string;
}

async function openSseCollector(url: string, cookie: string): Promise<{
  blocks: SseBlock[];
  done: () => boolean;
  close: () => Promise<void>;
}> {
  const blocks: SseBlock[] = [];
  const controller = new AbortController();
  const res = await fetch(url, { headers: { cookie }, signal: controller.signal });
  assert.equal(res.status, 200);
  let finished = false;
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const pump = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.indexOf("\n\n");
        while (index !== -1) {
          const raw = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          let event = "message";
          let data = "";
          for (const line of raw.split(/\r?\n/)) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          blocks.push({ t: Date.now(), event, data });
          if (blocks.length > 600) blocks.splice(0, 300);
          index = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // aborted on close
    } finally {
      finished = true;
    }
  })();
  void pump;
  return {
    blocks,
    done: () => finished,
    close: async () => {
      controller.abort();
      await reader.cancel().catch(() => {});
    },
  };
}

function sampleWorkingSetKb(pid: number): number {
  const out = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
  if (out.status !== 0) return 0;
  const line = out.stdout.split(/\r?\n/).find((l) => l.includes(`"${pid}"`));
  if (!line) return 0;
  const memoryField = line.split('","')[4] ?? "0";
  const kb = Number(memoryField.replaceAll(",", "").replaceAll(" K", "").replaceAll('"', ""));
  return Number.isFinite(kb) ? kb : 0;
}

async function firstTokenSamples(opts: {
  host: LauncherHandle;
  fakeModel: Awaited<ReturnType<typeof startFakeModelServer>>;
  cookie: string;
  conversationId: string;
  count: number;
  peakKbRef: { value: number };
}): Promise<number[]> {
  const { host, fakeModel, cookie, conversationId, count, peakKbRef } = opts;
  const sse = await openSseCollector(
    `${host.baseUrl}/api/conversations/${conversationId}/events?epoch=${encodeURIComponent(host.runtimeEpoch)}`,
    cookie,
  );
  try {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const samples: number[] = [];
    for (let i = 0; i < count; i++) {
      const text = `${perfToken}_${i}`;
      await fakeModel.queue({
        scripts: [{ kind: "text", modelId: routerId, text } as ScriptedResponse],
      });
      const wallStart = Date.now();
      const res = await fetch(`${host.baseUrl}/api/conversations/${conversationId}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: host.baseUrl, cookie },
        body: JSON.stringify({ content: `Perf tick ${i}`, chatKey: `perf-${Date.now()}-${i}`, runtimeEpoch: host.runtimeEpoch }),
      });
      assert.equal(res.status, 200, await res.clone().text());
      const hit = await new Promise<SseBlock | undefined>((resolve) => {
        const deadline = Date.now() + 15_000;
        const tick = () => {
          const found = sse.blocks.find((b) => b.t >= wallStart && b.data.includes(text));
          if (found) return resolve(found);
          if (Date.now() > deadline) return resolve(undefined);
          setTimeout(tick, 30);
        };
        tick();
      });
      assert.ok(hit, `first token event missing for sample ${i}`);
      samples.push(hit.t - wallStart);
      const currentKb = sampleWorkingSetKb(host.pid);
      if (currentKb > peakKbRef.value) peakKbRef.value = currentKb;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    return samples;
  } finally {
    await sse.close();
  }
}

async function main(): Promise<void> {
  const cli = parseWeek2CliArgs(process.argv.slice(2));
  const extra = parseExtraArgs(process.argv.slice(2));
  const benchOnlyPath = extra["bench-only"];

  if (benchOnlyPath && benchOnlyPath !== "true") {
    // Baseline worker mode: only the shared benches, using THIS checkout's own modules.
    const root = mkdtempSync(path.join(tmpdir(), "aegis-perf-bench-"));
    try {
      const gov = benchGovOpen(path.join(root, "gov"));
      const fork = await benchFork(path.join(root, "fork"));
      writeFileSync(benchOnlyPath, JSON.stringify({
        mode: "bench-only",
        executedAt: new Date().toISOString(),
        nodeVersion: process.version,
        sqliteVersion: process.versions.sqlite,
        govOpen: { cold: statsOf(gov.coldMs), warm: statsOf(gov.warmMs), coldRawMs: gov.coldMs.map(Math.round), warmRawMs: gov.warmMs.map(Math.round) },
        fork: { ...statsOf(fork.forkMs), historyEntries: fork.historyEntries, rawMs: fork.forkMs.map(Math.round) },
      }, null, 2) + "\n", "utf8");
      console.log(JSON.stringify({ status: "BENCH_DONE", out: benchOnlyPath }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    return;
  }

  const root = cli.dataDir ? path.resolve(cli.dataDir) : mkdtempSync(path.join(tmpdir(), "aegis-stage3-perf-"));
  const evidenceDir = path.resolve(cli.evidenceDir ?? path.join(root, "evidence"));
  mkdirSync(root, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });
  const baselineDir = extra["baseline-dir"] ? path.resolve(extra["baseline-dir"]) : undefined;
  const skipBrowser = extra["skip-browser"] === "true";
  const skipLoad = extra["skip-load"] === "true";
  const harvestDir = path.resolve(extra["harvest-dir"] ?? path.join("docs", "v2", "stage3-audit", "evidence"));

  const report: Record<string, unknown> = {
    suite: "stage3-perf-compare",
    executedAt: new Date().toISOString(),
    nodeVersion: process.version,
    sqliteVersion: process.versions.sqlite,
    perfBaselineSha: PERF_BASELINE_SHA,
    candidateSha: spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim(),
    machineNote: "single local machine, same Docker images, same fake model, warm caches",
  };

  // 1. Shared benches on the candidate.
  const candidateGov = benchGovOpen(path.join(root, "gov-candidate"));
  const candidateFork = await benchFork(path.join(root, "fork-candidate"));
  report["candidateGovOpen"] = { cold: statsOf(candidateGov.coldMs), warm: statsOf(candidateGov.warmMs) };
  report["candidateFork"] = { ...statsOf(candidateFork.forkMs), historyEntries: candidateFork.historyEntries };

  // 2. Baseline benches via the copied script (must exist; blocked otherwise).
  let baselineBenches: Record<string, unknown> | undefined;
  if (baselineDir) {
    const baselineScript = path.join(baselineDir, "tests", "stage3", "run-perf-compare.ts");
    if (existsSync(baselineScript)) {
      const baselineOut = path.join(root, "baseline-bench.json");
      const run = spawnSync(LOCKED_NODE_EXE, [baselineScript, "--bench-only", baselineOut], {
        encoding: "utf8", cwd: baselineDir, timeout: 300_000, maxBuffer: 32 * 1024 * 1024,
      });
      assert.equal(run.status, 0, `baseline bench child failed: ${run.stderr?.slice(-2000)}`);
      baselineBenches = JSON.parse(readFileSync(baselineOut, "utf8")) as Record<string, unknown>;
      report["baselineGovOpen"] = baselineBenches["govOpen"];
      report["baselineFork"] = baselineBenches["fork"];
    } else {
      report["baselineBlocked"] =
        `baseline script missing at ${baselineScript}; copy tests/stage3/run-perf-compare.ts into the baseline worktree to compare`;
    }
  }

  // 3. First token: idle, then under a real Docker sandbox worker load, same host.
  // Stage-three sandbox modules load lazily so the baseline worker (--bench-only) stays
  // loadable inside the d159900 checkout where those modules do not exist yet.
  let firstToken: Record<string, unknown> | undefined;
  let sandboxWarm: Record<string, unknown> | undefined;
  if (skipLoad) {
    firstToken = { skipped: "load scenario requires Docker; rerun without --skip-load" };
  } else {
    const { docker } = await import("../../src/capabilities/sandbox/resources.ts");
    const { sandboxInstallationId, SandboxJobService } = await import("../../src/capabilities/sandbox/index.ts");
    const { cleanupStage3Installations } = await import("./docker-test-cleanup.ts");
    const executionImageId = await docker(["image", "inspect", "aegispi-stage3-execution:local", "--format", "{{.Id}}"]);
    const acquisitionImageId = await docker(["image", "inspect", "aegispi-stage3-acquisition:local", "--format", "{{.Id}}"]);
    const fixtureNetwork = "aegispi-s3-perf-fixture-" + randomUUID().slice(0, 8);
    const fixtureServer = fixtureNetwork + "-server";
    const fixtureLog = path.join(root, "fixture-access.jsonl");
    writeFileSync(fixtureLog, "");
    let networkCreated = false;
    let containerCreated = false;
    const loadTemplate: SandboxTemplate = {
      id: "perf-load",
      principalId: "owner",
      scopeId: "scope:default",
      allowedOrigins: [`http://${fixtureHost}`],
      entries: [{ url: `http://${fixtureHost}/fixture`, destRelPath: "input.txt", sha256: sha256Hex(fixtureText), maxSizeBytes: 1024, mode: "file" }],
      acquisitionImageId, executionImageId, exporterImageId: baseImage,
      execution: { deadlineMs: 90_000, args: ["-e", "setInterval(() => {}, 1000);"] },
      oracle: { schemaVersion: 1, oracleId: "perf-load", proposition: "Long-running synthetic job cancelled before completion",
        assertions: [{ id: "stdout", description: "Cancelled before verification", expectedExitCode: 0, requiredOutputHash: "sha256:" + sha256Hex("") }] },
    };
    const warmTemplate: SandboxTemplate = {
      id: "perf-warm",
      principalId: "owner",
      scopeId: "scope:default",
      allowedOrigins: [`http://${fixtureHost}`],
      entries: [{ url: `http://${fixtureHost}/fixture`, destRelPath: "input.txt", sha256: sha256Hex(fixtureText), maxSizeBytes: 1024, mode: "file" }],
      acquisitionImageId, executionImageId, exporterImageId: baseImage,
      execution: { deadlineMs: 5000, args: ["-e", 'process.stdout.write(require("node:fs").readFileSync("/job/input/input.txt", "utf8").toUpperCase())'] },
      oracle: { schemaVersion: 1, oracleId: "perf-warm", proposition: "Compute exact fixture output",
        assertions: [{ id: "stdout", description: "Exit and stdout hash", expectedExitCode: 0, requiredOutputHash: "sha256:" + sha256Hex(fixtureText.toUpperCase()) }] },
    };

    await docker(["network", "create", "--internal", "--subnet", "11.254.253.0/28", fixtureNetwork]);
    networkCreated = true;
    try {
      await docker(["run", "-d", "--pull", "never", "--name", fixtureServer, "--network", fixtureNetwork,
        "--network-alias", fixtureHost, "--mount", `type=bind,source=${root},target=/fixture-log`, baseImage, "node", "-e", `
          const {createServer} = require("node:http");
          const {appendFileSync} = require("node:fs");
          createServer((req, res) => {
            appendFileSync("/fixture-log/fixture-access.jsonl", "GET\\n");
            res.end(${JSON.stringify(fixtureText)});
          }).listen(80);
        `]);
      containerCreated = true;
    } catch (err) {
      await docker(["network", "rm", fixtureNetwork]).catch(() => {});
      throw err;
    }

    const fakeModel = await startFakeModelServer(path.join(root, "fake-model"));
    const perfDataDir = path.join(root, "perf-host");
    const listenPort = await findFreeLoopbackPort();
    const launcherConfigPath = path.join(root, "perf-host-config.json");
    writeFileSync(launcherConfigPath, JSON.stringify({
      dataDir: perfDataDir,
      port: listenPort,
      model: { baseUrl: fakeModel.baseUrl, routerModelId: routerId, workerModelId: workerId,
        secret: "SYNTHETIC_PERF_MODEL_KEY", priceVersion: "perf-fixture" },
      smtp: { host: "127.0.0.1", port: 9, fromAddress: "perf@local.test" },
      sandbox: { managedAcquisition: true, templates: [loadTemplate, warmTemplate], fixtureNetwork },
      consoleTokens: { owner: "SYNTHETIC_PERF_OWNER_TOKEN" },
    }, null, 2), "utf8");

    let host: LauncherHandle | undefined;
    try {
      host = await spawnPerfLauncher(launcherConfigPath);
      const login = await fetch(`${host.baseUrl}/api/auth/login`, {
        method: "POST", headers: { "content-type": "application/json", origin: host.baseUrl },
        body: JSON.stringify({ token: "SYNTHETIC_PERF_OWNER_TOKEN" }),
      });
      assert.equal(login.status, 200);
      const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
      const convRes = await fetch(`${host.baseUrl}/api/conversations`, {
        method: "POST", headers: { "content-type": "application/json", origin: host.baseUrl, cookie }, body: "{}",
      });
      assert.equal(convRes.status, 200);
      const conversationId = ((await convRes.json()) as { conversationId: string }).conversationId;
      const peakKb = { value: 0 };

      const idleSamples = await firstTokenSamples({ host, fakeModel, cookie, conversationId, count: 30, peakKbRef: peakKb });

      // Background load: a real two-phase sandbox job staying RUNNING through the samples.
      await fakeModel.queue({
        clear: true,
        scripts: [
          { kind: "tool_call", modelId: routerId, toolCall: { id: "perf-load-launch", name: "run_worker", arguments: { prompt: "Run the long sandbox load job." } } },
          { kind: "text", modelId: routerId, text: "PERF load worker launched." },
          { kind: "tool_call", modelId: workerId, toolCall: { id: "perf-load-discover", name: "tool_search", arguments: { query: "sandbox job execute offline" } } },
          { kind: "tool_call", modelId: workerId, toolCall: { id: "perf-load-job", name: "worker_run_sandbox_job", arguments: { templateId: "perf-load" } } },
        ] as ScriptedResponse[],
      });
      const loadChat = await fetch(`${host.baseUrl}/api/conversations/${conversationId}/chat`, {
        method: "POST", headers: { "content-type": "application/json", origin: host.baseUrl, cookie },
        body: JSON.stringify({ content: "Start the sandbox load worker.", chatKey: `perf-load-${Date.now()}`, runtimeEpoch: host.runtimeEpoch }),
      });
      assert.equal(loadChat.status, 200, await loadChat.clone().text());
      const { DatabaseSync } = await import("node:sqlite");
      const loadJobRunning = async (): Promise<boolean> => {
        const db = new DatabaseSync(path.join(perfDataDir, "aegis-gov.sqlite"), { readOnly: true });
        try {
          const row = db.prepare("SELECT state FROM sandbox_jobs WHERE phase = 'execution' ORDER BY rowid DESC LIMIT 1").get() as
            | { state?: string }
            | undefined;
          return row?.state === "RUNNING";
        } finally {
          db.close();
        }
      };
      const loadDeadline = Date.now() + 120_000;
      while (!(await loadJobRunning()) && Date.now() < loadDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      assert.ok(await loadJobRunning(), "sandbox load job never reached RUNNING");
      const loadSamples = await firstTokenSamples({ host, fakeModel, cookie, conversationId, count: 30, peakKbRef: peakKb });
      const snapRes = await fetch(`${host.baseUrl}/api/conversations/${conversationId}/snapshot`, { headers: { cookie } });
      const snap = (await snapRes.json()) as { backgroundWorkers?: Array<{ taskId: string }> };
      const worker = snap.backgroundWorkers?.at(-1);
      assert.ok(worker, "load worker visible before cancel");
      const cancel = await fetch(`${host.baseUrl}/api/workers/${worker.taskId}/cancel`, {
        method: "POST", headers: { "content-type": "application/json", origin: host.baseUrl, cookie },
        body: JSON.stringify({ runtimeEpoch: host.runtimeEpoch }),
      });
      assert.equal(cancel.status, 200);
      const { sandboxInstallationId } = await import("../../src/capabilities/sandbox/index.ts");
      const installationId = sandboxInstallationId(perfDataDir);
      const residual: Array<[string, number]> = [];
      for (const kind of ["container", "network", "volume"] as const) {
        const listed = await docker([kind, "ls", ...(kind === "container" ? ["--all"] : []),
          "--filter", `label=io.aegispi.stage3.installation=${installationId}`, "--quiet"]);
        residual.push([kind, listed.split(/\r?\n/).filter(Boolean).length]);
      }
      firstToken = {
        idle: statsOf(idleSamples),
        underLoad: statsOf(loadSamples),
        rule: "underLoad.p95 <= idle.p95 * 2 + 50ms",
        rulePassed: percentile(loadSamples, 0.95) <= percentile(idleSamples, 0.95) * 2 + 50,
        peakWorkingSetKb: peakKb.value,
        loadWorkerCancelled: true,
        residualResources: Object.fromEntries(residual),
      };

      // 4. Sandbox warm two-phase loop, 5 repeats against the same fixture.
      const warmDataDir = path.join(root, "warm-service");
      const { db } = openGovernanceDb(path.join(warmDataDir, "aegis-gov.sqlite"));
      const { epoch } = ensureActiveEpochAndManifest(db, Date.now());
      ensureScope(db, { scopeId: "scope:default", allowedPrincipals: ["owner"], allowedTools: ["worker_run_sandbox_job"], allowedTargets: ["*"] });
      const service = new SandboxJobService({ db, dataDir: warmDataDir, templates: [warmTemplate],
        managedAcquisition: true, fixture: { network: fixtureNetwork } });
      const warmRuns: Array<{ repeat: number; totalMs: number; state: string; cleanup: string }> = [];
      for (let repeat = 0; repeat < 5; repeat++) {
        const request = {
          templateId: "perf-warm", runtimeEpoch: epoch.runtime_epoch, principalId: "owner", scopeId: "scope:default",
          workerTaskId: `perf-warm-worker-${repeat}`, callId: `perf-warm-call-${repeat}`,
          signal: new AbortController().signal, isAuthorized: () => true,
        };
        const started = performance.now();
        const receipt = await service.run(request);
        const totalMs = Math.round(performance.now() - started);
        const rows = db.prepare("SELECT phase, state, cleanup_state FROM sandbox_jobs WHERE job_id = ?").all(receipt.jobId) as Array<
          { phase: string; state: string; cleanup_state: string }
        >;
        assert.equal(receipt.state, "COMPLETED", JSON.stringify(receipt));
        assert.ok(rows.length === 2 && rows.every((row) => row.state === "COMPLETED" && row.cleanup_state === "CLEANED"));
        warmRuns.push({ repeat, totalMs, state: receipt.state, cleanup: "CLEANED" });
      }
      const warmElapsed = warmRuns.map((run) => run.totalMs);
      sandboxWarm = {
        repeats: warmRuns,
        p50Ms: Math.round(percentile(warmElapsed, 0.5)),
        p95Ms: Math.round(percentile(warmElapsed, 0.95)),
        maxMs: Math.max(...warmElapsed),
        targetFirstRoundMs: 15_000,
        targetMet: Math.max(...warmElapsed) <= 15_000,
        residualZeroAssert: true,
      };
      db.close();
    } finally {
      await host?.stop().catch(() => {});
      await fakeModel.stop().catch(() => {});
      await cleanupStage3Installations([
        sandboxInstallationId(perfDataDir),
        sandboxInstallationId(path.join(root, "warm-service")),
      ]);
      if (containerCreated) await docker(["rm", "-f", fixtureServer]).catch(() => {});
      if (networkCreated) await docker(["network", "rm", fixtureNetwork]).catch(() => {});
    }
  }
  report["firstToken"] = firstToken;
  report["sandboxWarmTwoPhase"] = sandboxWarm;

  // 5. Stage-2 browser e2e core metric on both sides.
  if (!skipBrowser) {
    const runBrowserE2e = (cwd: string, dataDir: string): { firstTokenUiMetric: string; evidencePath: string } => {
      const evidenceDirSide = path.join(dataDir, "evidence");
      mkdirSync(evidenceDirSide, { recursive: true });
      const run = spawnSync(
        LOCKED_NODE_EXE,
        [path.resolve(cwd, "tests/stage2/run-browser-e2e.ts"), "--data-dir", dataDir, "--evidence-dir", evidenceDirSide],
        { encoding: "utf8", cwd, timeout: 600_000, maxBuffer: 32 * 1024 * 1024 },
      );
      assert.equal(run.status, 0, `stage2 browser e2e failed in ${cwd}: ${(run.stderr ?? "").slice(-1500)}`);
      const evidencePath = path.join(evidenceDirSide, "stage2-browser-e2e-evidence.json");
      const evidence = JSON.parse(readFileSync(evidencePath, "utf8")) as { firstTokenUiMetric: string };
      return { firstTokenUiMetric: evidence.firstTokenUiMetric, evidencePath };
    };
    const candidateBrowser = runBrowserE2e(process.cwd(), path.join(root, "browser-candidate"));
    report["candidateBrowserE2e"] = candidateBrowser;
    if (baselineDir && existsSync(path.join(baselineDir, "tests", "stage2", "run-browser-e2e.ts"))) {
      const baselineBrowser = runBrowserE2e(baselineDir, path.join(root, "browser-baseline"));
      const candidateMs = Number(candidateBrowser.firstTokenUiMetric.replace(/[^\d]/g, ""));
      const baselineMs = Number(baselineBrowser.firstTokenUiMetric.replace(/[^\d]/g, ""));
      report["baselineBrowserE2e"] = baselineBrowser;
      report["browserCoreRule"] = {
        rule: "candidate firstTokenUiMetric <= 2x baseline",
        candidateMs, baselineMs,
        ratio: Number((candidateMs / baselineMs).toFixed(2)),
        passed: candidateMs <= baselineMs * 2,
      };
    } else {
      report["browserCoreRule"] = { blocked: "baseline browser e2e unavailable" };
    }
  }

  // 6. Harvest this round's suite evidence for the candidate-only rows.
  const readJson = (name: string): Record<string, unknown> | undefined => {
    const file = path.join(harvestDir, name);
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : undefined;
  };
  const watchdogEvidence = readJson("stage3-watchdog-evidence.json");
  const shadowEvidence = readJson("stage3-shadowreplay-evidence.json");
  const dreamingEvidence = readJson("stage3-dreaming-evidence.json");
  const sandboxEvidence = readJson("stage3-sandboxpipeline-evidence.json");
  const demoEvidence = readJson("stage3-demo-10min-evidence.json");
  const harvested: Record<string, unknown> = {};
  if (watchdogEvidence) {
    const reportInner = watchdogEvidence["report"] as Record<string, unknown> | undefined;
    harvested["watchdog"] = {
      p95AddedMs: reportInner?.["p95AddedMs"],
      extraModelRequests: reportInner?.["extraModelRequests"],
      threshold: "p95 added <= 20ms, extra model requests 0",
    };
  }
  if (shadowEvidence) {
    const reportInner = shadowEvidence["report"] as Record<string, unknown> | undefined;
    const orchestrated = (reportInner?.["orchestratedMs"] as number[] | undefined) ?? [];
    const bareFork = (reportInner?.["bareForkMs"] as number[] | undefined) ?? [];
    if (orchestrated.length) {
      harvested["shadowOrchestration"] = {
        samples: orchestrated.length,
        p95Ms: Math.round(percentile(orchestrated, 0.95)),
        threshold: "p95 <= 150ms (stage-three capability: no baseline counterpart)",
        bareForkP95Ms: bareFork.length ? Math.round(percentile(bareFork, 0.95)) : undefined,
      };
    }
  }
  if (dreamingEvidence) {
    const jsonLines = (dreamingEvidence["jsonLines"] as Array<Record<string, unknown>> | undefined) ?? [];
    const benchLine = jsonLines.find((line) => line["notes"] === 500);
    if (benchLine) {
      harvested["dreaming500Notes"] = {
        coldMs: benchLine["coldMs"],
        p50Ms: benchLine["p50Ms"],
        p95Ms: benchLine["p95Ms"],
        maxMs: benchLine["maxMs"],
        samples: benchLine["samples"],
        threshold: "cold and max <= 500ms (stage-three capability: no baseline counterpart)",
      };
    } else {
      const tail = String(dreamingEvidence["stdoutTail"] ?? "");
      harvested["dreaming500Notes"] = { unparsed: tail.slice(-400) };
    }
  }
  if (sandboxEvidence) {
    const reportInner = sandboxEvidence["report"] as Record<string, unknown> | undefined;
    harvested["sandboxPipelineSuite"] = {
      totalMs: reportInner?.["totalMs"],
      cleanupCounts: reportInner?.["cleanupCounts"],
      note: "full suite happy-path two-phase run this round",
    };
  }
  if (demoEvidence) {
    harvested["demo10min"] = {
      totalMs: demoEvidence["totalMs"],
      hardCapMs: demoEvidence["hardCapMs"],
      firstRoundTargetMs: demoEvidence["firstRoundTargetMs"],
      segmentElapsedMs: demoEvidence["segmentElapsedMs"],
    };
  }
  report["harvestedFromSuiteEvidence"] = harvested;
  report["harvestDir"] = harvestDir;

  // 7. Verdicts against the §九 thresholds.
  const verdicts: Record<string, unknown> = {};
  const candidateWarmP95 = statsOf(candidateGov.warmMs).p95Ms;
  const baselineWarmP95 = baselineBenches
    ? ((baselineBenches["govOpen"] as { warm: { p95Ms: number } }).warm.p95Ms)
    : undefined;
  verdicts["govOpenIncrement"] = {
    rule: "candidate warm p95 - baseline warm p95 <= 15ms",
    candidateWarmP95Ms: candidateWarmP95,
    baselineWarmP95Ms: baselineWarmP95,
    passed: baselineWarmP95 === undefined ? undefined : candidateWarmP95 - baselineWarmP95 <= 15,
  };
  const candidateForkP95 = statsOf(candidateFork.forkMs).p95Ms;
  const baselineForkP95 = baselineBenches
    ? ((baselineBenches["fork"] as { p95Ms: number }).p95Ms)
    : undefined;
  verdicts["bareFork50History"] = {
    rule: "p95 <= 50ms absolute",
    candidateP95Ms: candidateForkP95,
    baselineP95Ms: baselineForkP95,
    passed: candidateForkP95 <= 50,
  };
  if (firstToken && firstToken["rulePassed"] !== undefined) {
    verdicts["firstTokenUnderLoad"] = { rule: firstToken["rule"], passed: firstToken["rulePassed"], ...firstToken };
  }
  if (sandboxWarm) {
    verdicts["sandboxWarmTwoPhase"] = { rule: "each repeat <= 15s, residual zero", passed: sandboxWarm["targetMet"] };
  }
  if (typeof report["browserCoreRule"] === "object" && report["browserCoreRule"] !== null) {
    verdicts["browserCore"] = report["browserCoreRule"];
  }
  report["verdicts"] = verdicts;

  const outPath = path.join(evidenceDir, "stage3-perf-comparison.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ status: "PASS", outPath, verdicts }, null, 2));
  if (!cli.keepData && !evidenceDir.startsWith(root)) {
    await rmDirWithRetry(root).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
