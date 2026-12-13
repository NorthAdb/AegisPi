import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { MinimalCdpClient } from "../week2/cli-helpers.ts";

// Run this same file with cwd set to the checkout being tested. Loading the
// signed host and browser helpers from the candidate would not be a control.
const checkout = (file: string) => pathToFileURL(resolve(file)).href;
const { startFakeModelServer }: typeof import("../fakes/client.ts") =
  await import(checkout("tests/fakes/client.ts"));
const { clickConsole, watchConsole }: typeof import("../stage3/elanor-browser-evidence.ts") =
  await import(checkout("tests/stage3/elanor-browser-evidence.ts"));
const { eventually, openCognitiveFixture, router, tokens, triage }: typeof import("../v3/cognitive-fixture.ts") =
  await import(checkout("tests/v3/cognitive-fixture.ts"));
const { launchReliableHeadlessBrowser, rmDirWithRetry }: typeof import("../week2/cli-helpers.ts") =
  await import(checkout("tests/week2/cli-helpers.ts"));

type Font = { familyName: string; glyphCount: number; isCustomFont: boolean };
type Geometry = { expectedGlyphs: number; inkGlyphs: number; distinctGlyphs: number };
const checkoutSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const probes = ["发布说明", "Linux", "22.23.5", "¥8.64 / ¥36.00"];
const selector = ".inbox-detail-article li";
const painted = (cdp: MinimalCdpClient) => cdp.evalJs(`(async () => {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return true;
})()`);

// Keep G05's exact eight text runs and family order, but sample only after
// the desktop reading pane or the explicitly opened mobile detail has layout.
async function measure(cdp: MinimalCdpClient, viewportWidth: number) {
  await cdp.waitFor(`innerWidth === ${viewportWidth} &&
    document.querySelector("${selector}")?.getBoundingClientRect().width > 0`);
  await painted(cdp);
  await cdp.evalJs(`(() => {
    const body = document.querySelector("${selector}");
    const probe = body.cloneNode(false);
    probe.id = "type-probe";
    for (const fallback of [false, true]) for (const text of ${JSON.stringify(probes)}) {
      const span = document.createElement("span");
      span.textContent = text;
      if (fallback) span.style.fontFamily = '"PingFang SC","Microsoft YaHei UI",system-ui,sans-serif';
      probe.append(span);
    }
    body.after(probe);
    probe.scrollIntoView({block: "center", behavior: "instant"});
    return true;
  })()`);
  try {
    await painted(cdp);
    const masks = await cdp.evalJs<Geometry[]>(`(() => {
      const spans = [...document.querySelectorAll("#type-probe span")];
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 96;
      const ctx = canvas.getContext("2d", {willReadFrequently: true});
      if (spans.length !== 8 || !spans.every(span => [...span.getClientRects()].some(rect =>
        rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth &&
        document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === span))) {
        throw Error("Font samples must be visible within the active reading pane");
      }
      return [0, 4].map(index => {
        const span = spans[index];
        const face = getComputedStyle(span);
        ctx.font = [face.fontStyle, face.fontWeight, face.fontSize, face.fontFamily].join(" ");
        const glyphs = Array.from(span.innerText);
        const ink = [];
        for (const glyph of glyphs) {
          ctx.clearRect(0, 0, 96, 96);
          ctx.fillText(glyph, 8, 64);
          const pixels = ctx.getImageData(0, 0, 96, 96).data;
          const mask = [];
          for (let i = 3; i < pixels.length; i += 4) if (pixels[i] >= 128) mask.push(i);
          if (mask.length) ink.push(mask.join(","));
        }
        return {expectedGlyphs: glyphs.length, inkGlyphs: ink.length, distinctGlyphs: new Set(ink).size};
      });
    })()`);
    const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
    const { nodeIds } = await cdp.send<{ nodeIds: number[] }>("DOM.querySelectorAll", {
      nodeId: root.nodeId, selector: "#type-probe span",
    });
    assert.equal(nodeIds.length, 8);
    const fontSamples: Font[][] = [];
    for (const nodeId of nodeIds) {
      const { fonts } = await cdp.send<{ fonts: Font[] }>("CSS.getPlatformFontsForNode", { nodeId });
      fontSamples.push(fonts.map(({ familyName, glyphCount, isCustomFont }) => ({ familyName, glyphCount, isCustomFont })));
    }
    const researchGlyphs = masks.map((mask, i) => ({
      ...mask, platformGlyphs: fontSamples[i * 4]!.reduce((n, f) => n + f.glyphCount, 0),
    }));
    return { viewportWidth, fontSamples, researchGlyphs };
  } finally {
    await cdp.evalJs("document.querySelector('#type-probe')?.remove()");
  }
}

type Measurement = Awaited<ReturnType<typeof measure>>;
function valid({ fontSamples, researchGlyphs }: Measurement) {
  const cjk = /^(?:Noto (?:Sans|Serif) (?:CJK(?: (?:SC|TC|JP|HK|KR))?|SC|TC)|Source Han (?:Sans|Serif)(?: (?:SC|CN|TC))?|Microsoft YaHei(?: UI)?|SimSun(?:-ExtB)?|SimHei|DengXian|PingFang SC|微软雅黑(?: UI)?|宋体|黑体|等线|苹方-简|思源(?:黑|宋)体(?: CN)?)$/iu;
  return fontSamples.length === 8 && fontSamples.every((fonts, i) =>
    fonts.length && fonts.every(font => font.familyName && Number.isSafeInteger(font.glyphCount) && font.glyphCount > 0 &&
      (i % 4 !== 0 || (!font.isCustomFont && cjk.test(font.familyName)))) &&
    fonts.reduce((n, f) => n + f.glyphCount, 0) === probes[i % 4]!.length) &&
    researchGlyphs.length === 2 && researchGlyphs.every(sample => sample.expectedGlyphs === 4 &&
      sample.platformGlyphs === 4 && sample.inkGlyphs === 4 && sample.distinctGlyphs === 4);
}

const root = realpathSync(mkdtempSync(join(tmpdir(), "aegis-m3-fonts-")));
const vault = join(root, "Vault");
mkdirSync(vault);
const fake = await startFakeModelServer(join(root, "model"));
let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
const samples: Measurement[] = [];
try {
  fixture = await openCognitiveFixture(join(root, "host"), vault, fake.baseUrl);
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await watchConsole(cdp);
  const viewport = async (width: number, height: number) => {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
    await painted(cdp);
  };
  await viewport(1280, 800);
  await cdp.send("Page.navigate", { url: fixture.origin });
  await clickConsole(cdp, "[data-login-token]");
  await cdp.send("Input.insertText", { text: tokens.owner });
  await clickConsole(cdp, "[data-action=login]");
  await cdp.waitFor("!!document.querySelector('[data-view-panel=chat]')");
  const text = "Quartz 2.0 发布说明：请核对 Linux 兼容性。";
  await fake.queue({ scripts: [{ modelId: router, kind: "text",
    text: JSON.stringify({ ...triage("skim"), takeaways: [text] }) }] });
  const itemId = await cdp.evalJs<string>(`(async () => {
    const response = await fetch("/api/v3/cognitive/capture-batch", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({text: ${JSON.stringify(text)}}),
    });
    return (await response.json()).items[0].id;
  })()`);
  await eventually(async () => {
    const item = fixture!.host.govDb.prepare("SELECT status FROM cognitive_items WHERE item_id=?").get(itemId);
    assert.notEqual(item?.status, "FAILED");
    return item?.status === "READY";
  });
  await clickConsole(cdp, "[data-nav-view=approvals]");
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  samples.push(await measure(cdp, 1280));
  await viewport(390, 844);
  await clickConsole(cdp, "[data-cognitive-item]");
  await cdp.waitFor("!!document.querySelector('[data-mobile-detail=true] [data-inbox-detail]')");
  samples.push(await measure(cdp, 390));
  assert.deepEqual(await cdp.evalJs("window.aegisUiIssues"), { consoleErrors: [], resizeObserver: [], csp: [], external: [] });
  const ok = samples.length === 2 && samples.every(valid);
  console.log(JSON.stringify({ id: "m3-fonts", checkoutSha, status: ok ? "PASS" : "FAIL", samples }));
  assert(ok, "Incomplete G05 font runs or missing/distorted CJK glyphs");
} finally {
  await browser?.close();
  await fixture?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
