import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Simulate one incomplete catalog row without modifying installed packages or the frozen egress module on disk.
const hooks = registerHooks({ load(url, context, next) {
  const loaded = next(url, context);
  if (!url.endsWith("/src/runtime/models.ts")) return loaded;
  const source = String(loaded.source).replace("cost: model.cost,",
    'cost: model.id === "Qwen/Qwen3-14B" ? { ...model.cost, output: undefined } : model.cost,');
  assert.notEqual(source, String(loaded.source));
  return { ...loaded, source };
} });
const { admitOperatorModel } = await import("../../src/runtime/operator-connections.ts");
hooks.deregister();
const result = admitOperatorModel("huggingface", "Qwen/Qwen3-14B", "https://router.huggingface.co/v1", "standard", {});
assert.equal(result.reason, "model_price_missing");
assert.equal(result.profile, undefined);
assert.ok(admitOperatorModel("deepseek", "deepseek-flash", "https://api.deepseek.com", "strict", {}).profile);
console.log("Missing output price rejected, strict contract available");
