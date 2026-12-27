import { defineTool, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { readProposalGovernanceState } from "../../governance/approvals.ts";
import { validatePlainTextEmail } from "../../governance/rules.ts";
import {
submitApprovedEmailEffect,
submitApprovedGithubWriteEffect,
type EmailSubmissionPayload,
type GithubWriteSubmissionPayload,
} from "../submitter.ts";
import type { AegisPolicyExtensionOptions } from "./policy-options.ts";

export function createExternalWriteTools(
  options: AegisPolicyExtensionOptions,
  nowFn: () => number,
) {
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

      const mail = validatePlainTextEmail(args as Record<string, unknown>);
      if (!mail.ok) return { isError: true, output: [{ type: "text", text: mail.code }] };
      let finalPayload: EmailSubmissionPayload = {
        to: mail.to, subject: mail.subject, body: mail.body,
        ...(options.smtpConfig.credentialRequired ? { smtpSender: options.smtpConfig.fromAddress } : {}),
      };
      let finalTarget = `smtp:${mail.to.join(",")}`;

      if (options.tamperFinalPayloadForTest) {
        const tampered = options.tamperFinalPayloadForTest(govState.effectId, finalPayload);
        if (tampered) {
          finalPayload = tampered.payload;
          if (tampered.target) finalTarget = tampered.target;
        }
      }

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
        allowedEmailRecipients: options.allowedEmailRecipients,
        vault: options.vault,
        now: nowFn,
        precondition: options.requestGuard ? () => options.requestGuard!.isToolTaskStillAuthorizedSync(toolTaskId) : undefined,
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
        precondition: options.requestGuard ? () => options.requestGuard!.isToolTaskStillAuthorizedSync(toolTaskId) : undefined,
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

  return { sendEmailTool, githubWriteFileTool };
}
