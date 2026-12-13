import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Load the exact standalone database initializer from the signed-off M0 commit.
export async function historicalV19(root: string): Promise<typeof import("../../src/governance/db.ts")> {
  const file = path.join(root, "db-v19.mts");
  const revision = "c8c26684e178a10e90abd453521ff57b58657f19";
  writeFileSync(file, execFileSync("git", ["show", revision + ":src/governance/db.ts"], { windowsHide: true }), { flag: "wx" });
  return import(pathToFileURL(file).href);
}
