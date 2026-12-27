import { type ToolRegistration } from "@earendil-works/pi-durable";
import { fileEnvironment } from "../foreground/exec.ts";
import { managedAccess, recordConversationSource } from "../../governance/policy.ts";
import { managedRecord } from "../../governance/managed-directory.ts";
import { sha256Hex } from "../../governance/canonical.ts";
import { currentLocalSubmission } from "../foreground/lease.ts";
import { nativeDefinitions, nativeFiles } from "../foreground/files.ts";
import { projectTest } from "../foreground/project-test.ts";
import type { AegisPolicyExtensionOptions, ResolveAuth } from "./policy-options.ts";

export function localTools(options:AegisPolicyExtensionOptions,resolve:ResolveAuth):ToolRegistration[] {
  const db = options.govDb;
  const test = {name:"project_test",description:"Run one *.test.cjs in the project root. Use a 1-41 character ASCII stem (letters, digits, underscores, non-leading hyphens). Credential-like names may be refused. Only a checked summary may be returned.",
    parameters:{type:"object",properties:{file:{type:"string"}},required:["file"],additionalProperties:false}};
  return [...nativeDefinitions(),test].map(definition=>({
    ...definition,replay:"unsafe",callers:["model"],
    async execute(args,api,context) {
      const name = definition.name;
      const conversationId = String(api.conversationId);
      const taskId = String(api.taskId);
      const id = {...resolve(conversationId),runtimeEpoch:options.getRuntimeEpoch(),conversationId};
      const guard = options.requestGuard;
      const denied = {isError:true,output:[{type:"text" as const,text:"local_unavailable"}]};
      try {
        const lease = currentLocalSubmission(db,id);
        const source = managedRecord(db,id.runtimeEpoch,conversationId);
        const target = options.resolveWorkspaceDestination?.(conversationId);
        if (!lease || !source || api.caller!=="model" || !target?.outboundAuthorized || !guard?.toolRequestId(taskId)) return denied;
        const access = managedAccess(db,id,target,Date.now(),name!=="read");
        if (!access?.pin.local) return denied;
        const execution = await options.resolveExecutionRootTaskId?.(conversationId,taskId);
        const chat = db.prepare(`SELECT submission_id FROM chat_commands WHERE principal_id=? AND runtime_epoch=?
          AND conversation_id=? AND chat_key=? AND status='ADMITTED'`).get(id.principalId,id.runtimeEpoch,conversationId,lease.chatKey);
        if (!chat?.submission_id || chat.submission_id!==lease.submissionId || !execution?.startsWith("run:"+conversationId+":subs:"+chat.submission_id+":first:")) return denied;
        const current = ()=>!context.abortSignal?.aborted && guard.isToolTaskStillAuthorizedSync(taskId) &&
          guard.toolAllowed?.(conversationId,name)===true && currentLocalSubmission(db,id)===lease;
        const check = ()=>{ if (!current()) throw Error("local_authority_lost"); };
        check();
        const {pin,root} = access;
        const record = (sourceType:string,sourceId:string,versionRef:string,contentDigest:string)=>{
          check();
          recordConversationSource(db,{...id,sourceType,sourceId,versionRef,contentDigest,
            title:"",parentSourceIds:[source.record_id],now:Date.now()});
        };
        if (name==="project_test") {
          const {delegate,result} = access.pin.local;
          const file = (args as {file:string}).file;
          lease.lastTest = {status:"pending"};
          const receipt = await projectTest(db,{...id,projectId:source.source_id,taskId,callId:api.callId},{
            root,binding:pin.binding,
            version:pin.version,delegate,current,signal:context.abortSignal ?? new AbortController().signal,
            result:result ? {grantId:result,target} : undefined
          },file).catch(error=>{
            // A failed receipt write may follow a real dispatch. Never infer non-execution.
            lease.lastTest = {status:"unknown"};
            throw error;
          });
          const tap = "projection" in receipt ? receipt.projection?.tap : undefined;
          lease.lastTest = {status:receipt.status,cleanup:"cleanup" in receipt ? receipt.cleanup : undefined,
            code:"code" in receipt ? receipt.code : undefined,
            passed:tap?.passed,failed:tap?.failed};
          if (!("projection" in receipt) || !receipt.projection) return denied;
          const text = JSON.stringify(receipt.projection);
          record("local_test",receipt.operation,pin.version,sha256Hex(text));
          return {output:[{type:"text",text}]};
        }
        const tool = nativeFiles({root,check,secrets:()=>[...(options.vault?.registeredSecretMarkersForAudit() ?? []),
          ...(options.consoleCredentials?.values() ?? [])],
          record:({path,version,after})=>record("native_file",path,version,after ?? version)},lease).find(t=>t.name===name);
        if (!tool) return denied;
        return await tool.execute(args,{...api,env:fileEnvironment(root)},context);
      } catch { return denied; }
    },
  }));
}
