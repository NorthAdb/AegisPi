import type { DatabaseSync } from "node:sqlite";
import { hasConversationAccess } from "./access.ts";
import { mintId } from "./canonical.ts";
import { withImmediateTx, writeAuditEvent } from "./db.ts";
import { verifyProposalSourcesReadAuthorized } from "./policy.ts";
import type { DuplicateCheckOutcome, OutboxState, SdkSignalOutcome } from "./signal-outbox.ts";

export const DEFAULT_BUSINESS_DECISION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type BusinessDecisionState = "PENDING" | "ANSWERED" | "EXPIRED" | "CANCELLED";
export type BusinessDecisionDeliveryStatus =
  | "WAITING"
  | "RECORDED"
  | "DELIVERED"
  | "RESUMED"
  | "NEEDS_REVIEW"
  | "EXPIRED"
  | "CANCELLED";

export interface BusinessDecisionOption {
  id: string;
  label: string;
  description?: string;
}

export interface BusinessDecisionRow {
  decision_id: string;
  runtime_epoch: string;
  conversation_id: string;
  scope_id: string;
  principal_id: string;
  tool_task_id: string;
  call_id: string;
  signal_key: string;
  version: number;
  question: string;
  options_json: string;
  allow_free_text: number;
  source_kind: "chat" | "routine";
  source_label: string | null;
  routine_id: string | null;
  trigger_id: string | null;
  state: BusinessDecisionState;
  expires_at: number;
  selected_option: string | null;
  answer_text: string | null;
  answered_by: string | null;
  answered_at: number | null;
  answer_source: string | null;
  answer_idempotency_key: string | null;
  consumed_at: number | null;
  consumed_count: number;
  created_at: number;
  updated_at: number;
}

export interface DecisionOutboxItem {
  decision_id: string;
  signal_key: string;
  state: OutboxState;
  sdk_result: string | null;
  reason: string | null;
  attempts: number;
  updated_at: number;
  runtime_epoch: string;
  conversation_id: string;
  tool_task_id: string;
  version: number;
  selected_option: string | null;
  answer_text: string | null;
  consumed_count: number;
  decision_state: BusinessDecisionState;
}

export interface BusinessDecisionView {
  decisionId: string;
  runtimeEpoch: string;
  conversationId: string;
  scopeId: string;
  toolTaskId: string;
  callId: string;
  signalKey: string;
  version: number;
  question: string;
  options: BusinessDecisionOption[];
  allowFreeText: boolean;
  sourceKind: "chat" | "routine";
  sourceLabel: string | null;
  routineId: string | null;
  triggerId: string | null;
  state: BusinessDecisionState;
  deliveryStatus: BusinessDecisionDeliveryStatus;
  deliveryReason: string | null;
  expiresAt: number;
  selectedOption: string | null;
  answerText: string | null;
  answeredBy: string | null;
  answeredAt: number | null;
  answerSource: string | null;
  consumedAt: number | null;
  consumedCount: number;
  createdAt: number;
  updatedAt: number;
}

export function buildDecisionSignalKey(runtimeEpoch: string, toolTaskId: string, waitNonce: string): string {
  return `bd:${runtimeEpoch}:t${toolTaskId}:${waitNonce}`;
}

function canAccessDecision(db: DatabaseSync, row: BusinessDecisionRow, principalId: string): boolean {
  const target = { runtimeEpoch: row.runtime_epoch, conversationId: row.conversation_id, scopeId: row.scope_id, principalId };
  return row.principal_id === principalId && hasConversationAccess(db, target) &&
    verifyProposalSourcesReadAuthorized(db, target).ok;
}

function deriveDeliveryStatus(
  row: BusinessDecisionRow,
  outbox: { state: OutboxState; reason: string | null } | null,
): { status: BusinessDecisionDeliveryStatus; reason: string | null } {
  if (row.state === "EXPIRED") return { status: "EXPIRED", reason: "deadline_expired" };
  if (row.state === "CANCELLED") return { status: "CANCELLED", reason: "cancelled" };
  if (row.state === "PENDING") return { status: "WAITING", reason: null };
  // ANSWERED: distinguish recorded vs delivered vs resumed vs needs_review
  if (row.consumed_count >= 1 && row.consumed_at !== null) {
    return { status: "RESUMED", reason: outbox?.reason ?? "task_resumed" };
  }
  if (outbox?.state === "ISOLATED") {
    return { status: "NEEDS_REVIEW", reason: outbox.reason ?? "outbox_isolated" };
  }
  if (outbox?.state === "ACKED") {
    return { status: "DELIVERED", reason: outbox.reason ?? "sdk_delivered" };
  }
  return { status: "RECORDED", reason: outbox?.reason ?? "pending_delivery" };
}

export function toBusinessDecisionView(
  row: BusinessDecisionRow,
  outbox: { state: OutboxState; reason: string | null } | null,
): BusinessDecisionView {
  let options: BusinessDecisionOption[] = [];
  try {
    const parsed = JSON.parse(row.options_json);
    if (Array.isArray(parsed)) options = parsed as BusinessDecisionOption[];
  } catch {
    options = [];
  }
  const delivery = deriveDeliveryStatus(row, outbox);
  return {
    decisionId: row.decision_id,
    runtimeEpoch: row.runtime_epoch,
    conversationId: row.conversation_id,
    scopeId: row.scope_id,
    toolTaskId: row.tool_task_id,
    callId: row.call_id,
    signalKey: row.signal_key,
    version: row.version,
    question: row.question,
    options,
    allowFreeText: row.allow_free_text === 1,
    sourceKind: row.source_kind,
    sourceLabel: row.source_label,
    routineId: row.routine_id,
    triggerId: row.trigger_id,
    state: row.state,
    deliveryStatus: delivery.status,
    deliveryReason: delivery.reason,
    expiresAt: row.expires_at,
    selectedOption: row.selected_option,
    answerText: row.answer_text,
    answeredBy: row.answered_by,
    answeredAt: row.answered_at,
    answerSource: row.answer_source,
    consumedAt: row.consumed_at,
    consumedCount: row.consumed_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function proposeOrGetBusinessDecision(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationId: string;
    scopeId: string;
    principalId: string;
    toolTaskId: string;
    callId: string;
    signalKey: string;
    question: string;
    options?: BusinessDecisionOption[];
    allowFreeText?: boolean;
    sourceKind?: "chat" | "routine";
    sourceLabel?: string | null;
    routineId?: string | null;
    triggerId?: string | null;
    expiresAt?: number;
    now: number;
  },
): BusinessDecisionRow {
  return withImmediateTx(db, () => {
    const existing = db
      .prepare(
        `SELECT * FROM business_decisions
          WHERE runtime_epoch = ? AND tool_task_id = ? AND signal_key = ?`,
      )
      .get(params.runtimeEpoch, params.toolTaskId, params.signalKey) as unknown as BusinessDecisionRow | undefined;
    if (existing) return existing;

    const decisionId = mintId("bdec");
    const options = Array.isArray(params.options) ? params.options : [];
    const allowFreeText = params.allowFreeText === undefined ? 1 : params.allowFreeText ? 1 : 0;
    const expiresAt =
      typeof params.expiresAt === "number" && Number.isFinite(params.expiresAt) && params.expiresAt > params.now
        ? Math.min(params.expiresAt, params.now + DEFAULT_BUSINESS_DECISION_TTL_MS)
        : params.now + DEFAULT_BUSINESS_DECISION_TTL_MS;

    db.prepare(
      `INSERT INTO business_decisions(
         decision_id, runtime_epoch, conversation_id, scope_id, principal_id,
         tool_task_id, call_id, signal_key, version, question, options_json,
         allow_free_text, source_kind, source_label, routine_id, trigger_id,
         state, expires_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
    ).run(
      decisionId,
      params.runtimeEpoch,
      params.conversationId,
      params.scopeId,
      params.principalId,
      params.toolTaskId,
      params.callId,
      params.signalKey,
      params.question.trim(),
      JSON.stringify(options),
      allowFreeText,
      params.sourceKind ?? "chat",
      params.sourceLabel ?? null,
      params.routineId ?? null,
      params.triggerId ?? null,
      expiresAt,
      params.now,
      params.now,
    );

    writeAuditEvent(db, {
      entityType: "business_decision",
      entityId: decisionId,
      eventKey: `bdec:create:${decisionId}`,
      eventType: "business_decision_created",
      occurredAt: params.now,
      details: {
        runtimeEpoch: params.runtimeEpoch,
        conversationId: params.conversationId,
        scopeId: params.scopeId,
        principalId: params.principalId,
        sourceKind: params.sourceKind ?? "chat",
        routineId: params.routineId ?? null,
        triggerId: params.triggerId ?? null,
        expiresAt,
      },
    });

    return db
      .prepare("SELECT * FROM business_decisions WHERE decision_id = ?")
      .get(decisionId) as unknown as BusinessDecisionRow;
  });
}

export type AnswerBusinessDecisionResult =
  | {
      ok: true;
      httpStatus: 200;
      idempotentReplay: boolean;
      decision: BusinessDecisionView;
    }
  | {
      ok: false;
      httpStatus: 400 | 403 | 404 | 409;
      code: string;
      message: string;
    };

export function answerBusinessDecision(
  db: DatabaseSync,
  params: {
    decisionId: string;
    expectedVersion?: number;
    targetConversation?: { runtimeEpoch: string; conversationId: string };
    actorPrincipalId: string;
    selectedOption?: string | null;
    answerText?: string | null;
    answerSource: "card" | "inbox" | "chat_targeted";
    idempotencyKey?: string;
    now: number;
  },
): AnswerBusinessDecisionResult {
  return withImmediateTx(db, () => {
    const row = db
      .prepare("SELECT * FROM business_decisions WHERE decision_id = ?")
      .get(params.decisionId) as unknown as BusinessDecisionRow | undefined;
    if (!row) {
      return { ok: false, httpStatus: 404, code: "decision_not_found", message: "Decision not found" };
    }

    // Verify runtime epoch is still ACTIVE
    const epoch = db
      .prepare("SELECT status FROM runtime_epochs WHERE runtime_epoch = ?")
      .get(row.runtime_epoch) as { status: string } | undefined;
    if (!epoch || epoch.status !== "ACTIVE") {
      return {
        ok: false,
        httpStatus: 409,
        code: "runtime_epoch_retired",
        message: "Decision belongs to a retired runtime epoch",
      };
    }

    if (!canAccessDecision(db, row, params.actorPrincipalId) ||
        (params.targetConversation &&
          (params.targetConversation.runtimeEpoch !== row.runtime_epoch ||
           params.targetConversation.conversationId !== row.conversation_id))) {
      return {
        ok: false,
        httpStatus: 403,
        code: "forbidden",
        message: "Actor is not authorized for this decision",
      };
    }

    // Idempotent replay for the exact same idempotencyKey
    if (
      params.idempotencyKey &&
      row.state === "ANSWERED" &&
      row.answer_idempotency_key === params.idempotencyKey &&
      row.answered_by === params.actorPrincipalId
    ) {
      if ((params.selectedOption?.trim() || null) !== row.selected_option ||
          (params.answerText?.trim() || null) !== row.answer_text) {
        return { ok: false, httpStatus: 409, code: "decision_key_conflict", message: "Answer differs from the recorded decision" };
      }
      const outbox = db
        .prepare("SELECT state, reason FROM decision_signal_outbox WHERE decision_id = ?")
        .get(row.decision_id) as { state: OutboxState; reason: string | null } | undefined;
      return {
        ok: true,
        httpStatus: 200,
        idempotentReplay: true,
        decision: toBusinessDecisionView(row, outbox ?? null),
      };
    }

    // Check expiration before accepting answer
    if (row.state === "PENDING" && params.now >= row.expires_at) {
      db.prepare(
        `UPDATE business_decisions SET state = 'EXPIRED', updated_at = ? WHERE decision_id = ? AND state = 'PENDING'`,
      ).run(params.now, row.decision_id);
      writeAuditEvent(db, {
        entityType: "business_decision",
        entityId: row.decision_id,
        eventKey: `bdec:expire:${row.decision_id}`,
        eventType: "business_decision_expired",
        occurredAt: params.now,
        details: {
          runtimeEpoch: row.runtime_epoch,
          conversationId: row.conversation_id,
          scopeId: row.scope_id,
          principalId: row.principal_id,
        },
      });
      return { ok: false, httpStatus: 409, code: "decision_expired", message: "Decision deadline has passed" };
    }

    if (row.state !== "PENDING") {
      return {
        ok: false,
        httpStatus: 409,
        code: `decision_${row.state.toLowerCase()}`,
        message: `Decision is already ${row.state}`,
      };
    }

    if (params.expectedVersion !== undefined && params.expectedVersion !== row.version) {
      return {
        ok: false,
        httpStatus: 409,
        code: "decision_version_conflict",
        message: `Expected version ${params.expectedVersion} does not match current version ${row.version}`,
      };
    }

    // Validate option / text payload
    let options: BusinessDecisionOption[] = [];
    try {
      const parsed = JSON.parse(row.options_json);
      if (Array.isArray(parsed)) options = parsed as BusinessDecisionOption[];
    } catch {
      options = [];
    }
    const selectedOption = params.selectedOption?.trim() || null;
    const answerText = params.answerText?.trim() || null;

    if (options.length > 0 && selectedOption !== null) {
      if (!options.some((o) => o.id === selectedOption || o.label === selectedOption)) {
        return {
          ok: false,
          httpStatus: 400,
          code: "invalid_option",
          message: "Selected option is not valid for this decision",
        };
      }
    }
    if (selectedOption === null && answerText === null) {
      return {
        ok: false,
        httpStatus: 400,
        code: "empty_answer",
        message: "Provide an option or answer text",
      };
    }
    if (selectedOption === null && options.length > 0 && row.allow_free_text !== 1) {
      return {
        ok: false,
        httpStatus: 400,
        code: "option_required",
        message: "Selecting one of the provided options is required",
      };
    }

    // Atomic CAS update + outbox enqueue in same host transaction
    const upd = db
      .prepare(
        `UPDATE business_decisions
            SET state = 'ANSWERED',
                version = version + 1,
                selected_option = ?,
                answer_text = ?,
                answered_by = ?,
                answered_at = ?,
                answer_source = ?,
                answer_idempotency_key = ?,
                updated_at = ?
          WHERE decision_id = ? AND state = 'PENDING' AND version = ?`,
      )
      .run(
        selectedOption,
        answerText,
        params.actorPrincipalId,
        params.now,
        params.answerSource,
        params.idempotencyKey ?? null,
        params.now,
        row.decision_id,
        row.version,
      );

    if (Number(upd.changes) !== 1) {
      return {
        ok: false,
        httpStatus: 409,
        code: "decision_already_resolved",
        message: "Decision was concurrently resolved",
      };
    }

    db.prepare(
      `INSERT INTO decision_signal_outbox(decision_id, signal_key, state, sdk_result, reason, attempts, updated_at)
       VALUES (?, ?, 'PENDING', NULL, NULL, 0, ?)`,
    ).run(row.decision_id, row.signal_key, params.now);

    writeAuditEvent(db, {
      entityType: "business_decision",
      entityId: row.decision_id,
      eventKey: `bdec:answer:${row.decision_id}`,
      eventType: "business_decision_answered",
      occurredAt: params.now,
      details: {
        runtimeEpoch: row.runtime_epoch,
        conversationId: row.conversation_id,
        scopeId: row.scope_id,
        principalId: params.actorPrincipalId,
        answerSource: params.answerSource,
        hasOption: selectedOption !== null,
        hasText: answerText !== null,
      },
    });

    const updated = db
      .prepare("SELECT * FROM business_decisions WHERE decision_id = ?")
      .get(row.decision_id) as unknown as BusinessDecisionRow;
    const outbox = db
      .prepare("SELECT state, reason FROM decision_signal_outbox WHERE decision_id = ?")
      .get(row.decision_id) as { state: OutboxState; reason: string | null } | undefined;

    return {
      ok: true,
      httpStatus: 200,
      idempotentReplay: false,
      decision: toBusinessDecisionView(updated, outbox ?? null),
    };
  });
}

export function expireOverdueBusinessDecisions(db: DatabaseSync, now: number): number {
  return withImmediateTx(db, () => {
    const overdue = db
      .prepare(
        `SELECT decision_id, runtime_epoch, conversation_id, scope_id, principal_id
           FROM business_decisions
          WHERE state = 'PENDING' AND expires_at <= ?`,
      )
      .all(now) as Array<{
      decision_id: string;
      runtime_epoch: string;
      conversation_id: string;
      scope_id: string;
      principal_id: string;
    }>;
    for (const item of overdue) {
      db.prepare(
        `UPDATE business_decisions SET state = 'EXPIRED', updated_at = ? WHERE decision_id = ? AND state = 'PENDING'`,
      ).run(now, item.decision_id);
      writeAuditEvent(db, {
        entityType: "business_decision",
        entityId: item.decision_id,
        eventKey: `bdec:expire:${item.decision_id}`,
        eventType: "business_decision_expired",
        occurredAt: now,
        details: {
          runtimeEpoch: item.runtime_epoch,
          conversationId: item.conversation_id,
          scopeId: item.scope_id,
          principalId: item.principal_id,
        },
      });
    }
    return overdue.length;
  });
}

export function cancelBusinessDecisionsForConversation(
  db: DatabaseSync,
  params: { runtimeEpoch: string; conversationId: string; reason: string; now: number },
): number {
  return withImmediateTx(db, () => {
    const pending = db
      .prepare(
        `SELECT decision_id, scope_id, principal_id
           FROM business_decisions
          WHERE runtime_epoch = ? AND conversation_id = ? AND state = 'PENDING'`,
      )
      .all(params.runtimeEpoch, params.conversationId) as Array<{
      decision_id: string;
      scope_id: string;
      principal_id: string;
    }>;
    for (const item of pending) {
      db.prepare(
        `UPDATE business_decisions SET state = 'CANCELLED', updated_at = ? WHERE decision_id = ? AND state = 'PENDING'`,
      ).run(params.now, item.decision_id);
      writeAuditEvent(db, {
        entityType: "business_decision",
        entityId: item.decision_id,
        eventKey: `bdec:cancel:${item.decision_id}`,
        eventType: "business_decision_cancelled",
        occurredAt: params.now,
        details: {
          runtimeEpoch: params.runtimeEpoch,
          conversationId: params.conversationId,
          scopeId: item.scope_id,
          principalId: item.principal_id,
          reason: params.reason,
        },
      });
    }
    return pending.length;
  });
}

export function listPendingDecisionOutboxItems(
  db: DatabaseSync,
  activeRuntimeEpoch?: string,
): DecisionOutboxItem[] {
  const sql = `
    SELECT
      o.decision_id, o.signal_key, o.state, o.sdk_result, o.reason, o.attempts, o.updated_at,
      d.runtime_epoch, d.conversation_id, d.tool_task_id, d.version,
      d.selected_option, d.answer_text, d.consumed_count, d.state AS decision_state
    FROM decision_signal_outbox o
    JOIN business_decisions d ON d.decision_id = o.decision_id
    WHERE o.state = 'PENDING'
    ${activeRuntimeEpoch ? "AND d.runtime_epoch = ?" : ""}
    ORDER BY o.updated_at ASC, o.decision_id ASC
  `;
  return (activeRuntimeEpoch
    ? db.prepare(sql).all(activeRuntimeEpoch)
    : db.prepare(sql).all()) as unknown as DecisionOutboxItem[];
}

export function recordDecisionOutboxOutcome(
  db: DatabaseSync,
  params: {
    decisionId: string;
    sdkOutcome: SdkSignalOutcome;
    duplicateCheck?: DuplicateCheckOutcome;
    taskObservedAnswer?: boolean;
    reason?: string;
    now: number;
  },
): { outboxState: OutboxState } {
  return withImmediateTx(db, () => {
    const row = db
      .prepare("SELECT decision_id, state FROM decision_signal_outbox WHERE decision_id = ?")
      .get(params.decisionId) as { decision_id: string; state: OutboxState } | undefined;
    if (!row || row.state !== "PENDING") {
      return { outboxState: row?.state ?? "ISOLATED" };
    }

    let nextState: OutboxState = "ISOLATED";
    let reason = params.reason ?? params.sdkOutcome;
    switch (params.sdkOutcome) {
      case "delivered":
        nextState = "ACKED";
        reason = "sdk_delivered";
        break;
      case "duplicate":
        if (params.duplicateCheck === "matched") {
          nextState = "ACKED";
          reason = "sdk_duplicate_same_value";
        } else if (params.duplicateCheck === "conflict") {
          nextState = "ISOLATED";
          reason = "sdk_duplicate_value_conflict";
        } else {
          // Only a durable observation by the waiting task can acknowledge an opaque duplicate.
          return { outboxState: "PENDING" };
        }
        break;
      case "invalid":
        nextState = "ISOLATED";
        reason = params.reason ?? "sdk_invalid_signal_contract";
        break;
      case "closed":
      case "not_found":
        if (params.taskObservedAnswer) {
          nextState = "ACKED";
          reason = `sdk_${params.sdkOutcome}_already_consumed`;
        } else {
          nextState = "ISOLATED";
          reason = params.reason ?? `sdk_${params.sdkOutcome}_unverified_needs_review`;
        }
        break;
    }

    db.prepare(
      `UPDATE decision_signal_outbox
          SET state = ?, sdk_result = ?, reason = ?, attempts = attempts + 1, updated_at = ?
        WHERE decision_id = ? AND state = 'PENDING'`,
    ).run(nextState, params.sdkOutcome, reason, params.now, params.decisionId);

    const dec = db
      .prepare("SELECT runtime_epoch, conversation_id, scope_id, principal_id FROM business_decisions WHERE decision_id = ?")
      .get(params.decisionId) as
      | { runtime_epoch: string; conversation_id: string; scope_id: string; principal_id: string }
      | undefined;

    writeAuditEvent(db, {
      entityType: "decision_signal_outbox",
      entityId: params.decisionId,
      eventKey: `bdec:outbox:${params.decisionId}:${params.sdkOutcome}:${nextState}`,
      eventType: nextState === "ACKED" ? "decision_outbox_acked" : "decision_outbox_isolated",
      occurredAt: params.now,
      details: {
        runtimeEpoch: dec?.runtime_epoch ?? null,
        conversationId: dec?.conversation_id ?? null,
        scopeId: dec?.scope_id ?? null,
        principalId: dec?.principal_id ?? null,
        sdkOutcome: params.sdkOutcome,
        nextState,
        reason,
      },
    });

    return { outboxState: nextState };
  });
}

export function markBusinessDecisionConsumed(
  db: DatabaseSync,
  params: { decisionId: string; now: number },
): BusinessDecisionRow | null {
  return withImmediateTx(db, () => {
    const row = db
      .prepare("SELECT * FROM business_decisions WHERE decision_id = ?")
      .get(params.decisionId) as unknown as BusinessDecisionRow | undefined;
    if (!row || row.state !== "ANSWERED" || !canAccessDecision(db, row, row.principal_id)) return null;
    if (row.consumed_count >= 1) return row;

    db.prepare(
      `UPDATE business_decisions
          SET consumed_count = 1,
              consumed_at = COALESCE(consumed_at, ?),
              updated_at = ?
        WHERE decision_id = ?`,
    ).run(params.now, params.now, params.decisionId);

    db.prepare(
      `UPDATE decision_signal_outbox
          SET state = 'ACKED',
              sdk_result = COALESCE(sdk_result, 'reentry_observed'),
              reason = COALESCE(reason, 'observed_by_task_resumption'),
              updated_at = ?
        WHERE decision_id = ? AND state = 'PENDING'`,
    ).run(params.now, params.decisionId);

    writeAuditEvent(db, {
      entityType: "business_decision",
      entityId: params.decisionId,
      eventKey: `bdec:resumed:${params.decisionId}`,
      eventType: "business_decision_resumed",
      occurredAt: params.now,
      details: {
        runtimeEpoch: row.runtime_epoch,
        conversationId: row.conversation_id,
        scopeId: row.scope_id,
        principalId: row.principal_id,
      },
    });

    return db
      .prepare("SELECT * FROM business_decisions WHERE decision_id = ?")
      .get(params.decisionId) as unknown as BusinessDecisionRow;
  });
}

export function getAuthorizedBusinessDecision(
  db: DatabaseSync,
  params: { decisionId: string; principalId: string },
): BusinessDecisionView | null {
  const row = db
    .prepare("SELECT * FROM business_decisions WHERE decision_id = ?")
    .get(params.decisionId) as unknown as BusinessDecisionRow | undefined;
  if (!row || !canAccessDecision(db, row, params.principalId)) return null;
  const outbox = db
    .prepare("SELECT state, reason FROM decision_signal_outbox WHERE decision_id = ?")
    .get(row.decision_id) as { state: OutboxState; reason: string | null } | undefined;
  return toBusinessDecisionView(row, outbox ?? null);
}

export function listBusinessDecisionsForPrincipal(
  db: DatabaseSync,
  params: {
    principalId: string;
    runtimeEpoch: string;
    conversationId?: string;
    onlyPending?: boolean;
  },
): BusinessDecisionView[] {
  const clauses = ["d.runtime_epoch = ?", "d.principal_id = ?"];
  const args: Array<string | number> = [params.runtimeEpoch, params.principalId];
  if (params.conversationId) {
    clauses.push("d.conversation_id = ?");
    args.push(params.conversationId);
  }
  if (params.onlyPending) {
    clauses.push("d.state = 'PENDING'");
  }
  const rows = db
    .prepare(
      `SELECT d.*
         FROM business_decisions d
        WHERE ${clauses.join(" AND ")}
        ORDER BY d.created_at DESC`,
    )
    .all(...args) as unknown as BusinessDecisionRow[];

  const result: BusinessDecisionView[] = [];
  for (const row of rows) {
    if (!canAccessDecision(db, row, params.principalId)) continue;
    const outbox = db
      .prepare("SELECT state, reason FROM decision_signal_outbox WHERE decision_id = ?")
      .get(row.decision_id) as { state: OutboxState; reason: string | null } | undefined;
    result.push(toBusinessDecisionView(row, outbox ?? null));
  }
  return result;
}
