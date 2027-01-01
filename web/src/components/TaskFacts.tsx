import {TaskFileChanges,type FileChanges} from "./TaskFileChanges";
import {useProjectRefresh} from "../client/projects";
import { useEffect, useState } from "react";
import { reqJson } from "../client/request";
import { draftKey,retries } from "../client/tab-drafts";
import type { ConversationRunSummaryView } from "../client/api";

type Facts = {
  files?:FileChanges;ok:boolean;runtimeEpoch:string;conversationId:string;admission:string;commandId:string|null;
  run:null|{
    id:string;status:string;inputs:number;toolCompletions:number;cost:ConversationRunSummaryView["cost"];
    startedAt:number;endedAt:number|null;missingReceipts:number;missingToolEvents:number;
    requests:{confirmed:number;unconfirmed:number};
    answer:"recorded"|"unknown";delivery:"unknown";
    local:Array<{operation:string;kind:string;exit:number|null;reviewed:boolean;changesObserved:true|null;
      file:null|{before:string|null;after:string};recheckOf:string|null;state:string}>;
  };
};

const admission:Record<string,string>={REGISTERED:"登记中",PENDING_RECONCILE:"受理待核对",ADMITTED:"已受理",FAILED:"受理失败"};
const labels:Record<string,string>={RUNNING:"执行中",WAITING:"等待中",DONE:"已结束",FAILED:"失败",ABORTED:"已停止",NEEDS_REVIEW:"待核实"};
const charge=(mu:number)=>"$"+(mu/1e6).toFixed(6);

// Mounted only for the active authorized conversation. Never resubmit a draft
// when checking it. Discard stale responses even if abort races with JSON parsing.
export function TaskFacts({principal,epoch,conversation,latest,commands=[],refresh}:{
  principal:string;epoch:string;conversation:string;latest?:string;refresh:string;
  commands?:readonly {chatKey:string;createdAt:number;contentPreview:string;uiStatusLabel:string}[];
}) {
  const [version,setVersion]=useState(0);
  const [state,setState]=useState<{key:string;data?:Facts}>();
  const pending=["","steer"].flatMap(mode=>retries(draftKey(principal,epoch,conversation,"retry",mode)).map(r=>r.key));
  const recent=new Map(commands.slice(-64).reverse().map(c=>[c.chatKey,c]));
  const keys=[...new Set([...pending,...(latest?[latest]:[]),...recent.keys()])];
  const [selected,setSelected]=useState<string>();
  const chatKey=selected && keys.includes(selected) ? selected : keys[0];
  const [open,setOpen]=useState(false);
  const key=JSON.stringify([principal,epoch,conversation,chatKey,version,refresh]);
  useProjectRefresh(()=>{if (open) setVersion(v=>v+1)},()=>{setState(undefined);setOpen(false)});
  const load=open || !!pending.length;
  useEffect(()=>{
    if (!load || !chatKey || document.hidden) return;
    const controller=new AbortController();
    void reqJson<Facts>("/api/conversations/"+encodeURIComponent(conversation)+"/facts",{
      method:"POST",cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),
      body:JSON.stringify({runtimeEpoch:epoch,chatKey,...(open?{files:true}:{})}),
    }).then(({data})=>{
      if (controller.signal.aborted) return;
      setState({key,data:data.ok && data.runtimeEpoch===epoch && data.conversationId===conversation ? data : undefined});
    }).catch(()=>{if(!controller.signal.aborted)setState({key})});
    return ()=>controller.abort();
  },[key,epoch,conversation,chatKey,load,open]);
  if (!chatKey) return null;
  const current=state?.key===key ? state : undefined;
  const run=current?.data?.run;
  return <details className="mb-2 text-xs text-secondary" data-task-facts open={open}
    onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer">{pending.length?"上次提交待核对":"核对最近任务"}
      {current?.data && " · "+(admission[current.data.admission] ?? "接纳未知")}</summary>
    <div className="my-2 max-h-48 overflow-auto space-y-1" role="status">
      {keys.length>1 && <select value={chatKey} aria-label="核对哪次提交" onChange={e=>setSelected(e.target.value)}>
        {keys.map(k=>{
          const row=recent.get(k);
          return <option key={k} value={k}>{pending.includes(k)?"待核实":row?.uiStatusLabel ?? "已登记"}
            {row && " · "+new Date(row.createdAt).toLocaleString()+" · "+Array.from(row.contentPreview).slice(0,32).join("")}
            {" · "+k.slice(-8)}</option>;
        })}
      </select>}
      {!current ? "正在核对…" : !current.data ? "暂时无法核对，请检查连接与权限。" : <>
        <div>{admission[current.data.admission] ?? "未查到确切受理记录"} · {current.data.commandId?.slice(-8) ?? "保留原消息，请勿重复提交"}</div>
        {open && current.data.files && <TaskFileChanges files={current.data.files}/>}
        {run ? <>
          <div>{labels[run.status] ?? "状态待核实"} · 关联 {run.inputs} 次输入 · 工具记录 {run.toolCompletions} 条 · 本机回执 {run.local.length} 条</div>
          <div>{new Date(run.startedAt).toLocaleString()} 开始 · {run.endedAt===null?"尚无结束记录":new Date(run.endedAt).toLocaleString()+" 结束"}</div>
          {run.inputs>1 && <div>以下操作与费用属于共同运行，无法逐条分摊。</div>}
          <div>模型请求有回执 {run.requests.confirmed} 笔 · 发送待核实 {run.requests.unconfirmed} 笔</div>
          {!!(run.missingReceipts || run.missingToolEvents) &&
            <div>缺少 {run.missingToolEvents} 条工具事件、{run.missingReceipts} 条操作回执，无法据此判断是否执行。</div>}
          {run.local.map((op,i)=><div key={i}>{op.operation} · {op.file ? "已核对写入 "+(op.file.before ?? "新文件")+" → "+op.file.after :
            op.exit!==null ? "进程退出 "+op.exit : op.state==="local_denied_not_started"?"未启动":"结果待核实"}
            {op.recheckOf && " · 复验 "+op.recheckOf}{op.changesObserved && " · 检测到变化"}{op.reviewed && " · 已人工核实"}</div>)}
          <div>{run.cost.attributed ? "关联预留 "+run.cost.requestCount+" 笔 · 已结 "+charge(run.cost.settledMu)+" · 在途 "+charge(run.cost.heldMu)+" · 未核上界 "+charge(run.cost.conservativeMu) : "费用归属待核对"}</div>
          {(run.cost.heldMu>0 || run.cost.conservativeMu>0) && <p>费用尚未核清。请勿重复发送，稍后查询原记录。</p>}
          {run.status!=="DONE" && run.local.some(op=>op.file || op.changesObserved) &&
            <p>已观察到文件变化，请先检查实际文件。中断不会自动撤销写入。</p>}
          <div>{run.answer==="recorded"?"已记录回答":"未确认回答"} · 送达未确认。回执仅列已关联的操作。</div>
        </> : <div>执行、改动、复验、费用和送达均待核对。</div>}
      </>}
      <button type="button" className="block font-semibold text-ink" onClick={()=>setVersion(n=>n+1)}>重新核对原任务</button>
    </div>
  </details>;
}
