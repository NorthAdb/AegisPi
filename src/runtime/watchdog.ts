import type { DatabaseSync } from "node:sqlite";
import type { Context } from "@earendil-works/chord/context";
import {
  defineDoc, defineExtension, defineTask, GenerationTask, hook, hookTask, InboxDoc, LiveDoc,
  type AfterToolsDecision, type TaskId,
} from "@earendil-works/pi-durable";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import { getBudgetAccount, getPersistedBudgetBinding, taskAccountIdFor } from "../governance/budget.ts";
import { writeAuditEvent } from "../governance/db.ts";

export const WATCHDOG_STEER = "暂停重复的工具调用。请根据已有结果换一种做法，或直接说明目前的阻碍。";
const BUDGET_STEER = "请总结已有发现与阻碍，并收尾当前任务。";

type Target = { principalId: string; scopeId: string; conversationId: string; workerTaskId?: string };
type Signature = { exact: string; struct: string; isAllError: boolean };
type Summary = { toolName: string; status: "ok" | "error"; reducedErrorCode?: string; summary: string };
type Observation = { fingerprint: string; progress: number; reset: boolean; signature?: Signature; reads?: string[] };
type Round = Observation & { project?: boolean; summary?: Summary[]; preface?: Array<Observation & { inputs: number[] }> };
type Verdict = { action: "continue" | "steer" | "terminate"; hint?: string };
type Intervention = { key: string; target: Target; generation: number };
type Checkpoint = { phase: "inspect" } |
  (Intervention & { phase: "classify"; rounds: Summary[][] }) |
  (Intervention & { phase: "apply"; verdict: Verdict });
export type WatchdogClassifier = (req: Target & { taskId: number; rounds: Summary[][] }, context: Context) => Promise<Verdict>;

const PROJECT_TOOLS = new Set(["read", "edit", "write", "project_test", "managed_find", "managed_read", "managed_create"]);
const READ_TOOLS = new Set(["read", "project_test", "managed_find", "managed_read", "workspace_read_file", "workspace_list_files", "mail_list_recent",
  "mail_read_latest", "github_read_file", "memory_recall", "skill_read_body"]);
const SUMMARY_TOOLS = new Set([...READ_TOOLS, "run_worker", "worker_run_sandbox_job", "memory_save", "tool_search",
  "workspace_write_managed", "todo_create", "todo_complete", "routine_draft_propose", "ask_user_decision", "send_email", "github_write_file"]);
const TARGET_KEYS = new Set(["file", "path", "filePath", "uid", "url", "noteId", "repo", "repoId", "ref", "query", "domain", "mailbox", "subjectContains", "skillId"]);
const VOLATILE = /^(?:timestamp|cursor|offset|page|limit|nonce|request[_-]?id|trace[_-]?id|(?:created|updated|fetched|received|generated)[_-]?at)$/i;

export function stableWatchdogOutput(value: unknown): unknown {
  if (typeof value === "string") {
    if (value.trim().startsWith("{") || value.trim().startsWith("[")) {
      try { return stableWatchdogOutput(JSON.parse(value)); } catch { /* Unstructured tool output. */ }
    }
    return value.replace(/\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)\b/g, "<time>")
      .replace(/\b(?:request|trace)[_-]?id\s*[:=]\s*[\w-]+/gi, "<request-id>").replace(/\s+/g, " ").trim();
  }
  if (Array.isArray(value)) return value.map(stableWatchdogOutput);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !VOLATILE.test(key)).map(([key, item]) => [key, stableWatchdogOutput(item)]));
  return value;
}

export function updateWatchdogReads(previous: string[], reads: string[]) {
  const seen = new Set(previous);
  let explored = false;
  for (const read of new Set(reads)) {
    if (!seen.delete(read)) explored = true;
    seen.add(read);
    if (seen.size > 64) seen.delete(seen.values().next().value!);
  }
  return { explored, seenReads: [...seen] };
}

export function parseWatchdogVerdict(text: string): Verdict {
  const value = JSON.parse(text) as Verdict | null;
  if (!value || !["continue", "steer", "terminate"].includes(value.action) ||
      Object.keys(value).some((key) => key !== "action" && key !== "hint") ||
      (value.hint !== undefined && (typeof value.hint !== "string" || [...value.hint].length > 200))) {
    throw new Error("invalid_watchdog_verdict");
  }
  return value;
}
type State = {
  first: number;
  round: number;
  inputs: number[];
  fingerprint: string;
  progress: number;
  consecutive: number;
  steered: boolean;
  hintPending?: boolean;
  window?: Signature[];
  consecutiveErrors?: number;
  seenReads?: string[];
  classified?: boolean;
  effective?: boolean;
  summaries?: Summary[][];
  termination?: { key: string; generation: number; assistant: number; target: Target };
};

export const WatchdogDoc = defineDoc<State>({ kind: "aegis.stage3.watchdog", version: 1, checkpointWhen: () => true, scope: "conversation", history: "latest", fork: "initial", initial: () => ({ first: -1, round: -1, inputs: [], fingerprint: "", progress: 0, consecutive: 0, steered: false }) });

function observe(previous: Partial<State> | undefined, round: Observation, queued = false) {
  const { reset, fingerprint, progress, reads = [] } = round;
  const signature = round.signature ?? { exact: fingerprint, struct: fingerprint, isAllError: false };
  const durableProgress = progress > (previous?.progress ?? 0);
  const { explored, seenReads } = updateWatchdogReads(previous?.seenReads ?? [], reads);
  const effective = durableProgress || explored || (previous?.effective ?? (previous?.progress ?? 0) > 0);
  const legacyWindow = previous && !previous.window && previous.fingerprint
    ? Array.from({ length: Math.min(2, previous.consecutive ?? 0) }, () =>
      ({ exact: previous.fingerprint!, struct: previous.fingerprint!, isAllError: false })) : [];
  const window = queued || reset || durableProgress ? [] : [...(previous?.window ?? legacyWindow), signature].slice(-6);
  const consecutiveErrors = !queued && !reset && !durableProgress && !explored && signature.isAllError
    ? (previous?.consecutiveErrors ?? 0) + 1 : 0;
  const repeatCount = Math.max(consecutiveErrors, window.filter((item) => item.exact === signature.exact).length,
    window.filter((item) => item.struct === signature.struct).length);
  const consecutive = explored ? 0 : repeatCount;
  return { fingerprint, progress, window, consecutiveErrors, consecutive, seenReads, effective };
}

export function createWatchdog(options: {
  db: DatabaseSync;
  epoch: () => string;
  now: () => number;
  target: (conversationId: string) => Target | undefined;
  workerAuthorized: (taskId: string, input: unknown) => boolean;
  workerMaxTurns: number;
  classify?: WatchdogClassifier;
  checkpoint?: (phase: "before_steer" | "after_steer") => void | Promise<void>;
}) {
  const { db } = options;
  const progress = db.prepare(`
    SELECT (SELECT count(DISTINCT artifact_sha256) FROM managed_file_imports
      WHERE runtime_epoch = $epoch AND conversation_id = $id AND state = 'INSTALLED')
    + (SELECT count(DISTINCT content_digest) FROM conversation_sources
      WHERE runtime_epoch = $epoch AND conversation_id = $id AND source_type = 'native_file')
    + (SELECT count(DISTINCT plan_sha256) FROM sandbox_jobs
      WHERE runtime_epoch = $epoch AND worker_task_id = $worker AND phase = 'execution' AND state = 'COMPLETED')
    + (SELECT coalesce(sum(head_rev), 0) FROM proposals WHERE runtime_epoch = $epoch AND conversation_id = $id AND cancelled = 0)
    + (SELECT count(*) FROM personal_todos WHERE source_runtime_epoch = $epoch AND source_conversation_id = $id)
    + (SELECT coalesce(sum(version), 0) FROM routine_drafts WHERE runtime_epoch = $epoch AND conversation_id = $id)
    + (SELECT count(*) FROM audit_events a JOIN memory_notes n ON n.note_id = json_extract(a.details_json,'$.noteId')
       WHERE a.entity_type = 'memory_save_draft' AND a.event_key = 'approved' AND n.deleted_at IS NULL AND n.quarantined = 0
         AND (json_extract(a.details_json,'$.conversationId') = $id AND json_extract(a.details_json,'$.runtimeEpoch') = $epoch
           OR EXISTS (SELECT 1 FROM audit_events b WHERE b.entity_type = a.entity_type AND b.entity_id = a.entity_id
             AND b.event_key = 'pending' AND json_extract(b.details_json,'$.conversationId') = $id
             AND json_extract(b.details_json,'$.runtimeEpoch') = $epoch))) AS count
  `);
  // All host approval and business-choice parks leave a durable record keyed by the tool task.
  const parked = db.prepare(`
    SELECT 1 FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id AND a.revision = p.head_rev
      WHERE p.runtime_epoch = ? AND p.conversation_id = ? AND p.tool_task_id = ?
        AND (a.decision_key IS NULL OR a.decision_key NOT LIKE 'auto:tier0:%')
    UNION ALL
    SELECT 1 FROM business_decisions WHERE runtime_epoch = ? AND conversation_id = ? AND tool_task_id = ? LIMIT 1
  `);
  function audit(event: string, key: string, target: Target) {
    writeAuditEvent(db, {
      entityType: "watchdog", entityId: key, eventKey: event, eventType: event, occurredAt: options.now(),
      details: { ...target, runtimeEpoch: options.epoch() },
    });
  }

  const inspect = defineTask<Round & { assistant: number }, Checkpoint, AfterToolsDecision | null>({
    name: "aegis.stage3.watchdog-round", version: 1, initial: () => ({ phase: "inspect" }),
    async abort(_task, runtime, context) {
      await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
    },
    phases: {
      inspect: async (task, runtime, context) => {
        const id = task.conversationId;
        const conversation = await runtime.conversation(id, context);
        let steered = false;
        const terminal = (result: AfterToolsDecision | null = null) =>
          ({ status: "terminal", outcome: { status: "completed", result } }) as const;
        await runtime.commit(async (tx) => {
          const generation = task.owner && await tx.task(task.owner);
          const live = (await tx.doc(LiveDoc, id)).run;
          if (!generation || generation.abortRequested || !live || live.taskId !== generation.id || !conversation) return terminal();
          const target = options.target(String(id));
          if (!target) return terminal();
          const worker = target.workerTaskId ? await tx.task(Number(target.workerTaskId) as TaskId) : undefined;
          if (target.workerTaskId && (!worker || worker.abortRequested || worker.state.status === "terminal" || !options.workerAuthorized(target.workerTaskId, worker.input))) return terminal();
          const inbox = await tx.doc(InboxDoc, id);
          const queued = inbox.items.some((item) => item.mode !== "write");
          const inputs: number[] = [];
          for (const input of live.inputs) {
            const submission = await tx.submission(input);
            if (!submission?.requestId?.startsWith("s3-watchdog:")) inputs.push(input);
          }
          const first = live.first ?? inputs[0] ?? task.input.assistant;
          const doc = await tx.doc(WatchdogDoc, id);
          const sameRun = doc.first === first;
          if (sameRun && doc.round >= live.turns) return terminal();
          const { reset, summary = [], preface = [] } = task.input;
          const sameInput = sameRun && canonicalJson(inputs) === canonicalJson(doc.inputs);
          const alreadySteered = sameInput && doc.steered;
          let previous: Partial<State> | undefined = sameInput ? doc : undefined;
          if (!sameRun && !target.workerTaskId) {
            for (const round of preface) {
              previous = canonicalJson(round.inputs) === canonicalJson(inputs) ? observe(previous, round) : undefined;
            }
          }
          const next = observe(previous, task.input, queued);
          const previousConsecutive = previous?.consecutive ?? 0;
          const stalled = next.consecutive >= 3;
          const binding = target.workerTaskId ? getPersistedBudgetBinding(db, {
            runtimeEpoch: options.epoch(), bindingKind: "CONVERSATION", bindingKey: target.conversationId,
          }) : undefined;
          const account = binding ? getBudgetAccount(db, taskAccountIdFor(binding.owner_task_id)) : undefined;
          const budgetGate = !next.effective && !queued && !reset && !alreadySteered &&
            ((account && account.limit_mu > 0 && account.charged_mu * 5 >= account.limit_mu * 3) ||
             live.turns * 5 >= options.workerMaxTurns * 3);
          const key = `${options.epoch()}:${generation.id}:${live.turns}:${alreadySteered ? 2 : 1}`;
          const summaries = options.classify && target.workerTaskId
            ? [...(sameInput ? doc.summaries ?? [] : []), summary].slice(-6) : undefined;
          Object.assign(doc, next, { first, round: live.turns, inputs, summaries,
            steered: alreadySteered, classified: sameRun && doc.classified === true });
          delete doc.termination;
          delete doc.hintPending;
          // A steering submission would change the identity of a delegated run.
          // Give the next request one hint without changing its user inputs.
          if (!target.workerTaskId && task.input.project && stalled) {
            if (alreadySteered) {
              doc.termination = { key, generation: generation.id, assistant: task.input.assistant, target };
              return terminal({ terminate: true });
            }
            audit("watchdog_loop", key, target);
            Object.assign(doc, { steered: true, hintPending: true, consecutive: 0, consecutiveErrors: 0, window: [] });
            return terminal();
          }
          const eligible = (stalled || budgetGate) && target.workerTaskId;
          if (eligible && (!worker || !options.workerAuthorized(eligible, worker.input))) return terminal();
          if (eligible && !alreadySteered) {
            await options.checkpoint?.("before_steer");
            if (!worker || !options.workerAuthorized(eligible, worker.input)) return terminal();
            await conversation.admit(tx, { type: "input", requestId: `s3-watchdog:${key}`,
              content: stalled ? WATCHDOG_STEER : BUDGET_STEER, whenBusy: "steer", whenIdle: "reject" });
            audit(stalled ? (next.consecutiveErrors >= 3 ? "watchdog_errors" : "watchdog_loop") : "watchdog_budget", key, target);
            steered = true;
            Object.assign(doc, { steered: true, consecutive: 0, consecutiveErrors: 0, window: [] });
          } else if (stalled && previousConsecutive < 3 && !eligible) {
            audit("watchdog_observed", key, target);
          }
          if (eligible && alreadySteered) {
            if (options.classify && !doc.classified && summaries && summaries.length >= 4) {
              doc.classified = true;
              return { status: "running", checkpoint: { phase: "classify", key, target, generation: generation.id, rounds: summaries } };
            }
            doc.termination = { key, generation: generation.id, assistant: task.input.assistant, target };
            return terminal({ terminate: true });
          }
          return terminal();
        }, context);
        if (steered) await options.checkpoint?.("after_steer");
      },
      classify: async (task, runtime, context) => {
        const { key, target, rounds, generation } = task.state.checkpoint;
        let verdict: Verdict = { action: "terminate" };
        // Claim before dispatch so a crash during transport cannot retry the classifier.
        const claimed = writeAuditEvent(db, { entityType: "watchdog", entityId: key, eventKey: "classify_claimed",
          eventType: "watchdog_classify_claimed", occurredAt: options.now(), details: target });
        if (claimed && options.classify && !context.abortSignal?.aborted) {
          try { verdict = await options.classify({ ...target, taskId: task.id, rounds }, context); }
          catch { audit("watchdog_classifier_fallback", key, target); }
        }
        await runtime.commit(() => ({ status: "running", checkpoint: { phase: "apply", key, target, generation, verdict } }), context);
      },
      apply: async (task, runtime, context) => {
        const { key, target, generation, verdict } = task.state.checkpoint;
        const id = task.conversationId;
        const conversation = await runtime.conversation(id, context);
        await runtime.commit(async (tx) => {
          let result: AfterToolsDecision | null = null;
          const owner = task.owner && await tx.task(task.owner);
          const live = (await tx.doc(LiveDoc, id)).run;
          const worker = target.workerTaskId ? await tx.task(Number(target.workerTaskId) as TaskId) : undefined;
          const queued = (await tx.doc(InboxDoc, id)).items.some((item) => item.mode !== "write");
          if (conversation && owner && !owner.abortRequested && live?.taskId === generation && !queued &&
              target.workerTaskId && worker && !worker.abortRequested && options.workerAuthorized(target.workerTaskId, worker.input)) {
            const doc = await tx.doc(WatchdogDoc, id);
            if (verdict.action === "terminate") {
              doc.termination = { key, generation, assistant: task.input.assistant, target };
              result = { terminate: true };
            } else {
              Object.assign(doc, { window: [], consecutive: 0, consecutiveErrors: 0 });
              if (verdict.action === "steer") await conversation.admit(tx, { type: "input", requestId: `s3-watchdog:${key}`,
                content: verdict.hint || WATCHDOG_STEER, whenBusy: "steer", whenIdle: "reject" });
            }
          }
          return { status: "terminal", outcome: { status: "completed", result } };
        }, context);
      },
    },
  });

  const receipt = defineTask<{ key: string; target: Target }, { phase: "record" }, null>({
    name: "aegis.stage3.watchdog-receipt", version: 1, initial: () => ({ phase: "record" }),
    async abort(_task, runtime, context) {
      await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
    },
    phases: {
      record: async (task, runtime, context) => {
        audit("watchdog_terminated", task.input.key, task.input.target);
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
      },
    },
  });

  return defineExtension({
    name: "aegis-stage3-watchdog", tasks: [inspect, receipt], hooks: [hook(GenerationTask, {
      beforeRequest: async ({ messages }, api, context) => {
        const last = messages.at(-1);
        if (last?.role !== "toolResult" || !PROJECT_TOOLS.has(last.toolName)) return;
        const state = await api.snapshot(WatchdogDoc, api.conversationId, context);
        if (!state?.hintPending) return;
        const run = (await api.snapshot(LiveDoc, api.conversationId, context))?.run;
        if (!run || run.first !== state.first || run.turns !== state.round ||
            canonicalJson(run.inputs) !== canonicalJson(state.inputs)) return;
        return { messages: [...messages.slice(0, -1), { ...last,
          content: [...last.content, { type: "text" as const, text: WATCHDOG_STEER }] }] };
      },
      afterTools: async (assistant, results, api, context) => {
        const conversationId = String(api.conversationId);
        const target = options.target(conversationId);
        if (!target) return;
        const live = await api.snapshot(LiveDoc, api.conversationId, context);
        const ids = live?.tools?.flatMap((slot) => slot.taskId === undefined ? [] : [slot.taskId]) ?? [];
        const epoch = options.epoch();
        const reset = ids.some((id) => parked.get(epoch, conversationId, String(id), epoch, conversationId, String(id))) ||
          ids.length !== results.length;
        const assistantEntry = await api.entry(assistant, context);
        const calls = assistantEntry?.model?.flatMap((message) => message.role === "assistant"
          ? message.content.filter((block) => block.type === "toolCall") : []) ?? [];
        const outputs = (await Promise.all(results.map(async (id) => {
          const entry = await api.entry(id, context);
          return entry?.model?.flatMap((message) => message.role === "toolResult"
            ? [{ ...message, code: message.isError ? errorFingerprint(entry.data) : undefined }] : []) ?? [];
        }))).flat();
        const byCall = new Map(outputs.map((output) => [output.toolCallId, output]));
        const count = Number(progress.get({ epoch, id: conversationId, worker: target.workerTaskId ?? "" })?.count ?? 0);
        const exact = sha256Hex(canonicalJson([calls.map(({ name, arguments: args }) => [name, args]),
          outputs.map(({ toolName, isError, code, content }) => [toolName, isError, code ?? content])]));
        const structs = [];
        const reads: string[] = [];
        const summary: Summary[] = [];
        for (const call of calls) {
          const output = byCall.get(call.id);
          const targetKeys = Object.keys(call.arguments).filter((key) => TARGET_KEYS.has(key)).sort();
          const target = targetKeys.map((key) => {
            const value = call.arguments[key];
            return [key, key === "query" && typeof value === "string" ? value.trim().replace(/\s+/g, " ") : value];
          });
          structs.push([call.name, target, Object.keys(call.arguments).filter((key) => !VOLATILE.test(key)).sort(),
            output?.isError ?? null, output?.code ?? null]);
          if (output && !output.isError && READ_TOOLS.has(call.name)) {
            reads.push(sha256Hex(canonicalJson([call.name, target, stableWatchdogOutput(output.content)])));
          }
          if (options.classify && output && summary.length < 12) summary.push({
            toolName: SUMMARY_TOOLS.has(call.name) ? call.name : "other_tool",
            status: output.isError ? "error" : "ok", ...(output.code ? { reducedErrorCode: output.code } : {}),
            summary: output.isError ? "Tool returned an error." : "Tool returned a result.",
          });
        }
        const signature = { exact, struct: sha256Hex(canonicalJson(structs)),
          isAllError: outputs.length > 0 && outputs.length === calls.length && outputs.every((output) => output.isError === true) };
        const observation = { fingerprint: exact, reset, progress: count, signature, reads };
        const run = live?.run;
        const project = calls.length > 0 && calls.every(call => PROJECT_TOOLS.has(call.name));
        if (!project && !target.workerTaskId && run?.first !== undefined && run.turns <= 2) {
          // A stall needs three rounds.
          // Persist the first two rounds on the generation task without scheduling a child.
          const inbox = await api.snapshot(InboxDoc, api.conversationId, context);
          await api.memo(`aegis-watchdog:${run.first}:${run.turns}`, {
            ...observation, inputs: [...run.inputs], reset: reset || !!inbox?.items.some((item) => item.mode !== "write"),
          }, context);
          return;
        }
        const preface = [];
        if (!target.workerTaskId && run?.first !== undefined && run.turns === 3) {
          for (const turn of [1, 2]) {
            const prior = await api.memo(`aegis-watchdog:${run.first}:${turn}`, context);
            if (prior) preface.push(prior as Observation & { inputs: number[] });
          }
        }
        return { tasks: [hookTask(inspect, { assistant, ...observation, summary, preface,
          project })] };
      },
      afterRun: async (run, api, context) => {
        if (run.reason !== "terminate") return;
        const decision = (await api.snapshot(WatchdogDoc, api.conversationId, context))?.termination;
        if (decision?.generation !== api.taskId || decision.assistant !== run.answer) return;
        return { tasks: [hookTask(receipt, { key: decision.key, target: decision.target })] };
      },
    })],
  });
}

const ERROR_CODES = new Set(["tool_not_found", "invalid_arguments", "timeout", "access_denied",
  "source_read_revoked", "policy_denied", "invalid_input", "network_error", "not_found", "aborted"]);

function errorFingerprint(data: unknown): string {
  const diagnostics = (data as { diagnostics?: Array<{ code?: string }> } | undefined)?.diagnostics ?? [];
  return diagnostics.find(({ code }) => code && ERROR_CODES.has(code))?.code ?? "tool_error";
}

// Research decisions do not create GenerationTask tool rounds. Replay the
// same durable-progress and three-consecutive-errors rule over host steps.
// No shadow classifier, extra model sends or additional budget are needed.
export function researchWatchdog(rounds: readonly { action: string; result: unknown; useful: boolean }[]) {
  let state: ReturnType<typeof observe> | undefined;
  let progress = 0;
  const seen = new Set<string>();
  for (const round of rounds) {
    const exact = sha256Hex(canonicalJson([round.action, stableWatchdogOutput(round.result)]));
    const gained = round.useful && !seen.has(exact);
    if (gained) { seen.add(exact); progress++; }
    state = observe(state, { reset: false, fingerprint: exact, progress,
      signature: { exact, struct: round.action, isAllError: !gained } });
  }
  return { stalled: (state?.consecutive ?? 0) >= 3, progress };
}
