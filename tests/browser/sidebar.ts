import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { clickConsole, watchConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser } from "../support/cli-helpers.ts";

// A supplement to the real host/ledger browser matrix, not a model or billing
// integration. Serve the production UI and synthetic local summaries only.
// Time moves independently of account state: a timeout is not a payment.
const cases = ["expired", "pending", "released", "hidden", "offline", "workspace"] as const;
const replies = new Map<string, unknown>([
  ["/api/auth/login", { ok: true, principalId: "next" }],
  ["/api/auth/me", { ok: true, principalId: "owner", activeRuntimeEpoch: "test" }],
  ["/api/conversations", { activeRuntimeEpoch: "test", conversations: [] }],
  ["/api/approvals", { ok: true, approvals: [] }],
  ["/api/decisions", { ok: true, decisions: [] }],
  ["/api/v3/research/options", { ok: true, models: [], tools: [] }],
]);
const types: Record<string, string> = {
  js: "application/javascript", css: "text/css", woff2: "font/woff2", svg: "image/svg+xml", png: "image/png",
};
const index = readFileSync(resolve("web/dist/index.html"));
const theme = readFileSync(resolve("web/dist/theme-init.js"));
const assets = new Set(readdirSync(resolve("web/dist/assets")));
let events: ServerResponse | undefined;
let connections = 0, lists = 0, summaries = 0;
let heldMu = 0, chargedBoundMu = 0, limitMu = 5_000_000;
const server = createServer((req, res) => {
  const path = new URL(req.url!, "http://127.0.0.1").pathname;
  res.setHeader("Cache-Control", "no-store");
  if (path === "/api/events") {
    connections++;
    events = res;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(": ready\n\n");
    return;
  }
  if (path === "/api/budget/summary") {
    summaries++;
    const totals = { settledMu: 0, heldMu, chargedBoundMu };
    replies.set(path, { ok: true, dayAccount: { heldMu, limitMu }, totals, poolTotals: [{ pool: "prod", ...totals }] });
  }
  if (path === "/api/conversations") lists++;
  if (path === "/") return void res.writeHead(200, { "Content-Type": "text/html" }).end(index);
  if (path === "/theme-init.js") return void res.writeHead(200, { "Content-Type": types.js! }).end(theme);
  const asset = /^\/assets\/([\w.-]+)\.(js|css|woff2|svg|png)$/.exec(path);
  if (asset && assets.has(asset[1] + "." + asset[2])) {
    const bytes = readFileSync(resolve("web/dist/assets", asset[1] + "." + asset[2]));
    return void res.writeHead(200, { "Content-Type": types[asset[2]!]! }).end(bytes);
  }
  res.writeHead(replies.has(path) ? 200 : 404, { "Content-Type": "application/json" });
  res.end(JSON.stringify(replies.get(path) ?? { ok: false }));
});

// Keep native networking and rendering. Only delayed browser callbacks are
// virtualized, on this disposable page, after the session is ready.
const installClock = `(() => {
  const later = window.setTimeout, drop = window.clearTimeout, send = window.fetch;
  const pending = new Set(), jobs = new Map();
  let now = 0, next = 0;
  window.fetch = (...args) => {
    const reply = send(...args);
    const body = reply.then(r => r.clone().arrayBuffer());
    pending.add(body);
    body.finally(() => pending.delete(body));
    return reply;
  };
  window.setTimeout = (fn, ms, ...args) => {
    if (typeof fn !== "function" || !(ms >= 100)) return later(fn, ms, ...args);
    const id = --next;
    jobs.set(id, { at: now + ms, run: () => fn(...args) });
    return id;
  };
  window.clearTimeout = id => { if (!jobs.delete(id)) drop(id); };
  window.hasWork = () => jobs.size > 0;
  window.afterResponse = async () => {
    await Promise.all([...pending]);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return true;
  };
  window.advanceTo = async until => {
    for (let i = 0; i < 50; i++) {
      const first = [...jobs].sort((a, b) => a[1].at - b[1].at)[0];
      if (!first || first[1].at > until) { now = until; return true; }
      jobs.delete(first[0]);
      now = first[1].at;
      await first[1].run();
      await window.afterResponse();
    }
    throw new Error("Unbounded retries");
  };
  return true;
})()`;

server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address !== "string");
try {
  const browser = await launchReliableHeadlessBrowser();
  try {
    const { cdp } = browser;
    await watchConsole(cdp);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:" + address.port });
    await cdp.waitFor("document.readyState === 'complete' && !!document.querySelector('[data-action=blank-research]')");
    await cdp.evalJs("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))");
    const initialScripts = await cdp.evalJs<number[]>(`performance.getEntriesByType("resource")
      .filter(entry => new URL(entry.name).pathname.endsWith(".js"))
      .map(entry => entry.decodedBodySize)`);
    const initialScriptBytes = initialScripts.reduce((a, b) => a + b, 0);
    assert.equal(connections, 1);
    assert.ok(events && lists && summaries);
    // Drain the native SSE open/150 ms coalescing cycle first. Require an
    // actual round trip with a distinct limit instead of a fixed sleep.
    limitMu++;
    events.write("event: research_updated\ndata: {}\n\n");
    await cdp.waitFor("document.querySelector('.console-budget progress')?.max === 5000001");
    limitMu--;
    const initialLists = lists;
    await cdp.evalJs(installClock);
    const advance = (ms: number) => cdp.evalJs("window.advanceTo(" + ms + ")");
    const read = () => cdp.evalJs<[number, number, number]>(`(() => {
      const bar = document.querySelector(".console-budget");
      const amount = selector => {
        const value = bar.querySelector(selector)?.title;
        if (value?.endsWith(" · 100 μUSD")) return 100;
        if (value?.endsWith(" · 0 μUSD")) return 0;
        return -1;
      };
      return [amount(".console-budget-row span[title]"),
        bar.querySelector("[data-sidebar-bound-mu]") ? amount("[data-sidebar-bound-mu] span[title]") : 0,
        bar.querySelector("progress").value];
    })()`);
    const failures: string[] = [];
    for (const [i, name] of cases.entries()) {
      const start = i * 1_000_000;
      const before = summaries;
      heldMu = 100;
      chargedBoundMu = 0;
      events.write("event: research_updated\ndata: {}\n\n");
      await cdp.waitFor("window.hasWork()");
      await advance(start + 150);
      assert.deepEqual(await read(), [100, 0, 100]);
      if (name === "released") heldMu = 0;
      await advance(start + 21_650);
      const initial = summaries - before;
      assert.equal(initial, name === "released" ? 2 : 4);
      // Existing navigation reloads one conversation list and its budget.
      // Count those separately. The expiry check must not refresh sessions.
      const navigation = name === "workspace" ? 1 : 0;
      if (navigation) {
        await clickConsole(cdp, "[data-nav-view=workspace]");
        await cdp.waitFor("!!document.querySelector('[data-action=open-research]')");
        await cdp.evalJs("window.afterResponse()");
      }
      // Synthetic flags at callback time, not a claim of an OS/network outage.
      if (name === "hidden") await cdp.evalJs("Object.defineProperty(document, 'hidden', {value:true, configurable:true}); true");
      if (name === "offline") await cdp.evalJs("Object.defineProperty(navigator, 'onLine', {value:false, configurable:true}); true");
      await advance(start + 300_000);
      assert.equal(summaries - before, initial + navigation);
      if (name !== "pending" && name !== "released") { heldMu = 0; chargedBoundMu = 100; }
      await advance(start + 321_650);
      const extra = summaries - before - initial - navigation;
      const [held, bound, used] = await read();
      const converted = name === "expired" || name === "workspace";
      const expected = converted || name === "pending" ? 1 : 0;
      const expectedUsed = name === "released" ? 0 : 100;
      if (extra !== expected || used !== expectedUsed || held !== (converted ? 0 : expectedUsed) ||
          bound !== (converted ? 100 : 0)) failures.push(name);
      await advance(start + 1_000_000);
      assert.equal(summaries - before, initial + navigation + extra, "No continuing poll, even if funds remain held");
      assert.equal(connections, 1);
      assert.equal(lists, initialLists + navigation);
      if (name === "hidden") await cdp.evalJs("delete document.hidden");
      if (name === "offline") await cdp.evalJs("delete navigator.onLine");
      console.log(name, { initial, navigation, extra, held, bound, used });
    }
    // Hold the response, end the session, then deliver the old successful write.
    await clickConsole(cdp, "[data-nav-view=chat]");
    await cdp.waitFor("!!document.querySelector('[data-action=empty-new-conversation]')");
    await cdp.evalJs("window.afterResponse()");
    await cdp.evalJs(`(() => {
      const send = window.fetch;
      window.fetch = (url, options) => url === '/api/conversations' && options?.method === 'POST'
        ? new Promise(resolve => {
            window.releaseCreate = () => resolve(Response.json({
              ok: true, conversationId: 'retired-chat', runtimeEpoch: 'test'
            }));
          })
        : url === '/api/auth/me' && !window.releaseMe
          ? new Promise(resolve => {
              window.releaseMe = () => resolve(Response.json({ ok: false }, { status: 401 }));
            })
          : send(url, options);
      window.dispatchEvent(new Event("pageshow"));
      return true;
    })()`);
    await clickConsole(cdp, "[data-action=empty-new-conversation]");
    await cdp.waitFor("typeof window.releaseCreate === 'function' && typeof window.releaseMe === 'function'");
    await cdp.evalJs("window.dispatchEvent(new Event('aegispi:auth-session-ended'))");
    await cdp.waitFor("!!document.querySelector('[data-login-token]')");
    const afterLogout = lists;
    await cdp.evalJs("window.releaseCreate(); window.afterResponse()");
    assert.equal(await cdp.evalJs("sessionStorage.getItem('aegispi:v2:navigation:owner')?.includes('retired-chat') ?? false"), false);
    assert.equal(lists, afterLogout, "A retired create response must not trigger an authenticated refresh");
    await cdp.evalJs("document.querySelector('[data-login-token]').focus()");
    await cdp.send("Input.insertText", { text: "synthetic-console" });
    await clickConsole(cdp, "[data-action=login]");
    await cdp.waitFor("history.state?.owner === 'next' && !!document.querySelector('[data-action=empty-new-conversation]')");
    await cdp.evalJs("window.releaseMe(); window.afterResponse()");
    assert.equal(await cdp.evalJs("history.state?.owner"), "next", "Stale 401 must not retire a new session");
    assert.deepEqual(await cdp.evalJs("window.aegisUiIssues"), { consoleErrors: [], resizeObserver: [], csp: [], external: [] });
    assert.deepEqual(failures, []);
    console.log(JSON.stringify({ status: "PASS", sidebarExpiryChecks: cases.length, staleSessionChecks: 2,
      initialScriptCount: initialScripts.length, initialScriptBytes }));
  } finally { await browser.close(); }
} finally { server.closeAllConnections(); server.close(); }
