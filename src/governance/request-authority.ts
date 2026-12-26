import { isManagedSource, managedRecord } from "./managed-directory.ts";
import { projectRecord } from "./project-disclosure.ts";
import type { DatabaseSync } from "node:sqlite";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "./approvals.ts";
import { canonicalJson } from "./canonical.ts";
import { withImmediateTx } from "./db.ts";
import {
  checkConversationModelDisclosure,
  verifyRecordedSourceAuthority,
  type SourceAuthorityEvidence,
} from "./policy.ts";

export const REQUEST_AUTHORITY_ENTITY_TYPE = "internal_request_authority";
export const TOOL_ROUND_AUTHORITY_ENTITY_TYPE = "internal_tool_round_authority";
export const REQUEST_AUTHORITY_EVENT_TYPE = "internal_request_authority_bound";
export const TASK_FIRST_REQUEST_EVENT_TYPE = "internal_task_first_request";
export const RUN_FIRST_REQUEST_EVENT_TYPE = "internal_run_first_request";
export const QUEUED_INPUT_ANCHOR_EVENT_TYPE = "internal_queued_input_anchor";
export const TOOL_ROUND_AUTHORITY_EVENT_TYPE = "internal_tool_round_completed";

export const REQUEST_AUTHORITY_EVENT_KEY = "bind:v1";
export const TASK_FIRST_REQUEST_EVENT_KEY = "first:v1";
export const RUN_FIRST_REQUEST_EVENT_KEY = "run:v1";
export const QUEUED_INPUT_ANCHOR_EVENT_KEY = "queued:v1";
export const TOOL_ROUND_EVENT_KEY = "round:v1";

export interface RequestAuthorityBinding {
  v: 1;
  requestId: string;
  runtimeEpoch: string;
  conversationId: string;
  ownerTaskId: string;
  piTaskId: string;
  piTaskName: string;
  principalId: string;
  scopeId: string;
  scopeEpoch: number;
  purpose: string;
  slotName: string;
  disclosureSlot: string;
  provider: string;
  modelId: string;
  baseUrl: string;
  entryMethod: "streamSimple" | "completeSimple";
  firstEntryId?: number;
  parentRoundKey?: string;
  inheritedRequestIds: string[];
  sources: SourceAuthorityEvidence[];
}

export interface ToolRoundAuthorityRecord {
  v: 1;
  runtimeEpoch: string;
  conversationId: string;
  generationTaskId: string;
  assistantEntryId: number;
  requestId: string;
  toolTaskIds: string[];
  parentRoundKey?: string;
}

export class RequestAuthorityConflictError extends Error {
  readonly code: "request_authority_conflict" | "request_authority_invalid";
  constructor(code: "request_authority_conflict" | "request_authority_invalid", message: string) {
    super(message);
    this.name = "RequestAuthorityConflictError";
    this.code = code;
  }
}

const ALLOWED_BINDING_KEYS = new Set([
  "v",
  "requestId",
  "runtimeEpoch",
  "conversationId",
  "ownerTaskId",
  "piTaskId",
  "piTaskName",
  "principalId",
  "scopeId",
  "scopeEpoch",
  "purpose",
  "slotName",
  "disclosureSlot",
  "provider",
  "modelId",
  "baseUrl",
  "entryMethod",
  "firstEntryId",
  "parentRoundKey",
  "inheritedRequestIds",
  "sources",
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0);
}

function isValidSourceEvidence(raw: unknown): raw is SourceAuthorityEvidence {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const entry = raw as Record<string, unknown>;
  if (!isNonEmptyString(entry.recordId) || !isNonEmptyString(entry.sourceType)) return false;
  if (!Array.isArray(entry.readChain)) return false;
  for (const link of entry.readChain) {
    if (!link || typeof link !== "object" || Array.isArray(link)) return false;
    const item = link as Record<string, unknown>;
    if (!isNonEmptyString(item.recordId) || !isNonEmptyString(item.readGrantId)) return false;
  }
  if (entry.disclosureGrantId !== undefined && !isNonEmptyString(entry.disclosureGrantId)) return false;
  if (entry.vaultGrantIds !== undefined && !isStringArray(entry.vaultGrantIds)) return false;
  if (entry.vaultBinding !== undefined && !isNonEmptyString(entry.vaultBinding)) return false;
  if (entry.vaultVersionId !== undefined && !isNonEmptyString(entry.vaultVersionId)) return false;
  if (entry.choiceId !== undefined && (!isNonEmptyString(entry.choiceId) || !entry.disclosureGrantId || (entry.sourceType !== "project_context" && !isManagedSource(entry.sourceType)))) return false;
  if (entry.projectRecordId !== undefined && !isNonEmptyString(entry.projectRecordId)) return false;
  if (entry.projectNonce !== undefined && !isNonEmptyString(entry.projectNonce)) return false;
  if (entry.projectId !== undefined && !isNonEmptyString(entry.projectId)) return false;
  if (entry.projectLinkId !== undefined && !isNonEmptyString(entry.projectLinkId)) return false;
  if (entry.projectScopeEpoch !== undefined && (!Number.isSafeInteger(entry.projectScopeEpoch) || (entry.projectScopeEpoch as number) <= 0)) {
    return false;
  }
  if (entry.workerTaskId !== undefined && !isNonEmptyString(entry.workerTaskId)) return false;
  return true;
}

export function isValidRequestAuthorityBinding(raw: unknown): raw is RequestAuthorityBinding {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_BINDING_KEYS.has(key)) return false;
  }
  if (obj.v !== 1) return false;
  if (
    !isNonEmptyString(obj.requestId) ||
    !isNonEmptyString(obj.runtimeEpoch) ||
    !isNonEmptyString(obj.conversationId) ||
    !isNonEmptyString(obj.ownerTaskId) ||
    !isNonEmptyString(obj.piTaskId) ||
    !isNonEmptyString(obj.piTaskName) ||
    !isNonEmptyString(obj.principalId) ||
    !isNonEmptyString(obj.scopeId) ||
    !Number.isSafeInteger(obj.scopeEpoch) ||
    (obj.scopeEpoch as number) <= 0 ||
    !isNonEmptyString(obj.purpose) ||
    !isNonEmptyString(obj.slotName) ||
    !isNonEmptyString(obj.disclosureSlot) ||
    !isNonEmptyString(obj.provider) ||
    !isNonEmptyString(obj.modelId) ||
    !isNonEmptyString(obj.baseUrl) ||
    (obj.entryMethod !== "streamSimple" && obj.entryMethod !== "completeSimple")
  ) {
    return false;
  }
  if (obj.firstEntryId !== undefined && (!Number.isSafeInteger(obj.firstEntryId) || Number(obj.firstEntryId) < 0)) return false;
  if (obj.parentRoundKey !== undefined && !isNonEmptyString(obj.parentRoundKey)) return false;
  if (!isStringArray(obj.inheritedRequestIds)) return false;
  if (!Array.isArray(obj.sources) || !obj.sources.every(isValidSourceEvidence)) return false;
  return true;
}

export function normalizeRequestAuthorityBinding(binding: RequestAuthorityBinding): RequestAuthorityBinding {
  const sources = binding.sources
    .map((src): SourceAuthorityEvidence => ({
      recordId: src.recordId,
      sourceType: src.sourceType,
      readChain: [...src.readChain].sort((a, b) =>
        a.recordId === b.recordId ? a.readGrantId.localeCompare(b.readGrantId) : a.recordId.localeCompare(b.recordId)),
      ...(src.disclosureGrantId ? { disclosureGrantId: src.disclosureGrantId } : {}),
      ...(src.vaultGrantIds ? { vaultGrantIds: [...new Set(src.vaultGrantIds)].sort() } : {}),
      ...(src.vaultBinding ? { vaultBinding: src.vaultBinding } : {}),
      ...(src.vaultVersionId ? { vaultVersionId: src.vaultVersionId } : {}),
      ...(src.choiceId ? { choiceId:src.choiceId } : {}),
      ...(src.projectRecordId ? { projectRecordId: src.projectRecordId } : {}),
      ...(src.projectNonce ? { projectNonce: src.projectNonce } : {}),
      ...(src.projectId ? { projectId: src.projectId } : {}),
      ...(src.projectLinkId ? { projectLinkId: src.projectLinkId } : {}),
      ...(src.projectScopeEpoch !== undefined ? { projectScopeEpoch: src.projectScopeEpoch } : {}),
      ...(src.workerTaskId ? { workerTaskId: src.workerTaskId } : {}),
    }))
    .sort((a, b) => a.recordId.localeCompare(b.recordId));

  return {
    v: 1,
    requestId: binding.requestId,
    runtimeEpoch: binding.runtimeEpoch,
    conversationId: binding.conversationId,
    ownerTaskId: binding.ownerTaskId,
    piTaskId: binding.piTaskId,
    piTaskName: binding.piTaskName,
    principalId: binding.principalId,
    scopeId: binding.scopeId,
    scopeEpoch: binding.scopeEpoch,
    purpose: binding.purpose,
    slotName: binding.slotName,
    disclosureSlot: binding.disclosureSlot,
    provider: binding.provider,
    modelId: binding.modelId,
    baseUrl: binding.baseUrl.replace(/\/+$/, ""),
    entryMethod: binding.entryMethod,
    ...(binding.firstEntryId !== undefined ? { firstEntryId: binding.firstEntryId } : {}),
    ...(binding.parentRoundKey ? { parentRoundKey: binding.parentRoundKey } : {}),
    inheritedRequestIds: [...new Set(binding.inheritedRequestIds)].sort(),
    sources,
  };
}

export function taskFirstRequestEntityId(runtimeEpoch: string, conversationId: string, piTaskId: string): string {
  return `task:${runtimeEpoch}:${conversationId}:${piTaskId}`;
}

export function runFirstRequestEntityId(runtimeEpoch: string, conversationId: string, firstEntryId: number): string {
  return `run:${runtimeEpoch}:${conversationId}:${firstEntryId}`;
}

export function queuedInputAnchorEntityId(runtimeEpoch: string, conversationId: string, piRequestId: string): string {
  return `queued:${runtimeEpoch}:${conversationId}:${piRequestId}`;
}

export function toolRoundEntityId(runtimeEpoch: string, conversationId: string, generationTaskId: string): string {
  return `round:${runtimeEpoch}:${conversationId}:${generationTaskId}`;
}

/**
 * Persists a normalized RequestAuthorityBinding inside the caller's active SQLite transaction.
 * Verifies canonical content equality on duplicate keys (never treats INSERT OR IGNORE silently
 * as success) and throws RequestAuthorityConflictError on any mismatch to force transaction rollback.
 */
export function persistRequestAuthorityInTx(
  db: DatabaseSync,
  binding: RequestAuthorityBinding,
  now: number,
): RequestAuthorityBinding {
  const normalized = normalizeRequestAuthorityBinding(binding);
  if (!isValidRequestAuthorityBinding(normalized)) {
    throw new RequestAuthorityConflictError("request_authority_invalid", "Invalid request authority binding");
  }
  const canonical = canonicalJson(normalized);
  db.prepare(
    `INSERT OR IGNORE INTO audit_events(
       entity_type, entity_id, event_key, event_type, occurred_at, evidence_ref, delta_mu, details_json
     ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`,
  ).run(
    REQUEST_AUTHORITY_ENTITY_TYPE,
    normalized.requestId,
    REQUEST_AUTHORITY_EVENT_KEY,
    REQUEST_AUTHORITY_EVENT_TYPE,
    now,
    canonical,
  );
  const stored = db.prepare(
    `SELECT details_json FROM audit_events
      WHERE entity_type = ? AND entity_id = ? AND event_key = ?`,
  ).get(
    REQUEST_AUTHORITY_ENTITY_TYPE,
    normalized.requestId,
    REQUEST_AUTHORITY_EVENT_KEY,
  ) as { details_json: string | null } | undefined;
  if (!stored || stored.details_json !== canonical) {
    throw new RequestAuthorityConflictError(
      "request_authority_conflict",
      `Request authority conflict for ${normalized.requestId}`,
    );
  }

  // First-writer-wins anchor for retry continuity on the same Pi task.
  const taskEntityId = taskFirstRequestEntityId(normalized.runtimeEpoch, normalized.conversationId, normalized.piTaskId);
  const taskAnchor = canonicalJson({
    v: 1,
    requestId: normalized.requestId,
    runtimeEpoch: normalized.runtimeEpoch,
    conversationId: normalized.conversationId,
    piTaskId: normalized.piTaskId,
  });
  db.prepare(
    `INSERT OR IGNORE INTO audit_events(
       entity_type, entity_id, event_key, event_type, occurred_at, evidence_ref, delta_mu, details_json
     ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`,
  ).run(
    REQUEST_AUTHORITY_ENTITY_TYPE,
    taskEntityId,
    TASK_FIRST_REQUEST_EVENT_KEY,
    TASK_FIRST_REQUEST_EVENT_TYPE,
    now,
    taskAnchor,
  );
  const storedTaskFirst = readTaskFirstRequestId(
    db,
    normalized.runtimeEpoch,
    normalized.conversationId,
    normalized.piTaskId,
  );
  if (!storedTaskFirst) {
    throw new RequestAuthorityConflictError(
      "request_authority_conflict",
      `Corrupt or mismatched task first-request anchor for ${taskEntityId}`,
    );
  }

  if (normalized.firstEntryId !== undefined) {
    persistRunFirstRequest(db, { ...normalized, firstEntryId: normalized.firstEntryId, now });
  }
  return normalized;
}

export function persistRequestAuthority(
  db: DatabaseSync,
  binding: RequestAuthorityBinding,
  now: number,
): RequestAuthorityBinding {
  return withImmediateTx(db, () => persistRequestAuthorityInTx(db, binding, now));
}

export function readRequestAuthority(db: DatabaseSync, requestId: string): RequestAuthorityBinding | null {
  if (!requestId) return null;
  const row = db.prepare(
    `SELECT details_json FROM audit_events
      WHERE entity_type = ? AND entity_id = ? AND event_key = ?`,
  ).get(REQUEST_AUTHORITY_ENTITY_TYPE, requestId, REQUEST_AUTHORITY_EVENT_KEY) as
    | { details_json: string | null }
    | undefined;
  if (!row?.details_json) return null;
  try {
    const parsed = JSON.parse(row.details_json) as unknown;
    return isValidRequestAuthorityBinding(parsed) && parsed.requestId === requestId ? parsed : null;
  } catch {
    return null;
  }
}

export function readTaskFirstRequestId(
  db: DatabaseSync,
  runtimeEpoch: string,
  conversationId: string,
  piTaskId: string,
): string | null {
  const row = db.prepare(
    `SELECT details_json FROM audit_events
      WHERE entity_type = ? AND entity_id = ? AND event_key = ?`,
  ).get(
    REQUEST_AUTHORITY_ENTITY_TYPE,
    taskFirstRequestEntityId(runtimeEpoch, conversationId, piTaskId),
    TASK_FIRST_REQUEST_EVENT_KEY,
  ) as { details_json: string | null } | undefined;
  if (!row?.details_json) return null;
  try {
    const parsed = JSON.parse(row.details_json) as Record<string, unknown>;
    if (
      parsed.v === 1 &&
      parsed.runtimeEpoch === runtimeEpoch &&
      parsed.conversationId === conversationId &&
      parsed.piTaskId === piTaskId &&
      isNonEmptyString(parsed.requestId)
    ) {
      return parsed.requestId;
    }
  } catch {
    // malformed
  }
  return null;
}

export function persistRunFirstRequest(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationId: string;
    firstEntryId: number;
    requestId: string;
    now: number;
  },
): string {
  const entityId = runFirstRequestEntityId(params.runtimeEpoch, params.conversationId, params.firstEntryId);
  const payload = canonicalJson({
    v: 1,
    runtimeEpoch: params.runtimeEpoch,
    conversationId: params.conversationId,
    firstEntryId: params.firstEntryId,
    requestId: params.requestId,
  });
  const insert = () => {
    db.prepare(
      `INSERT OR IGNORE INTO audit_events(
         entity_type, entity_id, event_key, event_type, occurred_at, evidence_ref, delta_mu, details_json
       ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`,
    ).run(
      REQUEST_AUTHORITY_ENTITY_TYPE,
      entityId,
      RUN_FIRST_REQUEST_EVENT_KEY,
      RUN_FIRST_REQUEST_EVENT_TYPE,
      params.now,
      payload,
    );
    const existing = readRunFirstRequestId(db, params.runtimeEpoch, params.conversationId, params.firstEntryId);
    if (!existing) {
      throw new RequestAuthorityConflictError("request_authority_conflict", `Failed to persist run anchor ${entityId}`);
    }
    return existing;
  };
  return db.isTransaction ? insert() : withImmediateTx(db, insert);
}

export function readRunFirstRequestId(
  db: DatabaseSync,
  runtimeEpoch: string,
  conversationId: string,
  firstEntryId: number,
): string | null {
  const row = db.prepare(
    `SELECT details_json FROM audit_events
      WHERE entity_type = ? AND entity_id = ? AND event_key = ?`,
  ).get(
    REQUEST_AUTHORITY_ENTITY_TYPE,
    runFirstRequestEntityId(runtimeEpoch, conversationId, firstEntryId),
    RUN_FIRST_REQUEST_EVENT_KEY,
  ) as { details_json: string | null } | undefined;
  if (!row?.details_json) return null;
  try {
    const parsed = JSON.parse(row.details_json) as Record<string, unknown>;
    if (
      parsed.v === 1 &&
      parsed.runtimeEpoch === runtimeEpoch &&
      parsed.conversationId === conversationId &&
      parsed.firstEntryId === firstEntryId &&
      isNonEmptyString(parsed.requestId)
    ) {
      return parsed.requestId;
    }
  } catch {
    // malformed
  }
  return null;
}

/**
 * Persists the active run's first entry ID when a followUp/steer input is queued while a run is live,
 * so crash/restart before that queued input runs still links it back to the original run authority.
 * Reuses audit_events under internal_request_authority (SQL-excluded even under includeAll=true).
 */
export function persistQueuedInputAnchor(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationId: string;
    piRequestId: string;
    activeRunFirstEntryId: number;
    now: number;
  },
): number {
  if (
    !isNonEmptyString(params.runtimeEpoch) ||
    !isNonEmptyString(params.conversationId) ||
    !isNonEmptyString(params.piRequestId) ||
    !Number.isSafeInteger(params.activeRunFirstEntryId) ||
    params.activeRunFirstEntryId < 0
  ) {
    throw new RequestAuthorityConflictError("request_authority_invalid", "Invalid queued input anchor");
  }
  const entityId = queuedInputAnchorEntityId(params.runtimeEpoch, params.conversationId, params.piRequestId);
  const payload = canonicalJson({
    v: 1,
    runtimeEpoch: params.runtimeEpoch,
    conversationId: params.conversationId,
    piRequestId: params.piRequestId,
    activeRunFirstEntryId: params.activeRunFirstEntryId,
  });
  return withImmediateTx(db, () => {
    db.prepare(
      `INSERT OR IGNORE INTO audit_events(
         entity_type, entity_id, event_key, event_type, occurred_at, evidence_ref, delta_mu, details_json
       ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`,
    ).run(
      REQUEST_AUTHORITY_ENTITY_TYPE,
      entityId,
      QUEUED_INPUT_ANCHOR_EVENT_KEY,
      QUEUED_INPUT_ANCHOR_EVENT_TYPE,
      params.now,
      payload,
    );
    const existing = readQueuedInputAnchor(db, params.runtimeEpoch, params.conversationId, params.piRequestId);
    if (existing === null) {
      throw new RequestAuthorityConflictError("request_authority_conflict", `Corrupt queued input anchor ${entityId}`);
    }
    return existing;
  });
}

export function readQueuedInputAnchor(
  db: DatabaseSync,
  runtimeEpoch: string,
  conversationId: string,
  piRequestId: string,
): number | null {
  const row = db.prepare(
    `SELECT details_json FROM audit_events
      WHERE entity_type = ? AND entity_id = ? AND event_key = ?`,
  ).get(
    REQUEST_AUTHORITY_ENTITY_TYPE,
    queuedInputAnchorEntityId(runtimeEpoch, conversationId, piRequestId),
    QUEUED_INPUT_ANCHOR_EVENT_KEY,
  ) as { details_json: string | null } | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.details_json ?? "") as Record<string, unknown>;
    if (
      parsed.v === 1 &&
      parsed.runtimeEpoch === runtimeEpoch &&
      parsed.conversationId === conversationId &&
      parsed.piRequestId === piRequestId &&
      Number.isSafeInteger(parsed.activeRunFirstEntryId) &&
      (parsed.activeRunFirstEntryId as number) >= 0
    ) {
      return parsed.activeRunFirstEntryId as number;
    }
  } catch {
    // malformed
  }
  throw new RequestAuthorityConflictError("request_authority_conflict", "Corrupt queue binding");
}

const ALLOWED_TOOL_ROUND_KEYS = new Set([
  "v",
  "runtimeEpoch",
  "conversationId",
  "generationTaskId",
  "assistantEntryId",
  "requestId",
  "toolTaskIds",
  "parentRoundKey",
]);

export function isValidToolRoundAuthorityRecord(raw: unknown): raw is ToolRoundAuthorityRecord {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_TOOL_ROUND_KEYS.has(key)) return false;
  }
  if (
    obj.v !== 1 ||
    !isNonEmptyString(obj.runtimeEpoch) ||
    !isNonEmptyString(obj.conversationId) ||
    !isNonEmptyString(obj.generationTaskId) ||
    !Number.isSafeInteger(obj.assistantEntryId) ||
    (obj.assistantEntryId as number) < 0 ||
    !isNonEmptyString(obj.requestId) ||
    !isStringArray(obj.toolTaskIds)
  ) {
    return false;
  }
  if (obj.parentRoundKey !== undefined && !isNonEmptyString(obj.parentRoundKey)) return false;
  return true;
}

export function persistToolRoundAuthority(
  db: DatabaseSync,
  record: ToolRoundAuthorityRecord,
  now: number,
): ToolRoundAuthorityRecord {
  const normalized: ToolRoundAuthorityRecord = {
    v: 1,
    runtimeEpoch: record.runtimeEpoch,
    conversationId: record.conversationId,
    generationTaskId: record.generationTaskId,
    assistantEntryId: record.assistantEntryId,
    requestId: record.requestId,
    toolTaskIds: [...new Set(record.toolTaskIds)].sort(),
    ...(record.parentRoundKey ? { parentRoundKey: record.parentRoundKey } : {}),
  };
  if (!isValidToolRoundAuthorityRecord(normalized)) {
    throw new RequestAuthorityConflictError("request_authority_invalid", "Invalid tool round authority record");
  }
  const entityId = toolRoundEntityId(normalized.runtimeEpoch, normalized.conversationId, normalized.generationTaskId);
  const canonical = canonicalJson(normalized);
  return withImmediateTx(db, () => {
    db.prepare(
      `INSERT OR IGNORE INTO audit_events(
         entity_type, entity_id, event_key, event_type, occurred_at, evidence_ref, delta_mu, details_json
       ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`,
    ).run(
      TOOL_ROUND_AUTHORITY_ENTITY_TYPE,
      entityId,
      TOOL_ROUND_EVENT_KEY,
      TOOL_ROUND_AUTHORITY_EVENT_TYPE,
      now,
      canonical,
    );
    const stored = db.prepare(
      `SELECT details_json FROM audit_events
        WHERE entity_type = ? AND entity_id = ? AND event_key = ?`,
    ).get(TOOL_ROUND_AUTHORITY_ENTITY_TYPE, entityId, TOOL_ROUND_EVENT_KEY) as
      | { details_json: string | null }
      | undefined;
    if (!stored || stored.details_json !== canonical) {
      throw new RequestAuthorityConflictError(
        "request_authority_conflict",
        `Tool round authority conflict for ${entityId}`,
      );
    }
    return normalized;
  });
}

export function readToolRoundAuthority(
  db: DatabaseSync,
  runtimeEpoch: string,
  conversationId: string,
  generationTaskId: string,
): ToolRoundAuthorityRecord | null {
  const row = db.prepare(
    `SELECT details_json FROM audit_events
      WHERE entity_type = ? AND entity_id = ? AND event_key = ?`,
  ).get(
    TOOL_ROUND_AUTHORITY_ENTITY_TYPE,
    toolRoundEntityId(runtimeEpoch, conversationId, generationTaskId),
    TOOL_ROUND_EVENT_KEY,
  ) as { details_json: string | null } | undefined;
  if (!row?.details_json) return null;
  try {
    const parsed = JSON.parse(row.details_json) as unknown;
    return isValidToolRoundAuthorityRecord(parsed) && parsed.runtimeEpoch === runtimeEpoch &&
      parsed.conversationId === conversationId && parsed.generationTaskId === generationTaskId ? parsed : null;
  } catch {
    return null;
  }
}

// Immutable host links for work that can outlive its initiating Pi hook.
// An empty list is an explicit independent request, distinct from missing evidence.
export type Derivation = "compact" | "worker" | "report";
export function derivedRequests(db: DatabaseSync, kind: Derivation, epoch: string, conversation: string,
  id: string, create?: { ids: string[]; now: number }): string[] | null {
  const key = canonicalJson([kind, epoch, conversation, id]);
  const args = [REQUEST_AUTHORITY_ENTITY_TYPE, key, "derived:v1"];
  const payload = create && canonicalJson({ key, ids: [...new Set(create.ids)].sort() });
  if (create && payload) {
    db.prepare(`INSERT OR IGNORE INTO audit_events(entity_type,entity_id,event_key,event_type,occurred_at,details_json)
      VALUES (?,?,?,'internal_derived_request',?,?)`).run(...args, create.now, payload);
  }
  const row = db.prepare("SELECT details_json FROM audit_events WHERE entity_type=? AND entity_id=? AND event_key=?").get(...args);
  if (!row && !create) return null;
  const raw = String(row?.details_json);
  const data = JSON.parse(raw);
  if (data?.key !== key || !isStringArray(data.ids) || (payload && raw !== payload)) {
    throw new RequestAuthorityConflictError("request_authority_conflict", "Invalid derived request binding");
  }
  return data.ids;
}

export function projectPurpose(purpose: string, task: string) {
  return (purpose === "router" && task === "pi.generation") ||
    (purpose === "compaction" && task === "pi.compaction");
}

export interface VerifyRequestAuthorityOptions {
  now: number;
  currentRuntimeEpoch?: string;
  checkCurrentSources?: boolean;
  verifyPersisted?: boolean;
}

export function verifyRequestAuthorityBinding(
  db: DatabaseSync,
  binding: RequestAuthorityBinding,
  options: VerifyRequestAuthorityOptions,
): { ok: true } | { ok: false; code: string; reason: string } {
  // Share work only within one synchronous decision, never between deltas.
  return verifyChain(db, binding, options, new Set(), new Set(), new Set());
}

function verifyChain(db: DatabaseSync, binding: RequestAuthorityBinding, options: VerifyRequestAuthorityOptions,
  visited: Set<string>, visiting: Set<string>, checkedSources: Set<string>): ReturnType<typeof verifyRequestAuthorityBinding> {
  if (visited.has(binding.requestId)) return { ok: true };
  if (visiting.has(binding.requestId) || visiting.size >= 512) {
    return { ok: false, code: "disclosure_denied", reason: "Authority inheritance chain exceeded depth bound." };
  }
  visiting.add(binding.requestId);

  if (!isValidRequestAuthorityBinding(binding)) {
    return { ok: false, code: "disclosure_denied", reason: "Malformed request authority binding." };
  }
  if (options.currentRuntimeEpoch && binding.runtimeEpoch !== options.currentRuntimeEpoch) {
    return { ok: false, code: "disclosure_denied", reason: "Runtime epoch changed." };
  }

  if (options.verifyPersisted) {
    const persisted = readRequestAuthority(db, binding.requestId);
    if (!persisted || canonicalJson(normalizeRequestAuthorityBinding(persisted)) !== canonicalJson(normalizeRequestAuthorityBinding(binding))) {
      return { ok: false, code: "disclosure_denied", reason: "Persisted request authority record is missing or mismatched." };
    }
  }

  const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(binding.scopeId) as ScopeRow | undefined;
  if (
    !scope ||
    scope.cancelled !== 0 ||
    scope.scope_epoch !== binding.scopeEpoch ||
    !isPrincipalAuthorizedForScope(scope, binding.principalId)
  ) {
    return { ok: false, code: "source_read_revoked", reason: "Scope authority or epoch changed." };
  }

  const destination = {
    provider: binding.provider,
    modelId: binding.modelId,
    baseUrl: binding.baseUrl,
    slotName: binding.disclosureSlot,
  };

  const directory = managedRecord(db,binding.runtimeEpoch,binding.conversationId);
  if (directory && (binding.purpose!=="router" || binding.piTaskName!=="pi.generation" ||
      !binding.sources.some(s=>s.recordId===directory.record_id && s.choiceId))) {
    return {ok:false,code:"disclosure_denied",reason:"Missing original directory evidence."};
  }
  const project = projectRecord(db,binding.runtimeEpoch,binding.conversationId);
  if (project?.version_ref.startsWith("v26:") &&
      !binding.sources.some(s => s.recordId===project.record_id && s.choiceId)) {
    return {ok:false,code:"disclosure_denied",reason:"Missing original project evidence."};
  }
  for (const srcEvidence of binding.sources) {
    // Scope, epoch and principal are invariant along every validated edge.
    if (srcEvidence.choiceId && (!projectPurpose(binding.purpose,binding.piTaskName) ||
        binding.disclosureSlot!==binding.purpose || (binding.slotName!=="router" && binding.slotName!==binding.purpose))) {
      return {ok:false,code:"disclosure_denied",reason:"Project use does not match the original purpose."};
    }
    const key = JSON.stringify([binding.conversationId, binding.purpose, binding.piTaskName, destination, srcEvidence]);
    if (checkedSources.has(key)) continue;
    const check = verifyRecordedSourceAuthority(db, {
      runtimeEpoch: binding.runtimeEpoch,
      conversationId: binding.conversationId,
      principalId: binding.principalId,
      scopeId: binding.scopeId,
      destination,
      evidence: srcEvidence,
      now: options.now,
    });
    if (!check.ok) {
      return check;
    }
    checkedSources.add(key);
  }

  if (options.checkCurrentSources) {
    const currentCheck = checkConversationModelDisclosure(db, {
      runtimeEpoch: binding.runtimeEpoch,
      conversationId: binding.conversationId,
      principalId: binding.principalId,
      scopeId: binding.scopeId,
      provider: binding.provider,
      modelId: binding.modelId,
      baseUrl: binding.baseUrl,
      slotName: binding.disclosureSlot,
      now: options.now,
    });
    if (!currentCheck.ok) {
      return { ok: false, code: currentCheck.code, reason: currentCheck.reason };
    }
  }

  for (const priorId of binding.inheritedRequestIds) {
    const prior = readRequestAuthority(db, priorId);
    if (
      !prior ||
      prior.runtimeEpoch !== binding.runtimeEpoch ||
      (prior.conversationId !== binding.conversationId &&
        !derivedRequests(db, "worker", binding.runtimeEpoch, binding.conversationId, prior.conversationId)?.includes(priorId)) ||
      prior.sources.some(s => s.choiceId && (prior.conversationId!==binding.conversationId ||
        !binding.sources.some(next => next.recordId===s.recordId && next.choiceId &&
          (prior.purpose!==binding.purpose || next.choiceId===s.choiceId)))) ||
      prior.principalId !== binding.principalId ||
      prior.scopeId !== binding.scopeId ||
      prior.scopeEpoch !== binding.scopeEpoch
    ) {
      return { ok: false, code: "disclosure_denied", reason: "Inherited request authority is missing or mismatched." };
    }
    const priorCheck = verifyChain(db, prior, {
      now: options.now,
      currentRuntimeEpoch: options.currentRuntimeEpoch,
      checkCurrentSources: false,
      verifyPersisted: false,
    }, visited, visiting, checkedSources);
    if (!priorCheck.ok) {
      return priorCheck;
    }
  }

  visiting.delete(binding.requestId);
  visited.add(binding.requestId);
  return { ok: true };
}
