import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  CompactionTask,
  defineExtension,
  GenerationTask,
  hook,
  LiveDoc,
  ToolTask,
  type ConversationId,
  type EntryId,
  type EntryRecord,
  type Extension,
  type Harness,
  type TaskId,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolTaskInput,
} from "@earendil-works/pi-durable";
import type { DatabaseSync } from "node:sqlite";
import type { BudgetPurpose } from "../../governance/budget.ts";
import { isShadowConversation } from "../../governance/conversation-authority.ts";
import { listConversationSources } from "../../governance/policy.ts";
import {
  persistRunFirstRequest,
  persistToolRoundAuthority,
  readRequestAuthority,
  readRunFirstRequestId,
  readTaskFirstRequestId,
  readToolRoundAuthority,
  toolRoundEntityId,
  verifyRequestAuthorityBinding,
  type RequestAuthorityBinding,
} from "../../governance/request-authority.ts";

export const AEGIS_REQUEST_MEMO_KEY = "aegis.req.v1";
const MAX_NESTED_TOOL_DEPTH = 8;

export interface BoundRequestHandle {
  requestId: string;
  binding: RequestAuthorityBinding;
  isStillAuthorized: () => boolean;
  abort: () => void;
}

export type RequestLineageDecision =
  | { ok: true; parentRoundKey?: string; inheritedRequestIds: string[]; firstEntryId?: number }
  | { ok: false; code: string; reason: string };

export type ToolAuthorityVerification =
  | {
      ok: true;
      legacyAllowed?: true;
      requestId?: string;
      binding?: RequestAuthorityBinding;
      stillAuthorized: () => boolean;
    }
  | { ok: false; code: "disclosure_denied"; reason: string };

type ToolLike = {
  readonly name: string;
  execute: (args: any, api: any, context: Context) => Promise<any>;
};

export interface RequestAuthorityGuardOptions {
  govDb: DatabaseSync;
  getRuntimeEpoch: () => string;
  getHarness: () => Harness | null;
  now?: () => number;
  onRequestRevoked?: (info: { conversationId: string; requestId: string }) => void;
  /** Test seam ONLY: optional callback after response message lookup to simulate missing memo / hook failure in unit tests. */
  beforeWriteResponseMemo?: (info: { conversationId: string; generationTaskId: string; requestId: string }) => void;
}

export interface RequestAuthorityGuard {
  readonly extension: Extension;
  onRequestBound(handle: BoundRequestHandle): () => void;
  recordResponseMessage(message: AssistantMessage, handle: BoundRequestHandle): void;
  resolveRequestLineage(info: {
    runtimeEpoch: string;
    conversationId: string;
    ownerTaskId: string;
    piTaskId: number;
    piTaskName: string;
    purpose: BudgetPurpose;
  }): RequestLineageDecision;
  recheckActiveRequests(): void;
  isRequestStillAuthorized(requestId: string): boolean;
  verifyToolTaskAuthority(
    api: Pick<ToolExecutionApi, "taskId" | "conversationId"> & {
      callId?: string;
      getTask?: ToolExecutionApi["getTask"];
      entry?: (token: typeof AssistantEntry, id: EntryId, context: Context) => Promise<EntryRecord | undefined>;
    },
    context: Context,
  ): Promise<ToolAuthorityVerification>;
  isToolTaskStillAuthorizedSync(toolTaskId: string): boolean;
  guardTool<T extends ToolLike>(tool: T): T;
  guardTools<T extends ToolLike>(tools: readonly T[]): T[];
  recordQueuedInputAnchor(params: {
    runtimeEpoch: string;
    conversationId: string;
    piRequestId: string;
    activeRunFirstEntryId: number;
  }): void;
}

export function createRequestAuthorityGuard(options: RequestAuthorityGuardOptions): RequestAuthorityGuard {
  const nowFn = options.now ?? (() => Date.now());
  const activeRequests = new Map<string, BoundRequestHandle>();
  const responseMessageMap = new WeakMap<
    AssistantMessage,
    { requestId: string; runtimeEpoch: string; conversationId: string; piTaskId: string }
  >();
  const preparedLineageByTask = new Map<number, RequestLineageDecision>();
  const pendingRunFirstByTask = new Map<number, number>();
  const activeToolVerifiers = new Map<string, () => boolean>();
  const queuedInputAnchors = new Map<string, { runtimeEpoch: string; conversationId: string; activeRunFirstEntryId: number }>();

  function verifyPersistedRequest(
    requestId: string,
    expected: { runtimeEpoch: string; conversationId: string; piTaskId?: string },
  ): { ok: true; binding: RequestAuthorityBinding } | { ok: false; code: string; reason: string } {
    const binding = readRequestAuthority(options.govDb, requestId);
    if (
      !binding ||
      binding.runtimeEpoch !== expected.runtimeEpoch ||
      binding.conversationId !== expected.conversationId ||
      (expected.piTaskId !== undefined && binding.piTaskId !== expected.piTaskId)
    ) {
      return { ok: false, code: "disclosure_denied", reason: "Original request authority binding is missing or mismatched." };
    }
    const verified = verifyRequestAuthorityBinding(options.govDb, binding, {
      now: nowFn(),
      currentRuntimeEpoch: options.getRuntimeEpoch(),
      checkCurrentSources: true,
      verifyPersisted: false,
    });
    if (!verified.ok) return verified;
    return { ok: true, binding };
  }

  function recordQueuedInputAnchor(params: {
    runtimeEpoch: string;
    conversationId: string;
    piRequestId: string;
    activeRunFirstEntryId: number;
  }): void {
    queuedInputAnchors.set(params.piRequestId, {
      runtimeEpoch: params.runtimeEpoch,
      conversationId: params.conversationId,
      activeRunFirstEntryId: params.activeRunFirstEntryId,
    });
    if (queuedInputAnchors.size > 512) {
      queuedInputAnchors.delete(queuedInputAnchors.keys().next().value!);
    }
  }

  function onRequestBound(handle: BoundRequestHandle): () => void {
    activeRequests.set(handle.requestId, handle);
    const taskIdNum = Number(handle.binding.piTaskId);
    const firstEntryId = Number.isFinite(taskIdNum) ? pendingRunFirstByTask.get(taskIdNum) : undefined;
    if (firstEntryId !== undefined) {
      pendingRunFirstByTask.delete(taskIdNum);
      try {
        persistRunFirstRequest(options.govDb, {
          runtimeEpoch: handle.binding.runtimeEpoch,
          conversationId: handle.binding.conversationId,
          firstEntryId,
          requestId: handle.requestId,
          now: nowFn(),
        });
      } catch {
        // If DB is closing, fail closed on subsequent rechecks.
      }
    }
    return () => {
      activeRequests.delete(handle.requestId);
    };
  }

  function recordResponseMessage(message: AssistantMessage, handle: BoundRequestHandle): void {
    responseMessageMap.set(message, {
      requestId: handle.requestId,
      runtimeEpoch: handle.binding.runtimeEpoch,
      conversationId: handle.binding.conversationId,
      piTaskId: handle.binding.piTaskId,
    });
  }

  function recheckActiveRequests(): void {
    for (const [requestId, handle] of [...activeRequests.entries()]) {
      let ok = false;
      try {
        ok = handle.isStillAuthorized();
      } catch {
        ok = false;
      }
      if (!ok) {
        activeRequests.delete(requestId);
        try {
          handle.abort();
        } catch {
          // ignore secondary abort error
        }
        try {
          options.onRequestRevoked?.({
            conversationId: handle.binding.conversationId,
            requestId,
          });
        } catch {
          // ignore notification error
        }
      }
    }
  }

  function isRequestStillAuthorized(requestId: string): boolean {
    const active = activeRequests.get(requestId);
    if (active) {
      try {
        if (active.isStillAuthorized()) return true;
      } catch {
        // fail closed
      }
      activeRequests.delete(requestId);
      try { active.abort(); } catch { /* ignore */ }
      try {
        options.onRequestRevoked?.({ conversationId: active.binding.conversationId, requestId });
      } catch { /* ignore */ }
      return false;
    }
    const persisted = readRequestAuthority(options.govDb, requestId);
    if (!persisted) return false;
    return verifyRequestAuthorityBinding(options.govDb, persisted, {
      now: nowFn(),
      currentRuntimeEpoch: options.getRuntimeEpoch(),
      checkCurrentSources: true,
      verifyPersisted: false,
    }).ok;
  }

  function resolveRequestLineage(info: {
    runtimeEpoch: string;
    conversationId: string;
    ownerTaskId: string;
    piTaskId: number;
    piTaskName: string;
    purpose: BudgetPurpose;
  }): RequestLineageDecision {
    const inherited = new Set<string>();
    let parentRoundKey: string | undefined;

    // 1. Same-task retry continuity check (works synchronously even if beforeRequest was bypassed)
    const priorTaskReqId = readTaskFirstRequestId(
      options.govDb,
      info.runtimeEpoch,
      info.conversationId,
      String(info.piTaskId),
    );
    if (priorTaskReqId) {
      const check = verifyPersistedRequest(priorTaskReqId, {
        runtimeEpoch: info.runtimeEpoch,
        conversationId: info.conversationId,
        piTaskId: String(info.piTaskId),
      });
      if (!check.ok) {
        return { ok: false, code: "disclosure_denied", reason: check.reason };
      }
      inherited.add(priorTaskReqId);
      for (const id of check.binding.inheritedRequestIds) inherited.add(id);
    }

    // 2. For Pi GenerationTask (except isolated shadow-replay forks which pin their own single extension),
    // beforeRequest MUST have completed cleanly and verified lineage.
    if (info.piTaskName === GenerationTask.definition.name && !isShadowConversation(options.govDb, info.conversationId)) {
      const prepared = preparedLineageByTask.get(info.piTaskId);
      preparedLineageByTask.delete(info.piTaskId);
      if (!prepared) {
        return {
          ok: false,
          code: "disclosure_denied",
          reason: "Generation lineage precheck did not complete.",
        };
      }
      if (!prepared.ok) {
        return prepared;
      }
      parentRoundKey = prepared.parentRoundKey;
      for (const id of prepared.inheritedRequestIds) {
        const check = verifyPersistedRequest(id, {
          runtimeEpoch: info.runtimeEpoch,
          conversationId: info.conversationId,
        });
        if (!check.ok) {
          return { ok: false, code: "disclosure_denied", reason: check.reason };
        }
        inherited.add(id);
      }
      if (prepared.firstEntryId !== undefined) {
        pendingRunFirstByTask.set(info.piTaskId, prepared.firstEntryId);
      }
    }

    return {
      ok: true,
      ...(parentRoundKey ? { parentRoundKey } : {}),
      inheritedRequestIds: [...inherited].sort(),
    };
  }

  async function readAssistantEntry(
    api: Pick<ToolExecutionApi, "conversationId"> & {
      entry?: (token: typeof AssistantEntry, id: EntryId, context: Context) => Promise<EntryRecord | undefined>;
    },
    assistantEntryId: EntryId,
    context: Context,
  ): Promise<EntryRecord | undefined> {
    if (typeof api.entry === "function") {
      return await api.entry(AssistantEntry, assistantEntryId, context);
    }
    const harness = options.getHarness();
    if (!harness) return undefined;
    const conv = await harness.conversation(api.conversationId, context);
    if (!conv) return undefined;
    const page = await conv.entries(
      { minEntryId: assistantEntryId, maxEntryId: assistantEntryId },
      1,
      undefined,
      context,
    );
    const entry = page.items[0];
    return entry?.kind === AssistantEntry.kind ? entry : undefined;
  }

  type AnyTaskRecord = NonNullable<Awaited<ReturnType<Harness["getTask"]>>>;

  async function readTaskRecord(
    api: { getTask?: ToolExecutionApi["getTask"] } | undefined,
    id: TaskId,
    context: Context,
  ): Promise<AnyTaskRecord | undefined> {
    if (typeof api?.getTask === "function") {
      return await api.getTask(id, context);
    }
    const harness = options.getHarness();
    if (!harness) return undefined;
    return await harness.getTask(id, context);
  }

  async function verifyToolTaskAuthority(
    api: Pick<ToolExecutionApi, "taskId" | "conversationId"> & {
      callId?: string;
      getTask?: ToolExecutionApi["getTask"];
      entry?: (token: typeof AssistantEntry, id: EntryId, context: Context) => Promise<EntryRecord | undefined>;
    },
    context: Context,
  ): Promise<ToolAuthorityVerification> {
    const deny = (reason: string): ToolAuthorityVerification => ({
      ok: false,
      code: "disclosure_denied",
      reason,
    });
    try {
      const epoch = options.getRuntimeEpoch();
      const convId = String(api.conversationId);
      const initialTask = await readTaskRecord(api, api.taskId, context);
      if (!initialTask || initialTask.kind !== ToolTask.definition.name || initialTask.conversationId !== api.conversationId) {
        return deny("Tool task record is missing or mismatched.");
      }
      if (initialTask.abortRequested) {
        return deny("Tool task has been aborted.");
      }
      let current: AnyTaskRecord = initialTask;

      // Walk nested parent chain (e.g. Code Mode nested read calls) up to the model-issued ToolTask.
      let depth = 0;
      const seenTasks = new Set<number>([Number(current.id)]);
      while (true) {
        const input = current.input as ToolTaskInput | undefined;
        if (!input || typeof input !== "object") return deny("Tool task input is invalid.");
        if (input.kind === "model") break;
        if (input.kind !== "nested") return deny("Unknown tool task kind.");
        if (++depth > MAX_NESTED_TOOL_DEPTH) return deny("Nested tool call depth exceeded.");
        if (current.owner !== input.parent) return deny("Nested tool owner mismatch.");
        if (!input.call?.id || !input.parentCallId || !input.call.id.startsWith(`${input.parentCallId}/`)) {
          return deny("Nested tool callId lineage mismatch.");
        }
        if (seenTasks.has(Number(input.parent))) return deny("Nested tool cycle detected.");
        seenTasks.add(Number(input.parent));
        const parent = await readTaskRecord(api, input.parent, context);
        if (
          !parent ||
          parent.kind !== ToolTask.definition.name ||
          parent.conversationId !== api.conversationId ||
          parent.abortRequested ||
          (parent.state.status !== "running" && parent.state.status !== "waiting")
        ) {
          return deny("Parent tool task is not active.");
        }
        current = parent;
      }

      const modelInput = current.input as Extract<ToolTaskInput, { kind: "model" }>;
      if (typeof modelInput.assistant !== "number" || typeof modelInput.callId !== "string" || !modelInput.callId) {
        return deny("Model tool task input missing assistant or callId.");
      }
      if (current.owner === undefined) {
        return deny("Model tool task missing owning generation task.");
      }
      const genTaskId = current.owner;
      const genTask = await readTaskRecord(api, genTaskId, context);
      if (
        !genTask ||
        genTask.kind !== GenerationTask.definition.name ||
        genTask.conversationId !== api.conversationId ||
        genTask.abortRequested
      ) {
        return deny("Owning generation task is missing or aborted.");
      }
      if (genTask.state.status !== "waiting") {
        return deny("Owning generation task is not waiting for tool round.");
      }
      const cp = genTask.state.checkpoint as { phase?: string; assistant?: number; tools?: number[] } | undefined;
      if (
        cp?.phase !== "tools" ||
        cp.assistant !== modelInput.assistant ||
        !Array.isArray(cp.tools) ||
        !cp.tools.includes(Number(current.id))
      ) {
        return deny("Generation task checkpoint does not match tool task.");
      }

      const assistantEntry = await readAssistantEntry(api, modelInput.assistant as EntryId, context);
      if (!assistantEntry || assistantEntry.byTaskId !== genTaskId) {
        return deny("Assistant entry attribution does not match owning generation task.");
      }
      const assistantMsg = assistantEntry.model?.[0];
      const hasMatchingCall =
        assistantMsg?.role === "assistant" &&
        assistantMsg.content.some((block) => block.type === "toolCall" && block.id === modelInput.callId);
      if (!hasMatchingCall) {
        return deny("Assistant entry does not contain matching tool call.");
      }

      const memoReqId = genTask.memos?.[AEGIS_REQUEST_MEMO_KEY];
      if (typeof memoReqId !== "string" || memoReqId.length === 0) {
        // ADR-0026 D11: Legacy pre-v4.1.1 tasks without any controlled sources and without any
        // v4.1.1 request authority record for this generation may complete (e.g. upgraded sleeping
        // approvals/decisions with zero controlled sources). Protected conversations (any recorded
        // source) OR any v4.1.1 task missing its memo MUST fail closed.
        const hasV411TaskRecord = readTaskFirstRequestId(options.govDb, epoch, convId, String(genTaskId)) !== null;
        const controlledSources = listConversationSources(options.govDb, epoch, convId);
        if (!hasV411TaskRecord && controlledSources.length === 0) {
          return {
            ok: true,
            legacyAllowed: true,
            stillAuthorized: () =>
              options.getRuntimeEpoch() === epoch &&
              listConversationSources(options.govDb, epoch, convId).length === 0,
          };
        }
        return deny("Missing original request authority memo on generation task.");
      }

      const verified = verifyPersistedRequest(memoReqId, {
        runtimeEpoch: epoch,
        conversationId: convId,
        piTaskId: String(genTaskId),
      });
      if (!verified.ok) {
        return deny(verified.reason);
      }

      const binding = verified.binding;
      return {
        ok: true,
        requestId: memoReqId,
        binding,
        stillAuthorized: () =>
          verifyRequestAuthorityBinding(options.govDb, binding, {
            now: nowFn(),
            currentRuntimeEpoch: options.getRuntimeEpoch(),
            checkCurrentSources: true,
            verifyPersisted: true,
          }).ok,
      };
    } catch {
      return deny("Failed to verify tool task authority.");
    }
  }

  function isToolTaskStillAuthorizedSync(toolTaskId: string): boolean {
    const check = activeToolVerifiers.get(toolTaskId);
    if (!check) return false;
    try {
      return check();
    } catch {
      return false;
    }
  }

  function guardTool<T extends ToolLike>(tool: T): T {
    const originalExecute = tool.execute.bind(tool);
    return {
      ...tool,
      async execute(args: unknown, api: ToolExecutionApi, context: Context): Promise<ToolExecutionResult> {
        const auth = await verifyToolTaskAuthority(api, context);
        if (!auth.ok) {
          return {
            isError: true,
            output: [{ type: "text", text: "disclosure_denied" }],
            details: { code: "disclosure_denied" },
          };
        }
        const taskKey = String(api.taskId);
        activeToolVerifiers.set(taskKey, auth.stillAuthorized);
        try {
          return await originalExecute(args, api, context);
        } finally {
          activeToolVerifiers.delete(taskKey);
        }
      },
    };
  }

  function guardTools<T extends ToolLike>(tools: readonly T[]): T[] {
    return tools.map((tool) => guardTool(tool));
  }

  const extension = defineExtension({
    name: "aegis-request-authority",
    hooks: [
      hook(GenerationTask, {
        beforeRequest: async ({ messages }, runtime, context) => {
          const epoch = options.getRuntimeEpoch();
          const convId = String(runtime.conversationId);
          const taskId = Number(runtime.taskId);
          // Clear any prior decision before computing fresh lineage for this attempt.
          preparedLineageByTask.delete(taskId);
          pendingRunFirstByTask.delete(taskId);

          const inherited = new Set<string>();
          let parentRoundKey: string | undefined;

          const live = await runtime.snapshot(LiveDoc, runtime.conversationId, context);
          const runFirst = live?.run?.first !== undefined ? Number(live.run.first) : undefined;
          const runTurns = live?.run?.turns ?? 0;

          // 1. Check same-task retry anchor (if this GenerationTask already attempted an earlier request)
          const priorTaskReq = readTaskFirstRequestId(options.govDb, epoch, convId, String(runtime.taskId));
          if (priorTaskReq) {
            const check = verifyPersistedRequest(priorTaskReq, {
              runtimeEpoch: epoch,
              conversationId: convId,
              piTaskId: String(runtime.taskId),
            });
            if (!check.ok) {
              preparedLineageByTask.set(taskId, { ok: false, code: "disclosure_denied", reason: check.reason });
              return { messages: [] };
            }
            inherited.add(priorTaskReq);
            for (const id of check.binding.inheritedRequestIds) inherited.add(id);
          }

          // 2. Check active run's first-entry anchor (covers multi-turn runs, steer inputs, and continue!)
          if (runFirst !== undefined) {
            const runAnchor = readRunFirstRequestId(options.govDb, epoch, convId, runFirst);
            if (runAnchor) {
              const check = verifyPersistedRequest(runAnchor, {
                runtimeEpoch: epoch,
                conversationId: convId,
              });
              if (!check.ok) {
                preparedLineageByTask.set(taskId, { ok: false, code: "disclosure_denied", reason: check.reason });
                return { messages: [] };
              }
              inherited.add(runAnchor);
              for (const id of check.binding.inheritedRequestIds) inherited.add(id);
            }
          }

          // 3. Check queued followUp input submitted while an earlier run was live
          if (live?.run?.inputs?.length) {
            const harness = options.getHarness();
            const conv = harness ? await harness.conversation(runtime.conversationId, context) : undefined;
            if (conv) {
              for (const subId of live.run.inputs) {
                // Check recent queued anchors if any chat_command matches this submissionId
                const cmd = options.govDb.prepare(
                  "SELECT pi_request_id FROM chat_commands WHERE runtime_epoch = ? AND conversation_id = ? AND submission_id = ? LIMIT 1",
                ).get(epoch, convId, Number(subId)) as { pi_request_id: string } | undefined;
                const queued = cmd ? queuedInputAnchors.get(cmd.pi_request_id) : undefined;
                if (queued && queued.runtimeEpoch === epoch && queued.conversationId === convId) {
                  const queuedAnchor = readRunFirstRequestId(options.govDb, epoch, convId, queued.activeRunFirstEntryId);
                  if (queuedAnchor) {
                    const check = verifyPersistedRequest(queuedAnchor, {
                      runtimeEpoch: epoch,
                      conversationId: convId,
                    });
                    if (!check.ok) {
                      preparedLineageByTask.set(taskId, { ok: false, code: "disclosure_denied", reason: check.reason });
                      return { messages: [] };
                    }
                    inherited.add(queuedAnchor);
                    for (const id of check.binding.inheritedRequestIds) inherited.add(id);
                  }
                }
              }
            }
          }

          // 4. Determine whether this request continues after a tool round OR via `continue` on an earlier failed run.
          const lastNonSystem = messages.findLast((m) => m.role !== "system");
          const needsToolRoundProof = runTurns > 0 || lastNonSystem?.role === "toolResult";

          if (needsToolRoundProof) {
            const page = await runtime.entries(
              {
                ...(runFirst !== undefined ? { minEntryId: runFirst as EntryId } : {}),
                order: "descending",
              },
              64,
              undefined,
              context,
            );
            const prevAssistant = page.items.find(
              (entry) =>
                entry.kind === AssistantEntry.kind &&
                entry.model?.[0]?.role === "assistant" &&
                entry.model[0].content.some((block) => block.type === "toolCall"),
            );
            if (!prevAssistant || prevAssistant.byTaskId === undefined) {
              preparedLineageByTask.set(taskId, {
                ok: false,
                code: "disclosure_denied",
                reason: "Missing predecessor assistant entry attribution for tool round continuation.",
              });
              return { messages: [] };
            }
            const prevGenTaskId = String(prevAssistant.byTaskId);
            const round = readToolRoundAuthority(options.govDb, epoch, convId, prevGenTaskId);
            if (!round) {
              // ADR-0026 D11: Allow ONLY legacy pre-v4.1.1 tasks with 0 controlled sources and 0 v4.1.1 records.
              const hasV411TaskRecord = readTaskFirstRequestId(options.govDb, epoch, convId, prevGenTaskId) !== null;
              const controlledSources = listConversationSources(options.govDb, epoch, convId);
              if (hasV411TaskRecord || controlledSources.length > 0) {
                preparedLineageByTask.set(taskId, {
                  ok: false,
                  code: "disclosure_denied",
                  reason: "Missing verified tool round completion record for continuation.",
                });
                return { messages: [] };
              }
            } else {
              if (round.assistantEntryId !== Number(prevAssistant.id)) {
                preparedLineageByTask.set(taskId, {
                  ok: false,
                  code: "disclosure_denied",
                  reason: "Tool round assistant entry identity mismatch.",
                });
                return { messages: [] };
              }
              const check = verifyPersistedRequest(round.requestId, {
                runtimeEpoch: epoch,
                conversationId: convId,
                piTaskId: prevGenTaskId,
              });
              if (!check.ok) {
                preparedLineageByTask.set(taskId, { ok: false, code: "disclosure_denied", reason: check.reason });
                return { messages: [] };
              }
              parentRoundKey = toolRoundEntityId(epoch, convId, prevGenTaskId);
              inherited.add(round.requestId);
              for (const id of check.binding.inheritedRequestIds) inherited.add(id);
            }
          } else if (runFirst === undefined) {
            // `type: "continue"` on a user message without a new placed user entry: check the newest user entry anchor!
            const page = await runtime.entries({ order: "descending" }, 32, undefined, context);
            const latestUser = page.items.find((entry) => entry.model?.[0]?.role === "user");
            if (latestUser) {
              const continueAnchor = readRunFirstRequestId(options.govDb, epoch, convId, Number(latestUser.id));
              if (continueAnchor) {
                const check = verifyPersistedRequest(continueAnchor, {
                  runtimeEpoch: epoch,
                  conversationId: convId,
                });
                if (!check.ok) {
                  preparedLineageByTask.set(taskId, { ok: false, code: "disclosure_denied", reason: check.reason });
                  return { messages: [] };
                }
                inherited.add(continueAnchor);
                for (const id of check.binding.inheritedRequestIds) inherited.add(id);
              }
            }
          }

          preparedLineageByTask.set(taskId, {
            ok: true,
            ...(parentRoundKey ? { parentRoundKey } : {}),
            inheritedRequestIds: [...inherited].sort(),
            ...(runFirst !== undefined ? { firstEntryId: runFirst } : {}),
          });
          return undefined;
        },

        afterResponse: async (message, runtime, context) => {
          if (message.stopReason !== "toolUse") return undefined;
          const calls = message.content.filter((block) => block.type === "toolCall");
          if (calls.length === 0) return undefined;

          const epoch = options.getRuntimeEpoch();
          const convId = String(runtime.conversationId);
          const genTaskId = String(runtime.taskId);
          const linked = responseMessageMap.get(message);
          if (
            !linked ||
            linked.runtimeEpoch !== epoch ||
            linked.conversationId !== convId ||
            linked.piTaskId !== genTaskId
          ) {
            return undefined;
          }
          const verified = verifyPersistedRequest(linked.requestId, {
            runtimeEpoch: epoch,
            conversationId: convId,
            piTaskId: genTaskId,
          });
          if (!verified.ok) return undefined;

          options.beforeWriteResponseMemo?.({
            conversationId: convId,
            generationTaskId: genTaskId,
            requestId: linked.requestId,
          });

          const winner = await runtime.memo(AEGIS_REQUEST_MEMO_KEY, linked.requestId, context);
          if (winner !== linked.requestId) {
            throw new Error("generation_request_memo_conflict");
          }
          return undefined;
        },

        afterTools: async (assistant, _results, runtime, context) => {
          const epoch = options.getRuntimeEpoch();
          const convId = String(runtime.conversationId);
          const genTaskId = String(runtime.taskId);

          const memoReqId = await runtime.memo<string>(AEGIS_REQUEST_MEMO_KEY, context);
          if (typeof memoReqId !== "string" || memoReqId.length === 0) {
            return undefined;
          }

          const assistantEntry = await runtime.entry(AssistantEntry, assistant, context);
          if (!assistantEntry || assistantEntry.byTaskId !== runtime.taskId) {
            return undefined;
          }

          const genTask = await readTaskRecord(undefined, runtime.taskId, context);
          if (!genTask || genTask.kind !== GenerationTask.definition.name || genTask.conversationId !== runtime.conversationId) {
            return undefined;
          }
          const cp = (genTask.state as { checkpoint?: { phase?: string; assistant?: number; tools?: number[] } }).checkpoint;
          if (!cp || cp.assistant !== Number(assistant) || !Array.isArray(cp.tools) || cp.tools.length === 0) {
            return undefined;
          }

          const toolTaskIds: string[] = [];
          for (const tid of cp.tools) {
            const toolTask = await readTaskRecord(undefined, tid as TaskId, context);
            if (
              !toolTask ||
              toolTask.kind !== ToolTask.definition.name ||
              toolTask.conversationId !== runtime.conversationId ||
              toolTask.owner !== runtime.taskId
            ) {
              return undefined;
            }
            const tInput = toolTask.input as ToolTaskInput | undefined;
            if (tInput?.kind !== "model" || tInput.assistant !== Number(assistant)) {
              return undefined;
            }
            toolTaskIds.push(String(toolTask.id));
          }

          const binding = readRequestAuthority(options.govDb, memoReqId);
          if (
            !binding ||
            binding.runtimeEpoch !== epoch ||
            binding.conversationId !== convId ||
            binding.piTaskId !== genTaskId
          ) {
            return undefined;
          }

          // Persist verified tool round completion fact keyed stably by (epoch, convId, genTaskId).
          // Even if the request was already revoked, persisting it bound to the revoked requestId
          // ensures the next generation sees the revoked binding and stops cleanly (C5).
          persistToolRoundAuthority(
            options.govDb,
            {
              v: 1,
              runtimeEpoch: epoch,
              conversationId: convId,
              generationTaskId: genTaskId,
              assistantEntryId: Number(assistant),
              requestId: memoReqId,
              toolTaskIds,
              ...(binding.parentRoundKey ? { parentRoundKey: binding.parentRoundKey } : {}),
            },
            nowFn(),
          );
          return undefined;
        },
      }),
      hook(CompactionTask, {
        beforeCompact: async (_compaction, api, context) => {
          const epoch = options.getRuntimeEpoch();
          const convId = String(api.conversationId);
          const task = await readTaskRecord(undefined, api.taskId, context);
          if (task?.owner !== undefined) {
            const ownerReqId = readTaskFirstRequestId(options.govDb, epoch, convId, String(task.owner));
            if (ownerReqId) {
              const check = verifyPersistedRequest(ownerReqId, { runtimeEpoch: epoch, conversationId: convId });
              if (!check.ok) return { kind: "decline" };
            }
          }
          const live = await api.snapshot(LiveDoc, api.conversationId, context);
          if (live?.run?.first !== undefined) {
            const runAnchor = readRunFirstRequestId(options.govDb, epoch, convId, Number(live.run.first));
            if (runAnchor) {
              const check = verifyPersistedRequest(runAnchor, { runtimeEpoch: epoch, conversationId: convId });
              if (!check.ok) return { kind: "decline" };
            }
          }
          return undefined;
        },
      }),
    ],
  });

  return {
    extension,
    onRequestBound,
    recordResponseMessage,
    resolveRequestLineage,
    recheckActiveRequests,
    isRequestStillAuthorized,
    verifyToolTaskAuthority,
    isToolTaskStillAuthorizedSync,
    guardTool,
    guardTools,
    recordQueuedInputAnchor,
  };
}
