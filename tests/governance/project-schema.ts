import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openGovernanceDb, withImmediateTx } from "../../src/governance/db.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { schema } from "../follow/store-fixture.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const actor = { principalId: "p", scopeId: "s" };
const intent = { action: "edit", receipt: "same", projectId: "a", expectedRevision: 1, name: "Edited", goal: "" } as const;
if (process.argv[2] === "--open" || process.argv[2] === "--save") {
  if (process.argv[4] === "--signal") writeSync(1, "1");
  const { db, pragmas } = openGovernanceDb(process.argv[3]!);
  assert.equal(pragmas.busyTimeout, 5000);
  assert.equal(pragmas.journalMode, "wal");
  assert.equal(schema(db), 5000);
  if (process.argv[2] === "--save") assert.equal(createProjectStore(db, () => true).save(actor,intent).revision,2);
  db.close();
  process.exit(0);
}
const root = mkdtempSync(path.join(tmpdir(), "projects-"));
try {
  const file = path.join(root, "test.sqlite");
  const old: DatabaseSync = openGovernanceDb(file).db;
  old.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES('s',1,1);
    INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('e','trace','ACTIVE')`);
  old.close();
  const structure = (db: DatabaseSync) => db.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all();
  const upcoming = path.join(root, "upcoming.sqlite");
  const prior = openGovernanceDb(upcoming).db;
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
  const original = rows(prior);
  prior.close();
  // Hold a real SQLite lock past the child's startup. With a checkpointed
  // file the first lock is taken at journal_mode; live WAL also locks inspection.
  for (const liveWal of [false, true]) {
    const holder = new DatabaseSync(upcoming);
    let closed;
    try {
      holder.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE");
      if (liveWal) holder.exec("PRAGMA user_version=5000; COMMIT; BEGIN EXCLUSIVE");
      const worker = spawn(process.execPath, [process.argv[1]!, "--open", upcoming, "--signal"],
        {windowsHide:true, stdio:["ignore","pipe","inherit"]});
      closed = once(worker, "close");
      const ready = await Promise.race([once(worker.stdout, "data"), closed]);
      assert.ok(Buffer.isBuffer(ready[0]));
      await delay(250);
    } finally {
      holder.close();
    }
    assert.deepEqual(await closed, [0, null]);
  }
  console.log("PASS concurrent open waits for checkpointed and live WAL locks");
  const race = (mode: string) => Promise.all([1,2].map(() => new Promise<void>((resolve,reject) => {
    const worker = spawn(process.execPath, [process.argv[1]!, mode, upcoming], {windowsHide:true,stdio:"inherit"});
    worker.once("error",reject).once("close",code => code === 0 ? resolve() : reject(Error("open " + code)));
  })));
  await race("--open");
  const current = openGovernanceDb(upcoming).db;
  assert.equal(schema(current), 5000);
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
  const { db } = openGovernanceDb(file);
  try {
    const blank = openGovernanceDb(":memory:").db;
    assert.equal(schema(blank), 5000);
    assert.deepEqual(structure(db), structure(blank));
    assert.deepEqual(structure(current), structure(blank));
    current.close();
    blank.close();
    db.exec(`INSERT INTO projects(project_id,principal_id,scope_id,name,goal,created_at,updated_at)
      VALUES('a','p','s','same','goal',1,1),('b','p','s','same','goal',1,1)`);
    const update = db.prepare("UPDATE projects SET state_revision=state_revision+1 WHERE project_id='a' AND state_revision=1");
    const receipt = db.prepare("INSERT INTO project_receipts(principal_id,scope_id,receipt,intent_hash,project_id,revision,action,created_at) VALUES(?,?,?,?,'a',2,'edit',2)");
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
    assert.equal(schema(reopened), 5000);
    assert.equal(reopened.prepare("SELECT state_revision FROM projects WHERE project_id='a'").get()?.state_revision, 2);
    assert.equal(reopened.prepare("SELECT disposition FROM project_impacts WHERE impact_id='i'").get()?.disposition, "ignored");
    assert.deepEqual(reopened.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(reopened.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  } finally { reopened.close(); }
  console.log("PASS concurrent reopen, wrong version rejection, blank, reopen, ownership, CAS, versions and recurrence");
} finally { await rmDirWithRetry(root); }
