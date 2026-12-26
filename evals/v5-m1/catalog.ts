import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { admitOperatorModel } from "../../src/runtime/operator-connections.ts";
import * as current from "../../src/runtime/models.ts";
import { oldInstallation } from "./cross.ts";

const old: typeof current = await oldInstallation(process.argv[2]!).load("src/runtime/models.ts");
type Profile = NonNullable<ReturnType<typeof current.resolveOperatorModel>>;
function inventory(mod: typeof current) {
  const standard = new Map<string, Profile>(), strict = new Map<string, Profile>();
  for (const { id: provider, models } of mod.listOperatorModelCatalog()) for (const m of models) {
    const key = provider + "/" + m.id;
    for (const url of m.verifiedEndpoints) {
      const verified = mod.resolveOperatorModel(provider, m.id, url, "strict");
      assert.ok(verified);
      strict.set(key + " " + url, verified);
    }
    if (!m.apiKeySupported || !m.defaultBaseUrl) continue;
    const p = mod.resolveOperatorModel(provider, m.id, m.defaultBaseUrl, "standard");
    if (!p) continue;
    assert.ok(!standard.has(key));
    standard.set(key, p);
    if (mod !== current || !p.standardCatalog) continue;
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
  return { strict, standard };
}
const a = inventory(old), b = inventory(current);
assert.deepEqual(a.strict, b.strict);
const groups = new Map<string, number>();
let removed = 0, price = 0, context = 0, output = 0;
for (const [key, p] of a.standard) {
  const q = b.standard.get(key);
  const resolve = (url: string, limit = 0) => admitOperatorModel(p.provider, p.routerModelId, url, "standard", {}, limit);
  if (!q) {
    assert.ok(!resolve(p.baseUrl).profile, key);
    removed++;
    continue;
  }
  const cost = (v: Profile) => ({ ...v.priceSchedule, priceVersion: undefined });
  const flags = [!isDeepStrictEqual(cost(p), cost(q)), p.contextWindow !== q.contextWindow, p.maxOutputTokens !== q.maxOutputTokens];
  const group = flags.map(Number).join("");
  groups.set(group, (groups.get(group) ?? 0) + 1);
  if (flags[0]) price++;
  if (flags[1]) context++;
  if (flags[2]) output++;
  if (group !== "000") {
    assert.deepEqual(resolve(q.baseUrl).profile, q, key);
    assert.ok(!resolve("https://changed.invalid/v1").profile);
    if (q.maxOutputTokens < p.maxOutputTokens) assert.ok(!resolve(q.baseUrl, p.maxOutputTokens).profile);
  }
}
const added = [...b.standard.keys()].filter(k => !a.standard.has(k)).length;
console.log({ strict: a.strict.size, old: a.standard.size, current: b.standard.size, removed, added, price, context, output, groups });
assert.deepEqual([a.standard.size, b.standard.size, removed, added, price, context, output], [1277, 1347, 51, 121, 102, 30, 49]);
