import { windowsPowerShellExe } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openOperatorSettings } from "../../src/governance/operator-settings.ts";
import { grantModelDisclosure, grantSourceRead, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { listAuthorizedAuditLog } from "../../src/governance/runs.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { launchReliableHeadlessBrowser, parseTestArgs } from "../support/cli-helpers.ts";
import { captureConsole, clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r14a-"));
const workspace = path.join(root, "workspace");
const fake = await startFakeModelServer(path.join(root, "fake"));
let runtime: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let edge: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
async function sendKeys(cdp: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>>["cdp"], selector: string, text: string) {
  await clickConsole(cdp, selector);
  await cdp.send("Input.insertText", { text });
}

try {
  mkdirSync(path.join(workspace, "docs"), { recursive: true });
  writeFileSync(path.join(workspace, "docs", "allowed.txt"), "SYNTHETIC_PUBLIC_FILE");
  writeFileSync(path.join(workspace, "docs", "local.txt"), "SYNTHETIC_LOCAL_ONLY_BODY");
  writeFileSync(path.join(workspace, "docs", ".env-fixture"), "SYNTHETIC_ENV_BODY");
  const principalId = "owner";
  const scopeId = "scope:default";
  const modelId = "r14a-fixture";
  const token = "SYNTHETIC_R14A_CONSOLE_ONLY";
  const actor = { principalId, scopeId };
  const destination = { provider: "fake-local", modelId, baseUrl: fake.baseUrl, slotName: "router" as const };
  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider: destination.provider, allowedBaseUrls: [fake.baseUrl],
    allowedModelIds: [modelId], priceVersion: "fixture" }, "SYNTHETIC_R14A_MODEL_ONLY");
  const host = runtime = await AegisHostRuntime.start({
    dataDir: path.join(root, "data"), vault,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    workspaceReadRoot: workspace, workspaceReadPaths: ["docs/"],
    modelSlots: [{ ...destination, contextWindow: 8192, maxTokens: 128, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 } }],
  });
  grantSourceRead(host.govDb, { ...actor, sourceType: "workspace", resourceId: "workspace", operations: ["read"],
    constraints: { allowedRelPaths: ["docs/"] }, now: Date.now() });
  grantModelDisclosure(host.govDb, { ...actor, ...destination, sourceType: "workspace_read", sourceId: "workspace:docs/allowed.txt", now: Date.now() });
  const tool = (id: string, name: string, args: Record<string, unknown>) => ({ modelId, kind: "tool_call" as const,
    toolCall: { id, name, arguments: args } });
  await fake.queue({ watchMarkers: ["SYNTHETIC_PUBLIC_FILE", "SYNTHETIC_LOCAL_ONLY_BODY", "SYNTHETIC_ENV_BODY", "workspace_disclosure_required"],
    scripts: [
      tool("list", "workspace_list_files", {}),
      tool("read-local", "workspace_read_file", { path: "docs/local.txt" }),
      tool("read-env", "workspace_read_file", { path: "docs/.env-fixture" }),
      tool("read-allowed", "workspace_read_file", { path: "docs/allowed.txt" }),
      { modelId, kind: "text", text: "Synthetic completed." },
      tool("before-failure", "workspace_list_files", {}),
      { modelId, kind: "stream_error", text: "Synthetic interrupted." },
    ] });
  const conv = await host.createManagedConversation();
  const conversationId = String(conv.id);
  const runtimeEpoch = host.runtimeEpoch;
  const submit = async (chatKey: string) => {
    const result = await host.submitChatCommand({ ...actor, runtimeEpoch, conversationId, chatKey, content: "Synthetic workspace check." });
    assert.equal(result.httpStatus, 200, result.code);
    await conv.waitForIdle(BACKGROUND_CONTEXT);
    await host.readConversationLiveState(conversationId);
  };
  await submit("r14a-success");
  await submit("r14a-failure");
  const runs = host.govDb.prepare("SELECT run_id, status, tool_calls_count FROM conversation_runs WHERE conversation_id=? ORDER BY first_entry_id")
    .all(conversationId);
  assert.deepEqual(runs.map((run) => [run.status, run.tool_calls_count]), [["DONE", 4], ["FAILED", 1]]);
  const stats = await fake.stats();
  assert.equal(stats.totalPhysicalRequests, 7);
  assert.ok(stats.records.some((r) => r.markerHits?.["SYNTHETIC_PUBLIC_FILE"] && r.markerHits?.workspace_disclosure_required));
  assert.ok(stats.records.every((r) => !r.markerHits?.["SYNTHETIC_LOCAL_ONLY_BODY"] && !r.markerHits?.["SYNTHETIC_ENV_BODY"]));
  let auditCount = 0;
  for (const includeAll of [false, true]) {
    const query = { principalId, activeRuntimeEpoch: runtimeEpoch, runId: String(runs[1]?.run_id), includeAll };
    const audit = listAuthorizedAuditLog(host.govDb, query);
    auditCount = audit.items.length;
    assert.ok(audit.items.some((event) => event.eventType === "budget_reserved"));
    assert.ok(audit.items.some((event) => event.eventType === "run_tool_finished"));
    assert.equal(listAuthorizedAuditLog(host.govDb, { ...query, principalId: "other" }).items.length, 0);
    assert.equal(listAuthorizedAuditLog(host.govDb, { ...query, activeRuntimeEpoch: "other-epoch" }).items.length, 0);
  }

  const operatorSettings = openOperatorSettings(path.join(root, "data"), {
    defaults: { routerModelId: modelId, workerModelId: modelId, routerMaxTokens: 128, workerMaxTokens: 128,
      gmailMailbox: null, githubWritesEnabled: false },
    modelChoices: [modelId], outputLimits: { router: 128, worker: 128 }, gmailMailboxes: [], githubWritesAvailable: false,
  });
  web = await startWebServer({ host, port: 0, consoleToken: token, operatorSettings,
    configuredWorkspaceReadPaths: ["docs/"] });
  const origin = web.baseUrl;
  const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ token }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const headers = { cookie, origin, "content-type": "application/json" };
  const json = async (url: string, body?: object) => {
    const response = await fetch(origin + url, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
    assert.equal(response.status, 200, url);
    return response.json();
  };
  const audit = await json("/api/audit-log?runId=" + encodeURIComponent(String(runs[1]?.run_id)));
  assert.equal(audit.items.length, auditCount);
  const note = await json("/api/memory", { tier: "L1", title: "Synthetic quartz", body: "合成航海日志" });
  const matches = async (query: string) => (await json("/api/memory?q=" + encodeURIComponent(query))).notes.some(
    (item: { noteId: string }) => item.noteId === note.noteId,
  );
  assert.equal(await matches("quartz"), true);
  assert.equal(await matches("航海"), true);
  assert.equal(await matches("nonmatching"), false);
  assert.equal((await json("/api/memory/export")).noteCount, 1);
  const grant = host.govDb.prepare("SELECT grant_id FROM source_read_grants WHERE source_type='memory' AND resource_id='memory:default'").get();
  revokeSourceReadGrant(host.govDb, { grantId: String(grant?.grant_id), now: Date.now(), reason: "fixture" });
  assert.equal(await matches("quartz"), false);
  assert.equal((await json("/api/memory/export")).noteCount, 0);
  assert.equal(host.govDb.prepare("PRAGMA user_version").get()?.user_version, 5000);

  for (let i = 0; i < 18; i++) await host.createManagedConversation();
  edge = await launchReliableHeadlessBrowser();
  const { cdp } = edge;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const equal = cookie.indexOf("=");
  await cdp.send("Network.setCookie", { url: origin, name: cookie.slice(0, equal), value: cookie.slice(equal + 1), httpOnly: true });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: String.raw`
    window.vaultRequests = 0;
    const send = window.fetch;
    window.fetch = (input, init) => {
      if (/^\/api\/v3\/(wiki|cognitive|research|watch|radar)\//.test(new URL(input.url ?? input, location.href).pathname)) window.vaultRequests++;
      return send(input, init);
    };
  ` });
  await cdp.send("Page.navigate", { url: origin });
  assert.ok((await json("/api/conversations")).conversations.length >= 12);
  try {
    await cdp.waitFor("document.querySelectorAll('[data-conversation-item]').length >= 12");
  } catch (error) {
    console.log(await cdp.evalJs(`(async () => ({
      login: Boolean(document.querySelector("[data-login-token]")), ready: Boolean(document.querySelector(".console-shell")),
      count: document.querySelectorAll("[data-conversation-item]").length,
      status: (await fetch("/api/conversations")).status, issues: window.aegisUiIssues,
    }))()`));
    throw error;
  }
  const positioned = await cdp.evalJs(`(() => {
    const list = document.querySelector('[data-thread-list]');
    const fixed = ['[data-action="new-conversation"]', '[data-action="logout"]'].map(s => document.querySelector(s));
    const before = fixed.map(node => node.getBoundingClientRect().top);
    list.scrollTop = list.scrollHeight;
    return { scroll: list.scrollTop, scrollHeight: list.scrollHeight, clientHeight: list.clientHeight,
      fixed: fixed.map((node, i) => ({
        before: before[i], top: node.getBoundingClientRect().top, bottom: node.getBoundingClientRect().bottom,
      })), viewport: innerHeight };
  })()`);
  const geometry = positioned as { scroll: number; viewport: number; fixed: Array<{ top: number; before: number; bottom: number }> };
  assert.ok(geometry.scroll > 0 && geometry.fixed.every((item) =>
    item.before === item.top && item.bottom <= geometry.viewport), JSON.stringify(geometry));
  const evidenceDir = parseTestArgs(process.argv.slice(2)).evidenceDir;
  const out = evidenceDir && path.join(evidenceDir, "r14a");
  const shots = await reviewConsoleThemes(cdp, out, "sidebar");
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", windowsVirtualKeyCode: 75 });
  await cdp.waitFor("!!document.querySelector('[data-command-panel]')");
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.waitFor("!document.querySelector('[data-command-panel]')");
  await clickConsole(cdp, '[data-nav-view="approvals"]');
  await cdp.waitFor("!!document.querySelector('[data-view-panel=approvals]')");
  await clickConsole(cdp, '[data-nav-view="workspace"]');
  await cdp.waitFor("Boolean(document.querySelector('[data-advanced-workspace]'))");
  if (!await cdp.evalJs("document.querySelector('[data-advanced-workspace]').open")) {
    await clickConsole(cdp, "[data-advanced-workspace] > summary");
  }
  await sendKeys(cdp, "[data-routine-input]", "Synthetic routine draft");
  await clickConsole(cdp, '[data-nav-view="memory"]');
  await clickConsole(cdp, '[data-nav-view="workspace"]');
  assert.equal(await cdp.evalJs("document.querySelector('[data-routine-input]').value"), "Synthetic routine draft");
  await clickConsole(cdp, '[data-nav-view="memory"]');
  await cdp.waitFor("Boolean(document.querySelector('[data-action=new-memory]'))");
  await clickConsole(cdp, '[data-action="new-memory"]');
  await sendKeys(cdp, "[data-memory-editor] textarea", "Synthetic memory draft");
  await clickConsole(cdp, '[data-nav-view="workspace"]');
  await clickConsole(cdp, '[data-nav-view="memory"]');
  await cdp.waitFor("Boolean(document.querySelector('[data-memory-editor] textarea'))");
  await sendKeys(cdp, "[data-memory-editor] input[maxlength='160']", "Denied domain");
  await clickConsole(cdp, "[data-memory-editor] button[type=submit]");
  await cdp.waitFor("document.body.innerText.includes('没有此记忆域的读取权限')");
  assert.equal(host.govDb.prepare("SELECT count(*) n FROM memory_notes WHERE title='Denied domain'").get()?.n, 0);
  assert.equal(await cdp.evalJs("document.querySelector('[data-memory-editor] textarea').value"), "Synthetic memory draft");
  assert.equal(await cdp.evalJs("window.vaultRequests"), 0, "unbound navigation must not probe Vault endpoints");

  // The earlier tool was denied disclosure of local.txt. Grant only its current version from the composer.
  await clickConsole(cdp, "[data-nav-view=chat]");
  await clickConsole(cdp, "[data-action=new-conversation]");
  await cdp.waitFor("!!document.querySelector('[data-chat-input]:enabled')");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sendKeys(cdp, "[data-chat-input]", "Check the selected file");
  const draft = "document.querySelector('[data-chat-input]')?.value === 'Check the selected file'";
  await cdp.waitFor(draft);
  const pick = '[data-workspace-ref-item="docs/local.txt"]';
  const grantFile = '[data-workspace-disclosure="docs/local.txt"]';
  await clickConsole(cdp, "[data-action=reference-workspace-file]");
  await cdp.waitFor(`document.querySelector('${pick}')?.innerText.includes('需授权')`);
  await captureConsole(cdp, out, "reference-local");
  await clickConsole(cdp, pick);
  await cdp.waitFor(`document.querySelector('${grantFile}')?.parentElement === document.activeElement`);
  assert.equal(await cdp.evalJs("document.querySelectorAll('[data-workspace-disclosure]').length"), 1);
  await captureConsole(cdp, out, "reference-permission");
  await cdp.evalJs(`(() => {
    const confirm = window.confirm;
    window.confirm = message => { window.confirm = confirm; window.grantMessage = message; return true; };
  })()`);
  await clickConsole(cdp, grantFile);
  await cdp.waitFor(`document.querySelector('${grantFile}')?.innerText.includes('撤销送模授权')`);
  const message = await cdp.evalJs<string>("window.grantMessage");
  for (const term of ["docs/local.txt", "当前版本", "对话与只读工具", "router", modelId, fake.baseUrl]) assert.ok(message.includes(term));
  await clickConsole(cdp, '[aria-label="关闭设置"]');
  await cdp.waitFor(draft);
  await clickConsole(cdp, "[data-action=reference-workspace-file]");
  await cdp.waitFor(`document.querySelector('${pick}')?.innerText.includes('已授权可发送')`);
  await clickConsole(cdp, pick);
  await clickConsole(cdp, '[aria-label="关闭文件引用"]');
  const selectedFile = `!!document.querySelector('[aria-label="移除 docs/local.txt"]')`;
  await cdp.waitFor(selectedFile);
  await cdp.send("Network.enable");
  const offline = (value: boolean) => cdp.send("Network.emulateNetworkConditions", {
    offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });
  await offline(true);
  try {
    await cdp.waitFor("!navigator.onLine");
    await clickConsole(cdp, "[data-action=refresh-snapshot]");
    await cdp.waitFor("document.querySelector('.composer-status')?.innerText.includes('无法连接本机')");
  } finally { await offline(false); }
  await cdp.waitFor("navigator.onLine && !!document.querySelector('[data-chat-input]:enabled') && !document.querySelector('[data-connection-issue]')");
  assert.equal(await cdp.evalJs(`${draft} && ${selectedFile}`), true);
  assert.equal((await fake.stats()).totalPhysicalRequests, 7);
  await fake.queue({ watchMarkers: ["SYNTHETIC_LOCAL_ONLY_BODY", "SYNTHETIC_ENV_BODY", "SYNTHETIC_PUBLIC_FILE", "docs/local.txt"],
    scripts: [tool("authorized", "workspace_read_file", { path: "docs/local.txt" }),
      { modelId, kind: "text", text: "Verified current version." }] });
  await clickConsole(cdp, "[data-action=send-chat]");
  await cdp.waitFor("document.body.innerText.includes('Verified current version.')");
  const after = await fake.stats();
  assert.equal(after.totalPhysicalRequests, 9);
  const sent = after.records.slice(7);
  assert.ok(sent[0]?.markerHits?.["docs/local.txt"] && !sent[0].markerHits.SYNTHETIC_LOCAL_ONLY_BODY);
  assert.equal(sent[1]?.markerHits?.SYNTHETIC_LOCAL_ONLY_BODY, 1);
  assert.ok(sent.every(r => !r.markerHits?.SYNTHETIC_ENV_BODY && !r.markerHits?.SYNTHETIC_PUBLIC_FILE));
  await captureConsole(cdp, out, "reference-result");

  if (process.platform === "win32") {
    const clipboardDir = path.join(root, "clipboard-instance");
    const init = spawnSync(process.execPath, ["src/index.ts", "--data-dir", clipboardDir, "--initialize-only"], {
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AEGISPI_/i.test(key))),
      encoding: "utf8", windowsHide: true,
    });
    assert.equal(init.status, 0, init.stderr);
    const command = `
      $ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.Security
      $bytes = [byte[]] (1..32)
      $protected = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser')
      [IO.File]::WriteAllBytes((Join-Path $env:AEGIS_R14A_FIXTURE 'console-token.dpapi'), $protected)
      function global:Set-Clipboard([string] $Value) {
        if ($Value -cne [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()) { throw 'Wrong fixture token.' }
        $env:AEGIS_R14A_CLIPBOARD_MOCKED = "yes"
      }
      & ./scripts/manage-local.ps1 -Action copy-token -DataDir $env:AEGIS_R14A_FIXTURE
      if ($env:AEGIS_R14A_CLIPBOARD_MOCKED -ne "yes") { throw 'Clipboard function was not invoked.' }
    `;
    const copy = spawnSync(windowsPowerShellExe(), ["-NoProfile", "-Command", command], {
      env: { ...process.env, AEGIS_R14A_FIXTURE: clipboardDir }, encoding: "utf8", windowsHide: true,
    });
    assert.equal(copy.status, 0, copy.stderr);
    assert.equal(copy.stdout.trim(), "Console token copied to the clipboard.");
  }

  console.log(JSON.stringify({ status: "PASS", sqliteVersion: process.versions.sqlite, userVersion: 5000, auditCount,
    physicalRequests: after.totalPhysicalRequests, beforeGrant: stats.totalPhysicalRequests, runs: runs.map((run) => ({ status: run.status, tools: run.tool_calls_count })),
    screenshots: out, browserConfigurations: shots.length }));
} finally {
  await edge?.close();
  await web?.close();
  await runtime?.close();
  await fake.stop();
  rmSync(root, { recursive: true, force: true });
}
