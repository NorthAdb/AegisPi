import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { foreground } from "../../src/runtime/foreground/command.ts";
import { CommandOutput, diagnostics } from "../../src/runtime/foreground/output.ts";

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

const head = "TAP version 13\n  code: 'ERR_ASSERTION'\n  name: 'AssertionError'\n  expected: 1\n";
const tail = "  actual: 2\n  operator: 'strictEqual'\n  stack: |-\n    TestContext.<anonymous> (/tmp/sum.test.ts:42:9)\n" +
  "1..1\n# tests 1\n# suites 0\n# pass 0\n# fail 1\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1.2\n";
for (const [out,err] of [["abef","cd"],["cd","abef"],["ace","bdf"],["a b filler ef","c\nd"],["abc","def"],["def","abc"],["abc suffix","prefix def"],["a\x1b[31mbcdef",""],["ab\nc","def"],
    ["abc","def"+"x".repeat(33000)],["\ufffd",""],["\x1b]52;",""]] as const) {
  const stream = new CommandOutput();
  stream.stdout.append(out.slice(0,1));
  stream.stdout.append(out.slice(1));
  stream.stderr.append(err);
  assert("omitted" in diagnostics(stream.finish(undefined,true),["abcdef"]));
}
for (const path of ["D:\\sample\\raw\\note.txt","[raw/a.txt:1]","[wiki/a.txt:42]","（raw/b）","wiki/file.md","/tmp/briefings/a","/a/pi-durable.sqlite","./.env"]) {
  const stream=new CommandOutput();
  stream.stderr.append(path+" line 1: PRIVATE");
  assert(!JSON.stringify(diagnostics(stream.finish(undefined,true),[])).includes("PRIVATE"));
}
for (const n of [32767,32768,32769]) {
  const stream=new CommandOutput();
  stream.stdout.append("rawValue wikiPage Tokenizer.java:42\n".padEnd(n,"x "));
  const projected=diagnostics(stream.finish(undefined,true),[]);
  assert.equal("omitted" in projected,n>32768);
  if (n<=32768) assert.match(JSON.stringify(projected),/Tokenizer.java/);
  assert(Buffer.byteLength(JSON.stringify(projected))<8192);
}
const large = new CommandOutput();
large.stderr.append("first\n"+"中".repeat(9000)+"\nlast\n");
const excerpt = JSON.stringify(diagnostics(large.finish(undefined,true),[]));
assert.match(excerpt,/first.*last/);
assert(Buffer.byteLength(excerpt)<8192);
const split = new CommandOutput();
split.stdout.append(head);
split.stderr.append(tail);
assert.equal(split.finish("sum.test.ts").stdout.tap, undefined);
assert.equal(split.finish("sum.test.ts").stderr.tap, undefined);
split.stdout.append(tail.slice(0,-1));
assert.equal(split.finish("sum.test.ts").stdout.tap, undefined);
split.stdout.append("\n");
assert.ok(!Object.hasOwn(split.finish("other.test.ts").stdout.tap!, "assertion"));
assert.deepEqual(Reflect.get(split.finish("sum.test.ts").stdout.tap!, "assertion"), {line:42,column:9,expected:1,actual:2});
for (const n of [32767, 32768, 32769, 80025, 1200025, 8388613]) {
  const out = new CommandOutput();
  const stream = head + tail.replace("1..1", "中" + "x".repeat(n - head.length - tail.length - 4) + "\n1..1");
  out.stdout.append(stream.slice(0, 10));
  out.stdout.append(stream.slice(10));
  out.stderr.append(stream);
  const result = out.finish("sum.test.ts");
  assert.equal(result.stdout.total, n);
  assert.equal(result.stdout.tap?.failed, n <= 32768 ? 1 : undefined);
  assert.deepEqual(result.stderr, {total:n,omitted:n});
}
for (const mode of ["badcwd", "badshell", "secret", "cancelled", "deadline"]) {
  const receipt = await launch(mode).finish(["deadline", "cancelled"].includes(mode) ?
    mode === "deadline" ? "timeout" : "cancelled" : "denied");
  assert.equal(receipt?.effects, "none");
}
const tools = launch("tools");
const ok = await tools.finish("exited");
assert.equal(ok?.code, 0);
assert.equal(ok.output?.stdout.tap, undefined);
assert.doesNotMatch(JSON.stringify(ok), /Tests passed/);
console.log(read(join(tools.cwd, "env")));
for (const n of [32759, 32760, 32761, 80025, 1200025, 8388613]) {
  const result = await launch("out" + n).finish("exited");
  assert.equal(result?.code, 7);
  assert.deepEqual(result.output, {
    stdout: { total: n + 8, omitted: n + 8 },
    stderr: { total: 113, omitted: 113 },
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
