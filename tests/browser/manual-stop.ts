import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { LiveDoc, type ConversationId } from "@earendil-works/pi-durable";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openCognitiveFixture, router, tokens } from "../fakes/cognitive-fixture.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { captureConsole, clickConsole, watchConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";

const { evidenceDir } = parseTestArgs(process.argv.slice(2));
const dataDir = mkdtempSync(path.join(tmpdir(), "aegis-stop-"));
const fake = await startFakeModelServer(path.join(dataDir, "fake"));
let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
try {
  const root = mkdtempSync(path.join(dataDir, "vault-"));
  const open = () => openCognitiveFixture(path.join(dataDir, "host"), root, fake.baseUrl);
  fixture = await open();
  const { host, origin } = fixture;
  browser = await launchReliableHeadlessBrowser();
  const page = browser.cdp;
  await watchConsole(page);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.navigate", { url: origin });
  await clickConsole(page, "[data-login-token]");
  await page.send("Input.insertText", { text: tokens.owner });
  await clickConsole(page, "[data-action=login]");
  await page.waitFor("!!document.querySelector('[data-nav-view=chat]')");
  const chunks = ["已保存首段。", "手停尾段。", "不得出现。"];
  let id = "";
  let firstDelta = 0;
  host.onConversationChange(event => {
    if (event.detail?.streaming && !firstDelta) firstDelta = performance.now();
  });
  let saved = "";
  const control = host.controlForeground.bind(host);
  host.controlForeground = async params => {
    id = params.conversationId;
    const live = await host.harness.snapshot(LiveDoc, Number(params.conversationId) as ConversationId, BACKGROUND_CONTEXT);
    saved = live?.generation?.message?.content.map(c => c.type === "text" ? c.text : "").join("") ?? "";
    return control(params);
  };
  await fake.queue({scripts: [{kind: "text", modelId: router, chunks, chunkDelayMs: 800}]});
  await clickConsole(page, "[data-action=empty-chat-input]");
  await page.send("Input.insertText", { text: "手动停止测试" });
  await clickConsole(page, "[data-action=empty-send-chat]:enabled");
  await page.waitFor("document.querySelector('[data-live-partial-text]')?.innerText.includes('已保存首段')");
  assert.ok(firstDelta);
  const renderDelayMs = Math.round(performance.now() - firstDelta);
  // Click in the first DOM update containing the second chunk. Polling or
  // waiting for another frame can miss the uncommitted window.
  const live = await page.evalJs<string>(`new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("missing second partial")), 6000);
    const observer = new MutationObserver(() => {
      const text = document.querySelector('[data-live-partial-text]')?.innerText;
      if (!text?.includes('手停尾段')) return;
      clearTimeout(timer);
      observer.disconnect();
      document.querySelector('[data-action=abort-generation]').click();
      resolve(text);
    });
    observer.observe(document.body,{childList: true, subtree: true, characterData: true});
  })`);
  await page.waitFor("document.querySelector('[data-chat-stream]')?.innerText.includes('已停止')");
  const read = () => page.evalJs<string>("document.querySelector('[data-chat-stream]').innerText");
  const stopped = await read();
  await captureConsole(page, evidenceDir, "manual-stop");
  await page.send("Page.reload");
  await page.waitFor("document.querySelector('[data-chat-stream]')?.innerText.includes('手动停止测试')");
  const reopened = await read();
  const expected = chunks[0]! + chunks[1]!;
  assert.equal(live, expected);
  assert.equal(saved, expected);
  for (const view of [stopped, reopened]) {
    assert.ok(view.includes(expected));
    assert.ok(view.includes("已停止"));
    assert.ok(!view.includes(chunks[2]!));
  }
  assert.ok(host.getLastStreamMetrics(id)?.firstTokenMs != null);
  await browser.close();
  browser = undefined;
  await fixture.close();
  fixture = undefined;
  fixture = await open();
  const restored = await fixture.host.readConversationLiveState(id);
  assert.deepEqual(restored.messages.filter(m => m.stopped).map(m => m.content), [expected]);
  assert.equal(restored.livePartial, null);
  assert.equal((await fake.stats()).totalPhysicalRequests, 1);
  console.log({live, saved, renderDelayMs, restored: true, requests: 1});
} finally {
  await browser?.close();
  await fixture?.close();
  await fake.stop();
  await rmDirWithRetry(dataDir);
}
