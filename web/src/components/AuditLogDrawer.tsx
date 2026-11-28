import React, { useEffect, useState } from "react";
import { api, formatMicroUsd, type AuthorizedAuditLogItem } from "../client/api";

interface AuditLogDrawerProps {
  onClose: () => void;
  target?: { runId?: string; triggerId?: string };
  onJumpToConversation: (conversationId: string, runId: string) => void;
}

const CATEGORIES = [
  { id: "", label: "全部" },
  { id: "approval", label: "审批" },
  { id: "effect", label: "外发" },
  { id: "decision", label: "待回答" },
  { id: "routine", label: "例程" },
  { id: "permission", label: "权限" },
  { id: "budget", label: "预算" },
  { id: "todo", label: "待办" },
  { id: "persona", label: "人设" },
] as const;

export const AuditLogDrawer: React.FC<AuditLogDrawerProps> = ({ onClose, target, onJumpToConversation }) => {
  const [date, setDate] = useState("");
  const [category, setCategory] = useState("");
  const [includeAll, setIncludeAll] = useState(false);
  const [items, setItems] = useState<AuthorizedAuditLogItem[]>([]);
  const [nextBeforeSeq, setNextBeforeSeq] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async (append = false, beforeSeq?: number) => {
    setLoading(true);
    try {
      const res = await api.listAuditLog({
        date: date || undefined,
        category: category || undefined,
        includeAll,
        beforeSeq,
        limit: 40,
        ...target,
      });
      if (res.data.ok) {
        setItems((prev) => (append ? [...prev, ...res.data.items] : res.data.items));
        setNextBeforeSeq(res.data.nextBeforeSeq);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(false);
  }, [date, category, includeAll, target]);

  // Group items by dateKey
  const grouped = items.reduce<Record<string, AuthorizedAuditLogItem[]>>((acc, item) => {
    (acc[item.dateKey] ??= []).push(item);
    return acc;
  }, {});
  const dates = Object.keys(grouped).sort((a, b) => b.localeCompare(a));

  return (
    <div
      data-audit-log-drawer
      role="dialog"
      aria-label="操作记录"
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
    >
      <div className="w-full max-w-xl bg-white h-full flex flex-col shadow-xl border-l border-slate-200">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">操作记录</h2>
            <p className="text-[11px] text-slate-500">仅展示当前主体有权查看的受控审计事件与可验证运行链接。</p>
          </div>
          <button
            type="button"
            data-action="close-audit-log"
            onClick={onClose}
            className="px-2.5 py-1 rounded-md border border-slate-300 text-xs text-slate-700"
          >
            关闭
          </button>
        </div>

        <div className="p-3 border-b border-slate-100 space-y-2 text-xs bg-slate-50/70">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="按日期筛选"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
            />
            {date && (
              <button
                type="button"
                onClick={() => setDate("")}
                className="text-[11px] text-slate-600 underline"
              >
                清除日期
              </button>
            )}
            <label className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-600">
              <input
                type="checkbox"
                checked={includeAll}
                onChange={(e) => setIncludeAll(e.target.checked)}
              />
              <span>包含全部细粒度事件</span>
            </label>
          </div>
          <div className="flex flex-wrap gap-1">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`px-2 py-0.5 rounded-full text-[11px] border ${
                  category === c.id
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white text-slate-600 border-slate-200"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {loading && items.length === 0 ? (
            <div className="text-xs text-slate-400">正在加载操作记录...</div>
          ) : dates.length === 0 ? (
            <div className="text-xs text-slate-400">当前筛选条件下暂无有权查看的记录。</div>
          ) : (
            dates.map((dk) => (
              <div key={dk} className="space-y-2">
                <div className="text-[11px] font-bold text-slate-500 sticky top-0 bg-white py-1">
                  {dk}
                </div>
                <div className="space-y-1.5">
                  {grouped[dk]!.map((ev) => (
                    <div
                      key={ev.seq}
                      data-audit-event={ev.seq}
                      className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{ev.eventType}</span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {new Date(ev.occurredAt).toLocaleTimeString()} · #{ev.seq}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                        <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">
                          {ev.category}
                        </span>
                        <span className="font-mono text-[10px] truncate max-w-[200px]">{ev.entityId}</span>
                        {ev.reason && <span className="text-slate-700">原因: {ev.reason}</span>}
                        {ev.deltaMu !== null && (
                          <span className="font-mono text-slate-700">{formatMicroUsd(ev.deltaMu)}</span>
                        )}
                      </div>
                      {ev.canViewRun && ev.conversationId && ev.runId && (
                        <div>
                          <button
                            type="button"
                            data-action="audit-view-run"
                            onClick={() => {
                              onJumpToConversation(ev.conversationId!, ev.runId!);
                              onClose();
                            }}
                            className="text-[11px] font-semibold text-blue-700 hover:underline"
                          >
                            查看这次运行 (会话 #{ev.conversationId})
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}

          {nextBeforeSeq !== null && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void load(true, nextBeforeSeq)}
              className="w-full py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 font-medium"
            >
              {loading ? "加载中..." : "加载更早记录"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
