import assert from "node:assert/strict";
import { matchImpact } from "../../src/governance/project-match.ts";
import type { DecisionMatch } from "../../src/governance/project-store.ts";

function locked(subject: string, value: string, platform = ""): DecisionMatch {
  return { subject, value, type: "locked", platform, channel: "stable", aliases: [] };
}
const cases: [string, DecisionMatch, string, string, number][] = [
  ["I01", locked("Ruby", "3.1"), "Pine Web", "停止支持 Ruby 3.1。", 2],
  ["I02", locked("JDK", "17", "linux"), "Quartz Linux", "Quartz requires JDK 21+.", 2],
  ["I03", locked("Python", "3.9"), "Cloud preview", "Requires Python 3.10+.", 1],
  ["I04", locked("Rust", "1.70"), "Quartz", "仅限 Windows，最低要求 Rust 1.78。", 1],
  ["I05", locked("Go", "1.22"), "Transport", "Requires Go-Pro 1.23+.", 0],
  ["I06", locked("Swift", "5.9"), "Widget", "Swift 6.0 published.", 0],
  ["I07", locked("PHP", "8.1"), "旧版公告", "需要 PHP 8.3。", 0],
  ["I08", locked("Lua", "5.4"), "Bridge", "Minimum Lua version: 5.3.", 0],
];
const prefix = "中文🧭\r\n\n";
for (const [id, rule, title, sentence, level] of cases) {
  const text = prefix + "  " + sentence + "\n下一段。";
  const hit = matchImpact(rule, title, text);
  assert.equal(hit?.level ?? 0, level, id);
  if (hit) {
    assert.equal(Buffer.from(text).subarray(hit.startByte, hit.endByte).toString(), sentence, id);
    assert.ok(hit.reason.includes(rule.subject) && hit.reason.includes(rule.value));
  }
}

const rule = { ...locked("Engine", "3.9"), aliases: ["Compiler++"] };
const find = (text: string, title = "") => matchImpact(rule, title, text);
const original = find("Engine >= 3.10.")!;
// I09-I12 need the same semantic key across feeds, without swallowing a later recurrence.
// Handling, ACL invalidation, reminders and occurrence IDs belong to the consumer.
assert.equal(original.level, 2);
for (const quote of ["最低要求 Engine 3.10。", "Compiler++ 最低版本：3.10.0。", "Requires ENGINE 3.10+."]) {
  assert.equal(find(quote, "转载")?.topic, original.topic, quote);
}
assert.notEqual(find("Engine >= 3.11.")?.topic, original.topic);
assert.notEqual(find("Engine > 3.10.")?.topic, original.topic);
assert.equal(find("Engine > 3.9.")?.level, 2);
assert.equal(find("Engine 最低版本要求从 3.9 提高到 3.10。")?.topic, original.topic);
assert.equal(find("仅供预览：\nEngine >= 3.10.")?.level, 1);
assert.match(find("仅供预览：\nEngine >= 3.10.")!.reason,/预览/);
assert.equal(find("不再要求 Engine 3.10。"), null);
assert.equal(find("Engine 3.9 is no longer supported.")?.level, 2);
assert.equal(find("Engine >= 3.10. However, only in preview.")?.level, 1);
assert.equal(find("Optional: Requires Engine 4.0+.")?.level, 1);
assert.notEqual(find("Optional: Requires Engine 3.10+.")?.topic, original.topic);
assert.equal(find("不会取消支持 Engine 3.9。"), null);
const earlier = "公告🧭 Requires Engine 4.0.\n";
const statement = "Requires Engine 3.10+.";
const measured = { startByte: Buffer.byteLength(earlier), endByte: Buffer.byteLength(earlier + statement) };
for (const mark of ["。", ".", ";", "；"]) {
  const body = "停止支持 Engine 3.9";
  const text = earlier + body + mark;
  const endByte = Buffer.byteLength(earlier + body);
  for (const extra of [0, 1, Buffer.byteLength(mark)]) {
    const hit = matchImpact(rule, "", text, { ...measured, endByte: endByte + extra })!;
    assert.equal(hit.startByte, measured.startByte);
    assert.ok(hit.endByte <= endByte + extra, mark);
    assert.equal(Buffer.from(text).subarray(hit.startByte, hit.endByte).toString(),
      extra === Buffer.byteLength(mark) ? body + mark : body);
  }
  assert.equal(matchImpact(rule, "", text, { ...measured, endByte: endByte - 1 }), null);
}
for (const text of ["停止支持 Engine 3 系列。", "Engine 3.x is no longer supported.",
  "Drops support for Engine 3.x.", "Engine 3 及以下版本不再受支持。", "停止支持 Engine 3.10 及以下。",
  "Engine 3.9 and earlier are no longer supported."]) assert.equal(find(text)?.level, 2, text);
for (const text of ["停止支持 Engine 3。", "停止支持 Engine 3 系列，3.9 除外。",
  "Engine 3.x is no longer supported except on Linux.", "除 3.9 外，停止支持 Engine 3 系列。"])
  assert.equal(find(text)?.level, 1, text);
for (const text of ["停止支持 Engine 3.8 及以下。", "停止支持 Engine 3.0 系列。",
  "Engine 2.x is no longer supported.", "Engine 3.x is still supported.", "不会停止支持 Engine 3 系列。",
  "Engine 3 系列停止支持 JIT。", "停止支持 Engine 3 系列中的 JIT。", "请勿停止支持 Engine 3 系列。",
  "Drops support for Engine 3.x plugins.", "停止支持 Engine 3.9 及以下版本的插件。"])
  assert.equal(find(text), null, text);
const jit = { ...rule, type: "capability" as const, value: "JIT" };
assert.equal(matchImpact(jit, "", "Engine 不再支持 JIT。")?.level, 2);
assert.equal(matchImpact(jit, "", "Engine JIT is no longer supported.")?.level, 2);
assert.equal(matchImpact(jit, "", "Engine JIT 仍受支持。"), null);
assert.equal(matchImpact(jit, "", "Engine drops support for JIT-Pro."), null);
assert.equal(matchImpact(rule, "", earlier + statement, measured)?.topic, original.topic);
const partial = "Requires Database 2.0";
assert.equal(matchImpact(rule, "", earlier + partial + ", requires Engine 3.10+.",
  { ...measured, endByte: Buffer.byteLength(earlier + partial) }), null);
assert.equal(matchImpact({ ...rule, type: "minimum" }, "", "Engine >= 3.10.")?.level, 1);
assert.equal(matchImpact({ ...rule, type: "capability", value: "JIT" }, "", "Engine drops support for JIT.")?.level, 2);
assert.equal(matchImpact({ ...rule, platform: "macOS" }, "Windows", "Engine >= 3.10."), null);
for (const text of ["Requires Engine 3.9.", "Engine 9.0 requires Other 4.1.", "Engine <= 3.10.",
  "Requires Engine 4.0 GB.", "Requires Engine 4.0-beta.", "Requires Engine 4.0 or 3.9.",
  "Engine 3.8 is no longer supported.", "Does not require Engine 3.10.", "不需要 Engine 4.0。",
  "Engine >= 4.0 <5.", "要求 OtherEngine 4.1。", "Requires Engine 3.10+?", "Engine 3.10 recommended."]) {
  assert.equal(find(text), null, text);
}
console.log("PASS I01-I08 local levels 8/8, UTF-8 quotes, topics, version direction, capability, scope and negation");
