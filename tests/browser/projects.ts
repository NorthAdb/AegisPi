import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser, MinimalCdpClient, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";

const { evidenceDir } = parseTestArgs(process.argv.slice(2));
const dataDir = mkdtempSync(path.join(tmpdir(), "aegis-projects-"));
const token = "SYNTHETIC_PROJECT_CONSOLE";
let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
let second: MinimalCdpClient | undefined;

async function input(page: MinimalCdpClient, selector: string, text: string) {
  await clickConsole(page, selector);
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "a", code: "KeyA", modifiers: 2, commands: ["selectAll"] });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2 });
  await page.send("Input.insertText", { text });
  assert.equal(await page.evalJs(`document.querySelector('${selector}').value`), text);
}

async function navigate(page: MinimalCdpClient, login = false) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.navigate", { url: web!.baseUrl });
  if (login) {
    await input(page, "[data-login-token]", token);
    await clickConsole(page, "[data-action=login]");
  }
  await clickConsole(page, "[data-nav-view=workspace]");
  await page.waitFor("document.querySelector('h1')?.innerText.includes('工作台')");
  await clickConsole(page, "[data-action=open-topics]");
  await page.waitFor("!!document.querySelector('[data-project-new]:enabled')");
}

async function focus(page: MinimalCdpClient) {
  await page.send("Page.bringToFront");
  await page.waitFor("document.visibilityState === 'visible'");
}

async function projectAction(page: MinimalCdpClient, title: string) {
  const selector = title.startsWith("确认")
    ? ".project-panel .project-actions:has(h2) + p + .project-actions > button:first-of-type"
    : ".project-panel .project-actions:has(h2) > button:last-of-type";
  await page.waitFor(`document.querySelector('${selector}')?.innerText.trim() === ${JSON.stringify(title)}`);
  await clickConsole(page, selector);
}

try {
  host = await AegisHostRuntime.start({
    dataDir, vault: new HostCredentialVault(), modelSlots: [], egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
  });
  web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: token });
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await watchConsole(cdp);
  await navigate(cdp, true);
  console.log((await cdp.send<{ product: string }>("Browser.getVersion")).product);
  await reviewConsoleThemes(cdp, evidenceDir, "projects-empty");
  await clickConsole(cdp, "[data-project-new]");
  await input(cdp, "[data-project-name]", "北斗离线检索");
  await input(cdp, "[data-project-goal]", "在离线环境中检索技术资料");
  await clickConsole(cdp, "[data-project-save]");
  await cdp.waitFor("!!document.querySelector('[data-project-edit]:enabled')");
  await input(cdp, "[data-project-quick]", "已建好索引");
  await clickConsole(cdp, "[data-project-confirm]");
  await cdp.waitFor("document.querySelector('article.project-entry')?.innerText.includes('已建好索引')");
  await input(cdp, "[data-project-quick]", "进展：完成首轮回归\n新决定：采用 Quartz 2.0\n新限制：不得联网\n待决：缓存大小");
  const boxes = ".project-entry > label > input[type=checkbox]";
  assert.deepEqual(await cdp.evalJs(`Array.from(document.querySelectorAll('${boxes}'), el => el.checked)`), [true, false, false, true]);
  await clickConsole(cdp, boxes + ":not(:checked)");
  await clickConsole(cdp, boxes + ":not(:checked)");
  await clickConsole(cdp, "[data-project-confirm]");
  await cdp.waitFor("document.querySelectorAll('article.project-entry').length === 5");
  await reviewConsoleThemes(cdp, evidenceDir, "projects-detail", ".project-panel");
  await clickConsole(cdp, "[data-project-edit]");
  await input(cdp, "[data-project-goal]", "保留本地索引，优先支持中文");

  const target = await fetch("http://127.0.0.1:" + browser.debugPort + "/json/new?about:blank", { method: "PUT" });
  assert.equal(target.status, 200);
  second = await MinimalCdpClient.connect((await target.json()).webSocketDebuggerUrl);
  await second.send("Page.enable");
  await second.send("Runtime.enable");
  await watchConsole(second);
  await navigate(second);
  await clickConsole(second, "[data-project-id]");
  await clickConsole(second, "[data-project-edit]");
  const draft = "旧版草稿，先测英文";
  await input(second, "[data-project-goal]", draft);
  await focus(cdp);
  await clickConsole(cdp, "[data-project-save]");
  await cdp.waitFor("document.querySelector('.project-panel')?.innerText.includes('优先支持中文')");
  await focus(second);
  await clickConsole(second, "[data-project-save]");
  await second.waitFor("document.querySelector('[data-project-conflict]')?.innerText.includes('优先支持中文')");
  assert.equal(await second.evalJs("document.querySelector('[data-project-goal]').value"), draft);
  await reviewConsoleThemes(second, evidenceDir, "projects-conflict", "[data-project-conflict]");
  await clickConsole(second, "[data-project-conflict] button");
  await second.waitFor("!!document.querySelector('[data-project-edit]:enabled')");
  await second.send("Page.navigate", { url: "about:blank" });
  await navigate(second);
  await clickConsole(second, "[data-project-id]");
  await second.waitFor("document.querySelectorAll('article.project-entry').length === 5");
  const saved = await second.evalJs<string>("document.querySelector('.project-panel').innerText");
  for (const text of ["优先支持中文", "已建好索引", "完成首轮回归", "采用 Quartz 2.0", "不得联网", "缓存大小"]) {
    assert.ok(saved.includes(text), text);
  }
  assert.ok(!saved.includes(draft));
  await projectAction(second, "归档");
  await projectAction(second, "确认归档");
  await second.waitFor("document.querySelector('[data-project-id]:enabled')?.innerText.includes('已归档')");
  assert.equal(await second.evalJs("!!document.querySelector('[data-project-quick]')"), false);
  await projectAction(second, "恢复");
  await projectAction(second, "确认恢复");
  await second.waitFor("!!document.querySelector('[data-project-quick]:enabled')");
  assert.equal(await second.evalJs("document.querySelectorAll('article.project-entry').length"), 5);
  assert.equal(host.govDb.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n, 0);
  console.log("Projects PASS: no Vault, free text, four fields, stale edit, preserved draft, reopen, no reservations");
} finally {
  second?.close();
  await browser?.close();
  await web?.close();
  await host?.close();
  await rmDirWithRetry(dataDir);
}
