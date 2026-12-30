import { readFileSync } from "node:fs";
import path from "node:path";
import type { ModelThinkingLevel } from "./credentials.ts";
import { atomicOperatorWrite } from "./operator-credentials.ts";

export interface OperatorWorkspace {
  root: string;
  readPaths: string[];
  writePaths: string[];
}

export interface OperatorPreferences {
  vaultRoot?: string | null;
  workspace?: OperatorWorkspace | null;
  taskLimitMu?: number;
  dayLimitMu?: number;
  routerModelId: string;
  workerModelId: string;
  routerThinkingLevel?: ModelThinkingLevel;
  workerThinkingLevel?: ModelThinkingLevel;
  routerMaxTokens: number;
  workerMaxTokens: number;
  gmailMailbox: string | null;
  retryUnsent?: boolean;
  continueText?: boolean;
  githubWritesEnabled: boolean;
}

interface OperatorSettingsPolicy {
  defaults: OperatorPreferences;
  modelChoices: string[];
  outputLimits: { router: number; worker: number };
  gmailMailboxes: string[];
  githubWritesAvailable: boolean;
  thinkingLevels?: (modelId: string) => ModelThinkingLevel[];
  validateWorkspace?: (input: unknown) => OperatorWorkspace | null;
  validateVaultRoot?: (input: unknown) => string | null;
  isInvalidWorkspaceRoot?: (error: unknown) => boolean;
  minimumBudgetMu?: (next: OperatorPreferences) => number;
  normalizeThinking?: (modelId: string, level: ModelThinkingLevel) => ModelThinkingLevel;
}

function validLimit(value: unknown, limit: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= limit;
}

function readSettings(file: string): Partial<OperatorPreferences> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("invalid_operator_settings");
    }
    if ("trustProfile" in parsed) throw new Error("obsolete_trust_profile");
    return parsed as Partial<OperatorPreferences>;
  } catch (error) {
    if (error instanceof Error && error.message === "obsolete_trust_profile") throw new Error("Remove trustProfile from operator-settings.json and configure permissions explicitly.");
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error("Could not load operator-settings.json");
    }
  }

  return {};
}

export function savedOutputLimit(dataDir: string, modelId: string) {
  const stored = readSettings(path.join(dataDir, "operator-settings.json"));
  return Math.max(...(["router", "worker"] as const).map(role =>
    stored[`${role}ModelId`] === modelId ? stored[`${role}MaxTokens`] ?? 0 : 0));
}

export function openOperatorSettings(dataDir: string, policy: OperatorSettingsPolicy) {
  const file = path.join(dataDir, "operator-settings.json");
  let stored = readSettings(file);
  const { defaults, modelChoices, outputLimits, gmailMailboxes, githubWritesAvailable } = policy;
  let active: OperatorPreferences = {
    routerModelId: stored.routerModelId && modelChoices.includes(stored.routerModelId) ? stored.routerModelId : defaults.routerModelId,
    workerModelId: stored.workerModelId && modelChoices.includes(stored.workerModelId) ? stored.workerModelId : defaults.workerModelId,
    routerMaxTokens: validLimit(stored.routerMaxTokens, outputLimits.router) ? stored.routerMaxTokens : defaults.routerMaxTokens,
    workerMaxTokens: validLimit(stored.workerMaxTokens, outputLimits.worker) ? stored.workerMaxTokens : defaults.workerMaxTokens,
    gmailMailbox: stored.gmailMailbox && gmailMailboxes.includes(stored.gmailMailbox) ? stored.gmailMailbox : defaults.gmailMailbox,
    continueText: (stored.continueText===undefined ? defaults.continueText : stored.continueText)===true,
    retryUnsent: (stored.retryUnsent===undefined ? defaults.retryUnsent : stored.retryUnsent)===true,
    githubWritesEnabled: githubWritesAvailable && (stored.githubWritesEnabled ?? defaults.githubWritesEnabled) === true,
  };
  let vaultWarning: "invalid_vault_root" | undefined;
  if (policy.validateVaultRoot) {
    try { active.vaultRoot = policy.validateVaultRoot(stored.vaultRoot === undefined ? defaults.vaultRoot ?? null : stored.vaultRoot); }
    catch { active.vaultRoot = null; vaultWarning = "invalid_vault_root"; }
  }
  if (policy.normalizeThinking) {
    active.routerThinkingLevel = policy.normalizeThinking(active.routerModelId, stored.routerThinkingLevel ?? defaults.routerThinkingLevel ?? "off");
    active.workerThinkingLevel = policy.normalizeThinking(active.workerModelId, stored.workerThinkingLevel ?? defaults.workerThinkingLevel ?? "high");
  }
  let workspaceWarning: "invalid_workspace_root" | undefined;
  if (policy.validateWorkspace) {
    try {
      active.workspace = stored.workspace === undefined ? defaults.workspace : policy.validateWorkspace(stored.workspace);
    } catch (error) {
      if (!policy.isInvalidWorkspaceRoot?.(error)) throw error;
      active.workspace = undefined;
      workspaceWarning = "invalid_workspace_root";
    }
    active.taskLimitMu = validLimit(stored.taskLimitMu, Number.MAX_SAFE_INTEGER) ? stored.taskLimitMu : defaults.taskLimitMu;
    active.dayLimitMu = validLimit(stored.dayLimitMu, Number.MAX_SAFE_INTEGER) ? stored.dayLimitMu : defaults.dayLimitMu;
  }
  let retrySince=Date.now();
  let continueSince=retrySince;
  let saved = active;
  const budgetKeys = ["taskLimitMu", "dayLimitMu"] as const;
  const hasBudgetOverride = (key: typeof budgetKeys[number]) => Object.hasOwn(stored, key);

  const get = () => ({
    active,
    saved,
    pendingRestart: JSON.stringify(saved) !== JSON.stringify(active),
    modelChoices,
    minimumBudgetMu: policy.minimumBudgetMu?.(saved),
    thinkingLevels: Object.fromEntries(modelChoices.map((id) => [id, policy.thinkingLevels?.(id) ?? ["off"]])),
    outputLimits,
    gmailMailboxes,
    githubWritesAvailable,
    workspaceWarning,
    vaultWarning,
  });

  function update(input: unknown, hotApply?: (next: OperatorPreferences, persist: () => void) => void,
    applyWorkspace?: (next: OperatorWorkspace | null, persist: () => void) => void,
    applyBudget?: (next: OperatorPreferences, persist: () => void) => void): boolean {
    if (!input || typeof input !== "object" || Array.isArray(input)) return false;
    const patch = input as Record<string, unknown>;
    const keys = Object.keys(patch);
    if (keys.length === 0 || keys.some((key) => !Object.hasOwn(active, key))) return false;
    if ("routerModelId" in patch && (typeof patch.routerModelId !== "string" || !modelChoices.includes(patch.routerModelId))) return false;
    if ("workerModelId" in patch && (typeof patch.workerModelId !== "string" || !modelChoices.includes(patch.workerModelId))) return false;
    if ("routerMaxTokens" in patch && !validLimit(patch.routerMaxTokens, outputLimits.router)) return false;
    if ("workerMaxTokens" in patch && !validLimit(patch.workerMaxTokens, outputLimits.worker)) return false;
    if ("gmailMailbox" in patch && (typeof patch.gmailMailbox !== "string" || !gmailMailboxes.includes(patch.gmailMailbox))) return false;
    for (const name of ["retryUnsent","continueText"])
      if (name in patch && (keys.length!==1 || typeof patch[name]!=="boolean")) return false;
    if ("githubWritesEnabled" in patch && (typeof patch.githubWritesEnabled !== "boolean" || (patch.githubWritesEnabled && !githubWritesAvailable))) return false;

    const next = { ...saved, ...patch } as OperatorPreferences;
    if ("workspace" in patch) {
      if (!policy.validateWorkspace) return false;
      next.workspace = policy.validateWorkspace(patch.workspace);
    }
    if ("taskLimitMu" in patch || "dayLimitMu" in patch) {
      const minimum = policy.minimumBudgetMu?.(next) ?? 1;
      if (!validLimit(next.taskLimitMu, Number.MAX_SAFE_INTEGER) || !validLimit(next.dayLimitMu, Number.MAX_SAFE_INTEGER) ||
          next.taskLimitMu < minimum || next.dayLimitMu < minimum) throw new Error("budget_below_model_reservation");
    }
    const modelKeys = ["routerModelId", "workerModelId", "routerMaxTokens", "workerMaxTokens", "routerThinkingLevel", "workerThinkingLevel"] as const;
    if (policy.normalizeThinking) {
      for (const role of ["router", "worker"] as const) {
        const key = `${role}ThinkingLevel` as const;
        const model = next[`${role}ModelId`];
        if (key in patch && !(policy.thinkingLevels?.(model) ?? ["off"]).includes(next[key]!)) return false;
        next[key] = policy.normalizeThinking(model, next[key] ?? "off");
      }
    }
    if ("vaultRoot" in patch) {
      if (!policy.validateVaultRoot) return false;
      next.vaultRoot = policy.validateVaultRoot(patch.vaultRoot);
    }
    const persist = () => {
      const persisted: Partial<OperatorPreferences> = { ...stored, ...next };
      if (workspaceWarning && !("workspace" in patch) && next.workspace === undefined) persisted.workspace = stored.workspace;
      if (vaultWarning && !("vaultRoot" in patch)) persisted.vaultRoot = stored.vaultRoot;
      for (const key of budgetKeys) if (!hasBudgetOverride(key) && !Object.hasOwn(patch, key)) delete persisted[key];
      atomicOperatorWrite(file, JSON.stringify(persisted, null, 2) + "\n");
      stored = persisted;
    };
    const running = { ...active };
    if ("vaultRoot" in patch) running.vaultRoot = next.vaultRoot;
    if ("workspace" in patch) running.workspace = next.workspace;
    const applyModelSettings = () => {
      if (!hotApply || !keys.some((key) => modelKeys.some((modelKey) => modelKey === key))) return persist();
      Object.assign(running, {
        routerModelId: next.routerModelId, workerModelId: next.workerModelId,
        routerMaxTokens: next.routerMaxTokens, workerMaxTokens: next.workerMaxTokens,
        routerThinkingLevel: next.routerThinkingLevel, workerThinkingLevel: next.workerThinkingLevel,
      });
      hotApply(running, persist);
    };
    if (applyBudget && keys.every(key => key === "dayLimitMu" || key === "taskLimitMu")) {
      for (const key of budgetKeys) if (key in patch) running[key] = next[key];
      applyBudget(running, persist);
    } else if ("workspace" in patch && applyWorkspace) applyWorkspace(next.workspace ?? null, applyModelSettings);
    else applyModelSettings();
    if ("workspace" in patch) workspaceWarning = undefined;
    if ("vaultRoot" in patch) vaultWarning = undefined;
    if (next.continueText!==active.continueText) {
      running.continueText=next.continueText;
      continueSince=Date.now();
    }
    if (next.retryUnsent!==active.retryUnsent) {
      running.retryUnsent=next.retryUnsent;
      retrySince=Date.now();
    }
    active = running;
    saved = next;
    return true;
  }

  function activateModel(modelId: string, maxTokens: number, outputLimit: number) {
    modelChoices.splice(0, modelChoices.length, modelId);
    Object.assign(outputLimits, { router: outputLimit, worker: outputLimit });
    for (const state of [active, saved]) {
      for (const role of ["router", "worker"] as const) {
        const sameModel = state[`${role}ModelId`] === modelId;
        state[`${role}ModelId`] = modelId;
        state[`${role}MaxTokens`] = sameModel ? Math.min(state[`${role}MaxTokens`], outputLimit) : maxTokens;
        if (policy.normalizeThinking) {
          state[`${role}ThinkingLevel`] = policy.normalizeThinking(modelId, sameModel ? state[`${role}ThinkingLevel`] ?? "off" : "off");
        }
      }
    }
  }

  return { get, update, hasBudgetOverride, activateModel,
    continueAfter:()=>active.continueText ? continueSince : undefined,
    retryAfter:()=>active.retryUnsent ? retrySince : undefined };
}
