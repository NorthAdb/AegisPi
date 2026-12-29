// Two synthetic services, no real login. Prove what a browser will actually send.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { launchReliableHeadlessBrowser } from "../support/cli-helpers.ts";

let shared = false, closed = 0;
const beats:number[] = [];
async function listen(port = 0) {
  const service = createServer((req,res)=>{
    if (req.url==="/test") {
      res.setHeader("Set-Cookie","synthetic=1; Path=/; HttpOnly; SameSite=Strict");
      res.setHeader("Content-Type","text/html");
      res.end("<script>const s=new EventSource('/live');s.onmessage=()=>fetch('/beat',{method:'POST'})</script>");
    } else if (req.url==="/live") {
      res.writeHead(200,{"Content-Type":"text/event-stream","Cache-Control":"no-store"});
      const send = ()=>res.write("data: pulse\n\n");
      const timer = setInterval(send,3000);
      res.on("close",()=>{closed=Date.now();clearInterval(timer)});
      send();
    } else {
      if (req.url==="/beat") beats.push(Date.now());
      if (req.url==="/other") shared = req.headers.cookie?.includes("synthetic=1") ?? false;
      res.end("OK");
    }
  });
  service.listen(port,"127.0.0.1");
  await once(service,"listening");
  const address = service.address();
  assert(address && typeof address!=="string");
  return {url:"http://127.0.0.1:"+address.port,port:address.port,stop:async()=>{
    const done=once(service,"close");
    service.close();service.closeAllConnections();await done;
  }};
}

const browser=await launchReliableHeadlessBrowser();
const first=await listen(), other=await listen();
let stopped=false;
try {
  const page=browser.cdp;
  console.log((await page.send<{product:string}>("Browser.getVersion")).product);
  await page.send("Page.navigate",{url:first.url+"/test"});
  await page.waitFor("document.readyState==='complete' && location.pathname==='/test'");
  const tab = await fetch("http://127.0.0.1:"+browser.debugPort+"/json/new?"+other.url+"/other",{method:"PUT"});
  assert.equal(tab.ok,true);
  await page.waitFor("document.visibilityState==='hidden'");
  const start=Date.now();
  await wait(19100);
  assert.equal(shared,true);
  const hidden=beats.filter(t=>t>=start);
  const times=[start,...hidden,Date.now()];
  const maxGap=Math.max(...times.slice(1).map((t,i)=>t-times[i]!));
  assert(maxGap<15000);
  assert.equal(closed,0);
  const closing=Date.now();
  await page.send("Page.close").catch(()=>{});
  while (!closed && Date.now()-closing<15000) await wait(50);
  assert(closed>=closing && closed-closing<15000);
  console.log({crossPortCookie:shared,hiddenReplies:hidden.length,maxGap,disconnectMs:closed-closing});
  shared=false;
  await first.stop();stopped=true;
  const replacement=await listen(first.port);
  try {
    await fetch("http://127.0.0.1:"+browser.debugPort+"/json/new?"+replacement.url+"/other",{method:"PUT"});
    for(let i=0;i<100&&!shared;i++) await wait(50);
    assert(shared);
    console.log("PASS same-port replacement receives synthetic cookie. Cookie alone cannot establish service ownership.");
  } finally {await replacement.stop()}
} finally {
  await other.stop();
  if (!stopped) await first.stop();
  await browser.close();
}
