import {
  createPersonalTodo,
  getAuthorizedPersonalTodo,
  listPersonalTodos,
  setPersonalTodoStatus,
  updatePersonalTodo,
  type TodoStatus,
} from "../governance/todos.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerTodos(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn">) {
  const { config, nowFn } = services;

  // --- §3.4 Personal To-Dos ---
  app.get("/api/todos", (c) => {
    const session = c.get("authSession");
    const statusParam = c.req.query("status");
    const status: TodoStatus | "ALL" =
      statusParam === "OPEN" || statusParam === "DONE" ? statusParam : "ALL";
    const todos = listPersonalTodos(config.host.govDb, {
      principalId: session.principalId,
      status,
    });
    return c.json({ ok: true, todos });
  });

  app.post("/api/todos", async (c) => {
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      notes?: string;
      dueAt?: number | null;
      remindAt?: number | null;
      scopeId?: string;
      sourceConversationId?: string | null;
      sourceLabel?: string | null;
    };
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    const res = createPersonalTodo(config.host.govDb, {
      principalId: session.principalId,
      scopeId,
      title: body.title ?? "",
      notes: body.notes,
      dueAt: body.dueAt ?? null,
      remindAt: body.remindAt,
      sourceConversationId: body.sourceConversationId ?? null,
      sourceRuntimeEpoch: body.sourceConversationId ? config.host.runtimeEpoch : null,
      sourceLabel: body.sourceLabel ?? null,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    return c.json({ ok: true, todo: res.todo });
  });

  app.patch("/api/todos/:id", async (c) => {
    const session = c.get("authSession");
    const todoId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      expectedVersion?: number;
      title?: string;
      notes?: string;
      dueAt?: number | null;
      remindAt?: number | null;
    };
    const res = updatePersonalTodo(config.host.govDb, {
      todoId,
      principalId: session.principalId,
      expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
      title: body.title,
      notes: body.notes,
      dueAt: body.dueAt,
      remindAt: body.remindAt,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    return c.json({ ok: true, todo: res.todo });
  });

  app.post("/api/todos/:id/snooze", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { expectedVersion?: number };
    const res = updatePersonalTodo(config.host.govDb, {
      todoId: c.req.param("id"),
      principalId: c.get("authSession").principalId,
      expectedVersion: body?.expectedVersion,
      snooze: true,
      now: nowFn(),
    });
    if (!res.ok) return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    return c.json({ ok: true, todo: res.todo });
  });

  app.post("/api/todos/:id/follow-up", async (c) => {
    const principalId = c.get("authSession").principalId;
    const target = { todoId: c.req.param("id"), principalId };
    const todo = getAuthorizedPersonalTodo(config.host.govDb, target);
    if (!todo) return c.json({ ok: false, error: "forbidden" }, 403);
    if (!todo.reminderDue) return c.json({ ok: false, error: "提醒已更新，请刷新收件箱。" }, 409);
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "宿主暂未准备就绪。" }, 503);
    if (config.host.config.modelSlots.length === 0) {
      return c.json({ ok: false, error: "请先配置模型。" }, 409);
    }
    const runtimeEpoch = config.host.runtimeEpoch;
    const conversation = await config.host.createManagedConversation({ principalId, scopeId: todo.scopeId });
    const conversationId = String(conversation.id);
    const current = getAuthorizedPersonalTodo(config.host.govDb, target);
    if (!current) return c.json({ ok: false, error: "forbidden" }, 403);
    if (!current.reminderDue || current.version !== todo.version) {
      return c.json({ ok: false, error: "提醒已更新，请刷新收件箱。" }, 409);
    }
    const res = await config.host.submitChatCommand({
      principalId, runtimeEpoch, conversationId,
      chatKey: "todo-follow-up:" + conversationId,
      content: "请协助我跟进这项个人待办。以下是待办内容：" +
        JSON.stringify({ title: current.title, notes: current.notes }),
    });
    if (!res.ok) return c.json({ ok: false, error: res.message ?? res.code }, res.httpStatus);
    return c.json({ ok: true, conversationId, runtimeEpoch });
  });

  app.post("/api/todos/:id/status", async (c) => {
    const session = c.get("authSession");
    const todoId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      status?: TodoStatus;
      expectedVersion?: number;
    };
    if (body.status !== "OPEN" && body.status !== "DONE") {
      return c.json({ ok: false, code: "invalid_status", error: "status must be OPEN or DONE" }, 400);
    }
    const res = setPersonalTodoStatus(config.host.govDb, {
      todoId,
      principalId: session.principalId,
      status: body.status,
      expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.message }, res.httpStatus);
    }
    return c.json({ ok: true, idempotentReplay: res.idempotentReplay, todo: res.todo });
  });
}
