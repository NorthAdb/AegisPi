import { projectWindow, projectContext, boundedProject, projectGeneration, projectText, projectVersion } from "../governance/project-fields.ts";
import type { createProjectStore } from "../governance/project-store.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import { randomUUID } from "node:crypto";
import { classifyVaultPrivacy } from "../governance/vault-privacy.ts";
import { selectChoice, type Choice } from "../governance/continuity.ts";
import { bindProjectChoice, liveProject, ordinaryProject, recordConversationSource } from "../governance/policy.ts";
import { projectRecord, rememberProjectConfirmation } from "../governance/project-disclosure.ts";
import { ProjectError } from "../governance/project-store.ts";
import type { AegisHostRuntime } from "./harness.ts";

type Project = ReturnType<ReturnType<typeof createProjectStore>["get"]>;
const slotGenerations = new WeakMap<object,string>();

export { projectContext };

export function projectDisclosure(host:AegisHostRuntime,project:Project,owner:{principalId:string;scopeId:string},
  conversationId:string,linkId:string,current:()=>boolean,guard:(data:unknown)=>void,
  session:string,confirm?:string) {
  const db = host.govDb;
  const runtimeEpoch = host.runtimeEpoch;
  const id = {...owner,conversationId,runtimeEpoch};
  const data = projectContext(project,false);
  const existing = projectRecord(db,runtimeEpoch,conversationId);
  const slot = host.config.modelSlots.find(s => s.slotName==="router" && (s.pool ?? "prod")==="prod");
  const unavailable = () => {
    if (confirm!==undefined) throw new ProjectError(409,"project_changed");
    return {available:false as const};
  };
  if (!slot?.outboundAuthorized || !current()) return unavailable();
  const destination = {provider:slot.provider,modelId:slot.modelId,baseUrl:slot.baseUrl,slotName:"router"};
  const scope = db.prepare("SELECT scope_epoch,policy_version FROM scopes WHERE scope_id=?").get(owner.scopeId);
  if (!scope) return unavailable();
  const scopeEpoch = Number(scope.scope_epoch);
  const policyVersion = Number(scope.policy_version);
  const fields = projectText(data);
  function safe() {
    try {
      for (const field of fields) if (field) {
        if (classifyVaultPrivacy(field)!=="normal") return false;
        guard(field);
      }
      return true;
    } catch { return false; }
  }
  const payload = boundedProject(data,safe);
  if (!payload) return unavailable();
  const projectId = project.projectId;
  if (!slotGenerations.has(slot)) slotGenerations.set(slot,randomUUID());
  // Bind even a preview to intervening revocations (including archive then
  // restore). Unrelated progress does not change the disclosure generation.
  const generation = projectGeneration(db, projectId,false);
  const fingerprint = sha256Hex(canonicalJson([session,id,scopeEpoch,policyVersion,generation,destination,slotGenerations.get(slot),
    projectId,linkId,data.digest]));
  if (confirm!==undefined) {
    if (existing || confirm!==fingerprint) throw new ProjectError(409,"project_changed");
    const nonce = randomUUID();
    const src = recordConversationSource(db,{...id,sourceType:"project_context",sourceId:projectId,
      versionRef:nonce,contentDigest:sha256Hex(payload),title:"",now:Date.now()});
    rememberProjectConfirmation(db,{...id,recordId:src.record_id,projectId,linkId,scopeEpoch,nonce,destination,payload,
      current:()=>current() && runtimeEpoch===host.runtimeEpoch && host.config.modelSlots.includes(slot) &&
        slot.provider===destination.provider && slot.modelId===destination.modelId && slot.baseUrl===destination.baseUrl &&
        slot.outboundAuthorized && safe() && projectGeneration(db,projectId,false)===generation &&
        db.prepare("SELECT policy_version FROM scopes WHERE scope_id=?").get(owner.scopeId)?.policy_version===policyVersion});
  }
  return {available:true as const,destination,characters:payload.length,preview:payload,
    active:!!existing && !existing.version_ref.startsWith("v26:") || confirm!==undefined,fingerprint};
}

// The client can select duration and uses, never a destination, grant identifier or payload.
export function projectContinuation(host:AegisHostRuntime, store:ReturnType<typeof createProjectStore>,
  project:Project, owner:{principalId:string;scopeId:string}, conversationId:string, linkId:string,
  session:string, guard:(field:string)=>void, selection:unknown) {
  const db = host.govDb;
  const id = {...owner,conversationId,runtimeEpoch:host.runtimeEpoch};
  const {projectId,revision} = project;
  const now = host.config.now?.() ?? Date.now();
  const existing = projectRecord(db,id.runtimeEpoch,conversationId);
  const changed = ():never => { throw new ProjectError(409,"project_changed"); };
  const save = (choice:Choice) => store.save(owner,{action:"continuity",projectId,
    expectedRevision:revision,receipt:randomUUID(),choice});
  const request = selection as Record<string,unknown> | undefined;
  if (selection !== undefined) {
    if (!request || typeof request !== "object" || request.projectId !== projectId || request.revision !== revision)
      return changed();
    if (request.mode === "withdraw" || request.mode === "stopCompression") {
      if (Object.keys(request).length !== 3) return changed();
      save({kind:"withdraw",compressionOnly:request.mode === "stopCompression"});
      return;
    }
    if (request.mode !== "allowCompression" && (existing || (request.mode !== "remember" && request.mode !== "reuse"))) return changed();
  }
  const unavailable = () => request ? changed() : undefined;
  const slot = host.config.modelSlots.find(s => s.slotName==="router" && (s.pool ?? "prod")==="prod");
  if (!slot?.outboundAuthorized || db.prepare("SELECT 1 FROM projects WHERE project_id=? AND vault_binding IS NOT NULL").get(projectId))
    return unavailable();
  const data = projectContext(project);
  const window=projectWindow(data);
  if (!window) return unavailable();
  const fields=projectText(data);
  try {
    for (const field of fields) guard(field);
    if (!ordinaryProject(db,fields)) return unavailable();
  } catch {return unavailable()}
  const preview=window.payload;
  const target = {provider:slot.provider,modelId:slot.modelId,baseUrl:slot.baseUrl,slotName:"router"};
  const version = projectVersion(db,projectId,data);
  const scope = db.prepare("SELECT scope_epoch,policy_version FROM scopes WHERE scope_id=?").get(owner.scopeId);
  if (!slotGenerations.has(slot)) slotGenerations.set(slot,randomUUID());
  const fingerprint = sha256Hex(canonicalJson([session,id,scope,projectId,linkId,revision,version,target,slotGenerations.get(slot)]));
  const use = {...owner,projectId,operation:"background" as const,version,ordinary:true,now};
  const choice = selectChoice(db,{...use,target});
  const compactTarget = {...target,slotName:"compaction"};
  const compression = !!selectChoice(db,{...use,target:compactTarget});
  if (request?.mode === "allowCompression") {
    if (Object.keys(request).length!==4 || request.fingerprint!==fingerprint || !choice || compression) return changed();
    save({kind:"grant",operation:"background",version,target:compactTarget,
      includeFuture:choice.includeFuture,expiresAt:choice.expiresAt ?? undefined});
    return;
  }
  if (request?.mode === "remember") {
    const {days,includeFuture,compaction} = request;
    if (Object.keys(request).length !== 7 || request.fingerprint !== fingerprint ||
        typeof includeFuture !== "boolean" || typeof compaction !== "boolean" ||
        !(days === null || days === 7 || days === 30)) return changed();
    save({kind:"background",conversationId,runtimeEpoch:id.runtimeEpoch,linkId,version,target,includeFuture,compaction,days});
    return;
  } else if (request && (request.mode !== "reuse" || Object.keys(request).length !== 3)) return changed();
  if (request) {
    if (!bindProjectChoice(db,id,target,now,{projectId,linkId})) return changed();
    return;
  }
  const active = !!existing && existing.version_ref.startsWith("v26:") && !!liveProject(db,existing,owner,target,now);
  return {fingerprint,preview,omitted:window.omitted,principal:owner.principalId,target,active,compression,
    permission:choice && {includeFuture:choice.includeFuture,expiresAt:choice.expiresAt}};
}
