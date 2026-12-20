import assert from "node:assert/strict";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createProjectStore, ProjectError, type ProjectEntryInput } from "../../src/governance/project-store.ts";

const { db } = openGovernanceDb(":memory:");
try {
  db.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json)
    VALUES('a',1,1,'["one","two"]'),('b',1,1,'["one"]')`);
  const owner = { principalId: "one", scopeId: "a" };
  let allowed = true;
  const store = createProjectStore(db, () => {
    assert.ok(db.isTransaction);
    return allowed;
  });
  const fails = (status: number, run: () => unknown) =>
    assert.throws(run, err => err instanceof ProjectError && err.status === status);
  const create = { action: "create", receipt: "first", name: "Compiler", goal: "Small binaries" } as const;
  const first = store.save(owner, create);
  const { projectId } = first;
  assert.deepEqual(store.save(owner, create), first);
  fails(409, () => store.save(owner, { ...create, goal: "Changed" }));
  assert.notEqual(store.save(owner, { ...create, receipt: "second" }).projectId, projectId);
  assert.equal(store.list(owner).length, 2);
  for (const other of [{ ...owner, principalId: "two" }, { ...owner, scopeId: "b" }]) {
    assert.deepEqual(store.list(other), []);
    fails(404, () => store.get(other, projectId));
  }
  const decision: ProjectEntryInput = { kind: "decision", status: "confirmed", origin: "personal_judgment",
    body: "Pin backend", reason: "compatibility", match: { subject: "Compiler", aliases: ["CC"],
      type: "locked", value: "1", platform: "linux", channel: "stable" } };
  const append = { projectId, action: "entries", expectedRevision: 1, receipt: "append", entries: [decision] } as const;
  const linked = { ...decision, sourceId: "vault:private" };
  fails(400, () => store.save(owner, { ...append, entries: [linked] }));
  const result = store.save(owner, { ...append, entries: [decision] });
  const { entryId } = store.get(owner, projectId).entries[0]!;
  db.prepare(`INSERT INTO project_impacts(project_id,impact_id,entry_id,entry_version,topic,occurrence,level,reason,created_at)
    VALUES(?,'impact',?,1,'topic','first',1,'check',1)`).run(projectId, entryId);
  const correction = { ...decision, entryId, expectedVersion: 1, match: null };
  fails(409, () => store.save(owner, { ...append, expectedRevision: 2, receipt: "batch",
    entries: [correction, { ...correction, entryId: "missing" }] }));
  assert.equal(store.get(owner, projectId).revision, 2);
  assert.equal(db.prepare("SELECT disposition FROM project_impacts").get()?.disposition, "open");
  store.save(owner, { ...append, expectedRevision: 2, receipt: "batch", entries: [correction] });
  assert.equal(db.prepare("SELECT disposition FROM project_impacts").get()?.disposition, "invalid");
  const detail = store.get(owner, projectId);
  assert.equal(detail.entries.length, 1);
  assert.equal(detail.entries[0]!.match, null);
  assert.deepEqual(detail.history.map(e => e.version), [2, 1]);
  assert.deepEqual(detail.history[1]!.match, decision.match);
  assert.deepEqual(store.save(owner, { ...append, entries: [decision] }), result);
  fails(409, () => store.save(owner, { ...append, expectedRevision: 3, receipt: "stale", entries: [correction] }));
  fails(400, () => store.save(owner, { ...append, expectedRevision: 3, receipt: "forged",
    entries: [{ ...decision, origin: "project_verified" } as unknown as ProjectEntryInput] }));
  const edit = { projectId, action: "edit", receipt: "change", name: "New", goal: "", expectedRevision: 3 } as const;
  store.save(owner, edit);
  fails(409, () => store.save(owner, { ...edit, receipt: "parallel" }));
  store.save(owner, { projectId, action: "archive", receipt: "archive", expectedRevision: 4 });
  fails(409, () => store.save(owner, { ...edit, expectedRevision: 5, receipt: "archived" }));
  store.save(owner, { projectId, action: "restore", receipt: "restore", expectedRevision: 5 });
  assert.equal(store.get(owner, projectId).status, "active");
  allowed = false;
  fails(403, () => store.save(owner, create));
  allowed = true;
  db.prepare(`INSERT INTO project_sources(link_id,project_id,kind,source_id,version_ref,linked_at,detached_at)
    VALUES('link',?,'manual','source','1',1,2)`).run(projectId);
  fails(404, () => store.save(owner, create));
  fails(404, () => store.get(owner, projectId));
  assert.equal(store.list(owner).length, 1);
  db.exec("UPDATE scopes SET cancelled=1");
  fails(403, () => store.list(owner));
  fails(403, () => store.save(owner, { ...create, receipt: "blocked" }));
  console.log("PASS pure projects: isolated owners, receipts, CAS, rollback, history, invalidation, archive, detached source");
} finally {
  db.close();
}
