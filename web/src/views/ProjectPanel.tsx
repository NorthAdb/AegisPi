import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { reqJson } from "../client/request";
import "./projects.css";

const kinds = { progress: "进展", decision: "决定", constraint: "限制", pending: "待决", next: "下一步" };
const states = { confirmed: "已确认", proposed: "待核实", abandoned: "已放弃", superseded: "已替代" };
const origins = { external_claim: "外部声明", personal_judgment: "个人判断", plan: "计划", implemented: "已实施" };
type Entry = {
  entryId: string; version: number; kind: keyof typeof kinds; status: keyof typeof states;
  origin: keyof typeof origins; body: string; reason: string | null; conditions: string | null;
  match: { subject: string; aliases: string[]; type: "locked" | "minimum" | "capability"; value: string; platform: string; channel: string } | null;
};
type Summary = { projectId: string; name: string; goal: string; revision: number; status: "active" | "archived" };
type Project = Summary & { entries: Entry[]; history: Entry[] };
type Draft = Omit<Entry, "entryId" | "version"> & { selected: boolean; entryId?: string; expectedVersion?: number };
function split(text: string): Draft[] {
  if (!text.trim()) return [];
  const keys = { 进展: "progress", 新决定: "decision", 新限制: "constraint", 待决: "pending" } as const;
  const lines = text.trim().split(/\r?\n/).filter(line => line.trim());
  const parsed = lines.map(line => /^\s*(进展|新决定|新限制|待决)\s*[:：]\s*(.+)$/u.exec(line));
  const draft = (kind: Draft["kind"], body: string): Draft => ({ kind, body, selected: kind === "progress" || kind === "pending",
    status: kind === "pending" ? "proposed" : "confirmed", origin: "personal_judgment", reason: "", conditions: "", match: null });
  return parsed.length <= 16 && parsed.every(m => m?.[2]?.trim())
    ? parsed.map(m => draft(keys[m![1] as keyof typeof keys], m![2]!.trim()))
    : [draft("progress", text.trim())];
}
async function post<T>(action: string, body: unknown) {
  const { data, status } = await reqJson<T & { ok: boolean }>("/api/projects/" + action, {
    method: "POST", cache: "no-store", body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  if (!data.ok) throw status;
  return data;
}
function EntryForm({ row, change }: { row: Draft; change: (value: Partial<Draft>) => void }) {
  const m = row.match;
  return <div className="project-entry">
    <label><input type="checkbox" checked={row.selected} onChange={e => change({ selected: e.target.checked })} /> 记入{kinds[row.kind]}</label>
    <p>{row.body}</p>
    {row.selected && <details open={!!row.entryId}>
      <summary>修改内容、状态与依据{row.kind === "decision" && " · 匹配条件"}</summary>
      <label>内容<textarea value={row.body} onChange={e => change({ body: e.target.value })} /></label>
      <div className="project-actions">
        <label>来源<select value={row.origin} onChange={e => change({ origin: e.target.value as Draft["origin"] })}>
          {Object.entries(origins).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>状态<select value={row.status} onChange={e => change({ status: e.target.value as Draft["status"] })}>
          {Object.entries(states).slice(0, row.entryId ? 4 : 2).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </div>
      <label>原因<input value={row.reason ?? ""} onChange={e => change({ reason: e.target.value })} /></label>
      <label>适用条件<input value={row.conditions ?? ""} onChange={e => change({ conditions: e.target.value })} /></label>
      {row.kind === "decision" && <>
        <label><input type="checkbox" checked={!!m} onChange={e => {
          const parts = /([\p{L}][\p{L}\d_.-]*)\s+v?(\d+(?:\.\d+)+)/u.exec(row.body);
          change({ match: e.target.checked ? { subject: parts?.[1] ?? "", aliases: [], type: "locked",
            value: parts?.[2] ?? "", platform: "", channel: "" } : null });
        }} /> 保存匹配条件</label>
        {m && <>
          <label>约束<select value={m.type} onChange={e => change({ match: { ...m, type: e.target.value as typeof m.type } })}>
            <option value="locked">锁定版本</option><option value="minimum">最低版本</option><option value="capability">能力</option>
          </select></label>
          {(["subject","value","platform","channel"] as const).map((key,i) => <label key={key}>
            {["对象","约束值","平台","发布通道"][i]}<input value={m[key]} onChange={e => change({ match: { ...m, [key]: e.target.value } })} /></label>)}
          <label>别名（逗号分隔）<input value={m.aliases.join(",")} onChange={e => change({ match: { ...m, aliases: e.target.value.split(/[,，]/) } })} /></label>
        </>}
      </>}
    </details>}
  </div>;
}

export function ProjectPanel() {
  const [list, setList] = useState<Summary[]>([]);
  const [project, setProject] = useState<Project>();
  const [mode, setMode] = useState<"view" | "create" | "edit" | "archive" | "restore">("view");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [raw, setRaw] = useState("");
  const [rows, setRows] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<Project>();
  const [notice, setNotice] = useState("");
  const attempt = useRef<{ hash: string; receipt: string } | undefined>(undefined);
  const lock = useRef(false);
  const generation = useRef(0);
  const dirty = mode !== "view" || rows.length > 0;
  function reset() {
    setRows([]); setRaw(""); setMode("view"); setLatest(undefined); setError(""); attempt.current = undefined;
  }
  function failure(status: unknown) {
    if (status === 403 || status === 401 || status === 404) {
      reset(); setProject(undefined); setList([]); setError("项目不可用，请核对登录身份和访问权限。");
    } else setError(status === 400 ? "请检查必填项、内容长度及敏感信息。" : "暂时无法确认结果，请重新加载或重试。");
  }
  async function load(id?: string) {
    const token = ++generation.current;
    setBusy(true);
    try {
      const { projects } = await post<{ projects: Summary[] }>("list", {});
      const detail = id ? (await post<{ project: Project }>("detail", { projectId: id })).project : undefined;
      if (token === generation.current) { reset(); setList(projects); setProject(detail); }
    } catch (err) { if (token === generation.current) failure(err); }
    finally { if (token === generation.current) setBusy(false); }
  }
  useEffect(() => {
    void load();
    return () => { generation.current++; };
  }, []);
  useEffect(() => {
    const refresh = () => { if (!dirty && !busy && !lock.current) void load(project?.projectId); };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => { window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh); };
  }, [dirty,busy,project]);
  async function save(action: string, fields = {}) {
    if (lock.current || busy) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    const command = { action, ...fields, ...(action === "create" ? {} : { projectId: project!.projectId, expectedRevision: project!.revision }) };
    const hash = JSON.stringify(command);
    if (attempt.current?.hash !== hash) attempt.current = { hash, receipt: crypto.randomUUID() };
    try {
      const saved = await post<{ projectId: string }>("save", { ...command, receipt: attempt.current.receipt });
      reset(); setNotice("已保存"); await load(saved.projectId);
    } catch (err) {
      if (err === 409 && project) {
        try { setLatest((await post<{ project: Project }>("detail", { projectId: project.projectId })).project); }
        catch (readError) { failure(readError); }
      } else failure(err);
    } finally { setBusy(false); lock.current = false; }
  }
  const active = project?.status === "active";
  const selected = rows.filter(r => r.selected);
  return <fieldset disabled={busy} className="project-panel" aria-label="我的项目">
    <div className="project-actions">
      <strong>我的项目</strong>
      <Button hierarchy="secondary" data-project-new disabled={dirty} onClick={() => { setName(""); setGoal(""); setMode("create"); setNotice(""); }}>新建项目</Button>
      <Button hierarchy="tertiary" disabled={dirty} onClick={() => load(project?.projectId)}>刷新</Button>
      <span role="status">{busy ? "正在处理…" : notice}</span>
    </div>
    {error && <p role="alert">{error}</p>}
    {!list.length && !error && !busy && mode === "view" && <p>建一个项目，记下目标、决定和限制。无需绑定知识库。</p>}
    {!!list.length && <div className="project-actions">{list.map(p =>
      <Button key={p.projectId} disabled={dirty} data-project-id={p.projectId} hierarchy={p.projectId === project?.projectId ? "primary" : "tertiary"}
        onClick={() => { setNotice(""); void load(p.projectId); }}>{p.name}{p.status === "archived" && " · 已归档"}</Button>)}</div>}
    {latest && <div role="alert" data-project-conflict>
      <strong>另一窗口已修改项目。请核对最新内容，草稿仍在下方。</strong>
      <p>{latest.name} · 第 {latest.revision} 版</p><p>{latest.goal}</p>
      {latest.entries.map(e => <p key={e.entryId}>{kinds[e.kind]} · {e.body}</p>)}
      <Button hierarchy="secondary" onClick={() => load(latest.projectId)}>放弃草稿，打开最新版</Button>
      {mode === "edit" && latest.status === "active" && <Button hierarchy="tertiary" onClick={() => {
        setProject(latest); setLatest(undefined); setNotice("请核对草稿后再次保存");
      }}>保留草稿，按第 {latest.revision} 版重新编辑</Button>}
    </div>}
    {(mode === "create" || mode === "edit") ? <form onSubmit={e => { e.preventDefault(); void save(mode, { name: name.trim(), goal }); }}>
      <label>项目名称<input autoFocus required maxLength={120} data-project-name value={name} onChange={e => setName(e.target.value)} /></label>
      <label>目标<textarea data-project-goal maxLength={2000} value={goal} onChange={e => setGoal(e.target.value)} /></label>
      <div className="project-actions"><Button type="submit" data-project-save hierarchy="primary" disabled={!name.trim() || !!latest}>保存项目</Button>
        <Button type="button" hierarchy="tertiary" onClick={() => latest ? load(latest.projectId) : reset()}>取消</Button></div>
    </form> : project && <>
      <div className="project-actions"><h2>{project.name}</h2><span>第 {project.revision} 版</span>
        {active && <Button hierarchy="tertiary" data-project-edit disabled={dirty} onClick={() => { setName(project.name); setGoal(project.goal); setMode("edit"); }}>编辑</Button>}
        <Button hierarchy="tertiary" disabled={dirty} onClick={() => setMode(active ? "archive" : "restore")}>{active ? "归档" : "恢复"}</Button>
      </div>
      <p>{project.goal || "尚未填写目标"}</p>
      {mode !== "view" && <div className="project-actions">
        {active ? "归档后停止新增记录和提示，历史保留。" : "恢复后可继续记录，不补发旧提示。"}
        <Button hierarchy="secondary" disabled={!!latest} onClick={() => save(mode)}>{active ? "确认归档" : "确认恢复"}</Button>
        <Button hierarchy="tertiary" onClick={reset}>取消</Button>
      </div>}
      {active && mode === "view" && <>
        {!rows.some(r => r.entryId) && <label>记入项目
          <textarea data-project-quick value={raw} placeholder="写下进展，或分行粘贴进展、新决定、新限制、待决。每行标签后加冒号。"
            onChange={e => { setRaw(e.target.value); setRows(split(e.target.value)); setNotice(""); }} /></label>}
        {rows.map((row,i) => <EntryForm key={i} row={row} change={patch => setRows(rows.map((r,j) => i===j ? { ...r, ...patch } : r))} />)}
        {!!rows.length && <div className="project-actions">
          <Button hierarchy="primary" data-project-confirm disabled={!selected.length || !!latest} onClick={() => save("entries", {
            entries: selected.map(({ selected, ...r }) => ({ ...r, match: r.match && { ...r.match, aliases: r.match.aliases.map(a => a.trim()).filter(Boolean) } })),
          })}>确认记入 {selected.length} 条</Button>
          <Button hierarchy="tertiary" onClick={reset}>放弃草稿</Button>
        </div>}
      </>}
      {project.entries.filter(e => !["superseded","abandoned"].includes(e.status)).map(e =>
        <article className="project-entry" key={e.entryId}>
          <div className="project-actions"><strong>{kinds[e.kind]}</strong><span>{states[e.status]} · {origins[e.origin]} · v{e.version}</span>
            {active && <Button hierarchy="tertiary" disabled={dirty} onClick={() => {
              const { entryId, version, kind, status, origin, body, reason, conditions, match } = e;
              setRows([{ entryId, expectedVersion: version, kind, status, origin, body, reason, conditions, match, selected: true }]);
            }}>纠正</Button>}</div>
          <p>{e.body}</p>{e.reason && <p>原因　{e.reason}</p>}{e.conditions && <p>条件　{e.conditions}</p>}
          {e.match && <p>匹配条件　{[e.match.subject, ...e.match.aliases,
            ({ locked: "锁定版本", minimum: "最低版本", capability: "能力" })[e.match.type],
            e.match.value, e.match.platform, e.match.channel].filter(Boolean).join(" · ")}</p>}
        </article>)}
      {!!project.history.length && <details><summary>历程 · {project.history.length} 条记录</summary>
        {project.history.map(e => <p key={e.entryId+e.version}>{kinds[e.kind]} v{e.version} · {states[e.status]}　{e.body}</p>)}
      </details>}
    </>}
  </fieldset>;
}
