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
  { id: "B02", script: "evals/v4-m0/run-b02-retrieval-baseline.ts", timeoutMs: 180_000 },
  { id: "B03", script: "evals/v4-m0/run-b03-proposal-baseline.ts", timeoutMs: 240_000 },
  { id: "B04", script: "evals/v4-m0/run-b04-scanner-baseline.ts", timeoutMs: 240_000 },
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

const results: Array<{
  id: M0SuiteSpec["id"];
  command: string;
  status: "PASS" | "FAIL";
  exitCode: number | null;
  durationMs: number;
  summary?: Record<string, unknown> | null;
  stderrTail?: string;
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
  const passed = run.status === 0 && parsed?.status === "PASS";
  if (!passed) allPassed = false;
  results.push({
    id: suite.id,
    command: `node ${suite.script}`,
    status: passed ? "PASS" : "FAIL",
    exitCode: run.status,
    durationMs,
    ...(passed
      ? { summary: parsed ? { id: parsed.id, status: parsed.status } : null }
      : { stderrTail: (run.stderr ?? "").trim().split(/\r?\n/).slice(-20).join("\n").slice(-2400) }),
  });
}

console.log(JSON.stringify({
  milestone: "M0",
  status: allPassed ? "PASS" : "FAIL",
  environment: benchEnvironment(),
  results,
}));

if (!allPassed) process.exit(1);
