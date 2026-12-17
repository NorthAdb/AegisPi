import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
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

  const blocked = await cleanupWeek2DockerRun(runId);
  assert.equal(blocked.status, "FAIL");
  assert.deepEqual(blocked.containers, { removed: 1, remaining: [] });
  assert.deepEqual(blocked.volumes, { removed: 0, remaining: [volume], error: "remove_failed" });
  await docker(["container", "inspect", otherContainer]);

  assert.equal((await cleanupWeek2DockerRun(otherRunId)).status, "PASS");
  const retried = await cleanupWeek2DockerRun(runId);
  assert.equal(retried.status, "PASS");
  assert.deepEqual(retried.volumes, { removed: 1, remaining: [] });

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
