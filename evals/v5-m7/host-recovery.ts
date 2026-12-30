import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { openCognitiveFixture, router, tokens } from "../../tests/fakes/cognitive-fixture.ts";
import { prepareProject, pageHeaders } from "../v5-m6/prepare.ts";
import { loginOwner, openChat } from "./console.ts";

const phases = { before: undefined, pending: "local_pending", started: "local_unknown", delivery: "local_exited_verified/0" };
type Phase = keyof typeof phases;
const marker = "ran";
const file = "cut.test.cjs";
const receipts = "SELECT receipt,action FROM project_receipts WHERE receipt GLOB 'local/*'";

if (process.argv[2] === "--child" && process.send) {
  const [{ dir, root, url, phase }] = await once(process, "message");
  const { host, origin } = await openCognitiveFixture(join(dir,"data"), join(dir,"vault"), url);
  let cookie = "";
  async function post(endpoint:string, body:object, status=200, extra={}) {
    const response = await fetch(origin+"/api/"+endpoint, {method:"POST",
      headers:{origin,cookie,...extra,"content-type":"application/json"}, body:JSON.stringify(body)});
    if (!cookie) cookie = response.headers.get("set-cookie")!.split(";")[0]!;
    assert.equal(response.status,status,endpoint);
    return response.json();
  }
  await post("auth/login",{token:tokens.owner});
  const { conversationId, runtimeEpoch, chatKey, allow, conv } = await prepareProject(host,root,post);
  await post("projects/context",{conversationId,runtimeEpoch,selection:{...allow,acceptAccountRisk:true}});
  writeFileSync(join(dir,"id"),conversationId);
  // Observe the actual autocommit boundary in the disposable host only.
  const db = host.govDb;
  const prepare = db.prepare.bind(db);
  db.prepare = sql => {
    const stmt = prepare(sql);
    if (/^(INSERT INTO project_receipts|UPDATE project_receipts SET action)/.test(sql.trim())) {
      stmt.run = new Proxy(stmt.run, { apply(run, self, args) {
        if (!db.isTransaction && phase === "before" && sql.includes("'local_pending'")) process.exit(71);
        const result = Reflect.apply(run, self, args);
        if (!db.isTransaction && (phase === "pending" || phase === "delivery") &&
            prepare(receipts).get()?.action === phases[phase as Phase]) process.exit(71);
        return result;
      } });
    }
    return stmt;
  };
  if (phase === "started") setInterval(()=>{
    if (existsSync(join(root,marker)) && prepare(receipts).get()?.action === phases.started) process.exit(71);
  },10);
  await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey,content:"run test"},200,pageHeaders());
  await conv.waitForIdle(ctx);
  throw Error("cut missed");
}

for (const phase of Object.keys(phases) as Phase[]) {
  const dir = mkdtempSync(join(tmpdir(),"m7-cut-"));
  const root = realpathSync.native(mkdtempSync(resolve("aegis-repair-")));
  mkdirSync(join(dir,"vault"));
  const fake = await startFakeModelServer(join(dir,"fake"));
  try {
    writeFileSync(join(root,file),"require('node:fs').appendFileSync('ran','x');"+
      (phase === "started" ? "setTimeout(()=>{},2000);" : ""));
    await fake.queue({ scripts:[{ kind:"tool_call",modelId:router,toolCall:{id:"cut",name:"shell",arguments:{verification:false,command:'node --test --test-reporter=tap '+file}} }] });
    const child = fork(import.meta.filename,["--child"],{timeout:90000,windowsHide:true});
    const closed = once(child,"close");
    child.send({dir,root,phase,url:fake.baseUrl});
    assert.equal((await closed)[0],71,phase);
    const id = readFileSync(join(dir,"id"),"utf8");
    const check = async () => {
      assert.equal((await fake.stats()).totalPhysicalRequests,1);
      const path = join(root,marker);
      assert.equal(existsSync(path) ? readFileSync(path,"utf8") : "",
        phase === "started" || phase === "delivery" ? "x" : "");
    };
    await check();
    let previous;
    for (let n=0;n<2;n++) {
      const app = await openCognitiveFixture(join(dir,"data"),join(dir,"vault"),fake.baseUrl);
      try {
        const {host} = app;
        const conv = await host.harness.conversation(Number(id) as ConversationId,ctx);
        assert(conv);
        await conv.waitForIdle(ctx);
        const live = await host.readConversationLiveState(id);
        assert.equal(live.foreground?.running,false);
        assert.equal(live.foreground.canContinue,false);
        assert.equal(live.foreground.continueKey,undefined);
        assert.equal(live.foreground.reviewLocal,true);
        if (n===1) {
          const {origin} = app;
          const cookie = await loginOwner(origin);
          const send = (action:string,fields:object)=>fetch(origin+"/api/conversations/"+id+"/"+action,
            {method:"POST",headers:{origin,cookie,"content-type":"application/json"},
              body:JSON.stringify({runtimeEpoch:host.runtimeEpoch,...fields})});
          const stale = await send("continue",{requestKey:"retry-after-reopen"});
          assert.equal(stale.status,409);
          assert.equal((await stale.json()).code,"local_review_required");
          const fresh = await send("chat",{chatKey:"fresh",content:"do not restore one-shot approval"});
          assert.equal(fresh.status,409);
          assert.equal((await fresh.json()).code,"local_unavailable");
          if (phase==="started" && process.argv.includes("--browser")) {
            const {clickConsole} = await import("../../tests/support/browser-evidence.ts");
            const browser = await (await import("../../tests/support/cli-helpers.ts")).launchReliableHeadlessBrowser();
            try {
              const page = browser.cdp;
              await openChat(page,origin,cookie,id);
              await page.waitFor("!!document.querySelector('[data-local-review]')");
              assert.equal(await page.evalJs("!!document.querySelector('[data-action=continue-generation]')"),false);
              await clickConsole(page,"[data-chat-input]");
              await page.send("Input.insertText",{text:"new message after interruption"});
              await clickConsole(page,"[data-action=send-chat]");
              await page.waitFor("document.body.innerText.includes('可信本机授权不可用')");
              assert.equal(await page.evalJs("document.querySelector('[data-chat-input]').value"),"new message after interruption");
              console.log("PASS unknown effect, no resume, draft retained");
            } finally { await browser.close(); }
          }
          await conv.waitForIdle(ctx);
          assert.equal((await host.readConversationLiveState(id)).foreground?.canContinue,false);
          console.log("PASS",phase,"continue and new input refused after once");
        }
        assert(!host.canUseTool(id,"shell"));
        const rows = host.govDb.prepare(receipts).all();
        assert.deepEqual(rows.map(row=>row.action),phase === "before" ? [] : [phases[phase]]);
        if (previous) assert.deepEqual(rows,previous);
        previous = rows;
        assert.deepEqual(host.govDb.prepare("SELECT status FROM conversation_runs").all().map(row=>row.status),["FAILED"]);
      } finally { await app.close(); }
      await check();
    }
    console.log("PASS",phase,dir,phases[phase],"two reopens");
  } finally { await fake.stop(); rmSync(root,{recursive:true,force:true}); }
}
