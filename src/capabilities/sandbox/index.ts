import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getActiveEpoch } from "../../governance/recovery.ts";
import { canonicalJson, sha256Hex } from "../../governance/canonical.ts";
import { hasActiveScopeAccess } from "../../governance/access.ts";
import { verifyApprovedSandboxImageDigestAsync } from "../workspace/docker-sandbox.ts";
import { acquireSandboxInput, validateAcquisitionEntries, type AcquisitionEntry } from "./acquisition.ts";
import { executeSandboxInput, freezeExecutionInput, type ExecutionTemplate } from "./execution.ts";
import { bindJobOracle, type JobOracle } from "./oracle.ts";
import { dockerIdentity, reconcileSandboxResources, SandboxResources, stageThreeResources, type SandboxPhase } from "./resources.ts";

export { checkSandboxDowngrade } from "./resources.ts";

export interface SandboxTemplate {
  id: string;
  scopeId: string;
  principalId: string;
  entries: AcquisitionEntry[];
  allowedOrigins: string[];
  acquisitionImageId: string;
  executionImageId: string;
  exporterImageId: string;
  execution: ExecutionTemplate;
  oracle: JobOracle;
}

export interface SandboxJobRequest {
  templateId: string;
  runtimeEpoch: string;
  workerTaskId: string;
  callId: string;
  principalId: string;
  scopeId: string;
  signal: AbortSignal;
  isAuthorized: () => boolean;
}

interface SandboxServiceOptions {
  db: DatabaseSync;
  dataDir: string;
  templates: SandboxTemplate[];
  managedAcquisition: boolean;
  fixture?: {
    network?: string;
    prepareFormalEgress?: (egress: string, internal: string) => Promise<() => Promise<void>>;
    checkpoint?: (phase: SandboxPhase, state: "PREPARED" | "RUNNING" | "WORKER_CREATED") => Promise<void>;
  };
}

type ReceiptState = "COMPLETED" | "FAILED" | "CANCELLED" | "TIMED_OUT" | "PENDING_RECONCILE";
export interface SandboxReceipt {
  jobId: string;
  state: ReceiptState;
  evidence?: Awaited<ReturnType<typeof executeSandboxInput>>;
  reason?: string;
  outcome?: "INFRA_ERROR";
}

export function sandboxInstallationId(dataDir: string): string {
  const absolute = path.resolve(dataDir);
  return sha256Hex(process.platform === "win32" ? absolute.toLowerCase() : absolute);
}

export class SandboxJobService {
  readonly #templates = new Map<string, { plan: SandboxTemplate; digest: string; oracle: ReturnType<typeof bindJobOracle> }>();
  readonly #active = new Map<string, { job: Promise<SandboxReceipt>; controller: AbortController }>();
  readonly #installationId: string;
  readonly #scratchRoot: string;
  #closed = false;

  readonly options: SandboxServiceOptions;

  constructor(options: SandboxServiceOptions) {
    this.options = options;
    this.#installationId = sandboxInstallationId(options.dataDir);
    this.#scratchRoot = path.join(path.resolve(options.dataDir), "sandbox-temp");
    if (this.#scratchRoot.includes(",")) throw new Error("sandbox_snapshot_mount_path_invalid");
    for (const configured of options.templates) {
      const canonical = canonicalJson(configured);
      if (Buffer.byteLength(canonical) > 65536) throw new Error("sandbox_template_too_large");
      const plan = JSON.parse(canonical) as SandboxTemplate;
      if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(plan.id) || this.#templates.has(plan.id) ||
          !plan.scopeId || !plan.principalId || !Array.isArray(plan.execution?.args) ||
          plan.execution.args.length > 32 || plan.execution.args.some((arg) =>
            typeof arg !== "string" || arg.length > 8192 || arg.includes("\0")) ||
          !Number.isSafeInteger(plan.execution.deadlineMs) || plan.execution.deadlineMs < 100 || plan.execution.deadlineMs > 90_000) {
        throw new Error("sandbox_execution_template_invalid");
      }
      validateAcquisitionEntries(plan.entries, plan.allowedOrigins, path.join(this.#scratchRoot, "validation"));
      const oracle = bindJobOracle(plan.oracle);
      this.#templates.set(plan.id, { plan, digest: sha256Hex(canonical), oracle });
    }
  }

  get configured(): boolean { return this.options.managedAcquisition && this.#templates.size > 0; }

  async reconcile(): Promise<{ cleaned: number; orphans: number; conflicts: number }> {
    if (this.#active.size) throw new Error("sandbox_reconcile_while_active");
    return reconcileSandboxResources(this.options.db, this.#installationId, this.configured);
  }

  run(req: SandboxJobRequest): Promise<SandboxReceipt> {
    if (this.#closed) return Promise.resolve({ jobId: "", state: "CANCELLED", reason: "sandbox_cancelled" });
    const registered = this.#templates.get(req.templateId);
    if (!registered || !this.options.managedAcquisition) {
      return Promise.resolve({ jobId: "", state: "FAILED", reason: "sandbox_managed_acquisition_disabled_or_template_missing" });
    }
    const { plan, digest, oracle } = registered;
    const logicalKey = sha256Hex(canonicalJson([req.runtimeEpoch, req.workerTaskId, req.callId, digest]));
    // Persist the fixture namespace so crash recovery reconstructs the same Docker names.
    const jobId = (this.options.fixture ? "job_test_" : "job_") + logicalKey;
    if (plan.principalId !== req.principalId || plan.scopeId !== req.scopeId) {
      return Promise.resolve({ jobId: "", state: "FAILED", reason: "sandbox_template_access_denied" });
    }
    const active = this.#active.get(jobId);
    if (active) return active.job;
    const controller = new AbortController();
    const signal = AbortSignal.any([req.signal, controller.signal]);
    const job = this.#run(req, signal, jobId, logicalKey, plan, digest, oracle)
      .finally(() => this.#active.delete(jobId));
    this.#active.set(jobId, { job, controller });
    return job;
  }

  fenceWorker(runtimeEpoch: string, workerTaskId: string, now: number): void {
    this.options.db.prepare(`
      UPDATE sandbox_jobs SET cancelled_at = ?, updated_at = ?
       WHERE runtime_epoch = ? AND worker_task_id = ? AND cancelled_at IS NULL
    `).run(now, now, runtimeEpoch, workerTaskId);
  }

  async close(): Promise<void> {
    this.#closed = true;
    for (const { controller } of this.#active.values()) controller.abort();
    await Promise.allSettled([...this.#active.values()].map((entry) => entry.job));
  }

  async #run(
    req: SandboxJobRequest, signal: AbortSignal, jobId: string, logicalKey: string,
    plan: SandboxTemplate, planDigest: string, oracle: ReturnType<typeof bindJobOracle>,
  ): Promise<SandboxReceipt> {
    const db = this.options.db;
    const checkAuthorization = () => {
      if (signal.aborted) throw new Error("sandbox_cancelled");
      if (getActiveEpoch(db)?.runtime_epoch !== req.runtimeEpoch ||
          !hasActiveScopeAccess(db, req.scopeId, req.principalId) || !req.isAuthorized()) {
        throw new Error("sandbox_cancelled");
      }
      if (db.prepare("SELECT 1 FROM sandbox_jobs WHERE job_id = ? AND cancelled_at IS NOT NULL LIMIT 1").get(jobId)) {
        throw new Error("sandbox_cancelled");
      }
    };
    let scratch: string | undefined;
    try {
      checkAuthorization();
      const existing = db.prepare(`
        SELECT phase, state, cleanup_state, evidence_json FROM sandbox_jobs WHERE job_id = ?
         ORDER BY CASE phase WHEN 'execution' THEN 0 ELSE 1 END LIMIT 1
      `).get(jobId) as { phase: SandboxPhase; state: string; cleanup_state: string; evidence_json: string | null } | undefined;
      if (existing) {
        if (existing.phase === "execution" && existing.cleanup_state === "CLEANED" && existing.evidence_json) {
          return JSON.parse(existing.evidence_json) as SandboxReceipt;
        }
        return { jobId, state: existing.cleanup_state === "CLEANED" ? "FAILED" : "PENDING_RECONCILE",
          reason: "sandbox_prior_attempt_requires_reconciliation" };
      }
      const images = await Promise.all([plan.acquisitionImageId, plan.executionImageId, plan.exporterImageId]
        .map((approvedImageId) => verifyApprovedSandboxImageDigestAsync({ approvedImageId })));
      if (images.some((image) => !image.ok)) throw new Error("sandbox_approved_image_unavailable");
      const engine = await dockerIdentity();
      mkdirSync(this.#scratchRoot, { recursive: true });
      scratch = mkdtempSync(path.join(this.#scratchRoot, "job-"));
      const acquisition = path.join(scratch, "acquisition");
      const execution = path.join(scratch, "execution");
      mkdirSync(acquisition);
      mkdirSync(execution);

      const acquire = await this.#phase(req, jobId, logicalKey, "acquisition", engine, plan.acquisitionImageId,
        planDigest, oracle, sha256Hex(canonicalJson(plan.entries)), null, checkAuthorization,
        async (resources, deadline) => {
          const { result, files } = await acquireSandboxInput({
            resources, entries: plan.entries, directory: acquisition, imageId: plan.acquisitionImageId,
            exporterImageId: plan.exporterImageId, signal, deadline, fixtureNetwork: this.options.fixture?.network,
            prepareFormalEgress: this.options.fixture?.prepareFormalEgress,
          });
          const digest = freezeExecutionInput(execution, jobId, plan.execution, files);
          return { digest, result, files: files.map(({ relPath, sha256, sizeBytes }) => ({ relPath, sha256, sizeBytes })) };
        });
      if (!acquire.value) return acquire.receipt;
      const run = await this.#phase(req, jobId, logicalKey, "execution", engine, plan.executionImageId,
        planDigest, oracle, acquire.value.digest, sha256Hex(canonicalJson(acquire.value)), checkAuthorization,
        (resources, deadline) => executeSandboxInput({
          resources, directory: execution, imageId: plan.executionImageId, exporterImageId: plan.exporterImageId,
          oracle: plan.oracle, signal, deadline, runtimeLimitMs: plan.execution.deadlineMs + 3000,
        }));
      return run.receipt;
    } catch (error) {
      const reason = error instanceof Error && /^sandbox_[a-z_]+$/.test(error.message) ? error.message : "sandbox_infrastructure_error";
      return { jobId, state: reason === "sandbox_cancelled" ? "CANCELLED" : "FAILED", reason };
    } finally {
      // The directory is created by mkdtemp under the fixed job root and contains only host-created snapshots.
      if (scratch) {
        try {
          const absolute = realpathSync(scratch);
          if (path.dirname(absolute) === realpathSync(this.#scratchRoot)) rmSync(absolute, { recursive: true, force: true });
        } catch {
          // Reconciliation can still inspect a mount whose cleanup has not been proven.
        }
      }
    }
  }

  async #phase<T>(
    req: SandboxJobRequest, jobId: string, logicalKey: string, phase: SandboxPhase, engine: string,
    imageId: string, planDigest: string, oracle: ReturnType<typeof bindJobOracle>, inputDigest: string,
    priorDigest: string | null, authorize: () => void,
    perform: (resources: SandboxResources, deadline: number) => Promise<T>,
  ): Promise<{ value?: T; receipt: SandboxReceipt }> {
    const db = this.options.db;
    const deadline = Date.now() + 90_000;
    const planned = stageThreeResources({ installationId: this.#installationId, runtimeEpoch: req.runtimeEpoch, jobId, phase, attempt: 1 });
    authorize();
    db.prepare(`
      INSERT INTO sandbox_jobs (
        job_id, phase, attempt, logical_key, runtime_epoch, worker_task_id, call_id, principal_id, scope_id,
        installation_id, engine_identity, plan_sha256, oracle_sha256, oracle_json, image_id, input_sha256,
        previous_receipt_sha256, resources_json, state, cleanup_state, deadline_at, updated_at
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PREPARED', 'PENDING', ?, ?)
    `).run(jobId, phase, logicalKey + ":" + phase, req.runtimeEpoch, req.workerTaskId, req.callId, req.principalId,
      req.scopeId, this.#installationId, engine, planDigest, oracle.digest, oracle.canonical, imageId,
      inputDigest, priorDigest, JSON.stringify(planned), deadline, Date.now());
    const resources = new SandboxResources(planned, async (actual, role) => {
      db.prepare("UPDATE sandbox_jobs SET docker_ids_json = ?, updated_at = ? WHERE job_id = ? AND phase = ?")
        .run(JSON.stringify(actual), Date.now(), jobId, phase);
      if (role === "worker") await this.options.fixture?.checkpoint?.(phase, "WORKER_CREATED");
    }, () => {
      authorize();
      if (Date.now() >= deadline) throw new Error("sandbox_deadline_exceeded");
    });
    let value: T | undefined;
    let receipt: SandboxReceipt;
    try {
      await this.options.fixture?.checkpoint?.(phase, "PREPARED");
      authorize();
      db.prepare("UPDATE sandbox_jobs SET state = 'RUNNING', updated_at = ? WHERE job_id = ? AND phase = ?")
        .run(Date.now(), jobId, phase);
      await this.options.fixture?.checkpoint?.(phase, "RUNNING");
      value = await perform(resources, deadline);
      authorize();
      const evidence = phase === "execution" ? value as SandboxReceipt["evidence"] : undefined;
      if (evidence && !evidence.ok) {
        receipt = { jobId, state: "FAILED", evidence, reason: "sandbox_host_oracle_rejected" };
      } else {
        receipt = { jobId, state: "COMPLETED", evidence };
      }
    } catch (error) {
      const reason = error instanceof Error && /^sandbox_[a-z_]+$/.test(error.message) ? error.message : "sandbox_infrastructure_error";
      const invalidLog = /^sandbox_(?:stdout_limit|stderr_limit|log_truncated|log_evidence_mismatch)$/.test(reason);
      receipt = { jobId, state: reason === "sandbox_cancelled" ? "CANCELLED" :
        reason === "sandbox_deadline_exceeded" ? "TIMED_OUT" : "FAILED", reason,
        ...(invalidLog ? { outcome: "INFRA_ERROR" } : {}) };
    }
    try {
      await resources.clean();
    } catch {
      receipt = { jobId, state: "PENDING_RECONCILE", reason: "sandbox_cleanup_unconfirmed" };
    }
    if (receipt.state === "COMPLETED") {
      try { authorize(); } catch { receipt = { jobId, state: "CANCELLED", reason: "sandbox_cancelled" }; }
    }
    db.prepare(`
      UPDATE sandbox_jobs SET state = ?, cleanup_state = ?, evidence_json = ?, updated_at = ?
       WHERE job_id = ? AND phase = ?
    `).run(receipt.state, receipt.state === "PENDING_RECONCILE" ? "CONFLICT" : "CLEANED",
      canonicalJson(phase === "acquisition" && receipt.state === "COMPLETED" ? value : {
        jobId, state: receipt.state, ...(receipt.reason ? { reason: receipt.reason } : {}),
        ...(receipt.evidence ? { evidence: receipt.evidence } : {}),
        ...(receipt.outcome ? { outcome: receipt.outcome } : {}),
      }), Date.now(), jobId, phase);
    return { receipt, value: receipt.state === "COMPLETED" ? value : undefined };
  }
}
