import { randomUUID } from "node:crypto";
import path from "node:path";
import { hasActiveScopeAccess } from "../governance/access.ts";
import { writeAuditEvent } from "../governance/db.ts";
import type { OperatorWorkspace } from "../governance/operator-settings.ts";
import { checkSourceReadAuthorized, workspacePathMatchesRule } from "../governance/policy.ts";
import {
  browseWorkspaceDirectories, decodeWorkspaceText, isWorkspaceConsolePath, MAX_WORKSPACE_UPLOAD_BYTES,
  uploadOperatorWorkspaceFile, WorkspaceFileConflict,
} from "../capabilities/workspace/console-files.ts";
import { validateAndResolveWorkspacePath } from "../capabilities/workspace/path-jail.ts";
import { isWorkspaceReadablePath, listWorkspaceFiles, readOperatorWorkspaceFile, statOperatorWorkspaceFile, WorkspaceReadError } from "../capabilities/workspace/reader.ts";
import type { AegisHostRuntime } from "./harness.ts";

export { browseWorkspaceDirectories, MAX_WORKSPACE_UPLOAD_BYTES, WorkspaceFileConflict, WorkspaceReadError };

export function workspaceFileConsole(host: AegisHostRuntime, principalId: string, workspace: OperatorWorkspace | null | undefined,
  fallbackReadPaths: readonly string[] = []) {
  const db = host.govDb;
  const scopeId = host.config.defaultScopeId ?? "scope:default";
  const root = host.config.workspaceReadRoot;
  const enabled = host.config.egressPolicy?.stage === 3 && principalId === (host.config.defaultPrincipalId ?? "owner") &&
    workspace !== null && root && (!workspace || path.relative(workspace.root, root) === "") && hasActiveScopeAccess(db, scopeId, principalId);
  const readPaths = enabled ? workspace?.readPaths ?? fallbackReadPaths : [];
  const writePaths = enabled ? workspace?.writePaths ?? [] : [];

  function authorized(rule: string, operation: "read" | "write") {
    const grant = checkSourceReadAuthorized(db, { principalId, scopeId, sourceType: operation === "read" ? "workspace" : "workspace_write",
      resourceId: "workspace", operation, path: rule });
    if (!grant.ok) return false;
    const boundRoot = (JSON.parse(grant.grant.constraints_json) as { operatorWorkspaceRoot?: string }).operatorWorkspaceRoot;
    return boundRoot === undefined ? operation === "read" : Boolean(root && path.relative(boundRoot, root) === "");
  }

  function allowedPath(rawPath: string, operation: "read" | "write") {
    if (!enabled || !root || root !== host.config.workspaceReadRoot || !hasActiveScopeAccess(db, scopeId, principalId)) throw new WorkspaceReadError("workspace_unbound");
    if (!isWorkspaceConsolePath(rawPath)) throw new WorkspaceReadError("workspace_path_forbidden");
    const rulePath = rawPath.replaceAll("\\", "/");
    const rules = operation === "read" ? readPaths : writePaths;
    if (!rules.some((rule) => workspacePathMatchesRule(rulePath, rule)) || !authorized(rulePath, operation)) throw new WorkspaceReadError("workspace_path_forbidden");
    const resolved = validateAndResolveWorkspacePath(root, rawPath);
    if (!resolved.ok) throw new WorkspaceReadError(resolved.code);
    if (host.config.vaultWorkspace?.excludesLegacy(resolved.absolutePath)) throw new WorkspaceReadError("workspace_path_forbidden");
    const relData = path.relative(host.config.dataDir, resolved.absolutePath);
    if (!relData || relData !== ".." && !relData.startsWith(".." + path.sep) && !path.isAbsolute(relData)) {
      throw new WorkspaceReadError("workspace_path_forbidden");
    }
    return { root, relPath: resolved.normalizedRelPath };
  }

  return {
    list: () => ({
      files: [...new Set(readPaths.flatMap((rule) => {
        if (!root || !rule.endsWith("/")) return [rule];
        try {
          return listWorkspaceFiles(root, {
            directory: rule.slice(0, -1), skipUnavailable: true,
            mayWalk: (relative) => isWorkspaceReadablePath(root, relative, host.config.dataDir),
            mayRead: (relative) => {
              try { allowedPath(relative, "read"); return true; } catch { return false; }
            },
          }).map((file) => file.relPath);
        } catch { return []; }
      }))].flatMap((relPath) => {
        try {
          const target = allowedPath(relPath, "read");
          return [statOperatorWorkspaceFile(target.root, target.relPath)];
        } catch { return []; }
      }),
      writePaths: writePaths.filter((rule) => authorized(rule, "write")),
    }),
    preview: (rawPath: string) => {
      const { root, relPath } = allowedPath(rawPath, "read");
      const file = readOperatorWorkspaceFile(root, relPath, "preview");
      const truncated = file.bytes.length < file.sizeBytes;
      const content = decodeWorkspaceText(file.bytes, truncated);
      return { relPath, sizeBytes: file.sizeBytes, isBinary: content === null, content, truncated };
    },
    download: (rawPath: string) => {
      const { root, relPath } = allowedPath(rawPath, "read");
      return readOperatorWorkspaceFile(root, relPath, "download");
    },
    upload: async (rawPath: string, body: ReadableStream<Uint8Array>, now: number, confirmation?: string) => {
      const { root, relPath } = allowedPath(rawPath, "write");
      const result = await uploadOperatorWorkspaceFile(root, relPath, body, confirmation, () => { allowedPath(rawPath, "write"); });
      writeAuditEvent(db, { entityType: "workspace_file", entityId: scopeId, eventKey: randomUUID(), eventType: "operator_workspace_file_uploaded",
        occurredAt: now, details: { principalId, ...result } });
      return result;
    },
  };
}
