import { createHmac } from "node:crypto";
import { realpathSync } from "node:fs";
import { buildIdentity } from "../src/governance/generation.ts";

// The launcher receives the managed credential through stdin, never argv.
const [root,rawPort]=process.argv.slice(2);
if (!root || !rawPort || !/^[1-9]\d{0,4}$/.test(rawPort)) throw Error("Missing desktop target");
let token="";
for await(const chunk of process.stdin) token+=chunk;
token=token.trim();
if (!/^[0-9a-f]{64}$/.test(token)) throw Error("Desktop requires a managed credential");
const origin="http://127.0.0.1:"+rawPort;
const query=async (body:object)=>{
  const result=await fetch(origin+"/api/auth/open-desktop",{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),
    headers:{"content-type":"application/json",origin},body:JSON.stringify(body)});
  if (!result.ok) throw Error("Desktop unavailable. Use manual login.");
  return result.json();
};
const {nonce}=await query({});
if (typeof nonce!=="string" || !/^[0-9a-f]{64}$/.test(nonce)) throw Error("Unverified desktop");
const sign=(role:string)=>createHmac("sha256",token).update(JSON.stringify(
  ["desktop-v1",role,nonce,realpathSync.native(root),buildIdentity(),Number(rawPort)])).digest("hex");
const response=await query({nonce,proof:sign("open")});
if (response.proof!==sign("started")) throw Error("Unverified desktop");
console.log("Desktop launch verified");
