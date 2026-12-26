import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { foreground } from "../../src/runtime/foreground/command.ts";
import { CommandOutput } from "../../src/runtime/foreground/output.ts";

const root = mkdtempSync(join(tmpdir(), "aegis-m2-"));
console.log(root);
process.env.SYNTHETIC_KEY = "SYNTHETIC_PRIVATE";
type Receipt = Awaited<ReturnType<typeof foreground>>;
const win = process.platform === "win32";
const read = (path: string) => readFileSync(path, "utf8");
function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return win || !read("/proc/" + pid + "/stat").includes(") Z ");
  } catch (e) {
    if (!["ENOENT", "ESRCH"].includes((e as NodeJS.ErrnoException).code!)) throw e;
    return false;
  }
}

// Identify only this host's dedicated worker, never search by process name.
function loseWorker(host: number) {
  if (win) {
    const observed = execFileSync("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `
        $guard = @(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${host}')
        if ($guard.Count -ne 1) { exit 1 }
        $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($guard[0].ProcessId)")
        $worker = @($children | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine.Contains('foreground\\windows-worker.ts') })
        if ($worker.Count -ne 1) { throw ($children.Name -join ',') }
        Write-Output ($children.Name -join ',')
        Stop-Process -Id $worker[0].ProcessId -Force -ErrorAction Stop`], { windowsHide: true });
    console.log("guard children", observed.toString().trim());
  } else {
    const children = read(`/proc/${host}/task/${host}/children`).trim().split(/\s+/);
    assert.equal(children.length, 1);
    const worker = Number(children[0]);
    assert.match(read(`/proc/${worker}/cmdline`), /linux-gate\.ts/);
    process.kill(worker, "SIGKILL");
  }
}

function launch(mode: string) {
  const cwd = mkdtempSync(join(root, "中文-" + mode + "-"));
  const scratch = join(cwd, "scratch");
  mkdirSync(scratch);
  copyFileSync(join(import.meta.dirname, "fixture.cjs"), join(cwd, "fixture.cjs"));
  const changes = new Set<string>();
  const watcher = watch(scratch, { recursive: true }, (_, file) => changes.add(String(file)));
  const start = Date.now();
  const host = fork(join(import.meta.dirname, "host.ts"), [cwd, scratch, mode], {
    silent: true, env: { ...process.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch },
  });
  let raw = "";
  let receipt: Receipt | undefined;
  host.on("message", value => { assert.equal(receipt, undefined); receipt = value as Receipt; });
  host.stdout!.on("data", chunk => raw += chunk);
  host.stderr!.on("data", chunk => raw += chunk);
  const finished = new Promise<void>(resolve => host.once("close", () => resolve()));
  const beat = () => existsSync(join(cwd, "beat")) ? read(join(cwd, "beat")).trim().split("\n").length : 0;
  const pid = (name: string) => JSON.parse(read(join(cwd, name)).trim()).pid as number;
  async function ready() {
    for (let i = 0; i < 200 && beat() < 4 && !receipt; i++) await delay(50);
    assert.ok(beat() >= 4 && alive(pid("leaf")) && alive(pid("root")) && !receipt, mode);
    assert.equal(alive(pid("middle")), mode === "tree");
    assert.equal(raw, "");
  }
  async function finish(expected: string, tree = false) {
    await Promise.race([finished, delay(21000, null, { ref: false }).then(() => assert.fail(mode))]);
    watcher.close();
    assert.equal(raw, "");
    assert.doesNotMatch(JSON.stringify(receipt ?? {}), /SYNTHETIC|PRIVATE|unknownExpected|fullOutputPath|structuredOutput|outputWindow|diagnostic|pi-output-/i);
    assert.ok(![...changes].some(path => path.includes("pi-output-")));
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 20000);
    const hostMaxRSS = mode === "crash" ? undefined : Number(read(join(cwd, "rss")));
    console.log(JSON.stringify({ mode, elapsed, receipt, files: changes.size, beats: beat(), hostMaxRSS, cwd }));
    if (mode === "crash") assert.equal(receipt, undefined);
    else {
      assert.equal(receipt?.status, expected);
      assert.equal(host.exitCode, 0);
      if (receipt?.effects === "none") assert.ok(!existsSync(join(cwd, "root")));
      else {
        assert.equal(receipt?.cleanup, "verified");
        assert.equal(read(join(cwd, "root")).trim().split("\n").length, 1);
      }
    }
    if (tree) {
      if (mode === "crash") await delay(1200);
      const before = beat();
      await delay(500);
      assert.equal(beat(), before);
      for (const name of ["root", "middle", "leaf"]) assert.ok(!alive(pid(name)), mode + name);
    }
    return receipt;
  }
  return { host, cwd, ready, finish, beat, pid, release: () => writeFileSync(join(cwd, "release"), "") };
}

const split = new CommandOutput();
split.stdout.append("Test failed at sum.test.ts:42:9\nExpected: 1\n");
split.stderr.append("Actual: 2\n");
split.stdout.append("Actual: 3");
assert.deepEqual(split.finish("sum.test.ts").stdout.lines, []);
assert.deepEqual(split.finish("sum.test.ts").stderr.lines, []);
split.stdout.append("\n");
assert.deepEqual(split.finish("other.test.ts").stdout.lines, []);
assert.equal(split.finish("sum.test.ts").stdout.lines.length, 3);
for (const n of [32767, 32768, 32769, 80025, 1200025, 8388613]) {
  const out = new CommandOutput();
  out.stdout.append("x".repeat(n - 13));
  out.stdout.append("Actual: 1500\n");
  assert.deepEqual(out.finish().stdout, { lines: [], total: n, omitted: n });
  out.stderr.append("x".repeat(n) + "\n" + "Tests passed: 1\n".repeat(9));
  assert.equal(out.finish().stderr.lines.length, 8);
  assert.equal(out.finish().stderr.omitted, n + 17);
}
for (const mode of ["badcwd", "badshell", "secret", "cancelled", "deadline"]) {
  const receipt = await launch(mode).finish(["deadline", "cancelled"].includes(mode) ?
    mode === "deadline" ? "timeout" : "cancelled" : "denied");
  assert.equal(receipt?.effects, "none");
}
const tools = launch("tools");
const ok = await tools.finish("exited");
assert.equal(ok?.code, 0);
assert.deepEqual(ok.output?.stdout.lines, ["Tests passed: 1"]);
console.log(read(join(tools.cwd, "env")));
for (const n of [32759, 32760, 32761, 80025, 1200025, 8388613]) {
  const result = await launch("out" + n).finish("exited");
  assert.equal(result?.code, 7);
  assert.deepEqual(result.output, {
    stdout: { total: n + 8, omitted: n + 8, lines: [] },
    stderr: { total: 113, omitted: 52, lines: ["Test failed at sum.test.ts:42:9", "Expected: 13005", "Actual: 1500"] },
  });
}
for (const mode of ["tree", "orphan", "timeout", "revoked", "closed", "silent", "writer", "lost", "crash"]) {
  const task = launch(mode);
  await task.ready();
  if (["silent", "writer"].includes(mode)) task.release();
  else if (mode === "lost") loseWorker(task.host.pid!);
  else if (mode === "crash") task.host.kill("SIGKILL");
  else if (mode !== "timeout") task.host.send(mode);
  const status = mode === "lost" ? "unknown" : ["tree", "orphan"].includes(mode) ? "cancelled" :
    mode === "silent" || (mode === "writer" && !win) ? "exited" : mode === "writer" ? "timeout" : mode;
  const result = await task.finish(status, true);
  if (status === "exited") assert.equal(result?.code, 0);
}
const a = launch("tree");
const b = launch("orphan");
await Promise.all([a.ready(), b.ready()]);
a.host.send("cancel");
const before = b.beat();
await a.finish("cancelled", true);
assert.ok(b.beat() > before && alive(b.pid("leaf")));
b.host.send("cancel");
await b.finish("cancelled", true);
console.log("PASS", readdirSync(root).length);
