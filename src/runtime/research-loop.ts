import { evidencePool, synthesis, synthesisPrompt } from "./research-synthesis.ts";
import { availableMu, dayAccountIdFor, DEFAULT_DAY_LIMIT_MU, DEFAULT_TASK_LIMIT_MU, formatChargeDay,
  getBudgetAccount, getBudgetPoolBinding, taskAccountIdFor } from "../governance/budget.ts";
import { canonicalJson } from "../governance/canonical.ts";
import type { CognitiveOwner } from "../governance/cognitive-store.ts";
import type { VaultDestination } from "../governance/policy.ts";
import {
  beginResearchStep, finishResearchStep, finishResearchTask, getResearchTask, pauseResearchTask,
  researchBilling, researchCanRun, researchSteps, researchUsage, startResearchTask,
  type ResearchStep, type ResearchTask, type ResearchTerminal,
} from "../governance/research.ts";
import { WORKER_MAX_TURNS } from "./background-workers.ts";
import type { AegisHostRuntime } from "./harness.ts";
import { estimateModelSlotMaximumMu } from "./models.ts";
import type { ResearchExecution } from "./pi-sdk/research-job.ts";
import { parseResearchChoice, researchFingerprint, researchPayload, researchPrompt, type Choice } from "./research-actions.ts";
import { createResearchEvidence } from "./research-evidence.ts";
import { researchWatchdog } from "./watchdog.ts";

export type ResearchServices = {
  host: () => AegisHostRuntime;
  guard: (text: string) => void;
  emit: (owner: CognitiveOwner) => void;
  checkpoint?: (at: "result" | "before-terminal" | "after-terminal") => void;
};

export function running(task: ResearchTask) {
  return task.status === "queued" || task.status === "running";
}

export function researchModel(host: AegisHostRuntime, name: "router" | "worker") {
  const slot = host.config.modelSlots.find(s => s.slotName === name && (s.pool ?? "prod") === "prod");
  if (!slot?.outboundAuthorized) return null;
  const bound = estimateModelSlotMaximumMu({ ...slot, maxTokens: Math.min(slot.maxTokens, 1024) });
  if (bound === null || !Number.isSafeInteger(bound) || bound <= 0) return null;
  return { target: { slotName: name, provider: slot.provider, modelId: slot.modelId, baseUrl: slot.baseUrl },
    maxModels: name === "worker" ? Math.min(16, WORKER_MAX_TURNS) : 16, bound };
}

// Admission is advisory; the original IMMEDIATE reservation is the arbiter
// if simultaneous jobs race for the same remaining daily allowance.
function affordable(host: AegisHostRuntime, task: ResearchTask, bound: number, time: number) {
  const db = host.govDb;
  const pool = getBudgetPoolBinding(db, task.runtimeEpoch, task.ownerTaskId);
  const zone = host.config.zone;
  const day = getBudgetAccount(db, dayAccountIdFor(formatChargeDay(time, zone), zone, "prod", pool?.principal_id));
  const account = getBudgetAccount(db, taskAccountIdFor(task.ownerTaskId));
  return (!pool || pool.pool === "prod") && !day?.frozen && !account?.frozen &&
    bound <= Math.min(researchUsage(db, task).remainingMu, host.config.defaultTaskLimitMu ?? DEFAULT_TASK_LIMIT_MU,
      account ? availableMu(account) : Number.MAX_SAFE_INTEGER,
      day ? availableMu(day) : host.config.defaultDayLimitMu ?? DEFAULT_DAY_LIMIT_MU);
}

type Result = { found?: boolean; reason?: string; tool?: string; choice?: Choice | null };
const observed = (step: ResearchStep) => step.result as Result | null;
function activeChoice(steps: ResearchStep[]) {
  const previous = steps.at(-1);
  return previous?.kind === "model" && previous.status === "succeeded" ? observed(previous)?.choice : undefined;
}

function presentResearchStep(step: ResearchStep) {
  const { action, status, kind, createdAt, updatedAt } = step;
  const purpose = kind === "model" ? "判断证据缺口与下一步" : kind === "local" ? "核对动作和已查范围" :
    action === "search" ? "检索已选知识" : action === "web" ? "读取已授权网页" : "定位获准原文";
  const result = observed(step);
  const observation = status === "started" ? "执行中" : status === "unknown" ? "结果未核清，未自动重发" :
    status === "failed" ? (action === "duplicate" ? "重复动作，未再次执行" : "未取得可用结果") :
    kind === "model" ? (result?.choice?.tool === "finish" ? "建议结束，待宿主核对" : "已取得下一步建议") :
    result?.found ? "已找到可核对的原文" : "未取得新的原文";
  return { step: step.step, kind, action, status, purpose, observation, createdAt, updatedAt };
}

export function researchStepViews(host: AegisHostRuntime, task: ResearchTask, terminal = false) {
  const db = host.govDb;
  return researchSteps(db, task).map(step => {
    const view = presentResearchStep(terminal && step.status === "started" ? { ...step, status: "unknown" } : step);
    return { ...view, billing: step.requestId ? researchBilling(db, step.requestId) : null };
  });
}

function blocked(error: unknown) {
  return error instanceof Error && ["research_evidence_blocked", "research_blocked",
    "research_stale", "research_unauthorized"].includes(error.message);
}

export function createResearchLoop(options: ResearchServices) {
  const { host, guard, emit, checkpoint } = options;
  const now = () => host().config.now?.() ?? Date.now();
  const stop = (task: ResearchTask, status: ResearchTerminal, reason: string) => {
    const db = host().govDb;
    const live = getResearchTask(db, task);
    if (!live || !running(live) && live.status !== "paused") return null;
    let report: unknown;
    if (status === "partial" || status === "completed") {
      try {
        const evidence = createResearchEvidence(host(), live);
        const body = evidence.report(live);
        if (status === "completed" && (!body.checked.length || body.unchecked.length)) {
          status = "partial";
          reason = "missing_source";
        }
        const usage = researchUsage(db, live);
        const answer = (researchSteps(db, live).at(-1)?.result as { answer?: ReturnType<typeof synthesis> } | null)?.answer;
        const valid = answer && [...answer.capabilities, ...answer.limitations].every(id => body.claims.some(c => c.claimId === id));
        report = { ...body, ...(valid ? { answer } : {}), question: live.request.question, reason, steps: researchStepViews(host(), live, true),
          usage: { ...usage, unresolved: usage.unresolved.length } };
        guard(JSON.stringify(report));
      } catch {
        status = "blocked";
        reason = "unauthorized";
        report = undefined;
      }
    }
    checkpoint?.("before-terminal");
    finishResearchTask(db, live, { status, reason, report, now: now() });
    checkpoint?.("after-terminal");
    emit(live);
    return null;
  };

  function stopped(task: ResearchTask, interrupted: boolean) {
    const db = host().govDb;
    const live = getResearchTask(db, task);
    if (!live || !running(live)) return;
    const steps = researchSteps(db, live);
    if (steps.some(s => s.status === "started" || s.status === "unknown") || researchUsage(db, task).unresolved.length) {
      stop(live, "partial", "step_unknown");
    } else if (live.request.deadlineAt <= now()) stop(live, "partial", "deadline");
    else if (!researchCanRun(db, live)) stop(live, "blocked", "unauthorized");
    else if (interrupted && steps.length && live.status === "running") {
      pauseResearchTask(db, live, "interrupted", now());
      emit(live);
    } else stop(live, "failed", "execution_failed");
  }

  const controls = new Map<string, AbortController>();
  const cancel = (task: ResearchTask) => {
    stop(task, "cancelled", "user_cancelled");
    controls.get(task.ownerTaskId)?.abort();
  };

  // One SDK turn = at most one paid decision or one capability. The
  // governance result is durable before the SDK checkpoint is advanced.
  async function advance(task: ResearchTask, execution: ResearchExecution): Promise<number | null> {
    const h = host(), db = h.govDb;
    const { request } = task;
    const evidence = createResearchEvidence(h, task);
    const control = new AbortController();
    const status = () => getResearchTask(db, task);
    const assertActive = (actual: VaultDestination = request.target) => {
      const live = status();
      if (now() >= request.deadlineAt) throw new Error("research_deadline");
      if (!h.isAcceptingCommands || !live || !running(live) || task.piTaskId !== live.piTaskId ||
          task.runtimeEpoch !== h.runtimeEpoch || !researchCanRun(db, live)) throw new Error("research_blocked");
      evidence.check(live, actual);
    };
    let attempt: ResearchStep | undefined;
    try {
      assertActive();
      const active = startResearchTask(db, task, now());
      const steps = researchSteps(db, task);
      const usage = researchUsage(db, task);
      const hash = researchFingerprint(task, request, steps);
      if (execution.cursor > steps.length) return stop(active, "blocked", "input_changed");
      if (steps.some(s => s.status === "unknown" || s.status === "started") || usage.unresolved.length) {
        // Do not turn an unobserved call into either a refund or a retry.
        return stop(active, "partial", "step_unknown");
      }
      if (execution.cursor < steps.length) return steps.length;
      if (active.pauseRequested && steps.length) {
        pauseResearchTask(db, active, "user_paused", now());
        emit(active);
        return null;
      }
      const last = steps.at(-1);
      if (last && last.status === "failed" && observed(last)?.reason === "provider_failure") {
        return stop(active, "failed", "model_unavailable");
      }
      const rounds = steps.filter(s => s.kind !== "model" || s.status === "failed").map(s =>
        ({ action: s.action, result: s.result, useful: s.kind === "tool" && observed(s)?.found === true }));
      if (researchWatchdog(rounds).stalled) return stop(active, "partial", "watchdog");
      if (rounds.length >= 2 && rounds.slice(-2).every(r => !r.useful && r.action !== "duplicate" && r.action !== "decide")) {
        return stop(active, "partial", "no_progress");
      }
      let next = activeChoice(steps);
      if (!steps.length && request.maxTools > 0 && request.materials.length) {
        const long = evidence.modelInput(active).materials.find(m => "excerptTruncated" in m && m.excerptTruncated);
        if (long) {
          const terms = request.question.match(/[a-z][a-z0-9.+_-]*|中断|恢复|安装|依赖|运行环境|限制|兼容|试跑/giu) ?? [];
          if (request.tools.includes("search")) next = { tool: "search",
            query: [...new Set(terms)].join(" ").slice(0, 240) || Array.from(request.question).slice(0, 60).join("") };
          else if (request.tools.includes("locate")) next = { tool: "locate", index: long.index };
        }
      }
      if (next?.tool === "finish") {
        const missing = next.gap || steps.some(s => s.kind === "tool" && !observed(s)?.found);
        return stop(active, missing ? "partial" : "completed", missing ? "missing_source" : "scope_complete");
      }
      if (!request.materials.length && !request.urls.length) return stop(active, "partial", "missing_source");
      const duplicate = next && steps.slice(0, -1).some(s => s.kind === "model" && observed(s)?.choice &&
        canonicalJson(observed(s)!.choice) === canonicalJson(next));
      if (next && (!request.tools.includes(next.tool) ||
          next.tool === "web" && !request.urls[next.index] || next.tool === "locate" && !request.materials[next.index])) {
        return stop(active, "partial", "missing_source");
      }
      const model = researchModel(h, request.target.slotName);
      if (!model || canonicalJson(model.target) !== canonicalJson(request.target)) return stop(active, "blocked", "input_changed");
      if (!next && usage.models >= Math.min(request.maxModels, model.maxModels)) return stop(active, "partial", "model_limit");
      if (next && !duplicate && usage.tools >= request.maxTools) return stop(active, "partial", "tool_limit");
      if (!next && !affordable(h, active, model.bound, now())) return stop(active, "partial", "cost_limit");
      // Validate the complete untrusted envelope before allocating a step.
      // Oversize input does not consume the next model attempt or its hold.
      const body = !next && !request.urls.length ? evidence.report(active) : undefined;
      // Long documents contribute explicitly unverified leads, even though
      // their coverage must remain unchecked in the published report.
      const inputs = next ? undefined : evidence.modelInput(active);
      const pool = body && inputs?.materials.every(s => !s.supplementary || "excerpt" in s)
        ? evidencePool(body.claims, request.question) : [];
      const synthesize = pool.length > 0 && /选型|试跑|引入|可行性|是否值得|是否适合|综合|评估|建议|对比|比较|替代|互补|recommend|evaluate|compare|replace|alternative/iu.test(request.question);
      const payload = next ? "" : synthesize
        ? researchPayload({ question: request.question, evidence: pool.map(({ id, quote, source, limitationOnly, lead }) =>
          ({ id, quote, source, limitationOnly, lead })) }, guard)
        : researchPayload({ question: request.question, ...inputs,
        tools: request.tools, remainingTools: request.maxTools - usage.tools,
        previous: steps.map(s => ({ action: s.action, status: s.status, result: s.result })) }, guard);
      const { reused, step } = beginResearchStep(db, task, {
        step: steps.length + 1, kind: duplicate ? "local" : next ? "tool" : "model",
        action: duplicate ? "duplicate" : next?.tool ?? "decide", inputHash: hash, now: now(),
      });
      if (reused) return stop(active, "partial", "step_unknown");
      attempt = step;
      controls.set(task.ownerTaskId, control);
      emit(active);
      const signal = AbortSignal.any([control.signal, execution.signal,
        AbortSignal.timeout(Math.max(1, Math.min(synthesize ? 90_000 : 45_000, request.deadlineAt - now())))]);
      assertActive();
      if (duplicate) {
        finishResearchStep(db, task, { step: step.step, inputHash: hash, status: "failed",
          result: { reason: "duplicate" }, now: now() });
      } else if (next) {
        const { result, snapshot } = await evidence.execute(active, next, signal);
        assertActive();
        finishResearchStep(db, task, { step: step.step, inputHash: hash, status: "succeeded", result, snapshot, now: now() });
      } else {
        const response = await execution.complete(synthesize ? synthesisPrompt : researchPrompt, payload, signal, assertActive);
        assertActive();
        let answer;
        let raw = response;
        if (synthesize) {
          guard(response);
          try {
            const parsed = JSON.parse(response.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/giu, ""));
            if (parsed?.tool === "finish" && parsed.answer) {
              answer = synthesis(parsed.answer, pool);
              delete parsed.answer;
              raw = JSON.stringify(parsed);
            }
          } catch { /* Normal action validation below fails closed. */ }
        }
        const choice = parseResearchChoice(raw, guard);
        finishResearchStep(db, task, { step: step.step, inputHash: hash, status: choice ? "succeeded" : "failed",
          result: choice ? { choice, ...(answer ? { answer } : {}) } : { reason: "invalid_action" }, now: now() });
      }
      checkpoint?.("result");
      emit(active);
      return step.step;
    } catch (error) {
      const live = status();
      if (!live || !running(live)) return null;
      const unknown = researchUsage(db, live).unresolved.length > 0;
      if (attempt) {
        finishResearchStep(db, task, { step: attempt.step, inputHash: attempt.inputHash,
          status: unknown ? "unknown" : "failed", result: { reason: "provider_failure" }, now: now() });
      }
      if (now() >= request.deadlineAt) return stop(live, "partial", "deadline");
      if (attempt?.action === "web" && error instanceof Error && error.message === "research_evidence_blocked" &&
          researchCanRun(db, live)) return stop(live, "blocked", "evidence_blocked");
      if (blocked(error) || !researchCanRun(db, live)) return stop(live, "blocked", "unauthorized");
      if (unknown || error instanceof Error && error.message === "research_unresolved") return stop(live, "partial", "step_unknown");
      const fault = error instanceof Error ? error.message : "";
      if (["research_cost_limit", "research_model_limit", "research_tool_limit", "research_deadline", "research_capacity"].includes(fault)) {
        return stop(live, "partial", fault.slice("research_".length));
      }
      if (fault === "research_model_unavailable") {
        const model = researchModel(h, request.target.slotName);
        if (model && !affordable(h, live, model.bound, now())) return stop(live, "partial", "cost_limit");
        return stop(live, "failed", "model_unavailable");
      }
      return stop(live, "failed", "execution_failed");
    } finally {
      controls.delete(task.ownerTaskId);
    }
  }
  return { stop, stopped, advance, cancel };
}
