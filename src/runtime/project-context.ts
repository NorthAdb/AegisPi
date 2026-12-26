import { projectContext, projectPayload, projectGeneration, projectText } from "../governance/project-fields.ts";
import type { createProjectStore } from "../governance/project-store.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import { randomUUID } from "node:crypto";
import { classifyVaultPrivacy } from "../governance/vault-privacy.ts";
import { recordConversationSource } from "../governance/policy.ts";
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
  const data = projectContext(project);
  const existing = projectRecord(db,runtimeEpoch,conversationId);
  const slot = host.config.modelSlots.find(s => s.slotName==="router" && (s.pool ?? "prod")==="prod");
  const unavailable = () => {
    if (confirm!==undefined) throw new ProjectError(409,"project_changed");
    return {available:false as const};
  };
  if (!slot?.outboundAuthorized || host.config.egressPolicy?.stage!==3 || !current()) return unavailable();
  const destination = {provider:slot.provider,modelId:slot.modelId,baseUrl:slot.baseUrl,slotName:"router"};
  const scope = db.prepare("SELECT scope_epoch,policy_version FROM scopes WHERE scope_id=?").get(owner.scopeId);
  if (!scope) return unavailable();
  const scopeEpoch = Number(scope.scope_epoch);
  const policyVersion = Number(scope.policy_version);
  const payload = projectPayload(data);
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
  if (payload.length>6000 || !safe()) return unavailable();
  const projectId = project.projectId;
  if (!slotGenerations.has(slot)) slotGenerations.set(slot,randomUUID());
  // Bind even a preview to intervening revocations (including archive then
  // restore). Unrelated progress does not change the disclosure generation.
  const generation = projectGeneration(db, projectId);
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
        slot.outboundAuthorized && safe() && projectGeneration(db,projectId)===generation &&
        db.prepare("SELECT policy_version FROM scopes WHERE scope_id=?").get(owner.scopeId)?.policy_version===policyVersion});
  }
  return {available:true as const,destination,characters:payload.length,preview:payload,
    active:!!existing || confirm!==undefined,fingerprint};
}
