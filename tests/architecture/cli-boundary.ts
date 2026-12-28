import { parseHostOptions } from "../../src/cli/host-options.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { checkLayerBoundary } from "./layer-boundary.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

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
const defaults = parseHostOptions([], {});
assert.ok(!("stage" in defaults));
for (const args of [["--ui-mode","stage1"], ["--ui-mode=stage2"], ["--ui-mode"]]) {
  assert.throws(() => parseHostOptions(args, {}), /ui-mode/);
}
for (const value of ["", "1", "2", "3", "4", "03", "true"]) {
  assert.throws(() => parseHostOptions(["--stage", value], {}), /Remove --stage/);
  assert.throws(() => parseHostOptions(["--stage=" + value], {}), /Remove --stage/);
  assert.throws(() => parseHostOptions([], { AEGISPI_STAGE: value }), /Remove --stage/);
}
for (const bridge of ["--import-v25-sha256","--import-v25-sha256=abc"]) {
  assert.throws(() => parseHostOptions([bridge], {}), /unsupported/);
}
assert.throws(() => parseHostOptions(["--initialize-only","--data-dir"], {}), /explicit/);
const options = parseHostOptions(["--web-dist", "fixture"], {});
assert.equal(options.webDistDir, "fixture");
assert.throws(() => parseHostOptions(["--paired-backup"], {}), /directory/);
assert.throws(() => parseHostOptions(["--paired-backup", "a", "--restore-paired-backup", "b"], {}), /single/);
const realBoundary = checkLayerBoundary();
assert.equal(realBoundary.ok, true, `real repo layer boundary failed: ${JSON.stringify(realBoundary.violations)}`);
assert.deepEqual(realBoundary.violations, []);

const foundation = spawnSync(process.execPath, [path.resolve("tests/suites/regression.ts"), "--check-foundation"], {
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

const sdkImports = await withFixtureCase("sdk-entries", {
  "src/runtime/foreground/exec.ts": "import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';",
  "src/runtime/unguarded.ts": "import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';",
  "src/runtime/pi-sdk/context.ts": "export * from '@earendil-works/chord/context';",
  "src/runtime/deep.ts": "type T = import('@earendil-works/pi-durable/dist/private').T;",
  "src/runtime/app.ts": "import '@earendil-works/chord';",
  "src/runtime/agent.ts": "void import('@earendil-works/pi-coding-agent');",
}, ({ srcRoot }) => checkLayerBoundary({ srcRoot, webSrcRoot: null }));
assert.deepEqual(sdkImports.violations, ["agent", "app", "deep", "unguarded"].map(name => "unreviewed-pi-import:runtime/" + name + ".ts"));
fixtureResults.push({ id: "runtime_pi_entry_points", ...sdkImports });

const cliToCapabilities = await withFixtureCase("cli-to-cap", {
  "src/capabilities/store.ts": "export const store = 1;\n",
  "src/cli/direct.ts": "import { store } from '../capabilities/store.ts';\nexport const x = store;\n",
  "src/cli/sub/dynamic.ts": "export const load = () => import('../../capabilities/store.ts');\n",
  "src/cli/reexport.ts": "export * from '../capabilities/store.ts';\n",
  "src/cli/typeonly.ts": "export type StoreRef = import('../capabilities/store.ts').store;\n",
}, ({ srcRoot }) => checkLayerBoundary({ srcRoot, webSrcRoot: null }));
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
}, ({ srcRoot }) => checkLayerBoundary({ srcRoot, webSrcRoot: null }));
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
}, ({ srcRoot }) => checkLayerBoundary({ srcRoot, webSrcRoot: null }));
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

const webCliCrossImport = await withFixtureCase("web-cli-cross", {
  "src/web/server.ts": "import { run } from '../cli/trace.ts';\nexport const s = run;\n",
  "src/cli/trace.ts": "import { s } from '../web/server.ts';\nexport const run = s;\n",
  "src/cli/frontend-ref.ts": "import { App } from '../../web/src/App.tsx';\nexport const ref = App;\n",
  "web/src/App.tsx": "import { run } from '../../src/cli/trace.ts';\nexport const App = () => run;\n",
}, (roots) => checkLayerBoundary(roots));
assert.equal(webCliCrossImport.ok, false);
assert.deepEqual(webCliCrossImport.violations, [
  "backend-import-without-ts-extension:cli/frontend-ref.ts",
  "l4-entry-cross-import-cli-web:cli/frontend-ref.ts",
  "l4-entry-cross-import-cli-web:cli/trace.ts",
  "l4-entry-cross-import-web-cli:../web/src/App.tsx",
  "l4-entry-cross-import-web-cli:web/server.ts",
]);
fixtureResults.push({ id: "web_cli_entry_cross_imports_rejected", ...webCliCrossImport });

const missingWebRoot = checkLayerBoundary({
  srcRoot: path.resolve("src"),
  webSrcRoot: path.resolve("nonexistent-web-src-root-for-g04"),
});
assert.equal(missingWebRoot.ok, false);
assert.deepEqual(missingWebRoot.violations, ["missing-source-root:web/src"]);
fixtureResults.push({ id: "missing_web_source_root_rejected", ...missingWebRoot });

const bothRootsMissing = checkLayerBoundary({
  srcRoot: path.resolve("nonexistent-src-root-for-g04"),
  webSrcRoot: path.resolve("nonexistent-web-src-root-for-g04"),
});
assert.equal(bothRootsMissing.ok, false);
assert.deepEqual(bothRootsMissing.violations, [
  "missing-source-root:src",
  "missing-source-root:web/src",
]);
fixtureResults.push({ id: "both_source_roots_missing_rejected", ...bothRootsMissing });

const explicitWebRootNull = checkLayerBoundary({
  srcRoot: path.resolve("src"),
  webSrcRoot: null,
});
assert.equal(explicitWebRootNull.ok, true);
assert.deepEqual(explicitWebRootNull.violations, []);
fixtureResults.push({ id: "explicit_web_root_null_allowed", ...explicitWebRootNull });

const emptyAndInvalidRoots = await (async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-g04-root-guards-")));
  try {
    const emptySrc = path.join(root, "empty-src");
    mkdirSync(emptySrc, { recursive: true });
    const emptyRes = checkLayerBoundary({ srcRoot: emptySrc, webSrcRoot: null });
    assert.equal(emptyRes.ok, false);
    assert.deepEqual(emptyRes.violations, ["empty-source-root:src"]);

    const fileAsSrc = path.join(root, "not-a-dir.ts");
    writeFileSync(fileAsSrc, "export const x = 1;\n", "utf8");
    const fileRes = checkLayerBoundary({ srcRoot: fileAsSrc, webSrcRoot: null });
    assert.equal(fileRes.ok, false);
    assert.deepEqual(fileRes.violations, ["invalid-source-root:src"]);

    const srcRoot = path.join(root, "src");
    const webSrcRoot = path.join(root, "web", "src");
    mkdirSync(path.join(srcRoot, "cli"), { recursive: true });
    writeFileSync(path.join(srcRoot, "cli", "ok.ts"), "export const ok = 1;\n", "utf8");
    const moduleUrl = pathToFileURL(path.resolve("tests/architecture/layer-boundary.ts")).href;
    function probeDefaultRoots(): ReturnType<typeof checkLayerBoundary> {
      const child = spawnSync(
        process.execPath,
        ["-e", `import(${JSON.stringify(moduleUrl)}).then((m) => console.log(JSON.stringify(m.checkLayerBoundary())))`],
        { encoding: "utf8", cwd: root },
      );
      assert.equal(child.status, 0, `default roots probe failed: ${child.stderr}`);
      return JSON.parse(child.stdout.trim());
    }
    const defaultMissingWeb = probeDefaultRoots();
    assert.deepEqual(defaultMissingWeb, { ok: false, violations: ["missing-source-root:web/src"] });
    mkdirSync(webSrcRoot, { recursive: true });
    const defaultEmptyWeb = probeDefaultRoots();
    assert.deepEqual(defaultEmptyWeb, { ok: false, violations: ["empty-source-root:web/src"] });
    writeFileSync(path.join(webSrcRoot, "README.md"), "No source files here.\n", "utf8");
    const nonSourceWeb = checkLayerBoundary({ srcRoot, webSrcRoot });
    assert.deepEqual(nonSourceWeb, { ok: false, violations: ["empty-source-root:web/src"] });
    writeFileSync(path.join(webSrcRoot, "App.tsx"), "export const App = () => null;\n", "utf8");
    assert.deepEqual(checkLayerBoundary({ srcRoot, webSrcRoot }), { ok: true, violations: [] });

    return { emptyRes, fileRes, defaultMissingWeb, defaultEmptyWeb, nonSourceWeb };
  } finally {
    await rmDirWithRetry(root);
  }
})();
fixtureResults.push({ id: "empty_src_root_rejected", ...emptyAndInvalidRoots.emptyRes });
fixtureResults.push({ id: "file_as_src_root_rejected", ...emptyAndInvalidRoots.fileRes });
fixtureResults.push({ id: "default_missing_web_src_rejected", ...emptyAndInvalidRoots.defaultMissingWeb });
fixtureResults.push({ id: "default_empty_web_src_rejected", ...emptyAndInvalidRoots.defaultEmptyWeb });
fixtureResults.push({ id: "non_source_only_web_src_rejected", ...emptyAndInvalidRoots.nonSourceWeb });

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
