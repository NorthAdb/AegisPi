import type { DatabaseSync } from "node:sqlite";
import { hasConversationAccess } from "./access.ts";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "./approvals.ts";
import { mintId } from "./canonical.ts";
import { withImmediateTx, writeAuditEvent } from "./db.ts";
import { verifyProposalSourcesReadAuthorized } from "./policy.ts";

export type TodoStatus = "OPEN" | "DONE";

export interface PersonalTodoRow {
  todo_id: string;
  principal_id: string;
  scope_id: string;
  title: string;
  notes: string;
  due_at: number | null;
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
  return Boolean(row && hasConversationAccess(db, target) &&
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

export function createPersonalTodo(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    title: string;
    notes?: string;
    dueAt?: number | null;
    sourceConversationId?: string | null;
    sourceRuntimeEpoch?: string | null;
    sourceLabel?: string | null;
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
  const todoId = mintId("todo");
  const row = withImmediateTx(db, () => {
    db.prepare(
      `INSERT INTO personal_todos(
         todo_id, principal_id, scope_id, title, notes, due_at, status,
         source_conversation_id, source_runtime_epoch, source_label,
         version, completed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, 1, NULL, ?, ?)`,
    ).run(
      todoId,
      params.principalId,
      params.scopeId,
      title,
      (params.notes ?? "").trim(),
      params.dueAt ?? null,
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
  });
  return { ok: true, todo: toTodoView(db, row, params.principalId) };
}

export function listPersonalTodos(
  db: DatabaseSync,
  params: { principalId: string; status?: TodoStatus | "ALL" },
): PersonalTodoView[] {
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

  const out: PersonalTodoView[] = [];
  for (const row of rows) {
    const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(row.scope_id) as ScopeRow | undefined;
    if (!scope || scope.cancelled !== 0 || !isPrincipalAuthorizedForScope(scope, params.principalId)) {
      continue;
    }
    out.push(toTodoView(db, row, params.principalId));
  }
  return out;
}

export function getAuthorizedPersonalTodo(
  db: DatabaseSync,
  params: { todoId: string; principalId: string },
): PersonalTodoView | null {
  const row = db.prepare("SELECT * FROM personal_todos WHERE todo_id = ?").get(params.todoId) as
    | PersonalTodoRow
    | undefined;
  if (!row || row.principal_id !== params.principalId) return null;
  const scope = db.prepare("SELECT * FROM scopes WHERE scope_id = ?").get(row.scope_id) as ScopeRow | undefined;
  if (!scope || scope.cancelled !== 0 || !isPrincipalAuthorizedForScope(scope, params.principalId)) {
    return null;
  }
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
    now: number;
  },
): { ok: true; todo: PersonalTodoView } | { ok: false; httpStatus: 400 | 403 | 404 | 409; code: string; message: string } {
  return withImmediateTx(db, () => {
    const row = db.prepare("SELECT * FROM personal_todos WHERE todo_id = ?").get(params.todoId) as
      | PersonalTodoRow
      | undefined;
    if (!row) return { ok: false, httpStatus: 404, code: "todo_not_found", message: "To-do not found" };
    if (row.principal_id !== params.principalId) {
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
    const nextTitle = params.title !== undefined ? params.title.trim() : row.title;
    if (!nextTitle) {
      return { ok: false, httpStatus: 400, code: "empty_title", message: "To-do title cannot be empty" };
    }
    const nextNotes = params.notes !== undefined ? params.notes.trim() : row.notes;
    const nextDueAt = params.dueAt !== undefined ? params.dueAt : row.due_at;

    const upd = db
      .prepare(
        `UPDATE personal_todos
            SET title = ?, notes = ?, due_at = ?, version = version + 1, updated_at = ?
          WHERE todo_id = ? AND version = ?`,
      )
      .run(nextTitle, nextNotes, nextDueAt, params.now, row.todo_id, row.version);
    if (Number(upd.changes) !== 1) {
      return { ok: false, httpStatus: 409, code: "todo_version_conflict", message: "Concurrent update detected" };
    }
    writeAuditEvent(db, {
      entityType: "personal_todo",
      entityId: row.todo_id,
      eventKey: `todo:update:${row.todo_id}:v${row.version + 1}`,
      eventType: "todo_updated",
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
    if (!row) return { ok: false, httpStatus: 404, code: "todo_not_found", message: "To-do not found" };
    if (row.principal_id !== params.principalId) {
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
