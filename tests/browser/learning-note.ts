import assert from "node:assert/strict";
import { mkdtempSync,mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeModelServer } from "../fakes/client.ts";
import { openCognitiveFixture,router,tokens } from "../fakes/cognitive-fixture.ts";
import { launchReliableHeadlessBrowser } from "../support/cli-helpers.ts";
import { clickConsole } from "../support/browser-evidence.ts";
import { removeTestScratch } from "../support/scratch.ts";

const dir=mkdtempSync(join(tmpdir(),"study-browser-"));
const vault=join(dir,"vault");
mkdirSync(vault);
const fake=await startFakeModelServer(join(dir,"fake"));
try {
  const app=await openCognitiveFixture(join(dir,"data"),vault,fake.baseUrl);
  let browser:Awaited<ReturnType<typeof launchReliableHeadlessBrowser>>|undefined;
  try {
    const {origin,host}=app;
    let cookie="";
    async function post(path:string,body:object){
      const res=await fetch(origin+"/api/"+path,{method:"POST",headers:{origin,cookie,"content-type":"application/json"},body:JSON.stringify(body)});
      if (!cookie) cookie=res.headers.get("set-cookie")!.split(";")[0]!;
      assert.equal(res.status,200,path);return res.json();
    }
    await post("auth/login",{token:tokens.owner});
    const {projectId}=await post("projects/save",{action:"create",receipt:"study-new",name:"MySQL",goal:"学习"});
    const {conversationId}=await post("conversations",{slotName:"router"});
    const {sources}=await post("projects/search",{kind:"conversation",exactId:conversationId});
    await post("projects/save",{action:"link",receipt:"study-link",projectId,expectedRevision:1,
      source:{kind:"conversation",id:conversationId,version:sources[0].version}});
    browser=await launchReliableHeadlessBrowser();
    const page=browser.cdp;
    await page.send("Emulation.setDeviceMetricsOverride",{width:1280,height:860,deviceScaleFactor:1,mobile:false});
    const equals=cookie.indexOf("=");
    await page.send("Network.setCookie",{url:origin,name:cookie.slice(0,equals),value:cookie.slice(equals+1),httpOnly:true});
    await page.send("Page.navigate",{url:origin});
    await page.waitFor("!!document.querySelector('[data-nav-view=chat]')");
    await page.send("Page.addScriptToEvaluateOnNewDocument",{source:`
      window.studyTrace=[];
      for (const type of ['mousedown','mouseup','click']) document.addEventListener(type,e=>{
        if (e.target.closest?.('[data-study-note]')) window.studyTrace.push([type,e.target.tagName]);
      },true);
    `});
    const click=(s:string)=>clickConsole(page,s);
    const thread='[data-conversation-item="'+conversationId+'"]';
    await click(thread);
    await page.waitFor("!!document.querySelector('[data-chat-input]')");
    await page.send("Emulation.setDeviceMetricsOverride",{width:390,height:800,deviceScaleFactor:1,mobile:false});
    const drawer="[data-open-drawer=threads]";
    await click(drawer);
    await page.waitFor("document.querySelector('[data-recent-project]')?.innerText.includes('MySQL')");
    await click("[data-open-start]");
    await page.waitFor("!!document.querySelector('[data-start-mode]') && !document.querySelector('[data-mobile-drawer]')");
    await click("[data-start-mode] input[value=blank]");
    async function reopen() {
      await page.send("Page.navigate",{url:"about:blank"});
      await page.waitFor("location.href==='about:blank'");
      await page.send("Page.navigate",{url:origin});
    }
    await reopen();
    await page.waitFor("document.querySelector('.chat-welcome h2')?.innerText==='空白普通对话'");
    assert.equal(await page.evalJs("document.querySelectorAll('.chat-welcome [aria-label=我的项目]').length"),0);
    await click("[data-start-mode] input[value=home]");
    await click(drawer);
    await click(thread);
    await page.waitFor("!!document.querySelector('[data-chat-input]')");
    await reopen();
    await page.waitFor("!!document.querySelector('.chat-welcome [aria-label=我的项目]')");
    await click("[data-start-mode] input[value=resume]");
    await click(drawer);
    await click(thread);
    await page.waitFor("!!document.querySelector('[data-chat-input]')");
    await reopen();
    await page.waitFor("document.querySelector('[data-chat-project] summary')?.innerText.includes('MySQL')");
    assert.equal((await fake.stats()).totalPhysicalRequests,0);
    await page.send("Emulation.setDeviceMetricsOverride",{width:1280,height:860,deviceScaleFactor:1,mobile:false});
    console.log("PASS mobile drawer and three opening options, no automatic submissions");
    const submit=async(text:string,automatic=false)=>{
      await fake.queue({scripts:[{kind:"text",modelId:router,text:"收到"}]});
      await click("[data-chat-input]");
      await page.send("Input.insertText",{text});
      await click("[data-action=send-chat]");
      await page.waitFor("document.querySelector('[data-study-note]')?.innerText.includes(" + JSON.stringify(automatic?"已记录":"待确认") + ")",30000);
    };
    const latest=()=>host.govDb.prepare("SELECT body FROM project_entries WHERE project_id=? AND kind='next' ORDER BY version DESC").get(projectId)?.body;
    await submit("锁学完了，下次慢 SQL");
    assert.equal(latest(),undefined);
    await click("[data-study-note] button");
    await page.waitFor("document.querySelector('[data-study-note]')?.innerText.includes('已记录')");
    assert.equal(latest(),"慢 SQL");
    await submit("下一步改为主从复制");
    await click("[data-study-note] button");
    await page.waitFor("document.querySelector('[data-study-note]')?.innerText.includes('已记录')");
    assert.equal(latest(),"主从复制");
    await page.waitFor("['锁学完了，下次慢 SQL','下一步改为主从复制'].every(t=>document.querySelector('[data-study-history]')?.textContent.includes(t))");
    await reopen();
    await page.waitFor("document.querySelector('[data-study-note]')?.innerText.includes('撤销本次记录')");
    await click("[data-study-note] button");
    await page.waitFor("document.querySelector('[data-study-note]')?.innerText.includes('已撤销')");
    assert.equal(latest(),"慢 SQL");
    assert.equal((await fake.stats()).totalPhysicalRequests,2);
    await click("[data-chat-project] summary");
    await page.waitFor("!!document.querySelector('[data-study-progress]')");
    assert.equal(await page.evalJs("document.querySelectorAll('[data-learning] input:checked').length"),0);
    await click("[data-study-progress]");
    await click("[data-chat-project] summary");
    await submit("下一步改为主从复制",true);
    assert.equal(latest(),"主从复制");
    const persona=()=>host.govDb.prepare("SELECT content_text FROM agent_personas").get()?.content_text;
    await submit("以后用中文回答");
    assert.ok(!persona());
    await click("[data-chat-project] summary");
    await click("[data-study-preference]");
    await page.waitFor("document.querySelector('[data-study-preference]')?.checked");
    await click("[data-chat-project] summary");
    await submit("以后用中文回答",true);
    assert.equal(persona(),"以后用中文回答");
    await reopen();
    await page.waitFor("document.querySelector('[data-study-note]')?.innerText.includes('撤销本次记录')");
    assert.equal(await page.evalJs("document.querySelectorAll('[data-learning] input:checked').length"),0);
    await click("[data-study-note] button");
    await page.waitFor("document.querySelector('[data-study-note]')?.innerText.includes('已撤销')");
    assert.equal(persona(),"");
    assert.equal((await fake.stats()).totalPhysicalRequests,5);
    console.log("PASS confirmed learning, grouped entries, correction, reload and undo, two opt-ins, five user requests only");
  } catch(error) {
    console.error("study trace",await browser?.cdp.evalJs("window.studyTrace"));
    console.error("study receipts",app.host.govDb.prepare("SELECT revision,action FROM project_receipts WHERE receipt LIKE 'study:%' ORDER BY rowid").all());
    console.error(await browser?.cdp.evalJs("document.body.innerText.slice(-700)").catch(()=>"page unavailable"));
    throw error;
  } finally {await browser?.close();await app.close()}
} finally {await fake.stop()}
removeTestScratch(dir,"study-browser-");
