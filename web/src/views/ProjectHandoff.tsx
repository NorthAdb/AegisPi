import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { projectPost } from "../client/projects";
import { currentSession } from "../client/request";
import { AUTH_ENDED } from "../client/tab-drafts";
import type { Project } from "./ProjectPanel";

type Preview = { text: string; confirmation: string };
const labels = { progress: "进展", decision: "决定", constraint: "限制", pending: "待决", next: "下一步" };

export function ProjectHandoff({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  return <details data-project-handoff onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>跨工具交接</summary>
    {open && <HandoffForm project={project} />}
  </details>;
}

function HandoffForm({ project }: { project: Project }) {
  const [target, setTarget] = useState("");
  const [purpose, setPurpose] = useState("");
  const [fourLines, setFourLines] = useState(false);
  const [fields, setFields] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const session = useRef(currentSession());
  const choices = [{ id: "goal", label: "项目名与目标", body: [project.name, project.goal].filter(Boolean).join(" · "), required: false },
    ...project.entries.filter(e => !e.linked && e.origin !== "external_claim" &&
      (e.status === "confirmed" || (e.status === "proposed" && (e.kind === "pending" || e.kind === "next"))))
      .map(e => ({ id: e.entryId, label: e.origin === "plan" && e.kind !== "constraint" ? "计划" : labels[e.kind], body: e.body, required: e.kind !== "progress" }))];
  const ready = !!target.trim() && !!purpose && !!fields.length && choices.every(c => !c.required || fields.includes(c.id));

  function invalidate() {
    generation.current++;
    setBusy(false);
    setPreview(undefined);
    setNotice("");
  }
  useEffect(() => {
    const events = [AUTH_ENDED, "offline", "pagehide"];
    for (const name of events) window.addEventListener(name, invalidate);
    return () => {
      generation.current++;
      for (const name of events) window.removeEventListener(name, invalidate);
    };
  }, []);
  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(() => {
      invalidate();
      setNotice("预览已过期，请重新预览。");
    }, 300000);
    return () => clearTimeout(timer);
  }, [preview]);

  async function submit(copy: boolean) {
    if (!ready || busy || (copy && !preview?.confirmation)) return;
    const token = ++generation.current;
    const valid = () => token === generation.current && navigator.onLine &&
      !document.hidden && currentSession() === session.current;
    if (!valid()) { invalidate(); return; }
    setBusy(true); setNotice("");
    try {
      const result = await projectPost<Preview>("handoff", {
        projectId: project.projectId, expectedRevision: project.revision, target: target.trim(),
        purpose, fourLines, fields, ...(copy ? { confirm: preview!.confirmation } : {}),
      });
      if (!valid()) return;
      if (!result.text || (!copy && !result.confirmation) || (copy && result.text !== preview!.text)) throw 409;
      if (!copy) {
        setPreview(result);
        requestAnimationFrame(() => {
          if (valid()) document.querySelector<HTMLElement>("[data-handoff-text]")?.focus();
        });
        return;
      }
      try {
        await navigator.clipboard.writeText(result.text);
        if (valid()) { setPreview(undefined); setNotice("已复制。请自行粘贴到所选工具。"); }
      } catch {
        if (valid()) {
          setPreview({ text: result.text, confirmation: "" });
          setNotice("复制失败，预览已保留。请允许剪贴板写入后重新预览并确认。");
        }
      }
    } catch (error) {
      if (!valid()) return;
      setPreview(undefined);
      setNotice(error === 400 ? "无法生成交接，请检查目标与勾选内容。" :
        "无法确认项目版本或分享权限，请刷新项目后重新预览。");
    } finally { if (token === generation.current) setBusy(false); }
  }

  return <fieldset disabled={busy} className="project-entry" data-handoff-form>
    <p>只在本地整理你明确允许分享的字段。不会调用模型、启动其他工具或自动发送。</p>
    <label>交接目标<input data-handoff-target value={target} autoComplete="off" maxLength={80}
      placeholder="输入接收工具名称" onChange={e => { invalidate(); setTarget(e.target.value); }} /></label>
    <label>交接目的<select data-handoff-purpose value={purpose} onChange={e => { invalidate(); setPurpose(e.target.value); }}>
      <option value="">请选择</option><option value="continue">继续工作</option><option value="review">独立评审</option>
    </select></label>
    <strong>允许分享的内容</strong>
    <p className="text-xs text-muted">请逐项确认。为保留必要约束，生效的决定、限制和未完成事项必须一并交接。不会附上来源摘录或外部声明。</p>
    {choices.map(c => <label key={c.id}>
      <input type="checkbox" data-handoff-field={c.id} checked={fields.includes(c.id)}
        onChange={e => { invalidate(); setFields(e.target.checked ? [...fields, c.id] : fields.filter(id => id !== c.id)); }} />
      {" "}{c.label}{c.required && "（必选）"} · {c.body}
    </label>)}
    <label><input type="checkbox" data-handoff-lines checked={fourLines} onChange={e => { invalidate(); setFourLines(e.target.checked); }} />
      {" "}请对方结束时按进展、新决定、新限制、待决四行返回</label>
    <div className="project-actions">
      <Button hierarchy="secondary" data-handoff-preview disabled={!ready} onClick={() => submit(false)}>预览交接文本</Button>
      {busy && <span role="status">正在核对项目与权限…</span>}
    </div>
    {preview && <>
      <strong>将复制到剪贴板 · {target.trim()}</strong>
      <p data-handoff-text className="max-h-80 overflow-auto custom-scroll" tabIndex={0}>{preview.text}</p>
      <div className="project-actions">
        <Button hierarchy="primary" data-handoff-copy disabled={!preview.confirmation} onClick={() => submit(true)}>确认复制</Button>
        <Button hierarchy="tertiary" onClick={invalidate}>取消预览</Button>
      </div>
    </>}
    {notice && <p data-handoff-notice role="status">{notice}</p>}
  </fieldset>;
}
