import { appendFileSync } from "node:fs";

export type Row = {
  command: string; checkout: string; browser?: string;
  status: "PASS" | "FAIL" | "NOT_RUN"; durationMs: number;
};

// Only fixed test identifiers go into the job summary. Never echo arguments,
// scratch paths, screenshots, model output or child stderr.
export function commandSummary(rows: readonly Row[]): string {
  const failed = rows.filter(row => row.status !== "PASS");
  const slowest = rows.filter(row => row.status === "PASS")
    .sort((a, b) => b.durationMs - a.durationMs).slice(0, 5);
  const lines = [
    "### 必跑子命令（不含独立诊断和截图完整性检查）",
    "",
    `记录 ${rows.length} 条，其中失败或未运行 ${failed.length} 条。表末列出最慢的五条通过项。`,
    "",
    "|状态|脚本|检出版本|浏览器|秒|",
    "|---|---|---|---|---:|",
  ];
  for (const row of [...failed, ...slowest]) {
    const script = row.command.match(/^(?:node )?(?:<candidate>\/)?((?:tests|evals)\/[a-z0-9-]+\/[a-z0-9-]+\.ts)(?= |$)/)?.[1] ?? "unknown";
    const mode = row.command.match(/ --(paired|existing|motion|trace|views|full|check-foundation)(?= |$)/)?.[1];
    const source = /^(candidate|knowledge-baseline|research-baseline)$/.test(row.checkout) ? row.checkout : "unknown";
    const browser = /^(edge|chrome|default)$/.test(row.browser ?? "") ? row.browser : "—";
    lines.push(`|${row.status}|${script}${mode ? " (" + mode + ")" : ""}|${source}|${browser}|${(row.durationMs / 1000).toFixed(2)}|`);
  }
  return lines.join("\n") + "\n";
}

export function publishCommandSummary(rows: readonly Row[]): void {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (process.env.GITHUB_ACTIONS === "true" && file) appendFileSync(file, commandSummary(rows));
}
