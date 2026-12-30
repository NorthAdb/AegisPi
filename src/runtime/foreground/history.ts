import type {DatabaseSync} from "node:sqlite";
import {fileHistory,type HistoryBinding} from "../../governance/file-history.ts";
import {sha256Hex} from "../../governance/canonical.ts";
import type {Identity} from "../../governance/project-disclosure.ts";
import {directoryPin} from "../../governance/managed-directory.ts";
import {managedAccess} from "../../governance/policy.ts";
import {analysisOnly,workspacePaused} from "../../governance/conversation-workspace.ts";
import {checkOrdinaryText,ordinaryPath} from "../../capabilities/workspace/managed-files.ts";
import {localDirectory,localGrant,localScope} from "./lease.ts";

const stores=new WeakMap<DatabaseSync,ReturnType<typeof fileHistory>>();
const halted=new WeakSet<DatabaseSync>();
export function attachHistory(db:DatabaseSync,dataDir:string) {
  stores.set(db,fileHistory(dataDir));
}
function eligible(path:string) {
  return ordinaryPath(path) && /\.(?:txt|md|tsx?|jsx?|cjs|mjs|py|java|css|go|rs|cpp|c|h)$/i.test(path) &&
    !/(?:^|\/)(?:config|settings|profile|auth|local|session|personal|identity|backup|cache|temp|tmp)(?:[./_-]|$)/i.test(path);
}
function context(db:DatabaseSync,id:Identity) {
  const source=localDirectory(db,id.runtimeEpoch,id.conversationId);
  if (!source || !localScope(db,id.scopeId) || workspacePaused(db,id) || analysisOnly(db,id) ||
      !localGrant(db,id,source,Date.now()) || !managedAccess(db,id,undefined,Date.now())?.pin.local) return;
  const {binding}=directoryPin(source);
  return {principalId:id.principalId,scopeId:id.scopeId,source:source.record_id,projectId:source.source_id,
    directory:binding.id,generation:binding.generation};
}
function receipt(db:DatabaseSync,b:HistoryBinding) {
  return db.prepare(`SELECT 1 FROM project_receipts WHERE principal_id=? AND scope_id=? AND project_id=? AND
    receipt=? AND action='local_file_verified' AND local_kind='edit' AND local_binding=? AND local_generation=?
    AND local_object=? AND local_before=? AND local_after=?`).get(b.principalId,b.scopeId,b.projectId,b.receipt,
    b.directory,b.generation,b.path,b.before,b.after);
}
export function preserveEdit(db:DatabaseSync,id:Identity,source:string,operation:string,path:string,before:string,after:string) {
  try {
    const store=stores.get(db);
    if (!store || halted.has(db) || !eligible(path) || !store.status().enabled) return;
    const scope=context(db,id);
    if (scope?.source!==source) return;
    const b={...scope,path,receipt:operation,before:sha256Hex(before).slice(0,12),after:sha256Hex(after).slice(0,12)};
    if (receipt(db,b) && store.save(b,before,after)==="full") halted.add(db);
  } catch {halted.add(db)}
}
export function historyConsole(db:DatabaseSync,id:Identity,action:unknown,selected:unknown,secrets:readonly string[]) {
  const store=stores.get(db),scope=context(db,id);
  if (!store || !scope) throw Error("unavailable");
  if (action==="enable" || action==="disable") store.configure(action==="enable");
  else if (action==="clear") {store.clear();halted.delete(db)}
  else if (action!=="list" && action!=="read") throw Error("unavailable");
  const status={...store.status(),halted:halted.has(db)};
  const rows=db.prepare(`SELECT receipt,local_object,local_before,local_after,created_at FROM project_receipts
    WHERE principal_id=? AND scope_id=? AND project_id=? AND local_binding=? AND local_generation=?
    AND action='local_file_verified' AND local_kind='edit' ORDER BY created_at DESC,rowid DESC LIMIT 32`)
    .all(scope.principalId,scope.scopeId,scope.projectId,scope.directory,scope.generation);
  const items=[];
  let detail;
  for(const row of rows) {
    const path=String(row.local_object);
    if (!eligible(path)) continue;
    const binding={...scope,path,receipt:String(row.receipt),before:String(row.local_before),after:String(row.local_after)};
    const version=sha256Hex(binding.receipt);
    try {
      checkOrdinaryText(path,secrets);
      if (!store.available(binding)) continue;
      if (action==="read" && version===selected) {
        const text=store.read(binding);
        for (const value of [text.before,text.after]) checkOrdinaryText(value.replace(/^\ufeff/u,""),secrets);
        detail={...text,path,version};
      }
      items.push({version,path,at:Number(row.created_at)});
    } catch {continue}
  }
  if ((action==="read" && !detail) || context(db,id)?.source!==scope.source) throw Error("unavailable");
  return {status,items,detail};
}
