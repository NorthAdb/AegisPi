import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openCognitiveFixture, tokens } from "../fakes/cognitive-fixture.ts";
import { removeTestScratch } from "../support/scratch.ts";

// Stop the real route between the durable creation and its host receipt.
// No production fault injection and no replay of the user's first message.
async function exercise(root: string, interrupt: boolean) {
  const fixture = await openCognitiveFixture(path.join(root,"数据"),path.join(root,"资料"),"http://127.0.0.1:9/v1");
  const {host,origin} = fixture;
  try {
    const post = (url:string, value:unknown, cookie="") => fetch(origin+"/api/"+url,{
      method:"POST", headers:{origin,cookie,"content-type":"application/json"},body:JSON.stringify(value)});
    const login = await post("auth/login",{token:tokens.owner});
    assert.equal(login.status,200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const create = host.createManagedConversation.bind(host);
    if (interrupt) host.createManagedConversation = async options => {
      await create(options);
      process.exit(73);
    };
    const body = {slotName:"router",runtimeEpoch:host.runtimeEpoch,firstChatKey:"ui2-00000000-0000-4000-8000-000000000001"};
    const count = () => host.govDb.prepare("SELECT count(*) n FROM conversation_scopes WHERE principal_id='owner'").get()?.n;
    const before = count();
    const response = await post("conversations",body,cookie);
    assert.equal(response.status,409);
    assert.equal((await response.json()).error,"creation_unconfirmed");
    assert.equal(count(),before);
    assert.ok(Number(before)>0);
    assert.deepEqual(host.govDb.prepare("SELECT event_key FROM audit_events WHERE entity_type='first_chat'")
      .all().map(r=>r.event_key),["begin"]);
    assert.equal(host.govDb.prepare("SELECT count(*) n FROM budget_reservations").get()?.n,0);
  } finally { await fixture.close(); }
}

if (process.argv[2]==="--interrupt") {
  await exercise(process.argv[3]!,true);
} else {
  const root = mkdtempSync(path.join(tmpdir(),"aegis-first-chat-"));
  try {
    mkdirSync(path.join(root,"资料"));
    const child = spawnSync(process.execPath,[process.argv[1]!,"--interrupt",root],{encoding:"utf8",timeout:60000});
    assert.equal(child.status,73,child.stderr);
    await exercise(root,false);
    console.log("PASS first-chat crash 73, replay 409, no new conversation or reservation");
  } finally { removeTestScratch(root,"aegis-first-chat-"); }
}
