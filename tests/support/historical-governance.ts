import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const revisions = {
  25: "f338752add2bf73343e705773f72875f75f45782",
  22: "fe8f8232d09785f55d68a9df51518ed5129d9c50",
  23: "1c6623cbf703653dd3463a0ac1ad6aed0aef475f",
};

// Keep the schema and budget writer together. Current writers require v25 usage columns.
export async function historicalGovernance(root: string, schema: keyof typeof revisions) {
  const dir = path.join(root, "v" + schema);
  mkdirSync(dir);
  const archive = path.join(dir, "governance.tar");
  execFileSync("git", ["archive", "--format=tar", "-o", archive, revisions[schema], "src/governance", "package.json"]);
  execFileSync("tar", ["-xf", archive, "-C", dir]);
  const load = (name: string) => import(pathToFileURL(path.join(dir, "src/governance", name)).href);
  const database: typeof import("../../src/governance/db.ts") = await load("db.ts");
  const budget: typeof import("../../src/governance/budget.ts") = await load("budget.ts");
  return { database, budget };
}
