import assert from "node:assert/strict";
import { captureLinks, parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { judgeWatch, watchHtmlWitness } from "../../src/capabilities/cognitive/watch-condition.ts";
import { documentScan } from "../../src/capabilities/web/document.ts";
import { evidencePool, synthesis } from "../../src/runtime/research-synthesis.ts";
import { defaultConversationTitle } from "../../src/runtime/conversation-transcript.ts";

import { matchingTargets } from "../../src/runtime/wiki-compiler.ts";

const topics = { relatedTitles: () => ["Atlas 2.4.2", "Atlas", "Other 1.0"].map(title => ({ title, path: title })) };
const doc = "Atlas 2.0\n\nAtlas 2.4.2 and Other 1.0";
const matched = (title: string) => matchingTargets(topics as unknown as Parameters<typeof matchingTargets>[0], doc, undefined, title);
assert.deepEqual(matched("Atlas 2.0").map(row => row.path), ["Atlas", "Other 1.0"]);
assert.equal(matched("Atlas 3.0").length, 3);
const link = "https://github.com/honojs/hono/blob/main/README.md";
const input = "参考链接：“" + link + "”，2026-12-15。";
assert.equal(parseCaptureBatch(input)[0]?.url, link);
assert.equal(parseCaptureBatch(input)[0]?.title, "honojs/hono");
assert.deepEqual(captureLinks(input), [{ url: link, label: "honojs/hono · README.md" }]);
const camo = "https://camo.githubusercontent.com/" + "a".repeat(64) + "/" + "b".repeat(256);
const scan = (markup: string) => documentScan(link, "<article>" + markup + "</article>", "Title", "Body").warnings;
assert.deepEqual(scan('<a href="' + camo + '"><img src="' + camo + '"></a>'), []);
assert.ok(scan('<a href="' + camo + '">link</a>').includes("oversized_encoded_block"));
assert.ok(scan('<img alt="' + "a".repeat(230) + '">').includes("oversized_encoded_block"));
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
const pool = evidencePool([quote, "想了解长任务中断后如何继续。", "请查看贡献指南了解更多信息。"].map((s, i) =>
  ({ claimId: String(i), quotes: [s] })));
assert.equal(pool.length, 1);
const result = synthesis({ capabilities: [1], limitations: [], verdict: "trial", next: "cost",
  lines: ["文档说明：" + quote + " [1]", "文档说明：已验证 [1]", "需核对 tiny 的体积？ [99]"] }, pool);
assert.deepEqual(result?.lines, [{ text: "文档说明：" + quote, claimId: "0" }]);
assert.equal(defaultConversationTitle("请先读取 Vault 文件 \x60vault:raw/doc\x60\n核对版本"), "核对版本");
console.log("PASS R04 capture, transport attributes, scoped thresholds, citation and title checks");
