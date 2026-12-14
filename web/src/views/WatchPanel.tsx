import { Button } from "@earendil-works/elanor-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { subscribeAppEvents } from "../client/events";
import { watchApi, watchError, type WatchDetail, type WatchDraft, type WatchList, type WatchPage,
  type WatchSummary } from "../client/watch";
import { condition, localTime, outcomeOf, scopeOf } from "./WatchLabels";
import { WatchHistory } from "./WatchHistory";

export type WatchTarget = "list" | { watchId: string };
export type WatchNavigation = {
  target?: WatchTarget;
  onTarget: (target?: WatchTarget) => void;
  onDraft: (draft: WatchDraft) => void;
  onUnavailable: (watchId: string) => void;
  refreshBudget: () => Promise<void>;
};

function useWatchPage(target: WatchTarget, suspended: boolean, after?: string, before?: number) {
  const [snapshot, setSnapshot] = useState<WatchPage | WatchList>();
  const [issue, setIssue] = useState("");
  const [disconnected, setDisconnected] = useState(false);
  const reload = useRef<() => void>(() => {});
  const refresh = useCallback(() => reload.current(), []);
  const deny = useCallback(() => {
    setSnapshot(undefined);
    setIssue("无法重新定位原文，正在核对当前访问范围。");
    reload.current();
  }, []);
  useLayoutEffect(() => {
    setIssue("");
    setSnapshot(undefined);
    if (suspended) return;
    let retired = false;
    let request: AbortController | undefined;
    let timer: number | undefined;
    const stop = () => {
      window.clearTimeout(timer);
      request?.abort();
    };
    const read = async () => {
      stop();
      if (retired || document.hidden || !navigator.onLine) return;
      request = new AbortController();
      const { signal } = request;
      let delay = 5000;
      try {
        const { data } = target === "list" ? await watchApi.list(after, signal)
          : await watchApi.detail(target.watchId, before, signal);
        if (signal.aborted) return;
        if (!data.ok) {
          setSnapshot(undefined);
          setIssue(watchError(data.error));
          return;
        }
        setIssue("");
        setSnapshot(data);
        if ("watch" in data && data.watch.latest?.status === "running") delay = 1500;
      } catch {
        if (signal.aborted) return;
        setSnapshot(undefined);
        setIssue("未收到本机服务的回应。暂时无法判断进度，正在重新连接。");
      }
      // Only re-read authorized host state. Never start a check from a
      // render, a timer, an SSE callback or a reconnection.
      timer = window.setTimeout(read, delay);
    };
    const clear = () => { stop(); setSnapshot(undefined); };
    const reconnect = () => {
      clear();
      if (!navigator.onLine) setIssue("浏览器离线，已收起旧记录。恢复连接后将重新核对。");
      else void read();
    };
    reload.current = () => void read();
    const hints = subscribeAppEvents(["watch_updated", "wiki_proposal_updated", "cognitive_snapshot",
      "research_updated"], reload.current);
    const opened = subscribeAppEvents(["open"], () => { setDisconnected(false); reconnect(); });
    const lost = subscribeAppEvents(["error"], () => { setDisconnected(true); reconnect(); });
    document.addEventListener("visibilitychange", reconnect);
    window.addEventListener("pageshow", reconnect);
    window.addEventListener("pagehide", clear);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", reconnect);
    reconnect();
    return () => {
      retired = true;
      stop();
      reload.current = () => {};
      hints(); opened(); lost();
      document.removeEventListener("visibilitychange", reconnect);
      window.removeEventListener("pageshow", reconnect);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", reconnect);
    };
  }, [target, after, before, suspended]);
  return { snapshot: suspended ? undefined : snapshot, issue, disconnected, deny, refresh };
}

function State({ watch }: { watch: WatchSummary }) {
  const last = watch.latest;
  const pending = last && last.ruleVersion !== watch.ruleVersion && (
    condition(last.rule) !== condition(watch.rule) || scopeOf(last.rule) !== scopeOf(watch.rule));
  const label = pending ? "当前规则尚未检查" : outcomeOf(last);
  return <span className="research-actions" role="status">
    {!watch.active && <span className="research-tag" data-state="cancelled">已取消</span>}
    <span className="research-tag" data-watch-state={pending ? "changed" : last?.outcome ?? last?.status ?? "new"}>
      {label}
    </span>
    {(watch.needsRecheck || last?.notified) && <span className="research-warning">需要复验</span>}
    {watch.decision.state === "edited" && <span className="research-warning">原页已手改</span>}
    {watch.decision.state === "missing" && <span className="research-warning">原始证据缺失</span>}
  </span>;
}

function WatchHeader({ watch, onDraft, refresh }: {
  watch: WatchDetail; onDraft: WatchNavigation["onDraft"]; refresh: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [checking, setChecking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef(new Set<string>());
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Cancel is independent of the in-flight check. A delayed HTTP reply
  // cannot overwrite a newer rule or re-enable an already cancelled watch.
  const perform = async (op: "cancel" | "check") => {
    if (pending.current.has(op) || pending.current.has("cancel")) return;
    pending.current.add(op);
    const update = op === "cancel" ? setCancelling : setChecking;
    update(true);
    setMessage("");
    try {
      const { data } = op === "cancel" ? await watchApi.cancel(watch) : await watchApi.check(watch, crypto.randomUUID());
      if (mounted.current && !data.ok) setMessage(watchError(data.error));
    } catch {
      if (mounted.current) setMessage("未确认操作结果，正在重新读取本机记录。请先核对历史，不要重复提交。");
    } finally {
      pending.current.delete(op);
      if (mounted.current) {
        update(false);
        if (op === "cancel") setConfirm(false);
        refresh();
      }
    }
  };
  const last = watch.latest;
  return <div className="watch-header">
    <State watch={watch} />
    <h2 className="research-question">{scopeOf(watch.rule)}</h2>
    <p>{condition(watch.rule)} <span className="research-note">· 规则 {watch.ruleVersion}</span></p>
    {watch.lastCheckedAt !== null && <p className="research-note">最近检查 {localTime(watch.lastCheckedAt)}
      {last?.notified ? " · 已生成复查待办" : ""}</p>}
    {watch.active ? <>
      {watch.nextCheckAt !== null && <p className="research-note">下次计划 {localTime(watch.nextCheckAt)}（本地时间）</p>}
      {!last && <p className="research-note">尚未读取网页。首次有效检查只建立基线，不提醒。</p>}
      {(watch.needsRecheck || last?.notified) && <p className="research-caution">请对照当时的依据重新核实。这条提示不代表原结论已失效。</p>}
      {!watch.canRevise && <p className="research-note">暂不能继续检查或修改。请核对来源、模型和访问授权，仍可取消关注。</p>}
      {watch.canRevise && !watch.canCheck && last?.status !== "running" &&
        <p className="research-note">未到检查间隔。修改判定条件后可以主动复查一次。</p>}
      <div className="research-actions">
        <Button hierarchy="primary" data-action="watch-check" disabled={!watch.canCheck || checking || cancelling ||
          last?.status === "running" || confirm} onClick={() => void perform("check")}>
          {checking ? "等待回执…" : last ? "主动复查" : "检查并建基线"}
        </Button>
        <Button hierarchy="tertiary" className="btn-framed" data-action="watch-revise"
          disabled={!watch.canRevise || cancelling || confirm}
          onClick={() => onDraft({ kind: "revision", watchId: watch.watchId, ruleVersion: watch.ruleVersion })}>
          修改条件
        </Button>
        {!confirm && <Button hierarchy="tertiary" data-action="watch-cancel" onClick={() => setConfirm(true)}>取消关注</Button>}
      </div>
      {confirm && <div className="research-caution">
        <p>停止后不再检查。保留已有历史、待办和实际费用，确定取消吗？</p>
        <div className="research-actions">
          <Button hierarchy="tertiary" disabled={cancelling} onClick={() => setConfirm(false)}>继续关注</Button>
          <Button hierarchy="tertiary" className="btn-danger-solid" data-action="watch-confirm-cancel"
            disabled={cancelling} onClick={() => void perform("cancel")}>确认取消</Button>
        </div>
      </div>}
      {message && <p role="alert" className="research-caution">{message}</p>}
    </> : <p className="research-note">已停止检查。以下是历史记录，不代表仍在监测。</p>}
  </div>;
}

export function WatchPanel({ navigation, settingsOpen }: { navigation: WatchNavigation; settingsOpen: boolean }) {
  const { target = "list", onTarget, onDraft, onUnavailable, refreshBudget } = navigation;
  const [listCursors, setListCursors] = useState<string[]>([]);
  const [historyCursors, setHistoryCursors] = useState<number[]>([]);
  const selected = target === "list" ? undefined : target.watchId;
  const after = selected ? undefined : listCursors.at(-1);
  const before = selected ? historyCursors.at(-1) : undefined;
  const { issue, snapshot, disconnected, deny, refresh } = useWatchPage(target, settingsOpen, after, before);
  const detail = snapshot && "watch" in snapshot && snapshot.watch.watchId === selected ? snapshot : undefined;
  const list = snapshot && "watches" in snapshot && !selected ? snapshot : undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef<string | undefined>(undefined);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const bills = detail ? JSON.stringify(detail.watch.latest?.cost) : list && JSON.stringify(list.watches.map(w => w.latest?.cost));
  useEffect(() => {
    if (bills !== undefined) void refreshBudget().catch(() => {});
  }, [bills, refreshBudget]);
  useLayoutEffect(() => {
    if (issue && selected) onUnavailable(selected);
  }, [issue, selected, onUnavailable]);
  useLayoutEffect(() => {
    if (!selected || selected !== last.current) setHistoryCursors([]);
    if (selected && selected !== last.current) {
      setListCursors([]);
      last.current = undefined;
    }
    heading.current?.focus();
  }, [target, selected]);
  useEffect(() => {
    if (!list || !last.current) return;
    rows.current.get(last.current)?.focus();
    last.current = undefined;
  }, [list]);
  const back = () => {
    if (selected) return onTarget("list");
    onTarget();
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>("[data-action=open-watch]")?.focus());
  };

  return <section data-view-panel="workspace" data-watch-panel className="governance-page custom-scroll">
    <div className="governance-content research-content">
      <header className="research-row governance-heading">
        <Button hierarchy="tertiary" className="btn-framed" data-action="watch-back" onClick={back}>
          ← {selected ? "关注列表" : "工作台"}</Button>
        <h1 ref={heading} tabIndex={-1} className="research-grow">{selected ? "复查详情" : "关注与复查"}</h1>
        <Button hierarchy="tertiary" data-action="watch-refresh" onClick={refresh}>刷新</Button>
      </header>
      {issue ? <p className="research-caution" role="alert">{issue}</p> :
        !snapshot && <p role="status">核对本机记录…</p>}
      {disconnected && snapshot && <p className="research-note" role="status">实时连接已中断，当前显示本机服务最近一次返回的记录。</p>}
      {list && (list.watches.length ? (
        <ul className="research-list">
          {list.watches.map(watch => <li key={watch.watchId}>
            <button type="button" data-watch-origin={watch.originKind} data-watch-row={watch.active ? "active" : "cancelled"}
              ref={(node) => { if (node) rows.current.set(watch.watchId, node); else rows.current.delete(watch.watchId); }}
              onClick={() => { last.current = watch.watchId; onTarget({ watchId: watch.watchId }); }}>
              <State watch={watch} />
              <strong>{scopeOf(watch.rule)} · {condition(watch.rule)}</strong>
              <span className="research-note">{watch.originKind === "wiki" ? "已采纳结论" : "研究待复验"} · 关注编号 {watch.watchId.slice(-8)}</span>
              <span className="research-note">规则 {watch.ruleVersion} · 创建于 {localTime(watch.createdAt)}
                {watch.lastCheckedAt !== null && " · 最近检查 " + localTime(watch.lastCheckedAt)}</span>
            </button>
          </li>)}
        </ul>
      ) : <div data-watch-empty>
        <h2>{after ? "本页没有可查看的关注" : "暂无可查看的关注"}</h2>
        <p>从「等你处理」里已采纳的提案选择结论，或在研究报告中选择待复验项。</p>
        <p className="research-note">只有确认关注后，才会按你的条件检查指定网页。</p>
      </div>)}
      {detail && <article className="research-task" data-watch-detail={detail.watch.active ? "active" : "cancelled"}>
        <WatchHeader key={detail.watch.watchId + ":" + detail.watch.ruleVersion + ":" + detail.watch.active}
          watch={detail.watch} onDraft={onDraft} refresh={refresh} />
        <WatchHistory watch={detail.watch} history={detail.history} onDenied={deny} />
      </article>}
      {(list?.next || (after && (list || issue))) && <nav className="research-actions" aria-label="关注翻页">
        {after && <Button hierarchy="tertiary" onClick={() => setListCursors([])}>回首页</Button>}
        {after && list && <Button hierarchy="tertiary" onClick={() => setListCursors(listCursors.slice(0, -1))}>上一页</Button>}
        {list?.next && <Button hierarchy="tertiary" onClick={() => setListCursors([...listCursors, list.next!])}>下一页</Button>}
      </nav>}
      {(detail?.next || (before && (detail || issue))) && <nav className="research-actions" aria-label="历史翻页">
        {before && <Button hierarchy="tertiary" onClick={() => setHistoryCursors([])}>最新记录</Button>}
        {before && detail && <Button hierarchy="tertiary" onClick={() => setHistoryCursors(historyCursors.slice(0, -1))}>较新记录</Button>}
        {detail?.next && <Button hierarchy="tertiary" onClick={() => setHistoryCursors([...historyCursors, detail.next!])}>较早记录</Button>}
      </nav>}
    </div>
  </section>;
}
