import { createHash } from "node:crypto";
import { closeSync, copyFileSync, createReadStream, existsSync, mkdtempSync, openSync, readSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, Harness, type Conversation, type ConversationId, type Cursor } from "@earendil-works/pi-durable";
import { openNodeSqliteDatabase, openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

import { checkGeneration, checkProgram } from "../../governance/generation.ts";

export async function checkpointPairedBackupTrace(tracePath: string): Promise<void> {
  if (path.basename(tracePath) !== "pi-durable.sqlite" || checkGeneration(path.dirname(tracePath)) !== "current") {
    throw new Error("Cannot checkpoint an unverified database generation.");
  }
  // The SDK's database facade opens a connection without running storage migrations.
  const database = await openNodeSqliteDatabase(tracePath, { busyTimeoutMs: 0 });
  try {
    const result = await database.get<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)");
    if (result?.busy !== 0) throw new Error("Paired backup requires checkpointed databases.");
  } finally {
    await database.close();
  }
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
    storage = await openNodeSqliteStorage(copiedTrace);
    observer = await Harness.open(storage, { readOnly: true, models: createModels(), registry: createRegistry() }, BACKGROUND_CONTEXT);
    const root = await observer.conversation(1 as ConversationId, BACKGROUND_CONTEXT);
    return root ? (await scanAllConversationEntries(root)).anchorTraceIdentity : null;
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
  const pi = new DatabaseSync(tracePath, { readOnly: true });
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
