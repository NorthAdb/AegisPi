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

function localReminderInput(time: number | null): string {
  if (time === null) return "";
  const date = new Date(time);
  return new Date(time - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

interface ApprovalsViewProps {
  reminders: PersonalTodoView[];
  onFollowUpTodo: (todoId: string) => Promise<void>;
  onJumpToConversation: (conversationId: string) => void;
  onGlobalRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onCreateConversation: (draft?: string) => Promise<void>;
}

export const ApprovalsView: React.FC<ApprovalsViewProps> = ({
  reminders,
  onFollowUpTodo,
  onJumpToConversation,
  onGlobalRefresh,
  onToast,
  onCreateConversation,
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
    if (aRes.data.ok) setApprovals(aRes.data.approvals);
    if (dRes.data.ok) setDecisions(dRes.data.decisions);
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
      className="flex-1 min-h-0 overflow-y-auto custom-scroll p-4 md:p-8"
    >
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h2 className="text-lg font-bold text-slate-900">审批与规则</h2>
        </div>

        <details className="text-xs">
          <summary className="mb-2 cursor-pointer text-slate-700">哪些操作需要审批？</summary>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="bg-white border border-slate-200 rounded-xl p-4 border-t-4 border-t-emerald-600 space-y-1">
            <div className="font-bold text-emerald-700">Tier 0 · 自动放行与正向清单直通</div>
            <div className="text-slate-600 leading-relaxed">
              已授权只读；以及命中宿主正向清单（repo ID、操作、ref、path）的 NorthAdb/* 自有公开仓低风险写，由宿主自动签发并走两次 CAS，免弹审批卡。
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4 border-t-4 border-t-blue-600 space-y-1">
            <div className="font-bold text-blue-700">Tier 1 · 首次确认 / 记住规则</div>
            <div className="text-slate-600 leading-relaxed">
              本地受管写、草稿与例程创建启用。支持记住有作用域、有期限且可随时撤销的规则；撤销后页面与聊天均须重新确认。
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4 border-t-4 border-t-amber-600 space-y-1">
            <div className="font-bold text-amber-700">Tier 2 · 逐次强校验审批</div>
            <div className="text-slate-600 leading-relaxed">
              Gmail 发信逐次批准；外仓写入与高危写（受保护分支、工作流、发布、强推、删除）排除出 Tier 0，未入写入白名单默认拒绝。
            </div>
          </div>
          </div>
        </details>

        {/* Approvals Queue */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={!history} onClick={() => setHistory(false)}
                className={`rounded-md px-2 py-1 text-xs ${!history ? "bg-slate-900 text-white" : "border border-slate-300"}`}>
                待处理 ({pending.length})
              </button>
              <button type="button" aria-pressed={history} onClick={() => setHistory(true)}
                className={`rounded-md px-2 py-1 text-xs ${history ? "bg-slate-900 text-white" : "border border-slate-300"}`}>
                历史 ({approvals.length - pending.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => void loadAll()}
              className="text-xs px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-700"
            >
              刷新队列
            </button>
          </div>
          {displayed.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs text-slate-400">
              {history ? "暂无审批历史" : "没有待处理的审批"}
            </div>
          ) : (
            <div className="space-y-3">
              {displayed.map((p) => (
                <InlineApprovalCard
                  key={`${p.proposalId}:r${p.revision}`}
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
          <h3 className="text-sm font-semibold text-slate-800">
            待回答事项 ({pendingDecisions.length})
          </h3>
          {decisions.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs text-slate-400">
              当前没有待回答的业务问题
            </div>
          ) : (
            <div className="space-y-3">
              {decisions.map((d) => (
                <InlineDecisionCard
                  key={`${d.decisionId}:v${d.version}`}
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
          <h3 className="text-sm font-semibold text-slate-800">
            个人待办 ({todos.filter((t) => t.status === "OPEN").length} 待完成 / 共 {todos.length})
          </h3>
          {reminders.length > 0 && (
            <div className="space-y-2" data-todo-reminders>
              <h4 className="text-sm font-semibold text-rose-800">已到期提醒</h4>
              {reminders.map((todo) => (
                <article key={todo.todoId} data-todo-reminder={todo.todoId}
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm">
                  <div className="font-medium break-words">{todo.title}</div>
                  {todo.notes && <p className="mt-1 break-words text-xs text-slate-700">{todo.notes}</p>}
                  <div className="mt-2 flex flex-wrap gap-2 text-xs">
                    {([
                      ["done", "已完成"],
                      ["snooze", "延后 1 小时"],
                      ["follow-up", "交给 Pi 处理"],
                    ] as const).map(([action, label]) => (
                      <button key={action} type="button" disabled={actingOnReminder !== null}
                        data-reminder-action={action}
                        onClick={() => void actOnReminder(todo, action)}
                        className="min-h-9 rounded-md border border-rose-200 bg-white px-2 text-rose-900 disabled:opacity-50">
                        {label}
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          )}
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
            className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2 text-xs"
          >
            <input
              type="text"
              data-todo-title-input
              value={newTodoTitle}
              onChange={(e) => setNewTodoTitle(e.target.value)}
              placeholder="新增个人待办"
              className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
            <input
              type="date"
              aria-label="待办到期日期"
              value={newTodoDue}
              onChange={(e) => setNewTodoDue(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
            />
            <input
              type="datetime-local"
              aria-label="提醒时间"
              value={newTodoReminder}
              onChange={(e) => setNewTodoReminder(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
            />
            <button
              type="submit"
              data-action="add-todo"
              disabled={savingTodo}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-medium"
            >
              {editingTodo ? "保存待办" : "添加待办"}
            </button>
            {editingTodo && <button type="button" onClick={resetTodoForm}>取消编辑</button>}
          </form>
          {routineDraft && (
            <InlineRoutineDraftCard key={`${routineDraft.draftId}:${routineDraft.version}`} draft={routineDraft} onToast={onToast}
              onUpdated={async () => {
                const res = await api.listRoutineDrafts(routineDraft.conversationId);
                const updated = res.data.drafts?.find((item) => item.draftId === routineDraft.draftId);
                if (res.data.ok) setRoutineDraft(updated ?? null);
              }} />
          )}
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {todos.length === 0 ? (
              <div className="p-4 text-xs text-slate-400">暂无个人待办</div>
            ) : (
              todos.map((t) => (
                <div
                  key={t.todoId}
                  data-todo-row={t.todoId}
                  data-todo-status={t.status}
                  className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className={`font-medium ${t.status === "DONE" ? "line-through text-slate-400" : "text-slate-900"}`}>
                      {t.title}
                    </div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-2">
                      {t.dueAt && <span>到期：{new Date(t.dueAt).toLocaleDateString()}</span>}
                      {t.remindAt !== null && <span>提醒：{new Date(t.remindAt).toLocaleString()}</span>}
                      {t.sourceLabel && <span>来源：{t.sourceLabel}</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" className="text-blue-700" data-action="edit-todo" onClick={() => {
                      setEditingTodo(t);
                      setNewTodoTitle(t.title);
                      setNewTodoReminder(localReminderInput(t.remindAt));
                      setNewTodoDue(t.dueAt === null ? "" : new Date(t.dueAt).toLocaleDateString("sv-SE"));
                    }}>编辑</button>
                    <button type="button" className="text-blue-700" onClick={() => void onCreateConversation(t.title)}>
                      在聊天中处理
                    </button>
                    <button type="button" className="text-blue-700" onClick={async () => {
                      const res = await api.upsertRoutineDraft({
                        conversationId: "workspace", scopeId: t.scopeId, sourceKind: "todo", sourceTodoId: t.todoId,
                        name: t.title, text: t.title, prompt: t.notes || t.title,
                      });
                      if (res.data.ok && res.data.draft) setRoutineDraft(res.data.draft);
                      else onToast(res.data.error ?? "无法起草例程");
                    }}>起草例程</button>
                    {t.canOpenSourceConversation && t.sourceConversationId && (
                      <button
                        type="button"
                        onClick={() => onJumpToConversation(t.sourceConversationId!)}
                        className="px-2 py-1 rounded border border-slate-300 text-[11px] text-slate-700"
                      >
                        原会话
                      </button>
                    )}
                    <button
                      type="button"
                      data-action="toggle-todo"
                      onClick={async () => {
                        const next = t.status === "OPEN" ? "DONE" : "OPEN";
                        await api.setTodoStatus(t.todoId, next, t.version);
                        await loadAll();
                      }}
                      className="px-2.5 py-1 rounded border border-slate-300 bg-slate-50 text-slate-800 text-[11px] font-medium"
                    >
                      {t.status === "OPEN" ? "完成" : "重开"}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Remembered Tier 1 Rules */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-800">已记住的 Tier 1 作用域规则 ({rules.length})</h3>
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {rules.length === 0 ? (
              <div className="p-4 text-xs text-slate-400">暂无有效记住规则</div>
            ) : (
              rules.map((r) => (
                <div
                  key={r.ruleId}
                  data-rule-row={r.ruleId}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-900">
                      {r.toolName} · {r.targetPattern}
                    </div>
                    <div className="text-slate-600">{r.actionSummary || "Tier 1 自动放行规则"}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      scope: {r.scopeId} · 到期: {new Date(r.expiresAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-action="revoke-rule"
                    onClick={async () => {
                      const res = await api.revokeRule(r.ruleId);
                      onToast(res.data.ok ? "规则已撤销，下次操作须重新确认" : `撤销失败: ${res.data.error}`);
                      await loadAll();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-700 font-medium shrink-0"
                  >
                    撤销规则
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
