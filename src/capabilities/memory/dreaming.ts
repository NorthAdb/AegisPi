import type { DatabaseSync } from "node:sqlite";
import { hasActiveScopeAccess } from "../../governance/access.ts";
import {
  BudgetDeniedError, releaseBudgetReservation, reserveBudget, settleBudgetReservation,
} from "../../governance/budget.ts";
import { canonicalJson, mintId, sha256Hex } from "../../governance/canonical.ts";
import { withImmediateTx, writeAuditEvent } from "../../governance/db.ts";
import {
  checkSourceReadAuthorized, invalidateDreamingReferences, markDreamingSuggestionInvalid, memorySourceVersionIsCurrent,
  type MemorySourceScope, type MemorySourceVersion,
} from "../../governance/policy.ts";
import { isNoteAccessible, MemoryWriteError, writeMemoryNote, type MemoryNoteRow } from "./store.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const OPERATION = "deterministic_dreaming";
export type QuietHours = { zone: string; start: string; end: string };
type Actor = { principalId: string; scopeId: string; runtimeEpoch: string };
type Target = Actor & { domain: string };
type Suggestion = Target & { sources: MemorySourceVersion[]; kind: "DUPLICATE" | "CONFLICT"; revision: string };
type Decision = { action: "accept" | "ignore"; revision: string; noteId: string | null };

function clockMinute(value: string): number {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error("invalid_dreaming_quiet_hours");
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

export function createQuietWindow(hours: QuietHours) {
  const startMinute = clockMinute(hours.start);
  const endMinute = clockMinute(hours.end);
  if (startMinute === endMinute) throw new Error("empty_dreaming_quiet_hours");
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: hours.zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23",
  });
  const local = (utc: number) => {
    const fields = Object.fromEntries(clock.formatToParts(utc).map((part) => [part.type, Number(part.value)]));
    return Date.UTC(fields.year!, fields.month! - 1, fields.day!, fields.hour!, fields.minute!);
  };
  function boundary(wall: number, latest: boolean): number {
    const offsets = [...new Set([-2, -1, 0, 1, 2].map((day) => local(wall + day * DAY) - (wall + day * DAY)))];
    // Missing wall times advance to the first available minute. A repeated start uses
    // the first occurrence and a repeated end uses the last, making one UTC interval.
    for (let candidate = wall; candidate <= wall + DAY; candidate += MINUTE) {
      const possible = offsets.map((offset) => candidate - offset).filter((utc) => local(utc) === candidate);
      if (possible.length) return latest ? Math.max(...possible) : Math.min(...possible);
    }
    throw new Error("dreaming_window_conversion_failed");
  }
  let day = NaN;
  let intervals: Array<{ start: number; end: number; key: string }> = [];
  return (now: number) => {
    const today = Math.floor(local(now) / DAY) * DAY;
    if (today !== day) {
      day = today;
      intervals = [today - DAY, today].map((date) => {
        const start = boundary(date + startMinute * MINUTE, false);
        const end = boundary(date + endMinute * MINUTE + (endMinute < startMinute ? DAY : 0), true);
        return { start, end, key: `${new Date(start).toISOString()}/${new Date(end).toISOString()}` };
      });
    }
    return intervals.find(({ start, end }) => start <= now && now < end);
  };
}

function audit(db: DatabaseSync, type: string, id: string, event: string, now: number, details: object) {
  return writeAuditEvent(db, { entityType: type, entityId: id, eventKey: event, eventType: event, occurredAt: now, details: { ...details } });
}

function event<T>(db: DatabaseSync, type: string, id: string, key: string): T | undefined {
  const row = db.prepare("SELECT details_json FROM audit_events WHERE entity_type = ? AND entity_id = ? AND event_key = ?")
    .get(type, id, key);
  return row ? JSON.parse(String(row.details_json)) as T : undefined;
}

function ownedBy(db: DatabaseSync, actor: Actor, target: Target): boolean {
  return target.runtimeEpoch === actor.runtimeEpoch && target.principalId === actor.principalId &&
    target.scopeId === actor.scopeId && hasActiveScopeAccess(db, actor.scopeId, actor.principalId);
}

function invalidate(db: DatabaseSync, id: string, suggestion: Suggestion, now: number): boolean {
  if (event(db, "dreaming_suggestion", id, "INVALIDATED")) return true;
  const scope = { ...suggestion, now };
  if (hasActiveScopeAccess(db, scope.scopeId, scope.principalId) &&
      suggestion.sources.every((source) => memorySourceVersionIsCurrent(db, scope, source))) return false;
  markDreamingSuggestionInvalid(db, id, now);
  return true;
}

function suggestionRows(db: DatabaseSync, actor?: Actor) {
  const select = `SELECT a.entity_id, a.details_json FROM audit_events a
    WHERE a.entity_type = 'dreaming_suggestion' AND a.event_key = 'PROPOSED'`;
  const resolved = (keys: string) => `EXISTS (SELECT 1 FROM audit_events b
    WHERE b.entity_type = a.entity_type AND b.entity_id = a.entity_id AND b.event_key IN (${keys}))`;
  let rows;
  if (actor) {
    const own = `AND json_extract(a.details_json, '$.principalId') = ? AND json_extract(a.details_json, '$.scopeId') = ?
      AND json_extract(a.details_json, '$.runtimeEpoch') = ?`;
    const args = [actor.principalId, actor.scopeId, actor.runtimeEpoch];
    const finished = resolved("'INVALIDATED', 'DECIDED'");
    rows = [
      ...db.prepare(`${select} ${own} AND NOT ${finished} ORDER BY a.seq LIMIT 80`).all(...args),
      ...db.prepare(`${select} ${own} AND ${finished} ORDER BY a.seq DESC LIMIT 20`).all(...args),
    ];
  } else {
    rows = db.prepare(`${select} AND NOT ${resolved("'INVALIDATED'")}`).all();
  }
  return rows.map((row) => ({ id: String(row.entity_id), suggestion: JSON.parse(String(row.details_json)) as Suggestion }));
}

export function listDreamingSuggestions(db: DatabaseSync, actor: Actor, now: number) {
  if (!hasActiveScopeAccess(db, actor.scopeId, actor.principalId)) throw new MemoryWriteError(403, "memory_forbidden");
  return withImmediateTx(db, () => suggestionRows(db, actor).map(({ id, suggestion }) => {
    const invalidated = invalidate(db, id, suggestion, now);
    const decision = event<Decision>(db, "dreaming_suggestion", id, "DECIDED");
    return {
      id, revision: suggestion.revision, domain: suggestion.domain, kind: suggestion.kind,
      state: invalidated ? "INVALIDATED" : decision?.action === "accept" ? "ACCEPTED" : decision?.action === "ignore" ? "IGNORED" : "PENDING",
      sources: invalidated ? [] : suggestion.sources.map(({ noteId, version }) => {
        const note = db.prepare("SELECT title, body FROM memory_notes WHERE note_id = ?").get(noteId)!;
        return { noteId, version, title: String(note.title), body: String(note.body) };
      }),
    };
  }));
}

export function decideDreamingSuggestion(db: DatabaseSync, actor: Actor, id: string, input: {
  action: Decision["action"]; revision: string; now: number;
}) {
  const result = withImmediateTx(db, () => {
    const suggestion = event<Suggestion>(db, "dreaming_suggestion", id, "PROPOSED");
    if (!suggestion || !ownedBy(db, actor, suggestion)) return "forbidden";
    if (invalidate(db, id, suggestion, input.now) || suggestion.revision !== input.revision) return "conflict";
    const previous = event<Decision>(db, "dreaming_suggestion", id, "DECIDED");
    if (previous) return previous.action === input.action ? previous : "conflict";
    const noteId = input.action === "accept" ? `dream:${id}` : null;
    if (noteId) {
      const title = suggestion.kind === "DUPLICATE" ? "合并重复记忆" : "记忆冲突审阅";
      const body = suggestion.kind === "DUPLICATE"
        ? String(db.prepare("SELECT body FROM memory_notes WHERE note_id = ?").get(suggestion.sources[0]!.noteId)!.body)
        : "两条记忆的正文不同。请核对关联来源，再决定保留哪个版本。";
      writeMemoryNote(db, { ...actor, now: input.now, noteId, domain: suggestion.domain, tier: "L2", title, body,
        operator: true, rejectUnclean: true });
      audit(db, "dreaming_output", noteId, "sources", input.now, suggestion);
      for (const source of suggestion.sources) {
        db.prepare("INSERT INTO memory_refs(from_note_id, to_note_id, relation) VALUES (?, ?, 'dreaming_source')")
          .run(noteId, source.noteId);
      }
    }
    const decision = { action: input.action, revision: input.revision, noteId };
    audit(db, "dreaming_suggestion", id, "DECIDED", input.now, decision);
    return decision;
  });
  if (result === "forbidden") throw new MemoryWriteError(403, "memory_forbidden");
  if (result === "conflict") throw new MemoryWriteError(409, "dreaming_conflict");
  return result;
}

function inspectNotes(db: DatabaseSync, target: Target, now: number): void {
  const rows = db.prepare(`
    SELECT * FROM memory_notes n WHERE principal_id = ? AND scope_id = ? AND domain = ?
      AND deleted_at IS NULL AND quarantined = 0
    ORDER BY note_id
  `).all(target.principalId, target.scopeId, target.domain) as unknown as MemoryNoteRow[];
  const grant = checkSourceReadAuthorized(db, { ...target, sourceType: "memory", resourceId: `memory:${target.domain}`, operation: "read" });
  const groups = new Map<string, MemoryNoteRow[]>();
  for (const note of rows) {
    if (note.expires_at !== null && note.expires_at <= now) {
      const removed = db.prepare("DELETE FROM memory_notes_fts WHERE note_id = ?").run(note.note_id);
      if (removed.changes) {
        audit(db, "memory_note", note.note_id, `expired:v${note.version}`, now, target);
        invalidateDreamingReferences(db, { noteId: note.note_id }, now);
      }
      continue;
    }
    if (!grant.ok || note.tier === "L0" || note.note_id.startsWith("dream:") || !isNoteAccessible(db, note, { ...target, now })) continue;
    const name = note.title.normalize("NFKC").trim().toLowerCase();
    const group = groups.get(name) ?? [];
    group.push(note);
    groups.set(name, group);
  }
  if (!grant.ok) return;
  for (const notes of groups.values()) {
    if (notes.length < 2) continue;
    // One pair is enough to establish a conflict. Bounded pairs keep review and generated notes small.
    const first = notes[0]!;
    const other = notes.find((note) => note.body !== first.body);
    const kind = other ? "CONFLICT" : "DUPLICATE";
    const sources = [first, other ?? notes[1]!].map((note) => ({
      noteId: note.note_id, version: note.version, digest: note.content_digest, grantId: grant.grant.grant_id,
    }));
    const scope: MemorySourceScope = { ...target, now };
    if (!sources.every((source) => memorySourceVersionIsCurrent(db, scope, source))) continue;
    const revision = sha256Hex(canonicalJson([target, kind, sources]));
    audit(db, "dreaming_suggestion", revision, "PROPOSED", now, { ...target, kind, sources, revision });
  }
}

export function recoverDreamingReservations(db: DatabaseSync, now: number): void {
  const held = db.prepare(`
    SELECT request_id FROM budget_reservations WHERE state = 'HELD' AND purpose = 'summary'
        AND json_extract(binding_json, '$.operation') = ?
  `).all(OPERATION);
  for (const row of held) releaseBudgetReservation(db, {
    requestId: String(row.request_id), reason: "deterministic_dreaming_interrupted", evidenceRef: OPERATION, now,
  });
}

type DreamingOptions = {
  db: DatabaseSync; epoch: () => string; now: () => number; hours: QuietHours;
  taskLimitMu?: number; dayLimitMu?: number; budgetZone?: string; checkpoint?: () => void;
};

export class DreamingPoller {
  readonly #options: DreamingOptions;
  readonly #window: ReturnType<typeof createQuietWindow>;
  #timer: ReturnType<typeof setInterval> | undefined;
  #nextTick = 0;
  constructor(options: DreamingOptions) {
    this.#options = options;
    this.#window = createQuietWindow(options.hours);
  }

  start(): void {
    this.#timer ??= setInterval(() => {
      if (this.#options.now() < this.#nextTick) return;
      this.#nextTick = this.#options.now() + 30_000;
      try {
        this.tick();
      } catch {
        const { db, now, epoch } = this.#options;
        audit(db, "dreaming_window", epoch(), `dreaming_tick_failed:${now()}`, now(), {});
      }
    }, 1000);
    this.#timer.unref();
  }
  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  tick(): void {
    const { db, now, epoch, budgetZone, hours, checkpoint } = this.#options;
    const current = now();
    withImmediateTx(db, () => {
      for (const { id, suggestion } of suggestionRows(db)) invalidate(db, id, suggestion, current);
    });
    const window = this.#window(current);
    if (!window) {
      audit(db, "dreaming_window", `${epoch()}:${new Date(current).toISOString().slice(0, 10)}`, "SKIPPED_QUIET_HOURS", current, {});
      return;
    }
    const targets = db.prepare("SELECT DISTINCT principal_id, scope_id, domain FROM memory_notes WHERE deleted_at IS NULL").all();
    for (const row of targets) {
      const at = now();
      if (at >= window.end || at < window.start) break;
      const target: Target = { runtimeEpoch: epoch(), principalId: String(row.principal_id), scopeId: String(row.scope_id), domain: String(row.domain) };
      if (!hasActiveScopeAccess(db, target.scopeId, target.principalId)) continue;
      const id = sha256Hex(canonicalJson([window.key, target.principalId, target.scopeId, target.domain]));
      if (event(db, "dreaming_window", id, "COMPLETED")) continue;
      const ownerTaskId = `dreaming:${id}`;
      const requestId = mintId("dreaming-reserve");
      db.prepare(`
        INSERT OR IGNORE INTO budget_pool_bindings(runtime_epoch, owner_task_id, principal_id, scope_id, pool)
        VALUES (?, ?, ?, ?, 'summary')
      `).run(target.runtimeEpoch, ownerTaskId, target.principalId, target.scopeId);
      try {
        reserveBudget(db, { requestId, ...target, ownerTaskId, purpose: "summary", upperMu: 1, now: at, zone: budgetZone ?? hours.zone,
          conversationId: ownerTaskId, binding: { operation: OPERATION, window: window.key },
          defaultTaskLimitMu: this.#options.taskLimitMu, defaultDayLimitMu: this.#options.dayLimitMu });
      } catch (err) {
        if (!(err instanceof BudgetDeniedError)) throw err;
        audit(db, "dreaming_window", id, "SKIPPED_BUDGET", at, target);
        continue;
      }
      try {
        checkpoint?.();
        if (now() >= window.end || now() < window.start) break;
        withImmediateTx(db, () => {
          if (event(db, "dreaming_window", id, "COMPLETED")) return;
          inspectNotes(db, target, now());
          audit(db, "dreaming_window", id, "COMPLETED", now(), { ...target, window: window.key, requestId });
        });
      } finally {
        // This operation has no transport. A future model summary must reserve through runtime Models.
        settleBudgetReservation(db, { requestId, actualMu: 0, eventKey: "deterministic", now: now() });
      }
    }
  }
}
