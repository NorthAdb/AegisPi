import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { projectPost, projectsChanged, searchSources, sourceRef, useProjectRefresh, type Summary } from "../client/projects";
import { AUTH_ENDED } from "../client/tab-drafts";

type Context = Pick<Summary,"name"|"goal"|"projectId"|"revision"> & {
  linkId:string; entries:{entryId:string; kind:string; body:string; conditions?:string; reason?:string}[];
};

export function ChatProject({ conversationId, runtimeEpoch, open, disabled }: {
  conversationId:string; runtimeEpoch:string; open:(id:string)=>void; disabled:boolean;
}) {
  const [context,setContext] = useState<Context|null>();
  const [choices,setChoices] = useState<Summary[]>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const generation = useRef(0);
  function hide() {
    generation.current++;
    setContext(undefined);
    setChoices(undefined);
    setError("");
    setBusy(false);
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
  if (context===undefined) return null;
  return <details className="border-b border-line px-4 py-1 text-xs shrink-0 max-h-[30vh] overflow-auto break-words" data-chat-project>
    <summary className="cursor-pointer">{context ? "仅关联 · "+context.name : "关联项目"}</summary>
    <p className="my-2">仅在本地组织对话。项目背景发送尚未开放，关联不会向模型提供项目字段。</p>
    {context ? <>
      <p>{context.goal}</p>
      {context.entries.map(e=><p key={e.entryId} className="my-1 whitespace-pre-wrap">
        {e.kind==="constraint"?"限制":"决定"} · {e.body}{e.reason && " · "+e.reason}{e.conditions && " · "+e.conditions}
      </p>)}
      <Button hierarchy="secondary" onClick={()=>open(context.projectId)}>查看项目</Button>
      <Button hierarchy="tertiary" data-chat-unlink disabled={busy||disabled} onClick={()=>void change("unlink",context)}>解除关联</Button>
      <p>解除后保留原对话和历史来源限制。</p>
    </> : choices ? <>
      {!choices.length && <p>请先在工作台新建或恢复项目。</p>}
      {choices.map(p=><Button key={p.projectId} hierarchy="secondary" disabled={busy||disabled}
        data-chat-link onClick={()=>void change("link",p)}>仅关联 · {p.name}</Button>)}
    </> : <Button hierarchy="secondary" data-chat-choose disabled={busy||disabled} onClick={()=>void change("list")}>选择项目</Button>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
