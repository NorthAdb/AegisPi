import type { ConnectorReadOnlyStatus } from "./server.ts";
import path from "node:path";
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { CustomMcpError, isCustomMcpServerId } from "../runtime/custom-mcp-registry.ts";
import {
  approveStoredMcpToolPin,
  inspectStoredMcpToolPin,
  listMcpServerPins,
  listMcpToolPins,
  revokeMcpTool,
} from "../governance/mcp-pin.ts";
import type { WebEnv, WebApp, RouteServices } from "./route-services.ts";

export function registerConnectors(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "defaultPrincipalId" | "canManageSettings">) {
  const { config, nowFn, defaultPrincipalId, canManageSettings } = services;

  app.get("/api/connectors/status", (c) => {
    if (config.getConnectorsStatus) {
      return c.json({ ok: true, status: config.getConnectorsStatus() });
    }
    const bridge =
      typeof config.host.config.githubMcpBridge === "function"
        ? config.host.config.githubMcpBridge()
        : (config.host.config.githubMcpBridge ?? null);
    const imap =
      typeof config.host.config.imapEndpoint === "function"
        ? config.host.config.imapEndpoint()
        : (config.host.config.imapEndpoint ?? null);
    const bridgeStatus = bridge?.getStatus() ?? null;
    const allowlist = config.host.config.githubWriteAllowlist ?? [];
    return c.json({
      ok: true,
      status: {
        gmail: {
          configured: Boolean(imap),
          adapterKind: "host_adapter",
          imapMode: imap?.mode ?? null,
          imapHost: imap ? `${imap.host}:${imap.port}` : null,
          mailbox: imap?.mailbox ?? null,
          smtpConfigured: Boolean(config.host.config.smtpConfig.host),
          smtpTlsMode: config.host.config.smtpConfig.tlsMode ?? "none",
          smtpHost: `${config.host.config.smtpConfig.host}:${config.host.config.smtpConfig.port}`,
          readScope: imap ? `只读 EXAMINE + BODY.PEEK (${imap.mailbox})` : "未配置",
          writePolicy: "Tier 2 逐次审批 · 唯一提交器",
        },
        githubMcp: {
          configured: Boolean(bridge),
          adapterKind: "mcp_stdio",
          serverId: bridgeStatus?.serverId ?? null,
          connected: Boolean(bridgeStatus?.connected),
          admissionPaused: Boolean(bridgeStatus?.admissionPaused),
          readOnlyMode: bridgeStatus?.readOnlyMode ?? true,
          binarySha256Prefix: bridgeStatus?.verifiedBinarySha256?.slice(0, 16) ?? null,
          writeAllowlistCount: allowlist.length,
          writeAllowlistSummary: allowlist.map((a) => ({
            repoId: a.repoId,
            operations: a.operations,
            allowedRefs: a.allowedRefs,
            allowedPaths: a.allowedPaths,
            tier: a.tier,
          })),
        },
        models: config.host.config.modelSlots.map((s) => ({
          slotName: s.slotName,
          provider: s.provider,
          modelId: s.modelId,
          baseUrl: s.baseUrl,
          priceVersion: s.priceSchedule?.priceVersion ?? "none",
          outboundAuthorized: s.outboundAuthorized,
        })),
      } satisfies ConnectorReadOnlyStatus,
    });
  });

  app.post("/api/connectors/test", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as { connector?: "gmail" | "github_mcp" | "all" };
    const target = body.connector ?? "all";
    const result: Record<string, unknown> = { ok: true, testedAt: nowFn() };
    if (target === "gmail" || target === "all") {
      if (config.testGmailConnectivity) {
        try {
          result["gmail"] = await config.testGmailConnectivity(session.principalId);
        } catch {
          result["gmail"] = {
            imap: { ok: false, message: "imap_connectivity_failed" },
            smtp: { ok: false, message: "smtp_connectivity_failed" },
          };
        }
      } else {
        result["gmail"] = {
          imap: { ok: false, message: "IMAP connector not configured" },
          smtp: { ok: false, message: "SMTP probe not configured" },
        };
      }
    }
    if (target === "github_mcp" || target === "all") {
      try {
        if (config.testGithubMcpConnectivity) {
          result["githubMcp"] = await config.testGithubMcpConnectivity();
        } else {
          const bridge =
            typeof config.host.config.githubMcpBridge === "function"
              ? config.host.config.githubMcpBridge()
              : (config.host.config.githubMcpBridge ?? null);
          result["githubMcp"] = bridge
            ? await bridge.testConnectivity()
            : { ok: false, code: "not_configured", message: "GitHub MCP bridge not configured", approvedTools: [], quarantinedTools: [] };
        }
      } catch {
        result["githubMcp"] = {
          ok: false,
          code: "mcp_connectivity_failed",
          message: "mcp_connectivity_failed",
          approvedTools: [],
          quarantinedTools: [],
        };
      }
    }
    return c.json(result);
  });

  const customMcpRoute: MiddlewareHandler<WebEnv> = async (c, next) => {
    if (!canManageSettings(c.get("authSession").principalId)) return c.json({ ok: false, error: "settings_forbidden" }, 403);
    if (!config.host.customMcp) return c.json({ ok: false, error: "stage3_required" }, 404);
    c.header("cache-control", "no-store");
    await next();
  };
  const customMcpFailure = (error: unknown) => {
    const failure = error instanceof CustomMcpError ? error : new CustomMcpError("mcp_request_failed", 409);
    return { status: failure.status, body: { ok: false as const, error: failure.message } };
  };
  app.use("/api/mcp/servers", customMcpRoute);
  app.use("/api/mcp/servers/*", customMcpRoute);
  app.get("/api/mcp/servers", (c) => c.json({ ok: true, servers: config.host.customMcp!.list() }));
  app.post("/api/mcp/servers", bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
    try {
      const server = await config.host.customMcp!.save(await c.req.json().catch(() => null), c.get("authSession").principalId);
      return c.json({ ok: true, server }, 201);
    } catch (error) {
      const { status, body } = customMcpFailure(error);
      return c.json(body, status);
    }
  });
  app.patch("/api/mcp/servers/:id", bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
    try {
      const server = await config.host.customMcp!.save(await c.req.json().catch(() => null), c.get("authSession").principalId, c.req.param("id"));
      return c.json({ ok: true, server });
    } catch (error) {
      const { status, body } = customMcpFailure(error);
      return c.json(body, status);
    }
  });
  app.delete("/api/mcp/servers/:id", async (c) => {
    try {
      await config.host.customMcp!.delete(c.req.param("id"), c.get("authSession").principalId);
      return c.json({ ok: true });
    } catch (error) {
      const { status, body } = customMcpFailure(error);
      return c.json(body, status);
    }
  });
  app.post("/api/mcp/servers/:id/connect", async (c) => {
    try {
      const status = await config.host.customMcp!.connect(c.req.param("id"));
      return c.json({ ok: status.connected, ...status }, status.connected ? 200 : 409);
    } catch (error) {
      const { status, body } = customMcpFailure(error);
      return c.json(body, status);
    }
  });

  app.get("/api/mcp/pins", (c) => {
    const canManage = canManageSettings(c.get("authSession").principalId);
    const custom = new Map((canManage ? config.host.customMcp?.list() ?? [] : []).map((item) => [item.serverId, item]));
    const builtIn = [config.host.config.githubMcpBridge, config.host.config.githubWriteMcpBridge]
      .map((bridge) => typeof bridge === "function" ? bridge() : bridge);
    const visible = (id: string) => !isCustomMcpServerId(id) || custom.has(id);
    c.header("cache-control", "private, no-store");
    const servers = listMcpServerPins(config.host.govDb).filter((s) => visible(s.server_id)).map((s) => ({
      serverId: s.server_id,
      executablePath: path.basename(s.executable_path),
      executableSha256Prefix: s.executable_sha256.slice(0, 16),
      readOnlyMode: s.read_only_mode === 1,
      approvedBy: s.approved_by,
      approvedAt: s.approved_at,
      ...(custom.has(s.server_id) ? {
        displayName: custom.get(s.server_id)!.displayName, connected: custom.get(s.server_id)!.connected ?? false,
        connectionCode: custom.get(s.server_id)!.code, executableSha256: s.executable_sha256,
      } : { ...(canManage ? { executableSha256: s.executable_sha256 } : {}),
        connected: builtIn.some((bridge) => bridge?.serverId === s.server_id && bridge.isConnected && !bridge.isAdmissionPaused) }),
    }));
    // S2-P0-3b: Expose FULL canonical definition & observed fingerprint so humans review exact schema before approving!
    const tools = listMcpToolPins(config.host.govDb).filter((t) => visible(t.server_id)).map((t) => {
      const view = inspectStoredMcpToolPin(t);
      return {
        serverId: view.serverId,
        toolName: view.toolName,
        schemaSha256: view.observedSchemaSha256,
        pinnedSchemaSha256: view.pinnedSchemaSha256,
        observedSchemaSha256: view.observedSchemaSha256,
        canonicalDefJson: view.canonicalDefJson,
        inputSchema: view.inputSchema,
        drifted: view.drifted,
        presentInLastList: view.presentInLastList,
        description: view.description,
        ...(view.readOnly !== undefined ? { readOnly: view.readOnly } : {}),
        state: view.state,
        reason: view.reason,
        updatedAt: view.updatedAt,
      };
    });
    return c.json({ ok: true, servers, tools });
  });

  app.post("/api/mcp/pins/recheck", async (c) => {
    try {
      const serverId = c.req.query("serverId");
      if (serverId && isCustomMcpServerId(serverId)) {
        if (!canManageSettings(c.get("authSession").principalId)) return c.json({ ok: false, error: "settings_forbidden" }, 403);
        if (!config.host.customMcp) return c.json({ ok: false, error: "stage3_required" }, 404);
        const result = await config.host.customMcp.connect(serverId);
        return c.json({ ok: result.connected, ...result }, result.connected ? 200 : 409);
      }
      const custom = canManageSettings(c.get("authSession").principalId) ? await config.host.customMcp?.reconnectEnabled() : undefined;
      if (config.recheckMcpPins) {
        const res = await config.recheckMcpPins();
        return c.json({ ok: true, ...res, ...(custom?.length ? { custom } : {}) });
      }
      const bridge =
        typeof config.host.config.githubMcpBridge === "function"
          ? config.host.config.githubMcpBridge()
          : (config.host.config.githubMcpBridge ?? null);
      if (!bridge) {
        return custom?.length ? c.json({ ok: custom.every((item) => item.connected), custom }) :
          c.json({ ok: false, error: "mcp_not_configured" }, 404);
      }
      const res = await bridge.recheckToolPins();
      return c.json({ ok: true, ...res, ...(custom?.length ? { custom } : {}) });
    } catch {
      return c.json({ ok: false, error: "mcp_recheck_failed" }, 409);
    }
  });

  // S2-P0-3b: Human Pin approval MUST bind to the reviewed observed fingerprint & canonical definition!
  app.post("/api/mcp/pins/:serverId/:toolName/approve", bodyLimit({ maxSize: 24 * 1024 }), async (c) => {
    const session = c.get("authSession");
    const serverId = c.req.param("serverId");
    if ((serverId.startsWith("operator-github-") || serverId === config.operatorWriteMcpServerId) &&
        session.principalId !== defaultPrincipalId) {
      return c.json({ ok: false, code: "forbidden" }, 403);
    }
    const toolName = c.req.param("toolName");
    const custom = isCustomMcpServerId(serverId);
    if (custom && !canManageSettings(session.principalId)) return c.json({ ok: false, code: "forbidden" }, 403);
    const body = (await c.req.json().catch(() => ({}))) as {
      expectedSchemaSha256?: string;
      expectedCanonicalDefJson?: string;
    };
    if (!body.expectedSchemaSha256 || typeof body.expectedSchemaSha256 !== "string") {
      return c.json(
        {
          ok: false,
          code: "mcp_pin_expected_sha_required",
          error: "Approval requires expectedSchemaSha256 matching the reviewed canonical definition",
        },
        400,
      );
    }
    if (custom && (typeof body.expectedCanonicalDefJson !== "string" ||
        !await config.host.customMcp?.canApprove(serverId, toolName))) {
      return c.json({ ok: false, code: "mcp_tool_review_unavailable" }, 409);
    }
    const res = approveStoredMcpToolPin(config.host.govDb, {
      serverId,
      toolName,
      expectedSchemaSha256: body.expectedSchemaSha256,
      ...(typeof body.expectedCanonicalDefJson === "string"
        ? { expectedCanonicalDefJson: body.expectedCanonicalDefJson }
        : {}),
      approvedBy: session.principalId,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.httpStatus);
    }
    if (custom) config.host.customMcp!.pinChanged(serverId, toolName, true);
    return c.json({
      ok: true,
      pin: {
        serverId: res.pin.server_id,
        toolName: res.pin.tool_name,
        schemaSha256: res.pin.schema_sha256,
        state: res.pin.state,
        updatedAt: res.pin.updated_at,
      },
    });
  });

  app.post("/api/mcp/pins/:serverId/:toolName/revoke", async (c) => {
    const session = c.get("authSession");
    const serverId = c.req.param("serverId");
    if ((serverId.startsWith("operator-github-") || serverId === config.operatorWriteMcpServerId) &&
        session.principalId !== defaultPrincipalId) {
      return c.json({ ok: false, code: "forbidden" }, 403);
    }
    const toolName = c.req.param("toolName");
    const custom = isCustomMcpServerId(serverId);
    if (custom && !canManageSettings(session.principalId)) return c.json({ ok: false, code: "forbidden" }, 403);
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    const revoked = revokeMcpTool(config.host.govDb, {
      serverId,
      toolName,
      reason: custom ? "revoked_by_user_in_console" : body.reason ?? "revoked_by_user_in_console",
      now: nowFn(),
    });
    if (!revoked) {
      return c.json({ ok: false, error: "mcp_tool_not_found" }, 404);
    }
    if (custom) config.host.customMcp?.pinChanged(serverId, toolName, false);
    return c.json({ ok: true, serverId, toolName, state: "REVOKED" });
  });
}
