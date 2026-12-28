import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { openCognitiveFixture, router, tokens } from "../../tests/fakes/cognitive-fixture.ts";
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
    let n=0;
    async function step(name:string,args:Record<string,unknown>,extra=false) {
      const id="project"+(++n);
      const toolCalls=[{name,id,arguments:args}];
      if (extra) toolCalls.push({name:"shell",id:id+"later",arguments:{command:"node unwanted.cjs"}},
        {name:"edit",id:id+"edit",arguments:{path:"unwanted.cjs",edits:[{oldText:"unwanted",newText:"changed"}]}});
      await fake.queue({watchMarkers:["TS2322","ValueError","cannot find symbol","HIDDEN_RESULT","untrusted"],
        scripts:[{kind:"tool_call",modelId:router,toolCalls},{kind:"text",modelId:router,text:"checked "+id}]});
      const pulse=setInterval(()=>void post("projects/context",{conversationId,runtimeEpoch,
        selection:{mode:"directoryPulse",projectId,revision:3}}),4000);
      try {
        await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:id,content:"verify "+id});
        await conv.waitForIdle(ctx);
      } finally {clearInterval(pulse);}
      const messages=(await conv.context(ctx)).messages.filter(m=>m.role==="toolResult");
      const result=messages.find(m=>m.toolCallId===id);
      assert(result && (!result.isError || name==="shell"),id+JSON.stringify(messages.at(-1))?.slice(0,300));
      const text=result.content.flatMap(p=>p.type==="text"?[p.text]:[]).join("");
      console.log(id,name,text.slice(0,350));
      if (extra) {
        assert(messages.slice(-2).every(m=>m.isError));
        assert(!existsSync(join(root,"unexpected")));
        assert.match(get("unwanted.cjs"),/unwanted/);
      }
      return text;
    }
    const run=async(command:string,cwd=".",extra=false)=>JSON.parse(await step("shell",{command,cwd},extra));
    async function fix(path:string,oldText:string,newText:string) {
      const actual=await step("read",{path});
      assert(actual.includes(oldText));
      await step("edit",{path,edits:[{oldText,newText}]});
      assert(get(path).includes(newText));
    }
    put("unwanted.cjs","// unwanted\nrequire('fs').writeFileSync('unexpected','1')");
    const source="source.js";
    put(source,"// user\nconst x=1;");
    put("once.cjs","require('fs').appendFileSync('observed.txt','x');process.exitCode=7");
    const edit=(oldText:string,newText:string)=>({name:"edit",arguments:{path:source,edits:[{oldText,newText}]}});
    const once={name:"shell",arguments:{command:"node once.cjs"}};
    async function series(key:string, rounds:{name:string;arguments:Record<string,unknown>}[][]) {
      const scripts=rounds.map((round,i)=>({kind:"tool_call" as const,modelId:router,
        toolCalls:round.map((call,j)=>({...call,id:key+i+"x"+j}))}));
      await fake.queue({scripts:[...scripts,{kind:"text",modelId:router,text:"checked"}]});
      const pulse=setInterval(()=>void post("projects/context",{conversationId,runtimeEpoch,
        selection:{mode:"directoryPulse",projectId,revision:3}}),4000);
      try {
        await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:key,content:"verify "+key});
        await conv.waitForIdle(ctx);
      } finally {clearInterval(pulse);}
      const results=(await conv.context(ctx)).messages.filter(m=>m.role==="toolResult").filter(m=>m.toolCallId.startsWith(key));
      assert.equal(results.length,rounds.flat().length,JSON.stringify(results).slice(-350));
      return results;
    }
    const blocked=await series("conflict",[[edit("x=1","x=2"),edit("missing","x=3"),once,
      {name:"write",arguments:{path:source,content:"lost"}}]]);
    assert.deepEqual(blocked.map(r=>!!r.isError),[false,true,true,true]);
    assert.equal(get(source),"// user\nconst x=2;");
    assert(!existsSync(join(root,"observed.txt")));
    const repeated=await series("partial",[[once],[once]]);
    assert.deepEqual(repeated.map(r=>!!r.isError),[true,true]);
    assert.equal(get("observed.txt"),"x");
    console.log("PASS edit conflict and partial effect");
    mkdirSync(join(root,"app"));
    put("app/package.json",'{"type":"commonjs"}');
    put("app/value.ts","export const value = '9';");
    put("app/main.ts","import {value} from './value'; const n:number=value; console.log(n*2);");
    put("app/tsconfig.json",'{"compilerOptions":{"outDir":"dist","types":[],"module":"commonjs"}}');
    const list=await run(win?"Get-ChildItem -Name":"ls -1","app");
    assert.match(list.diagnostics.stdout,/tsconfig.json/);
    const tsc="node ../../node_modules/typescript/bin/tsc";
    const compile=await run(tsc+" --noEmit","app",true);
    assert.notEqual(compile.code,0);
    assert.match(compile.diagnostics.stdout,/main.ts.*TS2322/);
    assert((await fake.stats()).records.at(-1)?.markerHits?.TS2322);
    await fix("app/value.ts","'9'","9");
    assert.equal((await run(tsc+" --noEmit","app")).code,0);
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
      const broken=await run(python+" total.py","资料 甲");
      assert(broken.code!==0 && broken.diagnostics.stderr.includes("ValueError"));
      assert((await fake.stats()).records.at(-1)?.markerHits?.ValueError);
      await fix("资料 甲/total.py","splitlines()]","splitlines() if x.strip()]");
      assert.equal((await run(python+" total.py","资料 甲")).code,0);
      assert.equal(get("资料 甲/out.txt"),"12");
      console.log("PASS T2-C");
    } else console.log("NOT_RUN T2-C interpreter unavailable");
    const java=await run("javac -version");
    if (java.code===0) {
      put("Main.java","class Main { public static void main(String[] a){System.out.println(Value.get());} }");
      put("Value.java","class Value { static int got(){return 42;} }");
      const fail=await run("javac '-J-Duser.language=en' Main.java Value.java");
      assert(fail.code!==0 && JSON.stringify(fail.diagnostics).includes("Main.java"));
      assert((await fake.stats()).records.at(-1)?.markerHits?.["cannot find symbol"]);
      await fix("Value.java","got()","get()");
      assert.equal((await run("javac '-J-Duser.language=en' Main.java Value.java")).code,0);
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
    await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"after-stop",content:"continue"},403);
    assert.equal((await fake.stats()).totalPhysicalRequests,before);
  } finally {await app.close();}
} finally {await fake.stop();rmSync(root,{recursive:true,force:true});}
