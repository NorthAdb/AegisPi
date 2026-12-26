import { useRef, useState } from "react";
import { projectPost } from "../client/projects";

export type FileRef = {path:string;version:string};
export type Directory = {bound:true;active:boolean;write:boolean;future:boolean} |
  {bound:false;target:{provider:string;modelId:string;baseUrl:string}};
type Page = {hits:(FileRef & {artifact:boolean})[];nextOffset:number|null;skipped:number};
type Preview = {root:string;fingerprint:string;target:{provider:string;modelId:string;baseUrl:string}};

export function ProjectFiles({directory,identity,disabled,refresh,reference}:{
  directory:Directory;identity:{conversationId:string;runtimeEpoch:string;projectId:string;revision:number};
  disabled:boolean;refresh:()=>void;reference:(file:FileRef)=>void;
}) {
  const [root,setRoot] = useState("");
  const [write,setWrite] = useState(false);
  const [future,setFuture] = useState(false);
  const [preview,setPreview] = useState<Preview>();
  const [page,setPage] = useState<Page>();
  const [error,setError] = useState(false);
  const [busy,setBusy] = useState(false);
  const running = useRef(false);
  async function choose(mode:string,offset=0) {
    if (running.current) return;
    running.current=true;
    setBusy(true);
    setError(false);
    const {conversationId,runtimeEpoch,projectId,revision}=identity;
    try {
      const {directory:result} = await projectPost<{directory:Preview|Page}>("context",{conversationId,runtimeEpoch,
        selection:{projectId,revision,mode,...(mode==="directoryFiles" ? {offset} : directory.bound ? {} :
          {root,write,includeFuture:future,...(preview ? {read:true,disclose:true,fingerprint:preview.fingerprint} : {})})}});
      if (mode==="directoryPreview") setPreview(result as Preview);
      else if (mode==="directoryFiles") setPage(result as Page);
      else { setPage(undefined); refresh(); }
    } catch { setError(true); setPreview(undefined); setPage(undefined); }
    finally { running.current=false; setBusy(false); }
  }
  return <details className="my-2" data-managed-files>
    <summary className="cursor-pointer">受管目录 · {directory.bound ? (directory.active ? directory.write ? "可读和另存" : "只读" : "不可用") : "未授权"}</summary>
    <fieldset disabled={disabled||busy} className="space-y-2 py-2">
      {directory.bound ? <>
        <p>{directory.future?"包括新增和修改的普通文件":"仅当前版本"}。撤销读取或模型使用后，请在新对话继续。</p>
        <div className="flex flex-wrap gap-3 text-accent">
          {directory.active && <button type="button" onClick={()=>void choose("directoryFiles")}>查看文件和产物</button>}
          {directory.write && <button type="button" onClick={()=>void choose("directoryStopWrite")}>撤销写入</button>}
          <button type="button" onClick={()=>void choose("directoryStopRead")}>撤销读取</button>
          <button type="button" onClick={()=>void choose("directoryStopDisclosure")}>撤销模型使用</button>
        </div>
        {directory.active && page && <>
          {page.hits.map(({path,version,artifact})=><div key={version}>
            {artifact?"Agent 产物 · ":""}{path} · {version.slice(0,8)}
            <button type="button" className="ml-2 text-accent" onClick={()=>reference({path,version})}>引用此版本</button>
          </div>)}
          {!page.hits.length && <p>本页没有可用文件。</p>}
          {!!page.skipped && <p>本页另有 {page.skipped} 项无法读取或内容受限。</p>}
          {page.nextOffset!==null && <button type="button" onClick={()=>void choose("directoryFiles",page.nextOffset!)}>下一页</button>}
        </>}
      </> : preview ? <>
        <p>{preview.root} · {future?"包括新增和修改的普通文件":"仅当前版本"}</p>
        <p>允许本地读取{write?"、新建和修改后另存":""}，并将文件名和内容发给前台模型 {preview.target.provider} / {preview.target.modelId} · {preview.target.baseUrl}。</p>
        <p>仅本对话，最多 7 天。不授权索引、压缩或命令。确认会替换本项目之前的目录许可。</p>
        <button type="button" className="text-accent" onClick={()=>void choose("directoryAllow")}>确认读取和模型使用{write?"，允许另存":""}</button>
        <button type="button" className="ml-3" onClick={()=>setPreview(undefined)}>返回</button>
      </> : <>
        <label>本机普通资料目录<input className="block w-full rounded border border-line p-2" value={root}
          placeholder="绝对路径，不能与知识库或宿主数据重叠" onChange={e=>setRoot(e.target.value)}/></label>
        <label className="block"><input type="checkbox" checked={future} onChange={e=>{setFuture(e.target.checked);setWrite(false);}}/> 包括新增和修改的普通文件</label>
        <label className="block"><input type="checkbox" disabled={!future} checked={write} onChange={e=>setWrite(e.target.checked)}/> 允许创建和另存（须包含新增文件）</label>
        <button type="button" disabled={!root} className="text-accent" onClick={()=>void choose("directoryPreview")}>核对目录与接收方</button>
      </>}
      {error && <p role="alert">无法确认目录或许可。请检查目录、权限和项目版本，首次授权须使用空白对话。</p>}
    </fieldset>
  </details>;
}
