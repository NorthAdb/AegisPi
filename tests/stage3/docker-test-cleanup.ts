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
