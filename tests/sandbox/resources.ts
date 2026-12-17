import { randomUUID } from "node:crypto";
import {
  execDockerAsync,
  WEEK2_DOCKER_RUN_ENV,
  week2DockerRunLabel,
} from "../../src/capabilities/workspace/docker-sandbox.ts";

type ResourceKind = "container" | "volume";
type CleanupResult = { removed: number | null; remaining: string[] | null; error?: string };

async function cleanupResources(kind: ResourceKind, label: string): Promise<CleanupResult> {
  const listArgs = [
    kind, "ls", ...(kind === "container" ? ["--all", "--no-trunc"] : []),
    "--filter", `label=${label}`, "--quiet",
  ];
  const initial = await execDockerAsync(listArgs, 15_000);
  if (initial.status !== 0) {
    return { removed: null, remaining: null, error: "initial_list_failed" };
  }
  const ids = initial.stdout.trim().split(/\s+/).filter(Boolean);
  const removal = ids.length === 0 ? undefined : await execDockerAsync(
    [kind, "rm", ...(kind === "container" ? ["--force"] : []), ...ids], 30_000,
  );
  const final = await execDockerAsync(listArgs, 15_000);
  if (final.status !== 0) {
    return { removed: null, remaining: null, error: "verification_list_failed" };
  }
  const remaining = final.stdout.trim().split(/\s+/).filter(Boolean);
  const removed = ids.filter((id) => !remaining.includes(id)).length;
  if (remaining.length === 0) return { removed, remaining };
  const error = removal && removal.status !== 0 ? "remove_failed" : "resources_remaining";
  return { removed, remaining, error };
}

export async function cleanupWeek2DockerRun(runId: string) {
  const label = week2DockerRunLabel(runId);
  const containers = await cleanupResources("container", label);
  const volumes = await cleanupResources("volume", label);
  const status = containers.error || volumes.error ? "FAIL" : "PASS";
  return { runId, status, containers, volumes };
}

export function beginWeek2DockerRun() {
  const previous = process.env[WEEK2_DOCKER_RUN_ENV];
  const runId = previous ?? randomUUID();
  week2DockerRunLabel(runId);
  process.env[WEEK2_DOCKER_RUN_ENV] = runId;
  return async () => {
    try {
      return await cleanupWeek2DockerRun(runId);
    } finally {
      if (previous === undefined) delete process.env[WEEK2_DOCKER_RUN_ENV];
      else process.env[WEEK2_DOCKER_RUN_ENV] = previous;
    }
  };
}

export async function runWeek2DockerCli(run: () => Promise<object>): Promise<void> {
  const finish = beginWeek2DockerRun();
  let report: object | undefined;
  try {
    report = await run();
  } finally {
    const dockerCleanup = await finish();
    console.log(JSON.stringify({ ...report, dockerCleanup }, null, 2));
    if (dockerCleanup.status === "FAIL") process.exitCode = 1;
  }
}
