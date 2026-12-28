import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { environment, interpreter } from "../../src/runtime/foreground/environment.ts";
import assert from "node:assert/strict";

// CI readiness only. Compile the real helper under the isolated profile, without running it.
const scratch = mkdtempSync(join(tmpdir(), "job-compile-"));
const script = [
  "$ErrorActionPreference='Stop'",
  "$t=[Diagnostics.Stopwatch]::StartNew()",
  "[Console]::WriteLine('start')",
  "Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PWD 'Job.cs')))",
  "[Console]::WriteLine([ForegroundJob].FullName)",
  "[Console]::WriteLine($t.ElapsedMilliseconds)"
].join("; ");
const start = performance.now();
const child = spawnSync(interpreter, ["-NoLogo","-NoProfile","-NonInteractive","-Command",script], {
  env: environment(scratch), cwd: resolve("src/runtime/foreground"), timeout: 90000,
  encoding: "utf8", windowsHide: true, maxBuffer: 32768,
});
const lines = child.stdout?.trim().split(/\r?\n/) ?? [];
console.log({elapsedMs:Math.round(performance.now()-start), status:child.status,
  started:lines[0]==="start", compiled:lines[1]==="ForegroundJob", compileMs:Number(lines[2])});
assert.equal(child.status,0);
assert.equal(lines[1],"ForegroundJob");
