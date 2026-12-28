import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { benchEnvironment, withScratch } from "../cognition/support.ts";
import { B02_CORPUS_PAGES } from "./bilingual-fixtures.ts";
import assert from "node:assert/strict";
import { measure } from "./measure.ts";

// Frozen B02 inputs from c8c26684. Verify the working files, including local edits.
for (const [file, blob] of [
  ["bilingual-fixtures.ts", "fca7a37677e87caf45ad5f46f6008fff4eca7145"],
  ["frozen-results.json", "de4c8e2c4a6a0e24eda0c42c29b28e31928077b3"],
]) {
  const actual = execFileSync("git", ["hash-object", "evals/retrieval/" + file], { windowsHide: true, encoding: "utf8" });
  assert.equal(actual.trim(), blob, file);
}
const revision = execFileSync("git", ["rev-parse", "HEAD"], { windowsHide: true, encoding: "utf8" }).trim();
const dev = !process.argv.includes("--full");
const environment = { ...benchEnvironment(), cpuModel: os.cpus()[0]?.model, cpuCount: os.cpus().length,
  totalMemoryBytes: os.totalmem(), corpusBytes: B02_CORPUS_PAGES.reduce((n, p) => n + p.byteLength, 0) };
console.log(JSON.stringify({ id: "K06", revision, environment, split: dev ? "dev" : "all" }));

await withScratch(async root => {
  const comparable = measure(path.join(root, "comparable"), dev);
  const product = measure(path.join(root, "product"), dev, false);
  for (const result of [comparable, product]) console.log(JSON.stringify(result));
  const passed = [comparable, product].every(result => result.metrics.every(group => group.pass));
  console.log(JSON.stringify({ id: "K06", revision, status: dev ? "DEV_ONLY" : passed ? "PASS" : "FAIL",
    comparable: comparable.metrics, product: product.metrics }));
  if (!passed) process.exitCode = 1;
});
