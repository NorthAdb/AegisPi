import assert from "node:assert/strict";
import type { MinimalCdpClient } from "./cli-helpers.ts";

export async function verifyProjectReturn(page: MinimalCdpClient, linkId: string, viewer: string) {
  const selector = JSON.stringify('[data-project-open="' + linkId + '"]:enabled');
  await page.waitFor("!!document.querySelector(" + selector + ")");
  const top = await page.evalJs<number>(`(() => {
    const button = document.querySelector(${selector});
    button.focus();
    button.scrollIntoView({block:"center",behavior:"instant"});
    return button.getBoundingClientRect().top;
  })()`);
  await page.send("Input.dispatchKeyEvent", {type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
  await page.send("Input.dispatchKeyEvent", {type:"keyUp",key:"Enter",code:"Enter"});
  await page.waitFor(viewer);
  await page.evalJs("history.back()");
  await page.waitFor("document.activeElement.matches(" + selector + ")");
  const after = await page.evalJs<number>("document.activeElement.getBoundingClientRect().top");
  assert.ok(Math.abs(after-top)<=2, viewer + " returned to " + after + ", expected " + top);
}
