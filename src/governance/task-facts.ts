import type { DatabaseSync } from "node:sqlite";
import { hasInteractiveConversation } from "./conversation-authority.ts";
import { verifyProposalSourcesReadAuthorized } from "./policy.ts";
import { runLedgerFacts, type ConversationRunRow } from "./runs.ts";

type Target = {principalId:string; runtimeEpoch:string; conversationId:string; scopeId:string};

// Only join on recorded identities. A missing command can mean a lost commit
// or an in-flight admission. It is never a safe-to-send signal.
export function readTaskFacts(db:DatabaseSync,id:Target,chatKey:string) {
  if (!hasInteractiveConversation(db,id) || !verifyProposalSourcesReadAuthorized(db,id).ok) return;
  const {principalId,runtimeEpoch,conversationId,scopeId}=id;
  const command=db.prepare(`SELECT command_id,status,submission_id FROM chat_commands
    WHERE principal_id=? AND runtime_epoch=? AND conversation_id=? AND chat_key=?`)
    .get(principalId,runtimeEpoch,conversationId,chatKey);
  const admission=command?.status ?? "UNKNOWN";
  const receipt={admission,commandId:command?.command_id ?? null};
  if (admission!=="ADMITTED" || typeof command?.submission_id!=="number") return {...receipt,run:null};
  const runs=db.prepare(`SELECT * FROM conversation_runs r
    WHERE r.runtime_epoch=? AND r.conversation_id=? AND r.principal_id=? AND r.scope_id=?
    AND EXISTS (SELECT 1 FROM json_each(r.summary_json,'$.inputs') WHERE type='integer' AND value=?)
    LIMIT 2`).all(runtimeEpoch,conversationId,principalId,scopeId,command.submission_id) as unknown as ConversationRunRow[];
  const run=runs[0];
  if (!run || runs.length!==1) return {...receipt,run:null};
  const events=db.prepare(`SELECT a.evidence_ref,p.receipt,p.action,p.local_changes,p.projection,p.local_kind,p.recheck_of,
      p.local_before,p.local_after,p.reviewed_at,p.created_at
    FROM conversation_run_tasks t JOIN audit_events a
      ON a.entity_type='run_tool' AND a.entity_id=t.pi_task_id AND a.event_key='run-tool:'||t.runtime_epoch||':'||t.pi_task_id
    LEFT JOIN project_receipts p ON p.principal_id=? AND p.scope_id=? AND p.receipt=a.evidence_ref
    WHERE t.runtime_epoch=? AND t.run_id=? AND a.event_type='run_tool_finished'
      AND json_extract(a.details_json,'$.conversationId')=?
      AND json_extract(a.details_json,'$.runtimeEpoch')=t.runtime_epoch
      AND json_extract(a.details_json,'$.piTaskId')=t.pi_task_id
    ORDER BY a.seq`).all(principalId,scopeId,runtimeEpoch,run.run_id,conversationId);
  const operations=events.filter(row=>row.receipt!=null);
  const byKey=new Map(operations.map(row=>[row.receipt,row]));
  const local=operations.map(row=>{
    const outcome=/^local_exited_verified\/(-?\d+)$/.exec(String(row.action));
    const prior=byKey.get(row.recheck_of);
    const linked=!!prior && prior.local_kind==="shell" && row.local_kind==="shell" &&
      /^local_exited_verified\/-?[1-9]\d*$/.test(String(prior.action)) && prior.projection==="prepared";
    return {
      operation:String(row.receipt).slice(-12),kind:row.local_kind,at:row.created_at,
      state:row.action,reviewed:row.reviewed_at!==null,
      exit:outcome ? Number(outcome[1]) : null,
      file:row.action==="local_file_verified" ? {before:row.local_before,after:row.local_after} : null,
      changesObserved:row.local_changes===1 ? true : null,
      recheckOf:linked ? String(row.recheck_of).slice(-12) : null,
    };
  });
  return {...receipt,run:{
    id:run.run_id,status:run.status,inputs:JSON.parse(run.summary_json).inputs.length,
    startedAt:run.started_at,endedAt:run.ended_at,
    missingToolEvents:Math.max(0,run.tool_calls_count-events.length),
    missingReceipts:events.filter(row=>row.evidence_ref!=null && row.receipt==null).length,
    toolCompletions:run.tool_calls_count,local,...runLedgerFacts(db,run),
    answer:run.answer_entry_id==null ? "unknown" : "recorded",delivery:"unknown",
  }};
}
