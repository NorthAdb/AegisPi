import {once} from "node:events";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readdirSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {withPackReader} from "../../src/capabilities/workspace/git-pack.ts";
import {gitReview} from "../../src/capabilities/workspace/git-review.ts";

// Trace a separate Node process. Observe the exact packed reader, without
// charging ptrace latency on thousands of unrelated worktree stat calls.
export function observePacks(root:string) {
  if(process.platform==="win32") {
    assert.equal(process.env["RUNNER_ENVIRONMENT"],"github-hosted");
    execFileSync("pwsh.exe",["-NoLogo","-NoProfile","-NonInteractive","-File",join(import.meta.dirname,"git-observe.ps1"),
      process.execPath,fileURLToPath(import.meta.url),root],{windowsHide:true,timeout:120000,stdio:"inherit"});
    return;
  }
  const dir=mkdtempSync(join(tmpdir(),"git-observe-"));
  try {
    execFileSync("/usr/bin/strace",["-ff","-qq","-s","320","-e","trace=%file,%process,%network",
      "-o",join(dir,"trace"),process.execPath,fileURLToPath(import.meta.url),"--observe",root],
      {timeout:60000,stdio:["ignore","pipe","inherit"]});
    const traces=readdirSync(dir).map(name=>readFileSync(join(dir,name),"utf8"))
      .filter(s=>s.includes('execve("/usr/bin/prlimit"'));
    assert.equal(traces.length,1);
    const lines=traces[0]!.trim().split("\n");
    const cwd=lines[0]!.split('"')[1]!;
    assert.match(cwd,/^\/dev\/shm\/aegis-review-[a-zA-Z0-9]{6}$/);
    assert.match(lines.shift()!,/^chdir\("[^"]+"\)\s+= 0$/);
    assert.deepEqual(lines.filter(l=>l.startsWith("execve(")).map(l=>l.split('"')[1]),["/usr/bin/prlimit","/usr/bin/git"]);
    assert.match(lines.at(-1)!,/^exit_group\(0\)/);
    for(const line of lines) {
      if(line.startsWith("getcwd(")){assert.equal(line.split('"')[1],cwd);continue}
      if (/^(execve|exit_group)\(/.test(line)) continue;
      assert.match(line,/^(openat|access|newfstatat|readlink|statx)\(/);
      const path=line.split('"')[1]!;
      assert(path && !path.includes("..") && !path.includes("\\"));
      assert(!path.startsWith("/") || path===cwd || path.startsWith(cwd+"/") ||
        /^\/(?:dev\/(?:null|shm)|dev|etc\/ld\.so\.(?:cache|preload)|usr\/share\/locale|(?:usr\/)?lib(?:64)?\/[\w./+-]+)$/.test(path),path);
      if(line.startsWith("openat(")) {
        assert(line.startsWith("openat(AT_FDCWD, "));
        assert.doesNotMatch(line,/O_CREAT|O_TRUNC|O_APPEND|O_TMPFILE/);
        if(path!=="/dev/null") assert.match(line,/, O_RDONLY\b/);
      }
    }
    console.log("PASS independent Git trace",lines.length,"events, one bounded process, no network or external data");
  } finally {rmSync(dir,{recursive:true,force:true})}
}

if(process.argv[1]===fileURLToPath(import.meta.url) && process.argv[2]==="--observe") {
  const root=process.argv[3]!;
  if (process.platform==="win32") {
    // Positive controls in the observer process only. Git never gets a socket.
    const {createServer,connect}=await import("node:net");
    const server=createServer(s=>s.end());
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    const address=server.address();
    assert(address && typeof address!=="string");
    await once(connect(address.port,"127.0.0.1"),"close");
    server.close();
    assert.equal(readFileSync(join(root,"group-0/0.txt"),"utf8"),"working");
    console.log(process.pid);
  }
  await withPackReader(root,()=>true,async read=>{
    const view=await gitReview(root,()=>true,read);
    assert.equal(view.base.size,820);
    assert.equal(view.index.size,820);
    assert.equal(await view.blob(view.base.get("group-0/0.txt")!),"content 0");
    assert.equal(await view.blob(view.index.get("group-0/0.txt")!),"staged");
    view.confirm();
  });
}
