import type { Discovery, Repair } from "./verification.ts";
import type { DatabaseSync } from "node:sqlite";
import type { Identity } from "../../governance/project-disclosure.ts";
import { selectChoice } from "../../governance/continuity.ts";
import { directoryPin, managedRecord } from "../../governance/managed-directory.ts";
import { localAccount } from "./shell.ts";

type Lease = Identity & {
  session:string; chatKey:string; submissionId?:number; parent:string; until:number;
  round?:{request:string;success:string[]}; halted?:boolean;
  lastCommand?:{status:string;cleanup?:string;code?:number;passed?:number;failed?:number;elapsedMs?:number;projection?:string;operation?:string};
  repairs:Map<string,Repair>;
  discovery:Discovery;
  observedFailures:Set<string>;
  checkEffects?:boolean;
  created:Map<string,string>; pages:Map<string,string>; installed:Map<string,string>;
};
// A live login and foreground presence are additional requirements. Neither a
// stored project choice nor a recovered task recreates a live submission.
const active = new WeakMap<DatabaseSync,Map<string,Lease>>();

const pending = new WeakMap<DatabaseSync,Map<string,string>>();

// A recovered tool denial must not start another model turn on its own.
export function canContinueLocalTurn(db:DatabaseSync, epoch:string, conversation:string, inputs?:readonly number[]) {
  const source = localDirectory(db,epoch,conversation);
  if (!source) return true;
  const lease = active.get(db)?.get(conversation);
  return !!lease && lease.runtimeEpoch===epoch && lease.parent===source.record_id &&
    (!inputs || (inputs.length===1 && inputs[0]===lease.submissionId)) && currentLocalSubmission(db,lease)===lease;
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

export const localNames = ["read","edit","write","shell"] as const;
export function localScope(db:DatabaseSync,scope:string) {
  const row = db.prepare("SELECT allowed_tools_json FROM scopes WHERE scope_id=? AND cancelled=0").get(scope);
  const names:unknown = row && JSON.parse(String(row.allowed_tools_json));
  return Array.isArray(names) && localNames.every(name=>names.includes(name));
}

export function localDirectory(db:DatabaseSync, epoch:string, conversation:string) {
  const source = managedRecord(db,epoch,conversation);
  return source && directoryPin(source).local ? source : undefined;
}

// Preparation must not grant tools, replace an active lease, or consume one-shot approval.
export function prepareLocalSubmission(db:DatabaseSync,id:Identity,session:string,chatKey:string,parent:string) {
  const lease:Lease = {...id,repairs:new Map(),discovery:new Map(),observedFailures:new Set(),session,chatKey,parent,until:Date.now()+15000,created:new Map(),pages:new Map(),installed:new Map()};
  const valid = () => {
    const choice = validChoice(db,id,lease);
    return choice && (choice.remember || pending.get(db)?.get(parent)===session);
  };
  if (!valid()) return;
  const leases = active.get(db) ?? new Map<string,Lease>();
  active.set(db,leases);
  return {
    place(submissionId:number,allowed:()=>boolean,bind:()=>void) {
      if (!valid()) throw new LocalAdmissionDenied();
      const previous = leases.get(id.conversationId);
      lease.submissionId = submissionId;
      leases.set(id.conversationId,lease);
      try {
        if (!allowed()) throw new LocalAdmissionDenied();
        bind();
        pending.get(db)?.delete(parent);
      } catch (error) {
        if (previous) leases.set(id.conversationId,previous);
        else leases.delete(id.conversationId);
        throw error;
      }
    },
    freeze() {
      if (leases.get(id.conversationId)===lease) leases.delete(id.conversationId);
    },
  };
}

export class LocalAdmissionDenied extends Error {}

export function currentLocalSubmission(db:DatabaseSync,id:Identity) {
  const lease = active.get(db)?.get(id.conversationId);
  return lease && validChoice(db,id,lease) ? lease : undefined;
}

function validChoice(db:DatabaseSync,id:Identity,lease:Lease) {
  const now = Date.now();
  if (!localScope(db,id.scopeId) || lease.runtimeEpoch!==id.runtimeEpoch || lease.scopeId!==id.scopeId ||
      lease.principalId!==id.principalId || lease.until<=now ||
      !db.prepare("SELECT 1 FROM sessions WHERE token_digest=? AND principal_id=? AND revoked_at IS NULL AND expires_at>?")
        .get(lease.session,id.principalId,now)) return;
  const source = managedRecord(db,id.runtimeEpoch,id.conversationId);
  if (!source || source.record_id!==lease.parent) return;
  return localGrant(db,id,source,now);
}

export function localGrant(db:DatabaseSync,id:Identity,source:NonNullable<ReturnType<typeof managedRecord>>,now:number) {
  const {binding,version,local} = directoryPin(source);
  if (!local || !selectChoice(db,{...id,projectId:source.source_id,binding,version,operation:"delegate",
    account:localAccount(),ordinary:true,now},{grantId:local.delegate,version})) return;
  return local;
}
