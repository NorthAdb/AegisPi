import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { MinimalCdpClient } from "./cli-helpers.ts";

export async function clickConsole(cdp: MinimalCdpClient, selector: string, last = false) {
  const element = `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).at(${last ? -1 : 0})`;
  const point = `(() => {
    const node = ${element};
    if (!node || node.disabled) return null;
    // Async panels above the target can move it after the first scroll.
    // Recenter the current element before each real pointer hit test.
    node.scrollIntoView({block: "center", inline: "nearest", behavior: "instant"});
    const rect = node.getBoundingClientRect();
    const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
    const found = document.elementFromPoint(x, y);
    return found && node.contains(found) ? { x, y } : null;
  })()`;
  // Use the coordinates from the successful check. Never repeat a dispatched action.
  const position = await cdp.waitFor<{ x: number; y: number }>(`(async () => {
    const node = ${element};
    const first = ${point};
    if (!first) return null;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const next = ${point};
    return node === ${element} && next && first.x === next.x && first.y === next.y ? next : null;
  })()`);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...position, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...position, button: "left", clickCount: 1 });
}

// The sidebar can be interactive before React has mounted the lazy chat view.
export async function openChatThread(page: MinimalCdpClient, selector: string, ready: string, timeoutMs=20_000) {
  try {
    await page.waitFor("!document.hidden && navigator.onLine && !!document.querySelector('[data-view-panel=chat]')");
    await clickConsole(page,selector);
    await page.waitFor(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-current')==='true'`);
    await page.waitFor(`!!document.querySelector(${JSON.stringify(ready)})`,timeoutMs);
  } catch (error) {
    // No page content, URLs, session identifiers or request bodies in CI.
    console.log("Chat readiness",await page.evalJs(`(() => {
      const statuses = suffix => performance.getEntriesByType("resource")
        .filter(r=>new URL(r.name).pathname.endsWith(suffix)).map(r=>r.responseStatus);
      return {chat:!!document.querySelector('[data-view-panel=chat]'),
        selected:!!document.querySelector('[data-conversation-item][aria-current=true]'),
        connectionIssue:!!document.querySelector('[data-connection-issue]'),
        failedAssets:performance.getEntriesByType("resource").filter(r=>new URL(r.name).pathname.startsWith('/assets/') && r.responseStatus!==200).map(r=>r.responseStatus),
        snapshot:statuses('/snapshot'),context:statuses('/projects/context')};
    })()`).catch(()=>null));
    throw error;
  }
}

export async function watchConsole(cdp: MinimalCdpClient) {
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const issues = window.aegisUiIssues = { consoleErrors: [], resizeObserver: [], csp: [], external: [] };
    addEventListener('error', event => {
      if (/ResizeObserver loop/.test(event.message)) issues.resizeObserver.push(event.message);
      else if (event.message) issues.consoleErrors.push(event.message);
    });
    addEventListener('unhandledrejection', event => issues.consoleErrors.push(String(event.reason)));
    addEventListener('securitypolicyviolation', event => issues.csp.push(event.effectiveDirective));
    const originalError = console.error;
    console.error = (...args) => {
      issues.consoleErrors.push(String(args[0]));
      originalError.apply(console, args);
    };
    const originalWarn = console.warn;
    console.warn = (...args) => {
      if (/ResizeObserver loop/.test(String(args[0]))) issues.resizeObserver.push(String(args[0]));
      originalWarn.apply(console, args);
    };
    new PerformanceObserver(entries => {
      for (const { name } of entries.getEntries()) {
        const url = new URL(name);
        if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin !== location.origin) {
          issues.external.push(url.origin);
        }
      }
    }).observe({ type: 'resource', buffered: true });
  })()` });
}

export async function captureConsole(cdp: MinimalCdpClient, out: string | undefined, name: string) {
  const state = await cdp.evalJs<{
    viewport: [number, number]; overflow: number; theme: string; issues: Record<string, string[]>;
  }>(`(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.race([
      Promise.allSettled(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity)
        .map(animation => animation.finished)),
      new Promise(resolve => setTimeout(resolve, 400)),
    ]);
    const viewport = [innerWidth, innerHeight];
    const panels = document.querySelectorAll('[data-view-panel], .chat-heading, [data-command-panel], [data-settings-dialog], [data-audit-log-drawer], [data-conversation-dialog], .thread-menu, [data-attachment-viewer], [data-workspace-preview-dialog], [data-workspace-directory-dialog], [data-custom-mcp-settings], [data-mcp-pin-panel]');
    const overflow = Math.max(document.documentElement.scrollWidth - innerWidth,
      ...Array.from(panels, panel => panel.scrollWidth - panel.clientWidth));
    const overflowingElements = overflow > 0 ? Array.from(document.querySelectorAll('[data-view-panel] *'))
      .filter(el => el.getBoundingClientRect().right > innerWidth + 1)
      .slice(0, 12).map(el => ({ tag: el.tagName, classes: el.getAttribute('class'), right: el.getBoundingClientRect().right })) : [];
    return { viewport, overflow, overflowingElements, theme: document.documentElement.dataset.theme, issues: window.aegisUiIssues };
  })()`);
  if (out) {
    mkdirSync(out, { recursive: true });
    const screenshot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    writeFileSync(path.join(out, name + ".png"), Buffer.from(screenshot.data, "base64"));
  }
  assert.equal(state.overflow, 0, JSON.stringify(state));
  assert.deepEqual(state.issues, { consoleErrors: [], resizeObserver: [], csp: [], external: [] }, JSON.stringify(state));
  return state;
}

export async function reviewConsoleThemes(cdp: MinimalCdpClient, out: string | undefined, name: string, reveal?: string) {
  const previous = await cdp.evalJs<{ width: number; height: number; pixels: number; theme: string }>(`({
    width: innerWidth, height: innerHeight, pixels: devicePixelRatio, theme: window.aegisTheme.get()
  })`);
  const viewport = (width: number, height: number, deviceScaleFactor: number) =>
    cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: width < 700 });
  const settings = [];
  try {
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      await viewport(width!, height!, 1);
      for (const theme of ["light", "dark"]) {
        await cdp.evalJs(`window.aegisTheme.set(${JSON.stringify(theme)})`);
        if (reveal) await cdp.evalJs(`document.querySelector(${JSON.stringify(reveal)})?.scrollIntoView({ block: 'start' })`);
        const state = await captureConsole(cdp, out, `${name}-${width}-${theme}`);
        assert.deepEqual(state.viewport, [width, height]);
        assert.equal(state.theme, theme);
        settings.push(state);
      }
    }
  } finally {
    await viewport(previous.width, previous.height, previous.pixels);
    await cdp.evalJs(`window.aegisTheme.set(${JSON.stringify(previous.theme)})`);
  }
  return settings;
}
