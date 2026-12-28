import {spawnSync} from "node:child_process";
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {environment, interpreter} from "../../src/runtime/foreground/environment.ts";
import assert from "node:assert/strict";

// Compile only. No worker, project, model or permission changes.
for (const variant of ["default","cache","module","system","path","compiler"]) {
  const scratch = mkdtempSync(join(tmpdir(),"job-compile-"));
  const env = environment(scratch);
  if (variant==="cache") env.PSModuleAnalysisCachePath = join(scratch,"cache");
  if (variant==="system") Object.assign(env,{SystemDrive:"C:",ProgramData:"C:\\ProgramData",
    ProgramFiles:"C:\\Program Files",OS:"Windows_NT",PROCESSOR_ARCHITECTURE:"AMD64"});
  if (variant==="path") env.PATH="C:\\Windows\\System32";
  const script = [
    "$ErrorActionPreference='Stop'",
    "$t=[Diagnostics.Stopwatch]::StartNew()",
    "[Console]::WriteLine('start')",
    ...(variant==="module"?["Import-Module Microsoft.PowerShell.Utility"]:[]),
    "$a=[IO.File]::ReadAllText([IO.Path]::Combine($PWD.Path,'Job.cs'))",
    "[Console]::WriteLine($t.ElapsedMilliseconds)",
    "$null=Get-Command Add-Type",
    "[Console]::WriteLine($t.ElapsedMilliseconds)",
    ...(variant==="compiler"?[
      "$provider=[Microsoft.CSharp.CSharpCodeProvider]::new()",
      "$options=[CodeDom.Compiler.CompilerParameters]::new()",
      "$options.GenerateInMemory=$true",
      "$null=$options.ReferencedAssemblies.Add('System.dll')",
      "$result=$provider.CompileAssemblyFromSource($options,$a)",
      "[Console]::WriteLine($result.CompiledAssembly.GetType('ForegroundJob').FullName)"
    ]:["Add-Type -TypeDefinition $a","[Console]::WriteLine([ForegroundJob].FullName)"]),
    "[Console]::WriteLine($t.ElapsedMilliseconds)"
  ].join("; ");
  const start = performance.now();
  const child = spawnSync(interpreter, ["-NoLogo","-NoProfile","-NonInteractive","-Command",script], {
    env, cwd:resolve("src/runtime/foreground"), timeout:90000,
    encoding:"utf8", windowsHide:true, maxBuffer:32768,
  });
  const lines = child.stdout?.trim().split(/\r?\n/) ?? [];
  console.log(JSON.stringify({variant, elapsedMs:Math.round(performance.now()-start), status:child.status,
    started:lines[0]==="start", read:Number(lines[1]), found:Number(lines[2]),
    compiled:lines[3]==="ForegroundJob", compileMs:Number(lines[4])}));
  assert.equal(child.status,0);
  assert.equal(lines[3],"ForegroundJob");
}
