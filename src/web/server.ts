import { setWorkspacePaused, workspacePaused } from "../governance/conversation-workspace.ts";
import { wikiRequest } from "./wiki-request.ts";
import { createWikiReviewRefs, wikiDecision } from "./wiki-review.ts";
import { createWikiHttp } from "../runtime/wiki-http.ts";
import { excludeBackgroundConversations } from "../governance/conversation-metadata.ts";
import { isShadowConversation } from "../governance/conversation-authority.ts";
import { hasStageTwoCapabilities, resolveConsoleCredentials, synchronizeConsoleTokenFingerprints } from "../governance/credentials.ts";
import path from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import {
  browseWorkspaceDirectories, MAX_WORKSPACE_UPLOAD_BYTES, workspaceFileConsole, WorkspaceFileConflict, WorkspaceReadError,
} from "../runtime/workspace-console.ts";
import { VAULT_TOOL_PREFIX } from "../runtime/vault-workspace.ts";
import { bodyLimit } from "hono/body-limit";
import { CustomMcpError, isCustomMcpServerId, isCustomMcpToolName } from "../runtime/custom-mcp-registry.ts";
import { streamSSE } from "hono/streaming";
import {
  computeActiveSkillSetHash,
  cognitiveConsole,
  cognitiveSources,
  cognitiveStatuses,
  cognitiveVerdicts,
  type CognitiveEvent,
  type CognitiveConsoleService,
  confirmRoutineDraft,
  createOrUpdateRoutineDraft,
  createRoutineWithGovernance,
  deleteMemoryNoteWithTombstone,
  exportAuthorizedMemoryMarkdown,
  formatUtcInTimezone,
  freezeDomainL0Snapshot,
  isNoteAccessible,
  listManagedFileImportsForConversation,
  listRoutineDraftsForConversation,
  listRoutines,
  listSkillsIndex,
  parseNaturalLanguageRoutine,
  parseRoutinePrecheck,
  pauseRoutine,
  readSkillDisclosure,
  readWorkspaceFile,
  recallMemory,
  resumeRoutine,
  revokeSkill,
  setSkillActiveVersion,
  skillCandidateConsole,
  SkillCandidateError,
  MemoryWriteError,
  memoryConsole,
  type MemoryNoteRow,
  type RoutineScheduleSpec,
  type RoutineSkipCondition,
} from "../runtime/console-facade.ts";
import {
  decideApproval,
  fetchAuthorizedApprovalChallenge,
  isPrincipalAuthorizedForScope,
  saveDraftRevision,
  type ApprovalRow,
  type DraftRevisionRow,
  type ProposalRow,
  type ScopeRow,
} from "../governance/approvals.ts";
import { sha256Hex } from "../governance/canonical.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import { scanBufferInMemory } from "../governance/leak-scanner.ts";
import {
  availableMu,
  BUDGET_POOLS,
  dayAccountIdFor,
  DEFAULT_TIME_ZONE,
  formatChargeDay,
  listBudgetDenialsForConversation,
  summarizePromptCache,
  type BudgetAccountRow,
  type BudgetReservationRow,
} from "../governance/budget.ts";
import {
  chatCommandUiStatusLabel,
  listChatCommandsForConversation,
} from "../governance/chat-commands.ts";
import {
  answerBusinessDecision,
  listBusinessDecisionsForPrincipal,
} from "../governance/decisions.ts";
import {
  reconcileUnknownEffect,
  revokeOrCancelScope,
  type EffectRow,
} from "../governance/effects.ts";
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_SOUL_TEMPLATE,
  getAgentPersona,
  isPersonaAuthorizedForDestination,
  personaSourceId,
  saveAgentPersona,
} from "../governance/persona.ts";
import {
  listAuthorizedAuditLog,
  summarizeLowCacheCost,
  listConversationRunsForPrincipal,
  type AuditLogCategory,
} from "../governance/runs.ts";
import {
  createPersonalTodo,
  getAuthorizedPersonalTodo,
  listActiveTodoReminders,
  listPersonalTodos,
  setPersonalTodoStatus,
  updatePersonalTodo,
  type TodoStatus,
} from "../governance/todos.ts";
import {
  approveStoredMcpToolPin,
  inspectStoredMcpToolPin,
  listMcpServerPins,
  listMcpToolPins,
  revokeMcpTool,
} from "../governance/mcp-pin.ts";
import type { openOperatorSettings } from "../governance/operator-settings.ts";
import {
  checkRecordedSourceReadStillAuthorized,
  getSourceReadRevocationWatermark,
  checkSourceReadAuthorized,
  grantModelDisclosure,
  listConversationSources,
  listDestinationDisclosureGrants,
  matchesMemoryDisclosureGrant,
  memoryModelSourceId,
  workspaceModelSourceId,
  vaultGrantSourceId, vaultGrantPrefix, vaultGrantId,
  revokeModelDisclosureGrant,
  revokeSourceReadGrant,
} from "../governance/policy.ts";
import {
  createRememberedRule,
  evaluateGithubWritePolicy,
  isStrictPlainTextEmailRequired,
  listRememberedRules,
  resolveControlledGithubMcpTool,
  revokeRememberedRule,
  validateEmailEnvelopeSingleLine,
  validateEmailRecipientsAllowlist,
  validateStage2PlainTextEmail,
} from "../governance/rules.ts";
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

/**
 * S2-P0-5: Shared effect projection used by BOTH View ① (/snapshot) and View ③ (/api/approvals)
 * so revoked conversations redact receiptRef, reason, and reconcileEvidence identically across all views!
 */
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
  const hasConversationMetadata = Boolean(config.host.govDb.prepare(
    "SELECT 1 FROM sqlite_schema WHERE name = 'conversation_metadata' AND type = 'table'",
  ).get());
  const conversationManagement = hasConversationMetadata && config.host.config.egressPolicy?.stage === 3;
  const conversationMetadataJoin = hasConversationMetadata ? "LEFT JOIN conversation_metadata m USING (runtime_epoch, conversation_id)" : "";
  // A research conversation is an execution identity, never a chat thread
  // or a second route to task metadata, live deltas or activity snapshots.
  const visibleConversation = (hasConversationMetadata ? "AND m.deleted_at IS NULL" : "") +
    (config.cognitive ? " AND NOT EXISTS (SELECT 1 FROM budget_task_bindings b WHERE b.runtime_epoch=c.runtime_epoch " +
      "AND b.binding_kind='CONVERSATION' AND b.binding_key=c.conversation_id AND (b.owner_task_id LIKE 'research:%' " +
      "OR EXISTS (SELECT 1 FROM watch_checks wc WHERE wc.owner_task_id=b.owner_task_id)))" : "");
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
      const draft = config.host.govDb
        .prepare("SELECT * FROM draft_revisions WHERE proposal_id = ? AND revision = ?")
        .get(p.proposal_id, p.head_rev) as unknown as DraftRevisionRow;
      const apr = config.host.govDb
        .prepare("SELECT * FROM approvals WHERE proposal_id = ? AND revision = ?")
        .get(p.proposal_id, p.head_rev) as unknown as ApprovalRow;
      const isExpiredNow = apr.state === "EXPIRED" || (apr.state === "PENDING" && now >= apr.expires_at);
      const effectiveApprovalState = isExpiredNow && apr.state === "PENDING" ? "EXPIRED" : apr.state;
      const redacted = revokedSourceCount > 0;
      const hasChallenge =
        !redacted &&
        effectiveApprovalState === "PENDING" &&
        Boolean(
          config.host.govDb
            .prepare("SELECT 1 AS ok FROM approval_challenges WHERE approval_id = ?")
            .get(apr.approval_id),
        );
      const effect = config.host.govDb
        .prepare("SELECT * FROM effects WHERE approval_id = ?")
        .get(apr.approval_id) as EffectRow | undefined;

      const safeDraftSnapshot = redacted
        ? { redacted: true, reason: "redacted_after_source_revocation" }
        : (JSON.parse(draft.canonical_snapshot) as Record<string, unknown>);

      return {
        proposalId: p.proposal_id,
        runtimeEpoch: p.runtime_epoch,
        conversationId: p.conversation_id,
        toolTaskId: p.tool_task_id,
        callId: p.call_id,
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

  app.get("/api/conversations", (c) => {
    const session = c.get("authSession");
    const activeEpoch = config.host.runtimeEpoch;
    const rows = config.host.govDb
      .prepare(
        `SELECT c.conversation_id, c.scope_id, c.principal_id, c.runtime_epoch, c.created_at,
            ${hasConversationMetadata ? "m.archived_at" : "NULL AS archived_at"}
           FROM conversation_scopes c ${conversationMetadataJoin}
          WHERE c.principal_id = ? ${visibleConversation}
            ${c.req.query("includeBackground") === "1" ? "" : excludeBackgroundConversations}
          ORDER BY c.created_at ASC`,
      )
      .all(session.principalId) as Array<{
      conversation_id: string;
      scope_id: string;
      principal_id: string;
      runtime_epoch: string;
      created_at: number;
      archived_at: number | null;
    }>;
    let cognitiveAccess: "standard" | "read" | "none" = "none";
    const scope = config.host.config.defaultScopeId ?? "scope:default";
    if (config.cognitive && workflowEnabled && hasActiveScopeAccess(config.host.govDb, scope, session.principalId)) {
      try { cognitiveAccess = cognitiveConsole(config.cognitive, session.principalId, scope).canCapture ? "standard" : "read"; }
      catch { /* No active Vault for this principal. */ }
    }
    return c.json({
      cognitiveAccess,
      principalId: session.principalId,
      activeRuntimeEpoch: activeEpoch,
      conversationManagement,
      conversations: rows.filter((r) => !isShadowConversation(config.host.govDb, r.conversation_id)).map((r) => ({
        conversationId: r.conversation_id,
        scopeId: r.scope_id,
        principalId: r.principal_id,
        runtimeEpoch: r.runtime_epoch,
        isActiveEpoch: r.runtime_epoch === activeEpoch,
        createdAt: r.created_at,
        ...(conversationManagement ? {
          title: config.host.getConversationTitle({
            runtimeEpoch: r.runtime_epoch, conversationId: r.conversation_id, principalId: session.principalId,
          }, r.scope_id),
          archived: r.archived_at !== null,
        } : {}),
      })),
    });
  });

  app.get("/api/conversations/search", async (c) => {
    if (!conversationManagement) return c.json({ ok: false, code: "conversation_management_unavailable" }, 404);
    const query = c.req.query("q")?.trim() ?? "";
    if (!query || Array.from(query).length > 128 || /[\u0000-\u001f\u007f]/u.test(query)) {
      return c.json({ ok: false, code: "invalid_query" }, 400);
    }
    const results = await config.host.searchConversations(c.get("authSession").principalId, query, c.req.query("includeBackground") === "1");
    return c.json({ ok: true, results });
  });

  app.patch("/api/conversations/:id", bodyLimit({ maxSize: 2048 }), async (c) => {
    if (!conversationManagement) return c.json({ ok: false, code: "conversation_management_unavailable" }, 404);
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, code: "host_not_ready" }, 503);
    const body: unknown = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ ok: false, code: "invalid_metadata" }, 400);
    const { title, archived, runtimeEpoch = config.host.runtimeEpoch, ...unknown } = body as Record<string, unknown>;
    if (Object.keys(unknown).length || (title === undefined && archived === undefined) ||
        typeof runtimeEpoch !== "string" || (title !== undefined && (typeof title !== "string" || !title.trim() ||
          Array.from(title.trim()).length > 80 || /[\u0000-\u001f\u007f]/u.test(title))) ||
        (archived !== undefined && typeof archived !== "boolean")) return c.json({ ok: false, code: "invalid_metadata" }, 400);
    const metadata = config.host.updateConversationDetails({
      runtimeEpoch, principalId: c.get("authSession").principalId, conversationId: c.req.param("id"),
    }, { title: typeof title === "string" ? title.trim().normalize("NFKC") : undefined, archived: archived as boolean | undefined });
    if (!metadata) return c.json({ ok: false, code: "forbidden" }, 403);
    return c.json({ ok: true, title: metadata.title, titleSource: metadata.title_source, archived: metadata.archived_at !== null });
  });

  app.delete("/api/conversations/:id", async (c) => {
    if (!conversationManagement) return c.json({ ok: false, code: "conversation_management_unavailable" }, 404);
    const target = {
      runtimeEpoch: c.req.query("epoch") ?? config.host.runtimeEpoch, conversationId: c.req.param("id"),
      principalId: c.get("authSession").principalId,
    };
    const result = await config.host.deleteConversation(target);
    if (result.status === 200) projectionHub.invalidateConversation(target, "conversation_deleted");
    return c.json({ ok: result.status === 200, code: result.code }, result.status);
  });

  app.get("/api/conversations/:id/export", async (c) => {
    if (!conversationManagement) return c.json({ ok: false, code: "conversation_management_unavailable" }, 404);
    const conversationId = c.req.param("id");
    const markdown = await config.host.exportConversation({
      runtimeEpoch: c.req.query("epoch") ?? config.host.runtimeEpoch, conversationId,
      principalId: c.get("authSession").principalId,
    });
    if (markdown === null) return c.json({ ok: false, code: "forbidden_or_not_found" }, 403);
    return c.body(markdown, 200, {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="aegispi-conversation-${conversationId}.md"`,
      "x-content-type-options": "nosniff",
    });
  });

  app.post("/api/conversations", async (c) => {
    if (!config.host.isAcceptingCommands) {
      return c.json({ error: "host_not_ready", health: config.host.health }, 503);
    }
    if (config.host.config.modelSlots.length === 0) return c.json({ error: "model_setup_required" }, 409);
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      slotName?: "router" | "worker";
      scopeId?: string;
      title?: unknown;
    };
    const title = body.title;
    if (title !== undefined && (typeof title !== "string" || !title.trim() || Array.from(title).length > 80 ||
        /[\u0000-\u001f\u007f]/u.test(title))) return c.json({ error: "invalid_metadata" }, 400);
    if (body.scopeId) {
      const scopeRow = config.host.govDb
        .prepare("SELECT * FROM scopes WHERE scope_id = ?")
        .get(body.scopeId) as ScopeRow | undefined;
      if (!scopeRow || !isPrincipalAuthorizedForScope(scopeRow, session.principalId)) {
        return c.json({ error: "forbidden_scope" }, 403);
      }
    }
    const conv = await config.host.createManagedConversation({
      principalId: session.principalId,
      slotName: body.slotName,
      scopeId: body.scopeId,
    });
    if (conversationManagement && typeof title === "string") {
      config.host.updateConversationDetails({ conversationId: String(conv.id), principalId: session.principalId,
        runtimeEpoch: config.host.runtimeEpoch }, { title: title.trim() });
    }
    const budgetTaskId = config.host.getConversationBudgetTaskId(String(conv.id), config.host.runtimeEpoch);
    return c.json({
      ok: true,
      conversationId: String(conv.id),
      runtimeEpoch: config.host.runtimeEpoch,
      budgetTaskId,
    });
  });

  // V04: Idempotent cross-DB chat admission requiring explicit runtimeEpoch and chatKey
  app.post("/api/conversations/:id/chat", async (c) => {
    if (!config.host.isAcceptingCommands) {
      return c.json({ error: "host_not_ready", health: config.host.health }, 503);
    }
    const session = c.get("authSession");
    const convIdStr = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      content?: string;
      chatKey?: string;
      runtimeEpoch?: string;
      whenBusy?: "followUp" | "steer";
      targetDecisionId?: string;
      selectedOption?: string | null;
      expectedVersion?: number;
      attachmentIds?: unknown;
      authorizeAttachments?: unknown;
      attachmentDestination?: unknown;
    };
    // §3.2.2: Targeted chat answer explicitly identifying a pending decision card
    if (typeof body.targetDecisionId === "string" && body.targetDecisionId.trim().length > 0) {
      if (body.attachmentIds !== undefined) return c.json({ error: "invalid_attachment_selection" }, 400);
      if (!workflowEnabled) return c.json({ error: "stage2_required" }, 404);
      if (body.runtimeEpoch !== config.host.runtimeEpoch || !verifyActiveEpochConversationAccess(convIdStr, session.principalId)) {
        return c.json({ error: "forbidden" }, 403);
      }
      const decRes = answerBusinessDecision(config.host.govDb, {
        decisionId: body.targetDecisionId.trim(),
        targetConversation: { runtimeEpoch: body.runtimeEpoch, conversationId: convIdStr },
        expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
        actorPrincipalId: session.principalId,
        selectedOption: body.selectedOption ?? null,
        answerText: typeof body.content === "string" ? body.content : null,
        answerSource: "chat_targeted",
        idempotencyKey: typeof body.chatKey === "string" ? body.chatKey.trim() : undefined,
        now: nowFn(),
      });
      if (!decRes.ok) {
        return c.json({ ok: false, code: decRes.code, error: decRes.message }, decRes.httpStatus);
      }
      void config.host.deliverPendingOutbox({ respectPause: true }).catch(() => {});
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: decRes.decision.runtimeEpoch,
        conversationId: decRes.decision.conversationId,
        reason: "business_decision_answered",
        detail: { decisionId: decRes.decision.decisionId },
      });
      return c.json({
        ok: true,
        code: "decision_answered",
        idempotentReplay: decRes.idempotentReplay,
        decision: decRes.decision,
      });
    }
    if (typeof body.content !== "string" || (!body.content && !Array.isArray(body.attachmentIds))) {
      return c.json({ error: "missing_content" }, 400);
    }
    if (!body.chatKey || typeof body.chatKey !== "string" || body.chatKey.trim().length === 0) {
      return c.json({ error: "missing_chat_key" }, 400);
    }
    if (!body.runtimeEpoch || typeof body.runtimeEpoch !== "string" || body.runtimeEpoch.trim().length === 0) {
      return c.json({ error: "missing_runtime_epoch" }, 400);
    }

    const res = await config.host.submitChatCommand({
      principalId: session.principalId,
      runtimeEpoch: body.runtimeEpoch.trim(),
      conversationId: convIdStr,
      chatKey: body.chatKey.trim(),
      content: body.content,
      attachmentIds: body.attachmentIds,
      authorizeAttachments: body.authorizeAttachments,
      attachmentDestination: body.attachmentDestination,
      whenBusy: config.host.config.egressPolicy?.stage === 3 ? body.whenBusy : undefined,
    });

    if (res.ok) {
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: config.host.runtimeEpoch,
        conversationId: convIdStr,
        reason: "chat_command",
        detail: { commandId: res.commandId, status: res.status },
      });
    }

    return c.json(
      res.ok
        ? {
            ok: true,
            code: res.code,
            idempotentReplay: Boolean(res.idempotentReplay),
            commandId: res.commandId,
            chatKey: res.chatKey,
            piRequestId: res.piRequestId,
            submissionId: res.submissionId,
            status: res.status,
            uiStatusLabel: res.uiStatusLabel,
            conversationId: convIdStr,
            runtimeEpoch: res.runtimeEpoch,
          }
        : {
            ok: false,
            error: res.code,
            code: res.code,
            message: res.message,
            commandId: res.commandId,
            status: res.status,
            uiStatusLabel: res.uiStatusLabel,
            runtimeEpoch: res.runtimeEpoch,
          },
      res.httpStatus,
    );
  });

  for (const action of ["abort", "continue"] as const) {
    app.post(`/api/conversations/:id/${action}`, async (c) => {
      const session = c.get("authSession");
      const body = (await c.req.json().catch(() => ({}))) as { runtimeEpoch?: unknown; requestKey?: unknown };
      if (typeof body.runtimeEpoch !== "string" || (body.requestKey !== undefined && typeof body.requestKey !== "string")) {
        return c.json({ ok: false, code: "invalid_control_request" }, 400);
      }
      const result = await config.host.controlForeground({
        action, principalId: session.principalId, conversationId: c.req.param("id"),
        runtimeEpoch: body.runtimeEpoch, requestKey: body.requestKey,
      });
      if (result.status === 200) {
        await projectionHub.notifyConversationChanged({
          runtimeEpoch: body.runtimeEpoch, conversationId: c.req.param("id"), reason: result.code,
        });
      }
      return c.json({ ok: result.status === 200, code: result.code }, result.status);
    });
  }

  app.post("/api/conversations/:id/workspace-access", bodyLimit({ maxSize: 1024 }), async (c) => {
    const { host } = config;
    const owner = { runtimeEpoch: host.runtimeEpoch, conversationId: c.req.param("id"), principalId: c.get("authSession").principalId };
    const body = await c.req.json<{ runtimeEpoch?: unknown; paused?: unknown }>().catch(() => null);
    if (host.config.egressPolicy?.stage !== 3 || !host.isAcceptingCommands || body?.runtimeEpoch !== owner.runtimeEpoch ||
        !verifyActiveEpochConversationAccess(owner.conversationId, owner.principalId)) return c.json({ ok: false }, 403);
    if (body.paused !== undefined) {
      if (typeof body.paused !== "boolean") return c.json({ ok: false }, 400);
      setWorkspacePaused(host.govDb, owner, body.paused);
    }
    return c.json({ ok: true, paused: workspacePaused(host.govDb, owner) });
  });

  app.patch("/api/conversations/:id/thinking-level", bodyLimit({ maxSize: 1024 }), async (c) => {
    if (config.host.config.egressPolicy?.stage !== 3) return c.json({ ok: false }, 404);
    if (!config.host.isAcceptingCommands) return c.json({ ok: false }, 503);
    const conversationId = c.req.param("id");
    const principalId = c.get("authSession").principalId;
    const body = (await c.req.json().catch(() => null)) as { runtimeEpoch?: unknown; thinkingLevel?: unknown } | null;
    if (body?.runtimeEpoch !== config.host.runtimeEpoch || !verifyActiveEpochConversationAccess(conversationId, principalId)) {
      return c.json({ ok: false, code: "forbidden" }, 403);
    }
    if (typeof body.thinkingLevel !== "string") return c.json({ ok: false, code: "invalid_thinking_level" }, 400);
    const thinking = await config.host.conversationThinking(conversationId, body.thinkingLevel);
    return thinking ? c.json({ ok: true, thinking }) : c.json({ ok: false, code: "invalid_thinking_level" }, 400);
  });

  app.post("/api/conversations/:id/handoff", bodyLimit({ maxSize: 1024 }), async (c) => {
    const body = await c.req.json().catch(() => null) as { runtimeEpoch?: unknown; requestKey?: unknown } | null;
    if (!body || typeof body.runtimeEpoch !== "string" || typeof body.requestKey !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(body.requestKey)) return c.json({ ok: false, code: "invalid_handoff" }, 400);
    const result = await config.host.handoffConversation({
      runtimeEpoch: body.runtimeEpoch, conversationId: c.req.param("id"), principalId: c.get("authSession").principalId,
    }, body.requestKey, c.req.raw.signal);
    return c.json({ ok: result.status < 300, code: result.code, conversationId: result.conversationId }, result.status);
  });

  app.post("/api/conversations/:id/branch-retry", bodyLimit({ maxSize: 131_072 }), async (c) => {
    const body = await c.req.json().catch(() => null) as {
      runtimeEpoch?: unknown; entryId?: unknown; requestKey?: unknown; editedContent?: unknown;
      authorizeAttachments?: unknown; attachmentDestination?: unknown;
    } | null;
    if (!body || typeof body.runtimeEpoch !== "string" || typeof body.entryId !== "number" ||
        !Number.isSafeInteger(body.entryId) || body.entryId < 1 || typeof body.requestKey !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(body.requestKey) || (body.editedContent !== undefined &&
        (typeof body.editedContent !== "string" || !body.editedContent.trim() || Buffer.byteLength(body.editedContent) > 64 * 1024))) {
      return c.json({ ok: false, code: "invalid_branch_request" }, 400);
    }
    const result = await config.host.branchRetry({
      runtimeEpoch: body.runtimeEpoch, entryId: body.entryId, requestKey: body.requestKey,
      editedContent: body.editedContent as string | undefined, conversationId: c.req.param("id"),
      authorizeAttachments: body.authorizeAttachments, attachmentDestination: body.attachmentDestination,
      principalId: c.get("authSession").principalId,
    });
    return c.json({ ok: result.status < 300, code: result.code, conversationId: result.conversationId }, result.status);
  });

  app.post("/api/workers/:taskId/cancel", async (c) => {
    if (config.host.config.egressPolicy?.stage !== 3) return c.json({ ok: false, code: "stage3_required" }, 404);
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, code: "host_not_ready" }, 503);
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as { runtimeEpoch?: unknown };
    if (typeof body.runtimeEpoch !== "string") return c.json({ ok: false, code: "invalid_runtime_epoch" }, 400);
    const ok = await config.host.cancelBackgroundWorker(c.req.param("taskId"), body.runtimeEpoch, session.principalId);
    return c.json({ ok, code: ok ? "cancel_requested" : "forbidden" }, ok ? 200 : 403);
  });

  app.post("/api/workers/:taskId/interrupt", async (c) => {
    if (config.host.config.egressPolicy?.stage !== 3) return c.json({ ok: false, code: "stage3_required" }, 404);
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, code: "host_not_ready" }, 503);
    const body = await c.req.json().catch(() => null) as { runtimeEpoch?: unknown; toolTaskId?: unknown } | null;
    if (!body || typeof body.runtimeEpoch !== "string" || (body.toolTaskId !== undefined &&
        (typeof body.toolTaskId !== "string" || !/^[1-9]\d{0,14}$/.test(body.toolTaskId)))) {
      return c.json({ ok: false, code: "invalid_worker_interrupt" }, 400);
    }
    const status = await config.host.interruptBackgroundWorker(c.req.param("taskId"), body.runtimeEpoch,
      c.get("authSession").principalId, body.toolTaskId as string | undefined);
    return c.json({ ok: status === 200, code: status === 200 ? "worker_tool_interrupted" :
      status === 403 ? "forbidden" : "worker_no_active_tool" }, status);
  });

  app.post("/api/conversations/:id/compact", async (c) => {
    if (!config.host.isAcceptingCommands) {
      return c.json({ error: "host_not_ready", health: config.host.health }, 503);
    }
    const session = c.get("authSession");
    const convIdStr = c.req.param("id");
    if (!verifyActiveEpochConversationAccess(convIdStr, session.principalId)) {
      return c.json({ error: "forbidden" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { instructions?: string; runtimeEpoch?: string };
    if (body.runtimeEpoch !== undefined) {
      if (typeof body.runtimeEpoch !== "string" ||
          (body.instructions !== undefined && (typeof body.instructions !== "string" || body.instructions.length > 4096))) {
        return c.json({ ok: false, code: "invalid_compaction_request" }, 400);
      }
      const result = await config.host.compactIdleConversation({
        runtimeEpoch: body.runtimeEpoch, principalId: session.principalId, conversationId: convIdStr,
      }, c.req.raw.signal, body.instructions);
      return c.json({ ok: result.status === 200, code: result.code, compactionTaskId: result.compactionTaskId }, result.status);
    }
    const res = await config.host.triggerCompaction({
      conversationId: convIdStr,
      instructions: body.instructions,
    });
    if (!res.ok) {
      return c.json({ error: res.code }, 404);
    }
    await projectionHub.notifyConversationChanged({
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId: convIdStr,
      reason: "compaction_triggered",
    });
    return c.json({ ok: true, compactionTaskId: res.compactionTaskId, conversationId: convIdStr });
  });

  app.get("/api/conversations/:id/snapshot", async (c) => {
    const session = c.get("authSession");
    const convIdStr = c.req.param("id");
    const requestedEpoch = c.req.query("epoch");
    const targetEpoch =
      requestedEpoch && requestedEpoch.trim().length > 0 ? requestedEpoch.trim() : config.host.runtimeEpoch;
    const envelope = await projectionHub.getSnapshotAndCursor({
      principalId: session.principalId,
      runtimeEpoch: targetEpoch,
      conversationId: convIdStr,
    });
    if (!envelope) {
      return c.json({ error: "forbidden_or_not_found" }, 403);
    }
    return c.json({ ...envelope.snapshot, serverNow: nowFn() });
  });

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

  app.post("/api/conversations/:id/attachments", bodyLimit({ maxSize: 4_718_592 }), async (c) => {
    if (!config.host.attachmentsAvailable) return c.json({ error: "attachments_unavailable" }, 404);
    let filename: string;
    try { filename = decodeURIComponent(c.req.header("x-attachment-filename") ?? ""); }
    catch { return c.json({ error: "invalid_attachment_filename" }, 400); }
    const target = { runtimeEpoch: c.req.header("x-runtime-epoch") ?? "",
      conversationId: c.req.param("id"), principalId: c.get("authSession").principalId };
    if (target.runtimeEpoch !== config.host.runtimeEpoch || !verifyActiveEpochConversationAccess(target.conversationId, target.principalId)) {
      return c.json({ error: "attachment_forbidden" }, 403);
    }
    const file = config.host.uploadAttachment(target, filename, c.req.header("content-type") ?? "",
      Buffer.from(await c.req.arrayBuffer()));
    if (!file) return c.json({ error: "attachment_forbidden" }, 403);
    if ("error" in file) return c.json(file, file.error === "attachment_upload_failed" ? 500 : 400);
    return c.json({ ok: true, attachment: file }, 201);
  });

  app.get("/api/attachments/:id", (c) => {
    if (!config.host.attachmentsAvailable) return c.json({ error: "attachments_unavailable" }, 404);
    const file = config.host.accessAttachment(c.req.param("id"), c.get("authSession").principalId);
    if (!file) return c.json({ error: "attachment_forbidden" }, 403);
    const image = file.metadata.kind === "image";
    return c.body(new Uint8Array(file.bytes), 200, {
      "content-type": image ? file.metadata.mimeType : "application/octet-stream",
      "content-disposition": image ? "inline" : `attachment; filename*=UTF-8''${encodeURIComponent(file.metadata.filename).replace(/['()*]/g, (s) => "%" + s.charCodeAt(0).toString(16))}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    });
  });

  app.delete("/api/attachments/:id", (c) => {
    if (!config.host.attachmentsAvailable) return c.json({ error: "attachments_unavailable" }, 404);
    if (!config.host.accessAttachment(c.req.param("id"), c.get("authSession").principalId, true)) {
      return c.json({ error: "attachment_forbidden" }, 403);
    }
    return c.json({ ok: true });
  });

  // =========================================================================
  // Stage 2 View ② / ③ / ④ Authenticated Governance & Capability Endpoints
  // =========================================================================

  const checkOperatorSettings: MiddlewareHandler<{ Variables: { authSession: AuthSession } }> = async (c, next) => {
    if (!canManageSettings(c.get("authSession").principalId)) {
      return c.json({ ok: false, error: "settings_forbidden" }, 403);
    }
    c.header("cache-control", "no-store");
    if (config.operatorConnections?.applying) return c.json({ ok: false, error: "settings_busy" }, 503);
    await next();
  };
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
    try {
      if (!config.operatorSettings!.update(input, config.hotApplyModelSettings, config.hotApplyWorkspace)) {
        return c.json({ ok: false, error: "invalid_settings" }, 400);
      }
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

  const activeRouterDestination = (principalId: string, slotName = "router") => {
    const slot = config.host.config.modelSlots.find((entry) => entry.slotName === slotName &&
      (entry.pool ?? "prod") === "prod" && entry.outboundAuthorized);
    if (!slot) return null;
    const { provider, modelId, baseUrl } = slot;
    return { principalId, scopeId: config.host.config.defaultScopeId ?? "scope:default", provider, modelId, baseUrl: baseUrl.replace(/\/+$/, "") };
  };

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

  const customMcpRoute: typeof checkOperatorSettings = async (c, next) => {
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

  app.get("/api/skill-candidates", (c) => {
    c.header("cache-control", "no-store");
    if (config.host.config.egressPolicy?.stage !== 3) return c.json({ ok: false, error: "stage3_required" }, 404);
    try {
      const session = c.get("authSession");
      const scopeId = c.req.query("scopeId") ?? config.host.config.defaultScopeId ?? "scope:default";
      return c.json({ ok: true, ...skillCandidateConsole(config.host, session.principalId, scopeId).list() });
    } catch (error) {
      if (error instanceof SkillCandidateError) return c.json({ ok: false, error: error.message }, error.status);
      throw error;
    }
  });

  app.post("/api/skill-candidates/:action", bodyLimit({ maxSize: 16_384 }), async (c) => {
    c.header("cache-control", "no-store");
    if (config.host.config.egressPolicy?.stage !== 3) return c.json({ ok: false, error: "stage3_required" }, 404);
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_not_ready" }, 503);
    const session = c.get("authSession");
    const action = c.req.param("action");
    const body: unknown = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ ok: false, error: "invalid_candidate_request" }, 400);
    const value = body as Record<string, unknown>;
    const scopeId = typeof value.scopeId === "string" ? value.scopeId : config.host.config.defaultScopeId ?? "scope:default";
    const candidates = skillCandidateConsole(config.host, session.principalId, scopeId);
    try {
      if (action === "create" && typeof value.skillId === "string" && typeof value.runId === "string") {
        return c.json({ ok: true, candidate: candidates.create(value.skillId, value.runId) });
      }
      const { candidateId, digest } = value;
      if (typeof candidateId === "string" && typeof digest === "string") {
        if (action === "edit" && typeof value.body === "string") {
          return c.json({ ok: true, candidate: candidates.edit(candidateId, digest, value.body) });
        }
        if (action === "replay") return c.json({ ok: true, candidate: await candidates.replay(candidateId, digest) });
        if (action === "draft" && typeof value.hint === "string") {
          return c.json({ ok: true, candidate: await candidates.draft(candidateId, digest, value.hint) });
        }
        if (action === "batch" && Array.isArray(value.runIds) && value.runIds.every((id) => typeof id === "string")) {
          return c.json({ ok: true, candidate: await candidates.batch(candidateId, digest, value.runIds) });
        }
        if ((action === "promote" || action === "rollback") && typeof value.expectedVersion === "number" &&
            typeof value.operationKey === "string") {
          return c.json({ ok: true, receipt: candidates.change({
            candidateId, action, expectedDigest: digest, expectedVersion: value.expectedVersion,
            operationKey: value.operationKey, now: nowFn(),
          }) });
        }
      }
      return c.json({ ok: false, error: "invalid_candidate_request" }, 400);
    } catch (error) {
      if (error instanceof SkillCandidateError) return c.json({ ok: false, error: error.message }, error.status);
      throw error;
    }
  });

  app.get("/api/skills", (c) => {
    const skills = listSkillsIndex(config.host.govDb);
    const activeSet = computeActiveSkillSetHash(config.host.govDb);
    return c.json({
      ok: true,
      skillSetHash: activeSet.skillSetHash,
      skills,
    });
  });

  // S2-P0-3d: Enforce live principal + scope authorization on L2 skill body disclosure!
  app.get("/api/skills/:skillId/body", (c) => {
    const session = c.get("authSession");
    const skillId = c.req.param("skillId");
    const convId = c.req.query("conversationId");
    const verRaw = c.req.query("version");
    const requestedScopeId = c.req.query("scopeId");
    let scopeId = requestedScopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    let lockKey: string | undefined;

    if (convId) {
      if (isShadowConversation(config.host.govDb, convId)) return c.json({ ok: false, code: "forbidden" }, 403);
      const convScope = config.host.govDb
        .prepare(
          "SELECT scope_id, principal_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?",
        )
        .get(config.host.runtimeEpoch, convId) as { scope_id: string; principal_id: string } | undefined;
      if (!convScope || convScope.principal_id !== session.principalId) {
        return c.json({ ok: false, code: "forbidden", error: "Principal is not authorized for this conversation" }, 403);
      }
      scopeId = convScope.scope_id;
      lockKey = config.host.getActiveSkillLockKey(convId);
    }

    const scopeRow = config.host.govDb
      .prepare("SELECT * FROM scopes WHERE scope_id = ?")
      .get(scopeId) as ScopeRow | undefined;
    if (!scopeRow || scopeRow.cancelled === 1 || !isPrincipalAuthorizedForScope(scopeRow, session.principalId)) {
      return c.json({ ok: false, code: "forbidden_scope", error: "Principal is not authorized for this scope" }, 403);
    }

    const res = readSkillDisclosure(config.host.govDb, {
      skillId,
      principalId: session.principalId,
      scopeId,
      ...(convId ? { runtimeEpoch: config.host.runtimeEpoch, conversationId: convId, lockKey } : {}),
      ...(verRaw && /^\d+$/.test(verRaw) ? { requestedVersion: Number(verRaw) } : {}),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.code === "skill_not_found" ? 404 : 403);
    }
    return c.json(res);
  });

  app.post("/api/skills/:skillId/activate", async (c) => {
    const session = c.get("authSession");
    const skillId = c.req.param("skillId");
    const body = (await c.req.json().catch(() => ({}))) as { version?: number };
    if (typeof body.version !== "number" || !Number.isInteger(body.version) || body.version < 1) {
      return c.json({ ok: false, error: "invalid_version" }, 400);
    }
    if (config.host.config.egressPolicy?.stage === 3) {
      if (session.principalId !== defaultPrincipalId) return c.json({ ok: false, error: "forbidden" }, 403);
      const live = config.host.govDb.prepare("SELECT active_version FROM skills WHERE skill_id = ?").get(skillId);
      if (live?.active_version !== body.version) return c.json({ ok: false, error: "candidate_version_change_required" }, 409);
    }
    const res = setSkillActiveVersion(config.host.govDb, {
      skillId,
      version: body.version,
      actorId: session.principalId,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, 404);
    }
    return c.json({ ok: true, skill: res.skill });
  });

  app.post("/api/skills/:skillId/revoke", async (c) => {
    const session = c.get("authSession");
    const skillId = c.req.param("skillId");
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    if (config.host.config.egressPolicy?.stage === 3 && session.principalId !== defaultPrincipalId) {
      return c.json({ ok: false, error: "forbidden" }, 403);
    }
    const res = revokeSkill(config.host.govDb, {
      skillId,
      actorId: session.principalId,
      reason: body.reason ?? "revoked_by_user",
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, 404);
    }
    return c.json({ ok: true, skill: res.skill });
  });

  // S2-P0-5: Enforce live scope + conversation lineage + source_read_grants authorization on View ② routines!
  app.get("/api/routines", (c) => {
    const session = c.get("authSession");
    const activeEpoch = config.host.runtimeEpoch;
    const rows = listRoutines(config.host.govDb, session.principalId);
    const scopeCache = new Map<string, ScopeRow | null>();
    const revokedCache = new Map<string, number>();

    const getScope = (scopeId: string): ScopeRow | null => {
      let cached = scopeCache.get(scopeId);
      if (cached === undefined) {
        cached =
          (config.host.govDb
            .prepare("SELECT * FROM scopes WHERE scope_id = ?")
            .get(scopeId) as ScopeRow | undefined) ?? null;
        scopeCache.set(scopeId, cached);
      }
      return cached;
    };

    const evaluateTriggerAuth = (t: {
      correlation_key: string;
      conversation_id: string | null;
    }): { redacted: boolean; revokedSourceCount: number } => {
      if (!t.conversation_id) {
        return { redacted: false, revokedSourceCount: 0 };
      }
      const cmdRow = config.host.govDb
        .prepare(
          `SELECT runtime_epoch
             FROM chat_commands
            WHERE chat_key = ? AND conversation_id = ?
            ORDER BY CASE WHEN runtime_epoch = ? THEN 0 ELSE 1 END, created_at DESC
            LIMIT 1`,
        )
        .get(t.correlation_key, t.conversation_id, activeEpoch) as { runtime_epoch: string } | undefined;

      const convScopeRow = cmdRow
        ? (config.host.govDb
            .prepare(
              `SELECT runtime_epoch, scope_id, principal_id
                 FROM conversation_scopes
                WHERE runtime_epoch = ? AND conversation_id = ?`,
            )
            .get(cmdRow.runtime_epoch, t.conversation_id) as
            | { runtime_epoch: string; scope_id: string; principal_id: string }
            | undefined)
        : (config.host.govDb
            .prepare(
              `SELECT runtime_epoch, scope_id, principal_id
                 FROM conversation_scopes
                WHERE conversation_id = ?
                ORDER BY CASE WHEN runtime_epoch = ? THEN 0 ELSE 1 END, created_at DESC
                LIMIT 1`,
            )
            .get(t.conversation_id, activeEpoch) as
            | { runtime_epoch: string; scope_id: string; principal_id: string }
            | undefined);

      if (!convScopeRow || convScopeRow.principal_id !== session.principalId) {
        return { redacted: true, revokedSourceCount: 1 };
      }
      const convScope = getScope(convScopeRow.scope_id);
      if (!convScope || !isPrincipalAuthorizedForScope(convScope, session.principalId)) {
        return { redacted: true, revokedSourceCount: 1 };
      }
      const cacheKey = `${convScopeRow.runtime_epoch}:${t.conversation_id}:${convScopeRow.scope_id}`;
      let revokedCount = revokedCache.get(cacheKey);
      if (revokedCount === undefined) {
        revokedCount = countRevokedSourcesForConversation({
          runtimeEpoch: convScopeRow.runtime_epoch,
          conversationId: t.conversation_id,
          principalId: session.principalId,
          scopeId: convScopeRow.scope_id,
        });
        revokedCache.set(cacheKey, revokedCount);
      }
      return { redacted: revokedCount > 0, revokedSourceCount: revokedCount };
    };

    const routines = rows.flatMap((r) => {
      const routineScope = getScope(r.scope_id);
      if (!routineScope || !isPrincipalAuthorizedForScope(routineScope, session.principalId)) {
        return [];
      }
      const triggers = r.triggers.map((t) => {
        const auth = evaluateTriggerAuth(t);
        return {
          triggerId: t.trigger_id,
          scheduledInstantUtc: t.scheduled_instant_utc,
          actualFiredAt: t.actual_fired_at ?? null,
          runNumber: t.run_number ?? 1,
          correlationKey: t.correlation_key,
          conversationId: t.conversation_id,
          state: t.state,
          reason: auth.redacted && t.reason ? "[redacted_after_source_revocation]" : t.reason,
          resultSummary:
            auth.redacted && t.result_summary
              ? "[redacted_after_source_revocation]"
              : (t.result_summary ?? null),
          completedAt: t.completed_at ?? null,
          redacted: auth.redacted,
          revokedSourceCount: auth.revokedSourceCount,
          updatedAt: t.updated_at,
        };
      });
      const latestConvTrigger = triggers.find((t) => Boolean(t.conversationId)) ?? null;
      // S2-P0-5: Bind summary authorization strictly to the EXACT trigger that produced routines.last_result_summary!
      // Fail closed (redact summary text) whenever provenance (last_result_trigger_id or trigger row) cannot be determined!
      let summaryRedacted = false;
      let summaryConversationId: string | null = null;
      if (r.last_result_summary) {
        if (!r.last_result_trigger_id) {
          summaryRedacted = true;
        } else {
          const producerRaw =
            r.triggers.find((t) => t.trigger_id === r.last_result_trigger_id) ??
            (config.host.govDb
              .prepare("SELECT * FROM routine_triggers WHERE trigger_id = ? AND routine_id = ?")
              .get(r.last_result_trigger_id, r.routine_id) as
              | {
                  trigger_id: string;
                  correlation_key: string;
                  conversation_id: string | null;
                  state: string;
                }
              | undefined);
          if (!producerRaw) {
            summaryRedacted = true;
          } else if (producerRaw.state === "SUCCEEDED" && !producerRaw.conversation_id) {
            summaryRedacted = true;
          } else {
            const producerAuth = evaluateTriggerAuth(producerRaw);
            summaryRedacted = producerAuth.redacted;
            if (!producerAuth.redacted && producerRaw.conversation_id) {
              summaryConversationId = producerRaw.conversation_id;
            }
          }
        }
      }
      return [
        {
          routineId: r.routine_id,
          scopeId: r.scope_id,
          name: r.name,
          prompt: r.prompt,
          timezone: r.timezone,
          scheduleKind: r.schedule_kind,
          scheduleSpec: JSON.parse(r.schedule_json),
          skipCondition: r.skip_condition_json ? JSON.parse(r.skip_condition_json) : null,
          precheckKind: r.precheck_spec_json ? parseRoutinePrecheck(JSON.parse(r.precheck_spec_json))?.kind ?? null : null,
          consecutiveFailures: r.consecutive_failures,
          latestError: r.consecutive_failures > 0 ? triggers.find((trigger) => trigger.state === "FAILED")?.reason ?? null : null,
          enabled: r.enabled === 1,
          nextRunUtcMs: r.next_run_utc_ms,
          nextRunLocalText: r.next_run_utc_ms ? formatUtcInTimezone(r.next_run_utc_ms, r.timezone) : null,
          lastRunUtcMs: r.last_run_utc_ms,
          lastStatus: r.last_status,
          lastResultTriggerId: r.last_result_trigger_id,
          lastResultSummary:
            summaryRedacted && r.last_result_summary
              ? "[redacted_after_source_revocation]"
              : r.last_result_summary,
          resultRedacted: summaryRedacted,
          lastConversationId: summaryRedacted
            ? null
            : (summaryConversationId ?? (latestConvTrigger && !latestConvTrigger.redacted ? latestConvTrigger.conversationId : null)),
          triggers,
        },
      ];
    });
    return c.json({ ok: true, routines });
  });

  app.post("/api/routines/preview", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      timezone?: string;
      scopeId?: string;
    };
    if (!body.text || typeof body.text !== "string" || body.text.trim().length === 0) {
      return c.json({ ok: false, error: "missing_routine_text" }, 400);
    }
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    const preview = parseNaturalLanguageRoutine(config.host.govDb, {
      text: body.text,
      principalId: session.principalId,
      scopeId,
      timezone: body.timezone ?? config.host.config.zone ?? DEFAULT_TIME_ZONE,
      now: nowFn(),
    });
    return c.json({ ok: true, preview });
  });

  app.post("/api/routines", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      prompt?: string;
      timezone?: string;
      scheduleSpec?: RoutineScheduleSpec;
      skipCondition?: RoutineSkipCondition | null;
      precheck?: unknown;
      nextRunUtcMs?: number;
      confirmed?: boolean;
      rememberRule?: boolean;
      scopeId?: string;
    };
    if (!body.name || !body.prompt || !body.scheduleSpec) {
      return c.json({ ok: false, error: "invalid_routine_payload" }, 400);
    }
    let precheck: ReturnType<typeof parseRoutinePrecheck>;
    try {
      precheck = parseRoutinePrecheck(body.precheck);
    } catch {
      return c.json({ ok: false, error: "invalid_routine_precheck" }, 400);
    }
    if (precheck && config.host.config.egressPolicy?.stage !== 3) return c.json({ ok: false, error: "stage3_required" }, 404);
    if (precheck && scanBufferInMemory(JSON.stringify(precheck), [
      ...config.host.config.vault.registeredSlotMarkersForAudit(),
      ...[...(config.host.config.consoleCredentials?.values() ?? [])].map((marker) => ({ slotId: "console", marker })),
    ]).totalForbiddenHits) return c.json({ ok: false, error: "invalid_routine_precheck" }, 400);
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    const scopeRow = config.host.govDb
      .prepare("SELECT * FROM scopes WHERE scope_id = ?")
      .get(scopeId) as ScopeRow | undefined;
    if (!scopeRow || !isPrincipalAuthorizedForScope(scopeRow, session.principalId)) {
      return c.json({ ok: false, error: "forbidden_scope" }, 403);
    }
    const res = createRoutineWithGovernance(config.host.govDb, {
      principalId: session.principalId,
      scopeId,
      name: body.name,
      prompt: body.prompt,
      timezone: body.timezone ?? config.host.config.zone ?? DEFAULT_TIME_ZONE,
      scheduleSpec: body.scheduleSpec,
      skipCondition: body.skipCondition ?? null,
      precheck,
      nextRunUtcMs: body.nextRunUtcMs,
      confirmed: body.confirmed,
      rememberRule: body.rememberRule,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.httpStatus);
    }
    return c.json({
      ok: true,
      routineId: res.routine.routine_id,
      ruleUsedId: res.ruleUsedId,
      ruleCreatedId: res.ruleCreatedId,
      nextRunUtcMs: res.routine.next_run_utc_ms,
      nextRunLocalText: res.routine.next_run_utc_ms
        ? formatUtcInTimezone(res.routine.next_run_utc_ms, res.routine.timezone)
        : null,
    });
  });

  app.post("/api/routines/:id/pause", (c) => {
    const session = c.get("authSession");
    const routineId = c.req.param("id");
    const res = pauseRoutine(config.host.govDb, {
      routineId,
      principalId: session.principalId,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.httpStatus);
    }
    return c.json({ ok: true, routineId, enabled: false });
  });

  app.post("/api/routines/:id/resume", async (c) => {
    const session = c.get("authSession");
    const routineId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { confirmed?: boolean };
    const res = resumeRoutine(config.host.govDb, {
      routineId,
      principalId: session.principalId,
      confirmed: body.confirmed,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.httpStatus);
    }
    return c.json({
      ok: true,
      routineId,
      enabled: true,
      nextRunUtcMs: res.routine.next_run_utc_ms,
      nextRunLocalText: res.routine.next_run_utc_ms
        ? formatUtcInTimezone(res.routine.next_run_utc_ms, res.routine.timezone)
        : null,
    });
  });

  // --- §3.2 Business Decision Cards & Inbox ---
  app.get("/api/decisions", (c) => {
    const session = c.get("authSession");
    const conversationId = c.req.query("conversationId") ?? undefined;
    const onlyPending = c.req.query("onlyPending") === "1" || c.req.query("onlyPending") === "true";
    const decisions = listBusinessDecisionsForPrincipal(config.host.govDb, {
      principalId: session.principalId,
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId,
      onlyPending,
    });
    return c.json({ ok: true, decisions });
  });

  app.post("/api/decisions/:id/answer", async (c) => {
    const session = c.get("authSession");
    const decisionId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      expectedVersion?: number;
      selectedOption?: string | null;
      answerText?: string | null;
      answerSource?: "card" | "inbox" | "chat_targeted";
      idempotencyKey?: string;
    };
    const res = answerBusinessDecision(config.host.govDb, {
      decisionId,
      expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
      actorPrincipalId: session.principalId,
      selectedOption: body.selectedOption ?? null,
      answerText: body.answerText ?? null,
      answerSource: body.answerSource ?? "card",
      idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    void config.host.deliverPendingOutbox({ respectPause: true }).catch(() => {});
    await projectionHub.notifyConversationChanged({
      runtimeEpoch: res.decision.runtimeEpoch,
      conversationId: res.decision.conversationId,
      reason: "business_decision_answered",
      detail: { decisionId: res.decision.decisionId },
    });
    return c.json({ ok: true, idempotentReplay: res.idempotentReplay, decision: res.decision });
  });

  app.post("/api/decisions/:id/redeliver", async (c) => {
    const session = c.get("authSession");
    const decisionId = c.req.param("id");
    const list = listBusinessDecisionsForPrincipal(config.host.govDb, {
      principalId: session.principalId,
      runtimeEpoch: config.host.runtimeEpoch,
    });
    const target = list.find((d) => d.decisionId === decisionId);
    if (!target) {
      return c.json({ ok: false, code: "decision_not_found", error: "Decision not found" }, 404);
    }
    await config.host.deliverPendingOutbox({ respectPause: false });
    await projectionHub.notifyConversationChanged({
      runtimeEpoch: target.runtimeEpoch,
      conversationId: target.conversationId,
      reason: "business_decision_redelivered",
      detail: { decisionId: target.decisionId },
    });
    const updated = listBusinessDecisionsForPrincipal(config.host.govDb, {
      principalId: session.principalId,
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId: target.conversationId,
    }).find((d) => d.decisionId === decisionId);
    return c.json({ ok: true, decision: updated ?? target });
  });

  // --- §3.3 Routine Drafts (Chat + Workspace + To-Do unified confirmation) ---
  app.get("/api/routine-drafts", (c) => {
    const session = c.get("authSession");
    const conversationId = c.req.query("conversationId") ?? "";
    if (!conversationId) {
      return c.json({ ok: true, drafts: [] });
    }
    const drafts = listRoutineDraftsForConversation(config.host.govDb, {
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId,
      principalId: session.principalId,
      now: nowFn(),
    });
    return c.json({ ok: true, drafts });
  });

  app.post("/api/routine-drafts", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      draftId?: string;
      expectedVersion?: number;
      conversationId?: string;
      scopeId?: string;
      text?: string;
      name?: string;
      prompt?: string;
      timezone?: string;
      scheduleSpec?: RoutineScheduleSpec;
      skipCondition?: RoutineSkipCondition | null;
      nextRunUtcMs?: number;
      sourceKind?: "chat" | "workspace" | "todo";
      sourceTodoId?: string | null;
    };
    const conversationId = body.conversationId ?? "workspace";
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    const res = createOrUpdateRoutineDraft(config.host.govDb, {
      draftId: body.draftId,
      expectedVersion: body.expectedVersion,
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId,
      principalId: session.principalId,
      scopeId,
      text: body.text,
      name: body.name,
      prompt: body.prompt,
      timezone: body.timezone,
      scheduleSpec: body.scheduleSpec,
      skipCondition: body.skipCondition,
      nextRunUtcMs: body.nextRunUtcMs,
      sourceKind: body.sourceKind ?? "chat",
      sourceTodoId: body.sourceTodoId ?? null,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    if (conversationId !== "workspace") {
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: config.host.runtimeEpoch,
        conversationId,
        reason: "routine_draft_updated",
        detail: { draftId: res.draft.draftId },
      });
    }
    return c.json({ ok: true, draft: res.draft });
  });

  app.post("/api/routine-drafts/:id/confirm", async (c) => {
    const session = c.get("authSession");
    const draftId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      expectedVersion?: number;
      expectedPreviewHash?: string;
      confirmIdempotencyKey?: string;
      rememberRule?: boolean;
    };
    if (typeof body.expectedVersion !== "number") {
      return c.json({ ok: false, code: "expected_version_required", error: "expectedVersion is required" }, 400);
    }
    const res = confirmRoutineDraft(config.host.govDb, {
      draftId,
      expectedVersion: body.expectedVersion,
      expectedPreviewHash: body.expectedPreviewHash,
      principalId: session.principalId,
      confirmIdempotencyKey: body.confirmIdempotencyKey,
      rememberRule: body.rememberRule,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json(
        { ok: false, code: res.code, error: res.message, ...(res.refreshedDraft ? { refreshedDraft: res.refreshedDraft } : {}) },
        res.httpStatus,
      );
    }
    if (res.draft.conversationId !== "workspace") {
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: res.draft.runtimeEpoch,
        conversationId: res.draft.conversationId,
        reason: "routine_draft_confirmed",
        detail: { draftId: res.draft.draftId, routineId: res.routine.routine_id },
      });
    }
    return c.json({
      ok: true,
      idempotentReplay: res.idempotentReplay,
      routineId: res.routine.routine_id,
      routine: res.routine,
      draft: res.draft,
    });
  });

  type V3Context = Context<{ Variables: { authSession: AuthSession } }>;
  type V3Console = ReturnType<typeof cognitiveConsole>;
  const withCognitive = (action: (c: V3Context, service: V3Console) => Response | Promise<Response>) =>
    async (c: V3Context) => {
      if (!config.cognitive || !workflowEnabled) return c.json({ ok: false, error: "cognitive_unavailable" }, 404);
      const { principalId } = c.get("authSession");
      const scopeId = c.req.query("scopeId") ?? config.host.config.defaultScopeId ?? "scope:default";
      if (!hasActiveScopeAccess(config.host.govDb, scopeId, principalId)) return c.json({ ok: false, error: "cognitive_forbidden" }, 403);
      let service: V3Console;
      try { service = cognitiveConsole(config.cognitive, principalId, scopeId); }
      catch { return c.json({ ok: false, error: "cognitive_vault_unavailable" }, 403); }
      try { return await action(c, service); }
      catch (error) {
        const code = error instanceof Error ? error.message : "";
        if (["capture_count_invalid", "capture_size_invalid", "invalid_web_url", "web_sensitive_data_blocked",
          "cognitive_sensitive_data_blocked", "cognitive_filter_invalid", "radar_source_invalid", "radar_content_blocked",
          "radar_url_private_blocked", "radar_dns_unavailable"].includes(code)) {
          return c.json({ ok: false, error: code }, 400);
        }
        if (["cognitive_item_not_ready", "wiki_metadata_conflict", "capture_vault_binding_changed",
          "cognitive_retry_quarantined", "cognitive_retry_invalid", "cognitive_retry_source_missing"].includes(code)) {
          return c.json({ ok: false, error: code }, 409);
        }
        if (["wiki_review_required", "wiki_revision_stale", "wiki_revision_unknown"].includes(code)) {
          return c.json({ ok: false, error: code }, 409);
        }
        if (code === "workspace_file_missing" || code === "wiki_review_unavailable") {
          return c.json({ ok: false, error: "not_found" }, 404);
        }
        return c.json({ ok: false, error: "cognitive_request_denied" }, 403);
      }
    };
  for (const operation of ["options", "choices", "preview", "create", "receipt", "list", "detail", "check", "revise", "cancel", "locate"]) {
    app.post("/api/v3/watch/" + operation, bodyLimit({ maxSize: 64 * 1024,
      onError: c => c.json({ ok: false, error: "too_large" }, 413) }), async c => {
      const origin = c.req.header("origin");
      if (!origin || new URL(origin).host !== c.req.header("host")) return c.json({ ok: false, error: "invalid_origin" }, 403);
      if (Object.keys(c.req.query()).some(key => key !== "scopeId") ||
          c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
        return c.json({ ok: false, error: "watch_invalid" }, 400);
      }
      let body: unknown;
      try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await c.req.raw.arrayBuffer())); }
      catch { return c.json({ ok: false, error: "watch_invalid" }, 400); }
      const current = () => validateWebSession(config.host.govDb, parseCookieHeader(c.req.header("cookie"))[cookieName],
        nowFn())?.tokenDigest === c.get("authSession").tokenDigest;
      if (!current()) return c.json({ error: "unauthorized" }, 401);
      return withCognitive(async (ctx, service) => {
        if (!service.canCapture) return ctx.json({ ok: false, error: "watch_blocked" }, 403);
        try {
          const result = await service.radar.watch(operation, body);
          if (!current()) return ctx.json({ error: "unauthorized" }, 401);
          return ctx.json(result);
        } catch (error) {
          const code = error instanceof Error ? error.message : "";
          if (code === "watch_invalid") return ctx.json({ ok: false, error: code }, 400);
          if (code === "watch_not_found") return ctx.json({ ok: false, error: code }, 404);
          if (["watch_stale", "watch_busy", "watch_rate_limited", "watch_receipt_conflict"].includes(code)) {
            return ctx.json({ ok: false, error: code }, 409);
          }
          if (code === "host_unavailable" || code === "watch_unavailable") return ctx.json({ ok: false, error: "watch_unavailable" }, 503);
          return ctx.json({ ok: false, error: "watch_blocked" }, 403);
        }
      })(c);
    });
  }
  for (const operation of ["options", "list", "create", "receipt", "detail", "cancel", "pause", "resume", "locate"]) {
    app.post("/api/v3/research/" + operation, bodyLimit({ maxSize: 64 * 1024,
      onError: c => c.json({ ok: false, error: "too_large" }, 413) }), async c => {
      const origin = c.req.header("origin");
      if (!origin || new URL(origin).host !== c.req.header("host")) return c.json({ ok: false, error: "invalid_origin" }, 403);
      if (Object.keys(c.req.query()).some(key => key !== "scopeId") ||
          c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
        return c.json({ ok: false, error: "research_invalid" }, 400);
      }
      let body: unknown;
      try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await c.req.raw.arrayBuffer())); }
      catch { return c.json({ ok: false, error: "research_invalid" }, 400); }
      const session = validateWebSession(config.host.govDb, parseCookieHeader(c.req.header("cookie"))[cookieName], nowFn());
      if (!session || session.tokenDigest !== c.get("authSession").tokenDigest) return c.json({ error: "unauthorized" }, 401);
      return withCognitive((ctx, service) => {
        if (!service.canCapture) return ctx.json({ ok: false, error: "research_unavailable" }, 403);
        try { return ctx.json(service.research(operation, body)); }
        catch (error) {
          const code = error instanceof Error ? error.message : "";
          if (code === "research_invalid") return ctx.json({ ok: false, error: code }, 400);
          if (code === "research_not_found") return ctx.json({ ok: false, error: code }, 404);
          if (code === "research_receipt_conflict" || code === "research_stale") return ctx.json({ ok: false, error: code }, 409);
          if (code === "research_unavailable") return ctx.json({ ok: false, error: code }, 503);
          return ctx.json({ ok: false, error: "research_blocked" }, 403);
        }
      })(c);
    });
  }
  const cognitivePagination = (c: V3Context) => {
    const limit = Number(c.req.query("limit") ?? 25);
    const offset = Number(c.req.query("offset") ?? 0);
    if (!Number.isInteger(limit) || !Number.isSafeInteger(offset) || limit < 1 || limit > 50 || offset < 0) {
      throw new Error("cognitive_filter_invalid");
    }
    return { limit, offset };
  };
  app.post("/api/v3/cognitive/capture-batch", bodyLimit({ maxSize: 2 * 1024 * 1024 }), withCognitive(async (c, service) => {
    const body = await c.req.json().catch(() => null) as { text?: unknown; preview?: unknown; mode?: unknown } | null;
    if (typeof body?.text !== "string") return c.json({ ok: false, error: "capture_size_invalid" }, 400);
    const mode = body.mode ?? "auto";
    if (mode !== "auto" && mode !== "briefing" && mode !== "batch" && mode !== "note") throw new Error("cognitive_filter_invalid");
    if (body.preview === true) return c.json({ ok: true, count: service.preview(body.text, mode) });
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_unavailable" }, 503);
    return c.json({ ok: true, items: service.capture(body.text, mode) }, 202);
  }));
  app.get("/api/v3/cognitive/items", withCognitive((c, service) => {
    const status = c.req.query("status");
    const verdict = c.req.query("verdict");
    const sourceKind = c.req.query("source_kind");
    if ((status !== undefined && !cognitiveStatuses.some((value) => value === status)) ||
        (verdict !== undefined && !cognitiveVerdicts.some((value) => value === verdict)) ||
        (sourceKind !== undefined && !cognitiveSources.some((value) => value === sourceKind))) {
      throw new Error("cognitive_filter_invalid");
    }
    const view = (["active", "dismissed", "failed", "all"] as const).find((value) => value === (c.req.query("view") ?? "active"));
    if (!view) throw new Error("cognitive_filter_invalid");
    return c.json({ ok: true, canCapture: service.canCapture, items: service.items({
      ...cognitivePagination(c), status, verdict, sourceKind, view, hideSkipped: c.req.query("hideSkipped") === "1",
    }) });
  }));
  app.get("/api/v3/cognitive/items/:id", withCognitive((c, service) => {
    const item = service.item(c.req.param("id") ?? "");
    return item ? c.json({ ok: true, item }) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.post("/api/v3/cognitive/items/dismiss-skipped", withCognitive((c, service) =>
    c.json({ ok: true, count: service.dismissSkipped() })));
  app.post("/api/v3/cognitive/items/:id/dismiss", bodyLimit({ maxSize: 1024 }), withCognitive(async (c, service) => {
    const body = await c.req.json<{ dismissed?: unknown }>().catch(() => null);
    if (typeof body?.dismissed !== "boolean") return c.json({ ok: false, error: "cognitive_filter_invalid" }, 400);
    const item = service.dismiss(c.req.param("id") ?? "", body.dismissed);
    return item ? c.json({ ok: true, item }) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.post("/api/v3/cognitive/items/:id/review-summary", bodyLimit({ maxSize: 1024 }), withCognitive(async (c, service) => {
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_unavailable" }, 503);
    const body = await c.req.json<{ digest?: unknown }>().catch(() => null);
    service.reviewSummary(c.req.param("id") ?? "", body?.digest);
    return c.json({ ok: true }, 202);
  }));
  app.post("/api/v3/cognitive/items/:id/retry", withCognitive((c, service) => {
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_unavailable" }, 503);
    const item = service.retry(c.req.param("id") ?? "");
    return item ? c.json({ ok: true, item }, 202) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.post("/api/v3/cognitive/items/:id/compile-wiki", withCognitive((c, service) => {
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_unavailable" }, 503);
    const item = service.compile(c.req.param("id") ?? "");
    return item ? c.json({ ok: true, item }, 202) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.post("/api/v3/wiki/proposals/:id/heading", bodyLimit({ maxSize: 1024 }), withCognitive(async (c, service) => {
    if (!service.canCapture || !config.host.isAcceptingCommands) return c.json({ ok: false }, 403);
    const body = await c.req.json<{ heading?: unknown }>().catch(() => null);
    return c.json({ ok: true, proposal: service.retitle(c.req.param("id") ?? "", body?.heading) });
  }));
  app.get("/api/v3/wiki/proposals", withCognitive((c, service) => {
    const filters = cognitivePagination(c);
    const status = c.req.query("status") ?? null;
    const states = ["PENDING", "APPLIED", "CONFLICT_SAVED", "REJECTED", "SUPERSEDED",
      "NEEDS_REVIEW", "WRITING", "UNKNOWN"] as const;
    if (status !== null && !states.some((value) => value === status)) throw new Error("cognitive_filter_invalid");
    const origin = c.req.query("origin_kind");
    if (origin !== undefined && origin !== "lint" && origin !== "ingest") throw new Error("cognitive_filter_invalid");
    const proposals = service.proposals(states.find((value) => value === status) ?? null, filters.limit, filters.offset, origin);
    // Count only rows the current principal can still open. Bound file rechecks for large inboxes.
    if (c.req.query("includePending") === "1" && status === null && !origin) {
      const awaiting = service.proposals("PENDING", 100, 0).length;
      const pendingCount = awaiting === 100 ? 100 : awaiting + service.proposals("NEEDS_REVIEW", 100 - awaiting, 0).length;
      return c.json({ ok: true, proposals, pendingCount });
    }
    return c.json({ ok: true, proposals });
  }));
  for (const action of ["review", "rebuild", "apply", "reject"] as const) {
    app.post("/api/v3/wiki/proposals/:id/" + action, bodyLimit({ maxSize: 8192,
      onError: c => c.json({ ok: false, error: "too_large" }, 413) }), async c => {
      const origin = c.req.header("origin");
      if (!origin || new URL(origin).host !== c.req.header("host")?.toLowerCase()) {
        return c.json({ ok: false, error: "invalid_origin" }, 403);
      }
      const input = await wikiDecision(action, c.req.raw);
      // Do not carry a session, scope or binding across an asynchronous body read.
      const session = validateWebSession(config.host.govDb, parseCookieHeader(c.req.header("cookie"))[cookieName], nowFn());
      if (!session) return c.json({ error: "unauthorized" }, 401);
      return withCognitive((ctx, service) => {
        if (action !== "reject" && !service.canCapture) return ctx.json({ ok: false, error: "cognitive_forbidden" }, 403);
        if (!input || Object.keys(ctx.req.query()).some(key => key !== "scopeId") ||
            (ctx.req.queries("scopeId")?.length ?? 0) > 1) return ctx.json({ ok: false, error: "invalid_request" }, 400);
        if (!config.host.isAcceptingCommands) return ctx.json({ ok: false, error: "host_unavailable" }, 503);
        const id = ctx.req.param("id") ?? "";
        const unavailable = () => ctx.json({ ok: false, error: "not_found" }, 404);
        if (action === "rebuild") {
          const item = service.rebuild(id);
          return item ? ctx.json({ ok: true, item }, 202) : unavailable();
        }
        const scope = { session: session.tokenDigest, scopeId: service.owner.scopeId, id, policy: service.reviewEpoch() };
        if (action === "review") {
          const result = service.review(id);
          if (!result || service.reviewEpoch() !== scope.policy) return unavailable();
          const { reviewDigest, ...proposal } = result;
          const reviewRef = proposal.canApply && proposal.status === "PENDING" && reviewDigest
            ? reviewRefs.issue(scope, reviewDigest) : null;
          return ctx.json({ ok: true, proposal, reviewRef });
        }
        const digest = input.reviewRef ? reviewRefs.resolve(scope, input.reviewRef) : undefined;
        if (digest === null) return unavailable();
        // Only the runtime may identify a newly created, compatible lint fix.
        // Ingest approvals without a reviewed revision are rejected there.
        const proposal = action === "apply" ? service.apply(id, digest) : service.reject(id);
        if (!proposal) return unavailable();
        if (proposal.status === "WRITING" || proposal.status === "UNKNOWN") {
          return ctx.json({ ok: false, error: "wiki_revision_unknown" }, 409);
        }
        if (action === "apply" ? proposal.status !== "APPLIED" && proposal.status !== "CONFLICT_SAVED"
          : proposal.status !== "REJECTED") return ctx.json({ ok: false, error: "wiki_revision_stale" }, 409);
        return ctx.json({ ok: true, proposal });
      })(c);
    });
  }
  for (const operation of ["search", "locate"] as const) {
    app.post("/api/v3/wiki/" + operation, bodyLimit({ maxSize: 8192,
      onError: c => c.json({ ok: false, error: "too_large" }, 413) }), async c => {
      const origin = c.req.header("origin");
      if (!origin || new URL(origin).host !== c.req.header("host")) return c.json({ ok: false, error: "invalid_origin" }, 403);
      const input = await wikiRequest(operation, c.req.raw);
      const session = validateWebSession(config.host.govDb, parseCookieHeader(c.req.header("cookie"))[cookieName], nowFn());
      if (!session) return c.json({ error: "unauthorized" }, 401);
      return withCognitive((ctx, service) => {
        if (!service.canCapture) return ctx.json({ ok: false, error: "cognitive_forbidden" }, 403);
        if (!input || Object.keys(ctx.req.query()).some(key => key !== "scopeId")) {
          return ctx.json({ ok: false, error: "invalid_request" }, 400);
        }
        if (input.operation === "search") return ctx.json(wikiHttp.search(service, session.tokenDigest, input.query, input.limit));
        const result = wikiHttp.locate(service, session.tokenDigest, input.ref);
        if (typeof result === "string") return ctx.json({ ok: false, error: result }, result === "not_found" ? 404 : 409);
        return ctx.json(result);
      })(c);
    });
  }
  app.get("/api/v3/wiki/tree", withCognitive((c, service) => {
    const directory = c.req.query("directory");
    const selected = (["raw", "wiki", "briefings", "_conflicts"] as const).find((value) => value === directory);
    if (directory !== undefined && !selected) return c.json({ ok: false, error: "vault_path_forbidden" }, 403);
    return c.json({ ok: true, files: c.req.query("titles") === "1" ? service.titledTree(selected) : service.tree(selected) });
  }));
  app.get("/api/v3/wiki/file", withCognitive((c, service) => {
    const file = service.file(c.req.query("path") ?? "");
    return c.json({ ok: true, file });
  }));
  app.post("/api/v3/radar/briefing/refresh", withCognitive(async (c, service) => {
    await service.radar.refreshBriefing();
    return c.json({ ok: true, ...service.radar.inbox() });
  }));
  app.get("/api/v3/wiki/lint/status", withCognitive((c, service) =>
    c.json({ ok: true, ...service.radar.lintStatus(), canRun: service.canCapture })));
  app.post("/api/v3/wiki/lint/run", withCognitive(async (c, service) => {
    await service.radar.lint();
    return c.json({ ok: true, ...service.radar.lintStatus() });
  }));
  app.get("/api/v3/radar/inbox", withCognitive((c, service) => c.json({ ok: true, ...service.radar.inbox() })));
  app.get("/api/v3/radar/grok-focus-prompt", withCognitive((c, service) => c.json({ ok: true, prompt: service.radar.focus() })));
  app.get("/api/v3/radar/sources", withCognitive((c, service) => c.json({ ok: true, sources: service.radar.sources() })));
  app.get("/api/v3/cognitive/costs", withCognitive((c, service) => c.json({ ok: true, ...service.radar.costs() })));
  app.post("/api/v3/radar/sources", bodyLimit({ maxSize: 8192 }), withCognitive(async (c, service) => {
    const source = await service.radar.save(await c.req.json().catch(() => null));
    return c.json({ ok: true, source }, 201);
  }));
  app.patch("/api/v3/radar/sources/:id", bodyLimit({ maxSize: 8192 }), withCognitive(async (c, service) => {
    const source = await service.radar.save(await c.req.json().catch(() => null), c.req.param("id") ?? "");
    return source ? c.json({ ok: true, source }) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.delete("/api/v3/radar/sources/:id", withCognitive((c, service) =>
    service.radar.delete(c.req.param("id") ?? "") ? c.json({ ok: true }) : c.json({ ok: false, error: "not_found" }, 404)));
  app.post("/api/v3/radar/sources/:id/pull", withCognitive(async (c, service) => {
    const result = await service.radar.pull(c.req.param("id") ?? "");
    if (!result) return c.json({ ok: false, error: "not_found" }, 404);
    return result.state === "failed" ? c.json({ ok: false, error: result.errorCode ?? "radar_pull_failed" }, 502) : c.json({ ok: true, ...result });
  }));
  app.get("/api/v3/cognitive/events", withCognitive((c, service) => {
    const session = c.get("authSession");
    const epoch = config.host.runtimeEpoch;
    return streamSSE(c, async (stream) => {
      const pending = new Map<string, { event: CognitiveEvent; id: string }>();
      let wake: (() => void) | undefined;
      const abort = () => stream.abort();
      todoStreams.set(abort, session.tokenDigest);
      stream.onAbort(() => wake?.());
      const off = config.cognitive!.subscribe((owner, event, id) => {
        if (owner.principalId !== service.owner.principalId || owner.scopeId !== service.owner.scopeId ||
            owner.vaultBinding !== service.owner.vaultBinding) return;
        if (pending.size >= 100) { abort(); return; }
        pending.set(event + id, { event, id });
        wake?.();
      });
      try {
        await stream.writeSSE({ event: "cognitive_snapshot", data: "{}" });
        while (!stream.aborted && config.host.runtimeEpoch === epoch) {
          const live = config.host.govDb.prepare("SELECT 1 FROM sessions WHERE token_digest = ? AND revoked_at IS NULL AND expires_at > ?")
            .get(session.tokenDigest, nowFn());
          if (!live) break;
          try {
            const active = cognitiveConsole(config.cognitive!, session.principalId, service.owner.scopeId);
            if (active.owner.vaultBinding !== service.owner.vaultBinding) break;
          } catch { break; }
          const events = [...pending.values()];
          pending.clear();
          for (const { event, id } of events) await stream.writeSSE({ event, data: event === "research_updated" || event === "watch_updated" ? "{}" : JSON.stringify({ id }) });
          if (!events.length) await stream.writeSSE({ event: "heartbeat", data: "{}" });
          if (!pending.size && !stream.aborted) await new Promise<void>((resolve) => {
            const timeout = setTimeout(() => wake?.(), 8_000);
            wake = () => { clearTimeout(timeout); wake = undefined; resolve(); };
          });
        }
      } finally {
        off();
        todoStreams.delete(abort);
      }
    });
  }));

  // Snapshots are authoritative on reconnect. Only currently authorized rows enter deltas.
  const stageThreeMemory = config.host.config.egressPolicy?.stage === 3;
  const memoryScope = config.host.config.defaultScopeId ?? "scope:default";
  let closingMemoryStreams = false;

  app.get("/api/events", (c) => {
    if (!workflowEnabled) return c.json({ error: "stage2_required" }, 404);
    const session = c.get("authSession");
    const epoch = config.host.runtimeEpoch;
    c.header("cache-control", "no-store");
    return streamSSE(c, async (stream) => {
      let wake: (() => void) | undefined;
      const abort = () => stream.abort();
      todoStreams.set(abort, session.tokenDigest);
      stream.onAbort(() => wake?.());
      const off = config.host.onTodoRemindersFired((principalId) => {
        if (principalId === session.principalId) wake?.();
      });
      const scopeId = c.req.query("scopeId") ?? memoryScope;
      const canAccessScope = () => hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId);
      const vaultBinding = () => {
        if (!config.cognitive || !canAccessScope()) return undefined;
        try { return cognitiveConsole(config.cognitive, session.principalId, scopeId).owner.vaultBinding; }
        catch { return undefined; }
      };
      const pending = new Map<string, { event: CognitiveEvent; id: string }>();
      let binding = vaultBinding();
      const offCognitive = config.cognitive?.subscribe((owner, event, id) => {
        if (binding === undefined || owner.principalId !== session.principalId ||
            owner.scopeId !== scopeId || owner.vaultBinding !== binding) return;
        if (pending.size >= 100) { abort(); return; }
        pending.set(event + ":" + id, { event, id });
        wake?.();
      });
      let memoryDigest: string | undefined;
      let memoryCheckAt = 0;
      let previous: Map<string, string> | undefined;
      const routineWatermark = config.host.govDb.prepare("SELECT coalesce(max(seq), 0) AS seq FROM audit_events");
      let routineCursor = Number(routineWatermark.get()?.seq);
      const routineNotices = config.host.govDb.prepare(`
        SELECT a.seq, r.routine_id, r.scope_id, r.name, json_extract(a.details_json, '$.code') AS code
          FROM audit_events a JOIN routines r ON r.routine_id = a.entity_id
         WHERE a.event_type = 'routine_failure_notified' AND a.seq > ? AND r.principal_id = ?
         ORDER BY a.seq LIMIT 50`);
      let heartbeatAt = Date.now() + 15_000;
      try {
        while (!stream.aborted && config.host.runtimeEpoch === epoch) {
          const live = config.host.govDb.prepare(
            "SELECT 1 FROM sessions WHERE token_digest = ? AND revoked_at IS NULL AND expires_at > ?",
          ).get(session.tokenDigest, nowFn());
          if (!live) break;
          const reminders = listActiveTodoReminders(config.host.govDb, session.principalId);
          if (!previous) await stream.writeSSE({ event: "todo_snapshot", data: JSON.stringify({ reminders }) });
          const activeBinding = vaultBinding();
          const bindingChanged = activeBinding !== binding;
          if (bindingChanged) {
            pending.clear();
            binding = activeBinding;
          }
          if (binding !== undefined && (!previous || bindingChanged)) {
            await stream.writeSSE({ event: "cognitive_snapshot", data: JSON.stringify({ scopeId }) });
          }
          const events = [...pending.values()];
          pending.clear();
          for (const { event, id } of events) {
            if (stream.aborted || vaultBinding() !== binding) break;
            await stream.writeSSE({ event, data: event === "research_updated" || event === "watch_updated" ? "{}" : JSON.stringify({ id, scopeId }) });
          }
          if (stageThreeMemory && !closingMemoryStreams && Date.now() >= memoryCheckAt) {
            memoryCheckAt = Date.now() + 1_000;
            if (canAccessScope()) {
              const memory = memoryConsole(config.host, session.principalId, scopeId, nowFn());
              const digest = sha256Hex(JSON.stringify([memory.revision(), memory.review()]));
              if (digest !== memoryDigest) {
                memoryDigest = digest;
                await stream.writeSSE({ event: "memory_updated", data: JSON.stringify({ scopeId }) });
              }
            } else {
              memoryDigest = undefined;
            }
          }
          const current = new Map(reminders.map((todo) => [todo.todoId, JSON.stringify(todo)]));
          if (previous) {
            const upsert = reminders.filter((todo) => previous!.get(todo.todoId) !== current.get(todo.todoId));
            const remove = [...previous.keys()].filter((id) => !current.has(id));
            if (upsert.length || remove.length) {
              await stream.writeSSE({ event: "todo_reminder", data: JSON.stringify({ upsert, remove }) });
            } else if (Date.now() >= heartbeatAt) {
              await stream.writeSSE({ event: "heartbeat", data: "{}" });
              heartbeatAt = Date.now() + 15_000;
            }
          }
          previous = current;
          const watermark = Number(routineWatermark.get()?.seq);
          const notices = watermark > routineCursor ? routineNotices.all(routineCursor, session.principalId) : [];
          for (const notice of notices) {
            routineCursor = Number(notice.seq);
            if (!hasActiveScopeAccess(config.host.govDb, String(notice.scope_id), session.principalId)) continue;
            await stream.writeSSE({ event: "routine_failure",
              data: JSON.stringify({ routineId: notice.routine_id, name: notice.name, code: notice.code }) });
          }
          if (notices.length < 50) routineCursor = watermark;
          if (stream.aborted) break;
          if (pending.size) continue;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => wake?.(), 1000);
            wake = () => {
              clearTimeout(timer);
              wake = undefined;
              resolve();
            };
          });
        }
      } finally {
        off();
        offCognitive?.();
        todoStreams.delete(abort);
      }
    });
  });

  // --- §3.4 Personal To-Dos ---
  app.get("/api/todos", (c) => {
    const session = c.get("authSession");
    const statusParam = c.req.query("status");
    const status: TodoStatus | "ALL" =
      statusParam === "OPEN" || statusParam === "DONE" ? statusParam : "ALL";
    const todos = listPersonalTodos(config.host.govDb, {
      principalId: session.principalId,
      status,
    });
    return c.json({ ok: true, todos });
  });

  app.post("/api/todos", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      notes?: string;
      dueAt?: number | null;
      remindAt?: number | null;
      scopeId?: string;
      sourceConversationId?: string | null;
      sourceLabel?: string | null;
    };
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    const res = createPersonalTodo(config.host.govDb, {
      principalId: session.principalId,
      scopeId,
      title: body.title ?? "",
      notes: body.notes,
      dueAt: body.dueAt ?? null,
      remindAt: body.remindAt,
      sourceConversationId: body.sourceConversationId ?? null,
      sourceRuntimeEpoch: body.sourceConversationId ? config.host.runtimeEpoch : null,
      sourceLabel: body.sourceLabel ?? null,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    return c.json({ ok: true, todo: res.todo });
  });

  app.patch("/api/todos/:id", async (c) => {
    const session = c.get("authSession");
    const todoId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      expectedVersion?: number;
      title?: string;
      notes?: string;
      dueAt?: number | null;
      remindAt?: number | null;
    };
    const res = updatePersonalTodo(config.host.govDb, {
      todoId,
      principalId: session.principalId,
      expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
      title: body.title,
      notes: body.notes,
      dueAt: body.dueAt,
      remindAt: body.remindAt,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    return c.json({ ok: true, todo: res.todo });
  });

  app.post("/api/todos/:id/snooze", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { expectedVersion?: number };
    const res = updatePersonalTodo(config.host.govDb, {
      todoId: c.req.param("id"),
      principalId: c.get("authSession").principalId,
      expectedVersion: body?.expectedVersion,
      snooze: true,
      now: nowFn(),
    });
    if (!res.ok) return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    return c.json({ ok: true, todo: res.todo });
  });

  app.post("/api/todos/:id/follow-up", async (c) => {
    const principalId = c.get("authSession").principalId;
    const target = { todoId: c.req.param("id"), principalId };
    const todo = getAuthorizedPersonalTodo(config.host.govDb, target);
    if (!todo) return c.json({ ok: false, error: "forbidden" }, 403);
    if (!todo.reminderDue) return c.json({ ok: false, error: "提醒已更新，请刷新收件箱。" }, 409);
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "宿主暂未准备就绪。" }, 503);
    if (config.host.config.modelSlots.length === 0) {
      return c.json({ ok: false, error: "请先配置模型。" }, 409);
    }
    const runtimeEpoch = config.host.runtimeEpoch;
    const conversation = await config.host.createManagedConversation({ principalId, scopeId: todo.scopeId });
    const conversationId = String(conversation.id);
    const current = getAuthorizedPersonalTodo(config.host.govDb, target);
    if (!current) return c.json({ ok: false, error: "forbidden" }, 403);
    if (!current.reminderDue || current.version !== todo.version) {
      return c.json({ ok: false, error: "提醒已更新，请刷新收件箱。" }, 409);
    }
    const res = await config.host.submitChatCommand({
      principalId, runtimeEpoch, conversationId,
      chatKey: "todo-follow-up:" + conversationId,
      content: "请协助我跟进这项个人待办。以下是待办内容：" +
        JSON.stringify({ title: current.title, notes: current.notes }),
    });
    if (!res.ok) return c.json({ ok: false, error: res.message ?? res.code }, res.httpStatus);
    return c.json({ ok: true, conversationId, runtimeEpoch });
  });

  app.post("/api/todos/:id/status", async (c) => {
    const session = c.get("authSession");
    const todoId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      status?: TodoStatus;
      expectedVersion?: number;
    };
    if (body.status !== "OPEN" && body.status !== "DONE") {
      return c.json({ ok: false, code: "invalid_status", error: "status must be OPEN or DONE" }, 400);
    }
    const res = setPersonalTodoStatus(config.host.govDb, {
      todoId,
      principalId: session.principalId,
      status: body.status,
      expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    return c.json({ ok: true, idempotentReplay: res.idempotentReplay, todo: res.todo });
  });

  // --- §3.5 Topbar Authorized Audit Log ---
  app.get("/api/audit-log", (c) => {
    const session = c.get("authSession");
    const date = c.req.query("date") || undefined;
    const categoryRaw = c.req.query("category");
    const validCategories = new Set<AuditLogCategory>([
      "approval",
      "effect",
      "decision",
      "routine",
      "permission",
      "budget",
      "todo",
      "persona",
    ]);
    const category =
      categoryRaw && validCategories.has(categoryRaw as AuditLogCategory)
        ? (categoryRaw as AuditLogCategory)
        : undefined;
    const includeAll = c.req.query("includeAll") === "1" || c.req.query("includeAll") === "true";
    const beforeSeqRaw = c.req.query("beforeSeq");
    const beforeSeq = beforeSeqRaw && /^\d+$/.test(beforeSeqRaw) ? Number(beforeSeqRaw) : undefined;
    const limitRaw = c.req.query("limit");
    const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : 40;

    const result = listAuthorizedAuditLog(config.host.govDb, {
      principalId: session.principalId,
      activeRuntimeEpoch: config.host.runtimeEpoch,
      date,
      category,
      includeAll,
      beforeSeq,
      runId: c.req.query("runId"),
      triggerId: c.req.query("triggerId"),
      limit,
    });
    return c.json({ ok: true, ...result });
  });

  // --- §3.6 Single-Agent Persona Settings & Preview ---
  app.get("/api/persona", (c) => {
    const session = c.get("authSession");
    const scopeId = c.req.query("scopeId") ?? config.host.config.defaultScopeId ?? "scope:default";
    const persona = getAgentPersona(config.host.govDb, session.principalId);
    const routerSlot = config.host.config.modelSlots.find((s) => s.slotName === "router") ?? config.host.config.modelSlots[0] ?? null;
    const destination = routerSlot
      ? {
          provider: routerSlot.provider,
          modelId: routerSlot.modelId,
          baseUrl: routerSlot.baseUrl,
          slotName: routerSlot.slotName,
        }
      : null;
    const destinationAuthorized = destination
      ? isPersonaAuthorizedForDestination(config.host.govDb, {
          principalId: session.principalId,
          scopeId,
          ...destination,
        })
      : false;
    return c.json({
      ok: true,
      persona: persona ?? {
        personaId: DEFAULT_PERSONA_ID,
        principalId: session.principalId,
        version: 0,
        contentText: "",
        contentSha256: "",
        updatedBy: session.principalId,
        updatedAt: 0,
      },
      ...(config.host.config.egressPolicy?.stage === 3 && !persona ? { templateText: DEFAULT_SOUL_TEMPLATE } : {}),
      destination,
      destinationAuthorized,
      willSendOnNextRequest: Boolean(persona && persona.contentText.length > 0 && destinationAuthorized),
    });
  });

  app.put("/api/persona", bodyLimit({ maxSize: 32_768 }), async (c) => {
    const session = c.get("authSession");
    if (session.principalId !== defaultPrincipalId) {
      return c.json({ ok: false, code: "forbidden", error: "Only the owner can update persona" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      contentText?: string;
      authorizeDestination?: boolean;
      scopeId?: string;
    };
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    if (!hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId)) {
      return c.json({ ok: false, code: "scope_revoked", error: "Scope is unavailable" }, 403);
    }
    const now = nowFn();
    const persona = saveAgentPersona(config.host.govDb, {
      principalId: session.principalId,
      contentText: typeof body.contentText === "string" ? body.contentText : "",
      now,
    });
    const routerSlot = config.host.config.modelSlots.find((s) => s.slotName === "router") ?? config.host.config.modelSlots[0] ?? null;
    if (routerSlot && typeof body.authorizeDestination === "boolean") {
      const existingGrants = listDestinationDisclosureGrants(config.host.govDb, {
        principalId: session.principalId,
        scopeId,
        provider: routerSlot.provider,
        modelId: routerSlot.modelId,
        baseUrl: routerSlot.baseUrl,
        slotName: routerSlot.slotName,
      }).filter((g) => g.source_type === "persona" && g.source_id === personaSourceId());

      if (body.authorizeDestination) {
        if (existingGrants.length === 0) {
          grantModelDisclosure(config.host.govDb, {
            principalId: session.principalId,
            scopeId,
            sourceType: "persona",
            sourceId: personaSourceId(),
            provider: routerSlot.provider,
            modelId: routerSlot.modelId,
            baseUrl: routerSlot.baseUrl,
            slotName: "*",
            now,
          });
        }
      } else {
        for (const g of existingGrants) {
          revokeModelDisclosureGrant(config.host.govDb, {
            grantId: g.grant_id,
            now,
            reason: "owner_revoked_persona_disclosure",
          });
        }
      }
    }
    const destinationAuthorized = routerSlot
      ? isPersonaAuthorizedForDestination(config.host.govDb, {
          principalId: session.principalId,
          scopeId,
          provider: routerSlot.provider,
          modelId: routerSlot.modelId,
          baseUrl: routerSlot.baseUrl,
          slotName: routerSlot.slotName,
        })
      : false;
    return c.json({
      ok: true,
      persona,
      destinationAuthorized,
      willSendOnNextRequest: Boolean(persona.contentText.length > 0 && destinationAuthorized),
    });
  });

  // --- §3.6 MEMORY.md Authorized Preview & Export ---
  app.get("/api/memory/export", (c) => {
    const session = c.get("authSession");
    const scopeId = c.req.query("scopeId") ?? config.host.config.defaultScopeId ?? "scope:default";
    const download = c.req.query("download") === "1" || c.req.query("download") === "true";
    const exported = exportAuthorizedMemoryMarkdown(config.host.govDb, {
      principalId: session.principalId,
      scopeId,
      now: nowFn(),
    });
    if (download) {
      c.header("Content-Type", "text/markdown; charset=utf-8");
      c.header("Content-Disposition", 'attachment; filename="MEMORY.md"');
      c.header("Cache-Control", "no-store");
      return c.body(exported.markdown);
    }
    return c.json({ ok: true, ...exported });
  });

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

      const draft = config.host.govDb
        .prepare("SELECT * FROM draft_revisions WHERE proposal_id = ? AND revision = ?")
        .get(p.proposal_id, p.head_rev) as unknown as DraftRevisionRow;
      const apr = config.host.govDb
        .prepare("SELECT * FROM approvals WHERE proposal_id = ? AND revision = ?")
        .get(p.proposal_id, p.head_rev) as unknown as ApprovalRow;
      const effect = config.host.govDb
        .prepare("SELECT * FROM effects WHERE approval_id = ?")
        .get(apr.approval_id) as EffectRow | undefined;
      const isExpiredNow = apr.state === "EXPIRED" || (apr.state === "PENDING" && now >= apr.expires_at);
      const effectiveApprovalState = isExpiredNow && apr.state === "PENDING" ? "EXPIRED" : apr.state;
      const redacted = revokedSourceCount > 0;
      const hasChallenge =
        !redacted &&
        effectiveApprovalState === "PENDING" &&
        Boolean(
          config.host.govDb
            .prepare("SELECT 1 AS ok FROM approval_challenges WHERE approval_id = ?")
            .get(apr.approval_id),
        );
      const autoIssuedTier0 = typeof apr.decision_key === "string" && apr.decision_key.startsWith("auto:tier0:");
      const tier = autoIssuedTier0 ? 0 : p.tool_name === "send_email" || p.tool_name === "github_write_file" || isCustomMcpToolName(p.tool_name) ? 2 : 1;
      return [
        {
          proposalId: p.proposal_id,
          runtimeEpoch: p.runtime_epoch,
          conversationId: p.conversation_id,
          toolName: p.tool_name,
          target: redacted ? "[redacted_after_source_revocation]" : p.target,
          tier,
          autoIssuedTier0,
          revision: p.head_rev,
          actionHash: draft.action_hash,
          snapshot: redacted
            ? { redacted: true, reason: "redacted_after_source_revocation" }
            : (JSON.parse(draft.canonical_snapshot) as Record<string, unknown>),
          draftRedacted: redacted,
          revokedSourceCount,
          approvalId: apr.approval_id,
          approvalState: effectiveApprovalState,
          expiresAt: apr.expires_at,
          expired: isExpiredNow,
          hasChallenge,
          effect: projectEffectForAuthorization(effect, redacted),
          uiStatusLabel: uiStatusLabelFor(effectiveApprovalState, effect?.state ?? null),
          createdAt: p.created_at,
        },
      ];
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

  const memoryDisclosureContext = (principalId: string) => {
    const stageThree = config.host.config.egressPolicy?.stage === 3;
    const model = stageThree ? activeRouterDestination(principalId) : config.operatorConnections?.active.model;
    if (!model || !config.host.config.l0RequiresDisclosure) return null;
    const scopeId = config.host.config.defaultScopeId ?? "scope:default";
    const domain = config.host.config.defaultMemoryDomain ?? "default";
    const { provider, modelId, baseUrl } = model;
    const target = { principalId, scopeId, provider, modelId, baseUrl };
    const grants = listDestinationDisclosureGrants(config.host.govDb, { ...target, slotName: "router" });
    const snapshot = freezeDomainL0Snapshot(config.host.govDb, { principalId, scopeId, domain, now: nowFn() });
    const additional = stageThree && hasActiveScopeAccess(config.host.govDb, scopeId, principalId)
      ? (config.host.govDb.prepare(`
          SELECT * FROM memory_notes WHERE principal_id = ? AND scope_id = ? AND tier IN ('L1', 'L2')
            AND deleted_at IS NULL AND quarantined = 0 AND (expires_at IS NULL OR expires_at > ?)
          ORDER BY created_at DESC LIMIT 100
        `).all(principalId, scopeId, nowFn()) as unknown as MemoryNoteRow[])
        .filter((note) => isNoteAccessible(config.host.govDb, note, { principalId, scopeId, now: nowFn() }))
        .map((note) => ({ noteId: note.note_id, title: note.title, version: note.version, contentDigest: note.content_digest, tier: note.tier }))
      : [];
    const notes = [...snapshot.notes.map((note) => ({ ...note, tier: "L0" })), ...additional].map((note) => {
      const sourceId = memoryModelSourceId(note.noteId, note.version);
      const grant = grants.find((row) => row.source_type === "memory" && row.source_id === sourceId &&
        row.provider === provider && row.model_id === modelId && row.base_url === baseUrl && row.slot_name === "*");
      const authorized = grants.some((row) => matchesMemoryDisclosureGrant(row, `memory:${note.noteId}`, `v${note.version}`));
      const confirmation = sha256Hex(JSON.stringify({ ...target, sourceId, content: note.contentDigest }));
      return { noteId: note.noteId, title: note.title, version: note.version, tier: note.tier, authorized, confirmation, sourceId, grant };
    });
    return { target, notes };
  };

  app.get("/api/memory/model-context", (c) => {
    const session = c.get("authSession");
    const context = memoryDisclosureContext(session.principalId);
    if (!context) return c.json({ available: false });
    const { provider, modelId, baseUrl, scopeId } = context.target;
    const canManage = canManageSettings(session.principalId);
    c.header("cache-control", "no-store");
    return c.json({
      available: true, provider, modelId, baseUrl, scopeId, canManage,
      notes: context.notes.map(({ noteId, title, version, tier, authorized, confirmation, grant }) => ({
        noteId, title, version, tier, authorized,
        ...(canManage ? { confirmation, managedGrant: Boolean(grant) } : {}),
      })),
    });
  });

  app.put("/api/memory/model-context/:noteId", checkOperatorSettings, bodyLimit({ maxSize: 2048 }), async (c) => {
    const context = memoryDisclosureContext(c.get("authSession").principalId);
    const note = context?.notes.find((entry) => entry.noteId === c.req.param("noteId"));
    if (!context || !note) return c.json({ ok: false, error: "memory_unavailable" }, 404);
    const input = await c.req.json<{ authorized?: boolean; confirmation?: string }>().catch(() => null);
    if (!input || typeof input.authorized !== "boolean" || input.confirmation !== note.confirmation) {
      return c.json({ ok: false, error: "memory_confirmation_required" }, 409);
    }
    // Re-resolve after parsing the body to guard against concurrency, expiry and source changes.
    const current = memoryDisclosureContext(c.get("authSession").principalId);
    const entry = current?.notes.find((item) => item.confirmation === note.confirmation);
    if (!current || !entry) return c.json({ ok: false, error: "memory_confirmation_required" }, 409);
    const now = nowFn();
    if (input.authorized && !entry.grant) {
      grantModelDisclosure(config.host.govDb, { ...current.target, sourceType: "memory", sourceId: entry.sourceId, slotName: "*", now });
    } else if (!input.authorized && entry.grant) {
      revokeModelDisclosureGrant(config.host.govDb, { grantId: entry.grant.grant_id, now, reason: "operator_revoked_memory_disclosure" });
    }
    return c.json({ ok: true });
  });

  app.get("/api/memory/events", (c) => {
    if (!stageThreeMemory) return c.json({ error: "stage3_required" }, 404);
    const session = c.get("authSession");
    const scopeId = c.req.query("scopeId") ?? memoryScope;
    const runtimeEpoch = config.host.runtimeEpoch;
    if (!hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId)) {
      return c.json({ error: "memory_forbidden" }, 403);
    }
    return streamSSE(c, async (stream) => {
      let previous = "";
      while (!closingMemoryStreams && !stream.aborted && config.host.runtimeEpoch === runtimeEpoch) {
        const now = nowFn();
        const live = config.host.govDb.prepare("SELECT 1 FROM sessions WHERE token_digest = ? AND revoked_at IS NULL AND expires_at > ?")
          .get(session.tokenDigest, now);
        if (!live || !hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId)) break;
        const review = memoryConsole(config.host, session.principalId, scopeId, now).review();
        const digest = sha256Hex(JSON.stringify(review));
        if (digest !== previous) {
          await stream.writeSSE({ event: "memory_changed", data: "{}" });
          previous = digest;
        }
        await stream.sleep(1000);
      }
    });
  });

  app.post("/api/memory", bodyLimit({ maxSize: 64_000 }), async (c) => {
    if (!stageThreeMemory) return c.json({ ok: false, error: "stage3_required" }, 404);
    const body: unknown = await c.req.json().catch(() => null);
    const scope = body && typeof body === "object" && "scopeId" in body ? body.scopeId : memoryScope;
    if (typeof scope !== "string") return c.json({ ok: false, error: "invalid_memory_scope" }, 400);
    const principalId = c.get("authSession").principalId;
    if (!hasActiveScopeAccess(config.host.govDb, scope, principalId)) return c.json({ ok: false, error: "memory_forbidden" }, 403);
    try {
      const receipt = memoryConsole(config.host, principalId, scope, nowFn()).write(body);
      await projectionHub.notifyAllActive("memory_saved");
      return c.json({ ok: true, ...receipt });
    } catch (error) {
      if (!(error instanceof MemoryWriteError)) throw error;
      return c.json({ ok: false, error: error.message }, error.status);
    }
  });

  app.post("/api/memory/dreaming/suggestions/:id/decide", bodyLimit({ maxSize: 2048 }), async (c) => {
    if (!stageThreeMemory) return c.json({ ok: false, error: "stage3_required" }, 404);
    const body = await c.req.json<{ action?: unknown; revision?: unknown; scopeId?: unknown }>().catch(() => null);
    const scope = body?.scopeId ?? memoryScope;
    if (!body || (body.action !== "accept" && body.action !== "ignore") || typeof body.revision !== "string" ||
        typeof scope !== "string") return c.json({ ok: false, error: "invalid_dreaming_decision" }, 400);
    try {
      const decision = memoryConsole(config.host, c.get("authSession").principalId, scope, nowFn())
        .decide(c.req.param("id"), body.action, body.revision);
      await projectionHub.notifyAllActive("dreaming_decided");
      return c.json({ ok: true, ...decision });
    } catch (error) {
      if (!(error instanceof MemoryWriteError)) throw error;
      return c.json({ ok: false, error: error.message }, error.status);
    }
  });

  app.post("/api/memory/:noteId/restore", bodyLimit({ maxSize: 2048 }), async (c) => {
    if (!stageThreeMemory) return c.json({ ok: false, error: "stage3_required" }, 404);
    const body = await c.req.json<{ scopeId?: unknown; version?: unknown }>().catch(() => null);
    if (!body || typeof body.scopeId !== "string" || typeof body.version !== "number" ||
        !Number.isSafeInteger(body.version) || body.version < 1) return c.json({ ok: false, error: "invalid_memory" }, 400);
    try {
      memoryConsole(config.host, c.get("authSession").principalId, body.scopeId, nowFn()).restore(c.req.param("noteId"), body.version);
      await projectionHub.notifyAllActive("memory_restored");
      return c.json({ ok: true });
    } catch (error) {
      if (!(error instanceof MemoryWriteError)) throw error;
      return c.json({ ok: false, error: error.message }, error.status);
    }
  });

  app.get("/api/memory", (c) => {
    const session = c.get("authSession");
    const query = (c.req.query("q") ?? "").trim();
    const domain = c.req.query("domain") ?? config.host.config.defaultMemoryDomain ?? "default";
    const scopeId = c.req.query("scopeId") ?? config.host.config.defaultScopeId ?? "scope:default";
    const now = nowFn();
    if (stageThreeMemory && !hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId)) {
      return c.json({ ok: false, error: "memory_forbidden" }, 403);
    }
    const review = stageThreeMemory ? memoryConsole(config.host, session.principalId, scopeId, now).review() : undefined;

    const l0 = freezeDomainL0Snapshot(config.host.govDb, {
      principalId: session.principalId,
      scopeId,
      domain,
      now,
    });

    let notes: Array<{
      noteId: string;
      domain: string;
      tier: string;
      title: string;
      body: string;
      version: number;
      contentDigest: string;
      createdAt: number;
    }> = [];

    if (query.length > 0) {
      const rec = recallMemory(config.host.govDb, {
        principalId: session.principalId,
        scopeId,
        domain: c.req.query("domain") ? domain : undefined,
        query,
        maxHops: 2,
        now,
      });
      if (rec.ok) {
        notes = rec.items.map((item) => ({
          noteId: item.noteId,
          domain: item.domain,
          tier: item.tier,
          title: item.title,
          body: item.body,
          version: item.version,
          contentDigest: item.contentDigest,
          createdAt: now,
        }));
      }
    } else {
      const rawRows = config.host.govDb
        .prepare(
          `SELECT * FROM memory_notes
            WHERE principal_id = ? AND scope_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND quarantined = 0
              AND (expires_at IS NULL OR expires_at > ?)
            ORDER BY created_at DESC
            LIMIT 100`,
        )
        .all(session.principalId, scopeId, now) as unknown as MemoryNoteRow[];
      notes = rawRows.filter((n) => {
        if (!stageThreeMemory && !n.note_id.startsWith("dream:")) return true;
        return hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId) &&
          isNoteAccessible(config.host.govDb, n, { principalId: session.principalId, scopeId, now });
      }).map((n) => ({
        noteId: n.note_id,
        domain: n.domain,
        tier: n.tier,
        title: n.title,
        body: n.body,
        version: n.version,
        contentDigest: n.content_digest,
        createdAt: n.created_at,
      }));
    }

    const tombstones = config.host.govDb
      .prepare(
        `SELECT t.note_id, t.deleted_at, t.reason, n.title, n.domain
           FROM memory_tombstones t
           LEFT JOIN memory_notes n ON n.note_id = t.note_id
          WHERE ${stageThreeMemory ? "n.principal_id = ? AND n.scope_id = ?" : "n.principal_id = ? OR n.principal_id IS NULL"}
          ORDER BY t.deleted_at DESC
          LIMIT 50`,
      )
      .all(...(stageThreeMemory ? [session.principalId, scopeId] : [session.principalId])) as Array<{
      note_id: string;
      deleted_at: number;
      reason: string;
      title: string | null;
      domain: string | null;
    }>;

    return c.json({
      ok: true,
      ...(review ? { review, scopeId } : {}),
      l0Snapshot: {
        domain: l0.domain,
        noteCount: l0.notes.length,
        budgetStatus: l0.budgetStatus,
        renderedText: l0.renderedText,
        snapshotDigest: sha256Hex(l0.renderedText),
      },
      notes,
      tombstones: tombstones.map((t) => ({
        noteId: t.note_id,
        title: t.title ?? t.note_id,
        domain: t.domain ?? "unknown",
        deletedAt: t.deleted_at,
        reason: t.reason,
        ftsCleaned: !Boolean(
          config.host.govDb.prepare("SELECT 1 AS ok FROM memory_notes_fts WHERE note_id = ?").get(t.note_id),
        ),
      })),
    });
  });

  app.post("/api/memory/:noteId/forget", async (c) => {
    const session = c.get("authSession");
    const noteId = c.req.param("noteId");
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    const existing = config.host.govDb
      .prepare("SELECT note_id, principal_id, deleted_at, scope_id FROM memory_notes WHERE note_id = ?")
      .get(noteId) as { note_id: string; principal_id: string; deleted_at: number | null; scope_id: string } | undefined;
    if (!existing) {
      return c.json({ ok: false, error: "memory_note_not_found" }, 404);
    }
    if (existing.principal_id !== session.principalId ||
        (stageThreeMemory && !hasActiveScopeAccess(config.host.govDb, existing.scope_id, session.principalId))) {
      return c.json({ ok: false, error: "forbidden" }, 403);
    }
    const now = nowFn();
    deleteMemoryNoteWithTombstone(config.host.govDb, {
      noteId,
      reason: body.reason ?? "user_forgotten_in_console",
      now,
    });
    const tombstone = config.host.govDb
      .prepare("SELECT * FROM memory_tombstones WHERE note_id = ?")
      .get(noteId) as { note_id: string; deleted_at: number; reason: string } | undefined;
    const ftsRemaining = config.host.govDb
      .prepare("SELECT count(*) AS n FROM memory_notes_fts WHERE note_id = ?")
      .get(noteId) as { n: number };
    await projectionHub.notifyAllActive("memory_forgotten");
    return c.json({
      ok: true,
      noteId,
      tombstoneRecorded: Boolean(tombstone),
      deletedAt: tombstone?.deleted_at ?? now,
      ftsCleaned: ftsRemaining.n === 0,
      receipt: `tombstone:${noteId}@${tombstone?.deleted_at ?? now}`,
    });
  });

  // S2-P1-4: Aggregate daily settled/charged-bound/held totals strictly across ALL rows of the current chargeDay
  // (day_account), then query recent historical rows separately with LIMIT 100!
  app.get("/api/budget/summary", (c) => {
    const zone = config.host.config.zone ?? DEFAULT_TIME_ZONE;
    const today = formatChargeDay(nowFn(), zone);
    const activeEpoch = config.host.runtimeEpoch;
    const stageThree = config.host.config.egressPolicy?.stage === 3;
    const principalId = c.get("authSession").principalId;
    const accounts = config.host.govDb
      .prepare("SELECT * FROM budget_accounts ORDER BY kind ASC, account_id ASC")
      .all() as unknown as BudgetAccountRow[];
    const dayAccountId = dayAccountIdFor(today, zone);
    const dayIds = stageThree ? BUDGET_POOLS.map((pool) => dayAccountIdFor(today, zone, pool, principalId)) : [dayAccountId];
    const reservationOwner = stageThree ? `
      LEFT JOIN budget_pool_bindings b ON b.runtime_epoch = r.runtime_epoch AND b.owner_task_id = r.owner_task_id
      LEFT JOIN conversation_scopes cs ON cs.runtime_epoch = r.runtime_epoch AND cs.conversation_id = r.conversation_id
    ` : "";
    const ownReservation = stageThree ? " AND coalesce(b.principal_id, cs.principal_id) = ?" : "";
    const ownerArgs = stageThree ? [principalId] : [];
    const todayReservations = config.host.govDb
      .prepare(`SELECT r.* FROM budget_reservations r ${reservationOwner}
        WHERE r.day_account IN (${dayIds.map(() => "?").join(",")})${ownReservation}`)
      .all(...dayIds, ...ownerArgs) as unknown as BudgetReservationRow[];
    const reservations = config.host.govDb
      .prepare(`SELECT r.* FROM budget_reservations r ${reservationOwner} WHERE r.runtime_epoch = ?${ownReservation}
        ORDER BY r.reserved_at DESC LIMIT 100`)
      .all(activeEpoch, ...ownerArgs) as unknown as BudgetReservationRow[];

    const canViewSharedAccount = !stageThree || principalId === defaultPrincipalId;
    const dayAccount = canViewSharedAccount ? accounts.find((a) => a.account_id === dayAccountId) ?? null : null;
    const ownTaskAccounts = new Map(reservations.map(r => [r.task_account, r]));
    function taskLabel(account: string) {
      const row = ownTaskAccounts.get(account);
      if (!row) return "历史任务";
      const owner = row.owner_task_id;
      const kind = owner.startsWith("research:") ? "委托研究" : owner.startsWith("cognitive:radar:") ? "网页复查" :
        owner.startsWith("cognitive:") ? "资料整理" : row.purpose === "worker" ? "后台任务" :
        row.purpose === "compaction" ? "上下文压缩" : "对话";
      return kind + (/^\d+$/u.test(row.conversation_id) ? " #" + row.conversation_id : "") + " · " + row.charge_day;
    }
    const taskAccounts = accounts.filter((a) => a.kind === "TASK" && (!stageThree || ownTaskAccounts.has(a.account_id)));

    let settledMu = 0;
    let chargedBoundMu = 0;
    let chargedBoundCount = 0;
    let heldMu = 0;
    const byPurpose: Record<string, { count: number; chargedMu: number; heldMu: number; boundMu: number }> = {};

    for (const r of todayReservations) {
      if (r.day_account !== dayAccountId) continue;
      const bucket = byPurpose[r.purpose] ?? { count: 0, chargedMu: 0, heldMu: 0, boundMu: 0 };
      bucket.count++;
      if (r.state === "SETTLED") {
        settledMu += r.actual_mu ?? 0;
        bucket.chargedMu += r.actual_mu ?? 0;
      } else if (r.state === "CHARGED_BOUND") {
        chargedBoundMu += r.actual_mu ?? r.upper_mu;
        chargedBoundCount++;
        bucket.boundMu += r.actual_mu ?? r.upper_mu;
      } else if (r.state === "HELD") {
        heldMu += r.upper_mu;
        bucket.heldMu += r.upper_mu;
      }
      byPurpose[r.purpose] = bucket;
    }

    const poolTotals = stageThree ? BUDGET_POOLS.map((pool) => {
      const accountId = dayAccountIdFor(today, zone, pool, principalId);
      const account = accounts.find((candidate) => candidate.account_id === accountId);
      const rows = todayReservations.filter((row) => row.day_account === accountId);
      const totals = { settledMu: 0, heldMu: 0, chargedBoundMu: 0 };
      for (const row of rows) {
        if (row.state === "SETTLED") totals.settledMu += row.actual_mu ?? 0;
        if (row.state === "HELD") totals.heldMu += row.upper_mu;
        if (row.state === "CHARGED_BOUND") totals.chargedBoundMu += row.actual_mu ?? row.upper_mu;
      }
      return {
        pool,
        ...totals,
        promptCache: summarizePromptCache(rows),
        limitMu: pool === "prod" && !canViewSharedAccount ? null : account?.limit_mu ?? config.host.config.defaultDayLimitMu ?? 5_000_000,
        availableMu: pool === "prod" && !canViewSharedAccount ? null :
          account ? availableMu(account) : config.host.config.defaultDayLimitMu ?? 5_000_000,
      };
    }) : undefined;
    return c.json({
      ok: true,
      zone,
      poolTotals,
      promptCache: summarizePromptCache(todayReservations),
      lowCacheCost: summarizeLowCacheCost(todayReservations),
      chargeDay: today,
      runtimeEpoch: activeEpoch,
      dayAccount: dayAccount
        ? {
            accountId: dayAccount.account_id,
            limitMu: dayAccount.limit_mu,
            heldMu: dayAccount.held_mu,
            chargedMu: dayAccount.charged_mu,
            availableMu: availableMu(dayAccount),
            frozen: dayAccount.frozen === 1,
          }
        : {
            accountId: dayAccountId,
            limitMu: config.host.config.defaultDayLimitMu ?? 5_000_000,
            heldMu: 0,
            chargedMu: 0,
            availableMu: config.host.config.defaultDayLimitMu ?? 5_000_000,
            frozen: false,
          },
      taskAccounts: taskAccounts.map((a) => ({
        accountId: a.account_id, label: taskLabel(a.account_id),
        limitMu: a.limit_mu,
        heldMu: a.held_mu,
        chargedMu: a.charged_mu,
        availableMu: availableMu(a),
        frozen: a.frozen === 1,
      })),
      totals: {
        settledMu,
        chargedBoundMu,
        chargedBoundCount,
        heldMu,
        byPurpose,
      },
      reservations: reservations.map((r) => ({
        requestId: r.request_id,
        conversationId: r.conversation_id,
        ownerTaskId: r.owner_task_id,
        purpose: r.purpose,
        chargeDay: r.charge_day,
        upperMu: r.upper_mu,
        actualMu: r.actual_mu,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        cacheReadTokens: r.cache_read_tokens,
        cacheWriteTokens: r.cache_write_tokens,
        state: r.state,
        reservedAt: r.reserved_at,
      })),
    });
  });

  // V05: Principal-, epoch-, and conversation-scoped SSE with cursor continuity & Last-Event-ID
  app.get("/api/conversations/:id/events", async (c) => {
    const session = c.get("authSession");
    const convIdStr = c.req.param("id");
    const requestedEpoch = c.req.query("epoch");
    const targetEpoch =
      requestedEpoch && requestedEpoch.trim().length > 0 ? requestedEpoch.trim() : config.host.runtimeEpoch;
    const cursorRaw = c.req.header("last-event-id") ?? c.req.query("cursor") ?? null;

    if (!verifyConversationAccess(targetEpoch, convIdStr, session.principalId)) {
      return c.json({ error: "forbidden_or_not_found" }, 403);
    }

    const subRes = await projectionHub.openSubscription({
      tokenDigest: session.tokenDigest,
      principalId: session.principalId,
      runtimeEpoch: targetEpoch,
      conversationId: convIdStr,
      cursorRaw,
    });

    if (!subRes.ok) {
      if (subRes.resyncReason === "forbidden_or_not_found") {
        return c.json({ error: "forbidden_or_not_found" }, 403);
      }
      return streamSSE(c, async (stream) => {
        await stream.writeSSE({
          event: "resync",
          data: JSON.stringify({
            reason: subRes.resyncReason,
            streamInstanceId: subRes.streamInstanceId ?? null,
            currentSeq: subRes.currentSeq ?? null,
          }),
        });
      });
    }

    const { subscriber, unsubscribe, revocationWatermark: initialSourceRevokeWatermark } = subRes;
    if (closingWeb) {
      unsubscribe();
      return c.json({ error: "host_restarting" }, 503);
    }
    const convScopeRow = config.host.govDb
      .prepare("SELECT scope_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?")
      .get(targetEpoch, convIdStr) as { scope_id: string } | undefined;
    const streamScopeId = convScopeRow?.scope_id ?? "scope:default";

    const isSessionAndAclStillValid = (): boolean => {
      const stillValid = config.host.govDb
        .prepare("SELECT revoked_at, expires_at FROM sessions WHERE token_digest = ?")
        .get(session.tokenDigest) as { revoked_at: number | null; expires_at: number } | undefined;
      if (!stillValid || stillValid.revoked_at !== null || nowFn() >= stillValid.expires_at) {
        return false;
      }
      return verifyConversationAccess(targetEpoch, convIdStr, session.principalId);
    };

    const visibleMemorySources = new Set<string>();
    const hasMemorySourceBecomeUnavailable = (): boolean => {
      const sources = listConversationSources(config.host.govDb, targetEpoch, convIdStr);
      for (const source of sources) {
        if (source.source_type !== "memory") continue;
        const check = checkRecordedSourceReadStillAuthorized(config.host.govDb, {
          principalId: session.principalId, scopeId: streamScopeId, source, now: nowFn(),
        });
        if (check.ok) visibleMemorySources.add(source.record_id);
        else if (visibleMemorySources.has(source.record_id)) return true;
      }
      return false;
    };
    hasMemorySourceBecomeUnavailable();
    const hasSourceBeenRevokedSinceOpen = (): boolean => {
      const curWatermark = getSourceReadRevocationWatermark(
        config.host.govDb,
        session.principalId,
        streamScopeId,
      );
      return curWatermark !== initialSourceRevokeWatermark || hasMemorySourceBecomeUnavailable();
    };

    return streamSSE(c, async (stream) => {
      stream.onAbort(() => {
        unsubscribe();
      });
      try {
        for (;;) {
          if (closingWeb) break;
          if (!isSessionAndAclStillValid()) {
            break;
          }
          if (hasSourceBeenRevokedSinceOpen()) {
            // W2-S2: Immediately terminate old stream with 0 restricted business frames and invalidate cached projection!
            subscriber.queue.length = 0;
            projectionHub.invalidateConversation(
              { principalId: session.principalId, runtimeEpoch: targetEpoch, conversationId: convIdStr },
              "source_read_revoked",
            );
            await stream.writeSSE({
              event: "resync",
              data: JSON.stringify({ reason: "source_read_revoked" }),
            });
            return;
          }
          while (subscriber.queue.length > 0) {
            if (!isSessionAndAclStillValid()) {
              subscriber.queue.length = 0;
              return;
            }
            if (hasSourceBeenRevokedSinceOpen()) {
              subscriber.queue.length = 0;
              projectionHub.invalidateConversation(
                { principalId: session.principalId, runtimeEpoch: targetEpoch, conversationId: convIdStr },
                "source_read_revoked",
              );
              await stream.writeSSE({
                event: "resync",
                data: JSON.stringify({ reason: "source_read_revoked" }),
              });
              return;
            }
            const frame = subscriber.queue.shift()!;
            await stream.writeSSE({
              event: frame.event,
              ...(frame.id ? { id: frame.id } : {}),
              data: frame.data,
            });
            if (frame.event === "resync") {
              return;
            }
          }
          if (subscriber.closed) break;
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 100);
            subscriber.wake = () => {
              clearTimeout(t);
              subscriber.wake = null;
              resolve();
            };
          });
        }
      } finally {
        unsubscribe();
      }
    });
  });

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
