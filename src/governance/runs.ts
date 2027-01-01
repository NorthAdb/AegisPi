import type { DatabaseSync } from "node:sqlite";
import { hasConversationAccess } from "./access.ts";
import { verifyProposalSourcesReadAuthorized } from "./policy.ts";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "./approvals.ts";
import { mintId } from "./canonical.ts";
import { operationKey } from "./local-operation.ts";
import { withImmediateTx, writeAuditEvent } from "./db.ts";
import { correctedBillSql, summarizePromptCache, type BudgetReservationRow } from "./budget.ts";
import { REQUEST_AUTHORITY_ENTITY_TYPE, TOOL_ROUND_AUTHORITY_ENTITY_TYPE } from "./request-authority.ts";

export type ConversationRunStatus =
  | "RUNNING"
  | "WAITING"
  | "DONE"
  | "FAILED"
  | "ABORTED"
  | "NEEDS_REVIEW";

type WorkStep = { callId: string; name: string; status: "DONE" | "FAILED" | "UNKNOWN" };

export interface ConversationRunRow {
  run_id: string;
  runtime_epoch: string;
  conversation_id: string;
  principal_id: string;
  scope_id: string;
  pi_generation_task_id: string | null;
  first_entry_id: number | null;
  last_entry_id: number | null;
  answer_entry_id: number | null;
  status: ConversationRunStatus;
  failure_reason: string | null;
  started_at: number;
  ended_at: number | null;
  wait_ms: number;
  tool_calls_count: number;
  model_requests_count: number;
  routine_id: string | null;
  trigger_id: string | null;
  summary_json: string;
  updated_at: number;
}

export interface RunCostLedgerBreakdown {
  settledMu: number;
  heldMu: number;
  conservativeMu: number;
  requestCount: number;
  attributed: boolean;
  promptCache: ReturnType<typeof summarizePromptCache>;
}

export interface ConversationRunSummaryView {
  runId: string;
  runtimeEpoch: string;
  conversationId: string;
  status: ConversationRunStatus;
  failureReason: string | null;
  piGenerationTaskId: string | null;
  firstEntryId: number | null;
  lastEntryId: number | null;
  answerEntryId: number | null;
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  waitMs: number;
  toolCallsCount: number;
  modelRequestsCount: number;
  routineId: string | null;
  triggerId: string | null;
  artifacts: string[];
  toolsUsed: string[];
  steps: WorkStep[];
  actions: Array<{ proposalId: string; toolName: string; approvalState: string; effectState: string | null }>;
  cost: RunCostLedgerBreakdown;
  updatedAt: number;
}

export function startOrUpdateConversationRun(
  db: DatabaseSync,
  params: {
    runId?: string;
    runtimeEpoch: string;
    conversationId: string;
    principalId: string;
    scopeId: string;
    piGenerationTaskId?: string | null;
    firstEntryId?: number | null;
    submissionIds?: number[];
    status?: ConversationRunStatus;
    routineId?: string | null;
    triggerId?: string | null;
    now: number;
  },
): ConversationRunRow {
  return withImmediateTx(db, () => {
    if (params.runId) {
      const existing = db.prepare("SELECT * FROM conversation_runs WHERE run_id = ?").get(params.runId) as
        | ConversationRunRow
        | undefined;
      if (existing) {
        if (existing.runtime_epoch !== params.runtimeEpoch || existing.principal_id !== params.principalId ||
            existing.conversation_id !== params.conversationId || existing.scope_id !== params.scopeId) throw Error("run_identity_changed");
        const summary = JSON.parse(existing.summary_json);
        // afterRun no longer has the placed inputs. Never erase earlier evidence.
        if (params.submissionIds?.length) {
          summary.inputs = [...new Set([...(summary.inputs ?? []), ...params.submissionIds])];
        }
        db.prepare(
          `UPDATE conversation_runs
              SET summary_json = ?, pi_generation_task_id = COALESCE(?, pi_generation_task_id),
                  first_entry_id = COALESCE(?, first_entry_id),
                  status = COALESCE(?, status),
                  updated_at = ?
            WHERE run_id = ?`,
        ).run(
          JSON.stringify(summary), params.piGenerationTaskId ?? null,
          params.firstEntryId ?? null,
          params.status ?? null,
          params.now,
          params.runId,
        );
        return db.prepare("SELECT * FROM conversation_runs WHERE run_id = ?").get(params.runId) as unknown as ConversationRunRow;
      }
    }
    const runId = params.runId ?? mintId("run");
    db.prepare(
      `INSERT INTO conversation_runs(
         run_id, runtime_epoch, conversation_id, principal_id, scope_id,
         pi_generation_task_id, first_entry_id, last_entry_id, answer_entry_id,
         status, failure_reason, started_at, ended_at, wait_ms,
         tool_calls_count, model_requests_count, routine_id, trigger_id, summary_json, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?, NULL, 0, 0, 0, ?, ?, ?, ?)`,
    ).run(
      runId,
      params.runtimeEpoch,
      params.conversationId,
      params.principalId,
      params.scopeId,
      params.piGenerationTaskId ?? null,
      params.firstEntryId ?? null,
      params.status ?? "RUNNING",
      params.now,
      params.routineId ?? null,
      params.triggerId ?? null,
      JSON.stringify(params.submissionIds?.length ? {inputs:params.submissionIds} : {}),
      params.now,
    );
    return db.prepare("SELECT * FROM conversation_runs WHERE run_id = ?").get(runId) as unknown as ConversationRunRow;
  });
}

export function finishConversationRun(
  db: DatabaseSync,
  params: {
    runId: string;
    status: ConversationRunStatus;
    firstEntryId?: number | null;
    lastEntryId?: number | null;
    answerEntryId?: number | null;
    failureReason?: string | null;
    toolCallsCount?: number;
    artifacts?: string[];
    toolsUsed?: string[];
    steps?: WorkStep[];
    waitMs?: number;
    now: number;
  },
): ConversationRunRow | null {
  return withImmediateTx(db, () => {
    const latest = db
      .prepare(
        "SELECT * FROM conversation_runs WHERE run_id = ?",
      )
      .get(params.runId) as unknown as ConversationRunRow | undefined;
    if (!latest) return null;

    let prevSummary: Record<string, unknown> = {};
    try {
      prevSummary = JSON.parse(latest.summary_json) as Record<string, unknown>;
    } catch {
      prevSummary = {};
    }
    const mergedSummary = {
      ...prevSummary,
      ...(params.artifacts ? { artifacts: params.artifacts } : {}),
      ...(params.toolsUsed ? { toolsUsed: params.toolsUsed } : {}),
      ...(params.steps ? { steps: params.steps } : {}),
    };

    db.prepare(
      `UPDATE conversation_runs
          SET status = ?,
              first_entry_id = COALESCE(?, first_entry_id),
              last_entry_id = COALESCE(?, last_entry_id),
              answer_entry_id = COALESCE(?, answer_entry_id),
              failure_reason = ?,
              ended_at = COALESCE(?, ended_at),
              wait_ms = CASE WHEN ? > wait_ms THEN ? ELSE wait_ms END,
              tool_calls_count = CASE WHEN ? > tool_calls_count THEN ? ELSE tool_calls_count END,
              summary_json = ?,
              updated_at = ?
        WHERE run_id = ?`,
    ).run(
      params.status,
      params.firstEntryId ?? null,
      params.lastEntryId ?? null,
      params.answerEntryId ?? null,
      params.failureReason ?? null,
      params.status === "RUNNING" || params.status === "WAITING" ? null : params.now,
      params.waitMs ?? 0,
      params.waitMs ?? 0,
      params.toolCallsCount ?? 0,
      params.toolCallsCount ?? 0,
      JSON.stringify(mergedSummary),
      params.now,
      latest.run_id,
    );
    return db.prepare("SELECT * FROM conversation_runs WHERE run_id = ?").get(latest.run_id) as unknown as ConversationRunRow;
  });
}

export function recordConversationRunTool(
  db: DatabaseSync,
  params: { runId: string; runtimeEpoch: string; conversationId: string; toolTaskId: string; step: WorkStep; now: number },
): void {
  withImmediateTx(db, () => {
    const row = db.prepare("SELECT summary_json FROM conversation_runs WHERE run_id = ? AND runtime_epoch = ?")
      .get(params.runId, params.runtimeEpoch);
    if (!row) return;
    const inserted = writeAuditEvent(db, {
      entityType: "run_tool", entityId: params.toolTaskId,
      eventKey: `run-tool:${params.runtimeEpoch}:${params.toolTaskId}`,
      eventType: "run_tool_finished", occurredAt: params.now,
      evidenceRef: ["shell","edit","write"].includes(params.step.name)
        ? operationKey(params.runtimeEpoch,params.conversationId,params.toolTaskId,params.step.callId) : null,
      details: { runtimeEpoch: params.runtimeEpoch, conversationId: params.conversationId, piTaskId: params.toolTaskId },
    });
    if (!inserted) return;
    bindConversationRunTask(db, params.runtimeEpoch, params.toolTaskId, params.runId);
    const summary = JSON.parse(String(row["summary_json"])) as { steps?: WorkStep[]; toolsUsed?: string[] };
    const steps = [...(summary.steps ?? []), params.step].slice(-100);
    const toolsUsed = [...new Set([...(summary.toolsUsed ?? []), params.step.name])].slice(-100);
    db.prepare(`UPDATE conversation_runs SET tool_calls_count = tool_calls_count + 1, summary_json = ?, updated_at = ?
      WHERE run_id = ?`).run(JSON.stringify({ ...summary, steps, toolsUsed }), params.now, params.runId);
  });
}

export function conversationRunId(runtimeEpoch: string, conversationId: string, firstEntryId: number): string {
  return `run:${runtimeEpoch}:${conversationId}:${firstEntryId}`;
}

export function getConversationRunForTask(db: DatabaseSync, runtimeEpoch: string, piTaskId: string): string | undefined {
  return (db.prepare("SELECT run_id FROM conversation_run_tasks WHERE runtime_epoch = ? AND pi_task_id = ?")
    .get(runtimeEpoch, piTaskId) as { run_id: string } | undefined)?.run_id;
}

export function bindConversationRunTask(db: DatabaseSync, runtimeEpoch: string, piTaskId: string, runId: string): void {
  db.prepare("INSERT OR IGNORE INTO conversation_run_tasks(runtime_epoch, pi_task_id, run_id) VALUES (?, ?, ?)")
    .run(runtimeEpoch, piTaskId, runId);
}

export function bindWorkerConversationToRun(db: DatabaseSync, runtimeEpoch: string, conversationId: string, runId: string): void {
  db.prepare("INSERT OR IGNORE INTO conversation_run_workers(runtime_epoch, conversation_id, run_id) VALUES (?, ?, ?)")
    .run(runtimeEpoch, conversationId, runId);
}

export function getWorkerConversationRun(db: DatabaseSync, runtimeEpoch: string, conversationId: string): string | undefined {
  return (db.prepare("SELECT run_id FROM conversation_run_workers WHERE runtime_epoch = ? AND conversation_id = ?")
    .get(runtimeEpoch, conversationId) as { run_id: string } | undefined)?.run_id;
}

export function summarizeLowCacheCost(rows: Array<Pick<BudgetReservationRow,
  "state" | "actual_mu" | "upper_mu" | "input_tokens" | "cache_read_tokens" | "cache_write_tokens">>) {
  let chargedMu = 0;
  let lowHitMu = 0;
  for (const row of rows) {
    if (row.state !== "SETTLED" || row.input_tokens == null ||
        row.cache_read_tokens == null || row.cache_write_tokens == null) continue;
    const actual = row.actual_mu ?? 0;
    chargedMu += actual;
    const total = row.input_tokens + row.cache_read_tokens + row.cache_write_tokens;
    if (total > 0 && row.cache_read_tokens * 2 < total) lowHitMu += actual;
  }
  return { chargedMu, lowHitMu, percent: chargedMu > 0 ? lowHitMu / chargedMu * 100 : null };
}

export function runLedgerFacts(db: DatabaseSync, run: ConversationRunRow) {
  // The Pi task ID in the reservation comes from the trusted budget wrapper.
  const rows = db
    .prepare(
      `SELECT CASE WHEN b.state='CHARGED_BOUND' AND ${correctedBillSql("b")} THEN 'SETTLED'
                   ELSE b.state END state, b.upper_mu, b.actual_mu, b.input_tokens, b.cache_read_tokens, b.cache_write_tokens,
              b.usage_kind, (b.send_evidence IS NOT NULL OR EXISTS (
                SELECT 1 FROM audit_events a WHERE a.entity_type='budget_reservation'
                AND a.entity_id=b.request_id AND a.event_key='provider_usage:'||b.request_id
                AND a.event_type IN ('budget_settled','budget_bill_corrected'))) confirmed
         FROM budget_reservations b
         JOIN conversation_run_tasks t ON t.runtime_epoch = b.runtime_epoch
          AND t.pi_task_id = CAST(json_extract(b.binding_json, '$.piTaskId') AS TEXT)
        WHERE t.run_id = ? AND b.state <> 'RELEASED' AND b.runtime_epoch=?
          AND b.principal_id=? AND b.scope_id=? AND b.root_conversation_id=?`,
    )
    .all(run.run_id,run.runtime_epoch,run.principal_id,run.scope_id,run.conversation_id) as unknown as Array<Pick<BudgetReservationRow,
      "state" | "upper_mu" | "actual_mu" | "input_tokens" | "cache_read_tokens" | "cache_write_tokens"> &
      {usage_kind:string|null;confirmed:number}>;

  let settledMu = 0;
  let heldMu = 0;
  let conservativeMu = 0;
  const requests = {confirmed:0,unconfirmed:0};
  for (const r of rows) {
    if (r.usage_kind === "model") requests[r.confirmed ? "confirmed" : "unconfirmed"]++;
    if (r.state === "SETTLED") {
      settledMu += Number(r.actual_mu ?? 0);
    } else if (r.state === "HELD") {
      heldMu += Number(r.upper_mu ?? 0);
    } else if (r.state === "CHARGED_BOUND") {
      conservativeMu += Number(r.actual_mu ?? r.upper_mu ?? 0);
    }
  }
  return {requests,cost:{ settledMu, heldMu, conservativeMu, requestCount: rows.length, attributed: rows.length > 0,
    promptCache: summarizePromptCache(rows) }};
}

export function listConversationRunsForPrincipal(
  db: DatabaseSync,
  params: { runtimeEpoch: string; conversationId: string; principalId: string; limit?: number },
): ConversationRunSummaryView[] {
  const rows = db
    .prepare(
      `SELECT * FROM conversation_runs
        WHERE runtime_epoch = ? AND conversation_id = ?
        ORDER BY started_at DESC, first_entry_id DESC, run_id DESC
        LIMIT ?`,
    )
    .all(params.runtimeEpoch, params.conversationId, params.limit ?? 20) as unknown as ConversationRunRow[];

  const out: ConversationRunSummaryView[] = [];
  // The principal, epoch and conversation are fixed by this synchronous
  // query. Revalidate each distinct scope once for this result only.
  const readable = new Map<string, boolean>();
  for (const row of rows) {
    if (row.principal_id !== params.principalId) continue;
    if (!readable.has(row.scope_id)) {
      const access = { ...params, scopeId: row.scope_id };
      readable.set(row.scope_id, hasConversationAccess(db, access) && verifyProposalSourcesReadAuthorized(db, access).ok);
    }
    if (!readable.get(row.scope_id)) continue;
    let summary: { artifacts?: string[]; toolsUsed?: string[]; steps?: WorkStep[] } = {};
    try {
      summary = JSON.parse(row.summary_json) as typeof summary;
    } catch {
      summary = {};
    }
    const {cost,requests} = runLedgerFacts(db, row);
    const waits = db.prepare(
      `SELECT COUNT(*) AS count, SUM(CASE WHEN d.state = 'PENDING' THEN 1 ELSE 0 END) AS pending,
              SUM(MAX(0, COALESCE(d.answered_at, d.updated_at) - d.created_at)) AS total
         FROM business_decisions d JOIN conversation_run_tasks t
           ON t.runtime_epoch = d.runtime_epoch AND t.pi_task_id = d.tool_task_id
        WHERE t.run_id = ?`,
    ).get(row.run_id) as { count: number; pending: number | null; total: number | null };
    const actions = db.prepare(
      `SELECT p.proposal_id AS proposalId, p.tool_name AS toolName, a.state AS approvalState, e.state AS effectState
         FROM proposals p JOIN conversation_run_tasks t
           ON t.runtime_epoch = p.runtime_epoch AND t.pi_task_id = p.tool_task_id
         JOIN approvals a ON a.proposal_id = p.proposal_id AND a.revision = p.head_rev
         LEFT JOIN effects e ON e.approval_id = a.approval_id
        WHERE t.run_id = ? AND p.scope_id = ? ORDER BY p.created_at`,
    ).all(row.run_id, row.scope_id) as ConversationRunSummaryView["actions"];
    const hasPendingApproval = actions.some((action) => action.approvalState === "PENDING");
    const needsReview = actions.some((action) => action.effectState === "UNKNOWN" || action.effectState === "QUARANTINED");
    const files = db.prepare(
      `SELECT DISTINCT f.target_rel_path FROM managed_file_imports f JOIN conversation_run_tasks t
         ON t.runtime_epoch = f.runtime_epoch AND instr(f.logical_key,
            'wimp:' || f.runtime_epoch || ':' || f.conversation_id || ':' || t.pi_task_id || ':') = 1
        WHERE t.run_id = ? AND f.principal_id = ? AND f.scope_id = ? AND f.state = 'INSTALLED'
        ORDER BY f.target_rel_path`,
    ).all(row.run_id, row.principal_id, row.scope_id) as Array<{ target_rel_path: string }>;
    out.push({
      runId: row.run_id,
      runtimeEpoch: row.runtime_epoch,
      conversationId: row.conversation_id,
      status: needsReview ? "NEEDS_REVIEW" : row.status === "RUNNING" && (waits.pending || hasPendingApproval)
        ? "WAITING" : row.status,
      failureReason: row.failure_reason,
      piGenerationTaskId: row.pi_generation_task_id,
      firstEntryId: row.first_entry_id,
      lastEntryId: row.last_entry_id,
      answerEntryId: row.answer_entry_id,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      durationMs: row.ended_at !== null ? Math.max(0, row.ended_at - row.started_at) : null,
      waitMs: Math.max(row.wait_ms, waits.total ?? 0),
      toolCallsCount: Math.max(row.tool_calls_count, actions.length + waits.count),
      modelRequestsCount: requests.confirmed,
      routineId: row.routine_id,
      triggerId: row.trigger_id,
      artifacts: [...new Set([...files.map((f) => f.target_rel_path), ...(Array.isArray(summary.artifacts) ? summary.artifacts : [])])],
      toolsUsed: Array.isArray(summary.toolsUsed) ? summary.toolsUsed : [],
      steps: Array.isArray(summary.steps) ? summary.steps : [],
      actions,
      cost,
      updatedAt: row.updated_at,
    });
  }
  return out;
}

// --- §3.5 Topbar Authorized Audit Log Projection ---

export type AuditLogCategory = "approval" | "effect" | "decision" | "routine" | "permission" | "budget" | "todo" | "persona";

export interface AuthorizedAuditLogItem {
  seq: number;
  occurredAt: number;
  dateKey: string;
  category: AuditLogCategory;
  entityType: string;
  entityId: string;
  eventType: string;
  reason: string | null;
  conversationId: string | null;
  canViewRun: boolean;
  runId: string | null;
  routineId: string | null;
  triggerId: string | null;
  deltaMu: number | null;
}

const IMPORTANT_EVENT_TYPES = new Set<string>([
  "approval_created",
  "approval_decided",
  "approval_expired",
  "effect_claimed",
  "effect_submitted",
  "effect_failed",
  "effect_unknown",
  "effect_reconciled",
  "effect_quarantined",
  "business_decision_created",
  "business_decision_answered",
  "business_decision_resumed",
  "business_decision_expired",
  "business_decision_cancelled",
  "decision_outbox_isolated",
  "routine_created",
  "routine_paused",
  "routine_resumed",
  "routine_draft_confirmed",
  "routine_trigger_admitted",
  "routine_trigger_completed",
  "routine_trigger_skipped",
  "source_read_granted",
  "source_read_revoked",
  "model_disclosure_granted",
  "model_disclosure_revoked",
  "model_disclosure_denied",
  "scope_revoked",
  "budget_denied",
  "todo_created",
  "todo_reminder_fired",
  "todo_reminder_snoozed",
  "todo_completed",
  "todo_reopened",
  "persona_updated",
]);

function classifyAuditCategory(entityType: string, eventType: string): AuditLogCategory {
  if (entityType === "approval" || entityType === "proposal" || eventType.startsWith("approval_")) return "approval";
  if (entityType === "effect" || eventType.startsWith("effect_")) return "effect";
  if (entityType === "business_decision" || entityType === "decision_signal_outbox") return "decision";
  if (entityType === "routine" || entityType === "routine_draft" || entityType === "routine_trigger" || eventType.startsWith("routine_")) return "routine";
  if (entityType === "budget_denial" || eventType.startsWith("budget_")) return "budget";
  if (entityType === "personal_todo" || eventType.startsWith("todo_")) return "todo";
  if (entityType === "agent_persona" || eventType.startsWith("persona_")) return "persona";
  return "permission";
}

function formatDateKeyLocal(ms: number, timeZone = "Asia/Hong_Kong"): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms));
    const y = parts.find((p) => p.type === "year")?.value ?? "1970";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    const d = parts.find((p) => p.type === "day")?.value ?? "01";
    return `${y}-${m}-${d}`;
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/**
 * Strictly allowlisted reason codes only — never returns raw error messages,
 * raw email bodies, raw tool arguments, or synthetic secrets.
 */
function sanitizeAuditReason(details: Record<string, unknown> | null): string | null {
  if (!details) return null;
  const candidate = details["reason"] ?? details["code"] ?? details["nextState"] ?? details["decision"];
  if (typeof candidate !== "string") return null;
  const trimmed = candidate.trim();
  if (/^[a-zA-Z0-9_.:-]{1,64}$/.test(trimmed)) return trimmed;
  return null;
}

export function listAuthorizedAuditLog(
  db: DatabaseSync,
  params: {
    principalId: string;
    activeRuntimeEpoch: string;
    date?: string; // YYYY-MM-DD
    category?: AuditLogCategory;
    includeAll?: boolean;
    beforeSeq?: number;
    runId?: string;
    triggerId?: string;
    limit?: number;
    timeZone?: string;
  },
): {
  items: AuthorizedAuditLogItem[];
  nextBeforeSeq: number | null;
} {
  const limit = Math.max(1, Math.min(100, params.limit ?? 40));
  const tz = params.timeZone ?? "Asia/Hong_Kong";

  // Preload active scopes authorized for principal
  const scopeRows = db.prepare("SELECT * FROM scopes").all() as unknown as ScopeRow[];
  const authorizedScopes = new Set<string>();
  for (const s of scopeRows) {
    if (s.cancelled === 0 && isPrincipalAuthorizedForScope(s, params.principalId)) {
      authorizedScopes.add(s.scope_id);
    }
  }

  if (params.runId) {
    const run = db.prepare("SELECT * FROM conversation_runs WHERE run_id = ?").get(params.runId) as ConversationRunRow | undefined;
    if (!run || run.principal_id !== params.principalId || run.runtime_epoch !== params.activeRuntimeEpoch) {
      return { items: [], nextBeforeSeq: null };
    }
    const target = { runtimeEpoch: run.runtime_epoch, conversationId: run.conversation_id,
      principalId: run.principal_id, scopeId: run.scope_id };
    if (!hasConversationAccess(db, target) || !verifyProposalSourcesReadAuthorized(db, target).ok) {
      return { items: [], nextBeforeSeq: null };
    }
  }

  const statement = db.prepare(`SELECT seq, entity_type, entity_id, event_type, occurred_at, delta_mu, details_json
    FROM audit_events WHERE seq < ? AND entity_type NOT IN (?, ?) ORDER BY seq DESC ${params.runId ? "" : "LIMIT 501"}`);
  const rows = statement.iterate(
    params.beforeSeq ?? Number.MAX_SAFE_INTEGER,
    REQUEST_AUTHORITY_ENTITY_TYPE,
    TOOL_ROUND_AUTHORITY_ENTITY_TYPE,
  ) as Iterable<{
    seq: number;
    entity_type: string;
    entity_id: string;
    event_type: string;
    occurred_at: number;
    delta_mu: number | null;
    details_json: string | null;
  }>;

  const items: AuthorizedAuditLogItem[] = [];
  let lastScannedSeq: number | null = null;

  let scanned = 0;
  let hasMore = false;
  for (const row of rows) {
    if (!params.runId && scanned++ >= 500) {
      hasMore = true;
      break;
    }
    lastScannedSeq = row.seq;
    if (!params.includeAll && !IMPORTANT_EVENT_TYPES.has(row.event_type) &&
        !(params.runId && ["budget_reserved", "budget_settled", "budget_charged_bound", "run_tool_finished"].includes(row.event_type))) {
      continue;
    }
    const category = classifyAuditCategory(row.entity_type, row.event_type);
    if (params.category && category !== params.category) {
      continue;
    }

    let details: Record<string, unknown> | null = null;
    if (row.details_json) {
      try {
        details = JSON.parse(row.details_json) as Record<string, unknown>;
      } catch {
        details = null;
      }
    }

    // Fail-closed authorization check: record MUST prove principal/scope ownership
    const detailPrincipal = typeof details?.["principalId"] === "string" ? details["principalId"] : null;
    const detailScope = typeof details?.["scopeId"] === "string" ? details["scopeId"] : null;
    const detailEpoch = typeof details?.["runtimeEpoch"] === "string" ? details["runtimeEpoch"] : null;
    const detailConv = typeof details?.["conversationId"] === "string" ? details["conversationId"] : null;

    let authorized = false;
    let resolvedConvId: string | null = detailConv;
    let resolvedEpoch = detailEpoch;
    let resolvedScopeId = detailScope;
    let taskId: string | null = null;
    let resolvedRoutineId: string | null =
      typeof details?.["routineId"] === "string" ? details["routineId"] : null;
    let resolvedTriggerId: string | null =
      typeof details?.["triggerId"] === "string" ? details["triggerId"] : null;

    if (detailPrincipal !== null && detailPrincipal !== params.principalId) continue;
    if (row.entity_type === "approval" || row.entity_type === "effect") {
      // Resolve via authoritative approvals/proposals table
      const linked = db
        .prepare(
          row.entity_type === "approval"
            ? `SELECT p.scope_id, p.conversation_id, p.runtime_epoch, p.tool_task_id FROM approvals a JOIN proposals p ON p.proposal_id = a.proposal_id WHERE a.approval_id = ?`
            : `SELECT p.scope_id, p.conversation_id, p.runtime_epoch, p.tool_task_id FROM effects e JOIN approvals a ON a.approval_id = e.approval_id JOIN proposals p ON p.proposal_id = a.proposal_id WHERE e.effect_id = ?`,
        )
        .get(row.entity_id) as { scope_id: string; conversation_id: string; runtime_epoch: string; tool_task_id: string } | undefined;
      if (linked) {
        authorized = true;
        resolvedConvId = linked.conversation_id;
        resolvedEpoch = linked.runtime_epoch;
        resolvedScopeId = linked.scope_id;
        taskId = linked.tool_task_id;
      }
    }
    if (row.entity_type === "business_decision" || row.entity_type === "decision_signal_outbox") {
      const linked = db.prepare("SELECT tool_task_id, trigger_id FROM business_decisions WHERE decision_id = ?")
        .get(row.entity_id) as { tool_task_id: string; trigger_id: string | null } | undefined;
      taskId = linked?.tool_task_id ?? null;
      resolvedTriggerId = linked?.trigger_id ?? resolvedTriggerId;
    }
    if (row.entity_type === "routine_trigger") {
      const linked = db.prepare(
        `SELECT r.principal_id, r.scope_id, t.routine_id, t.conversation_id, c.runtime_epoch
           FROM routine_triggers t JOIN routines r ON r.routine_id = t.routine_id
           LEFT JOIN chat_commands c ON c.chat_key = t.correlation_key AND c.conversation_id = t.conversation_id
          WHERE t.trigger_id = ?`,
      ).get(row.entity_id) as {
        principal_id: string; scope_id: string; routine_id: string; conversation_id: string | null; runtime_epoch: string | null;
      } | undefined;
      if (!linked || linked.principal_id !== params.principalId || !authorizedScopes.has(linked.scope_id)) continue;
      authorized = true;
      resolvedConvId = linked.runtime_epoch ? linked.conversation_id : null;
      resolvedEpoch = linked.runtime_epoch;
      resolvedScopeId = linked.scope_id;
      resolvedRoutineId = linked.routine_id;
      resolvedTriggerId = row.entity_id;
    }
    if (row.entity_type === "budget_reservation") {
      const reservation = db.prepare(`SELECT runtime_epoch, conversation_id,
        CAST(json_extract(binding_json, '$.piTaskId') AS TEXT) AS task_id
        FROM budget_reservations WHERE request_id = ?`).get(row.entity_id);
      if (!reservation || typeof reservation["task_id"] !== "string") continue;
      resolvedEpoch = String(reservation["runtime_epoch"]);
      resolvedConvId = String(reservation["conversation_id"]);
      taskId = reservation["task_id"];
    } else if (["run_tool", "budget_denial", "disclosure_denial"].includes(row.entity_type)) {
      const id = details?.["piTaskId"];
      if (typeof id === "string" || typeof id === "number") taskId = String(id);
      else if (row.entity_type === "disclosure_denial" && detailConv && row.entity_id.startsWith(detailConv + ":")) {
        const legacyTask = row.entity_id.slice(detailConv.length + 1);
        if (/^\d+$/.test(legacyTask)) {
          taskId = legacyTask;
          // Legacy hook events omit the epoch. Only resolve from the task and matching
          // conversation within its epoch, never by substituting the active epoch.
          const owners = db.prepare(`SELECT t.runtime_epoch FROM conversation_run_tasks t
            JOIN conversation_runs r ON r.run_id = t.run_id
            WHERE t.pi_task_id = ? AND r.conversation_id = ? AND r.started_at <= ?`)
            .all(taskId, detailConv, row.occurred_at);
          if (owners.length === 1) resolvedEpoch = String(owners[0]?.["runtime_epoch"]);
        }
      }
    }
    if (resolvedConvId) {
      authorized = resolvedEpoch !== null && hasConversationAccess(db, {
        runtimeEpoch: resolvedEpoch,
        conversationId: resolvedConvId,
        principalId: params.principalId,
        scopeId: resolvedScopeId ?? undefined,
      });
    } else if (row.entity_type === "routine") {
      const r = db.prepare("SELECT principal_id, scope_id FROM routines WHERE routine_id = ?").get(row.entity_id) as
        | { principal_id: string; scope_id: string }
        | undefined;
      if (r && r.principal_id === params.principalId && authorizedScopes.has(r.scope_id)) {
        authorized = true;
        resolvedRoutineId = row.entity_id;
      }
    } else {
      authorized = authorized || (detailPrincipal === params.principalId && (!detailScope || authorizedScopes.has(detailScope)));
    }

    if (!authorized) continue;

    // If epoch is recorded and differs from active epoch, do not link to active conversation
    const runId = taskId && resolvedEpoch ? getConversationRunForTask(db, resolvedEpoch, taskId) : undefined;
    const linkedRun = runId
      ? db.prepare("SELECT * FROM conversation_runs WHERE run_id = ?").get(runId) as ConversationRunRow | undefined
      : resolvedTriggerId && resolvedEpoch
        ? db.prepare("SELECT * FROM conversation_runs WHERE runtime_epoch = ? AND trigger_id = ? ORDER BY first_entry_id LIMIT 1")
          .get(resolvedEpoch, resolvedTriggerId) as ConversationRunRow | undefined
        : undefined;
    const runTarget = linkedRun && {
      runtimeEpoch: linkedRun.runtime_epoch, conversationId: linkedRun.conversation_id,
      scopeId: linkedRun.scope_id, principalId: params.principalId,
    };
    const canViewRun = Boolean(linkedRun && runTarget && linkedRun.principal_id === params.principalId &&
      (!resolvedScopeId || resolvedScopeId === linkedRun.scope_id) &&
      (!resolvedConvId || resolvedConvId === linkedRun.conversation_id ||
        getWorkerConversationRun(db, linkedRun.runtime_epoch, resolvedConvId) === linkedRun.run_id) &&
      runTarget.runtimeEpoch === params.activeRuntimeEpoch &&
      hasConversationAccess(db, runTarget) && verifyProposalSourcesReadAuthorized(db, runTarget).ok);
    if (params.runId && (!canViewRun || params.runId !== linkedRun?.run_id)) continue;
    if (params.triggerId && params.triggerId !== (linkedRun?.trigger_id ?? resolvedTriggerId)) continue;

    const dateKey = formatDateKeyLocal(row.occurred_at, tz);
    if (params.date && dateKey !== params.date) {
      continue;
    }

    items.push({
      seq: row.seq,
      occurredAt: row.occurred_at,
      dateKey,
      category,
      entityType: row.entity_type,
      entityId: row.entity_id,
      eventType: row.event_type,
      reason: sanitizeAuditReason(details),
      conversationId: canViewRun ? linkedRun!.conversation_id : null,
      canViewRun,
      runId: canViewRun ? linkedRun!.run_id : null,
      routineId: resolvedRoutineId,
      triggerId: resolvedTriggerId,
      deltaMu: row.delta_mu,
    });

    if (items.length >= limit) break;
  }

  return {
    items,
    nextBeforeSeq: items.length >= limit || hasMore ? lastScannedSeq : null,
  };
}
