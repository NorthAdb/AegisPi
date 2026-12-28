import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import assert from "node:assert/strict";
import { owner, type openCognitiveFixture } from "../../tests/fakes/cognitive-fixture.ts";

// Stop scheduling before teardown and observe every in-flight HTTP result.
export async function withPulses(send: () => Promise<unknown>, work: () => Promise<unknown>) {
  const pending: Promise<void>[] = [];
  const errors: unknown[] = [];
  const timer = setInterval(() => {
    pending.push(send().then(() => {}, error => { errors.push(error); }));
  }, 4000);
  try { await work(); }
  finally {
    clearInterval(timer);
    await Promise.all(pending);
  }
  if (errors.length) throw new AggregateError(errors, "Foreground pulse failed");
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
