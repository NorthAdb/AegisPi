import { Button } from "@earendil-works/elanor-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { subscribeAppEvents } from "../client/events";
import { researchApi, researchError, taskRef, type ResearchAction, type ResearchDetail, type ResearchSummary,
  type TaskRef } from "../client/research";
import { ResearchReport } from "./ResearchReport";
import type { WatchDraft } from "../client/watch";

export type ResearchNavigation = {
  target?: TaskRef | "list";
  onTarget: (target?: TaskRef | "list") => void;
  onRevise: (task: TaskRef) => void;
  onUnavailable: (task: TaskRef) => void;
  onWatch: (draft: WatchDraft) => void;
  refreshBudget: () => Promise<void>;
};
type Snapshot = { tasks: ResearchSummary[]; next: TaskRef | null; task?: never } |
  { task: ResearchDetail; tasks?: never; next?: never };
const states = {
  queued: "排队中", running: "研究中", paused: "已暂停", completed: "已完成", partial: "部分结果",
  blocked: "已阻断", cancelled: "已取消", failed: "执行失败",
};
const reasons: Record<string, string> = {
  capacity: "已达安全输入上限", scope_complete: "已查完约定范围", missing_source: "缺少可用来源", step_unknown: "上一次调用结果未核清，不自动重发",
  watchdog: "看门狗已停止调度", deadline: "已到截止时间", model_limit: "模型调用次数已用完",
  tool_limit: "工具次数已用完", cost_limit: "剩余额度不足", no_progress: "没有取得新证据",
  invalid_action: "无法采用下一步建议", unauthorized: "权限不足", input_changed: "来源或配置已变化",
  model_unavailable: "目标模型不可用", execution_failed: "步骤执行失败", user_cancelled: "已按要求取消",
  user_paused: "已按要求暂停", interrupted: "本机服务中断，等待核对检查点",
};
const stepStates = { started: "进行中", succeeded: "已完成", failed: "失败", unknown: "结果未核清" };
const stepKinds = { model: "模型", tool: "工具", local: "本机" };
const toolNames = { search: "限域检索", locate: "原文定位", web: "指定网页" };
const time = (ts: number) => new Date(ts).toLocaleString("zh-CN", { hour12: false });
const money = (mu: number) => mu.toLocaleString("zh-CN");
const id = (row: TaskRef) => row.taskId + ":" + row.revision;
const active = (row: ResearchSummary) => row.status === "running" || row.status === "queued";

// The shared SSE connection only invalidates. Every screen is a scoped host
// snapshot, including after BFCache, reconnects, service restarts and controls.
function useSnapshot(target: ResearchNavigation["target"], suspended: boolean, after?: TaskRef) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [streamLost, setStreamLost] = useState(false);
  const [reload, setReload] = useState(0);
  const invalidate = useRef<() => void>(() => {});
  const refresh = useCallback(() => setReload((value) => value + 1), []);
  const deny = useCallback(() => {
    invalidate.current();
    setError(researchError());
  }, []);
  useLayoutEffect(() => {
    setSnapshot(undefined);
    setError("");
    if (!target || suspended) return;
    let stopped = false;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    const clear = () => {
      window.clearTimeout(timer);
      controller?.abort();
      setSnapshot(undefined);
    };
    invalidate.current = () => { stopped = true; clear(); };
    const read = async () => {
      window.clearTimeout(timer);
      controller?.abort();
      if (stopped || document.hidden || !navigator.onLine) return;
      controller = new AbortController();
      const { signal } = controller;
      let delay = 5000;
      try {
        const { data } = target === "list" ? await researchApi.list(after, signal) : await researchApi.detail(target, signal);
        if (signal.aborted) return;
        if (!data.ok) {
          stopped = true;
          setSnapshot(undefined);
          setError(researchError(data.error));
          return;
        }
        setError("");
        setSnapshot(data);
        if ("task" in data && active(data.task)) delay = 1500;
      } catch {
        if (signal.aborted) return;
        setSnapshot(undefined);
        setError("未收到本机服务的回应。暂时无法判断任务是否在继续，正在重新连接。");
      }
      timer = window.setTimeout(read, delay);
    };
    const reconnect = () => {
      if (stopped) return;
      clear();
      if (!navigator.onLine) {
        setError("浏览器已离线。任务不会因断线而取消，恢复连接后将重新核对进度。");
      } else if (!document.hidden) void read();
    };
    const stopChanges = subscribeAppEvents(["research_updated", "cognitive_snapshot"], () => { void read(); });
    const stopOpen = subscribeAppEvents(["open"], () => { setStreamLost(false); reconnect(); });
    const stopLost = subscribeAppEvents(["error"], () => { setStreamLost(true); reconnect(); });
    document.addEventListener("visibilitychange", reconnect);
    window.addEventListener("pageshow", reconnect);
    window.addEventListener("pagehide", clear);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", reconnect);
    reconnect();
    return () => {
      stopped = true;
      controller?.abort();
      window.clearTimeout(timer);
      stopChanges(); stopOpen(); stopLost();
      document.removeEventListener("visibilitychange", reconnect);
      window.removeEventListener("pageshow", reconnect);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", reconnect);
    };
  }, [target, suspended, reload, after]);
  return { snapshot: suspended ? undefined : snapshot, error, streamLost, refresh, deny };
}

export function ResearchPanel({ navigation, settingsOpen }: {
  navigation: ResearchNavigation; settingsOpen: boolean;
}) {
  const { target, onTarget, onRevise, onUnavailable, refreshBudget } = navigation;
  // Remember only in-memory cursors, never the rows from previous pages.
  // Going back must consult the host again, even if the list just loaded.
  const [cursors, setCursors] = useState<TaskRef[]>([]);
  const after = target === "list" ? cursors.at(-1) : undefined;
  const { snapshot, error, streamLost, refresh, deny } = useSnapshot(target, settingsOpen, after);
  // These are only invalidation hints. Never add task costs to the sidebar:
  // its production-day pool includes work outside the visible task or page.
  const billing = snapshot && (snapshot.task ? [snapshot.task] : snapshot.tasks).map(({ usage }) =>
    [usage.settledMu, usage.heldMu, usage.conservativeMu, usage.unresolved].join(":")).join("|");
  useEffect(() => {
    if (billing !== undefined) void refreshBudget().catch(() => {});
  }, [billing, refreshBudget]);
  // The editor is a portal outside this panel. Retire its inherited data
  // before painting the unavailable state, never an unrelated new draft.
  useLayoutEffect(() => {
    if (error && target && target !== "list") onUnavailable(target);
  }, [error, target, onUnavailable]);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const last = useRef<string | undefined>(undefined);
  const action = useRef<AbortController | undefined>(undefined);
  const task = target && target !== "list" && snapshot?.task && id(snapshot.task) === id(target) ? snapshot.task : undefined;
  const tasks = target === "list" ? snapshot?.tasks : undefined;
  const next = target === "list" ? snapshot?.next : undefined;
  const showPage = (trail: TaskRef[]) => {
    last.current = undefined;
    setCursors(trail);
    heading.current?.focus();
  };
  useEffect(() => {
    if (target && target !== "list" && id(target) !== last.current) {
      // Opening a newly submitted revision starts a new navigation history.
      last.current = undefined;
      setCursors((trail) => trail.length ? [] : trail);
    }
    heading.current?.focus();
    setPending(false);
    setMessage("");
    return () => { action.current?.abort(); action.current = undefined; };
  }, [target]);
  useEffect(() => {
    if (!tasks || !last.current) return;
    rows.current.get(last.current)?.focus();
    last.current = undefined;
  }, [tasks]);
  const control = async (operation: ResearchAction) => {
    if (!task || action.current) return;
    const request = new AbortController();
    action.current = request;
    setPending(true);
    setMessage("");
    try {
      const { data } = await researchApi.control(task, operation);
      if (request.signal.aborted) return;
      if (!data.ok) setMessage(researchError(data.error));
    } catch {
      if (!request.signal.aborted) setMessage("操作回执未确认。已请求最新状态，请先核对再操作。");
    } finally {
      if (!request.signal.aborted) {
        action.current = undefined;
        setPending(false);
        refresh();
      }
    }
  };
  const back = () => {
    if (target !== "list") return onTarget("list");
    onTarget();
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>("[data-action=open-research]")?.focus());
  };
  return (
    <section data-view-panel="workspace" className="governance-page custom-scroll" data-research-panel>
      <div className="governance-content research-content">
        <header className="research-row governance-heading">
          <Button hierarchy="tertiary" className="btn-framed" data-action="research-back" onClick={back}>
            ← {target === "list" ? "工作台" : "任务列表"}</Button>
          <h1 ref={heading} tabIndex={-1} className="research-grow">{target === "list" ? "研究任务" : "研究详情"}</h1>
          <Button hierarchy="tertiary" data-action="research-refresh" disabled={pending} onClick={refresh}>刷新</Button>
        </header>
        {message && <p role="status" className="research-caution">{message}</p>}
        {error ? <p role="alert" className="research-caution">{error}</p> :
          !task && !tasks && <p role="status">正在核对本机记录…</p>}
        {streamLost && snapshot && <p className="research-note" role="status">实时连接已中断，当前为本机服务最近一次返回的记录。</p>}
        {tasks && (tasks.length ? (
          <ul className="research-list">
            {tasks.map((row) => <li key={id(row)}>
              <button type="button" ref={(node) => { if (node) rows.current.set(id(row), node); else rows.current.delete(id(row)); }}
                data-research-row={row.status} onClick={() => { last.current = id(row); onTarget(taskRef(row)); }}>
                <span className="research-row">
                  <span className="research-tag" data-state={row.status}>{states[row.status]}</span>
                  <span className="research-note">修订 {row.revision} · {time(row.updatedAt)}</span>
                </span>
                <strong>{row.question}</strong>
                <span className="research-note">已结算 {money(row.usage.settledMu)} · 剩余 {money(row.usage.remainingMu)} 微美元</span>
              </button>
            </li>)}
          </ul>
        ) : <p data-research-empty>{after ? "本页暂无可查看的研究。" :
          "暂无可查看的研究。可在对话中委托研究，或从「等你处理」选择已归档资料。"}</p>)}
        {target === "list" && (next || (after && (tasks || error))) && (
          <nav className="research-actions" aria-label="研究任务翻页">
            {after && (error || cursors.length > 1) && (
              <Button hierarchy="tertiary" data-action="research-first" onClick={() => showPage([])}>返回首页</Button>
            )}
            {after && tasks && (
              <Button hierarchy="tertiary" className="btn-framed" data-action="research-prev"
                onClick={() => showPage(cursors.slice(0, -1))}>上一页</Button>
            )}
            {next && (
              <Button hierarchy="tertiary" className="btn-framed" data-action="research-next"
                onClick={() => showPage([...cursors, taskRef(next)])}>下一页</Button>
            )}
          </nav>
        )}
        {task && <TaskView key={id(task)} task={task} pending={pending} onControl={control} onRevise={onRevise} onWatch={navigation.onWatch} onDenied={deny} />}
      </div>
    </section>
  );
}

function chargeLabel({ state, actualMu, upperMu, corrected }: NonNullable<ResearchDetail["steps"][number]["billing"]>) {
  if (state === "RELEASED") return "已释放，计费 0";
  if (state === "SETTLED" && actualMu !== null) return "已结算 " + money(actualMu);
  if (state === "CHARGED_BOUND") {
    return corrected && actualMu !== null ? "已校正 " + money(actualMu) : "保守计费 " + money(upperMu);
  }
  return (state === "HELD" ? "预留 " : "计费上界 ") + money(upperMu);
}

function TaskView({ task, pending, onControl, onRevise, onWatch, onDenied }: {
  onWatch: ResearchNavigation["onWatch"];
  task: ResearchDetail;
  pending: boolean;
  onControl: (action: ResearchAction) => void;
  onRevise: (task: TaskRef) => void;
  onDenied: () => void;
}) {
  const { status, reason, usage, steps, report } = task;
  const current = steps.find((step) => step.status === "started") ?? steps.at(-1);
  const terminal = !active(task) && status !== "paused";
  const [confirmCancel, setConfirmCancel] = useState(false);
  return (
    <article data-research-status={status} className="research-task">
      <div>
        <div className="research-actions" role="status">
          <span className="research-tag" data-state={status}>{states[status]}</span>
          <span className="research-note">修订 {task.revision} · {task.entry === "selection" ? "选中资料" : "对话委托"}</span>
        </div>
        <h2 className="research-question">{task.question}</h2>
        {reason && <p className={status === "completed" ? "research-note" : "research-warning"} data-research-reason>
          {reasons[reason] ?? "本轮已停止，请核对执行记录。"}
        </p>}
        {status === "running" && task.pauseRequested && <p role="status">已请求暂停，等待当前步骤结束并保存进度。</p>}
        {active(task) && current && <p data-research-current>{stepStates[current.status]} · {current.purpose || stepKinds[current.kind]}</p>}
        {!terminal && <p className="research-note">{status === "paused"
          ? "恢复时重新核对权限、版本、剩余额度和原截止时间，不重置已用额度。"
          : "关闭浏览器不取消任务。本机服务运行时可继续，停机期间不执行。"}</p>}
      </div>
      <div className="research-meter" data-research-usage>
        <span>已结算 <strong>{money(usage.settledMu)}</strong></span>
        <span>预留 {money(usage.heldMu)}</span>
        <span>保守计费 {money(usage.conservativeMu)}</span>
        <span>剩余 <strong>{money(usage.remainingMu)}</strong> 微美元</span>
        {usage.unresolved > 0 && <span className="research-warning">未核清 {usage.unresolved} 项</span>}
      </div>
      {!terminal && (
        <div className="research-actions">
          {status === "running" && <Button hierarchy="primary" data-action="pause-research" disabled={pending || task.pauseRequested}
            onClick={() => void onControl("pause")}>{task.pauseRequested ? "等待暂停" : "暂停"}</Button>}
          {status === "paused" && <Button hierarchy="primary" data-action="resume-research" disabled={pending}
            onClick={() => void onControl("resume")}>核对并恢复</Button>}
          {!confirmCancel ? <Button hierarchy="tertiary" data-action="cancel-research" disabled={pending}
            onClick={() => setConfirmCancel(true)}>取消研究</Button> :
            <>
              <p className="research-warning">取消后不再调度，已发生的费用仍记账。</p>
              <Button hierarchy="tertiary" className="btn-danger-solid" data-action="confirm-cancel-research"
                disabled={pending} onClick={() => void onControl("cancel")}>确认取消</Button>
              <Button hierarchy="tertiary" disabled={pending} onClick={() => setConfirmCancel(false)}>返回</Button>
            </>}
        </div>
      )}
      {report && <ResearchReport task={task} report={report} onDenied={onDenied}
        onWatch={status === "completed" || status === "partial"
          ? (gapIndex) => onWatch({ kind: "research", ...taskRef(task), gapIndex }) : undefined} />}
      <details data-research-steps open={!terminal}>
        <summary>执行记录 · 模型 {usage.models}/{task.maxModels} 次，工具 {usage.tools}/{task.maxTools} 次</summary>
        {steps.length === 0 ? <p className="research-note">尚无已记录的步骤。</p> :
          <ol>{steps.map((step) => <li key={step.step}>
            <div className="research-actions"><strong>{step.step}. {stepKinds[step.kind]} · {step.purpose}</strong>
              <span className="research-note">{stepStates[step.status]} · {time(step.updatedAt)}</span>
            </div>
            <p>{step.observation}</p>
            {step.billing && <p className="research-note">{chargeLabel(step.billing)} 微美元</p>}
          </li>)}</ol>}
      </details>
      <details data-research-scope>
        <summary>范围与费用 · 上限 {money(task.maxCostMu)} 微美元</summary>
        <dl className="research-summary">
          <div><dt>模型</dt><dd>{task.slotName} · {task.provider} / {task.modelId}</dd></div>
          <div><dt>工具</dt><dd>{task.tools.map((tool) => toolNames[tool]).join("、") || "关闭"}</dd></div>
          <div><dt>直接读取</dt><dd>{[...task.itemIds, ...task.pages].join("、") || "无"}</dd></div>
          <div><dt>按需补查</dt><dd>{task.extraPages.join("、") || "无"}</dd></div>
          <div><dt>联网</dt><dd>{task.urls.join("\n") || "关闭"}</dd></div>
          <div><dt>截止</dt><dd>{time(task.deadlineAt)}（本地时间）</dd></div>
          <div><dt>未核清</dt><dd>{usage.unresolved} 项 · 未核清的调用不会自动重发</dd></div>
        </dl>
      </details>
      {terminal && <div className="research-actions">
        <Button hierarchy="tertiary" className="btn-framed" data-action="revise-research"
          onClick={() => onRevise(taskRef(task))}>新建修订</Button>
        <p className="research-note">只能从最新终态新建修订。查看旧报告时，请先回列表核对。</p>
        <p className="research-note">补充材料或调整额度需重新确认。研究报告不会生成待审提案。</p>
      </div>}
    </article>
  );
}
