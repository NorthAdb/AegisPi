import { workspacePaused } from "../../governance/conversation-workspace.ts";
import { projectToolAllowed } from "../../governance/policy.ts";
import { defineExtension, defineSignal, hook, ToolTask, type Extension, type JsonObject } from "@earendil-works/pi-durable";
import { createStreamingSecretScanner } from "../../governance/leak-scanner.ts";
import { decideApproval, proposeOrGetApproval, readProposalGovernanceState } from "../../governance/approvals.ts";
import { hasConversationAccess } from "../../governance/access.ts";
import { hasProductionConversation, isShadowConversation } from "../../governance/conversation-authority.ts";
import { hasStageTwoCapabilities } from "../../governance/credentials.ts";
import { verifyLiveMcpToolPin } from "../../governance/mcp-pin.ts";
import {
evaluateGithubWritePolicy,
isStrictPlainTextEmailRequired,
resolveControlledGithubMcpTool,
validateEmailEnvelopeSingleLine,
validateEmailRecipientsAllowlist,
validateStage2PlainTextEmail,
} from "../../governance/rules.ts";
import { markOutboxObservedByReentry } from "../../governance/signal-outbox.ts";
import { isCustomMcpToolName } from "../custom-mcp-registry.ts";
import { boundCodeModeOutput, CODE_MODE_BUILTIN_READS, CODEMODE_TOOL_NAME } from "../code-mode.ts";
import {
customMcpEffectPayload,
type EmailSubmissionPayload,
type GithubWriteSubmissionPayload,
} from "../submitter.ts";
import { createExternalWriteTools, normalizeEmailPayload } from "./external-write-tools.ts";
import { createDelegatedTools } from "./delegated-tools.ts";
import { createWorkflowTools } from "./workflow-tools.ts";
import { createStageThreeTools } from "./stage-three-tools.ts";
import type { AegisPolicyExtensionOptions } from "./policy-options.ts";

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

export const AEGIS_POLICY_EXTENSION_NAME = "aegis-policy";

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

  const { sendEmailTool, githubWriteFileTool } = createExternalWriteTools(options, nowFn);
  const delegated = createDelegatedTools(options, resolveAuth, nowFn);
  const workflow = createWorkflowTools(options, resolveAuth, nowFn);
  const stageThree = createStageThreeTools(options, resolveAuth, nowFn);
  const rawTools = [
    sendEmailTool,
    delegated.runWorkerTool,
    delegated.memoryRecallTool,
    delegated.mailReadLatestTool,
    delegated.githubReadFileTool,
    ...(options.workspaceWriteHandler ? [delegated.workspaceWriteManagedTool] : []),
    githubWriteFileTool,
    delegated.skillReadBodyTool,
    delegated.skillRunScriptTool,
    workflow.routineCreateTool,
    ...(options.egressPolicy?.stage === 3 ? stageThree.tools : []),
    ...(hasStageTwoCapabilities(options.egressPolicy?.stage) ? workflow.tools : []),
    ...(options.egressPolicy?.stage === 3 ? stageThree.webTools : []),
  ];
  const guardedTools = options.requestGuard ? options.requestGuard.guardTools(rawTools) : rawTools;

  return defineExtension({
    name: AEGIS_POLICY_EXTENSION_NAME,
    tools: guardedTools,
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
        beforeTool: async (call, api, context) => {
          const id = String(api.conversationId);
          if (!projectToolAllowed(options.govDb,options.getRuntimeEpoch(),id,resolveAuth(id)))
            return {block:"disclosure_denied"};
          if (options.requestGuard) {
            const toolAuth = await options.requestGuard.verifyToolTaskAuthority(api, context);
            if (!toolAuth.ok) return { block: "disclosure_denied" };
          }
          if (isShadowConversation(options.govDb, id) || (options.egressPolicy?.stage === 3 &&
              !hasProductionConversation(options.govDb, { runtimeEpoch: options.getRuntimeEpoch(), conversationId: id }))) return { block: "Production conversation authority is required." };
          if (options.egressPolicy?.stage === 3 && workspacePaused(options.govDb, {
            ...resolveAuth(id), runtimeEpoch: options.getRuntimeEpoch(), conversationId: id,
          })) return { block: "This conversation is text-only." };
          if (call.name === CODEMODE_TOOL_NAME) return !call.parent && options.codeModeEnabled && stageThree.authorize(id, call.name) ?
            undefined : { block: "Code Mode is unavailable for this scope." };
          if (call.parent && options.codeModeEnabled && (!stageThree.authorize(id, CODEMODE_TOOL_NAME) ||
              (!isCustomMcpToolName(call.name) && (!CODE_MODE_BUILTIN_READS.includes(call.name) || !stageThree.authorize(id, call.name))))) {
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
            return stageThree.authorize(String(api.conversationId), call.name)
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
