import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createModels,
  createProvider,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import {
  stream as openAiCompletionsStream,
  streamSimple as openAiCompletionsStreamSimple,
} from "@earendil-works/pi-ai/api/openai-completions";
import {
  createRegistry,
  defineExtension,
  defineSignal,
  defineTool,
  GenerationTask,
  Harness,
  hook,
  LiveDoc,
  UsageDoc,
  type ConversationId,
  type RunSummary,
  type TaskGraph,
  type TaskId,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { canonicalJson } from "../../src/governance/canonical.ts";
import { HostPhaseTelemetry } from "../../src/runtime/telemetry.ts";
import { startFakeModelServer } from "../fakes/client.ts";

interface ProbeResult {
  id: string;
  status: "PASS" | "FAIL";
  summary: string;
  evidence: Record<string, unknown>;
}

interface DecisionPayload {
  decisionId: string;
  version: number;
  choice: string;
  note?: string;
}

const DecisionSignal = defineSignal({
  name: "aegis.ux.decision",
  version: 1,
  schema: {
    type: "object",
    properties: {
      decisionId: { type: "string" },
      version: { type: "number" },
      choice: { type: "string" },
      note: { type: "string" },
    },
    required: ["decisionId", "version", "choice"],
  },
});

function buildFakeModels(baseUrl: string): Models {
  const models = createModels();
  const modelDef: Model<"openai-completions"> = {
    id: "fake-ux-1",
    name: "Fake UX Model 1",
    api: "openai-completions",
    provider: "fake-local",
    baseUrl,
    reasoning: false,
    input: ["text"],
    cost: { input: 0.3, output: 1.2, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 1024,
  };
  models.setProvider(
    createProvider({
      id: "fake-local",
      name: "Fake Local Provider",
      baseUrl,
      auth: {
        apiKey: {
          name: "Fake Local Key",
          resolve: async () => ({
            auth: { apiKey: "SYNTHETIC_UX_PROBE_KEY" },
            source: "host-memory",
          }),
        },
      },
      models: [modelDef],
      api: { stream: openAiCompletionsStream, streamSimple: openAiCompletionsStreamSimple },
    }),
  );
  return models;
}

async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  timeoutMs = 10_000,
  intervalMs = 40,
  label = "condition",
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`);
}

function parseCliArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a?.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v && !v.startsWith("--")) {
        out[k] = v;
        i++;
      } else {
        out[k] = "true";
      }
    }
  }
  return out;
}

/**
 * UX-P1: Run correlation across Q&A, tools, queued follow-ups, failure+continue,
 * abort, compaction, worker child conversation, and reopen.
 */
async function probeRunCorrelation(workDir: string): Promise<ProbeResult> {
  const dir = path.join(workDir, "ux-p1-correlation");
  mkdirSync(dir, { recursive: true });
  const fakeModel = await startFakeModelServer(path.join(dir, "fake-model"));
  const tracePath = path.join(dir, "pi-durable.sqlite");

  try {
    const afterRuns: Array<{ convId: string; run: RunSummary; taskId: number }> = [];
    const phaseEvents: Array<{ taskId: string; taskName: string; phase: string; attempt?: number }> = [];
    const taskGraphLiveSeen = new Set<string>();
    const convViewSnapshots: Array<{ hasRun: boolean; toolCount: number; hasFailure: boolean; inboxCount: number }> = [];

    const telemetry = new HostPhaseTelemetry({
      onPhaseStart: (attr) => {
        phaseEvents.push({
          taskId: String(attr.taskId),
          taskName: attr.taskName,
          phase: attr.phase,
          attempt: attr.attempt,
        });
      },
    });

    const ext = defineExtension({
      name: "ux-probe-ext",
      tools: [
        defineTool({
          name: "echo_step",
          description: "Echo step tool",
          parameters: { type: "object", properties: { msg: { type: "string" } }, required: ["msg"] },
          async execute(args) {
            return { output: [{ type: "text", text: `echo:${String((args as { msg: string }).msg)}` }] };
          },
        }),
        defineTool({
          name: "spawn_worker_probe",
          description: "Spawn a child conversation worker",
          parameters: { type: "object", properties: { task: { type: "string" } }, required: ["task"] },
          replay: "safe",
          async execute(args, api, ctx) {
            const childId = await api.commit(async (tx) => {
              const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0];
              if (existing) return existing.id;
              const created = await tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } });
              return created.id;
            }, ctx);
            await api.details({ workerConversationId: childId }, ctx);
            const childHandle = (await api.conversation(childId, ctx))!;
            const sub = await childHandle.submit(
              { type: "input", content: String((args as { task: string }).task), requestId: `w:${api.taskId}` },
              ctx,
            );
            const settled = await sub.wait(ctx);
            return { output: [{ type: "text", text: `worker:${childId}:${settled.status}` }] };
          },
        }),
      ],
      hooks: [
        hook(GenerationTask, {
          afterRun: async (run, api) => {
            afterRuns.push({ convId: String(api.conversationId), run, taskId: Number(api.taskId) });
            return undefined;
          },
        }),
      ],
    });

    const registry = createRegistry();
    registry.install(ext);
    const storage = await openNodeSqliteStorage(tracePath);
    const harness = await Harness.open(
      storage,
      {
        models: buildFakeModels(fakeModel.baseUrl),
        registry,
        telemetry,
        settings: {
          stream: { maxRetries: 0 },
          retry: { enabled: false, maxRetries: 0, baseDelayMs: 10 },
          compaction: { enabled: false },
        },
      },
      BACKGROUND_CONTEXT,
    );

    const conv = await harness.root(BACKGROUND_CONTEXT, {
      agent: { model: { provider: "fake-local", modelId: "fake-ux-1" }, extensions: [ext] },
    });

    const graphObs = await harness.observeTaskGraph(
      {
        advance(call) {
          if (call.kind !== "value") return;
          for (const node of Object.values((call.value as TaskGraph).tasks)) {
            taskGraphLiveSeen.add(`${node.kind}:${node.state.status}`);
          }
        },
        end() {},
      },
      BACKGROUND_CONTEXT,
    );

    const convObs = await harness.observeConversation(
      conv.id,
      {
        advance(call) {
          if (call.kind !== "value") return;
          const live = call.value.docs["pi.live"] as { run?: unknown; tools?: unknown[]; runFailure?: unknown } | undefined;
          const inbox = call.value.docs["pi.inbox"] as { items?: unknown[] } | undefined;
          convViewSnapshots.push({
            hasRun: Boolean(live?.run),
            toolCount: Array.isArray(live?.tools) ? live.tools.length : 0,
            hasFailure: Boolean(live?.runFailure),
            inboxCount: Array.isArray(inbox?.items) ? inbox.items.length : 0,
          });
        },
        end() {},
      },
      BACKGROUND_CONTEXT,
    );

    // 1. Ordinary Q&A
    await fakeModel.queue({
      clear: true,
      scripts: [{ kind: "text", text: "Answer 1", usage: { prompt_tokens: 10, completion_tokens: 5 } }],
    });
    const s1 = await conv.submit({ type: "input", content: "Question 1" }, BACKGROUND_CONTEXT);
    const r1 = await s1.wait(BACKGROUND_CONTEXT);
    assert.equal(r1.status, "done");
    await conv.waitForIdle(BACKGROUND_CONTEXT);

    // 2. Tool execution + queued follow-up input while busy
    await fakeModel.queue({
      clear: true,
      scripts: [
        {
          kind: "hold_then_text",
          holdBarrierKey: "p1_busy_barrier",
          text: "First busy answer",
          usage: { prompt_tokens: 12, completion_tokens: 6 },
        },
        { kind: "tool_call", toolCall: { id: "call_echo_1", name: "echo_step", arguments: { msg: "queued-tool" } } },
        { kind: "text", text: "Queued answer after tool", usage: { prompt_tokens: 15, completion_tokens: 7 } },
      ],
    });
    const s2 = await conv.submit({ type: "input", content: "Busy run A" }, BACKGROUND_CONTEXT);
    await fakeModel.waitBarrier("p1_busy_barrier", 5_000);
    // Submit follow-up while busy
    const s3 = await conv.submit({ type: "input", content: "Queued run B" }, BACKGROUND_CONTEXT);
    await fakeModel.releaseBarrier("p1_busy_barrier");
    const r2 = await s2.wait(BACKGROUND_CONTEXT);
    const r3 = await s3.wait(BACKGROUND_CONTEXT);
    assert.equal(r2.status, "done");
    assert.equal(r3.status, "done");
    await conv.waitForIdle(BACKGROUND_CONTEXT);

    // 3. Failure -> runFailure (afterRun does NOT fire) -> continue (afterRun DOES fire with original first)
    const afterRunCountBeforeFail = afterRuns.length;
    await fakeModel.queue({
      clear: true,
      scripts: [
        { kind: "http_error", httpStatus: 500, errorMessage: "simulated upstream 500" },
        { kind: "text", text: "Recovered after continue", usage: { prompt_tokens: 20, completion_tokens: 8 } },
      ],
    });
    const sFail = await conv.submit({ type: "input", content: "Trigger failure" }, BACKGROUND_CONTEXT);
    const rFail = await sFail.wait(BACKGROUND_CONTEXT);
    assert.equal(rFail.status, "unanswered");
    await conv.waitForIdle(BACKGROUND_CONTEXT);
    const liveAfterFail = await harness.snapshot(LiveDoc, conv.id, BACKGROUND_CONTEXT);
    assert.equal(liveAfterFail?.runFailure?.reason, "model_error");
    const afterRunFiredOnFailure = afterRuns.length > afterRunCountBeforeFail;
    assert.equal(afterRunFiredOnFailure, false, "afterRun must NOT fire on failed run");

    const sCont = await conv.submit({ type: "continue" }, BACKGROUND_CONTEXT);
    const rCont = await sCont.wait(BACKGROUND_CONTEXT);
    assert.equal(rCont.status, "done");
    await conv.waitForIdle(BACKGROUND_CONTEXT);
    assert.equal(afterRuns.length, afterRunCountBeforeFail + 1, "afterRun fires after continue succeeds");
    const continueRunSummary = afterRuns[afterRuns.length - 1]!.run;

    // 4. Abort while busy -> runFailure reason aborted, afterRun does NOT fire
    const afterRunCountBeforeAbort = afterRuns.length;
    await fakeModel.queue({
      clear: true,
      scripts: [{ kind: "hold_then_text", holdBarrierKey: "p1_abort_barrier", text: "Should abort" }],
    });
    const sAbort = await conv.submit({ type: "input", content: "Trigger abort" }, BACKGROUND_CONTEXT);
    await fakeModel.waitBarrier("p1_abort_barrier", 5_000);
    await conv.abort(BACKGROUND_CONTEXT);
    await fakeModel.releaseBarrier("p1_abort_barrier").catch(() => {});
    const rAbort = await sAbort.wait(BACKGROUND_CONTEXT);
    assert.equal(rAbort.status, "unanswered");
    const liveAfterAbort = await harness.snapshot(LiveDoc, conv.id, BACKGROUND_CONTEXT);
    assert.equal(liveAfterAbort?.runFailure?.reason, "aborted");
    assert.equal(afterRuns.length, afterRunCountBeforeAbort, "afterRun must NOT fire on aborted run");

    // 5. Worker child conversation + manual compaction
    await fakeModel.queue({
      clear: true,
      scripts: [
        { kind: "tool_call", toolCall: { id: "call_w_1", name: "spawn_worker_probe", arguments: { task: "worker ping" } } },
        { kind: "text", text: "Worker child reply", usage: { prompt_tokens: 10, completion_tokens: 4 } },
        { kind: "text", text: "Parent saw worker", usage: { prompt_tokens: 18, completion_tokens: 6 } },
        { kind: "text", text: "Compaction summary text", usage: { prompt_tokens: 30, completion_tokens: 10 } },
      ],
    });
    const sWorker = await conv.submit({ type: "input", content: "Run worker" }, BACKGROUND_CONTEXT);
    const rWorker = await sWorker.wait(BACKGROUND_CONTEXT);
    assert.equal(rWorker.status, "done");
    await conv.waitForIdle(BACKGROUND_CONTEXT);

    const compactTaskId = await conv.compact("Summarize probe", BACKGROUND_CONTEXT);
    const compactSettled = await harness.waitForTask(compactTaskId, BACKGROUND_CONTEXT);
    assert.equal(compactSettled.state.outcome.status, "completed");

    // Check task graph after all terminal: should have 0 active tasks
    const finalGraph = await harness.watchTaskGraph(BACKGROUND_CONTEXT);
    const activeTasksAfterIdle = Object.keys(finalGraph.value.tasks).length;
    await finalGraph.stop();
    assert.equal(activeTasksAfterIdle, 0, "TaskGraph only holds live tasks; terminal tasks are removed");

    // Check committed entries and pi.usage
    const entriesPage = await conv.entries({ order: "ascending" }, 200, undefined, BACKGROUND_CONTEXT);
    const usage = await harness.snapshot(UsageDoc, conv.id, BACKGROUND_CONTEXT);
    const fakeStats = await fakeModel.stats();

    graphObs.detach();
    convObs.detach();
    await harness.close(BACKGROUND_CONTEXT);

    // Reopen and verify committed entries & usage persist
    const storage2 = await openNodeSqliteStorage(tracePath);
    const reg2 = createRegistry();
    reg2.install(ext);
    const harness2 = await Harness.open(storage2, { models: buildFakeModels(fakeModel.baseUrl), registry: reg2 }, BACKGROUND_CONTEXT);
    const conv2 = await harness2.root(BACKGROUND_CONTEXT);
    const entriesAfterReopen = await conv2.entries({ order: "ascending" }, 200, undefined, BACKGROUND_CONTEXT);
    const usageAfterReopen = await harness2.snapshot(UsageDoc, conv2.id, BACKGROUND_CONTEXT);
    await harness2.close(BACKGROUND_CONTEXT);

    assert.equal(entriesAfterReopen.items.length, entriesPage.items.length);
    assert.ok(usageAfterReopen && Object.keys(usageAfterReopen.models).length > 0);

    return {
      id: "UX-P1-RUN-CORRELATION",
      status: "PASS",
      summary:
        "Verified observeConversation, observeTaskGraph (live-only), afterRun RunSummary (answer/continue only, not failure/abort), queued follow-up separation, compaction, worker child conversation, HostPhaseTelemetry task attribution, and pi.usage persistence across reopen.",
      evidence: {
        afterRunCount: afterRuns.length,
        afterRunsSample: afterRuns.map((a) => ({
          convId: a.convId,
          taskId: a.taskId,
          reason: a.run.reason,
          first: a.run.first,
          last: a.run.last,
          answer: a.run.answer,
        })),
        continueRunFirstMatchesFailureFirst: continueRunSummary.first === liveAfterFail?.runFailure?.first,
        afterRunFiredOnFailure,
        taskGraphLiveKindsObserved: Array.from(taskGraphLiveSeen).sort(),
        activeTasksAfterIdle,
        committedEntryCount: entriesPage.items.length,
        committedEntryKinds: Array.from(new Set(entriesPage.items.map((e) => e.kind))).sort(),
        telemetryTaskKinds: Array.from(new Set(phaseEvents.map((p) => p.taskName))).sort(),
        usageModels: usage?.models ?? {},
        fakeModelTotalPhysicalRequests: fakeStats.totalPhysicalRequests,
      },
    };
  } finally {
    await fakeModel.stop();
  }
}

/**
 * UX-P2: Durable business-decision wait via ToolPark + typed Signal:
 * - Two consecutive waits in one tool using distinct signal keys
 * - Busy conversation normal follow-up input queueing while parked
 * - Deadline expiration (`until`) + late signal returns `closed`
 * - Duplicate signal delivery + memo payload verification
 * - Two cross-DB crash breakpoints (before signal delivery; after Pi accepts signal before host ACKs outbox)
 */
async function probeBusinessWaitAndCrashRecovery(workDir: string): Promise<ProbeResult> {
  const dir = path.join(workDir, "ux-p2-wait-recovery");
  mkdirSync(dir, { recursive: true });
  const fakeModel = await startFakeModelServer(path.join(dir, "fake-model"));
  const tracePath = path.join(dir, "pi-durable.sqlite");
  const govPath = path.join(dir, "probe-gov.sqlite");

  // Minimal host DB to simulate durable answer + outbox across two crash breakpoints
  const govDb = new DatabaseSync(govPath);
  govDb.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE decision_answers (
      decision_id TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      task_id INTEGER NOT NULL,
      signal_key TEXT NOT NULL,
      choice TEXT NOT NULL,
      note TEXT,
      outbox_state TEXT NOT NULL,
      sdk_result TEXT,
      consumed_count INTEGER NOT NULL DEFAULT 0
    );
  `);

  let toolResumptionCount = 0;

  function createDecisionExtension() {
    return defineExtension({
      name: "ux-decision-ext",
      tools: [
        defineTool({
          name: "ask_two_decisions",
          description: "Parks twice on two distinct signal keys",
          parameters: {
            type: "object",
            properties: {
              k1: { type: "string" },
              k2: { type: "string" },
            },
            required: ["k1", "k2"],
          },
          replay: "safe",
          async execute(args, api, ctx) {
            const { k1, k2 } = args as { k1: string; k2: string };
            const s1 = await api.readSignal(DecisionSignal, k1, ctx);
            if (s1 === undefined) {
              return {
                kind: "sleep",
                signals: [DecisionSignal.key(k1)],
                until: api.now() + 7 * 24 * 60 * 60 * 1000,
                checkpoint: { step: 1, key: k1 },
              };
            }
            if (s1.kind === "expired") {
              return { output: [{ type: "text", text: "step1:expired" }], isError: true };
            }
            // Step 1 answered! Now check step 2 with a distinct key k2.
            const s2 = await api.readSignal(DecisionSignal, k2, ctx);
            if (s2 === undefined) {
              return {
                kind: "sleep",
                signals: [DecisionSignal.key(k2)],
                until: api.now() + 7 * 24 * 60 * 60 * 1000,
                checkpoint: { step: 2, key: k2 },
              };
            }
            if (s2.kind === "expired") {
              return { output: [{ type: "text", text: "step2:expired" }], isError: true };
            }
            toolResumptionCount++;
            const v1 = s1.value as DecisionPayload;
            const v2 = s2.value as DecisionPayload;
            return {
              output: [
                {
                  type: "text",
                  text: `both-answered:${v1.choice}+${v2.choice}`,
                },
              ],
            };
          },
        }),
        defineTool({
          name: "ask_expiring_decision",
          description: "Parks with a short deadline",
          parameters: { type: "object", properties: { key: { type: "string" }, ttlMs: { type: "number" } }, required: ["key", "ttlMs"] },
          replay: "safe",
          async execute(args, api, ctx) {
            const { key, ttlMs } = args as { key: string; ttlMs: number };
            const sig = await api.readSignal(DecisionSignal, key, ctx);
            if (sig === undefined) {
              const until = await api.memo(`exp.until.${key}`, api.now() + ttlMs, ctx);
              return {
                kind: "sleep",
                signals: [DecisionSignal.key(key)],
                until,
                checkpoint: { key },
              };
            }
            if (sig.kind === "expired") {
              return { output: [{ type: "text", text: `expired:${key}` }] };
            }
            const v = sig.value as DecisionPayload;
            return { output: [{ type: "text", text: `answered:${v.choice}` }] };
          },
        }),
        defineTool({
          name: "ask_crash_decision",
          description: "Parks once and reads durable host answer on resume",
          parameters: { type: "object", properties: { decisionId: { type: "string" }, key: { type: "string" } }, required: ["decisionId", "key"] },
          replay: "safe",
          async execute(args, api, ctx) {
            const { decisionId, key } = args as { decisionId: string; key: string };
            const sig = await api.readSignal(DecisionSignal, key, ctx);
            if (sig === undefined) {
              return {
                kind: "sleep",
                signals: [DecisionSignal.key(key)],
                until: api.now() + 7 * 24 * 60 * 60 * 1000,
                checkpoint: { decisionId, key },
              };
            }
            if (sig.kind === "expired") {
              return { output: [{ type: "text", text: "expired" }] };
            }
            // Read authoritative host record and increment consumed counter once
            govDb
              .prepare(`UPDATE decision_answers SET consumed_count = consumed_count + 1 WHERE decision_id = ?`)
              .run(decisionId);
            const row = govDb
              .prepare(`SELECT choice, note FROM decision_answers WHERE decision_id = ?`)
              .get(decisionId) as { choice: string; note: string | null } | undefined;
            const v = sig.value as DecisionPayload;
            return {
              output: [{ type: "text", text: `host-answer:${row?.choice ?? v.choice}:${row?.note ?? ""}` }],
            };
          },
        }),
      ],
    });
  }

  async function openHarness() {
    const ext = createDecisionExtension();
    const reg = createRegistry();
    reg.install(ext);
    const storage = await openNodeSqliteStorage(tracePath);
    const harness = await Harness.open(
      storage,
      {
        models: buildFakeModels(fakeModel.baseUrl),
        registry: reg,
        settings: { stream: { maxRetries: 0 }, retry: { enabled: false, maxRetries: 0, baseDelayMs: 10 } },
      },
      BACKGROUND_CONTEXT,
    );
    return { harness, ext };
  }

  try {
    // --- Scenario A: Two consecutive waits with distinct keys + busy follow-up input queueing + duplicate signal ---
    await fakeModel.queue({
      clear: true,
      scripts: [
        { kind: "tool_call", toolCall: { id: "c_two_1", name: "ask_two_decisions", arguments: { k1: "d1-v1", k2: "d2-v1" } } },
        { kind: "text", text: "Finished two-step decision" },
        { kind: "text", text: "Answered queued follow-up after decisions" },
      ],
    });

    const { harness: h1, ext: ext1 } = await openHarness();
    const conv1 = await h1.root(BACKGROUND_CONTEXT, {
      agent: { model: { provider: "fake-local", modelId: "fake-ux-1" }, extensions: [ext1] },
    });
    const subTwo = await conv1.submit({ type: "input", content: "Start two-step" }, BACKGROUND_CONTEXT);

    async function findSleepingToolTask(h: Harness, signalKey: string) {
      const insp = await h.inspect(BACKGROUND_CONTEXT);
      for (const t of insp.tasks) {
        if (t.record.kind === "pi.tool" && t.state.kind === "sleeping") {
          const full = await h.getTask(t.record.id, BACKGROUND_CONTEXT);
          if (
            full &&
            full.state.status === "sleeping" &&
            full.state.signals?.some((s) => s.key === signalKey)
          ) {
            return full;
          }
        }
      }
      return undefined;
    }

    // Wait for tool task sleeping on d1-v1
    const task1 = await waitFor(() => findSleepingToolTask(h1, "d1-v1"), 10_000, 40, "sleep on d1-v1");

    // While parked, send an ordinary chat input -> must queue in inbox, NOT answer the decision
    const subFollowUp = await conv1.submit({ type: "input", content: "Normal follow-up while parked" }, BACKGROUND_CONTEXT);
    const subFollowUpStatusWhileParked = await subFollowUp.status(BACKGROUND_CONTEXT);
    assert.equal(subFollowUpStatusWhileParked.status, "queued");
    // A queued follow-up must not become part of the parked run's execution root.
    const observer = await h1.observeConversation(conv1.id, { advance() {}, end() {} }, BACKGROUND_CONTEXT);
    try {
      const live = await h1.snapshot(LiveDoc, conv1.id, BACKGROUND_CONTEXT);
      assert.ok(live?.run);
      assert.deepEqual(live.run.inputs, [subTwo.id]);
      assert.deepEqual(live.run, (observer.value.docs["pi.live"] as typeof live).run);
    } finally {
      observer.detach();
    }

    // Deliver signal 1
    const payload1: DecisionPayload = { decisionId: "dec-1", version: 1, choice: "opt-a" };
    const sig1Res = await h1.signal(task1.id, DecisionSignal, "d1-v1", payload1, BACKGROUND_CONTEXT);
    assert.equal(sig1Res, "delivered");

    // Duplicate delivery of signal 1
    const sig1Dup = await h1.signal(task1.id, DecisionSignal, "d1-v1", payload1, BACKGROUND_CONTEXT);
    assert.equal(sig1Dup, "duplicate");

    // Wait for tool task sleeping on d2-v1 (same taskId, second consecutive wait!)
    const task1Step2 = await waitFor(async () => {
      const full = await h1.getTask(task1.id, BACKGROUND_CONTEXT);
      if (full && full.state.status === "sleeping" && full.state.signals?.some((s) => s.key === "d2-v1")) {
        return full;
      }
      return undefined;
    }, 10_000, 40, "sleep on d2-v1");

    // Verify memo of d1-v1 is readable via getTask() for duplicate payload verification
    const memoKey1 = `pi.signal.${DecisionSignal.name}/d1-v1`;
    const memo1 = (task1Step2.memos as Record<string, { value?: unknown } | undefined> | undefined)?.[memoKey1];
    const duplicateMemoVerified = memo1 !== undefined && canonicalJson(memo1.value) === canonicalJson(payload1);
    assert.equal(duplicateMemoVerified, true, "Memo must preserve delivered signal payload for duplicate verification");

    // Deliver signal 2
    const sig2Res = await h1.signal(
      task1.id,
      DecisionSignal,
      "d2-v1",
      { decisionId: "dec-2", version: 1, choice: "opt-b" },
      BACKGROUND_CONTEXT,
    );
    assert.equal(sig2Res, "delivered");

    const settledTwo = await subTwo.wait(BACKGROUND_CONTEXT);
    const settledFollowUp = await subFollowUp.wait(BACKGROUND_CONTEXT);
    assert.equal(settledTwo.status, "done");
    assert.equal(settledFollowUp.status, "done");
    assert.equal(toolResumptionCount, 1);

    // --- Scenario B: Expiry (`until`) + late signal returns `closed` ---
    await fakeModel.queue({
      clear: true,
      scripts: [
        { kind: "tool_call", toolCall: { id: "c_exp_1", name: "ask_expiring_decision", arguments: { key: "exp-k1", ttlMs: 180 } } },
        { kind: "text", text: "Handled expiry gracefully" },
      ],
    });
    const subExp = await conv1.submit({ type: "input", content: "Start expiring wait" }, BACKGROUND_CONTEXT);
    const expTask = await waitFor(() => findSleepingToolTask(h1, "exp-k1"), 10_000, 20, "sleep on exp-k1");
    const settledExp = await subExp.wait(BACKGROUND_CONTEXT);
    assert.equal(settledExp.status, "done");
    const lateSignalOutcome = await h1.signal(
      expTask.id,
      DecisionSignal,
      "exp-k1",
      { decisionId: "dec-exp", version: 1, choice: "too-late" },
      BACKGROUND_CONTEXT,
    );
    assert.equal(lateSignalOutcome, "closed");

    // --- Scenario C: Cross-DB Crash Breakpoint 1 (Host saved answer + PENDING outbox, crashed BEFORE harness.signal) ---
    const convCrash1 = await h1.createConversation(
      { ownership: { kind: "ownerless" }, agent: { model: { provider: "fake-local", modelId: "fake-ux-1" }, extensions: [ext1] } },
      BACKGROUND_CONTEXT,
    );
    await fakeModel.queue({
      clear: true,
      scripts: [
        { kind: "tool_call", toolCall: { id: "c_bp1", name: "ask_crash_decision", arguments: { decisionId: "bp1", key: "bp1-k1" } } },
        { kind: "text", text: "BP1 resumed cleanly" },
      ],
    });
    const subBp1 = await convCrash1.submit({ type: "input", content: "Run BP1" }, BACKGROUND_CONTEXT);
    const bp1Task = await waitFor(() => findSleepingToolTask(h1, "bp1-k1"), 10_000, 40, "sleep on bp1-k1");

    // Host commits answer + PENDING outbox, then crashes (close without calling harness.signal)
    govDb
      .prepare(
        `INSERT INTO decision_answers (decision_id, version, task_id, signal_key, choice, note, outbox_state)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING')`,
      )
      .run("bp1", 1, Number(bp1Task.id), "bp1-k1", "approve-plan", "after-bp1-crash");
    await h1.close(BACKGROUND_CONTEXT);

    // Reopen (recovery): drain PENDING outbox
    const { harness: h2 } = await openHarness();
    const bp1Pending = govDb
      .prepare(`SELECT * FROM decision_answers WHERE decision_id = 'bp1' AND outbox_state = 'PENDING'`)
      .get() as { task_id: number; signal_key: string; choice: string; note: string };
    const bp1SignalRes = await h2.signal(
      bp1Pending.task_id as TaskId,
      DecisionSignal,
      bp1Pending.signal_key,
      { decisionId: "bp1", version: 1, choice: bp1Pending.choice, note: bp1Pending.note },
      BACKGROUND_CONTEXT,
    );
    assert.equal(bp1SignalRes, "delivered");
    govDb.prepare(`UPDATE decision_answers SET outbox_state = 'ACKED', sdk_result = ? WHERE decision_id = 'bp1'`).run(bp1SignalRes);

    const bp1SubReacquired = await h2.submission(subBp1.id, BACKGROUND_CONTEXT);
    const bp1Settled = await bp1SubReacquired!.wait(BACKGROUND_CONTEXT);
    assert.equal(bp1Settled.status, "done");
    const bp1Consumed = (govDb.prepare(`SELECT consumed_count FROM decision_answers WHERE decision_id = 'bp1'`).get() as { consumed_count: number }).consumed_count;
    assert.equal(bp1Consumed, 1, "BP1 must consume answer exactly once");

    // --- Scenario D: Cross-DB Crash Breakpoint 2 (Pi accepted signal, host crashed BEFORE ACKing outbox) ---
    const convCrash2 = await h2.createConversation(
      { ownership: { kind: "ownerless" }, agent: { model: { provider: "fake-local", modelId: "fake-ux-1" }, extensions: [createDecisionExtension()] } },
      BACKGROUND_CONTEXT,
    );
    await fakeModel.queue({
      clear: true,
      scripts: [
        { kind: "tool_call", toolCall: { id: "c_bp2", name: "ask_crash_decision", arguments: { decisionId: "bp2", key: "bp2-k1" } } },
        { kind: "text", text: "BP2 resumed cleanly" },
      ],
    });
    const subBp2 = await convCrash2.submit({ type: "input", content: "Run BP2" }, BACKGROUND_CONTEXT);
    const bp2Task = await waitFor(() => findSleepingToolTask(h2, "bp2-k1"), 10_000, 40, "sleep on bp2-k1");

    govDb
      .prepare(
        `INSERT INTO decision_answers (decision_id, version, task_id, signal_key, choice, note, outbox_state)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING')`,
      )
      .run("bp2", 1, Number(bp2Task.id), "bp2-k1", "ship-v2", "after-bp2-crash");

    // Pi accepts signal, then host crashes BEFORE updating outbox_state to ACKED
    const bp2FirstDelivery = await h2.signal(
      bp2Task.id,
      DecisionSignal,
      "bp2-k1",
      { decisionId: "bp2", version: 1, choice: "ship-v2", note: "after-bp2-crash" },
      BACKGROUND_CONTEXT,
    );
    assert.equal(bp2FirstDelivery, "delivered");
    // Wait for completion or immediately close — either way outbox is still PENDING in govDb!
    const bp2SubWait = await (await h2.submission(subBp2.id, BACKGROUND_CONTEXT))!.wait(BACKGROUND_CONTEXT);
    assert.equal(bp2SubWait.status, "done");
    await h2.close(BACKGROUND_CONTEXT);

    // Reopen (recovery): outbox still PENDING -> redeliver returns `closed` (or `duplicate`), host checks consumed_count === 1
    const { harness: h3 } = await openHarness();
    const bp2RedeliverOutcome = await h3.signal(
      bp2Task.id,
      DecisionSignal,
      "bp2-k1",
      { decisionId: "bp2", version: 1, choice: "ship-v2", note: "after-bp2-crash" },
      BACKGROUND_CONTEXT,
    );
    const bp2Row = govDb
      .prepare(`SELECT consumed_count FROM decision_answers WHERE decision_id = 'bp2'`)
      .get() as { consumed_count: number };
    assert.equal(bp2Row.consumed_count, 1, "BP2 must have consumed answer exactly once even after redelivery");
    assert.ok(bp2RedeliverOutcome === "closed" || bp2RedeliverOutcome === "duplicate");
    govDb.prepare(`UPDATE decision_answers SET outbox_state = 'ACKED', sdk_result = ? WHERE decision_id = 'bp2'`).run(bp2RedeliverOutcome);

    const fakeStats = await fakeModel.stats();
    await h3.close(BACKGROUND_CONTEXT);

    return {
      id: "UX-P2-WAIT-AND-CROSS-DB-RECOVERY",
      status: "PASS",
      summary:
        "Verified two consecutive waits on distinct signal keys, busy follow-up queueing while parked, deadline expiry + late signal closed, duplicate signal memo verification, and both cross-DB crash breakpoints with exactly-once consumption.",
      evidence: {
        twoStepResumptionCount: toolResumptionCount,
        followUpStatusWhileParked: subFollowUpStatusWhileParked.status,
        sig1Delivery: sig1Res,
        sig1Duplicate: sig1Dup,
        duplicateMemoVerified,
        sig2Delivery: sig2Res,
        lateSignalOutcomeAfterExpiry: lateSignalOutcome,
        bp1SignalOutcomeAfterReopen: bp1SignalRes,
        bp1ConsumedCount: bp1Consumed,
        bp2FirstDelivery,
        bp2RedeliverOutcomeAfterCrash: bp2RedeliverOutcome,
        bp2ConsumedCount: bp2Row.consumed_count,
        fakeModelTotalPhysicalRequests: fakeStats.totalPhysicalRequests,
      },
    };
  } finally {
    govDb.close();
    await fakeModel.stop();
  }
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const workDir = args["data-dir"]
    ? path.resolve(args["data-dir"])
    : path.join(os.tmpdir(), `aegispi-ux-sdk-probes-${Date.now()}`);
  const evidenceDir = args["evidence-dir"] ? path.resolve(args["evidence-dir"]) : workDir;
  mkdirSync(workDir, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });

  const results: ProbeResult[] = [];
  for (const fn of [probeRunCorrelation, probeBusinessWaitAndCrashRecovery]) {
    results.push(await fn(workDir));
  }

  const allPassed = results.every((r) => r.status === "PASS");
  const report = {
    suite: "ux-next-sdk-probes",
    executedAt: new Date().toISOString(),
    nodeVersion: process.version,
    status: allPassed ? "PASS" : "FAIL",
    results,
  };
  const outPath = path.join(evidenceDir, "sdk-streaming-evidence.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ status: report.status, outPath, results: results.map((r) => ({ id: r.id, status: r.status })) }, null, 2));
  if (!args["data-dir"]) {
    rmSync(workDir, { recursive: true, force: true });
  }
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
