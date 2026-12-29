import { defineExtension, defineTool, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { readProposalGovernanceState } from "../../governance/approvals.ts";
import { markOutboxObservedByReentry } from "../../governance/signal-outbox.ts";
import { type CustomMcpRegistry, type CustomMcpSelection } from "../custom-mcp-registry.ts";
import { quarantinedReasons, scanMemoryText } from "../../governance/scanner.ts";
import { submitApprovedCustomMcpEffect } from "../submitter.ts";
import type { AegisPolicyExtensionOptions } from "./policy-options.ts";

export function createCustomMcpExtension(tools: CustomMcpSelection[], options: Pick<AegisPolicyExtensionOptions,
  "govDb" | "getRuntimeEpoch" | "resolveConversationAuth" | "now" | "onGovernanceMutated" | "requestGuard">, registry: CustomMcpRegistry,
  codeModeEnabled = false,
  prepareImages?: ReturnType<typeof import("./tool-images.ts").installToolImageBoundary>["prepare"]) {
  const now = options.now ?? Date.now;
  const built = tools.map((declaration) => {
      const { name, tool } = declaration;
      const description = quarantinedReasons(scanMemoryText(tool.description)).length ? "" : tool.description;
      return defineTool({
        name, description: "Custom MCP tool " + tool.name + (description ? ". " + description : ""),
        deferred: true,
        ...(codeModeEnabled && tool.readOnly ? { callers: ["tools"] as const,
          namespace: { name: "mcp__" + declaration.server.serverId, description: "Pinned read-only MCP tools." } } : {}),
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
          const authorityStillValid = () => options.requestGuard ? options.requestGuard.isToolTaskStillAuthorizedSync(identity.toolTaskId) : true;
          const proposal = readProposalGovernanceState(options.govDb, identity);
          if (!proposal && selection.tool.readOnly) {
            const admitted = await selection.bridge.prepareTool(tool.name, tool.schemaSha256);
            if (!admitted || !authorityStillValid() || registry.select(name, target)?.bridge !== selection.bridge || context.abortSignal?.aborted) return reply("mcp_tool_denied");
            const result = await selection.bridge.call(tool.name, toolArgs, tool.schemaSha256, false, context.abortSignal);
            const response = reply(result.code, result.text, result.ok);
            const output = prepareImages && result.images?.length
              ? await prepareImages(conversationId, [...(response.output ?? []), ...result.images]) : response.output;
            return authorityStillValid() && registry.select(name, target)?.bridge === selection.bridge ? { ...response, output } : reply("mcp_result_revoked");
          }
          if (!proposal || proposal.state !== "APPROVED" || !proposal.effectId || proposal.effectState !== "READY" || selection.tool.readOnly) {
            return reply("mcp_write_approval_required");
          }
          markOutboxObservedByReentry(options.govDb, proposal.approvalId, now());
          const effect = await submitApprovedCustomMcpEffect({
            govDb: options.govDb, auth: target, effectId: proposal.effectId, toolTaskId: identity.toolTaskId, callId: identity.callId,
            selection, args: toolArgs, now, signal: context.abortSignal,
            stillAllowed: () => authorityStillValid() && registry.select(name, target)?.bridge === selection.bridge,
          });
          options.onGovernanceMutated?.(conversationId, "custom_mcp_write_effect_updated");
          return reply(effect.code, effect.text, effect.ok, effect.state);
        },
      });
    });
  return defineExtension({
    name: "custom-mcp-tools",
    tools: options.requestGuard ? options.requestGuard.guardTools(built) : built,
  });
}
