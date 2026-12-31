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

export function operationKey(epoch:string,conversation:string,taskId:string,callId:string) {
  return prefix(epoch,conversation)+sha256Hex(canonicalJson([taskId,callId]));
}

// The status view reads the same receipt as dispatch. Never reconstruct
// launch state from the latest message, PID or a completed model turn.
export function latestLocalCommand(db:DatabaseSync,id:ProjectOwner & {runtimeEpoch:string;conversationId:string},projectId:string) {
  const row = db.prepare(`SELECT * FROM project_receipts WHERE principal_id=? AND scope_id=? AND project_id=?
    AND local_kind='shell' AND receipt GLOB ? ORDER BY created_at DESC,rowid DESC LIMIT 1`)
    .get(id.principalId,id.scopeId,projectId,prefix(id.runtimeEpoch,id.conversationId)+"*");
  if (!row) return;
  return describe(row);
}

export function projectCommands(db:DatabaseSync,owner:ProjectOwner,projectId:string) {
  return db.prepare(`SELECT *,(${needsReview}) AS unresolved FROM project_receipts
    WHERE principal_id=? AND scope_id=? AND project_id=? AND receipt GLOB 'local/*'
    ORDER BY unresolved DESC,created_at DESC,rowid DESC LIMIT 20`).all(owner.principalId,owner.scopeId,projectId)
    .map(describe);
}

const uncertain = "(action='local_unknown' OR action GLOB 'local_unknown_*' OR action GLOB 'local_*_unknown*')";
const unresolvedEffect = "("+uncertain+" OR local_changes IS 1)";
const outstanding = `reviewed_at IS NULL AND ((action='local_exited_verified/0' AND coalesce(projection,'withheld')='withheld') OR ${uncertain} OR
  (action NOT IN ('local_pending','local_file_verified','local_exited_verified/0') AND action NOT GLOB 'local_denied_*'))`;

// A verified successor takes over the outstanding check, including when
// another repair is needed. Neither receipt becomes a human acknowledgement.
const superseded = `EXISTS (
  SELECT 1 FROM project_receipts successor WHERE successor.recheck_of=project_receipts.receipt
    AND successor.action GLOB 'local_exited_verified/*' AND successor.projection='prepared')`;
const needsReview = outstanding+" AND NOT "+superseded;

function describe(row:Record<string,unknown>) {
  return {...(row.local_changes===1 ? {changes:true} : {}),kind:row.local_kind,generation:row.local_generation,object:row.local_object,
    before:row.local_before,after:row.local_after,recheckOf:row.recheck_of ? String(row.recheck_of).slice(-12) : undefined,
    operation:String(row.receipt).slice(-12),at:Number(row.created_at),
    elapsedMs:row.elapsed_ms ?? undefined,projection:row.local_kind==="shell" ? row.projection ?? "unconfirmed" : undefined,
    reviewed:row.reviewed_at!=null,...commandState(String(row.action))};
}

function unresolved(db:DatabaseSync,owner:ProjectOwner,projectId:string) {
  const row=db.prepare(`SELECT * FROM project_receipts WHERE principal_id=? AND scope_id=? AND project_id=?
    AND receipt GLOB 'local/*' AND ${needsReview}
    ORDER BY ${unresolvedEffect} DESC,created_at,rowid LIMIT 1`).get(owner.principalId,owner.scopeId,projectId);
  return row && {binding:row.local_binding,receipt:String(row.receipt),...describe(row),confirmation:sha256Hex(canonicalJson([row.receipt,row.action,row.intent_hash]))};
}

// A known nonzero verification can still need human review while the original
// live task repairs it. Check every outstanding receipt, including other tasks.
export function blocksUnsentRetry(db:DatabaseSync,owner:ProjectOwner,projectId:string,
  binding:{id:string;generation:number},checks:ReadonlySet<string>) {
  const rows=db.prepare(`SELECT receipt,action,local_kind,local_changes,projection,local_binding,local_generation
    FROM project_receipts WHERE principal_id=? AND scope_id=? AND project_id=? AND receipt GLOB 'local/*'
      AND (action='local_pending' OR (${needsReview})) LIMIT ?`)
    .all(owner.principalId,owner.scopeId,projectId,checks.size+1);
  return rows.some(r=>!checks.has(String(r.receipt)) || r.local_kind!=="shell" ||
    r.local_binding!==binding.id || r.local_generation!==binding.generation || r.local_changes===1 ||
    r.projection!=="prepared" || !/^local_exited_verified\/[1-9]\d*$/.test(String(r.action)));
}

export function pendingReview(db:DatabaseSync,owner:ProjectOwner,projectId:string) {
  const row=unresolved(db,owner,projectId);
  if (!row) return;
  const {receipt,binding,...review}=row;
  return review;
}

export function acknowledgeLocal(db:DatabaseSync,owner:ProjectOwner,projectId:string,confirmation:unknown,binding?:{id:string;generation:number}) {
  const row=unresolved(db,owner,projectId);
  if (binding && (binding.id!==row?.binding || binding.generation!==row?.generation)) return false;
  if (!row || row.confirmation!==confirmation || db.isTransaction) return false;
  return db.prepare(`UPDATE project_receipts SET reviewed_at=? WHERE principal_id=? AND scope_id=? AND project_id=?
    AND receipt GLOB 'local/*' AND receipt=? AND ${needsReview}`)
    .run(Date.now(),owner.principalId,owner.scopeId,projectId,row.receipt).changes===1;
}

function commandState(action:string) {
  if (action==="local_file_verified") return {status:"file_verified"};
  const match = /^local_(exited|denied|revoked|closed|timeout|cancelled|unknown)_(verified|unknown|not_started)(?:\/(-?\d+))?$/.exec(action);
  if (!match) return {status:action==="local_pending" ? "not_started" : "unknown"};
  return {status:match[1]!,cleanup:match[2],code:match[3]===undefined ? undefined : Number(match[3])};
}

export function localOperation(db:DatabaseSync, call:LocalCall, intent:object, repeat?:{command:string;cwd:string}, recheck?:string) {
  const {principalId,scopeId,projectId,runtimeEpoch,conversationId,taskId,callId} = call;
  if (![runtimeEpoch,conversationId,taskId,callId].every(Boolean) || db.isTransaction)
    throw Error("local_identity_missing");
  const key = operationKey(runtimeEpoch,conversationId,taskId,callId);
  const digest = sha256Hex(canonicalJson(intent));
  const fingerprint=repeat ? sha256Hex(canonicalJson(repeat)) : null;
  const {binding,name,evidence}=intent as {evidence?:{path:string;before?:string;after:string};binding?:{generation:number;id:string};name?:string};
  const id = [principalId,scopeId,key];
  function status() {
    const row = db.prepare("SELECT project_id,intent_hash,action FROM project_receipts WHERE principal_id=? AND scope_id=? AND receipt=?")
      .get(...id);
    if (!row) return;
    if (row.project_id!==projectId || row.intent_hash!==digest) throw Error("local_intent_changed");
    return String(row.action);
  }
  function advance(from:string,to:string,changed=false) {
    if (db.isTransaction) throw Error("local_transaction_pending");
    return db.prepare(`UPDATE project_receipts SET action=?, local_changes=?, elapsed_ms=?-created_at WHERE principal_id=? AND scope_id=? AND receipt=?
      AND project_id=? AND intent_hash=? AND action=?`).run(to,changed ? 1 : null,Date.now(),...id,projectId,digest,from).changes===1;
  }
  return {
    key,status,
    admit() {
      if (db.isTransaction) return false;
      return db.prepare(`INSERT INTO project_receipts(principal_id,scope_id,receipt,intent_hash,project_id,revision,action,created_at,local_hash,local_kind,local_generation,local_binding,recheck_of,local_object,local_before,local_after)
        SELECT ?,?,?,?,project_id,state_revision,'local_pending',?,?,?,?,?,?,?,?,? FROM projects
        WHERE principal_id=? AND scope_id=? AND project_id=? AND status='active' AND vault_binding IS NULL
        AND coalesce((SELECT total FROM local_receipt_counts WHERE project_id=projects.project_id),0)=
          (SELECT count(*) FROM project_receipts WHERE project_id=projects.project_id AND receipt GLOB 'local/*')
        AND (? IS NULL OR EXISTS (SELECT 1 FROM project_receipts prior
          WHERE prior.project_id=projects.project_id AND prior.receipt=? AND prior.local_hash=? AND prior.intent_hash=?
            AND prior.local_binding=? AND prior.local_generation=? AND prior.reviewed_at IS NULL
            AND prior.action GLOB 'local_exited_verified/*' AND prior.action<>'local_exited_verified/0'
            AND prior.projection='prepared'))
        AND NOT EXISTS (SELECT 1 FROM project_receipts WHERE project_id=projects.project_id
          AND scope_id=projects.scope_id AND principal_id=projects.principal_id AND receipt GLOB 'local/*'
          AND reviewed_at IS NULL AND (${unresolvedEffect} OR
            (local_hash=? AND ${needsReview} AND receipt IS NOT ?)))
        AND NOT EXISTS (SELECT 1 FROM conversation_sources s JOIN conversation_sources parent
          ON s.runtime_epoch=parent.runtime_epoch AND s.conversation_id=parent.conversation_id
          WHERE parent.source_type='managed_directory' AND parent.source_id=projects.project_id
            AND s.source_type='local_command' AND NOT EXISTS (
              SELECT 1 FROM project_receipts r WHERE r.receipt=s.source_id AND r.project_id=projects.project_id
                AND r.action GLOB 'local_exited_verified/*'))
        ON CONFLICT DO NOTHING`)
        .run(...id,digest,Date.now(),fingerprint,name ?? "shell",binding?.generation ?? null,binding?.id ?? null,recheck ?? null,
          evidence?.path ?? fingerprint?.slice(0,12) ?? null,evidence?.before?.slice(0,12) ?? null,evidence?.after.slice(0,12) ?? null,
          principalId,scopeId,projectId,recheck ?? null,recheck ?? null,fingerprint,digest,binding?.id ?? null,binding?.generation ?? null,
          fingerprint,recheck ?? null).changes===1;
    },
    projected(value:string) {
      if (db.prepare("UPDATE project_receipts SET projection=? WHERE principal_id=? AND scope_id=? AND receipt=? AND action GLOB 'local_exited_verified/*'")
        .run(value,...id).changes!==1) throw Error("local_receipt_changed");
    },
    release:()=>advance("local_pending","local_unknown"),
    finish(released:boolean,status:string,changed=false) {
      if (!/^local_[a-z_]+(?:\/-?\d+)?$/.test(status) ||
          !advance(released ? "local_unknown" : "local_pending",status,changed)) throw Error("local_receipt_changed");
    }
  };
}
