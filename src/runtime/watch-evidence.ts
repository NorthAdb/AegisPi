import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import type { CognitiveOwner } from "../governance/cognitive-store.ts";
import { getResearchTask, researchCanRead } from "../governance/research.ts";
import { scanMemoryText } from "../governance/scanner.ts";
import { vaultVersion } from "../governance/vault-ledger.ts";
import type { WatchBasis, WatchOrigin } from "../governance/watch.ts";
import { createWikiRevisions } from "../governance/wiki-revisions.ts";
import { approvedPremises, matchesPremise, researchPremise } from "../capabilities/cognitive/watch-origins.ts";
import { createCognitiveDisclosure } from "./cognitive-disclosure.ts";
import type { AegisHostRuntime } from "./harness.ts";
import { createResearchEvidence } from "./research-evidence.ts";

const hidden = (): never => { throw new Error("watch_unavailable"); };
type Choice = { origin: WatchOrigin; decision: WatchBasis };
type Frozen = Omit<WatchBasis, "state" | "fingerprint">;

// These are internal host facts, not a wire projection or a reusable permit.
// The caller checks the watch's own epochs/revocation before every read.
// This layer separately re-opens each authorized upstream and the publication.
export function createWatchEvidence(host: AegisHostRuntime, owner: CognitiveOwner, guard: (text: string) => void) {
  const db = host.govDb;
  const now = () => (host.config.now ?? Date.now)();
  const revisions = createWikiRevisions(db);
  const research = createResearchEvidence(host, owner);
  function activeRoot() {
    const active = host.config.vaultWorkspace?.binding(db, owner);
    if (!active || active.trustProfile !== "standard" || active.id !== owner.vaultBinding) return hidden();
    return active.root;
  }
  function rootEpoch() {
    activeRoot();
    const row = db.prepare("SELECT scope_epoch FROM scopes WHERE scope_id=? AND EXISTS " +
      "(SELECT 1 FROM runtime_epochs WHERE runtime_epoch=? AND status='ACTIVE')").get(owner.scopeId, host.runtimeEpoch);
    if (!row) return hidden();
    return Number(row.scope_epoch);
  }
  function stamp(origin: WatchOrigin, evidenceId: string, frozen: Frozen) {
    const epoch = rootEpoch();
    return sha256Hex(canonicalJson([owner.principalId, owner.scopeId, owner.vaultBinding, host.runtimeEpoch,
      epoch, origin, evidenceId, frozen]));
  }
  function basis(origin: WatchOrigin, evidenceId: string, frozen: Frozen, edited = false): WatchBasis {
    const text = canonicalJson(frozen);
    guard(text);
    if (!scanMemoryText(text, { capacityChars: 256 * 1024 }).clean) return hidden();
    return { ...frozen, fingerprint: stamp(origin, evidenceId, frozen),
      state: edited ? "edited" : frozen.reviewAt !== null && frozen.reviewAt <= now() ? "expired" : "current" };
  }

  // A subsequent *approved* additive revision retaining these exact bytes
  // is not a manual edit. Require a complete chain, not just a matching prefix
  // or a current page with the same digest after an intervening edit.
  function retained(target: string, pageId: string, originalId: string) {
    for (let depth = 0; depth < 64; depth++) {
      if (pageId === originalId) return true;
      const rows = db.prepare("SELECT r.proposal_id FROM wiki_revisions r JOIN wiki_revision_events e " +
        "ON e.proposal_id=r.proposal_id WHERE r.principal_id=? AND r.scope_id=? AND r.vault_binding=? " +
        "AND r.target_rel_path=? AND r.status='APPLIED' AND e.event=? LIMIT 2")
        .all(owner.principalId, owner.scopeId, owner.vaultBinding, target, "wiki_published:" + pageId);
      if (rows.length !== 1) return false;
      const id = String(rows[0]!.proposal_id);
      const base = revisions.appliedEvidence(owner, id, pageId)?.snapshots.find(s => s.basis === "wiki_file");
      if (!base || !revisions.get(owner, id)?.proposed_content.startsWith(base.content)) return false;
      pageId = base.versionId;
    }
    return false;
  }

  function wiki(proposalId: string, old?: { origin: WatchOrigin; prior: WatchBasis }): Choice[] {
    rootEpoch();
    const row = revisions.get(owner, proposalId);
    if (!row || row.status !== "APPLIED" || row.origin_kind !== "ingest" ||
        sha256Hex(row.proposed_content) !== row.candidate_sha256) return hidden();
    const events = db.prepare("SELECT event FROM wiki_revision_events WHERE proposal_id=? " +
      "AND event GLOB 'wiki_published:*' LIMIT 2").all(proposalId);
    if (events.length !== 1) return hidden();
    const versionId = String(events[0]!.event).slice("wiki_published:".length);
    const published = vaultVersion(db, owner, versionId);
    if (!published?.fileId || published.kind !== "file" || published.path !== row.target_rel_path ||
        published.digest !== row.candidate_sha256) return hidden();
    const [raw, page] = research.prepare([row.origin_id], [row.target_rel_path], []).snapshots;
    const local = createCognitiveDisclosure(host, owner, "worker", activeRoot, guard);
    if (!raw || !page || !local.publicationSources(proposalId, row.candidate_sha256,
        row.target_rel_path, raw.versionId, true)) return hidden();
    const evidence = revisions.appliedEvidence(owner, proposalId, versionId);
    if (!evidence) {
      // The original local archive, current page and all upstream dependencies
      // still passed C1. A damaged immutable archive must not be silently
      // replaced by the current page or even the earlier cached quote.
      if (!old) return hidden();
      const { state: _, fingerprint, ...saved } = old.prior;
      if (saved.versionId !== versionId || stamp(old.origin, row.fingerprint, saved) !== fingerprint) return hidden();
      guard(saved.text);
      return [{ origin: old.origin, decision: { ...old.prior, state: "missing", quotes: [], anchors: [] } }];
    }
    const capture = evidence.snapshots.find(s => s.basis === "archived_body");
    if (!capture || capture.versionId !== raw.versionId || capture.content !== raw.content ||
        capture.contentSha256 !== raw.contentSha256 || capture.sourceId !== raw.sourceId) return hidden();
    const edited = !retained(row.target_rel_path, page.versionId, versionId);
    if (edited && !old) return hidden();
    return approvedPremises(db, owner, row.target_rel_path, evidence).flatMap(({ claimId, decision }) => {
      if (old?.origin.kind === "wiki" && old.origin.claimId !== claimId) return [];
      const origin: WatchOrigin = { kind: "wiki", proposalId, claimId };
      return [{ origin, decision: basis(origin, row.fingerprint, { versionId, ...decision }, edited) }];
    });
  }

  function gap(origin: Extract<WatchOrigin, { kind: "research" }>) {
    rootEpoch();
    const task = getResearchTask(db, origin);
    if (!task || !["completed", "partial"].includes(task.status) || !task.report ||
        task.principalId !== owner.principalId || task.vaultBinding !== owner.vaultBinding ||
        task.scopeId !== owner.scopeId || task.runtimeEpoch !== host.runtimeEpoch || !researchCanRead(db, task)) return hidden();
    const live = research.report(task);
    const saved = task.report as typeof live & { question?: string };
    if (saved.question !== undefined && saved.question !== task.request.question) return hidden();
    for (const key of Object.keys(live) as (keyof typeof live)[]) {
      if (canonicalJson(saved[key]) !== canonicalJson(live[key])) return hidden();
    }
    const premise = researchPremise(task.request.question, live, origin.gapIndex, task.updatedAt) ?? hidden();
    return basis(origin, task.intentHash, { ...premise, versionId: task.taskId + ":" + task.revision });
  }

  function choices(proposalId: string) {
    try { return wiki(proposalId); } catch { return hidden(); }
  }
  function resolve(origin: WatchOrigin, prior?: WatchBasis) {
    try {
      if (!origin || typeof origin !== "object" || Array.isArray(origin)) return hidden();
      let decision: WatchBasis;
      if (origin.kind === "wiki" && Object.keys(origin).length === 3) {
        const rows = wiki(origin.proposalId, prior ? { origin, prior } : undefined);
        decision = rows.find(c => c.origin.kind === "wiki" && c.origin.claimId === origin.claimId)?.decision ?? hidden();
      } else if (origin.kind === "research" && Object.keys(origin).length === 4) {
        decision = gap(origin);
      } else return hidden();
      if (prior && prior.fingerprint !== decision.fingerprint) return hidden();
      return decision;
    } catch { return hidden(); }
  }
  return { choices, resolve, accepts: matchesPremise };
}
