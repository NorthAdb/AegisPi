import type { DatabaseSync } from "node:sqlite";
import {
  defineDoc, defineExtension, defineTask, GenerationTask, hook, hookTask, InboxDoc, LiveDoc,
  type AfterToolsDecision, type TaskId,
} from "@earendil-works/pi-durable";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import { writeAuditEvent } from "../governance/db.ts";

// Reserved for a future pure classifier. The watchdog has no model or transport dependency.
export type WatchdogClassifier = (round: Readonly<{ fingerprint: string; consecutive: number }>) => "progress" | "stall";

export const WATCHDOG_STEER = "暂停重复的工具调用。请根据已有结果换一种做法，或直接说明目前的阻碍。";

type Target = { principalId: string; scopeId: string; conversationId: string; workerTaskId?: string };
type Round = { fingerprint: string; progress: number; reset: boolean };
type State = {
  first: number;
  round: number;
  inputs: number[];
  fingerprint: string;
  progress: number;
  consecutive: number;
  steered: boolean;
  termination?: { key: string; generation: number; assistant: number; target: Target };
};

const WatchdogDoc = defineDoc<State>({ kind: "aegis.stage3.watchdog", version: 1, checkpointWhen: () => true, scope: "conversation", history: "latest", fork: "initial", initial: () => ({ first: -1, round: -1, inputs: [], fingerprint: "", progress: 0, consecutive: 0, steered: false }) });

export function createWatchdog(options: {
  db: DatabaseSync;
  epoch: () => string;
  now: () => number;
  target: (conversationId: string) => Target | undefined;
  workerAuthorized: (taskId: string, input: unknown) => boolean;
  checkpoint?: (phase: "before_steer" | "after_steer") => void | Promise<void>;
}) {
  const { db } = options;
  const progress = db.prepare(`
    SELECT (SELECT count(DISTINCT artifact_sha256) FROM managed_file_imports
      WHERE runtime_epoch = ? AND conversation_id = ? AND state = 'INSTALLED')
    + (SELECT count(DISTINCT plan_sha256) FROM sandbox_jobs
      WHERE runtime_epoch = ? AND worker_task_id = ? AND phase = 'execution' AND state = 'COMPLETED') AS count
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

  const inspect = defineTask<Round & { assistant: number }, { phase: "inspect" }, AfterToolsDecision | null>({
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
          const { reset, fingerprint, progress } = task.input;
          const sameInput = sameRun && canonicalJson(inputs) === canonicalJson(doc.inputs);
          const stalled = !queued && !reset && (!sameRun || progress === doc.progress);
          const consecutive = !stalled ? 0 : sameInput && fingerprint === doc.fingerprint ? doc.consecutive + 1 : 1;
          const key = `${options.epoch()}:${generation.id}:${live.turns}:${sameInput && doc.steered ? 2 : 1}`;
          const alreadySteered = sameInput && doc.steered;
          const eligible = consecutive >= 3 && Boolean(target.workerTaskId);
          if (eligible && (!worker || !target.workerTaskId || !options.workerAuthorized(target.workerTaskId, worker.input))) return terminal();
          if (eligible && !alreadySteered) {
            await options.checkpoint?.("before_steer");
            if (!worker || !target.workerTaskId || !options.workerAuthorized(target.workerTaskId, worker.input)) return terminal();
            await conversation.submit(tx, { type: "input", requestId: `s3-watchdog:${key}`,
              content: WATCHDOG_STEER, whenBusy: "steer", whenIdle: "reject" });
            steered = true;
          } else if (consecutive === 3 && !eligible) {
            audit("watchdog_observed", key, target);
          }
          Object.assign(doc, { first, round: live.turns, inputs, fingerprint, progress,
            consecutive: steered ? 0 : consecutive, steered: alreadySteered || steered });
          delete doc.termination;
          if (eligible && alreadySteered) {
            doc.termination = { key, generation: generation.id, assistant: task.input.assistant, target };
            return terminal({ terminate: true });
          }
          return terminal();
        }, context);
        if (steered) await options.checkpoint?.("after_steer");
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
          ? message.content.flatMap((block) => block.type === "toolCall" ? [[block.name, block.arguments]] : [])
          : []) ?? [];
        const outputs = await Promise.all(results.map(async (id) => {
          const entry = await api.entry(id, context);
          return entry?.model?.flatMap((message) => message.role === "toolResult"
            ? [[message.toolName, message.isError, message.isError ? errorFingerprint(entry.data, message.content) : message.content]]
            : []) ?? [];
        }));
        const count = Number(progress.get(epoch, conversationId, epoch, target.workerTaskId ?? "")?.count ?? 0);
        const fingerprint = sha256Hex(canonicalJson([calls, outputs]));
        return { tasks: [hookTask(inspect, { assistant, fingerprint, reset, progress: count })] };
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

function errorFingerprint(data: unknown, content: unknown): unknown {
  const diagnostics = (data as { diagnostics?: Array<{ code?: string }> } | undefined)?.diagnostics ?? [];
  const codes = diagnostics.flatMap(({ code }) => typeof code === "string" ? [code] : []);
  return codes.length ? codes : content;
}
