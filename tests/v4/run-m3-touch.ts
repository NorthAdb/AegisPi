import assert from "node:assert/strict";
import { captureConsole, checkoutSha, clickConsole, withLayoutFixture } from "./m3-layout-fixture.ts";

// CI-04: keep the original end-to-end test unchanged. This independent
// replay has no manual focus, synthetic DOM click or post-zoom delay.
// Record only times and fixed categories; never capture page text.
await withLayoutFixture(async ({ cdp }) => {
  const mode = process.argv[2];
  const reduced = mode === "--reduced";
  const motion = mode === "--motion";
  const tracing = mode === "--trace" || mode === "--guards" || reduced;
  assert.ok(mode === undefined || tracing || motion);
  const media = "matchMedia('(prefers-reduced-motion: reduce)').matches";
  await clickConsole(cdp, "[data-nav-view=workspace]");
  await cdp.waitFor("!!document.querySelector('[data-wiki-search-input]')");
  await cdp.send("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-reduced-motion", value: motion ? "no-preference" : "reduce" },
    { name: "prefers-color-scheme", value: "dark" },
  ] });
  await cdp.evalJs("window.aegisTheme.set('system')");
  await cdp.waitFor("document.documentElement.dataset.theme === 'dark'");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  if (reduced || motion) assert.equal(await cdp.evalJs(media), reduced);
  await captureConsole(cdp, undefined, "mobile-dark");
  await cdp.send("Emulation.setEmulatedMedia", { features: [
    ...(reduced || motion ? [{ name: "prefers-reduced-motion", value: motion ? "no-preference" : "reduce" }] : []),
    { name: "prefers-color-scheme", value: "light" },
  ] });
  if (reduced || motion) assert.equal(await cdp.evalJs(media), reduced);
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
  // A separate trace run observes access to the existing native method;
  // it never replaces that method or calls focus. Keep the control untouched.
  // --motion is a media-only control: no getter, disabled target or focus intervention.
  if (tracing) await cdp.evalJs(`(() => {
    const closer = document.querySelector('[data-close-drawer=threads]');
    const opener = document.querySelector('[data-open-drawer=threads]');
    const focus = closer.focus;
    if (!(closer instanceof HTMLButtonElement) || focus !== HTMLElement.prototype.focus)
      throw new Error("The closer must be a native button");
    const t = performance.now();
    const states = window.focusStates = [];
    window.focusStage = 0;
    Object.defineProperty(closer, "focus", {
      configurable: true,
      get() {
        const box = closer.getBoundingClientRect();
        // Stage 0: natural, 1: unavailable at commit, 2: preserve chosen focus.
        if (states.length < 16) states.push([window.focusStage, Math.round(performance.now() - t),
          closer.isConnected, closer.disabled, getComputedStyle(closer).visibility === "visible",
          box.width > 0 && box.height > 0,
          closer.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
          document.hasFocus(), document.activeElement === opener, document.activeElement === closer]);
        return focus;
      },
    });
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
  let focusGuards = 0;
  let passed = false;
  try {
    await cdp.waitFor("document.activeElement.matches('[data-close-drawer=threads]')", 20_000);
    assert.equal(await cdp.evalJs("!!document.querySelector('[data-mobile-drawer=threads]')"), true);
    for (const type of ["keyDown", "keyUp"]) await cdp.send("Input.dispatchKeyEvent", {
      type, key: "Escape", code: "Escape", modifiers: 0, windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
    });
    await cdp.waitFor("document.activeElement.matches('[data-open-drawer=threads]') && !document.querySelector('[data-mobile-drawer]')", 20_000);
    if (tracing) assert.equal(await cdp.evalJs("window.focusStates.length > 0"), true, "No native closer focus lookup");
    if (mode === "--guards" || reduced) {
      // Only these added cases simulate an unavailable target. No delayed
      // input, scripted focus or substituted DOM click can satisfy the gate.
      const press = async (key: string, keyCode: number) => {
        for (const type of ["keyDown", "keyUp"]) await cdp.send("Input.dispatchKeyEvent", {
          type, key, code: key, modifiers: 0, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
        });
      };
      for (const stage of [1, 2]) {
        if (stage === 2) {
          await press("Tab", 9);
          await cdp.waitFor("document.activeElement.matches('.mobile-search')", 20_000);
        }
        await cdp.evalJs(`(() => {
          const opener = document.querySelector('[data-open-drawer=threads]');
          const closer = document.querySelector('[data-close-drawer=threads]');
          window.focusStage = ${stage};
          // Model a touch that leaves a user's keyboard choice focused.
          if (window.focusStage === 2) opener.addEventListener("mousedown", e => e.preventDefault(), {once:true});
          opener.addEventListener("click", () => {
            closer.disabled = true;
            requestAnimationFrame(() => { closer.disabled = false; });
          }, {capture:true, once:true});
          return true;
        })()`);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await cdp.waitFor("document.querySelector('[data-mobile-drawer=threads]') && !document.querySelector('[data-close-drawer=threads]').disabled", 20_000);
        assert.equal(await cdp.evalJs(`window.focusStates.some(row => row[0] === ${stage} && row[3])`), true,
          "Expected a temporarily unavailable closer at commit");
        if (stage === 1) {
          await cdp.waitFor("document.activeElement.matches('[data-close-drawer=threads]')", 20_000);
          await press("Escape", 27);
          await cdp.waitFor("document.activeElement.matches('[data-open-drawer=threads]') && !document.querySelector('[data-mobile-drawer]')", 20_000);
        } else {
          await cdp.evalJs(`(async () => {
            const rail = document.getElementById("console-navigation");
            await Promise.allSettled(rail.getAnimations().map(animation => animation.finished));
            await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
            return true;
          })()`);
          assert.equal(await cdp.evalJs("document.activeElement.matches('.mobile-search')"), true,
            "Do not take focus back from another control");
        }
        focusGuards++;
      }
      assert.equal(focusGuards, 2);
      if (reduced) {
        assert.equal(await cdp.evalJs(media), true);
        assert.equal(await cdp.evalJs("window.focusStates.every(row => row[4])"), true,
          "Reduced-motion drawer must not animate inherited visibility during focus");
      }
    }
    assert.deepEqual(await cdp.evalJs("window.aegisUiIssues"), { consoleErrors: [], resizeObserver: [], csp: [], external: [] });
    if (motion) {
      assert.equal(await cdp.evalJs(media), false);
      assert.equal(await cdp.evalJs("matchMedia('(prefers-reduced-motion: no-preference)').matches"), true);
    }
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
    const { product } = await cdp.send<{ product: string }>("Browser.getVersion");
    assert.match(product, /^(?:Edg|Chrome|HeadlessChrome|Chromium)\/\d+(?:\.\d+){3}$/);
    const engineParts = product.split("/")[1]!.split(".").map(Number);
    console.log(JSON.stringify({ status: passed ? "PASS" : "FAIL", checkoutSha, browser: product, engineParts,
      tapXY: [point.x, point.y], drawerEvents, drawerFrames, drawerState, reducedMotion: await cdp.evalJs(media),
      ...(tracing ? { focusStates: await cdp.evalJs("window.focusStates"), focusGuards } : {}) }));
  }
});
