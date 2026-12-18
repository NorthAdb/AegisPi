import assert from "node:assert/strict";
import { judgeWatch, watchHtmlWitness } from "../../src/capabilities/cognitive/watch-condition.ts";

{
  const quote = "The hono/tiny preset is under 12kB.";
  const rule = { subject: "Hono", metric: "hono/tiny", unit: "kB", scope: "", operator: "lt" as const, threshold: 12 };
  const text = "Hono\n\n" + quote + "\n\nAnother feature is not supported.";
  const witness = watchHtmlWitness("<p>" + quote + "</p>");
  assert.equal(judgeWatch(rule, text, undefined, witness).status, "met");
  for (const change of ["Not " + quote, quote + " However, only in preview.", quote + "\n" + quote]) {
    assert.equal(judgeWatch(rule, text.replace(quote, change), undefined, witness).status, "unknown");
  }
  assert.equal(judgeWatch({ ...rule, subject: "Node.js 24.21.0", scope: "Linux" }, text, undefined, witness).status, "unknown");
  assert.equal(judgeWatch(rule, text, undefined, () => false).status, "unknown");
}
{
  const quote = "需要 Engine 24.21.0+。";
  const rule = { subject: "Atlas", scope: "", metric: "Engine", unit: "版", operator: "gte" as const, threshold: "24.21.0" };
  const witness = watchHtmlWitness("<p>" + quote + "</p>");
  assert.equal(judgeWatch(rule, "Atlas\n\n" + quote, undefined, witness).status, "met");
  assert.equal(judgeWatch({...rule,scope:"Linux"}, "Atlas\n\n" + quote, undefined, witness).status, "unknown");
}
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


{
  const rule = { subject: "Atlas", scope: "", metric: "Engine", threshold: "3.10", operator: "gte" as const, unit: "版" };
  const forms = (v: string) => ["Requires Engine " + v + "+.", "Minimum Engine version: " + v + ".",
    "Atlas requires Engine " + v + " or later.", "Engine >= " + v + ".", "Engine 最低版本：" + v + "。",
    "需要 Engine " + v + " 及以上。"];
  function check(rows: string[], expected: string) {
    const content = ["Atlas", "文档", ...rows].join("\n\n");
    const witness = watchHtmlWitness(rows.map(row => "<p>" + row + "</p>").join(""));
    for (const candidate of [undefined, JSON.stringify({ evidenceQuote: rows[0] })]) {
      const hit = judgeWatch(rule, content, candidate, witness);
      assert.equal(hit.status, expected, rows.join(" / "));
      if (expected !== "unknown") assert.equal(Buffer.from(content).subarray(hit.startByte!, hit.endByte!).toString(), rows[0]);
    }
  }
  for (const high of forms("3.10")) {
    check([high], "met");
    for (const low of forms("3.9")) {
      check([low], "unmet");
      check([high, low], "unknown");
      check([low, high], "unknown");
    }
  }
  for (const text of ["Recommended: Engine 3.10+.", "Other requires Engine 3.10+.", "Engine >=3.10 <4.0.",
    "Requires Engine 3.10+ only on Linux.", "Requires Engine 3.10-beta.", "Requires Engine 3.10 or 4.0.",
    "Requires Engine 3.10+ and Engine 3.9+.", "Engine >=3.10 || >=4.0."]) check([text], "unknown");
  check(["Requires Engine 3.10+.", "Engine 3.9 is the minimum."], "unknown");
  check(["Requires Engine 3.10+.", "Only on Windows."], "unknown");
  check(["Requires Engine 3.10+.", "Minimum Engine version: 3.10.0."], "met");
  check(["Requires Engine 3.10+.", "Recommended: Engine 4.0+."], "met");
}

{
  const quote = "Atlas requires Engine >= 3.10.";
  const text = "Atlas\n\n" + quote;
  const rule = { subject: "Engine 3.9", documentSubject: "Atlas", scope: "", metric: "Engine",
    threshold: "3.10", operator: "gte" as const, unit: "版" };
  const witness = watchHtmlWitness("<p>Atlas requires <code>Engine &gt;= 3.10</code>.</p>");
  assert.equal(judgeWatch(rule, text, undefined, witness).status, "met");
  assert.equal(judgeWatch(rule, text, undefined, watchHtmlWitness("<pre>" + quote + "</pre>")).status, "unknown");
  assert.equal(judgeWatch(rule, "Other\n\n" + quote, undefined, witness).status, "unknown");
  assert.equal(judgeWatch(rule, "Atlas\n\nRecommended:\n\n" + quote, undefined, witness).status, "unknown");
  assert.throws(() => judgeWatch({ ...rule, metric: "Other" }, text, undefined, witness), /watch_rule_invalid/);
}
console.log("PASS version comparisons, scope and threshold evidence");
