import { StudyOptions,type StudyChoices } from "../components/StudyNote";
import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { projectPost, projectsChanged, searchSources, sourceRef, useProjectRefresh, type Summary } from "../client/projects";
import { ProjectFiles, type FileRef, type Directory } from "./ProjectFiles";
import { AUTH_ENDED } from "../client/tab-drafts";

type Context = Pick<Summary,"name"|"goal"|"projectId"|"revision"> & {
  history?:{text:string;revision:number;undone:boolean;preference:boolean}[];
  directory?:Directory;
  linkId:string; entries:{entryId:string; kind:string; origin?:string; version:number; body:string; conditions?:string; reason?:string}[];
  continuation?:{omitted:number;fingerprint:string;preview:string;principal:string;active:boolean;compression:boolean;
    permission?:{includeFuture:boolean;expiresAt:number|null};target:{provider:string;modelId:string;baseUrl:string}};
  disclosure:{available:false}|{available:true;active:boolean;preview:string;fingerprint:string;characters:number;
    destination:{provider:string;modelId:string;baseUrl:string}};
};

export function ChatProject({ study,conversationId, runtimeEpoch, open, nextPage, summary, disabled, onRevoked, reference }: {
  study?:StudyChoices;
  reference:(file:FileRef)=>void;
  onRevoked: () => void;
  nextPage:(projectId?:string,revision?:number,fromLinkId?:string,linkOnly?:boolean,analysis?:boolean)=>void;
  summary?:()=>void;
  conversationId:string; runtimeEpoch:string; open:(id:string)=>void; disabled:boolean;
}) {
  const [context,setContext] = useState<Context|null>();
  const [choices,setChoices] = useState<Summary[]>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [review,setReview] = useState("");
  const [future,setFuture] = useState(false);
  const [compression,setCompression] = useState(false);
  const [days,setDays] = useState("30");
  const generation = useRef(0);
  function hide() {
    generation.current++;
    setContext(undefined);
    setChoices(undefined);
    setError("");
    setBusy(false);
    setReview("");
  }
  async function reload() {
    const id = ++generation.current;
    try {
      const result = await projectPost<{context:Context|null}>("context",{conversationId,runtimeEpoch});
      if (id === generation.current) {
        setContext(result.context);
        if (result.context) setChoices(undefined);
      }
    } catch { if (id === generation.current) hide(); }
  }
  useEffect(() => {
    void reload();
    window.addEventListener(AUTH_ENDED,hide);
    return () => { generation.current++; window.removeEventListener(AUTH_ENDED,hide); };
  },[]);
  useProjectRefresh(() => { if (!busy) { setChoices(undefined); void reload(); } },hide);

  async function change(action:"list"|"link"|"unlink", project?:Summary|Context) {
    const id = ++generation.current;
    setBusy(true);
    setError("");
    try {
      if (action==="list") {
        const {projects} = await projectPost<{projects:Summary[]}>("list",{});
        if (id===generation.current) setChoices(projects.filter(p=>p.status==="active"));
        return;
      }
      if (!project) return;
      const source = action==="link" && (await searchSources({kind:"conversation",exactId:conversationId})).sources[0];
      if (id!==generation.current) return;
      if (action==="link" && !source) throw 409;
      await projectPost("save",{action,projectId:project.projectId,expectedRevision:project.revision,
        receipt:crypto.randomUUID(),...(source ? {source:sourceRef(source)} : {linkId:context?.linkId})});
      projectsChanged();
    } catch {
      if (id===generation.current) setError("项目或权限已变化，请重新核对。");
    } finally {
      if (id===generation.current) {
        setBusy(false);
        if (action!=="list") { setChoices(undefined); void reload(); }
      }
    }
  }
  const disclosure = context?.disclosure.available ? context.disclosure : null;
  const continued = context?.continuation;
  async function select(mode:"remember"|"reuse"|"withdraw"|"stopCompression"|"allowCompression") {
    if (!context || !continued || busy) return;
    const id = ++generation.current;
    setBusy(true);
    setError("");
    try {
      await projectPost("context",{runtimeEpoch,conversationId,selection:{
        projectId:context.projectId,revision:context.revision,mode,
        ...(mode==="allowCompression" ? {fingerprint:continued.fingerprint} : {}),
        ...(mode==="remember" ? {fingerprint:review,includeFuture:future,compaction:compression,days:Number(days)||null} : {}),
      }});
      if (id!==generation.current) return;
      if (mode==="withdraw" && continued.active) onRevoked();
      projectsChanged();
    } catch {
      if (id===generation.current) setError("项目或许可已变化，请重新核对。草稿已保留。");
    } finally {
      if (id===generation.current) {
        setBusy(false); setReview(""); void reload();
      }
    }
  }
  async function authorize(revoke:boolean) {
    if (!disclosure || busy) return;
    const id = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const response = await projectPost<{context:Context|null}>("context",{
        conversationId,runtimeEpoch,...(revoke ? {revoke:true} : {confirm:review}),
      });
      if (revoke) onRevoked();
      if (id!==generation.current) return;
      setReview("");
      setContext(response.context);
      projectsChanged();
    } catch {
      if (id===generation.current) {
        setReview("");
        setError("未能确认，项目或权限可能已变化。");
        void reload();
        setBusy(false);
      }
    } finally { if (id===generation.current) setBusy(false); }
  }
  if (context===undefined) return null;
  const active = disclosure?.active || continued?.active;
  const kinds: Record<string,string> = {constraint:"限制",decision:"决定",progress:"进展",pending:"待办",next:"下一步"};
  return <details className="border-b border-line px-4 py-1 text-xs shrink-0 max-h-[30vh] overflow-auto break-words" data-chat-project>
    <summary className="cursor-pointer">{context ? (active ? "已带背景 · " : "仅关联 · ")+context.name : "关联项目 · 继续到新对话"}
      {context?.directory?.bound && <span data-directory-mode>
        {context.directory.local ? " · 可信本机绑定" : " · 受管目录"}
        {context.directory.active ? context.directory.local ? " · 任务文件访问中" : context.directory.write ? " · 可另存产物" : " · 文件只读" : " · 文件访问未生效"}
      </span>}
    </summary>
    {continued?.omitted ? <p role="status">背景限 6000 字符。已保留目标、限制和确认的决定，省略 {continued.omitted} 条进度、下一步或待办。发送前请核对预览。</p> : null}
    {!!context?.history?.length && <details data-study-history>
      <summary>本对话记录来源 · 最近 32 条消息</summary>
      <ul>{context.history.map(row=><li key={String(row.preference)+row.revision}>
        {row.preference?"个人偏好":"项目进度"} · 保存时版本 {row.revision}{row.undone?" · 已撤销":""} · {row.text}
      </li>)}</ul>
      <p>这里列出保存时的原句。当前内容以最新项目和偏好为准。</p>
    </details>}
    {study && !(context?.directory?.bound && context.directory.local) &&
      <StudyOptions key={context?.linkId ?? "ordinary"} choices={study} context={context}/>}
    <div className="flex flex-wrap gap-2 my-2">
      <Button hierarchy="primary" data-project-page disabled={busy || disabled}
        onClick={()=>nextPage(context?.projectId,context?.revision,context?.linkId)}>继续到新对话</Button>
      {context?.directory?.bound && context.directory.local && <Button hierarchy="secondary" data-action="new-analysis" disabled={busy||disabled}
        onClick={()=>nextPage(context.projectId,context.revision,context.linkId,false,true)}>新开仅分析对话并保留输入</Button>}
      {context && continued?.permission && <Button hierarchy="secondary" disabled={busy||disabled}
        onClick={()=>nextPage(context.projectId,context.revision,context.linkId,true)}>只关联新对话</Button>}
      {summary && <Button hierarchy="secondary" data-action="conversation-handoff" disabled={busy||disabled}
        onClick={summary}>单独生成交接摘要（调用模型）</Button>}
    </div>
    <p>{!context ? "未关联项目，将打开空白对话。" : continued?.permission ?
      "默认重新核验本项目许可并带入有效背景，不复制聊天或生成摘要。" :
      "新对话仅关联当前项目，不复制聊天或生成摘要。"}</p>
    {!active && <p className="my-2">仅关联不会把项目背景发送给模型。</p>}
    {context ? <>
      <p>{context.goal}</p>
      {context.directory && <ProjectFiles key={context.revision} directory={context.directory} reference={reference}
        identity={{conversationId,runtimeEpoch,projectId:context.projectId,revision:context.revision}}
        disabled={disabled||busy} refresh={()=>{projectsChanged();void reload();}}/>}
      {context.entries.map(e=><p key={e.entryId} className="my-1 whitespace-pre-wrap">
        {kinds[e.kind]} · {e.origin==="plan"?"计划 · ":""}{e.body}（v{e.version}）{e.reason && " · "+e.reason}{e.conditions && " · "+e.conditions}
      </p>)}
      <div className="flex flex-wrap gap-2 mt-2">
      <Button hierarchy="secondary" onClick={()=>open(context.projectId)}>查看项目</Button>
      </div>
      {continued && <div className="my-2 space-y-2">
        <p>受管项目 · {continued.principal} · 无需目录。此处不授予文件读写、索引、本机执行或独立摘要权限。</p>
        <p>前台对话 · {continued.target.provider} / {continued.target.modelId} · {continued.target.baseUrl}</p>
        {continued.permission && <>
          <p>{continued.permission.includeFuture?"包括以后确认的普通修订":"仅限当前事实版本"} ·
            {continued.permission.expiresAt ? new Date(continued.permission.expiresAt).toLocaleString()+" 到期":"直到撤销"}
            {continued.compression?" · 含同目标必要压缩":" · 不含压缩"}</p>
          {!active && <Button hierarchy="secondary" disabled={busy||disabled} onClick={()=>void select("reuse")}>使用已授权背景</Button>}
          {!continued.compression && <Button hierarchy="secondary" disabled={busy||disabled}
            onClick={()=>void select("allowCompression")}>按相同范围和期限允许同目标必要压缩</Button>}
          {continued.compression && <Button hierarchy="tertiary" disabled={busy} onClick={()=>void select("stopCompression")}>仅撤销压缩</Button>}
          <Button hierarchy="secondary" disabled={busy} data-project-withdraw onClick={()=>void select("withdraw")}>撤销项目持续许可</Button>
        </>}
        {continued.active && <details><summary>本次带入的项目记录与版本</summary>
          <pre className="whitespace-pre-wrap break-all">{continued.preview}</pre></details>}
        {!active && !continued.permission && <Button hierarchy="secondary" data-project-remember-review disabled={busy||disabled}
          onClick={()=>setReview(continued.fingerprint)}>核对并记住项目背景</Button>}
        {!active && review===continued.fingerprint && <>
          <p>包括用户确认的限制、决定、进展、待办与下一步。排除原句、关联全文、私密资料和外部声明。</p>
          <pre className="whitespace-pre-wrap break-all" data-project-facts>{continued.preview}</pre>
          <label className="block">保留期限 <select value={days} onChange={e=>setDays(e.target.value)}>
            <option value="7">7 天</option><option value="30">30 天</option><option value="0">直到撤销</option></select></label>
          <label className="block"><input type="checkbox" checked={future} onChange={e=>setFuture(e.target.checked)}/> 包括以后确认的普通修订</label>
          <label className="block"><input type="checkbox" checked={compression} onChange={e=>setCompression(e.target.checked)}/> 同一目标的必要压缩</label>
          <Button hierarchy="primary" disabled={busy||disabled} data-project-remember onClick={()=>void select("remember")}>允许并带入</Button>
        </>}
      </div>}
      {continued?.active ? null : disclosure?.active ? <>
        <p>本会话对话和压缩使用 {disclosure.destination.modelId}。撤销后将停止后续披露，需在新对话中继续。</p>
        <Button hierarchy="secondary" data-project-revoke disabled={busy} onClick={()=>void authorize(true)}>撤销背景授权</Button>
      </> : <>
        <Button hierarchy="tertiary" data-chat-unlink disabled={busy||disabled} onClick={()=>void change("unlink",context)}>解除关联</Button>
        <Button hierarchy="secondary" data-project-review disabled={busy||disabled||!disclosure}
          onClick={()=>setReview(disclosure?.fingerprint ?? "")}>仅本对话 · 核对目标、限制与决定</Button>
        {!disclosure && <p>模型不可用或背景未通过检查，可保留本地关联。</p>}
        {disclosure && review===disclosure.fingerprint && <div className="my-2">
          <p>本对话及压缩 · {disclosure.destination.provider} / {disclosure.destination.modelId} · {disclosure.destination.baseUrl}</p>
          <p>每次请求约带入 {disclosure.characters} 字符。不包含关联资料、外部声明或工具授权。</p>
          <details><summary className="cursor-pointer">查看完整发送文本</summary>
            <pre className="whitespace-pre-wrap break-all my-2" data-project-payload>{disclosure.preview}</pre>
          </details>
          <p>确认后从下次请求起生效。撤销、退出登录或修改决定后，需新建对话继续。</p>
          <Button hierarchy="primary" data-project-consent disabled={busy||disabled} onClick={()=>void authorize(false)}>带此背景继续</Button>
          <Button hierarchy="tertiary" disabled={busy} onClick={()=>setReview("")}>仅关联</Button>
        </div>}
      </>}
    </> : choices ? <>
      {!choices.length && <p>请先在工作台新建或恢复项目。</p>}
      {choices.map(p=><Button key={p.projectId} hierarchy="secondary" disabled={busy||disabled}
        data-chat-link onClick={()=>void change("link",p)}>仅关联 · {p.name}</Button>)}
    </> : <Button hierarchy="secondary" data-chat-choose disabled={busy||disabled} onClick={()=>void change("list")}>选择项目</Button>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
