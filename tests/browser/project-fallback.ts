import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { archiveCapture, archivePath } from "../../src/capabilities/cognitive/capture.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { revokeVaultPolicy } from "../../src/governance/vault-ledger.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { projectSources } from "../../src/runtime/project-sources.ts";
import { eventually, openCognitiveFixture, owner, tokens } from "../fakes/cognitive-fixture.ts";
import { captureConsole, clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser, MinimalCdpClient, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";

const { evidenceDir } = parseTestArgs(process.argv.slice(2));
const root = mkdtempSync(path.join(tmpdir(), "aegis-project-fallback-"));
const fake = await startFakeModelServer(path.join(root, "fake"));
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
try {
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await watchConsole(cdp);
  await cdp.send("Page.addScriptToEvaluateOnNewDocument",{source:`(() => {
    window.markerLogged = false;
    for (const name of ["debug","info","log","warn","error"]) {
      const original = console[name];
      console[name] = (...args) => {
        if (args.some(a => /严格档隔离标记|离线接续标记/.test(String(a)))) window.markerLogged = true;
        original.apply(console,args);
      };
    }
  })()`});
  async function checkStorage() {
    await cdp.waitFor("!!navigator.serviceWorker.controller", 20000);
    assert.equal(await cdp.evalJs(`(async () => {
      const names = await caches.keys();
      if (!names.length || names.includes("aegispi-static-fixture-old") || window.markerLogged) return false;
      const sensitive = /严格档隔离标记|离线接续标记/;
      if (sensitive.test(JSON.stringify([decodeURI(location.href),history.state,localStorage,sessionStorage]))) return false;
      for (const name of names) {
        const cache = await caches.open(name);
        for (const key of await cache.keys()) {
          if (new URL(key.url).pathname.startsWith("/api/") || sensitive.test(decodeURI(key.url)) ||
              sensitive.test(await (await cache.match(key)).text())) return false;
        }
      }
      return true;
    })()`),true);
  }
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const click = (selector: string) => clickConsole(cdp, selector);
  const input = async (selector: string, text: string) => {
    await click(selector);
    await cdp.send("Input.insertText", { text });
  };
  async function projects() {
    await click("[data-nav-view=workspace]");
    await cdp.waitFor("!!document.querySelector('[data-action=open-topics]')");
    if (await cdp.evalJs("document.querySelector('[data-action=open-topics]').getAttribute('aria-expanded')==='false'"))
      await click("[data-action=open-topics]");
    await cdp.waitFor("!!document.querySelector('fieldset.project-panel:not(:disabled)')");
  }
  async function login(token: string) {
    await input("[data-login-token]", token);
    await click("[data-action=login]");
    await projects();
  }
  async function create(title: string) {
    await click("[data-project-new]:enabled");
    await input("[data-project-name]", title);
    await input("[data-project-goal]", "核对数据导出边界");
    await click("[data-project-save]");
    await cdp.waitFor("!!document.querySelector('[data-project-edit]:enabled')");
    assert.equal(await cdp.evalJs("document.querySelector('[data-project-alerts]').disabled"), true);
    await click("[data-project-picker] summary");
    await cdp.waitFor("document.querySelector('[data-project-picker]')?.innerText.includes('当前可关联对话')");
    assert.deepEqual(await cdp.evalJs("Array.from(document.querySelectorAll('[data-project-picker] option:enabled'), o=>o.value)"), ["conversation"]);
    assert.equal(await cdp.evalJs("document.querySelectorAll('[data-project-picker] option:disabled').length"), 4);
  }

  // Reopen the same disposable data directory against A, B, then the original A.
  const data = path.join(root,"switch");
  let oldId = "", newId = "";
  for (const phase of ["original","other","return"]) {
    const vault = path.join(root,phase === "other" ? "B" : "A");
    mkdirSync(vault,{recursive:true});
    const fixture = await openCognitiveFixture(data,vault,fake.baseUrl);
    try {
      const access = projectSources(fixture.host,owner);
      const db = fixture.host.govDb;
      const store = createProjectStore(db,()=>true,access);
      const save = (command: Parameters<typeof store.save>[1]) => store.save(owner,command);
      const page = "wiki/topics/Test.md";
      if (phase !== "return") writeFileSync(path.join(vault,page),"Synthetic " + phase);
      const wiki = access.resolve("wiki",page)!;
      assert.ok(wiki);
      const source = {kind:"wiki",id:page,version:wiki.version};
      if (phase === "original") oldId = save({action:"create",name:"Original",goal:"",receipt:"first"}).projectId;
      const enable = {action:"alerts",enabled:true,receipt:"enable",projectId:oldId,expectedRevision:1} as const;
      assert.equal(save(enable).revision,2);
      if (phase === "original") {
        save({action:"link",projectId:oldId,source,receipt:"first-link",expectedRevision:2});
        assert.equal(store.get(owner,oldId).sources.length,1);
        continue;
      }
      const old = store.get(owner,oldId);
      assert.equal(old.revision,3);
      assert.equal(old.sources.length,0);
      assert.equal(old.vaultUnavailable,phase === "other");
      if (phase === "other") {
        assert.throws(()=>save({...enable,expectedRevision:3,receipt:"retry"}),/project_vault_mismatch/);
        assert.throws(()=>save({action:"link",source,projectId:oldId,expectedRevision:3,receipt:"wrong"}),/project_vault_mismatch/);
        await cdp.send("Page.navigate",{url:fixture.origin});
        await login(tokens.owner);
        await click("[data-project-id]");
        await cdp.waitFor("document.querySelector('.project-panel')?.innerText.includes('切回原目录')");
        await click("[data-project-picker] summary");
        assert.deepEqual(await cdp.evalJs("Array.from(document.querySelectorAll('[data-project-picker] option:enabled'),o=>o.value)"),["conversation"]);
        await click("[data-project-new]:enabled");
        await input("[data-project-name]","Second");
        await click("[data-project-save]");
        await cdp.waitFor("document.querySelectorAll('[data-project-id]').length===2");
        newId = store.list(owner).find(p=>p.name==="Second")!.projectId;
        await click("[data-project-alerts]:enabled");
        await cdp.waitFor("document.querySelector('[data-project-alerts]')?.checked");
        save({action:"link",projectId:newId,source,expectedRevision:2,receipt:"second-link"});
        assert.equal(store.get(owner,newId).sources.length,1);
        await click("[data-action=logout]");
        await cdp.waitFor("!!document.querySelector('[data-login-token]')");
      } else {
        assert.equal(store.get(owner,newId).vaultUnavailable,true);
        assert.equal(store.get(owner,newId).sources.length,0);
        save({action:"link",projectId:oldId,source,expectedRevision:3,receipt:"fresh"});
        assert.equal(store.get(owner,oldId).sources.length,1);
        assert.equal(db.prepare("SELECT count(*) n FROM project_sources WHERE detached_at IS NOT NULL").get()?.n,2);
        assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
      }
    } finally { await fixture.close(); }
  }
  assert.equal((await fake.stats()).totalPhysicalRequests,0);
  console.log("PASS GEM-005 A/B/A, two projects, replay, manual relink, 0 calls");

  const draftVault = mkdtempSync(path.join(root,"draft-vault-"));
  const drafts = await openCognitiveFixture(path.join(root,"drafts"),draftVault,fake.baseUrl);
  let second: MinimalCdpClient | undefined;
  try {
    const replace = async (page: MinimalCdpClient, selector: string, text: string) => {
      await clickConsole(page,selector);
      await page.send("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"a",code:"KeyA",modifiers:2,commands:["selectAll"]});
      await page.send("Input.dispatchKeyEvent",{type:"keyUp",key:"a",code:"KeyA",modifiers:2});
      await page.send("Input.insertText",{text});
      assert.equal(await page.evalJs(`document.querySelector('${selector}').value`),text);
    };
    const focus = async (page: MinimalCdpClient) => {
      await page.send("Page.bringToFront");
      await page.waitFor("document.visibilityState === 'visible' && !!document.querySelector('[data-project-id]')");
    };
    await cdp.send("Page.navigate",{url:drafts.origin});
    await login(tokens.owner);
    await click("[data-project-new]:enabled");
    await input("[data-project-name]","草稿保护");
    await click("[data-project-save]");
    const quick = "[data-project-quick]", confirm = "[data-project-confirm]";
    const box = ".project-entry > label > input[type=checkbox]";
    const editor = ".project-entry details[open] textarea";
    const raw = "新决定：采用 Quartz 2.0\n新决定：备选";
    await input(quick,raw);
    await click(box);
    await click(".project-entry details summary");
    await input(".project-entry details input:not([type])","保留原因");
    await click(".project-entry details input[type=checkbox]");
    await replace(cdp,quick,"进展：插行\n"+raw);
    assert.equal(await cdp.evalJs("document.querySelector('[data-project-confirm]').disabled"),true);
    await captureConsole(cdp,evidenceDir,"draft-reparse");
    await click("[data-project-reparse] + button");
    assert.equal(await cdp.evalJs("document.querySelector('[data-project-quick]').value"),raw);
    assert.equal(await cdp.evalJs("document.querySelector('.project-entry details input:not([type])').value"),"保留原因");
    assert.equal(await cdp.evalJs("document.querySelector('[data-match-field=value]').value"),"2.0");
    await replace(cdp,quick,raw.split("\n").reverse().join("\n"));
    await click("[data-project-reparse]");
    assert.equal(await cdp.evalJs("document.querySelectorAll('.project-entry input:checked').length"),0);
    await clickConsole(cdp,box,true);
    await click(".project-entry details summary");
    await click(".project-entry details input[type=checkbox]");
    await click(confirm);
    await cdp.waitFor("document.querySelector('article.project-entry')?.innerText.includes('Quartz')");
    await click("[data-project-alerts]");
    await cdp.waitFor("!!document.querySelector('[data-project-alerts]:checked:enabled')");

    const db = drafts.host.govDb, workspace = drafts.host.config.vaultWorkspace!;
    const identity = { ...owner, vaultBinding:workspace.binding(db,owner).id };
    const store = createCognitiveStore(db);
    const text = "BuildKit requires Quartz >= 3.0.", hash = sha256Hex(text);
    const {item} = store.enqueue(identity,{kind:"batch_paste",title:"兼容性公告",text,hash,url:null});
    const id = item.item_id;
    assert.ok(store.updateItem(identity,id,"QUEUED","FETCHING",{raw_rel_path:archivePath(item,hash,"UTC"),fetched_at:Date.now()}));
    archiveCapture(draftVault,workspace.writer(db,owner,"UTC"),store.getItem(identity,id)!,false,"UTC");
    assert.ok(store.updateItem(identity,id,"FETCHING","TRIAGING",{capture_text:null}));
    assert.ok(store.updateItem(identity,id,"TRIAGING","LINKING",{}));
    assert.ok(store.updateItem(identity,id,"LINKING","READY",{}));
    await eventually(async()=>db.prepare("SELECT 1 FROM project_impacts").get(),6000);
    await click("[data-project-id]:enabled");
    await click("[data-project-impact] button");
    await replace(cdp,editor,"替代草稿");
    assert.equal(await cdp.evalJs("document.querySelector('[data-project-impact] blockquote')?.textContent"),text);
    assert.equal(await cdp.evalJs("document.querySelectorAll('[data-project-impact] button:disabled').length"),4);
    await captureConsole(cdp,evidenceDir,"draft-evidence");
    revokeVaultPolicy(db,identity);
    await cdp.evalJs("window.dispatchEvent(new Event('focus'))");
    await cdp.waitFor("!document.querySelector('[data-project-impact]') && !!document.querySelector('.project-entry details[open] textarea')");
    assert.equal(await cdp.evalJs(`document.querySelector('${editor}').value`),"替代草稿");
    assert.equal(await cdp.evalJs("document.body.textContent.includes('BuildKit')"),false);
    await click(confirm+" + button");
    console.log("PASS GEM-027/029 read-only evidence, revocation, insert, cancel and reorder");

    await input(quick,"新增条目草稿");
    const tab = await fetch("http://127.0.0.1:"+browser.debugPort+"/json/new?about:blank",{method:"PUT"});
    second = await MinimalCdpClient.connect((await tab.json()).webSocketDebuggerUrl);
    await second.send("Page.enable");
    await second.send("Runtime.enable");
    await watchConsole(second);
    await second.send("Emulation.setDeviceMetricsOverride",{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await second.send("Page.navigate",{url:drafts.origin});
    await clickConsole(second,"[data-nav-view=workspace]");
    await clickConsole(second,"[data-action=open-topics]");
    await clickConsole(second,"[data-project-id]");
    await replace(second,quick,"另一页进展");
    await clickConsole(second,confirm);
    await second.waitFor("document.querySelectorAll('article.project-entry').length===2");
    await focus(cdp);
    await click(confirm);
    await cdp.waitFor("document.querySelector('[data-project-conflict]')?.innerText.includes('另一页进展')");
    await click("[data-project-rebase]");
    assert.equal(await cdp.evalJs("document.querySelector('[data-project-quick]').value"),"新增条目草稿");
    await click(confirm);
    await cdp.waitFor("document.querySelectorAll('article.project-entry').length===3");
    const correct = "article.project-entry:has(p:last-child:nth-of-type(2)) button";
    await click(correct);
    await replace(cdp,editor,"旧页纠正");
    await focus(second);
    await second.waitFor("document.querySelectorAll('article.project-entry').length===3");
    await clickConsole(second,correct);
    await replace(second,editor,"新决定");
    await clickConsole(second,confirm);
    await second.waitFor("document.querySelector('article.project-entry')?.innerText.includes('新决定')");
    await focus(cdp);
    await click(confirm);
    await cdp.waitFor("document.querySelector('[data-project-conflict]')?.innerText.includes('不能直接覆盖')");
    assert.equal(await cdp.evalJs("!!document.querySelector('[data-project-rebase], [data-project-confirm]:enabled')"),false);
    assert.equal(await cdp.evalJs(`document.querySelector('${editor}').value`),"旧页纠正");
    await captureConsole(cdp,evidenceDir,"draft-conflict");
    await click("[data-project-conflict] button");
    await cdp.waitFor("document.querySelector('article.project-entry')?.innerText.includes('新决定') && !document.querySelector('[data-project-conflict]')");
    // An unrelated append advances the project revision only. Reconfirm the same decision.
    await click(correct);
    await replace(cdp,editor,"核对后纠正");
    await focus(second);
    await replace(second,quick,"补充无关进展");
    await clickConsole(second,confirm);
    await second.waitFor("document.querySelectorAll('article.project-entry').length===4");
    await focus(cdp);
    await click(confirm);
    await cdp.waitFor("document.querySelector('[data-project-conflict]')?.innerText.includes('补充无关进展')");
    await click("[data-project-rebase]");
    assert.equal(await cdp.evalJs(`document.querySelector('${editor}').value`),"核对后纠正");
    await click(confirm);
    await cdp.waitFor("document.querySelector('article.project-entry')?.innerText.includes('核对后纠正')");
    assert.equal(await cdp.evalJs("document.querySelectorAll('article.project-entry').length"),4);
    await click("[data-project-new]:enabled");
    await input("[data-project-name]","MySQL");
    await click("[data-project-save]");
    await input(quick,"进展：锁已学完\n下一步：慢 SQL");
    await click(confirm);
    await cdp.waitFor("document.querySelectorAll('article.project-entry').length===2");
    await click("[data-project-continue]:enabled");
    await click("[data-chat-project] summary");
    await input("[data-chat-input]","保留本地草稿");
    await click("[data-project-remember-review]:enabled");
    await cdp.waitFor("document.querySelector('[data-project-facts]')?.textContent.includes('慢 SQL')");
    await click("[data-project-remember]:enabled");
    await cdp.waitFor("document.querySelector('[data-chat-project] summary')?.innerText.includes('已带背景')");
    assert.equal(await cdp.evalJs("document.querySelector('[data-chat-input]').value"),"保留本地草稿");
    await reviewConsoleThemes(cdp,evidenceDir,"project-continuation","[data-chat-project]");
    const count = () => drafts.host.govDb.prepare("SELECT count(*) n FROM conversation_sources WHERE source_type='project_context'").get()?.n;
    assert.equal(count(),1);
    await click("[data-project-page]:enabled");
    await eventually(async()=>count()===2);
    await cdp.waitFor("document.querySelector('[data-chat-project]:not([open]) summary')?.innerText.includes('已带背景')");
    assert.equal(drafts.host.govDb.prepare("SELECT count(*) n FROM continuity_grants").get()?.n,1);
    await click("[data-chat-project] summary");
    await click("[data-project-withdraw]");
    await cdp.waitFor("document.body.innerText.includes('已撤销背景授权')");
    assert.equal((await fake.stats()).totalPhysicalRequests,0);
    await click("[data-action=logout]");
    await cdp.waitFor("!!document.querySelector('[data-login-token]')");
    console.log("PASS GEM-028 two tabs, new entry retry, stale correction blocked and unchanged target retried, 0 calls");
  } finally { second?.close(); await drafts.close(); }

  mkdirSync(path.join(root,"vault"));
  const strict = await openCognitiveFixture(path.join(root,"strict"),path.join(root,"vault"),fake.baseUrl,
    undefined,{ strict:true, now:Date.now() });
  try {
    await cdp.send("Page.navigate", { url: strict.origin + "/offline.html" });
    await cdp.waitFor("document.body?.innerText.includes('本机 AegisPi 服务离线')");
    await cdp.evalJs("caches.open('aegispi-static-fixture-old').then(c=>c.put('/api/projects/detail',new Response('严格档隔离标记'))).then(()=>true)");
    await cdp.send("Page.navigate", { url: strict.origin });
    await login(tokens.owner);
    await create("严格档隔离标记");
    await reviewConsoleThemes(cdp, evidenceDir, "strict-project", "[data-project-picker]");
    await click("[data-action=logout]");
    await login(tokens.observer);
    await checkStorage();
    await cdp.waitFor("document.querySelector('.project-panel [role=alert]')?.innerText.includes('访问权限')");
    assert.equal(await cdp.evalJs("!!document.querySelector('[data-project-new]:disabled')"), true);
    assert.equal(await cdp.evalJs("document.body.innerText.includes('严格档隔离标记')"), false);
    await reviewConsoleThemes(cdp, evidenceDir, "observer-denied", ".project-panel");
    strict.host.govDb.prepare("UPDATE scopes SET allowed_principals_json=?,scope_epoch=scope_epoch+1 WHERE scope_id='scope:default'")
      .run(JSON.stringify(["owner","observer"]));
    await click(".project-panel [data-project-new] + button");
    await cdp.waitFor("!!document.querySelector('[data-project-new]:enabled')");
    assert.equal(await cdp.evalJs("!!document.querySelector('.project-panel [role=alert], [data-project-id]')"), false);
    await create("独立身份记录");
    assert.equal(await cdp.evalJs("document.body.innerText.includes('严格档隔离标记')"), false);
    assert.equal((await fake.stats()).totalPhysicalRequests, 0);
    await click("[data-action=logout]");
    await cdp.waitFor("!!document.querySelector('[data-login-token]')");
    console.log("PASS strict, observer denied then granted, isolated project, conversation only, 0 calls");
  } finally { await strict.close(); }

  const vault = new HostCredentialVault();
  const router = "fallback-router", summary = "fallback-summary";
  vault.registerSlot({ slotId:"fixture", provider:"fake-local", allowedBaseUrls:[fake.baseUrl],
    allowedModelIds:[router,summary], priceVersion:"fixture" }, "SYNTHETIC_FALLBACK_MODEL");
  const slot = { provider:"fake-local", baseUrl:fake.baseUrl, credentialSlotId:"fixture", outboundAuthorized:true,
    contextWindow:8192, maxTokens:512, priceSchedule:{ priceVersion:"fixture", inputPerMTokMu:0, outputPerMTokMu:0,
      syntheticFixedUpperMu:100, syntheticFixedActualMu:60 } };
  const host = await AegisHostRuntime.start({ dataDir:path.join(root,"plain"), vault, egressPolicy:{stage:3},
    smtpConfig:{host:"127.0.0.1",port:9,fromAddress:"fixture@local.test"},
    modelSlots:[{...slot,slotName:"router",modelId:router},{...slot,slotName:"summary",modelId:summary,pool:"summary"}] });
  try {
    const web = await startWebServer({ host, uiMode:"stage2", port:0, consoleToken:tokens.owner });
    try {
      await cdp.send("Page.navigate", { url:web.baseUrl });
      await login(tokens.owner);
      const marker = "离线接续标记";
      await create(marker);
      await input("[data-project-quick]", "已完成本地格式检查");
      await click("[data-project-confirm]");
      await cdp.waitFor("document.querySelector('article.project-entry')?.innerText.includes('已完成本地格式检查')");
      await click("[data-project-continue]");
      await cdp.waitFor("document.querySelector('[data-chat-project] summary')?.innerText.includes('仅关联')");
      await fake.queue({watchMarkers:[marker,"aegis-project-context"], scripts:[
        {kind:"text",modelId:router,text:"本轮回复保留"},
        {kind:"text",modelId:summary,text:"invalid-summary-json"}]});
      await input("[data-chat-input]", "本轮对话测试");
      await click("[data-action=send-chat]:enabled");
      await cdp.waitFor("document.querySelector('[data-chat-stream]')?.innerText.includes('本轮回复保留')");
      await cdp.evalJs("window.confirm = () => true");
      await click("[data-chat-project]:not([open]) summary");
      await click("[data-action=conversation-handoff]:enabled");
      await cdp.waitFor("document.body.innerText.includes('未能生成交接，可在当前对话继续')");
      assert.equal(await cdp.evalJs("document.querySelector('[data-chat-stream]').innerText.includes('本轮回复保留')"),true);
      assert.equal(host.govDb.prepare("SELECT count(*) n FROM audit_events WHERE event_type='conversation_handoff_created'").get()?.n,0);
      await projects();
      await click("[data-project-id]:enabled");
      await click("[data-project-handoff] summary");
      await input("[data-handoff-target]", "本地合成助手");
      await click("[data-handoff-purpose]");
      for (const key of ["ArrowDown","Enter"]) {
        await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key,code:key,windowsVirtualKeyCode:key==="Enter"?13:40});
        await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key,code:key});
      }
      for (let i=0;i<2;i++) await click("[data-handoff-field]:not(:checked)");
      await click("[data-handoff-preview]");
      const preview = await cdp.waitFor<string>("document.querySelector('[data-handoff-text]')?.textContent");
      for (const part of [marker,"已完成本地格式检查","目标阶段","核实进展","确认决定及原因","有效限制","待核实与下一步","依据指针","未包含"]) assert.ok(preview.includes(part),part);
      assert.doesNotMatch(preview,/本轮回复保留|invalid-summary-json/);
      await cdp.evalJs("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.testCopy=text}}}); true");
      await click("[data-handoff-copy]:enabled");
      await cdp.waitFor("document.querySelector('[data-handoff-notice]')?.innerText.includes('已复制')");
      assert.equal(await cdp.evalJs("window.testCopy"), preview);
      await reviewConsoleThemes(cdp,evidenceDir,"summary-fallback","[data-handoff-notice]");
      await checkStorage();
      const stats = await fake.stats();
      assert.deepEqual(stats.records.map(r=>r.model),[router,summary]);
      assert.ok(stats.records.every(r=>!r.markerHits?.[marker] && !r.markerHits?.["aegis-project-context"]));
      console.log("PASS E11 malformed summary, original retained, six fields copied locally, router 1 summary 1 export 0");
    } finally { await browser.close(); browser = undefined; await web.close(); }
  } finally { await host.close(); }
} finally {
  await browser?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
