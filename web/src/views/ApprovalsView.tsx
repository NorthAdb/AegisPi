import { RememberedRules } from "../components/RememberedRules";
import { RadarInbox } from "./RadarInbox";
import { CognitiveInbox } from "./CognitiveInbox";
import { Button, Card, PageHeader, Section } from "@earendil-works/elanor-react";
import React, { useEffect, useState } from "react";
import {
  api,
  type BusinessDecisionView,
  type PersonalTodoView,
  type ProposalView,
  type RuleItem,
  type RoutineDraftView,
} from "../client/api";
import { InlineApprovalCard } from "../components/InlineApprovalCard";
import { InlineDecisionCard } from "../components/InlineDecisionCard";
import { InlineRoutineDraftCard } from "../components/InlineRoutineDraftCard";
import { clearDraft, draftKey } from "../client/tab-drafts";

function localReminderInput(time: number | null): string {
  if (time === null) return "";
  const date = new Date(time);
  return new Date(time - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

interface ApprovalsViewProps {
  principalId: string;
  reminders: PersonalTodoView[];
  onFollowUpTodo: (todoId: string) => Promise<void>;
  onJumpToConversation: (conversationId: string) => void;
  onGlobalRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onOpenVaultFile: (path: string) => void;
  cognitiveItemId?: string;
  onCreateConversation: (draft?: string, title?: string) => Promise<void>;
  settingsOpen?: boolean;
}

export const ApprovalsView: React.FC<ApprovalsViewProps> = ({
  principalId,
  reminders,
  onFollowUpTodo,
  onJumpToConversation,
  onGlobalRefresh,
  onToast,
  onCreateConversation,
  onOpenVaultFile,
  cognitiveItemId,
  settingsOpen = false,
}) => {
  const [approvals, setApprovals] = useState<ProposalView[]>([]);
  const [decisions, setDecisions] = useState<BusinessDecisionView[]>([]);
  const [todos, setTodos] = useState<PersonalTodoView[]>([]);
  const [rules, setRules] = useState<RuleItem[]>([]);
  const [history, setHistory] = useState(false);
  const [newTodoTitle, setNewTodoTitle] = useState("");
  const [newTodoDue, setNewTodoDue] = useState("");
  const [newTodoReminder, setNewTodoReminder] = useState("");
  const [actingOnReminder, setActingOnReminder] = useState<string | null>(null);
  const [editingTodo, setEditingTodo] = useState<PersonalTodoView | null>(null);
  const [routineDraft, setRoutineDraft] = useState<RoutineDraftView | null>(null);
  const [savingTodo, setSavingTodo] = useState(false);
  const pending = approvals.filter((item) => item.approvalState === "PENDING" && !item.expired);
  const pendingDecisions = decisions.filter((d) => d.state === "PENDING");
  const displayed = history ? approvals.filter((item) => item.approvalState !== "PENDING" || item.expired) : pending;

  const loadAll = async () => {
    const [aRes, dRes, tRes, rRes] = await Promise.all([
      api.listApprovals(),
      api.listDecisions(),
      api.listTodos("ALL"),
      api.listRules(),
    ]);
    if (aRes.data.ok) {
      for (const item of aRes.data.approvals) if (item.approvalState !== "PENDING" || item.expired || item.draftRedacted) {
        clearDraft(draftKey(principalId, item.runtimeEpoch, item.conversationId, "approval", item.proposalId));
      }
      setApprovals(aRes.data.approvals);
    }
    if (dRes.data.ok) {
      for (const item of dRes.data.decisions) if (item.state !== "PENDING") {
        clearDraft(draftKey(principalId, item.runtimeEpoch, item.conversationId, "decision", item.decisionId));
      }
      setDecisions(dRes.data.decisions);
    }
    if (tRes.data.ok) setTodos(tRes.data.todos);
    if (rRes.data.ok) setRules(rRes.data.rules);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const resetTodoForm = () => {
    setEditingTodo(null);
    setNewTodoTitle("");
    setNewTodoDue("");
    setNewTodoReminder("");
  };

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
      await loadAll();
    } catch {
      onToast("连接未恢复，请稍后重试。");
    } finally {
      setActingOnReminder(null);
    }
  };

  return (
    <section
      data-view-panel="approvals"
      className="governance-page custom-scroll"
    >
      <div className="governance-content">
        <PageHeader.Root className="governance-heading"><PageHeader.Row><PageHeader.Title level={1}>等你处理</PageHeader.Title></PageHeader.Row></PageHeader.Root>
        <RadarInbox onToast={onToast} />
        <CognitiveInbox onFollowUp={onCreateConversation} onOpenVaultFile={onOpenVaultFile} selectedItemId={cognitiveItemId} onToast={onToast} settingsOpen={settingsOpen} />

        {reminders.length > 0 && (
          <Section.Root className="space-y-2" data-todo-reminders>
            <h4 className="text-sm font-semibold text-critical">已到期提醒</h4>
            {reminders.map((todo) => (
              <Card render={<article />} key={todo.todoId} data-todo-reminder={todo.todoId}
                className="rounded-xl border border-line bg-critical-surface p-3 text-sm">
                <div className="font-medium break-words">{todo.title}</div>
                {todo.notes && <p className="mt-1 break-words text-xs text-ink">{todo.notes}</p>}
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  {([
                    ["done", "已完成"],
                    ["snooze", "延后 1 小时"],
                    ["follow-up", "交给 Pi 处理"],
                  ] as const).map(([action, label]) => (
                    <Button hierarchy="tertiary" key={action} type="button" disabled={actingOnReminder !== null}
                      data-reminder-action={action}
                      onClick={() => void actOnReminder(todo, action)}
                      className="min-h-9 rounded-md border border-line bg-canvas px-2 text-critical disabled:opacity-50">
                      {label}
                    </Button>
                  ))}
                </div>
              </Card>
            ))}
          </Section.Root>
        )}

        <details className="text-xs">
          <summary className="mb-2 cursor-pointer text-ink">哪些操作需要审批？</summary>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="bg-canvas border border-line rounded-xl p-4 space-y-1">
            <div className="font-bold text-positive">Tier 0 · 自动放行与正向清单直通</div>
            <div className="text-muted leading-relaxed">
              已授权只读；以及命中宿主正向清单（repo ID、操作、ref、path）的 NorthAdb/* 自有公开仓低风险写，由宿主自动签发并走两次 CAS，免弹审批卡。
            </div>
          </div>
          <div className="bg-canvas border border-line rounded-xl p-4 space-y-1">
            <div className="font-bold text-accent">Tier 1 · 首次确认 / 记住规则</div>
            <div className="text-muted leading-relaxed">
              本地受管写、草稿与例程创建启用。支持记住有作用域、有期限且可随时撤销的规则；撤销后页面与聊天均须重新确认。
            </div>
          </div>
          <div className="bg-canvas border border-line rounded-xl p-4 space-y-1">
            <div className="font-bold text-caution">Tier 2 · 逐次强校验审批</div>
            <div className="text-muted leading-relaxed">
              Gmail 发信逐次批准；外仓写入与高危写（受保护分支、工作流、发布、强推、删除）排除出 Tier 0，未入写入白名单默认拒绝。
            </div>
          </div>
          </div>
        </details>

        {/* Approvals Queue */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex flex-wrap gap-2">
              <Button hierarchy="tertiary" type="button" aria-pressed={!history} onClick={() => setHistory(false)}
                className={`rounded-md px-2 py-1 text-xs ${!history ? "bg-solid text-on-solid" : "border border-line"}`}>
                待处理 ({pending.length})
              </Button>
              <Button hierarchy="tertiary" type="button" aria-pressed={history} onClick={() => setHistory(true)}
                className={`rounded-md px-2 py-1 text-xs ${history ? "bg-solid text-on-solid" : "border border-line"}`}>
                历史 ({approvals.length - pending.length})
              </Button>
            </div>
            <Button hierarchy="tertiary"
              type="button"
              onClick={() => void loadAll()}
              className="text-xs px-2.5 py-1 rounded-md border border-line bg-canvas text-ink"
            >
              刷新队列
            </Button>
          </div>
          {displayed.length === 0 ? (
            <div className="bg-canvas border border-line rounded-xl p-4 text-xs text-muted">
              {history ? "暂无审批历史" : "没有待处理的审批"}
            </div>
          ) : (
            <div className="space-y-3">
              {displayed.map((p) => (
                <InlineApprovalCard
                  key={`${p.runtimeEpoch}:${p.proposalId}`}
                  principalId={principalId}
                  proposal={p}
                  showJumpButton
                  onJumpToConversation={onJumpToConversation}
                  onUpdated={async () => {
                    await loadAll();
                    await onGlobalRefresh();
                  }}
                />
              ))}
            </div>
          )}
        </div>

        {/* Business Decisions Queue (§3.2) */}
        <div className="space-y-3" data-decisions-section>
          <h3 className="text-sm font-semibold text-ink">
            待回答事项 ({pendingDecisions.length})
          </h3>
          {decisions.length === 0 ? (
            <div className="bg-canvas border border-line rounded-xl p-4 text-xs text-muted">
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
                    await loadAll();
                    await onGlobalRefresh();
                  }}
                />
              ))}
            </div>
          )}
        </div>

        {/* Personal To-Dos (§3.4) */}
        <div className="space-y-3" data-todos-section>
          <h3 className="text-sm font-semibold text-ink">
            个人待办 ({todos.filter((t) => t.status === "OPEN").length} 待完成 / 共 {todos.length})
          </h3>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newTodoTitle.trim() || savingTodo) return;
              setSavingTodo(true);
              try {
                const params = {
                  title: newTodoTitle.trim(),
                  dueAt: newTodoDue ? Date.parse(`${newTodoDue}T00:00:00`) : null,
                  remindAt: editingTodo && newTodoReminder === localReminderInput(editingTodo.remindAt)
                    ? editingTodo.remindAt : newTodoReminder ? Date.parse(newTodoReminder) : null,
                };
                const res = editingTodo
                  ? await api.updateTodo(editingTodo.todoId, { ...params, expectedVersion: editingTodo.version })
                  : await api.createTodo(params);
                if (res.data.ok) {
                  resetTodoForm();
                  onToast(editingTodo ? "已保存待办" : "已添加个人待办");
                  await loadAll();
                } else {
                  onToast(res.data.error ?? "保存待办失败");
                }
              } finally {
                setSavingTodo(false);
              }
            }}
            className="bg-canvas border border-line rounded-xl p-3 flex flex-wrap items-center gap-2 text-xs"
          >
            <input
              type="text"
              data-todo-title-input
              value={newTodoTitle}
              onChange={(e) => setNewTodoTitle(e.target.value)}
              placeholder="新增个人待办"
              className="flex-1 min-w-[200px] rounded-lg border border-line px-3 py-1.5 text-xs"
            />
            <label className="grid gap-1 text-xs">到期日期
            <input
              type="date"
              aria-label="待办到期日期"
              value={newTodoDue}
              onChange={(e) => setNewTodoDue(e.target.value)}
              className="rounded-lg border border-line px-2 py-1.5 text-xs"
            />
            </label>
            <label className="grid gap-1 text-xs">提醒时间
            <input
              type="datetime-local"
              aria-label="提醒时间"
              value={newTodoReminder}
              onChange={(e) => setNewTodoReminder(e.target.value)}
              className="rounded-lg border border-line px-2 py-1.5 text-xs"
            />
            </label>
            <Button hierarchy="tertiary"
              type="submit"
              data-action="add-todo"
              disabled={savingTodo}
              className="px-3 py-1.5 rounded-lg bg-solid text-on-solid font-medium"
            >
              {editingTodo ? "保存待办" : "添加待办"}
            </Button>
            {editingTodo && <Button hierarchy="tertiary" type="button" onClick={resetTodoForm}>取消编辑</Button>}
          </form>
          {routineDraft && (
            <InlineRoutineDraftCard key={`${routineDraft.draftId}:${routineDraft.version}`} draft={routineDraft} onToast={onToast}
              onUpdated={async () => {
                const res = await api.listRoutineDrafts(routineDraft.conversationId);
                const updated = res.data.drafts?.find((item) => item.draftId === routineDraft.draftId);
                if (res.data.ok) setRoutineDraft(updated ?? null);
              }} />
          )}
          <div className="bg-canvas border border-line rounded-xl divide-y divide-line">
            {todos.length === 0 ? (
              <div className="p-4 text-xs text-muted">暂无个人待办</div>
            ) : (
              todos.map((t) => (
                <div
                  key={t.todoId}
                  data-todo-row={t.todoId}
                  data-todo-status={t.status}
                  className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className={`font-medium ${t.status === "DONE" ? "line-through text-muted" : "text-ink"}`}>
                      {t.title}
                    </div>
                    <div className="text-[11px] text-muted flex flex-wrap gap-2">
                      {t.dueAt && <span>到期：{new Date(t.dueAt).toLocaleDateString()}</span>}
                      {t.remindAt !== null && <span>提醒：{new Date(t.remindAt).toLocaleString()}</span>}
                      {t.sourceLabel && <span>来源：{t.sourceLabel}</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button hierarchy="tertiary" type="button" className="text-accent" data-action="edit-todo" onClick={() => {
                      setEditingTodo(t);
                      setNewTodoTitle(t.title);
                      setNewTodoReminder(localReminderInput(t.remindAt));
                      setNewTodoDue(t.dueAt === null ? "" : new Date(t.dueAt).toLocaleDateString("sv-SE"));
                    }}>编辑</Button>
                    <Button hierarchy="tertiary" type="button" className="text-accent" onClick={() => void onCreateConversation(t.title)}>
                      在聊天中处理
                    </Button>
                    <Button hierarchy="tertiary" type="button" className="text-accent" onClick={async () => {
                      const res = await api.upsertRoutineDraft({
                        conversationId: "workspace", scopeId: t.scopeId, sourceKind: "todo", sourceTodoId: t.todoId,
                        name: t.title, text: t.title, prompt: t.notes || t.title,
                      });
                      if (res.data.ok && res.data.draft) setRoutineDraft(res.data.draft);
                      else onToast(res.data.error ?? "无法起草例程");
                    }}>起草例程</Button>
                    {t.canOpenSourceConversation && t.sourceConversationId && (
                      <Button hierarchy="tertiary"
                        type="button"
                        onClick={() => onJumpToConversation(t.sourceConversationId!)}
                        className="px-2 py-1 rounded border border-line text-[11px] text-ink"
                      >
                        原会话
                      </Button>
                    )}
                    <Button hierarchy="tertiary"
                      type="button"
                      data-action="toggle-todo"
                      onClick={async () => {
                        const next = t.status === "OPEN" ? "DONE" : "OPEN";
                        await api.setTodoStatus(t.todoId, next, t.version);
                        await loadAll();
                      }}
                      className="px-2.5 py-1 rounded border border-line bg-surface text-ink text-[11px] font-medium"
                    >
                      {t.status === "OPEN" ? "完成" : "重开"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <RememberedRules rules={rules} onUpdated={loadAll} onToast={onToast} />
      </div>
    </section>
  );
};
