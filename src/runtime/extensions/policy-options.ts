import type { Context } from "@earendil-works/chord/context";
import type { createVaultWorkspace } from "../vault-workspace.ts";
import type { DatabaseSync } from "node:sqlite";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import type { ImapEndpointConfig } from "../../capabilities/mail/imap-client.ts";
import type { WebHttpFixture } from "../../capabilities/web/http.ts";
import type { openWebSearch } from "../../capabilities/web/search.ts";
import type { HostCredentialVault, StageEgressPolicy } from "../../governance/credentials.ts";
import type { GithubWriteAllowlistEntry } from "../../governance/rules.ts";
import type { GitHubMcpBridge } from "../mcp-bridge.ts";
import type { CustomMcpRegistry } from "../custom-mcp-registry.ts";
import type { RequestAuthorityGuard } from "../pi-sdk/request-guard.ts";
import type { EmailSubmissionPayload, SmtpEndpointConfig } from "../submitter.ts";

export interface ManagedWorkspaceWriteHandler {
  (params: {
    runtimeEpoch: string;
    conversationId: string;
    toolTaskId: string;
    executionRootTaskId: string;
    principalId: string;
    scopeId: string;
    logicalKey: string;
    relPath: string;
    content: string;
    useDockerSandbox?: boolean;
    authorityStillValid: () => boolean;
  }): Promise<{
    ok: boolean;
    code: string;
    message: string;
    importId?: string;
    state?: string;
    targetRelPath?: string;
    artifactSha256?: string;
    conflictPath?: string | null;
    installCount?: number;
    executorImageId?: string | null;
    exporterImageId?: string | null;
  }>;
}

export interface AegisPolicyExtensionOptions {
  govDb: DatabaseSync;
  vault?: HostCredentialVault;
  requestGuard?: RequestAuthorityGuard;
  webSearch?: ReturnType<typeof openWebSearch>;
  customMcp?: CustomMcpRegistry;
  webFetchFixture?: WebHttpFixture;
  consoleCredentials?: ReadonlyMap<string, string>;
  getRuntimeEpoch: () => string;
  resolveScopeId: (conversationId: string) => string;
  defaultMemoryDomain?: string;
  resolveConversationAuth?: (conversationId: string) => { principalId: string; scopeId: string };
  smtpConfig: SmtpEndpointConfig;
  egressPolicy?: StageEgressPolicy;
  strictPlainTextEmail?: boolean;
  allowedEmailRecipients?: string[];
  githubWriteAllowlist?: GithubWriteAllowlistEntry[];
  resolveSkillLockKey?: (conversationId: string) => string;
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
  imapEndpoint?: () => ImapEndpointConfig | null;
  githubMcpBridge?: () => GitHubMcpBridge | null;
  githubWriteMcpBridge?: () => GitHubMcpBridge | null;
  workspaceWriteHandler?: ManagedWorkspaceWriteHandler;
  workspaceReadRoot?: string;
  workspaceReadPaths?: readonly string[];
  vaultWorkspace?: ReturnType<typeof createVaultWorkspace>;
  workspaceProtectedDataDir?: string;
  resolveWorkspaceDestination?: (conversationId: string) => {
    provider: string; modelId: string; baseUrl: string; slotName: string; outboundAuthorized: boolean;
  } | undefined;
  onWorkerToolOutput?: (conversationId: string, text: string) => void;
  codeModeEnabled?: boolean;
  runSandboxJob?: (params: {
    conversationId: string; taskId: string; callId: string; templateId: string; signal: AbortSignal;
  }) => Promise<{ state: string; reason?: string }>;
  resolveExecutionRootTaskId?: (conversationId: string, toolTaskId: string) => Promise<string> | string;
  onGovernanceMutated?: (conversationId: string, reason: string) => void;
  now?: () => number;
  approvalTtlMs?: number;
  /** Callback invoked when run_worker delegates to an isolated worker conversation/task. */
  runWorkerDelegation?: (params: {
    parentConversationId: string;
    parentTaskId: string;
    prompt: string;
    api: ToolExecutionApi;
    context: Context;
  }) => Promise<{ ok: boolean; text: string; error?: string; workerConversationId?: number }>;
  /** Test seam for E01: allows pausing/hook after proposal creation and before returning sleep park. */
  onBeforeToolAfterProposal?: (info: {
    proposalId: string;
    approvalId: string;
    signalKey: string;
    conversationId: string;
    toolTaskId: string;
    callId: string;
  }) => void | Promise<void>;
  /** Test seam for E05: invoked after claim CAS and before SMTP transport. */
  onAfterClaimBeforeTransport?: (effectId: string) => void | Promise<void>;
  /** Test seam for E08: invoked before claim CAS. */
  onBeforeClaim?: (effectId: string) => void | Promise<void>;
  /** Test seam for E10: tamper final args right before submitter verification. */
  tamperFinalPayloadForTest?: (
    effectId: string,
    payload: EmailSubmissionPayload,
  ) => { payload: EmailSubmissionPayload; target?: string } | null;
}

export type ResolveAuth = NonNullable<AegisPolicyExtensionOptions["resolveConversationAuth"]>;
