// Isolated cwd, no application data. Self-expiry is never credited as cleanup.
const fs = require("node:fs");
const { spawn, execFileSync } = require("node:child_process");
const [mode, role = "root"] = process.argv.slice(2);
const mark = name => fs.appendFileSync(name, JSON.stringify({
  pid: process.pid, parent: process.ppid, time: Date.now(), id: require("node:path").basename(process.cwd())
}) + "\n");
const child = next => spawn(process.execPath, [__filename, mode, next], { stdio: ["ignore","inherit","inherit"], windowsHide: true, detached: process.platform === "win32" && next === "leaf" }).unref();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  mark(role);
  if (role === "leaf") {
    setInterval(() => {
      mark("beat");
      if (mode === "writer") process.stdout.write("SYNTHETIC_PRIVATE\n");
    }, 25);
  } else if (role === "middle") {
    child("leaf");
    if (mode !== "tree") { while (!fs.existsSync("beat")) await sleep(10); return; }
  } else if (mode === "tools") {
    if (process.env.SYNTHETIC_KEY || process.env.OPENAI_API_KEY || process.env.AEGIS_HELLO ||
        process.env.AEGIS_GRANT || !process.cwd().includes("中文")) throw Error();
    fs.writeFileSync("env", JSON.stringify(Object.keys(process.env)));
    execFileSync("git", ["--version"]);
    execFileSync(process.execPath, [require("node:path").join(require("node:path").dirname(process.execPath),
      process.platform === "win32" ? "node_modules" : "../lib/node_modules", "npm/bin/npm-cli.js"), "-v"]);
    console.log("Tests passed: 1");
    return;
  } else if (mode.startsWith("out")) {
    const tail = "\nTest failed at sum.test.ts:42:9\nExpected: 13005\nActual: 1500\n";
    const n = Number(mode.slice(3));
    process.stdout.write("SYNTHETIC_HEAD\n" + "x".repeat(n - 15 - 17 - 15) + "SYNTHETIC_MIDDLE\n" + "SYNTHETIC_TAIL\n");
    process.stderr.write("SYNTHETIC_");
    await sleep(40);
    process.stdout.write("PRIVATE\n");
    process.stderr.write(Buffer.from([0xe4]));
    await sleep(30);
    process.stderr.write(Buffer.from([0xb8,0xad]));
    process.stderr.write("\x1b[31mActual: 123\nunknownExpected: 999\n" + tail);
    process.exitCode = 7;
    return;
  } else {
    child("middle");
    while (!fs.existsSync("release")) await sleep(20);
    return;
  }
  setTimeout(() => process.exit(99), 45000);
}
setTimeout(() => process.exit(98), 48000).unref();
main();
