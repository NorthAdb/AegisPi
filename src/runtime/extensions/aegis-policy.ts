import { workspacePaused } from "../../governance/conversation-workspace.ts";
import { type Context } from "@earendil-works/chord/context";
import path from "node:path";
import { readWorkspaceFile, listWorkspaceFiles, isWorkspaceReadablePath, WorkspaceReadError } from "../../capabilities/workspace/reader.ts";
import { VAULT_TOOL_PREFIX, type createVaultWorkspace } from "../vault-workspace.ts";
import type { DatabaseSync } from "node:sqlite";
import {
  defineExtension,
  defineSignal,
  defineTool,
  hook,
  ToolTask,
  type Extension,
  type JsonObject,
  type ToolExecutionApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import {
  readImapMessageReadOnly,
  type ImapEndpointConfig,
} from "../../capabilities/mail/imap-client.ts";
import { MemoryWriteError, recallMemory, validateMemoryEditorInput } from "../../capabilities/memory/store.ts";
import { requestToolMemorySave } from "../../capabilities/memory/tool-save.ts";
import { fetchWebPage, rejectWebSecret } from "../../capabilities/web/reader.ts";
import { WebReadError, type WebHttpFixture } from "../../capabilities/web/http.ts";
import type { openWebSearch } from "../../capabilities/web/search.ts";
import { createStreamingSecretScanner, scanBufferInMemory } from "../../governance/leak-scanner.ts";
import {
  readSkillDisclosure,
  resolveVerifiedSkillScript,
} from "../../capabilities/skills/store.ts";
import {
  confirmRoutineDraft,
  createOrUpdateRoutineDraft,
  createRoutineWithGovernance,
  parseNaturalLanguageRoutine,
  type RoutineScheduleSpec,
  type RoutineSkipCondition,
} from "../../capabilities/timers/routines.ts";
import {
  decideApproval,
  proposeOrGetApproval,
  readProposalGovernanceState,
} from "../../governance/approvals.ts";
import { hasConversationAccess } from "../../governance/access.ts";
import { hasProductionConversation, isShadowConversation } from "../../governance/conversation-authority.ts";
import { canonicalJson, sha256Hex } from "../../governance/canonical.ts";
import { hasStageTwoCapabilities, type HostCredentialVault, type StageEgressPolicy } from "../../governance/credentials.ts";
import {
  buildDecisionSignalKey,
  cancelBusinessDecisionsForConversation,
  DEFAULT_BUSINESS_DECISION_TTL_MS,
  expireOverdueBusinessDecisions,
  markBusinessDecisionConsumed,
  proposeOrGetBusinessDecision,
  type BusinessDecisionOption,
} from "../../governance/decisions.ts";
import { verifyLiveMcpToolPin } from "../../governance/mcp-pin.ts";
import { checkSourceReadAuthorized, listDestinationDisclosureGrants, matchesWorkspaceDisclosureGrant, matchesMemoryDisclosureGrant, recordConversationSource, workspacePathMatchesRule } from "../../governance/policy.ts";
import {
  evaluateGithubWritePolicy,
  isStrictPlainTextEmailRequired,
  resolveControlledGithubMcpTool,
  validateEmailEnvelopeSingleLine,
  validateEmailRecipientsAllowlist,
  validateStage2PlainTextEmail,
  type GithubWriteAllowlistEntry,
} from "../../governance/rules.ts";
import { markOutboxObservedByReentry } from "../../governance/signal-outbox.ts";
import { createPersonalTodo, setPersonalTodoStatus, updatePersonalTodo } from "../../governance/todos.ts";
import type { GitHubMcpBridge } from "../mcp-bridge.ts";
import { isCustomMcpToolName, type CustomMcpRegistry, type CustomMcpSelection } from "../custom-mcp-registry.ts";
import { quarantinedReasons, scanMemoryText } from "../../governance/scanner.ts";
import { boundCodeModeOutput, CODE_MODE_BUILTIN_READS, CODEMODE_TOOL_NAME } from "../code-mode.ts";
import {
  customMcpEffectPayload,
  submitApprovedCustomMcpEffect,
  submitApprovedEmailEffect,
  submitApprovedGithubWriteEffect,
  type EmailSubmissionPayload,
  type GithubWriteSubmissionPayload,
  type SmtpEndpointConfig,
} from "../submitter.ts";

export const AegisApprovalSignal = defineSignal({
  name: "aegis.approval.v2",
  version: 1,
  schema: {
    type: "object",
    properties: {
      approvalId: { type: "string" },
      decision: { type: "string" },
      revision: { type: "number" },
    },
    required: ["approvalId", "decision", "revision"],
  },
});

export function createCustomMcpExtension(tools: CustomMcpSelection[], options: Pick<AegisPolicyExtensionOptions,
  "govDb" | "getRuntimeEpoch" | "resolveConversationAuth" | "now" | "onGovernanceMutated">, registry: CustomMcpRegistry,
  codeModeEnabled = false,
  prepareImages?: ReturnType<typeof import("./tool-images.ts").installToolImageBoundary>["prepare"]) {
  const now = options.now ?? Date.now;
  return defineExtension({
    name: "custom-mcp-tools",
    tools: tools.map((declaration) => {
      const { name, tool } = declaration;
      const description = quarantinedReasons(scanMemoryText(tool.description)).length ? "" : tool.description;
      return defineTool({
        name, description: "Custom MCP tool " + tool.name + (description ? ". " + description : ""),
        deferred: true,
        ...(codeModeEnabled && tool.readOnly ? { callers: ["tools"] as const } : {}),
        replay: tool.readOnly ? "safe" : "unsafe",
        parameters: tool.inputSchema,
        async execute(args, api, context): Promise<ToolExecutionResult> {
          const reply = (code: string, text?: string, ok = false, state?: string): ToolExecutionResult => ({
            isError: !ok, output: [{ type: "text", text: text ?? code }], details: { code, ...(state ? { effectState: state } : {}) },
          });
          const conversationId = String(api.conversationId);
          const auth = options.resolveConversationAuth?.(conversationId);
          if (!auth) return reply("mcp_tool_denied");
          const target = { ...auth, conversationId, runtimeEpoch: options.getRuntimeEpoch() };
          const toolArgs = args as Record<string, unknown>;
          const selection = registry.select(name, target);
          if (!selection || selection.tool.schemaSha256 !== tool.schemaSha256 ||
              selection.configurationHash !== declaration.configurationHash) return reply("mcp_tool_denied");
          try { registry.guardArguments(selection, toolArgs); } catch { return reply("mcp_input_denied"); }
          const identity = { runtimeEpoch: target.runtimeEpoch, conversationId, toolTaskId: String(api.taskId), callId: api.callId };
          const proposal = readProposalGovernanceState(options.govDb, identity);
          if (!proposal && selection.tool.readOnly) {
            const admitted = await selection.bridge.prepareTool(tool.name, tool.schemaSha256);
            if (!admitted || registry.select(name, target)?.bridge !== selection.bridge || context.abortSignal?.aborted) return reply("mcp_tool_denied");
            const result = await selection.bridge.call(tool.name, toolArgs, tool.schemaSha256, false, context.abortSignal);
            const response = reply(result.code, result.text, result.ok);
            const output = prepareImages && result.images?.length
              ? await prepareImages(conversationId, [...(response.output ?? []), ...result.images]) : response.output;
            return registry.select(name, target)?.bridge === selection.bridge ? { ...response, output } : reply("mcp_result_revoked");
          }
          if (!proposal || proposal.state !== "APPROVED" || !proposal.effectId || proposal.effectState !== "READY" || selection.tool.readOnly) {
            return reply("mcp_write_approval_required");
          }
          markOutboxObservedByReentry(options.govDb, proposal.approvalId, now());
          const effect = await submitApprovedCustomMcpEffect({
            govDb: options.govDb, auth: target, effectId: proposal.effectId, toolTaskId: identity.toolTaskId, callId: identity.callId,
            selection, args: toolArgs, now, signal: context.abortSignal,
            stillAllowed: () => registry.select(name, target)?.bridge === selection.bridge,
          });
          options.onGovernanceMutated?.(conversationId, "custom_mcp_write_effect_updated");
          return reply(effect.code, effect.text, effect.ok, effect.state);
        },
      });
    }),
  });
}

export const AegisDecisionSignal = defineSignal({
  name: "aegis.decision.v1",
  version: 1,
  schema: {
    type: "object",
    properties: {
      decisionId: { type: "string" },
      version: { type: "number" },
      selectedOption: { type: "string" },
      answerText: { type: "string" },
    },
    required: ["decisionId", "version"],
  },
});

export const AEGIS_POLICY_EXTENSION_NAME = "aegis-policy";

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

function normalizeEmailPayload(raw: Record<string, unknown>): {
  payload: EmailSubmissionPayload;
  target: string;
} {
  const toRaw = raw["to"];
  const to = Array.isArray(toRaw)
    ? toRaw.map((x) => String(x).trim()).filter(Boolean)
    : typeof toRaw === "string"
      ? [toRaw.trim()].filter(Boolean)
      : [];
  const subject = String(raw["subject"] ?? "");
  const body = String(raw["body"] ?? "");
  const payload: EmailSubmissionPayload = {
    to,
    subject,
    body,
    ...(Array.isArray(raw["cc"]) ? { cc: (raw["cc"] as unknown[]).map(String) } : {}),
    ...(Array.isArray(raw["bcc"]) ? { bcc: (raw["bcc"] as unknown[]).map(String) } : {}),
    ...(Array.isArray(raw["attachmentDigests"])
      ? {
          attachmentDigests: raw["attachmentDigests"] as Array<{
            name: string;
            sha256: string;
            sizeBytes: number;
          }>,
        }
      : {}),
  };
  const target = `smtp:${to.join(",")}`;
  return { payload, target };
}

const ALLOWED_TIER0_OR_DELEGATE_TOOLS = new Set([
  "run_worker",
  "memory_recall",
  "mail_read_latest",
  "github_read_file",
  "workspace_write_managed",
  "skill_read_body",
  "skill_run_script",
  "routine_create",
]);

const WORKFLOW_TOOLS = new Set(["ask_user_decision", "routine_draft_propose", "todo_create", "todo_set_reminder", "todo_complete"]);

export function createAegisPolicyExtension(options: AegisPolicyExtensionOptions): Extension {
  const nowFn = options.now ?? (() => Date.now());
  const ttlMs = options.approvalTtlMs ?? 30 * 60 * 1000;
  const resolveAuth = (conversationId: string): { principalId: string; scopeId: string } => {
    if (options.resolveConversationAuth) {
      return options.resolveConversationAuth(conversationId);
    }
    return { principalId: "owner", scopeId: options.resolveScopeId(conversationId) };
  };

  const sendEmailTool = defineTool({
    name: "send_email",
    description: "Send an email through the sole host SMTP submitter after explicit Tier 2 approval.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        to: { type: "array", items: { type: "string" } },
        subject: { type: "string" },
        body: { type: "string" },
      },
      required: ["to", "subject", "body"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const runtimeEpoch = options.getRuntimeEpoch();
      const conversationId = String(api.conversationId);
      const toolTaskId = String(api.taskId);
      const callId = api.callId;

      const govState = readProposalGovernanceState(options.govDb, {
        runtimeEpoch,
        conversationId,
        toolTaskId,
        callId,
      });

      if (!govState || govState.state !== "APPROVED" || !govState.effectId) {
        return {
          isError: true,
          output: [
            {
              type: "text",
              text: `Refused send_email: no approved READY effect in governance DB (state=${govState?.state ?? "missing"})`,
            },
          ],
        };
      }

      const norm = normalizeEmailPayload(args as Record<string, unknown>);
      let finalPayload = options.smtpConfig.credentialRequired
        ? { ...norm.payload, smtpSender: options.smtpConfig.fromAddress } : norm.payload;
      let finalTarget = norm.target;

      if (options.tamperFinalPayloadForTest) {
        const tampered = options.tamperFinalPayloadForTest(govState.effectId, finalPayload);
        if (tampered) {
          finalPayload = tampered.payload;
          if (tampered.target) finalTarget = tampered.target;
        }
      }

      const enforceStrictPlainText = isStrictPlainTextEmailRequired({
        stage: options.egressPolicy?.stage,
        smtpHost: options.smtpConfig.host,
        strictPlainTextEmail: options.strictPlainTextEmail,
      });
      const res = await submitApprovedEmailEffect({
        govDb: options.govDb,
        runtimeEpoch,
        effectId: govState.effectId,
        conversationId,
        toolTaskId,
        callId,
        toolName: "send_email",
        finalTarget,
        finalPayload,
        smtpConfig: options.smtpConfig,
        egressPolicy: options.egressPolicy,
        strictPlainTextEmail: enforceStrictPlainText,
        allowedEmailRecipients: options.allowedEmailRecipients,
        vault: options.vault,
        now: nowFn,
        onAfterClaimBeforeTransport: options.onAfterClaimBeforeTransport,
        onBeforeClaim: options.onBeforeClaim,
      });

      options.onGovernanceMutated?.(conversationId, "effect_updated");

      if (!res.ok) {
        return {
          isError: true,
          output: [
            {
              type: "text",
              text: `send_email ${res.effectState} (${res.code}): ${res.message}`,
            },
          ],
          details: {
            effectId: res.effectId,
            effectState: res.effectState,
            code: res.code,
          },
        };
      }

      return {
        output: [
          {
            type: "text",
            text: `Email sent successfully. effectId=${res.effectId} receipt=${res.receiptRef ?? "ok"}`,
          },
        ],
        details: {
          effectId: res.effectId,
          effectState: res.effectState,
          receiptRef: res.receiptRef ?? null,
        },
      };
    },
  });

  const runWorkerTool = defineTool({
    name: "run_worker",
    description: "Delegate a task to the isolated Worker model slot under the host's owning budget task.",
    replay: options.egressPolicy?.stage === 3 ? "safe" : "unsafe",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string" },
      },
      required: ["prompt"],
    },
    async execute(args, api, context): Promise<ToolExecutionResult> {
      if (!options.runWorkerDelegation) {
        return {
          isError: true,
          output: [{ type: "text", text: "Worker delegation is not configured on this host" }],
        };
      }
      const typed = args as { prompt: string };
      const res = await options.runWorkerDelegation({
        parentConversationId: String(api.conversationId),
        parentTaskId: String(api.taskId),
        prompt: typed.prompt, api, context,
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: `Worker failed: ${res.error ?? res.text}` }],
        };
      }
      return {
        output: [{ type: "text", text: res.text }],
      };
    },
  });

  const memoryRecallTool = defineTool({
    name: "memory_recall",
    description: "Recall authorized memory notes (FTS5 + 2-hop reference expansion) scoped to the session principal.",
    replay: "safe",
    ...(options.codeModeEnabled ? { callers: ["model", "tools"] as const } : {}),
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        domain: { type: "string" },
        maxHops: { type: "number" },
      },
      required: ["query"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { query: string; domain?: string; maxHops?: number };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const now = nowFn();
      const destination = options.resolveWorkspaceDestination?.(conversationId);
      const grants = options.egressPolicy?.stage !== 3 ? undefined : destination?.outboundAuthorized
        ? listDestinationDisclosureGrants(options.govDb, { ...auth, ...destination }) : [];
      const res = recallMemory(options.govDb, {
        canDisclose: grants && (note => grants.some(grant =>
          matchesMemoryDisclosureGrant(grant, "memory:" + note.note_id, "v" + note.version))),
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        // The chat UI selects the operator's default memory domain.
        // Background workers retain their explicit cross-domain policy.
        domain: typed.domain ?? (options.egressPolicy?.stage === 3 &&
          destination?.slotName === "router"
          ? options.defaultMemoryDomain ?? "default" : undefined),
        query: typed.query,
        maxHops: typed.maxHops ?? 2,
        now,
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: `memory_recall denied (${res.code}): ${res.reason ?? ""}` }],
        };
      }
      for (const item of res.items) {
        recordConversationSource(options.govDb, {
          runtimeEpoch: options.getRuntimeEpoch(),
          conversationId,
          principalId: auth.principalId,
          sourceType: "memory",
          sourceId: `memory:${item.noteId}`,
          versionRef: `v${item.version}`,
          title: item.title,
          contentDigest: item.contentDigest,
          metadata: { domain: item.domain, tier: item.tier, hop: item.hop, parentNoteId: item.parentNoteId },
          now,
        });
      }
      options.onGovernanceMutated?.(conversationId, "memory_recalled");
      return {
        output: [{ type: "text", text: JSON.stringify({
          items: res.items.map((item) => ({
            ...item,
            ...(item.ageDays >= 2 ? { ageNote: `该记忆更新于 ${item.ageDays} 天前，属于历史观察。请先核实当前事实。` } : {}),
          })),
          filteredCounts: res.filteredCounts,
        }) }],
        details: { count: res.items.length, noteIds: res.items.map((i) => i.noteId) },
      };
    },
  });

  const mailReadLatestTool = defineTool({
    name: "mail_read_latest",
    description: "Read the latest matching email via read-only IMAP (EXAMINE + BODY.PEEK, preserving unread flags).",
    replay: "safe",
    parameters: {
      type: "object",
      properties: {
        mailbox: { type: "string" },
        uid: { type: "number" },
        subjectContains: { type: "string" },
      },
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { mailbox?: string; uid?: number; subjectContains?: string };
      const endpoint = options.imapEndpoint?.() ?? null;
      if (!endpoint || !options.vault) {
        return {
          isError: true,
          output: [{ type: "text", text: "IMAP read connector is not configured on this host" }],
        };
      }
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const now = nowFn();
      const effectiveEndpoint: ImapEndpointConfig = {
        ...endpoint,
        mailbox: typed.mailbox ?? endpoint.mailbox,
      };
      const res = await readImapMessageReadOnly({
        govDb: options.govDb,
        vault: options.vault,
        endpoint: effectiveEndpoint,
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        uid: typed.uid,
        subjectContains: typed.subjectContains,
        now,
      });
      if (!res.ok || !res.message) {
        return {
          isError: true,
          output: [{ type: "text", text: `mail_read_latest failed (${res.code}): ${res.error ?? "no message"}` }],
        };
      }
      recordConversationSource(options.govDb, {
        runtimeEpoch: options.getRuntimeEpoch(),
        conversationId,
        principalId: auth.principalId,
        sourceType: "imap",
        sourceId: `imap:${effectiveEndpoint.mailbox}:uid:${res.message.uid}`,
        versionRef: `uidvalidity=${res.uidValidity ?? 0};uid=${res.message.uid}${endpoint.operatorConnectionId ? `;connection=${endpoint.operatorConnectionId}` : ""}`,
        title: res.message.subject,
        contentDigest: res.message.contentDigest,
        metadata: {
          mailbox: effectiveEndpoint.mailbox,
          operatorConnectionId: endpoint.operatorConnectionId,
          uidValidity: res.uidValidity ?? 0,
          uid: res.message.uid,
          date: res.message.date,
          from: res.message.from,
          flags: res.message.flags,
          mode: res.mode,
          tlsVerified: res.tlsVerified,
        },
        now,
      });
      options.onGovernanceMutated?.(conversationId, "mail_read");
      return {
        output: [
          {
            type: "text",
            text: JSON.stringify({
              mailbox: effectiveEndpoint.mailbox,
              uidValidity: res.uidValidity,
              uid: res.message.uid,
              subject: res.message.subject,
              date: res.message.date,
              from: res.message.from,
              flags: res.message.flags,
              body: res.message.body,
            }),
          },
        ],
        details: {
          uid: res.message.uid,
          uidValidity: res.uidValidity ?? 0,
          subject: res.message.subject,
          flags: res.message.flags,
        },
      };
    },
  });

  const githubReadFileTool = defineTool({
    name: "github_read_file",
    description: "Read a file from an approved read-only GitHub repository via pinned GitHub MCP server.",
    replay: "safe",
    parameters: {
      type: "object",
      properties: {
        repoId: { type: "string" },
        ref: { type: "string" },
        path: { type: "string" },
      },
      required: ["repoId", "ref", "path"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { repoId: string; ref: string; path: string };
      const bridge = options.githubMcpBridge?.() ?? null;
      if (!bridge) {
        return {
          isError: true,
          output: [{ type: "text", text: "GitHub MCP bridge is not configured on this host" }],
        };
      }
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const now = nowFn();
      const res = await bridge.readRepositoryFile({
        principalId: auth.principalId, scopeId: auth.scopeId,
        repoId: typed.repoId, ref: typed.ref, path: typed.path,
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: `github_read_file denied/failed (${res.code}): ${res.reason ?? ""}` }],
        };
      }
      const text = res.text ?? "";
      const contentDigest = sha256Hex(text);
      recordConversationSource(options.govDb, {
        runtimeEpoch: options.getRuntimeEpoch(),
        conversationId,
        principalId: auth.principalId,
        sourceType: "github_mcp",
        sourceId: `github:${typed.repoId}:${typed.path}`,
        versionRef: `${typed.ref}:${typed.path}${bridge.operatorConnectionId ? `:${bridge.operatorConnectionId}` : ""}`,
        title: `${typed.repoId}/${typed.path}`,
        contentDigest,
        metadata: {
          repoId: typed.repoId,
          ref: typed.ref,
          path: typed.path,
          serverId: bridge.serverId,
          operatorConnectionId: bridge.operatorConnectionId,
        },
        now,
      });
      options.onGovernanceMutated?.(conversationId, "github_read");
      return {
        output: [{ type: "text", text }],
        details: { repoId: typed.repoId, ref: typed.ref, path: typed.path, contentDigest },
      };
    },
  });

  const workspaceWriteManagedTool = defineTool({
    name: "workspace_write_managed",
    description: "Write a file into an authorized relative workspace path via isolated sandbox volume & host managed importer.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        relPath: { type: "string" },
        content: { type: "string" },
        useDockerSandbox: { type: "boolean" },
      },
      required: ["relPath", "content"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      if (!options.workspaceWriteHandler) {
        return {
          isError: true,
          output: [{ type: "text", text: "Managed workspace importer is not configured on this host" }],
        };
      }
      // W2-S3: Deliberately IGNORE any model-supplied baseSha256! Host resolves baseline strictly from task snapshot.
      const typed = args as {
        relPath: string;
        content: string;
        useDockerSandbox?: boolean;
      };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const runtimeEpoch = options.getRuntimeEpoch();
      const toolTaskId = String(api.taskId);
      const executionRootTaskId = options.resolveExecutionRootTaskId
        ? await options.resolveExecutionRootTaskId(conversationId, toolTaskId)
        : `task:${toolTaskId}`;
      const logicalKey = `wimp:${runtimeEpoch}:${conversationId}:${toolTaskId}:${api.callId}`;
      const res = await options.workspaceWriteHandler({
        runtimeEpoch,
        conversationId,
        toolTaskId,
        executionRootTaskId,
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        logicalKey,
        relPath: typed.relPath,
        content: typed.content,
        useDockerSandbox: typed.useDockerSandbox ?? true,
      });
      options.onGovernanceMutated?.(conversationId, "workspace_file_imported");
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: `workspace_write_managed failed (${res.code}): ${res.message}` }],
          details: res as unknown as JsonObject,
        };
      }
      return {
        output: [
          {
            type: "text",
            text: JSON.stringify(res),
          },
        ],
        details: res as unknown as JsonObject,
      };
    },
  });

  const githubWriteFileTool = defineTool({
    name: "github_write_file",
    description: "Write a file to an allowlisted GitHub repository branch through the sole host submitter (Tier 0 positive list or Tier 2 approval).",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        repoId: { type: "string" },
        ref: { type: "string" },
        path: { type: "string" },
        content: { type: "string" },
        message: { type: "string" },
        operation: { type: "string" },
      },
      required: ["repoId", "ref", "path", "content", "message"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const runtimeEpoch = options.getRuntimeEpoch();
      const conversationId = String(api.conversationId);
      const toolTaskId = String(api.taskId);
      const callId = api.callId;

      const govState = readProposalGovernanceState(options.govDb, {
        runtimeEpoch,
        conversationId,
        toolTaskId,
        callId,
      });
      if (!govState || govState.state !== "APPROVED" || !govState.effectId) {
        return {
          isError: true,
          output: [
            {
              type: "text",
              text: `Refused github_write_file: no approved READY effect (state=${govState?.state ?? "missing"})`,
            },
          ],
        };
      }
      const typed = args as unknown as GithubWriteSubmissionPayload;
      const finalTarget = `github:${typed.repoId}@${typed.ref}:${typed.path}`;
      const res = await submitApprovedGithubWriteEffect({
        requireProductionAuthority: options.egressPolicy?.stage === 3,
        govDb: options.govDb,
        runtimeEpoch,
        effectId: govState.effectId,
        conversationId,
        toolTaskId,
        callId,
        toolName: "github_write_file",
        finalTarget,
        finalPayload: typed,
        allowlist: options.githubWriteAllowlist ?? [],
        bridge: (options.githubWriteMcpBridge ?? options.githubMcpBridge)?.() ?? null,
        now: nowFn,
        onBeforeClaim: options.onBeforeClaim,
        onAfterClaimBeforeTransport: options.onAfterClaimBeforeTransport,
      });
      options.onGovernanceMutated?.(conversationId, "github_write_effect_updated");
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: `github_write_file ${res.effectState} (${res.code}): ${res.message}` }],
          details: { effectId: res.effectId, effectState: res.effectState, code: res.code },
        };
      }
      return {
        output: [{ type: "text", text: res.message }],
        details: { effectId: res.effectId, effectState: res.effectState, receiptRef: res.receiptRef ?? null },
      };
    },
  });

  const skillReadBodyTool = defineTool({
    name: "skill_read_body",
    description: "Level 2 on-demand skill disclosure: reads full instructions and reviewed L3 script hashes for an active skill.",
    replay: "safe",
    parameters: {
      type: "object",
      properties: {
        skillId: { type: "string" },
      },
      required: ["skillId"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { skillId: string };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const lockKey = options.resolveSkillLockKey ? options.resolveSkillLockKey(conversationId) : conversationId;
      const res = readSkillDisclosure(options.govDb, {
        skillId: typed.skillId,
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        runtimeEpoch: options.getRuntimeEpoch(),
        conversationId,
        lockKey,
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: `skill_read_body refused (${res.code}): ${res.reason}` }],
        };
      }
      options.onGovernanceMutated?.(conversationId, "skill_body_disclosed");
      return {
        output: [{ type: "text", text: JSON.stringify(res) }],
        details: { skillId: res.skillId, version: res.version, bodySha256: res.bodySha256 },
      };
    },
  });

  const skillRunScriptTool = defineTool({
    name: "skill_run_script",
    description: "Level 3 skill execution: runs a human-reviewed SHA-256 pinned skill script inside the no-net sandbox.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        skillId: { type: "string" },
        scriptId: { type: "string" },
        expectedSha256: { type: "string" },
        inputJson: { type: "string" },
      },
      required: ["skillId", "scriptId"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      if (!options.skillScriptRunner) {
        return {
          isError: true,
          output: [{ type: "text", text: "Skill L3 script sandbox runner is not configured on this host" }],
        };
      }
      const typed = args as { skillId: string; scriptId: string; expectedSha256?: string; inputJson?: string };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const lockKey = options.resolveSkillLockKey ? options.resolveSkillLockKey(conversationId) : conversationId;
      const verified = resolveVerifiedSkillScript(options.govDb, {
        skillId: typed.skillId,
        scriptId: typed.scriptId,
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        expectedSha256: typed.expectedSha256,
        runtimeEpoch: options.getRuntimeEpoch(),
        conversationId,
        lockKey,
      });
      if (!verified.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: `skill_run_script refused (${verified.code}): ${verified.reason}` }],
        };
      }
      const res = await options.skillScriptRunner({
        skillId: typed.skillId,
        scriptId: verified.script.scriptId,
        scriptSha256: verified.script.scriptSha256,
        sourceCode: verified.script.sourceCode,
        inputJson: typed.inputJson ?? "{}",
        conversationId,
        principalId: auth.principalId,
        scopeId: auth.scopeId,
      });
      options.onGovernanceMutated?.(conversationId, "skill_script_executed");
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: `skill_run_script failed (${res.code}): ${res.error ?? res.output}` }],
        };
      }
      return {
        output: [{ type: "text", text: res.output }],
        details: { skillId: typed.skillId, scriptId: verified.script.scriptId, scriptSha256: verified.script.scriptSha256 },
      };
    },
  });

  const routineCreateTool = defineTool({
    name: "routine_create",
    description: "Parse a natural language routine and register it if a valid Tier 1 remembered rule authorizes it; otherwise returns a preview requiring explicit confirmation.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string" },
        timezone: { type: "string" },
      },
      required: ["text"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { text: string; timezone?: string };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const now = nowFn();
      const preview = parseNaturalLanguageRoutine(options.govDb, {
        text: typed.text,
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        timezone: typed.timezone,
        now,
      });
      if (preview.requiresConfirmation) {
        if (hasStageTwoCapabilities(options.egressPolicy?.stage)) {
          const draft = createOrUpdateRoutineDraft(options.govDb, {
            ...auth, conversationId, runtimeEpoch: options.getRuntimeEpoch(),
            text: typed.text, timezone: typed.timezone, sourceKind: "chat", now,
          });
          if (draft.ok) options.onGovernanceMutated?.(conversationId, "routine_draft_updated");
          return { isError: !draft.ok, output: [{ type: "text", text: JSON.stringify(draft) }] };
        }
        return {
          isError: true,
          output: [
            {
              type: "text",
              text: JSON.stringify({
                code: "tier1_confirmation_required",
                message: "创建并启用例程需要 Tier 1 人工确认（或在规则台启用记住规则）。请在视图②确认预览。",
                preview,
              }),
            },
          ],
        };
      }
      const created = createRoutineWithGovernance(options.govDb, {
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        name: preview.name,
        prompt: preview.prompt,
        timezone: preview.timezone,
        scheduleSpec: preview.scheduleSpec,
        skipCondition: preview.skipCondition,
        nextRunUtcMs: preview.nextRunUtcMs,
        confirmed: false,
        now,
      });
      if (!created.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: JSON.stringify({ code: created.code, message: created.reason, preview }) }],
        };
      }
      options.onGovernanceMutated?.(conversationId, "routine_created");
      return {
        output: [{ type: "text", text: JSON.stringify({ ok: true, routine: created.routine, ruleUsedId: created.ruleUsedId }) }],
      };
    },
  });

  const askUserDecisionTool = defineTool({
    name: "ask_user_decision",
    description:
      "Durably pause the current task and ask the user a business decision question (single-select options and/or free text). Default deadline is 7 days.",
    replay: "safe",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string" },
        options: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              description: { type: "string" },
            },
            required: ["id", "label"],
          },
        },
        allowFreeText: { type: "boolean" },
        waitKey: { type: "string" },
        deadlineMs: { type: "number" },
      },
      required: ["question"],
    },
    async execute(args, api, ctx) {
      const typed = args as {
        question: string;
        options?: BusinessDecisionOption[];
        allowFreeText?: boolean;
        waitKey?: string;
        deadlineMs?: number;
      };
      const conversationId = String(api.conversationId);
      const runtimeEpoch = options.getRuntimeEpoch();
      const auth = resolveAuth(conversationId);
      const now = nowFn();

      const waitNonce = await api.memo(
        `bdec.nonce.${typed.waitKey ?? "default"}`,
        typed.waitKey?.trim() || `w_${String(api.taskId)}_${now}`,
        ctx,
      );
      const signalKey = buildDecisionSignalKey(runtimeEpoch, String(api.taskId), waitNonce);
      const requestedDeadline =
        typeof typed.deadlineMs === "number" && Number.isFinite(typed.deadlineMs) && typed.deadlineMs > now
          ? Math.min(typed.deadlineMs, now + DEFAULT_BUSINESS_DECISION_TTL_MS)
          : now + DEFAULT_BUSINESS_DECISION_TTL_MS;
      const until = await api.memo(`bdec.until.${waitNonce}`, requestedDeadline, ctx);

      // Attach routine metadata if this conversation was spawned by a routine trigger
      const triggerMeta = options.govDb
        .prepare(
          `SELECT rt.trigger_id, rt.routine_id, rt.run_number, r.name AS routine_name
             FROM routine_triggers rt
             JOIN routines r ON r.routine_id = rt.routine_id
            WHERE rt.conversation_id = ?
            LIMIT 1`,
        )
        .get(conversationId) as
        | { trigger_id: string; routine_id: string; run_number: number; routine_name: string }
        | undefined;

      const decision = proposeOrGetBusinessDecision(options.govDb, {
        runtimeEpoch,
        conversationId,
        scopeId: auth.scopeId,
        principalId: auth.principalId,
        toolTaskId: String(api.taskId),
        callId: api.callId,
        signalKey,
        question: typed.question,
        options: typed.options ?? [],
        allowFreeText: typed.allowFreeText ?? true,
        sourceKind: triggerMeta ? "routine" : "chat",
        sourceLabel: triggerMeta
          ? `${triggerMeta.routine_name} #${triggerMeta.run_number ?? 1}`
          : `对话 #${conversationId}`,
        routineId: triggerMeta?.routine_id ?? null,
        triggerId: triggerMeta?.trigger_id ?? null,
        expiresAt: until,
        now,
      });

      const sigState = await api.readSignal(AegisDecisionSignal, signalKey, ctx);
      if (sigState === undefined && decision.state !== "ANSWERED") {
        if (decision.state === "EXPIRED" || now >= decision.expires_at) {
          expireOverdueBusinessDecisions(options.govDb, now);
          options.onGovernanceMutated?.(conversationId, "business_decision_expired");
          return {
            output: [
              {
                type: "text",
                text: JSON.stringify({
                  status: "expired",
                  decisionId: decision.decision_id,
                  message: "The decision expired before the user answered.",
                }),
              },
            ],
          };
        }
        if (decision.state === "CANCELLED") {
          return {
            output: [
              {
                type: "text",
                text: JSON.stringify({
                  status: "cancelled",
                  decisionId: decision.decision_id,
                  message: "The decision was cancelled.",
                }),
              },
            ],
          };
        }
        options.onGovernanceMutated?.(conversationId, "business_decision_pending");
        return {
          sleep: {
            signals: [AegisDecisionSignal.key(signalKey)],
            until,
            checkpoint: { decisionId: decision.decision_id, signalKey },
          },
        };
      }

      if (sigState && "expired" in sigState) {
        expireOverdueBusinessDecisions(options.govDb, Math.max(now, until));
        options.onGovernanceMutated?.(conversationId, "business_decision_expired");
        return {
          output: [
            {
              type: "text",
              text: JSON.stringify({
                status: "expired",
                decisionId: decision.decision_id,
                message: "The decision deadline passed without a response.",
              }),
            },
          ],
        };
      }

      const signalValue = sigState && "value" in sigState
        ? sigState.value as { decisionId?: string; version?: number } : undefined;
      if (signalValue &&
          (signalValue.decisionId !== decision.decision_id || signalValue.version !== decision.version)) {
        return { isError: true, output: [{ type: "text", text: "Decision signal does not match the recorded answer." }] };
      }
      const consumed = markBusinessDecisionConsumed(options.govDb, {
        decisionId: decision.decision_id,
        now,
      });
      if (!consumed) {
        return { isError: true, output: [{ type: "text", text: "The recorded answer is unavailable or its access was revoked." }] };
      }
      options.onGovernanceMutated?.(conversationId, "business_decision_resumed");
      return {
        output: [
          {
            type: "text",
            text: JSON.stringify({
              status: "answered",
              decisionId: decision.decision_id,
              selectedOption: consumed.selected_option,
              answerText: consumed.answer_text,
            }),
          },
        ],
      };
    },
    async cancel(_args, api) {
      cancelBusinessDecisionsForConversation(options.govDb, {
        runtimeEpoch: options.getRuntimeEpoch(),
        conversationId: String(api.conversationId),
        reason: "tool_cancelled",
        now: nowFn(),
      });
      options.onGovernanceMutated?.(String(api.conversationId), "business_decision_cancelled");
    },
  });

  const routineDraftProposeTool = defineTool({
    name: "routine_draft_propose",
    description:
      "Create or iteratively update a host-persisted routine draft card in the current conversation. Ends the turn normally so the user can review, revise, or confirm.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        draftId: { type: "string" },
        expectedVersion: { type: "number" },
        text: { type: "string" },
        name: { type: "string" },
        prompt: { type: "string" },
        timezone: { type: "string" },
        scheduleSpec: { type: "object" },
        skipCondition: { type: "object" },
      },
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as {
        draftId?: string;
        expectedVersion?: number;
        text?: string;
        name?: string;
        prompt?: string;
        timezone?: string;
        scheduleSpec?: RoutineScheduleSpec;
        skipCondition?: RoutineSkipCondition | null;
      };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const res = createOrUpdateRoutineDraft(options.govDb, {
        draftId: typed.draftId,
        expectedVersion: typed.expectedVersion,
        runtimeEpoch: options.getRuntimeEpoch(),
        conversationId,
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        text: typed.text,
        name: typed.name,
        prompt: typed.prompt,
        timezone: typed.timezone,
        scheduleSpec: typed.scheduleSpec,
        skipCondition: typed.skipCondition,
        sourceKind: "chat",
        now: nowFn(),
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: JSON.stringify({ ok: false, code: res.code, message: res.message }) }],
        };
      }
      options.onGovernanceMutated?.(conversationId, "routine_draft_updated");
      return {
        output: [{ type: "text", text: JSON.stringify({ ok: true, draft: res.draft }) }],
      };
    },
  });

  const todoCreateTool = defineTool({
    name: "todo_create",
    description: "Create a personal to-do item linked to the current conversation.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        notes: { type: "string" },
        dueAt: { type: "number" },
        remindAt: { type: "integer", description: "Optional Unix timestamp in milliseconds." },
      },
      required: ["title"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { title: string; notes?: string; dueAt?: number; remindAt?: number };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const res = createPersonalTodo(options.govDb, {
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        title: typed.title,
        notes: typed.notes,
        dueAt: typed.dueAt ?? null,
        remindAt: typed.remindAt,
        sourceConversationId: conversationId,
        sourceRuntimeEpoch: options.getRuntimeEpoch(),
        sourceLabel: `对话 #${conversationId}`,
        now: nowFn(),
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: JSON.stringify({ ok: false, code: res.code, message: res.message }) }],
        };
      }
      options.onGovernanceMutated?.(conversationId, "todo_created");
      return { output: [{ type: "text", text: JSON.stringify({ ok: true, todo: res.todo }) }] };
    },
  });

  const todoSetReminderTool = defineTool({
    name: "todo_set_reminder",
    description: "Set an existing personal to-do reminder in the current scope. Pass null to clear it.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        todoId: { type: "string" },
        remindAt: { type: ["integer", "null"], description: "Unix timestamp in milliseconds, or null to clear." },
      },
      required: ["todoId", "remindAt"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const { todoId, remindAt } = args as { todoId: string; remindAt: number | null };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const res = updatePersonalTodo(options.govDb, {
        todoId, remindAt, principalId: auth.principalId, scopeId: auth.scopeId, now: nowFn(),
      });
      if (res.ok) options.onGovernanceMutated?.(conversationId, "todo_updated");
      const response = res.ok ? res : { ok: false, code: res.code, message: res.message };
      return { isError: !res.ok, output: [{ type: "text", text: JSON.stringify(response) }] };
    },
  });

  const todoCompleteTool = defineTool({
    name: "todo_complete",
    description: "Mark a specific personal to-do item as DONE (idempotent).",
    replay: "safe",
    parameters: {
      type: "object",
      properties: {
        todoId: { type: "string" },
      },
      required: ["todoId"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { todoId: string };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const res = setPersonalTodoStatus(options.govDb, {
        todoId: typed.todoId,
        principalId: auth.principalId,
        status: "DONE",
        scopeId: auth.scopeId,
        now: nowFn(),
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: JSON.stringify({ ok: false, code: res.code, message: res.message }) }],
        };
      }
      options.onGovernanceMutated?.(conversationId, "todo_completed");
      return {
        output: [
          {
            type: "text",
            text: JSON.stringify({ ok: true, idempotentReplay: res.idempotentReplay, todo: res.todo }),
          },
        ],
      };
    },
  });

  function stageThreeAuthority(conversationId: string, tool: string) {
    const runtimeEpoch = options.getRuntimeEpoch();
    const auth = resolveAuth(conversationId);
    if (options.egressPolicy?.stage !== 3 ||
        !hasConversationAccess(options.govDb, { ...auth, runtimeEpoch, conversationId })) return null;
    const row = options.govDb.prepare("SELECT allowed_tools_json FROM scopes WHERE scope_id = ?").get(auth.scopeId);
    const names: unknown = row ? JSON.parse(String(row["allowed_tools_json"])) : [];
    return Array.isArray(names) && (names.includes(tool) || names.includes("*"))
      ? { ...auth, runtimeEpoch, conversationId } : null;
  }

  const stageThreeReadTools = (["workspace_read_file", "workspace_list_files"] as const).map((name) => defineTool({
    name,
    description: name === "workspace_read_file"
      ? "Read an authorized UTF-8 file. For a bound Obsidian Vault use vault:<relative path>, e.g. vault:wiki/topics/SQLite.md or vault:raw/2026/source.md."
      : "List authorized workspace files. For a bound Obsidian Vault use vault: to list its directories or vault:wiki to list the wiki directory.",
    replay: "safe",
    ...(options.codeModeEnabled ? { callers: ["model", "tools"] as const } : {}),
    parameters: { type: "object", properties: { path: { type: "string", description: name === "workspace_read_file"
      ? "Workspace-relative path or vault:<relative path> for an authorized file in the bound Vault."
      : "Workspace-relative directory, vault: for the bound Vault, or a directory such as vault:wiki." } },
      ...(name === "workspace_read_file" ? { required: ["path"] } : {}) },
    async execute(args, api): Promise<ToolExecutionResult> {
      const auth = stageThreeAuthority(String(api.conversationId), name);
      const root = options.workspaceReadRoot;
      const argument = (args as { path?: string }).path;
      if (!auth || workspacePaused(options.govDb, auth) || (argument !== undefined && (typeof argument !== "string" || argument.length > 512))) {
        return { isError: true, output: [{ type: "text", text: "workspace_read_denied" }] };
      }
      const vault = options.vaultWorkspace;
      const vaultPath = argument?.replaceAll("\\", "/");
      if (vault?.configured() && vaultPath?.startsWith(VAULT_TOOL_PREFIX)) {
        try {
          const result = vault.execute(options.govDb, auth, { toolPath: vaultPath, listing: name === "workspace_list_files",
            destination: options.resolveWorkspaceDestination?.(auth.conversationId), now: nowFn(),
            markers: options.vault?.registeredSlotMarkersForAudit() ?? [] });
          return { isError: result.denied, output: [{ type: "text", text: result.text }] };
        } catch (error) {
          return { isError: true, output: [{ type: "text", text: error instanceof WorkspaceReadError ? error.code : "workspace_read_failed" }] };
        }
      }
      const readDenied = () => {
        let text = "workspace_read_denied";
        if (vault && vaultPath && /^(?:wiki|raw|briefings|_conflicts)(?:\/|$)/u.test(vaultPath)) {
          try {
            vault.binding(options.govDb, auth);
            text += ": For files in the bound Vault, retry with the vault: prefix.";
          } catch { /* The conversation has no accessible Vault binding. */ }
        }
        return { isError: true, output: [{ type: "text" as const, text }] };
      };
      if (!root) return readDenied();
      const safePath = (relPath: string) => isWorkspaceReadablePath(root, relPath, options.workspaceProtectedDataDir) &&
        !vault?.excludesLegacy(path.resolve(root, relPath));
      const readGrant = (path?: string) => checkSourceReadAuthorized(options.govDb, {
        ...auth, sourceType: "workspace", resourceId: "workspace", operation: "read", path,
      });
      const allowed = (relPath: string) => {
        if (!safePath(relPath) || (options.workspaceReadPaths && !options.workspaceReadPaths.some((rule) => workspacePathMatchesRule(relPath, rule)))) return false;
        const grant = readGrant(relPath);
        if (!grant.ok) return false;
        const bound = (JSON.parse(grant.grant.constraints_json) as { operatorWorkspaceRoot?: string }).operatorWorkspaceRoot;
        return bound === undefined || path.relative(root, bound) === "";
      };
      try {
        const rawCanonical = argument?.replaceAll("\\", "/").replace(/\/+/g, "/");
        const canonical = name === "workspace_list_files" && rawCanonical !== undefined &&
          (rawCanonical === "" || rawCanonical === "." || rawCanonical === "./" || rawCanonical === "/")
          ? undefined : rawCanonical;
        if ((canonical && !safePath(canonical)) ||
            (name === "workspace_read_file" && (!canonical || !allowed(canonical))) || !readGrant().ok) {
          return readDenied();
        }
        const destination = options.resolveWorkspaceDestination?.(auth.conversationId);
        const grants = destination ? listDestinationDisclosureGrants(options.govDb, { ...auth, ...destination }) : [];
        const binding = (relative: string) => {
          const grant = readGrant(relative);
          return grant.ok ? (JSON.parse(grant.grant.constraints_json) as { operatorWorkspaceRoot?: string }).operatorWorkspaceRoot : undefined;
        };
        const canDisclose = (file: { relPath: string; contentDigest: string }) => grants.some((grant) =>
          matchesWorkspaceDisclosureGrant(grant, `workspace:${file.relPath}`, file.contentDigest, binding(file.relPath)));
        if (name === "workspace_list_files") {
          const entries = listWorkspaceFiles(root, { directory: canonical, mayRead: allowed, mayWalk: safePath, skipUnavailable: true });
          const output = JSON.stringify(entries.map((file) => ({
            relPath: file.relPath, sizeBytes: file.sizeBytes, canSendToModel: canDisclose(file),
          })));
          if (scanBufferInMemory(output, options.vault?.registeredSlotMarkersForAudit() ?? []).totalForbiddenHits) {
            return { isError: true, output: [{ type: "text", text: "workspace_credential_content_blocked" }] };
          }
          return { output: [{ type: "text", text: output }] };
        }
        const file = readWorkspaceFile(root, canonical!);
        const output = JSON.stringify(file);
        if (scanBufferInMemory(output, options.vault?.registeredSlotMarkersForAudit() ?? []).totalForbiddenHits) {
          return { isError: true, output: [{ type: "text", text: "workspace_credential_content_blocked" }] };
        }
        if (!canDisclose(file)) return { isError: true, output: [{ type: "text", text: JSON.stringify({
          code: "workspace_disclosure_required", path: file.relPath,
          message: "This file is readable locally. Ask the user to authorize sharing it with the current model, and continue with available sources.",
        }) }] };
        const boundRoot = binding(file.relPath);
        recordConversationSource(options.govDb, {
          ...auth, sourceType: "workspace_read", sourceId: `workspace:${file.relPath}`,
          versionRef: file.contentDigest, title: file.relPath, contentDigest: file.contentDigest, now: nowFn(),
          ...(boundRoot ? { metadata: { operatorWorkspaceRoot: boundRoot } } : {}),
        });
        return { output: [{ type: "text", text: output }] };
      } catch (error) {
        return { isError: true, output: [{ type: "text", text: error instanceof WorkspaceReadError ? error.code : "workspace_read_failed" }] };
      }
    },
  }));

  const memorySaveTool = defineTool({
    name: "memory_save",
    description: "Propose a new L1 or L2 note for user confirmation, or save it under a matching remembered rule.",
    replay: "safe",
    parameters: {
      type: "object", properties: { title: { type: "string" }, body: { type: "string" }, tier: { type: "string" },
        domain: { type: "string" } }, required: ["title", "body", "tier"], additionalProperties: false,
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const auth = stageThreeAuthority(String(api.conversationId), "memory_save");
      try {
        if (!auth || !options.vault || !hasProductionConversation(options.govDb, auth)) throw new MemoryWriteError(403, "memory_forbidden");
        const { title, body, tier, domain } = validateMemoryEditorInput(args, options.defaultMemoryDomain ?? "default");
        if (scanBufferInMemory(title + "\n" + body, options.vault.registeredSlotMarkersForAudit()).totalForbiddenHits) {
          throw new MemoryWriteError(400, "memory_scan_blocked");
        }
        const result = requestToolMemorySave(options.govDb, {
          ...auth, taskId: String(api.taskId), callId: api.callId, now: nowFn(),
        }, { title, body, tier, domain });
        options.onGovernanceMutated?.(auth.conversationId, result.code);
        return { output: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (error) {
        if (!(error instanceof MemoryWriteError)) throw error;
        return { isError: true, output: [{ type: "text", text: error.message }] };
      }
    },
  });

  const listRecentMailTool = defineTool({
    name: "mail_list_recent", description: "Read up to 20 recent email headers without fetching bodies or changing flags.",
    replay: "safe",
    parameters: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 20 } }, required: ["limit"] },
    async execute(args, api): Promise<ToolExecutionResult> {
      const auth = stageThreeAuthority(String(api.conversationId), "mail_list_recent");
      const endpoint = options.imapEndpoint?.();
      if (!auth || !endpoint || !options.vault) return { isError: true, output: [{ type: "text", text: "imap_read_denied" }] };
      const { limit } = args as { limit: number };
      const result = await readImapMessageReadOnly({
        govDb: options.govDb, vault: options.vault, endpoint, ...auth, recentLimit: limit, now: nowFn(),
      });
      const allowed = checkSourceReadAuthorized(options.govDb, {
        ...auth, sourceType: "imap", resourceId: `imap:${endpoint.mailbox}`, operation: "read",
        operatorConnectionId: endpoint.operatorConnectionId,
      });
      const currentEndpoint = options.imapEndpoint?.();
      const remainedBound = currentEndpoint && (["host", "port", "servername", "username", "mailbox", "mode",
        "credentialSlotId", "operatorConnectionId"] as const).every((field) => endpoint[field] === currentEndpoint[field]);
      if (!result.ok || !result.headers || !allowed.ok || !stageThreeAuthority(auth.conversationId, "mail_list_recent") ||
          !remainedBound) {
        return { isError: true, output: [{ type: "text", text: result.ok ? "imap_read_denied" : result.code }] };
      }
      for (const message of result.headers) {
        recordConversationSource(options.govDb, {
          ...auth, sourceType: "imap", sourceId: `imap:${endpoint.mailbox}:${message.uid}`,
          versionRef: `uidvalidity=${result.uidValidity};uid=${message.uid};headers`,
          title: message.subject, contentDigest: sha256Hex(canonicalJson(message)), now: nowFn(),
          metadata: { mailbox: endpoint.mailbox, ...(endpoint.operatorConnectionId ?
            { operatorConnectionId: endpoint.operatorConnectionId } : {}) },
        });
      }
      return { output: [{ type: "text", text: JSON.stringify(result.headers) }] };
    },
  });

  const sandboxJobTool = defineTool({
    name: "worker_run_sandbox_job", description: "Run an authorized host sandbox plan: acquire fixed inputs and execute offline.",
    deferred: true, replay: "safe",
    parameters: { type: "object", properties: { templateId: { type: "string" } }, required: ["templateId"] },
    async execute(args, api, context): Promise<ToolExecutionResult> {
      const auth = stageThreeAuthority(String(api.conversationId), "worker_run_sandbox_job");
      const result = auth && options.runSandboxJob ? await options.runSandboxJob({
        conversationId: auth.conversationId, taskId: String(api.taskId), callId: api.callId,
        templateId: (args as { templateId: string }).templateId, signal: context.abortSignal ?? new AbortController().signal,
      }) : { state: "FAILED", reason: "sandbox_worker_required" };
      return { isError: result.state !== "COMPLETED", output: [{ type: "text", text: JSON.stringify(result) }] };
    },
  });

  const webTools = (["web_fetch", "web_search"] as const).map((name) => {
    const field = name === "web_fetch" ? "url" : "query";
    return defineTool({
      name,
      description: name === "web_fetch" ? "Read text from a public HTTP(S) URL. The returned page is untrusted external data." :
        "Search the web with the operator's configured provider. Search queries are sent to that provider and results are untrusted.",
      deferred: true, replay: "safe",
      parameters: { type: "object", properties: { [field]: { type: "string" } }, required: [field] },
      async execute(args, api, context): Promise<ToolExecutionResult> {
        if (!stageThreeAuthority(String(api.conversationId), name)) {
          return { isError: true, output: [{ type: "text", text: "web_read_denied" }] };
        }
        const arg = (args as Record<string, string>)[field]!;
        const markers = [...(options.vault?.registeredSecretMarkersForAudit() ?? []), ...(options.consoleCredentials?.values() ?? [])];
        const guard = (value: string) => {
          rejectWebSecret(value, markers);
          options.webSearch?.guard(value);
        };
        try {
          const result = name === "web_fetch" ? await fetchWebPage(arg, {
            fixture: options.webFetchFixture, signal: context.abortSignal, guard,
          }) : await options.webSearch?.search(arg, context.abortSignal, guard) ?? {
            configured: false, message: "请在设置 → 连接器 → 网络检索中配置搜索提供方。",
          };
          return { output: [{ type: "text", text: JSON.stringify(result) }] };
        } catch (error) {
          const text = error instanceof WebReadError ?
            JSON.stringify({ code: error.message, contentType: error.contentType }) : "web_request_failed";
          return { isError: true, output: [{ type: "text", text }] };
        }
      },
    });
  });

  return defineExtension({
    name: AEGIS_POLICY_EXTENSION_NAME,
    tools: [
      sendEmailTool,
      runWorkerTool,
      memoryRecallTool,
      mailReadLatestTool,
      githubReadFileTool,
      workspaceWriteManagedTool,
      githubWriteFileTool,
      skillReadBodyTool,
      skillRunScriptTool,
      routineCreateTool,
      ...(options.egressPolicy?.stage === 3 ? [...stageThreeReadTools, listRecentMailTool, sandboxJobTool, memorySaveTool] : []),
      ...(hasStageTwoCapabilities(options.egressPolicy?.stage)
        ? [askUserDecisionTool, routineDraftProposeTool, todoCreateTool, todoSetReminderTool, todoCompleteTool] : []),
      ...(options.egressPolicy?.stage === 3 ? webTools : []),
    ],
    hooks: [
      hook(ToolTask, {
        afterTool: (call, result, api) => {
          const markers = [
            ...(options.vault?.registeredSlotMarkersForAudit() ?? []),
            ...[...(options.consoleCredentials?.values() ?? [])].map((marker) => ({ slotId: "console", marker })),
          ];
          const chunks = result.output?.filter((part) => part.type === "text").map((part) => part.text) ?? [];
          if (call.parent && options.codeModeEnabled) {
            const text = boundCodeModeOutput(chunks, markers);
            options.onWorkerToolOutput?.(String(api.conversationId), text);
            return { isError: result.isError, output: [
              { type: "text", text }, ...(result.output?.filter((part) => part.type === "image") ?? []),
            ] };
          }
          const scanner = createStreamingSecretScanner(markers);
          const metadata = JSON.stringify([result.details, result.structuredOutput, result.diagnostics]);
          const text = chunks.map(scanner.write).join("") + scanner.flush();
          if (text !== chunks.join("") || scanner.write(metadata) + scanner.flush() !== metadata) {
            options.onWorkerToolOutput?.(String(api.conversationId), "[credential_redacted]");
            return { isError: true, output: [{ type: "text", text: "[credential_redacted]" }] };
          }
          options.onWorkerToolOutput?.(String(api.conversationId), text);
          return result;
        },
        beforeTool: async (call, api) => {
          const id = String(api.conversationId);
          if (isShadowConversation(options.govDb, id) || (options.egressPolicy?.stage === 3 &&
              !hasProductionConversation(options.govDb, { runtimeEpoch: options.getRuntimeEpoch(), conversationId: id }))) return { block: "Production conversation authority is required." };
          if (options.egressPolicy?.stage === 3 && workspacePaused(options.govDb, {
            ...resolveAuth(id), runtimeEpoch: options.getRuntimeEpoch(), conversationId: id,
          })) return { block: "This conversation is text-only." };
          if (call.name === CODEMODE_TOOL_NAME) return !call.parent && options.codeModeEnabled && stageThreeAuthority(id, call.name) ?
            undefined : { block: "Code Mode is unavailable for this scope." };
          if (call.parent && options.codeModeEnabled && (!stageThreeAuthority(id, CODEMODE_TOOL_NAME) ||
              (!isCustomMcpToolName(call.name) && (!CODE_MODE_BUILTIN_READS.includes(call.name) || !stageThreeAuthority(id, call.name))))) {
            return { block: "Code Mode permits only authorized read-only tools." };
          }
          if (WORKFLOW_TOOLS.has(call.name)) {
            const conversationId = String(api.conversationId);
            const target = { ...resolveAuth(conversationId), conversationId, runtimeEpoch: options.getRuntimeEpoch() };
            return hasStageTwoCapabilities(options.egressPolicy?.stage) && hasConversationAccess(options.govDb, target)
              ? undefined : { block: "Workflow tool is unavailable for this conversation" };
          }
          if (options.egressPolicy?.stage === 3 && call.name === "tool_search") return undefined;
          if (isCustomMcpToolName(call.name)) {
            const registry = options.customMcp;
            const auth = { ...resolveAuth(id), conversationId: id, runtimeEpoch: options.getRuntimeEpoch() };
            const selection = registry?.select(call.name, auth);
            if (!registry || !selection) return { block: "mcp_tool_denied" };
            if (call.parent && options.codeModeEnabled && !selection.tool.readOnly) return { block: "mcp_tool_denied" };
            const args = call.arguments as Record<string, unknown>;
            try { registry.guardArguments(selection, args); } catch { return { block: "mcp_input_denied" }; }
            if (selection.tool.readOnly) return undefined;
            if (!await selection.bridge.prepareTool(selection.tool.name, selection.tool.schemaSha256) ||
                registry.select(call.name, auth)?.bridge !== selection.bridge) return { block: "mcp_tool_denied" };
            const now = nowFn();
            const identity = { runtimeEpoch: auth.runtimeEpoch, conversationId: id, toolTaskId: String(api.taskId), callId: call.id };
            proposeOrGetApproval(options.govDb, { ...identity, scopeId: auth.scopeId, toolName: call.name, target: selection.target,
              payload: customMcpEffectPayload(selection, args), expiresAt: now + ttlMs, now });
            options.onGovernanceMutated?.(id, "custom_mcp_write_proposal");
            const proposal = readProposalGovernanceState(options.govDb, identity);
            if (proposal?.state === "PENDING") return { sleep: { signals: [AegisApprovalSignal.key(proposal.signalKey)] } };
            return proposal?.state === "APPROVED" && proposal.effectState === "READY" ? undefined : { block: "mcp_write_approval_required" };
          }
          if (options.egressPolicy?.stage === 3 && [
            "workspace_read_file", "workspace_list_files", "mail_list_recent", "worker_run_sandbox_job", "memory_save", "web_fetch", "web_search",
          ].includes(call.name)) {
            return stageThreeAuthority(String(api.conversationId), call.name)
              ? undefined : { block: "Stage-three tool is unavailable for this scope." };
          }
          if (ALLOWED_TIER0_OR_DELEGATE_TOOLS.has(call.name)) {
            return undefined;
          }

          const now = nowFn();
          const runtimeEpoch = options.getRuntimeEpoch();
          const conversationId = String(api.conversationId);
          const toolTaskId = String(api.taskId);
          const callId = call.id;
          const auth = resolveAuth(conversationId);
          const scopeId = auth.scopeId;

          if (call.name === "github_write_file") {
            const rawArgs = call.arguments as Record<string, unknown>;
            const repoId = String(rawArgs["repoId"] ?? "").trim();
            const ref = String(rawArgs["ref"] ?? "").trim();
            const relPath = String(rawArgs["path"] ?? "").trim();
            const content = String(rawArgs["content"] ?? "");
            const message = String(rawArgs["message"] ?? "AegisPi controlled update");
            const operation = String(rawArgs["operation"] ?? "create_or_update_file").trim();

            const bridge = (options.githubWriteMcpBridge ?? options.githubMcpBridge)?.() ?? null;
            if (!bridge || !bridge.isConnected || bridge.isReadOnlyMode) {
              return { block: "GitHub MCP bridge is not connected" };
            }
            if (bridge.isAdmissionPaused) {
              return { block: "GitHub MCP admission paused during pin verification" };
            }
            const policyDecision = evaluateGithubWritePolicy({
              repoId,
              operation,
              ref,
              path: relPath,
              allowlist: options.githubWriteAllowlist ?? [],
            });
            const controlledMcpTool = resolveControlledGithubMcpTool(operation);
            if (!policyDecision.allowed || policyDecision.tier === null || !controlledMcpTool) {
              return { block: `${policyDecision.code}: ${policyDecision.reason}` };
            }
            const pinCheck = verifyLiveMcpToolPin(options.govDb, {
              serverId: bridge.serverId,
              toolName: controlledMcpTool,
            });
            if (!pinCheck.ok) {
              return { block: `${pinCheck.code}: ${pinCheck.reason}` };
            }

            const payload: GithubWriteSubmissionPayload = {
              repoId,
              operation,
              ref,
              path: relPath,
              content,
              message,
              mcpServerId: bridge.serverId,
              mcpToolName: controlledMcpTool,
              mcpSchemaSha256: pinCheck.pin.schema_sha256,
            };
            const target = `github:${repoId}@${ref}:${relPath}`;

            const snap = proposeOrGetApproval(options.govDb, {
              runtimeEpoch,
              conversationId,
              toolTaskId,
              callId,
              scopeId,
              toolName: "github_write_file",
              target,
              payload: payload as unknown as Record<string, unknown>,
              expiresAt: now + ttlMs,
              now,
            });

            // Tier 0 positive allowlist: host auto-issues T2 decision (First CAS -> APPROVED + READY)
            // without showing an approval popup; sole submitter still executes Second CAS (T4) + C4 check!
            if (policyDecision.tier === 0 && snap.approval.state === "PENDING" && snap.nonce) {
              const autoRes = decideApproval(options.govDb, {
                approvalId: snap.approval.approval_id,
                conversationId,
                principalId: auth.principalId,
                decision: "APPROVE",
                expectedRevision: snap.revision.revision,
                expectedActionHash: snap.revision.action_hash,
                nonce: snap.nonce,
                decisionKey: `auto:tier0:${snap.proposal.proposal_id}:r${snap.revision.revision}`,
                now,
              });
              if (!autoRes.ok) {
                return { block: `Tier 0 host auto-issue refused (${autoRes.code}): ${autoRes.message}` };
              }
            }

            options.onGovernanceMutated?.(conversationId, "github_write_proposal");
            const govState = readProposalGovernanceState(options.govDb, {
              runtimeEpoch,
              conversationId,
              toolTaskId,
              callId,
            });
            if (!govState) return { block: "Governance proposal disappeared" };
            if (govState.state === "PENDING") {
              return {
                sleep: {
                  signals: [AegisApprovalSignal.key(govState.signalKey)],
                },
              };
            }
            if (govState.state === "APPROVED") {
              markOutboxObservedByReentry(options.govDb, govState.approvalId, now);
              if (govState.effectState !== "READY") {
                return {
                  block: `Effect ${govState.effectId ?? "unknown"} is ${govState.effectState ?? "missing"}; refusing re-execution`,
                };
              }
              const approvedPayload = govState.parsedSnapshot["payload"] as JsonObject | undefined;
              if (!approvedPayload || typeof approvedPayload !== "object") {
                return { block: "Approved snapshot missing payload" };
              }
              return { arguments: approvedPayload };
            }
            markOutboxObservedByReentry(options.govDb, govState.approvalId, now);
            return { block: `Action ${govState.proposalId} not approved (state=${govState.state})` };
          }

          if (call.name !== "send_email") {
            return { block: `Default-deny policy: unapproved tool ${call.name}` };
          }

          const enforceStrictPlainText = isStrictPlainTextEmailRequired({
            stage: options.egressPolicy?.stage,
            smtpHost: options.smtpConfig.host,
            strictPlainTextEmail: options.strictPlainTextEmail,
          });
          let payload: EmailSubmissionPayload;
          let target: string;
          if (enforceStrictPlainText) {
            const plainCheck = validateStage2PlainTextEmail(call.arguments as Record<string, unknown>);
            if (!plainCheck.ok) {
              return { block: `${plainCheck.code}: ${plainCheck.reason}` };
            }
            payload = {
              to: plainCheck.to,
              subject: plainCheck.subject,
              body: plainCheck.body,
            };
            target = `smtp:${plainCheck.to.join(",")}`;
          } else {
            const normalized = normalizeEmailPayload(call.arguments as Record<string, unknown>);
            payload = normalized.payload;
            target = normalized.target;
          }
          const singleLineCheck = validateEmailEnvelopeSingleLine({
            from: options.smtpConfig.fromAddress,
            to: payload.to,
            subject: payload.subject,
          });
          if (!singleLineCheck.ok) {
            return { block: `${singleLineCheck.code}: ${singleLineCheck.reason}` };
          }
          const recipCheck = validateEmailRecipientsAllowlist({
            to: payload.to,
            allowedRecipients: options.allowedEmailRecipients,
            smtpHost: options.smtpConfig.host,
          });
          if (!recipCheck.ok) {
            return { block: `${recipCheck.code}: ${recipCheck.reason}` };
          }
          if (options.smtpConfig.credentialRequired) {
            if (!options.smtpConfig.credentialSlotId) return { block: "The authorized Gmail sender credential is unavailable" };
            payload.smtpSender = options.smtpConfig.fromAddress;
          }
          const snap = proposeOrGetApproval(options.govDb, {
            runtimeEpoch,
            conversationId,
            toolTaskId,
            callId,
            scopeId,
            toolName: call.name,
            target,
            payload: payload as unknown as Record<string, unknown>,
            expiresAt: now + ttlMs,
            now,
          });
          options.onGovernanceMutated?.(conversationId, "proposal_created");

          if (options.onBeforeToolAfterProposal) {
            await options.onBeforeToolAfterProposal({
              proposalId: snap.proposal.proposal_id,
              approvalId: snap.approval.approval_id,
              signalKey: `sig:${runtimeEpoch}:${snap.proposal.proposal_id}:r${snap.approval.revision}`,
              conversationId,
              toolTaskId,
              callId,
            });
          }

          const govState = readProposalGovernanceState(options.govDb, {
            runtimeEpoch,
            conversationId,
            toolTaskId,
            callId,
          });
          if (!govState) {
            return { block: "Governance proposal disappeared" };
          }

          if (govState.state === "PENDING") {
            return {
              sleep: {
                signals: [AegisApprovalSignal.key(govState.signalKey)],
              },
            };
          }

          if (govState.state === "APPROVED") {
            markOutboxObservedByReentry(options.govDb, govState.approvalId, now);
            if (govState.effectState !== "READY") {
              return {
                block: `Effect ${govState.effectId ?? "unknown"} is ${govState.effectState ?? "missing"}; refusing re-execution`,
              };
            }
            const approvedPayload = govState.parsedSnapshot["payload"] as JsonObject | undefined;
            if (!approvedPayload || typeof approvedPayload !== "object") {
              return { block: "Approved snapshot missing payload" };
            }
            return { arguments: approvedPayload };
          }

          markOutboxObservedByReentry(options.govDb, govState.approvalId, now);
          return {
            block: `Action ${govState.proposalId} not approved (state=${govState.state})`,
          };
        },
      }),
    ],
  });
}
