import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { projectPost, projectsChanged, searchSources, sourceRef, useProjectRefresh, type Summary } from "../client/projects";
import { AUTH_ENDED } from "../client/tab-drafts";

type Context = Pick<Summary,"name"|"goal"|"projectId"|"revision"> & {
  linkId:string; entries:{entryId:string; kind:string; body:string; conditions?:string; reason?:string}[];
  disclosure:{available:false}|{available:true;active:boolean;preview:string;fingerprint:string;characters:number;
    destination:{provider:string;modelId:string;baseUrl:string}};
};

export function ChatProject({ conversationId, runtimeEpoch, open, nextPage, disabled }: {
  nextPage:(projectId:string,revision:number,fromLinkId:string)=>void;
  conversationId:string; runtimeEpoch:string; open:(id:string)=>void; disabled:boolean;
}) {
  const [context,setContext] = useState<Context|null>();
  const [choices,setChoices] = useState<Summary[]>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [review,setReview] = useState("");
  const [revoked,setRevoked] = useState(false);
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
  async function authorize(revoke:boolean) {
    if (!disclosure || busy) return;
    const id = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const response = await projectPost<{context:Context|null}>("context",{
        conversationId,runtimeEpoch,...(revoke ? {revoke:true} : {confirm:review}),
      });
      if (id!==generation.current) return;
      setReview("");
      setContext(response.context);
      setRevoked(revoke);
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
  if (revoked) return <p role="status" className="text-xs px-4 py-2">已撤销背景授权。请新建对话继续，先前发送的内容无法收回。</p>;
  if (context===undefined) return null;
  return <details className="border-b border-line px-4 py-1 text-xs shrink-0 max-h-[30vh] overflow-auto break-words" data-chat-project>
    <summary className="cursor-pointer">{context ? (disclosure?.active ? "已带背景 · " : "仅关联 · ")+context.name : "关联项目"}</summary>
    {!disclosure?.active && <p className="my-2">仅关联不会把项目背景发送给模型。</p>}
    {context ? <>
      <p>{context.goal}</p>
      {context.entries.map(e=><p key={e.entryId} className="my-1 whitespace-pre-wrap">
        {e.kind==="constraint"?"限制":"决定"} · {e.body}{e.reason && " · "+e.reason}{e.conditions && " · "+e.conditions}
      </p>)}
      <div className="flex flex-wrap gap-2 mt-2">
      <Button hierarchy="secondary" onClick={()=>open(context.projectId)}>查看项目</Button>
      <Button hierarchy="secondary" data-project-page disabled={busy || disabled}
        onClick={()=>nextPage(context.projectId,context.revision,context.linkId)}>按项目翻页</Button>
      </div>
      <p className="my-2">项目翻页仅关联新对话，不调用摘要模型，也不复制聊天记录。请在新页核对决定和限制，重新授权后才会带入。</p>
      {disclosure?.active ? <>
        <p>本会话对话和压缩使用 {disclosure.destination.modelId}。撤销后将停止后续披露，需在新对话中继续。</p>
        <Button hierarchy="secondary" data-project-revoke disabled={busy} onClick={()=>void authorize(true)}>撤销背景授权</Button>
      </> : <>
        <Button hierarchy="tertiary" data-chat-unlink disabled={busy||disabled} onClick={()=>void change("unlink",context)}>解除关联</Button>
        <Button hierarchy="secondary" data-project-review disabled={busy||disabled||!disclosure}
          onClick={()=>setReview(disclosure?.fingerprint ?? "")}>核对模型与背景</Button>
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
