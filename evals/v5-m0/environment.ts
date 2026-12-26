import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const root = realpathSync(resolve(import.meta.dirname, "../.."));
const node = realpathSync(process.execPath);
const win = process.platform === "win32";
const npm = join(dirname(node), win ? "npm.cmd" : "npm");
function verify(directory: string, search: string) {
  assert.equal(realpathSync(directory), root, "wrong checkout");
  for (const bin of [node, npm]) {
    const found = search.split(delimiter).map(dir => join(dir, basename(bin))).find(file => existsSync(file));
    assert.ok(found && realpathSync(found) === realpathSync(bin), "wrong PATH");
  }
}
const scratch = mkdtempSync(join(tmpdir(), "aegis-env-"));
const other = join(scratch, basename(root));
mkdirSync(other);
try {
  verify(process.cwd(), process.env.PATH!);
  assert.throws(() => verify(other, process.env.PATH!), /wrong checkout/);
  assert.throws(() => verify(root, scratch), /wrong PATH/);
} finally { rmdirSync(other); rmdirSync(scratch); }
const npmVersion = execFileSync(win ? "cmd.exe" : npm, win ? ["/d", "/c", "npm.cmd --version"] : ["--version"],
  { encoding: "utf8" }).trim();
const db = new DatabaseSync(":memory:");
const sqlite = db.prepare("SELECT sqlite_version() v").get()?.v;
db.close();
assert.deepEqual([process.version, sqlite, npmVersion], ["v22.23.5", "3.54.1", "10.9.9"]);
const base = "ffd101ce3c671b0aa1f04ec06bc13665d11e5201";
assert.equal(git("rev-parse", "--is-shallow-repository"), "false");
assert.equal(git("diff", "--name-only", base, "--", "src", "package.json", "web/package.json",
  "package-lock.json", "web/package-lock.json"), "");
const locks = ["package-lock.json", "web/package-lock.json"].map(file => {
  const bytes = readFileSync(file);
  const canonical = execFileSync("git", ["show", base + ":" + file]);
  assert.equal(bytes.toString().replaceAll("\r\n", "\n"), canonical.toString().replaceAll("\r\n", "\n"));
  return createHash("sha256").update(bytes).digest("hex");
});
const packages = ["chord", "pi-ai", "pi-codemode", "pi-durable", "pi-mcp", "pi-telemetry"].map(name => {
  const dir = join(root, "node_modules", "@earendil-works", name);
  assert.equal(realpathSync(dir), dir);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  assert.equal(pkg.name, "@earendil-works/" + name);
  assert.equal(pkg.version, "1.10.0");
  return pkg.name + "@" + pkg.version;
});
console.log({ root, node, npm, npmVersion, nodeVersion: process.version, sqlite, packages, locks,
  head: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}"), status: git("status", "-sb") });
