// Cross-stage demonstration on the same isolated host as the HTTP checks.
// A fresh browser on each side of the real process stop, with no copied
// session. The UI may only navigate, read and locate; it never drives the
// mutations whose durability, ledger and file effects the parent checks.
import assert from "node:assert/strict";
import { captureConsole, clickConsole, watchConsole } from "../stage3/elanor-browser-evidence.ts";
import { tokens } from "../v3/cognitive-fixture.ts";
import { launchReliableHeadlessBrowser } from "../week2/cli-helpers.ts";

type Stage = "reading" | "paused" | "report" | "blocked" | "pending" | "conflict" | "change" | "cancelled";
const claim = "Cobalt 3.7 supports Linux.";
const question = "Which platform does the Cobalt 3.7 announcement name?";
const A = "Cobalt 3.7 Linux CPU: 2 核。";
const B = "Cobalt 3.7 Linux CPU: 4 核。";

// This is an independent expectation, not the host's proposed diff.
function expectedDiff(stage: "blocked" | "pending" | "conflict", proof?: string) {
  const other = stage === "conflict";
  const topic = other ? "Bracken" : "Cobalt";
  const previous = other ? ["# Bracken", "Bracken 1.1 supports Windows."]
    : ["# Cobalt", "Cobalt 3.6 supports Linux.", "Unrelated notes: 原始项目记录。"];
  const file = "wiki/topics/" + topic + ".md";
  const additions: string[] = [];
  if (stage === "blocked") {
    assert.equal(proof, undefined);
    additions.push("+Cobalt 3.7 supports Windows.");
  } else {
    // Only a supported addition gets the M2 host's footnote. Bind both the
    // ID and the entire URN to the caller's independently recomputed digest.
    assert.ok(proof && /^[0-9a-f]{64}$/u.test(proof));
    const footnote = "[^src-" + proof.slice(0, 24) + "]";
    additions.push("+" + (other ? "Bracken 1.2 supports Windows." : claim) + footnote, "+",
      "+" + footnote + ": 手动粘贴，未作项目验证。urn:aegispi:source:" + proof);
  }
  return ["--- a/" + file, "+++ b/" + file, "@@ -1," + previous.length + " +1," +
    (previous.length + additions.length) + " @@", ...previous.map(line => " " + line), ...additions, ""].join("\n");
}

// Observe only a counter. Never log or copy request bodies or session data.
const observe = `(() => {
  window.flowWrites = 0;
  const send = window.fetch.bind(window);
  window.fetch = (input,init) => {
    const path = new URL(input instanceof Request ? input.url : input,location.origin).pathname;
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (method!=="GET" && /^[/]api[/]v3[/](watch|research|wiki|cognitive)[/]/.test(path)
      && !/^[/]api[/]v3[/](research|watch)[/](options|list|detail|locate)$/.test(path)) window.flowWrites++;
    return send(input,init);
  };
})();`;

export async function openFlowViews(origin: string) {
  const endpoint = new URL(origin);
  assert.equal(endpoint.hostname, "127.0.0.1");
  assert.equal(endpoint.protocol, "http:");
  assert.ok(endpoint.port && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash);
  const handle = await launchReliableHeadlessBrowser();
  const { cdp } = handle;
  const seen = new Set<Stage>();
  const click = (selector: string) => clickConsole(cdp, selector);
  const see = (selector: string) => cdp.waitFor("Boolean(document.querySelector(" + JSON.stringify(selector) + "))");
  const text = (selector: string) => cdp.evalJs<string>("document.querySelector(" + JSON.stringify(selector) + ").innerText");
  const count = (selector: string) => cdp.evalJs<number>("document.querySelectorAll(" + JSON.stringify(selector) + ").length");

  async function selectByLabel(attr: string, child: string, label: string, detail: string) {
    const id = await cdp.waitFor<string>(`(() => {
      const rows = [...document.querySelectorAll("[${attr}]")].filter(row =>
        [...row.querySelectorAll("${child}")].some(el=>el.textContent.trim()===${JSON.stringify(label)}));
      return rows.length === 1 && rows[0].getAttribute("${attr}");
    })()`);
    assert.match(id, /^[a-zA-Z0-9_:-]+$/u);
    const row = '[' + attr + '="' + id + '"]';
    await click(row);
    await see(row + '[data-selected=true]');
    await see('[' + detail + '="' + id + '"]');
  }

  async function inbox(stage: "reading" | "blocked" | "pending" | "conflict", proof?: string) {
    // Remount for a fresh projection after the parent changed a proposal.
    await click("[data-nav-view=workspace]");
    await see("[data-action=open-watch]");
    await click("[data-nav-view=approvals]");
    if (stage === "reading") {
      await click("[data-inbox-tab=items]");
      await selectByLabel("data-cognitive-item", "strong", claim, "data-inbox-detail");
      assert.ok((await text("[data-inbox-detail]")).includes("已归档 · 原典只读"));
      const quote = "[data-inbox-detail] .inbox-quote-block p";
      assert.equal((await text(quote)).trim(), claim);
      return quote;
    }
    await click("[data-inbox-tab=proposals]");
    const label = { blocked: "待核查", pending: "待审阅", conflict: "冲突已存副本" }[stage];
    await selectByLabel("data-wiki-proposal", "span", label, "data-proposal-detail");
    assert.ok((await text("[data-proposal-detail] header")).includes(label));
    const diff = "[data-proposal-detail] pre";
    // The existing UI appends one newline to every split line, including the final empty one.
    assert.equal(await text(diff), expectedDiff(stage, proof) + "\n", "unexpected rendered diff: " + stage);
    // No request for an approval, rebuild, or even a fresh review reference.
    assert.equal(await count("[data-action=apply-wiki-proposal]:enabled"), 0);
    if (stage === "pending") {
      assert.equal(await count("[data-action=review-wiki-proposal]:enabled"), 1);
      assert.equal(await count("[data-action=apply-wiki-proposal]:disabled"), 1);
    } else if (stage === "blocked") {
      assert.ok((await text("[data-proposal-detail]")).includes("依据不足，仅可核查"));
    } else {
      assert.ok((await text("[data-proposal-detail] [role=alert]")).includes("原页已保留"));
      await see("[data-action=open-wiki-conflict]");
    }
    return diff;
  }

  async function research(done: boolean) {
    const status = done ? "completed" : "paused";
    await click("[data-nav-view=workspace]");
    await click("[data-action=open-research]");
    await click("[data-research-row=" + status + "]");
    await see("[data-research-status=" + status + "]");
    assert.equal((await text("[data-research-status] .research-question")).trim(), question);
    const usage = (await text("[data-research-usage]")).replace(/\s+/gu, " ");
    assert.ok(usage.includes(done ? "已结算 ¥0.000864 " : "已结算 ¥0.000432 "));
    assert.ok(usage.includes(done ? "剩余 ¥0.143136" : "剩余 ¥0.143568"));
    if (!done) {
      await see("[data-action=resume-research]:enabled");
      assert.equal(await count("[data-research-report]"), 0);
      return "[data-research-usage]";
    }
    assert.equal(await count("[data-research-claim]"), 1);
    assert.ok((await text("[data-research-report]")).includes("只读报告"));
    assert.equal((await text("[data-research-claim] > p")).trim(), claim);
    // Keep the unqualified question separate from the platform in the
    // announcement. An interrogative auxiliary is never a platform.
    const pending = await cdp.evalJs<Array<[string, string | null]>>(`[...document.querySelectorAll(
      "[data-research-report] li:has(> [data-watch-gap])")].map(row =>
      [row.querySelector(":scope > span").textContent, row.querySelector("[data-watch-gap]").getAttribute("data-watch-gap")])
    `);
    assert.deepEqual(pending, [
      ["待复验：Cobalt 3.7", "0"],
      ["待复验：Cobalt 3.7 Linux", "1"],
      ["请按「Cobalt 3.7」「Cobalt 3.7 Linux」分别复验，记录项目提交、输入指纹、命令、时间、退出码和结果。核对平台兼容性 [1]", "2"],
    ]);
    await click("[data-action=research-locate]");
    await see("[data-research-quote]");
    assert.equal((await text("[data-research-quote] > p")).trim(), claim);
    return "[data-research-usage]";
  }

  async function watch(cancelled: boolean) {
    const status = cancelled ? "cancelled" : "active";
    await click("[data-nav-view=workspace]");
    await click("[data-action=open-watch]");
    await click("[data-watch-origin=wiki][data-watch-row=" + status + "]");
    await see("[data-watch-detail=" + status + "]");
    await see("[data-watch-state=met]");
    assert.ok((await text("[data-watch-basis]")).includes(claim));
    assert.equal(await count("[data-watch-seq]"), 3);
    const comparison = await text("[data-watch-comparison]");
    assert.ok(comparison.includes(A) && comparison.includes(B));
    if (cancelled) {
      assert.ok((await text("[data-watch-source]")).includes("已停止"));
      assert.equal(await count("[data-action=watch-check],[data-action=watch-revise]"), 0);
      return "[data-watch-state=met]";
    }
    assert.match(await text('[data-watch-seq="3"] summary'), /已生成待办|已触发提醒/u);
    assert.ok((await text(".watch-header")).includes("已生成复查待办"));
    await click("[data-watch-basis-quotes] summary");
    assert.ok((await text("[data-watch-basis-quotes] blockquote")).includes(claim));
    return "[data-watch-comparison]";
  }

  async function show(stage: Stage, proof?: string) {
    assert.equal(seen.has(stage), false);
    console.log("V4 cross-stage browser: " + stage);
    const selector = stage === "paused" || stage === "report" ? await research(stage === "report")
      : stage === "change" || stage === "cancelled" ? await watch(stage === "cancelled")
      : await inbox(stage, proof);
    const node = "document.querySelector(" + JSON.stringify(selector) + ")";
    await cdp.evalJs(node + ".scrollIntoView({block:'center',behavior:'instant'})");
    const state = await captureConsole(cdp, process.env.V4_FLOW_SCREENSHOTS, stage + "-1280x800-light");
    assert.deepEqual(state.viewport, [1280, 800]);
    assert.equal(state.theme, "light");
    assert.equal(await cdp.evalJs("window.flowWrites"), 0);
    assert.equal(await cdp.evalJs("((r)=> r.width>0 && r.height>0 && r.bottom>0 && r.top<innerHeight)(" +
      node + ".getBoundingClientRect())"), true);
    if (stage === "report") {
      for (const target of [".research-content h1", "[data-research-quote] > p"]) {
        assert.equal(await cdp.evalJs("((r)=>r.width>0 && r.height>0 && r.top>=0 && r.bottom<=innerHeight)(" +
          "document.querySelector(" + JSON.stringify(target) + ").getBoundingClientRect())"), true, target);
      }
    }
    seen.add(stage);
  }
  try {
    const browser = (await cdp.send<{ product: string }>("Browser.getVersion")).product;
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await watchConsole(cdp);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: observe });
    await cdp.send("Page.navigate", { url: endpoint.origin });
    await click("[data-login-token]");
    await cdp.send("Input.insertText", { text: tokens.owner });
    await click("[data-action=login]");
    await see("[data-action=blank-research]");
    await cdp.evalJs("window.aegisTheme.set('light')");
    return { show, browser, close: () => handle.close() };
  } catch (e) {
    await handle.close();
    throw e;
  }
}
