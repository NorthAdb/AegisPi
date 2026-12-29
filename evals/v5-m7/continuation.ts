import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { openCognitiveFixture, router } from "../../tests/fakes/cognitive-fixture.ts";
import { loginOwner, openChat } from "./console.ts";
import { launchReliableHeadlessBrowser } from "../../tests/support/cli-helpers.ts";
import { clickConsole } from "../../tests/support/browser-evidence.ts";

const dir = mkdtempSync(join(tmpdir(),"m75-continue-"));
mkdirSync(join(dir,"vault"));
const fake = await startFakeModelServer(join(dir,"fake"));
try {
  const app = await openCognitiveFixture(join(dir,"data"),join(dir,"vault"),fake.baseUrl);
  const {host,origin} = app;
  let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
  try {
    const conv = await host.createManagedConversation();
    const id = String(conv.id);
    const runtimeEpoch = host.runtimeEpoch;
    const cookie = await loginOwner(origin);
    async function post(action:string,fields:object) {
      const r = await fetch(origin+"/api/conversations/"+id+"/"+action,{method:"POST",
        headers:{cookie,origin,"content-type":"application/json"},body:JSON.stringify({runtimeEpoch,...fields})});
      return [r.status,(await r.json()).code];
    }
    const state = async () => (await host.readConversationLiveState(id)).foreground!;
    const error = {kind:"http_error" as const,httpStatus:400,errorMessage:"invalid request"};
    await fake.queue({scripts:[error,error,{kind:"text",text:"continued-B-ok",modelId:router}]});
    assert.deepEqual(await post("chat",{chatKey:"fail",content:"Try again"}),[200,"admitted"]);
    await conv.waitForIdle(ctx);
    const a = (await state()).continueKey;
    assert(a);
    assert.deepEqual(await post("continue",{}),[400,"invalid_request_key"]);
    assert.deepEqual(await post("continue",{requestKey:a,runtimeEpoch:"wrong"}),[403,"forbidden"]);
    assert.equal((await fake.stats()).totalPhysicalRequests,1);
    const button = "[data-action=continue-generation]";
    if (process.argv.includes("--browser")) {
      browser = await launchReliableHeadlessBrowser();
      const page = browser.cdp;
      await openChat(page,origin,cookie,id);
      await page.waitFor("!!document.querySelector('"+button+"')");
      // Deliver the first request to the real host, hold its response past B, then drop it.
      await page.evalJs(`(()=>{
        const send=window.fetch;
        window.keys=[];
        window.fetch=async (url,init)=>{
          if(!String(url).endsWith('/continue')) return send(url,init);
          keys.push(JSON.parse(init.body).requestKey);
          const first=keys.length===1;
          const response=await send(url,init);
          if(!first) return response;
          window.accepted=response.status;
          await new Promise(resolve=>window.release=resolve);
          throw new TypeError("lost response");
        };
        const button=document.querySelector('[data-action=continue-generation]');
        button.click();button.click();
      })()`);
      await page.waitFor("window.accepted===200");
    } else {
      assert.deepEqual(await post("continue",{requestKey:a}),[200,"continued"]);
    }
    await conv.waitForIdle(ctx);
    const b = (await state()).continueKey;
    assert(b && b!==a);
    assert.deepEqual(await post("continue",{requestKey:a}),[409,"failure_changed"]);
    assert.equal((await fake.stats()).totalPhysicalRequests,2);
    if (browser) {
      const page = browser.cdp;
      await page.waitFor("document.querySelector('"+button+"')?.disabled===false");
      await clickConsole(page,button);
      await page.waitFor("document.body.innerText.includes('continued-B-ok')");
      assert.equal(await page.evalJs("JSON.stringify(keys)"),JSON.stringify([a,b]));
      await page.evalJs("release()");
      await page.send("Network.enable");
      const offline = (offline:boolean)=>page.send("Network.emulateNetworkConditions",
        {offline,latency:0,downloadThroughput:-1,uploadThroughput:-1});
      await offline(true);
      try {
        // Offline emulation alone can leave an established SSE socket alive.
        assert("closeAllConnections" in app.server);
        app.server.closeAllConnections();
        await page.waitFor("!!document.querySelector('[data-connection-issue]')");
      }
      finally { await offline(false); }
      await page.waitFor("document.body.innerText.includes('continued-B-ok') && !document.querySelector('[data-connection-issue]')");
      assert.equal(await page.evalJs("document.querySelector('"+button+"')===null"),true);
      console.log("PASS double click, late lost A, B, offline, reconnect");
    } else {
      const pair = await Promise.all([post("continue",{requestKey:b}),post("continue",{requestKey:b})]);
      assert.deepEqual(pair.sort(),[[200,"already_continued"],[200,"continued"]]);
    }
    await conv.waitForIdle(ctx);
    assert.deepEqual(await post("continue",{requestKey:b}),[200,"already_continued"]);
    assert.equal((await state()).canContinue,false);
    assert.equal((await fake.stats()).totalPhysicalRequests,3);
    assert(JSON.stringify(await host.readConversationMessages(id)).includes("continued-B-ok"));
    console.log("PASS A stale 409, B deduplicated, physical requests 1/2/3");
  } finally { await browser?.close(); await app.close(); }
} finally { await fake.stop(); }
