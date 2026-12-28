import { currentLocalSubmission, localNames } from "./foreground/lease.ts";
import type { DatabaseSync } from "node:sqlite";
import type { Context } from "@earendil-works/pi-ai";
import { hasInteractiveConversation, hasProductionConversation } from "../governance/conversation-authority.ts";
import { analysisOnly, workspacePaused } from "../governance/conversation-workspace.ts";
import { directoryPin, managedRecord } from "../governance/managed-directory.ts";
import { checkSourceReadAuthorized, managedAccess, getWorkerExecutionRoot } from "../governance/policy.ts";
import { isCustomMcpToolName, type CustomMcpRegistry } from "./custom-mcp-registry.ts";
import { CODE_MODE_BUILTIN_READS, CODEMODE_TOOL_NAME } from "./code-mode.ts";
import type { AegisHostConfig } from "./harness.ts";

export const managedNames = ["managed_find", "managed_read", "managed_create"] as const;

export function scopeAllows(db: DatabaseSync, scopeId: string, name: string) {
  return scopeRule(db, scopeId)(name);
}

function scopeRule(db: DatabaseSync, scopeId: string) {
  const row = db.prepare("SELECT allowed_tools_json FROM scopes WHERE scope_id = ?").get(scopeId);
  const names: unknown = row ? JSON.parse(String(row.allowed_tools_json)) : [];
  return (name: string) => Array.isArray(names) && (names.includes(name) ||
    (name !== "send_email" && name !== "github_write_file" && names.includes("*")));
}

type Auth = { principalId: string; scopeId: string; runtimeEpoch: string; conversationId: string };
type Decision = (name: string, nested?: boolean) => boolean;
export type ToolCheck = {
  (id: string, name: string, nested?: boolean): boolean;
  forProjection(id: string): Decision;
};

function configured(value:object | undefined) {
  return typeof value === "function" ? !!value() : !!value;
}

// Pi decides which installed definitions to offer. Never extend that set here.
export function toolAccess(db: DatabaseSync, config: AegisHostConfig, authFor: (id:string) => Auth,
  mcp: () => CustomMcpRegistry | undefined, sandbox: (id:string) => boolean): ToolCheck {
  // One synchronous projection shares conversation facts, never an execution grant.
  function forProjection(id: string): Decision {
    const auth = authFor(id);
    if (!hasProductionConversation(db, auth) || workspacePaused(db, auth)) return () => false;
    const analysis = analysisOnly(db, auth);
    const directory = managedRecord(db,auth.runtimeEpoch,id);
    const local = directory && directoryPin(directory).local;
    const target = config.modelSlots.find(s=>s.slotName==="router" && (s.pool ?? "prod")==="prod");
    let interactive: boolean | undefined, delegated: boolean | undefined;
    let shell: boolean | undefined, read: boolean | undefined, write: boolean | undefined;
    const foreground = () => interactive ??= hasInteractiveConversation(db,auth) && !getWorkerExecutionRoot(db,auth.runtimeEpoch,id);
    const access = (writing:boolean) => {
      const check = () => !!managedAccess(db,auth,target,local ? Date.now() : config.now?.() ?? Date.now(),writing);
      return writing ? (write ??= check()) : (read ??= check());
    };
    let rule: ReturnType<typeof scopeRule> | undefined;
    const inScope = (name: string) => (rule ??= scopeRule(db, auth.scopeId))(name);
    return function allowed(name, nested = false): boolean {
      if (nested && (config.codeModeEnabled !== true || !allowed(CODEMODE_TOOL_NAME) ||
          !(CODE_MODE_BUILTIN_READS.includes(name) || isCustomMcpToolName(name)))) return false;
      if (name === "tool_search") return true;
      const localName = localNames.some(tool=>tool===name);
      if (local) {
        return localName && !nested && !analysis && foreground() &&
          !!target?.outboundAuthorized &&
          inScope(name) && (delegated ??= !!currentLocalSubmission(db,auth)) &&
          (name==="shell" ? (shell ??= !!managedAccess(db,auth,target,Date.now(),false,true)) : access(name!=="read"));
      }
      if (localName) return false;
      if (managedNames.some(tool => tool === name)) {
        const writing = name==="managed_create";
        return foreground() && !!target?.outboundAuthorized && !nested && (!writing || !analysis) &&
          inScope(name) && access(writing);
      }
      if (["workspace_read_file","workspace_list_files","workspace_write_managed","run_worker"].includes(name) &&
          directory) return false;
      if (isCustomMcpToolName(name)) {
        const selection = mcp()?.select(name, auth);
        return !!selection && !analysis && (!nested || selection.tool.readOnly);
      }
      if (analysis && !CODE_MODE_BUILTIN_READS.includes(name) && name !== CODEMODE_TOOL_NAME) return false;
      if (workflowNames.has(name)) return true; // Existing workflow contract uses conversation access.
      if (!inScope(name)) return false;
      switch (name) {
        case "skill_read_body": return !!config.skillsEnabled;
        case "worker_run_sandbox_job": return sandbox(id);
        case "workspace_read_file": case "workspace_list_files":
          return !!config.vaultWorkspace?.configured() || (!!config.workspaceReadRoot &&
            checkSourceReadAuthorized(db, {...auth, sourceType:"workspace", resourceId:"workspace", operation:"read"}).ok);
        case "workspace_write_managed": return !!config.workspaceWriteHandler;
        case "web_search": return !!config.webSearch?.status().provider;
        case CODEMODE_TOOL_NAME: return config.codeModeEnabled === true ||
          (config.codeModeEnabled === undefined && foreground());
        case "mail_list_recent": case "mail_read_latest": return configured(config.imapEndpoint);
        case "github_read_file": return configured(config.githubMcpBridge);
        case "github_write_file": return configured(config.githubWriteMcpBridge ?? config.githubMcpBridge);
        case "send_email": case "run_worker": case "memory_recall": case "memory_save":
        case "routine_create": case "web_fetch": return true;
        default: return false;
      }
    };
  }
  return Object.assign((id: string, name: string, nested?: boolean) =>
    forProjection(id)(name, nested), { forProjection });
}

export const workflowNames = new Set(["ask_user_decision", "routine_draft_propose", "todo_create", "todo_set_reminder", "todo_complete"]);

export function projectTools(context: Context, id: string, check: ToolCheck): Context {
  // Only share decisions within this synchronous projection, never across an await.
  const decide = check.forProjection(id);
  const decisions = new Map<string,boolean>();
  const allowed = (name:string) => {
    if (!decisions.has(name)) decisions.set(name,decide(name));
    return decisions.get(name)!;
  };
  return {...context, tools:context.tools?.filter(t => allowed(t.name)), messages:context.messages.map(m => {
    // Durable retains descriptions in search results even after removing a definition.
    // Preserve the call/result pair. Only the actual offered definitions are authoritative.
    if (m.role === "toolResult" && m.toolName === "tool_search" && !m.isError)
      return {...m,content:[{type:"text" as const,text:"Search complete. Use the currently offered tools."}]};
    if (m.role !== "system") return m;
    const sections = {...m.sections};
    if (!allowed("skill_read_body")) delete sections["aegis-skills"];
    if (!allowed(CODEMODE_TOOL_NAME)) delete sections.codemode;
    if (!allowed("workspace_read_file") && !allowed("workspace_list_files")) delete sections["aegis-workspace-policy"];
    return {...m, sections, toolsAdded:m.toolsAdded?.filter(t => allowed(t.name)),
      toolsRemoved:m.toolsRemoved?.filter(t => allowed(t.name))};
  })};
}
