import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Hono } from "hono";
import { parseCookieHeader, validateWebSession } from "../../src/web/auth.ts";
import { registerBudget } from "../../src/web/budget-routes.ts";
import type { WebEnv } from "../../src/web/route-services.ts";
import { readUsageSummary } from "../../src/governance/usage.ts";
import { openCognitiveFixture, owner, router, tokens } from "../fakes/cognitive-fixture.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { removeTestScratch } from "../support/scratch.ts";

const root = mkdtempSync(path.join(tmpdir(),"aegis-usage-load-"));
const vault = path.join(root,"vault");
mkdirSync(vault);
const fake = await startFakeModelServer(path.join(root,"fake"));
try {
  const fixture = await openCognitiveFixture(path.join(root,"data"),vault,fake.baseUrl);
  try {
    const {origin,host} = fixture;
    const db = host.govDb;
    const conversation = await host.createManagedConversation();
    const conversationId = String(conversation.id), runtimeEpoch = host.runtimeEpoch;
    const base = origin+"/api/conversations/"+conversationId+"/";
    const login = await fetch(origin+"/api/auth/login",{method:"POST",headers:{origin,"content-type":"application/json"},
      body:JSON.stringify({token:tokens.owner})});
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const {cursor} = await (await fetch(base+"snapshot",{headers:{cookie}})).json();
    const marker = "SYNTHETIC_USAGE_FRAME";
    await fake.queue({scripts:[{kind:"text",modelId:router,text:marker,usage:{prompt_tokens:9,completion_tokens:1}}]});
    const turn = await fetch(base+"chat",{method:"POST",headers:{origin,cookie,"content-type":"application/json"},
      body:JSON.stringify({runtimeEpoch,chatKey:"load-test",content:"synthetic"})});
    assert.equal(turn.status,200);
    await conversation.waitForIdle(BACKGROUND_CONTEXT);
    // Keep historical receipts off the streaming chat: its snapshot includes
    // every receipt for that task, which would also time snapshot serialization.
    const history = String((await host.createManagedConversation()).id);
    const summary = async () => {
      const response = await fetch(origin+"/api/usage/summary?"+new URLSearchParams({runtimeEpoch,conversationId:history}),{headers:{cookie}});
      assert.equal(response.status,200);
      return response.json();
    };
    const seedId = String(db.prepare("SELECT request_id FROM budget_reservations WHERE state='SETTLED'").get()!.request_id);
    const seed = await summary();
    assert.equal(seed.current.total,0);
    assert.equal(seed.today.total,10);
    // Replay a real answer to hold model latency constant while the summary is in progress.
    async function firstAnswer() {
      const start = performance.now();
      const stream = await fetch(base+"events",{headers:{cookie,"last-event-id":cursor},signal:AbortSignal.timeout(15000)});
      const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
      let data = "";
      while (!data.includes(marker)) {
        const frame = await reader.read();
        assert.ok(!frame.done);
        data += frame.value;
      }
      const ms = performance.now()-start;
      await reader.cancel();
      return Math.round(ms);
    }
    console.log("idle SSE ms",await firstAnswer());
    for (const n of [10_000,50_000]) {
      // Each ten receipts include five legacy rows, one independent task and two different gaps.
      db.prepare(`WITH RECURSIVE series(i) AS (VALUES(?) UNION ALL SELECT i+1 FROM series WHERE i<?)
        INSERT INTO budget_reservations(request_id,runtime_epoch,conversation_id,owner_task_id,purpose,task_account,
          day_account,charge_day,zone,binding_json,upper_mu,actual_mu,reserved_at,settle_due_at,state,input_tokens,
          output_tokens,cache_read_tokens,cache_write_tokens,principal_id,scope_id,root_conversation_id,usage_kind,send_evidence)
        SELECT 'synthetic-'||i,runtime_epoch,?,CASE WHEN i%10=2 THEN 'research:synthetic' ELSE 'history:'||(i%100) END,
          purpose,task_account,day_account,charge_day,zone,'{}',upper_mu,actual_mu,reserved_at,settle_due_at,
          CASE WHEN i%10<2 THEN 'HELD' ELSE 'SETTLED' END,1,2,3,4,
          CASE WHEN i%2 THEN principal_id END,CASE WHEN i%2 THEN scope_id END,
          CASE WHEN i%2 THEN ? END,CASE WHEN i%2 THEN 'model' END,CASE WHEN i%10=1 THEN 'response' END
        FROM series CROSS JOIN budget_reservations WHERE request_id=?`)
        .run(n===10000?1:10001,n,history,history,seedId);
      const start = performance.now();
      const loading = summary().then(data=>({data,ms:Math.round(performance.now()-start)}));
      const frame = await firstAnswer();
      const {data,ms} = await loading;
      console.log({n,summaryMs:ms,concurrentSseMs:frame});
      for (const [name,units] of [["today",8],["lifetime",8],["current",7]] as const) {
        const count = n/10*units, t = data[name];
        const extra = name==="current"?0:1;
        assert.deepEqual(t,{...seed[name],known:count+extra,total:count*10+10*extra,input:count+9*extra,output:count*2+extra,
          cacheRead:count*3,cacheWrite:count*4,pools:{prod:count*10+10*extra,summary:0,shadow:0},
          pending:n/10,sentUnknown:n/10,independent:name==="current"?0:n/10});
      }
    }
    // A cooperative scan must stay on one snapshot across concurrent writes.
    const controller = new AbortController();
    const read = () => readUsageSummary(db,controller.signal,owner.principalId,seed.chargeDay,seed.zone);
    const snapshot = read();
    db.exec("UPDATE budget_reservations SET input_tokens=2 WHERE request_id LIKE 'synthetic-%' AND state='SETTLED'");
    assert.equal((await snapshot).lifetime.total,400010);
    const cancelled = read();
    controller.abort();
    await assert.rejects(cancelled,{name:"AbortError"});

    // Enter the registered handler synchronously to revoke after admission, before publication.
    const app = new Hono<WebEnv>();
    const cookieName = cookie.split("=")[0]!;
    const session = validateWebSession(db,parseCookieHeader(cookie)[cookieName],Date.now())!;
    app.use("*",async (c,next)=>{c.set("authSession",session);await next();});
    registerBudget(app,{config:{host},nowFn:Date.now,defaultPrincipalId:owner.principalId,cookieName,isWebClosing:()=>false});
    const request = (query="") => app.request("/api/usage/summary"+query,{headers:{cookie}});
    const scoped = request("?"+new URLSearchParams({runtimeEpoch,conversationId:history}));
    db.prepare("UPDATE scopes SET cancelled=1 WHERE scope_id=?").run(owner.scopeId);
    assert.equal((await scoped).status,404);
    const global = request();
    db.prepare("UPDATE sessions SET revoked_at=? WHERE token_digest=?").run(Date.now(),session.tokenDigest);
    assert.equal((await global).status,401);
    console.log("PASS snapshot, cancellation, late scope and session denial");
  } finally { await fixture.close(); }
} finally {
  await fake.stop();
  removeTestScratch(root,"aegis-usage-load-");
}
