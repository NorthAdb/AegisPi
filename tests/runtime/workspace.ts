import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openOperatorSettings } from "../../src/governance/operator-settings.ts";
import { grantSourceRead } from "../../src/governance/policy.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { launchReliableHeadlessBrowser, parseWeek2CliArgs } from "../support/cli-helpers.ts";
import { clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r08d-workspace-"));
const dataDir = path.join(root, "data");
const workspace = path.join(root, "workspace");
const inbox = path.join(workspace, "inbox");
const outside = path.join(root, "outside");
const tokens = { owner: "SYNTHETIC_R08D_WORKSPACE_OWNER", observer: "SYNTHETIC_R08D_WORKSPACE_VIEWER" };
const content = "<b data-r08d-raw>合成工作区文本</b>\n" + "预".repeat(45_000);
const readPaths = ["notes.html", "payload.bin", "alias/report.txt", "linked.txt", "NUL.txt", "inbox/new.txt", "inbox/drop.txt"];
const writePaths = ["inbox/"];
let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let edge: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
try {
  for (const directory of [dataDir, inbox, outside]) mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(workspace, "notes.html"), content);
  writeFileSync(path.join(workspace, "payload.bin"), Buffer.from([0, 0xff, 0x01]));
  writeFileSync(path.join(outside, "report.txt"), "outside");
  writeFileSync(path.join(workspace, "unlisted.txt"), "unlisted");
  symlinkSync(outside, path.join(workspace, "alias"), "junction");
  symlinkSync(outside, path.join(inbox, "alias"), "junction");
  linkSync(path.join(outside, "report.txt"), path.join(workspace, "linked.txt"));
  const workspaceConfig = { root: workspace, readPaths, writePaths };
  const state = openOperatorSettings(dataDir, {
    defaults: { routerModelId: "local", workerModelId: "local", routerMaxTokens: 100, workerMaxTokens: 100,
      gmailMailbox: null, githubWritesEnabled: false, workspace: workspaceConfig },
    modelChoices: ["local"], outputLimits: { router: 100, worker: 100 }, gmailMailboxes: [], githubWritesAvailable: false,
    validateWorkspace: () => workspaceConfig, minimumBudgetMu: () => 100,
  });
  host = await AegisHostRuntime.start({ dataDir, vault: new HostCredentialVault(), modelSlots: [],
    workspaceReadRoot: workspace, workspaceReadPaths: readPaths, egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" } });
  for (const [sourceType, operation, allowedRelPaths] of [["workspace", "read", readPaths], ["workspace_write", "write", writePaths]] as const) {
    grantSourceRead(host.govDb, { principalId: "owner", scopeId: "scope:default", sourceType, resourceId: "workspace",
      operations: [operation], now: Date.now(), constraints: { allowedRelPaths, operatorWorkspaceRoot: workspace } });
  }
  web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: tokens.owner,
    consoleTokens: { observer: tokens.observer }, operatorSettings: state });
  const origin = web.baseUrl;
  const login = async (token: string) => {
    const response = await fetch(origin + "/api/auth/login", {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ token }),
    });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie")!.split(";")[0]!;
  };
  const owner = await login(tokens.owner);
  const observer = await login(tokens.observer);
  const files = "/api/workspace/files";
  const browse = "/api/operator-settings/browse-dirs";
  const query = (kind: string, name: string) => files + "/" + kind + "?path=" + encodeURIComponent(name);
  const read = (url: string, cookie = owner) => fetch(origin + url, { headers: { cookie, origin } });
  const upload = (name: string, value: string, confirmation?: string, cookie = owner) =>
    fetch(origin + query("upload", name), { method: "POST", body: value, headers: { cookie, origin,
      "content-type": "application/octet-stream", ...(confirmation ? { "x-workspace-overwrite": confirmation } : {}) } });
  const inventory = await (await read(files)).json();
  assert.deepEqual(inventory.files.map(({ relPath }: { relPath: string }) => relPath), ["notes.html", "payload.bin"]);
  assert.deepEqual(inventory.writePaths, writePaths);
  const text = await (await read(query("preview", "notes.html"))).json();
  assert.equal(text.truncated, true);
  assert.equal(text.isBinary, false);
  assert.ok(Buffer.byteLength(text.content) <= 131_072);
  assert.equal(text.sizeBytes, Buffer.byteLength(content));
  assert.match(text.content, /^<b data-r08d-raw>/);
  const binary = await (await read(query("preview", "payload.bin"))).json();
  assert.equal(binary.isBinary, true);
  assert.equal(binary.content, null);
  const download = await read(query("download", "notes.html"));
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-type"), "application/octet-stream");
  assert.equal(download.headers.get("x-content-type-options"), "nosniff");
  assert.equal(download.headers.get("cache-control"), "private, no-store");
  assert.match(download.headers.get("content-disposition")!, /^attachment;/);
  assert.equal(await download.text(), content);
  const denied: Array<[string, number]> = [];
  for (const [name, expected] of [["../outside/report.txt", 403], ["alias/report.txt", 400], ["linked.txt", 400],
    ["NUL.txt", 400], ["notes.html:stream", 403], ["unlisted.txt", 403]] as const) {
    const response = await read(query("preview", name));
    assert.equal(response.status, expected, await response.clone().text());
    denied.push([name, response.status]);
  }
  for (const [name, expected] of [["inbox/../../outside/report.txt", 403], ["inbox/alias/report.txt", 400], ["inbox/.hidden.txt", 403],
    ["inbox/executable.exe", 400], ["unlisted.txt", 403]] as const) {
    const response = await upload(name, "unauthorized");
    assert.equal(response.status, expected);
    denied.push([name, response.status]);
  }
  assert.equal((await upload("inbox/new.txt", "unauthorized", undefined, observer)).status, 403);
  assert.equal((await read(query("preview", "notes.html"), observer)).status, 403);
  assert.equal((await read(browse, observer)).status, 403);
  const first = await upload("inbox/new.txt", "First synthetic upload");
  assert.equal(first.status, 201, await first.clone().text());
  const existing = await upload("inbox/new.txt", "Second synthetic upload");
  assert.equal(existing.status, 409);
  const confirmation = (await existing.json()).confirmation;
  assert.match(confirmation, /^[a-f0-9]{64}$/);
  assert.equal(readFileSync(path.join(inbox, "new.txt"), "utf8"), "First synthetic upload");
  assert.equal((await upload("inbox/new.txt", "Second synthetic upload", confirmation)).status, 200);
  assert.equal((await upload("inbox/new.txt", "Stale replacement", confirmation)).status, 409);
  assert.equal(readFileSync(path.join(inbox, "new.txt"), "utf8"), "Second synthetic upload");
  assert.equal(readFileSync(path.join(outside, "report.txt"), "utf8"), "outside");

  const shortcuts = await (await read(browse)).json();
  const workspaceRoot = path.parse(workspace).root;
  assert.ok(shortcuts.entries.some((entry: { label: string; path: string }) =>
    entry.label === workspaceRoot && entry.path === workspaceRoot));
  const tree = await (await read(browse + "?path=" + encodeURIComponent(workspace))).json();
  assert.deepEqual(tree.entries.map(({ label }: { label: string }) => label), ["inbox"]);
  assert.equal((await read(browse + "?path=" + encodeURIComponent(path.join(workspace, "alias")))).status, 400);
  assert.equal((await read(browse + "?path=" + encodeURIComponent(dataDir))).status, 400);

  edge = await launchReliableHeadlessBrowser();
  const { cdp } = edge;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const sep = owner.indexOf("=");
  await cdp.send("Network.setCookie", { url: origin, name: owner.slice(0, sep), value: owner.slice(sep + 1), httpOnly: true });
  await cdp.send("Page.navigate", { url: origin });
  const has = (selector: string) => cdp.waitFor("Boolean(document.querySelector(" + JSON.stringify(selector) + "))");
  const click = (selector: string) => clickConsole(cdp, selector);
  await has('[data-nav-view="workspace"]');
  await click('[data-nav-view="workspace"]');
  await has('[data-workspace-preview="notes.html"]');
  await click('[data-workspace-preview="notes.html"]');
  await has("[data-workspace-preview-dialog]");
  assert.match(await cdp.evalJs<string>("getComputedStyle(document.querySelector('[data-workspace-preview-dialog]')).backgroundColor"), /^rgb\(/);
  assert.equal(await cdp.evalJs("Boolean(document.querySelector('[data-r08d-raw]'))"), false);
  const evidence = parseWeek2CliArgs(process.argv.slice(2)).evidenceDir;
  const out = evidence && path.join(evidence, "r08d");
  const previewScreens = await reviewConsoleThemes(cdp, out, "workspace-preview");
  const downloadDir = path.join(root, "downloads");
  mkdirSync(downloadDir);
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
  await click("[data-workspace-preview-dialog] a[download]");
  const downloadPath = path.join(downloadDir, "notes.html");
  for (let attempt = 0; attempt < 40 && !existsSync(downloadPath); attempt++) await delay(100);
  assert.equal(readFileSync(downloadPath, "utf8"), content);
  await click('[aria-label="关闭预览"]');
  const drop = (name: string, body: string) => cdp.evalJs("(() => { const data = new DataTransfer();" +
    "data.items.add(new File([" + JSON.stringify(body) + "]," + JSON.stringify(name) + ",{type:'text/plain'}));" +
    "document.querySelector('[data-workspace-drop]').dispatchEvent(new DragEvent('drop', {dataTransfer:data,bubbles:true,cancelable:true})); })()");
  await drop("new.txt", "Edge drop with confirmation");
  await has("[data-workspace-conflict]");
  const conflictScreens = await reviewConsoleThemes(cdp, out, "workspace-overwrite");
  await click("[data-workspace-overwrite]");
  await cdp.waitFor("!document.querySelector('[data-workspace-conflict]') && Boolean(document.querySelector('[data-workspace-drop] [role=combobox]:not(:disabled)'))");
  assert.equal(readFileSync(path.join(inbox, "new.txt"), "utf8"), "Edge drop with confirmation");
  await drop("drop.txt", "Edge new file");
  await has('[data-workspace-preview="inbox/drop.txt"]');
  assert.equal(readFileSync(path.join(inbox, "drop.txt"), "utf8"), "Edge new file");
  await click("[data-workspace-settings]");
  await has("[data-workspace-browse]");
  await click("[data-workspace-browse]");
  await has("[data-workspace-directory-confirm]");
  assert.match(await cdp.evalJs<string>("getComputedStyle(document.querySelector('[data-workspace-directory-dialog]')).backgroundColor"), /^rgb\(/);
  const directoryScreens = await reviewConsoleThemes(cdp, out, "workspace-directory-picker");
  await cdp.waitFor("[...document.querySelectorAll('[data-workspace-directory]')].some(b => b.dataset.workspaceDirectory === " +
    JSON.stringify(inbox) + " && !b.disabled)");
  await click("[data-workspace-directory]");
  await cdp.waitFor("document.querySelector('[data-workspace-directory-dialog] nav').textContent.includes('inbox')");
  await click("[data-workspace-directory-confirm]");
  await cdp.waitFor("!document.querySelector('[data-workspace-directory-dialog]')");
  assert.equal(await cdp.evalJs("Array.from(document.querySelectorAll('input')).some(i => i.value === " + JSON.stringify(inbox) + ")"), true);
  const audits = host.govDb.prepare("SELECT count(*) AS n FROM audit_events WHERE event_type = 'operator_workspace_file_uploaded'").get()?.n;
  assert.equal(audits, 4);
  const result = { status: "PASS", denied, unauthorizedSubjectStatuses: [403, 403, 403], downloadBytes: Buffer.byteLength(content),
    previewBytes: Buffer.byteLength(text.content), conflictStatus: 409, uploadAudits: audits, directoryLinksListed: 0,
    screenshots: [...previewScreens, ...conflictScreens, ...directoryScreens] };
  if (out) writeFileSync(path.join(out, "workspace.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await edge?.close();
  await web?.close();
  await host?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
