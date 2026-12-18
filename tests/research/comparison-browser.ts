import assert from "node:assert/strict";
import { archive, model, research, startLab } from "../follow/http-fixture.ts";
import { eventually, tokens } from "../fakes/cognitive-fixture.ts";
import { captureConsole, clickConsole, watchConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser } from "../support/cli-helpers.ts";

const lab = await startLab();
try {
  const client = await lab.open();
  try {
    const measurements = process.argv.includes("--measurements");
    const sources = measurements ? [
      "合成基准在 100 页样本中检索 5 次，平均等待 20 毫秒；结果只适用于这次模拟。",
      "合成基准在 200 页样本中检索 8 次，平均等待 35 毫秒。两组没有控制缓存状态，不能断言页数造成差异。",
    ] : [
      "Quartz 2.0 supports Linux.",
      "Maple 4.2 does not support Linux.",
      "Quartz 2.0 requires Engine 3.10. Only on x64.",
      Array.from({ length: 16 }, (_, i) => "Cedar " + (i + 1) + ".0 supports Android.").join(" "),
    ];
    const itemIds = [];
    for (const text of sources) itemIds.push((await archive(client, lab.fake, text, text)).itemId);
    const question = measurements ? "比较两个样本的页数、次数和等待时间，能否断言页数造成差异？" : "比较 Quartz 2.0 和 Maple 4.2，Linux 下能否相互替代？";
    await lab.fake.queue({ scripts: [model({ tool: "finish", gap: true, answer: {
      capabilities: [1], limitations: [2], next: "compatibility", verdict: "defer",
    } })] });
    const { task } = await client.json("/research/create", {
      ...research(itemIds[0]!, lab.state.now), itemIds, question,
    });
    const ref = { taskId: task.taskId, revision: task.revision };
    const report = await eventually(async () => (await client.json("/research/detail", ref)).task.report);
    if (measurements) {
      assert.ok(!report.nextChecks.some((text: string) => /待复验：合成基准在/.test(text)));
    } else {
      assert.ok(report.claims.length > 12);
      assert.equal(report.answer?.verdict, "defer");
    }
    const browser = await launchReliableHeadlessBrowser();
    try {
      const cdp = browser.cdp;
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await watchConsole(cdp);
      await cdp.send("Page.navigate", { url: client.origin });
      const click = (selector: string) => clickConsole(cdp, selector);
      await click("[data-login-token]");
      await cdp.send("Input.insertText", { text: tokens.owner });
      await click("[data-action=login]");
      await cdp.waitFor("!!document.querySelector('[data-action=blank-research]')");
      await click("[data-nav-view=workspace]");
      await click("[data-action=open-research]");
      await click("[data-research-row=partial]");
      if (measurements) {
        await cdp.waitFor("document.querySelectorAll('[data-quoted-measurement]').length === 2");
        const summary = await cdp.evalJs<string>("document.querySelector('[data-report-summary]').innerText");
        for (const part of ["100 页", "5 次", "20 毫秒", "200 页", "8 次", "35 毫秒", "不能断言"]) assert.ok(summary.includes(part));
        assert.doesNotMatch(summary, /能力线索|建议先做隔离试跑|建议暂缓采用/u);
        assert.doesNotMatch(await cdp.evalJs<string>("document.body.innerText"), /缺少可用来源/u);
        await click("[data-quoted-measurement] button");
        assert.ok(await cdp.evalJs("document.activeElement.matches('[data-research-claim]')"));
        console.log("PASS qualified samples, original citations, incomplete evidence");
      } else {
        await cdp.waitFor("!!document.querySelector('[data-replacement]')");
        const summary = await cdp.evalJs<string>("document.querySelector('[data-report-summary]').innerText");
        assert.match(summary, /不能直接互换/u);
        assert.doesNotMatch(summary, /Cedar|Android/u);
        assert.deepEqual(await cdp.evalJs("Array.from(document.querySelectorAll('[data-replacement] button'), b => b.innerText)"), ["[1]", "[2]"]);
        for (const [i, name] of ["Quartz", "Maple"].entries()) {
          await click("[data-replacement] button:nth-of-type(" + (i + 1) + ")");
          assert.ok(await cdp.evalJs("document.activeElement.id === 'evidence-" + i +
            "' && document.activeElement.innerText.includes('" + name + "')"));
        }
        assert.match(summary, /明确不支持 Maple 4.2/u);
        assert.doesNotMatch(summary, /能力线索[^\n]*does not support/u);
        assert.ok(await cdp.evalJs("document.querySelectorAll('details:not([open]) [data-research-claim]').length > 0"));
        assert.ok(await cdp.evalJs("[...document.querySelectorAll('[data-research-claim]')].every(c => c.querySelector(':scope > p')?.textContent.trim())"));
        await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await cdp.evalJs("document.querySelector('[data-report-summary]').scrollIntoView()");
        await captureConsole(cdp, process.env.M3_SCREENSHOTS, "comparison-390");
        await click("[data-report-summary] button");
        await cdp.waitFor("document.activeElement.matches('[data-research-claim]')");
        await click("[data-research-claim]:focus [data-action=research-locate]");
        await cdp.waitFor("!!document.querySelector('[data-research-quote]')");
        assert.ok(sources.includes(await cdp.evalJs<string>("document.querySelector('[data-research-quote] p').innerText")));
        console.log("PASS four sources, platform difference, folded evidence, original quote");
      }
    } finally { await browser.close(); }
  } finally { await client.close(); }
} finally { await lab.close(); }
