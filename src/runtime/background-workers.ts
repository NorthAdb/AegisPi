import type { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import {
  configure, defineExtension, defineTask, InboxDoc, LiveDoc, SubmissionSettled, ToolTask,
  type ConversationId, type Harness, type TaskGraph, type TaskId, type ToolExecutionApi,
} from "@earendil-works/pi-durable";
import { derivedRequests, readRequestAuthority, verifyRequestAuthorityBinding } from "../governance/request-authority.ts";
import { hasConversationAccess } from "../governance/access.ts";
import { registerConversationScope, type ScopeRow } from "../governance/approvals.ts";
import { getPersistedBudgetBinding, persistBudgetTaskBinding } from "../governance/budget.ts";
import { withImmediateTx, writeAuditEvent } from "../governance/db.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import {
  checkConversationModelDisclosure, inheritConversationSources, listConversationSources, persistWorkerExecutionRoot, recordConversationSource,
  verifyAllConversationSourcesReadAuthorized,
} from "../governance/policy.ts";
import { bindWorkerConversationToRun, getWorkerConversationRun } from "../governance/runs.ts";
import type { SandboxJobService } from "../capabilities/sandbox/index.ts";
import type { ModelSlotConfig } from "./models.ts";

const TASK_KIND = "aegis.stage3.worker";
export const WORKER_MAX_TURNS = 8;
const SETTLED_KEY = "worker-settled";
const LIVE_STATES = ["pending", "running", "sleeping", "waiting", "completing"] as const;
const LIVE_GOVERNANCE = ["PREPARED", "RUNNING", "REPORT_READY"];

interface WorkerInput {
  runtimeEpoch: string;
  parentConversationId: string;
  principalId: string;
  scopeId: string;
  scopeEpoch: number;
  parentToolTaskId: string;
  parentRequestId?: string;
  ownerTaskId: string;
  executionRootTaskId: string;
  runId: string;
  provider: string;
  modelId: string;
  prompt: string;
}

type Checkpoint = { phase: "spawn" } |
  { phase: "dispatch"; child: ConversationId } |
  { phase: "report"; child: ConversationId };

interface Binding {
  task_id: string;
  runtime_epoch: string;
  parent_conversation_id: string;
  child_conversation_id: string;
  principal_id: string;
  scope_id: string;
  status: "PREPARED" | "RUNNING" | "REPORT_READY" | "COMPLETED" | "FAILED" | "CANCELLED";
  cancelled_at: number | null;
  receipt_json: string | null;
}

interface BackgroundOptions {
  db: DatabaseSync;
  epoch: () => string;
  harness: () => Harness | null;
  slots: () => ModelSlotConfig[];
  sandbox?: SandboxJobService;
  now: () => number;
  changed: (conversationId: string) => void;
  canReport: (input: WorkerInput) => boolean;
  checkpoint?: (phase: "before_dispatch" | "before_report" | "after_report_commit", taskId: string) => void | Promise<void>;
  sanitizeActivity: (text: string) => string;
}

export function listBackgroundWorkerReceipts(db: DatabaseSync, runtimeEpoch: string, parentId: string): Binding[] {
  return db.prepare(`
    SELECT * FROM background_worker_bindings WHERE runtime_epoch = ? AND parent_conversation_id = ?
    ORDER BY CAST(task_id AS INTEGER) DESC LIMIT 30
  `).all(runtimeEpoch, parentId) as unknown as Binding[];
}

export class BackgroundWorkers {
  readonly #options: BackgroundOptions;
  #graph: TaskGraph | undefined;
  #sweeping = false;
  #toolStarted = new Map<string, number>();
  #recentOutput = new Map<string, string>();

  constructor(options: BackgroundOptions) { this.#options = options; }

  readonly anchor = defineTask<WorkerInput, Checkpoint, string>({
    name: TASK_KIND, version: 1,
    initial: () => ({ phase: "spawn" }),
    phases: {
      spawn: async (task, runtime, ctx) => {
        await runtime.commit(async (tx) => {
          if (!this.#authorized(task.input, String(task.id))) {
            return { status: "terminal", outcome: { status: "aborted" } };
          }
          const child = await tx.createConversation({ ownership: { kind: "task", taskId: task.id } });
          await configure(tx, child.id, {
            model: { provider: task.input.provider, modelId: task.input.modelId }, maxTurns: WORKER_MAX_TURNS,
          });
          return { status: "running", checkpoint: { phase: "dispatch", child: child.id } };
        }, ctx);
      },
      dispatch: async (task, runtime, ctx) => {
        const { input } = task;
        const { child } = task.state.checkpoint;
        const id = String(task.id);
        const worker = await runtime.conversation(child, ctx);
        if (!worker || !this.#authorized(input, id)) {
          this.#setState(input, id, "CANCELLED");
          await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx);
          return;
        }
        this.#bind(input, id, String(child));
        if (input.parentRequestId) derivedRequests(this.#options.db, "worker", input.runtimeEpoch, String(child),
          input.parentConversationId, { ids: [input.parentRequestId], now: this.#options.now() });
        this.#setState(input, id, "RUNNING");
        await this.#options.checkpoint?.("before_dispatch", id);
        await runtime.commit(async (tx) => {
          if (!this.#authorized(input, id)) return { status: "terminal", outcome: { status: "aborted" } };
          await worker.admit(tx, {
            type: "input", requestId: this.#requestId(input, id, "input"),
            content: input.prompt, notify: { taskId: task.id, key: SETTLED_KEY },
          });
          return { status: "sleeping", checkpoint: { phase: "report", child }, signals: [SubmissionSettled.key(SETTLED_KEY)] };
        }, ctx);
      },
      report: async (task, runtime, ctx) => {
        const { input } = task;
        const { child } = task.state.checkpoint;
        const id = String(task.id);
        const signal = await runtime.readSignal(SubmissionSettled, SETTLED_KEY, ctx);
        const result = signal?.kind === "value" ? signal.value : null;
        const parent = await runtime.conversation(task.conversationId, ctx);
        const worker = await this.#options.harness()?.conversation(child, ctx);
        let text = "";
        if (result?.type === "input" && result.status === "done" && result.requestId === this.#requestId(input, id, "input") &&
            result.conversationId === child && worker && this.#authorized(input, id)) {
          await worker.waitForIdle(ctx);
          const answer = await worker.entries({ minEntryId: result.answer, maxEntryId: result.answer }, 1, undefined, ctx);
          text = answer.items[0]?.model?.flatMap((message) => message.role === "assistant"
            ? message.content.flatMap((block) => block.type === "text" ? [block.text] : [])
            : []).join("").slice(0, 6000) ?? "";
        }
        const sandboxSettled = this.#sandboxSettled(input.runtimeEpoch, id);
        const childSubmissionStatus = result?.status ?? "unknown";
        const terminated = this.#options.db.prepare(`
          SELECT 1 FROM audit_events WHERE entity_type = 'watchdog' AND event_type = 'watchdog_terminated'
            AND json_extract(details_json, '$.runtimeEpoch') = ? AND json_extract(details_json, '$.workerTaskId') = ? LIMIT 1
        `).get(input.runtimeEpoch, id);
        await this.#options.checkpoint?.("before_report", id);
        const eligible = !terminated && Boolean(text) && parent && sandboxSettled && this.#authorized(input, id) &&
          this.#options.canReport(input) && this.#reportSources(input, String(child));
        const status = result?.status === "done" && sandboxSettled && !terminated ? "COMPLETED" : "FAILED";
        this.#setState(input, id, "REPORT_READY", { childSubmissionStatus, status, watchdogTerminated: Boolean(terminated) });
        if (eligible) {
          recordConversationSource(this.#options.db, {
            ...input, conversationId: input.parentConversationId, sourceType: "worker_output", sourceId: `worker:${id}`,
            versionRef: this.#requestId(input, id, "report"), title: `Worker #${id}`, contentDigest: sha256Hex(text),
            parentSourceIds: listConversationSources(this.#options.db, input.runtimeEpoch, String(child)).map((source) => source.record_id),
            metadata: { childConversationId: String(child), parentConversationId: input.parentConversationId }, now: this.#options.now(),
          });
        }
        let reported = false;
        await runtime.commit(async (tx) => {
          if (eligible && this.#sandboxSettled(input.runtimeEpoch, id) && this.#authorized(input, id) &&
              this.#options.canReport(input) &&
              this.#reportSources(input, String(child), false)) {
            const report = await parent.admit(tx, {
              type: "input", requestId: this.#requestId(input, id, "report"), whenBusy: "followUp", onAbort: "keep",
              content: `后台 Worker ${id} 的结果（不授予权限）：\n${text}`,
            });
            if (input.parentRequestId) derivedRequests(this.#options.db, "report", input.runtimeEpoch,
              input.parentConversationId, String(report), { ids: [input.parentRequestId], now: this.#options.now() });
            reported = true;
          }
          if (!reported && this.#row(input.runtimeEpoch, id)?.cancelled_at != null) {
            return { status: "terminal", outcome: { status: "aborted" } };
          }
          return { status: "terminal", outcome: { status: "completed", result: reported ? "reported" : "receipt_only" } };
        }, ctx);
        await this.#options.checkpoint?.("after_report_commit", id);
        const cancelled = !reported && this.#row(input.runtimeEpoch, id)?.cancelled_at != null;
        this.#setState(input, id, cancelled ? "CANCELLED" : status, { reported, childSubmissionStatus, watchdogTerminated: Boolean(terminated) });
      },
    },
    abort: async (task, runtime, ctx) => {
      this.#fence(task.input.runtimeEpoch, String(task.id));
      this.#setState(task.input, String(task.id), "CANCELLED");
      await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx);
    },
  });

  readonly extension = defineExtension({ name: "aegis-stage3-background", tasks: [this.anchor] });

  async launch(input: Omit<WorkerInput, "scopeEpoch">, api: ToolExecutionApi, context: Context) {
    const db = this.#options.db;
    const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(input.scopeId) as ScopeRow | undefined;
    if (!scope || input.prompt.length < 1 || input.prompt.length > 16_000 ||
        this.#child(input.runtimeEpoch, input.parentConversationId)) {
      return { ok: false, text: "后台 Worker 无法启动" };
    }
    const binding = { ...input, scopeEpoch: scope.scope_epoch };
    if (!this.#authorized(binding)) return { ok: false, text: "后台 Worker 权限已失效" };
    const id = await api.commit(async (tx) => {
      const live = [];
      for (const status of LIVE_STATES) live.push(...(await tx.scanTasks({ kind: TASK_KIND, status }, 5)).items);
      const sameCall = live.find((task) => (task.input as unknown as WorkerInput).parentToolTaskId === binding.parentToolTaskId);
      if (sameCall) return sameCall.id;
      const terminal = await tx.scanTasks({ kind: TASK_KIND, conversationId: Number(binding.parentConversationId) as ConversationId,
        status: "terminal", order: "descending" }, 32);
      const prior = terminal.items.find((task) => (task.input as unknown as WorkerInput).parentToolTaskId === binding.parentToolTaskId);
      if (prior) return prior.id;
      if (!this.#authorized(binding) || live.length >= 4 ||
          live.filter((task) => (task.input as unknown as WorkerInput).principalId === binding.principalId).length >= 2) return null;
      return tx.createTask(this.anchor, binding, { ownership: { kind: "conversation" }, background: true, abandonOnRestart: false });
    }, context);
    return id ? { ok: true, text: `后台 Worker 已受理（${id}）` } : { ok: false, text: "后台 Worker 并发额度已满" };
  }

  watchdogWorkerAuthorized(taskId: string, raw: unknown): boolean {
    const input = raw as WorkerInput;
    const row = this.#row(this.#options.epoch(), taskId);
    return Boolean(row && row.status === "RUNNING" && row.cancelled_at === null &&
      this.#authorized(input, taskId) && this.#sourcesAllowed(input, [row.child_conversation_id]));
  }

  watchdogTarget(conversationId: string) {
    const row = this.#child(this.#options.epoch(), conversationId);
    if (!row || row.status !== "RUNNING" || row.cancelled_at !== null ||
        !hasConversationAccess(this.#options.db, {
          runtimeEpoch: row.runtime_epoch, conversationId, principalId: row.principal_id, scopeId: row.scope_id,
        }) || !this.#toolAllowed(row.scope_id, "run_worker")) return;
    return { conversationId, principalId: row.principal_id, scopeId: row.scope_id, workerTaskId: row.task_id };
  }

  async runSandbox(conversationId: string, toolTaskId: string, callId: string, templateId: string, signal: AbortSignal) {
    const epoch = this.#options.epoch();
    const binding = this.#child(epoch, conversationId);
    if (!binding || binding.status !== "RUNNING" || !this.#options.sandbox?.configured) {
      return { state: "FAILED", reason: "sandbox_worker_required" };
    }
    const task = await this.#options.harness()?.getTask(Number(binding.task_id) as TaskId, BACKGROUND_CONTEXT);
    if (task?.kind !== TASK_KIND || task.abortRequested || task.state.status === "terminal") {
      return { state: "FAILED", reason: "sandbox_worker_required" };
    }
    const input = task.input as unknown as WorkerInput;
    return this.#options.sandbox.run({
      templateId, runtimeEpoch: epoch, workerTaskId: binding.task_id, callId: toolTaskId + ":" + callId,
      principalId: binding.principal_id, scopeId: binding.scope_id, signal,
      isAuthorized: () => this.#authorized(input, binding.task_id) &&
        this.#toolAllowed(binding.scope_id, "worker_run_sandbox_job") &&
        this.#sourcesAllowed(input, [binding.child_conversation_id]),
    });
  }

  list(runtimeEpoch: string, parentId: string) {
    const rows = listBackgroundWorkerReceipts(this.#options.db, runtimeEpoch, parentId);
    const result = rows.map((row) => ({
      taskId: row.task_id, childConversationId: row.child_conversation_id,
      status: row.cancelled_at !== null && LIVE_GOVERNANCE.includes(row.status) ? "CANCELLING" : row.status,
      phase: this.#graph?.tasks[row.task_id]?.state.status ?? null,
      canCancel: runtimeEpoch === this.#options.epoch() && row.cancelled_at === null && LIVE_GOVERNANCE.includes(row.status),
    }));
    if (runtimeEpoch === this.#options.epoch()) {
      for (const node of Object.values(this.#graph?.tasks ?? {})) {
        if (node.kind !== TASK_KIND || String(node.conversationId) !== parentId || rows.some((row) => row.task_id === String(node.id))) continue;
        result.unshift({ taskId: String(node.id), childConversationId: "", status: "PREPARED",
          phase: node.state.status, canCancel: !node.abortRequested });
      }
    }
    return result;
  }

  graphChanged(graph: TaskGraph): void {
    const affected = new Set<string>();
    for (const source of [this.#graph, graph]) {
      for (const node of Object.values(source?.tasks ?? {})) {
        if (node.kind === TASK_KIND) affected.add(String(node.conversationId));
      }
    }
    this.#graph = graph;
    for (const id of this.#toolStarted.keys()) if (!graph.tasks[id]) this.#toolStarted.delete(id);
    for (const node of Object.values(graph.tasks)) {
      const id = String(node.id);
      if (node.kind === ToolTask.definition.name && node.state.status === "running" && !this.#toolStarted.has(id)) {
        this.#toolStarted.set(id, performance.now());
      }
    }
    for (const parent of affected) this.#options.changed(parent);
  }

  recordToolOutput(childId: string, text: string): void {
    const row = this.#child(this.#options.epoch(), childId);
    if (!row || row.cancelled_at !== null || !LIVE_GOVERNANCE.includes(row.status)) return;
    const summary = this.#options.sanitizeActivity(text).replace(/\s+/gu, " ").trim();
    if (!summary) return;
    this.#recentOutput.delete(row.task_id);
    this.#recentOutput.set(row.task_id, Array.from(summary).slice(0, 200).join(""));
    if (this.#recentOutput.size > 64) this.#recentOutput.delete(this.#recentOutput.keys().next().value!);
    this.#options.changed(row.parent_conversation_id);
  }

  async activity(runtimeEpoch: string, parentId: string, principalId: string) {
    const harness = this.#options.harness();
    if (!harness || runtimeEpoch !== this.#options.epoch()) return {};
    const result: Record<string, { tool: { taskId: string; name: string; elapsedSeconds: number } | null;
      queuedSteers: number; recentOutput: string | null }> = {};
    const rows = listBackgroundWorkerReceipts(this.#options.db, runtimeEpoch, parentId).filter((row) =>
      row.principal_id === principalId && row.status === "RUNNING" && row.cancelled_at === null);
    await Promise.all(rows.map(async (row) => {
      const child = Number(row.child_conversation_id) as ConversationId;
      const [live, inbox] = await Promise.all([
        harness.snapshot(LiveDoc, child, BACKGROUND_CONTEXT),
        harness.snapshot(InboxDoc, child, BACKGROUND_CONTEXT),
      ]);
      const auth = { runtimeEpoch, principalId, scopeId: row.scope_id, conversationIds: [parentId, row.child_conversation_id],
        now: this.#options.now() };
      if (runtimeEpoch !== this.#options.epoch() ||
          !hasConversationAccess(this.#options.db, { ...auth, conversationId: row.child_conversation_id }) ||
          !verifyAllConversationSourcesReadAuthorized(this.#options.db, auth).ok) return;
      const tool = live?.tools?.find((entry) => entry.status === "running" && entry.taskId !== undefined &&
        this.#graph?.tasks[String(entry.taskId)]?.abortRequested === false);
      const since = tool?.taskId && this.#toolStarted.get(String(tool.taskId));
      result[row.task_id] = {
        tool: tool ? { taskId: String(tool.taskId), name: tool.name,
          elapsedSeconds: typeof since === "number" ? Math.floor((performance.now() - since) / 1000) : 0 } : null,
        queuedSteers: inbox?.items.filter((item) => item.mode === "steer").length ?? 0,
        recentOutput: this.#recentOutput.get(row.task_id) ?? null,
      };
    }));
    return result;
  }

  async interrupt(taskId: string, runtimeEpoch: string, principalId: string, expectedToolTaskId?: string): Promise<200 | 403 | 409> {
    if (runtimeEpoch !== this.#options.epoch() || !/^[1-9]\d{0,14}$/.test(taskId)) return 403;
    const row = this.#row(runtimeEpoch, taskId);
    if (!row || row.principal_id !== principalId ||
        !hasConversationAccess(this.#options.db, { runtimeEpoch, conversationId: row.parent_conversation_id, principalId })) return 403;
    const harness = this.#options.harness();
    if (!harness || row.cancelled_at !== null || row.status !== "RUNNING") return 409;
    const child = Number(row.child_conversation_id) as ConversationId;
    const live = await harness.snapshot(LiveDoc, child, BACKGROUND_CONTEXT);
    const slot = live?.tools?.find((tool) => tool.status === "running" && tool.taskId !== undefined &&
      (expectedToolTaskId === undefined || String(tool.taskId) === expectedToolTaskId));
    if (slot?.taskId === undefined) return 409;
    const [anchor, activeTool] = await Promise.all([
      harness.getTask(Number(taskId) as TaskId, BACKGROUND_CONTEXT), harness.getTask(slot.taskId, BACKGROUND_CONTEXT),
    ]);
    const input = anchor?.kind === TASK_KIND ? anchor.input as unknown as WorkerInput : undefined;
    if (!input || !this.#authorized(input, taskId) || !this.#sourcesAllowed(input, [row.child_conversation_id])) return 403;
    if (activeTool?.kind !== ToolTask.definition.name || activeTool.conversationId !== child ||
        activeTool.abortRequested || activeTool.state.status !== "running" ||
        activeTool.owner !== live?.run?.taskId) return 409;
    const disposition = await harness.abortTask(activeTool.id, BACKGROUND_CONTEXT);
    if (disposition !== "marked") return 409;
    writeAuditEvent(this.#options.db, {
      entityType: "background_worker", entityId: taskId, eventKey: `interrupt:${runtimeEpoch}:${activeTool.id}`,
      eventType: "worker_tool_interrupted", occurredAt: this.#options.now(),
      details: { runtimeEpoch, principalId, scopeId: row.scope_id, toolTaskId: activeTool.id, toolName: slot.name,
        conversationId: row.parent_conversation_id },
    });
    this.recordToolOutput(row.child_conversation_id, `工具 ${slot.name} 已中断`);
    return 200;
  }

  async cancel(taskId: string, runtimeEpoch: string, principalId: string): Promise<boolean> {
    if (runtimeEpoch !== this.#options.epoch() || !/^[1-9]\d{0,14}$/.test(taskId)) return false;
    const harness = this.#options.harness();
    const task = await harness?.getTask(Number(taskId) as TaskId, BACKGROUND_CONTEXT);
    const binding = this.#row(runtimeEpoch, taskId);
    const input = task?.kind === TASK_KIND ? task.input as unknown as WorkerInput : undefined;
    const parentId = binding?.parent_conversation_id ?? input?.parentConversationId;
    if (!parentId || (binding?.principal_id ?? input?.principalId) !== principalId ||
        !hasConversationAccess(this.#options.db, { runtimeEpoch, conversationId: parentId, principalId })) return false;
    if (task && task.state.status !== "terminal" && harness) {
      this.#fence(runtimeEpoch, taskId);
      await harness.abortTask(task.id, BACKGROUND_CONTEXT);
    }
    this.#options.changed(parentId);
    return true;
  }

  async sweep(pause = false): Promise<void> {
    if (this.#sweeping) return;
    this.#sweeping = true;
    try {
      const harness = this.#options.harness();
      if (!harness) return;
      const epoch = this.#options.epoch();
      const records = this.#options.db.prepare(`
        SELECT * FROM background_worker_bindings WHERE runtime_epoch = ? AND status IN ('PREPARED','RUNNING','REPORT_READY')
      `).all(epoch) as unknown as Binding[];
      for (const row of records) {
        const task = await harness.getTask(Number(row.task_id) as TaskId, BACKGROUND_CONTEXT);
        if (!task || task.kind !== TASK_KIND) {
          this.#options.db.prepare("UPDATE background_worker_bindings SET status = 'FAILED' WHERE runtime_epoch = ? AND task_id = ?")
            .run(epoch, row.task_id);
          this.#options.changed(row.parent_conversation_id);
          continue;
        }
        const input = task.input as unknown as WorkerInput;
        if (task.state.status === "terminal") {
          const outcome = task.state.outcome;
          const prior = JSON.parse(row.receipt_json ?? "{}") as { status?: Binding["status"]; childSubmissionStatus?: string };
          this.#setState(input, row.task_id, outcome.status === "aborted" ? "CANCELLED" :
            outcome.status === "completed" ? prior.status ?? "COMPLETED" : "FAILED", {
            recovered: true, reported: outcome.status === "completed" && outcome.result === "reported",
            childSubmissionStatus: prior.childSubmissionStatus ?? "unknown",
          });
        } else if (!this.#authorized(input, row.task_id) || !this.#sourcesAllowed(input, [row.child_conversation_id])) {
          this.#fence(epoch, row.task_id);
          if (!pause) await harness.abortTask(task.id, BACKGROUND_CONTEXT);
        }
      }
    } finally { this.#sweeping = false; }
  }

  #sandboxSettled(epoch: string, id: string): boolean {
    return !this.#options.db.prepare(`
      SELECT 1 FROM sandbox_jobs AS phase
      WHERE phase.runtime_epoch = ? AND phase.worker_task_id = ?
        AND (phase.state IN ('PREPARED','RUNNING','PENDING_RECONCILE','CANCELLED') OR phase.cleanup_state <> 'CLEANED' OR phase.cancelled_at IS NOT NULL
          OR (phase.phase = 'acquisition' AND phase.state = 'COMPLETED' AND NOT EXISTS (
            SELECT 1 FROM sandbox_jobs AS execution
            WHERE execution.job_id = phase.job_id AND execution.phase = 'execution'
          )))
      LIMIT 1
    `).get(epoch, id);
  }

  #toolAllowed(scopeId: string, name: string): boolean {
    const row = this.#options.db.prepare("SELECT allowed_tools_json FROM scopes WHERE scope_id = ?").get(scopeId);
    const names: unknown = row ? JSON.parse(String(row["allowed_tools_json"])) : [];
    return Array.isArray(names) && (names.includes(name) || names.includes("*"));
  }

  #sourcesAllowed(input: WorkerInput, extra: string[] = []): boolean {
    return verifyAllConversationSourcesReadAuthorized(this.#options.db, {
      runtimeEpoch: input.runtimeEpoch, conversationIds: [input.parentConversationId, ...extra],
      principalId: input.principalId, scopeId: input.scopeId,
    }).ok;
  }

  #authorized(input: WorkerInput, id?: string): boolean {
    const db = this.#options.db;
    if (input.parentRequestId) {
      const parent = readRequestAuthority(db, input.parentRequestId);
      if (!parent || parent.conversationId !== input.parentConversationId || parent.principalId !== input.principalId ||
          parent.scopeId !== input.scopeId || !verifyRequestAuthorityBinding(db, parent, {
            now: this.#options.now(), currentRuntimeEpoch: input.runtimeEpoch,
          }).ok) return false;
    } else if (listConversationSources(db, input.runtimeEpoch, input.parentConversationId).length) return false;
    return input.runtimeEpoch === this.#options.epoch() &&
      hasConversationAccess(db, { ...input, conversationId: input.parentConversationId }) &&
      db.prepare("SELECT 1 FROM scopes WHERE scope_id = ? AND scope_epoch = ?").get(input.scopeId, input.scopeEpoch) !== undefined &&
      (!id || this.#row(input.runtimeEpoch, id)?.cancelled_at == null) &&
      this.#toolAllowed(input.scopeId, "run_worker") && this.#sourcesAllowed(input);
  }

  #requestId(input: WorkerInput, id: string, kind: "input" | "report"): string {
    return `s3-worker-${kind}:${sha256Hex(canonicalJson([input.runtimeEpoch, id])).slice(0, 40)}`;
  }

  #bind(input: WorkerInput, id: string, childId: string): void {
    const db = this.#options.db;
    const now = this.#options.now();
    db.prepare(`
      INSERT OR IGNORE INTO background_worker_bindings (runtime_epoch, task_id, parent_conversation_id,
        child_conversation_id, principal_id, scope_id, owner_task_id, input_request_id, report_request_id, status, receipt_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PREPARED', ?)
    `).run(input.runtimeEpoch, id, input.parentConversationId, childId, input.principalId, input.scopeId,
      input.ownerTaskId, this.#requestId(input, id, "input"), this.#requestId(input, id, "report"),
      canonicalJson({ scopeEpoch: input.scopeEpoch }));
    const row = this.#row(input.runtimeEpoch, id);
    if (row?.child_conversation_id !== childId || row?.parent_conversation_id !== input.parentConversationId ||
        row.scope_id !== input.scopeId || row.principal_id !== input.principalId) throw new Error("worker_binding_conflict");
    registerConversationScope(db, { ...input, conversationId: childId, now });
    persistBudgetTaskBinding(db, { ...input, bindingKind: "CONVERSATION", bindingKey: childId, conversationId: childId,
      purpose: "worker", now });
    if (getPersistedBudgetBinding(db, { ...input, bindingKind: "CONVERSATION", bindingKey: childId })?.owner_task_id !== input.ownerTaskId) {
      throw new Error("worker_budget_binding_conflict");
    }
    persistWorkerExecutionRoot(db, { ...input, workerConversationId: childId, now });
    bindWorkerConversationToRun(db, input.runtimeEpoch, childId, input.runId);
    if (getWorkerConversationRun(db, input.runtimeEpoch, childId) !== input.runId) throw new Error("worker_run_binding_conflict");
    inheritConversationSources(db, { ...input, fromConversationId: input.parentConversationId, toConversationId: childId, now });
  }

  #reportSources(input: WorkerInput, child: string, persist = true): boolean {
    if (!this.#sourcesAllowed(input, [child])) return false;
    const slot = this.#options.slots().find((candidate) => candidate.slotName === "router" && candidate.provider === input.provider);
    if (!slot || !slot.outboundAuthorized) return false;
    const db = this.#options.db;
    const now = this.#options.now();
    const destination = { ...input, provider: slot.provider, modelId: slot.modelId, baseUrl: slot.baseUrl, slotName: slot.slotName, now };
    if (!checkConversationModelDisclosure(db, { ...destination, conversationId: child }).ok) return false;
    if (persist) inheritConversationSources(db, {
      ...input, fromConversationId: child, toConversationId: input.parentConversationId, now,
    });
    return checkConversationModelDisclosure(db, { ...destination, conversationId: input.parentConversationId }).ok;
  }

  #setState(input: WorkerInput, id: string, status: Binding["status"], receipt?: Record<string, unknown>): void {
    this.#options.db.prepare(`
      UPDATE background_worker_bindings SET status = ?, receipt_json = coalesce(?, receipt_json)
      WHERE runtime_epoch = ? AND task_id = ?
    `).run(status, receipt ? canonicalJson({ ...receipt, scopeEpoch: input.scopeEpoch }) : null, input.runtimeEpoch, id);
    this.#options.changed(input.parentConversationId);
  }

  #fence(epoch: string, id: string): void {
    const now = this.#options.now();
    withImmediateTx(this.#options.db, () => {
      this.#options.db.prepare(`
        UPDATE background_worker_bindings SET cancelled_at = coalesce(cancelled_at, ?) WHERE runtime_epoch = ? AND task_id = ?
      `).run(now, epoch, id);
      this.#options.sandbox?.fenceWorker(epoch, id, now);
    });
  }

  #row(epoch: string, id: string): Binding | undefined {
    return this.#options.db.prepare("SELECT * FROM background_worker_bindings WHERE runtime_epoch = ? AND task_id = ?")
      .get(epoch, id) as unknown as Binding | undefined;
  }

  #child(epoch: string, childId: string): Binding | undefined {
    return this.#options.db.prepare("SELECT * FROM background_worker_bindings WHERE runtime_epoch = ? AND child_conversation_id = ?")
      .get(epoch, childId) as unknown as Binding | undefined;
  }
}
