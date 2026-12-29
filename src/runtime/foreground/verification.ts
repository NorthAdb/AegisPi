import { lstatSync, realpathSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { join, posix } from "node:path";
import { withoutComments, fileVersion, type Evidence } from "./files.ts";
import { ordinaryPath } from "../../capabilities/workspace/managed-files.ts";
import { sha256Hex } from "../../governance/canonical.ts";

export type Repair = {
  operation:string; stamp:string; references:Set<string>;
  reads:Map<string,{request:string;version:string}>;
  edits:Map<string,{linked:boolean;original:string;current:string;before:string;after:string;request:string}>;
};

// Bounded hints from this invocation, locations in approved diagnostics and
// native reads of already linked files. Never open files based on hints.
export function references(cwd:string,text:string,paths=new Set<string>()) {
  for (const token of text.replaceAll("\\","/").split(/[\s"'(),:;=[\]<>]+/)) {
    if (paths.size>=512) break;
    if (token && token.length<=512 && !token.startsWith("/")) paths.add(posix.join(cwd,token));
  }
  return paths;
}

// Discovery can precede a failed check. Keep only explicit relative references,
// never the file contents or a read credit for the subsequent repair.
export type Discovery = Map<string,{version:string;links:Set<string>}>;
export function rememberLinks(files:Discovery,{path,version}:Evidence,text:string) {
  const links=new Set<string>();
  for (const match of withoutComments(text).matchAll(/(["'])(\.\.?\/[\p{L}\p{N}_.\/-]{1,508})\1/gu)) {
    const target=posix.join(posix.dirname(path),match[2]!);
    if (target.length<=512 && !target.startsWith("../") && target!==path) links.add(target);
    if (links.size>=64) break;
  }
  files.delete(path);
  if (!links.size) return;
  if (files.size>=32) files.delete(files.keys().next().value!);
  files.set(path,{version,links});
}

export function entryLinks(files:Discovery,root:string,cwd:string,command:string,paths:Set<string>) {
  // One literal entry after the program and optional flags. No shell expansion,
  // diagnostic text, recursive imports or filesystem access here.
  const arg=/^[\w./-]+(?:\s+--?[\w-]+)*\s+([\p{L}\p{N}_.\/-]+)$/u.exec(command.trim())?.[1];
  if (!arg || arg.startsWith("/") || arg.startsWith("-")) return;
  const entry=posix.join(cwd,arg);
  const seen=files.get(entry);
  if (!seen || !paths.has(entry)) return;
  const absolute=join(root,entry);
  return (file:string,version:string)=>{
    if (file===absolute && seen.version===version)
      for (const link of seen.links) if (paths.size<512) paths.add(link);
  };
}

export function observeRepair(pending:Iterable<Repair>, name:string, seen:Evidence, request:string, text:string) {
  const {path,version,originalBody:before,currentBody:after}=seen;
  const candidates=Array.from(pending);
  const linked=candidates.filter(r=>r.references.has(path));
  for (const repair of candidates) {
    if (name==="read") {
      repair.reads.set(path,{request,version});
      if (linked.includes(repair)) references(posix.dirname(path),withoutComments(text),repair.references);
      continue;
    }
    const read=repair.reads.get(path);
    if (name!=="edit" || !before || !after || !read || read.request===request) continue;
    const prior=repair.edits.get(path);
    if (prior && prior.current!==read.version) continue;
    // Account for every verified delta, but credit at most one failure.
    repair.edits.set(path,{linked:linked.length===1 && linked[0]===repair,
      original:prior?.original ?? read.version,current:version,before:prior?.before ?? before,after,request});
    repair.reads.delete(path);
  }
}

// Compare local metadata within the ordinary disclosure grant. Never send names or
// contents to the model. No evidence about effects outside the observed tree.
export async function verificationStamp(root:string, allowed:()=>boolean, repair?:Repair,
  observeEntry?:(file:string,version:string)=>void) {
  // Reconstruct the previous stamp in memory, substituting only verified
  // edits whose post-write versions are still present. No file is reverted.
  const edits=new Map(Array.from(repair?.edits ?? [],([path,edit])=>[join(root,path),edit]));
  const previous:string[]=[];
  const entries:string[]=[];
  const deadline=performance.now()+3000;
  const queue=[root];
  let checked=0;
  try {
    while (queue.length) {
      const dir=queue.pop()!;
      if (performance.now()>deadline || realpathSync.native(dir)!==dir) return;
      if (performance.now()-checked>=100 || !checked) {
        if (!allowed()) return;
        checked=performance.now();
      }
      for await (const entry of await opendir(dir)) {
        if (entries.length>=20000 || performance.now()>deadline ||
            (entries.length%128===0 && !allowed())) return;
        const path=join(dir,entry.name);
        if (path.length>4096 || entry.name.includes("\uFFFD")) return;
        const s=lstatSync(path,{bigint:true});
        const {version}=fileVersion(s);
        if (s.isFile() && s.nlink===1n) observeEntry?.(path,version);
        const leaf=(value:string)=>sha256Hex(JSON.stringify([path,value,String(s.mode)]));
        const current=leaf(version);
        entries.push(current);
        if (repair) {
          const edit=edits.get(path);
          if (edit && edit.current!==version) return;
          previous.push(edit ? leaf(edit.original) : current);
          edits.delete(path);
        }
        // Installed dependencies and Git objects can dwarf the source tree.
        // Include directory metadata, never follow links or traverse stores.
        if (s.isDirectory() && path!==join(root,".git","objects")) {
          if (path.length-root.length-1>512) return;
          // Only metadata for Git and common build caches. Native disclosure
          // still refuses hidden paths; respect restricted names at every depth.
          if (ordinaryPath(entry.name) || path===join(root,".git") ||
              /^\.(?:cache|gradle|pytest_cache|mypy_cache|next|turbo)$/i.test(entry.name)) queue.push(path);
        }
      }
    }
    if (repair && (edits.size || sha256Hex(previous.sort().join(""))!==repair.stamp)) return;
    return sha256Hex(entries.sort().join(""));
  } catch { return; }
}
