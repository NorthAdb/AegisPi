import { useEffect, useState } from "react";
import { api, type PersonaResponse } from "../client/api";
import { projectPost, projectsChanged } from "../client/projects";

type Study={
  restricted?:boolean;preference?:string;projectId?:string;name?:string;revision?:number;saved?:boolean;undone?:boolean;
  changes?:{kind:string;before?:string;after:string}[];
};
type Props={conversationId:string;runtimeEpoch:string;commandId:string;disabled:boolean};
export function StudyNote({disabled,...source}:Props) {
  const [note,setNote]=useState<Study>();
  const [persona,setPersona]=useState<PersonaResponse>();
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState("");
  const {conversationId,runtimeEpoch,commandId}=source;
  useEffect(()=>{
    if (disabled) return;
    const controller=new AbortController();
    void projectPost<{study:Study}>("study",{conversationId,runtimeEpoch,commandId},controller.signal)
      .then(({study})=>{if (!controller.signal.aborted) setNote(study)}).catch(()=>{});
    return ()=>controller.abort();
  },[conversationId,runtimeEpoch,commandId,disabled]);
  if (!note || disabled) return null;
  if (note.restricted) return <p className="text-xs text-muted">当前模式未写入记忆。需要保存时，请在设置或项目中单独确认。</p>;
  async function change(current:Study) {
    setBusy(true);setFeedback("");
    try {
      if (current.preference) {
        const {study}=await projectPost<{study:Study}>("study",source);
        if (study.restricted || study.preference!==current.preference) throw Error();
        if (!persona) {
          const {data}=await api.getPersona();
          if (!data.ok) throw Error();
          if (data.persona.contentText.split("\n").includes(current.preference)) {setFeedback("已记录这条偏好。");return}
          setPersona(data);return;
        }
        const text=persona.persona.contentText;
        const saved=await api.savePersona({expectedVersion:current.saved ? persona.persona.version+1 : persona.persona.version,
          contentText:current.saved?text:[text,current.preference].filter(Boolean).join("\n")});
        if (!saved.data.ok) throw Error();
        setNote({...current,saved:!current.saved,undone:current.saved});
        setFeedback("个人偏好已更新至第 "+saved.data.persona.version+" 版。");
      } else {
        const {study}=await projectPost<{study:Study}>("study",{...source,commit:{
          projectId:current.projectId,revision:current.revision,undo:!!current.saved}});
        setNote(study);projectsChanged();
      }
    } catch {
      setFeedback("保存结果待核实。请重新打开项目或偏好，核对权限和最新版本。");
      setPersona(undefined);
    } finally {setBusy(false)}
  }
  return <aside data-study-note className="my-2 space-y-1 rounded-lg border border-line p-3 text-xs break-words">
    <strong>{note.preference?"个人偏好":note.name+" · 项目第 "+note.revision+" 版"} · {note.undone?"已撤销":note.saved?"已记录":"待确认"}</strong>
    {note.changes?.map(c=><p key={c.kind}>{c.kind==="progress"?"进展":"下一步"} · {c.before ?? "未记录"} → {c.after}</p>)}
    {note.preference && <p>{note.preference}</p>}
    {persona && <p>原偏好第 {persona.persona.version} 版。{persona.destinationAuthorized ?
      "当前模型已获偏好授权，后续请求可能使用这条内容。" : "此次不增加模型披露授权。"}</p>}
    {!note.preference && !note.undone && <p>根据上面这条消息更新。已授权接收后续版本的项目背景可能包含本次变更。</p>}
    {feedback && <p role="status">{feedback}</p>}
    {!note.undone && <button type="button" disabled={busy} className="underline text-accent" onClick={()=>void change(note)}>
      {note.saved?"撤销本次记录":note.preference && !persona?"核对个人偏好":"确认记录"}</button>}
  </aside>;
}
