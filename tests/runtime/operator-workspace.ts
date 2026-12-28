import { windowsPowerShellExe } from "../fakes/platform-helpers.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { checkConversationModelDisclosure, recordConversationSource } from "../../src/governance/policy.ts";
import { launchReliableHeadlessBrowser } from "../support/cli-helpers.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegis-operator-workspace-"));
const dataDir = path.join(root, "data");
const workspace = path.join(root, "workspace");
mkdirSync(workspace);
const file = path.join(workspace, "fixture.txt");
writeFileSync(file, "synthetic workspace content");
const token = "SYNTHETIC_OPERATOR_WORKSPACE_TOKEN";
const other = "SYNTHETIC_OTHER_OPERATOR_TOKEN";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AEGISPI_/i.test(key)));
const fake = await startFakeModelServer(path.join(root, "fake"));
const nodeArgs = [path.resolve("src/index.ts"), "--port", "0", "--data-dir", dataDir,
  "--allow-synthetic-fake-model", "--model-base-url", fake.baseUrl];
const child = spawn(process.execPath, nodeArgs, {
  env: { ...env, AEGISPI_CONSOLE_TOKEN: token, AEGISPI_PRINCIPAL_TOKENS_JSON: JSON.stringify({ observer: other }) },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
let errors = "";
child.stdout.on("data", (chunk) => { output += chunk.toString(); });
child.stderr.on("data", (chunk) => { errors += chunk.toString(); });
const closed = once(child, "close");
async function until<T>(check: () => T | null | Promise<T | null>): Promise<T> {
  const end = performance.now() + 25_000;
  while (performance.now() < end) {
    const result = await check();
    if (result !== null) return result;
    assert.equal(child.exitCode, null, errors);
    await delay(100);
  }
  throw new Error("Timed out waiting for test console");
}
try {
  const url = await until(() => /"baseUrl":"(http:\/\/127\.0\.0\.1:\d+)"/.exec(output)?.[1] ?? null);
  const call = (api: string, method = "GET", body?: unknown, cookie?: string) => fetch(url + api, {
    method, headers: { origin: url, ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(cookie === undefined ? {} : { cookie }) }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const login = async (secret: string) => {
    const response = await call("/api/auth/login", "POST", { token: secret });
    assert.equal(response.status, 200, await response.text());
    return response.headers.get("set-cookie")!.split(";")[0]!;
  };
  const cookie = await login(token);
  const observer = await login(other);
  const settingsPath = "/api/operator-settings";
  const swapped = await call(settingsPath, "PATCH", { routerMaxTokens: 768 }, cookie).then((res) => res.json());
  assert.equal(swapped.settings.active.routerMaxTokens, 768);
  assert.equal(swapped.settings.pendingRestart, false);
  const work = { root: workspace, readPaths: ["fixture.txt"], writePaths: [] };
  assert.equal((await call(settingsPath, "PATCH", { workspace: work }, observer)).status, 403);
  assert.equal((await call(settingsPath, "PATCH", { workspace: { ...work, readPaths: ["../outside", "fixture.txt:stream"] } }, cookie)).status, 400);
  assert.equal((await call(settingsPath, "PATCH", { taskLimitMu: 1, dayLimitMu: 1 }, cookie)).status, 400);
  const events = await call("/api/events", "GET", undefined, cookie);
  assert.equal(events.status, 200);
  for (const dayLimitMu of [400_000, 420_000, 400_000]) {
    const patch = await call(settingsPath, "PATCH", { taskLimitMu: 170_000, dayLimitMu }, cookie);
    const { settings } = await patch.json();
    assert.equal(settings.pendingRestart, false);
    assert.equal(settings.active.dayLimitMu, dayLimitMu);
  }
  const settings = await call(settingsPath, "PATCH", { workspace: work, taskLimitMu: 170_000, dayLimitMu: 380_000 }, cookie).then((res) => res.json());
  assert.equal(settings.settings.pendingRestart, true);
  assert.equal((await call(settingsPath + "/apply", "POST", undefined, cookie)).status, 202);
  await until(async () => {
    const response = await call(settingsPath, "GET", undefined, cookie).catch(() => null);
    if (!response?.ok) return null;
    return (await response.json()).settings.active.workspace?.root === workspace ? true : null;
  });
  const latest = await call(settingsPath, "GET", undefined, cookie).then((res) => res.json());
  await events.body?.cancel().catch(() => {});
  assert.equal(latest.settings.active.taskLimitMu, 170_000);
  assert.equal(latest.settings.active.dayLimitMu, 380_000);
  assert.equal(latest.settings.pendingRestart, false);
  const disclosure = settingsPath + "/workspace-disclosure";
  const getWorkspace = async () => (await call(disclosure, "GET", undefined, cookie).then((res) => res.json())).files[0];
  const initial = await getWorkspace();
  assert.equal(initial.granted, false);
  const setWorkspace = (record: { relPath: string; confirmation: string }, authorized: boolean) =>
    call(disclosure, "PUT", { relPath: record.relPath, confirmation: record.confirmation, authorized }, cookie);
  writeFileSync(file, "updated synthetic workspace content");
  assert.equal((await setWorkspace(initial, true)).status, 409);
  const updated = await getWorkspace();
  assert.notEqual(updated.contentDigest, initial.contentDigest);
  const convRes = await call("/api/conversations", "POST", {}, cookie);
  assert.equal(convRes.status, 200);
  const { runtimeEpoch, conversationId } = await convRes.json();
  const access = "/api/conversations/" + conversationId + "/workspace-access";
  assert.equal((await call(access, "POST", { runtimeEpoch: "old", paused: true }, cookie)).status, 403);
  assert.equal((await call(access, "POST", { runtimeEpoch, paused: true }, cookie)).status, 200);
  assert.equal((await (await call(access, "POST", { runtimeEpoch }, cookie)).json()).paused, true);
  assert.equal((await (await call(access, "POST", { runtimeEpoch, paused: false }, cookie)).json()).paused, false);
  assert.equal((await getWorkspace()).granted, false);
  const db = new DatabaseSync(path.join(dataDir, "aegis-gov.sqlite"));
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM audit_events WHERE event_type = 'model_slots_hot_swapped'").get()?.n, 1);
    const binding = { runtimeEpoch, conversationId, principalId: "owner" };
    const destination = { ...binding, scopeId: "scope:default", provider: "fake-local",
      modelId: "fake-router-1", baseUrl: fake.baseUrl, slotName: "router" };
    recordConversationSource(db, { ...binding, sourceType: "workspace_read", sourceId: "workspace:fixture.txt",
      versionRef: updated.contentDigest, title: "fixture.txt", contentDigest: updated.contentDigest,
      metadata: { operatorWorkspaceRoot: workspace }, now: Date.now() });
    assert.equal(checkConversationModelDisclosure(db, destination).ok, false);
    assert.equal((await setWorkspace(updated, true)).status, 200);
    assert.equal(checkConversationModelDisclosure(db, destination).ok, true);
    assert.equal((await setWorkspace(await getWorkspace(), false)).status, 200);
    assert.equal(checkConversationModelDisclosure(db, destination).ok, false);
    assert.equal(db.prepare("SELECT limit_mu FROM budget_accounts WHERE kind = 'DAY'").get()?.limit_mu, 380_000);
  } finally { db.close(); }

  for (const tier of ["L1", "L2"]) {
    const response = await call("/api/memory", "POST", { tier, title: "Synthetic " + tier, body: "Synthetic note for " + tier }, cookie);
    const created = await response.json();
    assert.ok(response.ok, JSON.stringify(created));
    const contextPath = "/api/memory/model-context";
    const getNote = async () => (await call(contextPath, "GET", undefined, cookie).then((res) => res.json())).notes
      .find((note: { tier: string }) => note.tier === tier);
    const note = await getNote();
    assert.equal(note.authorized, false);
    const setNote = (authorized: boolean) => call(contextPath + "/" + encodeURIComponent(note.noteId), "PUT",
      { authorized, confirmation: note.confirmation }, cookie);
    assert.equal((await setNote(true)).status, 200);
    assert.equal((await getNote()).authorized, true);
    assert.equal((await setNote(false)).status, 200);
    assert.equal((await getNote()).authorized, false);
  }

  const browser = await launchReliableHeadlessBrowser();
  try {
    const cdp = browser.cdp as unknown as { send(method: string, args?: Record<string, unknown>): Promise<unknown> };
    const evaluate = async (expression: string) => {
      const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }) as
        { result: { value: unknown }; exceptionDetails?: unknown };
      assert.equal(result.exceptionDetails, undefined);
      return result.result.value;
    };
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
    await cdp.send("Page.navigate", { url });
    await until(async () => (await evaluate("!!document.querySelector('[data-login-token]')")) ? true : null);
    await evaluate(`(() => {
      const input = document.querySelector("[data-login-token]");
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(token)});
      input.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector('[data-action="login"]').click();
    })()`);
    await until(async () => (await evaluate("!!document.querySelector('[data-action=open-settings]')")) ? true : null);
    await evaluate("document.querySelector('[data-action=open-settings]').click()");
    await until(async () => (await evaluate("!!document.querySelector('[aria-label=返回设置分类]')")) ? true : null);
    await evaluate("document.querySelector('[aria-label=返回设置分类]').click()");
    await until(async () => (await evaluate("!!document.querySelector('[data-settings-section=workspace]')")) ? true : null);
    await evaluate("document.querySelector('[data-settings-section=workspace]').click()");
    await until(async () => (await evaluate("!!document.querySelector('[data-workspace-disclosure]')")) ? true : null);
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
    assert.equal(await evaluate("document.querySelectorAll('[id^=workspace-section-]').length"), 3);
    assert.equal(await evaluate("((fields) => fields.length > 0 && fields.every(s => s.offsetHeight <= 44 && getComputedStyle(s).whiteSpace === 'nowrap'))(Array.from(document.querySelectorAll('.settings-layout [role=combobox]')).filter(s => s.offsetWidth))"), true);
    await evaluate(`window.confirm = (message) => { window.reviewedDisclosure = message; return true; };
      document.querySelector("[data-workspace-disclosure]").click()`);
    await until(async () => (await getWorkspace()).granted ? true : null);
    assert.match(String(await evaluate("window.reviewedDisclosure")), /fixture\.txt.*fake-router-1/);
    await evaluate("document.querySelector('button[aria-label=关闭设置]').click(); document.querySelector('[data-nav-view=workspace]').click()");
    await until(async () => (await evaluate("document.querySelector('[data-workspace-files]')?.textContent.includes('fixture.txt')")) ? true : null);
    assert.match(String(await evaluate("document.querySelector('[data-workspace-files]').textContent")), /已授权送模/);
    await evaluate("document.querySelector('[data-nav-view=chat]').click()");
    await until(async () => (await evaluate("!!document.querySelector('[data-action=toggle-workspace]')")) ? true : null);
    assert.equal(await evaluate("document.querySelector('[data-action=toggle-workspace]').textContent"), "关闭本会话所有工具");
    await evaluate("document.querySelector('[data-action=toggle-workspace]').click()");
    await until(async () => (await evaluate("document.querySelector('[data-action=toggle-workspace]')?.textContent.includes('恢复')")) ? true : null);
    assert.equal(await evaluate("document.querySelector('[data-action=toggle-workspace]').parentElement.textContent.includes('已暂停所有工具')"), true);
    assert.equal((await (await call(access, "POST", { runtimeEpoch }, cookie)).json()).paused, true);
    await evaluate("history.back()");
    await until(async () => (await evaluate("location.hash === '#workspace' && !!document.querySelector('[data-workspace-files]')")) ? true : null);
    await evaluate("history.forward()");
    await until(async () => (await evaluate("location.hash === '#chat' && document.querySelector('[data-action=toggle-workspace]')?.textContent.includes('恢复')")) ? true : null);
    await evaluate("document.querySelector('[data-action=toggle-workspace]').click()");
    await until(async () => (await evaluate("document.querySelector('[data-action=toggle-workspace]')?.textContent.includes('关闭')")) ? true : null);
    await evaluate("document.querySelector('[data-nav-view=memory]').click()");
    await until(async () => (await evaluate("document.querySelectorAll('[data-memory-disclosure]').length")) === 2 ? true : null);
  } finally { await browser.close(); }
  const activeDb = new DatabaseSync(path.join(dataDir, "aegis-gov.sqlite"));
  try {
    const marker = "updated synthetic workspace content";
    const tool = '"name":"workspace_read_file"';
    await fake.queue({ watchMarkers: [marker, tool, "memory_save", "run_worker", "workspace_write_managed"], scripts: [
      { kind: "text", modelId: "fake-router-1", text: "Paused." },
      { kind: "tool_call", modelId: "fake-router-1", toolCall: { id: "read", name: "workspace_read_file", arguments: { path: "fixture.txt" } } },
      { kind: "text", modelId: "fake-router-1", text: "Done." },
    ] });
    for (const paused of [true, false]) {
      const { conversationId: id } = await (await call("/api/conversations", "POST", {}, cookie)).json();
      const route = "/api/conversations/" + id;
      if (paused) assert.ok((await call(route + "/workspace-access", "POST", { runtimeEpoch, paused }, cookie)).ok);
      if (!paused) {
        const access = await call(route + "/workspace-access","POST",{runtimeEpoch,analysis:true},cookie);
        assert.equal((await access.json()).analysis,true);
      }
      const response = await call(route + "/chat", "POST", { runtimeEpoch, chatKey: crypto.randomUUID(), content: "Read fixture.txt" }, cookie);
      assert.ok(response.ok, "chat " + response.status);
      await until(async () => activeDb.prepare("SELECT 1 FROM conversation_runs WHERE conversation_id=? AND status='DONE'").get(id) ?? null);
      const stats = await fake.stats();
      const last = stats.records.at(-1)!;
      assert.equal(Boolean(last.markerHits?.[tool]), !paused, "tool availability");
      assert.equal(Boolean(last.markerHits?.[marker]), !paused, "authorized bytes");
      for (const name of ["memory_save","run_worker","workspace_write_managed"]) assert.ok(!last.markerHits?.[name]);
      assert.equal((await call(route + "/workspace-access","POST",{runtimeEpoch,analysis:true},cookie)).status,409);
      if (!paused) {
        await fake.queue({ watchMarkers: [marker, tool, "workspace_write_managed", "tool_search"],
          scripts: [{ kind: "text", modelId: "fake-router-1", text: "Paused after reading." }] });
        assert.ok((await call(route + "/workspace-access", "POST", { runtimeEpoch, paused: true }, cookie)).ok);
        assert.ok((await call(route + "/chat", "POST", { runtimeEpoch, chatKey: crypto.randomUUID(),
          content: "Repeat the previous operation." }, cookie)).ok);
        await until(async () => activeDb.prepare("SELECT 1 FROM conversation_runs WHERE conversation_id=? AND status='DONE' GROUP BY conversation_id HAVING count(*)=2").get(id) ?? null);
        const after = (await fake.stats()).records.at(-1)!;
        for (const key of [marker, tool, "workspace_write_managed", "tool_search"]) {
          assert.equal(Boolean(after.markerHits?.[key]), false, key);
        }
      }
    }
  } finally { activeDb.close(); }

  if (process.platform === "win32") {
    const powershell = windowsPowerShellExe();
    const launcher = path.resolve("scripts/start-local.ps1");
    for (const shell of [powershell, "pwsh.exe"]) {
      const parse = spawnSync(shell, ["-NoProfile", "-Command",
        '$e=$null; $t=$null; [void][Management.Automation.Language.Parser]::ParseFile($env:AEGIS_LAUNCHER,[ref]$t,[ref]$e); if ($e.Count) { exit 1 }'],
      { env: { ...env, AEGIS_LAUNCHER: launcher }, encoding: "utf8" });
      assert.equal(parse.status, 0, parse.error?.message ?? parse.stderr);
    }
    const listener = createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = (listener.address() as { port: number }).port;
    try {
      const conflict = spawnSync(powershell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", launcher,
        "-NodeExe", process.execPath, "-DataDir", dataDir, "-Port", String(port)], { env, encoding: "utf8" });
      assert.equal(conflict.status, 1);
      assert.match(conflict.stderr, new RegExp("PID " + process.pid));
      const cliConflict = spawnSync(process.execPath, [...nodeArgs, "--port", String(port)], { env, encoding: "utf8" });
      assert.equal(cliConflict.status, 1);
      assert.match(cliConflict.stderr, new RegExp("PID " + process.pid));
    } finally { await new Promise<void>((resolve) => listener.close(() => resolve())); }

    const launcherFixture = path.join(root, "launcher-fixture");
    mkdirSync(path.join(launcherFixture, "scripts"), { recursive: true });
    mkdirSync(path.join(launcherFixture, "src"));
    const copiedLauncher = path.join(launcherFixture, "scripts", "start-local.ps1");
    copyFileSync(launcher, copiedLauncher);
    copyFileSync(path.resolve("scripts/resolve-node.ps1"), path.join(launcherFixture, "scripts", "resolve-node.ps1"));
    writeFileSync(path.join(launcherFixture, "src", "index.ts"), `
      import { createHash } from "node:crypto";
      import { mkdirSync } from "node:fs";
      if (process.argv.includes("--initialize-only")) {
        if (process.argv[2] !== "--data-dir" || process.argv[3] !== process.env.TEST_LAUNCHER_DIR) process.exit(2);
        mkdirSync(process.argv[3], { recursive: true });
        process.exit(0);
      }
      const token = process.env.AEGISPI_CONSOLE_TOKEN ?? "";
      if (!/^[a-f\\d]{64}$/.test(token)) process.exit(1);
      console.log(createHash("sha256").update(token).digest("hex"));
    `);
    const launcherData = path.join(root, "launcher-data");
    const runLauncher = (shell: string, ...flags: string[]) => {
      const run = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", copiedLauncher,
        "-NodeExe", process.execPath, "-DataDir", launcherData, "-Port", String(port), ...flags], { env: { ...env, TEST_LAUNCHER_DIR: launcherData }, encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
      return /^([a-f\d]{64})\r?$/m.exec(run.stdout)?.[1];
    };
    const tokenDigest = runLauncher(powershell);
    assert.ok(tokenDigest);
    assert.equal(runLauncher("pwsh.exe"), tokenDigest);
    const rotatedDigest = runLauncher(powershell, "-RotateConsoleToken");
    assert.ok(rotatedDigest);
    assert.notEqual(rotatedDigest, tokenDigest);
    assert.equal(runLauncher("pwsh.exe"), rotatedDigest);
  }
  assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), updated.contentDigest);
  console.log(JSON.stringify({ status: "PASS", workspaceDisclosure: true, memoryTiers: ["L1", "L2"], budgetApplied: true,
    workspaceRebound: true, browserViewport: "390x844", modelRequests: (await fake.stats()).totalPhysicalRequests }));
} finally {
  child.kill();
  await closed;
  await fake.stop();
  rmSync(root, { recursive: true, force: true });
}
