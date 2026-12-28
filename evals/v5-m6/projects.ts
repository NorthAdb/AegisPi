import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { localOperation } from "../../src/governance/local-operation.ts";
import { owner, openCognitiveFixture, router, tokens } from "../../tests/fakes/cognitive-fixture.ts";
import { prepareProject } from "./prepare.ts";

const dir=mkdtempSync(join(tmpdir(),"m76-"));
const root=realpathSync.native(mkdtempSync(resolve("aegis-projects-")));
const win=process.platform==="win32";
const vault=join(dir,"vault");
mkdirSync(vault);
const fake=await startFakeModelServer(join(dir,"fake"));
try {
  const app=await openCognitiveFixture(join(dir,"data"),vault,fake.baseUrl);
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
    const {conversationId,runtimeEpoch,projectId,allow,conv}=await prepareProject(host,root,post,"remember");
    await post("projects/context",{conversationId,runtimeEpoch,selection:{...allow,acceptAccountRisk:true}});
    const put=(path:string,text:string)=>writeFileSync(join(root,path),text);
    const get=(path:string)=>readFileSync(join(root,path),"utf8");
    const shell=(command:string,cwd=".")=>({name:"shell",arguments:{command,cwd}});
    const read=(path:string)=>({name:"read",arguments:{path}});
    const change=(path:string,oldText:string,newText:string)=>({name:"edit",arguments:{path,edits:[{oldText,newText}]}});
    put("unwanted.cjs","// unwanted\nrequire('fs').writeFileSync('unexpected','1')");
    const source="source.js";
    put(source,"// user\nconst x=1;");
    put("once.cjs","require('fs').appendFileSync('observed.txt','x');process.exitCode=7");
    const edit=(oldText:string,newText:string)=>({name:"edit",arguments:{path:source,edits:[{oldText,newText}]}});
    const once={name:"shell",arguments:{command:"node once.cjs"}};
    async function series(key:string, rounds:{name:string;arguments:Record<string,unknown>}[][]) {
      const scripts=rounds.map((round,i)=>({kind:"tool_call" as const,modelId:router,
        toolCalls:round.map((call,j)=>({...call,id:key+i+"x"+j}))}));
      await fake.queue({watchMarkers:["TS2322","ValueError","cannot find symbol","SYNTHETIC_DIAGNOSTIC_76"],scripts:[...scripts,{kind:"text",modelId:router,text:"checked"}]});
      const pulse=setInterval(()=>void post("projects/context",{conversationId,runtimeEpoch,
        selection:{mode:"directoryPulse",projectId,revision:3}}),4000);
      try {
        await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:key,content:"verify "+key});
        await conv.waitForIdle(ctx);
      } finally {clearInterval(pulse);}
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
    async function repair(key:string,command:string,cwd:string,path:string,oldText:string,newText:string,marker:string) {
      const call=shell(command,cwd);
      const results=await series(key,[[call,shell("node unwanted.cjs"),change("unwanted.cjs","unwanted","changed")],
        [read(path)],[change(path,oldText,newText)],[call]]);
      assert.deepEqual(results.map(r=>r.failed),[true,true,true,false,false,false],JSON.stringify(results));
      assert(!existsSync(join(root,"unexpected")));
      assert.match(get("unwanted.cjs"),/unwanted/);
      const fail=JSON.parse(results[0]!.text);
      assert(fail.code!==0 && JSON.stringify(fail.diagnostics).includes(marker));
      assert((await fake.stats()).records.at(-1)?.markerHits?.[marker]);
      assert(results[3]!.text.includes(oldText) && get(path).includes(newText));
      assert.equal(JSON.parse(results[5]!.text).code,0);
      return fail;
    }
    const blocked=await series("conflict",[[edit("x=1","x=2"),edit("missing","x=3"),once,
      {name:"write",arguments:{path:source,content:"lost"}}]]);
    assert.deepEqual(blocked.map(r=>r.failed),[false,true,true,true]);
    assert.equal(get(source),"// user\nconst x=2;");
    assert(!existsSync(join(root,"observed.txt")));
    const repeated=await series("partial",[[once],[read(source)],[edit("x=2","x=3")],[once]]);
    assert.deepEqual(repeated.map(r=>r.failed),[true,false,true,true]);
    assert.equal(get("observed.txt"),"x");
    const info=async()=> (await post("projects/context",{conversationId,runtimeEpoch})).context.directory;
    const {review,results,delegateUntil,resultUntil}=await info();
    assert(results && delegateUntil && resultUntil && review.code===7);
    await series("changedkey",[[once]]);
    assert.equal(get("observed.txt"),"x");
    const confirm={conversationId,runtimeEpoch,selection:{mode:"directoryReview",projectId,revision:3,
      verified:true,confirmation:review.confirmation}};
    await post("projects/context",confirm,409,{"x-forwarded-for":"127.0.0.1"});
    await post("projects/context",confirm);
    await post("projects/context",confirm,409);
    assert.equal(get("observed.txt"),"x");
    assert.equal((await run("node once.cjs")).code,7);
    assert.equal(get("observed.txt"),"xx");
    put("restricted.cjs","console.error(require('path').resolve('raw','sample.txt')+' line 1: SYNTHETIC_DIAGNOSTIC_76')");
    const protectedResult=await run("node restricted.cjs");
    assert.equal(protectedResult.diagnostics.reason,"restricted_or_unsafe");
    assert(!JSON.stringify((await conv.context(ctx)).messages).includes("SYNTHETIC_DIAGNOSTIC_76"));
    assert((await fake.stats()).records.every(row=>!row.markerHits?.SYNTHETIC_DIAGNOSTIC_76));
    console.log("PASS conflict, partial effect, explicit review, restricted diagnostics");
    mkdirSync(join(root,"app"));
    put("app/package.json",'{"type":"commonjs"}');
    put("app/value.ts","export const value = '9';");
    put("app/main.ts","import {value} from './value'; const n:number=value; console.log(n*2);");
    put("app/tsconfig.json",'{"compilerOptions":{"outDir":"dist","types":[],"module":"commonjs"}}');
    const list=await run(win?"Get-ChildItem -Name":"ls -1","app");
    assert.match(list.diagnostics.stdout,/tsconfig.json/);
    const tsc="node ../../node_modules/typescript/bin/tsc";
    const compile=await repair("tsrepair",tsc+" --noEmit","app","app/main.ts","number=value","number=Number(value)","TS2322");
    assert.match(compile.diagnostics.stdout,/main.ts.*TS2322/);
    assert.equal((await run(tsc,"app")).code,0);
    assert.match(get("app/dist/main.js"),/value/);
    const built=await run("node dist/main.js","app");
    assert.equal(built.code,0);
    assert.equal(built.diagnostics.stdout.trim(),"18");
    console.log("PASS T2-B");
    const python=win?"python":"python3";
    const py=await run(python+" --version");
    if (py.code===0) {
      mkdirSync(join(root,"资料 甲"));
      put("资料 甲/a.csv","3\n4\n"); put("资料 甲/b.csv","5\n\n");
      put("资料 甲/total.py", "from pathlib import Path\nvalues=[int(x) for f in Path('.').glob('*.csv') for x in f.read_text().splitlines()]\nPath('out.txt').write_text(str(sum(values)))");
      const broken=await repair("pyrepair",python+" total.py","资料 甲","资料 甲/total.py","splitlines()]","splitlines() if x.strip()]","ValueError");
      assert(broken.diagnostics.stderr.includes("ValueError"));
      assert.equal(get("资料 甲/out.txt"),"12");
      console.log("PASS T2-C");
    } else console.log("NOT_RUN T2-C interpreter unavailable");
    const java=await run("javac -version");
    if (java.code===0) {
      put("Main.java","class Main { public static void main(String[] a){System.out.println(Value.get());} }");
      put("Value.java","class Value { static int got(){return 42;} }");
      const fail=await repair("javarepair","javac '-J-Duser.language=en' Main.java Value.java",".","Main.java","Value.get()","Value.got()","cannot find symbol");
      assert(JSON.stringify(fail.diagnostics).includes("Main.java"));
      assert.equal((await run("java Main")).diagnostics.stdout.trim(),"42");
      assert.equal(readFileSync(join(root,"Value.class")).readUInt32BE(),0xcafebabe);
      console.log("PASS T2-D");
    } else console.log("NOT_RUN T2-D javac unavailable");
    mkdirSync(join(root,"docs","nested"),{recursive:true});
    for (const [file,value] of [["a.txt","one"],["nested/a.txt","two"],["copy.txt","one"]] as const) put("docs/"+file,value);
    await step("write",{path:"docs/index.cjs",content:"const fs=require('node:fs'); const list=fs.readdirSync('.',{recursive:true}).filter(f=>f.endsWith('.txt')).sort(); fs.mkdirSync('sorted'); fs.writeFileSync('index.json', JSON.stringify(list.map((f,i)=>{fs.copyFileSync(f,'sorted/'+i); return f.replaceAll('\\\\','/')})))"});
    assert.equal((await run("node index.cjs","docs")).code,0);
    assert.deepEqual(JSON.parse(get("docs/index.json")),["a.txt","copy.txt","nested/a.txt"]);
    for (const [i,f] of ["a.txt","copy.txt","nested/a.txt"].entries()) {
      assert.equal(get("docs/"+f),i===2?"two":"one");
      assert.equal(get("docs/sorted/"+i),get("docs/"+f));
    }
    console.log("PASS T2-F");
    put("node.cmd","@echo shadow"); put("node","shadow");
    assert.equal((await run("node --version")).diagnostics.stdout.trim(),process.version);
    assert.notEqual((await run("missing_aegis_executable_76")).code,0);
    console.log("PASS T2-G version, missing, shadow");
    const {project}=await post("projects/detail",{projectId});
    assert(project.commands.length>=8 && project.commands.every((c:{operation:string})=>/^[a-f0-9]{12}$/.test(c.operation)));
    assert(!(await post("projects/detail",{projectId},200,{"x-forwarded-for":"127.0.0.1"})).project.commands);
    const before=(await fake.stats()).totalPhysicalRequests;
    await post("projects/context",{conversationId,runtimeEpoch,selection:{mode:"directoryStopResult",projectId,revision:3}});
    assert.equal((await info()).results,false);
    await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"after-stop",content:"continue"},403);
    assert.equal((await fake.stats()).totalPhysicalRequests,before);
    // Corruption only in this disposable fixture after the final HTTP request.
    const db=host.govDb;
    const missing=db.prepare("SELECT source_id FROM conversation_sources WHERE source_type='local_command' LIMIT 1").get()!.source_id!;
    const remove=()=>db.prepare("DELETE FROM project_receipts WHERE receipt=?").run(missing);
    assert.throws(remove,/local receipt required/);
    db.exec("DROP TRIGGER local_receipt_delete");
    assert.equal(remove().changes,1);
    assert(!localOperation(db,{...owner,projectId,runtimeEpoch,conversationId,taskId:"new",callId:"new"},{}).admit());
    console.log("PASS receipt deletion denied and missing source fails closed");
  } finally {await app.close();}
} finally {await fake.stop();rmSync(root,{recursive:true,force:true});}
