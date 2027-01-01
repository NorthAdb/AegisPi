import { lstatSync, realpathSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { join, posix } from "node:path";
import { withoutComments, fileVersion, type Evidence } from "./files.ts";
import { ordinaryPath } from "../../capabilities/workspace/managed-files.ts";
import { sha256Hex } from "../../governance/canonical.ts";

export type RepairReads = {
  sequence:number;
  files:Map<string,{sequence:number;request:string;version:string;imports?:Set<string>}>;
};
export type Repair = {
  operation:string; stamp:string; references:Set<string>; modules?:Set<string>;
  afterRead:number;
  newLinks?:{request:string;paths:Set<string>};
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

// The host verified every component of cwd. Only leading parents can be
// resolved against that known chain. Never collapse a path through a link.
export function invocationReferences(cwd:string,command:string,args?:readonly string[]) {
  if (!args) return references(cwd,command);
  const paths=new Set<string>();
  const first=args.findIndex(arg=>!arg.startsWith("-"));
  // Only skip switches known not to consume the next argument as a value.
  if (first<0 || args.slice(0,first).some(arg=>!["--","--test","--check","--no-warnings","-B","-u","-I"].includes(arg))) return paths;
  const raw=args[first]!;
  if (raw.length>512 || /[:\\\x00-\x1f]/.test(raw)) return paths;
  const segments=cwd==="." ? [] : cwd.split("/");
  const parts=raw.split("/");
  while (parts[0]==="." || parts[0]==="..") {
    if (parts.shift()===".." && !segments.pop()) return paths;
  }
  if (parts.some(part=>!part || part==="." || part==="..")) return paths;
  const path=[...segments,...parts].join("/");
  if (ordinaryPath(path)) paths.add(path);
  return paths;
}

export function diagnosticReferences(root:string,cwd:string,text:string,paths:Set<string>) {
  const prefix=root.replaceAll("\\","/")+"/";
  const normalized=text.replaceAll("\\","/");
  function absolute(location:string) {
    if (!location.startsWith(prefix)) return;
    const file=location.slice(prefix.length);
    if (file.length<=512 && !file.split("/").some(part=>!part || part==="." || part==="..")) paths.add(file);
  }
  const locations=/(?:^|[\s"'(,])((?:[A-Za-z]:)?[^\s"'(),:]+)(?=:\d+|\(\d+,\d+\))/g;
  for (const [,location] of normalized.matchAll(locations)) {
    if (!location || paths.size>=512) break;
    if (/^(?:[A-Za-z]:)?\//.test(location)) absolute(location);
    else references(cwd,location,paths);
  }
  // Python traceback frames quote paths with spaces. Do not guess a shell's
  // working directory from a relative frame or from commands such as cd.
  const frames=/^  File "([^"\r\n]+)", line [1-9]\d*(?:, in [^\r\n]+)?$/gm;
  for (const [,location] of normalized.matchAll(frames)) {
    if (!location || paths.size>=512) break;
    absolute(location);
  }
}

function imports(path:string,source:string) {
  const dir=posix.dirname(path);
  if (!/\.[cm]?js$/.test(path)) return;
  const links=new Set<string>();
  for (const match of source.matchAll(/\brequire\s*\(\s*(["'])(\.\.?\/[\p{L}\p{N}_.\/-]{1,508})\1\s*\)/gu)) {
    if (links.size>=64) break;
    const target=posix.join(dir,match[2]!);
    if (!posix.extname(target)) links.add(target+".js");
  }
  return links;
}

// Discovery can precede a failed check. Keep only explicit relative references,
// never the file contents or a read credit for the subsequent repair.
export type Discovery = Map<string,{version:string;links:Set<string>}>;
// Discovery is only a reason to pause a write. Walk backwards over the
// bounded set of files already read, never opening or authorizing a path.
export function missingDependency(files:Discovery,repair:Repair,path:string) {
  const needed=new Set([path]);
  for (const target of needed) {
    for (const [file,{links}] of files) {
      if (needed.has(file) || !links.has(target)) continue;
      if (repair.references.has(file)) return file;
      needed.add(file);
    }
  }
}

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

export function repairRead(reads:RepairReads,path:string,request:string,selected?:Repair) {
  const read=reads.files.get(path);
  if (!read || read.request===request || read.sequence<=(selected?.afterRead ?? 0)) return;
  const last=selected?.edits.get(path);
  if (!last || last.current===read.version) return read;
}

export function observeRepair(reads:RepairReads,pending:Iterable<Repair>, name:string, seen:Evidence, request:string, text:string, selected?:Repair) {
  const {path,version,originalBody:before,currentBody:after}=seen;
  if (name==="read") {
    const source=withoutComments(text);
    const paths=references(posix.dirname(path),source);
    reads.files.set(path,{sequence:++reads.sequence,request,version,imports:imports(path,source)});
    for (const repair of pending) {
      if (!repair.references.has(path)) continue;
      const extend=(target:string)=>{
        if (repair.references.size>=512 || repair.references.has(target)) return;
        if (repair.newLinks?.request!==request) repair.newLinks={request,paths:new Set()};
        repair.newLinks.paths.add(target);
        repair.references.add(target);
      };
      for (const target of paths) extend(target);
      for (const file of repair.references) {
        const read=reads.files.get(file);
        if (!read || read.sequence<=repair.afterRead) continue;
        for (const target of read.imports ?? [])
          if (repair.modules?.has(target)) extend(target);
      }
    }
    return;
  }
  for (const repair of pending) {
    const read=repairRead(reads,path,request,repair);
    if (name!=="edit" || !before || !after || !read) continue;
    const prior=repair.edits.get(path);
    // Account for every verified delta, but credit at most one failure.
    repair.edits.set(path,{linked:selected===repair && repair.references.has(path) && (before!==after || !prior || prior.linked),
      original:prior?.original ?? read.version,current:version,before:prior?.before ?? before,after,request});
  }
  reads.files.delete(path);
}

// Compare local metadata within the ordinary disclosure grant. Never send names or
// contents to the model. No evidence about effects outside the observed tree.
export async function verificationStamp(root:string, allowed:()=>boolean, repair?:Repair,
  observeEntry?:(file:string,version:string)=>void, modules?:Set<string>) {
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
      // Resolve only the omitted .js suffix, using names already observed by
      // this scan. An exact sibling (including links) shadows the fallback.
      const siblings=modules && new Set<string>();
      const scripts:string[]=[];
      for await (const entry of await opendir(dir)) {
        if (entries.length>=20000 || performance.now()>deadline ||
            (entries.length%128===0 && !allowed())) return;
        const path=join(dir,entry.name);
        if (path.length>4096 || entry.name.includes("\uFFFD")) return;
        const s=lstatSync(path,{bigint:true});
        siblings?.add(entry.name.toLowerCase());
        if (modules && entry.name.endsWith(".js") && s.isFile() && s.nlink===1n) scripts.push(entry.name);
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
      if (modules && siblings) for (const name of scripts) {
        if (modules.size>=512) break;
        if (siblings.has(name.slice(0,-3).toLowerCase())) continue;
        const file=join(dir,name).slice(root.length+1).replaceAll("\\","/");
        if (file.length<=512) modules.add(file);
      }
    }
    if (repair && (edits.size || sha256Hex(previous.sort().join(""))!==repair.stamp)) return;
    return sha256Hex(entries.sort().join(""));
  } catch { return; }
}
