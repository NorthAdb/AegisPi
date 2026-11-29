import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { canonicalJson, sha256Hex } from "../../governance/canonical.ts";
import type { ExportedRegularFile } from "../workspace/docker-sandbox.ts";
import { validateAndResolveWorkspacePath } from "../workspace/path-jail.ts";
import { outputMount, prepareOutputVolume } from "./acquisition.ts";
import { evaluateJobOracle, type JobOracle } from "./oracle.ts";
import type { SandboxResources } from "./resources.ts";

export interface ExecutionTemplate {
  args: string[];
  deadlineMs: number;
}

export function freezeExecutionInput(
  directory: string, jobId: string, template: ExecutionTemplate, files: ExportedRegularFile[],
): string {
  const digests: { path: string; sha256: string; sizeBytes: number }[] = [];
  for (const file of files) {
    const checked = validateAndResolveWorkspacePath(directory, file.relPath);
    if (!checked.ok || checked.normalizedRelPath !== file.relPath || file.relPath === "manifest.json" ||
        createHash("sha256").update(file.bytes).digest("hex") !== file.sha256) {
      throw new Error("sandbox_snapshot_path_or_digest_invalid");
    }
    mkdirSync(path.dirname(checked.absolutePath), { recursive: true });
    writeFileSync(checked.absolutePath, file.bytes, { flag: "wx" });
    digests.push({ path: file.relPath, sha256: file.sha256, sizeBytes: file.sizeBytes });
  }
  const manifest = canonicalJson({
    schemaVersion: 1, jobId, command: "/usr/local/bin/node", args: template.args,
    deadlineMs: template.deadlineMs, files: digests.sort((a, b) => a.path.localeCompare(b.path)),
  });
  writeFileSync(path.join(directory, "manifest.json"), manifest, { flag: "wx" });
  return sha256Hex(manifest);
}

export async function executeSandboxInput(params: {
  resources: SandboxResources;
  directory: string;
  imageId: string;
  exporterImageId: string;
  oracle: JobOracle;
  signal: AbortSignal;
  deadline: number;
  runtimeLimitMs: number;
}) {
  const { resources, directory, imageId, oracle, signal, deadline } = params;
  await prepareOutputVolume(resources, params.exporterImageId);
  await resources.container("worker", [
    "--network", "none", "--tmpfs", "/job/work:rw,noexec,nosuid,nodev,size=16m,mode=1777",
    "--mount", `type=bind,source=${directory},target=/job/input,readonly`,
    ...outputMount(resources, "/job/output"), imageId,
  ]);
  const result = await resources.runWorker(signal, deadline, params.runtimeLimitMs);
  if (result.exitCode === 124) throw new Error("sandbox_deadline_exceeded");
  const files = await resources.export(params.exporterImageId);
  const filesByPath = new Map(files.map((file) => [file.relPath, file.sha256]));
  if (files.some((file) => file.relPath.endsWith(".truncated"))) throw new Error("sandbox_log_truncated");
  if (result.stdoutBytes > 0 && filesByPath.get("stdout.txt") !== result.stdoutSha256 ||
      result.stderrBytes > 0 && filesByPath.get("stderr.txt") !== result.stderrSha256) {
    throw new Error("sandbox_log_evidence_mismatch");
  }
  const decision = evaluateJobOracle(oracle, { ...result, files: filesByPath });
  return { ...result, ...decision,
    files: files.map(({ relPath, sizeBytes, sha256 }) => ({ relPath, sizeBytes, sha256 })) };
}
