import { streamSSE } from "hono/streaming";
import { cognitiveConsole, type CognitiveEvent, memoryConsole } from "../runtime/console-facade.ts";
import { sha256Hex } from "../governance/canonical.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import { listActiveTodoReminders } from "../governance/todos.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerAppEvents(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "workflowEnabled" | "todoStreams" | "memoryScope" | "stageThreeMemory" | "isMemoryClosing">) {
  const { config, nowFn, workflowEnabled, todoStreams, memoryScope, stageThreeMemory, isMemoryClosing } = services;

  app.get("/api/events", (c) => {
    if (!workflowEnabled) return c.json({ error: "stage2_required" }, 404);
    const session = c.get("authSession");
    const epoch = config.host.runtimeEpoch;
    c.header("cache-control", "no-store");
    return streamSSE(c, async (stream) => {
      let wake: (() => void) | undefined;
      const abort = () => stream.abort();
      todoStreams.set(abort, session.tokenDigest);
      stream.onAbort(() => wake?.());
      const off = config.host.onTodoRemindersFired((principalId) => {
        if (principalId === session.principalId) wake?.();
      });
      const scopeId = c.req.query("scopeId") ?? memoryScope;
      const canAccessScope = () => hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId);
      const vaultBinding = () => {
        if (!config.cognitive || !canAccessScope()) return undefined;
        try { return cognitiveConsole(config.cognitive, session.principalId, scopeId).owner.vaultBinding; }
        catch { return undefined; }
      };
      const pending = new Map<string, { event: CognitiveEvent; id: string }>();
      let binding = vaultBinding();
      const offCognitive = config.cognitive?.subscribe((owner, event, id) => {
        if (binding === undefined || owner.principalId !== session.principalId ||
            owner.scopeId !== scopeId || owner.vaultBinding !== binding) return;
        if (pending.size >= 100) { abort(); return; }
        pending.set(event + ":" + id, { event, id });
        wake?.();
      });
      let memoryDigest: string | undefined;
      let memoryCheckAt = 0;
      let previous: Map<string, string> | undefined;
      const routineWatermark = config.host.govDb.prepare("SELECT coalesce(max(seq), 0) AS seq FROM audit_events");
      let routineCursor = Number(routineWatermark.get()?.seq);
      const routineNotices = config.host.govDb.prepare(`
        SELECT a.seq, r.routine_id, r.scope_id, r.name, json_extract(a.details_json, '$.code') AS code
          FROM audit_events a JOIN routines r ON r.routine_id = a.entity_id
         WHERE a.event_type = 'routine_failure_notified' AND a.seq > ? AND r.principal_id = ?
         ORDER BY a.seq LIMIT 50`);
      let heartbeatAt = Date.now() + 15_000;
      try {
        while (!stream.aborted && config.host.runtimeEpoch === epoch) {
          const live = config.host.govDb.prepare(
            "SELECT 1 FROM sessions WHERE token_digest = ? AND revoked_at IS NULL AND expires_at > ?",
          ).get(session.tokenDigest, nowFn());
          if (!live) break;
          const reminders = listActiveTodoReminders(config.host.govDb, session.principalId);
          if (!previous) await stream.writeSSE({ event: "todo_snapshot", data: JSON.stringify({ reminders }) });
          const activeBinding = vaultBinding();
          const bindingChanged = activeBinding !== binding;
          if (bindingChanged) {
            pending.clear();
            binding = activeBinding;
          }
          if (binding !== undefined && (!previous || bindingChanged)) {
            await stream.writeSSE({ event: "cognitive_snapshot", data: JSON.stringify({ scopeId }) });
          }
          const events = [...pending.values()];
          pending.clear();
          for (const { event, id } of events) {
            if (stream.aborted || vaultBinding() !== binding) break;
            await stream.writeSSE({ event, data: event === "research_updated" || event === "watch_updated" ? "{}" : JSON.stringify({ id, scopeId }) });
          }
          if (stageThreeMemory && !isMemoryClosing() && Date.now() >= memoryCheckAt) {
            memoryCheckAt = Date.now() + 1_000;
            if (canAccessScope()) {
              const memory = memoryConsole(config.host, session.principalId, scopeId, nowFn());
              const digest = sha256Hex(JSON.stringify([memory.revision(), memory.review()]));
              if (digest !== memoryDigest) {
                memoryDigest = digest;
                await stream.writeSSE({ event: "memory_updated", data: JSON.stringify({ scopeId }) });
              }
            } else {
              memoryDigest = undefined;
            }
          }
          const current = new Map(reminders.map((todo) => [todo.todoId, JSON.stringify(todo)]));
          if (previous) {
            const upsert = reminders.filter((todo) => previous!.get(todo.todoId) !== current.get(todo.todoId));
            const remove = [...previous.keys()].filter((id) => !current.has(id));
            if (upsert.length || remove.length) {
              await stream.writeSSE({ event: "todo_reminder", data: JSON.stringify({ upsert, remove }) });
            } else if (Date.now() >= heartbeatAt) {
              await stream.writeSSE({ event: "heartbeat", data: "{}" });
              heartbeatAt = Date.now() + 15_000;
            }
          }
          previous = current;
          const watermark = Number(routineWatermark.get()?.seq);
          const notices = watermark > routineCursor ? routineNotices.all(routineCursor, session.principalId) : [];
          for (const notice of notices) {
            routineCursor = Number(notice.seq);
            if (!hasActiveScopeAccess(config.host.govDb, String(notice.scope_id), session.principalId)) continue;
            await stream.writeSSE({ event: "routine_failure",
              data: JSON.stringify({ routineId: notice.routine_id, name: notice.name, code: notice.code }) });
          }
          if (notices.length < 50) routineCursor = watermark;
          if (stream.aborted) break;
          if (pending.size) continue;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => wake?.(), 1000);
            wake = () => {
              clearTimeout(timer);
              wake = undefined;
              resolve();
            };
          });
        }
      } finally {
        off();
        offCognitive?.();
        todoStreams.delete(abort);
      }
    });
  });
}
