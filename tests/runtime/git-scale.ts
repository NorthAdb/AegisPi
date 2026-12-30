import {isolatedGit} from "../support/git-inspection.ts";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {localReview} from "../../src/capabilities/workspace/local-review.ts";

const root=mkdtempSync(resolve("aegis-scale-"));
const git=(...args:string[])=>execFileSync("git",["-c","core.autocrlf=false","-c","user.name=Fixture",
  "-c","user.email=fixture@example.invalid",...args],{cwd:root,windowsHide:true,timeout:180000,
  env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key))),
    GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(root,"no-config")}}).toString();
const put=(path:string,text:string)=>writeFileSync(join(root,path),text);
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
      assert.deepEqual(readFileSync(join(root,".git/index")),index);
      assert.equal(readFileSync(join(root,path),"utf8"),"working");
      console.log({packed,stats,ms:performance.now()-start,peakKiB:process.resourceUsage().maxRSS});
    }
  } finally {probe.close()}
} finally {rmSync(root,{recursive:true,force:true,maxRetries:5})}
