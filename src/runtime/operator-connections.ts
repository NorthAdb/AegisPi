import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { LOCAL_MODEL_CREDENTIAL } from "../governance/credentials.ts";
import { atomicOperatorWrite, openOperatorCredentials } from "../governance/operator-credentials.ts";
import { grantSourceRead, revokeSourceReadGrant } from "../governance/policy.ts";
import { validateWebAddress } from "../capabilities/web/http.ts";
import { savedOutputLimit } from "../governance/operator-settings.ts";
import { listOperatorModelCatalog, resolveOperatorModel, type OperatorModelOptions } from "./models.ts";

const kinds = ["model", "gmail", "github"] as const;
type Kind = typeof kinds[number];
type Ref = { credentialRef: string; connectionId: string };
export type OperatorConnections = {
  model?: Ref & OperatorModelOptions & { provider: string; modelId: string; baseUrl: string };
  gmail?: Ref & { email: string; mailbox: string };
  github?: Ref & { repoId: string; ref: string; filePath: string };
};
export type OperatorModelProfile = NonNullable<ReturnType<typeof resolveOperatorModel>>;
export type ApplyOperatorModel = (profile: OperatorModelProfile, secret: string, persist: () => void) => void;

let catalog: ReturnType<typeof listOperatorModelCatalog> | undefined;

// Both saved profiles and explicit hot switches pass through the same catalog admission.
export function admitOperatorModel(provider: string, modelId: string, baseUrl: string,
  options: OperatorModelOptions, requested = 0) {
  const profile = resolveOperatorModel(provider, modelId, baseUrl, options);
  if (!profile) return { reason: "unverified_model_profile" } as const;
  if (profile.standardCatalog && options.apiMode !== "custom-openai") {
    const model = (catalog ??= listOperatorModelCatalog()).find(p => p.id === provider)?.models.find(m => m.id === modelId);
    if (!model?.defaultBaseUrl || new URL(model.defaultBaseUrl).href.replace(/\/+$/, "") !== profile.baseUrl) {
      return { reason: "model_endpoint_changed" } as const;
    }
    const rates = model.cost;
    if (!rates || ![rates.input, rates.output, rates.cacheRead, rates.cacheWrite].every(n => Number.isFinite(n) && n >= 0)) {
      return { reason: "model_price_missing" } as const;
    }
    if (requested > profile.maxOutputTokens || Math.max(requested, profile.maxTokens) >= profile.contextWindow) {
      return { reason: "model_window_too_small" } as const;
    }
  }
  return { profile } as const;
}

function address(value: string) {
  return value.length <= 254 && /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/.test(value);
}

function publicConnections(connections: OperatorConnections) {
  const { model, gmail, github } = connections;
  return {
    model: model && {
      provider: model.provider, modelId: model.modelId, baseUrl: model.baseUrl, credentialConfigured: Boolean(model.credentialRef),
      apiMode: model.apiMode, customDisplayName: model.customDisplayName, contextWindow: model.contextWindow,
      maxTokens: model.maxTokens, inputPerMTokMu: model.inputPerMTokMu, outputPerMTokMu: model.outputPerMTokMu,
      allowLoopback: model.allowLoopback,
    },
    gmail: gmail && { email: gmail.email, mailbox: gmail.mailbox, credentialConfigured: true },
    github: github && { repoId: github.repoId, ref: github.ref, filePath: github.filePath, credentialConfigured: true },
  };
}

export function openOperatorConnections(dataDir: string, prepareGithub: () => Promise<unknown>) {
  const file = path.join(dataDir, "operator-connections.json");
  const credentials = openOperatorCredentials(dataDir);
  let active: OperatorConnections = {};
  try {
    active = JSON.parse(readFileSync(file, "utf8")) as OperatorConnections;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("operator_connections_read_failed");
  }
  if ("trustProfile" in active || (active.model && "trustProfile" in active.model)) {
    throw new Error("Remove trustProfile from operator-connections.json and configure the model explicitly.");
  }
  let saved = active;
  let modelWarning: string | undefined;
  let saving = false;
  let applying = false;
  let applyModel: ApplyOperatorModel | undefined;
  return {
    get active() { return active; },
    suspendModel(reason: string) {
      modelWarning = reason;
      active = { ...active, model: undefined };
    },
    get applying() { return applying || saving; },
    onApplyModel(callback: ApplyOperatorModel) { applyModel = callback; },
    resolveSecret: credentials.resolve,
    status: () => ({
      available: credentials.available(),
      active: publicConnections(active),
      saved: publicConnections(saved),
      modelWarning,
      pendingRestart: kinds.some((kind) => !(kind === "model" && modelWarning) && saved[kind] !== active[kind]),
    }),
    beginApply() {
      if (applying || saving) return false;
      applying = true;
      return true;
    },
    async save(input: unknown): Promise<string | null> {
      if (applying || saving) return "settings_busy";
      if (!credentials.available()) return "credential_protection_unavailable";
      if (!input || typeof input !== "object" || Array.isArray(input)) return "invalid_connection";
      if ("trustProfile" in input) return "invalid_connection";
      const fields = input as Record<string, unknown>;
      const get = (key: string) => typeof fields[key] === "string" ? fields[key].trim() : "";
      const kind = fields["kind"] as Kind;
      if (!kinds.includes(kind) || fields["authorize"] !== true) return "connection_authorization_required";
      let secret = get("secret");
      if (kind === "gmail") secret = secret.replace(/ /g, "");
      if ((!secret && kind !== "model") || secret.length > 2048 || /[\x00-\x20\x7f]/.test(secret)) return "invalid_credential";
      const current = saved[kind];
      const connectionId = randomUUID();
      const credentialRef = "";
      let change: OperatorConnections;
      let modelProfile: OperatorModelProfile | null = null;
      switch (kind) {
        case "model": {
          const provider = get("provider");
          const modelId = get("modelId");
          const mode = fields["apiMode"];
          if (mode !== undefined && mode !== "builtin" && mode !== "custom-openai") return "invalid_connection";
          const modelOptions: OperatorModelOptions = { apiMode: mode };
          if (mode === "custom-openai") {
            const customDisplayName = get("customDisplayName");
            if (customDisplayName.length > 80 || /[\x00-\x1f\x7f]/u.test(customDisplayName)) return "invalid_connection";
            modelOptions.customDisplayName = customDisplayName || undefined;
            modelOptions.allowLoopback = fields["allowLoopback"] === true;
            for (const key of ["contextWindow", "maxTokens", "inputPerMTokMu", "outputPerMTokMu"] as const) {
              const value = fields[key];
              if (value === undefined) continue;
              if (typeof value !== "number" || !Number.isSafeInteger(value)) return "invalid_connection";
              modelOptions[key] = value;
            }
          }
          const admission = admitOperatorModel(provider, modelId, get("baseUrl"), modelOptions,
            savedOutputLimit(dataDir, modelId));
          if (!admission.profile) return admission.reason;
          modelProfile = admission.profile;
          if (!secret && !modelProfile.allowLoopback) return "invalid_credential";
          change = { model: { ...modelOptions, provider, modelId, baseUrl: modelProfile.baseUrl, credentialRef, connectionId } };
          break;
        }
        case "gmail": {
          const email = get("email");
          const mailbox = get("mailbox");
          if (!address(email) || !/^[a-z]{16}$/i.test(secret) || !mailbox || mailbox.length > 128 ||
              /[\x00-\x1f\x7f-\x9f]/.test(mailbox)) {
            return "invalid_gmail_connection";
          }
          const prior = saved.gmail;
          change = { gmail: {
            email, mailbox, credentialRef,
            connectionId: prior?.email === email && prior.mailbox === mailbox ? prior.connectionId : connectionId,
          } };
          break;
        }
        case "github": {
          const repoId = get("repoId");
          const branch = get("branch").replace(/^refs\/heads\//, "");
          const filePath = get("filePath");
          const segments = filePath.split("/");
          if (!/^github_pat_[\w]{20,240}$/.test(secret) ||
              !/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(repoId) ||
              !/^[A-Za-z0-9_./-]{1,180}$/.test(branch) || branch.startsWith("-") || branch.endsWith(".") ||
              branch.split("/").some((segment) => !segment || segment.startsWith(".") || segment.endsWith(".lock")) ||
              !/^[A-Za-z0-9_./ -]{1,400}$/.test(filePath) || segments.some((segment) => !segment || segment === "." || segment === "..")) {
            return "invalid_github_connection";
          }
          const ref = `refs/heads/${branch}`;
          const prior = saved.github;
          change = { github: {
            repoId, ref, filePath, credentialRef,
            connectionId: prior?.repoId === repoId && prior.ref === ref && prior.filePath === filePath ? prior.connectionId : connectionId,
          } };
          break;
        }
      }
      if (secret && JSON.stringify(change).includes(secret)) return "invalid_connection";
      saving = true;
      const entry = change[kind]!;
      try {
        if (kind === "github") {
          try {
            await prepareGithub();
          } catch {
            return "github_binary_unavailable";
          }
        }
        if (modelProfile?.standardCatalog) {
          try { await validateWebAddress(new URL(modelProfile.baseUrl), modelProfile.allowLoopback); }
          catch { return "model_endpoint_blocked"; }
        }
        if (secret) entry.credentialRef = credentials.save(secret);
        mkdirSync(dataDir, { recursive: true });
        const next = { ...saved, ...change };
        const persist = () => atomicOperatorWrite(file, JSON.stringify(next, null, 2) + "\n");
        if (modelProfile && applyModel) {
          applyModel(modelProfile, secret || LOCAL_MODEL_CREDENTIAL, persist);
          active = { ...active, model: next.model };
          modelWarning = undefined;
        } else {
          persist();
        }
        saved = next;
      } catch {
        if (entry.credentialRef) {
          try { credentials.discard(entry.credentialRef); } catch { /* encrypted orphan */ }
        }
        return "connection_save_failed";
      } finally {
        saving = false;
      }
      if (current?.credentialRef) {
        try { credentials.discard(current.credentialRef); } catch { /* encrypted orphan */ }
      }
      return null;
    },
  };
}

export function synchronizeOperatorReadGrants(db: DatabaseSync, principalId: string, connections: OperatorConnections) {
  const { gmail, github } = connections;
  for (const [type, entry] of [["imap", gmail], ["github_mcp", github]] as const) {
    if (!entry) continue;
    const rows = db.prepare(`
      SELECT grant_id, principal_id, revoked_at, json_extract(constraints_json, '$.operatorConnectionId') AS connection_id
      FROM source_read_grants WHERE scope_id = 'scope:default'
        AND source_type = ? AND json_extract(constraints_json, '$.operatorConnectionId') IS NOT NULL
    `).all(type) as Array<{ grant_id: string; principal_id: string; revoked_at: number | null; connection_id: string }>;
    const now = Date.now();
    for (const row of rows) {
      if (!row.revoked_at && (row.connection_id !== entry.connectionId || row.principal_id !== principalId)) {
        revokeSourceReadGrant(db, { grantId: row.grant_id, now, reason: "operator_connection_replaced" });
      }
    }
    // A manual revocation remains effective across restarts for this connection.
    if (rows.some((row) => row.connection_id === entry.connectionId && row.principal_id === principalId)) continue;
    const target = "mailbox" in entry ? {
      resourceId: `imap:${entry.mailbox}`,
      operations: ["read"],
      constraints: { allowedUsernames: [entry.email] },
    } : {
      resourceId: `github:${entry.repoId}`,
      operations: ["read_file"],
      constraints: { allowedRefs: [entry.ref], allowedPaths: [entry.filePath] },
    };
    grantSourceRead(db, {
      ...target, principalId, scopeId: "scope:default", sourceType: type, now,
      constraints: { ...target.constraints, operatorConnectionId: entry.connectionId },
    });
  }
}
