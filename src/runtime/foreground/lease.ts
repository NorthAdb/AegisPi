import type { DatabaseSync } from "node:sqlite";
import type { Identity } from "../../governance/project-disclosure.ts";
import { selectChoice } from "../../governance/continuity.ts";
import { directoryPin, managedRecord } from "../../governance/managed-directory.ts";
import { localAccount } from "./project-test.ts";

type Lease = Identity & {
  session:string; chatKey:string; parent:string; until:number;
  lastTest?:{status:string;cleanup?:string;code?:number;passed?:number;failed?:number};
  pages:Map<string,string>; installed:Map<string,string>;
};
// A live login and foreground presence are additional requirements. Neither a
// stored project choice nor a recovered task recreates a live submission.
const active = new WeakMap<DatabaseSync,Map<string,Lease>>();

const pending = new WeakMap<DatabaseSync,Map<string,string>>();

// A recovered tool denial must not start another model turn on its own.
export function canContinueLocalTurn(db:DatabaseSync, epoch:string, conversation:string) {
  const source = managedRecord(db,epoch,conversation);
  if (!source || !directoryPin(source).local) return true;
  const lease = active.get(db)?.get(conversation);
  return !!lease && lease.runtimeEpoch===epoch && lease.parent===source.record_id &&
    currentLocalSubmission(db,lease)===lease;
}

export function authorizeOnce(db:DatabaseSync,id:Identity,session:string) {
  const source = managedRecord(db,id.runtimeEpoch,id.conversationId);
  if (!source || directoryPin(source).local?.remember!==false) throw Error("local_choice_missing");
  const sessions = pending.get(db) ?? new Map<string,string>();
  sessions.set(source.record_id,session);
  pending.set(db,sessions);
}

export function pulse(db:DatabaseSync,id:Identity,session:string) {
  const lease = currentLocalSubmission(db,id);
  if (!lease || lease.session!==session) return false;
  lease.until = Date.now()+15000;
  return true;
}

export const localNames = ["read","edit","write","project_test"] as const;
export function localScope(db:DatabaseSync,scope:string) {
  const row = db.prepare("SELECT allowed_tools_json FROM scopes WHERE scope_id=? AND cancelled=0").get(scope);
  const names:unknown = row && JSON.parse(String(row.allowed_tools_json));
  return Array.isArray(names) && localNames.every(name=>names.includes(name));
}

export function beginLocalSubmission(db:DatabaseSync,id:Identity,session:string,chatKey:string) {
  const source = managedRecord(db,id.runtimeEpoch,id.conversationId);
  if (!source || !directoryPin(source).local || !chatKey || db.prepare(
    "SELECT 1 FROM chat_commands WHERE runtime_epoch=? AND conversation_id=? AND chat_key=?")
    .get(id.runtimeEpoch,id.conversationId,chatKey)) throw Error("local_submission_invalid");
  if (!localScope(db,id.scopeId) || (!directoryPin(source).local!.remember &&
      pending.get(db)?.get(source.record_id)!==session)) throw Error("local_choice_expired");
  const leases = active.get(db) ?? new Map<string,Lease>();
  const lease:Lease = {...id,session,chatKey,parent:source.record_id,until:Date.now()+15000,pages:new Map(),installed:new Map()};
  active.set(db,leases);
  leases.set(id.conversationId,lease);
  const close = ()=>{ if (leases.get(id.conversationId)===lease) leases.delete(id.conversationId); };
  if (!pulse(db,id,session)) { close(); throw Error("local_session_invalid"); }
  pending.get(db)?.delete(source.record_id);
  return {close};
}

export function currentLocalSubmission(db:DatabaseSync,id:Identity) {
  const lease = active.get(db)?.get(id.conversationId);
  const now = Date.now();
  if (!lease || !localScope(db,id.scopeId) || lease.runtimeEpoch!==id.runtimeEpoch || lease.scopeId!==id.scopeId ||
      lease.principalId!==id.principalId || lease.until<=now ||
      !db.prepare("SELECT 1 FROM sessions WHERE token_digest=? AND principal_id=? AND revoked_at IS NULL AND expires_at>?")
        .get(lease.session,id.principalId,now)) return;
  const source = managedRecord(db,id.runtimeEpoch,id.conversationId);
  if (!source || source.record_id!==lease.parent) return;
  const {binding,version,local} = directoryPin(source);
  if (!local || !selectChoice(db,{...id,projectId:source.source_id,binding,version,operation:"delegate",
    account:localAccount(),ordinary:true,now},{grantId:local.delegate,version})) return;
  return lease;
}
