import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineTask, type ConversationId, type TaskId } from "@earendil-works/pi-durable";
import { advancePairedManifest, getPairedManifest } from "../../governance/recovery.ts";
import { hasProductionConversation } from "../../governance/conversation-authority.ts";
import type { VaultDestination } from "../../governance/policy.ts";
import {
  attachResearchConversation, bindResearchTask, getResearchTask, type ResearchKey, type ResearchTask,
} from "../../governance/research.ts";
import type { AegisHostRuntime } from "../harness.ts";

export const RESEARCH_TASK_KIND = "aegis.research";
type Input = ResearchKey & { runtimeEpoch: string; previous: number | null };
type Cursor = { phase: "advance"; cursor: number };
type Check = (actual: VaultDestination) => void;
type Permit = { check: Check; piId: number; owner: string };
const sending = new WeakMap<AbortSignal, Permit>();

// Never persisted. Only the currently running phase can authorize its own
// transport; a recovered invocation must rebuild a permit from governed facts.
export function verifyResearchSend(signal: AbortSignal | undefined, actual: VaultDestination, piId: number, owner: string) {
  const permit = signal && sending.get(signal);
  if (!permit || signal?.aborted || permit.piId !== piId || permit.owner !== owner) return false;
  try { permit.check(actual); return true; } catch { return false; }
}

export type ResearchExecution = {
  cursor: number; signal: AbortSignal;
  complete: (prompt: string, payload: string, signal: AbortSignal, check: Check) => Promise<string>;
};

function same(input: unknown, key: Input) {
  const other = input as Partial<Input> | null;
  return other?.taskId === key.taskId && other.revision === key.revision && other.runtimeEpoch === key.runtimeEpoch;
}

export function createResearchJobAdapter(options: {
  host: () => AegisHostRuntime;
  advance: (task: ResearchTask, execution: ResearchExecution) => Promise<number | null>;
  stopped: (task: ResearchTask, interrupted: boolean) => void;
}) {
  const now = () => options.host().config.now?.() ?? Date.now();
  const task = defineTask<Input, Cursor, null>({
    name: RESEARCH_TASK_KIND,
    version: 1,
    initial: () => ({ phase: "advance", cursor: 0 }),
    async abort(record, runtime, context) {
      const host = options.host();
      const current = getResearchTask(host.govDb, record.input);
      if (current?.piTaskId === Number(record.id) && current.runtimeEpoch === host.runtimeEpoch) {
        options.stopped(current, true);
      }
      await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
    },
    phases: {
      async advance(record, runtime, context) {
        const host = options.host();
        const db = host.govDb;
        const input = record.input;
        const id = Number(record.id);
        const conversationId = String(record.conversationId);
        const signal = context.abortSignal ?? new AbortController().signal;
        const current = getResearchTask(db, input);
        let cursor: number | null = null;
        if (current && current.runtimeEpoch === input.runtimeEpoch && input.runtimeEpoch === host.runtimeEpoch &&
            current.conversationId === conversationId && (current.status === "queued" || current.status === "running") &&
            (current.piTaskId === id || current.piTaskId === input.previous)) {
          try {
            const bound = bindResearchTask(db, input, { piTaskId: id, conversationId, now: now(),
              replacePiTaskId: input.previous ?? undefined });
            // A very short phase can finish before a background inspect()
            // observes it. Register its actual SDK id before the first hold.
            const manifest = getPairedManifest(db);
            if (!manifest || manifest.runtime_epoch !== bound.runtimeEpoch) throw new Error("research_stale");
            if (!JSON.parse(manifest.known_pi_task_ids_json).includes(id)) {
              advancePairedManifest(db, { knownTaskIds: [id], watermark: manifest.last_trace_watermark,
                changeCounter: manifest.last_change_counter, now: now() });
            }
            host.bindPiTaskBudgetOwner(id, Number(conversationId), bound.ownerTaskId, bound.request.target.slotName);
            cursor = await options.advance(bound, {
              cursor: record.state.checkpoint.cursor, signal,
              async complete(prompt, payload, limit, check) {
                const target = bound.request.target;
                const slot = host.config.modelSlots.find(s => s.slotName === target.slotName && (s.pool ?? "prod") === "prod");
                const models = host.modelsController.models;
                const model = slot && models.getModel(slot.provider, slot.modelId);
                if (!slot?.outboundAuthorized || !model) throw new Error("research_model_unavailable");
                const attempt = AbortSignal.any([signal, limit]);
                attempt.throwIfAborted();
                check(slot);
                sending.set(attempt, { check, piId: id, owner: bound.ownerTaskId });
                try {
                  const result = await models.completeSimple(model, {
                    systemPrompt: prompt, messages: [{ role: "user", content: payload, timestamp: now() }],
                  }, { telemetry: context.telemetry, maxTokens: Math.min(1024, slot.maxTokens), signal: attempt });
                  attempt.throwIfAborted();
                  check(slot);
                  if (result.stopReason !== "stop") throw new Error("research_model_unavailable");
                  return result.content.flatMap(b => b.type === "text" ? [b.text] : []).join("");
                } finally {
                  sending.delete(attempt);
                }
              },
            });
          } catch {
            // Never serialize provider errors, references or input into Pi.
            options.stopped(current, signal.aborted);
          }
        }
        await runtime.commit(() => cursor === null
          ? { status: "terminal", outcome: { status: "completed", result: null } }
          : { status: "running", checkpoint: { phase: "advance", cursor } }, context);
      },
    },
  });

  async function schedule(current: ResearchTask) {
    const host = options.host();
    const input: Input = { taskId: current.taskId, revision: current.revision,
      runtimeEpoch: current.runtimeEpoch, previous: current.piTaskId };
    let conversation = current.conversationId;
    if (current.runtimeEpoch !== host.runtimeEpoch || !host.isAcceptingCommands) throw new Error("research_unavailable");
    if (!conversation) {
      const managed = await host.createManagedConversation({
        principalId: current.principalId, scopeId: current.scopeId,
        slotName: current.request.target.slotName, budgetTaskId: current.ownerTaskId,
      });
      conversation = String(managed.id);
      attachResearchConversation(host.govDb, input, conversation, now());
    }
    const conversationId = Number(conversation) as ConversationId;
    if (!hasProductionConversation(host.govDb, { ...current, conversationId: conversation }) ||
        !await host.harness.conversation(conversationId, BACKGROUND_CONTEXT)) throw new Error("research_stale");
    const id = await host.harness.commit(async tx => {
      // A previous identity must still be present and match the same work.
      // Only an explicitly resumed, terminal execution can be replaced.
      if (input.previous !== null) {
        const old = await tx.task(input.previous as TaskId);
        if (!old || old.kind !== RESEARCH_TASK_KIND || old.conversationId !== conversationId || !same(old.input, input)) {
          throw new Error("research_stale");
        }
        if (old.state.status !== "terminal") return old.id;
      }
      // Crash window: Pi creation committed before the governance-side bind.
      for (const status of ["pending", "running", "sleeping", "waiting", "completing"] as const) {
        const live = await tx.scanTasks({ kind: RESEARCH_TASK_KIND, status, conversationId }, 2);
        for (const other of live.items) {
          if (!same(other.input, input)) throw new Error("research_stale");
          return other.id;
        }
      }
      return await tx.createTask(task, input, {
        conversationId, ownership: { kind: "conversation" }, background: true, abandonOnRestart: false,
      });
    }, BACKGROUND_CONTEXT);
    const latest = getResearchTask(host.govDb, current);
    if (latest && (latest.status === "queued" || latest.status === "running")) {
      bindResearchTask(host.govDb, input, { piTaskId: Number(id), conversationId: conversation,
        now: now(), replacePiTaskId: input.previous ?? undefined });
    }
    host.harness.resume();
    await host.syncPairedManifestWatermark();
    const terminal = await host.harness.waitForTask(id, BACKGROUND_CONTEXT);
    return terminal.state.outcome.status;
  }

  return { task, schedule };
}
