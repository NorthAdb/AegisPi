import assert from "node:assert/strict";
import { mkdirSync,mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeModelServer } from "../fakes/client.ts";
import { openCognitiveFixture,tokens } from "../fakes/cognitive-fixture.ts";
import { launchReliableHeadlessBrowser } from "../support/cli-helpers.ts";
import { clickConsole } from "../support/browser-evidence.ts";
import { removeTestScratch } from "../support/scratch.ts";

const dir=mkdtempSync(join(tmpdir(),"todo-tests-"));
const vault=join(dir,"vault");
mkdirSync(vault);
const fake=await startFakeModelServer(join(dir,"fake"));
try {
  const app=await openCognitiveFixture(join(dir,"data"),vault,fake.baseUrl);
  let browser:Awaited<ReturnType<typeof launchReliableHeadlessBrowser>>|undefined;
  try {
    const {origin,host:{govDb:db}}=app;
    let cookie="";
    async function post(path:string,body:object) {
      const res=await fetch(origin+"/api/"+path,{method:"POST",headers:{origin,cookie,"content-type":"application/json"},body:JSON.stringify(body)});
      if (!cookie) cookie=res.headers.get("set-cookie")!.split(";")[0]!;
      return res.status;
    }
    assert.equal(await post("auth/login",{token:tokens.owner}),200);
    browser=await launchReliableHeadlessBrowser();
    const page=browser.cdp;
    await page.send("Emulation.setDeviceMetricsOverride",{width:1280,height:860,deviceScaleFactor:1,mobile:false});
    await page.send("Emulation.setTimezoneOverride",{timezoneId:"America/New_York"});
    const equals=cookie.indexOf("=");
    await page.send("Network.setCookie",{url:origin,name:cookie.slice(0,equals),value:cookie.slice(equals+1),httpOnly:true});
    const section=".inbox-detail-article ";
    const click=(s:string)=>clickConsole(page,s);
    async function open() {
      await page.send("Page.navigate",{url:origin});
      await page.waitFor("!!document.querySelector('[data-nav-view=approvals]')");
      await click("[data-nav-view=approvals]");
      await page.waitFor("!!document.querySelector('[data-inbox-tab=todos]')");
      await click("[data-inbox-tab=todos]");
      await page.waitFor("document.querySelector('.inbox-detail-article [data-todo-zone]')?.innerText.includes('America/New_York')");
    }
    await open();
    const fill=(selector:string,value:string)=>page.evalJs(`(()=>{
      const element=document.querySelector(${JSON.stringify(section+selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,${JSON.stringify(value)});
      element.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    const todo=()=>db.prepare("SELECT * FROM personal_todos").get();
    const draft=()=>db.prepare("SELECT * FROM routine_drafts").get();
    const count=()=>db.prepare("SELECT count(*) n FROM routines").get()!.n;
    const initial=count();
    await fill("[data-todo-title-input]","每周日 16:30 整理账单");
    await fill("input[type=date]","2032-07-04");
    for (const bad of ["2032-03-14T02:30","2032-11-07T01:30"]) {
      await fill("input[type=datetime-local]",bad);
      await click(section+"[data-action=add-todo]");
      await page.waitFor("document.body.innerText.includes('在本地时区重复')");
      assert(!todo());
    }
    await fill("input[type=datetime-local]","2032-07-04T16:30");
    await click(section+"[data-action=add-todo]");
    await page.waitFor("!!document.querySelector('.inbox-detail-article [data-todo-row]')");
    const saved=todo()!;
    assert.equal(saved.due_at,Date.UTC(2032,6,4,4));
    assert.equal(saved.remind_at,Date.UTC(2032,6,4,20,30));
    const propose=async()=>{
      await click(section+"[data-action=draft-todo]");
      await page.waitFor("document.querySelector('.inbox-detail-article [data-routine-draft-card]')?.innerText.includes('America/New_York')");
    };
    await propose();
    const row=draft()!;
    assert.equal(row.state,"DRAFT");
    assert.equal(row.source_todo_id,saved.todo_id);
    assert.equal(row.schedule_kind,"weekly");
    assert.equal(count(),initial);
    const route="routine-drafts/"+row.draft_id;
    const args={expectedVersion:row.version,expectedPreviewHash:row.preview_hash};
    assert.equal(await post(route+"/cancel-todo",{...args,expectedVersion:0}),409);
    assert.equal(await post(route+"/cancel-todo",{...args,expectedPreviewHash:"stale"}),409);
    assert.deepEqual(draft(),row);
    await page.send("Page.navigate",{url:"about:blank"});
    await page.waitFor("location.href==='about:blank'");
    await open();
    await page.waitFor("!!document.querySelector('.inbox-detail-article [data-todo-row]')");
    await propose();
    assert.equal(db.prepare("SELECT count(*) n FROM routine_drafts").get()!.n,1);
    await click(section+"[data-action=cancel-todo-draft]");
    await page.waitFor("!!document.querySelector('.inbox-detail-article [data-cancelled-draft]')");
    assert.equal(draft()!.state,"CANCELLED");
    assert.equal(await post(route+"/confirm",args),409);
    assert.equal(await post(route+"/cancel-todo",args),409);
    assert.equal(count(),initial);
    assert.deepEqual(todo(),saved);
    assert.equal((await fake.stats()).totalPhysicalRequests,0);
    console.log("PASS local time, DST gap and fold, reload, stale cancellation, retained to-do, no schedule or model request");
  } finally {await browser?.close();await app.close()}
} finally {await fake.stop()}
removeTestScratch(dir,"todo-tests-");
