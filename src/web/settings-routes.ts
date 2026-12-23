import path from "node:path";
import {
  browseWorkspaceDirectories,
  MAX_WORKSPACE_UPLOAD_BYTES,
  workspaceFileConsole,
  WorkspaceFileConflict,
  WorkspaceReadError,
} from "../runtime/workspace-console.ts";
import { VAULT_TOOL_PREFIX } from "../runtime/vault-workspace.ts";
import { bodyLimit } from "hono/body-limit";
import { readWorkspaceFile } from "../runtime/console-facade.ts";
import { sha256Hex } from "../governance/canonical.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import {
  checkSourceReadAuthorized,
  grantModelDisclosure,
  listDestinationDisclosureGrants,
  workspaceModelSourceId,
  vaultGrantSourceId,
  vaultGrantPrefix,
  vaultGrantId,
  revokeModelDisclosureGrant,
} from "../governance/policy.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerSettings(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "canManageSettings" | "checkOperatorSettings" | "activeRouterDestination">) {
  const { config, nowFn, canManageSettings, checkOperatorSettings, activeRouterDestination } = services;

  app.use("/api/operator-settings", checkOperatorSettings);
  app.use("/api/operator-settings/*", checkOperatorSettings);
  app.use("/api/operator/settings", checkOperatorSettings);
  const checkWorkspaceOperator: typeof checkOperatorSettings = async (c, next) => {
    if (!canManageSettings(c.get("authSession").principalId) || config.host.config.egressPolicy?.stage !== 3) {
      return c.json({ error: "workspace_forbidden" }, 403);
    }
    c.header("cache-control", "private, no-store");
    await next();
  };
  app.use("/api/workspace/files", checkWorkspaceOperator);
  app.use("/api/workspace/files/*", checkWorkspaceOperator);
  const workspaceFiles = (principalId: string) => workspaceFileConsole(config.host, principalId,
    config.operatorSettings!.get().active.workspace, config.configuredWorkspaceReadPaths);
  const workspaceFileError = (error: unknown) => {
    const code = error instanceof WorkspaceReadError ? error.code : "workspace_file_unavailable";
    const status = ["workspace_unbound", "workspace_path_forbidden"].includes(code) ? 403 as const :
      code === "workspace_file_missing" ? 404 as const : code === "workspace_file_too_large" ? 413 as const :
        code === "workspace_file_changed" ? 409 as const : 400 as const;
    return { code, status };
  };
  app.get("/api/workspace/files", (c) => c.json(workspaceFiles(c.get("authSession").principalId).list()));
  app.get("/api/workspace/files/preview", (c) => {
    try { return c.json(workspaceFiles(c.get("authSession").principalId).preview(c.req.query("path") ?? "")); }
    catch (error) {
      const { code, status } = workspaceFileError(error);
      return c.json({ error: code }, status);
    }
  });
  app.get("/api/workspace/files/download", (c) => {
    try {
      const file = workspaceFiles(c.get("authSession").principalId).download(c.req.query("path") ?? "");
      const filename = encodeURIComponent(path.posix.basename(file.relPath)).replace(/['()*]/g, (s) => "%" + s.charCodeAt(0).toString(16));
      return c.body(new Uint8Array(file.bytes), 200, {
        "content-type": "application/octet-stream", "content-disposition": "attachment; filename*=UTF-8''" + filename,
        "x-content-type-options": "nosniff", "cache-control": "private, no-store",
      });
    } catch (error) {
      const { code, status } = workspaceFileError(error);
      return c.json({ error: code }, status);
    }
  });
  app.post("/api/workspace/files/upload", async (c) => {
    if (Number(c.req.header("content-length")) > MAX_WORKSPACE_UPLOAD_BYTES) return c.json({ error: "workspace_upload_size" }, 413);
    if (!c.req.raw.body) return c.json({ error: "workspace_upload_size" }, 400);
    const confirmation = c.req.header("x-workspace-overwrite");
    if (confirmation !== undefined && !/^[a-f0-9]{64}$/.test(confirmation)) return c.json({ error: "workspace_confirmation_invalid" }, 400);
    try {
      const file = await workspaceFiles(c.get("authSession").principalId).upload(c.req.query("path") ?? "",
        c.req.raw.body, nowFn(), confirmation);
      return c.json({ ok: true, ...file }, file.overwritten ? 200 : 201);
    } catch (error) {
      if (error instanceof WorkspaceFileConflict) return c.json({ error: error.message, confirmation: error.confirmation }, 409);
      const { code, status } = workspaceFileError(error);
      return c.json({ error: code }, code === "workspace_upload_size" ? 413 : status);
    }
  });
  app.get("/api/operator-settings/browse-dirs", checkWorkspaceOperator, (c) => {
    try { return c.json(browseWorkspaceDirectories(c.req.query("path"), config.host.config.dataDir)); }
    catch { return c.json({ error: "directory_unavailable" }, 400); }
  });

  const operatorSettingsResponse = () => {
    const { workspaceWarning, vaultWarning, ...settings } = config.operatorSettings!.get();
    return { ok: true, settings, workspaceWarning, vaultWarning,
      sandboxConfigured: Boolean(config.host.config.stageThreeSandbox?.templates.length),
      credentials: config.operatorCredentialStatus, connections: config.operatorConnections?.status(),
      webSearch: config.host.config.webSearch?.status(), customMcpAvailable: Boolean(config.host.customMcp) };
  };
  app.get("/api/operator-settings", (c) => c.json(operatorSettingsResponse()));
  app.get("/api/operator/settings", (c) => c.json(operatorSettingsResponse()));
  app.put("/api/operator-settings/web-search", bodyLimit({ maxSize: 4096 }), async (c) => {
    const search = config.host.config.webSearch;
    if (!search || config.host.config.egressPolicy?.stage !== 3) return c.json({ ok: false, error: "settings_unavailable" }, 404);
    const input: unknown = await c.req.json().catch(() => null);
    const error = search.save(input);
    if (error) return c.json({ ok: false, error }, error === "search_settings_write_failed" ? 500 : 400);
    return c.json(operatorSettingsResponse());
  });
  app.post("/api/operator-settings/web-search/test", async (c) => {
    const search = config.host.config.webSearch;
    if (!search || config.host.config.egressPolicy?.stage !== 3) return c.json({ ok: false, error: "settings_unavailable" }, 404);
    const current = search.status();
    if (!current.provider) return c.json({ ok: false, error: "search_not_configured" }, 400);
    try {
      const result = await search.search("AegisPi", c.req.raw.signal);
      if (!result.configured) return c.json({ ok: false, error: "search_not_configured" }, 400);
      return c.json({
        ok: true,
        provider: current.provider,
        resultCount: result.results.length,
        sampleTitle: result.results[0]?.title ?? null,
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "search_provider_failed";
      return c.json({ ok: false, error: code }, 502);
    }
  });
  for (const route of ["/api/operator-settings", "/api/operator/settings"]) app.patch(route, bodyLimit({ maxSize: 4096 }), async (c) => {
    const input: unknown = await c.req.json().catch(() => null);
    if (config.operatorConnections?.applying) return c.json({ ok: false, error: "settings_busy" }, 503);
    if (input && typeof input === "object" && "trustProfile" in input && input.trustProfile === "strict" &&
        config.host.config.modelSlots.some((slot) => slot.standardCatalog)) {
      return c.json({ ok: false, error: "strict_verified_model_required" }, 409);
    }
    const previousProfile = config.operatorSettings!.get().active.trustProfile;
    try {
      if (!config.operatorSettings!.update(input, config.hotApplyModelSettings, config.hotApplyWorkspace, config.hotApplyBudget)) {
        return c.json({ ok: false, error: "invalid_settings" }, 400);
      }
      if (config.operatorSettings!.get().active.trustProfile !== previousProfile) config.cognitive?.quoteCheck.clear();
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (["invalid_workspace", "invalid_workspace_root", "invalid_vault_root", "vault_managed_workspace_overlap",
        "workspace_write_binding_required", "budget_below_model_reservation"].includes(code)) {
        return c.json({ ok: false, error: code }, 400);
      }
      return c.json({ ok: false, error: "settings_write_failed" }, 500);
    }
    config.host.config.vaultWorkspace?.synchronizeBinding(config.host.govDb);
    config.cognitive?.kick();
    return c.json(operatorSettingsResponse());
  });

  function disclosureSelection(slot: unknown, purpose: unknown) {
    if (slot !== undefined && slot !== "router" && slot !== "worker") return null;
    if (purpose !== undefined && purpose !== "conversation" && purpose !== "cognitive") return null;
    return { slotName: slot ?? "router", purpose: purpose ?? "conversation" } as const;
  }
  const workspaceDisclosure = (principalId: string, relPath: string,
    selection: NonNullable<ReturnType<typeof disclosureSelection>>) => {
    const target = activeRouterDestination(principalId, selection.slotName);
    const vault = config.host.config.vaultWorkspace;
    if (target && vault?.configured() && relPath.startsWith(VAULT_TOOL_PREFIX)) {
      const db = config.host.govDb;
      const item = vault.disclosureFile(db, target, relPath, config.host.config.vault.registeredSlotMarkersForAudit());
      if (!item) return null;
      const { contentDigest, binding, automatic, forbidden } = item;
      const key = { ...target, ...selection, vaultBinding: binding, versionId: item.versionId,
        relPath: relPath.slice(VAULT_TOOL_PREFIX.length), digest: contentDigest };
      const sourceId = vaultGrantSourceId(key);
      const prefix = vaultGrantPrefix(key);
      const grants = listDestinationDisclosureGrants(db, key)
        .filter((grant) => grant.source_type === "vault_read" && grant.source_id.startsWith(prefix));
      return { target, sourceType: "vault_read", sourceId, grants, contentDigest, automatic, forbidden,
        confirmation: sha256Hex(JSON.stringify([sourceId, item.policyRevision, item.trustProfile, automatic, forbidden])),
        granted: automatic || (!forbidden && Boolean(vaultGrantId(db, key))) };
    }
    if (selection.purpose !== "conversation" || selection.slotName !== "router" || relPath.startsWith(VAULT_TOOL_PREFIX)) return null;
    const root = config.host.config.workspaceReadRoot;
    if (config.host.config.egressPolicy?.stage !== 3 || !root || !target ||
        !hasActiveScopeAccess(config.host.govDb, target.scopeId, principalId)) return null;
    const readGrant = checkSourceReadAuthorized(config.host.govDb, { ...target, sourceType: "workspace", resourceId: "workspace",
      operation: "read", path: relPath });
    if (!readGrant.ok) return null;
    const boundRoot = (JSON.parse(readGrant.grant.constraints_json) as { operatorWorkspaceRoot?: string }).operatorWorkspaceRoot;
    if (boundRoot !== undefined && boundRoot !== root) return null;
    let contentDigest: string | null = null;
    try {
      workspaceFiles(principalId).preview(relPath);
      contentDigest = readWorkspaceFile(root, relPath).contentDigest;
    } catch { /* A prior grant remains revocable. */ }
    const sourceKey = "workspace:" + relPath;
    const sourceId = contentDigest ? workspaceModelSourceId(sourceKey, contentDigest, boundRoot) : null;
    const grants = listDestinationDisclosureGrants(config.host.govDb, { ...target, slotName: "router" })
      .filter((grant) => grant.source_type === "workspace_read" && grant.provider === target.provider &&
        grant.model_id === target.modelId && grant.base_url === target.baseUrl && grant.slot_name === "*" &&
        grant.source_id.startsWith(sourceKey + "@") && /^[a-f0-9]{64}$/.test(grant.source_id.slice(sourceKey.length + 1)));
    return { target, sourceType: "workspace_read", sourceId, grants, contentDigest, automatic: false, forbidden: false,
      confirmation: sha256Hex(JSON.stringify({ ...target, root, relPath, contentDigest })),
      granted: grants.some((grant) => grant.source_id === sourceId) };
  };

  const workspaceDisclosurePaths = (principalId: string) => {
    const configured = config.operatorSettings!.get().active.workspace;
    const rules = configured === undefined ? config.configuredWorkspaceReadPaths ?? [] : configured?.readPaths ?? [];
    return [...new Set([
      ...rules.filter((rule) => !rule.endsWith("/")),
      ...workspaceFiles(principalId).list().files.map((file) => file.relPath),
      ...config.host.config.vaultWorkspace?.disclosurePaths(config.host.govDb, {
        principalId, scopeId: config.host.config.defaultScopeId ?? "scope:default",
      }) ?? [],
    ])];
  };

  app.get("/api/operator-settings/workspace-disclosure", (c) => {
    const principalId = c.get("authSession").principalId;
    const root = config.host.config.workspaceReadRoot;
    const selection = disclosureSelection(c.req.query("slotName"), c.req.query("purpose"));
    if (!selection) return c.json({ ok: false, error: "workspace_disclosure_unavailable" }, 400);
    const target = activeRouterDestination(principalId, selection.slotName);
    return c.json({ root, target, ...selection, files: workspaceDisclosurePaths(principalId).flatMap((relPath) => {
      const item = workspaceDisclosure(principalId, relPath, selection);
      return item ? [{ relPath, confirmation: item.confirmation, contentDigest: item.contentDigest,
        granted: item.granted, automatic: item.automatic, forbidden: item.forbidden, managedGrant: item.grants.length > 0 }] : [];
    }) });
  });

  app.put("/api/operator-settings/workspace-disclosure", bodyLimit({ maxSize: 2048 }), async (c) => {
    const input = (await c.req.json().catch(() => null)) as {
      relPath?: unknown; confirmation?: unknown; authorized?: unknown; slotName?: unknown; purpose?: unknown;
    } | null;
    const selection = disclosureSelection(input?.slotName, input?.purpose);
    if (!selection || typeof input?.relPath !== "string" || typeof input.authorized !== "boolean" ||
        !workspaceDisclosurePaths(c.get("authSession").principalId).includes(input.relPath)) {
      return c.json({ ok: false, error: "workspace_disclosure_unavailable" }, 400);
    }
    const item = workspaceDisclosure(c.get("authSession").principalId, input.relPath, selection);
    if (!item || input.confirmation !== item.confirmation || (input.authorized && (!item.sourceId || item.automatic || item.forbidden))) {
      return c.json({ ok: false, error: "workspace_confirmation_required" }, 409);
    }
    const now = nowFn();
    for (const grant of item.grants) {
      if (!input.authorized || grant.source_id !== item.sourceId) {
        revokeModelDisclosureGrant(config.host.govDb, { grantId: grant.grant_id, reason: "operator_workspace_disclosure_changed", now });
      }
    }
    if (input.authorized && !item.granted && item.sourceId) {
      grantModelDisclosure(config.host.govDb, { ...item.target, sourceType: item.sourceType, sourceId: item.sourceId,
        slotName: item.sourceType === "vault_read" ? selection.slotName : "*", now });
    }
    return c.json({ ok: true });
  });

  app.get("/api/operator-settings/model-catalog", (c) => c.json({ providers: config.listOperatorModelCatalog?.() ?? [] }));
  app.put("/api/operator-settings/connections", bodyLimit({ maxSize: 8192 }), async (c) => {
    if (!config.operatorConnections) return c.json({ ok: false, error: "settings_unavailable" }, 404);
    const input: unknown = await c.req.json().catch(() => null);
    const error = await config.operatorConnections.save(input, config.operatorSettings?.get().active.trustProfile);
    if (error) return c.json({ ok: false, error }, error === "settings_busy" ? 409 : 400);
    config.cognitive?.kick();
    return c.json(operatorSettingsResponse());
  });
  app.post("/api/operator-settings/apply", (c) => {
    if (!config.requestOperatorRestart || !config.operatorConnections) return c.json({ ok: false, error: "settings_unavailable" }, 404);
    if (!config.operatorConnections.beginApply()) return c.json({ ok: false, error: "settings_busy" }, 409);
    config.requestOperatorRestart();
    return c.json({ ok: true }, 202);
  });
  app.post("/api/operator-settings/github/test-read", async (c) => {
    const result = await config.testOperatorGithubRead?.(c.get("authSession").principalId);
    return c.json(result ?? { ok: false, code: "github_not_connected" });
  });
  app.post("/api/operator-settings/gmail/test-read", async (c) => {
    try {
      const result = await config.testOperatorGmailRead?.(c.get("authSession").principalId);
      return c.json(result ?? { ok: false, code: "gmail_not_connected" });
    } catch {
      return c.json({ ok: false, code: "gmail_read_failed" });
    }
  });
  app.post("/api/operator-settings/model/test", async (c) => {
    if (!config.host.isAcceptingCommands || !config.operatorConnections?.active.model) {
      return c.json({ ok: false, error: "model_setup_required" }, 409);
    }
    const principalId = c.get("authSession").principalId;
    const conversation = await config.host.createManagedConversation({ principalId, modelProbeOnly: true });
    const conversationId = String(conversation.id);
    const result = await config.host.submitChatCommand({
      principalId, conversationId, runtimeEpoch: config.host.runtimeEpoch,
      chatKey: `operator-test:${conversationId}`,
      content: "这是一条合成连接测试。请用三句简短的话描述春天，不要调用工具。",
    });
    if (!result.ok) return c.json({ ok: false, error: result.code }, result.httpStatus);
    return c.json({ ok: true, conversationId }, 202);
  });

  const disclosureTarget = (principalId: string, kind: string) => {
    const active = config.operatorConnections?.active;
    const entry = kind === "gmail" ? active?.gmail : kind === "github" ? active?.github : undefined;
    if (!entry || !active?.model) return null;
    const { provider, modelId, baseUrl } = active.model;
    return {
      principalId, scopeId: "scope:default", provider, modelId, baseUrl,
      sourceType: "mailbox" in entry ? "imap" as const : "github_mcp" as const,
      sourceId: `operator-connection:${entry.connectionId}`,
    };
  };
  const disclosureGrants = (target: NonNullable<ReturnType<typeof disclosureTarget>>) =>
    config.host.govDb.prepare(`SELECT grant_id FROM model_disclosure_grants
      WHERE principal_id = ? AND scope_id = ? AND source_type = ? AND source_id = ? AND provider = ?
        AND model_id = ? AND base_url = ? AND slot_name = '*' AND revoked_at IS NULL`).get(
      target.principalId, target.scopeId, target.sourceType, target.sourceId,
      target.provider, target.modelId, target.baseUrl,
    ) as { grant_id: string } | undefined;
  app.get("/api/operator-settings/disclosure/:kind", (c) => {
    const target = disclosureTarget(c.get("authSession").principalId, c.req.param("kind"));
    if (!target) return c.json({ available: false, granted: false });
    const grants = disclosureGrants(target);
    return c.json({
      available: true, granted: Boolean(grants),
      provider: target.provider, modelId: target.modelId, baseUrl: target.baseUrl,
      confirmation: sha256Hex(JSON.stringify(target)),
    });
  });
  app.put("/api/operator-settings/disclosure/:kind", bodyLimit({ maxSize: 2048 }), async (c) => {
    const principalId = c.get("authSession").principalId;
    const kind = c.req.param("kind");
    const target = disclosureTarget(principalId, kind);
    if (!target) return c.json({ ok: false, code: "disclosure_unavailable" }, 409);
    const input = await c.req.json<{ authorized?: boolean; confirmation?: string }>().catch(() => null);
    if (!input || typeof input.authorized !== "boolean" || input.confirmation !== sha256Hex(JSON.stringify(target))) {
      return c.json({ ok: false, code: "disclosure_confirmation_required" }, 400);
    }
    const grants = disclosureGrants(target);
    const now = nowFn();
    if (input.authorized) {
      const active = config.operatorConnections!.active;
      const source = kind === "gmail" && active.gmail ? {
        resourceId: `imap:${active.gmail.mailbox}`, operation: "read", operatorConnectionId: active.gmail.connectionId,
      } : active.github ? {
        resourceId: `github:${active.github.repoId}`, operation: "read_file", operatorConnectionId: active.github.connectionId,
        ref: active.github.ref, path: active.github.filePath,
      } : null;
      if (!source || !checkSourceReadAuthorized(config.host.govDb, { ...target, ...source }).ok) {
        return c.json({ ok: false, code: "source_read_denied" }, 403);
      }
      if (!grants) grantModelDisclosure(config.host.govDb, { ...target, slotName: "*", now });
    } else if (grants) {
      revokeModelDisclosureGrant(config.host.govDb, {
        grantId: grants.grant_id, now, reason: "operator_revoked_disclosure",
      });
    }
    return c.json({ ok: true, granted: input.authorized });
  });
}
