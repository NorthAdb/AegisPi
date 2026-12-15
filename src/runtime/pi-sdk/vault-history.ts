import { workspacePaused } from "../../governance/conversation-workspace.ts";
import type { Context } from "@earendil-works/pi-ai";
import type { DatabaseSync } from "node:sqlite";
import { listConversationSources, recordVaultReference, type VaultDestination } from "../../governance/policy.ts";

type Auth = VaultDestination & {
  principalId: string; scopeId: string; conversationId: string; runtimeEpoch: string; now: number;
};

// v19 list results and refusals may contain names without corresponding
// provenance. A current file at the same path cannot authorize such history.
export function prepareVaultHistory(db: DatabaseSync, auth: Auth, context: Context): Context | null {
  if (workspacePaused(db, auth)) {
    // Keep system policy but omit tool turns, including restored tool_search results.
    const plain = (s: string) => s.replace(/\b(?:workspace_|vault_|tool_search\b)\w*/giu, "[disabled]");
    context = { systemPrompt: context.systemPrompt && plain(context.systemPrompt),
      messages: context.messages.filter(m => m.role === "system" || m.role === "user" ||
        m.role === "assistant" && m.content.every(part => part.type === "text")).map(m => {
        if (m.role !== "system") return m;
        const { toolsAdded, toolsRemoved, ...base } = m;
        return { ...base, content: typeof m.content === "string" ? plain(m.content) :
          m.content.map(b => ({ ...b, text: plain(b.text) })),
          sections: Object.fromEntries(Object.entries(m.sections ?? {}).map(([k, v]) => [k, v && plain(v)])),
        };
      }) };
    context.messages.push({ role: "system", timestamp: auth.now, content: "本轮仅用文字回答。所有工具均已暂停，不得调用或模拟调用。" });
  }
  const paths = new Set(listConversationSources(db, auth.runtimeEpoch, auth.conversationId)
    .filter(source => source.source_type === "vault_read").map(source => source.source_id));
  for (const message of context.messages) {
    if (message.role !== "toolResult") continue;
    for (const block of message.content) {
      if (block.type !== "text" || !block.text.includes("vault:")) continue;
      if (!["workspace_list_files", "workspace_read_file"].includes(message.toolName)) continue;
      try {
        const result = JSON.parse(block.text);
        const files = Array.isArray(result) ? result : [result];
        if (files.some(file => typeof file.relPath !== "string" || !paths.has(file.relPath) ||
            file.canSendToModel === false)) return null;
      } catch { return null; }
    }
  }
  for (const message of context.messages) {
    if (message.role !== "user") continue;
    for (const block of typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content) {
      if (block.type !== "text") continue;
      // The console inserts backtick-delimited Vault paths in follow-ups.
      for (const match of block.text.matchAll(/\x60vault:([^\x60\r\n]+)\x60/gu)) {
        if (!paths.has("vault:" + match[1]) && !recordVaultReference(db, auth, match[1]!)) return null;
        paths.add("vault:" + match[1]);
      }
    }
  }
  // Preserve the tool-call ID and response pairing without replaying a
  // rejected path in the assistant's own arguments.
  return { ...context, messages: context.messages.map(message => message.role !== "assistant" ? message : {
    ...message, content: message.content.map(block => {
      if (block.type !== "toolCall" || !["workspace_list_files", "workspace_read_file"].includes(block.name)) return block;
      const path = block.arguments.path;
      if (typeof path !== "string" || !path.startsWith("vault:") || paths.has(path)) return block;
      return { ...block, arguments: { path: "vault:" } };
    }),
  }) };
}
