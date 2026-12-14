import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../../governance/canonical.ts";
import { createCognitiveStore, type CognitiveOwner } from "../../governance/cognitive-store.ts";
import { vaultGrantId, type VaultDestination } from "../../governance/policy.ts";
import type { ResearchSnapshot } from "../../governance/research.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { isVaultRootRule } from "../workspace/path-jail.ts";
import { readWorkspaceFile } from "../workspace/reader.ts";
import { observeVaultFile, verifyVaultParents } from "./vault-evidence.ts";
import { topic } from "./wiki-index.ts";

const blocked = (): never => { throw new Error("research_evidence_blocked"); };

type Context = {
  db: DatabaseSync; owner: CognitiveOwner; root: string;
  guard: (text: string) => void; now: () => number;
};

// No search across an implicit Vault. Resolve exactly one operator-selected
// source, including the archive's immutable body, and re-open all dependencies.
// The caller must bind the current host profile and destination before sending.
export function readResearchSource(ctx: Context, kind: "item" | "wiki", id: string,
  supplementary = false, destination?: VaultDestination): ResearchSnapshot {
  const { db, owner, root, guard } = ctx;
  try {
    if (typeof id !== "string" || !id.trim() || id.length > 256 || !scanMemoryText(id).clean) return blocked();
    guard(id);
    const item = kind === "item" ? createCognitiveStore(db).getItem(owner, id) : null;
    if (kind === "wiki" ? !topic.test(id) : kind !== "item" || supplementary || !item?.raw_rel_path ||
        !/^raw\/\d{4}-\d{2}\/[a-z0-9-]+$/u.test(item.raw_rel_path)) return blocked();
    const path = item ? item.raw_rel_path + "/source.md" : id;
    const file = readWorkspaceFile(root, path);
    if (file.relPath !== path) return blocked();
    const version = observeVaultFile(db, owner, root, file);
    function authorized(doc: typeof file, current: typeof version) {
      guard(doc.relPath);
      guard(doc.content);
      if (!isVaultRootRule(doc.relPath.split("/"), "file") || !scanMemoryText(doc.relPath).clean ||
          !scanMemoryText(doc.content, { capacityChars: 256 * 1024 }).clean) return false;
      if (!destination || current.restriction === "normal") return true;
      return current.restriction === "private" && Boolean(vaultGrantId(db, {
        ...destination, ...owner, purpose: "cognitive", relPath: doc.relPath,
        digest: doc.contentDigest, versionId: current.versionId,
      }));
    }
    if (!authorized(file, version) || !verifyVaultParents(db, owner, root, version, authorized)) return blocked();

    // TextDecoder strips the leading UTF-8 BOM. C3 offsets refer to the
    // original byte sequence, without converting CRLF or normalizing text.
    let content = file.sizeBytes === Buffer.byteLength(file.content) ? file.content : "\uFEFF" + file.content;
    if (sha256Hex(content) !== version.digest) return blocked();
    let coverage: ResearchSnapshot["coverage"] = "complete";
    if (item) {
      const match = /^---\n[\s\S]*?\n---\n\n([\s\S]*)\n$/u.exec(content);
      if (!match || !item.fetched_at || !item.content_sha256 || sha256Hex(match[1]!) !== item.content_sha256 ||
          item.error_code === "cognitive_injection_quarantined") return blocked();
      const warnings = JSON.parse(item.injection_warnings_json) as unknown;
      if (!Array.isArray(warnings) || warnings.some(w => w !== "capacity_overflow" &&
          !(w === "hidden_html_or_comment" && item.source_kind !== "grok_briefing"))) return blocked();
      content = match[1]!;
      coverage = warnings.includes("capacity_overflow") ? "truncated" : item.canonical_url ? "extracted" : "complete";
    }
    if (!content.trim()) return blocked();
    const { sourceId, versionId, restriction, parents } = version;
    const contentSha256 = sha256Hex(content);
    return {
      source: { kind, id, sourceId, versionId, contentSha256, ...(supplementary ? { supplementary } : {}) },
      sourceId, versionId, contentSha256, content, restriction, parents, coverage,
      basis: item ? "archived_body" : "wiki_file", kind: item?.source_kind ?? "wiki",
      capturedAt: item?.fetched_at ?? ctx.now(),
    };
  } catch { return blocked(); }
}
