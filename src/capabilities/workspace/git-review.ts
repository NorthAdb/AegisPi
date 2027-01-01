import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { readReviewBytes, WorkspaceReadError } from "./reader.ts";
import type { PackRead } from "./git-pack.ts";

function requireGit(value:unknown):asserts value {
  if (!value) throw Error("unsupported_git_snapshot");
}
const sha1=(data:Buffer)=>createHash("sha1").update(data).digest("hex");
export function blobId(data:Buffer) {
  return sha1(Buffer.concat([Buffer.from("blob "+data.length+"\0"),data]));
}
function utf8(bytes:Buffer) {return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes)}

// Inspect only conventional, bounded local metadata. Packed objects require an injected reader.
// No repository configuration, external object stores or conversion filters.
export function gitMetadata(root:string) {
  let remaining=4*1024*1024, objects=0;
  const metadata=new Map<string,string|undefined>();
  function read(path:string,optional=false) {
    try {
      const file=readReviewBytes(root,".git/"+path,Math.min(remaining,256*1024));
      requireGit(file.relPath===".git/"+path);
      remaining-=file.sizeBytes;
      if (!path.startsWith("objects/")) metadata.set(path,file.contentDigest);
      return file;
    } catch(error) {
      if (optional && error instanceof WorkspaceReadError && error.code==="workspace_file_missing") {
        if (!path.startsWith("objects/")) metadata.set(path,undefined);
        return;
      }
      throw error;
    }
  }
  const head=utf8(read("HEAD")!.bytes).trimEnd();
  let branch:string|undefined, commit:string|undefined;
  if (head.startsWith("ref: refs/heads/")) {
    branch=head.slice(16);
    requireGit(/^[\p{L}\d_-][\p{L}\d._/-]{0,150}$/u.test(branch) &&
      !branch.split("/").some(s=>!s || s.startsWith(".") || s.endsWith(".lock") || s.includes("..")));
    const ref="refs/heads/"+branch;
    const current=read(ref,true);
    if (current) commit=utf8(current.bytes).trimEnd();
    else {
      const packed=read("packed-refs",true);
      if (packed) {
        const line=utf8(packed.bytes).split("\n").find(line=>line.slice(40)===" "+ref);
        commit=line?.slice(0,40);
      }
    }
  } else commit=head;
  const file=read("index",true);
  function confirm() {
    for (const [path,digest] of [...metadata]) requireGit(read(path,true)?.contentDigest===digest);
  }
  async function object(id:string,type:string,packed?:PackRead) {
    requireGit(/^[a-f0-9]{40}$/.test(id) && ++objects<=512 && remaining>0);
    const raw=read("objects/"+id.slice(0,2)+"/"+id.slice(2),!!packed);
    if (!raw) {
      requireGit(packed);
      const body=await packed(id,type,Math.min(remaining,256*1024));
      remaining-=body.length;
      requireGit(remaining>=0 && sha1(Buffer.concat([Buffer.from(type+" "+body.length+"\0"),body]))===id);
      return body;
    }
    const data=inflateSync(raw.bytes,{maxOutputLength:Math.min(remaining,256*1024+64)});
    remaining-=data.length;
    const split=data.indexOf(0);
    requireGit(split>0 && split<32 && sha1(data)===id &&
      data.subarray(0,split).equals(Buffer.from(type+" "+(data.length-split-1))));
    return data.subarray(split+1);
  }
  return {branch,commit,file,confirm,object,stamp:sha1(Buffer.from(JSON.stringify([...metadata])))};
}

export async function gitReview(root:string,eligible:(path:string)=>boolean,packed?:PackRead) {
  const {branch,commit,file,confirm,object,stamp}=gitMetadata(root);
  const base=new Map<string,string>(),index=new Map<string,string>(),conflicts=new Set<string>();
  let skipped=0,entries=0;
  async function tree(id:string,prefix:string,depth:number):Promise<void> {
    requireGit(depth<=8);
    const data=await object(id,"tree",packed);
    for (let i=0;i<data.length;) {
      const end=data.indexOf(0,i);
      requireGit(++entries<=4096 && end>i && end+21<=data.length);
      const match=/^([0-7]+) ([^/\\\0\r\n]+)$/u.exec(utf8(data.subarray(i,end)));
      requireGit(match && match[2]!=="." && match[2]!=="..");
      const hash=data.subarray(end+1,end+21).toString("hex");
      i=end+21;
      const name=prefix+match[2];
      if (match[1]==="40000") await tree(hash,name+"/",depth+1);
      else if (/^100(644|755)$/.test(match[1]!) && eligible(name)) {
        requireGit(!base.has(name));
        base.set(name,hash);
      } else skipped++;
    }
  }
  if (commit!==undefined) {
    const ref=/^tree ([0-9a-f]{40})\n/.exec((await object(commit,"commit",packed)).subarray(0,46).toString());
    requireGit(ref);
    await tree(ref[1]!,"",0);
  }

  if (file) {
    const data=file.bytes.subarray(0,-20);
    requireGit(data.subarray(0,4).toString()==="DIRC" && data.readUInt32BE(4)===2 &&
      sha1(data)===file.bytes.subarray(-20).toString("hex"));
    const count=data.readUInt32BE(8);
    requireGit(count<=4096);
    let start=12;
    for(let n=0;n<count;n++) {
      const mode=data.readUInt32BE(start+24);
      const id=data.subarray(start+40,start+60).toString("hex");
      const flags=data.readUInt16BE(start+60);
      const end=data.indexOf(0,start+62);
      requireGit(!(flags & 0x4000) && end>start+62 && end-start-62===(flags & 4095));
      const name=utf8(data.subarray(start+62,end));
      start+=Math.ceil((end+1-start)/8)*8;
      requireGit(start<=data.length);
      if (![0o100644,0o100755].includes(mode) || !eligible(name)) {skipped++;continue}
      if (flags & 0x3000) conflicts.add(name);
      else {requireGit(!index.has(name));index.set(name,id)}
    }
    while(start<data.length) {
      // Lower-case extensions (split/sparse index) cannot be skipped.
      requireGit(/^[A-Z]$/.test(String.fromCharCode(data[start]!)));
      start+=8+data.readUInt32BE(start+4);
      requireGit(start<=data.length);
    }
  }
  return {stamp,confirm,branch,commit,base,index,conflicts,skipped,indexVersion:file?.contentDigest,
    blob:async(id:string)=>utf8(await object(id,"blob",packed))};
}
