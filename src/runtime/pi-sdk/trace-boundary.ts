import { createHash } from "node:crypto";
import { closeSync, copyFileSync, createReadStream, existsSync, mkdtempSync, openSync, readSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, Harness, type TaskId, type Conversation, type ConversationId, type Cursor } from "@earendil-works/pi-durable";
import { openNodeSqliteDatabase, openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

import { checkGeneration, checkProgram } from "../../governance/generation.ts";

import { inspectionPath } from "../../governance/db.ts";
import { getPairedManifest, verifyPairedTraceManifest, readBackupGovernance } from "../../governance/recovery.ts";

// Reject a different store or SDK schema before opening a migrating SDK connection.
function traceAnchor(file: string) {
  const db = new DatabaseSync(inspectionPath(file), { readOnly: true });
  try {
    if (db.prepare("SELECT version FROM durable_schema WHERE singleton=1").get()?.version !== 3 ||
        db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw new Error("Invalid Durable store.");
    return db.prepare(`SELECT json_extract(record,'$.data.traceIdentity') AS identity,
      json_extract(record,'$.data.runtimeEpoch') AS epoch FROM entries WHERE conversation_id=1
      AND json_extract(record,'$.kind')='aegis.lineage_anchor' ORDER BY id DESC LIMIT 1`).get();
  } finally { db.close(); }
}

export function checkInstalledPair(root: string, forService = false) {
  const generation = checkGeneration(root);
  if (generation === "current") {
    const gov = readBackupGovernance(path.join(root, "aegis-gov.sqlite"), forService);
    const anchor = traceAnchor(path.join(root, "pi-durable.sqlite"));
    if (!anchor || anchor.identity !== gov.trace_identity || anchor.epoch !== gov.runtime_epoch) {
      throw new Error("Inconsistent installation lineage. Restore a verified pair in a new directory.");
    }
  }
  return generation;
}

export async function checkpointPairedBackupTrace(tracePath: string): Promise<void> {
  if (path.basename(tracePath) !== "pi-durable.sqlite" || checkInstalledPair(path.dirname(tracePath)) !== "current") {
    throw new Error("Cannot checkpoint an unverified database generation.");
  }
  if (!existsSync(tracePath + "-wal")) return;
  // The SDK's database facade opens a connection without running storage migrations.
  const database = await openNodeSqliteDatabase(tracePath, { busyTimeoutMs: 0 });
  try {
    const result = await database.get<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)");
    if (result?.busy !== 0) throw new Error("Paired backup requires checkpointed databases.");
  } finally {
    await database.close();
  }
}

export async function inspectTracePair(harness: Harness, govDb: DatabaseSync, tracePath: string,
  knownTaskConversation?: Map<number, number>) {
  const manifest = getPairedManifest(govDb);
  if (!manifest) throw new Error("Missing paired manifest.");
  // Observe trace lineage anchor & known conversations/tasks strictly read-only with FULL cursor pagination!
  const anchorConv = await harness.conversation(1 as ConversationId, BACKGROUND_CONTEXT);
  let anchorFoundIdentity: string | null = null;
  let currentWatermark = 0;
  if (anchorConv) {
    const rootScan = await scanAllConversationEntries(anchorConv);
    currentWatermark += rootScan.totalCount;
    anchorFoundIdentity = rootScan.anchorTraceIdentity;
  }

  // Also scan all known conversations & known Pi tasks from governance DB with full pagination
  const knownConvRows = govDb
    .prepare("SELECT conversation_id FROM conversation_scopes WHERE runtime_epoch = ?")
    .all(manifest.runtime_epoch) as Array<{ conversation_id: string }>;
  const missingKnownConversationIds: number[] = [];
  for (const r of knownConvRows) {
    const cid = Number(r.conversation_id);
    if (!Number.isFinite(cid)) continue;
    const c = await harness.conversation(cid as ConversationId, BACKGROUND_CONTEXT);
    if (!c) {
      missingKnownConversationIds.push(cid);
    } else {
      const scan = await scanAllConversationEntries(c);
      currentWatermark += scan.totalCount;
    }
  }

  const knownTaskIds = JSON.parse(manifest.known_pi_task_ids_json) as number[];
  const missingKnownTaskIds: number[] = [];
  for (const tid of knownTaskIds) {
    const rec = await harness.getTask(tid as TaskId, BACKGROUND_CONTEXT);
    if (!rec) {
      missingKnownTaskIds.push(tid);
    } else {
      currentWatermark += 1;
      knownTaskConversation?.set(rec.id, rec.conversationId);
    }
  }

  const pairedCheck = verifyPairedTraceManifest(govDb, {
    changeCounter: readTraceChangeCounter(tracePath),
    anchorPresent: anchorFoundIdentity !== null,
    anchorTraceIdentityFound: anchorFoundIdentity,
    currentWatermark,
    missingKnownTaskIds,
    missingKnownConversationIds,
  });

  return { pairedCheck, anchorFoundIdentity, currentWatermark };
}

export async function inspectPairedBackupTraceIdentity(tracePath: string, expectedDigest: string): Promise<string | null> {
  const scratch = mkdtempSync(path.join(tmpdir(), "aegis-trace-verification-"));
  const copiedTrace = path.join(scratch, "pi-durable.sqlite");
  let storage: Awaited<ReturnType<typeof openNodeSqliteStorage>> | undefined;
  let observer: Harness | undefined;
  try {
    copyFileSync(tracePath, copiedTrace);
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(copiedTrace)) digest.update(chunk);
    if (digest.digest("hex") !== expectedDigest) throw new Error("Paired trace changed during inspection.");
    checkProgram();
    const anchor = traceAnchor(copiedTrace);
    if (!anchor) throw new Error("Missing trace identity.");
    storage = await openNodeSqliteStorage(copiedTrace);
    observer = await Harness.open(storage, { readOnly: true, models: createModels(), registry: createRegistry() }, BACKGROUND_CONTEXT);
    const file = path.join(path.dirname(tracePath), "aegis-gov.sqlite");
    const gov = new DatabaseSync(inspectionPath(file), { readOnly: true });
    try {
      const { pairedCheck, anchorFoundIdentity } = await inspectTracePair(observer, gov, copiedTrace);
      if (!pairedCheck.ok || anchor.epoch !== getPairedManifest(gov)?.runtime_epoch) {
        throw new Error("Backup trace identity or watermark mismatch.");
      }
      return anchorFoundIdentity;
    } finally { gov.close(); }
  } finally {
    try {
      if (observer) await observer.close(BACKGROUND_CONTEXT);
      else await storage?.close(BACKGROUND_CONTEXT);
    } finally {
      for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(copiedTrace + suffix, { force: true });
      rmdirSync(scratch);
    }
  }
}

/** Read every committed page, including the lineage anchor when present. */
export async function scanAllConversationEntries(conv: Conversation): Promise<{
  totalCount: number;
  anchorTraceIdentity: string | null;
}> {
  let cursor: Cursor | undefined = undefined;
  let totalCount = 0;
  let anchorTraceIdentity: string | null = null;
  for (;;) {
    const page = await conv.entries({ order: "ascending" }, 200, cursor, BACKGROUND_CONTEXT);
    totalCount += page.items.length;
    for (const e of page.items) {
      if (e.kind === "aegis.lineage_anchor" && e.data && typeof e.data === "object") {
        const d = e.data as Record<string, unknown>;
        if (typeof d["traceIdentity"] === "string") {
          anchorTraceIdentity = d["traceIdentity"];
        }
      }
    }
    if (!page.next || page.items.length === 0) break;
    cursor = page.next;
  }
  return { totalCount, anchorTraceIdentity };
}

/**
 * Reads SQLite header file-change-counter (bytes 24..27, big-endian uint32)
 * strictly read-only without opening a write connection on Pi's trace DB.
 */
export function readTraceChangeCounter(filePath: string): number {
  if (!existsSync(filePath)) return 0;
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(32);
    const bytesRead = readSync(fd, buf, 0, 32, 0);
    if (bytesRead < 28) return 0;
    return buf.readUInt32BE(24);
  } finally {
    closeSync(fd);
  }
}

/** Read timings only after confirming the trace belongs to the governance epoch. */
export function readTraceToolTiming(
  tracePath: string, traceIdentity: string, conversationId: SQLInputValue, first: number, last: SQLInputValue,
) {
  const pi = new DatabaseSync(inspectionPath(tracePath), { readOnly: true });
  try {
    if (!pi.prepare(`SELECT 1 FROM entries
      WHERE json_extract(record, '$.data.traceIdentity') = ?
        AND json_extract(record, '$.kind') = 'aegis.lineage_anchor' LIMIT 1`).get(traceIdentity)) return null;
    return pi.prepare(`SELECT json_extract(record, '$.model[0].timestamp') AS ended_at,
        json_extract(record, '$.model[0].durationMs') AS duration_ms
      FROM entries WHERE conversation_id = ? AND id >= ? AND id <= ?
        AND json_extract(record, '$.kind') = 'pi.tool-result'`).all(conversationId, first, last);
  } finally {
    pi.close();
  }
}
