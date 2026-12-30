import { useEffect,useRef,useState } from "react";
import { createPortal } from "react-dom";
import { projectPost,useProjectRefresh } from "../client/projects";
import { lineChanges } from "../client/inspect";
import { AUTH_ENDED } from "../client/tab-drafts";

type Identity={conversationId:string;runtimeEpoch:string;projectId:string;revision:number};
type Row={path:string;version:string;staged?:boolean;working?:boolean;outside?:boolean;conflict?:boolean;
  deleted?:boolean;from?:string;size?:number;head?:string;index?:string;current?:string};
type Snapshot={reviewStamp?:string;items:Row[];skipped:number;branch?:string;commit?:string;
  detail?:{originals?:string;staged?:string;working?:string;image?:string;width?:number;height?:number}};
type Mode="directoryPictures"|"directoryGit";
const button="rounded-lg border border-line px-3 py-2 text-sm text-accent disabled:opacity-50";

function Difference({label,left,right}:{label:string;left?:string;right?:string}) {
  const lines=left===undefined || right===undefined
    ? (left ?? right ?? "").split("\n").map(line=>(left===undefined?"+ ":"- ")+line).join("\n")
    : lineChanges(left,right);
  return <section className="space-y-2">
    <h3 className="font-semibold">{label}</h3>
    <pre className="overflow-auto whitespace-pre-wrap break-all rounded-lg bg-canvas p-3 text-xs">{lines ?? "行数超限，无法安全展开。"}</pre>
  </section>;
}

export function LocalReview({identity}:{identity:Identity}) {
  const [mode,open]=useState<Mode>();
  const [selected,select]=useState<{path:string;version:string}>();
  const [snapshot,set]=useState<Snapshot>();
  const [failed,fail]=useState(false);
  const [attempt,bump]=useState(0);
  const dialog=useRef<HTMLDialogElement>(null);
  const {projectId,revision,runtimeEpoch,conversationId}=identity;
  function reset(next?:Mode,row?:Row) {
    set(undefined);fail(false);open(next);
    select(row && {path:row.path,version:row.version});
    bump(n=>n+1);
  }
  const renew=useRef<()=>void>(()=>{});
  useProjectRefresh(()=>renew.current(),()=>reset());
  useEffect(()=>{
    if (!mode) return;
    const node=dialog.current!;
    const end=()=>reset();
    node.showModal();
    window.addEventListener(AUTH_ENDED,end);
    return ()=>{window.removeEventListener(AUTH_ENDED,end);node.close()};
  },[mode]);
  useEffect(()=>{
    if (!mode) return;
    const controller=new AbortController();
    let timer=0;
    let stamp:string|undefined;
    let busy=false;
    async function check(){
      if (busy || controller.signal.aborted) return;
      busy=true;
      clearTimeout(timer);
      try {
        const {directory}=await projectPost<{directory:Snapshot}>("context",{
          runtimeEpoch,conversationId,selection:{projectId,revision,mode:stamp ? 'directoryGitAccess' : mode,selected}},
          AbortSignal.any([controller.signal,AbortSignal.timeout(!stamp && mode==='directoryGit' ? 20000 : 4000)]));
        if (controller.signal.aborted || document.hidden) return;
        if (stamp) {
          if (directory.reviewStamp!==stamp) throw Error();
        } else {
          if (mode==="directoryGit" && !directory.reviewStamp) throw Error();
          stamp=directory.reviewStamp;
          if (selected && (!directory.detail || !directory.items.some(r=>r.path===selected.path && r.version===selected.version))) throw Error();
          set(directory);fail(false);
        }
        busy=false;
        timer=window.setTimeout(check,4000);
      } catch {if (!controller.signal.aborted) {set(undefined);fail(true)}}
    }
    renew.current=()=>{void check()};
    void check();
    return ()=>{renew.current=()=>{};controller.abort();clearTimeout(timer)};
  },[mode,selected,attempt,projectId,revision,runtimeEpoch,conversationId]);
  const git=mode==="directoryGit";
  const detail=snapshot?.detail;
  const row=snapshot?.items.find(r=>r.path===selected?.path);
  return <>
    <div className="flex flex-wrap gap-2">
      <button type="button" data-review-git className={button} onClick={()=>reset("directoryGit")}>审阅 Git 变化</button>
      <button type="button" data-review-pictures className={button} onClick={()=>reset("directoryPictures")}>查看本机图片</button>
    </div>
    <p className="text-xs">仅在你主动审阅时，受支持的 Linux 环境会调用只读 Git 读取打包对象。Windows 仅支持松散对象。</p>
    {mode && createPortal(<dialog ref={dialog} data-local-review onCancel={e=>{e.preventDefault();reset()}}
      className="m-auto h-[94dvh] w-[96vw] max-w-5xl rounded-xl border border-line bg-surface p-0 text-sm text-ink backdrop:bg-black/40">
      <div className="flex h-full flex-col">
        <header className="space-y-2 border-b border-line p-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="mr-auto">{git?"Git 变化":"本机图片"} · 只读</strong>
            <button type="button" className={button} onClick={()=>reset(mode)}>刷新列表</button>
            <button type="button" className={button} data-close-local onClick={()=>reset()}>返回</button>
          </div>
          <p className="text-xs text-muted">{git?
            "列表按上次主动查看时的普通文本原始字节比较，工作区有变动请刷新。未应用忽略规则或换行转换，索引外可能含忽略项。变化归属待核实。":
            "选择后仅在本机查看，限 1 MiB、单边 2000 像素、静态 PNG、JPEG、WebP 或 GIF。"} 不发送模型请求。</p>
          {git && snapshot && <p className="break-all">{snapshot.branch ?? "分离的 HEAD"} · {snapshot.commit?.slice(0,12) ?? "未找到分支提交"}</p>}
          <p role="status" className="text-xs text-muted">{!snapshot ? failed?
            "权限、文件版本或格式无法核实。请刷新或核对原文件。":"正在核对…" :
            "可见 "+snapshot.items.length+" 项 · 跳过 "+snapshot.skipped+" 项 · 仅覆盖受支持路径"}</p>
        </header>
        {snapshot && <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[35%_1fr] md:grid-cols-[32%_1fr] md:grid-rows-1">
          <nav className="overflow-auto border-r border-line p-2" aria-label="可审阅文件">
            {snapshot.items.map(r=><button type="button" key={r.version} data-local-path={r.path} disabled={r.conflict}
              className={"block w-full break-all rounded-lg p-2 text-left hover:bg-canvas "+(row===r?"bg-accent-surface":"")}
              onClick={()=>reset(mode,r)}>
              <strong>{r.path}</strong>
              <span className="block text-xs text-muted">{git ? r.conflict?"冲突 · 请在仓库中处理":
                [r.staged && "已暂存",r.working && "未暂存",r.outside && "索引外",r.deleted && "已删除",
                 r.from && "可能改名自 "+r.from].filter(Boolean).join(" · ") : r.size+" 字节"}</span>
            </button>)}
          </nav>
          <main className="min-h-0 space-y-3 overflow-auto p-3">
            {detail && row ? <>
              <h2 className="break-all font-semibold">{row.path} · {row.version.slice(0,12)}</h2>
              {detail.image && <img alt={row.path} src={detail.image} className="max-w-full" decoding="async"
                onLoad={e=>{if(e.currentTarget.naturalWidth!==detail.width || e.currentTarget.naturalHeight!==detail.height) {
                  set(undefined);fail(true);
                }}} onError={()=>{set(undefined);fail(true)}}/>}
              {row.staged && <Difference label="已暂存 · HEAD → 索引" left={detail.originals} right={detail.staged}/>}
              {row.working && <Difference label="未暂存 · 索引 → 工作区" left={detail.staged} right={detail.working}/>}
              {row.outside && <Difference label="索引外 · 当前工作区" right={detail.working}/>}
            </> : "请选择文件查看。"}
          </main>
        </div>}
      </div>
    </dialog>,document.body)}
  </>;
}
