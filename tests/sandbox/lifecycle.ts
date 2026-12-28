import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  cleanupTaskVolumeAsync,
  DEFAULT_SANDBOX_IMAGE,
  execDockerAsync,
  week2DockerRunLabel,
} from "../../src/capabilities/workspace/docker-sandbox.ts";
import { cleanupWeek2DockerRun } from "./resources.ts";

async function docker(args: string[]): Promise<void> {
  const result = await execDockerAsync(args);
  assert.equal(result.status, 0, `Docker ${args.slice(0, 2).join(" ")} failed`);
}

const runId = randomUUID();
const otherRunId = randomUUID();
const volume = `aegispi-test-cleanup-vol-${runId}`;
const otherContainer = `aegispi-test-cleanup-control-${otherRunId}`;
const create = ["container", "create", "--pull", "never", "--network", "none"];

try {
  await docker(["volume", "create", "--label", week2DockerRunLabel(runId), volume]);
  await docker([...create, "--name", "aegispi-test-cleanup-task-" + runId, "--label", week2DockerRunLabel(runId), DEFAULT_SANDBOX_IMAGE]);
  await docker([
    ...create, "--label", week2DockerRunLabel(otherRunId), "--name", otherContainer,
    "--mount", `type=volume,source=${volume},target=/out,readonly`, DEFAULT_SANDBOX_IMAGE,
  ]);

  await assert.rejects(cleanupTaskVolumeAsync(volume), /task_volume_cleanup_failed/);
  await docker(["container", "inspect", otherContainer]);
  const blocked = await cleanupWeek2DockerRun(runId);
  assert.equal(blocked.status, "FAIL");
  assert.deepEqual(blocked.containers, { removed: 1, remaining: [] });
  assert.deepEqual(blocked.volumes, { removed: 0, remaining: [volume], error: "remove_failed" });
  await docker(["container", "inspect", otherContainer]);

  assert.equal((await cleanupWeek2DockerRun(otherRunId)).status, "PASS");
  const retried = await cleanupWeek2DockerRun(runId);
  assert.equal(retried.status, "PASS");
  assert.deepEqual(retried.volumes, { removed: 1, remaining: [] });

  const run = ["run", "--pull", "never", "--network", "none", "--label", week2DockerRunLabel(runId),
    DEFAULT_SANDBOX_IMAGE, "node", "-e"];
  const exact = await execDockerAsync([...run, 'process.stdout.write("中".repeat(5592405)+"!")']);
  assert.equal(exact.status, 0);
  assert.ok(exact.stdout === "中".repeat(5592405)+"!");
  const excess = await execDockerAsync([...run, 'process.stderr.write("x".repeat(16777217))']);
  assert.equal(excess.status, null);
  assert.equal(excess.stderr, "docker_output_limit");
  const timeout = await execDockerAsync(["version"], 1);
  assert.equal(timeout.status, null);
  assert.equal(timeout.stderr, "docker_command_timeout");
  const outputs = await cleanupWeek2DockerRun(runId);
  assert.deepEqual(outputs.containers, {removed:2, remaining:[]});
  assert.equal(outputs.status,"PASS");
  const empty = await cleanupWeek2DockerRun(runId);
  assert.equal(empty.status, "PASS");
  assert.deepEqual(empty.containers, { removed: 0, remaining: [] });
  assert.deepEqual(empty.volumes, { removed: 0, remaining: [] });
} finally {
  const otherCleanup = await cleanupWeek2DockerRun(otherRunId);
  const cleanup = await cleanupWeek2DockerRun(runId);
  assert.equal(otherCleanup.status, "PASS");
  assert.equal(cleanup.status, "PASS");
}
console.log(JSON.stringify({ status: "PASS", otherRunPreserved: true, deletionFailureDetected: true, finalResiduals: 0 }));
