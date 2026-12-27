import { resolve, dirname } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { withSuiteDirectories } from "./support/cli-helpers.ts";
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { signedScript } from "./support/visual-evidence.ts";
import { checks } from "./check.ts";
import assert from "node:assert/strict";
import { warmTargetMet, watchdogPairs, watchdogMedianLimitMs, watchdogLimitMs, firstTokenMs, performanceVerdict, performanceExitCode } from "./performance/verdict.ts";
import { commandSummary } from "./support/ci-summary.ts";
import { stageThreeResources } from "../src/capabilities/sandbox/resources.ts";
import { watchdogRow } from "./watchdog-summary.ts";

for (const [, ...commands] of Object.values(checks)) {
  assert.equal(commands.length, new Set(commands).size);
  for (const command of commands) assert(existsSync(command.split(" ")[0]!), command);
}

// Check actual command paths, including npm scripts and CI. Historical
// commands run only in pinned checkouts and are verified against those trees.
const historical = new Map([
  ["evals/v4-m0/run-all.ts", "c8c26684e178a10e90abd453521ff57b58657f19"],
  ["tests/v3/run-trust-profile-and-vault-writer.ts", "c8c26684e178a10e90abd453521ff57b58657f19"],
  ["evals/v4-m0/run-b03-proposal-baseline.ts", "137764e9387b47b40bba2c0505a24d3aff4abc30"],
  ["tests/stage3/run-watchdog.ts", "fe8f8232d09785f55d68a9df51518ed5129d9c50"],
]);
for (const [ref, entries] of [
  ["fe8f8232d09785f55d68a9df51518ed5129d9c50", ["tests/runtime/web-settings.ts", "tests/browser/search-interactions.ts"]],
  ["1c6623cbf703653dd3463a0ac1ad6aed0aef475f", ["tests/research/browser.ts", "tests/browser/fonts.ts"]],
] as const) {
  for (const file of [...entries, "tests/browser/capture-search.ts"]) {
    assert(existsSync(file), file);
    execFileSync("git", ["cat-file", "-e", ref + ":" + signedScript(file)]);
  }
}
assert.throws(() => signedScript("tests/browser/unknown.ts"), /Unregistered/);
const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
// Compare the explicit CI selection against the v4.0.1 delta. Never execute
// discovered paths automatically. Reuse the restore fixture's release commit.
const added = execFileSync("git", ["diff", "--name-only", "--diff-filter=A", "ae1b43ec53f8a51cbbbf848b1c6ca6095ca2fc0d",
  "HEAD", "--", "tests"], { encoding: "utf8" }).trim().split(/\r?\n/)
  .filter(file => file.endsWith(".ts") && !file.startsWith("tests/support/"));
const v41 = checks.v41.slice(1);
const migrations = ["tests/migration/schema-upgrades.ts 26 20", "tests/migration/schema-upgrades.ts 26 24", "tests/migration/schema-upgrades.ts 26 25"];
assert.deepEqual([...v41].sort(), [...added, ...migrations].sort(), "v4.1 test entries + parameterized migrations");
const delta = checks["v5-ci"].slice(1);
const expected = ["v5-m1","v5-m2","v5-m3","v5-m5","v5-m6","v5-m7"].flatMap(k => checks[k as keyof typeof checks].slice(1))
  .filter(cmd => cmd.startsWith("evals/") && cmd !== "evals/v5-m6/host.ts"); // --long includes the full M6 host path.
function verifyDelta(commands: string[]) {
  assert.deepEqual([...commands].sort(), [...expected].sort());
}
verifyDelta(delta);
assert.throws(() => verifyDelta(delta.slice(1)));
assert.throws(() => verifyDelta([delta[0]+" --wrong",...delta.slice(1)]));
// Run the real selector against a disposable failing first child. No CI summary writes.
await withSuiteDirectories("permissions", async dir => {
  const first = resolve(dir,delta[0]!);
  mkdirSync(dirname(first),{recursive:true});
  writeFileSync(first,"process.exitCode = 7;\n");
  const child = spawnSync(process.execPath,[resolve("tests/check.ts"),"v5-ci","--run"],{
    cwd:dir,env:{...process.env,GITHUB_STEP_SUMMARY:""},encoding:"utf8",windowsHide:true,
  });
  assert.equal(child.status,7,child.stderr);
  assert.ok(child.stdout.includes(`通过 0/${delta.length}，失败 1，未运行 ${delta.length-1}`));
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
    const ref = text === workflow && historical.get(file);
    if (ref) execFileSync("git", ["cat-file", "-e", ref + ":" + file]);
    else assert(existsSync(file), file);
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
  const fixture = stageThreeResources({ ...identity, jobId: "job_test_example" });
  const original = stageThreeResources({ ...identity, jobId: "job_example" });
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

assert(warmTargetMet(Array(5).fill(60_000)));
assert(!warmTargetMet([1, 2, 3, 4, 60_001]));
assert(!warmTargetMet([1, 2, 3, 4]));
// Preserve all signed scenarios, request assertions, alternating order and teardown.
const original = execFileSync("git", ["cat-file", "blob", "0e560810ec09269e18d5e03cb01113d2fb6673fc"], { encoding: "utf8" });
const current = readFileSync("tests/performance/watchdog.ts", "utf8").replaceAll("\r\n", "\n");
const prefix = original.slice(0, original.indexOf("    const p95AddedMs ="));
assert(current.startsWith(prefix.replace("sample <= 30", `sample <= ${watchdogPairs}`)));
assert(current.endsWith(original.slice(original.indexOf("      baseline: { p50: percentile"))));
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
    checkout: "candidate", durationMs: 1000 * n,
  })),
  { command: "node tests/example/run-a.ts --paired", status: "FAIL", checkout: "PRIVATE", browser: "PRIVATE", durationMs: 42 },
  { command: "node tests/example/run-b.ts", status: "NOT_RUN", checkout: "candidate", durationMs: 0 },
]);
assert.match(summary, /tests\/example\/run-a\.ts \(paired\)/);
assert.doesNotMatch(summary, /PRIVATE|run-case-0/);
assert.doesNotMatch(commandSummary([{ command: "node private/account/file.ts", status: "FAIL",
  checkout: "candidate", durationMs: 0 }]), /private|account|file\.ts/);
assert.match(summary, /FAIL.*run-a\.ts[\s\S]*NOT_RUN.*run-b\.ts[\s\S]*run-case-5[\s\S]*run-case-1/);
console.log("PASS: commands, scratch cleanup, performance verdicts, measurement errors, summary ordering and redaction");
