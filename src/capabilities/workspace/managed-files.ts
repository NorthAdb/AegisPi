import { sha256Hex } from "../../governance/canonical.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { classifyVaultPrivacy } from "../../governance/vault-privacy.ts";
import { rejectWebSecret } from "../web/reader.ts";
import { listWorkspaceFilePaths, readWorkspaceFile, statOperatorWorkspaceFile, workspaceFileIdentity, WorkspaceReadError } from "./reader.ts";
import { isWorkspaceConsolePath, uploadOperatorWorkspaceFile } from "./console-files.ts";
import { validateAndResolveWorkspacePath } from "./path-jail.ts";

export type ExactEdit = {path:string;version:string;before:string;after:string};
const textFile = /\.(?:txt|md|csv|ts|tsx|js|jsx|py|json|yaml|yml|css|sql|toml|lock)$/i;
export function ordinaryPath(name:string) {
  return isWorkspaceConsolePath(name) && !name.includes("\\") && !name.split("/").some(part =>
    /^(?:raw|wiki|briefings|AegisWiki|_conflicts|AppData|profiles?|user data|firefox|chrome|edge|node_modules)$/i.test(part) ||
    /credential|secret|password|cookie|private.key|id_rsa|token|login data|keychain|wallet|^env[.]/i.test(part));
}
function fail(code:string):never { throw new WorkspaceReadError(code); }

export function checkOrdinaryText(value:string,secrets:readonly string[]) {
    if (typeof value!=="string" || /[\ud800-\udfff]/u.test(value) || Buffer.byteLength(value)>256*1024) fail("managed_capacity");
    try { rejectWebSecret(value,secrets); } catch { fail("managed_restricted"); }
    if (classifyVaultPrivacy(value)!=="normal" ||
        /-----BEGIN [^-\n]*PRIVATE KEY-----|(?:api[_-]?key|password|secret|authorization)["']?\s*[:=]\s*\S|sk-[a-z0-9_-]{16,}/i.test(value))
      fail("managed_restricted");
    if (!scanMemoryText(value,{capacityChars:256*1024}).clean || /\0|<\|(?:system|assistant|user)\|>/i.test(value)) fail("managed_suspicious");
}
export function managedFiles(root:string, binding:string, secrets:readonly string[]) {
  const safe = (value:string) => checkOrdinaryText(value,secrets);
  function check(name:string) {
    safe(name);
    const result = validateAndResolveWorkspacePath(root,name);
    if (!result.ok || result.normalizedRelPath!==name || !ordinaryPath(name) || !textFile.test(name)) fail("managed_path_denied");
  }
  function load(name:string, expected?:string) {
    check(name);
    if (statOperatorWorkspaceFile(root,name).sizeBytes>256*1024) fail("managed_capacity");
    const file = readWorkspaceFile(root,name);
    safe(file.content);
    const version = sha256Hex(JSON.stringify([binding,name,workspaceFileIdentity(file),file.contentDigest]));
    if (expected!==undefined && expected!==version) fail("managed_version_changed");
    return {version,content:file.content,size:file.sizeBytes,digest:file.contentDigest};
  }
  function read(path:string,start=1,count=50,expected?:string) {
    if (!Number.isSafeInteger(start) || start<1 || !Number.isSafeInteger(count) || count<1 || count>100 ||
        (start>1 && !expected)) fail("managed_page_invalid");
    const {version,content,digest} = load(path,expected);
    const all = content.split(/\r\n?|\n/);
    if (start>all.length) fail("managed_page_invalid");
    const lines:string[] = [];
    let bytes = 0;
    for (const line of all.slice(start-1,start-1+count)) {
      if ((bytes+=Buffer.byteLength(JSON.stringify(line))+1)>6000) break;
      lines.push(line);
    }
    if (!lines.length) fail("managed_line_capacity");
    const end = start+lines.length-1;
    return {path,version,digest,start,end,total:all.length,lines,nextLine:end<all.length ? end+1 : null};
  }
  function search(query="",offset=0) {
    safe(query);
    if (query.length>128 || !Number.isSafeInteger(offset) || offset<0) fail("managed_page_invalid");
    const paths = listWorkspaceFilePaths(root,{mayWalk:ordinaryPath,mayRead:name=>ordinaryPath(name) && textFile.test(name)}).sort();
    const hits:{path:string;version:string;line:number|null}[] = [];
    let skipped=0, bytes=0, cursor=offset;
    for (;cursor<paths.length && cursor<offset+8;cursor++) {
      const path = paths[cursor]!;
      try {
        const file = load(path);
        if (bytes+file.size>1024*1024) break;
        bytes+=file.size;
        const line = query ? file.content.split(/\r\n?|\n/).findIndex(s=>s.includes(query))+1 : 0;
        if (!query || line || path.includes(query)) hits.push({path,version:file.version,line:line||null});
      } catch { skipped++; }
    }
    return {hits,skipped,nextOffset:cursor<paths.length ? cursor : null,coverage:"eligible text files, first hit per file"};
  }
  async function create(path:string,content:string|undefined,edit:ExactEdit|undefined,verify:()=>void) {
    check(path);
    if (!/\.(?:csv|md|txt)$/i.test(path) || (content===undefined)===(!edit)) fail("managed_input_invalid");
    if (edit) {
      if (!edit.version || !edit.before || typeof edit.after!=="string") fail("managed_input_invalid");
      const source = load(edit.path,edit.version);
      const index = source.content.indexOf(edit.before);
      if (index<0 || source.content.lastIndexOf(edit.before)!==index) fail("managed_match_not_unique");
      content = source.content.replace(edit.before,()=>edit.after);
    }
    safe(content!);
    const commit = () => {
      verify();
      if (edit) load(edit.path,edit.version);
    };
    commit();
    const receipt = await uploadOperatorWorkspaceFile(root,path,new Response(content).body!,undefined,commit);
    verify();
    const result = load(path);
    if (receipt.contentDigest!==result.digest) fail("managed_version_changed");
    return {path,version:result.version,digest:result.digest,bytes:result.size,
      ...(edit ? {diff:{before:edit.before,after:edit.after}} : {})};
  }
  function snapshot() {
    const entries:string[] = [];
    let total = 0;
    for (const path of listWorkspaceFilePaths(root,{mayWalk:ordinaryPath,mayRead:name=>ordinaryPath(name) && textFile.test(name)}).sort()) {
      const file = load(path);
      if ((total+=file.size)>4*1024*1024) fail("managed_capacity");
      entries.push(file.version);
    }
    return sha256Hex(JSON.stringify(entries));
  }
  function verify(path:string,version:string) {
    if (!version) fail("managed_version_changed");
    return load(path,version).digest;
  }
  function inspect(path:string,version:string) {
    if (typeof path!=="string" || typeof version!=="string" || !/^[a-f0-9]{64}$/.test(version)) fail("managed_version_changed");
    return {path,...load(path,version)};
  }
  return {read,search,create,snapshot,verify,inspect};
}
