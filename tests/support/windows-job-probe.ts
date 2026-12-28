import {spawnSync} from "node:child_process";
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {environment, interpreter, loadUtility, loadManagement} from "../../src/runtime/foreground/environment.ts";
import assert from "node:assert/strict";

// Compile only. No worker, project, model or permission changes.
  for (const prefix of ["job-compile-", "中文-job-compile-"]) {
  const scratch = mkdtempSync(join(tmpdir(),prefix));
  const script = "$ErrorActionPreference='Stop'; " + loadUtility + loadManagement +
    "Add-Type -TypeDefinition ([IO.File]::ReadAllText([IO.Path]::Combine($PWD.Path,'Job.cs'))); " +
    "[Console]::WriteLine([ForegroundJob].FullName)";
  const start = performance.now();
  const child = spawnSync(interpreter, ["-NoLogo","-NoProfile","-NonInteractive","-Command",script], {
    env:environment(scratch), cwd:resolve("src/runtime/foreground"), timeout:90000,
    encoding:"utf8", windowsHide:true, maxBuffer:32768,
  });
  console.log({prefix,elapsedMs:Math.round(performance.now()-start), status:child.status});
  if (child.status !== 0) console.log(child.stderr.replaceAll(scratch,"<scratch>").slice(0,1200));
  assert.equal(child.status,0);
  assert.equal(child.stdout.trim(),"ForegroundJob");
}
