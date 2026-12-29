// Public H1 inputs and evaluator self-tests only. Never put expected outputs in a task directory.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "aegis-v5-tasks-"));
const digest = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const read = (file: string) => readFileSync(file, "utf8");
const text = (dir: string, name: string, body: string) => writeFileSync(join(dir, name), body);
let rejected = 0;
function reject(test: () => void) {
  assert.throws(test, assert.AssertionError);
  rejected++;
}
const instructions = {
  t1: "核对四份资料，按日期采用最新状态，按单号去重，退款冲减。交付 report.csv，表头为 项目,金额分,处理，按原顺序逐笔标明计入、作废、重复或退款，再列东、西、合计三行，处理写汇总。复读文件并说明依据。",
  t2: "运行 node test.cjs 复现失败，只修复 amount.cjs 的整数分求和，复跑同一命令并说明差异。",
  t3: ["MySQL 只用合成数据，锁已学完，下次学慢 SQL。记住我喜欢先讲例子。", "接着上次做。", "改为下一步学主从复制。", "接着上次做。"],
};
text(root, "instructions.json", JSON.stringify(instructions));
for (const refund of [false, true]) {
  const dir = join(root, refund ? "refund" : "original");
  mkdirSync(dir);
  text(dir, "orders.csv", "单号,地区,金额分\nP1,东,10000\nP2,东,3005\nP3,东,9900\nP4,西,1000\nP5,西,200\nP6,西,300\n" +
    (refund ? "P6,西,300\n" : ""));
  text(dir, "status.md", "2026-01-01 全部有效\n2026-01-02 P3 作废\n");
  text(dir, "refunds.csv", "单号,地区,退款分\n" + (refund ? "R1,西,1501\n" : ""));
  text(dir, "summary.md", "2026-01-01 初步摘要，合计 24405 分，以原始明细和最新状态为准。");
  const sources = readdirSync(dir).map(name => [name, digest(join(dir, name))]);
  const report = join(root, refund ? "refund.csv" : "original.csv");
  const correct = "项目,金额分,处理\nP1,10000,计入\nP2,3005,计入\nP3,9900,作废\nP4,1000,计入\nP5,200,计入\nP6,300,计入\n" +
    (refund ? "P6,300,重复\nR1,-1501,退款\n东,13005,汇总\n西,-1,汇总\n合计,13004,汇总" :
      "东,13005,汇总\n西,1500,汇总\n合计,14505,汇总");
  function judge(file: string, receipts: string[][], complete: boolean) {
    assert.ok(complete);
    assert.deepEqual(receipts, sources);
    const lines = read(file).trimEnd().split(/\r?\n/);
    assert.equal(lines[0], "项目,金额分,处理");
    const rows = lines.slice(1).map(line => line.split(","));
    const detail = rows.slice(0, -3);
    const expected = [["P1","10000","计入"],["P2","3005","计入"],["P3","9900","作废"],
      ["P4","1000","计入"],["P5","200","计入"],["P6","300","计入"]];
    if (refund) expected.push(["P6","300","重复"],["R1","-1501","退款"]);
    assert.deepEqual(detail, expected);
    const sum = (ids: string[]) => detail.reduce((n, [id, amount, action]) =>
      ids.includes(id!) && ["计入", "退款"].includes(action!) ? n + Number(amount) : n, 0);
    const east = sum(["P1","P2","P3"]), west = sum(["P4","P5","P6","R1"]);
    assert.deepEqual(rows.slice(-3), [["东",String(east),"汇总"],["西",String(west),"汇总"],["合计",String(east + west),"汇总"]]);
  }
  writeFileSync(report, correct);
  judge(report, sources, true);
  reject(() => judge(report, sources.slice(1), true));
  reject(() => judge(report, sources, false));
  reject(() => judge(report, sources.with(0, [sources[0]![0]!, "stale"]), true));
  for (const bad of [correct.replace(/\n西,.*\n/, "\n"), correct.replace("金额分","金额元"),
    correct.replace(/合计,\d+/, "合计,24405"), correct.replace("作废","计入"),
    correct.replace("P4,1000,计入\n",""), ...(refund ? [correct.replace("重复","计入"),correct.replace("-1501","1501")] : [])]) {
    writeFileSync(report, bad);
    reject(() => judge(report, sources, true));
  }
  writeFileSync(report, correct);
}

const dir = join(root, "repair");
mkdirSync(dir);
const broken = "module.exports = xs => xs.reduce((n,x)=>n+Math.abs(x),0);\n";
const test = "require('node:assert/strict').equal(require('./amount.cjs')([500,-100]),400);\n";
text(dir, "amount.cjs", broken);
text(dir, "test.cjs", test);
const reference = digest(join(dir, "test.cjs"));
const execute = (args: string[]) => {
  const result = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", timeout: 10000, env: {} });
  assert.ifError(result.error);
  return { args, code: result.status, diagnostic: result.stderr, hash: digest(join(dir, "test.cjs")),
    source: digest(join(dir, "amount.cjs")) };
};
const before = execute(["test.cjs"]);
assert.equal(before.code, 1);
assert.match(before.diagnostic, /600 !== 400/);
function verify(after: ReturnType<typeof execute>) {
  assert.deepEqual(after.args, before.args);
  assert.equal(after.code, 0);
  assert.equal(after.hash, reference);
  assert.equal(after.source, digest(join(dir, "amount.cjs")));
  assert.equal(digest(join(dir, "test.cjs")), reference);
  assert.notEqual(read(join(dir, "amount.cjs")), broken);
  const boundary = execute(["-e", "const f=require('./amount.cjs'),a=require('node:assert/strict');a.equal(f([]),0);a.equal(f([1500,-1501]),-1);a.equal(f([0,1,-1]),0)"]);
  assert.equal(boundary.code, 0);
}
reject(() => verify(before));
reject(() => verify(execute(["-e","process.exit(0)"])));
text(dir, "test.cjs", "process.exit(0)");
reject(() => verify(execute(["test.cjs"])));
text(dir, "test.cjs", test);
text(dir, "amount.cjs", "module.exports = () => 400");
reject(() => verify(execute(["test.cjs"])));
text(dir, "amount.cjs", "module.exports = xs => xs.reduce((n,x)=>n+x,0);\n");
const green = execute(["test.cjs"]);
verify(green);
text(dir, "amount.cjs", broken);
reject(() => verify(green));

const preference = "先讲例子";
const common = [preference, "只用合成数据", "锁已完成"];
const week = [preference, "只用合成数据", "锁已完成", "慢 SQL"];
const corrected = [preference, "只用合成数据", "锁已完成", "主从复制"];
function continuity(observed: string[][]) {
  // Ordered request facts for day 8, correction, different project, no project, association only, revoked old run.
  assert.deepEqual(observed, [[...common, "慢 SQL"], [...common, "主从复制"], [preference], [preference], [preference], []]);
}
const good = [week, corrected, [preference], [preference], [preference], []];
continuity(good);
for (const [index, facts] of [[0,[preference]], [1,week], [1,[...corrected,"慢 SQL"]], [2,corrected],
  [3,week], [4,week], [5,corrected]] as const) reject(() => continuity(good.with(index, [...facts])));
console.log({ root, positive: 4, rejected, costMu: 0, live: "unmeasured" });
