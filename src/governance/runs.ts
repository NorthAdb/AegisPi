import type { DatabaseSync } from "node:sqlite";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "./approvals.ts";
import { mintId } from "./canonical.ts";
import { withImmediateTx } from "./db.ts";

export type ConversationRunStatus =
  | "RUNNING"
  | "WAITING"
  | "DONE"
  | "FAILED"
  | "ABORTED"
  | "NEEDS_REVIEW";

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
        db.prepare(
          `UPDATE conversation_runs
              SET pi_generation_task_id = COALESCE(?, pi_generation_task_id),
                  first_entry_id = COALESCE(?, first_entry_id),
                  status = COALESCE(?, status),
                  updated_at = ?
            WHERE run_id = ?`,
        ).run(
          params.piGenerationTaskId ?? null,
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
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?, NULL, 0, 0, 0, ?, ?, '{}', ?)`,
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
      params.now,
    );
    return db.prepare("SELECT * FROM conversation_runs WHERE run_id = ?").get(runId) as unknown as ConversationRunRow;
  });
}

export function finishLatestConversationRun(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationId: string;
    status: ConversationRunStatus;
    firstEntryId?: number | null;
    lastEntryId?: number | null;
    answerEntryId?: number | null;
    failureReason?: string | null;
    toolCallsCount?: number;
    artifacts?: string[];
    toolsUsed?: string[];
    waitMs?: number;
    now: number;
  },
): ConversationRunRow | null {
  return withImmediateTx(db, () => {
    const latest = db
      .prepare(
        `SELECT * FROM conversation_runs
          WHERE runtime_epoch = ? AND conversation_id = ?
          ORDER BY started_at DESC LIMIT 1`,
      )
      .get(params.runtimeEpoch, params.conversationId) as unknown as ConversationRunRow | undefined;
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

function computeRunLedgerCost(
  db: DatabaseSync,
  runtimeEpoch: string,
  conversationId: string,
  startedAt: number,
  endedAt: number | null,
): RunCostLedgerBreakdown {
  const upperBound = endedAt !== null ? endedAt + 5_000 : Date.now() + 60_000;
  const rows = db
    .prepare(
      `SELECT state, upper_mu, actual_mu
         FROM budget_reservations
        WHERE runtime_epoch = ? AND conversation_id = ? AND reserved_at >= ? AND reserved_at <= ?`,
    )
    .all(runtimeEpoch, conversationId, startedAt - 2_000, upperBound) as Array<{
    state: string;
    upper_mu: number;
    actual_mu: number | null;
  }>;

  let settledMu = 0;
  let heldMu = 0;
  let conservativeMu = 0;
  for (const r of rows) {
    if (r.state === "SETTLED") {
      settledMu += Number(r.actual_mu ?? 0);
    } else if (r.state === "HELD") {
      heldMu += Number(r.upper_mu ?? 0);
    } else if (r.state === "CHARGED_BOUND") {
      conservativeMu += Number(r.actual_mu ?? r.upper_mu ?? 0);
    }
  }
  return { settledMu, heldMu, conservativeMu, requestCount: rows.length };
}

export function listConversationRunsForPrincipal(
  db: DatabaseSync,
  params: { runtimeEpoch: string; conversationId: string; principalId: string; limit?: number },
): ConversationRunSummaryView[] {
  const rows = db
    .prepare(
      `SELECT * FROM conversation_runs
        WHERE runtime_epoch = ? AND conversation_id = ?
        ORDER BY started_at DESC
        LIMIT ?`,
    )
    .all(params.runtimeEpoch, params.conversationId, params.limit ?? 20) as unknown as ConversationRunRow[];

  const out: ConversationRunSummaryView[] = [];
  for (const row of rows) {
    const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(row.scope_id) as ScopeRow | undefined;
    if (!scope || scope.cancelled !== 0 || !isPrincipalAuthorizedForScope(scope, params.principalId)) {
      continue;
    }
    let summary: { artifacts?: string[]; toolsUsed?: string[] } = {};
    try {
      summary = JSON.parse(row.summary_json) as { artifacts?: string[]; toolsUsed?: string[] };
    } catch {
      summary = {};
    }
    const cost = computeRunLedgerCost(db, row.runtime_epoch, row.conversation_id, row.started_at, row.ended_at);
    out.push({
      runId: row.run_id,
      runtimeEpoch: row.runtime_epoch,
      conversationId: row.conversation_id,
      status: row.status,
      failureReason: row.failure_reason,
      piGenerationTaskId: row.pi_generation_task_id,
      firstEntryId: row.first_entry_id,
      lastEntryId: row.last_entry_id,
      answerEntryId: row.answer_entry_id,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      durationMs: row.ended_at !== null ? Math.max(0, row.ended_at - row.started_at) : null,
      waitMs: row.wait_ms,
      toolCallsCount: row.tool_calls_count,
      modelRequestsCount: cost.requestCount,
      routineId: row.routine_id,
      triggerId: row.trigger_id,
      artifacts: Array.isArray(summary.artifacts) ? summary.artifacts : [],
      toolsUsed: Array.isArray(summary.toolsUsed) ? summary.toolsUsed : [],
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

  // Preload authorized conversations in active epoch
  const convRows = db
    .prepare("SELECT conversation_id, scope_id FROM conversation_scopes WHERE runtime_epoch = ?")
    .all(params.activeRuntimeEpoch) as Array<{ conversation_id: string; scope_id: string }>;
  const authorizedConvs = new Set<string>();
  for (const c of convRows) {
    if (authorizedScopes.has(c.scope_id)) {
      authorizedConvs.add(c.conversation_id);
    }
  }

  // Scan audit_events in stable descending seq order
  const rawRows = (
    params.beforeSeq !== undefined
      ? db
          .prepare(
            `SELECT seq, entity_type, entity_id, event_type, occurred_at, delta_mu, details_json
               FROM audit_events
              WHERE seq < ?
              ORDER BY seq DESC
              LIMIT 500`,
          )
          .all(params.beforeSeq)
      : db
          .prepare(
            `SELECT seq, entity_type, entity_id, event_type, occurred_at, delta_mu, details_json
               FROM audit_events
              ORDER BY seq DESC
              LIMIT 500`,
          )
          .all()
  ) as Array<{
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

  for (const row of rawRows) {
    lastScannedSeq = row.seq;
    if (!params.includeAll && !IMPORTANT_EVENT_TYPES.has(row.event_type)) {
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
    let resolvedRoutineId: string | null =
      typeof details?.["routineId"] === "string" ? details["routineId"] : null;
    let resolvedTriggerId: string | null =
      typeof details?.["triggerId"] === "string" ? details["triggerId"] : null;

    if (detailScope) {
      authorized = authorizedScopes.has(detailScope) && (detailPrincipal === null || detailPrincipal === params.principalId);
    } else if (detailPrincipal === params.principalId) {
      authorized = true;
    } else if (row.entity_type === "approval" || row.entity_type === "effect") {
      // Resolve via authoritative approvals/proposals table
      const linked = db
        .prepare(
          row.entity_type === "approval"
            ? `SELECT p.scope_id, p.conversation_id, p.runtime_epoch FROM approvals a JOIN proposals p ON p.proposal_id = a.proposal_id WHERE a.approval_id = ?`
            : `SELECT p.scope_id, p.conversation_id, p.runtime_epoch FROM effects e JOIN approvals a ON a.approval_id = e.approval_id JOIN proposals p ON p.proposal_id = a.proposal_id WHERE e.effect_id = ?`,
        )
        .get(row.entity_id) as { scope_id: string; conversation_id: string; runtime_epoch: string } | undefined;
      if (linked && authorizedScopes.has(linked.scope_id)) {
        authorized = true;
        resolvedConvId = linked.conversation_id;
        if (linked.runtime_epoch !== params.activeRuntimeEpoch) {
          resolvedConvId = null;
        }
      }
    } else if (row.entity_type === "routine") {
      const r = db.prepare("SELECT principal_id, scope_id FROM routines WHERE routine_id = ?").get(row.entity_id) as
        | { principal_id: string; scope_id: string }
        | undefined;
      if (r && r.principal_id === params.principalId && authorizedScopes.has(r.scope_id)) {
        authorized = true;
        resolvedRoutineId = row.entity_id;
      }
    }

    if (!authorized) continue;

    // If epoch is recorded and differs from active epoch, do not link to active conversation
    const canViewRun = Boolean(
      resolvedConvId &&
        (detailEpoch === null || detailEpoch === params.activeRuntimeEpoch) &&
        authorizedConvs.has(resolvedConvId),
    );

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
      conversationId: canViewRun ? resolvedConvId : null,
      canViewRun,
      routineId: resolvedRoutineId,
      triggerId: resolvedTriggerId,
      deltaMu: row.delta_mu,
    });

    if (items.length >= limit) break;
  }

  return {
    items,
    nextBeforeSeq: items.length >= limit && lastScannedSeq !== null ? lastScannedSeq : null,
  };
}
