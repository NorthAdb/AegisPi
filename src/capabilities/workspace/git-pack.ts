import {userInfo} from "node:os";
import {execFile,spawn} from "node:child_process";
import {readFileSync,lstatSync,mkdirSync,mkdtempSync,opendirSync,realpathSync,rmSync,statfsSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {readReviewBytes,validateWorkspaceReadRoot} from "./reader.ts";

function check(ok:unknown):asserts ok {
  if (!ok) throw Error("unsupported_git_pack");
}

// Give Git only detached pack/index pairs. No worktree, original paths, repo config,
// references, alternates, credentials or hooks are passed to the process.
function copyPacks(root:string,target:string) {
  for (const name of [".git",".git/objects",".git/objects/info",".git/objects/pack"]) {
    validateWorkspaceReadRoot(join(root,name));
  }
  for (const name of ["commondir","objects/info/alternates","objects/info/http-alternates"]) {
    check(!lstatSync(join(root,".git",name),{throwIfNoEntry:false}));
  }
  const dir=opendirSync(join(root,".git/objects/pack"));
  const files=new Set<string>();
  try {
    for (let entry;(entry=dir.readSync());) {
      check(files.size<32 && entry.isFile() && /^pack-[a-f0-9]{40}\.(pack|idx|rev|bitmap)$/.test(entry.name));
      files.add(entry.name);
    }
  } finally {dir.closeSync()}
  let left=8*1024*1024;
  for (const name of files) {
    const base=name.slice(0,45);
    check(files.has(base+".pack") && files.has(base+".idx"));
    if (!/\.(pack|idx)$/.test(name)) continue;
    const {bytes}=readReviewBytes(root,".git/objects/pack/"+name,Math.min(left,1024*1024));
    left-=bytes.length;
    writeFileSync(join(target,name),bytes,{flag:"wx",mode:0o600});
  }
  check(files.size);
}

const windows=process.platform==="win32";
function temporaryRoot(root:string) {
  if (windows) {
    check(process.arch==="x64");
    const base=join(userInfo().homedir,"AppData","Local");
    check(/^C:\\Users\\[^\\]+\\AppData\\Local$/i.test(base) &&
      !(base+"\\").toLowerCase().startsWith((root.endsWith("\\")?root:root+"\\").toLowerCase()));
    validateWorkspaceReadRoot(base);
    return base;
  }
  check(process.platform==="linux" && process.getuid!()>0 && process.geteuid!()>0);
  for (const path of ["/usr","/usr/bin","/usr/bin/git","/usr/bin/prlimit"]) {
    const stat=lstatSync(path);
    check(stat.uid===0 && !(stat.mode & 0o022) && realpathSync.native(path)===path);
  }
  const base=lstatSync("/dev/shm");
  check(base.uid===0 && (base.mode & 0o1000) && statfsSync("/dev/shm").type===0x01021994 &&
    realpathSync.native("/dev/shm")==="/dev/shm" && !"/dev/shm/".startsWith(root+"/") && root!=="/");
  return "/dev/shm";
}

const compiler="C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe";
const system={SystemRoot:"C:\\Windows",PATH:"C:\\Windows\\System32"};
async function prepareWindows(dir:string) {
  // Git for Windows uses ucrt64 on newer x64 installations. No PATH or shim.
  const binary=(layout:string)=>join("C:\\Program Files\\Git",layout,"bin","git.exe");
  const ucrt=!!lstatSync(binary("ucrt64"),{throwIfNoEntry:false});
  for (const exe of [binary(ucrt?"ucrt64":"mingw64"),compiler]) {
    check(realpathSync.native(exe).toLowerCase()===exe.toLowerCase() && lstatSync(exe).isFile());
  }
  // Compile only the installed supervisor, before copying any repository bytes.
  const source=readFileSync(new URL("./GitReader.cs",import.meta.url));
  writeFileSync(join(dir,"reader.cs"),source,{flag:"wx"});
  await new Promise<void>((resolve,reject)=>execFile(compiler,["/noconfig","/nologo","/platform:x64",
    ...(ucrt?["/define:UCRT"]:[]),"/r:System.dll","/out:reader.exe","reader.cs"],{cwd:dir,windowsHide:true,timeout:6000,maxBuffer:8192,
      env:{...system,TEMP:dir,TMP:dir}},error=>error?reject(Error("unsupported_git_pack")):resolve()));
}

function launch(dir:string) {
  const child=spawn(windows?join(dir,"reader.exe"):"/usr/bin/prlimit",windows?[]:["--as=134217728","--cpu=2","--nproc=0","--fsize=0","--core=0","--",
    "/usr/bin/git","--no-pager","--no-replace-objects","cat-file","--batch-command"],{
    cwd:dir,windowsHide:true,timeout:windows?12000:4000,killSignal:"SIGKILL",shell:false,
    // Keep Git for Windows' gettext directory probe inside the private copy.
    env:{...(windows?{...system,GIT_TEXTDOMAINDIR:join(dir,"no-locale")} : {}),HOME:dir,XDG_CONFIG_HOME:dir,LC_ALL:"C",GIT_DIR:".",GIT_CONFIG_GLOBAL:windows?"NUL":"/dev/null",
      GIT_CONFIG_NOSYSTEM:"1",GIT_ATTR_NOSYSTEM:"1",GIT_EXEC_PATH:dir,GIT_NO_LAZY_FETCH:"1",
      GIT_TERMINAL_PROMPT:"0",GIT_OPTIONAL_LOCKS:"0",GIT_ALLOW_PROTOCOL:""}
  });
  let failed=false;
  const fail=()=>{failed=true;child.kill("SIGKILL")};
  child.on("error",()=>{failed=true});
  child.stdin.on("error",fail);
  child.stderr.on("data",fail);
  const closed=new Promise<boolean>(resolve=>child.once("close",code=>resolve(code===0 && !failed)));
  const chunks=child.stdout[Symbol.asyncIterator]();
  let rest:Buffer=Buffer.alloc(0);
  async function take(max:number,line=false) {
    while (rest.length<max && !(line && rest.includes(10))) {
      const next=await chunks.next();
      check(!next.done);
      rest=Buffer.concat([rest,next.value]);
    }
    const n=line ? rest.indexOf(10)+1 : max;
    check(n>0 && n<=max);
    const bytes=rest.subarray(0,n);
    rest=rest.subarray(n);
    return bytes;
  }
  return {
    async read(id:string,type:string,limit:number) {
      check(!failed && /^[a-f0-9]{40}$/.test(id));
      child.stdin.write("info "+id+"\n");
      const header=await take(80,true);
      const size=Number(header.toString().split(" ")[2]);
      check(Number.isSafeInteger(size) && size>=0 && size<=limit && header.equals(Buffer.from(id+" "+type+" "+size+"\n")));
      child.stdin.write("contents "+id+"\n");
      check(header.equals(await take(header.length)));
      const body=await take(size+1);
      check(body[size]===10 && !rest.length);
      return body.subarray(0,size);
    },
    async close(success:boolean) {
      if (!success) fail();
      else child.stdin.end();
      child.stdout.resume();
      const ok=await closed;
      if (success) check(ok);
    }
  };
}

// One lazy process per explicit read. The caller also verifies the complete object ID.
export async function withPackReader<T>(root:string,valid:()=>boolean,run:(read:PackRead)=>Promise<T>) {
  let dir:string|undefined,reader:ReturnType<typeof launch>|undefined,success=false;
  try {
    const result=await run(async(id,type,limit)=>{
      check(valid());
      if (!reader) {
        dir=mkdtempSync(join(temporaryRoot(root),"aegis-review-"));
        if (windows) {
          await prepareWindows(dir);
          check(valid());
        } else check(!(lstatSync(dir).mode & 0o077));
        mkdirSync(join(dir,"refs"));
        const packs=join(dir,"objects/pack");
        mkdirSync(packs,{recursive:true});
        writeFileSync(join(dir,"HEAD"),"ref: refs/heads/empty\n",{flag:"wx"});
        copyPacks(root,packs);
        check(valid());
        reader=launch(dir);
      }
      const bytes=await reader.read(id,type,limit);
      check(valid());
      return bytes;
    });
    success=true;
    return result;
  } finally {
    try {await reader?.close(success)}
    finally {if (dir) rmSync(dir,{recursive:true,force:true,maxRetries:3})}
  }
}

export type PackRead=(id:string,type:string,limit:number)=>Promise<Buffer>;
