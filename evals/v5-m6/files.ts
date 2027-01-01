import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, existsSync, mkdtempSync, readFileSync, writeFileSync, realpathSync, linkSync, unlinkSync, rmSync, renameSync, statSync } from "node:fs";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { diagnosticReferences, entryLinks, invocationReferences, missingDependency, rememberLinks, verificationStamp, observeRepair, references, type Discovery, type Repair } from "../../src/runtime/foreground/verification.ts";
import { fileVersion, nativeFiles, repairBodies } from "../../src/runtime/foreground/files.ts";

function gate() {
  let resolve!:()=>void;
  const promise = new Promise<void>(done=>{ resolve=done; });
  return {resolve,promise};
}

const root = realpathSync.native(mkdtempSync(join(tmpdir(),"native-")));
const env = new NodeExecutionEnv({cwd:root});
let writes = 0, allowed = true;
let uncertain=0;
let trace:((seen:import("../../src/runtime/foreground/files.ts").Evidence)=>void)|undefined;
const tools = nativeFiles({uncertain(){uncertain++;},root,secrets:()=>[],check:()=>assert(allowed),record(seen){trace?.(seen);}});
const write = env.writeFile.bind(env);
env.writeFile = (...args)=>{ writes++; return write(...args); };
const path = "@types 中文　a.ts", file = join(root,path);
const disk = ()=>readFileSync(file,"utf8");
const put = (content:string)=>writeFileSync(file,content);
const edit = (oldText:string,newText="result")=>({oldText,newText});
async function call(name:string, args:object, fail=false, context=BACKGROUND_CONTEXT) {
  const result = await tools.find(t=>t.name===name)!.execute({path,...args},{env} as unknown as ToolExecutionApi,context);
  assert("output" in result && !!result.isError===fail,JSON.stringify(result));
  return JSON.stringify(result.output);
}
try {
  const meaningful=(before:string,after:string,path="job.py")=>{
    const bodies=repairBodies(path,before,after);
    return bodies.originalBody!==bodies.currentBody;
  };
  const off="if valid:\n    setup()\nrun()\n",inside=off.replace("run()","    run()");
  assert(meaningful(off,inside));
  assert(!meaningful(off,inside,"notes.md"));
  assert(!meaningful(inside,inside.replaceAll("    ","  ")));
  assert(!meaningful(inside,inside.replace("setup()","setup()   ")));
  assert(!meaningful("if a:\n  # noop\n  run()","if a:\n# noop\n  run()"));
  assert(!meaningful('s="""\n'+off+'"""','s="""\n'+inside+'"""'));
  assert(!meaningful("x = (\n  1\n)","x = (\n    1\n)"));
  console.log("PASS Python statement nesting vs formatting, comments, strings and continuations");
  const cache=join(root,".cache");
  mkdirSync(cache);
  writeFileSync(join(cache,"output"),"1");
  const initial=await verificationStamp(root,()=>true);
  assert(initial);
  writeFileSync(join(cache,"output"),"updated");
  const updated=await verificationStamp(root,()=>true);
  assert(updated && updated!==initial);
  assert.equal(await verificationStamp(root,()=>false),undefined);
  const discovery:Discovery=new Map();
  const entry=join(root,"test.cjs");
  const body="require('./lib.js'); // require('./unused.js')";
  writeFileSync(entry,body);
  rememberLinks(discovery,{path:"test.cjs",version:fileVersion(statSync(entry,{bigint:true})).version},body);
  async function inspect(command:string) {
    const paths=references(".",command);
    assert(await verificationStamp(root,()=>true,undefined,entryLinks(discovery,root,".",command,paths)));
    assert(!paths.has("unused.js"));
    return paths.has("lib.js");
  }
  assert(await inspect("node --test test.cjs"));
  const pending:Repair={operation:"pending",stamp:"test",references:new Set(["lib.js"]),afterRead:0,edits:new Map()};
  rememberLinks(discovery,{path:"lib.js",version:"1"},"require('./middle.js')");
  rememberLinks(discovery,{path:"middle.js",version:"1"},"require('./lib.js'); require('./leaf.js')");
  assert.equal(missingDependency(discovery,pending,"leaf.js"),"lib.js");
  assert.deepEqual([...pending.references],["lib.js"]);
  assert.equal(missingDependency(discovery,pending,"unused.js"),undefined);
  rememberLinks(discovery,{path:"lib.js",version:"2"},"// require('./middle.js')");
  assert.equal(missingDependency(discovery,pending,"leaf.js"),undefined);
  assert(!await inspect("node other.cjs"));
  assert(!await inspect("node test.cjs | echo"));
  writeFileSync(entry,"require('./other.js')");
  assert(!await inspect("node --test test.cjs"));
  for (const ext of ["py","js","ts"]) {
    const name="共享 入口."+ext;
    assert.deepEqual([...invocationReferences("A","unused",["../"+name,"other.js"])],[name]);
    assert.deepEqual([...invocationReferences("A/B","unused",["../../"+name])],[name]);
    for (const invalid of ["../../","link/../","/","../.git/","../raw/","C:/"])
      assert.equal(invocationReferences("A","unused",[invalid+name]).size,0);
    for (const option of ["-c","--eval","--require","-classpath","--unknown"])
      assert.equal(invocationReferences("A","unused",[option,name]).size,0);
  }
  for (const dir of ["/tmp/root","D:\\project"]) {
    const paths=new Set<string>();
    diagnosticReferences(dir,"sub",[
      "at run ("+dir+"/entry.js:12:3)",dir+"2/other.js:1",dir+"/../escape.js:1",
      dir+"/sub/../other.js:2","relative.ts(2,3)"
    ].join("\n"),paths);
    assert.deepEqual([...paths],["entry.js","sub/relative.ts"]);
    const trace=new Set<string>();
    const frame=(file:string,line="3")=>'  File "'+file+'", line '+line+', in <module>';
    diagnosticReferences(dir,"sub",[
      frame(dir+"/资料 甲/total.py"),frame(dir+"2/sibling.py"),frame(dir+"/../escape.py"),
      frame(dir+"/sub/../other.py"),frame("relative.py"),frame(dir+"/zero.py","0"),
      "log: "+frame(dir+"/embedded.py"),frame(dir+"/wrong.py","2x"),frame(dir+"/"+"x".repeat(513))
    ].join("\r\n"),trace);
    assert.deepEqual([...trace],["资料 甲/total.py"]);
    const full=new Set(Array.from({length:512},(_,i)=>String(i)));
    diagnosticReferences(dir,".",frame(dir+"/overflow.py"),full);
    assert.equal(full.size,512);
  }
  for (const name of ["module.js","module","free.js","unused.js"]) writeFileSync(join(root,name),"");
  const modules=new Set<string>();
  assert(await verificationStamp(root,()=>true,undefined,undefined,modules));
  assert(!modules.has("module.js") && modules.has("free.js"));
  const reads={sequence:0,files:new Map()};
  const linked:Repair={operation:"probe",stamp:"test",references:new Set(["entry.js"]),modules,afterRead:0,edits:new Map()};
  const targets=Array.from({length:8},()=>({...linked,references:new Set(linked.references)}));
  observeRepair(reads,targets,"read",{path:"entry.js",version:"first"},"read",
    "require('./module'); require('./free'); // require('./unused')");
  assert.equal(reads.files.size,1);
  assert(targets.every(r=>r.references.has("free.js") && !r.references.has("module.js") && !r.references.has("unused.js")));
  const repair:Repair={operation:"test",stamp:"initial",afterRead:reads.sequence,edits:new Map(),references:references(".","node entry.js")};
  const subject="entry.js";
  let turn=0;
  trace=seen=>observeRepair(reads,[repair],seen.after?"edit":"read",seen,String(++turn),"// other.js",repair);
  let old="const x=1; // a";
  writeFileSync(join(root,subject),old);
  for (const [text,changed] of [["const x=1; // b",false],["const x=1; /* c */",false],
    ["const x=2; /* c */",true],["const x=1; // d",false]] as const) {
    await call("read",{path:subject});
    await call("edit",{path:subject,edits:[edit(old,text)]});
    const state=repair.edits.get(subject)!;
    assert(state.linked && !repair.references.has("other.js"));
    assert.equal(state.before!==state.after,changed);
    old=text;
  }
  trace=undefined;
  assert.deepEqual(tools.map(t=>t.name),["read","write","edit"]);
  for (const path of ["Makefile","Dockerfile","中文 项目/Main.java","index.html","a.cpp","a.go","a.rs","app.vue","pom.xml","script.ps1","build.sh","Token.java","Tokenizer.java"]) {
    await call("write",{path,content:"original"});
    assert.match(await call("read",{path}),/original/);
    await call("edit",{path,edits:[edit("original","updated")]});
    assert.equal(readFileSync(join(root,path),"utf8"),"updated");
  }
  writeFileSync(join(root,"user.txt"),"mine");
  for (const name of ["read","write","edit"]) {
    const denied=await call(name,{path:join(root,"user.txt"),content:"replace",edits:[edit("mine")]},true);
    assert.match(denied,/project-relative/i);
    assert(!denied.includes(root));
    assert.equal(readFileSync(join(root,"user.txt"),"utf8"),"mine");
  }
  await call("write",{path:"user.txt",content:"replace"},true);
  assert.equal(readFileSync(join(root,"user.txt"),"utf8"),"mine");
  await call("edit",{path:"user.txt",edits:[edit("mine","edited")]});
  await call("write",{path:"user.txt",content:"replace"},true);
  assert.equal(readFileSync(join(root,"user.txt"),"utf8"),"edited");
  await call("write",{path:"ours.txt",content:"ours"});
  await call("edit",{path:"ours.txt",edits:[edit("ours","edited")]});
  await call("write",{path:"ours.txt",content:"updated"});
  writeFileSync(join(root,"ours.txt"),"external");
  await call("edit",{path:"ours.txt",edits:[edit("external","preserved")]});
  await call("write",{path:"ours.txt",content:"lost"},true);
  await call("read",{path:"user.txt"});
  writeFileSync(join(root,"user.txt"),"mine changed");
  await call("edit",{path:"user.txt",edits:[edit("edited","replacement")]},true);
  assert.equal(readFileSync(join(root,"user.txt"),"utf8"),"mine changed");
  const neighbor = join(root,path.replace("　"," "));
  writeFileSync(neighbor,"other");
  await call("read",{},true);
  await call("edit",{edits:[edit("other")]},true);
  const original = "\ufeff“a”\r\none\r\ntwo\r\n";
  await call("write",{content:original});
  assert.match(await call("read",{limit:1}),/“a”/);
  await call("edit",{edits:[edit("two","2"),edit("one","1")]});
  assert.equal(disk(),"\ufeff“a”\r\n1\r\n2\r\n");
  await call("read",{offset:2},true);
  assert.equal(readFileSync(neighbor,"utf8"),"other");
  await call("write",{path:"folder/test.js",content:"ok"});
  assert.equal(readFileSync(join(root,"folder/test.js"),"utf8"),"ok");
  put("normal\npassword: synthetic-credential\n");
  await call("read",{limit:1},true);
  const count = writes;
  put("aaa\n“quote”\nabc \na\u00a0b\nunique\n");
  for (const edits of [[edit("missing")],[edit("a")],[edit('"quote"')],[edit("abc\n")],
    [edit("a b")],[edit("unique"),edit('"quote"')],[edit("aa")],[edit("uni"),edit("ique")]]) {
    await call("edit",{edits},true);
  }
  for (const invalid of ["abc\r\nz\n",Buffer.from([97,98,99,255]),"abc".repeat(100000)]) {
    writeFileSync(file,invalid);
    await call("edit",{edits:[edit("abc")]},true);
  }
  for (const path of ["raw/x.ts","wiki/x.ts","../escape.ts",".env","data.sqlite","a.png","secret.json"])
    await call("write",{path,content:"x"},true);
  linkSync(file,join(root,"hard.ts"));
  await call("write",{content:"x"},true);
  unlinkSync(join(root,"hard.ts"));
  assert.equal(writes,count);

  const read = env.readTextFile.bind(env);
  const canonical = env.canonicalPath.bind(env);
  for (const next of ["edit","write","alias","revoke","manual","replace"]) {
    if (next==="write") {
      unlinkSync(file);
      await call("write",{content:"start"});
    } else put("start");
    const start = writes;
    const entered = gate(), release = gate(), queued = gate();
    env.readTextFile = async (...args)=>{
      const result = await read(...args);
      entered.resolve();
      await release.promise;
      return result;
    };
    const reject = ["manual","replace","revoke"].includes(next);
    const first = call("edit",{edits:[edit("start","first")]},reject);
    await entered.promise;
    if (reject) {
      if (next==="revoke") allowed=false;
      else {
        if (next==="replace") renameSync(file,file+".old");
        put("manual");
      }
      release.resolve();
      await first;
      allowed=true;
      assert.equal(writes,start);
      assert.equal(disk(),next==="revoke" ? "start" : "manual");
    } else {
      env.canonicalPath = async (...args)=>{
        const result = await canonical(...args);
        setImmediate(queued.resolve);
        return result;
      };
      const second = next==="write" ? call("write",{content:"second"}) :
        call("edit",{path:next==="alias" ? "./"+path : path,edits:[edit("first","second")]});
      await queued.promise;
      assert.equal(writes,start);
      release.resolve();
      await first;
      await second;
      assert.equal(disk(),"second");
      env.canonicalPath=canonical;
    }
  }
  env.readTextFile=read;
  const abort = new AbortController();
  const context = Object.create(BACKGROUND_CONTEXT,{abortSignal:{value:abort.signal}});
  const before = writes;
  abort.abort();
  await call("write",{path:"cancelled/a.ts",content:"x"},true,context);
  assert(!existsSync(join(root,"cancelled")));
  assert.equal(writes,before);
  // The OS write is not cross-process CAS. An edit made after the last
  // comparison can be lost. Keep this witness even when the readback matches.
  put("old");
  env.writeFile = async (...args)=>{
    put("late external change");
    return write(...args);
  };
  await call("edit",{edits:[edit("old","ours")]});
  assert.equal(disk(),"ours");
  env.writeFile = async (...args)=>{
    const result = await write(...args);
    put("after write");
    return result;
  };
  assert.match(await call("edit",{edits:[edit("ours","candidate")]},true),/unknown/);
  assert.equal(disk(),"after write");
  assert.equal(uncertain,1);
  // The Pi file environment owns the write once dispatched. Cancelling
  // its caller must withhold success without interrupting those bytes.
  for (const [name,reason] of [["edit","cancel"],["write","cancel"],["edit","revoke"]] as const) {
    const path = reason+"-"+name+".ts";
    const target = join(root,path);
    if (name==="edit") writeFileSync(target,"old");
    const stop = new AbortController();
    const ctx = Object.create(BACKGROUND_CONTEXT,{abortSignal:{value:stop.signal}});
    const prior:number = uncertain;
    let started = 0, recorded = 0;
    trace = ()=>{recorded++;};
    env.writeFile = (...args)=>{
      started++;
      const pending = write(...args);
      if (reason==="cancel") stop.abort();
      else allowed=false;
      return pending;
    };
    const result = await call(name,{path,...(name==="edit" ? {edits:[edit("old","updated")]} : {content:"updated"})},true,ctx);
    allowed=true;
    assert.equal(started,1);
    assert.equal(readFileSync(target,"utf8"),"updated");
    assert.equal(recorded,0);
    assert.equal(uncertain,prior+1);
    assert(!result.includes("updated"));
  }
  console.log("PASS cancelled native edit and write retain complete bytes and withhold success");
  console.log("native Pi queue, bytes, identity, denial and revocation passed", {writes});
} finally { rmSync(root,{recursive:true,force:true}); }
