import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BudgetReservationRow } from "../governance/budget.ts";
import { summarizeLowCacheCost } from "../governance/runs.ts";

type Step = { category: "model" | "tool"; startedAt: number; durationMs: number | null };

function traceRun(gov: DatabaseSync, pi: DatabaseSync, runId: string): string | null {
  const run = gov.prepare(`SELECT runtime_epoch, conversation_id, first_entry_id, last_entry_id, started_at, ended_at, status
    FROM conversation_runs WHERE run_id = ?`).get(runId);
  if (!run || run.first_entry_id == null || typeof run.started_at !== "number") return null;
  const manifest = gov.prepare("SELECT trace_identity FROM runtime_epochs WHERE runtime_epoch = ?").get(run.runtime_epoch!);
  if (!manifest || !pi.prepare(`SELECT 1 FROM entries
    WHERE json_extract(record, '$.data.traceIdentity') = ?
      AND json_extract(record, '$.kind') = 'aegis.lineage_anchor' LIMIT 1`)
    .get(manifest.trace_identity!)) return null;

  const first = Number(run.first_entry_id);
  const stop = gov.prepare(`SELECT min(first_entry_id) AS id FROM conversation_runs
    WHERE runtime_epoch = ? AND conversation_id = ? AND first_entry_id > ?`).get(run.runtime_epoch!, run.conversation_id!, first);
  const last = run.last_entry_id ?? (typeof stop?.id === "number" ? stop.id - 1 : Number.MAX_SAFE_INTEGER);
  const tools = pi.prepare(`SELECT json_extract(record, '$.model[0].timestamp') AS ended_at,
      json_extract(record, '$.model[0].durationMs') AS duration_ms
    FROM entries WHERE conversation_id = ? AND id >= ? AND id <= ?
      AND json_extract(record, '$.kind') = 'pi.tool-result'`).all(run.conversation_id!, first, last);
  const requests = gov.prepare(`SELECT r.state, r.actual_mu, r.upper_mu, r.input_tokens, r.cache_read_tokens, r.cache_write_tokens,
      r.reserved_at, (SELECT min(a.occurred_at) FROM audit_events a WHERE a.entity_id = r.request_id
        AND a.entity_type = 'budget_reservation' AND a.event_type IN ('budget_settled', 'budget_charged_bound', 'budget_released')) AS ended_at
    FROM budget_reservations r JOIN conversation_run_tasks t ON t.runtime_epoch = r.runtime_epoch
      AND t.pi_task_id = CAST(json_extract(r.binding_json, '$.piTaskId') AS TEXT)
    WHERE t.run_id = ? ORDER BY r.reserved_at`).all(runId) as unknown as Array<BudgetReservationRow & { ended_at: number | null }>;
  const steps: Step[] = requests.map((row) => ({
    category: "model", startedAt: row.reserved_at,
    durationMs: row.ended_at === null ? null : Math.max(0, row.ended_at - row.reserved_at),
  }));
  for (const tool of tools) {
    if (typeof tool.ended_at !== "number") continue;
    const durationMs = typeof tool.duration_ms === "number" ? Math.max(0, tool.duration_ms) : null;
    steps.push({ category: "tool", startedAt: tool.ended_at - (durationMs ?? 0), durationMs });
  }
  steps.sort((a, b) => a.startedAt - b.startedAt);
  const cost = summarizeLowCacheCost(requests);
  const duration = typeof run.ended_at === "number" ? Math.max(0, run.ended_at - run.started_at) : null;
  const status = ["RUNNING", "WAITING", "DONE", "FAILED", "ABORTED", "NEEDS_REVIEW"].includes(String(run.status))
    ? String(run.status) : "UNKNOWN";
  const lines = [`run ${status} (${duration === null ? "ongoing" : duration + " ms"})`];
  steps.forEach((step, index) => {
    const prefix = index === steps.length - 1 ? "`--" : "|--";
    const start = Math.max(0, step.startedAt - Number(run.started_at));
    lines.push(`${prefix} +${start} ms  ${step.category} (${step.durationMs === null ? "duration unavailable" : step.durationMs + " ms"})`);
  });
  lines.push(`Low cache hit (<50%) cost: ${cost.percent === null ? "unavailable" : cost.percent.toFixed(1) + "%"}`
    + ` (${cost.lowHitMu}/${cost.chargedMu} micro-USD)`);
  return lines.join("\n");
}

function main(args: string[]): number {
  if (args.length !== 4 || args[0] !== "--data-dir" || args[2] !== "--run-id" || !args[1] || !args[3] || args[3].length > 512) {
    console.error("Usage: node src/cli/trace.ts --data-dir <directory> --run-id <id>");
    return 2;
  }
  let gov: DatabaseSync | undefined;
  let pi: DatabaseSync | undefined;
  try {
    gov = new DatabaseSync(path.join(args[1], "aegis-gov.sqlite"), { readOnly: true });
    pi = new DatabaseSync(path.join(args[1], "pi-durable.sqlite"), { readOnly: true });
    const output = traceRun(gov, pi, args[3]);
    if (!output) {
      console.error("Run unavailable or paired trace identity did not match.");
      return 1;
    }
    console.log(output);
    return 0;
  } catch {
    console.error("Unable to open or read the paired diagnostics.");
    return 1;
  } finally {
    pi?.close();
    gov?.close();
  }
}

process.exitCode = main(process.argv.slice(2));
