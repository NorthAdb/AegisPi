import { comparisonScope } from "./research-synthesis.ts";
import { researchPremise } from "../capabilities/cognitive/watch-origins.ts";
import { DEFAULT_TASK_LIMIT_MU } from "../governance/budget.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import type { CognitiveOwner } from "../governance/cognitive-store.ts";
import { createResearchTask, finishResearchTask, getResearchReceipt, getResearchTask, listResearchTasks, pendingResearchTasks,
  requestResearchPause, researchCanRead, researchCanRun, researchUsage, startResearchTask,
  type ResearchKey, type ResearchSource, type ResearchTask } from "../governance/research.ts";
import { vaultPolicyRevision, vaultVersion } from "../governance/vault-ledger.ts";
import { createResearchJobAdapter } from "./pi-sdk/research-job.ts";
import { allowedTools, identifier, integer, only, record, researchIntent, researchKey } from "./research-actions.ts";
import { createResearchEvidence } from "./research-evidence.ts";
import { createResearchLoop, researchStepViews, researchModel, running, type ResearchServices } from "./research-loop.ts";

const hidden = (): never => { throw new Error("research_not_found"); };
const stale = (): never => { throw new Error("research_stale"); };

export function createResearchRuntime(options: ResearchServices) {
  const { host, emit, guard } = options;
  const now = () => host().config.now?.() ?? Date.now();
  const loop = createResearchLoop(options);
  let stopping = false;
  const jobs = createResearchJobAdapter({ host, stopped: loop.stopped, advance(task, execution) {
    if (stopping) {
      loop.stopped(task, true);
      return Promise.resolve(null);
    }
    return loop.advance(task, execution);
  } });
  // A wake coalescer only, not a store of requests, checkpoints or results.
  const live = new Set<string>();
  const records = () => pendingResearchTasks(host().govDb, host().runtimeEpoch);

  function schedule(task: ResearchTask) {
    if (stopping || !running(task) || live.has(task.ownerTaskId)) return;
    live.add(task.ownerTaskId);
    void jobs.schedule(task).then(outcome => {
      if (stopping) return;
      const current = getResearchTask(host().govDb, task);
      if (!current || !running(current)) return;
      if (outcome !== "completed") loop.stopped(current, true);
      // A resume can overlap the old Pi task committing its terminal
      // checkpoint. The next wake must join it, never run a second copy.
    }).catch(() => {
      if (!stopping) loop.stopped(task, false);
    }).finally(() => {
      live.delete(task.ownerTaskId);
      if (!stopping && host().isAcceptingCommands) {
        const latest = getResearchTask(host().govDb, task);
        if (latest && running(latest)) schedule(latest);
      }
    }).catch(() => { /* Reconcile from the host's durable queue on the next kick. */ });
  }

  // Only a trusted host wake can close an inaccessible checkpoint. A
  // denied HTTP lookup or a temporarily unavailable file proves nothing.
  function reconcilePaused(task: ResearchTask) {
    const h = host(), db = h.govDb;
    if (researchCanRead(db, task)) {
      // Refresh the local ledger only; do not contact a model or web source.
      try { createResearchEvidence(h, task).check(task); } catch { /* require durable evidence below */ }
    }
    const current = getResearchTask(db, task);
    if (!current || current.status !== "paused") return;
    const revoked = current.readRevoked ||
      (researchCanRead(db, current) && vaultPolicyRevision(db, current) !== current.policyRevision);
    if (!revoked) {
      const visited = new Set<string>();
      const retired = (id: string, depth: number): boolean => {
        if (depth >= 64 || visited.has(id)) return false;
        visited.add(id);
        const known = vaultVersion(db, current, id);
        return Boolean(known && (!known.current || known.parents.some(parent => retired(parent, depth + 1))));
      };
      if (!current.request.materials.some(raw => retired((raw as ResearchSource).versionId, 0))) return;
    }
    finishResearchTask(db, current, { status: "blocked", reason: revoked ? "unauthorized" : "input_changed", now: now() });
  }

  function kick() {
    if (stopping || !host().isAcceptingCommands) return;
    for (const task of records()) {
      if (task.status === "paused") { reconcilePaused(task); continue; }
      if (!running(task) || live.has(task.ownerTaskId)) continue;
      if (!researchCanRun(host().govDb, task)) { loop.stop(task, "blocked", "unauthorized"); continue; }
      if (task.request.deadlineAt <= now()) { loop.stop(task, "partial", "deadline"); continue; }
      schedule(task);
    }
  }

  function service(owner: CognitiveOwner) {
    const h = host(), db = h.govDb;
    const evidence = createResearchEvidence(h, owner);
    function readable(task: ResearchTask) {
      if (task.runtimeEpoch !== h.runtimeEpoch || task.principalId !== owner.principalId || task.scopeId !== owner.scopeId ||
          task.vaultBinding !== owner.vaultBinding || !researchCanRead(db, task)) return false;
      try { evidence.check(task); return true; } catch { return false; }
    }
    const requireTask = (task: ResearchTask | null) => task && readable(task) ? task : hidden();
    const byKey = (key: ResearchKey) => requireTask(getResearchTask(db, key));
    const summary = (task: ResearchTask) => {
      const { taskId, revision, status, pauseRequested, reason, createdAt, updatedAt } = task;
      const { entry, question, maxTools, maxModels, maxCostMu, deadlineAt } = task.request;
      const usage = researchUsage(db, task);
      return { taskId, revision, status, pauseRequested, reason, entry, question, maxTools, maxModels, maxCostMu, deadlineAt,
        createdAt, updatedAt, usage: { ...usage, unresolved: usage.unresolved.length } };
    };
    function detail(task: ResearchTask) {
      const { itemIds, pages, extraPages, urls, tools, target } = task.request;
      const { provider, modelId, slotName } = target;
      const view = summary(task);
      const steps = researchStepViews(h, task);
      const report = task.report as ReturnType<typeof evidence.report> | null;
      const comparisonClaims = report?.claims?.filter(comparisonScope(view.question)).map(c => c.claimId);
      const watchable = report?.nextChecks?.map((_, index) =>
        !!researchPremise(task.request.question, report, index, task.updatedAt));
      return { ok: true as const, task: { ...view, itemIds, pages, extraPages, urls, tools, provider, modelId, slotName, steps,
        report: task.report ? { ...record(task.report), comparisonClaims, watchable, steps, usage: view.usage } : null } };
    }

    const limits = () => ({ maxTools: 12, maxModels: 16, maxDurationMs: 3_600_000,
      maxCostMu: Math.min(Number.MAX_SAFE_INTEGER, h.config.defaultTaskLimitMu ?? DEFAULT_TASK_LIMIT_MU) });
    function create(input: Record<string, unknown>) {
      const receipt = identifier(input.receipt);
      const intentHash = sha256Hex(canonicalJson(input));
      const existing = getResearchReceipt(db, owner, receipt);
      if (existing) {
        requireTask(existing);
        if (existing.intentHash !== intentHash) throw new Error("research_receipt_conflict");
        return detail(existing);
      }
      const intent = researchIntent(input, limits(), now(), guard);
      if (intent.parent) byKey(intent.parent);
      const model = researchModel(h, intent.slotName);
      if (!model || model.target.provider !== intent.provider || model.target.modelId !== intent.modelId) return stale();
      if (intent.request.maxModels > model.maxModels) throw new Error("research_invalid");
      const { itemIds, pages, extraPages, urls } = intent.request;
      const prepared = evidence.prepare(itemIds, pages, urls, extraPages);
      const task = createResearchTask(db, { ...owner, receipt, intentHash, runtimeEpoch: h.runtimeEpoch,
        parent: intent.parent, snapshots: prepared.snapshots, now: now(),
        request: { ...intent.request, target: model.target, materials: prepared.materials, urls: prepared.urls } });
      emit(owner);
      schedule(task);
      return detail(task);
    }

    return (operation: string, raw: unknown): Record<string, unknown> => {
      const input = record(raw);
      if (stopping || !h.isAcceptingCommands || h.config.egressPolicy?.stage !== 3) throw new Error("research_unavailable");
      switch (operation) {
        case "options": {
          only(input, []);
          const models = (["router", "worker"] as const).flatMap(name => {
            const model = researchModel(h, name);
            if (!model) return [];
            const { slotName, provider, modelId } = model.target;
            return [{ slotName, provider, modelId, maxModels: model.maxModels, reserveMu: model.bound }];
          });
          return { ok: true, models, tools: allowedTools, limits: limits() };
        }
        case "list": {
          only(input, ["limit", "after"]);
          const limit = input.limit === undefined ? 100 : integer(input.limit, 1, 100);
          const batchSize = Math.min(limit + 1, 32);
          // Anchor only on a currently readable record. A removed cursor
          // is not permission to fetch an arbitrary offset into history.
          let cursor = input.after === undefined ? undefined : byKey(researchKey(input.after));
          const tasks: ReturnType<typeof summary>[] = [];
          for (;;) {
            const batch = listResearchTasks(db, owner, batchSize, cursor);
            for (const task of batch) {
              if (!readable(task)) continue;
              if (tasks.length === limit) {
                const { taskId, revision } = tasks[limit - 1]!;
                return { ok: true, tasks, next: { taskId, revision } };
              }
              tasks.push(summary(task));
            }
            if (batch.length < batchSize) return { ok: true, tasks, next: null };
            cursor = batch.at(-1);
          }
        }
        case "create": return create(input);
        case "receipt":
          only(input, ["receipt"]);
          return detail(requireTask(getResearchReceipt(db, owner, identifier(input.receipt))));
        case "locate": {
          only(input, ["taskId", "revision", "claimId", "index"]);
          const task = byKey(researchKey({ taskId: input.taskId, revision: input.revision }));
          if (typeof input.claimId !== "string" || !/^[a-f0-9]{64}$/u.test(input.claimId)) return hidden();
          const index = integer(input.index, 0, 127);
          try { return { ok: true, ...evidence.locate(task, input.claimId, index) }; } catch { return hidden(); }
        }
        case "detail": return detail(byKey(researchKey(input)));
        case "cancel": {
          const task = byKey(researchKey(input));
          if (running(task) || task.status === "paused") loop.cancel(task);
          return detail(byKey(task));
        }
        case "pause": {
          const task = byKey(researchKey(input));
          if (task.status !== "running" && task.status !== "paused") return stale();
          const result = requestResearchPause(db, task, now());
          emit(owner);
          return detail(result);
        }
        case "resume": {
          const task = byKey(researchKey(input));
          if (task.status === "running") return detail(task);
          if (task.status !== "paused") return stale();
          if (task.request.deadlineAt <= now()) loop.stop(task, "partial", "deadline");
          else {
            try {
              evidence.check(task, task.request.target);
              if (!researchCanRun(db, task)) throw new Error("research_blocked");
              const started = startResearchTask(db, task, now());
              emit(owner);
              schedule(started);
            } catch { loop.stop(task, "blocked", "unauthorized"); }
          }
          return detail(byKey(task));
        }
        default: return hidden();
      }
    };
  }
  return { task: jobs.task, service, kick, stop: () => { stopping = true; } };
}
