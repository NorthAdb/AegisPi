import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync,mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startWebServer } from "../../src/web/server.ts";
import { openCognitiveFixture } from "../fakes/cognitive-fixture.ts";
import { launchReliableHeadlessBrowser } from "../support/cli-helpers.ts";
import { removeTestScratch } from "../support/scratch.ts";

const root=mkdtempSync(join(tmpdir(),"aegis-desktop-"));
const data=join(root,"data"),vault=join(root,"vault");
mkdirSync(vault);
const fixture=await openCognitiveFixture(data,vault,"http://127.0.0.1:9/v1");
const {host}=fixture;
let url="",pin="",opens=0;
const token=randomBytes(32).toString("hex");
const web=await startWebServer({host,operatorSettings:fixture.operatorSettings,port:0,consoleToken:token,managedDesktop:{open:async(directory,target,key)=>{
  assert.equal(directory,data);url=target;pin=key;opens++;
}}});
const open=async (target=data)=>{
  const child=spawn(process.execPath,["scripts/open-desktop.ts",target,String(web.port)],{stdio:"pipe",windowsHide:true});
  child.stdin.end(token);
  const [code]=await once(child,"exit");
  return code;
};
const count=()=>Number(host.govDb.prepare("SELECT count(*) n FROM audit_events WHERE entity_type='desktop_session'").get()?.n);
let browser:Awaited<ReturnType<typeof launchReliableHeadlessBrowser>>|undefined;
try {
  assert.notEqual(await open(vault),0);
  assert.equal(opens,0);
  assert.equal(await open(),0);
  assert.equal(opens,1);
  assert.equal((await fetch(web.baseUrl+"/desktop")).status,404);
  browser=await launchReliableHeadlessBrowser(pin);
  const page=browser.cdp;
  const visit=async ()=>{
    await page.send("Page.navigate",{url:"about:blank"});
    await page.waitFor("location.href==='about:blank'");
    await page.send("Page.navigate",{url});
  };
  await visit();
  await page.waitFor("!!document.querySelector('input[type=password]')");
  assert.equal(count(),0);
  await page.evalJs("document.querySelector('input').focus()");
  await page.send("Input.insertText",{text:token});
  await page.evalJs("document.querySelector('button').click()");
  const entered=async()=>{
    await page.waitFor("location.pathname==='/' && document.readyState==='complete'");
    assert.equal(await page.evalJs("fetch('/api/auth/me').then(r=>r.status)"),200);
    assert.equal(await page.evalJs("document.cookie"),"");
  };
  await entered();
  assert.equal(count(),1);
  assert.equal(await page.evalJs("fetch('/api/auth/desktop/challenge',{method:'POST'}).then(r=>r.status)"),403);
  host.govDb.exec("UPDATE sessions SET expires_at=1");
  await visit();
  await page.waitFor("!!document.querySelector('[role=alert]')");
  assert.equal(count(),1);
  assert.equal(await open(),0);
  await visit();
  await entered();
  assert.equal(count(),2);
  const readiness=await page.evalJs("fetch('/api/operator-settings/readiness',{method:'POST'}).then(r=>r.json()).then(v=>[v.ok,v.desktop,v.directory,v.active])");
  assert.deepEqual(readiness,[true,"paired",data,true]);
  assert.equal(await page.evalJs("fetch('/api/auth/logout',{method:'POST'}).then(r=>r.status)"),200);
  assert.equal(await open(),0);
  await visit();
  await page.waitFor("!!document.querySelector('input[type=password]')");
  assert.equal(count(),2);
  await page.evalJs("document.querySelector('input').focus()");
  await page.send("Input.insertText",{text:token});
  await page.evalJs("document.querySelector('button').click()");
  await entered();
  assert.equal(count(),3);
  assert.equal(await page.evalJs("fetch('/api/auth/desktop/remove',{method:'POST'}).then(r=>r.status)"),200);
  assert.equal(await page.evalJs("fetch('/api/auth/me').then(r=>r.status)"),401);
  assert.equal(await open(),0);
  await visit();
  await page.waitFor("!!document.querySelector('input[type=password]')");
  assert.equal(count(),3);
  assert.equal(host.govDb.prepare("SELECT count(*) n FROM budget_reservations").get()?.n,0);
  console.log("PASS wrong root, private TLS, manual registration, replay rejection, expiry, device sign-in, logout lock, zero billing");
} catch (error) {
  console.error(await browser?.cdp.evalJs("location.pathname+' '+document.body.innerText.slice(0,160)").catch(()=>"no page"));
  throw error;
} finally {
  await browser?.close();
  await web.close();
  await fixture.close();
}
removeTestScratch(root,"aegis-desktop-");
