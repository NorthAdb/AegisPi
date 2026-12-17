import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { MinimalCdpClient } from "../support/cli-helpers.ts";

// Run this same file with cwd set to the checkout being tested. Loading the
// signed host and browser helpers from the candidate would not be a control.
const signed = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() === "fe8f8232d09785f55d68a9df51518ed5129d9c50";
const checkout = (file: string, legacy = file) => pathToFileURL(resolve(signed ? legacy : file)).href;
const { startFakeModelServer }: typeof import("../fakes/client.ts") =
  await import(checkout("tests/fakes/client.ts"));
const { clickConsole, watchConsole, captureConsole }: typeof import("../support/browser-evidence.ts") =
  await import(checkout("tests/support/browser-evidence.ts", "tests/stage3/elanor-browser-evidence.ts"));
const { eventually, openCognitiveFixture, router, tokens, triage }: typeof import("../fakes/cognitive-fixture.ts") =
  await import(checkout("tests/fakes/cognitive-fixture.ts", "tests/v3/cognitive-fixture.ts"));
const { launchReliableHeadlessBrowser, rmDirWithRetry }: typeof import("../support/cli-helpers.ts") =
  await import(checkout("tests/support/cli-helpers.ts", "tests/week2/cli-helpers.ts"));
export const checkoutSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const painted = (cdp: MinimalCdpClient) => cdp.evalJs(`(async () => {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return true;
})()`);

export { clickConsole, captureConsole, eventually, painted, router, triage };
type Setup = {
  cdp: MinimalCdpClient;
  fixture: Awaited<ReturnType<typeof openCognitiveFixture>>;
  fake: Awaited<ReturnType<typeof startFakeModelServer>>;
  viewport: (width: number, height: number) => Promise<void>;
};

export async function withLayoutFixture(run: (setup: Setup) => Promise<void>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "aegis-m3-view-")));
  const vault = join(root, "Vault");
  mkdirSync(vault);
  const fake = await startFakeModelServer(join(root, "model"));
  let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
  let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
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
    await run({ cdp, fixture, fake, viewport });
  } finally {
    await browser?.close();
    await fixture?.close();
    await fake.stop();
    await rmDirWithRetry(root);
  }
}
