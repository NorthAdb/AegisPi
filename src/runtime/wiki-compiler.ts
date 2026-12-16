import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../governance/canonical.ts";
import { createCognitiveStore, type CognitiveItem, type CognitiveOwner } from "../governance/cognitive-store.ts";
import { vaultPolicyRevision, vaultSourceAt } from "../governance/vault-ledger.ts";
import type { WikiSnapshot } from "../governance/wiki-revisions.ts";
import { relatedQuery } from "../capabilities/cognitive/related-query.ts";
import { compileMaterial, verifyWikiDraft, sourceCard } from "../capabilities/cognitive/wiki-claims.ts";
import { wikiRecordOrigins } from "../capabilities/cognitive/wiki-provenance.ts";
import type { createWikiStore } from "../capabilities/cognitive/wiki-store.ts";
import { triageDigest, type CognitiveDisclosure } from "./cognitive-disclosure.ts";

type Wiki = ReturnType<typeof createWikiStore>;
const stale = (): never => { throw new Error("wiki_revision_stale"); };

// A versioned README can mention another release in its change log. A
// different release is not an edit target. Unversioned headings, other
// products and explicit links still require the original ambiguity check.
export function matchingTargets(knowledge: Wiki, body: string, except?: string, documentTitle?: string) {
  const versioned = /^([a-z][\w.+-]*) v?(\d+(?:\.\d+)+)$/iu;
  const release = documentTitle && body.startsWith(documentTitle + "\n\n") ? versioned.exec(documentTitle) : null;
  const normal = (s: string) => s.normalize("NFC").trim().toLowerCase();
  const words = (s: string) => normal(s).match(/[\p{L}\p{N}]+/gu) ?? [];
  const document = normal(body);
  const stream = " " + words(body).join(" ") + " ";
  return knowledge.relatedTitles(except).flatMap(hit => {
    const title = normal(hit.title);
    const other = release && versioned.exec(title);
    if (release && other && normal(release[1]!) === other[1] && release[2] !== other[2]) return [];
    if (title.length < 2 || !/\p{L}/u.test(title)) return [];
    const position = /\p{Script=Han}/u.test(title) ? document.indexOf(title) :
      stream.indexOf(" " + words(title).join(" ") + " ");
    return position < 0 ? [] : [{ path: hit.path, position }];
  });
}

// Discovery is separate from proof. Neither the generated page name nor the
// model's preferred relation/path grants permission to create or replace a topic.
function selectTarget(knowledge: Wiki, item: CognitiveItem, body: string, linked: boolean) {
  knowledge.reconcile();
  const query = relatedQuery(item.title, body, JSON.parse(item.triage_json!));
  const { hits, coverage } = knowledge.search(query, 5, "related");
  if (coverage.indexLag) return stale();
  // Legacy text records can be ordinary single-statement revisions.
  // Keep a multi-paragraph note separate from the tools it mentions.
  if (item.source_kind === "text" && !item.canonical_url && /\r?\n[ \t]*\r?\n/u.test(body)) {
    return { target: topicPath("笔记-" + item.item_id, item.item_id), ambiguous: false };
  }
  const matches = matchingTargets(knowledge, body, undefined, !linked && item.canonical_url ? item.title : undefined);
  // A multi-topic source may still be useful to the operator. Keep one
  // deterministic comparison, but no writable proposal until disambiguated.
  matches.sort((a, b) => a.position - b.position || (a.path < b.path ? -1 : 1));
  // An omitted title may withhold authority but cannot add a model input.
  const ranked = matches.find(match => hits.some(hit => hit.path === match.path));
  if (ranked) return { target: ranked.path, ambiguous: matches.length !== 1 };
  if (linked) {
    if (!hits.length) return stale();
    return { target: hits[0]!.path, ambiguous: true };
  }
  return { target: topicPath(item.title, item.item_id), ambiguous: matches.length > 0 };
}

function topicPath(title: string, fallback: string) {
  const slug = title.normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/gu, "");
  const short = Array.from(slug).length > 26
    ? Array.from(slug).slice(0, 18).join("").replace(/-+$/, "") + "-" + sha256Hex(slug).slice(0, 8)
    : slug;
  return "wiki/topics/topic-" + (short || fallback.slice(0, 12)) + ".md";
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
    const uncertain = ambiguous || Boolean(validLinks && selected.length !== 1);
    const quote = selected[0]?.evidence;
    const base = knowledge.topicSnapshot(target);
    if (selected.length && !base) return stale();
    const previous = base && snapshot(target, "wiki_file",
      base.sizeBytes === Buffer.byteLength(base.content) ? base.content : "\ufeff" + base.content,
      base.contentDigest, "complete", "wiki");
    const input = { title: item.title, target, source, previous, quote, pasted: !item.canonical_url,
      takeaways: JSON.parse(item.triage_json ?? "{}")?.takeaways as string[] | undefined };
    const check = () => {
      disclosure.check();
      const now = repository.getItem(owner, item.item_id);
      if (!now || triageDigest(item) !== triageDigest(now) || item.connections_json !== now.connections_json ||
          now.content_sha256 !== source.contentSha256 || policy !== vaultPolicyRevision(db, owner)) stale();
    };
    check();
    function persist(raw: string, finishRequest: boolean, extract = false) {
      check();
      const verified = verifyWikiDraft({ ...input, recordOrigins: wikiRecordOrigins(db, owner, target, previous) }, raw);
      // Reformat grounded statements only. A missing or contradicted claim
      // must stay visible as a blocked draft, even for a brand-new topic.
      const document = !input.pasted && /\r?\n[ \t]*\r?\n/u.test(source.content.trim());
      const card = extract ? sourceCard(input, rename?.title) : !verified.approved && !uncertain && verified.gaps.every(g =>
        ["heading_unbound", "heading_mismatch", "compound_claim"].includes(g) ||
        document && ["qualifier_omitted", "missing_version"].includes(g))
        ? sourceCard(input, rename?.title) : undefined;
      const result = card ?? verified;
      if (card) raw = "# " + card.heading + "\n" + card.claims.map(c => c.text).join("\n");
      // A competing page can arrive while the worker is running.
      const ambiguousNow = uncertain || matchingTargets(knowledge, body, target, !links.length && item.canonical_url && !rename ? item.title : undefined).length > 0;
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
      // Only web documents have independently delimited paragraphs. A
      // shortened paste title says nothing about the scope of the next sentence.
      excerpt: !uncertain && !previous && !input.pasted
        ? sourceCard(input, rename?.title) : undefined,
      material: compileMaterial(input),
      propose: (raw: string) => persist(raw, false),
      complete: (raw: string, extract = false) => persist(raw, true, extract),
    };
  }
  return { prepare };
}
