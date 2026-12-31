import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openOperatorConnections } from "../../src/runtime/operator-connections.ts";
import { listOperatorModelCatalog } from "../../src/runtime/models.ts";
import { openOperatorSettings } from "../../src/governance/operator-settings.ts";
import { createCognitivePipeline } from "../../src/runtime/cognitive-pipeline.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";
import { startWebServer } from "../../src/web/server.ts";
import { owner, tokens } from "../fakes/cognitive-fixture.ts";
import { captureConsole, clickConsole, watchConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";

const { evidenceDir } = parseTestArgs(process.argv.slice(2));
const root = mkdtempSync(path.join(tmpdir(), "aegis-settings-refresh-"));
const dataDir = path.join(root, "data");
const a = path.join(root, "first"), b = path.join(root, "second");
let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
let pipeline: ReturnType<typeof createCognitivePipeline> | undefined;
try {
  for (const dir of [a, b]) {
    mkdirSync(dir);
    ensureVaultStructure(dir, dataDir);
    writeFileSync(path.join(dir, "wiki/topics", path.basename(dir) + ".md"), "# Synthetic");
  }
  const operatorSettings = openOperatorSettings(dataDir, {
    defaults: { routerModelId: "fixture", workerModelId: "fixture", routerMaxTokens: 4096, workerMaxTokens: 4096,
      gmailMailbox: null, githubWritesEnabled: false, vaultRoot: a },
    modelChoices: ["fixture"], outputLimits: { router: 4096, worker: 4096 },
    gmailMailboxes: [], githubWritesAvailable: false, minimumBudgetMu: () => 1,
    validateVaultRoot(value) {
      if (value !== null && value !== a && value !== b) throw Error("invalid_vault_root");
      return value;
    },
  });
  const vaultWorkspace = createVaultWorkspace({ dataDir, owner, legacyRoot: () => undefined,
    preferences: () => operatorSettings.get().active });
  const cognitive = pipeline = createCognitivePipeline({ host: () => host!, vault: vaultWorkspace, ...owner });
  host = await AegisHostRuntime.start({
    dataDir, vaultWorkspace, vault: new HostCredentialVault(), modelSlots: [],
    durableExtensions: [cognitive.extension], smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    beforeResume(ready) { host = ready; vaultWorkspace.attach(ready.govDb); },
  });
  const operatorConnections=openOperatorConnections(dataDir,async()=>{throw Error("unexpected_connector")});
  web = await startWebServer({ host, cognitive, operatorSettings, operatorConnections, listOperatorModelCatalog, port: 0, consoleToken: tokens.owner });
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await watchConsole(cdp);
  console.log((await cdp.send<{ product: string }>("Browser.getVersion")).product);
  const click = (selector: string) => clickConsole(cdp, selector);
  const settings = async () => {
    await click("[data-action=open-settings]");
    await click("[data-settings-section=workspace]");
  };
  const close = async () => {
    await cdp.waitFor("document.querySelector('[data-settings-dialog]')?.innerText.includes('已保存')");
    await click("[aria-label=关闭设置]");
    await cdp.waitFor("!document.querySelector('[data-settings-dialog]')");
  };
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Page.navigate", { url: web.baseUrl });
  const login = async () => {
    await cdp.waitFor("document.querySelector('[data-login-token]')?.value === ''");
    assert.equal(await cdp.evalJs("!!document.querySelector('[data-nav-view], [data-vault-browser], [data-project-name]')"), false);
    assert.equal(await cdp.evalJs("document.body.innerText.includes('second.md') || !!location.search || !!location.hash"), false);
    await click("[data-login-token]");
    await cdp.send("Input.insertText", { text: tokens.owner });
    await click("[data-action=login]");
    await cdp.waitFor("!!document.querySelector('[data-nav-view=chat]')");
  };
  await login();
  await cdp.waitFor("!!document.querySelector('[data-action=empty-open-capture]')");
  assert.equal(await cdp.evalJs("!!document.querySelector('[data-settings-dialog]')"), false);
  await click("[data-action=empty-chat-input]");
  await cdp.send("Input.insertText", { text: "尚未配置时保留这条草稿" });
  await click("[data-action=empty-send-chat]");
  await cdp.waitFor("document.body.innerText.includes('请先配置可用模型')");
  assert.equal(await cdp.evalJs("!!document.querySelector('[data-settings-dialog]')"), false);
  assert.equal(await cdp.evalJs("document.querySelector('[data-action=empty-chat-input]').value"), "尚未配置时保留这条草稿");
  await captureConsole(cdp, evidenceDir, "local-without-model");
  await click("[data-action=open-settings]");
  await click("[data-settings-section=models]");
  await cdp.waitFor("!!document.querySelector('[data-edit-connection=model]')");
  await click("[data-edit-connection=model]");
  await cdp.waitFor("!!document.querySelector('input[name=secret]:enabled')");
  assert.equal(await cdp.evalJs("document.querySelector('input[name=secret]').form.querySelector('input[type=search]').required"),false);
  await click("input[name=secret]");
  await cdp.send("Input.insertText",{text:"invalid synthetic"});
  await click("input[name=authorize]");
  await click("input[name=baseUrl]");
  await cdp.send("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"End",code:"End",windowsVirtualKeyCode:35});
  await cdp.send("Input.insertText",{text:"/"});
  await cdp.waitFor("!document.querySelector('input[name=authorize]').checked && !document.querySelector('input[name=secret]').value");
  await click("input[name=secret]");
  await cdp.send("Input.insertText",{text:"invalid synthetic"});
  await click("input[name=authorize]");
  await click("[data-settings-dialog] form:has(input[name=secret]) button[type=submit]");
  await cdp.waitFor("document.body.innerText.includes('空格、换行及长度')");
  assert.equal(await cdp.evalJs("document.querySelector('input[name=secret]').value"),"");
  assert(!operatorConnections.active.model);
  assert.equal(host.govDb.prepare("SELECT count(*) n FROM budget_reservations").get()?.n,0);
  await click("[aria-label=关闭设置]");
  await cdp.waitFor("!document.querySelector('[data-settings-dialog]')");
  console.log("PASS optional search, changed destination clears credential and consent, invalid credential, no requests");
  async function changeVault(value: string) {
    await click("input[placeholder=AegisWiki]");
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "a", code: "KeyA", modifiers: 2, commands: ["selectAll"] });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2 });
    if (value) await cdp.send("Input.insertText", { text: value });
    else await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await click("form:has(input[placeholder=AegisWiki]) button[type=submit]");
  }
  // Delay a bound response until the Vault has been detached.
  await cdp.evalJs(`(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await fetch(...args);
      if (new URL(response.url).pathname === '/api/projects/list') window.projectLists = (window.projectLists ?? 0) + 1;
      if (new URL(response.url).pathname === '/api/conversations') {
        if (!window.releaseOld) await new Promise(resolve => { window.releaseOld = resolve; });
        else window.freshAccess = (await response.clone().json()).cognitiveAccess;
      }
      return response;
    };
  })()`);
  await click("[data-nav-view=workspace]");
  await cdp.waitFor("window.releaseOld && !!document.querySelector('[data-radar-section]')");
  await settings();
  await changeVault("");
  await close();
  await cdp.waitFor("window.freshAccess === 'none' && !document.querySelector('[data-radar-section]')");
  await cdp.evalJs("window.releaseOld()");
  await captureConsole(cdp, evidenceDir, "unbound");
  assert.equal(await cdp.evalJs("!!document.querySelector('[data-radar-section]')"), false);
  assert.equal(operatorSettings.get().active.vaultRoot, null);
  await settings();
  await changeVault(a);
  await close();
  await cdp.waitFor("window.freshAccess === 'capture' && !!document.querySelector('[data-radar-section]')");
  await click("[data-vault-toggle]");
  await cdp.waitFor("document.querySelector('[data-vault-browser]')?.innerText.includes('first.md')");
  await click("[data-action=open-topics]");
  await click("[data-project-new]");
  await click("[data-project-name]");
  await cdp.send("Input.insertText", { text: "保留合成草稿" });
  await settings();
  await click("input[placeholder=AegisWiki]");
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "a", code: "KeyA", modifiers: 2, commands: ["selectAll"] });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2 });
  await cdp.send("Input.insertText", { text: b });
  await cdp.evalJs("window.projectLists = 0");
  await click("form:has(input[placeholder=AegisWiki]) button[type=submit]");
  await close();
  assert.equal(operatorSettings.get().active.vaultRoot, b);
  await cdp.waitFor("window.projectLists > 0", 5000);
  assert.equal(await cdp.evalJs("document.querySelector('[data-project-name]')?.value"), "保留合成草稿");
  assert.equal(await cdp.evalJs("document.body.innerText.includes('first.md')"), false);
  await click("[data-vault-toggle]");
  await cdp.waitFor("document.querySelector('[data-vault-browser]')?.innerText.includes('second.md')");
  await captureConsole(cdp, evidenceDir, "vault-changed");
  assert.equal(host.govDb.prepare("UPDATE sessions SET expires_at=? WHERE revoked_at IS NULL").run(Date.now()-1).changes, 1);
  await cdp.send("Page.reload");
  await login();
  await click("[data-nav-view=workspace]");
  await click("[data-action=open-topics]");
  await cdp.waitFor("!!document.querySelector('[data-project-new]:enabled')");
  assert.equal(await cdp.evalJs("!!document.querySelector('[data-project-name]')"), false);
  await click("[data-project-new]");
  await cdp.waitFor("document.querySelector('[data-project-name]')?.value === ''");
  // Type as soon as the first login form mounts, before queued channel messages arrive.
  await cdp.evalJs(`(() => {
    window.peer = new BroadcastChannel("aegispi:auth-session");
    window.notices = 0;
    window.peer.onmessage = e => { if (e.data === "aegispi:auth-session-ended") window.notices++; };
    const observer = new MutationObserver(() => {
      const field = document.querySelector("[data-login-token]");
      if (!field) return;
      observer.disconnect();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "first input");
      field.dispatchEvent(new Event("input", {bubbles:true}));
      window.firstField = field;
    });
    observer.observe(document.body, {childList:true, subtree:true});
  })()`);
  await click("[data-action=logout]");
  await cdp.waitFor("!!window.firstField && window.notices === 1");
  assert.equal(await cdp.evalJs(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() =>
    resolve(window.firstField.isConnected && window.firstField.value === 'first input'))))`), true,
    "A delayed notification from this page must not discard the next login input");
  assert.equal(host.govDb.prepare("SELECT count(*) n FROM sessions WHERE revoked_at IS NULL AND expires_at>?").get(Date.now())?.n, 0);
  await cdp.evalJs("window.peer.postMessage('aegispi:auth-session-ended')");
  await cdp.waitFor("document.querySelector('[data-login-token]')?.value === ''");
  assert.equal(await cdp.evalJs("window.notices"), 1);
  console.log("PASS immediate login input, single logout broadcast and independent peer invalidation");
  await cdp.send("Page.navigate", { url: "about:blank" });
  await cdp.waitFor("location.href === 'about:blank'");
  await cdp.send("Page.navigate", { url: web.baseUrl });
  await login();
  await click("[data-nav-view=chat]");
  await cdp.waitFor("document.querySelector('[data-action=empty-chat-input]')?.value === ''");
  console.log("PASS session expiry, explicit login, logout, reopen and login without replay");
  assert.equal(host.govDb.prepare("SELECT COUNT(*) n FROM chat_commands").get()?.n, 0);
  assert.equal(host.govDb.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n, 0);
  console.log("PASS detach and rebind, late Vault response, Vault A to B, project draft, zero reservations");
} finally {
  await browser?.close();
  await web?.close();
  await pipeline?.stop();
  await host?.close();
  await rmDirWithRetry(root);
}
