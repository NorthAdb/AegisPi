import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { chargeBoundExpiredReservations } from "../../src/governance/budget.ts";
import { parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { judgeWatch, watchHtmlWitness } from "../../src/capabilities/cognitive/watch-condition.ts";
import { sourceCard } from "../../src/capabilities/cognitive/wiki-claims.ts";
import { archive, draft, ready, startLab } from "./m4-http-fixture.ts";

const note = "备忘参考：“https://example.org/guide”，用于 TypeScript 校验对比；请核对。";
assert.equal(parseCaptureBatch(note)[0]?.note, note);
assert.equal(parseCaptureBatch(note + "\n\n第二段", "note")[0]?.text, note + "\n\n第二段");
const rows = ["需要 Python 3.11+ 和 Node.js 24.21.0+（Node.js 24 LTS）。",
  "tool run 命令需要 macOS 或 Linux 和 Node.js 24.21.0+。"];
const witness = watchHtmlWitness(rows.map(row => "<p>" + row.replace("tool run 命令", "<code>tool run</code> 命令") + "</p>").join(""));
const content = "Atlas 2.0\n\n" + rows.join("\n\n");
const rule = { subject: "Atlas 2.0", metric: "Python", threshold: "3.10", scope: "", operator: "gte" as const, unit: "版" };
for (const operator of ["gte", "gt", "eq", "lt", "lte"] as const) {
  assert.equal(judgeWatch({ ...rule, operator }, content, undefined, witness).status, operator.startsWith("g") ? "met" : "unmet");
}
assert.equal(judgeWatch({ ...rule, threshold: "3.9" }, content, undefined, witness).status, "met");
for (const scope of ["", "macOS 或 Linux", "Windows 11 ARM64"]) {
  const check = judgeWatch({ ...rule, metric: "Node.js", scope, threshold: "24.21.0" }, content, undefined, witness);
  assert.equal(check.status, scope.startsWith("Windows") ? "unknown" : "met");
}
assert.equal(judgeWatch({ ...rule, subject: "Hono 4" }, content, undefined, witness).status, "unknown");
for (const version of ["3.11", "3.9"]) {
  const page = content + "\n\n提供恢复入口；需要 Python " + version + "+，";
  assert.equal(judgeWatch(rule, page, undefined, witness).status, version === "3.11" ? "met" : "unknown");
}
const body = ["Atlas", "Atlas formats local documents.", "Atlas requires Engine 2.0 or later.",
  "Atlas exports complete documents.", "Atlas requires additional storage."].join("\n\n");
const card = sourceCard({ title: "Atlas", target: "wiki/topics/Atlas.md", previous: null,
  source: { sourceId: "doc", versionId: "v1", basis: "archived_body", contentSha256: sha256Hex(body), content: body,
    capturedAt: 1, coverage: "extracted", kind: "url", restriction: "normal", parents: [] } });
assert.ok(card);
for (const section of ["要点", "运行条件与限制"]) assert.equal(card.content.split("## " + section).length, 2);
const conditions = [
  "To use Atlas, you must have Engine (^2.4.0 or >=3) installed.",
  'If you need extra support, you can install with uv add "atlas[standard]".',
];
const technical = [...conditions, "Do not use [links](javascript:alert)."].join("\n\n");
const prerequisites = sourceCard({ title: "Atlas", target: "wiki/topics/Atlas.md", previous: null,
  source: { sourceId: "doc", versionId: "v2", basis: "archived_body", contentSha256: sha256Hex(technical), content: technical,
    capturedAt: 1, coverage: "extracted", kind: "url", restriction: "normal", parents: [] } }, "Atlas");
assert.deepEqual(prerequisites?.claims.map(c => c.text), conditions);
const project = "Website • Docs\n\nTry Atlas in your browser.\n\nAtlas supports multiple runtimes.";
const projectCard = sourceCard({ title: "Repository - team/atlas: Overview", target: "wiki/topics/Atlas.md", previous: null,
  source: { sourceId: "doc", versionId: "v3", basis: "archived_body", contentSha256: sha256Hex(project), content: project,
    capturedAt: 1, coverage: "extracted", kind: "url", restriction: "normal", parents: [] } });
assert.equal(projectCard?.heading, "Atlas");
console.log("PASS version comparisons, scope, grouped Wiki sections and capture");
const lab = await startLab();
mkdirSync(join(lab.vault, "wiki/topics"), { recursive: true });
writeFileSync(join(lab.vault, "wiki/topics/Quartz.md"), "# Quartz\nStable reference material.\n");
let count = 0;
lab.state.onReservationRecorded = info => {
  if (info.purpose === "router" && ++count === 2) {
    // Simulate a one-shot denial at the final dispatch guard.
    Object.defineProperty(slot, "outboundAuthorized", { configurable: true, get() {
      Object.defineProperty(slot, "outboundAuthorized", { configurable: true, writable: true, value: true });
      return false;
    } });
  }
};
const api = await lab.open();
const slot = api.host.config.modelSlots.find(s => s.slotName === "router")!;
try {
  const db = api.host.govDb;
  for (let i = 0; i < 3; i++) {
    count = 0;
    const claim = "Quartz observations document a stable reference.";
    const { itemId } = await archive(api, lab.fake, claim + "\n编号" + i + "。测试资料。".repeat(160), claim);
    slot.outboundAuthorized = true;
    const route = "/cognitive/items/" + itemId;
    assert.equal((await api.json(route)).item.errorCode, "cognitive_link_unavailable");
    assert.equal(count, 2);
    await lab.fake.queue({ scripts: [draft("# Quartz\nStable reference material.\n" + claim + "\n")] });
    await api.json(route + "/compile-wiki", {});
    const item = await ready(api, itemId);
    assert.equal(count, 2);
    assert.ok((await api.json("/wiki/proposals")).proposals.some((p: { originId: string }) => p.originId === itemId), item.errorCode);
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_reservations WHERE state='RELEASED' AND actual_mu=0").get()?.n, 3);
  assert.deepEqual(chargeBoundExpiredReservations(db, { now: Date.now() + 600_000 }), []);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_reservations WHERE state IN ('HELD','CHARGED_BOUND')").get()?.n, 0);
  console.log("PASS 3 pre-dispatch releases, 3 explicit proposals, zero holds or bound charges after simulated expiry");
} finally {
  await api.close();
  await lab.close();
}
