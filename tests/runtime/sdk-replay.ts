import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels, createProvider, type Model } from "@earendil-works/pi-ai";
import { stream, streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import { createRegistry, defineExtension, defineTool, Harness, hook, ToolTask } from "@earendil-works/pi-durable";
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { startFakeModelServer } from "../fakes/client.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-code-replay-"));
const fake = await startFakeModelServer(path.join(root, "model"));
const sandbox = new CodemodeSandbox({ memoryLimitBytes: 16 * 1024 * 1024 });
const stats = { before: [] as string[], after: [] as string[], slowAttempts: 0, completedReads: 0, writes: 0, unpinned: 0 };
let checkpoint!: () => void;
const reached = new Promise<void>((resolve) => { checkpoint = resolve; });
let resume!: () => void;
const resumed = new Promise<void>((resolve) => { resume = resolve; });
const fixtureKey = "SYNTHETIC_SDK_CODEMODE";
const input = { type: "object", properties: {} } as const;
const registry = createRegistry();
registry.install(createCodemodeExtension({ sandbox, models: false }));
registry.install(defineExtension({
  name: "read-only-contract-fixture",
  tools: [
    defineTool({ name: "probe_read", description: "Use a local read fixture.", callers: ["tools"], deferred: true, replay: "safe",
      parameters: input, async execute() {
        stats.completedReads++;
        return { output: [{ type: "text", text: fixtureKey }] };
      } }),
    defineTool({ name: "probe_slow", description: "Wait for a local read fixture.", callers: ["tools"], deferred: true, replay: "safe",
      parameters: input, async execute(_args, _api, ctx) {
        stats.slowAttempts++;
        checkpoint();
        await Promise.race([resumed, new Promise<never>((_resolve, reject) => {
          ctx.abortSignal?.addEventListener("abort", () => reject(ctx.abortSignal?.reason), { once: true });
        })]);
        return { output: [{ type: "text", text: "second read" }] };
      } }),
    defineTool({ name: "probe_unpinned", description: "An unpinned read fixture.", callers: ["tools"], deferred: true,
      parameters: input, async execute() { stats.unpinned++; return { output: [] }; } }),
    defineTool({ name: "probe_write", description: "A main-conversation-only fixture.", callers: ["model"],
      parameters: input, async execute() { stats.writes++; return { output: [] }; } }),
  ],
  hooks: [hook(ToolTask, {
    beforeTool(call) {
      if (call.parent) stats.before.push(call.name);
      if (call.name === "probe_unpinned") return { block: "fixture_pin_denied" };
      return undefined;
    },
    afterTool(call, result) {
      if (call.parent) stats.after.push(call.name);
      return call.name === "probe_read" ? { ...result, output: [{ type: "text", text: "first read redacted" }] } : result;
    },
  })],
}));
const model: Model<"openai-completions"> = { id: "code-replay-fixture", name: "Fixture", api: "openai-completions",
  provider: "fake-local", baseUrl: fake.baseUrl, reasoning: false, input: ["text"], contextWindow: 8192, maxTokens: 256,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const models = createModels();
models.setProvider(createProvider({ id: model.provider, name: model.name, baseUrl: fake.baseUrl, models: [model], api: { stream, streamSimple },
  auth: { apiKey: { name: "Fixture", resolve: async () => ({ auth: { apiKey: fixtureKey }, source: "host-memory" }) } } }));
const open = async () => Harness.open(await openNodeSqliteStorage(path.join(root, "trace.sqlite")), { registry, models }, context);
let harness: Awaited<ReturnType<typeof open>> | undefined;
try {
  harness = await open();
  const conv = await harness.createConversation({ ownership: { kind: "ownerless" },
    agent: { model: { provider: model.provider, modelId: model.id } } }, context);
  await fake.queue({ scripts: [
    { kind: "tool_call", toolCall: { id: "replay", name: "codemode", arguments: { code: `
      const first = await tools.probe_read({});
      const second = await tools.probe_slow({});
      let denied = 0;
      try { await tools.probe_write({}); } catch { denied++; }
      try { await tools.probe_unpinned({}); } catch { denied++; }
      return [first, second, denied, typeof models];` } } },
    { kind: "text", text: "Fixture complete." },
  ] });
  const sub = await conv.submit({ type: "input", content: "Check durable code replay." }, context);
  const timeout = AbortSignal.timeout(7000);
  await Promise.race([reached, new Promise<never>((_resolve, reject) => timeout.addEventListener("abort", () => reject(timeout.reason)))]);
  assert.equal(stats.completedReads, 1);
  await harness.close(context);
  harness = await open();
  resume();
  const restored = await harness.submission(sub.id, context);
  assert.equal((await restored?.wait(context))?.status, "done");
  const result = await (await harness.conversation(conv.id, context))!.context(context);
  const outputs = JSON.stringify(result.messages.filter((message) => message.role === "toolResult"));
  assert.match(outputs, /first read redacted/);
  assert.match(outputs, /second read/);
  assert.doesNotMatch(outputs, new RegExp(fixtureKey));
  assert.equal(stats.completedReads, 1);
  assert.equal(stats.slowAttempts, 2);
  assert.equal(stats.writes + stats.unpinned, 0);
  assert.deepEqual(stats.before.sort(), ["probe_read", "probe_slow", "probe_unpinned"]);
  assert.deepEqual(stats.after.sort(), ["probe_read", "probe_slow", "probe_unpinned"]);
  assert.equal((await fake.stats()).totalPhysicalRequests, 2);
  console.log(JSON.stringify({ ...stats, physicalModelRequests: 2, node: process.version, sqlite: process.versions.sqlite }));
} finally {
  resume();
  await harness?.close(context);
  await sandbox.close();
  await fake.stop();
  rmSync(root, { recursive: true, force: true });
}
