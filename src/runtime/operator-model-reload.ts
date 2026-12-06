import type { StageEgressPolicy } from "../governance/credentials.ts";
import type { openOperatorSettings } from "../governance/operator-settings.ts";
import type { AegisHostRuntime } from "./harness.ts";
import { normalizeOperatorThinking, type ModelSlotConfig } from "./models.ts";
import type { ApplyOperatorModel } from "./operator-connections.ts";

export function reloadOperatorModel(host: AegisHostRuntime, settings: ReturnType<typeof openOperatorSettings>,
  egress: StageEgressPolicy): ApplyOperatorModel {
  return (profile, secret, persist) => {
    const { provider, routerModelId: modelId, baseUrl, priceSchedule } = profile;
    const { maxOutputTokens: outputLimit, maxTokens, contextWindow, standardCatalog, allowLoopback } = profile;
    const previous = settings.get().active;
    const slots: ModelSlotConfig[] = (["router", "worker"] as const).map((slotName) => ({
      slotName, provider, modelId, baseUrl, priceSchedule,
      contextWindow, standardCatalog, allowLoopback,
      maxTokens: previous[`${slotName}ModelId`] === modelId ? Math.min(previous[`${slotName}MaxTokens`], outputLimit) : maxTokens,
      thinkingLevel: normalizeOperatorThinking(provider, modelId,
        previous[`${slotName}ModelId`] === modelId ? previous[`${slotName}ThinkingLevel`] ?? "off" : "off", standardCatalog),
      credentialSlotId: `slot:model-${slotName}`,
      outboundAuthorized: true,
    }));
    const replaced = new Set(slots.map((slot) => slot.credentialSlotId));
    const next = [...slots, ...host.config.modelSlots.flatMap((slot) => {
      if (!replaced.has(slot.credentialSlotId)) return [slot];
      if ((slot.pool ?? "prod") === "prod") return [];
      const replacement = slots.find((candidate) => candidate.credentialSlotId === slot.credentialSlotId)!;
      return [{ ...replacement, pool: slot.pool, slotName: slot.slotName, thinkingLevel: "off" as const }];
    })];
    const { vault } = host.config;
    const prior = slots.map(({ credentialSlotId }) => ({
      id: credentialSlotId,
      binding: vault.getBinding(credentialSlotId),
      secret: vault.resolveSecretInMemory(credentialSlotId),
    }));
    const hosts = egress.allowedRemoteModelHosts;
    egress.allowedRemoteModelHosts = [...new Set([...profile.allowedRemoteHosts, ...next.map((slot) => new URL(slot.baseUrl).hostname)])];
    try {
      for (const { credentialSlotId, provider, baseUrl, modelId } of slots) {
        vault.registerSlot({ slotId: credentialSlotId, provider, allowedBaseUrls: [baseUrl],
          allowedModelIds: [modelId], priceVersion: priceSchedule.priceVersion }, secret, egress);
      }
      host.modelsController.swapModelSlots(next, persist);
    } catch (error) {
      egress.allowedRemoteModelHosts = hosts;
      for (const { id, binding, secret } of prior) {
        if (binding && secret) vault.registerSlot(binding, secret, egress);
        else vault.removeModelSlot(id);
      }
      throw error;
    }
    host.config.modelSlots = next;
    settings.activateModel(modelId, maxTokens, outputLimit);
  };
}
