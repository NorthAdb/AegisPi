import { useCallback, useEffect, useRef, useState } from "react";
import { api, type PersonalTodoView } from "../client/api";
import { subscribeAppEvents } from "../client/events";

// A reminder leaving the SSE set can mean snooze, completion or loss
// of access. Only the authorized list can decide which rows remain.
function sameWatch(todo: PersonalTodoView, byId: Map<string, PersonalTodoView>) {
  const other = byId.get(todo.todoId)?.watchHint;
  return Boolean(other && todo.watchHint && other.suffix === todo.watchHint.suffix && other.seq === todo.watchHint.seq);
}

export function usePersonalTodos(alerts: PersonalTodoView[], showing: boolean, editing: PersonalTodoView | null) {
  const [rows, setRows] = useState<PersonalTodoView[]>([]);
  const pending = useRef<AbortController | undefined>(undefined);
  const clearWatches = useCallback(() => {
    pending.current?.abort();
    pending.current = undefined;
    setRows(old => old.filter(row => !row.watchHint));
  }, []);
  const refreshTodos = useCallback(async () => {
    if (document.hidden || !navigator.onLine) return clearWatches();
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const timeout = window.setTimeout(() => {
      if (pending.current === request) clearWatches();
    }, 5000);
    try {
      const { data } = await api.listTodos("ALL", request.signal);
      if (request.signal.aborted) return;
      if (data.ok) setRows(data.todos);
      else clearWatches();
    } catch {
      if (!request.signal.aborted) clearWatches();
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === request) pending.current = undefined;
    }
  }, [clearWatches]);

  const previous = useRef(alerts);
  useEffect(() => {
    const prior = previous.current;
    previous.current = alerts;
    if (prior !== alerts && (prior.some(r => r.watchHint) || alerts.some(r => r.watchHint))) void refreshTodos();
  }, [alerts, refreshTodos]);

  const wasShowing = useRef(showing);
  useEffect(() => {
    if (showing && !wasShowing.current) void refreshTodos();
    wasShowing.current = showing;
  }, [showing, refreshTodos]);
  const hasRows = rows.some(r => r.watchHint) || Boolean(editing?.watchHint);
  const hasWatch = hasRows || alerts.some(r => r.watchHint);
  useEffect(() => {
    const refresh = () => { if (showing || hasWatch) void refreshTodos(); };
    const stop = subscribeAppEvents(["watch_updated", "open", "cognitive_snapshot"], refresh);
    const lost = subscribeAppEvents(["error"], clearWatches);
    const onVisibility = () => { if (document.hidden) clearWatches(); else refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("offline", clearWatches);
    window.addEventListener("pagehide", clearWatches);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("online", refresh);
    return () => {
      stop();
      lost();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("offline", clearWatches);
      window.removeEventListener("pagehide", clearWatches);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [clearWatches, refreshTodos, hasWatch, showing]);
  useEffect(() => () => pending.current?.abort(), []);

  // Completed and snoozed entries need not generate another reminder
  // event. Recheck only on their visible page, never replay a mutation.
  useEffect(() => {
    if (!showing || !hasRows) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && navigator.onLine && !pending.current) void refreshTodos();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [showing, hasRows, refreshTodos]);

  // Hide a mismatched pair while the authorized list catches up. A
  // legitimate snooze or completion will appear in that list, not as an
  // active reminder. Local edits on unrelated tasks never depend on SSE.
  const currentAlerts = new Map(alerts.map(r => [r.todoId, r]));
  const currentRows = new Map(rows.map(r => [r.todoId, r]));
  const todos = rows.filter(row => !row.watchHint || !row.reminderDue || sameWatch(row, currentAlerts));
  const reminders = alerts.filter(row => !row.watchHint ||
    (currentRows.get(row.todoId)?.reminderDue && sameWatch(row, currentRows)));
  const lostEditor = Boolean(editing?.watchHint && !sameWatch(editing, currentRows));
  const maskEditor = lostEditor || Boolean(editing?.watchHint && currentRows.get(editing.todoId)?.reminderDue &&
    !sameWatch(editing, currentAlerts));
  return { todos, reminders, refreshTodos, lostEditor, maskEditor };
}
