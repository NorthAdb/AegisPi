import { dirname, join } from "node:path";
export const win = process.platform === "win32";
const system = "C:\\Windows\\System32";
export const interpreter = win ? join(system, "WindowsPowerShell\\v1.0\\powershell.exe") : "/bin/bash";

export function environment(scratch: string): Record<string, string> {
  const base = { HOME: scratch, TMP: scratch, TEMP: scratch, TMPDIR: scratch,
    NODE_DISABLE_COMPILE_CACHE: "1" };
  if (!win) return { ...base, PATH: dirname(process.execPath) + ":/usr/bin:/bin", LANG: "C.UTF-8" };
  return { ...base, SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", USERPROFILE: scratch,
    APPDATA: scratch, LOCALAPPDATA: scratch, ComSpec: join(system, "cmd.exe"),
    // With an isolated profile Windows PowerShell can otherwise cache modules in cwd.
    PSModuleAnalysisCachePath: "NUL", PATHEXT: ".COM;.EXE;.BAT;.CMD", POWERSHELL_TELEMETRY_OPTOUT: "1",
    PATH: [dirname(process.execPath), "C:\\Program Files\\Git\\cmd", system, dirname(interpreter)].join(";") };
}
