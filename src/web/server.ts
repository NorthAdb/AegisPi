import { MODEL_PROBE_SCOPE_PREFIX } from "../governance/conversation-authority.ts";
import { registerDesktop } from "./desktop.ts";
import { readFileSync } from "node:fs";
import { buildIdentity } from "../governance/generation.ts";
import { directConsole, isDesktop } from "./local-request.ts";
import { readApprovalView } from "./approval-view.ts";
import { createWikiReviewRefs } from "./wiki-review.ts";
import { createWikiHttp } from "../runtime/wiki-http.ts";
import { conversationVisibility, registerConversationQueries } from "./conversation-queries.ts";
import { isShadowConversation } from "../governance/conversation-authority.ts";
import {
  resolveConsoleCredentials,
  synchronizeConsoleTokenFingerprints,
} from "../governance/credentials.ts";
import path from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { Hono, type MiddlewareHandler } from "hono";
import {
  type CognitiveConsoleService,
  listManagedFileImportsForConversation,
  listRoutineDraftsForConversation,
} from "../runtime/console-facade.ts";
import { isPrincipalAuthorizedForScope, type ProposalRow, type ScopeRow } from "../governance/approvals.ts";
import { correctedBillSql, listBudgetDenialsForConversation, type BudgetAccountRow, type BudgetReservationRow } from "../governance/budget.ts";
import { chatCommandUiStatusLabel, listChatCommandsForConversation } from "../governance/chat-commands.ts";
import { listBusinessDecisionsForPrincipal } from "../governance/decisions.ts";
import { listConversationRunsForPrincipal } from "../governance/runs.ts";
import type { openOperatorSettings } from "../governance/operator-settings.ts";
import { reviewConversationSources, conversationRevocationWatermark } from "./conversation-sources.ts";
import type { AegisHostRuntime } from "../runtime/harness.ts";
import type { listOperatorModelCatalog } from "../runtime/models.ts";
import type { openOperatorConnections } from "../runtime/operator-connections.ts";
import {
  buildClearSessionCookie,
  buildSessionCookie,
  constantTimeTokenMatch,
  createWebSession,
  isAllowedHostForProfile,
  isAllowedOriginForProfile,
  LoginRateLimiter,
  MAX_SESSION_TTL_MS,
  parseCookieHeader,
  revokeWebSession,
  sessionCookieNameFor,
  validateMobileHttpsConfig,
  validateWebSession,
  type AuthSession,
  type MobileHttpsConfig,
} from "./auth.ts";
import { ConversationProjectionHub } from "./projection.ts";
import { readStaticDistFile, CONSOLE_CSP } from "./static.ts";
import { registerConversationWrites } from "./conversation-writes-routes.ts";
import { registerApprovalActions } from "./approval-actions-routes.ts";
import { registerAttachments } from "./attachments-routes.ts";
import { registerSettings } from "./settings-routes.ts";
import { registerConnectors } from "./connectors-routes.ts";
import { registerSkills } from "./skills-routes.ts";
import { registerWorkflows } from "./workflows-routes.ts";
import { registerCognitive } from "./cognitive-routes.ts";
import { startProjectUpdates } from "../runtime/project-console.ts";
import { registerProjects } from "./project-routes.ts";
import { registerAppEvents } from "./app-events-routes.ts";
import { registerTodos } from "./todos-routes.ts";
import { registerAudit } from "./audit-routes.ts";
import { registerPersona } from "./persona-routes.ts";
import { registerApprovals } from "./approvals-routes.ts";
import { registerMemory } from "./memory-routes.ts";
import { registerBudget } from "./budget-routes.ts";
import { registerConversationEvents } from "./conversation-events-routes.ts";
import { routerDestination, type RouteServices } from "./route-services.ts";

export interface ConnectorReadOnlyStatus {
  gmail: {
    configured: boolean;
    adapterKind: "host_adapter";
    imapMode: string | null;
    imapHost: string | null;
    mailbox: string | null;
    smtpConfigured: boolean;
    smtpTlsMode: string | null;
    smtpHost: string | null;
    readScope: string;
    writePolicy: string;
  };
  githubMcp: {
    configured: boolean;
    adapterKind: "mcp_stdio";
    serverId: string | null;
    connected: boolean;
    admissionPaused: boolean;
    readOnlyMode: boolean;
    binarySha256Prefix: string | null;
    writeAllowlistCount: number;
    writeAllowlistSummary: Array<{
      repoId: string;
      operations: string[];
      allowedRefs: string[];
      allowedPaths: string[];
    }>;
  };
  models: Array<{
    slotName: string;
    provider: string;
    modelId: string;
    baseUrl: string;
    priceVersion: string;
    outboundAuthorized: boolean;
  }>;
}

export interface WebServerConfig {
  managedDesktop?: boolean | {open:NonNullable<Parameters<typeof registerDesktop>[5]>};
  cognitive?: CognitiveConsoleService;
  host: AegisHostRuntime;
  bindHost?: string;
  port?: number;
  /** Directory containing built frontend assets (defaults to web/dist). */
  webDistDir?: string;
  /** Optional explicit Mobile HTTPS profile (__Host- Secure cookie + exact trusted HTTPS Origin). */
  mobileHttps?: MobileHttpsConfig;
  /** Single principal console token (bound server-side to defaultPrincipalId). */
  consoleToken?: string;
  /** Host-bound map of principalId -> console secret token (G1: client cannot choose principalId). */
  consoleTokens?: Record<string, string>;
  defaultPrincipalId?: string;
  operatorSettings?: ReturnType<typeof openOperatorSettings>;
  hotApplyModelSettings?: Parameters<ReturnType<typeof openOperatorSettings>["update"]>[1];
  hotApplyBudget?: Parameters<ReturnType<typeof openOperatorSettings>["update"]>[3];
  hotApplyWorkspace?: Parameters<ReturnType<typeof openOperatorSettings>["update"]>[2];
  configuredWorkspaceReadPaths?: readonly string[];
  operatorConnections?: ReturnType<typeof openOperatorConnections>;
  listOperatorModelCatalog?: typeof listOperatorModelCatalog;
  requestOperatorRestart?: () => void;
  testOperatorGithubRead?: (principalId: string) => Promise<{ ok: boolean; code: string }>;
  testOperatorGmailRead?: (principalId: string) => Promise<{ ok: boolean; code: string; seenUnchanged?: boolean }>;
  operatorWriteMcpServerId?: string;
  operatorCredentialStatus?: {
    router: boolean;
    worker: boolean;
    gmailImap: boolean;
    gmailSmtp: boolean;
    github: boolean;
  };
  now?: () => number;
  maxSseHistory?: number;
  maxSseClientQueue?: number;
  /** Explicit test-only seam for E02 real process kill before T2 commit. */
  injectBeforeT2Commit?: () => void;
  /** Read-only connector status provider for View ② (NEVER returns secrets). */
  getConnectorsStatus?: () => ConnectorReadOnlyStatus;
  /** Connectivity test hooks for View ② (read-only probes, zero emails sent or repo writes). */
  testGmailConnectivity?: (principalId: string) => Promise<{
    imap: { ok: boolean; tlsVerified?: boolean; message: string };
    smtp: { ok: boolean; tlsVerified?: boolean; message: string };
  }>;
  testGithubMcpConnectivity?: () => Promise<{
    ok: boolean;
    code: string;
    message: string;
    approvedTools: string[];
    quarantinedTools: Array<{ name: string; code: string; reason: string }>;
  }>;
  recheckMcpPins?: () => Promise<{
    approvedTools: string[];
    quarantinedTools: Array<{ name: string; code: string; reason: string }>;
    missingQuarantinedTools: string[];
  }>;
  /** Optional extra snapshot augmentor (wired by Week 2 capabilities: sources, file imports). */
  augmentSnapshot?: (params: {
    principalId: string;
    runtimeEpoch: string;
    conversationId: string;
  }) => Record<string, unknown>;
}

export interface RunningWebServer {
  server: ServerType;
  port: number;
  baseUrl: string;
  projectionHub: ConversationProjectionHub<Record<string, unknown>>;
  close: () => Promise<void>;
}

export async function startWebServer(config: WebServerConfig): Promise<RunningWebServer> {
  const bindHost = config.bindHost ?? "127.0.0.1";
  const webDistDir = path.resolve(config.webDistDir ?? "web/dist");
  const mobileHttps = validateMobileHttpsConfig(config.mobileHttps);
  const cookieName = sessionCookieNameFor(mobileHttps.enabled);

  // Refuse non-loopback bind unless explicit validated mobile HTTPS profile is configured
  if (bindHost !== "127.0.0.1" && bindHost !== "::1" && bindHost !== "localhost") {
    if (!mobileHttps.enabled) {
      throw new Error(`Refusing non-loopback Web bind address without validated mobile HTTPS profile: ${bindHost}`);
    }
  }

  // G1: Build host-bound principal credentials map; refuse startup if no token configured!
  const defaultPrincipalId = config.defaultPrincipalId ?? "owner";
  const canManageSettings = (principalId: string) =>
    Boolean(config.operatorSettings) && principalId === defaultPrincipalId;
  const principalCredentials = [...resolveConsoleCredentials(defaultPrincipalId, config.consoleToken, config.consoleTokens)]
    .map(([principalId, token]) => ({ principalId, token }));
  if (principalCredentials.length === 0) {
    throw new Error("Refusing to start Web server: console token is required (no default fallback allowed)");
  }

  const nowFn = config.now ?? (() => Date.now());
  const visibility = conversationVisibility(config);
  const { conversationManagement, conversationMetadataJoin, visibleConversation } = visibility;
  if (!config.host.config.consoleCredentials) {
    synchronizeConsoleTokenFingerprints(config.host.govDb, new Map(
      principalCredentials.map(({ principalId, token }) => [principalId, token]),
    ), nowFn());
  }
  const rateLimiter = new LoginRateLimiter(20, 60_000);
  let boundPort = config.port ?? 4310;

  function verifyConversationAccess(targetEpoch: string, convIdStr: string, principalId: string): boolean {
    if (isShadowConversation(config.host.govDb, convIdStr)) return false;
    const convScope = config.host.govDb
      .prepare(
        `SELECT c.scope_id, c.principal_id FROM conversation_scopes c ${conversationMetadataJoin}
          WHERE c.runtime_epoch = ? AND c.conversation_id = ? ${visibleConversation}`,
      )
      .get(targetEpoch, convIdStr) as { scope_id: string; principal_id: string } | undefined;
    if (!convScope || convScope.principal_id !== principalId) {
      return false;
    }
    const scope = config.host.govDb
      .prepare("SELECT * FROM scopes WHERE scope_id = ?")
      .get(convScope.scope_id) as ScopeRow | undefined;
    return Boolean(scope && isPrincipalAuthorizedForScope(scope, principalId));
  }

  function verifyActiveEpochConversationAccess(convIdStr: string, principalId: string): boolean {
    return verifyConversationAccess(config.host.runtimeEpoch, convIdStr, principalId);
  }

  /**
   * Builds the authoritative conversation snapshot scoped strictly to (targetEpoch, conversationId).
   * R3/G1: Enforces epoch-scoped conversation ACLs; live Pi transcript is read ONLY for the active epoch.
   * G3: Plaintext approval nonce is NEVER included here (only hasChallenge).
   */
  async function buildAuthoritativeSnapshot(params: {
    principalId: string;
    runtimeEpoch: string;
    conversationId: string;
  }): Promise<Record<string, unknown> | null> {
    const activeEpoch = config.host.runtimeEpoch;
    const targetEpoch = params.runtimeEpoch;
    const convIdStr = params.conversationId;
    const principalId = params.principalId;
    if (isShadowConversation(config.host.govDb, convIdStr)) return null;

    const convScope = config.host.govDb
      .prepare(
        `SELECT c.scope_id, c.principal_id, c.runtime_epoch FROM conversation_scopes c ${conversationMetadataJoin}
          WHERE c.runtime_epoch = ? AND c.conversation_id = ? ${visibleConversation}`,
      )
      .get(targetEpoch, convIdStr) as { scope_id: string; principal_id: string; runtime_epoch: string } | undefined;
    if (!convScope || convScope.principal_id !== principalId) {
      return null;
    }
    const scope = config.host.govDb
      .prepare("SELECT * FROM scopes WHERE scope_id = ?")
      .get(convScope.scope_id) as ScopeRow | undefined;
    if (!scope || !isPrincipalAuthorizedForScope(scope, principalId)) {
      return null;
    }

    const isActiveEpoch = targetEpoch === activeEpoch;
    const live = isActiveEpoch
      ? await config.host.readConversationLiveState(convIdStr)
      : { messages: [], livePartial: null, activeTools: [] };
    const thinking = isActiveEpoch ? await config.host.conversationThinking(convIdStr) : null;
    if (activeEpoch !== config.host.runtimeEpoch || !verifyConversationAccess(targetEpoch, convIdStr, principalId)) return null;
    const now = nowFn();
    const isWorkerConversation = Boolean(
      config.host.govDb
        .prepare(
          `SELECT 1 AS ok FROM budget_task_bindings
            WHERE runtime_epoch = ? AND binding_kind = 'CONVERSATION' AND binding_key = ? AND purpose = 'worker'`,
        )
        .get(targetEpoch, convIdStr),
    );

    const { boundTask, relatedConvIds, authorizedSources, revokedSourceCount } = reviewConversationSources(config.host, {
      runtimeEpoch: targetEpoch, conversationId: convIdStr, principalId, scopeId: convScope.scope_id,
    }, now);

    const proposalRows = config.host.govDb
      .prepare(
        `SELECT * FROM proposals
          WHERE runtime_epoch = ? AND conversation_id = ?
          ORDER BY created_at ASC`,
      )
      .all(targetEpoch, convIdStr) as unknown as ProposalRow[];

    const proposals = proposalRows.map((p) => {
      const view = readApprovalView(config.host.govDb, p, now, revokedSourceCount);
      return { ...view, toolTaskId: p.tool_task_id, callId: p.call_id };
    });

    const chatCommandRows = listChatCommandsForConversation(config.host.govDb, targetEpoch, convIdStr);
    const chatCommands = chatCommandRows.map((c) => ({
      commandId: c.command_id,
      chatKey: c.chat_key,
      piRequestId: c.pi_request_id,
      submissionId: c.submission_id,
      status: c.status,
      reason: c.reason,
      contentPreview:
        revokedSourceCount > 0 && isWorkerConversation
          ? "[restricted_content_redacted_after_source_revocation]"
          : c.content_preview.split("[aegis_attachment_refs:")[0]!.trimEnd(),
      uiStatusLabel: chatCommandUiStatusLabel(c.status),
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    }));

    const reservations = (
      boundTask
        ? config.host.govDb
            .prepare(
              `SELECT b.*, CASE WHEN b.state='CHARGED_BOUND' THEN ${correctedBillSql("b")} ELSE 0 END corrected
                FROM budget_reservations b WHERE runtime_epoch = ? AND (conversation_id = ? OR owner_task_id = ?)
                ORDER BY reserved_at ASC`,
            )
            .all(targetEpoch, convIdStr, boundTask)
        : config.host.govDb
            .prepare(
              `SELECT b.*, CASE WHEN b.state='CHARGED_BOUND' THEN ${correctedBillSql("b")} ELSE 0 END corrected
                FROM budget_reservations b WHERE runtime_epoch = ? AND conversation_id = ?
                ORDER BY reserved_at ASC`,
            )
            .all(targetEpoch, convIdStr)
    ) as unknown as BudgetReservationRow[];

    const visibleAccountIds = new Set<string>();
    if (boundTask) visibleAccountIds.add(`acct:task:${boundTask}`);
    for (const r of reservations) {
      visibleAccountIds.add(r.task_account);
      visibleAccountIds.add(r.day_account);
    }
    const allAccounts = config.host.govDb
      .prepare("SELECT * FROM budget_accounts ORDER BY account_id ASC")
      .all() as unknown as BudgetAccountRow[];
    const accounts = allAccounts.filter((a) => visibleAccountIds.has(a.account_id));

    const budgetDenials = listBudgetDenialsForConversation(config.host.govDb, convIdStr, targetEpoch);

    const sources = authorizedSources.map((s) => ({
      recordId: s.record_id,
      sourceType: s.source_type,
      sourceId: s.source_id,
      versionRef: s.version_ref,
      title: s.title,
      contentDigest: s.content_digest,
      metadata: JSON.parse(s.metadata_json) as Record<string, unknown>,
      parentSourceIds: JSON.parse(s.parent_source_ids_json) as string[],
      createdAt: s.created_at,
    }));

    // W2-S2: Redact assistant/tool outputs AND derived role=user inputs on delegated Worker conversations!
    const safeMessages =
      revokedSourceCount > 0
        ? live.messages.map((m) =>
            m.role === "user" && !isWorkerConversation
              ? { role: m.role, content: m.content, timestamp: m.timestamp,
                ...(m.attachments?.length || m.attachmentRedacted ? { attachmentRedacted: true } : {}) }
              : {
                  role: m.role,
                  ...(m.failed ? { failed: true } : {}),
                  content: "[restricted_content_redacted_after_source_revocation]",
                },
          )
        : live.messages;
    const safeLivePartial = revokedSourceCount > 0 ? null : live.livePartial;
    const fileImports = listManagedFileImportsForConversation(
      config.host.govDb,
      targetEpoch,
      [...relatedConvIds],
    ).map((f) => ({
      importId: f.import_id,
      logicalKey: f.logical_key,
      targetRelPath: f.target_rel_path,
      baseSha256: f.base_sha256,
      artifactSha256: f.artifact_sha256,
      artifactBytes: f.artifact_bytes,
      volumeName: f.volume_name,
      state: f.state,
      conflictRelPath: f.conflict_rel_path,
      installCount: f.install_count,
      reason: f.reason,
      createdAt: f.created_at,
      updatedAt: f.updated_at,
    }));

    const businessDecisions = listBusinessDecisionsForPrincipal(config.host.govDb, {
      principalId,
      runtimeEpoch: targetEpoch,
      conversationId: convIdStr,
    });

    const routineDrafts = listRoutineDraftsForConversation(config.host.govDb, {
      runtimeEpoch: targetEpoch,
      conversationId: convIdStr,
      principalId,
      now,
    });

    const runs = listConversationRunsForPrincipal(config.host.govDb, {
      runtimeEpoch: targetEpoch,
      conversationId: convIdStr,
      principalId,
    });

    const extra = config.augmentSnapshot
      ? config.augmentSnapshot({ principalId, runtimeEpoch: targetEpoch, conversationId: convIdStr })
      : {};

    const activity = revokedSourceCount > 0
      ? {} : (await config.host.readBackgroundWorkerActivity?.(targetEpoch, convIdStr, principalId)) ?? {};
    const backgroundWorkers = config.host.listBackgroundWorkers(targetEpoch, convIdStr)
      .map((worker) => ({ ...worker, activity: activity[worker.taskId] ?? null }));
    return {
      conversationId: convIdStr,
      scopeId: convScope.scope_id,
      runtimeEpoch: targetEpoch,
      activeRuntimeEpoch: activeEpoch,
      isActiveEpoch,
      health: config.host.health,
      proposals,
      businessDecisions,
      routineDrafts,
      runs,
      chatCommands,
      sources,
      revokedSourceCount,
      fileImports,
      budgetAccounts: accounts,
      budgetReservations: reservations,
      budgetDenials,
      messages: safeMessages,
      ...(config.host.attachmentsAvailable && isActiveEpoch ? {
        attachmentsAvailable: true, attachmentDestination: config.host.getAttachmentDestination(convIdStr, targetEpoch),
      } : {}),
      livePartial: safeLivePartial,
      ...(isActiveEpoch && revokedSourceCount === 0 && "contextTokens" in live && live.contextTokens !== undefined ? {
        contextTokens: live.contextTokens, handoffAvailable: config.host.handoffAvailable,
      } : {}),
      thinking,
      activeTools: live.activeTools,
      ...("foreground" in live && live.foreground ? { foreground: live.foreground } : {}),
      backgroundWorkers,
      streamMetrics: isActiveEpoch ? config.host.getLastStreamMetrics(convIdStr) : null,
      ...extra,
    };
  }

  const projectionHub = new ConversationProjectionHub<Record<string, unknown>>({
    buildSnapshot: buildAuthoritativeSnapshot,
    getRevocationWatermark: scope => conversationRevocationWatermark(config.host, scope, nowFn()),
    attachPiObserver: async ({ runtimeEpoch, conversationId, onUpdate, onEnd }) => {
      // Only attach live Pi observer for the active epoch
      if (runtimeEpoch !== config.host.runtimeEpoch) {
        return null;
      }
      return await config.host.attachConversationObserver({
        conversationId,
        onUpdate,
        onEnd,
      });
    },
    maxHistory: config.maxSseHistory ?? 200,
    maxClientQueue: config.maxSseClientQueue ?? 32,
    now: nowFn,
  });

  // Subscribe host runtime changes so background worker completions and governance mutations push into projections
  const offHostChanges = config.host.onConversationChange((ev) => {
    // Active conversation observers already receive host streaming overlays.
    if (ev.kind === "pi_view" && ev.detail?.streaming === true) return;
    void projectionHub.notifyConversationChanged({
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId: ev.conversationId,
      reason: ev.kind,
      detail: ev.detail,
    }).catch(() => console.warn("projection_refresh_failed"));
  });

  const app = new Hono<{ Variables: { authSession: AuthSession } }>();
  let closingWeb = false;
  const activeRequests = new Set<Promise<Response>>();

  // Host & Origin guard middleware
  const wikiHttp = createWikiHttp(config.host.govDb, () => Date.now());
  const reviewRefs = createWikiReviewRefs(() => Date.now());
  app.use("/api/v3/watch/*", async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
    c.res.headers.set("cache-control", "no-store");
  });
  app.use("/api/v3/research/*", async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
    c.res.headers.set("cache-control", "no-store");
  });
  app.use("/api/v3/wiki/*", async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
    c.res.headers.set("cache-control", "no-store");
  });
  app.use("*", async (c, next) => {
    if (closingWeb) return c.json({ error: "host_restarting" }, 503);
    // Desktop requests were checked against the exact TLS origin on the separate listener.
    if (isDesktop(c.req.raw)) {
      if (c.req.path==="/api/auth/login") return c.json({error:"desktop_only"},403);
      await next();
      return;
    }
    const hostHeader = c.req.header("host");
    if (!isAllowedHostForProfile(hostHeader, boundPort, mobileHttps)) {
      return c.json({ error: "invalid_host" }, 403);
    }
    const method = c.req.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      const origin = c.req.header("origin");
      if (!isAllowedOriginForProfile(origin, boundPort, mobileHttps)) {
        return c.json({ error: "invalid_origin" }, 403);
      }
    }
    await next();
  });

  app.on("GET",["/","/desktop"], (c) => {
    if (c.req.path==="/desktop" && !isDesktop(c.req.raw)) return c.notFound();
    const idx = readStaticDistFile(webDistDir, "index.html");
    if (idx.ok) {
      c.header("content-security-policy", CONSOLE_CSP);
      c.header("cache-control", "no-store");
      c.header("x-content-type-options", "nosniff");
      return c.body(new Uint8Array(idx.body), 200, { "content-type": idx.contentType });
    }
    return c.text("Console frontend build (web/dist/index.html) not found. Run npm --prefix web run build.", 503);
  });

  for (const route of ["/assets/*", "/icons/*", "/manifest.json", "/sw.js", "/offline.html", "/theme-init.js"]) {
    app.get(route, (c) => {
      const assetRel = c.req.path.slice(1);
      const file = readStaticDistFile(webDistDir, assetRel);
      if (!file.ok) return c.text("Asset not found", 404);
      c.header("x-content-type-options", "nosniff");
      if (assetRel === "sw.js") {
        c.header("content-security-policy", CONSOLE_CSP);
        c.header("cache-control", "no-cache");
      } else {
        c.header("x-aegispi-static", "1");
        c.header("cache-control", assetRel.startsWith("assets/")
          ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate");
        if (assetRel === "offline.html") c.header("content-security-policy", CONSOLE_CSP);
      }
      return c.body(new Uint8Array(file.body), 200, { "content-type": file.contentType });
    });
  }

  app.use("/api/*", async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
  });

  app.get("/api/health", (c) => {
    return c.json({
      health: config.host.health,
      mobileHttpsEnabled: mobileHttps.enabled,
      acceptingCommands: config.host.isAcceptingCommands,
      runtimeEpoch: config.host.runtimeEpoch,
      recoveredSubmittingToUnknown: config.host.startupReport.recoveredSubmittingToUnknown,
      reconciledQuarantinedEffects: config.host.startupReport.reconciledQuarantinedEffects,
      reconciledChatCommands: config.host.startupReport.reconciledChatCommands,
      reconciledFileImports: config.host.startupReport.reconciledFileImports,
      chargedBoundReservations: config.host.startupReport.chargedBoundReservations,
      selfCheckErrors: config.host.startupReport.selfCheckErrors,
      pairedCheckOk: config.host.startupReport.pairedCheck.ok,
    });
  });

  const desktop=config.managedDesktop && bindHost==="127.0.0.1" && !mobileHttps.enabled &&
    principalCredentials.length===1 && principalCredentials[0]?.principalId===defaultPrincipalId &&
    principalCredentials[0].token===config.consoleToken && /^[0-9a-f]{64}$/.test(config.consoleToken ?? "")
      ? registerDesktop(app,config,defaultPrincipalId,principalCredentials[0].token,()=>boundPort,
        typeof config.managedDesktop==="object" ? config.managedDesktop.open : undefined) : undefined;

  app.post("/api/auth/login", async (c) => {
    const now = nowFn();
    if (!rateLimiter.checkAndRecord("loopback", now)) {
      return c.json({ error: "rate_limited" }, 429);
    }
    const body = (await c.req.json().catch(() => ({}))) as { token?: string };
    if (typeof body.token !== "string" || body.token.length === 0) {
      return c.json({ error: "invalid_credentials" }, 401);
    }
    // G1: Always derive principalId strictly from host-bound credential match
    let matchedPrincipal: string | null = null;
    for (const cred of principalCredentials) {
      if (constantTimeTokenMatch(cred.token, body.token)) {
        matchedPrincipal = cred.principalId;
      }
    }
    if (!matchedPrincipal) {
      return c.json({ error: "invalid_credentials" }, 401);
    }
    const previous = validateWebSession(config.host.govDb, parseCookieHeader(c.req.header("cookie"))[cookieName], now);
    if (previous) config.cognitive?.quoteCheck.clear(previous.tokenDigest);
    const session = createWebSession(config.host.govDb, {
      principalId: matchedPrincipal,
      now,
      ttlMs: MAX_SESSION_TTL_MS,
    });
    c.header(
      "set-cookie",
      buildSessionCookie(session.rawToken, Math.floor(MAX_SESSION_TTL_MS / 1000), {
        mobileHttps: mobileHttps.enabled,
      }),
    );
    return c.json({
      ok: true,
      principalId: matchedPrincipal,
      expiresAt: session.expiresAt,
      canManageSettings: canManageSettings(matchedPrincipal),
      canManageWorkspace: canManageSettings(matchedPrincipal),
    });
  });

  // Auth middleware for all protected /api/* routes
  app.use("/api/*", async (c, next) => {
    if (c.req.path === "/api/health" || c.req.path === "/api/auth/login") {
      await next();
      return;
    }
    const cookies = parseCookieHeader(c.req.header("cookie"));
    const session = validateWebSession(config.host.govDb, cookies[cookieName], nowFn());
    if (!session) {
      return c.json({ error: "unauthorized" }, 401);
    }
    c.set("authSession", session);
    await next();
  });

  app.get("/api/auth/me", (c) => {
    const session = c.get("authSession");
    return c.json({
      ok: true,
      principalId: session.principalId,
      expiresAt: session.expiresAt,
      activeRuntimeEpoch: config.host.runtimeEpoch,
      mobileHttpsEnabled: mobileHttps.enabled,
      canManageSettings: canManageSettings(session.principalId),
      canManageWorkspace: canManageSettings(session.principalId),
    });
  });

  const todoStreams = new Map<() => void, string>();

  app.post("/api/auth/desktop/remove", (c) => {
    if (!desktop || !directConsole(config,c.env,c.req.raw) || c.get("authSession").principalId!==defaultPrincipalId) return c.json({ok:false},403);
    desktop.lock(true);
    return c.json({ok:true});
  });
  app.post("/api/auth/logout", (c) => {
    if (isDesktop(c.req.raw)) desktop?.lock();
    const session = c.get("authSession");
    config.cognitive?.quoteCheck.clear(session.tokenDigest);
    wikiHttp.logout(session.tokenDigest);
    reviewRefs.logout(session.tokenDigest);
    revokeWebSession(config.host.govDb, session.tokenDigest, nowFn());
    projectionHub.closeStreamsForSession(session.tokenDigest);
    for (const [abort, digest] of todoStreams) {
      if (digest === session.tokenDigest) abort();
    }
    c.header("set-cookie", buildClearSessionCookie({ mobileHttps: mobileHttps.enabled }));
    return c.json({ ok: true });
  });

  registerConversationQueries(app, config, visibility);

  const checkOperatorSettings: MiddlewareHandler<{ Variables: { authSession: AuthSession } }> = async (c, next) => {
    if (!canManageSettings(c.get("authSession").principalId)) {
      return c.json({ ok: false, error: "settings_forbidden" }, 403);
    }
    c.header("cache-control", "no-store");
    if (config.operatorConnections?.applying) return c.json({ ok: false, error: "settings_busy" }, 503);
    await next();
  };
  const installedBuild=buildIdentity();
  const version=JSON.parse(readFileSync(new URL("../../package.json",import.meta.url),"utf8")).version;
  app.post("/api/operator-settings/readiness",checkOperatorSettings,c=>{
    if (!directConsole(config,c.env,c.req.raw)) return c.json({ok:false},403);
    const host=config.host;
    const grants=host.govDb.prepare(`SELECT DISTINCT operation FROM continuity_grants
      WHERE principal_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) ORDER BY operation`)
      .all(c.get("authSession").principalId,nowFn()).map(row=>row.operation);
    // Do not infer that the currently selected credentials still work from a
    // historical request, even if the provider and model still match.
    const probe=host.govDb.prepare(`SELECT c.created_at AS at,r.status,
      (SELECT count(*) FROM budget_reservations b WHERE b.runtime_epoch=c.runtime_epoch
       AND b.conversation_id=c.conversation_id AND b.principal_id=c.principal_id AND b.state='SETTLED') AS settled
      FROM chat_commands c JOIN conversation_scopes s USING(runtime_epoch,conversation_id,principal_id)
      LEFT JOIN conversation_runs r USING(runtime_epoch,conversation_id,principal_id,scope_id)
      WHERE c.runtime_epoch=? AND c.principal_id=? AND s.scope_id GLOB ? AND c.chat_key='operator-test:'||c.conversation_id
      ORDER BY c.created_at DESC,c.rowid DESC LIMIT 1`).get(host.runtimeEpoch,c.get("authSession").principalId,MODEL_PROBE_SCOPE_PREFIX+"*");
    const snapshot=host.govDb.prepare("SELECT max(occurred_at) AS at FROM audit_events WHERE entity_type='installation' AND entity_id='restore' AND event_type='snapshot_restricted'").get();
    c.header("cache-control","no-store");
    return c.json({ok:true,probe,snapshotAt:snapshot?.at,build:installedBuild,version,instance:host.runtimeEpoch,directory:host.config.dataDir,
      pair:host.startupReport.pairedCheck.ok,active:host.isAcceptingCommands,desktop:desktop?.status(),
      grants,model:Boolean(config.operatorConnections?.active.model)});
  });
  // Snapshots are authoritative on reconnect. Only currently authorized rows enter deltas.
  const memoryScope = config.host.config.defaultScopeId ?? "scope:default";
  let closingMemoryStreams = false;
  const activeRouterDestination = routerDestination(config);
  const services: RouteServices = {
    config,
    nowFn,
    projectionHub,
    conversationManagement,
    verifyActiveEpochConversationAccess,
    countRevokedSourcesForConversation: scope => reviewConversationSources(config.host, scope).revokedSourceCount,
    canManageSettings,
    checkOperatorSettings,
    activeRouterDestination,
    defaultPrincipalId,
    cookieName,
    wikiHttp,
    reviewRefs,
    todoStreams,
    memoryScope,
    isMemoryClosing: () => closingMemoryStreams,
    verifyConversationAccess,
    isWebClosing: () => closingWeb,
  };

  registerConversationWrites(app, services);
  registerApprovalActions(app, services);
  registerAttachments(app, services);
  registerSettings(app, services);
  registerConnectors(app, services);
  registerSkills(app, services);
  registerWorkflows(app, services);
  registerCognitive(app, services);
  registerProjects(app, services, principalCredentials.map(credential => credential.token));
  registerAppEvents(app, services);
  registerTodos(app, services);
  registerAudit(app, services);
  registerPersona(app, services);
  registerApprovals(app, services);
  registerMemory(app, services);
  registerBudget(app, services);
  registerConversationEvents(app, services);

  const listen = () => new Promise<ServerType>((resolve, reject) => {
    const srv = serve(
      {
        fetch: config.requestOperatorRestart ? (request, env) => {
          const response = Promise.resolve(app.fetch(request, env));
          activeRequests.add(response);
          return response.finally(() => { activeRequests.delete(response); });
        } : app.fetch,
        hostname: bindHost,
        port: config.port ?? 4310,
      },
      (info) => {
        boundPort = info.port;
        srv.off("error", onErr);
        resolve(srv);
      },
    );
    const onErr = (err: Error): void => {
      reject(err);
    };
    srv.once("error", onErr);
  });
  const server = await listen().catch(async (error: NodeJS.ErrnoException) => {
    if (!config.requestOperatorRestart || error.code !== "EADDRINUSE") throw error;
    await new Promise(resolve => setTimeout(resolve, 250));
    return listen();
  });
  if ("keepAliveTimeout" in server) {
    (server as { keepAliveTimeout: number; headersTimeout: number }).keepAliveTimeout = 65_000;
    (server as { keepAliveTimeout: number; headersTimeout: number }).headersTimeout = 66_000;
  }

  const stopProjects = startProjectUpdates(config.host);
  return {
    server,
    port: boundPort,
    baseUrl: `http://${bindHost}:${boundPort}`,
    projectionHub,
    close: async () => {
      desktop?.close();
      config.cognitive?.quoteCheck.stop();
      stopProjects?.();
      closingMemoryStreams = true;
      reviewRefs.clear();
      for (const abort of todoStreams.keys()) abort();
      closingWeb = Boolean(config.requestOperatorRestart);
      offHostChanges();
      projectionHub.closeAll();
      const disconnected = new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      if (closingWeb) {
        await Promise.allSettled([...activeRequests]);
        if ("closeAllConnections" in server) server.closeAllConnections();
      }
      await disconnected;
    },
  };
}
