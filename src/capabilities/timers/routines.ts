import { createCognitiveStore } from "../../governance/cognitive-store.ts";
import type { DatabaseSync } from "node:sqlite";
import { hasInteractiveAccess } from "../../governance/conversation-authority.ts";
import { verifyProposalSourcesReadAuthorized } from "../../governance/policy.ts";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "../../governance/approvals.ts";
import { canonicalJson, mintId, sha256Hex } from "../../governance/canonical.ts";
import { withImmediateTx, writeAuditEvent } from "../../governance/db.ts";
import { insertRememberedRule, matchRememberedRule } from "../../governance/rules.ts";

export type RoutineScheduleKind = "once" | "daily" | "weekly";

export interface RoutineScheduleSpec {
  kind: RoutineScheduleKind;
  /** For daily/weekly: 0-23 */
  hour?: number;
  /** For daily/weekly: 0-59 */
  minute?: number;
  /** For weekly: 0 (Sun) - 6 (Sat) */
  dayOfWeek?: number;
  /** For once: explicit UTC ms instant */
  onceAtUtcMs?: number;
}

export interface RoutineSkipCondition {
  kind: "weekend" | "weekday";
  label: string;
}

export type RoutinePrecheckSpec =
  | { kind: "imap_unread_delta" }
  | { kind: "rss_feed_delta" | "web_content_delta"; sourceId: string }
  | { kind: "workspace_mtime_delta"; path: string }
  | { kind: "github_readonly_delta"; repoId: string; ref: string; path: string };

export function parseRoutinePrecheck(input: unknown): RoutinePrecheckSpec | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_routine_precheck");
  const fields = input as Record<string, unknown>;
  const valid = (value: unknown) => typeof value === "string" && value.trim().length > 0 &&
    value.length <= 512 && !/[\u0000-\u001f\u007f]/u.test(value);
  if (fields.kind === "imap_unread_delta" && Object.keys(fields).length === 1) {
    return { kind: "imap_unread_delta" };
  }
  if ((fields.kind === "rss_feed_delta" || fields.kind === "web_content_delta") &&
      Object.keys(fields).length === 2 && valid(fields.sourceId)) {
    return { kind: fields.kind, sourceId: fields.sourceId as string };
  }
  if (fields.kind === "workspace_mtime_delta" && Object.keys(fields).length === 2 && valid(fields.path)) {
    return { kind: "workspace_mtime_delta", path: fields.path as string };
  }
  if (fields.kind === "github_readonly_delta" && Object.keys(fields).length === 4 &&
      valid(fields.repoId) && valid(fields.ref) && valid(fields.path)) {
    return { kind: "github_readonly_delta", repoId: fields.repoId as string, ref: fields.ref as string, path: fields.path as string };
  }
  throw new Error("invalid_routine_precheck");
}

export interface RoutinePreview {
  name: string;
  prompt: string;
  timezone: string;
  scheduleKind: RoutineScheduleKind;
  scheduleSpec: RoutineScheduleSpec;
  skipCondition: RoutineSkipCondition | null;
  nextRunUtcMs: number;
  nextRunLocalText: string;
  scopeSummary: string;
  requiresConfirmation: boolean;
  matchedRuleId: string | null;
}

export interface RoutineRow {
  routine_id: string;
  principal_id: string;
  scope_id: string;
  name: string;
  prompt: string;
  timezone: string;
  schedule_kind: RoutineScheduleKind;
  schedule_json: string;
  skip_condition_json: string | null;
  precheck_spec_json: string | null;
  consecutive_failures: number;
  failure_notified: number;
  enabled: number;
  next_run_utc_ms: number | null;
  last_run_utc_ms: number | null;
  last_status: string | null;
  last_result_summary: string | null;
  last_result_trigger_id: string | null;
  created_at: number;
  updated_at: number;
}

export interface RoutineTriggerRow {
  trigger_id: string;
  routine_id: string;
  scheduled_instant_utc: number;
  correlation_key: string;
  conversation_id: string | null;
  pi_request_id: string | null;
  submission_id: number | null;
  state: "REGISTERED" | "ADMITTED" | "SUCCEEDED" | "FAILED" | "SKIPPED" | "PENDING_RECONCILE";
  reason: string | null;
  run_number?: number;
  actual_fired_at?: number | null;
  result_summary?: string | null;
  completed_at?: number | null;
  precheck_digest?: string | null;
  created_at: number;
  updated_at: number;
}

export type RoutineDraftState = "DRAFT" | "CONFIRMED" | "CANCELLED";

export interface RoutineDraftRow {
  draft_id: string;
  runtime_epoch: string;
  conversation_id: string;
  principal_id: string;
  scope_id: string;
  version: number;
  state: RoutineDraftState;
  name: string;
  prompt: string;
  timezone: string;
  schedule_kind: RoutineScheduleKind;
  schedule_json: string;
  skip_condition_json: string | null;
  next_run_utc_ms: number;
  missing_fields_json: string;
  parser_defaults_json: string;
  source_kind: "chat" | "workspace" | "todo";
  source_todo_id: string | null;
  preview_hash: string;
  confirmed_routine_id: string | null;
  confirm_idempotency_key: string | null;
  created_at: number;
  updated_at: number;
}

export interface RoutineDraftView {
  draftId: string;
  runtimeEpoch: string;
  conversationId: string;
  principalId: string;
  scopeId: string;
  version: number;
  state: RoutineDraftState;
  name: string;
  prompt: string;
  timezone: string;
  scheduleKind: RoutineScheduleKind;
  scheduleSpec: RoutineScheduleSpec;
  skipCondition: RoutineSkipCondition | null;
  nextRunUtcMs: number;
  nextRunLocalText: string;
  missingFields: string[];
  parserDefaults: string[];
  sourceKind: "chat" | "workspace" | "todo";
  sourceTodoId: string | null;
  previewHash: string;
  confirmedRoutineId: string | null;
  requiresConfirmation: boolean;
  matchedRuleId: string | null;
  createdAt: number;
  updatedAt: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

function getZonedParts(utcMs: number, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
} {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date(utcMs));
  const getNum = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? "0");
  const wdRaw = (parts.find((p) => p.type === "weekday")?.value ?? "Mon").toLowerCase();
  const wdMap: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  const rawHour = getNum("hour");
  return {
    year: getNum("year"),
    month: getNum("month"),
    day: getNum("day"),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: getNum("minute"),
    second: getNum("second"),
    weekday: wdMap[wdRaw] ?? 1,
  };
}

/**
 * Converts a local wall-clock date+time in an IANA timezone to a deterministic UTC timestamp (ms).
 * Iteratively refines offset so DST transitions converge cleanly without external timezone libraries.
 */
export function zonedWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  let guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  for (let i = 0; i < 3; i++) {
    const p = getZonedParts(guess, timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    const diff = targetUtc - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

export function formatUtcInTimezone(utcMs: number, timeZone: string): string {
  const p = getZonedParts(utcMs, timeZone);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)} (${timeZone})`;
}

export function computeNextRunUtcMs(
  spec: RoutineScheduleSpec,
  timeZone: string,
  afterUtcMs: number,
): number | null {
  if (spec.kind === "once") {
    const t = spec.onceAtUtcMs ?? afterUtcMs + 60_000;
    return t > afterUtcMs ? t : null;
  }

  const hour = Math.max(0, Math.min(23, spec.hour ?? 9));
  const minute = Math.max(0, Math.min(59, spec.minute ?? 0));
  const nowParts = getZonedParts(afterUtcMs, timeZone);

  if (spec.kind === "daily") {
    for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
      const probe = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + dayOffset, 12, 0, 0));
      const candidate = zonedWallClockToUtcMs(
        probe.getUTCFullYear(),
        probe.getUTCMonth() + 1,
        probe.getUTCDate(),
        hour,
        minute,
        timeZone,
      );
      if (candidate > afterUtcMs) return candidate;
    }
    return afterUtcMs + 24 * 60 * 60 * 1000;
  }

  // Weekly
  const targetDow = Math.max(0, Math.min(6, spec.dayOfWeek ?? 5));
  for (let dayOffset = 0; dayOffset <= 8; dayOffset++) {
    const probe = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + dayOffset, 12, 0, 0));
    const candidate = zonedWallClockToUtcMs(
      probe.getUTCFullYear(),
      probe.getUTCMonth() + 1,
      probe.getUTCDate(),
      hour,
      minute,
      timeZone,
    );
    if (candidate <= afterUtcMs) continue;
    const candParts = getZonedParts(candidate, timeZone);
    if (candParts.weekday === targetDow) {
      return candidate;
    }
  }
  return afterUtcMs + 7 * 24 * 60 * 60 * 1000;
}

/**
 * When a host was down across multiple missed periods, collapses all missed periods to ONLY the most recent
 * due instant (<= now) and computes the next future run (> now).
 */
export function collapseMissedInstantsToLatest(
  spec: RoutineScheduleSpec,
  timeZone: string,
  scheduledDueUtcMs: number,
  nowMs: number,
): { latestDueUtcMs: number; nextFutureUtcMs: number | null } {
  if (spec.kind === "once") {
    return { latestDueUtcMs: scheduledDueUtcMs, nextFutureUtcMs: null };
  }
  let latest = scheduledDueUtcMs;
  let guard = 0;
  while (guard < 400) {
    guard++;
    const next = computeNextRunUtcMs(spec, timeZone, latest);
    if (next === null) {
      return { latestDueUtcMs: latest, nextFutureUtcMs: null };
    }
    if (next > nowMs) {
      return { latestDueUtcMs: latest, nextFutureUtcMs: next };
    }
    latest = next;
  }
  return { latestDueUtcMs: latest, nextFutureUtcMs: computeNextRunUtcMs(spec, timeZone, nowMs) };
}

export function evaluateSkipCondition(
  skipCondition: RoutineSkipCondition | null,
  instantUtcMs: number,
  timeZone: string,
): { shouldSkip: boolean; reason?: string } {
  if (!skipCondition) return { shouldSkip: false };
  const parts = getZonedParts(instantUtcMs, timeZone);
  const isWeekend = parts.weekday === 0 || parts.weekday === 6;
  if (skipCondition.kind === "weekend" && isWeekend) {
    return { shouldSkip: true, reason: `Skipped by condition: ${skipCondition.label}` };
  }
  if (skipCondition.kind === "weekday" && !isWeekend) {
    return { shouldSkip: true, reason: `Skipped by condition: ${skipCondition.label}` };
  }
  return { shouldSkip: false };
}

/**
 * Parses Chinese or English natural language into a confirmable Stage 2 Routine preview.
 */
export function parseNaturalLanguageRoutine(
  db: DatabaseSync,
  params: {
    text: string;
    principalId: string;
    scopeId: string;
    timezone?: string;
    now: number;
  },
): RoutinePreview {
  const raw = params.text.trim();
  const timezone = params.timezone ?? "Asia/Hong_Kong";

  // Extract time HH:MM
  const timeMatch = /(\d{1,2})\s*[:：点时]\s*(\d{1,2})?/.exec(raw);
  let hour = timeMatch ? Number(timeMatch[1]) : 9;
  let minute = timeMatch && timeMatch[2] ? Number(timeMatch[2]) : 0;
  if (/(下午|晚上|傍晚|pm)/i.test(raw) && hour < 12) {
    hour += 12;
  }
  hour = Math.max(0, Math.min(23, hour));
  minute = Math.max(0, Math.min(59, minute));

  // Detect skip condition
  let skipCondition: RoutineSkipCondition | null = null;
  if (/(周末跳过|如果周末跳过|跳过周末|skip\s+(?:on\s+)?weekends?)/i.test(raw)) {
    skipCondition = { kind: "weekend", label: "周末跳过" };
  } else if (/(工作日跳过|跳过工作日|skip\s+(?:on\s+)?weekdays?)/i.test(raw)) {
    skipCondition = { kind: "weekday", label: "工作日跳过" };
  }

  let scheduleSpec: RoutineScheduleSpec;
  let scheduleLabel: string;

  // Weekly detection
  const zhWeekly = /每(?:周|星期)([一二三四五六日天])/.exec(raw);
  const enWeekly = /every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)/i.exec(raw);
  const explicitDate = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(raw);
  const relativeMin = /(?:in\s+(\d+)\s*(?:min|minute|minutes|m)\b|(\d+)\s*分钟后)/i.exec(raw);

  if (zhWeekly || enWeekly) {
    const dowKey = (zhWeekly?.[1] ?? enWeekly?.[1] ?? "五").toLowerCase();
    const dayOfWeek = WEEKDAY_MAP[dowKey] ?? 5;
    scheduleSpec = { kind: "weekly", dayOfWeek, hour, minute };
    scheduleLabel = `每周 (dow=${dayOfWeek}) ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  } else if (/(每天|每日|daily|every\s+day)/i.test(raw)) {
    scheduleSpec = { kind: "daily", hour, minute };
    scheduleLabel = `每日 ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  } else if (explicitDate) {
    const onceUtc = zonedWallClockToUtcMs(
      Number(explicitDate[1]),
      Number(explicitDate[2]),
      Number(explicitDate[3]),
      hour,
      minute,
      timezone,
    );
    scheduleSpec = { kind: "once", onceAtUtcMs: Math.max(onceUtc, params.now + 60_000) };
    scheduleLabel = `一次性 ${explicitDate[0]} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  } else if (relativeMin) {
    const mins = Math.max(1, Number(relativeMin[1] ?? relativeMin[2] ?? "5"));
    scheduleSpec = { kind: "once", onceAtUtcMs: params.now + mins * 60_000 };
    scheduleLabel = `一次性 (${mins} 分钟后)`;
  } else {
    // Default to once in 10 minutes or next daily occurrence if "周报" mentioned
    if (/周报/.test(raw)) {
      scheduleSpec = { kind: "weekly", dayOfWeek: 5, hour: timeMatch ? hour : 17, minute };
      scheduleLabel = `每周五 ${String(scheduleSpec.hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    } else {
      scheduleSpec = { kind: "once", onceAtUtcMs: params.now + 10 * 60_000 };
      scheduleLabel = "一次性 (10 分钟后)";
    }
  }

  const nextRunUtcMs = computeNextRunUtcMs(scheduleSpec, timezone, params.now) ?? params.now + 60_000;
  const matchedRule = matchRememberedRule(db, {
    principalId: params.principalId,
    scopeId: params.scopeId,
    toolName: "routine_create",
    target: `routine:${scheduleSpec.kind}`,
    now: params.now,
  });

  const cleanName = raw.length > 44 ? raw.slice(0, 44) + "..." : raw || "未命名例程";
  return {
    name: cleanName,
    prompt: raw,
    timezone,
    scheduleKind: scheduleSpec.kind,
    scheduleSpec,
    skipCondition,
    nextRunUtcMs,
    nextRunLocalText: formatUtcInTimezone(nextRunUtcMs, timezone),
    scopeSummary: `${params.scopeId} · ${scheduleLabel}${skipCondition ? ` · ${skipCondition.label}` : ""} · 执行仍受实时权限与预算约束`,
    requiresConfirmation: !matchedRule,
    matchedRuleId: matchedRule?.rule_id ?? null,
  };
}

export function createRoutineWithGovernance(
  db: DatabaseSync,
  params: Parameters<typeof insertRoutine>[1],
): ReturnType<typeof insertRoutine> {
  return withImmediateTx(db, () => insertRoutine(db, params));
}

function insertRoutine(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    name: string;
    prompt: string;
    timezone: string;
    scheduleSpec: RoutineScheduleSpec;
    skipCondition?: RoutineSkipCondition | null;
    precheck?: RoutinePrecheckSpec | null;
    nextRunUtcMs?: number;
    confirmed?: boolean;
    rememberRule?: boolean;
    ruleTtlMs?: number;
    now: number;
  },
):
  | { ok: true; routine: RoutineRow; ruleUsedId: string | null; ruleCreatedId: string | null }
  | { ok: false; httpStatus: 409; code: string; reason: string } {
  const target = `routine:${params.scheduleSpec.kind}`;
  const matchedRule = matchRememberedRule(db, {
    principalId: params.principalId,
    scopeId: params.scopeId,
    toolName: "routine_create",
    target,
    now: params.now,
  });

  if ((!matchedRule || params.precheck) && !params.confirmed) {
    return {
      ok: false,
      httpStatus: 409,
      code: "tier1_confirmation_required",
      reason: "Creating and enabling a routine requires explicit Tier 1 confirmation (no active remembered rule)",
    };
  }

  let ruleCreatedId: string | null = null;
  if (params.confirmed && params.rememberRule) {
    const ruleRes = insertRememberedRule(db, {
      principalId: params.principalId,
      scopeId: params.scopeId,
      toolName: "routine_create",
      targetPattern: "routine:*",
      actionSummary: "自动放行例程创建与启用 (Tier 1)",
      expiresAt: params.now + (params.ruleTtlMs ?? 30 * 24 * 60 * 60 * 1000),
      now: params.now,
    });
    if (ruleRes.ok) {
      ruleCreatedId = ruleRes.rule.rule_id;
    }
  }

  const nextRunUtcMs =
    params.nextRunUtcMs ??
    computeNextRunUtcMs(params.scheduleSpec, params.timezone, params.now) ??
    params.now + 60_000;
  const routineId = mintId("rtn");

  db.prepare(
    `INSERT INTO routines(
       routine_id, principal_id, scope_id, name, prompt, timezone,
       schedule_kind, schedule_json, skip_condition_json, precheck_spec_json, enabled,
       next_run_utc_ms, last_run_utc_ms, last_status, last_result_summary,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, 'SCHEDULED', NULL, ?, ?)`,
  ).run(
    routineId,
    params.principalId,
    params.scopeId,
    params.name,
    params.prompt,
    params.timezone,
    params.scheduleSpec.kind,
    JSON.stringify(params.scheduleSpec),
    params.skipCondition ? JSON.stringify(params.skipCondition) : null,
    params.precheck ? canonicalJson(params.precheck) : null,
    nextRunUtcMs,
    params.now,
    params.now,
  );
  writeAuditEvent(db, {
    entityType: "routine",
    entityId: routineId,
    eventKey: `create:${routineId}`,
    eventType: "routine_created",
    occurredAt: params.now,
    details: {
      principalId: params.principalId,
      scopeId: params.scopeId,
      scheduleKind: params.scheduleSpec.kind,
      timezone: params.timezone,
      nextRunUtcMs,
      matchedRuleId: matchedRule?.rule_id ?? null,
      confirmed: Boolean(params.confirmed),
      ruleCreatedId,
    },
  });
  const row = db.prepare("SELECT * FROM routines WHERE routine_id = ?").get(routineId) as unknown as RoutineRow;

  return {
    ok: true,
    routine: row,
    ruleUsedId: matchedRule?.rule_id ?? null,
    ruleCreatedId,
  };
}

export function listRoutines(db: DatabaseSync, principalId?: string): Array<RoutineRow & { triggers: RoutineTriggerRow[] }> {
  const rows = (
    principalId
      ? db.prepare("SELECT * FROM routines WHERE principal_id = ? ORDER BY created_at DESC").all(principalId)
      : db.prepare("SELECT * FROM routines ORDER BY created_at DESC").all()
  ) as unknown as RoutineRow[];
  return rows.map((r) => {
    const triggers = db
      .prepare("SELECT * FROM routine_triggers WHERE routine_id = ? ORDER BY scheduled_instant_utc DESC LIMIT 10")
      .all(r.routine_id) as unknown as RoutineTriggerRow[];
    return { ...r, triggers };
  });
}

export function pauseRoutine(
  db: DatabaseSync,
  params: { routineId: string; principalId: string; now: number },
): { ok: true; routine: RoutineRow } | { ok: false; httpStatus: 403 | 404; code: string; reason: string } {
  return withImmediateTx(db, () => {
    const r = db.prepare("SELECT * FROM routines WHERE routine_id = ?").get(params.routineId) as
      | RoutineRow
      | undefined;
    if (!r) return { ok: false, httpStatus: 404, code: "routine_not_found", reason: "Routine not found" };
    if (r.principal_id !== params.principalId) {
      return { ok: false, httpStatus: 403, code: "forbidden", reason: "Not authorized for this routine" };
    }
    db.prepare("UPDATE routines SET enabled = 0, last_status = 'PAUSED', updated_at = ? WHERE routine_id = ?").run(
      params.now,
      params.routineId,
    );
    writeAuditEvent(db, {
      entityType: "routine",
      entityId: params.routineId,
      eventKey: `pause:${params.routineId}:${params.now}`,
      eventType: "routine_paused",
      occurredAt: params.now,
    });
    const updated = db.prepare("SELECT * FROM routines WHERE routine_id = ?").get(params.routineId) as unknown as RoutineRow;
    return { ok: true, routine: updated };
  });
}

export function resumeRoutine(
  db: DatabaseSync,
  params: { routineId: string; principalId: string; confirmed?: boolean; now: number },
): { ok: true; routine: RoutineRow } | { ok: false; httpStatus: 403 | 404 | 409; code: string; reason: string } {
  return withImmediateTx(db, () => {
    const r = db.prepare("SELECT * FROM routines WHERE routine_id = ?").get(params.routineId) as
      | RoutineRow
      | undefined;
    if (!r) return { ok: false, httpStatus: 404, code: "routine_not_found", reason: "Routine not found" };
    if (r.principal_id !== params.principalId) {
      return { ok: false, httpStatus: 403, code: "forbidden", reason: "Not authorized for this routine" };
    }
    const matchedRule = matchRememberedRule(db, {
      principalId: params.principalId,
      scopeId: r.scope_id,
      toolName: "routine_create",
      target: `routine:${r.schedule_kind}`,
      now: params.now,
    });
    if (!matchedRule && !params.confirmed) {
      return {
        ok: false,
        httpStatus: 409,
        code: "tier1_confirmation_required",
        reason: "Re-enabling routine requires explicit confirmation after rule revocation",
      };
    }
    const spec = JSON.parse(r.schedule_json) as RoutineScheduleSpec;
    const nextRun = computeNextRunUtcMs(spec, r.timezone, params.now);
    db.prepare(
      `UPDATE routines
          SET enabled = 1,
              next_run_utc_ms = ?,
              last_status = 'SCHEDULED',
              updated_at = ?
        WHERE routine_id = ?`,
    ).run(nextRun, params.now, params.routineId);
    writeAuditEvent(db, {
      entityType: "routine",
      entityId: params.routineId,
      eventKey: `resume:${params.routineId}:${params.now}`,
      eventType: "routine_resumed",
      occurredAt: params.now,
      details: { nextRunUtcMs: nextRun, matchedRuleId: matchedRule?.rule_id ?? null },
    });
    const updated = db.prepare("SELECT * FROM routines WHERE routine_id = ?").get(params.routineId) as unknown as RoutineRow;
    return { ok: true, routine: updated };
  });
}

export interface RoutineTriggerAdmissionResult {
  outcome: "ADMITTED" | "FAILED" | "PENDING_RECONCILE";
  conversationId?: string;
  piRequestId?: string;
  submissionId?: number | null;
  reason?: string;
}

/**
 * Host-owned 30-second routine poller independent of Hono.
 * Registers (routineId, scheduledInstantUtc) uniquely in governance SQLite, collapses missed cycles to
 * the single most recent period, evaluates simple skip conditions, and hands off to Runtime via stable correlationKey.
 */
export class RoutinePoller {
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  readonly #intervalMs: number;
  readonly #precheck: ((spec: RoutinePrecheckSpec, routine: RoutineRow, signal: AbortSignal) => Promise<string>) | undefined;
  readonly #admitTrigger: (params: {
    routine: RoutineRow;
    trigger: RoutineTriggerRow;
  }) => Promise<RoutineTriggerAdmissionResult>;
  #timer: NodeJS.Timeout | null = null;
  #running = false;
  #polling: ReturnType<RoutinePoller["pollOnce"]> | undefined;
  #stopping = false;

  constructor(params: {
    govDb: DatabaseSync;
    now?: () => number;
    intervalMs?: number;
    precheck?: (spec: RoutinePrecheckSpec, routine: RoutineRow, signal: AbortSignal) => Promise<string>;
    admitTrigger: (args: {
      routine: RoutineRow;
      trigger: RoutineTriggerRow;
    }) => Promise<RoutineTriggerAdmissionResult>;
  }) {
    this.#db = params.govDb;
    this.#now = params.now ?? (() => Date.now());
    this.#intervalMs = params.intervalMs ?? 30_000;
    this.#precheck = params.precheck;
    this.#admitTrigger = params.admitTrigger;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#stopping = false;
    this.#timer = setInterval(() => {
      void this.pollOnce().catch(() => {});
    }, this.#intervalMs);
    this.#timer.unref?.();
  }

  async stop(): Promise<void> {
    this.#running = false;
    this.#stopping = true;
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    await this.#polling?.catch(() => {});
  }

  /**
   * Reconciles any REGISTERED or PENDING_RECONCILE triggers against chat_commands on startup.
   */
  reconcileTriggersWithChatCommands(runtimeEpoch: string): number {
    const now = this.#now();
    const pending = this.#db
      .prepare("SELECT * FROM routine_triggers WHERE state IN ('REGISTERED','PENDING_RECONCILE')")
      .all() as unknown as RoutineTriggerRow[];
    let reconciled = 0;
    for (const trig of pending) {
      const cmd = this.#db
        .prepare(
          `SELECT conversation_id, pi_request_id, submission_id, status, reason
             FROM chat_commands
            WHERE runtime_epoch = ? AND chat_key = ?
            LIMIT 1`,
        )
        .get(runtimeEpoch, trig.correlation_key) as
        | {
            conversation_id: string;
            pi_request_id: string;
            submission_id: number | null;
            status: string;
            reason: string | null;
          }
        | undefined;
      if (!cmd) {
        if (trig.state === "REGISTERED") {
          withImmediateTx(this.#db, () => {
            this.#db
              .prepare(
                `UPDATE routine_triggers
                    SET state = 'PENDING_RECONCILE', reason = 'startup_admission_unknown', updated_at = ?
                  WHERE trigger_id = ? AND state = 'REGISTERED'`,
              )
              .run(now, trig.trigger_id);
            this.#db
              .prepare(
                `UPDATE routines SET last_status = 'PENDING_RECONCILE', last_result_summary = '受理待核对',
                    last_result_trigger_id = ?, updated_at = ?
                  WHERE routine_id = ? AND coalesce((
                    SELECT scheduled_instant_utc FROM routine_triggers WHERE trigger_id = routines.last_result_trigger_id
                  ), -1) <= ?`,
              )
              .run(trig.trigger_id, now, trig.routine_id, trig.scheduled_instant_utc);
          });
          reconciled++;
        }
        continue;
      }
      const nextState =
        cmd.status === "ADMITTED"
          ? "ADMITTED"
          : cmd.status === "FAILED"
            ? "FAILED"
            : "PENDING_RECONCILE";
      const reason = nextState === "FAILED" ? reduceControlledRoutineCode(cmd.reason ?? undefined, "admission_failed") : cmd.reason;
      withImmediateTx(this.#db, () => {
        this.#db
          .prepare(
            `UPDATE routine_triggers
                SET state = ?, conversation_id = ?, pi_request_id = ?, submission_id = ?, reason = ?, updated_at = ?
              WHERE trigger_id = ?`,
          )
          .run(nextState, cmd.conversation_id, cmd.pi_request_id, cmd.submission_id, reason, now, trig.trigger_id);
        this.#db
          .prepare(
            `UPDATE routines SET last_status = ?, last_result_summary = ?, last_result_trigger_id = ?, updated_at = ?
              WHERE routine_id = ? AND coalesce((
                SELECT scheduled_instant_utc FROM routine_triggers WHERE trigger_id = routines.last_result_trigger_id
              ), -1) <= ?`,
          )
          .run(
            nextState,
            nextState === "ADMITTED" ? `已受理 (conv ${cmd.conversation_id})` : (reason ?? "受理待核对"),
            trig.trigger_id,
            now,
            trig.routine_id,
            trig.scheduled_instant_utc,
          );
        if (nextState === "FAILED") updateFailureStreak(this.#db, trig.routine_id, trig.trigger_id, "FAILED", reason!, now);
      });
      reconciled++;
    }
    return reconciled;
  }

  async pollOnce(): Promise<{
    dueCount: number;
    admittedCount: number;
    skippedCount: number;
    duplicateIgnoredCount: number;
    pendingReconcileCount: number;
  }> {
    if (this.#stopping || this.#polling) {
      return { dueCount: 0, admittedCount: 0, skippedCount: 0, duplicateIgnoredCount: 0, pendingReconcileCount: 0 };
    }
    const polling = (async () => {
      const now = this.#now();
      const dueRoutines = this.#db
        .prepare(
          `SELECT * FROM routines
            WHERE enabled = 1 AND next_run_utc_ms IS NOT NULL AND next_run_utc_ms <= ?
            ORDER BY next_run_utc_ms ASC`,
        )
        .all(now) as unknown as RoutineRow[];

      let admittedCount = 0;
      let skippedCount = 0;
      let duplicateIgnoredCount = 0;
      let pendingReconcileCount = 0;

      for (const routine of dueRoutines) {
        if (this.#stopping) break;
        const spec = JSON.parse(routine.schedule_json) as RoutineScheduleSpec;
        const skipCond = routine.skip_condition_json
          ? (JSON.parse(routine.skip_condition_json) as RoutineSkipCondition)
          : null;
        const { latestDueUtcMs, nextFutureUtcMs } = collapseMissedInstantsToLatest(
          spec,
          routine.timezone,
          routine.next_run_utc_ms!,
          now,
        );
        const correlationKey = `rt:${routine.routine_id}:${latestDueUtcMs}`;
        let skipEval = evaluateSkipCondition(skipCond, latestDueUtcMs, routine.timezone);
        let precheckDigest: string | null = null;
        let precheckFailure: string | null = null;
        if (!skipEval.shouldSkip && routine.precheck_spec_json) {
          try {
            const precheck = parseRoutinePrecheck(JSON.parse(routine.precheck_spec_json));
            if (!precheck || !this.#precheck) throw new Error("precheck_unavailable");
            const signal = AbortSignal.timeout(10_000);
            precheckDigest = await new Promise<string>((resolve, reject) => {
              const abort = () => reject(new Error("precheck_timeout"));
              signal.addEventListener("abort", abort, { once: true });
              void Promise.resolve().then(() => this.#precheck!(precheck, routine, signal))
                .then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
            });
            const imapCursor = /^imap:([a-f0-9]{64}):(\d{1,10})$/.exec(precheckDigest);
            if (precheck.kind === "imap_unread_delta" ? !imapCursor : !/^[a-f0-9]{64}$/.test(precheckDigest)) {
              throw new Error("precheck_invalid_digest");
            }
            const previous = this.#db.prepare(`SELECT precheck_digest FROM routine_triggers
              WHERE routine_id = ? AND state = 'SUCCEEDED' ORDER BY scheduled_instant_utc DESC LIMIT 1`).get(routine.routine_id);
            const previousCursor = typeof previous?.precheck_digest === "string" ?
              /^imap:([a-f0-9]{64}):(\d{1,10})$/.exec(previous.precheck_digest) : null;
            const radar = "sourceId" in precheck ? createCognitiveStore(this.#db).getRadarSource({
              principalId: routine.principal_id, scopeId: routine.scope_id,
            }, precheck.sourceId) : undefined;
            if ("sourceId" in precheck && !radar?.enabled) throw new Error("precheck_denied");
            if (radar?.last_content_hash === precheckDigest || previous?.precheck_digest === precheckDigest || (imapCursor &&
                (Number(imapCursor[2]) === 0 || previousCursor && previousCursor[1] === imapCursor[1] &&
                  Number(previousCursor[2]) >= Number(imapCursor[2])))) {
              skipEval = { shouldSkip: true, reason: "precheck_no_change" };
            }
          } catch (error) {
            precheckDigest = null;
            precheckFailure = error instanceof Error && ["precheck_timeout", "precheck_denied", "precheck_unavailable"]
              .includes(error.message) ? error.message : "precheck_failed";
          }
        }
        if (this.#stopping) break;

        // Atomic unique trigger registration by (routine_id, scheduled_instant_utc)
        const reg = withImmediateTx(this.#db, () => {
          const current = this.#db.prepare("SELECT enabled, next_run_utc_ms, precheck_spec_json FROM routines WHERE routine_id = ?")
            .get(routine.routine_id);
          if (current?.enabled !== 1 || current.next_run_utc_ms !== routine.next_run_utc_ms ||
              current.precheck_spec_json !== routine.precheck_spec_json) return { inserted: false as const };
          const existing = this.#db
            .prepare("SELECT * FROM routine_triggers WHERE routine_id = ? AND scheduled_instant_utc = ?")
            .get(routine.routine_id, latestDueUtcMs) as RoutineTriggerRow | undefined;
          if (existing) {
            // Advance routine cursor so we don't re-scan this instant
            this.#db
              .prepare("UPDATE routines SET next_run_utc_ms = ?, updated_at = ? WHERE routine_id = ?")
              .run(nextFutureUtcMs, now, routine.routine_id);
            return { inserted: false as const, trigger: existing };
          }
          const triggerId = mintId("rtrg");
          const initialState = precheckFailure ? "FAILED" : skipEval.shouldSkip ? "SKIPPED" : "REGISTERED";
          const reason = precheckFailure ?? skipEval.reason ?? null;
          const summary = precheckFailure ? `预检失败 (${precheckFailure})` : skipEval.shouldSkip ? (reason ?? "已按条件跳过") : "正在受理";
          const nextRunNumber =
            ((
              this.#db
                .prepare("SELECT COALESCE(MAX(run_number), 0) AS max_n FROM routine_triggers WHERE routine_id = ?")
                .get(routine.routine_id) as { max_n: number } | undefined
            )?.max_n ?? 0) + 1;
          this.#db
            .prepare(
              `INSERT INTO routine_triggers(
                 trigger_id, routine_id, scheduled_instant_utc, correlation_key,
                 conversation_id, pi_request_id, submission_id, state, reason,
                 run_number, actual_fired_at, result_summary, completed_at,
                 precheck_digest, created_at, updated_at
               ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              triggerId,
              routine.routine_id,
              latestDueUtcMs,
              correlationKey,
              initialState,
              reason,
              nextRunNumber,
              now,
              precheckFailure ? summary : null,
              precheckFailure ? now : null,
              precheckDigest,
              now,
              now,
            );

          this.#db
            .prepare(
              `UPDATE routines
                  SET next_run_utc_ms = ?,
                      last_run_utc_ms = ?,
                      last_status = ?,
                      last_result_summary = ?,
                      last_result_trigger_id = ?,
                      enabled = CASE WHEN schedule_kind = 'once' THEN 0 ELSE enabled END,
                      updated_at = ?
                WHERE routine_id = ?`,
            )
            .run(
              nextFutureUtcMs,
              latestDueUtcMs,
              initialState,
              summary,
              triggerId,
              now,
              routine.routine_id,
            );

          writeAuditEvent(this.#db, {
            entityType: "routine_trigger",
            entityId: triggerId,
            eventKey: `register:${routine.routine_id}:${latestDueUtcMs}`,
            eventType: precheckFailure ? "routine_precheck_failed" : skipEval.shouldSkip ? "routine_trigger_skipped" : "routine_trigger_registered",
            occurredAt: now,
            details: {
              routineId: routine.routine_id,
              scheduledInstantUtc: latestDueUtcMs,
              correlationKey,
              nextFutureUtcMs,
              reason,
            },
          });
          if (precheckFailure) updateFailureStreak(this.#db, routine.routine_id, triggerId, "FAILED", precheckFailure, now);

          const trigger = this.#db
            .prepare("SELECT * FROM routine_triggers WHERE trigger_id = ?")
            .get(triggerId) as unknown as RoutineTriggerRow;
          return { inserted: true as const, trigger };
        });

        if (!reg.inserted) {
          duplicateIgnoredCount++;
          continue;
        }
        if (skipEval.shouldSkip) {
          skippedCount++;
          continue;
        }
        if (precheckFailure) continue;

        // Hand off registered trigger to Runtime outside DB lock
        let admission: RoutineTriggerAdmissionResult;
        try {
          admission = await this.#admitTrigger({ routine, trigger: reg.trigger });
        } catch (err) {
          admission = {
            outcome: "PENDING_RECONCILE",
            reason: err instanceof Error ? err.message : String(err),
          };
        }

        const doneAt = this.#now();
        const safeAdmissionReason =
          admission.reason && /^[A-Za-z0-9_.:-]{1,64}$/.test(admission.reason.trim())
            ? admission.reason.trim()
            : admission.outcome === "PENDING_RECONCILE"
              ? "admission_pending_reconcile"
              : admission.outcome === "FAILED"
                ? "admission_failed"
                : null;
        withImmediateTx(this.#db, () => {
          this.#db
            .prepare(
              `UPDATE routine_triggers
                  SET state = ?,
                      conversation_id = COALESCE(?, conversation_id),
                      pi_request_id = COALESCE(?, pi_request_id),
                      submission_id = COALESCE(?, submission_id),
                      reason = ?,
                      updated_at = ?
                WHERE trigger_id = ?`,
            )
            .run(
              admission.outcome,
              admission.conversationId ?? null,
              admission.piRequestId ?? null,
              admission.submissionId ?? null,
              safeAdmissionReason,
              doneAt,
              reg.trigger.trigger_id,
            );
          this.#db
            .prepare(
              `UPDATE routines
                  SET last_status = ?,
                      last_result_summary = ?,
                      last_result_trigger_id = ?,
                      updated_at = ?
                WHERE routine_id = ?`,
            )
            .run(
              admission.outcome,
              admission.outcome === "ADMITTED"
                ? `已受理 · 会话 #${admission.conversationId ?? "?"}`
                : admission.outcome === "PENDING_RECONCILE"
                  ? `受理待核对 (${safeAdmissionReason ?? "unknown"})`
                  : `执行受阻 (${safeAdmissionReason ?? "failed"})`,
              reg.trigger.trigger_id,
              doneAt,
              routine.routine_id,
            );
          if (admission.outcome === "FAILED") {
            updateFailureStreak(this.#db, routine.routine_id, reg.trigger.trigger_id, "FAILED", safeAdmissionReason!, doneAt);
          }
        });

        if (admission.outcome === "ADMITTED") admittedCount++;
        else if (admission.outcome === "PENDING_RECONCILE") pendingReconcileCount++;
      }

      return {
        dueCount: dueRoutines.length,
        admittedCount,
        skippedCount,
        duplicateIgnoredCount,
        pendingReconcileCount,
      };
    })();
    this.#polling = polling;
    try { return await polling; } finally { this.#polling = undefined; }
  }
}

function reduceControlledRoutineCode(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(trimmed) ? trimmed : fallback;
}

function updateFailureStreak(db: DatabaseSync, routineId: string, triggerId: string,
  status: "SUCCEEDED" | "FAILED", reason: string, now: number): void {
  if (status === "SUCCEEDED") {
    db.prepare("UPDATE routines SET consecutive_failures = 0, failure_notified = 0 WHERE routine_id = ?").run(routineId);
    return;
  }
  const routine = db.prepare("SELECT failure_notified, principal_id, scope_id FROM routines WHERE routine_id = ?").get(routineId);
  if (!routine) return;
  db.prepare("UPDATE routines SET consecutive_failures = consecutive_failures + 1, failure_notified = 1 WHERE routine_id = ?")
    .run(routineId);
  if (routine.failure_notified === 0) writeAuditEvent(db, {
    entityType: "routine", entityId: routineId, eventKey: `failure-notice:${triggerId}`,
    eventType: "routine_failure_notified", occurredAt: now,
    details: { triggerId, code: reason, principalId: routine.principal_id, scopeId: routine.scope_id },
  });
}

/**
 * S2-P1-3 / S2-P0-4: Records task completion outcome back onto routine_triggers and routines.
 * On FAILED outcomes, persists ONLY a reduced controlled error code (NEVER arbitrary remote error text!).
 * On SUCCEEDED outcomes, View ② (/api/routines) enforces live scope + source revocation redaction on read.
 */
export function recordRoutineTriggerCompletion(
  db: DatabaseSync,
  params: {
    triggerId: string;
    routineId: string;
    conversationId: string;
    status: "SUCCEEDED" | "FAILED";
    summary: string;
    now: number;
  },
): void {
  const safeReason =
    params.status === "FAILED"
      ? reduceControlledRoutineCode(params.summary, "routine_run_error")
      : params.summary.replace(/\s+/g, " ").trim().slice(0, 240);
  withImmediateTx(db, () => {
    const triggerSummary =
      params.status === "SUCCEEDED"
        ? `已完成 · 会话 #${params.conversationId}：${safeReason || "ok"}`
        : params.conversationId ? `执行失败 · 会话 #${params.conversationId} (${safeReason})` : `预检失败 (${safeReason})`;

    const completed = db.prepare(
      `UPDATE routine_triggers
          SET state = ?,
              reason = ?,
              result_summary = ?,
              completed_at = ?,
              updated_at = ?
        WHERE routine_id = ? AND trigger_id = ? AND state IN ('ADMITTED','REGISTERED')`,
    ).run(params.status, safeReason, triggerSummary, params.now, params.now, params.routineId, params.triggerId);
    if (Number(completed.changes) !== 1) return;

    // Keep routines.last_result_trigger_id strictly bound to the exact producer of last_result_summary (Stage 2 P0-5),
    // while each routine_triggers row independently retains its own result_summary and completed_at (§3.3.4).
    db.prepare(
      `UPDATE routines
          SET last_status = ?,
              last_result_summary = ?,
              last_result_trigger_id = ?,
              updated_at = ?
        WHERE routine_id = ?`,
    ).run(params.status, triggerSummary, params.triggerId, params.now, params.routineId);

    const routineRow = db
      .prepare("SELECT principal_id, scope_id FROM routines WHERE routine_id = ?")
      .get(params.routineId) as { principal_id: string; scope_id: string } | undefined;
    updateFailureStreak(db, params.routineId, params.triggerId, params.status, safeReason, params.now);

    writeAuditEvent(db, {
      entityType: "routine_trigger",
      entityId: params.triggerId,
      eventKey: `complete:${params.triggerId}:${params.status}`,
      eventType: "routine_trigger_completed",
      occurredAt: params.now,
      details: {
        routineId: params.routineId,
        triggerId: params.triggerId,
        conversationId: params.conversationId,
        principalId: routineRow?.principal_id ?? null,
        scopeId: routineRow?.scope_id ?? null,
        status: params.status,
        ...(params.status === "FAILED" ? { errorCode: safeReason } : { summaryLength: safeReason.length }),
      },
    });
  });
}

// --- §3.3 Persistent Routine Drafts (Chat + Workspace + To-Do unified validation) ---

function computeRoutineDraftPreviewHash(input: {
  scopeId: string;
  name: string;
  prompt: string;
  timezone: string;
  scheduleSpec: RoutineScheduleSpec;
  skipCondition: RoutineSkipCondition | null;
  nextRunUtcMs: number;
}): string {
  return sha256Hex(
    canonicalJson({
      scopeId: input.scopeId,
      name: input.name,
      prompt: input.prompt,
      timezone: input.timezone,
      scheduleSpec: input.scheduleSpec,
      skipCondition: input.skipCondition,
      nextRunUtcMs: input.nextRunUtcMs,
    }),
  );
}

function detectDraftMissingAndDefaults(rawText: string, explicitTimezone?: string): {
  missingFields: string[];
  parserDefaults: string[];
} {
  const missingFields: string[] = [];
  const parserDefaults: string[] = [];
  const hasTime = /(\d{1,2})\s*[:：点时]\s*(\d{1,2})?/.test(rawText) || /(?:in\s+\d+\s*(?:min|minute|minutes|m)\b|\d+\s*分钟后)/i.test(rawText);
  const hasSchedule =
    /每(?:周|星期)[一二三四五六日天]/.test(rawText) ||
    /every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)/i.test(rawText) ||
    /(每天|每日|daily|every\s+day)/i.test(rawText) ||
    /\d{4}-\d{1,2}-\d{1,2}/.test(rawText) ||
    /(?:in\s+\d+\s*(?:min|minute|minutes|m)\b|\d+\s*分钟后)/i.test(rawText);

  if (!hasTime) parserDefaults.push("time:default_09_00");
  if (!hasSchedule) {
    if (/周报/.test(rawText)) {
      parserDefaults.push("schedule:default_weekly_fri_17_00");
    } else {
      missingFields.push("schedule");
      parserDefaults.push("schedule:default_once_in_10m");
    }
  }
  if (!explicitTimezone) parserDefaults.push("timezone:Asia/Hong_Kong");
  if (rawText.trim().length < 4) missingFields.push("action");
  return { missingFields, parserDefaults };
}

function toRoutineDraftView(db: DatabaseSync, row: RoutineDraftRow, now: number): RoutineDraftView {
  const scheduleSpec = JSON.parse(row.schedule_json) as RoutineScheduleSpec;
  const skipCondition = row.skip_condition_json ? (JSON.parse(row.skip_condition_json) as RoutineSkipCondition) : null;
  let missingFields: string[] = [];
  let parserDefaults: string[] = [];
  try {
    missingFields = JSON.parse(row.missing_fields_json) as string[];
  } catch {
    missingFields = [];
  }
  try {
    parserDefaults = JSON.parse(row.parser_defaults_json) as string[];
  } catch {
    parserDefaults = [];
  }
  const matchedRule = matchRememberedRule(db, {
    principalId: row.principal_id,
    scopeId: row.scope_id,
    toolName: "routine_create",
    target: `routine:${row.schedule_kind}`,
    now,
  });
  return {
    draftId: row.draft_id,
    runtimeEpoch: row.runtime_epoch,
    conversationId: row.conversation_id,
    principalId: row.principal_id,
    scopeId: row.scope_id,
    version: row.version,
    state: row.state,
    name: row.name,
    prompt: row.prompt,
    timezone: row.timezone,
    scheduleKind: row.schedule_kind,
    scheduleSpec,
    skipCondition,
    nextRunUtcMs: row.next_run_utc_ms,
    nextRunLocalText: formatUtcInTimezone(row.next_run_utc_ms, row.timezone),
    missingFields,
    parserDefaults,
    sourceKind: row.source_kind,
    sourceTodoId: row.source_todo_id,
    previewHash: row.preview_hash,
    confirmedRoutineId: row.confirmed_routine_id,
    requiresConfirmation: !matchedRule,
    matchedRuleId: matchedRule?.rule_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createOrUpdateRoutineDraft(
  db: DatabaseSync,
  params: {
    draftId?: string;
    expectedVersion?: number;
    runtimeEpoch: string;
    conversationId: string;
    principalId: string;
    scopeId: string;
    text?: string;
    name?: string;
    prompt?: string;
    timezone?: string;
    scheduleSpec?: RoutineScheduleSpec;
    skipCondition?: RoutineSkipCondition | null;
    nextRunUtcMs?: number;
    sourceKind?: "chat" | "workspace" | "todo";
    sourceTodoId?: string | null;
    now: number;
  },
): { ok: true; draft: RoutineDraftView } | { ok: false; httpStatus: 400 | 403 | 404 | 409; code: string; message: string } {
  const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(params.scopeId) as ScopeRow | undefined;
  if (!scope || scope.cancelled !== 0 || !isPrincipalAuthorizedForScope(scope, params.principalId)) {
    return { ok: false, httpStatus: 403, code: "forbidden", message: "Not authorized for scope" };
  }

  return withImmediateTx(db, () => {
    const existing = params.draftId
      ? (db.prepare("SELECT * FROM routine_drafts WHERE draft_id = ?").get(params.draftId) as
          | RoutineDraftRow
          | undefined)
      : undefined;

    if (params.draftId && !existing) {
      return { ok: false, httpStatus: 404, code: "draft_not_found", message: "Routine draft not found" };
    }
    if (existing) {
      if (existing.principal_id !== params.principalId || existing.scope_id !== params.scopeId ||
          existing.runtime_epoch !== params.runtimeEpoch || existing.conversation_id !== params.conversationId) {
        return { ok: false, httpStatus: 403, code: "forbidden", message: "Not authorized for this draft" };
      }
      if (existing.state !== "DRAFT") {
        return { ok: false, httpStatus: 409, code: `draft_${existing.state.toLowerCase()}`, message: `Draft is already ${existing.state}` };
      }
      if (params.expectedVersion !== undefined && params.expectedVersion !== existing.version) {
        return {
          ok: false,
          httpStatus: 409,
          code: "draft_version_conflict",
          message: `Expected version ${params.expectedVersion}, actual ${existing.version}`,
        };
      }
    }

    if (params.conversationId !== "workspace" &&
        (!hasInteractiveAccess(db, params) || !verifyProposalSourcesReadAuthorized(db, params).ok)) {
      return { ok: false, httpStatus: 403, code: "forbidden", message: "Draft conversation or sources are unavailable" };
    }
    if (params.sourceTodoId && !db.prepare(
      "SELECT 1 FROM personal_todos WHERE todo_id = ? AND principal_id = ? AND scope_id = ?",
    ).get(params.sourceTodoId, params.principalId, params.scopeId)) {
      return { ok: false, httpStatus: 403, code: "forbidden", message: "Source to-do is unavailable" };
    }

    let parsed: RoutinePreview | null = null;
    if (params.text?.trim()) {
      try {
        parsed = parseNaturalLanguageRoutine(db, { ...params, text: params.text, timezone: params.timezone ?? existing?.timezone });
      } catch {
        return { ok: false, httpStatus: 400, code: "invalid_schedule", message: "Provide a valid schedule and time zone" };
      }
    }

    const baseScheduleSpec =
      params.scheduleSpec ??
      parsed?.scheduleSpec ??
      (existing ? (JSON.parse(existing.schedule_json) as RoutineScheduleSpec) : null);

    if (!baseScheduleSpec) {
      return { ok: false, httpStatus: 400, code: "missing_schedule", message: "Provide natural language text or scheduleSpec" };
    }
    const inRange = (value: number | undefined, max: number) =>
      value !== undefined && Number.isInteger(value) && value >= 0 && value <= max;
    const validSchedule = baseScheduleSpec.kind === "once"
      ? Number.isSafeInteger(baseScheduleSpec.onceAtUtcMs)
      : (baseScheduleSpec.kind === "daily" || (baseScheduleSpec.kind === "weekly" && inRange(baseScheduleSpec.dayOfWeek, 6))) &&
        inRange(baseScheduleSpec.hour, 23) && inRange(baseScheduleSpec.minute, 59);
    if (!validSchedule) return { ok: false, httpStatus: 400, code: "invalid_schedule", message: "Schedule includes invalid fields" };

    const name = (params.name ?? parsed?.name ?? existing?.name ?? "未命名例程").trim();
    const prompt = (params.prompt ?? parsed?.prompt ?? existing?.prompt ?? name).trim();
    const timezone = (params.timezone ?? parsed?.timezone ?? existing?.timezone ?? "Asia/Hong_Kong").trim();
    const skipCondition =
      params.skipCondition !== undefined
        ? params.skipCondition
        : parsed
          ? parsed.skipCondition
          : existing?.skip_condition_json
            ? (JSON.parse(existing.skip_condition_json) as RoutineSkipCondition)
            : null;
    let nextRunUtcMs: number | null;
    try {
      nextRunUtcMs = computeNextRunUtcMs(baseScheduleSpec, timezone, params.now);
    } catch {
      return { ok: false, httpStatus: 400, code: "invalid_schedule", message: "Provide a valid schedule and time zone" };
    }
    if (nextRunUtcMs === null || !Number.isSafeInteger(nextRunUtcMs) || nextRunUtcMs <= params.now) {
      return { ok: false, httpStatus: 400, code: "invalid_schedule", message: "Schedule must have a future occurrence" };
    }

    const { missingFields, parserDefaults } = params.text
      ? detectDraftMissingAndDefaults(params.text, params.timezone)
      : {
          missingFields: !params.scheduleSpec && existing ? JSON.parse(existing.missing_fields_json) as string[] : [],
          parserDefaults: !params.scheduleSpec && existing ? JSON.parse(existing.parser_defaults_json) as string[] : [],
        };

    const previewHash = computeRoutineDraftPreviewHash({
      scopeId: params.scopeId,
      name,
      prompt,
      timezone,
      scheduleSpec: baseScheduleSpec,
      skipCondition,
      nextRunUtcMs,
    });

    if (existing) {
      const nextVersion = existing.version + 1;
      db.prepare(
        `UPDATE routine_drafts
            SET version = ?, name = ?, prompt = ?, timezone = ?, schedule_kind = ?,
                schedule_json = ?, skip_condition_json = ?, next_run_utc_ms = ?,
                missing_fields_json = ?, parser_defaults_json = ?, preview_hash = ?, updated_at = ?
          WHERE draft_id = ? AND version = ?`,
      ).run(
        nextVersion,
        name,
        prompt,
        timezone,
        baseScheduleSpec.kind,
        JSON.stringify(baseScheduleSpec),
        skipCondition ? JSON.stringify(skipCondition) : null,
        nextRunUtcMs,
        JSON.stringify(missingFields),
        JSON.stringify(parserDefaults),
        previewHash,
        params.now,
        existing.draft_id,
        existing.version,
      );
      const updated = db.prepare("SELECT * FROM routine_drafts WHERE draft_id = ?").get(existing.draft_id) as unknown as RoutineDraftRow;
      return { ok: true, draft: toRoutineDraftView(db, updated, params.now) };
    }

    const draftId = mintId("rdrv");
    db.prepare(
      `INSERT INTO routine_drafts(
         draft_id, runtime_epoch, conversation_id, principal_id, scope_id,
         version, state, name, prompt, timezone, schedule_kind, schedule_json,
         skip_condition_json, next_run_utc_ms, missing_fields_json, parser_defaults_json,
         source_kind, source_todo_id, preview_hash, confirmed_routine_id, confirm_idempotency_key,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    ).run(
      draftId,
      params.runtimeEpoch,
      params.conversationId,
      params.principalId,
      params.scopeId,
      name,
      prompt,
      timezone,
      baseScheduleSpec.kind,
      JSON.stringify(baseScheduleSpec),
      skipCondition ? JSON.stringify(skipCondition) : null,
      nextRunUtcMs,
      JSON.stringify(missingFields),
      JSON.stringify(parserDefaults),
      params.sourceKind ?? "chat",
      params.sourceTodoId ?? null,
      previewHash,
      params.now,
      params.now,
    );
    const created = db.prepare("SELECT * FROM routine_drafts WHERE draft_id = ?").get(draftId) as unknown as RoutineDraftRow;
    return { ok: true, draft: toRoutineDraftView(db, created, params.now) };
  });
}

export function listRoutineDraftsForConversation(
  db: DatabaseSync,
  params: { runtimeEpoch: string; conversationId: string; principalId: string; now: number },
): RoutineDraftView[] {
  const rows = db
    .prepare(
      `SELECT * FROM routine_drafts
        WHERE runtime_epoch = ? AND conversation_id = ? AND principal_id = ?
        ORDER BY updated_at DESC`,
    )
    .all(params.runtimeEpoch, params.conversationId, params.principalId) as unknown as RoutineDraftRow[];
  return rows.filter((r) => {
    const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(r.scope_id) as ScopeRow | undefined;
    const lineage = { ...params, scopeId: r.scope_id };
    return scope?.cancelled === 0 && isPrincipalAuthorizedForScope(scope, params.principalId) &&
      (r.conversation_id === "workspace" ||
        (hasInteractiveAccess(db, lineage) && verifyProposalSourcesReadAuthorized(db, lineage).ok));
  }).map((r) => toRoutineDraftView(db, r, params.now));
}

// A cancelled proposal has no schedule. Never change the source to-do,
// an enabled routine or a proposal from a different workspace.
export function cancelTodoDraft(db: DatabaseSync, params: {
  draftId: string; expectedVersion: number; expectedPreviewHash: string;
  runtimeEpoch: string; principalId: string; now: number;
}) {
  return withImmediateTx(db, () => {
    const row = db.prepare(`SELECT d.scope_id FROM routine_drafts d
      JOIN runtime_epochs e ON e.runtime_epoch=d.runtime_epoch AND e.status='ACTIVE'
      JOIN personal_todos t ON t.todo_id=d.source_todo_id AND t.principal_id=d.principal_id AND t.scope_id=d.scope_id
      WHERE d.draft_id=? AND d.runtime_epoch=? AND d.principal_id=? AND d.conversation_id='workspace'
      AND d.source_kind='todo' AND d.state='DRAFT' AND d.confirmed_routine_id IS NULL
      AND d.version=? AND d.preview_hash=?`).get(params.draftId, params.runtimeEpoch, params.principalId,
        params.expectedVersion, params.expectedPreviewHash);
    if (!row) return false;
    const scope = db.prepare("SELECT * FROM scopes WHERE scope_id=?").get(row.scope_id!) as ScopeRow | undefined;
    if (!scope || scope.cancelled !== 0 || !isPrincipalAuthorizedForScope(scope, params.principalId)) return false;
    const changed = db.prepare(`UPDATE routine_drafts SET state='CANCELLED', version=version+1, updated_at=?
      WHERE draft_id=? AND state='DRAFT' AND version=?`).run(params.now, params.draftId, params.expectedVersion);
    if (changed.changes !== 1) return false;
    writeAuditEvent(db, {
      entityType:"routine_draft", entityId:params.draftId, eventKey:"rdrv:cancel:"+params.draftId,
      eventType:"routine_draft_cancelled", occurredAt:params.now,
      details:{runtimeEpoch:params.runtimeEpoch, principalId:params.principalId, scopeId:scope.scope_id,
        version:params.expectedVersion+1},
    });
    return true;
  });
}

export function confirmRoutineDraft(
  db: DatabaseSync,
  params: {
    draftId: string;
    expectedVersion: number;
    expectedPreviewHash?: string;
    principalId: string;
    confirmIdempotencyKey?: string;
    rememberRule?: boolean;
    now: number;
  },
):
  | { ok: true; idempotentReplay: boolean; routine: RoutineRow; draft: RoutineDraftView }
  | { ok: false; httpStatus: 403 | 404 | 409; code: string; message: string; refreshedDraft?: RoutineDraftView } {
  return withImmediateTx(db, () => confirmRoutineDraftInTransaction(db, params));
}

function confirmRoutineDraftInTransaction(
  db: DatabaseSync,
  params: Parameters<typeof confirmRoutineDraft>[1],
): ReturnType<typeof confirmRoutineDraft> {
  const row = db.prepare("SELECT * FROM routine_drafts WHERE draft_id = ?").get(params.draftId) as
    | RoutineDraftRow
    | undefined;
  if (!row) return { ok: false, httpStatus: 404, code: "draft_not_found", message: "Routine draft not found" };
  if (row.principal_id !== params.principalId) {
    return { ok: false, httpStatus: 403, code: "forbidden", message: "Not authorized for this draft" };
  }

  const epoch = db.prepare("SELECT status FROM runtime_epochs WHERE runtime_epoch = ?").get(row.runtime_epoch) as
    | { status: string }
    | undefined;
  if (!epoch || epoch.status !== "ACTIVE") {
    return { ok: false, httpStatus: 409, code: "runtime_epoch_retired", message: "Draft belongs to a retired epoch" };
  }

  const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(row.scope_id) as ScopeRow | undefined;
  if (!scope || scope.cancelled !== 0 || !isPrincipalAuthorizedForScope(scope, params.principalId)) {
    return { ok: false, httpStatus: 403, code: "scope_revoked", message: "Scope is no longer active" };
  }

  const lineage = {
    runtimeEpoch: row.runtime_epoch, conversationId: row.conversation_id, scopeId: row.scope_id, principalId: params.principalId,
  };
  if (row.conversation_id !== "workspace" &&
      (!hasInteractiveAccess(db, lineage) || !verifyProposalSourcesReadAuthorized(db, lineage).ok)) {
    return { ok: false, httpStatus: 403, code: "forbidden", message: "Draft conversation or sources are unavailable" };
  }

  // Idempotent replay when already confirmed (double-click, retry after restart, same idempotencyKey)
  if (row.state === "CONFIRMED" && row.confirmed_routine_id) {
    if (row.version !== params.expectedVersion ||
        (params.expectedPreviewHash !== undefined && params.expectedPreviewHash !== row.preview_hash)) {
      return { ok: false, httpStatus: 409, code: "draft_version_conflict", message: "Confirmation does not match the enacted draft" };
    }
    const existingRoutine = db
      .prepare("SELECT * FROM routines WHERE routine_id = ?")
      .get(row.confirmed_routine_id) as unknown as RoutineRow | undefined;
    if (existingRoutine) {
      return {
        ok: true,
        idempotentReplay: true,
        routine: existingRoutine,
        draft: toRoutineDraftView(db, row, params.now),
      };
    }
  }

  if (row.state !== "DRAFT") {
    return { ok: false, httpStatus: 409, code: `draft_${row.state.toLowerCase()}`, message: `Draft is ${row.state}` };
  }

  if (params.expectedVersion !== row.version) {
    return {
      ok: false,
      httpStatus: 409,
      code: "draft_version_conflict",
      message: "Draft was modified; review the latest version before confirming",
      refreshedDraft: toRoutineDraftView(db, row, params.now),
    };
  }

  const scheduleSpec = JSON.parse(row.schedule_json) as RoutineScheduleSpec;
  const skipCondition = row.skip_condition_json ? (JSON.parse(row.skip_condition_json) as RoutineSkipCondition) : null;
  const recomputedNext = computeNextRunUtcMs(scheduleSpec, row.timezone, params.now);
  if (recomputedNext === null) {
    return { ok: false, httpStatus: 409, code: "draft_schedule_elapsed", message: "计划时间已过，请修改草稿中的时间" };
  }
  const effectiveNext = row.next_run_utc_ms <= params.now ? recomputedNext : row.next_run_utc_ms;
  const currentHash = computeRoutineDraftPreviewHash({
    scopeId: row.scope_id,
    name: row.name,
    prompt: row.prompt,
    timezone: row.timezone,
    scheduleSpec,
    skipCondition,
    nextRunUtcMs: effectiveNext,
  });

  if (
    (params.expectedPreviewHash && params.expectedPreviewHash !== currentHash) ||
    effectiveNext !== row.next_run_utc_ms
  ) {
    // Refresh draft version & preview hash so user confirms the updated facts
    db.prepare(
      `UPDATE routine_drafts
          SET version = version + 1, next_run_utc_ms = ?, preview_hash = ?, updated_at = ?
        WHERE draft_id = ? AND state = 'DRAFT'`,
    ).run(effectiveNext, currentHash, params.now, row.draft_id);
    const refreshed = db.prepare("SELECT * FROM routine_drafts WHERE draft_id = ?").get(row.draft_id) as unknown as RoutineDraftRow;
    return {
      ok: false,
      httpStatus: 409,
      code: "draft_preview_stale",
      message: "Routine schedule or preview facts changed; please confirm the updated version",
      refreshedDraft: toRoutineDraftView(db, refreshed, params.now),
    };
  }

  // Create routine using shared governance logic, then CAS-bind draft to confirmed_routine_id
  const created = insertRoutine(db, {
    principalId: params.principalId,
    scopeId: row.scope_id,
    name: row.name,
    prompt: row.prompt,
    timezone: row.timezone,
    scheduleSpec,
    skipCondition,
    nextRunUtcMs: effectiveNext,
    confirmed: true,
    rememberRule: params.rememberRule,
    now: params.now,
  });
  if (!created.ok) {
    return { ok: false, httpStatus: created.httpStatus, code: created.code, message: created.reason };
  }

  const upd = db
    .prepare(
      `UPDATE routine_drafts
          SET state = 'CONFIRMED',
              confirmed_routine_id = ?,
              confirm_idempotency_key = ?,
              updated_at = ?
        WHERE draft_id = ? AND state = 'DRAFT' AND version = ?`,
    )
    .run(created.routine.routine_id, params.confirmIdempotencyKey ?? null, params.now, row.draft_id, row.version);

  if (Number(upd.changes) !== 1) throw new Error("Routine draft confirmation lost its transaction invariant");

  writeAuditEvent(db, {
    entityType: "routine_draft",
    entityId: row.draft_id,
    eventKey: `rdrv:confirm:${row.draft_id}`,
    eventType: "routine_draft_confirmed",
    occurredAt: params.now,
    details: {
      runtimeEpoch: row.runtime_epoch,
      conversationId: row.conversation_id,
      principalId: params.principalId,
      scopeId: row.scope_id,
      routineId: created.routine.routine_id,
      version: row.version,
    },
  });
  const confirmedDraft = db.prepare("SELECT * FROM routine_drafts WHERE draft_id = ?").get(row.draft_id) as unknown as RoutineDraftRow;

  return {
    ok: true,
    idempotentReplay: false,
    routine: created.routine,
    draft: toRoutineDraftView(db, confirmedDraft, params.now),
  };
}
