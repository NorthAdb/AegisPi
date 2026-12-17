import { watchdogLimitMs } from "./performance/verdict.ts";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Parse only the fixed numeric fields. The signed fixture prints paired arrays
// on latency failure and aggregate percentiles on success. Never infer a pass
// from a number alone, especially if shutdown failed after a valid measurement.
export function watchdogRow(name: string, outcome: string, log: string) {
  const match = /"p95AddedMs":(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)[,}]/i.exec(log);
  const p95 = match && Number(match[1]);
  const complete = log.includes('"samples":30,"extraModelRequests":0,');
  const reason = p95 !== null && p95 > watchdogLimitMs ? "配对增量超限" :
    outcome === "success" && complete && p95 !== null ? "达标" : "未完成或其他失败，查原始日志";
  return `|${name}|${outcome}|${p95 === null ? "—" : p95.toFixed(3)}|${reason}|`;
}

if (import.meta.main) {
  const { RUNNER_TEMP, GITHUB_STEP_SUMMARY } = process.env;
  if (!RUNNER_TEMP || !GITHUB_STEP_SUMMARY) throw Error("Missing Actions summary paths");
  const lines = [
    "### 循环熔断与额外耗时",
    `每组交替测量 30 对完整会话，增量 p95 ≤ ${watchdogLimitMs} ms，额外模型请求必须为零。两组独立判定。`, "",
    "|版本|步骤结果|增量 p95 (ms)|诊断|", "|---|---|---:|---|",
  ];
  for (const [i, label] of ["候选", "知识库签收版（现行阈值）"].entries()) {
    const outcome = process.argv[2 + i];
    if (!outcome || (i && process.platform !== "linux")) continue;
    let log = "";
    try { log = readFileSync(join(RUNNER_TEMP, i ? "signed.log" : "candidate.log"), "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    lines.push(watchdogRow(label, outcome, log));
  }
  appendFileSync(GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}
