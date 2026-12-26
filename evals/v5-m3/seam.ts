import assert from "node:assert/strict";
import { bindProjectChoice, liveProject } from "../../src/governance/policy.ts";
import { projectRecord } from "../../src/governance/project-disclosure.ts";
import { readRequestAuthority, verifyRequestAuthorityBinding } from "../../src/governance/request-authority.ts";
import { projectVersion, projectContext } from "../../src/governance/project-fields.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { projectSources } from "../../src/runtime/project-sources.ts";
import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";
import type { AegisHostRuntime } from "../../src/runtime/harness.ts";

const owner = {principalId:"owner",scopeId:"scope:default"};

// Reuse the real standard profile and an independent workspace_read source.
export function projectAtSeam(host:AegisHostRuntime, conversationId:string, baseUrl:string, resume=false) {
  const db=host.govDb;
  createVaultWorkspace({owner, dataDir:host.config.dataDir, legacyRoot:()=>undefined,
    preferences:()=>({trustProfile:"standard",vaultRoot:null})}).attach(db);
  const target={provider:"fake-local",modelId:"m1",baseUrl,slotName:"router"};
  const identity={...owner,runtimeEpoch:host.runtimeEpoch,conversationId};
  const store=createProjectStore(db,()=>true,projectSources(host,owner));
  const projectId=resume ? projectRecord(db,host.runtimeEpoch,conversationId)!.source_id :
    store.save(owner,{action:"create",receipt:"start-"+conversationId,name:"Orchard",goal:"Review"}).projectId;
  if (!resume) store.save(owner,{action:"link",projectId,receipt:"link-"+conversationId,expectedRevision:1,
    source:{kind:"conversation",id:conversationId,version:"empty"}});
  const version=projectVersion(db,projectId,projectContext({projectId,name:"Orchard",goal:"Review",entries:[]}));
  const grant=(expectedRevision:number)=>store.save(owner,{action:"continuity",receipt:projectId+"-"+expectedRevision,
    projectId,expectedRevision,choice:{kind:"grant",operation:"background",target,version,includeFuture:false}});
  if (!resume) { grant(2); grant(3); }
  const src=resume ? projectRecord(db,host.runtimeEpoch,conversationId)! : bindProjectChoice(db,identity,target,Date.now())!;
  const id=(revision:number)=>String(db.prepare("SELECT grant_id FROM continuity_grants WHERE project_id=? AND revision=?")
    .get(projectId,revision)?.grant_id);
  assert.equal(liveProject(db,src,owner,target)?.choiceId,id(3));
  return () => {
    const rows=db.prepare("SELECT request_id FROM budget_reservations WHERE runtime_epoch=? AND conversation_id=?")
      .all(host.runtimeEpoch,conversationId);
    assert.equal(rows.length,1);
    const proof=readRequestAuthority(db,String(rows[0]!.request_id))!;
    const selected=proof.sources.find(s=>s.choiceId);
    assert.equal(selected?.choiceId,id(3));
    assert.equal(selected?.projectNonce,src.version_ref);
    const check=()=>verifyRequestAuthorityBinding(db,proof,{now:Date.now(),verifyPersisted:true,checkCurrentSources:true}).ok;
    assert.ok(check());
    store.save(owner,{action:"continuity",projectId,receipt:projectId+"-drop",expectedRevision:4,
      choice:{kind:"revoke",grantId:id(3)}});
    grant(5);
    assert.equal(liveProject(db,src,owner,target)?.choiceId,id(4));
    assert.ok(id(6).startsWith("choice_"));
    assert.equal(check(),false);
  };
}
