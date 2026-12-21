import { hasProductionConversation } from "../../governance/conversation-authority.ts";
import type { DatabaseSync } from "node:sqlite";
import { mintId, sha256Hex } from "../../governance/canonical.ts";
import { hasActiveScopeAccess } from "../../governance/access.ts";
import { memoryQuery } from "./tokenizer.ts";
import { withImmediateTx, writeAuditEvent } from "../../governance/db.ts";
import { checkSourceReadAuthorized, invalidateDreamingReferences, memoryDerivationIsCurrent, requiresStoredMemorySources } from "../../governance/policy.ts";
import { quarantinedReasons, scanMemoryText } from "../../governance/scanner.ts";

export interface MemoryNoteRow {
  note_id: string;
  principal_id: string;
  scope_id: string;
  domain: string;
  tier: "L0" | "L1" | "L2";
  title: string;
  body: string;
  version: number;
  content_digest: string;
  expires_at: number | null;
  deleted_at: number | null;
  quarantined: number;
  quarantine_reasons_json: string;
  created_at: number;
  updated_at: number | null;
  recall_count: number;
  last_recalled_at: number | null;
  archived_at: number | null;
}

export interface UpsertMemoryNoteResult {
  note: MemoryNoteRow;
  quarantined: boolean;
  quarantineReasons: string[];
  duplicate?: true;
}

interface MemoryNoteWrite {
  noteId: string;
  principalId: string;
  scopeId: string;
  domain: string;
  tier: "L0" | "L1" | "L2";
  title: string;
  body: string;
  version?: number;
  expiresAt?: number | null;
  now: number;
}

type AuthorizedMemoryWrite = MemoryNoteWrite & {
  conversation?: { runtimeEpoch: string; conversationId: string };
  operator?: boolean;
  expectedVersion?: number;
  rejectUnclean?: boolean;
  deduplicate?: boolean;
};

export class MemoryWriteError extends Error {
  readonly status: 400 | 403 | 409;
  constructor(status: 400 | 403 | 409, code: string) {
    super(code);
    this.status = status;
  }
}

export function upsertMemoryNote(db: DatabaseSync, params: AuthorizedMemoryWrite): UpsertMemoryNoteResult {
  return withImmediateTx(db, () => writeMemoryNote(db, params));
}

// For callers already holding the governance write transaction.
export function writeMemoryNote(db: DatabaseSync, params: AuthorizedMemoryWrite): UpsertMemoryNoteResult {
  return persistNote(db, params, false);
}

// Only the operator editor can change a stored tier. Tool drafts and
// dreaming also use writeMemoryNote, even for writes approved by a person.
function persistNote(db: DatabaseSync, params: AuthorizedMemoryWrite, editing: boolean): UpsertMemoryNoteResult {
  const scanTitle = scanMemoryText(params.title, { label: "memory_title" });
  const scanBody = scanMemoryText(params.body, { label: "memory_body" });
  const reasons = [...new Set([...quarantinedReasons(scanTitle), ...quarantinedReasons(scanBody)])];
  const isQuarantined = reasons.length > 0;
  const contentDigest = sha256Hex(`${params.title}\n${params.body}`);
  const version = params.version ?? 1;
  let expiresAt = params.expiresAt;

  const authorized = params.conversation ? hasProductionConversation(db, {
    ...params.conversation, principalId: params.principalId, scopeId: params.scopeId,
  }) : params.operator ? hasActiveScopeAccess(db, params.scopeId, params.principalId) : !requiresStoredMemorySources(db);
  if (!authorized) throw new MemoryWriteError(403, "production_authority_required");
  // Check before deduplication, which can return an existing note's receipt.
  if (editing && !checkSourceReadAuthorized(db, { principalId: params.principalId, scopeId: params.scopeId,
    sourceType: "memory", resourceId: "memory:" + params.domain, operation: "read" }).ok) {
    throw new MemoryWriteError(403, "memory_domain_forbidden");
  }
  if (params.rejectUnclean && isQuarantined) throw new MemoryWriteError(400, "memory_scan_blocked");
  if (params.rejectUnclean && params.deduplicate && params.expectedVersion === undefined) {
    const duplicate = db.prepare(`SELECT * FROM memory_notes WHERE principal_id = ? AND scope_id = ? AND domain = ? AND tier = ?
      AND body = ? AND deleted_at IS NULL AND archived_at IS NULL AND quarantined = 0
      AND (expires_at IS NULL OR expires_at > ?) ORDER BY updated_at DESC LIMIT 1`)
      .get(params.principalId, params.scopeId, params.domain, params.tier, params.body, params.now) as MemoryNoteRow | undefined;
    if (duplicate) return { note: duplicate, quarantined: false, quarantineReasons: [], duplicate: true };
  }
  if (params.rejectUnclean) {
    const previous = db.prepare("SELECT * FROM memory_notes WHERE note_id = ?").get(params.noteId) as MemoryNoteRow | undefined;
    const tombstoned = db.prepare("SELECT 1 FROM memory_tombstones WHERE note_id = ?").get(params.noteId);
    if (previous && (previous.principal_id !== params.principalId || previous.scope_id !== params.scopeId ||
        previous.domain !== params.domain)) throw new MemoryWriteError(403, "memory_forbidden");
    if (tombstoned || previous?.deleted_at != null || previous?.archived_at != null || previous?.version !== params.expectedVersion ||
        (previous && db.prepare("SELECT 1 FROM audit_events WHERE entity_type = 'dreaming_output' AND entity_id = ?")
          .get(params.noteId))) throw new MemoryWriteError(409, "memory_version_conflict");
    if (previous && previous.tier !== params.tier && (!editing || params.tier !== "L0")) {
      throw new MemoryWriteError(403, "memory_forbidden");
    }
    if (previous && editing && !isNoteAccessible(db, previous, params)) {
      throw new MemoryWriteError(403, "memory_forbidden");
    }
    if (previous) invalidateDreamingReferences(db, { noteId: params.noteId }, params.now);
    if (previous && expiresAt === undefined) expiresAt = previous.expires_at;
    if (previous && previous.tier !== params.tier && expiresAt != null && expiresAt <= params.now) {
      throw new MemoryWriteError(400, "invalid_memory");
    }
    if (params.tier === "L0" && !isQuarantined && (expiresAt == null || expiresAt > params.now)) {
      const usage = db.prepare(`SELECT count(*) AS count,
        coalesce(sum(length(note_id) + length(version) + length(title) + length(body) + 11),0) AS chars
        FROM memory_notes WHERE principal_id = ? AND scope_id = ? AND tier = 'L0' AND note_id <> ?
          AND archived_at IS NULL AND deleted_at IS NULL AND quarantined = 0 AND (expires_at IS NULL OR expires_at > ?)
      `).get(params.principalId, params.scopeId, params.noteId, params.now)!;
      const chars = [...l0Line(params.noteId, version, params.title, params.body)].length + 1;
      if (Number(usage.count) >= L0_MAX_NOTES || Number(usage.chars) + chars > L0_MAX_CHARS) {
        throw new MemoryWriteError(409, "memory_l0_budget_exceeded");
      }
    }
  }
  db.prepare(
    `INSERT INTO memory_notes(
       note_id, principal_id, scope_id, domain, tier, title, body, version,
       content_digest, expires_at, deleted_at, quarantined, quarantine_reasons_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
     ON CONFLICT(note_id) DO UPDATE SET
       tier = CASE WHEN ? THEN excluded.tier ELSE memory_notes.tier END,
       recall_count = CASE WHEN title <> excluded.title OR body <> excluded.body THEN 0 ELSE recall_count END,
       last_recalled_at = CASE WHEN title <> excluded.title OR body <> excluded.body THEN NULL ELSE last_recalled_at END,
       title = excluded.title,
       body = excluded.body,
       version = excluded.version,
       updated_at = excluded.updated_at,
       content_digest = excluded.content_digest,
       expires_at = excluded.expires_at,
       deleted_at = NULL,
       quarantined = excluded.quarantined,
       quarantine_reasons_json = excluded.quarantine_reasons_json`,
  ).run(
    params.noteId,
    params.principalId,
    params.scopeId,
    params.domain,
    params.tier,
    params.title,
    params.body,
    version,
    contentDigest,
    expiresAt ?? null,
    isQuarantined ? 1 : 0,
    JSON.stringify(reasons),
    params.now,
    params.now,
    editing ? 1 : 0,
  );

  db.prepare("DELETE FROM memory_notes_fts WHERE note_id = ?").run(params.noteId);
  // Quarantined notes NEVER enter FTS index (evidence stays preserved in memory_notes)
  if (!isQuarantined && (!params.rejectUnclean || expiresAt == null || expiresAt > params.now)) {
    db.prepare("INSERT INTO memory_notes_fts(note_id, title, body) VALUES (?, ?, ?)").run(
      params.noteId,
      params.title,
      params.body,
    );
  }

  if (isQuarantined) {
    writeAuditEvent(db, {
      entityType: "memory_note",
      entityId: params.noteId,
      eventKey: `quarantine:${params.noteId}:v${version}`,
      eventType: "memory_note_quarantined",
      occurredAt: params.now,
      details: {
        principalId: params.principalId,
        scopeId: params.scopeId,
        reasons,
      },
    });
  }

  const row = db
    .prepare("SELECT * FROM memory_notes WHERE note_id = ?")
    .get(params.noteId) as unknown as MemoryNoteRow;
  if (params.rejectUnclean) {
    writeAuditEvent(db, {
      entityType: "memory_note", entityId: params.noteId, eventKey: `save:v${version}`, eventType: "memory_note_saved",
      occurredAt: params.now, details: { principalId: params.principalId, scopeId: params.scopeId, domain: params.domain,
        tier: row.tier, version },
    });
  }
  return { note: row, quarantined: isQuarantined, quarantineReasons: reasons };
}

export type MemoryEditorInput = Pick<MemoryNoteWrite, "tier" | "title" | "body"> & {
  noteId?: string; domain?: string; expectedVersion?: number; expiresAt?: number | null;
};

export function validateMemoryEditorInput(input: unknown, defaultDomain: string): MemoryEditorInput & { domain: string } {
  if (!input || typeof input !== "object") throw new MemoryWriteError(400, "invalid_memory");
  const { title, body, tier, noteId, expectedVersion, expiresAt, domain = defaultDomain } = input as MemoryEditorInput;
  if (typeof title !== "string" || !title.trim() || title.length > 160 ||
      typeof body !== "string" || !body.trim() || body.length > 12_000 ||
      !["L0", "L1", "L2"].includes(tier) || typeof domain !== "string" || !/^[\p{L}\p{N}_.-]{1,80}$/u.test(domain) ||
      (noteId !== undefined && (typeof noteId !== "string" || !/^[\w:-]{1,128}$/.test(noteId) ||
        !Number.isSafeInteger(expectedVersion) || expectedVersion! < 1)) ||
      (noteId === undefined && expectedVersion !== undefined) ||
      (expiresAt != null && !Number.isSafeInteger(expiresAt))) throw new MemoryWriteError(400, "invalid_memory");
  if (!scanMemoryText(title).clean || !scanMemoryText(body).clean) throw new MemoryWriteError(400, "memory_scan_blocked");
  return { title: title.trim(), body: body.trim(), tier, domain, noteId, expectedVersion, expiresAt };
}

export function saveOperatorMemory(
  db: DatabaseSync, actor: { principalId: string; scopeId: string; now: number }, input: MemoryEditorInput & { domain: string; deduplicate?: boolean },
) {
  const validated = validateMemoryEditorInput(input, input.domain);
  return withImmediateTx(db, () => persistNote(db, { ...validated, ...actor, noteId: validated.noteId ?? mintId("note"),
    deduplicate: input.deduplicate === true, version: (validated.expectedVersion ?? 0) + 1,
    operator: true, rejectUnclean: true }, true));
}

export function addMemoryReference(
  db: DatabaseSync,
  params: { fromNoteId: string; toNoteId: string; relation?: string },
): void {
  withImmediateTx(db, () => {
    db.prepare(
      `INSERT OR IGNORE INTO memory_refs(from_note_id, to_note_id, relation)
       VALUES (?, ?, ?)`,
    ).run(params.fromNoteId, params.toNoteId, params.relation ?? "references");
  });
}

export function deleteMemoryNoteWithTombstone(
  db: DatabaseSync,
  params: { noteId: string; reason: string; now: number },
): void {
  withImmediateTx(db, () => {
    db.prepare("UPDATE memory_notes SET deleted_at = ? WHERE note_id = ?").run(params.now, params.noteId);
    invalidateDreamingReferences(db, { noteId: params.noteId }, params.now);
    db.prepare("DELETE FROM memory_notes_fts WHERE note_id = ?").run(params.noteId);
    db.prepare(
      `INSERT OR REPLACE INTO memory_tombstones(note_id, deleted_at, reason)
       VALUES (?, ?, ?)`,
    ).run(params.noteId, params.now, params.reason);
    writeAuditEvent(db, {
      entityType: "memory_note",
      entityId: params.noteId,
      eventKey: `tombstone:${params.noteId}:${params.now}`,
      eventType: "memory_note_tombstoned",
      occurredAt: params.now,
      details: { reason: params.reason },
    });
  });
}

export function isNoteAccessible(
  db: DatabaseSync,
  note: MemoryNoteRow,
  params: { principalId: string; scopeId: string; now: number; includeArchived?: boolean; includeExpired?: boolean },
): boolean {
  if (note.principal_id !== params.principalId) return false;
  if (note.scope_id !== params.scopeId) return false;
  if (note.deleted_at !== null) return false;
  if (note.archived_at != null && !params.includeArchived) return false;
  if (note.quarantined !== 0) return false;
  if (!params.includeExpired && note.expires_at !== null && params.now >= note.expires_at) return false;
  const tomb = db.prepare("SELECT 1 AS t FROM memory_tombstones WHERE note_id = ?").get(note.note_id);
  if (tomb || !memoryDerivationIsCurrent(db, { ...params, domain: note.domain }, note.note_id)) return false;
  // Re-verify scanner defense-in-depth at read time
  if (!scanMemoryText(note.title).clean || !scanMemoryText(note.body).clean) return false;
  return true;
}

export interface FrozenL0Snapshot {
  domain: string;
  frozenAt: number;
  notes: Array<{ noteId: string; title: string; body: string; version: number; contentDigest: string }>;
  renderedText: string;
  budgetStatus: string;
}

export const L0_MAX_CHARS = 2200;
export const L0_MAX_NOTES = 12;
export function l0Line(noteId: string, version: number, title: string, body: string) {
  return `[L0:${noteId}@v${version}] ${title}: ${body}`;
}

function l0BudgetStatus(db: DatabaseSync, actor: { principalId: string; scopeId: string; now: number }): string {
  const rows = db.prepare(`SELECT * FROM memory_notes WHERE principal_id = ? AND scope_id = ? AND tier = 'L0'`)
    .all(actor.principalId, actor.scopeId) as unknown as MemoryNoteRow[];
  let count = 0;
  let chars = 0;
  let expired = 0;
  for (const note of rows) {
    if (!checkSourceReadAuthorized(db, { ...actor, sourceType: "memory", resourceId: `memory:${note.domain}`, operation: "read" }).ok ||
        !isNoteAccessible(db, note, { ...actor, includeExpired: true })) continue;
    if (note.expires_at !== null && actor.now >= note.expires_at) {
      expired++;
    } else {
      count++;
      chars += [...l0Line(note.note_id, note.version, note.title, note.body)].length + 1;
    }
  }
  return `L0 预算：${count}/${L0_MAX_NOTES} 条，${chars}/${L0_MAX_CHARS} 字符；已过期 ${expired} 条`;
}

export function listArchivedMemory(db: DatabaseSync, actor: { principalId: string; scopeId: string; now: number }) {
  if (!hasActiveScopeAccess(db, actor.scopeId, actor.principalId)) throw new MemoryWriteError(403, "memory_forbidden");
  return (db.prepare(`SELECT * FROM memory_notes WHERE principal_id = ? AND scope_id = ? AND archived_at IS NOT NULL
    AND deleted_at IS NULL ORDER BY archived_at DESC LIMIT 100`).all(actor.principalId, actor.scopeId) as unknown as MemoryNoteRow[])
    .filter((note) => isNoteAccessible(db, note, { ...actor, includeArchived: true }) &&
      checkSourceReadAuthorized(db, { ...actor, sourceType: "memory", resourceId: `memory:${note.domain}`, operation: "read" }).ok);
}

export function restoreArchivedMemory(db: DatabaseSync, actor: { principalId: string; scopeId: string; now: number }, noteId: string, version: number) {
  withImmediateTx(db, () => {
    const note = db.prepare("SELECT * FROM memory_notes WHERE note_id = ?").get(noteId) as MemoryNoteRow | undefined;
    if (!note || !hasActiveScopeAccess(db, actor.scopeId, actor.principalId) ||
        !isNoteAccessible(db, note, { ...actor, includeArchived: true }) ||
        !checkSourceReadAuthorized(db, { ...actor, sourceType: "memory", resourceId: `memory:${note.domain}`, operation: "read" }).ok) {
      throw new MemoryWriteError(403, "memory_forbidden");
    }
    if (note.version !== version) throw new MemoryWriteError(409, "memory_version_conflict");
    if (note.archived_at === null) return;
    db.prepare("UPDATE memory_notes SET archived_at = NULL, updated_at = ? WHERE note_id = ?").run(actor.now, noteId);
    db.prepare("INSERT INTO memory_notes_fts(note_id, title, body) VALUES (?, ?, ?)").run(noteId, note.title, note.body);
    writeAuditEvent(db, { entityType: "memory_note", entityId: noteId, eventKey: `restored:${note.archived_at}`,
      eventType: "memory_note_restored", occurredAt: actor.now });
  });
}

export function freezeDomainL0Snapshot(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    domain: string;
    now: number;
    includeNote?: (note: FrozenL0Snapshot["notes"][number]) => boolean;
  },
): FrozenL0Snapshot {
  const auth = checkSourceReadAuthorized(db, {
    principalId: params.principalId,
    scopeId: params.scopeId,
    sourceType: "memory",
    resourceId: `memory:${params.domain}`,
    operation: "read",
  });
  if (!auth.ok) {
    return {
      domain: params.domain,
      frozenAt: params.now,
      notes: [],
      renderedText: "",
      budgetStatus: "",
    };
  }

  const rows = db
    .prepare(
      `SELECT * FROM memory_notes
        WHERE principal_id = ?
          AND scope_id = ?
          AND tier = 'L0'
          AND archived_at IS NULL
          AND deleted_at IS NULL
          AND quarantined = 0
          AND (expires_at IS NULL OR expires_at > ?)
          AND note_id NOT IN (SELECT note_id FROM memory_tombstones)
        ORDER BY note_id ASC`,
    )
    .all(params.principalId, params.scopeId, params.now) as unknown as MemoryNoteRow[];

  let chars = 0;
  let count = 0;
  const cleanNotes = rows
    .filter((n) => {
      if (!isNoteAccessible(db, n, params) || count >= L0_MAX_NOTES) return false;
      const next = [...l0Line(n.note_id, n.version, n.title, n.body)].length + 1;
      if (chars + next > L0_MAX_CHARS) return false;
      chars += next;
      count++;
      return n.domain === params.domain;
    })
    .map((n) => ({
      noteId: n.note_id,
      title: n.title,
      body: n.body,
      version: n.version,
      contentDigest: n.content_digest,
    }))
    .filter((n) => params.includeNote?.(n) ?? true);

  const renderedText =
    cleanNotes.length === 0
      ? ""
      : cleanNotes.map((n) => l0Line(n.noteId, n.version, n.title, n.body)).join("\n");

  return {
    domain: params.domain,
    frozenAt: params.now,
    notes: cleanNotes,
    renderedText,
    budgetStatus: l0BudgetStatus(db, params),
  };
}

export interface RecalledMemoryItem {
  noteId: string;
  domain: string;
  tier: "L0" | "L1" | "L2";
  title: string;
  body: string;
  version: number;
  contentDigest: string;
  ageDays: number;
  hop: number;
  parentNoteId: string | null;
}

export interface MemoryRecallResult {
  ok: boolean;
  code: string;
  reason?: string;
  items: RecalledMemoryItem[];
  filteredCounts: {
    principalOrScopeExcluded: number;
    expiredOrTombstonedExcluded: number;
    quarantinedExcluded: number;
  };
}

function sanitizeFtsQuery(raw: string): string {
  const tokens = raw
    .replace(/[^\p{L}\p{N}_-]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0)
    .slice(0, 10);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ");
}

/**
 * FTS5 + bounded 2-hop reference expansion recall.
 * Filters principal, scope ACL, expiry, tombstones, and 13-class scanner quarantine
 * strictly BEFORE FTS ranking AND on EVERY reference hop!
 */
export function recallMemory(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    domain?: string;
    query: string;
    maxHops?: number;
    forModel?: boolean;
    canDisclose?: (note: MemoryNoteRow) => boolean;
    limit?: number;
    now: number;
  },
): MemoryRecallResult {
  const domains = params.domain ? [params.domain] : db.prepare(
    "SELECT DISTINCT domain FROM memory_notes WHERE principal_id = ? AND scope_id = ?",
  ).all(params.principalId, params.scopeId).map((row) => String(row["domain"]));
  const canRead = (domain: string) => checkSourceReadAuthorized(db, {
    ...params, sourceType: "memory", resourceId: `memory:${domain}`, operation: "read",
  });
  const active = hasActiveScopeAccess(db,params.scopeId,params.principalId);
  const authorizedDomains = active ? domains.filter((domain) => canRead(domain).ok) : [];
  const auth = canRead(params.domain ?? "*");
  if (!active || (!auth.ok && authorizedDomains.length === 0)) {
    return {
      ok: false,
      code: auth.ok ? "memory_forbidden" : auth.code,
      reason: auth.ok ? "Inactive scope" : auth.reason,
      items: [],
      filteredCounts: {
        principalOrScopeExcluded: 0,
        expiredOrTombstonedExcluded: 0,
        quarantinedExcluded: 0,
      },
    };
  }

  const maxHops = Math.min(Math.max(params.maxHops ?? 2, 0), 2);
  const limit = Math.min(Math.max(params.limit ?? 8, 1), params.forModel ? 8 : 20);
  const query = memoryQuery(params.query);
  const ftsQuery = sanitizeFtsQuery(query.terms.join(" "));
  const eligible = (n:MemoryNoteRow) => isNoteAccessible(db,n,params) && (!params.canDisclose || params.canDisclose(n));

  // Pre-filter candidate notes by principal, scope, expiry, tombstone, and quarantine BEFORE ranking!
  let seedRows: MemoryNoteRow[] = [];
  if (ftsQuery.length > 0) {
    try {
      seedRows = db
        .prepare(
          `SELECT n.*
             FROM memory_notes n
             JOIN memory_notes_fts f ON f.note_id = n.note_id
            WHERE memory_notes_fts MATCH ?
              AND n.principal_id = ?
              AND n.scope_id = ?
              AND n.domain IN (SELECT value FROM json_each(?))
              AND n.deleted_at IS NULL
              AND n.archived_at IS NULL
              AND n.quarantined = 0
              AND (n.expires_at IS NULL OR n.expires_at > ?)
              AND n.note_id NOT IN (SELECT note_id FROM memory_tombstones)
            ORDER BY bm25(memory_notes_fts) ASC
            LIMIT ?`,
        )
        .all(
          ftsQuery,
          params.principalId,
          params.scopeId,
          JSON.stringify(authorizedDomains),
          params.now,
          -1,
        ) as unknown as MemoryNoteRow[];
      // Chinese queries always merge FTS hits into the substring pass below.
      if (!query.chinese) seedRows = seedRows.filter(eligible);
    } catch {
      seedRows = [];
    }
  }

  // Fallback substring match over strictly pre-filtered authorized notes (handles CJK queries cleanly when FTS unicode tokenizer splits phrases)
  if (query.terms.length && (query.chinese || seedRows.length === 0)) {
    const allEligible = db
      .prepare(
        `SELECT * FROM memory_notes
          WHERE principal_id = ?
            AND scope_id = ?
            AND domain IN (SELECT value FROM json_each(?))
            AND deleted_at IS NULL
            AND archived_at IS NULL
            AND quarantined = 0
            AND (expires_at IS NULL OR expires_at > ?)
            AND note_id NOT IN (SELECT note_id FROM memory_tombstones)
          ORDER BY created_at DESC`,
      )
      .all(
        params.principalId,
        params.scopeId,
        JSON.stringify(authorizedDomains),
        params.now,
      ) as unknown as MemoryNoteRow[];
    const fts = new Set(seedRows.map(r=>r.note_id));
    // Reject lexical misses locally. Check provenance, scanner and disclosure
    // on every positive candidate before ranking or applying any result limit.
    seedRows = allEligible.map(note => ({note, score:query.score(note.title,note.body,fts.has(note.note_id))}))
      .filter(r=>r.score>0 && eligible(r.note)).sort((a,b)=>b.score-a.score).map(r=>r.note);
  }

  const visited = new Set<string>();
  const items: RecalledMemoryItem[] = [];
  let chars = 0;
  function include(item:RecalledMemoryItem) {
    if (params.forModel) {
      // Never cut off a caveat in a long note. Skip the whole record.
      if (items.length>=limit || item.body.length>600 || chars+item.body.length>2400 ||
          item.noteId.length>128 || item.domain.length>80) return false;
      if (item.title.length>120) item.title = "（长标题省略）";
      if (Buffer.byteLength(JSON.stringify([...items,item]))>14000) return false;
      chars += item.body.length;
    }
    items.push(item);
    return true;
  }
  const filteredCounts = {
    principalOrScopeExcluded: 0,
    expiredOrTombstonedExcluded: 0,
    quarantinedExcluded: 0,
  };

  let frontier: Array<{ note: MemoryNoteRow; hop: number; parentId: string | null }> = [];
  for (const r of seedRows) {
    if (items.length>=limit) break;
    if (!isNoteAccessible(db, r, params)) continue;
    const seedDomainAuth = checkSourceReadAuthorized(db, {
      principalId: params.principalId,
      scopeId: params.scopeId,
      sourceType: "memory",
      resourceId: `memory:${r.domain}`,
      operation: "read",
    });
    if (!seedDomainAuth.ok) {
      filteredCounts.principalOrScopeExcluded++;
      continue;
    }
    visited.add(r.note_id);
    if (include({
      noteId: r.note_id,
      domain: r.domain,
      tier: r.tier,
      title: r.title,
      body: r.body,
      version: r.version,
      contentDigest: r.content_digest,
      ageDays: Math.max(0, Math.floor((params.now - (r.updated_at ?? r.created_at)) / 86_400_000)),
      hop: 0,
      parentNoteId: null,
    })) frontier.push({ note: r, hop: 0, parentId: null });
  }

  // Hop-by-hop reference expansion with strict per-hop principal/scope/domain-grant/expiry/tombstone/scanner filter (W2-S2)
  for (let hop = 1; hop <= maxHops && frontier.length > 0; hop++) {
    const nextFrontier: Array<{ note: MemoryNoteRow; hop: number; parentId: string | null }> = [];
    for (const cur of frontier) {
      const refs = db
        .prepare("SELECT to_note_id FROM memory_refs WHERE from_note_id = ?")
        .all(cur.note.note_id) as Array<{ to_note_id: string }>;
      for (const ref of refs) {
        if (params.forModel && items.length>=limit) break;
        if (visited.has(ref.to_note_id)) continue;
        const target = db
          .prepare("SELECT * FROM memory_notes WHERE note_id = ?")
          .get(ref.to_note_id) as MemoryNoteRow | undefined;
        if (!target) {
          filteredCounts.expiredOrTombstonedExcluded++;
          continue;
        }
        if (target.principal_id !== params.principalId || target.scope_id !== params.scopeId) {
          filteredCounts.principalOrScopeExcluded++;
          continue;
        }
        if (params.domain && target.domain !== params.domain) continue;
        if (params.canDisclose && !params.canDisclose(target)) continue;
        const hopDomainAuth = checkSourceReadAuthorized(db, {
          principalId: params.principalId,
          scopeId: params.scopeId,
          sourceType: "memory",
          resourceId: `memory:${target.domain}`,
          operation: "read",
        });
        if (!hopDomainAuth.ok) {
          filteredCounts.principalOrScopeExcluded++;
          continue;
        }
        if (target.quarantined !== 0 || !scanMemoryText(target.title).clean || !scanMemoryText(target.body).clean) {
          filteredCounts.quarantinedExcluded++;
          continue;
        }
        const tomb = db.prepare("SELECT 1 AS t FROM memory_tombstones WHERE note_id = ?").get(target.note_id);
        if (target.archived_at !== null || target.deleted_at !== null || tomb ||
            (target.expires_at !== null && params.now >= target.expires_at) || !isNoteAccessible(db, target, params)) {
          filteredCounts.expiredOrTombstonedExcluded++;
          continue;
        }
        visited.add(target.note_id);
        if (include({
          noteId: target.note_id,
          domain: target.domain,
          tier: target.tier,
          title: target.title,
          body: target.body,
          version: target.version,
          contentDigest: target.content_digest,
          ageDays: Math.max(0, Math.floor((params.now - (target.updated_at ?? target.created_at)) / 86_400_000)),
          hop,
          parentNoteId: cur.note.note_id,
        })) nextFrontier.push({ note: target, hop, parentId: cur.note.note_id });
      }
    }
    frontier = nextFrontier;
  }

  if (items.length) withImmediateTx(db, () => {
    const bump = db.prepare(`UPDATE memory_notes SET recall_count = recall_count + 1,
      last_recalled_at = max(coalesce(last_recalled_at, 0), ?) WHERE note_id = ? AND version = ?`);
    for (const item of items) bump.run(params.now, item.noteId, item.version);
  });
  return { ok: true, code: "ok", items, filteredCounts };
}

/**
 * §3.6: Generates an authorized MEMORY.md preview/export on demand using only notes
 * currently accessible to (principalId, scopeId) with live source_read_grants and tombstone filtering.
 */
export function exportAuthorizedMemoryMarkdown(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    now: number;
  },
): {
  markdown: string;
  noteCount: number;
  noteIds: string[];
  generatedAt: number;
} {
  const rows = hasActiveScopeAccess(db, params.scopeId, params.principalId) ? db
    .prepare(
      `SELECT * FROM memory_notes
        WHERE principal_id = ? AND scope_id = ? AND deleted_at IS NULL AND quarantined = 0
        ORDER BY domain ASC, tier ASC, created_at DESC`,
    )
    .all(params.principalId, params.scopeId) as unknown as MemoryNoteRow[] : [];

  const accessible: MemoryNoteRow[] = [];
  for (const row of rows) {
    if (!isNoteAccessible(db, row, params)) continue;
    const readCheck = checkSourceReadAuthorized(db, {
      principalId: params.principalId,
      scopeId: params.scopeId,
      sourceType: "memory",
      resourceId: `memory:${row.domain}`,
      operation: "read",
    });
    if (!readCheck.ok) continue;
    accessible.push(row);
  }

  const lines: string[] = [
    "# MEMORY.md",
    "",
    `> Generated at ${new Date(params.now).toISOString()} · Scope: ${params.scopeId} · Authorized notes: ${accessible.length}`,
    "",
    ...(hasActiveScopeAccess(db, params.scopeId, params.principalId) ? [l0BudgetStatus(db, params), ""] : []),
  ];
  let currentDomain: string | null = null;
  for (const note of accessible) {
    if (note.domain !== currentDomain) {
      currentDomain = note.domain;
      lines.push(`## Domain: ${currentDomain}`, "");
    }
    lines.push(
      `### ${note.title} (${note.tier} · v${note.version})`,
      "",
      note.body.trim(),
      "",
    );
  }
  if (accessible.length === 0) {
    lines.push("_No authorized memory notes available for this scope._", "");
  }

  return {
    markdown: lines.join("\n"),
    noteCount: accessible.length,
    noteIds: accessible.map((n) => n.note_id),
    generatedAt: params.now,
  };
}
