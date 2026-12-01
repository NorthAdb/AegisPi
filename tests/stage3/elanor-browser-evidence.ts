import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { MinimalCdpClient } from "../week2/cli-helpers.ts";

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
    const viewport = [innerWidth, innerHeight];
    const overflow = document.documentElement.scrollWidth - innerWidth;
    return { viewport, overflow, theme: document.documentElement.dataset.theme, issues: window.aegisUiIssues };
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
