import { useEffect,useMemo,useRef,useState } from "react";
import { createPortal } from "react-dom";
import { ChatMarkdown } from "./ChatMarkdown";
import { delimited,lineChanges } from "../client/inspect";
import { projectPost,useProjectRefresh } from "../client/projects";
import { AUTH_ENDED } from "../client/tab-drafts";
import type { FileRef } from "../views/ProjectFiles";

type Item=FileRef & {content:string;size:number;digest:string};
type Props={
  identity:{conversationId:string;runtimeEpoch:string;projectId:string;revision:number};
  file:FileRef;others:FileRef[];close:()=>void;
};

export function FileReview({identity,file,others,close}:Props) {
  const [compare,setCompare]=useState("");
  const [source,setSource]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const [notice,setNotice]=useState("");
  const [query,setQuery]=useState("");
  const [items,setItems]=useState<Item[]>();
  const [attempt,reload]=useState(0);
  const [denied,setDenied]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const other=others.find(row=>row.version===compare);
  const {projectId,conversationId,runtimeEpoch,revision}=identity;
  const key=JSON.stringify([projectId,conversationId,runtimeEpoch,revision,file.path,file.version,compare,attempt]);
  const [received,setReceived]=useState("");
  const dismiss=useRef(close);
  dismiss.current=close;
  useEffect(()=>{
    const node=dialog.current!;
    const end=()=>dismiss.current();
    node.showModal();
    window.addEventListener(AUTH_ENDED,end);
    return ()=>{window.removeEventListener(AUTH_ENDED,end);node.close()};
  },[]);
  useProjectRefresh(()=>reload(n=>n+1),()=>dismiss.current());
  useEffect(()=>{
    const controller=new AbortController();
    let timer=0;
    setItems(undefined);setDenied(false);setNotice("");
    if (compare && !other) {setDenied(true);return}
    const ref=({path,version}:FileRef)=>({path,version});
    const selected=other ? [ref(file),ref(other)] : [ref(file)];
    async function load() {
      try {
        const {directory}=await projectPost<{directory:{items:Item[]}}>("context",{conversationId,runtimeEpoch,
          selection:{projectId,revision,mode:"directoryInspect",selected}},AbortSignal.any([controller.signal,AbortSignal.timeout(5000)]));
        if (controller.signal.aborted) return;
        if (directory.items.length!==selected.length || directory.items.some((item,i)=>item.version!==selected[i]?.version ||
            item.path!==selected[i]?.path)) throw Error();
        setReceived(key);setItems(old=>old ?? directory.items);
        timer=window.setTimeout(load,4000);
      } catch {if(!controller.signal.aborted){setItems(undefined);setDenied(true)}}
    }
    void load();
    return ()=>{controller.abort();clearTimeout(timer)};
  },[key]);
  const [first,second]=received===key && items ? items : [];
  const filtered=useMemo(()=>{
    if (!first) return;
    const content=second ? lineChanges(first.content,second.content) : first.content;
    if (content===undefined) return;
    if (!query) return content;
    return content.split("\n").flatMap((s,i)=>s.includes(query) ? [String(i+1)+"  "+s] : []).join("\n");
  },[first,second,query]);
  const csv=!!first && /\.(csv|tsv)$/i.test(first.path);
  const table=useMemo(()=>first && !source && !second && !query && csv ?
    delimited(first.content,first.path.toLowerCase().endsWith(".tsv")?"\t":",") : undefined,[first,second,source,query,csv]);
  const action="rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-50";
  return createPortal(<dialog ref={dialog} data-file-review onCancel={e=>{e.preventDefault();close()}}
    className="m-auto bg-surface text-ink rounded-xl border border-line p-0 backdrop:bg-black/40"
    style={{width:expanded?"98vw":"min(96vw, 920px)",height:expanded?"97dvh":"min(90dvh, 780px)",maxWidth:"100vw",maxHeight:"100dvh"}}>
    <section className="flex h-full flex-col">
      <header className="max-h-[55%] overflow-auto space-y-2 border-b border-line p-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="break-all font-semibold">{first?.path ?? "文件审阅"}</h2>
          <button type="button" className={action} data-close-review onClick={close}>返回</button>
        </div>
        {first && <p className="break-all text-xs text-muted">{first.size} 字节 · 版本 {first.version.slice(0,12)} · SHA-256 {first.digest}
          {second && " → "+second.path+" · "+second.version.slice(0,12)}</p>}
        <div className="flex flex-wrap gap-2">
          <input aria-label="查找文件内容" value={query} maxLength={120} className={action+" min-w-0 bg-canvas"} placeholder="按行查找"
            onChange={e=>setQuery(e.target.value)}/>
          <button type="button" className={action} disabled={!first} onClick={()=>setSource(!source)}>{source?"预览":"原文"}</button>
          <button type="button" className={action} disabled={filtered===undefined} onClick={async()=>{
            try {await navigator.clipboard.writeText(filtered!);setNotice("已复制显示的文本")}
            catch {setNotice("复制失败，请手动选择内容")}
          }}>复制</button>
          <button type="button" className={action} onClick={()=>reload(n=>n+1)}>刷新核对</button>
          <button type="button" className={action} onClick={()=>setExpanded(!expanded)}>{expanded?"还原":"全屏"}</button>
          {first && <select aria-label="比较另一个文件" className={action+" max-w-full bg-canvas"} value={compare} onChange={e=>setCompare(e.target.value)}>
            <option value="">单文件查看</option>
            {others.filter(item=>item.version!==first.version).map(row=><option key={row.version} value={row.version}>对比 · {row.path}</option>)}
          </select>}
        </div>
        <p role="status" className="text-xs text-muted">{denied?"权限或版本无法核实，请返回并重新获取文件列表。":!first?"正在核对版本与读取权限…":
          notice || (second?"逐行对比两个当前文件。减号表示左侧内容，加号表示右侧内容。":"本机只读查看，不发送模型请求。")}</p>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-4 text-sm">
        {first && (filtered===undefined ? <p>文件行数过多，请分别查看。</p> :
          table ? <table className="w-full border-collapse"><tbody>{table.map((row,i)=><tr key={i}>
            {row.map((cell,j)=><td key={j} className="whitespace-pre-wrap border border-line p-2 align-top">{cell}</td>)}
          </tr>)}</tbody></table> :
          !query && !source && !second && /\.md$/i.test(first.path) && filtered.length<50000 ?
            <ChatMarkdown text={filtered}/> :
            <><p>{csv && !source && !query && !second ? "表格格式或容量超限，显示原文。":""}</p>
            <pre className="whitespace-pre-wrap break-all">{query && !filtered?"没有匹配行":filtered}</pre></>)}
      </div>
    </section>
  </dialog>,document.body);
}
