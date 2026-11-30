import { spawnSync } from "node:child_process";
import { docker } from "../../src/capabilities/sandbox/resources.ts";

/**
 * Best-effort Docker cleanup for Stage 3 labelled resources (`io.aegispi.stage3.installation`).
 * Always removes containers before volumes and networks so fixed test fixture subnets
 * cannot be left occupied after an aborted or timed-out run.
 */
export async function cleanupStage3Installations(installationIds: string[]): Promise<void> {
  const unique = [...new Set(installationIds.filter(Boolean))];
  for (const installationId of unique) {
    for (const kind of ["container", "volume", "network"] as const) {
      const ids = await docker([
        kind,
        "ls",
        ...(kind === "container" ? ["--all"] : []),
        "--filter",
        `label=io.aegispi.stage3.installation=${installationId}`,
        "--quiet",
      ]).catch(() => "");
      const list = ids.split(/\r?\n/).filter(Boolean);
      if (list.length > 0) {
        await docker([kind, "rm", ...(kind === "network" ? [] : ["-f"]), ...list]).catch(() => {});
      }
    }
  }
}

export interface LegacyW2DockerSnapshot {
  containers: Set<string>;
  volumes: Set<string>;
}

function listDockerSync(args: string[]): string[] {
  const res = spawnSync("docker", args, { encoding: "utf8", windowsHide: true, timeout: 15_000 });
  if (res.status !== 0) return [];
  return (res.stdout ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Captures existing legacy week2 (`aegis-w2-task-*` / `aegis-w2-vol-*`) Docker objects
 * before running the frozen `tests/week2` regression suite so only leftovers newly created
 * by that suite's intentional crash-kill tests are reaped afterward.
 */
export function snapshotLegacyWeek2Resources(): LegacyW2DockerSnapshot {
  return {
    containers: new Set(listDockerSync(["ps", "-aq", "--filter", "name=aegis-w2-task-"])),
    volumes: new Set(listDockerSync(["volume", "ls", "-q", "--filter", "name=aegis-w2-vol-"])),
  };
}

export function reapNewLegacyWeek2Resources(before: LegacyW2DockerSnapshot): {
  removedContainers: number;
  removedVolumes: number;
} {
  const afterContainers = listDockerSync(["ps", "-aq", "--filter", "name=aegis-w2-task-"]).filter(
    (id) => !before.containers.has(id),
  );
  if (afterContainers.length > 0) {
    spawnSync("docker", ["rm", "-f", ...afterContainers], { encoding: "utf8", windowsHide: true, timeout: 30_000 });
  }
  const afterVolumes = listDockerSync(["volume", "ls", "-q", "--filter", "name=aegis-w2-vol-"]).filter(
    (name) => !before.volumes.has(name),
  );
  if (afterVolumes.length > 0) {
    spawnSync("docker", ["volume", "rm", "-f", ...afterVolumes], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 30_000,
    });
  }
  return {
    removedContainers: afterContainers.length,
    removedVolumes: afterVolumes.length,
  };
}
