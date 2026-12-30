import type {DatabaseSync} from "node:sqlite";
import {relative} from "node:path";
import {checkOrdinaryText,ordinaryPath} from "../../capabilities/workspace/managed-files.ts";
import {readReviewBytes,listWorkspaceFilePaths} from "../../capabilities/workspace/reader.ts";
import {managedAccess} from "../../governance/policy.ts";
import {workspacePaused,analysisOnly} from "../../governance/conversation-workspace.ts";
import type {Identity} from "../../governance/project-disclosure.ts";
import {localDirectory,localGrant,currentLocalSubmission,localScope} from "./lease.ts";
import {inspect} from "./files.ts";

type Point={version:string;digest:string;size:number}|{version:"";digest:undefined;size:0};
type Change={receipt:string;before?:string;from:string;after:string;to:string};
type Observations={id:Identity;source:string;key:string;first:number;start:Map<string,Point>;end?:Map<string,Point>;
  writes:Map<string,Change[]>;command:Set<string>;limited:boolean};
const tasks=new WeakMap<DatabaseSync,Map<number,Observations>>();
const limit=64;
function allowed(db:DatabaseSync,id:Identity) {
  if (!localScope(db,id.scopeId) || workspacePaused(db,id) || analysisOnly(db,id)) return;
  const source=localDirectory(db,id.runtimeEpoch,id.conversationId);
  if (!source || !localGrant(db,id,source,Date.now())) return;
  const access=managedAccess(db,id,undefined,Date.now());
  if (access?.pin.local) return {root:access.root,source:source.record_id};
}

function point(root:string,path:string,secrets:readonly string[],known=false):Point {
  checkOrdinaryText(path,secrets);
  // Only report an absent path if the same task already observed safe text.
  // Invalid entities, denied reads and links must remain unknown.
  const {version}=inspect(root,path,known);
  if (!version) return {version:"",digest:undefined,size:0};
  const file=readReviewBytes(root,path,262144);
  checkOrdinaryText(new TextDecoder("utf8",{fatal:true,ignoreBOM:true}).decode(file.bytes),secrets);
  if (version!==inspect(root,path,false).version) throw Error("file_version_changed");
  return {version,digest:file.contentDigest,size:file.sizeBytes};
}

function capture(task:Observations,root:string,secrets:readonly string[],end:boolean) {
  const items=new Map<string,Point>();
  const deadline=performance.now()+250;
  let remaining=4*1024*1024;
  const names=new Set([...task.writes.keys(),...task.command]);
  if (!end) {
    try {
      for (const path of listWorkspaceFilePaths(root,{mayRead:ordinaryPath,mayWalk:ordinaryPath})) names.add(path);
    } catch {task.limited=true}
  }
  for (const path of names) {
    if (performance.now()>deadline || items.size>=limit || remaining<=0) {task.limited=true;break}
    try {
      const item=point(root,path,secrets,end && task.start.has(path));
      remaining-=item.size;
      items.set(path,item);
    } catch {task.limited=true}
  }
  return items;
}

// Volatile bounded evidence, never a grant. Only hashes survive the sample.
export function sampleTask(db:DatabaseSync,id:Identity,first:number,secrets:()=>string[],end=false) {
  try {
    const all=tasks.get(db) ?? new Map<number,Observations>();
    if (!end && all.has(first)) return;
    const lease=currentLocalSubmission(db,id);
    if (!lease) return;
    const access=allowed(db,id);
    if (!access) return;
    if (end) {
      const t=all.get(first);
      if (t && !t.end && t.source===access.source && t.key===lease.chatKey)
        t.end=capture(t,access.root,secrets(),true);
      return;
    }
    const task:Observations={id,first,key:lease.chatKey,source:access.source,start:new Map(),
      writes:new Map(),command:new Set(),limited:false};
    task.start=capture(task,access.root,secrets(),false);
    if (all.size>=16) all.delete(all.keys().next().value!);
    all.set(first,task);
    tasks.set(db,all);
  } catch { /* Observation must never replay or modify the task. */ }
}

export function observeWrites(db:DatabaseSync,id:Identity,source:string,key:string) {
  const task=Array.from(tasks.get(db)?.values() ?? []).findLast(t=>t.key===key && sameContext(t,id,source) && !t.end);
  if (!task) return;
  return {
    direct(path:string,change:Change) {
      const list=task.writes.get(path) ?? [];
      if (list.length>=limit || (!list.length && task.writes.size>=limit)) {task.limited=true;return}
      list.push(change);
      task.writes.set(path,list);
    },
    command(root:string,files:string[],incomplete:boolean) {
      if (incomplete) task.limited=true;
      for (const file of files) {
        const path=relative(root,file).replaceAll("\\","/");
        if (task.command.size<limit && ordinaryPath(path)) task.command.add(path);
        else task.limited=true;
      }
    }
  };
}

function sameContext(t:Observations,id:Identity,source:string) {
  return t.source===source && t.id.principalId===id.principalId && t.id.scopeId===id.scopeId &&
    t.id.runtimeEpoch===id.runtimeEpoch && t.id.conversationId===id.conversationId;
}

function continuous(prior:{version:string;to?:string},write:Change) {
  return prior.version===write.from && prior.to===write.before;
}

// Only the last receipt can anchor a complete comparison. Replacing a file
// with identical bytes still breaks continuity when its identity changes.
export function editSpan(db:DatabaseSync,id:Identity,source:string,path:string,receipt:string) {
  for (const task of tasks.get(db)?.values() ?? []) {
    if (!sameContext(task,id,source) || !task.end || task.command.has(path)) continue;
    const writes=task.writes.get(path);
    if (!writes || writes.length>16 || writes.at(-1)?.receipt!==receipt) continue;
    const first=writes[0]!,last=writes.at(-1)!;
    const start=task.start.get(path),end=task.end.get(path);
    if (!first.before || !end || end.digest!==last.after || end.version!==last.to) return;
    for (let i=1;i<writes.length;i++) {
      const prior=writes[i-1]!;
      if (!continuous({version:prior.to,to:prior.after},writes[i]!)) return;
    }
    return {writes,task:start?.version===first.from && start.digest===first.before};
  }
}

export function taskReview(db:DatabaseSync,id:Identity,secrets:readonly string[],key?:string) {
  const access=allowed(db,id);
  if (!access) return;
  const task=Array.from(tasks.get(db)?.values() ?? []).findLast(t=>sameContext(t,id,access.source) &&
    (key===undefined || t.key===key));
  if (!task) return;
  let limited=task.limited;
  const rows=[];
  const deadline=performance.now()+250;
  for (const path of new Set([...task.writes.keys(),...task.command])) {
    if (performance.now()>deadline || rows.length>=limit) {limited=true;break}
    try {
      const start=task.start.get(path),end=task.end?.get(path);
      const current=point(access.root,path,secrets,!!start || !!end?.digest);
      const writes=task.writes.get(path) ?? [];
      if (writes.some(w=>!db.prepare("SELECT 1 FROM project_receipts WHERE principal_id=? AND scope_id=? AND receipt=? AND local_object=? AND action='local_file_verified'").get(id.principalId,id.scopeId,w.receipt,path))) {limited=true;continue}
      const segments:Array<{from?:string;to:string;count:number;version:string}>=[];
      for (const write of writes) {
        const prior=segments.at(-1);
        if (prior && continuous(prior,write)) {
          prior.to=write.after;prior.version=write.to;prior.count++;
        } else segments.push({from:write.before,to:write.after,version:write.to,count:1});
      }
      rows.push({path,command:task.command.has(path),start:start?.digest,end:end?.digest,
        absentAtEnd:end?.version==="",absentNow:current.version==="",size:current.digest ? current.size : undefined,
        current:current.digest,changedSince:end ? current.version!==end.version || current.digest!==end.digest : undefined,
        segments:segments.map(({from,to,count})=>({from,to,count}))});
    } catch {limited=true}
  }
  return {first:task.first,limited,ended:!!task.end,rows};
}
