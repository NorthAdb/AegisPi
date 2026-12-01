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
          <span className="font-bold text-blue-900">例程草稿 · v{draft.version}</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
              isConfirmed
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : "bg-blue-50 text-blue-700 border-blue-200"
            }`}
          >
            {isConfirmed ? `已启用 (${draft.confirmedRoutineId})` : "待确认"}
          </span>
        </div>
        <span className="text-[11px] text-slate-500">
          下次计划：{draft.nextRunLocalText} ({draft.timezone})
        </span>
      </div>

      {editing ? (
        <div className="space-y-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            placeholder="例程名称"
          />
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            placeholder="任务内容"
          />
          <input
            type="text"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            placeholder="时区（如 Asia/Hong_Kong）"
          />
          <input type="text" value={scheduleText} onChange={(e) => setScheduleText(e.target.value)}
            aria-label="修改计划" placeholder="修改计划，例如每周五 16:30"
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              onClick={() => setEditing(false)}
              className="px-2.5 py-1 rounded border border-slate-300 text-slate-700"
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveEdit()}
              className="px-3 py-1 rounded bg-slate-900 text-white font-medium"
            >
              保存修改
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-1 text-slate-700">
          <div className="font-semibold text-slate-900">{draft.name}</div>
          <div className="text-slate-600 whitespace-pre-wrap">{draft.prompt}</div>
          <div className="text-[11px] text-slate-500">
            频率：{draft.scheduleKind} · 作用域：{draft.scopeId}
            {draft.skipCondition ? ` · 跳过条件：${draft.skipCondition.label}` : ""}
          </div>
          {draft.parserDefaults.length > 0 && (
            <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
              解析器建议默认值（可修改）：{draft.parserDefaults.join("，")}
            </div>
          )}
        </div>
      )}

      {error && <div role="alert" className="text-rose-700">{error}</div>}

      {!isConfirmed && !editing && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
            <input
              type="checkbox"
              data-checkbox="remember-routine-rule"
              checked={rememberRule}
              onChange={(e) => setRememberRule(e.target.checked)}
            />
            <span>记住此类例程启用规则 (Tier 1)</span>
          </label>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              data-action="edit-routine-draft"
              onClick={() => setEditing(true)}
              className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700"
            >
              修改草稿
            </Button>
            <Button
              type="button"
              data-action={confirmAction}
              disabled={busy}
              onClick={() => void handleConfirm()}
              className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-40"
            >
              {busy ? "启用中..." : "确认启用例程"}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
};
