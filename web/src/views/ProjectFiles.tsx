import { useEffect, useRef, useState } from "react";
import { projectPost } from "../client/projects";

export type FileRef = {path:string;version:string};
export type Directory = {bound:true;local?:boolean;remember?:boolean;results?:boolean;delegateUntil?:number;resultUntil?:number;review?:{operation:string;confirmation:string;status:string;code?:number;at:number};active:boolean;write:boolean;future:boolean} |
  {bound:false;localAvailable?:boolean;target:{provider:string;modelId:string;baseUrl:string}};
type Page = {hits:(FileRef & {artifact:boolean})[];nextOffset:number|null;skipped:number};
type Preview = {machine?:string;user?:string;interpreter?:string;root:string;fingerprint:string;target:{provider:string;modelId:string;baseUrl:string}};

export const commandStatus: Record<string, string> = {
  unknown:"尚无终态，请核查产物，切勿重跑", pending: "等待执行回执", exited: "主进程已退出", denied: "未获准启动",
  not_started: "未确认派发，不会自动重试", cancelled: "已请求停止", closed: "宿主关闭时停止",
  revoked: "许可失效，已请求停止", timeout: "已到执行时限", blocked: "已拦截重复派发",
};

export const projectionStatus:Record<string,string> = {
  prepared:"诊断已生成，模型接收未确认",withheld:"未交付诊断，请核查文件",
  restricted_or_unsafe:"内容受限，诊断正文已省略",capture_limit:"输出过长，请缩小输出范围",
  invalid_encoding_use_utf8:"编码无效，请使用 UTF-8",encoded_limit:"诊断过长，请缩小范围",
};

export function ProjectFiles({directory,identity,disabled,refresh,reference}:{
  directory:Directory;identity:{conversationId:string;runtimeEpoch:string;projectId:string;revision:number};
  disabled:boolean;refresh:()=>void;reference:(file:FileRef)=>void;
}) {
  const [trust,setTrust] = useState("");
  const [results,setResults] = useState(false);
  const [receipt,setReceipt] = useState<{status:string;cleanup?:string;code?:number;passed?:number;failed?:number;operation?:string;elapsedMs?:number;projection?:string}>();
  const local = directory.bound && directory.local;
  const {conversationId,runtimeEpoch,revision,projectId} = identity;
  useEffect(()=>{
    setReceipt(undefined);
    if (!local) return;
    let stopped = false;
    let sent = 0, applied = 0;
    async function heartbeat() {
      if (document.visibilityState!=="visible") return;
      // Renewal must not wait behind a slow receipt. Ignore out-of-order replies.
      const index = ++sent;
      let next: typeof receipt;
      try {
        const res = await projectPost<{directory:{lastCommand?:typeof receipt}}>("context",{conversationId,runtimeEpoch,
          selection:{projectId,revision,mode:"directoryPulse"}});
        next = res.directory.lastCommand;
      } catch { next = undefined; }
      if (!stopped && index > applied) {
        applied = index;
        setReceipt(next);
      }
    }
    void heartbeat();
    const timer = window.setInterval(heartbeat,4000);
    document.addEventListener("visibilitychange",heartbeat);
    return ()=>{
      stopped=true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",heartbeat);
    };
  },[conversationId,runtimeEpoch,revision,projectId,local]);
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
        selection:{projectId,revision,mode,...(mode==="directoryFiles" ? {offset} : directory.bound ? (mode==="directoryReview" ? {confirmation:directory.review?.confirmation,verified:true} : {}) :
          {root,write:!!trust||write,includeFuture:!!trust||future,...(trust ? {trust,results,acceptAccountRisk:!!preview} : {}),...(preview ? {read:true,disclose:true,fingerprint:preview.fingerprint} : {})})}});
      if (mode==="directoryPreview") setPreview(result as Preview);
      else if (mode==="directoryFiles") setPage(result as Page);
      else { setPage(undefined); refresh(); }
    } catch { setError(true); setPreview(undefined); setPage(undefined); }
    finally { running.current=false; setBusy(false); }
  }
  return <details className="my-2" data-managed-files>
    <summary className="cursor-pointer">{local ? "可信本机 · 项目任务" : <>受管目录 · {directory.bound ? (directory.active ? directory.write ? "可读和另存" : "只读" : "不可用") : "未授权"}</>}</summary>
    <fieldset disabled={(!local && disabled)||busy} className="min-w-0 space-y-2 py-2 [overflow-wrap:anywhere]">
      {directory.bound && directory.local ? <>
        <p>{directory.remember?"记住本项目，最多 7 天":"仅一次任务"}。关闭或隐藏页面超过 15 秒会失去前台许可。已发生的修改无法追回。仅分析请另开受管对话。</p>
        <p>账户委托{directory.delegateUntil ? "有效至 "+new Date(directory.delegateUntil).toLocaleString() : "已失效"}。
          命令诊断{directory.results && directory.resultUntil ? "有效至 "+new Date(directory.resultUntil).toLocaleString() : "未授权或已失效"}。
          {directory.active ? "当前任务可访问项目文件" : "当前没有可用的前台文件访问"}。</p>
        {directory.review && <div role="alert" className="rounded border p-2">
          <p>待核实 · {directory.review.operation} · {new Date(directory.review.at).toLocaleString()} · {commandStatus[directory.review.status]}
            {directory.review.code!==undefined && " · 退出码 "+directory.review.code}。请核对进程、文件差异和外部效果。确认只解除重试限制，不会执行命令。</p>
          <button data-review-operation type="button" disabled={disabled} onClick={()=>void choose("directoryReview")}>我已核实该操作及后代，允许新任务复跑</button>
        </div>}
        {receipt && <p role="status">最近命令 · {commandStatus[receipt.status] ?? "执行结果不明，请先核查产物，系统不会重发"}
          {receipt.operation && " · 回执 "+receipt.operation+" · "+receipt.elapsedMs+" ms"}
          {receipt.projection && " · "+(projectionStatus[receipt.projection] ?? "诊断交付未确认")}
          {receipt.status==="denied" && "。请检查目录、解释器和授权。安装、发布和破坏性操作不支持在此放行"}
          {receipt.status==="blocked" && "。请先核实未决回执和实际产物"}
          {receipt.code!==undefined && " · 退出码 "+receipt.code}
          {receipt.cleanup && (receipt.cleanup==="verified"?" · 后代已核实":
            receipt.cleanup==="not_started"?" · 未启动":" · 后代状态未核实")}
          {receipt.passed!==undefined && " · 测试报告通过 "+receipt.passed+"，失败 "+receipt.failed}。退出码不代表任务完成，请复核产物。</p>}
        <div className="flex flex-wrap gap-3 text-accent">
          <button type="button" onClick={()=>void choose("directoryStopDelegate")}>撤销账户委托</button>
          {directory.results && <button type="button" onClick={()=>void choose("directoryStopResult")}>撤销命令诊断披露</button>}
          <button type="button" onClick={()=>void choose("directoryStopDisclosure")}>撤销文件披露</button>
          <button type="button" onClick={()=>void choose("directoryStopRead")}>撤销读取</button>
          <button type="button" onClick={()=>void choose("directoryStopWrite")}>撤销写入</button>
        </div>
      </> : directory.bound ? <>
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
      </> : preview && trust ? <>
        <p>允许读取、新建和精确编辑普通项目文本（含后续版本），执行前台命令和项目脚本。程序使用当前账户，可访问项目外文件、其他实例和凭据，改动原典或 Wiki，联网、花费或发布。停止无法撤回已有影响。批量删除、安装、推送和发布等高风险请求会被拒绝，请勿改写命令绕过。</p>
        <p>向 {preview.target.provider} / {preview.target.modelId} · {preview.target.baseUrl} 发送文件内容和差异{results?"及用于定位问题的有限命令诊断（可能含项目外信息）":"。命令结果仅留本机，模型不能自主诊断"}。</p>
        <p className="break-all">{preview.root} · {preview.user} @ {preview.machine} · {preview.interpreter}</p>
        <button type="button" className="min-h-11 rounded-lg border border-line px-3 font-semibold text-accent" onClick={()=>void choose("directoryAllow")}>确认风险并委托{trust==="once"?"本次任务":"此项目（最多 7 天）"}</button>
        <button type="button" className="ml-3 min-h-11 px-2" onClick={()=>setPreview(undefined)}>返回</button>
      </> : preview ? <>
        <p>{preview.root} · {future?"包括新增和修改的普通文件":"仅当前版本"}</p>
        <p>允许本地读取{write?"、新建和修改后另存":""}，并将文件名和内容发给前台模型 {preview.target.provider} / {preview.target.modelId} · {preview.target.baseUrl}。</p>
        <p>仅本对话，最多 7 天。不授权索引、压缩或命令。更换目录将停用此前的目录绑定。</p>
        <button type="button" className="text-accent" onClick={()=>void choose("directoryAllow")}>确认读取和模型使用{write?"，允许另存":""}</button>
        <button type="button" className="ml-3 min-h-11 px-2" onClick={()=>setPreview(undefined)}>返回</button>
      </> : <>
        <label>本机普通资料目录<input className="block w-full rounded border border-line p-2" value={root}
          placeholder="绝对路径，不能与知识库或宿主数据重叠" onChange={e=>setRoot(e.target.value)}/></label>
        {directory.localAvailable && <label className="block">可信本机允许程序以你的账户读写项目外资料、接触凭据和联网。陌生代码请先受管检查。工作方式 <select value={trust} onChange={e=>{setTrust(e.target.value);setResults(false);}}>
          <option value="">受管工作区</option><option value="once">可信本机 · 仅下一次任务</option>
          <option value="remember">可信本机 · 记住此项目</option></select></label>}
        {trust ? <label className="block"><input type="checkbox" checked={results} onChange={e=>setResults(e.target.checked)}/> 允许向指定模型发送本次委托的一般命令诊断，可能含项目外信息</label> : <>
        <label className="block"><input type="checkbox" checked={future} onChange={e=>{setFuture(e.target.checked);setWrite(false);}}/> 包括新增和修改的普通文件</label>
        <label className="block"><input type="checkbox" disabled={!future} checked={write} onChange={e=>setWrite(e.target.checked)}/> 允许创建和另存（须包含新增文件）</label></>}
        <button type="button" disabled={!root} className="text-accent" onClick={()=>void choose("directoryPreview")}>核对目录与接收方</button>
      </>}
      {error && <p role="alert">无法确认目录或许可。请检查目录、权限和项目版本，首次授权须使用空白对话。</p>}
    </fieldset>
  </details>;
}
