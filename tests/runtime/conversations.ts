import { defaultConversationTitle } from "../../src/runtime/conversation-transcript.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { ensureScope, proposeOrGetApproval } from "../../src/governance/approvals.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { writeAuditEvent } from "../../src/governance/db.ts";
import { grantSourceRead, recordConversationSource } from "../../src/governance/policy.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { launchReliableHeadlessBrowser, parseTestArgs } from "../support/cli-helpers.ts";
import { clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";

{
  assert.equal(defaultConversationTitle("请先读取 Vault 文件 \x60vault:raw/doc\x60\n核对版本"), "核对版本");
}

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r08c-conversations-"));
const evidence = parseTestArgs(process.argv.slice(2)).evidenceDir;
const screenshotsDir = evidence && path.join(evidence, "r08c");
const fake = await startFakeModelServer(path.join(root, "model"));
const modelId = "r08c-conversation-fixture";
const modelKey = "SYNTHETIC_R08C_CONVERSATION_MODEL_KEY";
const vault = new HostCredentialVault();
const tokens = new Map([["owner", "SYNTHETIC_R08C_CONVERSATION_OWNER"], ["observer", "SYNTHETIC_R08C_CONVERSATION_OBSERVER"]]);
vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [fake.baseUrl],
  allowedModelIds: [modelId], priceVersion: "fixture" }, modelKey);
let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let edge: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
try {
  host = await AegisHostRuntime.start({
    dataDir: path.join(root, "data"), vault, egressPolicy: { stage: 3 }, consoleCredentials: tokens,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId, baseUrl: fake.baseUrl, contextWindow: 32_768,
      maxTokens: 1024, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 } }],
  });
  const db = host.govDb;
  const epoch = host.runtimeEpoch;
  ensureScope(db, { scopeId: "scope:observer", allowedPrincipals: ["observer"], allowedTools: [], allowedTargets: [] });
  web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: tokens.get("owner"),
    consoleTokens: { observer: tokens.get("observer")! } });
  const origin = web.baseUrl;
  const login = async (principal: string) => {
    const response = await fetch(origin + "/api/auth/login", {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ token: tokens.get(principal) }),
    });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie")!.split(";")[0]!;
  };
  const owner = await login("owner");
  const observer = await login("observer");
  const call = (url: string, method = "GET", body?: unknown, cookie = owner) => fetch(origin + url, {
    method, headers: { origin, cookie, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const uri = (id: string, action = "") => "/api/conversations/" + id + action;
  const listed = () => call("/api/conversations").then((response) => response.json());
  const search = async (query: string, cookie = owner) => {
    const response = await call(`/api/conversations/search?q=${encodeURIComponent(query)}`, "GET", undefined, cookie);
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()).results as Array<{ title: string; conversationId: string; snippet: string; archived: boolean }>;
  };
  const metadata = (id: string) => db.prepare("SELECT * FROM conversation_metadata WHERE runtime_epoch = ? AND conversation_id = ?").get(epoch, id);
  const indexed = (id: string) => db.prepare("SELECT count(*) AS n FROM conversation_messages_fts WHERE runtime_epoch = ? AND conversation_id = ?").get(epoch, id)?.n;
  const fixtureText = (text: string) => ({ modelId, kind: "text" as const, text });
  // The server deliberately has no cognitive pipeline. Persisted identities must
  // stay isolated even when the corresponding service is disabled after restart.
  for (const kind of ["cognitive:quote", "cognitive:radar", "research", "shadow", "cognitive"]) {
    const budgetTaskId = kind + ":" + crypto.randomUUID();
    const execution: string = String((await host.createManagedConversation({ budgetTaskId })).id);
    if (kind === "shadow") writeAuditEvent(db, {
      entityType: "shadow_identity", entityId: execution, eventKey: execution,
      eventType: "shadow_production_excluded", occurredAt: Date.now(),
    });
    const target = "?conversationId=" + execution;
    const results = await call("/api/conversations/search?q=hidden&includeBackground=1");
    assert.equal(results.status, 200);
    assert.equal(metadata(execution), undefined, kind + " search created metadata");
    assert.equal(indexed(execution), 0);
    const list = await (await call("/api/conversations" + target + "&includeBackground=1")).json();
    assert.deepEqual(list.conversations.map((r: { conversationId: string }) => r.conversationId),
      kind === "cognitive" ? [execution] : []);
    assert.deepEqual((await (await call("/api/conversations" + target)).json()).conversations, []);
    assert.equal((await call(uri(execution, "/chat"), "POST", {
      runtimeEpoch: epoch, chatKey: "reuse-" + execution, content: "继续",
    })).status, 403, kind);
    assert.equal((await call("/api/todos", "POST", { title: "禁止关联", sourceConversationId: execution })).status, 403, kind);
    assert.equal((await call("/api/routine-drafts", "POST", { conversationId: execution, text: "每天九点检查" })).status, 403, kind);
    assert.equal((await call("/api/usage/summary" + target + "&runtimeEpoch=" + epoch)).status, 404, kind);
    assert.equal(host.getConversationBudgetTaskId(execution), budgetTaskId);
  }
  assert.equal((await call("/api/usage/summary")).status, 200);
  assert.equal((await fake.stats()).totalPhysicalRequests, 0);
  const first = await host.createManagedConversation();
  const id = String(first.id);
  assert.deepEqual(await host.readConversationMessages("not-an-id"), []);
  assert.deepEqual(await host.readConversationMessages("999999999"), []);
  const initial = "本周协作计划与后续工作安排和任务清单以及问题复查和计划确认后再处理";
  const answer = "独家内部周报中的预算与网页抓取结果。QuarterlyForecast is synthetic.";
  await fake.queue({ scripts: [fixtureText(answer)] });
  assert.equal((await call(uri(id, "/chat"), "POST", { runtimeEpoch: epoch, chatKey: "first", content: "# " + initial })).status, 200);
  await first.waitForIdle(context);
  const idle = await host.readConversationLiveState(id);
  assert.ok(idle.messages.some(message => message.role === "user" && message.canBranch));
  assert.ok(idle.messages.some(message => message.role === "assistant" && message.usage));
  assert.ok((idle.contextTokens ?? 0) > 0);
  assert.equal(idle.foreground?.running, false);
  assert.deepEqual(idle.activeTools, []);
  assert.equal(idle.livePartial, null);
  assert.equal(metadata(id)?.title, Array.from(initial).slice(0, 27).join("") + "…");
  assert.equal(metadata(id)?.title_source, "auto");
  assert.equal((await fake.stats()).totalPhysicalRequests, 1);
  for (const query of ["周报", "预算", "网页抓取", "quarterlyforecast"]) {
    const [result, ...more] = await search(query);
    assert.equal(result?.conversationId, id);
    assert.deepEqual(more, []);
    assert.match(result.snippet.toLowerCase(), new RegExp(query));
    assert.deepEqual(await search(query, observer), []);
  }
  assert.deepEqual(await search('" OR "'), []);
  assert.equal((await call(uri(id), "PATCH", { title: "x".repeat(81) })).status, 400);
  assert.equal((await call(uri(id), "PATCH", { title: "跨主体" }, observer)).status, 403);
  assert.equal((await call(uri(id), "DELETE", undefined, observer)).status, 403);
  assert.equal((await call(uri(id, "/export"), "GET", undefined, observer)).status, 403);

  const second = await host.createManagedConversation();
  const safeId = String(second.id);
  await fake.queue({ scripts: [fixtureText("可公开的替身资料 BoundedReport")] });
  await (await second.submit({ type: "input", content: "另一条可保留的会话" }, context)).wait(context);
  const other = await host.createManagedConversation({ principalId: "observer", scopeId: "scope:observer" });
  await fake.queue({ scripts: [fixtureText("仅观察主体的 ObserverIsolatedSnippet")] });
  await (await other.submit({ type: "input", content: "观察主体合成请求" }, context)).wait(context);
  assert.deepEqual(await search("ObserverIsolatedSnippet"), []);
  assert.equal((await search("ObserverIsolatedSnippet", observer))[0]?.conversationId, String(other.id));

  const proof = proposeOrGetApproval(db, { runtimeEpoch: epoch, conversationId: id,
    scopeId: "scope:default", toolTaskId: "synthetic-approval-task", callId: "synthetic-approval-call",
    toolName: "send_email", target: "smtp:fixture@local.test", payload: { subject: "synthetic approval" },
    now: Date.now(), expiresAt: Date.now() + 60_000 });
  assert.ok(proof.nonce);
  assert.equal((await call(uri(id), "DELETE")).status, 409);
  // A temporary fixture represents an in-flight effect without contacting a transport.
  db.prepare("UPDATE approvals SET state = 'APPROVED' WHERE approval_id = ?").run(proof.approval.approval_id);
  db.prepare("INSERT INTO effects(effect_id, approval_id, state) VALUES (?, ?, 'SUBMITTING')")
    .run("synthetic-effect", proof.approval.approval_id);
  assert.equal((await call(uri(id), "DELETE")).status, 409);
  assert.equal(db.prepare("SELECT state FROM effects WHERE effect_id = 'synthetic-effect'").get()?.state, "SUBMITTING");
  db.prepare("UPDATE effects SET state = 'SUCCEEDED' WHERE effect_id = 'synthetic-effect'").run();
  const redaction = await host.createManagedConversation();
  await fake.queue({ scripts: [fixtureText("批准标记 " + proof.nonce), fixtureText("凭据回显 " + modelKey)] });
  for (const content of ["验证审批标记脱敏", "验证宿主凭据脱敏"]) {
    await (await redaction.submit({ type: "input", content }, context)).wait(context);
  }
  await search("验证");
  assert.equal(db.prepare("SELECT count(*) AS n FROM conversation_messages_fts WHERE instr(message, ?) OR instr(message, ?)").get(proof.nonce, modelKey)?.n, 0);
  assert.deepEqual(await search(proof.nonce), []);
  assert.deepEqual(await search(modelKey), []);
  const protectedExport = await call(uri(String(redaction.id), "/export")).then((response) => response.text());
  assert.match(protectedExport, /\[credential_redacted\]/);
  assert.ok(!protectedExport.includes(proof.nonce) && !protectedExport.includes(modelKey));

  edge = await launchReliableHeadlessBrowser();
  const cdp = edge.cdp;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const sep = owner.indexOf("=");
  await cdp.send("Network.setCookie", { url: origin, name: owner.slice(0, sep), value: owner.slice(sep + 1), httpOnly: true });
  await cdp.send("Page.navigate", { url: origin });
  const click = (selector: string) => clickConsole(cdp, selector);
  const has = (selector: string) => cdp.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  const row = `[data-conversation-item="${id}"]`;
  await has(row);
  // Keep the synthetic credential and challenge fixtures out of the screenshots.
  const safeRow = `[data-conversation-item="${safeId}"]`;
  await click(safeRow);
  await has(safeRow + '[aria-current="true"]');
  await cdp.waitFor("document.querySelector('[data-chat-stream]')?.textContent.includes('BoundedReport')");
  const menu = async (wanted: string, convId = id) => {
    await click(`[data-thread-menu="${convId}"]`);
    const selector = `[data-thread-popup="${convId}"] [data-thread-action="${wanted}"]`;
    await has(selector);
    await click(selector);
  };
  await menu("rename");
  const renamed = "手动命名的合成协作会话";
  const setInput = (selector: string, content: string) => cdp.evalJs(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(content)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await setInput('[aria-label="会话标题"]', renamed);
  const renameScreens = await reviewConsoleThemes(cdp, screenshotsDir, "conversation-rename");
  await click('[data-action="confirm-conversation"]');
  await cdp.waitFor(`document.querySelector(${JSON.stringify(row)})?.textContent.includes(${JSON.stringify(renamed)})`);
  assert.equal(metadata(id)?.title_source, "manual");
  assert.equal((await search("合成协作"))[0]?.title, renamed);
  await menu("archive");
  await cdp.waitFor(`!document.querySelector(${JSON.stringify(row)})`);
  assert.equal((await listed()).conversations.find((entry: { conversationId: string }) => entry.conversationId === id).archived, true);
  await click('[data-action="toggle-archived"]');
  await has(row);
  const archiveScreens = await reviewConsoleThemes(cdp, screenshotsDir, "conversation-archive");
  await menu("archive");
  await cdp.waitFor(`!document.querySelector(${JSON.stringify(row)})`);
  await click('[data-action="toggle-archived"]');
  await has(row);

  const controlK = async () => {
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
    await has("[data-command-panel] input");
  };
  const historyRow = `[data-command="history-${epoch}-${id}"]`;
  await controlK();
  await setInput("[data-command-panel] input", "预算");
  await has(historyRow);
  const searchScreens = await reviewConsoleThemes(cdp, screenshotsDir, "conversation-search");
  assert.match(await cdp.evalJs<string>(`document.querySelector(${JSON.stringify(historyRow)}).textContent`), /预算/);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await cdp.waitFor(`!document.querySelector('[data-command-panel]') && document.querySelector(${JSON.stringify(row)})?.getAttribute('aria-current') === 'true'`);
  await controlK();
  await setInput("[data-command-panel] input", "quarterlyforecast");
  await has(historyRow);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
  await has(historyRow + '[data-keyboard-highlighted="true"]');
  await click(historyRow);
  await cdp.waitFor("!document.querySelector('[data-command-panel]')");

  const download = path.join(root, "downloads");
  mkdirSync(download);
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: download });
  await menu("export");
  const downloadedFile = path.join(download, `aegispi-conversation-${id}.md`);
  for (let attempt = 0; attempt < 40 && !existsSync(downloadedFile); attempt++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
  assert.match(readFileSync(downloadedFile, "utf8"), /QuarterlyForecast/);

  const grant = grantSourceRead(db, { principalId: "owner", scopeId: "scope:default", sourceType: "imap",
    resourceId: "imap:INBOX", operations: ["read"], now: Date.now() });
  recordConversationSource(db, { runtimeEpoch: epoch, conversationId: id, principalId: "owner", sourceType: "imap",
    sourceId: "imap:INBOX:1", versionRef: "fixture", title: "Synthetic source", contentDigest: "a".repeat(64),
    metadata: { mailbox: "INBOX" }, now: Date.now() });
  const indexedBefore = Number(indexed(id));
  assert.ok(indexedBefore > 0);
  assert.equal((await call(`/api/source-grants/${grant.grant_id}/revoke`, "POST", { reason: "fixture" })).status, 200);
  assert.equal(indexed(id), 0);
  assert.deepEqual(await search("周报"), []);
  assert.deepEqual(await search(renamed), []);
  assert.equal((await search("BoundedReport"))[0]?.conversationId, safeId);
  assert.equal(indexed(id), 0);
  const exported = await call(uri(id, "/export"));
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get("content-type")!, /^text\/markdown/);
  const markdown = await exported.text();
  assert.match(markdown, /\[restricted_content_redacted_after_source_revocation\]/);
  assert.doesNotMatch(markdown, /QuarterlyForecast|独家内部周报/);
  assert.match(markdown, new RegExp(initial));
  assert.equal(indexed(id), 0);

  await fake.queue({ scripts: [{ kind: "hold_then_text", modelId, holdBarrierKey: "before-delete", text: "软删前最后一条合成答复" }] });
  assert.equal((await call(uri(safeId, "/chat"), "POST", { runtimeEpoch: epoch, chatKey: "hold", content: "合成运行中" })).status, 200);
  assert.equal((await fake.waitBarrier("before-delete")).arrived, true);
  assert.equal((await call(uri(safeId), "DELETE")).status, 409);
  await fake.releaseBarrier("before-delete");
  await second.waitForIdle(context);

  const size = { width: 390, height: 844, deviceScaleFactor: 1, mobile: true };
  await cdp.send("Emulation.setDeviceMetricsOverride", size);
  await click('[data-open-drawer="threads"]');
  const safeMenu = `[data-thread-menu="${safeId}"]`;
  assert.equal(await cdp.evalJs(`document.querySelector(${JSON.stringify(safeMenu)}).getBoundingClientRect().height >= 44`), true);
  await menu("delete", safeId);
  await has('[data-conversation-dialog="delete"]');
  assert.match(await cdp.evalJs<string>("document.querySelector('[data-conversation-dialog=delete]').textContent"), /另一条可保留的会话/);
  assert.equal(metadata(safeId)?.deleted_at, null);
  const deleteScreens = await reviewConsoleThemes(cdp, screenshotsDir, "conversation-delete");
  const beforeDelete = await second.entries({ order: "ascending" }, 100, undefined, context);
  const ledger = db.prepare("SELECT * FROM budget_reservations WHERE conversation_id = ?").all(safeId);
  await click('[data-action="confirm-conversation"]');
  await cdp.waitFor("!document.querySelector('[data-conversation-dialog]')");
  assert.equal(typeof metadata(safeId)?.deleted_at, "number");
  assert.equal(indexed(safeId), 0);
  assert.deepEqual(await search("BoundedReport"), []);
  assert.equal((await call(uri(safeId, "/snapshot"))).status, 403);
  assert.equal((await call(uri(safeId, "/export"))).status, 403);
  assert.equal((await call(uri(safeId, "/chat"), "POST", { runtimeEpoch: epoch, chatKey: "after-delete", content: "denied" })).status, 403);
  assert.deepEqual(await second.entries({ order: "ascending" }, 100, undefined, context), beforeDelete);
  assert.deepEqual(db.prepare("SELECT * FROM budget_reservations WHERE conversation_id = ?").all(safeId), ledger);
  assert.equal(db.prepare("SELECT count(*) AS n FROM audit_events WHERE event_type = 'conversation_soft_deleted'").get()?.n, 1);
  assert.equal((await fake.stats()).totalPhysicalRequests, 6);
  console.log(JSON.stringify({ status: "PASS", chineseMatches: 3, englishMatches: 1, crossPrincipalLeaks: 0,
    revokedIndexedRows: [indexedBefore, 0], deletedIndexedRows: indexed(safeId), nonceAndCredentialsIndexed: 0,
    busyDeletionStatus: 409, pendingEffectDeletionStatus: 409, exportRevocationRedacted: true, modelRequests: 6,
    screenshots: [...renameScreens, ...archiveScreens, ...searchScreens, ...deleteScreens] }));
} finally {
  await edge?.close();
  await web?.close();
  await host?.close();
  await fake.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
