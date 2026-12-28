import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { DISCOVERY_GLOBALS } from "@earendil-works/pi-codemode/discovery";
import { BACKGROUND_CONTEXT, withAbortSignal, awaitWithContext } from "@earendil-works/chord/context";
import { createModels, createProvider, type Model } from "@earendil-works/pi-ai";
import { stream, streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { createRegistry, defineExtension, defineSignal, defineTool, GenerationTask, Harness, hook, ProviderDoc, ToolTask } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { HostPhaseTelemetry } from "../../src/runtime/telemetry.ts";

const contracts = spawnSync(process.execPath, ["tests/runtime/sdk-contracts.ts"], {
  encoding: "utf8", timeout: 120_000,
});
assert.ifError(contracts.error);
const report = JSON.parse(contracts.stdout) as { suite: string; nodeVersion: string; sqliteVersion: string; platform: string; results: Array<{ id: string; status: string; summary: string }> };
console.log(contracts.stdout);
assert.deepEqual([report.suite, report.nodeVersion, report.sqliteVersion, report.platform],
  ["sdk-contracts", process.version, process.versions.sqlite, process.platform]);
assert.deepEqual(report.results.map(({ id }) => id), ["S1", "S2", "S3", "S4", "S5"]);
for (const { status, summary } of report.results) {
  assert.equal(status, "PASS", summary);
}
assert.equal(contracts.status, 0);

assert.deepEqual(DISCOVERY_GLOBALS, ["api", "searchTools", "describeTool", "describeNamespace"]);
for (const parentFirst of [true,false]) {
  const parent = new AbortController(), child = new AbortController();
  const root = withAbortSignal(parent.signal, BACKGROUND_CONTEXT);
  const nested = withAbortSignal(child.signal, root);
  let complete!: (result: string) => void;
  const underlying = new Promise<string>(resolve => { complete = resolve; });
  const waiting = awaitWithContext(underlying, nested);
  (parentFirst ? parent : child).abort();
  await assert.rejects(waiting);
  assert.equal(root.abortSignal?.aborted, parentFirst);
  assert.equal(child.signal.aborted, !parentFirst);
  complete("late");
  assert.equal(await underlying, "late");
}

const model: Model<"openai-completions"> = {
  id: "synthetic-canary", name: "SDK canary", api: "openai-completions", provider: "canary",
  baseUrl: "http://127.0.0.1:1/v1", reasoning: false, input: ["text"],
  cost: { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.5 }, contextWindow: 128_000, maxTokens: 128,
  compat: { supportsUsageInStreaming: true, maxTokensField: "max_tokens" },
};

function sse(...records: object[]): Response {
  return new Response(records.map((record) => "data: " + JSON.stringify(record) + "\n\n").join("") +
    "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
}
const reply = { id: "canary-reply", model: model.id, object: "chat.completion.chunk", created: 1 };
const usage = {
  prompt_tokens: 17, completion_tokens: 5, total_tokens: 22,
  prompt_tokens_details: { cached_tokens: 7, cache_write_tokens: 2 },
};
const context = { messages: [{ role: "user" as const, content: "synthetic input", timestamp: 1 }] };
const auth = { apiKey: {
  name: "Synthetic fixture",
  resolve: async () => ({ auth: { apiKey: "synthetic-wire-fixture" }, source: "host-memory" }),
} };
const wireModels = createModels();
wireModels.setProvider(createProvider({
  id: model.provider, name: model.name, baseUrl: model.baseUrl, models: [model], auth,
  api: { stream, streamSimple },
}));
let requestUrl: string | undefined;
let requestBody: string | undefined;
const wire = wireModels.streamSimple(model, context, {
  apiKey: "synthetic-wire-fixture", maxTokens: 64, maxRetries: 0,
  async fetch(url, init) {
    requestUrl = String(url);
    requestBody = typeof init?.body === "string" ? init.body : undefined;
    return sse(
      { ...reply, choices: [{ index: 0, delta: { content: "wire " }, finish_reason: null }] },
      { ...reply, choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] },
      { ...reply, choices: [], usage },
    );
  },
});
let delta = "";
for await (const event of wire) if (event.type === "text_delta") delta += event.delta;
const result = await wire.result();
assert.equal(requestUrl, model.baseUrl + "/chat/completions");
assert.ok(requestBody, "SDK did not send a JSON request body");
const body = JSON.parse(requestBody);
assert.equal(body.model, model.id);
assert.equal(body.stream, true);
assert.equal(body.stream_options.include_usage, true);
assert.equal(body.max_tokens, 64);
assert.deepEqual(body.messages, [{ role: "user", content: "synthetic input" }]);
assert.equal(delta, "wire ok");
assert.equal(result.stopReason, "stop");
assert.equal(result.responseId, reply.id);
assert.deepEqual(result.content.map((block) => block.type === "text" && block.text), ["wire ok"]);
assert.deepEqual([result.usage.input, result.usage.output, result.usage.cacheRead, result.usage.cacheWrite,
  result.usage.totalTokens], [8, 5, 7, 2, 22]);
console.log("pi-ai streaming wire and usage PASS");

const telemetry = new HostPhaseTelemetry();
const modelContexts: Array<Parameters<HostPhaseTelemetry["resolve"]>[0]> = [];
let calls = 0;
const models = createModels();
models.setProvider(createProvider<"openai-completions">({
  id: model.provider, name: model.name, baseUrl: model.baseUrl, models: [model], auth,
  api: { stream, streamSimple(_selected, ctx, options) {
    modelContexts.push(options?.telemetry);
    return streamSimple(model, ctx, { ...options, apiKey: "synthetic-wire-fixture",
      async fetch() {
        if (++calls === 1) return sse({
          ...reply, choices: [{ index: 0, delta: { tool_calls: [
            { index: 0, id: "canary-tool", type: "function", function: { name: "canary_tool", arguments: "{}" } },
          ] }, finish_reason: "tool_calls" }], usage,
        });
        return sse({ ...reply, choices: [{ index: 0, delta: { content: "done" }, finish_reason: "stop" }], usage });
      },
    });
  } },
}));
const signal = defineSignal({ name: "canary.release", version: 1, schema: { type: "string" } as const });
const key = "gate";
const ends: string[] = [];
const extension = defineExtension({
  name: "canary",
  tools: [defineTool({
    name: "canary_tool", description: "Wait for a synthetic signal", parameters: { type: "object", properties: {} },
    async execute() { return { output: [{ type: "text", text: "done" }] }; },
  })],
  hooks: [hook(GenerationTask, { onRunEnd(end) { ends.push(end.kind); } }), hook(ToolTask, { async beforeTool(_call, api, ctx) {
    const received = await api.readSignal(signal, key, ctx);
    if (!received) return { sleep: { signals: [signal.key(key)] } };
  } })],
});
const registry = createRegistry();
registry.install(extension);
const directory = mkdtempSync(path.join(tmpdir(), "aegis-sdk-canary-"));
const storage = await openNodeSqliteStorage(path.join(directory, "pi-durable.sqlite"));
let harness: Awaited<ReturnType<typeof Harness.open>> | undefined;
try {
  harness = await Harness.open(storage, { models, registry, telemetry, settings: { stream: { maxRetries: 0 } } }, BACKGROUND_CONTEXT);
  const agent = { model: { provider: model.provider, modelId: model.id }, extensions: [extension] };
  const conversation = await harness.root(BACKGROUND_CONTEXT, { agent });
  const submission = await conversation.submit({ type: "input", requestId: "canary-input", content: "start" }, BACKGROUND_CONTEXT);
  let sleeping;
  for (let attempt = 0; attempt < 150 && !sleeping; attempt++) {
    sleeping = (await harness.inspect(BACKGROUND_CONTEXT)).tasks.find((task) =>
      task.record.kind === "pi.tool" && task.state.kind === "sleeping");
    if (!sleeping) await setTimeout(20);
  }
  assert.ok(sleeping, "Canary tool did not sleep");
  const span = modelContexts[0];
  assert.ok(span, "SDK did not provide model phase context");
  const phase = telemetry.resolve(span);
  assert.ok(phase, "SDK phase name or attributes changed");
  assert.equal(phase.taskName, "pi.generation");
  assert.ok(Number.isSafeInteger(phase.taskId));
  assert.equal(telemetry.resolve(span), phase);
  assert.equal(telemetry.resolve({ ...span }), undefined);
  console.log("pi.durable.phase and WeakMap identity PASS");

  const delivered = await harness.signal(sleeping.record.id, signal, key, "synthetic-value", BACKGROUND_CONTEXT);
  assert.equal(delivered, "delivered");
  const task = await harness.getTask(sleeping.record.id, BACKGROUND_CONTEXT);
  const memo = task?.memos?.["pi.signal." + signal.name + "/" + key];
  assert.ok(memo && typeof memo === "object" && "value" in memo);
  assert.equal(memo.value, "synthetic-value");
  console.log("pi.signal memo shape PASS");

  assert.equal((await submission.wait(BACKGROUND_CONTEXT)).status, "done");
  assert.deepEqual(ends, ["answered"]);
  const parent = await harness.snapshot(ProviderDoc, conversation.id, BACKGROUND_CONTEXT);
  const entries = await conversation.entries({ order: "ascending" }, 10, undefined, BACKGROUND_CONTEXT);
  assert.ok(entries.items[0]);
  const fork = await conversation.fork(entries.items[0].id, { agent, ownership: { kind: "ownerless" } }, BACKGROUND_CONTEXT);
  const child = await harness.snapshot(ProviderDoc, fork.id, BACKGROUND_CONTEXT);
  assert.ok(parent?.sessionId && child?.sessionId);
  assert.notEqual(fork.id, conversation.id);
  assert.notEqual(child.sessionId, parent.sessionId);
  assert.equal((await harness.snapshot(ProviderDoc, conversation.id, BACKGROUND_CONTEXT))?.sessionId, parent.sessionId);
  console.log("ProviderDoc fork session isolation PASS");
  calls = 0;
  const running = await conversation.submit({type:"input",requestId:"running",content:"hold"}, BACKGROUND_CONTEXT);
  for (let i=0; i<150; i++) {
    if ((await harness.inspect(BACKGROUND_CONTEXT)).tasks.some(t => t.record.kind==="pi.tool" && t.state.kind==="sleeping")) break;
    await setTimeout(20);
  }
  const queued = await conversation.submit({type:"input",requestId:"queued",content:"pending"}, BACKGROUND_CONTEXT);
  const stopped = await conversation.abort(BACKGROUND_CONTEXT);
  assert.equal(stopped.withdrawn.length,1);
  assert.equal(stopped.withdrawn[0]?.conversationId, conversation.id);
  for (const item of [running, queued]) assert.equal((await item.wait(BACKGROUND_CONTEXT)).status,"unanswered");
  assert.deepEqual(ends, ["answered","unanswered"]);
  assert.equal(calls,1);
  console.log("online run ends and withdrawn queue PASS");
} finally {
  try {
    if (harness) await harness.close(BACKGROUND_CONTEXT);
    else await storage.close(BACKGROUND_CONTEXT);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
