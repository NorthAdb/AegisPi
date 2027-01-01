import { reserveBudget } from "../../src/governance/budget.ts";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openCognitiveFixture, owner, router, tokens } from "../fakes/cognitive-fixture.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { captureConsole, clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";

const { evidenceDir } = parseTestArgs(process.argv.slice(2));
const dataDir = mkdtempSync(path.join(tmpdir(), "aegis-usage-"));
const fake = await startFakeModelServer(path.join(dataDir, "fake"));
let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
try {
  fixture = await openCognitiveFixture(path.join(dataDir, "host"), mkdtempSync(path.join(dataDir, "vault-")), fake.baseUrl);
  const { host, origin } = fixture;
  browser = await launchReliableHeadlessBrowser();
  const page = browser.cdp;
  await watchConsole(page);
  await page.send("Emulation.setDeviceMetricsOverride", { width:1280, height:800, deviceScaleFactor:1, mobile:false });
  await page.send("Page.navigate", { url:origin });
  const login = async () => {
    await clickConsole(page, "[data-login-token]");
    await page.send("Input.insertText", { text:tokens.owner });
    await clickConsole(page, "[data-action=login]");
    await page.waitFor("!!document.querySelector('[data-nav-view=chat]')");
  };
  await login();
  await page.send("Page.reload");
  await page.waitFor("!!document.querySelector('[data-action=empty-new-conversation]')");
  const { cookies } = await page.send<{cookies:{expires:number;httpOnly:boolean;sameSite:string}[]}>("Network.getCookies", {urls:[origin]});
  const cookie = cookies.find(c => c.httpOnly && c.sameSite === "Strict");
  assert.ok(cookie && Math.abs(cookie.expires - Date.now()/1000 - 30*86400) < 120);
  await page.send("Page.navigate", { url:"about:blank" });
  await page.waitFor("location.href==='about:blank'");
  await page.send("Page.navigate", { url:origin });
  await page.waitFor("!!document.querySelector('[data-action=empty-new-conversation]')");
  await page.send("Emulation.setEmulatedMedia", { features:[
    {name:"prefers-color-scheme",value:"dark"}, {name:"prefers-reduced-motion",value:"reduce"},
  ] });
  await page.evalJs("window.aegisTheme.set('system')");
  assert.equal((await captureConsole(page, evidenceDir, "usage-system")).theme, "dark");
  await page.send("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled:true });
  const point = await page.waitFor<{x:number;y:number}>(`(() => {
    const r = document.querySelector('[data-open-drawer]').getBoundingClientRect();
    return r.width && {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  await page.send("Input.dispatchTouchEvent", { type:"touchStart",touchPoints:[point] });
  await page.send("Input.dispatchTouchEvent", { type:"touchEnd",touchPoints:[] });
  await page.waitFor("!!document.querySelector('[data-mobile-drawer]')");
  await clickConsole(page, "[data-close-drawer]");
  await page.send("Emulation.setTouchEmulationEnabled", { enabled:false });
  await page.send("Emulation.setDeviceMetricsOverride", { width:1280, height:800, deviceScaleFactor:1, mobile:false });
  console.log("PASS session TTL, reopen, system theme and touch");
  await clickConsole(page, "[data-nav-view=memory]");
  await page.waitFor("document.querySelector('[data-testid=usage-summary]')?.innerText.includes('未选择')");
  await clickConsole(page, "[data-action=show-usage]");
  await page.waitFor("document.activeElement?.textContent === 'Token 用量' && document.activeElement.getBoundingClientRect().top < innerHeight / 2");
  await clickConsole(page, "[data-nav-view=chat]");
  assert.equal(await page.evalJs("document.querySelectorAll('.chat-composer').length"),0);
  await reviewConsoleThemes(page,evidenceDir,"usage-empty");
  const projects = createProjectStore(host.govDb, actor => actor.principalId === owner.principalId);
  for (let i = 0; i < 24; i++) {
    projects.save(owner, { action:"create", receipt:"dense-" + i,
      name:"兼容性验证 " + i + " " + "SyntheticProject".repeat(6), goal:"核对平台和依赖版本".repeat(12) });
  }
  await page.send("Page.reload");
  const recent = 'section[aria-label="我的项目"] button';
  await page.waitFor(`document.querySelectorAll('${recent}').length === 2`);
  await reviewConsoleThemes(page,evidenceDir,"usage-recent");
  await clickConsole(page,recent);
  await page.waitFor("document.querySelectorAll('[data-project-id]').length === 24 && !!document.querySelector('[data-project-quick]')");
  await reviewConsoleThemes(page,evidenceDir,"usage-dense",".project-panel");
  assert.equal(await page.evalJs(`(() => {
    const group = document.querySelector('.project-switcher');
    return group.scrollHeight > group.clientHeight && group.clientHeight <= innerHeight / 4 + 1 &&
      group.scrollWidth === group.clientWidth && group.querySelectorAll('[aria-pressed=true]').length === 1;
  })()`), true);
  await clickConsole(page,"[data-nav-view=chat]");
  await page.waitFor("!!document.querySelector('[data-action=empty-chat-input]')");
  console.log("PASS dense projects, long titles and recent navigation");
  await fake.queue({scripts:[{kind:"text",modelId:router,chunks:["收到合成测试"],usage:{prompt_tokens:127,completion_tokens:29}}]});
  const marker = "SYNTHETIC_USAGE_".repeat(9);
  await clickConsole(page, "[data-action=empty-chat-input]");
  await page.send("Input.insertText", { text:marker });
  await clickConsole(page,"[data-nav-view=workspace]");
  await clickConsole(page,"[data-nav-view=chat]");
  await page.waitFor(`document.querySelector('[data-action=empty-chat-input]')?.value === ${JSON.stringify(marker)}`);
  assert.equal(await page.evalJs("JSON.stringify([location.href,localStorage,sessionStorage,history.state]).includes('SYNTHETIC_USAGE_')"), false);
  // Let the host commit the first creation, but lose its acknowledgement once.
  await page.evalJs(`(() => {
    const original = window.fetch;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (args[1]?.method === 'POST' && new URL(response.url).pathname === '/api/conversations' && response.ok) {
        await new Promise(resolve => { window.releaseAck = resolve; });
        window.fetch = original;
        throw new TypeError('synthetic lost acknowledgement');
      }
      return response;
    };
  })()`);
  await clickConsole(page,"[data-action=empty-chat-input]");
  await page.send("Input.dispatchKeyEvent", { type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13 });
  await page.send("Input.dispatchKeyEvent", { type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13 });
  await page.waitFor("!!window.releaseAck");
  await page.send("Input.dispatchKeyEvent", { type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13 });
  await page.send("Input.dispatchKeyEvent", { type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13 });
  await page.evalJs("window.releaseAck()");
  await page.waitFor("document.body.innerText.includes('结果待确认')");
  const draft = "document.querySelector('[data-action=empty-chat-input]')?.value";
  assert.equal(await page.evalJs(draft), marker);
  // Retry the same creation, then fail only the first message before it reaches the host.
  await page.evalJs(`(() => {
    const original = window.fetch;
    window.fetch = async (url, init) => {
      if (init?.method === 'POST' && String(url).endsWith('/chat')) {
        window.fetch = original;
        return Response.json({ok:false, message:'合成首发失败'}, {status:503});
      }
      return original(url, init);
    };
  })()`);
  await clickConsole(page,"[data-action=empty-send-chat]:enabled");
  await page.waitFor("document.body.innerText.includes('合成首发失败')");
  assert.equal(await page.evalJs(draft), marker);
  // A navigation refresh now sees the committed conversation. It must not
  // replace the first-message editor before the user retries.
  await clickConsole(page,"[data-nav-view=workspace]");
  await page.waitFor("document.querySelectorAll('[data-conversation-item]').length === 1");
  await clickConsole(page,"[data-nav-view=chat]");
  await page.waitFor("!!document.querySelector('[data-action=empty-chat-input], .chat-composer')");
  assert.equal(await page.evalJs(draft), marker);
  assert.equal((await fake.stats()).totalPhysicalRequests,0);
  const pendingResponse = async (first:boolean) => {
    const input = first?draft:"document.querySelector('[data-chat-input]').value";
    const expected = await page.evalJs(input);
    await page.evalJs(`(() => {
      const original = window.fetch;
      window.pendingKey = null;
      window.fetch = async (url, init) => {
        if (init?.method === 'POST' && String(url).endsWith('/chat')) {
          window.fetch = original;
          window.pendingKey = JSON.parse(init.body).chatKey;
          return Response.json({ok:true,code:'pending_reconcile',status:'PENDING_RECONCILE',
            chatKey:window.pendingKey}, {status:202});
        }
        return original(url,init);
      };
    })()`);
    await clickConsole(page,first?"[data-action=empty-send-chat]:enabled":"[data-action=send-chat]:enabled");
    await page.waitFor("window.pendingKey && !!document.querySelector('[data-action=empty-send-chat]:enabled,[data-chat-input]:not([readonly])')");
    const retained = await page.evalJs(`Object.entries(sessionStorage).filter(([k,v])=>k.includes(':retry:') && v.includes(window.pendingKey)).length`);
    console.log("202",first?"first":"existing","retry slots",retained);
    assert.equal(retained,first?2:1);
    assert.equal(await page.evalJs(input),expected);
    await page.waitFor("document.querySelector('[data-task-facts]')?.innerText.includes('接纳未知')");
  };
  await pendingResponse(true);
  await page.send("Page.reload");
  await page.waitFor("document.querySelector('[data-task-facts]')?.innerText.includes('接纳未知')");
  assert.equal(await page.evalJs(draft),marker);
  assert.equal((await fake.stats()).totalPhysicalRequests,0);
  const lostThenLate = async (first:boolean, total:number) => {
    const send = first ? "[data-action=empty-send-chat]:enabled" : "[data-action=send-chat]:enabled";
    const field = first ? "[data-action=empty-chat-input]" : "[data-chat-input]";
    await page.evalJs(`(() => {
      const original = window.fetch;
      window.receipts = [];
      window.releaseChat = null;
      window.fetch = async (url,init) => {
        const response = await original(url,init);
        if (init?.method === 'POST' && String(url).endsWith('/chat')) {
          const {chatKey,status,submissionId} = await response.clone().json();
          window.receipts.push({chatKey,status,submissionId});
          if (window.receipts.length === 1) throw new TypeError('lost chat acknowledgement');
          window.fetch = original;
          await new Promise(resolve => {window.releaseChat = resolve});
        }
        return response;
      };
    })()`);
    await clickConsole(page,send);
    await page.waitFor("document.body.innerText.includes('提交结果待确认')");
    await page.waitFor("document.querySelector('[data-task-facts]')?.innerText.includes('已受理')");
    await clickConsole(page,"[data-task-facts] summary");
    await page.waitFor("!!document.querySelector('[data-task-facts][open] button')");
    await page.waitFor(`(() => {
      const facts = document.querySelector('[data-task-facts][open]');
      if (facts?.innerText.includes('已记录回答')) return true;
      if (facts && !facts.innerText.includes('正在核对')) facts.querySelector('button').click();
      return false;
    })()`,15000);
    assert.equal((await fake.stats()).totalPhysicalRequests,total);
    assert.equal(await page.evalJs("document.querySelector('[data-task-facts]').innerText.includes('模型请求有回执 1 笔 · 发送待核实 0 笔')"),true);
    await clickConsole(page,send);
    await page.waitFor("!!window.releaseChat");
    const receipts = await page.evalJs<{chatKey:string;status:string;submissionId:number}[]>("window.receipts");
    assert.equal(receipts.length,2);
    assert.equal(receipts[0]?.status,"ADMITTED");
    assert.deepEqual(receipts[0],receipts[1]);
    await clickConsole(page,"[data-nav-view=workspace]");
    await clickConsole(page,"[data-nav-view=chat]");
    await clickConsole(page,field+":not([readonly])");
    await page.send("Input.insertText",{text:"EDIT_AFTER_SEND"});
    const value = `document.querySelector('${field}')?.value`;
    const edited = await page.evalJs<string>(value);
    assert.ok(edited.includes("EDIT_AFTER_SEND"));
    await page.evalJs("window.releaseChat()");
    await page.waitFor(`!JSON.stringify(sessionStorage).includes(${JSON.stringify(receipts[0]!.chatKey)})`);
    assert.equal(await page.evalJs(value),edited);
    assert.equal((await fake.stats()).totalPhysicalRequests,total);
    console.log("PASS lost acknowledgement, matching replay and delayed 200", first?"first":"existing");
  };
  await lostThenLate(true,1);
  const firstTask=await page.evalJs<string>("window.receipts[0].chatKey");
  await clickConsole(page,"[data-conversation-item]");
  await page.waitFor("document.querySelector('[data-chat-stream]')?.innerText.includes('收到合成测试')",15000);
  assert.equal((await fake.stats()).totalPhysicalRequests,1);
  assert.equal(await page.evalJs("document.querySelectorAll('[data-conversation-item]').length"),1);
  console.log("PASS repeated first send");
  await clickConsole(page,"[data-chat-input]");
  await page.send("Input.insertText",{text:marker});
  await pendingResponse(false);
  const previousKey = await page.evalJs<string>("window.pendingKey");
  await clickConsole(page,"[data-chat-input]");
  await page.send("Input.insertText",{text:"another draft"});
  await pendingResponse(false);
  assert.equal(await page.evalJs(`JSON.stringify(sessionStorage).includes(${JSON.stringify(previousKey)})`),true);
  const edited = await page.evalJs("document.querySelector('[data-chat-input]').value");
  await page.send("Page.reload");
  await page.waitFor("document.querySelector('[data-task-facts]')?.innerText.includes('接纳未知')");
  assert.equal(await page.evalJs("document.querySelector('[data-chat-input]').value"),edited);
  assert.equal((await fake.stats()).totalPhysicalRequests,1);
  for (const view of ["chat","workspace","approvals","memory"]) {
    await clickConsole(page, "[data-nav-view=" + view + "]");
    await reviewConsoleThemes(page, evidenceDir, "usage-" + view);
    console.log("PASS", view);
  }
  const summary = await page.waitFor<string>("document.querySelector('[data-testid=usage-summary]')?.innerText");
  console.log(summary);
  for (const view of ["current","today","lifetime"]) {
    assert.equal(await page.evalJs(`document.querySelector('[data-usage=${view}] [data-tokens]')?.dataset.tokens`),"156");
  }
  await clickConsole(page,"[data-usage=current] summary");
  await page.waitFor("document.querySelector('[data-usage=current] details[open]')?.innerText.includes('127')");
  await reviewConsoleThemes(page,evidenceDir,"usage-detail","[data-testid=usage-summary]");
  await page.send("Emulation.setPageScaleFactor", { pageScaleFactor:1.5 });
  await captureConsole(page,evidenceDir,"usage-zoom");
  await page.send("Emulation.setPageScaleFactor", { pageScaleFactor:1 });
  const original = host.govDb.prepare("SELECT * FROM budget_reservations WHERE state='SETTLED'").get()!;
  reserveBudget(host.govDb,{ requestId:"gap", runtimeEpoch:host.runtimeEpoch, conversationId:String(original.conversation_id),
    ownerTaskId:String(original.owner_task_id), purpose:"router", now:Date.now(), upperMu:1, binding:{} });
  await page.evalJs("document.querySelector('[data-testid=usage-summary]').previousElementSibling.querySelector('button').click()");
  await page.waitFor("document.querySelector('[data-usage=current]')?.innerText.includes('在途或发送未知 1 笔')");
  assert.equal(await page.evalJs("document.body.innerText.includes('零笔不代表回执齐全')"), true);
  assert.equal(await page.evalJs("document.querySelector('[data-usage=current] [data-tokens]').dataset.tokens"),"156");
  host.govDb.exec("UPDATE budget_reservations SET state='SETTLED',input_tokens=9007199254740991,output_tokens=0,cache_read_tokens=0,cache_write_tokens=0 WHERE request_id='gap'");
  await clickConsole(page,"div:has(+ [data-testid=usage-summary]) > button");
  await page.waitFor("document.body.innerText.includes('累计 Token 超出可精确显示的范围')");
  assert.equal(await page.evalJs("!!document.querySelector('[data-testid=usage-summary]')"),false);
  console.log("PASS cumulative overflow reported without rounded totals");
  await clickConsole(page,"[data-nav-view=chat]");
  await fake.queue({scripts:[{kind:"text",modelId:router,chunks:["第二次合成回复"],usage:{prompt_tokens:30,completion_tokens:5}}]});
  await lostThenLate(false,2);
  await page.send("Page.reload");
  await page.waitFor("!!document.querySelector('[data-task-facts]')");
  await page.evalJs("document.querySelector('[data-task-facts]').open=true");
  await page.waitFor("!!document.querySelector('[data-task-facts][open] button')");
  assert(await page.evalJs(`Array.from(document.querySelectorAll('[data-task-facts] option')).some(o=>o.value===${JSON.stringify(firstTask)})`));
  const old=await page.evalJs<string>(`(() => {
    const select=document.querySelector('[data-task-facts] select');
    const option=Array.from(select.options).find(o=>o.value===${JSON.stringify(firstTask)});
    select.value=option.value;
    select.dispatchEvent(new Event('change',{bubbles:true}));
    return option.value;
  })()`);
  await page.waitFor("document.querySelector('[data-task-facts]')?.innerText.includes('已记录回答')");
  assert.equal(await page.evalJs("document.querySelector('[data-task-facts] select').value"),old);
  assert.equal((await fake.stats()).totalPhysicalRequests,2);
  console.log("PASS earlier accepted task selected without replay");
  await clickConsole(page, "[data-action=logout]");
  await page.waitFor("!!document.querySelector('[data-login-token]')");
  assert.equal(await page.evalJs("!!document.querySelector('[data-testid=usage-summary]')"),false);
  await login();
  host.govDb.prepare("UPDATE sessions SET expires_at=? WHERE revoked_at IS NULL").run(Date.now()-1000);
  await page.send("Page.reload");
  await page.waitFor("!!document.querySelector('[data-login-token]')");
  await login();
  await browser.close();
  browser = undefined;
  browser = await launchReliableHeadlessBrowser();
  await browser.cdp.send("Page.navigate",{url:origin});
  await browser.cdp.waitFor("!!document.querySelector('[data-login-token]')");
  console.log("PASS logout, expiry and fresh browser profile isolation");
} finally {
  await browser?.close();
  await fixture?.close();
  await fake.stop();
  await rmDirWithRetry(dataDir);
}
