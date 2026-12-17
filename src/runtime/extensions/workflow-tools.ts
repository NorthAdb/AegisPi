import { defineTool, type ToolExecutionResult } from "@earendil-works/pi-durable";
import {
createOrUpdateRoutineDraft,
createRoutineWithGovernance,
parseNaturalLanguageRoutine,
type RoutineScheduleSpec,
type RoutineSkipCondition,
} from "../../capabilities/timers/routines.ts";
import { hasStageTwoCapabilities } from "../../governance/credentials.ts";
import { createDecisionTool } from "./decision-tool.ts";
import { createPersonalTodo, setPersonalTodoStatus, updatePersonalTodo } from "../../governance/todos.ts";
import type { AegisPolicyExtensionOptions, ResolveAuth } from "./policy-options.ts";

export function createWorkflowTools(
  options: AegisPolicyExtensionOptions,
  resolveAuth: ResolveAuth,
  nowFn: () => number,
) {
  const routineCreateTool = defineTool({
    name: "routine_create",
    description: "Parse a natural language routine and register it if a valid Tier 1 remembered rule authorizes it; otherwise returns a preview requiring explicit confirmation.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string" },
        timezone: { type: "string" },
      },
      required: ["text"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { text: string; timezone?: string };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const now = nowFn();
      const preview = parseNaturalLanguageRoutine(options.govDb, {
        text: typed.text,
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        timezone: typed.timezone,
        now,
      });
      if (preview.requiresConfirmation) {
        if (hasStageTwoCapabilities(options.egressPolicy?.stage)) {
          const draft = createOrUpdateRoutineDraft(options.govDb, {
            ...auth, conversationId, runtimeEpoch: options.getRuntimeEpoch(),
            text: typed.text, timezone: typed.timezone, sourceKind: "chat", now,
          });
          if (draft.ok) options.onGovernanceMutated?.(conversationId, "routine_draft_updated");
          return { isError: !draft.ok, output: [{ type: "text", text: JSON.stringify(draft) }] };
        }
        return {
          isError: true,
          output: [
            {
              type: "text",
              text: JSON.stringify({
                code: "tier1_confirmation_required",
                message: "创建并启用例程需要 Tier 1 人工确认（或在规则台启用记住规则）。请在视图②确认预览。",
                preview,
              }),
            },
          ],
        };
      }
      const created = createRoutineWithGovernance(options.govDb, {
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        name: preview.name,
        prompt: preview.prompt,
        timezone: preview.timezone,
        scheduleSpec: preview.scheduleSpec,
        skipCondition: preview.skipCondition,
        nextRunUtcMs: preview.nextRunUtcMs,
        confirmed: false,
        now,
      });
      if (!created.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: JSON.stringify({ code: created.code, message: created.reason, preview }) }],
        };
      }
      options.onGovernanceMutated?.(conversationId, "routine_created");
      return {
        output: [{ type: "text", text: JSON.stringify({ ok: true, routine: created.routine, ruleUsedId: created.ruleUsedId }) }],
      };
    },
  });

  const askUserDecisionTool = createDecisionTool(options, resolveAuth, nowFn);

  const routineDraftProposeTool = defineTool({
    name: "routine_draft_propose",
    description:
      "Create or iteratively update a host-persisted routine draft card in the current conversation. Ends the turn normally so the user can review, revise, or confirm.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        draftId: { type: "string" },
        expectedVersion: { type: "number" },
        text: { type: "string" },
        name: { type: "string" },
        prompt: { type: "string" },
        timezone: { type: "string" },
        scheduleSpec: { type: "object" },
        skipCondition: { type: "object" },
      },
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as {
        draftId?: string;
        expectedVersion?: number;
        text?: string;
        name?: string;
        prompt?: string;
        timezone?: string;
        scheduleSpec?: RoutineScheduleSpec;
        skipCondition?: RoutineSkipCondition | null;
      };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const res = createOrUpdateRoutineDraft(options.govDb, {
        draftId: typed.draftId,
        expectedVersion: typed.expectedVersion,
        runtimeEpoch: options.getRuntimeEpoch(),
        conversationId,
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        text: typed.text,
        name: typed.name,
        prompt: typed.prompt,
        timezone: typed.timezone,
        scheduleSpec: typed.scheduleSpec,
        skipCondition: typed.skipCondition,
        sourceKind: "chat",
        now: nowFn(),
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: JSON.stringify({ ok: false, code: res.code, message: res.message }) }],
        };
      }
      options.onGovernanceMutated?.(conversationId, "routine_draft_updated");
      return {
        output: [{ type: "text", text: JSON.stringify({ ok: true, draft: res.draft }) }],
      };
    },
  });

  const todoCreateTool = defineTool({
    name: "todo_create",
    description: "Create a personal to-do item linked to the current conversation.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        notes: { type: "string" },
        dueAt: { type: "number" },
        remindAt: { type: "integer", description: "Optional Unix timestamp in milliseconds." },
      },
      required: ["title"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { title: string; notes?: string; dueAt?: number; remindAt?: number };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const res = createPersonalTodo(options.govDb, {
        principalId: auth.principalId,
        scopeId: auth.scopeId,
        title: typed.title,
        notes: typed.notes,
        dueAt: typed.dueAt ?? null,
        remindAt: typed.remindAt,
        sourceConversationId: conversationId,
        sourceRuntimeEpoch: options.getRuntimeEpoch(),
        sourceLabel: `对话 #${conversationId}`,
        now: nowFn(),
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: JSON.stringify({ ok: false, code: res.code, message: res.message }) }],
        };
      }
      options.onGovernanceMutated?.(conversationId, "todo_created");
      return { output: [{ type: "text", text: JSON.stringify({ ok: true, todo: res.todo }) }] };
    },
  });

  const todoSetReminderTool = defineTool({
    name: "todo_set_reminder",
    description: "Set an existing personal to-do reminder in the current scope. Pass null to clear it.",
    replay: "unsafe",
    parameters: {
      type: "object",
      properties: {
        todoId: { type: "string" },
        remindAt: { type: ["integer", "null"], description: "Unix timestamp in milliseconds, or null to clear." },
      },
      required: ["todoId", "remindAt"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const { todoId, remindAt } = args as { todoId: string; remindAt: number | null };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const res = updatePersonalTodo(options.govDb, {
        todoId, remindAt, principalId: auth.principalId, scopeId: auth.scopeId, now: nowFn(),
      });
      if (res.ok) options.onGovernanceMutated?.(conversationId, "todo_updated");
      const response = res.ok ? res : { ok: false, code: res.code, message: res.message };
      return { isError: !res.ok, output: [{ type: "text", text: JSON.stringify(response) }] };
    },
  });

  const todoCompleteTool = defineTool({
    name: "todo_complete",
    description: "Mark a specific personal to-do item as DONE (idempotent).",
    replay: "safe",
    parameters: {
      type: "object",
      properties: {
        todoId: { type: "string" },
      },
      required: ["todoId"],
    },
    async execute(args, api): Promise<ToolExecutionResult> {
      const typed = args as { todoId: string };
      const conversationId = String(api.conversationId);
      const auth = resolveAuth(conversationId);
      const res = setPersonalTodoStatus(options.govDb, {
        todoId: typed.todoId,
        principalId: auth.principalId,
        status: "DONE",
        scopeId: auth.scopeId,
        now: nowFn(),
      });
      if (!res.ok) {
        return {
          isError: true,
          output: [{ type: "text", text: JSON.stringify({ ok: false, code: res.code, message: res.message }) }],
        };
      }
      options.onGovernanceMutated?.(conversationId, "todo_completed");
      return {
        output: [
          {
            type: "text",
            text: JSON.stringify({ ok: true, idempotentReplay: res.idempotentReplay, todo: res.todo }),
          },
        ],
      };
    },
  });

  return {
    routineCreateTool,
    tools: [askUserDecisionTool, routineDraftProposeTool, todoCreateTool, todoSetReminderTool, todoCompleteTool],
  };
}
