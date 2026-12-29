import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, lstatSync, openSync, closeSync, readSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

export interface GovDbPragmas {
  journalMode: string;
  synchronous: number;
  foreignKeys: number;
  busyTimeout: number;
  sqliteVersion: string;
}

// Inspection of a live WAL and the first journal_mode pragma can both
// contend with another process before connection setup has finished.
const busyTimeoutMs = 5000;
const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const schemaDigest = "1e4a934f0dc5f16c0185c4c398c6c0fa15b09ea5e3b1e8d1de8354e23ea10fd6";

function verifySchema(db: DatabaseSync) {
  const rows = db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name").all();
  if (db.prepare("PRAGMA application_id").get()?.application_id !== 0x41475035 ||
      db.prepare("PRAGMA user_version").get()?.user_version !== 5000 ||
      createHash("sha256").update(JSON.stringify(rows)).digest("hex") !== schemaDigest ||
      db.prepare(`SELECT 1 FROM local_receipt_counts c FULL JOIN
        (SELECT project_id,count(*) AS n FROM project_receipts WHERE receipt GLOB 'local/*' GROUP BY project_id) r
        USING(project_id) WHERE n IS NOT total LIMIT 1`).get()) {
    throw new Error("Unsupported governance schema. Use a new directory or the matching build.");
  }
}

// A checkpointed read must not create -wal/-shm in a directory awaiting admission.
export function inspectionPath(file: string) {
  return lstatSync(file + "-wal", { throwIfNoEntry: false })?.size
    ? file : pathToFileURL(file).href + "?immutable=1";
}

export function checkSchema(file: string) {
  const info = lstatSync(file);
  if (!info.isFile() || info.nlink !== 1 || info.size < 100) throw new Error("Invalid governance file.");
  // Reject historical files before SQLite can create a WAL index.
  const fd = openSync(file, "r");
  const header = Buffer.alloc(100);
  try {
    if (readSync(fd, header, 0, 100, 0) !== 100 || header.readUInt32BE(60) !== 5000 ||
        header.readUInt32BE(68) !== 0x41475035) throw new Error("Unsupported governance schema. Use a new directory.");
  } finally { closeSync(fd); }
  const db = new DatabaseSync(inspectionPath(file), { readOnly: true, timeout: busyTimeoutMs });
  try { verifySchema(db); } finally { db.close(); }
}

export function openGovernanceDb(dbPath: string): { db: DatabaseSync; pragmas: GovDbPragmas } {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const fresh = dbPath === ":memory:" || !lstatSync(dbPath, { throwIfNoEntry: false });
  if (!fresh) checkSchema(dbPath);
  else if (dbPath !== ":memory:") {
    if (["-wal", "-shm", "-journal"].some(s => lstatSync(dbPath + s, { throwIfNoEntry: false }))) {
      throw new Error("Orphan governance database sidecar.");
    }
    closeSync(openSync(dbPath, "wx", 0o600));
  }
  const db = new DatabaseSync(dbPath, { timeout: busyTimeoutMs });
  const isMemory = dbPath === ":memory:";
  try {
    const pragmas = configureGovernanceDb(db, isMemory);
    if (fresh) {
      withImmediateTx(db, () => {
        db.exec(schema);
        verifySchema(db);
      });
      if (!isMemory && db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy !== 0) {
        throw new Error("Could not checkpoint initial governance schema.");
      }
    } else verifySchema(db);
    return { db, pragmas };
  } catch (error) {
    db.close();
    throw error;
  }
}

function configureGovernanceDb(db: DatabaseSync, isMemory: boolean): GovDbPragmas {
  if (!isMemory) {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA synchronous = FULL;");
  db.exec("PRAGMA foreign_keys = ON;");

  const journalRow = db.prepare("PRAGMA journal_mode;").get() as { journal_mode: string };
  const syncRow = db.prepare("PRAGMA synchronous;").get() as { synchronous: number };
  const fkRow = db.prepare("PRAGMA foreign_keys;").get() as { foreign_keys: number };
  const busyRow = db.prepare("PRAGMA busy_timeout;").get() as { timeout: number };
  const verRow = db.prepare("SELECT sqlite_version() AS v;").get() as { v: string };

  if (!isMemory && journalRow.journal_mode.toLowerCase() !== "wal") {
    throw new Error(`Governance DB failed WAL check: got ${journalRow.journal_mode}`);
  }
  if (syncRow.synchronous !== 2) {
    throw new Error(`Governance DB failed synchronous=FULL check: got ${syncRow.synchronous}`);
  }
  if (fkRow.foreign_keys !== 1) {
    throw new Error(`Governance DB failed foreign_keys=ON check: got ${fkRow.foreign_keys}`);
  }

  return {
    journalMode: journalRow.journal_mode,
    synchronous: syncRow.synchronous,
    foreignKeys: fkRow.foreign_keys,
    busyTimeout: busyRow.timeout,
    sqliteVersion: verRow.v,
  };
}

export function withImmediateTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore secondary rollback failure
    }
    throw err;
  }
}

export function writeAuditEvent(
  db: DatabaseSync,
  params: {
    entityType: string;
    entityId: string;
    eventKey: string;
    eventType: string;
    occurredAt: number;
    evidenceRef?: string | null;
    deltaMu?: number | null;
    details?: Record<string, unknown> | null;
  },
): boolean {
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO audit_events(
         entity_type, entity_id, event_key, event_type, occurred_at, evidence_ref, delta_mu, details_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      params.entityType,
      params.entityId,
      params.eventKey,
      params.eventType,
      params.occurredAt,
      params.evidenceRef ?? null,
      params.deltaMu ?? null,
      params.details ? JSON.stringify(params.details) : null,
    );
  return Number(res.changes) === 1;
}
