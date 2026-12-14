// Isolated production SPA, same-origin HTTP and governance host. The only
// services outside the application are the synthetic model and loopback page.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeModelServer } from "../fakes/client.ts";
import { clickConsole, watchConsole } from "../stage3/elanor-browser-evidence.ts";
import { openCognitiveFixture, router, tokens } from "../v3/cognitive-fixture.ts";
import { launchReliableHeadlessBrowser, rmDirWithRetry, type MinimalCdpClient } from "../week2/cli-helpers.ts";

export const model = (answer: object, modelId = router) =>
  ({ modelId, kind: "text" as const, text: JSON.stringify(answer) });

function controls(cdp: MinimalCdpClient) {
  const paint = () => cdp.evalJs("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
  const see = (selector: string) => cdp.waitFor("Boolean(document.querySelector(" + JSON.stringify(selector) + "))");
  const text = (selector: string) => cdp.evalJs<string>("document.querySelector(" + JSON.stringify(selector) + ").innerText");
  async function click(selector: string) {
    await paint();
    await clickConsole(cdp, selector);
    await paint();
  }
  const act = (name: string) => click("[data-action=" + name + "]");
  async function key(name: string, code: number) {
    const event = { key: name, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
    await cdp.send("Input.dispatchKeyEvent", { ...event, type: "keyDown", ...(name === "Enter" ? { text: "\r" } : {}) });
    await cdp.send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
  }
  async function viewport(width: 390 | 1280) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width, height: width === 390 ? 844 : 800, deviceScaleFactor: 1, mobile: width === 390,
    });
    await paint();
  }
  const clean = async () => {
    assert.deepEqual(await cdp.evalJs("window.aegisUiIssues"), { consoleErrors: [], resizeObserver: [], csp: [], external: [] });
    assert.equal(await cdp.evalJs("new Set([...document.querySelectorAll('[data-nav-view]')].map(a=>a.dataset.navView)).size"), 4);
  };
  async function api<T>(route: string, body?: object): Promise<T> {
    const init = body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {};
    const result = await cdp.evalJs<{ ok: boolean; data: T & { ok: boolean } }>(
      "(async()=>{ const r=await fetch(" + JSON.stringify("/api/v3" + route) + "," + JSON.stringify(init) +
      "); return {ok:r.ok, data:await r.json()}; })()");
    assert.ok(result.ok && result.data.ok, "Expected success on " + route.split("?")[0]);
    return result.data;
  }
  return { cdp, paint, see, text, click, act, key, viewport, clean, api };
}

async function signedInPage(browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>>, origin: string,
  observer?: string) {
  const { cdp } = browser;
  const ui = controls(cdp);
  await ui.viewport(1280);
  await watchConsole(cdp);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  if (observer) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: observer });
  await cdp.send("Page.navigate", { url: origin });
  await ui.click("[data-login-token]");
  await cdp.send("Input.insertText", { text: tokens.owner });
  await ui.act("login");
  await ui.see("[data-action=blank-research]");
  assert.equal(await cdp.evalJs("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
  await ui.clean();
  return ui;
}

// A second, isolated profile observes the original approval inbox while
// the main page stays on watch history. No browser state is transferred.
export async function openInboxObserver(origin: string, observer: string) {
  const address = new URL(origin);
  assert.equal(address.hostname, "127.0.0.1");
  assert.equal(address.protocol, "http:");
  assert.ok(address.port && address.origin === origin);
  const browser = await launchReliableHeadlessBrowser();
  try {
    const ui = await signedInPage(browser, origin, observer);
    return { ...ui, close: () => browser.close() };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

type Context = {
  ui: ReturnType<typeof controls>;
  vault: string;
  fixture: Awaited<ReturnType<typeof openCognitiveFixture>>;
  fake: Awaited<ReturnType<typeof startFakeModelServer>>;
};
export async function browserCase(options: {
  pages: Record<string, string>; web?: string; now?: number; observer?: string;
}, run: (ctx: Context) => Promise<void>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "aegis-m4-browser-")));
  const vault = join(root, "Vault");
  let fake: Context["fake"] | undefined;
  let fixture: Context["fixture"] | undefined;
  let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
  try {
    mkdirSync(join(vault, "wiki/topics"), { recursive: true });
    for (const [file, text] of Object.entries(options.pages)) writeFileSync(join(vault, file), text);
    fake = await startFakeModelServer(join(root, "model"));
    fixture = await openCognitiveFixture(join(root, "host"), vault, fake.baseUrl, options.web,
      options.now === undefined ? undefined : { now: options.now });
    browser = await launchReliableHeadlessBrowser();
    const ui = await signedInPage(browser, fixture.origin, options.observer);
    await run({ ui, vault, fixture, fake });
    await ui.clean();
  } finally {
    try { await browser?.close(); }
    finally {
      try { await fixture?.close(); }
      finally {
        try { await fake?.stop(); }
        finally { await rmDirWithRetry(root); }
      }
    }
  }
}
