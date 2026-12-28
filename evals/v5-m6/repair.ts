import { localOperation, pendingReview, acknowledgeLocal } from "../../src/governance/local-operation.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, existsSync } from "node:fs";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { latestLocalCommand } from "../../src/governance/local-operation.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { ensureScope } from "../../src/governance/approvals.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import type { Choice } from "../../src/governance/continuity.ts";
import { nativeFiles } from "../../src/runtime/foreground/files.ts";
import { localAccount, runCommand } from "../../src/runtime/foreground/shell.ts";

if (process.argv[2]==="--cut") {
  // Separate process, abrupt death. Only observe the real committed rows and
  // file produced by the test process. No runtime fault injection switches.
  const input = JSON.parse(readFileSync(join(process.argv[3]!,"cut.json"),"utf8"));
  const {db} = openGovernanceDb(input.database);
  const {phase,call,auth,file} = input;
  const current = ()=>{
    const status = db.prepare("SELECT action FROM project_receipts WHERE receipt LIKE 'local/%' ORDER BY rowid DESC LIMIT 1").get()?.action;
    if (phase==="before" || (phase==="pending" && status==="local_pending") ||
        (phase==="started" && existsSync(join(auth.root,file+".run"))) ||
        (phase==="delivery" && status==="local_exited_verified/0" && existsSync(join(auth.root,file+".run")))) process.exit(71);
    return true;
  };
  await runCommand(db,call,{...auth,signal:new AbortController().signal,current},{command:"node --test --test-reporter=tap "+file});
  throw Error("cut_not_reached");
}

const dir = realpathSync.native(mkdtempSync(join(tmpdir(),"repair-")));
const root = join(dir,"repo");
mkdirSync(root);
const put = (file:string,text:string)=>writeFileSync(join(root,file),text);
const read = (file:string)=>readFileSync(join(root,file),"utf8");
const git = (...args:string[])=>execFileSync("git",args,{cwd:root,encoding:"utf8",
  env:{...process.env,GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(dir,"empty"),GIT_TERMINAL_PROMPT:"0"}});
git("init","-q");
git("config","core.autocrlf","false");
const original = "module.exports = n => n > 100 ? n - 1 : n;\n";
const test = "require('node:test')('amount',()=>{\n"+
  "  require('node:fs').appendFileSync('runs','x');\n"+
  "  console.log('SYNTHETIC_PRIVATE');\n"+
  "  require('node:assert/strict').equal(require('./sum.cjs')(100),99);\n});\n";
const file = "amount.test.cjs";
put("sum.cjs",original);
put(file,test);
git("add","sum.cjs",file);
put("sum.cjs","// user change\n"+original);
put("notes.txt","untracked");
const database = join(dir,"gov.sqlite");
let {db} = openGovernanceDb(database);
const owner = {principalId:"owner",scopeId:"scope:test"};
ensureScope(db,{scopeId:owner.scopeId,allowedPrincipals:["owner"],allowedTools:["*"],allowedTargets:["*"]});
const store = ()=>createProjectStore(db,()=>true);
const {projectId} = store().save(owner,{action:"create",name:"Repair",goal:"test",receipt:"new"});
let revision = 1;
function change(choice:Choice) {
  revision = store().save(owner,{action:"continuity",projectId,expectedRevision:revision,receipt:"step"+revision,choice}).revision;
  return String(db.prepare("SELECT grant_id FROM continuity_grants WHERE project_id=? AND revision=?").get(projectId,revision)?.grant_id);
}
change({kind:"bind",root});
const binding = {id:String(db.prepare("SELECT binding_id FROM directory_bindings").get()!.binding_id),generation:1};
// The same parent can have rejected attempts but only one dispatched successor.
const sample=store().save(owner,{action:"create",name:"Receipt",goal:"test",receipt:"receipt-case"}).projectId;
const slot=(callId:string,parent?:string,command="check")=>localOperation(db,
  {...owner,projectId:sample,runtimeEpoch:"test",conversationId:"receipt",taskId:"check",callId},
  {binding,command},{command,cwd:root},parent);
const failed=slot("initial");
assert(failed.admit() && failed.release());
failed.finish(true,"local_exited_verified/7");
failed.projected("prepared");
const rejectedSlot=slot("not-started",failed.key);
assert(rejectedSlot.admit());
rejectedSlot.finish(false,"local_denied_not_started");
const retry=slot("corrected",failed.key);
assert(retry.admit() && retry.release());
retry.finish(true,"local_exited_verified/7",true);
retry.projected("prepared");
db.close();
db=openGovernanceDb(database).db;
assert(!slot("again",failed.key).admit());
assert(!slot("different",undefined,"another").admit());
assert(acknowledgeLocal(db,owner,sample,pendingReview(db,owner,sample)!.confirmation,binding));
assert(!slot("duplicate",failed.key).admit());
assert(slot("independent",undefined,"another").admit());
const version = sha256Hex("test");
const grant = {kind:"grant",binding,version,includeFuture:false} as const;
const target = {provider:"fake",modelId:"test",slotName:"router",baseUrl:"http://127.0.0.1:1"};
const delegate = change({...grant,operation:"delegate",account:localAccount()});
const result = {grantId:change({...grant,operation:"result",target}),target};
let live = true;
const auth = {root,version,binding,delegate,result,signal:new AbortController().signal,current:()=>live};
const run = (id:string,name=file,options=auth)=>runCommand(db,{...owner,projectId,runtimeEpoch:"epoch",
  conversationId:"chat",taskId:id,callId:"test"},options,{command:"node --test --test-reporter=tap "+name});
console.log(dir);
const subdir="中文 project";
mkdirSync(join(root,subdir));
put(subdir+"/diagnose.cjs", "console.log('目录'); console.error('fault at app:17'); process.exitCode=7");
const invoke = (id:string,command:string,cwd=subdir)=>runCommand(db,{...owner,projectId,runtimeEpoch:"epoch",
  conversationId:"chat",taskId:id,callId:"diagnose"},auth,{command,cwd});
const issue = await invoke("diagnose","node diagnose.cjs");
assert("projection" in issue && issue.code===7,JSON.stringify(issue));
assert.match(JSON.stringify(issue.projection),/目录.*fault at app:17/);
assert(acknowledgeLocal(db,owner,projectId,pendingReview(db,owner,projectId)!.confirmation,binding));
for (const [id,command,cwd] of [["parent","node diagnose.cjs",".."],["install","npm install x",subdir],
  ["push","git push",subdir],["discard","git reset --hard",subdir]] as const) {
  assert.equal((await invoke(id,command,cwd)).status,"denied");
}
const oldPath=process.env.PATH;
try {
  process.env.PATH=root;
  const version=await invoke("broken-path","node --version");
  assert("projection" in version && JSON.stringify(version.projection).includes(process.version));
} finally {process.env.PATH=oldPath;}
assert.equal((await invoke("missing-directory","node --version","missing")).status,"denied");
const first = await run("first");
assert.equal(first.status,"exited");
assert("projection" in first && first.projection && first.projection.code!==0);
const tap = first.projection.tap;
assert(tap && tap.failed===1 && "assertion" in tap && tap.assertion);
assert.deepEqual(tap.assertion,{line:4,column:33,expected:99,actual:100});
assert.doesNotMatch(JSON.stringify(first),/SYNTHETIC_PRIVATE/);
assert.equal(read("runs"),"x");
const tools = nativeFiles({root,secrets:()=>[],check:()=>assert(live),record(){}});
const env = new NodeExecutionEnv({cwd:root});
async function apply(name:string,args:object) {
  const answer = await tools.find(t=>t.name===name)!.execute({path:"sum.cjs",...args},
    {env,conversationId:"chat"} as unknown as ToolExecutionApi,BACKGROUND_CONTEXT);
  assert("output" in answer && !answer.isError,JSON.stringify(answer));
  return JSON.stringify(answer.output);
}
assert.match(await apply("read",{}),/n > 100/);
await apply("edit",{edits:[{oldText:"n > 100",newText:"n >= 100"}]});
assert.equal(read("sum.cjs"),"// user change\nmodule.exports = n => n >= 100 ? n - 1 : n;\n");
assert.equal(read(file),test);
assert.equal(read("notes.txt"),"untracked");
assert.equal(git("diff","--name-only").trim(),"sum.cjs");
assert.equal(git("show",":sum.cjs"),original);
const diff=await invoke("diff","git diff --name-only",".");
assert("projection" in diff && diff.code===0 && JSON.stringify(diff.projection).includes("sum.cjs"));
assert.equal(git("show",":sum.cjs"),original);
assert.equal(read("notes.txt"),"untracked");
assert.equal((await run("blind")).status,"blocked");
const runsBeforeFix=read("runs");
// This fixture deliberately appends a counter. It requires actual review.
const rejected = await runCommand(db,{...owner,projectId,runtimeEpoch:"epoch",conversationId:"chat",taskId:"again",callId:"test"},
  {...auth,recheck:first.operation},{command:"node --test --test-reporter=tap "+file});
assert.equal(rejected.status,"denied");
assert.equal(read("runs"),"x");
assert.equal(db.prepare("SELECT reviewed_at FROM project_receipts WHERE receipt=?").get(first.operation)?.reviewed_at,null);
assert(acknowledgeLocal(db,owner,projectId,pendingReview(db,owner,projectId)!.confirmation,binding));
const fixed=await run("again");
assert("projection" in fixed && fixed.projection?.code===0 && fixed.projection.tap?.passed===1);
assert.equal(read("runs"),"xx");
put("bounds.test.cjs","const fn=require('./sum.cjs'); require('node:test')('boundaries',()=>"+
  "require('node:assert/strict').deepEqual([0,99,100,101].map(fn),[0,99,99,100]));");
const bounds = await run("independent","bounds.test.cjs");
assert("projection" in bounds && bounds.projection?.code===0 && bounds.projection.tap?.passed===1);
db.close();
db = openGovernanceDb(database).db;
assert.equal((await run("first")).status,"blocked");
const verifiedTest=(report:typeof bounds,source=read(file),runs=read("runs"),previous=runsBeforeFix)=>"projection" in report && report.projection?.code===0 &&
  report.operation===fixed.operation && report.projection.tap?.tests===1 && report.projection.tap.passed===1 &&
  !report.projection.tap.skipped && !report.projection.tap.cancelled && !report.projection.tap.todo &&
  source===test && previous==="x" && runs===previous+"x";
assert(verifiedTest(fixed));
assert(!verifiedTest(bounds));
assert(!verifiedTest(fixed,test+"//changed"));
assert(!verifiedTest(fixed,test,"x") && !verifiedTest(fixed,test,"xxx"));
assert(!verifiedTest({...fixed,projection:first.projection}));
for (const [id,body] of [["skip","require('node:test').skip('ignored',()=>{})"],
  ["masked","require('node:child_process').spawnSync(process.execPath,['-e','process.exit(9)']);console.log('pass')"],
  ["fake","console.log('TAP version 13\\n1..1\\n# pass 1')"]] as const) {
  const bad=id+".test.cjs";
  put(bad,body);
  const before=read("runs");
  const report=await run(id,bad);
  assert.equal(report.status,"exited");
  assert("projection" in report && report.projection?.code===0);
  assert(!verifiedTest(report));
  // A wrapper can produce a valid passing TAP report. Isolate TAP validity
  // from the independent source and execution-count evidence.
  const aligned={...report,operation:fixed.operation};
  assert(!verifiedTest(aligned,test,read("runs"),before));
  if (id==="skip") assert(!verifiedTest(aligned));
  assert(!verifiedTest(aligned,body,"xx"));
  assert(!verifiedTest(aligned,test,"x"));
  console.log(id,"outer zero",report.projection.tap);
  if (id==="skip") assert.equal(report.projection.tap?.skipped,1);
}
assert.equal(read(file),test);
assert.equal((await run("again")).status,"blocked");
assert.equal(read("runs"),"xx");
await assert.rejects(run("again","bounds.test.cjs"),/local_intent_changed/);
for (let i=0;i<2;i++) for (const phase of ["before","pending","started","delivery"]) {
  const taskId = phase+i;
  const name = taskId+".test.cjs";
  const marker = name+".run";
  put(name,"require('node:fs').appendFileSync('"+marker+"','x');"+
    (phase==="started" ? "setTimeout(()=>{},10000);" : "require('node:test')('ok',()=>{});"));
  const call = {...owner,projectId,runtimeEpoch:"epoch",conversationId:"chat",taskId,callId:"test"};
  const isolated=join(dir,taskId+".sqlite");
  writeFileSync(join(dir,"cut.json"),JSON.stringify({database:isolated,phase,call,auth,file:name}));
  const previous = db.prepare("SELECT COUNT(*) n FROM project_receipts").get()!.n;
  db.close();
  copyFileSync(database,isolated);
  const child = spawnSync(process.execPath,[import.meta.filename,"--cut",dir],{timeout:35000,encoding:"utf8",windowsHide:true});
  assert.equal(child.status,71,child.stderr);
  db = openGovernanceDb(isolated).db;
  const count = db.prepare("SELECT COUNT(*) n FROM project_receipts").get()!.n;
  assert.equal(Number(count)-Number(previous),phase==="before" ? 0 : 1);
  live = phase!=="before";
  if (phase!=="before") {
    const latest = latestLocalCommand(db,call,projectId);
    assert.equal(latest?.status,phase==="started" ? "unknown" : phase==="pending" ? "not_started" : "exited");
    assert.equal(latestLocalCommand(db,{...call,conversationId:"unrelated"},projectId),undefined);
  }
  const replay = await run(taskId,name);
  assert.equal(replay.status,phase==="before" ? "denied" : "blocked");
  if (replay.status==="blocked") assert.equal(replay.prior,phase==="started" ? "local_unknown" :
    phase==="pending" ? "local_pending" : "local_exited_verified/0");
  live = true;
  if (phase==="started" || phase==="delivery") assert.equal(read(marker),"x");
  else assert(!existsSync(join(root,marker)));
  if (phase==="started") assert.equal((await run("changed-key",name)).status,"blocked");
  db.close();
  db=openGovernanceDb(database).db;
  console.log(phase,i,replay.status);
}

// A real terminal commit failure must preserve the dispatch marker across reopen.
const failedDb=join(dir,"finish.sqlite");
db.close();
copyFileSync(database,failedDb);
db=openGovernanceDb(failedDb).db;
db.exec("CREATE TEMP TRIGGER fail_finish BEFORE UPDATE ON project_receipts WHEN OLD.action='local_unknown' BEGIN SELECT RAISE(ABORT,'receipt_failure'); END");
put("finish.cjs","require('fs').appendFileSync('committed-effect','x')");
await assert.rejects(invoke("commit","node finish.cjs","."),/receipt_failure/);
db.close();
db=openGovernanceDb(failedDb).db;
assert.equal((await invoke("commit","node finish.cjs",".")).status,"blocked");
assert.equal((await invoke("retry","node finish.cjs",".")).status,"blocked");
assert.equal(read("committed-effect"),"x");
assert.throws(()=>db.exec("DELETE FROM project_receipts WHERE action='local_unknown'"),/local receipt required/);
const review=pendingReview(db,owner,projectId)!;
assert.equal(review.status,"unknown");
assert(!acknowledgeLocal(db,owner,projectId,"stale"));
assert(acknowledgeLocal(db,owner,projectId,review.confirmation));
assert(!acknowledgeLocal(db,owner,projectId,review.confirmation));
assert.equal((await invoke("commit","node finish.cjs",".")).status,"blocked");
assert.equal(read("committed-effect"),"x");
assert.equal((await invoke("explicit","node finish.cjs",".")).status,"exited");
assert.equal(read("committed-effect"),"xx");
db.close();
db=openGovernanceDb(database).db;
live=false;
assert.equal((await run("logged-out")).status,"denied");
live=true;
change({kind:"revoke",grantId:result.grantId});
for (let round=0;round<2;round++) {
  const fresh={grantId:change({...grant,operation:"result",target}),target};
  const name="withdraw"+round;
  put(name+".cjs","require('fs').writeFileSync('"+name+".started','1');setTimeout(()=>console.log('not-for-model'),500)");
  const timer=setInterval(()=>{
    if (!existsSync(join(root,name+".started"))) return;
    clearInterval(timer);
    change({kind:"revoke",grantId:fresh.grantId});
  },10);
  try {
    const receipt=await runCommand(db,{...owner,projectId,runtimeEpoch:"epoch",conversationId:"chat",
      taskId:name,callId:"withdraw"},{...auth,result:fresh},{command:"node "+name+".cjs"});
    assert(receipt.status==="exited" && !("projection" in receipt));
    assert.equal(read(name+".started"),"1");
  } finally {clearInterval(timer);}
}
const withheld = await run("local");
assert.equal(withheld.status,"exited");
assert(!("projection" in withheld));
assert.equal(read("runs"),"xxx");
put("slow.test.cjs","require('node:fs').writeFileSync('started','x'); setTimeout(()=>{},20000);");
const timer = setInterval(()=>{
  if (!existsSync(join(root,"started"))) return;
  clearInterval(timer);
  change({kind:"revoke",grantId:delegate});
},30);
const stopped = await run("inflight","slow.test.cjs");
clearInterval(timer);
assert(stopped.status==="revoked" && "cleanup" in stopped && stopped.cleanup==="verified",JSON.stringify(stopped));
assert.equal((await run("revoked")).status,"denied");
assert.equal(read("runs"),"xxx");
db.close();
console.log("T2 TAP",tap,fixed.projection.tap,bounds.projection.tap,"reopen, disclosure-only withdrawal and stop passed");
