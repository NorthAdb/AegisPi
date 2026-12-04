import { copyFileSync, mkdirSync, mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels, type Api, type Model } from "@earendil-works/pi-ai";
import {
  AgentDoc,
  ConversationBusy,
  createRegistry,
  Harness,
  LiveDoc,
  ProviderDoc,
  UserEntry,
  type CompactionResult,
  type Conversation,
  type ConversationId,
  type Cursor,
  type EntryId,
  type Harness as HarnessInstance,
  type HarnessInspection,
  type SubmissionId,
  type TaskId,
} from "@earendil-works/pi-durable";
import { createToolSearchExtension, createToolSearchTool } from "@earendil-works/pi-durable/tool-search";
import { openNodeSqliteDatabase, openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import {
  ensureScope,
  expireOverdueApprovals,
  isPrincipalAuthorizedForScope,
  registerConversationScope,
  type ScopeRow,
} from "../governance/approvals.ts";
import {
  chatCommandUiStatusLabel,
  listUnreconciledChatCommands,
  markChatCommandPendingReconcile,
  recordChatCommandAdmitted,
  registerOrLookupChatCommand,
  type ChatCommandRow,
  type ChatCommandStatus,
} from "../governance/chat-commands.ts";
import {
  availableMu,
  chargeBoundExpiredReservations,
  dayAccountIdFor,
  DEFAULT_DAY_LIMIT_MU,
  DEFAULT_TASK_LIMIT_MU,
  DEFAULT_TIME_ZONE,
  ensureBudgetAccount,
  formatChargeDay,
  getBudgetAccount,
  getBudgetPoolBinding,
  taskAccountIdFor,
  correctChargedBoundReservation,
  getPersistedBudgetBinding,
  listPersistedBudgetBindings,
  persistBudgetTaskBinding,
  type BudgetPurpose,
} from "../governance/budget.ts";
import { canonicalJson, mintId, sha256Hex } from "../governance/canonical.ts";
import {
  assertModelUrlForStage,
  hasStageTwoCapabilities,
  synchronizeConsoleTokenFingerprints,
  assertSmtpHostForStage,
  type HostCredentialVault,
  type StageEgressPolicy,
} from "../governance/credentials.ts";
import {
  isStrictPlainTextEmailRequired,
  upgradeStage2ScopeAllowedTools,
  validateEmailRecipientsAllowlist,
  type GithubWriteAllowlistEntry,
} from "../governance/rules.ts";
import { ShadowReplay, type ShadowCheckpoint, type ShadowRecording } from "./shadow-replay.ts";
import { hasProductionConversation, isShadowConversation } from "../governance/conversation-authority.ts";
import {
  advanceConversationIndex, changeConversationMetadata, findConversationMatches, getConversationMetadata,
  normalizeConversationSearch, purgeConversationSearch,
} from "../governance/conversation-metadata.ts";
import {
  conversationMarkdown, defaultConversationTitle, readTranscriptEntries, RESTRICTED_CONVERSATION_TEXT, sanitizeConversationText,
} from "./conversation-transcript.ts";
import { checkSandboxDowngrade, SandboxJobService, sandboxInstallationId, type SandboxTemplate } from "../capabilities/sandbox/index.ts";
import { createWatchdog, parseWatchdogVerdict } from "./watchdog.ts";
import { BackgroundWorkers, listBackgroundWorkerReceipts, WORKER_MAX_TURNS } from "./background-workers.ts";
import { CREDENTIAL_REDACTION, scanBufferInMemory } from "../governance/leak-scanner.ts";
import { scanMemoryText } from "../governance/scanner.ts";
import type { openWebSearch } from "../capabilities/web/search.ts";
import type { WebHttpFixture } from "../capabilities/web/http.ts";
import {
  ATTACHMENT_ID, containsAttachmentReference, ConversationAttachments, encodeAttachmentReferences, publicAttachment,
  readAttachmentReferences, type AttachmentTarget,
} from "../capabilities/attachments/store.ts";
import { AttachmentError } from "../capabilities/attachments/images.ts";
import { estimateConversationTokens, formatHandoff, HANDOFF_SYSTEM_PROMPT } from "./conversation-handoff.ts";
import { attachmentBelongsTo, attachmentDestination, hydrateAttachmentInputs } from "./conversation-attachments.ts";
import { ensureDefaultStage2Skills } from "../capabilities/skills/store.ts";
import { candidateDraftRequest, editSkillCandidate, SkillCandidateError } from "../capabilities/skills/candidates.ts";
import { DREAMING_SUMMARY_PROMPT, DreamingPoller, recoverDreamingReservations, validateDreamingSummary, type DreamingSummaryRequest, type QuietHours } from "../capabilities/memory/dreaming.ts";
import { hasActiveScopeAccess, hasConversationAccess } from "../governance/access.ts";
import { recordRoutineTriggerCompletion, RoutinePoller } from "../capabilities/timers/routines.ts";
import { TodoReminderPoller } from "../capabilities/timers/todo-reminders.ts";
import {
  expireOverdueBusinessDecisions,
  listPendingDecisionOutboxItems,
  recordDecisionOutboxOutcome,
} from "../governance/decisions.ts";
import { openGovernanceDb, withImmediateTx, writeAuditEvent, type GovDbPragmas } from "../governance/db.ts";
import { bindConversationRunTask, bindWorkerConversationToRun, conversationRunId, finishConversationRun, getConversationRunForTask } from "../governance/runs.ts";
import {
  quarantineReadyEffect,
  recoverSubmittingEffectsToUnknown,
} from "../governance/effects.ts";
import { acquireDataDirLock, type InstanceLockHandle } from "../governance/lock.ts";
import {
  advancePairedManifest,
  ensureActiveEpochAndManifest,
  getPairedManifest,
  isolateAndRotateEpoch,
  verifyPairedTraceManifest,
  type PairedCheckResult,
} from "../governance/recovery.ts";
import {
  listPendingOutboxItems,
  recordOutboxDeliveryOutcome,
  type DuplicateCheckOutcome,
  type SdkSignalOutcome,
} from "../governance/signal-outbox.ts";
import {
  AEGIS_POLICY_EXTENSION_NAME,
  AegisApprovalSignal,
  AegisDecisionSignal,
  createAegisPolicyExtension,
  createCustomMcpExtension,
  type ManagedWorkspaceWriteHandler,
} from "./extensions/aegis-policy.ts";
import { createToolImageProcessor, installToolImageBoundary } from "./extensions/tool-images.ts";
import { createAegisContextExtension, MODEL_PROBE_SCOPE_PREFIX } from "./extensions/aegis-context.ts";
import type { ImapEndpointConfig } from "../capabilities/mail/imap-client.ts";
import type { ManagedWorkspaceImporter } from "../capabilities/workspace/importer.ts";
import {
  getWorkerExecutionRoot,
  findRelatedConversationIdsByOwnerTask,
  getSourceReadRevocationWatermark,
  checkConversationModelDisclosure,
  inheritConversationSources,
  grantSourceRead,
  listWorkerExecutionRoots,
  memorySourceVersionIsCurrent,
  onSourceReadGrantRevoked,
  persistWorkerExecutionRoot,
  recordConversationSource,
  requireStoredMemorySources,
  verifyAllConversationSourcesReadAuthorized,
} from "../governance/policy.ts";
import type { GitHubMcpBridge } from "./mcp-bridge.ts";
import { CustomMcpError, CustomMcpRegistry, isCustomMcpToolName } from "./custom-mcp-registry.ts";
import {
  createHostModelsEgress,
  allowedModelImages,
  estimateModelSlotMaximumMu,
  type HostModelsController,
  type ModelSlotConfig,
  operatorThinkingLevels,
  type ResolvedBudgetOwner,
} from "./models.ts";
import type { EmailSubmissionPayload, SmtpEndpointConfig } from "./submitter.ts";
import { HostPhaseTelemetry, type PhaseAttribution } from "./telemetry.ts";
import { createRoutinePrecheck } from "./routine-precheck.ts";
import { CODE_MODE_BUILTIN_READS, CODEMODE_TOOL_NAME, createReadOnlyCodeMode } from "./code-mode.ts";

export type HostHealthState = "RECOVERING" | "READY" | "NEEDS_ATTENTION" | "STOPPED";

type CandidateSummaryRequest = {
  principalId: string; scopeId: string; conversationId: string; candidateId: string; payload: string;
};

export interface AegisHostConfig {
  codeModeEnabled?: boolean;
  /** Retain provider affinity when a user branch inherits exactly the current agent configuration. */
  reuseForkProviderSession?: boolean;
  dataDir: string;
  vault: HostCredentialVault;
  modelSlots: ModelSlotConfig[];
  followActiveModelSlots?: boolean;
  smtpConfig: SmtpEndpointConfig;
  egressPolicy?: StageEgressPolicy;
  consoleCredentials?: ReadonlyMap<string, string>;
  workspaceReadRoot?: string;
  workspaceReadPaths?: readonly string[];
  webSearch?: ReturnType<typeof openWebSearch>;
  webFetchFixture?: WebHttpFixture;
  stageThreeSandbox?: { managedAcquisition: boolean; templates: SandboxTemplate[] };
  stageThreeSandboxFixture?: ConstructorParameters<typeof SandboxJobService>[0]["fixture"];
  onShadowCheckpoint?: ShadowCheckpoint;
  watchdogFixture?: { disabled?: boolean; checkpoint?: Parameters<typeof createWatchdog>[0]["checkpoint"] };
  watchdogClassifier?: boolean;
  onBackgroundWorkerCheckpoint?: (phase: "before_dispatch" | "before_report" | "after_report_commit", taskId: string) => void | Promise<void>;
  strictPlainTextEmail?: boolean;
  githubWriteAllowlist?: GithubWriteAllowlistEntry[];
  skillsEnabled?: boolean;
  routinesEnabled?: boolean;
  routinePollIntervalMs?: number;
  todoReminderPollIntervalMs?: number;
  skillScriptRunner?: (params: {
    skillId: string;
    scriptId: string;
    scriptSha256: string;
    sourceCode: string;
    inputJson: string;
    conversationId: string;
    principalId: string;
    scopeId: string;
  }) => Promise<{ ok: boolean; code: string; output: string; error?: string }>;
  defaultPrincipalId?: string;
  defaultScopeId?: string;
  defaultMemoryDomain?: string;
  dreamingQuietHours?: QuietHours;
  dreamingSummary?: { nightlyLimitMu: number };
  dreamingStaleDays?: number;
  skillDrafting?: boolean;
  onDreamingReserved?: () => void;
  l0RequiresDisclosure?: boolean;
  allowedEmailTargets?: string[];
  /** S2-P0-1: Explicit host-bound SMTP recipient allowlist (mandatory with zero '*' for non-loopback SMTP). */
  allowedEmailRecipients?: string[];
  imapEndpoint?: ImapEndpointConfig | (() => ImapEndpointConfig | null);
  githubMcpBridge?: GitHubMcpBridge | (() => GitHubMcpBridge | null);
  githubWriteMcpBridge?: () => GitHubMcpBridge | null;
  workspaceWriteHandler?: ManagedWorkspaceWriteHandler;
  /** W2-S3: Optional managed workspace importer for startup Step 5c receipt-loss reconciliation. */
  managedWorkspaceImporter?: ManagedWorkspaceImporter;
  /** W2-S1: Async hook executed AFTER govDb/host initialization and STRICTLY BEFORE harness.resume() releases scheduling. */
  beforeResume?: (host: AegisHostRuntime) => Promise<void> | void;
  approvalTtlMs?: number;
  now?: () => number;
  zone?: string;
  defaultTaskLimitMu?: number;
  defaultDayLimitMu?: number;
  settleTimeoutMs?: number;
  durableRetryEnabled?: boolean;
  durableMaxRetries?: number;
  durableBaseDelayMs?: number;
  compactionKeepRecentTokens?: number;
  compactionReserveTokens?: number;
  /** Test seams for F02 startup self-check verification */
  faultInjectMissingPolicyHook?: boolean;
  faultInjectMissingModelsWrapper?: boolean;
  /** Test seam: pause outbox delivery after startup (e.g. E02/E03/E04) */
  pauseOutboxDelivery?: boolean;
  /** Test seam for E01 */
  onBeforeToolAfterProposal?: (info: {
    proposalId: string;
    approvalId: string;
    signalKey: string;
    conversationId: string;
    toolTaskId: string;
    callId: string;
  }) => void | Promise<void>;
  /** Test seam for E03: invoked after SDK signal returns and before recording outbox ACK */
  onAfterSignalBeforeAck?: (info: { approvalId: string; sdkResult: SdkSignalOutcome }) => void | Promise<void>;
  /** Test seam for UX-Next §3.2 Breakpoint 2: invoked after business decision SDK signal returns and before recording outbox ACK */
  onAfterDecisionSignalBeforeAck?: (info: { decisionId: string; sdkResult: SdkSignalOutcome }) => void | Promise<void>;
  /** Test seam for E05 */
  onAfterClaimBeforeTransport?: (effectId: string) => void | Promise<void>;
  /** Test seam for E08 */
  onBeforeClaim?: (effectId: string) => void | Promise<void>;
  /** Test seam for E10 */
  tamperFinalPayloadForTest?: (
    effectId: string,
    payload: EmailSubmissionPayload,
  ) => { payload: EmailSubmissionPayload; target?: string } | null;
  /** Test seam for B06 */
  shouldFailBeforeTransport?: (requestId: string, owner: ResolvedBudgetOwner) => string | null;
  /** Test seam for B07 */
  injectFaultAfterFirstAccount?: () => void;
  /** Optional observer for G2 transport proof */
  onTransportDispatch?: (info: { requestId: string; baseUrl: string; provider: string; modelId: string }) => void;
  /** Optional custom underlying fetch & per-hop observer for G2 redirect/egress tests */
  fetchImpl?: typeof globalThis.fetch;
  onHttpFetchAttempt?: (url: string) => void;
  onReservationRecorded?: (info: {
    requestId: string;
    ownerTaskId: string;
    conversationId: string;
    purpose: BudgetPurpose;
    upperMu: number;
    method: "streamSimple" | "completeSimple";
  }) => void;
  /** V04 deterministic test barriers */
  onAfterChatGovRegister?: (cmd: ChatCommandRow) => void | Promise<void>;
  onAfterPiAdmitBeforeGovReceipt?: (info: {
    commandId: string;
    piRequestId: string;
    submissionId: number;
    conversationId: string;
  }) => void | Promise<void>;
  onAfterChatGovReceiptBeforeHttp?: (info: {
    commandId: string;
    piRequestId: string;
    submissionId: number;
    conversationId: string;
  }) => void | Promise<void>;
  injectChatReconcileReadFailure?: (cmd: ChatCommandRow) => string | null;
}

interface OutboxDeliveryResult {
  approvalId: string;
  signalKey: string;
  sdkResult: string;
  duplicateCheck?: DuplicateCheckOutcome;
  action: string;
}

export interface ChatCommandReconcileReport {
  commandId: string;
  chatKey: string;
  conversationId: string;
  piRequestId: string;
  outcome: "admitted_backfilled" | "kept_registered" | "pending_reconcile";
  submissionId?: number | null;
  reason?: string;
}

export interface FileImportReconcileReport {
  importId: string;
  logicalKey: string;
  conversationId: string;
  targetRelPath: string;
  outcome: "reconciled_installed" | "pending_reconcile";
  installCount: number;
  diskRewritten: false;
}

export interface StartupReport {
  health: HostHealthState;
  runtimeEpoch: string;
  traceIdentity: string;
  govPragmas: GovDbPragmas;
  recoveredSubmittingToUnknown: string[];
  expiredApprovals: string[];
  chargedBoundReservations: string[];
  pairedCheck: PairedCheckResult;
  reconciledQuarantinedEffects: string[];
  reconciledChatCommands: ChatCommandReconcileReport[];
  reconciledFileImports: FileImportReconcileReport[];
  selfCheckErrors: string[];
  schedulingBeforeRelease: "paused" | "running" | "closing" | null;
}

export interface ConversationLiveChange {
  conversationId: string;
  kind: "pi_view" | "pi_task_graph" | "worker_completed" | "governance";
  detail?: Record<string, unknown>;
}

export interface ConversationLiveSummary {
  contextTokens?: number;
  messages: Array<{
    attachments?: ReturnType<typeof publicAttachment>[];
    attachmentRedacted?: boolean;
    role: string;
    content: unknown;
    entryId?: number;
    canBranch?: true;
    failed?: boolean;
    timestamp?: number;
    durationMs?: number;
    toolResult?: { callId: string; name: string; failed: boolean };
    usage?: { modelId: string; input: number; output: number; cacheRead: number; cacheWrite: number };
  }>;
  livePartial: { text: string; thinking?: string; attempt: number } | null;
  activeTools: Array<{ callId: string; name: string; status: string }>;
  foreground?: { running: boolean; canContinue: boolean; compacting?: boolean };
  workerTasks: Array<{
    workerConversationId: string;
    parentConversationId: string;
    ownerTaskId: string;
    status: "running" | "done" | "error";
    slotName: string;
    summary?: string;
    updatedAt: number;
  }>;
}

export interface SubmitChatCommandResult {
  ok: boolean;
  httpStatus: 200 | 202 | 400 | 403 | 404 | 409 | 503;
  code: string;
  message?: string;
  idempotentReplay?: boolean;
  commandId?: string;
  chatKey?: string;
  piRequestId?: string;
  submissionId?: number | null;
  status?: ChatCommandStatus;
  uiStatusLabel?: string;
  conversationId?: string;
  runtimeEpoch?: string;
}

type ConversationTarget = { principalId: string; runtimeEpoch: string; conversationId: string };
type ConversationActionResult = {
  status: 200 | 202 | 400 | 403 | 404 | 409 | 503;
  code: string;
  conversationId?: string;
  compactionTaskId?: number;
};

/**
 * Paginates through ALL committed entries of a conversation using cursor pagination
 * (never truncated at page 1 / 200 items), returning total entry count and any
 * aegis.lineage_anchor traceIdentity found.
 */
export async function checkpointPairedBackupTrace(tracePath: string): Promise<void> {
  // The SDK's database facade opens a connection without running storage migrations.
  const database = await openNodeSqliteDatabase(tracePath, { busyTimeoutMs: 0 });
  try {
    const result = await database.get<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)");
    if (result?.busy !== 0) throw new Error("Paired backup requires checkpointed databases.");
  } finally {
    await database.close();
  }
}

export async function inspectPairedBackupTraceIdentity(tracePath: string): Promise<string | null> {
  const scratch = mkdtempSync(path.join(tmpdir(), "aegis-trace-verification-"));
  const copiedTrace = path.join(scratch, "pi-durable.sqlite");
  let storage: Awaited<ReturnType<typeof openNodeSqliteStorage>> | undefined;
  let observer: HarnessInstance | undefined;
  try {
    copyFileSync(tracePath, copiedTrace);
    storage = await openNodeSqliteStorage(copiedTrace);
    observer = await Harness.open(storage, { readOnly: true, models: createModels(), registry: createRegistry() }, BACKGROUND_CONTEXT);
    const root = await observer.conversation(1 as ConversationId, BACKGROUND_CONTEXT);
    return root ? (await scanAllConversationEntries(root)).anchorTraceIdentity : null;
  } finally {
    try {
      if (observer) await observer.close(BACKGROUND_CONTEXT);
      else await storage?.close(BACKGROUND_CONTEXT);
    } finally {
      for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(copiedTrace + suffix, { force: true });
      rmdirSync(scratch);
    }
  }
}

async function scanAllConversationEntries(conv: Conversation): Promise<{
  totalCount: number;
  anchorTraceIdentity: string | null;
}> {
  let cursor: Cursor | undefined = undefined;
  let totalCount = 0;
  let anchorTraceIdentity: string | null = null;
  for (;;) {
    const page = await conv.entries({ order: "ascending" }, 200, cursor, BACKGROUND_CONTEXT);
    totalCount += page.items.length;
    for (const e of page.items) {
      if (e.kind === "aegis.lineage_anchor" && e.data && typeof e.data === "object") {
        const d = e.data as Record<string, unknown>;
        if (typeof d["traceIdentity"] === "string") {
          anchorTraceIdentity = d["traceIdentity"];
        }
      }
    }
    if (!page.next || page.items.length === 0) break;
    cursor = page.next;
  }
  return { totalCount, anchorTraceIdentity };
}

/**
 * Inspects Pi's persisted task memos to verify whether a previously delivered signal
 * under (signalName, key) matches the expected canonical JSON payload.
 */
function verifyDuplicateSignalValue(
  memos: Readonly<Record<string, unknown>> | undefined,
  signalName: string,
  deliveryKey: string,
  expectedPayload: Record<string, unknown>,
): DuplicateCheckOutcome {
  if (!memos) return "unverifiable";
  const memoKey = `pi.signal.${signalName}/${deliveryKey}`;
  const stored = memos[memoKey];
  if (!stored || typeof stored !== "object" || !("value" in stored)) {
    return "unverifiable";
  }
  const storedVal = (stored as { value: unknown }).value;
  try {
    return canonicalJson(storedVal) === canonicalJson(expectedPayload) ? "matched" : "conflict";
  } catch {
    return "unverifiable";
  }
}

export class AegisHostRuntime {
  readonly config: AegisHostConfig;
  readonly #attachments?: ConversationAttachments;
  readonly customMcp?: CustomMcpRegistry;
  readonly govDb: DatabaseSync;
  readonly harness: HarnessInstance;
  readonly telemetry: HostPhaseTelemetry;
  readonly modelsController: HostModelsController;
  #explicitThinkingOff = new Set<string>();
  readonly lock: InstanceLockHandle;
  readonly startupReport: StartupReport;
  readonly tracePath: string;
  readonly govPath: string;

  #health: HostHealthState;
  readonly #epochBox: { current: string };
  #outboxDeliveryEnabled: boolean;
  #maintenanceTimer: ReturnType<typeof setInterval> | null = null;
  #attachmentsSweepAt = 0;
  #background: BackgroundWorkers | undefined;
  #dreaming: DreamingPoller | undefined;
  #summarizeHandoff?: (target: ConversationTarget & { scopeId: string }, payload: string, requestKey: string, signal: AbortSignal) => Promise<string | null>;
  #draftCandidateSummary?: (req: CandidateSummaryRequest) => Promise<string>;
  readonly #draftingCandidates = new Map<string, Promise<string>>();
  #sandboxJobs: SandboxJobService | undefined;
  #workerSweepAt = 0;
  #schedulingReleased = false;
  #drainingOutbox: Promise<OutboxDeliveryResult[]> | undefined;
  #workerSweep: Promise<void> | undefined;
  #closing: Promise<void> | undefined;
  #closed = false;

  // Authoritative host task/conversation -> budget owner bindings (backed by budget_task_bindings in govDb)
  readonly #taskBudgetOwner = new Map<number, { ownerTaskId: string; purpose: BudgetPurpose; conversationId: string }>();
  readonly #conversationBudgetOwner = new Map<number, { ownerTaskId: string; purpose: BudgetPurpose }>();
  readonly #knownTaskConversation = new Map<number, number>();
  readonly #inFlightChatAdmissions = new Map<string, Promise<SubmitChatCommandResult>>();
  readonly #conversationActions = new Set<string>();
  readonly #conversationIndexing = new Map<string, Promise<void>>();
  readonly #changeListeners = new Set<(ev: ConversationLiveChange) => void>();
  readonly #workerTasksByParent: Map<
    string,
    Array<{
      workerConversationId: string;
      parentConversationId: string;
      ownerTaskId: string;
      status: "running" | "done" | "error";
      slotName: string;
      summary?: string;
      updatedAt: number;
    }>
  >;
  readonly #defaultPrincipalId: string;
  #shadow?: ShadowReplay;
  readonly #defaultScopeId: string;
  readonly #now: () => number;
  readonly #liveStreamOverlay: Map<string, { text: string; thinking?: string; attempt: number; firstTokenMs: number; updatedAt: number }>;
  readonly #lastStreamMetrics: Map<
    string,
    {
      firstTokenMs: number | null;
      totalMs: number;
      requestId: string;
      completedAt: number;
      stopReason?: string;
      errorCode?: string | null;
    }
  >;
  readonly #activeSkillLockKeyByConv: Map<string, string>;
  #routinePoller: RoutinePoller | null = null;
  #todoReminderPoller: TodoReminderPoller | null = null;
  #codeMode?: ReturnType<typeof createReadOnlyCodeMode>;
  readonly #todoReminderListeners = new Set<(principalId: string) => void>();

  private constructor(params: {
    config: AegisHostConfig;
    govDb: DatabaseSync;
    harness: HarnessInstance;
    telemetry: HostPhaseTelemetry;
    modelsController: HostModelsController;
    lock: InstanceLockHandle;
    startupReport: StartupReport;
    tracePath: string;
    govPath: string;
    epochBox: { current: string };
    taskBudgetOwner: Map<number, { ownerTaskId: string; purpose: BudgetPurpose; conversationId: string }>;
    conversationBudgetOwner: Map<number, { ownerTaskId: string; purpose: BudgetPurpose }>;
    knownTaskConversation: Map<number, number>;
    workerTasksByParent: Map<
      string,
      Array<{
        workerConversationId: string;
        parentConversationId: string;
        ownerTaskId: string;
        status: "running" | "done" | "error";
        slotName: string;
        summary?: string;
        updatedAt: number;
      }>
    >;
    changeListeners: Set<(ev: ConversationLiveChange) => void>;
    liveStreamOverlay: Map<string, { text: string; thinking?: string; attempt: number; firstTokenMs: number; updatedAt: number }>;
    attachments?: ConversationAttachments;
    customMcp?: CustomMcpRegistry;
    lastStreamMetrics: Map<
      string,
      {
        firstTokenMs: number | null;
        totalMs: number;
        requestId: string;
        completedAt: number;
        stopReason?: string;
        errorCode?: string | null;
      }
    >;
    activeSkillLockKeyByConv: Map<string, string>;
    now: () => number;
  }) {
    this.config = params.config;
    this.#attachments = params.attachments;
    this.customMcp = params.customMcp;
    this.govDb = params.govDb;
    this.harness = params.harness;
    this.telemetry = params.telemetry;
    this.modelsController = params.modelsController;
    this.lock = params.lock;
    this.startupReport = params.startupReport;
    this.tracePath = params.tracePath;
    this.govPath = params.govPath;
    this.#health = params.startupReport.health;
    this.#epochBox = params.epochBox;
    this.#outboxDeliveryEnabled = params.startupReport.health === "READY" && !params.config.pauseOutboxDelivery;
    this.#taskBudgetOwner = params.taskBudgetOwner;
    this.#conversationBudgetOwner = params.conversationBudgetOwner;
    this.#knownTaskConversation = params.knownTaskConversation;
    this.#workerTasksByParent = params.workerTasksByParent;
    this.#changeListeners = params.changeListeners;
    this.#liveStreamOverlay = params.liveStreamOverlay;
    this.#lastStreamMetrics = params.lastStreamMetrics;
    this.#activeSkillLockKeyByConv = params.activeSkillLockKeyByConv;
    this.#defaultPrincipalId = params.config.defaultPrincipalId ?? "owner";
    this.#defaultScopeId = params.config.defaultScopeId ?? "scope:default";
    this.#now = params.now;

  }

  get routinePoller(): RoutinePoller | null {
    return this.#routinePoller;
  }

  getLastStreamMetrics(conversationId: string): {
    firstTokenMs: number | null;
    totalMs: number;
    requestId: string;
    completedAt: number;
  } | null {
    return this.#lastStreamMetrics.get(conversationId) ?? null;
  }

  onTodoRemindersFired(listener: (principalId: string) => void): () => void {
    this.#todoReminderListeners.add(listener);
    return () => this.#todoReminderListeners.delete(listener);
  }

  onConversationChange(listener: (ev: ConversationLiveChange) => void): () => void {
    this.#changeListeners.add(listener);
    return () => {
      this.#changeListeners.delete(listener);
    };
  }

  emitConversationChange(ev: ConversationLiveChange): void {
    for (const fn of [...this.#changeListeners]) {
      try {
        fn(ev);
      } catch {
        // never break caller on listener error
      }
    }
  }

  get health(): HostHealthState {
    return this.#health;
  }

  get runtimeEpoch(): string {
    return this.#epochBox.current;
  }

  get isAcceptingCommands(): boolean {
    return this.#health === "READY" && this.#schedulingReleased && !this.#closed;
  }

  setOutboxDeliveryPaused(paused: boolean): void {
    this.#outboxDeliveryEnabled = !paused && this.#health === "READY";
    if (this.isAcceptingCommands && !this.#maintenanceTimer) {
      this.#startMaintenanceLoop();
    }
  }

  bindConversationBudgetOwner(
    conversationId: number,
    ownerTaskId: string,
    purpose: BudgetPurpose,
    opts?: { overwrite?: boolean },
  ): void {
    const overwrite = opts?.overwrite ?? false;
    if (!overwrite && this.#conversationBudgetOwner.has(conversationId)) {
      return;
    }
    this.#conversationBudgetOwner.set(conversationId, { ownerTaskId, purpose });
    persistBudgetTaskBinding(this.govDb, {
      runtimeEpoch: this.#epochBox.current,
      bindingKind: "CONVERSATION",
      bindingKey: String(conversationId),
      conversationId: String(conversationId),
      ownerTaskId,
      purpose,
      now: this.#now(),
      overwrite,
    });
  }

  bindPiTaskBudgetOwner(
    piTaskId: number,
    conversationId: number,
    ownerTaskId: string,
    purpose: BudgetPurpose,
    opts?: { overwrite?: boolean },
  ): void {
    const overwrite = opts?.overwrite ?? true;
    this.#taskBudgetOwner.set(piTaskId, {
      ownerTaskId,
      purpose,
      conversationId: String(conversationId),
    });
    this.#knownTaskConversation.set(piTaskId, conversationId);
    persistBudgetTaskBinding(this.govDb, {
      runtimeEpoch: this.#epochBox.current,
      bindingKind: "PI_TASK",
      bindingKey: String(piTaskId),
      conversationId: String(conversationId),
      ownerTaskId,
      purpose,
      now: this.#now(),
      overwrite,
    });
  }

  /**
   * Runs periodic timeout settlement (HELD -> CHARGED_BOUND) on the host clock.
   * Invoked both during startup Step 2 and continuously during runtime maintenance ticks.
   */
  runBudgetSettlementSweep(): string[] {
    if (this.#closed) return [];
    return chargeBoundExpiredReservations(this.govDb, { now: this.#now() });
  }

  /**
   * Host-level entry point to apply a trusted late provider bill to a CHARGED_BOUND reservation.
   */
  applyTrustedLateBill(params: {
    requestId: string;
    actualMu: number;
    billEventKey: string;
    evidenceRef: string;
    actorId: string;
  }) {
    return correctChargedBoundReservation(this.govDb, {
      requestId: params.requestId,
      actualMu: params.actualMu,
      billEventKey: params.billEventKey,
      evidenceRef: params.evidenceRef,
      actorId: params.actorId,
      now: this.#now(),
    });
  }

  /**
   * 6-Step Startup & Recovery Sequence (Taskbook 1 Section 2).
   */
  static async start(config: AegisHostConfig): Promise<AegisHostRuntime> {
    const egressPolicy: StageEgressPolicy = config.egressPolicy ?? { stage: 1 };
    if (hasStageTwoCapabilities(egressPolicy.stage) && config.strictPlainTextEmail === false) {
      throw new Error("strictPlainTextEmail cannot be disabled in Stage 2");
    }
    const effectiveStrictPlainTextEmail = isStrictPlainTextEmailRequired({
      stage: egressPolicy.stage,
      smtpHost: config.smtpConfig.host,
      strictPlainTextEmail: config.strictPlainTextEmail,
    });
    const effectiveConfig: AegisHostConfig = {
      ...config,
      strictPlainTextEmail: effectiveStrictPlainTextEmail,
    };
    const smtpTlsEnabled = config.smtpConfig.tlsMode === "direct_tls" || config.smtpConfig.tlsMode === "starttls";
    // Hard egress boundary check BEFORE opening any writable DB or lock
    assertSmtpHostForStage(config.smtpConfig.host, config.smtpConfig.port, egressPolicy, {
      tlsEnabled: smtpTlsEnabled,
    });
    for (const s of config.modelSlots) {
      assertModelUrlForStage(s.baseUrl, egressPolicy);
    }

    const nowFn = config.now ?? (() => Date.now());
    const absDataDir = path.resolve(config.dataDir);
    mkdirSync(absDataDir, { recursive: true });
    const govPath = path.join(absDataDir, "aegis-gov.sqlite");
    const tracePath = path.join(absDataDir, "pi-durable.sqlite");

    // STEP 1: Acquire exclusive OS process lock BEFORE opening any writable DB
    const lock = await acquireDataDirLock(absDataDir);

    let govDb: DatabaseSync | null = null;
    let harness: HarnessInstance | null = null;
    let customMcp: CustomMcpRegistry | undefined;
    let codeMode: ReturnType<typeof createReadOnlyCodeMode> | undefined;

    try {
      // STEP 2: Open Governance DB (WAL + FULL + FK) & exclusive recovery
      const opened = openGovernanceDb(govPath);
      govDb = opened.db;
      if (config.consoleCredentials) synchronizeConsoleTokenFingerprints(govDb, config.consoleCredentials, nowFn());
      if (egressPolicy.stage < 3) {
        const unresolved = govDb.prepare(`
          SELECT 1 FROM sandbox_jobs
           WHERE state IN ('PREPARED','RUNNING','PENDING_RECONCILE') OR cleanup_state <> 'CLEANED'
          UNION ALL SELECT 1 FROM background_worker_bindings WHERE status IN ('PREPARED','RUNNING','REPORT_READY')
          UNION ALL SELECT 1 FROM shadow_runs WHERE state IN ('PREPARED','BOUND','RUNNING')
          LIMIT 1
        `).get();
        if (unresolved || !await checkSandboxDowngrade(govDb, sandboxInstallationId(absDataDir))) {
          throw new Error("Stage three recovery required. Restart with --stage 3 before downgrading.");
        }
      }
      const stageThree = egressPolicy.stage === 3;
      if (stageThree) requireStoredMemorySources(govDb, nowFn());
      const attachments = stageThree ? new ConversationAttachments(absDataDir, govDb, (value) => {
        const asText = typeof value === "string" ? value : value.toString("latin1");
        const markers = config.vault.registeredSecretMarkersForAudit().concat([...(config.consoleCredentials?.values() ?? [])]);
        try { config.webSearch?.guard(asText); }
        catch { throw new AttachmentError("attachment_sensitive_data"); }
        if (markers.some((secret) => secret && (asText.includes(secret) || asText.includes(encodeURIComponent(secret)) ||
          asText.includes(Buffer.from(secret).toString("base64")))) ||
          (typeof value === "string" && sanitizeConversationText(value, []) !== value)) {
          throw new AttachmentError("attachment_sensitive_data");
        }
      }) : undefined;
      attachments?.recover(nowFn());
      const defaultPrincipalId = config.defaultPrincipalId ?? "owner";
      const defaultScopeId = config.defaultScopeId ?? "scope:default";
      const defaultAllowedTools =
        hasStageTwoCapabilities(egressPolicy.stage)
          ? [
              "send_email",
              "run_worker",
              "memory_recall",
              "mail_read_latest",
              "github_read_file",
              "github_write_file",
              "workspace_write_managed",
              "skill_read_body",
              "skill_run_script",
              "routine_create",
              ...(stageThree ? ["workspace_read_file", "workspace_list_files", "mail_list_recent", "worker_run_sandbox_job", "memory_save",
                "web_fetch", "web_search"] : []),
              ...(stageThree && config.codeModeEnabled ? [CODEMODE_TOOL_NAME] : []),
            ]
          : ["send_email", "run_worker"];
      // S2-P0-1: Non-loopback SMTP requires explicit non-wildcard recipient allowlist
      const remoteSmtpRecipCheck = validateEmailRecipientsAllowlist({
        to: [],
        allowedRecipients: config.allowedEmailRecipients ?? config.allowedEmailTargets,
        smtpHost: config.smtpConfig.host,
      });
      if (!remoteSmtpRecipCheck.ok) {
        throw new Error(remoteSmtpRecipCheck.reason);
      }

      const defaultScopeTargets =
        config.allowedEmailTargets ??
        (config.allowedEmailRecipients && config.allowedEmailRecipients.length > 0
          ? config.allowedEmailRecipients.map((r) => (r.startsWith("smtp:") ? r : `smtp:${r}`))
          : ["*"]);

      ensureScope(govDb, {
        scopeId: defaultScopeId,
        allowedPrincipals: [defaultPrincipalId],
        allowedTools: defaultAllowedTools,
        allowedTargets: defaultScopeTargets,
      });
      if (hasStageTwoCapabilities(egressPolicy.stage)) {
        // S2-P1-1: Upgrade pre-existing Stage 1 scope:default rows to include Stage 2 tools without modifying frozen approvals.ts
        upgradeStage2ScopeAllowedTools(govDb, {
          scopeId: defaultScopeId,
          requiredTools: defaultAllowedTools,
          now: nowFn(),
        });
      }
      if (stageThree && hasActiveScopeAccess(govDb, defaultScopeId, defaultPrincipalId)) {
        const resourceId = `memory:${config.defaultMemoryDomain ?? "default"}`;
        // Include revoked rows so startup cannot silently restore a revoked grant.
        const existing = govDb.prepare(`SELECT 1 FROM source_read_grants WHERE principal_id = ?
          AND scope_id = ? AND source_type = 'memory' AND resource_id IN (?, 'memory:*', '*') LIMIT 1`)
          .get(defaultPrincipalId, defaultScopeId, resourceId);
        if (!existing) grantSourceRead(govDb, {
          principalId: defaultPrincipalId, scopeId: defaultScopeId, sourceType: "memory",
          resourceId, operations: ["read"], now: nowFn(),
        });
      }
      if (config.skillsEnabled) {
        ensureDefaultStage2Skills(govDb, nowFn(), {
          defaultPrincipalId,
          defaultScopeId,
        });
      }

      const { epoch, manifest } = ensureActiveEpochAndManifest(govDb, nowFn());
      // Shared mutable epoch box so Models, policy extension, and runtime always observe epoch rotation immediately!
      const epochBox = { current: epoch.runtime_epoch };
      const shadow = stageThree ? new ShadowReplay(govDb, () => epochBox.current, nowFn, config.modelSlots, {
        zone: config.zone, defaultTaskLimitMu: config.defaultTaskLimitMu, defaultDayLimitMu: config.defaultDayLimitMu,
        markers: () => config.vault.registeredSlotMarkersForAudit(),
      }) : undefined;
      // STEP 3: Configure hooks, Models egress, sole submitter, and startup self-checks (delivery paused)
      const sandboxJobs = stageThree ? new SandboxJobService({
        db: govDb, dataDir: absDataDir,
        templates: config.stageThreeSandbox?.templates ?? [],
        managedAcquisition: config.stageThreeSandbox?.managedAcquisition === true,
        fixture: config.stageThreeSandboxFixture,
      }) : undefined;
      let background: BackgroundWorkers | undefined;
      const selfCheckErrors: string[] = [];
      if (config.faultInjectMissingPolicyHook) {
        selfCheckErrors.push("missing_required_extension:aegis-policy");
      }
      if (config.faultInjectMissingModelsWrapper) {
        selfCheckErrors.push("missing_required_models_egress_wrapper");
      }

      const taskBudgetOwner = new Map<
        number,
        { ownerTaskId: string; purpose: BudgetPurpose; conversationId: string }
      >();
      const conversationBudgetOwner = new Map<number, { ownerTaskId: string; purpose: BudgetPurpose }>();
      const knownTaskConversation = new Map<number, number>();
      const knownTaskParents = new Map<number, number>();
      const findWorkflowRun = (taskId: number): string | undefined => {
        let current: number | undefined = taskId;
        const visited = new Set<number>();
        while (current !== undefined && !visited.has(current)) {
          visited.add(current);
          const runId = getConversationRunForTask(govDb!, epochBox.current, String(current));
          if (runId) return runId;
          current = knownTaskParents.get(current);
        }
        return undefined;
      };
      const workerTasksByParent = new Map<
        string,
        Array<{
          workerConversationId: string;
          parentConversationId: string;
          ownerTaskId: string;
          status: "running" | "done" | "error";
          slotName: string;
          summary?: string;
          updatedAt: number;
        }>
      >();
      const parentByWorkerConv = new Map<string, string>();
      const workerExecutionRootByConv = new Map<string, string>();
      const resolveExecutionRootTaskId = async (conversationId: string, taskId: string): Promise<string> => {
        const mapped = workerExecutionRootByConv.get(conversationId);
        if (mapped) return mapped;
        const activeEpoch = epochBox.current;
        if (govDb) {
          const persistedRoot = getWorkerExecutionRoot(govDb, activeEpoch, conversationId);
          if (persistedRoot) {
            workerExecutionRootByConv.set(conversationId, persistedRoot.execution_root_task_id);
            parentByWorkerConv.set(conversationId, persistedRoot.parent_conversation_id);
            return persistedRoot.execution_root_task_id;
          }
          const cidNum = Number(conversationId);
          const convPurpose =
            (Number.isFinite(cidNum) ? conversationBudgetOwner.get(cidNum)?.purpose : undefined) ??
            getPersistedBudgetBinding(govDb, {
              runtimeEpoch: activeEpoch,
              bindingKind: "CONVERSATION",
              bindingKey: conversationId,
            })?.purpose ??
            getPersistedBudgetBinding(govDb, {
              runtimeEpoch: activeEpoch,
              bindingKind: "PI_TASK",
              bindingKey: taskId,
            })?.purpose;
          // W2-S3: A delegated worker conversation MUST resolve its durable parent execution root;
          // NEVER silently fall back to a Worker-local snapshot key if lineage is missing!
          if (convPurpose === "worker") {
            return `__MISSING_WORKER_EXECUTION_ROOT__:${conversationId}`;
          }
        }
        const cid = Number(conversationId) as ConversationId;
        if (harnessRef && Number.isFinite(cid)) {
          try {
            const obs = await harnessRef.observeConversation(
              cid,
              { advance: () => {}, end: () => {} },
              BACKGROUND_CONTEXT,
            );
            try {
              const liveDoc = obs.value.docs["pi.live"] as
                | { run?: { taskId?: number; inputs?: number[]; first?: number } }
                | undefined;
              const run = liveDoc?.run;
              if (run && (Array.isArray(run.inputs) && run.inputs.length > 0)) {
                return `run:${conversationId}:subs:${run.inputs.join(",")}:first:${run.first ?? "none"}`;
              }
              if (run && run.taskId !== undefined) {
                return `run:${conversationId}:task:${run.taskId}:first:${run.first ?? "none"}`;
              }
            } finally {
              obs.detach();
            }
          } catch {
            // fallback to task owner walk below
          }
        }
        if (!harnessRef) return `task:${taskId}`;
        let curId = Number(taskId);
        const visited = new Set<number>();
        while (Number.isFinite(curId) && !visited.has(curId)) {
          visited.add(curId);
          const rec = await harnessRef.getTask(curId as TaskId, BACKGROUND_CONTEXT);
          if (!rec) break;
          if (rec.owner === undefined || rec.owner === null) {
            return `pitask:${rec.id}`;
          }
          curId = rec.owner;
        }
        return `task:${taskId}`;
      };
      const changeListeners = new Set<(ev: ConversationLiveChange) => void>();
      const emitChange = (ev: ConversationLiveChange): void => {
        for (const fn of [...changeListeners]) {
          try {
            fn(ev);
          } catch {
            // ignore listener error
          }
        }
        const parentCid = parentByWorkerConv.get(ev.conversationId);
        if (parentCid && parentCid !== ev.conversationId) {
          for (const fn of [...changeListeners]) {
            try {
              fn({ ...ev, conversationId: parentCid });
            } catch {
              // ignore listener error
            }
          }
        }
      };
      let harnessRef: HarnessInstance | null = null;

      // Hydrate persisted budget task bindings for the active epoch from aegis-gov.sqlite (survives restarts!)
      for (const b of listPersistedBudgetBindings(govDb, epochBox.current)) {
        if (b.binding_kind === "PI_TASK") {
          const tid = Number(b.binding_key);
          const cid = Number(b.conversation_id);
          if (Number.isFinite(tid)) {
            taskBudgetOwner.set(tid, {
              ownerTaskId: b.owner_task_id,
              purpose: b.purpose,
              conversationId: b.conversation_id,
            });
            if (Number.isFinite(cid)) {
              knownTaskConversation.set(tid, cid);
            }
          }
        } else if (b.binding_kind === "CONVERSATION") {
          const cid = Number(b.binding_key);
          if (Number.isFinite(cid)) {
            conversationBudgetOwner.set(cid, {
              ownerTaskId: b.owner_task_id,
              purpose: b.purpose,
            });
          }
        }
      }
      // W2-S3: Hydrate durable parent <-> worker execution root bindings BEFORE harness.resume()!
      for (const wr of listWorkerExecutionRoots(govDb, epochBox.current)) {
        workerExecutionRootByConv.set(wr.worker_conversation_id, wr.execution_root_task_id);
        parentByWorkerConv.set(wr.worker_conversation_id, wr.parent_conversation_id);
      }

      const telemetry = new HostPhaseTelemetry();
      // Host-issued offline invocations have an ephemeral identity and no Pi task or tools.
      const offlineSummaries = new Map<number, { owner: ResolvedBudgetOwner; principalId: string; scopeId: string; epoch: string; dreaming: boolean }>();
      let offlineSequence = 0;
      const resolveBudgetOwner = (attr: PhaseAttribution, _model: Model<Api>): ResolvedBudgetOwner | null => {
        const offline = offlineSummaries.get(attr.taskId);
        if (offline && attr.taskName === "aegis.host.summary" && attr.phase === "summarize") return offline.owner;
        const activeEpoch = epochBox.current;
        const conversation = knownTaskConversation.get(attr.taskId);
        if (stageThree && conversation !== undefined && isShadowConversation(govDb!, String(conversation))) {
          return shadow?.modelOwner(String(conversation), attr.taskName) ?? null;
        }
        // 1. Authoritative per-Pi-task binding wins (handles concurrent compaction & generation in same conversation!)
        const direct = taskBudgetOwner.get(attr.taskId);
        if (direct) {
          return {
            conversationId: direct.conversationId,
            ownerTaskId: direct.ownerTaskId,
            purpose: attr.taskName === "pi.compaction" ? "compaction" : direct.purpose,
          };
        }
        const persistedTask = getPersistedBudgetBinding(govDb!, {
          runtimeEpoch: activeEpoch,
          bindingKind: "PI_TASK",
          bindingKey: String(attr.taskId),
        });
        if (persistedTask) {
          taskBudgetOwner.set(attr.taskId, {
            ownerTaskId: persistedTask.owner_task_id,
            purpose: persistedTask.purpose,
            conversationId: persistedTask.conversation_id,
          });
          return {
            conversationId: persistedTask.conversation_id,
            ownerTaskId: persistedTask.owner_task_id,
            purpose: attr.taskName === "pi.compaction" ? "compaction" : persistedTask.purpose,
          };
        }

        // 2. Authoritative persisted conversation binding (e.g. after restart or normal router/worker turns)
        const convId = knownTaskConversation.get(attr.taskId);
        if (convId !== undefined) {
          const convBinding = conversationBudgetOwner.get(convId);
          if (convBinding) {
            return {
              conversationId: String(convId),
              ownerTaskId: convBinding.ownerTaskId,
              purpose: attr.taskName === "pi.compaction" ? "compaction" : convBinding.purpose,
            };
          }
          const persistedConv = getPersistedBudgetBinding(govDb!, {
            runtimeEpoch: activeEpoch,
            bindingKind: "CONVERSATION",
            bindingKey: String(convId),
          });
          if (persistedConv) {
            conversationBudgetOwner.set(convId, {
              ownerTaskId: persistedConv.owner_task_id,
              purpose: persistedConv.purpose,
            });
            return {
              conversationId: String(convId),
              ownerTaskId: persistedConv.owner_task_id,
              purpose: attr.taskName === "pi.compaction" ? "compaction" : persistedConv.purpose,
            };
          }
        }

        // 3. Fail closed: never synthesize a fresh default-quota task account for an unattributed task!
        return null;
      };

      const resolveScopeRow = (conversationId: string): { scopeId: string; principalId: string } => {
        for (const entry of offlineSummaries.values()) if (entry.owner.conversationId === conversationId) return entry;
        const row = govDb!
          .prepare("SELECT scope_id, principal_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?")
          .get(epochBox.current, conversationId) as { scope_id: string; principal_id: string } | undefined;
        return {
          scopeId: row?.scope_id ?? defaultScopeId,
          principalId: row?.principal_id ?? defaultPrincipalId,
        };
      };
      const resolveScopeId = (conversationId: string): string => resolveScopeRow(conversationId).scopeId;

      const liveStreamOverlay = new Map<
        string,
        { text: string; thinking?: string; attempt: number; firstTokenMs: number; updatedAt: number }
      >();
      const lastStreamMetrics = new Map<
        string,
        {
          firstTokenMs: number | null;
          totalMs: number;
          requestId: string;
          completedAt: number;
          stopReason?: string;
          errorCode?: string | null;
        }
      >();

      const explicitThinkingOff = new Set<string>();
      const modelsController = createHostModelsEgress({
        govDb,
        getRuntimeEpoch: () => epochBox.current,
        vault: config.vault,
        additionalSecretMarkers: () => [...(config.consoleCredentials?.values() ?? [])]
          .map((marker) => ({ slotId: "console", marker })),
        telemetry,
        slots: config.modelSlots,
        followActiveSlots: config.followActiveModelSlots,
        hasExplicitThinkingOff: (id) => explicitThinkingOff.has(id),
        egressPolicy,
        resolveBudgetOwner,
        resolveTaskConversation: (id) => offlineSummaries.get(id)?.owner.conversationId ?? knownTaskConversation.get(id)?.toString(),
        allowOfflineSummary: (id, owner) => {
          const session = offlineSummaries.get(id);
          return session?.dreaming === true && session.owner === owner && session.epoch === epochBox.current &&
            hasActiveScopeAccess(govDb!, session.scopeId, session.principalId);
        },
        allowShadowModel: (conversationId, taskName) => Boolean(shadow?.modelOwner(conversationId, taskName)),
        resolveConversationAuth: (conversationId) => resolveScopeRow(conversationId),
        resolveAttachmentInputs: attachments && ((context, owner, slot, textOnly) =>
          hydrateAttachmentInputs(context, attachments, { runtimeEpoch: epochBox.current, conversationId: owner.conversationId,
            ...resolveScopeRow(owner.conversationId) }, attachmentDestination(slot), textOnly)),
        now: nowFn,
        zone: config.zone,
        defaultTaskLimitMu: config.defaultTaskLimitMu,
        defaultDayLimitMu: config.defaultDayLimitMu,
        settleTimeoutMs: config.settleTimeoutMs,
        shouldFailBeforeTransport: config.shouldFailBeforeTransport,
        injectFaultAfterFirstAccount: config.injectFaultAfterFirstAccount,
        onTransportDispatch: config.onTransportDispatch,
        fetchImpl: config.fetchImpl,
        onHttpFetchAttempt: config.onHttpFetchAttempt,
        onReservationRecorded: (info) => {
          if (hasStageTwoCapabilities(egressPolicy.stage)) {
            try {
              const reservation = govDb!.prepare(
                "SELECT json_extract(binding_json, '$.piTaskId') AS task_id FROM budget_reservations WHERE request_id = ?",
              ).get(info.requestId) as { task_id: number } | undefined;
              const taskId = reservation?.task_id;
              const runId = taskId !== undefined ? findWorkflowRun(taskId) : undefined;
              if (runId) bindConversationRunTask(govDb!, epochBox.current, String(taskId), runId);
            } catch {
              // Missing presentation attribution leaves the budget ledger authoritative.
            }
          }
          emitChange({ conversationId: info.conversationId, kind: "governance", detail: { event: "budget_reserved" } });
          config.onReservationRecorded?.(info);
        },
        onStreamTextDelta: (info) => {
          liveStreamOverlay.set(info.conversationId, {
            text: info.accumulatedText,
            thinking: info.accumulatedThinking,
            attempt: 1,
            firstTokenMs: info.firstTokenMs,
            updatedAt: nowFn(),
          });
          emitChange({
            conversationId: info.conversationId,
            kind: "pi_view",
            detail: { streaming: true, firstTokenMs: info.firstTokenMs, chars: info.accumulatedText.length },
          });
        },
        onStreamFinished: (info) => {
          liveStreamOverlay.delete(info.conversationId);
          lastStreamMetrics.set(info.conversationId, {
            firstTokenMs: info.firstTokenMs,
            totalMs: info.totalMs,
            requestId: info.requestId,
            completedAt: nowFn(),
            stopReason: info.stopReason,
            errorCode: info.errorCode ?? null,
          });
          emitChange({
            conversationId: info.conversationId,
            kind: "pi_view",
            detail: { streaming: false, firstTokenMs: info.firstTokenMs, totalMs: info.totalMs },
          });
        },
      });

      const summarizeDreaming = async (req: DreamingSummaryRequest) => {
        const { principalId, scopeId, runtimeEpoch, domain, sources, notes, signal } = req;
        const limit = config.dreamingSummary?.nightlyLimitMu;
        const slot = config.modelSlots.find((s) => s.pool === "summary" && s.slotName === "summary" && s.outboundAuthorized);
        const model = slot && modelsController.models.getModel(slot.provider, slot.modelId);
        if (!slot || !model || !limit || !Number.isSafeInteger(limit) || limit < 1 || runtimeEpoch !== epochBox.current ||
            !hasActiveScopeAccess(govDb!, scopeId, principalId) ||
            !sources.every((source) => memorySourceVersionIsCurrent(govDb!, { ...req, now: nowFn() }, source))) return null;
        const payload = canonicalJson(notes);
        if (scanBufferInMemory(payload, config.vault.registeredSlotMarkersForAudit()).totalForbiddenHits) return null;
        const conversationId = mintId("dreaming-source");
        try {
          for (const source of sources) recordConversationSource(govDb!, {
            runtimeEpoch, conversationId, principalId, sourceType: "memory", sourceId: `memory:${source.noteId}`,
            versionRef: `v${source.version}`, title: "Memory note", contentDigest: source.digest, metadata: { domain }, now: nowFn(),
          });
          if (!checkConversationModelDisclosure(govDb!, {
            runtimeEpoch, conversationId, principalId, scopeId, provider: slot.provider, modelId: slot.modelId,
            baseUrl: slot.baseUrl, slotName: slot.slotName, now: nowFn(),
          }).ok) throw new Error("dreaming_disclosure_denied");
          const ownerTaskId = `dreaming-night:${sha256Hex(canonicalJson([req.window, principalId, scopeId]))}`;
          govDb!.prepare(`INSERT OR IGNORE INTO budget_pool_bindings(runtime_epoch, owner_task_id, principal_id, scope_id, pool)
            VALUES (?, ?, ?, ?, 'summary')`).run(runtimeEpoch, ownerTaskId, principalId, scopeId);
          ensureBudgetAccount(govDb!, { accountId: taskAccountIdFor(ownerTaskId, "summary"), kind: "TASK", limitMu: limit });
          const taskId = --offlineSequence;
          offlineSummaries.set(taskId, { owner: { conversationId, ownerTaskId, purpose: "summary" },
            principalId, scopeId, epoch: runtimeEpoch, dreaming: true });
          try {
            const timeout = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
            timeout.throwIfAborted();
            return await telemetry.startSpan({
              name: "pi.durable.phase",
              attributes: { "task.id": taskId, "task.name": "aegis.host.summary", phase: "summarize" },
            }, async (span) => {
              const result = await modelsController.models.completeSimple(model, {
                systemPrompt: DREAMING_SUMMARY_PROMPT,
                messages: [{ role: "user", content: payload, timestamp: nowFn() }],
              }, { telemetry: span, signal: timeout, maxTokens: 512 });
              if (result.stopReason !== "stop") return null;
              const text = result.content.flatMap((item) => item.type === "text" ? [item.text] : []).join("");
              return text.includes(CREDENTIAL_REDACTION) ? null : validateDreamingSummary(JSON.parse(text), notes, config.vault.registeredSlotMarkersForAudit());
            });
          } finally {
            offlineSummaries.delete(taskId);
          }
        } finally {
          govDb!.prepare("DELETE FROM conversation_sources WHERE runtime_epoch = ? AND conversation_id = ?")
            .run(runtimeEpoch, conversationId);
        }
      };

      const activeSkillLockKeyByConv = new Map<string, string>();
      const resolveSkillLockKey = (conversationId: string): string => {
        const mapped = activeSkillLockKeyByConv.get(conversationId);
        if (mapped) return mapped;
        const latestCmd = govDb!
          .prepare(
            `SELECT command_id FROM chat_commands
              WHERE runtime_epoch = ? AND conversation_id = ?
              ORDER BY created_at DESC LIMIT 1`,
          )
          .get(epochBox.current, conversationId) as { command_id: string } | undefined;
        return latestCmd ? `${conversationId}#cmd:${latestCmd.command_id}` : conversationId;
      };

      const currentSlot = (role: "router" | "worker") =>
        config.modelSlots.find((slot) => slot.slotName === role && (slot.pool ?? "prod") === "prod") ?? config.modelSlots[0];
      const registry = createRegistry();
      if (stageThree) customMcp = new CustomMcpRegistry({
        db: govDb, dataDir: absDataDir, principalId: defaultPrincipalId, scopeId: defaultScopeId, now: nowFn,
        guard: (value) => {
          const markers = [...config.vault.registeredSecretMarkersForAudit(), ...(config.consoleCredentials?.values() ?? [])];
          try { config.webSearch?.guard(value); } catch { throw new CustomMcpError("mcp_secret_detected"); }
          if (sanitizeConversationText(value, markers) !== value ||
              markers.some((secret) => secret && (value.includes(encodeURIComponent(secret)) ||
                value.includes(Buffer.from(secret).toString("base64"))))) throw new CustomMcpError("mcp_secret_detected");
        },
      });
      const imageBoundary = installToolImageBoundary(createToolImageProcessor(() => [
        ...config.vault.registeredSlotMarkersForAudit(),
        ...[...(config.consoleCredentials?.values() ?? [])].map((marker) => ({ slotId: "console", marker })),
      ]), (id) => {
        const slot = currentSlot(conversationBudgetOwner.get(Number(id))?.purpose === "worker" ? "worker" : "router");
        const contract = slot && allowedModelImages(slot, egressPolicy.stage);
        const model = slot && modelsController.models.getModel(slot.provider, slot.modelId);
        return slot?.outboundAuthorized && contract && model ? { contract, model } : undefined;
      });
      if (shadow) registry.install(shadow.extension);
      if (!config.faultInjectMissingPolicyHook) {
      if (stageThree && config.codeModeEnabled) {
        codeMode = createReadOnlyCodeMode({
          prepareImages: imageBoundary.prepare,
          markers: () => [...config.vault.registeredSlotMarkersForAudit(),
            ...[...(config.consoleCredentials?.values() ?? [])].map((marker) => ({ slotId: "console", marker }))],
          canCall: (conversationId, name) => {
            const auth = { ...resolveScopeRow(conversationId), conversationId, runtimeEpoch: epochBox.current };
            if (!hasProductionConversation(govDb!, auth) || !hasConversationAccess(govDb!, auth)) return false;
            const row = govDb!.prepare("SELECT allowed_tools_json FROM scopes WHERE scope_id = ?").get(auth.scopeId);
            const tools: string[] = row ? JSON.parse(String(row.allowed_tools_json)) : [];
            if (!tools.includes(CODEMODE_TOOL_NAME) && !tools.includes("*")) return false;
            return isCustomMcpToolName(name)
              ? customMcp?.select(name, auth)?.tool.readOnly === true
              : CODE_MODE_BUILTIN_READS.includes(name) && (tools.includes(name) || tools.includes("*"));
          },
          namespaceOf: (conversationId, name) => {
            const auth = { ...resolveScopeRow(conversationId), conversationId, runtimeEpoch: epochBox.current };
            const selection = isCustomMcpToolName(name) ? customMcp?.select(name, auth) : undefined;
            return selection?.tool.readOnly ? `mcp__${selection.server.serverId}` : undefined;
          },
        });
        registry.install(codeMode.extension);
      }
      background = stageThree ? new BackgroundWorkers({
        db: govDb, epoch: () => epochBox.current, harness: () => harnessRef,
        slots: () => config.modelSlots, sandbox: sandboxJobs, now: nowFn, checkpoint: config.onBackgroundWorkerCheckpoint,
        sanitizeActivity: (text) => sanitizeConversationText(text, [
          ...config.vault.registeredSecretMarkersForAudit(), ...(config.consoleCredentials?.values() ?? []),
        ]),
        changed: (conversationId) => emitChange({ conversationId, kind: "pi_task_graph" }),
        canReport: (input) => {
          const pool = getBudgetPoolBinding(govDb!, input.runtimeEpoch, input.ownerTaskId)?.pool ?? "prod";
          const zone = config.zone;
          const task = getBudgetAccount(govDb!, taskAccountIdFor(input.ownerTaskId, pool));
          const day = getBudgetAccount(govDb!, dayAccountIdFor(formatChargeDay(nowFn(), zone), zone, pool, input.principalId));
          const router = config.modelSlots.find((s) => s.slotName === "router" && s.provider === input.provider);
          const upper = router?.outboundAuthorized ? estimateModelSlotMaximumMu(router) : null;
          if (upper === null || task?.frozen || day?.frozen) return false;
          const taskRemaining = task ? availableMu(task) : config.defaultTaskLimitMu ?? DEFAULT_TASK_LIMIT_MU;
          const dayRemaining = day ? availableMu(day) : config.defaultDayLimitMu ?? DEFAULT_DAY_LIMIT_MU;
          return taskRemaining >= upper && dayRemaining >= upper;
        },
      }) : undefined;
      if (background) {
        registry.install(background.extension);
        if (!config.watchdogFixture?.disabled) registry.install(createWatchdog({
          db: govDb, epoch: () => epochBox.current, now: nowFn, checkpoint: config.watchdogFixture?.checkpoint,
          workerMaxTurns: WORKER_MAX_TURNS,
          classify: config.watchdogClassifier === true ? async (req, context) => {
            const slot = config.modelSlots.find((s) => s.pool === "summary" && s.slotName === "summary" && s.outboundAuthorized);
            const model = slot && modelsController.models.getModel(slot.provider, slot.modelId);
            if (!slot || !model) throw new Error("watchdog_summary_slot_unavailable");
            const { principalId, scopeId, conversationId, workerTaskId, taskId, rounds } = req;
            const runtimeEpoch = epochBox.current;
            if (!workerTaskId || !background?.watchdogTarget(conversationId) ||
                !checkConversationModelDisclosure(govDb!, { runtimeEpoch, principalId, scopeId, conversationId,
                  provider: slot.provider, modelId: slot.modelId, baseUrl: slot.baseUrl, slotName: slot.slotName, now: nowFn() }).ok) {
              throw new Error("watchdog_summary_disclosure_denied");
            }
            const ownerTaskId = `watchdog-summary:${workerTaskId}`;
            govDb!.prepare(`INSERT OR IGNORE INTO budget_pool_bindings(runtime_epoch, owner_task_id, principal_id, scope_id, pool)
              VALUES (?, ?, ?, ?, 'summary')`).run(runtimeEpoch, ownerTaskId, principalId, scopeId);
            const payload = canonicalJson(rounds);
            const markers = config.vault.registeredSlotMarkersForAudit();
            if (scanBufferInMemory(payload, markers).totalForbiddenHits) throw new Error("watchdog_summary_scan_blocked");
            knownTaskConversation.set(taskId, Number(conversationId));
            taskBudgetOwner.set(taskId, { conversationId, ownerTaskId, purpose: "summary" });
            const timeout = AbortSignal.timeout(5_000);
            const signal = context.abortSignal ? AbortSignal.any([timeout, context.abortSignal]) : timeout;
            let onAbort: (() => void) | undefined;
            try {
              signal.throwIfAborted();
              const cancelled = new Promise<never>((_, reject) => {
                onAbort = () => reject(signal.reason);
                signal.addEventListener("abort", onAbort, { once: true });
              });
              const answer = await Promise.race([cancelled, modelsController.models.completeSimple(model, {
                systemPrompt: 'Classify repeated tool rounds. Return only JSON with action "continue", "steer", or "terminate", and an optional short hint.',
                messages: [{ role: "user", content: payload, timestamp: nowFn() }],
              }, { telemetry: context.telemetry, signal, maxTokens: 256 })]);
              if (answer.stopReason !== "stop") throw new Error("watchdog_summary_incomplete");
              const raw = answer.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
              if (raw.includes(CREDENTIAL_REDACTION) || scanBufferInMemory(raw, markers).totalForbiddenHits || !scanMemoryText(raw).clean) {
                throw new Error("watchdog_verdict_scan_blocked");
              }
              return parseWatchdogVerdict(raw);
            } finally {
              if (onAbort) signal.removeEventListener("abort", onAbort);
              taskBudgetOwner.delete(taskId);
            }
          } : undefined,
          workerAuthorized: (taskId, input) => background?.watchdogWorkerAuthorized(taskId, input) === true,
          target: (conversationId) => {
            const target = { ...resolveScopeRow(conversationId), conversationId, runtimeEpoch: epochBox.current };
            if (!hasProductionConversation(govDb!, target)) return;
            return background?.watchdogTarget(conversationId) ?? target;
          },
        }));
        const searchExtension = createToolSearchExtension();
        const search = createToolSearchTool();
        registry.install({
          ...searchExtension, tools: [{ ...search,
            execute(args, api, context) {
              const conversationId = String(api.conversationId);
              const auth = { ...resolveScopeRow(conversationId), runtimeEpoch: epochBox.current, conversationId };
              const request = args as Parameters<typeof search.execute>[0];
              if (customMcp?.authorized(auth)) return search.execute(request, api, context);
              const filtered: typeof api = Object.create(api);
              filtered.agent = async (ctx) => {
                const agent = await api.agent(ctx);
                return { ...agent, deferred: agent.deferred.filter((tool) => !isCustomMcpToolName(tool.name)) };
              };
              return search.execute(request, filtered, context);
            },
          }],
        });
      }

        let contextExtRef: ReturnType<typeof createAegisContextExtension> | null = null;
        const policyExt = createAegisPolicyExtension({
          govDb,
          vault: config.vault,
          getRuntimeEpoch: () => epochBox.current,
          resolveScopeId,
          defaultMemoryDomain: config.defaultMemoryDomain,
          resolveConversationAuth: (conversationId) => resolveScopeRow(conversationId),
          smtpConfig: config.smtpConfig,
          egressPolicy,
          strictPlainTextEmail: effectiveStrictPlainTextEmail,
          allowedEmailRecipients: config.allowedEmailRecipients ?? config.allowedEmailTargets,
          githubWriteAllowlist: config.githubWriteAllowlist,
          resolveSkillLockKey,
          skillScriptRunner: config.skillScriptRunner,
          imapEndpoint: () =>
            typeof config.imapEndpoint === "function"
              ? config.imapEndpoint()
              : (config.imapEndpoint ?? null),
          githubMcpBridge: () =>
            typeof config.githubMcpBridge === "function"
              ? config.githubMcpBridge()
              : (config.githubMcpBridge ?? null),
          githubWriteMcpBridge: config.githubWriteMcpBridge,
          workspaceWriteHandler: config.workspaceWriteHandler,
          workspaceReadRoot: stageThree ? config.workspaceReadRoot : undefined,
          workspaceReadPaths: config.workspaceReadPaths,
          workspaceProtectedDataDir: absDataDir,
          resolveWorkspaceDestination: (conversationId) => currentSlot(
            conversationBudgetOwner.get(Number(conversationId))?.purpose === "worker" ? "worker" : "router",
          ),
          onWorkerToolOutput: (conversationId, text) => background?.recordToolOutput(conversationId, text),
          codeModeEnabled: Boolean(codeMode),
          webSearch: config.webSearch,
          customMcp,
          webFetchFixture: config.webFetchFixture,
          consoleCredentials: config.consoleCredentials,
          runSandboxJob: background ? (args) => background!.runSandbox(
            args.conversationId, args.taskId, args.callId, args.templateId, args.signal,
          ) : undefined,
          resolveExecutionRootTaskId,
          approvalTtlMs: config.approvalTtlMs,
          onGovernanceMutated: (conversationId, reason) => {
            emitChange({ conversationId, kind: "governance", detail: { reason } });
          },
          now: nowFn,
          onBeforeToolAfterProposal: config.onBeforeToolAfterProposal,
          onAfterClaimBeforeTransport: config.onAfterClaimBeforeTransport,
          onBeforeClaim: config.onBeforeClaim,
          tamperFinalPayloadForTest: config.tamperFinalPayloadForTest,
          runWorkerDelegation: async ({ parentConversationId, parentTaskId, prompt, api, context }) => {
            const workerSlot = currentSlot("worker");
            if (!harnessRef || !workerSlot) {
              return { ok: false, text: "", error: "Harness or worker slot unavailable" };
            }
            let delegatedSlot = workerSlot;
            if (config.modelSlots.some((slot) => slot.provider !== currentSlot("router")?.provider)) {
              const parent = await harnessRef.conversation(Number(parentConversationId) as ConversationId, BACKGROUND_CONTEXT);
              const parentModel = (await parent?.agent(BACKGROUND_CONTEXT))?.model;
              const matchingSlot = config.modelSlots.find((slot) => slot.slotName === "worker" && slot.provider === parentModel?.provider);
              if (!matchingSlot) {
                return { ok: false, text: "", error: "No worker slot for the parent conversation's model provider" };
              }
              delegatedSlot = matchingSlot;
            }
            const activeEpoch = epochBox.current;
            const parentTidNum = Number(parentTaskId);
            const parentCidNum = Number(parentConversationId);
            const parentOwnerTaskId =
              (Number.isFinite(parentTidNum) ? taskBudgetOwner.get(parentTidNum)?.ownerTaskId : undefined) ??
              getPersistedBudgetBinding(govDb!, {
                runtimeEpoch: activeEpoch,
                bindingKind: "PI_TASK",
                bindingKey: parentTaskId,
              })?.owner_task_id ??
              (Number.isFinite(parentCidNum) ? conversationBudgetOwner.get(parentCidNum)?.ownerTaskId : undefined) ??
              getPersistedBudgetBinding(govDb!, {
                runtimeEpoch: activeEpoch,
                bindingKind: "CONVERSATION",
                bindingKey: parentConversationId,
              })?.owner_task_id;

            if (!parentOwnerTaskId) {
              return {
                ok: false,
                text: "",
                error: `unknown_budget_owner: parent conversation ${parentConversationId} / task ${parentTaskId} has no bound host budget task`,
              };
            }

            const parentScope = resolveScopeRow(parentConversationId);
            if (background) {
              const parentExecRoot = await resolveExecutionRootTaskId(parentConversationId, parentTaskId);
              const runId = findWorkflowRun(parentTidNum);
              if (!runId || parentExecRoot.startsWith("__MISSING_WORKER_EXECUTION_ROOT__:")) {
                return { ok: false, text: "", error: "worker_lineage_unavailable" };
              }
              return background.launch({
                ...parentScope, runtimeEpoch: activeEpoch, parentConversationId, parentToolTaskId: parentTaskId,
                ownerTaskId: parentOwnerTaskId, executionRootTaskId: parentExecRoot, runId,
                provider: delegatedSlot.provider, modelId: delegatedSlot.modelId, prompt,
              }, api, context);
            }
            const workerConv = await harnessRef.createConversation(
              {
                ownership: { kind: "ownerless" },
                agent: {
                  model: { provider: delegatedSlot.provider, modelId: delegatedSlot.modelId },
                  extensions: contextExtRef ? [policyExt, contextExtRef] : [policyExt],
                },
              },
              BACKGROUND_CONTEXT,
            );
            conversationBudgetOwner.set(workerConv.id, {
              ownerTaskId: parentOwnerTaskId,
              purpose: "worker",
            });
            persistBudgetTaskBinding(govDb!, {
              runtimeEpoch: activeEpoch,
              bindingKind: "CONVERSATION",
              bindingKey: String(workerConv.id),
              conversationId: String(workerConv.id),
              ownerTaskId: parentOwnerTaskId,
              purpose: "worker",
              now: nowFn(),
              overwrite: true,
            });
            registerConversationScope(govDb!, {
              conversationId: String(workerConv.id),
              scopeId: parentScope.scopeId,
              principalId: parentScope.principalId,
              runtimeEpoch: activeEpoch,
              now: nowFn(),
            });
            // Inherit parent provenance/taint into worker BEFORE worker model call (V02 disclosure propagation!)
            inheritConversationSources(govDb!, {
              runtimeEpoch: activeEpoch,
              fromConversationId: parentConversationId,
              toConversationId: String(workerConv.id),
              principalId: parentScope.principalId,
              now: nowFn(),
            });
            const workerEntry: {
              workerConversationId: string;
              parentConversationId: string;
              ownerTaskId: string;
              status: "running" | "done" | "error";
              slotName: string;
              summary?: string;
              updatedAt: number;
            } = {
              workerConversationId: String(workerConv.id),
              parentConversationId,
              ownerTaskId: parentOwnerTaskId,
              status: "running",
              slotName: delegatedSlot.slotName,
              updatedAt: nowFn(),
            };
            const list = workerTasksByParent.get(parentConversationId) ?? [];
            list.push(workerEntry);
            workerTasksByParent.set(parentConversationId, list);
            parentByWorkerConv.set(String(workerConv.id), parentConversationId);
            const parentExecRoot = await resolveExecutionRootTaskId(parentConversationId, parentTaskId);
            if (parentExecRoot.startsWith("__MISSING_WORKER_EXECUTION_ROOT__:")) {
              return {
                ok: false,
                text: "",
                error: `worker_execution_root_missing: cannot confirm execution root for parent conversation ${parentConversationId}`,
              };
            }
            persistWorkerExecutionRoot(govDb!, {
              runtimeEpoch: activeEpoch,
              workerConversationId: String(workerConv.id),
              parentConversationId,
              executionRootTaskId: parentExecRoot,
              now: nowFn(),
            });
            workerExecutionRootByConv.set(String(workerConv.id), parentExecRoot);
            if (hasStageTwoCapabilities(egressPolicy.stage)) {
              const runId = findWorkflowRun(parentTidNum);
              if (runId) bindWorkerConversationToRun(govDb!, activeEpoch, String(workerConv.id), runId);
            }
            emitChange({
              conversationId: parentConversationId,
              kind: "pi_task_graph",
              detail: { workerConversationId: String(workerConv.id), status: "running" },
            });

            const sub = await workerConv.submit({ type: "input", content: prompt }, BACKGROUND_CONTEXT);
            const settled = await sub.wait(BACKGROUND_CONTEXT);
            // Propagate any sources read by the worker back into parent conversation provenance!
            inheritConversationSources(govDb!, {
              runtimeEpoch: activeEpoch,
              fromConversationId: String(workerConv.id),
              toConversationId: parentConversationId,
              principalId: parentScope.principalId,
              now: nowFn(),
            });
            if (settled.status === "done") {
              const ctxView = await workerConv.context(BACKGROUND_CONTEXT);
              const lastMsg = [...ctxView.messages].reverse().find((m) => m.role === "assistant");
              const text =
                lastMsg && Array.isArray(lastMsg.content)
                  ? lastMsg.content
                      .map((b) => (b.type === "text" ? b.text : ""))
                      .join("\n")
                  : "ok";
              workerEntry.status = "done";
              workerEntry.summary = text.slice(0, 200);
              workerEntry.updatedAt = nowFn();
              emitChange({
                conversationId: parentConversationId,
                kind: "worker_completed",
                detail: { workerConversationId: String(workerConv.id), status: "done" },
              });
              return { ok: true, text, workerConversationId: workerConv.id };
            }
            workerEntry.status = "error";
            workerEntry.summary = `worker_${settled.reason}: ${String(settled.detail ?? "")}`;
            workerEntry.updatedAt = nowFn();
            emitChange({
              conversationId: parentConversationId,
              kind: "worker_completed",
              detail: { workerConversationId: String(workerConv.id), status: "error" },
            });
            return {
              ok: false,
              text: "",
              error: `worker_${settled.reason}: ${String(settled.detail ?? "")}`,
              workerConversationId: workerConv.id,
            };
          },
        });
        registry.install(policyExt);
        if (customMcp) {
          const controlled = customMcp;
          const install = (selection: Parameters<typeof createCustomMcpExtension>[0]) => registry.install(createCustomMcpExtension(selection, {
            govDb: govDb!, getRuntimeEpoch: () => epochBox.current, resolveConversationAuth: resolveScopeRow, now: nowFn,
            onGovernanceMutated: (conversationId, reason) => emitChange({ conversationId, kind: "governance", detail: { reason } }),
          }, controlled, Boolean(codeMode), imageBoundary.prepare));
          install([]);
          controlled.onChanged(install);
        }

        const contextExt = createAegisContextExtension({
          govDb,
          getRuntimeEpoch: () => epochBox.current,
          resolveConversationAuth: (conversationId) => {
            const s = resolveScopeRow(conversationId);
            return { ...s, domain: config.defaultMemoryDomain ?? "default" };
          },
          resolveModelDestinationForConversation: (conversationId) => {
            const cidNum = Number(conversationId);
            const binding = Number.isFinite(cidNum) ? conversationBudgetOwner.get(cidNum) : undefined;
            const slot = currentSlot(binding?.purpose === "worker" ? "worker" : "router");
            if (!slot) return null;
            return {
              provider: slot.provider,
              modelId: slot.modelId,
              baseUrl: slot.baseUrl,
              slotName: slot.slotName,
            };
          },
          skillsEnabled: config.skillsEnabled,
          workflowEnabled: hasStageTwoCapabilities(egressPolicy.stage),
          l0RequiresDisclosure: stageThree || config.l0RequiresDisclosure,
          productionAuthorityRequired: stageThree,
          workspacePolicyEnabled: stageThree && Boolean(config.workspaceReadRoot || config.managedWorkspaceImporter),
          resolveSkillLockKey,
          onRunFinished: (conversationId) => {
            if (stageThree) void host.#queueConversationIndex(conversationId);
            emitChange({
              conversationId,
              kind: "governance",
              detail: { event: "run_finished" },
            });
          },
          now: nowFn,
        });
        contextExtRef = contextExt;
        registry.install(contextExt);
        if (stageThree) registry.install(imageBoundary.extension);
      }

      // Verify installed extension & wrapped models before opening Pi
      if (!registry.snapshot().extension(AEGIS_POLICY_EXTENSION_NAME)) {
        if (!selfCheckErrors.includes("missing_required_extension:aegis-policy")) {
          selfCheckErrors.push("missing_required_extension:aegis-policy");
        }
      }
      if (!modelsController.isWrappedEgress) {
        selfCheckErrors.push("missing_required_models_egress_wrapper");
      }

      const recoveredSubmittingToUnknown = recoverSubmittingEffectsToUnknown(govDb, nowFn());
      const expiredApprovals = expireOverdueApprovals(govDb, nowFn());
      recoverDreamingReservations(govDb, nowFn());
      const chargedBoundReservations = chargeBoundExpiredReservations(govDb, { now: nowFn() });

      // STEP 4: Open Pi Storage & Harness in PAUSED mode (read-only observation only!)
      const storage = await openNodeSqliteStorage(tracePath);
      harness = await Harness.open(
        storage,
        {
          models: modelsController.models,
          registry,
          telemetry,
          now: nowFn,
          settings: {
            ...(shadow ? { extensions: registry.snapshot().installed().filter((ext) => ext.name !== shadow.extension.name) } : {}),
            stream: { maxRetries: 0 },
            retry: {
              enabled: config.durableRetryEnabled ?? false,
              maxRetries: config.durableMaxRetries ?? 0,
              baseDelayMs: config.durableBaseDelayMs ?? 15,
            },
            compaction: {
              enabled: true,
              keepRecentTokens: config.compactionKeepRecentTokens ?? 20,
              reserveTokens: config.compactionReserveTokens ?? 256,
              backgroundTokens: 0,
            },
          },
        },
        BACKGROUND_CONTEXT,
      );
      harnessRef = harness;

      // Track every task -> (conversationId, owner) synchronously via public observeTaskGraph API
      const taskGraphObs = await harness.observeTaskGraph(
        {
          advance: (call) => {
            if (call.kind !== "value") return;
            background?.graphChanged(call.value);
            const touchedConvs = new Set<string>();
            for (const node of Object.values(call.value.tasks)) {
              knownTaskConversation.set(node.id, node.conversationId);
              if (hasStageTwoCapabilities(egressPolicy.stage) && node.owner !== undefined) {
                knownTaskParents.set(node.id, node.owner);
                if (node.kind !== "pi.generation") {
                  try {
                    const runId = findWorkflowRun(node.owner);
                    if (runId) bindConversationRunTask(govDb!, epochBox.current, String(node.id), runId);
                  } catch {
                    // The observer must remain attached when presentation storage is unavailable.
                  }
                }
              }
              touchedConvs.add(String(node.conversationId));
              if (node.owner !== undefined && !taskBudgetOwner.has(node.id)) {
                const ownerBinding = taskBudgetOwner.get(node.owner);
                if (ownerBinding) {
                  const childPurpose: BudgetPurpose =
                    node.kind === "pi.compaction" ? "compaction" : ownerBinding.purpose;
                  taskBudgetOwner.set(node.id, {
                    ownerTaskId: ownerBinding.ownerTaskId,
                    purpose: childPurpose,
                    conversationId: String(node.conversationId),
                  });
                  try {
                    persistBudgetTaskBinding(govDb!, {
                      runtimeEpoch: epochBox.current,
                      bindingKind: "PI_TASK",
                      bindingKey: String(node.id),
                      conversationId: String(node.conversationId),
                      ownerTaskId: ownerBinding.ownerTaskId,
                      purpose: childPurpose,
                      now: nowFn(),
                      overwrite: false,
                    });
                  } catch {
                    // ignore if DB closing during shutdown
                  }
                }
              }
            }
            for (const cidStr of touchedConvs) {
              emitChange({ conversationId: cidStr, kind: "pi_task_graph" });
            }
          },
          end: () => {},
        },
        BACKGROUND_CONTEXT,
      );
      background?.graphChanged(taskGraphObs.value);
      for (const node of Object.values(taskGraphObs.value.tasks)) {
        knownTaskConversation.set(node.id, node.conversationId);
        if (node.owner !== undefined) knownTaskParents.set(node.id, node.owner);
      }

      const inspBeforeRelease: HarnessInspection = await harness.inspect(BACKGROUND_CONTEXT);
      if (egressPolicy.stage < 3 && Object.values(taskGraphObs.value.tasks).some(
        (node) => node.kind.startsWith("aegis.stage3."),
      )) {
        throw new Error("Stage three Pi tasks require recovery. Restart with --stage 3 before downgrading.");
      }
      for (const item of inspBeforeRelease.tasks) {
        knownTaskConversation.set(item.record.id, item.record.conversationId);
      }

      // If startup self-check failed (F02), stop BEFORE scheduling or calling signal/resume/wait!
      if (selfCheckErrors.length > 0) {
        const report: StartupReport = {
          health: "NEEDS_ATTENTION",
          runtimeEpoch: epochBox.current,
          traceIdentity: epoch.trace_identity,
          govPragmas: opened.pragmas,
          recoveredSubmittingToUnknown,
          expiredApprovals,
          chargedBoundReservations,
          pairedCheck: { ok: true, observedChangeCounter: 0 },
          reconciledQuarantinedEffects: [],
          reconciledChatCommands: [],
          reconciledFileImports: [],
          selfCheckErrors,
          schedulingBeforeRelease: inspBeforeRelease.scheduling,
        };
        return new AegisHostRuntime({
          config,
          govDb,
          harness,
          telemetry,
          modelsController,
          lock,
          startupReport: report,
          tracePath,
          govPath,
          epochBox,
          taskBudgetOwner,
          conversationBudgetOwner,
          knownTaskConversation,
          workerTasksByParent,
          changeListeners,
          liveStreamOverlay,
          lastStreamMetrics,
          activeSkillLockKeyByConv,
          now: nowFn,
        });
      }

      // Observe trace lineage anchor & known conversations/tasks strictly read-only with FULL cursor pagination!
      const anchorConv = await harness.conversation(1 as ConversationId, BACKGROUND_CONTEXT);
      let anchorFoundIdentity: string | null = null;
      let currentWatermark = 0;
      if (anchorConv) {
        const rootScan = await scanAllConversationEntries(anchorConv);
        currentWatermark += rootScan.totalCount;
        anchorFoundIdentity = rootScan.anchorTraceIdentity;
      }

      // Also scan all known conversations & known Pi tasks from governance DB with full pagination
      const knownConvRows = govDb
        .prepare("SELECT conversation_id FROM conversation_scopes WHERE runtime_epoch = ?")
        .all(epochBox.current) as Array<{ conversation_id: string }>;
      const missingKnownConversationIds: number[] = [];
      for (const r of knownConvRows) {
        const cid = Number(r.conversation_id);
        if (!Number.isFinite(cid)) continue;
        const c = await harness.conversation(cid as ConversationId, BACKGROUND_CONTEXT);
        if (!c) {
          missingKnownConversationIds.push(cid);
        } else {
          const scan = await scanAllConversationEntries(c);
          currentWatermark += scan.totalCount;
        }
      }

      const knownTaskIds = JSON.parse(manifest.known_pi_task_ids_json) as number[];
      const missingKnownTaskIds: number[] = [];
      for (const tid of knownTaskIds) {
        const rec = await harness.getTask(tid as TaskId, BACKGROUND_CONTEXT);
        if (!rec) {
          missingKnownTaskIds.push(tid);
        } else {
          currentWatermark += 1;
          knownTaskConversation.set(rec.id, rec.conversationId);
        }
      }

      const pairedCheck = verifyPairedTraceManifest(govDb, {
        tracePath,
        anchorPresent: anchorFoundIdentity !== null,
        anchorTraceIdentityFound: anchorFoundIdentity,
        currentWatermark,
        missingKnownTaskIds,
        missingKnownConversationIds,
      });

      if (!pairedCheck.ok) {
        // Trace DB was replaced or rolled back! Do NOT call resume/signal/wait!
        const report: StartupReport = {
          health: "NEEDS_ATTENTION",
          runtimeEpoch: epochBox.current,
          traceIdentity: epoch.trace_identity,
          govPragmas: opened.pragmas,
          recoveredSubmittingToUnknown,
          expiredApprovals,
          chargedBoundReservations,
          pairedCheck,
          reconciledQuarantinedEffects: [],
          reconciledChatCommands: [],
          reconciledFileImports: [],
          selfCheckErrors: [`paired_trace_mismatch:${pairedCheck.code}`],
          schedulingBeforeRelease: inspBeforeRelease.scheduling,
        };
        return new AegisHostRuntime({
          config,
          govDb,
          harness,
          telemetry,
          modelsController,
          lock,
          startupReport: report,
          tracePath,
          govPath,
          epochBox,
          taskBudgetOwner,
          conversationBudgetOwner,
          knownTaskConversation,
          workerTasksByParent,
          changeListeners,
          liveStreamOverlay,
          lastStreamMetrics,
          activeSkillLockKeyByConv,
          now: nowFn,
        });
      }

      // If this is a fresh DB (never anchored), anchor the lineage marker into root conversation via SDK
      if (anchorFoundIdentity === null) {
        const root = await harness.root(BACKGROUND_CONTEXT);
        await root.commit(async (tx) => {
          await tx.appendEntry(root.id, {
            kind: "aegis.lineage_anchor",
            data: {
              runtimeEpoch: epochBox.current,
              traceIdentity: epoch.trace_identity,
              createdAt: nowFn(),
            },
          });
        }, BACKGROUND_CONTEXT);
        advancePairedManifest(govDb, {
          tracePath,
          watermark: Math.max(1, currentWatermark + 1),
          now: nowFn(),
        });
      }

      // STEP 5: Bidirectional reconciliation (still BEFORE scheduling release!)
      const reconciledQuarantinedEffects: string[] = [];

      // 5a: Check all unclaimed READY effects of active epoch against Pi task records
      const readyRows = govDb
        .prepare(
          `SELECT e.effect_id, p.tool_task_id, a.approval_id
             FROM effects e
             JOIN approvals a ON a.approval_id = e.approval_id
             JOIN proposals p ON p.proposal_id = a.proposal_id
            WHERE p.runtime_epoch = ? AND e.state = 'READY'`,
        )
        .all(epochBox.current) as Array<{ effect_id: string; tool_task_id: string; approval_id: string }>;

      for (const r of readyRows) {
        const tid = Number(r.tool_task_id) as TaskId;
        const taskRec = await harness.getTask(tid, BACKGROUND_CONTEXT);
        const isTerminalOrGone = !taskRec || taskRec.state.status === "terminal" || taskRec.abortRequested;
        if (isTerminalOrGone) {
          const q = quarantineReadyEffect(govDb, {
            effectId: r.effect_id,
            reason: !taskRec ? "pi_task_not_found_on_recovery" : "pi_tool_terminated_before_claim",
            now: nowFn(),
          });
          if (q) reconciledQuarantinedEffects.push(r.effect_id);
          const outboxRow = govDb
            .prepare("SELECT state FROM signal_outbox WHERE approval_id = ?")
            .get(r.approval_id) as { state: string } | undefined;
          if (outboxRow?.state === "PENDING") {
            recordOutboxDeliveryOutcome(govDb, {
              approvalId: r.approval_id,
              sdkOutcome: !taskRec ? "not_found" : "closed",
              taskObservedDecisionOrFinished: false,
              reason: !taskRec ? "pi_task_not_found_on_recovery" : "pi_tool_terminated_before_claim",
              now: nowFn(),
            });
          }
        }
      }

      // 5b: V04 Chat Command cross-DB reconciliation strictly BEFORE scheduling release / intake open!
      // Queries Pi's durable submissions via Tx.submissionByRequest (covers queued, placed, and completed submissions)
      // without calling resume(). Never infers admission from message text or last message!
      const reconciledChatCommands: ChatCommandReconcileReport[] = [];
      const unreconciledChats = listUnreconciledChatCommands(govDb, epochBox.current);
      for (const cmd of unreconciledChats) {
        const cidNum = Number(cmd.conversation_id) as ConversationId;
        const injectedFailure = config.injectChatReconcileReadFailure?.(cmd) ?? null;
        if (injectedFailure) {
          markChatCommandPendingReconcile(govDb, {
            commandId: cmd.command_id,
            reason: injectedFailure,
            now: nowFn(),
          });
          reconciledChatCommands.push({
            commandId: cmd.command_id,
            chatKey: cmd.chat_key,
            conversationId: cmd.conversation_id,
            piRequestId: cmd.pi_request_id,
            outcome: "pending_reconcile",
            reason: injectedFailure,
          });
          continue;
        }
        if (!Number.isFinite(cidNum)) {
          markChatCommandPendingReconcile(govDb, {
            commandId: cmd.command_id,
            reason: "invalid_conversation_id",
            now: nowFn(),
          });
          reconciledChatCommands.push({
            commandId: cmd.command_id,
            chatKey: cmd.chat_key,
            conversationId: cmd.conversation_id,
            piRequestId: cmd.pi_request_id,
            outcome: "pending_reconcile",
            reason: "invalid_conversation_id",
          });
          continue;
        }
        try {
          const conv = await harness.conversation(cidNum, BACKGROUND_CONTEXT);
          if (!conv) {
            markChatCommandPendingReconcile(govDb, {
              commandId: cmd.command_id,
              reason: "conversation_missing_on_reconcile",
              now: nowFn(),
            });
            reconciledChatCommands.push({
              commandId: cmd.command_id,
              chatKey: cmd.chat_key,
              conversationId: cmd.conversation_id,
              piRequestId: cmd.pi_request_id,
              outcome: "pending_reconcile",
              reason: "conversation_missing_on_reconcile",
            });
            continue;
          }
          const subRec = await conv.commit(
            async (tx) => tx.submissionByRequest(cidNum, cmd.pi_request_id),
            BACKGROUND_CONTEXT,
          );
          if (subRec) {
            if (subRec.type !== "input" || subRec.conversationId !== cidNum) {
              markChatCommandPendingReconcile(govDb, {
                commandId: cmd.command_id,
                reason: "pi_submission_lineage_conflict",
                now: nowFn(),
              });
              reconciledChatCommands.push({
                commandId: cmd.command_id,
                chatKey: cmd.chat_key,
                conversationId: cmd.conversation_id,
                piRequestId: cmd.pi_request_id,
                outcome: "pending_reconcile",
                reason: "pi_submission_lineage_conflict",
              });
            } else {
              recordChatCommandAdmitted(govDb, {
                commandId: cmd.command_id,
                submissionId: Number(subRec.id),
                reconciled: true,
                now: nowFn(),
              });
              reconciledChatCommands.push({
                commandId: cmd.command_id,
                chatKey: cmd.chat_key,
                conversationId: cmd.conversation_id,
                piRequestId: cmd.pi_request_id,
                outcome: "admitted_backfilled",
                submissionId: Number(subRec.id),
              });
            }
          } else {
            // Provably absent on verified same-lineage active epoch: verify permission is still valid.
            const convScope = govDb
              .prepare(
                "SELECT scope_id, principal_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?",
              )
              .get(epochBox.current, cmd.conversation_id) as { scope_id: string; principal_id: string } | undefined;
            const scope = convScope
              ? (govDb.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(convScope.scope_id) as ScopeRow | undefined)
              : undefined;
            const permOk =
              Boolean(convScope && scope) &&
              convScope!.principal_id === cmd.principal_id &&
              scope!.cancelled === 0 &&
              isPrincipalAuthorizedForScope(scope!, cmd.principal_id);
            if (!permOk) {
              markChatCommandPendingReconcile(govDb, {
                commandId: cmd.command_id,
                reason: "permission_invalid_during_reconcile",
                now: nowFn(),
              });
              reconciledChatCommands.push({
                commandId: cmd.command_id,
                chatKey: cmd.chat_key,
                conversationId: cmd.conversation_id,
                piRequestId: cmd.pi_request_id,
                outcome: "pending_reconcile",
                reason: "permission_invalid_during_reconcile",
              });
            } else {
              reconciledChatCommands.push({
                commandId: cmd.command_id,
                chatKey: cmd.chat_key,
                conversationId: cmd.conversation_id,
                piRequestId: cmd.pi_request_id,
                outcome: "kept_registered",
                reason: "provably_unadmitted_safe_to_retry",
              });
            }
          }
        } catch (err) {
          const reason = `pi_reconcile_read_error:${err instanceof Error ? err.message : String(err)}`;
          markChatCommandPendingReconcile(govDb, {
            commandId: cmd.command_id,
            reason,
            now: nowFn(),
          });
          reconciledChatCommands.push({
            commandId: cmd.command_id,
            chatKey: cmd.chat_key,
            conversationId: cmd.conversation_id,
            piRequestId: cmd.pi_request_id,
            outcome: "pending_reconcile",
            reason,
          });
        }
      }

      // 5c: W2-S3 Managed File Import receipt-loss reconciliation strictly BEFORE scheduling release!
      const reconciledFileImports: FileImportReconcileReport[] = config.managedWorkspaceImporter
        ? config.managedWorkspaceImporter.reconcilePendingImportsOnStartup(govDb, epochBox.current, nowFn())
        : [];

      // STEP 6: Release recovery scheduling and open intake
      const report: StartupReport = {
        health: "READY",
        runtimeEpoch: epochBox.current,
        traceIdentity: epoch.trace_identity,
        govPragmas: opened.pragmas,
        recoveredSubmittingToUnknown,
        expiredApprovals,
        chargedBoundReservations,
        pairedCheck,
        reconciledQuarantinedEffects,
        reconciledChatCommands,
        reconciledFileImports,
        selfCheckErrors: [],
        schedulingBeforeRelease: inspBeforeRelease.scheduling,
      };

      const host = new AegisHostRuntime({
        config: effectiveConfig,
        attachments,
        customMcp,
        govDb,
        harness,
        telemetry,
        modelsController,
        lock,
        startupReport: report,
        tracePath,
        govPath,
        epochBox,
        taskBudgetOwner,
        conversationBudgetOwner,
        knownTaskConversation,
        workerTasksByParent,
        changeListeners,
        liveStreamOverlay,
        lastStreamMetrics,
        activeSkillLockKeyByConv,
        now: nowFn,
      });

      const watchRoutineResult = (target: {
        triggerId: string; routineId: string; conversationId: string; submissionId: number;
      }): void => {
        void (async () => {
          try {
            if (host.#closed) return;
            const submission = await host.harness.submission(target.submissionId as SubmissionId, BACKGROUND_CONTEXT);
            if (!submission) return;
            const result = await submission.wait(BACKGROUND_CONTEXT);
            if (String(result.conversationId) !== target.conversationId) return;
            let summary = lastStreamMetrics.get(target.conversationId)?.errorCode ?? "routine_run_error";
            if (result.status === "done") {
              const conv = await host.harness.conversation(result.conversationId, BACKGROUND_CONTEXT);
              const page = await conv?.entries({ minEntryId: result.answer, maxEntryId: result.answer }, 1, undefined, BACKGROUND_CONTEXT);
              summary = page?.items.flatMap((entry) => entry.model ?? []).flatMap((message) =>
                message.role === "assistant" ? message.content.flatMap((block) => block.type === "text" ? [block.text] : []) : [],
              ).join(" ").trim() || "completed";
            }
            if (host.#closed) return;
            const status = result.status === "done" ? "SUCCEEDED" : "FAILED";
            recordRoutineTriggerCompletion(govDb!, { ...target, status, summary, now: nowFn() });
            emitChange({
              conversationId: target.conversationId, kind: "governance",
              detail: { routineId: target.routineId, triggerId: target.triggerId, status },
            });
          } catch {
            // Closing the host leaves the exact admitted submission available for a future watcher.
          }
        })();
      };
      if (config.routinesEnabled) {
        const poller = new RoutinePoller({
          govDb,
          now: nowFn,
          intervalMs: config.routinePollIntervalMs ?? 30_000,
          precheck: stageThree ? createRoutinePrecheck({
            db: govDb, vault: config.vault, now: nowFn, workspaceRoot: config.workspaceReadRoot,
            workspacePaths: config.workspaceReadPaths, workspaceProtectedDataDir: absDataDir,
            imap: () => typeof config.imapEndpoint === "function" ? config.imapEndpoint() : config.imapEndpoint ?? null,
            github: () => typeof config.githubMcpBridge === "function" ? config.githubMcpBridge() : config.githubMcpBridge ?? null,
          }) : undefined,
          admitTrigger: async ({ routine, trigger }) => {
            const conv = await host.createManagedConversation({
              principalId: routine.principal_id,
              scopeId: routine.scope_id,
              slotName: "router",
            });
            const convIdStr = String(conv.id);
            const res = await host.submitChatCommand({
              principalId: routine.principal_id,
              runtimeEpoch: host.runtimeEpoch,
              conversationId: convIdStr,
              chatKey: trigger.correlation_key,
              content: `[例程触发 #${trigger.run_number ?? 1} · ${routine.name}] ${routine.prompt}`,
            });
            if (res.ok && res.status === "ADMITTED") {
              const submissionId = res.submissionId;
              if (submissionId !== null && submissionId !== undefined) {
                setImmediate(() => watchRoutineResult({
                  triggerId: trigger.trigger_id, routineId: routine.routine_id,
                  conversationId: convIdStr, submissionId,
                }));
              }
              return {
                outcome: "ADMITTED",
                conversationId: convIdStr,
                piRequestId: res.piRequestId,
                submissionId: res.submissionId ?? null,
              };
            }
            if (res.status === "PENDING_RECONCILE") {
              return {
                outcome: "PENDING_RECONCILE",
                conversationId: convIdStr,
                piRequestId: res.piRequestId,
                reason: res.message ?? res.code,
              };
            }
            return {
              outcome: "FAILED",
              conversationId: convIdStr,
              piRequestId: res.piRequestId,
              reason: res.message ?? res.code,
            };
          },
        });
        poller.reconcileTriggersWithChatCommands(epochBox.current);
        host.#routinePoller = poller;
      }

      // W2-S1: Allow caller (e.g. formal entrypoint) to bind hostRef and connect MCP/connector dependencies
      // STRICTLY BEFORE harness.resume() releases any suspended/recovered Pi tasks!
      await shadow?.reconcile(storage, harness);
      host.#shadow = shadow;
      if (stageThree && config.skillDrafting === true) host.#draftCandidateSummary = async (req) => {
        const { principalId, scopeId, conversationId, candidateId, payload } = req;
        const runtimeEpoch = epochBox.current;
        const slot = config.modelSlots.find((s) => s.pool === "summary" && s.slotName === "summary" && s.outboundAuthorized);
        const model = slot && modelsController.models.getModel(slot.provider, slot.modelId);
        if (!slot || !model) throw new Error("candidate_model_unavailable");
        if (principalId !== defaultPrincipalId || !hasProductionConversation(govDb!, { runtimeEpoch, principalId, scopeId, conversationId }) ||
            !checkConversationModelDisclosure(govDb!, { runtimeEpoch, principalId, scopeId, conversationId,
              provider: slot.provider, modelId: slot.modelId, baseUrl: slot.baseUrl, slotName: slot.slotName, now: nowFn() }).ok) {
          throw new Error("candidate_summary_disclosure_denied");
        }
        if (scanBufferInMemory(payload, config.vault.registeredSlotMarkersForAudit()).totalForbiddenHits) throw new Error("candidate_summary_scan_blocked");
        const ownerTaskId = `candidate-summary:${candidateId}`;
        govDb!.prepare(`INSERT OR IGNORE INTO budget_pool_bindings(runtime_epoch, owner_task_id, principal_id, scope_id, pool)
          VALUES (?, ?, ?, ?, 'summary')`).run(runtimeEpoch, ownerTaskId, principalId, scopeId);
        const taskId = --offlineSequence;
        offlineSummaries.set(taskId, { owner: { conversationId, ownerTaskId, purpose: "summary" }, principalId, scopeId, epoch: runtimeEpoch, dreaming: false });
        try {
          return await telemetry.startSpan({
            name: "pi.durable.phase",
            attributes: { "task.id": taskId, "task.name": "aegis.host.summary", phase: "summarize" },
          }, async (span) => {
            const result = await modelsController.models.completeSimple(model, {
              systemPrompt: "Write a revised Skill as plain Markdown using the four JSON fields as reference data. Return Markdown only. Omit scripts, executable commands and code fences.",
              messages: [{ role: "user", content: payload, timestamp: nowFn() }],
            }, { telemetry: span, signal: AbortSignal.timeout(15_000), maxTokens: 2048 });
            if (result.stopReason !== "stop") throw new Error("candidate_summary_failed");
            return result.content.flatMap((item) => item.type === "text" ? [item.text] : []).join("").trim();
          });
        } finally {
          offlineSummaries.delete(taskId);
        }
      };
      if (stageThree) host.#summarizeHandoff = async (target, payload, requestKey, signal) => {
        const slot = config.modelSlots.find((entry) => entry.pool === "summary" && entry.slotName === "summary" && entry.outboundAuthorized);
        const model = slot && modelsController.models.getModel(slot.provider, slot.modelId);
        if (!slot || !model || signal.aborted) return null;
        const ownerTaskId = "handoff-summary:" + sha256Hex(canonicalJson([target.runtimeEpoch, target.principalId, target.conversationId, requestKey]));
        govDb!.prepare(`INSERT OR IGNORE INTO budget_pool_bindings(runtime_epoch, owner_task_id, principal_id, scope_id, pool)
          VALUES (?, ?, ?, ?, 'summary')`).run(target.runtimeEpoch, ownerTaskId, target.principalId, target.scopeId);
        const taskId = --offlineSequence;
        offlineSummaries.set(taskId, { owner: { conversationId: target.conversationId, ownerTaskId, purpose: "summary" },
          principalId: target.principalId, scopeId: target.scopeId, epoch: target.runtimeEpoch, dreaming: false });
        try {
          return await telemetry.startSpan({
            name: "pi.durable.phase",
            attributes: { "task.id": taskId, "task.name": "aegis.host.summary", phase: "summarize" },
          }, async (span) => {
            const response = await modelsController.models.completeSimple(model, {
              systemPrompt: HANDOFF_SYSTEM_PROMPT,
              messages: [{ role: "user", content: payload, timestamp: nowFn() }],
            }, { telemetry: span, signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), maxTokens: Math.min(slot.maxTokens, 2048) });
            if (response.stopReason !== "stop") return null;
            const text = response.content.flatMap((item) => item.type === "text" ? [item.text] : []).join("");
            try { return formatHandoff(JSON.parse(text), host.#transcriptSanitizer()); }
            catch { return null; }
          });
        } finally {
          offlineSummaries.delete(taskId);
        }
      };
      host.#background = background;
      host.#codeMode = codeMode;
      host.#sandboxJobs = sandboxJobs;
      if (stageThree) {
        host.#dreaming = new DreamingPoller({
          db: govDb, epoch: () => epochBox.current, now: nowFn,
          hours: config.dreamingQuietHours ?? { zone: config.zone ?? "Asia/Hong_Kong", start: "01:00", end: "05:00" },
          taskLimitMu: config.defaultTaskLimitMu, dayLimitMu: config.defaultDayLimitMu,
          budgetZone: config.zone ?? DEFAULT_TIME_ZONE, checkpoint: config.onDreamingReserved,
          staleDays: config.dreamingStaleDays,
          summarize: config.dreamingSummary ? summarizeDreaming : undefined,
          markers: () => config.vault.registeredSlotMarkersForAudit(),
        });
      }
      if (sandboxJobs) {
        const reconciled = await sandboxJobs.reconcile();
        if (reconciled.conflicts) throw new Error("Stage three Docker resources require reconciliation.");
      }
      await background?.sweep(true);
      if (config.followActiveModelSlots) {
        host.#explicitThinkingOff = explicitThinkingOff;
        const scoped = govDb.prepare("SELECT conversation_id FROM conversation_scopes WHERE runtime_epoch = ?").all(epochBox.current);
        for (const row of scoped) {
          const id = String(row.conversation_id);
          const state = await harness.snapshot(AgentDoc, Number(id) as ConversationId, BACKGROUND_CONTEXT);
          if (state?.thinkingLevel === "off") explicitThinkingOff.add(id);
        }
      }
      if (config.beforeResume) {
        await config.beforeResume(host);
      }
      await customMcp?.reconnectEnabled();

      // Enable Pi scheduler ONLY AFTER Steps 1-5 and beforeResume connector readiness passed
      harness.resume();
      host.#schedulingReleased = true;
      host.#startMaintenanceLoop();
      host.#dreaming?.start();
      await background?.sweep();
      if (!config.pauseOutboxDelivery) {
        await host.deliverPendingOutbox();
      }
      if (host.#routinePoller) {
        const admitted = govDb.prepare([
          "SELECT t.trigger_id, t.routine_id, t.conversation_id, t.submission_id",
          "FROM routine_triggers t JOIN chat_commands c ON c.chat_key = t.correlation_key",
          "AND c.conversation_id = t.conversation_id AND c.submission_id = t.submission_id",
          "WHERE t.state = 'ADMITTED' AND c.runtime_epoch = ?",
        ].join(" ")).all(epochBox.current) as Array<{
          trigger_id: string; routine_id: string; conversation_id: string; submission_id: number;
        }>;
        for (const trigger of admitted) {
          watchRoutineResult({
            triggerId: trigger.trigger_id, routineId: trigger.routine_id,
            conversationId: trigger.conversation_id, submissionId: trigger.submission_id,
          });
        }
        host.#routinePoller.start();
      }

      if (hasStageTwoCapabilities(egressPolicy.stage)) {
        host.#todoReminderPoller = new TodoReminderPoller({
          govDb,
          now: nowFn,
          pollIntervalMs: config.todoReminderPollIntervalMs,
          onFired: (principalId) => {
            for (const listener of host.#todoReminderListeners) listener(principalId);
          },
        });
        host.#todoReminderPoller.start();
      }
      if (attachments) onSourceReadGrantRevoked(govDb, (owner) => host.sweepAttachments(owner));
      return host;
    } catch (err) {
      await customMcp?.close().catch(() => {});
      if (harness) {
        await harness.close(BACKGROUND_CONTEXT).catch(() => {});
      }
      await codeMode?.close().catch(() => {});
      if (govDb) {
        try {
          govDb.close();
        } catch {
          // ignore
        }
      }
      await lock.release().catch(() => {});
      throw err;
    }
  }

  /**
   * Explicitly isolates the old epoch & rotates to a brand new epoch after
   * a trace replacement/rollback mismatch was detected on startup (F03).
   * Updates the shared epochBox so Models, aegis-policy, and runtime all use newEpoch immediately.
   */
  async rotateEpochAfterMismatch(reason: string): Promise<{
    retiredEpoch: string;
    newEpoch: string;
    quarantinedReadyEffectIds: string[];
    isolatedOutboxIds: string[];
    preservedHeldReservationIds: string[];
  }> {
    const res = isolateAndRotateEpoch(this.govDb, { reason, now: this.#now() });
    this.#epochBox.current = res.newEpoch.runtime_epoch;
    this.#taskBudgetOwner.clear();
    this.#conversationBudgetOwner.clear();

    const root = await this.harness.root(BACKGROUND_CONTEXT);
    await root.commit(async (tx) => {
      await tx.appendEntry(root.id, {
        kind: "aegis.lineage_anchor",
        data: {
          runtimeEpoch: res.newEpoch.runtime_epoch,
          traceIdentity: res.newEpoch.trace_identity,
          createdAt: this.#now(),
          rotatedFrom: res.retiredEpoch,
        },
      });
    }, BACKGROUND_CONTEXT);
    await this.syncPairedManifestWatermark();
    this.#health = "READY";
    if (!this.config.pauseOutboxDelivery) {
      this.#outboxDeliveryEnabled = true;
    }
    this.harness.resume();
    this.#schedulingReleased = true;
    this.#startMaintenanceLoop();
    return {
      retiredEpoch: res.retiredEpoch,
      newEpoch: res.newEpoch.runtime_epoch,
      quarantinedReadyEffectIds: res.quarantinedReadyEffectIds,
      isolatedOutboxIds: res.isolatedOutboxIds,
      preservedHeldReservationIds: res.preservedHeldReservationIds,
    };
  }

  async createManagedConversation(opts?: {
    scopeId?: string;
    principalId?: string;
    slotName?: "router" | "worker";
    budgetTaskId?: string;
    modelProbeOnly?: boolean;
  }): Promise<Conversation> {
    const slot =
      this.config.modelSlots.find((s) => s.slotName === (opts?.slotName ?? "router")) ??
      this.config.modelSlots[0];
    if (!slot) {
      throw new Error("No model slots configured");
    }
    const principalId = opts?.principalId ?? this.#defaultPrincipalId;
    const scopeId = opts?.modelProbeOnly ? mintId(MODEL_PROBE_SCOPE_PREFIX) : opts?.scopeId ?? this.#defaultScopeId;
    if (opts?.modelProbeOnly) {
      ensureScope(this.govDb, { scopeId, allowedPrincipals: [principalId], allowedTools: [], allowedTargets: [] });
    }
    const conv = await this.harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: {
          model: { provider: slot.provider, modelId: slot.modelId },
          thinkingLevel: opts?.modelProbeOnly ? "off" : this.config.followActiveModelSlots ? undefined : slot.thinkingLevel,
          ...(opts?.modelProbeOnly ? { modelTools: [] } : {}),
        },
      },
      BACKGROUND_CONTEXT,
    );
    registerConversationScope(this.govDb, {
      conversationId: String(conv.id),
      scopeId,
      principalId,
      runtimeEpoch: this.#epochBox.current,
      now: this.#now(),
    });
    if (opts?.modelProbeOnly) this.#explicitThinkingOff.add(String(conv.id));
    const effectiveBudgetTaskId = opts?.budgetTaskId ?? `host-task:${this.#epochBox.current}:conv:${conv.id}`;
    this.bindConversationBudgetOwner(conv.id, effectiveBudgetTaskId, opts?.slotName ?? "router", { overwrite: true });
    await this.syncPairedManifestWatermark();
    return conv;
  }

  async conversationThinking(conversationId: string, requested?: unknown) {
    if (this.config.egressPolicy?.stage !== 3 || !this.#allowsProduction(conversationId)) return null;
    const conv = await this.harness.conversation(Number(conversationId) as ConversationId, BACKGROUND_CONTEXT);
    if (!conv) return null;
    const agent = await this.harness.snapshot(AgentDoc, conv.id, BACKGROUND_CONTEXT);
    const purpose = getPersistedBudgetBinding(this.govDb, {
      runtimeEpoch: this.runtimeEpoch, bindingKind: "CONVERSATION", bindingKey: conversationId,
    })?.purpose;
    const slot = this.config.modelSlots.find((entry) => entry.provider === agent?.model?.provider &&
      entry.slotName === (purpose === "worker" ? "worker" : "router") && (entry.pool ?? "prod") === "prod");
    const model = slot ? { slotName: slot.slotName, modelId: slot.modelId, contextWindow: slot.contextWindow } : null;
    const supported = slot ? operatorThinkingLevels(slot.provider, slot.modelId) : ["off"] as const;
    if (requested !== undefined) {
      const level = supported.find((value) => value === requested);
      if (!level) return null;
      await conv.configure({ thinkingLevel: level }, BACKGROUND_CONTEXT);
      if (level === "off") this.#explicitThinkingOff.add(conversationId);
      else this.#explicitThinkingOff.delete(conversationId);
      this.emitConversationChange({ conversationId, kind: "pi_view" });
      return { level, supported, model };
    }
    return { level: supported.find((value) => value === (agent?.thinkingLevel ?? slot?.thinkingLevel)) ?? "off", supported, model };
  }

  getConversationBudgetTaskId(conversationId: string, runtimeEpoch?: string): string | null {
    const targetEpoch = runtimeEpoch ?? this.#epochBox.current;
    if (targetEpoch === this.#epochBox.current) {
      const cid = Number(conversationId);
      if (Number.isFinite(cid)) {
        const cached = this.#conversationBudgetOwner.get(cid);
        if (cached) return cached.ownerTaskId;
      }
    }
    const row = getPersistedBudgetBinding(this.govDb, {
      runtimeEpoch: targetEpoch,
      bindingKind: "CONVERSATION",
      bindingKey: conversationId,
    });
    return row?.owner_task_id ?? null;
  }

  get shadowReplayAvailable(): boolean {
    return Boolean(this.#shadow?.slot) && this.isAcceptingCommands;
  }

  get shadowBatchAvailable(): boolean {
    return Boolean(this.#shadow?.batchSlot) && this.isAcceptingCommands;
  }

  get skillDraftingAvailable(): boolean {
    return Boolean(this.#draftCandidateSummary) && this.isAcceptingCommands &&
      this.config.modelSlots.some((slot) => slot.pool === "summary" && slot.slotName === "summary" && slot.outboundAuthorized);
  }

  canReviewCandidateDraftSource(source: Parameters<ShadowReplay["canReviewSource"]>[0]) {
    if (!this.skillDraftingAvailable || source.principalId !== this.#defaultPrincipalId ||
        source.runtimeEpoch !== this.runtimeEpoch || !hasProductionConversation(this.govDb, source)) return false;
    const slot = this.config.modelSlots.find((s) => s.pool === "summary" && s.slotName === "summary" && s.outboundAuthorized);
    return Boolean(slot && checkConversationModelDisclosure(this.govDb, {
      ...source, provider: slot.provider, modelId: slot.modelId, baseUrl: slot.baseUrl, slotName: slot.slotName, now: this.config.now?.() ?? Date.now(),
    }).ok);
  }

  async draftCandidate(actor: { principalId: string; scopeId: string; runtimeEpoch: string }, candidateId: string, digest: string, hint: string) {
    if (!this.skillDraftingAvailable || !this.#draftCandidateSummary) throw new Error("candidate_model_unavailable");
    if (actor.principalId !== this.#defaultPrincipalId) throw new SkillCandidateError(403, "candidate_management_forbidden");
    if (this.#draftingCandidates.has(candidateId)) throw new Error("candidate_drafting_busy");
    const markers = () => this.config.vault.registeredSlotMarkersForAudit();
    const request = candidateDraftRequest(this.govDb, actor, candidateId, digest, hint, markers());
    const promise = this.#draftCandidateSummary({ ...actor, candidateId, conversationId: request.conversationId,
      payload: JSON.stringify(request.payload) });
    this.#draftingCandidates.set(candidateId, promise);
    try {
      const body = await promise;
      const current = candidateDraftRequest(this.govDb, actor, candidateId, digest, hint, markers());
      if (current.activeVersion !== request.activeVersion) throw new SkillCandidateError(409, "candidate_version_conflict");
      return editSkillCandidate(this.govDb, actor, candidateId, digest, body, markers());
    } finally { this.#draftingCandidates.delete(candidateId); }
  }

  reviewShadowBatches(input: Parameters<ShadowReplay["reviewBatches"]>[0]) {
    return this.#shadow?.reviewBatches(input) ?? [];
  }

  replayShadowBatch(input: Parameters<ShadowReplay["startBatch"]>[1]) {
    if (!this.#shadow || !this.isAcceptingCommands) throw new Error("shadow_unavailable");
    return this.#shadow.startBatch(this.harness, input, this.config.onShadowCheckpoint);
  }

  reviewShadow(input: Parameters<ShadowReplay["review"]>[0]) {
    return this.#shadow?.review(input) ?? null;
  }

  canReviewShadowSource(input: Parameters<ShadowReplay["canReviewSource"]>[0]): boolean {
    return this.#shadow?.canReviewSource(input) ?? false;
  }

  async replayShadow(input: {
    principalId: string; scopeId: string; parentConversationId: string; forkEntryId: number;
    candidateSha256: string; instructions: string; recording: ShadowRecording;
  }) {
    if (!this.#shadow || !this.isAcceptingCommands) throw new Error("shadow_unavailable");
    return this.#shadow.start(this.harness, input, this.config.onShadowCheckpoint);
  }

  #allowsProduction(conversationId: string): boolean {
    return !isShadowConversation(this.govDb, conversationId) && (this.config.egressPolicy?.stage !== 3 || hasProductionConversation(this.govDb, {
      runtimeEpoch: this.runtimeEpoch, conversationId,
    }));
  }

  #conversationIdentity(conversationId: string, principalId?: string) {
    const runtimeEpoch = this.runtimeEpoch;
    const row = this.govDb.prepare(`
      SELECT c.principal_id, c.scope_id, c.created_at
      FROM conversation_scopes c LEFT JOIN conversation_metadata m USING (runtime_epoch, conversation_id)
      WHERE c.runtime_epoch = ? AND c.conversation_id = ? AND m.deleted_at IS NULL
    `).get(runtimeEpoch, conversationId) as { principal_id: string; scope_id: string; created_at: number } | undefined;
    if (!row || (principalId !== undefined && principalId !== row.principal_id) || row.scope_id.startsWith(MODEL_PROBE_SCOPE_PREFIX)) return null;
    const target = { runtimeEpoch, conversationId, principalId: row.principal_id, scopeId: row.scope_id, createdAt: row.created_at };
    return hasProductionConversation(this.govDb, target) ? target : null;
  }

  #hasReadableConversationSources(target: ConversationTarget & { scopeId: string }): boolean {
    return verifyAllConversationSourcesReadAuthorized(this.govDb, {
      ...target, conversationIds: findRelatedConversationIdsByOwnerTask(this.govDb, target.runtimeEpoch, target.conversationId),
      now: this.#now(),
    }).ok;
  }

  get attachmentsAvailable() { return Boolean(this.#attachments); }

  #attachmentSlot(conversationId: string, runtimeEpoch: string) {
    const purpose = getPersistedBudgetBinding(this.govDb, {
      runtimeEpoch, bindingKind: "CONVERSATION", bindingKey: conversationId,
    })?.purpose ?? "router";
    return this.config.modelSlots.find((entry) => entry.slotName === purpose && (entry.pool ?? "prod") === "prod");
  }

  getAttachmentDestination(conversationId: string, runtimeEpoch: string) {
    const slot = this.#attachmentSlot(conversationId, runtimeEpoch);
    return slot?.outboundAuthorized ? { modelId: slot.modelId, fingerprint: sha256Hex(attachmentDestination(slot)) } : null;
  }

  uploadAttachment(target: ConversationTarget, filename: string, mime: string, bytes: Buffer) {
    const owned = this.#conversationIdentity(target.conversationId, target.principalId);
    if (!this.isAcceptingCommands || !this.#attachments || !owned || owned.runtimeEpoch !== target.runtimeEpoch ||
        !this.#hasReadableConversationSources(owned)) return null;
    try { return this.#attachments.upload(owned, filename, mime, bytes, this.#now()); }
    catch (error) { return { error: error instanceof AttachmentError ? error.message : "attachment_upload_failed" }; }
  }

  accessAttachment(attachmentId: string, principalId: string, discard = false) {
    const row = this.#attachments?.get(attachmentId);
    if (!this.#attachments || !row || row.principal_id !== principalId) return null;
    const owned = this.#conversationIdentity(row.conversation_id, principalId);
    if (!owned || !attachmentBelongsTo(row, owned) || !this.#hasReadableConversationSources(owned)) return null;
    if (discard) {
      if (row.chat_key_digest !== null) return null;
      this.#attachments.discardStaged(row, this.#now());
      return { metadata: publicAttachment(row), bytes: Buffer.alloc(0) };
    }
    try { return { metadata: publicAttachment(row), bytes: this.#attachments.read(row) }; }
    catch { return null; }
  }

  sweepAttachments(scope?: { principalId: string; scopeId: string }) {
    if (!this.#attachments) return;
    const db = this.govDb;
    const epoch = this.runtimeEpoch;
    const owners = db.prepare(`
      SELECT DISTINCT conversation_id, principal_id FROM conversation_attachments
      WHERE deleted_at IS NULL AND runtime_epoch = ? ${scope ? "AND principal_id = ? AND scope_id = ?" : ""}
    `).all(epoch, ...(scope ? [scope.principalId, scope.scopeId] : []));
    const revoke = db.prepare(`
      UPDATE conversation_attachments SET deleted_at = ?, extracted_text_preview = NULL
      WHERE runtime_epoch = ? AND conversation_id = ? AND principal_id = ? AND deleted_at IS NULL
    `);
    const now = this.#now();
    for (const owner of owners) {
      const id = String(owner.conversation_id);
      const principalId = String(owner.principal_id);
      const target = this.#conversationIdentity(id, principalId);
      if (!target || !this.#hasReadableConversationSources(target)) revoke.run(now, epoch, id, principalId);
    }
    this.#attachments.purge(now);
  }

  getConversationTitle(target: ConversationTarget, scopeId: string): string | null {
    const metadata = getConversationMetadata(this.govDb, target);
    if (!metadata?.title || metadata.deleted_at !== null) return null;
    if (!this.#hasReadableConversationSources({ ...target, scopeId })) return null;
    return metadata.title;
  }

  #transcriptSanitizer() {
    const markers = [...this.config.vault.registeredSecretMarkersForAudit(), ...(this.config.consoleCredentials?.values() ?? [])];
    return (value: string): string => {
      try { this.config.webSearch?.guard(value); } catch { return "[credential_redacted]"; }
      return sanitizeConversationText(value, markers);
    };
  }

  #queueConversationIndex(conversationId: string): Promise<void> {
    if (this.#closed || this.config.egressPolicy?.stage !== 3) return Promise.resolve();
    const previous = this.#conversationIndexing.get(conversationId) ?? Promise.resolve();
    const task = previous.then(() => this.#indexConversation(conversationId)).catch(() => {
      // Search can retry indexing without changing the outcome of an already admitted chat.
    }).finally(() => {
      if (this.#conversationIndexing.get(conversationId) === task) this.#conversationIndexing.delete(conversationId);
    });
    this.#conversationIndexing.set(conversationId, task);
    return task;
  }

  async #indexConversation(conversationId: string) {
    if (this.#closed) return;
    const target = this.#conversationIdentity(conversationId);
    if (!target) return;
    const metadata = getConversationMetadata(this.govDb, target);
    if (!this.#hasReadableConversationSources(target)) {
      if (metadata?.indexed_through_id != null) purgeConversationSearch(this.govDb, target);
      return;
    }
    const { principalId, scopeId } = target;
    const watermark = getSourceReadRevocationWatermark(this.govDb, principalId, scopeId);
    const after = metadata?.indexed_through_id ?? 0;
    const conv = await this.harness.conversation(Number(conversationId) as ConversationId, BACKGROUND_CONTEXT);
    if (!conv) return;
    const transcript = await readTranscriptEntries(conv, after);
    if (target.runtimeEpoch !== this.runtimeEpoch || !hasProductionConversation(this.govDb, target) ||
        watermark !== getSourceReadRevocationWatermark(this.govDb, principalId, scopeId)) return;
    if (!this.#hasReadableConversationSources(target)) {
      if (metadata?.indexed_through_id != null) purgeConversationSearch(this.govDb, target);
      return;
    }
    const current = getConversationMetadata(this.govDb, target);
    if ((current?.indexed_through_id ?? null) !== (metadata?.indexed_through_id ?? null) ||
        (current?.indexed_through_id !== null && transcript.latest === after && metadata)) return;
    const sanitize = this.#transcriptSanitizer();
    const rows = transcript.messages.map((message) => ({ ...message, text: sanitize(message.text) }));
    const firstUser = rows.find(({ role }) => role === "user");
    advanceConversationIndex(this.govDb, target, { cursor: transcript.latest, now: this.#now(),
      reset: current?.indexed_through_id == null, rows: rows.filter(({ text }) => text.trim() && text !== "[credential_redacted]"),
      title: !current?.title && firstUser ? defaultConversationTitle(firstUser.text) : undefined });
  }

  async searchConversations(principalId: string, query: string) {
    const runtimeEpoch = this.runtimeEpoch;
    const owned = this.govDb.prepare(`
      SELECT c.conversation_id, m.indexed_through_id
      FROM conversation_scopes c LEFT JOIN conversation_metadata m USING (runtime_epoch, conversation_id)
      WHERE c.runtime_epoch = ? AND c.principal_id = ? AND m.deleted_at IS NULL AND c.scope_id NOT LIKE 'scope:model-test:%'
    `).all(runtimeEpoch, principalId);
    for (const row of owned) {
      const id = String(row.conversation_id);
      if (row.indexed_through_id == null) await this.#queueConversationIndex(id);
      else await this.#conversationIndexing.get(id);
    }
    if (runtimeEpoch !== this.runtimeEpoch) return [];
    const terms = [...new Set(normalizeConversationSearch(query).split(/\s+/u).filter(Boolean))];
    if (!terms.length) return [];
    const results: Array<{ conversationId: string; runtimeEpoch: string; title: string | null; archived: boolean; snippet: string }> = [];
    for (const match of findConversationMatches(this.govDb, { runtimeEpoch, principalId }, terms)) {
      const target = { runtimeEpoch, principalId, scopeId: match.scope_id, conversationId: match.conversation_id };
      if (!hasProductionConversation(this.govDb, target)) continue;
      if (!this.#hasReadableConversationSources(target)) {
        purgeConversationSearch(this.govDb, target);
        continue;
      }
      const text = match.message.replace(/\s+/gu, " ").trim();
      const position = normalizeConversationSearch(text).indexOf(terms[0]!);
      const start = Math.max(0, position - 40);
      const snippet = (start ? "…" : "") + text.slice(start, start + 142) + (text.length > start + 142 ? "…" : "");
      results.push({ conversationId: match.conversation_id, title: match.title, snippet,
        archived: match.archived_at !== null, runtimeEpoch });
      if (results.length === 25) break;
    }
    return results;
  }

  updateConversationDetails(target: ConversationTarget, patch: { title?: string; archived?: boolean }) {
    const owned = this.#conversationIdentity(target.conversationId, target.principalId);
    if (!owned || owned.runtimeEpoch !== target.runtimeEpoch) return null;
    if (patch.title !== undefined && this.#transcriptSanitizer()(patch.title) !== patch.title) return null;
    return changeConversationMetadata(this.govDb, target, patch, this.#now());
  }

  async deleteConversation(target: ConversationTarget): Promise<ConversationActionResult> {
    if (target.runtimeEpoch === this.runtimeEpoch && getConversationMetadata(this.govDb, target)?.deleted_at != null) {
      return { status: 200, code: "deleted" };
    }
    return this.#idleConversationAction(target, async () => {
      if (!this.#conversationIdentity(target.conversationId, target.principalId)) return { status: 403, code: "forbidden" };
      changeConversationMetadata(this.govDb, target, { delete: true }, this.#now());
      this.#attachments?.purge(this.#now());
      return { status: 200, code: "deleted" };
    });
  }

  async exportConversation(target: ConversationTarget): Promise<string | null> {
    const owned = this.#conversationIdentity(target.conversationId, target.principalId);
    if (!owned || owned.runtimeEpoch !== target.runtimeEpoch) return null;
    const conv = await this.harness.conversation(Number(target.conversationId) as ConversationId, BACKGROUND_CONTEXT);
    if (!conv) return null;
    const { messages } = await readTranscriptEntries(conv);
    if (owned.runtimeEpoch !== this.runtimeEpoch || !hasProductionConversation(this.govDb, target)) return null;
    const allowed = this.#hasReadableConversationSources(owned);
    const worker = getPersistedBudgetBinding(this.govDb, {
      runtimeEpoch: target.runtimeEpoch, bindingKind: "CONVERSATION", bindingKey: target.conversationId,
    })?.purpose === "worker";
    const sanitize = this.#transcriptSanitizer();
    const title = this.getConversationTitle(target, owned.scopeId) ?? `会话 #${target.conversationId}`;
    return conversationMarkdown(title, owned.createdAt, messages.map((message) => ({
      ...message, text: allowed || (message.role === "user" && !worker) ? sanitize(message.text) : RESTRICTED_CONVERSATION_TEXT,
    })));
  }

  async #idleConversationAction(target: ConversationTarget, action: (conv: Conversation, scopeId: string) => Promise<ConversationActionResult>): Promise<ConversationActionResult> {
    if (this.config.egressPolicy?.stage !== 3) return { status: 404, code: "stage3_required" };
    if (!this.isAcceptingCommands) return { status: 503, code: "host_not_ready" };
    const { principalId, runtimeEpoch, conversationId } = target;
    const authorized = () => runtimeEpoch === this.runtimeEpoch && hasProductionConversation(this.govDb, target);
    if (!authorized()) return { status: 403, code: "forbidden" };
    if (this.#conversationActions.has(conversationId) ||
        [...this.#inFlightChatAdmissions.keys()].some((key) => key.startsWith(`${principalId}|${runtimeEpoch}|${conversationId}|`))) {
      return { status: 409, code: "conversation_busy" };
    }
    this.#conversationActions.add(conversationId);
    try {
      const id = Number(conversationId) as ConversationId;
      const conv = await this.harness.conversation(id, BACKGROUND_CONTEXT);
      const live = conv && await this.harness.snapshot(LiveDoc, id, BACKGROUND_CONTEXT);
      if (!authorized()) return { status: 403, code: "forbidden" };
      if (!conv) return { status: 404, code: "conversation_not_found" };
      const related = JSON.stringify(findRelatedConversationIdsByOwnerTask(this.govDb, runtimeEpoch, conversationId));
      const pending = this.govDb.prepare(`
        WITH target(epoch, ids) AS (VALUES (?, ?))
        SELECT 1 FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id
          LEFT JOIN effects e ON e.approval_id = a.approval_id, target
          WHERE p.runtime_epoch = target.epoch AND p.conversation_id IN (SELECT value FROM json_each(target.ids))
            AND (a.state = 'PENDING' OR e.state IN ('READY', 'SUBMITTING', 'UNKNOWN'))
        UNION ALL SELECT 1 FROM business_decisions d, target
          WHERE d.runtime_epoch = target.epoch AND d.conversation_id IN (SELECT value FROM json_each(target.ids)) AND d.state = 'PENDING'
        UNION ALL SELECT 1 FROM background_worker_bindings w, target
          WHERE w.runtime_epoch = target.epoch AND w.parent_conversation_id IN (SELECT value FROM json_each(target.ids))
            AND w.status IN ('PREPARED', 'RUNNING', 'REPORT_READY')
        LIMIT 1
      `).get(runtimeEpoch, related);
      if (live?.run || live?.compactions?.length || pending) return { status: 409, code: "conversation_busy" };
      const scopeId = this.govDb.prepare("SELECT scope_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?")
        .get(runtimeEpoch, conversationId)?.scope_id;
      if (typeof scopeId !== "string") return { status: 403, code: "forbidden" };
      return await action(conv, scopeId);
    } finally {
      this.#conversationActions.delete(conversationId);
    }
  }

  get handoffAvailable(): boolean {
    return Boolean(this.#summarizeHandoff && this.config.modelSlots.some((slot) =>
      slot.pool === "summary" && slot.slotName === "summary" && slot.outboundAuthorized));
  }

  async handoffConversation(target: ConversationTarget, requestKey: string, signal: AbortSignal): Promise<ConversationActionResult> {
    return this.#idleConversationAction(target, async (parent, scopeId) => {
      const slot = this.config.modelSlots.find((entry) => entry.pool === "summary" && entry.outboundAuthorized && entry.slotName === "summary");
      if (!slot || !this.#summarizeHandoff) return { status: 409, code: "summary_model_unavailable" };
      const conversationIds = findRelatedConversationIdsByOwnerTask(this.govDb, target.runtimeEpoch, target.conversationId);
      const authorized = () => !signal.aborted && this.runtimeEpoch === target.runtimeEpoch &&
        hasProductionConversation(this.govDb, { ...target, scopeId }) &&
        verifyAllConversationSourcesReadAuthorized(this.govDb, { ...target, scopeId, conversationIds, now: this.#now() }).ok &&
        conversationIds.every((conversationId) => checkConversationModelDisclosure(this.govDb, {
          ...target, conversationId, scopeId, provider: slot.provider, modelId: slot.modelId,
          baseUrl: slot.baseUrl, slotName: slot.slotName, now: this.#now(),
        }).ok);
      if (!authorized()) return { status: 403, code: "handoff_disclosure_denied" };
      const eventKey = sha256Hex(canonicalJson([target.runtimeEpoch, target.principalId, requestKey]));
      const prior = this.govDb.prepare(`SELECT json_extract(details_json, '$.conversationId') AS id FROM audit_events
        WHERE entity_type = 'conversation_handoff' AND entity_id = ? AND event_key = ?`).get(target.conversationId, eventKey);
      if (typeof prior?.id === "string") {
        return hasProductionConversation(this.govDb, { ...target, conversationId: prior.id, scopeId })
          ? { status: 200, code: "handoff_ready", conversationId: prior.id }
          : { status: 403, code: "handoff_unavailable" };
      }
      const view = await parent.context(BACKGROUND_CONTEXT);
      const sanitize = this.#transcriptSanitizer();
      const all = view.contributions.flatMap((batch, index) => batch.flatMap((message) => {
        if (message.role !== "user" && message.role !== "assistant") return [];
        if (message.role === "assistant" && ["error", "aborted"].includes(message.stopReason)) return [];
        const text = typeof message.content === "string" ? readAttachmentReferences(message.content).text :
          message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
        return text.trim() ? [{ entry: Number(view.entries[index]?.id), role: message.role, text: sanitize(text).slice(0, 1800) }] : [];
      }));
      if (!all.length) return { status: 409, code: "no_messages" };
      // Retain the initial goal and recent progress without sending images, thinking, or raw tool results.
      const payload = JSON.stringify(all.length <= 12 ? all : [all[0], ...all.slice(-11)]);
      if (!authorized()) return { status: 403, code: "handoff_disclosure_denied" };
      const preface = await this.#summarizeHandoff({ ...target, scopeId }, payload, requestKey, signal);
      if (!preface) return { status: 409, code: "handoff_summary_failed" };
      if (!authorized()) return { status: 403, code: "handoff_disclosure_denied" };
      const purpose = this.#attachmentSlot(target.conversationId, target.runtimeEpoch)?.slotName === "worker" ? "worker" : "router";
      const agent = await this.harness.snapshot(AgentDoc, parent.id, BACKGROUND_CONTEXT);
      if (!authorized()) return { status: 403, code: "handoff_disclosure_denied" };
      const child = await this.harness.createConversation({
        ownership: { kind: "ownerless" }, agent: { model: agent?.model, thinkingLevel: agent?.thinkingLevel },
      }, BACKGROUND_CONTEXT);
      if (!authorized()) return { status: 403, code: "handoff_disclosure_denied" };
      const childId = String(child.id);
      for (const fromConversationId of conversationIds) inheritConversationSources(this.govDb, {
        ...target, fromConversationId, toConversationId: childId, now: this.#now(),
      });
      await child.reset(preface, BACKGROUND_CONTEXT);
      if (!authorized()) return { status: 403, code: "handoff_disclosure_denied" };
      this.bindConversationBudgetOwner(child.id, `host-task:${target.runtimeEpoch}:conv:${childId}`, purpose);
      if (agent?.thinkingLevel === "off") this.#explicitThinkingOff.add(childId);
      withImmediateTx(this.govDb, () => {
        registerConversationScope(this.govDb, { ...target, scopeId, conversationId: childId, now: this.#now() });
        writeAuditEvent(this.govDb, { entityType: "conversation_handoff", entityId: target.conversationId,
          eventKey, eventType: "conversation_handoff_created", occurredAt: this.#now(),
          details: { ...target, scopeId, conversationId: childId } });
      });
      await this.syncPairedManifestWatermark();
      return { status: 200, code: "handoff_ready", conversationId: childId };
    });
  }

  async branchRetry(target: ConversationTarget & {
    entryId: number; requestKey: string; editedContent?: string; authorizeAttachments?: unknown; attachmentDestination?: unknown;
  }): Promise<ConversationActionResult> {
    return this.#idleConversationAction(target, async (parent, scopeId) => {
      const { runtimeEpoch, principalId, conversationId, requestKey, entryId, editedContent } = target;
      const conversationIds = findRelatedConversationIdsByOwnerTask(this.govDb, runtimeEpoch, conversationId);
      const sourceAccess = () => verifyAllConversationSourcesReadAuthorized(this.govDb, {
        ...target, conversationIds, scopeId, now: this.#now(),
      }).ok;
      if (!sourceAccess()) return { status: 403, code: "source_read_revoked" };
      const view = await parent.context(BACKGROUND_CONTEXT);
      const userEntries = view.entries.flatMap((entry, index) => UserEntry.is(entry) && view.contributions[index]?.length ?
        [{ id: entry.id, message: view.contributions[index]![0]! }] : []);
      const chosen = userEntries.find((entry) => entry.id === entryId);
      if (!chosen || chosen.message.role !== "user" || (editedContent !== undefined && chosen !== userEntries.at(-1))) {
        return { status: 409, code: "invalid_branch_entry" };
      }
      const original = chosen.message.content;
      if (typeof original !== "string" && original.some((block) => block.type !== "text")) {
        return { status: 409, code: "branch_requires_text" };
      }
      const text = typeof original === "string" ? original : original.map((block) => block.type === "text" ? block.text : "").join("");
      const references = readAttachmentReferences(text);
      const content = editedContent ?? references.text;
      const selectedDestination = this.getAttachmentDestination(conversationId, runtimeEpoch);
      const attachmentStore = this.#attachments;
      if (references.ids.length && (!attachmentStore || target.authorizeAttachments !== true || !selectedDestination ||
        target.attachmentDestination !== selectedDestination.fingerprint)) {
        return { status: 409, code: "branch_attachments_require_new_upload" };
      }
      const source = { conversationId, principalId, scopeId, runtimeEpoch };
      const attachments = references.ids.map((id) => attachmentStore?.get(id)).filter((row) => attachmentBelongsTo(row, source));
      if (attachments.length !== references.ids.length || attachments.some((row) => !row.chat_key_digest)) {
        return { status: 403, code: "attachment_unavailable" };
      }
      const eventKey = sha256Hex(canonicalJson([runtimeEpoch, principalId, requestKey]));
      const fingerprint = sha256Hex(canonicalJson(references.ids.length
        ? [entryId, editedContent ?? null, target.attachmentDestination]
        : [entryId, editedContent ?? null]));
      const receipt = this.govDb.prepare(`
        SELECT details_json FROM audit_events
        WHERE entity_type = 'conversation_branch' AND entity_id = ? AND event_key = ?
      `).get(conversationId, eventKey);
      let branchId: string;
      let attachmentIds: string[] = [];
      if (receipt) {
        const saved = JSON.parse(String(receipt.details_json)) as { branchId: string; fingerprint: string; attachmentIds?: string[] };
        if (saved.fingerprint !== fingerprint) return { status: 409, code: "branch_key_conflict" };
        branchId = saved.branchId;
        attachmentIds = saved.attachmentIds ?? [];
      } else {
        const prior = await parent.entries({ maxEntryId: (entryId - 1) as EntryId }, 1, undefined, BACKGROUND_CONTEXT);
        // Attachment rows are conversation-owned. An inherited attachment reference
        // would fail hydration in a new conversation, so replay the selected turn alone.
        const attachmentInPrefix = userEntries.some((candidate) => candidate.id < entryId && candidate.message.role === "user" &&
          typeof candidate.message.content === "string" && containsAttachmentReference(candidate.message.content));
        const predecessor = attachmentInPrefix ? undefined : prior.items[0]?.id;
        const settings = await this.harness.snapshot(AgentDoc, parent.id, BACKGROUND_CONTEXT);
        const purpose = getPersistedBudgetBinding(this.govDb, {
          runtimeEpoch, bindingKind: "CONVERSATION", bindingKey: conversationId,
        })?.purpose === "worker" ? "worker" : "router";
        const affinity = this.modelsController.getCacheAffinity(conversationId);
        let reusedPrefix: string | undefined;
        const branch = predecessor === undefined ?
          await this.harness.createConversation({
            ownership: { kind: "ownerless" }, agent: { model: settings?.model, thinkingLevel: settings?.thinkingLevel },
          }, BACKGROUND_CONTEXT) :
          await parent.fork(predecessor, {
            ownership: { kind: "ownerless" },
            init: async (tx, id) => {
              if (this.config.reuseForkProviderSession === false || !settings?.model || !affinity || !sourceAccess()) return;
              const inherited = await tx.doc(AgentDoc, id);
              const current = await tx.doc(AgentDoc, parent.id);
              if (canonicalJson(inherited) !== canonicalJson(current) || canonicalJson(current) !== canonicalJson(settings)) return;
              const session = await tx.doc(ProviderDoc, parent.id);
              if (affinity.sessionId !== session.sessionId) return;
              (await tx.doc(ProviderDoc, id)).sessionId = session.sessionId;
              reusedPrefix = affinity.prefix;
            },
          }, BACKGROUND_CONTEXT);
        if (runtimeEpoch !== this.runtimeEpoch || !hasProductionConversation(this.govDb, target) || !sourceAccess()) {
          return { status: 403, code: "source_read_revoked" };
        }
        branchId = String(branch.id);
        for (const fromConversationId of conversationIds) {
          inheritConversationSources(this.govDb, { runtimeEpoch, principalId, fromConversationId,
            toConversationId: branchId, now: this.#now() });
        }
        this.bindConversationBudgetOwner(branch.id, `host-task:${runtimeEpoch}:conv:${branchId}`, purpose);
        if (attachmentStore && attachments.length) {
          try {
            for (const row of attachments) {
              const copy = attachmentStore.upload({ ...source, conversationId: branchId }, row.filename, row.mime_type,
                attachmentStore.read(row), this.#now());
              attachmentIds.push(copy.attachmentId);
            }
          } catch (error) {
            for (const id of attachmentIds) {
              const staged = attachmentStore.get(id);
              if (staged) attachmentStore.discardStaged(staged, this.#now());
            }
            if (error instanceof AttachmentError) return { status: 409, code: error.message };
            throw error;
          }
        }
        withImmediateTx(this.govDb, () => {
          registerConversationScope(this.govDb, { runtimeEpoch, principalId, scopeId, conversationId: branchId, now: this.#now() });
          if (reusedPrefix) writeAuditEvent(this.govDb, {
            entityType: "conversation_fork_cache", entityId: branchId, eventKey: runtimeEpoch,
            eventType: "conversation_fork_cache_bound", occurredAt: this.#now(), details: { prefix: reusedPrefix },
          });
          writeAuditEvent(this.govDb, { entityType: "conversation_branch", entityId: conversationId, eventKey,
            eventType: "conversation_branched", occurredAt: this.#now(), details: { branchId, entryId, fingerprint, ...(attachmentIds.length ? { attachmentIds } : {}) } });
        });
        if (settings?.thinkingLevel === "off") this.#explicitThinkingOff.add(branchId);
      }
      if (!sourceAccess()) return { status: 403, code: "source_read_revoked" };
      const submitted = await this.submitChatCommand({ runtimeEpoch, principalId, conversationId: branchId,
        content, chatKey: `branch:${eventKey}`,
        ...(attachmentIds.length ? { attachmentIds, authorizeAttachments: true, attachmentDestination: target.attachmentDestination } : {}),
      });
      return { status: submitted.httpStatus, code: submitted.code, conversationId: branchId };
    });
  }

  async submitChatCommand(params: {
    principalId: string;
    runtimeEpoch: string;
    conversationId: string;
    chatKey: string;
    content: string;
    whenBusy?: "followUp" | "steer";
    attachmentIds?: unknown;
    authorizeAttachments?: unknown;
    attachmentDestination?: unknown;
  }): Promise<SubmitChatCommandResult> {
    if (!this.isAcceptingCommands) {
      return {
        ok: false,
        httpStatus: 503,
        code: "host_not_ready",
        message: `Host health is ${this.#health}`,
      };
    }
    if (params.whenBusy !== undefined && (this.config.egressPolicy?.stage !== 3 ||
        (params.whenBusy !== "followUp" && params.whenBusy !== "steer"))) {
      return { ok: false, httpStatus: 400, code: "invalid_chat_mode" };
    }
    const activeEpoch = this.#epochBox.current;
    if (params.runtimeEpoch !== activeEpoch) {
      return {
        ok: false,
        httpStatus: 409,
        code: "runtime_epoch_mismatch",
        message: `Command targets runtimeEpoch ${params.runtimeEpoch}, active epoch is ${activeEpoch}`,
        runtimeEpoch: activeEpoch,
      };
    }
    const cid = Number(params.conversationId) as ConversationId;
    if (!Number.isFinite(cid)) {
      return { ok: false, httpStatus: 400, code: "invalid_conversation_id" };
    }
    if (!params.chatKey || params.chatKey.trim().length === 0) {
      return { ok: false, httpStatus: 400, code: "missing_chat_key" };
    }
    if (typeof params.content !== "string" || containsAttachmentReference(params.content) ||
        (!params.content && !Array.isArray(params.attachmentIds))) {
      return { ok: false, httpStatus: 400, code: "missing_content" };
    }

    if (!this.#allowsProduction(params.conversationId)) return { ok: false, httpStatus: 403, code: "forbidden" };
    if (this.#conversationActions.has(params.conversationId)) return { ok: false, httpStatus: 409, code: "conversation_busy" };
    const convScope = this.govDb
      .prepare(
        "SELECT scope_id, principal_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?",
      )
      .get(activeEpoch, params.conversationId) as { scope_id: string; principal_id: string } | undefined;
    const scope = convScope
      ? (this.govDb.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(convScope.scope_id) as ScopeRow | undefined)
      : undefined;
    if (
      !convScope ||
      convScope.principal_id !== params.principalId ||
      !scope ||
      scope.cancelled === 1 ||
      !isPrincipalAuthorizedForScope(scope, params.principalId)
    ) {
      return { ok: false, httpStatus: 403, code: "forbidden" };
    }

    const bound = this.getConversationBudgetTaskId(params.conversationId, activeEpoch);
    if (!bound) {
      return { ok: false, httpStatus: 404, code: "unknown_budget_owner" };
    }

    let durableContent = params.content;
    let attachmentBinding: { target: AttachmentTarget; ids: string[]; destination: string } | undefined;
    if (params.attachmentIds !== undefined) {
      if (!this.#attachments || !Array.isArray(params.attachmentIds) || !params.attachmentIds.length ||
          params.attachmentIds.length > 4 || params.authorizeAttachments !== true ||
          params.attachmentIds.some((id) => typeof id !== "string" || !ATTACHMENT_ID.test(id)) ||
          new Set(params.attachmentIds).size !== params.attachmentIds.length) {
        return { ok: false, httpStatus: 400, code: "invalid_attachment_selection" };
      }
      const target = this.#conversationIdentity(params.conversationId, params.principalId);
      const slot = this.#attachmentSlot(params.conversationId, activeEpoch);
      if (!target || !slot?.outboundAuthorized || !this.#hasReadableConversationSources(target)) {
        return { ok: false, httpStatus: 403, code: "attachment_disclosure_denied" };
      }
      if (params.attachmentDestination !== undefined && params.attachmentDestination !== sha256Hex(attachmentDestination(slot))) {
        return { ok: false, httpStatus: 409, code: "attachment_destination_changed" };
      }
      const ids: string[] = params.attachmentIds;
      const rows = ids.map((id) => this.#attachments!.get(id));
      if (rows.some((row) => !attachmentBelongsTo(row, target))) return { ok: false, httpStatus: 403, code: "attachment_unavailable" };
      if (rows.some((row) => row?.kind === "image") && !allowedModelImages(slot, this.config.egressPolicy?.stage)) {
        return { ok: false, httpStatus: 409, code: "model_image_input_unverified" };
      }
      attachmentBinding = { target, ids, destination: attachmentDestination(slot) };
      durableContent = encodeAttachmentReferences(params.content || "请阅读我发送的附件。", ids);
    }
    const inflightKey = `${params.principalId}|${activeEpoch}|${params.conversationId}|${params.chatKey}`;
    const reg = registerOrLookupChatCommand(this.govDb, {
      principalId: params.principalId,
      runtimeEpoch: activeEpoch,
      conversationId: params.conversationId,
      chatKey: params.chatKey,
      content: durableContent,
      whenBusy: params.whenBusy,
      now: this.#now(),
    });

    if (reg.action === "conflict") {
      return {
        ok: false,
        httpStatus: 409,
        code: "chat_key_conflict",
        message: "chatKey was already registered with different content",
        commandId: reg.command.command_id,
        chatKey: reg.command.chat_key,
        piRequestId: reg.command.pi_request_id,
        submissionId: reg.command.submission_id,
        status: reg.command.status,
        uiStatusLabel: chatCommandUiStatusLabel(reg.command.status),
        conversationId: params.conversationId,
        runtimeEpoch: activeEpoch,
      };
    }

    if (reg.action === "already_admitted") {
      return {
        ok: true,
        httpStatus: 200,
        code: "idempotent_replay",
        idempotentReplay: true,
        commandId: reg.command.command_id,
        chatKey: reg.command.chat_key,
        piRequestId: reg.command.pi_request_id,
        submissionId: reg.command.submission_id,
        status: reg.command.status,
        uiStatusLabel: chatCommandUiStatusLabel(reg.command.status),
        conversationId: params.conversationId,
        runtimeEpoch: activeEpoch,
      };
    }

    if (reg.action === "pending_reconcile") {
      return {
        ok: true,
        httpStatus: 202,
        code: "pending_reconcile",
        message: "受理待核对：无法确认 Pi 受理结果，已停止自动重复提交",
        idempotentReplay: true,
        commandId: reg.command.command_id,
        chatKey: reg.command.chat_key,
        piRequestId: reg.command.pi_request_id,
        submissionId: null,
        status: "PENDING_RECONCILE",
        uiStatusLabel: chatCommandUiStatusLabel("PENDING_RECONCILE"),
        conversationId: params.conversationId,
        runtimeEpoch: activeEpoch,
      };
    }

    // Serialize concurrent identical chatKey submissions in-process
    const existingInflight = this.#inFlightChatAdmissions.get(inflightKey);
    if (existingInflight) {
      return await existingInflight;
    }

    const admitPromise = (async (): Promise<SubmitChatCommandResult> => {
      const cmd = reg.command;
      if (attachmentBinding) {
        try {
          this.#attachments!.bind(attachmentBinding.target, attachmentBinding.ids, attachmentBinding.destination, params.chatKey, this.#now());
        } catch {
          return { ok: false, httpStatus: 409, code: "attachment_unavailable" };
        }
      }
      // S2-P1-2: Advance active skill lock key per admitted task/command so in-flight tasks stay locked
      // while subsequent new tasks in the SAME conversation acquire newly activated skill versions!
      this.#activeSkillLockKeyByConv.set(params.conversationId, `${params.conversationId}#cmd:${cmd.command_id}`);
      this.emitConversationChange({
        conversationId: params.conversationId,
        kind: "governance",
        detail: { commandId: cmd.command_id, status: "REGISTERED" },
      });

      if (this.config.onAfterChatGovRegister) {
        await this.config.onAfterChatGovRegister(cmd);
      }

      const conv = await this.harness.conversation(cid, BACKGROUND_CONTEXT);
      if (!conv) {
        return { ok: false, httpStatus: 404, code: "conversation_not_found" };
      }

      const sub = await conv.submit(
        {
          type: "input",
          content: durableContent,
          requestId: cmd.pi_request_id,
          ...(params.whenBusy ? { whenBusy: params.whenBusy } : {}),
        },
        BACKGROUND_CONTEXT,
      );
      const submissionId = Number(sub.id);

      if (this.config.onAfterPiAdmitBeforeGovReceipt) {
        await this.config.onAfterPiAdmitBeforeGovReceipt({
          commandId: cmd.command_id,
          piRequestId: cmd.pi_request_id,
          submissionId,
          conversationId: params.conversationId,
        });
      }

      recordChatCommandAdmitted(this.govDb, {
        commandId: cmd.command_id,
        submissionId,
        now: this.#now(),
      });

      if (hasStageTwoCapabilities(this.config.egressPolicy?.stage)) {
        void sub.wait(BACKGROUND_CONTEXT).then((result) => {
          if (this.#closed || result.status !== "unanswered" || result.entry === undefined ||
              this.#epochBox.current !== activeEpoch) return;
          const runId = conversationRunId(activeEpoch, params.conversationId, Number(result.entry));
          this.finishFailedWorkflowRun(params.conversationId, runId, result.reason);
        }).catch(() => {});
      }

      this.emitConversationChange({
        conversationId: params.conversationId,
        kind: "governance",
        detail: { commandId: cmd.command_id, status: "ADMITTED", submissionId },
      });
      await this.#queueConversationIndex(params.conversationId);

      if (this.config.onAfterChatGovReceiptBeforeHttp) {
        await this.config.onAfterChatGovReceiptBeforeHttp({
          commandId: cmd.command_id,
          piRequestId: cmd.pi_request_id,
          submissionId,
          conversationId: params.conversationId,
        });
      }

      return {
        ok: true,
        httpStatus: 200,
        code: "admitted",
        idempotentReplay: !reg.created,
        commandId: cmd.command_id,
        chatKey: cmd.chat_key,
        piRequestId: cmd.pi_request_id,
        submissionId,
        status: "ADMITTED",
        uiStatusLabel: chatCommandUiStatusLabel("ADMITTED"),
        conversationId: params.conversationId,
        runtimeEpoch: activeEpoch,
      };
    })();

    this.#inFlightChatAdmissions.set(inflightKey, admitPromise);
    try {
      return await admitPromise;
    } finally {
      this.#inFlightChatAdmissions.delete(inflightKey);
    }
  }

  async controlForeground(params: {
    runtimeEpoch: string; conversationId: string; principalId: string;
    action: "abort" | "continue"; requestKey?: string;
  }): Promise<{ status: 200 | 400 | 403 | 404 | 409 | 503; code: string }> {
    if (this.config.egressPolicy?.stage !== 3) return { status: 404, code: "stage3_required" };
    if (!this.isAcceptingCommands) return { status: 503, code: "host_not_ready" };
    if (params.runtimeEpoch !== this.runtimeEpoch || !hasProductionConversation(this.govDb, params)) {
      return { status: 403, code: "forbidden" };
    }
    if (this.#conversationActions.has(params.conversationId)) return { status: 409, code: "conversation_busy" };
    const cid = Number(params.conversationId) as ConversationId;
    const conv = await this.harness.conversation(cid, BACKGROUND_CONTEXT);
    if (!conv) return { status: 404, code: "conversation_not_found" };
    if (params.runtimeEpoch !== this.runtimeEpoch || !hasProductionConversation(this.govDb, params)) {
      return { status: 403, code: "forbidden" };
    }
    if (this.#conversationActions.has(params.conversationId)) return { status: 409, code: "conversation_busy" };
    if (params.action === "abort") {
      await conv.abort(BACKGROUND_CONTEXT);
      return { status: 200, code: "aborted" };
    }
    if (params.requestKey !== undefined && (!params.requestKey || params.requestKey.length > 128)) {
      return { status: 400, code: "invalid_request_key" };
    }
    const live = await this.harness.snapshot(LiveDoc, cid, BACKGROUND_CONTEXT);
    const key = params.requestKey ?? (live?.runFailure ? "failed-task:" + String(live.runFailure.taskId) : null);
    if (!key) return { status: 409, code: "no_failed_run" };
    const requestId = "s3-continue:" + sha256Hex(canonicalJson([
      params.runtimeEpoch, params.conversationId, params.principalId, key,
    ]));
    const prior = await conv.commit((tx) => tx.submissionByRequest(cid, requestId), BACKGROUND_CONTEXT);
    if (prior) return { status: 200, code: "continued" };
    if (!live?.runFailure) return { status: 409, code: "no_failed_run" };
    if (params.runtimeEpoch !== this.runtimeEpoch || !hasProductionConversation(this.govDb, params)) {
      return { status: 403, code: "forbidden" };
    }
    if (this.#conversationActions.has(params.conversationId)) return { status: 409, code: "conversation_busy" };
    try {
      await conv.submit({ type: "continue", requestId }, BACKGROUND_CONTEXT);
      return { status: 200, code: "continued" };
    } catch (error) {
      if (error instanceof ConversationBusy) return { status: 409, code: "conversation_busy" };
      throw error;
    }
  }

  listBackgroundWorkers(runtimeEpoch: string, conversationId: string) {
    return this.#background?.list(runtimeEpoch, conversationId) ??
      listBackgroundWorkerReceipts(this.govDb, runtimeEpoch, conversationId).map((row) => ({
        taskId: row.task_id, childConversationId: row.child_conversation_id, status: row.status, phase: null, canCancel: false,
      }));
  }

  async cancelBackgroundWorker(taskId: string, runtimeEpoch: string, principalId: string): Promise<boolean> {
    return this.isAcceptingCommands && await this.#background?.cancel(taskId, runtimeEpoch, principalId) === true;
  }

  async readBackgroundWorkerActivity(runtimeEpoch: string, conversationId: string, principalId: string) {
    return await this.#background?.activity(runtimeEpoch, conversationId, principalId) ?? {};
  }

  async interruptBackgroundWorker(taskId: string, runtimeEpoch: string, principalId: string, expectedToolTaskId?: string) {
    return await this.#background?.interrupt(taskId, runtimeEpoch, principalId, expectedToolTaskId) ?? 403;
  }

  async revokeBackgroundWorkerAccess(): Promise<void> {
    if (!this.isAcceptingCommands || !this.#background) return;
    this.#workerSweep ??= this.#background.sweep().finally(() => {
      this.#workerSweep = undefined;
    });
    await this.#workerSweep;
  }

  getActiveSkillLockKey(conversationId: string): string {
    const mapped = this.#activeSkillLockKeyByConv.get(conversationId);
    if (mapped) return mapped;
    const latestCmd = this.govDb
      .prepare(
        `SELECT command_id FROM chat_commands
          WHERE runtime_epoch = ? AND conversation_id = ?
          ORDER BY created_at DESC LIMIT 1`,
      )
      .get(this.#epochBox.current, conversationId) as { command_id: string } | undefined;
    return latestCmd ? `${conversationId}#cmd:${latestCmd.command_id}` : conversationId;
  }

  async submitChatInput(params: {
    conversationId: string;
    content: string;
    requestId?: string;
  }): Promise<{ ok: true; submissionId: number } | { ok: false; code: string }> {
    const cid = Number(params.conversationId) as ConversationId;
    if (!Number.isFinite(cid)) return { ok: false, code: "invalid_conversation_id" };
    if (!this.#allowsProduction(params.conversationId)) return { ok: false, code: "forbidden" };
    const bound = this.getConversationBudgetTaskId(params.conversationId, this.#epochBox.current);
    if (!bound) return { ok: false, code: "unknown_budget_owner" };
    const conv = await this.harness.conversation(cid, BACKGROUND_CONTEXT);
    if (!conv) return { ok: false, code: "conversation_not_found" };
    this.#activeSkillLockKeyByConv.set(
      params.conversationId,
      `${params.conversationId}#input:${params.requestId ?? `${this.#now()}-${Math.random().toString(16).slice(2, 8)}`}`,
    );
    const sub = await conv.submit(
      {
        type: "input",
        content: params.content,
        ...(params.requestId ? { requestId: params.requestId } : {}),
      },
      BACKGROUND_CONTEXT,
    );
    return { ok: true, submissionId: Number(sub.id) };
  }

  async attachConversationObserver(params: {
    conversationId: string;
    onUpdate: (kind: "pi_view" | "pi_task_graph", detail?: Record<string, unknown>) => void;
    onEnd: (reason: string) => void;
  }): Promise<{ detach: () => void } | null> {
    const cid = Number(params.conversationId) as ConversationId;
    if (!Number.isFinite(cid)) return null;
    try {
      const obs = await this.harness.observeConversation(
        cid,
        {
          advance: (call) => {
            if (call.kind === "value") {
              params.onUpdate("pi_view", { entries: call.value.entries.length });
            }
          },
          end: (end) => {
            params.onEnd(end.kind);
          },
        },
        BACKGROUND_CONTEXT,
      );
      const offChange = this.onConversationChange((ev) => {
        if (ev.conversationId === params.conversationId) {
          params.onUpdate(ev.kind === "pi_view" ? "pi_view" : "pi_task_graph", ev.detail);
        }
      });
      return {
        detach: () => {
          offChange();
          obs.detach();
        },
      };
    } catch {
      return null;
    }
  }

  private finishFailedWorkflowRun(conversationId: string, runId: string, reason: string): void {
    const knownReasons = new Set(["model_error", "no_model", "aborted", "reset", "faulted", "orphaned", "interrupted", "restart_limit", "nothing_to_answer", "turn_limit"]);
    const row = this.govDb.prepare("SELECT status FROM conversation_runs WHERE run_id = ?").get(runId) as { status: string } | undefined;
    if (!row || !["RUNNING", "WAITING"].includes(row.status)) return;
    finishConversationRun(this.govDb, {
      runId, status: reason === "aborted" ? "ABORTED" : "FAILED",
      failureReason: knownReasons.has(reason) ? reason : "run_failed", now: this.#now(),
    });
    this.emitConversationChange({ conversationId, kind: "governance", detail: { event: "run_failed" } });
  }

  async readConversationLiveState(conversationId: string): Promise<ConversationLiveSummary> {
    let contextTokens: number | undefined;
    const messages = await this.readConversationMessages(conversationId, (tokens) => { contextTokens = tokens; });
    const workerTasks = (this.#workerTasksByParent.get(conversationId) ?? []).map((w) => ({ ...w }));
    const cid = Number(conversationId) as ConversationId;
    if (!Number.isFinite(cid)) {
      return { messages, livePartial: null, activeTools: [], workerTasks };
    }
    let livePartial: { text: string; thinking?: string; attempt: number } | null = null;
    let foreground: ConversationLiveSummary["foreground"];
    const activeTools: Array<{ callId: string; name: string; status: string }> = [];
    try {
      const conv = await this.harness.conversation(cid, BACKGROUND_CONTEXT);
      if (conv) {
        const obs = await this.harness.observeConversation(
          cid,
          { advance: () => {}, end: () => {} },
          BACKGROUND_CONTEXT,
        );
        try {
          const liveDoc = obs.value.docs["pi.live"] as
            | {
                generation?: {
                  attempt?: number;
                  message?: { content?: Array<{ type?: string; text?: string; thinking?: string }> };
                };
                tools?: Array<{ callId: string; name: string; status: string }>;
                run?: unknown;
                compactions?: unknown[];
                runFailure?: { first?: number; taskId: number; reason: string };
              }
            | undefined;
          const failure = liveDoc?.runFailure;
          if (this.config.egressPolicy?.stage === 3) {
            foreground = { running: Boolean(liveDoc?.run), canContinue: !liveDoc?.run && Boolean(failure),
              compacting: Boolean(liveDoc?.compactions?.length) };
          }
          if (failure && hasStageTwoCapabilities(this.config.egressPolicy?.stage)) {
            const epoch = this.#epochBox.current;
            const runId = failure.first !== undefined
              ? conversationRunId(epoch, conversationId, failure.first)
              : getConversationRunForTask(this.govDb, epoch, String(failure.taskId));
            if (runId) this.finishFailedWorkflowRun(conversationId, runId, failure.reason);
          }
          if (liveDoc?.generation?.message?.content) {
            const text = liveDoc.generation.message.content
              .map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : ""))
              .join("");
            const thinking = liveDoc.generation.message.content
              .map((block) => block.type === "thinking" ? (block.thinking ?? "") : "").join("");
            if (text || thinking) {
              livePartial = { text, thinking, attempt: liveDoc.generation.attempt ?? 1 };
            }
          }
          if (Array.isArray(liveDoc?.tools)) {
            for (const t of liveDoc.tools) {
              activeTools.push({ callId: t.callId, name: t.name, status: t.status });
            }
          }
        } finally {
          obs.detach();
        }
      }
    } catch {
      // ignore if conversation not active
    }
    const overlay = this.#liveStreamOverlay.get(conversationId);
    if (overlay) {
      const text = (livePartial?.text.length ?? 0) > overlay.text.length ? livePartial!.text : overlay.text;
      const thinking = (livePartial?.thinking?.length ?? 0) > (overlay.thinking?.length ?? 0) ? livePartial!.thinking : overlay.thinking;
      livePartial = { text, thinking, attempt: livePartial?.attempt ?? overlay.attempt };
    }
    return { messages, livePartial, activeTools, workerTasks, foreground, contextTokens };
  }

  async triggerCompaction(params: {
    conversationId: string;
    instructions?: string;
    /** Trusted host-internal override ONLY (e.g. S4 dual-task concurrency fixture). Ordinary Web routes MUST omit this. */
    budgetTaskId?: string;
  }): Promise<{ ok: true; compactionTaskId: number } | { ok: false; code: string }> {
    const cid = Number(params.conversationId) as ConversationId;
    if (!Number.isFinite(cid)) return { ok: false, code: "invalid_conversation_id" };
    if (!this.#allowsProduction(params.conversationId)) return { ok: false, code: "forbidden" };
    if (this.#conversationActions.has(params.conversationId)) return { ok: false, code: "conversation_busy" };
    const effectiveOwner =
      params.budgetTaskId ?? this.getConversationBudgetTaskId(params.conversationId, this.#epochBox.current);
    if (!effectiveOwner) {
      return { ok: false, code: "unknown_budget_owner" };
    }
    const conv = await this.harness.conversation(cid, BACKGROUND_CONTEXT);
    if (!conv) return { ok: false, code: "conversation_not_found" };
    if (this.#conversationActions.has(params.conversationId)) return { ok: false, code: "conversation_busy" };
    const compactTaskId = await this.#scheduleCompaction(conv, effectiveOwner, params.instructions);
    return { ok: true, compactionTaskId: Number(compactTaskId) };
  }

  async #scheduleCompaction(conv: Conversation, owner: string, instructions?: string): Promise<TaskId<CompactionResult>> {
    const taskId = await conv.compact(instructions ?? "Summarize conversation", BACKGROUND_CONTEXT);
    this.bindPiTaskBudgetOwner(taskId, conv.id, owner, "compaction", { overwrite: true });
    return taskId;
  }

  async compactIdleConversation(
    target: ConversationTarget, signal: AbortSignal, instructions?: string,
  ): Promise<ConversationActionResult> {
    return this.#idleConversationAction(target, async (conv, scopeId) => {
      const view = await conv.context(BACKGROUND_CONTEXT);
      if (!view.messages.some(({ role }) => role === "user" || role === "assistant")) {
        return { status: 409, code: "no_messages" };
      }
      if (target.runtimeEpoch !== this.runtimeEpoch || !hasProductionConversation(this.govDb, target) ||
          !verifyAllConversationSourcesReadAuthorized(this.govDb, { ...target, scopeId,
            conversationIds: findRelatedConversationIdsByOwnerTask(this.govDb, target.runtimeEpoch, target.conversationId),
            now: this.#now(),
          }).ok) return { status: 403, code: "source_read_revoked" };
      const owner = this.getConversationBudgetTaskId(target.conversationId, target.runtimeEpoch);
      if (!owner) return { status: 404, code: "unknown_budget_owner" };
      const id = await this.#scheduleCompaction(conv, owner, instructions);
      const receipt = await this.harness.waitForTask(id, { ...BACKGROUND_CONTEXT, abortSignal: signal });
      const outcome = receipt.state.outcome;
      if (outcome.status !== "completed") return { status: 409, code: "compaction_failed", compactionTaskId: Number(id) };
      return { status: 200, code: outcome.result.entryId || outcome.result.submissionId ? "compacted" : "nothing_to_compact",
        compactionTaskId: Number(id) };
    });
  }

  async readConversationMessages(
    conversationId: string,
    onContextEstimate?: (tokens: number) => void,
  ): Promise<ConversationLiveSummary["messages"]> {
    const cid = Number(conversationId) as ConversationId;
    if (!Number.isFinite(cid)) return [];
    const conv = await this.harness.conversation(cid, BACKGROUND_CONTEXT);
    if (!conv) return [];
    if (!this.#allowsProduction(conversationId)) return [];
    const ctxView = await conv.context(BACKGROUND_CONTEXT);
    if (onContextEstimate) onContextEstimate(estimateConversationTokens(ctxView.messages));
    const entries = this.config.egressPolicy?.stage === 3 ? new Map(ctxView.contributions.flatMap((batch, index) =>
      batch.map((message) => [message, ctxView.entries[index]!] as const))) : undefined;
    return ctxView.messages.map((m) => {
      const entry = entries?.get(m);
      const attachmentInput = this.#attachments && m.role === "user" && typeof m.content === "string" ?
        readAttachmentReferences(m.content) : undefined;
      const attachments = attachmentInput?.ids.flatMap((id) => {
        const row = this.#attachments!.get(id);
        return row && row.deleted_at === null && row.runtime_epoch === this.runtimeEpoch &&
          row.conversation_id === conversationId ? [publicAttachment(row)] : [];
      });
      return {
        role: m.role,
        content: attachmentInput?.text ?? m.content,
        ...(attachmentInput?.ids.length ? { attachments, attachmentRedacted: attachments?.length !== attachmentInput.ids.length } : {}),
        ...(entry ? { entryId: Number(entry.id), ...(UserEntry.is(entry) && (!attachmentInput?.ids.length || attachments?.length === attachmentInput.ids.length) ? { canBranch: true as const } : {}) } : {}),
        ...(typeof m.timestamp === "number" ? { timestamp: m.timestamp } : {}),
        ...(m.role === "assistant" && typeof m.durationMs === "number" ? { durationMs: m.durationMs } : {}),
        ...(m.role === "assistant" && (m.stopReason === "error" || m.stopReason === "aborted") ? { failed: true } : {}),
        ...(m.role === "assistant" && m.usage && m.stopReason !== "error" && m.stopReason !== "aborted" ? {
          usage: { modelId: m.model, input: m.usage.input, output: m.usage.output,
            cacheRead: m.usage.cacheRead ?? 0, cacheWrite: m.usage.cacheWrite ?? 0 },
        } : {}),
        ...(m.role === "toolResult" ? { toolResult: { callId: m.toolCallId, name: m.toolName, failed: m.isError } } : {}),
      };
    });
  }

  async syncPairedManifestWatermark(): Promise<void> {
    const manifest = getPairedManifest(this.govDb);
    if (!manifest) return;
    const insp = await this.harness.inspect(BACKGROUND_CONTEXT);
    const taskIds = insp.tasks.map((t) => t.record.id);
    const convRows = this.govDb
      .prepare("SELECT conversation_id FROM conversation_scopes WHERE runtime_epoch = ?")
      .all(this.#epochBox.current) as Array<{ conversation_id: string }>;

    let watermark = 0;
    const rootConv = await this.harness.conversation(1 as ConversationId, BACKGROUND_CONTEXT);
    if (rootConv) {
      const rootScan = await scanAllConversationEntries(rootConv);
      watermark += rootScan.totalCount;
    }
    for (const r of convRows) {
      const cid = Number(r.conversation_id);
      if (!Number.isFinite(cid)) continue;
      const c = await this.harness.conversation(cid as ConversationId, BACKGROUND_CONTEXT);
      if (c) {
        const scan = await scanAllConversationEntries(c);
        watermark += scan.totalCount;
      }
    }
    watermark += taskIds.length;
    advancePairedManifest(this.govDb, {
      tracePath: this.tracePath,
      watermark,
      knownTaskIds: taskIds,
      now: this.#now(),
    });
  }

  /**
   * Explicitly invokes SDK harness.signal for an approval's tool task to test/record
   * duplicate wakeup behavior (R4 / W1-B) without mutating already-consumed effects.
   */
  async replayApprovalSignal(approvalId: string): Promise<{
    sdkResult: SdkSignalOutcome;
    deliveryKey: string;
    duplicateCheck: DuplicateCheckOutcome | null;
    outbox: Record<string, unknown> | null;
    effect: Record<string, unknown> | null;
  }> {
    const row = this.govDb
      .prepare(
        `SELECT o.approval_id, o.signal_key, o.state AS outbox_state, o.sdk_result, o.reason AS outbox_reason,
                a.proposal_id, a.revision, a.state AS approval_state,
                p.runtime_epoch, p.tool_task_id
           FROM signal_outbox o
           JOIN approvals a ON a.approval_id = o.approval_id
           JOIN proposals p ON p.proposal_id = a.proposal_id
          WHERE o.approval_id = ?`,
      )
      .get(approvalId) as
      | {
          approval_id: string;
          signal_key: string;
          outbox_state: string;
          sdk_result: string | null;
          outbox_reason: string | null;
          proposal_id: string;
          revision: number;
          approval_state: string;
          runtime_epoch: string;
          tool_task_id: string;
        }
      | undefined;
    if (!row) {
      throw new Error(`No signal_outbox row found for approval ${approvalId}`);
    }
    const tid = Number(row.tool_task_id) as TaskId;
    const taskBefore = await this.harness.getTask(tid, BACKGROUND_CONTEXT);
    const proposalKeyPrefix = `sig:${row.runtime_epoch}:${row.proposal_id}:r`;
    const awaitedSignal =
      taskBefore?.state.status === "sleeping"
        ? taskBefore.state.signals?.find(
            (s) => s.signal === AegisApprovalSignal.name && s.key.startsWith(proposalKeyPrefix),
          )
        : undefined;
    const deliveryKey = awaitedSignal?.key ?? row.signal_key;
    const payload = {
      approvalId: row.approval_id,
      decision: row.approval_state,
      revision: row.revision,
    };
    const sdkResult = await this.harness.signal(
      tid,
      AegisApprovalSignal,
      deliveryKey,
      payload,
      BACKGROUND_CONTEXT,
    );
    let duplicateCheck: DuplicateCheckOutcome | null = null;
    if (sdkResult === "duplicate") {
      const latest = await this.harness.getTask(tid, BACKGROUND_CONTEXT);
      const memos = latest && "memos" in latest ? latest.memos : undefined;
      duplicateCheck = verifyDuplicateSignalValue(memos, AegisApprovalSignal.name, deliveryKey, payload);
    }
    const outbox =
      (this.govDb.prepare("SELECT * FROM signal_outbox WHERE approval_id = ?").get(approvalId) as
        | Record<string, unknown>
        | undefined) ?? null;
    const effect =
      (this.govDb.prepare("SELECT * FROM effects WHERE approval_id = ?").get(approvalId) as
        | Record<string, unknown>
        | undefined) ?? null;
    return { sdkResult, deliveryKey, duplicateCheck, outbox, effect };
  }

  /**
   * T3: Deliver pending signal_outbox entries to matching parked Pi tool tasks
   * and reconcile all 5 SDK outcomes (delivered, duplicate, invalid, closed, not_found).
   * On 'duplicate', verifies stored signal value in Pi task memos before ACKing;
   * mismatch or unverifiable value fails closed to ISOLATED + QUARANTINED.
   */
  async deliverPendingOutbox(opts?: { respectPause?: boolean }): Promise<OutboxDeliveryResult[]> {
    if (!this.isAcceptingCommands || this.#drainingOutbox || (opts?.respectPause && !this.#outboxDeliveryEnabled)) return [];
    const draining = (async () => {
      const results: OutboxDeliveryResult[] = [];
      const items = listPendingOutboxItems(this.govDb, this.#epochBox.current);
      for (const item of items) {
        if (this.#closed) break;
        const tid = Number(item.tool_task_id) as TaskId;
        const taskRec = await this.harness.getTask(tid, BACKGROUND_CONTEXT);

        if (!taskRec) {
          recordOutboxDeliveryOutcome(this.govDb, {
            approvalId: item.approval_id,
            sdkOutcome: "not_found",
            taskObservedDecisionOrFinished: false,
            reason: "task_not_found_during_delivery",
            now: this.#now(),
          });
          results.push({
            approvalId: item.approval_id,
            signalKey: item.signal_key,
            sdkResult: "not_found",
            action: "isolated",
          });
          continue;
        }

        if (taskRec.state.status === "terminal" || taskRec.abortRequested) {
          const alreadyConsumed = item.effect_state !== null && item.effect_state !== "READY";
          recordOutboxDeliveryOutcome(this.govDb, {
            approvalId: item.approval_id,
            sdkOutcome: "closed",
            taskObservedDecisionOrFinished: alreadyConsumed,
            reason: alreadyConsumed ? "already_consumed_before_close" : "tool_terminated_before_claim",
            now: this.#now(),
          });
          results.push({
            approvalId: item.approval_id,
            signalKey: item.signal_key,
            sdkResult: "closed",
            action: alreadyConsumed ? "acked" : "isolated",
          });
          continue;
        }

        const proposalKeyPrefix = `sig:${item.runtime_epoch}:${item.proposal_id}:r`;
        const awaitedSignal =
          taskRec.state.status === "sleeping"
            ? taskRec.state.signals?.find(
                (s) => s.signal === AegisApprovalSignal.name && s.key.startsWith(proposalKeyPrefix),
              )
            : undefined;
        const deliveryKey = awaitedSignal?.key ?? item.signal_key;
        const existingMemo =
          "memos" in taskRec && taskRec.memos
            ? taskRec.memos[`pi.signal.${AegisApprovalSignal.name}/${deliveryKey}`]
            : undefined;

        if (taskRec.state.status !== "sleeping" && existingMemo === undefined) {
          continue;
        }

        const payload = {
          approvalId: item.approval_id,
          decision: item.approval_state,
          revision: item.revision,
        };
        const sdkResult = await this.harness.signal(
          tid,
          AegisApprovalSignal,
          deliveryKey,
          payload,
          BACKGROUND_CONTEXT,
        );

        // E03 test seam: crash/hook right after SDK accepted signal and before local ACK
        if (this.config.onAfterSignalBeforeAck) {
          await this.config.onAfterSignalBeforeAck({
            approvalId: item.approval_id,
            sdkResult,
          });
        }

        let duplicateCheck: DuplicateCheckOutcome | undefined = undefined;
        if (sdkResult === "duplicate") {
          const latestTask = await this.harness.getTask(tid, BACKGROUND_CONTEXT);
          const memos = latestTask && "memos" in latestTask ? latestTask.memos : undefined;
          duplicateCheck = verifyDuplicateSignalValue(memos, AegisApprovalSignal.name, deliveryKey, payload);
        }

        const alreadyConsumed = item.effect_state !== null && item.effect_state !== "READY";
        const outcome = recordOutboxDeliveryOutcome(this.govDb, {
          approvalId: item.approval_id,
          sdkOutcome: sdkResult,
          duplicateCheck,
          taskObservedDecisionOrFinished: alreadyConsumed,
          now: this.#now(),
        });
        results.push({
          approvalId: item.approval_id,
          signalKey: item.signal_key,
          sdkResult,
          ...(duplicateCheck ? { duplicateCheck } : {}),
          action: outcome.outboxState === "ACKED" ? "acked" : "isolated",
        });
      }

      const decisionItems = hasStageTwoCapabilities(this.config.egressPolicy?.stage)
        ? listPendingDecisionOutboxItems(this.govDb, this.#epochBox.current) : [];
      for (const item of decisionItems) {
        if (this.#closed) break;
        const tid = Number(item.tool_task_id) as TaskId;
        const taskRec = await this.harness.getTask(tid, BACKGROUND_CONTEXT);
        const alreadyConsumed = item.consumed_count >= 1;

        if (!taskRec) {
          recordDecisionOutboxOutcome(this.govDb, {
            decisionId: item.decision_id,
            sdkOutcome: "not_found",
            taskObservedAnswer: alreadyConsumed,
            reason: alreadyConsumed ? "already_consumed_before_missing" : "decision_task_not_found",
            now: this.#now(),
          });
          this.emitConversationChange({
            conversationId: item.conversation_id,
            kind: "governance",
            detail: { decisionId: item.decision_id, sdkResult: "not_found" },
          });
          continue;
        }

        if (taskRec.state.status === "terminal" || taskRec.abortRequested) {
          recordDecisionOutboxOutcome(this.govDb, {
            decisionId: item.decision_id,
            sdkOutcome: "closed",
            taskObservedAnswer: alreadyConsumed,
            reason: alreadyConsumed ? "already_consumed_before_close" : "decision_task_closed_unverified",
            now: this.#now(),
          });
          this.emitConversationChange({
            conversationId: item.conversation_id,
            kind: "governance",
            detail: { decisionId: item.decision_id, sdkResult: "closed" },
          });
          continue;
        }

        if (String(taskRec.conversationId) !== item.conversation_id) {
          recordDecisionOutboxOutcome(this.govDb, {
            decisionId: item.decision_id, sdkOutcome: "invalid", reason: "decision_task_lineage_mismatch", now: this.#now(),
          });
          continue;
        }

        const sdkResult = await this.harness.signal(
          tid,
          AegisDecisionSignal,
          item.signal_key,
          { decisionId: item.decision_id, version: item.version },
          BACKGROUND_CONTEXT,
        );

        if (this.config.onAfterDecisionSignalBeforeAck) {
          await this.config.onAfterDecisionSignalBeforeAck({
            decisionId: item.decision_id,
            sdkResult,
          });
        }

        recordDecisionOutboxOutcome(this.govDb, {
          decisionId: item.decision_id,
          sdkOutcome: sdkResult,
          taskObservedAnswer: alreadyConsumed,
          now: this.#now(),
        });
        this.emitConversationChange({
          conversationId: item.conversation_id,
          kind: "governance",
          detail: { decisionId: item.decision_id, sdkResult },
        });
      }
      return results;
    })();
    this.#drainingOutbox = draining;
    try { return await draining; } finally { this.#drainingOutbox = undefined; }
  }

  #startMaintenanceLoop(): void {
    if (this.#maintenanceTimer) return;
    this.#maintenanceTimer = setInterval(() => {
      if (this.#closed || this.#health !== "READY") return;
      try {
        const now = this.#now();
        chargeBoundExpiredReservations(this.govDb, { now });
        expireOverdueBusinessDecisions(this.govDb, now);
      } catch {
        // ignore transient contention / shutdown race
      }
      const now = this.#now();
      if (this.#attachments && now >= this.#attachmentsSweepAt) {
        this.#attachmentsSweepAt = now + 500;
        try { this.sweepAttachments(); } catch { /* retry on the next maintenance tick */ }
      }
      if (this.#background && !this.#workerSweep && now >= this.#workerSweepAt) {
        this.#workerSweepAt = now + 500;
        void this.revokeBackgroundWorkerAccess().catch(() => {});
      }
      if (this.#outboxDeliveryEnabled) {
        void this.deliverPendingOutbox().catch(() => {});
      }
    }, 40);
    this.#maintenanceTimer.unref();
  }

  /**
   * Graceful shutdown order (Taskbook 1 Section 2):
   * Stop intake and wait for host-side polling and delivery. Sync the paired watermark,
   * close the Harness, reconcile this installation's Docker resources, then close SQLite and release the lock.
   */
  close(): Promise<void> {
    this.#closing ??= this.#close();
    return this.#closing;
  }

  async #close(): Promise<void> {
    this.#closed = true;
    this.#health = "STOPPED";
    this.#outboxDeliveryEnabled = false;
    this.#todoReminderPoller?.stop();
    if (this.#maintenanceTimer) {
      clearInterval(this.#maintenanceTimer);
      this.#maintenanceTimer = null;
    }
    await Promise.allSettled([this.#dreaming?.stop(), this.#routinePoller?.stop(), this.#drainingOutbox, this.#workerSweep,
      this.#shadow?.waitForBatch(), ...this.#draftingCandidates.values(), ...this.#conversationIndexing.values()]);
    try {
      await this.syncPairedManifestWatermark();
    } catch {
      // ignore if startup failed before anchoring
    }
    try {
      await this.#sandboxJobs?.close();
      await this.customMcp?.close();
      await this.harness.close(BACKGROUND_CONTEXT);
      await this.#codeMode?.close();
      if (this.#sandboxJobs) {
        const reconciled = await this.#sandboxJobs.reconcile();
        if (reconciled.conflicts) throw new Error("Stage three Docker resources require reconciliation.");
      }
    } finally {
      try {
        this.govDb.close();
      } finally {
        await this.lock.release();
      }
    }
  }
}
