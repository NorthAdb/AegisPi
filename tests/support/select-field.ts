// Exercise the button and visible option without mutating React state.
export async function chooseField(cdp: {
  evalJs(expression: string): Promise<unknown>;
  waitFor(expression: string): Promise<unknown>;
}, selector: string, value: string) {
  const trigger = "document.querySelector(" + JSON.stringify(selector) + ")";
  await cdp.evalJs(trigger + ".click()");
  const list = "document.getElementById(" + trigger + ".getAttribute('aria-controls'))";
  const option = "[..." + list + ".querySelectorAll('[role=option]')].find(el => el.dataset.value === " + JSON.stringify(value) + ")";
  await cdp.waitFor("Boolean(" + option + "?.offsetWidth)");
  await cdp.evalJs(option + ".click()");
  await cdp.waitFor(trigger + ".value === " + JSON.stringify(value) + " && " + trigger + ".getAttribute('aria-expanded') === 'false'");
}
