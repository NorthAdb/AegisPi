import type { DatabaseSync } from "node:sqlite";
import { canonicalJson } from "../governance/canonical.ts";
import { createCognitiveStore, type CognitiveOwner, type WikiProposal } from "../governance/cognitive-store.ts";
import { vaultSourceAt } from "../governance/vault-ledger.ts";
import { createWikiRevisions, wikiQuote, type WikiClaim, type WikiRevision } from "../governance/wiki-revisions.ts";
import { readWorkspaceFile, WorkspaceReadError } from "../capabilities/workspace/reader.ts";
import { sourceCard, verifyWikiDraft } from "../capabilities/cognitive/wiki-claims.ts";
import { wikiRecordOrigins } from "../capabilities/cognitive/wiki-provenance.ts";
import type { createWikiStore } from "../capabilities/cognitive/wiki-store.ts";
import type { CognitiveDisclosure } from "./cognitive-disclosure.ts";
import { isolatedNote, matchingTargets } from "./wiki-compiler.ts";

export function projectProposal(proposal: WikiProposal) {
  return { id: proposal.proposal_id, originKind: proposal.origin_kind, summary: proposal.index_summary,
    originId: proposal.origin_id, path: proposal.target_rel_path, status: proposal.status,
    diff: proposal.unified_diff, wikilinks: JSON.parse(proposal.wikilinks_json),
    conflictPath: proposal.conflict_rel_path, createdAt: proposal.created_at, decidedAt: proposal.decided_at };
}

const stale = (): never => { throw new Error("wiki_revision_stale"); };
const facts = (claims: WikiClaim[]) => canonicalJson(claims.map(({ checkedAt: _, ...claim }) => claim));

export function createWikiReview(options: {
  db: DatabaseSync; owner: CognitiveOwner; root: string; knowledge: ReturnType<typeof createWikiStore>;
  disclosure: CognitiveDisclosure; emit: (id: string) => void;
}) {
  const { db, owner, root, knowledge, disclosure } = options;
  const revisions = createWikiRevisions(db);
  const store = createCognitiveStore(db);
  const notify = (id: string) => {
    revisions.markNotified(owner, id, "wiki_proposal_updated", () => options.emit(id));
  };
  // Do not observe an interrupted write as an unrelated anonymous document.
  // Only attach parents after identifying the candidate and verifying its bounds.
  function disk(path: string) {
    try { return readWorkspaceFile(root, path); }
    catch (error) {
      if (error instanceof WorkspaceReadError && error.code === "workspace_file_missing") return null;
      throw error;
    }
  }
  // A receipt proves an earlier effect; it is not permission to write it
  // again. Reauthorize the immutable chain, not the mutable current page.
  function authorize(row: WikiRevision) {
    const { proposal_id: id, target_rel_path: target } = row;
    disclosure.check();
    if (!revisions.verify(owner, id)) return stale();
    const data = revisions.evidence(owner, id) ?? stale();
    const source = data.snapshots.find(s => s.basis === "archived_body") ?? stale();
    const previous = data.snapshots.find(s => s.basis === "wiki_file") ?? null;
    const origin = store.getItem(owner, row.origin_id) ?? stale();
    if (data.destination !== disclosure.destination() || typeof data.raw !== "string" ||
        data.title !== origin.title || !disclosure.publicationSources(id, row.candidate_sha256, target, source.versionId)) return stale();
    return { data, source, previous, origin, raw: data.raw };
  }
  function validate(row: WikiRevision, published: boolean) {
    const { data, source, previous, origin, raw } = authorize(row);
    const target = row.target_rel_path;
    const current = disk(target);
    if (published) {
      if (current?.contentDigest !== row.candidate_sha256) return stale();
    } else {
      if (current && !knowledge.allowedForModel(current.content, current)) return stale();
      if (previous) {
        const live = vaultSourceAt(db, owner, target);
        // Normal hand edits can only produce a conflict copy. A replaced
        // private grant, same-byte version swap or missing page cannot do so.
        if (!current || !live || (live.versionId !== previous.versionId &&
            (current.contentDigest === row.base_content_sha256 || previous.restriction !== "normal" ||
              live.restriction !== "normal"))) return stale();
      }
    }
    if (row.status === "PENDING" || row.status === "WRITING") {
      if (!published && !isolatedNote(origin, source.content, target) && matchingTargets(knowledge, source.content, target,
        origin.canonical_url && !JSON.parse(origin.connections_json ?? "[]").length ? origin.title : undefined).length) return stale();
      const draft = typeof data.excerptHeading === "string"
        ? sourceCard({ title: origin.title, canonicalUrl: origin.canonical_url, target, source, previous, pasted: !origin.canonical_url,
          quote: typeof data.quote === "string" ? data.quote : undefined,
          takeaways: JSON.parse(origin.triage_json ?? "{}")?.takeaways as string[] | undefined }, data.excerptHeading) ?? stale()
        : verifyWikiDraft({ title: origin.title, target, source, previous, pasted: data.pasted === true && !origin.canonical_url,
        recordOrigins: wikiRecordOrigins(db, owner, target, previous),
        quote: typeof data.quote === "string" ? data.quote : undefined }, raw);
      if (!draft.approved || draft.content !== row.proposed_content || facts(draft.claims) !== facts(data.claims) ||
          draft.relation !== data.relation || !Array.isArray(data.gaps) || data.gaps.length) return stale();
    }
    return data;
  }
  function inspect(row: WikiRevision) {
    if (row.status !== "APPLIED" && row.status !== "CONFLICT_SAVED") return validate(row, false);
    const { data } = authorize(row);
    if (!knowledge.locallyVisible(row)) return stale();
    return data;
  }
  function review(id: string) {
    const row = revisions.get(owner, id);
    if (!row || row.status === "WRITING" || row.status === "UNKNOWN") return null;
    try {
      const data = inspect(row);
      const quotes = data.claims.map(claim => ({
        claimId: claim.claimId,
        quotes: claim.anchors.map(anchor => wikiQuote(data.snapshots.find(s => s.versionId === anchor.versionId) ?? stale(), anchor)),
      }));
      const claims = data.claims.map(claim => ({ ...claim, anchors: claim.anchors.map(({ contentSha256: _, ...anchor }) => anchor) }));
      const sources = data.snapshots.map(({ sourceId, versionId, basis, kind, capturedAt, coverage }) =>
        ({ sourceId, versionId, basis, kind, capturedAt, coverage }));
      const canApply = row.status === "PENDING";
      return { ...projectProposal(row), revision: row.revision, canApply, claims, quotes, sources,
        gaps: data.gaps, relation: data.relation, reviewDigest: canApply ? row.fingerprint : null };
    } catch { return null; }
  }
  function publish(row: WikiRevision, alreadyWritten: boolean) {
    const id = row.proposal_id;
    try {
      const conflict = knowledge.publishRevision(row, alreadyWritten, published => { validate(row, published); });
      if (!revisions.finish(owner, id, conflict ? "CONFLICT_SAVED" : "APPLIED", conflict)) stale();
    } catch {
      // Once the intent exists it is unsafe to infer that a thrown write
      // was never published. Never automatically resubmit an uncertain effect.
      revisions.finish(owner, id, "UNKNOWN");
    }
    notify(id);
    return revisions.get(owner, id)!;
  }
  function apply(id: string, digest?: string) {
    const old = store.getProposal(owner, id);
    if (!old) return null;
    if (old.origin_kind === "lint") {
      if (!knowledge.locallyVisible(old)) return null;
      if (digest !== undefined) return stale();
      const current = knowledge.applyWikiProposal(id);
      if (current && current.status !== old.status) options.emit(id);
      return current && projectProposal(current);
    }
    if (!digest) throw new Error("wiki_review_required");
    const row = revisions.get(owner, id);
    if (!row || row.fingerprint !== digest) return stale();
    if (row.status === "WRITING" || row.status === "UNKNOWN") throw new Error("wiki_revision_unknown");
    if (row.status !== "PENDING") {
      if (row.status !== "APPLIED" && row.status !== "CONFLICT_SAVED") return stale();
      inspect(row);
      return projectProposal(row);
    }
    try { validate(row, false); }
    catch {
      if (store.decideProposal(owner, id, "SUPERSEDED")) notify(id);
      return stale();
    }
    if (!revisions.beginWrite(owner, id, digest)) return stale();
    return projectProposal(publish(revisions.get(owner, id)!, false));
  }
  function recover() {
    for (const row of revisions.writing(owner)) {
      try {
        const actual = disk(row.target_rel_path)?.contentDigest ?? null;
        const written = actual === row.candidate_sha256;
        if (!written && actual !== row.base_content_sha256) stale();
        validate(row, written);
        publish(row, written);
      } catch {
        if (revisions.finish(owner, row.proposal_id, "UNKNOWN")) notify(row.proposal_id);
      }
    }
    for (const row of revisions.unnotified(owner)) notify(row.proposal_id);
  }
  return { review, apply, recover };
}
