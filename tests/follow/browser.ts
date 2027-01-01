// H01–H03 production console. The host's permitted loopback page, UTC clock
// and controlled model responses are the only external fixtures. Neither
// authorization nor a result is fabricated in the UI.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { captureConsole } from "../support/browser-evidence.ts";
import { eventually, owner, router, triage, worker } from "../fakes/cognitive-fixture.ts";
import { browserCase, model, openInboxObserver } from "./browser-fixture.ts";

const statement = "Cobalt 3.7 supports Linux.";
const question = "Cobalt 3.7 在 Linux 下是否实测？";
const gap = "待复验：Cobalt 3.7 Linux";
const A = "Cobalt 3.7 Linux CPU: 2 核。";
const B = "Cobalt 3.7 Linux CPU: 4 核。";
const noUnit = "Cobalt 3.7 Linux CPU: 4。";
const source = "/approved";
let page: string | null = A;
// Wiki approval uses wall time. Start the isolated watch clock on the following UTC day.
let now = new Date(Date.now() + 86_400_000).setUTCHours(6, 0, 0, 0);
const reads: string[] = [];
const server = createServer((req, res) => {
  reads.push(req.method + " " + req.url);
  res.setHeader("content-type", "text/plain");
  if (req.url !== source || page === null) { res.statusCode = 404; res.end(); }
  else res.end(page);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const web = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
const url = web + source;

type Probe = {
  creates: number; receipts: number; cancels: number; checks: number; revisions: number; locates: number;
  streams: number; unsafe: boolean; todoReads: number; todoWrites: number; details: number; detailStatus: number;
};
// Lose one successful response AFTER the host has accepted it. Do not
// synthesize success, intercept any body on read, or replay a mutation.
const observer = `(() => {
  const send = window.fetch.bind(window);
  const stats = window.observed = { creates:0, receipts:0, cancels:0, checks:0, revisions:0, locates:0,
    streams:0, unsafe:false, todoReads:0, todoWrites:0, details:0, detailStatus:0 };
  window.EventSource = class extends EventSource {
    constructor(url, options) {
      super(url, options);
      if (new URL(url,location.origin).pathname==="/api/events") stats.streams++;
    }
  };
  window.fetch = async (resource,init) => {
    const addr = new URL(String(resource), location.origin);
    if (addr.pathname==="/api/todos" || addr.pathname.startsWith("/api/todos/")) {
      if ((init?.method??"GET")==="GET") stats.todoReads++;
      else stats.todoWrites++;
    }
    if (!addr.pathname.startsWith("/api/v3/watch/")) return send(resource,init);
    if (addr.origin!==location.origin || addr.search || addr.hash || init?.method!=="POST") stats.unsafe=true;
    const action = addr.pathname.split("/").at(-1);
    const key = {create:"creates", receipt:"receipts", check:"checks", cancel:"cancels", revise:"revisions", locate:"locates"}[action];
    if (key) stats[key]++;
    const response = await send(resource,init);
    if (action==="detail") { stats.details++; stats.detailStatus=response.status; }
    if (!response.headers.get("cache-control")?.includes("no-store")) stats.unsafe=true;
    if (stats.drop && action==="create" && response.ok) {
      stats.drop=false;
      await response.arrayBuffer();
      throw new TypeError("synthetic acknowledgement lost");
    }
    return response;
  };
})();`;

type Check = {
  seq: number; versionId: string | null; previousVersionId: string | null; ruleVersion: number;
  trigger: "manual" | "scheduled"; outcome: string; notified: boolean; delivered: boolean; todoId: string | null;
  assessment: { status: string; value: number | null; quote: string | null; reason: string };
  cost: { requests: number; settledMu: number; heldMu: number; conservativeMu: number; unresolved: number };
};
type Page = { watch: {
  decision: { checkedAt: number };
  watchId: string; active: boolean; ruleVersion: number; url: string; rule: Record<string, unknown>;
  origin: { kind: string; gapIndex?: number }; quoteTarget: null | { reserveMu: number }; latest: Check | null;
}; history: Check[] };
type ScriptedProposal = { id: string; status: string; path: string; originId: string };
type ReportTask = { taskId: string; revision: number; status: string; report: { nextChecks: string[] } };
const rule = { subject: "Cobalt 3.7", scope: "Linux", metric: "CPU", operator: "gte", threshold: 4, unit: "核" };
const frames = new Set<string>();
let nightNotices = 0, focusInView = 0, watchHints = 0, watchRetired = 0;
const focusBounds: number[][] = [];
function notice(value: string) {
  if (value.includes("受限频约束") && value.includes("网页检查不受 Wiki 巡检时段限制") &&
      value.includes("夜间也可能执行") && !value.includes("受静默时段")) nightNotices++;
}
let browser = "", watchChecks = 0, watchReminders = 0, watchDelivered = 0, watchReceipts = 0, watchCancels = 0;

try {
  await browserCase({ pages: {}, web, now, observer }, async ({ ui, vault, fixture, fake }) => {
    const { cdp, api, see, text, click, act, key, paint } = ui;
    browser = (await cdp.send<{ product: string }>("Browser.getVersion")).product;
    const db = fixture.host.govDb;
    const count = (table: "watches" | "watch_checks" | "watch_reminders" | "wiki_all_proposals") =>
      Number(db.prepare("SELECT count(*) AS n FROM " + table).get()?.n);
    const delivered = () => Number(db.prepare("SELECT count(*) AS n FROM watch_reminders m JOIN audit_events e " +
      "ON m.todo_id=e.entity_id WHERE e.entity_type='personal_todo' AND e.event_type='todo_reminder_fired'").get()?.n);
    const probe = () => cdp.evalJs<Probe>("window.observed");
    const detail = (watchId: string) => api<Page>("/watch/detail", { watchId });
    const list = async () => (await api<{ watches: Page["watch"][] }>("/watch/list", {})).watches;
    const calls = async () => (await fake.stats()).totalPhysicalRequests;
    async function snap(stage: string, reveal: string) {
      console.log("Follow browser: " + stage);
      await see(reveal);
      // Preserve the real M2 acknowledgement, then wait for its natural expiry.
      await cdp.waitFor("!document.querySelector('[data-toast]')");
      for (const width of [1280, 390] as const) {
        const height = width === 390 ? 844 : 800;
        await ui.viewport(width);
        for (const mode of ["light", "dark"]) {
          await cdp.evalJs("window.aegisTheme.set(" + JSON.stringify(mode) + ")");
          const target = "document.querySelector(" + JSON.stringify(reveal) + ")";
          await cdp.evalJs(target + ".scrollIntoView({ block:'center', behavior:'instant' })");
          const name = [stage, width + "x" + height, mode].join("-");
          const state = await captureConsole(cdp, process.env.FOLLOW_SCREENSHOTS, name);
          assert.deepEqual(state.viewport, [width, height]);
          assert.equal(await cdp.evalJs("!!document.querySelector('[data-toast]')"), false, "stale toast: " + name);
          assert.equal(state.theme, mode);
          assert.equal(await cdp.evalJs("((r) => r.width>0 && r.height>0 && r.bottom>0 && r.top < innerHeight)(" +
            target + ".getBoundingClientRect())"), true, "not visible: " + name);
          assert.equal(await cdp.evalJs("[...document.querySelectorAll(" +
            "'.watch-dialog,.research-scroll,[data-watch-panel],.research-content,.watch-header,.watch-section,.watch-comparison,.watch-record'" +
            ")].every(p=>p.scrollWidth<=p.clientWidth)"), true, "inner overflow: " + name);
          frames.add(name);
        }
      }
      await ui.viewport(1280);
    }
    async function navigateToAction(name: string) {
      const focused = "document.activeElement?.matches('[data-action=" + name + "]')";
      for (let n = 0; n < 80 && !await cdp.evalJs(focused); n++) await key("Tab", 9);
      assert.equal(await cdp.evalJs(focused), true, "keyboard navigation to " + name);
      await key("Enter", 13);
    }
    async function fill(field: string, value: string) {
      const selector = "[data-watch-" + field + "]";
      await click(selector);
      await cdp.evalJs("document.querySelector('" + selector + "').select()");
      await cdp.send("Input.insertText", { text: value });
      assert.equal(await cdp.evalJs("document.querySelector('" + selector + "').value"), value);
    }
    async function setRule(advice: boolean) {
      await see("[data-watch-fields]");
      await cdp.waitFor("document.activeElement.matches('[data-watch-url]')");
      assert.equal(await cdp.evalJs("document.querySelector('[data-watch-advice]').checked"), false);
      await fill("url", url);
      await fill("metric", "CPU");
      await fill("threshold", "4");
      await fill("unit", "核");
      await fill("interval", "1");
      if (advice) await click("[data-watch-advice]");
      if (!advice) {
        await fill("url", "http://127.0.0.1:1/");
        await act("review-watch");
        await cdp.waitFor("document.body.innerText.includes('不能使用本机、内网或保留地址')");
        await fill("url", url);
      }
      await act("review-watch");
      await see("[data-watch-review]");
      await cdp.waitFor("document.activeElement.matches('[data-watch-review] h3')");
      const review = await text("[data-watch-review]");
      notice(review);
      for (const part of [url, "Cobalt 3.7", "Linux", "CPU 至少 4 核", "1 分钟",
        advice ? "单次预留 ¥0.00072" : "不调用模型", advice ? "尚未验证" : "当时采纳的结论"]) {
        assert.ok(review.includes(part), "missing confirmation: " + part);
      }
      if (advice) assert.ok(review.includes("不会发送原问题、决定或条件"));
    }
    async function cancel() {
      const prior = await text("[data-watch-source]");
      notice(prior);
      assert.ok(prior.includes("每 1 分钟检查一次"));
      const method = watchCancels ? "Router" : "仅本机规则核对";
      assert.ok(prior.includes(method));
      await act("watch-cancel");
      assert.equal((await probe()).cancels, watchCancels);
      await act("watch-confirm-cancel");
      await see("[data-watch-detail=cancelled]");
      const historical = await text("[data-watch-source]");
      assert.ok(historical.includes("原检查间隔：1 分钟（已停止）") && historical.includes("原方式：" + method) &&
        !historical.includes("每 1 分钟检查一次"), "a cancelled watch must describe the schedule and method as historical");
      assert.equal(await cdp.evalJs("!!document.querySelector('[data-action=watch-check],[data-action=watch-revise]')"), false);
      assert.equal((await probe()).cancels, ++watchCancels);
    }
    async function locate(seq: number, quote: string) {
      const row = '[data-watch-seq="' + seq + '"]';
      await click(row + " summary");
      await click(row + " [data-action=watch-locate]");
      await see(row + " [data-watch-quote]");
      const body = await text(row + " [data-watch-quote]");
      assert.ok(body.includes(quote) && body.includes("UTF-8 字节 [0, " + Buffer.byteLength(quote) + ")"));
    }
    const noPersist = async (markers: string[]) => {
      assert.equal(await cdp.evalJs(`(async()=>{
        const values=[location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)];
        for(const name of await caches.keys()) {
          const entries=await (await caches.open(name)).keys();
          if(entries.some(entry=>new URL(entry.url).pathname.startsWith('/api/'))) return false;
        }
        return !values.some(value=>${JSON.stringify(markers)}.some(marker=>value.includes(marker)));
      })()`), true);
    };

    await click("[data-nav-view=workspace]");
    await see("[data-action=open-watch]");
    await navigateToAction("open-watch");
    await snap("empty", "[data-watch-empty]");
    await act("watch-back");
    await cdp.waitFor("document.activeElement.matches('[data-action=open-watch]')");
    assert.equal(count("watches"), 0);

    // Prepare through the normal capture/compile and research endpoints.
    // Use host time, not browser wall time, for the controlled M3 deadline.
    await fake.queue({ scripts: [model({ ...triage("skim"), takeaways: [statement] })] });
    const capture = await api<{ items: { id: string }[] }>("/cognitive/capture-batch", { text: statement });
    const itemId = capture.items[0]!.id;
    const ready = () => eventually(async () => {
      const { item } = await api<{ item: { status: string; compileRequested: boolean; rawPath: string; source: string } }>(
        "/cognitive/items/" + itemId);
      assert.notEqual(item.status, "FAILED");
      return item.status === "READY" && !item.compileRequested && item;
    });
    const raw = await ready();
    assert.ok(raw.source.includes(statement));
    await fake.queue({ scripts: [model({ tool: "finish", gap: true })] });
    const created = await api<{ task: ReportTask }>("/research/create", {
      receipt: randomUUID(), entry: "selection", itemIds: [itemId], pages: [], extraPages: [], urls: [], question,
      maxTools: 3, maxModels: 3, maxCostMu: 20_000, deadlineAt: now + 300_000, tools: ["locate"],
      slotName: "router", provider: "fake-local", modelId: router,
    });
    const { taskId, revision } = created.task;
    const study = await eventually(async () => {
      const { task } = await api<{ task: ReportTask }>("/research/detail", { taskId, revision });
      if (task.status === "queued" || task.status === "running") return false;
      assert.equal(task.status, "partial");
      return task;
    });
    const gapIndex = study.report.nextChecks.indexOf(gap);
    assert.ok(gapIndex >= 0);
    await fake.queue({ scripts: [model({ content: "# Cobalt\n" + statement + "\n", summary: "Cobalt 支持范围" }, worker)] });
    await api("/cognitive/items/" + itemId + "/compile-wiki", {});
    await ready();
    const proposals = async () => (await api<{ proposals: ScriptedProposal[] }>("/wiki/proposals")).proposals;
    const proposal = await eventually(async () => (await proposals()).find(row => row.originId === itemId));
    assert.equal(proposal.status, "PENDING");
    await click("[data-nav-view=approvals]");
    // The tab mounts before the pending list arrives and its badge changes
    // the hit target. Verify this fixture's count before the one real click.
    await cdp.waitFor(`document.querySelector('[data-inbox-tab=proposals] .inbox-tab-count')?.textContent === '1'`);
    await click("[data-inbox-tab=proposals]");
    await see('[data-inbox-tab=proposals][aria-selected=true]');
    await click('[data-wiki-proposal="' + proposal.id + '"]');
    assert.equal(await cdp.evalJs("!!document.querySelector('[data-action=watch-proposal]')"), false);
    await act("review-wiki-proposal");
    await see("[data-wiki-evidence]");
    await click("[data-action=apply-wiki-proposal]:enabled");
    await eventually(async () => (await proposals()).find(row => row.id === proposal.id)?.status === "APPLIED");
    const saved = readFileSync(join(vault, proposal.path), "utf8");
    assert.ok(saved.includes(statement));
    await see("[data-action=watch-proposal]");
    assert.equal(count("watches"), 0);
    assert.equal(reads.length, 0);
    assert.equal(await calls(), 3);

    // A control with DOM focus below a scroll pane or behind the
    // confirmation footer is not usable with a keyboard. Re-open the same
    // proposal at the 200% layout and two short viewports. Never submit.
    async function focusVisible(width: number, height: number, which: 0 | 1) {
      const selector = which === 0 ? "[data-action=select-watch-claim]" : "[data-watch-url]";
      await cdp.waitFor("document.activeElement.matches(" + JSON.stringify(selector) + ")");
      await paint();
      const [top, y, bottom, end, hit] = await cdp.evalJs<[number, number, number, number, boolean]>(`(() => {
        const el = document.activeElement;
        const clip = el.closest(".research-scroll").getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return [clip.top, box.top, box.bottom, clip.bottom, el.contains(target)];
      })()`);
      focusBounds.push([width, height, which, top, y, bottom, end]);
      if (hit && top >= 0 && y >= top && bottom > y && bottom <= end && end <= height) focusInView++;
    }
    for (const [width, height] of [[640, 400], [320, 480], [640, 320]] as const) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await paint();
      await act("watch-proposal");
      await focusVisible(width, height, 0);
      await key("Enter", 13);
      await focusVisible(width, height, 1);
      await key("Escape", 27);
      await cdp.waitFor("!document.querySelector('[data-watch-composer]')");
      await cdp.waitFor("document.activeElement.matches('[data-action=watch-proposal]')");
      await ui.viewport(1280);
      await paint();
    }
    assert.equal((await probe()).creates, 0);
    assert.equal((await probe()).streams, 1);
    assert.equal(count("watches"), 0);
    assert.equal(reads.length, 0);

    console.log("Follow browser: opt-in");
    await act("watch-proposal");
    await see("[data-watch-choices] [data-action=select-watch-claim]");
    await key("Escape", 27);
    await cdp.waitFor("!document.querySelector('[data-watch-composer]')");
    await cdp.waitFor("document.activeElement.matches('[data-action=watch-proposal]')");
    await act("watch-proposal");
    await click('[data-action=select-watch-claim][aria-label*="Cobalt 3.7"]');
    await setRule(false);
    await snap("confirm", "[data-watch-review] h3");
    assert.equal(count("watches"), 0);
    assert.equal(reads.length, 0);
    await cdp.evalJs("window.observed.drop=true");
    await act("confirm-watch");
    await see("[data-watch-state=new]");
    assert.equal(count("watches"), 1);
    assert.equal(reads.length, 0);
    watchReceipts = (await probe()).receipts;
    assert.equal(watchReceipts, 1);
    assert.equal((await probe()).creates, 1);
    const wikiId = (await list())[0]!.watchId;
    const initial = (await detail(wikiId)).watch;
    assert.ok(Number.isSafeInteger(initial.decision.checkedAt) && initial.decision.checkedAt <= now);
    assert.deepEqual(initial.rule, rule);
    assert.equal(initial.url, url);
    assert.equal(initial.origin.kind, "wiki");
    assert.equal(initial.quoteTarget, null);
    assert.equal(initial.latest, null);
    await noPersist([url, wikiId, proposal.id, itemId, statement, question]);

    async function observe(seq: number, trigger: "manual" | "scheduled", outcome: string, value: number | null,
      notification = false) {
      if (trigger === "manual") await click("[data-action=watch-check]:enabled");
      else await fixture.tick(now += 61_000);
      await see('[data-watch-seq="' + seq + '"]');
      await see('[data-watch-state="' + outcome + '"]');
      const row = (await detail(wikiId)).history[0]!;
      assert.equal(row.seq, seq);
      assert.equal(row.trigger, trigger);
      assert.equal(row.outcome, outcome);
      assert.equal(row.assessment.value, value);
      assert.equal(row.notified, notification);
      assert.equal(row.ruleVersion, seq >= 6 ? 2 : 1);
      assert.deepEqual(row.cost, { requests: 0, settledMu: 0, heldMu: 0, conservativeMu: 0, unresolved: 0 });
      assert.equal(count("watch_reminders"), seq >= 4 ? 1 : 0);
      assert.equal(count("watch_checks"), seq);
      assert.equal(reads.length, seq);
      return row;
    }
    const baseline = await observe(1, "manual", "baseline", 2);
    assert.equal(baseline.assessment.status, "unmet");
    assert.equal(baseline.previousVersionId, null);
    assert.ok(baseline.versionId);
    await snap("baseline", "[data-watch-state=baseline]");
    await see("[data-action=watch-check]:disabled");

    // A disconnect must retire the editor AND cached evidence; reconnect
    // reads the original task without mutating or adding another SSE.
    await act("watch-revise");
    await see("[data-watch-fields]");
    await cdp.send("Network.enable");
    const offline = (flag: boolean) => cdp.send("Network.emulateNetworkConditions",
      { offline: flag, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    try {
      await offline(true);
      await cdp.waitFor("!navigator.onLine");
      await see("[data-watch-panel] [role=alert]");
      await paint();
      assert.equal(await cdp.evalJs("!!document.querySelector('[data-watch-detail],[data-watch-composer]')"), false);
      const body = await text("[data-watch-panel]");
      assert.ok(!body.includes(statement) && !body.includes(url));
    } finally { await offline(false); await cdp.waitFor("navigator.onLine"); }
    await see("[data-watch-state=baseline]");
    assert.equal((await probe()).streams, 1);
    assert.equal(reads.length, 1);

    const unchanged = await observe(2, "scheduled", "unchanged", 2);
    assert.equal(unchanged.versionId, baseline.versionId);
    page = A + "\n仅改页尾排版，不改变 CPU 原话或其含义。";
    const unrelated = await observe(3, "scheduled", "unmet", 2);
    assert.notEqual(unrelated.versionId, baseline.versionId);
    page = B;
    const change = await observe(4, "scheduled", "met", 4, true);
    assert.equal(change.previousVersionId, unrelated.versionId);
    assert.equal(change.assessment.quote, B);
    const comparison = await text("[data-watch-comparison]");
    assert.ok(comparison.includes(A) && comparison.includes(B));
    await snap("change", "[data-watch-comparison]");
    const repeated = await observe(5, "scheduled", "unchanged", 4);
    assert.equal(repeated.versionId, change.versionId);
    assert.equal(repeated.notified, false);
    await click("[data-watch-basis-quotes] summary");
    assert.ok((await text("[data-watch-basis-quotes]")).includes(statement));
    await locate(1, A);
    await locate(4, B);
    await snap("history", '[data-watch-seq="4"] [data-watch-quote]');
    await noPersist([url, wikiId, question, statement, A, B, change.versionId!]);

    // Wait for the existing poller, not just creation of a future todo.
    await eventually(async () => delivered() === 1, 45_000);
    assert.equal((await detail(wikiId)).history.find(row => row.seq === 4)?.delivered, true);
    assert.ok(change.todoId);
    await click("[data-nav-view=approvals]");
    await see('[data-todo-reminder="' + change.todoId + '"]');
    const reminder = await text("[data-todo-reminder]");
    assert.ok(reminder.includes("复验") && !reminder.includes(url) && !reminder.includes("Cobalt"));
    const reminderSelector = '[data-todo-reminder="' + change.todoId + '"]';
    const rowSelector = '[data-todo-row="' + change.todoId + '"]';
    const hint = "关注编号 " + wikiId.slice(-8) + " · 第 4 次";
    await click("[data-inbox-tab=todos]");
    for (const selector of [reminderSelector, ".inbox-detail-article " + rowSelector]) {
      await see(selector);
      const content = await text(selector);
      assert.ok(!content.includes(url) && !content.includes("Cobalt") && !content.includes(wikiId));
      if (content.includes(hint)) watchHints++;
    }
    await click("[data-nav-view=workspace]");
    await act("open-watch");
    await click("[data-watch-row=active]");
    await act("watch-revise");
    await see("[data-watch-fields]");
    await click("[data-watch-metric]");
    await key("Tab", 9);
    await cdp.waitFor("document.activeElement.matches('[data-watch-operator]')");
    await key("ArrowDown", 40);
    assert.equal(await cdp.evalJs("document.querySelector('[data-watch-operator]').value"), "gt");
    await act("review-watch");
    await see("[data-watch-review]");
    assert.ok((await text("[data-watch-review]")).includes("CPU 大于 4 核"));
    notice(await text("[data-watch-review]"));
    await act("confirm-watch");
    await see("[data-watch-state=changed]");
    const revised = (await detail(wikiId)).watch;
    assert.deepEqual(revised.rule, { ...rule, operator: "gt" });
    assert.equal(revised.ruleVersion, 2);
    const strict = await observe(6, "manual", "unmet", 4);
    assert.equal(strict.versionId, change.versionId);
    assert.equal(strict.assessment.status, "unmet");
    page = null;
    const failed = await observe(7, "scheduled", "unknown", null);
    assert.equal(failed.assessment.reason, "url_unavailable");
    assert.ok((await text("[data-watch-comparison]")).includes("本次无法读取指定网页"));
    await locate(4, B);
    assert.equal(reads.length, 7);
    await cancel();
    await snap("cancelled", "[data-watch-state=unknown]");
    await fixture.tick(now += 61_000);
    assert.equal(reads.length, 7);
    assert.equal((await detail(wikiId)).watch.active, false);
    assert.equal(await calls(), 3);

    console.log("Follow browser: pending research premise");
    await act("watch-back");
    await act("watch-back");
    await act("open-research");
    await click("[data-research-row=partial]");
    await see("[data-research-report]");
    const entry = '[data-watch-gap="' + gapIndex + '"]';
    assert.ok((await text("[data-research-report]")).includes(gap));
    assert.equal(count("watches"), 1);
    await click(entry);
    await see("[data-watch-document-subject]");
    await fill("document-subject", "Atlas");
    await fill("metric", "Cobalt");
    await fill("unit", "版");
    await fill("threshold", "3.10");
    await fill("url", url);
    await act("review-watch");
    await see("[data-watch-review]");
    assert.match(await text("[data-watch-review]"), /Atlas 要求的最低版本/u);
    await click(".watch-dialog footer button:first-child");
    await click("[data-watch-document-subject]");
    await cdp.evalJs("document.querySelector('[data-watch-document-subject]').select()");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", windowsVirtualKeyCode: 8 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", windowsVirtualKeyCode: 8 });
    await click("[data-watch-url]");
    await setRule(true);
    await snap("gap", "[data-watch-review] h3");
    await act("confirm-watch");
    await see("[data-watch-state=new]");
    assert.equal(count("watches"), 2);
    assert.equal(reads.length, 7);
    const secondId = (await list()).find(row => row.watchId !== wikiId)!.watchId;
    const second = (await detail(secondId)).watch;
    assert.deepEqual(second.origin, { kind: "research", taskId, revision, gapIndex });
    assert.equal(second.quoteTarget?.reserveMu, 100);
    page = noUnit;
    await fake.queue({ scripts: [model({ evidenceQuote: noUnit })] });
    await act("watch-check");
    await see("[data-watch-state=unknown]");
    const ambiguous = (await detail(secondId)).history[0]!;
    assert.equal(ambiguous.outcome, "unknown");
    assert.equal(ambiguous.notified, false);
    assert.equal(ambiguous.assessment.value, null);
    assert.deepEqual(ambiguous.cost, { requests: 1, settledMu: 60, heldMu: 0, conservativeMu: 0, unresolved: 0 });
    await click("[data-watch-seq] summary");
    assert.ok((await text("[data-watch-cost]")).includes("结算 ¥0.000432"));
    await cancel();
    await fixture.tick(now += 61_000);
    assert.equal(await calls(), 4);
    assert.equal(count("watches"), 2);
    assert.equal(count("wiki_all_proposals"), 1);
    assert.deepEqual(reads, Array(8).fill("GET " + source));
    assert.equal(readFileSync(join(vault, proposal.path), "utf8"), saved);
    assert.equal(readFileSync(join(vault, raw.rawPath, "source.md"), "utf8"), raw.source);
    const received = await probe();
    assert.equal(received.unsafe, false);
    assert.equal(received.creates, 2);
    assert.equal(received.receipts, 1);
    assert.equal(received.streams, 1);
    assert.equal(received.revisions, 1);
    assert.equal(received.checks, 3);
    assert.equal(received.locates, 3);
    await noPersist([secondId, taskId, statement, gap, question, url]);

    // Reload from host state. No reopened tab may resubscribe or rerun.
    await ui.clean();
    await cdp.send("Page.reload", { ignoreCache: true });
    await see("[data-watch-detail]");
    await act("watch-back");
    await see("[data-watch-row]");
    await act("watch-back");
    await see("[data-action=open-watch]");
    // A fresh mobile visit is observation only. Use trusted touch input
    // at the real hit target and restore focus to each original opener.
    async function tap(selector: string) {
      await see(selector);
      await cdp.evalJs("document.querySelector(" + JSON.stringify(selector) + ").scrollIntoView({block:'center',behavior:'instant'})");
      await paint();
      const point = await cdp.waitFor<{ x: number; y: number; width: number; height: number }>(`(() => {
        const node = document.querySelector(${JSON.stringify(selector)});
        if (!node) return false;
        const {left,top,width,height} = node.getBoundingClientRect();
        const x = left + width/2, y = top + height/2;
        return node.contains(document.elementFromPoint(x,y)) && {x,y,width,height};
      })()`);
      assert.ok(point.width >= 44 && point.height >= 44, "mobile target " + selector);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: point.x, y: point.y }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await ui.viewport(390);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await tap("[data-action=open-watch]");
      await tap("[data-watch-origin=wiki][data-watch-row=cancelled]");
      await see("[data-watch-detail=cancelled]");
      await tap("[data-action=watch-back]");
      await cdp.waitFor("document.activeElement.matches('[data-watch-origin=wiki][data-watch-row=cancelled]')");
      await tap("[data-action=watch-back]");
      await cdp.waitFor("document.activeElement.matches('[data-action=open-watch]')");
      assert.equal((await probe()).streams, 1);
    } finally {
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
      await ui.viewport(1280);
    }

    await act("open-watch");
    await click("[data-watch-origin=wiki][data-watch-row=cancelled]");
    await see("[data-watch-detail=cancelled]");
    await locate(4, B);
    // Keep a second, independently signed-in profile on a live editor.
    // Its single event stream and the host's real filtered list must both
    // retire the lost watch, without a write or a whole-page reload.
    const inbox = await openInboxObserver(fixture.origin, observer);
    try {
      await inbox.click("[data-nav-view=approvals]");
      await inbox.see(reminderSelector);
      await inbox.click("[data-inbox-tab=todos]");
      await inbox.click(".inbox-detail-article " + rowSelector + " [data-action=edit-todo]");
      await inbox.cdp.waitFor("document.querySelector('.inbox-detail-article [data-todo-title-input]').value === '关注的前提有变化，请复验'");
      const todoReads = await inbox.cdp.evalJs<number>("window.observed.todoReads");
      const access = db.prepare("UPDATE scopes SET cancelled=? WHERE scope_id=?");
      try {
        access.run(1, owner.scopeId);
        await see("[data-watch-panel] [role=alert]");
        const hidden = await text("[data-watch-panel]");
        for (const value of [url, A, B, statement, wikiId, change.versionId!, "Cobalt", question]) assert.ok(!hidden.includes(value));
        assert.equal(await cdp.evalJs("!!document.querySelector('[data-watch-detail],[data-watch-quote],[data-watch-history]')"), false);
        await snap("unavailable", "[data-watch-panel] [role=alert]");
        await inbox.cdp.waitFor("!document.querySelector(" + JSON.stringify(reminderSelector) + ")");
        watchRetired++;
        await inbox.cdp.waitFor("window.observed.todoReads > " + todoReads);
        await inbox.cdp.waitFor("!document.querySelector(" + JSON.stringify(rowSelector) + ")");
        watchRetired++;
        await inbox.cdp.waitFor(`(() => {
          const fields = [...document.querySelectorAll("[data-todo-title-input]")];
          return fields.length && fields.every(field => field.value === "") &&
            [...document.querySelectorAll("[data-action=add-todo]")].every(button => button.textContent.trim() === "添加待办") &&
            !document.body.textContent.includes(${JSON.stringify(hint)}) && !document.body.textContent.includes("关注的前提有变化，请复验");
        })()`);
        watchRetired++;
        const state = await inbox.cdp.evalJs<Probe>("window.observed");
        assert.equal(state.streams, 1);
        assert.equal(state.todoWrites + state.creates + state.revisions + state.checks + state.cancels, 0);
        assert.equal(state.unsafe, false);
        await inbox.clean();
      } finally { access.run(0, owner.scopeId); }
    } finally { await inbox.close(); }
    // An old error is not proof of a fresh denial. Require an actual
    // response after re-grant and never expose the retired projection.
    const prior = (await probe()).details;
    await act("watch-refresh");
    await cdp.waitFor("window.observed.details>" + prior);
    assert.equal((await probe()).detailStatus, 404);
    await paint();
    await see("[data-watch-panel] [role=alert]");
    const hiddenAgain = await text("[data-watch-panel]");
    for (const value of [url, A, B, statement, wikiId, change.versionId!, "Cobalt", question]) assert.ok(!hiddenAgain.includes(value));
    assert.equal(await cdp.evalJs("!!document.querySelector('[data-watch-detail],[data-watch-quote],[data-watch-history]')"), false);
    assert.equal((await probe()).creates, 0);
    assert.equal((await probe()).checks, 0);
    assert.equal(reads.length, 8);
    watchChecks = count("watch_checks");
    watchReminders = count("watch_reminders");
    watchDelivered = delivered();
    assert.deepEqual([frames.size, watchChecks, watchReminders, watchDelivered, watchCancels], [32, 8, 1, 1, 2]);
    assert.deepEqual([watchHints, watchRetired], [2, 3]);
    assert.deepEqual([nightNotices, focusInView, focusBounds.length], [5, 6, 6]);
  });
  console.log(JSON.stringify({ status: "PASS", browser, wikiWatches: 1, researchWatches: 1,
    watchScreens: frames.size, watchChecks, watchReminders, watchDelivered, watchReceipts, watchCancels,
    nightNotices, focusInView, focusBounds, watchHints, watchRetired }));
} finally {
  server.closeAllConnections();
  server.close();
}
