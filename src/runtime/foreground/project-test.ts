import type { DatabaseSync } from "node:sqlite";
import { mkdtempSync, realpathSync, rmdirSync } from "node:fs";
import { hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { selectChoice } from "../../governance/continuity.ts";
import { localOperation, type LocalCall } from "../../governance/local-operation.ts";
import type { VaultDestination } from "../../governance/policy.ts";
import { foreground } from "./command.ts";
import { interpreter, win } from "./environment.ts";

export function localAccount() {
  const {uid,username,homedir} = userInfo();
  return {machine:hostname(),user:JSON.stringify([uid,username,homedir])};
}

export type TestAuthority = {
  binding:{id:string;generation:number}; version:string; delegate:string;
  result?:{grantId:string;target:VaultDestination};
  root:string; signal:AbortSignal;
  // Host checks the original request, session, local foreground and tool set.
  current():boolean;
};

export async function projectTest(db:DatabaseSync,call:LocalCall,auth:TestAuthority,file:string) {
  const {binding,version,delegate,root,signal} = auth;
  const account = localAccount();
  const command = typeof file==="string" && /^[a-zA-Z0-9_][\w-]{0,40}\.test\.cjs$/.test(file)
    ? "node --test --test-reporter=tap "+file+(win ? "; exit $LASTEXITCODE" : "") : null;
  const operation = localOperation(db,call,{binding,version,delegate,command,interpreter,account,
    result:auth.result?.grantId ?? null});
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
  if (!permitted()) return {status:"denied"} as const;
  if (!operation.admit()) return {status:"blocked",prior:operation.status()} as const;
  const notStarted = () => {
    operation.finish(false,"local_denied_not_started");
    return {status:"denied",cleanup:"not_started"} as const;
  };
  if (!command) return notStarted();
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
    const receipt = await foreground({cwd:root,scratch,command,diagnosticFile:file,timeoutMs:30000,
      signal:AbortSignal.any([signal,controller.signal]),
      authorizeRelease:()=>released=permitted() && operation.release()});
    const {status,cleanup,code,output} = receipt;
    operation.finish(released,"local_"+status+"_"+cleanup+(code===undefined ? "" : "/"+code));
    const local = {status,cleanup,code,operation:operation.key,interpreter,account,root};
    // Only this projection may go to the caller's model delivery check.
    if (status!=="exited" || cleanup!=="verified" || !permitted(true)) return local;
    return {...local,projection:{code,tap:output?.stdout.tap}};
  } finally {
    clearInterval(monitor);
    if (created) {
      try { rmdirSync(created); } catch { /* Never recursively remove child-created objects. */ }
    }
  }
}
