import { randomBytes } from "node:crypto";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import assert from "node:assert/strict";
import { owner, type openCognitiveFixture } from "../../tests/fakes/cognitive-fixture.ts";

export const pageHeaders=()=>({"x-aegis-page":randomBytes(32).toString("hex")});

export async function withPresence(
  post:(endpoint:string,body:object,status?:number,extra?:object)=>Promise<any>,
  conversationId:string,runtimeEpoch:string,chatKey:string,content:string,work:()=>Promise<unknown>) {
  const headers=pageHeaders();
  const endpoint="conversations/"+conversationId;
  await post(endpoint+"/chat",{runtimeEpoch,chatKey,content},200,headers);
  let finished=false;
  const presence=async()=>{
    let answer:string|undefined;
    while (!finished) {
      const result=await post(endpoint+"/presence",{runtimeEpoch,chatKey,proof:headers["x-aegis-page"],answer});
      if (!result.ok) return;
      assert.match(result.challenge,/^[a-f0-9]{64}$/);
      answer=result.challenge;
    }
  };
  const results=await Promise.allSettled([presence(),Promise.resolve().then(work).finally(()=>{finished=true;})]);
  for (const result of results) if (result.status==="rejected") throw result.reason;
}

export async function prepareProject(host: Awaited<ReturnType<typeof openCognitiveFixture>>["host"], root: string,
  post: (endpoint: string, body: object, status?: number, extra?: object) => Promise<any>, trust='once', results=true,files=true) {
  const db = host.govDb;
  const {projectId} = await post("projects/save",{action:"create",receipt:"new",name:"Repair",goal:"check"});
  const {conversationId,runtimeEpoch}=await post("conversations",{slotName:"router"});
  assert.equal(runtimeEpoch,host.runtimeEpoch);
  const conv=await host.harness.conversation(Number(conversationId) as ConversationId,BACKGROUND_CONTEXT);
  assert(conv);
  const id = {...owner,conversationId,runtimeEpoch};
  const {sources} = await post("projects/search",{kind:"conversation",exactId:conversationId});
  await post("projects/save",{action:"link",receipt:"link",projectId,expectedRevision:1,
    source:{kind:"conversation",id:conversationId,version:sources[0].version}});
  const can = (name:string)=>host.canUseTool(conversationId,name);
  assert(!can("read"));

  const names = ["read","edit","write","shell"];
  const installed = JSON.parse(String(db.prepare("SELECT allowed_tools_json FROM scopes WHERE scope_id=?").get(owner.scopeId)!.allowed_tools_json));
  assert(names.every(name=>installed.includes(name)));
  assert(!can("read"));
  const chatKey = "local-request";
  const selection = {projectId,revision:2,root,write:files,includeFuture:true,trust,results,files};
  const preview = {conversationId,runtimeEpoch,selection:{...selection,mode:"directoryPreview"}};
  await post("projects/context",preview,409,{"x-forwarded-for":"127.0.0.1"});
  const {directory} = await post("projects/context",preview);
  assert(directory.user && directory.interpreter);
  const allow = {...selection,mode:"directoryAllow",read:files,disclose:files,fingerprint:directory.fingerprint};
  await post("projects/context",{conversationId,runtimeEpoch,selection:allow},409);
  return { projectId, conv, conversationId, runtimeEpoch, id, can, names, chatKey, selection, allow };
}
