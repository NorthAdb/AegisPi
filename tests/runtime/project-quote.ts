import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { observeVaultFile } from "../../src/capabilities/cognitive/vault-evidence.ts";
import { readWorkspaceFile } from "../../src/capabilities/workspace/reader.ts";
import { archiveMetadata } from "../../src/capabilities/cognitive/capture.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { revokeVaultPolicy } from "../../src/governance/vault-ledger.ts";
import { processPending } from "../../src/governance/project-impacts.ts";
import { projectSources } from "../../src/runtime/project-sources.ts";
import { openCognitiveFixture, tokens, router } from "../fakes/cognitive-fixture.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { removeTestScratch } from "../support/scratch.ts";

const root = mkdtempSync(path.join(tmpdir(), "quote-check-"));

const fake = await startFakeModelServer(path.join(root, "model"));
try {
  for (const mode of ["file","parent","send","binding","roundTrip","lifecycle","stop","close"] as const) {
    const vault = path.join(root, mode);
    mkdirSync(vault);
    let beforeSend: (() => void) | undefined;
    const profile = {now:Date.now(),unbound:false,onReservationRecorded:()=>beforeSend?.()};
    const app = await openCognitiveFixture(path.join(root,"data-"+mode),vault,fake.baseUrl,undefined,profile);
    let closed = false;
    try {
      const {origin,host} = app;
      const db = host.govDb;
      const owner = app.cognitive.console("owner","scope:default").owner;
      const request = (endpoint:string, body:object, cookie = "") => fetch(origin + "/api/" + endpoint, {
        method:"POST", headers:{origin,cookie,"content-type":"application/json",connection:"close"}, body:JSON.stringify(body)});
      const login = async (token:string=tokens.owner) => (await request("auth/login",{token})).headers.get("set-cookie")!.split(";")[0]!;
      const cookie = await login(), second = await login();
      async function post(op:string, body:object, status=200, session=cookie) {
        const response = await request("projects/"+op,body,session);
        const data = await response.json();
        assert.equal(response.headers.get("cache-control"),"no-store");
        assert.equal(response.status,status,op+" "+data.error);
        return data;
      }
      const {projectId} = await post("save",{action:"create",name:"Pine",goal:"",receipt:"create"});
      const decision = {kind:"decision",status:"confirmed",origin:"personal_judgment",body:"Pin Ruby 3.1",
        match:{subject:"Ruby",value:"3.1",type:"locked",aliases:[],channel:"stable",platform:""}};
      await post("save",{projectId,action:"entries",entries:[decision],expectedRevision:1,receipt:"pin"});
      await post("save",{projectId,action:"alerts",enabled:true,expectedRevision:2,receipt:"on"});
      const rel = "raw/2026-12/original", text = "中文🧭\n停止支持 Ruby 3.1。";
      db.prepare(`INSERT INTO cognitive_items(item_id,principal_id,scope_id,vault_binding,source_kind,title,content_sha256,
        raw_rel_path,status,fetched_at,created_at,updated_at) VALUES('original','owner','scope:default',?,'text','标题',?,?,'LINKING',1,1,1)`)
        .run(owner.vaultBinding,sha256Hex(text),rel);
      const item = createCognitiveStore(db).getItem(owner,"original")!;
      const {header,meta} = archiveMetadata(item,false);
      mkdirSync(path.join(vault,rel),{recursive:true});
      const file = path.join(vault,rel,"source.md");
      writeFileSync(file,header+text+"\n");
      writeFileSync(path.join(vault,rel,"meta.json"),meta);
      const parent = "wiki/parent.md";
      writeFileSync(path.join(vault,parent),"普通父文件");
      const basis = observeVaultFile(db,owner,vault,readWorkspaceFile(vault,parent));
      observeVaultFile(db,owner,vault,readWorkspaceFile(vault,rel+"/source.md"),[basis.versionId]);
      db.prepare("UPDATE cognitive_items SET status='READY',updated_at=? WHERE item_id='original'").run(Date.now());
      while (processPending(db,o => projectSources(host,o))) { /* drain */ }
      const {impactId,linkId,version} = (await post("highlight",{})).highlight;
      const selected = {projectId,impactId,linkId};
      const preview = async () => {
        const data = await post("quote",selected);
        assert.equal(data.quote,"停止支持 Ruby 3.1。");
        assert.equal(data.decision,decision.body);
        assert.equal(data.destination.modelId,router);
        return {...selected,confirm:data.confirmation};
      };
      if (mode === "stop" || mode === "close") {
        const pending = await preview();
        const running = await preview();
        await fake.queue({scripts:[{kind:"text",modelId:router,firstChunkBarrierKey:mode,
          chunks:["禁止展示首段","禁止展示尾段"],chunkDelayMs:1000}]});
        const response = request("projects/quote",running,cookie);
        assert.ok((await fake.waitBarrier(mode)).arrived);
        if (mode === "stop") {
          await app.cognitive.stop();
          await post("quote",pending,409);
          assert.equal((await post("quote",selected)).available,false);
          assert.equal((await post("highlight",{})).highlight.linkId,linkId);
        } else {
          await app.closeWeb();
          const ctx = {host,owner,session:"test",current:()=>true,guard:()=>{}};
          assert.deepEqual(await app.cognitive.quoteCheck(ctx,selected),{available:false});
        }
        const late = await response;
        assert.ok(!late.ok);
        assert.doesNotMatch(await late.text(),/禁止展示/);
        if (mode === "close") {
          await app.close();
          closed = true;
          const restarted = await openCognitiveFixture(path.join(root,"data-"+mode),vault,fake.baseUrl,undefined,profile);
          try {
            const ctx = {host:restarted.host,owner,session:"test",current:()=>true,guard:()=>{}};
            await assert.rejects(restarted.cognitive.quoteCheck(ctx,pending),/impact_changed/);
            assert.equal((await restarted.cognitive.quoteCheck(ctx,selected)).available,true);
          } finally { await restarted.close(); }
        }
        console.log("PASS disabled and discarded late answer",mode);
        continue;
      }
      if (mode === "file" || mode === "parent") {
        const stale = await preview();
        const target = mode === "file" ? file : path.join(vault,parent);
        const old = readFileSync(target);
        // Simulate an external edit in the disposable Vault only.
        writeFileSync(target,mode === "file" ? header+"停止支持 Ruby 3.1。\n" : "---\nsensitivity: local-only\n---\n变更");
        await post("quote",stale,409);
        writeFileSync(target,old);
        assert.equal((await post("quote",selected)).available,false);
        assert.equal((await fake.stats()).totalPhysicalRequests,0);
        assert.equal(db.prepare("SELECT count(*) n FROM budget_reservations").get()?.n,0);
        console.log("PASS changed and restored",mode);
        continue;
      }
      await post("quote",{...selected,quote:"forged"},400);
      await post("quote",{...selected,scopeId:"other"},400);
      const observer = await login(tokens.observer);
      assert.equal((await post("quote",selected,200,observer)).available,false);
      const expired = await preview();
      const actualNow = Date.now;
      try {
        Date.now = () => actualNow() + 121_000;
        await post("quote",expired,409);
      } finally { Date.now = actualNow; }
      const stale = await preview();
      await post("quote",stale,409,second);
      await post("quote",stale,409);
      async function setVault(vaultRoot: string | null) {
        const response = await fetch(origin+"/api/operator-settings", {
          method:"PATCH", headers:{origin,cookie,"content-type":"application/json"}, body:JSON.stringify({vaultRoot}) });
        assert.equal(response.status,200,await response.text());
      }
      if (mode === "lifecycle" || mode === "binding") {
        for (const reason of mode === "binding" ? ["binding"] : ["cancel","logout"]) {
          const ticket = await preview();
          await fake.queue({scripts:[{kind:"text",modelId:router,firstChunkBarrierKey:reason,
            chunks:["禁止展示首段","禁止展示尾段"],chunkDelayMs:900}]});
          const late = request("projects/quote",ticket,cookie);
          assert.ok((await fake.waitBarrier(reason)).arrived);
          if (reason === "binding") {
            await setVault(null);
            await setVault(vault);
          } else if (reason === "cancel") await post("quote",{cancel:ticket.confirm});
          else assert.ok((await request("auth/logout",{},cookie)).ok);
          const discarded = await late;
          assert.ok(!discarded.ok);
          assert.doesNotMatch(await discarded.text(),/禁止展示/);
          console.log("PASS discarded late answer",reason);
        }
        continue;
      }
      if (mode === "roundTrip") {
        const roundTrip = await preview();
        await setVault(null);
        await setVault(vault);
        await post("quote",roundTrip,409);
        assert.equal((await post("quote", selected)).available, false);
        continue;
      }
      const detached = await preview();
      profile.unbound = true;
      assert.equal((await post("quote",selected)).available,false);
      await post("quote",detached,409);
      profile.unbound = false;
      const slots = host.config.modelSlots;
      const swap = await preview();
      const old = slots[0]!;
      slots[0] = {...old,modelId:"alternate"};
      slots[0] = {...old};
      await post("quote",swap,409);
      const slot = slots[0]!;
      const wrong = await preview();
      slot.outboundAuthorized = false;
      await post("quote",wrong,409);
      slot.outboundAuthorized = true;
      await post("quote",wrong,409);
      assert.equal((await fake.stats()).totalPhysicalRequests,0);
      assert.equal(db.prepare("SELECT count(*) n FROM budget_reservations").get()?.n,0);

      const cancelled = await preview();
      await post("quote",{cancel:cancelled.confirm});
      await post("quote",cancelled,409);
      const switched = await preview();
      assert.ok((await request("auth/login",{token:tokens.observer},cookie)).ok);
      await post("quote",switched,409);
      const first = await preview();
      await post("quote",{cancel:first.confirm},200,second);
      assert.ok((await request("auth/logout",{},second)).ok);
      await fake.queue({scripts:[{kind:"text",modelId:router,text:"版本不兼容。"}]});
      const raced = await Promise.all([1,2].map(() => request("projects/quote",first,cookie)));
      assert.deepEqual(raced.map(r=>r.status).sort(),[200,409]);
      assert.equal((await raced.find(r=>r.ok)!.json()).answer,"版本不兼容。");
      assert.equal((await fake.stats()).totalPhysicalRequests,1);
      const source = db.prepare(`SELECT * FROM conversation_sources WHERE source_type='vault_read'`).get();
      assert.equal(source?.source_id,"vault:"+rel+"/source.md");
      assert.equal(source?.version_ref,version);
      assert.equal(source?.content_digest,sha256Hex(readFileSync(file,"utf8")));
      assert.match(String(db.prepare("SELECT owner_task_id FROM budget_reservations").get()?.owner_task_id),/^cognitive:quote:/);
      const id = String(source?.conversation_id);
      const runtimeEpoch = host.runtimeEpoch;
      for (const action of ["chat","compact","handoff","branch-retry","attachments"]) {
        const result = await request("conversations/"+id+"/"+action,{runtimeEpoch,chatKey:"reuse",content:"继续"},cookie);
        assert.equal(result.status,403,action+" "+result.status);
      }
      for (const [method,tail] of [["PATCH",""],["DELETE",""],["GET","/export"],["GET","/snapshot"],["GET","/events"]] as const) {
        const r = await fetch(origin+"/api/conversations/"+id+tail,{method,headers:{origin,cookie,"content-type":"application/json"},
          body:method==="PATCH" ? JSON.stringify({runtimeEpoch,title:"禁止更名"}) : undefined});
        await r.body?.cancel();
        assert.equal(r.status,403,method+" "+tail+" "+r.status);
      }
      const list = await fetch(origin+"/api/conversations?includeBackground=1&conversationId="+id,{headers:{cookie}});
      assert.equal(list.status,200);
      assert.deepEqual((await list.json()).conversations,[]);
      const pending = await preview();
      beforeSend = () => { slot.outboundAuthorized = false; };
      const denied = await request("projects/quote",pending,cookie);
      assert.ok(!denied.ok);
      assert.equal(slot.outboundAuthorized,false);
      beforeSend = undefined;
      slot.outboundAuthorized = true;
      assert.equal((await fake.stats()).totalPhysicalRequests,1);

      for (const script of [
        {kind:"http_error" as const,modelId:router,httpStatus:503,errorMessage:"unavailable"},
        {kind:"tool_call" as const,modelId:router,toolCall:{id:"refuse",name:"write",arguments:{}}}
      ]) {
        const once = await preview();
        const before = (await fake.stats()).totalPhysicalRequests;
        await fake.queue({scripts:[script]});
        assert.equal((await request("projects/quote",once,cookie)).ok,false);
        await post("quote",once,409);
        assert.equal((await fake.stats()).totalPhysicalRequests,before+1);
      }
      const held = await preview(), replay = await preview();
      await fake.queue({scripts:[{kind:"text",modelId:router,firstChunkBarrierKey:"quote",
        chunks:["禁止展示首段","禁止展示尾段"],chunkDelayMs:1200}]});
      const running = request("projects/quote",held,cookie);
      assert.ok((await fake.waitBarrier("quote")).arrived);
      revokeVaultPolicy(db,owner);
      const response = await running;
      assert.ok(!response.ok);
      assert.ok(!(await response.text()).includes("禁止展示"));
      await post("quote",replay,409);
      assert.equal((await fake.stats()).totalPhysicalRequests,4);
      assert.equal((await fake.stats()).records[3]?.stream,true);
      assert.equal(db.prepare("SELECT count(*) n FROM conversation_messages_fts").get()?.n,0);
      console.log("PASS quote: session isolation, single use, exact vault source, pre-send and in-flight revocation");
    } finally { if (!closed) await app.close(); }
  }
} finally { await fake.stop(); }
removeTestScratch(root,"quote-check-");
