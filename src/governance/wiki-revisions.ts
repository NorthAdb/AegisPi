import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import type { CognitiveItem, CognitiveOwner, WikiProposal } from "./cognitive-store.ts";
import { withImmediateTx } from "./db.ts";
import { vaultPolicyRevision, vaultSourceAt, vaultVersion } from "./vault-ledger.ts";

export type WikiSnapshot = {
  sourceId: string; versionId: string; basis: "archived_body" | "wiki_file";
  contentSha256: string; content: string; capturedAt: number;
  coverage: "complete" | "extracted" | "truncated" | "unknown";
  kind: string; restriction: string; parents: string[];
};
export type WikiAnchor = Pick<WikiSnapshot, "sourceId" | "versionId" | "basis" | "contentSha256"> & {
  startByte: number; endByte: number; headingPath?: string[];
};
export type WikiClaim = {
  claimId: string; text: string; subject: string; appliesTo: Record<string, unknown>;
  origin: "external_claim" | "personal_judgment" | "project_verified" | "unclassified";
  anchors: WikiAnchor[]; assessment: unknown; gaps: string[]; checkedAt: number;
};
export type WikiEvidence = { snapshots: WikiSnapshot[]; claims: WikiClaim[]; [key: string]: unknown };
export type WikiRevision = WikiProposal & {
  revision: number; policy_revision: string; evidence_sha256: string;
  candidate_sha256: string; fingerprint: string;
};
type ProposalInput = Pick<WikiProposal, "origin_kind" | "origin_id" | "target_rel_path" |
  "base_content_sha256" | "proposed_content" | "unified_diff" | "wikilinks_json" | "index_summary">;
export type CompileRequest = Pick<CognitiveItem, "item_id" | "status" | "compile_requested" | "pi_task_id">;
type Reference = Omit<WikiSnapshot, "content">;
type Final = "APPLIED" | "CONFLICT_SAVED" | "UNKNOWN" | "SUPERSEDED";
const partition = "principal_id=? AND scope_id=? AND vault_binding=?";
const scope = (owner: CognitiveOwner) => [owner.principalId, owner.scopeId, owner.vaultBinding];
const series = partition + " AND origin_kind=? AND origin_id=? AND target_key=?";
const invalid = (): never => { throw new Error("wiki_revision_invalid"); };
const targetKey = (path: string) => process.platform === "win32" ? path.toUpperCase() : path;
const reference = ({ content: _, ...ref }: WikiSnapshot): Reference => ref;

// No UTF-16 offsets, implicit normalization or byte replacements in frozen quotes.
export function wikiQuote(snapshot: WikiSnapshot, anchor: WikiAnchor) {
  const { startByte: start, endByte: end } = anchor;
  if (snapshot.versionId !== anchor.versionId || snapshot.sourceId !== anchor.sourceId ||
      snapshot.basis !== anchor.basis || snapshot.contentSha256 !== anchor.contentSha256 ||
      !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) invalid();
  const bytes = Buffer.from(snapshot.content, "utf8");
  if (end > bytes.byteLength || sha256Hex(snapshot.content) !== snapshot.contentSha256) invalid();
  const span = bytes.subarray(start, end);
  const text = span.toString("utf8");
  if (!span.equals(Buffer.from(text, "utf8"))) invalid();
  return text;
}

function fingerprint(owner: CognitiveOwner, row: WikiRevision) {
  return sha256Hex(canonicalJson([...scope(owner), row.origin_kind, row.origin_id, row.target_rel_path,
    row.proposal_id, row.revision, row.base_content_sha256, row.candidate_sha256, row.evidence_sha256,
    row.policy_revision, row.unified_diff, row.wikilinks_json, row.index_summary]));
}

function manifest(evidence: WikiEvidence) {
  return { ...evidence, snapshots: evidence.snapshots.map(reference) };
}

// Times record the first observation. A retry of that observation is not a new revision.
function identity(evidence: WikiEvidence) {
  return canonicalJson({ ...evidence,
    snapshots: evidence.snapshots.map(({ capturedAt: _, content: _body, ...ref }) => ref),
    claims: evidence.claims.map(({ checkedAt: _, ...claim }) => claim),
  });
}

function validate(db: DatabaseSync, owner: CognitiveOwner, input: ProposalInput, data: WikiEvidence,
  pending: boolean, current: boolean) {
  if (input.origin_kind !== "ingest" || !/^wiki\/topics\/(?!\.)[^/\\:\u0000-\u001f]{1,100}\.md$/u.test(input.target_rel_path) ||
      !input.proposed_content.trim() || input.proposed_content.length > 24_000 || (pending && !input.unified_diff) ||
      !data.snapshots.length || (pending && !data.claims.length)) invalid();
  const item = db.prepare(`SELECT raw_rel_path,content_sha256,source_kind FROM cognitive_items WHERE ${partition} AND item_id=?`)
    .get(...scope(owner), input.origin_id);
  if (!item?.raw_rel_path || !item.content_sha256) return invalid();
  const byVersion = new Map<string, WikiSnapshot>();
  let hasOrigin = false, hasBase = input.base_content_sha256 === null;
  for (const source of data.snapshots) {
    const version = vaultVersion(db, owner, source.versionId);
    // A retired target version may still be needed for conflict handling.
    // A retired original source can never authorize a new write.
    if (!version || version.kind !== "file" || (!version.current && (current || source.basis === "archived_body")) ||
        version.sourceId !== source.sourceId || version.restriction !== source.restriction ||
        !Number.isSafeInteger(source.capturedAt) || source.capturedAt < 0 ||
        (pending && (source.restriction === "local-only" || source.restriction === "unknown" ||
          source.coverage === "unknown" || source.coverage === "truncated")) ||
        canonicalJson(version.parents) !== canonicalJson(source.parents) ||
        source.contentSha256 !== sha256Hex(source.content) || Buffer.from(source.content).toString("utf8") !== source.content ||
        byVersion.has(source.versionId)) return invalid();
    if (source.basis === "archived_body") {
      // The ledger digest covers the whole archive. The earlier host row binds
      // its header-free representation; never compare one basis to the other.
      if (hasOrigin || version.path !== item.raw_rel_path + "/source.md" || source.kind !== item.source_kind ||
          source.contentSha256 !== item.content_sha256) invalid();
      hasOrigin = true;
    } else if (source.basis === "wiki_file" && version.digest === source.contentSha256) {
      if (hasBase || version.path !== input.target_rel_path || input.base_content_sha256 !== version.digest) invalid();
      hasBase = true;
    } else invalid();
    byVersion.set(source.versionId, source);
  }
  if (!hasOrigin || !hasBase) invalid();
  const claims = new Set<string>();
  for (const claim of data.claims) {
    if (!claim.claimId || claims.has(claim.claimId) || !claim.text.trim() ||
        !["external_claim", "personal_judgment", "project_verified", "unclassified"].includes(claim.origin) ||
        (pending && !claim.anchors.length)) invalid();
    claims.add(claim.claimId);
    for (const anchor of claim.anchors) wikiQuote(byVersion.get(anchor.versionId) ?? invalid(), anchor);
  }
}

// Internal, owner-scoped facts only. The runtime must re-read current sources,
// check disclosure/permissions and authorize display or effects separately.
export function createWikiRevisions(db: DatabaseSync) {
  const get = (owner: CognitiveOwner, id: string) =>
    db.prepare(`SELECT * FROM wiki_revisions WHERE ${partition} AND proposal_id=?`)
      .get(...scope(owner), id) as WikiRevision | undefined;
  const frozen = (owner: CognitiveOwner, ref: Reference): WikiSnapshot | undefined => {
    const row = db.prepare(`SELECT content, content_sha256, kind, captured_at, coverage, restriction, parents_json
      FROM wiki_frozen_sources WHERE ${partition} AND source_id=? AND version_id=? AND basis=?`)
      .get(...scope(owner), ref.sourceId, ref.versionId, ref.basis);
    if (!row || !(row.content instanceof Uint8Array)) return;
    const bytes = Buffer.from(row.content);
    const body = bytes.toString("utf8");
    if (!bytes.equals(Buffer.from(body)) || sha256Hex(body) !== row.content_sha256) return;
    return { sourceId: ref.sourceId, versionId: ref.versionId, basis: ref.basis, contentSha256: String(row.content_sha256),
      content: body, kind: String(row.kind), coverage: row.coverage as WikiSnapshot["coverage"],
      capturedAt: Number(row.captured_at), restriction: String(row.restriction), parents: JSON.parse(String(row.parents_json)) };
  };
  function freeze(owner: CognitiveOwner, snapshot: WikiSnapshot) {
    db.prepare(`INSERT INTO wiki_frozen_sources(principal_id,scope_id,vault_binding,source_id,version_id,
      basis,content_sha256,content,format,kind,captured_at,coverage,restriction,parents_json)
      VALUES(?,?,?,?,?,?,?,?,'utf-8',?,?,?,?,?)
      ON CONFLICT(principal_id,scope_id,vault_binding,source_id,version_id,basis) DO NOTHING`)
      .run(...scope(owner), snapshot.sourceId, snapshot.versionId, snapshot.basis, snapshot.contentSha256,
        Buffer.from(snapshot.content), snapshot.kind, snapshot.capturedAt, snapshot.coverage, snapshot.restriction, canonicalJson(snapshot.parents));
    const existing = frozen(owner, snapshot) ?? invalid();
    if (canonicalJson(reference(existing)) !== canonicalJson(reference({ ...snapshot, capturedAt: existing.capturedAt }))) invalid();
    return existing;
  }
  function evidence(owner: CognitiveOwner, id: string): WikiEvidence | undefined {
    const row = db.prepare(`SELECT evidence_json,evidence_sha256 FROM wiki_revisions WHERE ${partition} AND proposal_id=?`)
      .get(...scope(owner), id);
    if (!row || sha256Hex(String(row.evidence_json)) !== row.evidence_sha256) return;
    const data = JSON.parse(String(row.evidence_json));
    const snapshots: WikiSnapshot[] = [];
    for (const ref of data.snapshots) {
      const source = frozen(owner, ref);
      if (!source || canonicalJson(reference(source)) !== canonicalJson(ref)) return;
      snapshots.push(source);
    }
    return { ...data, snapshots };
  }
  function verify(owner: CognitiveOwner, id: string) {
    try {
      const row = get(owner, id);
      if (!row || row.policy_revision !== vaultPolicyRevision(db, owner) ||
          row.fingerprint !== fingerprint(owner, row) || row.candidate_sha256 !== sha256Hex(row.proposed_content)) return false;
      const data = evidence(owner, id);
      if (!data) return false;
      validate(db, owner, row, data, row.status === "PENDING" || row.status === "WRITING", false);
      return true;
    } catch { return false; }
  }
  // A historical classification is an immutable fact, not a reusable
  // approval. This host-only lookup requires a recorded publication and
  // gives no authority to display, disclose, approve or recover a write.
  // Live authorization of the page and ancestors is independently required.
  function appliedEvidence(owner: CognitiveOwner, id: string, versionId: string): WikiEvidence | undefined {
    try {
      const row = get(owner, id);
      if (row?.status !== "APPLIED" || row.fingerprint !== fingerprint(owner, row) ||
          row.candidate_sha256 !== sha256Hex(row.proposed_content) ||
          !db.prepare("SELECT 1 FROM wiki_revision_events WHERE proposal_id=? AND event=?")
            .get(id, "wiki_published:" + versionId)) return;
      const page = vaultVersion(db, owner, versionId);
      if (!page?.fileId || page.kind !== "file" || page.path !== row.target_rel_path ||
          page.digest !== row.candidate_sha256) return;
      const data = evidence(owner, id);
      if (!data) return;
      validate(db, owner, row, data, true, false);
      return data;
    } catch { return; }
  }
  return {
    get, evidence, verify, appliedEvidence,
    put(owner: CognitiveOwner, input: ProposalInput, evidenceInput: WikiEvidence, policyRevision: string,
      status: "PENDING" | "NEEDS_REVIEW" = "PENDING", recordSources?: (row: WikiRevision) => void,
      request?: CompileRequest, replaces?: string): WikiRevision {
      // Complete both a new result and an idempotent reuse inside this exact
      // transaction. A failed task CAS must roll back the ENTIRE revision.
      function complete(row: WikiRevision) {
        if (!request) return row;
        if (request.item_id !== input.origin_id || (request.status !== "LINKING" &&
            !(request.status === "READY" && request.compile_requested === 1))) invalid();
        const result = db.prepare(`UPDATE cognitive_items SET status='READY',compile_requested=0,error_code=NULL,updated_at=?
          WHERE ${partition} AND item_id=? AND status=? AND compile_requested=? AND pi_task_id IS ?
            AND (compile_requested=1 OR verdict IN ('must_read','worth_reading'))`)
          .run(Date.now(), ...scope(owner), request.item_id, request.status, request.compile_requested, request.pi_task_id);
        if (result.changes !== 1) throw new Error("wiki_revision_stale");
        return row;
      }
      return withImmediateTx(db, () => {
        if ((status !== "PENDING" && status !== "NEEDS_REVIEW") || policyRevision !== vaultPolicyRevision(db, owner)) invalid();
        const data: WikiEvidence = JSON.parse(JSON.stringify(evidenceInput));
        validate(db, owner, input, data, status === "PENDING", true);
        const key = [...scope(owner), input.origin_kind, input.origin_id, targetKey(input.target_rel_path)];
        const latest = db.prepare(`SELECT * FROM wiki_revisions WHERE ${series} ORDER BY revision DESC LIMIT 1`)
          .get(...key) as WikiRevision | undefined;
        if (latest?.status === "WRITING" || latest?.status === "UNKNOWN") throw new Error("wiki_revision_unresolved");
        const old = replaces ? get(owner, replaces) : undefined;
        if (replaces && (!old || old.origin_kind !== "ingest" || old.origin_id !== input.origin_id ||
            old.base_content_sha256 !== null || input.base_content_sha256 !== null ||
            !["PENDING", "NEEDS_REVIEW"].includes(old.status) || !verify(owner, replaces) ||
            (latest && latest.proposal_id !== replaces && latest.revision >= old.revision))) invalid();
        const candidate = sha256Hex(input.proposed_content);
        // An adverse recheck must not reuse a writable row, even if the
        // generated bytes and evidence are unchanged. Never promote on retry.
        if (latest && !(status === "NEEDS_REVIEW" && latest.status === "PENDING") &&
            latest.base_content_sha256 === input.base_content_sha256 && latest.candidate_sha256 === candidate &&
            latest.policy_revision === policyRevision && latest.target_rel_path === input.target_rel_path &&
            identity(evidence(owner, latest.proposal_id) ?? invalid()) === identity(data)) {
          if (!verify(owner, latest.proposal_id)) return invalid();
          return complete(latest);
        }
        data.snapshots = data.snapshots.map(snapshot => freeze(owner, snapshot));
        const json = canonicalJson(manifest(data));
        const row: WikiRevision = {
          ...input, proposal_id: randomUUID(), principal_id: owner.principalId, scope_id: owner.scopeId,
          vault_binding: owner.vaultBinding, revision: (old?.revision ?? latest?.revision ?? 0) + 1, policy_revision: policyRevision,
          candidate_sha256: candidate, evidence_sha256: sha256Hex(json), fingerprint: "", status,
          created_at: Date.now(), decided_at: null, conflict_rel_path: null,
        };
        row.fingerprint = fingerprint(owner, row);
        if (old) db.prepare("UPDATE wiki_revisions SET status='SUPERSEDED',decided_at=? WHERE proposal_id=?")
          .run(row.created_at, old.proposal_id);
        db.prepare(`UPDATE wiki_revisions SET status='SUPERSEDED',decided_at=?
          WHERE ${series} AND status IN ('PENDING','NEEDS_REVIEW')`).run(row.created_at, ...key);
        db.prepare(`INSERT INTO wiki_revisions(proposal_id,principal_id,scope_id,vault_binding,origin_kind,origin_id,
          target_key,target_rel_path,revision,base_content_sha256,proposed_content,candidate_sha256,
          unified_diff,wikilinks_json,index_summary,evidence_json,evidence_sha256,policy_revision,fingerprint,status,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(row.proposal_id, ...key, row.target_rel_path, row.revision, row.base_content_sha256, row.proposed_content,
            row.candidate_sha256, row.unified_diff, row.wikilinks_json, row.index_summary, json, row.evidence_sha256,
            policyRevision, row.fingerprint, status, row.created_at);
        // Keep disclosure lineage in the same transaction as the frozen facts.
        // A crash here must leave the preceding pending revision intact.
        recordSources?.(row);
        return complete(get(owner, row.proposal_id)!);
      });
    },
    beginWrite(owner: CognitiveOwner, id: string, expected: string) {
      return withImmediateTx(db, () => {
        if (!verify(owner, id)) return false;
        return db.prepare(`UPDATE wiki_revisions SET status='WRITING' WHERE ${partition}
          AND proposal_id=? AND status='PENDING' AND fingerprint=?`).run(...scope(owner), id, expected).changes === 1;
      });
    },
    finish(owner: CognitiveOwner, id: string, state: Final, conflictPath: string | null = null) {
      if (!["APPLIED", "CONFLICT_SAVED", "UNKNOWN", "SUPERSEDED"].includes(state) ||
          (state === "CONFLICT_SAVED" ? !conflictPath : conflictPath !== null)) return false;
      return withImmediateTx(db, () => {
        const now = Date.now();
        const changed = db.prepare(`UPDATE wiki_revisions SET status=?,decided_at=?,conflict_rel_path=?
          WHERE ${partition} AND proposal_id=? AND status='WRITING'`)
          .run(state, now, conflictPath, ...scope(owner), id).changes === 1;
        if (changed && state === "APPLIED") {
          // Pin the actual observed publication, never infer it from a
          // matching page digest after a later hand edit or replacement.
          const row = get(owner, id)!;
          const page = vaultSourceAt(db, owner, row.target_rel_path);
          if (page?.fileId && page.digest === row.candidate_sha256) {
            db.prepare("INSERT INTO wiki_revision_events(proposal_id,event,created_at) VALUES(?,?,?)")
              .run(id, "wiki_published:" + page.versionId, now);
          }
        }
        return changed;
      });
    },
    writing(owner: CognitiveOwner) {
      return db.prepare(`SELECT * FROM wiki_revisions WHERE ${partition} AND status='WRITING'`)
        .all(...scope(owner)) as WikiRevision[];
    },
    unnotified(owner: CognitiveOwner) {
      return db.prepare(`SELECT * FROM wiki_revisions r WHERE ${partition} AND status IN ('APPLIED','CONFLICT_SAVED','UNKNOWN')
        AND NOT EXISTS (SELECT 1 FROM wiki_revision_events e WHERE e.proposal_id=r.proposal_id AND event='wiki_proposal_updated')`)
        .all(...scope(owner)) as WikiRevision[];
    },
    pendingCreationNotices(owner: CognitiveOwner) {
      return db.prepare(`SELECT proposal_id FROM wiki_revisions r WHERE ${partition}
        AND status IN ('PENDING','NEEDS_REVIEW')
        AND NOT EXISTS (SELECT 1 FROM wiki_revision_events e WHERE e.proposal_id=r.proposal_id AND event='wiki_proposal_created')`)
        .all(...scope(owner)) as { proposal_id: string }[];
    },
    // Only enqueue synchronously into the host's (event,id) Map. No I/O or
    // awaits here. SSE drains it on a later turn and reconnects via snapshot.
    // A crash before enqueue completes rolls back the receipt.
    markNotified(owner: CognitiveOwner, id: string, event: string, enqueue?: () => void) {
      if (event !== "wiki_proposal_created" && event !== "wiki_proposal_updated") return false;
      return withImmediateTx(db, () => {
        const inserted = db.prepare(`INSERT OR IGNORE INTO wiki_revision_events(proposal_id,event,created_at)
          SELECT proposal_id,?,? FROM wiki_revisions WHERE ${partition} AND proposal_id=?`)
          .run(event, Date.now(), ...scope(owner), id).changes === 1;
        if (inserted) enqueue?.();
        return inserted;
      });
    },
  };
}
