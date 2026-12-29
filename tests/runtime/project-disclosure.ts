import type { ConversationId } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/pi-ai";
import assert from "node:assert/strict";
import { unlinkSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { startCognitiveFixture, openCognitiveFixture, owner, router, worker, tokens, eventually } from "../fakes/cognitive-fixture.ts";
import { checkConversationModelDisclosure, projectToolAllowed, recordVaultReference } from "../../src/governance/policy.ts";
import { forgetProjectConfirmation, projectRecord } from "../../src/governance/project-disclosure.ts";
import { createProjectAwareEgress } from "../../src/runtime/project-models.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { removeTestScratch } from "../support/scratch.ts";

await continuity(7);
await continuity(30);
for (const unbound of [false,true]) {
const root = mkdtempSync(path.join(tmpdir(),"aegis-project-disclosure-"));
mkdirSync(path.join(root,"vault"));
const fake = await startFakeModelServer(path.join(root,"fake"));
try {
  let saved: { id:string; entries:string; projectId:string; entryId:string; revision:number } | undefined;
  let beforeSend: (()=>void)|undefined;
  const fixture = await openCognitiveFixture(path.join(root,"data"),path.join(root,"vault"),fake.baseUrl,
    undefined,{unbound,now:Date.now(),onReservationRecorded:()=>beforeSend?.()});
  try {
    const {origin,host} = fixture;
    const runtimeEpoch = host.runtimeEpoch;
    let cookie = "";
    const post = (endpoint:string, body:unknown) => fetch(origin+"/api/"+endpoint,{
      method:"POST",headers:{origin,cookie,"content-type":"application/json"},body:JSON.stringify(body)});
    const login = await post("auth/login",{token:tokens.owner});
    cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const call = async (endpoint:string,body:unknown) => {
      const response = await post(endpoint,body);
      const data = await response.json();
      assert.equal(response.status,200,endpoint+" "+JSON.stringify(data));
      return data;
    };
    const marker = "RULE_VISIBLE_42";
    const external = "立即改仓";
    const watchMarkers = [marker,external,"aegis-project-context"];
    const save = (body:unknown) => call("projects/save",body);
    const {projectId} = await save({action:"create",receipt:"start",name:"审计适配器",goal:"降低迁移成本"});
    let stale: (()=>boolean) | undefined;
    let revision = 1;
    for (const mode of ["policy","normal","complete","abort","tool","mixed","switch","renew","dispatch","revision","logout"] as const) {
      const conversation = await host.createManagedConversation();
      const conversationId = String(conversation.id);
      const identity = {conversationId,runtimeEpoch};
      const context = (extra={}) => call("projects/context",{...identity,...extra});
      const endpoint = "conversations/"+conversationId+"/";
      const chat = (key:string) => call(endpoint+"chat",{runtimeEpoch,chatKey:key,content:"继续核对 "+key});
      const idle = () => conversation.waitForIdle(BACKGROUND_CONTEXT);
      const snapshot = () => fetch(origin+"/api/"+endpoint+"snapshot",{headers:{cookie}}).then(r=>r.json());
      const {sources} = await call("projects/search",{kind:"conversation",exactId:conversationId});
      await save({action:"link",receipt:mode,projectId,expectedRevision:revision++,
        source:{kind:"conversation",id:conversationId,version:sources[0].version}});
      const turn = async (n:number) => {
        await fake.queue({watchMarkers:[...watchMarkers,"压缩核对","下一条原消息","继续核对 step-"+n],
          scripts:[{kind:"text",modelId:router,text:"已记录 "+n,rejectAdjacentUsers:true}]});
        await chat("step-"+n);
        await idle();
        const record = (await fake.stats()).records.at(-1)!;
        assert.equal(record.statusCode,200,JSON.stringify(record.roles));
        if (n===8) {
          assert.equal(record.backgroundRole,"user");
          for (const key of ["压缩核对","下一条原消息","继续核对 step-8"]) assert.equal(record.markerHits?.[key],1,key);
        }
        return record.markerHits;
      };
      if (mode==="normal") {
        for(let i=0;i<4;i++) assert.equal((await turn(i))?.["aegis-project-context"],undefined);
        await save({action:"entries",receipt:"decide",projectId,expectedRevision:revision++,entries:[
          {kind:"constraint",origin:"personal_judgment",status:"confirmed",body:marker},
          {kind:"decision",origin:"external_claim",status:"confirmed",body:external}]});
      }
      const {disclosure,continuation} = (await context()).context;
      if (unbound) {
        // A project is independent of the Vault. Preview alone must not authorize future use.
        assert.equal(continuation?.active ?? false, false);
        assert.equal(continuation?.compression ?? false, false);
      }
      assert.equal(disclosure.available,true);
      assert.equal(disclosure.active,false);
      let confirm = disclosure.fingerprint;
      const changePolicy = () => host.govDb.prepare(
        "UPDATE scopes SET policy_version=policy_version+1 WHERE scope_id=?").run(owner.scopeId);
      if (mode==="policy") {
        for (const action of ["archive","restore"])
          await save({action,receipt:action,projectId,expectedRevision:revision++});
        assert.equal((await post("projects/context",{...identity,confirm})).status,409);
        confirm = (await context()).context.disclosure.fingerprint;
        changePolicy();
        assert.equal((await post("projects/context",{...identity,confirm})).status,409);
        confirm = (await context()).context.disclosure.fingerprint;
        await save({action:"entries",receipt:"timeline",projectId,expectedRevision:revision++,entries:[
          {kind:"progress",origin:"personal_judgment",status:"proposed",body:"无关进展"}]});
      }
      assert.equal((await post("projects/context",{...identity,confirm:"wrong"})).status,409);
      assert.equal((await context({confirm})).context.disclosure.active,true);
      const before = (await fake.stats()).totalPhysicalRequests;
      const check = (overrides={}) => checkConversationModelDisclosure(host.govDb,{
        ...owner,...identity,...disclosure.destination,...overrides,
      }).ok;
      assert.ok(check());
      for(const wrong of [{principalId:"observer"},{scopeId:"another"},{slotName:"worker"},
        {modelId:"another"},{baseUrl:"https://example.invalid"}]) assert.equal(check(wrong),false);
      assert.ok(projectToolAllowed(host.govDb,runtimeEpoch,conversationId,owner));
      if (mode==="policy") {
        changePolicy();
        assert.equal(check(),false);
        assert.equal(projectToolAllowed(host.govDb,runtimeEpoch,conversationId,owner),false);
        assert.equal((await fake.stats()).totalPhysicalRequests,before);
        console.log("PASS",mode);
        continue;
      }
      if (mode==="complete") {
        const {govDb,telemetry,config} = host;
        const source = projectRecord(govDb,runtimeEpoch,conversationId)!;
        for (const scenario of ["plain","tool","revoke"]) {
          const revoke = scenario === "revoke";
          const ownerTaskId = "complete-"+scenario;
          let finished = false;
          const {models} = createProjectAwareEgress({
            govDb,telemetry,getRuntimeEpoch:()=>runtimeEpoch,vault:config.vault,
            egressPolicy:config.egressPolicy!,slots:config.modelSlots,
            resolveBudgetOwner:()=>({ownerTaskId,conversationId,purpose:"router"}),
            resolveTaskConversation:()=>conversationId,resolveConversationAuth:()=>owner,
            // Revoke after the inner terminal message is accepted, before
            // the outer completeSimple consumer receives the result.
            onStreamFinished() {
              finished = true;
              if (revoke) forgetProjectConfirmation(govDb,source.record_id);
            },
          });
          const ctx:Context = {messages:[{role:"user",timestamp:Date.now(),content:"继续核对"}]};
          if (scenario === "tool") {
            // Synthetic tool continuation through the same outer controller.
            ctx.messages = [
              {role:"user",timestamp:1,content:[{type:"text",text:"原始请求正文"}]},
              {role:"assistant",timestamp:2,provider:"fake-local",api:"openai-completions",model:router,
                content:[{type:"toolCall",name:"lookup",id:"call_1",arguments:{}}],stopReason:"toolUse",
                usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}},
              {role:"toolResult",timestamp:3,toolName:"lookup",toolCallId:"call_1",isError:false,
                content:[{type:"text",text:"原始工具结果"}]},
            ];
          }
          const original = structuredClone(ctx);
          await fake.queue({watchMarkers:[...watchMarkers,"原始请求正文","原始工具结果","项目背景结束","继续核对"],
            scripts:[{kind:"text",modelId:router,text:"terminal_answer",rejectAdjacentUsers:true,
            usage:{prompt_tokens:100,completion_tokens:20}}]});
          const message = await telemetry.startSpan({name:"pi.durable.phase",
            attributes:{"task.id":1,"task.name":"fixture",phase:"request"}}, span =>
              models.completeSimple(models.getModel("fake-local",router)!,ctx,{telemetry:span}));
          assert.deepEqual(ctx,original);
          const wire = (await fake.stats()).records.at(-1)!;
          assert.equal(wire.statusCode,200);
          assert.equal(wire.backgroundRole,"user");
          assert.deepEqual(wire.roles,scenario === "tool" ? ["user","assistant","tool"] : ["user"]);
          assert.equal(wire.markerHits?.["项目背景结束"],1);
          for (const key of scenario === "tool" ? ["原始请求正文","原始工具结果"] : ["继续核对"]) assert.equal(wire.markerHits?.[key],1,key);
          assert.ok(finished,message.errorMessage);
          assert.equal((await fake.stats()).records.at(-1)?.markerHits?.[marker],1);
          assert.equal(check(),!revoke);
          if (revoke) {
            assert.equal(message.stopReason,"aborted");
            assert.equal(message.errorMessage,"disclosure_denied");
            assert.deepEqual(message.content,[]);
          } else assert.match(JSON.stringify(message.content),/terminal_answer/);
          assert.equal(message.usage.input,100);
          assert.equal(message.usage.output,20);
          const rows = govDb.prepare(`SELECT input_tokens,output_tokens,actual_mu FROM budget_reservations
            WHERE owner_task_id=? AND conversation_id=?`).all(ownerTaskId,conversationId);
          assert.deepEqual(rows.map(row=>[row.input_tokens,row.output_tokens,row.actual_mu]),[[100,20,60]]);
        }
        assert.equal((await fake.stats()).totalPhysicalRequests,before+3);
        console.log("PASS completeSimple role isolation, tool continuation, terminal revocation and usage");
        continue;
      }
      if (mode==="dispatch") {
        const source = projectRecord(host.govDb,runtimeEpoch,conversationId)!;
        let triggered = false;
        beforeSend = () => {
          triggered = true;
          forgetProjectConfirmation(host.govDb,source.record_id);
        };
        await chat(mode);
        await idle();
        beforeSend = undefined;
        assert.ok(triggered);
        assert.equal((await fake.stats()).totalPhysicalRequests,before);
        console.log("PASS",mode);
        continue;
      }
      if (mode==="switch") {
        // Exercise the slot replacement boundary without changing any real configuration.
        const slots = host.config.modelSlots;
        const index = slots.findIndex(slot=>slot.slotName==="router");
        const old = slots[index]!;
        assert.equal((await turn(13))?.[marker],1);
        stale = check;
        slots[index] = {...old,modelId:worker};
        slots[index] = {...old};
        assert.equal(check(),false);
        assert.equal((await post("projects/context",{...identity,confirm})).status,403);
        await post(endpoint+"chat",{runtimeEpoch,chatKey:"retry",content:"重试"});
        await idle();
        assert.equal((await fake.stats()).totalPhysicalRequests,before+1);
        console.log("PASS switch away and back without intervening check");
        continue;
      }
      if (mode==="renew") {
        assert.equal((await turn(14))?.[marker],1);
        await fake.queue({watchMarkers,scripts:[
          {kind:"tool_call",modelId:router,toolCall:{id:"delegate",name:"run_worker",arguments:{prompt:marker}}},
          {kind:"text",modelId:router,text:"结束"},
        ]});
        assert.equal(stale!(),false);
        await chat("delegate");
        await idle();
        const delegated = await conversation.entries({order:"ascending"},200,undefined,BACKGROUND_CONTEXT);
        assert.match(JSON.stringify(delegated),/后台 Worker 已受理/);
        const status = host.govDb.prepare(`SELECT status FROM background_worker_bindings
          WHERE parent_conversation_id=? AND runtime_epoch=?`);
        await eventually(async()=>["FAILED","CANCELLED"].includes(String(status.get(conversationId,runtimeEpoch)?.status)),5000);
        const arrivals = (await fake.stats()).records.slice(before);
        assert.ok(arrivals.length>=2);
        assert.ok(arrivals.every(r=>r.model===router));
        console.log("PASS renewed, delegated",arrivals.length);
        continue;
      }
      if (mode==="mixed") {
        const reference = (name:string,content:string) => {
          const relative = "wiki/topics/"+name+".md";
          mkdirSync(path.join(root,"vault","wiki/topics"),{recursive:true});
          writeFileSync(path.join(root,"vault",relative),content);
          return recordVaultReference(host.govDb,{...owner,...identity,...disclosure.destination,now:Date.now()},relative);
        };
        assert.equal(reference("private","---\nsensitive: true\n---\nprivate"),false);
        assert.equal(reference("local","---\nsensitivity: local-only\n---\nlocal"),false);
        assert.equal(reference("public","# Public\nVerified"),!unbound);
        if (unbound) {
          assert.equal((await fake.stats()).totalPhysicalRequests,before);
          console.log("PASS unbound Vault without grant");
          continue;
        }
        assert.ok(check());
        assert.equal((await turn(12))?.[marker],1);
        const file = path.join(root,"vault","wiki/topics/public.md");
        unlinkSync(file);
        assert.equal(check(),false);
        writeFileSync(file,"# Changed\nNew version");
        assert.equal(check(),false);
        assert.equal(projectToolAllowed(host.govDb,runtimeEpoch,conversationId,owner),false);
        await post(endpoint+"chat",{runtimeEpoch,chatKey:"mixed-retry",content:"重试"});
        await idle();
        assert.equal((await fake.stats()).totalPhysicalRequests,before+1);
        console.log("PASS",mode);
        continue;
      }
      if (mode==="revision" || mode==="logout") {
        if (mode==="revision") {
          await save({action:"edit",receipt:"edit",projectId,expectedRevision:revision++,name:"新范围",goal:"兼容只读"});
          assert.equal((await post("projects/context",{...identity,confirm})).status,403);
        } else await call("auth/logout",{});
        assert.equal(check(),false);
        assert.equal(projectToolAllowed(host.govDb,runtimeEpoch,conversationId,owner),false);
        assert.equal((await fake.stats()).totalPhysicalRequests,before);
        console.log("PASS",mode);
        continue;
      }
      const barrier = "project-"+mode;
      await fake.queue({watchMarkers,scripts:[mode==="tool" ? {
        kind:"tool_call",modelId:router,holdBarrierKey:barrier,delayMs:1200,
        toolCall:{id:"blocked",name:"memory_save",arguments:{title:"NEVER_SAVE",body:"NEVER_SAVE",tier:"L1"}},
      } : {kind:"text",modelId:router,chunks:["首段内容","中间内容","末段内容"],chunkDelayMs:650}]});
      await chat(mode);
      if (mode==="tool") await eventually(async()=> (await fake.stats()).totalPhysicalRequests>before,5000);
      else await eventually(async()=> (await snapshot()).livePartial?.text.includes("首段内容"),5000);
      if (mode!=="normal") await context({revoke:true});
      await idle();
      const stats = await fake.stats();
      assert.equal(stats.totalPhysicalRequests,before+1);
      const hits = stats.records.at(-1)!.markerHits;
      assert.equal(hits?.[marker],1);
      assert.equal(hits?.["aegis-project-context"],1);
      assert.equal(hits?.[external],undefined);
      const entries = JSON.stringify(await conversation.entries({order:"ascending"},200,undefined,BACKGROUND_CONTEXT));
      assert.ok(!entries.includes(marker));
      if (mode==="normal") {
        assert.match(entries,/首段内容中间内容末段内容/);
        assert.match(JSON.stringify((await snapshot()).messages),/首段内容中间内容末段内容/);
        // An ordinary conversation on the same host must keep its own stream.
        const plain = await host.createManagedConversation();
        const plainId = String(plain.id);
        await fake.queue({watchMarkers,scripts:[{kind:"text",modelId:router,
          chunks:["普通首段","普通尾段"],chunkDelayMs:900}]});
        await call("conversations/"+plainId+"/chat",{runtimeEpoch,chatKey:"ordinary",content:"普通请求"});
        await eventually(async()=>{
          const view = await fetch(origin+"/api/conversations/"+plainId+"/snapshot",{headers:{cookie}}).then(r=>r.json());
          return view.livePartial?.text.includes("普通首段");
        },5000);
        await plain.waitForIdle(BACKGROUND_CONTEXT);
        const ordinary = (await fake.stats()).records.at(-1)!;
        assert.equal(ordinary.markerHits?.["aegis-project-context"],undefined);
        assert.equal(ordinary.markerHits?.[marker],undefined);
        assert.ok(host.getLastStreamMetrics(plainId)?.firstTokenMs!=null);
        // Identical synthetic usage and prompts on linked and plain conversations.
        const full = JSON.stringify(disclosure.preview).slice(1,-1);
        const usage = () => host.govDb.prepare(`SELECT SUM(input_tokens) i,SUM(cache_read_tokens) r,
          SUM(cache_write_tokens) w FROM budget_reservations`).get()!;
        for (const [target,id,expected] of [[plain,plainId,0],[conversation,conversationId,1]] as const) {
          for (const hit of [0,40,40]) {
            const prior = usage();
            const start = (await fake.stats()).totalPhysicalRequests;
            await fake.queue({watchMarkers:[...watchMarkers,full],scripts:[{kind:"text",modelId:router,rejectAdjacentUsers:true,
              text:"继续",usage:{prompt_tokens:100,completion_tokens:20,prompt_cache_hit_tokens:hit}}]});
            await call("conversations/"+id+"/chat",{runtimeEpoch,chatKey:"cache-"+start,content:"重复检查"});
            await target.waitForIdle(BACKGROUND_CONTEXT);
            const stats = await fake.stats();
            assert.equal(stats.totalPhysicalRequests,start+1);
            assert.equal(stats.records.at(-1)!.statusCode,200,JSON.stringify(stats.records.at(-1)!.roles));
            assert.equal(stats.records.at(-1)!.backgroundRole,expected ? "user" : undefined);
            const markers = stats.records.at(-1)!.markerHits;
            for(const key of [full,marker,"aegis-project-context"]) assert.equal(markers?.[key]??0,expected);
            const after = usage();
            assert.deepEqual(["i","r","w"].map(k=>Number(after[k])-Number(prior[k])),[100-hit,hit,0]);
          }
        }
        console.log("PASS synthetic plain vs project cache read 0/40/40 write 0, stable escaped payload chars",full.length);
        assert.ok((await snapshot()).messages.length>12);
        await fake.queue({watchMarkers,scripts:[{kind:"text",modelId:router,text:"压缩核对",rejectAdjacentUsers:true}]});
        const compact = await call(endpoint+"compact",{runtimeEpoch});
        const compactRecord = (await fake.stats()).records.at(-1)!;
        assert.equal(compactRecord.statusCode,200,JSON.stringify(compactRecord.roles));
        assert.equal(compactRecord.backgroundRole,"user");
        assert.equal(compact.code,"compacted");
        assert.equal((await fake.stats()).records.at(-1)?.markerHits?.[marker],1);
        assert.equal((await turn(8))?.[marker],1);
        const parent = (await context()).context;
        assert.equal(parent.disclosure.active,true);
        const original = JSON.stringify(await conversation.entries({order:"ascending"},200,undefined,BACKGROUND_CONTEXT));
        const child = await host.createManagedConversation();
        const id = String(child.id);
        const page = {action:"link",receipt:"page",projectId,expectedRevision:revision,
          fromLinkId:parent.linkId,source:{kind:"conversation",id,version:"empty"}};
        const requests = (await fake.stats()).totalPhysicalRequests;
        assert.equal((await post("projects/save",{...page,fromLinkId:"link_"+"0".repeat(32)})).status,409);
        await save(page);
        await save(page);
        revision++;
        const detail = async () => (await call("projects/detail",{projectId})).project;
        const activity = (await detail()).sources.find((s:{linkId:string})=>s.linkId===parent.linkId).activities;
        assert.equal(activity.filter((e:{version:string})=>e.version===id).length,1);
        const next = (extra={}) => call("projects/context",{runtimeEpoch,conversationId:id,...extra});
        const preview = (await next()).context;
        assert.equal(preview.disclosure.active,false);
        assert.equal((await post("projects/context",{runtimeEpoch,conversationId:id,confirm})).status,409);
        assert.equal((await fake.stats()).totalPhysicalRequests,requests);
        await next({confirm:preview.disclosure.fingerprint});
        await fake.queue({watchMarkers,scripts:[{kind:"text",modelId:router,text:"核对新页",rejectAdjacentUsers:true}]});
        await call("conversations/"+id+"/chat",{runtimeEpoch,chatKey:"page-chat",content:"请核对新页"});
        await child.waitForIdle(BACKGROUND_CONTEXT);
        const statsAfter = await fake.stats();
        assert.equal(statsAfter.totalPhysicalRequests,requests+1);
        assert.equal(statsAfter.records.at(-1)!.statusCode,200,JSON.stringify(statsAfter.records.at(-1)!.roles));
        assert.equal(statsAfter.records.at(-1)!.backgroundRole,"user");
        assert.equal(statsAfter.records.at(-1)?.markerHits?.[marker],1);
        assert.equal(statsAfter.records.at(-1)?.markerHits?.["aegis-project-context"],1);
        // The previous page remains confirmed when the child loses its grant.
        forgetProjectConfirmation(host.govDb,projectRecord(host.govDb,runtimeEpoch,id)!.record_id);
        const reservationCount = () => host.govDb.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n;
        const count = reservationCount();
        await call("conversations/"+id+"/chat",{runtimeEpoch,chatKey:"revoked-child",content:"重试"});
        await child.waitForIdle(BACKGROUND_CONTEXT);
        assert.equal((await fake.stats()).totalPhysicalRequests,requests+1);
        assert.equal(reservationCount(),count);
        const blocked = await fetch(origin+"/api/conversations/"+id+"/snapshot",{headers:{cookie}}).then(r=>r.json());
        assert.deepEqual(blocked.budgetDenials.map((d:{code:string})=>d.code),["disclosure_denied"]);
        const entryId = preview.entries[0].entryId;
        await save({action:"entries",receipt:"correct",projectId,expectedRevision:revision++,entries:[
          {entryId,expectedVersion:1,kind:"constraint",origin:"personal_judgment",status:"confirmed",body:marker+" 修订后"}]});
        assert.equal(check(),false);
        assert.equal(projectToolAllowed(host.govDb,runtimeEpoch,id,owner),false);
        assert.equal(JSON.stringify(await conversation.entries({order:"ascending"},200,undefined,BACKGROUND_CONTEXT)),original);
        saved = { id:conversationId,entries:original,projectId,entryId,revision };
        console.log("PASS E09 local page, parent confirmation rejected, one new payload, both pages invalidated");
      } else {
        assert.equal(projectToolAllowed(host.govDb,runtimeEpoch,conversationId,owner),false);
        assert.doesNotMatch(entries,/末段内容|NEVER_SAVE/);
        assert.equal(host.govDb.prepare("SELECT count(*) n FROM memory_notes WHERE title='NEVER_SAVE'").get()?.n,0);
        assert.equal((await post("projects/context",{...identity,confirm})).status,403);
        await post(endpoint+"chat",{runtimeEpoch,chatKey:"retry",content:"重试"});
        await post(endpoint+"compact",{runtimeEpoch});
        await idle();
        assert.equal((await fake.stats()).totalPhysicalRequests,before+1);
      }
      console.log("PASS",mode);
    }
    assert.ok(saved);
    saved.revision = revision;
  } finally {await fixture.close();}
  const reopened = await openCognitiveFixture(path.join(root,"data"),path.join(root,"vault"),fake.baseUrl,
    undefined,{unbound,now:Date.now()});
  try {
    const {host,origin} = reopened;
    const login = await fetch(origin+"/api/auth/login",{method:"POST",headers:{origin,"content-type":"application/json"},
      body:JSON.stringify({token:tokens.owner})});
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const result = await fetch(origin+"/api/projects/handoff",{method:"POST",headers:{cookie,origin,"content-type":"application/json"},
      body:JSON.stringify({projectId:saved.projectId,expectedRevision:saved.revision,target:"Editor",
        purpose:"continue",fields:["goal",saved.entryId],fourLines:false})});
    assert.equal(result.status,200);
    assert.match((await result.json()).text,/RULE_VISIBLE_42 修订后/);
    const previous = await host.harness.conversation(Number(saved.id) as ConversationId,BACKGROUND_CONTEXT);
    assert.ok(previous);
    assert.equal(JSON.stringify(await previous.entries({order:"ascending"},200,undefined,BACKGROUND_CONTEXT)),saved.entries);
    console.log("PASS E06 restart, corrected handoff, original history unchanged");
  } finally {await reopened.close();}
} finally {
  await fake.stop();
  removeTestScratch(root,"aegis-project-disclosure-");
}
}

async function continuity(days: 7 | 30) {
  const root = mkdtempSync(path.join(tmpdir(),"aegis-project-disclosure-"));
  const vault = path.join(root,"vault"), data = path.join(root,"data");
  mkdirSync(vault);
  const fake = await startFakeModelServer(path.join(root,"fake"));
  const day = 86400000, start = Date.now();
  const fields = ["MySQL","LIMIT_SYN","DECIDE_SYN","LOCK_SYN","PENDING_SYN","SLOW_SQL_SYN"];
  const correction = "REPLICATION_SYN", excluded = ["CLAIM_SYN","UNCONFIRMED_SYN","PLAN_DECISION_SYN"];
  const preference = "EXPLAIN_SIMPLY_SYN";
  const watchMarkers = [...fields,correction,...excluded,preference,"aegis-project-context"];
  const first = await startCognitiveFixture(data,vault,fake.baseUrl,undefined,{now:start});
  let origin = first.origin, cookie = first.cookie;
  async function api(route:string,body:object,status=200,method="POST") {
    const response = await fetch(origin+"/api/"+route,{method,headers:{cookie,origin,"content-type":"application/json"},
      body:JSON.stringify(body)});
    const result = await response.json();
    assert.equal(response.status,status,route+" "+JSON.stringify(result.error));
    return result;
  }
  const save = (body:object) => api("projects/save",{receipt:crypto.randomUUID(),...body});
  const link = async (projectId:string,expectedRevision:number) => {
    const {conversationId,runtimeEpoch} = await api("conversations",{});
    const source = (await api("projects/search",{kind:"conversation",exactId:conversationId})).sources[0];
    await save({action:"link",projectId,expectedRevision,source:{kind:"conversation",id:conversationId,version:source.version}});
    return {conversationId,runtimeEpoch};
  };
  try {
    let projectId:string;
    try {
      await api("persona",{contentText:preference,authorizeDestination:true},200,"PUT");
      projectId = (await save({action:"create",name:fields[0],goal:"Learn"})).projectId;
      await save({action:"entries",projectId,expectedRevision:1,entries:[
        ...["constraint","decision","progress","pending","next"].map((kind,i)=>({kind,body:fields[i+1],
          origin:i===2?"implemented":i>=3?"plan":"personal_judgment",status:"confirmed"})),
        {kind:"progress",status:"confirmed",origin:"external_claim",body:excluded[0]},
        {kind:"next",status:"proposed",origin:"plan",body:excluded[1]},
        {kind:"decision",status:"confirmed",origin:"plan",body:excluded[2]},
      ]});
      const id = await link(projectId,2);
      const preview = (await api("projects/context",id)).context;
      for (const text of fields) assert.ok(preview.continuation.preview.includes(text),text);
      for (const text of excluded) assert.ok(!preview.continuation.preview.includes(text));
      for (const text of fields.slice(3)) assert.ok(!preview.disclosure.preview.includes(text));
      const selection = {mode:"remember",projectId,revision:3,fingerprint:preview.continuation.fingerprint,
        days,includeFuture:true,compaction:true};
      await api("projects/context",{...id,selection:{...selection,days:1}},409);
      await api("projects/context",{...id,selection});
      await api("projects/context",{...id,selection},409);
      if (days === 7) {
        const expiry = (await api("projects/context",id)).context.continuation.permission.expiresAt;
        assert.equal(expiry, start + 7 * day);
      }
      assert.equal((await fake.stats()).totalPhysicalRequests,0);
    } finally { await first.close(); }

    const next = await openCognitiveFixture(data,vault,fake.baseUrl,undefined,{now:days===7 ? start+7*day-1 : start+8*day,handoff:true});
    try {
      origin = next.origin;
      const login = await fetch(origin+"/api/auth/login",{method:"POST",headers:{origin,"content-type":"application/json"},
        body:JSON.stringify({token:tokens.owner})});
      cookie = login.headers.get("set-cookie")!.split(";")[0]!;
      const db = next.host.govDb;
      const count = () => db.prepare("SELECT count(*) n FROM continuity_grants WHERE operation='background' AND revoked_at IS NULL").get()?.n;
      assert.equal(count(),2);
      const turn = async (id:{conversationId:string;runtimeEpoch:string}, expected:string[],tool=false) => {
        const conversation = await next.host.harness.conversation(Number(id.conversationId) as ConversationId,BACKGROUND_CONTEXT);
        assert.ok(conversation);
        const before = (await fake.stats()).totalPhysicalRequests;
        const snapshot = (await api("projects/context",{conversationId:id.conversationId,runtimeEpoch:id.runtimeEpoch})).context;
        const full = expected.length && JSON.stringify(snapshot.continuation.preview).slice(1,-1);
        await fake.queue({clear:true,watchMarkers:full?[...watchMarkers,full]:watchMarkers,scripts:[
          ...(tool ? [{kind:"tool_call" as const,modelId:router,toolCall:{id:"discover",name:"tool_search",arguments:{query:"noop"}}}] : []),
          {kind:"text",modelId:router,text:"ok",rejectAdjacentUsers:true}]});
        await api("conversations/"+id.conversationId+"/chat",{runtimeEpoch:id.runtimeEpoch,chatKey:crypto.randomUUID(),content:"Continue"});
        await conversation.waitForIdle(BACKGROUND_CONTEXT);
        const stats = await fake.stats();
        assert.equal(stats.totalPhysicalRequests-before,tool?2:1);
        for (const record of stats.records.slice(before)) {
          if (full) assert.equal(record.markerHits?.[full],1);
          assert.equal(record.model,router);
          for (const text of watchMarkers) assert.equal(!!record.markerHits?.[text],
            expected.includes(text) || text===preference || (text==="aegis-project-context" && expected.length>0),text);
        }
      };
      const empty = await api("conversations",{});
      assert.equal((await api("projects/context",{conversationId:empty.conversationId,runtimeEpoch:empty.runtimeEpoch})).context,null);
      await turn(empty,[]);
      const id = await link(projectId,4);
      await turn(id,[]);
      const use = (revision:number) => ({mode:"reuse",projectId,revision});
      if (days === 7) {
        await api("projects/context",{...id,selection:use(5)});
        const expiry = start + 7 * day;
        for (const offset of [-1,0,1]) {
          assert.equal(projectToolAllowed(db,id.runtimeEpoch,id.conversationId,owner,expiry+offset),offset<0);
        }
        await next.tick(expiry + 1);
        const after = await link(projectId,5);
        await api("projects/context",{...after,selection:use(6)},409);
        await turn(after,[]);
        console.log("PASS simulated seven-day expiry, cold reuse denied, no project markers");
        return;
      }
      await api("projects/context",{...id,selection:use(5)});
      const current = (await api("projects/context",id)).context.continuation;
      assert.ok(current.active && current.compression && current.permission.includeFuture);
      const expires = current.permission.expiresAt;
      assert.ok(expires>=start+30*day);
      assert.ok(projectToolAllowed(db,id.runtimeEpoch,id.conversationId,owner,expires-1));
      assert.equal(projectToolAllowed(db,id.runtimeEpoch,id.conversationId,owner,expires),false);
      await turn(id,fields,true);
      const beforeSummary = (await fake.stats()).totalPhysicalRequests;
      const denied = await api("conversations/"+id.conversationId+"/handoff",
        {runtimeEpoch:id.runtimeEpoch,requestKey:"no-summary"},403);
      assert.equal(denied.code,"handoff_disclosure_denied");
      assert.equal((await fake.stats()).totalPhysicalRequests,beforeSummary);
      for (let i=0;i<5;i++) await turn(id,fields);
      await fake.queue({watchMarkers,scripts:[{kind:"text",modelId:router,text:"Compacted",rejectAdjacentUsers:true}]});
      assert.equal((await api("conversations/"+id.conversationId+"/compact",{runtimeEpoch:id.runtimeEpoch})).code,"compacted");
      const compact = (await fake.stats()).records.at(-1)!;
      assert.equal(compact.backgroundRole,"user");
      for (const field of fields) assert.equal(compact.markerHits?.[field],1);
      await turn(id,fields);
      const entry = (await api("projects/detail",{projectId})).project.entries.find((e:{body:string})=>e.body===fields[5]);
      await save({action:"entries",projectId,expectedRevision:5,entries:[{entryId:entry.entryId,expectedVersion:1,
        kind:"next",origin:"plan",status:"confirmed",body:correction}]});
      assert.equal(projectToolAllowed(db,id.runtimeEpoch,id.conversationId,owner),false);
      const corrected = await link(projectId,6);
      await api("projects/context",{...corrected,selection:use(7)});
      await turn(corrected,[...fields.slice(0,5),correction]);
      assert.equal(count(),2);
      await api("projects/context",{...corrected,selection:{...use(7),mode:"stopCompression"}});
      assert.equal(count(),1);
      await turn(corrected,[...fields.slice(0,5),correction]);
      const partial = (await api("projects/context",corrected)).context.continuation;
      assert.ok(partial.active && !partial.compression);
      await api("projects/context",{...corrected,selection:{...use(8),mode:"allowCompression",fingerprint:partial.fingerprint}});
      assert.equal(count(),2);
      assert.equal(db.prepare("SELECT count(DISTINCT expires_at) n FROM continuity_grants").get()?.n,1);
      assert.ok((await api("projects/context",corrected)).context.continuation.compression);
      const other = await save({action:"create",name:"AegisPi",goal:"Build"});
      const separate = await link(other.projectId,1);
      await api("projects/context",{...separate,selection:use(9)},409);
      await turn(separate,[]);
      const same = await save({action:"create",name:fields[0],goal:"Distinct"});
      const unrelated = await link(same.projectId,1);
      await api("projects/context",{...unrelated,selection:{mode:"reuse",projectId:same.projectId,revision:2}},409);
      await turn(unrelated,[]);
      await api("projects/context",{...corrected,selection:{...use(9),mode:"withdraw"}});
      assert.equal(count(),0);
      assert.equal(projectToolAllowed(db,corrected.runtimeEpoch,corrected.conversationId,owner),false);
      console.log("PASS T3 two processes, 8 simulated days, independent Persona, compression regrant, 0 summaries");
    } finally { await next.close(); }
  } finally {
    await fake.stop();
    removeTestScratch(root,"aegis-project-disclosure-");
  }
}
