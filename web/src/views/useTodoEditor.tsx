import { useCallback, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { api, type PersonalTodoView } from "../client/api";
import { localInput } from "./workbenchFormat";

// The editor survives tab changes. An old save must not reset a newer edit.
export function useTodoEditor(onToast: (message: string) => void) {
  const editEpoch = useRef(0);
  const [newTodoTitle, setNewTodoTitle] = useState("");
  const [newTodoDue, setNewTodoDue] = useState("");
  const [newTodoReminder, setNewTodoReminder] = useState("");
  const [editingTodo, setEditingTodo] = useState<PersonalTodoView | null>(null);
  const [savingTodo, setSavingTodo] = useState(false);
  const resetTodoForm = useCallback(() => {
    editEpoch.current++;
    setEditingTodo(null);
    setNewTodoTitle("");
    setNewTodoDue("");
    setNewTodoReminder("");
  }, []);

  function editTodo(t: PersonalTodoView) {
    editEpoch.current++;
    setEditingTodo(t);
    setNewTodoTitle(t.title);
    setNewTodoReminder(localInput(t.remindAt));
    setNewTodoDue(t.dueAt === null ? "" : new Date(t.dueAt).toLocaleDateString("sv-SE"));
  }

  const renderTodoForm = (loadGovernance: () => Promise<void>) => (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!newTodoTitle.trim() || savingTodo) return;
        const epoch = editEpoch.current;
        setSavingTodo(true);
        try {
          const params = {
            title: newTodoTitle.trim(),
            dueAt: newTodoDue ? Date.parse(`${newTodoDue}T00:00:00`) : null,
            remindAt: editingTodo && newTodoReminder === localInput(editingTodo.remindAt)
              ? editingTodo.remindAt : newTodoReminder ? Date.parse(newTodoReminder) : null,
          };
          const res = editingTodo
            ? await api.updateTodo(editingTodo.todoId, { ...params, expectedVersion: editingTodo.version })
            : await api.createTodo(params);
          if (epoch !== editEpoch.current) return;
          if (res.data.ok) {
            resetTodoForm();
            onToast(editingTodo ? "已保存待办" : "已添加个人待办");
            await loadGovernance();
          } else {
            onToast(res.data.error ?? "保存待办失败");
          }
        } finally {
          setSavingTodo(false);
        }
      }}
      className="bg-surface border border-line rounded-xl p-3 flex flex-wrap items-end gap-2 text-xs"
    >
      <input
        type="text"
        data-todo-title-input
        value={newTodoTitle}
        onChange={(e) => setNewTodoTitle(e.target.value)}
        placeholder="新增个人待办…"
        className="flex-1 min-w-[180px] rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs text-ink"
      />
      <label className="grid gap-1 text-xs text-muted">
        到期日期
        <input type="date" aria-label="待办到期日期" value={newTodoDue} onChange={(e) => setNewTodoDue(e.target.value)}
          className="rounded-lg border border-line bg-canvas px-2 py-1.5 text-xs text-ink" />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        提醒时间
        <input type="datetime-local" aria-label="提醒时间" value={newTodoReminder} onChange={(e) => setNewTodoReminder(e.target.value)}
          className="rounded-lg border border-line bg-canvas px-2 py-1.5 text-xs text-ink" />
      </label>
      <Button hierarchy="primary" type="submit" data-action="add-todo" disabled={savingTodo}
        className="px-3.5 py-1.5 rounded-lg text-xs font-medium">
        {editingTodo ? "保存待办" : "添加待办"}
      </Button>
      {editingTodo && <Button hierarchy="tertiary" type="button" onClick={resetTodoForm}>取消编辑</Button>}
    </form>
  );
  return { editingTodo, editTodo, resetTodoForm, renderTodoForm };
}
