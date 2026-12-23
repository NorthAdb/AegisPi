import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

// Only for closed, synthetic recovery fixtures. Recursive cpSync can crash
// the locked Windows runtime on non-ASCII paths. Refuse links and overwrites.
export function copyFixture(from: string, to: string, omit?: string) {
  if (from === omit) return;
  const stat = lstatSync(from);
  mkdirSync(dirname(to), { recursive: true });
  if (stat.isDirectory()) {
    mkdirSync(to);
    for (const name of readdirSync(from)) copyFixture(join(from,name), join(to,name), omit);
  } else if (stat.isFile()) {
    copyFileSync(from, to, constants.COPYFILE_EXCL);
  } else throw new Error("Unsupported recovery fixture entry");
}
