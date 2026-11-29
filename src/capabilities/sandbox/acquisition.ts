import { isIP } from "node:net";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { canonicalJson } from "../../governance/canonical.ts";
import type { ExportedRegularFile } from "../workspace/docker-sandbox.ts";
import { validateAndResolveWorkspacePath } from "../workspace/path-jail.ts";
import type { SandboxResources } from "./resources.ts";

export interface AcquisitionEntry {
  url: string;
  destRelPath: string;
  sha256: string;
  maxSizeBytes: number;
  mode: "file" | "tar";
}

export function validateAcquisitionEntries(entries: AcquisitionEntry[], allowedOrigins: string[], snapshotRoot: string) {
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 8 || !Array.isArray(allowedOrigins)) {
    throw new Error("sandbox_acquisition_plan_invalid");
  }
  const destinations: string[] = [];
  let limit = 0;
  for (const entry of entries) {
    const url = new URL(entry.url);
    if (entry.url.length > 2048 || !["http:", "https:"].includes(url.protocol) || url.port || url.username ||
        url.password || url.hash || !allowedOrigins.includes(url.origin) ||
        /^(localhost|host\.docker\.internal)$/i.test(url.hostname) ||
        /\.(internal|local|localhost|test|invalid|onion|home|lan)$/i.test(url.hostname) ||
        isIP(url.hostname.replace(/^\[|\]$/g, "")) !== 0) {
      throw new Error("sandbox_acquisition_destination_denied");
    }
    const rel = validateAndResolveWorkspacePath(snapshotRoot, entry.destRelPath);
    if (!rel.ok || rel.normalizedRelPath !== entry.destRelPath || entry.destRelPath.length > 192 ||
        ["report.json", "manifest.json"].includes(entry.destRelPath.toLowerCase()) ||
        !/^[0-9a-f]{64}$/.test(entry.sha256) || (entry.mode !== "file" && entry.mode !== "tar") ||
        !Number.isSafeInteger(entry.maxSizeBytes) || entry.maxSizeBytes < 1 || entry.maxSizeBytes > 2 * 1024 * 1024) {
      throw new Error("sandbox_acquisition_entry_invalid");
    }
    const related = [entry.destRelPath, ...(entry.mode === "tar" ? [entry.destRelPath + ".tar.gz"] : [])];
    for (const candidate of related) {
      const key = candidate.normalize("NFC").toLowerCase();
      if (destinations.some((previous) => key === previous || key.startsWith(previous + "/") || previous.startsWith(key + "/"))) {
        throw new Error("sandbox_acquisition_path_collision");
      }
      destinations.push(key);
    }
    limit += entry.maxSizeBytes * (entry.mode === "tar" ? 2 : 1);
  }
  if (limit > 3 * 1024 * 1024) throw new Error("sandbox_acquisition_byte_limit");
}

function planMount(directory: string) {
  return ["--mount", `type=bind,source=${directory},target=/plan,readonly`];
}

export async function acquireSandboxInput(params: {
  resources: SandboxResources;
  entries: AcquisitionEntry[];
  directory: string;
  imageId: string;
  exporterImageId: string;
  signal: AbortSignal;
  deadline: number;
  fixtureNetwork?: string;
  prepareFormalEgress?: (egress: string, internal: string) => Promise<() => Promise<void>>;
}) {
  const { resources, entries, directory, imageId, deadline, signal } = params;
  writeFileSync(path.join(directory, "plan.json"), canonicalJson({ schemaVersion: 1, entries }), { flag: "wx" });
  const setup = await Promise.allSettled([
    resources.network("internal"),
    prepareOutputVolume(resources, params.exporterImageId),
    ...(params.fixtureNetwork === undefined ? [resources.network("egress")] : []),
  ]);
  const failed = setup.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
  const network = resources.get("internal").name;
  await resources.container("proxy", [
    "--network", network, "--network-alias", "aegis-acquisition-proxy",
    ...planMount(directory), "--entrypoint", "node", imageId, "/app/proxy.mjs",
  ]);
  await resources.connectProxyEgress(params.fixtureNetwork);
  const detachFixture = params.fixtureNetwork === undefined
    ? await params.prepareFormalEgress?.(resources.get("egress").name, network) : undefined;
  const result = await (async () => {
    try {
      await resources.start("proxy");
      await resources.container("worker", ["--network", network,
        ...planMount(directory), ...outputMount(resources, "/downloads"), imageId]);
      return await resources.runWorker(signal, deadline);
    } finally {
      await detachFixture?.();
    }
  })();
  if (result.exitCode !== 0) throw new Error("sandbox_acquisition_failed");
  const files = await resources.export(params.exporterImageId);
  return { result, files: verifyAcquiredFiles(entries, files) };
}

function verifyAcquiredFiles(entries: AcquisitionEntry[], files: ExportedRegularFile[]) {
  const accepted = new Set<string>(["report.json"]);
  const content: ExportedRegularFile[] = [];
  for (const entry of entries) {
    const digestPath = entry.destRelPath + (entry.mode === "tar" ? ".tar.gz" : "");
    const acquired = files.find((file) => file.relPath === digestPath);
    if (!acquired || acquired.sha256 !== entry.sha256 || acquired.sizeBytes > entry.maxSizeBytes) {
      throw new Error("sandbox_acquisition_digest_mismatch");
    }
    accepted.add(digestPath);
    const extracted = entry.mode === "file" ? [acquired] :
      files.filter((file) => file.relPath.startsWith(entry.destRelPath + "/"));
    if (extracted.reduce((sum, file) => sum + file.sizeBytes, 0) > entry.maxSizeBytes) {
      throw new Error("sandbox_extracted_byte_limit");
    }
    for (const file of extracted) {
      accepted.add(file.relPath);
      content.push(file);
    }
  }
  if (files.some((file) => !accepted.has(file.relPath))) throw new Error("sandbox_unbound_acquisition_output");
  return content;
}

export function outputMount(resources: SandboxResources, target: string, readonly = false) {
  return ["--mount", `type=volume,source=${resources.get("output").name},target=${target},volume-nocopy${readonly ? ",readonly" : ""}`];
}

export async function prepareOutputVolume(resources: SandboxResources, imageId: string): Promise<void> {
  await resources.boundedVolume();
  await resources.container("holder", [
    "--network", "none", ...outputMount(resources, "/sandbox-hold", true),
    "--entrypoint", "sleep", imageId, "300",
  ]);
  await resources.start("holder");
}
