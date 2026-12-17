import type { DatabaseSync } from "node:sqlite";
import type { ApprovalRow, DraftRevisionRow, ProposalRow } from "../governance/approvals.ts";
import type { EffectRow } from "../governance/effects.ts";

export function uiStatusLabelFor(approvalState: string, effectState: string | null): string {
  if (effectState === "UNKNOWN") return "结果待核对";
  if (effectState === "SUCCEEDED") return "远端已确认";
  if (effectState === "SUBMITTING") return "正在提交";
  if (effectState === "QUARANTINED") return "未提交，待核对";
  if (effectState === "FAILED") return "发送失败";
  if (effectState === "READY") return "已批准";
  if (approvalState === "PENDING") return "待审批";
  if (approvalState === "REJECTED") return "已拒绝";
  if (approvalState === "EXPIRED") return "已过期";
  if (approvalState === "SUPERSEDED") return "已替代";
  return approvalState;
}

function projectEffectForAuthorization(effect: EffectRow | undefined, redacted: boolean) {
  if (!effect) return null;
  return {
    effectId: effect.effect_id,
    state: effect.state,
    claimedAt: effect.claimed_at,
    receiptRef: redacted && effect.receipt_ref ? "[redacted_after_source_revocation]" : effect.receipt_ref,
    reason: redacted && effect.reason ? "[redacted_after_source_revocation]" : effect.reason,
    reconciledBy: effect.reconciled_by,
    reconcileEvidence: redacted ? null : effect.reconcile_evidence,
  };
}

// Both callers authorize the conversation before reading its current revision.
// Never include the raw draft, decision key or effect row in the returned view.
export function readApprovalView(db: DatabaseSync, p: ProposalRow, now: number, revokedSourceCount: number) {
  const draft = db
    .prepare("SELECT * FROM draft_revisions WHERE proposal_id = ? AND revision = ?")
    .get(p.proposal_id, p.head_rev) as unknown as DraftRevisionRow;
  const apr = db
    .prepare("SELECT * FROM approvals WHERE proposal_id = ? AND revision = ?")
    .get(p.proposal_id, p.head_rev) as unknown as ApprovalRow;
  const isExpiredNow = apr.state === "EXPIRED" || (apr.state === "PENDING" && now >= apr.expires_at);
  const effectiveApprovalState = isExpiredNow && apr.state === "PENDING" ? "EXPIRED" : apr.state;
  const redacted = revokedSourceCount > 0;
  const hasChallenge =
    !redacted &&
    effectiveApprovalState === "PENDING" &&
    Boolean(
      db
        .prepare("SELECT 1 AS ok FROM approval_challenges WHERE approval_id = ?")
        .get(apr.approval_id),
    );
  const effect = db
    .prepare("SELECT * FROM effects WHERE approval_id = ?")
    .get(apr.approval_id) as EffectRow | undefined;

  const safeDraftSnapshot = redacted
    ? { redacted: true, reason: "redacted_after_source_revocation" }
    : (JSON.parse(draft.canonical_snapshot) as Record<string, unknown>);

  const view = {
    proposalId: p.proposal_id,
    runtimeEpoch: p.runtime_epoch,
    conversationId: p.conversation_id,
    toolName: p.tool_name,
    target: redacted ? "[redacted_after_source_revocation]" : p.target,
    revision: p.head_rev,
    actionHash: draft.action_hash,
    snapshot: safeDraftSnapshot,
    draftRedacted: redacted,
    approvalId: apr.approval_id,
    approvalState: effectiveApprovalState,
    expiresAt: apr.expires_at,
    expired: isExpiredNow,
    hasChallenge,
    effect: projectEffectForAuthorization(effect, redacted),
    uiStatusLabel: uiStatusLabelFor(effectiveApprovalState, effect?.state ?? null),
  };
  const autoIssuedTier0 = typeof apr.decision_key === "string" && apr.decision_key.startsWith("auto:tier0:");
  return { view, autoIssuedTier0 };
}
