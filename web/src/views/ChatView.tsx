import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  api,
  extractPlainMessageText,
  formatMicroUsd,
  type ConversationItem,
  type ConversationSnapshot,
  type ConversationRunSummaryView,
  type MemoryModelContext,
} from "../client/api";
import { InlineApprovalCard, statusBadgeTone } from "../components/InlineApprovalCard";
import { InlineDecisionCard } from "../components/InlineDecisionCard";
import { InlineRoutineDraftCard } from "../components/InlineRoutineDraftCard";
import { ChatMarkdown } from "../components/ChatMarkdown";

import { Button, Composer, TextArea } from "@earendil-works/elanor-react";
import { ActivityPanel, ActivityTicker, chatTurns, TOOL_LABELS } from "../components/ChatActivity";

const WORKER_STATUS: Record<string, string> = {
  PREPARED: "准备中", RUNNING: "运行中", REPORT_READY: "待回流", COMPLETED: "已完成",
  FAILED: "失败", CANCELLED: "已取消", CANCELLING: "取消中",
};
const WORKER_PHASE: Record<string, string> = {
  pending: "待调度", running: "执行步骤", sleeping: "等待回执", waiting: "等待子任务", completing: "收束中",
};
const STEP_LABELS: Record<string, string> = { DONE: "已完成", FAILED: "失败", UNKNOWN: "待核对" };

interface ChatViewProps {
  principalId: string;
  activeRuntimeEpoch: string;
  conversations: ConversationItem[];
  selectedConversationId: string | null;
  draft: string;
  onDraftChange: (content: string, expected?: string) => void;
  onCreateConversation: (draft?: string) => Promise<void>;
  onOpenMemory: () => void;
  onOpenConnectors?: () => void;
  onOpenModelSettings?: () => void;
  onOpenAuditLog?: (target: { runId: string }) => void;
  runTarget?: { runId?: string; triggerId?: string };
  onGlobalRefresh: () => Promise<void>;
}

export const ChatView: React.FC<ChatViewProps> = ({
  principalId,
  activeRuntimeEpoch,
  conversations,
  selectedConversationId,
  draft: chatInput,
  onDraftChange: setChatInput,
  onCreateConversation,
  onOpenMemory,
  onOpenConnectors,
  onOpenModelSettings,
  onOpenAuditLog,
  runTarget,
  onGlobalRefresh,
}) => {
  const [snapshot, setSnapshot] = useState<ConversationSnapshot | null>(null);
  const [sseStatus, setSseStatus] = useState("未连接");
  const [streamCursor, setStreamCursor] = useState<string>("");
  const [chatFeedback, setChatFeedback] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [memoryContext, setMemoryContext] = useState<MemoryModelContext | null>(null);
  const [sending, setSending] = useState(false);
  const [steer, setSteer] = useState(false);
  const [pendingControl, setPendingControl] = useState(false);
  const continueKey = useRef<string | undefined>(undefined);
  const [savingThinking, setSavingThinking] = useState(false);
  const foreground = snapshot?.isActiveEpoch ? snapshot.foreground : undefined;
  const background = snapshot?.backgroundWorkers ?? [];
  const inFlight = useRef(false);
  const chatStream = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const [activityTurn, setActivityTurn] = useState<number>();
  const turns = useMemo(() => chatTurns(snapshot), [snapshot]);
  const focusedActivity = turns.find((turn) => turn.id === activityTurn);
  const model = snapshot?.thinking?.model;
  const usage = [...(snapshot?.messages ?? [])].reverse().find((message) => message.usage)?.usage;
  const totalInput = usage ? usage.input + usage.cacheRead + usage.cacheWrite : 0;
  const modelUsage = usage?.modelId === model?.modelId ? usage : undefined;
  const contextUsed = modelUsage ? totalInput + modelUsage.output : undefined;
  const settledMu = snapshot?.budgetReservations.reduce((sum, item) => sum + (item.actual_mu ?? 0), 0);
  const keepComposerFocus = (event: React.PointerEvent<HTMLElement>) => {
    if (document.activeElement === composerInput.current &&
      (event.target as HTMLElement).closest("button")) event.preventDefault();
  };
  const [showLatest, setShowLatest] = useState(false);
  const selectedScope = conversations.find((c) => c.conversationId === selectedConversationId)?.scopeId;
  const modelTest = selectedScope?.startsWith("scope:model-test:") ?? false;
  const lastUserIndex = snapshot?.messages.map((message) => message.role).lastIndexOf("user") ?? -1;
  const lastUser = snapshot?.messages[lastUserIndex];
  const lastCommandTime = Math.max(0, ...(snapshot?.chatCommands.map((command) => command.createdAt) ?? []));
  const lastDenial = snapshot?.budgetDenials.at(-1);
  const blocked = lastDenial && lastDenial.occurredAt >= lastCommandTime &&
    !snapshot?.messages.slice(lastUserIndex + 1).some((item) => item.role === "assistant" && extractPlainMessageText(item.content).trim());
  const disclosureBlocked = blocked && ["disclosure_denied", "source_read_revoked"].includes(lastDenial.code);
  const finishedReservations = snapshot?.budgetReservations
    .filter((item) => item.state !== "HELD").map((item) => item.request_id).join(",");

  // Responsive narrow-screen drawers (<1024px)
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [desktopInspectorOpen, setDesktopInspectorOpen] = useState(false);
  const [inspectorRunId, setInspectorRunId] = useState<string>();
  const runs = snapshot?.runs ?? [];
  const focusedRunId = runTarget?.runId ?? (runTarget?.triggerId
    ? runs.filter((run) => run.triggerId === runTarget.triggerId).at(-1)?.runId : undefined);
  const inspectedRun = runs.find((run) => run.runId === (inspectorRunId ?? focusedRunId)) ?? runs[0];
  const focusedReceipt = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    if (!focusedRunId || !focusedReceipt.current) return;
    focusedReceipt.current.open = true;
    focusedReceipt.current.scrollIntoView({ block: "nearest" });
  }, [focusedRunId, runs.some((run) => run.runId === focusedRunId)]);

  const selectionGenRef = useRef(0);
  const esRef = useRef<EventSource | null>(null);
  const lastSeqRef = useRef(0);
  const streamInstanceRef = useRef<string | null>(null);
  const partialHistoryRef = useRef<string[]>([]);

  const closeStream = () => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
  };

  const loadSnapshotAndStream = async (convId: string, epoch: string) => {
    const myGen = ++selectionGenRef.current;
    closeStream();
    // Immediately clear old cards and stale partials on conversation switch
    setSnapshot(null);
    setChatFeedback(null);
    setChatError(null);
    setSseStatus("加载快照...");
    lastSeqRef.current = 0;
    streamInstanceRef.current = null;
    partialHistoryRef.current = [];

    const snapRes = await api.getSnapshot(convId, epoch).catch(() => null);
    if (selectionGenRef.current !== myGen) return;
    if (!snapRes) {
      setSseStatus("无法连接本机，请重试。");
      setChatError("无法加载会话。连接恢复后可点「刷新快照」。");
      return;
    }
    if (snapRes.status !== 200 || !snapRes.data?.conversationId) {
      setSseStatus(`快照不可用 (${snapRes.status})`);
      return;
    }

    const snap = snapRes.data;
    setSnapshot(snap);
    streamInstanceRef.current = snap.streamInstanceId ?? null;
    lastSeqRef.current = snap.seq ?? 0;
    setStreamCursor(snap.cursor ?? "");

    const openSse = (cursorParam: string) => {
      if (selectionGenRef.current !== myGen) return;
      closeStream();
      const qs = new URLSearchParams();
      if (epoch) qs.set("epoch", epoch);
      if (cursorParam) qs.set("cursor", cursorParam);
      const es = new EventSource(`/api/conversations/${encodeURIComponent(convId)}/events?${qs.toString()}`);
      esRef.current = es;
      setSseStatus("正在连接…");
      es.onopen = () => {
        if (selectionGenRef.current === myGen) setSseStatus("已连接");
      };

      const handleUpdateEvent = (ev: MessageEvent) => {
        if (selectionGenRef.current !== myGen) return;
        try {
          const parsed = JSON.parse(ev.data) as { snapshot?: ConversationSnapshot };
          const incoming = parsed.snapshot;
          if (!incoming) return;
          const incSeq = incoming.seq ?? 0;
          const incStream = incoming.streamInstanceId ?? null;
          if (streamInstanceRef.current && incStream && incStream !== streamInstanceRef.current) {
            // Stream instance rotated -> resync authoritative snapshot
            void loadSnapshotAndStream(convId, epoch);
            return;
          }
          if (incSeq > 0 && lastSeqRef.current > 0 && incSeq > lastSeqRef.current + 1) {
            // Sequence gap -> resync authoritative snapshot and replace stale partial
            void loadSnapshotAndStream(convId, epoch);
            return;
          }
          if (incSeq > 0 && incSeq <= lastSeqRef.current) {
            return;
          }
          lastSeqRef.current = incSeq;
          streamInstanceRef.current = incStream;
          setStreamCursor(incoming.cursor ?? "");
          if (incoming.livePartial?.text) {
            const prev = partialHistoryRef.current[partialHistoryRef.current.length - 1];
            if (prev !== incoming.livePartial.text) {
              partialHistoryRef.current.push(incoming.livePartial.text);
            }
          }
          setSnapshot(incoming);
        } catch {
          // ignore malformed frame
        }
      };

      es.addEventListener("snapshot", handleUpdateEvent);
      es.addEventListener("delta", handleUpdateEvent);
      es.addEventListener("partial", handleUpdateEvent);
      es.addEventListener("resync", () => {
        if (selectionGenRef.current !== myGen) return;
        setSseStatus("SSE 重同步中...");
        void loadSnapshotAndStream(convId, epoch);
      });
      es.onerror = () => {
        if (selectionGenRef.current !== myGen) return;
        setSseStatus("SSE 断线重连中...");
      };
    };

    openSse(snap.cursor ?? "");
  };

  useEffect(() => {
    if (!selectedConversationId) {
      closeStream();
      setSnapshot(null);
      return;
    }
    const conv = conversations.find((c) => c.conversationId === selectedConversationId);
    const epoch = conv?.runtimeEpoch ?? activeRuntimeEpoch;
    void loadSnapshotAndStream(selectedConversationId, epoch);
    return () => {
      selectionGenRef.current += 1;
      closeStream();
    };
  }, [selectedConversationId, activeRuntimeEpoch]);

  useEffect(() => {
    let active = true;
    void api.getMemoryModelContext().then(({ data }) => {
      if (active) setMemoryContext(data);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useLayoutEffect(() => {
    const stream = chatStream.current;
    if (stream && followLatest.current) stream.scrollTop = stream.scrollHeight;
  }, [snapshot]);

  useEffect(() => {
    if (finishedReservations) void onGlobalRefresh().catch(() => {});
  }, [finishedReservations, onGlobalRefresh]);

  useEffect(() => { setSteer(false); }, [selectedConversationId, foreground?.running]);
  useEffect(() => { continueKey.current = undefined; }, [selectedConversationId]);

  const control = async (action: "abort" | "continue" | "cancel", taskId?: string) => {
    if (!selectedConversationId || !snapshot?.isActiveEpoch || pendingControl) return;
    setPendingControl(true);
    setChatError(null);
    try {
      if (action === "continue") continueKey.current ??= crypto.randomUUID();
      const result = action === "cancel" && taskId
        ? await api.cancelWorker(taskId, snapshot.runtimeEpoch)
        : await api.controlForeground(selectedConversationId, action === "continue" ? "continue" : "abort", snapshot.runtimeEpoch, continueKey.current);
      if (!result.data.ok) setChatError(result.status === 403 ? "当前会话的操作权限已失效。" : "操作未受理，请刷新后重试。");
      else if (action === "continue") continueKey.current = undefined;
    } catch {
      setChatError("本机连接中断，请刷新后确认运行状态。");
    } finally { setPendingControl(false); }
  };

  const handleSend = async () => {
    const content = chatInput.trim();
    if (!content || !selectedConversationId || inFlight.current) return;
    inFlight.current = true;
    const epoch = snapshot?.runtimeEpoch ?? activeRuntimeEpoch;
    setSending(true);
    setChatFeedback(null);
    setChatError(null);
    const whenBusy = foreground?.running && steer ? "steer" : undefined;
    const storageKey = `aegispi:v2:chat:${principalId}:${epoch}:${selectedConversationId}${whenBusy ? ":steer" : ""}`;
    let chatKey = "";
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const p = JSON.parse(saved) as { key?: string; content?: string };
        if (p.key && p.content === content) chatKey = p.key;
      }
    } catch {
      // ignore
    }
    if (!chatKey) {
      chatKey = `ui2-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
      try {
        sessionStorage.setItem(storageKey, JSON.stringify({ key: chatKey, content }));
      } catch {
        // ignore
      }
    }
    try {
      const res = await api.sendChat(selectedConversationId, {
        content,
        chatKey,
        runtimeEpoch: epoch,
        whenBusy,
      });
      if (res.data.ok) {
        try {
          sessionStorage.removeItem(storageKey);
        } catch {
          // ignore
        }
        setChatInput("", chatInput);
        setChatFeedback(res.data.uiStatusLabel ?? "已提交");
        void onGlobalRefresh().catch(() => {});
      } else {
        setChatError(res.status === 401 ? "登录已失效，请重新登录后重试。" :
          `提交失败：${res.data.message ?? "本机暂时无法受理，请重试。"}`);
      }
    } catch {
      setChatError("提交结果待确认。请检查本机连接，再用同一条消息重试。");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const renderWorkerQueue = () => (
      <div className="p-3 border-t border-slate-200 bg-slate-50/90">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-semibold text-slate-600">后台 Worker 队列</span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">
            {(snapshot?.workerTasks.length ?? 0) + background.length} 项
          </span>
        </div>
        <div className="space-y-1.5 max-h-36 overflow-y-auto custom-scroll">
          {background.map((worker) => (
            <div key={worker.taskId} data-worker-id={worker.taskId} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2 text-[11px]">
              <div>
                <span className="font-semibold">Worker #{worker.taskId}</span>
                <span className="ml-2 text-slate-600">{WORKER_STATUS[worker.status] ?? worker.status}</span>
                {worker.phase && worker.status === "RUNNING" && WORKER_PHASE[worker.phase] && (
                  <span className="ml-2 text-slate-500">{WORKER_PHASE[worker.phase]}</span>
                )}
              </div>
              {worker.canCancel && snapshot?.isActiveEpoch && (
                <button type="button" disabled={pendingControl} onClick={() => void control("cancel", worker.taskId)}
                  className="min-h-8 rounded px-2 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">取消</button>
              )}
            </div>
          ))}
          {(snapshot?.workerTasks ?? []).length + background.length === 0 ? (
            <div className="text-[11px] text-slate-400">当前无后台 Worker</div>
          ) : (
            (snapshot?.workerTasks ?? []).map((w) => (
              <div key={w.workerConversationId} className="p-2 rounded-lg bg-white border border-slate-200 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-slate-800">Worker #{w.workerConversationId}</span>
                  <span className={`px-1.5 py-0.5 rounded text-[10px] border ${statusBadgeTone(w.status)}`}>
                    {w.status}
                  </span>
                </div>
                {w.summary && <div className="text-slate-500 mt-1 line-clamp-2">{w.summary}</div>}
              </div>
            ))
          )}
        </div>
      </div>
  );

  const renderRunDetails = (run: ConversationRunSummaryView) => (
    <div className="space-y-1">
      <div>模型请求 {run.cost.attributed ? run.modelRequestsCount : "待核对"} · 工具调用 {run.toolCallsCount}</div>
      {run.waitMs > 0 && <div>等待答复 {(run.waitMs / 1000).toFixed(1)} 秒</div>}
      {run.steps.length > 0 && (
        <details>
          <summary className="cursor-pointer">本次工具步骤</summary>
          <ul className="mt-1 space-y-1">{run.steps.map((step) => (
            <li key={step.callId}>{TOOL_LABELS[step.name] ?? step.name} · {STEP_LABELS[step.status]}</li>
          ))}</ul>
        </details>
      )}
      {run.artifacts.length > 0 && <div>产物 {run.artifacts.join("、")}</div>}
      {run.actions.map((action) => {
        const approval = snapshot?.proposals.find((item) => item.proposalId === action.proposalId);
        return <div key={action.proposalId}>审批 {action.approvalState} · {approval?.uiStatusLabel ?? action.effectState ?? "等待提交"}</div>;
      })}
    </div>
  );

  const renderInspectorContent = () => (
    <div className="flex flex-col h-full">
      <div className="h-12 px-4 border-b border-slate-200 flex items-center justify-between shrink-0">
        <span className="text-xs font-semibold text-slate-800">Pi Durable 检查点与轨迹</span>
        <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">commit(tx)</span>
      </div>
      <div data-inspector-body className="flex-1 overflow-y-auto custom-scroll p-4 space-y-4 text-xs">
        {inspectedRun && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2" data-inspected-run={inspectedRun.runId}>
            <label className="flex flex-wrap gap-2 items-center">
              本轮运行
              <select className="max-w-full rounded border border-slate-300 bg-white" value={inspectedRun.runId}
                onChange={(event) => setInspectorRunId(event.target.value)}>
                {runs.map((run) => <option key={run.runId} value={run.runId}>{new Date(run.startedAt).toLocaleString()} · {run.status}</option>)}
              </select>
            </label>
            {renderRunDetails(inspectedRun)}
          </div>
        )}
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
          <div className="flex justify-between">
            <span className="text-slate-500">宿主状态</span>
            <span className="font-mono font-semibold text-emerald-700">{snapshot?.health ?? "-"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">SSE 游标</span>
            <span className="font-mono text-[11px] text-slate-700 truncate max-w-[150px]">{streamCursor || "-"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">连接状态</span>
            <span className="text-slate-800">{sseStatus}</span>
          </div>
          {snapshot?.streamMetrics && (
            <>
              <div className="flex justify-between">
                <span className="text-slate-500">首 Token 延迟</span>
                <span className="font-mono font-semibold text-blue-700">
                  {snapshot.streamMetrics.firstTokenMs !== null ? `${snapshot.streamMetrics.firstTokenMs} ms` : "-"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">生成总耗时</span>
                <span className="font-mono text-slate-800">{snapshot.streamMetrics.totalMs} ms</span>
              </div>
            </>
          )}
        </div>

        <div>
          <div className="font-semibold text-slate-700 mb-2">来源与权限继承 ({snapshot?.sources.length ?? 0})</div>
          <div className="space-y-1.5">
            {(snapshot?.sources ?? []).length === 0 ? (
              <div className="text-slate-400">暂无来源记录</div>
            ) : (
              snapshot!.sources.map((s) => (
                <details
                  key={s.recordId}
                  data-source-type={s.sourceType}
                  className="bg-slate-50 border border-slate-200 rounded-lg p-2"
                >
                  <summary className="cursor-pointer font-medium text-slate-800">
                    [{s.sourceType}] {s.title}
                  </summary>
                  <div className="mt-1.5 font-mono text-[10px] text-slate-600 space-y-0.5 break-all">
                    <div>id: {s.sourceId}</div>
                    <div>ref: {s.versionRef}</div>
                    <div>sha: {s.contentDigest.slice(0, 16)}</div>
                  </div>
                </details>
              ))
            )}
          </div>
        </div>

        <div>
          <div className="font-semibold text-slate-700 mb-2">受管文件导入 ({snapshot?.fileImports.length ?? 0})</div>
          <div className="space-y-1.5">
            {(snapshot?.fileImports ?? []).length === 0 ? (
              <div className="text-slate-400">暂无工作区文件导入</div>
            ) : (
              snapshot!.fileImports.map((f) => (
                <div key={f.importId} className="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-0.5">
                  <div className="flex justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-800 truncate">{f.targetRelPath}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] border ${statusBadgeTone(f.state)}`}>
                      {f.state}
                    </span>
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">sha: {f.artifactSha256.slice(0, 16)}</div>
                </div>
              ))
            )}
          </div>
        </div>

        <div>
          <div className="font-semibold text-slate-700 mb-2">会话预算流水 ({snapshot?.budgetReservations.length ?? 0})</div>
          <div className="space-y-1.5">
            {(snapshot?.budgetReservations ?? []).length === 0 ? (
              <div className="text-slate-400">暂无预留记录</div>
            ) : (
              snapshot!.budgetReservations.map((r) => (
                <div key={r.request_id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px]">
                  <div className="flex justify-between">
                    <span className="font-semibold text-slate-800">{r.purpose}</span>
                    <span className="text-slate-600">{r.state}</span>
                  </div>
                  <div className="text-slate-500">
                    上界 {formatMicroUsd(r.upper_mu)} · 实扣 {r.actual_mu !== null ? formatMicroUsd(r.actual_mu) : "-"}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <section data-view-panel="chat" className="flex-1 min-h-0 flex w-full relative">
      {/* Center Stream */}
      <div className="chat-main flex-1 min-w-0 flex flex-col">
        <div className="min-h-12 py-1 bg-white border-b border-slate-200 px-3 md:px-4 flex items-center justify-between gap-2 shrink-0 chat-heading">
          <div className="flex items-center gap-2 min-w-0 overflow-hidden">
            <h1 className="text-sm font-semibold text-slate-900 truncate">
              {modelTest ? "模型连接测试" : selectedConversationId ? `会话 #${selectedConversationId}` : "未选择会话"}
            </h1>
            {snapshot?.proposals.some((p) => p.approvalState === "PENDING" && !p.expired) && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                等待审批挂起 (Park)
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-action="refresh-snapshot"
              onClick={() => {
                if (selectedConversationId) {
                  void loadSnapshotAndStream(selectedConversationId, snapshot?.runtimeEpoch ?? activeRuntimeEpoch);
                }
              }}
              className="text-xs px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            >
              刷新快照
            </button>
            <button
              type="button"
              data-open-drawer="inspector"
              onClick={() => {
                setActivityTurn(undefined);
                if (window.innerWidth < 1280) {
                  setMobileInspectorOpen(true);
                } else {
                  setDesktopInspectorOpen((v) => !v);
                }
              }}
              className="text-xs px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            >
              轨迹检查器
            </button>
          </div>
        </div>

        {((snapshot?.workerTasks.length ?? 0) + background.length > 0) && renderWorkerQueue()}

        {/* Stream Body */}
        <div
          data-chat-stream
          ref={chatStream}
          onScroll={(event) => {
            const stream = event.currentTarget;
            followLatest.current = stream.scrollHeight - stream.clientHeight - stream.scrollTop < 48;
            setShowLatest(!followLatest.current);
          }}
          className="chat-transcript flex-1 overflow-y-auto custom-scroll"
        >
          {!selectedConversationId && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-800">开始一次零信任可恢复对话</div>
              <p className="text-xs text-slate-500">
                新建会话后，所有模型发送经过宿主预算门，所有外发与写入经过两次 CAS 与唯一提交器。
              </p>
              <button
                type="button"
                onClick={() => void onCreateConversation()}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium"
              >
                + 新建会话
              </button>
            </div>
          )}

          {snapshot?.budgetDenials && snapshot.budgetDenials.length > 0 && (
            <details className="bg-rose-50 border border-rose-200 rounded-xl p-3 space-y-1">
              <summary className="cursor-pointer text-xs font-bold text-rose-800">发送拦截记录（{snapshot.budgetDenials.length}）</summary>
              {snapshot.budgetDenials.map((d) => <div key={d.seq} className="break-words text-xs text-rose-700">[{d.code}] {d.message}</div>)}
            </details>
          )}

          {turns.map((turn) => (
            <div className="chat-turn" key={turn.id}>
              {turn.user && <div className="chat-user-message" data-message-role="user">
                {extractPlainMessageText(turn.user.content)}
              </div>}
              {(turn.live || turn.steps.length > 0) && <ActivityTicker turn={turn} open={activityTurn === turn.id}
                onOpen={() => {
                  setDesktopInspectorOpen(false);
                  setMobileInspectorOpen(false);
                  setActivityTurn((current) => current === turn.id ? undefined : turn.id);
                }} />}
              {turn.answers.map((message, index) => {
                if (message.failed && blocked) return null;
                const content = extractPlainMessageText(Array.isArray(message.content)
                  ? message.content.filter((part) => part?.type === "text") : message.content);
                if (!message.failed && !content.trim()) return null;
                return <div className="chat-answer" data-message-role={message.role} key={index}>
                  {message.failed ? <p role="alert">模型生成失败。请检查设置中的连接测试，或重新发送。</p> :
                    <ChatMarkdown text={content} />}
                </div>;
              })}
            </div>
          ))}
          {snapshot?.livePartial && (
            <div data-live-partial className="chat-answer" aria-label="实时流式生成中">
              <div data-live-partial-text><ChatMarkdown text={snapshot.livePartial.text} /></div>
            </div>
          )}

          {/* Business Decision Cards (§3.2) */}
          {(snapshot?.businessDecisions ?? []).map((d) => (
            <InlineDecisionCard
              key={`${d.decisionId}:v${d.version}`}
              decision={d}
              answerSource="card"
              onUpdated={async () => {
                if (selectedConversationId) {
                  await loadSnapshotAndStream(selectedConversationId, snapshot?.runtimeEpoch ?? activeRuntimeEpoch);
                }
                await onGlobalRefresh();
              }}
            />
          ))}

          {/* Routine Draft Cards (§3.3) */}
          {(snapshot?.routineDrafts ?? []).map((draftItem) => (
            <InlineRoutineDraftCard
              key={`${draftItem.draftId}:v${draftItem.version}`}
              draft={draftItem}
              onUpdated={async () => {
                if (selectedConversationId) {
                  await loadSnapshotAndStream(selectedConversationId, snapshot?.runtimeEpoch ?? activeRuntimeEpoch);
                }
                await onGlobalRefresh();
              }}
            />
          ))}

          {/* Inline Approval Cards */}
          {(snapshot?.proposals ?? []).map((p) => (
            <InlineApprovalCard
              key={`${p.proposalId}:r${p.revision}`}
              proposal={p}
              onUpdated={async () => {
                if (selectedConversationId) {
                  await loadSnapshotAndStream(selectedConversationId, snapshot?.runtimeEpoch ?? activeRuntimeEpoch);
                }
                await onGlobalRefresh();
              }}
            />
          ))}

          {/* Work Receipt (§3.5): shown for multi-step, failed, or proposal/decision runs; ordinary Q&A stays lightweight */}
          {(focusedRunId ? runs.filter((run) => run.runId === focusedRunId) : runs.slice(0, 1)).map((latestRun) => {
            const showReceipt =
              latestRun.toolCallsCount > 0 ||
              latestRun.status === "FAILED" ||
              latestRun.status === "NEEDS_REVIEW" ||
              latestRun.status === "WAITING" || latestRun.status === "ABORTED" ||
              latestRun.runId === focusedRunId ||
              Boolean(latestRun.routineId);
            if (!showReceipt) return null;
            return (
              <details
                key={latestRun.runId}
                ref={latestRun.runId === focusedRunId ? focusedReceipt : undefined}
                data-work-receipt={latestRun.runId}
                className="bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-700"
              >
                <summary className="cursor-pointer font-semibold text-slate-900 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    工作回执 · {latestRun.status}
                    {latestRun.durationMs !== null ? ` · ${(latestRun.durationMs / 1000).toFixed(1)}s` : ""}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {latestRun.cost.attributed ? `已归属结算 ${formatMicroUsd(latestRun.cost.settledMu)}` : "费用待核对"}
                    {latestRun.cost.heldMu > 0 ? ` · 冻结 ${formatMicroUsd(latestRun.cost.heldMu)}` : ""}
                    {latestRun.cost.conservativeMu > 0 ? ` · 保守 ${formatMicroUsd(latestRun.cost.conservativeMu)}` : ""}
                  </span>
                </summary>
                <div className="mt-2 pt-2 border-t border-slate-100 space-y-1 text-[11px]">
                  {renderRunDetails(latestRun)}
                  {onOpenAuditLog && (
                    <button
                      type="button"
                      data-action="receipt-open-audit"
                      onClick={() => onOpenAuditLog({ runId: latestRun.runId })}
                      className="text-blue-700 font-semibold hover:underline"
                    >
                      在操作记录中核对
                    </button>
                  )}
                </div>
              </details>
            );
          })}
        </div>

        {/* Composer */}
        <div className="chat-composer" onPointerDown={keepComposerFocus}>
          <div className="composer-inner">
            {showLatest && <button type="button" className="mb-2 text-xs font-semibold text-blue-800"
              onClick={() => {
                followLatest.current = true;
                if (chatStream.current) chatStream.current.scrollTop = chatStream.current.scrollHeight;
                setShowLatest(false);
              }}>跳到最新</button>}
            {disclosureBlocked && (
              <div role="status" className="mb-2 space-y-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-950">
                <p>这次请求包含未获准发送给当前模型的资料，已在本机拦截。</p>
                <div className="flex flex-wrap gap-3">
                  {lastDenial.sourceType === "memory" &&
                    <button type="button" className="font-semibold underline" onClick={onOpenMemory}>管理记忆授权</button>}
                  {onOpenConnectors && ["imap", "github_mcp"].includes(lastDenial.sourceType ?? "") &&
                    <button type="button" className="font-semibold underline" onClick={onOpenConnectors}>管理连接器授权</button>}
                  {lastUser && <button type="button" className="font-semibold underline"
                    onClick={() => void onCreateConversation(extractPlainMessageText(lastUser.content))}>在新对话重试这条消息</button>}
                </div>
              </div>
            )}
            {blocked && !disclosureBlocked && (
              <p role="alert" className="mb-2 text-xs text-rose-800">
                {lastDenial.code.includes("budget") ? "本次可用预算不足，消息未发给模型。" : "本机拦截了发送。可展开上方记录查看原因。"}
              </p>
            )}
            {memoryContext?.available && !modelTest && selectedScope === memoryContext.scopeId && memoryContext.notes.length > 0 && (
              <details className="mb-2 text-xs text-slate-600">
                <summary className="cursor-pointer">自动记忆 · {memoryContext.notes.filter((note) => note.authorized).length} 条已授权</summary>
                <ul className="mt-1 space-y-1 pl-3">
                  {memoryContext.notes.map((note) => <li key={note.noteId}>{note.title} · {note.authorized ? "可用于当前模型" : "跳过"}</li>)}
                </ul>
                <button type="button" className="mt-1 font-semibold underline" onClick={onOpenMemory}>管理记忆授权</button>
              </details>
            )}
            {chatError && <p role="alert" className="mb-2 text-xs text-rose-800">{chatError}</p>}
            {(foreground?.running || foreground?.canContinue) && (
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                {foreground.running && (
                  <>
                    <button type="button" data-action="abort-generation" disabled={pendingControl}
                      onClick={() => void control("abort")}
                      className="min-h-9 rounded-lg border border-slate-300 px-3 font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50">
                      停止
                    </button>
                    <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3">
                      <input type="checkbox" checked={steer} onChange={(event) => setSteer(event.target.checked)} />
                      插话纠偏
                    </label>
                  </>
                )}
                {foreground.canContinue && (
                  <button type="button" data-action="continue-generation" disabled={pendingControl}
                    onClick={() => void control("continue")}
                    className="min-h-9 rounded-lg border border-slate-300 px-3 font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50">
                    继续运行
                  </button>
                )}
              </div>
            )}
            <div className="composer-frame">
              <TextArea
                data-chat-input
                ref={composerInput}
                aria-label="消息"
                rows={1}
                disabled={!selectedConversationId}
                readOnly={sending}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder="输入消息…"
                className="composer-prompt"
              />
              <Button
                type="button" hierarchy="primary"
                data-action="send-chat"
                disabled={!selectedConversationId || !chatInput.trim() || sending}
                onClick={() => void handleSend()}
                className="composer-send"
              >
                {steer && foreground?.running ? "发送纠偏" : "发送"}
              </Button>
            </div>
            <Composer.Footer className="composer-footer">
              {snapshot?.thinking && snapshot.thinking.supported.length > 1 && <label className="thinking-control">
                思考 <select aria-label="思考档位" value={snapshot.thinking.level} disabled={savingThinking}
                  onChange={async (event) => {
                    const id = snapshot.conversationId;
                    setSavingThinking(true);
                    try {
                      const response = await api.setThinkingLevel(id, snapshot.runtimeEpoch, event.target.value);
                      if (!response.data.thinking) throw new Error("thinking_level_failed");
                      setSnapshot((current) => current?.conversationId === id ? { ...current, thinking: response.data.thinking } : current);
                    } catch {
                      setChatError("无法切换思考档位，请重试。");
                    } finally { setSavingThinking(false); }
                  }}>
                  {snapshot.thinking.supported.map((level) => <option key={level} value={level}>{level}</option>)}
                </select>
              </label>}
              {model && <button className="composer-model" title={model.modelId} type="button"
                onClick={onOpenModelSettings} disabled={!onOpenModelSettings}>
                <span>{model.modelId}</span><small>{model.slotName}</small>
              </button>}
              {usage && totalInput > 0 && <span title="缓存读取占上次请求输入 Token 的比例">缓存 {Math.round(usage.cacheRead / totalInput * 100)}%</span>}
              {settledMu !== undefined && <span title={`会话已结算 ${settledMu} 微美元`}>{settledMu.toLocaleString()} μ$</span>}
              {model && contextUsed !== undefined && <progress aria-label="最近一次上下文使用量" title={`${contextUsed} / ${model.contextWindow} Token`}
                value={contextUsed} max={model.contextWindow} />}
            </Composer.Footer>
            <div className="composer-status" role="status">
              {snapshot?.streamMetrics?.firstTokenMs != null && <span data-metric-first-token>首 Token {snapshot.streamMetrics.firstTokenMs} ms</span>}
              {selectedConversationId && <span>{sseStatus}</span>}
              {chatFeedback && !chatError && !blocked && !snapshot?.livePartial &&
                snapshot?.messages.at(-1)?.role !== "assistant" && <span>{chatFeedback}</span>}
            </div>
          </div>
        </div>
      </div>

      <ActivityPanel turn={focusedActivity} onClose={() => setActivityTurn(undefined)} />

      {/* Desktop Right Inspector */}
      {desktopInspectorOpen && (
        <aside className="hidden xl:flex w-80 shrink-0 bg-white border-l border-slate-200 flex-col">
          {renderInspectorContent()}
        </aside>
      )}

      {/* Narrow-screen Inspector Drawer */}
      {mobileInspectorOpen && (
        <div
          data-mobile-drawer="inspector"
          className="fixed inset-0 z-40 xl:hidden flex justify-end"
          role="dialog"
          aria-label="轨迹检查器抽屉"
        >
          <button
            type="button"
            aria-label="关闭检查器遮罩"
            className="flex-1 bg-slate-900/40"
            onClick={() => setMobileInspectorOpen(false)}
          />
          <div className="w-80 max-w-[90vw] bg-white shadow-xl border-l border-slate-200 h-full flex flex-col">
            <div className="p-2 border-b border-slate-200 flex justify-end">
              <button
                type="button"
                data-close-drawer="inspector"
                onClick={() => setMobileInspectorOpen(false)}
                className="text-xs px-2.5 py-1 rounded border border-slate-300 text-slate-700"
              >
                关闭检查器
              </button>
            </div>
            <div className="flex-1 min-h-0">{renderInspectorContent()}</div>
          </div>
        </div>
      )}
    </section>
  );
};
