import {useEffect,useRef,useState} from "react";
import {projectPost,useProjectRefresh} from "../client/projects";
import {AUTH_ENDED} from "../client/tab-drafts";
import {lineChanges} from "../client/inspect";

type History={status:{enabled:boolean;halted:boolean;count:number;used:number;capacity:number};
  items:{version:string;path:string;at:number}[];
  detail?:{path:string;version:string;before:string;after:string;
    net?:{before:string;count:number;task:boolean}}};
function format(text:string) {
  const crlf=text.match(/\r\n/g)?.length ?? 0;
  const lf=(text.match(/\n/g)?.length ?? 0)-crlf;
  return `${text.startsWith("\ufeff")?"有":"无"} BOM，CRLF ${crlf}，LF ${lf}`;
}
function Comparison({before,after}:{before:string;after:string}) {
  if (before===after) return <p>两端字节一致，净变化为零。</p>;
  return <>
    <p>{format(before)} → {format(after)}</p>
    <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all">{lineChanges(before,after) ?? "差异过长，无法安全显示。"}</pre>
  </>;
}
type Identity={runtimeEpoch:string;conversationId:string;projectId:string;revision:number};
export function FileHistory({identity,manageOnly=false}:{identity:Identity;manageOnly?:boolean}) {
  const [history,set]=useState<History>();
  const [busy,wait]=useState(false);
  const panel=useRef<HTMLDetailsElement>(null);
  const pending=useRef<AbortController|undefined>(undefined);
  function hide() {
    pending.current?.abort();
    pending.current=undefined;
    set(undefined);wait(false);
    if (panel.current) panel.current.open=false;
  }
  async function load(action:string,selected?:string,quiet=false) {
    if (!panel.current?.open || document.hidden || pending.current) return;
    const request=new AbortController();
    pending.current=request;
    if (!quiet) {wait(true);set(undefined)}
    const {runtimeEpoch,conversationId,projectId,revision}=identity;
    try {
      const {directory}=await projectPost<{directory:History}>("context",{runtimeEpoch,conversationId,
        selection:{projectId,revision,mode:"directoryHistory",action,selected}},
        AbortSignal.any([request.signal,AbortSignal.timeout(quiet?4000:12000)]));
      if (pending.current===request && panel.current?.open && !document.hidden) set(directory);
    } catch {if (pending.current===request) set(undefined)}
    finally {if (pending.current===request) {pending.current=undefined;wait(false)}}
  }
  const selected=history?.detail?.version;
  const initial=manageOnly?"status":"list";
  function refresh(){void load(selected?"read":initial,selected,true)}
  useProjectRefresh(refresh,hide);
  useEffect(()=>{
    window.addEventListener(AUTH_ENDED,hide);
    const timer=window.setInterval(refresh,4000);
    return ()=>{pending.current?.abort();clearInterval(timer);window.removeEventListener(AUTH_ENDED,hide)};
  },[selected,initial]);
  const status=history?.status,detail=history?.detail;
  return <details ref={panel} data-file-history onToggle={e=>e.currentTarget.open?void load(initial):hide()}>
    <summary>本机加密历史 · {manageOnly?"管理占用":"只读比较"}</summary>
    <p>开启后，本实例仅保留后续合资格直接编辑的写前内容及差异。保留 30 天，总容量 256 MiB。普通配对备份不含正文，恢复后可能无法查看。关闭停止新增，已有记录可单独清理。</p>
    <p>单文件撤销和轻量保存均未开放，无法排除其他程序在确认后修改原件。</p>
    {status && history ? <div className="space-y-2">
      <p>全实例{status.enabled?"已开启":"已关闭"} · {status.used} 字节 · {status.count} 条
        {status.halted && " · 容量不足或存储异常，已停止新增"}</p>
      {(!manageOnly || status.enabled) && <button type="button" className="underline" data-history-toggle onClick={()=>{
        if (status.enabled || window.confirm("为此实例开启后续普通文本和代码编辑的本地加密历史？"))
          void load(status.enabled?"disable":"enable");
      }}>{status.enabled?"关闭新增":"开启历史"}</button>}
      <button type="button" className="ml-3 underline" onClick={()=>{
        if(window.confirm("永久清理本实例所有项目的可选文件历史？任务回执仍会保留。")) void load("clear");
      }}>清理全部历史</button>
      <p>{manageOnly?"管理占用无需授予目录权限。开启和查看差异需要当前目录读权。":"当前授权下最近 32 次直接编辑中可核实的记录"}</p>
      {history.items.map(item=><button key={item.version} type="button" className="block break-all underline"
        onClick={()=>void load("read",item.version)}>{item.path} · {new Date(item.at).toLocaleString()}</button>)}
      {detail && <section><strong>{detail.path} · {detail.net ?
        (detail.net.task?"任务开始至结束":"首次编辑前至任务结束")+" · 连续编辑 "+detail.net.count+" 次" :
        "仅核实本次编辑前后"}</strong>
        <Comparison before={detail.net?.before ?? detail.before} after={detail.after}/>
        {detail.net && detail.net.count>1 && <details>
          <summary>单独查看最后一次编辑</summary>
          <Comparison {...detail}/>
        </details>}
        <button type="button" onClick={()=>void load("list")}>收起差异</button>
      </section>}
    </div> : <p role="status">{busy?"正在核对…":"无法核实权限或历史内容，请重新打开。"}</p>}
  </details>;
}
