import assert from "node:assert/strict";
import { admitOperatorModel } from "../../src/runtime/operator-connections.ts";
import * as current from "../../src/runtime/models.ts";

// Audit the installed catalog without installing a historical SDK.
const ids = new Set<string>();
let verifiedEndpoints = 0;
for (const { id: provider, models } of current.listOperatorModelCatalog()) for (const m of models) {
  const key = provider + "/" + m.id;
  for (const url of m.verifiedEndpoints) {
    const verified = current.resolveOperatorModel(provider, m.id, url);
    assert.ok(verified);
    assert.equal(verified.standardCatalog, undefined);
    verifiedEndpoints++;
  }
  if (!m.apiKeySupported || !m.defaultBaseUrl) continue;
  const p = current.resolveOperatorModel(provider, m.id, m.defaultBaseUrl);
  if (!p) continue;
  assert.ok(!ids.has(key));
  ids.add(key);
  if (!p.standardCatalog) continue;
  assert.equal(p.priceSchedule.priceVersion, "pi-ai-1.12.0");
  assert.equal(p.contextWindow, m.contextWindow);
  assert.equal(p.maxOutputTokens, m.maxTokens);
  const rates = [m.cost.input, m.cost.output, m.cost.cacheRead, m.cost.cacheWrite].map(x => Math.ceil(x * 1e6));
  const s = p.priceSchedule;
  assert.deepEqual([s.inputPerMTokMu, s.outputPerMTokMu, s.cacheReadPerMTokMu, s.cacheWritePerMTokMu], rates);
  const bound = Math.ceil((m.contextWindow * Math.max(rates[0]!, rates[2]!, rates[3]!) + Math.min(4096, m.maxTokens) * rates[1]!) / 1e6);
  assert.equal(current.estimateModelSlotMaximumMu({ ...p, slotName: "router", credentialSlotId: "synthetic",
    modelId: m.id, outboundAuthorized: false }), Math.max(1, bound));
}
assert.equal(ids.size, 1347);
assert.ok(verifiedEndpoints > 0);
const id = "Qwen/Qwen3-14B";
const provider = "huggingface";
const endpoint = "https://router.huggingface.co/v1";
assert.equal(admitOperatorModel(provider, id, "https://changed.invalid/v1", {}).reason, "model_endpoint_changed");
const profile = admitOperatorModel(provider, id, endpoint, {}).profile!;
assert.equal(admitOperatorModel(provider, id, endpoint, {}, profile.maxOutputTokens + 1).reason, "model_window_too_small");
const custom = admitOperatorModel("custom-openai", "deepseek-flash", "https://example.invalid/v1", { apiMode: "custom-openai" }).profile!;
assert.equal(custom.provider, "custom-openai");
assert.equal(custom.priceSchedule.priceVersion, "operator-custom-v1");
assert.equal(custom.standardCatalog, true);
console.log({ models: ids.size, verifiedEndpoints });
