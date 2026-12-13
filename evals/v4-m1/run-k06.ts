import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { benchEnvironment, withScratch } from "../cognitive-bench/support.ts";
import { B02_CORPUS_PAGES } from "../v4-m0/b02-bilingual-fixtures.ts";
import { live } from "./fixture.ts";
import { measure } from "./measure.ts";
import { history, replayEngine, verifyInputs } from "./retrieval-replay.ts";

verifyInputs();
const revision = execFileSync("git", ["rev-parse", "HEAD"], { windowsHide: true, encoding: "utf8" }).trim();
const dev = !process.argv.includes("--full");
const environment = { ...benchEnvironment(), cpuModel: os.cpus()[0]?.model, cpuCount: os.cpus().length,
  totalMemoryBytes: os.totalmem(), corpusBytes: B02_CORPUS_PAGES.reduce((n, p) => n + p.byteLength, 0) };
console.log(JSON.stringify({ id: "K06", revision, history, environment, split: dev ? "dev" : "all" }));

await withScratch(async root => {
  for (const [stage, ref] of Object.entries(history)) {
    const engine = await replayEngine(path.join(root, stage, "source"), ref);
    const { changes, rows, ...result } = measure(path.join(root, stage), engine, stage, stage === "k04", dev);
    console.log(JSON.stringify(result));
  }
  const comparable = measure(path.join(root, "comparable"), live, "current", true, dev);
  const product = measure(path.join(root, "product"), live, "current", true, dev, false);
  for (const result of [comparable, product]) console.log(JSON.stringify(result));
  const passed = [comparable, product].every(result => result.metrics.every(group => group.pass));
  console.log(JSON.stringify({ id: "K06", revision, status: dev ? "DEV_ONLY" : passed ? "PASS" : "FAIL",
    comparable: comparable.metrics, product: product.metrics }));
  if (!passed) process.exitCode = 1;
});
