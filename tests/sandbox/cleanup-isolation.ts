import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { mkdtempSync, rmdirSync } from "node:fs";
import { docker } from "../../src/capabilities/sandbox/resources.ts";
import { cleanupStage3Installations, controllerOwner, fixtureLabel } from "./cleanup.ts";

const image = "node@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee";
// A forced child exit skips finally. Its receipt must survive, with no unrelated path accepted.
const scratch = mkdtempSync(path.join(tmpdir(), "aegis-test-sandbox-"));
const probe = spawnSync(process.execPath, ["--input-type=module", "-e", `
  import { fixtureLabel } from "./tests/sandbox/cleanup.ts";
  fixtureLabel(process.argv[1]);
  process.kill(process.pid, "SIGKILL");
`, scratch, "--report-docker-owner"], { stdio: ["ignore", "pipe", "pipe", "pipe"], encoding: "utf8", timeout: 30000 });
rmdirSync(scratch);
assert.ifError(probe.error);
assert.notEqual(probe.status, 0);
const message = probe.output[3]!;
const { label: fixture, installation } = controllerOwner("download-and-execute", message, "demo");
assert.throws(() => controllerOwner("background-worker", message, "demo"), /Unexpected/);
assert.throws(() => controllerOwner("download-and-execute", JSON.stringify([fixture, "../host"]), "demo"), /Unexpected/);
const other = fixtureLabel();
const label = "io.aegispi.stage3.installation=" + installation;
const containers = (owner: string) => docker(["container", "ls", "--all", "--quiet", "--no-trunc", "--filter", "label=" + owner]);

try {
  await assert.rejects(cleanupStage3Installations([""], fixture), /Invalid test resource owner/);
  const network = await docker(["network", "create", "--internal", "--label", fixture, "aegispi-test-cleanup-net-" + installation]);
  const volume = await docker(["volume", "create", "--label", label, "aegispi-test-cleanup-vol-" + installation]);
  // Reproduce a failure between create and start without running any application.
  for (const owner of [fixture, other]) {
    await docker(["create", "--name", "aegispi-test-cleanup-" + owner.split("=")[1], "--pull", "never", "--label", owner, "--network", "none", image, "node", "-v"]);
  }
  await docker(["create", "--name", "aegispi-test-cleanup-mount-" + installation, "--pull", "never", "--label", label, "--network", network,
    "--mount", "type=volume,src=" + volume + ",dst=/out", image, "node", "-v"]);
  const control = await containers(other);
  assert.match(control, /^[a-f0-9]{64}$/);
  await cleanupStage3Installations([installation], fixture);
  assert.equal(await containers(other), control);
  assert.equal(await containers(fixture), "");
  assert.equal(await containers(label), "");
  assert.equal(await docker(["volume", "ls", "-q", "--filter", "label=" + label]), "");
  assert.equal(await docker(["network", "ls", "-q", "--filter", "label=" + fixture]), "");
} finally {
  try { await cleanupStage3Installations([installation], fixture); }
  finally { await cleanupStage3Installations([], other); }
}
console.log("PASS Docker cleanup: Created, volume, network, independent control, idempotence");
