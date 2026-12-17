import { writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sandboxInstallationId } from "../../src/capabilities/sandbox/index.ts";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { docker } from "../../src/capabilities/sandbox/resources.ts";

// Keep fixture resources separate from the installation counted by sandbox assertions.
// Label before start: Docker may retain a Created container even when run exits nonzero.
export function fixtureLabel(root?: string): string {
  const label = "io.aegispi.test.fixture=" + randomUUID();
  if (root && process.argv.includes("--report-docker-owner")) {
    // Only the controller opens this extra pipe. Publish before any Docker create.
    writeSync(3, JSON.stringify([label, path.basename(root)]));
  }
  return label;
}

export function controllerOwner(suite: string, message: string, demoDir: string) {
  const receipt = JSON.parse(message);
  if (!Array.isArray(receipt) || receipt.length !== 2 || !receipt.every(item => typeof item === "string")) {
    throw Error("Invalid Docker receipt");
  }
  const [label, name] = receipt as [string, string];
  let host: string;
  if (suite === "workflow-demo" && name === path.basename(demoDir)) host = path.join(demoDir, "host-data");
  else if ((suite === "download-and-execute" && /^aegis-test-sandbox-[a-zA-Z0-9]{6}$/.test(name)) ||
           (suite === "background-worker" && /^aegis-test-worker-[a-zA-Z0-9]{6}$/.test(name))) {
    host = path.join(tmpdir(), name, "host");
  } else throw Error("Unexpected Docker test directory");
  return { label, installation: sandboxInstallationId(host) };
}

export async function cleanupStage3Installations(installationIds: string[], fixture: string): Promise<void> {
  if (!/^io\.aegispi\.test\.fixture=[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(fixture) ||
      installationIds.some(id => !/^[a-f0-9]{64}$/.test(id))) throw Error("Invalid test resource owner");
  const owners = [...new Set(installationIds.map(id => "io.aegispi.stage3.installation=" + id)), fixture];
  const errors: unknown[] = [];
  for (const kind of ["container", "volume", "network"] as const) {
    for (const owner of owners) {
      if (kind === "volume" && owner === fixture) continue;
      const list = async () => (await docker([kind, "ls", ...(kind === "container" ? ["--all"] : []),
        "--filter", "label=" + owner, "--quiet", ...(kind === "volume" ? [] : ["--no-trunc"])]))
        .split(/\r?\n/).filter(Boolean);
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const ids = await list();
          if (!ids.length) break;
          await docker([kind, "rm", ...(kind === "container" ? ["-f"] : []), ...ids]);
          if (!(await list()).length) break;
          throw Error("Residual test " + kind + " for " + owner);
        } catch (error) {
          if (attempt === 2) errors.push(error);
          else await delay(200 * (attempt + 1));
        }
      }
    }
  }
  if (errors.length) throw new AggregateError(errors, "Stage 3 Docker cleanup incomplete");
}
