import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { HostCredentialVault, synchronizeConsoleTokenFingerprints } from "../../src/governance/credentials.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { launchReliableHeadlessBrowser, parseWeek2CliArgs, rmDirWithRetry } from "../support/cli-helpers.ts";
import { reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegis-r09b-"));
const evidence = parseWeek2CliArgs(process.argv.slice(2)).evidenceDir;
const model = await startFakeModelServer(path.join(root, "model"));
const token = "SYNTHETIC_R09B_OWNER";
const id = "r09b-fixture";
const vault = new HostCredentialVault();
vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [model.baseUrl],
  allowedModelIds: [id], priceVersion: "fixture" }, "SYNTHETIC_R09B_MODEL");
let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
try {
  const active = host = await AegisHostRuntime.start({ dataDir: path.join(root, "host"), vault, egressPolicy: { stage: 3 },
    consoleCredentials: new Map([["owner", token]]), smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId: id, baseUrl: model.baseUrl, contextWindow: 32_768,
      maxTokens: 1024, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 } }],
  });
  const origin = (web = await startWebServer({ host: active, port: 0, uiMode: "stage2", consoleToken: token })).baseUrl;
  const conv = await active.createManagedConversation();
  const route = `/api/conversations/${conv.id}`;
  const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ token }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const request = (route: string, body?: object) => fetch(origin + route, { method: body ? "POST" : "GET",
    headers: { cookie, origin, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  await model.queue({ scripts: [
    { kind: "tool_call", toolCall: { id: "decision", name: "ask_user_decision",
      arguments: { question: "Choose a fixture response", allowFreeText: true, options: [{ id: "yes", label: "Fixture yes" }] } } },
    { kind: "tool_call", toolCall: { id: "mail", name: "send_email",
      arguments: { to: ["reviewer@local.test"], subject: "Synthetic draft", body: "Initial fixture body." } } },
    { kind: "text", text: "混合排版 “示例” … English。\n\n| 名称 | 金额 |\n|---|---:|\n| 甲 | $2,000.00 |\n| 乙 | 500,000 μ$ |\n| 丙 | 2,50 USD |\n| 丁 | $100.00 |",
      usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 75 } },
    { kind: "text", text: "Composer fixture complete." },
  ] });
  const init = await request(route + "/chat", { runtimeEpoch: active.runtimeEpoch, chatKey: "r09b", content: "Run synthetic workflow." });
  assert.equal(init.status, 200);
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const equals = cookie.indexOf("=");
  await cdp.send("Network.setCookie", { url: origin, name: cookie.slice(0, equals), value: cookie.slice(equals + 1), httpOnly: true });
  await cdp.send("Page.navigate", { url: origin });
  const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
  const wait = (selector: string) => cdp.waitFor(`Boolean(${q(selector)})`, 15_000);
  const click = async (selector: string) => { await wait(selector); await cdp.evalJs(`${q(selector)}.click()`); };
  const fill = (selector: string, text: string) => cdp.evalJs(`(() => {
    const el = ${q(selector)};
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(text)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const stored = () => cdp.evalJs<Record<string, string>>(`Object.fromEntries(Object.entries(sessionStorage)
    .filter(([key]) => key.startsWith("aegispi:v2:tab-draft:")))`);
  const composer = "[data-chat-input]";
  const decision = "[data-decision-text]";
  const mail = '[data-field="draft-body"]';
  const chatDraft = "合成输入草稿 ".repeat(20).trim();
  await wait(decision);
  await fill(composer, "password=synthetic-credential-fixture");
  assert.doesNotMatch(JSON.stringify(await stored()), /synthetic-credential-fixture/);
  await fill(composer, chatDraft);
  await fill(decision, "保留这条业务说明");
  await cdp.send("Page.reload");
  await cdp.waitFor(`${q(decision)}?.value === '保留这条业务说明' && ${q(composer)}?.value === ${JSON.stringify(chatDraft)}`, 15_000);
  await click('[data-action="submit-decision"]:not(:disabled)');
  await wait(mail);
  assert.ok(Object.keys(await stored()).every((key) => !key.includes(":decision:")));
  await fill(mail, "本地保留的邮件正文");
  await cdp.send("Page.reload");
  await cdp.waitFor(`${q(mail)}?.value === '本地保留的邮件正文'`, 15_000);
  const snapshot = async () => (await request(route + "/snapshot")).json();
  const remoteEdit = async (body: string) => {
    const proposal = (await snapshot()).proposals[0];
    const response = await request(`/api/proposals/${proposal.proposalId}/draft`, {
      conversationId: String(conv.id), target: proposal.target, expectedHeadRev: proposal.revision,
      payload: { ...proposal.snapshot.payload, body },
    });
    assert.equal(response.status, 200, await response.text());
  };
  await remoteEdit("远端修订正文");
  await wait("[data-approval-draft-conflict]");
  assert.equal(await cdp.evalJs(`${q(mail)}.value`), "本地保留的邮件正文");
  assert.equal(await cdp.evalJs(`${q('[data-action="save-draft"]')}.disabled`), true);
  await click('[data-action="discard-local-draft"]');
  await cdp.waitFor(`${q(mail)}?.value === '远端修订正文'`);
  await fill(mail, "新的本地邮件稿");
  await remoteEdit("另一份远端修订");
  await wait("[data-approval-draft-conflict]");
  await click('[data-action="keep-local-draft"]');
  await click('[data-action="save-draft"]:not(:disabled)');
  await cdp.waitFor(`${q(mail)}?.value === '新的本地邮件稿' && !${q("[data-dirty-warning]")}`, 12_000);
  assert.ok(Object.keys(await stored()).every((key) => !key.includes(":approval:")));
  await fill(mail, "待撤销的本地改稿");
  await click('[data-action="reject"]');
  await wait("[data-approval-state='REJECTED']");
  assert.ok(Object.keys(await stored()).every((key) => !key.includes(":approval:")));

  const order = ".chat-prose [data-sort-column='1']";
  await click(order);
  const table = ".chat-prose [data-sortable-table]";
  const rows = `Array.from(${q(table)}.querySelectorAll('tbody tr'), row => row.firstElementChild.textContent)`;
  assert.deepEqual(await cdp.evalJs(rows), ["乙", "丙", "丁", "甲"]);
  await click(order);
  assert.deepEqual(await cdp.evalJs(rows), ["甲", "丁", "丙", "乙"]);
  await fill(table + ' input[type="search"]', "丙");
  assert.deepEqual(await cdp.evalJs(rows), ["丙"]);
  await fill(table + ' input[type="search"]', "");
  const chatViews = await reviewConsoleThemes(cdp, evidence, "r09b-chat-table", table);
  await click('[data-action="send-chat"]:not(:disabled)');
  await cdp.waitFor(`${q(composer)}?.value === ''`, 15_000);
  assert.deepEqual(await stored(), {});
  await click('[data-nav-view="memory"]');
  await wait("[data-budget-charts] svg");
  const charts = await reviewConsoleThemes(cdp, evidence, "r09b-budget-charts", "[data-budget-analytics]");
  await click('.budget-toggle button:last-child');
  await wait("[data-budget-details] table");
  const details = await reviewConsoleThemes(cdp, evidence, "r09b-budget-details", "[data-budget-analytics]");
  await click('[data-nav-view="chat"]');
  await wait(composer);
  await fill(composer, "草稿将在注销后清理");
  await click('[data-action="logout"]');
  await wait("[data-login-token]");
  assert.deepEqual(await stored(), {});
  await fill("[data-login-token]", token);
  await click('[data-action="login"]');
  await wait(composer);
  await fill(composer, "草稿将在轮换后清理");
  assert.ok(Object.keys(await stored()).length > 0);
  synchronizeConsoleTokenFingerprints(active.govDb, new Map([["owner", "SYNTHETIC_R09B_ROTATED"]]), Date.now());
  await cdp.evalJs("document.dispatchEvent(new Event('visibilitychange'))");
  await wait("[data-login-token]");
  assert.deepEqual(await stored(), {});
  assert.equal(await cdp.evalJs(`Object.values(localStorage).some(value => /合成输入草稿|本地邮件稿|业务说明/.test(value))`), false);
  console.log(JSON.stringify({ status: "PASS", targets: [...chatViews, ...charts, ...details], decisionAndMailRestored: true,
    conflictsResolved: 2, submittedAndRejectedDraftsCleared: true, logoutCleared: true, rotationCleared: true,
    physicalModelRequests: (await model.stats()).totalPhysicalRequests, smtpDispatches: 0, node: process.version }));
} finally {
  await browser?.close();
  await web?.close();
  await host?.close();
  await model.stop();
  await rmDirWithRetry(root);
}
