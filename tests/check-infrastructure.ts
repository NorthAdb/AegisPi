import { resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { withSuiteDirectories } from "./support/cli-helpers.ts";
import { existsSync, readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { checks } from "./check.ts";
import assert from "node:assert/strict";
import { firstTokenMs, warmTargetMet, watchdogPairs, watchdogMedianLimitMs, watchdogLimitMs, performanceVerdict, performanceExitCode } from "./performance/verdict.ts";
import { commandSummary } from "./support/ci-summary.ts";
import { sandboxResources } from "../src/capabilities/sandbox/resources.ts";
import { watchdogRow } from "./watchdog-summary.ts";

for (const [, ...commands] of Object.values(checks)) {
  assert.equal(commands.length, new Set(commands).size);
  for (const command of commands) assert(existsSync(command.split(" ")[0]!), command);
}

const workflow = readFileSync(".github/workflows/ci.yml", "utf8").replaceAll("\r\n", "\n");
const v41 = checks.v41.slice(1);
for (const required of ["tests/governance/installation.ts","tests/governance/project-schema.ts",
  "tests/runtime/in-flight-revocation-batch3.ts","tests/browser/in-flight-revocation.ts"]) assert(v41.includes(required));
assert.doesNotMatch(workflow, /git archive|git worktree|--baseline|install-v25|tests\/migration\//);
const delta = checks["v5-ci"].slice(1);
// Inventory only. Never run a file merely because it was discovered.
const helpers = new Set(["evals/v5-m2/host.ts", "evals/v5-m6/prepare.ts", "evals/v5-m7/console.ts"]);
const expected = readdirSync("evals").filter(name => /^v5-m[1-7]$/.test(name))
  .flatMap(dir => readdirSync("evals/" + dir).filter(file => file.endsWith(".ts"))
    .map(file => "evals/" + dir + "/" + file))
  .filter(file => !helpers.has(file));
expected.push("evals/v5-m6/host.ts --long","tests/runtime/work-baseline.ts","tests/browser/launch-boundary.ts");
expected.push("tests/browser/todo-draft.ts");
expected.push("tests/browser/local-review.ts");
expected.push("tests/runtime/git-scale.ts","tests/runtime/writeback-races.ts","tests/governance/file-history.ts",
  "tests/governance/desktop-shortcut.ts","tests/runtime/text-continuation.ts");
expected.push("tests/governance/task-facts.ts","tests/runtime/unsent-recovery.ts","tests/governance/learning-note.ts","tests/browser/learning-note.ts","tests/governance/desktop-device.ts","tests/browser/desktop.ts");
expected.push("tests/runtime/pinned-cancellation.ts", "tests/runtime/stream-recovery.ts", "tests/runtime/mcp.ts",
  "tests/runtime/code-mode.ts", "tests/security/tool-image-validation.ts", "tests/governance/late-usage.ts",
  "tests/runtime/routines-worker.ts", "tests/runtime/operator-workspace.ts");
assert(!new Set<string>(checks["v5-m1"].slice(1)).has("tests/runtime/sdk-contracts.ts"));
assert.match(readFileSync("tests/runtime/sdk-compat.ts","utf8"), /spawnSync\(process.execPath, \["tests\/runtime\/sdk-contracts\.ts"/);
const regression = readFileSync("tests/suites/regression.ts","utf8");
for (const [job,entry] of [["linux-governance","governance/storage-and-budget"],
  ["linux-docker-and-browser-e2e","runtime/background-worker"],["v41","runtime/operations"]] as const) {
  const file = "tests/"+entry+".ts";
  assert(regression.includes(`script: "${file}"`));
  const steps = workflow.split("\n  "+job+":")[1]!.split(/\n  [a-z][\w-]*:/)[0]!;
  assert.equal(steps.split("run: node "+file+"\n").length,2);
  if (entry==="runtime/operations") {
    assert(steps.includes("AEGIS_CI_WINDOWS_ACCOUNT: '1'\n        if: runner.os == 'Windows'\n        run: node "+file));
    assert(existsSync("tests/runtime/windows-account.ps1"));
  }
}
for (const os of ["Windows","Linux"]) {
  const step = workflow.split("      - name: "+os+" 实际浏览器")[1]?.split("\n      - name:")[0];
  assert(step?.includes("if: runner.os == '"+os+"'"));
  const scripts = step!.trimEnd().split("\n").map(line=>line.trim()).filter(line=>line.endsWith("--browser"));
  assert.deepEqual(scripts,["v5-m5/report","v5-m6/host","v5-m7/host-recovery","v5-m7/continuation"]
    .map(name=>"node evals/"+name+".ts --browser"));
  if (os==="Windows") assert(step!.includes("$PSNativeCommandUseErrorActionPreference = $true"));
}

function verifyDelta(commands: string[]) {
  assert.deepEqual([...commands].sort(), [...expected].sort());
}
verifyDelta(delta);
assert.throws(() => verifyDelta(delta.slice(1)));
assert.throws(() => verifyDelta(["tests/missing-entry.ts", ...delta.slice(1)]));
assert.throws(() => verifyDelta([delta[0]+" --wrong",...delta.slice(1)]));
// Run the real selector against a disposable failing first child. No CI summary writes.
await withSuiteDirectories("permissions", async dir => {
  const first = resolve(dir,delta[0]!);
  mkdirSync(dirname(first),{recursive:true});
  for (const expectedStatus of [1, 7]) {
    // Missing module, then a valid module that exits nonzero.
    if (expectedStatus === 7) writeFileSync(first,"process.exitCode = 7;\n");
    const child = spawnSync(process.execPath,[resolve("tests/check.ts"),"v5-ci","--run"],{
      cwd:dir,env:{...process.env,GITHUB_STEP_SUMMARY:""},encoding:"utf8",windowsHide:true,
    });
    assert.equal(child.status,expectedStatus,child.stderr);
    if (expectedStatus === 1) assert.match(child.stderr, /MODULE_NOT_FOUND/);
    assert.ok(child.stdout.includes(`通过 0/${delta.length}，失败 1，未运行 ${delta.length-1}`));
  }
}, { keepData:false });
assert.throws(() => verifyDelta([...delta,delta[0]!]));
assert.equal(workflow.match(/run: node tests\/check\.ts v5-ci --run\s*$/gm)?.length,1);
const windows = [...checks["compatibility-ci"].slice(1), ...v41, ...delta];
assert.equal(windows.length, new Set(windows).size, "Duplicate Windows CI command");
for (const command of checks.compatibility.slice(1)) assert(windows.includes(command), command);
assert.equal(workflow.match(/run: node tests\/check\.ts compatibility-ci --run\s*$/gm)?.length, 1);
assert.equal(workflow.match(/run: node tests\/check\.ts v41 --run\s*$/gm)?.length, 1);
const manifest = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
for (const text of [workflow, ...Object.values(manifest.scripts)]) {
  for (const [, file] of text.matchAll(/\bnode ((?:tests|evals)\/[\w/-]+\.ts)\b/g)) {
    assert(file);
    assert(existsSync(file), file);
  }
  for (const [, task] of text.matchAll(/\bnpm run ((?:test|eval):[\w:-]+)/g)) {
    assert(task && Object.hasOwn(manifest.scripts, task), task);
  }
}
const scratch: string[] = [];
for (const fail of [false, true]) {
  const run = withSuiteDirectories("permissions", async (dir, evidence, retain) => {
    scratch.push(dir);
    assert(existsSync(evidence) && !retain);
    if (fail) throw new Error("fixture interrupted");
  }, { keepData: false });
  if (fail) await assert.rejects(run, /fixture interrupted/);
  else await run;
}
assert.equal(new Set(scratch).size, 2);
for (const dir of scratch) assert(!existsSync(dir));

for (const phase of ["acquisition", "execution"] as const) {
  const identity = { installationId: "test", runtimeEpoch: "epoch", phase, attempt: 1 };
  const fixture = sandboxResources({ ...identity, jobId: "job_test_example" });
  const original = sandboxResources({ ...identity, jobId: "job_example" });
  assert.equal(new Set(fixture.map(r => r.name)).size, fixture.length);
  for (const resource of fixture) {
    assert(resource.name.startsWith(phase === "acquisition" ? "aegispi-test-fetch-" : "aegispi-test-offline-"));
    assert(resource.name.length <= 63);
    assert.equal(resource.labels["io.aegispi.stage3.role"], resource.role);
  }
  for (const resource of original) assert.match(resource.name, /^aegispi-s3-[a-f0-9]{32}-[a-z]+$/);
}

const pass = { passed: true };
const complete = {
  bareFork50History: pass, firstTokenUnderLoad: pass,
  sandboxWarmTwoPhase: pass,
};
assert.equal(performanceVerdict(complete).status, "PASS");
for (const key of Object.keys(complete)) {
  const missing = { ...complete, [key]: {} };
  assert.deepEqual(performanceVerdict(missing), { status: "INCOMPLETE", incomplete: [key], failed: [], missedTargets: [] });
  assert.equal(performanceVerdict({ ...complete, [key]: { passed: false } }).status, "FAIL");
}
assert.equal(performanceVerdict({ bareFork50History: { passed: false } }).status, "FAIL");
const slow = { ...complete, sandboxWarmTwoPhase: { passed: true, targetMet: false } };
assert.equal(performanceVerdict(slow).status, "TARGET_MISSED");
assert.equal(performanceVerdict({ ...slow, bareFork50History: {} }).status, "INCOMPLETE");
assert.equal(performanceVerdict({ ...slow, sandboxWarmTwoPhase: { passed: false, targetMet: false } }).status, "FAIL");
assert.deepEqual((["PASS", "FAIL", "INCOMPLETE", "TARGET_MISSED"] as const).map(performanceExitCode), [0, 1, 2, 3]);

assert.equal(firstTokenMs("首 Token 123 ms"), 123);
assert.equal(firstTokenMs(" 12.5 ms "), 12.5);
for (const bad of ["-", "", "100 s", "1 ms 2 ms", "-5 ms"]) assert.equal(firstTokenMs(bad), undefined);
assert(warmTargetMet(Array(5).fill(60_000)));
assert(!warmTargetMet([1, 2, 3, 4, 60_001]));
assert(!warmTargetMet([1, 2, 3, 4]));
// Compare the unchanged timed workload, physical sends, alternating order and teardown.
const current = readFileSync("tests/performance/watchdog.ts", "utf8").replaceAll("\r\n", "\n");
const start = current.indexOf("  const times: number[][] = [[], []];");
assert(start >= 0);
assert.equal(createHash("sha256").update(current.slice(start)).digest("hex"),
  "73bfc3ea1d12582a4341ff89f06f8cc96e7768ca9ee0cb0c56a1c4db16c108c9");
assert.equal(watchdogPairs, 60);
assert(current.includes(`sample <= ${watchdogPairs}`));
assert(current.includes(`assert.ok(p50AddedMs <= ${watchdogMedianLimitMs} && p95AddedMs <= ${watchdogLimitMs},`));
const log = JSON.stringify({ samples: watchdogPairs, extraModelRequests: 0,
  p50AddedMs: watchdogMedianLimitMs, p95AddedMs: watchdogLimitMs });
assert.match(watchdogRow("candidate", "success", log), /达标/);
assert.match(watchdogRow("candidate", "failure", log), /其他失败/);
assert.match(watchdogRow("candidate", "success", log.replace(":60,", ":30,")), /未完成/);
assert.match(watchdogRow("candidate", "success", log.replace(":0,", ":1,")), /未完成/);
for (const field of ["p50AddedMs", "p95AddedMs"]) {
  const over = JSON.parse(log);
  over[field] += .001;
  assert.match(watchdogRow("candidate", "failure", JSON.stringify(over)), /配对增量超限/);
}
assert.match(watchdogRow("candidate", "failure", ""), /未完成/);

const summary = commandSummary([
  ...Array.from({ length: 6 }, (_, n) => ({
    command: "node tests/example/run-case-" + n + ".ts --out PRIVATE", status: "PASS" as const,
    durationMs: 1000 * n,
  })),
  { command: "node tests/example/run-a.ts --paired", status: "FAIL", browser: "PRIVATE", durationMs: 42 },
  { command: "node tests/example/run-b.ts --long", status: "NOT_RUN", durationMs: 0 },
]);
assert.match(summary, /tests\/example\/run-a\.ts \(paired\)/);
assert.match(summary, /run-b\.ts \(long\)/);
assert.doesNotMatch(summary, /PRIVATE|run-case-0/);
assert.doesNotMatch(commandSummary([{ command: "node private/account/file.ts", status: "FAIL",
  durationMs: 0 }]), /private|account|file\.ts/);
assert.match(summary, /FAIL.*run-a\.ts[\s\S]*NOT_RUN.*run-b\.ts[\s\S]*run-case-5[\s\S]*run-case-1/);
console.log("PASS: commands, scratch cleanup, performance verdicts, measurement errors, summary ordering and redaction");
