import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { projectPost, projectsChanged, searchSources, sourceRef, useProjectRefresh,
  type Impact, type ProjectSource, type Summary } from "../client/projects";
import "./projects.css";

type Highlight = Impact & { projectId: string; name: string; body: string };

export function ProjectHighlight({ open, compact = false }: { open: (id: string) => void; compact?: boolean }) {
  const [item, setItem] = useState<Highlight | null>(null);
  const request = useRef(0);
  function hide() { request.current++; setItem(null); }
  function load() {
    const version = ++request.current;
    void projectPost<{ highlight: Highlight | null }>("highlight", {}).then(({ highlight }) => {
      if (version === request.current) setItem(highlight);
    }).catch(() => { if (version === request.current) hide(); });
  }
  useEffect(() => { load(); return hide; }, []);
  useProjectRefresh(load, hide);
  if (compact) return item && <div data-project-highlight className="flex items-center gap-2 border-b border-line px-4 py-1 text-xs shrink-0">
    <strong className="truncate">{item.level === 2 ? "优先核对" : "待核实"} · {item.name}</strong>
    <Button hierarchy="tertiary" className="shrink-0" onClick={() => open(item.projectId)}>核对这项变化</Button>
  </div>;
  return item && <article className="project-panel text-left" data-project-highlight>
    <strong>{item.level === 2 ? "优先核对" : "待核实"} · {item.name}</strong>
    <p>{item.body}</p><blockquote>{item.quote}</blockquote>
    <p className="text-xs text-muted">{item.title} · {item.reason}</p>
    <Button hierarchy="secondary" onClick={() => open(item.projectId)}>核对这项变化</Button>
  </article>;
}

export function MaterialProjectLink({ id }: { id: string }) {
  const [projects, setProjects] = useState<Summary[]>();
  const [item, setItem] = useState<ProjectSource>();
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const receipt = useRef("");
  function close() {
    request.current++;
    setProjects(undefined); setItem(undefined); setSelected(""); setBusy(false);
  }
  useProjectRefresh(close, close);
  async function load() {
    const token = ++request.current;
    setBusy(true); setNotice("");
    try {
      const [list, { sources }] = await Promise.all([
        projectPost<{ projects: Summary[] }>("list", {}), searchSources({ kind: "material", exactId: id }),
      ]);
      if (request.current !== token) return;
      const current = sources.find(s => s.id === id && s.kind === "material");
      if (!current) { setNotice("此版本暂不可关联，请核对原典和读权。"); return; }
      setItem(current); setProjects(list.projects.filter(p => p.status === "active"));
    } catch { if (request.current === token) setNotice("无法载入可关联项目，请重试。"); }
    finally { if (request.current === token) setBusy(false); }
  }
  async function link() {
    const target = projects?.find(p => p.projectId === selected);
    if (!target || !item || busy) return;
    const token = ++request.current;
    setBusy(true);
    try {
      await projectPost("save", { action: "link", projectId: selected, expectedRevision: target.revision,
        receipt: receipt.current, source: sourceRef(item) });
      projectsChanged();
      if (token === request.current) { close(); setNotice("已关联到项目。"); }
    } catch (e) {
      if (token !== request.current) return;
      if (e === "already_linked") { close(); setNotice("这份资料已经关联。"); }
      else if (e === "project_vault_mismatch") { close(); setNotice("请切回项目原知识库，或在当前知识库新建项目。"); }
      else if (e === 409 || e === 403 || e === 404 || e === "source_changed") { close(); setNotice("项目或资料已变化，请重新选择。"); }
      else setNotice("结果未确认，可重试。");
    } finally { if (token === request.current) setBusy(false); }
  }
  return <div className="project-actions">
    {projects ? <>
      {projects.length ? <>
        <select className="project-select" aria-label="选择项目" value={selected} disabled={busy}
          onChange={e => { setSelected(e.target.value); receipt.current = crypto.randomUUID(); }}>
          <option value="">选择项目</option>
          {projects.map(p => <option key={p.projectId} disabled={p.vaultUnavailable} value={p.projectId}>{p.name}{p.vaultUnavailable && "（原知识库不可用）"} · {p.goal || p.projectId.slice(-6)}</option>)}
        </select>
        <Button hierarchy="secondary" disabled={busy || !selected} onClick={link}>仅本地关联</Button>
      </> : <p>请先在工作台新建项目。</p>}
      <Button hierarchy="tertiary" onClick={close}>取消</Button>
    </> : <Button hierarchy="tertiary" disabled={busy} data-link-material onClick={load}>关联到项目</Button>}
    <span role="status">{notice}</span>
  </div>;
}
