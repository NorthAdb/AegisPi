import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { openCognitiveFixture, router, tokens } from "../fakes/cognitive-fixture.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { removeTestScratch } from "../support/scratch.ts";


const root=mkdtempSync(join(tmpdir(),"aegis-answer-"));
mkdirSync(join(root,"vault"));
const fake=await startFakeModelServer(join(root,"fake"));
try {
  const fixture=await openCognitiveFixture(join(root,"data"),join(root,"vault"),fake.baseUrl,undefined,{now:Date.now()+10000,continueText:true});
  try {
    const {origin,host}=fixture;
    const {govDb:db,runtimeEpoch}=host;
    let cookie="";
    async function post(endpoint:string,body:object) {
      const res=await fetch(origin+"/api/"+endpoint,{method:"POST",headers:{origin,cookie,"content-type":"application/json"},
        body:JSON.stringify(body)});
      if (!cookie) cookie=res.headers.get("set-cookie")!.split(";")[0]!;
      assert.equal(res.status,200);
    }
    await post("auth/login",{token:tokens.owner});
    const conv=await host.createManagedConversation();
    const conversationId=String(conv.id);
    const answer={kind:"text" as const,modelId:router,text:"FIRST_PART",truncated:true};
    await fake.queue({scripts:[answer,{...answer,text:"SECOND_PART"}],watchMarkers:["FIRST_PART"]});
    await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"short",content:"分段介绍数组"});
    await conv.waitForIdle(BACKGROUND_CONTEXT);
    const visits=(await fake.stats()).records;
    const states=db.prepare("SELECT state FROM budget_reservations WHERE conversation_id=?").all(conversationId);
    const actual=await conv.context(BACKGROUND_CONTEXT);
    const messages=actual.messages;

    const projected=await host.readConversationMessages(conversationId);
    assert.equal(projected.filter(m=>m.role==="user").length,1);
    console.log(visits.map(v=>v.toolCount),states.map(r=>r.state),messages.map(m=>m.role==="assistant"?m.stopReason:m.role));
    assert.equal(projected.at(-1)?.continuation,true);
    assert.equal(visits.length,2);
    assert.equal(visits[1]!.toolCount,0);
    assert.equal(visits[1]!.markerHits?.FIRST_PART,1);
    assert.deepEqual(states.map(r=>r.state),["SETTLED","SETTLED"]);
    assert.equal(messages.filter(m=>m.role==="assistant" && m.stopReason==="length").length,2);
    const denied=await host.createManagedConversation();
    await fake.queue({scripts:[answer,{kind:"tool_call",modelId:router,
      toolCall:{id:"bad",name:"memory_recall",arguments:{query:"deny"}}}]});
    await post("conversations/"+denied.id+"/chat",{runtimeEpoch,chatKey:"hostile",content:"继续说明数组"});
    await denied.waitForIdle(BACKGROUND_CONTEXT);
    const seen=(await fake.stats()).records;
    assert.equal(seen.length,4);
    assert.equal(seen[3]!.toolCount,0);
    assert(!(await denied.context(BACKGROUND_CONTEXT)).messages.some(m=>m.role==="toolResult"));
    assert.equal(fixture.operatorSettings.update({continueText:"yes"}),false);
    assert(fixture.operatorSettings.update({continueText:false}));
    await fake.queue({scripts:[answer]});
    await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"later",content:"换个例子"});
    await conv.waitForIdle(BACKGROUND_CONTEXT);
    const later=(await fake.stats()).records;
    assert.equal(later.length,5);
    assert.equal(later[4]!.toolCount,later[0]!.toolCount);
    assert.equal((await host.readConversationMessages(conversationId)).filter(m=>m.role==="user").length,2);
    assert(fixture.operatorSettings.update({continueText:true}));
    const probe=await host.createManagedConversation({modelProbeOnly:true});
    await fake.queue({scripts:[answer,{...answer,truncated:false}]});
    const result=await host.submitChatCommand({principalId:"owner",conversationId:String(probe.id),
      runtimeEpoch,chatKey:"operator-test:"+probe.id,content:"合成测试"});
    assert(result.ok);
    await probe.waitForIdle(BACKGROUND_CONTEXT);
    assert.equal((await fake.stats()).totalPhysicalRequests,6);
    const response=await fetch(origin+"/api/operator-settings/readiness",{method:"POST",headers:{origin,cookie}});
    assert.equal(response.status,200);
    const info=await response.json();
    assert.equal(info.probe.settled,1);
    assert.equal(info.probe.status,"DONE");
    assert.equal((await fake.stats()).totalPhysicalRequests,6);
    console.log("PASS committed length, no recursion, hostile tool response stopped");
  } finally {await fixture.close()}
} finally {await fake.stop()}
removeTestScratch(root,"aegis-answer-");
