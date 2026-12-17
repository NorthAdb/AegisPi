import { existsSync } from "node:fs";
import { checks } from "./check.ts";
import assert from "node:assert/strict";
import { firstTokenMs, performanceVerdict, performanceExitCode } from "./performance/verdict.ts";
import { commandSummary } from "./support/ci-summary.ts";
import { watchdogRow } from "./watchdog-summary.ts";

for (const [, ...commands] of Object.values(checks)) {
  assert.equal(commands.length, new Set(commands).size);
  for (const command of commands) assert(existsSync(command.split(" ")[0]!), command);
}

const pass = { passed: true };
const complete = {
  govOpenIncrement: pass, bareFork50History: pass, firstTokenUnderLoad: pass,
  sandboxWarmTwoPhase: pass, browserCore: pass,
};
assert.equal(performanceVerdict(complete).status, "PASS");
for (const key of Object.keys(complete)) {
  const missing = { ...complete, [key]: {} };
  assert.deepEqual(performanceVerdict(missing), { status: "INCOMPLETE", incomplete: [key], failed: [], missedTargets: [] });
  assert.equal(performanceVerdict({ ...complete, [key]: { passed: false } }).status, "FAIL");
}
assert.equal(performanceVerdict({ browserCore: { passed: false } }).status, "FAIL");
const slow = { ...complete, sandboxWarmTwoPhase: { passed: true, targetMet: false } };
assert.equal(performanceVerdict(slow).status, "TARGET_MISSED");
assert.equal(performanceVerdict({ ...slow, browserCore: {} }).status, "INCOMPLETE");
assert.equal(performanceVerdict({ ...slow, sandboxWarmTwoPhase: { passed: false, targetMet: false } }).status, "FAIL");
assert.deepEqual((["PASS", "FAIL", "INCOMPLETE", "TARGET_MISSED"] as const).map(performanceExitCode), [0, 1, 2, 3]);
assert.equal(firstTokenMs("首 Token 123 ms"), 123);
assert.equal(firstTokenMs(" 12.5 ms "), 12.5);
for (const bad of ["-", "", "100 s", "1 ms 2 ms", "-5 ms"]) assert.equal(firstTokenMs(bad), undefined);

const log = '{"samples":30,"extraModelRequests":0,"p95AddedMs":20}';
assert.match(watchdogRow("candidate", "success", log), /达标/);
assert.match(watchdogRow("candidate", "failure", log), /其他失败/);
assert.match(watchdogRow("candidate", "failure", 'AssertionError: {"p95AddedMs":20.001,"times":[]}'), /配对增量超限/);
assert.match(watchdogRow("candidate", "failure", ""), /未完成/);

const summary = commandSummary([
  ...Array.from({ length: 6 }, (_, n) => ({
    command: "node tests/example/run-case-" + n + ".ts --out PRIVATE", status: "PASS" as const,
    checkout: "candidate", durationMs: 1000 * n,
  })),
  { command: "node tests/example/run-a.ts --paired", status: "FAIL", checkout: "PRIVATE", browser: "PRIVATE", durationMs: 42 },
  { command: "node tests/example/run-b.ts", status: "NOT_RUN", checkout: "candidate", durationMs: 0 },
]);
assert.match(summary, /run-a\.ts \(paired\)/);
assert.doesNotMatch(summary, /PRIVATE|run-case-0/);
assert.match(summary, /FAIL.*run-a\.ts[\s\S]*NOT_RUN.*run-b\.ts[\s\S]*run-case-5[\s\S]*run-case-1/);
console.log("PASS: performance verdicts, measurement errors, summary ordering and redaction");
