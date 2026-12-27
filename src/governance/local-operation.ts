import type { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import type { ProjectOwner } from "./project-store.ts";

// One durable slot per Pi call. Changing arguments, grant or project cannot
// turn a replay into a second dispatch. Never persist argv or child output.
export type LocalCall = ProjectOwner & {
  projectId:string; runtimeEpoch:string; conversationId:string; taskId:string; callId:string;
};

export function localOperation(db:DatabaseSync, call:LocalCall, intent:object) {
  const {principalId,scopeId,projectId,runtimeEpoch,conversationId,taskId,callId} = call;
  if (![runtimeEpoch,conversationId,taskId,callId].every(Boolean) || db.isTransaction)
    throw Error("local_identity_missing");
  const key = "local/"+sha256Hex(canonicalJson([runtimeEpoch,conversationId,taskId,callId]));
  const digest = sha256Hex(canonicalJson(intent));
  const id = [principalId,scopeId,key];
  function status() {
    const row = db.prepare("SELECT project_id,intent_hash,action FROM project_receipts WHERE principal_id=? AND scope_id=? AND receipt=?")
      .get(...id);
    if (!row) return;
    if (row.project_id!==projectId || row.intent_hash!==digest) throw Error("local_intent_changed");
    return String(row.action);
  }
  function advance(from:string,to:string) {
    if (db.isTransaction) throw Error("local_transaction_pending");
    return db.prepare(`UPDATE project_receipts SET action=? WHERE principal_id=? AND scope_id=? AND receipt=?
      AND project_id=? AND intent_hash=? AND action=?`).run(to,...id,projectId,digest,from).changes===1;
  }
  return {
    key,status,
    admit() {
      if (db.isTransaction) return false;
      return db.prepare(`INSERT INTO project_receipts(principal_id,scope_id,receipt,intent_hash,project_id,revision,action,created_at)
        SELECT ?,?,?,?,project_id,state_revision,'local_pending',? FROM projects
        WHERE principal_id=? AND scope_id=? AND project_id=? AND status='active' AND vault_binding IS NULL
        ON CONFLICT(principal_id,scope_id,receipt) DO NOTHING`)
        .run(...id,digest,Date.now(),principalId,scopeId,projectId).changes===1;
    },
    release:()=>advance("local_pending","local_unknown"),
    finish(released:boolean,status:string) {
      if (!/^local_[a-z_]+(?:\/-?\d+)?$/.test(status) ||
          !advance(released ? "local_unknown" : "local_pending",status)) throw Error("local_receipt_changed");
    }
  };
}
