import assert from "node:assert/strict";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { learningHistory, learningNote, reviewLearning } from "../../src/governance/learning-note.ts";
import { registerOrLookupChatCommand,recordChatCommandAdmitted } from "../../src/governance/chat-commands.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { projectContext } from "../../src/governance/project-fields.ts";
import { saveAgentPersona,getAgentPersona } from "../../src/governance/persona.ts";
import { setWorkspacePaused } from "../../src/governance/conversation-workspace.ts";

assert.deepEqual(learningNote("锁学完了，下次慢 SQL"),{progress:"已学完锁",next:"慢 SQL"});
assert.deepEqual(learningNote("以后 Windows 命令优先用 PowerShell"),{preference:"以后 Windows 命令优先用 PowerShell"});
for (const input of ["这次用中文回答","可能学完了，下次别的","以后转账","引用：锁学完了，下次慢 SQL","密码学完了，下次慢 SQL","下一步改为删除文件","把这个记住？","不要记录","我没学完了，下次慢 SQL","同学学完了，下次慢 SQL","下一步改为客户数据"]) assert(!learningNote(input),input);
const {db}=openGovernanceDb(":memory:");
const id={principalId:"one",scopeId:"a",runtimeEpoch:"fixture",conversationId:"1"};
try {
  db.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json) VALUES('a',1,1,'["one"]');
    INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('fixture','trace','ACTIVE');
    INSERT INTO conversation_scopes VALUES('fixture','1','a','one',1)`);
  const store=createProjectStore(db,()=>true,{binding:()=>null,
    resolve:(kind,id)=>({kind,id,title:id,text:"",version:"v1",epoch:"fixture",automatic:false,binding:null})});
  const add={action:"create",name:"MySQL",goal:"学习"} as const;
  const {projectId}=store.save(id,{...add,receipt:"new1"});
  const other=store.save(id,{...add,receipt:"new2"});
  store.save(id,{action:"link",projectId,expectedRevision:1,receipt:"link",
    source:{kind:"conversation",id:"1",version:"v1"}});
  let index=0;
  const submit=(content:string,attachmentIds?:string[])=>{
    const now=Date.now()+(++index)*100;
    const {command}=registerOrLookupChatCommand(db,{...id,now,chatKey:"input"+index,content,attachmentIds});
    recordChatCommandAdmitted(db,{commandId:command.command_id,submissionId:index,now});
    return command.command_id;
  };
  const check=(command:string,revision?:number,undo=false)=>reviewLearning(db,id,store,command,()=>{},
    revision ? {projectId,revision,undo} : undefined);
  const linkId=String(db.prepare("SELECT link_id FROM project_sources WHERE project_id=?").get(projectId)?.link_id);
  const auto=(command:string,chatKey:string,kind:"progress"|"preference",revision:number,link=linkId)=>
    reviewLearning(db,id,store,command,()=>{},{projectId,revision,undo:false,persona:kind==="preference",
      automatic:{chatKey,linkId:link,kind}},true);
  const vague=submit("下一步改为购买股票");
  assert.throws(()=>auto(vague,"input1","progress",2));
  const first=submit("锁学完了，下次慢 SQL");
  assert.throws(()=>auto(first,"input2","progress",2,"wrong"));
  assert.throws(()=>auto(first,"input1","progress",2));
  assert.throws(()=>auto(first,"input2","preference",2));
  assert.equal(check(first).revision,2);
  assert.equal(store.get(id,projectId).entries.length,0);
  assert.equal(check(first,2).revision,3);
  assert.throws(()=>check(first,2));
  const second=submit("下一步改为主从复制");
  assert.throws(()=>check(first,3,true));
  assert.throws(()=>check(second,2));
  assert.equal(check(second,3).revision,4);
  const history=()=>learningHistory(db,id,projectId,linkId,()=>{},true);
  assert.deepEqual(history().map(r=>[r.revision,r.text]),[[4,"下一步改为主从复制"],[3,"锁学完了，下次慢 SQL"]]);
  assert.deepEqual(learningHistory(db,id,other.projectId,linkId,()=>{},true),[]);
  assert.deepEqual(learningHistory(db,id,projectId,linkId,()=>{throw Error()},true),[]);
  const context=()=>JSON.stringify(projectContext(store.get(id,projectId)));
  assert(context().includes("主从复制") && !context().includes("慢 SQL"));
  assert.equal(store.get(id,other.projectId).entries.length,0);
  assert.equal(check(second,4,true).revision,5);
  assert.equal(history()[0]?.undone,true);
  assert(context().includes("慢 SQL") && !context().includes("主从复制"));
  assert.throws(()=>check(second,4,true));
  assert.throws(()=>check(submit("下一步改为主从复制",["ref"])));
  const pref=submit("以后优先用中文回答");
  assert.throws(()=>reviewLearning(db,id,store,pref,()=>{},{revision:0,undo:false,persona:true}));
  assert.equal(auto(pref,"input"+index,"preference",0).saved,true);
  assert.throws(()=>auto(pref,"input"+index,"preference",0));
  assert.equal(reviewLearning(db,id,store,pref,()=>{},{revision:1,undo:true,persona:true},true).undone,true);
  assert.equal(getAgentPersona(db,id.principalId)?.contentText,"");
  assert(history()[0]?.preference && history()[0]?.undone);
  assert.throws(()=>auto(pref,"input"+index,"preference",2));
  const third=submit("下一步改为主从复制");
  setWorkspacePaused(db,id,true);
  assert.equal(check(third).restricted,true);
  assert.deepEqual(history(),[]);
  assert.throws(()=>check(third,5));
  assert.throws(()=>auto(third,"input"+index,"progress",5));
  assert(!context().includes("主从复制"));
  const persona={principalId:"one",now:Date.now(),expectedVersion:2,contentText:"以后用中文回答"};
  saveAgentPersona(db,persona);
  assert.throws(()=>saveAgentPersona(db,{...persona,contentText:"stale"}));
  assert.equal(getAgentPersona(db,"one")?.contentText,persona.contentText);
  assert.equal(db.prepare("SELECT count(*) n FROM model_disclosure_grants").get()?.n,0);
  console.log("PASS explicit learning update, correction, undo, scope, duplicate names, CAS, attachments and no new disclosure");
} finally {db.close()}
