import type { DatabaseSync } from "node:sqlite";
import type { ConversationSourceRow, VaultDestination } from "./policy.ts";
import { hasConversationAccess } from "./access.ts";
import { sha256Hex } from "./canonical.ts";

export type Identity = {runtimeEpoch:string; conversationId:string; principalId:string; scopeId:string};
export type Consent = Identity & {
  choiceId?:string; disclosureId?:string; recordId:string; nonce:string; projectId:string; linkId:string; scopeEpoch:number;
  destination:VaultDestination; payload:string; current:()=>boolean;
};
// A fresh login cannot silently reauthorize an earlier transcript. The host
// owns the confirmation and holds no reusable grant in the trajectory.
const active = new WeakMap<DatabaseSync,Map<string,Consent>>();
const projectRevocationListeners = new WeakMap<DatabaseSync, Set<() => void>>();

export function onProjectAuthorityChanged(db: DatabaseSync, listener: () => void): () => void {
  let set = projectRevocationListeners.get(db);
  if (!set) {
    set = new Set();
    projectRevocationListeners.set(db, set);
  }
  set.add(listener);
  return () => { set?.delete(listener); };
}

export function hasProjectConfirmations(db:DatabaseSync) {
  return !!active.get(db)?.size;
}

export function rememberProjectConfirmation(db:DatabaseSync, confirmation:Consent) {
  let grants = active.get(db);
  if (!grants) active.set(db,grants=new Map());
  for (const [key,grant] of grants) {
    try { if (grant.current()) continue; } catch { /* unavailable */ }
    grants.delete(key);
  }
  grants.set(confirmation.recordId,confirmation);
}

export function projectRecord(db:DatabaseSync,runtimeEpoch:string,conversationId:string) {
  return db.prepare(`SELECT * FROM conversation_sources WHERE runtime_epoch=? AND conversation_id=?
    AND source_type='project_context' LIMIT 1`).get(runtimeEpoch,conversationId) as ConversationSourceRow|undefined;
}

export function forgetProjectConfirmation(db:DatabaseSync, recordId:string) {
  const deleted = active.get(db)?.delete(recordId) === true;
  if (deleted) notifyProjectChange(db);
}

export function notifyProjectChange(db: DatabaseSync) {
  for (const listener of projectRevocationListeners.get(db) ?? []) {
    try { listener(); } catch { /* the next use still checks the committed facts */ }
  }
}

export function temporaryProject(db:DatabaseSync, source:ConversationSourceRow, owner:{principalId:string;scopeId:string},
  target?:VaultDestination) {
  const c = active.get(db)?.get(source.record_id);
  if (!c || owner.principalId!==c.principalId || owner.scopeId!==c.scopeId ||
      source.runtime_epoch!==c.runtimeEpoch || source.conversation_id!==c.conversationId ||
      source.principal_id!==c.principalId || source.source_id!==c.projectId ||
      source.version_ref!==c.nonce || source.content_digest!==sha256Hex(c.payload) ||
      source.parent_source_ids_json!=="[]") return;
  try {
    if (!hasConversationAccess(db,c) || !db.prepare(`SELECT 1 FROM projects p
        JOIN project_sources s USING(project_id) JOIN scopes sc ON sc.scope_id=p.scope_id
        WHERE p.project_id=? AND p.principal_id=? AND p.scope_id=? AND p.status='active'
        AND sc.scope_epoch=? AND s.link_id=? AND s.kind='conversation' AND s.runtime_epoch=?
        AND s.source_id=? AND s.entry_id IS NULL AND s.detached_at IS NULL`)
      .get(c.projectId,c.principalId,c.scopeId,c.scopeEpoch,c.linkId,c.runtimeEpoch,c.conversationId) ||
        !c.current()) throw Error();
  } catch {
    forgetProjectConfirmation(db,c.recordId);
    return;
  }
  if (target && (target.provider!==c.destination.provider || target.modelId!==c.destination.modelId ||
      target.baseUrl.replace(/\/+$/,"")!==c.destination.baseUrl.replace(/\/+$/,"") ||
      (target.slotName!==c.destination.slotName && target.slotName!=="compaction"))) return;
  return c;
}
