import type { DatabaseSync } from "node:sqlite";
import type { BudgetPoolBinding, ReserveBudgetParams } from "./budget.ts";
import { getResearchTask, researchCanRun, researchUsage } from "./research.ts";

// Called *inside* reserveBudget's original IMMEDIATE transaction, after
// inserting the reservation and before committing either account. There is
// no third balance to synchronize after settlement, release or correction.
export function linkResearchReservation(db: DatabaseSync, p: ReserveBudgetParams,
  pool: BudgetPoolBinding | null): "research_blocked" | "research_cost_limit" | "research_deadline" | null {
  const ownerIsResearch = p.ownerTaskId.startsWith("research:");
  const piTaskId = p.binding.piTaskId;
  const reject = "research_blocked";
  if (!Number.isSafeInteger(piTaskId)) return ownerIsResearch ? reject : null;
  const row = db.prepare(`SELECT task_id,revision FROM research_tasks WHERE runtime_epoch=? AND pi_task_id=?`)
    .get(p.runtimeEpoch, Number(piTaskId));
  if (!row) return ownerIsResearch ? reject : null;
  const key = { taskId: String(row.task_id), revision: Number(row.revision) };
  const task = getResearchTask(db, key);
  if (!task || task.status !== "running" || task.ownerTaskId !== p.ownerTaskId ||
      task.conversationId !== p.conversationId || !researchCanRun(db, key)) return reject;
  if (!Number.isSafeInteger(p.now) || p.now >= task.request.deadlineAt) return "research_deadline";
  const target = task.request.target;
  if ((pool && (pool.pool !== "prod" || pool.scope_id !== task.scopeId || pool.principal_id !== task.principalId)) ||
      target.slotName !== p.purpose || target.provider !== p.binding.provider || target.modelId !== p.binding.modelId ||
      typeof p.binding.baseUrl !== "string" ||
      target.baseUrl.replace(/\/+$/u, "") !== p.binding.baseUrl.replace(/\/+$/u, "")) return reject;
  if (!db.prepare(`SELECT 1 FROM budget_task_bindings WHERE runtime_epoch=? AND binding_kind='PI_TASK'
    AND binding_key=? AND conversation_id=? AND owner_task_id=? AND purpose=?`)
    .get(p.runtimeEpoch, String(piTaskId), p.conversationId, p.ownerTaskId, p.purpose)) return reject;
  const usage = researchUsage(db, key);
  if (usage.models > task.request.maxModels || usage.unresolved.length) return reject;
  if (p.upperMu > usage.remainingMu) return "research_cost_limit";
  const linked = db.prepare(`UPDATE research_steps SET request_id=?,updated_at=?
    WHERE task_id=? AND revision=? AND status='started' AND kind='model' AND request_id IS NULL`)
    .run(p.requestId, p.now, key.taskId, key.revision);
  return linked.changes === 1 ? null : reject;
}
