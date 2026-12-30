import { sha256Hex } from "../../governance/canonical.ts";
import { textContinuation, continuationPrompt, plainAnswer } from "./text-continuation.ts";
import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  AgentDoc,
  configure,
  AssistantEntry,
  CompactionTask,
  defineExtension,
  GenerationTask,
  hook,
  LiveDoc,
  ToolTask,
  type Conversation,
  type SubmissionDraft,
  type SubmissionId,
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
import { projectRecord } from "../../governance/project-disclosure.ts";
import { canContinueLocalTurn } from "../foreground/lease.ts";
import { isShadowConversation } from "../../governance/conversation-authority.ts";
import { getWorkerExecutionRoot, listConversationSources } from "../../governance/policy.ts";
import {
  projectPurpose,
  persistQueuedInputAnchor,
  derivedRequests,
  persistToolRoundAuthority,
  readQueuedInputAnchor,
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
      priorCalls?: string[];
      binding?: RequestAuthorityBinding;
      stillAuthorized: () => boolean;
    }
  | { ok: false; code: "disclosure_denied"; reason: string };

type ToolLike = {
  readonly name: string;
  execute: (args: any, api: any, context: Context) => Promise<any>;
};

export interface RequestAuthorityGuardOptions {
  continueAfter?:()=>number|undefined;
  foregroundMaxTurns?: number;
  toolAllowed?: import("../tool-access.ts").ToolCheck;
  govDb: DatabaseSync;
  getRuntimeEpoch: () => string;
  getHarness: () => Harness | null;
  now?: () => number;
  onRequestRevoked?: (info: { conversationId: string; requestId: string }) => void;
}

export interface RequestAuthorityGuard {
  toolAllowed?: import("../tool-access.ts").ToolCheck;
  invalidateContinuations:()=>void;
  finishContinuation:(conversation:string)=>void;
  isContinuation:(conversation:string,task:number)=>boolean;
  continuationPermitted:(conversation:string,task:number)=>boolean;
  claimContinuation:(conversation:string,task:number,provider:string,model:string,url:string)=>boolean;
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
  priorToolCalls(toolTaskId:string): readonly string[] | undefined;
  toolRequestId(toolTaskId: string): string | undefined;
  isToolTaskStillAuthorizedSync(toolTaskId: string): boolean;
  guardTool<T extends ToolLike>(tool: T): T;
  guardTools<T extends ToolLike>(tools: readonly T[]): T[];
  admitInput(conv: Conversation, draft: SubmissionDraft, context: Context, onPlaced?: (id: SubmissionId) => void): Promise<SubmissionId>;
}

export function createRequestAuthorityGuard(options: RequestAuthorityGuardOptions): RequestAuthorityGuard {
  const nowFn = options.now ?? (() => Date.now());
  const activeRequests = new Map<string, BoundRequestHandle>();
  const responseMessageMap = new WeakMap<
    AssistantMessage,
    { requestId: string; runtimeEpoch: string; conversationId: string; piTaskId: string }
  >();
  const preparedLineageByTask = new Map<number, RequestLineageDecision>();
  const toolRequests = new Map<string,{request:string;priorCalls?:string[]}>();
  const activeToolVerifiers = new Map<string, () => boolean>();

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

  // Pi defaults busy inputs to followUp. Capture the actual active run
  // inside admission and bind by submission id before the scheduler can run.
  async function admitInput(conv: Conversation, draft: SubmissionDraft, context: Context, onPlaced?: (id: SubmissionId) => void) {
    const runtimeEpoch = options.getRuntimeEpoch();
    const conversationId = String(conv.id);
    return conv.commit(async tx => {
      if (runtimeEpoch !== options.getRuntimeEpoch()) throw new Error("Runtime epoch changed");
      const existing = draft.requestId && await tx.submissionByRequest(conv.id, draft.requestId);
      if (existing) return existing.id;
      const run = (await tx.doc(LiveDoc, conv.id)).run;
      const first = run?.first;
      // Apply to new user inputs, including old conversations and forks. Keep tighter caps.
      if (options.foregroundMaxTurns && !run && draft.type === "input") {
        const agent = await tx.doc(AgentDoc, conv.id);
        if ((agent.maxTurns ?? Infinity) > options.foregroundMaxTurns) {
          await configure(tx, conv.id, { maxTurns: options.foregroundMaxTurns });
        }
      }
      const id = await conv.admit(tx, draft);
      // Pi has rejected busy input by this point. Bind before the scheduler can run.
      onPlaced?.(id);
      if (first !== undefined) {
        const stored = persistQueuedInputAnchor(options.govDb, {
          runtimeEpoch, conversationId, piRequestId: String(id), activeRunFirstEntryId: Number(first), now: nowFn(),
        });
        if (stored !== Number(first)) throw new Error("Conflicting queued input");
      }
      return id;
    }, context);
  }

  function onRequestBound(handle: BoundRequestHandle): () => void {
    activeRequests.set(handle.requestId, handle);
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

    let firstEntryId: number | undefined;
    const denied = { ok: false, code: "disclosure_denied", reason: "Missing or invalid derived request authority." } as const;
    const { runtimeEpoch: epoch, conversationId: conv } = info;
    const db = options.govDb;
    if (info.piTaskName === GenerationTask.definition.name && !canContinueLocalTurn(db,epoch,conv)) return denied;
    const worker = getWorkerExecutionRoot(db, epoch, conv);
    if (projectRecord(db,epoch,conv)?.version_ref.startsWith("v26:") &&
        (worker || isShadowConversation(db,conv) || !projectPurpose(info.purpose,info.piTaskName))) return denied;
    if (worker) {
      const parent = worker.parent_conversation_id;
      const ids = derivedRequests(db, "worker", epoch, conv, parent);
      if (!ids?.length && listConversationSources(db, epoch, parent).length) return denied;
      for (const id of ids ?? []) {
        const origin = readRequestAuthority(db, id);
        if (!origin || origin.sources.some(s => s.choiceId) || origin.conversationId !== parent || origin.runtimeEpoch !== epoch ||
            !verifyRequestAuthorityBinding(db, origin, { now: nowFn(), currentRuntimeEpoch: epoch }).ok) return denied;
        inherited.add(id);
      }
    }
    if (info.piTaskName === CompactionTask.definition.name) {
      const ids = derivedRequests(db, "compact", epoch, conv, String(info.piTaskId));
      if (!ids && listConversationSources(db, epoch, conv).length) return denied;
      for (const id of ids ?? []) {
        if (!verifyPersistedRequest(id, { runtimeEpoch: epoch, conversationId: conv }).ok) return denied;
        inherited.add(id);
      }
    }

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
    }

    // 2. For Pi GenerationTask,
    // beforeRequest MUST have completed cleanly and verified lineage.
    if (info.piTaskName === GenerationTask.definition.name) {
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
      firstEntryId = prepared.firstEntryId;
    }

    return {
      ok: true,
      ...(firstEntryId !== undefined ? { firstEntryId } : {}),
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
      if (continuation.ready.get(String(api.conversationId))?.task===Number(genTaskId)) return deny("Text continuation has no tools.");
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
      const calls=assistantMsg.content.filter(block=>block.type==="toolCall").map(block=>block.id);
      return {
        ok: true,
        priorCalls:new Set(calls).size===calls.length ? calls.slice(0,calls.indexOf(modelInput.callId)) : undefined,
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
      callers: ["model"] as const,
      ...tool,
      async execute(args: unknown, api: ToolExecutionApi, context: Context): Promise<ToolExecutionResult> {
        const auth = await verifyToolTaskAuthority(api, context);
        if (!auth.ok || options.toolAllowed?.(String(api.conversationId), tool.name) === false) {
          return {
            isError: true,
            output: [{ type: "text", text: "disclosure_denied" }],
            details: { code: "disclosure_denied" },
          };
        }
        const taskKey = String(api.taskId);
        activeToolVerifiers.set(taskKey, auth.stillAuthorized);
        if (auth.requestId) toolRequests.set(taskKey,{request:auth.requestId,priorCalls:auth.priorCalls});
        try {
          return await originalExecute(args, api, context);
        } finally {
          activeToolVerifiers.delete(taskKey);
          toolRequests.delete(taskKey);
        }
      },
    };
  }

  function guardTools<T extends ToolLike>(tools: readonly T[]): T[] {
    return tools.map((tool) => guardTool(tool));
  }

  let modelChangedAt=0;
  const continuation=textContinuation({...options,continueAfter:()=>{
    const since=options.continueAfter?.();
    return since===undefined ? undefined : Math.max(since,modelChangedAt);
  }});
  function currentContinuation(since:number) {
    const enabled=options.continueAfter?.();
    return enabled!==undefined && Math.max(enabled,modelChangedAt)===since;
  }
  const extension = defineExtension({
    tasks:[continuation.task],
    name: "aegis-request-authority",
    hooks: [
      hook(GenerationTask, {
        onYield: async (answer,runtime)=>{
          const enabled=options.continueAfter?.();
          const since=enabled===undefined ? undefined : Math.max(enabled,modelChangedAt);
          if (since===undefined || !plainAnswer(answer)) return;
          const linked=responseMessageMap.get(answer);
          if (!linked || linked.piTaskId!==String(runtime.taskId) || linked.conversationId!==String(runtime.conversationId) ||
              !continuation.eligible(linked.requestId,since)) return;
          return {kind:"tasks",tasks:[{task:continuation.task,input:{request:linked.requestId,since}}]};
        },
        beforeRequest: async ({ messages }, runtime, context) => {
          const epoch = options.getRuntimeEpoch();
          const convId = String(runtime.conversationId);
          const taskId = Number(runtime.taskId);
          // Clear any prior decision before computing fresh lineage for this attempt.
          preparedLineageByTask.delete(taskId);

          const inherited = new Set<string>();
          let parentRoundKey: string | undefined;

          const live = await runtime.snapshot(LiveDoc, runtime.conversationId, context);
          const runFirst = live?.run?.first !== undefined ? Number(live.run.first) : undefined;
          const runTurns = live?.run?.turns ?? 0;
          const pending=continuation.ready.get(convId);
          if (pending && pending.first!==runFirst) continuation.ready.delete(convId);
          const last=messages.findLast(m=>m.role!=="system");
          const internal=pending && pending.first===runFirst;
          if (internal && (last?.role!=="user" || last.content!==continuationPrompt)) {
            preparedLineageByTask.set(taskId,{ok:false,code:"disclosure_denied",reason:"Continuation input changed."});
            return {messages:[]};
          }
          if (last?.role==="user" && last.content===continuationPrompt && runFirst!==undefined && readRunFirstRequestId(options.govDb,epoch,convId,runFirst)) {
            const original=messages.findLast(m=>m.role==="assistant");
            const entries=await runtime.entries({minEntryId:runFirst as EntryId,order:"descending"},8,undefined,context);
            const input=entries.items.find(e=>e.model?.[0]?.role==="user");
            const previous=entries.items.find(e=>e.kind===AssistantEntry.kind);
            const owner=pending && readRequestAuthority(options.govDb,pending.request);
            const user=messages.filter(m=>m.role!=="system").at(-3);
            if (!owner || !input || input.byTaskId===undefined || previous?.byTaskId!==input.byTaskId ||
                String(input.byTaskId)!==owner.piTaskId || user?.role!=="user" || typeof user.content!=="string" ||
                !pending || pending.task!==undefined || pending.first!==runFirst || runTurns ||
                !original || sha256Hex(JSON.stringify(original.content))!==pending.answer ||
                !verifyPersistedRequest(pending.request,{runtimeEpoch:epoch,conversationId:convId}).ok ||
                !currentContinuation(pending.since)) {
              preparedLineageByTask.set(taskId,{ok:false,code:"disclosure_denied",reason:"Invalid continuation."});
              return {messages:[]};
            }
            pending.task=taskId;
            inherited.add(pending.request);
          }
          if (!canContinueLocalTurn(options.govDb,epoch,convId,live?.run?.inputs ?? [])) {
            preparedLineageByTask.set(taskId,{ok:false,code:"disclosure_denied",reason:"Missing local submission."});
            return {messages:[]};
          }

          // 1. Check same-task retry anchor (if this GenerationTask already attempted an earlier request)
          const priorTaskReq = readTaskFirstRequestId(options.govDb, epoch, convId, String(runtime.taskId));
          if (!priorTaskReq && (live?.generation?.attempt ?? 1) > 1 &&
              listConversationSources(options.govDb, epoch, convId).length) {
            preparedLineageByTask.set(taskId, { ok: false, code: "disclosure_denied", reason: "Missing original retry binding." });
            return { messages: [] };
          }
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
            }
          }

          // 3. Submission IDs are available even before the chat command receipt.
          for (const subId of live?.run?.inputs ?? []) {
            const input = String(subId);
            const first = readQueuedInputAnchor(options.govDb, epoch, convId, input);
            if (first !== null) {
              const anchor = readRunFirstRequestId(options.govDb, epoch, convId, first);
              if (anchor) inherited.add(anchor);
              else if (first !== runFirst && listConversationSources(options.govDb, epoch, convId).length) {
                preparedLineageByTask.set(taskId, { ok: false, code: "disclosure_denied", reason: "Missing queued run binding." });
                return { messages: [] };
              }
            }
            for (const id of derivedRequests(options.govDb, "report", epoch, convId, input) ?? []) inherited.add(id);
          }

          // 4. Determine whether this request continues after a tool round OR via `continue` on an earlier failed run.
          const lastNonSystem = messages.findLast((m) => m.role !== "system");
          const needsToolRoundProof = runTurns > 0 || lastNonSystem?.role === "toolResult";

          if (needsToolRoundProof) {
            let prevAssistant: EntryRecord | undefined;
            let cursor: Parameters<typeof runtime.entries>[2] = undefined;
            for (let pageIdx = 0; pageIdx < 8 && !prevAssistant; pageIdx++) {
              const page = await runtime.entries(
                {
                  ...(runFirst !== undefined ? { minEntryId: runFirst as EntryId } : {}),
                  order: "descending",
                },
                64,
                cursor,
                context,
              );
              prevAssistant = page.items.find(
                (entry) =>
                  entry.kind === AssistantEntry.kind &&
                  entry.model?.[0]?.role === "assistant" &&
                  entry.model[0].content.some((block) => block.type === "toolCall"),
              );
              cursor = page.next;
              if (!cursor || page.items.length === 0) break;
            }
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
              }
            }
          }

          preparedLineageByTask.set(taskId, {
            ok: true,
            ...(parentRoundKey ? { parentRoundKey } : {}),
            inheritedRequestIds: [...inherited].sort(),
            ...(runFirst !== undefined ? { firstEntryId: runFirst } : {}),
          });
          if (pending?.task===taskId) return {messages:messages.filter(m=>m.role!=="system").slice(-3)};
          return undefined;
        },

        afterResponse: async (message, runtime, context) => {
          const tooLarge = message.stopReason === "error" && message.errorMessage === "model_provider_http_413";
          if (!tooLarge && (message.stopReason !== "toolUse" ||
              !message.content.some((block) => block.type === "toolCall"))) return undefined;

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

          if (tooLarge) {
            // Durable classifies a leading HTTP 413 before scheduling its single overflow compaction.
            // Only translate the host's reduced status. Never inspect provider text or infer from 400.
            if (verified.binding.purpose === "router") message.errorMessage = "413 model_provider_http_413";
            return;
          }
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
          if (continuation.ready.has(convId)) return {kind:"decline"};
          const ids = new Set<string>();
          const task = await readTaskRecord(undefined, api.taskId, context);
          if (task?.owner !== undefined) {
            const ownerReqId = readTaskFirstRequestId(options.govDb, epoch, convId, String(task.owner));
            if (ownerReqId) {
              ids.add(ownerReqId);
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
              ids.add(runAnchor);
            }
          }
          derivedRequests(options.govDb, "compact", epoch, convId, String(api.taskId), { ids: [...ids], now: nowFn() });
          return undefined;
        },
      }),
    ],
  });

  return {
    extension,
    invalidateContinuations:()=>{modelChangedAt=nowFn();},
    finishContinuation:id=>{continuation.ready.delete(id);},
    isContinuation:(id,task)=>!!continuation.active(id,task),
    continuationPermitted(id,task) {
      const item=continuation.active(id,task);
      return !item || (currentContinuation(item.since) && !listConversationSources(options.govDb,options.getRuntimeEpoch(),id).length);
    },
    claimContinuation(id,task,provider,model,url) {
      const item=continuation.active(id,task);
      if (!item) return true;
      const original=readRequestAuthority(options.govDb,item.request);
      if (item.sent || !currentContinuation(item.since) || !original ||
          original.provider!==provider || original.modelId!==model || original.baseUrl!==url.replace(/\/+$/,"")) return false;
      item.sent=true;
      return true;
    },
    toolAllowed: options.toolAllowed,
    onRequestBound,
    recordResponseMessage,
    resolveRequestLineage,
    recheckActiveRequests,
    isRequestStillAuthorized,
    verifyToolTaskAuthority,
    priorToolCalls: id=>toolRequests.get(id)?.priorCalls,
    toolRequestId: id => toolRequests.get(id)?.request,
    isToolTaskStillAuthorizedSync,
    guardTool,
    guardTools,
    admitInput,
  };
}
