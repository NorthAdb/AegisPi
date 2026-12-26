import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, openCognitiveFixture, owner, router } from "../../tests/fakes/cognitive-fixture.ts";
import { projectVersion, projectContext } from "../../src/governance/project-fields.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { bindProjectChoice, liveProject, checkConversationModelDisclosure, recordVaultReference, revokeSourceReadGrant, revokeModelDisclosureGrant } from "../../src/governance/policy.ts";
import { projectSources } from "../../src/runtime/project-sources.ts";
import { selectChoice, type Choice, type ChoiceUse } from "../../src/governance/continuity.ts";
import { readRequestAuthority, verifyRequestAuthorityBinding } from "../../src/governance/request-authority.ts";
import { chargeBoundExpiredReservations, settleProviderUsage } from "../../src/governance/budget.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";

const root = mkdtempSync(join(tmpdir(),"aegis-v26-"));
console.log(root);
const data=join(root,"data"), vault=join(root,"vault");
mkdirSync(vault);
const fake=await startFakeModelServer(join(root,"fake"));
const target={provider:"fake-local",modelId:router,baseUrl:fake.baseUrl,slotName:"router"};
let cut: (()=>void)|undefined;
const open=()=>openCognitiveFixture(data,vault,fake.baseUrl,undefined,{now:Date.now(),onReservationRecorded:()=>cut?.()});
let f=await open();
try {
  const store=()=>createProjectStore(f.host.govDb,()=>true,projectSources(f.host,owner));
  const marker="ORCHARD_27";
  const {projectId}=store().save(owner,{action:"create",receipt:"create",name:marker,goal:"果园"});
  let revision=1;
  const change=(choice:Choice)=>{
    const result=store().save(owner,{action:"continuity",projectId,receipt:"change-"+revision,
      expectedRevision:revision,choice});
    revision=result.revision;
    return String(f.host.govDb.prepare("SELECT grant_id FROM continuity_grants WHERE project_id=? AND revision=?")
      .get(projectId,revision)?.grant_id);
  };
  const rootDir=join(root,"project");
  mkdirSync(rootDir);
  change({kind:"bind",root:realpathSync.native(rootDir)});
  const binding={id:String(f.host.govDb.prepare("SELECT binding_id FROM directory_bindings").get()?.binding_id),generation:1};
  const version=sha256Hex("synthetic");
  const account={machine:"fixture",user:"owner"};
  const otherProject=store().save(owner,{action:"create",receipt:"other",name:"Plum",goal:"Review"}).projectId;
  assert.throws(()=>store().save(owner,{action:"continuity",projectId:otherProject,receipt:"swap",
    expectedRevision:1,choice:{kind:"grant",operation:"read",binding,version,includeFuture:true}}),/continuity_changed/);
  const uses = new Map<string,ChoiceUse>();
  for(const operation of ["read","write","index","delegate","disclose","result"] as const) {
    const spec={operation,binding,version,...(operation==="delegate"?{account}:{}),
      ...(["disclose","result"].includes(operation)?{target}:{})};
    const grantId=change({...spec,kind:"grant",includeFuture:operation==="read"});
    const use={...spec,...owner,projectId,ordinary:true,now:Date.now()};
    uses.set(grantId,use);
    assert.equal(selectChoice(f.host.govDb,use)?.grantId,grantId);
    assert.equal(selectChoice(f.host.govDb,{...use,ordinary:false}),undefined);
    assert.equal(selectChoice(f.host.govDb,{...use,projectId:otherProject}),undefined);
    assert.equal(selectChoice(f.host.govDb,{...use,binding:{...binding,generation:2}}),undefined);
    if(operation==="delegate") assert.equal(selectChoice(f.host.govDb,{...use,account:{...account,user:"other"}}),undefined);
    if(operation==="disclose") assert.equal(selectChoice(f.host.govDb,{...use,target:{...target,modelId:"other"}}),undefined);
  }
  const added=join(rootDir,"new.txt");
  writeFileSync(added,"new");
  for(const [id,use] of uses) {
    assert.equal(!!selectChoice(f.host.govDb,{...use,version:sha256Hex(readFileSync(added,"utf8"))}),use.operation==="read");
    assert.equal(selectChoice(f.host.govDb,{...use,version:sha256Hex("new")},{grantId:id,version}),undefined);
    change({kind:"revoke",grantId:id});
    uses.delete(id);
    assert.equal(selectChoice(f.host.govDb,use),undefined);
    for(const [other,input] of uses) assert.equal(selectChoice(f.host.govDb,input)?.grantId,other);
  }
  const dir={operation:"read" as const,binding,version};
  change({...dir,kind:"grant",includeFuture:true});
  const current=()=>selectChoice(f.host.govDb,{...dir,...owner,projectId,ordinary:true,now:Date.now()});
  assert.ok(current());
  const db=f.host.govDb;
  assert.ok(revokeSourceReadGrant(db,{grantId:current()!.readId!,now:Date.now(),reason:"independent"}));
  assert.equal(current(),undefined);
  const expiresAt=Date.now()+10000;
  change({...dir,kind:"grant",includeFuture:false,expiresAt});
  const at=(now:number)=>selectChoice(db,{...dir,...owner,projectId,ordinary:true,now});
  assert.ok(at(expiresAt-1));
  assert.equal(at(expiresAt),undefined);
  renameSync(rootDir,rootDir+"-old");
  mkdirSync(rootDir);
  assert.equal(current(),undefined);
  renameSync(rootDir,rootDir+"-replacement");
  renameSync(rootDir+"-old",rootDir);
  assert.equal(current(),undefined);
  change({kind:"bind",root:realpathSync.native(rootDir)});
  assert.equal(current(),undefined);

  const conversation=await f.host.createManagedConversation();
  const conversationId=String(conversation.id), runtimeEpoch=f.host.runtimeEpoch;
  const identity={...owner,runtimeEpoch,conversationId};
  store().save(owner,{action:"link",receipt:"link",projectId,expectedRevision:revision++,
    source:{kind:"conversation",id:conversationId,version:"empty"}});
  const facts=projectVersion(f.host.govDb,projectId,projectContext(store().get(owner,projectId)));
  const grant=(slot=target)=>change({kind:"grant",operation:"background",target:slot,version:facts,includeFuture:true});
  assert.throws(()=>change({kind:"grant",operation:"background",target,version,includeFuture:true}),/project_changed/);
  const bind=()=>bindProjectChoice(f.host.govDb,identity,target,Date.now());
  assert.equal(bind(),undefined);
  const prior=grant();
  const slots=f.host.config.modelSlots;
  const other=fake.baseUrl+"/other";
  f.host.config.vault.registerSlot({slotId:"other",provider:target.provider,allowedBaseUrls:[other],
    allowedModelIds:slots.map(s=>s.modelId),priceVersion:slots[0]!.priceSchedule!.priceVersion},
    "SYNTHETIC_SECOND_SLOT",f.host.config.egressPolicy);
  f.host.modelsController.swapModelSlots(slots.map(s=>({...s,baseUrl:other,credentialSlotId:"other"})));
  f.host.modelsController.swapModelSlots(slots);
  assert.equal(bind(),undefined);
  assert.ok(db.prepare("SELECT revoked_at FROM continuity_grants WHERE grant_id=?").get(prior)?.revoked_at);
  const g1=grant(), g2=grant();
  const src=bind()!;
  assert.ok(src);
  const live=()=>liveProject(f.host.govDb,src,owner,target);
  assert.equal(live()?.choiceId,g1);
  assert.equal(liveProject(f.host.govDb,src,owner,{...target,slotName:"compaction"}),undefined);
  const compaction={...target,slotName:"compaction"};
  const compactId=grant(compaction);
  assert.equal(liveProject(db,src,owner,compaction)?.choiceId,compactId);
  cut=()=>{cut=undefined;change({kind:"revoke",grantId:compactId});};
  const send=async (text:string)=>{
    await f.tick(Date.now());
    await fake.queue({clear:true,watchMarkers:[marker],scripts:[{kind:"text",modelId:router,text:"reply"}]});
    await (await conversation.submit({type:"input",content:text},ctx)).wait(ctx);
    await conversation.waitForIdle(ctx);
  };
  const check=(id:string)=>{
    const b=readRequestAuthority(f.host.govDb,id)!;
    assert.ok(b);
    return verifyRequestAuthorityBinding(f.host.govDb,b,{now:Date.now(),verifyPersisted:true,checkCurrentSources:true}).ok;
  };
  const requests=()=>f.host.govDb.prepare("SELECT request_id FROM budget_reservations WHERE conversation_id=? ORDER BY rowid")
    .all(conversationId).map(r=>String(r.request_id));
  await send("first");
  assert.equal((await fake.stats()).records.at(-1)?.markerHits?.[marker],1);
  const original=requests()[0]!;
  assert.ok(check(original));
  const proof=readRequestAuthority(f.host.govDb,original)!;
  assert.equal(verifyRequestAuthorityBinding(db,{...proof,sources:proof.sources.map(s=>({...s,choiceId:undefined}))},
    {now:Date.now()}).ok,false);
  assert.equal(proof.sources[0]?.choiceId,g1);
  assert.equal(verifyRequestAuthorityBinding(db,{...proof,sources:[]},{now:Date.now()}).ok,false);
  assert.equal(verifyRequestAuthorityBinding(db,{...proof,piTaskName:"shadow"},{now:Date.now()}).ok,false);
  for(const purpose of ["summary","worker","shadow","classify","compaction","dreaming"])
    assert.equal(verifyRequestAuthorityBinding(f.host.govDb,{...proof,purpose},{now:Date.now()}).ok,false);
  let g3="";
  cut=()=>{cut=undefined;change({kind:"revoke",grantId:g1});g3=grant();};
  await send("revoked");
  assert.ok(g3);
  assert.equal((await fake.stats()).totalPhysicalRequests,1);
  assert.equal(live()?.choiceId,g2);
  assert.equal(check(original),false);
  change({kind:"revoke",grantId:g2});
  assert.equal(live()?.choiceId,g3);
  assert.equal(check(original),false);
  const file=join(vault,"wiki","topics","Orchard.md");
  mkdirSync(join(vault,"wiki","topics"),{recursive:true});
  writeFileSync(file,"# Orchard\nHarvest");
  assert.ok(recordVaultReference(db,{...identity,...target,now:Date.now()},"wiki/topics/Orchard.md"));
  await send("fresh");
  assert.equal((await fake.stats()).totalPhysicalRequests,2);
  const latest=requests().at(-1)!;
  assert.ok(check(latest));
  const mixed=readRequestAuthority(db,latest)!.sources;
  assert.equal(mixed.find(s=>s.sourceType==="project_context")?.choiceId,g3);
  assert.ok(mixed.find(s=>s.sourceType==="vault_read")?.vaultVersionId);
  await f.close();
  f=await open();
  assert.equal(live()?.choiceId,g3);
  assert.equal(check(original),false);
  assert.ok(check(latest));
  const g4=grant();
  const c=await f.host.harness.conversation(conversation.id,ctx);
  assert.ok(c);
  await f.tick(Date.now());
  await fake.queue({clear:true,scripts:[{kind:"text",modelId:router,chunks:["start","LATE_ORCHARD","end"],chunkDelayMs:700}]});
  const task=await c.submit({type:"input",content:"missed notification"},ctx);
  await eventually(async()=> (await f.host.readConversationLiveState(conversationId)).livePartial?.text === "start",5000);
  assert.equal((await fake.stats()).totalPhysicalRequests,3);
  f.host.govDb.prepare("UPDATE continuity_grants SET revoked_at=? WHERE grant_id=?").run(Date.now(),g3);
  await task.wait(ctx);
  await c.waitForIdle(ctx);
  assert.equal(live()?.choiceId,g4);
  assert.equal(f.host.getLastStreamMetrics(conversationId)?.errorCode,"disclosure_denied");
  assert.ok(!JSON.stringify(await f.host.readConversationMessages(conversationId)).includes("LATE_ORCHARD"));
  assert.equal((await f.host.readConversationLiveState(conversationId)).livePartial,null);
  assert.equal(check(latest),false);
  assert.equal(revokeModelDisclosureGrant(f.host.govDb,{grantId:live()!.disclosureId!,now:Date.now(),reason:"independent"}),1);
  assert.equal(live(),undefined);
  const g5=grant();
  assert.equal(live()?.choiceId,g5);
  const allowed=()=>checkConversationModelDisclosure(f.host.govDb,{...identity,...target,now:Date.now()}).ok;
  assert.ok(allowed());
  writeFileSync(file,"---\nsensitivity: private\n---\nOrchard");
  assert.equal(live()?.choiceId,g5);
  assert.equal(allowed(),false);
  store().save(owner,{action:"edit",projectId,receipt:"edit",expectedRevision:revision++,name:"Updated",goal:"果园"});
  assert.equal(check(latest),false);
  assert.equal(live(),undefined);
  store().save(owner,{action:"archive",projectId,receipt:"archive",expectedRevision:revision++});
  store().save(owner,{action:"restore",projectId,receipt:"restore",expectedRevision:revision++});
  assert.ok(f.host.govDb.prepare("SELECT revoked_at FROM continuity_grants WHERE grant_id=?").get(g5)?.revoked_at);
  assert.deepEqual(f.host.govDb.prepare("SELECT state FROM budget_reservations WHERE conversation_id=? ORDER BY rowid")
    .all(conversationId).map(r=>r.state),["SETTLED","RELEASED","SETTLED","HELD"]);
  // A revoked Vault stream projects an aborted terminal, not a trusted bill.
  // Exercise T7 with a separate synthetic provider receipt on the original request.
  const ledger=f.host.govDb;
  const requestId=requests().at(-1)!;
  const bill=()=>ledger.prepare("SELECT actual_mu,upper_mu,settle_due_at FROM budget_reservations WHERE request_id=?").get(requestId)!;
  const due=Number(bill().settle_due_at);
  assert.equal(bill().actual_mu,null);
  assert.deepEqual(chargeBoundExpiredReservations(ledger,{now:due-1,requestId}),[]);
  assert.deepEqual(chargeBoundExpiredReservations(ledger,{now:due,requestId}),[requestId]);
  assert.equal(bill().actual_mu,bill().upper_mu);
  const receipt={requestId,actualMu:60,eventKey:"usage:fixture",evidenceRef:"synthetic-late-bill",
    usage:{input:100,output:20,cacheRead:0,cacheWrite:0},now:due+1};
  settleProviderUsage(ledger,receipt);
  settleProviderUsage(ledger,receipt);
  assert.equal(bill().actual_mu,60);
  assert.equal(ledger.prepare("SELECT count(*) n FROM audit_events WHERE entity_id=? AND event_type='budget_bill_corrected'").get(requestId)?.n,1);
  console.log("PASS", {g1,g2,g3,original,latest,requests:requests().length,physical:(await fake.stats()).totalPhysicalRequests});
} finally { await f.close(); await fake.stop(); }
