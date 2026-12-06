#!/usr/bin/env node
// S3-PR7 unified acceptance entry (TASKBOOK-3-STAGE3 §九).
// Chains static gates (lock digests, both tsc's, web build, layer/SDK-import guard,
// frozen-path diffs), all eight stage-three suites, the ten-minute Edge demo, and every
// historical regression suite. Each child runs under the locked Node with the locked tool
// directory first on PATH and a scrubbed AEGISPI_* environment. Any core failure exits
// non-zero while keeping the evidence collected so far.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { WEEK2_DOCKER_RUN_ENV } from "../../src/capabilities/workspace/docker-sandbox.ts";
import { resolveNpmCli } from "../fakes/platform-helpers.ts";
import { LOCKED_NODE_EXE } from "../fakes/client.ts";
import { parseWeek2CliArgs, rmDirWithRetry } from "../week2/cli-helpers.ts";
import { cleanupWeek2DockerRun } from "../week2/docker-lifecycle.ts";

const EXPECTED_ROOT_LOCK_SHA256 = "ff30c890504dc06c90bfd6e9f84745477b64e75d9c92d37a1756fba39d130f8a";
const EXPECTED_ROOT_MANIFEST_SHA256 = "e253d065ed608a7daf820bff004a663ca8a7c7410da7b5344cc46245401e2752";
// ADR-0005 re-pins the two frontend files independently of the performance baseline.
const EXPECTED_WEB_LOCK_SHA256 = "91760c0072602d38735ed242b18a926c2aa49d7df94caa091cdd6ec23162fda4";
const EXPECTED_WEB_MANIFEST_SHA256 = "d4eaf24730a2251a115bfab9a517e6e3f5932a09a077d9f6e9b68b6539617308";
const PERF_BASELINE_SHA = "d1599008b153e0f9e271463c43413eea989256cf";
const FROZEN_PATHS = [
  "src/governance/approvals.ts",
  "src/governance/effects.ts",
  // ADR-0008 authorizes test helpers for process termination and browser discovery in week1/week2.
  // ADR-0009 authorizes Week 2 CLI lifecycle changes and preserves the test assertions.
];

type ItemStatus = "PASS" | "FAIL" | "NOT_RUN";
type ItemResult = {
  status: ItemStatus;
  command: string;
  exitCode: number | null;
  durationMs: number;
  parsed?: unknown;
  jsonLines?: unknown[];
  stdoutTail?: string;
  stderrTail?: string;
  notRunReason?: string;
};

function* collectSourceFiles(dir: string): Iterable<string> {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) yield* collectSourceFiles(full);
    else if (ent.isFile() && /\.[cm]?[jt]sx?$/.test(ent.name)) yield full;
  }
}

function checkLayerBoundary(): { ok: boolean; violations: string[] } {
  const violations = new Set<string>();
  const srcRoot = path.resolve("src");
  const layer = (name: string) => ["governance", "capabilities", "runtime", "web"].indexOf(name.split("/")[0]!);
  // The separate React package already depends on Elanor for its UI.
  const frontendDesignPackages = new Set([
    "@earendil-works/design-tokens", "@earendil-works/elanor-fonts",
    "@earendil-works/elanor-icons-react", "@earendil-works/elanor-react",
  ]);
  for (const file of [...collectSourceFiles(srcRoot), ...collectSourceFiles(path.resolve("web/src"))]) {
    const rel = path.relative(srcRoot, file).replaceAll(path.sep, "/");
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const frontend = rel.startsWith("../web/src/");
    const fromLayer = frontend ? 3 : layer(rel);
    function inspectImport(specifier: ts.Node | undefined) {
      if (!specifier || !ts.isStringLiteralLike(specifier)) return;
      const spec = specifier.text;
      const packageName = spec.split("/").slice(0, 2).join("/");
      if (spec.startsWith("@earendil-works/") && fromLayer !== 2 &&
          !(frontend && frontendDesignPackages.has(packageName))) {
        violations.add("pi-sdk-outside-runtime:" + rel);
      }
      if (!spec.startsWith(".")) return;
      if (!frontend && !spec.endsWith(".ts")) violations.add("backend-import-without-ts-extension:" + rel);
      const targetLayer = layer(path.relative(srcRoot, path.resolve(path.dirname(file), spec)).replaceAll(path.sep, "/"));
      if (fromLayer >= 0 && targetLayer > fromLayer) violations.add("l" + (fromLayer + 1) + "-upward-import:" + rel);
      if (fromLayer === 3 && targetLayer === 1) violations.add("l4-bypass-runtime-import-capabilities:" + rel);
    }
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) inspectImport(node.moduleSpecifier);
      else if (ts.isExternalModuleReference(node)) inspectImport(node.expression);
      else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) inspectImport(node.argument.literal);
      else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))) inspectImport(node.arguments[0]);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return { ok: violations.size === 0, violations: [...violations].sort() };
}

if (process.argv.slice(2).includes("--check-foundation")) {
  const boundary = checkLayerBoundary();
  const rootLock = readFileSync("package-lock.json");
  const digest = (value: Buffer) => createHash("sha256").update(value).digest("hex");
  const integrity = JSON.parse(readFileSync("docs/v2/dependency-integrity.json", "utf8"));
  const locks = digest(rootLock) === EXPECTED_ROOT_LOCK_SHA256 &&
    digest(readFileSync("package.json")) === EXPECTED_ROOT_MANIFEST_SHA256 &&
    integrity.packageManifestSha256 === EXPECTED_ROOT_MANIFEST_SHA256 &&
    integrity.packageLockSha256 === EXPECTED_ROOT_LOCK_SHA256 &&
    digest(readFileSync("web/package-lock.json")) === EXPECTED_WEB_LOCK_SHA256 &&
    digest(readFileSync("web/package.json")) === EXPECTED_WEB_MANIFEST_SHA256;
  const frozen = spawnSync("git", ["diff", "--quiet", PERF_BASELINE_SHA, "--", ...FROZEN_PATHS]);
  const frozenPaths = frozen.status === 0;
  console.log(JSON.stringify({ layerBoundary: boundary, lockIntegrity: locks, frozenPaths }));
  process.exit(boundary.ok && locks && frozenPaths ? 0 : 1);
}

// Locked toolchain first on PATH. The explicit browser path is the only inherited AEGISPI_* setting.
function childEnv(): NodeJS.ProcessEnv {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("AEGISPI_") && k !== "AEGISPI_BROWSER_EXE") continue;
    env[k] = v ?? "";
  }
  const lockedDir = path.dirname(path.resolve(LOCKED_NODE_EXE));
  env["PATH"] = `${lockedDir}${path.delimiter}${(process.env["PATH"] ?? "").toString()}`;
  env["AEGISPI_NODE_EXE"] = path.resolve(LOCKED_NODE_EXE);
  return env;
}

function gitOutput(args: string[]): string {
  return spawnSync("git", args, { encoding: "utf8", env: childEnv() }).stdout.trim();
}

function probeVersion(command: string, args: string[]): string {
  const run = spawnSync(command, args, { encoding: "utf8", env: childEnv() });
  return run.status === 0 ? run.stdout.trim().split(/\r?\n/)[0]!.trim() : `unavailable(exit ${String(run.status)})`;
}

function lastJsonLine(stdout: string): unknown | undefined {
  const lines = stdout.trim().split(/\r?\n/).filter((l) => l.trim().startsWith("{"));
  const last = lines.at(-1);
  if (!last) return undefined;
  try {
    return JSON.parse(last);
  } catch {
    return undefined;
  }
}

function allJsonLines(stdout: string): unknown[] {
  const out: unknown[] = [];
  for (const line of stdout.trim().split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      out.push(JSON.parse(trimmed));
    } catch {
      // ignore brace-leading lines that are not pure JSON
    }
  }
  return out;
}

function runChildItem(command: string, args: string[], opts: { timeoutMs: number; week2RunId?: string }): ItemResult {
  const startedAt = performance.now();
  const env = childEnv();
  if (opts.week2RunId) env[WEEK2_DOCKER_RUN_ENV] = opts.week2RunId;
  const run = spawnSync(command, args, {
    encoding: "utf8",
    env,
    cwd: process.cwd(),
    timeout: opts.timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  const durationMs = Math.round(performance.now() - startedAt);
  const status: ItemStatus = run.status === 0 ? "PASS" : "FAIL";
  const stdoutTail = (run.stdout ?? "").trim().split(/\r?\n/).slice(-6).join(" | ").slice(-1200);
  return {
    status,
    command: [path.basename(command), ...args].join(" "),
    exitCode: run.status,
    durationMs,
    parsed: lastJsonLine(run.stdout ?? ""),
    jsonLines: allJsonLines(run.stdout ?? ""),
    stdoutTail,
    ...(status === "FAIL" ? { stderrTail: (run.stderr ?? "").trim().split(/\r?\n/).slice(-18).join("\n").slice(-2400) } : {}),
  };
}

const cli = parseWeek2CliArgs(process.argv.slice(2));
const runId = `stage3_${randomUUID().slice(0, 8)}`;
const dataDir = cli.dataDir ? path.resolve(cli.dataDir) : mkdtempSync(path.join(tmpdir(), "aegis-stage3-all-"));
const evidenceDir = path.resolve(cli.evidenceDir ?? path.join(dataDir, "evidence"));
const keepData = cli.keepData;
mkdirSync(dataDir, { recursive: true });
mkdirSync(evidenceDir, { recursive: true });

assert.ok(readFileSync("package.json", "utf8").includes('"aegis-pi"'), "run-all must execute from the repository root");

const headSha = gitOutput(["rev-parse", "HEAD"]);
const baselineSha = gitOutput(["rev-parse", PERF_BASELINE_SHA]);
const npmCli = resolveNpmCli(LOCKED_NODE_EXE);
const npmCommand = npmCli ? path.resolve(LOCKED_NODE_EXE) : process.platform === "win32" ? "cmd.exe" : "npm";
const npmArgs = npmCli ? [npmCli] : process.platform === "win32" ? ["/d", "/c", "npm.cmd"] : [];

const environment = {
  nodeExe: path.resolve(LOCKED_NODE_EXE),
  nodeVersion: probeVersion(path.resolve(LOCKED_NODE_EXE), ["--version"]),
  sqliteVersion: process.versions.sqlite,
  npmVersion: probeVersion(npmCommand, [...npmArgs, "--version"]),
  dockerVersion: probeVersion("docker", ["--version"]),
  dockerAcquisitionImageId: probeVersion("docker", [
    "image", "inspect", "aegispi-stage3-acquisition:local", "--format", "{{.Id}}",
  ]),
  dockerExecutionImageId: probeVersion("docker", [
    "image", "inspect", "aegispi-stage3-execution:local", "--format", "{{.Id}}",
  ]),
  platform: process.platform,
  arch: process.arch,
};

const results: Record<string, unknown> = {};
const staticGateNames: string[] = [];
function setStatic(key: string, value: Record<string, unknown>): void {
  results[key] = value;
  staticGateNames.push(key);
}

// ---------------- Static gates ----------------
const rootLockSha256 = createHash("sha256").update(readFileSync("package-lock.json")).digest("hex");
const rootManifestSha256 = createHash("sha256").update(readFileSync("package.json")).digest("hex");
const webLockSha256 = createHash("sha256").update(readFileSync("web/package-lock.json")).digest("hex");
setStatic("rootLockIntegrity", {
  status: rootLockSha256 === EXPECTED_ROOT_LOCK_SHA256 && rootManifestSha256 === EXPECTED_ROOT_MANIFEST_SHA256 ? "PASS" : "FAIL",
  actualSha256: rootLockSha256,
  expectedSha256: EXPECTED_ROOT_LOCK_SHA256,
  rootManifestSha256,
  expectedRootManifestSha256: EXPECTED_ROOT_MANIFEST_SHA256,
});
setStatic("webLockIntegrity", {
  status: webLockSha256 === EXPECTED_WEB_LOCK_SHA256 ? "PASS" : "FAIL",
  actualSha256: webLockSha256,
  expectedSha256: EXPECTED_WEB_LOCK_SHA256,
});

const tscRoot = spawnSync(
  path.resolve(LOCKED_NODE_EXE),
  [path.resolve("node_modules/typescript/bin/tsc"), "--noEmit"],
  { encoding: "utf8", env: childEnv(), maxBuffer: 32 * 1024 * 1024 },
);
setStatic("typecheckRoot", { status: tscRoot.status === 0 ? "PASS" : "FAIL", exitCode: tscRoot.status });

const tscWeb = spawnSync(
  path.resolve(LOCKED_NODE_EXE),
  [path.resolve("web/node_modules/typescript/bin/tsc"), "-p", path.resolve("web/tsconfig.json"), "--noEmit"],
  { encoding: "utf8", env: childEnv(), maxBuffer: 32 * 1024 * 1024 },
);
setStatic("typecheckWeb", { status: tscWeb.status === 0 ? "PASS" : "FAIL", exitCode: tscWeb.status });

const webBuild = runChildItem(npmCommand, [...npmArgs, "run", "build", "--prefix", "web"], {
  timeoutMs: 300_000,
});
setStatic("webBuild", webBuild as Record<string, unknown>);

const boundary = checkLayerBoundary();
setStatic("layerBoundary", { status: boundary.ok ? "PASS" : "FAIL", violations: boundary.violations });

const frozenBaselineDiff = gitOutput(["diff", "--stat", `${PERF_BASELINE_SHA}..HEAD`, "--", ...FROZEN_PATHS]);
const frozenWorkingTree = gitOutput(["status", "--porcelain", "--", ...FROZEN_PATHS]);
const webManifestSha256 = createHash("sha256").update(readFileSync("web/package.json")).digest("hex");
const webFilesPinned = webManifestSha256 === EXPECTED_WEB_MANIFEST_SHA256 &&
  webLockSha256 === EXPECTED_WEB_LOCK_SHA256;
setStatic("frozenPaths", {
  status: frozenBaselineDiff === "" && frozenWorkingTree === "" && webFilesPinned ? "PASS" : "FAIL",
  baselineToHeadDiffEmpty: frozenBaselineDiff === "",
  workingTreeClean: frozenWorkingTree === "",
  webFilesPinned,
  webManifestSha256,
  expectedWebManifestSha256: EXPECTED_WEB_MANIFEST_SHA256,
  baselineSha,
  headSha,
});

const whitespaceCheck = spawnSync("git", ["diff", "--check"], { encoding: "utf8", env: childEnv() });
const whitespaceStagedCheck = spawnSync("git", ["diff", "--cached", "--check"], { encoding: "utf8", env: childEnv() });
setStatic("whitespaceCheck", {
  status: whitespaceCheck.status === 0 && whitespaceCheck.stdout.trim() === "" &&
      whitespaceStagedCheck.stdout.trim() === ""
    ? "PASS"
    : "FAIL",
  unstagedOutput: whitespaceCheck.stdout.trim(),
  stagedOutput: whitespaceStagedCheck.stdout.trim(),
});

const staticGatesPassed = staticGateNames.every((name) =>
  (results[name] as { status: ItemStatus }).status === "PASS");

interface SuiteSpec {
  key: string;
  script: string;
  args?: string[];
  timeoutMs: number;
}
const browserEvidenceArgs = ["--evidence-dir", path.join(evidenceDir, "screenshots")];
const stage3Suites: SuiteSpec[] = [
  // Measure the latency gate before starting browser and Docker suites.
  { key: "watchdog", script: "tests/stage3/run-watchdog.ts", timeoutMs: 20 * 60_000 },
  { key: "trustProfileAndVaultWriter", script: "tests/v3/run-trust-profile-and-vault-writer.ts", timeoutMs: 120_000 },
  { key: "r14a", script: "tests/stage3/run-r14a.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "r14b", script: "tests/stage3/run-r14b.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "r14c", script: "tests/stage3/run-r14c.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "r14cToolImages", script: "tests/stage3/run-r14c-tool-images.ts", timeoutMs: 120_000 },
  { key: "sdkS3Probes", script: "tests/stage3/run-sdk-s3-probes.ts", timeoutMs: 20 * 60_000 },
  // Sample watchdog latency before the Docker and browser integration suites.
  { key: "post-stage3-migration", script: "tests/stage3/run-post-stage3-migration.ts", timeoutMs: 5 * 60_000 },
  { key: "r08cMigration", script: "tests/stage3/run-post-stage3-migration.ts", args: ["19", "14"], timeoutMs: 5 * 60_000 },
  { key: "r08dMigration", script: "tests/stage3/run-post-stage3-migration.ts", args: ["19", "15"], timeoutMs: 5 * 60_000 },
  { key: "r08eMigration", script: "tests/stage3/run-post-stage3-migration.ts", args: ["17", "16", "dd1188d"], timeoutMs: 5 * 60_000 },
  { key: "r08fMigration", script: "tests/stage3/run-post-stage3-migration.ts", args: ["19", "17"], timeoutMs: 5 * 60_000 },
  { key: "v3DbV19Migration", script: "tests/v3/run-db-v19-migration.ts", timeoutMs: 5 * 60_000 },
  { key: "v3CaptureBatch", script: "tests/v3/run-capture-batch.ts", timeoutMs: 120_000 },
  { key: "v3CognitivePipeline", script: "tests/v3/run-cognitive-pipeline.ts", timeoutMs: 5 * 60_000 },
  { key: "v3RssAndBriefing", script: "tests/v3/run-rss-and-briefing.ts", timeoutMs: 5 * 60_000 },
  { key: "v3RadarGrokSentinel", script: "tests/v3/run-radar-grok-sentinel.ts", timeoutMs: 5 * 60_000 },
  { key: "v3WikiLint", script: "tests/v3/run-wiki-lint.ts", timeoutMs: 5 * 60_000 },
  { key: "v3InboxE2e", script: "tests/v3/run-inbox-e2e.ts", timeoutMs: 5 * 60_000 },
  { key: "v31AppEventsE2e", script: "tests/v3/run-inbox-e2e.ts", args: ["--app-events"], timeoutMs: 5 * 60_000 },
  { key: "v31ModelReload", script: "tests/v3/run-v31-model-reload.ts", timeoutMs: 120_000 },
  { key: "cognitiveBenchAxisB", script: "evals/cognitive-bench/run-axis-b-trifecta.ts", timeoutMs: 5 * 60_000 },
  { key: "cognitiveBenchAxisC", script: "evals/cognitive-bench/run-axis-c-resilience.ts", timeoutMs: 6 * 60_000 },
  { key: "cognitiveBenchAxisADryRun", script: "evals/cognitive-bench/run-axis-a-live.ts", args: ["--mode", "dry-run"], timeoutMs: 10 * 60_000 },
  { key: "r08fRoutinesWorker", script: "tests/stage3/run-r08f-routines-worker.ts", timeoutMs: 120_000 },
  { key: "r09CodeMode", script: "tests/stage3/run-r09-code-mode.ts", timeoutMs: 120_000 },
  { key: "r09SdkReplay", script: "tests/stage3/run-r09-sdk-replay.ts", timeoutMs: 120_000 },
  { key: "r09bConsole", script: "tests/stage3/run-r09b-console.ts", args: browserEvidenceArgs, timeoutMs: 180_000 },
  { key: "r08eCacheMemory", script: "tests/stage3/run-r08e-cache-memory.ts", timeoutMs: 120_000 },
  { key: "stage3Foundation", script: "tests/stage3/run-stage3-foundation.ts", timeoutMs: 20 * 60_000 },
  { key: "todoReminders", script: "tests/stage3/run-todo-reminders.ts", timeoutMs: 120_000 },
  { key: "pwaHttps", script: "tests/stage3/run-pwa-https.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "nativeThinking", script: "tests/stage3/run-native-thinking.ts", args: browserEvidenceArgs, timeoutMs: 60_000 },
  { key: "operatorWorkspace", script: "tests/stage3/run-operator-workspace.ts", timeoutMs: 90_000 },
  { key: "r08cWeb", script: "tests/stage3/run-r08c-web.ts", timeoutMs: 90_000 },
  { key: "r08cOperations", script: "tests/stage3/run-r08c-operations.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "r08cChat", script: "tests/stage3/run-r08c-chat.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "r08cConversations", script: "tests/stage3/run-r08c-conversations.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "r08dAttachments", script: "tests/stage3/run-r08d-attachments.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "r08dWorkspace", script: "tests/stage3/run-r08d-workspace.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "r08dMcp", script: "tests/stage3/run-r08d-mcp.ts", args: browserEvidenceArgs, timeoutMs: 180_000 },
  { key: "sandboxPipeline", script: "tests/stage3/run-sandbox-pipeline.ts", timeoutMs: 20 * 60_000 },
  { key: "bgWorker", script: "tests/stage3/run-bg-worker.ts", timeoutMs: 20 * 60_000 },
  { key: "shadowReplay", script: "tests/stage3/run-shadow-replay.ts", timeoutMs: 20 * 60_000 },
  { key: "skillCandidates", script: "tests/stage3/run-skill-candidates.ts", args: browserEvidenceArgs, timeoutMs: 20 * 60_000 },
  { key: "dreaming", script: "tests/stage3/run-dreaming.ts", args: browserEvidenceArgs, timeoutMs: 20 * 60_000 },
];
const demoSuite: SuiteSpec = {
  key: "demo10min",
  script: "tests/stage3/run-demo-10min.ts",
  // Share the run-all scratch root (which defaults to os.tmpdir() when --data-dir is omitted)
  // so no stray temp directory is left behind after run-all finishes.
  args: ["--data-dir", path.join(dataDir, "demo"), "--evidence-dir", evidenceDir],
  timeoutMs: 15 * 60_000,
};
const historicalSuites: SuiteSpec[] = [
  {
    key: "week1",
    script: "tests/week1/run-all.ts",
    args: ["--data-dir", path.join(dataDir, "week1"), "--evidence-dir", evidenceDir],
    timeoutMs: 60 * 60_000,
  },
  {
    key: "week2",
    script: "tests/week2/run-all.ts",
    args: ["--data-dir", path.join(dataDir, "week2"), "--evidence-dir", evidenceDir],
    timeoutMs: 90 * 60_000,
  },
  {
    key: "stage2",
    script: "tests/stage2/run-all.ts",
    args: ["--data-dir", path.join(dataDir, "stage2"), "--evidence-dir", evidenceDir],
    timeoutMs: 60 * 60_000,
  },
  {
    key: "uxSdkProbes",
    script: "tests/ux-next/run-sdk-ux-probes.ts",
    args: ["--data-dir", path.join(dataDir, "ux-sdk-probes"), "--evidence-dir", evidenceDir],
    timeoutMs: 30 * 60_000,
  },
  {
    key: "uxHostSuite",
    script: "tests/ux-next/run-ux-host-suite.ts",
    args: ["--data-dir", path.join(dataDir, "ux-host-suite"), "--evidence-dir", evidenceDir],
    timeoutMs: 30 * 60_000,
  },
  {
    key: "uxBrowserE2e",
    script: "tests/ux-next/run-ux-browser-e2e.ts",
    args: ["--data-dir", path.join(dataDir, "ux-browser-e2e"), "--evidence-dir", evidenceDir],
    timeoutMs: 30 * 60_000,
  },
  {
    key: "uxCrashE2e",
    script: "tests/ux-next/run-ux-crash-e2e.ts",
    args: ["--evidence-dir", evidenceDir],
    timeoutMs: 30 * 60_000,
  },
  { key: "uxAuditRegressions", script: "tests/ux-next/run-audit-regressions.ts", timeoutMs: 15 * 60_000 },
];

const dynamicEntries: Record<string, ItemResult> = {};
let week2DockerFallback: Awaited<ReturnType<typeof cleanupWeek2DockerRun>> | undefined;
let allPassed = false;
try {
  if (!staticGatesPassed) {
    for (const spec of [...stage3Suites, demoSuite, ...historicalSuites]) {
      dynamicEntries[spec.key] = {
        status: "NOT_RUN",
        command: `node ${spec.script}${spec.args?.length ? " " + spec.args.join(" ") : ""}`,
        exitCode: null,
        durationMs: 0,
        notRunReason: "static gates failed; dynamic acceptance short-circuited",
      };
    }
  } else {
    // Suites serialize: shared Docker daemon, shared Edge binary, wall-clock ready budgets.
    for (const spec of [...stage3Suites, demoSuite, ...historicalSuites]) {
      const week2RunId = spec.key === "week2" ? randomUUID() : undefined;
      const item = runChildItem(
        path.resolve(LOCKED_NODE_EXE),
        [path.resolve(spec.script), ...(spec.args ?? [])],
        { timeoutMs: spec.timeoutMs, week2RunId },
      );
      const cleanup = (item.parsed as { dockerCleanup?: { runId: string; status: string } } | undefined)?.dockerCleanup;
      if (week2RunId && (cleanup?.runId !== week2RunId || cleanup.status !== "PASS")) {
        week2DockerFallback = await cleanupWeek2DockerRun(week2RunId);
        console.log(`[run-all] Week 2 Docker fallback ${JSON.stringify(week2DockerFallback)}`);
        item.status = "FAIL";
      }
      dynamicEntries[spec.key] = item;
      console.log(`[run-all] ${spec.key} ${item.status} in ${item.durationMs}ms`);
      if (spec.key !== demoSuite.key && (item.status === "FAIL" || item.parsed && typeof item.parsed === "object")) {
        const evidenceName = spec.key === "uxAuditRegressions"
          ? "stage3-ux-audit-regressions-evidence.json"
          : `stage3-${spec.key.toLowerCase()}-evidence.json`;
        writeFileSync(
          path.join(evidenceDir, evidenceName),
          JSON.stringify({
            command: item.command,
            exitCode: item.exitCode,
            durationMs: item.durationMs,
            ...(item.status === "FAIL" ? { stderrTail: item.stderrTail } : {}),
            report: item.parsed,
            jsonLines: item.jsonLines,
          }, null, 2) + "\n",
          "utf8",
        );
      }
    }
  }
  results["stage3Suites"] = Object.fromEntries(stage3Suites.map((s) => [s.key, dynamicEntries[s.key]!]));
  results["demo10min"] = dynamicEntries[demoSuite.key]!;
  results["historicalRegressions"] = Object.fromEntries(historicalSuites.map((s) => [s.key, dynamicEntries[s.key]!]));
  if (week2DockerFallback) results["week2DockerFallback"] = week2DockerFallback;

  allPassed = staticGatesPassed &&
    Object.values(dynamicEntries).every((r) => r.status === "PASS");

  const summary = {
    runId,
    commitSha: headSha,
    perfBaselineSha: baselineSha,
    status: allPassed ? "PASS" : "FAIL",
    executedAt: new Date().toISOString(),
    environment,
    results,
  };

  const summaryPath = path.join(evidenceDir, "stage3-summary.json");
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ ...summary, summaryPath }, null, 2));
} finally {
  if (!keepData && !evidenceDir.startsWith(dataDir)) {
    await rmDirWithRetry(dataDir).catch(() => {});
  }
}
if (!allPassed) {
  process.exit(1);
}
