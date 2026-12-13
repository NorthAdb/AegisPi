import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../../governance/canonical.ts";
import type { CognitiveItem, CognitiveOwner } from "../../governance/cognitive-store.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { classifyVaultPrivacy, type VaultPrivacy } from "../../governance/vault-privacy.ts";
import { observeVaultSource, vaultSourceAt, vaultVersion } from "../../governance/vault-ledger.ts";
import { readWorkspaceFile, workspaceFileIdentity } from "../workspace/reader.ts";
import { archiveMetadata } from "./capture.ts";

type File = ReturnType<typeof readWorkspaceFile>;
type Version = ReturnType<typeof observeVaultSource>;

// Old generated headers carry only a Boolean. Accept a classification only
// after reproducing the header and companion from the original host row.
function archivePrivacy(db: DatabaseSync, owner: CognitiveOwner, root: string, file: File): VaultPrivacy {
  const folder = path.posix.dirname(file.relPath);
  const item = db.prepare("SELECT * FROM cognitive_items WHERE principal_id=? AND scope_id=? AND vault_binding=? AND raw_rel_path=?")
    .get(owner.principalId, owner.scopeId, owner.vaultBinding, folder) as CognitiveItem | undefined;
  if (!item?.content_sha256 || !item.fetched_at || file.relPath !== folder + "/source.md") return "unknown";
  const companion = readWorkspaceFile(root, folder + "/meta.json");
  const { sensitive, fetchedAt } = JSON.parse(companion.content);
  if (typeof sensitive !== "boolean" || typeof fetchedAt !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/u.test(fetchedAt) ||
      Date.parse(fetchedAt) !== Math.floor(item.fetched_at / 1000) * 1000) return "unknown";
  const { header, meta } = archiveMetadata(item, sensitive, fetchedAt.slice(-6));
  if (sha256Hex(meta) !== companion.contentDigest || !file.content.startsWith(header) || !file.content.endsWith("\n")) return "unknown";
  const body = file.content.slice(header.length, -1);
  if (sha256Hex(body) !== item.content_sha256 || sha256Hex(file.content) !== file.contentDigest) return "unknown";
  const privacy = classifyVaultPrivacy(body);
  return sensitive && privacy === "normal" ? "unknown" : privacy;
}

export function observeVaultFile(db: DatabaseSync, owner: CognitiveOwner, root: string, file: File, parents?: string[]) {
  const { relPath, contentDigest: digest } = file;
  const fileId = workspaceFileIdentity(file);
  let restriction = classifyVaultPrivacy(file.content);
  if (/^raw\//iu.test(relPath)) {
    try { restriction = archivePrivacy(db, owner, root, file); }
    catch { restriction = "unknown"; }
  } else if (/^wiki\/(?:index|log)\.md$|^briefings\//iu.test(relPath)) {
    // A composite text cannot be released safely without every input version.
    restriction = "unknown";
  } else if (!parents && !vaultSourceAt(db, owner, relPath)?.parents.length &&
      db.prepare("SELECT 1 FROM wiki_all_proposals WHERE principal_id=? AND scope_id=? AND vault_binding=? AND target_rel_path=? AND (status='APPLIED' OR proposed_content=?) LIMIT 1")
        .get(owner.principalId, owner.scopeId, owner.vaultBinding, relPath, file.content)) {
    // v19 proposal, or interrupted publication before recording its lineage.
    restriction = "unknown";
  }
  return observeVaultSource(db, owner, { path: relPath, digest, restriction, fileId, parents });
}

// The binding and current document are checked by the caller. Parent IDs
// refer to immutable versions, never just to a matching filename or digest.
export function verifyVaultParents(db: DatabaseSync, owner: CognitiveOwner, root: string, version: Pick<Version, "parents">,
  maySend: (file: File, version: Version) => boolean): boolean {
  const visited = new Set<string>();
  const active = new Set<string>();
  function visit(id: string): boolean {
    if (active.has(id) || active.size >= 64) return false;
    if (visited.has(id)) return true;
    const parent = vaultVersion(db, owner, id);
    if (!parent?.current || parent.kind !== "file") return false;
    const file = readWorkspaceFile(root, parent.path);
    const current = observeVaultFile(db, owner, root, file);
    if (current.versionId !== id || file.contentDigest !== parent.digest ||
        !scanMemoryText(file.content, { capacityChars: 256 * 1024 }).clean || !maySend(file, current)) return false;
    active.add(id);
    if (!current.parents.every(visit)) return false;
    active.delete(id);
    visited.add(id);
    return true;
  }
  try { return version.parents.every(visit); } catch { return false; }
}
