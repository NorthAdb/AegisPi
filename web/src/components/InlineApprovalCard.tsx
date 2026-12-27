import { Button, Card } from "@earendil-works/elanor-react";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { currentSession } from "../client/request";
import { api, type ProposalView } from "../client/api";
import { clearDraft, draftKey, readDraft, writeDraft } from "../client/tab-drafts";

export function statusBadgeTone(label: string): string {
  if (label === "远端已确认" || label === "已受理" || label === "INSTALLED" || label === "done") {
    return "bg-positive-surface text-positive border-line";
  }
  if (
    label === "结果待核对" ||
    label === "未提交，待核对" ||
    label === "待审批" ||
    label === "受理待核对" ||
    label === "CONFLICT_SAVED"
  ) {
    return "bg-caution-surface text-caution border-line";
  }
  if (label === "已拒绝" || label === "已过期" || label === "发送失败" || label === "error") {
    return "bg-critical-surface text-critical border-line";
  }
  return "bg-accent-surface text-accent border-line";
}

interface InlineApprovalCardProps {
  principalId: string;
  proposal: ProposalView;
  clockOffset: number;
  onUpdated: () => Promise<void> | void;
  onJumpToConversation?: (conversationId: string) => void;
  showJumpButton?: boolean;
}

export const InlineApprovalCard: React.FC<InlineApprovalCardProps> = ({
  principalId,
  proposal,
  clockOffset,
  onUpdated,
  onJumpToConversation,
  showJumpButton,
}) => {
  const payload = (proposal.snapshot?.["payload"] as Record<string, unknown> | undefined) ?? {};
  const isEmail = proposal.toolName === "send_email";
  const isCustomMcp = proposal.toolName.startsWith("mcp_custom-");
  const initialSubject = String(payload["subject"] ?? "");
  const initialBody = String(payload["body"] ?? "");
  const initialTo = Array.isArray(payload["to"]) ? (payload["to"] as unknown[]).map(String).join(", ") : "";
  const sender = typeof payload["smtpSender"] === "string" ? payload["smtpSender"] : null;

  // The host decides validity. Keep an idle, open card from offering an
  // expired action even if no further events arrive during its lifetime.
  const pending = proposal.approvalState === "PENDING" && !proposal.expired;
  const [elapsedId, setElapsedId] = useState<string>();
  const deadline = proposal.expiresAt - clockOffset;
  useEffect(() => {
    if (!pending) return;
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      const remaining = deadline - Date.now();
      if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
      else setElapsedId(proposal.approvalId);
    }
    check();
    return () => clearTimeout(timer);
  }, [deadline, pending, proposal.approvalId]);
  const elapsed = pending && elapsedId === proposal.approvalId;
  const label = elapsed ? "已过期" : proposal.uiStatusLabel;
  const isPending = pending && !elapsed;
  const editable = isEmail && isPending && !proposal.draftRedacted;
  const storage = draftKey(principalId, proposal.runtimeEpoch, proposal.conversationId, "approval", proposal.proposalId);
  // A receipt belongs to the mounted card and login that initiated it.
  // Reopening the same proposal can already have created a newer draft.
  const active = useRef(false);
  const session = currentSession();
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const stillHere = () => active.current && currentSession() === session;
  type MailDraft = { revision: number; subject: string; body: string };
  const [draft, setDraft] = useState<MailDraft | null>(() => {
    const saved = editable ? readDraft<MailDraft>(storage) : undefined;
    return saved && Number.isSafeInteger(saved.revision) && typeof saved.subject === "string" && typeof saved.body === "string"
      ? saved : null;
  });
  const subject = editable ? draft?.subject ?? initialSubject : initialSubject;
  const body = editable ? draft?.body ?? initialBody : initialBody;
  const dirty = editable && draft !== null;
  const conflict = dirty && draft.revision !== proposal.revision;
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [reconcileEvidence, setReconcileEvidence] = useState("");
  const [decisionKey] = useState(
    () => `dk-${proposal.approvalId}-r${proposal.revision}-${Math.random().toString(16).slice(2, 8)}`,
  );

  const discard = () => { clearDraft(storage); setDraft(null); };
  const update = (subject: string, body: string, revision = draft?.revision ?? proposal.revision) => {
    if (subject === initialSubject && body === initialBody) { discard(); return; }
    const next = { revision, subject, body };
    writeDraft(storage, next);
    setDraft(next);
  };
  useEffect(() => {
    if (!editable && (!elapsed || proposal.draftRedacted)) {
      clearDraft(storage);
      setDraft(null);
    }
  }, [editable, elapsed, proposal.draftRedacted, storage]);

  const canApprove = isPending && !dirty && !busy && !proposal.draftRedacted && proposal.hasChallenge;

  const handleSaveDraft = async () => {
    if (!editable || !draft || conflict || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const nextPayload = {
        ...payload,
        ...(isEmail ? { subject, body } : { body }),
      };
      const res = await api.saveDraft(proposal.proposalId, {
        conversationId: proposal.conversationId,
        expectedHeadRev: draft.revision,
        target: proposal.target,
        payload: nextPayload,
      });
      if (!stillHere()) return;
      if (!res.data.ok) {
        setFeedback(`保存失败 (${res.status}): ${res.data.message ?? res.data.code ?? "error"}`);
        if (res.status === 409) await onUpdated();
      } else {
        discard();
        setFeedback(`已保存新草稿版本 rev=${res.data.revision?.revision ?? "?"}`);
        await onUpdated();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDecide = async (choice: "APPROVE" | "REJECT") => {
    if (choice === "APPROVE" && dirty) {
      setFeedback("草稿有未保存修改，请先点击保存草稿再批准");
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const chal = await api.fetchApprovalChallenge(proposal.approvalId, proposal.conversationId);
      if (!stillHere()) return;
      if (!chal.data.ok || !chal.data.nonce) {
        setFeedback(`获取单次校验码失败 (${chal.status}): ${chal.data.message ?? chal.data.code ?? "denied"}`);
        await onUpdated();
        return;
      }
      const res = await api.decideApproval({
        approvalId: proposal.approvalId,
        conversationId: proposal.conversationId,
        decision: choice,
        expectedRevision: proposal.revision,
        expectedActionHash: proposal.actionHash,
        nonce: chal.data.nonce,
        decisionKey: `${decisionKey}-${choice.toLowerCase()}-r${proposal.revision}`,
      });
      if (!stillHere()) return;
      if (!res.data.ok) {
        setFeedback(`决定被拒绝 (${res.status}): ${res.data.message ?? res.data.code ?? "conflict"}`);
      } else {
        discard();
        setFeedback(
          choice === "APPROVE"
            ? `决定已受理 (${res.data.approvalState})，等待唯一提交器执行`
            : `已拒绝 (${res.data.approvalState})`,
        );
      }
      await onUpdated();
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async (conclusion: "CONFIRMED_SUCCEEDED" | "CONFIRMED_NOT_SENT") => {
    if (!proposal.effect?.effectId || !reconcileEvidence.trim()) {
      setFeedback("请填写人工核对依据后再提交");
      return;
    }
    setBusy(true);
    try {
      const res = await api.reconcileEffect(proposal.effect.effectId, {
        conclusion,
        evidenceRef: reconcileEvidence.trim(),
      });
      if (!stillHere()) return;
      setFeedback(res.data.ok ? "人工核对已记录" : `核对失败: ${res.data.message ?? res.data.code}`);
      await onUpdated();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      data-approval-card={proposal.approvalId}
      data-proposal-id={proposal.proposalId}
      data-approval-state={elapsed ? "EXPIRED" : proposal.approvalState}
      data-effect-state={proposal.effect?.state ?? ""}
      className="inline-governance space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-ink">
            {proposal.toolName === "send_email"
              ? "外发邮件审批卡"
              : proposal.toolName === "github_write_file"
                ? `GitHub 写入 (${proposal.autoIssuedTier0 ? "已授权自动执行" : "逐次确认"})`
                : isCustomMcp ? "MCP 写入审批" : `操作审批 (${proposal.toolName})`}
          </span>
          <span
            data-ui-status-label
            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${statusBadgeTone(label)}`}
          >
            {label}
          </span>
          <span className="font-mono text-[10px] text-muted">
            rev {proposal.revision} · hash {proposal.actionHash.slice(0, 12)}
          </span>
        </div>
        {showJumpButton && onJumpToConversation && (
          <Button
            type="button"
            data-action="jump-conversation"
            onClick={() => onJumpToConversation(proposal.conversationId)}
            className="text-xs px-2.5 py-1 rounded-md border border-line bg-surface hover:bg-filled text-ink"
          >
            跳回会话 #{proposal.conversationId}
          </Button>
        )}
      </div>

      <div className="text-xs text-muted space-y-1">
        <div>
          <span className="font-semibold text-ink">目标：</span>
          <span className="font-mono break-all">{proposal.target}</span>
        </div>
        {isEmail && initialTo && (
          <div>
            <span className="font-semibold text-ink">收件人：</span>
            <span>{initialTo}</span>
          </div>
        )}
        {isEmail && sender && (
          <div><span className="font-semibold text-ink">发件账号 </span><span>{sender}</span></div>
        )}
      </div>

      {conflict && <div data-approval-draft-conflict role="status" className="rounded border border-line bg-caution-surface p-2 text-xs">
        <p>审批正文已更新到第 {proposal.revision} 版。当前保留你在第 {draft.revision} 版上的修改。</p>
        <div className="flex flex-wrap gap-2 mt-2">
          <Button type="button" hierarchy="tertiary" data-action="discard-local-draft" onClick={discard} disabled={busy}>采用远端最新版</Button>
          <Button type="button" hierarchy="tertiary" data-action="keep-local-draft"
            onClick={() => update(subject, body, proposal.revision)} disabled={busy}>继续编辑</Button>
        </div>
      </div>}
      {proposal.draftRedacted ? (
        <div className="p-2.5 rounded-lg bg-critical-surface border border-line text-xs text-critical">
          来源读取权限已撤销，草稿正文已脱敏并禁止批准。
        </div>
      ) : isEmail ? (
        <div className="space-y-2">
          <div>
            <label className="block text-[11px] font-medium text-muted mb-1">邮件主题</label>
            <input
              type="text"
              data-field="draft-subject"
              disabled={!isPending || busy}
              value={subject}
              onChange={(e) => update(e.target.value, body)}
              className="w-full rounded-lg border border-line px-2.5 py-1.5 text-xs bg-surface focus:bg-canvas focus:border-solid focus:outline-none disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted mb-1">纯文本正文</label>
            <textarea
              rows={4}
              data-field="draft-body"
              disabled={!isPending || busy}
              value={body}
              onChange={(e) => update(subject, e.target.value)}
              className="w-full rounded-lg border border-line px-2.5 py-1.5 text-xs bg-surface focus:bg-canvas focus:border-solid focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>
      ) : (
        <pre className="text-xs font-mono bg-surface border border-line rounded-lg p-2.5 whitespace-pre-wrap break-all">
          {JSON.stringify(payload, null, 2)}
        </pre>
      )}

      {dirty && isPending && (
        <div data-dirty-warning className="text-xs text-caution bg-caution-surface border border-line rounded-lg px-2.5 py-1.5">
          草稿存在未保存修改。保存以生成新的 revision、actionHash 与 nonce 后方可批准。
        </div>
      )}

      {isPending && !proposal.draftRedacted && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {isEmail && (
            <Button
              type="button"
              data-action="save-draft"
              disabled={!dirty || busy || conflict}
              onClick={() => void handleSaveDraft()}
              className="px-3 py-1.5 rounded-lg border border-line bg-canvas hover:bg-surface text-ink text-xs font-medium disabled:opacity-55"
            >
              保存草稿
            </Button>
          )}
          {dirty && !conflict && <Button type="button" hierarchy="tertiary" data-action="discard-draft"
            onClick={discard} disabled={busy}>放弃修改</Button>}
          <Button
            type="button"
            data-action="approve"
            disabled={!canApprove}
            onClick={() => void handleDecide("APPROVE")}
            className={`px-3.5 py-1.5 rounded-lg bg-solid hover:bg-solid-hover text-on-solid text-xs font-medium disabled:opacity-40 ${isCustomMcp ? "workspace-touch" : ""}`}
          >
            批准并续跑
          </Button>
          <Button
            type="button"
            data-action="reject"
            disabled={busy}
            onClick={() => void handleDecide("REJECT")}
            className={`px-3 py-1.5 rounded-lg border border-line bg-critical-surface hover:bg-critical-surface text-critical text-xs font-medium disabled:opacity-40 ${isCustomMcp ? "workspace-touch" : ""}`}
          >
            拒绝
          </Button>
        </div>
      )}

      {proposal.effect && (
        <div className="text-[11px] font-mono text-muted bg-surface border border-line rounded-lg p-2 space-y-0.5">
          <div>
            effectId: {proposal.effect.effectId} · state: {proposal.effect.state}
          </div>
          {proposal.effect.receiptRef && <div>receipt: {proposal.effect.receiptRef}</div>}
          {proposal.effect.reason && <div>reason: {proposal.effect.reason}</div>}
        </div>
      )}

      {proposal.effect?.state === "UNKNOWN" && (
        <div className="p-2.5 rounded-lg bg-caution-surface border border-line space-y-2">
          <div className="text-xs font-semibold text-caution">
            远端提交结果待核对（禁止自动重发），请人工核查后记录结论：
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              placeholder="输入核对依据，如收件箱 Message-ID 或远端日志..."
              value={reconcileEvidence}
              onChange={(e) => setReconcileEvidence(e.target.value)}
              className="flex-1 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs"
            />
            <Button
              type="button"
              disabled={busy}
              onClick={() => void handleReconcile("CONFIRMED_SUCCEEDED")}
              className="px-2.5 py-1 rounded-lg bg-solid text-on-solid text-xs font-medium"
            >
              确认已送达
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void handleReconcile("CONFIRMED_NOT_SENT")}
              className="px-2.5 py-1 rounded-lg bg-solid-hover text-on-solid text-xs font-medium"
            >
              确认未发出
            </Button>
          </div>
        </div>
      )}

      {feedback && <div className="text-xs text-ink font-medium">{feedback}</div>}
    </Card>
  );
};
