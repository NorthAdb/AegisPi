import { removeTestScratch } from "../support/scratch.ts";
import { killProcessForce } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import { randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureScope } from "../../src/governance/approvals.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { ensureActiveEpochAndManifest } from "../../src/governance/recovery.ts";
import { sandboxInstallationId, SandboxJobService, type SandboxTemplate } from "../../src/capabilities/sandbox/index.ts";
import { evaluateJobOracle } from "../../src/capabilities/sandbox/oracle.ts";
import { docker, dockerIdentity, stageThreeResources } from "../../src/capabilities/sandbox/resources.ts";
import { listWorkspaceFiles, readWorkspaceFile } from "../../src/capabilities/workspace/reader.ts";
import { cleanupStage3Installations, fixtureLabel } from "./cleanup.ts";

if (process.argv[2] === "--crash-fixture") {
  await stageCrashFixture(process.argv[3]!);
  throw new Error("Expected the parent to terminate this fixture.");
}

async function stageCrashFixture(configFile: string): Promise<void> {
  const fixture = JSON.parse(readFileSync(configFile, "utf8")) as {
    dataDir: string; network: string; runtimeEpoch: string; template: SandboxTemplate;
    barrier: string; phase: "acquisition" | "execution";
  };
  const { db } = openGovernanceDb(path.join(fixture.dataDir, "aegis-gov.sqlite"));
  try {
    const service = new SandboxJobService({
      db, dataDir: fixture.dataDir, managedAcquisition: true, templates: [fixture.template],
      fixture: { network: fixture.network, async checkpoint(phase, state) {
        if (phase !== fixture.phase || state !== "WORKER_CREATED") return;
        writeFileSync(fixture.barrier, String(process.pid));
        await new Promise<void>((resolve) => setTimeout(resolve, 60_000));
      } },
    });
    await service.run({
      templateId: fixture.template.id, runtimeEpoch: fixture.runtimeEpoch, workerTaskId: "crash-" + fixture.phase,
      callId: "fixture", principalId: fixture.template.principalId, scopeId: fixture.template.scopeId,
      signal: new AbortController().signal, isAuthorized: () => true,
    });
  } finally { db.close(); }
}

const baseImage = await docker(["image", "inspect",
  "node@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee", "--format", "{{.Id}}"]);
const directory = mkdtempSync(path.join(tmpdir(), "aegis-test-sandbox-"));
const workspace = path.join(directory, "workspace");
mkdirSync(workspace);
mkdirSync(path.join(workspace, "reports"));
writeFileSync(path.join(workspace, "reports", "fixture.txt"), "workspace fixture", "utf8");
const read = readWorkspaceFile(workspace, "reports/fixture.txt");
assert.equal(read.content, "workspace fixture");
assert.equal(read.contentDigest, sha256Hex(read.content));
assert.deepEqual(listWorkspaceFiles(workspace), [{
  relPath: "reports/fixture.txt", sizeBytes: read.sizeBytes, contentDigest: read.contentDigest,
}]);
for (const value of ["", "../escape", "C:\\escape", "/tmp/escape", "reports/CON.txt", "reports/file:stream", "reports/trailing."]) {
  assert.throws(() => readWorkspaceFile(workspace, value));
}
linkSync(path.join(workspace, "reports", "fixture.txt"), path.join(workspace, "hard.txt"));
assert.throws(() => readWorkspaceFile(workspace, "hard.txt"), /hardlink_rejected/);
assert.throws(() => listWorkspaceFiles(workspace), /hardlink_rejected/);
unlinkSync(path.join(workspace, "hard.txt"));
symlinkSync(path.join(workspace, "reports"), path.join(workspace, "junction"), "junction");
assert.throws(() => readWorkspaceFile(workspace, "junction/fixture.txt"), /symlink_rejected|reparse_point_or_junction/);
assert.throws(() => listWorkspaceFiles(workspace, { directory: "junction" }), /symlink_rejected|reparse_point_or_junction/);
unlinkSync(path.join(workspace, "junction"));
// Swap an ancestor between Path Jail validation and the reader's initial stat/open.
const outside = path.join(directory, "outside");
const racing = path.join(workspace, "racing");
const parked = path.join(workspace, "racing-original");
mkdirSync(outside);
mkdirSync(racing);
writeFileSync(path.join(outside, "same.txt"), "outside");
writeFileSync(path.join(racing, "same.txt"), "inside");
const originalStat = fs.lstatSync;
for (const denyTraversal of [false, true]) {
  let matchingStats = 0;
  const swapBeforeStat = mock.method(fs, "lstatSync", (...args: Parameters<typeof fs.lstatSync>) => {
    if (args[0] === path.join(racing, "same.txt") && ++matchingStats === 2) {
      fs.renameSync(racing, parked);
      symlinkSync(outside, racing, "junction");
      if (denyTraversal) throw Object.assign(new Error("junction traversal denied"), { code: "UNKNOWN" });
    }
    return Reflect.apply(originalStat, fs, args);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => readWorkspaceFile(workspace, "racing/same.txt"), /workspace_file_changed|symlink_rejected|reparse_point/);
  } finally {
    assert.ok(matchingStats >= 2);
    swapBeforeStat.mock.restore();
    syncBuiltinESMExports();
    if (existsSync(parked)) {
      unlinkSync(racing);
      fs.renameSync(parked, racing);
    }
  }
}

writeFileSync(path.join(workspace, "bad-utf8"), Buffer.from([0xff]));
assert.throws(() => readWorkspaceFile(workspace, "bad-utf8"), /invalid_utf8/);
writeFileSync(path.join(workspace, "too-large"), Buffer.alloc(256 * 1024 + 1));
assert.throws(() => readWorkspaceFile(workspace, "too-large"), /too_large/);

for (const invalidDirectory of ["../escape", "/etc", "reports/CON", "reports/path:ads"]) {
  assert.throws(() => listWorkspaceFiles(workspace, { directory: invalidDirectory }));
}
const deepPath = Array.from({ length: 9 }, () => "nested").join("/");
mkdirSync(path.join(workspace, deepPath), { recursive: true });
assert.throws(() => listWorkspaceFiles(workspace, { directory: deepPath }), /workspace_list_too_deep/);
const many = path.join(workspace, "many");
mkdirSync(many);
for (let i = 0; i < 257; i++) writeFileSync(path.join(many, String(i)), "");
assert.throws(() => listWorkspaceFiles(workspace, { directory: "many" }), /workspace_list_too_many_entries/);

const acquisitionImageId = await docker(["image", "inspect", process.env["AEGISPI_S3_TEST_ACQUISITION_IMAGE"] ??
  "aegispi-test-fetch:local", "--format", "{{.Id}}"]);
const executionImageId = await docker(["image", "inspect", process.env["AEGISPI_S3_TEST_EXECUTION_IMAGE"] ??
  "aegispi-test-offline:local", "--format", "{{.Id}}"]);
const owner = fixtureLabel(directory);
async function offlineProbe(args: string[]) {
  try {
    return await docker(["run", "--rm", "--name", "aegispi-test-sandbox-probe-" + randomUUID().slice(0, 8), "--label", owner, "--pull", "never", "--network", "none", ...args], 60_000);
  } catch (error) {
    await cleanupStage3Installations([], owner);
    throw error;
  }
}
const gateway = await offlineProbe(["--entrypoint", "node", acquisitionImageId,
  "--input-type=module", "-e", `
    import {parsePlan} from "/app/downloader.mjs";
    const denied = ["host.docker.internal", "127.0.0.1", "10.0.0.2", "localhost", "fixture.host-gateway.local"]
      .every(host => !parsePlan(JSON.stringify({schemaVersion: 1, entries: [
        {url: "http://" + host + "/fixture", destRelPath: "fixture", sha256: "0".repeat(64), maxSizeBytes: 64, mode: "file"}
      ]})).ok);
    console.log(denied ? "all_denied" : "unexpected_allow");
  `]);
assert.equal(gateway, "all_denied");
const archiveChecks = await offlineProbe(["--read-only",
  "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=2m", "--entrypoint", "node", acquisitionImageId, "--input-type=module", "-e", `
    import {extractTar} from "/app/downloader.mjs";
    import {writeFileSync} from "node:fs";
    import {gzipSync} from "node:zlib";
    let passed = 0;
    for (const [label, name, type, size] of [
      ["ok", "readme.txt", "0", 3],
      ["traversal", "../escape", "0", 3],
      ["symlink", "link", "2", 0],
      ["hardlink", "link", "1", 0],
      ["fifo", "pipe", "6", 0],
      ["overflow", "big", "0", 65536],
    ]) {
      const h = Buffer.alloc(512);
      h.write(name);
      h.write("0000644", 100);
      h.write(size.toString(8).padStart(11, "0"), 124);
      h.fill(32, 148, 156);
      h.write(type, 156);
      h.write("ustar", 257);
      h.write(h.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0"), 148);
      h[154] = 0;
      const archive = "/tmp/" + label + ".tgz";
      writeFileSync(archive, gzipSync(Buffer.concat([h, Buffer.alloc(Math.ceil(size / 512) * 512, 65), Buffer.alloc(1024)])));
      const result = await extractTar(archive, "/tmp/out-" + label, {maxSizeBytes: 32768});
      if (result.ok !== (label === "ok")) throw new Error(label + ": " + JSON.stringify(result));
      passed++;
    }
    console.log(passed);
  `]);
assert.equal(archiveChecks, "6");

const dataDir = path.join(directory, "host");
const { db } = openGovernanceDb(path.join(dataDir, "aegis-gov.sqlite"));
const { epoch } = ensureActiveEpochAndManifest(db, Date.now());
const runtimeEpoch = epoch.runtime_epoch;
const principalId = "owner";
const scopeId = "scope:default";
ensureScope(db, { scopeId, allowedPrincipals: [principalId], allowedTools: ["worker_run_sandbox_job"], allowedTargets: ["*"] });

const fixtureNetwork = "aegispi-test-sandbox-http-" + randomUUID().slice(0, 8);
const fixtureContainer = fixtureNetwork + "-server";
const fixtureHost = "fixture.aegis.example.com";
const fixtureText = "synthetic sandbox input";
const fixtureLog = path.join(directory, "fixture-access.jsonl");
writeFileSync(fixtureLog, "");
const origin = "http://" + fixtureHost;
const expectedOutput = "SYNTHETIC SANDBOX INPUT";
const template: SandboxTemplate = {
  id: "fixture", principalId, scopeId, allowedOrigins: [origin],
  entries: [{ url: origin + "/fixture", destRelPath: "fixture.txt", sha256: sha256Hex(fixtureText), maxSizeBytes: 1024, mode: "file" }],
  acquisitionImageId, executionImageId, exporterImageId: baseImage,
  execution: { deadlineMs: 5000, args: ["-e", `
    const fs = require("node:fs");
    const os = require("node:os");
    if (Object.keys(os.networkInterfaces()).some((key) => key !== "lo")) process.exit(2);
    const content = fs.readFileSync("/job/input/fixture.txt", "utf8").toUpperCase();
    fs.writeFileSync("/job/output/answer.txt", content);
    process.stdout.write(content);
  `] },
  oracle: { schemaVersion: 1, oracleId: "fixture-uppercase", proposition: "Exact synthetic output",
    assertions: [{ id: "answer", description: "Expected file and exit code", outputPath: "answer.txt",
      requiredOutputHash: "sha256:" + sha256Hex(expectedOutput), expectedExitCode: 0 }] },
};
const request = {
  templateId: "fixture", runtimeEpoch, principalId, scopeId, workerTaskId: "fixture-worker", callId: "fixture-call",
  signal: new AbortController().signal, isAuthorized: () => true,
};

try {
  const disabled = new SandboxJobService({ db, dataDir, templates: [template], managedAcquisition: false });
  assert.equal((await disabled.run(request)).reason, "sandbox_managed_acquisition_disabled_or_template_missing");
  assert.equal(db.prepare("SELECT count(*) AS n FROM sandbox_jobs").get()?.["n"], 0);
  assert.throws(() => new SandboxJobService({ db, dataDir, managedAcquisition: true, templates: [{
    ...template, allowedOrigins: ["http://host.docker.internal"],
    entries: [{ ...template.entries[0]!, url: "http://host.docker.internal/fixture" }],
  }] }), /destination_denied/);
  assert.equal(evaluateJobOracle(template.oracle, {
    exitCode: 0, stdoutSha256: sha256Hex(""), files: new Map([["result.json", sha256Hex(expectedOutput)]]),
  }).ok, false);

  // Only this private fixture network uses a synthetic IPv4 in the public range.
  // Both fixture and acquisition proxy are attached to internal networks.
  await docker(["network", "create", "--label", owner, "--internal", "--subnet", "11.254.249.0/28", fixtureNetwork]);
  await docker(["run", "-d", "--label", owner, "--pull", "never", "--name", fixtureContainer, "--network", fixtureNetwork,
    "--network-alias", fixtureHost, "--mount", `type=bind,source=${directory},target=/fixture-log`, baseImage, "node", "-e", `
      const {createServer} = require("node:http");
      const {appendFileSync} = require("node:fs");
      createServer((req, res) => {
        appendFileSync("/fixture-log/fixture-access.jsonl", JSON.stringify({path:req.url}) + "\\n");
        if (req.url === "/fixture") res.end(${JSON.stringify(fixtureText)});
        else res.writeHead(404).end();
      }).listen(80);
    `]);
  // The real egress topology uses a local Docker DNS answer on a private IPv4 bridge.
  let checkedFormalTopology = false;
  const formal = new SandboxJobService({ db, dataDir, templates: [template], managedAcquisition: true, fixture: {
    async prepareFormalEgress(egress, internal) {
      assert.equal(await docker(["network", "inspect", internal, "--format", "{{.Internal}}"]), "true");
      assert.equal(await docker(["network", "inspect", egress, "--format", "{{.Internal}}"]), "false");
      await docker(["network", "connect", "--alias", fixtureHost, egress, fixtureContainer]);
      checkedFormalTopology = true;
      return async () => { await docker(["network", "disconnect", egress, fixtureContainer]); };
    },
  } });
  const formalReceipt = await formal.run({ ...request, callId: "formal-private-dns" });
  assert.equal(checkedFormalTopology, true);
  assert.equal(formalReceipt.state, "FAILED", JSON.stringify(formalReceipt));
  assert.equal(formalReceipt.reason, "sandbox_acquisition_failed");
  assert.equal(readFileSync(fixtureLog, "utf8"), "");

  const service = new SandboxJobService({ db, dataDir, templates: [template], managedAcquisition: true, fixture: {
    network: fixtureNetwork,
    async checkpoint(phase, stage) {
      if (phase !== "acquisition" || stage !== "WORKER_CREATED") return;
      const row = db.prepare("SELECT resources_json FROM sandbox_jobs WHERE phase = 'acquisition' AND state = 'RUNNING'").get();
      const resources = JSON.parse(String(row?.["resources_json"])) as Array<{ role: string; name: string }>;
      const proxy = resources.find((resource) => resource.role === "proxy")!;
      assert.match(proxy.name, /^aegispi-test-fetch-proxy-[a-f0-9]{32}$/);
      const blocked = await docker(["exec", proxy.name, "node", "-e", `
        fetch("http://127.0.0.1:8080/object?url=" + encodeURIComponent(${JSON.stringify(origin + "/denied")}))
          .then(res => console.log(res.status));
      `]);
      assert.equal(blocked, "403");
    },
  } });
  const before = performance.now();
  const completed = await service.run(request);
  const totalMs = performance.now() - before;
  assert.equal(completed.state, "COMPLETED", JSON.stringify(completed));
  assert.equal(completed.evidence?.exitCode, 0);
  assert.equal(completed.evidence?.stdoutSha256, sha256Hex(expectedOutput));
  assert.deepEqual(await service.run(request), completed);
  assert.equal(readFileSync(fixtureLog, "utf8").trim().split(/\r?\n/).filter(Boolean).length, 1);
  const rows = db.prepare("SELECT phase, state, cleanup_state FROM sandbox_jobs WHERE job_id = ?").all(completed.jobId);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row["state"] === "COMPLETED" && row["cleanup_state"] === "CLEANED"));

  // A resource with the installation's exact planned identity but no governance row is an orphan.
  const installationId = sandboxInstallationId(dataDir);
  const orphan = stageThreeResources({
    installationId, runtimeEpoch, jobId: "orphan-fixture", phase: "execution", attempt: 1,
  }).find((resource) => resource.role === "output")!;
  await docker(["volume", "create", ...Object.entries(orphan.labels).flatMap(([k, v]) => ["--label", k + "=" + v]), orphan.name]);
  const recovery = await service.reconcile();
  assert.deepEqual(recovery, { cleaned: 0, orphans: 1, conflicts: 0 });
  const forceKills: Array<{ phase: string; cleaned: number }> = [];
  for (const phase of ["acquisition", "execution"] as const) {
    const barrier = path.join(directory, "crash-" + phase + ".barrier");
    const config = path.join(directory, "crash-" + phase + ".json");
    writeFileSync(config, JSON.stringify({ dataDir, network: fixtureNetwork, runtimeEpoch, template, barrier, phase }));
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--crash-fixture", config],
      { windowsHide: true, stdio: ["ignore", "inherit", "inherit"] });
    const exited = once(child, "exit");
    const limit = performance.now() + 150_000;
    try {
      while (!existsSync(barrier)) {
        assert.ok(child.exitCode === null && performance.now() < limit, "Missing Docker crash barrier for " + phase);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(child.pid);
      const killed = killProcessForce(child.pid!);
      assert.equal(killed.status, 0, killed.stderr);
      await exited;
      const result = await service.reconcile();
      assert.equal(result.cleaned, 1);
      assert.equal(result.conflicts, 0);
      forceKills.push({ phase, cleaned: result.cleaned });
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
  }

  // Leave headroom for Windows Docker attach time in cases that exercise the Oracle or log quota.
  const shellFixture = (script: string, deadlineMs = 30_000) => ({ args: ["-e", script], deadlineMs });
  const failureTemplates: Array<{ plan: SandboxTemplate; state: "FAILED" | "TIMED_OUT"; reason: RegExp }> = [
    {
      plan: { ...template, id: "wrong-digest", entries: [{ ...template.entries[0]!, sha256: "0".repeat(64) }] },
      state: "FAILED", reason: /sandbox_acquisition_failed/,
    },
    {
      plan: { ...template, id: "forged-result", execution: shellFixture(
        'require("node:fs").writeFileSync("/job/output/result.json", JSON.stringify({ ok: true, exitCode: 0 }))',
      ) },
      state: "FAILED", reason: /sandbox_host_oracle_rejected/,
    },
    {
      plan: { ...template, id: "wall-limit", execution: shellFixture("while(true) {}", 200) },
      state: "TIMED_OUT", reason: /sandbox_deadline_exceeded/,
    },
    {
      plan: { ...template, id: "log-limit", execution: shellFixture('process.stdout.write("x".repeat(2 * 1024 * 1024 + 32768))') },
      state: "FAILED", reason: /sandbox_(stdout_limit|log_truncated)/,
    },
  ];
  const failures = new SandboxJobService({
    db, dataDir, templates: failureTemplates.map(({ plan }) => plan), managedAcquisition: true, fixture: { network: fixtureNetwork },
  });
  const negativeChecks = [];
  for (const { plan, state, reason } of failureTemplates) {
    const receipt = await failures.run({ ...request, templateId: plan.id, callId: plan.id });
    assert.equal(receipt.state, state, plan.id + ": " + JSON.stringify(receipt));
    assert.match(String(receipt.reason), reason);
    const phases = db.prepare("SELECT phase, cleanup_state FROM sandbox_jobs WHERE job_id = ?").all(receipt.jobId);
    assert.equal(phases.length, plan.id === "wrong-digest" ? 1 : 2);
    assert.ok(phases.every((row) => row["cleanup_state"] === "CLEANED"));
    if (plan.id === "log-limit") {
      assert.equal(receipt.outcome, "INFRA_ERROR");
      const persisted = await failures.run({ ...request, templateId: plan.id, callId: plan.id });
      assert.deepEqual(persisted, receipt);
    }
    negativeChecks.push({ id: plan.id, state: receipt.state, reason: receipt.reason, outcome: receipt.outcome });
  }
  assert.equal(readFileSync(fixtureLog, "utf8").trim().split(/\r?\n/).filter(Boolean).length, 6);
  const cleanupCounts = Object.fromEntries(await Promise.all((["container", "volume", "network"] as const).map(async (kind) => {
    const list = await docker([kind, "ls", ...(kind === "container" ? ["--all"] : []),
      "--filter", `label=io.aegispi.stage3.installation=${installationId}`, "--quiet"]);
    return [kind, list.split(/\r?\n/).filter(Boolean).length];
  })));
  assert.deepEqual(cleanupCounts, { container: 0, volume: 0, network: 0 });
  console.log(JSON.stringify({ status: "PASS", node: process.version, sqlite: process.versions.sqlite,
    engine: await dockerIdentity(), acquisitionImageId, executionImageId, baseImage, totalMs,
    fixtureRequests: readFileSync(fixtureLog, "utf8").trim().split(/\r?\n/).filter(Boolean).length,
    cleanupCounts, recovery, forceKills, negativeChecks, archiveChecks: Number(archiveChecks), formalGatewayRejected: true, formalPrivateAddressBlocked: checkedFormalTopology, noNetworkInExecution: true }));
} finally {
  try {
    await cleanupStage3Installations([sandboxInstallationId(dataDir)], owner);
  } finally { db.close(); }
}
removeTestScratch(directory, "aegis-test-sandbox-");
