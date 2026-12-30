import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { localReview } from "../../src/capabilities/workspace/local-review.ts";
import { gitMetadata } from "../../src/capabilities/workspace/git-review.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { openCognitiveFixture,tokens } from "../fakes/cognitive-fixture.ts";
import { launchReliableHeadlessBrowser } from "../support/cli-helpers.ts";
import { clickConsole,openChatThread } from "../support/browser-evidence.ts";
import { removeTestScratch } from "../support/scratch.ts";

const root=mkdtempSync(join(tmpdir(),"review-cases-"));
const dir=mkdtempSync(resolve("aegis-review-"));
const vault=join(root,"vault");
mkdirSync(vault);
const git=(...args:string[])=>execFileSync("git",["-c","core.autocrlf=false","-c","core.hooksPath="+vault,
  "-c","user.name=Fixture","-c","user.email=fixture@example.invalid",...args],{cwd:dir,windowsHide:true,
  env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key))),
    GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(root,"no-config")}}).toString().trim();
const put=(path:string,text:string|Buffer)=>writeFileSync(join(dir,path),text);
git("init","--initial-branch=study");
put("value.txt","before");
git("add","value.txt");
assert(!(await localReview(dir,"sample",[],"git")).commit);
put("old.txt","retained");
put("first.txt","duplicate");
put("second.txt","duplicate");
git("add","old.txt","first.txt","second.txt");
git("commit","-m","initial");
const commit=git("rev-parse","HEAD");
git("mv","old.txt","new.txt");
git("mv","first.txt","possible.txt");
git("rm","second.txt");
put("value.txt","staged");
git("add","value.txt");
put("value.txt","working");
put("other.txt","local");
put(".git/info/exclude","other.txt\n");
put("secret.txt","not-visible");
put("diagram.png",Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNwaVgFAAJ6AW/JrutGAAAAAElFTkSuQmCC","base64"));
put("static.gif",Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==","base64"));
put("bad.png","<svg/>");
put("active.svg","<svg/>");
const originalIndex=readFileSync(join(dir,".git/index"));
const originalHead=readFileSync(join(dir,".git/HEAD"));
const branchRead=gitMetadata(dir);
put(".git/HEAD",commit+"\n");
assert.throws(branchRead.confirm);
const detached=await localReview(dir,"sample",[],"git");
assert.equal(detached.commit,commit);
assert.equal(detached.branch,undefined);
put(".git/HEAD",originalHead);
const blob=git("rev-parse","HEAD:value.txt");
const changed=git("rev-parse",":value.txt");
execFileSync("git",["update-index","--index-info"],{cwd:dir,windowsHide:true,
  env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key))),
    GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(root,"no-config")},
  input:"100644 "+blob+" 2\tconflict.txt\n100644 "+changed+" 3\tconflict.txt\n"});
const conflict= (await localReview(dir,"sample",[],"git")).items.find(r=>r.path==="conflict.txt");
assert(conflict?.conflict);
await assert.rejects(()=>localReview(dir,"sample",[],"git",{path:conflict.path,version:conflict.version}));
const corrupt=Buffer.from(originalIndex);
const indexRead=gitMetadata(dir);
corrupt[20]=corrupt[20]!^1;
put(".git/index",corrupt);
assert.throws(indexRead.confirm);
await assert.rejects(()=>localReview(dir,"sample",[],"git"));
put(".git/index",originalIndex);
const huge=readFileSync(join(dir,"static.gif"));
huge.writeUInt16LE(4000,6);
put("huge.gif",huge);
put("large.png",Buffer.alloc(1024*1024+1));
console.log("PASS unborn branch, unresolved index stages and corrupt index refused");
if(process.platform==="linux" || process.platform==="win32") {
  git("repack","-ad");
  assert(!existsSync(join(dir,".git/objects",commit.slice(0,2),commit.slice(2))));
  assert.deepEqual(readFileSync(join(dir,".git/index")),originalIndex);
  await assert.rejects(localReview(dir,"sample",[],"git"));
  console.log("PASS packed commit, ordinary preview has no Git launcher");
}
git("config","filter.probe.clean","echo unexpected > invoked");
git("config","diff.external","echo unexpected > invoked");
put(".gitattributes","*.txt filter=probe");
const fake=await startFakeModelServer(join(root,"fake"));
const httpOnly=process.argv.length===3 && process.argv[2]==="--http-only";
try {
  const app=await openCognitiveFixture(join(root,"data"),vault,fake.baseUrl);
  let browser:Awaited<ReturnType<typeof launchReliableHeadlessBrowser>>|undefined;
  try {
    const {origin,host}=app;
    let cookie="";
    async function post(path:string,body:object,status=200,forwarded=false) {
      const res=await fetch(origin+"/api/"+path,{method:"POST",headers:{origin,cookie,"content-type":"application/json",
        ...(forwarded?{"x-forwarded-for":"127.0.0.1"}:{})},body:JSON.stringify(body)});
      if (!cookie) cookie=res.headers.get("set-cookie")!.split(";")[0]!;
      assert.equal(res.status,status,path);return res.json();
    }
    await post("auth/login",{token:tokens.owner});
    const conversationId=String((await host.createManagedConversation()).id);
    const identity={conversationId,runtimeEpoch:host.runtimeEpoch};
    const {projectId}=await post("projects/save",{action:"create",receipt:"create",name:"Review",goal:"核对"});
    const {sources}=await post("projects/search",{kind:"conversation",exactId:conversationId});
    await post("projects/save",{action:"link",receipt:"link",projectId,expectedRevision:1,
      source:{kind:"conversation",id:conversationId,version:sources[0].version}});
    const select=(mode:string,fields:object={},status=200,proxy=false)=>post("projects/context",{...identity,
      selection:{projectId,revision:3,mode,...fields}},status,proxy);
    const request={revision:2,root:dir,write:false,includeFuture:true};
    const {directory}=await select("directoryPreview",request);
    await select("directoryAllow",{...request,fingerprint:directory.fingerprint,read:true,disclose:true});
    const pictures="directoryPictures",changes="directoryGit";
    await select(changes,{},409,true);
    await select(pictures,{},409,true);
    const snapshot=(await select(changes)).directory;
    assert.equal(snapshot.commit,commit);
    assert.equal(snapshot.branch,"study");
    assert(!JSON.stringify(snapshot).includes("secret.txt"));
    assert(snapshot.items.some((r:{from?:string})=>r.from==="old.txt"));
    assert(snapshot.items.some((r:{path:string;from?:string})=>r.path==="possible.txt" && !r.from));
    assert(snapshot.items.some((r:{path:string;staged?:boolean;index?:string})=>r.path==="second.txt" && r.staged && !r.index));
    assert(snapshot.items.some((r:{outside?:boolean;path:string})=>r.outside && r.path==="other.txt"));
    const pick=(list:{items:{path:string;version:string}[]},path:string)=>({path,version:list.items.find(r=>r.path===path)!.version});
    const selected=pick(snapshot,"value.txt");
    const detail=(await select(changes,{selected})).directory;
    assert.deepEqual(detail.detail,{originals:"before",staged:"staged",working:"working"});
    const access=(await select("directoryGitAccess",{selected})).directory;
    assert.equal(access.reviewStamp,detail.reviewStamp);
    assert.deepEqual(access.items,[]);
    assert.equal(access.detail,undefined);
    await select(changes,{selected:{...selected,path:".git/config"}},409);
    const images=(await select(pictures)).directory;
    assert(!JSON.stringify(images).includes("active.svg"));
    assert(!JSON.stringify(images).includes("large.png"));
    await select(pictures,{selected:pick(images,"huge.gif")},409);
    await select(pictures,{selected:pick(images,"bad.png")},409);
    await select(pictures,{selected:pick(images,"static.gif")});
    assert(!JSON.stringify(await select("directoryFiles")).includes("diagram.png"));
    const image=pick(images,"diagram.png");
    await select("directoryInspect",{selected:[image]},409);
    if (!httpOnly) {
      browser=await launchReliableHeadlessBrowser();
      const page=browser.cdp;
      const equals=cookie.indexOf("=");
      await page.send("Emulation.setDeviceMetricsOverride",{width:1280,height:860,deviceScaleFactor:1,mobile:false});
      await page.send("Network.setCookie",{url:origin,name:cookie.slice(0,equals),value:cookie.slice(equals+1),httpOnly:true});
      await page.send("Page.navigate",{url:origin});
      await page.send("Page.bringToFront");
      const click=(s:string)=>clickConsole(page,s);
      await openChatThread(page,'[data-conversation-item="'+conversationId+'"]','[data-action=compact-context]');
      await page.waitFor("!!document.querySelector('[data-chat-project] summary')");
      await click("[data-chat-project] summary");
      await click("[data-managed-files] summary");
      await click("[data-review-git]");
      await page.waitFor("!!document.querySelector('[data-local-path=\"value.txt\"]')");
      await click('[data-local-path="value.txt"]');
      await page.waitFor("document.querySelector('[data-local-review]')?.innerText.includes('+ working')");
      assert(await page.evalJs("document.querySelector('[data-local-review]').innerText.includes('- before')"));
      assert.deepEqual(readFileSync(join(dir,".git/index")),originalIndex);
      assert(!existsSync(join(dir,"invoked")));
      assert.equal(readFileSync(join(dir,"value.txt"),"utf8"),"working");
      put("value.txt","later");
      await select(changes,{selected},409);
      await page.waitFor("!document.querySelector('[data-local-review] pre')");
      await click("[data-close-local]");
      await click("[data-review-pictures]");
      await page.waitFor("!!document.querySelector('[data-local-path=\"diagram.png\"]')");
      await click('[data-local-path="diagram.png"]');
      await page.waitFor("document.querySelector('[data-local-review] img')?.naturalWidth===1");
      await select("directoryStopRead");
      await page.waitFor("!document.querySelector('[data-local-review] img')");
      for (const denied of [await select(pictures,{selected:image},403),await select(changes,{},403)]) {
        assert.equal(denied.error,"project_forbidden");
        assert(!denied.directory);
      }
    }
    assert.equal((await fake.stats()).totalPhysicalRequests,0);
    assert.deepEqual(readFileSync(join(dir,".git/index")),originalIndex);
    assert(!existsSync(join(dir,"invoked")));
    console.log(httpOnly ? "PASS HTTP review only, browser NOT_RUN" : "PASS local Git and images, staged/working/rename, changed file, revocation, unchanged index and no dispatch");
  } finally {await browser?.close();await app.close()}
} finally {
  await fake.stop();
  rmSync(dir,{recursive:true,force:true});
  removeTestScratch(root,"review-cases-");
}
