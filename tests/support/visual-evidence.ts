import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findHeadlessBrowser } from "../fakes/platform-helpers.ts";

// Run the original file in each reviewed checkout. Candidate-only probes
// (touch and font comparisons for research) are supplied via scriptRoot.
export const signedScripts = new Map([
  ["tests/browser/capture-search.ts", "tests/v4/capture-g05-evidence.ts"],
  ["tests/browser/search-interactions.ts", "tests/v4/run-g05-browser-e2e.ts"],
  ["tests/runtime/web-settings.ts", "tests/stage3/run-r08c-web.ts"],
  ["tests/research/browser.ts", "tests/v4/run-m3-browser.ts"],
  ["tests/browser/fonts.ts", "tests/v4/run-m3-fonts.ts"],
]);

export function signedScript(file: string) {
  const entry = signedScripts.get(file);
  assert(entry, "Unregistered signed script: " + file);
  return entry;
}

export type Engine = "edge" | "chrome" | "default";
export type Font = { familyName: string; glyphCount: number; isCustomFont: boolean };
export const cjk = /^(?:Noto (?:Sans|Serif) (?:CJK(?: (?:SC|TC|JP|HK|KR))?|SC|TC)|Source Han (?:Sans|Serif)(?: (?:SC|CN|TC))?|Microsoft YaHei(?: UI)?|SimSun(?:-ExtB)?|SimHei|DengXian|PingFang SC|微软雅黑(?: UI)?|宋体|黑体|等线|苹方-简|思源(?:黑|宋)体(?: CN)?)$/iu;

export function fontRows(input: Font[][]): Font[][] {
  assert(Array.isArray(input) && input.length === 8, "Expected eight font probes");
  return input.map(group => {
    assert(Array.isArray(group));
    return group.map(({ familyName, glyphCount, isCustomFont }) => {
      assert(typeof familyName === "string" && /^[\p{L}\p{N} ._-]{1,96}$/u.test(familyName));
      assert(Number.isSafeInteger(glyphCount) && glyphCount > 0 && typeof isCustomFont === "boolean");
      return { familyName, glyphCount, isCustomFont };
    });
  });
}

export function selectBrowserEngine(engine: Engine) {
  try {
    if (engine !== "default") {
      assert.equal(process.platform, "win32");
      const path = engine === "edge" ? "Microsoft/Edge/Application/msedge.exe" : "Google/Chrome/Application/chrome.exe";
      const found = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].filter((d): d is string => Boolean(d))
        .map(d => join(d, path)).find(file => existsSync(file));
      assert(found);
      process.env.AEGISPI_BROWSER_EXE = found;
    }
    process.env.AEGISPI_BROWSER_EXE = findHeadlessBrowser();
    return true;
  } catch { return false; }
}

export function capturePng(source: string, out: string, label: string, file: string, size: string) {
  const data = readFileSync(join(source, file));
  assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(data.readUInt32BE(16) + "x" + data.readUInt32BE(20), size);
  writeFileSync(join(out, label, file), data, { flag: "wx" });
  return { name: label + "/" + file, sha256: createHash("sha256").update(data).digest("hex") };
}
