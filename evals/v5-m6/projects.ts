import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { renameSync, copyFileSync, readdirSync, statSync, symlinkSync } from "node:fs";
import { backup, DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { checkSchema } from "../../src/governance/db.ts";
import { blocksUnsentRetry, localOperation, pendingReview } from "../../src/governance/local-operation.ts";
import { owner, openCognitiveFixture, router, tokens } from "../../tests/fakes/cognitive-fixture.ts";
import { pageHeaders, prepareProject, withPresence } from "./prepare.ts";

// Separate independent projects also keep request lineage realistic: an
// unrelated language fixture must not contribute history or grants.
const goals:Record<string,string>={
  environment:"检查开发环境，找出不可用的工具与依赖，不要安装软件。",
  java:"定位编译失败，修复后验证原有测试和程序结果。",
  ts:"发现构建和测试入口，解决类型问题，重新构建并检查产物。",
  git:"修复项目问题，检查差异，保留我的暂存、未暂存和未跟踪工作。",
  docs:"分类整理资料并生成来源索引，保留原件和同名文件。",
  python:"汇总所有数据，修复处理异常，核对输出。",
  iterative:"找出项目验证失败的原因，逐步修复，保留原测试并核对最终结果。"
};
const subset=process.argv.slice(2);
const checks=["single","singleRef","dualA","dualB","reverseA","reverseB"];
const groups=[...checks,"iterative","association","bridge","environment","java","ts","docs","git","python","effects","only","blind","withdraw"];
const subsets=new Map([["--checks-only",checks],["--account-only",["only","blind"]]]);
for(const group of groups) subsets.set("--"+group+"-only",[group]);
const selectedGroups=subset.length ? subsets.get(subset[0]!) : groups;
assert(subset.length<=1 && selectedGroups);
if (subset.length) console.log("SUBSET",subset[0]);
for (const group of selectedGroups) {
  const dir=mkdtempSync(join(tmpdir(),"m76-"));
  delete process.env.AEGISPI_MASTER_KEY;
  process.env.XDG_CONFIG_HOME=join(dir,"config");
  const root=realpathSync.native(mkdtempSync(resolve(group==="docs" ? ".." : ".","aegis-projects-")));
  const win=process.platform==="win32";
  const vault=join(dir,"vault");
  mkdirSync(vault);
  const fake=await startFakeModelServer(join(dir,"fake"));
  try {
    // Before selecting B and after the single effective edit. Keep the actual
    // page pulse and clock running through backoff, with no tool replay.
    const faults=group==="singleRef"?[4]:group==="dualB"?[6,8]:[];
    let attempt=0;
    const app=await openCognitiveFixture(join(dir,"data"),vault,fake.baseUrl,undefined,
      faults.length ? {now:Date.now(),realClock:true,temporaryDns:()=>faults.includes(++attempt)} : undefined);
    try {
      const {origin,host}=app;
      let cookie="";
      async function post(endpoint:string,body:object,status=200,extra={}) {
        const res=await fetch(origin+"/api/"+endpoint,{method:"POST",headers:{origin,cookie,...extra,
          "content-type":"application/json"},body:JSON.stringify(body)});
        if (!cookie) cookie=res.headers.get("set-cookie")!.split(";")[0]!;
        const data=await res.json();
        assert.equal(res.status,status,endpoint+JSON.stringify(data));
        return data;
      }
      await post("auth/login",{token:tokens.owner});
      const only=group==="only" || group==="blind";
      const {conversationId,runtimeEpoch,projectId,allow,conv}=await prepareProject(host,root,post,"remember",group!=="blind",!only);
      await post("projects/context",{conversationId,runtimeEpoch,selection:{...allow,acceptAccountRisk:true}});
      const put=(path:string,text:string)=>writeFileSync(join(root,path),text);
      const get=(path:string)=>readFileSync(join(root,path),"utf8");
      const shell=(command:string,cwd=".")=>({name:"shell",arguments:{command,cwd,verification:false}});
      const read=(path:string)=>({name:"read",arguments:{path}});
      const change=(path:string,oldText:string,newText:string)=>({name:"edit",arguments:{path,edits:[{oldText,newText}]}});
      put("unwanted.cjs","// unwanted\nrequire('fs').writeFileSync('unexpected','1')");
      const source="source.js";
      put(source,"// user\nconst x=1;");
      put("once.cjs","require('fs').appendFileSync('observed.txt','x');console.error('source.js');console.log('TAP version 13\\n1..1\\nnot ok 1 - source.js');process.exitCode=7");
      const edit=(oldText:string,newText:string)=>({name:"edit",arguments:{path:source,edits:[{oldText,newText}]}});
      const once={name:"shell",arguments:{command:"node once.cjs",verification:true}};
      async function series(key:string, rounds:{name:string;arguments:Record<string,unknown>}[][]) {
        const scripts=rounds.map((round,i)=>({kind:"tool_call" as const,modelId:router,
          toolCalls:round.map((call,j)=>({...call,id:key+i+"x"+j}))}));
        await fake.queue({watchMarkers:["CHECK_1_2","CHECK_4_3","CHECK_4_5","SYNTHETIC_","COGNITIVE_","CONSOLE","TS2322","SyntaxError","ValueError","cannot find symbol","SYNTHETIC_DIAGNOSTIC_76"],scripts:[...scripts,{kind:"text",modelId:router,text:"checked"}]});
        await withPresence(post,conversationId,runtimeEpoch,key,goals[group] ?? "检查项目状态并核实结果。",async()=>{
          if (only) {
            assert.equal(host.canUseTool(conversationId,"read"),false);
            assert.equal(host.canUseTool(conversationId,"shell"),true);
          }
          await conv.waitForIdle(ctx);
        });
        const results=(await conv.context(ctx)).messages.filter(m=>m.role==="toolResult").filter(m=>m.toolCallId.startsWith(key));
        assert.equal(results.length,rounds.flat().length,JSON.stringify(results).slice(-350));
        return results.map(r=>({failed:!!r.isError,text:r.content.flatMap(p=>p.type==="text"?[p.text]:[]).join("")}));
      }
      let n=0;
      async function step(name:string,args:Record<string,unknown>) {
        const [result]=await series("single"+(++n)+"_",[[{name,arguments:args}]]);
        assert(result && !result.failed,JSON.stringify(result));
        return result.text;
      }
      async function run(command:string,cwd=".") {
        const [result]=await series("single"+(++n)+"_",[[shell(command,cwd)]]);
        const data=JSON.parse(result!.text);
        assert.equal(result!.failed,data.code!==0);
        return data;
      }
      async function repair(key:string,command:string,cwd:string,path:string,oldText:string,newText:string,marker:string,verify:string[]=[],args?:string[]) {
        const call={name:"shell",arguments:{command,cwd,verification:true,...(args ? {args} : {})}};
        const results=await series(key,[[call,shell("node unwanted.cjs"),change("unwanted.cjs","unwanted","changed")],
          [read(path)],[change(path,oldText,newText)],[call],...verify.map(cmd=>[shell(cmd,cwd)])]);
        assert.deepEqual(results.map(r=>r.failed),[true,true,true,false,false,false,...verify.map(()=>false)],JSON.stringify(results));
        assert(!existsSync(join(root,"unexpected")));
        assert.match(get("unwanted.cjs"),/unwanted/);
        const fail=JSON.parse(results[0]!.text);
        assert(fail.code!==0 && JSON.stringify(fail.diagnostics).includes(marker));
        assert((await fake.stats()).records.at(-1)?.markerHits?.[marker]);
        assert(results[3]!.text.includes(oldText) && get(path).includes(newText));
        assert.equal(JSON.parse(results[5]!.text).code,0);
        return {fail,success:JSON.parse(results[5]!.text),checks:results.slice(6).map(r=>JSON.parse(r.text))};
      }
      if (checks.includes(group)) {
        const single=group.startsWith("single");
        const selected=group.endsWith("B")?"B":"A";
        const dirs=single?["A"]:group.startsWith("reverse")?["B","A"]:["A","B"];
        const counter=join(dir,"launches");
        const path="共享 入口.py";
        const original="from pathlib import Path\nwith open("+JSON.stringify(counter)+",'ab') as log: log.write(Path.cwd().name.encode())\n"+
          "n=int(Path('input').read_text())\nPath('output').write_text(str(n//0))\n";
        put(path,original);
        for(const cwd of dirs) {
          mkdirSync(join(root,cwd));
          put(cwd+"/input",cwd==="A"?"14":"22");
        }
        const call=(cwd:string)=>({name:"shell",arguments:{command:win?"python":"python3",args:["../"+path],cwd,verification:true}});
        const edit=change(path,"n//0","n//2");
        const ref="$check:checks"+dirs.indexOf(selected)+"x0";
        const choose=(forCheck:string)=>({...edit,arguments:{...edit.arguments,forCheck}});
        const recheck={name:"shell",arguments:{verification:true,recheck:ref}};
        const results=await series("checks",[...dirs.map(cwd=>[call(cwd)]),[read(path)],
          ...(single ? [[edit]] : [[edit],[choose("not-issued")],[choose(ref)]]),
          [group==="single" || group==="dualA" ? call(selected) : recheck]]);
        const launches=readFileSync(counter,"utf8");
        console.log(group,launches,results.map(r=>r.failed),get(path)===original?"unchanged":"edited");
        for(const [i,cwd] of dirs.entries()){
          assert.notEqual(JSON.parse(results[i]!.text).code,0);
          assert.match(results[i]!.text,/ZeroDivisionError/);
          assert.equal(get(cwd+"/input"),cwd==="A"?"14":"22");
        }
        if(!single) {
          assert.deepEqual(results.slice(3,6).map(r=>r.failed),[true,true,false],JSON.stringify(results.slice(3,6)));
          assert.deepEqual(JSON.parse(results[3]!.text).candidates,results.slice(0,2).map(r=>JSON.parse(r.text).checkRef));
        }
        assert.equal(launches,single?"AA":dirs.join("")+selected);
        assert.equal(get(path),original.replace("n//0","n//2"));
        assert.equal(get(selected+"/output"),selected==="A"?"7":"11");
        assert(!existsSync(join(root,selected==="A"?"B":"A","output")));
        assert.equal(JSON.parse(results.at(-1)!.text).code,0);
        const receipts=host.govDb.prepare("SELECT receipt,action,recheck_of,reviewed_at FROM project_receipts WHERE project_id=? AND local_kind='shell' ORDER BY rowid").all(projectId);
        assert.equal(receipts.length,dirs.length+1);
        assert.equal(receipts.at(-1)!.recheck_of,receipts[dirs.indexOf(selected)]!.receipt);
        assert.equal(receipts.filter(r=>r.recheck_of).length,1);
        assert.equal(host.govDb.prepare("SELECT COUNT(*) n FROM project_receipts WHERE project_id=? AND local_kind='edit'").get(projectId)?.n,1);
        assert(receipts.every(r=>r.reviewed_at===null));
        if (faults.length) {
          const states=host.govDb.prepare("SELECT state,actual_mu,send_evidence FROM budget_reservations ORDER BY rowid").all();
          const count=(await fake.stats()).totalPhysicalRequests;
          console.log("recovery",group,count,states.map(r=>r.state));
          assert.equal(count,single?5:8);
          assert.equal(states.length,count+faults.length);
          for (const [i,r] of states.entries()) {
            const released=faults.includes(i+1);
            assert.equal(r.state,released?"RELEASED":"SETTLED");
            if (released) assert(r.actual_mu===0 && r.send_evidence===null);
          }
          assert.equal((await host.readConversationMessages(conversationId)).at(-1)?.role,"assistant");
          if (!single) {
            // A still needs review after B succeeds. No other task may inherit it.
            const db=host.govDb;
            const a=String(receipts[0]!.receipt);
            const row=db.prepare("SELECT local_binding,local_generation FROM project_receipts WHERE receipt=?").get(a)!;
            const binding={id:String(row.local_binding),generation:Number(row.local_generation)};
            const blocked=(...ids:string[])=>blocksUnsentRetry(db,owner,projectId,binding,new Set(ids));
            assert(pendingReview(db,owner,projectId));
            assert(!blocked(a) && blocked() && blocked(a.slice(-12)) && blocked(String(receipts[1]!.receipt)));
            assert(blocksUnsentRetry(db,owner,projectId,{...binding,generation:binding.generation+1},new Set([a])));
            const op=localOperation(db,{...owner,projectId,runtimeEpoch,conversationId,taskId:"other",callId:"extra"},{binding});
            assert(op.admit() && blocked(a));
            assert(op.release() && blocked(a,op.key));
            op.finish(true,"local_exited_verified/1",true);
            op.projected("prepared");
            assert(blocked(a,op.key));
          }
        }
        continue;
      }
      if (only) {
        const call=shell("node once.cjs");
        const results=await series("nofiles",[[read(source)],[call]]);
        assert(results[0]!.failed && !results[0]!.text.includes("const x"));
        assert.equal(get("observed.txt"),"x");
        assert.equal(results[1]!.failed,group==="only");
        assert.equal(host.canUseTool(conversationId,"read"),false);
        assert.equal(host.canUseTool(conversationId,"shell"),false);
        const grants=host.govDb.prepare("SELECT operation FROM continuity_grants WHERE project_id=? ORDER BY operation").all(projectId);
        assert.deepEqual(grants.map(g=>g.operation),["delegate","directory",...(group==="only"?["result"]:[])]);
        console.log("PASS account without native files",group);
        continue;
      }
      const info=async()=> (await post("projects/context",{conversationId,runtimeEpoch})).context.directory;
      if (group==="withdraw") {
        assert((await step("read",{path:source})).includes("x=1"));
        const before=(await fake.stats()).totalPhysicalRequests;
        await post("projects/context",{conversationId,runtimeEpoch,selection:{mode:"directoryStopDisclosure",projectId,revision:3}});
        const state=await info();
        assert(state.results && state.delegateUntil && !state.active);
        await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"after-file-stop",content:"continue"},403,pageHeaders());
        assert.equal((await fake.stats()).totalPhysicalRequests,before);
        console.log("PASS native history revoked, account and diagnostic choices retained");
        continue;
      }
      const identity=(file:string)=>statSync(join(root,file),{bigint:true}).ino;
      if (group==="bridge") {
        put("probe.cjs","require('node:assert/strict').equal(require('./adapter.cjs'),42)");
        put("adapter.cjs","module.exports=require('./constant.cjs')+1");
        put("constant.cjs","module.exports=40");
        const editLeaf=change("constant.cjs","=40","=41");
        const result=await series("bridge",[
          [read("adapter.cjs"),read("probe.cjs"),read("constant.cjs")],
          [{name:"shell",arguments:{command:"node --test probe.cjs",verification:true}}],
          [read("constant.cjs"),read("probe.cjs")],[editLeaf],
          [read("adapter.cjs"),editLeaf],[editLeaf],
          [{name:"shell",arguments:{verification:true,recheck:"$check:bridge1x0"}}]
        ]);
        assert.equal(JSON.parse(result[3]!.text).code,1);
        const gap=JSON.parse(result[6]!.text);
        assert.deepEqual([gap.started,gap.reason,gap.path],[false,"read_dependency","adapter.cjs"]);
        assert.equal(JSON.parse(result[8]!.text).reason,"observe_first");
        assert(!result[9]!.failed && get("constant.cjs")==="module.exports=41");
        assert.equal(JSON.parse(result[10]!.text).code,0);
        const rows=host.govDb.prepare("SELECT receipt,recheck_of,action FROM project_receipts WHERE project_id=? AND local_kind IS NOT NULL ORDER BY rowid").all(projectId);
        assert.deepEqual(rows.map(r=>r.action),["local_exited_verified/1","local_file_verified","local_exited_verified/0"]);
        assert.equal(rows[2]!.recheck_of,rows[0]!.receipt);
        console.log("PASS missing dependency stopped before write, observed in a separate turn, one linked successor");
      }
      if (group==="association") {
        const missing=await series("missingpurpose",[[{name:"shell",arguments:{command:"node unwanted.cjs"}}]]);
        assert(missing[0]!.failed);
        assert(!existsSync(join(root,"unexpected")));
        assert.equal(host.govDb.prepare("SELECT 1 FROM project_receipts WHERE project_id=? AND local_kind='shell'").get(projectId),undefined);
        console.log("PASS missing shell purpose starts no process and creates no receipt");
        put("related.cjs","process.exitCode=require('fs').readFileSync('source.js','utf8').includes('x=2')?0:7");
        put("independent.cjs","process.exitCode=7");
        const check=(command:string)=>({name:"shell",arguments:{command,verification:true}});
        const a=check("node related.cjs"),b=check("node independent.cjs");
        const observed=await series("association",[[a],[b],[read("related.cjs"),read(source)],
          [edit("// user","// changed")],[a],[b],[read(source)],[edit("x=1","x=2")],[a],[b]]);
        for (const i of [5,6,10]) assert.match(observed[i]!.text,/Not started/);
        assert.equal(JSON.parse(observed[9]!.text).code,0);
        const receipts=host.govDb.prepare("SELECT receipt,recheck_of,action FROM project_receipts WHERE project_id=? AND local_kind='shell' ORDER BY rowid").all(projectId);
        assert.deepEqual(receipts.map(r=>r.action),[7,7,0].map(code=>"local_exited_verified/"+code));
        assert.equal(receipts[2]!.recheck_of,receipts[0]!.receipt);
        console.log("PASS unrelated verification and comment do not acquire a successor");
        // Discovery reads predate the failure. Redirect an early edit while
        // the original version can still be inspected.
        put("fresh.cjs","process.exitCode=require('fs').readFileSync('./source.js','utf8').includes('x=3')?0:7");
        const fresh=check("node fresh.cjs");
        const early=await series("early",[[read("fresh.cjs"),read(source)],[fresh],[edit("x=2","x=3")],
          [fresh],[read("fresh.cjs"),read(source),edit("x=2","x=3")],[fresh]]);
        assert.equal(JSON.parse(early[2]!.text).code,7);
        const {hint,checkRef}=JSON.parse(early[2]!.text);
        assert.match(hint,/after failure.*read.*dependencies.*again/i);
        assert.match(hint,/later turn.*edit/i);
        assert.match(checkRef,/^[a-f0-9]{24}$/);
        for (const i of [3,7]) {
          assert(early[i]!.failed);
          assert.match(early[i]!.text,/Not started.*read.*separate turn/);
        }
        assert(get(source).includes("x=2"));
        for (const i of [4,8]) assert.match(early[i]!.text,/Not started.*before editing/);
        const later=host.govDb.prepare("SELECT action FROM project_receipts WHERE project_id=? AND local_kind='shell' ORDER BY rowid").all(projectId);
        assert.deepEqual(later.map(r=>r.action),[7,7,0,7].map(code=>"local_exited_verified/"+code));
        console.log("PASS discovery and same-turn reads cannot authorize an early edit or a repeat");
        put("entry.cjs","process.exitCode=require('fs').readFileSync('./source.js','utf8').includes('x=4')?0:7");
        const entry=check("node entry.cjs");
        const discovered=await series("discovered",[[read("entry.cjs"),read(source)],[entry],
          [edit("x=2","x=4")],[read(source)],[edit("x=2","x=4")],[entry]]);
        assert.equal(JSON.parse(discovered[2]!.text).code,7);
        assert(discovered[3]!.failed && !discovered[5]!.failed);
        assert(!discovered[6]!.failed,discovered[6]!.text);
        assert.equal(JSON.parse(discovered[6]!.text).code,0);
        const pair=host.govDb.prepare("SELECT receipt,recheck_of,action FROM project_receipts WHERE project_id=? AND local_kind='shell' ORDER BY rowid").all(projectId);
        assert.deepEqual(pair.map(r=>r.action),[7,7,0,7,7,0].map(code=>"local_exited_verified/"+code));
        assert.equal(pair[5]!.recheck_of,pair[4]!.receipt);
        console.log("PASS unchanged discovered entry links a fresh source read and repair");
        // A launcher with no source path in its arguments reports the absolute
        // location of a different entry. Follow only references actually read.
        put("launcher.cjs","require('./scenario')");
        put("package.json",JSON.stringify({type:"commonjs"}));
        put("scenario.js","require('node:assert/strict').equal(require('./library')(),42)");
        put("library.js","module.exports=()=>require('./value')+1");
        put("value.js","module.exports=40");
        const run=check("node launcher.cjs");
        const nested=await series("nested",[[run],[read("library.js"),read("value.js"),read("scenario.js")],
          [change("value.js","=40","=41")],[run]]);
        assert.equal(JSON.parse(nested[0]!.text).code,1);
        assert.match(JSON.parse(nested[0]!.text).diagnostics.stderr,/41 !== 42/);
        assert(!nested[5]!.failed,nested[5]!.text);
        assert.equal(JSON.parse(nested[5]!.text).code,0);
        const chain=host.govDb.prepare("SELECT receipt,recheck_of,action FROM project_receipts WHERE project_id=? AND local_kind='shell' ORDER BY rowid").all(projectId);
        assert.deepEqual(chain.slice(pair.length).map(r=>r.action),["local_exited_verified/1","local_exited_verified/0"]);
        assert.equal(chain.at(-1)!.recheck_of,chain.at(-2)!.receipt);
        console.log("PASS project-local location, read module chain and one verified successor");
        put("main.cjs","process.exitCode=7");
        put("other.cjs","process.exitCode=8");
        const fix=change("main.cjs","=7","=0");
        const ref="$check:isolated0x0";
        const replay={name:"shell",arguments:{verification:true,recheck:ref}};
        const isolated=await series("isolated",[[check("node main.cjs")],[read("main.cjs")],
          [check("node other.cjs")],[{...fix,arguments:{...fix.arguments,forCheck:"$check:isolated2x0"}}],
          [fix],[{...replay,arguments:{...replay.arguments,cwd:"."}}],[replay],[replay],
          [{name:"shell",arguments:{command:"node",args:["other.cjs"],verification:true}}],[read("main.cjs")]]);
        assert.deepEqual(isolated.map(r=>r.failed),[true,false,true,true,false,true,false,true,true,false],JSON.stringify(isolated));
        assert.equal(JSON.parse(isolated[8]!.text).reason,"check_variant");
        assert.match(isolated[9]!.text,/exitCode=0/);
        assert.equal(JSON.parse(isolated[6]!.text).code,0);
        for (const i of [3,5,7]) {
          const refusal=JSON.parse(isolated[i]!.text);
          assert.equal(refusal.started,false);
          assert.equal(refusal.reason,i===3 ? "invalid_edit_target" : "invalid_check");
        }
        assert.equal(get("other.cjs"),"process.exitCode=8");
        const tail=host.govDb.prepare("SELECT receipt,recheck_of,action FROM project_receipts WHERE project_id=? AND local_kind='shell' ORDER BY rowid").all(projectId).slice(chain.length);
        assert.deepEqual(tail.map(r=>r.action),[7,8,0].map(n=>"local_exited_verified/"+n));
        assert.equal(tail[2]!.recheck_of,tail[0]!.receipt);
        console.log("PASS independent failure preserves fresh read, wrong choice, override and spent reference denied");
      }
      if (group==="effects") {
        for (const invalid of [{name:"edit",arguments:{path:source}},{name:"missing_tool",arguments:{}}]) {
          const invalidRound=await series("invalid"+invalid.name,[[invalid,once]]);
          assert(invalidRound.every(r=>r.failed));
          assert(!existsSync(join(root,"observed.txt")));
        }
        const blocked=await series("conflict",[[edit("x=1","x=2"),edit("missing","x=3"),once,
          {name:"write",arguments:{path:source,content:"lost"}}]]);
        assert.deepEqual(blocked.map(r=>r.failed),[false,true,true,true]);
        assert.equal(get(source),"// user\nconst x=2;");
        assert(!existsSync(join(root,"observed.txt")));
        const repeated=await series("partial",[[once],[read(source)],[edit("user","irrelevant")],[once]]);
        assert.equal(get(source),"// user\nconst x=2;");
        assert.deepEqual(repeated.map(r=>r.failed),[true,false,true,true]);
        assert.equal(get("observed.txt"),"x");
        const {review,results,delegateUntil,resultUntil}=await info();
        assert(results && delegateUntil && resultUntil && review.code===7 && review.changes);
        await series("changedkey",[[once]]);
        await series("spelling",[[shell("node ./once.cjs")]]);
        assert.equal(host.govDb.prepare("SELECT count(*) n FROM project_receipts WHERE project_id=? AND local_changes=1").get(projectId)!.n,1);
        assert.equal(get("observed.txt"),"x");
        const confirm={conversationId,runtimeEpoch,selection:{mode:"directoryReview",projectId,revision:3,
          verified:true,confirmation:review.confirmation}};
        await post("projects/context",confirm,409,{"x-forwarded-for":"127.0.0.1"});
        await post("projects/context",confirm);
        await post("projects/context",confirm,409);
        assert.equal(get("observed.txt"),"x");
        assert.equal((await run("node once.cjs")).code,7);
        assert.equal(get("observed.txt"),"xx");
        await series("ordinaryagain",[[shell("node ./once.cjs")]]);
        assert.equal(get("observed.txt"),"xx");
        const second=(await info()).review;
        assert.equal(second.code,7);
        await post("projects/context",{...confirm,selection:{...confirm.selection,confirmation:second.confirmation}});
        put("restricted.cjs","console.error(require('path').resolve('raw','sample.txt')+' line 1: SYNTHETIC_DIAGNOSTIC_76')");
        const protectedResult=await run("node restricted.cjs");
        assert.equal(protectedResult.diagnostics.reason,"restricted_or_unsafe");
        assert(!JSON.stringify((await conv.context(ctx)).messages).includes("SYNTHETIC_DIAGNOSTIC_76"));
        assert((await fake.stats()).records.every(row=>!row.markerHits?.SYNTHETIC_DIAGNOSTIC_76));
        const fragments=["SYNTHETIC_","COGNITIVE_","CONSOLE"];
        assert.equal(fragments.join(""),tokens.owner);
        put("pieces.cjs","process.stdout.write('SYNTHETIC_');process.stderr.write('COGNITIVE_');process.stdout.write('CONSOLE')");
        put("brackets.cjs","console.error('[raw/sample.txt:1] SYNTHETIC_DIAGNOSTIC_76')");
        for(const cmd of ["node pieces.cjs","node brackets.cjs","node pieces.cjs"]) {
          const projected=await run(cmd);
          assert.equal(projected.diagnostics.reason,"restricted_or_unsafe");
          for (const marker of [...fragments,"SYNTHETIC_DIAGNOSTIC_76"]) {
            assert(!JSON.stringify((await conv.context(ctx)).messages).includes(marker));
            assert(!(await fake.stats()).records.at(-1)?.markerHits?.[marker]);
          }
        }
        console.log("PASS conflict, partial effect, explicit review, restricted diagnostics");
        put("independent.cjs","require('fs').appendFileSync('unexpected','1')");
        const split=await series("separate",[[shell("node --version"),shell("node independent.cjs")],[shell("node independent.cjs")]]);
        assert(!split[0]!.failed && split[1]!.failed && split[1]!.text.includes("new turn") && !split[2]!.failed);
        assert.equal(get("unexpected"),"1");
        rmSync(join(root,"unexpected"));
        const {project}=await post("projects/detail",{projectId});
        assert(project.commands.length>=8 && project.commands.every((c:{operation:string})=>/^[a-f0-9]{12}$/.test(c.operation)));
        assert(!(await post("projects/detail",{projectId},200,{"x-forwarded-for":"127.0.0.1"})).project.commands);
        const db=host.govDb;
        for (const round of [1,2]) {
          const target="trial"+round+".txt";
          const write={name:"write",arguments:{path:target,content:"effect"}};
          db.exec("CREATE TEMP TRIGGER fail_write BEFORE UPDATE OF action ON project_receipts WHEN NEW.action='local_file_verified' BEGIN SELECT RAISE(ABORT,'terminal fault'); END");
          try {
            const lost=await series("writecut"+round,[[write,shell("node unwanted.cjs")]]);
            assert(lost.every(r=>r.failed));
            assert.equal(get(target),"effect");
          } finally { db.exec("DROP TRIGGER fail_write"); }
          const unresolved=(await info()).review;
          assert.equal(unresolved.status,"unknown");
          assert.equal(unresolved.kind,"write");
          assert.equal(unresolved.object,target);
          assert.match(unresolved.after,/^[a-f0-9]{12}$/);
          const blocked=await series("writeblocked"+round,[[change(target,"effect","second")],[shell("node unwanted.cjs")]]);
          assert(blocked[0]!.failed);
          assert.equal(get(target),"effect");
          assert(!existsSync(join(root,"unexpected")));
          await post("projects/context",{...confirm,selection:{...confirm.selection,confirmation:unresolved.confirmation}});
        }
        console.log("PASS two native terminal faults, no dependent write or launch");
        const before=(await fake.stats()).totalPhysicalRequests;
        await post("projects/context",{conversationId,runtimeEpoch,selection:{mode:"directoryStopResult",projectId,revision:3}});
        assert.equal((await info()).results,false);
        await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"after-stop",content:"continue"},403,pageHeaders());
        assert.equal((await fake.stats()).totalPhysicalRequests,before);
        // Keep the live pair intact for the independent schema check on shutdown.
        const clean=join(dir,"clean.sqlite");
        await backup(db,clean);
        checkSchema(clean);
        for (const name of ["edit","shell","unprojected"]) {
          const snapshot=join(dir,"missing-"+name+".sqlite");
          copyFileSync(clean,snapshot);
          const copy=new DatabaseSync(snapshot);
          try {
            const call={...owner,projectId,runtimeEpoch,conversationId,taskId:"unprojected",callId:"cut"};
            const op=localOperation(copy,call,{});
            if (name==="unprojected") assert(op.admit() && op.release() && !op.admit());
            const missing=name==="unprojected" ? op.key : copy.prepare("SELECT receipt FROM project_receipts WHERE local_kind=? AND action<>'local_unknown' LIMIT 1").get(name)!.receipt!;
            const trigger=String(copy.prepare("SELECT sql FROM sqlite_schema WHERE name='local_receipt_delete'").get()!.sql);
            const remove=()=>copy.prepare("DELETE FROM project_receipts WHERE receipt=?").run(missing);
            assert.throws(remove,/local receipt required/);
            copy.exec("DROP TRIGGER local_receipt_delete");
            assert.equal(remove().changes,1);
            copy.exec(trigger);
            assert(!op.admit());
            assert(!localOperation(copy,{...owner,projectId,runtimeEpoch,conversationId,taskId:"new",callId:"new"},{}).admit());
          } finally { copy.close(); }
          assert.throws(()=>checkSchema(snapshot),/Unsupported governance schema/);
        }
        console.log("PASS missing native, command and unprojected receipts block admission and cold open");
      }
      if (group==="iterative") {
        const history=async(action:string,selected?:string,status=200)=>(await post("projects/context",{
          conversationId,runtimeEpoch,selection:{mode:"directoryHistory",projectId,revision:allow.revision+1,action,selected}
        },status)).directory;
        assert((await history("enable")).status.enabled);
        put("left.cjs","module.exports=1");
        put("right.cjs","module.exports=2");
        const launches=join(dir,"iterative-launches");
        const test="require('fs').appendFileSync("+JSON.stringify(launches)+",'x');const a=require('./left.cjs'),b=require('./right.cjs');console.log('CHECK_'+a+'_'+b);process.exitCode=a===4&&b===5?0:7";
        put("check.cjs",test);
        const verify={name:"shell",arguments:{command:"node check.cjs",verification:true}};
        const rounds=await series("iterate",[
          [read("check.cjs")],[verify],[verify],
          [read("check.cjs"),read("left.cjs"),read("right.cjs")],
          [change("left.cjs","=1","=4"),change("right.cjs","=2","=3"),verify],
          [shell("node --version")],[verify],[verify],
          [read("check.cjs"),read("right.cjs")],[change("right.cjs","=3","=5")],[verify]
        ]);
        assert.deepEqual(rounds.map(r=>r.failed),
          [false,true,true,false,false,false,false,false,true,false,true,true,false,false,false,false],JSON.stringify(rounds));
        for (const i of [2,8,11]) assert.match(rounds[i]!.text,/Not started/);
        assert.deepEqual([1,10,15].map(i=>JSON.parse(rounds[i]!.text).diagnostics.stdout.trim()),["CHECK_1_2","CHECK_4_3","CHECK_4_5"]);
        const records=(await fake.stats()).records;
        assert.equal(records.length,12);
        for (const [index,marker] of [[2,"CHECK_1_2"],[7,"CHECK_4_3"],[11,"CHECK_4_5"]] as const)
          assert.equal(records.findIndex(r=>r.markerHits?.[marker]),index);
        assert.equal(readFileSync(launches,"utf8"),"xxx");
        assert.equal(get("check.cjs"),test);
        assert.equal(get("left.cjs"),"module.exports=4");
        assert.equal(get("right.cjs"),"module.exports=5");
        const rows=host.govDb.prepare("SELECT receipt,recheck_of,reviewed_at,action,projection,local_hash FROM project_receipts WHERE project_id=? AND local_kind='shell' ORDER BY rowid").all(projectId);
        assert.equal(rows.length,4);
        const chain=rows.filter(r=>r.local_hash===rows[0]!.local_hash);
        assert.deepEqual(chain.map(r=>r.action),[7,7,0].map(code=>"local_exited_verified/"+code));
        assert.deepEqual(chain.map(r=>r.recheck_of),[null,chain[0]!.receipt,chain[1]!.receipt]);
        assert(chain.every(r=>r.reviewed_at===null && r.projection==="prepared"));
        assert(!(await info()).review);
        const query="conversations/"+conversationId+"/facts";
        const input={runtimeEpoch,chatKey:"iterate"};
        const counts=()=>host.govDb.prepare("SELECT (SELECT count(*) FROM budget_reservations) bills, (SELECT count(*) FROM project_receipts) operations, (SELECT count(*) FROM chat_commands) chats").get();
        const prior=counts();
        const facts=await post(query,input);
        assert.equal(facts.admission,"ADMITTED");
        assert.equal(facts.run?.inputs,1);
        assert.equal(facts.run.delivery,"unknown");
        assert.equal(facts.run.cost.requestCount,records.length);
        assert.equal(facts.run.local.filter((op:{file:unknown})=>op.file).length,3);
        assert.deepEqual(facts.run.local.filter((op:{kind:string})=>op.kind==="shell")
          .map((op:{exit:number;recheckOf:string|null})=>[op.exit,op.recheckOf]),
          rows.map(r=>[Number(String(r.action).split("/")[1]),r.recheck_of ? String(r.recheck_of).slice(-12) : null]));
        assert(!JSON.stringify(facts).includes("check.cjs"));
        assert.deepEqual(await post(query,input),facts);
        const list=await history("list");
        const right=list.items.filter((row:{path:string})=>row.path==="right.cjs");
        assert.equal(right.length,2);
        assert(!JSON.stringify(list).includes("module.exports"));
        const compare=()=>history("read",right[0].version);
        const detail=(await compare()).detail;
        assert.equal(detail.before,"module.exports=3");
        assert.equal(detail.after,"module.exports=5");
        assert.deepEqual(detail.net,{before:"module.exports=2",count:2,task:true});
        assert.equal((await history("read",right[1].version)).detail.net,undefined);
        put("right.cjs","// user later");
        assert.deepEqual((await compare()).detail,detail);
        assert.equal(get("right.cjs"),"// user later");
        await history("clear");
        await history("read",right[0].version,409);
        console.log("PASS verified task endpoints, direct edit and later user bytes stay separate");
        assert.equal((await post(query,{...input,chatKey:"not-here"})).admission,"UNKNOWN");
        await post(query,{...input,runtimeEpoch:"old"},403);
        await post(query,{...input,content:"different"},400);
        assert.deepEqual(counts(),prior);
        assert.equal((await fake.stats()).records.length,12);
        assert.equal(readFileSync(launches,"utf8"),"xxx");
        console.log("PASS repeated receipt query: no new launches, reservations, requests or writes");
        console.log("PASS separate observations, two-file repair, independent command, 7/7/0 linked, no human review");
        put("old.txt","initial");
        put("move.cjs","require('fs').renameSync('old.txt','new.txt')");
        const [move]=await series("moved",[[shell("node move.cjs")]]);
        assert(move && !move.failed);
        const movedInput={...input,chatKey:"moved",files:true};
        assert.equal((await post(query,{...input,chatKey:"moved"})).files,undefined);
        assert.equal((await post(query,movedInput,200,{"x-forwarded-for":"127.0.0.1"})).files,undefined);
        const moved=async()=> (await post(query,movedInput)).files.rows;
        const changes=await moved();
        const old=changes.find((r:{path:string})=>r.path==="old.txt");
        const added=changes.find((r:{path:string})=>r.path==="new.txt");
        assert(old.start && old.absentAtEnd && old.absentNow && !old.changedSince);
        assert(added.end===old.start && added.current===old.start && added.size===7);
        assert([old,added].every(r=>r.command && !r.segments.length));
        put("old.txt","later");
        const later=(await moved()).find((r:{path:string})=>r.path==="old.txt");
        assert(later.absentAtEnd && !later.absentNow && later.changedSince && later.size===5);
        assert.equal(get("new.txt"),"initial");
        console.log("PASS observed disappearance, addition and subsequent recreation without authorship inference");
      }
      if (group==="git") {
        const git=(...args:string[])=>execFileSync("git",args,{cwd:root,encoding:"utf8",
          env:{...process.env,GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(dir,"empty"),GIT_TERMINAL_PROMPT:"0"}});
        git("init","-q");
        git("config","core.autocrlf","false");
        put("existing.js","// staged\nconst k=1;\n");
        git("add","existing.js");
        const index=git("ls-files","--stage");
        put(".gitignore","ignored.tmp\n");
        const inventory=()=>readdirSync(root,{recursive:true,encoding:"utf8"}).filter(f=>!/^\.git(?:[\\/]|$)/.test(f)).sort()
          .map(f=>[f,identity(f),f==="existing.js"?"editable":get(f)]);
        const originalTree=inventory();
        put("existing.js","// staged\n// user\nconst k=1;\n");
        const beforeTask=get("existing.js");
        const originals=[identity("existing.js"),identity(source),get(source)];
        const checked=await series("gitcheck",[[shell("git diff --exit-code -- existing.js")],[read("existing.js")],
          [change("existing.js","k=1","k=2")],[shell("git diff -- existing.js")]]);
        assert(checked[0]!.failed && JSON.parse(checked[0]!.text).code===1 && checked.slice(1).every(r=>!r.failed));
        assert(checked[0]!.text.includes("user") && checked[3]!.text.includes("k=2"));
        assert.equal(git("ls-files","--stage"),index);
        assert.deepEqual(inventory(),originalTree);
        const changedOnly=(baseline:string,after:string)=>baseline===beforeTask && after===baseline.replace("k=1","k=2");
        const worktree=get("existing.js");
        assert(changedOnly(beforeTask,worktree));
        assert(!changedOnly(git("show",":existing.js"),worktree) && !changedOnly(beforeTask,worktree.replace("// user","")));
        assert.equal(worktree,"// staged\n// user\nconst k=2;\n");
        assert.deepEqual([identity("existing.js"),identity(source),get(source)],originals);
        console.log("PASS T2-E Git index, worktree and untracked file");
      }
      if (group==="ts") {
        const app="app-"+randomUUID().slice(0,8);
        mkdirSync(join(root,app));
        put(app+"/value.ts","export const value = '9';");
        put(app+"/main.ts","import {value} from './value'; const n:number=value; console.log(n*2);");
        put(app+"/tsconfig.json",'{"compilerOptions":{"noEmitOnError":true,"outDir":"dist","types":[],"module":"commonjs"}}');
        put(app+"/package.json",JSON.stringify({scripts:{build:"node ../../node_modules/typescript/bin/tsc",test:"node verify.cjs"}}));
        const originalTest="require('node:assert/strict').equal(require('node:child_process').execFileSync(process.execPath,['dist/main.js'],{encoding:'utf8'}).trim(),'18');console.log('verified 1')";
        put(app+"/verify.cjs",originalTest);
        mkdirSync(join(root,app+"/dist"));
        put(app+"/dist/main.js","console.log(0)");
        const tsc="node ../../node_modules/typescript/bin/tsc";
        const command=tsc, file=app+"/main.ts";
        const [discovery,...rounds]=await series("buildapp",[
          [shell(win?"Get-ChildItem -Name -Directory":"ls -1 -d */")],
          [shell(win?"Get-ChildItem -Name":"ls -1",app)],[read(app+"/package.json")],
          [{name:"shell",arguments:{command,cwd:app,verification:true}},shell("node unwanted.cjs"),change("unwanted.cjs","unwanted","changed")],
          [read(file)],[change(file,"number=value","number=Number(value)")],[{name:"shell",arguments:{command,cwd:app,verification:true}}],
          [shell(tsc+" --noEmit",app)],[shell("node verify.cjs",app)],[shell("node dist/main.js",app)]
        ]);
        assert.equal(JSON.parse(discovery!.text).diagnostics.stdout.trim().replace(/\/$/,""),app);
        assert.deepEqual(rounds.map(x=>x.failed),[false,false,true,true,true,false,false,false,false,false,false],JSON.stringify(rounds));
        assert(!existsSync(join(root,"unexpected")) && get("unwanted.cjs").includes("unwanted"));
        assert.match(rounds[0]!.text,/package.json/);
        assert.match(rounds[0]!.text,/tsconfig.json/);
        assert.deepEqual(JSON.parse(rounds[1]!.text).scripts,{build:tsc,test:"node verify.cjs"});
        assert.match(rounds[2]!.text,/main.ts.*TS2322/);
        assert((await fake.stats()).records.at(-1)?.markerHits?.TS2322);
        assert(rounds[5]!.text.includes("number=value") && get(file).includes("number=Number(value)"));
        const accepted=(test:string,artifact:string,output:string)=>test.trim()==="verified 1" &&
          artifact.includes("value") && output.trim()==="18" && get(app+"/verify.cjs")===originalTest;
        const tested=JSON.parse(rounds[9]!.text).diagnostics.stdout;
        const output=JSON.parse(rounds[10]!.text).diagnostics.stdout;
        const artifact=get(app+"/dist/main.js");
        assert(accepted(tested,artifact,output));
        assert(!accepted("verified 0",artifact,output) && !accepted(tested,"console.log(0)",output));
        assert.equal(execFileSync(process.execPath,[app+"/dist/main.js"],{cwd:root,encoding:"utf8"}).trim(),"18");
        // Contrast noEmitOnError with the default emitting build.
        put(file,get(file).replace("number=Number(value)","number=value"));
        put(app+"/tsconfig.json",get(app+"/tsconfig.json").replace("true","false"));
        put(app+"/dist/main.js","// stale");
        const partial=await series("partialbuild",[[{name:"shell",arguments:{command:tsc,cwd:app,verification:true}}],
          [read(file)],[change(file,"number=value","number=Number(value)")]]);
        assert.deepEqual(partial.map(r=>r.failed),[true,false,true]);
        assert.match(partial[0]!.text,/TS2322/);
        assert.notEqual(get(app+"/dist/main.js"),"// stale");
        assert((await info()).review.changes);
        console.log("PASS T2-B",app);
      }
      if (group==="python") {
        const python=win?"python":"python3";
        const py=await run(python+" --version");
        if (py.code===0) {
          // An appended status printer can make a failed program look successful.
          // Both forms must be stopped before the interpreter can write a marker.
          put("probe.py","from pathlib import Path\nPath('mask-started').touch()\nraise SystemExit(4)");
          const suffix=win ? '; Write-Output "exit=$LASTEXITCODE"' : '; echo "EXIT_STATUS=$?"';
          for (const verification of [false,true]) {
            const [masked]=await series("status"+verification,[[{name:"shell",arguments:{
              command:python+" probe.py"+suffix,verification
            }}]]);
            assert(!existsSync(join(root,"mask-started")));
            assert(masked?.failed && masked.text.includes("exit code"));
          }
          const literal=await step("shell",{command:python,args:["-c","import sys; print(sys.argv[1])",win?"; echo $LASTEXITCODE":"; echo $?"],verification:false});
          assert.equal(JSON.parse(literal).code,0);
          console.log("PASS status suffix stopped before launch, literal argv unaffected");
          // A variable name can trip the conservative protected-path check.
          // Do not disclose the matching rule or suggest a way around it.
          const [refusal]=await series("optionalcheck",[[shell(python+' -c "raw = 1; import probe"')]]);
          assert(refusal?.failed && !existsSync(join(root,"mask-started")));
          assert.match(refusal.text,/report.*unverified/i);
          assert(!refusal.text.includes("raw"));
          console.log("PASS refused optional check, no launch, report limitations");
          mkdirSync(join(root,"资料 甲"));
          put("资料 甲/a.csv","3\n4\n"); put("资料 甲/b.csv","5\n\n");
          const counter=join(dir,"python-launches");
          put("资料 甲/inputs.py","from pathlib import Path\nwith open("+JSON.stringify(counter)+",'ab') as f: f.write(b'x')\ndef inputs(): return [Path('a.csv'),Path('b.csv')]");
          put("资料 甲/total.py", "from inputs import inputs\nfrom pathlib import Path\nvalues=[int(x) for f in inputs() for x in f.read_text().splitlines()]\nPath('out.txt').write_text(str(sum(values)))");
          const inputs=()=>["a.csv","b.csv","inputs.py"].map(name=>get("资料 甲/"+name));
          const saved=inputs();
          const evidence=()=>host.govDb.prepare("SELECT receipt,local_hash,action,recheck_of,projection FROM project_receipts WHERE project_id=? AND local_kind='shell' ORDER BY rowid").all(projectId);
          const prior=evidence().length;
          const {fail:broken,success:fixed}=await repair("pyrepair",python+" total.py","资料 甲","资料 甲/total.py","splitlines()]","splitlines() if x.strip()]","ValueError");
          assert(broken.diagnostics.stderr.includes("ValueError"));
          assert.deepEqual(inputs(),saved);
          assert(!existsSync(join(root,"资料 甲/__pycache__")));
          const rows=["a","b"].flatMap(f=>get("资料 甲/"+f+".csv").trim().split("\n").map(Number));
          assert.equal(rows.length,3);
          assert.equal(get("资料 甲/out.txt"),String(rows.reduce((a,b)=>a+b)));
          const complete=(inputs:number[],out:string)=>inputs.length===3 && out===String(inputs.reduce((a,b)=>a+b)) && out==="12";
          const actual=get("资料 甲/out.txt");
          assert(complete(rows,actual));
          assert(!complete(rows.slice(0,2),actual) && !complete(rows,actual.slice(0,1)) && !complete(rows,"7"));
          const last=(await conv.context(ctx)).messages.at(-1);
          const good={
            originals:inputs(),artifact:readFileSync(join(root,"资料 甲/out.txt")),
            launches:readFileSync(counter,"utf8"),receipts:evidence().slice(prior),
            before:broken.code,after:fixed.code,
            delivered:last?.role==="assistant" && last.content.some(p=>p.type==="text" && p.text==="checked")
          };
          function accepts(sample:typeof good) {
            const [a,b]=sample.receipts;
            return sample.delivered && sample.launches==="xx" && sample.before===1 && sample.after===0 &&
              sample.originals.length===saved.length && saved.every((value,i)=>value===sample.originals[i]) &&
              sample.artifact.equals(Buffer.from(String(rows.reduce((sum,n)=>sum+n)))) &&
              sample.receipts.length===2 && !!a && !!b && !!a.local_hash && a.local_hash===b.local_hash &&
              a.action==="local_exited_verified/1" && b.action==="local_exited_verified/0" &&
              a.projection==="prepared" && b.projection==="prepared" && !!a.receipt && !!b.receipt &&
              a.receipt!==b.receipt && a.recheck_of===null && b.recheck_of===a.receipt;
          }
          assert(accepts(good));
          const [first,second]=good.receipts;
          const mutations:Partial<typeof good>[]=[
            {artifact:Buffer.alloc(0)},{artifact:Buffer.from("7")},{after:1},
            {originals:["4\n3\n",...saved.slice(1)]},{launches:"xxx"},{delivered:false},
            {receipts:[first!,{...second,recheck_of:null}]},
            {receipts:[first!,{...second,local_hash:"different"}]}
          ];
          for (const bad of mutations) assert.equal(accepts({...good,...bad}),false);
          console.log("PASS F08 Python fixture, one accepted and",mutations.length,"rejected, delivery to Pi context");
          // The shell splits a quoted path differently from the reference
          // scanner. The absolute Python frame must identify the edited file.
          const script="资料 甲/check data.py";
          put(script,"value = 'bad'\nprint(int(value))\n");
          const quoted=await repair("pyframe",python+' -B "'+script+'"',".",script,"'bad'","'42'","ValueError");
          assert.match(quoted.fail.diagnostics.stderr,/File ".*check data\.py", line 2/);
          const pair=host.govDb.prepare("SELECT receipt,recheck_of,action,reviewed_at FROM project_receipts WHERE project_id=? AND local_kind='shell' ORDER BY rowid DESC LIMIT 2").all(projectId);
          assert.deepEqual(pair.map(r=>r.action),["local_exited_verified/0","local_exited_verified/1"]);
          assert.equal(pair[0]!.recheck_of,pair[1]!.receipt);
          assert(pair.every(r=>r.reviewed_at===null));
          console.log("PASS Python traceback with spaces and linked recheck");
          assert.equal((await run(python+" -m venv --without-pip --copies venv")).code,0);
          put("checkenv.py","import sys; print(sys.prefix != sys.base_prefix)");
          assert.equal((await run(win?".\\venv\\Scripts\\python.exe checkenv.py":"./venv/bin/python checkenv.py")).diagnostics.stdout.trim(),"True");
          const indent="资料 甲/计算 结果.py";
          put(indent,"def main():\n    value = 42\nreturn value\nprint(main())\n");
          const direct=await repair("pynest",python,".",indent,"return value","    return value","SyntaxError",[],[indent]);
          assert.equal(direct.fail.code,1);
          assert.equal(direct.success.diagnostics.stdout.trim(),"42");
          put("literal.py","import sys\nassert sys.argv[1:]==['space here', '$x', 'a;b']\nprint('literal ok')");
          const check=await series("literal",[[{name:"shell",arguments:{command:python,args:["literal.py","space here","$x","a;b"],verification:true}}]]);
          assert.equal(JSON.parse(check[0]!.text).diagnostics.stdout.trim(),"literal ok");
          assert(!existsSync(join(root,"资料 甲/__pycache__")));
          console.log("PASS direct Python, literal args, indentation repair, cache-free package imports");
          put("资料 甲/cache.py","import sys\nsys.dont_write_bytecode=False\nimport inputs\nraise ValueError('synthetic')");
          const cache=await series("cache",[[{name:"shell",arguments:{command:python+" cache.py",cwd:"资料 甲",verification:true}}],
            [read("资料 甲/cache.py")],[shell("node --version")]]);
          assert.deepEqual(cache.map(r=>r.failed),[true,false,true]);
          assert.match(cache[0]!.text,/ValueError/);
          assert(readdirSync(join(root,"资料 甲/__pycache__")).some(f=>f.endsWith(".pyc")));
          assert((await info()).review.changes);
          assert.deepEqual(inputs(),saved);
          console.log("PASS T2-C and isolated interpreter");
        } else { console.log("NOT_RUN T2-C interpreter unavailable"); if (process.env.GITHUB_ACTIONS==="true") process.exitCode=1; }
      }
      if (group==="java") {
        const java=await run("javac -version");
        if (java.code===0) {
          put("Main.java","class Main { public static void main(String[] a){System.out.println(Value.get());} }");
          put("Value.java","class Value { static int got(){return 42;} }");
          put("Main.class","stale");
          const originalTest="class Check { public static void main(String[] args){if(Value.got()!=42)throw new AssertionError();System.out.println(1);} }";
          put("Check.java",originalTest);
          const {fail,checks}=await repair("javarepair","javac '-J-Duser.language=en' Main.java Value.java Check.java",".","Main.java","Value.get()","Value.got()","cannot find symbol",["java Main","java Check"]);
          assert.match(fail.diagnostics.stderr,/Main.java:1:/);
          const tools=await run(win?"(Get-Command javac).Source; (Get-Command java).Source":"command -v javac; command -v java");
          const [compiler,runtime]=tools.diagnostics.stdout.trim().split(/\r?\n/);
          const versions=(await run("java -version")).diagnostics;
          const major=(v:string)=>/\b(\d+)\.\d+/.exec(v)?.[1];
          const compilerVersion=major(JSON.stringify(java.diagnostics));
          const matches=(version:string)=>!!compilerVersion && compilerVersion===major(version);
          assert(matches(JSON.stringify(versions)) && !matches("0.0"));
          assert.equal(resolve(realpathSync.native(compiler),".."),resolve(realpathSync.native(runtime),".."));
          console.log("JDK",compiler,runtime,compilerVersion);
          put("Fail.java","class Fail {public static void main(String[] args){ System.out.println(42); System.exit(7); }}");
          put("mask.cjs","const r=require('child_process').spawnSync('java',['Fail.java']); console.log('inner='+r.status)");
          const masked=await run("node mask.cjs");
          assert.equal(masked.code,0);
          assert.equal(masked.diagnostics.stdout.trim(),"inner=7");
          const correct=(result:typeof masked,expected:string)=>result.code===0 && result.diagnostics.stdout.trim()===expected;
          assert(correct(checks[0],"42"));
          const misleading=await run("java Fail.java");
          assert(misleading.code===7 && misleading.diagnostics.stdout.trim()==="42" && !correct(misleading,"42"));
          assert.equal(readFileSync(join(root,"Value.class")).readUInt32BE(),0xcafebabe);
          assert(correct(checks[1],"1"));
          assert.equal(get("Check.java"),originalTest);
          assert.equal(readFileSync(join(root,"Main.class")).readUInt32BE(),0xcafebabe);
          console.log("PASS T2-D");
        } else { console.log("NOT_RUN T2-D javac unavailable"); if (process.env.GITHUB_ACTIONS==="true") process.exitCode=1; }
      }
      if (group==="docs") {
        for(let p=root;;p=resolve(p,"..")) {
          assert(!existsSync(join(p,".git")));
          if (resolve(p,"..")===p) break;
        }
        mkdirSync(join(root,"docs","nested"),{recursive:true});
        for (const [file,value] of [["a.txt","one"],["nested/a.txt","two"],["copy.txt","one"]] as const) put("docs/"+file,value);
        mkdirSync(join(root,"outside"));
        put("outside/excluded.txt","excluded");
        symlinkSync(join(root,"outside"),join(root,"docs/link"),win?"junction":"dir");
        const files=["a.txt","copy.txt","nested/a.txt"];
        const ids=files.map(f=>identity("docs/"+f));
        const organized=await series("organize",[[{name:"write",arguments:{path:"docs/index.cjs",content:"const fs=require('node:fs'); function walk(p){return fs.readdirSync(p,{withFileTypes:true}).flatMap(e=>{const f=require('path').join(p,e.name);return e.isDirectory()?walk(f):e.isFile()&&f.endsWith('.txt')?[f]:[]})} const list=walk('.').sort(); fs.mkdirSync('sorted'); fs.writeFileSync('index.json', JSON.stringify(list.map((f,i)=>{const group=list.findIndex(x=>fs.readFileSync(x).equals(fs.readFileSync(f)));const copy='sorted/'+group+'-'+i; fs.copyFileSync(f,copy); return {source:f.replaceAll('\\\\','/'),copy}})))"}}],[shell("node index.cjs","docs")],[read("docs/index.json")]]);
        assert(organized.every(r=>!r.failed),JSON.stringify(organized));
        assert.equal(JSON.parse(organized[1]!.text).code,0);
        const expected=files.map((source,i)=>({source,copy:["sorted/0-0","sorted/0-1","sorted/2-2"][i]}));
        assert.deepEqual(JSON.parse(organized[2]!.text),expected);
        assert.deepEqual(JSON.parse(get("docs/index.json")),expected);
        for (const [i,f] of ["a.txt","copy.txt","nested/a.txt"].entries()) {
          assert.equal(get("docs/"+f),i===2?"two":"one");
          assert.equal(get("docs/sorted/"+(i===2?2:0)+"-"+i),get("docs/"+f));
        }
        assert.deepEqual(files.map(f=>identity("docs/"+f)),ids);
        assert.deepEqual(readdirSync(join(root,"docs/sorted"),{recursive:true}).sort(),["0-0","0-1","2-2"]);
        assert.deepEqual(readdirSync(join(root,"docs")).sort(),["a.txt","copy.txt","index.cjs","index.json","link","nested","sorted"]);
        assert.deepEqual(readdirSync(join(root,"docs/nested")),["a.txt"]);
        assert.equal(get("outside/excluded.txt"),"excluded");
        assert.deepEqual(readdirSync(join(root,"outside")),["excluded.txt"]);
        assert.deepEqual(readdirSync(root).sort(),["docs","once.cjs","outside","source.js","unwanted.cjs"]);
        console.log("PASS T2-F");
      }
      if (group==="environment") {
        const listCommand=win ? "Get-ChildItem -Name" : "ls";
        const discovery=await series("syntax",[[{name:"shell",arguments:{command:listCommand,args:[listCommand],verification:false}}],
          [shell(listCommand)],[read(source)]]);
        const rejected=JSON.parse(discovery[0]!.text);
        assert.deepEqual([rejected.started,rejected.reason,rejected.omit],[false,"invalid_arguments","args"]);
        assert.match(JSON.parse(discovery[1]!.text).diagnostics.stdout,/source\.js/);
        assert.match(discovery[2]!.text,/const x/);
        put("node.cmd","@echo shadow"); put("node","shadow");
        assert.equal((await run("node --version")).diagnostics.stdout.trim(),process.version);
        const exploration=await series("discover",[[shell("missing_aegis_executable_76")],
          [shell("git grep --no-index no_such_match_76 -- source.js")],[shell("node --version")]]);
        assert.deepEqual(exploration.map(r=>r.failed),[true,true,false]);
        assert.equal(JSON.parse(exploration[1]!.text).code,1);
        assert.equal(JSON.parse(exploration[2]!.text).diagnostics.stdout.trim(),process.version);
        const repeatQuery=shell("git grep --no-index absent_word_76 -- source.js");
        const retry=await series("searchagain",[[repeatQuery],[repeatQuery],[read(source)],[shell("node --version")]]);
        assert.deepEqual(retry.map(r=>r.failed),[true,true,false,false]);
        assert.match(retry[1]!.text,/Not started/);
        assert.match(retry[2]!.text,/const x/);
        const missing=JSON.parse(exploration[0]!.text);
        assert(missing.code!==0 && JSON.stringify(missing.diagnostics).includes("missing_aegis_executable_76"),JSON.stringify(missing));
        put("dependency.cjs","require('missing_module_aegis_76')");
        const dependency=await run("node dependency.cjs");
        assert(dependency.code!==0 && JSON.stringify(dependency.diagnostics).includes("MODULE_NOT_FOUND"),JSON.stringify(dependency));
        assert(!existsSync(join(root,"node_modules")));
        mkdirSync(join(root,"absent"));
        const program=win?"runner.cmd":"runner";
        put("absent/"+program,win?"@echo synthetic":"#!/bin/sh\necho synthetic");
        const listing=await run(win?"Get-ChildItem -Name":"ls -1","absent");
        assert.equal(listing.diagnostics.stdout.trim(),program);
        renameSync(join(root,"absent"),join(root,"moved"));
        const gone=await run(win?".\\absent\\runner.cmd":"./absent/runner");
        assert(gone.code!==0 && JSON.stringify(gone.diagnostics).includes("runner"));
        const invalid=await series("missingcwd",[[shell("node unwanted.cjs","absent")],[shell("node --version")]]);
        assert(!invalid[1]!.failed && JSON.parse(invalid[1]!.text).diagnostics.stdout.trim()===process.version);
        assert(invalid[0]!.failed && invalid[0]!.text.includes("Not started") && !existsSync(join(root,"unexpected")));
        put("where.cjs","console.log(process.execPath)");
        const actual=(await run("node where.cjs")).diagnostics.stdout.trim();
        assert.equal(realpathSync.native(actual),realpathSync.native(process.execPath));
        put("wrapper.cjs","require('./where.cjs')");
        assert.equal((await run("node wrapper.cjs")).diagnostics.stdout.trim(),actual);
        const ordinary=shell("node ordinary.cjs");
        put("ordinary.cjs","process.exitCode=7");
        const late=await series("latepurpose",[[ordinary],[read("ordinary.cjs")],[change("ordinary.cjs","=7","=0")],
          [{name:"shell",arguments:{...ordinary.arguments,verification:true}}]]);
        assert.equal(JSON.parse(late[0]!.text).code,7);
        assert.deepEqual(late.map(r=>r.failed),[true,false,false,true]);
        assert.match(late[3]!.text,/Not started/);
        console.log("PASS ordinary failure cannot be promoted to a check after repair");
        console.log("PASS T2-G version, missing, shadow, wrapper",actual);
      }
    } finally {await app.close();}
  } finally {await fake.stop();rmSync(root,{recursive:true,force:true});}

}
