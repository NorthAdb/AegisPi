import assert from "node:assert/strict";
import { captureConsole, checkoutSha, clickConsole, withLayoutFixture } from "./m3-layout-fixture.ts";

// CI-04: keep the original end-to-end test unchanged. This independent
// replay has no manual focus, synthetic DOM click or post-zoom delay.
// Record only times and fixed categories; never capture page text.
await withLayoutFixture(async ({ cdp }) => {
  await clickConsole(cdp, "[data-nav-view=workspace]");
  await cdp.waitFor("!!document.querySelector('[data-wiki-search-input]')");
  await cdp.send("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "dark" },
  ] });
  await cdp.evalJs("window.aegisTheme.set('system')");
  await cdp.waitFor("document.documentElement.dataset.theme === 'dark'");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await captureConsole(cdp, undefined, "mobile-dark");
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await cdp.waitFor("document.documentElement.dataset.theme === 'light'");
  await captureConsole(cdp, undefined, "mobile-light");
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  await cdp.waitFor("visualViewport.scale >= 1.99");
  await captureConsole(cdp, undefined, "mobile-zoom");
  await cdp.evalJs(`(() => {
    const opener = document.querySelector('[data-open-drawer=threads]');
    const closer = document.querySelector('[data-close-drawer=threads]');
    const rail = document.getElementById('console-navigation');
    const trace = window.threadTrace = [];
    const start = performance.now();
    // Record only event timing and layout booleans. Never call focus,
    // scroll, change visibility or switch the page to the foreground.
    const frames = window.drawerFrames = [];
    const observeFrame = stamp => {
      frames.push(Math.round(stamp - start));
      if (frames.length < 3) requestAnimationFrame(observeFrame);
    };
    const mark = (code, target) => {
      if (trace.length === 32) return;
      if (code === 8 && opener.getAttribute("aria-expanded") === "true") requestAnimationFrame(observeFrame);
      // Each row: event kind, elapsed ms, thread opener, closer, expanded.
      trace.push([code, Math.round(performance.now() - start), opener.contains(target), closer.contains(target),
        opener.getAttribute("aria-expanded") === "true"]);
    };
    ["touchstart", "touchend", "pointerdown", "pointerup", "click", "focusin", "touchcancel"].forEach((type, i) => {
      document.addEventListener(type, event => { if (event.isTrusted) mark(i + 1, event.target); },
        {capture:true, passive:true});
    });
    new MutationObserver(() => mark(8, document.activeElement)).observe(rail,
      {attributes:true, attributeFilter:["data-mobile-drawer"]});
    return true;
  })()`);
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
  await cdp.waitFor("visualViewport.scale === 1");
  const point = await cdp.waitFor<{ x: number; y: number }>(`(() => {
    const el = document.querySelector('[data-open-drawer=threads]');
    if (!el) return false;
    const {left, top, width, height} = el.getBoundingClientRect();
    const x = left + width / 2, y = top + height / 2;
    return el.contains(document.elementFromPoint(x, y)) && {x, y};
  })()`);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  let passed = false;
  try {
    await cdp.waitFor("document.activeElement.matches('[data-close-drawer=threads]')", 20_000);
    assert.equal(await cdp.evalJs("!!document.querySelector('[data-mobile-drawer=threads]')"), true);
    for (const type of ["keyDown", "keyUp"]) await cdp.send("Input.dispatchKeyEvent", {
      type, key: "Escape", code: "Escape", modifiers: 0, windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
    });
    await cdp.waitFor("document.activeElement.matches('[data-open-drawer=threads]') && !document.querySelector('[data-mobile-drawer]')", 20_000);
    assert.deepEqual(await cdp.evalJs("window.aegisUiIssues"), { consoleErrors: [], resizeObserver: [], csp: [], external: [] });
    passed = true;
  } finally {
    const drawerEvents = await cdp.evalJs("window.threadTrace");
    const drawerFrames = await cdp.evalJs("window.drawerFrames");
    const drawerState = await cdp.evalJs(`(() => {
      const el = document.querySelector('[data-close-drawer=threads]');
      const box = el.getBoundingClientRect();
      return [!document.hidden, document.hasFocus(), el.isConnected, !el.disabled,
        getComputedStyle(el).visibility === "visible", box.width > 0 && box.height > 0,
        el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
        document.activeElement === el, !!document.querySelector('[data-mobile-drawer=threads]')];
    })()`);
    console.log(JSON.stringify({ status: passed ? "PASS" : "FAIL", checkoutSha,
      tapXY: [point.x, point.y], drawerEvents, drawerFrames, drawerState }));
  }
});
