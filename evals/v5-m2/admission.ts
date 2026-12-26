import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

// Substitute only the OS helper in this isolated process. No product fault switches.
const win = process.platform === "win32";
const source = join(import.meta.dirname, "../../src/runtime/foreground");
const file = win ? "Job.cs" : "linux-gate.ts";
const temp = mkdtempSync(join(tmpdir(), "aegis-refuse-"));
const helper = join(temp, file);
const original = readFileSync(join(source, file), "utf8");
const faults: Record<string, string> = win ? {
  denied: original.replace("static void Check", '[DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint rights, bool inherit, int pid); static void Check')
    .replace("AssignProcessToJobObject(job, worker.Handle)", "AssignProcessToJobObject(job, OpenProcess(0x1000, false, worker.Id))"),
  wrong: original.replace("IsProcessInJob(worker, job,", "IsProcessInJob(worker, CreateJobObject(IntPtr.Zero, null),"),
  lost: original.replace('Console.WriteLine("ready " + worker.Id);', "Environment.Exit(17);"),
} : {
  wrong: original.replace("start: id.start", 'start: "invalid"'),
  lost: original.replace("socket.write(JSON.stringify({ pid", "process.exit(17); socket.write(JSON.stringify({ pid"),
};
const hooks = registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    if (!win && url.endsWith("/foreground/group.ts")) {
      const text = readFileSync(new URL(url), "utf8");
      return { ...loaded, source: text.replace('return !readdirSync("/proc")', 'throw Error(); return !readdirSync("/proc")') };
    }
    if (!url.endsWith("/foreground/command.ts")) return loaded;
    const text = readFileSync(new URL(url), "utf8");
    const patched = text.replace('join(import.meta.dirname, "' + file + '")', JSON.stringify(helper));
    assert.notEqual(patched, text);
    return { ...loaded, source: patched };
  },
});
const { foreground } = await import("../../src/runtime/foreground/command.ts");
hooks.deregister();
for (const [name, code] of Object.entries(faults)) {
  assert.notEqual(code, original);
  const witness = join(temp, name);
  const instrumented = win ? code.replace(
    name === "denied" ? "Check(AssignProcess" : name === "wrong" ? "Check(IsProcess" : "Environment.Exit",
    match => 'System.IO.File.WriteAllText(' + JSON.stringify(witness) + ', "hit"); ' + match)
    : code.replace("./group.ts", pathToFileURL(join(source, "group.ts")).href)
      .replace('const socket =', 'import { writeFileSync } from "node:fs"; writeFileSync(' +
        JSON.stringify(witness) + ', "hit"); const socket =');
  writeFileSync(helper, instrumented);
  const result = await foreground({ cwd: temp, scratch: temp, command: "echo started > marker",
    timeoutMs: 6000, signal: new AbortController().signal });
  console.log(name, result);
  assert.ok(existsSync(witness), name);
  assert.equal(result.effects, "none");
  assert.equal(result.status, "denied");
  assert.ok(!existsSync(join(temp, "marker")));
}

// Lose the cleanup proof after a real dispatch. The same host must refuse a second one.
writeFileSync(helper, win ? original.replace('Console.WriteLine("clean");', "")
  : original.replace("./group.ts", pathToFileURL(join(source, "group.ts")).href));
const run = (path: string) => foreground({ cwd: temp, scratch: temp, command: "echo started > " + path,
  timeoutMs: 6000, signal: new AbortController().signal });
const uncertain = await run("first");
assert.ok(existsSync(join(temp, "first")));
assert.equal(uncertain.status, "unknown");
assert.equal(uncertain.cleanup, "unknown");
assert.equal((await run("second")).status, "denied");
assert.ok(!existsSync(join(temp, "second")));
console.log("unverified cleanup blocked next dispatch");
