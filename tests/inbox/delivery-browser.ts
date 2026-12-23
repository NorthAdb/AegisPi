import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeModelServer } from "../fakes/client.ts";
import { clickConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser, rmDirWithRetry } from "../support/cli-helpers.ts";
import { eventually, router, startCognitiveFixture, tokens, triage, worker } from "../fakes/cognitive-fixture.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-inbox-")));
const vault = path.join(root, "Vault");
mkdirSync(path.join(vault, "wiki/topics"), { recursive: true });
writeFileSync(path.join(vault, "wiki/topics/Manual.md"), "# Navigable handbook\n\n3. First\n\n4. Second\n\n5. Third\n");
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
  assert.equal((await api.call("/cognitive/items/search", { query: "" }, alternate)).status, 403);
  assert.equal((await api.call("/cognitive/items/search", { query: "x".repeat(129) })).status, 400);
  const preview = await api.json("/cognitive/capture-batch", { text: '参考链接："https://example.org/a_(b)"。', preview: true });
  assert.deepEqual(preview, { ok: true, count: 1, links: 1 });
  assert.equal((await api.call("/cognitive/items", undefined, alternate)).status, 403);
  assert.equal((await api.call("/cognitive/items?scopeId=scope%3Aother")).status, 403);
  const searchable = await api.json("/wiki/tree?titles=1");
  assert.ok(searchable.files.some((file: { relPath: string; title?: string }) =>
    file.relPath === "wiki/topics/Manual.md" && file.title === "Navigable handbook"));
  assert.equal((await api.call("/cognitive/capture-batch", { text: "Synthetic" }, api.cookie, "http://other.test")).status, 403);
  for (const relative of ["../outside.md", "wiki/../../outside.md", "wiki/index.md:stream"]) {
    assert.equal((await api.call("/wiki/file?path=" + encodeURIComponent(relative))).status, 403);
  }
  const appEvents = process.argv.includes("--app-events");
  async function checkUnprivilegedStream(cookie: string, suffix: string) {
    const abort = new AbortController();
    const url = api.origin + "/api/events" + suffix;
    const res = await fetch(url, { headers: { cookie }, signal: abort.signal });
    assert.equal(res.status, 200);
    const reader = res.body!.getReader();
    let output = "";
    const timer = setTimeout(() => abort.abort(), 1200);
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        output += new TextDecoder().decode(chunk.value);
      }
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    } finally { clearTimeout(timer); }
    assert.match(output, /event: todo_snapshot/u);
    assert.doesNotMatch(output, /event: (?:cognitive_|memory_updated)/u);
  }
  const isolation = appEvents ? Promise.all([checkUnprivilegedStream(alternate, ""),
    checkUnprivilegedStream(api.cookie, "?scopeId=scope%3Aother")]) : undefined;
  const stream = await fetch(api.origin + (appEvents ? "/api/events" : "/api/v3/cognitive/events"), { headers: { cookie: api.cookie }, signal: AbortSignal.timeout(35_000) });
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
    await observe(appEvents ? "todo_snapshot" : "cognitive_snapshot");
    if (appEvents) {
      await observe("memory_updated");
      events = "";
      const save = (domain?: string) => fetch(api.origin + "/api/memory", { method: "POST", headers: { origin: api.origin,
        cookie: api.cookie, "content-type": "application/json" }, body: JSON.stringify({
        title: "Synthetic app stream note", body: "Synthetic note content", tier: "L2", domain,
      }) });
      const denied = await save("general");
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).error, "memory_domain_forbidden");
      const saved = await save();
      assert.equal(saved.status, 200);
      await observe("memory_updated");
      assert.doesNotMatch(events, /Synthetic (?:app stream note|note content)/u);
    }
    // Preserve the browser's real Wiki-link navigation with an original, attributable link.
    const quasar = "Quasar introduction.\nSee [[Manual]].";
    await fake.queue({ scripts: [response(router, triage()), response(worker, { content: "# Quasar\n" + quasar + "\n", summary: "Quasar introduction" })] });
    const input = await api.json("/cognitive/capture-batch", { text: quasar });
    assert.equal(input.items[0].duplicate, false);
    assert.equal((await api.json("/cognitive/capture-batch", { text: quasar })).items[0].duplicate, true);
    await observe("cognitive_item_updated");
    await observe("wiki_proposal_created");
    const listConversations = async (query = "") => {
      const response = await fetch(api.origin + "/api/conversations" + query, { headers: { cookie: api.cookie } });
      assert.equal(response.status, 200);
      return (await response.json()).conversations as { conversationId: string }[];
    };
    const visible = await listConversations();
    const includingBackground = await listConversations("?includeBackground=1");
    assert.ok(includingBackground.length > visible.length, "background conversations must be filtered by default");

    const { proposals: [first] } = await api.json("/wiki/proposals?status=PENDING");
    assert.equal(first.originId, input.items[0].id);
    const firstReview = await api.json("/wiki/proposals/" + first.id + "/review", {});
    assert.equal(firstReview.proposal.canApply, true);
    assert.ok(firstReview.reviewRef);
    assert.equal((await api.json("/wiki/proposals/" + first.id + "/apply", { reviewRef: firstReview.reviewRef })).proposal.status, "APPLIED");
    await observe("wiki_proposal_updated");
    assert.equal((await api.json("/cognitive/items/search", { query: "raw/" })).items[0].id, first.originId);
    assert.equal((await api.json("/cognitive/items/search", { query: "Stable Quartz concepts" })).items[0].id, first.originId);
    assert.equal((await api.json("/cognitive/items?status=READY&source_kind=batch_paste")).items.length, 1);

    await fake.queue({ scripts: [response(router, triage()), response(worker, { content: "# Pulsar\nPulsar timing overview\n", summary: "Pulsar timing" })] });
    const other = (await api.json("/cognitive/capture-batch", { text: "Pulsar timing overview" })).items[0].id;
    const conflict = await eventually(async () => (await api.json("/wiki/proposals?status=PENDING")).proposals.find(
      (proposal: { originId: string }) => proposal.originId === other));
    const conflictReview = await api.json("/wiki/proposals/" + conflict.id + "/review", {});
    assert.ok(conflictReview.reviewRef);
    writeFileSync(path.join(vault, conflict.path), "# Independent manual edit\n");
    const outcome = (await api.json("/wiki/proposals/" + conflict.id + "/apply", { reviewRef: conflictReview.reviewRef })).proposal;
    assert.equal(outcome.status, "CONFLICT_SAVED");
    assert.equal(readFileSync(path.join(vault, conflict.path), "utf8"), "# Independent manual edit\n");
    assert.ok((await api.json("/wiki/tree?directory=_conflicts")).files.some(
      (file: { relPath: string }) => file.relPath === outcome.conflictPath));
  } finally {
    await reader.cancel();
    await isolation;
  }

  await fake.queue({ scripts: [response(router, { ...triage("skim"), takeaways: ["Unique browser material"] })] });
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const equal = api.cookie.indexOf("=");
  await cdp.send("Network.setCookie", { url: api.origin, name: api.cookie.slice(0, equal),
    value: api.cookie.slice(equal + 1), httpOnly: true });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.aegisFixtureStreams = [];
    const NativeSource = window.EventSource;
    window.EventSource = class extends NativeSource {
      constructor(url, options) { super(url, options); window.aegisFixtureStreams.push(this); }
    };
  ` });
  await cdp.send("Page.navigate", { url: api.origin });
  await cdp.waitFor('Boolean(document.querySelector(\'[data-nav-view="approvals"]\'))');
  await clickConsole(cdp, '[data-nav-view="approvals"]');
  await cdp.waitFor("Boolean(document.querySelector('[data-action=\"open-capture\"]'))");
  if (!await cdp.evalJs("Boolean(document.querySelector('#batch-paste'))")) {
    await clickConsole(cdp, '[data-action="open-capture"]');
  }
  await cdp.waitFor("document.querySelector('#batch-paste')?.disabled === false");
  await clickConsole(cdp, "#batch-paste");
  await cdp.send("Input.insertText", { text: "Browser capture fixture prose" });
  await cdp.waitFor("document.querySelector('#batch-paste').closest('form').textContent.includes('已识别 1 条内容')");
  await clickConsole(cdp, '[data-action="submit-capture"]');
  await cdp.waitFor("document.querySelector('[data-capture-receipt]')?.textContent.includes('已接收 1 条，去重 0 条，提交失败 0 条')");
  await clickConsole(cdp, "#batch-paste");
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.waitFor("!document.querySelector('#batch-paste') && document.activeElement.matches('[data-action=open-capture]')");
  await cdp.waitFor("[...document.querySelectorAll('[data-cognitive-item]')].some(el => el.textContent.includes('Browser capture fixture prose') && el.textContent.includes('已消化'))");
  await clickConsole(cdp, '[data-inbox-tab="proposals"]');
  await cdp.waitFor("document.querySelectorAll('[data-wiki-proposal]').length >= 2");
  assert.ok(await cdp.evalJs("document.querySelectorAll('[data-wiki-proposal]').length >= 2"));
  assert.deepEqual(await cdp.evalJs("aegisFixtureStreams.filter(s => s.readyState !== 2).map(s => new URL(s.url).pathname)"), ["/api/events"]);
  // Stay on the same tab. An import in another client has no local submit
  // callback and must appear solely through the shared SSE subscription.
  await clickConsole(cdp, '[data-inbox-tab="briefing"]');
  await cdp.waitFor("Boolean(document.querySelector('[data-radar-briefing]'))");
  await fake.queue({ scripts: [response(router, triage("skim"))] });
  await api.json("/cognitive/capture-batch", { mode: "briefing", text: "每日早报\n\nStorm fixture\nSynthetic release note." });
  await cdp.waitFor("document.body.innerText.includes('Storm fixture · 已消化')", 25_000);
  await clickConsole(cdp, '[data-nav-view="workspace"]');
  await clickConsole(cdp, "[data-vault-toggle]");
  await cdp.waitFor("document.querySelector('[data-vault-browser]')?.textContent.includes('wiki/index.md')");
  await cdp.evalJs("[...document.querySelectorAll('[data-vault-browser] li button')].find(b => b.textContent.trim() === 'wiki/index.md').click()");
  await cdp.waitFor("[...document.querySelectorAll('[data-vault-browser] article button')].some(b => b.textContent.includes('topic-Quasar'))");
  await cdp.evalJs("[...document.querySelectorAll('[data-vault-browser] article button')].find(b => b.textContent.includes('topic-Quasar')).click()");
  await cdp.waitFor("[...document.querySelectorAll('[data-vault-browser] article button')].some(b => b.textContent === 'Manual')");
  await cdp.evalJs("[...document.querySelectorAll('[data-vault-browser] article button')].find(b => b.textContent === 'Manual').click()");
  await cdp.waitFor("document.querySelector('[data-vault-browser] article')?.textContent.includes('Navigable handbook')");
  assert.equal(await cdp.evalJs("document.querySelector('[data-vault-browser] article ol')?.start"), 3);
  assert.equal(await cdp.evalJs("document.querySelectorAll('[data-vault-browser] article ol li').length"), 3);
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
  const skipResponse = response(router, triage("skip"));
  await fake.queue({ scripts: [response(router, "invalid schema"), response(router, "invalid schema")] });
  const retryId = (await api.json("/cognitive/capture-batch", { text: "Retry and archive synthetic material." })).items[0].id;
  await eventually(async () => (await api.json("/cognitive/items?view=failed")).items.some(
    (item: { id: string }) => item.id === retryId));
  await fake.queue({ scripts: [skipResponse] });
  await api.json("/cognitive/items/" + retryId + "/retry", {});
  await eventually(async () => (await api.json("/cognitive/items/" + retryId)).item.status === "READY");
  assert.equal((await api.call("/cognitive/items/" + retryId + "/dismiss", { dismissed: true }, alternate)).status, 403);
  const dismiss = await api.json("/cognitive/items/" + retryId + "/dismiss", { dismissed: true });
  assert.ok(dismiss.item.dismissedAt);
  assert.ok((await api.json("/cognitive/items?view=dismissed")).items.some((item: { id: string }) => item.id === retryId));
  const restore = await api.json("/cognitive/items/" + retryId + "/dismiss", { dismissed: false });
  assert.equal(restore.item.dismissedAt, null);
  assert.ok(!(await api.json("/cognitive/items?hideSkipped=1")).items.some((item: { id: string }) => item.id === retryId));
  assert.ok((await api.json("/cognitive/items/dismiss-skipped", {})).count >= 1);
  assert.ok((await api.json("/cognitive/items?view=dismissed")).items.some((item: { id: string }) => item.id === retryId));
  console.log(JSON.stringify({ status: "PASS", queueRetried: true, dismissedAndRestored: true, skippedArchived: true, authentication: true, csrf: true, scopeIsolation: true,
    pathJail: true, sseEvents: 3, browserCapture: true, browserWikilink: true, browserCritique: true,
    localOnlyModelRequests: 0, conflictSaved: true }));
} finally {
  await browser?.close();
  await host?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
