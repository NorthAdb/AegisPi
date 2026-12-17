import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { writeAuditEvent } from "../../governance/db.ts";
import { sha256Hex } from "../../governance/canonical.ts";
import {
  buildMinimalDockerCliEnv, execDockerAsync, exportRegularFilesFromVolumeReadOnlyAsync,
  verifyAllVolumeWritersExitedAsync,
} from "../workspace/docker-sandbox.ts";

export type SandboxPhase = "acquisition" | "execution";
type ResourceKind = "container" | "volume" | "network";
type ResourceRole = "worker" | "holder" | "exporter" | "output" | "proxy" | "internal" | "egress";

const KINDS: Record<ResourceRole, ResourceKind> = {
  worker: "container", holder: "container", exporter: "container", proxy: "container",
  output: "volume", internal: "network", egress: "network",
};
const TEST_NAMES: Record<ResourceRole, string> = {
  worker: "worker", holder: "mount", exporter: "export", output: "output",
  proxy: "proxy", internal: "internal", egress: "egress",
};
const ROLE_ORDER: ResourceRole[] = ["worker", "proxy", "exporter", "holder", "output", "internal", "egress"];
const PREFIX = "io.aegispi.stage3.";
const STREAM_LIMIT = 2 * 1024 * 1024;
const EMPTY_PROXY_ENV = ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "FTP_PROXY", "ALL_PROXY"]
  .flatMap((key) => ["--env", `${key}=`, "--env", `${key.toLowerCase()}=`]);

export interface SandboxResource {
  role: ResourceRole;
  kind: ResourceKind;
  name: string;
  labels: Record<string, string>;
}

interface ResourceIdentity {
  installationId: string;
  runtimeEpoch: string;
  jobId: string;
  phase: SandboxPhase;
  attempt: number;
}

export function stageThreeResources(identity: ResourceIdentity): SandboxResource[] {
  const roles = identity.phase === "acquisition" ? ROLE_ORDER :
    ROLE_ORDER.filter((role) => role !== "proxy" && role !== "internal" && role !== "egress");
  const key = sha256Hex(JSON.stringify([
    identity.installationId, identity.runtimeEpoch, identity.jobId, identity.phase, identity.attempt,
  ])).slice(0, 32);
  return roles.map((role) => ({
    role, kind: KINDS[role],
    name: identity.jobId.startsWith("job_test_")
      ? `aegispi-test-${identity.phase === "acquisition" ? "fetch" : "offline"}-${TEST_NAMES[role]}-${key}`
      : `aegispi-s3-${key}-${role}`,
    labels: {
      [PREFIX + "installation"]: identity.installationId, [PREFIX + "epoch"]: identity.runtimeEpoch,
      [PREFIX + "job"]: identity.jobId, [PREFIX + "phase"]: identity.phase,
      [PREFIX + "attempt"]: String(identity.attempt), [PREFIX + "role"]: role,
    },
  }));
}

export async function docker(args: string[], timeoutMs = 25_000): Promise<string> {
  const result = await execDockerAsync(args, timeoutMs);
  if (result.status !== 0) {
    const command = args.slice(0, 2).filter((part) => /^[a-z]+$/.test(part)).join("_");
    throw new Error(`sandbox_docker_${command || "command"}_failed`);
  }
  return result.stdout.trim();
}

export async function dockerIdentity(): Promise<string> {
  const id = await docker(["info", "--format", "{{.ID}}"]);
  if (!/^[A-Za-z0-9:-]{10,128}$/.test(id)) throw new Error("sandbox_docker_identity_unavailable");
  return sha256Hex(id);
}

function labelArgs(resource: SandboxResource): string[] {
  return Object.entries(resource.labels).flatMap(([key, value]) => ["--label", `${key}=${value}`]);
}

async function inspect(resource: Pick<SandboxResource, "kind" | "name">) {
  const result = await execDockerAsync([resource.kind, "inspect", resource.name], 15_000);
  if (result.status !== 0) {
    const missingNetwork = resource.kind === "network" && result.stderr.trim().endsWith(`network ${resource.name} not found`);
    if (missingNetwork || /no such (container|volume|network)|not found: no such/i.test(result.stderr)) return null;
    throw new Error("sandbox_resource_inspection_unavailable");
  }
  const parsed = JSON.parse(result.stdout) as Array<{
    Id?: string; Name: string; Labels?: Record<string, string>;
    Config?: { Labels?: Record<string, string> };
    State?: { Status: string; Running: boolean; ExitCode: number; OOMKilled: boolean };
  }>;
  if (parsed.length !== 1 || parsed[0]?.Name.replace(/^\//, "") !== resource.name) {
    throw new Error("sandbox_resource_identity_conflict");
  }
  return parsed[0];
}

async function inspectOwned(resource: SandboxResource, expectedId?: string) {
  const actual = await inspect(resource);
  if (!actual) return null;
  const labels = actual.Config?.Labels ?? actual.Labels;
  if (Object.entries(resource.labels).some(([key, value]) => labels?.[key] !== value) ||
      (expectedId !== undefined && (actual.Id ?? actual.Name) !== expectedId)) {
    throw new Error("sandbox_resource_identity_conflict");
  }
  return actual;
}

export class SandboxResources {
  readonly #byRole: Map<ResourceRole, SandboxResource>;
  readonly #actual: Record<string, string> = {};
  readonly planned: SandboxResource[];
  readonly onCreated: (actual: Readonly<Record<string, string>>, role: ResourceRole) => void | Promise<void>;
  readonly check: () => void;

  constructor(
    planned: SandboxResource[],
    onCreated: (actual: Readonly<Record<string, string>>, role: ResourceRole) => void | Promise<void>,
    check: () => void,
  ) {
    this.planned = planned;
    this.onCreated = onCreated;
    this.check = check;
    this.#byRole = new Map(planned.map((resource) => [resource.role, resource]));
  }

  get(role: ResourceRole): SandboxResource {
    const resource = this.#byRole.get(role);
    if (!resource) throw new Error("sandbox_resource_unplanned");
    return resource;
  }

  async #create(role: ResourceRole, create: (resource: SandboxResource) => string[]): Promise<void> {
    this.check();
    const resource = this.get(role);
    if (resource.kind === "volume" && await inspect(resource)) throw new Error("sandbox_resource_already_exists");
    this.check();
    const identity = await docker(create(resource));
    if (resource.kind === "volume" ? identity !== resource.name : !/^[a-f0-9]{64}$/.test(identity)) {
      throw new Error("sandbox_resource_missing_after_create");
    }
    this.#actual[role] = identity;
    await this.onCreated(this.#actual, role);
    this.check();
  }

  async network(role: "internal" | "egress"): Promise<void> {
    await this.#create(role, (r) => ["network", "create", ...labelArgs(r),
      ...(role === "internal" ? ["--internal"] : []), r.name]);
  }

  async boundedVolume(): Promise<void> {
    await this.#create("output", (r) => ["volume", "create", ...labelArgs(r),
      "--opt", "type=tmpfs", "--opt", "device=tmpfs", "--opt", "o=size=16777216,mode=0770,uid=999,gid=999,nodev,nosuid,noexec", r.name]);
  }

  async container(role: "worker" | "holder" | "proxy", arguments_: string[]): Promise<void> {
    await this.#create(role, (r) => ["create", "--name", r.name, ...labelArgs(r), "--pull", "never",
      "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--init",
      "--user", "999:999", "--cpus", "1", "--memory", "192m", "--pids-limit", "48",
      "--log-driver", "local", "--log-opt", "max-size=5m", "--log-opt", "max-file=1", "--log-opt", "compress=false",
      ...EMPTY_PROXY_ENV, ...arguments_]);
  }

  async start(role: "holder" | "proxy"): Promise<void> {
    this.check();
    this.get(role); // Reject unplanned roles before looking up Docker IDs.
    const id = this.#actual[role];
    if (!id) throw new Error("sandbox_resource_missing");
    await docker(["start", id]);
    this.check();
  }

  async connectProxyEgress(fixtureNetwork?: string): Promise<void> {
    this.check();
    await docker(["network", "connect", "--gw-priority", "1", fixtureNetwork ?? this.get("egress").name, this.get("proxy").name]);
    this.check();
  }

  async runWorker(signal: AbortSignal, deadline: number, runtimeLimitMs?: number) {
    this.check();
    const resource = this.get("worker");
    const id = this.#actual.worker;
    if (!id) throw new Error("sandbox_resource_missing");
    const output = await watchAttachedWorker(id, signal, runtimeLimitMs ? Math.min(deadline, Date.now() + runtimeLimitMs) : deadline, this.check);
    this.check();
    const actual = await inspectOwned(resource, this.#actual.worker);
    if (actual?.State?.Status !== "exited" || actual.State.Running || actual.State.OOMKilled) throw new Error("sandbox_worker_exit_unverified");
    return { exitCode: actual.State.ExitCode, ...output };
  }

  async export(approvedImageId: string) {
    this.check();
    const volume = this.get("output");
    const exporter = this.get("exporter");
    if (!await inspectOwned(volume, this.#actual.output)) throw new Error("sandbox_resource_missing");
    const writers = await verifyAllVolumeWritersExitedAsync(volume.name);
    if (!writers.allExited) throw new Error("sandbox_volume_has_writers");
    this.check();
    const recovered = await exportRegularFilesFromVolumeReadOnlyAsync({
      volumeName: volume.name, approvedImageId, containerName: exporter.name, labels: exporter.labels,
      user: "999:999", maxDepth: 8, maxEntries: 256, maxFiles: 64, maxFileBytes: STREAM_LIMIT, maxTotalBytes: 4 * 1024 * 1024,
    });
    this.check();
    if (!recovered.ok) throw new Error(recovered.code);
    return recovered.files;
  }

  async clean(): Promise<void> {
    await removeOwnedResources(this.planned, this.#actual);
  }
}

async function watchAttachedWorker(name: string, signal: AbortSignal, deadline: number, check: () => void) {
  return new Promise<{ stdoutSha256: string; stderrSha256: string; stdoutBytes: number; stderrBytes: number }>((resolve, reject) => {
    if (signal.aborted) { reject(new Error("sandbox_cancelled")); return; }
    const child = spawn("docker", ["start", "--attach", name], {
      windowsHide: true, env: buildMinimalDockerCliEnv(), stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = createHash("sha256");
    const stderr = createHash("sha256");
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let failure: Error | undefined;
    const stop = (code: string) => {
      failure ??= new Error(code);
      child.kill();
    };
    const cancel = () => stop("sandbox_cancelled");
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => stop("sandbox_deadline_exceeded"), Math.max(0, deadline - Date.now()));
    const fence = setInterval(() => {
      try { check(); } catch (error) { stop(error instanceof Error ? error.message : "sandbox_cancelled"); }
    }, 100);
    child.stdout.on("data", (buffer: Buffer) => {
      stdoutBytes += buffer.length;
      if (stdoutBytes >= STREAM_LIMIT) stop("sandbox_stdout_limit");
      else stdout.update(buffer);
    });
    child.stderr.on("data", (buffer: Buffer) => {
      stderrBytes += buffer.length;
      if (stderrBytes >= STREAM_LIMIT) stop("sandbox_stderr_limit");
      else stderr.update(buffer);
    });
    child.once("error", () => { failure ??= new Error("sandbox_docker_start_failed"); });
    child.once("close", () => {
      clearTimeout(timer);
      clearInterval(fence);
      signal.removeEventListener("abort", cancel);
      if (failure) reject(failure);
      else resolve({ stdoutSha256: stdout.digest("hex"), stderrSha256: stderr.digest("hex"), stdoutBytes, stderrBytes });
    });
  });
}

async function removeOwnedResources(resources: SandboxResource[], ids: Record<string, string>): Promise<void> {
  let failure: unknown;
  for (const kind of ["container", "volume", "network"] as const) {
    const group = await Promise.allSettled(resources.filter((resource) => resource.kind === kind).map(async (resource) => {
      const actual = await inspectOwned(resource, ids[resource.role]);
      if (!actual) return undefined;
      return actual.Id ?? actual.Name;
    }));
    for (const entry of group) if (entry.status === "rejected") failure ??= entry.reason;
    const targets = group.flatMap((entry) => entry.status === "fulfilled" && entry.value ? [entry.value] : []);
    if (!targets.length) continue;
    try {
      await docker([kind, "rm", ...(kind === "container" ? ["-f"] : []), ...targets]);
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) throw failure;
}

type TrackedRow = {
  job_id: string; phase: SandboxPhase; attempt: number; runtime_epoch: string; engine_identity: string;
  state: string; resources_json: string; docker_ids_json: string; cleanup_state: string;
};

async function listInstallationResources(installationId: string) {
  const groups = await Promise.all((["container", "volume", "network"] as const).map(async (kind) => {
    const names = await docker([kind, "ls", ...(kind === "container" ? ["--all"] : []),
      "--filter", "label=" + PREFIX + "installation=" + installationId,
      "--format", kind === "container" ? "{{.Names}}" : "{{.Name}}"]);
    return names.split(/\r?\n/).filter(Boolean).map((name) => ({ kind, name }));
  }));
  return groups.flat();
}

function inventoryPending(db: DatabaseSync, installationId: string): boolean {
  return db.prepare(
    "SELECT event_type FROM audit_events WHERE entity_type = 'sandbox_inventory' AND entity_id = ? ORDER BY seq DESC LIMIT 1",
  ).get(installationId)?.["event_type"] === "sandbox_inventory_pending_reconcile";
}

export async function checkSandboxDowngrade(db: DatabaseSync, installationId: string): Promise<boolean> {
  if (inventoryPending(db, installationId)) return false;
  try {
    return (await listInstallationResources(installationId)).length === 0;
  } catch {
    // Installations with a sandbox history need the engine to prove resources are gone.
    if (db.prepare("SELECT 1 FROM sandbox_jobs WHERE installation_id = ? LIMIT 1").get(installationId)) return false;
    return !await dockerIdentity().catch(() => false);
  }
}

export async function reconcileSandboxResources(db: DatabaseSync, installationId: string, requireDocker = true) {
  const rows = db.prepare("SELECT * FROM sandbox_jobs WHERE installation_id = ?").all(installationId) as unknown as TrackedRow[];
  const unresolved = rows.filter((row) => row.cleanup_state !== "CLEANED" || ["PREPARED", "RUNNING", "PENDING_RECONCILE"].includes(row.state));
  const state = db.prepare(`
    UPDATE sandbox_jobs SET state = CASE
      WHEN ? = 'CONFLICT' THEN 'PENDING_RECONCILE'
      WHEN state IN ('PREPARED','RUNNING','PENDING_RECONCILE') THEN 'FAILED' ELSE state END,
      cleanup_state = ?, updated_at = ?
    WHERE job_id = ? AND phase = ? AND attempt = ?
  `);
  const wasPending = inventoryPending(db, installationId);
  const recordInventory = (conflicts: number, unavailable: boolean) => writeAuditEvent(db, {
    entityType: "sandbox_inventory", entityId: installationId, eventKey: randomUUID(), occurredAt: Date.now(),
    eventType: conflicts ? "sandbox_inventory_pending_reconcile" : "sandbox_inventory_reconciled",
    details: { conflicts, unavailable },
  });
  let [identity, listing] = await Promise.allSettled([dockerIdentity(), listInstallationResources(installationId)]);
  if ((identity.status === "rejected") !== (listing.status === "rejected")) {
    // Retry once when one Docker probe succeeded and the other hit a transient cold-start timeout.
    [identity, listing] = await Promise.allSettled([dockerIdentity(), listInstallationResources(installationId)]);
  }
  if (identity.status === "rejected" || listing.status === "rejected") {
    if (!requireDocker && rows.length === 0 && !wasPending && identity.status === "rejected" &&
        listing.status === "rejected") return { cleaned: 0, orphans: 0, conflicts: 0 };
    for (const row of unresolved) state.run("CONFLICT", "CONFLICT", Date.now(), row.job_id, row.phase, row.attempt);
    recordInventory(Math.max(1, unresolved.length), true);
    throw new Error("sandbox_docker_reconciliation_unavailable");
  }
  const engine = identity.value;
  const inventory = listing.value;
  const known = new Map<string, TrackedRow>();
  let cleaned = 0;
  let conflicts = 0;
  for (const row of rows) {
    const resources = stageThreeResources({
      installationId, runtimeEpoch: row.runtime_epoch, jobId: row.job_id, phase: row.phase, attempt: row.attempt,
    });
    for (const resource of resources) known.set(resource.name, row);
    if (!unresolved.includes(row)) continue;
    try {
      if (row.engine_identity !== engine || JSON.stringify(resources) !== row.resources_json) throw new Error("sandbox_engine_changed");
      await removeOwnedResources(resources, JSON.parse(row.docker_ids_json) as Record<string, string>);
      state.run("CLEANED", "CLEANED", Date.now(), row.job_id, row.phase, row.attempt);
      cleaned++;
    } catch {
      state.run("CONFLICT", "CONFLICT", Date.now(), row.job_id, row.phase, row.attempt);
      conflicts++;
    }
  }
  let orphans = 0;
  for (const { kind, name } of inventory) {
    const row = known.get(name);
    if (row && unresolved.includes(row)) continue;
    try {
      const actual = await inspect({ kind, name });
      if (!actual) continue;
      const labels = actual.Config?.Labels ?? actual.Labels ?? {};
      const phase = labels[PREFIX + "phase"];
      const attempt = Number(labels[PREFIX + "attempt"]);
      const runtimeEpoch = labels[PREFIX + "epoch"];
      const jobId = labels[PREFIX + "job"];
      if ((phase !== "acquisition" && phase !== "execution") || !Number.isSafeInteger(attempt) || attempt < 1 ||
          !runtimeEpoch || !jobId) throw new Error("sandbox_inventory_labels_invalid");
      const resources = stageThreeResources({ installationId, runtimeEpoch, jobId, phase, attempt });
      if (!resources.some((r) => r.name === name && r.kind === kind)) throw new Error("sandbox_inventory_name_invalid");
      if (row && (row.engine_identity !== engine || JSON.stringify(resources) !== row.resources_json)) {
        throw new Error("sandbox_engine_changed");
      }
      await removeOwnedResources(resources, row ? JSON.parse(row.docker_ids_json) as Record<string, string> : {});
      if (row) cleaned++;
      else orphans++;
    } catch {
      if (row) state.run("CONFLICT", "CONFLICT", Date.now(), row.job_id, row.phase, row.attempt);
      conflicts++;
    }
  }
  if (conflicts || wasPending) recordInventory(conflicts, false);
  return { cleaned, orphans, conflicts };
}
