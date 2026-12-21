import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { grantModelDisclosure, grantSourceRead, matchesMemoryDisclosureGrant, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { freezeDomainL0Snapshot, L0_MAX_NOTES, recallMemory, saveOperatorMemory, upsertMemoryNote } from "../../src/capabilities/memory/store.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const root = mkdtempSync(path.join(tmpdir(),"v41-memory-"));
const actor = {principalId:"one",scopeId:"scope",now:Date.now()};
const initial = {domain:"work",tier:"L2",title:"Quartz",body:"Frozen original"} as const;
try {
  for (const restart of [false,true]) {
    const {db} = openGovernanceDb(path.join(root,"gov.sqlite"));
    try {
      if (restart) {
        const list = freezeDomainL0Snapshot(db,{...actor,domain:"work"});
        assert.equal(list.notes.length,L0_MAX_NOTES);
        assert.ok(list.notes.some(n=>n.title==="Edited" && n.version===3));
        continue;
      }
      db.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json)
        VALUES('scope',1,1,'["one","other"]')`);
      for (const tier of ["L0","L1","L2"] as const) {
        assert.throws(()=>saveOperatorMemory(db,actor,{...initial,tier}),/domain_forbidden/);
      }
      assert.equal(db.prepare("SELECT count(*) n FROM memory_notes").get()?.n,0);
      const read = grantSourceRead(db,{...actor,sourceType:"memory",resourceId:"memory:work",operations:["read"]});
      const noteId = saveOperatorMemory(db,actor,initial).note.note_id;
      assert.throws(()=>saveOperatorMemory(db,{...actor,principalId:"other"},initial),/domain_forbidden/);
      const edit = {...initial,noteId,expectedVersion:1,title:"Edited"};
      const old = grantModelDisclosure(db,{...actor,sourceType:"memory",sourceId:"memory:"+noteId+"@v2",
        provider:"fixture",modelId:"fixture",baseUrl:"http://127.0.0.1:9",slotName:"router"});
      for (let i=0;i<3;i++) recallMemory(db,{...actor,query:"Quartz"});
      const edited = saveOperatorMemory(db,actor,edit).note;
      assert.equal(edited.recall_count,0);
      assert.equal(edited.last_recalled_at,null);
      const promote = {...edit,expectedVersion:2,tier:"L0"} as const;
      assert.throws(()=>saveOperatorMemory(db,{...actor,principalId:"other"},promote),/forbidden/);
      assert.throws(()=>saveOperatorMemory(db,actor,{...promote,body:"合成数据。".repeat(440)}),/budget_exceeded/);
      assert.throws(()=>upsertMemoryNote(db,{...actor,...promote,version:3,operator:true,rejectUnclean:true}),/forbidden/);
      const saved = saveOperatorMemory(db,actor,promote).note;
      assert.equal(saved.version,3);
      assert.equal(saved.tier,"L0");
      assert.equal(matchesMemoryDisclosureGrant(old,"memory:"+noteId,"v2"),true);
      assert.equal(matchesMemoryDisclosureGrant(old,"memory:"+noteId,"v3"),false);
      assert.throws(()=>saveOperatorMemory(db,actor,promote),/version_conflict/);
      for (let i=1;i<L0_MAX_NOTES;i++) saveOperatorMemory(db,actor,{...initial,tier:"L0",title:"Note "+i});
      const last = saveOperatorMemory(db,actor,initial).note.note_id;
      const update = {...promote,noteId:last,expectedVersion:1};
      assert.throws(()=>saveOperatorMemory(db,actor,update),/budget_exceeded/);
      revokeSourceReadGrant(db,{grantId:read.grant_id,now:actor.now,reason:"fixture"});
      assert.throws(()=>saveOperatorMemory(db,actor,update),/forbidden/);
      assert.throws(()=>saveOperatorMemory(db,actor,{...initial,deduplicate:true}),/domain_forbidden/);
      assert.equal(db.prepare("SELECT tier FROM memory_notes WHERE note_id=? AND version=1").get(last)?.tier,"L2");
      grantSourceRead(db,{...actor,sourceType:"memory",resourceId:"memory:work",operations:["read"]});
    } finally { db.close(); }
  }
  console.log("PASS E01 edit reset, L0 editor only, version grant, two caps, revoked read, rollback, restart");
} finally { await rmDirWithRetry(root); }
