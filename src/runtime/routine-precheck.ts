import type { DatabaseSync } from "node:sqlite";
import { readImapMessageReadOnly, type ImapEndpointConfig } from "../capabilities/mail/imap-client.ts";
import type { RoutinePrecheckSpec, RoutineRow } from "../capabilities/timers/routines.ts";
import { isWorkspaceReadablePath, statOperatorWorkspaceFile, validateWorkspaceReadRoot } from "../capabilities/workspace/reader.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import type { HostCredentialVault } from "../governance/credentials.ts";
import { checkSourceReadAuthorized, workspacePathMatchesRule } from "../governance/policy.ts";
import type { GitHubMcpBridge } from "./mcp-bridge.ts";

export function createRoutinePrecheck(config: {
  db: DatabaseSync;
  vault: HostCredentialVault;
  now: () => number;
  imap: () => ImapEndpointConfig | null;
  github: () => GitHubMcpBridge | null;
  workspaceRoot?: string;
  workspaceProtectedDataDir?: string;
  workspacePaths?: readonly string[];
}) {
  return async (spec: RoutinePrecheckSpec, routine: RoutineRow, signal: AbortSignal): Promise<string> => {
    signal.throwIfAborted();
    const auth = { principalId: routine.principal_id, scopeId: routine.scope_id };
    const active = () => hasActiveScopeAccess(config.db, auth.scopeId, auth.principalId);
    if (!active()) throw new Error("precheck_denied");
    if (spec.kind === "workspace_mtime_delta") {
      const path = spec.path.replaceAll("\\", "/");
      const allowed = (relative: string) => (!config.workspacePaths || config.workspacePaths.some((rule) => workspacePathMatchesRule(relative, rule))) &&
        checkSourceReadAuthorized(config.db, { ...auth, sourceType: "workspace", resourceId: "workspace",
          operation: "read", path: relative }).ok;
      if (!config.workspaceRoot || !allowed(path)) throw new Error("precheck_denied");
      const root = validateWorkspaceReadRoot(config.workspaceRoot);
      if (!isWorkspaceReadablePath(root, path, config.workspaceProtectedDataDir)) throw new Error("precheck_denied");
      const result = statOperatorWorkspaceFile(root, path);
      signal.throwIfAborted();
      if (!allowed(result.relPath)) throw new Error("precheck_denied");
      return sha256Hex(canonicalJson([root, result]));
    }
    if (spec.kind === "imap_unread_delta") {
      const endpoint = config.imap();
      if (!endpoint) throw new Error("precheck_unavailable");
      const result = await readImapMessageReadOnly({ ...auth, govDb: config.db, vault: config.vault,
        endpoint, unreadUidOnly: true, signal, now: config.now() });
      signal.throwIfAborted();
      const destination = (value: ImapEndpointConfig) => [value.host, value.port, value.servername, value.username,
        value.mailbox, value.credentialSlotId, value.operatorConnectionId ?? null];
      const current = config.imap();
      if (!current || canonicalJson(destination(current)) !== canonicalJson(destination(endpoint)) ||
          !checkSourceReadAuthorized(config.db, { ...auth, sourceType: "imap", resourceId: `imap:${endpoint.mailbox}`,
            operation: "read", operatorConnectionId: endpoint.operatorConnectionId }).ok) throw new Error("precheck_denied");
      if (!result.ok || !result.readOnlyExamine || !result.uidValidity || result.unreadUid === undefined) {
        throw new Error("precheck_failed");
      }
      const identity = sha256Hex(canonicalJson([...destination(endpoint), result.uidValidity]));
      return `imap:${identity}:${result.unreadUid}`;
    }
    const bridge = config.github();
    if (!bridge) throw new Error("precheck_unavailable");
    const request = { ...auth, repoId: spec.repoId, ref: spec.ref, path: spec.path };
    const result = await bridge.readRepositoryFile(request, signal);
    signal.throwIfAborted();
    if (config.github() !== bridge || !active() || !checkSourceReadAuthorized(config.db, {
      ...request, sourceType: "github_mcp", resourceId: `github:${spec.repoId}`, operation: "read_file",
      operatorConnectionId: bridge.operatorConnectionId,
    }).ok) throw new Error("precheck_denied");
    if (!result.ok) throw new Error("precheck_failed");
    return sha256Hex(canonicalJson([bridge.serverId, bridge.operatorConnectionId ?? null,
      spec.repoId, spec.ref, spec.path, result.text ?? ""]));
  };
}
