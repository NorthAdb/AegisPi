import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, constants, readdirSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildIdentity, checkGeneration, checkProgram, generationLock, recordGeneration } from "./generation.ts";
import { acquireDataDirLock } from "./lock.ts";
import { mintId } from "./canonical.ts";
import { checkSchema, inspectionPath, openGovernanceDb, withImmediateTx, writeAuditEvent } from "./db.ts";

export interface RuntimeEpochRow {
  runtime_epoch: string;
  trace_identity: string;
  status: "ACTIVE" | "RETIRED";
  created_at: number;
  retired_at: number | null;
  retire_reason: string | null;
}

export interface PairedManifestRow {
  singleton_id: number;
  runtime_epoch: string;
  trace_identity: string;
  anchor_conversation_id: string;
  last_trace_watermark: number;
  last_change_counter: number;
  known_pi_task_ids_json: string;
  updated_at: number;
}

export function getActiveEpoch(db: DatabaseSync): RuntimeEpochRow | null {
  const row = db
    .prepare("SELECT * FROM runtime_epochs WHERE status = 'ACTIVE' LIMIT 1")
    .get() as RuntimeEpochRow | undefined;
  return row ?? null;
}

export function getPairedManifest(db: DatabaseSync): PairedManifestRow | null {
  const row = db
    .prepare("SELECT * FROM paired_manifest WHERE singleton_id = 1")
    .get() as PairedManifestRow | undefined;
  return row ?? null;
}

export function ensureActiveEpochAndManifest(
  db: DatabaseSync,
  now: number,
): { epoch: RuntimeEpochRow; manifest: PairedManifestRow; newlyCreated: boolean } {
  return withImmediateTx(db, () => {
    const existingEpoch = getActiveEpoch(db);
    const existingManifest = getPairedManifest(db);
    if (existingEpoch && existingManifest) {
      return { epoch: existingEpoch, manifest: existingManifest, newlyCreated: false };
    }

    const runtimeEpoch = mintId("ep");
    const traceIdentity = mintId("tr");
    const anchorConversationId = `aegis-lineage:${traceIdentity}`;

    db.prepare(
      `INSERT INTO runtime_epochs(runtime_epoch, trace_identity, status, created_at)
       VALUES (?, ?, 'ACTIVE', ?)`,
    ).run(runtimeEpoch, traceIdentity, now);

    db.prepare(
      `INSERT INTO paired_manifest(
         singleton_id, runtime_epoch, trace_identity, anchor_conversation_id,
         last_trace_watermark, last_change_counter, known_pi_task_ids_json, updated_at
       ) VALUES (1, ?, ?, ?, 0, 0, '[]', ?)`,
    ).run(runtimeEpoch, traceIdentity, anchorConversationId, now);

    writeAuditEvent(db, {
      entityType: "runtime_epoch",
      entityId: runtimeEpoch,
      eventKey: `epoch_init:${runtimeEpoch}`,
      eventType: "runtime_epoch_initialized",
      occurredAt: now,
      details: { traceIdentity, anchorConversationId },
    });

    return {
      epoch: getActiveEpoch(db)!,
      manifest: getPairedManifest(db)!,
      newlyCreated: true,
    };
  });
}

export interface PairedTraceObservation {
  changeCounter: number;
  anchorPresent: boolean;
  anchorTraceIdentityFound: string | null;
  currentWatermark: number;
  missingKnownTaskIds: number[];
  missingKnownConversationIds: number[];
}

export type PairedCheckResult =
  | { ok: true; observedChangeCounter: number }
  | { ok: false; code: string; message: string; details: Record<string, unknown> };

/**
 * Verifies that Pi's trace DB matches aegis-gov.sqlite's paired manifest.
 * Detects BOTH trace DB replacement (missing or mismatched lineage anchor)
 * AND trace DB rollback to an older snapshot of the same runtime_epoch
 * (regressed watermark, missing previously observed task/conversation, or regressed SQLite change counter).
 */
export function verifyPairedTraceManifest(
  db: DatabaseSync,
  obs: PairedTraceObservation,
): PairedCheckResult {
  const manifest = getPairedManifest(db);
  if (!manifest) {
    return {
      ok: false,
      code: "manifest_missing",
      message: "paired_manifest row missing in governance DB",
      details: {},
    };
  }

  const observedChangeCounter = obs.changeCounter;

  // Freshly initialized manifest (watermark=0 and never anchored yet) skips regression checks.
  const wasAnchored = manifest.last_trace_watermark > 0 || manifest.last_change_counter > 0;
  if (!wasAnchored) {
    return { ok: true, observedChangeCounter };
  }

  if (!obs.anchorPresent || obs.anchorTraceIdentityFound !== manifest.trace_identity) {
    return {
      ok: false,
      code: "trace_replaced_or_anchor_mismatch",
      message: `Trace DB lineage mismatch: expected trace_identity=${manifest.trace_identity}, observed=${String(obs.anchorTraceIdentityFound)}`,
      details: {
        expectedTraceIdentity: manifest.trace_identity,
        observedTraceIdentity: obs.anchorTraceIdentityFound,
        anchorPresent: obs.anchorPresent,
      },
    };
  }

  if (obs.missingKnownConversationIds.length > 0) {
    return {
      ok: false,
      code: "trace_rollback_missing_conversations",
      message: `Trace DB rolled back: previously committed conversations missing: ${obs.missingKnownConversationIds.join(",")}`,
      details: { missingKnownConversationIds: obs.missingKnownConversationIds },
    };
  }

  if (obs.missingKnownTaskIds.length > 0) {
    return {
      ok: false,
      code: "trace_rollback_missing_tasks",
      message: `Trace DB rolled back: previously committed tasks missing: ${obs.missingKnownTaskIds.join(",")}`,
      details: { missingKnownTaskIds: obs.missingKnownTaskIds },
    };
  }

  if (obs.currentWatermark < manifest.last_trace_watermark) {
    return {
      ok: false,
      code: "trace_rollback_watermark_regressed",
      message: `Trace watermark regressed from ${manifest.last_trace_watermark} to ${obs.currentWatermark}`,
      details: {
        expectedMinWatermark: manifest.last_trace_watermark,
        observedWatermark: obs.currentWatermark,
      },
    };
  }

  if (
    observedChangeCounter > 0 &&
    manifest.last_change_counter > 0 &&
    observedChangeCounter < manifest.last_change_counter
  ) {
    return {
      ok: false,
      code: "trace_rollback_change_counter_regressed",
      message: `Trace SQLite change counter regressed from ${manifest.last_change_counter} to ${observedChangeCounter}`,
      details: {
        expectedMinChangeCounter: manifest.last_change_counter,
        observedChangeCounter,
      },
    };
  }

  return { ok: true, observedChangeCounter };
}

/**
 * Monotonically advances the paired manifest watermark & known Pi task IDs.
 */
export function advancePairedManifest(
  db: DatabaseSync,
  params: {
    changeCounter: number;
    watermark: number;
    knownTaskIds?: number[];
    now: number;
  },
): PairedManifestRow {
  const changeCounter = params.changeCounter;
  return withImmediateTx(db, () => {
    const manifest = getPairedManifest(db);
    if (!manifest) {
      throw new Error("paired_manifest not initialized");
    }
    const existingIds = new Set<number>(JSON.parse(manifest.known_pi_task_ids_json) as number[]);
    for (const id of params.knownTaskIds ?? []) {
      existingIds.add(id);
    }
    const nextWatermark = Math.max(manifest.last_trace_watermark, params.watermark);
    const nextChangeCounter = Math.max(manifest.last_change_counter, changeCounter);
    const mergedJson = JSON.stringify([...existingIds].sort((a, b) => a - b));

    db.prepare(
      `UPDATE paired_manifest
          SET last_trace_watermark = ?,
              last_change_counter = ?,
              known_pi_task_ids_json = ?,
              updated_at = ?
        WHERE singleton_id = 1`,
    ).run(nextWatermark, nextChangeCounter, mergedJson, params.now);

    return getPairedManifest(db)!;
  });
}

/**
 * Retires the active runtime epoch after trace DB replacement/rollback detection.
 * Isolates all unclaimed READY effects and PENDING outbox rows of the old epoch,
 * preserves all HELD/CHARGED_BOUND/SETTLED budget reservations and UNKNOWN effects
 * for audit, and rotates to a brand new ACTIVE runtime_epoch.
 */
export function isolateAndRotateEpoch(
  db: DatabaseSync,
  params: {
    reason: string;
    now: number;
  },
): {
  retiredEpoch: string;
  newEpoch: RuntimeEpochRow;
  newManifest: PairedManifestRow;
  quarantinedReadyEffectIds: string[];
  isolatedOutboxIds: string[];
  preservedHeldReservationIds: string[];
} {
  return withImmediateTx(db, () => {
    const oldEpoch = getActiveEpoch(db);
    if (!oldEpoch) {
      throw new Error("No active runtime_epoch to rotate");
    }

    const readyEffects = db
      .prepare(
        `SELECT e.effect_id FROM effects e
           JOIN approvals a ON a.approval_id = e.approval_id
           JOIN proposals p ON p.proposal_id = a.proposal_id
          WHERE p.runtime_epoch = ? AND e.state = 'READY'`,
      )
      .all(oldEpoch.runtime_epoch) as Array<{ effect_id: string }>;

    const quarantinedReadyEffectIds: string[] = [];
    for (const r of readyEffects) {
      const ch = db
        .prepare("UPDATE effects SET state = 'QUARANTINED', reason = ? WHERE effect_id = ? AND state = 'READY'")
        .run(`epoch_retired:${params.reason}`, r.effect_id);
      if (Number(ch.changes) === 1) {
        quarantinedReadyEffectIds.push(r.effect_id);
        writeAuditEvent(db, {
          entityType: "effect",
          entityId: r.effect_id,
          eventKey: `quarantine:epoch_retire:${oldEpoch.runtime_epoch}`,
          eventType: "effect_quarantined",
          occurredAt: params.now,
          details: { reason: params.reason, retiredEpoch: oldEpoch.runtime_epoch },
        });
      }
    }

    const pendingOutbox = db
      .prepare(
        `SELECT o.approval_id FROM signal_outbox o
           JOIN approvals a ON a.approval_id = o.approval_id
           JOIN proposals p ON p.proposal_id = a.proposal_id
          WHERE p.runtime_epoch = ? AND o.state = 'PENDING'`,
      )
      .all(oldEpoch.runtime_epoch) as Array<{ approval_id: string }>;

    const isolatedOutboxIds: string[] = [];
    for (const o of pendingOutbox) {
      const ch = db
        .prepare("UPDATE signal_outbox SET state = 'ISOLATED', reason = ?, updated_at = ? WHERE approval_id = ? AND state = 'PENDING'")
        .run(`epoch_retired:${params.reason}`, params.now, o.approval_id);
      if (Number(ch.changes) === 1) {
        isolatedOutboxIds.push(o.approval_id);
      }
    }

    // Mark any unconfirmed REGISTERED chat commands of the retired epoch as PENDING_RECONCILE
    db.prepare(
      `UPDATE chat_commands
          SET status = 'PENDING_RECONCILE', reason = ?, updated_at = ?
        WHERE runtime_epoch = ? AND status = 'REGISTERED'`,
    ).run(`epoch_retired:${params.reason}`, params.now, oldEpoch.runtime_epoch);

    // Preserve all HELD budget reservations untouched (audit + conservative bound path)
    const heldRows = db
      .prepare("SELECT request_id FROM budget_reservations WHERE runtime_epoch = ? AND state = 'HELD'")
      .all(oldEpoch.runtime_epoch) as Array<{ request_id: string }>;
    const preservedHeldReservationIds = heldRows.map((r) => r.request_id);

    db.prepare(
      "UPDATE runtime_epochs SET status = 'RETIRED', retired_at = ?, retire_reason = ? WHERE runtime_epoch = ? AND status = 'ACTIVE'",
    ).run(params.now, params.reason, oldEpoch.runtime_epoch);

    const newEpochId = mintId("ep");
    const newTraceIdentity = mintId("tr");
    const newAnchorId = `aegis-lineage:${newTraceIdentity}`;

    db.prepare(
      `INSERT INTO runtime_epochs(runtime_epoch, trace_identity, status, created_at)
       VALUES (?, ?, 'ACTIVE', ?)`,
    ).run(newEpochId, newTraceIdentity, params.now);

    db.prepare(
      `UPDATE paired_manifest
          SET runtime_epoch = ?,
              trace_identity = ?,
              anchor_conversation_id = ?,
              last_trace_watermark = 0,
              last_change_counter = 0,
              known_pi_task_ids_json = '[]',
              updated_at = ?
        WHERE singleton_id = 1`,
    ).run(newEpochId, newTraceIdentity, newAnchorId, params.now);

    writeAuditEvent(db, {
      entityType: "runtime_epoch",
      entityId: newEpochId,
      eventKey: `epoch_rotate:${oldEpoch.runtime_epoch}->${newEpochId}`,
      eventType: "runtime_epoch_rotated",
      occurredAt: params.now,
      details: {
        retiredEpoch: oldEpoch.runtime_epoch,
        newEpoch: newEpochId,
        reason: params.reason,
        quarantinedReadyEffectIds,
        isolatedOutboxIds,
        preservedHeldReservationIds,
      },
    });

    return {
      retiredEpoch: oldEpoch.runtime_epoch,
      newEpoch: getActiveEpoch(db)!,
      newManifest: getPairedManifest(db)!,
      quarantinedReadyEffectIds,
      isolatedOutboxIds,
      preservedHeldReservationIds,
    };
  });
}

const GOVERNANCE_BACKUP_FILE = "aegis-gov.sqlite";
const TRACE_BACKUP_FILE = "pi-durable.sqlite";
const BACKUP_MANIFEST_FILE = "paired-backup-manifest.json";

export interface PairedBackupManifest {
  version: 3;
  sdk_lock: string;
  build_identity: string;
  created_at: number;
  runtime_epoch: string;
  trace_identity: string;
  governance_watermark: number;
  governance_sha256: string;
  trace_sha256: string;
}

type InspectTraceIdentity = (traceFilePath: string, expectedDigest: string) => Promise<string | null>;

function hasPendingWal(file: string): boolean {
  return (statSync(`${file}-wal`, { throwIfNoEntry: false })?.size ?? 0) > 0;
}

async function hashBackupFile(file: string): Promise<string> {
  if (hasPendingWal(file)) throw new Error("Paired backup requires checkpointed databases.");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export function readBackupGovernance(file: string, forService = false) {
  const db = new DatabaseSync(inspectionPath(file), { readOnly: true });
  try {
    const integrity = db.prepare("PRAGMA quick_check").get() as { quick_check: string };
    if (integrity.quick_check !== "ok") throw new Error("Governance backup integrity check failed.");
    const epoch = getActiveEpoch(db);
    const pair = getPairedManifest(db);
    if (!epoch || !pair || epoch.runtime_epoch !== pair.runtime_epoch || epoch.trace_identity !== pair.trace_identity) {
      throw new Error("Governance backup has inconsistent lineage.");
    }
    if (forService && db.prepare("SELECT 1 FROM audit_events WHERE event_type='snapshot_restricted' LIMIT 1").get()) {
      throw new Error("NEEDS_ATTENTION: snapshot_restricted. Reconcile offline before using this snapshot.");
    }
    const { watermark } = db.prepare("SELECT coalesce(max(seq), 0) AS watermark FROM audit_events").get() as { watermark: number };
    return { runtime_epoch: epoch.runtime_epoch, trace_identity: epoch.trace_identity, governance_watermark: watermark };
  } finally {
    db.close();
  }
}

export async function verifyPairedBackupManifest(
  directory: string,
  inspectTraceIdentity: InspectTraceIdentity,
): Promise<PairedBackupManifest> {
  checkProgram();
  if (!lstatSync(directory).isDirectory() || readdirSync(directory).length !== 3) throw new Error("Invalid backup directory.");
  for (const name of [BACKUP_MANIFEST_FILE, GOVERNANCE_BACKUP_FILE, TRACE_BACKUP_FILE]) {
    const file = lstatSync(path.join(directory, name));
    if (!file.isFile() || file.nlink !== 1) throw new Error("Invalid backup file.");
  }
  const manifestPath = path.join(directory, BACKUP_MANIFEST_FILE);
  if (statSync(manifestPath).size > 8192) throw new Error("Invalid paired backup manifest size.");
  const bytes = readFileSync(manifestPath);
  const manifest = JSON.parse(bytes.toString()) as PairedBackupManifest;
  if (manifest.version !== 3 || manifest.sdk_lock !== generationLock || manifest.build_identity !== buildIdentity()) {
    throw new Error("Paired backup generation or verified manifest digest mismatch.");
  }
  const govPath = path.join(directory, GOVERNANCE_BACKUP_FILE);
  const tracePath = path.join(directory, TRACE_BACKUP_FILE);
  if (!Number.isSafeInteger(manifest.created_at) || manifest.created_at <= 0 ||
      await hashBackupFile(govPath) !== manifest.governance_sha256 ||
      await hashBackupFile(tracePath) !== manifest.trace_sha256) {
    throw new Error("Paired backup manifest or file digest mismatch.");
  }
  checkSchema(govPath);
  const gov = readBackupGovernance(govPath);
  if (gov.runtime_epoch !== manifest.runtime_epoch ||
      gov.trace_identity !== manifest.trace_identity ||
      gov.governance_watermark !== manifest.governance_watermark ||
      await inspectTraceIdentity(tracePath, manifest.trace_sha256) !== manifest.trace_identity) {
    throw new Error("Paired backup epoch, identity or watermark mismatch.");
  }
  return manifest;
}

export async function createPairedBackupSnapshot(
  dataDir: string,
  directory: string,
  inspectTraceIdentity: InspectTraceIdentity,
  checkpointTrace: (file: string) => Promise<void>,
): Promise<PairedBackupManifest> {
  if (checkGeneration(dataDir) !== "current") throw new Error("No current pair to back up.");
  const lock = await acquireDataDirLock(dataDir);
  try {
    if (checkGeneration(lock.dataDir) !== "current") throw new Error("No current pair to back up.");
    const govSource = path.join(lock.dataDir, GOVERNANCE_BACKUP_FILE);
    const traceSource = path.join(lock.dataDir, TRACE_BACKUP_FILE);
    for (const source of [govSource, traceSource]) {
      if (!lstatSync(source).isFile()) throw new Error("Backup requires regular database files.");
    }
    await checkpointTrace(traceSource);
    if (hasPendingWal(govSource)) {
      const db = new DatabaseSync(govSource);
      try {
        db.exec("PRAGMA synchronous=FULL");
        const result = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
        if (result?.busy !== 0) throw new Error("Paired backup requires checkpointed databases.");
      } finally {
        db.close();
      }
    }
    const governance_sha256 = await hashBackupFile(govSource);
    const trace_sha256 = await hashBackupFile(traceSource);
    mkdirSync(path.dirname(directory), { recursive: true });
    mkdirSync(directory, { mode: 0o700 });
    const govPath = path.join(directory, GOVERNANCE_BACKUP_FILE);
    const tracePath = path.join(directory, TRACE_BACKUP_FILE);
    copyFileSync(govSource, govPath);
    copyFileSync(traceSource, tracePath);
    const gov = readBackupGovernance(govPath);
    if (await hashBackupFile(govPath) !== governance_sha256 ||
        await hashBackupFile(tracePath) !== trace_sha256 ||
        await inspectTraceIdentity(tracePath, trace_sha256) !== gov.trace_identity) {
      throw new Error("Source databases changed or their lineage disagrees.");
    }
    const manifest: PairedBackupManifest = {
      version: 3, build_identity: buildIdentity(), sdk_lock: generationLock, created_at: Date.now(), ...gov, governance_sha256, trace_sha256,
    };
    writeFileSync(path.join(directory, BACKUP_MANIFEST_FILE), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
    return manifest;
  } finally {
    await lock.release();
  }
}

// The backup cannot attest to subsequent revocations, charges or dispatches.
function restrictSnapshot(file: string) {
  const { db } = openGovernanceDb(file);
  try {
    const now = Date.now();
    const reconfirm = withImmediateTx(db, () => {
      const reset = db.prepare("UPDATE continuity_grants SET revoked_at=? WHERE revoked_at IS NULL").run(now);
      for (const table of ["sessions", "model_disclosure_grants", "source_read_grants", "approval_rules"]) {
        db.prepare(`UPDATE ${table} SET revoked_at=? WHERE revoked_at IS NULL`).run(now);
      }
      db.prepare("UPDATE directory_bindings SET detached_at=?,generation=generation+1 WHERE detached_at IS NULL").run(now);
      db.exec(`UPDATE vault_recovery SET blocked=1;
        UPDATE vault_policy SET binding=NULL,revision=hex(randomblob(16));
        UPDATE effects SET state='QUARANTINED',reason='snapshot_restore' WHERE state='READY';
        UPDATE effects SET state='UNKNOWN',reason='snapshot_restore' WHERE state='SUBMITTING';`);
      for (const table of ["signal_outbox", "decision_signal_outbox"]) {
        db.prepare(`UPDATE ${table} SET state='ISOLATED',reason='snapshot_restore',updated_at=? WHERE state='PENDING'`).run(now);
      }
      writeAuditEvent(db, { entityType: "installation", entityId: "restore", eventKey: mintId("restore"),
        eventType: "snapshot_restricted", occurredAt: now, details: { reconfirm: Number(reset.changes) } });
      return Number(reset.changes);
    });
    if (db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy !== 0) throw new Error("Restore checkpoint failed.");
    return reconfirm;
  } finally { db.close(); }
}

export async function restorePairedBackupSnapshot(
  dataDir: string,
  directory: string,
  inspectTraceIdentity: InspectTraceIdentity,
) {
  function requireEmpty(root: string) {
    if (checkGeneration(root) !== "empty") throw new Error("Restore requires a separate empty directory.");
  }
  requireEmpty(dataDir);
  const manifest = await verifyPairedBackupManifest(directory, inspectTraceIdentity);
  const lock = await acquireDataDirLock(dataDir);
  try {
    requireEmpty(lock.dataDir);
    const pending = path.join(lock.dataDir, ".paired-restore-pending");
    writeFileSync(pending, JSON.stringify(manifest), { flag: "wx", flush: true });
    // Any interruption leaves an ineligible target. Never move or overwrite an existing pair.
    const staging = mkdtempSync(path.join(lock.dataDir, ".restore-"));
    for (const [name, digest] of [[GOVERNANCE_BACKUP_FILE, manifest.governance_sha256],
      [TRACE_BACKUP_FILE, manifest.trace_sha256]] as const) {
      const staged = path.join(staging, name);
      copyFileSync(path.join(directory, name), staged, constants.COPYFILE_EXCL);
      if (await hashBackupFile(staged) !== digest) throw new Error("Snapshot changed during restore.");
    }
    const reconfirmContinuity = restrictSnapshot(path.join(staging, GOVERNANCE_BACKUP_FILE));
    for (const name of [GOVERNANCE_BACKUP_FILE, TRACE_BACKUP_FILE]) {
      copyFileSync(path.join(staging, name), path.join(lock.dataDir, name), constants.COPYFILE_EXCL);
      unlinkSync(path.join(staging, name));
    }
    rmdirSync(staging);
    recordGeneration(lock.dataDir);
    unlinkSync(pending);
    return { manifest, reconfirmContinuity, scheduling: "restricted" };
  } finally { await lock.release(); }
}
