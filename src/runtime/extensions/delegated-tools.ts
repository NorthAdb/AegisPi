import { defineTool, type JsonObject, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { readImapMessageReadOnly, type ImapEndpointConfig } from "../../capabilities/mail/imap-client.ts";
import { recallMemory } from "../../capabilities/memory/store.ts";
import { readSkillDisclosure, resolveVerifiedSkillScript } from "../../capabilities/skills/store.ts";
import { sha256Hex } from "../../governance/canonical.ts";
import {
listDestinationDisclosureGrants,
matchesMemoryDisclosureGrant,
recordConversationSource,
} from "../../governance/policy.ts";
import type { AegisPolicyExtensionOptions, ResolveAuth } from "./policy-options.ts";

export function createDelegatedTools(
  options: AegisPolicyExtensionOptions,
  resolveAuth: ResolveAuth,
  nowFn: () => number,
) {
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
      if (options.requestGuard && !options.requestGuard.isToolTaskStillAuthorizedSync(String(api.taskId))) {
        return { isError: true, output: [{ type: "text", text: "disclosure_denied" }], details: { code: "disclosure_denied" } };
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
        forModel: true,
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
      if (options.requestGuard && !options.requestGuard.isToolTaskStillAuthorizedSync(String(api.taskId))) {
        return { isError: true, output: [{ type: "text", text: "disclosure_denied" }] };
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
    description: "Read the latest matching email via read-only IMAP (EXAMINE + BODY.PEEK, preserving unread flags). Only for tasks that explicitly require mailbox access. If a draft or reference is ambiguous, ask first.",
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
      if (options.requestGuard && !options.requestGuard.isToolTaskStillAuthorizedSync(String(api.taskId))) {
        return { isError: true, output: [{ type: "text", text: "disclosure_denied" }] };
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
      if (options.requestGuard && !options.requestGuard.isToolTaskStillAuthorizedSync(String(api.taskId))) {
        return { isError: true, output: [{ type: "text", text: "disclosure_denied" }] };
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
      if (options.requestGuard && !options.requestGuard.isToolTaskStillAuthorizedSync(toolTaskId)) {
        return { isError: true, output: [{ type: "text", text: "disclosure_denied" }] };
      }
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
        authorityStillValid: () => options.requestGuard?.isToolTaskStillAuthorizedSync(toolTaskId) ?? true,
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
      if (options.requestGuard && !options.requestGuard.isToolTaskStillAuthorizedSync(String(api.taskId))) {
        return { isError: true, output: [{ type: "text", text: "disclosure_denied" }] };
      }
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

  return { runWorkerTool, memoryRecallTool, mailReadLatestTool, githubReadFileTool, workspaceWriteManagedTool, skillReadBodyTool, skillRunScriptTool };
}
