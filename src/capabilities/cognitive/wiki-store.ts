import { classifyVaultPrivacy } from "../../governance/vault-privacy.ts";
import { createWikiIndex, topic } from "./wiki-index.ts";
import { formatLocalIsoTimestamp } from "../../governance/local-time.ts";
import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../../governance/canonical.ts";
import { createCognitiveStore, type CognitiveOwner, type WikiProposal } from "../../governance/cognitive-store.ts";
import { putLintFinding } from "../../governance/wiki-lint-proposals.ts";
import { createWikiRevisions, type CompileRequest, type WikiEvidence, type WikiRevision } from "../../governance/wiki-revisions.ts";
import { vaultPolicyRevision, vaultSourceAt } from "../../governance/vault-ledger.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { validateAndResolveWorkspacePath } from "../workspace/path-jail.ts";
import { listWorkspaceFiles, readWorkspaceFile, WorkspaceReadError } from "../workspace/reader.ts";
import type { createVaultWriter } from "./vault-writer.ts";
import { observeVaultFile } from "./vault-evidence.ts";

type File = ReturnType<typeof readWorkspaceFile>;

const directories = ["raw", "wiki", "briefings", "_conflicts"] as const;

function visiblePath(root: string, path: string, kind: "file" | "directory") {
  const result = validateAndResolveWorkspacePath(root, path, kind);
  if (!result.ok || !directories.some((directory) => directory === result.segments[0]) ||
      result.segments.some((segment) => segment.startsWith(".")) ||
      (kind === "file" && (result.segments.length < 2 || !/\.md$|^raw\/\d{4}-\d{2}\/[a-z0-9-]+\/(?:meta|critique)\.json$/i.test(result.normalizedRelPath)))) {
    throw new WorkspaceReadError("vault_path_forbidden");
  }
  return result.normalizedRelPath;
}

export function extractWikilinks(content: string): string[] {
  return [...new Set([...content.matchAll(/\[\[([^\][\n|#]{1,100})(?:#[^\]\n]*)?(?:\|[^\]\n]*)?\]\]/gu)]
    .map((match) => match[1]!.trim()))].filter(Boolean);
}

export function unifiedDiff(path: string, before: string | null, after: string): string {
  const asLines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  const previous = asLines(before ?? "");
  const next = asLines(after);
  if (before === after) return "";
  let prefix = 0;
  while (prefix < Math.min(previous.length, next.length) && previous[prefix] === next[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(previous.length, next.length) - prefix &&
      previous[previous.length - suffix - 1] === next[next.length - suffix - 1]) suffix++;
  const start = Math.max(0, prefix - 3);
  const oldEnd = previous.length - Math.max(0, suffix - 3);
  const newEnd = next.length - Math.max(0, suffix - 3);
  const emit = (marker: string, lines: string[]) => lines.map((line) => marker + line +
    (line.endsWith("\n") ? "" : "\n\\ No newline at end of file\n")).join("");
  const range = (end: number) => String(start + Number(end > start)) + "," + String(end - start);
  return "--- " + (before === null ? "/dev/null" : "a/" + path) + "\n+++ b/" + path + "\n@@ -" +
    range(oldEnd) + " +" + range(newEnd) + " @@\n" + emit(" ", previous.slice(start, prefix)) +
    emit("-", previous.slice(prefix, previous.length - suffix)) + emit("+", next.slice(prefix, next.length - suffix)) +
    emit(" ", next.slice(next.length - suffix, newEnd));
}

export function createWikiStore(options: {
  db: DatabaseSync; owner: CognitiveOwner; root: string; writer: ReturnType<typeof createVaultWriter>;
  zone?: string; guard: (text: string) => void; mayDisclose: (content: string, file?: File) => boolean;
  disclosure?: {
    include: (path: string) => void;
    record: (kind: "proposal", path: string, digest: string, only?: readonly string[]) => void;
    attach: (proposalId: string, file: File) => void;
    publicationSources?: (id: string, digest: string, target: string, expectedSource?: string, local?: boolean) => boolean;
  };
}) {
  const { db, owner, root, writer, guard, mayDisclose } = options;
  const store = createCognitiveStore(db);
  const wikiIndex = createWikiIndex(options);
  const read = (path: string) => {
    guard(path);
    const file = readWorkspaceFile(root, visiblePath(root, path, "file"));
    guard(file.content);
    if (options.disclosure && file.relPath.endsWith(".md")) observeVaultFile(db, owner, root, file);
    return file;
  };
  const optional = (path: string) => {
    try { return read(path); }
    catch (error) {
      if (error instanceof WorkspaceReadError && error.code === "workspace_file_missing") return null;
      throw error;
    }
  };
  const tree = (selected?: typeof directories[number]) => (selected ? [selected] : directories).flatMap((directory) =>
    listWorkspaceFiles(root, { directory, skipUnavailable: true,
      mayWalk: (path) => !path.split("/").some((segment) => segment.startsWith(".")),
      mayRead: (path) => {
        try { guard(path); visiblePath(root, path, "file"); return true; }
        catch { return false; }
      },
    }));
  const allowedForModel = (content: string, file?: File) =>
    mayDisclose(content, file) && scanMemoryText(content, { capacityChars: 256 * 1024 }).clean;
  // No versioned per-line attribution exists for the editable index.
  const indexText = () => "";
  const topicSnapshot = (path: string) => {
    if (!topic.test(path)) throw new Error("wiki_target_invalid");
    const file = optional(path);
    if (file && (!allowedForModel(file.content, file) || file.content.length > 16_000)) throw new Error("wiki_target_unavailable");
    if (file) options.disclosure?.include(file.relPath);
    return file;
  };
  const writeMetadata = (path: string, next: string, base: string | null, beforePublish?: () => void) => {
    if (writer.write({ relPath: path, content: next, expectedBaseSha256: base, beforePublish }).outcome !== "WRITTEN") {
      throw new Error("wiki_metadata_conflict");
    }
  };
  function prepare(origin: string, path: string, base: ReturnType<typeof topicSnapshot>, content: string, summary: string,
    originKind: WikiProposal["origin_kind"] = "ingest") {
    const relative = visiblePath(root, path, "file");
    const allowedTarget = topic.test(relative) || (originKind === "lint" && relative === "wiki/index.md");
    if (!allowedTarget || content.length > 24_000 || !content.trim() ||
        !summary.trim() || summary.length > 240 || /[\r\n]/u.test(summary)) throw new Error("wiki_proposal_invalid");
    guard(content + "\n" + summary);
    if (!scanMemoryText(content, { capacityChars: 256 * 1024 }).clean || (!base && !allowedForModel(content)) || !allowedForModel(summary)) throw new Error("wiki_proposal_scan_blocked");
    const links = extractWikilinks(content);
    const previous = new Set(extractWikilinks(base?.content ?? ""));
    for (const link of links) {
      if (previous.has(link)) continue;
      if (link === path.slice(12, -3)) continue;
      const target = link.startsWith("wiki/topics/") ? link : "wiki/topics/" + link;
      const relative = target.endsWith(".md") ? target : target + ".md";
      if (!topic.test(relative) || !optional(relative)) throw new Error("wiki_proposal_wikilink_invalid");
    }
    const diff = unifiedDiff(path, base?.content ?? null, content);
    return { origin_kind: originKind, origin_id: origin, target_rel_path: relative,
      base_content_sha256: base?.contentDigest ?? null, proposed_content: content, unified_diff: diff,
      wikilinks_json: JSON.stringify(links), index_summary: summary };
  }
  function lintAuthority(proposal: WikiProposal) {
    return sha256Hex(JSON.stringify([proposal.origin_id, proposal.target_rel_path, proposal.base_content_sha256,
      sha256Hex(proposal.proposed_content), vaultPolicyRevision(db, owner)]));
  }
  function currentLint(proposal: WikiProposal) {
    const id = proposal.proposal_id;
    return vaultSourceAt(db, owner, "authority:" + id, "proposal")?.digest === lintAuthority(proposal) &&
      options.disclosure?.publicationSources?.(id, sha256Hex(proposal.proposed_content), proposal.target_rel_path) === true;
  }
  function finishMetadata(proposal: WikiProposal, beforePublish?: () => void) {
    const { target_rel_path: path, proposed_content: content, proposal_id: id } = proposal;
    beforePublish?.();
    const published = readWorkspaceFile(root, path);
    if (published.contentDigest !== sha256Hex(content)) throw new Error("wiki_metadata_conflict");
    options.disclosure?.attach(id, published);
    const name = path.slice(12, -3);
    const index = optional("wiki/index.md");
    const linePrefix = "- [[" + name + "]] ";
    const lines = (index?.content ?? "# Wiki index\n").trimEnd().split("\n");
    const nextIndex = [...lines.filter((line) => !line.startsWith(linePrefix)), linePrefix + proposal.index_summary].join("\n") + "\n";
    if (proposal.origin_kind === "ingest" && nextIndex !== index?.content) writeMetadata("wiki/index.md", nextIndex, index?.contentDigest ?? null, beforePublish);
    const log = optional("wiki/log.md");
    const logContent = log?.content ?? "# Wiki log\n";
    const stamp = " (" + id + ")";
    if (!logContent.split("\n").some((line) => line.endsWith(stamp))) {
      const source = store.getItem(owner, proposal.origin_id)?.raw_rel_path ?? proposal.origin_id;
      const entry = "- " + formatLocalIsoTimestamp(new Date(), options.zone) + " " + source + " → [[" + name + "]]" + stamp + "\n";
      writeMetadata("wiki/log.md", logContent + (logContent.endsWith("\n") ? "" : "\n") + entry, log?.contentDigest ?? null, beforePublish);
    }
    wikiIndex.reconcile(path);
  }
  return {
    read, optional, tree, indexText, topicSnapshot, allowedForModel,
    include: (path: string) => options.disclosure?.include(path),
    titledTree(selected?: typeof directories[number]) {
      return tree(selected).map((file) => {
        if (!file.relPath.endsWith(".md")) return file;
        try {
          const content = read(file.relPath).content;
          const title = content.match(/^#\s+([^\r\n]+)/mu)?.[1]?.trim().slice(0, 200);
          return { ...file, title, privacy: classifyVaultPrivacy(content) };
        } catch { return file; }
      });
    },
    ...wikiIndex,
    retrieveRelatedWikiPages(query: string, topK = 5) {
      return wikiIndex.search(query, topK, "related").hits.map(({ path, title, text, basis, span, coverage, headingPath }) => {
        options.disclosure?.include(path);
        return { path, title, excerpt: text, basis, span, coverage, headingPath };
      });
    },
    propose(origin: string, path: string, base: ReturnType<typeof topicSnapshot>, content: string, summary: string,
      originKind: WikiProposal["origin_kind"] = "ingest", sources?: readonly string[]) {
      // No ID-only ingest proposal can enter the writable path.
      if (originKind !== "lint") throw new Error("wiki_review_required");
      const input = prepare(origin, path, base, content, summary, originKind);
      if (!input.unified_diff) return null;
      const disclosure = options.disclosure;
      if (!disclosure) throw new Error("wiki_revision_stale");
      return putLintFinding(db, owner, input, currentLint, row => {
        disclosure.record("proposal", row.proposal_id, sha256Hex(content), sources);
        disclosure.record("proposal", "authority:" + row.proposal_id, lintAuthority(row), sources);
      });
    },
    proposeRevision(origin: string, path: string, base: ReturnType<typeof topicSnapshot>, content: string, summary: string,
      evidence: WikiEvidence, policy: string, approvable: boolean, request?: CompileRequest, replaces?: string) {
      const input = prepare(origin, path, base, content, summary);
      if (policy !== vaultPolicyRevision(db, owner)) throw new Error("wiki_revision_stale");
      const fresh = optional(path);
      if ((fresh?.contentDigest ?? null) !== input.base_content_sha256) throw new Error("wiki_revision_stale");
      const revisions = createWikiRevisions(db);
      const disclosure = options.disclosure;
      if (!disclosure) throw new Error("wiki_revision_stale");
      return revisions.put(owner, input, evidence, policy, approvable && input.unified_diff ? "PENDING" : "NEEDS_REVIEW",
        row => disclosure.record("proposal", row.proposal_id, row.candidate_sha256), request, replaces);
    },
    locallyVisible(proposal: WikiProposal) {
      try {
        guard(proposal.target_rel_path + "\n" + proposal.index_summary + "\n" + proposal.unified_diff);
        if (!scanMemoryText(proposal.proposed_content, { capacityChars: 256 * 1024 }).clean) return false;
        const revision = createWikiRevisions(db).get(owner, proposal.proposal_id);
        if (!revision) {
          // Legacy history has no ledger binding. A modern lint result, however,
          // can contain material from another page that is no longer readable.
          if (proposal.origin_kind !== "lint" ||
              !vaultSourceAt(db, owner, "authority:" + proposal.proposal_id, "proposal")) return true;
          return options.disclosure?.publicationSources?.(proposal.proposal_id, sha256Hex(proposal.proposed_content),
            proposal.target_rel_path, undefined, true) === true;
        }
        const source = createWikiRevisions(db).evidence(owner, proposal.proposal_id)?.snapshots
          .find(s => s.basis === "archived_body");
        if (!source || !options.disclosure?.publicationSources?.(proposal.proposal_id,
            sha256Hex(proposal.proposed_content), proposal.target_rel_path, source.versionId, true)) return false;
        // Do not observe an interrupted publication before recovery attaches its parents.
        if (revision.status !== "WRITING") {
          const target = optional(proposal.target_rel_path);
          if (target && !scanMemoryText(target.content, { capacityChars: 256 * 1024 }).clean) return false;
        }
        return true;
      } catch { return false; }
    },
    publishRevision(proposal: WikiRevision, alreadyWritten: boolean, beforePublish: (published: boolean) => void) {
      const r = createWikiRevisions(db);
      const { target_rel_path: path, proposed_content: content, base_content_sha256: base } = proposal;
      const check = (published: boolean) => {
        if (!topic.test(path) || r.get(owner, proposal.proposal_id)?.status !== "WRITING" ||
            !r.verify(owner, proposal.proposal_id)) throw new Error("wiki_revision_stale");
        beforePublish(published);
      };
      guard(content);
      check(alreadyWritten);
      if (!alreadyWritten) {
        const write = writer.write({ relPath: path, content, expectedBaseSha256: base, beforePublish: () => check(false) });
        if (write.outcome === "CONFLICT_SAVED") return write.conflictRelPath;
      }
      finishMetadata(proposal, () => check(true));
      return null;
    },
    applyWikiProposal(id: string) {
      const proposal = store.getProposal(owner, id);
      if (!proposal || proposal.status !== "PENDING") return proposal;
      if (proposal.origin_kind !== "lint") throw new Error("wiki_review_required");
      const { target_rel_path: path, proposed_content: content, base_content_sha256: base } = proposal;
      const indexOnly = proposal.origin_kind === "lint" && path === "wiki/index.md";
      if (!topic.test(path) && !indexOnly) throw new Error("wiki_target_invalid");
      const beforePublish = (published = false) => {
        const actual = published ? null : optional(path);
        if (actual && !allowedForModel(actual.content, indexOnly ? undefined : actual)) throw new Error("wiki_revision_stale");
        if (!currentLint(proposal)) throw new Error("wiki_revision_stale");
      };
      beforePublish();
      guard(content);
      const current = optional(path);
      if (current?.contentDigest !== sha256Hex(content)) {
        const result = writer.write({ relPath: path, content, expectedBaseSha256: base, beforePublish });
        if (result.outcome === "CONFLICT_SAVED") {
          store.decideProposal(owner, id, "CONFLICT_SAVED", result.conflictRelPath);
          return store.getProposal(owner, id);
        }
      }
      if (indexOnly) {
        store.decideProposal(owner, id, "APPLIED");
        return store.getProposal(owner, id);
      }
      finishMetadata(proposal, () => beforePublish(true));
      store.decideProposal(owner, id, "APPLIED");
      return store.getProposal(owner, id);
    },
  };
}
