import { availableParallelism } from "node:os";
import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../../governance/canonical.ts";
import type { CognitiveOwner } from "../../governance/cognitive-store.ts";
import { withImmediateTx } from "../../governance/db.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { listWorkspaceFilePaths, readWorkspaceFile, workspaceReaders } from "../workspace/reader.ts";
import { bestOccurrence } from "./archive-window.ts";
import { observeVaultFile, verifyVaultParents } from "./vault-evidence.ts";
import { indexedTerms, occurrences, wikiQuery } from "./wiki-terms.ts";
import { linesOf, wikiBlocks, wikiWindow } from "./wiki-window.ts";

type File = ReturnType<typeof readWorkspaceFile>;
type Mode = "manual" | "related";
type Window = ReturnType<typeof wikiWindow>;
type Reference = Pick<Window, "basis" | "span" | "coverage"> & {
  anchorByte: number; path: string; sourceId: string; versionId: string; digest: string;
};
type Document = { id: number; rel_path: string; digest: string; version_id: string };
let activePools = 0;
const partition = "principal_id=? AND scope_id=? AND vault_binding=?";
export const topic = /^wiki\/topics\/(?!\.)[^/\\]{1,100}\.md$/u;

function aliasField(content: string) {
  return /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content)?.[1]
    ?.match(/^alias(?:es)?:[^\r\n]*(?:\r?\n[ \t]*- [^\r\n]*)*/imu)?.[0] ?? "";
}

// An explicit alias can veto a new topic, never authorize a merge.
// Only simple scalar names in inline and indented lists participate.
function declaredAliases(content: string) {
  return aliasField(content).replace(/^alias(?:es)?:/iu, "").replace(/^\s*- +/gmu, "")
    .split(/[\[\],\r\n]/u).map(name => name.trim().replace(/^["']|["']$/gu, ""))
    .filter(name => /^[\p{L}\p{N} _+.-]{2,80}$/u.test(name));
}

export function createWikiIndex(options: {
  db: DatabaseSync; owner: CognitiveOwner; root: string; guard: (text: string) => void;
  mayDisclose: (content: string, file: File) => boolean;
}) {
  const { db, owner, root, guard } = options;
  const keys = [owner.principalId, owner.scopeId, owner.vaultBinding];
  const documents = () => db.prepare("SELECT * FROM wiki_index_docs WHERE " + partition +
    " ORDER BY rel_path").all(...keys) as Document[];

  function allowedPath(path: string) {
    if (!topic.test(path) || !scanMemoryText(path).clean) return false;
    try { guard(path); return true; } catch { return false; }
  }

  function inspect(path: string, mode: Mode, stats?: { read: number; bytes: number }, opened?: File) {
    if (!allowedPath(path)) return;
    let file: File;
    try {
      file = opened ?? readWorkspaceFile(root, path);
      if (stats) { stats.read++; stats.bytes += file.sizeBytes; }
      guard(file.content);
    } catch { return; }
    const version = observeVaultFile(db, owner, root, file);
    if (!scanMemoryText(file.content, { capacityChars: 256 * 1024 }).clean) return;
    if (mode === "related") {
      if (!options.mayDisclose(file.content, file)) return;
    } else if (!verifyVaultParents(db, owner, root, version, parent => {
      if (!scanMemoryText(parent.relPath).clean) return false;
      guard(parent.relPath);
      guard(parent.content);
      return true;
    })) return;
    const title = file.content.match(/^#\s+([^\r\n]+)/mu)?.[1]?.slice(0, 200) ?? path.slice(12, -3);
    return { file, version, title, bom: file.sizeBytes - Buffer.byteLength(file.content) };
  }

  // Only the disposable rows for this document participate in replacement.
  // Revocations and observations survive a failed refresh or a full rebuild.
  function replace(path: string, stats: { read: number; bytes: number }, previous?: Document) {
    const page = inspect(path, "manual", stats);
    if (!page && !previous || page && previous?.version_id === page.version.versionId &&
        previous.digest === page.file.contentDigest) return;
    const blocks = page ? wikiBlocks(page.file.content) : [];
    return withImmediateTx(db, () => {
      db.prepare("DELETE FROM wiki_index_docs WHERE " + partition + " AND rel_path=?").run(...keys, path);
      if (!page) return { deleted: true, blocks: 0 };
      const id = db.prepare("INSERT INTO wiki_index_docs(principal_id,scope_id,vault_binding,rel_path,digest,version_id) VALUES(?,?,?,?,?,?)")
        .run(...keys, path, page.file.contentDigest, page.version.versionId).lastInsertRowid;
      const add = db.prepare("INSERT INTO wiki_index_blocks(doc_id,start_byte,end_byte,heading_json) VALUES(?,?,?,?)");
      const index = db.prepare("INSERT INTO wiki_index_fts(rowid,terms) VALUES(?,?)");
      for (const block of blocks) {
        const row = add.run(id, page.bom + block.startByte, page.bom + block.endByte, JSON.stringify(block.headingPath));
        index.run(row.lastInsertRowid, indexedTerms(block.text));
      }
      return { deleted: false, blocks: blocks.length };
    });
  }

  const pathsInVault = () => listWorkspaceFilePaths(root, {
    directory: "wiki/topics", mayWalk: () => false, mayRead: path => topic.test(path),
  });

  // Host-side uniqueness is not a search response. Visit all currently
  // authorized titles, including those dropped by FTS or its top-k budget.
  // Do not include them in the prompt, link list or public search metadata.
  function relatedTitles(except?: string) {
    return pathsInVault().flatMap(path => {
      if (path === except) return [];
      const page = inspect(path, "related");
      return page ? [{ path, title: page.title, aliases: declaredAliases(page.file.content) }] : [];
    });
  }

  function* reconcileSteps(only?: string) {
    const stats = { read: 0, bytes: 0, replaced: 0, deleted: 0, blocks: 0 };
    const previous = new Map(documents().map(doc => [doc.rel_path, doc]));
    const paths = only ? [only] : pathsInVault();
    for (const path of paths) {
      yield;
      const changed = replace(path, stats, previous.get(path));
      previous.delete(path);
      if (!changed) continue;
      if (changed.deleted) stats.deleted++;
      else stats.replaced++;
      stats.blocks += changed.blocks;
    }
    if (!only && previous.size) withImmediateTx(db, () => {
      for (const doc of previous.values()) {
        stats.deleted += Number(db.prepare("DELETE FROM wiki_index_docs WHERE " + partition + " AND id=? AND version_id=?")
          .run(...keys, doc.id, doc.version_id).changes);
      }
    });
    return stats;
  }

  function reconcile(only?: string) {
    const steps = reconcileSteps(only);
    let result = steps.next();
    while (!result.done) result = steps.next();
    return result.value;
  }

  function plan(query: string, limit = 5, mode: Mode = "manual", units = mode === "related" ? 1200 : undefined) {
    const { values, match, truncated } = wikiQuery(query);
    const coverage = { truncated, indexLag: false, titleOnly: false };
    const visible = new Map<number, Document>();
    function current(doc: Document, opened?: File) {
      const page = inspect(doc.rel_path, mode, undefined, opened);
      if (!page) return;
      if (doc.version_id !== page.version.versionId || doc.digest !== page.file.contentDigest) {
        coverage.indexLag = true;
        return;
      }
      return page;
    }
    const admitted = (doc: Document, opened?: File) => {
      if (current(doc, opened)) visible.set(doc.id, doc);
    };
    function matches() {
      // Never use global document frequencies or apply LIMIT before authorization.
      const ids = JSON.stringify([...visible.keys()]);
      const matched = visible.size ? db.prepare(
        "SELECT DISTINCT doc_id FROM wiki_index_blocks JOIN wiki_index_fts ON wiki_index_fts.rowid=wiki_index_blocks.id " +
        "WHERE doc_id IN (SELECT value FROM json_each(?)) AND wiki_index_fts MATCH ?").all(ids, match) : [];
      return matched.map(row => visible.get(Number(row.doc_id))!);
    }
    // Only the second pass may contribute text or scores.
    function score(doc: Document, opened?: File) {
      const page = current(doc, opened);
      if (!page) {
        visible.delete(doc.id);
        return;
      }
      const content = page.file.content;
      let hit = bestOccurrence(content, values);
      if (!hit) return;
      // Reward distinct terms before repetition. A frontmatter alias is only
      // evidence when its literal bytes are present in the visible document.
      const aliases = aliasField(content);
      const terms = occurrences(content, values);
      const lines = linesOf(content);
      if (lines.some(l => l.type === "heading" && l.start <= hit!.offset && hit!.offset < l.end)) {
        let line = 0;
        for (const term of terms) {
          while (line < lines.length - 1 && lines[line]!.end <= term.offset) line++;
          if (lines[line]?.type !== "heading") { hit = term; break; }
        }
      }
      const distinct = (text: string) => new Set(occurrences(text, values).map(t => t.value)).size;
      const score = new Set(terms.map(t => t.value)).size * 10 + distinct(page.title) * 2 +
        distinct(aliases) + terms.length / (1 + terms.length);
      candidates.push({ doc, page, hit, score });
    }
    const candidates: { doc: Document; page: NonNullable<ReturnType<typeof current>>;
      hit: NonNullable<ReturnType<typeof bestOccurrence>>; score: number }[] = [];
    function finish() {
      candidates.sort((a,b) => b.score - a.score || (a.doc.rel_path < b.doc.rel_path ? -1 : 1));
      const count = Math.max(1, Math.min(5, limit));
      coverage.truncated ||= candidates.length > count;
      const hits = candidates.slice(0, count).map(({ page, hit, doc }) => {
        const window = wikiWindow(page.file.content, hit.offset, hit.length, { units });
        window.span.startByte += page.bom;
        window.span.endByte += page.bom;
        window.coverage.truncated ||= truncated;
        coverage.truncated ||= window.coverage.truncated;
        coverage.titleOnly ||= window.coverage.titleOnly;
        const anchorByte = page.bom + Buffer.byteLength(page.file.content.slice(0, hit.offset));
        const startLine = Buffer.from(page.file.content).subarray(0, window.span.startByte - page.bom).toString().split(/\r\n?|\n/u).length;
        return { ...window, startLine, anchorByte, path: doc.rel_path, title: page.title, versionId: doc.version_id,
          sourceId: page.version.sourceId, digest: doc.digest };
      });
      const indexVersion = sha256Hex(JSON.stringify([mode, ...Array.from(visible.values(), doc => doc.version_id)]));
      return { hits, coverage, indexVersion };
    }

    return { docs: match ? documents() : [], admitted, matches, score, finish, exclude: (doc: Document) => visible.delete(doc.id) };
  }

  function execute(p: ReturnType<typeof plan>) {
    for (const doc of p.docs) p.admitted(doc);
    for (const doc of p.matches()) p.score(doc);
    return p.finish();
  }

  function search(query: string, limit = 5, mode: Mode = "manual", units?: number) {
    return execute(plan(query, limit, mode, units));
  }

  async function searchManual(query: string, limit: number, check: () => void) {
    const p = plan(query, limit);
    // Small corpora cost less to read directly than to start workers.
    const count = Math.min(4, availableParallelism());
    if (p.docs.length < 64 || count < 2) return execute(p);
    if (activePools >= 2) throw new Error("wiki_search_busy");
    activePools++;
    const readers = workspaceReaders(root, count);
    async function visit(docs: Document[], accept: typeof p.admitted) {
      for (let i = 0; i < docs.length; i += 24) {
        check();
        const batch = docs.slice(i, i + 24).filter(doc => {
          if (allowedPath(doc.rel_path)) return true;
          p.exclude(doc);
          return false;
        });
        const files = await readers.read(batch.map(doc => doc.rel_path));
        check();
        batch.forEach((doc, j) => {
          const file = files[j];
          if (file) accept(doc, file);
          else p.exclude(doc);
        });
      }
    }
    try {
      await visit(p.docs, p.admitted);
      await visit(p.matches(), p.score);
    } finally {
      try { await readers.close(); } finally { activePools--; }
    }
    check();
    const result = p.finish();
    for (const hit of result.hits) {
      const page = inspect(hit.path, "manual");
      if (page?.version.versionId !== hit.versionId || page.file.contentDigest !== hit.digest) {
        throw new Error("wiki_access_changed");
      }
    }
    return result;
  }

  function locate(ref: Reference): Window | "not_found" | "version_changed" {
    const page = inspect(ref.path, "manual");
    if (!page || page.version.sourceId !== ref.sourceId || ref.basis !== "wiki_file") return "not_found";
    if (page.version.versionId !== ref.versionId || page.file.contentDigest !== ref.digest) return "version_changed";
    const { startByte, endByte } = ref.span;
    if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte) || startByte < page.bom ||
        endByte > page.file.sizeBytes || endByte <= startByte || endByte - startByte > 3600) return "not_found";
    const bytes = Buffer.from(page.file.content).subarray(startByte - page.bom, endByte - page.bom);
    const text = bytes.toString("utf8");
    if (!Buffer.from(text).equals(bytes)) return "not_found";
    if (!(ref.anchorByte >= startByte && ref.anchorByte < endByte)) return "not_found";
    const block = wikiBlocks(page.file.content).find(b => b.endByte > ref.anchorByte - page.bom);
    return { basis: ref.basis, span: ref.span, coverage: ref.coverage, text, headingPath: block?.headingPath ?? [] };
  }
  return { reconcile, reconcileSteps, search, searchManual, locate, relatedTitles };
}
