import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { withScratch } from "../../evals/cognitive-bench/support.ts";
import { fixture } from "../../evals/v4-m1/fixture.ts";
import { wikiBlocks, wikiWindow } from "../../src/capabilities/cognitive/wiki-window.ts";

function exact(text: string, from: string, match: string, after: string) {
  const hit = wikiWindow(text, from.length, match.length, { units: 1200 });
  const original = Buffer.from(from + match + after);
  const start = Buffer.byteLength(from);
  const end = start + Buffer.byteLength(match);
  assert.equal(hit.basis, "wiki_file");
  assert.ok(hit.span.startByte <= start && hit.span.endByte >= end);
  assert.deepEqual(original.subarray(hit.span.startByte, hit.span.endByte), Buffer.from(hit.text));
  assert.equal(Buffer.from(hit.text).subarray(start - hit.span.startByte, end - hit.span.startByte).toString(), match);
  assert.ok(Buffer.byteLength(hit.text) <= 3600 && hit.text.length <= 1200);
  assert.equal(hit.coverage.truncated, true);
  assert.equal(hit.coverage.indexLag, false);
  return hit;
}

const head = "\ufeff# 是什么\r\n\r\n";
const line = "## 结果\r\n";
const para = "中文😀\r\n条件\r\n\r\n";
const fence = "~~~md\r\n# 非标题\r\n\r\n~~\r\n~~~~\r\n";
const tail = "另一段";
const document = [head, line, para, fence, tail];
const blocks = wikiBlocks(document.join(""));
assert.deepEqual(blocks.map(b => b.text), document);
let offset = 0;
for (const [i, block] of blocks.entries()) {
  assert.equal(block.startByte, offset);
  offset += Buffer.byteLength(document[i]!);
  assert.equal(block.endByte, offset);
  assert.deepEqual(block.headingPath, i === 0 ? ["是什么"] : ["是什么", "结果"]);
}
assert.deepEqual(wikiBlocks(""), []);
const title = wikiWindow(head, 3, 3);
assert.deepEqual(title.span, { startByte: 0, endByte: 18 });
assert.equal(title.text, head);
assert.deepEqual(title.coverage, { truncated: false, indexLag: false, titleOnly: true });
const markup = document.join("");
const code = wikiWindow(markup, markup.indexOf("非标题"), 3);
assert.deepEqual(code.headingPath, ["是什么", "结果"]);
assert.equal(code.coverage.titleOnly, false);
assert.equal(code.text, markup);

for (const count of [1301, 4001, 8100]) {
  const before = head + "x".repeat(count) + "\r\n前一行\r\n";
  const match = "混排😀release";
  const after = "\r\n仅适用于 2.0\r\n不适用于 1.0\r\n" + "y".repeat(8000);
  const hit = exact(before + match + after, before, match, after);
  assert.ok(hit.text.includes("前一行\r\n混排😀release\r\n仅适用于 2.0\r\n不适用于 1.0"));
  assert.deepEqual(hit.headingPath, ["是什么"]);
}
const repeated = "# 起点\n## 同名\n相同引文\n" + "甲".repeat(5000) + "\n# 终点\n## 同名\n";
const repeatHit = exact(repeated + "相同引文", repeated, "相同引文", "");
assert.deepEqual(repeatHit.headingPath, ["终点", "同名"]);
assert.ok(!repeatHit.text.includes("起点"));

const left = "😀".repeat(4000) + "仅 v2 可用，";
const right = "不支持 v1。" + "评".repeat(4000);
const body = left + "重点" + right;
assert.ok(exact(body, left, "重点", right).text.includes("仅 v2 可用，重点不支持 v1。"));
const tight = wikiWindow(body, left.length, 2, { bytes: 7 });
assert.equal(tight.text, "重点");
assert.equal(tight.coverage.truncated, true);
const pinned = wikiWindow("x\r\n😀中", 3, 2, { bytes: 4 });
assert.deepEqual(pinned.span, { startByte: 3, endByte: 7 });
assert.equal(pinned.text, "😀");
assert.throws(() => wikiWindow("😀", 1, 1), RangeError);
assert.throws(() => wikiWindow("😀", 0, 1), RangeError);
assert.throws(() => wikiWindow("😀", 0, 2, { bytes: 3 }), RangeError);
assert.throws(() => wikiWindow("中文", 0, 2, { units: 1 }), RangeError);
for (const index of [-1, 2, 0.5, NaN]) assert.throws(() => wikiWindow("ab", index, 1), RangeError);
assert.throws(() => wikiWindow("a", 0, 0), RangeError);
assert.throws(() => wikiWindow("a", 0, 2), RangeError);
assert.equal(Buffer.byteLength(wikiWindow("a".repeat(9000), 4500, 1, { bytes: 5000 }).text), 3600);
await withScratch(async directory => {
  const { db, wiki, root } = fixture(directory);
  try {
    const original = Buffer.from("\uFEFF# 标题\r\n🪴 MapSignature\r\n");
    writeFileSync(path.join(root, "wiki/topics/Signature.md"), original);
    wiki.reconcile();
    const [hit] = wiki.retrieveRelatedWikiPages("MapSignature");
    assert.ok(hit);
    assert.equal(hit.span.startByte, 3);
    assert.equal(hit.span.endByte, original.length);
    assert.deepEqual(Buffer.from(hit.excerpt), original.subarray(3));
  } finally { db.close(); }
});
console.log(JSON.stringify({ status: "PASS", node: process.version, blocks: blocks.length, longOffsets: [1301, 4001, 8100],
  repeatedQuote: true, surrogateSplitRejected: true, maxBytes: 3600, comparableUnits: 1200 }));
