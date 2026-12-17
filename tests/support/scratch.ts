import { lstatSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Only successful controllers call this, after all children, DBs and mounts close.
// Never accept a CLI data directory, evidence path or child process argument.
export function removeTestScratch(directory: string, prefix: string): void {
  const root = realpathSync(tmpdir());
  const target = realpathSync(directory);
  const name = path.basename(directory);
  if (lstatSync(directory).isSymbolicLink() || path.dirname(target) !== root ||
      path.basename(target) !== name || !name.startsWith(prefix) || !/^[a-zA-Z0-9]{6}$/.test(name.slice(prefix.length))) {
    throw Error("Unexpected test scratch directory");
  }
  rmSync(target, { recursive: true, maxRetries: 8, retryDelay: 150 });
}
