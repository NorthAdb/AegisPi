import { existsSync, realpathSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import { environment } from "./environment.ts";

export const directPrograms:readonly string[] = ["node","python","python3","java","javac"];

// The rendered text is only a conservative risk/duplicate key. It is never
// interpreted as shell input when args are supplied.
export function commandText({command,args}:{command:string;args?:string[]}) {
  if (args===undefined) return command;
  if (!directPrograms.includes(command) || !Array.isArray(args) || args.length>64 ||
      args.some(s=>typeof s!=="string" || !s || /[\x00-\x1f\x7f"]/.test(s))) throw Error("invalid_argv");
  return [command,...args.map(s=>/\s/.test(s) ? '"'+s+'"' : s)].join(" ");
}
export function direct(input:{command:string;args?:string[]}) {
  if (!input.args) return;
  const win=process.platform==="win32";
  const name=input.command+(win?".exe":"");
  const file=input.command==="node" ? process.execPath :
    environment("<temporary>").PATH!.split(delimiter).filter(Boolean).map(dir=>join(dir,name)).find(f=>existsSync(f));
  if (!file) throw Error("program_unavailable");
  const program=realpathSync.native(file);
  const info=statSync(program,{bigint:true});
  if (!info.isFile() || !info.ino) throw Error("program_unavailable");
  return {argv:[program,...input.args],signature:[info.dev,info.ino,info.size,info.mtimeNs].join("/")};
}
