import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { openCognitiveFixture, router, tokens } from "../../tests/fakes/cognitive-fixture.ts";
import { removeTestScratch } from "../../tests/support/scratch.ts";

const root = mkdtempSync(path.join(tmpdir(),"aegis-report-"));
const vault = path.join(root,"vault");
mkdirSync(vault);
// The OS temporary directory can be inside protected AppData on Windows.
const reports = mkdtempSync(path.resolve("aegis-report-"));
const fake = await startFakeModelServer(path.join(root,"fake"));
try {
  const app = await openCognitiveFixture(path.join(root,"data"),vault,fake.baseUrl);
  try {
    const {host,origin} = app;
    let cookie = "";
    async function post(endpoint:string,body:unknown,status=200) {
      const res = await fetch(origin+"/api/"+endpoint,{method:"POST",
        headers:{origin,cookie,"content-type":"application/json"},body:JSON.stringify(body)});
      if (!cookie) cookie = res.headers.get("set-cookie")!.split(";")[0]!;
      const data = await res.json();
      assert.equal(res.status,status,endpoint+JSON.stringify(data));
      return data;
    }
    await post("auth/login",{token:tokens.owner});
    // Defaults must not grant a backend task or an explicitly disabled installation a bridge.
    const plain = await host.createManagedConversation();
    assert.ok(host.canUseTool(String(plain.id),"codemode"));
    assert.ok(!host.canUseTool(String(plain.id),"managed_read"));
    for (const refund of [false,true]) {
      const dir = path.join(reports,refund?"refund":"sales");
      mkdirSync(dir);
      const inputs = ["P1,E,12000,paid\nP2,E,1005,paid","P3,E,9900,void\nP4,W,500,paid",
        "P6,W,1000,paid"+(refund?"\nP6,W,1000,paid\nP7,W,1501,refund":""),"summary,all,24405,estimate"];
      inputs.forEach((text,i)=>writeFileSync(path.join(dir,i+".csv"),text));
      const conv = await host.createManagedConversation();
      const conversationId = String(conv.id);
      const identity = {conversationId,runtimeEpoch:host.runtimeEpoch};
      const {projectId} = await post("projects/save",{action:"create",receipt:"create"+refund,name:"报表"+Number(refund),goal:"核对"});
      const {sources} = await post("projects/search",{kind:"conversation",exactId:conversationId});
      await post("projects/save",{action:"link",receipt:"link"+refund,projectId,expectedRevision:1,
        source:{kind:"conversation",id:conversationId,version:sources[0].version}});
      const select = (params:object,status=200)=>post("projects/context",{...identity,
        selection:{projectId,revision:2,...params}},status);
      const request = {root:dir,write:true,includeFuture:true};
      await select({...request,mode:"directoryPreview",root:vault},409);
      const {directory} = await select({...request,mode:"directoryPreview"});
      const allow = {...request,mode:"directoryAllow",fingerprint:directory.fingerprint,read:true,disclose:true};
      await select({...allow,disclose:false},409);
      await select(allow);
      const can = (name:string)=>host.canUseTool(conversationId,name);
      assert.ok(can("managed_read") && can("managed_create") && can("codemode"));
      assert.ok(!can("workspace_write_managed") && !can("workspace_read_file") && !can("run_worker"));
      host.govDb.exec("SAVEPOINT scope_probe");
      try {
        host.govDb.exec(`UPDATE scopes SET allowed_tools_json = '["*"]'`);
        assert.ok(can("managed_read") && !can("managed_unknown"));
        host.govDb.exec(`UPDATE scopes SET allowed_tools_json = '["managed_read"]'`);
        assert.ok(can("managed_read") && !can("managed_create") && !can("managed_find"));
      } finally { host.govDb.exec("ROLLBACK TO scope_probe; RELEASE scope_probe"); }
      let n = 0;
      async function tool(name:string,args:Record<string,unknown>) {
        const id = "report"+(++n);
        await fake.queue({scripts:[{kind:"tool_call",modelId:router,toolCall:{name,id,arguments:args}},
          {kind:"text",modelId:router,text:"checked "+id}]});
        await post("conversations/"+conversationId+"/chat",{runtimeEpoch:host.runtimeEpoch,chatKey:id,content:"核对 "+id});
        await conv.waitForIdle(ctx);
        const result = (await conv.context(ctx)).messages.filter(m=>m.role==="toolResult").at(-1);
        assert.equal(result?.toolName,name,JSON.stringify(result)?.slice(0,400));
        const text = result!.content.flatMap(p=>p.type==="text"?[p.text]:[]).join("");
        assert.ok(!result!.isError,text.slice(0,400));
        return name==="codemode" ? text : JSON.parse(text);
      }
      const found = await tool("managed_find",{});
      assert.deepEqual(found.hits.map((f:{path:string})=>f.path),["0.csv","1.csv","2.csv","3.csv"]);
      assert.equal(found.nextOffset,null);
      const lines:string[] = [];
      for (const hit of found.hits) {
        const page = await tool("managed_read",{path:hit.path,version:hit.version});
        assert.equal(page.nextLine,null);
        assert.equal(page.lines.join("\n"),inputs[lines.length]);
        lines.push(page.lines.join("\n"));
      }
      const output:string = await tool("codemode",{code:`
        if(typeof fetch!=="undefined" || typeof require!=="undefined") throw Error("host");
        const list = await searchTools("workspace");
        if(JSON.stringify(list).includes("workspace_read_file")) throw Error("bridge");
        const rows = ${JSON.stringify(lines.join("\n"))}.split("\\n");
        let E=0n,W=0n,seen=[],audit=[];
        for(const row of rows){
          const [id,area,amount,state]=row.split(",");
          if(!["paid","refund"].includes(state)){audit.push(id+"-"+state);continue;}
          if(seen.includes(id)){audit.push(id+"-duplicate");continue;}
          seen.push(id);
          const cents=BigInt(amount)*(state==="paid"?1n:-1n);
          if(area==="E") E+=cents; else if(area==="W") W+=cents; else throw Error("region");
        }
        return "BEGIN|region,cents|E,"+E+"|W,"+W+"|total,"+(E+W)+"|END "+seen.join(",")+" / "+audit.join(",");
      `});
      const match = /BEGIN\|([^\n]+)\|END ([^\n]+)/.exec(output);
      assert.ok(match,output);
      assert.equal(match[2]!.trim(),refund?"P1,P2,P4,P6,P7 / P3-void,P6-duplicate,summary-estimate":"P1,P2,P4,P6 / P3-void,summary-estimate");
      const saved = await tool("managed_create",{path:"result.csv",content:match[1]!.replaceAll("|","\n")});
      const read = await tool("managed_read",{path:saved.path,version:saved.version});
      const expected = "region,cents\nE,13005\n"+(refund?"W,-1\ntotal,13004":"W,1500\ntotal,14505");
      assert.equal(read.lines.join("\n"),expected);
      assert.equal(readFileSync(path.join(dir,"result.csv"),"utf8"),expected);
      assert.equal(readdirSync(dir).length,5);
      if (refund) {
        // Revalidate a real parent and five file sources under a burst of small deltas.
        // Count published previews rather than relying on a runner-specific time limit.
        const chunks = Array.from({length:256},(_,i)=>String(i%10));
        let previews = 0;
        const off = host.onConversationChange(change => {
          if (change.conversationId===conversationId && change.detail?.streaming===true) previews++;
        });
        try {
          await fake.queue({scripts:[{kind:"text",modelId:router,chunks}]});
          await post("conversations/"+conversationId+"/chat",{runtimeEpoch:host.runtimeEpoch,chatKey:"burst",content:"复述序号"});
          await conv.waitForIdle(ctx);
          const answer = (await conv.context(ctx)).messages.at(-1);
          assert.ok(answer?.role==="assistant");
          assert.equal(answer.content.flatMap(b=>b.type==="text"?[b.text]:[]).join(""),chunks.join(""));
          console.log("directory stream",chunks.length,"chunks",previews,"previews");
          assert.ok(previews>0 && previews<chunks.length/4);
        } finally { off(); }
      }
      if (!refund && process.argv.includes("--browser")) {
        const {launchReliableHeadlessBrowser} = await import("../../tests/support/cli-helpers.ts");
        const {clickConsole} = await import("../../tests/support/browser-evidence.ts");
        const browser = await launchReliableHeadlessBrowser();
        try {
          const page = browser.cdp;
          const equals = cookie.indexOf("=");
          await page.send("Emulation.setDeviceMetricsOverride",{width:1280,height:800,deviceScaleFactor:1,mobile:false});
          await page.send("Network.setCookie",{url:origin,name:cookie.slice(0,equals),value:cookie.slice(equals+1),httpOnly:true});
          await page.send("Page.navigate",{url:origin});
          await page.waitFor("!!document.querySelector('[data-nav-view=chat]')");
          if (!await page.evalJs("document.querySelector('[data-chat-input]')!==null"))
            await clickConsole(page,"[data-nav-view=chat]");
          await clickConsole(page,'[data-conversation-item="'+conversationId+'"]');
          await clickConsole(page,"[data-chat-project] summary");
          await clickConsole(page,"[data-managed-files] summary");
          const initialCount=(await fake.stats()).totalPhysicalRequests;
          await clickConsole(page,"[data-list-files]");
          await page.waitFor("document.querySelector('[data-managed-files]')?.innerText.includes('Agent 产物 · result.csv')");
          await clickConsole(page,'[data-preview-file="result.csv"]');
          await page.waitFor("document.querySelector('[data-file-review] table')?.innerText.includes('13005')");
          assert.equal(await page.evalJs("document.querySelectorAll('[data-file-review] tr').length"),4);
          await clickConsole(page,"[data-file-review] input");
          await page.send("Input.insertText",{text:"13005"});
          await page.waitFor("document.querySelector('[data-file-review] pre')?.textContent==='2  E,13005'");
          await page.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",windowsVirtualKeyCode:27});
          await page.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",windowsVirtualKeyCode:27});
          await page.waitFor("!document.querySelector('[data-file-review]')");
          await clickConsole(page,'[data-preview-file="result.csv"]');
          await page.waitFor("!!document.querySelector('[data-file-review] select')");
          await page.evalJs("(()=>{const s=document.querySelector('[data-file-review] select');s.selectedIndex=1;s.dispatchEvent(new Event('change',{bubbles:true}))})()");
          await page.waitFor("document.querySelector('[data-file-review] pre')?.textContent.includes('- E,13005')");
          await page.send("Emulation.setDeviceMetricsOverride",{width:390,height:780,deviceScaleFactor:1,mobile:false});
          await clickConsole(page,"[data-close-review]");
          await page.send("Emulation.setDeviceMetricsOverride",{width:1280,height:800,deviceScaleFactor:1,mobile:false});
          assert.equal((await fake.stats()).totalPhysicalRequests,initialCount);
          await clickConsole(page,'[data-reference-file="result.csv"]');
          await page.waitFor("document.body.innerText.includes('受管引用 · result.csv')");
          assert.ok(await page.evalJs("document.body.innerText.includes('另存回复到工作区')"));
          console.log("browser: verified report, reply and version chip");
        } finally { await browser.close(); }
      }
      const page = (await select({mode:"directoryFiles",revision:3})).directory;
      assert.deepEqual(page.hits.filter((h:{artifact:boolean})=>h.artifact).map((h:{path:string})=>h.path),["result.csv"]);
      const selected=[{path:saved.path,version:saved.version}];
      const inspect={mode:"directoryInspect",revision:3,selected};
      assert.equal((await select(inspect)).directory.items[0].content,expected);
      await select({...inspect,selected:[{path:saved.path,version:found.hits[0].version}]},409);
      await select({...inspect,selected:[...selected,...selected,...selected]},409);
      const snapshot = await fetch(origin+"/api/conversations/"+conversationId+"/snapshot",{headers:{cookie}});
      assert.equal(snapshot.status,200);
      const summary = await snapshot.text();
      assert.ok(!summary.includes("choice_") && !summary.includes("binding_id"));
      assert.ok(summary.includes("managed_artifact"));
      const requests = (await fake.stats()).totalPhysicalRequests;
      await post("conversations/"+conversationId+"/chat",{runtimeEpoch:host.runtimeEpoch,chatKey:"stale",content:"核对",
        managedFile:{path:"result.csv",version:found.hits[0].version}},409);
      assert.equal((await fake.stats()).totalPhysicalRequests,requests);
      const proposal = {runtimeEpoch:host.runtimeEpoch,chatKey:"same",content:"verify",
        managedFile:{path:saved.path,version:saved.version}};
      const endpoint = "conversations/"+conversationId+"/chat";
      if (!refund) {
        await fake.queue({scripts:[{kind:"text",modelId:router,text:"ok"}]});
        const original = await post(endpoint,proposal);
        await conv.waitForIdle(ctx);
        const sources = () => host.govDb.prepare("SELECT record_id FROM conversation_sources ORDER BY rowid").all();
        const before = sources();
        const conflict = await post(endpoint,{...proposal,managedFile:found.hits[0]},409);
        assert.equal(conflict.code,"chat_key_conflict");
        assert.deepEqual(sources(),before);
        writeFileSync(path.join(dir,saved.path),"manual change");
        await post("projects/context",identity,403);
        const retry = await post(endpoint,proposal);
        assert(retry.idempotentReplay && retry.submissionId===original.submissionId);
        assert.equal((await fake.stats()).totalPhysicalRequests,requests+1);
        await select({mode:"directoryStopWrite",revision:2},409);
      }
      await select({mode:"directoryStopWrite",revision:3});
      assert.ok(!can("managed_create") && can("managed_read"));
      await select({mode:refund?"directoryStopDisclosure":"directoryStopRead",revision:4});
      assert.ok(!can("managed_read"));
      if (!refund) await post(endpoint,proposal,403);
      const deniedRead=await fetch(origin+"/api/projects/context",{method:"POST",headers:{cookie,origin,"content-type":"application/json"},
        body:JSON.stringify({...identity,selection:{projectId,...inspect,revision:5}})});
      assert.ok([403,409].includes(deniedRead.status));
      assert.ok(!(await deniedRead.text()).includes("13005"));
      for (const [i,text] of inputs.entries()) assert.equal(readFileSync(path.join(dir,i+".csv"),"utf8"),text);
      const after = (await fake.stats()).totalPhysicalRequests;
      await post("conversations/"+conversationId+"/chat",{runtimeEpoch:host.runtimeEpoch,chatKey:"blocked",content:"核对",
        managedFile:{path:saved.path,version:saved.version}},409);
      assert.equal((await fake.stats()).totalPhysicalRequests,after);
      console.log({refund,tools:n,expected});
    }
    const conv = await host.createManagedConversation();
    const conversationId = String(conv.id);
    const runtimeEpoch = host.runtimeEpoch;
    const dir = path.join(reports,"readonly");
    mkdirSync(dir);
    writeFileSync(path.join(dir,"one.txt"),"single version");
    const {projectId} = await post("projects/save",{action:"create",receipt:"ro",name:"仅分析",goal:"核对"});
    const {sources} = await post("projects/search",{kind:"conversation",exactId:conversationId});
    await post("projects/save",{action:"link",receipt:"link-ro",projectId,expectedRevision:1,
      source:{kind:"conversation",id:conversationId,version:sources[0].version}});
    await post("conversations/"+conversationId+"/workspace-access",{runtimeEpoch,analysis:true});
    const select = (params:object)=>post("projects/context",{conversationId,runtimeEpoch,
      selection:{projectId,revision:2,root:dir,write:false,includeFuture:false,...params}});
    const {directory} = await select({mode:"directoryPreview"});
    await select({mode:"directoryAllow",fingerprint:directory.fingerprint,read:true,disclose:true});
    assert.ok(host.canUseTool(conversationId,"managed_read"));
    assert.ok(!host.canUseTool(conversationId,"managed_create"));
    writeFileSync(path.join(dir,"two.txt"),"not authorized");
    assert.ok(!host.canUseTool(conversationId,"managed_read"));
    assert.equal(host.govDb.prepare("SELECT count(*) AS n FROM continuity_grants WHERE operation IN ('delegate','index')").get()?.n,0);
  } finally { await app.close(); }
} finally { await fake.stop(); rmSync(reports,{recursive:true,force:true}); removeTestScratch(root,"aegis-report-"); }
