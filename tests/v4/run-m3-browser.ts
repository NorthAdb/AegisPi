import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeModelServer } from "../fakes/client.ts";
import { captureConsole, clickConsole, watchConsole } from "../stage3/elanor-browser-evidence.ts";
import { eventually, openCognitiveFixture, owner, router, tokens, triage } from "../v3/cognitive-fixture.ts";
import { launchReliableHeadlessBrowser, rmDirWithRetry, type MinimalCdpClient } from "../week2/cli-helpers.ts";

// Independent input data. Only the model is scripted; the production SPA,
// HTTP service, Pi loop, ledger, Vault and browser stay on their normal paths.
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-m3-browser-")));
const vault = path.join(root, "Vault");
const dataDir = path.join(root, "host");
const topics = path.join(vault, "wiki/topics");
mkdirSync(topics, { recursive: true });
const fake = await startFakeModelServer(path.join(root, "model"));
let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
const samples = [
  { subject: "Quartz", platform: "Linux", environment: "Linux x64", project: "q", version: "2.0", previous: "1.0",
    question: "Quartz 2.0 适合当前项目吗，能否移除 Linux 兼容性提醒？", tools: 6, cost: 20000,
    old: ["89abcde", "smoke-A", "2026-10-01"], current: ["1234abc", "smoke-B", "2026-11-01"] },
  { subject: "Maple", platform: "Windows", environment: "Windows arm64", project: "m", version: "4.2", previous: "4.1",
    question: "Maple 4.2 在当前项目的 Windows arm64 上验证过吗？", tools: 5, cost: 17000,
    old: ["98abcde", "case-C", "2026-09-01"], current: ["4234abc", "case-D", "2026-11-02"] },
] as const;
type Sample = typeof samples[number];
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const statement = (row: Sample, version: string) => row.subject + " " + version + " supports " + row.platform + ".";
const archive = (row: Sample) => row.environment.endsWith("arm64")
  ? row.subject + " " + row.version + " supports Windows arm64." : statement(row, row.version);
function original(row: Sample, version: string, [commit, input, date]: readonly string[]) {
  const claim = statement(row, version);
  return "project-test: " + JSON.stringify({
    subject: row.subject, platform: row.platform, environment: row.environment, project: row.project,
    version, claim, commit, inputSha256: digest(input!), time: date + "T00:00:00Z", command: "npm test",
    exitCode: "0", result: claim, resultSha256: digest(claim),
  });
}
const roles = { old: "旧版实测", current: "新版实测", decision: "兼容性提醒" } as const;
type Role = keyof typeof roles;
const title = (row: Sample, role: Role) => row.subject + " · " + roles[role];
function prepareWiki(row: Sample) {
  const pages = {
    old: original(row, row.previous, row.old), current: original(row, row.version, row.current),
    decision: "personal-decision: " + JSON.stringify({ subject: row.subject, claim: "Retain the compatibility notice.",
      actor: "Operator", constraint: row.environment, time: "2026-11-01T01:00:00Z",
      reason: "Check the supported environment", reviewAt: "2030-01-01T00:00:00Z" }),
  };
  for (const role of Object.keys(pages) as Role[]) {
    writeFileSync(path.join(topics, row.subject + "-" + role + ".md"), "# " + title(row, role) + "\n" + pages[role] + "\n");
  }
}
function frozenVault() {
  return readdirSync(vault, { recursive: true, withFileTypes: true }).filter(file => file.isFile()).map(file => {
    const name = path.join(file.parentPath, file.name);
    return [path.relative(vault, name), createHash("sha256").update(readFileSync(name)).digest("hex")].join(":");
  }).sort();
}

const model = (value: unknown, barrier?: string) => ({
  modelId: router, kind: barrier ? "hold_then_text" as const : "text" as const,
  ...(barrier ? { holdBarrierKey: barrier } : {}), text: JSON.stringify(value),
});
const finish = { tool: "finish", gap: false };
let cdp!: MinimalCdpClient; // Bound by login() for each fresh browser.
const see = (selector: string) => cdp.waitFor("Boolean(document.querySelector(" + JSON.stringify(selector) + "))");
// Let responsive navigation and restored scroll positions settle before using
// physical coordinates. Never retry a control that may already have committed.
const painted = () => cdp.evalJs("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
async function click(selector: string) {
  await painted();
  await clickConsole(cdp, selector);
  await painted();
}
const content = (selector: string) => cdp.evalJs<string>("document.querySelector(" + JSON.stringify(selector) + ").innerText");
const act = (name: string) => click("[data-action=" + name + "]");
async function viewport(width: number, height: number) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  await painted();
}
// A PNG of missing-glyph boxes can have perfect dimensions and zero
// overflow. Inspect the visible title's rendered font runs, then compare
// independent glyph masks using its computed face, weight and size.
async function titleGlyphs(viewportWidth: number) {
  const selector = "[data-research-panel] h1";
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
  const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { fonts } = await cdp.send<{ fonts: { glyphCount: number }[] }>("CSS.getPlatformFontsForNode", { nodeId });
  const platformGlyphs = fonts.reduce((count, font) => count + font.glyphCount, 0);
  const masks = await cdp.evalJs<{ expectedGlyphs: number; inkGlyphs: number; distinctGlyphs: number }>(`(() => {
    const heading = document.querySelector("${selector}");
    const face = getComputedStyle(heading);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.font = [face.fontStyle, face.fontWeight, face.fontSize, face.fontFamily].join(" ");
    const glyphs = Array.from(new Set(heading.innerText.trim()));
    const ink = [];
    for (const glyph of glyphs) {
      ctx.clearRect(0, 0, 96, 96);
      ctx.fillText(glyph, 8, 64);
      const pixels = ctx.getImageData(0, 0, 96, 96).data;
      const mask = [];
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] >= 128) mask.push(i);
      if (mask.length) ink.push(mask.join(","));
    }
    return { expectedGlyphs: glyphs.length, inkGlyphs: ink.length, distinctGlyphs: new Set(ink).size };
  })()`);
  return { viewportWidth, platformGlyphs, ...masks };
}
const researchGlyphs: Awaited<ReturnType<typeof titleGlyphs>>[] = [];
const shots: string[] = [];
async function snap(stage: string, reveal?: string) {
  for (const [width, height] of [[1280, 800], [390, 844]] as const) {
    await viewport(width, height);
    for (const mode of ["light", "dark"]) {
      await cdp.evalJs("window.aegisTheme.set(" + JSON.stringify(mode) + ")");
      if (reveal) await cdp.evalJs("document.querySelector(" + JSON.stringify(reveal) + ").scrollIntoView({block:'center'})");
      const name = [stage, width + "x" + height, mode].join("-");
      const state = await captureConsole(cdp, process.env.M3_SCREENSHOTS, name);
      assert.deepEqual(state.viewport, [width, height]);
      assert.equal(state.theme, mode);
      assert.equal(await cdp.evalJs(`[...document.querySelectorAll(
        '.research-dialog,.research-scroll,.research-options,.research-task,.research-content,.research-list,.research-grid'
      )].every(panel => panel.scrollWidth <= panel.clientWidth)`), true, "inner overflow: " + name);
      if (stage === "empty") researchGlyphs.push(await titleGlyphs(width));
      shots.push(name);
    }
  }
  await viewport(1280, 800);
}
async function key(name: string, code: number) {
  const event = { key: name, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
  await cdp.send("Input.dispatchKeyEvent", { ...event, type: "keyDown", ...(name === "Enter" ? { text: "\r" } : {}) });
  await cdp.send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
}
async function login() {
  browser = await launchReliableHeadlessBrowser();
  cdp = browser.cdp;
  await viewport(1280, 800);
  await watchConsole(cdp);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    const nativeFetch = window.fetch.bind(window);
    window.observed = { creates: 0, receipts: 0, details: 0, drop: false, unsafe: false, streams: 0, lists: 0 };
    window.EventSource = class extends EventSource {
      constructor(url, options) {
        super(url, options);
        if (new URL(url, location.origin).pathname === "/api/events") window.observed.streams++;
      }
    };
    window.fetch = async (url, init) => {
      const addr = new URL(String(url), location.origin);
      const stats = window.observed;
      if (addr.pathname === "/api/conversations" && (!init?.method || init.method === "GET")) stats.lists++;
      if (addr.pathname === "/api/budget/summary" && stats.defer) {
        stats.defer = false;
        const previous = await nativeFetch(url, init);
        await previous.clone().arrayBuffer();
        await new Promise(release => { stats.release = release; });
        return previous;
      }
      if (!addr.pathname.startsWith("/api/v3/research/")) return nativeFetch(url, init);
      if (addr.origin !== location.origin || addr.search || addr.hash || init?.method !== "POST") stats.unsafe = true;
      if (addr.pathname.endsWith("/create")) stats.creates++;
      if (addr.pathname.endsWith("/receipt")) stats.receipts++;
      const response = await nativeFetch(url, init);
      if (addr.pathname.endsWith("/detail")) stats.details++;
      if (!response.headers.get("cache-control")?.includes("no-store")) stats.unsafe = true;
      if (stats.drop && addr.pathname.endsWith("/create") && response.ok) {
        stats.drop = false;
        await response.arrayBuffer();
        throw new TypeError("synthetic acknowledgement lost");
      }
      return response;
    };
  ` });
  await cdp.send("Page.navigate", { url: fixture!.origin });
  await click("[data-login-token]");
  await cdp.send("Input.insertText", { text: tokens.owner });
  await act("login");
  await see("[data-action=blank-research]");
  assert.equal(await cdp.evalJs("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
  assert.equal(await cdp.evalJs("new Set([...document.querySelectorAll('[data-nav-view]')].map(a=>a.dataset.navView)).size"), 4);
}
async function dismiss() {
  await key("Escape", 27);
  await cdp.waitFor("!document.querySelector('[data-research-composer]')");
}
async function keyboard() {
  for (let i = 0; i < 70; i++) {
    if (await cdp.evalJs("document.activeElement.matches('[data-action=blank-research]')")) break;
    await key("Tab", 9);
  }
  assert.equal(await cdp.evalJs("document.activeElement.matches('[data-action=blank-research]')"), true);
  await key("Enter", 13);
  await cdp.waitFor("document.activeElement.matches('[data-research-question]')");
  await snap("blank");
  const long = "请仅依据授权范围核对外部声明和已保存的项目验证记录并说明未核对的范围不得将旧版结论直接用于新版上";
  assert(Array.from(long).length === 48);
  await cdp.send("Input.insertText", { text: long });
  await act("review-research");
  await see("[data-research-review]");
  assert.match(await content("[data-research-review]"), /未选来源/u);
  await snap("no-sources");
  await dismiss();
  await cdp.waitFor("document.activeElement.matches('[data-action=blank-research]')");
  assert.equal(await cdp.evalJs("window.observed.creates"), 0);
}
async function number(field: string, value: number) {
  await cdp.evalJs(`(() => {
    const input = document.querySelector('[data-research-limit="${field}"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '${value}');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
}
const recordCount = () => Number(fixture!.host.govDb.prepare("SELECT count(*) AS n FROM research_tasks").get()?.n);
const proposals = () => Number(fixture!.host.govDb.prepare("SELECT count(*) AS n FROM wiki_all_proposals").get()?.n);
const physical = async () => (await fake.stats()).totalPhysicalRequests;
const records: Array<{ subjectIndex: number; entry: string; order: string; group: string; calls: number; status: string }> = [];

type Task = { taskId: string; revision: number; entry: string; status: string; reason: string; question: string;
  maxTools: number; maxCostMu: number; urls: string[]; pages: string[]; extraPages: string[]; itemIds: string[];
  usage: { models: number; tools: number; settledMu: number; remainingMu: number; heldMu: number; conservativeMu: number };
  report: { claims: { origin: string; appliesTo: { version: string; environment: string; commit: string } }[]; gaps: string[] } };
async function newest(): Promise<Task> {
  const key = fixture!.host.govDb.prepare(
    "SELECT task_id AS taskId,revision FROM research_tasks ORDER BY created_at DESC, revision DESC LIMIT 1").get();
  assert.ok(key);
  const result = await cdp.evalJs<{ ok: boolean; task: Task }>(`(async () => {
    const res = await fetch('/api/v3/research/detail', { method:'POST', headers:{'content-type':'application/json'},
      body: JSON.stringify(${JSON.stringify(key)}) });
    return res.json();
  })()`);
  assert.equal(result.ok, true);
  return result.task;
}

// A14: the sidebar summarizes the whole day, not the task shown in the
// panel. Read its source independently after each settled checkpoint. This
// isolated host has earlier captures/research but no other work in flight.
let sidebarChecks = 0;
async function expectSettledSidebar(releaseOlder = false) {
  const summary = await cdp.evalJs<{ settled: number; held: number; bound: number }>(`(async () => {
    const response = await fetch("/api/budget/summary", { cache: "no-store" });
    const data = await response.json();
    const prod = data.poolTotals.find(pool => pool.pool === "prod");
    return { settled: prod.settledMu, held: data.dayAccount.heldMu, bound: prod.chargedBoundMu };
  })()`);
  assert.ok(Number.isSafeInteger(summary.settled) && summary.settled >= 0);
  assert.equal(summary.held, 0);
  assert.equal(summary.bound, 0);
  const matches = `(() => {
    const bar = document.querySelector(".console-budget");
    const settled = bar?.querySelector("strong span[title]")?.title;
    const held = bar?.querySelector(".console-budget-row span[title]")?.title;
    return settled?.endsWith(" · ${summary.settled.toLocaleString("en-US")} μUSD") &&
      held?.endsWith(" · 0 μUSD") && !bar.querySelector("[data-sidebar-bound-mu]") &&
      bar.querySelector("progress")?.value === ${summary.settled};
  })()`;
  await cdp.waitFor(matches, 5_000);
  if (releaseOlder) {
    await cdp.evalJs("window.observed.release(); delete window.observed.release");
    await painted();
    assert.equal(await cdp.evalJs(matches), true, "older held summary replaced the settled balance");
  }
  sidebarChecks++;
}

// A15: complete existing matrix runs while the owner is typing in chat.
// Neither a delayed summary nor a missed event may require a view switch.
async function settleInChat(barrier: "older" | "disconnected") {
  assert.equal((await fake.waitBarrier(barrier)).arrived, true);
  await see("[data-research-status=running]");
  const older = barrier === "older";
  if (older) await cdp.evalJs("window.observed.defer = true");
  await click("[data-nav-view=chat]");
  if (older) await cdp.waitFor("!!window.observed.release");
  await see("[data-chat-input]:enabled");
  await click("[data-chat-input]");
  const draft = "仍在编辑的消息";
  await cdp.send("Input.insertText", { text: draft });
  await painted();
  const lists = await cdp.evalJs<number>("window.observed.lists");
  await cdp.send("Network.enable");
  const offline = (value: boolean) => cdp.send("Network.emulateNetworkConditions",
    { offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  try {
    if (!older) { await offline(true); await cdp.waitFor("!navigator.onLine"); }
    await fake.releaseBarrier(barrier);
    await eventually(async () => fixture!.host.govDb.prepare(
      "SELECT status FROM research_tasks ORDER BY created_at DESC LIMIT 1").get()?.status ===
      (older ? "completed" : "partial"));
  } finally { if (!older) { await offline(false); await cdp.waitFor("navigator.onLine"); } }
  await expectSettledSidebar(older);
  assert.equal(await cdp.evalJs("window.observed.streams"), 1);
  assert.equal(await cdp.evalJs("window.observed.lists"), lists);
  assert.equal(await cdp.evalJs("document.querySelector('[data-chat-input]').value"), draft);
  await cdp.evalJs("document.querySelector('[data-chat-input]').select()");
  await key("Backspace", 8);
  await cdp.waitFor("!document.querySelector('[data-chat-input]').value");
  await click("[data-nav-view=workspace]");
  await act("open-research");
  await click("[data-research-row]");
}

async function cleanBrowser(task: Task) {
  assert.equal(await cdp.evalJs(`(async () => {
    const values = [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)];
    for (const name of await caches.keys()) {
      const keys = await (await caches.open(name)).keys();
      if (keys.some(k => new URL(k.url).pathname.startsWith('/api/'))) return false;
    }
    return !window.observed.unsafe && !values.some(value => ${JSON.stringify([
      task.question, task.taskId, ...task.itemIds, ...task.pages, ...task.extraPages,
    ])}.some(marker => value.includes(marker)));
  })()`), true);
  assert.deepEqual(await cdp.evalJs("window.aegisUiIssues"), { consoleErrors: [], resizeObserver: [], csp: [], external: [] });
}

const refs = new Map<string, string>();
async function capture(row: Sample) {
  await fake.queue({ scripts: [model({ ...triage("skim"), takeaways: [archive(row)] })] });
  const itemId = await cdp.evalJs<string>(`(async () => {
    const res = await fetch('/api/v3/cognitive/capture-batch', {method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({ text: ${JSON.stringify(archive(row))} })});
    return (await res.json()).items[0].id;
  })()`);
  await eventually(async () => {
    const item = fixture!.host.govDb.prepare("SELECT status FROM cognitive_items WHERE item_id=?").get(itemId);
    assert.notEqual(item?.status, "FAILED");
    return item?.status === "READY";
  });
  refs.set(row.subject, itemId);
}
async function choose(row: Sample, entry: "selection" | "chat") {
  if (entry === "selection") {
    await click("[data-nav-view=approvals]");
    await click('[data-cognitive-item="' + refs.get(row.subject) + '"]');
    await see('[data-inbox-detail="' + refs.get(row.subject) + '"]');
    await act("item-research");
  } else {
    await click("[data-nav-view=chat]");
    await act("blank-research");
  }
  await cdp.waitFor("document.activeElement.matches('[data-research-question]')");
  assert.equal(await cdp.evalJs("document.querySelector('[data-research-tool=web]').checked"), false);
  assert.equal(await cdp.evalJs("document.querySelector('[data-research-question]').value"), "");
  await cdp.send("Input.insertText", { text: row.question });
  if (entry === "chat") {
    await act("pick-research-item");
    await click('[data-action=add-research-material][aria-label*="' + row.subject + '"]');
  }
  await number("tools", row.tools);
  if (row === samples[0] && entry === "selection") {
    await act("review-research");
    await see("[data-action=confirm-research]:enabled");
    await act("research-edit");
    await number("cost", 0.0000072);
    await act("review-research");
    await see("[data-action=confirm-research]:disabled");
    await act("research-minimum");
    await see("[data-action=confirm-research]:enabled");
    await act("research-edit");
  }
  await number("cost", row.cost * 7.2 / 1_000_000);
}
async function pages(row: Sample, rolesToAdd: Role[], supplementary = false) {
  await act("pick-research-page");
  for (const role of rolesToAdd) {
    const prefix = supplementary && role === "current" ? "允许补查 " : "选用 ";
    await click('[aria-label="' + prefix + title(row, role) + '"]');
  }
}

async function compare(row: Sample, entry: "selection" | "chat", reverse: boolean,
  group: "sufficient" | "lookup" | "gap") {
  const tag = [row.subject, entry, reverse ? "reversed" : "normal", group].join("/");
  console.log("M3 browser " + tag);
  const special = row === samples[0] && entry === "selection" && !reverse;
  const pause = special && group === "lookup";
  const close = row === samples[1] && entry === "chat" && reverse && group === "sufficient";
  const away = row === samples[0] && entry === "chat" && reverse;
  const barrier = away && group === "sufficient" ? "older" : away && group === "gap" ? "disconnected" : undefined;
  const count = recordCount();
  const requests = await physical();
  if (barrier === "older") {
    await click("[data-nav-view=chat]");
    await act("new-conversation");
    await see("[data-chat-input]:enabled");
  }
  const before = await cdp.evalJs<number>("window.observed.creates");
  await choose(row, entry);
  const selected: Role[] = ["old", "decision"];
  if (group !== "gap") selected.push("current");
  if (reverse) selected.reverse();
  await pages(row, selected, group === "lookup");
  if (group === "lookup") {
    const scope = await content("[data-materials] > .research-note");
    assert.match(scope, /归档资料和 Wiki 页.*补查页.*提交时在本地核验并冻结/u);
    assert.match(scope, /补查页正文仅在获准定位后用于模型分析和报告/u);
    assert.match(scope, /网页须另行授权，成功读取后才冻结/u);
  }
  await act("review-research");
  await see("[data-research-review]");
  const review = await content("[data-research-review]");
  assert.ok(review.includes(row.question) && review.includes(router) && review.includes("关闭"));
  assert.ok(review.includes("资料分析（cognitive）") && review.includes("不会新增授权"));
  assert.equal(recordCount(), count);
  if (special && group === "sufficient") {
    await snap("selection");
    await cdp.evalJs("window.observed.drop = true");
  }
  const scripts = group === "lookup"
    ? [model({ tool: "locate", index: 3 }, pause ? "pause" : undefined), model(finish)]
    : [model({ tool: "finish", gap: group === "gap" }, close ? "close" : barrier)];
  await fake.queue({ scripts });
  await act("confirm-research");
  if (barrier) await settleInChat(barrier);
  if (pause) {
    assert.equal((await fake.waitBarrier("pause")).arrived, true);
    await see("[data-research-status=running]");
    await snap("running");
    await act("pause-research");
    await cdp.waitFor("document.querySelector('[data-research-status]')?.innerText.includes('等待暂停')");
    await fake.releaseBarrier("pause");
    await see("[data-research-status=paused]");
    const paused = await newest();
    assert.equal(paused.usage.models, 1);
    assert.equal(paused.usage.settledMu, 60);
    await expectSettledSidebar();
    await snap("recovery");
    await act("resume-research");
  }
  if (close) {
    assert.equal((await fake.waitBarrier("close")).arrived, true);
    await see("[data-research-status=running]");
    await browser!.close();
    browser = undefined;
    await fake.releaseBarrier("close");
    await eventually(async () => fixture!.host.govDb.prepare(
      "SELECT status FROM research_tasks ORDER BY created_at DESC LIMIT 1").get()?.status === "completed");
    assert.equal(await physical(), requests + 1);
    await login();
    await click("[data-nav-view=workspace]");
    await act("open-research");
    await click("[data-research-row]");
  }
  const status = group === "gap" ? "partial" : "completed";
  await see("[data-research-status=" + status + "] [data-research-report]");
  const task = await newest();
  assert.equal(task.status, status);
  assert.equal(task.entry, entry);
  assert.equal(task.question, row.question);
  assert.deepEqual(task.urls, []);
  assert.deepEqual(task.itemIds, [refs.get(row.subject)]);
  const paths = (role: Role) => "wiki/topics/" + row.subject + "-" + role + ".md";
  assert.deepEqual(task.pages, selected.filter(role => role !== "current" || group === "sufficient").map(paths));
  assert.deepEqual(task.extraPages, group === "lookup" ? [paths("current")] : []);
  assert.equal(task.maxTools, row.tools);
  assert.equal(task.maxCostMu, row.cost);
  assert.equal(task.usage.tools, Number(group === "lookup"));
  assert.equal(task.usage.models, scripts.length);
  assert.equal(task.usage.settledMu, 60 * scripts.length);
  assert.equal(task.usage.remainingMu, row.cost - 60 * scripts.length);
  assert.equal(task.usage.heldMu + task.usage.conservativeMu, 0);
  assert.equal(await physical(), requests + scripts.length);
  assert.equal(recordCount(), count + 1);
  if (!close) assert.equal(await cdp.evalJs("window.observed.creates"), before + 1);
  assert.equal(proposals(), 0);
  const report = await content("[data-research-report]");
  assert.match(report, /只读报告/u);
  assert.match(report, /手动粘贴 · 未作项目验证/u);
  assert.ok(task.report.claims.some(c => c.origin === "external_claim"));
  assert.match(report, /个人判断/u);
  assert.match(await content("[data-report-summary]"), /结论摘要.*本次未执行项目命令/su);
  await click("[data-report-summary] button");
  await cdp.waitFor("document.activeElement.matches('[data-research-claim]')");
  assert.match(report, /项目实测记录/u);
  const headings = await cdp.evalJs<string[]>(`Array.from(document.querySelectorAll(
    "[data-research-claim] > .research-actions"), el => el.innerText)`);
  assert.equal(headings.filter(text => text.includes("项目实测记录")).length, group === "gap" ? 1 : 2);
  for (const text of headings) {
    assert.equal(text.includes("项目 " + row.project), text.includes("项目实测记录"), "Show project scope on verified headings only");
  }
  assert.ok(task.report.claims.some(c => c.origin === "personal_judgment"));
  assert.equal(await cdp.evalJs("document.querySelectorAll('[data-research-panel] [data-action*=wiki]').length"), 0);
  const measured = task.report.claims.filter(claim => claim.origin === "project_verified");
  assert.ok(measured.some(({ appliesTo: scope }) => scope.commit === row.old[0]));
  assert.equal(measured.some(({ appliesTo: scope }) => scope.version === row.version &&
    scope.environment === row.environment && scope.commit === row.current[0]), group !== "gap");
  if (group === "gap") {
    assert.ok(task.report.gaps.length > 0);
    assert.match(report, /缺少|待复验/u);
  } else {
    assert.ok(report.includes(row.environment));
  }
  await cleanBrowser(task);
  if (special) {
    await expectSettledSidebar();
    if (group === "sufficient") {
      assert.equal(await cdp.evalJs("window.observed.receipts"), 1);
      await snap("report");
      await act("research-locate");
      await see("[data-research-quote]");
      await click("[data-research-quote] summary");
      const quote = await content("[data-research-quote]");
      assert.ok(quote.includes(archive(row)) && quote.includes("UTF-8") && quote.includes("SHA-256"));
      await snap("evidence", "[data-research-quote]");
      await cleanBrowser(task);
    }
    if (group === "gap") await snap("partial");
  }
  records.push({ subjectIndex: samples.indexOf(row), entry, order: reverse ? "reversed" : "normal", group, calls: scripts.length, status });
}

async function historyPage() {
  const count = recordCount();
  assert.equal(count, 24);
  const rowCount = "document.querySelectorAll('[data-research-row]').length";
  await act("research-back");
  await see("[data-research-row]");
  assert.equal(await cdp.evalJs(rowCount), 20);
  await act("research-next");
  await cdp.waitFor(rowCount + " === 4");
  assert.equal(await cdp.evalJs("Boolean(document.querySelector('[data-action=research-next]'))"), false);
  await click("[data-research-row]");
  await see("[data-research-report]");
  await click("[data-research-status] details[data-question] > summary");
  assert.ok((await content("[data-research-status]")).includes(samples[0].question));
  await act("research-back");
  await cdp.waitFor("document.activeElement.matches('[data-research-row]')");
  assert.equal(await cdp.evalJs(rowCount), 4, "returning from an older task must keep the page");
  await act("research-prev");
  await cdp.waitFor(rowCount + " === 20");
  await click("[data-research-row]");
  await see("[data-research-report]");
  assert.ok((await content("[data-research-status]")).includes(samples[1].question));
  assert.equal(recordCount(), count);
}

async function offlineAndBack() {
  const count = recordCount();
  await viewport(390, 844);
  await act("research-back");
  await see("[data-research-row]");
  await click("[data-research-row]");
  await see("[data-research-report]");
  await act("research-back");
  await cdp.waitFor("document.activeElement.matches('[data-research-row]')");
  await key("Enter", 13);
  await see("[data-research-report]");
  await cdp.send("Network.enable");
  const online = (value: boolean) => cdp.send("Network.emulateNetworkConditions",
    { offline: !value, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  try {
    await online(false);
    await cdp.waitFor("!navigator.onLine && !document.querySelector('[data-research-report]')");
    await see("[data-research-panel] [role=alert]");
  } finally { await online(true); }
  await see("[data-research-report]");
  await viewport(1280, 800);
  assert.equal(recordCount(), count);

  // Reload the selected report from the host without issuing another request.
  await cdp.send("Page.reload", { ignoreCache: true });
  await see("[data-research-report]");
  await act("research-back");
  await click("[data-research-row]");
  await see("[data-research-report]");
  assert.equal(await cdp.evalJs("window.observed.creates"), 0);
  assert.equal(recordCount(), count);
}

async function revise() {
  const prior = await newest();
  assert.equal(prior.status, "partial");
  const count = recordCount();
  await act("revise-research");
  await see("[data-research-question]");
  assert.equal(await cdp.evalJs("document.querySelector('[data-research-question]').value"), prior.question);
  assert.equal(await cdp.evalJs("document.querySelector('[data-research-tool=web]').checked"), false);
  await pages(samples[1], ["current"]);
  await act("review-research");
  await see("[data-research-review]");
  assert.equal(recordCount(), count);
  await fake.queue({ scripts: [model(finish)] });
  await act("confirm-research");
  await see("[data-research-status=completed] [data-research-report]");
  const next = await newest();
  assert.equal(next.taskId, prior.taskId);
  assert.equal(next.revision, prior.revision + 1);
  assert.ok(next.report.claims.some(c => c.origin === "project_verified" && c.appliesTo.commit === samples[1].current[0]));
  assert.equal(recordCount(), count + 1);
  assert.equal(fixture!.host.govDb.prepare("SELECT status FROM research_tasks WHERE task_id=? AND revision=?")
    .get(prior.taskId, prior.revision)?.status, "partial");
  return next;
}

async function cancel() {
  await choose(samples[0], "chat");
  await act("review-research");
  await fake.queue({ scripts: [model(finish, "cancel")] });
  await act("confirm-research");
  assert.equal((await fake.waitBarrier("cancel")).arrived, true);
  await see("[data-research-status=running]");
  await act("cancel-research");
  await act("confirm-cancel-research");
  await eventually(async () => fixture!.host.govDb.prepare(
    "SELECT status FROM research_tasks ORDER BY created_at DESC LIMIT 1").get()?.status === "cancelled");
  await fake.releaseBarrier("cancel");
  await see("[data-research-status=cancelled]");
  assert.equal(await cdp.evalJs("Boolean(document.querySelector('[data-action=resume-research]'))"), false);
}
async function revoke(task: Task) {
  await act("research-locate");
  await see("[data-research-quote]");
  // The revision editor lives in its own portal. Losing the supporting
  // report must retire its prefilled question and titles without a click.
  const count = recordCount();
  await act("revise-research");
  await see("[data-research-question]");
  assert.equal(await cdp.evalJs("document.querySelector('[data-research-question]').value"), task.question);
  const access = fixture!.host.govDb.prepare("UPDATE scopes SET cancelled=? WHERE scope_id=?");
  try {
    access.run(1, owner.scopeId);
    await see("[data-research-panel] [role=alert]");
    await painted();
    assert.equal(await cdp.evalJs("document.querySelectorAll('[data-research-composer],[data-research-question]').length"),
      0, "A revision may not retain content after its source report is unavailable");
    assert.equal(recordCount(), count);
    await act("research-refresh");
    await see("[data-research-panel] [role=alert]");
    const body = await content("[data-research-panel]");
    assert.ok(!body.includes(task.question) && !body.includes(task.itemIds[0]!));
    assert.equal(await cdp.evalJs("document.querySelectorAll('[data-research-report],[data-research-status],[data-research-quote],[data-research-usage]').length"), 0);
    await snap("unavailable");
  } finally { access.run(0, owner.scopeId); }
  const replies = await cdp.evalJs<number>("window.observed.details");
  await act("research-refresh");
  await cdp.waitFor("window.observed.details > " + replies);
  await see("[data-research-panel] [role=alert]");
  assert.equal(await cdp.evalJs("Boolean(document.querySelector('[data-research-report],[data-research-composer]'))"), false);
  assert.equal(recordCount(), count);
  await cleanBrowser(task);
}

try {
  fixture = await openCognitiveFixture(dataDir, vault, fake.baseUrl);
  await login();
  await keyboard();
  await click("[data-nav-view=workspace]");
  await act("open-research");
  await see("[data-research-empty]");
  await snap("empty");
  await act("research-back");
  await cdp.waitFor("document.activeElement.matches('[data-action=open-research]')");
  assert.equal(recordCount(), 0);

  // Finish ordinary captures before adding any related Wiki files so the
  // unrelated indexing/triage pipeline cannot consume research scripts.
  for (const sample of samples) await capture(sample);
  for (const sample of samples) prepareWiki(sample);
  const disk = frozenVault();
  assert.equal(proposals(), 0);
  for (const sample of samples) for (const entry of ["selection", "chat"] as const) {
    for (const reverse of [false, true]) for (const group of ["sufficient", "lookup", "gap"] as const) {
      await compare(sample, entry, reverse, group);
    }
  }
  assert.equal(records.length, 24);
  assert.equal(sidebarChecks, 6);
  await historyPage();
  await offlineAndBack();
  const task = await revise();
  await cancel();
  const calls = await physical();
  await browser!.close();
  browser = undefined;
  await fixture.close();
  fixture = await openCognitiveFixture(dataDir, vault, fake.baseUrl);
  await login();
  await click("[data-nav-view=workspace]");
  await act("open-research");
  await see("[data-research-row=cancelled]");
  await click("[data-research-row=completed]");
  await see("[data-research-report]");
  assert.ok((await content("[data-research-status]")).includes(task.question));
  assert.equal(await physical(), calls);
  assert.equal(recordCount(), 26);
  assert.equal(proposals(), 0);
  assert.deepEqual(frozenVault(), disk);
  await revoke(task);
  assert.equal(await physical(), calls);
  assert.deepEqual(frozenVault(), disk);
  const legible = researchGlyphs.length === 4 && researchGlyphs.every(sample => sample.expectedGlyphs === 4 &&
    sample.platformGlyphs >= sample.expectedGlyphs && sample.inkGlyphs === sample.expectedGlyphs &&
    sample.distinctGlyphs === sample.expectedGlyphs);
  console.log(JSON.stringify({ id: "m3-browser", status: legible ? "PASS" : "FAIL", researchGlyphs,
    platform: process.platform, node: process.version, sqlite: process.versions.sqlite,
    browser: (await cdp.send<{ product: string }>("Browser.getVersion")).product, records, matrix: records.length,
    physicalIncludingCaptures: calls, hostTasks: recordCount(), screenshotsRequested: Boolean(process.env.M3_SCREENSHOTS),
    checkedFrames: shots.length, sidebarChecks, lostReceiptCreates: 1, pausedResume: true, closedBrowser: true, restart: true,
    readRevoked: true, noWriteback: true, model: "synthetic", realModel: "NOT_RUN", humanReview: "NOT_RUN" }));
  assert.ok(legible, "Expected four distinct rendered Chinese glyphs in the research heading");
} finally {
  await Promise.all(["pause", "close", "cancel", "older", "disconnected"].map(name => fake.releaseBarrier(name).catch(() => {})));
  await browser?.close();
  await fixture?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
