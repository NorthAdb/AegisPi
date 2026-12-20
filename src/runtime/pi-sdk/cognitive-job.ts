import { correctedBillSql } from "../../governance/budget.ts";
import { randomUUID } from "node:crypto";
import type { createResearchJobAdapter } from "./research-job.ts";
import { hasActiveScopeAccess } from "../../governance/access.ts";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import { defineExtension, defineTask, type ConversationId, type Harness, type PhaseHandler, type TaskId } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { AegisHostRuntime } from "../harness.ts";
import type { CognitiveItem, CognitiveOwner } from "../../governance/cognitive-store.ts";
import { hasProductionConversation } from "../../governance/conversation-authority.ts";
import type { VaultDestination } from "../../governance/policy.ts";

type Input = CognitiveOwner & { itemId: string; runtimeEpoch: string };
const phases = ["capture", "triage", "link", "compile"] as const;
type Phase = typeof phases[number];
type Execution = { signal: AbortSignal;
  complete: (role: "router" | "worker", prompt: string, payload: string, check: DisclosureCheck, signal?: AbortSignal) => Promise<unknown> };
type RadarRequest = { prompt: string; payload: string; signal: AbortSignal; authorized: () => boolean;
  check: DisclosureCheck;
  // Host-generated identity of a persisted watch check. Unlike the legacy
  // radar path, H02 needs the exact response before any JSON extraction.
  watchRequestId?: string;
  // Only the in-memory caller can bind a one-shot check to its actual session.
  prepareQuote?: (conversationId: string) => void;
  quoteConversation?: string;
  output?: { value: unknown; costMu: number } };

type DisclosureCheck = (actual: VaultDestination) => void;
const pending = new WeakMap<AbortSignal, DisclosureCheck>();

// The physical transport resolves the actual slot after the SDK lookup.
// A permit lives only for that invocation and cannot survive recovery.
export function verifyCognitiveSend(signal: AbortSignal | undefined, actual: VaultDestination) {
  const check = signal && pending.get(signal);
  if (!check || signal?.aborted) return false;
  try { check(actual); return true; } catch { return false; }
}

export function parseCognitiveJson(text: string): unknown {
  const trimmed = text.trim().replace(/^<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>\s*/iu, "");
  try { return JSON.parse(trimmed); } catch { /* Providers may wrap an object in prose or a fence. */ }
  const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]+)\r?\n```$/iu.exec(trimmed);
  if (fenced) {
    try { return JSON.parse(fenced[1]!); } catch { /* Extract a balanced object below. */ }
  }
  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') quoted = false;
    } else if (ch === '"' && depth) quoted = true;
    else if (ch === "{") {
      if (depth++ === 0) start = i;
    } else if (ch === "}" && depth && --depth === 0) {
      try { return JSON.parse(trimmed.slice(start, i + 1)); } catch { /* Skip invalid objects in surrounding prose. */ }
    }
  }
  throw new Error("cognitive_model_json_invalid");
}
export const COGNITIVE_TASK_KIND = "aegis.cognitive";
export const RADAR_TASK_KIND = "aegis.radar-analysis";

export function createCognitiveJobAdapter(options: {
  host: () => AegisHostRuntime;
  research?: ReturnType<typeof createResearchJobAdapter>["task"];
  advance: (input: Input, phase: Phase, execution: Execution) => Promise<void>;
  aborted: (input: Input) => void;
}) {
  const kind = COGNITIVE_TASK_KIND;
  const handle = (phase: Phase, next?: Phase): PhaseHandler<Input, { phase: Phase }, { phase: Phase }, null, object> =>
    async (record, runtime, context: Context) => {
      const signal = context.abortSignal ?? new AbortController().signal;
      const host = options.host();
      const execution: Execution = {
        signal,
        async complete(role, prompt, payload, check, deadline) {
          const slot = host.config.modelSlots.find((entry) => entry.slotName === role && (entry.pool ?? "prod") === "prod");
          const models = host.modelsController.models;
          const model = slot && models.getModel(slot.provider, slot.modelId);
          if (!slot?.outboundAuthorized || !model) throw new Error("cognitive_model_unavailable");
          host.bindPiTaskBudgetOwner(Number(record.id), Number(record.conversationId), "cognitive:" + record.input.itemId, role);
          const attempt = AbortSignal.any([signal, deadline ?? AbortSignal.timeout(45_000)]);
          check(slot);
          pending.set(attempt, check);
          const result = await models.completeSimple(model, {
            systemPrompt: prompt, messages: [{ role: "user", content: payload, timestamp: Date.now() }],
          }, { telemetry: context.telemetry, maxTokens: phase === "link" ? 1024 : 4096, signal: attempt }).finally(() => pending.delete(attempt));
          attempt.throwIfAborted();
          check(slot);
          if (result.stopReason !== "stop") throw new Error("cognitive_model_incomplete");
          return parseCognitiveJson(result.content.flatMap((block) => block.type === "text" ? [block.text] : []).join(""));
        },
      };
      await options.advance(record.input, phase, execution);
      signal.throwIfAborted();
      await runtime.commit(() => next ? { status: "running", checkpoint: { phase: next } } :
        { status: "terminal", outcome: { status: "completed", result: null } }, context);
    };
  const task = defineTask<Input, { phase: Phase }, null>({
    name: kind,
    version: 1,
    initial: () => ({ phase: "capture" }),
    phases: { capture: handle("capture", "triage"), triage: handle("triage", "link"), link: handle("link", "compile"), compile: handle("compile") },
    abort: async (record, runtime, context) => {
      options.aborted(record.input);
      await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
    },
  });
  const radarRequests = new Map<string, RadarRequest>();
  const radarTask = defineTask<CognitiveOwner & { requestId: string }, { phase: "complete" }, null>({
    name: RADAR_TASK_KIND,
    version: 1,
    initial: () => ({ phase: "complete" }),
    async abort(_record, runtime, context) {
      await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
    },
    phases: {
      async complete(record, runtime, context) {
        const host = options.host();
        const request = radarRequests.get(record.input.requestId);
        const slot = host.config.modelSlots.find((entry) => entry.slotName === "router" &&
          (entry.pool ?? "prod") === "prod" && entry.outboundAuthorized);
        const models = host.modelsController.models;
        const model = slot && models.getModel(slot.provider, slot.modelId);
        if (request && !request.signal.aborted && slot && model &&
            request.authorized() && hasActiveScopeAccess(host.govDb, record.input.scopeId, record.input.principalId)) {
          if (request.prepareQuote) {
            // A repeated phase must not inherit the first attempt's in-memory permission.
            if (request.quoteConversation !== String(record.conversationId)) throw new Error("quote_not_active");
            delete request.quoteConversation;
          }
          const budgetId = (request.prepareQuote ? "cognitive:quote:" : "cognitive:radar:") + record.input.requestId;
          host.bindPiTaskBudgetOwner(Number(record.id), Number(record.conversationId), budgetId, "router");
          const signal = AbortSignal.any(context.abortSignal ? [request.signal, context.abortSignal] : [request.signal]);
          const check: DisclosureCheck = actual => {
            if (!request.authorized()) throw new Error("radar_source_changed");
            request.check(actual);
          };
          check(slot);
          pending.set(signal, check);
          const response = await models.completeSimple(model, {
            systemPrompt: request.prompt,
            messages: [{ role: "user", content: request.payload, timestamp: Date.now() }],
          }, { telemetry: context.telemetry, signal, maxTokens: Math.min(slot.maxTokens, 2048) }).finally(() => pending.delete(signal));
          signal.throwIfAborted();
          check(slot);
          if (response.stopReason === "stop" && request.authorized()) {
            try {
              const raw = response.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
              const value: unknown = request.watchRequestId || request.prepareQuote ? raw : JSON.parse(raw);
              const totals = host.govDb.prepare(`SELECT coalesce(sum(actual_mu), 0) AS cost FROM budget_reservations b
                WHERE runtime_epoch = ? AND owner_task_id = ? AND
                  (state = 'SETTLED' OR (state = 'CHARGED_BOUND' AND ${correctedBillSql("b")}))`).get(host.runtimeEpoch, budgetId);
              request.output = { value, costMu: Number(totals?.cost) };
            } catch { /* Invalid model output is handled by the requesting job. */ }
          }
        }
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
      },
    },
  });
  async function schedule(harness: Harness, conversation: ConversationId, input: Input, previous: string | null) {
    if (previous) {
      const existing = await harness.getTask(Number(previous) as TaskId<null>, BACKGROUND_CONTEXT);
      if (existing?.kind === kind && existing.conversationId === conversation && existing.state.status !== "terminal") return existing.id;
    }
    const id = await harness.commit(async (tx) => {
      for (const status of ["running", "sleeping"] as const) {
        const live = await tx.scanTasks({ kind, status, conversationId: conversation }, 8);
        const match = live.items.find((candidate) => (candidate.input as Input).itemId === input.itemId);
        if (match) return match.id;
      }
      return await tx.createTask(task, input, { conversationId: conversation, ownership: { kind: "conversation" },
        background: true, abandonOnRestart: false });
    }, BACKGROUND_CONTEXT);
    harness.resume();
    return id;
  }
  return {
    extension: defineExtension({ name: kind, tasks: [task, radarTask, ...(options.research ? [options.research] : [])] }),
    async analyze(owner: CognitiveOwner, input: Omit<RadarRequest, "output" | "quoteConversation">) {
      const host = options.host();
      const requestId = input.watchRequestId ?? randomUUID();
      if (radarRequests.has(requestId)) throw new Error("radar_request_busy");
      const signal = AbortSignal.any([input.signal, AbortSignal.timeout(30_000)]);
      const request: RadarRequest = { ...input, signal };
      radarRequests.set(requestId, request);
      try {
        const budgetTaskId = (input.prepareQuote ? "cognitive:quote:" : "cognitive:radar:") + requestId;
        const conversation = await host.createManagedConversation({ ...owner, budgetTaskId });
        signal.throwIfAborted();
        if (input.prepareQuote) {
          input.prepareQuote(String(conversation.id));
          request.quoteConversation = String(conversation.id);
        }
        signal.throwIfAborted();
        const id = await host.harness.commit((tx) => tx.createTask(radarTask, { ...owner, requestId },
          { conversationId: conversation.id, ownership: { kind: "conversation" }, background: true, abandonOnRestart: true }), BACKGROUND_CONTEXT);
        host.harness.resume();
        await host.harness.waitForTask(id, withAbortSignal(signal, BACKGROUND_CONTEXT));
        signal.throwIfAborted();
        if (!request.output) throw new Error("radar_model_unavailable");
        return request.output;
      } finally {
        radarRequests.delete(requestId);
      }
    },
    async run(host: AegisHostRuntime, owner: CognitiveOwner, item: CognitiveItem, record: (conversationId: string, taskId: string | null) => void) {
      const runtimeEpoch = host.runtimeEpoch;
      let conversation = item.pi_conversation_id;
      if (!conversation || !hasProductionConversation(host.govDb, { ...owner, runtimeEpoch, conversationId: conversation }) ||
          !await host.harness.conversation(Number(conversation) as ConversationId, BACKGROUND_CONTEXT)) {
        const managed = await host.createManagedConversation({ ...owner, budgetTaskId: "cognitive:" + item.item_id });
        conversation = String(managed.id);
        record(conversation, null);
      }
      const id = await schedule(host.harness, Number(conversation) as ConversationId,
        { ...owner, runtimeEpoch, itemId: item.item_id }, item.pi_task_id);
      record(conversation, String(id));
      const terminal = await host.harness.waitForTask(id, BACKGROUND_CONTEXT);
      if (terminal.state.outcome.status !== "completed") throw new Error("cognitive_task_failed");
    },
  };
}

export type CognitiveExecution = Execution;
export type CognitiveJobInput = Input;
export type CognitivePhase = Phase;
