import { managedFiles, ordinaryPath } from "../capabilities/workspace/managed-files.ts";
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
import { observeVaultFile, verifyVaultParents } from "../capabilities/cognitive/vault-evidence.ts";
import { classifyVaultPrivacy } from "../governance/vault-privacy.ts";
import { rotateVaultBinding, vaultPolicyRevision } from "../governance/vault-ledger.ts";
import { grantSourceRead, vaultGrantId, type VaultDestination, recordConversationSource,
  registerWorkspaceAuthority, revokeSourceReadGrant } from "../governance/policy.ts";
import { scanMemoryText } from "../governance/scanner.ts";

// A colon keeps this namespace distinct from every valid legacy relative path.
export const VAULT_TOOL_PREFIX = "vault:";

export function requiresVaultConsent(content: string): boolean {
  return classifyVaultPrivacy(content) !== "normal";
}

type Owner = { principalId: string; scopeId: string };
type Destination = { provider: string; modelId: string; baseUrl: string; slotName: string; outboundAuthorized: boolean };

export function createVaultWorkspace(input: {
  preferences: () => Pick<OperatorPreferences, "trustProfile" | "vaultRoot">;
  dataDir: string;
  owner: Owner;
  legacyRoot: () => string | undefined;
  markers?: () => SlotMarkerSpec[];
}) {
  function managedRoot(root:string) {
    const {vaultRoot,trustProfile} = input.preferences();
    return trustProfile==="standard" && ordinaryPath(root.split(path.sep).join("/")) &&
      validateVaultRoot(root,input.dataDir)===root &&
      (!vaultRoot || (!pathWithin(vaultRoot,root) && !pathWithin(root,vaultRoot)));
  }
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
      const id = sha256Hex(JSON.stringify([root, String(dev), String(ino), String(birthtimeNs)]));
      rotateVaultBinding(db, owner.principalId, owner.scopeId, id);
      return { root, id, trustProfile };
    } catch { throw new WorkspaceReadError("workspace_read_denied"); }
  }

  function safePath(root: string, relative: string, target: "file" | "directory" = "file") {
    const result = validateAndResolveWorkspacePath(root, relative, target);
    if (!result.ok || !isVaultRootRule(result.segments, target)) throw new WorkspaceReadError("workspace_path_forbidden");
    return result.normalizedRelPath;
  }

  function read(db: DatabaseSync, owner: Owner, active: ReturnType<typeof binding>, relative: string,
    markers: SlotMarkerSpec[] = []) {
    const file = readWorkspaceFile(active.root, safePath(active.root, relative));
    const allMarkers = markers.concat(input.markers?.() ?? []);
    if (!scanMemoryText(file.content, { capacityChars: 256 * 1024 }).clean ||
        !scanMemoryText(file.relPath).clean || scanBufferInMemory(JSON.stringify(file), allMarkers).totalForbiddenHits) {
      throw new WorkspaceReadError("vault_content_scan_blocked");
    }
    const identity = { principalId: owner.principalId, scopeId: owner.scopeId, vaultBinding: active.id };
    const version = observeVaultFile(db, identity, active.root, file);
    function check(destination?: VaultDestination) {
      const grants: string[] = [];
      const allowed = (document: typeof file, source: typeof version) => {
        if (scanBufferInMemory(JSON.stringify(document), allMarkers).totalForbiddenHits) return false;
        if (!destination) return true;
        if (source.restriction === "normal" && active.trustProfile === "standard") return true;
        if (source.restriction !== "normal" && source.restriction !== "private") return false;
        const grant = vaultGrantId(db, { ...identity, ...destination, purpose: "conversation",
          relPath: document.relPath, versionId: source.versionId, digest: document.contentDigest });
        if (!grant) return false;
        grants.push(grant);
        return true;
      };
      return allowed(file, version) && verifyVaultParents(db, identity, active.root, version, allowed) ? grants : null;
    }
    return { file, version, identity, check };
  }

  function discloseFile(db: DatabaseSync, auth: Owner & { conversationId: string; runtimeEpoch: string },
    active: ReturnType<typeof binding>, path: string, destination: VaultDestination, now: number, markers?: SlotMarkerSpec[]) {
    const { file, version, check } = read(db, auth, active, path, markers);
    const grantIds = check(destination);
    if (!grantIds) return null;
    const relPath = VAULT_TOOL_PREFIX + file.relPath;
    recordConversationSource(db, { ...auth, sourceType: "vault_read", sourceId: relPath, title: relPath,
      versionRef: version.versionId, contentDigest: file.contentDigest, now, metadata: { vaultBinding: active.id, grantIds } });
    return { ...file, relPath };
  }

  function synchronizeBinding(db: DatabaseSync) {
    try { binding(db, input.owner); }
    catch { rotateVaultBinding(db, input.owner.principalId, input.owner.scopeId, null); }
  }

  function list(root: string, directory?: string, matches?: (name: string) => boolean) {
    const permits = (relative: string, target: "file" | "directory") => {
      try { return Boolean(safePath(root, relative, target)); } catch { return false; }
    };
    const directories = directory === undefined ? VAULT_READ_DIRECTORIES : [safePath(root, directory, "directory")];
    return directories.flatMap((directory) => listWorkspaceFiles(root, { directory, skipUnavailable: true,
      mayRead: (relative) => (!matches || matches(relative)) && permits(relative, "file"), mayWalk: (relative) => permits(relative, "directory") }));
  }

  return {
    configured: () => Boolean(input.preferences().vaultRoot),
    binding, synchronizeBinding,
    excludesLegacy, managedRoot,
    writer(db: DatabaseSync, owner: Owner, zone?: string) {
      return createVaultWriter({ dataDir: input.dataDir, zone, activeRoot: () => {
        const active = binding(db, owner);
        if (active.trustProfile !== "standard") throw new WorkspaceReadError("vault_standard_required");
        return active.root;
      }, auditDenial: (code, reasons) => auditVaultDenial(db, owner, code, reasons) });
    },
    attach(db: DatabaseSync) {
      synchronizeBinding(db);
      registerWorkspaceAuthority(db, {
        validateManagedFile(root,binding,src) {
          try {
            const file = managedFiles(root,binding,(input.markers?.() ?? []).map(m=>m.marker));
            return file.verify(src.source_id,src.version_ref)===src.content_digest;
          } catch { return false; }
        },
        validateDirectory(root,pin) {
          return managedRoot(root) && (pin.future || managedFiles(root,"snapshot",
            (input.markers?.() ?? []).map(m=>m.marker)).snapshot()===pin.version);
        },
        ordinaryProject(fields) {
          return input.preferences().trustProfile === "standard" && fields.every(text =>
            classifyVaultPrivacy(text) === "normal" && scanMemoryText(text).clean &&
            !scanBufferInMemory(text, input.markers?.() ?? []).totalForbiddenHits);
        },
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
        recordVaultReference(auth, path) {
          try { return Boolean(discloseFile(db, auth, binding(db, auth), path, auth, auth.now)); }
          catch { return false; }
        },
        vaultAuthorityGrants(source, owner, destination) {
          try {
            const active = binding(db, owner);
            const meta = JSON.parse(source.metadata_json) as { vaultBinding?: string; grantIds?: string[] };
            if (source.principal_id !== owner.principalId || meta.vaultBinding !== active.id ||
                !Array.isArray(meta.grantIds) || !source.source_id.startsWith(VAULT_TOOL_PREFIX)) return null;
            const current = read(db, owner, active, source.source_id.slice(VAULT_TOOL_PREFIX.length));
            if (current.version.versionId !== source.version_ref || current.file.contentDigest !== source.content_digest) return null;
            if (destination && meta.grantIds.some((id) => !db.prepare(
              "SELECT 1 FROM model_disclosure_grants WHERE grant_id=? AND revoked_at IS NULL").get(id))) return null;
            const checked = current.check(destination);
            if (!checked) return null;
            return [...new Set([...meta.grantIds, ...checked])].sort();
          } catch { return null; }
        },
      });
    },
    disclosureFile(db: DatabaseSync, owner: Owner, toolPath: string, markers: SlotMarkerSpec[] = []) {
      if (!toolPath.startsWith(VAULT_TOOL_PREFIX)) return null;
      try {
        const active = binding(db, owner);
        const { file, version, identity, check } = read(db, owner, active, toolPath.slice(VAULT_TOOL_PREFIX.length), markers);
        if (!check()) return null;
        return { binding: active.id, contentDigest: file.contentDigest, versionId: version.versionId,
          policyRevision: vaultPolicyRevision(db, identity), trustProfile: active.trustProfile,
          forbidden: version.restriction === "unknown" || version.restriction === "local-only",
          automatic: active.trustProfile === "standard" && version.restriction === "normal" };
      } catch { return null; }
    },
    disclosurePaths(db: DatabaseSync, owner: Owner) {
      try { return list(binding(db, owner).root).map((file) => VAULT_TOOL_PREFIX + file.relPath); }
      catch { return []; }
    },
    execute(db: DatabaseSync, auth: Owner & { conversationId: string; runtimeEpoch: string }, args: {
      toolPath: string; listing: boolean; destination?: Destination; markers: SlotMarkerSpec[]; now: number;
      nameContains?: string; afterPath?: string;
    }) {
      const active = binding(db, auth);
      if (!args.toolPath.startsWith(VAULT_TOOL_PREFIX)) throw new WorkspaceReadError("workspace_path_forbidden");
      const relative = args.toolPath.slice(VAULT_TOOL_PREFIX.length) || undefined;
      const destination = args.destination;
      const unavailable = { denied: true, text: JSON.stringify({ code: "workspace_disclosure_required" }) };
      if (!destination?.outboundAuthorized) return unavailable;
      // Directory metadata is itself a disclosure. Track each visible entry
      // so later sends, descendants and retries have to pass the same checks.
      const disclose = (path: string) => discloseFile(db, auth, active, path, destination, args.now, args.markers);
      try {
        // Only returned names enter the conversation's disclosure history.
        // Never count or expose skipped entries, including inaccessible files.
        const page = () => {
          const rows = [];
          const needle = args.nameContains?.trim().normalize("NFC").toLowerCase();
          const paths = list(active.root, relative, name =>
            (!args.afterPath || VAULT_TOOL_PREFIX + name > args.afterPath) &&
            (!needle || path.posix.basename(name).normalize("NFC").toLowerCase().includes(needle))
          ).map(entry => entry.relPath).sort();
          for (const name of paths) {
            try {
              const file = disclose(name);
              if (file) rows.push({ relPath: file.relPath, sizeBytes: file.sizeBytes, canSendToModel: true });
            } catch { continue; }
            if (rows.length === 8) break;
          }
          return rows;
        };
        const output = args.listing ? page() : relative && disclose(relative);
        if (!output) return unavailable;
        const text = JSON.stringify(output);
        return scanBufferInMemory(text, args.markers).totalForbiddenHits ? unavailable : { text, denied: undefined };
      } catch { return unavailable; }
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
