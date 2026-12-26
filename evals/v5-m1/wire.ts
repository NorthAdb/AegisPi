import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openOperatorSettings } from "../../src/governance/operator-settings.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { estimateModelSlotMaximumMu, type ModelSlotConfig } from "../../src/runtime/models.ts";
import { admitOperatorModel } from "../../src/runtime/operator-connections.ts";
import { reloadOperatorModel } from "../../src/runtime/operator-model-reload.ts";

const dataDir = mkdtempSync(join(tmpdir(), "aegis-price-"));
const policy = { stage: 3 as const, allowedRemoteModelHosts: [] as string[] };
const received: { url: string; model: string; cap: number }[] = [];
const targets = [
  ["huggingface", "Qwen/Qwen3-14B", "standard"],
  ["deepseek", "deepseek-flash", "strict", "https://api.deepseek.com"],
  ["huggingface", "Qwen/Qwen3-14B", "standard"],
] as const;
for (const cold of [false, true]) {
  const vault = new HostCredentialVault();
  const settings = openOperatorSettings(dataDir, {
    defaults: { routerModelId: "", workerModelId: "", routerMaxTokens: 256, workerMaxTokens: 256,
      githubWritesEnabled: false, gmailMailbox: null },
    outputLimits: { router: 4096, worker: 4096 }, modelChoices: [], gmailMailboxes: [], githubWritesAvailable: false,
  });
  const initial: ModelSlotConfig[] = [];
  const first = admitOperatorModel("huggingface", "Qwen/Qwen3-14B", "", "standard", {}).profile!;
  assert.ok(first);
  if (cold) {
    policy.allowedRemoteModelHosts = first.allowedRemoteHosts;
    for (const slotName of ["router", "worker"] as const) {
      const credentialSlotId = "slot:model-" + slotName;
      const modelId = first.routerModelId;
      vault.registerSlot({ slotId: credentialSlotId, provider: first.provider, allowedBaseUrls: [first.baseUrl],
        allowedModelIds: [modelId], priceVersion: first.priceSchedule.priceVersion }, "SYNTHETIC_M1", policy);
      initial.push({ ...first, slotName, credentialSlotId, modelId, outboundAuthorized: true });
    }
  }
  const host = await AegisHostRuntime.start({ dataDir, vault, modelSlots: initial, egressPolicy: policy,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "agent@example.test", tlsMode: "none" },
    defaultTaskLimitMu: 100_000_000, defaultDayLimitMu: 500_000_000,
    durableRetryEnabled: false, followActiveModelSlots: true,
    // Closed transport, no DNS, paid provider, credential capture or network fallback.
    async fetchImpl(input, init) {
      const body = JSON.parse(String(init?.body));
      received.push({ url: String(input), model: body.model, cap: body.max_tokens ?? body.max_completion_tokens });
      return new Response("", { status: 503 });
    },
  });
  try {
    const apply = reloadOperatorModel(host, settings, policy);
    for (const [provider, modelId, trust, url] of cold ? targets.slice(0, 1) : targets) {
      const p = admitOperatorModel(provider, modelId, url ?? "", trust, {}).profile!;
      assert.ok(p);
      if (!cold) apply(p, "SYNTHETIC_M1", () => {});
      const slot = host.config.modelSlots.find(s => s.slotName === "router")!;
      const price = p.priceSchedule.priceVersion;
      assert.equal(vault.getBinding(slot.credentialSlotId)?.priceVersion, price);
      const before = received.length;
      const conv = await host.createManagedConversation({ slotName: "router", principalId: "owner" });
      const result = await host.submitChatCommand({ principalId: "owner", conversationId: String(conv.id),
        runtimeEpoch: host.runtimeEpoch, content: "Synthetic request", chatKey: "m1-" + before });
      assert.ok(result.ok);
      await conv.waitForIdle({ ...BACKGROUND_CONTEXT, abortSignal: AbortSignal.timeout(20_000) });
      const row = host.govDb.prepare("SELECT state,upper_mu,binding_json FROM budget_reservations WHERE conversation_id=?").get(String(conv.id));
      console.log({ cold, provider, modelId, price, state: row?.state, upper: row?.upper_mu, receipt: received[before] });
      assert.equal(received.length, before + 1);
      assert.equal(received[before]!.model, modelId);
      assert.equal(received[before]!.cap, slot.maxTokens);
      assert.ok(received[before]!.url.startsWith(p.baseUrl + "/"));
      assert.equal(row?.upper_mu, estimateModelSlotMaximumMu(slot));
      assert.equal(row?.state, "HELD");
      const binding = JSON.parse(String(row?.binding_json));
      assert.deepEqual([binding.provider, binding.modelId, binding.baseUrl, binding.priceVersion], [provider, modelId, p.baseUrl, price]);
    }
  } finally { await host.close(); }
}
