import assert from "node:assert/strict";
import { parseCognitiveJson } from "../../src/runtime/pi-sdk/cognitive-job.ts";
import { startLab, archive, approve, draft, ready, check, intent, model, research } from "../follow/http-fixture.ts";
import { eventually } from "../fakes/cognitive-fixture.ts";

const answer = {verdict: "trial", next: "installation", capabilities: [1], limitations: []};
const git = "https://github.com/";
assert.deepEqual(parseCognitiveJson('<think>{"draft":true}</think>\n~~~\n{"summary":"ok"}\n~~~'), {summary:"ok"});
const lab = await startLab();
const api = await lab.open();
try {
  const { fake, state } = lab;
  if (process.argv.includes("--public")) {
    const { itemId } = await archive(api, fake);
    const { origin } = await approve(api, fake, itemId);
    let stable = 0;
    for (const path of ["loopx-project/loopx/blob/main/README.zh-CN.md", "honojs/hono/blob/main/README.md"]) {
      const { watch } = await api.json("/watch/create", intent(origin, git + path));
      const { watchId, ruleVersion } = watch;
      let frozen: string | undefined;
      for (let i = 0; i < 4; i++) {
        if (i) await api.tick(state.now += 61_000);
        const res = i ? { check: (await api.json("/watch/detail", { watchId })).history[0] } :
          await api.json("/watch/check", check(watchId, ruleVersion));

        console.log(path, res.check.status, res.check.outcome, res.check.reason, res.check.coverage, Boolean(res.check.versionId));
        if (!res.check.versionId) continue;
        assert.equal(res.check.notified, false);
        if (frozen) {
          assert.equal(res.check.versionId, frozen);
          assert.equal(res.check.changed, false);
          stable++;
          console.log("PASS unchanged bytes, condition remains unproven");
          break;
        }
        frozen = res.check.versionId;
      }

      assert.equal((await api.json("/watch/cancel", { watchId, ruleVersion })).watch.active, false);
    }
    assert.equal(stable, 2);
  } else {
    state.html = true;
    state.body = "<article><h1>Atlas</h1>" + "<p>Atlas supports Markdown and rich text.</p>".repeat(1100) + "</article>";
    await fake.queue({ scripts: [model({ summary: "词 ".repeat(850) }), ...Array.from({length:3}, () => model({ summary: "Atlas supports Markdown." })),
      model({ verdict:"skim", readMinutes:"2", densityScore:5, originalityScore:4, takeaways:["Atlas"] })] });
    const result = await api.json("/cognitive/capture-batch", { text: lab.url });
    await ready(api, result.items[0].id);
    const fact = "Atlas 2.4.2 运行环境要求：Windows 11 或更高版本，且需配置本地运行目录。";
    const {itemId} = await archive(api, fake, fact, fact);
    await fake.queue({ scripts: [model({tool: "finish", gap: true, answer})] });
    const {task} = await api.json("/research/create", {...research(itemId,state.now), question: "Atlas 是否值得试跑？每条给可回查的原句。"});
    const report = await eventually(async () =>
      (await api.json("/research/detail", {taskId: task.taskId, revision: task.revision})).task.report);
    assert.equal(report.answer?.capabilities[0], report.claims[0].claimId);
    assert.equal(report.claims[0].quotes[0], fact);
    await fake.queue({ scripts: [draft("# Atlas 环境说明\n" + fact)] });
    await api.json("/cognitive/items/" + itemId + "/compile-wiki", {});
    await ready(api,itemId);
    const first = (await api.json("/wiki/proposals")).proposals[0];
    const route = "/wiki/proposals/" + first.id;
    const { proposal, reviewRef } = await api.json(route + "/review", {});
    assert.ok(proposal.canApply, JSON.stringify(proposal.gaps));
    assert.equal((await api.json(route + "/apply", {reviewRef})).proposal.status, "APPLIED");
    console.log("PASS long triage retry, approved verbatim source card");
  }
} finally { await api.close(); await lab.close(); }
