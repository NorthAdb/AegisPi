import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import type { VaultDestination } from "../governance/policy.ts";
import type { Watch, WatchOrigin } from "../governance/watch.ts";
import { requireRadarText } from "../capabilities/cognitive/radar.ts";
import { researchUrl } from "../capabilities/cognitive/research-web.ts";
import { parseWatchRule } from "../capabilities/cognitive/watch-condition.ts";
import type { AegisHostRuntime } from "./harness.ts";
import { estimateModelSlotMaximumMu } from "./models.ts";

type Fields = Record<string, unknown>;
export function watchError(code: string): never { throw new Error("watch_" + code); }
const invalid = (): never => watchError("invalid");
export function inputOf(raw: unknown, keys: string[], optional: string[] = []): Fields {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      !keys.every(k => Object.hasOwn(raw, k)) ||
      Object.keys(raw).some(k => !keys.includes(k) && !optional.includes(k))) return invalid();
  return raw as Fields;
}
export function idOf(raw: unknown) {
  return typeof raw === "string" && /^[a-zA-Z0-9_:-]{1,128}$/u.test(raw) ? raw : invalid();
}
export function numberOf(raw: unknown, min = 1, max = Number.MAX_SAFE_INTEGER) {
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= min && raw <= max ? raw : invalid();
}
export function originOf(raw: unknown): WatchOrigin {
  const type = inputOf(raw, ["kind"], ["proposalId", "claimId", "taskId", "revision", "gapIndex"]).kind;
  if (type === "wiki") {
    const r = inputOf(raw, ["kind", "proposalId", "claimId"]);
    return { kind: type, proposalId: idOf(r.proposalId), claimId: idOf(r.claimId) };
  }
  if (type === "research") {
    const r = inputOf(raw, ["kind", "taskId", "revision", "gapIndex"]);
    return { kind: type, taskId: idOf(r.taskId), revision: numberOf(r.revision), gapIndex: numberOf(r.gapIndex, 0) };
  }
  return invalid();
}
export function optionsOf(r: Fields, now: number, guard: (text: string) => void) {
  let rule;
  try { rule = parseWatchRule(r.rule); } catch { return invalid(); }
  requireRadarText(canonicalJson(rule), guard);
  const intervalMinutes = numberOf(r.intervalMinutes, 1, 1440);
  const reviewAt = r.reviewAt == null ? null : numberOf(r.reviewAt, now + 1, 8_640_000_000_000_000);
  return { rule, intervalMinutes, reviewAt, now };
}
export function urlOf(raw: unknown, guard: (text: string) => void) {
  if (typeof raw !== "string" || !raw.trim() || Buffer.byteLength(raw) > 2048) return invalid();
  let url;
  try { url = researchUrl(raw, guard); } catch { return invalid(); }
  return Buffer.byteLength(url) <= 2048 ? url : invalid();
}

// Never expose the provider URL. The opaque identity binds the confirmation
// to that exact endpoint even when a provider and model name are reused.
export function presentTarget(t: VaultDestination | null, reserveMu: number | null) {
  if (!t || reserveMu === null) return null;
  return { slotName: t.slotName, provider: t.provider, modelId: t.modelId, reserveMu,
    targetRef: sha256Hex(canonicalJson([t.provider, t.modelId, t.slotName, t.baseUrl, reserveMu])) };
}
export function router(host: AegisHostRuntime) {
  const slot = host.config.modelSlots.find(s => s.slotName === "router" && (s.pool ?? "prod") === "prod");
  if (!slot?.outboundAuthorized) return null;
  const bound = estimateModelSlotMaximumMu({ ...slot, maxTokens: Math.min(slot.maxTokens, 2048) });
  if (bound === null || !Number.isSafeInteger(bound) || bound <= 0) return null;
  const { slotName, provider, modelId, baseUrl } = slot;
  const target = { slotName, provider, modelId, baseUrl };
  return { target, bound, view: presentTarget(target, bound) };
}
export function liveRouter(host: AegisHostRuntime, w: Watch) {
  if (!w.quoteTarget) return true;
  const live = router(host);
  return Boolean(live && canonicalJson(live.target) === canonicalJson(w.quoteTarget) && live.bound === w.quoteReserveMu);
}
