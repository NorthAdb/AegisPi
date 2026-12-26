import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { resolveNpmCli } from "../fakes/platform-helpers.ts";

// Historical tests must not resolve Pi from the candidate's node_modules.
export function installV25(root: string) {
  const dir = path.join(root, "v25");
  const archive = path.join(root, "v25.tar");
  mkdirSync(dir);
  execFileSync("git", ["archive", "-o", archive, "f338752add2bf73343e705773f72875f75f45782",
    "src", "tests", "package.json", "package-lock.json"]);
  execFileSync("tar", ["-xf", archive, "-C", dir]);
  const cli = resolveNpmCli(process.execPath);
  if (!cli) throw new Error("Locked npm required");
  execFileSync(process.execPath, [cli, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: dir, stdio: "inherit" });
  return dir;
}
