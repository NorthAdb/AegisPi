import type { DatabaseSync } from "node:sqlite";
import { defineSignal, defineTool } from "@earendil-works/pi-durable";
import {
  buildDecisionSignalKey,
  cancelBusinessDecisionsForConversation,
  DEFAULT_BUSINESS_DECISION_TTL_MS,
  expireOverdueBusinessDecisions,
  markBusinessDecisionConsumed,
  proposeOrGetBusinessDecision,
  type BusinessDecisionOption,
} from "../../governance/decisions.ts";

export const AegisDecisionSignal = defineSignal({
  name: "aegis.decision.v1",
  version: 1,
  schema: {
    type: "object",
    properties: {
      decisionId: { type: "string" },
      version: { type: "number" },
      selectedOption: { type: "string" },
      answerText: { type: "string" },
    },
    required: ["decisionId", "version"],
  } as const,
});

interface DecisionOptions {
  govDb: DatabaseSync;
  getRuntimeEpoch: () => string;
  onGovernanceMutated?: (conversationId: string, reason: string) => void;
}

export function createDecisionTool(
  options: DecisionOptions,
  resolveAuth: (conversationId: string) => { principalId: string; scopeId: string },
  nowFn: () => number,
) {
  return defineTool({
    name: "ask_user_decision",
    description:
      "Durably pause the current task and ask the user a business decision question (single-select options and/or free text). Default deadline is 7 days.",
    replay: "safe",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string" },
        options: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              description: { type: "string" },
            },
            required: ["id", "label"],
          },
        },
        allowFreeText: { type: "boolean" },
        waitKey: { type: "string" },
        deadlineMs: { type: "number" },
      },
      required: ["question"],
    },
    async execute(args, api, ctx) {
      const typed = args as {
        question: string;
        options?: BusinessDecisionOption[];
        allowFreeText?: boolean;
        waitKey?: string;
        deadlineMs?: number;
      };
      const conversationId = String(api.conversationId);
      const runtimeEpoch = options.getRuntimeEpoch();
      const auth = resolveAuth(conversationId);
      const now = nowFn();

      const waitNonce = await api.memo(
        `bdec.nonce.${typed.waitKey ?? "default"}`,
        typed.waitKey?.trim() || `w_${String(api.taskId)}_${now}`,
        ctx,
      );
      const signalKey = buildDecisionSignalKey(runtimeEpoch, String(api.taskId), waitNonce);
      const requestedDeadline =
        typeof typed.deadlineMs === "number" && Number.isFinite(typed.deadlineMs) && typed.deadlineMs > now
          ? Math.min(typed.deadlineMs, now + DEFAULT_BUSINESS_DECISION_TTL_MS)
          : now + DEFAULT_BUSINESS_DECISION_TTL_MS;
      const until = await api.memo(`bdec.until.${waitNonce}`, requestedDeadline, ctx);

      // Attach routine metadata if this conversation was spawned by a routine trigger
      const triggerMeta = options.govDb
        .prepare(
          `SELECT rt.trigger_id, rt.routine_id, rt.run_number, r.name AS routine_name
             FROM routine_triggers rt
             JOIN routines r ON r.routine_id = rt.routine_id
            WHERE rt.conversation_id = ?
            LIMIT 1`,
        )
        .get(conversationId) as
        | { trigger_id: string; routine_id: string; run_number: number; routine_name: string }
        | undefined;

      const decision = proposeOrGetBusinessDecision(options.govDb, {
        runtimeEpoch,
        conversationId,
        scopeId: auth.scopeId,
        principalId: auth.principalId,
        toolTaskId: String(api.taskId),
        callId: api.callId,
        signalKey,
        question: typed.question,
        options: typed.options ?? [],
        allowFreeText: typed.allowFreeText ?? true,
        sourceKind: triggerMeta ? "routine" : "chat",
        sourceLabel: triggerMeta
          ? `${triggerMeta.routine_name} #${triggerMeta.run_number ?? 1}`
          : `对话 #${conversationId}`,
        routineId: triggerMeta?.routine_id ?? null,
        triggerId: triggerMeta?.trigger_id ?? null,
        expiresAt: until,
        now,
      });

      function stopped(status: "expired" | "cancelled", message: string) {
        const text = JSON.stringify({ status, decisionId: decision.decision_id, message });
        return { output: [{ type: "text" as const, text }] };
      }

      const sigState = await api.readSignal(AegisDecisionSignal, signalKey, ctx);
      if (sigState === undefined && decision.state !== "ANSWERED") {
        if (decision.state === "EXPIRED" || now >= decision.expires_at) {
          expireOverdueBusinessDecisions(options.govDb, now);
          options.onGovernanceMutated?.(conversationId, "business_decision_expired");
          return stopped("expired", "The decision expired before the user answered.");
        }
        if (decision.state === "CANCELLED") {
          return stopped("cancelled", "The decision was cancelled.");
        }
        options.onGovernanceMutated?.(conversationId, "business_decision_pending");
        return {
          kind: "sleep",
          signals: [AegisDecisionSignal.key(signalKey)],
          until,
          checkpoint: { decisionId: decision.decision_id, signalKey },
        };
      }

      if (sigState?.kind === "expired") {
        expireOverdueBusinessDecisions(options.govDb, Math.max(now, until));
        options.onGovernanceMutated?.(conversationId, "business_decision_expired");
        return stopped("expired", "The decision deadline passed without a response.");
      }

      if (sigState?.kind === "value") {
        const value = sigState.value;
        if (!value || typeof value !== "object" || !("decisionId" in value) || !("version" in value) ||
            value.decisionId !== decision.decision_id || value.version !== decision.version) {
          return { isError: true, output: [{ type: "text", text: "Decision signal does not match the recorded answer." }] };
        }
      }
      const consumed = markBusinessDecisionConsumed(options.govDb, {
        decisionId: decision.decision_id,
        now,
      });
      if (!consumed) {
        return { isError: true, output: [{ type: "text", text: "The recorded answer is unavailable or its access was revoked." }] };
      }
      options.onGovernanceMutated?.(conversationId, "business_decision_resumed");
      return {
        output: [
          {
            type: "text",
            text: JSON.stringify({
              status: "answered",
              decisionId: decision.decision_id,
              selectedOption: consumed.selected_option,
              answerText: consumed.answer_text,
            }),
          },
        ],
      };
    },
    async cancel(_args, api) {
      cancelBusinessDecisionsForConversation(options.govDb, {
        runtimeEpoch: options.getRuntimeEpoch(),
        conversationId: String(api.conversationId),
        reason: "tool_cancelled",
        now: nowFn(),
      });
      options.onGovernanceMutated?.(String(api.conversationId), "business_decision_cancelled");
    },
  });
}
