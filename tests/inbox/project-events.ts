import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { archiveMetadata } from "../../src/capabilities/cognitive/capture.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { revokeVaultPolicy } from "../../src/governance/vault-ledger.ts";
import { processPending } from "../../src/governance/project-impacts.ts";
import { projectSources } from "../../src/runtime/project-sources.ts";
import { openCognitiveFixture, tokens, eventually } from "../fakes/cognitive-fixture.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const root = mkdtempSync(path.join(tmpdir(), "project-events-"));
const vault = path.join(root, "vault");
mkdirSync(vault);
const fake = await startFakeModelServer(path.join(root, "model"));
let projectId = "", entryId = "";
try {
  for (const restart of [false,true]) {
    const app = await openCognitiveFixture(path.join(root,"data"),vault,fake.baseUrl);
    try {
      const {origin,host} = app;
      const db = host.govDb;
      const owner = app.cognitive.console("owner","scope:default").owner;
      const login = await fetch(origin + "/api/auth/login",{method:"POST",headers:{origin,"content-type":"application/json"},
        body:JSON.stringify({token:tokens.owner})});
      const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
      async function post(op:string, body:unknown, status=200) {
        const response = await fetch(origin+"/api/projects/"+op,{method:"POST",headers:{origin,cookie,"content-type":"application/json"},
          body:JSON.stringify(body)});
        const data = await response.json();
        assert.equal(response.status,status,op+" "+data.error);
        return data;
      }
      const detail = async () => (await post("detail",{projectId})).project;
      function archive(id:string,text:string) {
        const rel = "raw/2026-12/"+id;
        db.prepare(`INSERT INTO cognitive_items(item_id,principal_id,scope_id,vault_binding,source_kind,title,content_sha256,
          raw_rel_path,status,fetched_at,created_at,updated_at) VALUES(?,'owner','scope:default',?,'text',?,?,?,'LINKING',1,1,1)`)
          .run(id,owner.vaultBinding,id,sha256Hex(text),rel);
        const item = createCognitiveStore(db).getItem(owner,id)!;
        const {header,meta} = archiveMetadata(item,false);
        mkdirSync(path.join(vault,rel),{recursive:true});
        writeFileSync(path.join(vault,rel,"source.md"),header+text+"\n");
        writeFileSync(path.join(vault,rel,"meta.json"),meta);
        db.prepare("UPDATE cognitive_items SET status='READY',updated_at=? WHERE item_id=?").run(Date.now(),id);
      }
      const drain = () => { while (processPending(db,o => projectSources(host,o))) { /* drain isolated fixture */ } };
      const decision = {kind:"decision",status:"confirmed",origin:"personal_judgment",body:"Pin Ruby 3.1",
        match:{subject:"Ruby",value:"3.1",type:"locked",aliases:[],channel:"stable",platform:""}};
      if (!restart) {
        projectId = (await post("save",{action:"create",name:"Pine",goal:"",receipt:"create"})).projectId;
        await post("save",{projectId,action:"entries",entries:[decision],expectedRevision:1,receipt:"pin"});
        entryId = (await detail()).entries[0].entryId;
        await post("save",{projectId,action:"alerts",enabled:true,expectedRevision:2,receipt:"on"});
        archive("private","---\nsensitivity: local-only\n---\n停止支持 Ruby 3.1。");
        drain();
        assert.equal((await post("highlight",{})).highlight,null);
        const other = (await post("save",{action:"create",name:"核对外部方案",goal:"",receipt:"create-other"})).projectId;
        await post("save",{projectId:other,action:"entries",entries:[
          {...decision,origin:"external_claim",body:"供应商预览公告"},
          {...decision,origin:"plan",body:"计划评估 Ruby 3.1"},
          {...decision,status:"proposed",body:"备选配置"},
        ],expectedRevision:1,receipt:"claims"});
        await post("save",{projectId:other,action:"alerts",enabled:true,expectedRevision:2,receipt:"other-on"});
        archive("original","中文🧭\n停止支持 Ruby 3.1。");
        const card = await eventually(async () => (await post("highlight",{})).highlight || false,6000);
        drain();
        assert.equal((await post("detail",{projectId:other})).project.impacts.length,0,"external, planned or proposed");
        await post("save",{projectId:other,action:"archive",expectedRevision:3,receipt:"other-off"});
        assert.equal(card.level,2);
        assert.equal(card.quote,"停止支持 Ruby 3.1。");
        assert.equal(card.startByte,Buffer.byteLength("中文🧭\n"));
        const [source] = (await post("search",{kind:"material",exactId:"original"})).sources;
        const link = {projectId,action:"link",expectedRevision:3,receipt:"link",excerpt:card.quote,
          source:{kind:"material",id:"original",version:source.version}};
        await post("save",{...link,excerpt:"forged"},409);
        await post("save",link);
        await post("save",link);
        const p = await detail();
        assert.equal(p.entries[0].origin,"external_claim");
        assert.equal(p.entries[0].status,"proposed");
        assert.equal(p.sources.length,1);
        const ignore = {projectId,action:"handle",expectedRevision:4,receipt:"ignore",impactId:card.impactId,disposition:"ignored"};
        assert.equal((await post("save",ignore)).revision,4);
        await post("save",ignore);
        assert.equal((await detail()).impacts.length,0);
        // No wake-up is delivered after the fixture closes. Recovery must drain more
        // than a single four-event polling batch from the durable queue.
        for (let n=0;n<9;n++) archive("backlog"+n,"Unrelated release note "+n);
        assert.ok(Number(db.prepare("SELECT count(*) n FROM project_pending").get()?.n)>4);
      } else {
        await eventually(async () => db.prepare("SELECT count(*) n FROM project_pending").get()?.n===0, 9000);
        assert.equal((await detail()).impacts.length,0);
        archive("repost","转载\n停止支持 Ruby 3.1。");
        drain();
        assert.equal((await detail()).impacts.length,0);
        archive("preview","预览版要求 Ruby 3.2。");
        drain();
        const p = await detail();
        assert.equal(p.sources.length,1);
        assert.equal(p.impacts[0].level,1);
        archive("late","要求 Ruby 3.4。");
        await post("save",{projectId,action:"entries",entries:[{...decision,entryId,expectedVersion:1,body:"new reason"}],
          receipt:"correct",expectedRevision:4});
        drain();
        assert.equal((await detail()).impacts.length,0);
        archive("fresh","要求 Ruby 3.5。");
        drain();
        assert.ok((await post("highlight",{})).highlight);
        revokeVaultPolicy(db,owner);
        const after = await detail();
        assert.equal(after.sources.length,0);
        assert.equal(after.impacts.length,0);
        assert.equal(after.history.length,2);
        assert.equal((await post("highlight",{})).highlight,null);
        assert.ok(!JSON.stringify(after).includes("停止支持"));
        assert.equal(db.prepare("SELECT count(*) n FROM personal_todos").get()?.n,0);
      }
      assert.equal((await fake.stats()).totalPhysicalRequests,0);
      assert.equal(db.prepare("SELECT count(*) n FROM budget_reservations").get()?.n,0);
    } finally { await app.close(); }
  }
  console.log("PASS I01/03/10/11 HTTP, restart, auto archive, private exclusion, linked excerpts, replay, CAS, late work, 0 requests");
} finally { await fake.stop(); await rmDirWithRetry(root); }
