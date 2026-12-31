import { chooseField } from "../support/select-field.ts";
import { killProcessForce, windowsPowerShellExe } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { runWindowsPowerShell } from "../../src/governance/operator-credentials.ts";
import { launchReliableHeadlessBrowser, parseTestArgs } from "../support/cli-helpers.ts";
import { clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r08c-operations-"));
const dataDir = path.join(root, "data with spaces");
const evidenceDir = parseTestArgs(process.argv.slice(2)).evidenceDir;
mkdirSync(dataDir);
execFileSync(process.execPath, ["src/index.ts", "--data-dir", dataDir, "--initialize-only"], {
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AEGISPI_/i.test(key))),
});
const invalidRoot = path.join(root, "removed-fixture-directory");
writeFileSync(path.join(dataDir, "operator-settings.json"), JSON.stringify({
  workspace: { root: invalidRoot, readPaths: ["fixture.txt"], writePaths: [] },
}));
const reserve = createServer();
await new Promise<void>((resolve) => reserve.listen(0, "127.0.0.1", resolve));
const port = (reserve.address() as AddressInfo).port;
const origin = `http://127.0.0.1:${port}`;
const powershell = windowsPowerShellExe();
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^AEGISPI_/i.test(name))),
  AEGISPI_ALLOW_SYNTHETIC_FAKE_MODEL: "1", AEGISPI_MODEL_BASE_URL: "http://127.0.0.1:9",
};
const commands: Record<string, number | null> = {};
const run = (key: string, exe: string, args: string[], expected = 0) => {
  const result = spawnSync(exe, args, { env, encoding: "utf8", timeout: 60_000, windowsHide: true });
  commands[key] = result.status;
  assert.equal(result.status, expected, result.stdout + result.stderr + (result.error?.message ?? ""));
  return result;
};
const manage = (key: string, action: string, expected = 0) => run(key, powershell, [
  "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.resolve("scripts/manage-local.ps1"),
  "-Action", action, "-NodeExe", process.execPath, "-DataDir", dataDir, "-Port", String(port), "-TimeoutSec", "30",
], expected);
const shortcut=["scripts/create-desktop.ts",dataDir,root,String(port)];
run("shortcut",process.execPath,shortcut);
assert(existsSync(path.join(root,"AegisPi.lnk")));
run("no-overwrite",process.execPath,shortcut,1);
run("no-initialize",process.execPath,[shortcut[0]!,invalidRoot,root],1);
assert(!existsSync(invalidRoot));
const pidRecord = () => JSON.parse(readFileSync(path.join(dataDir, "managed-host.json"), "utf8")) as { Pid: number; Id: string };
const wals = () => ["aegis-gov", "pi-durable"].map((file) =>
  statSync(path.join(dataDir, file + ".sqlite-wal"), { throwIfNoEntry: false })?.size ?? 0);
async function until(check: () => boolean | Promise<boolean>) {
  const end = performance.now() + 10_000;
  while (!await check()) {
    assert.ok(performance.now() < end, "Fixture condition did not settle.");
    await delay(80);
  }
}
const alive = (pid: number) => {
  try { return process.kill(pid, 0); } catch { return false; }
};
let pid: number | undefined;
let edge: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
try {
  const absent = path.join(root, "absent");
  const options = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
    path.resolve("scripts/manage-local.ps1"), "-DataDir", absent];
  assert.match(run("absent", powershell, [...options, "-Action", "status"]).stdout, /Stopped/);
  assert.match(run("wrongNode", powershell, [...options, "-Action", "start", "-NodeExe",
    path.join(root, "missing-node.exe")], 1).stderr, /Node executable not found/);
  assert.ok(!existsSync(absent));
  assert.match(manage("portConflict", "start", 1).stderr, new RegExp(`PID ${process.pid}`));
  await new Promise<void>((resolve) => reserve.close(() => resolve()));
  assert.match(manage("managedStart", "start").stdout, /READY/);
  const startup = pidRecord();
  pid = startup.Pid;
  const managedStatus = manage("managedStatus", "status").stdout;
  assert.match(managedStatus, new RegExp(String(pid)));
  assert.match(managedStatus, /Running.*READY/u);
  // Substitute only the shell URL handler. The actual managed host and HTTP listener stay live.
  const openArgs = (target: number, handler = 'Write-Output "NAV $url"') => [
    "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
    `$ErrorActionPreference="Stop"; function Start-Process($url) { ${handler} }; & ./scripts/manage-local.ps1 -Action open -DataDir '${dataDir.replaceAll("'", "''")}' -Port ${target}`,
  ];
  const rejectOpen = (key: string, target: number) =>
    assert(!run(key, powershell, openArgs(target), 1).stdout.includes("NAV "));
  const nav = path.join(root, "nav");
  const release = path.join(root, "release");
  const first = spawn(powershell, openArgs(port, `
    [IO.File]::AppendAllText($env:TEST_NAV, $url)
    while (!(Test-Path -LiteralPath $env:TEST_RELEASE)) { Start-Sleep -Milliseconds 50 }
  `), { env: { ...env, TEST_NAV: nav, TEST_RELEASE: release }, windowsHide: true, timeout: 60_000 });
  const closed = once(first, "close");
  const waitingSince=performance.now();
  let notReady=false;
  first.stdout.resume();
  first.stderr.on("data",(chunk:Buffer)=>{if (chunk.includes("Console not ready")) notReady=true});
  try {
    await until(() => {
      if (existsSync(nav)) return true;
      assert(first.exitCode===null && first.signalCode===null,
        `Hot open exited before navigation: code=${first.exitCode} signal=${first.signalCode} notReady=${notReady}`);
      return false;
    });
    rejectOpen("concurrentOpen", port);
  } finally {
    console.log("Hot open probe", {navigation:existsSync(nav),elapsedMs:Math.round(performance.now()-waitingSince),
      code:first.exitCode,signal:first.signalCode,notReady});
    writeFileSync(release, "");
    [commands.hotOpen] = await closed;
  }
  assert.equal(commands.hotOpen, 0);
  assert.equal(readFileSync(nav, "utf8"), origin + "/");
  rejectOpen("wrongPort", port === 65535 ? 65534 : port + 1);
  const record = path.join(dataDir, "managed-host.json");
  const original = readFileSync(record);
  try {
    writeFileSync(record, JSON.stringify({...startup, Id: (startup.Id[0] === "0" ? "1" : "0") + startup.Id.slice(1)}));
    rejectOpen("wrongInstance", port);
  } finally { writeFileSync(record, original); }
  assert.equal(pidRecord().Pid, pid);
  const rejected = connect(`\\\\.\\pipe\\aegispi-manage-${startup.Id}`);
  await once(rejected, "connect");
  rejected.on("error", () => {});
  const disconnected = new Promise<void>((resolve) => rejected.once("close", () => resolve()));
  rejected.write("0".repeat(64) + "\n");
  await disconnected;
  assert.ok(alive(pid));
  const protectedFile = path.join(dataDir, "console-token.dpapi");
  const encrypted = readFileSync(protectedFile);
  if (process.env.AEGIS_CI_WINDOWS_ACCOUNT === "1") {
    assert.equal(process.env.GITHUB_ACTIONS, "true");
    assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
    const peer = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File",
      path.resolve("tests/runtime/windows-account.ps1"), "-Port", String(port)],
      { input: encrypted, env, timeout: 90_000, windowsHide: true });
    commands.otherAccount = peer.status;
    const diagnostic = peer.stderr.toString();
    const stage = diagnostic.match(/account-check (?:input|modules|create|standard|launch|pipe|cleanup) -?\d+\b/)?.[0]
      ?? (/PSSecurityException|UnauthorizedAccess|running scripts is disabled/i.test(diagnostic)
        ? "script policy" : "interpreter or child");
    assert.equal(peer.status, 0, `Windows other-account test failed: ${peer.status ?? peer.error?.name} ${stage}`);
    assert(peer.stdout.toString().trim() === "peer-verified", "Missing account check acknowledgement");
    const state = new DatabaseSync(path.join(dataDir, "aegis-gov.sqlite"), { readOnly: true });
    try {
      for (const table of ["sessions", "chat_commands", "budget_reservations"])
        assert.equal(state.prepare("SELECT count(*) n FROM " + table).get()?.n, 0);
    } finally { state.close(); }
    assert.deepEqual(readFileSync(protectedFile), encrypted);
    assert.equal(pidRecord().Pid, pid);
    console.log("PASS Windows second account, DPAPI denied, HTTP 401, zero sessions, submissions and reservations");
  }
  const plain = runWindowsPowerShell(`
    Add-Type -AssemblyName System.Security
    $bytes = New-Object IO.MemoryStream
    [Console]::OpenStandardInput().CopyTo($bytes)
    $plain = [Security.Cryptography.ProtectedData]::Unprotect($bytes.ToArray(), $null, 'CurrentUser')
    [Console]::OpenStandardOutput().Write($plain, 0, $plain.Length)
  `, encrypted);
  const token = plain.toString("hex");
  plain.fill(0);
  const login = await fetch(origin + "/api/auth/login", {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ token }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const api = origin + "/api/operator-settings";
  const headers = { cookie, origin, "content-type": "application/json", connection: "close" };
  const response = await fetch(api, { headers });
  const publicSettings = await response.json();
  assert.equal(publicSettings.workspaceWarning, "invalid_workspace_root");
  assert.equal(publicSettings.settings.active.workspace, undefined);
  const strict = await fetch(api, { method: "PATCH", headers, body: JSON.stringify({
    workspace: { root: invalidRoot, readPaths: [], writePaths: [] },
  }) });
  assert.equal(strict.status, 400);
  assert.equal((await fetch(api + "/web-search", { method: "PUT", headers: { origin }, body: "{}" })).status, 401);
  const searchKey = "SYNTHETIC_R08C_OPERATION_SEARCH_KEY";
  const configured = await fetch(api + "/web-search", { method: "PUT", headers, body: JSON.stringify({
    provider: "brave", authorize: true, secret: searchKey,
  }) });
  assert.equal(configured.status, 200);
  const profile = await configured.text();
  assert.ok(!profile.includes(searchKey));
  assert.deepEqual(JSON.parse(profile).webSearch, { provider: "brave", credentialConfigured: true });
  const database = new DatabaseSync(path.join(dataDir, "aegis-gov.sqlite"), { readOnly: true });
  try {
    const [audit] = database.prepare("SELECT details_json FROM audit_events WHERE event_type = 'operator_workspace_invalid_on_startup'").all();
    assert.deepEqual(JSON.parse(String(audit?.details_json)), { reason: "invalid_workspace_root", hint: "rebind_workspace_in_settings" });
    assert.equal(database.prepare("SELECT count(*) AS n FROM source_read_grants WHERE source_type LIKE 'workspace%' AND revoked_at IS NULL").get()?.n, 0);
  } finally { database.close(); }
  edge = await launchReliableHeadlessBrowser();
  await watchConsole(edge.cdp);
  await edge.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const split = cookie.indexOf("=");
  await edge.cdp.send("Network.setCookie", { url: origin, name: cookie.slice(0, split), value: cookie.slice(split + 1), httpOnly: true });
  await edge.cdp.send("Page.navigate", { url: origin });
  await until(() => edge!.cdp.evalJs("!!document.querySelector('.workspace-warning')"));
  const screenshots = await reviewConsoleThemes(edge.cdp, evidenceDir && path.join(evidenceDir, "r08c"), "workspace-warning");
  await clickConsole(edge.cdp, ".workspace-warning button");
  await until(() => edge!.cdp.evalJs("!!document.querySelector('[data-settings-dialog]')"));
  await clickConsole(edge.cdp, '[data-settings-section="connectors"]');
  await until(() => edge!.cdp.evalJs("Boolean(document.querySelector('[data-web-search-settings] input[type=password]'))"));
  const searchScreens = await reviewConsoleThemes(edge.cdp, evidenceDir && path.join(evidenceDir, "r08c"),
    "web-search-settings", "[data-web-search-settings]");
  await chooseField(edge.cdp, '[data-web-search-settings] [role=combobox]', "");
  await clickConsole(edge.cdp, '[data-web-search-settings] button[type="submit"]');
  await until(() => edge!.cdp.evalJs("document.querySelector('[data-web-search-settings] [role=status]')?.textContent.includes('已保存')"));
  assert.deepEqual((await (await fetch(api, { headers })).json()).webSearch, { provider: null, credentialConfigured: false });
  await edge.close();
  edge = undefined;

  const stopped = manage("gracefulStop", "stop").stdout;
  assert.match(stopped, /Checkpointed/);
  assert.match(stopped, /True/);
  assert.ok(!alive(pid));
  assert.deepEqual(wals(), [0, 0]);
  pid = undefined;
  assert.match(manage("stoppedStatus", "status").stdout, /Stopped/);

  manage("secondStart", "start");
  pid = pidRecord().Pid;
  assert.deepEqual(readFileSync(protectedFile), encrypted);
  assert.equal((await fetch(origin + "/api/conversations", { method: "POST", headers, body: "{}" })).status, 200);
  const killed = killProcessForce(pid);
  commands.crashFixture = killed.status;
  assert.equal(killed.status, 0, killed.stderr);
  await until(() => !alive(pid!));
  pid = undefined;
  const pending = wals();
  assert.ok(pending.every((size) => size > 0), JSON.stringify(pending));
  assert.match(manage("staleStatus", "status").stdout, /Stopped/);
  assert(!existsSync(record));
  const backup = path.join(root, "new", "parent", "snapshot");
  const args = [path.resolve("src/index.ts"), "--data-dir", dataDir, "--paired-backup", backup];
  const backupResult = run("checkpointBackup", process.execPath, args);
  assert.deepEqual(wals(), [0, 0]);
  const manifestPath = path.join(backup, "paired-backup-manifest.json");
  const manifest = readFileSync(manifestPath, "utf8");
  assert.equal(JSON.parse(backupResult.stdout.trim()).trace_sha256, JSON.parse(manifest).trace_sha256);
  run("verifyBackup", process.execPath, [path.resolve("src/index.ts"), "--verify-paired-backup", backup]);
  assert.match(run("rejectOverwrite", process.execPath, args, 1).stderr, /EEXIST/);
  assert.equal(readFileSync(manifestPath, "utf8"), manifest);
  const siblings = path.join(root, "siblings");
  for (let i = 0; i < 8; i++) {
    const old = path.join(siblings, "snap-20000101-00000" + i);
    mkdirSync(old, { recursive: true });
    writeFileSync(path.join(old, "unrelated"), "keep");
  }
  run("managedBackup", powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
    "-File", path.resolve("scripts/manage-local.ps1"), "-Action", "backup", "-NodeExe", process.execPath,
    "-DataDir", dataDir, "-BackupDir", siblings]);
  for (let i = 0; i < 8; i++) {
    assert.equal(readFileSync(path.join(siblings, "snap-20000101-00000" + i, "unrelated"), "utf8"), "keep");
  }
  console.log(JSON.stringify({ status: "PASS", commands, strictPatch: strict.status, startupAuditEvents: 1, badPipeProofRejected: true,
    gracefulStopWals: [0, 0], forcedShutdownWals: pending, backupWals: wals(), screenshots: [...screenshots, ...searchScreens], modelRequests: 0 }));
} finally {
  if (edge) await edge.close();
  if (reserve.listening) await new Promise<void>((resolve) => reserve.close(() => resolve()));
  if (pid === undefined && existsSync(path.join(dataDir, "managed-host.json"))) pid = pidRecord().Pid;
  if (pid && alive(pid)) {
    process.kill(pid, "SIGKILL");
    await until(() => !alive(pid!));
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
