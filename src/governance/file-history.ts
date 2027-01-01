import {createCipheriv,createDecipheriv,createHash,randomBytes} from "node:crypto";
import {closeSync,openSync,readSync,lstatSync,mkdirSync,readFileSync,readdirSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {atomicOperatorWrite,openOperatorCredentials} from "./operator-credentials.ts";
import {canonicalJson,sha256Hex} from "./canonical.ts";
import {generationFile} from "./generation.ts";

export const historyLimit=256*1024*1024;
export const historyLifetime=30*86400000;
export type HistoryBinding={
  principalId:string;scopeId:string;projectId:string;source:string;directory:string;generation:number;
  receipt:string;path:string;before:string;after:string;
};
function requireHistory(condition:unknown):asserts condition {
  if (!condition) throw Error("history_unavailable");
}
function protect(key:Buffer,aad:string,plain:Buffer) {
  const nonce=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",key,nonce);
  cipher.setAAD(Buffer.from(aad));
  const body=Buffer.concat([cipher.update(plain),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),body]);
}
function open(key:Buffer,aad:string,data:Buffer) {
  requireHistory(data.length>=28);
  const cipher=createDecipheriv("aes-256-gcm",key,data.subarray(0,12));
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(data.subarray(12,28));
  return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]);
}
// One host under the installation lock. Operations from capacity check to
// atomic publication are synchronous. Optional files never enter either DB.
export function fileHistory(dataDir:string,now=Date.now,capacity=historyLimit) {
  const dir=join(dataDir,"file-history-v1");
  const vault=openOperatorCredentials(dir);
  const state=join(dir,"state");
  let cache:{ref:string;key:Buffer;fingerprint:string}|undefined;
  function info(path:string,directory=false) {
    const s=lstatSync(path);
    requireHistory(directory ? s.isDirectory() : s.isFile() && s.nlink===1);
    if (process.platform!=="win32") requireHistory(s.uid===process.getuid?.() && !(s.mode & 0o077));
    return s;
  }
  function instance() {return "history-v1/"+sha256Hex(readFileSync(join(dataDir,generationFile),"utf8"))}
  function readState() {
    if (!lstatSync(dir,{throwIfNoEntry:false})) return;
    info(dir,true);
    if (!lstatSync(state,{throwIfNoEntry:false})) {
      requireHistory(!readdirSync(dir).length);
      return;
    }
    requireHistory(info(state).size===65);
    const data=readFileSync(state);
    const ref=data.subarray(0,36).toString();
    requireHistory(/^[0-9a-f-]{36}$/.test(ref));
    const keys=join(dir,"operator-credentials");
    info(keys,true);
    const wrapped=join(keys,ref+(process.platform==="win32"?".dpapi":".enc"));
    requireHistory(info(wrapped).size<32768);
    const fingerprint=createHash("sha256").update(readFileSync(wrapped)).digest("hex");
    if (cache?.ref!==ref || cache.fingerprint!==fingerprint) {
      const key=Buffer.from(vault.resolve(ref),"hex");
      requireHistory(key.length===32);
      cache?.key.fill(0);
      cache={ref,key,fingerprint};
    }
    const enabled=open(cache.key,instance()+ref,data.subarray(36))[0]===1;
    return {...cache,enabled};
  }
  function entries() {
    const files=[];
    for(const name of readdirSync(dir)) {
      if (name==="operator-credentials" || name==="state") continue;
      const published=/^[a-f0-9]{64}\.bin$/.test(name);
      // atomicOperatorWrite may leave a private ciphertext after a hard stop.
      // Charge it until explicit cleanup, never treat it as a published edit.
      requireHistory(published || /^(?:[a-f0-9]{64}\.bin|state)\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.tmp$/.test(name));
      const path=join(dir,name);
      files.push({path,size:info(path).size,published});
    }
    return files;
  }
  function status() {
    const s=readState();
    const files=s ? entries() : [];
    return {enabled:!!s?.enabled,count:files.filter(f=>f.published).length,used:files.reduce((n,f)=>n+f.size,0),capacity};
  }
  function configure(enabled:boolean) {
    let s:{ref:string;key:Buffer}|undefined=readState();
    if (!s && !enabled) return status();
    if (!s) {
      mkdirSync(dir,{recursive:true,mode:0o700});
      info(dir,true);
      const key=randomBytes(32);
      const ref=vault.save(key.toString("hex"));
      s={ref,key};
    }
    atomicOperatorWrite(state,Buffer.concat([Buffer.from(s.ref),protect(s.key,instance()+s.ref,Buffer.from([+enabled]))]));
    return status();
  }
  const name=(b:HistoryBinding)=>join(dir,sha256Hex(canonicalJson(b))+".bin");
  const aad=(b:HistoryBinding)=>instance()+canonicalJson(b);
  function matches(b:HistoryBinding,before:string,after:string) {
    return [b.before,b.after].every(v=>v.length===12 || v.length===64) &&
      sha256Hex(before).startsWith(b.before) && sha256Hex(after).startsWith(b.after);
  }
  function save(b:HistoryBinding,before:string,after:string) {
    const s=readState();
    if (!s?.enabled) return "disabled";
    const a=Buffer.from(before),z=Buffer.from(after);
    requireHistory(a.length<=262144 && z.length<=262144 && matches(b,before,after));
    let left=0,right=0;
    while(left<a.length && a[left]===z[left]) left++;
    while(right<Math.min(a.length,z.length)-left && a.at(-right-1)===z.at(-right-1)) right++;
    const header=Buffer.alloc(20);
    header.writeBigUInt64BE(BigInt(now()));
    header.writeUInt32BE(a.length,8);
    header.writeUInt32BE(left,12);
    header.writeUInt32BE(right,16);
    const record=protect(s.key,aad(b),Buffer.concat([header,Buffer.from(sha256Hex(before)+sha256Hex(after),"hex"),a,z.subarray(left,z.length-right)]));
    const data=Buffer.concat([protect(s.key,aad(b)+"/time",header.subarray(0,8)),record]);
    const file=name(b);
    if (lstatSync(file,{throwIfNoEntry:false})) return "exists";
    if (status().used+data.length>capacity) return "full";
    atomicOperatorWrite(file,data);
    return "saved";
  }
  function available(b:HistoryBinding) {
    const s=readState();
    const file=name(b);
    if (!s || !lstatSync(file,{throwIfNoEntry:false})) return false;
    requireHistory(info(file).size<=524436);
    const header=Buffer.alloc(36);
    const fd=openSync(file,"r");
    try {requireHistory(readSync(fd,header)===header.length)} finally {closeSync(fd)}
    const age=now()-Number(open(s.key,aad(b)+"/time",header).readBigUInt64BE());
    return age>=0 && age<historyLifetime;
  }
  function read(b:HistoryBinding) {
    const s=readState();
    const file=name(b);
    requireHistory(s && available(b));
    const data=open(s.key,aad(b),readFileSync(file).subarray(36));
    const age=now()-Number(data.readBigUInt64BE());
    requireHistory(age>=0 && age<historyLifetime);
    const n=data.readUInt32BE(8),left=data.readUInt32BE(12),right=data.readUInt32BE(16);
    requireHistory(n<=262144 && n+84<=data.length && left+right<=n);
    const a=data.subarray(84,84+n);
    const z=Buffer.concat([a.subarray(0,left),data.subarray(84+n),a.subarray(n-right)]);
    const before=a.toString(),after=z.toString();
    requireHistory(a.equals(Buffer.from(before)) && z.equals(Buffer.from(after)) &&
      matches(b,before,after) && data.subarray(20,84).toString("hex")===sha256Hex(before)+sha256Hex(after));
    return {before,after};
  }
  function clear() {
    if (readState()) for(const f of entries()) unlinkSync(f.path);
    return status();
  }
  return {configure,status,save,available,read,clear};
}
