import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { getVerifiedModelBoundContract, HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { createHostModelsEgress, resolveOperatorModel, validateOutgoingWireRequestForContract, type ModelSlotConfig } from "../../src/runtime/models.ts";
import { HostPhaseTelemetry } from "../../src/runtime/telemetry.ts";
import { startWebServer } from "../../src/web/server.ts";
import { launchReliableHeadlessBrowser, parseWeek2CliArgs } from "../support/cli-helpers.ts";
import { captureConsole, watchConsole } from "../support/browser-evidence.ts";

const evidenceDir = parseWeek2CliArgs(process.argv.slice(2)).evidenceDir;

const baseUrl = "https://api.deepseek.com";
const contract = getVerifiedModelBoundContract("deepseek", "deepseek-flash")!;
for (const level of ["off", "low", "high", "max"] as const) {
  const wire = { model: "deepseek-flash", max_tokens: 64, thinking: { type: level === "off" ? "disabled" : "enabled" },
    ...(level === "off" ? {} : { reasoning_effort: level }) };
  const valid = (body: unknown) => validateOutgoingWireRequestForContract(JSON.stringify(body), wire.model, 64, contract, level).ok;
  assert.equal(valid(wire), true);
  assert.equal(valid({ ...wire, max_tokens: 65 }), false);
  assert.equal(valid({ ...wire, reasoning_effort: level === "max" ? "high" : "max" }), false);
  assert.equal(valid({ ...wire, thinking: undefined }), false);
}

const dir = mkdtempSync(path.join(tmpdir(), "aegis-thinking-"));
const profile = resolveOperatorModel("deepseek", "deepseek-flash", baseUrl)!;
const vault = new HostCredentialVault();
const egressPolicy = { stage: 3 as const, allowedRemoteModelHosts: [new URL(baseUrl).hostname] };
const makeSlot = (slotName: "router" | "worker", priceVersion: string, maxTokens: number): ModelSlotConfig => {
  vault.registerSlot({ slotId: priceVersion, provider: "deepseek", allowedBaseUrls: [baseUrl],
    allowedModelIds: ["deepseek-flash"], priceVersion }, "SYNTHETIC_THINKING_FIXTURE", egressPolicy);
  return { slotName, provider: "deepseek", modelId: "deepseek-flash", baseUrl, outboundAuthorized: true,
    credentialSlotId: priceVersion, maxTokens, contextWindow: 1_000_000,
    priceSchedule: { ...profile.priceSchedule!, priceVersion }, thinkingLevel: slotName === "worker" ? "high" : "off" };
};
const old = makeSlot("worker", "fixture-old", 64);
const router = makeSlot("router", "fixture-router", 64);
const next = makeSlot("worker", "fixture-next", 48);
const requests: Array<{ max_tokens: number; reasoning_effort?: string; thinking: { type: string };
  messages: Array<{ role: string; reasoning_content?: string }> }> = [];
const heldStreams: Array<(tool?: boolean) => void> = [];
const transport: typeof fetch = async (_input, init) => {
  const body = JSON.parse(String(init?.body)) as (typeof requests)[number];
  requests.push(body);
  writeFileSync(path.join(dir, "fixture-count.json"), JSON.stringify(requests.length));
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      const chunk = (delta: Record<string, unknown>, finish: string | null) => {
        controller.enqueue(encoder.encode("data: " + JSON.stringify({
          id: "synthetic", model: "deepseek-flash", choices: [{ index: 0, delta, finish_reason: finish }],
          ...(finish ? { usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20,
            completion_tokens_details: { reasoning_tokens: 4 } } } : {}),
        }) + "\n\n"));
      };
      if (body.reasoning_effort) chunk({ reasoning_content: "synthetic reasoning" }, null);
      heldStreams.push((tool) => {
        if (tool) {
          chunk({ tool_calls: [{ index: 0, id: "call_synthetic", type: "function",
            function: { name: "tool_search", arguments: '{"query":"synthetic"}' } }] }, null);
          chunk({}, "tool_calls");
        } else chunk({ content: heldStreams.length === 6
          ? "已完成本地核对。\n\n```text\nfixture: matched\n```\n\n<b data-fixture-html>普通文本</b>\n![合成图片](https://example.invalid/fixture.png)"
          : "synthetic answer" }, "stop");
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      });
    },
  }), { headers: { "content-type": "text/event-stream" } });
};
const host = await AegisHostRuntime.start({
  dataDir: dir, vault, egressPolicy, followActiveModelSlots: true, modelSlots: [router, old],
  smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "synthetic@local.test" },
  fetchImpl: transport,
});
const token = "SYNTHETIC_OPERATOR_THINKING_TOKEN";
const web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: token });
let edge: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
async function until(check: () => boolean | Promise<boolean>) {
  const deadline = performance.now() + 10_000;
  while (!await check()) {
    assert.ok(performance.now() < deadline, "timed out waiting for fixture condition");
    await delay(30);
  }
}
try {
  const login = await fetch(web.baseUrl + "/api/auth/login", { method: "POST", headers: { origin: web.baseUrl, "content-type": "application/json" }, body: JSON.stringify({ token }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const conv = await host.createManagedConversation({ slotName: "worker" });
  const id = String(conv.id);
  const prefix = web.baseUrl + "/api/conversations/" + id;
  const turn = (chatKey: string) => host.submitChatCommand({ runtimeEpoch: host.runtimeEpoch, conversationId: id, principalId: "owner", chatKey, content: "Synthetic prompt " + chatKey });
  assert.equal((await turn("first")).ok, true);
  await until(() => heldStreams.length === 1);
  assert.deepEqual([requests[0]?.reasoning_effort, requests[0]?.max_tokens], ["high", 64]);
  const stream = await fetch(prefix + "/events", { headers: { cookie }, signal: AbortSignal.timeout(5000) });
  const reader = stream.body!.getReader();
  let streamed = "";
  while (!streamed.includes("synthetic reasoning")) {
    const frame = await reader.read();
    assert.equal(frame.done, false);
    streamed += new TextDecoder().decode(frame.value);
  }
  await reader.cancel();
  edge = await launchReliableHeadlessBrowser();
  const { cdp } = edge;
  const browserVersion = await cdp.send<{ product: string }>("Browser.getVersion");
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Network.setCookie", { url: web.baseUrl, name: cookie.split("=")[0], value: cookie.slice(cookie.indexOf("=") + 1),
    httpOnly: true, sameSite: "Strict" });
  await cdp.send("Page.navigate", { url: web.baseUrl });
  await cdp.waitFor("document.querySelector('[data-activity-ticker]')?.textContent.includes('正在思考')");
  await cdp.evalJs("document.querySelector('[data-activity-ticker]').click()");
  await cdp.waitFor("document.querySelector('[data-thinking]')?.textContent.includes('synthetic reasoning')");
  await captureConsole(cdp, evidenceDir, "u2-desktop-live-thinking");
  assert.throws(() => host.modelsController.swapModelSlots([router, { ...next, credentialSlotId: "missing" }]), /invalid_model_slot/);
  host.modelsController.swapModelSlots([router, next, old]);
  host.config.modelSlots = [router, next, old];
  heldStreams[0]!();
  await until(async () => (await host.readConversationMessages(id)).some((message) => message.role === "assistant"));
  const snapshot = await fetch(prefix + "/snapshot", { headers: { cookie } }).then((res) => res.json());
  assert.ok(snapshot.messages.some((message: { content: unknown[] }) => Array.isArray(message.content) &&
    message.content.some((block) => Object.hasOwn(block as object, "thinking"))));
  for (const [index, level] of ["off", "low", "max"].entries()) {
    const updated = await fetch(prefix + "/thinking-level", { method: "PATCH", headers: { cookie, origin: web.baseUrl, "content-type": "application/json" },
      body: JSON.stringify({ runtimeEpoch: host.runtimeEpoch, thinkingLevel: level }) });
    assert.equal(updated.status, 200, await updated.text());
    assert.equal((await turn(level)).ok, true);
    await until(() => requests.length === index + 2 && heldStreams.length === index + 2);
    assert.equal(requests[index + 1]!.max_tokens, 48);
    assert.equal(requests[index + 1]!.reasoning_effort, level === "off" ? undefined : level);
    assert.equal(requests[index + 1]!.thinking.type, level === "off" ? "disabled" : "enabled");
    heldStreams[index + 1]!();
    await until(() => host.govDb.prepare("SELECT count(*) AS n FROM budget_reservations WHERE state = 'SETTLED'").get()?.n === index + 2);
  }
  const rows = host.govDb.prepare("SELECT json_extract(binding_json, '$.priceVersion') AS version FROM budget_reservations ORDER BY rowid").all();
  assert.deepEqual(rows.map((row) => row.version), ["fixture-old", "fixture-next", "fixture-next", "fixture-next"]);
  assert.equal((await turn("tools")).ok, true);
  await until(() => heldStreams.length === 5);
  heldStreams[4]!(true);
  await until(() => heldStreams.length === 6);
  assert.ok(requests[5]?.messages.some((message) => message.role === "assistant" && message.reasoning_content === "synthetic reasoning"));
  assert.ok(requests[5]?.messages.some((message) => message.role === "tool"));
  heldStreams[5]!();
  await until(async () => (await host.readConversationMessages(id)).some((message) => message.toolResult?.callId === "call_synthetic"));
  await cdp.waitFor("!!document.querySelector('[aria-label=复制代码]')");
  assert.equal(await cdp.evalJs("document.querySelector('[data-chat-stream]').textContent.includes('<b data-fixture-html>普通文本</b>')"), true);
  assert.equal(await cdp.evalJs("!!document.querySelector('[data-chat-stream] [data-fixture-html], [data-chat-stream] img')"), false);

  const reviews = [];
  for (const [width, height, mobile] of [[1280, 800, false], [390, 844, true]] as const) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
    for (const theme of ["light", "dark"]) {
      await cdp.evalJs(`window.aegisTheme.set(${JSON.stringify(theme)})`);
      await cdp.evalJs(`Array.from(document.querySelectorAll('[data-activity-ticker]')).at(-1).click()`);
      await cdp.waitFor(`Array.from(document.querySelectorAll('[data-activity-timeline] .timeline-trigger')).some(el => el.textContent.includes('查找工具'))`);
      await cdp.evalJs(`(() => { const trigger = Array.from(document.querySelectorAll('.timeline-trigger')).find(el =>
        el.textContent.includes('查找工具')); if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click(); })()`);
      await cdp.waitFor(`document.querySelector('[data-activity-timeline]').innerText.includes('输入 · Input') &&
        document.querySelector('[data-activity-timeline]').innerText.includes('输出 · Output')`);
      reviews.push(await captureConsole(cdp, evidenceDir, `u2-${width}-${theme}-timeline`));
      await cdp.evalJs(`document.querySelector('[aria-label="关闭活动时间线"]:not([tabindex="-1"])').click()`);
      await cdp.waitFor("!document.querySelector('[data-activity-timeline]')");
    }
  }
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
  await cdp.waitFor("!!document.querySelector('[data-command=thinking-high]')");
  await cdp.evalJs("document.querySelector('[data-command=thinking-high]').click()");
  await cdp.waitFor("!document.querySelector('[data-command-panel]') && document.querySelector('[aria-label=思考档位]')?.value === 'high'");

  const telemetry = new HostPhaseTelemetry();
  for (const purpose of ["compaction", "summary"] as const) {
    const ownerTaskId = "fixture-internal-" + purpose;
    if (purpose === "summary") host.govDb.prepare("INSERT INTO budget_pool_bindings VALUES (?, ?, ?, ?, ?)")
      .run(host.runtimeEpoch, ownerTaskId, "owner", "scope:default", "summary");
    const models = createHostModelsEgress({
      govDb: host.govDb, getRuntimeEpoch: () => host.runtimeEpoch, vault, telemetry, fetchImpl: transport,
      egressPolicy: { ...egressPolicy, stage: 2 },
      slots: [{ ...router, slotName: purpose, pool: purpose === "summary" ? "summary" : "prod", thinkingLevel: "high" }],
      resolveConversationAuth: () => ({ principalId: "owner", scopeId: "scope:default" }),
      resolveBudgetOwner: () => ({ conversationId: id, ownerTaskId, purpose }),
    }).models;
    const index = requests.length;
    await telemetry.startSpan({ name: "pi.durable.phase", attributes: { "task.id": 100, "task.name": "fixture", phase: "request" } },
      async (span) => {
        const stream = models.streamSimple(models.getModel("deepseek", "deepseek-flash")!, { messages: [] }, { telemetry: span, reasoning: "max" });
        await until(() => heldStreams.length === index + 1);
        assert.equal(requests[index]?.thinking.type, "disabled");
        assert.equal(requests[index]?.reasoning_effort, undefined);
        heldStreams[index]!();
        assert.equal((await stream.result()).stopReason, "stop");
      });
  }
  assert.equal(JSON.parse(readFileSync(path.join(dir, "fixture-count.json"), "utf8")), 8);
  console.log(JSON.stringify({ status: "PASS", wireLevels: ["high", "off", "low", "max"], fixtureRequests: requests.length,
    isolatedSettlements: rows.length, preservedToolHistory: true, forcedOff: ["compaction", "summary"],
    edge: browserVersion.product, reviews }));
} finally {
  await edge?.close();
  await web.close();
  await host.close();
  rmSync(dir, { recursive: true, force: true });
}
