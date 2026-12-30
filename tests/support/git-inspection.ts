// Isolation experiment only. The caller owns the synthetic object store.
// Never point this helper at an operator workspace.
import {spawnSync} from "node:child_process";
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import assert from "node:assert/strict";
import {blobId,gitMetadata,type gitReview} from "../../src/capabilities/workspace/git-review.ts";

export function isolatedGit(root:string) {
  const dir=mkdtempSync(join(tmpdir(),"review-git-"));
  mkdirSync(join(dir,"refs"));
  mkdirSync(join(dir,"objects"));
  writeFileSync(join(dir,"HEAD"),"ref: refs/heads/fixture\n");
  const win=process.platform==="win32";
  const exe=win ? "C:/Program Files/Git/bin/git.exe" : "/usr/bin/git";
  const env={
    ...(win ? {SystemRoot:"C:/Windows"} : {}),HOME:dir,XDG_CONFIG_HOME:dir,
    GIT_DIR:dir,GIT_OBJECT_DIRECTORY:join(root,".git","objects"),GIT_INDEX_FILE:join(dir,"index"),
    GIT_CONFIG_GLOBAL:join(dir,"empty"),GIT_CONFIG_NOSYSTEM:"1",GIT_ATTR_NOSYSTEM:"1",
    GIT_TERMINAL_PROMPT:"0",GIT_OPTIONAL_LOCKS:"0",GIT_NO_REPLACE_OBJECTS:"1",
    GIT_NO_LAZY_FETCH:"1",GIT_ALLOW_PROTOCOL:"",GIT_EXEC_PATH:dir,LC_ALL:"C"
  };
  let count=0,bytes=0;
  function run(args:string[],input?:string) {
    count++;
    const result=spawnSync(exe,["--no-pager","--no-replace-objects","-c","core.fsmonitor=false",
      "-c","core.hooksPath="+dir,"-c","core.preloadIndex=false",...args],{
      cwd:dir,env,shell:false,windowsHide:true,timeout:3000,maxBuffer:1024*1024,input,
      stdio:["pipe","pipe","pipe"]
    });
    if (result.error) throw result.error;
    assert.equal(result.status,0,`Git ${args[0]} exited ${result.status}, signal ${result.signal}`);
    assert.equal(result.stderr.length,0);
    bytes+=result.stdout.length;
    return new TextDecoder("utf8",{fatal:true,ignoreBOM:true}).decode(result.stdout);
  }
  const read:typeof gitReview=(source,eligible)=>{
    assert.equal(source,root);
    const {file,commit,branch,confirm,stamp}=gitMetadata(root);
    assert(file && commit && /^[a-f0-9]{40}$/.test(commit));
    writeFileSync(join(dir,"index"),file.bytes);
    const base=new Map<string,string>(),index=new Map<string,string>(),conflicts=new Set<string>();
    let skipped=0;
    for(const tree of [true,false]){
      const rows=run(tree?["ls-tree","-r","-z",commit]:["ls-files","--stage","-z"]).split("\0");
      assert(rows.pop()==="" && rows.length<=4096);
      for (const row of rows){
        const match=(tree ? /^100(?:644|755) blob ([0-9a-f]{40})()\t(.+)$/u :
          /^100(?:644|755) ([0-9a-f]{40}) ([0-3])\t(.+)$/u).exec(row);
        assert(match);
        const path=match[3]!;
        if (!eligible(path)) {skipped++;continue}
        if (Number(match[2])) conflicts.add(path);
        else (tree ? base : index).set(path,match[1]!);
      }
    }
    function blob(id:string) {
      assert(/^[a-f0-9]{40}$/.test(id));
      const size=run(["cat-file","--batch-check"],id+"\n");
      const fields=size.trimEnd().split(" ");
      assert(fields[0]===id && fields[1]==="blob" && Number(fields[2])<=262144);
      const text=run(["cat-file","blob",id]);
      assert.equal(blobId(Buffer.from(text)),id);
      return text;
    }
    return {stamp,confirm,branch,commit,base,index,conflicts,skipped,indexVersion:file.contentDigest,blob};
  };
  return {read,stats:()=>({count,bytes}),close:()=>rmSync(dir,{recursive:true,force:true,maxRetries:5})};
}
