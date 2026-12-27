import type { DatabaseSync } from "node:sqlite";
import { temporaryProject, projectRecord, type Consent, type Identity } from "./project-disclosure.ts";
import { hasInteractiveConversation } from "./conversation-authority.ts";
import { projectEntries, projectContext, projectVersion, boundedProject } from "./project-fields.ts";
import { directoryAccess, grantDirectory, managedRecord, type DirectoryChoice, isManagedSource } from "./managed-directory.ts";
import { selectChoice } from "./continuity.ts";
import type { VaultOwner } from "./vault-ledger.ts";
import { canonicalJson, mintId, sha256Hex } from "./canonical.ts";
import { withImmediateTx, writeAuditEvent } from "./db.ts";

export { grantSourceRead, grantModelDisclosure } from "./grant-writes.ts";
export type SourceType = "memory" | "imap" | "github_mcp" | "workspace" | "workspace_write" | "skill";

export function requireStoredMemorySources(db: DatabaseSync, now: number): void {
  writeAuditEvent(db, {
    entityType: "governance_policy",
    entityId: "memory_sources",
    eventKey: "stage3_memory_sources_enforced",
    eventType: "stage3_memory_sources_enforced",
    occurredAt: now,
  });
}

export function requiresStoredMemorySources(db: DatabaseSync): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM audit_events WHERE entity_type = 'governance_policy' AND entity_id = 'memory_sources'
      AND event_key = 'stage3_memory_sources_enforced'
  `).get());
}

export interface SourceReadGrantRow {
  grant_id: string;
  principal_id: string;
  scope_id: string;
  source_type: SourceType;
  resource_id: string;
  operations_json: string;
  constraints_json: string;
  created_at: number;
  revoked_at: number | null;
}

export interface ModelDisclosureGrantRow {
  grant_id: string;
  principal_id: string;
  scope_id: string;
  source_type: string;
  source_id: string;
  provider: string;
  model_id: string;
  base_url: string;
  slot_name: string;
  created_at: number;
  revoked_at: number | null;
}

export interface ConversationSourceRow {
  record_id: string;
  runtime_epoch: string;
  conversation_id: string;
  principal_id: string;
  source_type: string;
  source_id: string;
  version_ref: string;
  title: string;
  content_digest: string;
  metadata_json: string;
  parent_source_ids_json: string;
  created_at: number;
}

type VaultReference = VaultDestination & {
  principalId: string; scopeId: string; conversationId: string; runtimeEpoch: string; now: number;
};

interface WorkspaceAuthority {
  validateManagedFile?(root:string,binding:string,source:ConversationSourceRow):boolean;
  validateDirectory?: Parameters<typeof directoryAccess>[5];
  ordinaryProject?(fields: string[]): boolean;
  recordVaultReference(auth: VaultReference, path: string): boolean;
  canReadLegacy(source: ConversationSourceRow): boolean;
  vaultAuthorityGrants(source: ConversationSourceRow, owner: { principalId: string; scopeId: string }, destination?: VaultDestination): string[] | null;
}

const workspaceAuthorities = new WeakMap<DatabaseSync, WorkspaceAuthority>();

export function registerWorkspaceAuthority(db: DatabaseSync, authority: WorkspaceAuthority): void {
  workspaceAuthorities.set(db, authority);
}

export function managedAccess(db:DatabaseSync, id:Identity, target:VaultDestination|undefined, now:number, writing=false) {
  const validate = workspaceAuthorities.get(db)?.validateDirectory;
  const src = managedRecord(db,id.runtimeEpoch,id.conversationId);
  if (src && validate) return directoryAccess(db,id,src,target,now,validate,writing);
}

export function bindDirectory(db:DatabaseSync, owner:{principalId:string;scopeId:string}, projectId:string, revision:number,
  choice:DirectoryChoice, now:number) {
  const id = {...owner,runtimeEpoch:choice.runtimeEpoch,conversationId:choice.conversationId};
  if (!db.isTransaction || managedRecord(db,id.runtimeEpoch,id.conversationId)) throw Error("directory_already_bound");
  const grant = grantDirectory(db,id,projectId,revision,choice,now);
  recordSourceInTx(db,{...id,...grant,sourceType:"managed_directory",sourceId:projectId,
    versionRef:grant.contentDigest,title:"",now});
  if (!managedAccess(db,id,choice.target,now,choice.write)) throw Error("directory_changed");
}

export function ordinaryProject(db: DatabaseSync, fields:string[]) {
  return workspaceAuthorities.get(db)?.ordinaryProject?.(fields) === true;
}

export function recordVaultReference(db: DatabaseSync, auth: VaultReference, path: string): boolean {
  return workspaceAuthorities.get(db)?.recordVaultReference(auth, path) === true;
}

export function vaultModelSourceId(sourceId: string, digest: string, binding: string): string {
  return workspaceModelSourceId(sourceId, digest, binding);
}

export type VaultDestination = { provider: string; modelId: string; baseUrl: string; slotName: string };
type VaultGrant = VaultOwner & VaultDestination & {
  relPath: string; versionId: string; digest: string; purpose: "conversation" | "cognitive";
};

// Keep old grant and confirmation namespaces disjoint. Audit keys never embed private paths.
export function vaultGrantPrefix(p: Omit<VaultGrant, "versionId" | "digest">): string {
  return "vault:v4:" + sha256Hex(JSON.stringify([p.principalId, p.scopeId, p.vaultBinding, p.relPath,
    p.purpose, p.provider, p.modelId, p.baseUrl.replace(/\/+$/, ""), p.slotName])) + "@";
}
export function vaultGrantSourceId(p: VaultGrant): string {
  return vaultGrantPrefix(p) + sha256Hex(JSON.stringify([p.versionId, p.digest]));
}
export function vaultGrantId(db: DatabaseSync, p: VaultGrant): string | undefined {
  if ([p.provider, p.modelId, p.baseUrl, p.slotName].some((field) => !field || field === "*")) return;
  const id = vaultGrantSourceId(p);
  return listDestinationDisclosureGrants(db, p).find((grant) => grant.source_type === "vault_read" && grant.source_id === id &&
    grant.provider === p.provider && grant.model_id === p.modelId && grant.slot_name === p.slotName &&
    grant.base_url === p.baseUrl.replace(/\/+$/, ""))?.grant_id;
}

const sourceRevocationListeners = new WeakMap<DatabaseSync, Set<(owner: { principalId: string; scopeId: string }) => void>>();
const disclosureRevocationListeners = new WeakMap<DatabaseSync, Set<(info: { grantIds: string[]; principalId?: string; sourceType?: string }) => void>>();

export function onSourceReadGrantRevoked(db: DatabaseSync, listener: (owner: { principalId: string; scopeId: string }) => void): () => void {
  let set = sourceRevocationListeners.get(db);
  if (!set) {
    set = new Set();
    sourceRevocationListeners.set(db, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

export function onModelDisclosureGrantRevoked(
  db: DatabaseSync,
  listener: (info: { grantIds: string[]; principalId?: string; sourceType?: string }) => void,
): () => void {
  let set = disclosureRevocationListeners.get(db);
  if (!set) {
    set = new Set();
    disclosureRevocationListeners.set(db, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

export function revokeSourceReadGrant(
  db: DatabaseSync,
  params: { grantId: string; reason: string; now: number },
): boolean {
  const owner = withImmediateTx(db, () => {
    const res = db
      .prepare("UPDATE source_read_grants SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL RETURNING principal_id, scope_id")
      .get(params.now, params.grantId);
    if (res) {
      invalidateDreamingReferences(db, { grantId: params.grantId }, params.now);
      writeAuditEvent(db, {
        entityType: "source_read_grant",
        entityId: params.grantId,
        eventKey: `revoke:${params.grantId}`,
        eventType: "source_read_revoked",
        occurredAt: params.now,
        details: { reason: params.reason },
      });
      return { principalId: String(res.principal_id), scopeId: String(res.scope_id) };
    }
    return undefined;
  });
  if (owner) {
    for (const listener of sourceRevocationListeners.get(db) ?? []) {
      try { listener(owner); } catch { /* notification failure must not break revocation */ }
    }
  }
  return Boolean(owner);
}

export function workspacePathMatchesRule(relativePath: string, rule: string): boolean {
  return rule === relativePath || (rule.endsWith("/") && relativePath.startsWith(rule));
}

export interface SourceReadCheckParams {
  principalId: string;
  scopeId: string;
  sourceType: SourceType;
  resourceId: string;
  operation: string;
  operatorConnectionId?: string;
  ref?: string;
  path?: string;
  scriptId?: string;
  scriptSha256?: string;
}

function matchesSourceReadGrantRow(row: SourceReadGrantRow, params: SourceReadCheckParams): boolean {
  if (row.revoked_at !== null) return false;
  if (row.principal_id !== params.principalId || row.scope_id !== params.scopeId || row.source_type !== params.sourceType) {
    return false;
  }
  const wildcardPrefix = `${params.sourceType}:*`;
  if (row.resource_id !== params.resourceId && row.resource_id !== "*" && row.resource_id !== wildcardPrefix) {
    return false;
  }
  const ops = JSON.parse(row.operations_json) as string[];
  if (!ops.includes(params.operation) && !ops.includes("*")) return false;
  const constraints = JSON.parse(row.constraints_json) as {
    operatorConnectionId?: string;
    allowedRefs?: string[];
    allowedPaths?: string[];
    allowedRelPaths?: string[];
    allowedScriptIds?: string[];
    allowedScriptSha256?: string[];
  };
  if (constraints.operatorConnectionId !== params.operatorConnectionId) return false;
  if (constraints.operatorConnectionId &&
      ((constraints.allowedRefs && !params.ref) || (constraints.allowedPaths && !params.path))) return false;
  if (params.ref && Array.isArray(constraints.allowedRefs)) {
    if (!constraints.allowedRefs.includes(params.ref) && !constraints.allowedRefs.includes("*")) {
      return false;
    }
  }
  if (params.path && Array.isArray(constraints.allowedPaths)) {
    if (!constraints.allowedPaths.includes(params.path) && !constraints.allowedPaths.includes("*")) {
      return false;
    }
  }
  if (params.path && Array.isArray(constraints.allowedRelPaths)) {
    if (!constraints.allowedRelPaths.some((rule) => rule === "*" || workspacePathMatchesRule(params.path!, rule))) {
      return false;
    }
  }
  if (params.scriptId && Array.isArray(constraints.allowedScriptIds)) {
    if (!constraints.allowedScriptIds.includes(params.scriptId) && !constraints.allowedScriptIds.includes("*")) {
      return false;
    }
  }
  if (params.scriptSha256 && Array.isArray(constraints.allowedScriptSha256)) {
    const targetSha = params.scriptSha256.toLowerCase();
    const allowedLower = constraints.allowedScriptSha256.map((s) => s.toLowerCase());
    if (!allowedLower.includes(targetSha)) {
      return false;
    }
  }
  return true;
}

function sourceReadGrantRank(row: SourceReadGrantRow, params: SourceReadCheckParams): [number, number, number, number, number] {
  const resourceRank = row.resource_id === params.resourceId ? 2 : row.resource_id === `${params.sourceType}:*` ? 1 : 0;
  const constraints = JSON.parse(row.constraints_json) as {
    allowedRefs?: string[];
    allowedPaths?: string[];
    allowedRelPaths?: string[];
  };
  let pathRank = 0;
  let prefixLen = 0;
  if (params.path && Array.isArray(constraints.allowedRelPaths)) {
    if (constraints.allowedRelPaths.includes(params.path)) {
      pathRank = 3;
    } else {
      for (const rule of constraints.allowedRelPaths) {
        if (rule.endsWith("/") && params.path.startsWith(rule)) {
          pathRank = Math.max(pathRank, 2);
          prefixLen = Math.max(prefixLen, rule.length);
        } else if (rule === "*") {
          pathRank = Math.max(pathRank, 1);
        }
      }
    }
  } else if (params.path && Array.isArray(constraints.allowedPaths)) {
    pathRank = constraints.allowedPaths.includes(params.path) ? 3 : constraints.allowedPaths.includes("*") ? 1 : 0;
  }
  let refRank = 0;
  if (params.ref && Array.isArray(constraints.allowedRefs)) {
    refRank = constraints.allowedRefs.includes(params.ref) ? 2 : constraints.allowedRefs.includes("*") ? 1 : 0;
  }
  const ops = JSON.parse(row.operations_json) as string[];
  const opRank = ops.includes(params.operation) ? 1 : 0;
  return [resourceRank, pathRank, prefixLen, refRank, opRank];
}

function compareRankDescending(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! !== b[i]!) return b[i]! - a[i]!;
  }
  return 0;
}

function sourceCandidates(db: DatabaseSync, params: SourceReadCheckParams) {
  const wildcardPrefix = `${params.sourceType}:*`;
  return db
    .prepare(
      `SELECT * FROM source_read_grants
        WHERE principal_id = ?
          AND scope_id = ?
          AND source_type = ?
          AND revoked_at IS NULL
          AND (resource_id = ? OR resource_id = '*' OR resource_id = ?)`,
    )
    .all(
      params.principalId,
      params.scopeId,
      params.sourceType,
      params.resourceId,
      wildcardPrefix,
    ) as unknown as SourceReadGrantRow[];
}

function selectSourceReadGrant(
  db: DatabaseSync,
  params: SourceReadCheckParams,
  extraFilter?: (row: SourceReadGrantRow) => boolean,
): { ok: true; grant: SourceReadGrantRow } | { ok: false; code: string; reason: string } {
  const rows = sourceCandidates(db, params);
  const qualified = rows.filter((row) => matchesSourceReadGrantRow(row, params) && (!extraFilter || extraFilter(row)));
  if (qualified.length > 0) {
    qualified.sort((a, b) => {
      const rankDiff = compareRankDescending(sourceReadGrantRank(a, params), sourceReadGrantRank(b, params));
      if (rankDiff !== 0) return rankDiff;
      if (a.created_at !== b.created_at) return a.created_at - b.created_at;
      return a.grant_id.localeCompare(b.grant_id);
    });
    return { ok: true, grant: qualified[0]! };
  }

  return {
    ok: false,
    code: "source_read_denied",
    reason: `No active ${params.sourceType} grant for principal=${params.principalId} scope=${params.scopeId} resource=${params.resourceId} op=${params.operation}${params.ref ? ` ref=${params.ref}` : ""}${params.path ? ` path=${params.path}` : ""}${params.scriptId ? ` scriptId=${params.scriptId}` : ""}`,
  };
}

export function checkSourceReadAuthorized(
  db: DatabaseSync,
  params: SourceReadCheckParams,
): { ok: true; grant: SourceReadGrantRow } | { ok: false; code: string; reason: string } {
  const rows = sourceCandidates(db, params);
  for (const row of rows) {
    if (matchesSourceReadGrantRow(row, params)) {
      return { ok: true, grant: row };
    }
  }

  return {
    ok: false,
    code: "source_read_denied",
    reason: `No active ${params.sourceType} grant for principal=${params.principalId} scope=${params.scopeId} resource=${params.resourceId} op=${params.operation}${params.ref ? ` ref=${params.ref}` : ""}${params.path ? ` path=${params.path}` : ""}${params.scriptId ? ` scriptId=${params.scriptId}` : ""}`,
  };
}

export function revokeModelDisclosureGrant(
  db: DatabaseSync,
  params: { grantId?: string; principalId?: string; sourceType?: string; sourceId?: string; reason: string; now: number },
): number {
  const revokedIds = withImmediateTx(db, () => {
    let rows: Array<{ grant_id: string }>;
    if (params.grantId) {
      rows = db
        .prepare("SELECT grant_id FROM model_disclosure_grants WHERE grant_id = ? AND revoked_at IS NULL")
        .all(params.grantId) as Array<{ grant_id: string }>;
    } else {
      rows = db
        .prepare(
          `SELECT grant_id FROM model_disclosure_grants
            WHERE revoked_at IS NULL
              AND (? IS NULL OR principal_id = ?)
              AND (? IS NULL OR source_type = ?)
              AND (? IS NULL OR source_id = ?)`,
        )
        .all(
          params.principalId ?? null,
          params.principalId ?? null,
          params.sourceType ?? null,
          params.sourceType ?? null,
          params.sourceId ?? null,
          params.sourceId ?? null,
        ) as Array<{ grant_id: string }>;
    }
    const ids: string[] = [];
    for (const r of rows) {
      const ch = db
        .prepare("UPDATE model_disclosure_grants SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL")
        .run(params.now, r.grant_id);
      if (Number(ch.changes) === 1) {
        ids.push(r.grant_id);
        writeAuditEvent(db, {
          entityType: "model_disclosure_grant",
          entityId: r.grant_id,
          eventKey: `revoke:${r.grant_id}`,
          eventType: "model_disclosure_revoked",
          occurredAt: params.now,
          details: { reason: params.reason },
        });
      }
    }
    return ids;
  });
  if (revokedIds.length > 0) {
    for (const listener of disclosureRevocationListeners.get(db) ?? []) {
      try {
        listener({ grantIds: revokedIds, principalId: params.principalId, sourceType: params.sourceType });
      } catch { /* notification failure must not break revocation */ }
    }
  }
  return revokedIds.length;
}

export function recordConversationSource(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationId: string;
    principalId: string;
    sourceType: string;
    sourceId: string;
    versionRef: string;
    title: string;
    contentDigest: string;
    metadata?: Record<string, unknown>;
    parentSourceIds?: string[];
    now: number;
  },
): ConversationSourceRow {
  return withImmediateTx(db, () => recordSourceInTx(db,params));
}

function recordSourceInTx(db:DatabaseSync, params:Parameters<typeof recordConversationSource>[1]) {
    const existing = db
      .prepare(
        `SELECT * FROM conversation_sources
          WHERE runtime_epoch = ? AND conversation_id = ? AND source_type = ? AND source_id = ? AND version_ref = ?`,
      )
      .get(
        params.runtimeEpoch,
        params.conversationId,
        params.sourceType,
        params.sourceId,
        params.versionRef,
      ) as ConversationSourceRow | undefined;
    if (existing) return existing;

    const recordId = mintId("src");
    db.prepare(
      `INSERT INTO conversation_sources(
         record_id, runtime_epoch, conversation_id, principal_id,
         source_type, source_id, version_ref, title, content_digest,
         metadata_json, parent_source_ids_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      recordId,
      params.runtimeEpoch,
      params.conversationId,
      params.principalId,
      params.sourceType,
      params.sourceId,
      params.versionRef,
      params.title,
      params.contentDigest,
      JSON.stringify(params.metadata ?? {}),
      JSON.stringify(params.parentSourceIds ?? []),
      params.now,
    );
    return db
      .prepare("SELECT * FROM conversation_sources WHERE record_id = ?")
      .get(recordId) as unknown as ConversationSourceRow;
}

export function listConversationSources(
  db: DatabaseSync,
  runtimeEpoch: string,
  conversationId: string,
): ConversationSourceRow[] {
  return db
    .prepare(
      `SELECT * FROM conversation_sources
        WHERE runtime_epoch = ? AND conversation_id = ?
        ORDER BY created_at ASC`,
    )
    .all(runtimeEpoch, conversationId) as unknown as ConversationSourceRow[];
}

export function inheritConversationSources(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    fromConversationId: string;
    toConversationId: string;
    principalId: string;
    now: number;
  },
): number {
  const sources = listConversationSources(db, params.runtimeEpoch, params.fromConversationId);
  let count = 0;
  for (const s of sources) {
    recordConversationSource(db, {
      runtimeEpoch: params.runtimeEpoch,
      conversationId: params.toConversationId,
      principalId: params.principalId,
      sourceType: s.source_type,
      sourceId: s.source_id,
      versionRef: s.version_ref,
      title: s.title,
      contentDigest: s.content_digest,
      metadata: JSON.parse(s.metadata_json) as Record<string, unknown>,
      parentSourceIds: [...(JSON.parse(s.parent_source_ids_json) as string[]), s.record_id],
      now: params.now,
    });
    count++;
  }
  return count;
}

export type MemorySourceVersion = { noteId: string; version: number; digest: string; grantId: string };
export type MemorySourceScope = { principalId: string; scopeId: string; domain: string; now: number };

// These events share the existing governance journal so source changes and their
// consequences commit together without extending either database schema.
export function markDreamingSuggestionInvalid(db: DatabaseSync, id: string, now: number): void {
  if (!writeAuditEvent(db, { entityType: "dreaming_suggestion", entityId: id, eventKey: "INVALIDATED",
    eventType: "INVALIDATED", occurredAt: now, details: {} })) return;
  const noteId = db.prepare(`
    SELECT json_extract(details_json, '$.noteId') AS noteId FROM audit_events
      WHERE entity_type = 'dreaming_suggestion' AND entity_id = ? AND event_key = 'DECIDED'
  `).get(id)?.noteId;
  // Archiving returns the original note's id. Invalidation may tombstone
  // only the derived output created for this particular suggestion.
  if (noteId !== "dream:" + id) return;
  db.prepare("UPDATE memory_notes SET deleted_at = COALESCE(deleted_at, ?) WHERE note_id = ?").run(now, noteId);
  db.prepare("DELETE FROM memory_notes_fts WHERE note_id = ?").run(noteId);
  db.prepare("INSERT OR IGNORE INTO memory_tombstones(note_id, deleted_at, reason) VALUES (?, ?, 'dreaming_source_invalidated')")
    .run(noteId, now);
  writeAuditEvent(db, { entityType: "dreaming_output", entityId: noteId, eventKey: "INVALIDATED",
    eventType: "dreaming_output_invalidated", occurredAt: now, details: { suggestionId: id } });
}

export function invalidateDreamingReferences(db: DatabaseSync, source: { grantId: string } | { noteId: string }, now: number): void {
  const [field, value] = "grantId" in source ? ["$.grantId", source.grantId] : ["$.noteId", source.noteId];
  const affected = db.prepare(`
    SELECT entity_id FROM audit_events a WHERE a.entity_type = 'dreaming_suggestion' AND a.event_key = 'PROPOSED'
      AND EXISTS (SELECT 1 FROM json_each(a.details_json, '$.sources') s WHERE json_extract(s.value, ?) = ?)
      AND NOT EXISTS (SELECT 1 FROM audit_events b
        WHERE b.entity_type = a.entity_type AND b.entity_id = a.entity_id AND b.event_key = 'INVALIDATED')
  `).all(field, value);
  for (const item of affected) markDreamingSuggestionInvalid(db, String(item.entity_id), now);
}

export function memorySourceVersionIsCurrent(db: DatabaseSync, scope: MemorySourceScope, source: MemorySourceVersion): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM memory_notes n JOIN source_read_grants g ON g.grant_id = ?
    WHERE n.note_id = ? AND n.principal_id = ? AND n.scope_id = ? AND n.domain = ?
      AND n.version = ? AND n.content_digest = ? AND n.quarantined = 0 AND n.deleted_at IS NULL
      AND (n.expires_at IS NULL OR n.expires_at > ?)
      AND NOT EXISTS (SELECT 1 FROM memory_tombstones t WHERE t.note_id = n.note_id)
      AND g.principal_id = n.principal_id AND g.scope_id = n.scope_id AND g.source_type = 'memory'
      AND g.revoked_at IS NULL AND g.resource_id IN ('*', 'memory:*', 'memory:' || n.domain)
      AND json_extract(g.constraints_json, '$.operatorConnectionId') IS NULL
      AND EXISTS (SELECT 1 FROM json_each(g.operations_json) WHERE value IN ('read', '*'))
  `).get(source.grantId, source.noteId, scope.principalId, scope.scopeId, scope.domain, source.version, source.digest, scope.now));
}

export function memoryDerivationIsCurrent(db: DatabaseSync, scope: MemorySourceScope, noteId: string): boolean {
  if (!noteId.startsWith("dream:")) return true;
  const row = db.prepare(`
    SELECT details_json, EXISTS (
      SELECT 1 FROM audit_events i WHERE i.entity_type = 'dreaming_output' AND i.entity_id = a.entity_id AND i.event_key = 'INVALIDATED'
    ) AS invalidated
    FROM audit_events a WHERE entity_type = 'dreaming_output' AND entity_id = ? AND event_key = 'sources'
  `).get(noteId);
  if (!row || row.invalidated) return false;
  const provenance = JSON.parse(String(row.details_json)) as Omit<MemorySourceScope, "now"> & { sources: MemorySourceVersion[] };
  return provenance.principalId === scope.principalId && provenance.scopeId === scope.scopeId &&
    provenance.domain === scope.domain && provenance.sources.every((source) => memorySourceVersionIsCurrent(db, scope, source));
}

export interface SourceReadGrantEvidence {
  recordId: string;
  readGrantId: string;
}

export interface SourceAuthorityEvidence {
  recordId: string;
  sourceType: string;
  readChain: SourceReadGrantEvidence[];
  disclosureGrantId?: string;
  vaultGrantIds?: string[];
  vaultBinding?: string;
  vaultVersionId?: string;
  choiceId?: string;
  projectRecordId?: string;
  projectNonce?: string;
  projectId?: string;
  projectLinkId?: string;
  projectScopeEpoch?: number;
  workerTaskId?: string;
}

function readCheckParamsForRecordedSource(
  db: DatabaseSync,
  src: ConversationSourceRow,
  principalId: string,
  scopeId: string,
  now: number,
):
  | { kind: "grant"; params: SourceReadCheckParams; workspaceRoot?: string; checkLegacy?: boolean }
  | { kind: "none" }
  | { kind: "denied"; reason: string } {
  const meta = JSON.parse(src.metadata_json || "{}") as Record<string, unknown>;
  if (src.source_type === "memory") {
    const noteId = src.source_id.startsWith("memory:") ? src.source_id.slice("memory:".length) : null;
    const note = noteId ? db.prepare(`
      SELECT domain FROM memory_notes AS n
       WHERE n.note_id = ? AND n.principal_id = ? AND n.scope_id = ?
         AND n.deleted_at IS NULL AND n.quarantined = 0
         AND (n.expires_at IS NULL OR n.expires_at > ?)
         AND 'v' || n.version = ? AND n.content_digest = ?
         AND NOT EXISTS (SELECT 1 FROM memory_tombstones WHERE note_id = n.note_id)
    `).get(
      noteId, principalId, scopeId, now, src.version_ref, src.content_digest,
    ) as { domain: string } | undefined : undefined;
    const legacyGrantOnly = !note && noteId && !requiresStoredMemorySources(db) && !db.prepare(`
      SELECT 1 FROM memory_notes WHERE note_id = ?
      UNION ALL SELECT 1 FROM memory_tombstones WHERE note_id = ?
      LIMIT 1
    `).get(noteId, noteId);
    if ((!note && !legacyGrantOnly) || src.principal_id !== principalId ||
        (note && ((meta["domain"] !== undefined && meta["domain"] !== note.domain) ||
          !memoryDerivationIsCurrent(db, { principalId, scopeId, domain: note.domain, now }, noteId!)))) {
      return { kind: "denied", reason: "Recorded memory version is unavailable." };
    }
    const domain = note?.domain ?? (typeof meta["domain"] === "string" ? meta["domain"] : "");
    const resourceId = domain ? `memory:${domain}` : src.source_id;
    return { kind: "grant", params: { principalId, scopeId, sourceType: "memory", resourceId, operation: "read" } };
  }
  if (src.source_type === "imap") {
    let mailbox = typeof meta["mailbox"] === "string" ? meta["mailbox"] : "";
    if (!mailbox) {
      const m = /^imap:([^:]+)/.exec(src.source_id);
      mailbox = m ? m[1]! : "";
    }
    const resourceId = mailbox ? `imap:${mailbox}` : src.source_id;
    return {
      kind: "grant",
      params: {
        principalId,
        scopeId,
        sourceType: "imap",
        resourceId,
        operation: "read",
        operatorConnectionId: typeof meta["operatorConnectionId"] === "string" ? meta["operatorConnectionId"] : undefined,
      },
    };
  }
  if (src.source_type === "github_mcp") {
    const repoId = typeof meta["repoId"] === "string" ? meta["repoId"] : "";
    const ref = typeof meta["ref"] === "string" ? meta["ref"] : undefined;
    const filePath = typeof meta["path"] === "string" ? meta["path"] : undefined;
    const resourceId = repoId ? `github:${repoId}` : src.source_id;
    return {
      kind: "grant",
      params: {
        principalId,
        scopeId,
        sourceType: "github_mcp",
        resourceId,
        operation: "read_file",
        ref,
        path: filePath,
        operatorConnectionId: typeof meta["operatorConnectionId"] === "string" ? meta["operatorConnectionId"] : undefined,
      },
    };
  }
  if (src.source_type === "workspace_file" || src.source_type === "workspace_read") {
    const relPath = src.source_id.startsWith("workspace:") ? src.source_id.slice("workspace:".length) : src.title;
    return {
      kind: "grant",
      params: {
        principalId,
        scopeId,
        sourceType: src.source_type === "workspace_read" ? "workspace" : "workspace_write",
        resourceId: "workspace",
        operation: src.source_type === "workspace_read" ? "read" : "write",
        path: relPath,
      },
      workspaceRoot: typeof meta["operatorWorkspaceRoot"] === "string" ? meta["operatorWorkspaceRoot"] : undefined,
      checkLegacy: src.source_type === "workspace_read",
    };
  }
  return { kind: "none" };
}

function collectRecordedSourceReadAuthority(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    source: ConversationSourceRow;
    visited?: Set<string>;
    vaultDestination?: VaultDestination;
    destinationConversation?: string;
    now?: number;
    readChain?: SourceReadGrantEvidence[];
    pinnedChoice?: string;
    captureSpecial?: Omit<SourceAuthorityEvidence,"recordId"|"sourceType"|"readChain">;
  },
): { ok: true } | { ok: false; code: "source_read_revoked"; blockedSource: { sourceType: string; sourceId: string; title: string }; reason: string } {
  const visited = params.visited ?? new Set<string>();
  if (visited.has(params.source.record_id)) {
    return { ok: true };
  }
  visited.add(params.source.record_id);

  const src = params.source;
  const now = params.now ?? Date.now();
  if (isManagedSource(src.source_type)) {
    const access = managedAccess(db,{principalId:params.principalId,scopeId:params.scopeId,
      conversationId:src.conversation_id,runtimeEpoch:src.runtime_epoch},params.vaultDestination,now);
    const parent = managedRecord(db,src.runtime_epoch,src.conversation_id);
    let validFile = false;
    if (access && parent) {
      if (src.source_type==="managed_directory") validFile = src.record_id===parent.record_id;
      else if (src.parent_source_ids_json===JSON.stringify([parent.record_id])) {
        const {local,binding,version} = access.pin;
        if (local && src.source_type==="native_file") validFile = access.pin.future;
        else if (local && src.source_type==="local_test" && local.result) {
          const target = params.vaultDestination;
          validFile = !target || !!selectChoice(db,{principalId:params.principalId,scopeId:params.scopeId,
            projectId:parent.source_id,binding,version,operation:"result",target,ordinary:true,now},
            {grantId:local.result,version})?.disclosureId;
        } else if (!local) validFile = !!workspaceAuthorities.get(db)?.validateManagedFile?.(access.root,parent.content_digest,src);
      }
    }
    if (!validFile || !access || (params.destinationConversation && params.destinationConversation!==src.conversation_id) ||
        (params.pinnedChoice && params.pinnedChoice!==access.pin.disclose)) {
      return {ok:false,code:"source_read_revoked",blockedSource:{sourceType:src.source_type,sourceId:"",title:""},
        reason:"Managed directory no longer authorized."};
    }
    if (params.captureSpecial && access.disclosureId) {
      params.captureSpecial.choiceId = access.pin.disclose;
      params.captureSpecial.disclosureGrantId = access.disclosureId;
    }
    return {ok:true};
  }
  if (src.source_type === "project_context") {
    const consent = (!params.destinationConversation || params.destinationConversation === src.conversation_id)
      ? liveProject(db, src, params, params.vaultDestination, now, params.pinnedChoice)
      : undefined;
    if (consent) {
      if (params.captureSpecial) {
        if (consent.choiceId) {
          params.captureSpecial.choiceId = consent.choiceId;
          params.captureSpecial.disclosureGrantId = consent.disclosureId;
        }
        params.captureSpecial.projectRecordId = consent.recordId;
        params.captureSpecial.projectNonce = consent.nonce;
        params.captureSpecial.projectId = consent.projectId;
        params.captureSpecial.projectLinkId = consent.linkId;
        params.captureSpecial.projectScopeEpoch = consent.scopeEpoch;
      }
      return { ok: true };
    }
    return {
      ok: false,
      code: "source_read_revoked",
      blockedSource: { sourceType: src.source_type, sourceId: "", title: "" },
      reason: "Project context authority unavailable.",
    };
  }

  const meta = JSON.parse(src.metadata_json || "{}") as Record<string, unknown>;
  if (src.source_type === "worker_output") {
    const taskId = /^worker:(\d+)$/.exec(src.source_id)?.[1];
    const origin = typeof meta["parentConversationId"] === "string" ? meta["parentConversationId"] : src.conversation_id;
    const live = taskId && typeof meta["childConversationId"] === "string" && db.prepare(`
      SELECT 1 FROM background_worker_bindings WHERE runtime_epoch = ? AND task_id = ?
        AND parent_conversation_id = ? AND child_conversation_id = ? AND principal_id = ? AND scope_id = ?
        AND cancelled_at IS NULL AND status IN ('REPORT_READY','COMPLETED')
    `).get(src.runtime_epoch, taskId, origin, meta["childConversationId"], params.principalId, params.scopeId);
    if (!live) {
      return {
        ok: false,
        code: "source_read_revoked",
        blockedSource: { sourceType: src.source_type, sourceId: src.source_id, title: src.title },
        reason: "Worker output authority is unavailable.",
      };
    }
    if (params.captureSpecial && taskId) {
      params.captureSpecial.workerTaskId = taskId;
    }
  } else if (src.source_type === "vault_read") {
    const grants = workspaceAuthorities.get(db)?.vaultAuthorityGrants(src, params, params.vaultDestination);
    if (!grants) {
      return {
        ok: false,
        code: "source_read_revoked",
        blockedSource: { sourceType: src.source_type, sourceId: "", title: "" },
        reason: "Vault authority is unavailable for this source.",
      };
    }
    if (params.captureSpecial) {
      params.captureSpecial.vaultGrantIds = grants;
      if (typeof meta["vaultBinding"] === "string") params.captureSpecial.vaultBinding = meta["vaultBinding"];
      params.captureSpecial.vaultVersionId = src.version_ref;
    }
  } else {
    const spec = readCheckParamsForRecordedSource(db, src, params.principalId, params.scopeId, now);
    if (spec.kind === "denied") {
      return {
        ok: false,
        code: "source_read_revoked",
        blockedSource: { sourceType: src.source_type, sourceId: src.source_id, title: src.title },
        reason: spec.reason,
      };
    }
    if (spec.kind === "grant") {
      const extraFilter = spec.checkLegacy
        ? (row: SourceReadGrantRow) => {
            const boundRoot = (JSON.parse(row.constraints_json) as { operatorWorkspaceRoot?: string }).operatorWorkspaceRoot;
            return boundRoot === spec.workspaceRoot;
          }
        : undefined;
      if (spec.checkLegacy && workspaceAuthorities.get(db)?.canReadLegacy(src) === false) {
        return {
          ok: false,
          code: "source_read_revoked",
          blockedSource: { sourceType: src.source_type, sourceId: src.source_id, title: src.title },
          reason: "Workspace source grant or root binding no longer matches.",
        };
      }
      const chk = selectSourceReadGrant(db, spec.params, extraFilter);
      if (!chk.ok) {
        return {
          ok: false,
          code: "source_read_revoked",
          blockedSource: { sourceType: src.source_type, sourceId: src.source_id, title: src.title },
          reason: spec.checkLegacy
            ? "Workspace source grant or root binding no longer matches."
            : `Source read grant revoked or missing for ${src.source_type} (${spec.params.resourceId}): ${chk.reason}`,
        };
      }
      params.readChain?.push({ recordId: src.record_id, readGrantId: chk.grant.grant_id });
    }
  }

  // Recursively verify ALL parent sources!
  const parentIds = JSON.parse(src.parent_source_ids_json || "[]") as string[];
  for (const pid of parentIds) {
    const parentRow = db
      .prepare("SELECT * FROM conversation_sources WHERE record_id = ?")
      .get(pid) as ConversationSourceRow | undefined;
    if (!parentRow) {
      return {
        ok: false,
        code: "source_read_revoked",
        blockedSource: { sourceType: src.source_type, sourceId: src.source_id, title: src.title },
        reason: "Recorded parent source is unavailable.",
      };
    }
    const parentCheck = collectRecordedSourceReadAuthority(db, {
      principalId: params.principalId,
      scopeId: params.scopeId,
      source: parentRow,
      visited,
      vaultDestination: params.vaultDestination,
      destinationConversation: params.destinationConversation ?? src.conversation_id,
      now,
      readChain: params.readChain,
    });
    if (!parentCheck.ok) {
      return parentCheck;
    }
  }

  return { ok: true };
}

/**
 * W2-S2: Verifies that a recorded conversation_sources row (and recursively all its parent sources)
 * STILL holds an active, non-revoked source_read_grant in the governance DB.
 */
export function checkRecordedSourceReadStillAuthorized(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    source: ConversationSourceRow;
    visited?: Set<string>;
    vaultDestination?: VaultDestination;
    destinationConversation?: string;
    now?: number;
  },
): { ok: true } | { ok: false; code: "source_read_revoked"; blockedSource: { sourceType: string; sourceId: string; title: string }; reason: string } {
  return collectRecordedSourceReadAuthority(db, params);
}

export function verifyAllConversationSourcesReadAuthorized(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationIds: string[];
    principalId: string;
    scopeId: string;
    now?: number;
  },
): { ok: true; checkedSources: number } | { ok: false; code: "source_read_revoked"; blockedSource: { sourceType: string; sourceId: string; title: string }; reason: string } {
  const seen = new Set<string>();
  let checked = 0;
  for (const cid of params.conversationIds) {
    const sources = listConversationSources(db, params.runtimeEpoch, cid);
    for (const src of sources) {
      if (seen.has(src.record_id)) continue;
      seen.add(src.record_id);
      checked++;
      const res = checkRecordedSourceReadStillAuthorized(db, {
        principalId: params.principalId,
        scopeId: params.scopeId,
        source: src,
        now: params.now,
      });
      if (!res.ok) return res;
    }
  }
  return { ok: true, checkedSources: checked };
}

export function persistWorkerExecutionRoot(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    workerConversationId: string;
    parentConversationId: string;
    executionRootTaskId: string;
    now: number;
  },
): void {
  withImmediateTx(db, () => {
    db.prepare(
      `INSERT OR IGNORE INTO worker_execution_roots(
         runtime_epoch, worker_conversation_id, parent_conversation_id, execution_root_task_id, created_at
       ) VALUES (?, ?, ?, ?, ?)`,
    ).run(
      params.runtimeEpoch,
      params.workerConversationId,
      params.parentConversationId,
      params.executionRootTaskId,
      params.now,
    );
  });
}

export function getWorkerExecutionRoot(
  db: DatabaseSync,
  runtimeEpoch: string,
  workerConversationId: string,
): { parent_conversation_id: string; execution_root_task_id: string } | undefined {
  return db
    .prepare(
      `SELECT parent_conversation_id, execution_root_task_id
         FROM worker_execution_roots
        WHERE runtime_epoch = ? AND worker_conversation_id = ?`,
    )
    .get(runtimeEpoch, workerConversationId) as
    | { parent_conversation_id: string; execution_root_task_id: string }
    | undefined;
}

export function listWorkerExecutionRoots(
  db: DatabaseSync,
  runtimeEpoch: string,
): Array<{ worker_conversation_id: string; parent_conversation_id: string; execution_root_task_id: string }> {
  return db
    .prepare(
      `SELECT worker_conversation_id, parent_conversation_id, execution_root_task_id
         FROM worker_execution_roots
        WHERE runtime_epoch = ?`,
    )
    .all(runtimeEpoch) as Array<{
    worker_conversation_id: string;
    parent_conversation_id: string;
    execution_root_task_id: string;
  }>;
}

/**
 * W2-S2 / W2-S3: Collects the conversation itself and any co-owned parent/worker conversations sharing
 * the same durable budget owner_task_id OR worker_execution_roots lineage for the runtime epoch.
 */
export function findRelatedConversationIdsByOwnerTask(
  db: DatabaseSync,
  runtimeEpoch: string,
  conversationId: string,
): string[] {
  const related = new Set<string>([conversationId]);
  const ownerRow = db
    .prepare(
      `SELECT owner_task_id FROM budget_task_bindings
        WHERE runtime_epoch = ? AND binding_kind = 'CONVERSATION' AND binding_key = ?
        LIMIT 1`,
    )
    .get(runtimeEpoch, conversationId) as { owner_task_id: string } | undefined;
  if (ownerRow?.owner_task_id) {
    const peerRows = db
      .prepare(
        `SELECT DISTINCT conversation_id FROM budget_task_bindings
          WHERE runtime_epoch = ? AND owner_task_id = ?`,
      )
      .all(runtimeEpoch, ownerRow.owner_task_id) as Array<{ conversation_id: string }>;
    for (const r of peerRows) {
      if (r.conversation_id) related.add(r.conversation_id);
    }
  }
  const lineageRows = db
    .prepare(
      `SELECT worker_conversation_id, parent_conversation_id FROM worker_execution_roots
        WHERE runtime_epoch = ? AND (worker_conversation_id = ? OR parent_conversation_id = ?)`,
    )
    .all(runtimeEpoch, conversationId, conversationId) as Array<{
    worker_conversation_id: string;
    parent_conversation_id: string;
  }>;
  for (const r of lineageRows) {
    if (r.worker_conversation_id) related.add(r.worker_conversation_id);
    if (r.parent_conversation_id) related.add(r.parent_conversation_id);
  }
  return [...related];
}

/**
 * W2-S2: Verifies that every recorded source across a conversation AND its co-owned
 * parent/worker conversations STILL holds an active source_read_grant.
 */
export function verifyProposalSourcesReadAuthorized(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationId: string;
    principalId: string;
    scopeId: string;
  },
): { ok: true; checkedSources: number } | { ok: false; code: "source_read_revoked"; blockedSource: { sourceType: string; sourceId: string; title: string }; reason: string } {
  const convIds = findRelatedConversationIdsByOwnerTask(db, params.runtimeEpoch, params.conversationId);
  return verifyAllConversationSourcesReadAuthorized(db, {
    runtimeEpoch: params.runtimeEpoch,
    conversationIds: convIds,
    principalId: params.principalId,
    scopeId: params.scopeId,
  });
}

/**
 * W2-S3: Enumerates explicit authorized workspace relative paths (excluding wildcard "*")
 * from active, non-revoked workspace_write grants for (principalId, scopeId).
 */
export function listAuthorizedWorkspaceRelPaths(
  db: DatabaseSync,
  params: { principalId: string; scopeId: string },
): string[] {
  const rows = db
    .prepare(
      `SELECT operations_json, constraints_json FROM source_read_grants
        WHERE principal_id = ?
          AND scope_id = ?
          AND source_type = 'workspace_write'
          AND revoked_at IS NULL
          AND (resource_id = 'workspace' OR resource_id = 'workspace_write:*' OR resource_id = '*')`,
    )
    .all(params.principalId, params.scopeId) as Array<{ operations_json: string; constraints_json: string }>;

  const out = new Set<string>();
  for (const row of rows) {
    const ops = JSON.parse(row.operations_json || "[]") as string[];
    if (!ops.includes("write") && !ops.includes("*")) continue;
    const constraints = JSON.parse(row.constraints_json || "{}") as { allowedRelPaths?: unknown };
    if (Array.isArray(constraints.allowedRelPaths)) {
      for (const p of constraints.allowedRelPaths) {
        if (typeof p === "string" && p.trim().length > 0 && p.trim() !== "*") {
          out.add(p.trim());
        }
      }
    }
  }
  return [...out];
}

export function getSourceReadRevocationWatermark(
  db: DatabaseSync,
  principalId: string,
  scopeId: string,
): string {
  const row = db
    .prepare(
      `SELECT count(*) AS revoked_count, COALESCE(MAX(revoked_at), 0) AS max_revoked_at
         FROM source_read_grants
        WHERE principal_id = ? AND scope_id = ? AND revoked_at IS NOT NULL`,
    )
    .get(principalId, scopeId) as { revoked_count: number; max_revoked_at: number };
  return `${row.revoked_count}:${row.max_revoked_at}`;
}

/**
 * Verifies that EVERY provenance source attached to a conversation (and any derived artifact / parent source)
 * STILL holds BOTH:
 * 1. An active, non-revoked source_read_grant (W2-S2: live read revocation blocks generation/delegation/compaction/retry!)
 * 2. An active, non-revoked model_disclosure_grant for the exact target destination (provider, modelId, baseUrl, slotName).
 */
export function workspaceModelSourceId(sourceId: string, digest: string, root?: string): string {
  return `${sourceId}@${root ? sha256Hex(JSON.stringify([root, digest])) : digest}`;
}

export function memoryModelSourceId(noteId: string, version: number | string): string {
  return `memory:${noteId}@${typeof version === "number" ? `v${version}` : version}`;
}

export function listDestinationDisclosureGrants(
  db: DatabaseSync,
  params: { principalId: string; scopeId: string; provider: string; modelId: string; baseUrl: string; slotName: string },
): ModelDisclosureGrantRow[] {
  return db.prepare(
    `SELECT * FROM model_disclosure_grants
      WHERE principal_id = ? AND scope_id = ? AND revoked_at IS NULL
        AND (provider = ? OR provider = '*') AND (model_id = ? OR model_id = '*')
        AND (base_url = ? OR base_url = '*') AND (slot_name = ? OR slot_name = '*')`,
  ).all(params.principalId, params.scopeId, params.provider, params.modelId,
    params.baseUrl.replace(/\/+$/, ""), params.slotName) as unknown as ModelDisclosureGrantRow[];
}

export function matchesMemoryDisclosureGrant(
  grant: ModelDisclosureGrantRow,
  sourceId: string,
  versionRef: string,
): boolean {
  return (grant.source_type === "memory" || grant.source_type === "*") &&
    (grant.source_id === sourceId || grant.source_id === `${sourceId}@${versionRef}` || grant.source_id === "*");
}

export function matchesPersonaDisclosureGrant(
  grant: ModelDisclosureGrantRow,
  sourceId: string,
  destination: { provider: string; modelId: string; baseUrl: string },
): boolean {
  return grant.source_type === "persona" && grant.source_id === sourceId &&
    grant.provider === destination.provider && grant.model_id === destination.modelId &&
    grant.base_url === destination.baseUrl.replace(/\/+$/, "");
}

export function matchesWorkspaceDisclosureGrant(
  grant: ModelDisclosureGrantRow,
  sourceId: string,
  digest: string,
  root?: string,
): boolean {
  return (grant.source_type === "workspace_read" || grant.source_type === "*") &&
    (grant.source_id === "*" || grant.source_id === sourceId ||
      (grant.source_type === "workspace_read" && grant.source_id === workspaceModelSourceId(sourceId, digest, root)));
}

// Rebuild only the bounded current projection. A source identifies a specific
// project link and fact generation, never a reusable prompt or permission.
function persistentProject(db:DatabaseSync, id:Identity, now:number, target?:VaultDestination, pinned?:string) {
  if (!hasInteractiveConversation(db,id) || getWorkerExecutionRoot(db,id.runtimeEpoch,id.conversationId)) return;
  const row = db.prepare(`SELECT p.project_id,p.name,p.goal,s.link_id,sc.scope_epoch FROM projects p
    JOIN project_sources s USING(project_id) JOIN scopes sc USING(scope_id)
    WHERE p.principal_id=? AND p.scope_id=? AND p.status='active' AND p.vault_binding IS NULL
      AND s.kind='conversation' AND s.runtime_epoch=? AND s.source_id=?
      AND s.entry_id IS NULL AND s.detached_at IS NULL`)
    .get(id.principalId,id.scopeId,id.runtimeEpoch,id.conversationId);
  if (!row) return;
  const projectId = String(row.project_id), linkId = String(row.link_id);
  const data = projectContext({projectId,name:String(row.name),goal:String(row.goal),entries:projectEntries(db,projectId).entries});
  const payload = boundedProject(data, fields => ordinaryProject(db,fields));
  if (!payload) return;
  const version = projectVersion(db,projectId,data);
  const choice = selectChoice(db,{...id,projectId,operation:"background",target,version,ordinary:true,now},pinned ? {grantId:pinned,version} : undefined);
  if (!choice?.destination || !choice.disclosureId) return;
  return {...id,projectId,linkId,scopeEpoch:Number(row.scope_epoch),payload,destination:choice.destination,
    nonce:"v26:"+sha256Hex(canonicalJson([version,linkId])),choiceId:choice.grantId,disclosureId:choice.disclosureId};
}

// Internal admission only. No console action, fallback grant or transcript upgrade.
export function bindProjectChoice(db:DatabaseSync, id:Identity, target:VaultDestination, now:number,
  expected?:{projectId:string;linkId:string}): ConversationSourceRow | undefined {
  if (!db.isTransaction) return withImmediateTx(db,()=>bindProjectChoice(db,id,target,now,expected));
  if (target.slotName!=="router" || projectRecord(db,id.runtimeEpoch,id.conversationId)) return;
  const c = persistentProject(db,id,now,target);
  if (!c || (expected && (expected.projectId!==c.projectId || expected.linkId!==c.linkId))) return;
  return recordSourceInTx(db,{...id,sourceType:"project_context",sourceId:c.projectId,
    versionRef:c.nonce,contentDigest:sha256Hex(c.payload),title:"",now});
}

export function liveProject(db:DatabaseSync, source:ConversationSourceRow, owner:{principalId:string;scopeId:string},
  target?:VaultDestination, now=Date.now(), pinned?:string): Omit<Consent,"current"> | undefined {
  if (source.version_ref.startsWith("v26:")) {
    try {
      const grant = persistentProject(db,{principalId:owner.principalId,scopeId:owner.scopeId,
        runtimeEpoch:source.runtime_epoch,conversationId:source.conversation_id},now,target,pinned);
      if (grant && grant.projectId===source.source_id && grant.principalId===source.principal_id &&
          grant.nonce===source.version_ref && sha256Hex(grant.payload)===source.content_digest &&
          source.parent_source_ids_json==="[]") return {...grant,recordId:source.record_id};
    } catch { /* corrupt or unavailable evidence */ }
    return;
  }
  return temporaryProject(db,source,owner,target);
}

export function projectToolAllowed(db:DatabaseSync,runtimeEpoch:string,conversationId:string,
  owner:{principalId:string;scopeId:string},now=Date.now()) {
  const source = projectRecord(db,runtimeEpoch,conversationId);
  if (!source) return true;
  const consent = liveProject(db,source,owner,undefined,now);
  return !!consent && checkConversationModelDisclosure(db,{
    ...owner,runtimeEpoch,conversationId,...consent.destination,now,
  }).ok;
}

function matchesDisclosureGrantForRecordedSource(
  db: DatabaseSync,
  g: ModelDisclosureGrantRow,
  src: ConversationSourceRow,
  params: { principalId: string; scopeId: string; provider: string; modelId: string; baseUrl: string; slotName: string },
): boolean {
  const normalizedUrl = params.baseUrl.replace(/\/+$/, "");
  if (
    g.revoked_at !== null ||
    g.principal_id !== params.principalId ||
    g.scope_id !== params.scopeId ||
    (g.provider !== params.provider && g.provider !== "*") ||
    (g.model_id !== params.modelId && g.model_id !== "*") ||
    (g.base_url !== normalizedUrl && g.base_url !== "*") ||
    (g.slot_name !== params.slotName && g.slot_name !== "*")
  ) {
    return false;
  }
  const { operatorConnectionId: connectionId, operatorWorkspaceRoot } = JSON.parse(src.metadata_json) as {
    operatorConnectionId?: string;
    operatorWorkspaceRoot?: string;
  };
  if (connectionId) {
    return g.source_type === src.source_type && g.source_id === `operator-connection:${connectionId}` &&
      g.provider === params.provider && g.model_id === params.modelId && g.base_url === normalizedUrl;
  }
  if (src.source_type === "memory") {
    if (!matchesMemoryDisclosureGrant(g, src.source_id, src.version_ref)) return false;
    if (g.source_id !== `${src.source_id}@${src.version_ref}`) return true;
    // Web consent applies to the current revision. An edit must not leave
    // older conversations able to disclose a superseded revision.
    return Boolean(db.prepare(`
      SELECT 1 FROM memory_notes WHERE note_id = ? AND principal_id = ?
        AND scope_id = ? AND 'v' || version = ? AND content_digest = ? AND deleted_at IS NULL
    `).get(src.source_id.slice("memory:".length), params.principalId, params.scopeId, src.version_ref, src.content_digest));
  }
  if (src.source_type === "workspace_read") {
    return matchesWorkspaceDisclosureGrant(g, src.source_id, src.content_digest, operatorWorkspaceRoot);
  }
  if (src.source_type === "persona") return matchesPersonaDisclosureGrant(g, src.source_id, params);
  return (g.source_type === src.source_type || g.source_type === "*") &&
    (g.source_id === src.source_id || g.source_id === "*");
}

function disclosureGrantRank(
  g: ModelDisclosureGrantRow,
  src: ConversationSourceRow,
  params: { provider: string; modelId: string; baseUrl: string; slotName: string },
): [number, number, number, number, number, number] {
  const { operatorConnectionId: connectionId, operatorWorkspaceRoot } = JSON.parse(src.metadata_json) as {
    operatorConnectionId?: string;
    operatorWorkspaceRoot?: string;
  };
  const typeRank = g.source_type === src.source_type ? 1 : 0;
  let sourceRank = 0;
  if (connectionId && g.source_id === `operator-connection:${connectionId}`) {
    sourceRank = 3;
  } else if (src.source_type === "workspace_read") {
    if (g.source_type === "workspace_read" && g.source_id === workspaceModelSourceId(src.source_id, src.content_digest, operatorWorkspaceRoot)) {
      sourceRank = 3;
    } else if (g.source_id === src.source_id) {
      sourceRank = 2;
    } else {
      sourceRank = 1;
    }
  } else if (src.source_type === "memory") {
    if (g.source_id === `${src.source_id}@${src.version_ref}`) {
      sourceRank = 3;
    } else if (g.source_id === src.source_id) {
      sourceRank = 2;
    } else {
      sourceRank = 1;
    }
  } else if (src.source_type === "persona" && g.source_id === src.source_id) {
    sourceRank = 3;
  } else {
    sourceRank = g.source_id === src.source_id ? 2 : 1;
  }
  const normalizedUrl = params.baseUrl.replace(/\/+$/, "");
  return [
    typeRank,
    sourceRank,
    g.base_url === normalizedUrl ? 1 : 0,
    g.model_id === params.modelId ? 1 : 0,
    g.provider === params.provider ? 1 : 0,
    g.slot_name === params.slotName ? 1 : 0,
  ];
}

export function evaluateConversationModelDisclosure(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationId: string;
    principalId: string;
    scopeId: string;
    provider: string;
    modelId: string;
    baseUrl: string;
    slotName: string;
    now?: number;
  },
):
  | { ok: true; checkedSources: number; evidence: SourceAuthorityEvidence[] }
  | { ok: false; code: "disclosure_denied" | "source_read_revoked"; blockedSource: { sourceType: string; sourceId: string; title: string }; reason: string } {
  const sources = listConversationSources(db, params.runtimeEpoch, params.conversationId);
  if (sources.length === 0) {
    return { ok: true, checkedSources: 0, evidence: [] };
  }
  const normalizedUrl = params.baseUrl.replace(/\/+$/, "");
  const grants = listDestinationDisclosureGrants(db, params);
  const evidence: SourceAuthorityEvidence[] = [];

  for (const src of sources) {
    const readChain: SourceReadGrantEvidence[] = [];
    const special: Omit<SourceAuthorityEvidence,"recordId"|"sourceType"|"readChain"> = {};

    const readStillActive = collectRecordedSourceReadAuthority(db, {
      principalId: params.principalId,
      scopeId: params.scopeId,
      source: src,
      vaultDestination: params,
      now: params.now,
      readChain,
      captureSpecial: special,
    });
    if (!readStillActive.ok) {
      if (src.source_type === "vault_read" && checkRecordedSourceReadStillAuthorized(db, {
        principalId: params.principalId, scopeId: params.scopeId, source: src, now: params.now,
      }).ok) {
        return {
          ok: false,
          code: "disclosure_denied",
          blockedSource: { sourceType: src.source_type, sourceId: "", title: "" },
          reason: "Vault disclosure unavailable.",
        };
      }
      return readStillActive;
    }

    if (src.source_type === "worker_output" || src.source_type === "vault_read" || isManagedSource(src.source_type) || src.source_type === "project_context") {
      evidence.push({
        recordId: src.record_id,
        sourceType: src.source_type,
        readChain,
        ...special,
      });
      continue;
    }

    const qualified = grants.filter((g) => matchesDisclosureGrantForRecordedSource(db, g, src, params));
    if (qualified.length === 0) {
      return {
        ok: false,
        code: "disclosure_denied",
        blockedSource: {
          sourceType: src.source_type,
          sourceId: src.source_id,
          title: src.title,
        },
        reason: `Model disclosure denied for ${src.source_type}:${src.source_id} to ${params.provider}/${params.modelId} (${normalizedUrl}, slot=${params.slotName})`,
      };
    }
    qualified.sort((a, b) => {
      const rankDiff = compareRankDescending(disclosureGrantRank(a, src, params), disclosureGrantRank(b, src, params));
      if (rankDiff !== 0) return rankDiff;
      if (a.created_at !== b.created_at) return a.created_at - b.created_at;
      return a.grant_id.localeCompare(b.grant_id);
    });
    evidence.push({
      recordId: src.record_id,
      sourceType: src.source_type,
      readChain,
      disclosureGrantId: qualified[0]!.grant_id,
    });
  }

  return { ok: true, checkedSources: sources.length, evidence };
}

export function verifyRecordedSourceAuthority(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationId: string;
    principalId: string;
    scopeId: string;
    destination: VaultDestination;
    evidence: SourceAuthorityEvidence;
    now: number;
  },
): { ok: true } | { ok: false; code: "disclosure_denied" | "source_read_revoked"; reason: string } {
  const { evidence } = params;
  const src = db.prepare("SELECT * FROM conversation_sources WHERE record_id = ?").get(evidence.recordId) as
    | ConversationSourceRow
    | undefined;
  if (
    !src ||
    src.runtime_epoch !== params.runtimeEpoch ||
    src.conversation_id !== params.conversationId ||
    src.principal_id !== params.principalId ||
    src.source_type !== evidence.sourceType
  ) {
    return { ok: false, code: "source_read_revoked", reason: "Recorded conversation source is missing or mismatched." };
  }

  const required: SourceReadGrantEvidence[] = [];
  const captured: Partial<SourceAuthorityEvidence> = {};
  const liveRead = collectRecordedSourceReadAuthority(db, {
    pinnedChoice: evidence.choiceId,
    captureSpecial: isManagedSource(src.source_type) || src.source_type === "project_context" ? captured : undefined,
    readChain: required,
    principalId: params.principalId,
    scopeId: params.scopeId,
    source: src,
    vaultDestination: params.destination,
    now: params.now,
  });
  if (!liveRead.ok) {
    if (src.source_type === "vault_read" && checkRecordedSourceReadStillAuthorized(db, {
      principalId: params.principalId, scopeId: params.scopeId, source: src, now: params.now,
    }).ok) {
      return { ok: false, code: "disclosure_denied", reason: "Vault disclosure unavailable." };
    }
    return { ok: false, code: "source_read_revoked", reason: liveRead.reason };
  }

  const nodes = (chain: SourceReadGrantEvidence[]) => chain.map(link => link.recordId).sort();
  if (JSON.stringify(nodes(required)) !== JSON.stringify(nodes(evidence.readChain))) {
    return { ok: false, code: "source_read_revoked", reason: "Incomplete original read chain." };
  }

  // Re-verify EVERY pinned read grant (including recursive parents): original grant_id MUST remain active AND still match!
  for (const link of evidence.readChain) {
    const nodeRow = link.recordId === src.record_id
      ? src
      : db.prepare("SELECT * FROM conversation_sources WHERE record_id = ?").get(link.recordId) as ConversationSourceRow | undefined;
    if (!nodeRow || nodeRow.runtime_epoch !== params.runtimeEpoch || nodeRow.principal_id !== params.principalId) {
      return { ok: false, code: "source_read_revoked", reason: "Recorded parent source is unavailable." };
    }
    const spec = readCheckParamsForRecordedSource(db, nodeRow, params.principalId, params.scopeId, params.now);
    if (spec.kind !== "grant") {
      return { ok: false, code: "source_read_revoked", reason: "Pinned read authority no longer applies to source." };
    }
    const grant = db.prepare("SELECT * FROM source_read_grants WHERE grant_id = ?").get(link.readGrantId) as
      | SourceReadGrantRow
      | undefined;
    if (!grant || !matchesSourceReadGrantRow(grant, spec.params)) {
      return { ok: false, code: "source_read_revoked", reason: "Original source read grant was revoked or no longer matches." };
    }
    if (spec.checkLegacy) {
      const boundRoot = (JSON.parse(grant.constraints_json) as { operatorWorkspaceRoot?: string }).operatorWorkspaceRoot;
      if (boundRoot !== spec.workspaceRoot) {
        return { ok: false, code: "source_read_revoked", reason: "Original workspace root binding no longer matches." };
      }
    }
  }

  if (isManagedSource(src.source_type) || src.source_type === "project_context") {
    if (captured.projectRecordId !== evidence.projectRecordId ||
        captured.projectNonce !== evidence.projectNonce || captured.projectId !== evidence.projectId ||
        captured.projectLinkId !== evidence.projectLinkId || captured.projectScopeEpoch !== evidence.projectScopeEpoch ||
        captured.choiceId !== evidence.choiceId || captured.disclosureGrantId !== evidence.disclosureGrantId) {
      return { ok: false, code: "disclosure_denied", reason: "Original project confirmation is no longer active." };
    }
    return { ok: true };
  }

  if (src.source_type === "vault_read") {
    if (
      !Array.isArray(evidence.vaultGrantIds) ||
      typeof evidence.vaultBinding !== "string" ||
      evidence.vaultBinding.length === 0 ||
      typeof evidence.vaultVersionId !== "string" ||
      evidence.vaultVersionId.length === 0
    ) {
      return { ok: false, code: "disclosure_denied", reason: "Missing vault authority evidence." };
    }
    const meta = JSON.parse(src.metadata_json || "{}") as { vaultBinding?: string };
    if (meta.vaultBinding !== evidence.vaultBinding || src.version_ref !== evidence.vaultVersionId) {
      return { ok: false, code: "disclosure_denied", reason: "Vault source binding or version changed." };
    }
    for (const gid of evidence.vaultGrantIds) {
      const grant = db.prepare("SELECT * FROM model_disclosure_grants WHERE grant_id = ?").get(gid) as
        | ModelDisclosureGrantRow
        | undefined;
      if (
        !grant ||
        grant.revoked_at !== null ||
        grant.principal_id !== params.principalId ||
        grant.scope_id !== params.scopeId ||
        grant.source_type !== "vault_read"
      ) {
        return { ok: false, code: "disclosure_denied", reason: "Original vault disclosure grant was revoked." };
      }
    }
    return { ok: true };
  }

  if (src.source_type === "worker_output") {
    const taskId = /^worker:(\d+)$/.exec(src.source_id)?.[1];
    if (!taskId || taskId !== evidence.workerTaskId) {
      return { ok: false, code: "source_read_revoked", reason: "Worker source authority mismatch." };
    }
    return { ok: true };
  }

  if (!evidence.disclosureGrantId) {
    return { ok: false, code: "disclosure_denied", reason: "Missing original model disclosure grant evidence." };
  }
  const discGrant = db.prepare("SELECT * FROM model_disclosure_grants WHERE grant_id = ?").get(evidence.disclosureGrantId) as
    | ModelDisclosureGrantRow
    | undefined;
  if (!discGrant || !matchesDisclosureGrantForRecordedSource(db, discGrant, src, {
    principalId: params.principalId,
    scopeId: params.scopeId,
    ...params.destination,
  })) {
    return { ok: false, code: "disclosure_denied", reason: "Original model disclosure grant was revoked or no longer matches." };
  }
  return { ok: true };
}

export function checkConversationModelDisclosure(
  db: DatabaseSync,
  params: {
    runtimeEpoch: string;
    conversationId: string;
    principalId: string;
    scopeId: string;
    provider: string;
    modelId: string;
    baseUrl: string;
    slotName: string;
    now?: number;
  },
):
  | { ok: true; checkedSources: number }
  | { ok: false; code: "disclosure_denied" | "source_read_revoked"; blockedSource: { sourceType: string; sourceId: string; title: string }; reason: string } {
  const res = evaluateConversationModelDisclosure(db, params);
  if (!res.ok) return res;
  return { ok: true, checkedSources: res.checkedSources };
}
