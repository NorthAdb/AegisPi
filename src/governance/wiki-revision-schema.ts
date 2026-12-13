import type { DatabaseSync } from "node:sqlite";
import type { withImmediateTx } from "./db.ts";

// Never rewrite the v19 series key: it is still used by lint and old links.
// The view is deliberately limited to the old projection; frozen evidence
// requires a separate owner-scoped lookup with current authorization.
export function migrateWikiRevisions(db: DatabaseSync, transaction: typeof withImmediateTx) {
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version() >= 22) return;
  transaction(db, () => {
    if (version() >= 22) return;
    if (version() !== 21) throw new Error("Wiki revision migration requires schema 21");
    db.exec(`
      CREATE TABLE wiki_frozen_sources (
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes(scope_id), vault_binding TEXT NOT NULL,
        source_id TEXT NOT NULL, version_id TEXT NOT NULL REFERENCES vault_versions(version_id),
        basis TEXT NOT NULL CHECK (basis IN ('archived_body','wiki_file')),
        content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
        content BLOB NOT NULL CHECK(typeof(content)='blob'),
        format TEXT NOT NULL CHECK(format='utf-8'),
        kind TEXT NOT NULL, captured_at INTEGER NOT NULL,
        coverage TEXT NOT NULL CHECK(coverage IN ('complete','extracted','truncated','unknown')),
        restriction TEXT NOT NULL CHECK(restriction IN ('normal','private','unknown','local-only')),
        parents_json TEXT NOT NULL CHECK(json_valid(parents_json) AND json_type(parents_json)='array'),
        PRIMARY KEY(principal_id,scope_id,vault_binding,source_id,version_id,basis)
      ) WITHOUT ROWID;

      CREATE TABLE wiki_revisions (
        proposal_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes(scope_id), vault_binding TEXT NOT NULL,
        origin_kind TEXT NOT NULL CHECK(origin_kind='ingest'),
        origin_id TEXT NOT NULL REFERENCES cognitive_items(item_id),
        target_rel_path TEXT NOT NULL, target_key TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision>0),
        base_content_sha256 TEXT CHECK(base_content_sha256 IS NULL OR length(base_content_sha256)=64),
        proposed_content TEXT NOT NULL, candidate_sha256 TEXT NOT NULL CHECK(length(candidate_sha256)=64),
        unified_diff TEXT NOT NULL, wikilinks_json TEXT NOT NULL, index_summary TEXT NOT NULL,
        evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json) AND json_type(evidence_json)='object'),
        evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256)=64),
        policy_revision TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE CHECK(length(fingerprint)=64),
        status TEXT NOT NULL CHECK(status IN ('PENDING','NEEDS_REVIEW','WRITING','UNKNOWN',
          'APPLIED','CONFLICT_SAVED','REJECTED','SUPERSEDED')),
        created_at INTEGER NOT NULL, decided_at INTEGER, conflict_rel_path TEXT,
        UNIQUE(principal_id,scope_id,vault_binding,origin_kind,origin_id,target_key,revision)
      );
      CREATE UNIQUE INDEX wiki_revision_active ON wiki_revisions(
        principal_id,scope_id,vault_binding,origin_kind,origin_id,target_key
      ) WHERE status IN ('PENDING','NEEDS_REVIEW','WRITING','UNKNOWN');
      CREATE INDEX wiki_revision_queue ON wiki_revisions(principal_id,scope_id,vault_binding,status,created_at DESC);
      CREATE TABLE wiki_revision_events (
        proposal_id TEXT NOT NULL REFERENCES wiki_revisions(proposal_id),
        event TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY(proposal_id,event)
      ) WITHOUT ROWID;

      UPDATE wiki_proposals SET status='SUPERSEDED', decided_at=unixepoch('subsec')*1000 WHERE status='PENDING';
      CREATE VIEW wiki_all_proposals AS
        SELECT proposal_id,principal_id,scope_id,vault_binding,origin_kind,origin_id,target_rel_path,
          base_content_sha256,proposed_content,unified_diff,wikilinks_json,index_summary,status,created_at,decided_at,
          conflict_rel_path FROM wiki_proposals
        UNION ALL
        SELECT proposal_id,principal_id,scope_id,vault_binding,origin_kind,origin_id,target_rel_path,
          base_content_sha256,proposed_content,unified_diff,wikilinks_json,index_summary,status,created_at,decided_at,
          conflict_rel_path FROM wiki_revisions;
      PRAGMA user_version = 22;
    `);
  });
}
