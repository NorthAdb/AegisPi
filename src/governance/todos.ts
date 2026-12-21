import type { DatabaseSync } from "node:sqlite";
import { hasActiveScopeAccess } from "./access.ts";
import { hasInteractiveAccess } from "./conversation-authority.ts";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "./approvals.ts";
import { mintId, sha256Hex } from "./canonical.ts";
import { withImmediateTx, writeAuditEvent } from "./db.ts";
import type { VaultOwner } from "./vault-ledger.ts";
import { verifyProposalSourcesReadAuthorized } from "./policy.ts";

export type TodoStatus = "OPEN" | "DONE";

export interface PersonalTodoRow {
  todo_id: string;
  principal_id: string;
  scope_id: string;
  title: string;
  notes: string;
  due_at: number | null;
  remind_at: number | null;
  reminded_at: number | null;
  status: TodoStatus;
  source_conversation_id: string | null;
  source_runtime_epoch: string | null;
  source_label: string | null;
  version: number;
  completed_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface PersonalTodoView {
  todoId: string;
  principalId: string;
  scopeId: string;
  title: string;
  notes: string;
  dueAt: number | null;
  remindAt: number | null;
  remindedAt: number | null;
  reminderDue: boolean;
  status: TodoStatus;
  sourceConversationId: string | null;
  sourceRuntimeEpoch: string | null;
  sourceLabel: string | null;
  canOpenSourceConversation: boolean;
  version: number;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

function canPrincipalAccessConversation(
  db: DatabaseSync,
  principalId: string,
  runtimeEpoch: string | null,
  conversationId: string | null,
): boolean {
  if (!runtimeEpoch || !conversationId) return false;
  const row = db
    .prepare(
      "SELECT scope_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?",
    )
    .get(runtimeEpoch, conversationId) as
    | { scope_id: string }
    | undefined;
  const target = { runtimeEpoch, conversationId, principalId, scopeId: row?.scope_id };
  return Boolean(row && hasInteractiveAccess(db, target) &&
    verifyProposalSourcesReadAuthorized(db, { ...target, scopeId: row.scope_id }).ok);
}

function toTodoView(db: DatabaseSync, row: PersonalTodoRow, actorPrincipalId: string): PersonalTodoView {
  const canOpen = canPrincipalAccessConversation(
    db,
    actorPrincipalId,
    row.source_runtime_epoch,
    row.source_conversation_id,
  );
  return {
    todoId: row.todo_id,
    principalId: row.principal_id,
    scopeId: row.scope_id,
    title: row.title,
    notes: row.notes,
    dueAt: row.due_at,
    remindAt: row.remind_at,
    remindedAt: row.reminded_at,
    reminderDue: row.status === "OPEN" && row.reminded_at !== null,
    status: row.status,
    sourceConversationId: canOpen ? row.source_conversation_id : null,
    sourceRuntimeEpoch: canOpen ? row.source_runtime_epoch : null,
    sourceLabel: canOpen ? row.source_label : null,
    canOpenSourceConversation: canOpen,
    version: row.version,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validReminderTime(value: number | null | undefined): boolean {
  return value == null || (Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000);
}

export function createPersonalTodo(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    title: string;
    notes?: string;
    dueAt?: number | null;
    remindAt?: number | null;
    sourceConversationId?: string | null;
    sourceRuntimeEpoch?: string | null;
    sourceLabel?: string | null;
    dedupeKey?: string;
    now: number;
  },
): { ok: true; todo: PersonalTodoView } | { ok: false; httpStatus: 400 | 403; code: string; message: string } {
  const title = params.title.trim();
  if (!title) {
    return { ok: false, httpStatus: 400, code: "empty_title", message: "To-do title is required" };
  }
  const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(params.scopeId) as ScopeRow | undefined;
  if (!scope || scope.cancelled !== 0 || !isPrincipalAuthorizedForScope(scope, params.principalId)) {
    return { ok: false, httpStatus: 403, code: "forbidden", message: "Not authorized for scope" };
  }
  if (params.sourceConversationId && !canPrincipalAccessConversation(
    db, params.principalId, params.sourceRuntimeEpoch ?? null, params.sourceConversationId,
  )) return { ok: false, httpStatus: 403, code: "forbidden", message: "Source conversation is unavailable" };
  if (!validReminderTime(params.remindAt)) {
    return { ok: false, httpStatus: 400, code: "invalid_remind_at", message: "remindAt must be an epoch millisecond timestamp or null" };
  }
  const todoId = params.dedupeKey === undefined ? mintId("todo") :
    "todo:radar:" + sha256Hex(JSON.stringify([params.principalId, params.scopeId, params.dedupeKey]));
  const insert = () => {
    if (params.dedupeKey !== undefined) {
      const existing = db.prepare("SELECT * FROM personal_todos WHERE todo_id = ? AND principal_id = ? AND scope_id = ?")
        .get(todoId, params.principalId, params.scopeId) as PersonalTodoRow | undefined;
      if (existing) return existing;
    }
    db.prepare(
      `INSERT INTO personal_todos(
         todo_id, principal_id, scope_id, title, notes, due_at, remind_at, status,
         source_conversation_id, source_runtime_epoch, source_label,
         version, completed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, 1, NULL, ?, ?)`,
    ).run(
      todoId,
      params.principalId,
      params.scopeId,
      title,
      (params.notes ?? "").trim(),
      params.dueAt ?? null,
      params.remindAt ?? null,
      params.sourceConversationId ?? null,
      params.sourceRuntimeEpoch ?? null,
      params.sourceLabel ?? null,
      params.now,
      params.now,
    );
    writeAuditEvent(db, {
      entityType: "personal_todo",
      entityId: todoId,
      eventKey: `todo:create:${todoId}`,
      eventType: "todo_created",
      occurredAt: params.now,
      details: {
        principalId: params.principalId,
        scopeId: params.scopeId,
        runtimeEpoch: params.sourceRuntimeEpoch ?? null,
        conversationId: params.sourceConversationId ?? null,
      },
    });
    return db.prepare("SELECT * FROM personal_todos WHERE todo_id = ?").get(todoId) as unknown as PersonalTodoRow;
  };
  // An authorized watch transition owns the outer transaction: never commit
  // an event without its todo (or a todo without its event).
  const row = db.isTransaction ? insert() : withImmediateTx(db, insert);
  return { ok: true, todo: toTodoView(db, row, params.principalId) };
}

type ListedTodo = PersonalTodoView & { watchHint?: { suffix: string; seq: number } };

// Only the two local list projections may show a disambiguator. Recheck
// access first, then follow the issued event (not the watch's latest check).
// Never place this hint in stored titles, audit events or mutation receipts.
function localList(db: DatabaseSync, rows: PersonalTodoRow[], principalId: string): ListedTodo[] {
  const out: ListedTodo[] = [];
  let lookup: ReturnType<DatabaseSync["prepare"]> | undefined;
  for (const row of rows) {
    if (!canAccessTodo(db, row, principalId)) continue;
    const todo: ListedTodo = toTodoView(db, row, principalId);
    if (watchCandidate(db, row)) {
      lookup ??= db.prepare(`SELECT substr(m.watch_id,-8) suffix,c.seq FROM watch_reminders m
        JOIN watches w USING(principal_id,scope_id,vault_binding,watch_id)
        JOIN watch_events e ON e.event_id=m.event_id AND e.watch_id=m.watch_id AND e.rule_version=m.rule_version
        JOIN watch_checks c ON c.watch_id=e.watch_id AND c.check_id=e.check_id AND c.rule_version=e.rule_version
        WHERE m.todo_id=? AND m.principal_id=? AND m.scope_id=? AND w.read_revoked=0 AND c.status='finished'`);
      const hint = lookup.get(row.todo_id, principalId, row.scope_id);
      if (hint) todo.watchHint = { suffix: String(hint.suffix), seq: Number(hint.seq) };
    }
    out.push(todo);
  }
  return out;
}

export function listPersonalTodos(
  db: DatabaseSync,
  params: { principalId: string; status?: TodoStatus | "ALL" },
): ListedTodo[] {
  const rows = (
    params.status && params.status !== "ALL"
      ? db
          .prepare(
            `SELECT * FROM personal_todos
              WHERE principal_id = ? AND status = ?
              ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END ASC, due_at ASC, created_at DESC`,
          )
          .all(params.principalId, params.status)
      : db
          .prepare(
            `SELECT * FROM personal_todos
              WHERE principal_id = ?
              ORDER BY CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END ASC,
                       CASE WHEN due_at IS NULL THEN 1 ELSE 0 END ASC,
                       due_at ASC, created_at DESC`,
          )
          .all(params.principalId)
  ) as unknown as PersonalTodoRow[];

  return localList(db, rows, params.principalId);
}

export function listActiveTodoReminders(db: DatabaseSync, principalId: string): ListedTodo[] {
  const rows = db.prepare(`
    SELECT * FROM personal_todos
    WHERE principal_id = ? AND status = 'OPEN' AND reminded_at IS NOT NULL
    ORDER BY remind_at, todo_id
  `).all(principalId) as unknown as PersonalTodoRow[];
  return localList(db, rows, principalId);
}

// Only the host can re-read the current originals and their parents.
// Keep a resolver per live database, never an authorization decision.
type WatchTodoAuthority = (owner: VaultOwner, watchId: string, delivering: boolean) => boolean;
const watchAuthorities = new WeakMap<DatabaseSync, WatchTodoAuthority>();
export function registerWatchTodoAuthority(db: DatabaseSync, check: WatchTodoAuthority) {
  watchAuthorities.set(db, check);
}

// Watch reminders have an additional read boundary. Historical databases,
// manual todos and ordinary radar reminders keep their original semantics.
function watchCandidate(db: DatabaseSync, row: PersonalTodoRow) {
  return row.todo_id.startsWith("todo:radar:") && Number(db.prepare("PRAGMA user_version").get()?.user_version) >= 24;
}

function watchTodoAllowed(db: DatabaseSync, row: PersonalTodoRow, delivering = false): boolean {
  if (!watchCandidate(db, row)) return true;
  const link = db.prepare(`SELECT w.watch_id,w.principal_id,w.scope_id,w.read_revoked,w.vault_binding,v.binding,
    w.active,w.rule_version,m.rule_version AS issued_version,e.status AS epoch_status
    FROM watch_reminders m LEFT JOIN watches w ON w.watch_id=m.watch_id
    LEFT JOIN vault_policy v ON v.principal_id=w.principal_id AND v.scope_id=w.scope_id
    LEFT JOIN runtime_epochs e ON e.runtime_epoch=w.runtime_epoch WHERE m.todo_id=?`).get(row.todo_id);
  if (!link) return true;
  if (link.principal_id !== row.principal_id || link.scope_id !== row.scope_id ||
      link.read_revoked !== 0 || link.vault_binding !== link.binding || link.epoch_status !== "ACTIVE" ||
      (delivering && (link.active !== 1 || link.rule_version !== link.issued_version))) return false;
  try {
    const owner = { principalId: row.principal_id, scopeId: row.scope_id, vaultBinding: String(link.vault_binding) };
    return watchAuthorities.get(db)?.(owner, String(link.watch_id), delivering) === true;
  } catch { return false; }
}

function canAccessTodo(db: DatabaseSync, row: PersonalTodoRow, principalId: string, delivering = false): boolean {
  return row.principal_id === principalId && hasActiveScopeAccess(db, row.scope_id, principalId) &&
    watchTodoAllowed(db, row, delivering);
}

export function fireDueTodoReminders(db: DatabaseSync, now: number): string[] {
  return withImmediateTx(db, () => {
    const due = db.prepare(`
      SELECT * FROM personal_todos
      WHERE status = 'OPEN' AND remind_at IS NOT NULL AND remind_at <= ? AND reminded_at IS NULL
      ORDER BY remind_at, todo_id
    `).all(now) as unknown as PersonalTodoRow[];
    const claim = db.prepare(`
      UPDATE personal_todos SET reminded_at = ?
      WHERE todo_id = ? AND principal_id = ? AND scope_id = ? AND version = ?
        AND status = 'OPEN' AND remind_at = ? AND reminded_at IS NULL
    `);
    const principals = new Set<string>();
    for (const row of due) {
      if (!canAccessTodo(db, row, row.principal_id, true)) continue;
      if (claim.run(now, row.todo_id, row.principal_id, row.scope_id, row.version, row.remind_at).changes !== 1) continue;
      const written = writeAuditEvent(db, {
        entityType: "personal_todo",
        entityId: row.todo_id,
        eventKey: "todo:reminder:" + row.todo_id + ":v" + row.version,
        eventType: "todo_reminder_fired",
        occurredAt: now,
        details: { principalId: row.principal_id, scopeId: row.scope_id, remindAt: row.remind_at },
      });
      if (!written) throw new Error("To-do reminder audit key already exists");
      principals.add(row.principal_id);
    }
    return [...principals];
  });
}

export function getAuthorizedPersonalTodo(
  db: DatabaseSync,
  params: { todoId: string; principalId: string },
): PersonalTodoView | null {
  const row = db.prepare("SELECT * FROM personal_todos WHERE todo_id = ?").get(params.todoId) as
    | PersonalTodoRow
    | undefined;
  if (!row || !canAccessTodo(db, row, params.principalId)) return null;
  return toTodoView(db, row, params.principalId);
}

export function updatePersonalTodo(
  db: DatabaseSync,
  params: {
    todoId: string;
    principalId: string;
    expectedVersion?: number;
    title?: string;
    notes?: string;
    dueAt?: number | null;
    remindAt?: number | null;
    snooze?: true;
    scopeId?: string;
    now: number;
  },
): { ok: true; todo: PersonalTodoView } | { ok: false; httpStatus: 400 | 403 | 404 | 409; code: string; message: string } {
  return withImmediateTx(db, () => {
    const row = db.prepare("SELECT * FROM personal_todos WHERE todo_id = ?").get(params.todoId) as
      | PersonalTodoRow
      | undefined;
    if (!row || !watchTodoAllowed(db, row)) {
      return { ok: false, httpStatus: 404, code: "todo_not_found", message: "To-do not found" };
    }
    if (row.principal_id !== params.principalId || (params.scopeId !== undefined && params.scopeId !== row.scope_id)) {
      return { ok: false, httpStatus: 403, code: "forbidden", message: "Not authorized for this to-do" };
    }
    const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(row.scope_id) as ScopeRow | undefined;
    if (!scope || scope.cancelled !== 0 || !isPrincipalAuthorizedForScope(scope, params.principalId)) {
      return { ok: false, httpStatus: 403, code: "scope_revoked", message: "Scope is no longer active" };
    }
    if (params.expectedVersion !== undefined && params.expectedVersion !== row.version) {
      return {
        ok: false,
        httpStatus: 409,
        code: "todo_version_conflict",
        message: `Expected version ${params.expectedVersion}, actual ${row.version}`,
      };
    }
    if (params.snooze && (row.status !== "OPEN" || row.reminded_at === null)) {
      return { ok: false, httpStatus: 409, code: "reminder_inactive", message: "To-do reminder is no longer active" };
    }
    const requestedReminder = params.snooze ? params.now + 3_600_000 : params.remindAt;
    if (!validReminderTime(requestedReminder)) {
      return { ok: false, httpStatus: 400, code: "invalid_remind_at", message: "remindAt must be an epoch millisecond timestamp or null" };
    }
    const nextRemindAt = requestedReminder === undefined ? row.remind_at : requestedReminder;
    const nextRemindedAt = params.snooze || nextRemindAt !== row.remind_at ? null : row.reminded_at;
    const nextTitle = params.title !== undefined ? params.title.trim() : row.title;
    if (!nextTitle) {
      return { ok: false, httpStatus: 400, code: "empty_title", message: "To-do title cannot be empty" };
    }
    const nextNotes = params.notes !== undefined ? params.notes.trim() : row.notes;
    const nextDueAt = params.dueAt !== undefined ? params.dueAt : row.due_at;

    const upd = db
      .prepare(
        `UPDATE personal_todos
            SET title = ?, notes = ?, due_at = ?, remind_at = ?, reminded_at = ?, version = version + 1, updated_at = ?
          WHERE todo_id = ? AND version = ?`,
      )
      .run(nextTitle, nextNotes, nextDueAt, nextRemindAt, nextRemindedAt, params.now, row.todo_id, row.version);
    if (Number(upd.changes) !== 1) {
      return { ok: false, httpStatus: 409, code: "todo_version_conflict", message: "Concurrent update detected" };
    }
    writeAuditEvent(db, {
      entityType: "personal_todo",
      entityId: row.todo_id,
      eventKey: `todo:update:${row.todo_id}:v${row.version + 1}`,
      eventType: params.snooze ? "todo_reminder_snoozed" : "todo_updated",
      occurredAt: params.now,
      details: { principalId: params.principalId, scopeId: row.scope_id, version: row.version + 1 },
    });
    const updated = db.prepare("SELECT * FROM personal_todos WHERE todo_id = ?").get(row.todo_id) as unknown as PersonalTodoRow;
    return { ok: true, todo: toTodoView(db, updated, params.principalId) };
  });
}

/**
 * Idempotent transition to DONE or OPEN: retrying complete on an already-DONE to-do
 * returns the same state (idempotentReplay = true).
 */
export function setPersonalTodoStatus(
  db: DatabaseSync,
  params: {
    todoId: string;
    principalId: string;
    status: TodoStatus;
    scopeId?: string;
    expectedVersion?: number;
    now: number;
  },
):
  | { ok: true; idempotentReplay: boolean; todo: PersonalTodoView }
  | { ok: false; httpStatus: 403 | 404 | 409; code: string; message: string } {
  return withImmediateTx(db, () => {
    const row = db.prepare("SELECT * FROM personal_todos WHERE todo_id = ?").get(params.todoId) as
      | PersonalTodoRow
      | undefined;
    if (!row || !watchTodoAllowed(db, row)) {
      return { ok: false, httpStatus: 404, code: "todo_not_found", message: "To-do not found" };
    }
    if (row.principal_id !== params.principalId || (params.scopeId !== undefined && params.scopeId !== row.scope_id)) {
      return { ok: false, httpStatus: 403, code: "forbidden", message: "Not authorized for this to-do" };
    }
    const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(row.scope_id) as ScopeRow | undefined;
    if (!scope || scope.cancelled !== 0 || !isPrincipalAuthorizedForScope(scope, params.principalId)) {
      return { ok: false, httpStatus: 403, code: "scope_revoked", message: "Scope is no longer active" };
    }
    // Idempotent retry when already in requested status
    if (row.status === params.status) {
      return { ok: true, idempotentReplay: true, todo: toTodoView(db, row, params.principalId) };
    }
    if (params.expectedVersion !== undefined && params.expectedVersion !== row.version) {
      return {
        ok: false,
        httpStatus: 409,
        code: "todo_version_conflict",
        message: `Expected version ${params.expectedVersion}, actual ${row.version}`,
      };
    }
    const completedAt = params.status === "DONE" ? params.now : null;
    const upd = db
      .prepare(
        `UPDATE personal_todos
            SET status = ?, completed_at = ?, version = version + 1, updated_at = ?
          WHERE todo_id = ? AND version = ?`,
      )
      .run(params.status, completedAt, params.now, row.todo_id, row.version);
    if (Number(upd.changes) !== 1) {
      return { ok: false, httpStatus: 409, code: "todo_version_conflict", message: "Concurrent status change" };
    }
    writeAuditEvent(db, {
      entityType: "personal_todo",
      entityId: row.todo_id,
      eventKey: `todo:${params.status.toLowerCase()}:${row.todo_id}:v${row.version + 1}`,
      eventType: params.status === "DONE" ? "todo_completed" : "todo_reopened",
      occurredAt: params.now,
      details: { principalId: params.principalId, scopeId: row.scope_id, version: row.version + 1 },
    });
    const updated = db.prepare("SELECT * FROM personal_todos WHERE todo_id = ?").get(row.todo_id) as unknown as PersonalTodoRow;
    return { ok: true, idempotentReplay: false, todo: toTodoView(db, updated, params.principalId) };
  });
}
