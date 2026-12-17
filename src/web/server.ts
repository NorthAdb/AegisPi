import { readApprovalView } from "./approval-view.ts";
import { createWikiReviewRefs } from "./wiki-review.ts";
import { createWikiHttp } from "../runtime/wiki-http.ts";
import { conversationVisibility, registerConversationQueries } from "./conversation-queries.ts";
import { isShadowConversation } from "../governance/conversation-authority.ts";
import {
  hasStageTwoCapabilities,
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
import { listBudgetDenialsForConversation, type BudgetAccountRow, type BudgetReservationRow } from "../governance/budget.ts";
import { chatCommandUiStatusLabel, listChatCommandsForConversation } from "../governance/chat-commands.ts";
import { listBusinessDecisionsForPrincipal } from "../governance/decisions.ts";
import { listConversationRunsForPrincipal } from "../governance/runs.ts";
import type { openOperatorSettings } from "../governance/operator-settings.ts";
import {
  checkRecordedSourceReadStillAuthorized,
  getSourceReadRevocationWatermark,
  listConversationSources,
} from "../governance/policy.ts";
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
import { readStaticDistFile, STAGE2_CONSOLE_CSP } from "./static.ts";
import { renderMinimalView1Html } from "./view1.ts";
import { registerConversationWrites } from "./conversation-writes-routes.ts";
import { registerApprovalActions } from "./approval-actions-routes.ts";
import { registerAttachments } from "./attachments-routes.ts";
import { registerSettings } from "./settings-routes.ts";
import { registerConnectors } from "./connectors-routes.ts";
import { registerSkills } from "./skills-routes.ts";
import { registerWorkflows } from "./workflows-routes.ts";
import { registerCognitive } from "./cognitive-routes.ts";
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
      tier: 0 | 2;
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
  cognitive?: CognitiveConsoleService;
  host: AegisHostRuntime;
  bindHost?: string;
  port?: number;
  /** UI profile: "stage1" serves minimal View 1 HTML; "stage2" serves built Vite+React+Tailwind web/dist. */
  uiMode?: "stage1" | "stage2";
  /** Directory containing built frontend assets (defaults to web/dist in stage2). */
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
  const uiMode = config.uiMode ?? "stage1";
  const workflowEnabled = uiMode === "stage2" && hasStageTwoCapabilities(config.host.config.egressPolicy?.stage);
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
    uiMode === "stage2" && Boolean(config.operatorSettings) && principalId === defaultPrincipalId;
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
      : { messages: [], livePartial: null, activeTools: [], workerTasks: [] };
    const thinking = isActiveEpoch ? await config.host.conversationThinking(convIdStr) : null;
    if (activeEpoch !== config.host.runtimeEpoch || !verifyConversationAccess(targetEpoch, convIdStr, principalId)) return null;
    const now = nowFn();
    const boundTask = config.host.getConversationBudgetTaskId(convIdStr, targetEpoch);
    const relatedConvIds = new Set<string>([convIdStr]);
    if (boundTask) {
      const boundRows = config.host.govDb
        .prepare(
          `SELECT DISTINCT conversation_id FROM budget_task_bindings
            WHERE runtime_epoch = ? AND owner_task_id = ?`,
        )
        .all(targetEpoch, boundTask) as Array<{ conversation_id: string }>;
      for (const br of boundRows) relatedConvIds.add(br.conversation_id);
    }

    const isWorkerConversation = Boolean(
      config.host.govDb
        .prepare(
          `SELECT 1 AS ok FROM budget_task_bindings
            WHERE runtime_epoch = ? AND binding_kind = 'CONVERSATION' AND binding_key = ? AND purpose = 'worker'`,
        )
        .get(targetEpoch, convIdStr),
    );

    // W2-S2: Re-verify live source_read_grants for every recorded source across this conversation AND related
    // parent/worker conversations (plus recursive parents) BEFORE projecting proposals, messages, drafts, or livePartial!
    const rawSources = listConversationSources(config.host.govDb, targetEpoch, convIdStr);
    const authorizedSources: typeof rawSources = [];
    let revokedSourceCount = 0;
    const checkedSourceIds = new Set<string>();
    for (const s of rawSources) {
      checkedSourceIds.add(s.record_id);
      const stillOk = checkRecordedSourceReadStillAuthorized(config.host.govDb, {
        principalId,
        scopeId: convScope.scope_id,
        source: s,
      });
      if (stillOk.ok) {
        authorizedSources.push(s);
      } else {
        revokedSourceCount++;
      }
    }
    for (const relCid of relatedConvIds) {
      if (relCid === convIdStr) continue;
      for (const rs of listConversationSources(config.host.govDb, targetEpoch, relCid)) {
        if (checkedSourceIds.has(rs.record_id)) continue;
        checkedSourceIds.add(rs.record_id);
        const stillOk = checkRecordedSourceReadStillAuthorized(config.host.govDb, {
          principalId,
          scopeId: convScope.scope_id,
          source: rs,
        });
        if (!stillOk.ok) {
          revokedSourceCount++;
        }
      }
    }

    const proposalRows = config.host.govDb
      .prepare(
        `SELECT * FROM proposals
          WHERE runtime_epoch = ? AND conversation_id = ?
          ORDER BY created_at ASC`,
      )
      .all(targetEpoch, convIdStr) as unknown as ProposalRow[];

    const proposals = proposalRows.map((p) => {
      const { view } = readApprovalView(config.host.govDb, p, now, revokedSourceCount);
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
              `SELECT * FROM budget_reservations
                WHERE runtime_epoch = ? AND (conversation_id = ? OR owner_task_id = ?)
                ORDER BY reserved_at ASC`,
            )
            .all(targetEpoch, convIdStr, boundTask)
        : config.host.govDb
            .prepare(
              `SELECT * FROM budget_reservations
                WHERE runtime_epoch = ? AND conversation_id = ?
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
    const safeWorkerTasks =
      revokedSourceCount > 0
        ? live.workerTasks.map((w) => ({ ...w, summary: "[redacted_after_source_revocation]" }))
        : live.workerTasks;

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

    const businessDecisions = workflowEnabled ? listBusinessDecisionsForPrincipal(config.host.govDb, {
      principalId,
      runtimeEpoch: targetEpoch,
      conversationId: convIdStr,
    }) : [];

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
      ...(isActiveEpoch && revokedSourceCount === 0 && "contextTokens" in live ? {
        contextTokens: live.contextTokens, handoffAvailable: config.host.handoffAvailable,
      } : {}),
      thinking,
      activeTools: live.activeTools,
      workerTasks: safeWorkerTasks,
      ...(config.host.config.egressPolicy?.stage === 3 ? { foreground: "foreground" in live ? live.foreground : undefined } : {}),
      ...(backgroundWorkers.length || config.host.config.egressPolicy?.stage === 3 ? { backgroundWorkers } : {}),
      streamMetrics: isActiveEpoch ? config.host.getLastStreamMetrics(convIdStr) : null,
      ...extra,
    };
  }

  const projectionHub = new ConversationProjectionHub<Record<string, unknown>>({
    buildSnapshot: buildAuthoritativeSnapshot,
    getRevocationWatermark: ({ principalId, runtimeEpoch, conversationId }) => {
      const convScopeRow = config.host.govDb
        .prepare("SELECT scope_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?")
        .get(runtimeEpoch, conversationId) as { scope_id: string } | undefined;
      const scopeId = convScopeRow?.scope_id ?? "scope:default";
      return getSourceReadRevocationWatermark(config.host.govDb, principalId, scopeId);
    },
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
    });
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

  app.get("/", (c) => {
    if (uiMode === "stage2") {
      const idx = readStaticDistFile(webDistDir, "index.html");
      if (idx.ok) {
        c.header("content-security-policy", STAGE2_CONSOLE_CSP);
        c.header("cache-control", "no-store");
        c.header("x-content-type-options", "nosniff");
        return c.body(new Uint8Array(idx.body), 200, { "content-type": idx.contentType });
      }
      return c.text("Stage 2 frontend build (web/dist/index.html) not found. Run npm --prefix web run build.", 503);
    }
    c.header(
      "content-security-policy",
      "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'none'; connect-src 'self'",
    );
    return c.html(renderMinimalView1Html());
  });

  for (const route of ["/assets/*", "/icons/*", "/manifest.json", "/sw.js", "/offline.html", "/theme-init.js"]) {
    app.get(route, (c) => {
      if (uiMode !== "stage2") return c.text("Not found", 404);
      const assetRel = c.req.path.slice(1);
      const file = readStaticDistFile(webDistDir, assetRel);
      if (!file.ok) return c.text("Asset not found", 404);
      c.header("x-content-type-options", "nosniff");
      if (assetRel === "sw.js") {
        c.header("content-security-policy", STAGE2_CONSOLE_CSP);
        c.header("cache-control", "no-cache");
      } else {
        c.header("x-aegispi-static", "1");
        c.header("cache-control", assetRel.startsWith("assets/")
          ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate");
        if (assetRel === "offline.html") c.header("content-security-policy", STAGE2_CONSOLE_CSP);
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
      uiMode,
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
      canManageWorkspace: canManageSettings(matchedPrincipal) && config.host.config.egressPolicy?.stage === 3,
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
    if (!workflowEnabled && /^\/api\/(?:decisions|routine-drafts|todos|audit-log|persona|memory\/export)(?:\/|$)/.test(c.req.path)) {
      return c.json({ error: "stage2_required" }, 404);
    }
    await next();
  });

  app.get("/api/auth/me", (c) => {
    const session = c.get("authSession");
    return c.json({
      ok: true,
      principalId: session.principalId,
      expiresAt: session.expiresAt,
      activeRuntimeEpoch: config.host.runtimeEpoch,
      uiMode,
      mobileHttpsEnabled: mobileHttps.enabled,
      canManageSettings: canManageSettings(session.principalId),
      canManageWorkspace: canManageSettings(session.principalId) && config.host.config.egressPolicy?.stage === 3,
    });
  });

  const todoStreams = new Map<() => void, string>();

  app.post("/api/auth/logout", (c) => {
    const session = c.get("authSession");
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

  registerConversationQueries(app, config, visibility, workflowEnabled);
  // Shared live source revocation check for View ③ (/api/approvals) and mutation endpoints (S2-P0-5)
  const countRevokedSourcesForConversation = (params: {
    runtimeEpoch: string;
    conversationId: string;
    principalId: string;
    scopeId: string;
  }): number => {
    const boundTask = config.host.getConversationBudgetTaskId(params.conversationId, params.runtimeEpoch);
    const relIds = new Set<string>([params.conversationId]);
    if (boundTask) {
      const boundRows = config.host.govDb
        .prepare(
          `SELECT DISTINCT conversation_id FROM budget_task_bindings
            WHERE runtime_epoch = ? AND owner_task_id = ?`,
        )
        .all(params.runtimeEpoch, boundTask) as Array<{ conversation_id: string }>;
      for (const br of boundRows) relIds.add(br.conversation_id);
    }
    let revokedCount = 0;
    const checkedIds = new Set<string>();
    for (const cid of relIds) {
      for (const s of listConversationSources(config.host.govDb, params.runtimeEpoch, cid)) {
        if (checkedIds.has(s.record_id)) continue;
        checkedIds.add(s.record_id);
        const stillOk = checkRecordedSourceReadStillAuthorized(config.host.govDb, {
          principalId: params.principalId,
          scopeId: params.scopeId,
          source: s,
        });
        if (!stillOk.ok) revokedCount++;
      }
    }
    return revokedCount;
  };
  const checkOperatorSettings: MiddlewareHandler<{ Variables: { authSession: AuthSession } }> = async (c, next) => {
    if (!canManageSettings(c.get("authSession").principalId)) {
      return c.json({ ok: false, error: "settings_forbidden" }, 403);
    }
    c.header("cache-control", "no-store");
    if (config.operatorConnections?.applying) return c.json({ ok: false, error: "settings_busy" }, 503);
    await next();
  };
  // Snapshots are authoritative on reconnect. Only currently authorized rows enter deltas.
  const stageThreeMemory = config.host.config.egressPolicy?.stage === 3;
  const memoryScope = config.host.config.defaultScopeId ?? "scope:default";
  let closingMemoryStreams = false;
  const activeRouterDestination = routerDestination(config);
  const services: RouteServices = {
    config,
    nowFn,
    projectionHub,
    workflowEnabled,
    conversationManagement,
    verifyActiveEpochConversationAccess,
    countRevokedSourcesForConversation,
    canManageSettings,
    checkOperatorSettings,
    activeRouterDestination,
    defaultPrincipalId,
    cookieName,
    wikiHttp,
    reviewRefs,
    todoStreams,
    memoryScope,
    stageThreeMemory,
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
  registerAppEvents(app, services);
  registerTodos(app, services);
  registerAudit(app, services);
  registerPersona(app, services);
  registerApprovals(app, services);
  registerMemory(app, services);
  registerBudget(app, services);
  registerConversationEvents(app, services);

  const server = await new Promise<ServerType>((resolve, reject) => {
    const srv = serve(
      {
        fetch: config.requestOperatorRestart ? (request) => {
          const response = Promise.resolve(app.fetch(request));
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
  if ("keepAliveTimeout" in server) {
    (server as { keepAliveTimeout: number; headersTimeout: number }).keepAliveTimeout = 65_000;
    (server as { keepAliveTimeout: number; headersTimeout: number }).headersTimeout = 66_000;
  }

  return {
    server,
    port: boundPort,
    baseUrl: `http://${bindHost}:${boundPort}`,
    projectionHub,
    close: async () => {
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
