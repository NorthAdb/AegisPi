#!/usr/bin/env node
import type { TestHost } from "../support/test-host.ts";
// Current build only. Compare idle and loaded requests on the same host.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { SandboxTemplate } from "../../src/capabilities/sandbox/index.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { ensureScope } from "../../src/governance/approvals.ts";
import { ensureActiveEpochAndManifest } from "../../src/governance/recovery.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import type { ScriptedResponse } from "../fakes/fake-model-server.ts";


const baseImage = "sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee";
const routerId = "fake-router-1";
const workerId = "fake-worker-1";
const perfToken = "SYNTHETIC_PERF_FIRST_TOKEN";
const fixtureHost = "perf-fixture.aegis.example.com";
const fixtureText = "synthetic perf acquisition bytes";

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

// ---------- Current SQLite and fork samples ----------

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
          blocks.push({ t: performance.now(), event, data });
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
  host: TestHost;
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
    const batch = randomUUID();
    for (let i = 0; i < count; i++) {
      const text = `${perfToken}_${batch}_${i}`;
      await fakeModel.queue({
        scripts: [{ kind: "text", modelId: routerId, text } as ScriptedResponse],
      });
      const sampleStart = performance.now();
      const res = await fetch(`${host.baseUrl}/api/conversations/${conversationId}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: host.baseUrl, cookie },
        body: JSON.stringify({ content: `Perf tick ${i}`, chatKey: `perf-${Date.now()}-${i}`, runtimeEpoch: host.runtimeEpoch }),
      });
      assert.equal(res.status, 200, await res.clone().text());
      const hit = await new Promise<SseBlock | undefined>((resolve) => {
        const deadline = performance.now() + 15_000;
        const tick = () => {
          const found = sse.blocks.find((b) => b.t >= sampleStart && b.data.includes(text));
          if (found) return resolve(found);
          if (performance.now() > deadline) return resolve(undefined);
          setTimeout(tick, 30);
        };
        tick();
      });
      assert.ok(hit, `first token event missing for sample ${i}`);
      samples.push(hit.t - sampleStart);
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
  const { findFreeLoopbackPort, parseTestArgs, rmDirWithRetry } = await import("../support/cli-helpers.ts");
  const cli = parseTestArgs(process.argv.slice(2));
  const { performanceVerdict, performanceExitCode, warmLimitMs, warmTargetMet } = await import("./verdict.ts");
  const root = cli.dataDir ? path.resolve(cli.dataDir) : mkdtempSync(path.join(tmpdir(), "aegis-test-perf-"));
  const evidenceDir = path.resolve(cli.evidenceDir ?? path.join(root, "evidence"));
  mkdirSync(root, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });
  const report: Record<string, unknown> = {
    suite: "performance-comparison",
    executedAt: new Date().toISOString(),
    nodeVersion: process.version,
    sqliteVersion: process.versions.sqlite,
    candidateSha: spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim(),
    machineNote: "single local machine, same Docker images, same fake model, warm caches",
  };

  // 1. Shared benches on the candidate.
  const candidateGov = benchGovOpen(path.join(root, "gov-candidate"));
  const candidateFork = await benchFork(path.join(root, "fork-candidate"));
  report["candidateGovOpen"] = { cold: statsOf(candidateGov.coldMs), warm: statsOf(candidateGov.warmMs) };
  report["candidateFork"] = { ...statsOf(candidateFork.forkMs), historyEntries: candidateFork.historyEntries };

  let firstToken: Record<string, unknown> | undefined;
  let sandboxWarm: Record<string, unknown> | undefined;
  {
    const { docker } = await import("../../src/capabilities/sandbox/resources.ts");
    const { sandboxInstallationId, SandboxJobService } = await import("../../src/capabilities/sandbox/index.ts");
    const { cleanupStage3Installations, fixtureLabel } = await import("../sandbox/cleanup.ts");
    const executionImageId = await docker(["image", "inspect", "aegispi-test-offline:local", "--format", "{{.Id}}"]);
    const acquisitionImageId = await docker(["image", "inspect", "aegispi-test-fetch:local", "--format", "{{.Id}}"]);
    const fixtureNetwork = "aegispi-test-perf-http-" + randomUUID().slice(0, 8);
    const fixtureServer = fixtureNetwork + "-server";
    const fixtureLog = path.join(root, "fixture-access.jsonl");
    writeFileSync(fixtureLog, "");
    const owner = fixtureLabel();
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

    let host: TestHost | undefined;
    try {
      await docker(["network", "create", "--label", owner, "--internal", "--subnet", "11.254.253.0/28", fixtureNetwork]);
      await docker(["run", "-d", "--label", owner, "--pull", "never", "--name", fixtureServer, "--network", fixtureNetwork,
        "--network-alias", fixtureHost, "--mount", `type=bind,source=${root},target=/fixture-log`, baseImage, "node", "-e", `
          const {createServer} = require("node:http");
          const {appendFileSync} = require("node:fs");
          createServer((req, res) => {
            appendFileSync("/fixture-log/fixture-access.jsonl", "GET\\n");
            res.end(${JSON.stringify(fixtureText)});
          }).listen(80);
        `]);
      host = await (await import("../support/test-host.ts")).startTestHost(launcherConfigPath);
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
      const loadJob = () => {
        const db = new DatabaseSync(path.join(perfDataDir, "aegis-gov.sqlite"), { readOnly: true });
        try {
          return db.prepare(`
            SELECT worker_task_id, state, cleanup_state, docker_ids_json FROM sandbox_jobs
            WHERE phase = 'execution' ORDER BY rowid DESC LIMIT 1
          `).get() as { worker_task_id: string; state: string; cleanup_state: string; docker_ids_json: string | null } | undefined;
        } finally { db.close(); }
      };
      const executing = async () => {
        const row = loadJob();
        if (row?.state !== "RUNNING" || !row.docker_ids_json) return false;
        const id = JSON.parse(row.docker_ids_json).worker;
        return !!id && await docker(["container", "inspect", id, "--format", "{{.State.Running}}"]) === "true";
      };
      const loadDeadline = performance.now() + 120_000;
      while (!(await executing())) {
        assert.ok(performance.now() < loadDeadline, "sandbox execution container did not start");
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      const loadSamples = await firstTokenSamples({ host, fakeModel, cookie, conversationId, count: 30, peakKbRef: peakKb });
      assert.ok(await executing(), "load job ended before all 30 samples were collected");
      const snapRes = await fetch(`${host.baseUrl}/api/conversations/${conversationId}/snapshot`, { headers: { cookie } });
      const snap = (await snapRes.json()) as { backgroundWorkers?: Array<{ taskId: string }> };
      const taskId = loadJob()?.worker_task_id;
      const worker = snap.backgroundWorkers?.find(row => row.taskId === taskId);
      assert.ok(worker, "load worker visible before cancel");
      const cancel = await fetch(`${host.baseUrl}/api/workers/${worker.taskId}/cancel`, {
        method: "POST", headers: { "content-type": "application/json", origin: host.baseUrl, cookie },
        body: JSON.stringify({ runtimeEpoch: host.runtimeEpoch }),
      });
      assert.equal(cancel.status, 200);
      // HTTP 200 acknowledges cancellation, not asynchronous Docker teardown.
      // Use the same terminal-state barrier as run-bg-worker before counting resources.
      const cleanupStarted = performance.now();
      for (;;) {
        const row = loadJob();
        assert.equal(row?.worker_task_id, worker.taskId);
        if (row?.state === "CANCELLED" && row.cleanup_state === "CLEANED") break;
        assert.ok(performance.now() - cleanupStarted < 120_000,
          "sandbox cancellation did not finish: " + row?.state + "/" + row?.cleanup_state);
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      const cleanupMs = Math.round(performance.now() - cleanupStarted);
      const installationId = sandboxInstallationId(perfDataDir);
      const resourceCounts = async (installation: string) => {
        const counts: Record<string, number> = {};
        for (const kind of ["container", "network", "volume"] as const) {
          const listed = await docker([kind, "ls", ...(kind === "container" ? ["--all"] : []),
            "--filter", "label=io.aegispi.stage3.installation=" + installation, "--quiet"]);
          counts[kind] = listed.split(/\r?\n/).filter(Boolean).length;
        }
        return counts;
      };
      const residual = await resourceCounts(installationId);
      firstToken = {
        idle: statsOf(idleSamples),
        underLoad: statsOf(loadSamples),
        rule: "underLoad.p95 <= idle.p95 * 2 + 50ms, residual zero",
        rulePassed: Object.values(residual).every(count => count === 0) && percentile(loadSamples, 0.95) <= percentile(idleSamples, 0.95) * 2 + 50,
        peakWorkingSetKb: peakKb.value,
        loadWorkerCancelled: true, cleanupMs,
        residualResources: residual,
      };

      // 4. Sandbox warm two-phase loop, 5 repeats against the same fixture.
      const warmDataDir = path.join(root, "warm-service");
      const { db } = openGovernanceDb(path.join(warmDataDir, "aegis-gov.sqlite"));
      const { epoch } = ensureActiveEpochAndManifest(db, Date.now());
      ensureScope(db, { scopeId: "scope:default", allowedPrincipals: ["owner"], allowedTools: ["worker_run_sandbox_job"], allowedTargets: ["*"] });
      const service = new SandboxJobService({ db, dataDir: warmDataDir, templates: [warmTemplate],
        managedAcquisition: true, fixture: { network: fixtureNetwork } });
      try {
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
        const resources = await resourceCounts(sandboxInstallationId(warmDataDir));
        const clean = Object.values(resources).every(count => count === 0);
        sandboxWarm = {
          repeats: warmRuns,
          p50Ms: Math.round(percentile(warmElapsed, 0.5)),
          p95Ms: Math.round(percentile(warmElapsed, 0.95)),
          maxMs: Math.max(...warmElapsed),
          targetPerRunMs: warmLimitMs,
          targetMet: warmTargetMet(warmElapsed),
          residualResources: resources, residualZeroAssert: clean,
        };
      } finally { db.close(); }
    } finally {
      const stopped = await Promise.allSettled([host?.stop(), fakeModel.stop()]);
      await cleanupStage3Installations([
        sandboxInstallationId(perfDataDir),
        sandboxInstallationId(path.join(root, "warm-service")),
      ], owner);
      for (const result of stopped) if (result.status === "rejected") throw result.reason;
    }
  }
  report["firstToken"] = firstToken;
  report["sandboxWarmTwoPhase"] = sandboxWarm;

  const verdicts: Record<string, Record<string, unknown> & { passed?: boolean }> = {};
  const candidateForkP95 = statsOf(candidateFork.forkMs).p95Ms;
  verdicts["bareFork50History"] = {
    rule: "p95 <= 50ms absolute",
    candidateP95Ms: candidateForkP95,
    passed: candidateForkP95 <= 50,
  };
  if (firstToken && firstToken["rulePassed"] !== undefined) {
    verdicts["firstTokenUnderLoad"] = { rule: firstToken["rule"], passed: firstToken["rulePassed"] === true, ...firstToken };
  }
  if (sandboxWarm) {
    verdicts["sandboxWarmTwoPhase"] = {
      rule: "all five runs completed and cleaned, residual zero",
      passed: sandboxWarm["residualZeroAssert"] === true,
      target: `each repeat <= ${warmLimitMs / 1000}s (ADR-0017)`, targetMet: sandboxWarm["targetMet"] === true,
    };
  }
  const result = performanceVerdict(verdicts);
  Object.assign(report, result, { verdicts });

  const outPath = path.join(evidenceDir, "performance-comparison.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  if (!cli.dataDir && !cli.keepData && !evidenceDir.startsWith(root)) await rmDirWithRetry(root);
  console.log(JSON.stringify({ ...result, outPath, verdicts }, null, 2));
  process.exitCode = performanceExitCode(result.status);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
