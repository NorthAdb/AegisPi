import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../governance/canonical.ts";
import { createCognitiveStore, type CognitiveItem, type CognitiveOwner } from "../governance/cognitive-store.ts";
import { vaultPolicyRevision, vaultSourceAt } from "../governance/vault-ledger.ts";
import type { WikiSnapshot } from "../governance/wiki-revisions.ts";
import { relatedQuery } from "../capabilities/cognitive/related-query.ts";
import { compileMaterial, verifyWikiDraft, sourceCard } from "../capabilities/cognitive/wiki-claims.ts";
import { factsOf } from "../capabilities/cognitive/wiki-facts.ts";
import { wikiRecordOrigins } from "../capabilities/cognitive/wiki-provenance.ts";
import type { createWikiStore } from "../capabilities/cognitive/wiki-store.ts";
import { triageDigest, type CognitiveDisclosure } from "./cognitive-disclosure.ts";

type Wiki = ReturnType<typeof createWikiStore>;
const stale = (): never => { throw new Error("wiki_revision_stale"); };

// Only an independently headed document can distinguish its own product
// from a tool mentioned inside a paragraph. A separate statement about
// another page, explicit link or competing title remains ambiguous.
function documentTopic(body: string, title?: string) {
  if (!title || body.includes("[[")) return;
  const first = body.split(/\r?\n/u, 1)[0]!.trim();
  const repo = /(?:^|\s)[\w.-]+\/([\w.-]{2,64})(?=\s|:|$)/u.exec(title)?.[1];
  const name = first === title && /^[\p{L}][\p{L}\p{N}_+.-]+(?: v?\d+(?:\.\d+)+)?$/u.test(first)
    ? first : repo;
  if (!name) return;
  const product = name.split(" ")[0]!.toLowerCase();
  const intro = body.split(/\r?\n\s*\r?\n/u).slice(first === name ? 1 : 0, 4);
  if (intro.some(line => line.toLowerCase().startsWith(product + " ") &&
      !/^v?\d/u.test(line.slice(product.length + 1)) && /[。.！!]$/u.test(line))) return name;
}

function noteTitle(item: CognitiveItem, body: string) {
  if (item.source_kind !== "text" || item.canonical_url || (!/\r?\n[ \t]*\r?\n/u.test(body) && !/^[\p{L}\p{N} _+.-]{2,40}\r?\n/u.test(body))) return;
  return Array.from(item.title).slice(0, 12).join("") || "未命名";
}

export function isolatedNote(item: CognitiveItem, body: string, target: string) {
  const note = noteTitle(item, body);
  return !!note && target === notePath(item, body, note) && !JSON.parse(item.connections_json ?? "[]").length;
}

function notePath(item: CognitiveItem, body: string, note: string) {
  return topicPath("笔记-" + note + "-" + sha256Hex(body).slice(0, 8), item.item_id);
}

export function matchingTargets(knowledge: Wiki, body: string, except?: string, documentTitle?: string) {
  const versioned = /^([a-z][\w.+-]*) v?(\d+(?:\.\d+)+)$/iu;
  const release = documentTitle && body.startsWith(documentTitle + "\n\n") ? versioned.exec(documentTitle) : null;
  const normal = (s: string) => s.normalize("NFC").trim().toLowerCase();
  const words = (s: string) => normal(s).match(/[\p{L}\p{N}]+/gu) ?? [];
  const document = normal(body);
  const topic = documentTopic(body, documentTitle);
  const starts = topic ? document.split(/[\r\n。！？；;]+|[.!?]\s+|\s+(?:and|vs\.?|versus|while|whereas|与|和|对比)\s+/u)
    .map(line => line.trimStart()) : [];
  const topicWords = topic && " " + words(topic).join(" ") + " ";
  const stream = " " + words(body).join(" ") + " ";
  return knowledge.relatedTitles(except).flatMap(hit => {
    const title = normal(hit.title);
    if (topic && title !== normal(topic) && hit.aliases?.some(alias => normal(alias) === normal(topic))) {
      return [{ path: hit.path, position: 0, competing: true }];
    }
    const other = release && versioned.exec(title);
    if (release && other && normal(release[1]!) === other[1] && release[2] !== other[2]) return [];
    if (title.length < 2 || !/\p{L}/u.test(title)) return [];
    const position = /\p{Script=Han}/u.test(title) ? document.indexOf(title) :
      stream.indexOf(" " + words(title).join(" ") + " ");
    if (position < 0) return [];
    if (topic && !starts.some(line => line.startsWith(title)) &&
        !topicWords?.includes(" " + words(title).join(" ") + " ")) return [];
    return [{ path: hit.path, position, competing: !!topic && normal(topic) !== title }];
  });
}

// Discovery is separate from proof. Neither the generated page name nor the
// model's preferred relation/path grants permission to create or replace a topic.
function selectTarget(knowledge: Wiki, item: CognitiveItem, body: string, linked: boolean) {
  // Legacy text records can be ordinary single-statement revisions.
  // Keep a multi-paragraph note separate from the tools it mentions.
  const note = noteTitle(item, body);
  if (note) {
    return { target: notePath(item, body, note), ambiguous: linked };
  }
  knowledge.reconcile();
  const query = relatedQuery(item.title, body, JSON.parse(item.triage_json!));
  const { hits, coverage } = knowledge.search(query, 5, "related");
  if (coverage.indexLag) return stale();
  const matches = matchingTargets(knowledge, body, undefined, !linked && item.canonical_url ? item.title : undefined);
  // A multi-topic source may still be useful to the operator. Keep one
  // deterministic comparison, but no writable proposal until disambiguated.
  matches.sort((a, b) => a.position - b.position || (a.path < b.path ? -1 : 1));
  // An omitted title may withhold authority but cannot add a model input.
  const ranked = matches.find(match => hits.some(hit => hit.path === match.path));
  if (ranked) return { target: ranked.path, ambiguous: ranked.competing || matches.length !== 1 };
  if (linked) {
    if (!hits.length) return stale();
    return { target: hits[0]!.path, ambiguous: true };
  }
  const name = item.canonical_url && documentTopic(body, item.title) || item.title;
  return { target: topicPath(name, item.item_id), ambiguous: matches.length > 0 };
}

function topicPath(title: string, fallback: string) {
  const slug = title.normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/gu, "");
  const short = Array.from(slug).length > 26
    ? Array.from(slug).slice(0, 18).join("").replace(/-+$/, "") + "-" + sha256Hex(slug).slice(0, 8)
    : slug;
  return "wiki/topics/topic-" + (short || fallback.slice(0, 12)) + ".md";
}

export function formatNewWikiDraft(source: WikiSnapshot, raw: string) {
  // Some workers put the whole statement in the heading, optionally
  // repeating it as the body. Never replace a different or partial body.
  if (source.coverage !== "complete" || /[\r\n]/u.test(source.content)) return raw;
  const lines = raw.split(/(?:\r?\n)+/u);
  if (lines[0] !== "# " + source.content || lines.length > 2 ||
      lines.length === 2 && lines[1] !== source.content) return raw;
  const facts = factsOf(source);
  const fact = facts[0];
  return facts.length === 1 && fact?.subject && fact.unit.text === source.content
    ? "# " + fact.subject + "\n" + source.content : raw;
}

export function createWikiCompiler(options: {
  db: DatabaseSync; owner: CognitiveOwner; knowledge: Wiki; disclosure: CognitiveDisclosure;
}) {
  const { db, owner, knowledge, disclosure } = options;
  function snapshot(path: string, basis: WikiSnapshot["basis"], content: string, contentSha256: string,
    coverage: WikiSnapshot["coverage"], kind: string): WikiSnapshot {
    const version = vaultSourceAt(db, owner, path) ?? stale();
    if (sha256Hex(content) !== contentSha256 || (basis === "wiki_file" && version.digest !== contentSha256)) return stale();
    const { sourceId, versionId, restriction, parents } = version;
    return { sourceId, versionId, restriction, parents, content, contentSha256, basis, coverage, kind, capturedAt: Date.now() };
  }
  function prepare(item: CognitiveItem, body: string, rename?: { id: string; title: string }) {
    if (!item.content_sha256 || !item.raw_rel_path || !item.triage_json) return stale();
    disclosure.triage(item);
    const policy = vaultPolicyRevision(db, owner);
    const source = snapshot(item.raw_rel_path + "/source.md", "archived_body", body, item.content_sha256,
      JSON.parse(item.injection_warnings_json).includes("capacity_overflow") ? "truncated" :
        item.canonical_url ? "extracted" : "complete", item.source_kind);
    const links = JSON.parse(item.connections_json ?? "[]") as { path: string; evidence: string }[];
    const selectedTarget = selectTarget(knowledge, item, body, links.length > 0);
    const { ambiguous } = selectedTarget;
    const target = rename ? topicPath(rename.title, item.item_id) : selectedTarget.target;
    const repository = createCognitiveStore(db);
    const prior = repository.proposalsForItem(owner, item.item_id);
    if (prior.some(row => row.status === "UNKNOWN" || row.status === "WRITING") ||
        !rename && prior.length && !prior.some(row => row.target_rel_path === target)) return stale();
    const validLinks = links.length && disclosure.reuse("links", item.item_id, sha256Hex(item.connections_json!));
    if (links.length && !validLinks && !prior.length) throw new Error("cognitive_disclosure_required");
    const selected = validLinks ? links.filter(row => row.path === target) : [];
    // Never create a synonym for an unresolved link; in a rebuild the old
    // page may have changed, so discard stale link text and re-read both sides.
    const note = noteTitle(item, body);
    const uncertain = ambiguous || Boolean(validLinks && selected.length !== 1);
    const quote = selected[0]?.evidence;
    const base = knowledge.topicSnapshot(target);
    if (selected.length && !base || note && base) return stale();
    const previous = base && snapshot(target, "wiki_file",
      base.sizeBytes === Buffer.byteLength(base.content) ? base.content : "\ufeff" + base.content,
      base.contentDigest, "complete", "wiki");
    const input = { title: item.title, target, source, previous, quote, canonicalUrl: item.canonical_url, pasted: !item.canonical_url,
      takeaways: JSON.parse(item.triage_json ?? "{}")?.takeaways as string[] | undefined };
    const check = () => {
      disclosure.check();
      const now = repository.getItem(owner, item.item_id);
      if (!now || triageDigest(item) !== triageDigest(now) || item.connections_json !== now.connections_json ||
          now.content_sha256 !== source.contentSha256 || policy !== vaultPolicyRevision(db, owner)) stale();
    };
    check();
    const batchNote = input.pasted && source.kind === "batch_paste" && body.startsWith(item.title + "\n");
    const excerpt = !uncertain && (!input.pasted || note || batchNote) ? sourceCard(input, rename?.title) : undefined;
    function persist(raw: string, finishRequest: boolean, extract = false) {
      check();
      if (!previous && !uncertain && !extract && input.pasted) raw = formatNewWikiDraft(source, raw);
      const verified = verifyWikiDraft({ ...input, recordOrigins: wikiRecordOrigins(db, owner, target, previous) }, raw);
      // Reformat grounded statements only. A missing or contradicted claim
      // must stay visible as a blocked draft, even for a brand-new topic.
      const document = !input.pasted && /\r?\n[ \t]*\r?\n/u.test(source.content.trim());
      const card = extract ? excerpt : !verified.approved && !uncertain && verified.gaps.every(g =>
        ["heading_unbound", "heading_mismatch", "compound_claim"].includes(g) ||
        document && ["qualifier_omitted", "missing_version"].includes(g))
        ? sourceCard(input, rename?.title) : undefined;
      const result = card ?? verified;
      if (card) raw = "# " + card.heading + "\n" + card.claims.map(c => c.text).join("\n");
      // A competing page can arrive while the worker is running.
      const ambiguousNow = uncertain || !isolatedNote(item, body, target) &&
        matchingTargets(knowledge, body, target, !links.length && item.canonical_url && !rename ? item.title : undefined).length > 0;
      if (ambiguousNow) result.gaps.push("target_ambiguous");
      const summary = result.approved && !ambiguousNow ? result.claims.find(claim => claim.anchors[0]?.basis === "archived_body" &&
        (claim.assessment as { support?: string }).support === "supported")?.text : null;
      const preview = summary?.replace(/\s+/gu, " ").trim().slice(0, 240) || "待核对";
      const evidence = {
        snapshots: previous ? [source, previous] : [source], claims: result.claims, gaps: result.gaps,
        ...(card ? { excerptHeading: card.heading } : {}), relation: result.relation, pasted: input.pasted, raw, quote: quote ?? null, title: item.title, destination: disclosure.destination(),
      };
      check();
      return knowledge.proposeRevision(item.item_id, target, base, result.content, preview, evidence,
        policy, !ambiguousNow && result.approved && Boolean(summary), finishRequest ? item : undefined, rename?.id);
    }
    return {
      target, newPage: !previous,
      excerpt,
      material: compileMaterial(input),
      propose: (raw: string) => persist(raw, false),
      complete: (raw: string, extract = false) => persist(raw, true, extract),
    };
  }
  return { prepare };
}
