import { Button, Card } from "@earendil-works/elanor-react";
import React, { useRef, useState } from "react";
import { api, type BusinessDecisionView } from "../client/api";

interface InlineDecisionCardProps {
  decision: BusinessDecisionView;
  answerSource: "card" | "inbox";
  showJumpButton?: boolean;
  onJumpToConversation?: (conversationId: string) => void;
  onUpdated: () => Promise<void>;
}

const DELIVERY_LABELS: Record<BusinessDecisionView["deliveryStatus"], { text: string; tone: string }> = {
  WAITING: { text: "等待你决定", tone: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  RECORDED: { text: "已记录答复 · 待投递", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  DELIVERED: { text: "任务已收到", tone: "bg-sky-50 text-sky-800 border-sky-200" },
  RESUMED: { text: "任务已续跑", tone: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  NEEDS_REVIEW: { text: "待核对", tone: "bg-rose-50 text-rose-800 border-rose-200" },
  EXPIRED: { text: "已过期", tone: "bg-slate-100 text-slate-600 border-slate-200" },
  CANCELLED: { text: "已取消", tone: "bg-slate-100 text-slate-600 border-slate-200" },
};

export const InlineDecisionCard: React.FC<InlineDecisionCardProps> = ({
  decision,
  answerSource,
  showJumpButton,
  onJumpToConversation,
  onUpdated,
}) => {
  const [selectedOption, setSelectedOption] = useState<string>(decision.selectedOption ?? "");
  const [answerText, setAnswerText] = useState<string>(decision.answerText ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastAttempt = useRef<{ content: string; key: string } | undefined>(undefined);

  const badge = DELIVERY_LABELS[decision.deliveryStatus] ?? DELIVERY_LABELS.WAITING;
  const isPending = decision.state === "PENDING";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPending || busy) return;
    setBusy(true);
    setError(null);
    try {
      const content = JSON.stringify([decision.version, selectedOption, answerText.trim()]);
      if (lastAttempt.current?.content !== content) lastAttempt.current = { content, key: crypto.randomUUID() };
      const res = await api.answerDecision(decision.decisionId, {
        expectedVersion: decision.version,
        selectedOption: selectedOption || null,
        answerText: answerText.trim() || null,
        answerSource,
        idempotencyKey: lastAttempt.current.key,
      });
      if (!res.data.ok) {
        setError(res.data.error ?? res.data.code ?? "提交失败，请刷新后重试");
      }
      await onUpdated();
    } catch {
      setError("无法连接本机宿主，请稍后重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      data-decision-card={decision.decisionId}
      data-decision-state={decision.state}
      data-decision-delivery={decision.deliveryStatus}
      className="inline-governance space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-indigo-900">需要你决定</span>
          <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${badge.tone}`}>
            {badge.text}
          </span>
          {decision.sourceLabel && (
            <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-600">
              {decision.sourceLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <span>截止：{new Date(decision.expiresAt).toLocaleString()}</span>
          {showJumpButton && onJumpToConversation && (
            <Button
              type="button"
              data-action="jump-decision-conv"
              onClick={() => onJumpToConversation(decision.conversationId)}
              className="px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              回到会话 #{decision.conversationId}
            </Button>
          )}
        </div>
      </div>

      <p className="text-sm text-slate-900 font-medium whitespace-pre-wrap">{decision.question}</p>

      {isPending ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          {decision.options.length > 0 && (
            <div className="space-y-1.5">
              {decision.options.map((opt) => (
                <label
                  key={opt.id}
                  className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer text-xs ${
                    selectedOption === opt.id
                      ? "border-indigo-600 bg-indigo-50/70 text-indigo-950"
                      : "border-slate-200 bg-slate-50/50 text-slate-800 hover:border-slate-300"
                  }`}
                >
                  <input
                    type="radio"
                    name={`dec-${decision.decisionId}`}
                    value={opt.id}
                    checked={selectedOption === opt.id}
                    onChange={() => setSelectedOption(opt.id)}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-medium">{opt.label}</div>
                    {opt.description && <div className="text-[11px] text-slate-500 mt-0.5">{opt.description}</div>}
                  </div>
                </label>
              ))}
            </div>
          )}

          {(decision.allowFreeText || decision.options.length === 0) && (
            <textarea
              data-decision-text={decision.decisionId}
              rows={2}
              value={answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              placeholder={decision.options.length > 0 ? "补充说明（可选）" : "输入你的决定"}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-600 focus:outline-none"
            />
          )}

          {error && (
            <div role="alert" className="text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <Button
              type="submit"
              data-action="submit-decision"
              disabled={busy || (!selectedOption && !answerText.trim())}
              className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-semibold"
            >
              {busy ? "提交中..." : "提交决定"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-700 space-y-1">
          {decision.selectedOption && (
            <div>
              <span className="text-slate-500">已选方案：</span>
              <span className="font-medium text-slate-900">{decision.selectedOption}</span>
            </div>
          )}
          {decision.answerText && (
            <div>
              <span className="text-slate-500">答复内容：</span>
              <span className="text-slate-900">{decision.answerText}</span>
            </div>
          )}
          {decision.deliveryStatus === "RECORDED" && (
            <Button
              type="button"
              onClick={async () => {
                setBusy(true);
                try {
                  await api.redeliverDecision(decision.decisionId);
                  await onUpdated();
                } finally {
                  setBusy(false);
                }
              }}
              className="mt-1 px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-amber-800 text-[11px] font-medium"
            >
              重新投递唤醒
            </Button>
          )}
          {decision.deliveryStatus === "NEEDS_REVIEW" && (
            <div className="text-rose-700">
              任务状态待核对（{decision.deliveryReason ?? "unverified"}）。请回原会话确认或重新发起。
            </div>
          )}
        </div>
      )}
    </Card>
  );
};
