import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
export const win = process.platform === "win32";
const system = "C:\\Windows\\System32";
export const interpreter = win ? join(system, "WindowsPowerShell\\v1.0\\powershell.exe") : "/bin/bash";

// Avoid discovery across the isolated profile. Only load the Windows PowerShell built-ins.
export const loadUtility = 'Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1" -ErrorAction Stop; ';
export const loadManagement = 'Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Management/Microsoft.PowerShell.Management.psd1" -ErrorAction Stop; ';

// Framework Add-Type fails on scratch paths outside the system code page.
// Pass Unicode arguments directly to the same Framework compiler. Only the
// bundled helper is compiled, before a worker can receive any command.
export function compileJob(source: string): string {
  return "$ErrorActionPreference='Stop'; " +
    "$fx=[Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory(); " +
    "$dll=[IO.Path]::Combine($env:TEMP,[Guid]::NewGuid().ToString()+'.dll'); " +
    "try { $null=& ($fx+'csc.exe') /nologo /noconfig /target:library ('/reference:'+$fx+'System.dll') " +
    "('/out:'+$dll) '" + source.replaceAll("'", "''") + "'; if ($LASTEXITCODE -ne 0) { throw 'compile' }; " +
    "$null=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes($dll)) } finally { [IO.File]::Delete($dll) }; ";
}

export function environment(scratch: string): Record<string, string> {
  const base = { HOME: scratch, TMP: scratch, TEMP: scratch, TMPDIR: scratch,
    GIT_CONFIG_NOSYSTEM:"1", GIT_CONFIG_GLOBAL:join(scratch,"gitconfig"), GIT_TERMINAL_PROMPT:"0", PYTHONUTF8:"1", PYTHONNOUSERSITE:"1", PYTHONDONTWRITEBYTECODE:"1",
    NODE_DISABLE_COMPILE_CACHE: "1" };
  if (!win) return { ...base, PATH: dirname(process.execPath) + ":/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" };
  return { ...base, SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", USERPROFILE: scratch,
    APPDATA: scratch, LOCALAPPDATA: scratch, ComSpec: join(system, "cmd.exe"),
    // With an isolated profile Windows PowerShell can otherwise cache modules in cwd.
    PSModuleAnalysisCachePath: "NUL", PATHEXT: ".COM;.EXE;.BAT;.CMD", POWERSHELL_TELEMETRY_OPTOUT: "1",
    PATH: [dirname(process.execPath), "C:\\Program Files\\Git\\cmd", system, dirname(interpreter),
      "C:\\Program Files\\Common Files\\Oracle\\Java\\javapath",
      ...Array.from({length:7},(_,i)=>join(homedir(),"AppData","Local","Programs","Python","Python3"+(15-i)))
        .filter(dir=>existsSync(join(dir,"python.exe")))].join(";") };
}
