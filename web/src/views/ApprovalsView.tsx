import { MaterialProjectLink } from "./ProjectLinks";
import { useTodoEditor } from "./useTodoEditor";
import { SelectField } from "../components/SelectField";
import { ArchiveDrawer, warningName } from "./ArchiveDrawer";
import { WikiEvidence } from "./WikiEvidence";
import { usePersonalTodos } from "./usePersonalTodos";
import { useWikiReview } from "./useWikiReview";
import { RememberedRules } from "../components/RememberedRules";
import { RadarInbox } from "./RadarInbox";
import {
  CaptureComposer,
  COGNITIVE_VIEW_LABELS,
  ITEM_ERROR_LABELS,
  itemProgress, itemError,
  PROPOSAL_STATE_LABELS,
  RELATION_LABELS,
  VERDICT_LABELS,
  VERDICT_TONES,
} from "./CognitiveInbox";
import { Button, Card, PageHeader, Section } from "@earendil-works/elanor-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  cognitiveApi,
  type BusinessDecisionView,
  type CognitiveItemView,
  type CognitiveView,
  type PersonalTodoView,
  type ProposalView,
  type RuleItem,
  type RoutineDraftView,
  type WikiProposalView,
} from "../client/api";
import { subscribeAppEvents } from "../client/events";
import { InlineApprovalCard } from "../components/InlineApprovalCard";
import { InlineDecisionCard } from "../components/InlineDecisionCard";
import { InlineRoutineDraftCard } from "../components/InlineRoutineDraftCard";
import { clearDraft, draftKey } from "../client/tab-drafts";

function WatchHint({ todo }: { todo: PersonalTodoView }) {
  const hint = todo.watchHint;
  return hint ? <span className="text-xs text-muted" data-watch-todo-hint>
    关注编号 {hint.suffix} · 第 {hint.seq} 次
  </span> : null;
}

export type InboxTab = "items" | "proposals" | "todos" | "briefing" | "rules" | "approvals";

interface ApprovalsViewProps {
  vaultEnabled: boolean;
  principalId: string;
  reminders: PersonalTodoView[];
  onFollowUpTodo: (todoId: string) => Promise<void>;
  onJumpToConversation: (conversationId: string) => void;
  onGlobalRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onOpenVaultFile: (path: string) => void;
  onResearch?: (itemId: string) => void;
  onWatch?: (proposalId: string) => void;
  onWatchParent?: (proposalId?: string) => void;
  cognitiveItemId?: string;
  onPendingWiki?: (count: number) => void;
  inboxTab?: InboxTab;
  proposalId?: string;
  onNavigate?: (tab: InboxTab, id?: string) => void;
  captureRequest?: number;
  onCreateConversation: (draft?: string, title?: string) => Promise<void>;
  settingsOpen?: boolean;
}

export const ApprovalsView: React.FC<ApprovalsViewProps> = ({
  principalId,
  vaultEnabled, reminders: alerts,
  onFollowUpTodo,
  onJumpToConversation,
  onGlobalRefresh,
  onToast,
  onCreateConversation,
  onOpenVaultFile,
  onResearch,
  onWatch,
  onWatchParent,
  cognitiveItemId, inboxTab, proposalId, onNavigate, onPendingWiki,
  captureRequest = 0,
  settingsOpen = false,
}) => {
  // Governance state
  const [clockOffset, setClockOffset] = useState(0);
  const [approvals, setApprovals] = useState<ProposalView[]>([]);
  const [decisions, setDecisions] = useState<BusinessDecisionView[]>([]);
  const { editingTodo, editTodo, resetTodoForm, renderTodoForm } = useTodoEditor(onToast);
  const [rules, setRules] = useState<RuleItem[]>([]);
  const [history, setHistory] = useState(false);
  const [actingOnReminder, setActingOnReminder] = useState<string | null>(null);
  const [routineDraft, setRoutineDraft] = useState<RoutineDraftView | null>(null);
  const [drafting, setDrafting] = useState(false);

  // Cognitive inbox state
  const [cogChecked, setCogChecked] = useState(false);
  const [cogVisible, setCogVisible] = useState(false);
  const [canCapture, setCanCapture] = useState(false);
  const [items, setItems] = useState<CognitiveItemView[]>([]);
  const [pinFailed, setPinFailed] = useState(false);
  const [pinnedItem, setPinnedItem] = useState<CognitiveItemView>();
  const [proposals, setProposals] = useState<WikiProposalView[]>([]);
  const [cogView, setCogView] = useState<CognitiveView>("active");
  const [hideSkipped, setHideSkipped] = useState(false);
  const [itemPage, setItemPage] = useState(0);
  const [proposalPage, setProposalPage] = useState(0);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [wrapDiff, setWrapDiff] = useState(true);
  const [cogRefresh, setCogRefresh] = useState(0);

  // Master-detail workbench navigation state
  const [activeTab, setActiveTab] = useState<InboxTab>("items");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState("");
  useEffect(() => {
    if (!receipt) return;
    const timer = setTimeout(() => setReceipt(""), 8000);
    return () => clearTimeout(timer);
  }, [receipt]);
  const [archivePath, setArchivePath] = useState<string>();
  const [captureOpen, setCaptureOpen] = useState(false);
  const [mobileDetail, setMobileDetail] = useState(false);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const savedScrollTopRef = useRef(0);
  const itemCardRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const proposalCardRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const focusedCaptureReqRef = useRef(0);

  const { todos, reminders, refreshTodos, lostEditor, maskEditor } =
    usePersonalTodos(alerts, activeTab === "todos" || (cogChecked && !cogVisible), editingTodo);
  const pending = approvals.filter((item) => item.approvalState === "PENDING" && !item.expired);
  const pendingDecisions = decisions.filter((d) => d.state === "PENDING");
  const displayedApprovals = history ? approvals.filter((item) => item.approvalState !== "PENDING" || item.expired) : pending;
  const openTodos = todos.filter((t) => t.status === "OPEN");
  const [pendingWikiCount, setPendingWikiCount] = useState(0);
  const urgentGovCount = pending.length + pendingDecisions.length;

  const pinnedId = useRef(cognitiveItemId);
  pinnedId.current = cognitiveItemId;
  const reloadCognitive = useCallback(() => setCogRefresh((v) => v + 1), []);

  const governanceSeq = useRef(0);
  const loadGovernance = useCallback(async () => {
    const seq = ++governanceSeq.current;
    const [aRes, dRes, rRes] = await Promise.all([
      api.listApprovals(),
      api.listDecisions(),
      api.listRules(),
      refreshTodos(),
    ]);
    if (seq !== governanceSeq.current) return;
    if (aRes.data.ok) {
      for (const item of aRes.data.approvals) {
        if (item.approvalState !== "PENDING" || item.expired || item.draftRedacted) {
          clearDraft(draftKey(principalId, item.runtimeEpoch, item.conversationId, "approval", item.proposalId));
        }
      }
      setClockOffset(aRes.data.serverNow - Date.now());
      setApprovals(aRes.data.approvals);
    }
    if (dRes.data.ok) {
      for (const item of dRes.data.decisions) {
        if (item.state !== "PENDING") {
          clearDraft(draftKey(principalId, item.runtimeEpoch, item.conversationId, "decision", item.decisionId));
        }
      }
      setDecisions(dRes.data.decisions);
    }
    if (rRes.data.ok) setRules(rRes.data.rules);
  }, [principalId, refreshTodos]);

  useEffect(() => {
    void loadGovernance().catch(() => onToast("无法加载审批和规则，请刷新重试。"));
    return () => { governanceSeq.current++; };
  }, [loadGovernance]);

  useEffect(() => {
    if (!vaultEnabled) {
      setItems([]); setProposals([]); setCogVisible(false); setCogChecked(true); setCanCapture(false);
      return;
    }
    let active = true;
    void Promise.all([
      cognitiveApi.items(itemPage * 20, cogView, hideSkipped),
      cognitiveApi.proposals(proposalPage * 20),
    ]).then(([iRes, pRes]) => {
      if (!active) return;
      const isVisible = iRes.status !== 404 && iRes.data.error !== "cognitive_forbidden" && iRes.data.ok && pRes.data.ok;
      setCogVisible(isVisible);
      setCanCapture(iRes.data.ok && iRes.data.canCapture);
      const nextItems = iRes.data.ok ? iRes.data.items : [];
      const nextProposals = pRes.data.ok ? pRes.data.proposals : [];
      setItems(nextItems);
      setProposals(nextProposals);
      const count = pRes.data.pendingCount ?? 0;
      setPendingWikiCount(count);
      onPendingWiki?.(count);
      setCogChecked(true);
      setSelectedItemId((prev) => {
        if (prev && (prev === pinnedId.current || nextItems.some((item) => item.id === prev))) return prev;
        return nextItems[0]?.id ?? null;
      });
      setSelectedProposalId((prev) => {
        if (prev && nextProposals.some((p) => p.id === prev)) return prev;
        return nextProposals[0]?.id ?? null;
      });
    }).catch(() => {
      if (active) setCogChecked(true);
    });
    return () => { active = false; };
  }, [vaultEnabled, cogRefresh, itemPage, proposalPage, settingsOpen, cogView, hideSkipped, onPendingWiki]);

  useEffect(() => {
    if (!inboxTab) return;
    setActiveTab(inboxTab);
    if (proposalId) setSelectedProposalId(proposalId);
    setMobileDetail(Boolean(proposalId || cognitiveItemId));
  }, [inboxTab, proposalId, cognitiveItemId]);

  useEffect(() => {
    setPinnedItem(undefined);
    setPinFailed(false);
    if (!cognitiveItemId) return;
    setActiveTab("items");
    setSelectedItemId(cognitiveItemId);
    setMobileDetail(true);
  }, [cognitiveItemId]);

  useEffect(() => {
    if (!vaultEnabled || !cognitiveItemId || items.some(item => item.id === cognitiveItemId)) {
      setPinnedItem(undefined);
      setPinFailed(false);
      return;
    }
    let active = true;
    function update(item?: CognitiveItemView) {
      if (!active) return;
      setPinnedItem(item);
      setPinFailed(!item);
    }
    void cognitiveApi.item(cognitiveItemId).then(({ data }) => {
      update(data.ok ? data.item : undefined);
    }).catch(() => update());
    return () => { active = false; };
  }, [vaultEnabled, cognitiveItemId, items, settingsOpen]);

  useEffect(() => {
    if (captureRequest > 0) {
      setActiveTab("items");
      setCaptureOpen(true);
      setMobileDetail(false);
    }
  }, [captureRequest]);

  useEffect(() => {
    if (captureRequest > 0 && captureRequest !== focusedCaptureReqRef.current && cogVisible && canCapture) {
      focusedCaptureReqRef.current = captureRequest;
      requestAnimationFrame(() => document.getElementById("batch-paste")?.focus());
    }
  }, [captureRequest, cogVisible, canCapture]);

  useEffect(() => {
    return subscribeAppEvents(
      ["open", "cognitive_snapshot", "cognitive_item_updated", "wiki_proposal_created", "wiki_proposal_updated"],
      reloadCognitive,
    );
  }, [reloadCognitive]);

  const submitting = useRef(new Set<string>());
  const performCognitive = async (key: string, action: () => Promise<void>) => {
    if (submitting.current.has(key)) return;
    submitting.current.add(key);
    setBusyIds((prev) => new Set(prev).add(key));
    try {
      await action();
      reloadCognitive();
    } catch {
      onToast("操作未完成，请稍后重试。");
    } finally {
      submitting.current.delete(key);
      setBusyIds((prev) => new Set([...prev].filter((id) => id !== key)));
    }
  };

  React.useLayoutEffect(() => { if (lostEditor) resetTodoForm(); }, [lostEditor, resetTodoForm]);

  const actOnReminder = async (todo: PersonalTodoView, action: "done" | "snooze" | "follow-up") => {
    setActingOnReminder(todo.todoId);
    try {
      if (action === "follow-up") {
        await onFollowUpTodo(todo.todoId);
        return;
      }
      const result = action === "done"
        ? await api.setTodoStatus(todo.todoId, "DONE", todo.version)
        : await api.snoozeTodo(todo.todoId, todo.version);
      if (!result.data.ok) onToast(result.data.error ?? "无法更新提醒。");
      await loadGovernance();
    } catch {
      onToast("连接未恢复，请稍后重试。");
    } finally {
      setActingOnReminder(null);
    }
  };

  const renderReminders = () =>
    reminders.length > 0 ? (
      <Section.Root className="space-y-2" data-todo-reminders>
        <h4 className="text-xs font-semibold text-critical">⚠ 已到期提醒 ({reminders.length})</h4>
        {reminders.map((todo) => (
          <Card render={<article />} key={todo.todoId} data-todo-reminder={todo.todoId}
            className="rounded-xl border border-line bg-critical-surface p-3 text-xs">
            <div className="font-semibold text-ink break-words">{todo.title}</div>
            <WatchHint todo={todo} />
            {todo.notes && <p className="mt-1 break-words text-xs text-muted">{todo.notes}</p>}
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              {([
                ["done", "已完成"],
                ["snooze", "延后 1 小时"],
                ["follow-up", "交给 Pi 处理"],
              ] as const).map(([action, label]) => (
                <Button hierarchy="tertiary" key={action} type="button" disabled={actingOnReminder !== null}
                  data-reminder-action={action}
                  onClick={() => void actOnReminder(todo, action)}
                  className="min-h-9 rounded-md border border-line bg-canvas px-2.5 text-critical disabled:opacity-50">
                  {label}
                </Button>
              ))}
            </div>
          </Card>
        ))}
      </Section.Root>
    ) : null;

  const renderGovernanceApprovals = () => (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <Button hierarchy="tertiary" type="button" aria-pressed={!history} onClick={() => setHistory(false)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${!history ? "bg-solid text-on-solid" : "border border-line bg-canvas text-ink"}`}>
              待处理 ({pending.length})
            </Button>
            <Button hierarchy="tertiary" type="button" aria-pressed={history} onClick={() => setHistory(true)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${history ? "bg-solid text-on-solid" : "border border-line bg-canvas text-ink"}`}>
              历史 ({approvals.length - pending.length})
            </Button>
          </div>
          <Button hierarchy="tertiary" type="button" onClick={() => void loadGovernance()}
            className="text-xs px-2.5 py-1 rounded-lg border border-line bg-canvas text-ink">
            刷新队列
          </Button>
        </div>
        {displayedApprovals.length === 0 ? (
          <div className="bg-surface border border-line rounded-xl p-4 text-xs text-muted">
            {history ? "暂无审批历史" : "当前没有待处理的外部操作审批"}
          </div>
        ) : (
          <div className="space-y-3">
            {displayedApprovals.map((p) => (
              <InlineApprovalCard
                clockOffset={clockOffset}
                key={`${p.runtimeEpoch}:${p.proposalId}`}
                principalId={principalId}
                proposal={p}
                showJumpButton
                onJumpToConversation={onJumpToConversation}
                onUpdated={async () => {
                  await loadGovernance();
                  await onGlobalRefresh();
                }}
              />
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3" data-decisions-section>
        <h3 className="text-sm font-semibold text-ink">待回答事项 ({pendingDecisions.length})</h3>
        {decisions.length === 0 ? (
          <div className="bg-surface border border-line rounded-xl p-4 text-xs text-muted">
            当前没有待回答的业务问题
          </div>
        ) : (
          <div className="space-y-3">
            {decisions.map((d) => (
              <InlineDecisionCard
                key={`${d.decisionId}:v${d.version}`}
                principalId={principalId}
                decision={d}
                answerSource="inbox"
                showJumpButton
                onJumpToConversation={onJumpToConversation}
                onUpdated={async () => {
                  await loadGovernance();
                  await onGlobalRefresh();
                }}
              />
            ))}
          </div>
        )}
      </div>

      <details className="text-xs rounded-xl border border-line bg-surface p-3">
        <summary className="cursor-pointer font-medium text-ink">哪些操作需要审批？</summary>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">
          <div className="bg-canvas border border-line rounded-lg p-3 space-y-1">
            <div className="font-semibold text-positive">已授权读取</div>
            <div className="text-muted leading-relaxed">在授权范围内读取。向模型发送资料还需满足披露许可。</div>
          </div>
          <div className="bg-canvas border border-line rounded-lg p-3 space-y-1">
            <div className="font-semibold text-accent">首次确认 / 记住规则</div>
            <div className="text-muted leading-relaxed">本地受管写、草稿与例程创建启用，支持可随时撤销的作用域规则。</div>
          </div>
          <div className="bg-canvas border border-line rounded-lg p-3 space-y-1">
            <div className="font-semibold text-caution">逐次确认</div>
            <div className="text-muted leading-relaxed">发送邮件和写入 GitHub 都需要逐次批准。请核对目标和内容。</div>
          </div>
        </div>
      </details>
    </div>
  );

  const renderTodosSection = () => (
    <div className="space-y-3" data-todos-section>
      <h3 className="text-sm font-semibold text-ink">
        个人待办 ({openTodos.length} 待完成 / 共 {todos.length})
      </h3>
      {!maskEditor && renderTodoForm(loadGovernance)}
      {routineDraft && (
        <InlineRoutineDraftCard key={`${routineDraft.draftId}:${routineDraft.version}`} draft={routineDraft} onToast={onToast}
          onUpdated={async () => {
            const res = await api.listRoutineDrafts(routineDraft.conversationId);
            const updated = res.data.drafts?.find((item) => item.draftId === routineDraft.draftId);
            if (res.data.ok) setRoutineDraft(current => current?.draftId === routineDraft.draftId &&
              current.version === routineDraft.version ? updated ?? null : current);
          }} />
      )}
      <div className="bg-canvas border border-line rounded-xl divide-y divide-line">
        {todos.length === 0 ? (
          <div className="p-4 text-xs text-muted">暂无个人待办</div>
        ) : (
          todos.map((t) => (
            <div key={t.todoId} data-todo-row={t.todoId} data-todo-status={t.status}
              className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5 min-w-0">
                <div className={`font-medium ${t.status === "DONE" ? "line-through text-muted" : "text-ink"}`}>{t.title}</div>
                <div className="text-xs text-muted flex flex-wrap gap-2">
                  <WatchHint todo={t} />
                  {t.dueAt !== null && <span>到期：{new Date(t.dueAt).toLocaleDateString()}</span>}
                  {t.remindAt !== null && <span>提醒：{new Date(t.remindAt).toLocaleString()}</span>}
                  {t.sourceLabel && <span>来源：{t.sourceLabel}</span>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button hierarchy="tertiary" type="button" className="text-accent" data-action="edit-todo" onClick={() => editTodo(t)}>编辑</Button>
                <Button hierarchy="tertiary" type="button" className="text-accent" onClick={() => void onCreateConversation(t.title)}>
                  在聊天中处理
                </Button>
                <Button hierarchy="tertiary" type="button" className="text-accent" data-action="draft-todo"
                  disabled={drafting || routineDraft?.state==="DRAFT"} onClick={async () => {
                  setDrafting(true);
                  try {
                    const current = await api.listRoutineDrafts("workspace");
                    if (!current.data.ok || !current.data.drafts) {
                      onToast("无法核对已有草稿，未创建例程。");
                      return;
                    }
                    const saved = current.data.drafts.find(d => d.state==="DRAFT" && d.sourceKind==="todo" &&
                      d.sourceTodoId===t.todoId && d.scopeId===t.scopeId);
                    if (saved) {
                      setRoutineDraft(saved);
                      onToast("已打开此前的草稿。请核对待办修改、计划和内容。");
                      return;
                    }
                    const res = await api.upsertRoutineDraft({
                      conversationId: "workspace", scopeId: t.scopeId, sourceKind: "todo", sourceTodoId: t.todoId,
                      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                      name: t.title, text: t.title, prompt: t.notes || t.title,
                    });
                    if (res.data.ok && res.data.draft) setRoutineDraft(res.data.draft);
                    else onToast(res.data.error ?? "无法起草例程");
                  } catch {onToast("无法核实例程草稿状态，请先检查已有草稿。")}
                  finally {setDrafting(false)}
                }}>起草例程</Button>
                {t.canOpenSourceConversation && t.sourceConversationId && (
                  <Button hierarchy="tertiary" type="button" onClick={() => onJumpToConversation(t.sourceConversationId!)}
                    className="px-2 py-1 rounded border border-line text-xs text-ink">
                    原会话
                  </Button>
                )}
                <Button hierarchy="tertiary" type="button" data-action="toggle-todo" onClick={async () => {
                  const next = t.status === "OPEN" ? "DONE" : "OPEN";
                  await api.setTodoStatus(t.todoId, next, t.version);
                  await loadGovernance();
                }} className="px-2.5 py-1 rounded border border-line bg-surface text-ink text-xs font-medium">
                  {t.status === "OPEN" ? "完成" : "重开"}
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );

  const activeProposal = proposals.find((p) => p.id === selectedProposalId) ?? proposals[0] ?? null;
  const watchParent = cogVisible && canCapture && !settingsOpen && activeTab === "proposals" &&
    activeProposal?.status === "APPLIED" && activeProposal.originKind === "ingest" ? activeProposal.id : undefined;
  React.useLayoutEffect(() => { onWatchParent?.(watchParent); }, [watchParent, onWatchParent]);
  const review = useWikiReview(cogVisible && activeTab === "proposals" && !settingsOpen && canCapture ? activeProposal : null,
    JSON.stringify([principalId, cogRefresh, mobileDetail]), reloadCognitive, onToast);

  // Governance-only layout when Cognitive Inbox is unavailable (Stage 2 / Strict / Unbound Vault)
  if (!cogVisible) {
    return (
      <section data-view-panel="approvals" className="governance-page custom-scroll">
        <div className="governance-content">
          <PageHeader.Root className="governance-heading">
            <PageHeader.Row>
              <PageHeader.Title level={1}>等你处理</PageHeader.Title>
            </PageHeader.Row>
          </PageHeader.Root>
          {cogChecked && (
            <div className="rounded-xl border border-line bg-surface px-4 py-3 text-xs text-muted">
              当前处于未获得 Vault 投递权限，仅展示治理审批、待回答决策、个人待办与记住规则。
            </div>
          )}
          {renderReminders()}
          {renderGovernanceApprovals()}
          {renderTodosSection()}
          <RememberedRules rules={rules} onUpdated={loadGovernance} onToast={onToast} />
        </div>
      </section>
    );
  }

  // Full Knowledge Inbox Master-Detail Workbench (Standard Vault bound)
  const visibleItems = pinFailed ? items.filter(item => item.id !== cognitiveItemId) : items;
  const displayItems = pinnedItem && !visibleItems.some(i => i.id === pinnedItem.id) ? [pinnedItem, ...visibleItems] : visibleItems;
  const activeItem = displayItems.find(i => i.id === selectedItemId) ??
    (selectedItemId === cognitiveItemId ? null : displayItems[0] ?? null);
  const activeItemIndex = activeItem ? displayItems.findIndex((i) => i.id === activeItem.id) : -1;
  const activeProposalIndex = activeProposal ? proposals.findIndex((p) => p.id === activeProposal.id) : -1;
  const linkedProposals = activeItem ? proposals.filter((p) => p.originId === activeItem.id) : [];

  const linkedPending = linkedProposals.filter(p => p.status === "PENDING" || p.status === "NEEDS_REVIEW");

  const openDetailOnMobile = () => {
    if (listScrollRef.current) savedScrollTopRef.current = listScrollRef.current.scrollTop;
    setMobileDetail(true);
  };

  const closeDetailOnMobile = () => {
    setMobileDetail(false);
    onNavigate?.(activeTab);
    requestAnimationFrame(() => {
      if (listScrollRef.current) listScrollRef.current.scrollTop = savedScrollTopRef.current;
      if (activeTab === "items" && activeItem) itemCardRefs.current.get(activeItem.id)?.focus();
      if (activeTab === "proposals" && activeProposal) proposalCardRefs.current.get(activeProposal.id)?.focus();
    });
  };

  function showItemPage(page: number) {
    // Leave explicit history/supplement targets when the user chooses a new slice.
    onNavigate?.("items");
    setPinnedItem(undefined);
    setPinFailed(false);
    setSelectedItemId(null);
    setItems([]);
    setItemPage(page);
    if (listScrollRef.current) listScrollRef.current.scrollTop = 0;
  }

  const stepSelection = (delta: -1 | 1) => {
    if (activeTab === "items" && displayItems.length > 0) {
      const next = displayItems[Math.max(0, Math.min(displayItems.length - 1, activeItemIndex + delta))];
      if (next) { setSelectedItemId(next.id); onNavigate?.("items", next.id); }
    } else if (activeTab === "proposals" && proposals.length > 0) {
      const next = proposals[Math.max(0, Math.min(proposals.length - 1, activeProposalIndex + delta))];
      if (next) { setSelectedProposalId(next.id); onNavigate?.("proposals", next.id); }
    }
  };

  const tabs: Array<{ id: InboxTab; label: string; count?: number }> = [
    { id: "items", label: "资料" },
    { id: "proposals", label: "提案", count: pendingWikiCount || undefined },
    { id: "todos", label: "待办", count: openTodos.length || undefined },
    { id: "briefing", label: "早报" },
    { id: "rules", label: "规则", count: rules.length || undefined },
  ];

  const breadcrumb = {
    items: "资料 / 阅读详情",
    proposals: "提案 / 差异审阅",
    todos: "待办 / 个人任务",
    briefing: "早报 / 雷达汇总",
    rules: "规则 / 记住的作用域授权",
    approvals: "外部审批与待回答决策",
  }[activeTab];

  return (
    <section
      data-view-panel="approvals"
      data-mobile-detail={mobileDetail ? "true" : undefined}
      className="inbox-workbench"
    >
      {archivePath && <ArchiveDrawer path={archivePath} close={() => setArchivePath(undefined)} />}
      {/* Left Master Column */}
      <div className="inbox-list-pane">
        <header className="inbox-pane-header">
          <h1>等你处理</h1>
          <Button
            hierarchy="tertiary"
            type="button"
            data-action="open-capture"
            aria-expanded={captureOpen}
            onClick={() => {
              setActiveTab("items");
              setCaptureOpen((prev) => {
                const next = !prev;
                if (next) requestAnimationFrame(() => document.getElementById("batch-paste")?.focus());
                return next;
              });
            }}
            className="btn-framed px-3 py-1.5 rounded-lg text-xs font-medium"
          >
            + 投递资料
          </Button>
        </header>

        <div className="inbox-tabs" role="tablist" aria-label="收件箱分类">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              data-inbox-tab={tab.id}
              className="inbox-tab"
              onClick={() => {
                setActiveTab(tab.id);
                onNavigate?.(tab.id);
                if (tab.id !== "items" && tab.id !== "proposals") setMobileDetail(false);
              }}
            >
              <span>{tab.label}</span>
              {tab.count !== undefined && <span className="inbox-tab-count">{tab.count >= 100 ? "99+" : tab.count}</span>}
            </button>
          ))}
        </div>

        {reminders.length > 0 && <div className="px-3 pt-2">{renderReminders()}</div>}

        {urgentGovCount > 0 && (
          <button
            type="button"
            className="inbox-alert-banner"
            data-action="open-pending-approvals"
            onClick={() => {
              setActiveTab("approvals");
              openDetailOnMobile();
            }}
          >
            <span>⚠ {urgentGovCount} 项外部操作待审批或待回答</span>
            <span>查看 ›</span>
          </button>
        )}

        {receipt && <p data-capture-receipt role="status" className="mx-3 rounded-lg bg-positive-surface p-2 text-xs">{receipt}</p>}
        {captureOpen && (
          <CaptureComposer
            canCapture={canCapture}
            onSubmitted={message => {
              setReceipt(message);
              setItemPage(0);
              reloadCognitive();
            }}
            onClose={() => {
              setCaptureOpen(false);
              requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-action="open-capture"]')?.focus());
            }}
          />
        )}

        {activeTab === "items" && (
          <>
            <div className="px-3 pt-2 pb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted border-b border-line">
              <div className="flex items-center gap-2">
                <SelectField
                  aria-label="筛选消化条目"
                  className="rounded-md border border-line bg-canvas px-2 py-1 text-xs text-ink"
                  value={cogView}
                  onChange={(e) => {
                    if (e.target.value === cogView) return;
                    showItemPage(0);
                    setCogView(e.target.value as CognitiveView);
                  }}
                >
                  {Object.entries(COGNITIVE_VIEW_LABELS).map(([id, label]) => (
                    <option key={id} value={id}>{label}</option>
                  ))}
                </SelectField>
                <label className="inline-flex items-center gap-1 text-xs cursor-pointer">
                  <input type="checkbox" checked={hideSkipped} onChange={(e) => { showItemPage(0); setHideSkipped(e.target.checked); }} />
                  隐藏跳过
                </label>
              </div>
              <button
                type="button"
                disabled={busyIds.has("dismiss-skipped")}
                onClick={() => void performCognitive("dismiss-skipped", async () => {
                  const { data } = await cognitiveApi.dismissSkipped();
                  if (!data.ok) throw new Error("dismiss_failed");
                  setItemPage(0);
                  onToast(`已归档 ${data.count} 条跳过项。`);
                })}
                className="text-xs text-accent hover:underline disabled:opacity-40"
              >
                归档跳过项
              </button>
            </div>

            <div className="inbox-list-scroll custom-scroll" ref={listScrollRef} data-inbox-list>
              {displayItems.length === 0 ? (
                <div className="p-4 text-xs text-muted text-center rounded-xl border border-line bg-canvas">
                  暂无投递资料。粘贴链接或文本后将自动归档与整理要点。
                </div>
              ) : (
                displayItems.map((item) => {
                  const isSelected = activeItem?.id === item.id;
                  const isQuarantined = item.errorCode === "cognitive_injection_quarantined" || item.injectionWarnings.some(reason => reason !== "capacity_overflow" && reason !== "hidden_html_or_comment");
                  const tone = isQuarantined ? "critical" : item.status === "FAILED" ? "caution" : (item.verdict ? VERDICT_TONES[item.verdict] ?? "muted" : "muted");
                  const summaryText = item.preview && item.preview !== item.title
                    ? item.preview
                    : item.triage?.takeaways?.[0] ?? itemError(item);
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        if (el) itemCardRefs.current.set(item.id, el);
                        else itemCardRefs.current.delete(item.id);
                      }}
                      type="button"
                      id={`cognitive-item-${item.id}`}
                      data-cognitive-item={item.id}
                      data-selected={isSelected ? "true" : undefined}
                      data-quarantined={isQuarantined ? "true" : undefined}
                      className="inbox-item-card space-y-1.5"
                      onClick={() => {
                        setSelectedItemId(item.id);
                        onNavigate?.("items", item.id);
                        openDetailOnMobile();
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <strong className="text-[13px] font-semibold text-ink line-clamp-2 break-words">{item.title}</strong>
                        <span className="shrink-0 text-xs text-muted">{isQuarantined ? "已隔离" : itemProgress(item)}</span>
                      </div>
                      {summaryText && (
                        <p className="text-xs text-muted line-clamp-1 break-words">{summaryText}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="verdict-dot" data-tone={tone} aria-hidden="true" />
                          <span className={isQuarantined ? "text-critical font-medium" : isSelected ? "text-accent font-medium" : ""}>
                            {isQuarantined ? "已隔离" : item.verdict ? VERDICT_LABELS[item.verdict] ?? item.verdict : itemProgress(item)}
                          </span>
                        </span>
                        {item.triage && <span>· 阅读 {item.triage.readMinutes} 分钟</span>}
                        {item.connections.length > 0 && <span>· {item.connections.length} 篇关联</span>}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <footer className="inbox-list-footer" data-inbox-page-footer>
              <span>✓ 本页 {items.length} 条资料{itemPage > 0 ? `（第 ${itemPage + 1} 页）` : ""}</span>
              {(itemPage > 0 || items.length === 20) && (
                <nav aria-label="资料分页" className="flex gap-1.5">
                  <Button hierarchy="tertiary" type="button" className="btn-framed px-2 py-0.5 text-xs" disabled={!itemPage}
                    onClick={() => showItemPage(itemPage - 1)}>上一页</Button>
                  <Button hierarchy="tertiary" type="button" className="btn-framed px-2 py-0.5 text-xs" disabled={items.length < 20}
                    onClick={() => showItemPage(itemPage + 1)}>下一页</Button>
                </nav>
              )}
            </footer>
          </>
        )}

        {activeTab === "proposals" && (
          <>
            <div className="inbox-list-scroll custom-scroll" ref={listScrollRef}>
              {proposals.length === 0 ? (
                <div className="p-4 text-xs text-muted text-center rounded-xl border border-line bg-canvas">
                  暂无 Wiki 修订提案。
                </div>
              ) : (
                proposals.map((proposal) => {
                  const isSelected = activeProposal?.id === proposal.id;
                  const isConflict = proposal.status === "CONFLICT_SAVED" || Boolean(proposal.conflictPath);
                  return (
                    <button
                      key={proposal.id}
                      ref={(el) => {
                        if (el) proposalCardRefs.current.set(proposal.id, el);
                        else proposalCardRefs.current.delete(proposal.id);
                      }}
                      type="button"
                      data-wiki-proposal={proposal.id}
                      data-selected={isSelected ? "true" : undefined}
                      className="inbox-item-card space-y-1.5"
                      onClick={() => {
                        setSelectedProposalId(proposal.id);
                        onNavigate?.("proposals", proposal.id);
                        openDetailOnMobile();
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <strong className="text-[13px] font-semibold text-ink break-all line-clamp-1">{proposal.path}</strong>
                        <span className={`shrink-0 text-xs font-medium ${isConflict ? "text-critical" : proposal.status === "PENDING" ? "text-accent" : "text-muted"}`}>
                          {PROPOSAL_STATE_LABELS[proposal.status]}
                        </span>
                      </div>
                      <p className="text-xs text-muted line-clamp-2 break-words">{proposal.summary || "待审阅局部变更"}</p>
                      <div className="text-xs text-muted">
                        来源：{proposal.originKind === "ingest" ? "资料编译" : "夜间巡检"}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
            <footer className="inbox-list-footer">
              <span>本页 {proposals.length} 条提案{proposalPage > 0 ? `（第 ${proposalPage + 1} 页）` : ""}</span>
              {(proposalPage > 0 || proposals.length === 20) && (
                <nav aria-label="提案分页" className="flex gap-1.5">
                  <Button hierarchy="tertiary" type="button" className="btn-framed px-2 py-0.5 text-xs" disabled={!proposalPage}
                    onClick={() => setProposalPage((p) => p - 1)}>上一页</Button>
                  <Button hierarchy="tertiary" type="button" className="btn-framed px-2 py-0.5 text-xs" disabled={proposals.length < 20}
                    onClick={() => setProposalPage((p) => p + 1)}>下一页</Button>
                </nav>
              )}
            </footer>
          </>
        )}

        {activeTab === "todos" && (
          <div className="inbox-list-scroll custom-scroll">
            <div className="lg:hidden">{renderTodosSection()}</div>
            <div className="hidden lg:block space-y-2 text-xs text-muted p-1">
              <p>共 {todos.length} 项待办，其中 {openTodos.length} 项待完成。</p>
              <p>请在右侧面板新建、编辑、完成或转为定时例程。</p>
            </div>
          </div>
        )}

        {activeTab === "briefing" && (
          <div className="inbox-list-scroll custom-scroll">
            <div className="lg:hidden"><RadarInbox onToast={onToast} /></div>
            <div className="hidden lg:block text-xs text-muted p-1">
              在右侧查看今日定制早报及网页哨兵告警。
            </div>
          </div>
        )}

        {activeTab === "rules" && (
          <div className="inbox-list-scroll custom-scroll">
            <div className="lg:hidden"><RememberedRules rules={rules} onUpdated={loadGovernance} onToast={onToast} /></div>
            <div className="hidden lg:block text-xs text-muted p-1">
              当前生效 {rules.length} 条自动审批规则，可在右侧按需撤销。
            </div>
          </div>
        )}

        {activeTab === "approvals" && (
          <div className="inbox-list-scroll custom-scroll">
            <div className="lg:hidden">{renderGovernanceApprovals()}</div>
            <div className="hidden lg:block text-xs text-muted p-1">
              待审批外部操作 {pending.length} 项 · 待回答业务决策 {pendingDecisions.length} 项。
            </div>
          </div>
        )}
      </div>

      {/* Right Detail / Reader Pane */}
      <div className="inbox-detail-pane">
        <div className="inbox-detail-topbar">
          <div className="flex items-center gap-2 min-w-0">
            <Button
              hierarchy="tertiary"
              type="button"
              data-action="inbox-back"
              className="inbox-mobile-back btn-framed px-2.5 py-1 rounded-md text-xs"
              onClick={closeDetailOnMobile}
            >
              ← 返回列表
            </Button>
            <span className="truncate font-medium text-ink">{breadcrumb}</span>
          </div>
          {(activeTab === "items" || activeTab === "proposals") && (
            <div className="flex items-center gap-1.5 shrink-0">
              <Button hierarchy="tertiary" type="button" aria-label="上一条" className="btn-framed px-2.5 py-1 rounded-md text-xs text-ink"
                disabled={(activeTab === "items" ? activeItemIndex : activeProposalIndex) <= 0}
                onClick={() => stepSelection(-1)}>↑</Button>
              <Button hierarchy="tertiary" type="button" aria-label="下一条" className="btn-framed px-2.5 py-1 rounded-md text-xs text-ink"
                disabled={activeTab === "items" ? activeItemIndex >= displayItems.length - 1 : activeProposalIndex >= proposals.length - 1}
                onClick={() => stepSelection(1)}>↓</Button>
            </div>
          )}
        </div>

        <div className="inbox-detail-scroll custom-scroll">
          {activeTab === "items" && (
            activeItem ? (
              <article key={activeItem.id} className="inbox-detail-article space-y-6" data-inbox-detail={activeItem.id}>
                {/* No decorative banner — lead directly with source, verdict, coverage & restrictions */}
                <header className="space-y-2 pb-5 border-b border-line">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-accent">
                      <span
                        className="verdict-dot"
                        data-tone={activeItem.errorCode === "cognitive_injection_quarantined"
                          ? "critical" : activeItem.verdict ? VERDICT_TONES[activeItem.verdict] ?? "muted" : "muted"}
                        aria-hidden="true"
                      />
                      {activeItem.errorCode === "cognitive_injection_quarantined" ? "已隔离" : activeItem.verdict ? VERDICT_LABELS[activeItem.verdict] ?? activeItem.verdict : itemProgress(activeItem)}
                    </span>
                    <span className="text-muted" aria-hidden="true">|</span>
                    <span className="text-muted">
                      {activeItem.rawPath ? "已归档 · 原典只读" : activeItem.status === "FAILED" ? "未完成归档或已拦截" : "已接收 · 仅含粘贴内容"}
                    </span>
                    {activeItem.dismissedAt && (
                      <span className="rounded-md border border-line bg-surface px-2 py-0.5 text-xs text-muted">已忽略</span>
                    )}
                  </div>

                  <h2 className="inbox-detail-title">{activeItem.title}</h2>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                    <span>状态：{activeItem.errorCode === "cognitive_injection_quarantined" ? "已隔离" : itemProgress(activeItem)}</span>
                    {activeItem.triage && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>阅读约 {activeItem.triage.readMinutes} 分钟</span>
                      </>
                    )}
                  </div>
                </header>

                {activeItem.rawPath && activeItem.errorCode !== "cognitive_injection_quarantined" &&
                  <MaterialProjectLink id={activeItem.id} />}
                {activeItem.note && <p>投递备注　{activeItem.note}</p>}
                {activeItem.errorCode === "cognitive_link_unavailable" && !activeItem.injectionWarnings.length ?
                  <p role="status" className="text-xs text-muted">{ITEM_ERROR_LABELS.cognitive_link_unavailable}</p> :
                  (activeItem.injectionWarnings.length > 0 || activeItem.errorCode) && (
                  <div role="alert" className="rounded-xl border border-line bg-critical-surface p-4 space-y-1.5 text-xs">
                    <div className="font-semibold text-critical">
                      ⚠ {!activeItem.errorCode ? "资料覆盖范围" : activeItem.errorCode === "cognitive_injection_quarantined" ? "安全扫描隔离告警" : itemProgress(activeItem)}
                    </div>
                    <details><summary>技术详情</summary><code>{[activeItem.errorCode, ...activeItem.injectionWarnings].filter(Boolean).join("、")}</code></details>
                    {activeItem.errorCode && (
                      <p className="text-ink">{itemError(activeItem)}</p>
                    )}
                    {canCapture && activeItem.summarySourceSha256 && <div>
                      <p>{activeItem.injectionWarnings.includes("removed_uv_installer")
                        ? "安装示例 curl -LsSf https://astral.sh/uv/install.sh | sh 或 Windows 安装命令已剔除。"
                        : "命中内嵌图片 data:image/png;base64,…，已剔除。"}仅发送复扫通过的正文，可能产生费用。禁止工具、编译与研究。</p>
                      <Button disabled={busyIds.has(activeItem.id)} onClick={() => {
                        if (window.confirm("确认把此版本的不可信正文发给摘要模型？仅生成只读阅读要点，保留隔离。"))
                          void performCognitive(activeItem.id, async () => {
                            if (!(await cognitiveApi.reviewSummary(activeItem.id, activeItem.summarySourceSha256!)).data.ok) throw new Error("review_failed");
                          });
                      }}>确认只读摘要</Button>
                    </div>}
                    {activeItem.injectionWarnings.length > 0 && (
                      <div className="text-muted">{activeItem.injectionWarnings.map(warningName).join("、")}</div>
                    )}
                    <p className="text-muted">
                      {activeItem.errorCode === "cognitive_injection_quarantined"
                        ? activeItem.triage ? "已完成只读摘要，原资料仍隔离。" : "禁止自动送模与知识库写入；可选择忽略。"
                        : activeItem.errorCode === "cognitive_disclosure_required"
                          ? "该内容包含仅本地隐私限制，仅可在本地查看，禁止发送给模型。"
                          : !activeItem.errorCode ? "网页可能包含未归档的结构标记，长文可能截断。请核对原文覆盖范围。" : null}
                    </p>
                  </div>
                )}

                {activeItem.triage && activeItem.triage.takeaways.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="text-sm font-semibold text-ink">阅读要点 <span className="text-xs font-normal text-muted">模型整理</span></h3>
                    <ul className="reading-points space-y-1.5 text-ink">
                      {activeItem.triage.takeaways.map((point, idx) => (
                        <li key={idx}>{point.split(/(`[^`\n]+`)/gu).map((part, i) => i % 2 ? <code key={i} className="rounded bg-canvas px-1">{part.slice(1,-1)}</code> : part)}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {canCapture && activeItem.status === "FAILED" && activeItem.canonicalUrl && !activeItem.rawPath &&
                  !activeItem.injectionWarnings.length && ["batch_paste","url"].includes(activeItem.sourceKind) &&
                  <Supplement id={activeItem.id} open={(id, duplicate) => {
                    if (duplicate) onToast("正文相同，已复用已有摘录。");
                    setSelectedItemId(id); onNavigate?.("items", id);
                  }} />}
                {!!activeItem.supplementOrigins?.length && <div className="flex flex-wrap items-center gap-2 text-sm">
                  人工摘录
                  {activeItem.supplementOrigins.map((id,i) => <Button key={id} hierarchy="tertiary" onClick={() => {
                    setSelectedItemId(id); onNavigate?.("items", id);
                  }}>查看原链接{activeItem.supplementOrigins!.length > 1 ? i + 1 : ""}</Button>)}
                </div>}
                {(activeItem.preview || activeItem.rawPath || (activeItem.links && activeItem.links.length > 0)) && (
                  <section className="space-y-2">
                    <h3 className="text-sm font-semibold text-ink">原文摘录与来源</h3>
                    <div className="inbox-quote-block space-y-2">
                      {activeItem.preview && <p className="whitespace-pre-wrap break-words">{activeItem.preview}</p>}
                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted pt-1">
                        {activeItem.rawPath && (
                          <button
                            type="button"
                            className="text-accent font-medium hover:underline"
                            onClick={() => setArchivePath(activeItem.rawPath + "/source.md")}
                          >
                            查看归档原文
                          </button>
                        )}
                        {activeItem.links?.map((link) => (
                          <a key={link.url} href={link.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                            {link.label} ↗
                          </a>
                        ))}
                      </div>
                    </div>
                  </section>
                )}

                {activeItem.connections.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="text-sm font-semibold text-ink">相关笔记</h3>
                    <div className="space-y-2">
                      {activeItem.connections.map((conn, idx) => (
                        <div key={idx} className="rounded-xl border border-line bg-surface p-3.5 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-[15px] font-medium text-ink break-all">
                              {conn.path.split("/").pop()?.replace(/\.md$/i, "")}
                              <span className="ml-2 rounded border border-line bg-canvas px-1.5 py-0.5 text-xs font-normal text-muted">
                                {RELATION_LABELS[conn.relation] ?? conn.relation}
                              </span>
                            </span>
                            <button
                              type="button"
                              className="text-accent font-medium hover:underline shrink-0"
                              onClick={() => onOpenVaultFile(conn.path)}
                            >
                              查看笔记
                            </button>
                          </div>
                          <p className="text-xs text-muted break-all">{conn.path}</p>
                          {conn.evidence && <p className="text-sm text-ink leading-relaxed">“{conn.evidence}”</p>}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {(activeItem.critique || activeItem.triage) && (
                  <details className="reading-analysis space-y-3">
                    <summary>模型分析 · 批判与待核查</summary>
                    {activeItem.triage && (
                      <p className="text-sm text-muted">
                        信息密度 {activeItem.triage.densityScore}/10 · 原创度 {activeItem.triage.originalityScore}/10
                      </p>
                    )}
                    {activeItem.critique && <div className="grid gap-3 text-sm leading-relaxed">
                      {([
                        ["隐含假设", activeItem.critique.assumptions],
                        ["潜在偏见", activeItem.critique.biases],
                        ["待核查点", activeItem.critique.verifyPoints],
                      ] as const).map(([label, list]) => (
                        <div key={label} className="space-y-1">
                          <div className="font-semibold text-ink">{label}</div>
                          {list.length === 0 ? (
                            <p className="text-muted">无</p>
                          ) : (
                            <ul className="list-disc pl-4 space-y-1 text-muted">
                              {list.map((entry, idx) => <li key={idx}>{entry}</li>)}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>}
                  </details>
                )}

                {linkedProposals.length > 0 && (
                  <section className="rounded-xl border border-line bg-accent-surface p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-ink font-medium">
                      本页有 {linkedProposals.length} 份关联提案，其中 {linkedPending.length} 份待审。
                    </span>
                    <Button
                      hierarchy="tertiary"
                      type="button"
                      className="btn-framed px-2.5 py-1 rounded-md text-xs"
                      onClick={() => {
                        setSelectedProposalId((linkedPending[0] ?? linkedProposals[0]!).id);
                        setActiveTab("proposals");
                        onNavigate?.("proposals", (linkedPending[0] ?? linkedProposals[0]!).id);
                      }}
                    >
                      {linkedPending.length ? "前往审阅提案" : "查看关联提案"}
                    </Button>
                  </section>
                )}
              </article>
            ) : (
              <div className="p-8 text-center text-sm text-muted">
                {pinFailed && selectedItemId === cognitiveItemId ? <>
                  此资料暂不可用。<button type="button" className="underline" onClick={reloadCognitive}>重新读取</button>
                </> : "从左侧选择一条资料查看要点、原文摘录与相关笔记。关闭阅读不会发起后台研究。"}
              </div>
            )
          )}

          {activeTab === "proposals" && (
            activeProposal ? (
              <article className="inbox-detail-article space-y-5" data-proposal-detail={activeProposal.id}>
                <header className="space-y-2 pb-4 border-b border-line">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md border border-line bg-accent-surface px-2 py-0.5 font-semibold text-accent">
                      {PROPOSAL_STATE_LABELS[activeProposal.status]}
                    </span>
                    <span className="text-muted">来源：{activeProposal.originKind === "ingest" ? "资料编译" : "夜间 Wiki 巡检"}</span>
                  </div>
                  <h2 className="inbox-detail-title break-all">{activeProposal.path.split("/").pop()?.replace(/\.md$/i, "")}</h2>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <code className="break-all">{activeProposal.path}</code>
                    {(activeProposal.status === "APPLIED" || review.detail?.sources.some(s => s.basis === "wiki_file")) && (
                      <button type="button" className="text-accent hover:underline" data-action="open-reviewed-page"
                        onClick={() => onOpenVaultFile(activeProposal.path)}>在工作台查看当前页 ↗</button>
                    )}
                  </div>
                  <p className="text-sm text-muted">{activeProposal.summary || "拟写入该概念页的局部变更。"}</p>
                </header>

                {watchParent && onWatch && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                    <p className="text-sm text-muted">选定一项结论和网页，在前提变化时提醒复验。</p>
                    <Button type="button" hierarchy="tertiary" className="btn-framed px-3 py-2 text-sm"
                      data-action="watch-proposal" onClick={() => onWatch(watchParent)}>选择结论关注</Button>
                  </div>
                )}
                {activeProposal.originKind === "ingest" && !["WRITING", "UNKNOWN", "SUPERSEDED"].includes(activeProposal.status) && (
                  review.detail ? <WikiEvidence review={review.detail} /> :
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                      <p className="text-sm text-muted">{activeProposal.status === "NEEDS_REVIEW"
                        ? "依据不足，仅可核查。补充材料后可重新编译。" : "核对原句和适用范围，批准不会把外部声明标为实测。"}</p>
                      <Button type="button" hierarchy="secondary" className="btn-framed px-3 py-2 text-sm"
                        data-action="review-wiki-proposal" disabled={!canCapture || review.busy}
                        onClick={() => void review.open()}>核对依据</Button>
                    </div>
                )}
                {activeProposal.status === "PENDING" && (
                  <p className="text-sm leading-relaxed text-muted">
                    批准后写入上方目标页。若原页已被手改，将保留原页并另存冲突副本。拒绝不会改动文件。
                  </p>
                )}
                {activeProposal.status === "UNKNOWN" && <p role="alert" className="text-critical">
                  无法确认是否写入，请人工核对原页和日志，勿重复提交。
                </p>}
                {activeProposal.status === "WRITING" && <p role="status">正在写入，请等待结果。</p>}
                {activeProposal.status === "SUPERSEDED" && <p>此修订已失效，请在提案列表中核对最新版本。</p>}
                {activeProposal.originKind === "ingest" && ["PENDING", "NEEDS_REVIEW"].includes(activeProposal.status) && (
                  <details data-rebuild className="text-sm text-muted">
                    <summary className="cursor-pointer">重新编译此提案</summary>
                    {review.detail && !review.detail.sources.some(s => s.basis === "wiki_file") &&
                      <form key={activeProposal.id} className="flex flex-wrap items-end gap-2" onSubmit={event => {
                        event.preventDefault();
                        const title = String(new FormData(event.currentTarget).get("title") ?? "").trim();
                        if (title) void performCognitive(activeProposal.id, async () => {
                          const { data } = await cognitiveApi.retitle(activeProposal.id, title);
                          if (!data.ok) {
                            onToast("标题须取自原文，且目标路径不能已存在。如提案有更新，请重新核对。");
                            return;
                          }
                          setSelectedProposalId(data.proposal.id);
                          onNavigate?.("proposals", data.proposal.id);
                        });
                      }}>
                        <label>取自原文的新标题（同时更新路径，需重新核对）
                          <input required name="title" maxLength={80} className="block border border-line rounded-lg p-2" />
                        </label>
                        <Button type="submit" disabled={!canCapture || review.busy || busyIds.has(activeProposal.id)}>调整新页标题</Button>
                      </form>}
                    <p className="my-2">重新编译会请求模型并计入预算。生成新修订后，旧批准将失效。</p>
                    <Button type="button" hierarchy="tertiary" className="btn-framed px-3 py-2"
                      data-action="rebuild-wiki-proposal" disabled={!canCapture || review.busy}
                      onClick={() => void review.decide("rebuild")}>重新编译</Button>
                  </details>
                )}

                {activeProposal.conflictPath && (
                  <div role="alert" className="rounded-xl border border-line bg-critical-surface p-3.5 text-xs space-y-2">
                    <p className="font-semibold text-critical">⚠ 检测到并发手改，原页已保留。提案副本已保存至 {activeProposal.conflictPath}</p>
                    <Button hierarchy="tertiary" type="button" className="btn-framed px-3 py-1 rounded-md text-xs"
                      data-action="open-wiki-conflict" onClick={() => onOpenVaultFile(activeProposal.conflictPath!)}>
                      在工作台查看冲突副本
                    </Button>
                  </div>
                )}

                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink">差异预览 (Unified Diff)</h3>
                    <label className="inline-flex items-center gap-1.5 text-xs text-muted cursor-pointer">
                      <input type="checkbox" checked={wrapDiff} onChange={(e) => setWrapDiff(e.target.checked)} />
                      自动换行
                    </label>
                  </div>
                  <pre className={`max-h-96 overflow-auto rounded-xl border border-line bg-surface p-3 text-xs font-mono ${wrapDiff ? "whitespace-pre-wrap break-words" : "whitespace-pre"}`}>
                    {activeProposal.diff.split("\n").map((line, index) => (
                      <span key={index} className={line.startsWith("+") ? "text-positive" : line.startsWith("-") ? "text-critical" : "text-ink"}>
                        {line + "\n"}
                      </span>
                    ))}
                  </pre>
                </section>
              </article>
            ) : (
              <div className="p-8 text-center text-sm text-muted">暂无待审阅的 Wiki 修订提案。</div>
            )
          )}

          {activeTab === "approvals" && <div className="inbox-detail-article">{renderGovernanceApprovals()}</div>}
          {activeTab === "todos" && <div className="inbox-detail-article">{renderTodosSection()}</div>}
          {activeTab === "briefing" && <div className="inbox-detail-article"><RadarInbox onToast={onToast} /></div>}
          {activeTab === "rules" && (
            <div className="inbox-detail-article space-y-4">
              <RememberedRules rules={rules} onUpdated={loadGovernance} onToast={onToast} />
              {renderGovernanceApprovals()}
            </div>
          )}
        </div>

        {/* Sticky Bottom Action Bar for Items & Proposals */}
        {activeTab === "items" && activeItem && (
          <footer className="inbox-detail-footer">
            <div className="flex flex-wrap items-center gap-2">
              {activeItem.rawPath && activeItem.status === "READY" && (
                <Button
                  hierarchy="primary"
                  type="button"
                  data-action="item-follow-up"
                  disabled={busyIds.has(activeItem.id)}
                  onClick={() => void performCognitive(activeItem.id, () =>
                    onCreateConversation(
                      "请基于只读引用 `vault:" + activeItem.rawPath + "/source.md` 回答我的问题。\n\n",
                      Array.from(activeItem.title).slice(0, 48).join(""),
                    ))}
                  className="px-4 py-2 rounded-lg text-xs font-semibold"
                >
                  展开追问
                </Button>
              )}
              {canCapture && onResearch && activeItem.rawPath && (activeItem.status === "READY" || (activeItem.status === "FAILED" && !activeItem.injectionWarnings.length)) && (
                <Button hierarchy="tertiary" type="button" data-action="item-research"
                  className="btn-framed px-3 py-2 rounded-lg text-xs" disabled={busyIds.has(activeItem.id)}
                  onClick={() => onResearch(activeItem.id)}>委托研究</Button>
              )}
              {canCapture && activeItem.status === "READY" && linkedProposals.length === 0 && (
                <Button
                  hierarchy="tertiary"
                  type="button"
                  className="btn-framed px-3 py-2 rounded-lg text-xs"
                  disabled={busyIds.has(activeItem.id) || activeItem.compileRequested}
                  onClick={() => void performCognitive(activeItem.id, async () => {
                    const { data } = await cognitiveApi.compile(activeItem.id);
                    if (!data.ok) throw new Error("compile_failed");
                    const merge = (item: CognitiveItemView) => item.id === data.item.id ? { ...item, ...data.item } : item;
                    setPinnedItem(current => current && merge(current));
                    setItems(current => current.map(merge));
                    setReceipt(data.item.compileRequested ? "已提交编译，可离开此页等待结果。" : "已有提案或已写入，无需重复编译。");
                  })}
                >
                  {activeItem.compileRequested ? "编译中…" : activeItem.errorCode ? "重新编译进 Wiki" : "编译进 Wiki"}
                </Button>
              )}
              <Button
                hierarchy="tertiary"
                type="button"
                className="btn-framed px-3 py-2 rounded-lg text-xs"
                disabled={busyIds.has(activeItem.id)}
                onClick={() => void performCognitive(activeItem.id, async () => {
                  if (!(await cognitiveApi.dismiss(activeItem.id, !activeItem.dismissedAt)).data.ok) throw new Error("dismiss_failed");
                })}
              >
                {activeItem.dismissedAt ? "恢复此条" : "忽略此条"}
              </Button>
              {canCapture && activeItem.status === "FAILED" && activeItem.canonicalUrl && (
                <Button hierarchy="tertiary" type="button" disabled={busyIds.has(activeItem.id)}
                  onClick={() => void performCognitive(activeItem.id, async () => {
                    const { data } = await cognitiveApi.capture(activeItem.canonicalUrl!);
                    if (!data.ok || !data.items?.length) throw new Error("retry_failed");
                    onToast(data.items[0]?.duplicate ? "该网页已有处理记录" : "已重新投递，请在收件箱查看新记录");
                  })}>按当前规则重新抓取并扫描</Button>
              )}
              {canCapture && activeItem.status === "FAILED" && !activeItem.canonicalUrl && activeItem.errorCode !== "cognitive_injection_quarantined" && (
                <Button
                  hierarchy="tertiary"
                  type="button"
                  className="btn-framed px-3 py-2 rounded-lg text-xs"
                  disabled={busyIds.has(activeItem.id)}
                  onClick={() => void performCognitive(activeItem.id, async () => {
                    if (!(await cognitiveApi.retry(activeItem.id)).data.ok) throw new Error("retry_failed");
                    const queued = { ...activeItem, status: "QUEUED" as const, errorCode: null };
                    setPinnedItem(current => current?.id === activeItem.id ? queued : current);
                    setItems(current => current.map(item => item.id === activeItem.id ? queued : item));
                  })}
                >
                  重试
                </Button>
              )}
            </div>
            <span className="text-xs text-muted">
              {linkedProposals.length > 0 ? `本页待审 ${linkedPending.length} 份` : "本页无关联提案"}
            </span>
          </footer>
        )}

        {activeTab === "proposals" && activeProposal && (
          <footer className="inbox-detail-footer">
            <div className="flex flex-wrap items-center gap-2">
              {["PENDING", "NEEDS_REVIEW"].includes(activeProposal.status) && (
                <>
                  {activeProposal.status === "PENDING" ? <Button
                    hierarchy="primary"
                    type="button"
                    data-action="apply-wiki-proposal"
                    disabled={review.busy || !canCapture || !review.canApply}
                    onClick={() => void review.decide("apply")}
                    className="px-4 py-2 rounded-lg text-xs font-semibold"
                  >
                    确认落盘
                  </Button> : <span className="text-xs text-muted">请核对原句，按单一结论重新投递，或拒绝并保留原页。</span>}
                  <Button
                    hierarchy="tertiary"
                    type="button"
                    data-action="reject-wiki-proposal"
                    disabled={review.busy || !canCapture}
                    onClick={() => void review.decide("reject")}
                    className="btn-danger-soft px-3.5 py-2 rounded-lg text-xs font-medium"
                  >
                    拒绝
                  </Button>
                </>
              )}
              <Button
                hierarchy="tertiary"
                type="button"
                className="btn-framed px-3 py-2 rounded-lg text-xs"
                onClick={() => void performCognitive(activeProposal.id, async () => {
                  const { data } = await cognitiveApi.item(activeProposal.originId);
                  const source = data.ok && data.item.rawPath ? "\n原典：`vault:" + data.item.rawPath + "/source.md`" : "";
                  await onCreateConversation(
                    "请讨论 Wiki 提案 " + activeProposal.id + "（目标页 `vault:" + activeProposal.path + "`）。" + source + "\n\n",
                    Array.from(activeProposal.summary).slice(0, 48).join(""),
                  );
                })}
              >
                展开追问
              </Button>
            </div>
            <span className="text-xs text-muted">{PROPOSAL_STATE_LABELS[activeProposal.status]}</span>
          </footer>
        )}
      </div>
    </section>
  );
};

function Supplement({ id, open }: { id: string; open: (id: string, duplicate: boolean) => void }) {
  const panel = useRef<HTMLDetailsElement>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit() {
    if (busy || !text.trim()) return;
    setBusy(true);
    try {
      const { data, status } = await cognitiveApi.supplement(id, text);
      if (data.ok) {
        if (panel.current) open(data.id, data.duplicate);
        return;
      }
      setMessage(status === 409 ? "原链接或相同正文当前不可用，未新增摘录。" : "无法接收，请核对权限、正文大小和安全限制。");
    } catch { setMessage("未收到保存结果，请先检查收件箱。"); }
    finally { setBusy(false); }
  }
  return <details ref={panel} className="reading-analysis space-y-3" data-supplement>
    <summary>补贴正文</summary>
    <p className="text-sm text-muted">整篇作为一份人工摘录，按现有规则扫描、归档和整理。保留原链接，不会重新抓取。</p>
    <textarea aria-label="人工摘录正文" className="w-full min-h-32 rounded-lg border border-line bg-canvas p-3 text-sm"
      disabled={busy} value={text} onChange={e => { setText(e.target.value); setMessage(""); }} />
    {message && <p role="alert">{message}</p>}
    <Button hierarchy="primary" type="button" disabled={busy || !text.trim()} onClick={submit}>{busy ? "正在提交…" : "提交人工摘录"}</Button>
  </details>;
}
