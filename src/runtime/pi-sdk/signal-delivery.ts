import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Harness, TaskId } from "@earendil-works/pi-durable";
import type { DatabaseSync } from "node:sqlite";
import { canonicalJson } from "../../governance/canonical.ts";
import { hasStageTwoCapabilities } from "../../governance/credentials.ts";
import { listPendingDecisionOutboxItems, recordDecisionOutboxOutcome } from "../../governance/decisions.ts";
import {
  listPendingOutboxItems, recordOutboxDeliveryOutcome, type DuplicateCheckOutcome,
  type SignalOutboxItem,
} from "../../governance/signal-outbox.ts";
import { AegisApprovalSignal } from "../extensions/aegis-policy.ts";
import { AegisDecisionSignal } from "../extensions/decision-tool.ts";
import type { AegisHostConfig, ConversationLiveChange } from "../harness.ts";

export interface OutboxDeliveryResult {
  approvalId: string;
  signalKey: string;
  sdkResult: string;
  duplicateCheck?: DuplicateCheckOutcome;
  action: string;
}

/**
 * Inspects Pi's persisted task memos to verify whether a previously delivered signal
 * under (signalName, key) matches the expected canonical JSON payload.
 */
function verifyDuplicateSignalValue(
  memos: Readonly<Record<string, unknown>> | undefined,
  signalName: string,
  deliveryKey: string,
  expectedPayload: Record<string, unknown>,
): DuplicateCheckOutcome {
  if (!memos) return "unverifiable";
  const memoKey = `pi.signal.${signalName}/${deliveryKey}`;
  const stored = memos[memoKey];
  if (!stored || typeof stored !== "object" || !("value" in stored)) {
    return "unverifiable";
  }
  const storedVal = (stored as { value: unknown }).value;
  try {
    return canonicalJson(storedVal) === canonicalJson(expectedPayload) ? "matched" : "conflict";
  } catch {
    return "unverifiable";
  }
}

type Approval = Pick<SignalOutboxItem, "approval_id" | "signal_key" | "proposal_id" | "revision" |
  "approval_state" | "runtime_epoch" | "tool_task_id">;

function approvalDelivery(item: Approval, task: Awaited<ReturnType<Harness["getTask"]>>) {
  const prefix = `sig:${item.runtime_epoch}:${item.proposal_id}:r`;
  const awaited = task?.state.status === "sleeping"
    ? task.state.signals?.find((s) => s.signal === AegisApprovalSignal.name && s.key.startsWith(prefix))
    : undefined;
  return {
    deliveryKey: awaited?.key ?? item.signal_key,
    payload: { approvalId: item.approval_id, decision: item.approval_state, revision: item.revision },
  };
}

async function sendApproval(harness: Harness, tid: TaskId, delivery: ReturnType<typeof approvalDelivery>,
  beforeAck?: AegisHostConfig["onAfterSignalBeforeAck"]) {
  const { deliveryKey, payload } = delivery;
  const sdkResult = await harness.signal(tid, AegisApprovalSignal, deliveryKey, payload, BACKGROUND_CONTEXT);
  if (beforeAck) await beforeAck({ approvalId: payload.approvalId, sdkResult });
  if (sdkResult !== "duplicate") return { sdkResult, duplicateCheck: undefined };
  const latest = await harness.getTask(tid, BACKGROUND_CONTEXT);
  const memos = latest && "memos" in latest ? latest.memos : undefined;
  return { sdkResult, duplicateCheck: verifyDuplicateSignalValue(memos, AegisApprovalSignal.name, deliveryKey, payload) };
}

export async function replayApprovalSignal(govDb: DatabaseSync, harness: Harness, approvalId: string) {
  const row = govDb.prepare(`SELECT o.approval_id, o.signal_key, a.proposal_id, a.revision,
           a.state AS approval_state, p.runtime_epoch, p.tool_task_id
      FROM signal_outbox o
      JOIN approvals a ON a.approval_id = o.approval_id
      JOIN proposals p ON p.proposal_id = a.proposal_id
     WHERE o.approval_id = ?`).get(approvalId) as Approval | undefined;
  if (!row) throw new Error(`No signal_outbox row found for approval ${approvalId}`);
  const tid = Number(row.tool_task_id) as TaskId;
  const delivery = approvalDelivery(row, await harness.getTask(tid, BACKGROUND_CONTEXT));
  const { sdkResult, duplicateCheck } = await sendApproval(harness, tid, delivery);
  const outbox =
    (govDb.prepare("SELECT * FROM signal_outbox WHERE approval_id = ?").get(approvalId) as
      | Record<string, unknown>
      | undefined) ?? null;
  const effect =
    (govDb.prepare("SELECT * FROM effects WHERE approval_id = ?").get(approvalId) as
      | Record<string, unknown>
      | undefined) ?? null;
  return { sdkResult, deliveryKey: delivery.deliveryKey, duplicateCheck: duplicateCheck ?? null, outbox, effect };
}

interface DeliveryContext {
  govDb: DatabaseSync;
  harness: Harness;
  config: Pick<AegisHostConfig, "egressPolicy" | "onAfterSignalBeforeAck" | "onAfterDecisionSignalBeforeAck">;
  now: () => number;
  epoch: () => string;
  closed: () => boolean;
  emit: (event: ConversationLiveChange) => void;
}

export async function drainOutbox(ctx: DeliveryContext): Promise<OutboxDeliveryResult[]> {
  const { govDb, harness, config, now } = ctx;
  const results: OutboxDeliveryResult[] = [];
  const items = listPendingOutboxItems(govDb, ctx.epoch());
  for (const item of items) {
    if (ctx.closed()) break;
    const tid = Number(item.tool_task_id) as TaskId;
    const taskRec = await harness.getTask(tid, BACKGROUND_CONTEXT);

    if (!taskRec) {
      recordOutboxDeliveryOutcome(govDb, {
        approvalId: item.approval_id,
        sdkOutcome: "not_found",
        taskObservedDecisionOrFinished: false,
        reason: "task_not_found_during_delivery",
        now: now(),
      });
      results.push({
        approvalId: item.approval_id,
        signalKey: item.signal_key,
        sdkResult: "not_found",
        action: "isolated",
      });
      continue;
    }

    if (taskRec.state.status === "terminal" || taskRec.abortRequested) {
      const alreadyConsumed = item.effect_state !== null && item.effect_state !== "READY";
      recordOutboxDeliveryOutcome(govDb, {
        approvalId: item.approval_id,
        sdkOutcome: "closed",
        taskObservedDecisionOrFinished: alreadyConsumed,
        reason: alreadyConsumed ? "already_consumed_before_close" : "tool_terminated_before_claim",
        now: now(),
      });
      results.push({
        approvalId: item.approval_id,
        signalKey: item.signal_key,
        sdkResult: "closed",
        action: alreadyConsumed ? "acked" : "isolated",
      });
      continue;
    }

    const delivery = approvalDelivery(item, taskRec);
    const { deliveryKey } = delivery;
    const existingMemo =
      "memos" in taskRec && taskRec.memos
        ? taskRec.memos[`pi.signal.${AegisApprovalSignal.name}/${deliveryKey}`]
        : undefined;

    if (taskRec.state.status !== "sleeping" && existingMemo === undefined) {
      continue;
    }

    const { sdkResult, duplicateCheck } = await sendApproval(harness, tid, delivery, config.onAfterSignalBeforeAck);
    const alreadyConsumed = item.effect_state !== null && item.effect_state !== "READY";
    const outcome = recordOutboxDeliveryOutcome(govDb, {
      approvalId: item.approval_id,
      sdkOutcome: sdkResult,
      duplicateCheck,
      taskObservedDecisionOrFinished: alreadyConsumed,
      now: now(),
    });
    results.push({
      approvalId: item.approval_id,
      signalKey: item.signal_key,
      sdkResult,
      ...(duplicateCheck ? { duplicateCheck } : {}),
      action: outcome.outboxState === "ACKED" ? "acked" : "isolated",
    });
  }

  const decisionItems = hasStageTwoCapabilities(config.egressPolicy?.stage)
    ? listPendingDecisionOutboxItems(govDb, ctx.epoch()) : [];
  for (const item of decisionItems) {
    if (ctx.closed()) break;
    const tid = Number(item.tool_task_id) as TaskId;
    const taskRec = await harness.getTask(tid, BACKGROUND_CONTEXT);
    const alreadyConsumed = item.consumed_count >= 1;

    if (!taskRec) {
      recordDecisionOutboxOutcome(govDb, {
        decisionId: item.decision_id,
        sdkOutcome: "not_found",
        taskObservedAnswer: alreadyConsumed,
        reason: alreadyConsumed ? "already_consumed_before_missing" : "decision_task_not_found",
        now: now(),
      });
      ctx.emit({
        conversationId: item.conversation_id,
        kind: "governance",
        detail: { decisionId: item.decision_id, sdkResult: "not_found" },
      });
      continue;
    }

    if (taskRec.state.status === "terminal" || taskRec.abortRequested) {
      recordDecisionOutboxOutcome(govDb, {
        decisionId: item.decision_id,
        sdkOutcome: "closed",
        taskObservedAnswer: alreadyConsumed,
        reason: alreadyConsumed ? "already_consumed_before_close" : "decision_task_closed_unverified",
        now: now(),
      });
      ctx.emit({
        conversationId: item.conversation_id,
        kind: "governance",
        detail: { decisionId: item.decision_id, sdkResult: "closed" },
      });
      continue;
    }

    if (String(taskRec.conversationId) !== item.conversation_id) {
      recordDecisionOutboxOutcome(govDb, {
        decisionId: item.decision_id, sdkOutcome: "invalid", reason: "decision_task_lineage_mismatch", now: now(),
      });
      continue;
    }

    const sdkResult = await harness.signal(
      tid,
      AegisDecisionSignal,
      item.signal_key,
      { decisionId: item.decision_id, version: item.version },
      BACKGROUND_CONTEXT,
    );

    if (config.onAfterDecisionSignalBeforeAck) {
      await config.onAfterDecisionSignalBeforeAck({
        decisionId: item.decision_id,
        sdkResult,
      });
    }

    recordDecisionOutboxOutcome(govDb, {
      decisionId: item.decision_id,
      sdkOutcome: sdkResult,
      taskObservedAnswer: alreadyConsumed,
      now: now(),
    });
    ctx.emit({
      conversationId: item.conversation_id,
      kind: "governance",
      detail: { decisionId: item.decision_id, sdkResult },
    });
  }
  return results;
}
