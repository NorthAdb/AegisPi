import type { DatabaseSync } from "node:sqlite";
import { lstatSync, mkdtempSync, realpathSync, rmdirSync } from "node:fs";
import { hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { selectChoice } from "../../governance/continuity.ts";
import { localOperation, type LocalCall } from "../../governance/local-operation.ts";
import type { VaultDestination } from "../../governance/policy.ts";
import { foreground } from "./command.ts";
import { diagnostics, restrictedPath } from "./output.ts";
import { ordinaryPath, checkOrdinaryText } from "../../capabilities/workspace/managed-files.ts";
import { interpreter, environment } from "./environment.ts";

export function localAccount() {
  const {uid,username,homedir} = userInfo();
  return {machine:hostname(),user:JSON.stringify([uid,username,homedir])};
}

export type CommandAuthority = {
  binding:{id:string;generation:number}; version:string; delegate:string;
  result?:{grantId:string;target:VaultDestination};
  recheck?:string;
  checkChanges?(needsEffectCheck:boolean):Promise<boolean>;
  secrets?():readonly string[];
  root:string; signal:AbortSignal;
  // Host checks the original request, session, local foreground and tool set.
  current():boolean;
};

export type CommandInput = {command:string;args?:string[];cwd?:string;timeoutMs?:number;verification?:boolean};

import { commandText,direct } from "./invocation.ts";
export { commandText } from "./invocation.ts";

// A guard against recognizable mistakes, never a sandbox for same-account code.
function location(root:string,input:CommandInput,secrets:readonly string[]) {
  const {cwd=".",timeoutMs=30000} = input;
  const command=commandText(input);
  if (Object.keys(input).some(key=>!["command","args","cwd","timeoutMs","verification"].includes(key)) ||
      (input.verification!==undefined && typeof input.verification!=="boolean") ||
      typeof command!=="string" || !command.trim() || Buffer.byteLength(command)>2048 ||
      !Number.isInteger(timeoutMs) || timeoutMs<1 || timeoutMs>120000 ||
      typeof cwd!=="string" || (cwd!=="." && !ordinaryPath(cwd))) throw Error();
  checkOrdinaryText(command,secrets);
  checkOrdinaryText(cwd,secrets);
  if (restrictedPath.test(command) || /[\x00-\x1f\x7f]|\b(?:sudo|runas|ssh|scp|curl|wget|iwr|iex|invoke-webrequest|invoke-expression|set-executionpolicy|start-process|remove-item|del|rd|rm|rmdir|format|mkfs|shutdown|deploy|publish|push|install|uninstall|npx|pipx|choco|winget|apt|set-content|out-file)\b|\bgit\s+(?:reset|restore|checkout|clean|rebase|stash|switch|pull|clone)\b|\bnpm\s+(?:ci|i|exec)\b|\b(?:yarn|pnpm)\s+add\b|(?:^|[\\/\s'"])(?:\.env|\.ssh|\.npmrc|raw|wiki|AegisWiki|_conflicts|pi-durable|aegis-gov)\b|(?:^|[^2])>(?![>&])/i.test(command)) throw Error();
  let path=root;
  if (cwd!==".") for (const part of cwd.split("/")) {
    if (!part || /[:*?"<>|\x00-\x1f]|[ .]$/.test(part)) throw Error();
    path=join(path,part);
    if (!lstatSync(path).isDirectory() || realpathSync.native(path)!==path) throw Error();
  }
  const stat=lstatSync(path,{bigint:true});
  if (!stat.isDirectory() || !stat.ino || realpathSync.native(path)!==path) throw Error();
  const program=direct(input);
  return {path,identity:JSON.stringify([String(stat.dev),String(stat.ino),String(stat.birthtimeNs),program ?? null]),
    ...(program ? {argv:program.argv} : {})};
}

export async function runCommand(db:DatabaseSync,call:LocalCall,auth:CommandAuthority,input:CommandInput) {
  const {binding,version,delegate,root,signal} = auth;
  const account = localAccount();
  const secrets = ()=>auth.secrets?.() ?? [];
  const {timeoutMs=30000} = input;
  let command:string;
  try {command=commandText(input)} catch {return {status:"denied",cleanup:"not_started"} as const}
  const inspect = ()=>{try {return location(root,input,secrets());} catch {return null;}};
  const cwd = inspect();
  const env = environment("<temporary>");
  const operation = localOperation(db,call,{binding,version,delegate,command:command ?? null,cwd,timeoutMs,env,interpreter,account,verification:input.verification===true,
    relative:input.cwd ?? ".",result:auth.result?.grantId ?? null},cwd ? {command:command.trim(),cwd:cwd.path} : undefined,auth.recheck);
  function permitted(deliver=false) {
    try {
      const use = {...call,binding,version,ordinary:true,now:Date.now()};
      if (signal.aborted || !auth.current() ||
          !selectChoice(db,{...use,operation:"delegate",account:localAccount()},{grantId:delegate,version}) ||
          db.prepare("SELECT root FROM directory_bindings WHERE binding_id=? AND generation=? AND detached_at IS NULL")
            .get(binding.id,binding.generation)?.root!==root) return false;
      return !deliver || !!(auth.result && selectChoice(db,{...use,operation:"result",target:auth.result.target},
        {grantId:auth.result.grantId,version})?.disclosureId);
    } catch { return false; }
  }
  if (!permitted() || (auth.recheck && (input.verification!==true || !permitted(true)))) return {status:"denied"} as const;
  if (!operation.admit()) return {status:"blocked",prior:operation.status()} as const;
  const notStarted = () => {
    operation.finish(false,"local_denied_not_started");
    return {status:"denied",cleanup:"not_started"} as const;
  };
  if (!cwd) return notStarted();
  const controller = new AbortController();
  const monitor = setInterval(()=>{ if (!permitted()) controller.abort("revoked"); },100);
  let released = false;
  let created: string | undefined;
  try {
    let scratch: string;
    try {
      created = mkdtempSync(join(tmpdir(),"aegis-local-"));
      scratch = realpathSync.native(created);
    } catch { return notStarted(); }
    const receipt = await foreground({cwd:cwd.path,scratch,command,program:input.command,argv:cwd.argv,capture:true,timeoutMs,
      diagnosticFile:/^node --test --test-reporter=tap ([\w.-]{1,64})$/.exec(command)?.[1],
      signal:AbortSignal.any([signal,controller.signal]),
      authorizeRelease:()=>released=inspect()?.identity===cwd.identity && environment('<temporary>').PATH===env.PATH && permitted() && operation.release()});
    const {status,cleanup,code,output} = receipt;
    if (!released && status==="denied" && cleanup!=="unknown") return notStarted();
    // Remain durably unknown until the effect check and terminal transition agree.
    const changed = status==="exited" && cleanup==="verified" &&
      !!(await auth.checkChanges?.(code!==0 || !auth.result));
    operation.finish(released,"local_"+status+"_"+cleanup+(code===undefined ? "" : "/"+code),changed);
    const local = {status,cleanup,code,operation:operation.key,interpreter,account,root};
    // Only this projection may go to the caller's model delivery check.
    if (status!=="exited" || cleanup!=="verified") return local;
    if (!permitted(true)) {
      operation.projected("withheld");
      return local;
    }
    const checked = output && diagnostics(output,secrets());
    const disposition=checked && "reason" in checked ? checked.reason ?? "withheld" : "prepared";
    operation.projected(disposition);
    return {...local,disposition,projection:{code,tap:checked && "tap" in checked ? checked.tap : undefined,
      diagnostics:checked && "tap" in checked ? {omitted:checked.omitted} : checked}};
  } finally {
    clearInterval(monitor);
    if (created) {
      try { rmdirSync(created); } catch { /* Never recursively remove child-created objects. */ }
    }
  }
}
