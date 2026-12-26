import { verifyProjectReturn } from "../support/project-viewer.ts";
import { createResearchTask, finishResearchTask, startResearchTask } from "../../src/governance/research.ts";
import { createWatchStore } from "../../src/governance/watch.ts";
import { createResearchEvidence } from "../../src/runtime/research-evidence.ts";
import { createWatchEvidence } from "../../src/runtime/watch-evidence.ts";
import { intent, observe } from "../follow/store-fixture.ts";
import { reserveBudget, releaseBudgetReservation } from "../../src/governance/budget.ts";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { archiveCapture, archivePath } from "../../src/capabilities/cognitive/capture.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { revokeVaultPolicy } from "../../src/governance/vault-ledger.ts";
import { eventually, openCognitiveFixture, owner, router, tokens, triage } from "../fakes/cognitive-fixture.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser, MinimalCdpClient, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";

const { evidenceDir } = parseTestArgs(process.argv.slice(2));
const dataDir = mkdtempSync(path.join(tmpdir(), "aegis-projects-"));
const token = "SYNTHETIC_PROJECT_CONSOLE";
let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
let second: MinimalCdpClient | undefined;

async function input(page: MinimalCdpClient, selector: string, text: string) {
  await clickConsole(page, selector);
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "a", code: "KeyA", modifiers: 2, commands: ["selectAll"] });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2 });
  await page.send("Input.insertText", { text });
  assert.equal(await page.evalJs(`document.querySelector('${selector}').value`), text);
}

async function navigate(page: MinimalCdpClient, login = false, origin = web!.baseUrl, credential = token) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.navigate", { url: origin });
  if (login) {
    await input(page, "[data-login-token]", credential);
    await clickConsole(page, "[data-action=login]");
  }
  await clickConsole(page, "[data-nav-view=workspace]");
  await page.waitFor("document.querySelector('h1')?.innerText.includes('工作台')");
  await clickConsole(page, "[data-action=open-topics]");
  await page.waitFor("!!document.querySelector('[data-project-new]:enabled')");
}

async function focus(page: MinimalCdpClient) {
  await page.send("Page.bringToFront");
  await page.waitFor("document.visibilityState === 'visible'");
}

async function nextOption(page: MinimalCdpClient, selector: string) {
  await clickConsole(page, selector);
  for (const key of ["ArrowDown","Enter"]) {
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: key === "Enter" ? 13 : 40 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key });
  }
}

async function projectAction(page: MinimalCdpClient, title: string) {
  const selector = title.startsWith("确认")
    ? ".project-panel .project-actions:has(h2) + p + .project-actions > button:first-of-type"
    : ".project-panel .project-actions:has(h2) > button:last-of-type";
  await page.waitFor(`document.querySelector('${selector}')?.innerText.trim() === ${JSON.stringify(title)}`);
  await clickConsole(page, selector);
}

async function verifyHandoff(page: MinimalCdpClient, title: string, expected = ["不得联网", "缓存大小"], fieldCount = 6) {
  // Intercept only this page's clipboard boundary. Never overwrite the operator's clipboard.
  await page.evalJs(`(() => {
    window.testClipboard = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => {
        if (window.testDenyCopy) throw new DOMException("fixture", "NotAllowedError");
        window.testClipboard.push(text);
      }
    }});
  })()`);
  assert.equal(await page.evalJs("document.querySelectorAll('[data-project-handoff]').length"), 1);
  await clickConsole(page, "[data-project-handoff] summary");
  await page.waitFor("!!document.querySelector('[data-project-handoff][open]')", 2000);
  await reviewConsoleThemes(page, evidenceDir, fieldCount===6 ? "projects-handoff-form" : "pipeline-form", "[data-project-handoff]");
  await input(page, "[data-handoff-target]", "合成评审工具");
  await nextOption(page, "[data-handoff-purpose]");
  assert.equal(await page.evalJs("document.querySelector('[data-handoff-preview]').disabled"), true);
  assert.equal(await page.evalJs("document.querySelectorAll('[data-handoff-field]:checked').length"), 0);
  const count = await page.evalJs<number>("document.querySelectorAll('[data-handoff-field]').length");
  assert.equal(count, fieldCount);
  for (let i = 0; i < count; i++) await clickConsole(page, "[data-handoff-field]:not(:checked)");
  await clickConsole(page, "[data-handoff-lines]");
  await clickConsole(page, "[data-handoff-preview]");
  const first = await page.waitFor<string>("document.querySelector('[data-handoff-text]')?.textContent");
  for (const heading of ["目标阶段", "核实进展", "确认决定及原因", "有效限制", "待核实与下一步", "依据指针", title, ...expected]) {
    assert.ok(first.includes(heading), heading);
  }
  await nextOption(page, "[data-handoff-purpose]");
  await page.waitFor("!document.querySelector('[data-handoff-text]')");
  await clickConsole(page, "[data-handoff-preview]");
  const review = await page.waitFor<string>("document.querySelector('[data-handoff-text]')?.textContent");
  assert.ok(review.includes("独立评审"));
  assert.equal(await page.evalJs("window.testClipboard.length"), 0);
  await page.evalJs("window.testDenyCopy = true");
  await clickConsole(page, "[data-handoff-copy]");
  await page.waitFor("document.querySelector('[data-handoff-notice]')?.innerText.includes('复制失败')");
  assert.equal(await page.evalJs("document.querySelector('[data-handoff-text]').textContent"), review);
  assert.equal(await page.evalJs("document.querySelector('[data-handoff-copy]').disabled"), true);
  await reviewConsoleThemes(page, evidenceDir, fieldCount===6 ? "projects-handoff" : "pipeline-handoff", "[data-handoff-text]");
  await page.evalJs("window.testDenyCopy = false");
  await clickConsole(page, "[data-handoff-preview]");
  await clickConsole(page, "[data-handoff-copy]:enabled");
  await page.waitFor("document.querySelector('[data-handoff-notice]')?.innerText.includes('已复制')");
  assert.deepEqual(await page.evalJs("window.testClipboard"), [review]);
  assert.equal(await page.evalJs("JSON.stringify([location.href, localStorage, sessionStorage, history.state]).includes('合成评审工具')"), false);
  await page.evalJs("delete navigator.clipboard; delete window.testClipboard; delete window.testDenyCopy");
  await clickConsole(page, "[data-project-handoff] summary");
  console.log("Handoff PASS: six fields, purpose invalidation, clipboard rejection, re-confirmed page-local copy");
}

try {
  host = await AegisHostRuntime.start({
    dataDir, vault: new HostCredentialVault(), modelSlots: [], egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
  });
  web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: token });
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await watchConsole(cdp);
  await navigate(cdp, true);
  console.log((await cdp.send<{ product: string }>("Browser.getVersion")).product);
  await reviewConsoleThemes(cdp, evidenceDir, "projects-empty");
  await clickConsole(cdp, "[data-project-new]");
  await input(cdp, "[data-project-name]", "北斗离线检索");
  await input(cdp, "[data-project-goal]", "在离线环境中检索技术资料");
  await clickConsole(cdp, "[data-project-save]");
  await cdp.waitFor("!!document.querySelector('[data-project-edit]:enabled')");
  await input(cdp, "[data-project-quick]", "已建好索引");
  await clickConsole(cdp, "[data-project-confirm]");
  await cdp.waitFor("document.querySelector('article.project-entry')?.innerText.includes('已建好索引')");
  const start = performance.now();
  await input(cdp, "[data-project-quick]", "进展：完成首轮回归\n新决定：采用 Quartz 2.0\n新限制：不得联网\n待决：缓存大小");
  const boxes = ".project-entry > label > input[type=checkbox]";
  assert.deepEqual(await cdp.evalJs(`Array.from(document.querySelectorAll('${boxes}'), el => el.checked)`), [true, false, false, true]);
  await clickConsole(cdp, boxes + ":not(:checked)");
  await clickConsole(cdp, boxes + ":not(:checked)");
  await clickConsole(cdp, "[data-project-confirm]");
  await cdp.waitFor("document.querySelectorAll('article.project-entry').length === 5");
  console.log("Four lines, 1 field focus, 1 text insertion, 2 explicit choices, 1 confirmation, automated ms",
    Math.round(performance.now() - start));
  await reviewConsoleThemes(cdp, evidenceDir, "projects-detail", ".project-panel");
  await verifyHandoff(cdp, "北斗离线检索");
  await clickConsole(cdp, "[data-project-edit]");
  await input(cdp, "[data-project-goal]", "保留本地索引，优先支持中文");

  const target = await fetch("http://127.0.0.1:" + browser.debugPort + "/json/new?about:blank", { method: "PUT" });
  assert.equal(target.status, 200);
  second = await MinimalCdpClient.connect((await target.json()).webSocketDebuggerUrl);
  await second.send("Page.enable");
  await second.send("Runtime.enable");
  await watchConsole(second);
  await navigate(second);
  await clickConsole(second, "[data-project-id]");
  await clickConsole(second, "[data-project-edit]");
  const draft = "旧版草稿，先测英文";
  await input(second, "[data-project-goal]", draft);
  await focus(cdp);
  await clickConsole(cdp, "[data-project-save]");
  await cdp.waitFor("document.querySelector('.project-panel')?.innerText.includes('优先支持中文')");
  await focus(second);
  await clickConsole(second, "[data-project-save]");
  await second.waitFor("document.querySelector('[data-project-conflict]')?.innerText.includes('优先支持中文')");
  assert.equal(await second.evalJs("document.querySelector('[data-project-goal]').value"), draft);
  await reviewConsoleThemes(second, evidenceDir, "projects-conflict", "[data-project-conflict]");
  await clickConsole(second, "[data-project-conflict] button");
  await second.waitFor("!!document.querySelector('[data-project-edit]:enabled')");
  await second.send("Page.navigate", { url: "about:blank" });
  await navigate(second);
  await clickConsole(second, "[data-project-id]");
  await second.waitFor("document.querySelectorAll('article.project-entry').length === 5");
  const saved = await second.evalJs<string>("document.querySelector('.project-panel').innerText");
  for (const text of ["优先支持中文", "已建好索引", "完成首轮回归", "采用 Quartz 2.0", "不得联网", "缓存大小"]) {
    assert.ok(saved.includes(text), text);
  }
  assert.ok(!saved.includes(draft));
  await projectAction(second, "归档");
  await second.waitFor("document.querySelector('.project-panel').innerText.includes('不会删除原始资料或撤销来源授权')");
  await projectAction(second, "确认归档");
  await second.waitFor("document.querySelector('[data-project-id]:enabled')?.innerText.includes('已归档')");
  assert.equal(await second.evalJs("!!document.querySelector('[data-project-quick]')"), false);
  await projectAction(second, "恢复");
  await projectAction(second, "确认恢复");
  await second.waitFor("!!document.querySelector('[data-project-quick]:enabled')");
  assert.equal(await second.evalJs("document.querySelectorAll('article.project-entry').length"), 5);
  await focus(cdp);
  await cdp.waitFor("document.querySelector('.project-panel')?.innerText.includes('第 6 版')");
  await cdp.send("Network.enable");
  const offline = (value: boolean) => cdp.send("Network.emulateNetworkConditions", {
    offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });
  await offline(true);
  await cdp.waitFor("!document.querySelector('[data-project-quick]')");
  await offline(false);
  await cdp.waitFor("document.querySelectorAll('article.project-entry').length === 5");
  assert.equal(host.govDb.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n, 0);
  console.log("Projects PASS: no Vault, free text, four fields, stale edit, preserved draft, reopen, no reservations");
  second.close();
  await browser.close();
  browser = undefined;
  await web.close();
  web = undefined;
  await host.close();
  host = undefined;

  // Drive the actual intake pipeline separately from the zero-request ACL fixture.
  const started = performance.now();
  const pipelineVault = mkdtempSync(path.join(dataDir,"intake-vault-"));
  const intake = await startFakeModelServer(path.join(dataDir, "intake-model"));
  let pipeline: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
  try {
    pipeline = await openCognitiveFixture(path.join(dataDir, "pipeline"),
      pipelineVault, intake.baseUrl);
    browser = await launchReliableHeadlessBrowser();
    const page = browser.cdp;
    await watchConsole(page);
    await navigate(page, true, pipeline.origin, tokens.owner);
    await clickConsole(page, "[data-project-new]");
    await input(page, "[data-project-name]", "发布条件核对");
    await clickConsole(page, "[data-project-save]");
    for (const [sentence, expected] of [
      ["Windows 平台正式版最低要求 Python（别名：CPython、Py）3.12", ["minimum","Python","3.12","windows","正式版","CPython,Py"]],
      ["Linux 预览版要求 Orion 必须支持 TLS", ["capability","Orion","TLS","linux","预览版",""]],
      ["采用 Delta 2.0 和 Atlas 4.0", ["locked","","","","",""]],
      ["不采用 Delta 3.0", ["locked","","","","",""]],
    ] as const) {
      await input(page, "[data-project-quick]", "新决定："+sentence);
      await clickConsole(page, boxes);
      await clickConsole(page, ".project-entry details summary");
      await clickConsole(page, ".project-entry details input[type=checkbox]");
      assert.deepEqual(await page.evalJs("Array.from(document.querySelectorAll('[data-match-type],[data-match-field]'),e=>e.value)"),expected);
      await clickConsole(page, ".project-entry details input[type=checkbox]");
      assert.equal(await page.evalJs("document.querySelectorAll('[data-match-field]').length"),0);
      await clickConsole(page,"[data-project-confirm] + button");
      await page.waitFor("!document.querySelector('[data-project-confirm]')");
    }
    await input(page, "[data-project-quick]", "新决定：采用 Quartz 2.0");
    await clickConsole(page, boxes);
    await clickConsole(page, ".project-entry details summary");
    await clickConsole(page, ".project-entry details input[type=checkbox]");
    await clickConsole(page, "[data-project-confirm]");
    await page.waitFor("document.querySelector('article.project-entry')?.innerText.includes('Quartz')");
    await clickConsole(page, "[data-project-alerts]");
    await page.waitFor("!!document.querySelector('[data-project-alerts]:enabled:checked')");
    await intake.queue({scripts:[{modelId:router, kind:"text", text:JSON.stringify(triage("skim")),
      usage:{prompt_tokens:87,completion_tokens:13}}]});
    await clickConsole(page, "[data-nav-view=approvals]");
    await page.waitFor("!!document.querySelector('[data-action=open-capture]')");
    if (!await page.evalJs("!!document.querySelector('#batch-paste')")) await clickConsole(page, "[data-action=open-capture]");
    const announcement = "Preview release requires Quartz 3.0+.";
    await input(page, "#batch-paste", announcement);
    await page.waitFor("document.querySelector('#batch-paste').closest('form').textContent.includes('已识别 1 条内容')");
    await clickConsole(page, "[data-action=submit-capture]");
    await page.waitFor("document.querySelector('[data-capture-receipt]')?.textContent.includes('已接收 1 条')");
    await clickConsole(page, "#batch-paste");
    await page.send("Input.dispatchKeyEvent", {type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
    const db = pipeline.host.govDb;
    const runtime = pipeline.host;
    const actor = {...owner,vaultBinding:runtime.config.vaultWorkspace!.binding(db,owner).id};
    const now = Date.now();
    const question = "Maple 4.2 在 Windows 下是否实测？";
    const task = createResearchTask(db, { ...actor, now, runtimeEpoch:runtime.runtimeEpoch, receipt:"report", intentHash:sha256Hex(question),
      request:{entry:"chat", question, itemIds:[], pages:[], extraPages:[], materials:[], urls:[],
        target:{provider:"fake-local",modelId:"fixture",baseUrl:intake.baseUrl,slotName:"router"},
        tools:["locate"],maxTools:1,maxModels:1,maxCostMu:100,deadlineAt:now+60000}});
    const report = createResearchEvidence(runtime,actor).report(startResearchTask(db,task,now));
    finishResearchTask(db,task,{status:"partial",reason:"fixture",report:{...report,question},now});
    const spec = intent(task);
    spec.origin.gapIndex = report.nextChecks.indexOf("待复验：Maple 4.2 Windows");
    const originSnapshot = createWatchEvidence(runtime,actor,()=>{}).resolve(spec.origin);
    const watch = createWatchStore(db).create({...spec,now,originSnapshot,rule:{...spec.rule,subject:"Maple 4.2",scope:"",metric:"Quartz",unit:"版",threshold:"3.0"}});

    await eventually(async () => db.prepare("SELECT 1 FROM project_impacts").get());
    await clickConsole(page, "[data-nav-view=chat]");
    await page.waitFor("document.querySelectorAll('[data-project-highlight]').length === 1");
    await clickConsole(page, "[data-action=empty-new-conversation]");
    await page.waitFor("!!document.querySelector('[data-chat-project]')");
    await page.send("Page.reload");
    await page.waitFor("document.querySelector('[data-chat-project]') && document.querySelectorAll('[data-project-highlight]').length === 1");
    await reviewConsoleThemes(page,evidenceDir,"projects-returning-chat");
    await input(page, "[data-chat-input]", "未发送的核对草稿");
    // Simulate lost access on refresh, then restore the real endpoint.
    await page.evalJs(`(() => {
      const original = window.fetch;
      window.fetch = (url,...args) => String(url).endsWith('/projects/highlight')
        ? Promise.resolve(Response.json({ok:false},{status:403})) : original(url,...args);
      window.restoreHighlight = () => { window.fetch = original; window.dispatchEvent(new Event('focus')); };
      window.dispatchEvent(new Event('focus'));
    })()`);
    await page.waitFor("!document.querySelector('[data-project-highlight]')");
    await page.evalJs("window.restoreHighlight(); delete window.restoreHighlight");
    await page.waitFor("document.querySelectorAll('[data-project-highlight]').length === 1");
    assert.equal(await page.evalJs("document.activeElement === document.querySelector('[data-chat-input]')"),true);
    await clickConsole(page, "[data-project-highlight] button");
    await page.waitFor("document.querySelector('[data-project-impact] strong')?.innerText.includes('待核实')");
    assert.equal(await page.evalJs("document.querySelector('[data-project-impact] blockquote').textContent"), announcement);
    const originalQuote = await page.evalJs<{projectId:string;impactId:string;linkId:string;confirm:string}>(`(async()=>{
      const post = async (op,body) => (await fetch('/api/projects/'+op,{method:'POST',
        headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json();
      const {projectId,impactId,linkId} = (await post('highlight',{})).highlight;
      const selected = {projectId,impactId,linkId};
      return {...selected,confirm:(await post('quote',selected)).confirmation};
    })()`);
    assert.ok(originalQuote.confirm);
    for (const [i,value] of ["2.0","3.0"].entries()) {
      const quote = `Requires Quartz ${value}+.`;
      const heading = "Preview release:\n";
      observe(db,watch,"preview-"+i,{text:heading+quote,coverage:"extracted",now:now+(i+1)*60000,
        assessment:{value,quote,startByte:Buffer.byteLength(heading),endByte:Buffer.byteLength(heading+quote),reason:"fixture",status:i?"met":"unmet"}});
    }
    await eventually(async()=>db.prepare("SELECT 1 FROM project_observations WHERE impact_id IS NOT NULL LIMIT 1 OFFSET 1").get(),6000);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM project_impacts").get()?.n,1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM watch_reminders").get()?.n,1);
    assert.equal(await page.evalJs(`fetch('/api/projects/quote',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify(${JSON.stringify(originalQuote)})}).then(r=>r.status)`),409);
    console.log("PASS matching material and Watch, two observations, one card and one Watch reminder");
    await clickConsole(page, "[data-nav-view=chat]");
    await page.waitFor("document.querySelectorAll('[data-project-highlight]').length === 1");
    assert.equal(await page.evalJs("document.querySelector('[data-chat-input]').value"),"未发送的核对草稿");
    console.log("PASS one highlight on empty and returning chat, denied refresh, focus and draft preserved");
    await clickConsole(page, "[data-project-highlight] button");
    await page.waitFor("document.querySelector('[data-project-impact] strong')?.innerText.includes('待核实')");
    assert.equal(await page.evalJs("document.querySelector('[data-project-impact] blockquote').textContent"),"Requires Quartz 3.0+.");
    assert.equal(await page.evalJs("document.querySelectorAll('[data-project-impact]').length"),1);
    assert.equal(await page.evalJs("document.querySelector('[data-project-impact]').innerText.includes('预览或实验版本')"),true);
    // Hold one real preview response until the loading state is observable.
    await page.evalJs(`(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (String(args[0]).endsWith('/projects/quote')) {
          window.fetch = original;
          await new Promise(resolve => { window.releasePreview = resolve; });
        }
        return response;
      };
    })()`);
    for (const delayed of [true, false]) {
      const before = (await intake.stats()).totalPhysicalRequests;
      await clickConsole(page, "[data-project-impact] button", true);
      if (delayed) {
        await page.waitFor("!!window.releasePreview && document.querySelector('.project-quote [role=status]')?.innerText.includes('正在本地复核')");
        await page.evalJs("window.releasePreview(); delete window.releasePreview");
      }
      await page.waitFor("document.querySelector('.project-quote')?.innerText.includes('关注观察不外发')");
      assert.equal(await page.evalJs("document.querySelector('[data-quote-send]').disabled"),true);
      assert.equal((await intake.stats()).totalPhysicalRequests,before);
      await clickConsole(page, ".project-quote button:last-child");
      await page.waitFor("!document.querySelector('.project-quote')");
    }
    console.log("PASS Watch local-only terminal state, held and normal preview, zero model requests");
    await clickConsole(page, "[data-project-impact] button");
    await input(page, ".project-entry details[open] textarea", "正式版仍采用 Quartz 2.0");
    await clickConsole(page, "[data-project-confirm]");
    await page.waitFor("!document.querySelector('[data-project-impact]') && document.querySelector('article.project-entry')?.innerText.includes('正式版仍采用')");
    await clickConsole(page, "[data-nav-view=memory]");
    await page.waitFor("document.querySelector('[data-usage=today] [data-tokens]')?.dataset.tokens === '100'");
    assert.equal((await intake.stats()).totalPhysicalRequests, 1);
    await clickConsole(page, "[data-nav-view=workspace]");
    await clickConsole(page, "[data-action=open-topics]");
    await clickConsole(page, "[data-project-id]");
    await input(page,"[data-project-quick]","新限制：仅在隔离环境验证");
    await clickConsole(page,boxes);
    await clickConsole(page,"[data-project-confirm]");
    await page.waitFor("document.querySelector('.project-panel')?.innerText.includes('仅在隔离环境验证') && !document.querySelector('[data-project-confirm]')");
    await verifyHandoff(page, "发布条件核对", ["正式版仍采用 Quartz 2.0","仅在隔离环境验证"],3);
    await clickConsole(page, "[data-project-continue]");
    await clickConsole(page, "[data-chat-project] summary");
    await clickConsole(page, "[data-project-review]:enabled");
    await page.waitFor("document.querySelector('[data-project-payload]')?.textContent.includes('正式版仍采用 Quartz 2.0')");
    assert.equal(await page.evalJs("document.querySelector('[data-project-payload]').textContent.includes('仅在隔离环境验证')"),true);
    assert.equal(await page.evalJs("document.querySelector('[data-project-payload]').textContent.includes('Preview release')"),false);
    await clickConsole(page, "[data-project-consent]");
    await page.waitFor("!!document.querySelector('[data-project-revoke]')");
    await intake.queue({scripts:[{modelId:router,kind:"text",text:"已核对正式版",usage:{prompt_tokens:26,completion_tokens:4}}]});
    await input(page,"[data-chat-input]","继续核对");
    await clickConsole(page,"[data-action=send-chat]:enabled");
    await page.waitFor("document.querySelector('[data-chat-stream]')?.innerText.includes('已核对正式版')");
    await clickConsole(page,"[data-nav-view=memory]");
    await page.waitFor("document.querySelector('[data-usage=today] [data-tokens]')?.dataset.tokens === '130'");
    for (const [view,n] of [["current","30"],["lifetime","130"]]) {
      assert.equal(await page.evalJs(`document.querySelector('[data-usage=${view}] [data-tokens]').dataset.tokens`),n);
    }
    assert.equal((await intake.stats()).totalPhysicalRequests,2);
    const chat = db.prepare("SELECT conversation_id,owner_task_id FROM budget_reservations WHERE state='SETTLED' AND output_tokens=4").get()!;
    reserveBudget(db,{requestId:"demo-gap",runtimeEpoch:runtime.runtimeEpoch,conversationId:String(chat.conversation_id),
      ownerTaskId:String(chat.owner_task_id),purpose:"router",now:Date.now(),upperMu:1,binding:{}});
    await clickConsole(page,"div:has(+ [data-testid=usage-summary]) > button");
    await page.waitFor("document.querySelector('[data-usage=current]')?.innerText.includes('在途或发送未知 1 笔')");
    assert.equal(await page.evalJs("document.querySelector('[data-usage=today] [data-tokens]').dataset.tokens"),"130");
    releaseBudgetReservation(db,{requestId:"demo-gap",reason:"unsent",evidenceRef:"fixture-only",now:Date.now()});
    console.log("PASS intake → correction → handoff → new chat → 130 tokens and 1 gap");
    await clickConsole(page, "[data-nav-view=workspace]");
    await clickConsole(page, "[data-action=open-topics]");
    await clickConsole(page, "[data-project-id]");
    for (const [kind,viewer] of [
      ["conversation","document.querySelector('[data-chat-stream]')?.innerText.includes('已核对正式版')"],
      ["research","document.querySelector('[data-research-status]')?.innerText.includes('Maple 4.2')"],
      ["watch","document.querySelector('[data-watch-detail]')?.innerText.includes('Maple 4.2')"]
    ] as const) {
      if (kind !== "conversation") {
        await clickConsole(page, "[data-project-picker] summary");
        await page.evalJs(`(() => { const select = document.querySelector('[data-project-picker] select');
          select.value='${kind}'; select.dispatchEvent(new Event('change',{bubbles:true})); })()`);
        await clickConsole(page, "[data-project-picker] form button");
        await clickConsole(page, "[data-project-result]");
        await clickConsole(page, "[data-project-link]");
      }
      const link = await eventually(async()=>db.prepare("SELECT link_id FROM project_sources WHERE kind=? AND substr(link_id,1,5)='link_' AND detached_at IS NULL").get(kind));
      await verifyProjectReturn(page,String(link.link_id),viewer);
      console.log("PASS project return",kind);
    }
    assert.equal((await intake.stats()).totalPhysicalRequests,2);
    // Link a non-empty conversation, then advance its tail before navigating from the project.
    await clickConsole(page,"[data-nav-view=chat]");
    await clickConsole(page,"[data-action=new-conversation]");
    await page.waitFor("!!document.querySelector('[data-chat-input]') && !document.querySelector('[data-chat-stream]')?.innerText.includes('已核对正式版')");
    const message = async (answer:string) => {
      await intake.queue({scripts:[{modelId:router,kind:"text",text:answer}]});
      await input(page,"[data-chat-input]","核对"+answer);
      await clickConsole(page,"[data-action=send-chat]:enabled");
      await page.waitFor(`Array.from(document.querySelectorAll('.chat-answer[data-chat-entry]')).some(el=>el.innerText.includes('${answer}'))`);
    };
    await message("原会话依据");
    await clickConsole(page,"[data-chat-project] summary");
    await clickConsole(page,"[data-chat-choose]");
    await clickConsole(page,"[data-chat-link]");
    const pinned = await eventually(async()=>db.prepare("SELECT link_id,version_ref FROM project_sources WHERE kind='conversation' AND version_ref<>'empty' AND detached_at IS NULL").get());
    await message("后来追加的记录");
    await clickConsole(page,"[data-nav-view=workspace]");
    await clickConsole(page,"[data-action=open-topics]");
    await clickConsole(page,"[data-project-id]");
    await verifyProjectReturn(page,String(pinned.link_id),
      `document.activeElement.dataset.chatEntry==='${String(pinned.version_ref).split(":")[0]}' && document.activeElement.innerText.includes('原会话依据')`);
    await clickConsole(page,"[data-nav-view=chat]");
    await page.waitFor("document.querySelector('[data-chat-stream]')?.innerText.includes('后来追加的记录')");
    assert.equal(await page.evalJs("document.activeElement.hasAttribute('data-chat-entry')"),false);
    assert.equal((await intake.stats()).totalPhysicalRequests,4);
    console.log("PASS pinned conversation entry after later turn");
    const inbox = pipeline.cognitive.console(owner.principalId,owner.scopeId);
    assert.equal(inbox.capture(announcement,"auto")[0]?.duplicate,true);
    const note = "独立笔记，不关联项目。";
    await intake.queue({scripts:[{modelId:router,kind:"text",text:JSON.stringify(triage("skim"))}]});
    const id = inbox.capture(note,"note")[0]!.id;
    const independent = await eventually(async()=>inbox.item(id)?.status==="READY" && inbox.item(id));
    assert.ok(independent);
    assert.ok(independent.source?.includes(note));
    assert.ok(independent.triage?.takeaways.includes("Stable Quartz concepts"));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM wiki_all_proposals WHERE origin_id=?").get(id)?.n,0);
    await clickConsole(page,"[data-nav-view=approvals]");
    await clickConsole(page,'[data-cognitive-item="'+id+'"]');
    await page.waitFor("document.querySelector('[data-inbox-detail]')?.innerText.includes('Stable Quartz concepts')");
    // A later, distinct preview is inapplicable. Keep the corrected decision unchanged.
    await intake.queue({scripts:[{modelId:router,kind:"text",text:JSON.stringify(triage("skim"))}]});
    const previewId = inbox.capture("Preview release requires Quartz 4.0+.","auto")[0]!.id;
    await eventually(async()=>db.prepare("SELECT 1 FROM project_impacts WHERE disposition='open'").get(),10000);
    await eventually(async()=>inbox.item(previewId)?.status==="READY",10000);
    for (const itemId of [previewId, id]) {
      await clickConsole(page, '[data-cognitive-item="'+itemId+'"]');
      await page.waitFor(`document.querySelector('[data-inbox-detail="${itemId}"] .reading-analysis') !== null`);
      assert.equal(await page.evalJs("document.querySelectorAll('[data-inbox-detail] [data-link-material]').length"), 1);
    }
    await clickConsole(page,"[data-nav-view=workspace]");
    await clickConsole(page,"[data-action=open-topics]");
    await clickConsole(page,"[data-project-id]");
    await page.waitFor("document.querySelector('[data-project-impact] blockquote')?.innerText.includes('4.0')");
    await clickConsole(page,"[data-project-impact] button:nth-of-type(2)");
    await page.waitFor("!document.querySelector('[data-project-impact]')");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM project_impacts WHERE disposition='kept'").get()?.n,1);
    const projectId = String(db.prepare("SELECT project_id FROM projects").get()?.project_id);
    type Project = ReturnType<ReturnType<typeof import("../../src/governance/project-store.ts").createProjectStore>["get"]>;
    const submit = async <T extends object>(p:MinimalCdpClient, op:string, data:object, expected=200) => {
      const result = await p.evalJs<{code:number;data:T & {error?:string}}>(`fetch('/api/projects/${op}',{method:'POST',
        headers:{'content-type':'application/json'},body:JSON.stringify(${JSON.stringify(data)})})
        .then(async r=>({code:r.status,data:await r.json()}))`);
      assert.equal(result.code,expected,op+" "+result.data.error);
      return result.data;
    };
    const detail = async (p:MinimalCdpClient) => (await submit<{project:Project}>(p,"detail",{projectId})).project;
    const progress = {kind:"progress",status:"confirmed",origin:"implemented",body:"编译通过"};
    await submit(page,"save",{projectId,expectedRevision:(await detail(page)).revision,action:"entries",receipt:"progress",
      entries:[progress,{kind:"pending",status:"proposed",origin:"external_claim",body:"外部建议升级，待核实"}]});
    const old = await detail(page);
    const prior = old.entries.find(e=>e.kind==="progress");
    assert.ok(prior);
    assert.ok(old.entries.some(e=>e.origin==="external_claim" && e.status==="proposed"));
    const tab = await fetch("http://127.0.0.1:"+browser.debugPort+"/json/new?about:blank",{method:"PUT"});
    second = await MinimalCdpClient.connect((await tab.json()).webSocketDebuggerUrl);
    await second.send("Page.enable");
    await second.send("Runtime.enable");
    await navigate(second,false,pipeline.origin);
    assert.equal((await detail(second)).revision,old.revision);
    const edit = {projectId,expectedRevision:old.revision,action:"entries",entries:[
      {...progress,entryId:prior.entryId,expectedVersion:prior.version,body:"仅隔离构建通过"}]};
    await submit(second,"save",{...edit,receipt:"correction"});
    await submit(page,"save",{...edit,receipt:"stale"},409);
    second.close();
    second=undefined;
    await browser.close();
    browser=undefined;
    await pipeline.close();
    pipeline=undefined;
    pipeline=await openCognitiveFixture(path.join(dataDir,"pipeline"),pipelineVault,intake.baseUrl);
    browser=await launchReliableHeadlessBrowser();
    const reopened = browser.cdp;
    await navigate(reopened,true,pipeline.origin,tokens.owner);
    const current = await detail(reopened);
    assert.equal(current.history.filter(e=>e.entryId===prior.entryId).length,2);
    assert.ok(current.history.some(e=>e.body===progress.body));
    const plan = {projectId,expectedRevision:current.revision,purpose:"review",target:"Editor",fourLines:false,
      fields:["goal",...current.entries.filter(e=>e.origin!=="external_claim").map(e=>e.entryId)]};
    const preview = await submit<{text:string;confirmation:string}>(reopened,"handoff",plan);
    for (const marker of ["仅隔离构建通过","仅在隔离环境验证","正式版仍采用"]) assert.ok(preview.text.includes(marker));
    assert.doesNotMatch(preview.text,/外部建议升级/);
    await clickConsole(reopened,"[data-project-id]");
    await clickConsole(reopened,'[data-project-open="'+pinned.link_id+'"]');
    await reopened.waitFor("document.activeElement?.innerText.includes('原会话依据') && document.activeElement.hasAttribute('data-chat-entry')");
    assert.equal(await reopened.evalJs("document.querySelector('[data-chat-stream]').scrollHeight <= document.querySelector('[data-chat-stream]').clientHeight"),true);
    await intake.queue({scripts:[{modelId:router,kind:"text",text:"继续验证。".repeat(400)+"验证结束"}]});
    await input(reopened,"[data-chat-input]","继续");
    await clickConsole(reopened,"[data-action=send-chat]:enabled");
    await reopened.waitFor(`(() => { const s=document.querySelector('[data-chat-stream]');
      return s.innerText.includes('验证结束') && s.scrollHeight>s.clientHeight && s.scrollHeight-s.clientHeight-s.scrollTop < 48 })()`);
    await clickConsole(reopened,"[data-nav-view=workspace]");
    await clickConsole(reopened,"[data-action=open-topics]");
    await clickConsole(reopened,"[data-project-new]");
    await input(reopened,"[data-project-name]","另一个项目");
    await clickConsole(reopened,"[data-project-save]");
    await reopened.waitFor("document.querySelector('.project-panel h2')?.innerText.includes('另一个项目')");
    assert.equal(await reopened.evalJs("document.querySelector('.project-panel').innerText.includes('来源或权限已变化')"),false);
    pipeline.host.govDb.exec("UPDATE scopes SET scope_epoch=scope_epoch+1 WHERE scope_id='scope:default'");
    await submit(reopened,"handoff",{...plan,confirm:preview.confirmation},409);
    assert.equal((await intake.stats()).totalPhysicalRequests,7);
    console.log("PASS same fixture duplicate, separate note, correction 409, restart, stale copy 409, automated ms",Math.round(performance.now()-started));
  } finally {
    second?.close();
    second=undefined;
    await browser?.close();
    browser = undefined;
    await pipeline?.close();
    await intake.stop();
  }
  const fake = await startFakeModelServer(path.join(dataDir, "fake"));
  const root = mkdtempSync(path.join(dataDir, "synthetic-vault-"));
  let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
  try {
    fixture = await openCognitiveFixture(path.join(dataDir, "with-vault"), root, fake.baseUrl);
    const { host: runtime } = fixture;
    const db = runtime.govDb;
    const workspace = runtime.config.vaultWorkspace!;
    const identity = { ...owner, vaultBinding: workspace.binding(db, owner).id };
    const store = createCognitiveStore(db);
    browser = await launchReliableHeadlessBrowser();
    const page = browser.cdp;
    await watchConsole(page);
    await navigate(page, true, fixture.origin, tokens.owner);
    await clickConsole(page, "[data-project-new]");
    await input(page, "[data-project-name]", "应用兼容性验证");
    await clickConsole(page, "[data-project-save]");
    await input(page, "[data-project-quick]", "新决定：采用 Quartz 2.0");
    await clickConsole(page, boxes);
    await clickConsole(page, ".project-entry details summary");
    await clickConsole(page, ".project-entry details input[type=checkbox]");
    await clickConsole(page, "[data-project-confirm]");
    await page.waitFor("document.querySelector('article.project-entry')?.innerText.includes('Quartz')");
    await clickConsole(page, "[data-project-alerts]");
    await page.waitFor("!!document.querySelector('[data-project-alerts]:enabled:checked')");
    const text = "工具发布说明。BuildKit requires Quartz >= 3.0.";
    const hash = sha256Hex(text);
    const { item } = store.enqueue(identity, { kind: "batch_paste", title: "兼容性公告", text, hash, url: null });
    const id = item.item_id;
    const raw = archivePath(item, hash, "UTC");
    assert.ok(store.updateItem(identity, id, "QUEUED", "FETCHING", { raw_rel_path: raw, fetched_at: Date.now() }));
    archiveCapture(root, workspace.writer(db, owner, "UTC"), store.getItem(identity, id)!, false, "UTC");
    assert.ok(store.updateItem(identity, id, "FETCHING", "TRIAGING", { capture_text: null }));
    assert.ok(store.updateItem(identity, id, "TRIAGING", "LINKING", {}));
    assert.ok(store.updateItem(identity, id, "LINKING", "READY", {}));
    await eventually(async () => db.prepare("SELECT 1 FROM project_impacts").get(), 6000);
    await clickConsole(page, "[data-nav-view=chat]");
    await page.waitFor("document.querySelectorAll('[data-project-highlight]').length === 1");
    await clickConsole(page, "[data-project-highlight] button");
    await page.waitFor("document.querySelector('[data-project-impact]')?.innerText.includes('Quartz')");
    await clickConsole(page, "[data-project-impact] button", true);
    await page.waitFor("!!document.querySelector('[data-quote-send]:enabled')");
    assert.equal((await fake.stats()).totalPhysicalRequests, 0);
    assert.ok(await page.evalJs("document.querySelector('.project-quote').innerText.includes('cognitive-fixture-router')"));
    await reviewConsoleThemes(page, evidenceDir, "projects-impact", "[data-project-impact]");
    await page.evalJs(`(() => {
      const original = window.fetch;
      window.fetch = async (url, init) => {
        const response = await original(url,init);
        if (url === '/api/projects/quote' && JSON.parse(init.body).cancel) {
          window.fetch = original;
          window.quoteClosed = response.ok;
        }
        return response;
      };
    })()`);
    await clickConsole(page, ".project-quote button:last-child");
    await page.waitFor("window.quoteClosed === true && !document.querySelector('.project-quote')");
    await clickConsole(page, "[data-project-impact] button", true);
    await page.waitFor("!!document.querySelector('[data-quote-send]:enabled')");
    assert.equal((await fake.stats()).totalPhysicalRequests, 0);
    await fake.queue({watchMarkers:["应用兼容性验证","工具发布说明","兼容性公告","采用 Quartz 2.0","BuildKit","aegis-project-context"],
      scripts:[{kind:"text",modelId:router,text:"最低要求可能高于现有版本，请检查适用范围。"}]});
    await clickConsole(page,"[data-quote-send]");
    await page.waitFor("!!document.querySelector('[data-quote-answer],.project-quote [role=alert]')");
    assert.equal(await page.evalJs("document.querySelector('[data-quote-answer]')?.textContent"), "最低要求可能高于现有版本，请检查适用范围。");
    assert.deepEqual((await fake.stats()).records[0]?.markerHits,{"采用 Quartz 2.0":1,BuildKit:1});
    await reviewConsoleThemes(page,evidenceDir,"projects-quote-result",".project-quote");
    assert.equal(await page.evalJs("JSON.stringify([location.href,localStorage,sessionStorage]).includes('BuildKit')"),false);
    assert.equal(await page.evalJs("!!document.querySelector('[data-quote-send]')"),false);
    await clickConsole(page, "[data-project-impact] button");
    const editor = ".project-entry details[open] textarea";
    await input(page, editor, "采用 Quartz 3.0");
    assert.equal(await page.evalJs("document.querySelectorAll('[data-project-impact] button:enabled').length"), 0);
    await clickConsole(page, "[data-project-confirm] + button");
    await page.waitFor("document.querySelector('[data-project-impact] button:enabled') && !document.querySelector('.project-entry details[open] textarea')");
    assert.ok(await page.evalJs("document.querySelector('[data-project-impact]').innerText.includes('Quartz 2.0')"));
    await clickConsole(page, "[data-project-impact] button:nth-of-type(3)");
    await page.waitFor("!document.querySelector('[data-project-impact]')");
    await clickConsole(page, "[data-nav-view=chat]");
    await clickConsole(page, "[data-action=empty-new-conversation]");
    await clickConsole(page, "[data-chat-project] summary");
    await clickConsole(page, "[data-chat-choose]");
    await clickConsole(page, "[data-chat-link]");
    await page.waitFor("document.querySelector('[data-chat-project]')?.innerText.includes('Quartz')");
    await reviewConsoleThemes(page,evidenceDir,"projects-chat","[data-chat-project]");
    await page.send("Page.reload");
    await page.waitFor("document.querySelector('[data-chat-project] summary')?.innerText.includes('应用兼容性验证')");
    await clickConsole(page, "[data-chat-project] summary");
    await clickConsole(page, "[data-chat-unlink]");
    await page.waitFor("!!document.querySelector('[data-chat-choose]')");
    await page.send("Page.reload");
    await page.waitFor("document.querySelector('[data-chat-project] summary')?.innerText.trim()==='关联项目 · 继续到新对话'");
    assert.equal(await page.evalJs("!!document.querySelector('[data-chat-unavailable]')"),false);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM conversation_sources WHERE source_type='project_context'").get()?.n,0);
    await clickConsole(page, "[data-nav-view=approvals]");
    await clickConsole(page, "[data-cognitive-item]");
    await clickConsole(page, "[data-link-material]");
    await nextOption(page, ".project-select");
    await clickConsole(page, ".project-select + button");
    await page.waitFor("document.querySelector('[data-inbox-detail]')?.innerText.includes('已关联到项目')");
    await clickConsole(page, "[data-nav-view=workspace]");
    await clickConsole(page, "[data-action=open-topics]");
    await clickConsole(page, "[data-project-id]");
    await page.waitFor("!!document.querySelector('[data-project-open]:enabled')");
    const sourceTop = await page.evalJs<number>(`(() => {
      const button = document.querySelector('[data-project-open]');
      button.focus();
      button.scrollIntoView({block: 'center', behavior: 'instant'});
      button.closest('[data-view-panel=workspace]').scrollTop -= 70;
      return button.getBoundingClientRect().top;
    })()`);
    assert.equal(await page.evalJs("document.activeElement?.hasAttribute('data-project-open')"),true);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter" });
    await page.waitFor("!!document.querySelector('[data-inbox-detail]')");
    await page.evalJs("history.back()");
    await page.waitFor("document.activeElement?.hasAttribute('data-project-open')");
    assert.ok(Math.abs(await page.evalJs<number>("document.activeElement.getBoundingClientRect().top") - sourceTop) <= 2,
      "return should restore the linked material's viewport position");
    await clickConsole(page, "[data-project-open]");
    await page.waitFor("!!document.querySelector('[data-inbox-detail]')");
    await page.evalJs("history.back()");
    await page.waitFor("document.activeElement?.hasAttribute('data-project-open')");
    await clickConsole(page, "[data-project-unlink]");
    await clickConsole(page, "[data-project-unlink-confirm]");
    await page.waitFor("!document.querySelector('[data-project-open]')");
    await clickConsole(page, "[data-project-picker] summary");
    await nextOption(page, "[data-project-picker] select");
    await clickConsole(page, "[data-project-picker] form button");
    await clickConsole(page, "[data-project-result]");
    await input(page, "[data-project-excerpt]", "BuildKit requires Quartz >= 3.0.");
    await clickConsole(page, "[data-project-link]");
    await page.waitFor("document.querySelector('article.project-entry')?.innerText.includes('外部声明')");
    await reviewConsoleThemes(page, evidenceDir, "projects-linked", ".project-activity");
    const tab = await fetch("http://127.0.0.1:" + browser.debugPort + "/json/new?about:blank", { method: "PUT" });
    second = await MinimalCdpClient.connect((await tab.json()).webSocketDebuggerUrl);
    await second.send("Page.enable");
    await second.send("Runtime.enable");
    await watchConsole(second);
    await navigate(second, false, fixture.origin);
    await clickConsole(second, "[data-project-id]");
    await second.waitFor("!!document.querySelector('[data-project-open]')");
    revokeVaultPolicy(db, identity);
    // Click the stale row before switching focus or waiting for polling.
    await clickConsole(second,"[data-project-open]");
    await second.waitFor("document.querySelector('.project-panel')?.innerText.includes('来源版本或权限已变化')");
    assert.equal(await second.evalJs("!!document.querySelector('[data-inbox-detail]')"),false);
    for (const target of [page,second]) {
      await focus(target);
      await target.waitFor("document.querySelectorAll('article.project-entry').length === 1");
      assert.equal(await target.evalJs("document.querySelector('.project-panel').textContent.includes('BuildKit')"), false);
      assert.equal(await target.evalJs("!!document.querySelector('[data-project-open]')"), false);
    }
    assert.equal((await fake.stats()).totalPhysicalRequests, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_reservations WHERE owner_task_id NOT LIKE 'cognitive:quote:%'").get()?.n, 0);
    console.log("Projects PASS: synthetic material, one highlight, confirmed single quote, ignore, link, back focus, unlink, excerpt, two-tab revocation");
    await focus(page);
    await clickConsole(page,"[data-project-continue]");
    await clickConsole(page,"[data-chat-project] summary");
    await page.waitFor("document.querySelector('[data-chat-project] summary')?.innerText.includes('仅关联')");
    await clickConsole(page,"[data-project-review]:enabled");
    await page.waitFor("document.querySelector('[data-project-payload]')?.textContent.includes('Quartz')");
    assert.equal(await page.evalJs("document.querySelector('[data-project-payload]').textContent.includes('BuildKit')"),false);
    await reviewConsoleThemes(page,evidenceDir,"projects-consent","[data-chat-project]");
    await clickConsole(page,"[data-project-consent]");
    await page.waitFor("!!document.querySelector('[data-project-revoke]')");
    const sendChunks = async (chunks:string[])=>{
      await fake.queue({watchMarkers:["aegis-project-context","BuildKit"],scripts:[
        {kind:"text",modelId:router,chunks,chunkDelayMs:1100}]});
      await input(page,"[data-chat-input]","请核对当前决定");
      await clickConsole(page,"[data-action=send-chat]:enabled");
      await page.waitFor("document.querySelector('[data-live-partial-text]')?.innerText.includes("+JSON.stringify(chunks[0])+")");
    };
    await sendChunks(["已核对","第一项","符合要求"]);
    const answer = "已核对第一项符合要求";
    await page.waitFor("!document.querySelector('[data-live-partial-text]') && document.querySelector('[data-chat-stream]').innerText.includes('"+answer+"')");
    await page.send("Page.reload");
    await page.waitFor("document.querySelector('[data-chat-stream]')?.innerText.includes('"+answer+"')");
    await clickConsole(page,"[data-chat-project] summary");
    const beforePage = (await fake.stats()).totalPhysicalRequests;
    await clickConsole(page,"[data-project-page]:enabled");
    await page.waitFor("document.querySelector('[data-chat-project] summary')?.innerText.includes('仅关联')");
    assert.equal((await fake.stats()).totalPhysicalRequests,beforePage);
    assert.equal(await page.evalJs("document.querySelector('[data-chat-stream]').innerText.includes('"+answer+"')"),false);
    await clickConsole(page,"[data-chat-project] summary");
    await clickConsole(page,"[data-project-review]:enabled");
    await page.waitFor("document.querySelector('[data-project-payload]')?.textContent.includes('Quartz')");
    await clickConsole(page,"[data-project-consent]");
    await page.waitFor("!!document.querySelector('[data-project-revoke]')");
    await sendChunks(["重新核对","暂缓处理","禁止推送尾段"]);
    await clickConsole(page,"[data-project-revoke]");
    await page.waitFor("document.body.innerText.includes('已撤销背景授权')");
    await eventually(async()=>db.prepare("SELECT count(*) n FROM budget_reservations WHERE state='SETTLED' AND owner_task_id NOT LIKE 'cognitive:quote:%'").get()?.n===2);
    assert.equal(await page.evalJs("document.body.innerText.includes('禁止推送尾段')"),false);
    await page.send("Page.reload");
    await page.waitFor("document.querySelector('[data-chat-unavailable]')?.innerText.includes('请新建对话继续')");
    assert.equal(await page.evalJs("!!document.querySelector('[data-chat-project]') || document.body.innerText.includes('禁止推送尾段')"),false);
    const revoked = db.prepare("SELECT conversation_id FROM conversation_sources WHERE source_type='project_context' ORDER BY rowid DESC LIMIT 1").get()!;
    const origin = fixture.origin;
    const login = await fetch(origin+"/api/auth/login", {method:"POST",headers:{origin,"content-type":"application/json"},
      body:JSON.stringify({token:tokens.observer})});
    assert.equal(login.status,200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const forbidden = await fetch(origin+"/api/conversations/"+revoked.conversation_id+"/snapshot",{headers:{cookie}});
    assert.equal(forbidden.status,403);
    assert.doesNotMatch(await forbidden.text(),/应用兼容性验证|revokedSourceCount|Quartz/);
    const denied = async (conversationId:string) => {
      const response = await fetch(origin+"/api/projects/context",{method:"POST",headers:{origin,cookie,"content-type":"application/json"},
        body:JSON.stringify({conversationId,runtimeEpoch:fixture!.host.runtimeEpoch})});
      assert.equal(response.status,403);
      return response.json();
    };
    assert.deepEqual(await denied(String(revoked.conversation_id)),await denied("999999999"));
    console.log("PASS project streaming, unlink, midstream revoke, generic warning after reload and foreign denial");
  } finally {
    second?.close();
    await browser?.close();
    browser = undefined;
    await fixture?.close();
    await fake.stop();
  }
} finally {
  second?.close();
  await browser?.close();
  await web?.close();
  await host?.close();
  await rmDirWithRetry(dataDir);
}
