import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const root = mkdtempSync(path.join(tmpdir(), "cognitive-store-"));
const gov = path.join(root, "fixture.sqlite");
try {
  const actor = { principalId: "owner", scopeId: "scope:default", vaultBinding: "fixture" };
  for (const reopening of [false, true]) {
    const { db, pragmas } = openGovernanceDb(gov);
    try {
      assert.equal(pragmas.journalMode, "wal");
      assert.equal(db.prepare("PRAGMA synchronous").get()?.synchronous, 2);
      assert.equal(db.prepare("PRAGMA foreign_keys").get()?.foreign_keys, 1);
      assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 5000);
      if (!reopening) db.exec("INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES('scope:default',1,1)");
      const repository = createCognitiveStore(db);
      const entry = { kind: "batch_paste" as const, text: "Synthetic source", title: "Quartz", hash: "a".repeat(64), url: null };
      assert.equal(repository.enqueue(actor, entry).duplicate, reopening);
      assert.equal(repository.enqueue(actor, entry).duplicate, true);
      assert.equal(repository.enqueue({ ...actor, principalId: "observer" }, entry).duplicate, reopening);
      assert.throws(() => db.exec("UPDATE cognitive_items SET status = 'UNKNOWN'"), /CHECK constraint/);
      assert.throws(() => db.exec("UPDATE cognitive_items SET verdict = 'unknown'"), /CHECK constraint/);
      assert.throws(() => db.exec(`
        INSERT INTO wiki_proposals (proposal_id,principal_id,scope_id,origin_kind,origin_id,target_rel_path,proposed_content,
          unified_diff,wikilinks_json,status,created_at,vault_binding,index_summary)
        VALUES ('p','owner','scope:default','ingest','i','wiki/topics/Quartz.md','Quartz','diff','[]','UNKNOWN',1,'fixture','Quartz')
      `), /CHECK constraint/);
      assert.throws(() => db.exec("INSERT INTO radar_sources VALUES ('s','owner','scope:default','unknown','x','x',NULL,5,NULL,NULL,NULL,0,1)"), /CHECK constraint/);
      const briefing = { briefing_id: "fixture-briefing", date_key: "2026-12-06", rel_path: "briefings/fixture.md",
        highlights_json: "[]", matched_topics_json: "[]", sentinel_hits_json: "[]", cost_mu: 0, created_at: 1 };
      assert.equal(repository.putBriefing(actor, briefing), !reopening);
      assert.equal(repository.putBriefing(actor, { ...briefing, briefing_id: "duplicate-date" }), false);
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    } finally { db.close(); }
  }
  console.log("PASS cognitive store constraints and restart");
} finally { await rmDirWithRetry(root); }
