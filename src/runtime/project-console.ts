import { learningHistory,reviewLearning,type LearningCommit } from "../governance/learning-note.ts";
import { hasInteractiveConversation } from "../governance/conversation-authority.ts";
import { projectCommands } from "../governance/local-operation.ts";
import { directoryConsole } from "./directory-console.ts";
import { rejectWebSecret } from "../capabilities/web/reader.ts";
import { CREDENTIAL_REDACTION } from "../governance/leak-scanner.ts";
import { createProjectStore, ProjectError, type ProjectAction, type ProjectCommand } from "../governance/project-store.ts";
import { sanitizeConversationText } from "./conversation-transcript.ts";
import type { AegisHostRuntime } from "./harness.ts";
import { projectSources } from "./project-sources.ts";
import { describeSource } from "../governance/project-links.ts";
import { processPending } from "../governance/project-impacts.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import type { HandoffAction } from "./project-handoff.ts";
import { projectContext, projectDisclosure, projectContinuation } from "./project-context.ts";
import { forgetProjectConfirmation, projectRecord } from "../governance/project-disclosure.ts";
import type { QuoteCheck } from "./project-quote.ts";

export { ProjectError };

export function startProjectUpdates(host:AegisHostRuntime) {
  const timer = setInterval(() => {
    try {
      for (let n=0; n<4; n++) if (!processPending(host.govDb,owner => projectSources(host,owner))) break;
    } catch {
      // A failed transaction retains the event for retry. Do not log source content.
      console.warn("project_event_pending");
    }
  }, 1500);
  timer.unref();
  return () => clearInterval(timer);
}

const actions: Record<"list" | "detail" | "save" | "search" | "highlight" | "handoff" | "context" | "study" | "withdraw" | "quote", ProjectAction[]> = {
  quote: ["read"],
  context: ["read","continuity"],
  study: ["read","entries"],
  withdraw: ["read","continuity"],
  handoff: ["read"],
  list: ["list", "read"],
  detail: ["read"],
  save: ["create", "edit", "archive", "restore", "entries", "read", "link","unlink","alerts","handle"],
  search: ["read"],
  highlight: ["list","read"],
};

export function projectConsole(host: AegisHostRuntime, principalId: string, current: () => boolean,
  consoleSecrets: readonly string[], operation: keyof typeof actions, input: unknown,
  handoff: HandoffAction, session:string, quoteCheck?: QuoteCheck, signal?: AbortSignal, direct=false) {
  const owner = { principalId, scopeId: host.config.defaultScopeId ?? "scope:default" };
  const access = projectSources(host,owner);
  const store = createProjectStore(host.govDb, (target, action) =>
    target.principalId === principalId && target.scopeId === owner.scopeId && actions[operation].includes(action) && current(), access,host.config.now);
  const invalid = () => new ProjectError(400, "invalid_project_input");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid();
  const config = host.config;
  if (operation==="study") {
    const {conversationId,runtimeEpoch,commandId,commit}=input as Record<string,unknown>;
    if (!direct || !current() || !host.isAcceptingCommands || runtimeEpoch!==host.runtimeEpoch ||
        typeof conversationId!=="string" || typeof commandId!=="string" ||
        Object.keys(input).some(k=>!["conversationId","runtimeEpoch","commandId","commit"].includes(k)) ||
        !access.resolve("conversation",conversationId)) throw invalid();
    if (commit!==undefined && (!commit || typeof commit!=="object" || Array.isArray(commit))) throw invalid();
    return {study:reviewLearning(host.govDb,{...owner,runtimeEpoch,conversationId},store,commandId,guard,
      commit as LearningCommit|undefined,principalId===(config.defaultPrincipalId ?? "owner"),config.now?.() ?? Date.now())};
  }
  if (operation === "quote") {
    if (!quoteCheck) throw new ProjectError(403,"project_forbidden");
    return quoteCheck({host, owner, session, current, guard, signal}, input as Record<string,unknown>);
  }
  if (operation === "context") {
    const {conversationId,runtimeEpoch,confirm,revoke,selection} = input as Record<string,unknown>;
    if (Object.keys(input).length !== (confirm!==undefined || revoke!==undefined || selection!==undefined ? 3 : 2) ||
        (confirm!==undefined && typeof confirm!=="string") || (revoke!==undefined && revoke!==true) ||
        typeof conversationId !== "string" ||
        !/^\d{1,20}$/.test(conversationId) || runtimeEpoch !== host.runtimeEpoch) throw invalid();
    const auth = {...owner,conversationId,runtimeEpoch};
    const request = selection as Record<string,unknown>|undefined;
    const directoryAction = typeof request?.mode==="string" && request.mode.startsWith("directory");
    const stopping = directoryAction && String(request?.mode).startsWith("directoryStop");
    if (!current() || !hasInteractiveConversation(host.govDb,auth) ||
        (!stopping && !access.resolve("conversation",conversationId))) throw new ProjectError(403,"project_forbidden");
    const link = host.govDb.prepare(`SELECT project_id,link_id FROM project_sources JOIN projects USING(project_id)
      WHERE principal_id=? AND scope_id=? AND status='active' AND kind='conversation'
        AND source_id=? AND runtime_epoch=? AND detached_at IS NULL AND entry_id IS NULL`)
      .get(principalId,owner.scopeId,conversationId,host.runtimeEpoch);
    if (!link) {
      if (confirm!==undefined || revoke || selection!==undefined) throw new ProjectError(409,"project_changed");
      return {context:null};
    }
    // File changes may prevent reading a conversation. Only withdrawal of an
    // existing grant is independent of the contents of that file.
    if (stopping && request) {
      if (typeof request.projectId!=="string" || request.projectId!==link.project_id ||
          typeof request.revision!=="number") throw invalid();
      directoryConsole(host,store,auth,request.projectId,request.revision,String(link.link_id),session,request,direct);
      return {context:null};
    }
    if (revoke) {
      const record = projectRecord(host.govDb,host.runtimeEpoch,conversationId);
      if (record?.version_ref.startsWith("v26:")) throw new ProjectError(409,"project_changed");
      if (record) forgetProjectConfirmation(host.govDb,record.record_id);
      return {context:null};
    }
    const project = store.get(owner,String(link.project_id));
    const source = project.sources.find(s => s.linkId===link.link_id);
    if (!source || !current()) {
      if (selection!==undefined || confirm!==undefined) throw new ProjectError(409,"project_changed");
      return {context:null};
    }
    if (directoryAction && request?.root) guard(request.root);
    const directory = directoryConsole(host,store,{...owner,conversationId,runtimeEpoch},project.projectId,
      project.revision,source.linkId,session,directoryAction ? request : undefined,direct,consoleSecrets,()=>current() && !signal?.aborted);
    if (directoryAction) {
      if (!current() || signal?.aborted) throw new ProjectError(403,"project_forbidden");
      if (directory instanceof Promise) return directory.then(result=>{
        if (!current() || signal?.aborted || store.get(owner,project.projectId).revision!==project.revision ||
            !access.resolve("conversation",conversationId)) throw new ProjectError(403,"project_forbidden");
        return {directory:result};
      });
      return {directory};
    }
    const continuation = projectContinuation(host,store,project,owner,conversationId,source.linkId,session,guard,selection);
    if (selection !== undefined) return {context:null};
    const history=direct && current() ? learningHistory(host.govDb,{...owner,conversationId,runtimeEpoch},
      project.projectId,source.linkId,guard,principalId===(config.defaultPrincipalId ?? "owner")) : [];
    return {context:{projectId:project.projectId,revision:project.revision,linkId:source.linkId,continuation,directory,history,
      ...projectContext(project,!!continuation?.active),disclosure:projectDisclosure(host,project,owner,conversationId,
        source.linkId,current,guard,session,confirm)}};
  }
  if (operation === "search") {
    if (!current() || !hasActiveScopeAccess(host.govDb,owner.scopeId,principalId)) throw new ProjectError(403,"project_forbidden");
    const {kind,query,offset,exactId} = input as Record<string,unknown>;
    if (typeof kind!=="string" || !["conversation","research","wiki","material","watch"].includes(kind)) throw invalid();
    if (typeof exactId==="string" && exactId.length<=512 && Object.keys(input).length===2) {
      const source = access.resolve(kind,exactId);
      return {sources:source ? [describeSource(source)] : []};
    }
    if (typeof query!=="string" || query.length>256 || typeof offset!=="number" || !Number.isSafeInteger(offset)
        || offset<0 || Object.keys(input).length!==3) throw invalid();
    return {sources: access.search(kind,query,offset).map(describeSource)};
  }
  if (operation === "highlight") {
    if (Object.keys(input).length) throw invalid();
    const ids = new Set(host.govDb.prepare(`SELECT DISTINCT project_id FROM project_impacts JOIN projects USING(project_id)
      WHERE principal_id=? AND scope_id=? AND disposition='open' AND status='active' AND alerts_enabled=1`)
      .all(principalId,owner.scopeId).map(r => r.project_id));
    const candidates = store.list(owner).filter(p => ids.has(p.projectId)).flatMap(({projectId,name}) => {
      const p = store.get(owner,projectId);
      const impact = p.impacts[0];
      const entry = impact && p.entries.find(e => e.entryId===impact.entryId);
      return impact && entry ? [{...impact,projectId,name,body:entry.body}] : [];
    });
    return {highlight:candidates.sort((a,b) => b.level-a.level || b.createdAt-a.createdAt)[0] ?? null};
  }
  if (operation === "list") {
    if (Object.keys(input).length) throw invalid();
    return { projects: store.list(owner) };
  }
  if (operation === "detail") {
    if (Object.keys(input).length !== 1 || !("projectId" in input) || typeof input.projectId !== "string" ||
        !/^project_[a-f0-9]{32}$/.test(input.projectId)) throw invalid();
    const project = store.get(owner,input.projectId);
    const hasBackground = !!host.govDb.prepare(`SELECT 1 FROM continuity_grants WHERE project_id=?
      AND operation='background' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)`)
      .get(project.projectId,host.config.now?.() ?? Date.now());
    return { project: {...project,hasBackground,
      ...(direct ? {commands:projectCommands(host.govDb,owner,project.projectId)} : {})} };
  }
  if (operation==="withdraw") {
    const {action,receipt,projectId,expectedRevision} = input as Record<string,unknown>;
    if (Object.keys(input).length!==4 || action!=="withdraw" || typeof receipt!=="string" ||
        typeof projectId!=="string" || typeof expectedRevision!=="number") throw invalid();
    guard(input);
    return store.save(owner,{action:"continuity",projectId,expectedRevision,receipt,
      choice:{kind:"withdraw",compressionOnly:false}});
  }
  function guard(value: unknown, key = "", depth = 0) {
    if (depth > 6) throw invalid();
    if (value && typeof value === "object") {
      for (const [name, item] of Object.entries(value)) guard(item, name, depth + 1);
    } else if (typeof value === "string") {
      try {
        config.webSearch?.guard(value);
        rejectWebSecret(value, [...config.vault.registeredSecretMarkersForAudit(), ...consoleSecrets,
          ...(config.consoleCredentials?.values() ?? [])]);
      } catch { throw new ProjectError(400, "project_sensitive_data"); }
      // Generated IDs contain 32 hexadecimal characters and are not prose.
      if ((key === "projectId" && /^project_[a-f0-9]{32}$/.test(value)) ||
          (["linkId","fromLinkId","impactId"].includes(key) && /^(link|impact)_[a-f0-9]{32}$/.test(value)) ||
          (depth===2 && ["id","version"].includes(key) && /^[a-zA-Z0-9:_./-]{1,512}$/.test(value)) ||
          (key === "entryId" && /^entry_[a-f0-9]{32}$/.test(value))) return;
      if (value.includes(CREDENTIAL_REDACTION) || sanitizeConversationText(value, []) !== value)
        throw new ProjectError(400, "project_sensitive_data");
    }
  }
  if (operation==="handoff") {
    const fields = input as Record<string,unknown>;
    if (typeof fields.projectId!=="string") throw invalid();
    guard(fields.target);
    const project = store.get(owner,fields.projectId);
    // Credentials may have changed since the fields were saved or previewed.
    if (Array.isArray(fields.fields)) {
      const selected = new Set(fields.fields);
      if (selected.has("goal")) guard([project.name,project.goal]);
      for (const e of project.entries) if (selected.has(e.entryId))
        guard([e.body,e.reason,e.conditions,e.match]);
    }
    const scope = host.govDb.prepare("SELECT scope_epoch,policy_version FROM scopes WHERE scope_id=?").get(owner.scopeId);
    if (!scope) throw new ProjectError(403,"project_forbidden");
    const authority = JSON.stringify([host.runtimeEpoch,owner,scope,config.modelSlots.map(
      ({slotName,provider,modelId,baseUrl}) => [slotName,provider,modelId,baseUrl])]);
    const result = handoff(project,fields,authority);
    if (!current()) throw new ProjectError(403,"project_forbidden");
    return result;
  }
  guard(input);
  return store.save(owner, input as ProjectCommand);
}
