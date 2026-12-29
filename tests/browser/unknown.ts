import assert from "node:assert/strict";
import type { HeadlessBrowserHandle } from "../support/cli-helpers.ts";

export async function verifyUnknown(cdp: HeadlessBrowserHandle["cdp"], url: string, token: string,
  proposalId: string, effectId: string) {
  await cdp.send("Page.navigate", { url });
  await cdp.waitFor(`location.origin === ${JSON.stringify(new URL(url).origin)} && !!document.querySelector('[data-login-token]')`);
  await cdp.evalJs(`(() => {
    const input = document.querySelector('[data-login-token]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(token)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="login"]').click();
  })()`);
  const card = JSON.stringify(`[data-proposal-id="${proposalId}"][data-effect-state="UNKNOWN"]`);
  const check = async () => {
    const label = await cdp.waitFor<string>(`(() => {
      const node = document.querySelector(${card});
      return node?.innerText.includes(${JSON.stringify(effectId)}) && node.querySelector('[data-ui-status-label]')?.innerText;
    })()`, 15_000);
    assert.equal(label, "结果待核对");
  };
  await check();
  await cdp.evalJs("window.beforeReload = true");
  await cdp.send("Page.reload", { ignoreCache: true });
  await cdp.waitFor("!window.beforeReload");
  await check();
}
