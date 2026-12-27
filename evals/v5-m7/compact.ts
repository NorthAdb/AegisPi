import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SubmissionId } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { openCognitiveFixture, owner, router } from "../../tests/fakes/cognitive-fixture.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { grantSourceRead, grantModelDisclosure, recordConversationSource, revokeModelDisclosureGrant,
  workspaceModelSourceId } from "../../src/governance/policy.ts";

const dir = mkdtempSync(join(tmpdir(),"m7-compact-"));
const vault = join(dir,"vault");
mkdirSync(vault);
const fake = await startFakeModelServer(join(dir,"fake"));
const reply = (text:string,prompt_tokens=100)=>({kind:"text" as const,text,modelId:router,
  usage:{prompt_tokens,completion_tokens:20,prompt_cache_hit_tokens:10}});
try {
  const open = ()=>openCognitiveFixture(join(dir,"data"),vault,fake.baseUrl);
  let app = await open();
  try {
    const {host} = app;
    for (const mode of ["manual","threshold","overflow","repeat","ambiguous","interrupt","denied","revoked"]) {
      const conv = await host.createManagedConversation();
      const id = {runtimeEpoch:host.runtimeEpoch,principalId:owner.principalId,conversationId:String(conv.id)};
      const start = (await fake.stats()).totalPhysicalRequests;
      const summary = "retain-goal-17 preserve-comments sum.cjs failed-99 untested-edge rerun-test";
      const last = "recent-evidence-76";
      const tooLarge = {kind:"http_error" as const,httpStatus:413,errorMessage:"discard-remote-detail-413"};
      const restricted = mode==="denied" || mode==="revoked";
      let summaryGrant: string | undefined;
      if (restricted) {
        const file = mode+".txt";
        const digest = sha256Hex(last);
        const now = Date.now();
        grantSourceRead(host.govDb,{...owner,sourceType:"workspace",resourceId:"workspace",operations:["read"],
          constraints:{allowedRelPaths:[file],operatorWorkspaceRoot:dir},now});
        recordConversationSource(host.govDb,{...id,sourceType:"workspace_read",sourceId:"workspace:"+file,
          versionRef:digest,title:file,contentDigest:digest,metadata:{operatorWorkspaceRoot:dir},now});
        const grant = (slotName:string)=>grantModelDisclosure(host.govDb,{...owner,sourceType:"workspace_read",
          sourceId:workspaceModelSourceId("workspace:"+file,digest,dir),provider:"fake-local",
          modelId:router,baseUrl:fake.baseUrl,slotName,now});
        grant("router");
        if (mode==="revoked") summaryGrant = grant("compaction").grant_id;
      }
      const automatic = mode==="overflow" || mode==="repeat" || restricted;
      await fake.queue({clear:true,watchMarkers:[summary,last,tooLarge.errorMessage],scripts:[
        reply("plan ".repeat(40)),reply("changed ".repeat(40)),reply(last+" details ".repeat(20),mode==="threshold" ? 32600 : 100),
        ...(automatic ? [tooLarge] : mode==="ambiguous" ?
          [{kind:"http_error" as const,httpStatus:400,errorMessage:"maximum context length is 32768 tokens"}] : []),
        mode==="interrupt" || summaryGrant ? {kind:"hold_then_text" as const,modelId:router,
          holdBarrierKey:mode,holdUntilRelease:true,text:"discard-this-summary"} :
          reply(summary),mode==="repeat" ? tooLarge : reply("next step")
      ]});
      let sequence = 0;
      async function send(content:string) {
        const command = await host.submitChatCommand({...id,chatKey:mode+"-"+(++sequence),content});
        assert(command.ok && command.submissionId);
        const input = await host.harness.submission(command.submissionId as SubmissionId,ctx);
        assert(input);
        const result = await input.wait(ctx);
        await conv.waitForIdle(ctx);
        return result.status;
      }
      for (const text of ["retain-goal-17 preserve-comments","sum.cjs failed-99","untested-edge rerun-test"])
        assert.equal(await send(text),"done");
      if (mode==="interrupt") {
        const task = await conv.compact("stop mid summary",ctx);
        try {
          assert((await fake.waitBarrier(mode,15000)).arrived);
          assert.equal(await host.harness.abortTask(task,ctx),"marked");
        } finally { await fake.releaseBarrier(mode); }
        const receipt = await host.harness.waitForTask(task,ctx);
        assert.equal(receipt.state.outcome.status,"aborted");
        const view = JSON.stringify((await conv.context(ctx)).messages);
        assert(view.includes(last) && !view.includes("discard-this-summary"));
        assert.equal((await fake.stats()).totalPhysicalRequests-start,4);
        const interrupted = host.govDb.prepare(
          "SELECT state,upper_mu,actual_mu FROM budget_reservations WHERE conversation_id=? AND purpose='compaction'").get(id.conversationId);
        assert(interrupted && interrupted.state==="HELD" && interrupted.actual_mu===null);
        console.log("PASS abort during physical summary request",interrupted);
        continue;
      }
      if (mode==="manual") {
        const result = await host.compactIdleConversation(id,new AbortController().signal);
        console.log(result);
        assert.equal(result.code,"compacted");
      }
      const pendingTurn = send("continue from evidence");
      if (summaryGrant) {
        try {
          assert((await fake.waitBarrier(mode,15000)).arrived);
          assert.equal(revokeModelDisclosureGrant(host.govDb,{grantId:summaryGrant,reason:"fixture",now:Date.now()}),1);
        } finally { await fake.releaseBarrier(mode); }
      }
      let status = await pendingTurn;
      if (mode==="ambiguous") {
        // The HTTP boundary discards remote error text. Pi cannot infer overflow from 400.
        assert.equal(status,"unanswered");
        assert.equal((await fake.stats()).totalPhysicalRequests-start,4);
        const manual = await host.compactIdleConversation(id,new AbortController().signal);
        console.log("overflow blocked, explicit manual",manual);
        assert.equal(manual.code,"compacted");
        status = await send("resume after manual check");
      }
      const records = (await fake.stats()).records.slice(start);
      const rows = host.govDb.prepare("SELECT purpose,state,upper_mu,actual_mu FROM budget_reservations WHERE conversation_id=? ORDER BY rowid").all(id.conversationId);
      console.log(mode,status,records.map(r=>[r.statusCode,r.markerHits]),rows);
      if (restricted) {
        assert.equal(status,"unanswered");
        assert.equal(records[3]?.statusCode,413);
        assert.equal(records.length,summaryGrant ? 5 : 4);
        const view = JSON.stringify((await conv.context(ctx)).messages);
        assert(view.includes(last) && !view.includes("discard-this-summary") && !view.includes(summary));
        assert.equal(rows.filter(r=>r.purpose==="compaction").length,summaryGrant ? 1 : 0);
        assert.equal(rows.length,records.length);
        continue;
      }
      assert.equal(status,mode==="repeat" ? "unanswered" : "done");
      assert.equal(records.length,automatic || mode==="ambiguous" ? 6 : 5);
      assert.equal(rows.length,records.length);
      assert(!records.some(r=>r.markerHits?.[tooLarge.errorMessage]));
      if (automatic || mode==="ambiguous") {
        assert.equal(records[3]?.statusCode,automatic ? 413 : 400);
        assert.equal(rows[3]?.state,"HELD");
        assert.equal(rows[3]?.actual_mu,null);
      }
      if (mode==="repeat") {
        assert.equal(records.at(-1)?.statusCode,413);
        assert.equal(rows.at(-1)?.state,"HELD");
      }
      assert.equal(rows.filter(row=>row.purpose==="compaction").length,1);
      const compact = rows.at(-2)!;
      assert.equal(compact.purpose,"compaction");
      assert.equal(compact.state,"SETTLED");
      assert.equal(compact.upper_mu,100);
      assert.equal(compact.actual_mu,60);
      assert(records.at(-1)?.markerHits?.[summary]);
      assert(records.at(-1)?.markerHits?.[last]);
    }
    const conv = await host.createManagedConversation();
    // Tighten the fixture cap to hit the same Durable boundary with a queued follow-up.
    await conv.configure({maxTurns:1},ctx);
    const start = (await fake.stats()).totalPhysicalRequests;
    await fake.queue({clear:true,scripts:[{kind:"tool_call",modelId:router,holdUntilRelease:true,holdBarrierKey:"busy",
      toolCall:{name:"tool_search",id:"lookup",arguments:{query:"memory"}}}]});
    const chat = (key:string)=>host.submitChatCommand({runtimeEpoch:host.runtimeEpoch,conversationId:String(conv.id),
      principalId:owner.principalId,chatKey:key,content:key,whenBusy:"followUp"});
    assert((await chat("first")).ok);
    assert((await fake.waitBarrier("busy",10000)).arrived);
    try {
      assert((await chat("queued")).ok);
      assert((await host.readConversationLiveState(String(conv.id))).foreground?.running);
    } finally { await fake.releaseBarrier("busy"); }
    await conv.waitForIdle(ctx);
    const state = await host.readConversationLiveState(String(conv.id));
    assert(state.foreground?.canContinue);
    assert.equal((await fake.stats()).totalPhysicalRequests,start+1);
    await app.close();
    app = await open();
    const recovered = await app.host.harness.conversation(conv.id,ctx);
    assert(recovered);
    await recovered.waitForIdle(ctx);
    assert((await app.host.readConversationLiveState(String(conv.id))).foreground?.canContinue);
    assert.equal((await fake.stats()).totalPhysicalRequests,start+1);
    const pending = app.host.govDb.prepare("SELECT count(*) n FROM conversation_runs WHERE status='RUNNING'").get();
    assert.equal(pending?.n,0);
    console.log("PASS queued input, turn limit and restart");
  } finally { await app.close(); }
} finally { await fake.stop(); }
