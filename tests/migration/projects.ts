import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { openGovernanceDb, withImmediateTx } from "../../src/governance/db.ts";
import { migrateProjects } from "../../src/governance/project-schema.ts";
import { killAt, schema, stopHere } from "../follow/store-fixture.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const marker = "v25-before-commit";
if (process.argv[2] === "--victim") {
  const db = new DatabaseSync(process.argv[3]!);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL");
  migrateProjects(db, (conn, fn) => withImmediateTx(conn, () => {
    fn();
    assert.equal(schema(conn), 25);
    assert.ok(conn.isTransaction);
    return stopHere(marker);
  }));
  assert.fail("missing precommit checkpoint");
}

const root = mkdtempSync(path.join(tmpdir(), "projects-"));
try {
  const file = path.join(root, "test.sqlite");
  writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
  for (const name of ["db","wiki-index-schema","wiki-revision-schema","research-schema","watch-schema"]) {
    writeFileSync(path.join(root, name + ".ts"),
      execFileSync("git", ["show", "ae1b43e:src/governance/" + name + ".ts"], { windowsHide: true }));
  }
  const legacy = await import(pathToFileURL(path.join(root, "db.ts")).href);
  const old: DatabaseSync = legacy.openGovernanceDb(file).db;
  assert.equal(schema(old), 24);
  old.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES('s',1,1);
    INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('e','trace','ACTIVE')`);
  const structure = (db: DatabaseSync) => db.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all();
  const before = structure(old);
  old.close();
  await killAt(import.meta.url, file, marker);
  const interrupted = new DatabaseSync(file);
  assert.equal(schema(interrupted), 24);
  assert.deepEqual(structure(interrupted), before);
  interrupted.exec("CREATE TABLE project_observations(collision)");
  interrupted.close();
  assert.throws(() => openGovernanceDb(file), /project_observations/);
  const failed = new DatabaseSync(file);
  assert.equal(schema(failed), 24);
  failed.exec("DROP TABLE project_observations");
  assert.deepEqual(structure(failed), before);
  failed.close();

  const { db } = openGovernanceDb(file);
  try {
    const blank = openGovernanceDb(":memory:").db;
    assert.equal(schema(blank), 25);
    assert.deepEqual(structure(db), structure(blank));
    blank.close();
    db.exec(`INSERT INTO projects(project_id,principal_id,scope_id,name,goal,created_at,updated_at)
      VALUES('a','p','s','same','goal',1,1),('b','p','s','same','goal',1,1)`);
    const update = db.prepare("UPDATE projects SET state_revision=state_revision+1 WHERE project_id='a' AND state_revision=1");
    const receipt = db.prepare("INSERT INTO project_receipts VALUES(?,?,?,?,'a',2,'edit',2)");
    const save = () => withImmediateTx(db, () => {
      assert.equal(update.run().changes, 1);
      receipt.run("p","s","key","a".repeat(64));
    });
    assert.throws(() => withImmediateTx(db, () => {
      update.run();
      receipt.run("wrong","s","key","a".repeat(64));
    }), /FOREIGN KEY/);
    save();
    assert.equal(update.run().changes, 0);
    assert.throws(() => receipt.run("p","s","key","b".repeat(64)), /UNIQUE/);
    const entry = db.prepare(`INSERT INTO project_entries VALUES('a','d',?,?,2,'decision','confirmed',
      'personal_judgment','body',NULL,NULL,?,2)`);
    entry.run(1,null,"{}");
    assert.throws(() => entry.run(3,2,null), /FOREIGN KEY/);
    assert.throws(() => entry.run(2,1,"[]"), /CHECK/);
    entry.run(2,1,null);
    assert.throws(() => db.exec("UPDATE project_entries SET body='changed'"), /append/);
    const link = db.prepare(`INSERT INTO project_sources VALUES(?,?,NULL,NULL,NULL,'conversation','c','1','e',2,NULL)`);
    link.run("l","a");
    assert.throws(() => link.run("other","b"), /UNIQUE/);
    const impact = db.prepare(`INSERT INTO project_impacts VALUES('a',?,'d',2,'topic',?,2,'change',3,'open',NULL)`);
    impact.run("i","first");
    assert.throws(() => impact.run("duplicate","first"), /UNIQUE/);
    impact.run("again","second");
    db.exec("UPDATE project_impacts SET disposition='ignored',handled_at=4 WHERE impact_id='i'");
    assert.throws(() => db.exec("INSERT INTO project_observations VALUES('b','event','l','i',0,1,3)"), /FOREIGN KEY/);
  } finally { db.close(); }
  const reopened = openGovernanceDb(file).db;
  try {
    assert.equal(schema(reopened), 25);
    assert.equal(reopened.prepare("SELECT state_revision FROM projects WHERE project_id='a'").get()?.state_revision, 2);
    assert.equal(reopened.prepare("SELECT disposition FROM project_impacts WHERE impact_id='i'").get()?.disposition, "ignored");
    assert.deepEqual(reopened.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(reopened.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  } finally { reopened.close(); }
  console.log("PASS v24 kill, collision, v25 blank, reopen, ownership, CAS, versions and recurrence");
} finally { await rmDirWithRetry(root); }
