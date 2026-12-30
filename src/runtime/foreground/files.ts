import { type BigIntStats, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createEditTool, createReadTool, createWriteTool, type EditToolInput } from "@earendil-works/pi-durable/tools";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import { checkOrdinaryText, ordinaryPath } from "../../capabilities/workspace/managed-files.ts";
import { sourceIdentifiers } from "./output.ts";
import { sha256Hex } from "../../governance/canonical.ts";

export type Evidence = { path:string; version:string; before?:string; after?:string; originalBody?:string; currentBody?:string };
// Conservative evidence only. Comment-like text inside strings may also
// suppress a repeat. No parsing or changes to actual file contents.
export function withoutComments(text:string) {
  return text.replace(/\/\*[\s\S]*?(?:\*\/|$)|<!--[\s\S]*?(?:-->|$)|\/\/[^\n]*|(?:^|\s)(?:#|-- )[^\n]*/gm," ");
}
// Only credit Python block-boundary edits for simple, unambiguous physical
// lines. Ignore column widths. Multiline strings, continuations and nested
// expressions retain the conservative text-only comparison.
function blockShape(text:string) {
  if (/'''|"""|\\[ \t]*\r?\n|^[ \t]*\t/m.test(text)) return;
  const levels=[0],shape:number[]=[];
  let header=false;
  for (const raw of text.split(/\r?\n/)) {
    const line=raw.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g,"S").split("#")[0]!.trimEnd();
    if (!line) continue;
    if (/['"]/.test(line)) return;
    let balance=0;
    for (const c of line) {
      if ("([{".includes(c)) balance++;
      if (")]}".includes(c) && --balance<0) return;
    }
    if (balance) return;
    const column=line.length-line.trimStart().length;
    if (column>levels.at(-1)!) {
      if (!header) return;
      levels.push(column);
    }
    while (column<levels.at(-1)!) levels.pop();
    if (column!==levels.at(-1)) return;
    shape.push(levels.length);
    header=/^\s*(?:async\s+)?(?:def|class|if|elif|else|for|while|try|except|finally|with|match|case)\b.*:$/.test(line);
  }
  return shape.join(",");
}

export function repairBodies(path:string,before:string|undefined,after:string) {
  // Keep floor division in the existing indentation-sensitive comparison.
  const digest=(text:string)=>sha256Hex((path.endsWith(".py")
    ? text.replace(/#[^\n]*/g," ") : withoutComments(text)).replace(/\s+/g,""));
  const originalBody=before===undefined ? undefined : digest(before);
  const currentBody=digest(after);
  if (path.endsWith(".py") && before!==undefined && originalBody===currentBody) {
    const a=blockShape(before),b=blockShape(after);
    if (a && b && a!==b && a.split(",").length===b.split(",").length &&
        before.split(/\r?\n/).map(s=>s.trimStart()).join("\n")===after.split(/\r?\n/).map(s=>s.trimStart()).join("\n"))
      return {originalBody:sha256Hex(originalBody+a),currentBody:sha256Hex(currentBody+b)};
  }
  return {originalBody,currentBody};
}

type Access = {
  root:string;
  secrets():readonly string[];
  check(name:string, path:string):void;
  beforeWrite?(evidence:{path:string;before?:string;after:string},version:string):void;
  edited?(before:string,after:string):void;
  uncertain?():void;
  record(evidence:Evidence):void;
};

function requireExact(ok:unknown):asserts ok {
  if (!ok) throw Error("native_conflict");
}

// Independent byte expectation only. Pi still decides whether to edit and supplies the diff.
function expected(original:string, edits:EditToolInput["edits"]) {
  const bom = original.startsWith("\ufeff") ? "\ufeff" : "";
  const body = original.slice(bom.length);
  const crlf = body.includes("\r\n");
  requireExact(!/\r(?!\n)/.test(body) && !(crlf && /(?<!\r)\n/.test(body)));
  const text = body.replaceAll("\r\n","\n");
  requireExact(Array.isArray(edits) && edits.length && edits.length<=64);
  const spans = edits.map(({oldText,newText})=>{
    requireExact(oldText && !oldText.includes("\r") && !newText.includes("\r"));
    const start = text.indexOf(oldText);
    requireExact(start>=0 && text.indexOf(oldText,start+1)<0);
    return {start,end:start+oldText.length,newText};
  }).sort((a,b)=>a.start-b.start);
  let result = bom, cursor = 0;
  for (const {start,end,newText} of spans) {
    requireExact(start>=cursor);
    result += text.slice(cursor,start)+newText;
    cursor = end;
  }
  result += text.slice(cursor);
  return crlf ? result.replaceAll("\n","\r\n") : result;
}

export function fileVersion(stat:BigIntStats) {
  const entity=[stat.dev,stat.ino,stat.birthtimeNs].join("/");
  return {entity,version:sha256Hex([entity,stat.size,stat.ctimeNs,stat.mtimeNs].join("/"))};
}

// The caller grants ordinary project text only. No image, URL, alternate stream or guessed spelling.
export function inspect(root:string, name:string, create:boolean) {
  requireExact(realpathSync.native(root)===root && ordinaryPath(sourceIdentifiers(name)) &&
    !/\.(?:sqlite\d*|db|wal|pem|pfx|key|keystore|exe|dll|jar|zip|png|gif|jpe?g|pdf|bin)(?:-wal|-shm)?$/i.test(name));
  let path = root;
  for (const part of name.split("/")) {
    requireExact(part && !/[:*?"<>|\x00-\x1f]|[ .]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
    path = join(path,part);
    const stat = lstatSync(path,{bigint:true,throwIfNoEntry:false});
    if (!stat) { requireExact(create); continue; }
    requireExact(!stat.isSymbolicLink() && realpathSync.native(path)===path);
    if (path!==resolve(root,name)) { requireExact(stat.isDirectory()); continue; }
    requireExact(stat.isFile() && stat.nlink===1n && stat.ino && stat.size<=262144n);
    return fileVersion(stat);
  }
  return {entity:"",version:""};
}

export function nativeDefinitions() {
  // Keep Pi's argument shapes and execution. Describe only the operations
  // permitted by this host, without modifying the SDK's shared schemas.
  const tools = [createReadTool(),createWriteTool(),createEditTool()] as ToolRegistration[];
  return tools.map(tool=>{
    const schema = tool.parameters as {properties:{path:object}};
    const path = {...schema.properties.path,description:"Project-relative file path using / separators. Omit the project root."};
    const description = tool.name==="read"
      ? "Read ordinary UTF-8 project text (file limit 256 KiB). Start at line 1. Continue with offset and limit if truncated. Use read to inspect failing entries and referenced files before editing."
      : tool.name==="write"
      ? "Create a new UTF-8 project file or update one created during this submission. For existing files use edit."
      : "For repairs, first reproduce the failure safely with verification=true before editing, even if the bug looks obvious. Make only the minimal fix. Preserve tests, data and unrelated code. "+tool.description+" Use a project-relative path. Read the file first and edit in a later turn.";
    return {...tool,description,parameters:{...schema,properties:{...schema.properties,path}}};
  });
}

export function nativeFiles(access:Access, state={created:new Map<string,string>(),installed:new Map<string,string>(),pages:new Map<string,string>()}):ToolRegistration[] {
  const {created,installed,pages} = state;
  function wrap(tool:ToolRegistration):ToolRegistration {
    const name = tool.name;
    return {...tool,replay:"unsafe",async execute(args,api,context) {
      const write:{state:"unwritten"|"unknown"|"verified"} = {state:"unwritten"};
      try {
        const input = args as {path:string;offset?:number;content?:string;edits:EditToolInput["edits"]};
        const path = input.path.replace(/^\.\//,"");
        const key = JSON.stringify([api.conversationId,path]);
        const base = api.env;
        requireExact(base);
        const safe = (value:string)=>{
          requireExact(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value));
          checkOrdinaryText(value.replace(/^\ufeff/u,""),access.secrets());
        };
        safe(path);
        const absolute = resolve(access.root,path);
        function check(actual:string) {
          requireExact(actual===absolute && !context.abortSignal?.aborted);
          access.check(name,path);
          return inspect(access.root,path,name==="write");
        }
        const initial = check(absolute);
        function queued(actual:string) {
          const current = check(actual);
          requireExact(current.entity===initial.entity &&
            (current.version===initial.version || installed.get(key)===current.version));
          return current;
        }
        if (name==="edit" && pages.has(key)) requireExact(pages.get(key)===initial.version);
        if (name==="read" && (input.offset ?? 1)>1) requireExact(pages.get(key)===initial.version);
        let snapshot:string|undefined, proposed:string|undefined, before:string|undefined;
        let version = initial.version;
        const env:typeof base = Object.create(base);
        env.openBinaryReader = async (actual,options,ctx)=>{
          requireExact(name==="read" && check(actual).version===version);
          const opened = await base.openBinaryReader(actual,options,ctx);
          if (!opened.ok) return opened;
          // Check the same opened object, including text outside the requested
          // page. A split marker must not become two separately allowed pages.
          try {
            const bytes = await opened.value.read(0,262145,ctx);
            requireExact(bytes.ok && bytes.value.length<=262144);
            safe(new TextDecoder("utf-8",{fatal:true}).decode(bytes.value));
            requireExact(check(actual).version===version);
            return opened;
          } catch (error) {
            await opened.value.close(ctx);
            throw error;
          }
        };
        env.readTextFile = async (actual,ctx)=>{
          const current = queued(actual);
          requireExact(name==="edit" && current.entity===initial.entity);
          const result = await base.readTextFile(actual,ctx);
          if (result.ok) {
            snapshot = result.value;
            safe(snapshot);
            version = current.version;
            requireExact(check(actual).version===version && readFileSync(actual).equals(Buffer.from(snapshot)));
            proposed = expected(snapshot,input.edits);
          }
          return result;
        };
        env.writeFile = async (actual,content,ctx)=>{
          requireExact(typeof content==="string" && content===(name==="edit" ? proposed : input.content));
          safe(content);
          const current = queued(actual);
          requireExact(name!=="edit" || current.version===version);
          if (current.entity) {
            // Full replacement is only for a file created and still owned by this submission.
            // Existing user material requires a precise edit.
            if (name==="write") requireExact(created.get(key)===current.version);
            const bytes = readFileSync(actual);
            safe(bytes.toString());
            requireExact(bytes.equals(Buffer.from(snapshot ?? bytes.toString())));
            before = sha256Hex(bytes.toString());
          }
          requireExact(check(actual).version===current.version);
          access.beforeWrite?.({path,...(before ? {before} : {}),after:sha256Hex(content)},current.version);
          write.state = "unknown";
          requireExact(!ctx.abortSignal?.aborted && check(actual).version===current.version);
          // Pi 1.12 forwards cancellation past the truncating open. Finish
          // only this admitted write, then recheck the original authority.
          const result = await base.writeFile(actual,content,BACKGROUND_CONTEXT);
          if (result.ok) {
            const written = inspect(access.root,path,false);
            requireExact(!current.entity || written.entity===current.entity);
            requireExact(readFileSync(actual).equals(Buffer.from(content)));
            requireExact(!ctx.abortSignal?.aborted && check(actual).version===written.version);
            version = written.version;
            write.state = "verified";
            if (!current.entity || created.get(key)===current.version) created.set(key,version);
            else created.delete(key);
            installed.set(key,version);
            pages.delete(key);
            access.record({path,version,before,after:sha256Hex(content),
              ...repairBodies(path,snapshot,content)});
            if (name==="edit" && snapshot!==undefined) access.edited?.(snapshot,content);
          }
          return result;
        };
        const result = await tool.execute(args,{...api,env},context);
        requireExact((name==="read" || write.state==="verified") && check(absolute).version===version && "output" in result && result.output);
        for (const part of result.output) {
          requireExact(part.type==="text");
          safe(part.text);
        }
        if (name==="read") {
          access.record({path,version});
          pages.set(key,version);
        }
        return result;
      } catch {
        if (write.state!=="unwritten") access.uncertain?.();
        const hint = write.state==="unwritten"
          ? " Check the project-relative path and permissions. Use edit for existing files."
          : " Stop and verify the file with the user before further actions.";
        return {isError:true,output:[{type:"text",text:"native_denied_or_changed:"+write.state+hint}]};
      }
    }};
  }
  return nativeDefinitions().map(wrap);
}
