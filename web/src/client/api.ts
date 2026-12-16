import { AUTH_ENDED, clearAllDrafts } from "./tab-drafts";

export interface HealthInfo {
  health: string;
  uiMode?: string;
  mobileHttpsEnabled?: boolean;
  acceptingCommands: boolean;
  runtimeEpoch: string;
  pairedCheckOk: boolean;
}

export interface ConversationItem {
  conversationId: string;
  scopeId: string;
  principalId: string;
  runtimeEpoch: string;
  isActiveEpoch: boolean;
  createdAt: number;
  title?: string | null;
  archived?: boolean;
}

export type ConversationSearchResult = {
  conversationId: string;
  runtimeEpoch: string;
  title: string | null;
  archived: boolean;
  snippet: string;
};

export interface ProposalView {
  proposalId: string;
  runtimeEpoch: string;
  conversationId: string;
  toolTaskId?: string;
  callId?: string;
  toolName: string;
  target: string;
  tier?: 0 | 1 | 2;
  autoIssuedTier0?: boolean;
  revision: number;
  actionHash: string;
  snapshot: Record<string, unknown>;
  draftRedacted?: boolean;
  approvalId: string;
  approvalState: string;
  expiresAt: number;
  expired: boolean;
  hasChallenge: boolean;
  effect: {
    effectId: string;
    state: string;
    claimedAt: number | null;
    receiptRef: string | null;
    reason: string | null;
    reconciledBy: string | null;
    reconcileEvidence: string | null;
  } | null;
  uiStatusLabel: string;
  createdAt?: number;
}

export interface BusinessDecisionOption {
  id: string;
  label: string;
  description?: string;
}

export interface BusinessDecisionView {
  decisionId: string;
  runtimeEpoch: string;
  conversationId: string;
  scopeId: string;
  toolTaskId: string;
  callId: string;
  signalKey: string;
  version: number;
  question: string;
  options: BusinessDecisionOption[];
  allowFreeText: boolean;
  sourceKind: "chat" | "routine";
  sourceLabel: string | null;
  routineId: string | null;
  triggerId: string | null;
  state: "PENDING" | "ANSWERED" | "EXPIRED" | "CANCELLED";
  deliveryStatus: "WAITING" | "RECORDED" | "DELIVERED" | "RESUMED" | "NEEDS_REVIEW" | "EXPIRED" | "CANCELLED";
  deliveryReason: string | null;
  expiresAt: number;
  selectedOption: string | null;
  answerText: string | null;
  answeredBy: string | null;
  answeredAt: number | null;
  answerSource: string | null;
  consumedAt: number | null;
  consumedCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface RoutineDraftView {
  draftId: string;
  runtimeEpoch: string;
  conversationId: string;
  principalId: string;
  scopeId: string;
  version: number;
  state: "DRAFT" | "CONFIRMED" | "CANCELLED";
  name: string;
  prompt: string;
  timezone: string;
  scheduleKind: "once" | "daily" | "weekly";
  scheduleSpec: Record<string, unknown>;
  skipCondition: { kind: string; label: string } | null;
  nextRunUtcMs: number;
  nextRunLocalText: string;
  missingFields: string[];
  parserDefaults: string[];
  sourceKind: "chat" | "workspace" | "todo";
  sourceTodoId: string | null;
  previewHash: string;
  confirmedRoutineId: string | null;
  requiresConfirmation: boolean;
  matchedRuleId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface PersonalTodoView {
  todoId: string;
  watchHint?: { suffix: string; seq: number };
  principalId: string;
  scopeId: string;
  title: string;
  notes: string;
  dueAt: number | null;
  remindAt: number | null;
  remindedAt: number | null;
  reminderDue: boolean;
  status: "OPEN" | "DONE";
  sourceConversationId: string | null;
  sourceRuntimeEpoch: string | null;
  sourceLabel: string | null;
  canOpenSourceConversation: boolean;
  version: number;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ConversationRunSummaryView {
  runId: string;
  runtimeEpoch: string;
  conversationId: string;
  status: "RUNNING" | "WAITING" | "DONE" | "FAILED" | "ABORTED" | "NEEDS_REVIEW";
  failureReason: string | null;
  piGenerationTaskId: string | null;
  firstEntryId: number | null;
  lastEntryId: number | null;
  answerEntryId: number | null;
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  waitMs: number;
  toolCallsCount: number;
  modelRequestsCount: number;
  routineId: string | null;
  triggerId: string | null;
  artifacts: string[];
  toolsUsed: string[];
  steps: Array<{ callId: string; name: string; status: "DONE" | "FAILED" | "UNKNOWN" }>;
  actions: Array<{ proposalId: string; toolName: string; approvalState: string; effectState: string | null }>;
  cost: {
    promptCache: PromptCacheSummary;
    settledMu: number;
    heldMu: number;
    conservativeMu: number;
    requestCount: number;
    attributed: boolean;
  };
  updatedAt: number;
}

export interface AuthorizedAuditLogItem {
  seq: number;
  occurredAt: number;
  dateKey: string;
  category: "approval" | "effect" | "decision" | "routine" | "permission" | "budget" | "todo" | "persona";
  entityType: string;
  entityId: string;
  eventType: string;
  reason: string | null;
  conversationId: string | null;
  canViewRun: boolean;
  runId: string | null;
  routineId: string | null;
  triggerId: string | null;
  deltaMu: number | null;
}

export interface PersonaResponse {
  ok: boolean;
  templateText?: string;
  persona: {
    personaId: string;
    principalId: string;
    version: number;
    contentText: string;
    contentSha256: string;
    updatedBy: string;
    updatedAt: number;
  };
  destination: {
    provider: string;
    modelId: string;
    baseUrl: string;
    slotName: string;
  } | null;
  destinationAuthorized: boolean;
  willSendOnNextRequest: boolean;
}

export type ChatAttachment = {
  attachmentId: string;
  kind: "image" | "text_document";
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  warnings: string[];
};

export const chatAttachmentUrl = (id: string) => `/api/attachments/${encodeURIComponent(id)}`;

export interface ChatMessage {
  attachments?: ChatAttachment[];
  attachmentRedacted?: boolean;
  role: string;
  content: unknown;
  entryId?: number;
  canBranch?: true;
  failed?: boolean;
  truncated?: boolean;
  timestamp?: number;
  durationMs?: number;
  toolResult?: { callId: string; name: string; failed: boolean };
  usage?: { modelId: string; input: number; output: number; cacheRead: number; cacheWrite: number };
}

export interface ConversationThinking {
  level: ModelThinkingLevel;
  supported: ModelThinkingLevel[];
  model?: { slotName: string; modelId: string; contextWindow: number } | null;
}

export interface ConversationSnapshot {
  contextTokens?: number;
  handoffAvailable?: boolean;
  attachmentsAvailable?: boolean;
  attachmentDestination?: { modelId: string; fingerprint: string } | null;
  conversationId: string;
  scopeId: string;
  runtimeEpoch: string;
  activeRuntimeEpoch: string;
  isActiveEpoch: boolean;
  health: string;
  streamInstanceId?: string;
  seq?: number;
  cursor?: string;
  serverNow?: number;
  proposals: ProposalView[];
  businessDecisions?: BusinessDecisionView[];
  routineDrafts?: RoutineDraftView[];
  runs?: ConversationRunSummaryView[];
  chatCommands: Array<{
    commandId: string;
    chatKey: string;
    status: string;
    contentPreview: string;
    uiStatusLabel: string;
    createdAt: number;
  }>;
  sources: Array<{
    recordId: string;
    sourceType: string;
    sourceId: string;
    versionRef: string;
    title: string;
    contentDigest: string;
    metadata: Record<string, unknown>;
    createdAt: number;
  }>;
  revokedSourceCount: number;
  fileImports: Array<{
    importId: string;
    targetRelPath: string;
    state: string;
    artifactSha256: string;
    conflictRelPath: string | null;
    reason: string | null;
  }>;
  budgetAccounts: Array<{
    account_id: string;
    kind: string;
    limit_mu: number;
    held_mu: number;
    charged_mu: number;
    frozen: number;
  }>;
  budgetReservations: Array<{
    request_id: string;
    purpose: string;
    upper_mu: number;
    actual_mu: number | null;
    state: string;
    reserved_at: number;
  }>;
  budgetDenials: Array<{
    seq: number;
    occurredAt: number;
    code: string;
    message: string;
    sourceType?: string;
  }>;
  messages: ChatMessage[];
  livePartial: { text: string; thinking?: string; attempt: number } | null;
  thinking?: ConversationThinking | null;
  activeTools: Array<{ callId: string; name: string; status: string }>;
  foreground?: { running: boolean; canContinue: boolean; compacting?: boolean };
  backgroundWorkers?: Array<{ taskId: string; childConversationId: string; status: string; phase: string | null;
    canCancel: boolean; activity?: { tool: { taskId: string; name: string; elapsedSeconds: number } | null;
      queuedSteers: number; recentOutput: string | null } | null }>;
  workerTasks: Array<{
    workerConversationId: string;
    parentConversationId: string;
    ownerTaskId: string;
    status: string;
    slotName: string;
    summary?: string;
    updatedAt: number;
  }>;
  streamMetrics?: {
    firstTokenMs: number | null;
    totalMs: number;
    requestId: string;
    completedAt: number;
  } | null;
}

export interface ConnectorsStatus {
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

export type ModelThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface OperatorWorkspace {
  root: string;
  readPaths: string[];
  writePaths: string[];
}

export type DisclosureSlot = "router" | "worker";
export type DisclosurePurpose = "conversation" | "cognitive";
export interface WorkspaceDisclosure {
  slotName: DisclosureSlot;
  purpose: DisclosurePurpose;
  root?: string;
  target: { provider: string; modelId: string; baseUrl: string } | null;
  files: Array<{ relPath: string; contentDigest: string | null; confirmation: string; granted: boolean; managedGrant: boolean; automatic?: boolean; forbidden?: boolean }>;
}

export type WorkspaceFilesResponse = {
  files: Array<{ relPath: string; sizeBytes: number }>;
  writePaths: string[];
};

export type WorkspaceFilePreview = {
  relPath: string;
  sizeBytes: number;
  isBinary: boolean;
  content: string | null;
  truncated: boolean;
};

export type WorkspaceDirectories = {
  path: string | null;
  parent: string | null;
  entries: Array<{ label: string; path: string }>;
  truncated: boolean;
};

export const workspaceDownloadUrl = (relPath: string) => "/api/workspace/files/download?path=" + encodeURIComponent(relPath);

export interface OperatorPreferences {
  trustProfile: "standard" | "strict";
  vaultRoot?: string | null;
  workspace?: OperatorWorkspace | null;
  taskLimitMu?: number;
  dayLimitMu?: number;
  routerThinkingLevel?: ModelThinkingLevel;
  workerThinkingLevel?: ModelThinkingLevel;
  routerModelId: string;
  workerModelId: string;
  routerMaxTokens: number;
  workerMaxTokens: number;
  gmailMailbox: string | null;
  githubWritesEnabled: boolean;
}

export interface OperatorSettings {
  active: OperatorPreferences;
  saved: OperatorPreferences;
  modelChoices: string[];
  thinkingLevels: Record<string, ModelThinkingLevel[]>;
  pendingRestart: boolean;
  minimumBudgetMu?: number;
  outputLimits: { router: number; worker: number };
  gmailMailboxes: string[];
  githubWritesAvailable: boolean;
}

export interface OperatorSettingsResponse {
  customMcpAvailable?: boolean;
  workspaceWarning?: "invalid_workspace_root";
  vaultWarning?: "invalid_vault_root";
  sandboxConfigured?: boolean;
  webSearch?: { provider: "brave" | "tavily" | "searxng" | null; endpoint?: string; allowPrivate?: boolean; credentialConfigured: boolean };
  ok: boolean;
  settings?: OperatorSettings;
  credentials?: {
    router: boolean;
    worker: boolean;
    gmailImap: boolean;
    gmailSmtp: boolean;
    github: boolean;
  };
  connections?: {
    available: boolean;
    active: OperatorConnections;
    saved: OperatorConnections;
    pendingRestart: boolean;
  };
  error?: string;
}

interface OperatorConnections {
  model?: { provider: string; modelId: string; baseUrl: string; credentialConfigured: boolean;
    apiMode?: "builtin" | "custom-openai"; customDisplayName?: string; contextWindow?: number; maxTokens?: number;
    inputPerMTokMu?: number; outputPerMTokMu?: number; allowLoopback?: boolean };
  gmail?: { email: string; mailbox: string; credentialConfigured: boolean };
  github?: { repoId: string; ref: string; filePath: string; credentialConfigured: boolean };
}

export interface CatalogProvider {
  id: string;
  name: string;
  models: Array<{ id: string; name: string; api: string; verifiedEndpoints: string[]; defaultBaseUrl?: string;
    contextWindow: number; maxTokens: number; reasoning: boolean; verified: boolean; apiKeySupported: boolean;
    supportedThinkingLevels: ModelThinkingLevel[]; cost: { input: number; output: number; cacheRead: number; cacheWrite: number } }>;
}

export interface OperatorDisclosure {
  available: boolean;
  granted: boolean;
  modelId?: string;
  baseUrl?: string;
  confirmation?: string;
}

export interface McpPinsResponse {
  servers: Array<{
    serverId: string;
    executablePath: string;
    executableSha256Prefix: string;
    readOnlyMode: boolean;
    approvedBy: string;
    approvedAt: number;
    displayName?: string;
    connected?: boolean;
    connectionCode?: string;
    executableSha256?: string;
  }>;
  tools: Array<{
    serverId: string;
    toolName: string;
    schemaSha256: string;
    pinnedSchemaSha256: string;
    observedSchemaSha256: string;
    canonicalDefJson: string;
    inputSchema: Record<string, unknown> | null;
    drifted: boolean;
    description: string;
    state: "APPROVED" | "QUARANTINED" | "REVOKED";
    reason: string | null;
    updatedAt: number;
    readOnly?: boolean;
    presentInLastList?: boolean;
  }>;
}

export type CustomMcpServer = {
  serverId: string;
  displayName: string;
  command: string;
  args: string[];
  pinnedArtifactPath: string;
  envKeys: string[];
  riskMode: "read_only" | "approved_write";
  enabled: boolean;
  connected?: boolean;
  code?: string;
};

type CustomMcpSettingsInput = Partial<Pick<CustomMcpServer, "displayName" | "command" | "args" | "pinnedArtifactPath" | "riskMode" | "enabled">> & {
  credentialEnv?: Record<string, string | null>;
};

export interface SkillIndexItem {
  skillId: string;
  name: string;
  summary: string;
  version: number;
  state: "ACTIVE" | "REVOKED";
  scriptCount: number;
  versions: number[];
}

export interface SkillBodyDetail {
  skillId: string;
  name: string;
  version: number;
  summary: string;
  body: string;
  bodySha256: string;
  scripts: Array<{
    scriptId: string;
    name: string;
    description: string;
    runtime: string;
    scriptSha256: string;
    reviewedBy: string;
  }>;
}

export interface RoutinePreview {
  name: string;
  prompt: string;
  timezone: string;
  scheduleKind: "once" | "daily" | "weekly";
  scheduleSpec: Record<string, unknown>;
  skipCondition: { kind: string; label: string } | null;
  nextRunUtcMs: number;
  nextRunLocalText: string;
  scopeSummary: string;
  requiresConfirmation: boolean;
  matchedRuleId: string | null;
}

export interface RoutineItem {
  routineId: string;
  scopeId: string;
  name: string;
  prompt: string;
  timezone: string;
  scheduleKind: string;
  skipCondition: { kind: string; label: string } | null;
  enabled: boolean;
  nextRunUtcMs: number | null;
  nextRunLocalText: string | null;
  lastRunUtcMs: number | null;
  lastStatus: string | null;
  lastResultSummary: string | null;
  precheckKind: string | null;
  consecutiveFailures: number;
  latestError: string | null;
  lastConversationId: string | null;
  triggers: Array<{
    triggerId: string;
    scheduledInstantUtc: number;
    correlationKey: string;
    conversationId: string | null;
    state: string;
    reason: string | null;
    updatedAt: number;
  }>;
}

export interface RuleItem {
  ruleId: string;
  scopeId: string;
  toolName: string;
  tier: number;
  targetPattern: string;
  actionSummary: string;
  expiresAt: number;
  createdAt: number;
  revokedAt: number | null;
  revokeReason: string | null;
}

export type MemoryModelContext = { available: false } | {
  available: true;
  provider: string;
  modelId: string;
  baseUrl: string;
  scopeId: string;
  canManage: boolean;
  notes: Array<{
    noteId: string;
    title: string;
    version: number;
    tier?: string;
    authorized: boolean;
    confirmation?: string;
    managedGrant?: boolean;
  }>;
};

export interface MemoryResponse {
  scopeId?: string;
  review?: {
    suggestions: Array<{
      id: string;
      revision: string;
      domain: string;
      kind: "DUPLICATE" | "CONFLICT" | "STALE_ARCHIVE" | "PROMOTE_TO_L0" | "DEMOTE_TO_L2";
      proposal: { title: string; body: string } | null;
      state: "PENDING" | "ACCEPTED" | "IGNORED" | "INVALIDATED";
      sources: Array<{ noteId: string; version: number; title: string; body: string }>;
    }>;
    drafts: Array<{ id: string; revision: string; title: string; body: string; tier: MemoryTier; domain: string }>;
    archived: Array<{ noteId: string; version: number; title: string; domain: string; archivedAt: number }>;
  };
  l0Snapshot: {
    budgetStatus: string;
    domain: string;
    noteCount: number;
    renderedText: string;
    snapshotDigest: string;
  };
  notes: Array<{
    noteId: string;
    domain: string;
    tier: string;
    title: string;
    body: string;
    version: number;
    contentDigest: string;
    createdAt: number;
  }>;
  tombstones: Array<{
    noteId: string;
    title: string;
    domain: string;
    deletedAt: number;
    reason: string;
    ftsCleaned: boolean;
  }>;
}

export type MemoryTier = "L0" | "L1" | "L2";
export type MemoryEditor = {
  title: string; body: string; tier: MemoryTier; domain: string; noteId?: string; expectedVersion?: number;
};

export interface PromptCacheSummary {
  inputTokens: number;
  cacheReadTokens: number;
  lowHitRequests: number;
  cachedPercent: number | null;
}

export function formatPromptCache(cache: PromptCacheSummary): string {
  const percent = cache.cachedPercent === null ? "—" : `${cache.cachedPercent.toFixed(1)}%`;
  return `输入 ${cache.inputTokens.toLocaleString()} Token · 缓存命中 ${percent} · 低命中 ${cache.lowHitRequests} 笔`;
}

export interface BudgetSummary {
  lowCacheCost?: { chargedMu: number; lowHitMu: number; percent: number | null };
  promptCache: PromptCacheSummary;
  poolTotals?: Array<{
    pool: "prod" | "shadow" | "summary";
    limitMu: number | null;
    settledMu: number;
    heldMu: number;
    chargedBoundMu: number;
    availableMu: number | null;
    promptCache: PromptCacheSummary;
  }>;
  zone: string;
  chargeDay: string;
  runtimeEpoch: string;
  dayAccount: {
    accountId: string;
    limitMu: number;
    heldMu: number;
    chargedMu: number;
    availableMu: number;
    frozen: boolean;
  };
  taskAccounts: Array<{
    label?: string;
    accountId: string;
    limitMu: number;
    heldMu: number;
    chargedMu: number;
    availableMu: number;
    frozen: boolean;
  }>;
  totals: {
    settledMu: number;
    chargedBoundMu: number;
    chargedBoundCount: number;
    heldMu: number;
    byPurpose: Record<string, { count: number; chargedMu: number; heldMu: number; boundMu: number }>;
  };
  reservations: Array<{
    requestId: string;
    conversationId: string;
    ownerTaskId: string;
    purpose: string;
    chargeDay: string;
    upperMu: number;
    actualMu: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    cacheReadTokens: number | null;
    cacheWriteTokens: number | null;
    state: string;
    reservedAt: number;
  }>;
}

export function formatMicroUsd(mu: number): string {
  const usd = mu / 1_000_000;
  return `$${usd.toFixed(4)}`;
}

export function extractThinking(content: unknown): string {
  return Array.isArray(content) ? content
    .filter((block) => block?.type === "thinking" && typeof block.thinking === "string")
    .map((block) => block.thinking).join("\n") : "";
}

export function extractPlainMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const obj = part as Record<string, unknown>;
          if (obj["type"] === "thinking") return "";
          if (obj["type"] === "text" && typeof obj["text"] === "string") return obj["text"];
          if (obj["type"] === "toolCall") {
            return `[调用工具 ${String(obj["name"] ?? "unknown")}] ${JSON.stringify(obj["arguments"] ?? {})}`;
          }
          return JSON.stringify(obj);
        }
        return String(part ?? "");
      })
      .filter(Boolean)
      .join("\n");
  }
  if (content && typeof content === "object") {
    return JSON.stringify(content, null, 2);
  }
  return String(content ?? "");
}

export interface ShadowBatchMetric {
  calls: number;
  failureRate: number;
  elapsedMs: number;
  costMu: number;
  heldMu: number;
  passed: boolean;
}

export interface SkillCandidateView {
  candidateId: string;
  skillId: string;
  sourceRunId: string;
  digest: string;
  revision: number;
  state: "DRAFT" | "SHADOW_VERIFIED" | "DISCLOSURE_RESTRICTED" | "PROMOTED" | "REJECTED" | "ROLLED_BACK";
  body: string | null;
  steps: Array<{ step: number; toolClass: string; code: string }>;
  originalToolCalls: number | null;
  activeVersion: number;
  previousVersion: number | null;
  promotedVersion: number | null;
  revoked: boolean;
  eligible: boolean;
  shadowRuns: Array<{
    runId: string;
    state: string;
    comparison: { passed: boolean; expected: number; calls: number; success: number; failed: number } | null;
  }>;
  shadowBatches: Array<{
    batchId: string; state: string; controlVersion: number; upperMu: number;
    pairs: Array<{ runId: string; recordingSha256: string; control: ShadowBatchMetric | null; treatment: ShadowBatchMetric | null }>;
  }>;
}

export type HostResult<T> = ({ ok: true } & T) | { ok: false; error?: string };

// References belong in the request body. A timeout never retries a mutation.
export function hostPost<T>(path: `/api/v3/${string}`, body: unknown, signal?: AbortSignal, timeoutMs = 20_000) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return reqJson<HostResult<T>>(path, {
    method: "POST", cache: "no-store", body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
}

export async function reqJson<T>(url: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  if (res.status === 401 && url !== "/api/auth/login") {
    clearAllDrafts();
    window.dispatchEvent(new Event(AUTH_ENDED));
  }
  return { status: res.status, data };
}

export type CognitiveView = "active" | "dismissed" | "failed" | "all";
export type CaptureMode = "auto" | "briefing" | "batch" | "note";

export interface CognitiveItemView {
  canonicalUrl?: string | null;
  note?: string;
  id: string;
  title: string;
  status: "QUEUED" | "FETCHING" | "TRIAGING" | "LINKING" | "READY" | "FAILED";
  verdict: string | null;
  rawPath: string | null;
  triage: { readMinutes: number; densityScore: number; originalityScore: number; takeaways: string[] } | null;
  critique: { assumptions: string[]; biases: string[]; verifyPoints: string[] } | null;
  connections: Array<{ path: string; relation: string; evidence: string }>;
  injectionWarnings: string[];
  summarySourceSha256?: string | null;
  errorCode: string | null;
  dismissedAt: number | null;
  preview?: string;
  links?: { label: string; url: string }[];
  compileRequested: boolean;
}

export interface WikiProposalView {
  id: string;
  originKind: "ingest" | "lint";
  summary: string;
  originId: string;
  path: string;
  status: "PENDING" | "APPLIED" | "CONFLICT_SAVED" | "REJECTED" | "SUPERSEDED" | "NEEDS_REVIEW" | "WRITING" | "UNKNOWN";
  diff: string;
  conflictPath: string | null;
}

export interface WikiAnchorView {
  sourceId: string;
  versionId: string;
  basis: "archived_body" | "wiki_file";
  startByte: number;
  endByte: number;
}

export interface WikiReviewView extends WikiProposalView {
  revision: number;
  canApply: boolean;
  relation: string | null;
  gaps: string[];
  claims: Array<{
    claimId: string;
    checkedAt: number;
    text: string;
    subject: string;
    origin: string;
    appliesTo: Record<string, string | null>;
    anchors: WikiAnchorView[];
    assessment: {
      relation: string | null;
      applicability: string;
      location: string;
      by: string;
      support: string;
      originalRecord?: WikiAnchorView;
    };
    gaps: string[];
  }>;
  quotes: Array<{ claimId: string; quotes: string[] }>;
  sources: Array<Pick<WikiAnchorView, "sourceId" | "versionId" | "basis"> & {
    coverage: string; kind: string; capturedAt: number;
  }>;
}

export const cognitiveApi = {
  items: (offset = 0, view: CognitiveView = "active", hideSkipped = false) => reqJson<{ ok: boolean; error?: string; canCapture: boolean; items: CognitiveItemView[] }>(
    `/api/v3/cognitive/items?limit=20&offset=${offset}&view=${view}&hideSkipped=${hideSkipped ? 1 : 0}`),
  dismiss: (id: string, dismissed: boolean) => reqJson<{ ok: boolean }>("/api/v3/cognitive/items/" + encodeURIComponent(id) + "/dismiss",
    { method: "POST", body: JSON.stringify({ dismissed }) }),
  reviewSummary: (id: string, digest: string) => reqJson<{ ok: boolean }>("/api/v3/cognitive/items/" + encodeURIComponent(id) +
    "/review-summary", { method: "POST", body: JSON.stringify({ digest }) }),
  retry: (id: string) => reqJson<{ ok: boolean }>("/api/v3/cognitive/items/" + encodeURIComponent(id) + "/retry", { method: "POST" }),
  dismissSkipped: () => reqJson<{ ok: boolean; count: number }>("/api/v3/cognitive/items/dismiss-skipped", { method: "POST" }),
  capture: (text: string, preview = false, mode: CaptureMode = "auto") => reqJson<{
    ok: boolean; error?: string; count?: number; items?: Array<{ id: string; duplicate: boolean }>;
  }>("/api/v3/cognitive/capture-batch", { method: "POST", body: JSON.stringify({ text, preview, mode }) }),
  item: (id: string) => reqJson<{ ok: boolean; item: CognitiveItemView & { source: string | null } }>(
    "/api/v3/cognitive/items/" + encodeURIComponent(id)),
  compile: (id: string) => reqJson<{ ok: boolean; item: CognitiveItemView }>(
    "/api/v3/cognitive/items/" + encodeURIComponent(id) + "/compile-wiki", { method: "POST" }),
  proposals: (offset = 0, origin?: "lint" | "ingest") => reqJson<{ ok: boolean; proposals: WikiProposalView[]; pendingCount?: number }>(
    "/api/v3/wiki/proposals?limit=20&offset=" + offset + (origin ? "&origin_kind=" + origin + "&status=PENDING" : "&includePending=1")),
  retitle: (id: string, heading: string) => reqJson<{ ok: boolean; proposal: WikiProposalView }>(
    "/api/v3/wiki/proposals/" + encodeURIComponent(id) + "/heading", { method: "POST", body: JSON.stringify({ heading }) }),
  review: (id: string) => reqJson<{ ok: boolean; proposal: WikiReviewView; reviewRef: string | null }>(
    "/api/v3/wiki/proposals/" + encodeURIComponent(id) + "/review", { method: "POST", body: "{}" }),
  rebuild: (id: string) => reqJson<{ ok: boolean; item: CognitiveItemView }>(
    "/api/v3/wiki/proposals/" + encodeURIComponent(id) + "/rebuild", { method: "POST", body: "{}" }),
  decide: (id: string, action: "apply" | "reject", reviewRef?: string) =>
    reqJson<{ ok: boolean; proposal: WikiProposalView; error?: string }>(
      "/api/v3/wiki/proposals/" + encodeURIComponent(id) + "/" + action,
      { method: "POST", body: reviewRef ? JSON.stringify({ reviewRef }) : undefined }),
  tree: (directory?: string, titles = false) => reqJson<{ ok: boolean; files: Array<{ relPath: string; sizeBytes: number; title?: string }> }>(
    "/api/v3/wiki/tree?" + new URLSearchParams({
      ...(directory ? { directory } : {}), ...(titles ? { titles: "1" } : {}),
    }).toString()),
  file: (path: string) => reqJson<{ ok: boolean; file: { relPath: string; content: string } }>(
    "/api/v3/wiki/file?path=" + encodeURIComponent(path)),
};

export type RadarKind = "rss" | "search_query" | "grok_imap" | "web_sentinel";
export type RadarSourceView = { source_id: string; kind: RadarKind; name: string; url_or_query: string;
  watch_rule: string | null; interval_minutes: number; consecutive_failures: number; enabled: number; last_checked_at: number | null;
  last_content_hash: string | null; last_triggered_at: number | null; lastError?: string | null };
export type RadarSourceForm = { kind: RadarKind; name: string; target: string; watchRule: string; intervalMinutes: number };
export const radarApi = {
  inbox: () => reqJson<{ ok: boolean; briefing?: { date: string; path: string; costMu: number;
    highlights: Array<{ itemId: string; title: string; url: string | null; summary: string; topics: string[] }> };
    alerts: Array<{ itemId: string; title: string; reason: string; evidence: string; url: string; at: number }> }>("/api/v3/radar/inbox"),
  sources: () => reqJson<{ ok: boolean; sources: RadarSourceView[] }>("/api/v3/radar/sources"),
  save: (fields: Partial<RadarSourceForm> & { enabled?: boolean }, id?: string) =>
    reqJson<{ ok: boolean; error?: string }>("/api/v3/radar/sources" + (id ? "/" + encodeURIComponent(id) : ""),
      { method: id ? "PATCH" : "POST", body: JSON.stringify(fields) }),
  remove: (id: string) => reqJson<{ ok: boolean }>("/api/v3/radar/sources/" + encodeURIComponent(id), { method: "DELETE" }),
  refreshBriefing: () => reqJson<{ ok: boolean }>("/api/v3/radar/briefing/refresh", { method: "POST" }),
  lintStatus: () => reqJson<{ ok: boolean; start: string; end: string; zone: string; lastRunAt: number | null; canRun?: boolean }>("/api/v3/wiki/lint/status"),
  runLint: () => reqJson<{ ok: boolean }>("/api/v3/wiki/lint/run", { method: "POST" }),
  pull: (id: string) => reqJson<{ ok: boolean; state?: string; error?: string }>("/api/v3/radar/sources/" + encodeURIComponent(id) + "/pull", { method: "POST" }),
  focus: () => reqJson<{ ok: boolean; prompt?: string }>("/api/v3/radar/grok-focus-prompt"),
  costs: () => reqJson<{ ok: boolean; cache: { cachedPercent: number | null; cacheReadTokens: number; inputTokens: number };
    costs: Record<"router" | "worker", number> }>("/api/v3/cognitive/costs"),
};

export const api = {
  health: () => reqJson<HealthInfo>("/api/health"),
  me: () =>
    reqJson<{ ok: boolean; principalId?: string; activeRuntimeEpoch?: string; mobileHttpsEnabled?: boolean; canManageSettings?: boolean; canManageWorkspace?: boolean }>(
      "/api/auth/me",
    ),
  login: (token: string) =>
    reqJson<{ ok: boolean; principalId?: string; error?: string; canManageSettings?: boolean; canManageWorkspace?: boolean }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  logout: () => reqJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  listConversations: () =>
    reqJson<{ principalId: string; activeRuntimeEpoch: string; conversations: ConversationItem[]; cognitiveAccess?: "standard" | "read" | "none"; conversationManagement?: boolean }>(
      "/api/conversations",
    ),
  searchConversations: (query: string, signal: AbortSignal) =>
    reqJson<{ ok: boolean; results?: ConversationSearchResult[] }>(`/api/conversations/search?q=${encodeURIComponent(query)}`, { signal }),
  updateConversation: (item: ConversationItem, patch: { title?: string; archived?: boolean }) =>
    reqJson<{ ok: boolean; title?: string | null; archived?: boolean }>(`/api/conversations/${encodeURIComponent(item.conversationId)}`,
      { method: "PATCH", body: JSON.stringify({ ...patch, runtimeEpoch: item.runtimeEpoch }) }),
  deleteConversation: (item: ConversationItem) =>
    reqJson<{ ok: boolean; code: string }>(`/api/conversations/${encodeURIComponent(item.conversationId)}?epoch=${encodeURIComponent(item.runtimeEpoch)}`,
      { method: "DELETE" }),
  conversationExportUrl: (item: ConversationItem) =>
    `/api/conversations/${encodeURIComponent(item.conversationId)}/export?epoch=${encodeURIComponent(item.runtimeEpoch)}`,
  createConversation: (slotName: "router" | "worker" = "router", title?: string) =>
    reqJson<{ ok: boolean; conversationId: string; runtimeEpoch: string }>("/api/conversations", {
      method: "POST",
      body: JSON.stringify({ slotName, title }),
    }),
  getSnapshot: (conversationId: string, epoch?: string) =>
    reqJson<ConversationSnapshot>(
      `/api/conversations/${encodeURIComponent(conversationId)}/snapshot${epoch ? `?epoch=${encodeURIComponent(epoch)}` : ""}`,
    ),
  handoffConversation: (conversationId: string, fields: { runtimeEpoch: string; requestKey: string }) =>
    reqJson<{ ok: boolean; code: string; conversationId?: string }>(`/api/conversations/${encodeURIComponent(conversationId)}/handoff`, {
      method: "POST", body: JSON.stringify(fields),
    }),
  branchRetry: (conversationId: string, fields: { runtimeEpoch: string; entryId: number; requestKey: string; editedContent?: string;
    authorizeAttachments?: boolean; attachmentDestination?: string }) =>
    reqJson<{ ok: boolean; code: string; conversationId?: string }>(`/api/conversations/${encodeURIComponent(conversationId)}/branch-retry`,
      { method: "POST", body: JSON.stringify(fields) }),
  compactConversation: (conversationId: string, runtimeEpoch: string) =>
    reqJson<{ ok: boolean; code: string }>(`/api/conversations/${encodeURIComponent(conversationId)}/compact`,
      { method: "POST", body: JSON.stringify({ runtimeEpoch }) }),
  setThinkingLevel: (conversationId: string, runtimeEpoch: string, thinkingLevel: string) =>
    reqJson<{ ok: boolean; thinking?: ConversationSnapshot["thinking"] }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/thinking-level`,
      { method: "PATCH", body: JSON.stringify({ runtimeEpoch, thinkingLevel }) },
    ),
  sendChat: (conversationId: string, params: { content: string; chatKey: string; runtimeEpoch: string; whenBusy?: "followUp" | "steer";
    attachmentIds?: string[]; authorizeAttachments?: boolean; attachmentDestination?: string }) =>
    reqJson<{
      ok: boolean;
      code?: string;
      status?: string;
      uiStatusLabel?: string;
      chatKey?: string;
      message?: string;
    }>(`/api/conversations/${encodeURIComponent(conversationId)}/chat`, {
      method: "POST",
      body: JSON.stringify(params),
    }),
  uploadChatAttachment: (conversationId: string, runtimeEpoch: string, file: File) =>
    reqJson<{ ok?: true; attachment?: ChatAttachment; error?: string }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/attachments`, {
        method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream",
          "x-attachment-filename": encodeURIComponent(file.name), "x-runtime-epoch": runtimeEpoch },
      }),
  discardChatAttachment: (id: string) =>
    reqJson<{ ok?: true }>(chatAttachmentUrl(id), { method: "DELETE" }),
  controlForeground: (conversationId: string, action: "abort" | "continue", runtimeEpoch: string, requestKey?: string) =>
    reqJson<{ ok: boolean; code: string }>(`/api/conversations/${encodeURIComponent(conversationId)}/${action}`, {
      method: "POST", body: JSON.stringify({ runtimeEpoch, requestKey }),
    }),
  cancelWorker: (taskId: string, runtimeEpoch: string) =>
    reqJson<{ ok: boolean; code: string }>(`/api/workers/${encodeURIComponent(taskId)}/cancel`, {
      method: "POST", body: JSON.stringify({ runtimeEpoch }),
    }),
  interruptWorker: (taskId: string, runtimeEpoch: string, toolTaskId: string) =>
    reqJson<{ ok: boolean; code: string }>(`/api/workers/${encodeURIComponent(taskId)}/interrupt`, {
      method: "POST", body: JSON.stringify({ runtimeEpoch, toolTaskId }),
    }),
  saveDraft: (
    proposalId: string,
    params: { conversationId: string; expectedHeadRev: number; target?: string; payload: Record<string, unknown> },
  ) =>
    reqJson<{
      ok: boolean;
      code?: string;
      message?: string;
      revision?: { revision: number; action_hash: string };
      approval?: { approval_id: string };
    }>(`/api/proposals/${encodeURIComponent(proposalId)}/draft`, {
      method: "POST",
      body: JSON.stringify(params),
    }),
  fetchApprovalChallenge: (approvalId: string, conversationId: string) =>
    reqJson<{ ok: boolean; nonce?: string; code?: string; message?: string }>(
      `/api/approvals/${encodeURIComponent(approvalId)}/challenge`,
      {
        method: "POST",
        body: JSON.stringify({ conversationId }),
      },
    ),
  decideApproval: (params: {
    approvalId: string;
    conversationId: string;
    decision: "APPROVE" | "REJECT";
    expectedRevision: number;
    expectedActionHash: string;
    nonce: string;
    decisionKey: string;
  }) =>
    reqJson<{
      ok: boolean;
      code?: string;
      message?: string;
      approvalState?: string;
      effectId?: string | null;
      effectState?: string | null;
    }>("/api/approvals/decide", {
      method: "POST",
      body: JSON.stringify(params),
    }),
  reconcileEffect: (
    effectId: string,
    params: {
      conclusion: "CONFIRMED_SUCCEEDED" | "CONFIRMED_NOT_SENT" | "REMAINS_UNKNOWN";
      evidenceRef: string;
      receiptRef?: string;
    },
  ) =>
    reqJson<{ ok: boolean; code?: string; message?: string }>(
      `/api/effects/${encodeURIComponent(effectId)}/reconcile`,
      {
        method: "POST",
        body: JSON.stringify(params),
      },
    ),
  getConnectorsStatus: () => reqJson<{ ok: boolean; status: ConnectorsStatus }>("/api/connectors/status"),
  workspaceAccess: (id: string, runtimeEpoch: string, paused?: boolean) =>
    reqJson<{ ok: boolean; paused: boolean }>("/api/conversations/" + encodeURIComponent(id) + "/workspace-access",
      { method: "POST", body: JSON.stringify({ runtimeEpoch, paused }) }),
  getWorkspaceDisclosure: (slotName: DisclosureSlot = "router", purpose: DisclosurePurpose = "conversation") =>
    reqJson<WorkspaceDisclosure>("/api/operator-settings/workspace-disclosure?" + new URLSearchParams({ slotName, purpose })),
  getWorkspaceFiles: () => reqJson<WorkspaceFilesResponse>("/api/workspace/files"),
  previewWorkspaceFile: (relPath: string) => reqJson<WorkspaceFilePreview>("/api/workspace/files/preview?path=" + encodeURIComponent(relPath)),
  uploadWorkspaceFile: (relPath: string, file: File, confirmation?: string) =>
    reqJson<{ ok?: boolean; error?: string; confirmation?: string }>("/api/workspace/files/upload?path=" + encodeURIComponent(relPath), {
      method: "POST", body: file, headers: { "content-type": "application/octet-stream",
        ...(confirmation ? { "x-workspace-overwrite": confirmation } : {}) },
    }),
  browseWorkspaceDirectories: (directory?: string) => reqJson<WorkspaceDirectories>("/api/operator-settings/browse-dirs" +
    (directory ? "?path=" + encodeURIComponent(directory) : "")),
  updateWorkspaceDisclosure: (relPath: string, authorized: boolean, confirmation: string,
    slotName: DisclosureSlot = "router", purpose: DisclosurePurpose = "conversation") =>
    reqJson<{ ok: boolean }>("/api/operator-settings/workspace-disclosure", {
      method: "PUT", body: JSON.stringify({ relPath, authorized, confirmation, slotName, purpose }),
    }),
  getOperatorSettings: () => reqJson<OperatorSettingsResponse>("/api/operator-settings"),
  updateWebSearch: (fields: Record<string, unknown>) =>
    reqJson<OperatorSettingsResponse>("/api/operator-settings/web-search", { method: "PUT", body: JSON.stringify(fields) }),
  testWebSearch: () =>
    reqJson<{ ok: boolean; provider?: string; resultCount?: number; sampleTitle?: string | null; error?: string }>(
      "/api/operator-settings/web-search/test", { method: "POST" }),
  getOperatorModelCatalog: () => reqJson<{ providers: CatalogProvider[] }>("/api/operator-settings/model-catalog"),
  saveOperatorConnection: (fields: Record<string, unknown>) =>
    reqJson<OperatorSettingsResponse>("/api/operator-settings/connections", { method: "PUT", body: JSON.stringify(fields) }),
  applyOperatorSettings: () => reqJson<{ ok?: boolean; error?: string }>("/api/operator-settings/apply", { method: "POST" }),
  testOperatorGithubRead: () => reqJson<{ ok: boolean; code: string }>("/api/operator-settings/github/test-read", { method: "POST" }),
  testOperatorGmailRead: () => reqJson<{ ok: boolean; code: string; seenUnchanged?: boolean }>("/api/operator-settings/gmail/test-read", { method: "POST" }),
  testOperatorModel: () => reqJson<{ ok: boolean; conversationId?: string; error?: string }>("/api/operator-settings/model/test", { method: "POST" }),
  getOperatorDisclosure: (kind: "gmail" | "github") =>
    reqJson<OperatorDisclosure>(`/api/operator-settings/disclosure/${kind}`),
  updateOperatorDisclosure: (kind: "gmail" | "github", authorized: boolean, confirmation: string) =>
    reqJson<{ ok: boolean; granted: boolean }>(`/api/operator-settings/disclosure/${kind}`, {
      method: "PUT", body: JSON.stringify({ authorized, confirmation }),
    }),
  updateOperatorSettings: (patch: Partial<OperatorPreferences>) =>
    reqJson<OperatorSettingsResponse>("/api/operator/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  testConnectors: (connector: "gmail" | "github_mcp" | "all") =>
    reqJson<Record<string, unknown>>("/api/connectors/test", {
      method: "POST",
      body: JSON.stringify({ connector }),
    }),
  getMcpPins: () => reqJson<{ ok: boolean } & McpPinsResponse>("/api/mcp/pins"),
  getCustomMcpServers: () => reqJson<{ ok: boolean; servers: CustomMcpServer[] }>("/api/mcp/servers"),
  saveCustomMcpServer: (input: CustomMcpSettingsInput, serverId?: string) =>
    reqJson<{ ok: boolean; server?: CustomMcpServer; error?: string }>("/api/mcp/servers" + (serverId ? "/" + encodeURIComponent(serverId) : ""), {
      method: serverId ? "PATCH" : "POST", body: JSON.stringify(input),
    }),
  deleteCustomMcpServer: (serverId: string) =>
    reqJson<{ ok: boolean; error?: string }>("/api/mcp/servers/" + encodeURIComponent(serverId), { method: "DELETE" }),
  connectCustomMcpServer: (serverId: string) =>
    reqJson<{ ok: boolean; code?: string; error?: string }>("/api/mcp/servers/" + encodeURIComponent(serverId) + "/connect", { method: "POST" }),
  recheckMcpPins: () => reqJson<{ ok: boolean; error?: string }>("/api/mcp/pins/recheck", { method: "POST" }),
  approveMcpPin: (
    serverId: string,
    toolName: string,
    params: { expectedSchemaSha256: string; expectedCanonicalDefJson?: string },
  ) =>
    reqJson<{ ok: boolean; code?: string; error?: string }>(
      `/api/mcp/pins/${encodeURIComponent(serverId)}/${encodeURIComponent(toolName)}/approve`,
      { method: "POST", body: JSON.stringify(params) },
    ),
  revokeMcpPin: (serverId: string, toolName: string, reason?: string) =>
    reqJson<{ ok: boolean; error?: string }>(
      `/api/mcp/pins/${encodeURIComponent(serverId)}/${encodeURIComponent(toolName)}/revoke`,
      { method: "POST", body: JSON.stringify({ reason }) },
    ),
  listSkillCandidates: () => reqJson<{
    ok: boolean; candidates: SkillCandidateView[]; runs: Array<{ runId: string; status: string }>;
    replayAvailable: boolean; batchAvailable: boolean; draftingAvailable: boolean; canManage: boolean; error?: string;
  }>("/api/skill-candidates"),
  skillCandidateAction: (
    action: "create" | "edit" | "replay" | "draft" | "batch" | "promote" | "rollback",
    body: { skillId: string; runId: string } | { candidateId: string; digest: string; body?: string;
      expectedVersion?: number; operationKey?: string; hint?: string; runIds?: string[] },
  ) => reqJson<{ ok: boolean; candidate?: SkillCandidateView; error?: string }>("/api/skill-candidates/" + action, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }),
  listSkills: () => reqJson<{ ok: boolean; skillSetHash: string; skills: SkillIndexItem[] }>("/api/skills"),
  getSkillBody: (skillId: string) =>
    reqJson<{ ok: boolean; error?: string } & SkillBodyDetail>(
      `/api/skills/${encodeURIComponent(skillId)}/body`,
    ),
  activateSkillVersion: (skillId: string, version: number) =>
    reqJson<{ ok: boolean; error?: string }>(`/api/skills/${encodeURIComponent(skillId)}/activate`, {
      method: "POST",
      body: JSON.stringify({ version }),
    }),
  revokeSkill: (skillId: string, reason?: string) =>
    reqJson<{ ok: boolean; error?: string }>(`/api/skills/${encodeURIComponent(skillId)}/revoke`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  listRoutines: () => reqJson<{ ok: boolean; routines: RoutineItem[] }>("/api/routines"),
  previewRoutine: (text: string, timezone?: string) =>
    reqJson<{ ok: boolean; preview?: RoutinePreview; error?: string }>("/api/routines/preview", {
      method: "POST",
      body: JSON.stringify({ text, timezone }),
    }),
  createRoutine: (params: {
    name: string;
    prompt: string;
    timezone: string;
    scheduleSpec: Record<string, unknown>;
    skipCondition: { kind: string; label: string } | null;
    nextRunUtcMs: number;
    confirmed: boolean;
    rememberRule: boolean;
    precheck?: { kind: "imap_unread_delta" } | { kind: "workspace_mtime_delta"; path: string } |
      { kind: "github_readonly_delta"; repoId: string; ref: string; path: string };
  }) =>
    reqJson<{ ok: boolean; routineId?: string; code?: string; error?: string }>("/api/routines", {
      method: "POST",
      body: JSON.stringify(params),
    }),
  pauseRoutine: (routineId: string) =>
    reqJson<{ ok: boolean; error?: string }>(`/api/routines/${encodeURIComponent(routineId)}/pause`, {
      method: "POST",
    }),
  resumeRoutine: (routineId: string, confirmed: boolean) =>
    reqJson<{ ok: boolean; code?: string; error?: string }>(
      `/api/routines/${encodeURIComponent(routineId)}/resume`,
      { method: "POST", body: JSON.stringify({ confirmed }) },
    ),
  listApprovals: () =>
    reqJson<{ ok: boolean; runtimeEpoch: string; serverNow: number; approvals: ProposalView[] }>("/api/approvals"),
  listRules: () => reqJson<{ ok: boolean; rules: RuleItem[] }>("/api/rules"),
  revokeRule: (ruleId: string, reason?: string) =>
    reqJson<{ ok: boolean; error?: string }>(`/api/rules/${encodeURIComponent(ruleId)}/revoke`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  getMemory: (q?: string) =>
    reqJson<{ ok: boolean } & MemoryResponse>(q ? `/api/memory?q=${encodeURIComponent(q)}` : "/api/memory"),
  saveMemory: (scopeId: string, input: (MemoryEditor & { deduplicate?: boolean }) | { draftId: string; revision: string; remember: boolean }) =>
    reqJson<{ ok: boolean; error?: string; noteId?: string; duplicate?: boolean }>("/api/memory", {
      method: "POST", body: JSON.stringify({ ...input, scopeId }),
    }),
  decideDreaming: (scopeId: string, id: string, revision: string, action: "accept" | "ignore") =>
    reqJson<{ ok: boolean; error?: string }>(`/api/memory/dreaming/suggestions/${encodeURIComponent(id)}/decide`, {
      method: "POST", body: JSON.stringify({ scopeId, revision, action }),
    }),
  restoreMemory: (scopeId: string, id: string, version: number) =>
    reqJson<{ ok: boolean; error?: string }>(`/api/memory/${encodeURIComponent(id)}/restore`, {
      method: "POST", body: JSON.stringify({ scopeId, version }),
    }),
  getMemoryModelContext: () => reqJson<MemoryModelContext>("/api/memory/model-context"),
  changeMemoryModelDisclosure: (noteId: string, authorized: boolean, confirmation: string) =>
    reqJson<{ ok: boolean; error?: string }>(`/api/memory/model-context/${encodeURIComponent(noteId)}`, {
      method: "PUT",
      body: JSON.stringify({ authorized, confirmation }),
    }),
  forgetMemory: (noteId: string, reason?: string) =>
    reqJson<{ ok: boolean; tombstoneRecorded?: boolean; ftsCleaned?: boolean; receipt?: string; error?: string }>(
      `/api/memory/${encodeURIComponent(noteId)}/forget`,
      { method: "POST", body: JSON.stringify({ reason }) },
    ),
  getBudgetSummary: () => reqJson<{ ok: boolean } & BudgetSummary>("/api/budget/summary"),
  listDecisions: (params?: { conversationId?: string; onlyPending?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.conversationId) q.set("conversationId", params.conversationId);
    if (params?.onlyPending) q.set("onlyPending", "1");
    const qs = q.toString();
    return reqJson<{ ok: boolean; decisions: BusinessDecisionView[] }>(`/api/decisions${qs ? `?${qs}` : ""}`);
  },
  answerDecision: (
    decisionId: string,
    params: {
      expectedVersion: number;
      selectedOption?: string | null;
      answerText?: string | null;
      answerSource: "card" | "inbox" | "chat_targeted";
      idempotencyKey?: string;
    },
  ) =>
    reqJson<{ ok: boolean; idempotentReplay?: boolean; decision?: BusinessDecisionView; code?: string; error?: string }>(
      `/api/decisions/${encodeURIComponent(decisionId)}/answer`,
      { method: "POST", body: JSON.stringify(params) },
    ),
  redeliverDecision: (decisionId: string) =>
    reqJson<{ ok: boolean; decision?: BusinessDecisionView; error?: string }>(
      `/api/decisions/${encodeURIComponent(decisionId)}/redeliver`,
      { method: "POST" },
    ),
  listRoutineDrafts: (conversationId: string) =>
    reqJson<{ ok: boolean; drafts: RoutineDraftView[] }>(
      `/api/routine-drafts?conversationId=${encodeURIComponent(conversationId)}`,
    ),
  upsertRoutineDraft: (params: {
    draftId?: string;
    expectedVersion?: number;
    conversationId?: string;
    scopeId?: string;
    text?: string;
    name?: string;
    prompt?: string;
    timezone?: string;
    scheduleSpec?: Record<string, unknown>;
    skipCondition?: { kind: string; label: string } | null;
    sourceKind?: "chat" | "workspace" | "todo";
    sourceTodoId?: string | null;
  }) =>
    reqJson<{ ok: boolean; draft?: RoutineDraftView; code?: string; error?: string }>("/api/routine-drafts", {
      method: "POST",
      body: JSON.stringify(params),
    }),
  confirmRoutineDraft: (
    draftId: string,
    params: { expectedVersion: number; expectedPreviewHash?: string; confirmIdempotencyKey?: string; rememberRule?: boolean },
  ) =>
    reqJson<{
      ok: boolean;
      idempotentReplay?: boolean;
      routineId?: string;
      draft?: RoutineDraftView;
      refreshedDraft?: RoutineDraftView;
      code?: string;
      error?: string;
    }>(`/api/routine-drafts/${encodeURIComponent(draftId)}/confirm`, {
      method: "POST",
      body: JSON.stringify(params),
    }),
  listTodos: (status: "OPEN" | "DONE" | "ALL" = "ALL", signal?: AbortSignal) =>
    reqJson<{ ok: boolean; todos: PersonalTodoView[] }>(`/api/todos?status=${status}`, { signal, cache: "no-store" }),
  createTodo: (params: {
    title: string;
    notes?: string;
    dueAt?: number | null;
    remindAt?: number | null;
    sourceConversationId?: string | null;
    sourceLabel?: string | null;
  }) =>
    reqJson<{ ok: boolean; todo?: PersonalTodoView; error?: string }>("/api/todos", {
      method: "POST",
      body: JSON.stringify(params),
    }),
  updateTodo: (
    todoId: string,
    params: { expectedVersion?: number; title?: string; notes?: string; dueAt?: number | null; remindAt?: number | null },
  ) =>
    reqJson<{ ok: boolean; todo?: PersonalTodoView; error?: string }>(`/api/todos/${encodeURIComponent(todoId)}`, {
      method: "PATCH",
      body: JSON.stringify(params),
    }),
  snoozeTodo: (todoId: string, expectedVersion: number) =>
    reqJson<{ ok: boolean; todo?: PersonalTodoView; error?: string }>(`/api/todos/${encodeURIComponent(todoId)}/snooze`, {
      method: "POST",
      body: JSON.stringify({ expectedVersion }),
    }),
  followUpTodo: (todoId: string) =>
    reqJson<{ ok: boolean; conversationId?: string; error?: string }>(`/api/todos/${encodeURIComponent(todoId)}/follow-up`, {
      method: "POST",
    }),
  setTodoStatus: (todoId: string, status: "OPEN" | "DONE", expectedVersion?: number) =>
    reqJson<{ ok: boolean; idempotentReplay?: boolean; todo?: PersonalTodoView; error?: string }>(
      `/api/todos/${encodeURIComponent(todoId)}/status`,
      { method: "POST", body: JSON.stringify({ status, expectedVersion }) },
    ),
  listAuditLog: (params?: {
    date?: string;
    category?: string;
    includeAll?: boolean;
    beforeSeq?: number;
    limit?: number;
    runId?: string;
    triggerId?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.date) q.set("date", params.date);
    if (params?.category) q.set("category", params.category);
    if (params?.includeAll) q.set("includeAll", "1");
    if (params?.beforeSeq !== undefined) q.set("beforeSeq", String(params.beforeSeq));
    if (params?.limit !== undefined) q.set("limit", String(params.limit));
    if (params?.runId) q.set("runId", params.runId);
    if (params?.triggerId) q.set("triggerId", params.triggerId);
    const qs = q.toString();
    return reqJson<{ ok: boolean; items: AuthorizedAuditLogItem[]; nextBeforeSeq: number | null }>(
      `/api/audit-log${qs ? `?${qs}` : ""}`,
    );
  },
  getPersona: () => reqJson<PersonaResponse>("/api/persona"),
  savePersona: (params: { contentText: string; authorizeDestination?: boolean }) =>
    reqJson<PersonaResponse & { error?: string }>("/api/persona", {
      method: "PUT",
      body: JSON.stringify(params),
    }),
  exportMemoryMarkdown: () =>
    reqJson<{ ok: boolean; markdown: string; noteCount: number; generatedAt: number }>("/api/memory/export"),
};
