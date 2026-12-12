import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkLayerBoundary } from "../stage3/layer-boundary.ts";
import { rmDirWithRetry } from "../week2/cli-helpers.ts";

function writeFixtureFiles(root: string, files: Record<string, string>): { srcRoot: string; webSrcRoot: string } {
  const srcRoot = path.join(root, "src");
  const webSrcRoot = path.join(root, "web", "src");
  mkdirSync(srcRoot, { recursive: true });
  mkdirSync(webSrcRoot, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return { srcRoot, webSrcRoot };
}

async function withFixtureCase<T>(
  name: string,
  files: Record<string, string>,
  run: (roots: { srcRoot: string; webSrcRoot: string }) => T,
): Promise<T> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `aegis-g04-${name}-`)));
  try {
    return run(writeFixtureFiles(root, files));
  } finally {
    await rmDirWithRetry(root);
  }
}

assert.ok(existsSync(path.resolve("src/cli/trace.ts")), "src/cli/trace.ts must exist");
const realBoundary = checkLayerBoundary();
assert.equal(realBoundary.ok, true, `real repo layer boundary failed: ${JSON.stringify(realBoundary.violations)}`);
assert.deepEqual(realBoundary.violations, []);

const foundation = spawnSync(process.execPath, [path.resolve("tests/stage3/run-all.ts"), "--check-foundation"], {
  encoding: "utf8",
  cwd: process.cwd(),
});
assert.equal(foundation.status, 0, `run-all --check-foundation failed: ${foundation.stderr}\n${foundation.stdout}`);
const foundationReport = JSON.parse(foundation.stdout.trim()) as {
  layerBoundary: { ok: boolean; violations: string[] };
  lockIntegrity: boolean;
  frozenPaths: boolean;
};
assert.equal(foundationReport.layerBoundary.ok, true);
assert.equal(foundationReport.lockIntegrity, true);
assert.equal(foundationReport.frozenPaths, true);

const fixtureResults: Array<{ id: string; ok: boolean; violations: string[] }> = [];

const validCli = await withFixtureCase("valid-cli", {
  "src/governance/budget.ts": "export const budget = 1;\n",
  "src/capabilities/store.ts": "import { budget } from '../governance/budget.ts';\nexport const store = budget;\n",
  "src/runtime/pi-sdk/index.ts": "import { store } from '../../capabilities/store.ts';\nexport const readTrace = () => store;\n",
  "src/cli/inspect.ts": "import { budget } from '../governance/budget.ts';\nimport { readTrace } from '../runtime/pi-sdk/index.ts';\nexport const run = () => budget + readTrace();\n",
  "src/cli/nested/subcommand.ts": "import { run } from '../inspect.ts';\nimport { readTrace } from '../../runtime/pi-sdk/index.ts';\nexport const sub = () => run() + readTrace();\n",
  "web/src/App.tsx": "import { Button } from '@earendil-works/elanor-react';\nexport const App = () => Button;\n",
}, (roots) => checkLayerBoundary(roots));
assert.equal(validCli.ok, true, `valid CLI fixture failed: ${JSON.stringify(validCli.violations)}`);
fixtureResults.push({ id: "valid_cli_and_nested_imports", ...validCli });

const cliToCapabilities = await withFixtureCase("cli-to-cap", {
  "src/capabilities/store.ts": "export const store = 1;\n",
  "src/cli/direct.ts": "import { store } from '../capabilities/store.ts';\nexport const x = store;\n",
  "src/cli/sub/dynamic.ts": "export const load = () => import('../../capabilities/store.ts');\n",
  "src/cli/reexport.ts": "export * from '../capabilities/store.ts';\n",
  "src/cli/typeonly.ts": "export type StoreRef = import('../capabilities/store.ts').store;\n",
}, (roots) => checkLayerBoundary(roots));
assert.equal(cliToCapabilities.ok, false);
assert.deepEqual(cliToCapabilities.violations, [
  "l4-bypass-runtime-import-capabilities:cli/direct.ts",
  "l4-bypass-runtime-import-capabilities:cli/reexport.ts",
  "l4-bypass-runtime-import-capabilities:cli/sub/dynamic.ts",
  "l4-bypass-runtime-import-capabilities:cli/typeonly.ts",
]);
fixtureResults.push({ id: "cli_bypass_to_capabilities", ...cliToCapabilities });

const innerToCli = await withFixtureCase("inner-to-cli", {
  "src/cli/tool.ts": "export const tool = 1;\n",
  "src/governance/gov-bad.ts": "import { tool } from '../cli/tool.ts';\nexport const g = tool;\n",
  "src/capabilities/cap-bad.ts": "import { tool } from '../cli/tool.ts';\nexport const c = tool;\n",
  "src/runtime/rt-bad.ts": "import { tool } from '../cli/tool.ts';\nexport const r = tool;\n",
}, (roots) => checkLayerBoundary(roots));
assert.equal(innerToCli.ok, false);
assert.deepEqual(innerToCli.violations, [
  "l1-upward-import:governance/gov-bad.ts",
  "l2-upward-import:capabilities/cap-bad.ts",
  "l3-upward-import:runtime/rt-bad.ts",
]);
fixtureResults.push({ id: "inner_layers_reverse_import_cli", ...innerToCli });

const cliPiSdk = await withFixtureCase("cli-pi-sdk", {
  "src/cli/ai.ts": "import { stream } from '@earendil-works/pi-ai';\nexport const s = stream;\n",
  "src/cli/durable.ts": "import { Harness } from '@earendil-works/pi-durable';\nexport const h = Harness;\n",
  "src/cli/ui-pkg.ts": "import { tokens } from '@earendil-works/design-tokens';\nexport const t = tokens;\n",
}, (roots) => checkLayerBoundary(roots));
assert.equal(cliPiSdk.ok, false);
assert.deepEqual(cliPiSdk.violations, [
  "pi-sdk-outside-runtime:cli/ai.ts",
  "pi-sdk-outside-runtime:cli/durable.ts",
  "pi-sdk-outside-runtime:cli/ui-pkg.ts",
]);
fixtureResults.push({ id: "cli_restricted_pi_sdk_imports", ...cliPiSdk });

const cliExtensionAndExisting = await withFixtureCase("cli-ext-and-existing", {
  "src/governance/g.ts": "import { r } from '../runtime/r.ts';\nexport const g = r;\n",
  "src/capabilities/c.ts": "export const c = 1;\n",
  "src/runtime/r.ts": "import { w } from '../web/w.ts';\nexport const r = w;\n",
  "src/web/w.ts": "import { c } from '../capabilities/c.ts';\nexport const w = c;\n",
  "src/cli/no-ext.ts": "import { r } from '../runtime/r';\nexport const n = r;\n",
  "web/src/bad.tsx": "import { stream } from '@earendil-works/pi-ai';\nexport const bad = stream;\n",
}, (roots) => checkLayerBoundary(roots));
assert.equal(cliExtensionAndExisting.ok, false);
assert.deepEqual(cliExtensionAndExisting.violations, [
  "backend-import-without-ts-extension:cli/no-ext.ts",
  "l1-upward-import:governance/g.ts",
  "l3-upward-import:runtime/r.ts",
  "l4-bypass-runtime-import-capabilities:web/w.ts",
  "pi-sdk-outside-runtime:../web/src/bad.tsx",
]);
fixtureResults.push({ id: "cli_ts_extension_and_existing_layer_assertions", ...cliExtensionAndExisting });

console.log(JSON.stringify({
  id: "G04",
  status: "PASS",
  platform: process.platform,
  node: process.version,
  sqlite: process.versions.sqlite,
  realRepoFoundation: foundationReport,
  fixtureCaseCount: fixtureResults.length,
  fixtureResults,
}));
