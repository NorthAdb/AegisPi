import { lstatSync, realpathSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { join } from "node:path";
import { fileVersion, type Evidence } from "./files.ts";
import { sha256Hex } from "../../governance/canonical.ts";

export type Repair = {
  operation:string; stamp:string;
  reads:Map<string,{request:string;version:string}>;
  edits:Map<string,{original:string;current:string;before:string;after:string;request:string}>;
};

export function observeRepair(repair:Repair, name:string, seen:Evidence, request:string) {
  const {path,version,before,after}=seen;
  if (name==="read") repair.reads.set(path,{request,version});
  const read=repair.reads.get(path);
  if (name!=="edit" || !before || !after || before===after || !read || read.request===request) return;
  const prior=repair.edits.get(path);
  if (prior && prior.current!==read.version) return;
  repair.edits.set(path,{original:prior?.original ?? read.version,current:version,before:prior?.before ?? before,after,request});
  repair.reads.delete(path);
}

// Compare local metadata only for planned verification. Never send names or
// contents to the model. No evidence about effects outside the observed tree.
export async function verificationStamp(root:string, allowed:()=>boolean, repair?:Repair) {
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
        if (s.isDirectory() && entry.name!=="node_modules" && path!==join(root,".git","objects")) queue.push(path);
      }
    }
    if (repair && (edits.size || sha256Hex(previous.sort().join(""))!==repair.stamp)) return;
    return sha256Hex(entries.sort().join(""));
  } catch { return; }
}
