import { defineTool, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { readProposalGovernanceState } from "../../governance/approvals.ts";
import { isStrictPlainTextEmailRequired } from "../../governance/rules.ts";
import {
submitApprovedEmailEffect,
submitApprovedGithubWriteEffect,
type EmailSubmissionPayload,
type GithubWriteSubmissionPayload,
} from "../submitter.ts";
import type { AegisPolicyExtensionOptions } from "./policy-options.ts";

export function normalizeEmailPayload(raw: Record<string, unknown>): {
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
