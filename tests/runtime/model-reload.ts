import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { listOperatorModelCatalog, resolveOperatorModel } from "../../src/runtime/models.ts";
import { killProcessForce } from "../fakes/platform-helpers.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";
import { eventually } from "../fakes/cognitive-fixture.ts";
import { pageHeaders } from "../../evals/v5-m6/prepare.ts";

const catalog = listOperatorModelCatalog();
for (const id of ["deepseek", "openai", "anthropic", "google", "mistral"]) {
  const entry = catalog.find((provider) => provider.id === id)?.models.find((model) => model.apiKeySupported);
  assert.ok(entry);
  const endpoint = entry.defaultBaseUrl!;
  assert.ok(resolveOperatorModel(id, entry.id, endpoint));
}
assert.equal(resolveOperatorModel("custom-openai", "test", "http://localhost:9000/v1",
  { apiMode: "custom-openai" }), null);

const root = mkdtempSync(path.join(tmpdir(), "aegis-v31-model-"));
const markerA = "SYNTHETIC_V31_ROTATE_ALPHA";
const markerB = "SYNTHETIC_V31_ROTATE_BRAVO";
const observed: { key: string; cap: number }[] = [];
let interruptNext = false;
let leakedPartial = false;
const fake = createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  if (text.includes("incomplete-before-restart")) leakedPartial = true;
  const input = JSON.parse(text);
  const cap = input.max_tokens ?? input.max_completion_tokens;
  const key = req.headers.authorization;
  observed.push({ key: key === "Bearer " + markerA ? "A" : key === "Bearer " + markerB ? "B" : key === undefined ? "none" : "other", cap });
  const delta = (entry: { role?: string; content?: string }, finish_reason: string | null) => {
    const data = { id: "synthetic", object: "chat.completion.chunk", created: 1, model: input.model,
      choices: [{ index: 0, delta: entry, finish_reason }],
      ...(finish_reason ? { usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } } : {}) };
    res.write("data: " + JSON.stringify(data) + "\n\n");
  };
  res.writeHead(200, { "content-type": "text/event-stream" });
  if (interruptNext) {
    interruptNext = false;
    delta({role:"assistant",content:"incomplete-before-restart"},null);
    return; // Only a disconnect can finish this attempt. Recovery must resume it.
  }
  delta({ role: "assistant", content: observed.length === 3 ? "Synthetic compact summary" : "Long synthetic passage. ".repeat(510) }, null);
  delta({}, observed.length === 1 ? "length" : "stop");
  res.end("data: [DONE]\n\n");
});
fake.listen(0, "127.0.0.1");
await once(fake, "listening");
const address = fake.address();
assert.ok(address && typeof address !== "string");
const modelBase = "http://127.0.0.1:" + address.port + "/v1";
const token = "SYNTHETIC_V31_OPERATOR_CONSOLE";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AEGISPI_/iu.test(key)));
const removed = { provider: "huggingface", modelId: "Qwen/Qwen3.8-Flash-Next", baseUrl: "https://router.huggingface.co/v1" };
execFileSync(process.execPath, ["src/index.ts", "--data-dir", root, "--initialize-only"], { env });
writeFileSync(path.join(root, "operator-connections.json"), JSON.stringify({
  model: { ...removed, connectionId: "synthetic", credentialRef: "" },
}));
const child = spawn(process.execPath, ["src/index.ts", "--port", "0", "--data-dir", root],
  { env: { ...env, AEGISPI_CONSOLE_TOKEN: token }, stdio: ["ignore", "pipe", "pipe"] });
const closed = once(child, "close");
let stdout = "";
let stderr = "";
child.stdout.on("data", (data) => stdout += String(data));
child.stderr.on("data", (data) => stderr += String(data));
try {
  const origin = await eventually(() => Promise.resolve(/"baseUrl":"(http:\/\/127\.0\.0\.1:\d+)"/u.exec(stdout)?.[1]), 20_000)
    .catch(() => { throw new Error("Host startup failed: " + stderr.replaceAll(root, "<fixture>")); });
  let cookie = "";
  const call = (url: string, method = "GET", body?: unknown, headers: Record<string,string> = {}) => fetch(origin + url, {
    method, headers: { origin, cookie: cookie || "", ...headers, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const auth = await call("/api/auth/login", "POST", { token });
  assert.equal(auth.status, 200);
  cookie = auth.headers.get("set-cookie")!.split(";")[0]!;
  assert.equal((await call("/api/conversations", "POST", {})).status, 409);
  const settings = "/api/operator-settings";
  const suspended = await (await call(settings)).json();
  assert.equal(suspended.connections.active.model, undefined);
  assert.equal(suspended.connections.saved.model.modelId, removed.modelId);
  assert.equal(suspended.connections.modelWarning, "unverified_model_profile");
  assert.equal(suspended.connections.pendingRestart, false);
  for (const [target, reason] of [[removed, "unverified_model_profile"],
      [{ ...removed, modelId: "Qwen/Qwen3-14B", baseUrl: "https://changed.invalid/v1" }, "model_endpoint_changed"]] as const) {
    const response = await call(settings + "/connections", "PUT", { ...target, kind: "model", authorize: true, secret: markerA });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, reason);
  }
  assert.equal(observed.length, 0);
  const model = { kind: "model", authorize: true, provider: "custom-openai", apiMode: "custom-openai", modelId: "synthetic-v31",
    allowLoopback: true, baseUrl: modelBase, contextWindow: 32000, maxTokens: 4096, inputPerMTokMu: 0, outputPerMTokMu: 0 };
  for (const baseUrl of ["https://10.2.3.4/v1", "https://169.254.169.254/v1", modelBase]) {
    const res = await call(settings + "/connections", "PUT", { ...model, baseUrl, allowLoopback: false, secret: markerA });
    assert.equal(res.status, 400);
  }
  const save = async (secret: string) => {
    const rates = secret === markerB ? { inputPerMTokMu: 1_000_000, outputPerMTokMu: 2_000_000 } : {};
    const response = await call(settings + "/connections", "PUT", { ...model, ...rates, secret });
    const payload = await response.text();
    assert.equal(response.status, 200, payload);
    assert.ok(![markerA, markerB].some((value) => payload.includes(value)));
    const state = JSON.parse(payload);
    assert.equal(state.connections.modelWarning, undefined);
    assert.equal(state.connections.pendingRestart, false);
    assert.equal(state.connections.active.model.modelId, model.modelId);
    assert.equal(state.settings.active.routerMaxTokens, 4096);
  };
  assert.equal((await call(settings + "/connections", "PUT", { ...model, trustProfile: "standard", secret: markerA })).status, 400);
  await save(markerA);
  // The CLI tracks outstanding requests for restart. Its wrapper must preserve
  // the adapter's real socket without trusting forwarded headers.
  const post = async (route: string, body: object) => {
    const res = await call("/api/" + route, "POST", body);
    assert.equal(res.status, 200, route);
    return res.json();
  };
  const local = await post("conversations", {});
  const identity = { conversationId: local.conversationId, runtimeEpoch: local.runtimeEpoch };
  const { projectId } = await post("projects/save", { action: "create", receipt: "create", name: "Local", goal: "Review" });
  const { sources } = await post("projects/search", { kind: "conversation", exactId: local.conversationId });
  await post("projects/save", { action: "link", receipt: "link", projectId, expectedRevision: 1,
    source: { kind: "conversation", id: local.conversationId, version: sources[0].version } });
  const forwarded = await fetch(origin + "/api/projects/context", { method: "POST",
    headers: { origin, cookie, "content-type": "application/json", "x-forwarded-for": "127.0.0.1" },
    body: JSON.stringify(identity) });
  assert.equal(forwarded.status, 200);
  assert.equal((await forwarded.json()).context.directory.localAvailable, false);
  assert.equal((await post("projects/context", identity)).context.directory.localAvailable, true);
  assert.equal(observed.length, 0);
  assert.equal((await call(settings, "PATCH", { trustProfile: "strict" })).status, 400);
  const create = await call("/api/conversations", "POST", {});
  assert.equal(create.status, 200);
  const { conversationId, runtimeEpoch } = await create.json();
  const route = "/api/conversations/" + conversationId;
  const snapshot = async () => {
    const res = await call(route + "/snapshot");
    assert.equal(res.status, 200);
    return res.json();
  };
  const send = async (i: number) => {
    const res = await call(route + "/chat", "POST", { content: "Synthetic question " + i + ". ".repeat(1500),
      chatKey: "synthetic-v31-" + i, runtimeEpoch });
    assert.ok(res.ok, "Chat rejected: " + await res.text());
    return eventually(async () => {
      const state = await snapshot();
      return !state.foreground?.running && state.messages.filter((m: { role: string }) => m.role === "assistant").length >= i && state;
    });
  };
  const first = await send(1);
  assert.ok(first.messages.find((m: { truncated?: boolean }) => m.truncated));
  await save(markerB);
  const second = await send(2);
  assert.equal(second.runtimeEpoch, runtimeEpoch);
  assert.deepEqual(observed.slice(0, 2), [{ key: "A", cap: 4096 }, { key: "B", cap: 4096 }]);
  const beforeMetrics = second.streamMetrics;
  const compact = await call(route + "/compact", "POST", { runtimeEpoch });
  assert.equal(compact.status, 200, await compact.text());
  // ADR-0027: 1.12 omits the old 3276-token SummaryRequest cap. The actual slot owns the bound.
  assert.equal(observed.length, 3);
  assert.deepEqual(observed.at(-1), { key: "B", cap: model.maxTokens });
  const ledger = new DatabaseSync(path.join(root, "aegis-gov.sqlite"), { readOnly: true });
  try {
    const bills = ledger.prepare("SELECT purpose,upper_mu,actual_mu,state,binding_json FROM budget_reservations WHERE purpose='compaction'").all();
    assert.equal(bills.length, 1);
    const bill = bills[0]!;
    assert.equal(bill.upper_mu, model.contextWindow + 2 * model.maxTokens);
    assert.equal(bill.actual_mu, 30);
    assert.equal(bill.state, "SETTLED");
    const binding = JSON.parse(String(bill.binding_json));
    assert.deepEqual([binding.provider, binding.modelId, binding.baseUrl, binding.priceVersion],
      [model.provider, model.modelId, modelBase, "operator-custom-v1"]);
  } finally { ledger.close(); }
  assert.deepEqual((await snapshot()).streamMetrics, beforeMetrics);
  await save("");
  // Compaction changes the number of visible messages. Observe the next physical call directly.
  const sent = await call(route + "/chat", "POST", { content: "Synthetic unauthenticated loopback",
    chatKey: "synthetic-v31-no-key", runtimeEpoch });
  assert.ok(sent.ok);
  await eventually(() => Promise.resolve(observed.length >= 4));
  assert.equal(observed.at(-1)?.key, "none");
  for (const name of ["operator-connections.json", "aegis-gov.sqlite", "aegis-gov.sqlite-wal", "pi-durable.sqlite", "pi-durable.sqlite-wal"]) {
    const file = path.join(root, name);
    if (existsSync(file)) {
      const content = readFileSync(file);
      assert.ok(!content.includes(markerA) && !content.includes(markerB), name);
    }
  }
  await eventually(async () => !(await snapshot()).foreground?.running);
  const work = mkdtempSync(path.resolve("reload-local-"));
  try {
    const selection = { projectId, revision: 2, root: work, write: true, includeFuture: true,
      trust: "once", results: true, files: true };
    const { directory } = await post("projects/context", { ...identity, selection: { ...selection, mode: "directoryPreview" } });
    await post("projects/context", { ...identity, selection: { ...selection, mode: "directoryAllow",
      fingerprint: directory.fingerprint, read: true, disclose: true, acceptAccountRisk: true } });
    const localRoute = "conversations/" + local.conversationId;
    const before = observed.length;
    const endpoint = "/api/" + localRoute + "/chat";
    const turn = { runtimeEpoch, chatKey: "local-after-switch", content: "Synthetic local turn" };
    assert.equal((await call(endpoint, "POST", turn)).status, 409);
    assert.equal(observed.length, before);
    assert.equal((await call(endpoint, "POST", turn, pageHeaders())).status, 200);
    await eventually(async () => observed.length > before && !(await (await call("/api/" + localRoute + "/snapshot")).json()).foreground?.running);
    assert.deepEqual(observed.slice(before), [{ key: "none", cap: 4096 }]);
  } finally { await rmDirWithRetry(work); }
  for (let cycle=0; cycle<3; cycle++) {
    const stream = await call("/api/events");
    assert.equal(stream.status,200);
    let drained = false;
    void stream.arrayBuffer().then(()=>{drained=true;},()=>{drained=true;});
    const before: number = observed.length;
    const reservations = () => {
      const db = new DatabaseSync(path.join(root,"aegis-gov.sqlite"),{readOnly:true});
      try { return Number(db.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n); }
      finally { db.close(); }
    };
    const previous = reservations();
    interruptNext = true;
    const response = await call(route + "/chat","POST",{
      content:"Synthetic restart",chatKey:"restart-"+cycle,runtimeEpoch
    });
    assert.equal(response.ok,true);
    await eventually(async()=>observed.length>before);
    assert.equal((await snapshot()).foreground?.running,true);
    assert.equal((await call(settings+"/apply","POST")).status,202);
    const duplicate = await call(settings+"/apply","POST");
    assert.equal(duplicate.status,503);
    assert.equal((await duplicate.json()).error,"settings_busy");
    await eventually(async()=> {
      assert.equal(child.exitCode,null,"host exited during apply");
      return stdout.split('"baseUrl":"'+origin+'"').length >= cycle+3;
    },20000);
    await eventually(async()=>drained,5000);
    assert.equal((await snapshot()).runtimeEpoch,runtimeEpoch);
    await eventually(async()=>!(await snapshot()).foreground?.running);
    // The durable model checkpoint resumes on the original provider. Count both physical calls.
    assert.deepEqual(observed.slice(before),[{key:"none",cap:4096},{key:"none",cap:4096}]);
    assert.equal(reservations()-previous,2);
    const messages = (await snapshot()).messages;
    const partials = messages.filter((m:{content:unknown})=>JSON.stringify(m.content).includes("incomplete-before-restart"));
    assert.equal(partials.length,cycle+1);
    assert.ok(partials.every((m:{stopped:boolean;failed:boolean})=>m.stopped && m.failed));
    assert.equal(leakedPartial,false);
    assert.equal(messages.filter((m:{content:unknown})=>m.content==="Synthetic restart").length,cycle+1);
    console.log("PASS active SSE and in-flight restart",cycle+1);
  }
  console.log(JSON.stringify({ status: "PASS", officialCatalog: true, blockedPrivateEndpoints: 3, obsoleteProfileRejected: true,
    rotatedKeySameEpoch: true, defaultMaxTokens: 4096, compactionMaxTokens: model.maxTokens, truncation: true, compactionMetricsStable: true }));
} finally {
  killProcessForce(child.pid!);
  await closed;
  fake.closeAllConnections();
  await new Promise<void>((resolve) => fake.close(() => resolve()));
  await rmDirWithRetry(root);
}
