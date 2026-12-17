import { removeTestScratch } from "../support/scratch.ts";
import { killProcessForce } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels, createProvider, type Model } from "@earendil-works/pi-ai";
import { stream, streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import {
  configure, createRegistry, defineExtension, defineTask, defineTool, GenerationTask, Harness, hook, hookTask, SubmissionSettled,
  type ConversationId, type TaskId,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { startFakeModelServer } from "../fakes/client.ts";

const childDirectory = process.argv[2] === "--crash-child" ? process.argv[3] : undefined;
const directory = childDirectory ?? mkdtempSync(path.join(tmpdir(), "aegis-stage3-sdk-"));
const tracePath = path.join(directory, "pi-durable.sqlite");
const barrier = path.join(directory, "before-report");
const parentId = 1 as ConversationId;

type Checkpoint =
  | { phase: "spawn" }
  | { phase: "dispatch"; child: ConversationId }
  | { phase: "report"; child: ConversationId };

const anchor = defineTask<null, Checkpoint, string>({
  name: "aegis.stage3.probe-anchor",
  version: 1,
  initial: () => ({ phase: "spawn" }),
  phases: {
    async spawn(_task, runtime, ctx) {
      await runtime.commit(async (tx) => {
        const child = await tx.createConversation({ ownership: { kind: "task", taskId: runtime.taskId } });
        await configure(tx, child.id, { maxTurns: 2 });
        return { status: "running", checkpoint: { phase: "dispatch", child: child.id } };
      }, ctx);
    },
    async dispatch(task, runtime, ctx) {
      const { child } = task.state.checkpoint;
      const worker = await runtime.conversation(child, ctx);
      assert.ok(worker);
      await runtime.commit(async (tx) => {
        await worker.submit(tx, {
          type: "write", requestId: "probe-input", entry: { kind: "probe.work" },
          notify: { taskId: runtime.taskId, key: "probe-settled" },
        });
        return { status: "sleeping", checkpoint: { phase: "report", child }, signals: [SubmissionSettled.key("probe-settled")] };
      }, ctx);
    },
    async report(_task, runtime, ctx) {
      const settled = await runtime.readSignal(SubmissionSettled, "probe-settled", ctx);
      assert.ok(settled && "value" in settled);
      assert.equal(settled.value.status, "done");
      if (childDirectory) {
        writeFileSync(barrier, String(runtime.taskId));
        await new Promise<void>((resolve) => setTimeout(resolve, 60_000));
      }
      const parent = await runtime.conversation(parentId, ctx);
      assert.ok(parent);
      await runtime.commit(async (tx) => {
        await parent.submit(tx, { type: "write", requestId: "probe-report", entry: { kind: "probe.report" } });
        return { status: "terminal", outcome: { status: "completed", result: "reported" } };
      }, ctx);
    },
  },
  async abort(_task, runtime, ctx) {
    await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx);
  },
});

async function openTrace() {
  const registry = createRegistry();
  registry.install(defineExtension({ name: "stage-three-contract-probe", tasks: [anchor] }));
  const storage = await openNodeSqliteStorage(tracePath);
  const harness = await Harness.open(storage, { registry, models: createModels() }, context);
  return { harness, storage };
}

async function until<T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const deadline = performance.now() + 20_000;
  while (performance.now() < deadline) {
    const result = await read();
    if (result !== undefined) return result;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for the probe barrier.");
}

async function probeAfterTools(): Promise<number> {
  const fake = await startFakeModelServer(path.join(directory, "fake-model"));
  const models = createModels();
  const provider = "fake-local";
  const model: Model<"openai-completions"> = {
    id: "s3-sdk-probe", name: "S3 SDK probe", api: "openai-completions", provider,
    baseUrl: fake.baseUrl, reasoning: false, input: ["text"], contextWindow: 8192, maxTokens: 1024,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  models.setProvider(createProvider({
    id: provider, name: provider, baseUrl: fake.baseUrl, models: [model],
    api: { stream, streamSimple },
    auth: { apiKey: { name: "Probe key", resolve: async () => ({
      auth: { apiKey: "SYNTHETIC_STAGE3_SDK_PROBE" }, source: "host-memory",
    }) } },
  }));
  const terminate = defineTask<null, { phase: "check" }, { terminate: true }>({
    name: "aegis.stage3.probe-terminate", version: 1, initial: () => ({ phase: "check" }),
    phases: {
      async check(_task, runtime, ctx) {
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: { terminate: true } } }), ctx);
      },
    },
    async abort(_task, runtime, ctx) {
      await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx);
    },
  });
  const registry = createRegistry();
  registry.install(defineExtension({
    name: "stage-three-terminate-probe", tasks: [terminate],
    tools: [defineTool({
      name: "probe_echo", description: "Emit a synthetic fixture.",
      parameters: { type: "object", properties: {} },
      async execute() { return { output: [{ type: "text", text: "fixture" }] }; },
    })],
    hooks: [hook(GenerationTask, { afterTools: () => ({ tasks: [hookTask(terminate, null)] }) })],
  }));
  let harness: Awaited<ReturnType<typeof Harness.open>> | undefined;
  try {
    harness = await Harness.open(await openNodeSqliteStorage(path.join(directory, "after-tools.sqlite")), {
      models, registry, settings: { compaction: { enabled: false } },
    }, context);
    const conversation = await harness.createConversation({
      ownership: { kind: "ownerless" }, agent: { model: { provider, modelId: model.id } },
    }, context);
    await fake.queue({ scripts: [
      { kind: "tool_call", toolCall: { id: "probe-call", name: "probe_echo", arguments: {} } },
      { kind: "text", text: "This request must not be sent." },
    ] });
    const submission = await conversation.submit({ type: "input", content: "Use the synthetic tool." }, context);
    const settled = await submission.wait(context);
    assert.equal(settled.status, "done");
    const requests = (await fake.stats()).totalPhysicalRequests;
    assert.equal(requests, 1);
    return requests;
  } finally {
    try { await harness?.close(context); } finally { await fake.stop(); }
  }
}

if (childDirectory) {
  const { harness } = await openTrace();
  const parent = await harness.root(context);
  const id = await parent.commit((tx) => tx.createTask(anchor, null, {
    ownership: { kind: "conversation" }, background: true,
  }), context);
  await parent.abort(context);
  harness.resume();
  await until(() => existsSync(barrier) ? id : undefined);
} else {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--crash-child", directory],
    { windowsHide: true, stdio: ["ignore", "inherit", "inherit"] });
  const childExit = once(child, "exit");
  try {
    await until(() => existsSync(barrier) ? true : undefined);
    assert.ok(child.pid);
    const kill = killProcessForce(child.pid!);
    assert.equal(kill.status, 0, kill.stderr.toString());
    await childExit;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }

  const { harness, storage } = await openTrace();
  try {
    assert.equal((await harness.inspect(context)).scheduling, "paused");
    const observation = await harness.observeTaskGraph({ advance() {}, end() {} }, context);
    const node = Object.values(observation.value.tasks).find((task) => task.kind === anchor.definition.name);
    assert.ok(node?.background);
    assert.equal(node.conversations.length, 1);
    const childHandle = await harness.conversation(node.conversations[0]!, context);
    assert.equal((await childHandle?.agent(context))?.maxTurns, 2);
    assert.equal((await storage.scanConversations({ ownerTaskId: node.id }, 1, undefined, context)).items.length, 1);
    const parent = await harness.root(context);
    harness.resume();
    const taskId = node.id as TaskId<string>;
    await until(async () => {
      const task = await harness.getTask(taskId, context);
      return task?.state.status === "terminal" ? task.state : undefined;
    });
    const page = await parent.entries({ order: "ascending" }, 10, undefined, context);
    const reports = page.items.filter((entry) => entry.kind === "probe.report");
    assert.equal(reports.length, 1);
    const fork = await parent.fork(reports[0]!.id, {
      ownership: { kind: "ownerless" },
      agent: { maxTurns: 7 },
      init: async (tx, id) => { await tx.appendEntry(id, { kind: "probe.fork-init" }); },
    }, context);
    const forkEntries = await fork.entries({ order: "ascending" }, 10, undefined, context);
    assert.equal(forkEntries.items.at(-1)?.kind, "probe.fork-init");
    assert.equal((await fork.agent(context)).maxTurns, 7);
    assert.equal(await harness.abortTask(taskId, context), "terminal");
    const physicalRequests = await probeAfterTools();
    console.log(JSON.stringify({ status: "PASS", node: process.version, sqlite: process.versions.sqlite,
      forcedReopen: true, backgroundSurvivedParentAbort: true, ownedChildren: 1, durableReports: 1, atomicForkInit: true,
      afterToolsTerminated: true, physicalRequests }));
  } finally {
    await harness.close(context);
  }
  removeTestScratch(directory, "aegis-stage3-sdk-");
}
