import {useEffect,useState} from "react";
import {projectPost,useProjectRefresh} from "../client/projects";

export type FileChanges={first:number;limited:boolean;ended:boolean;rows:Array<{
  path:string;command:boolean;start?:string;end?:string;current?:string;changedSince?:boolean;
  absentAtEnd?:boolean;absentNow?:boolean;size?:number;
  segments:{from?:string;to:string;count:number}[];
}>};
const short=(value?:string)=>value?.slice(0,12) ?? "未观察";
export function TaskFileChanges({files}:{files:FileChanges}) {
  return <section data-task-files className="space-y-2 break-all rounded border border-line p-2">
    <strong>任务文件 · 起始记录 {files.first}</strong>
    {files.rows.map(row=><div key={row.path} className="space-y-1">
      <strong>{row.path}</strong>
      <div>任务开始 {short(row.start)} → {files.ended?"任务结束":"尚无结束证据"} {row.absentAtEnd?"路径不存在":short(row.end)}
        {row.start && row.end && (row.start===row.end?" · 两端字节相同":" · 两端字节不同")}</div>
      {row.command && <div>命令执行期间观察到变化，作者未确认</div>}
      {row.segments.map((segment,i)=><div key={i}>
        助手直接操作 {segment.count} 次 · {segment.from ? "编辑前 "+short(segment.from) : "新建"} → {short(segment.to)}
        {segment.from===segment.to && " · 净变化为零"}
        {i>0 && " · 与上一段不连续"}
      </div>)}
      <div>当前 {row.absentNow?"路径不存在":short(row.current)}
        {row.size!==undefined && " · "+row.size+" 字节"} · {row.changedSince===undefined?"缺少结束版本":
        row.changedSince?"结束后版本已变化，旧验证不代表当前结果":"与结束时版本一致"}</div>
    </div>)}
    {!files.rows.length && <div>未取得可显示的文件变化。</div>}
    <p>仅列出本次可核实的普通文件。{files.limited?"有文件未纳入观察。":""}摘要不能还原正文。</p>
  </section>;
}

export function RecentTaskFiles({identity}:{identity:{conversationId:string;runtimeEpoch:string;projectId:string;revision:number}}) {
  const {conversationId,runtimeEpoch,projectId,revision}=identity;
  const [open,setOpen]=useState(false);
  const [reload,refresh]=useState(0);
  const [result,setResult]=useState<{files?:FileChanges}>();
  useProjectRefresh(()=>refresh(n=>n+1),()=>{setResult(undefined);setOpen(false)});
  useEffect(()=>{
    setResult(undefined);
    if (!open || document.hidden || !navigator.onLine) return;
    const controller=new AbortController();
    void projectPost<{directory:{files?:FileChanges}}>("context",{conversationId,runtimeEpoch,
      selection:{projectId,revision,mode:"directoryTask"}},controller.signal)
      .then(data=>{if (!controller.signal.aborted) setResult(data.directory)})
      .catch(()=>{if (!controller.signal.aborted) setResult({})});
    return ()=>controller.abort();
  },[open,conversationId,runtimeEpoch,projectId,revision,reload]);
  return <details open={open} onToggle={e=>setOpen(e.currentTarget.open)} data-recent-task>
    <summary>本对话最近任务文件</summary>
    {result?.files ? <TaskFileChanges files={result.files}/> : result?"没有可核实的记录，或当前权限不足。":"正在核对…"}
  </details>;
}
