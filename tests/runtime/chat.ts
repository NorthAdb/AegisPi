import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { DEFAULT_REPLY_LANGUAGE } from "../../src/governance/persona.ts";
import { grantSourceRead, recordConversationSource, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { launchReliableHeadlessBrowser, parseTestArgs } from "../support/cli-helpers.ts";
import { clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r08c-chat-"));
const evidenceDir = parseTestArgs(process.argv.slice(2)).evidenceDir;
const screenshotsDir = evidenceDir && path.join(evidenceDir, "r08c");
const fake = await startFakeModelServer(path.join(root, "model"));
const modelId = "r08c-chat-fixture";
const vault = new HostCredentialVault();
vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [fake.baseUrl],
  allowedModelIds: [modelId], priceVersion: "fixture" }, "SYNTHETIC_R08C_CHAT_MODEL_KEY");
const markdown = [
  "# 阅读核对", "", "| 项目 | 说明 | 数量 | 状态 | 日期 |",
  "| :--- | --- | ---: | :---: | --- |",
  "| 网页抓取 | 内容清洗 | 7 | 通过 | 12月2日 |", "", "> 引用合成资料", "",
  "[来源](https://example.invalid/source) [恶意](javascript:alert(1)) [伪装](data:text/html,blocked)",
  "", "*斜体* ~~删除~~ **粗体** `inline`", "", "---", "", "1. 有序项", "", "- 无序项",
  "", "```text", "fixture: matched", "```", "", "<b data-fixture-html>普通文本</b>",
  "![合成图片](https://example.invalid/fixture.png)",
].join("\n");
const token = "SYNTHETIC_R08C_CHAT_OWNER";
const observer = "SYNTHETIC_R08C_CHAT_OBSERVER";
let host: AegisHostRuntime | undefined;
let server: Awaited<ReturnType<typeof startWebServer>> | undefined;
let edge: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
async function until<T>(check: () => Promise<T | undefined | false>): Promise<T> {
  const limit = Date.now() + 15_000;
  for (;;) {
    const result = await check();
    if (result !== undefined && result !== false) return result;
    assert.ok(Date.now() < limit, "timed out waiting for conversation fixture");
    await delay(50);
  }
}
try {
  host = await AegisHostRuntime.start({
    dataDir: path.join(root, "data"), vault, egressPolicy: { stage: 3 }, compactionKeepRecentTokens: 10,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId, baseUrl: fake.baseUrl, contextWindow: 32_768,
      maxTokens: 1024, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 } }],
  });
  const runtime = host;
  server = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: token, consoleTokens: { observer } });
  const origin = server.baseUrl;
  const epoch = host.runtimeEpoch;
  const login = async (secret: string) => {
    const response = await fetch(origin + "/api/auth/login", {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ token: secret }),
    });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie")!.split(";")[0]!;
  };
  const cookie = await login(token);
  const other = await login(observer);
  const call = (url: string, method = "GET", body?: unknown, session = cookie) => fetch(origin + url, {
    method, headers: { origin, cookie: session, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const persona = await call("/api/persona").then((response) => response.json());
  assert.match(persona.templateText, /默认使用与用户提问一致的语言/);
  const custom = "自定义人设 · 使用正式语气";
  assert.equal((await call("/api/persona", "PUT", { contentText: custom, authorizeDestination: false })).status, 200);
  assert.equal((await call("/api/persona").then((response) => response.json())).persona.contentText, custom);
  const parent = await host.createManagedConversation();
  const id = String(parent.id);
  const at = (convId: string, suffix: string) => `/api/conversations/${convId}/${suffix}`;
  const text = (content: string) => ({ kind: "text" as const, modelId, text: content });
  const prompts = ["第一条合成消息", "第二条合成消息"];
  const localOnly = "仅关联的合成决定不得发送";
  const projectApi = (action:string, body:unknown, session=cookie) => call("/api/projects/"+action,"POST",body,session);
  const project = await (await projectApi("save",{action:"create",receipt:"project",name:"隔离验收",goal:localOnly})).json();
  const {sources} = await (await projectApi("search",{kind:"conversation",exactId:id})).json();
  assert.equal((await projectApi("save",{action:"link",receipt:"link",projectId:project.projectId,
    expectedRevision:1,source:{kind:"conversation",id,version:sources[0].version}})).status,200);
  const linked = {conversationId:id,runtimeEpoch:epoch};
  assert.equal((await (await projectApi("context",linked)).json()).context.goal,localOnly);
  assert.equal((await projectApi("context",linked,other)).status,403);
  assert.equal((await projectApi("context",{...linked,runtimeEpoch:"obsolete"})).status,400);
  await fake.queue({ watchMarkers: [DEFAULT_REPLY_LANGUAGE, custom,localOnly], scripts: [text("第一条原始回答"), text(markdown)] });
  for (const [index, content] of prompts.entries()) {
    const response = await call(at(id, "chat"), "POST", { content, runtimeEpoch: epoch, chatKey: "initial-" + index });
    assert.ok(response.ok, await response.text());
    await parent.waitForIdle(context);
  }
  assert.equal((await fake.stats()).records[0]!.markerHits?.[DEFAULT_REPLY_LANGUAGE], 1);
  assert.equal((await fake.stats()).records[0]!.markerHits?.[custom], undefined);
  for (const record of (await fake.stats()).records) assert.equal(record.markerHits?.[localOnly],undefined);
  const snapshot = (convId: string) => call(at(convId, "snapshot")).then((response) => response.json());
  const original = await parent.entries({ order: "ascending" }, 200, undefined, context);
  const oldLedger = host.govDb.prepare("SELECT * FROM budget_reservations WHERE conversation_id = ?").all(id);
  const initial = await snapshot(id);
  const ids = initial.messages.filter((message: { canBranch?: boolean }) => message.canBranch)
    .map((message: { entryId: number }) => message.entryId);
  assert.equal(ids.length, 2);
  assert.ok(ids.every(Number.isSafeInteger));
  const branchBody = { runtimeEpoch: epoch, requestKey: "first-entry", entryId: ids[0] };
  assert.equal((await call(at(id, "branch-retry"), "POST", branchBody, other)).status, 403);
  assert.equal((await call(at(id, "branch-retry"), "POST", { ...branchBody, runtimeEpoch: "wrong" })).status, 403);
  assert.equal((await call(at(id, "branch-retry"), "POST", { ...branchBody, editedContent: "旧消息" })).status, 409);
  await fake.queue({ scripts: [text("首次重新生成")] });
  const firstResponse = await call(at(id, "branch-retry"), "POST", branchBody);
  assert.equal(firstResponse.status, 200);
  const firstId = (await firstResponse.json()).conversationId;
  const firstBranch = (await host.harness.conversation(Number(firstId) as typeof parent.id, context))!;
  await firstBranch.waitForIdle(context);
  const firstResult = await snapshot(firstId);
  assert.equal(firstResult.scopeId, initial.scopeId);
  assert.equal(firstResult.messages.filter((message: { role: string }) => message.role === "user").length, 1);
  assert.doesNotMatch(JSON.stringify(firstResult.messages), /第一条原始回答|第二条合成消息/);
  assert.equal((await call(at(id, "branch-retry"), "POST", branchBody).then((response) => response.json())).conversationId, firstId);

  edge = await launchReliableHeadlessBrowser();
  const cdp = edge.cdp;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const sep = cookie.indexOf("=");
  await cdp.send("Network.setCookie", { url: origin, name: cookie.slice(0, sep), value: cookie.slice(sep + 1), httpOnly: true });
  await cdp.send("Browser.grantPermissions", { origin, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  await cdp.send("Page.navigate", { url: origin });
  await cdp.send("Page.bringToFront");
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const click = (selector: string) => clickConsole(cdp, selector);
  const activateLastMessageButton = (selector: string) => until(async () => {
    const { result } = await cdp.send<{ result: { value: boolean } }>("Runtime.evaluate", {
      expression: `(() => {
        const button = [...document.querySelectorAll(${JSON.stringify(selector)})].at(-1);
        if (!button || button.disabled) return false;
        button.scrollIntoView({ block: "center", behavior: "instant" });
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
        if (!button.contains(hit)) return false;
        button.click();
        return true;
      })()`,
      returnByValue: true,
      userGesture: true,
    });
    return result.value;
  });
  const parentSelector = `[data-conversation-item="${id}"]`;
  try { await until(() => cdp.evalJs(`Boolean(document.querySelector(${JSON.stringify(parentSelector)}))`)); }
  catch (error) {
    console.error(await cdp.evalJs(`({ location: location.pathname, viewport: [innerWidth, innerHeight],
      text: document.body.innerText.slice(0, 300), issues: window.aegisUiIssues })`));
    throw error;
  }
  await click(parentSelector);
  await until(() => cdp.evalJs("Boolean(document.querySelector('.chat-prose table'))"));
  const shape = await cdp.evalJs(`(() => {
    const answer = document.querySelector('.chat-prose:has(table)');
    const anchor = answer.querySelector('a');
    return {
      headers: answer.querySelectorAll('th').length, align: getComputedStyle(answer.querySelector('th:nth-child(3)')).textAlign,
      link: [anchor.href, anchor.target, anchor.rel], links: answer.querySelectorAll('a').length,
      quote: answer.querySelector('blockquote').textContent, italic: answer.querySelector('em').textContent,
      deleted: answer.querySelector('del').textContent, hr: !!answer.querySelector('hr'),
      unsafeNodes: answer.querySelectorAll('img,[data-fixture-html]').length,
      plainUnsafe: answer.textContent.includes('javascript:alert(1)') && answer.textContent.includes('![合成图片]'),
    };
  })()`);
  assert.deepEqual(shape, { headers: 5, align: "right", link: ["https://example.invalid/source", "_blank", "noopener noreferrer"],
    links: 1, quote: "引用合成资料", italic: "斜体", deleted: "删除", hr: true, unsafeNodes: 0, plainUnsafe: true });
  const markdownScreenshots = await reviewConsoleThemes(cdp, screenshotsDir, "chat-markdown", ".chat-table-scroll");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.equal(await cdp.evalJs(`(() => {
    const table = document.querySelector('.chat-table-scroll');
    return table.scrollWidth > table.clientWidth && document.documentElement.scrollWidth === innerWidth;
  })()`), true);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Page.bringToFront");
  await cdp.evalJs(`(() => {
    const writeText = navigator.clipboard.writeText.bind(navigator.clipboard);
    Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async (value) => {
      try {
        await writeText(value);
        window.aegisClipboardWrite = { value };
      } catch (error) {
        window.aegisClipboardWrite = { error: String(error) };
        throw error;
      }
    } });
  })()`);
  await activateLastMessageButton('[aria-label="复制 Markdown"]');
  // Verify the actual browser write completed with the full Markdown. The OS clipboard is shared with the desktop.
  const copied = await until(() => cdp.evalJs<{ value?: string; error?: string } | undefined>("window.aegisClipboardWrite"));
  assert.equal(copied.error, undefined);
  assert.equal(copied.value?.replace(/\r\n/g, "\n"), markdown);

  await fake.queue({ scripts: [text("Pi 分支重新生成完成")] });
  await activateLastMessageButton('[data-action="retry-message"]');
  try {
    await until(() => cdp.evalJs("document.querySelector('[data-chat-stream]')?.textContent.includes('Pi 分支重新生成完成')"));
  } catch (error) {
    const status = await cdp.evalJs(`({
      selected: document.querySelector('[data-conversation-item][aria-current=true]')?.dataset.conversationItem,
      toast: document.querySelector('[data-toast]')?.textContent,
      state: document.querySelector('[data-chat-stream] [role=alert]')?.textContent,
    })`);
    throw new Error("Browser branch did not finish " + JSON.stringify(status), { cause: error });
  }
  const selectedBranch = await cdp.evalJs<string>("document.querySelector('[data-conversation-item][aria-current=true]').dataset.conversationItem");
  assert.notEqual(selectedBranch, id);
  const retry = await snapshot(selectedBranch);
  assert.match(JSON.stringify(retry.messages), /第一条原始回答/);
  assert.doesNotMatch(JSON.stringify(retry.messages), /阅读核对/);

  await click(parentSelector);
  await until(() => cdp.evalJs("!!document.querySelector('.chat-prose table')"));
  await click('[data-action="edit-last-message"]');
  const edited = "改写后的合成问题";
  await cdp.evalJs(`(() => {
    const field = document.querySelector('textarea[aria-label="编辑上一条用户消息"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(edited)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const editScreenshots = await reviewConsoleThemes(cdp, screenshotsDir, "chat-edit", ".chat-message-edit");
  await fake.queue({ scripts: [text("编辑分支已答复")] });
  await click('[data-action="resend-edited"]');
  await until(() => cdp.evalJs("document.querySelector('[data-chat-stream]')?.textContent.includes('编辑分支已答复')"));
  const editBranch = await cdp.evalJs<string>("document.querySelector('[data-conversation-item][aria-current=true]').dataset.conversationItem");
  assert.notEqual(editBranch, selectedBranch);
  assert.match(JSON.stringify((await snapshot(editBranch)).messages), new RegExp(edited));
  assert.deepEqual(await parent.entries({ order: "ascending" }, 200, undefined, context), original);
  assert.deepEqual(host.govDb.prepare("SELECT * FROM budget_reservations WHERE conversation_id = ?").all(id), oldLedger);

  await fake.queue({ scripts: [{ kind: "hold_then_text", modelId, holdBarrierKey: "compact", text: "压缩核对摘要" }] });
  await click('[data-action="compact-context"]');
  await click('[data-action="confirm-compaction"]');
  assert.equal((await fake.waitBarrier("compact", 8_000)).arrived, true);
  assert.equal(await cdp.evalJs("document.querySelector('[data-action=compact-context]').disabled"), true);
  assert.equal((await call(at(editBranch, "compact"), "POST", { runtimeEpoch: epoch })).status, 409);
  assert.equal((await call(at(editBranch, "branch-retry"), "POST", branchBody)).status, 409);
  await fake.releaseBarrier("compact");
  await until(() => cdp.evalJs("document.querySelector('[data-toast]')?.textContent.includes('上下文已压缩')"));
  const compactScreenshots = await reviewConsoleThemes(cdp, screenshotsDir, "chat-compact");
  assert.equal(host.govDb.prepare("SELECT count(*) AS n FROM budget_reservations WHERE conversation_id = ? AND purpose = 'compaction'").get(editBranch)?.n, 1);

  const source = grantSourceRead(host.govDb, { principalId: "owner", scopeId: "scope:default",
    sourceType: "imap", resourceId: "imap:INBOX", operations: ["read"], now: Date.now() });
  recordConversationSource(host.govDb, { runtimeEpoch: epoch, conversationId: id, principalId: "owner", sourceType: "imap",
    sourceId: "imap:INBOX:1", versionRef: "fixture", title: "Synthetic source", contentDigest: "a".repeat(64),
    metadata: { mailbox: "INBOX" }, now: Date.now() });
  revokeSourceReadGrant(host.govDb, { grantId: source.grant_id, now: Date.now(), reason: "synthetic_revoke" });
  const revoked = await snapshot(id);
  assert.equal((await projectApi("context",linked)).status,403);
  assert.ok(revoked.revokedSourceCount > 0);
  assert.ok(revoked.messages.every((message: { entryId?: number }) => message.entryId === undefined));
  assert.equal((await call(at(id, "branch-retry"), "POST", { ...branchBody, requestKey: "after-revoke" })).status, 403);
  const modelRequests = (await fake.stats()).totalPhysicalRequests;
  assert.equal(modelRequests, 6);
  console.log(JSON.stringify({ status: "PASS", modelRequests, nativeForks: 2, emptyPrefixBranches: 1,
    originalEntriesEqual: true, originalLedgerEqual: true, copyExactMarkdown: true, compacted: true, personaPreserved: true,
    revokedIdsRemoved: true, screenshots: [...markdownScreenshots, ...editScreenshots, ...compactScreenshots] }));
} finally {
  await edge?.close();
  await server?.close();
  await host?.close();
  await fake.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
