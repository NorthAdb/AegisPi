import { Button, Card } from "@earendil-works/elanor-react";
import React, { useState } from "react";
import { api, type RoutineDraftView } from "../client/api";

interface InlineRoutineDraftCardProps {
  draft: RoutineDraftView;
  onUpdated: () => Promise<void>;
  onToast?: (msg: string) => void;
  confirmAction?: string;
}

export const InlineRoutineDraftCard: React.FC<InlineRoutineDraftCardProps> = ({
  draft,
  onUpdated,
  onToast,
  confirmAction = "confirm-routine-draft",
}) => {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(draft.name);
  const [prompt, setPrompt] = useState(draft.prompt);
  const [timezone, setTimezone] = useState(draft.timezone);
  const [scheduleText, setScheduleText] = useState("");
  const [rememberRule, setRememberRule] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isConfirmed = draft.state === "CONFIRMED";
  if (draft.state === "CANCELLED") return <p role="status" data-cancelled-draft={draft.draftId}
    className="text-xs text-muted">已取消例程草稿，原待办保留。</p>;

  async function cancelTodoDraft() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.cancelTodoDraft(draft);
      if (!res.data.ok) setError("草稿或权限已变化，未取消。请核对当前状态。");
      await onUpdated();
    } catch {
      setError("无法确认取消结果，请核对草稿和已启用的例程。");
    } finally {
      setBusy(false);
    }
  }

  const handleSaveEdit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.upsertRoutineDraft({
        draftId: draft.draftId,
        expectedVersion: draft.version,
        conversationId: draft.conversationId,
        scopeId: draft.scopeId,
        name,
        prompt,
        timezone,
        text: scheduleText.trim() || undefined,
      });
      if (!res.data.ok) {
        setError(res.data.error ?? "更新草稿失败");
        return;
      }
      setEditing(false);
      onToast?.(`已更新例程草稿至 v${res.data.draft?.version ?? draft.version + 1}`);
      await onUpdated();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.confirmRoutineDraft(draft.draftId, {
        expectedVersion: draft.version,
        expectedPreviewHash: draft.previewHash,
        confirmIdempotencyKey: `ui-cfm:${draft.draftId}:v${draft.version}`,
        rememberRule,
      });
      if (!res.data.ok) {
        setError(res.data.error ?? "草稿信息已变动，请复核后确认");
        await onUpdated();
        return;
      }
      onToast?.(res.data.idempotentReplay ? "该例程已启用（幂等）" : `例程已启用 (${res.data.routineId})`);
      await onUpdated();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      data-routine-draft-card={draft.draftId}
      data-draft-version={draft.version}
      data-draft-state={draft.state}
      className="inline-governance space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-bold text-accent">例程草稿 · v{draft.version}</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
              isConfirmed
                ? "bg-positive-surface text-positive border-line"
                : "bg-accent-surface text-accent border-line"
            }`}
          >
            {isConfirmed ? `已启用 (${draft.confirmedRoutineId})` : "待确认"}
          </span>
        </div>
        <span className="text-[11px] text-muted">
          下次计划：{draft.nextRunLocalText} ({draft.timezone})
        </span>
      </div>

      {editing ? (
        <div className="space-y-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-line px-2.5 py-1.5 text-xs"
            placeholder="例程名称"
          />
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            className="w-full rounded-lg border border-line px-2.5 py-1.5 text-xs"
            placeholder="任务内容"
          />
          <input
            type="text"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="w-full rounded-lg border border-line px-2.5 py-1.5 text-xs"
            placeholder="时区（如 Asia/Hong_Kong）"
          />
          <input type="text" value={scheduleText} onChange={(e) => setScheduleText(e.target.value)}
            aria-label="修改计划" placeholder="修改计划，例如每周五 16:30"
            className="w-full rounded-lg border border-line px-2.5 py-1.5 text-xs" />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              onClick={() => setEditing(false)}
              className="px-2.5 py-1 rounded border border-line text-ink"
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveEdit()}
              className="px-3 py-1 rounded bg-solid text-on-solid font-medium"
            >
              保存修改
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-1 text-ink">
          <div className="font-semibold text-ink">{draft.name}</div>
          <div className="text-muted whitespace-pre-wrap">{draft.prompt}</div>
          <div className="text-[11px] text-muted">
            频率：{draft.scheduleKind} · 作用域：{draft.scopeId}
            {draft.skipCondition ? ` · 跳过条件：${draft.skipCondition.label}` : ""}
          </div>
          {draft.parserDefaults.length > 0 && (
            <div className="text-[11px] text-caution bg-caution-surface border border-line rounded px-2 py-1">
              解析器建议默认值（可修改）：{draft.parserDefaults.join("，")}
            </div>
          )}
        </div>
      )}

      {error && <div role="alert" className="text-critical">{error}</div>}

      {!isConfirmed && !editing && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line">
          <label className="flex items-center gap-1.5 text-[11px] text-muted">
            <input
              type="checkbox"
              data-checkbox="remember-routine-rule"
              checked={rememberRule}
              onChange={(e) => setRememberRule(e.target.checked)}
            />
            <span>记住此类例程启用规则</span>
          </label>
          <p className="w-full text-xs text-muted">确认后才会安排执行。届时可能调用模型并产生费用，需服务运行且授权与预算有效。</p>
          <div className="flex flex-wrap items-center gap-2">
            {draft.conversationId==="workspace" && draft.sourceKind==="todo" && draft.sourceTodoId &&
              <Button type="button" data-action="cancel-todo-draft" disabled={busy}
                onClick={()=>void cancelTodoDraft()}>取消草稿，保留待办</Button>}
            <Button
              type="button"
              data-action="edit-routine-draft"
              disabled={busy}
              onClick={() => setEditing(true)}
              className="px-2.5 py-1 rounded-lg border border-line bg-canvas text-ink"
            >
              修改草稿
            </Button>
            <Button
              type="button"
              data-action={confirmAction}
              disabled={busy}
              onClick={() => void handleConfirm()}
              className="px-3 py-1 rounded-lg bg-solid hover:bg-solid text-on-solid font-semibold disabled:opacity-40"
            >
              {busy ? "启用中..." : "确认启用例程"}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
};
