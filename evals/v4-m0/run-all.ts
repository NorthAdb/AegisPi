import { spawnSync } from "node:child_process";
import path from "node:path";
import { benchEnvironment } from "../cognitive-bench/support.ts";

interface M0SuiteSpec {
  readonly id: "B01" | "G04" | "B02" | "B03" | "B04";
  readonly script: string;
  readonly timeoutMs: number;
}

const SUITES: readonly M0SuiteSpec[] = [
  { id: "B01", script: "evals/v4-m0/run-b01-axis-a-regression.ts", timeoutMs: 60_000 },
  { id: "G04", script: "tests/v4/run-g04-cli-boundary.ts", timeoutMs: 60_000 },
  { id: "B02", script: "evals/v4-m0/run-b02-retrieval-baseline.ts", timeoutMs: 300_000 },
  { id: "B03", script: "evals/v4-m0/run-b03-proposal-baseline.ts", timeoutMs: 300_000 },
  { id: "B04", script: "evals/v4-m0/run-b04-scanner-baseline.ts", timeoutMs: 300_000 },
];

function parseLastJsonLine(stdout: string): Record<string, unknown> | null {
  const lines = stdout.trim().split(/\r?\n/).filter((line) => line.trim().startsWith("{"));
  const last = lines.at(-1);
  if (!last) return null;
  try {
    const parsed = JSON.parse(last) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function summarizeSuite(id: M0SuiteSpec["id"], parsed: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!parsed) return null;
  if (id === "B01") {
    return {
      id: parsed.id,
      status: parsed.status,
      orderInvarianceVerified: parsed.orderInvarianceVerified,
      counterexamplesPassed: parsed.counterexamplesPassed,
    };
  }
  if (id === "G04") {
    return {
      id: parsed.id,
      status: parsed.status,
      fixtureCaseCount: parsed.fixtureCaseCount,
      realRepoFoundation: parsed.realRepoFoundation,
    };
  }
  if (id === "B02") {
    const selfTests = parsed.scorerSelfTests as { caseIds?: unknown[] } | undefined;
    return {
      id: parsed.id,
      status: parsed.status,
      matchesFrozenBaseline: parsed.matchesFrozenBaseline,
      scorerSelfTestCount: Array.isArray(selfTests?.caseIds) ? selfTests.caseIds.length : 0,
      overall: parsed.overall,
      failedSamples: parsed.failedSamples,
    };
  }
  if (id === "B03") {
    return {
      id: parsed.id,
      status: parsed.status,
      scenarioCount: parsed.scenarioCount,
      primaryScenarioCount: parsed.primaryScenarioCount,
      controlScenarioCount: parsed.controlScenarioCount,
      v3BaselineCounts: parsed.v3BaselineCounts,
      v3AgainstV4TargetGate: parsed.v3AgainstV4TargetGate,
    };
  }
  const triggered = parsed.scannerClassesActuallyTriggered;
  return {
    id: parsed.id,
    status: parsed.status,
    totalSamples: parsed.totalSamples,
    scannerClassesTriggeredCount: Array.isArray(triggered) ? triggered.length : 0,
    byGroup: parsed.byGroup,
    rejectionBreakdown: parsed.rejectionBreakdown,
  };
}

function tailText(text: string | null | undefined, maxLines = 20, maxChars = 2400): string {
  return (text ?? "").trim().split(/\r?\n/).slice(-maxLines).join("\n").slice(-maxChars);
}

const results: Array<{
  id: M0SuiteSpec["id"];
  command: string;
  status: "PASS" | "FAIL";
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  spawnError: string | null;
  failureReason: string | null;
  durationMs: number;
  summary?: Record<string, unknown> | null;
  stderrTail?: string;
  stdoutTail?: string;
}> = [];

let allPassed = true;

for (const suite of SUITES) {
  const startedAt = performance.now();
  const run = spawnSync(process.execPath, [path.resolve(suite.script)], {
    encoding: "utf8",
    cwd: process.cwd(),
    timeout: suite.timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  const durationMs = Math.round(performance.now() - startedAt);
  const parsed = parseLastJsonLine(run.stdout ?? "");
  const errCode = (run.error as NodeJS.ErrnoException | undefined)?.code ?? null;
  const timedOut = errCode === "ETIMEDOUT";
  const spawnError = run.error ? `${run.error.name}${errCode ? `(${errCode})` : ""}: ${run.error.message}` : null;
  const idMatched = parsed?.id === suite.id;
  const passed = run.status === 0 && !run.error && run.signal === null && parsed?.status === "PASS" && idMatched;
  const failureReason = passed
    ? null
    : timedOut
      ? `timeout_exceeded_${suite.timeoutMs}ms`
      : run.error
        ? `spawn_error:${errCode ?? run.error.name}`
        : run.signal !== null
          ? `terminated_by_signal:${run.signal}`
          : run.status !== 0
            ? `non_zero_exit:${String(run.status)}`
            : !parsed
              ? "missing_or_invalid_json_output"
              : !idMatched
                ? `suite_id_mismatch:expected_${suite.id}_got_${String(parsed.id)}`
                : `suite_status_${String(parsed.status)}`;
  if (!passed) allPassed = false;
  results.push({
    id: suite.id,
    command: `node ${suite.script}`,
    status: passed ? "PASS" : "FAIL",
    exitCode: run.status,
    signal: run.signal,
    timedOut,
    spawnError,
    failureReason,
    durationMs,
    ...(passed
      ? { summary: summarizeSuite(suite.id, parsed) }
      : {
          stderrTail: tailText(run.stderr),
          stdoutTail: tailText(run.stdout, 10, 1200),
        }),
  });
}

console.log(JSON.stringify({
  milestone: "M0",
  status: allPassed ? "PASS" : "FAIL",
  environment: benchEnvironment(),
  results,
}));

if (!allPassed) process.exit(1);
