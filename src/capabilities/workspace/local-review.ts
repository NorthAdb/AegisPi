import { sha256Hex } from "../../governance/canonical.ts";
import { validateAttachmentImage } from "../attachments/images.ts";
import { checkOrdinaryText,ordinaryPath } from "./managed-files.ts";
import { listWorkspaceFilePaths,listReviewPaths,readReviewBytes,WorkspaceReadError,workspaceFileIdentity } from "./reader.ts";
import { withPackReader } from "./git-pack.ts";
import { blobId,gitReview,gitMetadata } from "./git-review.ts";
import { validateAndResolveWorkspacePath } from "./path-jail.ts";

function check(condition:unknown):asserts condition {
  if (!condition) throw Error("review_unavailable");
}

// Only a single frame at the logical screen size, without comment or
// application extensions. Animated or ambiguous inputs are not played.
function staticGif(bytes:Buffer) {
  check(/^GIF8[79]a$/.test(bytes.subarray(0,6).toString()));
  const width=bytes.readUInt16LE(6),height=bytes.readUInt16LE(8);
  check(width && height && width<=2000 && height<=2000);
  const palette=(flags:number)=>flags&128 ? 6<<(flags&7) : 0;
  let i=13+palette(bytes[10]!);
  if (bytes[i]===33) {
    check(bytes[i+1]===249 && bytes[i+2]===4 && bytes[i+7]===0);
    i+=8;
  }
  check(bytes[i]===44 && bytes.readUInt32LE(i+1)===0 && bytes.readUInt16LE(i+5)===width &&
    bytes.readUInt16LE(i+7)===height);
  i+=10+palette(bytes[i+9]!);
  check(bytes[i]!>=2 && bytes[i]!<=8 && bytes[i+1]);
  i++;
  while(i<bytes.length && bytes[i]) i+=1+bytes[i]!;
  check(i+2===bytes.length && bytes[i]===0 && bytes[i+1]===59);
  return {width,height,bytes};
}

// Only the owner's explicit local Git action may use this reader.
export async function explicitGitReview(root:string,binding:string,secrets:readonly string[],selected:unknown,valid:()=>boolean) {
  let packed=false;
  const result=await withPackReader(root,valid,read=>
    localReview(root,binding,secrets,"git",selected,false,valid,(dir,eligible)=>
      gitReview(dir,eligible,(...args)=>{packed=true;return read(...args)})));
  // Recheck the selected file and metadata after waiting for the child to exit.
  check(valid());
  if (packed) check(result.reviewStamp===(await localReview(root,binding,secrets,"git",selected,true,valid)).reviewStamp);
  return result;
}

type Snapshot=Awaited<ReturnType<typeof gitReview>>;
type Reader=(root:string,eligible:(path:string)=>boolean)=>Promise<Snapshot>|(Omit<Snapshot,"blob">&{blob:(id:string)=>string});
export async function localReview(root:string,binding:string,secrets:readonly string[],kind:"pictures"|"git",
    selected?:unknown,pulse=false,checkAccess:()=>boolean=()=>true,readGit:Reader=gitReview) {
  const deadline=performance.now()+15000;
  const pictures=kind==="pictures";
  const suffix=pictures ? /\.(?:png|jpe?g|webp|gif)$/i :
    /\.(?:txt|md|tsv|csv|tsx?|jsx?|cjs|mjs|py|java|json|ya?ml|css|sql|toml|lock|go|rs|cpp|c|h)$/i;
  const eligible=(path:string)=>{
    if (!ordinaryPath(path) || !suffix.test(path) || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path)) return false;
    const resolved=validateAndResolveWorkspacePath(root,path);
    if (!resolved.ok || resolved.normalizedRelPath!==path) return false;
    try {checkOrdinaryText(path,secrets);return true} catch {return false}
  };
  const request=selected as {path:string;version:string}|undefined;
  if (selected!==undefined) check(request && typeof request.path==="string" &&
    typeof request.version==="string" && Object.keys(request).length===2);
  function witness(stamp:string) {
    let version;
    if (request) {
      check(eligible(request.path));
      try {
        const file=readReviewBytes(root,request.path,256*1024);
        version=[file.contentDigest,workspaceFileIdentity(file)];
      } catch(error) {
        if (!(error instanceof WorkspaceReadError && error.code==="workspace_file_missing")) throw error;
      }
    }
    return sha256Hex(JSON.stringify([binding,stamp,request?.path,version]));
  }
  if (pulse) {
    check(!pictures);
    const meta=gitMetadata(root);
    const reviewStamp=witness(meta.stamp);
    meta.confirm();
    return {reviewStamp,items:[],skipped:0,detail:undefined,commit:undefined,branch:undefined};
  }
  const git=pictures ? undefined : await readGit(root,eligible);
  if (git?.branch) checkOrdinaryText(git.branch,secrets);
  const paths=(pictures ? listWorkspaceFilePaths : listReviewPaths)(root,{mayRead:eligible,mayWalk:ordinaryPath});
  const work=new Set(paths);
  const names=new Set([...paths,...(git?.base.keys() ?? []),...(git?.index.keys() ?? []),...(git?.conflicts ?? [])]);
  check(names.size<=(pictures ? 128 : 4096));
  const rows:Array<{path:string;version:string;size?:number;staged:boolean;working:boolean;outside:boolean;
    deleted:boolean;conflict?:boolean;head?:string;index?:string;current?:string}>=[];
  let remaining=8*1024*1024,skipped=git?.skipped ?? 0;
  const reviewStamp=git && witness(git.stamp);
  let detail;
  let slice=performance.now();
  for (const path of [...names].sort()) {
    if (performance.now()-slice>40) {
      await new Promise<void>(resolve=>setImmediate(resolve));
      slice=performance.now();
      check(slice<deadline && checkAccess());
    }
    const limit=pictures ? 1024*1024 : 256*1024;
    let file;
    try {
      if (work.has(path)) file=readReviewBytes(root,path,Math.min(remaining,limit));
    } catch {skipped++;continue}
    if (file) remaining-=file.sizeBytes;
    const head=git?.base.get(path),index=git?.index.get(path);
    const current=file && (pictures ? file.contentDigest : blobId(file.bytes));
    const conflict=git?.conflicts.has(path);
    if (git && !conflict && head===index && index===current) continue;
    const version=sha256Hex(JSON.stringify([binding,kind,path,git?.commit,git?.indexVersion,head,index,current,
      file && workspaceFileIdentity(file)]));
    const row={path,version,size:file?.sizeBytes,staged:!!git && head!==index,working:!!index && index!==current,
      outside:!!git && !index && !!file,deleted:!!index && !file,conflict,head,index,current};
    rows.push(row);
    if (path!==request?.path) continue;
    check(request.version===version && !conflict);
    if (pictures) {
      check(file);
      const mime=/\.png$/i.test(path) ? "image/png" : /\.jpe?g$/i.test(path) ? "image/jpeg" :
        /\.gif$/i.test(path) ? "image/gif" : "image/webp";
      const image=mime==="image/gif" ? staticGif(file.bytes) : validateAttachmentImage(mime,file.bytes,{verifyPixelStream:true});
      detail={image:"data:"+mime+";base64,"+image.bytes.toString("base64"),width:image.width,height:image.height};
    } else if (git) {
      const originals=head ? await git.blob(head) : undefined;
      const staged=index ? await git.blob(index) : undefined;
      const working=file && new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(file.bytes);
      for (const content of [originals,staged,working]) if (content!==undefined) checkOrdinaryText(content,secrets);
      detail={originals,staged,working};
    }
  }
  if (git && request) check(reviewStamp===witness(git.stamp));
  git?.confirm();
  check(checkAccess());
  if (request) check(detail);
  const removed=rows.filter(r=>r.head && !r.index && !r.conflict);
  const items=rows.map(r=>{
    const source=!r.head && r.index && !r.conflict && removed.filter(s=>s.head===r.index);
    const from=source && source.length===1 && rows.filter(s=>!s.head && s.index===r.index).length===1 ? source[0]?.path : undefined;
    return {...r,from};
  });
  return {reviewStamp,items,skipped,branch:git?.branch,commit:git?.commit,detail};
}
