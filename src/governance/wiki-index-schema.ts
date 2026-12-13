import type { DatabaseSync } from "node:sqlite";
import type { withImmediateTx } from "./db.ts";

export function migrateWikiIndex(db: DatabaseSync, transaction: typeof withImmediateTx): void {
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version() >= 21) return;
  transaction(db, () => {
    if (version() >= 21) return;
    if (version() !== 20) throw new Error("Wiki index migration requires schema 20");
    db.exec(`
      DELETE FROM wiki_pages_fts;
      CREATE TABLE wiki_index_docs (
        id INTEGER PRIMARY KEY,
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL, vault_binding TEXT NOT NULL,
        rel_path TEXT NOT NULL, digest TEXT NOT NULL, version_id TEXT NOT NULL,
        UNIQUE(principal_id,scope_id,vault_binding,rel_path)
      );
      CREATE TABLE wiki_index_blocks (
        id INTEGER PRIMARY KEY,
        doc_id INTEGER NOT NULL REFERENCES wiki_index_docs(id) ON DELETE CASCADE,
        start_byte INTEGER NOT NULL CHECK(start_byte >= 0),
        end_byte INTEGER NOT NULL CHECK(end_byte > start_byte),
        heading_json TEXT NOT NULL CHECK(json_valid(heading_json) AND json_type(heading_json)='array'),
        UNIQUE(doc_id,start_byte)
      );
      CREATE VIRTUAL TABLE wiki_index_fts USING fts5(terms,tokenize='unicode61');
      CREATE TRIGGER wiki_index_remove_terms AFTER DELETE ON wiki_index_blocks BEGIN
        DELETE FROM wiki_index_fts WHERE rowid=old.id;
      END;
      PRAGMA user_version = 21;
    `);
  });
}
