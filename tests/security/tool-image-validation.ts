import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels, createProvider } from "@earendil-works/pi-ai";
import { estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import { stream, streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { createReadOnlyCodeMode } from "../../src/runtime/code-mode.ts";
import { toLlmContent } from "@earendil-works/pi-mcp";
import { createRegistry, defineExtension, defineTool, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createToolImageProcessor, installToolImageBoundary } from "../../src/runtime/extensions/tool-images.ts";
import { IMAGE_INPUT_LIMITS } from "../../src/governance/image-input.ts";
import type { Model } from "@earendil-works/pi-ai";
import { startFakeModelServer } from "../fakes/client.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r14c-probe-"));
const fake = await startFakeModelServer(path.join(root, "model"));
const positive = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNwaVgFAAJ6AW/JrutGAAAAAElFTkSuQmCC";
const corrupt = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNwaVgFAAJ6AW/JrutGAAAAAElFTkSuQmCD";
const tooLarge = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNwaVgFAAJ6AW/JrutGAAABmHRFWHRmaXh0dXJlAHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHiBcznJAAAAAElFTkSuQmCC";
const output = [positive, corrupt, tooLarge].map((data) => ({ type: "image" as const, data, mimeType: "image/png" }));
const model: Model<"openai-completions"> = { id: "r14c-probe", name: "Fixture", api: "openai-completions", provider: "fake-local", baseUrl: fake.baseUrl,
  input: ["text", "image"], inputLimits: { images: { resize: { maxWidth: 16, maxHeight: 16, maxBytes: 256 } } },
  contextWindow: 8192, maxTokens: 256, reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const models = createModels();
models.setProvider(createProvider({ id: model.provider, name: model.name, baseUrl: fake.baseUrl, models: [model],
  api: { stream, streamSimple }, auth: { apiKey: { name: "Fixture", resolve: async () =>
    ({ auth: { apiKey: "SYNTHETIC_PROBE_ONLY" }, source: "host-memory" }) } } }));
const registry = createRegistry();
const processor = createToolImageProcessor(() => []);
assert.equal(await processor.prepare(Buffer.from(positive, "base64"), "image/jpeg", { maxWidth: 16, maxHeight: 16, maxBytes: 256 }), undefined);
const boundary = installToolImageBoundary(processor,
  () => ({ model, contract: { ...IMAGE_INPUT_LIMITS, verifiedLiveWire: false } }));
const codeMode = createReadOnlyCodeMode({
  prepareImages: boundary.prepare, markers: () => [], canCall: () => false,
});
registry.install(codeMode.extension);
registry.install(defineExtension({ name: "synthetic-mcp", tools: [defineTool({ name: "probe_mcp",
  description: "Return synthetic MCP images.", parameters: { type: "object", properties: {} },
  async execute(_args, api) {
    return { output: await boundary.prepare(String(api.conversationId), toLlmContent({ content: output })) };
  } })] }));
registry.install(boundary.extension);
const trace = path.join(root, "pi-durable.sqlite");
let harness: Harness | undefined;
try {
  let fileCalls = 0;
  const env = new Proxy({}, { get: (_,key) => {
    if (key === "createTempDir" || key === "writeFile") fileCalls++;
    return undefined;
  } }) as import("@earendil-works/pi-durable/env").ExecutionEnv;
  harness = await Harness.open(await openNodeSqliteStorage(trace), { registry, models, env: () => env }, context);
  const conv = await harness.createConversation({ ownership: { kind: "ownerless" },
    agent: { model: { provider: model.provider, modelId: model.id } } }, context);
  const code = output.map(({data}) => `image({type:"image",mimeType:"image/png",data:String.fromCharCode(...${JSON.stringify([...data].map(c => c.charCodeAt(0)))})});`).join("\n");
  await fake.queue({ scripts: [
    { kind: "tool_call", toolCall: { name: "probe_mcp", id: "mcp", arguments: {} } },
    { kind: "tool_call", toolCall: { name: "codemode", id: "code", arguments: { code } } },
    { kind: "text", text: "Synthetic image probe completed." },
  ] });
  assert.equal((await (await conv.submit({ type: "input", content: "合成图像测试".repeat(400) }, context)).wait(context)).status, "done");
  const messages = (await conv.context(context)).messages;
  const tools = messages.filter((item) => item.role === "toolResult");
  for (const tool of tools) {
    const rendered = JSON.stringify(tool.content);
    assert.equal(tool.content.filter((part) => part.type === "image").length, 1, rendered.slice(0, 500));
    assert.match(rendered, /图片未发送/);
  }
  assert.equal(tools.length, 2);
  assert.equal(fileCalls,0);
  await harness.close(context);
  harness = undefined;
  const persisted = readFileSync(trace);
  const db = new DatabaseSync(trace, {readOnly:true});
  const leaked = [];
  for (const {name} of db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()) {
    const rows = db.prepare("SELECT * FROM " + name).all();
    for (const row of rows) for (const [key, value] of Object.entries(row)) {
      if (typeof value === "string" && (value.includes(corrupt) || value.includes(tooLarge))) leaked.push({ table:name, key, kind: row.kind, corrupt: value.includes(corrupt), oversized:value.includes(tooLarge) });
    }
  }
  db.close();
  assert.ok(!persisted.includes(corrupt) && !persisted.includes(tooLarge));
  assert.deepEqual(leaked, []);
  assert.ok(persisted.includes(positive));
  const stats = await fake.stats();
  assert.equal(stats.totalPhysicalRequests, 3);
  console.log(JSON.stringify({ status:"PASS", node:process.version, sqlite:process.versions.sqlite,
    mcpAndCodeModeStoredImages:tools.length, invalidAndOversizedStored:0, physicalRequests:stats.totalPhysicalRequests,
    chineseCharacters:2400, estimatedTokens:estimateMessageTokens(messages[0]!) }));
} finally {
  await harness?.close(context);
  await codeMode.close();
  await fake.stop();
  rmSync(root, { recursive: true, force: true });
}
