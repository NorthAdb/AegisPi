import { delimited, lineChanges } from "../../web/src/client/inspect.ts";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, linkSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { tmpdir } from "node:os";
import { managedFiles } from "../../src/capabilities/workspace/managed-files.ts";

// Leave the child immediately after exclusive install, before returning its receipt.
if (process.argv[2]==="--interrupt") {
  const child = managedFiles(process.cwd(),"binding:1",[]);
  await child.create("installed.csv","final",undefined,()=>{
    if (readdirSync(".").includes("installed.csv")) process.exit(23);
  });
  process.exit(1);
}
const root = mkdtempSync(path.join(tmpdir(),"managed-files-"));
try {
  const secret = "FIXTURE_ONLY_SECRET_502";
  const files = managedFiles(root,"binding:1",[secret]);
  const original = path.join(root,"input.csv");
  writeFileSync(original,"id,cents\nP1,300\nP2,400\n");
  const a = files.read("input.csv",1,2);
  assert.equal(a.nextLine,3);
  assert.equal(files.inspect("input.csv",a.version).content,readFileSync(original,"utf8"));
  assert.throws(()=>files.inspect("input.csv",""),/changed/);
  assert.throws(()=>files.inspect("../input.csv",a.version));
  assert.deepEqual(delimited('1,"a,\n""b"""\r\n=1+1,<img>,',","),[["1",'a,\n"b"'],["=1+1","<img>",""]]);
  assert.equal(delimited('x,"y',","),undefined);
  assert.equal(delimited('x\n'.repeat(1001),","),undefined);
  assert.equal(delimited('x,'.repeat(101),","),undefined);
  assert.equal(lineChanges("a\nb","a\nc"),"  a\n- b\n+ c");
  assert.equal(lineChanges("a\n".repeat(751),"b\n".repeat(751)),undefined);
  assert.equal(files.read("input.csv",3,2,a.version).lines[0],"P2,400");
  assert.equal(files.search("P2").hits[0]?.line,3);
  const edit = { path:"input.csv", version:a.version, before:"P1,300", after:"P1,350" };
  assert.throws(()=>managedFiles(root,"binding:2",[]).read(edit.path,1,2,a.version),/changed/);
  writeFileSync(original,"B");
  assert.throws(()=>files.inspect("input.csv",a.version),/changed/);
  await assert.rejects(files.create("C.csv",undefined,edit,()=>{}),/changed/);
  assert.equal(readFileSync(original,"utf8"),"B");
  await assert.rejects(files.create("input.csv","C",undefined,()=>{}),/exists/);
  await assert.rejects(files.create("C.csv","C",undefined,()=>{throw Error("revoked");}),/revoked/);
  assert.deepEqual(readdirSync(root),["input.csv"]);
  const saved = await files.create("C.csv",undefined,{...edit,version:files.read(edit.path).version,before:"B"},()=>{});
  assert.equal(readFileSync(path.join(root,"C.csv"),"utf8"),"P1,350");
  writeFileSync(path.join(root,"C.csv"),"D");
  assert.throws(()=>files.read("C.csv",1,2,saved.version),/changed/);
  for (const bad of ["../escape.txt","raw/a.md","wiki/a.md",".env.txt","credentials.json","a.exe"])
    await assert.rejects(files.create(bad,"bad",undefined,()=>{}));
  for (const [data,reason] of [[secret,/restricted/],["\x1b[32mbad",/suspicious/],["<|system|>",/suspicious/],
    ["a ".repeat(150*1024),/capacity/],["---\nsensitivity: private\n---\nrestricted",/restricted/]] as const) {
    writeFileSync(original,data);
    assert.throws(()=>files.read("input.csv"),reason);
    assert.ok(!JSON.stringify(files.search("")).includes(secret));
  }
  linkSync(original,path.join(root,"link.txt"));
  assert.throws(()=>files.read("link.txt"));
  for (const name of ["ok.ts","package-lock.json","explain.md"]) {
    writeFileSync(path.join(root,name),'{"result": 123}');
    assert.equal(files.read(name).lines[0],'{"result": 123}');
  }
  const interrupted = spawnSync(process.execPath,[fileURLToPath(import.meta.url),"--interrupt"],{cwd:root});
  assert.equal(interrupted.status,23);
  const installed = files.read("installed.csv");
  assert.deepEqual(installed.lines,["final"]);
  await assert.rejects(files.create("installed.csv","second",undefined,()=>{}),/exists/);
  assert.equal(files.read("installed.csv").version,installed.version);
  console.log("managed files: version, identity, exact save-as, races, restricted inputs and pagination passed");
} finally { rmSync(root,{recursive:true,force:true}); }
