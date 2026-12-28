import type { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import type { ProjectOwner } from "./project-store.ts";

// One durable slot per Pi call. Changing arguments, grant or project cannot
// turn a replay into a second dispatch. Never persist argv or child output.
export type LocalCall = ProjectOwner & {
  projectId:string; runtimeEpoch:string; conversationId:string; taskId:string; callId:string;
};

function prefix(epoch:string,conversation:string) {
  return "local/"+sha256Hex(canonicalJson([epoch,conversation]))+"/";
}

// The status view reads the same receipt as dispatch. Never reconstruct
// launch state from the latest message, PID or a completed model turn.
export function latestLocalCommand(db:DatabaseSync,id:ProjectOwner & {runtimeEpoch:string;conversationId:string},projectId:string) {
  const row = db.prepare(`SELECT action FROM project_receipts WHERE principal_id=? AND scope_id=? AND project_id=?
    AND receipt GLOB ? ORDER BY created_at DESC,rowid DESC LIMIT 1`)
    .get(id.principalId,id.scopeId,projectId,prefix(id.runtimeEpoch,id.conversationId)+"*");
  if (!row) return;
  return commandState(String(row.action));
}

export function projectCommands(db:DatabaseSync,owner:ProjectOwner,projectId:string) {
  return db.prepare(`SELECT receipt,created_at,action FROM project_receipts
    WHERE principal_id=? AND scope_id=? AND project_id=? AND receipt GLOB 'local/*'
    ORDER BY created_at DESC,rowid DESC LIMIT 20`).all(owner.principalId,owner.scopeId,projectId)
    .map(row=>({operation:String(row.receipt).slice(-12),at:Number(row.created_at),...commandState(String(row.action))}));
}

function commandState(action:string) {
  const match = /^local_(exited|denied|revoked|closed|timeout|cancelled|unknown)_(verified|unknown|not_started)(?:\/(-?\d+))?$/.exec(action);
  if (!match) return {status:action==="local_pending" ? "not_started" : "unknown"};
  return {status:match[1]!,cleanup:match[2],code:match[3]===undefined ? undefined : Number(match[3])};
}

export function localOperation(db:DatabaseSync, call:LocalCall, intent:object) {
  const {principalId,scopeId,projectId,runtimeEpoch,conversationId,taskId,callId} = call;
  if (![runtimeEpoch,conversationId,taskId,callId].every(Boolean) || db.isTransaction)
    throw Error("local_identity_missing");
  const key = prefix(runtimeEpoch,conversationId)+sha256Hex(canonicalJson([taskId,callId]));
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
        AND NOT EXISTS (SELECT 1 FROM project_receipts r WHERE r.project_id=projects.project_id
          AND r.scope_id=projects.scope_id AND r.principal_id=projects.principal_id AND r.receipt GLOB 'local/*'
          AND (r.action='local_unknown' OR r.action GLOB 'local_unknown_*' OR r.action GLOB 'local_*_unknown*'))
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
