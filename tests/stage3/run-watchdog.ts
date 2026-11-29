import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { WATCHDOG_STEER } from "../../src/runtime/watchdog.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import type { ScriptedResponse } from "../fakes/fake-model-server.ts";

const router = "watchdog-router";
const worker = "watchdog-worker";
const provider = "fake-local";
type Phase = "before_steer" | "after_steer";
type Fixture = { dataDir: string; baseUrl: string; checkpoint?: Phase };
function config(fixture: Fixture): AegisHostConfig {
  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider, allowedBaseUrls: [fixture.baseUrl],
    allowedModelIds: [router, worker], priceVersion: "fixture" }, "SYNTHETIC_WATCHDOG_KEY");
  return {
    dataDir: fixture.dataDir, vault, egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: (["router", "worker"] as const).map((slotName) => ({
      slotName, provider, modelId: slotName === "router" ? router : worker, baseUrl: fixture.baseUrl,
      contextWindow: 8192, maxTokens: 1024, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
    })),
    watchdogFixture: { checkpoint(phase) {
      if (phase !== fixture.checkpoint) return;
      writeFileSync(path.join(fixture.dataDir, phase), "reached");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);
    } },
  };
}

const tool = (name: string, args: object, index: number, modelId = worker): ScriptedResponse =>
  ({ kind: "tool_call", modelId, toolCall: { id: `fixture-${index}`, name, arguments: args as Record<string, unknown> } });
const text = (modelId = router): ScriptedResponse => ({ kind: "text", modelId, text: "Synthetic answer." });
const reads = (count: number, modelId = worker, query = (_index: number) => "fixture"): ScriptedResponse[] =>
  Array.from({ length: count }, (_, index) => tool("memory_recall", { query: query(index) }, index, modelId));

async function submit(host: AegisHostRuntime, content: string) {
  const conversation = await host.createManagedConversation({ principalId: "owner" });
  await conversation.submit({ type: "input", content }, context);
  return conversation;
}

async function awaitReceipt(host: AegisHostRuntime) {
  for (let i = 0; i < 400; i++) {
    const row = host.govDb.prepare("SELECT status, receipt_json FROM background_worker_bindings ORDER BY CAST(task_id AS INTEGER) DESC").get();
    if (row && ["COMPLETED", "FAILED", "CANCELLED"].includes(String(row.status))) return row;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Worker receipt missing");
}

function count(host: AegisHostRuntime, eventType: string): number {
  return Number(host.govDb.prepare("SELECT count(*) AS n FROM audit_events WHERE event_type = ?").get(eventType)?.n);
}

if (process.argv[2] === "--crash-fixture") {
  const fixture = JSON.parse(readFileSync(process.argv[3]!, "utf8")) as Fixture;
  const child = await AegisHostRuntime.start(config(fixture));
  await submit(child, "Launch fixture.");
  await new Promise((resolve) => setTimeout(resolve, 65_000));
  throw new Error("Expected force kill.");
}

const root = mkdtempSync(path.join(tmpdir(), "aegis-watchdog-"));
const model = await startFakeModelServer(path.join(root, "model"));
const launch = tool("run_worker", { prompt: "Process the bounded fixture." }, 0, router);
const loopRounds = reads(8);
loopRounds[5]!.text = "Synthetic unfinished tool response.";
const loopScripts = [launch, text(), ...loopRounds];

try {
  const suite = [];
  for (const phase of ["loop", "before_steer", "after_steer"] as const) {
    const fixture = { dataDir: path.join(root, phase), baseUrl: model.baseUrl };
    await model.queue({ clear: true, scripts: loopScripts, watchMarkers: [WATCHDOG_STEER] });
    const before = (await model.stats()).totalPhysicalRequests;
    if (phase !== "loop") {
      const fixtureFile = path.join(root, phase + ".json");
      writeFileSync(fixtureFile, JSON.stringify({ ...fixture, checkpoint: phase }));
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--crash-fixture", fixtureFile],
        { windowsHide: true, stdio: ["ignore", "inherit", "inherit"] });
      const exited = once(child, "exit");
      try {
        for (let i = 0; i < 400 && !existsSync(path.join(fixture.dataDir, phase)); i++) {
          assert.equal(child.exitCode, null);
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.ok(existsSync(path.join(fixture.dataDir, phase)));
        const killed = spawnSync("powershell", ["-NoProfile", "-Command",
          `Stop-Process -Id ${child.pid} -Force -ErrorAction Stop`], { encoding: "utf8" });
        assert.equal(killed.status, 0, killed.stderr);
        await exited;
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      }
    }
    const host = await AegisHostRuntime.start(config(fixture));
    try {
      if (phase === "loop") await submit(host, "Launch fixture.");
      const receipt = await awaitReceipt(host);
      assert.equal(receipt.status, "FAILED");
      assert.equal(JSON.parse(String(receipt.receipt_json)).reported, false);
      assert.equal(count(host, "watchdog_terminated"), 1);
      const requests = (await model.stats()).records.slice(before);
      assert.equal(requests.length, 8);
      assert.equal(requests[5]?.lastUserPreview, WATCHDOG_STEER);
      const childId = Number(host.govDb.prepare("SELECT child_conversation_id FROM background_worker_bindings").get()?.child_conversation_id);
      const child = await host.harness.conversation(childId as ConversationId, context);
      assert.ok(child);
      const entries = await child.entries({}, 64, undefined, context);
      assert.equal(entries.items.flatMap((entry) => entry.model ?? []).filter((message) =>
        message.role === "user" && JSON.stringify(message.content).includes(WATCHDOG_STEER)).length, 1);
      suite.push({ phase, physicalRequests: requests.length, workerRequests: 6, steerEntries: 1, terminated: 1 });
    } finally { await host.close(); }
  }

  const observe = await AegisHostRuntime.start(config({ dataDir: path.join(root, "observe"), baseUrl: model.baseUrl }));
  try {
    const before = (await model.stats()).totalPhysicalRequests;
    await model.queue({ clear: true, scripts: [...reads(6, router), text()] });
    const front = await submit(observe, "Foreground fixture.");
    await front.waitForIdle(context);
    assert.equal((await model.stats()).totalPhysicalRequests - before, 7);
    assert.equal(count(observe, "watchdog_observed"), 1);
    assert.equal(count(observe, "watchdog_terminated"), 0);
    await model.queue({ clear: true, scripts: [launch, text(), ...reads(6, worker, (index) => `page${index}`), text(worker), text()] });
    await submit(observe, "Launch progressing fixture.");
    assert.equal((await awaitReceipt(observe)).status, "COMPLETED");
    assert.equal(count(observe, "watchdog_terminated"), 0);
  } finally { await observe.close(); }

  const parked = await AegisHostRuntime.start(config({ dataDir: path.join(root, "park"), baseUrl: model.baseUrl }));
  try {
    const deadline = Date.now() + 1700;
    const park = tool("ask_user_decision", { question: "Synthetic choice?", deadlineMs: deadline }, 22);
    const mixed = { ...park, toolCalls: [park.toolCall!, reads(1)[0]!.toolCall!] };
    const scripts = [launch, text(), tool("not_offered", {}, 20), ...reads(2), mixed, ...reads(2), text(worker), text()];
    await model.queue({ clear: true, scripts });
    await submit(parked, "Parked fixture.");
    let binding;
    for (let i = 0; i < 350; i++) {
      binding = parked.govDb.prepare(`
        SELECT w.child_conversation_id FROM background_worker_bindings w JOIN business_decisions b
          ON b.conversation_id = w.child_conversation_id AND b.runtime_epoch = w.runtime_epoch WHERE b.state = 'PENDING'
      `).get();
      if (binding) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(binding, "The fixture must really reach a pending human decision");
    const child = await parked.harness.conversation(Number(binding.child_conversation_id) as ConversationId, context);
    assert.ok(child);
    await child.submit({ type: "input", content: "Synthetic human correction.", whenBusy: "steer", whenIdle: "reject" }, context);
    assert.equal((await awaitReceipt(parked)).status, "COMPLETED");
    assert.equal(count(parked, "watchdog_terminated"), 0);
    const entries = await child.entries({}, 64, undefined, context);
    assert.ok(entries.items.some((entry) => JSON.stringify(entry.model)?.includes("Synthetic human correction.")));
    assert.ok(!entries.items.some((entry) => JSON.stringify(entry.model)?.includes(WATCHDOG_STEER)));

    const beforeCancel = (await model.stats()).totalPhysicalRequests;
    await model.queue({ clear: true, scripts: [launch, text(), ...reads(2),
      tool("ask_user_decision", { question: "Cancel this synthetic wait?" }, 22), ...reads(3)] });
    await submit(parked, "Cancellation fixture.");
    let taskId;
    for (let i = 0; i < 350; i++) {
      taskId = parked.govDb.prepare(`
        SELECT w.task_id FROM background_worker_bindings w JOIN business_decisions b
          ON b.conversation_id = w.child_conversation_id AND b.runtime_epoch = w.runtime_epoch WHERE b.state = 'PENDING'
      `).get()?.task_id;
      if (taskId) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(typeof taskId, "string");
    assert.equal(await parked.cancelBackgroundWorker(String(taskId), parked.runtimeEpoch, "owner"), true);
    assert.equal((await awaitReceipt(parked)).status, "CANCELLED");
    assert.equal((await model.stats()).totalPhysicalRequests - beforeCancel, 5);
    assert.equal(count(parked, "watchdog_terminated"), 0);
  } finally { await parked.close(); }

  const times: number[][] = [[], []];
  const hosts = await Promise.all([true, false].map((disabled) => AegisHostRuntime.start({
    ...config({ dataDir: path.join(root, `perf-${disabled}`), baseUrl: model.baseUrl }), watchdogFixture: { disabled },
  })));
  try {
    for (let sample = 0; sample <= 30; sample++) {
      for (const index of sample % 2 ? [1, 0] : [0, 1]) {
        const before = (await model.stats()).totalPhysicalRequests;
        await model.queue({ clear: true, scripts: [...reads(1, router), text()] });
        const started = performance.now();
        const conversation = await submit(hosts[index]!, "Performance fixture.");
        await conversation.waitForIdle(context);
        const elapsed = performance.now() - started;
        assert.equal((await model.stats()).totalPhysicalRequests - before, 2);
        if (sample) times[index]!.push(elapsed);
      }
    }
    const percentile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]!;
    const p95AddedMs = percentile(times[1]!.map((value, index) => value - times[0]![index]!), 0.95);
    assert.ok(p95AddedMs <= 20, JSON.stringify({ p95AddedMs, times }));
    console.log(JSON.stringify({ suite, samples: 30, extraModelRequests: 0, p95AddedMs,
      baseline: { p50: percentile(times[0]!, .5), p95: percentile(times[0]!, .95) },
      watchdog: { p50: percentile(times[1]!, .5), p95: percentile(times[1]!, .95) } }));
  } finally { await Promise.all(hosts.map((host) => host.close())); }
} finally {
  await model.stop();
  rmSync(root, { recursive: true, force: true });
}
