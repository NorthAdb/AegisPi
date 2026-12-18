import { evidencePool, synthesis } from "../../src/runtime/research-synthesis.ts";
import assert from "node:assert/strict";

const pool = evidencePool([{claimId: "frozen", quotes: ["Atlas supports Linux."]}]);
const caveat = evidencePool([{ claimId: "limited", quotes: ["两组没有控制缓存状态，不能断言页数造成差异。"] }]);
assert.equal(caveat[0]?.limitationOnly, true);
const answer = {verdict: "trial", next: "installation", capabilities: [1], limitations: []};
assert.deepEqual(synthesis(answer, pool)?.capabilities, ["frozen"]);
assert.equal(synthesis({...answer, capabilities: [2]}, pool), undefined);
assert.equal(synthesis({...answer, text: "项目实测成功"}, pool), undefined);
assert.equal(synthesis({...answer, verdict: "已验证"}, pool), undefined);
{
  const quote = "The hono/tiny preset is under 12kB.";
  const pool = evidencePool([quote, "想了解长任务中断后如何继续。", "请查看贡献指南了解更多信息。"].map((s, i) =>
    ({ claimId: String(i), quotes: [s] })));
  assert.equal(pool.length, 1);
  const result = synthesis({ capabilities: [1], limitations: [], verdict: "trial", next: "cost",
    lines: ["文档说明：" + quote + " [1]", "文档说明：已验证 [1]", "需核对 tiny 的体积？ [99]"] }, pool);
  assert.deepEqual(result?.lines, [{ text: "文档说明：" + quote, claimId: "0" }]);
}
const rows = Array.from({length:24},(_,i)=>({claimId:String(i),quotes:["Independent evidence sentence " + i + "."],anchors:[{versionId:i<23?"a":"b"}]}));
assert.equal(evidencePool(rows)[1]?.claimId, "23");


{
  const data = [
    { quote: "Nova 2.0 supports Linux.", versionId: "a" },
    { quote: "Nova 2.0 supports Linux.", versionId: "a" },
    { quote: "Nova 2.0 supports Linux.", versionId: "b" },
    { quote: "Nova 2.0 does not support Linux.", versionId: "c" },
    { quote: "I prefer Nova in this project.", versionId: "memo", origin: "personal_judgment" },
    { quote: "Nova 2.0 supports Windows.", versionId: "d", support: "needs_review" },
    { quote: "Requires Engine >= 3.10.", versionId: "d" },
    { quote: "Nova 2.0 supports Android.", versionId: "e", support: "refuted" },
  ];
  const candidates = evidencePool(data.map(({quote, versionId, origin, support}, i) => ({
    claimId: "c" + i, anchors: [{ versionId }], quotes: [quote], origin, assessment: { support },
  })));
  assert.equal(candidates.length, 7);
  assert.equal(candidates.filter(row => row.quote === data[0]!.quote).length, 2);
  for (const id of [4,5,6,7,8]) assert.equal(synthesis({ ...answer, capabilities: [id] }, candidates), undefined);
  assert.equal(synthesis({ ...answer, capabilities: [1,3] }, candidates), undefined);
  assert.deepEqual(synthesis({ ...answer, limitations: [4,7] }, candidates)?.limitations, ["c3","c6"]);
}
{
  const rows = ["Quartz", "Maple", "Cedar"].map(subject => ({ subject, appliesTo: { version: "2.0" },
    claimId: subject, quotes: [subject + " 2.0 supports Linux."] }));
  const compared = evidencePool(rows, "比较 Quartz 2.0 和 Maple 2.0，Linux 下能否替代？");
  assert.deepEqual(compared.map(r => r.claimId), ["Quartz", "Maple"]);
  assert.equal(evidencePool(rows, "比较工具").length, 3);
}
console.log("PASS citation filtering, provenance, evidence roles and independent sources");
