import { defineTool, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { managedFiles, type ExactEdit } from "../../capabilities/workspace/managed-files.ts";
import { WorkspaceReadError } from "../../capabilities/workspace/reader.ts";
import { WorkspaceFileConflict } from "../../capabilities/workspace/console-files.ts";
import { managedRecord } from "../../governance/managed-directory.ts";
import { managedAccess, recordConversationSource } from "../../governance/policy.ts";
import type { AegisPolicyExtensionOptions, ResolveAuth } from "./policy-options.ts";

const text = {type:"string"};
const integer = {type:"integer"};
const specs = {
  managed_find: {description:"List eligible text files or search names and contents. First matching line per file. Follow nextOffset. Skipped files are not covered.",
    properties:{query:text,offset:integer},required:[]},
  managed_read: {description:"Read exact relative path by 1-based lines. Pass version for references and all later pages. Follow nextLine until null.",
    properties:{path:text,start:integer,count:integer,version:text},required:["path"]},
  managed_create: {description:"Create NEW .csv, .txt or .md. Supply content OR edit (source path, version, unique before and after). Always save edits as a different file. Read back to verify.",
    properties:{path:text,content:text,edit:{type:"object",properties:{path:text,version:text,before:text,after:text},
      required:["path","version","before","after"],additionalProperties:false}},required:["path"]},
};

export function managedTools(options:AegisPolicyExtensionOptions, resolve:ResolveAuth, now:()=>number) {
  return Object.entries(specs).map(([name,spec])=>defineTool({
    name,description:spec.description,replay:"unsafe",
    parameters:{type:"object",properties:spec.properties,required:spec.required,additionalProperties:false},
    async execute(args,api,context):Promise<ToolExecutionResult> {
      const id = String(api.conversationId);
      const guard = options.requestGuard;
      const writing = name==="managed_create";
      const auth = {...resolve(id),conversationId:id,runtimeEpoch:options.getRuntimeEpoch()};
      function access() {
        const target = options.resolveWorkspaceDestination?.(id);
        const grant = target?.outboundAuthorized && guard?.toolAllowed?.(id,name) &&
          guard.isToolTaskStillAuthorizedSync(String(api.taskId)) &&
          managedAccess(options.govDb,auth,target,now(),writing);
        if (!grant || context.abortSignal?.aborted) throw new WorkspaceReadError("managed_access_denied");
        return grant;
      }
      try {
        const {root} = access();
        const source = managedRecord(options.govDb,auth.runtimeEpoch,id)!;
        const files = managedFiles(root,source.content_digest,
          [...(options.vault?.registeredSecretMarkersForAudit() ?? []), ...(options.consoleCredentials?.values() ?? [])]);
        const a = args as {query?:string;offset?:number;path:string;version?:string;start?:number;count?:number;content?:string;edit?:ExactEdit};
        const result = name==="managed_find" ? files.search(a.query,a.offset) :
          name==="managed_read" ? files.read(a.path,a.start,a.count,a.version) :
          await files.create(a.path,a.content,a.edit,access);
        access();
        const refs = "hits" in result ? result.hits : [result];
        for (const ref of refs) recordConversationSource(options.govDb,{...auth,
          sourceType:writing ? "managed_artifact" : "managed_input",sourceId:ref.path,
          versionRef:ref.version,contentDigest:files.verify(ref.path,ref.version),title:"",
          parentSourceIds:[source.record_id],now:now()});
        return {output:[{type:"text",text:JSON.stringify(result)}]};
      } catch (error) {
        const code = error instanceof WorkspaceFileConflict ? "managed_exists: choose another name" :
          error instanceof WorkspaceReadError ? error.code : "managed_unavailable";
        return {isError:true,output:[{type:"text",text:code}]};
      }
    }
  }));
}
