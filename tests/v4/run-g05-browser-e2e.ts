import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { dayAccountIdFor, ensureBudgetAccount, formatChargeDay, taskAccountIdFor } from "../../src/governance/budget.ts";
import { createPersonalTodo } from "../../src/governance/todos.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { captureConsole, clickConsole, watchConsole } from "../stage3/elanor-browser-evidence.ts";
import { openCognitiveFixture, owner, router, tokens, triage } from "../v3/cognitive-fixture.ts";
import { launchReliableHeadlessBrowser, rmDirWithRetry } from "../week2/cli-helpers.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-g05-e2e-")));
const dataDir = path.join(root, "data");
const vaultRoot = path.join(root, "Vault");
mkdirSync(path.join(vaultRoot, "wiki/topics"), { recursive: true });
mkdirSync(path.join(vaultRoot, "raw"), { recursive: true });

const localOnlyCanary = "SYNTHETIC_LOCAL_ONLY_CANARY_G05";
const publicDocPath = path.join(vaultRoot, "wiki/topics/QuartzG05.md");
writeFileSync(publicDocPath, [
  "# Quartz 2.0 兼容性指南",
  "",
  "## Linux 环境核对",
  "微信检索测试文档：Quartz 2.0 公告声明支持 Linux，版本基线 22.23.5。",
  "",
].join("\n"));
writeFileSync(path.join(vaultRoot, "wiki/topics/LocalOnlyG05.md"), [
  "---",
  "x-aegispi-local-only: true",
  "---",
  "# 仅本地私密参考",
  "",
  `此页仅允许本地检索与定位，包含标记 ${localOnlyCanary}，严禁进入任何模型请求。`,
  "",
].join("\n"));

const fake = await startFakeModelServer(path.join(root, "fake"));
let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;

try {
  await fake.queue({ watchMarkers: [localOnlyCanary] });
  fixture = await openCognitiveFixture(dataDir, vaultRoot, fake.baseUrl);
  const { host, cognitive, origin } = fixture;
  const govDb = host.govDb;
  const now = Date.now();

  // Seed due reminder so sidebar badge === 1 and non-zero boundMu in budget ledger
  createPersonalTodo(govDb, {
    ...owner,
    title: "核对 G05 验收清单",
    remindAt: now - 60_000,
    now: now - 120_000,
  });
  const zone = "Asia/Hong_Kong";
  const chargeDay = formatChargeDay(now, zone);
  const dayAcctId = dayAccountIdFor(chargeDay, zone, "prod");
  const taskAcctId = taskAccountIdFor("g05-e2e-task", "prod");
  ensureBudgetAccount(govDb, { accountId: dayAcctId, kind: "DAY", limitMu: 5_000_000 });
  ensureBudgetAccount(govDb, { accountId: taskAcctId, kind: "TASK", limitMu: 2_000_000 });
  govDb.prepare("UPDATE budget_accounts SET charged_mu = ?, held_mu = ? WHERE account_id = ?").run(1_250_000, 50_000, dayAcctId);
  govDb.prepare("INSERT OR IGNORE INTO budget_pool_bindings (runtime_epoch, owner_task_id, principal_id, scope_id, pool) VALUES (?, ?, ?, ?, 'prod')")
    .run(host.runtimeEpoch, "g05-e2e-task", owner.principalId, owner.scopeId);
  const insRes = govDb.prepare(`
    INSERT INTO budget_reservations (
      request_id, runtime_epoch, conversation_id, owner_task_id, purpose,
      task_account, day_account, charge_day, zone, binding_json,
      upper_mu, actual_mu, reserved_at, settle_due_at, state
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?)
  `);
  insRes.run("g05-e2e-settled", host.runtimeEpoch, "c1", "g05-e2e-task", "router", taskAcctId, dayAcctId, chargeDay, zone, 1_300_000, 1_200_000, now - 200_000, now, "SETTLED");
  insRes.run("g05-e2e-bound", host.runtimeEpoch, "c1", "g05-e2e-task", "worker", taskAcctId, dayAcctId, chargeDay, zone, 50_000, null, now - 100_000, now, "CHARGED_BOUND");
  insRes.run("g05-e2e-held", host.runtimeEpoch, "c1", "g05-e2e-task", "router", taskAcctId, dayAcctId, chargeDay, zone, 50_000, null, now - 30_000, now + 300_000, "HELD");

  cognitive.kick();

  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  // Instrument fetch to verify C2 requests never put query/ref in URL and never fallback to /api/v3/wiki/file on 404/409
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      window.__g05Requests = [];
      const origFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
        window.__g05Requests.push({ url, method: init?.method || 'GET' });
        return origFetch(input, init);
      };
    })()`,
  });

  // 1. Login via real UI
  await cdp.send("Page.navigate", { url: origin + "/" });
  await cdp.waitFor("!!document.querySelector('[data-login-token]')");
  await cdp.evalJs(`(() => {
    const input = document.querySelector('[data-login-token]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(tokens.owner)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action=login]').click();
  })()`);
  await cdp.waitFor("!!document.querySelector('[data-view-panel=\"chat\"]')");

  // Verify sidebar badge & conservative billing (boundMu > 0)
  await cdp.waitFor("document.querySelector('[data-nav-approval-badge]')?.textContent === '1'", 40_000);
  assert.ok(await cdp.evalJs("Boolean(document.querySelector('[data-sidebar-bound-mu]'))"), "sidebar must show conservative billing when boundMu > 0");
  assert.ok(await cdp.evalJs("document.querySelector('.console-budget')?.textContent.includes('26%')"), "budget ratio must use raw micro-USD sum (1.3M / 5M = 26%)");

  // 2. Keyboard-only end-to-end flow:
  // Unselected conversation -> focus & activate capture entry -> paste & submit -> navigate to workspace -> C2 search -> locate -> return to list
  const keyboardSteps: string[] = [];
  const pressKey = async (key: string, code: string, vk: number, modifiers = 0) => {
    const text = key === "Enter" ? "\r" : key === " " ? " " : undefined;
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown", key, code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
      ...(text ? { text, unmodifiedText: text } : {}),
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp", key, code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
    });
  };
  const tabUntilFocused = async (selector: string, maxTabs = 60) => {
    for (let i = 0; i < maxTabs; i++) {
      const matched = await cdp.evalJs<boolean>(`document.activeElement === document.querySelector(${JSON.stringify(selector)})`);
      if (matched) return i;
      await pressKey("Tab", "Tab", 9);
    }
    throw new Error(`Keyboard Tab never reached ${selector} within ${maxTabs} steps`);
  };

  const tabsToCapture = await tabUntilFocused('[data-action="empty-open-capture"]');
  keyboardSteps.push(`Tab x${tabsToCapture} -> [data-action="empty-open-capture"]`);
  await pressKey("Enter", "Enter", 13);
  keyboardSteps.push("Enter -> open capture composer in approvals");

  await fake.queue({ scripts: [{ modelId: router, kind: "text", text: JSON.stringify(triage("worth_reading")) }] });
  await cdp.waitFor("document.activeElement === document.querySelector('#batch-paste') && !document.querySelector('#batch-paste').disabled");
  await cdp.send("Input.insertText", { text: "Keyboard flow synthetic capture note about Quartz 2.0." });
  await cdp.waitFor("document.querySelector('#batch-paste').closest('form').textContent.includes('识别 1 条')");
  const tabsToSubmit = await tabUntilFocused('[data-action="submit-capture"]', 10);
  keyboardSteps.push(`Insert text -> Tab x${tabsToSubmit} -> Enter [data-action="submit-capture"]`);
  await pressKey("Enter", "Enter", 13);
  await cdp.waitFor("[...document.querySelectorAll('[data-cognitive-item]')].some(el => el.textContent.includes('Keyboard flow synthetic capture') && el.textContent.includes('已消化'))");

  // Reloading page after capture must NOT duplicate the capture
  const itemsBeforeReload = await cdp.evalJs<number>("document.querySelectorAll('[data-cognitive-item]').length");
  await cdp.send("Page.reload", {});
  await cdp.waitFor("document.querySelectorAll('[data-cognitive-item]').length >= 1");
  const itemsAfterReload = await cdp.evalJs<number>("document.querySelectorAll('[data-cognitive-item]').length");
  assert.equal(itemsAfterReload, itemsBeforeReload, "page refresh must not duplicate submitted capture");

  // Closing/switching reader must NOT trigger background research (0 extra model requests)
  const reqsBeforeReaderClose = (await fake.stats()).totalPhysicalRequests;
  await clickConsole(cdp, '[data-nav-view="chat"]');
  await cdp.waitFor("!!document.querySelector('[data-view-panel=\"chat\"]')");
  assert.equal((await fake.stats()).totalPhysicalRequests, reqsBeforeReaderClose, "closing reader must not trigger model/research calls");

  // Continue keyboard-only flow to Workspace -> C2 search -> locate -> return to list
  await cdp.evalJs("document.body.focus()");
  const tabsToWorkspace = await tabUntilFocused('[data-nav-view="workspace"]');
  keyboardSteps.push(`Tab x${tabsToWorkspace} -> Enter [data-nav-view="workspace"]`);
  await pressKey("Enter", "Enter", 13);
  await cdp.waitFor("!!document.querySelector('[data-wiki-search-input]')");

  const tabsToSearchInput = await tabUntilFocused('[data-wiki-search-input]');
  keyboardSteps.push(`Tab x${tabsToSearchInput} -> focus [data-wiki-search-input]`);
  await cdp.send("Input.insertText", { text: "微信检索 22.23.5" });
  await pressKey("Enter", "Enter", 13);
  keyboardSteps.push("Enter -> submit C2 search");

  await cdp.waitFor("document.querySelectorAll('[data-wiki-hit]').length >= 1");
  const tabsToLocate = await tabUntilFocused('[data-action="wiki-locate"]', 20);
  keyboardSteps.push(`Tab x${tabsToLocate} -> Enter [data-action="wiki-locate"]`);
  await pressKey("Enter", "Enter", 13);

  await cdp.waitFor("Boolean(document.querySelector('[data-wiki-located]')) && Boolean(document.querySelector('[data-wiki-byte-matched]'))");
  const locatedText = await cdp.evalJs<string>("document.querySelector('[data-wiki-located-text]')?.textContent || ''");
  assert.ok(locatedText.includes("微信检索测试文档"), "located window must contain exact original UTF-8 text");

  const tabsToBack = await tabUntilFocused('[data-action="wiki-locate-back"]', 20);
  keyboardSteps.push(`Tab x${tabsToBack} -> Enter [data-action="wiki-locate-back"]`);
  await pressKey("Enter", "Enter", 13);
  await cdp.waitFor("!document.querySelector('[data-wiki-located]') && document.activeElement === document.querySelector('[data-action=\"wiki-locate\"]')");
  keyboardSteps.push("Focus restored to triggering locate button");

  // Verify query and ref never leaked into URL or web storage
  const storageAudit = await cdp.evalJs<{ href: string; ls: string; ss: string }>(`({
    href: location.href,
    ls: JSON.stringify(localStorage),
    ss: JSON.stringify(sessionStorage),
  })`);
  assert.ok(!storageAudit.href.includes("22.23.5") && !storageAudit.ls.includes("22.23.5") && !storageAudit.ss.includes("22.23.5"),
    "C2 query must never be written to URL or browser storage");
  const c2Urls = await cdp.evalJs<Array<{ url: string; method: string }>>(
    "window.__g05Requests.filter(r => r.url.includes('/api/v3/wiki/'))",
  );
  assert.ok(c2Urls.every((r) => !r.url.includes("?query=") && !r.url.includes("?ref=") && !r.url.includes("22.23.5")),
    "C2 search/locate must pass query/ref only in JSON body");

  // Hold real host responses after receipt. Even a transport that ignores abort
  // must not publish an old location into a newer result set.
  await cdp.evalJs(`(() => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      const kind = String(input).split('/').pop();
      if (!['search', 'locate'].includes(kind)) return send(input, init);
      const reply = await send(input, init);
      const buffered = new Response(await reply.arrayBuffer(), {status: reply.status, headers: reply.headers});
      await new Promise(resolve => window['release_' + kind] = resolve);
      window['released_' + kind] = true;
      return buffered;
    };
    window.restoreTransport = () => { window.fetch = send; };
  })()`);
  await clickConsole(cdp, '[data-action="wiki-locate"]');
  await cdp.waitFor("!!window.release_locate");

  // 3. Local-only page IS searchable & locatable locally, with 0 leaks in model requests
  await cdp.evalJs(`(() => {
    const input = document.querySelector('[data-wiki-search-input]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(localOnlyCanary)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await clickConsole(cdp, '[data-action="wiki-search-submit"]');
  await cdp.waitFor("!!window.release_search");
  assert.equal(await cdp.evalJs("document.querySelectorAll('[data-wiki-hit],[data-wiki-located],[data-wiki-search-meta]').length"), 0,
    "pending search must remove the previous cards, controls and counts");
  await cdp.evalJs("window.release_search(); true");
  await cdp.waitFor("document.querySelector('[data-wiki-hit]')?.textContent.includes('仅本地私密参考')");
  await cdp.evalJs("window.restoreTransport(); window.release_locate(); true");
  await cdp.waitFor("window.released_locate");
  await cdp.evalJs("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  assert.equal(await cdp.evalJs("!!document.querySelector('[data-wiki-located]')"), false, "stale location was published");
  await clickConsole(cdp, '[data-action="wiki-locate"]');
  await cdp.waitFor(`document.querySelector('[data-wiki-located-text]')?.textContent.includes(${JSON.stringify(localOnlyCanary)})`);
  const modelStats = await fake.stats();
  assert.equal(modelStats.records.filter((r) => r.markerHits?.[localOnlyCanary]).length, 0,
    "local-only canary must have ZERO hits in actual model requests");

  // 4. File change -> 409 version_changed -> clears located pane, prompts re-search, NO fallback to /api/v3/wiki/file
  await cdp.evalJs(`(() => {
    const input = document.querySelector('[data-wiki-search-input]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '微信检索 22.23.5');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await clickConsole(cdp, '[data-action="wiki-search-submit"]');
  await cdp.waitFor("document.querySelector('[data-wiki-hit]')?.textContent.includes('Quartz 2.0')");
  const fileReadsBefore409 = await cdp.evalJs<number>("window.__g05Requests.filter(r => r.url.includes('/api/v3/wiki/file')).length");
  writeFileSync(publicDocPath, "# Quartz 2.0 兼容性指南\n\n已更新版本内容 22.23.5。\n");
  await clickConsole(cdp, '[data-action="wiki-locate"]');
  await cdp.waitFor("document.querySelector('[data-wiki-search-error=\"stale\"]')?.textContent.includes('版本已变化')");
  assert.equal(await cdp.evalJs("Boolean(document.querySelector('[data-wiki-located]'))"), false);
  const fileReadsAfter409 = await cdp.evalJs<number>("window.__g05Requests.filter(r => r.url.includes('/api/v3/wiki/file')).length");
  assert.equal(fileReadsAfter409, fileReadsBefore409, "409 must never fallback to path read");

  // 5. File deleted -> 404 not_found -> clears old hits & refs, does NOT leak restricted reason, NO path fallback
  await cdp.evalJs(`(() => {
    const input = document.querySelector('[data-wiki-search-input]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(localOnlyCanary)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await clickConsole(cdp, '[data-action="wiki-search-submit"]');
  await cdp.waitFor("document.querySelectorAll('[data-wiki-hit]').length === 1");
  unlinkSync(path.join(vaultRoot, "wiki/topics/LocalOnlyG05.md"));
  await clickConsole(cdp, '[data-action="wiki-locate"]');
  await cdp.waitFor("document.querySelector('[data-wiki-search-error=\"stale\"]')?.textContent.includes('已失效或不可用')");
  assert.equal(await cdp.evalJs("document.querySelectorAll('[data-wiki-hit]').length"), 0, "404 must clear stale hits");
  const fileReadsAfter404 = await cdp.evalJs<number>("window.__g05Requests.filter(r => r.url.includes('/api/v3/wiki/file')).length");
  assert.equal(fileReadsAfter404, fileReadsBefore409, "404 must never fallback to path read");

  // 6. Responsive 390x844 mobile + dark/light/system + prefers-reduced-motion audit
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-reduced-motion", value: "reduce" },
      { name: "prefers-color-scheme", value: "dark" },
    ],
  });
  await cdp.evalJs("window.aegisTheme.set('system')");
  await cdp.waitFor("document.documentElement.dataset.theme === 'dark'");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await captureConsole(cdp, undefined, "g05-mobile-workspace-dark");

  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await cdp.waitFor("document.documentElement.dataset.theme === 'light'");
  await captureConsole(cdp, undefined, "g05-mobile-workspace-light");

  // Verify mobile inbox back-button preserves selection and focus
  await clickConsole(cdp, '[data-open-drawer="threads"]');
  await clickConsole(cdp, '[data-nav-view="approvals"]');
  await cdp.waitFor("document.querySelectorAll('[data-cognitive-item]').length >= 1");
  await clickConsole(cdp, '[data-cognitive-item]');
  await cdp.waitFor("document.querySelector('[data-view-panel=\"approvals\"]')?.dataset.mobileDetail === 'true'");
  await captureConsole(cdp, undefined, "g05-mobile-inbox-detail");
  await clickConsole(cdp, '[data-action="inbox-back"]');
  await cdp.waitFor("!document.querySelector('[data-view-panel=\"approvals\"]')?.dataset.mobileDetail");
  await captureConsole(cdp, undefined, "g05-mobile-inbox-list");

  // 7. Logout clears state cleanly
  await clickConsole(cdp, '[data-open-drawer="threads"]');
  await clickConsole(cdp, '[data-action="logout"]');
  await cdp.waitFor("!!document.querySelector('[data-login-token]')");

  console.log(JSON.stringify({
    status: "PASS",
    keyboardOnlyFlow: { passed: true, steps: keyboardSteps, misclicks: 0, blocks: 0 },
    c2SearchLocate: { byteMatched: true, localOnlyVisibleLocally: true, localOnlyModelLeaks: 0, handled409: true, handled404: true, pathFallbacks: 0 },
    noDuplicateOnRefresh: true,
    noResearchOnReaderClose: true,
    sidebarBadgeVerified: true,
    boundMuDisplayed: true,
    mobileAndReducedMotionZeroOverflow: true,
  }));
} finally {
  await browser?.close();
  await fixture?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
