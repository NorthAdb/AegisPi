import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { api } from "../client/api";
import { projectPost, projectsChanged, useProjectRefresh } from "../client/projects";

type Study={
  restricted?:boolean;preference?:string;projectId?:string;name?:string;revision?:number;saved?:boolean;undone?:boolean;
  eligible?:boolean;changes?:{kind:string;before?:string;after:string}[];
};
type Options={linkId:string;projectId?:string;revision?:number;progress:boolean;personaVersion?:number};
export type StudyChoices=RefObject<Options|null>;
export type StudyIntent={choice:Options;chatKey:string;consumed?:boolean};

export function StudyOptions({choices,context}:{
  choices:StudyChoices;context:{linkId:string;projectId:string;revision:number}|null;
}) {
  const [progress,setProgress]=useState(false);
  const [version,setVersion]=useState<number>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const {linkId="",projectId,revision}=context ?? {};
  useLayoutEffect(()=>{
    choices.current={linkId,projectId,revision,progress,personaVersion:version};
    return ()=>{choices.current=null};
  },[choices,linkId,projectId,revision,progress,version]);
  return <fieldset data-learning className="my-2 space-y-2 rounded-lg border border-line p-2">
    <legend>本页后续新消息 · 自动记录</legend>
    {context && <label className="block"><input type="checkbox" checked={progress} data-study-progress
      onChange={e=>setProgress(e.target.checked)}/> 当前项目的学习进度和下一步</label>}
    <label className="block"><input type="checkbox" checked={version!==undefined} disabled={busy} data-study-preference
      onChange={async e=>{
        if (!e.target.checked) {setVersion(undefined);return}
        setBusy(true);setError(false);
        try {
          const {data}=await api.getPersona();
          if (!data.ok) throw Error();
          setVersion(data.persona.version);
        } catch {setError(true)} finally {setBusy(false)}
      }}/> 我的常用回答偏好</label>
    {error && <p role="alert">无法核实偏好版本，未开启。</p>}
    <p>仅记录明确的普通表达。重要、存疑或不支持的内容请手动核对。刷新、换项目或离开此对话后关闭。已授权的后续版本可能用于模型请求。不会增加授权。</p>
  </fieldset>;
}

type Props={conversationId:string;runtimeEpoch:string;commandId:string;disabled:boolean;choices:StudyChoices;intent?:StudyIntent};
export function StudyNote({disabled,choices,intent,...source}:Props) {
  const [note,setNote]=useState<Study>();
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState("");
  const [refresh,update]=useState(0);
  const {conversationId,runtimeEpoch,commandId}=source;
  const generation=useRef(0);
  useProjectRefresh(()=>update(n=>n+1),()=>{generation.current++;setNote(undefined)});
  async function change(current:Study,turn:number,auto?:StudyIntent) {
    if (generation.current!==turn || busy) return;
    const persona=!!current.preference;
    setBusy(true);setFeedback("");
    try {
      const {study}=await projectPost<{study:Study}>("study",{...source,commit:{
        projectId:current.projectId,revision:current.revision,undo:!!current.saved,persona,
        automatic:auto && {chatKey:auto.chatKey,linkId:auto.choice.linkId,kind:persona?"preference":"progress"}}});
      if (turn!==generation.current) return;
      setNote(study);
      if (persona && choices.current && choices.current.personaVersion===current.revision)
        choices.current.personaVersion=study.revision;
      projectsChanged();
    } catch {
      if (generation.current===turn) setFeedback("保存结果待核实。请重新打开项目或偏好，核对权限和最新版本。");
    } finally {setBusy(false)}
  }
  useEffect(()=>{
    const turn=++generation.current;
    // A focus refresh can occur between pointer down and up. Keep the button
    // mounted for this command. A commit independently verifies the version.
    if (disabled || document.hidden || !navigator.onLine) {setNote(undefined);return}
    const controller=new AbortController();
    void projectPost<{study:Study}>("study",{conversationId,runtimeEpoch,commandId},controller.signal)
      .then(({study})=>{
        if (controller.signal.aborted || turn!==generation.current) return;
        setNote(study);
        if (!intent || intent.consumed || !study.eligible || study.saved || study.undone ||
            study.restricted || intent.choice!==choices.current || document.hidden) return;
        const options=intent.choice;
        if (study.preference ? options.personaVersion!==study.revision :
            !options.progress || options.projectId!==study.projectId || options.revision!==study.revision) return;
        intent.consumed=true;
        void change(study,turn,intent);
      }).catch(()=>{if (!controller.signal.aborted && generation.current===turn) setNote(undefined)});
    return ()=>{generation.current++;controller.abort()};
  },[conversationId,runtimeEpoch,commandId,disabled,intent,refresh]);
  if (!note || disabled) return null;
  if (note.restricted) return <p className="text-xs text-muted">当前模式未写入记忆。需要保存时，请在设置或项目中单独确认。</p>;
  return <aside data-study-note className="my-2 space-y-1 rounded-lg border border-line p-3 text-xs break-words">
    <strong>{note.preference?"个人偏好":note.name+" · 项目"}第 {note.revision} 版 · {note.undone?"已撤销":note.saved?"已记录":"待确认"}</strong>
    {note.changes?.map(c=><p key={c.kind}>{c.kind==="progress"?"进展":"下一步"} · {c.before ?? "未记录"} → {c.after}</p>)}
    {note.preference && <p>{note.preference} · 追加至个人偏好。已授权的后续请求可能带入。</p>}
    {!note.preference && !note.undone && <p>根据上面这条消息更新。已授权接收后续版本的项目背景可能包含本次变更。</p>}
    {feedback && <p role="status">{feedback}</p>}
    {!note.undone && <button type="button" disabled={busy} className="underline text-accent" onClick={()=>void change(note,generation.current)}>
      {note.saved?"撤销本次记录":"确认记录"}</button>}
  </aside>;
}
