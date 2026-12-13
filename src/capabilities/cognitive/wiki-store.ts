import { indexedTerms, wikiQuery } from "./wiki-terms.ts";
import { bestOccurrence } from "./archive-window.ts";
import { wikiWindow } from "./wiki-window.ts";
import { formatLocalIsoTimestamp } from "../../governance/local-time.ts";
import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../../governance/canonical.ts";
import { createCognitiveStore, type CognitiveOwner, type WikiProposal } from "../../governance/cognitive-store.ts";
import { withImmediateTx } from "../../governance/db.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { validateAndResolveWorkspacePath } from "../workspace/path-jail.ts";
import { listWorkspaceFiles, readWorkspaceFile, WorkspaceReadError } from "../workspace/reader.ts";
import type { createVaultWriter } from "./vault-writer.ts";
import { observeVaultFile } from "./vault-evidence.ts";

type File = ReturnType<typeof readWorkspaceFile>;

const directories = ["raw", "wiki", "briefings", "_conflicts"] as const;
const topic = /^wiki\/topics\/[^/\\]{1,100}\.md$/u;
const scopes = "principal_id=? AND scope_id=? AND vault_binding=?";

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
    record: (kind: "proposal", path: string, digest: string) => void;
    attach: (proposalId: string, file: File) => void;
  };
}) {
  const { db, owner, root, writer, guard, mayDisclose } = options;
  const store = createCognitiveStore(db);
  const ftsOwner = [owner.principalId, owner.scopeId, owner.vaultBinding] as const;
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
  const indexPage = (path: string, file: File) => {
    const { content } = file;
    if (!allowedForModel(content, file)) return;
    const title = content.match(/^#\s+([^\n]+)/mu)?.[1]?.slice(0, 200) ?? path.slice(12, -3);
    db.prepare("INSERT INTO wiki_pages_fts (principal_id,scope_id,vault_binding,rel_path,title,summary) VALUES (?,?,?,?,?,?)")
      .run(...ftsOwner, path, indexedTerms(title), indexedTerms(content));
    // The strict UTF-8 decoder consumes a leading signature. Scan the same
    // decoded text as the reader and map spans back to the original file.
    return { title, content, byteOffset: file.sizeBytes - Buffer.byteLength(content) };
  };
  const writeMetadata = (path: string, next: string, base: string | null) => {
    if (writer.write({ relPath: path, content: next, expectedBaseSha256: base }).outcome !== "WRITTEN") {
      throw new Error("wiki_metadata_conflict");
    }
  };
  return {
    read, optional, tree, indexText, topicSnapshot, allowedForModel,
    include: (path: string) => options.disclosure?.include(path),
    titledTree(selected?: typeof directories[number]) {
      return tree(selected).map((file) => {
        if (!file.relPath.endsWith(".md")) return file;
        try {
          const content = read(file.relPath).content;
          const title = content.match(/^#\s+([^\r\n]+)/mu)?.[1]?.trim().slice(0, 200);
          return { ...file, title };
        } catch { return file; }
      });
    },
    retrieveRelatedWikiPages(query: string, topK = 5) {
      const { match, values, truncated } = wikiQuery(query);
      if (!match) return [];
      const documents = new Map<string, NonNullable<ReturnType<typeof indexPage>>>();
      withImmediateTx(db, () => {
        db.prepare("DELETE FROM wiki_pages_fts WHERE " + scopes).run(...ftsOwner);
        for (const file of tree("wiki")) {
          if (!topic.test(file.relPath)) continue;
          try {
            const page = indexPage(file.relPath, read(file.relPath));
            if (page) documents.set(file.relPath, page);
          }
          catch (error) { if (!(error instanceof WorkspaceReadError)) throw error; }
        }
      });
      const related = db.prepare("SELECT rel_path FROM wiki_pages_fts WHERE " + scopes +
        " AND wiki_pages_fts MATCH ? ORDER BY bm25(wiki_pages_fts,0,0,0,0,4,1),rel_path LIMIT ?")
        .all(...ftsOwner, match, Math.min(Math.max(topK, 1), 5)) as { rel_path: string }[];
      return related.flatMap(({ rel_path: path }) => {
        const { title, content, byteOffset } = documents.get(path)!;
        const hit = bestOccurrence(content, values);
        if (!hit) return [];
        const window = wikiWindow(content, hit.offset, hit.length, { units: 1200 });
        window.span.startByte += byteOffset;
        window.span.endByte += byteOffset;
        window.coverage.truncated ||= truncated;
        options.disclosure?.include(path);
        const { text: excerpt, ...metadata } = window;
        return [{ path, title, excerpt, ...metadata }];
      });
    },
    propose(origin: string, path: string, base: ReturnType<typeof topicSnapshot>, content: string, summary: string,
      originKind: WikiProposal["origin_kind"] = "ingest") {
      const relative = visiblePath(root, path, "file");
      const allowedTarget = topic.test(relative) || (originKind === "lint" && relative === "wiki/index.md");
      if (!allowedTarget || content.length > 24_000 || !content.trim() ||
          !summary.trim() || summary.length > 240 || /[\r\n]/u.test(summary)) throw new Error("wiki_proposal_invalid");
      guard(content + "\n" + summary);
      if (!allowedForModel(content) || !allowedForModel(summary)) throw new Error("wiki_proposal_scan_blocked");
      const links = extractWikilinks(content);
      const previous = new Set(originKind === "lint" ? extractWikilinks(base?.content ?? "") : []);
      for (const link of links) {
        if (previous.has(link)) continue;
        if (link === path.slice(12, -3)) continue;
        const target = link.startsWith("wiki/topics/") ? link : "wiki/topics/" + link;
        const relative = target.endsWith(".md") ? target : target + ".md";
        if (!topic.test(relative) || !optional(relative)) throw new Error("wiki_proposal_wikilink_invalid");
      }
      const diff = unifiedDiff(path, base?.content ?? null, content);
      const proposal = diff ? store.putProposal(owner, { origin_kind: originKind, origin_id: origin, target_rel_path: path,
        base_content_sha256: base?.contentDigest ?? null, proposed_content: content, unified_diff: diff,
        wikilinks_json: JSON.stringify(links), index_summary: summary }) : null;
      if (proposal) options.disclosure?.record("proposal", proposal.proposal_id, sha256Hex(content));
      return proposal;
    },
    applyWikiProposal(id: string) {
      const proposal = store.getProposal(owner, id);
      if (!proposal || proposal.status !== "PENDING") return proposal;
      const { target_rel_path: path, proposed_content: content, base_content_sha256: base } = proposal;
      const indexOnly = proposal.origin_kind === "lint" && path === "wiki/index.md";
      if (!topic.test(path) && !indexOnly) throw new Error("wiki_target_invalid");
      guard(content);
      const current = optional(path);
      if (current?.contentDigest !== sha256Hex(content)) {
        const result = writer.write({ relPath: path, content, expectedBaseSha256: base });
        if (result.outcome === "CONFLICT_SAVED") {
          store.decideProposal(owner, id, "CONFLICT_SAVED", result.conflictRelPath);
          return store.getProposal(owner, id);
        }
      }
      if (indexOnly) {
        store.decideProposal(owner, id, "APPLIED");
        return store.getProposal(owner, id);
      }
      const published = readWorkspaceFile(root, path);
      if (published.contentDigest !== sha256Hex(content)) throw new Error("wiki_metadata_conflict");
      options.disclosure?.attach(id, published);
      const name = path.slice(12, -3);
      const index = optional("wiki/index.md");
      const linePrefix = "- [[" + name + "]] ";
      const lines = (index?.content ?? "# Wiki index\n").trimEnd().split("\n");
      const nextIndex = [...lines.filter((line) => !line.startsWith(linePrefix)), linePrefix + proposal.index_summary].join("\n") + "\n";
      if (proposal.origin_kind === "ingest" && nextIndex !== index?.content) writeMetadata("wiki/index.md", nextIndex, index?.contentDigest ?? null);
      const log = optional("wiki/log.md");
      const logContent = log?.content ?? "# Wiki log\n";
      const stamp = " (" + id + ")";
      if (!logContent.split("\n").some((line) => line.endsWith(stamp))) {
        const source = store.getItem(owner, proposal.origin_id)?.raw_rel_path ?? proposal.origin_id;
        const entry = "- " + formatLocalIsoTimestamp(new Date(), options.zone) + " " + source + " → [[" + name + "]]" + stamp + "\n";
        writeMetadata("wiki/log.md", logContent + (logContent.endsWith("\n") ? "" : "\n") + entry, log?.contentDigest ?? null);
      }
      withImmediateTx(db, () => {
        db.prepare("DELETE FROM wiki_pages_fts WHERE " + scopes + " AND rel_path=?").run(...ftsOwner, path);
        indexPage(path, published);
        store.decideProposal(owner, id, "APPLIED");
      });
      return store.getProposal(owner, id);
    },
  };
}
