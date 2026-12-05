import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineExtension, defineTask, type ConversationId, type Harness, type PhaseHandler, type TaskId } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { AegisHostRuntime } from "../harness.ts";
import type { CognitiveItem, CognitiveOwner } from "../../governance/cognitive-store.ts";
import { hasProductionConversation } from "../../governance/conversation-authority.ts";

type Input = CognitiveOwner & { itemId: string; runtimeEpoch: string };
const phases = ["capture", "triage", "link", "compile"] as const;
type Phase = typeof phases[number];
type Execution = { signal: AbortSignal;
  complete: (role: "router" | "worker", prompt: string, payload: string, signal?: AbortSignal) => Promise<unknown> };
export const COGNITIVE_TASK_KIND = "aegis.cognitive";

export function createCognitiveJobAdapter(options: {
  host: () => AegisHostRuntime;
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
        async complete(role, prompt, payload, deadline) {
          const slot = host.config.modelSlots.find((entry) => entry.slotName === role && (entry.pool ?? "prod") === "prod");
          const models = host.modelsController.models;
          const model = slot && models.getModel(slot.provider, slot.modelId);
          if (!slot?.outboundAuthorized || !model) throw new Error("cognitive_model_unavailable");
          host.bindPiTaskBudgetOwner(Number(record.id), Number(record.conversationId), "cognitive:" + record.input.itemId, role);
          const result = await models.completeSimple(model, {
            systemPrompt: prompt, messages: [{ role: "user", content: payload, timestamp: Date.now() }],
          }, { telemetry: context.telemetry, maxTokens: 4096,
            signal: AbortSignal.any([signal, deadline ?? AbortSignal.timeout(45_000)]) });
          if (result.stopReason !== "stop") throw new Error("cognitive_model_incomplete");
          return JSON.parse(result.content.flatMap((block) => block.type === "text" ? [block.text] : []).join(""));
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
    extension: defineExtension({ name: kind, tasks: [task] }),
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
