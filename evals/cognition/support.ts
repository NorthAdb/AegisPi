import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rmDirWithRetry } from "../../tests/support/cli-helpers.ts";

export async function withScratch<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-cognitive-bench-")));
  try { return await run(root); }
  finally { await rmDirWithRetry(root); }
}

export const benchEnvironment = () => ({ platform: process.platform, arch: process.arch,
  node: process.version, sqlite: process.versions.sqlite });

export function report(name: string, value: object) {
  const json = JSON.stringify(value);
  if (process.argv.includes("--write-report")) {
    writeFileSync(fileURLToPath(new URL("../../docs/v3/eval-reports/" + name + ".json", import.meta.url)),
      JSON.stringify(value, null, 2) + "\n");
  }
  console.log(json);
}
export const answer = (modelId: string, value: unknown) => ({ modelId, kind: "text" as const, text: JSON.stringify(value) });
