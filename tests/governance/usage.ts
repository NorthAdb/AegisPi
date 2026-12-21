import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";
import { spawnSync } from "node:child_process";
import { openGovernanceDb } from "../../src/governance/db.ts";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { reserveBudget, settleProviderUsage, formatChargeDay, DEFAULT_TIME_ZONE, type BudgetPurpose } from "../../src/governance/budget.ts";
import { summarizeUsage } from "../../src/governance/usage.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

// Exit without closing the WAL after committing a hold. Recovery must not
// infer dispatch or turn this reservation into an automatic retry.
const scratch = mkdtempSync(path.join(tmpdir(),"aegis-held-"));
try {
  const file = path.join(scratch,"isolated.sqlite");
  const crash = spawnSync(process.execPath,["--input-type=module","-e",`
    import { openGovernanceDb } from "./src/governance/db.ts";
    import { reserveBudget } from "./src/governance/budget.ts";
    const { db } = openGovernanceDb(process.argv[1]);
    db.exec("INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('e','fixture','ACTIVE');" +
      "INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES('s',1,1);" +
      "INSERT INTO conversation_scopes VALUES('e','1','s','owner',0)");
    reserveBudget(db,{requestId:"interrupted",runtimeEpoch:"e",conversationId:"1",ownerTaskId:"worker",
      purpose:"worker",now:1,upperMu:1,binding:{}});
    process.exit(71);
  `,file],{encoding:"utf8"});
  assert.equal(crash.status,71,crash.stderr);
  const { db } = openGovernanceDb(file);
  try {
    const { lifetime } = summarizeUsage(db,"owner","","");
    assert.deepEqual([lifetime.known,lifetime.sentUnknown,lifetime.pending],[0,0,1]);
  } finally { db.close(); }
} finally { await rmDirWithRetry(scratch); }

for (const trustProfile of ["standard","strict"] as const) {
  const dataDir = mkdtempSync(path.join(tmpdir(),"aegis-usage-http-"));
  const token = "SYNTHETIC_USAGE_TEST_CREDENTIAL", observer = "SYNTHETIC_USAGE_OBSERVER_TOKEN";
  const now = Date.UTC(2026,3,1,15,59,59);
  const zone = DEFAULT_TIME_ZONE;
  const host = await AegisHostRuntime.start({ dataDir, vault: new HostCredentialVault(), modelSlots: [],
    vaultWorkspace: createVaultWorkspace({dataDir,owner:{principalId:"owner",scopeId:"scope:default"},
      legacyRoot:()=>undefined,preferences:()=>({trustProfile,vaultRoot:null})}),
    egressPolicy: { stage: 3 }, fetchImpl: async () => { throw new Error("unexpected request"); },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" } });
  const db = host.govDb, epoch = host.runtimeEpoch;
  const web = await startWebServer({ host, uiMode:"stage2", port:0, consoleToken:token, consoleTokens:{ observer }, now:()=>now });
  try {
    const origin = web.baseUrl;
    async function login(secret: string) {
      const res = await fetch(origin+"/api/auth/login",{ method:"POST", headers:{origin,"content-type":"application/json"},
        body:JSON.stringify({token:secret}) });
      assert.equal(res.status,200);
      return res.headers.get("set-cookie")!.split(";")[0]!;
    }
    const cookie = await login(token), other = await login(observer);
    const get = (suffix = "", auth = cookie) => fetch(origin+"/api/usage/summary"+suffix,{headers:{cookie:auth}});
    const query = "?"+new URLSearchParams({runtimeEpoch:epoch, conversationId:"51"});
    assert.equal((await get("","")).status,401);
    assert.equal((await get("?principalId=owner")).status,400);
    assert.equal((await (await get()).json()).current,null);
    db.exec("INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('old','old','RETIRED')");
    const scope = "scope:default";
    for (const [e,id] of [[epoch,"51"],[epoch,"52"],[epoch,"53"],["old","51"]] as const)
      db.prepare("INSERT INTO conversation_scopes VALUES(?,?,?,'owner',0)").run(e,id,scope);
    db.prepare("INSERT INTO worker_execution_roots VALUES(?,'52','51','task',0)").run(epoch);
    db.prepare(`INSERT INTO background_worker_bindings(runtime_epoch,task_id,parent_conversation_id,child_conversation_id,
      principal_id,scope_id,owner_task_id,input_request_id,report_request_id,status)
      VALUES(?,'bg','52','53','owner',?,'bg','input','report','RUNNING')`).run(epoch,scope);
    function record(requestId: string, ownerTaskId: string, input: number, conversationId="51",
        runtimeEpoch=epoch, purpose: BudgetPurpose="router", at=now, tz=zone) {
      reserveBudget(db,{requestId,ownerTaskId,runtimeEpoch,conversationId,purpose,upperMu:10,now:at,zone:tz,binding:{},
        defaultTaskLimitMu:10000,defaultDayLimitMu:10000});
      if (input) settleProviderUsage(db,{requestId,actualMu:1,now:at+5000,eventKey:"usage:"+requestId,
        evidenceRef:"fixture",usage:{input,output:0,cacheRead:0,cacheWrite:0}});
    }
    for (const [pool,n] of [["prod",10],["summary",20],["shadow",30]] as const) {
      db.prepare("INSERT INTO budget_pool_bindings VALUES(?,?,'owner',?,?)").run(epoch,pool,scope,pool);
      record(pool,pool,n,"51",epoch,pool==="summary"?"summary":"router");
      assert.throws(()=>reserveBudget(db,{requestId:"deny"+pool,ownerTaskId:pool,runtimeEpoch:epoch,
        conversationId:"51",purpose:"router",upperMu:10001,now,binding:{}}),/Insufficient task budget/);
      db.prepare("INSERT INTO budget_pool_bindings VALUES(?,?,'owner',?,?)").run(epoch,"fresh-"+pool,scope,pool);
      assert.throws(()=>reserveBudget(db,{requestId:"day-deny-"+pool,ownerTaskId:"fresh-"+pool,runtimeEpoch:epoch,
        conversationId:"51",purpose:"router",upperMu:10000,now,binding:{}}),/Insufficient day budget/);
    }
    const res = await get(query);
    assert.match(res.headers.get("cache-control")!,/no-store/);
    const initial = await res.json();
    assert.deepEqual(initial.today.pools,{prod:10,summary:20,shadow:30});
    assert.equal(initial.today.total,60);
    const money = await (await fetch(origin+"/api/budget/summary",{headers:{cookie}})).json();
    assert.equal(money.totals.accountedTokens,10);
    assert.equal(money.totals.settledMu,1);
    assert.equal((await get(query,other)).status,404);
    assert.equal((await (await get("",other)).json()).lifetime.known,0);
    for (let i=0;i<101;i++) record("r"+i,"task",1);
    record("prior","old",7,"51","old");
    record("worker","worker",2,"52",epoch,"worker");
    record("bg","bg",3,"53",epoch,"worker");
    record("independent","cognitive:unit",4);
    record("midnight","new",5,"51",epoch,"router",now+5000);
    record("tz","other-zone",6,"51",epoch,"router",now,"UTC");
    record("unknown","no-owner",999,"unknown");
    db.prepare("INSERT INTO budget_pool_bindings VALUES(?,'conflict','observer',?,'prod')").run(epoch,scope);
    record("mismatch","conflict",999);
    assert.equal((await (await get("",other)).json()).lifetime.known,0);
    record("gap","pending",0);
    record("receipt","reply",0);
    record("partial","partial",15);
    record("unsafe","invalid",15);
    db.exec(`UPDATE budget_reservations SET input_tokens=9007199254740992 WHERE request_id='unsafe';
      UPDATE budget_reservations SET send_evidence='response' WHERE request_id='receipt';
      UPDATE budget_reservations SET output_tokens=NULL WHERE request_id='partial';
      UPDATE budget_reservations SET usage_kind=NULL,principal_id=NULL,scope_id=NULL,root_conversation_id=NULL
        WHERE request_id IN ('prior','worker','bg');
      UPDATE budget_reservations SET owner_task_id='research:fixture' WHERE request_id='independent';
      UPDATE budget_reservations SET usage_kind=NULL,principal_id=NULL,scope_id=NULL WHERE request_id='independent'`);
    db.prepare("INSERT INTO budget_pool_bindings VALUES(?,'dreaming:fixture','owner',?,'summary')").run(epoch,scope);
    reserveBudget(db,{requestId:"local",runtimeEpoch:epoch,ownerTaskId:"dreaming:fixture",conversationId:"dreaming:fixture",
      purpose:"summary",now,upperMu:1,binding:{operation:"deterministic_dreaming"},localOperation:"deterministic_dreaming"});
    db.exec(`UPDATE budget_reservations SET binding_json='{"operation":9007199254740992}' WHERE request_id='prior'`);
    const response = await get(query);
    assert.equal(response.status,200);
    const summary = await response.json();
    assert.equal(summary.current.total,177);
    assert.equal(summary.today.total,177);
    assert.equal(summary.lifetime.total,188);
    assert.equal(summary.lifetime.independent,1);
    assert.equal(summary.lifetime.pending,3);
    assert.equal(summary.lifetime.sentUnknown,1);
    assert.equal(summary.lifetime.local,1);
    db.exec("UPDATE budget_reservations SET usage_kind=NULL,principal_id=NULL,scope_id=NULL WHERE request_id='local'");
    assert.equal(summarizeUsage(db,"owner",formatChargeDay(now+5000,zone),zone).today.total,5);
    assert.equal(summarizeUsage(db,"owner",formatChargeDay(now,zone),zone).today.local,1);
    record("sum-overflow","invalid",1);
    db.exec("UPDATE budget_reservations SET input_tokens=9007199254740991,output_tokens=1 WHERE request_id='sum-overflow'");
    const malformed = await (await get(query)).json();
    for (const key of ["current","today","lifetime"]) {
      assert.deepEqual(malformed[key],{...summary[key],pending:summary[key].pending+1});
    }
    db.exec("UPDATE budget_reservations SET send_evidence='response' WHERE request_id='sum-overflow'");
    const evidenced = await (await get(query)).json();
    assert.deepEqual(evidenced.lifetime,{...summary.lifetime,sentUnknown:summary.lifetime.sentUnknown+1});
    db.exec("UPDATE budget_reservations SET output_tokens=0 WHERE request_id='sum-overflow'");
    const overflow = await get(query);
    assert.equal(overflow.status,422);
    assert.deepEqual(await overflow.json(),{ok:false,error:"usage_total_overflow"});
    db.prepare("UPDATE scopes SET cancelled=1 WHERE scope_id=?").run(scope);
    assert.equal((await get(query)).status,404);
    console.log(trustProfile,"PASS three pools 60 / legacy 10, current 177, lifetime 188, gaps, epochs, scopes");
  } finally {
    await web.close();
    await host.close();
    await rmDirWithRetry(dataDir);
  }
}
