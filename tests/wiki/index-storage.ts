import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openGovernanceDb, withImmediateTx } from "../../src/governance/db.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegis-wiki-migration-"));
const file = path.join(root, "fixture.sqlite");
const schema = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
const authority = (db: DatabaseSync) => ["vault_versions", "vault_policy", "vault_revocations"].map(
  table => db.prepare("SELECT * FROM " + table).all());
try {
  const seed = openGovernanceDb(file).db;
  seed.exec(`
    INSERT INTO vault_policy VALUES('p','s','v','revision');
    INSERT INTO vault_versions VALUES('ver','src','p','s','v','file','note.md','note.md',NULL,'digest','local-only','[]',1,1);
    INSERT INTO vault_revocations VALUES('old','p','s',1);
  `);
  const before = authority(seed);
  seed.close();
  const openIndex = () => openGovernanceDb(file);
  for (const first of [true, false]) {
    const { db } = openIndex();
    try {
      assert.equal(schema(db), 5000);
      assert.deepEqual(authority(db), before);
      assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'wiki_pages_fts%'").get()?.n, 0);
      if (first) {
        db.exec(`INSERT INTO wiki_index_docs VALUES(1,'p','s','v','note.md','d','ver'),(2,'other','s','v','note.md','e','other');
          INSERT INTO wiki_index_blocks VALUES(1,1,0,6,'[]'),(2,1,6,12,'["Title"]'),(3,2,0,6,'[]');
          INSERT INTO wiki_index_fts(rowid,terms) VALUES(1,'微信'),(2,'检索'),(3,'微信')`);
        assert.throws(() => db.exec("INSERT INTO wiki_index_docs VALUES(3,'p','s','v','note.md','d','ver')"), /UNIQUE/);
        assert.throws(() => db.exec("INSERT INTO wiki_index_blocks VALUES(4,1,12,10,'[]')"), /CHECK/);
        assert.throws(() => db.exec("INSERT INTO wiki_index_blocks VALUES(4,3,0,7,'[]')"), /FOREIGN KEY/);
      }
      const matching = () => db.prepare(
        "SELECT rowid FROM wiki_index_fts WHERE wiki_index_fts MATCH '微信' ORDER BY rowid").all().map(row => row.rowid);
      assert.deepEqual(matching(), [1, 3]);
      if (!first) {
        assert.throws(() => withImmediateTx(db, () => {
          db.exec(`DELETE FROM wiki_index_docs WHERE id=1;
            INSERT INTO wiki_index_docs VALUES(1,'p','s','v','note.md','replacement','ver2');
            INSERT INTO wiki_index_blocks VALUES(1,1,0,6,'[]');
            INSERT INTO wiki_index_fts(rowid,terms) VALUES(1,'新版')`);
          throw new Error("interrupted replacement");
        }), /interrupted replacement/);
        assert.deepEqual(matching(), [1, 3]);
        assert.equal(db.prepare("SELECT version_id FROM wiki_index_docs WHERE id=1").get()?.version_id, "ver");
        assert.equal(db.prepare("SELECT count(*) n FROM wiki_index_fts WHERE wiki_index_fts MATCH '新版'").get()?.n, 0);
        db.exec("DELETE FROM wiki_index_docs WHERE id=1");
        assert.deepEqual(matching(), [3]);
        for (const table of ["wiki_index_docs", "wiki_index_blocks", "wiki_index_fts"]) {
          assert.equal(db.prepare("SELECT count(*) n FROM " + table).get()?.n, 1);
        }
        db.exec("DELETE FROM wiki_index_docs");
        assert.deepEqual(matching(), []);
        db.exec(`INSERT INTO wiki_index_docs VALUES(1,'p','s','v','note.md','replacement','ver2');
          INSERT INTO wiki_index_blocks VALUES(1,1,0,6,'[]');
          INSERT INTO wiki_index_fts(rowid,terms) VALUES(1,'微信')`);
        assert.deepEqual(matching(), [1]);
        assert.deepEqual(authority(db), before);
        assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      }
    } finally { db.close(); }
  }
  console.log(JSON.stringify({ status: "PASS", schema: 5000, preservedAuthority: true,
    staleTerms: 0, node: process.version, sqlite: process.versions.sqlite }));
} finally { await rmDirWithRetry(root); }
