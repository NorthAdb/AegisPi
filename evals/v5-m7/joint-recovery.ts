import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { openCognitiveFixture,router,tokens } from "../../tests/fakes/cognitive-fixture.ts";
import { prepareProject,withPresence } from "../v5-m6/prepare.ts";
import { loginOwner } from "./console.ts";

if (process.argv.includes("--child")) {
  const [{dir,root,url}]=await once(process,"message");
  const {host,origin}=await openCognitiveFixture(join(dir,"data"),join(dir,"vault"),url);
  let cookie="";
  async function post(endpoint:string,body:object,status=200,extra={}) {
    const response=await fetch(origin+"/api/"+endpoint,{method:"POST",
      headers:{origin,cookie,...extra,"content-type":"application/json"},body:JSON.stringify(body)});
    if (!cookie) cookie=response.headers.get("set-cookie")!.split(";")[0]!;
    assert.equal(response.status,status,endpoint);
    return response.json();
  }
  await post("auth/login",{token:tokens.owner});
  const {conversationId,runtimeEpoch,chatKey,allow,conv}=await prepareProject(host,root,post);
  await post("projects/context",{conversationId,runtimeEpoch,selection:{...allow,acceptAccountRisk:true}});
  writeFileSync(join(dir,"identity"),JSON.stringify({conversationId,runtimeEpoch,chatKey}));
  await withPresence(post,conversationId,runtimeEpoch,chatKey,"检查两个目录的计算并修复 A",()=>conv.waitForIdle(ctx));
  process.exit(72);
}

for (const cut of [3,4,5,6]) {
  const dir=mkdtempSync(join(tmpdir(),"joint-recovery-"));
  const root=realpathSync.native(mkdtempSync(resolve("aegis-repair-")));
  const path="entry.py",counter=join(dir,"launches");
  const original="from pathlib import Path\nwith open("+JSON.stringify(counter)+",'ab') as log: log.write(Path.cwd().name.encode())\n"+
    "n=int(Path('input').read_text())\nPath('output').write_text(str(n//0))\n";
  mkdirSync(join(dir,"vault"));
  const fake=await startFakeModelServer(join(dir,"fake"));
  try {
    writeFileSync(join(root,path),original);
    for(const cwd of ["A","B"]) {
      mkdirSync(join(root,cwd));
      writeFileSync(join(root,cwd,"input"),cwd==="A"?"14":"22");
    }
    const calls=[...["A","B"].map(cwd=>({name:"shell",arguments:{
      command:process.platform==="win32"?"python":"python3",args:["../"+path],cwd,verification:true}})),
      {name:"read",arguments:{path}},
      {name:"edit",arguments:{path,edits:[{oldText:"n//0",newText:"n//2"}],forCheck:"$check:joint0"}},
      {name:"shell",arguments:{recheck:"$check:joint0",verification:true}}];
    const barrier=(i:number)=>i===cut ? {holdBarrierKey:"cut",holdUntilRelease:true} : {};
    await fake.queue({scripts:[...calls.map((call,i)=>({kind:"tool_call" as const,modelId:router,
      toolCall:{id:"joint"+i,...call},...barrier(i)})),{kind:"text",modelId:router,text:"confirmed-seven",...barrier(5)}]});
    const child=fork(import.meta.filename,["--child"],{timeout:150000,windowsHide:true});
    const closed=once(child,"close");
    child.send({dir,root,url:fake.baseUrl});
    if (cut<6) {
      const arrived=await fake.waitBarrier("cut",120000);
      child.kill();
      await closed;
      await fake.releaseBarrier("cut");
      assert(arrived.arrived);
    } else assert.equal((await closed)[0],72);
    const {conversationId:id,runtimeEpoch,chatKey}=JSON.parse(readFileSync(join(dir,"identity"),"utf8"));
    const check=async()=>{
      assert.equal((await fake.stats()).totalPhysicalRequests,Math.min(cut+1,6));
      assert.equal(readFileSync(counter,"utf8"),cut>=5?"ABA":"AB");
      assert.equal(readFileSync(join(root,path),"utf8"),cut>=4?original.replace("n//0","n//2"):original);
      for (const cwd of ["A","B"]) assert.equal(readFileSync(join(root,cwd,"input"),"utf8"),cwd==="A"?"14":"22");
      assert(!existsSync(join(root,"B/output")));
      if (cut>=5) assert.equal(readFileSync(join(root,"A/output"),"utf8"),"7");
      else assert(!existsSync(join(root,"A/output")));
    };
    await check();
    let prior;
    for (let reopen=0;reopen<2;reopen++) {
      const app=await openCognitiveFixture(join(dir,"data"),join(dir,"vault"),fake.baseUrl);
      try {
        const {host,origin}=app;
        const conv=await host.harness.conversation(Number(id) as ConversationId,ctx);
        await conv!.waitForIdle(ctx);
        const cookie=await loginOwner(origin);
        const facts=async()=>{
          const res=await fetch(origin+"/api/conversations/"+id+"/facts",{method:"POST",
            headers:{origin,cookie,"content-type":"application/json"},body:JSON.stringify({runtimeEpoch,chatKey})});
          assert.equal(res.status,200);
          return res.json();
        };
        const state=await facts();
        assert.deepEqual(await facts(),state);
        assert(!host.canUseTool(id,"shell"));
        const rows=host.govDb.prepare("SELECT receipt,action FROM project_receipts WHERE receipt GLOB 'local/*' ORDER BY rowid").all();
        assert.equal(rows.length,cut>=5?4:cut>=4?3:2);
        assert.equal(rows.filter(r=>r.action==="local_file_verified").length,Number(cut>=4));
        assert.equal(rows.filter(r=>r.action==="local_exited_verified/0").length,Number(cut>=5));
        const bills=host.govDb.prepare("SELECT state,actual_mu FROM budget_reservations ORDER BY rowid").all();
        assert.equal(bills.length,Math.min(cut+1,6));
        assert.equal(bills.filter(r=>r.state==="SETTLED").length,cut);
        if (prior) assert.deepEqual({rows,bills},prior);
        prior={rows,bills};
        assert.equal(JSON.stringify(await host.readConversationMessages(id)).includes("confirmed-seven"),cut===6);
      } finally {await app.close()}
      await check();
    }
    console.log("PASS",cut,dir,"two reopens, unchanged receipts, files, launches and requests");
  } finally {await fake.stop();rmSync(root,{recursive:true,force:true})}
}
