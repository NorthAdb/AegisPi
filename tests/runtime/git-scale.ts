import {isolatedGit} from "../support/git-inspection.ts";
import {observePacks} from "../support/git-observe.ts";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,symlinkSync,unlinkSync,realpathSync,existsSync} from "node:fs";
import {join,resolve} from "node:path";
import {readdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {explicitGitReview,localReview} from "../../src/capabilities/workspace/local-review.ts";

const supported=process.platform==="linux" || process.platform==="win32";
const root=realpathSync.native(mkdtempSync(resolve("aegis-scale-")));
const git=(...args:string[])=>execFileSync("git",["-c","core.autocrlf=false","-c","user.name=Fixture",
  "-c","user.email=fixture@example.invalid",...args],{cwd:root,windowsHide:true,timeout:180000,
  env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key))),
    GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(root,"no-config")}}).toString();
const put=(path:string,text:string)=>writeFileSync(join(root,path),text);
const packedReview=(selected?:unknown,pulse=false,valid=()=>true)=>pulse
  ? localReview(root,"sample",[],"git",selected,true,valid) : explicitGitReview(root,"sample",[],selected,valid);
function snapshot() {
  // Independent byte inventory, including config, refs, objects and untracked files.
  return readdirSync(root,{recursive:true,withFileTypes:true}).map(entry=>{
    const path=join(entry.parentPath,entry.name);
    if (entry.isDirectory()) return [path,"directory"];
    assert(entry.isFile());
    return [path,createHash("sha256").update(readFileSync(path)).digest("hex")];
  }).sort(([a],[b])=>a!.localeCompare(b!));
}
try {
  git("init","--initial-branch=study");
  for(let i=0;i<820;i++){
    const directory="group-"+Math.floor(i/10);
    if(i%10===0) mkdirSync(join(root,directory));
    put(directory+"/"+i+".txt","content "+(i%20));
  }
  git("add",".");
  git("commit","-m","fixture");
  const path="group-0/0.txt";
  put(path,"staged");
  git("add",path);
  put(path,"working");
  put("local.txt","additional");
  assert.equal(git("ls-files","-z").split("\0").length-1,820);
  assert.equal(git("ls-tree","-r","-z","HEAD").split("\0").length-1,820);
  const probe=isolatedGit(root);
  try {
    for(const packed of [false,true]){
      if(packed) git("gc","--prune=now");
      const prior=probe.stats();
      const original=snapshot();
      const index=readFileSync(join(root,".git/index"));
      const start=performance.now();
      const result=await localReview(root,"sample",[],"git",undefined,false,undefined,probe.read);
      if (!packed) assert.deepEqual((await localReview(root,"sample",[],"git")).items,result.items);
      assert.deepEqual(result.items.map(r=>[r.path,r.staged,r.working,r.outside]),
        [[path,true,true,false],["local.txt",false,false,true]]);
      const detail=await localReview(root,"sample",[],"git",{path,version:result.items[0]!.version},false,undefined,probe.read);
      const stats=probe.stats();
      for (let i=0;i<2;i++) {
        const check=await localReview(root,"sample",[],"git",{path,version:result.items[0]!.version},true);
        assert.equal(check.reviewStamp,detail.reviewStamp);
        assert.equal(check.items.length,0);
      }
      assert.deepEqual(probe.stats(),stats);
      assert.deepEqual(detail.detail,{originals:"content 0",staged:"staged",working:"working"});
      if(supported) {
        const selected={path,version:result.items[0]!.version};
        const measured=await packedReview();
        assert.deepEqual(measured,result);
        assert.deepEqual(await packedReview(selected),detail);
        for(let i=0;i<2;i++) assert.equal((await packedReview(selected,true)).reviewStamp,detail.reviewStamp);
        if(packed) {
          await assert.rejects(packedReview(selected,false,()=>false));
          let checks=0;
          await assert.rejects(packedReview(selected,false,()=>++checks<4));
          assert.equal(checks,4);
          await assert.rejects(packedReview({...selected,version:"stale"}));
        }
        console.log("PASS limited reader",packed,measured.items.length);
      }
      assert.deepEqual(readFileSync(join(root,".git/index")),index);
      assert.equal(readFileSync(join(root,path),"utf8"),"working");
      assert.deepEqual(snapshot(),original);
      const launches=stats.count-prior.count;
      assert.equal(launches,8);
      console.log({packed,launches,stdoutBytes:stats.bytes-prior.bytes,
        objectReadBytes:stats.objectReadBytes-prior.objectReadBytes,indexReadBytes:stats.indexReadBytes-prior.indexReadBytes,
        ms:performance.now()-start,hostPeakKiB:process.resourceUsage().maxRSS});
      if (!packed) {
        // Neither the earlier snapshot nor a worktree file can stand in for a missing or damaged commit.
        const id=result.commit!;
        assert.match(id,/^[0-9a-f]{40}$/);
        const object=join(root,".git/objects",id.slice(0,2),id.slice(2));
        const saved=readFileSync(object);
        try {
          unlinkSync(object);
          assert.throws(()=>probe.read(root,()=>true),/Git ls-tree exited [1-9]/);
          writeFileSync(object,"invalid fixture",{flag:"wx"});
          assert.throws(()=>probe.read(root,()=>true),/Git ls-tree exited [1-9]/);
        } finally {writeFileSync(object,saved)}
        assert.deepEqual(snapshot(),original);
      } else if (supported) {
        const store=join(root,".git","objects","pack");
        const packs=readdirSync(store).filter(name=>name.endsWith(".pack"));
        assert.equal(packs.length,1);
        const pack=join(store,packs[0]!);
        const bytes=readFileSync(pack);
        try {
          unlinkSync(pack);
          await assert.rejects(packedReview(),/unsupported_git_pack/);
          writeFileSync(pack,bytes.subarray(0,12),{flag:"wx"});
          const broken=snapshot();
          await assert.rejects(packedReview(),/unsupported_git_pack/);
          assert.deepEqual(snapshot(),broken);
        } finally {writeFileSync(pack,bytes)}
        assert.deepEqual(snapshot(),original);
        console.log("PASS missing pair and truncated pack rejected, no fallback or mutation");
      }
    }
    // A malformed repo config must never reach the system Git process.
    if(supported) {
      put(".git/config","[core]\n\tfsmonitor = false\n\thooksPath = ../outside\n[include]\n\tpath = ../outside\n[diff]\n\texternal = false\n");
      const beforeTrace=snapshot();
      if(process.platform==="linux" || process.env["GITHUB_ACTIONS"]==="true") observePacks(root);
      else console.log("NOT_RUN independent ETW observation outside hosted CI");
      assert.deepEqual(snapshot(),beforeTrace);
    }
    put(".git/config","[broken fixture");
    const isolated=probe.read(root,()=>true);
    assert.equal(isolated.blob(isolated.base.get(path)!),"content 0");
    assert.equal(isolated.blob(isolated.index.get(path)!),"staged");
    const before=probe.stats();
    for(const file of ["info/alternates","info/http-alternates","pack/pack-"+"0".repeat(40)+".promisor"]) {
      const entry=join(root,".git/objects",file);
      writeFileSync(entry,"fixture",{flag:"wx"});
      try {
        assert.throws(()=>probe.read(root,()=>true),/object layout/);
        if(supported) await assert.rejects(packedReview(),/unsupported_git_pack/);
      }
      finally {unlinkSync(entry)}
    }
    const link=Array.from({length:256},(_,i)=>join(root,".git/objects",i.toString(16).padStart(2,"0"))).find(p=>!existsSync(p));
    assert(link);
    symlinkSync(join(root,"group-0"),link,process.platform==="win32"?"junction":"dir");
    try {assert.throws(()=>probe.read(root,()=>true),/object directory/)}
    finally {unlinkSync(link)}
    assert.deepEqual(probe.stats(),before);
    console.log("PASS isolated config, rejected external stores and partial clone before launch");
    if(supported) {
      // A small compressed object must still satisfy the decoded object limit.
      put(".git/config","[core]\n\trepositoryformatversion = 0\n");
      put("large.txt","a".repeat(262145));
      git("add","large.txt");
      git("commit","-m","size control");
      git("gc","--prune=now");
      put("large.txt","working");
      const row=(await packedReview()).items.find(r=>r.path==="large.txt");
      assert(row);
      const current=snapshot();
      await assert.rejects(packedReview({path:row.path,version:row.version}),/unsupported_git_pack/);
      assert.deepEqual(snapshot(),current);
      console.log("PASS decoded byte limit, no output or file change");
    }
  } finally {probe.close()}
} finally {rmSync(root,{recursive:true,force:true,maxRetries:5})}
