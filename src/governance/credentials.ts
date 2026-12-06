import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withImmediateTx, writeAuditEvent } from "./db.ts";
import { IMAGE_INPUT_LIMITS, type ImageInputContract } from "./image-input.ts";

export function resolveConsoleCredentials(
  defaultPrincipalId: string,
  defaultToken?: string,
  tokens?: Record<string, string>,
): ReadonlyMap<string, string> {
  const credentials = new Map<string, string>();
  for (const [id, token] of Object.entries(tokens ?? {})) {
    const principalId = id.trim();
    if (!principalId || typeof token !== "string" || !token.trim()) continue;
    if (credentials.has(principalId)) throw new Error("Duplicate console principal.");
    credentials.set(principalId, token);
  }
  if (defaultToken?.trim() && !credentials.has(defaultPrincipalId)) {
    credentials.set(defaultPrincipalId, defaultToken);
  }
  return credentials;
}

export function synchronizeConsoleTokenFingerprints(
  db: DatabaseSync,
  credentials: ReadonlyMap<string, string>,
  now: number,
): void {
  withImmediateTx(db, () => {
    const previous = db.prepare(
      "SELECT principal_id, token_fingerprint_sha256 FROM auth_token_fingerprints",
    ).all() as { principal_id: string; token_fingerprint_sha256: string }[];
    const prior = new Map(previous.map((row) => [row.principal_id, row.token_fingerprint_sha256]));
    for (const principalId of new Set([...prior.keys(), ...credentials.keys()])) {
      const token = credentials.get(principalId);
      const fingerprint = token === undefined ? undefined : createHash("sha256")
        .update(JSON.stringify(["aegispi.console.token.v1", principalId, token]), "utf8").digest("hex");
      if (fingerprint === prior.get(principalId)) continue;
      const result = db.prepare(
        "UPDATE sessions SET revoked_at = ? WHERE principal_id = ? AND revoked_at IS NULL",
      ).run(now, principalId);
      if (fingerprint === undefined) {
        db.prepare("DELETE FROM auth_token_fingerprints WHERE principal_id = ?").run(principalId);
      } else {
        db.prepare(`
          INSERT INTO auth_token_fingerprints VALUES (?, ?, ?)
          ON CONFLICT(principal_id) DO UPDATE SET
            token_fingerprint_sha256 = excluded.token_fingerprint_sha256, updated_at = excluded.updated_at
        `).run(principalId, fingerprint, now);
      }
      if (prior.has(principalId) || result.changes > 0) {
        writeAuditEvent(db, {
          entityType: "console_principal", entityId: principalId, eventKey: randomUUID(),
          eventType: "console_token_rotated_sessions_revoked", occurredAt: now,
          details: { revokedSessions: Number(result.changes) },
        });
      }
    }
  });
}

export class Stage1EgressBlockedError extends Error {
  readonly code = "stage1_egress_blocked";
  readonly target: string;
  constructor(target: string, message: string) {
    super(message);
    this.name = "Stage1EgressBlockedError";
    this.target = target;
  }
}

export const LOCAL_MODEL_CREDENTIAL = "aegispi-loopback-no-auth";

export function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1" || normalized === "[::1]";
}

export function assertStage1LoopbackModelUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Stage1EgressBlockedError(rawUrl, `Stage 1 blocks malformed model base URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Stage1EgressBlockedError(
      rawUrl,
      `Stage 1 blocks non-HTTP(S) model base URL protocol: ${parsed.protocol}`,
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Stage1EgressBlockedError(rawUrl, "Stage 1 blocks embedded credentials in model base URL");
  }
  if (!isLoopbackHost(parsed.hostname)) {
    throw new Stage1EgressBlockedError(
      rawUrl,
      `Stage 1 blocks non-loopback model endpoint: ${parsed.hostname}`,
    );
  }
  return rawUrl.replace(/\/+$/, "");
}

export function assertStage1LoopbackSmtpHost(host: string, port: number): void {
  if (!host || !isLoopbackHost(host)) {
    throw new Stage1EgressBlockedError(
      `${host}:${port}`,
      `Stage 1 blocks non-loopback SMTP host: ${host}`,
    );
  }
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Stage1EgressBlockedError(
      `${host}:${port}`,
      `Stage 1 blocks invalid SMTP port: ${String(port)}`,
    );
  }
}

export type StageProfile = 1 | 2 | 3;

export function parseStageProfile(value: string): StageProfile {
  if (value === "1" || value === "2" || value === "3") return Number(value) as StageProfile;
  throw new Error("Invalid stage profile. Expected 1, 2 or 3.");
}

export function hasStageTwoCapabilities(stage: StageProfile | undefined): boolean {
  return stage === 2 || stage === 3;
}

export interface StageEgressPolicy {
  stage: StageProfile;
  allowedRemoteModelHosts?: string[];
  allowedRemoteSmtpHosts?: string[];
}

export function assertModelUrlForStage(rawUrl: string, policy?: StageEgressPolicy): string {
  const stage = policy?.stage ?? 1;
  if (stage === 1) {
    return assertStage1LoopbackModelUrl(rawUrl);
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Stage1EgressBlockedError(rawUrl, "Stage 2 blocks malformed model base URL");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Stage1EgressBlockedError(rawUrl, "Stage 2 blocks embedded credentials in model base URL");
  }
  if (isLoopbackHost(parsed.hostname)) {
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Stage1EgressBlockedError(rawUrl, `Stage 2 blocks non-HTTP(S) loopback model URL: ${parsed.protocol}`);
    }
    return rawUrl.replace(/\/+$/, "");
  }
  if (parsed.protocol !== "https:") {
    throw new Stage1EgressBlockedError(rawUrl, "Stage 2 requires HTTPS for remote model endpoints");
  }
  const allowed = (policy?.allowedRemoteModelHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(parsed.hostname.trim().toLowerCase())) {
    throw new Stage1EgressBlockedError(
      rawUrl,
      `Stage 2 blocks non-allowlisted remote model host: ${parsed.hostname}`,
    );
  }
  return rawUrl.replace(/\/+$/, "");
}

export function assertSmtpHostForStage(
  host: string,
  port: number,
  policy?: StageEgressPolicy,
  opts?: { tlsEnabled?: boolean },
): void {
  const stage = policy?.stage ?? 1;
  if (stage === 1) {
    assertStage1LoopbackSmtpHost(host, port);
    return;
  }
  if (!host || !Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Stage1EgressBlockedError(`${host}:${port}`, `Stage 2 blocks invalid SMTP endpoint: ${host}:${String(port)}`);
  }
  if (isLoopbackHost(host)) {
    return;
  }
  if (!opts?.tlsEnabled) {
    throw new Stage1EgressBlockedError(
      `${host}:${port}`,
      `Stage 2 requires verified TLS for remote SMTP host: ${host}`,
    );
  }
  const allowed = (policy?.allowedRemoteSmtpHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(host.trim().toLowerCase())) {
    throw new Stage1EgressBlockedError(
      `${host}:${port}`,
      `Stage 2 blocks non-allowlisted remote SMTP host: ${host}`,
    );
  }
}

export interface CredentialSlotBinding {
  slotId: string;
  provider: string;
  allowedBaseUrls: string[];
  allowedModelIds: string[];
  priceVersion: string;
}

export type ModelThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface VerifiedModelBoundContract {
  /** Set only when the destination has accepted the OpenAI 24-hour cache wire fields. */
  promptCacheWire?: "openai-24h";
  provider: string;
  modelId: string;
  contractVersion: string;
  /** Official published HTTPS base URLs for this provider (normalized origin + optional /v1 path). */
  allowedOfficialBaseUrls: ReadonlyArray<string>;
  /** Official published context window limit used as provable conservative input upper bound (no tokenizer guesswork). */
  publishedContextWindowTokens: number;
  /** Official published hard cap on output tokens enforced via explicit wire max_tokens. */
  maxTokensHardCeiling: number;
  /** Authoritative Peak / Cache-Miss per-1M token rate floor in microUSD (reservation MUST cover peak & cache miss). */
  minInputPerMTokMu: number;
  minOutputPerMTokMu: number;
  minCacheReadPerMTokMu: number;
  minCacheWritePerMTokMu: number;
  /** Required wire thinking mode enforced in outgoing HTTP JSON body ("disabled" -> { thinking: { type: "disabled" } }). */
  requiredWireThinkingMode: "disabled" | "allowed" | "none";
  allowedThinkingLevels?: ReadonlyArray<ModelThinkingLevel>;
  /** Whether enforced max_tokens covers all billed output tokens. */
  maxTokensIncludesReasoning: boolean;
  allowedImageInput?: ImageInputContract;
}

/**
 * S2-P0-2: Verified real-provider billing upper-bound contract registry.
 * Any non-fake model lacking an explicit verified provider+model contract (including retired aliases like `deepseek-chat`)
 * MUST fail closed!
 *
 * Authoritative DeepSeek V4.1 Flash (`deepseek-flash`) contract grounded in official DeepSeek docs
 * (api-docs.deepseek.com/quick_start/pricing/, /guides/thinking_mode/, /news/news260424/) and pi-ai@1.6.0 catalog:
 * - Context window: 1,000,000 tokens (used as conservative input upper bound without fragile tokenizer/framing estimates)
 * - Max output ceiling: 384,000 tokens (bounded per request by explicit wire `max_tokens`)
 * - Peak USD rates: $0.30/1M input (cache miss), $1.20/1M output, $0.006/1M cache hit (Off-Peak is 50% lower)
 * - Thinking mode enabled by default on DeepSeek V4.1; host enforces an explicit mode and checks the effort against the verified levels
 */
const VERIFIED_MODEL_BOUND_CONTRACTS: ReadonlyArray<VerifiedModelBoundContract> = [
  {
    provider: "deepseek",
    modelId: "deepseek-flash",
    contractVersion: "deepseek-flash-v4.1-2026-11",
    allowedOfficialBaseUrls: ["https://api.deepseek.com", "https://api.deepseek.com/v1"],
    publishedContextWindowTokens: 1_000_000,
    maxTokensHardCeiling: 384_000,
    minInputPerMTokMu: 300_000,
    minOutputPerMTokMu: 1_200_000,
    minCacheReadPerMTokMu: 6_000,
    minCacheWritePerMTokMu: 0,
    requiredWireThinkingMode: "allowed",
    allowedThinkingLevels: ["off", "low", "high", "max"],
    maxTokensIncludesReasoning: true,
    // Live image wire/usage verified 2026-12-03 via probe-deepseek-image-live.ts (1 physical request, 199 in / 1 out, upperMu 300020).
    allowedImageInput: { ...IMAGE_INPUT_LIMITS, verifiedLiveWire: true },
  },
];

export function getVerifiedModelBoundContract(
  provider: string | undefined,
  modelId: string | undefined,
): VerifiedModelBoundContract | null {
  const normProv = typeof provider === "string" ? provider.trim().toLowerCase() : "";
  const normModel = typeof modelId === "string" ? modelId.trim() : "";
  if (!normProv || !normModel) return null;
  return (
    VERIFIED_MODEL_BOUND_CONTRACTS.find(
      (c) => c.provider === normProv && c.modelId === normModel,
    ) ?? null
  );
}

export interface ModelPriceSchedule {
  priceVersion: string;
  /** S2-P0-2: Explicit provider & model binding required for all real-billing schedules. */
  provider?: string;
  modelId?: string;
  /** Optional explicit contract version check matching VerifiedModelBoundContract.contractVersion. */
  boundContractVersion?: string;
  /** Per-1M token rates in integer microUSD (1 USD = 1_000_000 mu). */
  inputPerMTokMu: number;
  outputPerMTokMu: number;
  cacheReadPerMTokMu?: number;
  cacheWritePerMTokMu?: number;
  /** Optional explicit reasoning-token headroom added on top of maxTokens when computing output upper bound. */
  maxReasoningTokens?: number;
  /** Provable integer microUSD per-request upper bound required for T6 reservation in explicit fake-local loopback tests ONLY. */
  syntheticFixedUpperMu?: number | null;
  syntheticFixedActualMu?: number | null;
  /** Stage 2 real-provider mode: compute provable integer microUSD upper bound under verified provider+model contract. */
  allowTokenBoundEstimation?: boolean;
}

/**
 * S2-P0-2: Validates whether a model price schedule is lawful for the given endpoint & provider/model identity.
 * - Synthetic fixed pricing is STRICTLY limited to explicit `fake-local` provider on loopback hosts.
 * - Real profiles require an official HTTPS base URL and a provider/model-bound schedule
 *   matching its verified billing contract.
 */
export function validateModelPriceScheduleForEndpoint(
  baseUrl: string,
  schedule: ModelPriceSchedule | null | undefined,
  identity?: { provider?: string; modelId?: string },
):
  | {
      ok: true;
      isLoopback: boolean;
      isExplicitFake: boolean;
      contract: VerifiedModelBoundContract | null;
    }
  | { ok: false; code: string; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return { ok: false, code: "invalid_model_url", reason: `Malformed model URL: ${baseUrl}` };
  }
  const loopback = isLoopbackHost(parsed.hostname);
  if (!schedule) {
    return { ok: false, code: "missing_price_schedule", reason: `Missing price schedule for ${baseUrl}` };
  }
  const version = typeof schedule.priceVersion === "string" ? schedule.priceVersion.trim() : "";
  if (!version || version.toLowerCase() === "unknown") {
    return { ok: false, code: "missing_price_version", reason: "Model price schedule requires non-empty priceVersion" };
  }

  const effectiveProvider = (identity?.provider ?? schedule.provider ?? "").trim().toLowerCase();
  const effectiveModelId = (identity?.modelId ?? schedule.modelId ?? "").trim();
  const isExplicitFake = loopback && effectiveProvider === "fake-local";

  if (!isExplicitFake) {
    if (
      version.toLowerCase().startsWith("synthetic") ||
      (schedule.syntheticFixedUpperMu !== undefined && schedule.syntheticFixedUpperMu !== null) ||
      (schedule.syntheticFixedActualMu !== undefined && schedule.syntheticFixedActualMu !== null)
    ) {
      return {
        ok: false,
        code: "synthetic_price_forbidden_for_real_provider",
        reason: `Synthetic fixed pricing (${version}) is strictly forbidden outside explicit fake-local loopback tests`,
      };
    }
    if (!schedule.allowTokenBoundEstimation) {
      return {
        ok: false,
        code: "token_bound_estimation_required",
        reason: `Real model endpoint ${parsed.hostname} requires allowTokenBoundEstimation=true`,
      };
    }
    const schedProv = typeof schedule.provider === "string" ? schedule.provider.trim().toLowerCase() : "";
    const schedModel = typeof schedule.modelId === "string" ? schedule.modelId.trim() : "";
    if (!schedProv || !schedModel) {
      return {
        ok: false,
        code: "price_schedule_missing_model_binding",
        reason: "Real model price schedule must explicitly bind provider and modelId",
      };
    }
    if (effectiveProvider && schedProv !== effectiveProvider) {
      return {
        ok: false,
        code: "price_schedule_provider_mismatch",
        reason: `Price schedule provider '${schedProv}' does not match slot provider '${effectiveProvider}'`,
      };
    }
    if (effectiveModelId && schedModel !== effectiveModelId) {
      return {
        ok: false,
        code: "price_schedule_model_mismatch",
        reason: `Price schedule modelId '${schedModel}' does not match slot modelId '${effectiveModelId}'`,
      };
    }
    const contract = getVerifiedModelBoundContract(schedProv, schedModel);
    if (!contract) {
      return {
        ok: false,
        code: "unproven_model_bound_contract",
        reason: `No verified billing upper-bound contract exists for ${schedProv}/${schedModel}; refusing unprovable real billing`,
      };
    }
    if (
      schedule.boundContractVersion !== undefined &&
      schedule.boundContractVersion !== contract.contractVersion
    ) {
      return {
        ok: false,
        code: "model_bound_contract_version_mismatch",
        reason: `Price schedule boundContractVersion '${schedule.boundContractVersion}' does not match verified contract '${contract.contractVersion}'`,
      };
    }
    if (!contract.allowedOfficialBaseUrls.includes(parsed.href.replace(/\/+$/, ""))) {
      return {
        ok: false,
        code: "unverified_model_endpoint",
        reason: `Model endpoint must match an official verified HTTPS base URL for ${contract.provider}/${contract.modelId}`,
      };
    }
    if (
      !Number.isSafeInteger(schedule.inputPerMTokMu) ||
      schedule.inputPerMTokMu <= 0 ||
      !Number.isSafeInteger(schedule.outputPerMTokMu) ||
      schedule.outputPerMTokMu <= 0 ||
      (schedule.cacheReadPerMTokMu !== undefined &&
        (!Number.isSafeInteger(schedule.cacheReadPerMTokMu) || schedule.cacheReadPerMTokMu < 0)) ||
      (schedule.cacheWritePerMTokMu !== undefined &&
        (!Number.isSafeInteger(schedule.cacheWritePerMTokMu) || schedule.cacheWritePerMTokMu < 0))
    ) {
      return {
        ok: false,
        code: "invalid_price_rates",
        reason: `Real model endpoint ${parsed.hostname} has invalid zero, negative, or non-integer token rates`,
      };
    }
    if (
      schedule.inputPerMTokMu < contract.minInputPerMTokMu ||
      schedule.outputPerMTokMu < contract.minOutputPerMTokMu ||
      (schedule.cacheReadPerMTokMu !== undefined && schedule.cacheReadPerMTokMu < contract.minCacheReadPerMTokMu) ||
      (schedule.cacheWritePerMTokMu !== undefined && schedule.cacheWritePerMTokMu < contract.minCacheWritePerMTokMu)
    ) {
      return {
        ok: false,
        code: "price_rates_below_contract_floor",
        reason: `Price schedule rates for ${schedProv}/${schedModel} are below verified Peak/Cache-Miss floor (minInput=${contract.minInputPerMTokMu}, minOutput=${contract.minOutputPerMTokMu}, minCacheRead=${contract.minCacheReadPerMTokMu})`,
      };
    }
    return { ok: true, isLoopback: loopback, isExplicitFake: false, contract };
  }

  return { ok: true, isLoopback: true, isExplicitFake: true, contract: null };
}

export interface ImapCredentialBinding {
  host: string;
  port?: number;
  servername: string;
  username: string;
  allowedMailboxes?: string[];
  proxyHost?: string;
  proxyPort?: number;
}

export interface GithubMcpCredentialBinding {
  serverId: string;
  command: string;
  args: string[];
  executablePath: string;
  executableSha256: string;
  readOnlyRequired?: boolean;
}

export interface SmtpCredentialBinding {
  host: string;
  port?: number;
  servername?: string;
  username?: string;
  fromAddress?: string;
  proxyHost?: string;
  proxyPort?: number;
}

export type ConnectorCredentialBinding =
  | { kind: "imap"; binding: ImapCredentialBinding }
  | { kind: "github_mcp"; binding: GithubMcpCredentialBinding }
  | { kind: "smtp"; binding: SmtpCredentialBinding };

interface StoredConnectorSecret {
  kind: "imap" | "github_mcp" | "smtp";
  target: string;
  secret: string;
  imapBinding?: ImapCredentialBinding;
  githubMcpBinding?: GithubMcpCredentialBinding;
  smtpBinding?: SmtpCredentialBinding;
}

export class HostCredentialVault {
  readonly #secrets = new Map<string, string>();
  readonly #bindings = new Map<string, CredentialSlotBinding>();
  readonly #connectorSecrets = new Map<string, StoredConnectorSecret>();

  registerConnectorSlot(params: {
    slotId: string;
    kind: "imap" | "github_mcp" | "smtp";
    target: string;
    secretValue: string;
    imapBinding?: ImapCredentialBinding;
    githubMcpBinding?: GithubMcpCredentialBinding;
    smtpBinding?: SmtpCredentialBinding;
  }): void {
    if (!params.slotId || !params.secretValue) {
      throw new Error("Connector credential slot requires slotId and non-empty secretValue");
    }
    this.#connectorSecrets.set(params.slotId, {
      kind: params.kind,
      target: params.target,
      secret: params.secretValue,
      ...(params.imapBinding
        ? {
            imapBinding: {
              ...params.imapBinding,
              allowedMailboxes: params.imapBinding.allowedMailboxes
                ? [...params.imapBinding.allowedMailboxes]
                : undefined,
            },
          }
        : {}),
      ...(params.githubMcpBinding
        ? {
            githubMcpBinding: {
              ...params.githubMcpBinding,
              args: [...params.githubMcpBinding.args],
              executableSha256: params.githubMcpBinding.executableSha256.toLowerCase(),
              readOnlyRequired: params.githubMcpBinding.readOnlyRequired ?? true,
            },
          }
        : {}),
      ...(params.smtpBinding ? { smtpBinding: { ...params.smtpBinding } } : {}),
    });
  }

  resolveImapSecretForTarget(
    slotId: string,
    target: {
      host: string;
      port: number;
      servername: string;
      username: string;
      mailbox: string;
      proxy?: { host: string; port: number };
    },
  ): { ok: true; secret: string } | { ok: false; code: string; reason: string } {
    const entry = this.#connectorSecrets.get(slotId);
    if (!entry || entry.kind !== "imap") {
      return {
        ok: false,
        code: "missing_imap_credential",
        reason: `IMAP credential slot ${slotId} not loaded in host memory`,
      };
    }
    const b = entry.imapBinding;
    if (!b) {
      return {
        ok: false,
        code: "imap_credential_unbound",
        reason: `IMAP credential slot ${slotId} lacks required target/TLS/account binding`,
      };
    }
    if (b.host.trim().toLowerCase() !== target.host.trim().toLowerCase()) {
      return {
        ok: false,
        code: "imap_credential_target_mismatch",
        reason: `IMAP slot ${slotId} bound to host ${b.host}, not ${target.host}`,
      };
    }
    if (b.port !== undefined && b.port !== target.port) {
      return {
        ok: false,
        code: "imap_credential_target_mismatch",
        reason: `IMAP slot ${slotId} bound to port ${b.port}, not ${target.port}`,
      };
    }
    if (b.servername.trim().toLowerCase() !== target.servername.trim().toLowerCase()) {
      return {
        ok: false,
        code: "imap_credential_tls_identity_mismatch",
        reason: `IMAP slot ${slotId} bound to TLS servername ${b.servername}, not ${target.servername}`,
      };
    }
    if (b.username !== target.username) {
      return {
        ok: false,
        code: "imap_credential_account_mismatch",
        reason: `IMAP slot ${slotId} bound to account ${b.username}, not ${target.username}`,
      };
    }
    if (b.allowedMailboxes && b.allowedMailboxes.length > 0) {
      if (!b.allowedMailboxes.includes(target.mailbox) && !b.allowedMailboxes.includes("*")) {
        return {
          ok: false,
          code: "imap_credential_mailbox_mismatch",
          reason: `IMAP slot ${slotId} does not allow mailbox ${target.mailbox}`,
        };
      }
    }
    if (b.proxyHost !== undefined) {
      if (!target.proxy || b.proxyHost.toLowerCase() !== target.proxy.host.toLowerCase()) {
        return {
          ok: false,
          code: "imap_credential_proxy_mismatch",
          reason: `IMAP slot ${slotId} proxy host mismatch`,
        };
      }
      if (b.proxyPort !== undefined && b.proxyPort !== target.proxy.port) {
        return {
          ok: false,
          code: "imap_credential_proxy_mismatch",
          reason: `IMAP slot ${slotId} proxy port mismatch`,
        };
      }
    }
    return { ok: true, secret: entry.secret };
  }

  resolveGithubMcpSecretForTarget(
    slotId: string,
    target: {
      serverId: string;
      command: string;
      args: string[];
      executablePath: string;
      executableSha256: string;
      readOnlyMode: boolean;
    },
  ): { ok: true; secret: string } | { ok: false; code: string; reason: string } {
    const entry = this.#connectorSecrets.get(slotId);
    if (!entry || entry.kind !== "github_mcp") {
      return {
        ok: false,
        code: "missing_mcp_credential",
        reason: `GitHub MCP credential slot ${slotId} not found in host memory`,
      };
    }
    const b = entry.githubMcpBinding;
    if (!b) {
      return {
        ok: false,
        code: "mcp_credential_unbound",
        reason: `GitHub MCP credential slot ${slotId} lacks required artifact/launch binding`,
      };
    }
    if (b.serverId !== target.serverId) {
      return {
        ok: false,
        code: "mcp_credential_server_mismatch",
        reason: `GitHub MCP slot ${slotId} bound to server ${b.serverId}, not ${target.serverId}`,
      };
    }
    if (b.readOnlyRequired !== false && !target.readOnlyMode) {
      return {
        ok: false,
        code: "mcp_not_read_only",
        reason: `GitHub MCP slot ${slotId} requires readOnlyMode=true`,
      };
    }
    if (b.executablePath !== target.executablePath) {
      return {
        ok: false,
        code: "mcp_credential_artifact_mismatch",
        reason: `GitHub MCP slot ${slotId} bound to artifact ${b.executablePath}, not ${target.executablePath}`,
      };
    }
    if (b.executableSha256.toLowerCase() !== target.executableSha256.toLowerCase()) {
      return {
        ok: false,
        code: "mcp_credential_sha256_mismatch",
        reason: `GitHub MCP slot ${slotId} artifact SHA-256 mismatch`,
      };
    }
    if (b.command !== target.command) {
      return {
        ok: false,
        code: "mcp_credential_command_mismatch",
        reason: `GitHub MCP slot ${slotId} bound to command ${b.command}, not ${target.command}`,
      };
    }
    if (
      b.args.length !== target.args.length ||
      b.args.some((arg, i) => arg !== target.args[i])
    ) {
      return {
        ok: false,
        code: "mcp_credential_args_mismatch",
        reason: `GitHub MCP slot ${slotId} launch args do not match pinned binding`,
      };
    }
    return { ok: true, secret: entry.secret };
  }

  resolveSmtpSecretForTarget(
    slotId: string,
    target: {
      host: string;
      port: number;
      servername?: string;
      username?: string;
      fromAddress?: string;
      proxy?: { host: string; port: number };
    },
  ): { ok: true; secret: string } | { ok: false; code: string; reason: string } {
    const entry = this.#connectorSecrets.get(slotId);
    if (!entry || entry.kind !== "smtp") {
      return {
        ok: false,
        code: "missing_smtp_credential",
        reason: `SMTP credential slot ${slotId} not loaded in host memory`,
      };
    }
    const b = entry.smtpBinding;
    if (!b) {
      return {
        ok: false,
        code: "smtp_credential_unbound",
        reason: `SMTP credential slot ${slotId} lacks required target binding`,
      };
    }
    if (b.host.trim().toLowerCase() !== target.host.trim().toLowerCase()) {
      return {
        ok: false,
        code: "smtp_credential_target_mismatch",
        reason: `SMTP slot ${slotId} bound to host ${b.host}, not ${target.host}`,
      };
    }
    if (b.port !== undefined && b.port !== target.port) {
      return {
        ok: false,
        code: "smtp_credential_target_mismatch",
        reason: `SMTP slot ${slotId} bound to port ${b.port}, not ${target.port}`,
      };
    }
    if (b.servername && target.servername && b.servername.trim().toLowerCase() !== target.servername.trim().toLowerCase()) {
      return {
        ok: false,
        code: "smtp_credential_tls_identity_mismatch",
        reason: `SMTP slot ${slotId} bound to TLS servername ${b.servername}, not ${target.servername}`,
      };
    }
    if (b.username && target.username && b.username !== target.username) {
      return {
        ok: false,
        code: "smtp_credential_account_mismatch",
        reason: `SMTP slot ${slotId} bound to account ${b.username}, not ${target.username}`,
      };
    }
    if (b.fromAddress && target.fromAddress && b.fromAddress.toLowerCase() !== target.fromAddress.toLowerCase()) {
      return {
        ok: false,
        code: "smtp_credential_from_mismatch",
        reason: `SMTP slot ${slotId} bound to sender ${b.fromAddress}, not ${target.fromAddress}`,
      };
    }
    if (b.proxyHost !== undefined) {
      if (!target.proxy || b.proxyHost.toLowerCase() !== target.proxy.host.toLowerCase()) {
        return {
          ok: false,
          code: "smtp_credential_proxy_mismatch",
          reason: `SMTP slot ${slotId} proxy host mismatch`,
        };
      }
      if (b.proxyPort !== undefined && b.proxyPort !== target.proxy.port) {
        return {
          ok: false,
          code: "smtp_credential_proxy_mismatch",
          reason: `SMTP slot ${slotId} proxy port mismatch`,
        };
      }
    }
    return { ok: true, secret: entry.secret };
  }

  resolveConnectorSecretInMemory(slotId: string, expectedKind?: "imap" | "github_mcp" | "smtp"): string | undefined {
    const entry = this.#connectorSecrets.get(slotId);
    if (!entry) return undefined;
    if (expectedKind && entry.kind !== expectedKind) return undefined;
    return entry.secret;
  }

  registerSlot(binding: CredentialSlotBinding, secretValue: string, egressPolicy?: StageEgressPolicy): void {
    if (!binding.slotId || !binding.provider) {
      throw new Error("Credential slot requires slotId and provider");
    }
    if (!secretValue) {
      throw new Error(`Credential slot ${binding.slotId} requires non-empty secret`);
    }
    if (!Array.isArray(binding.allowedBaseUrls) || binding.allowedBaseUrls.length === 0) {
      throw new Error(`Credential slot ${binding.slotId} requires at least one allowed base URL`);
    }
    const normalizedUrls = binding.allowedBaseUrls.map((u) => assertModelUrlForStage(u, egressPolicy));
    this.#bindings.set(binding.slotId, {
      ...binding,
      allowedBaseUrls: normalizedUrls,
      allowedModelIds: [...binding.allowedModelIds],
    });
    this.#secrets.set(binding.slotId, secretValue);
  }

  removeModelSlot(slotId: string): void {
    this.#bindings.delete(slotId);
    this.#secrets.delete(slotId);
  }

  getBinding(slotId: string): CredentialSlotBinding | undefined {
    return this.#bindings.get(slotId);
  }

  validateBinding(
    params: {
      slotId: string;
      provider: string;
      modelId: string;
      baseUrl: string;
    },
    egressPolicy?: StageEgressPolicy,
  ): { ok: true; binding: CredentialSlotBinding } | { ok: false; reason: string } {
    let normalizedUrl: string;
    try {
      normalizedUrl = assertModelUrlForStage(params.baseUrl, egressPolicy);
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
    const binding = this.#bindings.get(params.slotId);
    if (!binding) {
      return { ok: false, reason: `Unknown credential slot: ${params.slotId}` };
    }
    if (binding.provider !== params.provider) {
      return {
        ok: false,
        reason: `Credential slot ${params.slotId} is bound to provider ${binding.provider}, not ${params.provider}`,
      };
    }
    const allowedNormalized = binding.allowedBaseUrls.map((u) => u.replace(/\/+$/, ""));
    if (!allowedNormalized.includes(normalizedUrl)) {
      return {
        ok: false,
        reason: `Base URL ${params.baseUrl} is not allowed for credential slot ${params.slotId}`,
      };
    }
    if (!binding.allowedModelIds.includes(params.modelId) && !binding.allowedModelIds.includes("*")) {
      return {
        ok: false,
        reason: `Model ${params.modelId} is not allowed for credential slot ${params.slotId}`,
      };
    }
    return { ok: true, binding };
  }

  /**
   * Resolves secret strictly in host memory. Never serialize return value into DB, logs, or checkpoints.
   */
  resolveSecretInMemory(slotId: string): string | undefined {
    return this.#secrets.get(slotId);
  }

  /** Returns all registered secret values strictly for test leak-scanning assertions. */
  registeredSecretMarkersForAudit(): string[] {
    return [...this.#secrets.values(), ...[...this.#connectorSecrets.values()].map((c) => c.secret)];
  }

  registeredSlotMarkersForAudit(): Array<{ slotId: string; kind: string; marker: string }> {
    const out: Array<{ slotId: string; kind: string; marker: string }> = [];
    for (const [slotId, marker] of this.#secrets.entries()) {
      out.push({ slotId, kind: "model", marker });
    }
    for (const [slotId, entry] of this.#connectorSecrets.entries()) {
      out.push({ slotId, kind: entry.kind, marker: entry.secret });
    }
    return out;
  }
}
