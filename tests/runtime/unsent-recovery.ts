import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { openCognitiveFixture, router, tokens } from "../fakes/cognitive-fixture.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { removeTestScratch } from "../support/scratch.ts";
import { readRequestAuthority } from "../../src/governance/request-authority.ts";

const root=mkdtempSync(join(tmpdir(),"aegis-unsent-"));
mkdirSync(join(root,"vault"));
const fake=await startFakeModelServer(join(root,"fake"));
let faults=0;
let atFault:(()=>void)|undefined;
try {
  const fixture=await openCognitiveFixture(join(root,"data"),join(root,"vault"),fake.baseUrl,undefined,{
    now:Date.now(),temporaryDns:()=>{
      if (!faults) return false;
      faults--;atFault?.();return true;
    },
  });
  try {
    const {origin,host}=fixture;
    const {govDb:db,runtimeEpoch}=host;
    let cookie="";
    async function post(endpoint:string,body:object) {
      const res=await fetch(origin+"/api/"+endpoint,{method:"POST",headers:{origin,cookie,"content-type":"application/json"},
        body:JSON.stringify(body)});
      if (!cookie) cookie=res.headers.get("set-cookie")!.split(";")[0]!;
      assert.equal(res.status,200);
      return res.json();
    }
    await post("auth/login",{token:tokens.owner});
    for (const scenario of ["dns","twice","429","500","stream","budget","revoked"]) {
      const conv=await host.createManagedConversation();
      const conversationId=String(conv.id);
      const before=(await fake.stats()).totalPhysicalRequests;
      faults=scenario==="twice"?2:scenario==="dns" || scenario==="budget" || scenario==="revoked"?1:0;
      const blocked=scenario==="twice" || scenario==="revoked" || scenario==="budget";
      if (scenario==="budget") atFault=()=>setTimeout(()=>db.prepare(`UPDATE budget_accounts SET frozen=1
        WHERE account_id IN (SELECT task_account FROM budget_reservations WHERE conversation_id=?)`).run(conversationId),30);
      if (scenario==="revoked") atFault=()=>setTimeout(()=>db.exec("UPDATE scopes SET cancelled=1"),30);
      if (!blocked) await fake.queue({scripts:[scenario==="dns"?{kind:"text",modelId:router,text:"recovered-once"}:
        scenario==="stream"?{kind:"stream_error",modelId:router}:{kind:"http_error",httpStatus:Number(scenario),modelId:router}]});
      await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:scenario,content:"合成网络故障核对"});
      await conv.waitForIdle(BACKGROUND_CONTEXT);
      const rows=db.prepare("SELECT request_id,state,actual_mu,upper_mu FROM budget_reservations WHERE conversation_id=? ORDER BY rowid").all(conversationId);
      const count=(await fake.stats()).totalPhysicalRequests-before;
      const states=rows.map(row=>row.state);
      console.log({scenario,count,states});
      assert.equal(count,blocked?0:1);
      assert.deepEqual(states,scenario==="dns"?["RELEASED","SETTLED"]:scenario==="twice"?["RELEASED","RELEASED"]:
        blocked?["RELEASED"]:["HELD"]);
      if (scenario==="dns") {
        const [a,b]=rows;
        assert.equal(a!.actual_mu,0);
        assert.equal(b!.actual_mu,60);
        assert.equal(b!.upper_mu,100);
        assert.notEqual(a!.request_id,b!.request_id);
        assert.ok(readRequestAuthority(db,String(b!.request_id))?.inheritedRequestIds.includes(String(a!.request_id)));
        assert.ok(JSON.stringify((await conv.context(BACKGROUND_CONTEXT)).messages.at(-1)).includes("recovered-once"));
      }
    }
  } finally {await fixture.close()}
} finally {await fake.stop()}
removeTestScratch(root,"aegis-unsent-");
