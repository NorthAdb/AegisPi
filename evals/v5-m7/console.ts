import assert from "node:assert/strict";
import { tokens } from "../../tests/fakes/cognitive-fixture.ts";
import { clickConsole } from "../../tests/support/browser-evidence.ts";
import type { MinimalCdpClient } from "../../tests/support/cli-helpers.ts";

export async function loginOwner(origin:string) {
  const login = await fetch(origin+"/api/auth/login",{method:"POST",headers:{origin,"content-type":"application/json"},
    body:JSON.stringify({token:tokens.owner})});
  assert.equal(login.status,200);
  return login.headers.get("set-cookie")!.split(";")[0]!;
}

export async function openChat(page:MinimalCdpClient, origin:string, cookie:string, id:string) {
  const equals = cookie.indexOf("=");
  await page.send("Emulation.setDeviceMetricsOverride",{width:1280,height:860,deviceScaleFactor:1,mobile:false});
  await page.send("Network.setCookie",{url:origin,name:cookie.slice(0,equals),value:cookie.slice(equals+1),httpOnly:true});
  await page.send("Page.navigate",{url:origin});
  await page.waitFor("!!document.querySelector('[data-nav-view=chat]')");
  if (!await page.evalJs("!!document.querySelector('[data-chat-input]')")) await clickConsole(page,"[data-nav-view=chat]");
  await clickConsole(page,'[data-conversation-item="'+id+'"]');
}
