import { killProcessForce } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { grantModelDisclosure, grantSourceRead } from "../../src/governance/policy.ts";
import { upsertMemoryNote } from "../../src/capabilities/memory/store.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { stableWatchdogOutput, WatchdogDoc, WATCHDOG_STEER, updateWatchdogReads } from "../../src/runtime/watchdog.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import type { ScriptedResponse } from "../fakes/fake-model-server.ts";

const router = "watchdog-router";
const worker = "watchdog-worker";
const summary = "watchdog-summary";
const provider = "fake-local";
const fixtureWaitMs = 45_000;
type Phase = "before_steer" | "after_steer";
type Fixture = { dataDir: string; baseUrl: string; checkpoint?: Phase; classifier?: boolean };
function config(fixture: Fixture): AegisHostConfig {
  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider, allowedBaseUrls: [fixture.baseUrl],
    allowedModelIds: [router, worker, summary], priceVersion: "fixture" }, "SYNTHETIC_WATCHDOG_KEY");
  return {
    dataDir: fixture.dataDir, vault, egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: (["router", "worker", "summary"] as const).map((slotName) => ({
      slotName, pool: slotName === "summary" ? "summary" : "prod", provider,
      modelId: { router, worker, summary }[slotName], baseUrl: fixture.baseUrl,
      contextWindow: 8192, maxTokens: 1024, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
    })),
    watchdogClassifier: fixture.classifier,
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

async function awaitReceipt(host: AegisHostRuntime, after = 0) {
  const deadline = performance.now() + fixtureWaitMs;
  while (performance.now() < deadline) {
    const row = host.govDb.prepare(`SELECT status, receipt_json, CAST(task_id AS INTEGER) AS id
      FROM background_worker_bindings WHERE CAST(task_id AS INTEGER) > ? ORDER BY CAST(task_id AS INTEGER) DESC`).get(after);
    if (row && ["COMPLETED", "FAILED", "CANCELLED"].includes(String(row.status))) return row;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Worker receipt missing");
}

function count(host: AegisHostRuntime, eventType: string): number {
  return Number(host.govDb.prepare("SELECT count(*) AS n FROM audit_events WHERE event_type = ?").get(eventType)?.n);
}

function allowReads(host: AegisHostRuntime) {
  grantSourceRead(host.govDb, {
    principalId: "owner", scopeId: "scope:default", sourceType: "memory",
    resourceId: "memory:*", operations: ["read"], now: Date.now(),
  });
}

if (process.argv[2] === "--crash-fixture") {
  const fixture = JSON.parse(readFileSync(process.argv[3]!, "utf8")) as Fixture;
  const child = await AegisHostRuntime.start(config(fixture));
  writeFileSync(path.join(fixture.dataDir, "fixture-ready"), "ready", { flag: "wx" });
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
  const prior = Array.from({ length: 64 }, (_, i) => String(i));
  const updated = updateWatchdogReads(prior, ["0", "64"]);
  assert.equal(updated.seenReads.length, 64);
  assert.equal(updated.seenReads.includes("0"), true);
  assert.equal(updated.seenReads.includes("1"), false);
  assert.equal(updateWatchdogReads(updated.seenReads, ["64"]).explored, false);
  assert.deepEqual(stableWatchdogOutput('{"id":"kept","timestamp":1,"requestId":"first"}'),
    stableWatchdogOutput('{"id":"kept","timestamp":2,"requestId":"second"}'));
  assert.notDeepEqual(stableWatchdogOutput('{"id":"first"}'), stableWatchdogOutput('{"id":"second"}'));
  const suite: Array<{ phase: string; physicalRequests: number; workerRequests: number; steerEntries: number;
    terminated: number; extraModelRequests: number; extraModelCostMu: number }> = [];
  const loopEvidenceOnly = process.argv[2] === "--loop-evidence";
  for (const phase of loopEvidenceOnly ? ["loop"] as const : ["loop", "before_steer", "after_steer"] as const) {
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
        const ready = path.join(fixture.dataDir, "fixture-ready");
        for (let i = 0; i < 2400 && !existsSync(ready); i++) {
          assert.equal(child.exitCode, null, "Watchdog fixture exited before startup");
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.ok(existsSync(ready), "Watchdog fixture startup timed out");
        // Allow the scripted tool rounds to reach the barrier on slower hosts.
        // The latency budget sampled below remains independent of this fixture wait.
        const barrier = path.join(fixture.dataDir, phase);
        const deadline = performance.now() + fixtureWaitMs;
        while (!existsSync(barrier) && performance.now() < deadline) {
          assert.equal(child.exitCode, null, "Watchdog fixture exited before " + phase);
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.ok(existsSync(barrier), "Watchdog fixture never reached " + phase);
        const killed = killProcessForce(child.pid!);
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
      const extraModelRequests = requests.filter((request) => request.model === summary).length;
      const extraModelCostMu = Number(host.govDb.prepare(`SELECT coalesce(sum(
        CASE WHEN state = 'CHARGED_BOUND' THEN upper_mu ELSE actual_mu END), 0) AS cost
        FROM budget_reservations WHERE purpose IN ('summary','classify')`).get()?.cost);
      assert.equal(extraModelRequests, 0);
      assert.equal(extraModelCostMu, 0);
      suite.push({ phase, physicalRequests: requests.length, workerRequests: 6, steerEntries: 1, terminated: 1,
        extraModelRequests, extraModelCostMu });
    } finally { await host.close(); }
  }

  if (loopEvidenceOnly) console.log(JSON.stringify({ suite }));
  else await runRemainingScenarios();

  async function runRemainingScenarios() {

  const observeConfig = config({ dataDir: path.join(root, "observe"), baseUrl: model.baseUrl });
  const previous = await AegisHostRuntime.start(observeConfig);
  let legacyId: ConversationId;
  try {
    const legacy = await previous.createManagedConversation({ principalId: "owner" });
    legacyId = legacy.id;
    await legacy.commit(async (tx) => {
      Object.assign(await tx.doc(WatchdogDoc, legacy.id), { first: 17, round: 2, inputs: [17],
        fingerprint: "legacy", progress: 0, consecutive: 2, steered: false });
    }, context);
  } finally { await previous.close(); }
  const observe = await AegisHostRuntime.start(observeConfig);
  try {
    const before = (await model.stats()).totalPhysicalRequests;
    await model.queue({ clear: true, scripts: [...reads(6, router), text()] });
    const front = await observe.harness.conversation(legacyId, context);
    assert.ok(front);
    assert.equal((await observe.harness.snapshot(WatchdogDoc, legacyId, context))?.window, undefined);
    await front.submit({ type: "input", content: "Foreground fixture." }, context);
    await front.waitForIdle(context);
    assert.equal((await model.stats()).totalPhysicalRequests - before, 7);
    assert.equal(count(observe, "watchdog_observed"), 1);
    assert.equal(count(observe, "watchdog_terminated"), 0);
    allowReads(observe);
    await model.queue({ clear: true, scripts: [launch, text(), ...reads(6, worker, (index) => `page${index}`), text(worker), text()] });
    await submit(observe, "Launch progressing fixture.");
    const progressing = await awaitReceipt(observe);
    assert.equal(progressing.status, "COMPLETED", JSON.stringify({
      progressing, events: observe.govDb.prepare("SELECT event_type FROM audit_events WHERE entity_type = 'watchdog'").all(),
    }));
    assert.equal(count(observe, "watchdog_terminated"), 0);
    await model.queue({ clear: true, scripts: [launch, text(), ...reads(5, worker, (i) => i % 2 ? "beta" : "alpha"), text(worker), text()] });
    await submit(observe, "Oscillating fixture.");
    assert.equal((await awaitReceipt(observe, Number(progressing.id))).status, "COMPLETED");
    assert.equal(count(observe, "watchdog_loop"), 1);
  } finally { await observe.close(); }

  const files = ["a.ts", "b.ts", "c.ts"];
  const workspace = path.join(root, "workspace");
  mkdirSync(workspace);
  for (const file of files) writeFileSync(path.join(workspace, file), "Synthetic read fixture.");
  const reader = await AegisHostRuntime.start({
    ...config({ dataDir: path.join(root, "multi-file"), baseUrl: model.baseUrl }), workspaceReadRoot: workspace,
  });
  try {
    const actor = { principalId: "owner", scopeId: "scope:default", now: Date.now() };
    grantSourceRead(reader.govDb, { ...actor, sourceType: "workspace", resourceId: "workspace", operations: ["read"] });
    for (const slotName of ["worker", "router"] as const) for (const file of files) {
      grantModelDisclosure(reader.govDb, { ...actor, sourceType: "workspace_read", sourceId: `workspace:${file}`,
        provider, modelId: slotName === "worker" ? worker : router, baseUrl: model.baseUrl, slotName });
    }
    await model.queue({ clear: true, scripts: [launch, text(), ...files.map((file, i) => tool("workspace_read_file", { path: file }, i)),
      text(worker), text()] });
    await submit(reader, "Read the authorized files.");
    assert.equal((await awaitReceipt(reader)).status, "COMPLETED");
    assert.equal(count(reader, "watchdog_loop"), 0);
    assert.equal(count(reader, "watchdog_errors"), 0);
    assert.equal(reader.govDb.prepare("SELECT count(DISTINCT source_id) AS n FROM conversation_sources WHERE source_type = 'workspace_read'").get()?.n, 3);
  } finally { await reader.close(); }

  const bounded = await AegisHostRuntime.start({
    ...config({ dataDir: path.join(root, "budget"), baseUrl: model.baseUrl }), defaultTaskLimitMu: 400,
  });
  try {
    const before = (await model.stats()).totalPhysicalRequests;
    await model.queue({ clear: true, scripts: [launch, text(), ...reads(2), text(worker), text()] });
    await submit(bounded, "Bounded fixture.");
    assert.equal((await awaitReceipt(bounded)).status, "COMPLETED");
    assert.equal(count(bounded, "watchdog_budget"), 1);
    assert.equal(count(bounded, "watchdog_errors"), 0);
    assert.match((await model.stats()).records.slice(before)[4]!.lastUserPreview, /请总结已有发现/);
  } finally { await bounded.close(); }

  const productive = await AegisHostRuntime.start({
    ...config({ dataDir: path.join(root, "durable-progress"), baseUrl: model.baseUrl }), defaultTaskLimitMu: 400,
  });
  try {
    await model.queue({ clear: true, scripts: [launch, text(),
      tool("todo_create", { title: "Synthetic persisted progress" }, 0), ...reads(1), text(worker), text()] });
    await submit(productive, "Record a to-do and finish.");
    assert.equal((await awaitReceipt(productive)).status, "COMPLETED");
    assert.equal(productive.govDb.prepare("SELECT count(*) AS n FROM personal_todos WHERE source_runtime_epoch = ?").get(productive.runtimeEpoch)?.n, 1);
    assert.equal(count(productive, "watchdog_budget"), 0);
  } finally { await productive.close(); }

  const parked = await AegisHostRuntime.start(config({ dataDir: path.join(root, "park"), baseUrl: model.baseUrl }));
  try {
    allowReads(parked);
    const park = tool("ask_user_decision", { question: "Synthetic choice?" }, 22);
    const mixed = { ...park, toolCalls: [{ ...park.toolCall!, deadlineOffsetMs: 1700 }, reads(1)[0]!.toolCall!] };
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

  for (const [name, verdict, delayMs] of [
    ["classified", '{"action":"terminate"}', 0],
    ["bad-json", "{", 0],
    ["timeout", '{"action":"continue"}', 5_300],
    ["disclosure-denied", '{"action":"continue"}', 0],
  ] as const) {
    const tested = await AegisHostRuntime.start(config({
      dataDir: path.join(root, name), baseUrl: model.baseUrl, classifier: true,
    }));
    try {
      if (name === "disclosure-denied") {
        allowReads(tested);
        const actor = { principalId: "owner", scopeId: "scope:default", now: Date.now() };
        upsertMemoryNote(tested.govDb, { ...actor, noteId: "fixture", domain: "default", tier: "L2",
          title: "fixture", body: "Synthetic memory.", operator: true });
        grantModelDisclosure(tested.govDb, { ...actor, sourceType: "memory", sourceId: "memory:fixture@v1",
          provider, modelId: worker, baseUrl: model.baseUrl, slotName: "worker" });
      }
      const before = (await model.stats()).totalPhysicalRequests;
      await model.queue({ clear: true, scripts: [...loopScripts.slice(0, 8),
        { kind: "text", modelId: summary, text: verdict, delayMs }] });
      await submit(tested, "Classifier fixture.");
      if (name === "timeout") {
        const started = performance.now();
        while (!(await model.stats()).records.slice(before).some((request) => request.model === summary)) {
          assert.ok(performance.now() - started < fixtureWaitMs, "Classifier never reached the fake transport");
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        const independent = await tested.createManagedConversation({ principalId: "owner" });
        assert.ok(independent.id);
        assert.equal(count(tested, "watchdog_classifier_fallback"), 0, "Pi writes must finish while the classifier transport is still pending");
      }
      assert.equal((await awaitReceipt(tested)).status, "FAILED");
      assert.equal(count(tested, "watchdog_classify_claimed"), 1);
      assert.equal(count(tested, "watchdog_classifier_fallback"), name === "classified" ? 0 : 1);
      assert.equal(count(tested, "watchdog_terminated"), 1);
      const childId = Number(tested.govDb.prepare("SELECT child_conversation_id FROM background_worker_bindings").get()?.child_conversation_id);
      assert.equal((await tested.harness.snapshot(WatchdogDoc, childId as ConversationId, context))?.classified, true);
      const summaryRequests = name === "disclosure-denied" ? 0 : 1;
      assert.equal((await model.stats()).records.slice(before).filter((r) => r.model === summary).length, summaryRequests);
      assert.equal(tested.govDb.prepare("SELECT count(*) AS n FROM budget_reservations WHERE purpose = 'summary'").get()?.n, summaryRequests);
    } finally { await tested.close(); }
  }

  const times: number[][] = [[], []];
  const hosts = await Promise.all([true, false].map((disabled) => AegisHostRuntime.start({
    ...config({ dataDir: path.join(root, `perf-${disabled}`), baseUrl: model.baseUrl }), watchdogFixture: { disabled },
  })));
  try {
    for (let sample = 0; sample <= 60; sample++) {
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
    const added = times[1]!.map((value, index) => value - times[0]![index]!);
    const p50AddedMs = percentile(added, .5);
    const p95AddedMs = percentile(added, .95);
    assert.ok(p50AddedMs <= 250 && p95AddedMs <= 1000, JSON.stringify({ p50AddedMs, p95AddedMs, times }));
    console.log(JSON.stringify({ suite, samples: added.length, extraModelRequests: 0, p50AddedMs, p95AddedMs,
      baseline: { p50: percentile(times[0]!, .5), p95: percentile(times[0]!, .95) },
      watchdog: { p50: percentile(times[1]!, .5), p95: percentile(times[1]!, .95) } }));
  } finally { await Promise.all(hosts.map((host) => host.close())); }
  }
} finally {
  await model.stop();
  rmSync(root, { recursive: true, force: true });
}
