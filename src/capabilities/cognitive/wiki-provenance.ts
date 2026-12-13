import type { DatabaseSync } from "node:sqlite";
import { canonicalJson } from "../../governance/canonical.ts";
import type { CognitiveOwner } from "../../governance/cognitive-store.ts";
import { vaultSourceAt, vaultVersion } from "../../governance/vault-ledger.ts";
import { createWikiRevisions, type WikiClaim, type WikiSnapshot } from "../../governance/wiki-revisions.ts";
import { anchorOf, readWikiAnchor, type WikiRecordOrigins } from "./wiki-anchors.ts";
import { factsOf } from "./wiki-facts.ts";

type Link = { base: WikiSnapshot; claims: WikiClaim[] };

// A file with external parents is never a new original. Follow the exact
// publication events back to an approved, byte-preserving local prefix.
// This is not an authorization gate: the caller must also check the live
// target and every inherited source on disclosure and again on publication.
export function wikiRecordOrigins(db: DatabaseSync, owner: CognitiveOwner, target: string,
  previous: WikiSnapshot | null): WikiRecordOrigins | undefined {
  if (!previous?.parents.length || !/^[\t \uFEFF]*(?:project-test|personal-decision):/mu.test(previous.content)) return;
  const revisions = createWikiRevisions(db);
  const published = db.prepare(`SELECT r.proposal_id FROM wiki_revisions r
    JOIN wiki_revision_events e ON e.proposal_id=r.proposal_id
    WHERE r.principal_id=? AND r.scope_id=? AND r.vault_binding=? AND r.target_rel_path=?
      AND r.status='APPLIED' AND r.candidate_sha256=? AND e.event=? LIMIT 2`);
  const chain: Link[] = [];
  let page = previous;
  while (page.parents.length) {
    if (chain.length >= 64 || page.basis !== "wiki_file" || page.kind !== "wiki") return;
    const matches = published.all(owner.principalId, owner.scopeId, owner.vaultBinding, target,
      page.contentSha256, "wiki_published:" + page.versionId);
    if (matches.length !== 1) return;
    const id = String(matches[0]!.proposal_id);
    const revision = revisions.get(owner, id);
    const evidence = revisions.appliedEvidence(owner, id, page.versionId);
    const base = evidence?.snapshots.find(s => s.basis === "wiki_file");
    const capture = evidence?.snapshots.find(s => s.basis === "archived_body");
    const version = vaultVersion(db, owner, page.versionId);
    const proposal = vaultSourceAt(db, owner, id, "proposal");
    if (!revision || !evidence || !base || !capture || !version?.fileId || !proposal ||
        version.path !== target || version.kind !== "file" || version.sourceId !== page.sourceId ||
        version.digest !== page.contentSha256 || version.restriction !== page.restriction ||
        canonicalJson(version.parents) !== canonicalJson(page.parents) || base.sourceId !== page.sourceId ||
        base.kind !== "wiki" || base.coverage !== "complete" || !["normal", "private"].includes(base.restriction) ||
        proposal.digest !== page.contentSha256 || !proposal.parents.includes(base.versionId) ||
        !proposal.parents.includes(capture.versionId) || revision.proposed_content !== page.content ||
        page.content.length <= base.content.length || !page.content.startsWith(base.content)) return;
    const expected = [...new Set(proposal.parents.flatMap(parent =>
      parent === base.versionId ? base.parents : [parent]))].sort();
    if (canonicalJson(expected) !== canonicalJson(page.parents)) return;
    chain.push({ base, claims: evidence.claims });
    page = base;
  }

  // Parse the original record again. A prior label, a matching filename,
  // a pasted JSON line or a matching page digest alone proves nothing.
  const records = new Map<number, { versionId: string; digest: string; text: string;
    original: ReturnType<typeof anchorOf> }>();
  for (const fact of factsOf(page)) {
    if (!fact.record) continue;
    const { start, end, text } = fact.unit;
    const original = anchorOf(page, start, end);
    if (readWikiAnchor(page, original) !== text) continue;
    const retained = chain.every(({ base, claims }) => {
      const anchor = anchorOf(base, start, end);
      const matches = claims.filter(claim => claim.anchors.length === 1 &&
        canonicalJson(claim.anchors[0]) === canonicalJson(anchor));
      return matches.length === 1 && matches[0]!.origin === fact.origin && matches[0]!.subject === fact.subject &&
        matches[0]!.text === fact.record!.claim && readWikiAnchor(base, anchor) === text;
    });
    if (retained) records.set(start, {
      versionId: previous.versionId, digest: previous.contentSha256, text, original,
    });
  }
  return records;
}
