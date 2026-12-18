import { reserveBudget, setBudgetAccountLimit } from "../../src/governance/budget.ts";
import { chooseField } from "../support/select-field.ts";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openOperatorSettings } from "../../src/governance/operator-settings.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { launchReliableHeadlessBrowser, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";
import { clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r14b-"));
const fake = await startFakeModelServer(path.join(root, "fake"));
const modelId = "r14b-fixture";
const token = "SYNTHETIC_R14B_CONSOLE";
let runtime: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;

try {
  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [fake.baseUrl],
    allowedModelIds: [modelId], priceVersion: "fixture" }, "SYNTHETIC_R14B_MODEL");
  const dataDir = path.join(root, "host");
  const host = runtime = await AegisHostRuntime.start({ dataDir, vault, egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    defaultDayLimitMu: 1_000_000, defaultTaskLimitMu: 1_000_000,
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId, baseUrl: fake.baseUrl,
      contextWindow: 8192, maxTokens: 128, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 1000, syntheticFixedActualMu: 600 } }],
  });
  const settings = openOperatorSettings(dataDir, {
    defaults: { routerModelId: modelId, workerModelId: modelId, routerMaxTokens: 128, workerMaxTokens: 128,
      gmailMailbox: null, githubWritesEnabled: false, taskLimitMu: 1_000_000, dayLimitMu: 1_000_000 },
    modelChoices: [modelId], outputLimits: { router: 128, worker: 128 },
    gmailMailboxes: [], githubWritesAvailable: false, validateWorkspace: () => null, minimumBudgetMu: () => 1000,
  });
  const conv = await host.createManagedConversation();
  const runtimeEpoch = host.runtimeEpoch;
  const route = "/api/conversations/" + conv.id;
  web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: token, operatorSettings: settings });
  const origin = web.baseUrl;
  const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ token }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const headers = { cookie, origin, "content-type": "application/json" };
  const call = (endpoint: string, body?: object) => fetch(origin + endpoint, body ?
    { method: "POST", headers, body: JSON.stringify(body) } : { headers });
  await fake.queue({ scripts: [
    { modelId, kind: "hold_then_text", holdBarrierKey: "r14b-held",
      text: "Fixture code:\n\n```ts\nconst answer = 42;\n```", usage: { prompt_tokens: 100, completion_tokens: 10, prompt_cache_hit_tokens: 97 } },
    { modelId, kind: "text", text: "Second fixture response." },
    { modelId, kind: "text", text: "Retried fixture response." },
    { modelId, kind: "text", text: "Edited fixture response." },
  ] });
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const eq = cookie.indexOf("=");
  await cdp.send("Network.setCookie", { url: origin, name: cookie.slice(0, eq), value: cookie.slice(eq + 1), httpOnly: true });
  await cdp.send("Page.navigate", { url: origin });
  const query = (selector: string) => "document.querySelector(" + JSON.stringify(selector) + ")";
  const wait = (selector: string) => cdp.waitFor(`Boolean(${query(selector)})`);
  const click = async (selector: string) => { await wait(selector); await clickConsole(cdp, selector); };
  await wait(".chat-welcome");
  assert.match(await cdp.evalJs<string>("document.querySelector('.console-budget').textContent"), /¥.*参考折算|参考折算.*¥/);
  const drop = (name: string) => cdp.evalJs(`(() => {
    const data = new DataTransfer();
    data.items.add(new File(['Synthetic contents'], ${JSON.stringify(name)}, {type:'text/plain'}));
    document.querySelector('.chat-composer').dispatchEvent(new DragEvent('drop', { dataTransfer:data, bubbles:true, cancelable:true }));
  })()`);
  await drop("first.txt");
  await wait("#attachment-send-reason");
  assert.equal(await cdp.evalJs(`${query('[data-action="send-chat"]')}.disabled`), true);
  await click(".attachment-authorize input");
  await cdp.waitFor("document.querySelectorAll('.attachment-authorize input').length === 2");
  await click(".attachment-authorize:nth-of-type(2) input");
  await click('[data-action="send-chat"]');
  await fake.waitBarrier("r14b-held");
  await cdp.waitFor("document.querySelector('.console-budget').textContent.includes('¥0.0072')");
  const held = (await (await call("/api/budget/summary")).json()).dayAccount;
  assert.equal(held.heldMu, 1000);
  assert.equal(held.chargedMu, 0);
  await fake.releaseBarrier("r14b-held");
  await conv.waitForIdle(BACKGROUND_CONTEXT);
  await wait(".chat-code .code-token-keyword");
  await wait('.chat-code [aria-label="复制代码"]');
  await cdp.waitFor("document.querySelector('.console-budget').textContent.includes('¥0.00432')");
  await drop("second.txt");
  await wait('[aria-label="移除 second.txt"]');
  assert.equal(await cdp.evalJs(`${query('[data-action="send-chat"]')}.disabled`), false);
  await click('[data-action="send-chat"]');
  await conv.waitForIdle(BACKGROUND_CONTEXT);
  await cdp.waitFor("document.querySelector('.chat-transcript').textContent.includes('Second fixture response.')");

  const snapshot = await (await call(route + "/snapshot")).json();
  const latest = snapshot.messages.filter((message: { attachments?: unknown[] }) => message.attachments?.length).at(-1);
  const fields = { runtimeEpoch, entryId: latest.entryId, requestKey: "r14b-retry", authorizeAttachments: true,
    attachmentDestination: snapshot.attachmentDestination.fingerprint };
  assert.equal((await call(route + "/branch-retry", { ...fields, attachmentDestination: "stale" })).status, 409);
  for (const [suffix, editedContent] of [["retry", undefined], ["edit", "Edited fixture prompt"]] as const) {
    const response = await call(route + "/branch-retry", { ...fields, requestKey: suffix, editedContent });
    assert.equal(response.status, 200, await response.clone().text());
    const id = (await response.json()).conversationId;
    const branch = await host.harness.conversation(Number(id) as typeof conv.id, BACKGROUND_CONTEXT);
    await branch!.waitForIdle(BACKGROUND_CONTEXT);
    const view = await (await call("/api/conversations/" + id + "/snapshot")).json();
    const user = view.messages.find((message: { role: string }) => message.role === "user");
    assert.equal(user.attachments[0].filename, "second.txt");
    assert.notEqual(user.attachments[0].attachmentId, latest.attachments[0].attachmentId);
    if (editedContent) assert.equal(user.content, editedContent);
  }
  const filtered = await (await call("/api/conversations?conversationId=" + conv.id)).json();
  assert.deepEqual(filtered.conversations.map((item: { conversationId: string }) => item.conversationId), [String(conv.id)]);
  const shots: unknown[] = [];
  const evidence = parseTestArgs(process.argv.slice(2)).evidenceDir;
  const out = evidence && path.join(evidence, "r14b");
  shots.push(...await reviewConsoleThemes(cdp, out, "code"));
  await click('[data-nav-view="memory"]');
  await wait("[data-budget-charts]");
  assert.match(await cdp.evalJs<string>("document.querySelector('[data-budget-explanation]').textContent"), /保守占用.*实际扣款/);
  assert.ok(await cdp.evalJs<boolean>("Number(document.querySelector('.budget-analytics .budget-spend').getAttribute('width')) < 2"));
  shots.push(...await reviewConsoleThemes(cdp, out, "cost"));
  await click('[data-action="open-settings"]');
  await click('[data-settings-section="workspace"]');
  await wait('[data-settings-dialog] [data-setting="display-currency"]');
  const currency = '[data-settings-dialog] [data-setting="display-currency"]';
  await chooseField(cdp, currency, "USD");
  assert.match(await cdp.evalJs<string>("document.querySelector('.console-budget').textContent"), /\$/);
  assert.equal(await cdp.evalJs(`[...document.querySelectorAll('[data-settings-dialog] input[type="number"]')].at(-1).value`), "1");
  await cdp.evalJs(`(() => {
    window.confirm = () => true;
    const field = [...document.querySelectorAll('[data-settings-dialog] input[type="number"]')].at(-1);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '1.25');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const formSubmit = `[...document.querySelectorAll('[data-settings-dialog] button[type="submit"]')].find(b => b.textContent === '保存预算').click()`;
  await cdp.evalJs(formSubmit);
  await wait("[data-settings-restart]");
  assert.equal(settings.get().saved.dayLimitMu, 1_250_000);
  shots.push(...await reviewConsoleThemes(cdp, out, "currency"));
  // Late reconciliation must move the original reservation into settled
  // reporting even when the corrected bill is exactly the upper bound.
  const sample = host.govDb.prepare("SELECT owner_task_id FROM budget_reservations WHERE conversation_id=?")
    .get(String(conv.id))!;
  const summary = async () => (await (await call("/api/budget/summary")).json()).totals;
  const before = await summary();
  const requestId = "late-currency";
  reserveBudget(host.govDb, { requestId, runtimeEpoch, conversationId: String(conv.id),
    ownerTaskId: String(sample.owner_task_id), purpose: "router", upperMu: 1000, now: Date.now(),
    binding: {}, settleTimeoutMs: 0 });
  host.runBudgetSettlementSweep();
  const pending = await summary();
  assert.equal(pending.chargedBoundMu, before.chargedBoundMu + 1000);
  assert.equal(pending.settledMu, before.settledMu);
  host.applyTrustedLateBill({ requestId, actualMu: 1000, evidenceRef: "fixture", actorId: "fixture", billEventKey: "bill:1" });
  const after = await summary();
  assert.equal(after.chargedBoundMu, before.chargedBoundMu);
  assert.equal(after.settledMu, before.settledMu + 1000);
  assert.equal(after.correctedCount, 1);
  const corrected = (await (await call(route + "/snapshot")).json()).budgetReservations
    .find((r: { request_id: string }) => r.request_id === requestId);
  assert.equal(corrected.corrected, 1);
  const day = (await (await call("/api/budget/summary")).json()).dayAccount;
  setBudgetAccountLimit(host.govDb, { accountId: day.accountId, kind: "DAY", limitMu: day.chargedMu - 100, now: Date.now() });
  assert.equal((await (await call("/api/budget/summary")).json()).dayAccount.availableMu, -100);
  await cdp.evalJs("location.reload()");
  await wait("[data-budget-over-limit]");
  assert.ok(await cdp.evalJs("!document.querySelector('[data-budget-ledger]').textContent.includes('$-')"));
  await cdp.evalJs("history.replaceState(null, '', '#workspace/privacy-worker');location.reload()");
  await wait("#workspace-section-1");
  assert.ok(await cdp.evalJs("document.querySelector('#workspace-section-1').getBoundingClientRect().top < innerHeight"));
  assert.ok(await cdp.evalJs("document.querySelector('[data-settings-dialog] button[value=cognitive]') && !!document.querySelector('[data-settings-dialog] details[open] button[value=worker]')"));
  const stats = await fake.stats();
  assert.equal(stats.totalPhysicalRequests, 4);
  console.log(JSON.stringify({ status: "PASS", physicalRequests: stats.totalPhysicalRequests, heldMu: held.heldMu,
    settledMu: 600, browserConfigurations: shots.length, screenshots: out }));
} finally {
  await browser?.close();
  await web?.close();
  await runtime?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
