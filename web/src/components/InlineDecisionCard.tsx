import { Button, Card } from "@earendil-works/elanor-react";
import React, { useEffect, useRef, useState } from "react";
import { api, type BusinessDecisionView } from "../client/api";
import { clearDraft, draftKey, readDraft, writeDraft } from "../client/tab-drafts";

interface InlineDecisionCardProps {
  principalId: string;
  decision: BusinessDecisionView;
  answerSource: "card" | "inbox";
  showJumpButton?: boolean;
  onJumpToConversation?: (conversationId: string) => void;
  onUpdated: () => Promise<void>;
}

const DELIVERY_LABELS: Record<BusinessDecisionView["deliveryStatus"], { text: string; tone: string }> = {
  WAITING: { text: "等待你决定", tone: "bg-accent-surface text-accent border-line" },
  RECORDED: { text: "已记录答复 · 待投递", tone: "bg-caution-surface text-caution border-line" },
  DELIVERED: { text: "任务已收到", tone: "bg-accent-surface text-accent border-line" },
  RESUMED: { text: "任务已续跑", tone: "bg-positive-surface text-positive border-line" },
  NEEDS_REVIEW: { text: "待核对", tone: "bg-critical-surface text-critical border-line" },
  EXPIRED: { text: "已过期", tone: "bg-filled text-muted border-line" },
  CANCELLED: { text: "已取消", tone: "bg-filled text-muted border-line" },
};

export const InlineDecisionCard: React.FC<InlineDecisionCardProps> = ({
  principalId,
  decision,
  answerSource,
  showJumpButton,
  onJumpToConversation,
  onUpdated,
}) => {
  const isPending = decision.state === "PENDING";
  const storage = draftKey(principalId, decision.runtimeEpoch, decision.conversationId, "decision", decision.decisionId);
  const [saved] = useState(() => isPending ? readDraft<{ version: number; option: string; text: string }>(storage) : undefined);
  const restored = saved?.version === decision.version ? saved : undefined;
  const [selectedOption, setSelectedOption] = useState(() =>
    restored && decision.options.some(({ id }) => id === restored.option) ? restored.option : decision.selectedOption ?? "");
  const [answerText, setAnswerText] = useState(() => typeof restored?.text === "string" ? restored.text : decision.answerText ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastAttempt = useRef<{ content: string; key: string } | undefined>(undefined);

  const badge = DELIVERY_LABELS[decision.deliveryStatus] ?? DELIVERY_LABELS.WAITING;
  useEffect(() => {
    if (!isPending || (saved && saved.version !== decision.version)) clearDraft(storage);
  }, [decision.version, isPending, saved, storage]);

  const update = (option: string, text: string) => {
    if (option || text) writeDraft(storage, { version: decision.version, option, text });
    else clearDraft(storage);
    setSelectedOption(option);
    setAnswerText(text);
  };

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
      } else {
        update("", "");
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
          <span className="text-xs font-bold text-accent">需要你决定</span>
          <span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${badge.tone}`}>
            {badge.text}
          </span>
          {decision.sourceLabel && (
            <span className="px-2 py-0.5 rounded-full text-xs bg-filled text-muted">
              {decision.sourceLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span>截止：{new Date(decision.expiresAt).toLocaleString()}</span>
          {showJumpButton && onJumpToConversation && (
            <Button
              type="button"
              data-action="jump-decision-conv"
              onClick={() => onJumpToConversation(decision.conversationId)}
              className="px-2 py-0.5 rounded border border-line bg-canvas text-ink hover:bg-surface"
            >
              回到会话 #{decision.conversationId}
            </Button>
          )}
        </div>
      </div>

      <p className="text-sm text-ink font-medium whitespace-pre-wrap">{decision.question}</p>

      {isPending ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          {decision.options.length > 0 && (
            <div className="space-y-1.5">
              {decision.options.map((opt) => (
                <label
                  key={opt.id}
                  className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer text-xs ${
                    selectedOption === opt.id
                      ? "border-accent bg-accent-surface text-accent"
                      : "border-line bg-surface text-ink hover:border-line"
                  }`}
                >
                  <input
                    type="radio"
                    name={`dec-${decision.decisionId}`}
                    value={opt.id}
                    checked={selectedOption === opt.id}
                    onChange={() => update(opt.id, answerText)}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-medium">{opt.label}</div>
                    {opt.description && <div className="text-xs text-muted mt-0.5">{opt.description}</div>}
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
              onChange={(e) => update(selectedOption, e.target.value)}
              placeholder={decision.options.length > 0 ? "补充说明（可选）" : "输入你的决定"}
              className="w-full rounded-lg border border-line px-3 py-2 text-xs focus:border-accent focus:outline-none"
            />
          )}

          {error && (
            <div role="alert" className="text-xs text-critical">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            {(selectedOption || answerText) && <Button hierarchy="tertiary" type="button" disabled={busy}
              onClick={() => update("", "")}>清空草稿</Button>}
            <Button
              type="submit"
              data-action="submit-decision"
              disabled={busy || (!selectedOption && !answerText.trim())}
              className="px-3.5 py-1.5 rounded-lg bg-solid hover:bg-solid disabled:opacity-40 text-on-solid text-xs font-semibold"
            >
              {busy ? "提交中..." : "提交决定"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="rounded-lg bg-surface border border-line p-2.5 text-xs text-ink space-y-1">
          {decision.selectedOption && (
            <div>
              <span className="text-muted">已选方案：</span>
              <span className="font-medium text-ink">{decision.options.find(option => option.id === decision.selectedOption)?.label ?? (decision.selectedOption === "decline" ? "拒绝" : decision.selectedOption)}</span>
            </div>
          )}
          {decision.answerText && (
            <div>
              <span className="text-muted">答复内容：</span>
              <span className="text-ink">{decision.answerText}</span>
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
              className="mt-1 px-2.5 py-1 rounded border border-line bg-caution-surface text-caution text-xs font-medium"
            >
              重新投递唤醒
            </Button>
          )}
          {decision.deliveryStatus === "NEEDS_REVIEW" && (
            <div className="text-critical">
              任务状态待核对（{decision.deliveryReason ?? "unverified"}）。请回原会话确认或重新发起。
            </div>
          )}
        </div>
      )}
    </Card>
  );
};
