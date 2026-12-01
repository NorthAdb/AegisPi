import type { DatabaseSync } from "node:sqlite";
import { fireDueTodoReminders } from "../../governance/todos.ts";

interface TodoReminderPollerOptions {
  govDb: DatabaseSync;
  now: () => number;
  pollIntervalMs?: number;
  onFired: (principalId: string) => void;
}

export class TodoReminderPoller {
  #timer: NodeJS.Timeout | undefined;
  readonly #options: TodoReminderPollerOptions;

  constructor(options: TodoReminderPollerOptions) {
    this.#options = options;
  }

  start(): void {
    this.#timer ??= setInterval(() => {
      // A failed scan rolls back, so the next tick can claim the same reminders.
      try {
        this.pollOnce();
      } catch {
        return;
      }
    }, this.#options.pollIntervalMs ?? 30_000);
    this.#timer.unref();
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  pollOnce(): void {
    for (const principalId of fireDueTodoReminders(this.#options.govDb, this.#options.now())) {
      this.#options.onFired(principalId);
    }
  }
}
