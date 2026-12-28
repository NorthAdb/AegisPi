// Windows-only R08C diagnostic. Always run after the unmodified candidate gate.
// The two child processes handle one fixed, ordinary sentence, not operator data.
// No probe result can replace the signed R08C assertion or identify its cause alone.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const sample = Buffer.from("The train arrives at noon.", "ascii");
// Progress bytes: arithmetic, framework assembly, end of input, start of output.
// Emit no paths or diagnostic text, including on an incomplete child execution.
const probe = String.raw`
  $ErrorActionPreference = 'Stop'
  $stream = [Console]::OpenStandardOutput()
  if ([Math]::Sqrt(81) -ne 9) { exit 41 }
  $stream.WriteByte(49); $stream.Flush()
  Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1" -ErrorAction Stop
  Add-Type -AssemblyName System.Security
  $stream.WriteByte(50); $stream.Flush()
  $bytes = New-Object IO.MemoryStream
  [Console]::OpenStandardInput().CopyTo($bytes)
  $stream.WriteByte(51); $stream.Flush()
  $same = $env:TEMP -and ([IO.Path]::GetTempPath().TrimEnd('\') -eq $env:TEMP.TrimEnd('\'))
  $stream.WriteByte(52)
  if ($same) { $stream.WriteByte(89) } else { $stream.WriteByte(78) }
  $stream.Write($bytes.ToArray(), 0, $bytes.Length)
  $stream.Flush()
`;

function measure(profileNo: 0 | 1, temp: string) {
  const root = process.env["SystemRoot"] ?? "C:\\Windows";
  // First match the system helper's minimal environment. Only the second
  // isolated arithmetic child gets explicit scratch paths, never the app.
  const env = profileNo === 0 ? { SystemRoot: root } : { SystemRoot: root, TMP: temp, TEMP: temp };
  const start = performance.now();
  const child = spawnSync(join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(probe, "utf16le").toString("base64")],
    { input: sample, windowsHide: true, timeout: 25_000, maxBuffer: 32_768, env });
  const output = child.stdout ?? Buffer.alloc(0);
  let phaseReached = 0;
  while (phaseReached < 4 && output[phaseReached] === 49 + phaseReached) phaseReached++;
  return { profileNo, phaseReached, durationMs: Math.round(performance.now() - start),
    childExit: child.status ?? -1, timedOut: !!child.error && "code" in child.error && child.error.code === "ETIMEDOUT",
    echoed: !child.error && output.subarray(5).equals(sample), temporaryMatch: output[4] === 89 };
}

function atomicRoundTrip(directory: string) {
  const target = join(directory, "arithmetic.json"), scratch = target + ".tmp";
  for (const n of [9, 10]) {
    const text = JSON.stringify({ n }) + "\n";
    writeFileSync(scratch, text, { flag: "wx", mode: 0o600, flush: true });
    renameSync(scratch, target);
    if (readFileSync(target, "utf8") !== text) return false;
  }
  return true;
}

if (process.platform !== "win32") {
  console.log(JSON.stringify({ status: "NOT_RUN" }));
  process.exitCode = 1;
} else {
  let dir: string | undefined, canonicalRoot = false, atomicWrite = false;
  const systemProbes: ReturnType<typeof measure>[] = [];
  try {
    const root = realpathSync.native(tmpdir());
    canonicalRoot = !relative(tmpdir(), root);
    dir = mkdtempSync(join(root, "r08c-"));
    systemProbes.push(measure(0, dir));
    systemProbes.push(measure(1, dir));
    atomicWrite = atomicRoundTrip(dir);
  } catch { /* The failed operation stays uncredited; do not log system paths. */ }
  finally {
    if (dir) {
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); }
      catch { atomicWrite = false; }
    }
  }
  const ok = canonicalRoot && atomicWrite && systemProbes.length === 2 &&
    systemProbes.every(p => p.childExit === 0 && !p.timedOut && p.echoed && p.phaseReached === 4 &&
      (p.profileNo === 0 || p.temporaryMatch));
  console.log(JSON.stringify({ status: ok ? "PASS" : "FAIL", canonicalRoot, atomicWrite, systemProbes }));
  if (!ok) process.exitCode = 1;
}
