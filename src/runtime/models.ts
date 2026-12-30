import { GenerationTask } from "@earendil-works/pi-durable";
import { streamIdleGuard } from "./pi-sdk/stream-idle.ts";
import type { DatabaseSync } from "node:sqlite";
import {
  createAssistantMessageEventStream,
  createModels,
  clampThinkingLevel,
  getSupportedThinkingLevels,
  retryDelayMs,
  createProvider,
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Context as AiContext,
  type Model,
  type CacheRetention,
  type Models,
  type ModelsSimpleStreamOptions,
  type Provider,
} from "@earendil-works/pi-ai";
import {
  stream as openAiCompletionsStream,
  streamSimple as openAiCompletionsStreamSimple,
} from "@earendil-works/pi-ai/api/openai-completions";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import {
  BudgetDeniedError,
  DEFAULT_DAY_LIMIT_MU,
  DEFAULT_TASK_LIMIT_MU,
  DEFAULT_TIME_ZONE,
  getBudgetPoolBinding,
  releaseBudgetReservation,
  reserveBudget,
  settleProviderUsage,
  type BudgetPool,
  type BudgetPurpose,
} from "../governance/budget.ts";
import { hasConversationAccess } from "../governance/access.ts";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "../governance/approvals.ts";
import { hasProductionConversation } from "../governance/conversation-authority.ts";
import { COGNITIVE_TASK_KIND, RADAR_TASK_KIND, verifyCognitiveSend } from "./pi-sdk/cognitive-job.ts";
import { RESEARCH_TASK_KIND, verifyResearchSend } from "./pi-sdk/research-job.ts";
import { canonicalJson, mintId, sha256Hex } from "../governance/canonical.ts";
import {
  assertModelUrl,
  EgressBlockedError,
  validateModelPriceScheduleForEndpoint,
  type HostCredentialVault,
  getVerifiedModelBoundContract,
  isLoopbackHost,
  LOCAL_MODEL_CREDENTIAL,
  type ModelPriceSchedule,
  type ModelThinkingLevel,
  type EgressPolicy,
  type VerifiedModelBoundContract,
} from "../governance/credentials.ts";
import { decodeImageBase64, IMAGE_INPUT_LIMITS, type ImageInputContract } from "../governance/image-input.ts";
import { createPinnedModelFetch, parseWebUrl } from "../capabilities/web/http.ts";
import { validateAttachmentImage } from "../capabilities/attachments/images.ts";
import { withImmediateTx, writeAuditEvent } from "../governance/db.ts";
import { evaluateConversationModelDisclosure, listConversationSources } from "../governance/policy.ts";
import { canRetryUnsent } from "./unsent-recovery.ts";
import { setTimeout as delay } from "node:timers/promises";
import { verifyRequestAuthorityBinding, type RequestAuthorityBinding } from "../governance/request-authority.ts";
import type { HostPhaseTelemetry, PhaseAttribution } from "./telemetry.ts";
import { prepareVaultHistory } from "./pi-sdk/vault-history.ts";
import { installStreamPipeline } from "./pi-sdk/stream-pipeline.ts";
import type { SlotMarkerSpec } from "../governance/leak-scanner.ts";

export interface ModelSlotConfig {
  slotName: BudgetPurpose;
  pool?: BudgetPool;
  provider: string;
  modelId: string;
  baseUrl: string;
  credentialSlotId: string;
  contextWindow: number;
  maxTokens: number;
  thinkingLevel?: ModelThinkingLevel;
  cacheRetention?: "short" | "long";
  priceSchedule: ModelPriceSchedule | null;
  outboundAuthorized: boolean;
  standardCatalog?: true;
  allowLoopback?: boolean;
}

export interface ResolvedBudgetOwner {
  conversationId: string;
  ownerTaskId: string;
  purpose: BudgetPurpose;
}

export interface HostModelsConfig {
  govDb: DatabaseSync;
  getRuntimeEpoch: () => string;
  vault: HostCredentialVault;
  additionalSecretMarkers?: () => SlotMarkerSpec[];
  telemetry: HostPhaseTelemetry;
  slots: ModelSlotConfig[];
  followActiveSlots?: boolean;
  hasExplicitThinkingOff?: (conversationId: string) => boolean;
  resolveBudgetOwner: (attr: PhaseAttribution, model: Model<Api>) => ResolvedBudgetOwner | null;
  resolveTaskConversation?: (taskId: number) => string | undefined;
  allowOfflineSummary?: (taskId: number, owner: ResolvedBudgetOwner) => boolean;
  resolveConversationAuth?: (conversationId: string) => { principalId: string; scopeId: string } | null;
  resolveRequestLineage?: (info: {
    runtimeEpoch: string;
    conversationId: string;
    ownerTaskId: string;
    piTaskId: number;
    piTaskName: string;
    purpose: BudgetPurpose;
  }) => { ok: true; parentRoundKey?: string; firstEntryId?: number; inheritedRequestIds?: string[] } | { ok: false; code: string; reason: string };
  onRequestAuthorityBound?: (info: {
    registerRenewal?: (replace:(binding:RequestAuthorityBinding)=>void)=>void;
    requestId: string;
    binding: RequestAuthorityBinding;
    isStillAuthorized: () => boolean;
    abort: () => void;
  }) => void;
  resolveAttachmentInputs?: (context: AiContext, owner: ResolvedBudgetOwner, slot: ModelSlotConfig, textOnly: boolean) => AiContext;
  now?: () => number;
  zone?: string;
  defaultTaskLimitMu?: number;
  defaultDayLimitMu?: number;
  settleTimeoutMs?: number;
  /** Test seam for B06: simulates provable pre-transport failure after reservation and before HTTP send. */
  retryAfter?:()=>number|undefined;
  shouldFailBeforeTransport?: (requestId: string, owner: ResolvedBudgetOwner) => string | null;
  /** Test seam for B07: injected into reserveBudget after first account update. */
  injectFaultAfterFirstAccount?: () => void;
  /** Optional observer invoked strictly before underlying HTTP transport dispatch (G2 verification). */
  onTransportDispatch?: (info: { requestId: string; baseUrl: string; provider: string; modelId: string }) => void;
  /** Optional custom underlying fetch implementation (for G2 controlled redirect/egress observation). */
  fetchImpl?: typeof globalThis.fetch;
  /** Optional observer invoked on EVERY physical HTTP fetch attempt inside guarded fetch. */
  onHttpFetchAttempt?: (url: string) => void;
  /** Remote host allowlists (defaults to loopback-only). */
  egressPolicy?: EgressPolicy;
  /** Optional coalesced streaming delta observer for real-time progressive SSE projection. */
  onStreamTextDelta?: (info: {
    conversationId: string;
    ownerTaskId: string;
    requestId: string;
    delta: string;
    accumulatedText: string;
    accumulatedThinking: string;
    firstTokenMs: number;
    elapsedMs: number;
  }) => void;
  onStreamFinished?: (info: {
    conversationId: string;
    ownerTaskId: string;
    requestId: string;
    firstTokenMs: number | null;
    totalMs: number;
    stopReason?: string;
    errorCode?: string | null;
  }) => void;
  onReservationRecorded?: (info: {
    requestId: string;
    ownerTaskId: string;
    conversationId: string;
    purpose: BudgetPurpose;
    upperMu: number;
    method: "streamSimple" | "completeSimple";
  }) => void;
}

function makeErrorAssistantMessage(model: Model<Api>, errorMessage: string, now: number): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "error",
    errorMessage,
    timestamp: now,
  };
}

function createImmediateErrorStream(
  model: Model<Api>,
  errorMessage: string,
  now: number,
  stopReason: "error" | "aborted" = "error",
): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  const errMsg = { ...makeErrorAssistantMessage(model, errorMessage, now), stopReason };
  queueMicrotask(() => {
    stream.push({ type: "error", reason: stopReason, error: errMsg });
    stream.end(errMsg);
  });
  return stream;
}

const fixtureImages: ImageInputContract = { ...IMAGE_INPUT_LIMITS, verifiedLiveWire: true };

export function allowedModelImages(slot: Pick<ModelSlotConfig, "provider" | "modelId" | "baseUrl">) {
  const allowed = slot.provider === "fake-local" && isLoopbackHost(new URL(slot.baseUrl).hostname)
    ? fixtureImages : getVerifiedModelBoundContract(slot.provider, slot.modelId)?.allowedImageInput;
  return allowed?.verifiedLiveWire ? allowed : undefined;
}

function validImageInput(mime: unknown, data: unknown, allowed: ImageInputContract | undefined): boolean {
  if (!allowed?.verifiedLiveWire) return false;
  const verifiedMime = allowed.mimeTypes.find((candidate) => candidate === mime);
  if (!verifiedMime) return false;
  const bytes = decodeImageBase64(data, allowed.maxBytesPerImage);
  if (!bytes) return false;
  try {
    const image = validateAttachmentImage(verifiedMime, bytes);
    return image.width <= allowed.maxDimensionPx && image.height <= allowed.maxDimensionPx && image.bytes.equals(bytes);
  } catch { return false; }
}

function fitToolImagesToRequest(context: AiContext, model: Model<Api>, allowed?: ImageInputContract): AiContext {
  if (!context.messages.some((message) => message.role === "toolResult" && message.content.some((block) => block.type === "image"))) return context;
  const limits = model.inputLimits?.images;
  const userImages = context.messages.reduce((count, message) => count + (message.role === "user" && Array.isArray(message.content)
    ? message.content.filter((part) => part.type === "image").length : 0), 0);
  let remaining = model.input.includes("image") ?
    Math.min(allowed?.maxImagesPerMessage ?? 0, limits?.maxPerRequest ?? Infinity) - userImages : 0;
  const messages = [...context.messages];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role !== "toolResult") continue;
    let inMessage = limits?.maxPerMessage ?? Infinity;
    const content = message.content.filter((block) => {
      if (block.type !== "image") return true;
      if (remaining <= 0 || inMessage <= 0 || block.data.length > (limits?.resize?.maxBytes ?? Infinity) ||
          !validImageInput(block.mimeType, block.data, allowed)) return false;
      const image = validateAttachmentImage(block.mimeType as ImageInputContract["mimeTypes"][number], Buffer.from(block.data, "base64"));
      if (image.width > (limits?.resize?.maxWidth ?? Infinity) || image.height > (limits?.resize?.maxHeight ?? Infinity)) return false;
      remaining--;
      inMessage--;
      return true;
    });
    if (content.length !== message.content.length) {
      messages[i] = { ...message, content: [...content, { type: "text", text: "一些历史工具图片因当前模型的输入限制而省略。" }] };
    }
  }
  return { ...context, messages };
}

export function hasUnboundedNonTextContent(context: AiContext, allowed?: ImageInputContract): boolean {
  let imageCount = 0;
  for (const msg of context.messages) {
    const content = (msg as { content?: unknown }).content;
    if (typeof content === "string" || content === undefined || content === null) continue;
    if (!Array.isArray(content)) return true;
    for (const block of content) {
      if (!block || typeof block !== "object") return true;
      const t = (block as { type?: unknown }).type;
      if (t === "image") {
        const image = block as { mimeType?: unknown; data?: unknown };
        if (!allowed || ++imageCount > allowed.maxImagesPerMessage || !validImageInput(image.mimeType, image.data, allowed)) return true;
        continue;
      }
      if (t !== "text" && t !== "thinking" && t !== "toolCall" && t !== "tool_use" && t !== "tool_result") {
        return true;
      }
    }
  }
  return false;
}

type HostModelTransportErrorCode =
  | "connection_refused"
  | "connection_reset"
  | "dns_lookup_failed"
  | "timeout"
  | "tls_error"
  | "aborted"
  | "transport_failed";

type ModelFetchBoundaryOutcome =
  | { kind: "http_ok" }
  | { kind: "http_error"; status: number }
  | { kind: "transport_error"; code: HostModelTransportErrorCode }
  | { kind: "egress_blocked" }
  | { kind: "wire_contract_violation" };

function mapLocalFetchTransportErrorCode(err: unknown): HostModelTransportErrorCode {
  const rec = err as { name?: unknown; code?: unknown; cause?: { code?: unknown } } | null | undefined;
  if (rec?.name === "AbortError") return "aborted";
  const rawCode =
    typeof rec?.code === "string"
      ? rec.code
      : typeof rec?.cause?.code === "string"
        ? rec.cause.code
        : "";
  const upper = rawCode.toUpperCase();
  if (upper === "ECONNREFUSED") return "connection_refused";
  if (upper === "ECONNRESET" || upper === "EPIPE" || upper === "UND_ERR_SOCKET") return "connection_reset";
  if (upper === "ENOTFOUND" || upper === "EAI_AGAIN") return "dns_lookup_failed";
  if (upper.includes("TIMEOUT") || upper === "ETIMEDOUT" || upper === "UND_ERR_CONNECT_TIMEOUT" || upper === "UND_ERR_HEADERS_TIMEOUT" || upper === "UND_ERR_BODY_TIMEOUT") {
    return "timeout";
  }
  if (upper.includes("CERT") || upper.includes("TLS") || upper.includes("SSL")) return "tls_error";
  if (upper === "ABORT_ERR") return "aborted";
  return "transport_failed";
}

/**
 * S2-P0-4: Authoritative host-side model error reducer.
 * Derives the error code EXCLUSIVELY from host-observed fetch status / closed host enums and stopReason —
 * NEVER inspects or extracts ANY characters from remote HTTP 200 stream bodies or remote error text!
 */
function reduceAuthoritativeModelErrorCode(
  boundaryOutcome: ModelFetchBoundaryOutcome | null,
  stopReason: string | undefined,
): string {
  if (stopReason === "aborted") {
    return "model_request_aborted";
  }
  if (!boundaryOutcome) {
    return "model_provider_error";
  }
  if (boundaryOutcome.kind === "egress_blocked") {
    return "model_egress_blocked";
  }
  if (boundaryOutcome.kind === "wire_contract_violation") {
    return "model_wire_contract_violation";
  }
  if (boundaryOutcome.kind === "http_error") {
    return `model_provider_http_${boundaryOutcome.status}`;
  }
  if (boundaryOutcome.kind === "transport_error") {
    return `model_transport_error:${boundaryOutcome.code}`;
  }
  if (boundaryOutcome.kind === "http_ok") {
    return "model_provider_stream_error";
  }
  return "model_provider_error";
}

/**
 * S2-P0-2: Computes a provable conservative integer microUSD upper bound for T6 budget reservation.
 * - Synthetic fixed pricing is STRICTLY limited to explicit `fake-local` provider on loopback endpoints.
 * - Real providers must match the verified billing contract for their provider, model and HTTPS base URL.
 * - Uses the provider's published hard context window limit (`contract.publishedContextWindowTokens`) as the
 *   provable conservative input token upper bound (zero fragile tokenizer or framing guesswork!) plus explicit
 *   wire-enforced `effectiveMaxTokens <= contract.maxTokensHardCeiling`, priced at or above the contract's
 *   verified Peak / Cache-Miss rate floor.
 */
function estimateUpperBoundMu(
  context: AiContext,
  model: Pick<Model<Api>, "provider" | "id" | "contextWindow">,
  schedule: ModelPriceSchedule | null,
  effectiveBaseUrl: string,
  effectiveMaxTokens: number,
  reasoningOption?: unknown,
  allowedImages?: ImageInputContract,
  standardCatalog?: true,
): { upperMu: number; contract: VerifiedModelBoundContract | null } | null {
  if (standardCatalog) {
    if (!schedule || schedule.provider !== model.provider || schedule.modelId !== model.id ||
        hasUnboundedNonTextContent(context, allowedImages) || !Number.isSafeInteger(effectiveMaxTokens) || effectiveMaxTokens <= 0 ||
        !Number.isSafeInteger(model.contextWindow) || model.contextWindow < effectiveMaxTokens) return null;
    const inputRate = Math.max(schedule.inputPerMTokMu, schedule.cacheReadPerMTokMu ?? 0, schedule.cacheWritePerMTokMu ?? 0);
    const amount = Math.ceil((model.contextWindow * inputRate + effectiveMaxTokens * schedule.outputPerMTokMu) / 1_000_000);
    return Number.isSafeInteger(amount) && amount >= 0 ? { upperMu: Math.max(1, amount), contract: null } : null;
  }
  const scheduleCheck = validateModelPriceScheduleForEndpoint(effectiveBaseUrl, schedule, {
    provider: model.provider,
    modelId: model.id,
  });
  if (!scheduleCheck.ok || !schedule) return null;
  if (hasUnboundedNonTextContent(context, allowedImages)) return null;
  const contract = scheduleCheck.contract;
  if (reasoningOption !== undefined && reasoningOption !== "off" &&
      (contract?.requiredWireThinkingMode !== "allowed" || !contract.maxTokensIncludesReasoning ||
        !contract.allowedThinkingLevels?.includes(reasoningOption as ModelThinkingLevel))) {
    return null;
  }

  if (
    scheduleCheck.isExplicitFake &&
    typeof schedule.syntheticFixedUpperMu === "number" &&
    Number.isSafeInteger(schedule.syntheticFixedUpperMu) &&
    schedule.syntheticFixedUpperMu >= 0
  ) {
    return { upperMu: schedule.syntheticFixedUpperMu, contract: null };
  }
  if (!schedule.allowTokenBoundEstimation) {
    return null;
  }
  if (!contract) {
    // Explicit fake-local without syntheticFixedUpperMu OR any unproven model MUST fail closed!
    return null;
  }
  if (
    !Number.isSafeInteger(effectiveMaxTokens) ||
    effectiveMaxTokens <= 0 ||
    effectiveMaxTokens > contract.maxTokensHardCeiling ||
    !Number.isFinite(model.contextWindow) ||
    model.contextWindow <= 0 ||
    model.contextWindow > contract.publishedContextWindowTokens
  ) {
    return null;
  }
  // Provable conservative input upper bound = provider's published hard context window limit!
  const provableMaxInputTokens = contract.publishedContextWindowTokens;
  const provableMaxOutputTokens = effectiveMaxTokens;

  const maxInputRateMu = Math.max(
    schedule.inputPerMTokMu,
    schedule.cacheReadPerMTokMu ?? 0,
    schedule.cacheWritePerMTokMu ?? 0,
    contract.minInputPerMTokMu,
    contract.minCacheReadPerMTokMu,
    contract.minCacheWritePerMTokMu,
  );
  const maxOutputRateMu = Math.max(schedule.outputPerMTokMu, contract.minOutputPerMTokMu);
  const inputUpperMu = Math.ceil((provableMaxInputTokens * maxInputRateMu) / 1_000_000);
  const outputUpperMu = Math.ceil((provableMaxOutputTokens * maxOutputRateMu) / 1_000_000);
  const totalUpperMu = Math.max(1, inputUpperMu + outputUpperMu);
  if (!Number.isSafeInteger(totalUpperMu) || totalUpperMu <= 0) {
    return null;
  }
  return { upperMu: totalUpperMu, contract };
}

export function estimateModelSlotMaximumMu(slot: ModelSlotConfig): number | null {
  const identity = { provider: slot.provider, id: slot.modelId, contextWindow: slot.contextWindow };
  return estimateUpperBoundMu({ messages: [] }, identity, slot.priceSchedule, slot.baseUrl, slot.maxTokens, "off", undefined, slot.standardCatalog)?.upperMu ?? null;
}

export function validateOutgoingWireRequestForContract(
  rawBody: string | undefined,
  expectedModelId: string,
  expectedMaxTokens: number,
  contract: VerifiedModelBoundContract,
  expectedLevel: ModelThinkingLevel = "off",
  textOnly = false,
  cacheRetention: CacheRetention = "short",
): { ok: true } | { ok: false; code: string } {
  if (typeof rawBody !== "string" || rawBody.trim().length === 0) {
    return { ok: false, code: "wire_missing_json_body" };
  }
  let parsed: Record<string, unknown>;
  try {
    const val = JSON.parse(rawBody);
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      return { ok: false, code: "wire_invalid_json_body" };
    }
    parsed = val as Record<string, unknown>;
  } catch {
    return { ok: false, code: "wire_invalid_json_body" };
  }
  if (parsed["model"] !== expectedModelId) {
    return { ok: false, code: "wire_model_mismatch" };
  }
  if (parsed["prompt_cache_retention"] !== undefined &&
      (parsed["prompt_cache_retention"] !== "24h" || cacheRetention !== "long" ||
       contract.promptCacheWire !== "openai-24h")) {
    return { ok: false, code: "wire_cache_retention_unverified" };
  }
  if (parsed["prompt_cache_key"] !== undefined && contract.promptCacheWire !== "openai-24h") {
    return { ok: false, code: "wire_cache_key_unverified" };
  }
  const allowedImages = !textOnly && contract.allowedImageInput?.verifiedLiveWire ? contract.allowedImageInput : undefined;
  if (!validateWireImageBlocks(parsed, allowedImages)) {
    return { ok: false, code: "wire_non_text_input_forbidden" };
  }
  if (expectedLevel !== "off" && (contract.requiredWireThinkingMode !== "allowed" ||
      !contract.maxTokensIncludesReasoning || !contract.allowedThinkingLevels?.includes(expectedLevel))) {
    return { ok: false, code: "wire_thinking_level_unverified" };
  }
  const wireMaxTokens = parsed["max_tokens"];
  if (
    typeof wireMaxTokens !== "number" ||
    !Number.isSafeInteger(wireMaxTokens) ||
    wireMaxTokens <= 0 ||
    wireMaxTokens > expectedMaxTokens || wireMaxTokens > contract.maxTokensHardCeiling
  ) {
    return { ok: false, code: "wire_max_tokens_mismatch" };
  }
  if (contract.requiredWireThinkingMode !== "none") {
    const enabled = expectedLevel !== "off";
    const thinking = parsed["thinking"];
    if (
      !thinking ||
      typeof thinking !== "object" ||
      Array.isArray(thinking) ||
      (thinking as Record<string, unknown>)["type"] !== (enabled ? "enabled" : "disabled")
    ) {
      return { ok: false, code: enabled ? "wire_thinking_enabled_required" : "wire_thinking_disabled_required" };
    }
    if (parsed["reasoning_effort"] !== (enabled ? expectedLevel : undefined)) {
      return { ok: false, code: enabled ? "wire_reasoning_effort_mismatch" : "wire_reasoning_effort_forbidden" };
    }
  }
  return { ok: true };
}

export function selectCacheRetention(
  slot: Pick<ModelSlotConfig, "cacheRetention">,
  model: Model<Api>,
  purpose: BudgetPurpose,
  pool: BudgetPool,
  contract: VerifiedModelBoundContract | null,
): CacheRetention {
  return purpose === "router" && pool === "prod" && slot.cacheRetention === "long" &&
    model.api === "openai-completions" && model.promptCache?.long !== undefined &&
    (model.compat as { supportsLongCacheRetention?: boolean } | undefined)?.supportsLongCacheRetention !== false &&
    contract?.promptCacheWire === "openai-24h" ? "long" : "short";
}

function validateWireImageBlocks(body: Record<string, unknown>, allowed?: ImageInputContract): boolean {
  if (body["messages"] === undefined) return true;
  if (!Array.isArray(body["messages"])) return false;
  let count = 0;
  for (const message of body["messages"]) {
    if (!message || typeof message !== "object") return false;
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part && typeof part === "object" && part.type === "text") continue;
      if (!allowed || message.role !== "user" || part?.type !== "image_url" || typeof part.image_url?.url !== "string" ||
          ++count > allowed.maxImagesPerMessage) return false;
      const url: string = part.image_url.url;
      if (url.length > Math.ceil(allowed.maxBytesPerImage / 3) * 4 + 40) return false;
      const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url);
      if (!match || !validImageInput(match[1], match[2], allowed)) return false;
    }
  }
  return true;
}

function computeActualMu(
  msg: AssistantMessage,
  schedule: ModelPriceSchedule,
  effectiveBaseUrl: string,
  model: Model<Api>,
  standardCatalog?: true,
): number | null {
  const scheduleCheck = validateModelPriceScheduleForEndpoint(effectiveBaseUrl, schedule, {
    provider: model.provider,
    modelId: model.id,
  });
  if (!scheduleCheck.ok && !standardCatalog) return null;
  const u = msg.usage;
  if (!u) return null;
  const totalTok = (u.input ?? 0) + (u.output ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
  if (totalTok <= 0) return null;
  if (
    scheduleCheck.ok && scheduleCheck.isExplicitFake &&
    schedule.syntheticFixedActualMu !== undefined &&
    schedule.syntheticFixedActualMu !== null
  ) {
    return schedule.syntheticFixedActualMu;
  }
  const cacheReadRate = schedule.cacheReadPerMTokMu ?? schedule.inputPerMTokMu;
  const cacheWriteRate = schedule.cacheWritePerMTokMu ?? schedule.inputPerMTokMu;
  const inputCost = ((u.input ?? 0) * schedule.inputPerMTokMu) / 1_000_000;
  const cacheReadCost = ((u.cacheRead ?? 0) * cacheReadRate) / 1_000_000;
  const cacheWriteCost = ((u.cacheWrite ?? 0) * cacheWriteRate) / 1_000_000;
  const outputCost = ((u.output ?? 0) * schedule.outputPerMTokMu) / 1_000_000;
  return Math.max(standardCatalog ? 0 : 1, Math.ceil(inputCost + cacheReadCost + cacheWriteCost + outputCost));
}

export function createGuardedModelFetch(
  underlyingFetch: typeof globalThis.fetch = globalThis.fetch,
  onHttpFetchAttempt?: (url: string) => void,
  egressPolicy?: EgressPolicy,
  hooks?: {
    wireValidator?: (rawBody: string | undefined) => { ok: true } | { ok: false; code: string };
    onBoundaryOutcome?: (outcome: ModelFetchBoundaryOutcome) => void;
  },
): typeof globalThis.fetch {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    try {
      assertModelUrl(rawUrl, egressPolicy);
    } catch (err) {
      hooks?.onBoundaryOutcome?.({ kind: "egress_blocked" });
      throw err;
    }
    if (hooks?.wireValidator) {
      const bodyStr = typeof init?.body === "string" ? init.body : undefined;
      const wireCheck = hooks.wireValidator(bodyStr);
      if (!wireCheck.ok) {
        hooks.onBoundaryOutcome?.({ kind: "wire_contract_violation" });
        throw new Error(`model_wire_contract_violation:${wireCheck.code}`);
      }
    }
    const guardedInit: RequestInit = {
      ...init,
      redirect: "manual",
    };
    let response: Response;
    try {
      // A synchronous admission failure is not an HTTP attempt. Dispatch
      // first so a revocation observed here applies to subsequent sends.
      const request = underlyingFetch(input, guardedInit);
      try { onHttpFetchAttempt?.(rawUrl); }
      catch (error) {
        void request.then(r => r.body?.cancel()).catch(() => {});
        throw error;
      }
      response = await request;
    } catch (err) {
      if (err instanceof EgressBlockedError) {
        hooks?.onBoundaryOutcome?.({ kind: "egress_blocked" });
        throw err;
      }
      const code = mapLocalFetchTransportErrorCode(err);
      hooks?.onBoundaryOutcome?.({ kind: "transport_error", code });
      throw new Error(`model_transport_error:${code}`);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location") ?? "(missing)";
      void response.body?.cancel().catch(() => {});
      hooks?.onBoundaryOutcome?.({ kind: "egress_blocked" });
      throw new EgressBlockedError(
        location,
        `Model egress blocks HTTP ${response.status} redirect from ${rawUrl} to ${location}`,
      );
    }
    // S2-P0-4: NEVER forward arbitrary remote HTTP error bodies into pi-ai errorMessage!
    // Cancel raw remote body immediately and substitute a controlled HTTP status JSON payload.
    if (!response.ok) {
      const status = Number.isInteger(response.status) ? response.status : 500;
      void response.body?.cancel().catch(() => {});
      hooks?.onBoundaryOutcome?.({ kind: "http_error", status });
      return new Response(
        JSON.stringify({
          error: {
            message: `model_provider_http_${status}`,
            type: "model_provider_http_error",
            code: `model_provider_http_${status}`,
          },
        }),
        {
          status,
          statusText: `HTTP ${status}`,
          headers: { "content-type": "application/json" },
        },
      );
    }
    hooks?.onBoundaryOutcome?.({ kind: "http_ok" });
    return response;
  };
}

export interface HostModelsController {
  models: Models;
  isWrappedEgress: true;
  swapModelSlots: (slots: ModelSlotConfig[], beforeCommit?: () => void) => void;
  getCacheAffinity: (conversationId: string) => { sessionId: string; prefix: string } | undefined;
}

// Metadata only. Keep the catalog separate from the guarded egress registry.
let catalog: Pick<Models, "getProvider" | "getProviders" | "getModel"> | undefined;

function builtinCatalog() {
  if (!catalog) {
    const models = createModels({ authContext: { env: async () => undefined, fileExists: async () => false } });
    for (const provider of builtinProviders()) models.setProvider(provider);
    catalog = models;
  }
  return catalog;
}

const preferredProviders = ["deepseek", "openai", "anthropic", "google", "openrouter", "xai", "moonshotai",
  "moonshotai-cn", "zai", "minimax", "groq", "mistral"];
const nonKeyProviders = new Set(["amazon-bedrock", "google-vertex", "openai-codex", "github-copilot", "azure", "faux"]);
const modelApis = new Set(["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai", "mistral-conversations"]);

function apiKeySupported(provider: Provider, model: Model<Api>) {
  return Boolean(provider.auth?.apiKey && !nonKeyProviders.has(provider.id) && modelApis.has(model.api) &&
    (model.baseUrl ?? provider.baseUrl)?.startsWith("https://") && !/[{}]/u.test(model.baseUrl ?? provider.baseUrl ?? ""));
}

export function listOperatorModelCatalog() {
  const rank = (id: string) => preferredProviders.includes(id) ? preferredProviders.indexOf(id) : preferredProviders.length;
  return [...builtinCatalog().getProviders()].sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name)).map((provider) => ({
    id: provider.id,
    name: provider.name,
    models: provider.getModels().map((model) => {
      const contract = getVerifiedModelBoundContract(provider.id, model.id);
      return {
        id: model.id, name: model.name, api: model.api,
        defaultBaseUrl: model.baseUrl ?? provider.baseUrl,
        contextWindow: model.contextWindow, maxTokens: model.maxTokens,
        reasoning: model.reasoning, cost: model.cost,
        supportedThinkingLevels: getSupportedThinkingLevels(model),
        verified: Boolean(contract),
        apiKeySupported: apiKeySupported(provider, model),
        verifiedEndpoints: contract?.allowedOfficialBaseUrls ?? [],
      };
    }),
  }));
}

export type OperatorModelOptions = {
  apiMode?: "builtin" | "custom-openai";
  customDisplayName?: string;
  contextWindow?: number;
  maxTokens?: number;
  inputPerMTokMu?: number;
  outputPerMTokMu?: number;
  allowLoopback?: boolean;
};

export function resolveOperatorModel(provider: string, modelId: string, rawBaseUrl: string,
  options: OperatorModelOptions = {}) {
  const builtin = builtinCatalog().getProvider(provider);
  const model = builtinCatalog().getModel(provider, modelId);
  const contract = getVerifiedModelBoundContract(provider, modelId);
  const baseUrl = (rawBaseUrl.trim() || (model?.baseUrl ?? builtin?.baseUrl ?? "")).replace(/\/+$/, "");
  if (options.apiMode !== "custom-openai" && model && contract?.allowedOfficialBaseUrls.includes(baseUrl)) {
    return verifiedOperatorModel(provider, modelId, baseUrl, contract);
  }
  const custom = options.apiMode === "custom-openai" && provider === "custom-openai";
  if (!custom && (!builtin || !model || !apiKeySupported(builtin, model))) return null;
  if (!modelId.trim() || modelId.length > 200 || /[\s<>]/u.test(modelId)) return null;
  let url: URL;
  try { url = parseWebUrl(baseUrl); } catch { return null; }
  if (/[?#{}]/u.test(baseUrl)) return null;
  const allowLoopback = custom && options.allowLoopback === true && ["127.0.0.1", "localhost"].includes(url.hostname);
  if (allowLoopback ? url.protocol !== "http:" && url.protocol !== "https:" :
      url.protocol !== "https:" || isLoopbackHost(url.hostname)) return null;
  const contextWindow = custom ? options.contextWindow ?? 128_000 : model!.contextWindow;
  const maxOutputTokens = custom ? options.maxTokens ?? 4096 : model!.maxTokens;
  const validateSize = (value: number, end: number) => Number.isSafeInteger(value) && value > 0 && value <= end;
  if (!validateSize(contextWindow, 10_000_000) || !validateSize(maxOutputTokens, contextWindow)) return null;
  const cost = (price: number | undefined, fallback: number) => Math.ceil((price ?? fallback) * 1_000_000);
  const inputPerMTokMu = custom ? options.inputPerMTokMu ?? 1_000_000 : cost(model!.cost?.input, 1);
  const outputPerMTokMu = custom ? options.outputPerMTokMu ?? 3_000_000 : cost(model!.cost?.output, 3);
  if ([inputPerMTokMu, outputPerMTokMu].some((rate) => !Number.isSafeInteger(rate) || rate < 0 || rate > 1_000_000_000)) return null;
  return {
    provider, routerModelId: modelId, workerModelId: modelId,
    baseUrl: url.href.replace(/\/+$/, ""), allowedRemoteHosts: allowLoopback ? [] : [url.hostname],
    contextWindow, maxTokens: Math.min(4096, maxOutputTokens), maxOutputTokens, standardCatalog: true as const, allowLoopback,
    priceSchedule: {
      provider, modelId, priceVersion: custom ? "operator-custom-v1" : "pi-ai-1.12.0",
      inputPerMTokMu, outputPerMTokMu,
      cacheReadPerMTokMu: custom ? inputPerMTokMu : cost(model!.cost?.cacheRead, inputPerMTokMu / 1_000_000),
      cacheWritePerMTokMu: custom ? inputPerMTokMu : cost(model!.cost?.cacheWrite, inputPerMTokMu / 1_000_000),
      allowTokenBoundEstimation: true,
    } satisfies ModelPriceSchedule,
  };
}

function verifiedOperatorModel(provider: string, modelId: string, baseUrl: string, contract: VerifiedModelBoundContract) {
  return {
    provider,
    routerModelId: modelId,
    workerModelId: modelId,
    baseUrl,
    allowedRemoteHosts: [new URL(baseUrl).hostname],
    contextWindow: contract.publishedContextWindowTokens,
    maxTokens: Math.min(4096, contract.maxTokensHardCeiling),
    maxOutputTokens: contract.maxTokensHardCeiling,
    standardCatalog: undefined,
    allowLoopback: false,
    priceSchedule: {
      provider,
      modelId,
      priceVersion: contract.contractVersion,
      boundContractVersion: contract.contractVersion,
      inputPerMTokMu: contract.minInputPerMTokMu,
      outputPerMTokMu: contract.minOutputPerMTokMu,
      cacheReadPerMTokMu: contract.minCacheReadPerMTokMu,
      cacheWritePerMTokMu: contract.minCacheWritePerMTokMu,
      allowTokenBoundEstimation: true,
    } satisfies ModelPriceSchedule,
  };
}

/**
 * Builds the unified host Models egress wrapping pi-ai Models.
 * Reuses pi-ai's built-in provider catalog & wire protocols for all known providers
 * (zero hand-maintained provider dialects), while keeping auth (HostCredentialVault),
 * endpoint/disclosure/billing admission, T6 atomic reservation, maxRetries=0, wire
 * contract verification, error reduction, and T7 settlement strictly under host control.
 */
export function operatorThinkingLevels(provider: string, modelId: string, standardCatalog?: true): ModelThinkingLevel[] {
  const model = builtinCatalog().getModel(provider, modelId);
  const contract = getVerifiedModelBoundContract(provider, modelId);
  if (model && standardCatalog) return getSupportedThinkingLevels(model);
  if (!model || !contract?.maxTokensIncludesReasoning || contract.requiredWireThinkingMode !== "allowed") return ["off"];
  return getSupportedThinkingLevels(model).filter((level) => contract.allowedThinkingLevels?.includes(level));
}

export function normalizeOperatorThinking(provider: string, modelId: string, level: ModelThinkingLevel, standardCatalog?: true): ModelThinkingLevel {
  const model = builtinCatalog().getModel(provider, modelId);
  if (!model) return "off";
  const clamped = clampThinkingLevel(model, level);
  return operatorThinkingLevels(provider, modelId, standardCatalog).includes(clamped) ? clamped : "off";
}

export function createHostModelsEgress(config: HostModelsConfig): HostModelsController {
  const nowFn = config.now ?? (() => Date.now());
  const egressPolicy = config.egressPolicy ?? {};
  let inner = createModels();
  let activeSlotMapRef: ReadonlyMap<string, ModelSlotConfig> = new Map();
  const affinities = new Map<string, { sessionId: string; prefix: string }>();

  const applySlots = (slots: ModelSlotConfig[], verify: boolean, beforeCommit?: () => void): void => {
    for (const s of slots) {
      assertModelUrl(s.baseUrl, egressPolicy);
      if (verify && (estimateModelSlotMaximumMu(s) === null ||
          !config.vault.validateBinding({ slotId: s.credentialSlotId, provider: s.provider, modelId: s.modelId, baseUrl: s.baseUrl }, egressPolicy).ok ||
          config.vault.getBinding(s.credentialSlotId)?.priceVersion !== s.priceSchedule?.priceVersion ||
          !config.vault.resolveSecretInMemory(s.credentialSlotId))) throw new Error("invalid_model_slot");
    }
    const nextModels = createModels();
    const nextSlots = new Map(slots.map((slot, index) => [
      `${slot.pool ?? "prod"}:${slot.slotName}:${index}`,
      Object.freeze({ ...slot, priceSchedule: slot.priceSchedule && Object.freeze({ ...slot.priceSchedule }) }),
    ]));
    const byProvider = new Map<string, ModelSlotConfig[]>();
    for (const s of slots) {
      const list = byProvider.get(s.provider) ?? [];
      list.push(s);
      byProvider.set(s.provider, list);
    }

    for (const [providerId, providerSlots] of byProvider.entries()) {
      const first = providerSlots[0]!;
      const builtin = builtinCatalog().getProvider(providerId);
      const definitions = providerSlots.map(slot => builtinCatalog().getModel(providerId, slot.modelId));
      const catalogOutputLimits = new Map<string, number>();
      for (const slot of providerSlots) {
        catalogOutputLimits.set(slot.modelId, Math.max(catalogOutputLimits.get(slot.modelId) ?? 0, slot.maxTokens));
      }

      const modelDefs: Model<Api>[] = providerSlots.map((s, index) => {
        const hostCost = s.priceSchedule
          ? {
              input: s.priceSchedule.inputPerMTokMu / 1_000_000,
              output: s.priceSchedule.outputPerMTokMu / 1_000_000,
              cacheRead: (s.priceSchedule.cacheReadPerMTokMu ?? 0) / 1_000_000,
              cacheWrite: (s.priceSchedule.cacheWritePerMTokMu ?? 0) / 1_000_000,
            }
          : undefined;
        const builtinModel = definitions[index];
        if (builtinModel) {
          // Reuse pi-ai's authoritative built-in model definition (api, reasoning, thinkingLevelMap, compat, headers)
          // while overriding the host-governed endpoint, input boundary, caps, and cost schedule.
          return {
            ...builtinModel,
            baseUrl: s.baseUrl,
            input: allowedModelImages(s) ? ["text", "image"] : ["text"],
            contextWindow: s.contextWindow,
            maxTokens: catalogOutputLimits.get(s.modelId)!,
            ...(hostCost ? { cost: hostCost } : {}),
          };
        }
        return {
          id: s.modelId,
          name: `${s.provider}/${s.modelId}`,
          api: "openai-completions",
          provider: s.provider,
          baseUrl: s.baseUrl,
          reasoning: false,
          input: allowedModelImages(s) ? ["text", "image"] : ["text"],
          cost: hostCost ?? { input: 0.3, output: 1.2, cacheRead: 0, cacheWrite: 0 },
          contextWindow: s.contextWindow,
          maxTokens: catalogOutputLimits.get(s.modelId)!,
        };
      });

      const hostAuth = {
        apiKey: {
          name: `host-slot:${first.credentialSlotId}`,
          resolve: async () => {
            // Inject secret strictly from host memory vault; never persisted in checkpoints or read from process.env.
            const secret = config.vault.resolveSecretInMemory(first.credentialSlotId);
            if (!secret) return undefined;
            return {
              auth: { apiKey: secret },
              source: `host-memory:${first.credentialSlotId}`,
            };
          },
        },
      };

      const usesBuiltinModels = Boolean(builtin && definitions.every(Boolean));
      nextModels.setProvider(
        createProvider({
          id: providerId,
          name: builtin?.name ?? providerId,
          baseUrl: first.baseUrl,
          ...(builtin?.headers ? { headers: builtin.headers } : {}),
          auth: hostAuth,
          models: modelDefs,
          api: usesBuiltinModels && builtin
            ? {
                stream: (m, ctx, opts) => builtin.stream(m, ctx, opts),
                streamSimple: (m, ctx, opts) => builtin.streamSimple(m, ctx, opts),
              }
            : {
                stream: openAiCompletionsStream,
                streamSimple: openAiCompletionsStreamSimple,
              },
        }),
      );
    }
    beforeCommit?.();
    inner = nextModels;
    activeSlotMapRef = nextSlots;
  };

  applySlots(config.slots, false);

  const findSlot = (model: Model<Api>, purpose: BudgetPurpose, pool: BudgetPool): ModelSlotConfig | undefined => {
    const allSlots = [...activeSlotMapRef.values()];
    const candidates = allSlots.filter((slot) =>
      (slot.pool ?? "prod") === pool && slot.provider === model.provider && slot.modelId === model.id);
    const explicit = candidates.find((slot) => slot.slotName === purpose);
    if (explicit && config.followActiveSlots && pool === "prod" && (purpose === "router" || purpose === "worker")) {
      return allSlots.find((slot) => (slot.pool ?? "prod") === pool && slot.slotName === purpose &&
        slot.provider === explicit.provider && slot.credentialSlotId === explicit.credentialSlotId) ?? explicit;
    }
    if (explicit || pool !== "prod" || purpose === "summary" || purpose === "classify") return explicit;
    return candidates.find((slot) => slot.slotName === "router" || slot.slotName === "worker");
  };

  const recordEgressDenial = (
    requestId: string,
    code: string,
    message: string,
    extra: Record<string, unknown>,
  ): void => {
    withImmediateTx(config.govDb, () => {
      writeAuditEvent(config.govDb, {
        entityType: "budget_denial",
        entityId: requestId,
        eventKey: `deny:${requestId}`,
        eventType: "budget_denied",
        occurredAt: nowFn(),
        details: { code, message, runtimeEpoch: config.getRuntimeEpoch(), ...extra },
      });
    });
  };

  const guardedStreamSimple = (
    model: Model<Api>,
    ctx: AiContext,
    options: ModelsSimpleStreamOptions | undefined,
    entryMethod: "streamSimple" | "completeSimple",
  ): AssistantMessageEventStream => {
    const modelsForRequest = inner;
    const now = nowFn();
    let requestId = mintId("mreq");

    // 1. Resolve unforgeable phase attribution from HostPhaseTelemetry WeakMap
    const attr = config.telemetry.resolve(options?.telemetry);
    if (!attr) {
      const msg = `Blocked model send (${requestId}): missing trusted pi.durable.phase telemetry attribution`;
      recordEgressDenial(requestId, "unknown_budget_owner", msg, {
        provider: model.provider,
        modelId: model.id,
        entryMethod,
      });
      return createImmediateErrorStream(model, msg, now);
    }

    const owner = config.resolveBudgetOwner(attr, model);
    if (!owner) {
      const msg = `Blocked model send (${requestId}): cannot attribute task ${attr.taskId} (${attr.taskName}) to a budget owner`;
      recordEgressDenial(requestId, "unknown_budget_owner", msg, {
        piTaskId: attr.taskId,
        piTaskName: attr.taskName,
        provider: model.provider,
        modelId: model.id,
        entryMethod,
      });
      return createImmediateErrorStream(model, msg, now);
    }

    const research = attr.taskName === RESEARCH_TASK_KIND;
    if (research !== owner.ownerTaskId.startsWith("research:")) {
      return createImmediateErrorStream(model, "Research task authority is unavailable.", now);
    }

    // 2. Validate model slot, outbound authorization, and credential/endpoint binding
    const poolBinding = getBudgetPoolBinding(config.govDb, config.getRuntimeEpoch(), owner.ownerTaskId);
    const pool = poolBinding?.pool ?? "prod";
    const convAuth = config.resolveConversationAuth?.(owner.conversationId);
    const runtimeEpoch = config.getRuntimeEpoch();
    const conversationAllowed = () => {
      const worker = config.govDb.prepare(`
        SELECT w.parent_conversation_id, w.status, w.cancelled_at,
          json_extract(w.receipt_json, '$.scopeEpoch') = s.scope_epoch AS current_scope
          FROM background_worker_bindings w JOIN scopes s ON s.scope_id = w.scope_id
         WHERE w.runtime_epoch = ? AND w.child_conversation_id = ?
      `).get(runtimeEpoch, owner.conversationId);
      const identity = { runtimeEpoch, conversationId: owner.conversationId, ...convAuth };
      const correctConversation = config.resolveTaskConversation?.(attr.taskId) === owner.conversationId;
      const offlineSummary = pool === "summary" && owner.purpose === "summary" &&
        config.allowOfflineSummary?.(attr.taskId, owner) === true;
      return correctConversation && convAuth && pool !== "shadow" &&
        (offlineSummary || hasProductionConversation(config.govDb, { ...identity, principalId: convAuth.principalId })) &&
        (!worker || (worker["status"] === "RUNNING" && worker["cancelled_at"] === null && worker["current_scope"] === 1 &&
          hasConversationAccess(config.govDb, {
            ...identity, principalId: convAuth.principalId, conversationId: String(worker["parent_conversation_id"]),
          })));
    };
    if (!conversationAllowed()) {
        const msg = "Conversation access or Worker authority has expired.";
        recordEgressDenial(requestId, "source_read_revoked", msg, {
          conversationId: owner.conversationId, ownerTaskId: owner.ownerTaskId, purpose: owner.purpose,
        });
        return createImmediateErrorStream(model, msg, now);
    }
    const isolated = pool !== "prod" || owner.purpose === "summary" || owner.purpose === "classify";
    const identityMatches = !isolated || (poolBinding && convAuth &&
      poolBinding.principal_id === convAuth.principalId && poolBinding.scope_id === convAuth.scopeId);
    const slot = identityMatches ? findSlot(model, owner.purpose, pool) : undefined;
    if (!slot || (isolated && model.baseUrl.replace(/\/+$/, "") !== slot.baseUrl.replace(/\/+$/, ""))) {
      const msg = `Blocked model send (${requestId}): unregistered model ${model.provider}/${model.id}`;
      recordEgressDenial(requestId, "invalid_binding", msg, {
        conversationId: owner.conversationId,
        ownerTaskId: owner.ownerTaskId,
        purpose: owner.purpose,
      });
      return createImmediateErrorStream(model, msg, now);
    }
    if (model.id !== slot.modelId || (config.followActiveSlots && model.baseUrl !== slot.baseUrl && !isolated)) {
      model = modelsForRequest.getModel(slot.provider, slot.modelId) ?? model;
    }
    if (!slot.outboundAuthorized) {
      const msg = `Blocked model send (${requestId}): outbound data authorization denied for ${slot.provider}/${slot.modelId}`;
      recordEgressDenial(requestId, "outbound_denied", msg, {
        conversationId: owner.conversationId,
        ownerTaskId: owner.ownerTaskId,
        purpose: owner.purpose,
      });
      return createImmediateErrorStream(model, msg, now);
    }

    // 2b. V02 Data Disclosure re-verification on EVERY send (generation, delegation, compaction, durable retry)
    // ADR-0026: Extract and bind original authority evidence on every protected path; never fall back to an unchecked branch.
    let boundAuthority: RequestAuthorityBinding | null = null;
    if (config.resolveConversationAuth) {
      if (!convAuth) {
        const msg = `Blocked model send (${requestId}): missing conversation authority`;
        recordEgressDenial(requestId, "source_read_revoked", msg, {
          conversationId: owner.conversationId,
          ownerTaskId: owner.ownerTaskId,
          purpose: owner.purpose,
          piTaskId: String(attr.taskId),
        });
        return createImmediateErrorStream(model, msg, now, "aborted");
      }
      const disclosureSlot = owner.purpose === "compaction" ? "compaction" : slot.slotName;
      if (!research && attr.taskName !== COGNITIVE_TASK_KIND && attr.taskName !== RADAR_TASK_KIND) {
        const prepared = prepareVaultHistory(config.govDb, { ...convAuth, runtimeEpoch,
          conversationId: owner.conversationId, provider: model.provider, modelId: model.id,
          baseUrl: model.baseUrl ?? slot.baseUrl, slotName: disclosureSlot, now }, ctx);
        if (!prepared) {
          const msg = "Vault history is unavailable.";
          recordEgressDenial(requestId, "disclosure_denied", msg, { conversationId: owner.conversationId });
          return createImmediateErrorStream(model, msg, now);
        }
        ctx = prepared;
      }
      const lineage = config.resolveRequestLineage?.({
        runtimeEpoch,
        conversationId: owner.conversationId,
        ownerTaskId: owner.ownerTaskId,
        piTaskId: attr.taskId,
        piTaskName: attr.taskName,
        purpose: owner.purpose,
      });
      if (lineage && !lineage.ok) {
        recordEgressDenial(requestId, lineage.code, lineage.reason, {
          conversationId: owner.conversationId,
          ownerTaskId: owner.ownerTaskId,
          purpose: owner.purpose,
          piTaskId: String(attr.taskId),
        });
        return createImmediateErrorStream(model, lineage.code, now, "aborted");
      }
      const scopeRow = config.govDb.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(convAuth.scopeId) as ScopeRow | undefined;
      if (!scopeRow || scopeRow.cancelled !== 0 || !isPrincipalAuthorizedForScope(scopeRow, convAuth.principalId)) {
        const msg = `Blocked model send (${requestId}): scope authority unavailable`;
        recordEgressDenial(requestId, "source_read_revoked", msg, {
          conversationId: owner.conversationId,
          ownerTaskId: owner.ownerTaskId,
          purpose: owner.purpose,
          piTaskId: String(attr.taskId),
        });
        return createImmediateErrorStream(model, msg, now);
      }
      const discCheck = evaluateConversationModelDisclosure(config.govDb, {
        runtimeEpoch,
        conversationId: owner.conversationId,
        principalId: convAuth.principalId,
        scopeId: convAuth.scopeId,
        provider: model.provider,
        modelId: model.id,
        baseUrl: model.baseUrl ?? slot.baseUrl,
        slotName: disclosureSlot,
        now,
      });
      if (!discCheck.ok) {
        const msg = `Blocked model send (${requestId}): ${discCheck.reason}`;
        recordEgressDenial(requestId, discCheck.code, msg, {
          conversationId: owner.conversationId,
          ownerTaskId: owner.ownerTaskId,
          purpose: owner.purpose,
          piTaskId: String(attr.taskId),
          blockedSource: discCheck.blockedSource,
          provider: model.provider,
          modelId: model.id,
          baseUrl: model.baseUrl ?? slot.baseUrl,
          slotName: disclosureSlot,
        });
        return createImmediateErrorStream(model, msg, now);
      }
      boundAuthority = {
        v: 1,
        requestId,
        runtimeEpoch,
        conversationId: owner.conversationId,
        ownerTaskId: owner.ownerTaskId,
        piTaskId: String(attr.taskId),
        piTaskName: attr.taskName,
        principalId: convAuth.principalId,
        scopeId: convAuth.scopeId,
        scopeEpoch: scopeRow.scope_epoch,
        purpose: owner.purpose,
        slotName: slot.slotName,
        disclosureSlot,
        provider: model.provider,
        modelId: model.id,
        baseUrl: (model.baseUrl ?? slot.baseUrl).replace(/\/+$/, ""),
        entryMethod,
        ...(lineage?.parentRoundKey ? { parentRoundKey: lineage.parentRoundKey } : {}),
        ...(lineage?.firstEntryId !== undefined ? { firstEntryId: lineage.firstEntryId } : {}),
        inheritedRequestIds: lineage?.inheritedRequestIds ?? [],
        sources: discCheck.evidence,
      };
    } else if (listConversationSources(config.govDb, runtimeEpoch, owner.conversationId).length > 0) {
      const msg = `Blocked model send (${requestId}): protected sources require conversation authority`;
      recordEgressDenial(requestId, "disclosure_denied", msg, {
        conversationId: owner.conversationId,
        ownerTaskId: owner.ownerTaskId,
        purpose: owner.purpose,
        piTaskId: String(attr.taskId),
      });
      return createImmediateErrorStream(model, msg, now, "aborted");
    }
    const bindingCheck = config.vault.validateBinding(
      {
        slotId: slot.credentialSlotId,
        provider: model.provider,
        modelId: model.id,
        baseUrl: model.baseUrl ?? slot.baseUrl,
      },
      egressPolicy,
    );
    if (!bindingCheck.ok) {
      const msg = `Blocked model send (${requestId}): ${bindingCheck.reason}`;
      recordEgressDenial(requestId, "invalid_binding", msg, {
        conversationId: owner.conversationId,
        ownerTaskId: owner.ownerTaskId,
        purpose: owner.purpose,
        credentialSlotId: slot.credentialSlotId,
      });
      return createImmediateErrorStream(model, msg, now);
    }

    // 3. Calculate provable conservative integer microUSD upper bound (fail closed if unknown!)
    const effectiveBaseUrl = model.baseUrl ?? slot.baseUrl;
    const requestedMaxTokens =
      typeof options?.maxTokens === "number" && Number.isFinite(options.maxTokens) && options.maxTokens > 0
        ? Math.floor(options.maxTokens)
        : undefined;
    // Router and Worker may resolve to the same SDK model. Enforce the selected slot's cap.
    const modelMaxTokens =
      Number.isFinite(slot.maxTokens) && slot.maxTokens > 0 ? Math.floor(slot.maxTokens) : 0;
    const effectiveMaxTokens =
      requestedMaxTokens !== undefined && modelMaxTokens > 0
        ? Math.min(requestedMaxTokens, modelMaxTokens)
        : modelMaxTokens;
    const configuredLevel = config.followActiveSlots && pool === "prod" && !config.hasExplicitThinkingOff?.(owner.conversationId)
      ? slot.thinkingLevel : undefined;
    const rawLevel = options?.reasoning ?? configuredLevel ?? "off";
    const expectedLevel = research || owner.purpose === "compaction" || owner.purpose === "summary" || attr.taskName === COGNITIVE_TASK_KIND || attr.taskName === RADAR_TASK_KIND ? "off" :
      model.reasoning ? clampThinkingLevel(model, rawLevel) : rawLevel;
    const attachmentsTextOnly = research || owner.purpose !== "router" && owner.purpose !== "worker" || pool !== "prod";
    const imageInput = attachmentsTextOnly ? undefined : allowedModelImages(slot);
    try {
      ctx = config.resolveAttachmentInputs?.(ctx, owner, slot, attachmentsTextOnly) ?? ctx;
      ctx = fitToolImagesToRequest(ctx, model, imageInput);
    } catch {
      const msg = "Attachment disclosure is unavailable for this model destination.";
      recordEgressDenial(requestId, "disclosure_denied", msg, {
        conversationId: owner.conversationId, ownerTaskId: owner.ownerTaskId, purpose: owner.purpose,
      });
      return createImmediateErrorStream(model, msg, now);
    }
    const boundEst = estimateUpperBoundMu(
      ctx,
      model,
      slot.priceSchedule,
      effectiveBaseUrl,
      effectiveMaxTokens,
      expectedLevel,
      imageInput,
      slot.standardCatalog,
    );
    if (boundEst === null) {
      const msg = `Blocked model send (${requestId}): cannot determine provable conservative microUSD upper bound for ${model.provider}/${model.id}`;
      recordEgressDenial(requestId, "unknown_upper_bound", msg, {
        conversationId: owner.conversationId,
        ownerTaskId: owner.ownerTaskId,
        purpose: owner.purpose,
      });
      return createImmediateErrorStream(model, msg, now);
    }
    const { upperMu, contract } = boundEst;
    if (research && !verifyResearchSend(options?.signal, {
      provider: model.provider, modelId: model.id, baseUrl: effectiveBaseUrl, slotName: slot.slotName,
    }, attr.taskId, owner.ownerTaskId)) {
      return createImmediateErrorStream(model, "Research disclosure is unavailable.", now);
    }

    // 4. Atomic dual-account reservation (T6) strictly BEFORE any physical send
    const reserve = (now:number) => reserveBudget(config.govDb, {
        requestId,
        runtimeEpoch,
        conversationId: owner.conversationId,
        ownerTaskId: owner.ownerTaskId,
        purpose: owner.purpose,
        upperMu,
        now,
        zone: config.zone ?? DEFAULT_TIME_ZONE,
        defaultTaskLimitMu: config.defaultTaskLimitMu ?? DEFAULT_TASK_LIMIT_MU,
        defaultDayLimitMu: config.defaultDayLimitMu ?? DEFAULT_DAY_LIMIT_MU,
        settleTimeoutMs: config.settleTimeoutMs ?? 300_000,
        binding: {
          provider: model.provider,
          modelId: model.id,
          baseUrl: slot.baseUrl,
          credentialSlotId: slot.credentialSlotId,
          priceVersion: slot.priceSchedule?.priceVersion ?? "unknown",
          piTaskId: attr.taskId,
          piTaskName: attr.taskName,
          entryMethod,
        },
        ...(boundAuthority ? { authorityBinding: boundAuthority } : {}),
        injectFaultAfterFirstAccount: config.injectFaultAfterFirstAccount,
      });
    try {
      reserve(now);
    } catch (err) {
      const errMsg = err instanceof BudgetDeniedError ? err.message : err instanceof Error ? err.message : String(err);
      return createImmediateErrorStream(model, errMsg, now);
    }

    const recorded = () => config.onReservationRecorded?.({
      requestId,
      ownerTaskId: owner.ownerTaskId,
      conversationId: owner.conversationId,
      purpose: owner.purpose,
      upperMu,
      method: entryMethod,
    });

    recorded();

    // 5. Provable pre-transport failure check (B06): releases both holds with evidence, 0 HTTP sent!
    const preTransportErr = config.shouldFailBeforeTransport?.(requestId, owner);
    const simulateDns = preTransportErr==="fixture_temporary_dns" && model.provider==="fake-local" && isLoopbackHost(new URL(effectiveBaseUrl).hostname);
    if (preTransportErr && !simulateDns) {
      releaseBudgetReservation(config.govDb, {
        requestId,
        reason: preTransportErr,
        evidenceRef: `pre_transport_abort:${requestId}`,
        now: nowFn(),
      });
      return createImmediateErrorStream(model, `Pre-transport failure (released): ${preTransportErr}`, now);
    }

    // 6. Enforce maxRetries: 0 & explicit maxTokens ceiling matching reserved output bound!
    // Also re-verify egress URL strictly before transport dispatch.
    try {
      assertModelUrl(effectiveBaseUrl, egressPolicy);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      releaseBudgetReservation(config.govDb, {
        requestId,
        reason,
        evidenceRef: `egress_blocked:${requestId}`,
        now: nowFn(),
      });
      return createImmediateErrorStream(model, `Blocked model send (${requestId}): ${reason}`, now);
    }
    config.onTransportDispatch?.({
      requestId,
      baseUrl: effectiveBaseUrl,
      provider: model.provider,
      modelId: model.id,
    });
    const cacheRetention = selectCacheRetention(slot, model, owner.purpose, pool, contract);
    let sessionId = options?.sessionId;
    if (sessionId && pool === "prod" && (owner.purpose === "router" || owner.purpose === "worker")) {
      const prefix = sha256Hex(canonicalJson(JSON.parse(JSON.stringify([
        slot.provider, slot.modelId, effectiveBaseUrl, slot.credentialSlotId, expectedLevel,
        ctx.messages.filter((message) => message.role === "system")
          .map(({ content, sections, toolsAdded, toolsRemoved }) => ({ content, sections, toolsAdded, toolsRemoved })),
      ]))));
      const expectedPrefix = config.govDb.prepare(`SELECT json_extract(details_json, '$.prefix') AS prefix
        FROM audit_events WHERE entity_type = 'conversation_fork_cache' AND entity_id = ? AND event_key = ?`)
        .get(owner.conversationId, config.getRuntimeEpoch())?.prefix;
      if (expectedPrefix !== undefined && expectedPrefix !== prefix) sessionId = undefined;
      if (sessionId) {
        affinities.delete(owner.conversationId);
        affinities.set(owner.conversationId, { sessionId, prefix });
        if (affinities.size > 512) affinities.delete(affinities.keys().next().value!);
      }
    }
    let fetchBoundaryOutcome: ModelFetchBoundaryOutcome | null = null;
    const slotApiKey = config.vault.resolveSecretInMemory(slot.credentialSlotId);
    const cognitive = attr.taskName === COGNITIVE_TASK_KIND || attr.taskName === RADAR_TASK_KIND;
    const actual = { provider: model.provider, modelId: model.id, baseUrl: effectiveBaseUrl, slotName: slot.slotName };
    // Provider SDKs may defer dispatch. Recheck original authority after that delay
    // and, for pinned endpoints, again after resolving DNS and buffering the request.
    let authorityRevoked = false;
    let dispatched = false;
    const sameActiveSlot = (candidate: ModelSlotConfig | undefined): boolean =>
      Boolean(
        candidate &&
        candidate.outboundAuthorized &&
        (candidate.pool ?? "prod") === pool &&
        candidate.slotName === slot.slotName &&
        candidate.provider === slot.provider &&
        candidate.modelId === slot.modelId &&
        candidate.baseUrl.replace(/\/+$/, "") === slot.baseUrl.replace(/\/+$/, "") &&
        candidate.credentialSlotId === slot.credentialSlotId &&
        candidate.priceSchedule?.priceVersion === slot.priceSchedule?.priceVersion,
      );
    const slotStillActive = () =>
      dispatched
        ? [...activeSlotMapRef.values()].some(sameActiveSlot)
        : sameActiveSlot(findSlot(model, owner.purpose, pool));
    // Do not refresh this deadline on progress. Allow a short usage trailer,
    // then leave unknown usage to the existing conservative settlement path.
    let drainTimer: NodeJS.Timeout | undefined;
    let finished = false;
    const revoke = () => {
      if (authorityRevoked) return;
      authorityRevoked = true;
      if (finished) return;
      const abort = () => requestAbort.abort(new Error("disclosure_denied"));
      if (!dispatched) abort();
      else drainTimer = setTimeout(abort, 5_000).unref();
    };
    const authorized = () => {
      if (authorityRevoked) return false;
      try {
        if (config.getRuntimeEpoch() !== runtimeEpoch || !slot.outboundAuthorized || !slotStillActive()) {
          revoke();
          return false;
        }
        if (cognitive && !verifyCognitiveSend(options?.signal, actual)) {
          revoke();
          return false;
        }
        if (research && !verifyResearchSend(options?.signal, actual, attr.taskId, owner.ownerTaskId)) {
          revoke();
          return false;
        }
        if (!convAuth) {
          if (config.resolveConversationAuth) {
            revoke();
            return false;
          }
          return true;
        }
        const live = config.resolveConversationAuth?.(owner.conversationId);
        if (!boundAuthority || live?.principalId !== convAuth.principalId || live.scopeId !== convAuth.scopeId) {
          revoke();
          return false;
        }
        if (!conversationAllowed()) {
          revoke();
          return false;
        }
        const verified = verifyRequestAuthorityBinding(config.govDb, boundAuthority, {
          now: nowFn(),
          currentRuntimeEpoch: config.getRuntimeEpoch(),
          checkCurrentSources: true,
          verifyPersisted: true,
        });
        if (!verified.ok) {
          revoke();
          return false;
        }
        return true;
      } catch {
        revoke();
        return false;
      }
    };
    // Directory-backed streams also revalidate file and grant evidence at publication.
    const checkAtPublication = config.govDb.prepare(
      "SELECT 1 FROM conversation_sources WHERE runtime_epoch=? AND conversation_id=? AND source_type IN ('vault_read','managed_directory')"
    ).get(runtimeEpoch, owner.conversationId);
    const beforeSend = () => {
      if (!authorized()) throw new Error("disclosure_denied");
    };
    const requestAbort = new AbortController();
    const parentSignal = options?.signal ? AbortSignal.any([options.signal, requestAbort.signal]) : requestAbort.signal;
    const idle = streamIdleGuard(parentSignal);
    let replaceActive: ((binding:RequestAuthorityBinding)=>void)|undefined;
    if (boundAuthority) {
      config.onRequestAuthorityBound?.({
        registerRenewal: replace=>{replaceActive=replace},
        requestId,
        binding: boundAuthority,
        isStillAuthorized: authorized,
        abort: revoke,
      });
    }
    const pinned = !config.fetchImpl && slot.standardCatalog;
    let attempted = false;
    let retrySince:number|undefined;
    let closedBeforeSend = false;
    const dispatch = () => {
      if (retrySince!==undefined && config.retryAfter?.()!==retrySince) throw Error('recovery_disabled');
      if (closedBeforeSend || idle.signal.aborted || dispatched) throw new Error("model_send_cancelled");
      beforeSend();
      dispatched = true;
    };
    // Pinned transports resolve DNS and buffer the body before their final
    // synchronous send gate. An abort during that preparation is provably unsent.
    const transportFor = (id:string) => config.fetchImpl ?? (pinned
      ? createPinnedModelFetch(new URL(effectiveBaseUrl).origin, slot.allowLoopback === true,
        slot.allowLoopback === true && slotApiKey === LOCAL_MODEL_CREDENTIAL, () => {
          if (id!==requestId) throw Error("model_attempt_expired");
          dispatch();
        }) : globalThis.fetch);
    // Seal the fetch gate before releasing. A deferred SDK fetch must never
    // be able to spend a reservation after its terminal callback.
    const releaseUnsent = () => {
      if (dispatched || closedBeforeSend) return;
      closedBeforeSend = true;
      try {
        releaseBudgetReservation(config.govDb, {
          requestId, reason: fetchBoundaryOutcome?.kind === "wire_contract_violation"
            ? "model_wire_contract_violation" : cognitive ? "cognitive_not_dispatched" : "model_not_dispatched",
          evidenceRef: (fetchBoundaryOutcome?.kind === "wire_contract_violation" ? "wire_contract_violation:" : "pre_transport_abort:") +
            requestId, now: nowFn(),
        });
      } catch { /* closed database retains the conservative hold */ }
    };
    const guardedFetch = createGuardedModelFetch(
      (input, init) => {
        if (closedBeforeSend || idle.signal.aborted) throw new Error("cognitive_send_cancelled");
        if (attempted) throw new Error("model_duplicate_transport");
        attempted = true;
        if (pinned || simulateDns) beforeSend();
        else dispatch();
        // ADR-0043. One SDK fetch. Only the pinned pre-socket DNS failure
        // may receive a fresh reservation. Each transport closes over its own ID.
        if (!pinned && !simulateDns) return transportFor(requestId)(input,init);
        const send = async (attempt:number,fixture:boolean):Promise<Response> => {
          try {
            if (fixture) throw Object.assign(new Error("fixture"),{code:"EAI_AGAIN"});
            return await transportFor(requestId)(input,init);
          } catch (error) {
            if (dispatched || closedBeforeSend || finished || idle.signal.aborted || !boundAuthority || !replaceActive ||
                (error as NodeJS.ErrnoException)?.code!=="EAI_AGAIN" ||
                attr.taskName!==GenerationTask.definition.name || entryMethod!=="streamSimple" ||
                owner.purpose!=="router" || pool!=="prod" || research || cognitive ||
                typeof init?.body!=="string" || input instanceof Request) throw error;
            releaseUnsent();
            const old:RequestAuthorityBinding=boundAuthority;
            const next=attempt+1;
            const since=config.retryAfter?.();
            if (since===undefined || !canRetryUnsent(config.govDb,old,next,since)) throw error;
            await delay(retryDelayMs({baseDelayMs:2000},next),undefined,{signal:idle.signal});
            if (finished || idle.signal.aborted || init.signal?.aborted || !authorized() ||
                requestId!==old.requestId || findSlot(model,owner.purpose,pool)!==slot ||
                config.vault.resolveSecretInMemory(slot.credentialSlotId)!==slotApiKey ||
                config.retryAfter?.()!==since || !canRetryUnsent(config.govDb,old,next,since)) throw error;
            retrySince=since;
            assertModelUrl(effectiveBaseUrl,egressPolicy);
            requestId=mintId("mreq");
            boundAuthority={...old,requestId,inheritedRequestIds:[...old.inheritedRequestIds,old.requestId]};
            try {reserve(nowFn())}
            catch (denied) {
              requestId=old.requestId;
              boundAuthority=old;
              throw denied;
            }
            closedBeforeSend=false;
            replaceActive(boundAuthority);
            recorded();
            const fault=config.shouldFailBeforeTransport?.(requestId,owner);
            if (fault && (!simulateDns || fault!=="fixture_temporary_dns")) throw error;
            beforeSend();
            config.onTransportDispatch?.({requestId,baseUrl:effectiveBaseUrl,provider:model.provider,modelId:model.id});
            if (!pinned && !fault) dispatch();
            return send(next,!!fault);
          }
        };
        return send(0,simulateDns);
      },
      config.onHttpFetchAttempt,
      egressPolicy,
      {
        ...(contract
          ? {
              wireValidator: (rawBody: string | undefined) =>
                validateOutgoingWireRequestForContract(rawBody, model.id, effectiveMaxTokens, contract, expectedLevel, attachmentsTextOnly, cacheRetention),
            }
          : imageInput ? { wireValidator(rawBody: string | undefined) {
            try {
              if (rawBody && validateWireImageBlocks(JSON.parse(rawBody), imageInput)) return { ok: true as const };
            } catch { /* malformed wire */ }
            return { ok: false as const, code: "wire_non_text_input_forbidden" };
          } } : {}),
        onBoundaryOutcome: (outcome: ModelFetchBoundaryOutcome) => {
          fetchBoundaryOutcome = outcome;
        },
      },
    );
    const enforcedOptions: ModelsSimpleStreamOptions = {
      ...options,
      reasoning: expectedLevel === "off" ? undefined : expectedLevel,
      ...(slotApiKey ? { apiKey: slotApiKey } : {}),
      maxTokens: effectiveMaxTokens,
      maxRetries: 0,
      cacheRetention,
      sessionId,
      fetch: guardedFetch,
      signal: idle.signal,
    };
    const streamStartedAt = performance.now();
    const underlyingStream = (() => {
      try { return modelsForRequest.streamSimple(model, ctx, enforcedOptions); }
      catch (error) { idle.close(); releaseUnsent(); throw error; }
    })();

    // Non-invasive streaming delta tap + S2-P0-4 authoritative host-side error reducer
    // Reduces any remote error event/result strictly from host fetch outcome + closed enums (NEVER remote text!)
    let firstTokenMs: number | null = null;
    let accumulatedText = "";
    let accumulatedThinking = "";
    let lastEmitAt = 0;
    installStreamPipeline(underlyingStream, [
      ...config.vault.registeredSlotMarkersForAudit(), ...(config.additionalSecretMarkers?.() ?? []),
    ], {
      mayPublish: checkAtPublication ? authorized : undefined,
      onEvent(event) {
        if ((event.type === "text_delta" || event.type === "thinking_delta" || event.type === "toolcall_delta") && event.delta) idle.progress();
        if (event.type === "error" && event.error) {
          if (authorityRevoked) {
            event.reason = "aborted";
            event.error.stopReason = "aborted";
            event.error.errorMessage = "disclosure_denied";
          } else {
            event.error.errorMessage = reduceAuthoritativeModelErrorCode(
              fetchBoundaryOutcome,
              event.error.stopReason,
            );
          }
        } else if (
          event.type === "done" &&
          event.message &&
          (event.message.stopReason === "error" || event.message.stopReason === "aborted")
        ) {
          event.message.errorMessage = authorityRevoked
            ? "disclosure_denied"
            : reduceAuthoritativeModelErrorCode(
                fetchBoundaryOutcome,
                event.message.stopReason,
              );
        } else if ((event.type === "text_delta" || event.type === "thinking_delta") && typeof event.delta === "string" && event.delta.length > 0) {
          const elapsedMs = Math.max(0, Math.round(performance.now() - streamStartedAt));
          const isFirst = firstTokenMs === null;
          if (isFirst) firstTokenMs = elapsedMs;
          if (event.type === "text_delta") accumulatedText += event.delta;
          else accumulatedThinking += event.delta;
          const nowPerf = performance.now();
          if (owner.purpose !== "compaction" && config.onStreamTextDelta && (isFirst || nowPerf - lastEmitAt >= 40)) {
            lastEmitAt = nowPerf;
            if (!checkAtPublication && !authorized()) return;
            config.onStreamTextDelta({
              conversationId: owner.conversationId,
              ownerTaskId: owner.ownerTaskId,
              requestId,
              delta: event.delta,
              accumulatedText,
              accumulatedThinking,
              firstTokenMs: firstTokenMs!,
              elapsedMs,
            });
          }
        }
      },
      onResult(result) {
        if (result.stopReason === "error" || result.stopReason === "aborted") {
          if (authorityRevoked) {
            result.stopReason = "aborted";
            result.errorMessage = "disclosure_denied";
          } else {
            result.errorMessage = reduceAuthoritativeModelErrorCode(fetchBoundaryOutcome, result.stopReason);
          }
        }
      },
    });

    // 7. Observe terminal AssistantMessage for idempotent settlement (T7)
    // Missing usage or transport error leaves reservation HELD for CHARGED_BOUND timeout!
    void underlyingStream.result().then(
      (finalMsg) => {
        finished = true;
        clearTimeout(drainTimer);
        idle.close();
        const totalMs = Math.max(0, Math.round(performance.now() - streamStartedAt));
        const isTerminalError = finalMsg.stopReason === "error" || finalMsg.stopReason === "aborted";
        if (boundAuthority && !isTerminalError) {
          authorized();
        }
        const reducedErrCode = authorityRevoked
          ? "disclosure_denied"
          : isTerminalError
            ? idle.timedOut() ? "model_stream_idle" : reduceAuthoritativeModelErrorCode(fetchBoundaryOutcome, finalMsg.stopReason)
            : null;
        if (isTerminalError) releaseUnsent();
        if (owner.purpose !== "compaction") config.onStreamFinished?.({
          conversationId: owner.conversationId,
          ownerTaskId: owner.ownerTaskId,
          requestId,
          firstTokenMs,
          totalMs,
          stopReason: authorityRevoked ? "aborted" : finalMsg.stopReason,
          errorCode: reducedErrCode,
        });
        if (isTerminalError) return;
        const actualMu = slot.priceSchedule
          ? computeActualMu(finalMsg, slot.priceSchedule, effectiveBaseUrl, model, slot.standardCatalog)
          : null;
        if (actualMu === null) {
          // Usage missing / all-zero: MUST stay HELD (never treat as free!)
          return;
        }
        try {
          settleProviderUsage(config.govDb, {
            requestId,
            actualMu,
            usage: finalMsg.usage,
            eventKey: `provider_usage:${requestId}`,
            evidenceRef: `usage:in=${finalMsg.usage.input},out=${finalMsg.usage.output},cacheRead=${finalMsg.usage.cacheRead ?? 0},cacheWrite=${finalMsg.usage.cacheWrite ?? 0}`,
            now: nowFn(),
          });
        } catch {
          // If DB closed during shutdown/kill, reservation remains HELD safely
        }
      },
      () => {
        finished = true;
        clearTimeout(drainTimer);
        idle.close();
        // A dispatched rejection remains HELD conservatively.
        releaseUnsent();
      },
    );

    return underlyingStream;
  };

  // ADR-0020. A new SDK method must never inherit raw access to the registry.
  function disabled(): never {
    throw new Error("Direct Models access is disabled; use streamSimple/completeSimple egress");
  }
  const models: Models = {
    getModel: (provider, id) => inner.getModel(provider, id),
    getModels: provider => inner.getModels(provider),
    getModelOfType: (type, provider, id) => inner.getModelOfType(type, provider, id),
    getModelsOfType: (type, provider) => inner.getModelsOfType(type, provider),
    getAllModels: provider => inner.getAllModels(provider),
    streamSimple: (model, ctx, options) => guardedStreamSimple(model, ctx, options, "streamSimple"),
    completeSimple: async (model, ctx, options) => guardedStreamSimple(model, ctx, options, "completeSimple").result(),
    getProviders: disabled, getProvider: disabled, refresh: disabled,
    getAuth: disabled, checkAuth: disabled, login: disabled, logout: disabled,
    getAvailable: disabled, getAvailableOfType: disabled, getAllAvailable: disabled,
    stream: disabled, complete: disabled, streamDeferred: disabled,
    fetchDeferred: disabled, cancelDeferred: disabled, generateImages: disabled, classify: disabled,
  };

  return {
    models: Object.freeze(models),
    isWrappedEgress: true,
    swapModelSlots: (slots, beforeCommit) => applySlots(slots, true, beforeCommit),
    getCacheAffinity: (conversationId) => affinities.get(conversationId),
  };
}
