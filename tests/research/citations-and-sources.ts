import { evidencePool, synthesis } from "../../src/runtime/research-synthesis.ts";
import assert from "node:assert/strict";

const pool = evidencePool([{claimId: "frozen", quotes: ["Atlas supports Linux."]}]);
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
console.log("PASS citation filtering and independent sources");
