import {historyConsole} from "./foreground/history.ts";
import {taskReview} from "./foreground/task-review.ts";
import { rootBusy } from "./extensions/local-tools.ts";
import { selectChoice } from "../governance/continuity.ts";
import { pendingReview, acknowledgeLocal, latestLocalCommand } from "../governance/local-operation.ts";
import { localGrant, authorizeOnce, localScope, observeLocalCommand } from "./foreground/lease.ts";
import { localAccount } from "./foreground/shell.ts";
import { interpreter } from "./foreground/environment.ts";
import { userInfo } from "node:os";
import { analysisOnly, workspacePaused } from "../governance/conversation-workspace.ts";
import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { sha256Hex } from "../governance/canonical.ts";
import { managedAccess, recordConversationSource } from "../governance/policy.ts";
import { directoryPin, managedRecord } from "../governance/managed-directory.ts";
import { ProjectError, type createProjectStore } from "../governance/project-store.ts";
import type { Identity } from "../governance/project-disclosure.ts";
import { managedFiles } from "../capabilities/workspace/managed-files.ts";
import { explicitGitReview,localReview } from "../capabilities/workspace/local-review.ts";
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

let reviewing=false;
export function directoryConsole(host:AegisHostRuntime,store:ReturnType<typeof createProjectStore>,auth:Identity,
  projectId:string,revision:number,linkId:string,session:string,request?:Record<string,unknown>,direct=false,
  consoleSecrets:readonly string[]=[],current:()=>boolean=()=>false) {
  const {config,govDb:db} = host;
  const {runtimeEpoch,conversationId} = auth;
  const source = managedRecord(db,runtimeEpoch,conversationId);
  const slot = config.modelSlots.find(s=>s.slotName==="router" && (s.pool ?? "prod")==="prod");
  const denied = ():never=>{throw new ProjectError(409,"directory_changed");};
  if (request && (request.projectId!==projectId || request.revision!==revision)) return denied();
  const base = {projectId,expectedRevision:revision,receipt:randomUUID(),action:"continuity" as const};
  const localAvailable = direct && localScope(db,auth.scopeId) && !analysisOnly(db,auth) && !workspacePaused(db,auth);
  // The owner can stop collection or discard optional ciphertext without
  // granting file access. Never enumerate receipts on this path.
  if (request?.mode==="directoryHistory" &&
      (request.action==="status" || request.action==="disable" || request.action==="clear")) {
    if (!direct || !current() || auth.principalId!==(config.defaultPrincipalId ?? "owner") ||
        Object.keys(request).some(k=>!["projectId","revision","mode","action"].includes(k))) return denied();
    try {return historyConsole(db,auth,request.action,undefined,[])} catch {return denied()}
  }
  if (source) {
    if (source.source_id!==projectId) return denied();
    const pin = directoryPin(source);
    const canReview=direct && auth.principalId===(config.defaultPrincipalId ?? "owner") && pin.linkId===linkId &&
      !!pin.read && !workspacePaused(db,auth) && scopeAllows(db,auth.scopeId,pin.local?"read":"managed_read");
    if (request?.mode==="directoryHistory") {
      if (!canReview || !pin.local || !current() ||
          Object.keys(request).some(k=>!["projectId","revision","mode","action","selected"].includes(k))) return denied();
      try {
        return historyConsole(db,auth,request.action,request.selected,
          [...config.vault.registeredSecretMarkersForAudit(),...consoleSecrets,...(config.consoleCredentials?.values() ?? [])]);
      } catch {return denied()}
    }
    if (request?.mode==="directoryTask") {
      if (!canReview || !pin.local || Object.keys(request).length!==3) return denied();
      return {files:taskReview(db,auth,[...config.vault.registeredSecretMarkersForAudit(),...consoleSecrets,
        ...(config.consoleCredentials?.values() ?? [])])};
    }
    if (request?.mode==="directoryPictures" || request?.mode==="directoryGit" || request?.mode==="directoryGitAccess") {
      if (!canReview || Object.keys(request).some(k=>!["projectId","revision","mode","selected"].includes(k))) return denied();
      const access=()=>managedAccess(db,auth,undefined,config.now?.() ?? Date.now());
      const initial=access();
      if (!initial) return denied();
      const pulse=request.mode==="directoryGitAccess";
      if (!pulse && reviewing) return denied();
      const valid=()=>current() && !workspacePaused(db,auth) &&
        scopeAllows(db,auth.scopeId,pin.local?"read":"managed_read") && access()?.root===initial.root &&
        managedRecord(db,runtimeEpoch,conversationId)?.record_id===source.record_id;
      const secrets=[...config.vault.registeredSecretMarkersForAudit(),...consoleSecrets,...(config.consoleCredentials?.values() ?? [])];
      if (!pulse) reviewing=true;
      const binding=JSON.stringify([source.record_id,source.content_digest]);
      const review=request.mode==="directoryGit" && (process.platform==="linux" || process.platform==="win32")
        ? explicitGitReview(initial.root,binding,secrets,request.selected,valid)
        : localReview(initial.root,binding,secrets,request.mode==="directoryPictures"?"pictures":"git",request.selected,pulse,valid);
      return review.catch(denied).finally(()=>{if (!pulse) reviewing=false});
    }
    if (pin.local && request?.mode==="directoryReview") {
      const root=db.prepare("SELECT root FROM directory_bindings WHERE binding_id=? AND generation=? AND detached_at IS NULL")
        .get(pin.binding.id,pin.binding.generation)?.root;
      if (!localAvailable || pin.linkId!==linkId || typeof root!=="string" || rootBusy(root) || !localGrant(db,auth,source,Date.now()) ||
          request.verified!==true || !acknowledgeLocal(db,auth,projectId,request.confirmation,pin.binding)) return denied();
      return;
    }
    if (pin.local && request?.mode==="directoryPulse") {
      if (!localAvailable) return denied();
      const latest = latestLocalCommand(db,auth,projectId);
      return {lastCommand:observeLocalCommand(db,auth,session) ?? latest};
    }
    if (request?.mode==="directoryInspect") {
      const {selected}=request;
      if (pin.linkId!==linkId || !Array.isArray(selected) || selected.length<1 || selected.length>2 ||
          Object.keys(request).length!==4) return denied();
      const {files}=currentFiles(host,auth);
      try {
        return {items:selected.map(row=>{
          if (!row || Object.keys(row).length!==2) return denied();
          return files.inspect(row.path,row.version);
        })};
      } catch {return denied()}
    }
    if (request?.mode==="directoryFiles") {
      if (!host.canUseTool(conversationId,"managed_find")) return denied();
      const {files} = currentFiles(host,auth);
      const page = files.search("",Number(request.offset ?? 0));
      return {...page,hits:page.hits.map(hit=>({...hit,artifact:!!db.prepare(`SELECT 1 FROM conversation_sources
        WHERE runtime_epoch=? AND conversation_id=? AND source_type='managed_artifact' AND source_id=? AND version_ref=?`)
        .get(runtimeEpoch,conversationId,hit.path,hit.version)}))};
    }
    if (request) {
      if (request.mode==="directoryStopAll") {
        if (pin.linkId!==linkId) return denied();
        const grantIds=[pin.read,pin.write,pin.disclose,pin.local?.delegate,pin.local?.directory,pin.local?.result]
          .filter((s):s is string=>!!s);
        store.save(auth,{...base,choice:{kind:"revokeDirectory",grantIds}});
        return;
      }
      const grantId = request.mode==="directoryStopWrite" ? pin.write : request.mode==="directoryStopRead" ? pin.read :
        request.mode==="directoryStopDisclosure" ? pin.disclose :
        request.mode==="directoryStopDelegate" ? pin.local?.delegate :
        request.mode==="directoryStopResult" ? pin.local?.result : undefined;
      if (!grantId || pin.linkId!==linkId) return denied();
      store.save(auth,{...base,choice:{kind:"revoke",grantId}});
      return;
    }
    if (pin.local) {
      const {binding,version,local}=pin;
      const now=config.now?.() ?? Date.now();
      const use={...auth,projectId,binding,version,ordinary:true as const,now};
      const delegate=selectChoice(db,{...use,operation:"delegate",account:localAccount()},{grantId:local.delegate,version});
      const result=local.result && slot?.outboundAuthorized ? selectChoice(db,{...use,operation:"result",target:slot},
        {grantId:local.result,version}) : undefined;
      const current=localAvailable && auth.principalId===(config.defaultPrincipalId ?? "owner") &&
        pin.linkId===linkId && delegate && slot?.outboundAuthorized && managedAccess(db,auth,slot,now,false,true);
      const details=current && slot ? {root:current.root,user:userInfo().username,
        machine:localAccount().machine,provider:slot.provider,modelId:slot.modelId} : undefined;
      return {bound:true,canReview,local:true,details,files:!!(current && managedAccess(db,auth,slot,now)),
        remember:local.remember,results:!!current && !!result?.disclosureId,
        delegateUntil:delegate?.expiresAt,resultUntil:result?.expiresAt,
        review:localAvailable ? pendingReview(db,auth,projectId) : undefined,
        active:localAvailable && host.canUseTool(conversationId,"read"),future:true,write:false};
    }
    return {bound:true,canReview,active:host.canUseTool(conversationId,"managed_read"),write:host.canUseTool(conversationId,"managed_create"),
      future:pin.future};
  }
  if (!slot?.outboundAuthorized ||
      !scopeAllows(db,auth.scopeId,"managed_read") || !scopeAllows(db,auth.scopeId,"managed_find") ||
      db.prepare("SELECT 1 FROM chat_commands WHERE runtime_epoch=? AND conversation_id=?").get(runtimeEpoch,conversationId))
    return request ? denied() : undefined;
  const target = {provider:slot.provider,modelId:slot.modelId,baseUrl:slot.baseUrl,slotName:"router"};
  if (!request) return {bound:false,target,localAvailable};
  const {mode,write,includeFuture,root} = request;
  const local = request.trust==="once" || request.trust==="remember" ?
    {account:localAccount(),files:request.files===true,results:request.results===true,remember:request.trust==="remember"} : undefined;
  if (request.trust!==undefined && (!local || !localAvailable || typeof request.files!=="boolean" || write!==local.files || includeFuture!==true ||
      typeof request.results!=="boolean")) return denied();
  if (typeof root!=="string" || typeof write!=="boolean" || typeof includeFuture!=="boolean" ||
      (write && (!includeFuture || !scopeAllows(db,auth.scopeId,"managed_create"))) ||
      (mode!=="directoryPreview" && mode!=="directoryAllow")) return denied();
  try {
    const canonical = validateVaultRoot(root,config.dataDir);
    if (!config.vaultWorkspace?.managedRoot(canonical)) return denied();
    const stat = lstatSync(canonical,{bigint:true});
    const fingerprint = sha256Hex(JSON.stringify([session,auth,linkId,projectId,revision,canonical,
      String(stat.dev),String(stat.ino),String(stat.birthtimeNs),target,write,includeFuture,local ?? null,local && ['shell-v1',interpreter] || null]));
    if (mode==="directoryPreview") return {fingerprint,root:canonical,target,...(local ? {interpreter,machine:local.account.machine,user:userInfo().username} : {})};
    if (local && request.acceptAccountRisk!==true) return denied();
    if (request.fingerprint!==fingerprint || request.read!==(local?.files ?? true) || request.disclose!==(local?.files ?? true)) return denied();
    const version = includeFuture ? fingerprint :
      managedFiles(canonical,"snapshot",config.vault.registeredSecretMarkersForAudit()).snapshot();
    store.save(auth,{...base,choice:{kind:"directory",root:canonical,runtimeEpoch,conversationId,linkId,target,
      write,includeFuture,version,...(local ? {local} : {}),expiresAt:(config.now?.() ?? Date.now())+7*86400000}});
    if (local && !local.remember) authorizeOnce(db,auth,session);
  } catch { return denied(); }
}
