import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { createVaultWriter } from "../capabilities/cognitive/vault-writer.ts";
import { isVaultRootRule, pathWithin, validateAndResolveWorkspacePath, validateVaultRoot, VAULT_READ_DIRECTORIES } from "../capabilities/workspace/path-jail.ts";
import { listWorkspaceFiles, readWorkspaceFile, WorkspaceReadError } from "../capabilities/workspace/reader.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import { sha256Hex } from "../governance/canonical.ts";
import { writeAuditEvent } from "../governance/db.ts";
import { scanBufferInMemory, type SlotMarkerSpec } from "../governance/leak-scanner.ts";
import type { OperatorPreferences } from "../governance/operator-settings.ts";
import { grantSourceRead, listDestinationDisclosureGrants, matchesVaultDisclosureGrant, recordConversationSource,
  registerWorkspaceAuthority, revokeSourceReadGrant } from "../governance/policy.ts";
import { scanMemoryText } from "../governance/scanner.ts";

// A colon keeps this namespace distinct from every valid legacy relative path.
export const VAULT_TOOL_PREFIX = "vault:";

// Obsidian properties use a YAML mapping. Treat unfamiliar syntax as requiring
// consent, including indirect properties via YAML tags, merges or aliases.
export function requiresVaultConsent(content: string): boolean {
  const lines = content.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const start = lines.findIndex((line) => line.trim() !== "");
  if (start === -1 || !/^---(?:\s|$)/.test(lines[start]!.trimStart())) return false;
  if (!/^---\s*(?:#.*)?$/.test(lines[start]!)) return true;
  let propertySeen = false;
  let propertyKey = "";
  for (const line of lines.slice(start + 1)) {
    if (/^(?:---|\.\.\.)\s*(?:#.*)?$/.test(line)) return false;
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    if (propertySeen && /^ +\S/.test(line)) {
      if (propertyKey === "tags" && /\b(?:local-only|sensitive)\b/iu.test(line)) return true;
      continue;
    }
    const property = /^([\w-]+|"[\w-]+"|'[\w-]+')\s*:(?:\s+(.*)|\s*)$/.exec(line);
    if (!property) return true;
    propertySeen = true;
    const key = property[1]!.replace(/["']/g, "").toLowerCase();
    propertyKey = key;
    const scalar = (property[2] ?? "").trim();
    if ((key === "tags" && /\b(?:local-only|sensitive)\b/iu.test(scalar)) ||
        (key === "local-only" && !/^false(?:\s+#.*)?$/iu.test(scalar))) return true;
    if (key === "sensitive" || key === "sensitivity") {
      const safe = key === "sensitive" ? ["false"] : ["public", "normal"];
      const value = /^(?:"([\w-]+)"|'([\w-]+)'|([\w-]+))(?:\s+#.*)?$/.exec(scalar);
      if (!value || !safe.includes((value[1] ?? value[2] ?? value[3]!).toLowerCase())) return true;
    }
  }
  return true;
}

type Owner = { principalId: string; scopeId: string };
type Destination = { provider: string; modelId: string; baseUrl: string; slotName: string; outboundAuthorized: boolean };

export function createVaultWorkspace(input: {
  preferences: () => Pick<OperatorPreferences, "trustProfile" | "vaultRoot">;
  dataDir: string;
  owner: Owner;
  legacyRoot: () => string | undefined;
}) {
  function excludesLegacy(target: string): boolean {
    const root = input.preferences().vaultRoot;
    return Boolean(root && pathWithin(root, target));
  }

  function binding(db: DatabaseSync, owner: Owner) {
    const { vaultRoot, trustProfile } = input.preferences();
    if (!vaultRoot || owner.principalId !== input.owner.principalId || owner.scopeId !== input.owner.scopeId ||
        !hasActiveScopeAccess(db, owner.scopeId, owner.principalId)) throw new WorkspaceReadError("workspace_read_denied");
    try {
      const root = validateVaultRoot(vaultRoot, input.dataDir);
      const { dev, ino, birthtimeNs } = lstatSync(root, { bigint: true });
      return { root, id: sha256Hex(JSON.stringify([root, String(dev), String(ino), String(birthtimeNs)])), trustProfile };
    } catch { throw new WorkspaceReadError("workspace_read_denied"); }
  }

  function safePath(root: string, relative: string, target: "file" | "directory" = "file") {
    const result = validateAndResolveWorkspacePath(root, relative, target);
    if (!result.ok || !isVaultRootRule(result.segments, target)) throw new WorkspaceReadError("workspace_path_forbidden");
    return result.normalizedRelPath;
  }

  function read(root: string, relative: string) {
    const file = readWorkspaceFile(root, safePath(root, relative));
    if (!scanMemoryText(file.content, { capacityChars: 256 * 1024 }).clean) throw new WorkspaceReadError("vault_content_scan_blocked");
    return { ...file, sensitive: requiresVaultConsent(file.content) };
  }

  function list(root: string, directory?: string) {
    const permits = (relative: string, target: "file" | "directory") => {
      try { return Boolean(safePath(root, relative, target)); } catch { return false; }
    };
    const directories = directory === undefined ? VAULT_READ_DIRECTORIES : [safePath(root, directory, "directory")];
    return directories.flatMap((directory) => listWorkspaceFiles(root, { directory, skipUnavailable: true,
      mayRead: (relative) => permits(relative, "file"), mayWalk: (relative) => permits(relative, "directory") }));
  }

  return {
    configured: () => Boolean(input.preferences().vaultRoot),
    binding,
    excludesLegacy,
    writer(db: DatabaseSync, owner: Owner, zone?: string) {
      return createVaultWriter({ dataDir: input.dataDir, zone, activeRoot: () => {
        const active = binding(db, owner);
        if (active.trustProfile !== "standard") throw new WorkspaceReadError("vault_standard_required");
        return active.root;
      }, auditDenial: (code, reasons) => auditVaultDenial(db, owner, code, reasons) });
    },
    attach(db: DatabaseSync) {
      registerWorkspaceAuthority(db, {
        canReadLegacy(source) {
          if (!input.preferences().vaultRoot) return true;
          const { operatorWorkspaceRoot } = JSON.parse(source.metadata_json) as { operatorWorkspaceRoot?: string };
          const root = operatorWorkspaceRoot ?? input.legacyRoot();
          const relative = source.source_id.slice("workspace:".length);
          if (!root || excludesLegacy(path.resolve(root, relative))) return false;
          // The legacy read path validated the name before recording it. Recheck it
          // here as a legacy root may have been replaced since the earlier read.
          try {
            const candidate = validateAndResolveWorkspacePath(root, relative);
            return candidate.ok && !excludesLegacy(candidate.absolutePath);
          } catch { return false; }
        },
        vaultDisclosure(source, owner) {
          try {
            const active = binding(db, owner);
            const metadata = JSON.parse(source.metadata_json) as { vaultBinding?: string; sensitive?: boolean };
            if (metadata.vaultBinding !== active.id || !source.source_id.startsWith(VAULT_TOOL_PREFIX)) return "denied";
            const file = read(active.root, source.source_id.slice(VAULT_TOOL_PREFIX.length));
            if (active.trustProfile === "standard" && !metadata.sensitive && !file.sensitive) return "unversioned";
            return file.contentDigest === source.content_digest ? "versioned" : "denied";
          } catch { return "denied"; }
        },
      });
    },
    disclosureFile(db: DatabaseSync, owner: Owner, toolPath: string) {
      if (!toolPath.startsWith(VAULT_TOOL_PREFIX)) return null;
      try {
        const active = binding(db, owner);
        const file = read(active.root, toolPath.slice(VAULT_TOOL_PREFIX.length));
        return { binding: active.id, contentDigest: file.contentDigest, automatic: active.trustProfile === "standard" && !file.sensitive };
      } catch { return null; }
    },
    disclosurePaths(db: DatabaseSync, owner: Owner) {
      try { return list(binding(db, owner).root).map((file) => VAULT_TOOL_PREFIX + file.relPath); }
      catch { return []; }
    },
    execute(db: DatabaseSync, auth: Owner & { conversationId: string; runtimeEpoch: string }, args: {
      toolPath: string; listing: boolean; destination?: Destination; markers: SlotMarkerSpec[]; now: number;
    }) {
      const active = binding(db, auth);
      if (!args.toolPath.startsWith(VAULT_TOOL_PREFIX)) throw new WorkspaceReadError("workspace_path_forbidden");
      const relative = args.toolPath.slice(VAULT_TOOL_PREFIX.length) || undefined;
      const destination = args.destination;
      const grants = destination?.outboundAuthorized ? listDestinationDisclosureGrants(db, { ...auth, ...destination }) : [];
      const canDisclose = (file: ReturnType<typeof read>) => Boolean(destination?.outboundAuthorized && (
        (active.trustProfile === "standard" && !file.sensitive) || grants.some((grant) =>
          matchesVaultDisclosureGrant(grant, VAULT_TOOL_PREFIX + file.relPath, file.contentDigest, active.id, destination))));
      if (args.listing) {
        const output = JSON.stringify(list(active.root, relative).flatMap((entry) => {
          try {
            const file = read(active.root, entry.relPath);
            return [{ relPath: VAULT_TOOL_PREFIX + file.relPath, sizeBytes: file.sizeBytes, canSendToModel: canDisclose(file) }];
          } catch { return []; }
        }));
        if (scanBufferInMemory(output, args.markers).totalForbiddenHits) throw new WorkspaceReadError("workspace_credential_content_blocked");
        return { text: output };
      }
      if (!relative) throw new WorkspaceReadError("workspace_read_denied");
      const file = read(active.root, relative);
      const { sensitive, ...document } = file;
      const relPath = VAULT_TOOL_PREFIX + document.relPath;
      const text = JSON.stringify({ ...document, relPath });
      if (scanBufferInMemory(text, args.markers).totalForbiddenHits) throw new WorkspaceReadError("workspace_credential_content_blocked");
      if (!canDisclose(file)) return { denied: true, text: JSON.stringify({ code: "workspace_disclosure_required", path: relPath }) };
      recordConversationSource(db, { ...auth, sourceType: "vault_read", sourceId: relPath, title: relPath,
        versionRef: file.contentDigest, contentDigest: file.contentDigest, now: args.now,
        metadata: { vaultBinding: active.id, sensitive } });
      return { text };
    },
  };
}

export function synchronizeWorkspaceGrants(db: DatabaseSync, owner: Owner, workspace: OperatorPreferences["workspace"],
  fallbackReadPaths: readonly string[] = []) {
  const now = Date.now();
  for (const [sourceType, operation, paths] of [
    ["workspace", "read", workspace === undefined ? fallbackReadPaths : workspace?.readPaths],
    ["workspace_write", "write", workspace?.writePaths],
  ] as const) {
    const constraints = { allowedRelPaths: paths ?? [], operatorWorkspaceRoot: workspace?.root };
    const rows = db.prepare(`SELECT grant_id, constraints_json FROM source_read_grants
      WHERE principal_id = ? AND scope_id = ? AND source_type = ? AND resource_id = 'workspace' AND revoked_at IS NULL`)
      .all(owner.principalId, owner.scopeId, sourceType);
    if (rows.length === 1 && rows[0]?.constraints_json === JSON.stringify(constraints)) continue;
    for (const row of rows) revokeSourceReadGrant(db, { grantId: String(row.grant_id), now, reason: "operator_workspace_changed" });
    if (paths?.length) grantSourceRead(db, { ...owner, sourceType, resourceId: "workspace", operations: [operation], constraints, now });
  }
}

function auditVaultDenial(db: DatabaseSync, owner: Owner, code: string, reasons?: readonly string[]) {
  writeAuditEvent(db, { entityType: "vault_file", entityId: owner.scopeId, eventKey: randomUUID(),
    eventType: "vault_write_denied", occurredAt: Date.now(), details: { principalId: owner.principalId, code, reasons } });
}
