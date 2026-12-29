import type { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import { changeChoice, selectChoice } from "./continuity.ts";
import type { Identity } from "./project-disclosure.ts";
import type { ConversationSourceRow, VaultDestination } from "./policy.ts";

export type DirectoryChoice = {
  kind:"directory"; root:string; linkId:string; runtimeEpoch:string; conversationId:string;
  local?:{account:{machine:string;user:string};results:boolean;files:boolean;remember:boolean};
  target:VaultDestination; write:boolean; includeFuture:boolean; version:string; expiresAt:number;
};
type Pin = {
  binding:{id:string;generation:number}; linkId:string; read?:string; write?:string; disclose?:string;
  version:string; future:boolean;
  local?:{protocol:'shell-v1';directory:string;delegate:string;result?:string;remember:boolean};
};

export function managedRecord(db:DatabaseSync, epoch:string, conversation:string) {
  return db.prepare(`SELECT * FROM conversation_sources WHERE runtime_epoch=? AND conversation_id=?
    AND source_type='managed_directory' LIMIT 1`).get(epoch,conversation) as ConversationSourceRow|undefined;
}

export function grantDirectory(db:DatabaseSync, id:Identity, projectId:string, revision:number, choice:DirectoryChoice, now:number) {
  changeChoice(db,id,projectId,revision,{kind:"bind",root:choice.root},now);
  const row = db.prepare("SELECT binding_id,generation FROM directory_bindings WHERE project_id=? AND detached_at IS NULL").get(projectId)!;
  const binding = {id:String(row.binding_id),generation:Number(row.generation)};
  const {version,includeFuture,expiresAt,linkId} = choice;
  function grant(operation:"directory"|"read"|"write"|"disclose"|"delegate"|"result") {
    const target = operation==="directory" || operation==="disclose" || operation==="result" ? choice.target : undefined;
    const account = operation==="delegate" ? choice.local?.account : undefined;
    return changeChoice(db,id,projectId,revision,{kind:"grant",operation,binding,version,includeFuture,
      expiresAt,target,account},now)!;
  }
  const local = choice.local && {protocol:'shell-v1' as const,directory:grant("directory"),delegate:grant("delegate"),remember:choice.local.remember,
    ...(choice.local.results ? {result:grant("result")} : {})};
  const metadata:Pin = {binding,linkId,version,future:includeFuture,...(local ? {local} : {}),...(!choice.local || choice.local.files ? {read:grant("read"),disclose:grant("disclose")} : {}),
    ...(choice.write ? {write:grant("write")} : {})};
  return {metadata,contentDigest:sha256Hex(canonicalJson(metadata))};
}

export function isManagedSource(type:string) {
  return type==="managed_directory" || type==="managed_input" || type==="managed_artifact" || type==="native_file" || type==="local_command";
}
export function directoryPin(src:ConversationSourceRow):Pin {
  const pin = JSON.parse(src.metadata_json);
  if ((pin.local && pin.local.protocol!=='shell-v1') || sha256Hex(canonicalJson(pin))!==src.content_digest) throw Error("invalid_directory_pin");
  return pin;
}

export function directoryAccess(db:DatabaseSync, id:Identity, src:ConversationSourceRow, target:VaultDestination|undefined,
  now:number, validate:(root:string,pin:Pin)=>boolean, writing=false,contextOnly=false) {
  try {
    if (src.runtime_epoch!==id.runtimeEpoch || src.conversation_id!==id.conversationId ||
        src.principal_id!==id.principalId || src.parent_source_ids_json!=="[]" || (target && target.slotName!=="router")) return;
    const projectId = src.source_id;
    const pin = directoryPin(src);
    const {binding,version,linkId} = pin;
    const row = db.prepare(`SELECT root FROM directory_bindings d JOIN project_sources s USING(project_id)
      JOIN projects p USING(project_id) WHERE d.binding_id=? AND d.generation=? AND d.detached_at IS NULL
      AND d.project_id=? AND s.link_id=? AND s.kind='conversation' AND s.runtime_epoch=? AND s.source_id=?
      AND s.entry_id IS NULL AND s.detached_at IS NULL AND p.vault_binding IS NULL`)
      .get(binding.id,binding.generation,projectId,linkId,id.runtimeEpoch,id.conversationId);
    if (!row) return;
    const root = String(row.root);
    const use = {...id,projectId,binding,version,ordinary:true,now};
    // A local conversation needs evidence for its binding and destination
    // even when the user has not released any ordinary files.
    if (pin.local && contextOnly) {
      const grant=target && selectChoice(db,{...use,operation:"directory",target},{grantId:pin.local.directory,version});
      if ((target && !grant?.disclosureId) || !validate(root,pin)) return;
      return {root,pin,disclosureId:grant?.disclosureId};
    }
    if (!pin.read || !pin.disclose || !selectChoice(db,{...use,operation:"read"},{grantId:pin.read,version}) ||
        (writing && (!pin.write || !pin.future || !selectChoice(db,{...use,operation:"write"},{grantId:pin.write,version}))) ||
        !validate(root,pin)) return;
    const grant = target && selectChoice(db,{...use,operation:"disclose",target},{grantId:pin.disclose,version});
    if (target && !grant?.disclosureId) return;
    return {root,pin,disclosureId:grant?.disclosureId};
  } catch { return; }
}
