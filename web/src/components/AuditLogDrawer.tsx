import { auditEventLabels } from "../client/audit-labels";
import { Money } from "../client/money";
import { Button, Modal } from "@earendil-works/elanor-react";
import { CloseIcon } from "@earendil-works/elanor-icons-react/close";
import { Sheet, usePhoneLayout } from "./Sheet";
import React, { useEffect, useState } from "react";
import { api, type AuthorizedAuditLogItem } from "../client/api";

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
  const phone = usePhoneLayout();
  const [query, setQuery] = useState("");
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

  const terms = query.trim().toLowerCase().split(/\s+/u);
  const matching = items.filter((event) => {
    const text = [event.eventType, auditEventLabels[event.eventType], event.entityId, event.reason,
      CATEGORIES.find(({ id }) => id === event.category)?.label].join(" ").toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const grouped = matching.reduce<Record<string, AuthorizedAuditLogItem[]>>((acc, item) => {
    (acc[item.dateKey] ??= []).push(item);
    return acc;
  }, {});
  const dates = Object.keys(grouped).sort((a, b) => b.localeCompare(a));

  const body = (
    <div className="audit-content" data-audit-log-drawer>
        <div className="p-3 border-b border-line space-y-2 text-xs bg-surface">
          <input type="search" aria-label="关键词搜索操作记录" placeholder="搜索已载入的操作记录"
            value={query} onChange={(event) => setQuery(event.target.value)}
            className="w-full rounded-md border border-line bg-canvas px-2 py-1" />
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="按日期筛选"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-md border border-line bg-canvas px-2 py-1 text-xs"
            />
            {date && (
              <Button hierarchy="tertiary"
                type="button"
                onClick={() => setDate("")}
                className="text-[11px] text-muted underline"
              >
                清除日期
              </Button>
            )}
            <label className="ml-auto flex items-center gap-1.5 text-[11px] text-muted">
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
              <Button hierarchy="tertiary"
                key={c.id} aria-pressed={category === c.id} style={category === c.id ? { backgroundColor: "var(--accent-surface)", color: "var(--ink)", borderColor: "var(--accent)" } : undefined}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`px-2 py-0.5 rounded-full text-[11px] border ${
                  category === c.id
                    ? "bg-solid text-on-solid border-solid"
                    : "bg-canvas text-muted border-line"
                }`}
              >
                {c.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {loading && items.length === 0 ? (
            <div className="text-xs text-muted">正在加载操作记录...</div>
          ) : dates.length === 0 ? (
            <div className="text-xs text-muted">当前筛选条件下暂无有权查看的记录。</div>
          ) : (
            dates.map((dk) => (
              <div key={dk} className="space-y-2">
                <div className="text-[11px] font-bold text-muted sticky top-0 bg-canvas py-1">
                  {dk}
                </div>
                <div className="space-y-1.5">
                  {grouped[dk]!.map((ev) => (
                    <div
                      key={ev.seq}
                      data-audit-event={ev.seq}
                      className="audit-entry text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-ink">{auditEventLabels[ev.eventType] ?? ev.eventType}</span>
                        <span className="font-mono text-[10px] text-muted">
                          {new Date(ev.occurredAt).toLocaleTimeString()} · #{ev.seq}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                        <span className="px-1.5 py-0.5 rounded bg-canvas border border-line font-mono text-[10px]">
                          {CATEGORIES.find(({ id }) => id === ev.category)?.label ?? ev.category}
                        </span>
                        <span className="font-mono text-[10px] truncate max-w-[200px]">{ev.entityId.startsWith("mdg_") ? "模型送模授权" : ev.entityId.startsWith("srg_") ? "资料读取授权" : auditEventLabels[ev.entityType] ?? ev.entityType}</span>
                        {ev.reason && <span className="text-ink">原因 · {auditEventLabels[ev.reason] ?? ev.reason}</span>}
                        {ev.deltaMu !== null && (
                          <span className="font-mono text-ink"><Money mu={ev.deltaMu} /></span>
                        )}
                      </div>
                      <details>
                        <summary className="cursor-pointer text-muted">事件详情</summary>
                        <code className="break-all">{ev.eventType} · {ev.entityType} · {ev.entityId}</code>
                      </details>
                      {ev.canViewRun && ev.conversationId && ev.runId && (
                        <div>
                          <Button hierarchy="tertiary"
                            type="button"
                            data-action="audit-view-run"
                            onClick={() => {
                              onJumpToConversation(ev.conversationId!, ev.runId!);
                              onClose();
                            }}
                            className="text-[11px] font-semibold text-accent hover:underline"
                          >
                            查看这次运行 (会话 #{ev.conversationId})
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}

          {nextBeforeSeq !== null && (
            <Button hierarchy="tertiary"
              type="button"
              disabled={loading}
              onClick={() => void load(true, nextBeforeSeq)}
              className="w-full py-2 rounded-lg border border-line bg-canvas text-xs text-ink font-medium"
            >
              {loading ? "加载中..." : "加载更早记录"}
            </Button>
          )}
        </div>
    </div>
  );
  if (phone) return <Sheet title="操作记录" open onClose={onClose} closeDataAction="close-audit-log">{body}</Sheet>;
  return <Modal.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Modal.Portal>
      <Modal.Backdrop className="sheet-backdrop" />
      <Modal.Viewport className="audit-viewport">
        <Modal.Popup className="audit-popup" aria-modal="true">
          <header className="panel-heading">
            <Modal.Title>操作记录</Modal.Title>
            <Modal.Close className="panel-close" aria-label="关闭操作记录" data-action="close-audit-log"><CloseIcon /></Modal.Close>
          </header>
          {body}
        </Modal.Popup>
      </Modal.Viewport>
    </Modal.Portal>
  </Modal.Root>;
};
