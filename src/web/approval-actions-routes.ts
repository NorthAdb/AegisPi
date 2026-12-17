import { isCustomMcpToolName } from "../runtime/custom-mcp-registry.ts";
import {
  decideApproval,
  fetchAuthorizedApprovalChallenge,
  isPrincipalAuthorizedForScope,
  saveDraftRevision,
  type ProposalRow,
  type ScopeRow,
} from "../governance/approvals.ts";
import { reconcileUnknownEffect, revokeOrCancelScope } from "../governance/effects.ts";
import { revokeSourceReadGrant } from "../governance/policy.ts";
import {
  evaluateGithubWritePolicy,
  isStrictPlainTextEmailRequired,
  resolveControlledGithubMcpTool,
  validateEmailEnvelopeSingleLine,
  validateEmailRecipientsAllowlist,
  validateStage2PlainTextEmail,
} from "../governance/rules.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerApprovalActions(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "projectionHub" | "countRevokedSourcesForConversation">) {
  const { config, nowFn, projectionHub, countRevokedSourcesForConversation } = services;

  // G3: Dedicated authorized endpoint to fetch single-use approval challenge nonce
  // (Remains available after source revocation so user can REJECT/cancel a restricted pending proposal;
  // APPROVE is hard-blocked 403 source_read_revoked in decideApproval and hidden in both View ① and View ③.)
  app.post("/api/approvals/:id/challenge", async (c) => {
    const session = c.get("authSession");
    const approvalId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { conversationId?: string };
    if (!body.conversationId || typeof body.conversationId !== "string") {
      return c.json({ error: "missing_conversation_id" }, 400);
    }
    const res = fetchAuthorizedApprovalChallenge(config.host.govDb, {
      approvalId,
      conversationId: body.conversationId,
      principalId: session.principalId,
      now: nowFn(),
    });
    c.header("cache-control", "no-store");
    return c.json(res, res.httpStatus);
  });

  app.post("/api/proposals/:id/draft", async (c) => {
    if (!config.host.isAcceptingCommands) {
      return c.json({ error: "host_not_ready", health: config.host.health }, 503);
    }
    const session = c.get("authSession");
    const proposalId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      conversationId?: string;
      expectedHeadRev?: number;
      target?: string;
      payload?: Record<string, unknown>;
    };
    if (!body.conversationId || typeof body.expectedHeadRev !== "number" || !body.payload) {
      return c.json({ error: "invalid_draft_request" }, 400);
    }

    const existingProposal = config.host.govDb
      .prepare("SELECT * FROM proposals WHERE proposal_id = ?")
      .get(proposalId) as ProposalRow | undefined;
    let effectiveTarget = body.target;
    let effectivePayload: Record<string, unknown> = body.payload;

    if (existingProposal) {
      // S2-P0-5: Refuse draft edits once any underlying source read grant has been revoked!
      const revokedCount = countRevokedSourcesForConversation({
        runtimeEpoch: existingProposal.runtime_epoch,
        conversationId: existingProposal.conversation_id,
        principalId: session.principalId,
        scopeId: existingProposal.scope_id,
      });
      if (revokedCount > 0) {
        return c.json(
          {
            ok: false,
            code: "source_read_revoked",
            message: "Draft editing is disabled after underlying source read grant revocation",
          },
          403,
        );
      }
      if (isCustomMcpToolName(existingProposal.tool_name)) {
        return c.json({ ok: false, code: "custom_mcp_approval_immutable" }, 409);
      }

      // S2-P0-1: Apply IDENTICAL plain-text, single-line header, and SMTP recipient allowlist validation on draft edit!
      if (existingProposal.tool_name === "send_email") {
        const enforceStrictPlainText = isStrictPlainTextEmailRequired({
          stage: config.host.config.egressPolicy?.stage,
          smtpHost: config.host.config.smtpConfig.host,
          strictPlainTextEmail: config.host.config.strictPlainTextEmail,
        });
        if (enforceStrictPlainText) {
          const { smtpSender, ...mail } = body.payload;
          const previous = config.host.govDb.prepare(
            "SELECT canonical_snapshot FROM draft_revisions WHERE proposal_id = ? AND revision = ?",
          ).get(existingProposal.proposal_id, existingProposal.head_rev) as { canonical_snapshot: string } | undefined;
          const boundSender: unknown = previous ? JSON.parse(previous.canonical_snapshot).payload?.smtpSender : undefined;
          if ((smtpSender !== undefined && smtpSender !== boundSender) ||
              (config.host.config.smtpConfig.credentialRequired && boundSender !== config.host.config.smtpConfig.fromAddress)) {
            return c.json({ ok: false, code: "smtp_sender_binding_required", message: "Recreate the draft with the authorized Gmail sender" }, 409);
          }
          const plainCheck = validateStage2PlainTextEmail(mail);
          if (!plainCheck.ok) {
            return c.json({ ok: false, code: plainCheck.code, message: plainCheck.reason }, 400);
          }
          effectivePayload = {
            to: plainCheck.to,
            subject: plainCheck.subject,
            body: plainCheck.body,
            ...(typeof boundSender === "string" ? { smtpSender: boundSender } : {}),
          };
        }
        const toRaw = effectivePayload["to"];
        const toList = Array.isArray(toRaw)
          ? toRaw.map((x) => String(x).trim()).filter(Boolean)
          : typeof toRaw === "string"
            ? [toRaw.trim()].filter(Boolean)
            : [];
        const singleLineCheck = validateEmailEnvelopeSingleLine({
          from: config.host.config.smtpConfig.fromAddress,
          to: toList,
          subject: String(effectivePayload["subject"] ?? ""),
        });
        if (!singleLineCheck.ok) {
          return c.json({ ok: false, code: singleLineCheck.code, message: singleLineCheck.reason }, 400);
        }
        const recipCheck = validateEmailRecipientsAllowlist({
          to: toList,
          allowedRecipients: config.host.config.allowedEmailRecipients ?? config.host.config.allowedEmailTargets,
          smtpHost: config.host.config.smtpConfig.host,
        });
        if (!recipCheck.ok) {
          return c.json({ ok: false, code: recipCheck.code, message: recipCheck.reason }, 403);
        }
        const derivedTarget = `smtp:${toList.join(",")}`;
        if (body.target !== undefined && body.target !== derivedTarget) {
          return c.json(
            {
              ok: false,
              code: "smtp_target_payload_mismatch",
              message: `Draft target '${body.target}' does not match validated recipients '${derivedTarget}'`,
            },
            400,
          );
        }
        effectiveTarget = derivedTarget;
      }

      // S2-P0-3c: Prevent draft edits on github_write_file from tampering mcpToolName/mcpServerId/mcpSchemaSha256 or bypassing allowlist!
      if (existingProposal.tool_name === "github_write_file") {
        const curDraft = config.host.govDb
          .prepare("SELECT canonical_snapshot FROM draft_revisions WHERE proposal_id = ? AND revision = ?")
          .get(existingProposal.proposal_id, existingProposal.head_rev) as { canonical_snapshot: string } | undefined;
        const curSnap = curDraft
          ? (JSON.parse(curDraft.canonical_snapshot) as { payload?: Record<string, unknown> })
          : null;
        const origPayload = curSnap?.payload ?? {};
        const repoId = String(body.payload["repoId"] ?? "").trim();
        const operation = String(body.payload["operation"] ?? "").trim();
        const ref = String(body.payload["ref"] ?? "").trim();
        const relPath = String(body.payload["path"] ?? "").trim();
        const controlledTool = resolveControlledGithubMcpTool(operation);
        if (!controlledTool) {
          return c.json({ ok: false, code: "github_write_uncontrolled_operation", message: "Unsupported GitHub write operation" }, 400);
        }
        if (
          body.payload["mcpToolName"] !== controlledTool ||
          body.payload["mcpServerId"] !== origPayload["mcpServerId"] ||
          body.payload["mcpSchemaSha256"] !== origPayload["mcpSchemaSha256"]
        ) {
          return c.json(
            { ok: false, code: "github_write_tool_binding_immutable", message: "MCP tool binding cannot be altered in draft revision" },
            400,
          );
        }
        const policyCheck = evaluateGithubWritePolicy({
          repoId,
          operation,
          ref,
          path: relPath,
          allowlist: config.host.config.githubWriteAllowlist ?? [],
        });
        if (!policyCheck.allowed) {
          return c.json({ ok: false, code: policyCheck.code, message: policyCheck.reason }, 403);
        }
        effectiveTarget = `github:${repoId}@${ref}:${relPath}`;
      }
    }

    const res = saveDraftRevision(config.host.govDb, {
      proposalId,
      conversationId: body.conversationId,
      principalId: session.principalId,
      expectedHeadRev: body.expectedHeadRev,
      target: effectiveTarget,
      payload: effectivePayload,
      expiresAt: nowFn() + (config.host.config.approvalTtlMs ?? 30 * 60 * 1000),
      now: nowFn(),
    });
    if (res.ok) {
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: config.host.runtimeEpoch,
        conversationId: body.conversationId,
        reason: "draft_revision_saved",
        detail: { proposalId, revision: res.revision?.revision },
      });
    }
    const { nonce: _omitted, ...safeRes } = res;
    void _omitted;
    return c.json(safeRes, res.httpStatus);
  });

  // Unified decision route: POST /api/approvals/decide
  app.post("/api/approvals/decide", async (c) => {
    if (!config.host.isAcceptingCommands) {
      return c.json({ error: "host_not_ready", health: config.host.health }, 503);
    }
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      approvalId?: string;
      conversationId?: string;
      decision?: "APPROVE" | "REJECT";
      expectedRevision?: number;
      expectedActionHash?: string;
      nonce?: string;
      decisionKey?: string;
    };
    if (
      !body.approvalId ||
      !body.conversationId ||
      (body.decision !== "APPROVE" && body.decision !== "REJECT") ||
      typeof body.expectedRevision !== "number" ||
      !body.expectedActionHash ||
      typeof body.nonce !== "string" ||
      !body.decisionKey
    ) {
      return c.json({ error: "invalid_decision_request" }, 400);
    }

    const res = decideApproval(config.host.govDb, {
      approvalId: body.approvalId,
      conversationId: body.conversationId,
      principalId: session.principalId,
      decision: body.decision,
      expectedRevision: body.expectedRevision,
      expectedActionHash: body.expectedActionHash,
      nonce: body.nonce,
      decisionKey: body.decisionKey,
      now: nowFn(),
      injectCrashBeforeCommit: config.injectBeforeT2Commit,
    });

    if (res.ok || res.httpStatus === 410) {
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: config.host.runtimeEpoch,
        conversationId: body.conversationId,
        reason: "approval_decided",
        detail: {
          approvalId: body.approvalId,
          approvalState: res.approvalState,
          effectId: res.effectId ?? null,
        },
      });
    }
    if (res.ok) {
      void config.host.deliverPendingOutbox({ respectPause: true }).catch(() => {});
    }

    return c.json(res, res.httpStatus);
  });

  // Authorized signal re-delivery route for duplicate wakeup verification (R4 / W1-B)
  app.post("/api/approvals/:id/redeliver", async (c) => {
    if (!config.host.isAcceptingCommands) {
      return c.json({ error: "host_not_ready", health: config.host.health }, 503);
    }
    const session = c.get("authSession");
    const approvalId = c.req.param("id");
    const lineage = config.host.govDb
      .prepare(
        `SELECT p.runtime_epoch, p.scope_id, p.conversation_id
           FROM approvals a
           JOIN proposals p ON p.proposal_id = a.proposal_id
          WHERE a.approval_id = ?`,
      )
      .get(approvalId) as { runtime_epoch: string; scope_id: string; conversation_id: string } | undefined;
    if (!lineage) {
      return c.json({ error: "approval_not_found" }, 404);
    }
    const scope = config.host.govDb
      .prepare("SELECT * FROM scopes WHERE scope_id = ?")
      .get(lineage.scope_id) as ScopeRow | undefined;
    const convScope = config.host.govDb
      .prepare("SELECT principal_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?")
      .get(lineage.runtime_epoch, lineage.conversation_id) as { principal_id: string } | undefined;
    if (
      !scope ||
      !isPrincipalAuthorizedForScope(scope, session.principalId) ||
      (convScope && convScope.principal_id !== session.principalId)
    ) {
      return c.json({ error: "forbidden" }, 403);
    }
    if (lineage.runtime_epoch !== config.host.runtimeEpoch) {
      return c.json({ error: "runtime_epoch_retired" }, 409);
    }
    const result = await config.host.replayApprovalSignal(approvalId);
    await projectionHub.notifyConversationChanged({
      runtimeEpoch: lineage.runtime_epoch,
      conversationId: lineage.conversation_id,
      reason: "signal_redelivered",
    });
    return c.json({ ok: true, ...result });
  });

  app.post("/api/effects/:id/reconcile", async (c) => {
    const session = c.get("authSession");
    const effectId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      conclusion?: "CONFIRMED_SUCCEEDED" | "CONFIRMED_NOT_SENT" | "REMAINS_UNKNOWN";
      evidenceRef?: string;
      receiptRef?: string;
    };
    if (!body.conclusion || !body.evidenceRef) {
      return c.json({ error: "missing_reconcile_fields" }, 400);
    }
    const res = reconcileUnknownEffect(config.host.govDb, {
      effectId,
      actorId: session.principalId,
      conclusion: body.conclusion,
      evidenceRef: body.evidenceRef,
      receiptRef: body.receiptRef,
      now: nowFn(),
    });
    if (res.ok) {
      await projectionHub.notifyAllActive("effect_reconciled");
    }
    return c.json(res, res.httpStatus);
  });

  app.post("/api/scopes/:id/revoke", async (c) => {
    const session = c.get("authSession");
    const scopeId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string; markCancelled?: boolean };
    const res = revokeOrCancelScope(config.host.govDb, {
      scopeId,
      actorId: session.principalId,
      reason: body.reason ?? "user_revoked",
      markCancelled: body.markCancelled,
      now: nowFn(),
    });
    if (res.ok) {
      config.host.sweepAttachments?.();
      await config.host.revokeBackgroundWorkerAccess();
      await projectionHub.notifyAllActive("scope_revoked");
    }
    return c.json(res, res.httpStatus);
  });

  app.post("/api/source-grants/:id/revoke", async (c) => {
    const session = c.get("authSession");
    const grantId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    const grantRow = config.host.govDb
      .prepare("SELECT grant_id, principal_id, scope_id, revoked_at FROM source_read_grants WHERE grant_id = ?")
      .get(grantId) as
      | { grant_id: string; principal_id: string; scope_id: string; revoked_at: number | null }
      | undefined;
    if (!grantRow) {
      return c.json({ ok: false, code: "grant_not_found" }, 404);
    }
    if (grantRow.principal_id !== session.principalId) {
      return c.json({ ok: false, code: "forbidden" }, 403);
    }
    const revoked = revokeSourceReadGrant(config.host.govDb, {
      grantId,
      reason: body.reason ?? "user_revoked_source_grant",
      now: nowFn(),
    });
    await projectionHub.notifyAllActive("source_read_revoked");
    return c.json({ ok: true, revoked, grantId });
  });
}
