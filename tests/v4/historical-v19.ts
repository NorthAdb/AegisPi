import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Both signed-off M0 and the independent C1 migration use standalone initializers.
const revisions = {
  19: "c8c26684e178a10e90abd453521ff57b58657f19",
  20: "10a05894963560436bd3a9bd872062b2db28fe25",
};
export const historicalV19 = (root: string) => historicalDb(root, 19);
export async function historicalDb(root: string, version: 19 | 20): Promise<typeof import("../../src/governance/db.ts")> {
  const file = path.join(root, `db-v${version}.mts`);
  const revision = revisions[version];
  writeFileSync(file, execFileSync("git", ["show", revision + ":src/governance/db.ts"], { windowsHide: true }), { flag: "wx" });
  return import(pathToFileURL(file).href);
}
