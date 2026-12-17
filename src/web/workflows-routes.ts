import {
  confirmRoutineDraft,
  createOrUpdateRoutineDraft,
  createRoutineWithGovernance,
  formatUtcInTimezone,
  listRoutineDraftsForConversation,
  listRoutines,
  parseNaturalLanguageRoutine,
  parseRoutinePrecheck,
  pauseRoutine,
  resumeRoutine,
  type RoutineScheduleSpec,
  type RoutineSkipCondition,
} from "../runtime/console-facade.ts";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "../governance/approvals.ts";
import { scanBufferInMemory } from "../governance/leak-scanner.ts";
import { DEFAULT_TIME_ZONE } from "../governance/budget.ts";
import { answerBusinessDecision, listBusinessDecisionsForPrincipal } from "../governance/decisions.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerWorkflows(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "projectionHub" | "countRevokedSourcesForConversation">) {
  const { config, nowFn, projectionHub, countRevokedSourcesForConversation } = services;

  // S2-P0-5: Enforce live scope + conversation lineage + source_read_grants authorization on View ② routines!
  app.get("/api/routines", (c) => {
    const session = c.get("authSession");
    const activeEpoch = config.host.runtimeEpoch;
    const rows = listRoutines(config.host.govDb, session.principalId);
    const scopeCache = new Map<string, ScopeRow | null>();
    const revokedCache = new Map<string, number>();

    const getScope = (scopeId: string): ScopeRow | null => {
      let cached = scopeCache.get(scopeId);
      if (cached === undefined) {
        cached =
          (config.host.govDb
            .prepare("SELECT * FROM scopes WHERE scope_id = ?")
            .get(scopeId) as ScopeRow | undefined) ?? null;
        scopeCache.set(scopeId, cached);
      }
      return cached;
    };

    const evaluateTriggerAuth = (t: {
      correlation_key: string;
      conversation_id: string | null;
    }): { redacted: boolean; revokedSourceCount: number } => {
      if (!t.conversation_id) {
        return { redacted: false, revokedSourceCount: 0 };
      }
      const cmdRow = config.host.govDb
        .prepare(
          `SELECT runtime_epoch
             FROM chat_commands
            WHERE chat_key = ? AND conversation_id = ?
            ORDER BY CASE WHEN runtime_epoch = ? THEN 0 ELSE 1 END, created_at DESC
            LIMIT 1`,
        )
        .get(t.correlation_key, t.conversation_id, activeEpoch) as { runtime_epoch: string } | undefined;

      const convScopeRow = cmdRow
        ? (config.host.govDb
            .prepare(
              `SELECT runtime_epoch, scope_id, principal_id
                 FROM conversation_scopes
                WHERE runtime_epoch = ? AND conversation_id = ?`,
            )
            .get(cmdRow.runtime_epoch, t.conversation_id) as
            | { runtime_epoch: string; scope_id: string; principal_id: string }
            | undefined)
        : (config.host.govDb
            .prepare(
              `SELECT runtime_epoch, scope_id, principal_id
                 FROM conversation_scopes
                WHERE conversation_id = ?
                ORDER BY CASE WHEN runtime_epoch = ? THEN 0 ELSE 1 END, created_at DESC
                LIMIT 1`,
            )
            .get(t.conversation_id, activeEpoch) as
            | { runtime_epoch: string; scope_id: string; principal_id: string }
            | undefined);

      if (!convScopeRow || convScopeRow.principal_id !== session.principalId) {
        return { redacted: true, revokedSourceCount: 1 };
      }
      const convScope = getScope(convScopeRow.scope_id);
      if (!convScope || !isPrincipalAuthorizedForScope(convScope, session.principalId)) {
        return { redacted: true, revokedSourceCount: 1 };
      }
      const cacheKey = `${convScopeRow.runtime_epoch}:${t.conversation_id}:${convScopeRow.scope_id}`;
      let revokedCount = revokedCache.get(cacheKey);
      if (revokedCount === undefined) {
        revokedCount = countRevokedSourcesForConversation({
          runtimeEpoch: convScopeRow.runtime_epoch,
          conversationId: t.conversation_id,
          principalId: session.principalId,
          scopeId: convScopeRow.scope_id,
        });
        revokedCache.set(cacheKey, revokedCount);
      }
      return { redacted: revokedCount > 0, revokedSourceCount: revokedCount };
    };

    const routines = rows.flatMap((r) => {
      const routineScope = getScope(r.scope_id);
      if (!routineScope || !isPrincipalAuthorizedForScope(routineScope, session.principalId)) {
        return [];
      }
      const triggers = r.triggers.map((t) => {
        const auth = evaluateTriggerAuth(t);
        return {
          triggerId: t.trigger_id,
          scheduledInstantUtc: t.scheduled_instant_utc,
          actualFiredAt: t.actual_fired_at ?? null,
          runNumber: t.run_number ?? 1,
          correlationKey: t.correlation_key,
          conversationId: t.conversation_id,
          state: t.state,
          reason: auth.redacted && t.reason ? "[redacted_after_source_revocation]" : t.reason,
          resultSummary:
            auth.redacted && t.result_summary
              ? "[redacted_after_source_revocation]"
              : (t.result_summary ?? null),
          completedAt: t.completed_at ?? null,
          redacted: auth.redacted,
          revokedSourceCount: auth.revokedSourceCount,
          updatedAt: t.updated_at,
        };
      });
      const latestConvTrigger = triggers.find((t) => Boolean(t.conversationId)) ?? null;
      // S2-P0-5: Bind summary authorization strictly to the EXACT trigger that produced routines.last_result_summary!
      // Fail closed (redact summary text) whenever provenance (last_result_trigger_id or trigger row) cannot be determined!
      let summaryRedacted = false;
      let summaryConversationId: string | null = null;
      if (r.last_result_summary) {
        if (!r.last_result_trigger_id) {
          summaryRedacted = true;
        } else {
          const producerRaw =
            r.triggers.find((t) => t.trigger_id === r.last_result_trigger_id) ??
            (config.host.govDb
              .prepare("SELECT * FROM routine_triggers WHERE trigger_id = ? AND routine_id = ?")
              .get(r.last_result_trigger_id, r.routine_id) as
              | {
                  trigger_id: string;
                  correlation_key: string;
                  conversation_id: string | null;
                  state: string;
                }
              | undefined);
          if (!producerRaw) {
            summaryRedacted = true;
          } else if (producerRaw.state === "SUCCEEDED" && !producerRaw.conversation_id) {
            summaryRedacted = true;
          } else {
            const producerAuth = evaluateTriggerAuth(producerRaw);
            summaryRedacted = producerAuth.redacted;
            if (!producerAuth.redacted && producerRaw.conversation_id) {
              summaryConversationId = producerRaw.conversation_id;
            }
          }
        }
      }
      return [
        {
          routineId: r.routine_id,
          scopeId: r.scope_id,
          name: r.name,
          prompt: r.prompt,
          timezone: r.timezone,
          scheduleKind: r.schedule_kind,
          scheduleSpec: JSON.parse(r.schedule_json),
          skipCondition: r.skip_condition_json ? JSON.parse(r.skip_condition_json) : null,
          precheckKind: r.precheck_spec_json ? parseRoutinePrecheck(JSON.parse(r.precheck_spec_json))?.kind ?? null : null,
          consecutiveFailures: r.consecutive_failures,
          latestError: r.consecutive_failures > 0 ? triggers.find((trigger) => trigger.state === "FAILED")?.reason ?? null : null,
          enabled: r.enabled === 1,
          nextRunUtcMs: r.next_run_utc_ms,
          nextRunLocalText: r.next_run_utc_ms ? formatUtcInTimezone(r.next_run_utc_ms, r.timezone) : null,
          lastRunUtcMs: r.last_run_utc_ms,
          lastStatus: r.last_status,
          lastResultTriggerId: r.last_result_trigger_id,
          lastResultSummary:
            summaryRedacted && r.last_result_summary
              ? "[redacted_after_source_revocation]"
              : r.last_result_summary,
          resultRedacted: summaryRedacted,
          lastConversationId: summaryRedacted
            ? null
            : (summaryConversationId ?? (latestConvTrigger && !latestConvTrigger.redacted ? latestConvTrigger.conversationId : null)),
          triggers,
        },
      ];
    });
    return c.json({ ok: true, routines });
  });

  app.post("/api/routines/preview", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      timezone?: string;
      scopeId?: string;
    };
    if (!body.text || typeof body.text !== "string" || body.text.trim().length === 0) {
      return c.json({ ok: false, error: "missing_routine_text" }, 400);
    }
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    const preview = parseNaturalLanguageRoutine(config.host.govDb, {
      text: body.text,
      principalId: session.principalId,
      scopeId,
      timezone: body.timezone ?? config.host.config.zone ?? DEFAULT_TIME_ZONE,
      now: nowFn(),
    });
    return c.json({ ok: true, preview });
  });

  app.post("/api/routines", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      prompt?: string;
      timezone?: string;
      scheduleSpec?: RoutineScheduleSpec;
      skipCondition?: RoutineSkipCondition | null;
      precheck?: unknown;
      nextRunUtcMs?: number;
      confirmed?: boolean;
      rememberRule?: boolean;
      scopeId?: string;
    };
    if (!body.name || !body.prompt || !body.scheduleSpec) {
      return c.json({ ok: false, error: "invalid_routine_payload" }, 400);
    }
    let precheck: ReturnType<typeof parseRoutinePrecheck>;
    try {
      precheck = parseRoutinePrecheck(body.precheck);
    } catch {
      return c.json({ ok: false, error: "invalid_routine_precheck" }, 400);
    }
    if (precheck && config.host.config.egressPolicy?.stage !== 3) return c.json({ ok: false, error: "stage3_required" }, 404);
    if (precheck && scanBufferInMemory(JSON.stringify(precheck), [
      ...config.host.config.vault.registeredSlotMarkersForAudit(),
      ...[...(config.host.config.consoleCredentials?.values() ?? [])].map((marker) => ({ slotId: "console", marker })),
    ]).totalForbiddenHits) return c.json({ ok: false, error: "invalid_routine_precheck" }, 400);
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    const scopeRow = config.host.govDb
      .prepare("SELECT * FROM scopes WHERE scope_id = ?")
      .get(scopeId) as ScopeRow | undefined;
    if (!scopeRow || !isPrincipalAuthorizedForScope(scopeRow, session.principalId)) {
      return c.json({ ok: false, error: "forbidden_scope" }, 403);
    }
    const res = createRoutineWithGovernance(config.host.govDb, {
      principalId: session.principalId,
      scopeId,
      name: body.name,
      prompt: body.prompt,
      timezone: body.timezone ?? config.host.config.zone ?? DEFAULT_TIME_ZONE,
      scheduleSpec: body.scheduleSpec,
      skipCondition: body.skipCondition ?? null,
      precheck,
      nextRunUtcMs: body.nextRunUtcMs,
      confirmed: body.confirmed,
      rememberRule: body.rememberRule,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.httpStatus);
    }
    return c.json({
      ok: true,
      routineId: res.routine.routine_id,
      ruleUsedId: res.ruleUsedId,
      ruleCreatedId: res.ruleCreatedId,
      nextRunUtcMs: res.routine.next_run_utc_ms,
      nextRunLocalText: res.routine.next_run_utc_ms
        ? formatUtcInTimezone(res.routine.next_run_utc_ms, res.routine.timezone)
        : null,
    });
  });

  app.post("/api/routines/:id/pause", (c) => {
    const session = c.get("authSession");
    const routineId = c.req.param("id");
    const res = pauseRoutine(config.host.govDb, {
      routineId,
      principalId: session.principalId,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.httpStatus);
    }
    return c.json({ ok: true, routineId, enabled: false });
  });

  app.post("/api/routines/:id/resume", async (c) => {
    const session = c.get("authSession");
    const routineId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { confirmed?: boolean };
    const res = resumeRoutine(config.host.govDb, {
      routineId,
      principalId: session.principalId,
      confirmed: body.confirmed,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.httpStatus);
    }
    return c.json({
      ok: true,
      routineId,
      enabled: true,
      nextRunUtcMs: res.routine.next_run_utc_ms,
      nextRunLocalText: res.routine.next_run_utc_ms
        ? formatUtcInTimezone(res.routine.next_run_utc_ms, res.routine.timezone)
        : null,
    });
  });

  // --- §3.2 Business Decision Cards & Inbox ---
  app.get("/api/decisions", (c) => {
    const session = c.get("authSession");
    const conversationId = c.req.query("conversationId") ?? undefined;
    const onlyPending = c.req.query("onlyPending") === "1" || c.req.query("onlyPending") === "true";
    const decisions = listBusinessDecisionsForPrincipal(config.host.govDb, {
      principalId: session.principalId,
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId,
      onlyPending,
    });
    return c.json({ ok: true, decisions });
  });

  app.post("/api/decisions/:id/answer", async (c) => {
    const session = c.get("authSession");
    const decisionId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      expectedVersion?: number;
      selectedOption?: string | null;
      answerText?: string | null;
      answerSource?: "card" | "inbox" | "chat_targeted";
      idempotencyKey?: string;
    };
    const res = answerBusinessDecision(config.host.govDb, {
      decisionId,
      expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
      actorPrincipalId: session.principalId,
      selectedOption: body.selectedOption ?? null,
      answerText: body.answerText ?? null,
      answerSource: body.answerSource ?? "card",
      idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    void config.host.deliverPendingOutbox({ respectPause: true }).catch(() => {});
    await projectionHub.notifyConversationChanged({
      runtimeEpoch: res.decision.runtimeEpoch,
      conversationId: res.decision.conversationId,
      reason: "business_decision_answered",
      detail: { decisionId: res.decision.decisionId },
    });
    return c.json({ ok: true, idempotentReplay: res.idempotentReplay, decision: res.decision });
  });

  app.post("/api/decisions/:id/redeliver", async (c) => {
    const session = c.get("authSession");
    const decisionId = c.req.param("id");
    const list = listBusinessDecisionsForPrincipal(config.host.govDb, {
      principalId: session.principalId,
      runtimeEpoch: config.host.runtimeEpoch,
    });
    const target = list.find((d) => d.decisionId === decisionId);
    if (!target) {
      return c.json({ ok: false, code: "decision_not_found", error: "Decision not found" }, 404);
    }
    await config.host.deliverPendingOutbox({ respectPause: false });
    await projectionHub.notifyConversationChanged({
      runtimeEpoch: target.runtimeEpoch,
      conversationId: target.conversationId,
      reason: "business_decision_redelivered",
      detail: { decisionId: target.decisionId },
    });
    const updated = listBusinessDecisionsForPrincipal(config.host.govDb, {
      principalId: session.principalId,
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId: target.conversationId,
    }).find((d) => d.decisionId === decisionId);
    return c.json({ ok: true, decision: updated ?? target });
  });

  // --- §3.3 Routine Drafts (Chat + Workspace + To-Do unified confirmation) ---
  app.get("/api/routine-drafts", (c) => {
    const session = c.get("authSession");
    const conversationId = c.req.query("conversationId") ?? "";
    if (!conversationId) {
      return c.json({ ok: true, drafts: [] });
    }
    const drafts = listRoutineDraftsForConversation(config.host.govDb, {
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId,
      principalId: session.principalId,
      now: nowFn(),
    });
    return c.json({ ok: true, drafts });
  });

  app.post("/api/routine-drafts", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      draftId?: string;
      expectedVersion?: number;
      conversationId?: string;
      scopeId?: string;
      text?: string;
      name?: string;
      prompt?: string;
      timezone?: string;
      scheduleSpec?: RoutineScheduleSpec;
      skipCondition?: RoutineSkipCondition | null;
      nextRunUtcMs?: number;
      sourceKind?: "chat" | "workspace" | "todo";
      sourceTodoId?: string | null;
    };
    const conversationId = body.conversationId ?? "workspace";
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    const res = createOrUpdateRoutineDraft(config.host.govDb, {
      draftId: body.draftId,
      expectedVersion: body.expectedVersion,
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId,
      principalId: session.principalId,
      scopeId,
      text: body.text,
      name: body.name,
      prompt: body.prompt,
      timezone: body.timezone,
      scheduleSpec: body.scheduleSpec,
      skipCondition: body.skipCondition,
      nextRunUtcMs: body.nextRunUtcMs,
      sourceKind: body.sourceKind ?? "chat",
      sourceTodoId: body.sourceTodoId ?? null,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    if (conversationId !== "workspace") {
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: config.host.runtimeEpoch,
        conversationId,
        reason: "routine_draft_updated",
        detail: { draftId: res.draft.draftId },
      });
    }
    return c.json({ ok: true, draft: res.draft });
  });

  app.post("/api/routine-drafts/:id/confirm", async (c) => {
    const session = c.get("authSession");
    const draftId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      expectedVersion?: number;
      expectedPreviewHash?: string;
      confirmIdempotencyKey?: string;
      rememberRule?: boolean;
    };
    if (typeof body.expectedVersion !== "number") {
      return c.json({ ok: false, code: "expected_version_required", error: "expectedVersion is required" }, 400);
    }
    const res = confirmRoutineDraft(config.host.govDb, {
      draftId,
      expectedVersion: body.expectedVersion,
      expectedPreviewHash: body.expectedPreviewHash,
      principalId: session.principalId,
      confirmIdempotencyKey: body.confirmIdempotencyKey,
      rememberRule: body.rememberRule,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json(
        { ok: false, code: res.code, error: res.message, ...(res.refreshedDraft ? { refreshedDraft: res.refreshedDraft } : {}) },
        res.httpStatus,
      );
    }
    if (res.draft.conversationId !== "workspace") {
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: res.draft.runtimeEpoch,
        conversationId: res.draft.conversationId,
        reason: "routine_draft_confirmed",
        detail: { draftId: res.draft.draftId, routineId: res.routine.routine_id },
      });
    }
    return c.json({
      ok: true,
      idempotentReplay: res.idempotentReplay,
      routineId: res.routine.routine_id,
      routine: res.routine,
      draft: res.draft,
    });
  });
}
