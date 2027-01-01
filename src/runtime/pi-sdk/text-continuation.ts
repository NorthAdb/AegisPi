import { ordinaryGeneration } from "../../governance/conversation-authority.ts";
import { sha256Hex } from "../../governance/canonical.ts";
import { AssistantEntry, defineTask, LiveDoc } from "@earendil-works/pi-durable";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { RequestAuthorityGuardOptions } from "./request-guard.ts";
import { readRequestAuthority } from "../../governance/request-authority.ts";
import { conversationRunId } from "../../governance/runs.ts";
import { listConversationSources } from "../../governance/policy.ts";

export const continuationPrompt="请仅接续上段正文，不要重复原文，也不要调用工具。";

export function plainAnswer(answer:AssistantMessage) {
  return answer.stopReason==="length" && answer.content.every(p=>p.type==="text") &&
    answer.content.some(p=>p.type==="text" && p.text.trim().length>0);
}

export function textContinuation(options:RequestAuthorityGuardOptions) {
  const db=options.govDb;
  const ready=new Map<string,{request:string;first:number;since:number;answer:string;task?:number;sent?:boolean}>();
  function eligible(request:string,since:number) {
    const binding=readRequestAuthority(db,request);
    if (!binding || !ordinaryGeneration(db,binding) || binding.firstEntryId===undefined || binding.parentRoundKey || binding.sources.length ||
        binding.runtimeEpoch!==options.getRuntimeEpoch() || options.continueAfter?.()!==since ||
        binding.purpose!=="router" || binding.entryMethod!=="streamSimple") return;
    const {conversationId,runtimeEpoch,firstEntryId,principalId,scopeId}=binding;
    if (listConversationSources(db,runtimeEpoch,conversationId).length) return;
    const run=conversationRunId(runtimeEpoch,conversationId,firstEntryId);
    const row=db.prepare(`SELECT 1 FROM conversation_runs r JOIN conversation_run_tasks t ON t.run_id=r.run_id
      JOIN budget_reservations b ON b.runtime_epoch=t.runtime_epoch AND b.request_id=?
      WHERE r.run_id=? AND t.pi_task_id=? AND r.started_at>? AND r.ended_at IS NULL AND r.routine_id IS NULL
      AND r.trigger_id IS NULL AND r.principal_id=? AND r.scope_id=? AND r.tool_calls_count=0
      AND json_array_length(r.summary_json,'$.inputs')=1 AND b.state='SETTLED' AND b.actual_mu IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM chat_commands c WHERE c.runtime_epoch=r.runtime_epoch AND
        c.conversation_id=r.conversation_id AND (c.submission_id>json_extract(r.summary_json,'$.inputs[0]')
          OR c.status IN ('REGISTERED','PENDING_RECONCILE')))
      AND NOT EXISTS (SELECT 1 FROM conversation_run_tasks other JOIN budget_reservations x
        ON x.runtime_epoch=other.runtime_epoch AND CAST(json_extract(x.binding_json,'$.piTaskId') AS TEXT)=other.pi_task_id
        WHERE other.run_id=r.run_id AND other.pi_task_id<>t.pi_task_id)`)
      .get(request,run,binding.piTaskId,since,principalId,scopeId);
    if (row) return binding;
  }
  const task=defineTask<{request:string;since:number},{phase:"decide"},{continue?:string}>({
    name:"aegis.text-continuation",version:1,initial:()=>({phase:"decide"}),
    async abort(_record,runtime,context) {
      await runtime.commit(()=>({status:"terminal",outcome:{status:"aborted"}}),context);
    },
    phases:{
      async decide(record,runtime,context) {
        const {request,since}=record.input;
        const conversation=String(runtime.conversationId);
        const live=await runtime.snapshot(LiveDoc,runtime.conversationId,context);
        const held=live?.run?.yield;
        const entry=held && held.tasks.includes(runtime.taskId) && await runtime.entry(AssistantEntry,held.answer,context);
        const answer=entry && entry.model?.[0];
        const binding=eligible(request,since);
        const allow=!!binding && binding.conversationId===conversation && !!entry && String(entry.byTaskId)===binding.piTaskId &&
          !!answer && answer.role==="assistant" && plainAnswer(answer) && !runtime.signal.aborted;
        if (allow) ready.set(conversation,{request,since,first:binding.firstEntryId!,answer:sha256Hex(JSON.stringify(answer.content))});
        await runtime.commit(()=>({status:"terminal",outcome:{status:"completed",result:allow ? {continue:continuationPrompt} : {}}}),context);
      }
    }
  });
  function active(id:string,taskId:number) {
    const item=ready.get(id);
    if (!item || item.task!==taskId) return;
    return item;
  }
  return {task,ready,eligible,active};
}
