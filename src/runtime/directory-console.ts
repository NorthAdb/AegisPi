import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { sha256Hex } from "../governance/canonical.ts";
import { managedAccess, recordConversationSource } from "../governance/policy.ts";
import { directoryPin, managedRecord } from "../governance/managed-directory.ts";
import { ProjectError, type createProjectStore } from "../governance/project-store.ts";
import type { Identity } from "../governance/project-disclosure.ts";
import { managedFiles } from "../capabilities/workspace/managed-files.ts";
import { validateVaultRoot } from "../capabilities/workspace/path-jail.ts";
import type { AegisHostRuntime } from "./harness.ts";
import { scopeAllows } from "./tool-access.ts";

function currentFiles(host:AegisHostRuntime,id:Identity) {
  const {config,govDb:db} = host;
  const slot = config.modelSlots.find(s=>s.slotName==="router" && (s.pool ?? "prod")==="prod");
  const parent = managedRecord(db,id.runtimeEpoch,id.conversationId);
  const access = slot?.outboundAuthorized && managedAccess(db,id,slot,config.now?.() ?? Date.now());
  if (!parent || !access || !host.canUseTool(id.conversationId,"managed_read")) throw new ProjectError(409,"directory_changed");
  return {parent,files:managedFiles(access.root,parent.content_digest,
    [...config.vault.registeredSecretMarkersForAudit(),...(config.consoleCredentials?.values() ?? [])])};
}

export function referenceFile(host:AegisHostRuntime, id:Identity, ref:unknown) {
  const {path,version} = ref as {path:string;version:string};
  const {files,parent} = currentFiles(host,id);
  const contentDigest = files.verify(path,version);
  recordConversationSource(host.govDb,{...id,sourceType:"managed_input",sourceId:path,versionRef:version,
    contentDigest,title:"",parentSourceIds:[parent.record_id],now:host.config.now?.() ?? Date.now()});
  return JSON.stringify({path,version});
}

export function directoryConsole(host:AegisHostRuntime,store:ReturnType<typeof createProjectStore>,auth:Identity,
  projectId:string,revision:number,linkId:string,session:string,request?:Record<string,unknown>) {
  const {config,govDb:db} = host;
  const {runtimeEpoch,conversationId} = auth;
  const source = managedRecord(db,runtimeEpoch,conversationId);
  const denied = ():never=>{throw new ProjectError(409,"directory_changed");};
  if (request && (request.projectId!==projectId || request.revision!==revision)) return denied();
  const base = {projectId,expectedRevision:revision,receipt:randomUUID(),action:"continuity" as const};
  if (source) {
    if (source.source_id!==projectId) return denied();
    const pin = directoryPin(source);
    if (request?.mode==="directoryFiles") {
      if (!host.canUseTool(conversationId,"managed_find")) return denied();
      const {files} = currentFiles(host,auth);
      const page = files.search("",Number(request.offset ?? 0));
      return {...page,hits:page.hits.map(hit=>({...hit,artifact:!!db.prepare(`SELECT 1 FROM conversation_sources
        WHERE runtime_epoch=? AND conversation_id=? AND source_type='managed_artifact' AND source_id=? AND version_ref=?`)
        .get(runtimeEpoch,conversationId,hit.path,hit.version)}))};
    }
    if (request) {
      const grantId = request.mode==="directoryStopWrite" ? pin.write : request.mode==="directoryStopRead" ? pin.read :
        request.mode==="directoryStopDisclosure" ? pin.disclose : undefined;
      if (!grantId) return denied();
      store.save(auth,{...base,choice:{kind:"revoke",grantId}});
      return;
    }
    return {bound:true,active:host.canUseTool(conversationId,"managed_read"),write:host.canUseTool(conversationId,"managed_create"),
      future:pin.future};
  }
  const slot = config.modelSlots.find(s=>s.slotName==="router" && (s.pool ?? "prod")==="prod");
  if (config.egressPolicy?.stage!==3 || !slot?.outboundAuthorized || !config.standardProfile?.() ||
      !scopeAllows(db,auth.scopeId,"managed_read") || !scopeAllows(db,auth.scopeId,"managed_find") ||
      db.prepare("SELECT 1 FROM chat_commands WHERE runtime_epoch=? AND conversation_id=?").get(runtimeEpoch,conversationId))
    return request ? denied() : undefined;
  const target = {provider:slot.provider,modelId:slot.modelId,baseUrl:slot.baseUrl,slotName:"router"};
  if (!request) return {bound:false,target};
  const {mode,write,includeFuture,root} = request;
  if (typeof root!=="string" || typeof write!=="boolean" || typeof includeFuture!=="boolean" ||
      (write && (!includeFuture || !scopeAllows(db,auth.scopeId,"managed_create"))) ||
      (mode!=="directoryPreview" && mode!=="directoryAllow")) return denied();
  try {
    const canonical = validateVaultRoot(root,config.dataDir);
    if (!config.vaultWorkspace?.managedRoot(canonical)) return denied();
    const stat = lstatSync(canonical,{bigint:true});
    const fingerprint = sha256Hex(JSON.stringify([session,auth,linkId,projectId,revision,canonical,
      String(stat.dev),String(stat.ino),String(stat.birthtimeNs),target,write,includeFuture]));
    if (mode==="directoryPreview") return {fingerprint,root:canonical,target};
    if (request.fingerprint!==fingerprint || request.read!==true || request.disclose!==true) return denied();
    const version = includeFuture ? fingerprint :
      managedFiles(canonical,"snapshot",config.vault.registeredSecretMarkersForAudit()).snapshot();
    store.save(auth,{...base,choice:{kind:"directory",root:canonical,runtimeEpoch,conversationId,linkId,target,
      write,includeFuture,version,expiresAt:(config.now?.() ?? Date.now())+7*86400000}});
  } catch { return denied(); }
}
