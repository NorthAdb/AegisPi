#!/usr/bin/env node
// Serial regression. Use functional names for report keys and files.
// Chains static gates (lock digests, backend types, typed web build, layer/SDK-import guard,
// frozen paths) and the current suites, including the Edge demo. Each child runs under the locked Node with the locked tool
// directory first on PATH and a scrubbed AEGISPI_* environment. Any core failure exits
// non-zero while keeping the evidence collected so far.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WEEK2_DOCKER_RUN_ENV } from "../../src/capabilities/workspace/docker-sandbox.ts";
import { resolveNpmCli } from "../fakes/platform-helpers.ts";
import { LOCKED_NODE_EXE } from "../fakes/client.ts";
import { parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";
import { cleanupWeek2DockerRun } from "../sandbox/resources.ts";
import { checkLayerBoundary } from "../architecture/layer-boundary.ts";

const EXPECTED_ROOT_LOCK_SHA256 = "5436f05ef51e8d3961894a14250874ebf66ce85e7e442c2ab4befdf26485724c";
const EXPECTED_ROOT_MANIFEST_SHA256 = "1dabc6b2ed9b6744c056608ba2177dc4c57d2a02989cb5d15635ad8f9d244230";
// ADR-0005 re-pins the two frontend files independently of the performance baseline.
const EXPECTED_WEB_LOCK_SHA256 = "9754791b743fcb962146088d5a186d876fc2029ada1d6e0d985765c5fc5b8b04";
const EXPECTED_WEB_MANIFEST_SHA256 = "89ae81cefc9cb7ef4313c7828a0d0a65f5faaf1157cdc4d31a6caf81521d56d0";
// The two original d159900 pins, including mode. No history fetch required.
const frozenBlobs = {
  "src/governance/approvals.ts": "a785a9e866bb46e5be8ad9fd50751817bc0af21c",
  "src/governance/effects.ts": "2f1bfb1e0d6e31d1030fe9a35a4527d057b34d00",
};
function checkFrozenPaths() {
  const paths = Object.keys(frozenBlobs);
  const expected = Object.entries(frozenBlobs).map(([name, blob]) => `100644 blob ${blob}\t${name}`).join("\n");
  const headMatches = gitOutput(["ls-tree", "HEAD", "--", ...paths]) === expected;
  const workingTreeClean = gitOutput(["status", "--porcelain", "--", ...paths]) === "";
  return { headMatches, workingTreeClean };
}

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
  dockerFallback?: "PASS" | "FAIL";
};

// ADR-0015 refreshes the Standard document and history policy hashes. ADR-0011 leaves both dependency pins and the two frozen paths intact.
function integrityRecordsMatch() {
  const root = JSON.parse(readFileSync("docs/v2/dependency-integrity.json", "utf8"));
  const web = JSON.parse(readFileSync("docs/v2/web-dependency-integrity.json", "utf8"));
  const documents = JSON.parse(readFileSync("docs/adr/0012-integrity.json", "utf8"));
  const egress = JSON.parse(readFileSync("docs/adr/0020-integrity.json", "utf8"));
  const policies = ["src/capabilities/web/document.ts", "src/runtime/pi-sdk/vault-history.ts", "src/capabilities/cognitive/research-web.ts"];
  // ADR-0039 and ADR-0043 permit narrow changes only in models.ts. Require the complete frozen set.
  return Object.keys(egress).length===3 && egress["src/runtime/pi-sdk/stream-pipeline.ts"] === createHash("sha256")
    .update(readFileSync("src/runtime/pi-sdk/stream-pipeline.ts", "utf8").replace(/\r\n/g, "\n")).digest("hex") &&
    egress["src/runtime/pi-sdk/stream-idle.ts"] === createHash("sha256")
    .update(readFileSync("src/runtime/pi-sdk/stream-idle.ts", "utf8").replace(/\r\n/g, "\n")).digest("hex") &&
    egress["src/runtime/models.ts"] === createHash("sha256")
    .update(readFileSync("src/runtime/models.ts", "utf8").replace(/\r\n/g, "\n")).digest("hex") &&
    policies.every(policy => documents[policy] === createHash("sha256")
    .update(readFileSync(policy, "utf8").replace(/\r\n/g, "\n")).digest("hex")) &&
    root.packageManifestSha256 === EXPECTED_ROOT_MANIFEST_SHA256 &&
    root.packageLockSha256 === EXPECTED_ROOT_LOCK_SHA256 &&
    web.packageManifestSha256 === EXPECTED_WEB_MANIFEST_SHA256 &&
    web.packageLockSha256 === EXPECTED_WEB_LOCK_SHA256;
}

if (process.argv.slice(2).includes("--check-foundation")) {
  const boundary = checkLayerBoundary();
  const rootLock = readFileSync("package-lock.json");
  const digest = (value: Buffer) => createHash("sha256").update(value).digest("hex");
  const locks = digest(rootLock) === EXPECTED_ROOT_LOCK_SHA256 &&
    digest(readFileSync("package.json")) === EXPECTED_ROOT_MANIFEST_SHA256 &&
    integrityRecordsMatch() &&
    digest(readFileSync("web/package-lock.json")) === EXPECTED_WEB_LOCK_SHA256 &&
    digest(readFileSync("web/package.json")) === EXPECTED_WEB_MANIFEST_SHA256;
  const { headMatches, workingTreeClean } = checkFrozenPaths();
  const frozenPaths = headMatches && workingTreeClean;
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
  return execFileSync("git", args, { encoding: "utf8", windowsHide: true, env: childEnv() }).trim();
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

function runChildItem(command: string, args: string[], opts: { timeoutMs: number; workspaceRunId?: string; docker?: { receipt?: string } }): ItemResult {
  const startedAt = performance.now();
  const env = childEnv();
  if (opts.workspaceRunId) env[WEEK2_DOCKER_RUN_ENV] = opts.workspaceRunId;
  const run = spawnSync(command, opts.docker ? [...args, "--report-docker-owner"] : args, {
    stdio: opts.docker ? ["ignore", "pipe", "pipe", "pipe"] : "pipe",
    encoding: "utf8",
    env,
    cwd: process.cwd(),
    timeout: opts.timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (opts.docker) opts.docker.receipt = run.output?.[3] ?? undefined;
  const durationMs = Math.round(performance.now() - startedAt);
  const status: ItemStatus = run.status === 0 && !run.error && !run.signal ? "PASS" : "FAIL";
  const stdoutTail = (run.stdout ?? "").trim().split(/\r?\n/).slice(-6).join(" | ").slice(-1200);
  const failure = [
    run.error && `spawn: ${(run.error as NodeJS.ErrnoException).code ?? "unknown"} (timeoutMs=${opts.timeoutMs})`,
    run.signal && "signal: " + run.signal,
    (run.stderr ?? "").trim().split(/\r?\n/).slice(-18).join("\n").slice(-2400),
  ].filter(Boolean).join("\n");
  return {
    status,
    command: [path.basename(command), ...args].join(" "),
    exitCode: run.status,
    durationMs,
    parsed: lastJsonLine(run.stdout ?? ""),
    jsonLines: allJsonLines(run.stdout ?? ""),
    stdoutTail,
    ...(status === "FAIL" ? { stderrTail: failure } : {}),
  };
}

const cli = parseTestArgs(process.argv.slice(2));
const runId = `regression_${randomUUID().slice(0, 8)}`;
const dataDir = cli.dataDir ? path.resolve(cli.dataDir) : mkdtempSync(path.join(tmpdir(), "aegis-test-regression-"));
const evidenceDir = path.resolve(cli.evidenceDir ?? path.join(dataDir, "evidence"));
const keepData = cli.keepData;
mkdirSync(dataDir, { recursive: true });
mkdirSync(evidenceDir, { recursive: true });

assert.ok(readFileSync("package.json", "utf8").includes('"aegis-pi"'), "regression must execute from the repository root");

const headSha = gitOutput(["rev-parse", "HEAD"]);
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
    "image", "inspect", "aegispi-test-fetch:local", "--format", "{{.Id}}",
  ]),
  dockerExecutionImageId: probeVersion("docker", [
    "image", "inspect", "aegispi-test-offline:local", "--format", "{{.Id}}",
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
  status: integrityRecordsMatch() && rootLockSha256 === EXPECTED_ROOT_LOCK_SHA256 && rootManifestSha256 === EXPECTED_ROOT_MANIFEST_SHA256 ? "PASS" : "FAIL",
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

const webBuild = runChildItem(npmCommand, [...npmArgs, "run", "build", "--prefix", "web"], {
  timeoutMs: 300_000,
});
setStatic("webBuild", webBuild as Record<string, unknown>);

const boundary = checkLayerBoundary();
setStatic("layerBoundary", { status: boundary.ok ? "PASS" : "FAIL", violations: boundary.violations });

const { headMatches, workingTreeClean } = checkFrozenPaths();
const webManifestSha256 = createHash("sha256").update(readFileSync("web/package.json")).digest("hex");
const webFilesPinned = webManifestSha256 === EXPECTED_WEB_MANIFEST_SHA256 &&
  webLockSha256 === EXPECTED_WEB_LOCK_SHA256;
setStatic("frozenPaths", {
  status: headMatches && workingTreeClean && webFilesPinned ? "PASS" : "FAIL",
  headMatches,
  workingTreeClean,
  webFilesPinned,
  webManifestSha256,
  expectedWebManifestSha256: EXPECTED_WEB_MANIFEST_SHA256,
  frozenBlobs,
  headSha,
});

const whitespaceCheck = spawnSync("git", ["diff", "--check"], { encoding: "utf8", env: childEnv() });
const whitespaceStagedCheck = spawnSync("git", ["diff", "--cached", "--check"], { encoding: "utf8", env: childEnv() });
setStatic("whitespaceCheck", {
  status: whitespaceCheck.status === 0 && whitespaceStagedCheck.status === 0 && whitespaceCheck.stdout.trim() === "" &&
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
const functionalSuites: SuiteSpec[] = [
  // Measure the latency gate before starting browser and Docker suites.
  { key: "watchdog", script: "tests/performance/watchdog.ts", timeoutMs: 20 * 60_000 },
  { key: "trust-profile-and-vault-writer", script: "tests/security/trust-profile-and-vault-writer.ts", timeoutMs: 120_000 },
  { key: "workspace-and-memory", script: "tests/browser/workspace-and-memory.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "pinned-cancellation", script: "tests/runtime/pinned-cancellation.ts", timeoutMs: 30_000 },
  { key: "late-usage", script: "tests/governance/late-usage.ts", timeoutMs: 30_000 },
  { key: "currency-and-reservations", script: "tests/governance/currency-and-reservations.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "path-jail-and-trace", script: "tests/security/path-jail-and-trace.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "tool-image-validation", script: "tests/security/tool-image-validation.ts", timeoutMs: 120_000 },
  { key: "sdk-durability", script: "tests/runtime/sdk-durability.ts", timeoutMs: 20 * 60_000 },
  { key: "installation", script: "tests/governance/installation.ts", timeoutMs: 5 * 60_000 },
  { key: "cognitive-store", script: "tests/governance/cognitive-store.ts", timeoutMs: 5 * 60_000 },
  { key: "ledger", script: "tests/vault/ledger.ts", timeoutMs: 5 * 60_000 },
  { key: "privacy", script: "tests/vault/privacy.ts", timeoutMs: 60_000 },
  { key: "cognitive-disclosure", script: "tests/vault/cognitive-disclosure.ts", timeoutMs: 5 * 60_000 },
  { key: "capture-batch", script: "tests/inbox/capture-batch.ts", timeoutMs: 120_000 },
  // The resilience evaluation runs cognitive-pipeline and verifies its recovery receipt.
  { key: "sdk-compat", script: "tests/runtime/sdk-compat.ts", timeoutMs: 180_000 },
  { key: "rss-and-briefing", script: "tests/follow/rss-and-briefing.ts", timeoutMs: 5 * 60_000 },
  { key: "radar-grok-sentinel", script: "tests/follow/radar-grok-sentinel.ts", timeoutMs: 5 * 60_000 },
  { key: "lint", script: "tests/wiki/lint.ts", timeoutMs: 5 * 60_000 },
  { key: "delivery-browser", script: "tests/inbox/delivery-browser.ts", timeoutMs: 5 * 60_000 },
  { key: "delivery-events", script: "tests/inbox/delivery-browser.ts", args: ["--app-events"], timeoutMs: 5 * 60_000 },
  { key: "model-reload", script: "tests/runtime/model-reload.ts", timeoutMs: 120_000 },
  { key: "cognition-pipeline", script: "evals/cognition/pipeline.ts", timeoutMs: 5 * 60_000 },
  { key: "cognition-recovery", script: "evals/resilience/recovery.ts", timeoutMs: 6 * 60_000 },
  { key: "cognition-quality-dry-run", script: "evals/cognition/quality.ts", args: ["--mode", "dry-run"], timeoutMs: 10 * 60_000 },
  { key: "routines-worker", script: "tests/runtime/routines-worker.ts", timeoutMs: 120_000 },
  { key: "code-mode", script: "tests/runtime/code-mode.ts", timeoutMs: 120_000 },
  { key: "sdk-replay", script: "tests/runtime/sdk-replay.ts", timeoutMs: 120_000 },
  { key: "code-console", script: "tests/browser/code-console.ts", args: browserEvidenceArgs, timeoutMs: 180_000 },
  { key: "cache-memory", script: "tests/runtime/cache-memory.ts", timeoutMs: 120_000 },
  { key: "storage-and-budget", script: "tests/governance/storage-and-budget.ts", timeoutMs: 20 * 60_000 },
  { key: "todo-reminders", script: "tests/runtime/todo-reminders.ts", timeoutMs: 120_000 },
  { key: "pwa-https", script: "tests/browser/pwa-https.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "native-thinking", script: "tests/runtime/native-thinking.ts", args: browserEvidenceArgs, timeoutMs: 60_000 },
  { key: "operator-workspace", script: "tests/runtime/operator-workspace.ts", timeoutMs: 90_000 },
  { key: "web-settings", script: "tests/runtime/web-settings.ts", timeoutMs: 90_000 },
  { key: "operations", script: "tests/runtime/operations.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "chat", script: "tests/runtime/chat.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "conversations", script: "tests/runtime/conversations.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "attachments", script: "tests/runtime/attachments.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "runtime-workspace", script: "tests/runtime/workspace.ts", args: browserEvidenceArgs, timeoutMs: 150_000 },
  { key: "mcp", script: "tests/runtime/mcp.ts", args: browserEvidenceArgs, timeoutMs: 180_000 },
  { key: "download-and-execute", script: "tests/sandbox/download-and-execute.ts", timeoutMs: 20 * 60_000 },
  { key: "background-worker", script: "tests/runtime/background-worker.ts", timeoutMs: 20 * 60_000 },
  { key: "dreaming", script: "tests/runtime/dreaming.ts", args: browserEvidenceArgs, timeoutMs: 20 * 60_000 },
];
const demoSuite: SuiteSpec = {
  key: "workflow-demo",
  script: "tests/browser/workflow-demo.ts",
  // Share the run-all scratch root (which defaults to os.tmpdir() when --data-dir is omitted)
  // so no stray temp directory is left behind after run-all finishes.
  args: ["--data-dir", path.join(dataDir, "demo"), "--evidence-dir", evidenceDir],
  timeoutMs: 15 * 60_000,
};
const historicalSuites: SuiteSpec[] = [
  {
    key: "permissions",
    script: "tests/suites/permissions.ts",
    args: ["--data-dir", path.join(dataDir, "permissions"), "--evidence-dir", evidenceDir],
    timeoutMs: 60 * 60_000,
  },
  {
    key: "workspace",
    script: "tests/suites/workspace.ts",
    args: ["--data-dir", path.join(dataDir, "workspace"), "--evidence-dir", evidenceDir],
    timeoutMs: 90 * 60_000,
  },
  {
    key: "governance-core", script: "tests/governance/core.ts",
    args: ["--data-dir", path.join(dataDir, "core"), "--evidence-dir", evidenceDir], timeoutMs: 60 * 60_000,
  },
  {
    key: "governance-console", script: "tests/browser/governance-console.ts",
    args: ["--data-dir", path.join(dataDir, "console"), "--evidence-dir", evidenceDir], timeoutMs: 60 * 60_000,
  },
  {
    key: "sdk-streaming",
    script: "tests/runtime/sdk-streaming.ts",
    args: ["--data-dir", path.join(dataDir, "sdk-streaming"), "--evidence-dir", evidenceDir],
    timeoutMs: 30 * 60_000,
  },
  {
    key: "stream-host",
    script: "tests/runtime/stream-host.ts",
    args: ["--data-dir", path.join(dataDir, "stream-host"), "--evidence-dir", evidenceDir],
    timeoutMs: 30 * 60_000,
  },
  {
    key: "streaming",
    script: "tests/browser/streaming.ts",
    args: ["--data-dir", path.join(dataDir, "streaming"), "--evidence-dir", evidenceDir],
    timeoutMs: 30 * 60_000,
  },
  {
    key: "stream-recovery",
    script: "tests/runtime/stream-recovery.ts",
    args: ["--evidence-dir", evidenceDir],
    timeoutMs: 30 * 60_000,
  },
  { key: "stream-audit", script: "tests/runtime/stream-audit.ts", timeoutMs: 15 * 60_000 },
];

const suiteKeys = [...functionalSuites, demoSuite, ...historicalSuites].map(spec => spec.key);
assert.equal(new Set(suiteKeys).size, suiteKeys.length, "Duplicate regression report key");
const dynamicEntries: Record<string, ItemResult> = {};
let workspaceDockerFallback: Awaited<ReturnType<typeof cleanupWeek2DockerRun>> | undefined;
let allPassed = false;
try {
  if (!staticGatesPassed) {
    for (const spec of [...functionalSuites, demoSuite, ...historicalSuites]) {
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
    for (const spec of [...functionalSuites, demoSuite, ...historicalSuites]) {
      const workspaceRunId = spec.key === "workspace" ? randomUUID() : undefined;
      const docker: { receipt?: string } | undefined =
        ["download-and-execute", "background-worker", "workflow-demo"].includes(spec.key) ? {} : undefined;
      const item = runChildItem(
        path.resolve(LOCKED_NODE_EXE),
        [path.resolve(spec.script), ...(spec.args ?? [])],
        { timeoutMs: spec.timeoutMs, workspaceRunId, docker },
      );
      if (docker && item.status === "FAIL" && docker.receipt) {
        // spawnSync has reaped the controller. Never trust child-supplied installation hashes.
        try {
          const { cleanupStage3Installations, controllerOwner } = await import("../sandbox/cleanup.ts");
          const owner = controllerOwner(spec.key, docker.receipt, path.join(dataDir, "demo"));
          await cleanupStage3Installations([owner.installation], owner.label);
          item.dockerFallback = "PASS";
        } catch {
          item.dockerFallback = "FAIL";
          item.stderrTail = (item.stderrTail ?? "") + "\nParent Docker cleanup failed; inspect this run's resources.";
        }
        console.log(`[regression] ${spec.key} Docker fallback ${item.dockerFallback}`);
      }
      const cleanup = (item.parsed as { dockerCleanup?: { runId: string; status: string } } | undefined)?.dockerCleanup;
      if (workspaceRunId && (cleanup?.runId !== workspaceRunId || cleanup.status !== "PASS")) {
        workspaceDockerFallback = await cleanupWeek2DockerRun(workspaceRunId);
        console.log(`[regression] Workspace Docker fallback ${JSON.stringify(workspaceDockerFallback)}`);
        item.status = "FAIL";
      }
      dynamicEntries[spec.key] = item;
      console.log(`[regression] ${spec.script} ${item.status} in ${item.durationMs}ms`);
      if (spec.key !== demoSuite.key && (item.status === "FAIL" || item.parsed && typeof item.parsed === "object")) {
        const evidenceName = `${spec.key}-result.json`;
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
  results["functionalSuites"] = Object.fromEntries(functionalSuites.map((s) => [s.key, dynamicEntries[s.key]!]));
  results["workflow-demo"] = dynamicEntries[demoSuite.key]!;
  results["historicalRegressions"] = Object.fromEntries(historicalSuites.map((s) => [s.key, dynamicEntries[s.key]!]));
  if (workspaceDockerFallback) results["workspaceDockerFallback"] = workspaceDockerFallback;

  allPassed = staticGatesPassed &&
    Object.values(dynamicEntries).every((r) => r.status === "PASS");

  const summary = {
    runId,
    commitSha: headSha,
    status: allPassed ? "PASS" : "FAIL",
    executedAt: new Date().toISOString(),
    environment,
    results,
  };

  const summaryPath = path.join(evidenceDir, "regression-summary.json");
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ ...summary, summaryPath }, null, 2));
} finally {
  if (!cli.dataDir && !keepData && cli.evidenceDir) {
    await rmDirWithRetry(dataDir);
  }
}
if (!allPassed) {
  process.exit(1);
}
