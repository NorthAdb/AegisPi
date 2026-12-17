import { readApprovalView } from "./approval-view.ts";
import { isCustomMcpToolName } from "../runtime/custom-mcp-registry.ts";
import { isPrincipalAuthorizedForScope, type ProposalRow, type ScopeRow } from "../governance/approvals.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import { createRememberedRule, listRememberedRules, revokeRememberedRule } from "../governance/rules.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerApprovals(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "countRevokedSourcesForConversation">) {
  const { config, nowFn, countRevokedSourcesForConversation } = services;

  // S2-P0-5: Reuse identical live scope + source_read_grants verification and redaction as View ①!
  app.get("/api/approvals", (c) => {
    const session = c.get("authSession");
    const now = nowFn();
    const activeEpoch = config.host.runtimeEpoch;
    const rows = config.host.govDb
      .prepare(
        `SELECT p.*, cs.principal_id AS owner_principal, cs.scope_id AS conv_scope_id
           FROM proposals p
           JOIN conversation_scopes cs
             ON cs.runtime_epoch = p.runtime_epoch AND cs.conversation_id = p.conversation_id
          WHERE p.runtime_epoch = ? AND cs.principal_id = ?
          ORDER BY p.created_at DESC
          LIMIT 100`,
      )
      .all(activeEpoch, session.principalId) as unknown as Array<
      ProposalRow & { owner_principal: string; conv_scope_id: string }
    >;

    const scopeCache = new Map<string, ScopeRow | null>();
    const revokedCache = new Map<string, number>();

    const items = rows.flatMap((p) => {
      let scope = scopeCache.get(p.conv_scope_id);
      if (scope === undefined) {
        scope =
          (config.host.govDb
            .prepare("SELECT * FROM scopes WHERE scope_id = ?")
            .get(p.conv_scope_id) as ScopeRow | undefined) ?? null;
        scopeCache.set(p.conv_scope_id, scope);
      }
      if (!scope || !isPrincipalAuthorizedForScope(scope, session.principalId)) {
        return [];
      }

      const cacheKey = `${p.runtime_epoch}:${p.conversation_id}:${p.conv_scope_id}`;
      let revokedSourceCount = revokedCache.get(cacheKey);
      if (revokedSourceCount === undefined) {
        revokedSourceCount = countRevokedSourcesForConversation({
          runtimeEpoch: p.runtime_epoch,
          conversationId: p.conversation_id,
          principalId: session.principalId,
          scopeId: p.conv_scope_id,
        });
        revokedCache.set(cacheKey, revokedSourceCount);
      }

      const { view, autoIssuedTier0 } = readApprovalView(config.host.govDb, p, now, revokedSourceCount);
      const tier = autoIssuedTier0 ? 0 : p.tool_name === "send_email" || p.tool_name === "github_write_file" || isCustomMcpToolName(p.tool_name) ? 2 : 1;
      return [{ ...view, tier, autoIssuedTier0, revokedSourceCount, createdAt: p.created_at }];
    });
    return c.json({ ok: true, runtimeEpoch: activeEpoch, serverNow: now, approvals: items });
  });

  app.get("/api/rules", (c) => {
    const session = c.get("authSession");
    const includeRevoked = c.req.query("includeRevoked") === "true";
    const rows = listRememberedRules(config.host.govDb, {
      principalId: session.principalId,
      includeRevoked,
    });
    return c.json({
      ok: true,
      rules: rows.map((r) => ({
        ruleId: r.rule_id,
        scopeId: r.scope_id,
        toolName: r.tool_name,
        tier: r.tier,
        targetPattern: r.target_pattern,
        actionSummary: r.action_summary,
        expiresAt: r.expires_at,
        createdAt: r.created_at,
        revokedAt: r.revoked_at,
        revokeReason: r.revoke_reason,
      })),
    });
  });

  app.post("/api/rules", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      toolName?: string;
      targetPattern?: string;
      actionSummary?: string;
      ttlDays?: number;
      scopeId?: string;
    };
    if (!body.toolName || !body.targetPattern) {
      return c.json({ ok: false, error: "missing_rule_fields" }, 400);
    }
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    if (body.toolName === "memory_save" && (config.host.config.egressPolicy?.stage !== 3 ||
        typeof scopeId !== "string" || !hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId) ||
        typeof body.targetPattern !== "string" || !/^memory:[\p{L}\p{N}_.-]{1,80}:L[12]$/u.test(body.targetPattern))) {
      return c.json({ ok: false, error: "memory_rule_forbidden" }, 403);
    }
    const ttlMs = Math.max(1, Math.min(90, body.ttlDays ?? 30)) * 24 * 60 * 60 * 1000;
    const now = nowFn();
    const res = createRememberedRule(config.host.govDb, {
      principalId: session.principalId,
      scopeId,
      toolName: body.toolName,
      targetPattern: body.targetPattern,
      actionSummary: body.actionSummary,
      expiresAt: now + ttlMs,
      now,
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, 400);
    }
    return c.json({ ok: true, rule: res.rule });
  });

  app.post("/api/rules/:id/revoke", async (c) => {
    const session = c.get("authSession");
    const ruleId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    const res = revokeRememberedRule(config.host.govDb, {
      ruleId,
      principalId: session.principalId,
      reason: body.reason ?? "revoked_by_user",
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.httpStatus);
    }
    return c.json({ ok: true, ruleId, revokedAt: res.rule.revoked_at });
  });
}
