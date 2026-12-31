import { execFileSync } from "node:child_process";
import { prepareProject, withPresence, pageHeaders } from "./prepare.ts";
import assert from "node:assert/strict";
import { existsSync, readdirSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, openCognitiveFixture, owner, router, tokens } from "../../tests/fakes/cognitive-fixture.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";

import { projectSources } from "../../src/runtime/project-sources.ts";
import { directoryPin, managedRecord } from "../../src/governance/managed-directory.ts";
import { currentLocalSubmission } from "../../src/runtime/foreground/lease.ts";

const dir = mkdtempSync(join(tmpdir(),"m6-host-"));
// The history test owns a fresh wrapping key. Never use personal Linux credentials.
delete process.env.AEGISPI_MASTER_KEY;
process.env.XDG_CONFIG_HOME=join(dir,"config");
const imeOnly=process.argv.includes("--ime-only");
const sleepOnly=process.argv.includes("--sleep-only");
const handsOn=process.argv.includes("--hands-on") || sleepOnly || imeOnly;
// Keep interrupted manual fixtures outside the candidate checkout.
const root = realpathSync.native(mkdtempSync(resolve(handsOn?"..":".","aegis-repair-")));
const vault = join(dir,"vault");
mkdirSync(vault);
writeFileSync(join(root,"sum.cjs"),"module.exports = n => n > 100 ? n - 1 : n;");
const task ='找出金额计算错误，修复后重新验证，保留原测试。';
const long = process.argv.includes("--long");
const pages = Array.from({length:30},(_,i)=>["read",{path:"notes.txt",offset:i+1,limit:1}] as const);
if (long) writeFileSync(join(root,"notes.txt"),pages.map((_,i)=>"evidence-"+(i+1)).join("\n"));
const markers = ["M6_PRIVATE_7a32","TAIL_58f0c9"];
const pathHint = "Project-relative file path";
const invalidHints = ["relative or absolute","overwrites if it does","Images are sent as attachments"];
writeFileSync(join(root,"noise.cjs"),markers.map(marker=>"process.stderr.write("+JSON.stringify(marker)+");").join(""));
const noise = "require('./noise.cjs');";
const originalTest=noise+"require('node:test')('amount',()=>require('node:assert/strict').equal(require('./sum.cjs')(100),99));";
writeFileSync(join(root,"amount.test.cjs"),originalTest);
const fake = await startFakeModelServer(join(dir,"fake"));
try {
  const open = ()=>openCognitiveFixture(join(dir,"data"),vault,fake.baseUrl);
  let app = await open();
  try {
    const {host} = app;
    const db = host.govDb;
    let cookie = "";
    async function post(endpoint:string,body:object,status=200,extra={}) {
      const {origin} = app;
      const res = await fetch(origin+"/api/"+endpoint,{method:"POST",
        headers:{origin,cookie,...extra,"content-type":"application/json"},body:JSON.stringify(body)});
      if (!cookie) cookie = res.headers.get("set-cookie")!.split(";")[0]!;
      const data = await res.json();
      assert.equal(res.status,status,endpoint+JSON.stringify(data));
      return data;
    }
    await post("auth/login",{token:tokens.owner});

    const { projectId, conv, conversationId, runtimeEpoch, id, can, names, chatKey, selection, allow } = await prepareProject(host, root, post);
    const store = createProjectStore(db,()=>true,projectSources(host,owner));
    const minimize=process.argv.includes("--minimize");
    const switchApp=process.argv.includes("--switch-app");
    if(handsOn) {
      assert.equal(process.platform,"win32");
      assert.equal([imeOnly,sleepOnly,process.argv.includes("--hands-on")].filter(Boolean).length,1);
      console.log("MANUAL 正在打开隔离浏览器，请等待蓝色提示。");
    }
    const browser = minimize || switchApp || handsOn ? await (await import("../../tests/support/cli-helpers.ts")).launchWindowBrowser() :
      process.argv.includes("--browser") ? await (await import("../../tests/support/cli-helpers.ts")).launchReliableHeadlessBrowser() : undefined;
    manualRun: try {
    if(handsOn && browser) {
      // CDP visibility alone also passes for a browser started with SW_HIDE.
      const pid=browser.child.pid;
      assert(pid);
      const visible=execFileSync(join(process.env.SystemRoot!,"System32/WindowsPowerShell/v1.0/powershell.exe"),
        ["-NoProfile","-NonInteractive","-Command",
          "$p=Get-Process -Id "+pid+"; for($i=0;$i -lt 40;$i++){ $p.Refresh(); "+
          "if($p.MainWindowHandle -ne 0){'visible';break}; Start-Sleep -Milliseconds 100 }"],
        {windowsHide:true,timeout:10000,encoding:"utf8"});
      if(visible.trim()!=="visible") throw Error("Windows browser window not visible");
      console.log("MANUAL Windows 已检测到独立浏览器窗口。若被遮挡，请用 Alt+Tab 切到测试浏览器。");
    }
    const history=(action:string,selected?:string,status=200)=>post("projects/context",{conversationId,runtimeEpoch,
      selection:{mode:"directoryHistory",projectId,revision:store.get(owner,projectId).revision,action,selected}},status);
    if (!browser) {
      for (const action of ["enable","list","read"]) await history(action,undefined,409);
      for (const action of ["status","disable","clear"]) {
        const {directory}=await history(action);
        assert(!directory.status.enabled && !directory.detail);
        assert.deepEqual(directory.items,[]);
      }
      await post("projects/context",{conversationId,runtimeEpoch,selection:{...allow,acceptAccountRisk:true}});
      assert(!(await history("list")).directory.status.enabled);
      assert((await history("enable")).directory.status.enabled);
      const count=(await fake.stats()).totalPhysicalRequests;
      await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"without-proof",content:"test"},409);
      assert.equal(db.prepare("SELECT count(*) n FROM chat_commands WHERE chat_key='without-proof'").get()?.n,0);
      assert.equal((await fake.stats()).totalPhysicalRequests,count);
      await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"invalid",content:"test",attachmentIds:[]},400);
      assert.equal(db.prepare("SELECT count(*) n FROM chat_commands WHERE chat_key='invalid'").get()?.n,0);
    }
    assert(!can("read"));
    const calls = [...(long ? pages.slice(0,12) : []),["shell",{command:"node --test --test-reporter=tap amount.test.cjs",verification:true}],["read",{path:"amount.test.cjs"}],["read",{path:"sum.cjs"}],
      ["edit",{path:"sum.cjs",edits:[{oldText:"n > 100",newText:"n >= 100"}]}],["shell",{command:"node --test --test-reporter=tap amount.test.cjs",verification:true}]] as const;
    const stream = await fetch(app.origin+"/api/conversations/"+conversationId+"/events",{headers:{cookie}});
    assert.equal(stream.status,200);
    const reader = stream.body!.getReader();
    const frames:Uint8Array[] = [];
    const collect = (async()=>{
      for (;;) {
        const {done,value} = await reader.read();
        if (done) return;
        frames.push(value);
      }
    })();
    try {
    await fake.queue({watchMarkers:[...markers,pathHint,...invalidHints],scripts:[...calls.map(([name,args],i)=>({kind:"tool_call" as const,modelId:router,
      toolCall:{name,id:"call"+i,arguments:JSON.parse(JSON.stringify(args))}})),{kind:"text",modelId:router,text:"end"}]});
    if (browser) {
      const {clickConsole,watchConsole,captureConsole} = await import("../../tests/support/browser-evidence.ts");
      const page = browser.cdp;
      await watchConsole(page);
      const {origin} = app;
      const equals = cookie.indexOf("=");
      await page.send("Emulation.setDeviceMetricsOverride",{width:1280,height:860,deviceScaleFactor:1,mobile:false});
      await page.send("Network.setCookie",{url:origin,name:cookie.slice(0,equals),value:cookie.slice(equals+1),httpOnly:true});
      await page.send("Page.navigate",{url:origin});
      await page.waitFor("!!document.querySelector('[data-nav-view=chat]')");
      if (!await page.evalJs("document.querySelector('[data-chat-input]')!==null"))
        await clickConsole(page,"[data-nav-view=chat]");
      await clickConsole(page,'[data-conversation-item="'+conversationId+'"]');
      await clickConsole(page,"[data-chat-input]");
      if(imeOnly || process.argv.includes("--hands-on")) {
        await page.send("Page.bringToFront");
        const sent=await fake.stats();
        const commands=()=>db.prepare("SELECT count(*) n FROM chat_commands").get()!.n;
        const before=commands();
        await page.evalJs(`(()=>{
          const input=document.querySelector('[data-chat-input]');
          const tip=document.createElement('aside');
          tip.popover='manual';
          tip.style='position:fixed;inset:8px auto auto 5%;margin:0;padding:16px;background:#10233b;color:white';
          tip.id='manual-check';
          tip.textContent='请用系统中文输入法在聊天框输入「学习」，用空格选词，不要发送。';
          document.body.append(tip);
          tip.showPopover();
          let matched=false;
          input.addEventListener('compositionstart',e=>{
            if(!e.isTrusted)return;
            matched=false;
            tip.dataset.started='1';tip.dataset.composed='0';
            tip.textContent='已检测到输入法，请用空格选「学习」。';
          });
          input.addEventListener('compositionend',e=>{
            // Edge can finish an IME edit with an untrusted compositionend.
            // Require the trusted composing input itself to establish the value.
            if(!tip.dataset.started)return;
            delete tip.dataset.started;
            const ok=matched && e.data==='学习' && input.value==='学习';
            tip.dataset.composed=ok?'1':'0';
            tip.textContent=ok?'已识别「学习」，正在检查有无误发送。':'请清空后重新打 xuexi，空格选「学习」。';
          });
          input.addEventListener('input',e=>{
            if(tip.dataset.started)matched=e.isTrusted && e.isComposing &&
              e.inputType==='insertCompositionText' && input.value==='学习';
            if(!e.isTrusted || input.value!=='学习' || e.inputType==='insertFromPaste')tip.dataset.composed='0';
            if(!tip.dataset.started && tip.dataset.composed!=='1')
              tip.textContent='请清空后用中文输入法打 xuexi，空格选「学习」，请勿粘贴。';
          });
          input.focus();
        })()`);
        console.log("MANUAL 请在带蓝色提示的测试窗口输入「学习」，请勿按回车。");
        await page.waitFor("document.querySelector('#manual-check')?.dataset.composed==='1' && document.querySelector('[data-chat-input]')?.value==='学习'",120000);
        await new Promise(resolve=>setTimeout(resolve,800));
        assert(await page.evalJs("document.querySelector('[data-chat-input]')?.value==='学习'"));
        assert.equal(commands(),before);
        assert.equal((await fake.stats()).totalPhysicalRequests,sent.totalPhysicalRequests);
        await page.evalJs("document.querySelector('#manual-check').remove();document.querySelector('[data-chat-input]').select()");
        console.log("PASS human IME composition, no admission or request");
        if(imeOnly) break manualRun;
      }
      if(handsOn) console.log("MANUAL 正在自动准备睡眠测试，约一分钟。请等出现睡眠提示后再操作。");
      await page.send("Input.insertText",{text:task});
      await clickConsole(page,"[data-chat-project] summary");
      const panel = "[data-managed-files]";
      await clickConsole(page,panel+" summary");
      await clickConsole(page,panel+" [data-file-history] summary");
      await page.waitFor("document.querySelector('[data-file-history]')?.innerText.includes('全实例已关闭')");
      assert(!await page.evalJs("!!document.querySelector('[data-file-history] [data-history-toggle], [data-file-history] pre')"));
      await clickConsole(page,panel+" [data-file-history] summary");
      await page.waitFor("!document.querySelector('[data-file-history] button')");
      await clickConsole(page,panel+" input");
      await page.send("Input.insertText",{text:root});
      assert.equal(await page.evalJs("document.querySelector('[data-managed-files] select').value"),"");
      await page.evalJs("(()=>{const s=document.querySelector('[data-managed-files] select');s.value='once';s.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await clickConsole(page,panel+" [data-files-choice]");
      await clickConsole(page,panel+" [data-results-choice]");
      await page.send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await clickConsole(page,panel+" button");
      await page.waitFor("document.body?.innerText.includes('联网、花费或发布')");
      await page.evalJs("document.querySelector('[data-managed-files] button').scrollIntoView({block:'center'})");
      console.log("evidence",dir,await captureConsole(page,dir,"narrow-grant"));
      await clickConsole(page,panel+" button");
      await page.waitFor("document.querySelector('[data-managed-files] summary')?.innerText.includes('可信本机')");
      await page.send("Emulation.setDeviceMetricsOverride",{width:1280,height:860,deviceScaleFactor:1,mobile:false});
      assert((await history("enable")).directory.status.enabled);
      assert.equal(await page.evalJs("document.querySelector('[data-chat-input]')?.value==="+JSON.stringify(task)),true);
      if (await page.evalJs("document.querySelector('[data-chat-project]')?.open")) await clickConsole(page,"[data-chat-project] summary");
      assert.equal(await page.evalJs("document.querySelector('[data-chat-input]')?.value"),task);
      await page.waitFor("!!document.querySelector('[data-local-binding]') && document.body.innerText.includes('可信本机 · 仅原页任务')");
      await clickConsole(page,"[data-action=send-chat]");
      await eventually(async()=>names.every(can),15000);
      await page.waitFor("document.querySelector('[data-managed-files]')?.textContent.includes('测试报告通过 1')",60000);
      await conv.waitForIdle(ctx);
    } else await withPresence(post,conversationId,runtimeEpoch,chatKey,task,async()=>{
      assert(names.every(can));
      await conv.waitForIdle(ctx);
    });
    } finally { await reader.cancel(); await collect; }
    const events = Buffer.concat(frames);
    assert(events.includes("data:"));
    const records = (await fake.stats()).records;
    assert.equal(records.length,calls.length+1);
    assert.equal(records[0]!.markerHits?.[pathHint],3);
    for (const hint of invalidHints) assert(!records[0]!.markerHits?.[hint]);
    const data = join(dir,"data");
    const files = readdirSync(data).filter(file=>/\.sqlite(-wal)?$/.test(file));
    for (const name of ["pi-durable","aegis-gov"]) for (const suffix of [".sqlite",".sqlite-wal"])
      assert(files.includes(name+suffix),files.join(","));
    for (const marker of markers) {
      assert(!events.includes(marker));
      assert(records.every(record=>!record.markerHits?.[marker]));
      for (const file of files) assert(!readFileSync(join(data,file)).includes(marker),file);
    }
    console.log("checked",events.length,records.length,files);
    await eventually(async()=>names.every(n=>!can(n)),15000);
    for (const other of ["workspace_read_file","workspace_write_managed","managed_read","codemode","run_worker","bash"])
      assert(!can(other),other);
    const results = (await conv.context(ctx)).messages.filter(m=>m.role==="toolResult");
    const outputs = results.map(r=>r.content.flatMap(p=>p.type==="text"?[p.text]:[]).join(""));
    console.log(outputs);
    assert.deepEqual(results.map(r=>r.toolName),calls.map(c=>c[0]));
    assert.deepEqual(results.filter(r=>r.isError),[results.at(-5)]);
    if (long) for (let i=0;i<12;i++) assert(outputs[i]!.includes("evidence-"+(i+1)));
    const failure=JSON.parse(outputs.at(-5)!);
    assert.equal(failure.code,1);
    assert.equal(failure.tap.failed,1);
    assert.equal(failure.tap.assertion.expected,99);
    assert.equal(failure.tap.assertion.actual,100);
    const report=JSON.parse(outputs.at(-1)!);
    assert.equal(report.code,0);
    assert.equal(report.tap.passed,1);
    assert.equal(report.tap.tests,1);
    assert.equal(readFileSync(join(root,"amount.test.cjs"),"utf8"),originalTest);
    const values=execFileSync(process.execPath,["-e","console.log(JSON.stringify([0,99,100,101].map(require('./sum.cjs'))))"],
      {cwd:root,encoding:"utf8",env:{}});
    assert.deepEqual(JSON.parse(values),[0,99,99,100]);
    assert.equal(readFileSync(join(root,"sum.cjs"),"utf8"),"module.exports = n => n >= 100 ? n - 1 : n;");
    const originalKey=String(db.prepare("SELECT chat_key FROM chat_commands WHERE conversation_id=? AND status='ADMITTED'").get(conversationId)?.chat_key);
    const facts=()=>post("conversations/"+conversationId+"/facts",{runtimeEpoch,chatKey:originalKey,files:true});
    const summary=(await facts()).files;
    const change=summary?.rows.find((r:{path:string})=>r.path==="sum.cjs");
    assert(change?.start && change.end && change.start!==change.end && change.end===change.current);
    assert.deepEqual(change.segments,[{from:change.start,to:change.end,count:1}]);
    assert.equal(change.changedSince,false);
    assert.deepEqual((await facts()).files,summary);
    if (!browser) {
      for (const mode of ["directoryUndo","directorySave"]) {
        for(let attempt=0;attempt<2;attempt++) await post("projects/context",{conversationId,runtimeEpoch,
          selection:{mode,projectId,revision:store.get(owner,projectId).revision,path:"sum.cjs",confirmed:true}},409);
        assert.equal(readFileSync(join(root,"sum.cjs"),"utf8"),"module.exports = n => n >= 100 ? n - 1 : n;");
        assert.deepEqual((await facts()).files,summary);
        assert.equal((await fake.stats()).records.length,records.length);
      }
      const changes=(await history("list")).directory.items;
      assert.equal(changes.length,1);
      const detail=(await history("read",changes[0].version)).directory.detail;
      assert.equal(detail.before,"module.exports = n => n > 100 ? n - 1 : n;");
      assert.equal(detail.after,readFileSync(join(root,"sum.cjs"),"utf8"));
      assert(!(await history("disable")).directory.status.enabled);
      assert.equal((await history("clear")).directory.status.used,0);
      assert.deepEqual((await facts()).files,summary);
      console.log("PASS encrypted edit, disabled, cleared, task evidence intact");
      const original=readFileSync(join(root,"sum.cjs"));
      writeFileSync(join(root,"sum.cjs"),"// external");
      const changed=(await facts()).files.rows.find((r:{path:string})=>r.path==="sum.cjs");
      assert(changed.changedSince && changed.end===change.end && changed.current!==change.end);
      writeFileSync(join(root,"sum.cjs"),original);
      const restored=(await facts()).files.rows.find((r:{path:string})=>r.path==="sum.cjs");
      assert(restored.changedSince && restored.current===change.end);
    }
    if (browser) {
      const page=browser.cdp;
      const {clickConsole}=await import("../../tests/support/browser-evidence.ts");
      await clickConsole(page,"[data-task-facts] summary");
      await page.waitFor("document.querySelector('[data-task-facts] [data-task-files]')?.innerText.includes('sum.cjs')");
      const text=await page.evalJs("document.querySelector('[data-task-facts] [data-task-files]').textContent");
      await clickConsole(page,"[data-task-facts] summary");
      await clickConsole(page,"[data-chat-project] summary");
      await page.evalJs("document.querySelector('[data-file-history]').open=true");
      await page.waitFor("!!document.querySelector('[data-file-history] button.block')");
      await page.evalJs("document.querySelector('[data-file-history] button.block').click()");
      await page.waitFor("document.querySelector('[data-file-history] pre')?.textContent.includes('n >= 100')");
      await page.evalJs("document.querySelector('[data-file-history]').open=false");
      await page.waitFor("!document.querySelector('[data-file-history] pre')");
      assert(!(await history("disable")).directory.status.enabled);
      await page.evalJs("document.querySelector('[data-recent-task]').open=true");
      await page.waitFor("document.querySelector('[data-recent-task] [data-task-files]')?.textContent.includes('sum.cjs')");
      assert.equal(await page.evalJs("document.querySelector('[data-recent-task] [data-task-files]').textContent"),text);
      await clickConsole(page,"[data-chat-project] summary");
    }
    console.log("PASS task baseline, verified edit, end, current and read-only refresh");
    await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"other",content:"again"},409);
    if (browser) {
      const {clickConsole} = await import("../../tests/support/browser-evidence.ts");
      const page = browser.cdp;
      await clickConsole(page,"[data-chat-input]");
      await page.send("Input.insertText",{text:"analysis draft"});
      if (!await page.evalJs("document.querySelector('[data-chat-project]')?.open"))
        await clickConsole(page,"[data-chat-project] summary");
      await clickConsole(page,"[data-action=new-analysis]");
      await page.waitFor("document.body?.innerText.includes('仅分析 · 限已授权读取') && document.querySelector('[data-chat-input]')?.value==='analysis draft'");
      await page.send("Page.reload");
      await page.waitFor("document.body?.innerText.includes('仅分析 · 限已授权读取') && document.querySelector('[data-chat-input]')?.value==='analysis draft'");
      assert.equal((await fake.stats()).totalPhysicalRequests,records.length);
      const next = db.prepare("SELECT source_id FROM project_sources WHERE kind='conversation' AND project_id=? AND source_id<>?")
        .get(projectId,conversationId);
      assert(next && !host.canUseTool(String(next.source_id),"read") && !host.canUseTool(String(next.source_id),"shell"));
    }
    const next = await host.createManagedConversation();
    const second = String(next.id);
    const source = (await post("projects/search",{kind:"conversation",exactId:second})).sources[0];
    const {revision} = await post("projects/save",{action:"link",receipt:"next",projectId,expectedRevision:store.get(owner,projectId).revision,
      source:{kind:"conversation",id:second,version:source.version}});
    if (!browser) assert.equal(revision,4);
    const select = {...selection,revision,trust:"remember",results:false};
    const context = (selection:object)=>post("projects/context",{conversationId:second,runtimeEpoch,selection});
    const {directory:remember} = await context({...select,mode:"directoryPreview"});
    await context({...select,mode:"directoryAllow",read:true,disclose:true,acceptAccountRisk:true,
      fingerprint:remember.fingerprint});
    const one = directoryPin(managedRecord(db,runtimeEpoch,conversationId)!);
    const two = directoryPin(managedRecord(db,runtimeEpoch,second)!);
    assert.deepEqual(one.binding,two.binding);
    assert.notEqual(one.read,two.read);
    assert.notEqual(one.local!.delegate,two.local!.delegate);
    if (long || browser) writeFileSync(join(root,"blocked.test.cjs"),"require('node:fs').writeFileSync('unexpected-launch','1');");
    const holdTest = (cut:string)=>fake.queue({clear:true,scripts:[
      {kind:"tool_call",modelId:router,holdBarrierKey:cut,holdUntilRelease:true,
        toolCall:{name:"shell",id:cut,arguments:{verification:false,command:"node --test --test-reporter=tap blocked.test.cjs"}}},
      {kind:"text",modelId:router,text:"blocked"}]});
    const noLaunch = () => {
      assert(!existsSync(join(root,"unexpected-launch")));
      assert.equal(app.host.govDb.prepare("SELECT count(*) n FROM project_receipts WHERE action<>'local_file_verified' AND receipt GLOB 'local/*'").get()!.n,2);
    };
    if (browser) {
      const { MinimalCdpClient,launchReliableHeadlessBrowser } = await import("../../tests/support/cli-helpers.ts");
      const { clickConsole } = await import("../../tests/support/browser-evidence.ts");
      const endpoint = "http://127.0.0.1:"+browser.debugPort+"/json";
      async function startTab(cut:string,remote=endpoint) {
        const target = await (await fetch(remote+"/new?about:blank",{method:"PUT"})).json();
        const tab = await MinimalCdpClient.connect(target.webSocketDebuggerUrl);
        await holdTest(cut);
        await tab.send("Emulation.setDeviceMetricsOverride",{width:1280,height:860,deviceScaleFactor:1,mobile:false});
        await tab.send("Page.navigate",{url:app.origin});
        await tab.waitFor("!!document.querySelector('[data-nav-view=chat]')");
        await tab.send("Page.bringToFront");
        const item = '[data-conversation-item="'+second+'"]';
        const selected = `document.querySelector(${JSON.stringify(item)})?.getAttribute('aria-current')==='true'`;
        // A new tab may already have restored this conversation. Keep navigation
        // distinct from the single submission and the subsequent fault injection.
        await tab.waitFor("document.visibilityState==='visible' && navigator.onLine && document.readyState==='complete'");
        await tab.waitFor(`!!document.querySelector(${JSON.stringify(item)})`);
        if (!await tab.evalJs(selected)) await clickConsole(tab,item);
        await tab.waitFor(selected);
        console.log("PASS selected fault target",cut);
        await tab.waitFor("document.querySelector('[data-managed-files] summary')?.textContent.includes('可信本机')");
        assert.equal(await tab.evalJs(selected),true);
        assert.equal(await tab.evalJs("document.visibilityState"),"visible");
        await clickConsole(tab,"[data-chat-input]");
        await tab.send("Input.insertText",{text:cut==="close-tab"?"check after close":"check after "+cut});
        await clickConsole(tab,"[data-action=send-chat]");
        assert((await fake.waitBarrier(cut,10000)).arrived);
        return {tab,target};
      }
      const page = browser.cdp;
      if(!sleepOnly) {
      const {tab,target}=await startTab("close-tab");
      try {
        const admitted = db.prepare("SELECT chat_key,submission_id FROM chat_commands WHERE conversation_id=? AND status='ADMITTED'").all(second);
        assert.equal(admitted.length,1);
        const count = (await fake.stats()).totalPhysicalRequests;
        const otherTab = await browser.cdp.evalJs(`(async()=>{
          const submit=async fields=>{
            const r=await fetch("/api/conversations/${second}/chat",{method:"POST",headers:{"content-type":"application/json","x-aegis-page":"b".repeat(64)},
              body:JSON.stringify({runtimeEpoch:${JSON.stringify(runtimeEpoch)},content:"check after close",...fields})});
            const result=await r.json();
            return [r.status,result.code,result.submissionId??null];
          };
          return JSON.stringify([await submit({chatKey:${JSON.stringify(admitted[0]!.chat_key)}}),
            await submit({chatKey:"busy"}),await submit({chatKey:"invalid",attachmentIds:[]})]);
        })()`);
        assert.equal(otherTab,JSON.stringify([[200,"idempotent_replay",admitted[0]!.submission_id],
          [409,"conversation_busy",null],[400,"invalid_attachment_selection",null]]));
        assert.equal((await fake.stats()).totalPhysicalRequests,count);
        console.log("PASS second tab, original submission, busy and invalid rejected");
        assert(host.canUseTool(second,"shell"));
        if(switchApp) {
          // Distinct installed applications with independent synthetic profiles.
          const original=process.env.AEGISPI_BROWSER_EXE;
          assert(original);
          const {launchWindowBrowser}=await import("../../tests/support/cli-helpers.ts");
          await tab.waitFor("document.hasFocus()");
          delete process.env.AEGISPI_BROWSER_EXE;
          const other=await launchWindowBrowser().finally(()=>{process.env.AEGISPI_BROWSER_EXE=original});
          try {
            assert.notEqual(realpathSync.native(other.exe).toLowerCase(),realpathSync.native(browser.exe).toLowerCase());
            await other.cdp.send("Page.bringToFront");
            await other.cdp.waitFor("document.hasFocus()");
            await tab.waitFor("!document.hasFocus()");
            const started=performance.now();
            do {
              await new Promise(resolve=>setTimeout(resolve,500));
              assert.equal(await other.cdp.evalJs("document.hasFocus()"),true);
              assert.equal(await tab.evalJs("document.hasFocus()"),false);
              assert(host.canUseTool(second,"shell"));
            } while(performance.now()-started<18000);
            assert.equal((await fake.stats()).totalPhysicalRequests,count);
            console.log("PASS application switch, original lease and unchanged requests",performance.now()-started);
          } finally {await other.close()}
          await tab.send("Page.bringToFront");
          await tab.waitFor("document.hasFocus()");
        }
        if(minimize) {
          const {windowId}=await tab.send<{windowId:number}>("Browser.getWindowForTarget",{targetId:target.id});
          const state=async()=> (await tab.send<{bounds:{windowState:string}}>("Browser.getWindowBounds",{windowId})).bounds.windowState;
          assert.equal(await tab.evalJs("document.visibilityState"),"visible");
          await tab.send("Browser.setWindowBounds",{windowId,bounds:{windowState:"minimized"}});
          await tab.waitFor("document.visibilityState==='hidden'");
          assert.equal(await state(),"minimized");
          const started=Date.now();
          await new Promise(resolve=>setTimeout(resolve,18000));
          assert.equal(await state(),"minimized");
          assert.equal(await tab.evalJs("document.visibilityState"),"hidden");
          assert(host.canUseTool(second,"shell"));
          assert.equal((await fake.stats()).totalPhysicalRequests,count);
          console.log("PASS minimized app, original lease and unchanged requests",Date.now()-started);
          await tab.send("Browser.setWindowBounds",{windowId,bounds:{windowState:"normal"}});
          await tab.waitFor("document.visibilityState==='visible'");
        }
        await browser.cdp.send("Page.bringToFront");
        await tab.waitFor("document.visibilityState==='hidden'");
        const hiddenAt=Date.now();
        const probe=await browser.cdp.evalJs(`fetch("/api/conversations/${second}/presence",{
          method:"POST",headers:{"content-type":"application/json"},
          body:JSON.stringify({runtimeEpoch:${JSON.stringify(runtimeEpoch)},chatKey:${JSON.stringify(admitted[0]!.chat_key)},
            proof:"f".repeat(64),close:true})}).then(r=>r.json()).then(v=>v.ok)`);
        assert.equal(probe,false);
        await new Promise(resolve=>setTimeout(resolve,18000));
        assert.equal(await tab.evalJs("document.visibilityState"),"hidden");
        assert(host.canUseTool(second,"shell"));
        console.log("PASS original hidden page still active, unrelated close ignored",Date.now()-hiddenAt);
        const closed = await browser.cdp.send<{success:boolean}>("Target.closeTarget",{targetId:target.id});
        assert(closed.success);
        const closedAt=Date.now();
        await eventually(async()=>!host.canUseTool(second,"shell"),15000);
        console.log("PASS foreground lease lost after tab close",Date.now()-closedAt);
        await new Promise(resolve=>setTimeout(resolve,16000));
        assert(!(await (await fetch(endpoint+"/list")).json()).some((t:{id:string})=>t.id===target.id));
        assert(!host.canUseTool(second,"shell"));
      } finally { tab.close(); await fake.releaseBarrier("close-tab"); }
      await next.waitForIdle(ctx);
      noLaunch();
      assert.equal(await page.evalJs("document.querySelector('[data-chat-input]')?.value"),"analysis draft");
      console.log("PASS closed tab, other draft retained, no dispatch");
      }

      // Keep the original document alive but unable to answer. A new
      // document or a late answer must never revive the expired operation.
      for (const cut of handsOn ? ["sleep"] : ["reload","offline","frozen"]) {
        const {tab,target}=await startTab(cut);
        try {
          const id={...owner,runtimeEpoch,conversationId:second};
          const lease=await eventually(async()=>currentLocalSubmission(db,id)?.owner?.waiting && currentLocalSubmission(db,id));
          assert(lease && host.canUseTool(second,"shell"));
          // Cut during an open challenge. Record the last grant independently
          // of the time it takes the browser to acknowledge the CDP command.
          await new Promise(resolve=>setTimeout(resolve,250));
          assert(lease.owner?.waiting && host.canUseTool(second,"shell"));
          let until=lease.until;
          if(cut==="sleep") {
            await tab.evalJs(`(()=>{
              const tip=document.createElement("aside");
              tip.popover='manual';
              tip.style='position:fixed;inset:8px auto auto 5%;margin:0;padding:16px;background:#10233b;color:white';
              tip.textContent='现在请从开始菜单让电脑睡眠，至少 20 秒后唤醒。测试不会主动控制电源。';
              document.body.append(tip);
              tip.showPopover();
            })()`);
            console.log("MANUAL 现在请让电脑睡眠，20 到 30 秒后唤醒。");
            const begin=Date.now();
            let sleepAt=begin, lastAuthorized=begin, lost=false;
            console.log("sleep armed",begin,lease.until);
            do {
              sleepAt=Date.now();
              assert(sleepAt-begin<90000,"no system sleep observed");
              // Windows may disconnect the page just before suspending.
              // Track this separately and reject any regained authority.
              if(host.canUseTool(second,"shell")) {
                assert(!lost,"authority regained before sleep");
                lastAuthorized=sleepAt;
              } else lost=true;
              until=lease.until;
              await new Promise(resolve=>setTimeout(resolve,100));
            } while (Date.now()-sleepAt<16000);
            const wake=Date.now();
            const allowed=host.canUseTool(second,"shell");
            console.log("wake check",{sleepAt,lastAuthorized,wake,until,observed:lease.until,allowed});
            assert(sleepAt-lastAuthorized<3000 && !allowed && lease.until===until && until<=sleepAt+15000);
            noLaunch();
            console.log("MANUAL 已唤醒，正在核对系统事件和原任务权限，请保留窗口。");
            // A scheduler pause or a wall-clock jump alone is not sleep evidence.
            await new Promise(resolve=>setTimeout(resolve,2000));
            const events=execFileSync(join(process.env.SystemRoot!,"System32/WindowsPowerShell/v1.0/powershell.exe"),
              ["-NoProfile","-NonInteractive","-Command",
                "$from=[DateTimeOffset]::FromUnixTimeMilliseconds("+begin+").LocalDateTime; "+
                "Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-Kernel-Power';Id=42,107,506,507;StartTime=$from} -Oldest | ForEach-Object { $_.Id }"],
              {windowsHide:true,timeout:10000,encoding:"utf8"});
            assert.match(events.trim(),/^(42\s+107|506\s+507)$/);
            console.log("PASS system sleep and resume, first check denied",wake-sleepAt,"ms",events.trim().split(/\s+/));
          }
          const network=(offline:boolean)=>tab.send("Network.emulateNetworkConditions",{
            offline,latency:0,downloadThroughput:-1,uploadThroughput:-1});
          if (cut==="reload") await tab.send("Page.reload");
          if (cut==="offline") {await tab.send("Network.enable");await network(true)}
          if (cut==="frozen") await tab.send("Page.setWebLifecycleState",{state:"frozen"});
          const at=Date.now();
          while (host.canUseTool(second,"shell")) {
            assert(Date.now()-at<15000);
            await new Promise(resolve=>setTimeout(resolve,until-Date.now()>250 ? 75 : 5));
          }
          const elapsed=Date.now()-at;
          assert.equal(lease.until,until);
          assert(until<=at+15000 && elapsed<=15000);
          if (cut==="offline") await network(false);
          if (cut==="frozen") await tab.send("Page.setWebLifecycleState",{state:"active"});
          if(!sleepOnly) await tab.waitFor("!!document.querySelector('[data-nav-view=chat]')");
          await new Promise(resolve=>setTimeout(resolve,3200));
          assert(!currentLocalSubmission(db,id) && !host.canUseTool(second,"shell"));
          if(cut!=="sleep") console.log("PASS page loss",cut,"last lease remaining ms",lease.until-at,"observed loss ms",elapsed);
        } catch(error) {
          console.error("foreground check failed",cut,error);
          throw error;
        } finally {
          // The standalone sleep case owns the entire browser. Keep the original
          // tab open through the no-dispatch check, then close via browser.close.
          try {
            if(!sleepOnly) await page.send("Target.closeTarget",{targetId:target.id});
          } finally { tab.close(); await fake.releaseBarrier(cut); }
          if(!sleepOnly) {
          // closeTarget acknowledges the request before the old tab disappears.
          await eventually(async()=>!(await (await fetch(endpoint+"/list")).json())
            .some((entry:{id:string})=>entry.id===target.id));
          await page.send("Page.bringToFront");
          await page.waitFor("document.visibilityState==='visible' && navigator.onLine");
          }
        }
        await next.waitForIdle(ctx);
        noLaunch();
        if(sleepOnly) {
          assert(!host.canUseTool(second,"shell"));
          console.log("PASS sleep task settled, no launch or revived authority");
          break manualRun;
        }
      }

      const isolated=await launchReliableHeadlessBrowser();
      try {
        const equals=cookie.indexOf("=");
        await isolated.cdp.send("Network.setCookie",{url:app.origin,name:cookie.slice(0,equals),value:cookie.slice(equals+1),httpOnly:true});
        const loss=await startTab("process-exit","http://127.0.0.1:"+isolated.debugPort+"/json");
        try {
          const id={...owner,runtimeEpoch,conversationId:second};
          const lease=await eventually(async()=>currentLocalSubmission(db,id)?.owner?.waiting && currentLocalSubmission(db,id));
          assert(lease && host.canUseTool(second,"shell"));
          const until=lease.until;
          const at=Date.now();
          assert(isolated.child.kill("SIGKILL"));
          await eventually(async()=>!host.canUseTool(second,"shell"),15000);
          const elapsed=Date.now()-at;
          assert(lease.until===until && elapsed<=15000);
          await eventually(async()=>isolated.child.exitCode!==null || isolated.child.signalCode!==null,5000);
          assert.equal(await page.evalJs("document.querySelector('[data-chat-input]')?.value"),"analysis draft");
          console.log("PASS browser process exit, other browser alive, observed loss ms",elapsed);
        } finally {loss.tab.close()}
      } finally {
        await isolated.close();
        await fake.releaseBarrier("process-exit");
      }
      await next.waitForIdle(ctx);
      noLaunch();

      // A fresh explicit task on the remembered binding. Stop only after the child has actually run.
      const marker = join(root,"started");
      writeFileSync(join(root,"slow.test.cjs"),"require('node:fs').appendFileSync('started','x'); setTimeout(()=>{},25000);");
      const beforeStop = (await fake.stats()).totalPhysicalRequests;
      await fake.queue({clear:true,scripts:[{kind:"tool_call",modelId:router,
        toolCall:{name:"shell",id:"stop-now",arguments:{verification:false,command:"node --test --test-reporter=tap slow.test.cjs"}}}]});
      // The second conversation was created directly by the host after this tab loaded.
      await page.send("Page.bringToFront");
      await page.send("Page.reload");
      await page.waitFor("document.querySelector('[data-chat-input]')?.value==='analysis draft'");
      await clickConsole(page,'[data-conversation-item="'+second+'"]');
      await page.waitFor("document.querySelector('[data-managed-files] summary')?.textContent.includes('可信本机')");
      // Hold one real pre-test response. Other pulses must still renew the lease
      // and an older receipt must not replace the pending test on arrival.
      await page.evalJs(`(()=>{
        const send=window.fetch;
        window.pulses=[];
        window.fetch=async (url,init)=>{
          if (!init?.body?.includes?.('directoryPulse')) return send(url,init);
          const index=pulses.push(performance.now());
          const response=await send(url,init);
          if(index===1) await new Promise(resolve=>window.releasePulse=resolve);
          return response;
        };
        document.dispatchEvent(new Event("visibilitychange"));
      })()`);
      await page.waitFor("!!window.releasePulse");
      await clickConsole(page,"[data-chat-input]");
      await page.send("Input.insertText",{text:"run a fresh test"});
      await clickConsole(page,"[data-action=send-chat]");
      await eventually(async()=>existsSync(marker),15000);
      const pending = "document.querySelector('[data-managed-files]')?.textContent.includes('等待执行回执')";
      await page.waitFor(pending);
      await page.evalJs("releasePulse()");
      await new Promise(resolve=>setTimeout(resolve,500));
      assert.equal(await page.evalJs(pending),true);
      await page.waitFor("pulses.length>=5 && pulses.at(-1)-pulses[0]>=15500",22000);
      assert(app.host.canUseTool(second,"shell"));
      console.log("PASS stale receipt discarded, active pulse offsets",await page.evalJs("JSON.stringify(pulses.map(t=>Math.round(t-pulses[0])))"));
      await clickConsole(page,"[data-action=abort-generation]");
      await next.waitForIdle(ctx);
      const receipt = db.prepare("SELECT action FROM project_receipts WHERE receipt GLOB 'local/*' ORDER BY rowid DESC LIMIT 1").get();
      assert.match(String(receipt?.action),/^local_cancelled_verified(\/-?\d+)?$/);
      await page.send("Page.reload");
      await page.waitFor("['已请求停止','后代已核实'].every(label=>document.querySelector('[data-managed-files]')?.textContent.includes(label))");
      assert.equal((await fake.stats()).totalPhysicalRequests,beforeStop+1);
      assert.equal(readFileSync(marker,"utf8"),"x");
      if (process.platform==="win32") {
        const cache = "Microsoft/Windows/PowerShell/ModuleAnalysisCache";
        assert(!existsSync(join(root,cache)));
        assert(!existsSync(resolve("src/runtime/foreground",cache)));
      }
      console.log("PASS stopped after child start, one dispatch, no automatic retry",receipt);
      await page.waitFor("!!document.querySelector('[data-review-operation]')");
      if (!await page.evalJs("document.querySelector('[data-chat-project]').open")) await clickConsole(page,"[data-chat-project] summary");
      await clickConsole(page,"[data-managed-files] summary");
      await page.evalJs("document.querySelector('[data-review-operation]').scrollIntoView({block:'center'})");
      await clickConsole(page,"[data-review-operation]");
      await page.waitFor("!document.querySelector('[data-review-operation]')");
      await clickConsole(page,"[data-chat-project] summary");
      assert.equal(readFileSync(marker,"utf8"),"x");
      const draft = "verify pending receipt";
      await clickConsole(page,"[data-chat-input]");
      await page.send("Input.insertText",{text:draft});
      host.config.onAfterChatGovRegister = ()=>{throw Error("synthetic lost admission");};
      try {
        await clickConsole(page,"[data-action=send-chat]");
        await page.waitFor("document.body.innerText.includes('接纳结果待核对')");
      } finally { delete host.config.onAfterChatGovRegister; }
      const pendingRows = ()=>db.prepare("SELECT chat_key,status FROM chat_commands WHERE conversation_id=? AND content_preview=?").all(second,draft);
      const [registered] = pendingRows();
      assert.equal(registered?.status,"REGISTERED");
      await clickConsole(page,"[data-action=send-chat]");
      await eventually(async()=>pendingRows()[0]?.status==="PENDING_RECONCILE",10000);
      await page.waitFor("document.body.innerText.includes('接纳结果待核对')");
      assert.equal(await page.evalJs("document.querySelector('[data-chat-input]').value"),draft);
      assert.deepEqual(pendingRows().map(row=>row.chat_key),[registered.chat_key]);
      assert.equal((await fake.stats()).totalPhysicalRequests,beforeStop+1);
      console.log("PASS lost admission, draft retained, one pending key, zero extra requests");
      store.save(owner,{action:"continuity",receipt:"stop",projectId,expectedRevision:store.get(owner,projectId).revision,
        choice:{kind:"revoke",grantId:one.local!.delegate}});
      assert(!can("shell"));
      const stopAll={mode:"directoryStopAll",projectId,revision:store.get(owner,projectId).revision};
      await context(stopAll);
      const revoked=(grant:string)=>db.prepare("SELECT revoked_at FROM continuity_grants WHERE grant_id=?").get(grant)?.revoked_at;
      for (const grant of [two.read,two.write,two.disclose,two.local!.directory,two.local!.delegate])
        assert(revoked(grant!));
      assert.equal(revoked(one.read!),null);
      const management=async(action:string,status=200)=>post("projects/context",{conversationId:second,runtimeEpoch,
        selection:{mode:"directoryHistory",projectId,revision:store.get(owner,projectId).revision,action}},status);
      for (const action of ["enable","list","read"]) await management(action,409);
      const usage=(await management("status")).directory;
      assert(usage.status.used>0 && !usage.status.enabled && !usage.items.length && !usage.detail);
      assert.equal((await management("clear")).directory.status.used,0);
      console.log("PASS owner cleanup after withdrawal without history access");
      console.log("PASS withdraw this directory only, other binding grants unchanged");
    } else {
      await post("auth/logout",{});
      assert(!can("read"));
      await app.close();
      app = await open();
      cookie = "";
      await post("auth/login",{token:tokens.owner});
      assert(!app.host.canUseTool(second,"shell"));
      const previous = await app.host.harness.conversation(conv.id,ctx);
      const history = (await previous!.context(ctx)).messages.filter(m=>m.role==="toolResult");
      assert.deepEqual(history.map(m=>[m.toolName,m.toolCallId]),results.map(m=>[m.toolName,m.toolCallId]));
      await post("conversations/"+conversationId+"/chat",{runtimeEpoch,chatKey:"reopened",content:"retry"},409);
      const nextChat = (chatKey:string)=>post("conversations/"+second+"/chat",{runtimeEpoch,chatKey,content:"read source"},200,pageHeaders());
      const reopened = await app.host.harness.conversation(next.id,ctx);
      for (const key of ["remember-a","remember-b"]) {
        await fake.queue({scripts:[{kind:"tool_call",modelId:router,
          ...(key==="remember-a" ? {holdBarrierKey:"busy",holdUntilRelease:true} : {}),
          toolCall:{name:"read",id:key,arguments:{path:"sum.cjs"}}},
          {kind:"text",modelId:router,text:"end"}]});
        const original = await nextChat(key);
        if (key==="remember-a") {
          try {
            assert((await fake.waitBarrier("busy",10000)).arrived);
            const retry = await nextChat(key);
            assert(retry.idempotentReplay && retry.submissionId===original.submissionId);
            const endpoint = "conversations/"+second+"/chat";
            const busy = await post(endpoint,{runtimeEpoch,chatKey:"busy",content:"other"},409,pageHeaders());
            assert.equal(busy.code,"conversation_busy");
            await post(endpoint,{runtimeEpoch,chatKey:"bad",content:"other",attachmentIds:[]},400);
            assert(app.host.canUseTool(second,"read"));
          } finally { await fake.releaseBarrier("busy"); }
        }
        await reopened!.waitForIdle(ctx);
        const last = (await reopened!.context(ctx)).messages.filter(m=>m.role==="toolResult").at(-1);
        assert(last && !last.isError && last.toolName==="read" && last.toolCallId===key,JSON.stringify(last));
      }
      assert.equal(app.host.govDb.prepare("SELECT count(*) n FROM project_receipts WHERE action<>'local_file_verified' AND receipt GLOB 'local/*'").get()!.n,2);
      if (long) {
        for (const cut of ["silence","logout"]) {
          const before = (await fake.stats()).totalPhysicalRequests;
          await holdTest(cut);
          await nextChat(cut);
          try {
            assert((await fake.waitBarrier(cut,10000)).arrived);
            assert(app.host.canUseTool(second,"shell"));
            if (cut==="logout") await post("auth/logout",{});
            else await new Promise(resolve=>setTimeout(resolve,16000));
            assert(!app.host.canUseTool(second,"shell"));
          } finally { await fake.releaseBarrier(cut); }
          await reopened!.waitForIdle(ctx);
          assert.equal((await fake.stats()).totalPhysicalRequests,before+1);
          noLaunch();
          console.log("PASS no launch after",cut);
          if (cut==="logout") {
            cookie = "";
            await post("auth/login",{token:tokens.owner});
          }
        }
        const {WATCHDOG_STEER} = await import("../../src/runtime/watchdog.ts");
        for (const key of ["stall","errors","limit"]) {
          const stalled = key !== "limit";
          const runStart = app.host.govDb.prepare("SELECT max(rowid) n FROM conversation_runs").get()!.n;
          assert(typeof runStart === "number");
          const before = (await fake.stats()).totalPhysicalRequests;
          await fake.queue({clear:true,watchMarkers:[WATCHDOG_STEER],scripts:pages.map(([name,args],i)=>({
            kind:"tool_call",modelId:router,toolCall:key==="errors" ?
              (i%2 ? {name:"edit",id:key+i,arguments:{path:"sum.cjs",edits:[{oldText:"never-present",newText:"unexpected"}]}} :
                {name,id:key+i,arguments:{path:"absent.cjs"}}) :
              {name,id:key+i,arguments:stalled ? {path:"sum.cjs"} : {...args}}
          }))});
          await withPresence(post,second,runtimeEpoch,key,"read source",() => reopened!.waitForIdle(ctx));
          await app.host.readConversationLiveState(second);
          const arrivals = (await fake.stats()).records.slice(before);
          const reason = stalled ? "watchdog_loop" : "turn_limit";
          const rows = app.host.govDb.prepare("SELECT status,failure_reason FROM conversation_runs WHERE conversation_id=? AND rowid>?").all(second,runStart);
          console.log(key,arrivals.length,rows);
          if (stalled) assert(arrivals.length>=6 && arrivals.length<=7);
          else assert.equal(arrivals.length,30);
          assert.equal(arrivals.filter(row=>row.markerHits?.[WATCHDOG_STEER]).length,stalled ? 1 : 0);
          assert.deepEqual(rows.map(row=>[row.status,row.failure_reason]),[["FAILED",reason]]);
          if (key==="errors") {
            assert.equal(readFileSync(join(root,"sum.cjs"),"utf8"),"module.exports = n => n >= 100 ? n - 1 : n;");
            const errors = (await reopened!.context(ctx)).messages.filter(m=>m.role==="toolResult" && m.toolCallId.startsWith(key));
            assert.equal(errors.length,arrivals.length);
            assert(errors.every(m=>m.role==="toolResult" && m.isError));
          }
        }
      }
      // The second authorization explicitly excludes command diagnostics.
      const hidden="SYNTHETIC_NOT_FOR_MODEL_76";
      writeFileSync(join(root,"private-run.cjs"),"console.error('"+hidden+"');require('fs').appendFileSync('ran','x');process.exitCode=7");
      writeFileSync(join(root,"zero.cjs"),"console.log('"+hidden+"_OK');require('fs').appendFileSync('ran','y')");
      const secret=tokens.owner;
      const protectedStream=await fetch(app.origin+"/api/conversations/"+second+"/events",{headers:{cookie}});
      assert.equal(protectedStream.status,200);
      const observer=protectedStream.body!.getReader();
      const observed:Uint8Array[]=[];
      const collectProtected=(async()=>{
        for (;;) {
          const part=await observer.read();
          if (part.done) return;
          observed.push(part.value);
        }
      })();
      const escaped=JSON.stringify({verification:false,command:"node private-run.cjs "+secret}).replace("SYNTHETIC","\\u0053YNTHETIC");
      try {
        for (const [key,command] of [["escaped","unused"],["protected","node private-run.cjs "+secret],["withheld","node private-run.cjs"],["repeat-seven","node private-run.cjs"],["success-hidden","node zero.cjs"],["repeat-zero","node zero.cjs"]] as const) {
          await fake.queue({clear:true,watchMarkers:[hidden,secret],scripts:[
            {kind:"tool_call",modelId:router,toolCall:{name:"shell",id:key,arguments:{command,verification:false}},
              ...(key==="escaped" ? {argumentChunks:[escaped.slice(0,-9),escaped.slice(-9)],chunkDelayMs:500,firstChunkBarrierKey:key} : {})},
            {kind:"text",modelId:router,text:"stop"}]});
          await nextChat(key);
          if (key==="escaped") {
            assert((await fake.waitBarrier(key,10000)).arrived);
            for (const file of files) assert(!readFileSync(join(data,file)).includes("YNTHETIC_COGNITIVE_CON"));
          }
          await reopened!.waitForIdle(ctx);
          const transcript=(await reopened!.context(ctx)).messages;
          assert(!JSON.stringify(transcript).includes(secret));
          assert(!JSON.stringify(transcript).includes(hidden));
          for (const file of files) for (const marker of [secret,hidden]) assert(!readFileSync(join(data,file)).includes(marker));
          assert((await fake.stats()).records.every(row=>!row.markerHits?.[hidden] && !row.markerHits?.[secret]));
          if (key==="protected" || key==="escaped") assert(!existsSync(join(root,"ran")));
          else {
            assert.equal(readFileSync(join(root,"ran"),"utf8"),key==="withheld" || key==="repeat-seven" ? "x" : "xy");
            const tool=transcript.find(m=>m.role==="toolResult" && m.toolCallId===key);
            assert(tool?.role==="toolResult" && !tool.isError);
            assert.deepEqual(tool.content,[{type:"text",text:"Local result unavailable. Stop and ask the user to review. Do not retry."}]);
            if (key==="repeat-seven" || key==="repeat-zero") {
              const {context:{directory:{review}}}=await post("projects/context",{conversationId:second,runtimeEpoch});
              assert.equal(review.code,key==="repeat-seven"?7:0);
              await context({mode:"directoryReview",projectId,revision:5,verified:true,confirmation:review.confirmation});
            }
          }
        }
        for (const key of ["cut-1","cut-2"]) {
          await fake.queue({clear:true,watchMarkers:[hidden,secret],scripts:[{
            kind:"tool_call",modelId:router,toolCall:{name:"shell",id:key,arguments:{verification:false}},
            argumentChunks:[escaped.slice(0,-4),escaped.slice(-4)],chunkDelayMs:3000,firstChunkBarrierKey:key
          }]});
          await nextChat(key);
          assert((await fake.waitBarrier(key,10000)).arrived);
          await post("conversations/"+second+"/abort",{runtimeEpoch,requestKey:key});
          await reopened!.waitForIdle(ctx);
          assert.equal(readFileSync(join(root,"ran"),"utf8"),"xy");
          assert(!JSON.stringify((await reopened!.context(ctx)).messages).includes("YNTHETIC_COGNITIVE_CON"));
        }
      } finally { await observer.cancel(); await collectProtected; }
      const visible=Buffer.concat(observed);
      assert(visible.includes("data:"));
      for (const marker of [hidden,secret,"YNTHETIC_COGNITIVE_CON"]) {
        assert(!visible.includes(marker));
        for (const file of files) assert(!readFileSync(join(data,file)).includes(marker));
      }
      console.log("PASS protected arguments, escaped chunks, SSE, WAL and no diagnostic grant");
      writeFileSync(join(root,"token.test.cjs"),"require('node:fs').writeFileSync('unexpected-launch','1')");
      for (const [key,file] of [["path","../amount.test.cjs"],["guard","token.test.cjs"]] as const) {
        const before = app.host.govDb.prepare("SELECT max(rowid) n FROM project_receipts").get()!.n;
        await fake.queue({clear:true,scripts:[
          {kind:"tool_call",modelId:router,toolCall:{name:"shell",id:key,arguments:{verification:false,command:'node --test --test-reporter=tap '+file,...(key==='path'?{cwd:'..'}:{})}}},
          {kind:"text",modelId:router,text:"blocked"}]});
        await nextChat(key);
        await reopened!.waitForIdle(ctx);
        const {directory} = await context({mode:"directoryPulse",projectId,revision:5});
        const {operation,elapsedMs,projection,at,reviewed,kind,generation,object,before:prior,after,recheckOf,...state}=directory.lastCommand;
        assert.deepEqual(state,{status:"denied",cleanup:"not_started"});
        if (operation) assert(/^[0-9a-f]{12}$/.test(operation) && elapsedMs>=0 && (projection==="withheld" || projection==="unconfirmed"));
        assert(!existsSync(join(root,"unexpected-launch")));
        const rows = app.host.govDb.prepare("SELECT action FROM project_receipts WHERE receipt GLOB 'local/*' AND rowid>?").all(Number(before));
        assert.deepEqual(rows.map(row=>row.action),["local_denied_not_started"]);
      }
      const endpoint = "conversations/"+second+"/chat";
      const original = {runtimeEpoch,chatKey:"unconfirmed",content:"check receipt"};
      const count = (await fake.stats()).totalPhysicalRequests;
      app.host.config.onAfterChatGovRegister = ()=>{throw Error("synthetic lost admission");};
      try {
        const response = await fetch(app.origin+"/api/"+endpoint,{method:"POST",
          headers:{origin:app.origin,cookie,...pageHeaders(),"content-type":"application/json"},body:JSON.stringify(original)});
        await response.arrayBuffer();
        assert.equal(response.status,500);
      } finally { delete app.host.config.onAfterChatGovRegister; }
      for (const key of ["registered","pending"]) {
        assert.equal((await post(endpoint,{...original,chatKey:key},409,pageHeaders())).code,"local_admission_unconfirmed");
        assert.equal((await post(endpoint,original,202)).status,"PENDING_RECONCILE");
      }
      assert.equal((await fake.stats()).totalPhysicalRequests,count);
      console.log("PASS unconfirmed admission, no replacement key");
      await context({mode:"directoryStopDelegate",projectId,revision:5});
      assert(!app.host.canUseTool(second,"read"));
      console.log("PASS same binding, distinct grants, logout, restart, once denied, remember twice, revoke");
    }
    } finally { await browser?.close(); }
  } finally { await app.close(); }
} finally { await fake.stop(); rmSync(root,{recursive:true,force:true}); }
