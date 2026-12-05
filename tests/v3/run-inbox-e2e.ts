import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeModelServer } from "../fakes/client.ts";
import { clickConsole } from "../stage3/elanor-browser-evidence.ts";
import { launchReliableHeadlessBrowser, rmDirWithRetry } from "../week2/cli-helpers.ts";
import { eventually, router, startCognitiveFixture, tokens, triage, worker } from "./cognitive-fixture.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-inbox-")));
const vault = path.join(root, "Vault");
mkdirSync(path.join(vault, "wiki/topics"), { recursive: true });
writeFileSync(path.join(vault, "wiki/topics/Manual.md"), "# Navigable handbook\n");
writeFileSync(path.join(root, "outside.md"), "# Outside fixture\n");
const fake = await startFakeModelServer(path.join(root, "fake"));
let host: Awaited<ReturnType<typeof startCognitiveFixture>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
const response = (modelId: string, value: unknown) => ({ modelId, kind: "text" as const, text: JSON.stringify(value) });
try {
  host = await startCognitiveFixture(path.join(root, "data"), vault, fake.baseUrl);
  const api = host;
  const alternate = await api.login(tokens.observer);
  assert.equal((await api.call("/cognitive/items", undefined, null)).status, 401);
  assert.equal((await api.call("/cognitive/items", undefined, alternate)).status, 403);
  assert.equal((await api.call("/cognitive/items?scopeId=scope%3Aother")).status, 403);
  assert.equal((await api.call("/cognitive/capture-batch", { text: "Synthetic" }, api.cookie, "http://other.test")).status, 403);
  for (const relative of ["../outside.md", "wiki/../../outside.md", "wiki/index.md:stream"]) {
    assert.equal((await api.call("/wiki/file?path=" + encodeURIComponent(relative))).status, 403);
  }
  const stream = await fetch(api.origin + "/api/v3/cognitive/events", { headers: { cookie: api.cookie }, signal: AbortSignal.timeout(35_000) });
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  let events = "";
  async function observe(event: string) {
    while (!events.includes("event: " + event)) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false, "missing event " + event);
      events += new TextDecoder().decode(chunk.value);
    }
  }
  try {
    await observe("cognitive_snapshot");
    await fake.queue({ scripts: [response(router, triage()), response(worker, { content: "# Quasar\nSee [[Manual]].\n", summary: "Quasar introduction" })] });
    const input = await api.json("/cognitive/capture-batch", { text: "Quasar introduction prose" });
    assert.equal(input.items[0].duplicate, false);
    assert.equal((await api.json("/cognitive/capture-batch", { text: "Quasar introduction prose" })).items[0].duplicate, true);
    await observe("cognitive_item_updated");
    await observe("wiki_proposal_created");
    const { proposals: [first] } = await api.json("/wiki/proposals?status=PENDING");
    assert.equal(first.originId, input.items[0].id);
    assert.equal((await api.json("/wiki/proposals/" + first.id + "/apply", {})).proposal.status, "APPLIED");
    await observe("wiki_proposal_updated");
    assert.equal((await api.json("/cognitive/items?status=READY&source_kind=batch_paste")).items.length, 1);

    await fake.queue({ scripts: [response(router, triage()), response(worker, { content: "# Pulsar\nA timing fixture.\n", summary: "Pulsar timing" })] });
    const other = (await api.json("/cognitive/capture-batch", { text: "Pulsar timing overview" })).items[0].id;
    const conflict = await eventually(async () => (await api.json("/wiki/proposals?status=PENDING")).proposals.find(
      (proposal: { originId: string }) => proposal.originId === other));
    writeFileSync(path.join(vault, conflict.path), "# Independent manual edit\n");
    const outcome = (await api.json("/wiki/proposals/" + conflict.id + "/apply", {})).proposal;
    assert.equal(outcome.status, "CONFLICT_SAVED");
    assert.equal(readFileSync(path.join(vault, conflict.path), "utf8"), "# Independent manual edit\n");
    assert.ok((await api.json("/wiki/tree?directory=_conflicts")).files.some(
      (file: { relPath: string }) => file.relPath === outcome.conflictPath));
  } finally {
    await reader.cancel();
  }

  await fake.queue({ scripts: [response(router, { ...triage("skim"), takeaways: ["Unique browser material"] })] });
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const equal = api.cookie.indexOf("=");
  await cdp.send("Network.setCookie", { url: api.origin, name: api.cookie.slice(0, equal),
    value: api.cookie.slice(equal + 1), httpOnly: true });
  await cdp.send("Page.navigate", { url: api.origin });
  await cdp.waitFor('Boolean(document.querySelector(\'[data-nav-view="approvals"]\'))');
  await clickConsole(cdp, '[data-nav-view="approvals"]');
  await cdp.waitFor("document.querySelector('#batch-paste')?.disabled === false");
  await clickConsole(cdp, "#batch-paste");
  await cdp.send("Input.insertText", { text: "Browser capture fixture prose" });
  await cdp.waitFor("document.querySelector('#batch-paste').closest('form').textContent.includes('识别 1 条')");
  await clickConsole(cdp, '#batch-paste ~ div button[type="submit"]');
  await cdp.waitFor("[...document.querySelectorAll('[data-cognitive-item]')].some(el => el.textContent.includes('Browser capture fixture prose') && el.textContent.includes('已消化'))");
  assert.ok(await cdp.evalJs("document.querySelectorAll('[data-wiki-proposal]').length >= 2"));
  await clickConsole(cdp, '[data-nav-view="workspace"]');
  await clickConsole(cdp, "[data-vault-toggle]");
  await cdp.waitFor("document.querySelector('[data-vault-browser]')?.textContent.includes('wiki/index.md')");
  await cdp.evalJs("[...document.querySelectorAll('[data-vault-browser] li button')].find(b => b.textContent.trim() === 'wiki/index.md').click()");
  await cdp.waitFor("[...document.querySelectorAll('[data-vault-browser] article button')].some(b => b.textContent.includes('topic-Quasar'))");
  await cdp.evalJs("[...document.querySelectorAll('[data-vault-browser] article button')].find(b => b.textContent.includes('topic-Quasar')).click()");
  await cdp.waitFor("[...document.querySelectorAll('[data-vault-browser] article button')].some(b => b.textContent === 'Manual')");
  await cdp.evalJs("[...document.querySelectorAll('[data-vault-browser] article button')].find(b => b.textContent === 'Manual').click()");
  await cdp.waitFor("document.querySelector('[data-vault-browser] article')?.textContent.includes('Navigable handbook')");
  await cdp.evalJs("[...document.querySelectorAll('[data-vault-browser] [role=tab]')].find(b => b.textContent === '原典').click()");
  await cdp.waitFor("Boolean(document.querySelector('[data-vault-browser] li button'))");
  await cdp.evalJs("[...document.querySelectorAll('[data-vault-browser] li button')].find(b => b.textContent.endsWith('/source.md')).click()");
  await cdp.waitFor("[...document.querySelectorAll('[data-vault-browser] article button')].some(b => b.textContent === 'Critique' && !b.disabled)");
  await cdp.evalJs("[...document.querySelectorAll('[data-vault-browser] article button')].find(b => b.textContent === 'Critique').click()");
  await cdp.waitFor("document.querySelector('[data-vault-browser] article')?.textContent.includes('verifyPoints')");
  const modelRequests = (await fake.stats()).totalPhysicalRequests;
  const localItem = (await api.json("/cognitive/capture-batch", { text: "---\ntags: [local-only]\n---\nPrivate synthetic fixture." })).items[0].id;
  const local = await eventually(async () => {
    const { item } = await api.json("/cognitive/items/" + localItem);
    return item.status === "FAILED" && item;
  });
  assert.equal(local.errorCode, "cognitive_disclosure_required");
  assert.match(local.source, /sensitive: true/);
  assert.equal((await fake.stats()).totalPhysicalRequests, modelRequests);
  console.log(JSON.stringify({ status: "PASS", authentication: true, csrf: true, scopeIsolation: true,
    pathJail: true, sseEvents: 3, browserCapture: true, browserWikilink: true, browserCritique: true,
    localOnlyModelRequests: 0, conflictSaved: true }));
} finally {
  await browser?.close();
  await host?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
