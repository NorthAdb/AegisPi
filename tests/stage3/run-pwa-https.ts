import { killProcessForce } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer, request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { LOCKED_NODE_EXE, startFakeModelServer, startFakeSmtpServer } from "../fakes/client.ts";
import { generateSelfSignedTlsCert } from "../fakes/tls-cert.ts";
import { findFreeLoopbackPort, findLocalBrowserExe, MinimalCdpClient, parseWeek2CliArgs, rmDirWithRetry } from "../week2/cli-helpers.ts";
import { reviewConsoleThemes, watchConsole } from "./elanor-browser-evidence.ts";

const evidenceDir = parseWeek2CliArgs(process.argv.slice(2)).evidenceDir;
const root = mkdtempSync(path.join(tmpdir(), "aegis-r05-"));
const dataDir = path.join(root, "data");
const token = "SYNTHETIC_R05_PASSWORD";
const rotatedToken = "SYNTHETIC_R05_ROTATED";
const todoTitle = "Synthetic private PWA to-do";
const privatePath = "/assets/fixture-private.js";
const tls = generateSelfSignedTlsCert({ commonName: "AegisPi R-05 loopback fixture", dnsNames: ["localhost"], ipv4Addresses: ["127.0.0.1"] });
const certificate = new X509Certificate(tls.certPem);
assert.equal(certificate.checkIP("127.0.0.1"), "127.0.0.1");
const spkiPin = createHash("sha256").update(certificate.publicKey.export({ type: "spki", format: "der" })).digest("base64");
let origin = "";
let backend = 0;
let offline = false;
let host: ReturnType<typeof spawn> | undefined;
let model: Awaited<ReturnType<typeof startFakeModelServer>> | undefined;
let smtp: Awaited<ReturnType<typeof startFakeSmtpServer>> | undefined;
let browser: Awaited<ReturnType<typeof launchPinnedBrowser>> | undefined;
let hostCommand: string[] = [];
const requests: Array<{ method: string; url: string; hasCookie: boolean }> = [];
const proxy = createServer({ key: tls.keyPem, cert: tls.certPem }, (req, res) => {
  const url = req.url ?? "/";
  requests.push({ method: req.method ?? "", url, hasCookie: Boolean(req.headers.cookie) });
  if (offline) {
    res.writeHead(503).end("Loopback fixture disconnected");
    return;
  }
  if (url === privatePath) {
    res.writeHead(200, {
      "content-type": "application/javascript",
      "cache-control": "private, no-store",
      "set-cookie": "synthetic_proxy_cookie=1; Secure; Path=/",
    }).end("/* Synthetic private proxy response */");
    return;
  }
  const upstream = httpRequest({ hostname: "127.0.0.1", port: backend, path: url, method: req.method, headers: req.headers },
    (response) => {
      res.writeHead(response.statusCode!, response.headers);
      response.pipe(res);
    });
  upstream.on("error", () => {
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end();
  });
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
});

async function launchPinnedBrowser() {
  const debugPort = await findFreeLoopbackPort();
  const profile = path.join(root, "edge");
  mkdirSync(profile);
  const child = spawn(findLocalBrowserExe(), [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--disable-component-update", "--disable-extensions", "--disable-sync",
    "--disable-features=msEdgeStartupBoost", "--no-proxy-server",
    "--remote-allow-origins=*", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + debugPort,
    "--user-data-dir=" + profile,
    "--enable-logging=stderr", "--v=0",
    "--ignore-certificate-errors-spki-list=" + spkiPin,
    "about:blank",
  ], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  child.stdout.resume();
  let stderr = "";
  child.stderr.on("data", (part: Buffer) => { stderr = (stderr + part.toString()).slice(-4_000); });
  let cdp: MinimalCdpClient | undefined;
  const close = async () => {
    if (cdp) {
      await Promise.race([cdp.send("Browser.close").catch(() => {}), delay(1500)]);
      cdp.close();
    }
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      const exited = once(child, "exit");
      if (!await Promise.race([exited.then(() => true), delay(1500, false)])) {
        killProcessForce(child.pid, { tree: true });
        await Promise.race([exited, delay(2000)]);
      }
    }
  };
  try {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const endpoint = await fetch("http://127.0.0.1:" + debugPort + "/json/list", {
        signal: AbortSignal.timeout(500),
      }).catch(() => null);
      const targets = await endpoint?.json() as Array<{ type: string; webSocketDebuggerUrl?: string }> | undefined;
      const ws = targets?.find((target) => target.type === "page")?.webSocketDebuggerUrl;
      if (ws) {
        cdp = await MinimalCdpClient.connect(ws);
        await cdp.send("Page.enable");
        await cdp.send("Runtime.enable");
        return { cdp, close };
      }
      await delay(100);
    }
    throw new Error("Pinned Edge could not open its DevTools endpoint. Exit code " + child.exitCode + ": " + stderr);
  } catch (error) {
    await close();
    throw error;
  }
}

async function startHost(password: string): Promise<void> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("AEGISPI_")));
  const args = [
    path.resolve("src/index.ts"), "--stage", "3", "--port", "0", "--data-dir", dataDir,
    "--mobile-https-origin", origin, "--allow-synthetic-fake-model", "true", "--model-base-url", model!.baseUrl,
    "--smtp-host", smtp!.host, "--smtp-port", String(smtp!.smtpPort),
  ];
  hostCommand = [LOCKED_NODE_EXE, ...args];
  const child = host = spawn(LOCKED_NODE_EXE, args, {
    env: { ...env, AEGISPI_CONSOLE_TOKEN: password }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-2_000); });
  const lines = createInterface({ input: child.stdout });
  backend = await new Promise<number>((resolve, reject) => {
    const fail = (message: string) => {
      clearTimeout(timer);
      reject(new Error(message + "\n" + stderr));
    };
    const timer = setTimeout(() => fail("PWA host ready timeout"), 30_000);
    child.once("error", (error) => fail(error.message));
    child.once("exit", (code) => fail("PWA host exited: " + code));
    lines.on("line", (line) => {
      if (!line.startsWith("{")) return;
      const info = JSON.parse(line);
      if (info.ready) {
        clearTimeout(timer);
        resolve(info.port);
      }
    });
  });
}

async function stopHost(): Promise<void> {
  if (host && host.exitCode === null && host.signalCode === null) {
    const exited = once(host, "exit");
    host.kill();
    await exited;
  }
  host = undefined;
}

function request(route: string, options: { method?: string; headers?: Record<string, string>; body?: object } = {}) {
  return new Promise<{ status: number; headers: import("node:http").IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = httpsRequest(new URL(route, origin), {
      ca: tls.certPem, method: options.method ?? "GET",
      headers: { "content-type": "application/json", ...options.headers },
    }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (chunk: Buffer) => parts.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
      res.on("error", reject);
    });
    req.setTimeout(10_000, () => req.destroy(new Error("Local HTTPS request timed out")));
    req.on("error", reject);
    req.end(options.body ? JSON.stringify(options.body) : undefined);
  });
}

try {
  assert.ok(process.platform === "win32" || process.platform === "linux");
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  origin = "https://127.0.0.1:" + (proxy.address() as AddressInfo).port;
  model = await startFakeModelServer(path.join(root, "model"));
  smtp = await startFakeSmtpServer(path.join(root, "smtp"));
  await startHost(token);

  const manifestResponse = await request("/manifest.json");
  assert.equal(manifestResponse.status, 200);
  assert.match(manifestResponse.headers["content-type"]!, /^application\/manifest\+json/);
  const manifest = JSON.parse(manifestResponse.body.toString());
  assert.deepEqual([manifest.start_url, manifest.scope, manifest.display], ["/", "/", "standalone"]);
  assert.equal(manifest.icons.length, 2);
  for (const icon of manifest.icons) {
    assert.match(icon.src, /^\/icons\/[a-z0-9-]+\.png$/);
    const response = await request(icon.src);
    assert.equal(response.headers["content-type"], "image/png");
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    assert.equal(response.headers["set-cookie"], undefined);
    const [width, height] = icon.sizes.split("x").map(Number);
    assert.deepEqual([response.body.readUInt32BE(16), response.body.readUInt32BE(20)], [width, height]);
  }
  const sw = await request("/sw.js");
  assert.equal(sw.status, 200);
  assert.match(sw.headers["content-type"]!, /^application\/javascript/);
  assert.equal(sw.headers["cache-control"], "no-cache");
  assert.equal(sw.headers["set-cookie"], undefined);
  const themeScript = await request("/theme-init.js");
  assert.equal(themeScript.status, 200);
  assert.equal(themeScript.headers["x-aegispi-static"], "1");
  assert.match(String(themeScript.headers["cache-control"]), /^public(?:,|$)/);
  const shell = await request("/");
  assert.equal(shell.headers["cache-control"], "no-store");
  assert.match(String(shell.headers["content-security-policy"]), /(?:^|; )manifest-src 'self'(?:;|$)/);
  assert.match(String(shell.headers["content-security-policy"]), /(?:^|; )worker-src 'self'(?:;|$)/);
  assert.match(String(shell.headers["content-security-policy"]), /(?:^|; )script-src 'self'(?:;|$)/);
  assert.match(shell.body.toString(), /<script src="\/theme-init\.js"><\/script>/);
  assert.doesNotMatch(shell.body.toString(), /<script\b[^>]*>\s*[^<\s]/);
  for (const href of shell.body.toString().matchAll(/(?:src|href)="([^"]+)"/g)) {
    assert.ok(href[1]?.startsWith("/") && !href[1].startsWith("//"));
  }
  assert.equal((await request("/icons/%2e%2e%2fsw.js")).status, 404);
  assert.equal((await request("/icons/aegispi-192.png%3a%3a%24DATA")).status, 404);
  assert.equal((await request("/assets/a%5c..%5cmanifest.json")).status, 404);
  assert.equal((await request("/manifest.json", { headers: { host: "localhost" } })).status, 403);
  const logIn = (password: string, requestOrigin = origin) =>
    request("/api/auth/login", { method: "POST", headers: { origin: requestOrigin }, body: { token: password } });
  assert.equal((await logIn(token, "https://localhost")).status, 403);
  const login = await logIn(token);
  assert.equal(login.status, 200);
  assert.equal(login.headers["cache-control"], "no-store");
  assert.match(login.headers["set-cookie"]![0]!,
    /^__Host-aegispi_session=[^;]+; Secure; HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+$/);

  browser = await launchPinnedBrowser();
  const { cdp } = browser;
  const browserVersion = await cdp.send<{ product: string }>("Browser.getVersion");
  await watchConsole(cdp);
  await cdp.send("Network.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source:
    "window.cspViolations = []; addEventListener('securitypolicyviolation', e => cspViolations.push(e.effectiveDirective));" });
  const navigate = (route: string) => cdp.send("Page.navigate", { url: origin + route });
  await navigate("/offline.html");
  await cdp.waitFor("document.body?.innerText.includes('本机 AegisPi 服务离线')");
  assert.equal(await cdp.evalJs("isSecureContext && location.protocol === 'https:'"), true);
  await cdp.evalJs("Promise.all([caches.open('aegispi-static-v1'), caches.open('aegispi-static-v2'), caches.open('aegispi-static-fixture-old'), caches.open('fixture-unrelated')]).then(() => true)");
  await navigate("/");
  await cdp.waitFor("!!document.querySelector('[data-login-token]') && !!navigator.serviceWorker.controller", 20_000);
  const setTheme = (theme: string) => cdp.evalJs(`(() => {
    const select = document.querySelector('select[aria-label="颜色主题"]');
    select.value = ${JSON.stringify(theme)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return document.documentElement.dataset.theme;
  })()`);
  assert.equal(await setTheme("dark"), "dark");
  await navigate("/");
  await cdp.waitFor("!!document.querySelector('[data-login-token]')");
  assert.equal(await cdp.evalJs("document.documentElement.dataset.colorScheme"), "dark");
  assert.equal(await cdp.evalJs("document.querySelector('meta[name=theme-color]').content"), "#0f1218");
  assert.equal(await setTheme("light"), "light");
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  assert.equal(await setTheme("system"), "dark");
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await cdp.waitFor("document.documentElement.dataset.theme === 'light'");
  const loginReview = await reviewConsoleThemes(cdp, evidenceDir, "login");
  assert.deepEqual((await cdp.evalJs<string[]>("caches.keys()")).sort(), ["aegispi-static-v3", "fixture-unrelated"]);
  const appManifest = await cdp.send<{ url: string; errors: unknown[] }>("Page.getAppManifest");
  assert.equal(appManifest.url, origin + "/manifest.json");
  assert.deepEqual(appManifest.errors, []);
  const installability = await cdp.send<{ installabilityErrors: unknown[] }>("Page.getInstallabilityErrors");
  assert.deepEqual(installability.installabilityErrors, []);
  const loginBrowser = async (password: string) => {
    await cdp.waitFor("!!document.querySelector('[data-login-token]')");
    await cdp.evalJs("(() => { const input = document.querySelector('[data-login-token]'); " +
      "Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, " + JSON.stringify(password) + "); " +
      "input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()");
    await cdp.evalJs("document.querySelector('[data-action=login]').click()");
    await cdp.waitFor("!!document.querySelector('[data-nav-view=chat]')");
  };
  await loginBrowser(token);
  const openPalette = async () => {
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
    await cdp.waitFor("document.querySelector('[data-command-panel]')?.contains(document.activeElement)");
  };
  await openPalette();
  const paletteReview = await reviewConsoleThemes(cdp, evidenceDir, "commands");
  await cdp.send("Input.insertText", { text: "工作台" });
  await cdp.waitFor("document.querySelectorAll('[data-command]').length === 1 && !!document.querySelector('[data-command=view-workspace]')");
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await cdp.waitFor("!!document.querySelector('[data-view-panel=workspace]') && !document.querySelector('[data-command-panel]')");
  await openPalette();
  await cdp.waitFor("!!document.querySelector('[data-command^=model-]')");
  const selectedModel = await cdp.evalJs<string>(`(() => {
    const choice = document.querySelector('[data-command^=model-]');
    const id = choice.dataset.command.slice('model-'.length);
    choice.click();
    return id;
  })()`);
  await cdp.waitFor(`fetch('/api/operator-settings').then(r => r.json()).then(r =>
    r.settings?.active?.routerModelId === ${JSON.stringify(selectedModel)})`);
  await cdp.waitFor("!document.querySelector('[data-command-panel]')");
  await openPalette();
  const settingsPoint = await cdp.evalJs<{ x: number; y: number }>(`(() => {
    const result = document.querySelector('[data-command=settings]');
    const box = result.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (!result.contains(document.elementFromPoint(x, y))) throw new Error('设置命令被遮挡');
    return { x, y };
  })()`);
  await cdp.send("Input.dispatchMouseEvent", { ...settingsPoint, type: "mousePressed", button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { ...settingsPoint, type: "mouseReleased", button: "left", clickCount: 1 });
  await cdp.waitFor("!!document.querySelector('[data-settings-dialog]')");
  const settingsReview = await reviewConsoleThemes(cdp, evidenceDir, "settings");
  await cdp.evalJs("document.querySelector('[aria-label=关闭设置]').click()");
  await cdp.waitFor("!document.querySelector('[data-settings-dialog]')");
  await openPalette();
  await cdp.evalJs("document.querySelector('[data-command=audit]').click()");
  await cdp.waitFor("!!document.querySelector('[data-audit-log-drawer]')");
  const auditReview = await reviewConsoleThemes(cdp, evidenceDir, "audit");
  await cdp.evalJs("document.querySelector('[data-action=close-audit-log]').click()");
  await cdp.waitFor("!document.querySelector('[data-audit-log-drawer]')");
  const cookies = await cdp.send<{ cookies: Array<{ name: string; secure: boolean; httpOnly: boolean; sameSite: string; path: string }> }>(
    "Network.getCookies", { urls: [origin] });
  const session = cookies.cookies.find((cookie) => cookie.name === "__Host-aegispi_session");
  assert.ok(session?.secure && session.httpOnly && session.sameSite === "Strict" && session.path === "/");
  assert.equal(await cdp.evalJs("document.cookie.includes('__Host-aegispi_session')"), false);
  assert.equal(await cdp.evalJs("innerWidth === 390 && innerHeight === 844 && document.documentElement.scrollWidth === 390"), true);
  for (const view of ["chat", "workspace", "approvals", "memory"]) {
    await cdp.evalJs("document.querySelector('[data-nav-view=" + view + "]').click()");
    await cdp.waitFor("!!document.querySelector('[data-view-panel=" + view + "]')");
    assert.equal(await cdp.evalJs("document.documentElement.scrollWidth"), 390);
  }

  // Keep a second stream open to observe server-side logout independently of React cleanup.
  assert.equal(await cdp.evalJs("(async () => { const res = await fetch('/api/events'); " +
    "window.fixtureStream = res.body.getReader(); await fixtureStream.read(); return res.status; })()"), 200);
  const todoId = await cdp.evalJs<string>("(async () => { const res = await fetch('/api/todos', { method: 'POST', " +
    "headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: " + JSON.stringify(todoTitle) +
    ", remindAt: Date.now() }) }); return (await res.json()).todo.todoId; })()");
  await cdp.evalJs("document.querySelector('[data-nav-view=approvals]').click()");
  await cdp.waitFor("document.querySelector('[data-nav-approval-badge]')?.textContent === '1'", 40_000);
  await cdp.waitFor("document.querySelector('[data-todo-reminders]')?.textContent.includes(" + JSON.stringify(todoTitle) + ")");
  const reminderReview = await reviewConsoleThemes(cdp, evidenceDir, "todo-reminder", "[data-todo-reminders]");
  assert.equal(await cdp.evalJs("document.querySelectorAll('[data-todo-reminder] button').length"), 3);
  await cdp.evalJs("document.querySelector('[data-reminder-action=snooze]').click()");
  await cdp.waitFor("!document.querySelector('[data-todo-reminders]')");
  assert.equal(await cdp.evalJs("(async () => (await (await fetch('/api/todos')).json()).todos.find(t => t.todoId === " +
    JSON.stringify(todoId) + ").remindedAt === null)()"), true);

  // Reload the live shell so built assets are requested by a page already controlled by the worker.
  await navigate("/");
  await cdp.waitFor("!!document.querySelector('[data-nav-view=approvals]') && !!navigator.serviceWorker.controller");
  const iconPaths = manifest.icons.map((icon: { src: string }) => icon.src) as string[];
  assert.equal(await cdp.evalJs("Promise.all(" + JSON.stringify(["/manifest.json", ...iconPaths]) +
    ".map(url => fetch(url))).then(results => results.every(r => r.ok))"), true);
  assert.equal(await cdp.evalJs("fetch(" + JSON.stringify(privatePath) + ").then(r => r.text())"),
    "/* Synthetic private proxy response */");
  assert.deepEqual(requests.filter((entry) => entry.url === privatePath).map((entry) => entry.hasCookie), [false]);
  const inventory = async () => cdp.evalJs<string[]>("(async () => { const keys = []; " +
    "for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) keys.push(new URL(req.url).pathname); " +
    "return keys.sort(); })()");
  const cached = await inventory();
  assert.ok(cached.some((entry) => entry.startsWith("/assets/") && entry.endsWith(".js")));
  assert.ok(cached.some((entry) => entry.startsWith("/assets/") && entry.endsWith(".css")));
  for (const item of ["/offline.html", "/manifest.json", "/theme-init.js", ...iconPaths]) assert.ok(cached.includes(item), item);
  assert.ok(cached.every((entry) => entry === "/offline.html" || entry === "/manifest.json" || entry === "/theme-init.js" ||
    entry.startsWith("/icons/") || (entry.startsWith("/assets/") && entry !== privatePath)));
  assert.deepEqual(await cdp.evalJs("window.cspViolations"), []);
  assert.deepEqual(await cdp.evalJs(
    "performance.getEntriesByType('resource').filter(e => new URL(e.name).origin !== location.origin).map(e => e.name)"), []);

  assert.equal(await cdp.evalJs("(async () => { const res = await fetch('/api/events'); " +
    "const reader = res.body.getReader(); await reader.read(); window.fixtureStreamEnded = reader.read().then(c => c.done); return res.status; })()"), 200);
  await cdp.evalJs("document.querySelector('[data-action=logout]').click()");
  await cdp.waitFor("!!document.querySelector('[data-login-token]')");
  const logoutReview = await reviewConsoleThemes(cdp, evidenceDir, "logout");
  assert.equal(await cdp.evalJs("window.fixtureStreamEnded"), true);
  assert.equal(await cdp.evalJs("fetch('/api/events').then(r => r.status)"), 401);
  assert.equal(await cdp.evalJs("fetch('/api/todos').then(r => r.status)"), 401);
  assert.deepEqual(await inventory(), cached);

  await loginBrowser(token);
  await stopHost();
  await startHost(rotatedToken);
  assert.equal(await cdp.evalJs("fetch('/api/auth/me').then(r => r.status)"), 401);
  assert.equal((await logIn(token)).status, 401);
  assert.equal((await logIn(rotatedToken)).status, 200);
  assert.deepEqual(await inventory(), cached);
  assert.ok(requests.some((entry) => entry.url === "/api/events" && entry.hasCookie));

  offline = true;
  await navigate("/");
  await cdp.waitFor("document.body?.innerText.includes('本机 AegisPi 服务离线')");
  await cdp.waitFor("!!window.aegisTheme");
  const offlineReview = await reviewConsoleThemes(cdp, evidenceDir, "offline");
  assert.equal(await cdp.evalJs("document.body.innerText.includes(" + JSON.stringify(todoTitle) + ")"), false);
  assert.equal(await cdp.evalJs("fetch('/api/todos').then(r => r.status)"), 503);
  assert.deepEqual(await inventory(), cached);
  offline = false;
  await navigate("/");
  await cdp.waitFor("!!document.querySelector('[data-login-token]')");
  const physicalRequests = (await model.stats()).totalPhysicalRequests;
  const smtpReceipts = (await smtp.stats()).totalReceived;
  assert.equal(physicalRequests, 0);
  assert.equal(smtpReceipts, 0);
  console.log(JSON.stringify({
    status: "PASS", node: process.version, sqlite: process.versions.sqlite, edge: browserVersion.product,
    hostCommand, viewport: [390, 844], tls: { edge: "fixture SPKI only", node: "fixture CA with IP SAN verification" }, installabilityErrors: [], cspViolations: [],
    cookie: ["__Host-aegispi_session", "Secure", "HttpOnly", "SameSite=Strict"], logoutClosedSse: true,
    tokenRotationOldSessionStatus: 401, cached, offlinePage: true, physicalRequests, smtpReceipts,
    reviews: { loginReview, paletteReview, settingsReview, auditReview, reminderReview, logoutReview, offlineReview },
  }));
} finally {
  try {
    await browser?.close();
    proxy.closeAllConnections();
    if (proxy.listening) await new Promise<void>((resolve) => proxy.close(() => resolve()));
    await stopHost();
    await model?.stop();
    await smtp?.stop();
  } finally {
    await rmDirWithRetry(root);
  }
}
