import { execFileSync } from "node:child_process";
import { linkSync,realpathSync,unlinkSync,writeFileSync } from "node:fs";
import { join,resolve } from "node:path";
import { randomUUID } from "node:crypto";

// Explicit output directory only. Never change login items or system trust.
const [root,out,port="4310"]=process.argv.slice(2);
if (!root || !out || !/^[1-9]\d{0,4}$/.test(port) || +port>65535) throw Error("Expected data directory, shortcut directory and optional port");
const repo=resolve(import.meta.dirname,"..");
const data=realpathSync.native(root),destination=realpathSync.native(out);
const node=process.execPath;
const windows=process.platform==="win32";
if ([repo,data,node,destination].some(s=>windows ? /[%\r\n"]/.test(s) : !/^[/\p{L}\p{N}_. -]+$/u.test(s)))
  throw Error("Unsupported shortcut path");
if (execFileSync(node,["src/index.ts","--data-dir",data,"--check-installation"],
  {cwd:repo,encoding:"utf8",windowsHide:true}).trim()!=="current") throw Error("Initialize this installation first");
const suffix=windows?".lnk":".desktop";
const temp=join(destination,randomUUID()+suffix);
const target=join(destination,"AegisPi"+suffix);
if (windows) {
  const exe=join(process.env.SystemRoot!,"System32/WindowsPowerShell/v1.0/powershell.exe");
  const args='-NoProfile -WindowStyle Hidden -File "'+join(repo,"scripts/manage-local.ps1")+
    '" -Action desktop -NodeExe "'+node+'" -DataDir "'+data+'" -Port '+port;
  // WScript.Shell converts arguments through the active ANSI code page.
  // Use the Unicode Shell object and verify the saved link before publishing.
  writeFileSync(temp,"",{flag:"wx"});
  try {
    execFileSync(exe,["-NoProfile","-NonInteractive","-Command",`
      $ErrorActionPreference='Stop'
      $shell = New-Object -ComObject Shell.Application
      $folder = $shell.NameSpace([IO.Path]::GetDirectoryName($env:LINK_PATH))
      $name = [IO.Path]::GetFileName($env:LINK_PATH)
      $link = $folder.ParseName($name).GetLink
      $link.Path = $env:LINK_EXE
      $link.Arguments = $env:LINK_ARGS
      $link.WorkingDirectory = $env:LINK_REPO
      $link.Save($env:LINK_PATH)
      # GetLink.Arguments truncates at 259 UTF-16 units.
      $item = $folder.ParseName($name)
      $saved = $item.GetLink
      if ($saved.Path -ne $env:LINK_EXE -or $saved.WorkingDirectory -ne $env:LINK_REPO -or
          ![string]::Equals($item.ExtendedProperty('System.Link.Arguments'),$env:LINK_ARGS,[StringComparison]::Ordinal)) { throw 'Invalid shortcut' }
    `],{windowsHide:true,env:{...process.env,LINK_PATH:temp,LINK_EXE:exe,LINK_ARGS:args,LINK_REPO:repo}});
  } catch (error) {unlinkSync(temp);throw error}
} else {
  const cmd='/usr/bin/env "AEGISPI_NODE_EXE='+node+'" "AEGISPI_DATA_DIR='+data+'" AEGISPI_PORT='+port+
    ' /bin/bash "'+join(repo,"scripts/manage-local.sh")+'" desktop';
  writeFileSync(temp,"[Desktop Entry]\nType=Application\nName=AegisPi\nTerminal=false\nExec="+cmd+"\n",{flag:"wx",mode:0o700});
}
try {linkSync(temp,target)} finally {unlinkSync(temp)}
console.log("AegisPi shortcut created");
