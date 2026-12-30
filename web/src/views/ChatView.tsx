import { useProjectRefresh } from "../client/projects";
import { StudyNote,type StudyChoices,type StudyIntent } from "../components/StudyNote";
import { keepForeground } from "../client/foreground";
import { TaskFacts } from "../components/TaskFacts";
import { ProjectHighlight } from "./ProjectLinks";
import { FirstChat, RecentProjects } from "./FirstChat";
import { ChatProject } from "./ChatProject";
import { SelectField } from "../components/SelectField";
import { Money, useMoney, exactMoney } from "../client/money";
import { billLabel, hasBill } from "../client/billing";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  api,
  chatAdmission,
  extractPlainMessageText,
  formatPromptCache,
  type ConversationItem,
  type ConversationThinking,
  type ConversationRunSummaryView,
  type MemoryModelContext,
} from "../client/api";
import { InlineApprovalCard, statusBadgeTone } from "../components/InlineApprovalCard";
import { InlineDecisionCard } from "../components/InlineDecisionCard";
import { InlineRoutineDraftCard } from "../components/InlineRoutineDraftCard";
import { ChatMarkdown } from "../components/ChatMarkdown";
import { ChatAttachmentCards } from "../components/ChatAttachments";
import { SaveAnswerToWorkspaceModal, WorkspaceReferenceModal } from "../components/ChatWorkspaceBridge";
import { useChatAttachments } from "./useChatAttachments";
import { useConversationStream } from "./useConversationStream";
import { chatFingerprint, draftKey, forgetRetry, rememberRetry, retries } from "../client/tab-drafts";
import { currentSession } from "../client/request";

import { Button, Composer, CopyButton, Modal, TextArea } from "@earendil-works/elanor-react";
import { ActivityPanel, ActivityTicker, chatTurns, toolActivityLabel, TOOL_LABELS, WorkerToolElapsed } from "../components/ChatActivity";

const sourceLabels: Record<string, string> = {
  managed_input:"受管文件", managed_artifact:"Agent 产物", workspace_read: "工作区文件", vault_read: "Vault 文件", imap: "邮件", github_mcp: "GitHub 仓库",
  memory: "记忆笔记", persona: "人设",
};
const approvalLabels: Record<string, string> = {
  PENDING: "待审批", APPROVED: "已批准", REJECTED: "已拒绝", EXPIRED: "已过期", SUPERSEDED: "已替代",
};

const WORKER_STATUS: Record<string, string> = {
  PREPARED: "准备中", RUNNING: "运行中", REPORT_READY: "待回流", COMPLETED: "已完成",
  FAILED: "失败", CANCELLED: "已取消", CANCELLING: "取消中",
};
const WORKER_PHASE: Record<string, string> = {
  pending: "待调度", running: "执行步骤", sleeping: "等待回执", waiting: "等待子任务", completing: "收束中",
};
const STEP_LABELS: Record<string, string> = { DONE: "已完成", FAILED: "失败", UNKNOWN: "待核对" };
const COMPACTION_PREFIX = "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const COMPACTION_SUFFIX = "\n</summary>";
const REDACTED_MARKER = "[restricted_content_redacted_after_source_revocation]";

function extractCompactionSummary(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith(COMPACTION_PREFIX) || !trimmed.endsWith(COMPACTION_SUFFIX)) return null;
  return trimmed.slice(COMPACTION_PREFIX.length, -COMPACTION_SUFFIX.length).trim();
}

const RUN_STATUS_LABELS: Record<string, string> = {
  RUNNING: "运行中", WAITING: "等待处理", DONE: "已完成", FAILED: "失败", ABORTED: "已中断", NEEDS_REVIEW: "待核对",
};

function deriveNoteTitle(markdown: string, fallback: string): string {
  const firstLine = markdown.split(/\r?\n/).map((line) => line.replace(/^#+\s*/, "").trim()).find(Boolean) ?? fallback;
  return firstLine.slice(0, 60);
}

type StartMode = "resume" | "home" | "blank";
interface ChatViewProps {
  start: {mode:StartMode;blank:boolean;inboxCount:number;reminders:number;inbox:()=>void;choose:(value:StartMode)=>void};
  principalId: string;
  activeRuntimeEpoch: string;
  conversations: ConversationItem[];
  selectedConversationId: string | null;
  draft: string;
  onDraftChange: (content: string, expected?: string) => void;
  initialPaths?: string[];
  onConsumePaths: () => void;
  onCreateConversation: (draft?: string, title?: string, paths?: string[],
    project?:{projectId:string;revision:number;fromLinkId:string;linkOnly?:boolean;analysis?:boolean}) => Promise<void>;
  onBranchCreated: (from: string | null, id: string) => void;
  onToast: (message: string) => void;
  onOpenMemory: () => void;
  onProject: (id: string) => void;
  onOpenCapture?: () => void;
  onResearch?: () => void;
  settingsOpen?: boolean;
  onOpenWorkspaceSettings?: (reference?: string) => void;
  onOpenConnectors?: () => void;
  onOpenModelSettings?: () => void;
  onThinking: (state: { conversationId: string; runtimeEpoch: string; thinking: ConversationThinking } | null) => void;
  onOpenAuditLog?: (target: { runId: string }) => void;
  runTarget?: { runId?: string; triggerId?: string; entryId?: number };
  creatingConversation: boolean;
  onSubmitted: (id: string, epoch: string) => Promise<void>;
  onBudgetRefresh: () => Promise<void>;
  onGlobalRefresh: () => Promise<void>;
}

export const ChatView: React.FC<ChatViewProps> = ({
  start,
  principalId,
  activeRuntimeEpoch,
  conversations,
  selectedConversationId,
  initialPaths, onConsumePaths,
  draft: chatInput,
  onDraftChange: setChatInput,
  onCreateConversation,
  onBranchCreated,
  onToast,
  onOpenMemory,
  onProject,
  onOpenCapture,
  onResearch,
  onOpenWorkspaceSettings, settingsOpen,
  onOpenConnectors,
  onOpenModelSettings,
  onThinking,
  onOpenAuditLog,
  runTarget,
  creatingConversation, onSubmitted, onBudgetRefresh, onGlobalRefresh,
}) => {
  // A revoke triggers SSE resync and temporarily unmounts the snapshot controls.
  const projectKey = JSON.stringify([principalId,activeRuntimeEpoch,selectedConversationId]);
  const [revokedProjectKey,setRevokedProjectKey] = useState<string>();
  const [chatFeedback, setChatFeedback] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const selected = conversations.find((c) => c.conversationId === selectedConversationId);
  const { clockOffset, snapshot, setSnapshot, sseStatus, selectionGenRef, reloadSnapshot } = useConversationStream(
    principalId, selectedConversationId, selected?.runtimeEpoch ?? activeRuntimeEpoch, setChatError, setChatFeedback,
  );
  const studyChoices:StudyChoices=useRef(null);
  const [studyIntent,setStudyIntent]=useState<StudyIntent>();
  const [workspaceAccess, setWorkspaceAccess] = useState<{ id: string; paused: boolean; analysis:boolean; trusted:boolean; canRead:boolean }>();
  const [accessRevision,refreshAccess]=React.useReducer(n=>n+1,0);
  useProjectRefresh(refreshAccess,()=>setWorkspaceAccess(undefined));
  const [switchingAccess, setSwitchingAccess] = useState(false);
  useEffect(() => {
    let active = true;
    if (!selectedConversationId || !onOpenWorkspaceSettings || settingsOpen || switchingAccess || document.hidden || !navigator.onLine) return;
    void api.workspaceAccess(selectedConversationId, activeRuntimeEpoch)
      .then(access => {
        if (active && access.data.ok) setWorkspaceAccess({ id: selectedConversationId, ...access.data });
      }).catch(() => {});
    return () => { active = false; };
  }, [selectedConversationId, activeRuntimeEpoch, settingsOpen, accessRevision, switchingAccess]);
  const [memoryContext, setMemoryContext] = useState<MemoryModelContext | null>(null);
  const [sending, setSending] = useState(false);
  const [steer, setSteer] = useState(false);
  const [pendingControl, setPendingControl] = useState(false);
  const [confirmCompaction, setConfirmCompaction] = useState<string>();
  const [refreshingSnapshot, setRefreshingSnapshot] = useState(false);
  const [messageAction, setMessageAction] = useState<"branch" | "compact" | "handoff" | null>(null);
  const messageActionInFlight = useRef(false);
  const handoffRequestKey = useRef<string | undefined>(undefined);
  const branchRequest = useRef<{ entryId: number; editedContent?: string; requestKey: string } | undefined>(undefined);
  const [edit, setEdit] = useState<{ entryId: number; content: string }>();
  const controlInFlight = useRef<symbol | null>(null);
  const [savingThinking, setSavingThinking] = useState(false);
  const thinking = snapshot?.thinking;
  const snapshotConversationId = snapshot?.conversationId;
  const snapshotEpoch = snapshot?.runtimeEpoch;
  useEffect(() => {
    onThinking(thinking && snapshotConversationId && snapshotEpoch
      ? { conversationId: snapshotConversationId, runtimeEpoch: snapshotEpoch, thinking } : null);
  }, [thinking, snapshotConversationId, snapshotEpoch, onThinking]);
  const foreground = snapshot?.isActiveEpoch ? snapshot.foreground : undefined;
  const canChangeHistory = Boolean(foreground && !foreground.running && !foreground.compacting && !sending && !pendingControl &&
    !messageAction && snapshot?.revokedSourceCount === 0 && !snapshot.proposals.some((proposal) =>
      proposal.approvalState === "PENDING" || ["READY", "SUBMITTING", "UNKNOWN"].includes(proposal.effect?.state ?? "")) &&
    !snapshot.businessDecisions?.some((decision) => decision.state === "PENDING"));
  const lastBranchable = snapshot?.messages.filter((message) => message.canBranch).at(-1);
  const background = snapshot?.backgroundWorkers ?? [];
  const inFlight = useRef(false);
  const [managedFile,setManagedFile] = useState<{path:string;version:string}>();
  useEffect(()=>setManagedFile(undefined),[selectedConversationId,activeRuntimeEpoch]);
  const [references, setReferences] = useState<string[]>(initialPaths ?? []);
  useEffect(() => {
    if (initialPaths) onConsumePaths();
  }, [initialPaths, onConsumePaths]);
  const [workspaceRefOpen, setWorkspaceRefOpen] = useState(false);
  const [saveToWorkspaceText, setSaveToWorkspaceText] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const chatStream = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const [activityTurn, setActivityTurn] = useState<number>();
  const turns = useMemo(() => chatTurns(snapshot), [snapshot]);
  const toolTitles = useMemo(() => new Map(turns.flatMap(({ steps }) => steps
    .filter((step) => step.kind === "tool").map((step) => [step.id, step.title] as const))), [turns]);
  const focusedActivity = turns.find((turn) => turn.id === activityTurn);
  const model = snapshot?.thinking?.model;
  const usage = [...(snapshot?.messages ?? [])].reverse().find((message) => message.usage)?.usage;
  const totalInput = usage ? usage.input + usage.cacheRead + usage.cacheWrite : 0;
  const contextUsed = snapshot?.contextTokens;
  const contextPercent = model?.contextWindow && contextUsed !== undefined
    ? Math.round(contextUsed / model.contextWindow * 100) : undefined;
  const money = useMoney();
  const metric = snapshot?.streamMetrics;
  const receipt = metric && snapshot?.budgetReservations.find(row => row.request_id === metric.requestId && hasBill(row));
  const outputRate = receipt?.output_tokens && metric && metric.totalMs > 0
    ? (receipt.output_tokens * 1000 / metric.totalMs).toFixed(1) : undefined;
  const settledMu = snapshot?.budgetReservations.reduce((sum, item) => sum + (hasBill(item) ? item.actual_mu ?? 0 : 0), 0);
  const keepComposerFocus = (event: React.PointerEvent<HTMLElement>) => {
    if (document.activeElement === composerInput.current &&
      (event.target as HTMLElement).closest("button")) event.preventDefault();
  };
  const [showLatest, setShowLatest] = useState(false);
  function syncFollowLatest(stream: HTMLDivElement) {
    followLatest.current = stream.scrollHeight - stream.clientHeight - stream.scrollTop < 48;
    setShowLatest(!followLatest.current);
  }
  const selectedScope = selected?.scopeId;
  const modelTest = selectedScope?.startsWith("scope:model-test:") ?? false;
  const lastUserIndex = snapshot?.messages.map((message) => message.role).lastIndexOf("user") ?? -1;
  const lastUser = snapshot?.messages[lastUserIndex];
  const lastCommandTime = Math.max(0, ...(snapshot?.chatCommands.map((command) => command.createdAt) ?? []));
  const lastDenial = snapshot?.budgetDenials.at(-1);
  const blocked = lastDenial && lastDenial.occurredAt >= lastCommandTime &&
    !snapshot?.messages.slice(lastUserIndex + 1).some((item) => item.role === "assistant" && extractPlainMessageText(item.content).trim());
  const disclosureBlocked = blocked && ["disclosure_denied", "source_read_revoked"].includes(lastDenial.code);
  const lastTurnMessages = snapshot?.messages.slice(lastUserIndex + 1) ?? [];
  const revocationStopped = !foreground?.running && !disclosureBlocked && (
    (metric?.errorCode === "disclosure_denied" && metric.completedAt >= lastCommandTime) ||
    lastTurnMessages.some((item) => item.stopCode === "disclosure_denied")
  );
  const reservationStates = snapshot?.budgetReservations.map((item) => `${item.request_id}:${item.state}:${item.actual_mu}:${item.corrected}`).join(",");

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

  const { attachments, attachmentMeta, attachmentDestination, destinationFingerprint, authorizedAttachments,
    rememberConsent, setRememberConsent, setAttachmentConsent, attachmentEnabled, uploading, addAttachments,
    removeAttachment, markSent, isUploading, attachmentIds: getAttachmentIds } =
    useChatAttachments(snapshot, selectionGenRef, inFlight, setChatError);
  const refreshAfterAction = async () => {
    await reloadSnapshot();
    await onGlobalRefresh();
  };

  useEffect(() => {
    let active = true;
    void api.getMemoryModelContext().then(({ data }) => {
      if (active) setMemoryContext(data);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const visitedTarget = useRef<typeof runTarget>(undefined);
  useLayoutEffect(() => {
    const stream = chatStream.current;
    if (stream && runTarget?.entryId !== undefined && runTarget !== visitedTarget.current &&
        snapshotConversationId && snapshotConversationId === selectedConversationId) {
      visitedTarget.current = runTarget;
      const entry = stream.querySelector<HTMLElement>('[data-chat-entry="' + runTarget.entryId + '"]');
      if (entry) {
        entry.tabIndex = -1;
        entry.focus({preventScroll:true});
        entry.scrollIntoView({block:"center",behavior:"instant"});
        syncFollowLatest(stream);
        return;
      }
      onToast("当前对话未显示关联消息，请返回项目核对原摘录。");
    }
    if (stream && followLatest.current) stream.scrollTop = stream.scrollHeight;
  }, [snapshot, runTarget, selectedConversationId]);

  useEffect(() => {
    if (reservationStates) void onBudgetRefresh().catch(() => {});
  }, [reservationStates, onBudgetRefresh]);

  useEffect(() => { setSteer(false); }, [selectedConversationId, foreground?.running]);
  useEffect(() => {
    controlInFlight.current = null;
    setPendingControl(false);
  }, [selectedConversationId, foreground?.continueKey]);

  const control = async (action: "abort" | "continue" | "cancel" | "interrupt", taskId?: string, toolTaskId?: string) => {
    if (!selectedConversationId || !snapshot?.isActiveEpoch || controlInFlight.current) return;
    const key = action === "continue" ? foreground?.continueKey : undefined;
    if (action === "continue" && !key) return;
    if ((action === "interrupt" && (!taskId || !toolTaskId)) || (action === "cancel" && !taskId)) return;
    const attempt = controlInFlight.current = Symbol();
    const generation = selectionGenRef.current;
    const current = () => controlInFlight.current === attempt && generation === selectionGenRef.current;
    setPendingControl(true);
    setChatError(null);
    try {
      const result = action === "interrupt" && taskId && toolTaskId
        ? await api.interruptWorker(taskId, snapshot.runtimeEpoch, toolTaskId)
        : action === "cancel" && taskId ? await api.cancelWorker(taskId, snapshot.runtimeEpoch)
        : await api.controlForeground(selectedConversationId, action === "continue" ? "continue" : "abort", snapshot.runtimeEpoch, key);
      if (current() && !result.data.ok) {
        if (key && result.status === 409) await reloadSnapshot();
        else setChatError(result.status === 403 ? "当前会话的操作权限已失效。" : "操作未受理，请刷新后重试。");
      }
    } catch {
      if (current()) await reloadSnapshot();
    } finally {
      if (controlInFlight.current === attempt) {
        controlInFlight.current = null;
        setPendingControl(false);
      }
    }
  };

  const branch = async (entryId: number, editedContent?: string) => {
    if (!selectedConversationId || !snapshot || !canChangeHistory || messageActionInFlight.current) return;
    const from = snapshot.messages.find((message) => message.role === "user" && message.entryId === entryId);
    const withAttachments = Boolean(from?.attachments?.length);
    if (withAttachments && (!attachmentDestination || !window.confirm(
      `将这一轮的附件重新发送给 ${attachmentDestination.modelId}？新对话会保留这条消息和附件。`,
    ))) return;
    let request = branchRequest.current;
    if (request?.entryId !== entryId || request.editedContent !== editedContent) {
      request = { entryId, editedContent, requestKey: crypto.randomUUID() };
      branchRequest.current = request;
    }
    messageActionInFlight.current = true;
    setMessageAction("branch");
    try {
      const { data } = await api.branchRetry(selectedConversationId, {
        ...request, runtimeEpoch: snapshot.runtimeEpoch,
        ...(withAttachments ? { authorizeAttachments: true, attachmentDestination: destinationFingerprint } : {}),
      });
      if (data.ok && data.conversationId) {
        branchRequest.current = undefined;
        setEdit(undefined);
        onBranchCreated(selectedConversationId, data.conversationId);
      } else onToast(data.code === "conversation_busy" ? "会话正在处理任务，稍后再试。" : "当前消息无法创建分支，请刷新后重试。");
    } catch {
      onToast("连接中断，可重试同一条消息。");
    } finally {
      messageActionInFlight.current = false;
      setMessageAction(null);
    }
  };

  const handoff = async () => {
    if (!selectedConversationId || !snapshot || !canChangeHistory || messageActionInFlight.current) return;
    if (!window.confirm("使用已配置的摘要模型整理交接内容，并在新对话中打开？当前对话会保留。")) return;
    messageActionInFlight.current = true;
    setMessageAction("handoff");
    handoffRequestKey.current ??= crypto.randomUUID();
    try {
      const { data } = await api.handoffConversation(selectedConversationId, {
        runtimeEpoch: snapshot.runtimeEpoch, requestKey: handoffRequestKey.current,
      });
      if (data.ok && data.conversationId) {
        handoffRequestKey.current = undefined;
        onBranchCreated(selectedConversationId, data.conversationId);
      } else onToast(data.code === "handoff_disclosure_denied" ? "当前资料尚未授权给摘要模型。" : "未能生成交接，可在当前对话继续。");
    } catch { onToast("本机连接中断，请重试交接。"); }
    finally {
      messageActionInFlight.current = false;
      setMessageAction(null);
    }
  };

  const compactFailureMessage = (code?: string) => {
    switch (code) {
      case "no_messages": return "当前对话还没有可压缩的消息。";
      case "conversation_busy": return "当前对话正在运行或有待处理审批，请等空闲后再压缩。";
      case "source_read_revoked": return "会话引用的资料权限已撤销或来自旧运行周期，无法压缩。";
      case "compaction_failed": return "压缩摘要未完成（可能是会话含未授权给压缩流程的资料、预算不足或模型接口异常），请查看拦截记录或操作记录。";
      case "forbidden": return "当前会话来自重启前的旧运行周期或无权操作，无法压缩。";
      case "host_not_ready": return "本机服务尚未就绪，请稍后重试。";
      default: return `压缩未完成${code ? `（${code}）` : ""}，请查看操作记录。`;
    }
  };

  const compact = async () => {
    if (!selectedConversationId || !snapshot || !canChangeHistory || messageActionInFlight.current) return;
    const generation = selectionGenRef.current;
    messageActionInFlight.current = true;
    setMessageAction("compact");
    try {
      const { data } = await api.compactConversation(selectedConversationId, snapshot.runtimeEpoch);
      onToast(data.ok ? (data.code === "compacted" ? "上下文已压缩。" : "当前没有需要压缩的上下文。") : compactFailureMessage(data.code));
      if (selectionGenRef.current === generation) await reloadSnapshot();
    } catch {
      onToast("连接中断，请刷新会话以确认压缩状态。");
    } finally {
      messageActionInFlight.current = false;
      setMessageAction(null);
    }
  };

  const handleSend = async (continuation?: string) => {
    const content = continuation ?? [
      ...(managedFile ? ["核对所选受管文件。"] : []),
      ...references.map(path => "请先读取" + (path.startsWith("vault:") ? " Vault " : "工作区") + "文件 \x60" + path + "\x60"),
      chatInput.trim(),
    ].filter(Boolean).join("\n");
    const attachmentIds = continuation ? [] : getAttachmentIds();
    const learning=!continuation && !attachmentIds.length && !references.length && !managedFile &&
      !foreground?.running && studyChoices.current;
    if (creatingConversation || switchingAccess || (!content && !attachmentIds.length) || (attachmentIds.length > 0 && (!attachmentEnabled || !authorizedAttachments)) ||
        !selectedConversationId || isUploading() || inFlight.current || messageActionInFlight.current) return;
    inFlight.current = true;
    const epoch = snapshot?.runtimeEpoch ?? activeRuntimeEpoch;
    setSending(true);
    setChatFeedback(null);
    setChatError(null);
    const whenBusy = foreground?.running && steer ? "steer" : undefined;
    const storageKey = draftKey(principalId, epoch, selectedConversationId, "retry", whenBusy);
    const session = currentSession();
    try {
      const fingerprint = await chatFingerprint(managedFile && !continuation ? [content,attachmentIds,managedFile] : [content,attachmentIds]);
      if (session !== currentSession()) return;
      const saved = retries(storageKey).find(r=>r.fingerprint === fingerprint);
      const chatKey = saved?.key ?? "ui2-" + crypto.randomUUID();
      rememberRetry(storageKey, { key: chatKey, fingerprint });
      const page=keepForeground(selectedConversationId,epoch,chatKey);
      const res = await api.sendChat(selectedConversationId, {
        content,
        managedFile: continuation ? undefined : managedFile,
        chatKey,
        runtimeEpoch: epoch,
        whenBusy,
        ...(attachmentIds.length ? {
          attachmentIds, authorizeAttachments: true, attachmentDestination: destinationFingerprint,
        } : {}),
      },page.proof).catch(error=>{page.release();throw error});
      if (session !== currentSession()) { page.release(); return; }
      const state = chatAdmission(res,chatKey,selectedConversationId,epoch);
      if (res.presence && res.data?.ok) void page.watch();
      else page.release();
      if (state === "pending" && (res.status < 400 || res.status >= 500 || res.data.code === "local_admission_unconfirmed")) {
        setChatError("接纳结果待核对。请保留原消息和附件，核查回执，系统不会自动重发。");
      } else if (state === "admitted") {
        forgetRetry(storageKey,chatKey);
        if (saved) forgetRetry(draftKey(principalId,epoch,"new","retry"),chatKey);
        setStudyIntent(learning && learning===studyChoices.current && saved?.key!==chatKey ? {choice:learning,chatKey} : undefined);
        if (!continuation) {
          setChatInput("", chatInput);
          setReferences([]);
          setManagedFile(undefined);
          markSent();
        }
        setChatFeedback(res.data.uiStatusLabel ?? "已提交");
        void onSubmitted(selectedConversationId, epoch).catch(() => {});
      } else {
        if (state === "failed") forgetRetry(storageKey,chatKey);
        setChatError(res.status === 401 ? "登录已失效，请重新登录后重试。" :
          res.data.code === "conversation_busy" ? (res.data.status === "FAILED" ? "对话忙，本条未接纳。请等当前任务结束后再发送。" : "对话忙，请稍后核对原消息回执。") :
          res.data.code === "local_unavailable" ? "可信本机授权不可用或本次任务已结束。请核对回执，另开受管对话继续。" :
          res.data.code === "managed_version_changed" ? "文件版本或权限已变化，请移除引用并重新选择。" :
          res.data.code === "model_image_input_unverified" ? "当前模型尚未核验图片输入。可移除图片后发送。" :
          `提交失败：${res.data.message ?? "本机暂时无法受理，请重试。"}`);
      }
    } catch {
      setChatError("提交结果待确认。请先核对原任务，保留消息和附件，避免重复提交。");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const renderWorkerActivity = (worker: (typeof background)[number]) => worker.activity && (
    <div className="text-muted break-words mt-1" data-worker-activity={worker.taskId}>
      {worker.activity.tool && <div>{TOOL_LABELS[worker.activity.tool.name] ?? worker.activity.tool.name} · <WorkerToolElapsed
        key={worker.activity.tool.taskId} seconds={worker.activity.tool.elapsedSeconds} /></div>}
      {worker.activity.queuedSteers > 0 && <div>{worker.activity.queuedSteers} 条纠偏待处理</div>}
      {worker.activity.recentOutput && <div className="line-clamp-2">{worker.activity.recentOutput}</div>}
    </div>
  );

  const renderWorkerQueue = () => (
      <div className="p-3 border-t border-line bg-surface">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-muted">后台 Worker 队列</span>
          <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-accent-surface text-accent">
            {background.length} 项
          </span>
        </div>
        <div className="space-y-1.5 max-h-36 overflow-y-auto custom-scroll">
          {background.map((worker) => (
            <div key={worker.taskId} data-worker-id={worker.taskId} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas p-2 text-xs">
              <div className="min-w-0">
                <span className="font-semibold">Worker #{worker.taskId}</span>
                <span className="ml-2 text-muted">{WORKER_STATUS[worker.status] ?? worker.status}</span>
                {worker.phase && worker.status === "RUNNING" && WORKER_PHASE[worker.phase] && (
                  <span className="ml-2 text-muted">{WORKER_PHASE[worker.phase]}</span>
                )}
                {renderWorkerActivity(worker)}
              </div>
              {worker.canCancel && snapshot?.isActiveEpoch && <div className="flex flex-wrap justify-end shrink-0">
                {worker.activity?.tool && <button type="button" disabled={pendingControl}
                  data-worker-interrupt={worker.taskId}
                  onClick={() => void control("interrupt", worker.taskId, worker.activity?.tool?.taskId)}
                  className="min-h-8 rounded px-2 font-semibold text-ink hover:bg-filled disabled:opacity-50">中断工具</button>}
                <button type="button" disabled={pendingControl} onClick={() => void control("cancel", worker.taskId)}
                  className="min-h-8 rounded px-2 font-semibold text-ink hover:bg-filled disabled:opacity-50">取消</button>
              </div>}
            </div>
          ))}
          {background.length === 0 && <div className="text-xs text-muted">当前无后台 Worker</div>}
        </div>
      </div>
  );

  const renderRunDetails = (run: ConversationRunSummaryView) => (
    <div className="space-y-1">
      <div>有回执的模型请求 {run.modelRequestsCount || "待核对"} · 工具记录 {run.toolCallsCount}</div>
      {run.cost.promptCache && <div data-receipt-prompt-cache>{formatPromptCache(run.cost.promptCache)}</div>}
      {run.waitMs > 0 && <div>等待答复 {(run.waitMs / 1000).toFixed(1)} 秒</div>}
      {run.steps.length > 0 && (
        <details>
          <summary className="cursor-pointer">本次工具步骤</summary>
          <ul className="mt-1 space-y-1">{run.steps.map((step) => (
            <li key={step.callId}>{toolTitles.get(step.callId) ?? toolActivityLabel(step.name)} · {STEP_LABELS[step.status]}</li>
          ))}</ul>
        </details>
      )}
      {run.artifacts.length > 0 && <div>产物 {run.artifacts.join("、")}</div>}
      {run.actions.map((action) => {
        const approval = snapshot?.proposals.find((item) => item.proposalId === action.proposalId);
        return <div key={action.proposalId}>审批 {approvalLabels[action.approvalState] ?? action.approvalState} · {approval?.uiStatusLabel ?? action.effectState ?? "等待提交"}</div>;
      })}
    </div>
  );

  const renderInspectorContent = () => (
    <div className="flex flex-col h-full">
      <div className="h-12 px-4 border-b border-line flex items-center justify-between shrink-0">
        <span className="text-xs font-semibold text-ink">轨迹检查器</span>
        <Button hierarchy="tertiary" type="button" aria-label="关闭轨迹检查器" onClick={() => {
          setDesktopInspectorOpen(false); setMobileInspectorOpen(false);
        }}>×</Button>
      </div>
      <div data-inspector-body className="flex-1 overflow-y-auto custom-scroll p-4 space-y-4 text-xs">
        {inspectedRun && (
          <div className="p-3 rounded-lg bg-surface border border-line space-y-2" data-inspected-run={inspectedRun.runId}>
            <label className="flex flex-wrap gap-2 items-center">
              本轮运行
              <SelectField className="max-w-full rounded border border-line bg-canvas" value={inspectedRun.runId}
                onChange={(event) => setInspectorRunId(event.target.value)}>
                {runs.map((run) => <option key={run.runId} value={run.runId}>{new Date(run.startedAt).toLocaleString()} · {RUN_STATUS_LABELS[run.status] ?? run.status}</option>)}
              </SelectField>
            </label>
            {renderRunDetails(inspectedRun)}
          </div>
        )}
        <div className="p-3 rounded-lg bg-surface border border-line space-y-1.5">
          <div className="flex justify-between">
            <span className="text-muted">宿主状态</span>
            <span className="font-mono font-semibold text-positive">{snapshot?.health ?? "-"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">连接位置</span>
            <span className="font-mono text-xs text-ink truncate max-w-[150px]">{snapshot?.cursor || "-"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">连接状态</span>
            <span className="text-ink">{sseStatus}</span>
          </div>
          {snapshot?.streamMetrics && (
            <>
              <div className="flex justify-between">
                <span className="text-muted">上次请求首 Token</span>
                <span className="font-mono font-semibold text-accent">
                  {snapshot.streamMetrics.firstTokenMs !== null ? `${snapshot.streamMetrics.firstTokenMs} ms` : "-"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">上次请求总耗时</span>
                <span className="font-mono text-ink">{snapshot.streamMetrics.totalMs} ms</span>
              </div>
              {outputRate && <div className="text-xs text-muted" data-request-output-rate>
                上次请求输出 {receipt?.output_tokens} Token，平均 {outputRate} Token/s。按用量回执和整次请求时间计算，含等待和推理。
              </div>}
            </>
          )}
        </div>

        <div>
          <div className="font-semibold text-ink mb-2">来源与权限继承 ({snapshot?.sources.length ?? 0})</div>
          <div className="space-y-1.5">
            {(snapshot?.sources ?? []).length === 0 ? (
              <div className="text-muted">暂无来源记录</div>
            ) : (
              snapshot!.sources.map((s) => (
                <details
                  key={s.recordId}
                  data-source-type={s.sourceType}
                  className="bg-surface border border-line rounded-lg p-2"
                >
                  <summary className="cursor-pointer font-medium text-ink">
                    [{sourceLabels[s.sourceType] ?? s.sourceType}] {s.title}
                  </summary>
                  <div className="mt-1.5 font-mono text-xs text-muted space-y-0.5 break-all">
                    <div>sourceType: {s.sourceType}</div>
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
          <div className="font-semibold text-ink mb-2">受管文件导入 ({snapshot?.fileImports.length ?? 0})</div>
          <div className="space-y-1.5">
            {(snapshot?.fileImports ?? []).length === 0 ? (
              <div className="text-muted">暂无工作区文件导入</div>
            ) : (
              snapshot!.fileImports.map((f) => (
                <div key={f.importId} className="p-2 rounded-lg bg-surface border border-line space-y-0.5">
                  <div className="flex justify-between gap-2">
                    <span className="font-mono font-semibold text-ink truncate">{f.targetRelPath}</span>
                    <span className={`px-1.5 py-0.5 rounded text-xs border ${statusBadgeTone(f.state)}`}>
                      {f.state}
                    </span>
                  </div>
                  <div className="font-mono text-xs text-muted">sha: {f.artifactSha256.slice(0, 16)}</div>
                </div>
              ))
            )}
          </div>
        </div>

        <div>
          <div className="font-semibold text-ink mb-2">会话预算流水 ({snapshot?.budgetReservations.length ?? 0})</div>
          <div className="space-y-1.5">
            {(snapshot?.budgetReservations ?? []).length === 0 ? (
              <div className="text-muted">暂无预留记录</div>
            ) : (
              snapshot!.budgetReservations.map((r) => (
                <div key={r.request_id} className="p-2 rounded-lg bg-surface border border-line font-mono text-xs">
                  <div className="flex justify-between">
                    <span className="font-semibold text-ink">{r.purpose}</span>
                    <span className="text-muted">{billLabel(r)}</span>
                  </div>
                  <div className="text-muted">
                    上界 {money.format(r.upper_mu)} · 已结算 {hasBill(r) && r.actual_mu !== null ? money.format(r.actual_mu) : "-"}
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
        <div className="min-h-12 py-1.5 bg-canvas border-b border-line px-3 md:px-4 flex flex-wrap items-center justify-between gap-2 shrink-0 chat-heading">
          <div className="flex flex-wrap items-center gap-2 min-w-[9rem] flex-1 overflow-hidden">
            <h1 className="text-sm font-semibold text-ink truncate max-w-full">
              {modelTest ? "模型连接测试" : selectedConversationId ? selected?.title || `会话 #${selectedConversationId}` : "未选择会话"}
            </h1>
            {snapshot?.proposals.some((p) => p.approvalState === "PENDING" && !p.expired) && (
              <span className="px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 bg-caution-surface text-caution border border-line">
                等待审批挂起 (Park)
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 max-w-full">
            {selectedConversationId && !modelTest && onResearch && (
              <Button hierarchy="tertiary" data-action="blank-research" type="button"
                className="btn-framed text-xs" onClick={onResearch}>委托研究</Button>
            )}
            {foreground && <Button hierarchy="tertiary" className="btn-framed !w-auto whitespace-nowrap" data-action="compact-context"
              disabled={!canChangeHistory || !snapshot?.messages.some(({ role }) => role === "user" || role === "assistant")}
              onClick={() => setConfirmCompaction(selectedConversationId ?? undefined)}>{messageAction === "compact" || foreground.compacting ? "压缩中…" : "压缩上下文"}</Button>}
            <button
              type="button"
              data-action="refresh-snapshot"
              disabled={refreshingSnapshot || !selectedConversationId}
              onClick={async () => {
                if (!selectedConversationId || refreshingSnapshot) return;
                setRefreshingSnapshot(true);
                try {
                  if (await reloadSnapshot()) {
                    onToast("已刷新最新状态");
                  }
                } finally { setRefreshingSnapshot(false); }
              }}
              className="text-xs px-2.5 py-1 rounded-md border border-line bg-canvas hover:bg-surface text-ink"
            >
              {refreshingSnapshot ? "刷新中…" : "刷新快照"}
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
              className="text-xs px-2.5 py-1 rounded-md border border-line bg-canvas hover:bg-surface text-ink"
            >
              轨迹检查器
            </button>
          </div>
        </div>

        {selectedConversationId && !modelTest && <ProjectHighlight compact open={onProject} />}
        {foreground && selectedConversationId && snapshotConversationId===selectedConversationId && !modelTest &&
          (revokedProjectKey === projectKey
          ? <p role="status" className="text-xs px-4 py-2">已撤销背景授权。请新建对话继续，先前发送的内容无法收回。</p>
          : (snapshot?.revokedSourceCount ?? 0) > 0
          ? <p role="status" data-chat-unavailable className="text-xs px-4 py-2">此对话的部分来源已不可用。请新建对话继续。</p>
          : <ChatProject study={workspaceAccess?.id===selectedConversationId && !workspaceAccess.analysis && !workspaceAccess.paused ? studyChoices : undefined} key={projectKey} reference={setManagedFile} onRevoked={() => setRevokedProjectKey(projectKey)}
            conversationId={selectedConversationId} runtimeEpoch={activeRuntimeEpoch} open={onProject}
            summary={snapshot?.handoffAvailable && turns.length ? ()=>void handoff() : undefined}
            nextPage={(projectId,revision,fromLinkId,linkOnly,analysis)=>void onCreateConversation(analysis ? chatInput : undefined,undefined,undefined,
              projectId && revision && fromLinkId ? {projectId,revision,fromLinkId,linkOnly,analysis} : undefined)}
            disabled={!canChangeHistory || creatingConversation} />)}
        {(background.length > 0) && renderWorkerQueue()}

        {/* Stream Body */}
        <div
          data-chat-stream
          ref={chatStream}
          onScroll={event => syncFollowLatest(event.currentTarget)}
          className="chat-transcript flex-1 overflow-y-auto custom-scroll"
        >
          {!selectedConversationId && (
            <div className="chat-welcome max-w-lg mx-auto space-y-5">
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-ink">{start.blank?"空白普通对话":"今天想一起处理什么？"}</h2>
                <p className="text-sm text-muted leading-relaxed">
                  直接提问，或把链接和摘录投递到知识收件箱。
                </p>
              </div>
              <FirstChat value={chatInput} change={setChatInput} principal={principalId} epoch={activeRuntimeEpoch}
                disabled={creatingConversation} open={id => onBranchCreated(null, id)} settings={onOpenModelSettings} />
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <Button
                  type="button"
                  hierarchy="primary"
                  data-action="empty-new-conversation"
                  onClick={() => void onCreateConversation()}
                  className="px-4 py-2 rounded-lg text-xs font-semibold"
                >
                  + 新建会话
                </Button>
                {onOpenCapture && (
                  <Button
                    type="button"
                    hierarchy="tertiary"
                    data-action="empty-open-capture"
                    onClick={onOpenCapture}
                    className="btn-framed px-4 py-2 rounded-lg text-xs font-medium"
                  >
                    前往投递资料
                  </Button>
                )}
                {onResearch && (
                  <Button hierarchy="tertiary" data-action="blank-research" type="button"
                    className="btn-framed px-4 py-2 rounded-lg text-xs" onClick={onResearch}>委托研究</Button>
                )}
                {onOpenWorkspaceSettings && (
                  <Button
                    type="button"
                    hierarchy="tertiary"
                    onClick={() => onOpenWorkspaceSettings()}
                    className="px-3 py-2 rounded-lg text-xs text-muted hover:text-ink"
                  >
                    工作区与 Vault 设置
                  </Button>
                )}
              </div>
              {!start.blank && <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
                  <time>{new Intl.DateTimeFormat("zh-CN",{dateStyle:"full"}).format(new Date())} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</time>
                  <button type="button" className="min-h-10 text-accent" onClick={start.inbox}>
                    等你处理 {start.inboxCount} · 含待办提醒 {start.reminders}
                  </button>
                </div>
                <RecentProjects open={onProject} />
                <ProjectHighlight open={onProject} />
              </>}
              <fieldset data-start-mode className="flex flex-wrap items-center gap-3 border-t border-line pt-2 text-xs text-muted">
                <legend>下次打开控制台时（此浏览器）</legend>
                {(["resume","home","blank"] as const).map((mode,i)=><label key={mode} className="flex min-h-10 items-center gap-1">
                  <input type="radio" name="start-mode" value={mode} checked={start.mode===mode} onChange={()=>start.choose(mode)}/>
                  {["上次获准位置","起始页","空白普通对话"][i]}
                </label>)}
              </fieldset>
            </div>
          )}

          {selectedConversationId && snapshot && turns.length === 0 &&
            <div className="chat-welcome">
              <h2>今天想一起做什么？</h2>
              <p>可以问问题、起草内容，或添加文件一起查看。</p>
            </div>}
          {turns.map((turn) => {
            const userPlainText = turn.user ? extractPlainMessageText(turn.user.content) : "";
            const compactionSummary = turn.user ? extractCompactionSummary(userPlainText) : null;
            const userRedacted = userPlainText.trim() === REDACTED_MARKER;
            return (
            <div className="chat-turn" key={turn.id}>
              {turn.user && (compactionSummary !== null ? (
                <details className="chat-compaction-card" data-compaction-summary>
                  <summary>上下文已压缩（点击查看摘要）</summary>
                  <div className="chat-compaction-body"><ChatMarkdown text={compactionSummary} /></div>
                </details>
              ) : <>
                <div className="chat-user-message" data-message-role="user" data-chat-entry={turn.user.entryId}>
                  {userRedacted ? (
                    <span className="chat-redacted-pill" data-redacted-placeholder>已按来源撤权脱敏（原受限内容已隐藏）</span>
                  ) : userPlainText}
                  {!!turn.user.attachments?.length && <ChatAttachmentCards items={turn.user.attachments} />}
                  {turn.user.attachmentRedacted && <p className="attachment-warning">附件已脱敏</p>}
                </div>
                {turn.user===lastBranchable && !userRedacted && !turn.user.attachments?.length && !turn.user.attachmentRedacted &&
                  selectedConversationId && snapshot?.isActiveEpoch && !snapshot.revokedSourceCount && !modelTest &&
                  snapshot.conversationId===selectedConversationId && snapshot.runtimeEpoch===activeRuntimeEpoch &&
                  snapshot.chatCommands.at(-1)?.status==="ADMITTED" && snapshot.chatCommands.at(-1)?.contentPreview===userPlainText &&
                  userPlainText.length<=100 && /学完|完成|下一步|下次|以后|今后/.test(userPlainText) &&
                  <StudyNote choices={studyChoices} intent={studyIntent && studyIntent.chatKey===snapshot.chatCommands.at(-1)?.chatKey ? studyIntent : undefined}
                    key={snapshot.chatCommands.at(-1)!.commandId} conversationId={selectedConversationId}
                    runtimeEpoch={activeRuntimeEpoch} commandId={snapshot.chatCommands.at(-1)!.commandId}
                    disabled={!!foreground?.running || sending}/>}
                {turn.user === lastBranchable && turn.user.entryId !== undefined && (edit?.entryId === turn.user.entryId ? (
                  <form className="chat-message-edit" onSubmit={(event) => {
                    event.preventDefault();
                    if (edit.content.trim()) void branch(edit.entryId, edit.content);
                  }}>
                    <TextArea aria-label="编辑上一条用户消息" value={edit.content} rows={3}
                      onChange={(event) => setEdit({ ...edit, content: event.target.value })} />
                    <div className="chat-message-actions">
                      <Button hierarchy="tertiary" type="button" onClick={() => setEdit(undefined)}>取消</Button>
                      <Button hierarchy="secondary" type="submit" data-action="resend-edited" disabled={!canChangeHistory || !edit.content.trim()}>在新分支重发</Button>
                    </div>
                  </form>
                ) : (
                  <div className="chat-message-actions chat-user-actions">
                    <Button hierarchy="tertiary" data-action="edit-last-message" disabled={!canChangeHistory}
                      onClick={() => setEdit({ entryId: turn.user!.entryId!, content: userPlainText })}>编辑重发</Button>
                  </div>
                ))}
              </>)}
              {(turn.live || turn.steps.length > 0) && <ActivityTicker turn={turn} open={activityTurn === turn.id}
                onOpen={() => {
                  setDesktopInspectorOpen(false);
                  setMobileInspectorOpen(false);
                  setActivityTurn((current) => current === turn.id ? undefined : turn.id);
                }} />}
              {!!turn.answers.length && <div className="chat-turn-response">{turn.answers.map((message, index) => {
                if (message.failed && blocked) return null;
                const content = Array.isArray(message.content)
                  ? message.content.filter((part) => part?.type === "text").map((part) => String(part.text ?? "")).join("")
                  : extractPlainMessageText(message.content);
                if (!message.failed && !message.truncated && !content.trim()) return null;
                const answerRedacted = content.trim() === REDACTED_MARKER;
                const stoppedByAuth = message.stopCode === "disclosure_denied" ||
                  (revocationStopped && turn === turns.at(-1) && (message.stopped || message.failed));
                return <div className="chat-answer" data-message-role={message.role} data-chat-entry={message.entryId} key={index}>
                  {message.continuation && !answerRedacted && <p className="text-xs text-muted">自动续写 · 独立请求</p>}
                  {stoppedByAuth && !answerRedacted ? <>{content && <ChatMarkdown text={content} />}<p role="status" data-revocation-stop-note>已因原授权撤销而停止，后续内容与工具未继续执行。</p></> :
                    message.stopped && !answerRedacted ? <>{content && <ChatMarkdown text={content} />}<p role="status">已停止，回复可能不完整。未保存的内容不会恢复。</p></> :
                    message.failed ? <p role="alert">模型生成失败。请先核对原任务、文件和费用，避免重复操作。</p> :
                    answerRedacted ? <span className="chat-redacted-pill" data-redacted-placeholder>已按来源撤权脱敏（原受限内容已隐藏）</span> :
                    <ChatMarkdown text={content} />}
                  {message.truncated && !answerRedacted && <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-line bg-caution-surface p-2 text-xs text-caution" role="status">
                    <span>回复达到最大输出长度上限，内容可能不完整。继续会另发请求，可能产生费用或调用工具。</span>
                    {turn === turns.at(-1) && message === turn.answers.at(-1) &&
                      <Button type="button" hierarchy="tertiary" className="btn-framed" disabled={!canChangeHistory}
                        onClick={() => void handleSend("请从上一条回复中断的位置继续。")}>另发消息继续</Button>}
                  </div>}
                  {index === turn.answers.length - 1 && <div className="chat-message-actions">
                    {!message.failed && !answerRedacted && (message.entryId !== undefined || !snapshot?.revokedSourceCount) && <>
                      <CopyButton aria-label="复制 Markdown" value={content} />
                      <Button hierarchy="tertiary" type="button" data-action="save-answer-memory" disabled={savingNote}
                        onClick={() => {
                          setSavingNote(true);
                          const scope = selectedScope ?? "scope:default";
                          const title = deriveNoteTitle(content, selected?.title || `会话 #${selectedConversationId ?? ""}`);
                          void api.saveMemory(scope, {
                            title, body: content.slice(0, 8000), tier: "L2", domain: "general", deduplicate: true,
                          }).then(({ data }) => {
                            onToast(data.ok ? data.duplicate ? "相同内容已存为笔记。" : `已存入按需读取的记忆：${title}` : "存入记忆失败，可能触发内容拦截或权限限制。");
                          }).catch(() => onToast("连接中断，未能存入记忆。")).finally(() => setSavingNote(false));
                        }}>存为笔记</Button>
                      <Button hierarchy="tertiary" type="button" data-action="save-answer-workspace"
                        onClick={() => setSaveToWorkspaceText(content)}>另存回复到工作区</Button>
                    </>}
                    {turn.user?.canBranch && turn.user.entryId !== undefined && message.entryId !== undefined &&
                      <Button hierarchy="tertiary" data-action="retry-message" disabled={!canChangeHistory}
                        onClick={() => void branch(turn.user!.entryId!)}>重新生成</Button>}
                  </div>}
                </div>;
              })}</div>}
            </div>
          );})}
          {snapshot?.livePartial && (
            <div data-live-partial className="chat-answer" aria-label="实时流式生成中">
              <div data-live-partial-text><ChatMarkdown text={snapshot.livePartial.text} /></div>
              {snapshot.livePartial.pendingText && !snapshot.livePartial.text &&
                <span className="text-sm text-muted">正在保存首段…</span>}
            </div>
          )}

          {/* Business Decision Cards (§3.2) */}
          {(snapshot?.businessDecisions ?? []).map((d) => (
            <InlineDecisionCard
              key={`${d.decisionId}:v${d.version}`}
              principalId={principalId}
              decision={d}
              answerSource="card"
              onUpdated={refreshAfterAction}
            />
          ))}

          {/* Routine Draft Cards (§3.3) */}
          {(snapshot?.routineDrafts ?? []).map((draftItem) => (
            <InlineRoutineDraftCard
              key={`${draftItem.draftId}:v${draftItem.version}`}
              draft={draftItem}
              onUpdated={refreshAfterAction}
            />
          ))}

          {/* Inline Approval Cards */}
          {(snapshot?.proposals ?? []).map((p) => (
            <InlineApprovalCard
              clockOffset={clockOffset}
              key={`${p.runtimeEpoch}:${p.proposalId}`}
              principalId={principalId}
              proposal={p}
              onUpdated={refreshAfterAction}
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
                onToggle={(event) => {
                  const receipt = event.currentTarget;
                  if (receipt.open) requestAnimationFrame(() => {
                    if (receipt.scrollHeight > (chatStream.current?.clientHeight ?? 0)) {
                      receipt.scrollIntoView({ block: "start" });
                    } else receipt.scrollIntoView({ block: "nearest" });
                  });
                }}
                data-work-receipt={latestRun.runId}
                className="bg-canvas border border-line rounded-xl p-3 text-xs text-ink"
              >
                <summary className="cursor-pointer font-semibold text-ink flex flex-wrap items-center justify-between gap-2">
                  <span>
                    工作回执 · {RUN_STATUS_LABELS[latestRun.status] ?? latestRun.status}
                    {latestRun.failureReason === "turn_limit" && " · 已达工具轮次上限，任务未完成。请核对最后结果后决定是否继续。"}
                    {latestRun.failureReason === "watchdog_loop" && " · 多次尝试没有新进展，已停止。请核对文件和测试结果后换一种做法。"}
                    {latestRun.durationMs !== null ? ` · ${(latestRun.durationMs / 1000).toFixed(1)}s` : ""}
                  </span>
                  <span className="font-mono text-xs text-muted"
                    title={[exactMoney(latestRun.cost.settledMu), exactMoney(latestRun.cost.heldMu), exactMoney(latestRun.cost.conservativeMu)].join(" / ")}>
                    {latestRun.cost.attributed ? `已结算 ${money.format(latestRun.cost.settledMu)}` : "费用待核对"}
                    {latestRun.cost.heldMu > 0 ? ` · 临时预留 ${money.format(latestRun.cost.heldMu)}` : ""}
                    {latestRun.cost.conservativeMu > 0 ? ` · 保守占用 ${money.format(latestRun.cost.conservativeMu)}` : ""}
                  </span>
                </summary>
                <div className="mt-2 pt-2 border-t border-line space-y-1 text-xs">
                  {renderRunDetails(latestRun)}
                  {onOpenAuditLog && (
                    <button
                      type="button"
                      data-action="receipt-open-audit"
                      onClick={() => onOpenAuditLog({ runId: latestRun.runId })}
                      className="text-accent font-semibold hover:underline"
                    >
                      在操作记录中核对
                    </button>
                  )}
                </div>
              </details>
            );
          })}
          {snapshot?.budgetDenials && snapshot.budgetDenials.length > 0 && (
            <details className="bg-critical-surface border border-line rounded-xl p-3 space-y-1">
              <summary className="cursor-pointer text-xs font-bold text-critical">发送拦截记录（{snapshot.budgetDenials.length}）</summary>
              {snapshot.budgetDenials.map((d) => <div key={d.seq} className="break-words text-xs text-critical">{["disclosure_denied","source_read_revoked"].includes(d.code) ? "资料授权不足，请检查当前对话及历史引用，在新对话继续。" : "发送已被拦截"}<details><summary>技术详情</summary>[{d.code}] {d.message}</details></div>)}
            </details>
          )}

        </div>

        {/* Composer */}
        {selectedConversationId && <div className="chat-composer" data-attachment-drop={draggingFiles || undefined} onPointerDown={keepComposerFocus}
          onDragOver={(event) => {
            if (!attachmentEnabled || !event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            setDraggingFiles(true);
          }} onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDraggingFiles(false);
          }} onDrop={(event) => {
            if (!attachmentEnabled || !event.dataTransfer.files.length) return;
            event.preventDefault();
            setDraggingFiles(false);
            void addAttachments(Array.from(event.dataTransfer.files));
          }}>
          <div className="composer-inner">
            {draggingFiles && <p className="attachment-drop-hint" role="status">松开以添加附件</p>}
            {attachments.length > 0 && <ChatAttachmentCards items={attachments} metaById={attachmentMeta} disabled={sending} removed={removeAttachment} />}
            {attachments.length > 0 && <>
              <label className="attachment-authorize">
                <input type="checkbox" checked={authorizedAttachments} disabled={!attachmentEnabled || !destinationFingerprint || sending}
                  onChange={(event) => {
                    setAttachmentConsent(event.target.checked ? destinationFingerprint ?? null : null);
                    if (!event.target.checked) setRememberConsent(false);
                  }} />
                确认将上述附件发送给 {attachmentDestination?.modelId ?? "当前模型"}
              </label>
              {authorizedAttachments && <label className="attachment-authorize">
                <input type="checkbox" checked={rememberConsent} disabled={sending}
                  onChange={(event) => setRememberConsent(event.target.checked)} />
                本对话发给同一模型的后续附件沿用确认
              </label>}
              {!authorizedAttachments && <p id="attachment-send-reason" className="text-xs text-muted">
                {destinationFingerprint ? "请先确认附件发送范围，才能发送。" : "当前模型尚不可接收附件。"}
              </p>}
            </>}
            {showLatest && <button type="button" className="mb-2 text-xs font-semibold text-accent"
              onClick={() => {
                followLatest.current = true;
                if (chatStream.current) chatStream.current.scrollTop = chatStream.current.scrollHeight;
                setShowLatest(false);
              }}>跳到最新</button>}
            {disclosureBlocked && (
              <div role="status" className="mb-2 space-y-1 rounded-lg bg-caution-surface p-2 text-xs text-caution">
                <p>这次请求包含未获准发送给当前模型的资料，已在本机拦截。</p>
                {["workspace_read", "workspace"].includes(lastDenial.sourceType ?? "") &&
                  <p>请检查当前对话历史中的文件引用。已撤权的文件不能随历史发送，请在新对话继续。</p>}
                <div className="flex flex-wrap gap-3">
                  {lastDenial.sourceType === "memory" &&
                    <button type="button" className="font-semibold underline" onClick={onOpenMemory}>管理记忆授权</button>}
                  {onOpenWorkspaceSettings && ["workspace_read", "workspace"].includes(lastDenial.sourceType ?? "") &&
                    <button type="button" className="font-semibold underline" onClick={() => onOpenWorkspaceSettings()}>前往工作区授权</button>}
                  {onOpenConnectors && ["imap", "github_mcp"].includes(lastDenial.sourceType ?? "") &&
                    <button type="button" className="font-semibold underline" onClick={onOpenConnectors}>管理连接器授权</button>}
                  {lastUser && <button type="button" className="font-semibold underline"
                    onClick={() => {
                      const text = extractPlainMessageText(lastUser.content);
                      const paths: string[] = [];
                      const draft = text.replace(/^(?:请先读取(?: Vault |工作区)文件 \x60[^\x60\r\n]+\x60(?:\r?\n|$))+/u, prefix => {
                        for (const match of prefix.matchAll(/\x60([^\x60]+)\x60/gu)) paths.push(match[1]!);
                        return "";
                      });
                      void onCreateConversation(draft, undefined, paths);
                    }}>在新对话重试这条消息</button>}
                </div>
              </div>
            )}
            {revocationStopped && (
              <div role="status" data-revocation-stopped className="mb-2 space-y-1 rounded-lg bg-caution-surface p-2 text-xs text-caution">
                <p>当前运行因原授权已撤销或失效而停止，未继续发送或执行后续工具。已核对或更新授权后，请直接发起新消息。</p>
                {onOpenWorkspaceSettings && (
                  <button type="button" className="font-semibold underline" onClick={() => onOpenWorkspaceSettings()}>前往工作区授权</button>
                )}
              </div>
            )}
            {blocked && !disclosureBlocked && (
              <p role="alert" className="mb-2 text-xs text-critical">
                {lastDenial.code.includes("budget") ? "本次请求未发出，可用额度不足以预留。" : "本机拦截了发送。可展开上方记录查看原因。"}
                {lastDenial.upperMu != null && lastDenial.availableMu != null &&
                  ` 当时${lastDenial.code === "day_budget_exceeded" ? "当日" : "任务"}可用 ${money.format(Math.max(0, lastDenial.availableMu))}，需预留 ${money.format(lastDenial.upperMu)}。预留按单次上限计算。`}
              </p>
            )}
            {workspaceAccess && workspaceAccess.id === selectedConversationId && !modelTest &&
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted" title="关闭后本会话不能调用任何工具，包括读取文件和网页。已有对话内容保留。">
                {workspaceAccess.paused ? "本会话已暂停所有工具" : workspaceAccess.analysis ? "仅分析 · 限已授权读取" : workspaceAccess.trusted ? "可信本机 · 仅原页任务" : "受管 · 工具按授权使用"}
                {!workspaceAccess.paused && !workspaceAccess.trusted && !workspaceAccess.canRead && <span> · 工作区未配置或缺少读权</span>}
                {!workspaceAccess.trusted && !workspaceAccess.analysis && !workspaceAccess.paused && !snapshot?.messages.length &&
                  <button type="button" className="text-accent" disabled={sending || switchingAccess}
                    title="本对话只保留授权读取，恢复写入需新开对话"
                    onClick={async () => {
                      setSwitchingAccess(true);
                      try {
                        const {data} = await api.workspaceAccess(workspaceAccess.id,activeRuntimeEpoch,undefined,true);
                        if (!data.ok) throw Error();
                        setWorkspaceAccess(old => old?.id === workspaceAccess.id ? {...old,...data} : old);
                      } catch { setChatError('未能切换到仅分析，请核对授权或新开对话。'); } finally { setSwitchingAccess(false); }
                    }}>仅分析</button>}
                {onOpenWorkspaceSettings && <button type="button" className="text-accent" onClick={() => onOpenWorkspaceSettings()}>查看授权</button>}
                <button type="button" className="text-accent" data-action="toggle-workspace" disabled={switchingAccess || sending}
                  onClick={async () => {
                    setSwitchingAccess(true);
                    try {
                      const { data } = await api.workspaceAccess(workspaceAccess.id, activeRuntimeEpoch, !workspaceAccess.paused);
                      if (!data.ok) throw new Error();
                      if (data.paused) setReferences([]);
                      setWorkspaceAccess(current => current?.id === workspaceAccess.id ? { ...current, ...data } : current);
                    } catch { setChatError("本会话的工具状态未确认，请刷新核对。"); }
                    finally { setSwitchingAccess(false); }
                  }}>{workspaceAccess.paused ? "恢复本会话工具" : "关闭本会话所有工具"}</button>
              </div>}
            {memoryContext?.available && !modelTest && selectedScope === memoryContext.scopeId && memoryContext.notes.length > 0 && (
              <details className="mb-2 text-xs text-muted">
                <summary className="cursor-pointer">自动记忆 · {memoryContext.notes.filter((note) => note.authorized).length} 条已授权</summary>
                <ul className="mt-1 space-y-1 pl-3">
                  {memoryContext.notes.map((note) => <li key={note.noteId}>{note.title} · {note.authorized ? "可用于当前模型" : "跳过"}</li>)}
                </ul>
                <button type="button" className="mt-1 font-semibold underline" onClick={onOpenMemory}>管理记忆授权</button>
              </details>
            )}
            {selectedConversationId && snapshot?.isActiveEpoch && snapshot.runtimeEpoch===activeRuntimeEpoch &&
              snapshot.conversationId===selectedConversationId && !snapshot.revokedSourceCount && !modelTest &&
              <TaskFacts key={projectKey} principal={principalId} epoch={activeRuntimeEpoch}
                conversation={selectedConversationId} latest={snapshot.chatCommands.at(-1)?.chatKey}
                refresh={JSON.stringify([runs[0]?.updatedAt,sending,chatError])}/>}
            {chatError && <p role="alert" className="mb-2 text-xs text-critical">{chatError}</p>}
            {foreground?.reviewLocal && <p role="status" data-local-review className="mb-2 text-xs text-muted">
              本机任务已中断。先核查项目回执和实际文件，结果不明时请勿重跑。已记住且仍有效的委托可发送新消息，一次性委托请另开对话重新授权。
            </p>}
            {(foreground?.running || foreground?.canContinue) && (
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                {foreground.running && (
                  <>
                    <button type="button" data-action="abort-generation" disabled={pendingControl}
                      onClick={() => void control("abort")}
                      className="min-h-9 rounded-lg border border-line px-3 font-semibold text-ink hover:bg-filled disabled:opacity-50">
                      停止
                    </button>
                    {!foreground.local && <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-line px-3">
                      <input type="checkbox" checked={steer} onChange={(event) => setSteer(event.target.checked)} />
                      插话纠偏
                    </label>}
                  </>
                )}
                {foreground.canContinue && (
                  <button type="button" data-action="continue-generation" disabled={pendingControl}
                    onClick={() => void control("continue")}
                    className="min-h-9 rounded-lg border border-line px-3 font-semibold text-ink hover:bg-filled disabled:opacity-50">
                    继续运行
                  </button>
                )}
              </div>
            )}
            <div className="composer-frame">
              {attachmentEnabled && <>
                <input type="file" multiple hidden ref={fileInput} data-attachment-input onChange={(event) => {
                  void addAttachments(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }} />
                <Button hierarchy="tertiary" type="button" aria-label="添加附件" data-action="add-attachment"
                  onClick={() => fileInput.current?.click()} disabled={uploading || sending}>{uploading ? "上传中…" : "添加附件"}</Button>
                <Button hierarchy="tertiary" type="button" aria-label="引用工作区文件" data-action="reference-workspace-file"
                  onClick={() => setWorkspaceRefOpen(true)} disabled={sending || workspaceAccess?.paused}>工作区</Button>
              </>}
              {managedFile && <button type="button" disabled={sending} onClick={()=>setManagedFile(undefined)}>
                受管引用 · {managedFile.path} · {managedFile.version.slice(0,8)} ×</button>}
              {!!references.length && <div className="composer-files">{references.map(path =>
                <button key={path} type="button" disabled={sending} aria-label={"移除 " + path}
                  onClick={() => setReferences(list => list.filter(p => p !== path))}>{path} ×</button>)}</div>}
              {snapshot?.thinking && snapshot.thinking.supported.length > 1 && <label className="thinking-control">
                思考 <SelectField aria-label="思考档位" value={snapshot.thinking.level} disabled={savingThinking}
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
                </SelectField>
              </label>}
              <TextArea
                data-chat-input
                ref={composerInput}
                aria-label="消息"
                rows={1}
                disabled={creatingConversation || !selectedConversationId}
                readOnly={sending}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onPaste={(event) => {
                  if (!attachmentEnabled) return;
                  const files = Array.from(event.clipboardData.files);
                  if (files.length) {
                    event.preventDefault();
                    void addAttachments(files);
                  }
                }}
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
                aria-describedby={attachments.length && !authorizedAttachments ? "attachment-send-reason" : undefined}
                disabled={creatingConversation || !selectedConversationId || (!chatInput.trim() && !attachments.length && !references.length && !managedFile) || uploading || sending || Boolean(messageAction) ||
                  (attachments.length > 0 && (!attachmentEnabled || !authorizedAttachments))}
                onClick={() => void handleSend()}
                className="composer-send"
              >
                {steer && foreground?.running ? "发送纠偏" : "发送"}
              </Button>
            </div>
            <Composer.Footer className="composer-footer">
              {model && <button className="composer-model" title={model.modelId} type="button"
                onClick={onOpenModelSettings} disabled={!onOpenModelSettings}>
                <span>{model.modelId}</span><small>{model.slotName}</small>
              </button>}
              {usage && totalInput > 0 && <span title="缓存读取占上次请求输入 Token 的比例">缓存 {Math.round(usage.cacheRead / totalInput * 100)}%</span>}
              {settledMu !== undefined && <span>会话已结算 <Money mu={settledMu} /></span>}
              {model && contextUsed !== undefined && contextPercent !== undefined && <span data-context-watermark className="inline-flex items-center gap-2"
                title={`估算 ${contextUsed} / ${model.contextWindow} Token${snapshot?.handoffAvailable ? "" : "（在连接器中配置摘要模型槽位后可启用独立交接摘要）"}`}>
                上下文约 {contextPercent}%{contextPercent >= 75 ? (snapshot?.handoffAvailable
                  ? " · 可继续，压缩或生成摘要会调用模型" : " · 可继续，压缩会调用模型") : ""}
                <progress aria-label="上下文估算占用" value={contextUsed} max={model.contextWindow} />
              </span>}
            </Composer.Footer>
            <div className="composer-status" role="status">
              {!foreground?.running && snapshot?.streamMetrics?.firstTokenMs != null && <span data-metric-first-token title="上次模型请求，可能包含思考">首 Token {snapshot.streamMetrics.firstTokenMs} ms</span>}
              {selectedConversationId && <span>Enter 发送 · Shift+Enter 换行</span>}
              {selectedConversationId && sseStatus !== "已连接" && <span data-connection-issue>{sseStatus}</span>}
              {chatFeedback && !chatError && !blocked && !snapshot?.livePartial &&
                snapshot?.messages.at(-1)?.role !== "assistant" && <span>{chatFeedback}</span>}
            </div>
          </div>
        </div>}
      </div>

      <ActivityPanel turn={focusedActivity} onClose={() => setActivityTurn(undefined)}
        workerActivity={background.filter((worker) => worker.activity).map((worker) =>
          <div key={worker.taskId} className="px-3 py-2 text-xs">Worker #{worker.taskId}{renderWorkerActivity(worker)}</div>)} />

      {workspaceRefOpen && (
        <WorkspaceReferenceModal selected={references}
          onOpenSettings={onOpenWorkspaceSettings}
          onClose={() => setWorkspaceRefOpen(false)}
          onSelect={(relPath) => {
            setReferences(list => list.includes(relPath) ? list.filter(path => path !== relPath) : [...list, relPath]);
          }}
        />
      )}
      {confirmCompaction && confirmCompaction === selectedConversationId && (
        <Modal.Root open onOpenChange={(open) => { if (!open) setConfirmCompaction(undefined); }}>
          <Modal.Portal>
            <Modal.Backdrop className="sheet-backdrop" />
            <Modal.Viewport className="settings-viewport">
              <Modal.Popup className="conversation-dialog">
                <Modal.Title>压缩上下文</Modal.Title>
                <Modal.Description>压缩会调用一次模型并计入预算，以摘要保留较早的对话内容。</Modal.Description>
                <div className="conversation-dialog-actions">
                  <Button hierarchy="tertiary" type="button" onClick={() => setConfirmCompaction(undefined)}>取消</Button>
                  <Button hierarchy="primary" type="button" data-action="confirm-compaction"
                    disabled={!canChangeHistory} onClick={() => { setConfirmCompaction(undefined); void compact(); }}>确认压缩</Button>
                </div>
              </Modal.Popup>
            </Modal.Viewport>
          </Modal.Portal>
        </Modal.Root>
      )}
      {saveToWorkspaceText !== null && (
        <SaveAnswerToWorkspaceModal
          content={saveToWorkspaceText}
          onOpenSettings={onOpenWorkspaceSettings}
          onClose={() => setSaveToWorkspaceText(null)}
          onSaved={(relPath) => {
            setSaveToWorkspaceText(null);
            onToast(`已保存到工作区：${relPath}`);
          }}
        />
      )}

      {/* Desktop Right Inspector */}
      {desktopInspectorOpen && (
        <aside className="hidden xl:flex w-80 shrink-0 bg-canvas border-l border-line flex-col">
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
            className="flex-1 bg-overlay"
            onClick={() => setMobileInspectorOpen(false)}
          />
          <div className="w-80 max-w-[90vw] bg-canvas  border-l border-line h-full flex flex-col">
            <div className="p-2 border-b border-line flex justify-end">
              <button
                type="button"
                data-close-drawer="inspector"
                onClick={() => setMobileInspectorOpen(false)}
                className="text-xs px-2.5 py-1 rounded border border-line text-ink"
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
