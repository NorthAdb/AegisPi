import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { openGovernanceDb, withImmediateTx } from "../../src/governance/db.ts";
import { historicalGovernance } from "../support/historical-governance.ts";
import { migrateContinuity } from "../../src/governance/continuity-schema.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { migrateProjects } from "../../src/governance/project-schema.ts";
import { killAt, schema, stopHere } from "../follow/store-fixture.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const marker = "v25-before-commit";
const nextMarker = "v26-before-commit";
const actor = { principalId: "p", scopeId: "s" };
const intent = { action: "edit", receipt: "same", projectId: "a", expectedRevision: 1, name: "Edited", goal: "" } as const;
if (process.argv[2] === "--open" || process.argv[2] === "--save") {
  const db = openGovernanceDb(process.argv[3]!).db;
  assert.equal(schema(db), 26);
  if (process.argv[2] === "--save") assert.equal(createProjectStore(db, () => true).save(actor,intent).revision,2);
  db.close();
  process.exit(0);
}
if (process.argv[2] === "--victim") {
  const db = new DatabaseSync(process.argv[3]!);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL");
  const next = process.argv[4] === nextMarker;
  (next ? migrateContinuity : migrateProjects)(db, (conn, fn) => withImmediateTx(conn, () => {
    fn();
    assert.equal(schema(conn), next ? 26 : 25);
    assert.ok(conn.isTransaction);
    return stopHere(next ? nextMarker : marker);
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
  const upcoming = path.join(root, "upcoming.sqlite");
  const prior = (await historicalGovernance(root, 25)).database.openGovernanceDb(upcoming).db;
  assert.equal(schema(prior), 25);
  prior.exec(`
    INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES('s',1,1);
    INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('e','trace','ACTIVE');
    INSERT INTO projects(project_id,principal_id,scope_id,name,goal,created_at,updated_at)
      VALUES('a','p','s','A','goal',1,1),('b','p','s','B','goal',1,1);
    INSERT INTO conversation_sources VALUES('old','e','c','p','project_context','a','nonce','','digest','{}','[]',1);
    INSERT INTO audit_events(entity_type,entity_id,event_key,event_type,occurred_at) VALUES('project','a','old','confirmed',1);
  `);
  for (const kind of ["persona","memory","workspace","github_mcp"])
    prior.prepare("INSERT INTO model_disclosure_grants VALUES(?,'p','s',?,'*','fake','m','http://localhost','router',1,NULL)").run(kind,kind);
  const rows = (db: DatabaseSync) => ["scopes","projects","model_disclosure_grants","conversation_sources","audit_events"]
    .map(table => db.prepare("SELECT * FROM " + table + " ORDER BY rowid").all());
  const original = rows(prior), objects = structure(prior);
  prior.close();
  await killAt(import.meta.url, upcoming, nextMarker);
  const raw = new DatabaseSync(upcoming);
  assert.equal(schema(raw), 25);
  assert.deepEqual(structure(raw), objects);
  assert.deepEqual(rows(raw), original);
  raw.exec("CREATE TABLE continuity_grants(collision)");
  raw.close();
  assert.throws(() => openGovernanceDb(upcoming), /continuity_grants/);
  const retry = new DatabaseSync(upcoming);
  assert.equal(schema(retry), 25);
  retry.exec("DROP TABLE continuity_grants");
  assert.deepEqual(structure(retry), objects);
  assert.deepEqual(rows(retry), original);
  retry.exec("DROP TRIGGER project_policy_revoked");
  retry.close();
  const race = (mode: string) => Promise.all([1,2].map(() => new Promise<void>((resolve,reject) => {
    const worker = spawn(process.execPath, [process.argv[1]!, mode, upcoming], {windowsHide:true,stdio:"inherit"});
    worker.once("error",reject).once("close",code => code === 0 ? resolve() : reject(Error("open " + code)));
  })));
  await race("--open");
  const current = openGovernanceDb(upcoming).db;
  assert.equal(schema(current), 26);
  assert.deepEqual(rows(current), original);
  assert.ok(current.prepare("SELECT 1 FROM sqlite_schema WHERE name='project_policy_revoked'").get());
  for (const table of ["directory_bindings","continuity_grants"])
    assert.equal(current.prepare("SELECT 1 FROM " + table).get(), undefined);
  current.exec(`UPDATE scopes SET allowed_principals_json='["p"]' WHERE scope_id='s'`);
  await race("--save");
  assert.equal(current.prepare("SELECT count(*) n FROM project_receipts WHERE project_id='a'").get()?.n,1);
  const projects = createProjectStore(current,() => true);
  assert.equal(projects.get(actor,"a").revision,2);
  assert.throws(() => projects.save(actor,{...intent,receipt:"stale"}), /project_changed/);
  assert.throws(() => projects.save(actor,{...intent,name:"collision"}), /receipt_reused/);
  current.exec("INSERT INTO directory_bindings VALUES('dir','p','s','a','root','inode',1,NULL)");
  const grant = current.prepare(`INSERT INTO continuity_grants(grant_id,principal_id,scope_id,scope_epoch,
    project_id,binding_id,generation,operation,purpose,account_digest,version_digest,include_future,exclusions,
    revision,created_at) VALUES(?,'p','s',1,?,'dir',?,'delegate','local',?,?,0,'ordinary-v1',1,1)`);
  const allow = (project: string, generation: number) => grant.run("g",project,generation,"a".repeat(64),"b".repeat(64));
  assert.throws(() => allow("b",1), /invalid directory binding/);
  assert.throws(() => allow("a",2), /invalid directory binding/);
  allow("a",1);
  assert.throws(() => current.exec("UPDATE continuity_grants SET project_id='b'"), /replace grant/);
  assert.throws(() => current.exec("UPDATE directory_bindings SET root='other'"), /invalid directory revision/);
  current.exec("UPDATE directory_bindings SET generation=2, detached_at=2");
  assert.ok(current.prepare("SELECT revoked_at FROM continuity_grants").get()?.revoked_at);
  assert.throws(() => current.exec("UPDATE continuity_grants SET revoked_at=NULL"), /already revoked/);
  assert.throws(() => allow("a",2), /invalid directory binding/);
  const future = path.join(root,"future.sqlite");
  const unknown = new DatabaseSync(future);
  unknown.exec("PRAGMA user_version=27");
  unknown.close();
  assert.throws(() => openGovernanceDb(future), /Unsupported/);
  const untouched = new DatabaseSync(future,{readOnly:true});
  assert.equal(schema(untouched),27);
  assert.deepEqual(structure(untouched),[]);
  untouched.close();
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
    assert.equal(schema(blank), 26);
    assert.deepEqual(structure(db), structure(blank));
    assert.deepEqual(structure(current), structure(blank));
    current.close();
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
    assert.equal(schema(reopened), 26);
    assert.equal(reopened.prepare("SELECT state_revision FROM projects WHERE project_id='a'").get()?.state_revision, 2);
    assert.equal(reopened.prepare("SELECT disposition FROM project_impacts WHERE impact_id='i'").get()?.disposition, "ignored");
    assert.deepEqual(reopened.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(reopened.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  } finally { reopened.close(); }
  console.log("PASS v24/v25 kill, rollback, concurrent reopen, v27 rejection, collision, v26 blank, reopen, ownership, CAS, versions and recurrence");
} finally { await rmDirWithRetry(root); }
