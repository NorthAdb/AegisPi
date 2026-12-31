import { ordinaryGeneration } from "../governance/conversation-authority.ts";
import { readRunFirstRequestId, readRequestAuthority } from "../governance/request-authority.ts";
import type { DatabaseSync } from "node:sqlite";
import type { RequestAuthorityBinding } from "../governance/request-authority.ts";
import { conversationRunId, getConversationRunForTask } from "../governance/runs.ts";
import { directoryPin } from "../governance/managed-directory.ts";
import { blocksUnsentRetry } from "../governance/local-operation.ts";
import { currentLocalSubmission, localDirectory } from "./foreground/lease.ts";

// One normal reservation per Pi generation. Count every other reservation,
// even a released attempt, against the original run. No process-local reset.
export function canRetryUnsent(db:DatabaseSync, binding:RequestAuthorityBinding, attempt:number,enabledAfter:number) {
  const {runtimeEpoch,conversationId,principalId,scopeId,firstEntryId,piTaskId,requestId}=binding;
  if (!ordinaryGeneration(db,binding) || firstEntryId===undefined || attempt<1 || attempt>2) return false;
  const anchor=readRunFirstRequestId(db,runtimeEpoch,conversationId,firstEntryId);
  // A generation following an answer (including onYield) is never a tool round.
  if (!anchor || (!binding.parentRoundKey && readRequestAuthority(db,anchor)?.piTaskId!==piTaskId)) return false;
  const run=conversationRunId(runtimeEpoch,conversationId,firstEntryId);
  if (getConversationRunForTask(db,runtimeEpoch,piTaskId)!==run) return false;
  const row=db.prepare(`SELECT json_extract(summary_json,'$.inputs[0]') AS submission FROM conversation_runs
    WHERE run_id=? AND runtime_epoch=? AND conversation_id=? AND principal_id=? AND scope_id=?
      AND started_at>? AND routine_id IS NULL AND trigger_id IS NULL AND ended_at IS NULL
      AND json_array_length(summary_json,'$.inputs')=1`).get(run,runtimeEpoch,conversationId,principalId,scopeId,enabledAfter);
  if (!row || typeof row.submission!=="number" || !db.prepare(`SELECT 1 FROM chat_commands
    WHERE runtime_epoch=? AND conversation_id=? AND submission_id=? AND status='ADMITTED'
      AND NOT EXISTS (SELECT 1 FROM chat_commands WHERE runtime_epoch=? AND conversation_id=? AND
        (submission_id>? OR status IN ('REGISTERED','PENDING_RECONCILE')))`)
    .get(runtimeEpoch,conversationId,row.submission,runtimeEpoch,conversationId,row.submission)) return false;
  const local=localDirectory(db,runtimeEpoch,conversationId);
  if (local) {
    const lease=currentLocalSubmission(db,binding);
    if (!lease || lease.submissionId!==row.submission || lease.halted || lease.checkEffects) return false;
    const checks=new Set(Array.from(lease.repairs.values(),repair=>repair.operation));
    if (blocksUnsentRetry(db,binding,local.source_id,directoryPin(local).binding,checks)) return false;
  }
  const counts=db.prepare(`SELECT count(*)-count(DISTINCT t.pi_task_id) AS extra,
      sum(t.pi_task_id=?) AS attempts,
      sum(b.request_id=? AND b.state='RELEASED' AND b.actual_mu=0 AND b.send_evidence IS NULL) AS released,
      sum(b.state NOT IN ('SETTLED','RELEASED')) AS uncertain
    FROM budget_reservations b JOIN conversation_run_tasks t ON t.runtime_epoch=b.runtime_epoch
      AND t.pi_task_id=CAST(json_extract(b.binding_json,'$.piTaskId') AS TEXT)
    WHERE t.run_id=? AND b.runtime_epoch=? AND b.conversation_id=? AND b.principal_id=? AND b.scope_id=?`)
    .get(piTaskId,requestId,run,runtimeEpoch,conversationId,principalId,scopeId);
  // At most four extra attempts at <=4s each, below the cumulative 60s limit.
  return counts?.released===1 && counts.attempts===attempt && counts.uncertain===0 && Number(counts.extra)<4;
}
