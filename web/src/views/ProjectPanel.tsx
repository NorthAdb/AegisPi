import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { projectPost as post, projectsChanged, useProjectRefresh, type Impact, type SourceLink, type Summary } from "../client/projects";
import { ProjectActivity, type SourceRestrictions } from "./ProjectActivity";
import { ProjectHandoff } from "./ProjectHandoff";
import { ProjectQuote } from "./ProjectQuote";
import { OperationLabel,type Operation,projectionStatus, commandStatus } from "./ProjectFiles";
import "./projects.css";

const kinds = { progress: "进展", decision: "决定", constraint: "限制", pending: "待决", next: "下一步" };
const states = { confirmed: "已确认", proposed: "待核实", abandoned: "已放弃", superseded: "已替代" };
const origins = { external_claim: "外部声明", personal_judgment: "个人判断", plan: "计划", implemented: "已实施" };
type Entry = {
  linked?: boolean;
  entryId: string; version: number; kind: keyof typeof kinds; status: keyof typeof states;
  origin: keyof typeof origins; body: string; reason: string | null; conditions: string | null;
  match: { subject: string; aliases: string[]; type: "locked" | "minimum" | "capability"; value: string; platform: string; channel: string } | null;
};
export type Project = Summary & { commands?:(Operation & {operation:string;projection?:string;reviewed?:boolean;elapsedMs?:number;at:number;status:string;cleanup?:string;code?:number})[]; hasBackground?:boolean; entries: Entry[]; history: Entry[]; alertsEnabled: number; sources: SourceLink[]; impacts: Impact[] };
type Draft = Omit<Entry, "entryId" | "version"> & { selected: boolean; entryId?: string; expectedVersion?: number };
function split(text: string): Draft[] {
  if (!text.trim()) return [];
  const keys = { 进展: "progress", 新决定: "decision", 新限制: "constraint", 待决: "pending", 下一步:"next" } as const;
  const lines = text.trim().split(/\r?\n/).filter(line => line.trim());
  const parsed = lines.map(line => /^\s*(进展|新决定|新限制|待决|下一步)\s*[:：]\s*(.+)$/u.exec(line));
  const draft = (kind: Draft["kind"], body: string): Draft => ({ kind, body, selected: kind === "progress" || kind === "pending" || kind === "next",
    status: kind === "pending" ? "proposed" : "confirmed", origin: kind==="next" ? "plan" : "personal_judgment", reason: "", conditions: "", match: null });
  return parsed.length <= 16 && parsed.every(m => m?.[2]?.trim())
    ? parsed.map(m => draft(keys[m![1] as keyof typeof keys], m![2]!.trim()))
    : [draft("progress", text.trim())];
}
// Suggestions are editable and only created after explicit opt-in. Ambiguous
// versions or conflicting scopes require manual input.
function suggestMatch(body: string, conditions: string | null): NonNullable<Entry["match"]> {
  const text = body + " " + (conditions ?? "");
  const unique = (pattern: RegExp) => {
    const matches = new Set(text.toLowerCase().match(pattern));
    return matches.size === 1 ? [...matches][0]! : "";
  };
  const platform = unique(/\b(?:windows|macos|linux|android|ios|freebsd|darwin|ubuntu|win32|wasm|arm64|x86_64)\b/gi);
  const channel = unique(/正式版|预览版|测试版|\b(?:stable|preview|alpha|beta|nightly|rc)\b/gi);
  const base = { platform, channel, aliases: [] as string[], subject: "", value: "" };
  const type = /最低|至少|不低于|>=|≥|\bminimum\b|\d\+/i.test(text) ? "minimum" : "locked";
  if (/不采用|不使用|不锁定|不支持|低于|至多|最高|[<≤]/.test(body.replaceAll("不低于",""))) return {...base,type};
  const clean = body.replace(/(?:采用|使用|要求|依赖|保留|需要)(?=[a-z])/gi," ");
  const capability = /([a-z][\w.-]*)\s*(?:需支持|必须支持|所需能力|能力)\s*[:：]?\s*([^，。；,;\n]+)/i.exec(clean);
  if (capability) return {...base,type:"capability",subject:capability[1]!,value:capability[2]!.trim()};
  const versions = [...clean.matchAll(/([a-z][\w.-]{0,119})(?=[\s（(最至不锁版>=≥])\s*(?:[（(](?:别名|又名)\s*[:：]?\s*([^()（）]+)[)）]\s*)?(?:(?:最低版本|最低|至少|不低于|锁定|版本|>=|≥|=)\s*)*v?(\d+(?:\.\d+){0,3})(?![\w.-])/gi)];
  if (versions.length !== 1) return {...base,type};
  const [,subject,aliases,value] = versions[0]!;
  return {...base,type,subject:subject!,value:value!,aliases:aliases?.split(/[,，、]/).map(a=>a.trim()).filter(Boolean) ?? []};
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
        {(row.origin === "external_claim" || row.origin === "plan") &&
          <p className="text-xs text-muted">外部声明和计划不会作为当前决定参与自动比对或带入对话。</p>}
        <label><input type="checkbox" checked={!!m} onChange={e => {
          change({ match: e.target.checked ? suggestMatch(row.body, row.conditions) : null });
        }} /> 保存匹配条件</label>
        {m && <>
          <p className="text-xs text-muted">请核对预填条件。修改正文后请同步修改条件，取消勾选可清空。</p>
          <label>约束<select data-match-type value={m.type} onChange={e => change({ match: { ...m, type: e.target.value as typeof m.type } })}>
            <option value="locked">锁定版本</option><option value="minimum">最低版本</option><option value="capability">能力</option>
          </select></label>
          {(["subject","value","platform","channel"] as const).map((key,i) => <label key={key}>
            {["对象","约束值","平台","发布通道"][i]}<input data-match-field={key} value={m[key]} onChange={e => change({ match: { ...m, [key]: e.target.value } })} /></label>)}
          <label>别名（逗号分隔）<input data-match-field="aliases" value={m.aliases.join(",")} onChange={e => change({ match: { ...m, aliases: e.target.value.split(/[,，]/) } })} /></label>
        </>}
      </>}
    </details>}
  </div>;
}

export type SourceReturn = React.RefObject<{ projectId: string; linkId: string; top: number } | undefined>;
export function ProjectPanel({ vault, initialId, onSelect, openSource, returnLink, continueProject, restrictions }: {
  continueProject:(id:string,revision:number)=>void;
  returnLink: SourceReturn;
  restrictions: SourceRestrictions;
  vault: boolean; initialId?: string; onSelect: (id: string) => void; openSource: (source: SourceLink) => void;
}) {
  const [list, setList] = useState<Summary[]>([]);
  const [project, setProject] = useState<Project>();
  const [mode, setMode] = useState<"view" | "create" | "edit" | "archive" | "restore">("view");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [raw, setRaw] = useState("");
  const [edited, setEdited] = useState(false);
  const [replacement, setReplacement] = useState<string>();
  const [rows, setRows] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<Project>();
  const [preview, setPreview] = useState<string>();
  const [hidden, setHidden] = useState(false);
  const [notice, setNotice] = useState("");
  const attempt = useRef<{ hash: string; receipt: string } | undefined>(undefined);
  const lock = useRef(false);
  const generation = useRef(0);
  const dirty = mode !== "view" || rows.length > 0;
  function reset() {
    setEdited(false); setReplacement(undefined);
    setRows([]); setRaw(""); setMode("view"); setLatest(undefined); setPreview(undefined); setError(""); attempt.current = undefined;
  }
  function failure(status: unknown) {
    if (status === "project_vault_mismatch") { setError("知识库已切换，请刷新项目并核对原绑定。"); return; }
    if (status === "source_changed") { setError("请重新查找来源，确认摘取的内容是同一版本的连续原文。"); return; }
    if (status === "already_linked") { setError("已有相同关联，或此对话已属于其他项目。"); return; }
    if (status === "impact_changed") { setError("依据已变化，请刷新后核对。"); setPreview(undefined); return; }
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
      if (token === generation.current) {
        reset(); setList(projects); setProject(detail); setHidden(false);
        if (detail) onSelect(detail.projectId);
      }
    } catch (err) { if (token === generation.current) { setHidden(true); failure(err); } }
    finally { if (token === generation.current) setBusy(false); }
  }
  useEffect(() => {
    if (!project || project.projectId !== initialId) void load(initialId);
    return () => { generation.current++; };
  }, [initialId]);
  useEffect(() => {
    if (!project || project.projectId !== initialId || hidden || busy || !returnLink.current) return;
    const { projectId, linkId, top } = returnLink.current;
    returnLink.current = undefined;
    if (projectId !== project.projectId) return;
    const button = document.querySelector<HTMLButtonElement>('[data-project-open="' + CSS.escape(linkId) + '"]');
    if (!button || button.disabled) {
      setNotice("来源或权限已变化，请重新核对关联活动。");
      document.querySelector<HTMLButtonElement>('[data-action="open-topics"]')?.focus();
      return;
    }
    button.focus({ preventScroll: true });
    const page = button.closest<HTMLElement>("[data-view-panel=workspace]");
    if (page) page.scrollTop += button.getBoundingClientRect().top - top;
    button.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [project, initialId, hidden, busy, returnLink]);
  function hide() {
    generation.current++; setHidden(true); setPreview(undefined); setBusy(lock.current);
  }
  async function refresh() {
    if (busy || lock.current) return;
    const token = ++generation.current;
    try {
      const { projects } = await post<{ projects: Summary[] }>("list", {});
      const current = project ? (await post<{ project: Project }>("detail", { projectId: project.projectId })).project : undefined;
      if (generation.current !== token) return;
      setHidden(false); setList(projects);
      if (hidden) setError("");
      if (!current) return;
      if (JSON.stringify(project) !== JSON.stringify(current)) {
        setPreview(undefined);
        if (!dirty) setProject(current);
        else {
          // Preserve the draft's revision for CAS. Redraw source-backed fields with fresh permissions.
          setProject({ ...current, revision: project!.revision });
          if (latest || (rows.length && current.status === "archived")) setLatest(current);
        }
      }
    } catch (e) { if (generation.current === token) { hide(); failure(e); } }
  }
  useProjectRefresh(refresh, hide);
  async function save(action: string, fields = {}) {
    if (lock.current || busy || (dirty && !["create", "edit", "entries", "archive", "restore"].includes(action))) return;
    generation.current++; lock.current = true; setBusy(true); setError(""); setNotice("");
    const command = { action, ...fields, ...(action === "create" ? {} : { projectId: project!.projectId, expectedRevision: project!.revision }) };
    const hash = JSON.stringify(command);
    if (attempt.current?.hash !== hash) attempt.current = { hash, receipt: crypto.randomUUID() };
    try {
      const saved = await post<{ projectId: string }>(action==="withdraw"?"withdraw":"save", { ...command, receipt: attempt.current.receipt });
      projectsChanged(); reset(); setNotice("已保存"); await load(saved.projectId);
    } catch (err) {
      if (err === 409 && project) {
        try {
          const current = (await post<{ project: Project }>("detail", { projectId: project.projectId })).project;
          setPreview(undefined);
          setProject({ ...current, revision: project.revision });
          setLatest(current);
        } catch (readError) { hide(); failure(readError); }
      } else failure(err);
    } finally { setBusy(false); lock.current = false; }
  }
  const active = project?.status === "active";
  function correct(entry: Entry) {
    generation.current++;
    const { entryId, version, kind, status, origin, body, reason, conditions, match } = entry;
    setRows([{ entryId, expectedVersion: version, kind, status, origin, body, reason, conditions, match, selected: true }]);
    setPreview(undefined);
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".project-panel details[open] textarea")?.focus());
  }
  async function visit(source: SourceLink, top: number) {
    if (!project || busy || dirty) return;
    const token = ++generation.current;
    setBusy(true);
    try {
      const {project: current} = await post<{project: Project}>("detail",{projectId:project.projectId});
      if (generation.current !== token) return;
      const visible = current.sources.find(s => s.linkId === source.linkId && s.id === source.id &&
        s.kind === source.kind && s.version === source.version);
      if (!visible) {
        setProject(current);
        setNotice("来源版本或权限已变化，请重新核对关联活动。");
        return;
      }
      returnLink.current = {projectId:project.projectId,linkId:visible.linkId,top};
      openSource(visible);
    } catch (e) { if (generation.current === token) { hide(); failure(e); } }
    finally { if (generation.current === token) setBusy(false); }
  }
  async function inspect(impact: Impact) {
    if (!project) return;
    const token = ++generation.current;
    try {
      const { project: current } = await post<{ project: Project }>("detail", { projectId: project.projectId });
      if (generation.current !== token) return;
      setProject(current);
      if (current.impacts.some(i => i.impactId === impact.impactId)) setPreview(impact.impactId);
      else setNotice("依据或决定已变化，请重新核对。");
    } catch (e) { if (token === generation.current) { hide(); failure(e); } }
  }
  const selected = rows.filter(r => r.selected);
  const correction = rows.find(r => r.entryId);
  const latestEntry = latest?.entries.find(e => e.entryId === correction?.entryId);
  const changed = correction && latestEntry?.version !== correction.expectedVersion;
  const pending = replacement !== undefined && replacement !== raw;
  function parseQuick(text: string) {
    setRaw(text); setRows(split(text)); setNotice(""); setEdited(false); setReplacement(undefined);
  }
  return <fieldset disabled={busy} className="project-panel" aria-label="我的项目">
    <div className="project-actions">
      <strong>我的项目</strong>
      <Button hierarchy="secondary" data-project-new disabled={dirty || hidden} onClick={() => { setName(""); setGoal(""); setMode("create"); setNotice(""); }}>新建项目</Button>
      <Button hierarchy="tertiary" disabled={dirty && !hidden} onClick={() => hidden ? refresh() : load(project?.projectId)}>刷新</Button>
      <span role="status">{busy ? "正在处理…" : notice}</span>
    </div>
    {error && <p role="alert">{error}</p>}
    {!hidden && !list.length && !error && !busy && mode === "view" && <p>建一个项目，记下目标、决定和限制。无需绑定知识库。</p>}
    {hidden && !error && <p role="status">正在核对项目权限，离线时暂停显示。</p>}
    {!hidden && !!list.length && <div className="project-actions project-switcher" role="group" aria-label="切换项目">{list.map(p =>
      <Button key={p.projectId} disabled={dirty} data-project-id={p.projectId} aria-pressed={p.projectId === project?.projectId}
        hierarchy={p.projectId === project?.projectId ? "primary" : "tertiary"}
        onClick={() => { setNotice(""); void load(p.projectId); }}>
        <span className="truncate" title={p.name}>{p.name}</span>{p.vaultUnavailable && " · 原库不可用"}{p.status === "archived" && " · 已归档"}
      </Button>)}</div>}
    {!hidden && latest && <div role="alert" data-project-conflict>
      <strong>另一窗口已修改项目。请核对最新内容，草稿仍在下方。</strong>
      <p>{latest.name} · 第 {latest.revision} 版</p><p>{latest.goal}</p>
      {latest.entries.map(e => <p key={e.entryId}>{kinds[e.kind]} · {e.body}</p>)}
      <Button hierarchy="secondary" onClick={() => load(latest.projectId)}>放弃草稿，打开最新版</Button>
      {changed && <p>正在纠正的条目已从 v{correction.expectedVersion} 变为{latestEntry ? " v" + latestEntry.version : "不可用"}。请复制草稿中要保留的内容，再打开最新版核对，不能直接覆盖。</p>}
      {latest.status === "archived" && rows.length > 0 && <p>项目已归档。请复制需要保留的草稿，恢复项目后再记入。</p>}
      {(mode === "edit" || (rows.length > 0 && !changed)) && latest.status === "active" && <Button data-project-rebase hierarchy="tertiary" onClick={() => {
        generation.current++;
        setProject(latest); setLatest(undefined); setNotice("请核对草稿后再次保存");
      }}>保留草稿，按第 {latest.revision} 版重新编辑</Button>}
    </div>}
    {!hidden && ((mode === "create" || mode === "edit") ? <form onSubmit={e => { e.preventDefault(); void save(mode, { name: name.trim(), goal }); }}>
      <label>项目名称<input autoFocus required maxLength={120} data-project-name value={name} onChange={e => setName(e.target.value)} /></label>
      <label>目标（可选）<textarea data-project-goal maxLength={2000} value={goal} onChange={e => setGoal(e.target.value)} /></label>
      <div className="project-actions"><Button type="submit" data-project-save hierarchy="primary" disabled={!name.trim() || !!latest}>保存项目</Button>
        <Button type="button" hierarchy="tertiary" onClick={() => latest ? load(latest.projectId) : reset()}>取消</Button></div>
    </form> : project && <>
      <div className="project-actions"><h2>{project.name}</h2><span>第 {project.revision} 版</span>
        {active && <Button hierarchy="secondary" data-project-continue disabled={dirty}
          onClick={()=>continueProject(project.projectId,project.revision)}>继续到新对话</Button>}
        {active && project.hasBackground && <Button hierarchy="tertiary" disabled={dirty}
          onClick={()=>void save("withdraw")}>撤销项目背景与压缩许可</Button>}
        {active && <Button hierarchy="tertiary" data-project-edit disabled={dirty} onClick={() => { setName(project.name); setGoal(project.goal); setMode("edit"); }}>编辑</Button>}
        <Button hierarchy="tertiary" disabled={dirty} onClick={() => setMode(active ? "archive" : "restore")}>{active ? "归档" : "恢复"}</Button>
      </div>
      <p>{project.goal || "尚未填写目标"}</p>
      {!!project.commands?.length && <details>
        <summary>本机操作回执 · 待核实优先，共 {project.commands.length} 条</summary>
        <p>请回到原对话核对命令、差异和产物。未确认退出或清理时不要重跑。</p>
        <ol>{project.commands.map(row=><li key={row.operation}>
          {new Date(row.at).toLocaleString()} · <OperationLabel row={row}/> · {row.operation} · {commandStatus[row.status] ?? "待核对"}
          {row.elapsedMs!=null && " · "+row.elapsedMs+" ms"}
          {row.reviewed && " · 用户已核对"}
          {row.projection && " · "+(projectionStatus[row.projection] ?? "诊断交付未确认")}
          {row.code!==undefined && " · 退出码 "+row.code}
          {row.cleanup==="verified" ? " · 后代已核实" : row.cleanup==="unknown" ? " · 清理未核实" : ""}
        </li>)}</ol>
      </details>}
      {active && !dirty && <>
        <label><input type="checkbox" checked={!!project.alertsEnabled} disabled={(!vault || project.vaultUnavailable) && !project.alertsEnabled}
          data-project-alerts onChange={e => save("alerts", { enabled: e.target.checked })} /> 主动提示</label>
        <p className="text-xs text-muted">{project.vaultUnavailable
          ? "原知识库不可用，当前无法接收主动提示。可继续手动记录。切回原目录后请重新关联资料，或在当前知识库新建项目。"
          : vault || project.alertsEnabled
          ? "开启后绑定当前知识库，仅在本地比对新资料与关注变化。手动关联不会自动开启提示。"
          : "绑定可用知识库后可开启主动提示。未绑定也能记录项目。"}</p>
      </>}
      {active && (!dirty || correction) && project.impacts?.map(i => {
          if (correction && correction.entryId !== i.entryId) return null;
          const entry = project.entries.find(e => e.entryId === i.entryId);
          if (!entry) return null;
          return <section key={i.impactId} data-project-impact className="project-entry">
            <strong>{i.level === 2 ? "优先核对" : "待核实"} · {i.title}</strong>
            <div className="project-comparison">
              <div><small>当前决定 · v{entry.version}</small><p>{entry.body}</p><p>{entry.conditions}</p></div>
              <div><small>新原句 · 版本 {i.version} · 字节 {i.startByte}–{i.endByte}</small><blockquote>{i.quote}</blockquote></div>
            </div>
            <p>{i.reason}</p>
            <div className="project-actions">
              <Button hierarchy="secondary" disabled={dirty} onClick={() => correct(entry)}>编辑替代决定</Button>
              <Button hierarchy="tertiary" disabled={dirty} onClick={() => save("handle", { impactId: i.impactId, disposition: "kept" })}>保留原决定</Button>
              <Button hierarchy="tertiary" disabled={dirty} onClick={() => save("handle", { impactId: i.impactId, disposition: "ignored" })}>忽略本次</Button>
              <Button hierarchy="tertiary" disabled={dirty} onClick={() => inspect(i)}>用原句核对</Button>
              {dirty && <span>请先保存或放弃当前编辑，再处理提示。</span>}
            </div>
            {!dirty && preview === i.impactId && <ProjectQuote key={i.linkId} projectId={project.projectId}
              impact={i} decision={entry.body} close={() => setPreview(undefined)} />}
          </section>;
        })}
      {mode !== "view" && <div className="project-actions">
        {active ? "归档后暂停记录和提示，保留历史与来源关联。可随时恢复，归档不会删除原始资料或撤销来源授权。"
          : project.vaultUnavailable ? "恢复后可继续手动记录。原知识库不可用，主动提示暂停。" : project.alertsEnabled ? "恢复后可继续记录，并按原设置核对新变化。不补发旧提示。" : "恢复后可继续记录，主动提示仍关闭。"}
        <Button hierarchy="secondary" disabled={!!latest} onClick={() => save(mode)}>{active ? "确认归档" : "确认恢复"}</Button>
        <Button hierarchy="tertiary" onClick={reset}>取消</Button>
      </div>}
      {(active || rows.length > 0) && mode === "view" && <>
        {!correction && <label>记入项目
          <textarea data-project-quick value={replacement ?? raw} placeholder="写下进展，或分行粘贴进展、新决定、新限制、待决。每行标签后加冒号。"
            onChange={e => {
              if (!dirty) generation.current++;
              if (edited) setReplacement(e.target.value);
              else parseQuick(e.target.value);
            }} /></label>}
        {pending && <div className="project-actions" role="alert">
          <span>原文已修改。重新解析会清除下方的勾选、原因和匹配条件等编辑。</span>
          <Button data-project-reparse hierarchy="secondary" onClick={() => parseQuick(replacement)}>重新解析</Button>
          <Button hierarchy="tertiary" onClick={() => setReplacement(undefined)}>撤销原文修改</Button>
        </div>}
        {rows.map((row,i) => <EntryForm key={i} row={row} change={patch => {
          setEdited(true); setRows(rows.map((r,j) => i===j ? { ...r, ...patch } : r));
        }} />)}
        {!!rows.length && <div className="project-actions">
          <Button hierarchy="primary" data-project-confirm disabled={!selected.length || !!latest || pending || !active} onClick={() => save("entries", {
            entries: selected.map(({ selected, ...r }) => ({ ...r, match: r.match && { ...r.match, aliases: r.match.aliases.map(a => a.trim()).filter(Boolean) } })),
          })}>确认记入 {selected.length} 条</Button>
          <Button hierarchy="tertiary" onClick={() => latest ? load(latest.projectId) : reset()}>放弃草稿</Button>
        </div>}
      </>}
      {project.entries.filter(e => !["superseded","abandoned"].includes(e.status)).map(e =>
        <article className="project-entry" key={e.entryId}>
          <div className="project-actions"><strong>{kinds[e.kind]}</strong><span>{states[e.status]} · {origins[e.origin]} · v{e.version}</span>
            {e.linked ? <span>来源摘录 · 解除关联后移除</span> :
              active && <Button hierarchy="tertiary" disabled={dirty} onClick={() => correct(e)}>纠正</Button>}</div>
          <p>{e.body}</p>{e.reason && <p>原因　{e.reason}</p>}{e.conditions && <p>条件　{e.conditions}</p>}
          {e.match && <p>匹配条件　{[e.match.subject, ...e.match.aliases,
            ({ locked: "锁定版本", minimum: "最低版本", capability: "能力" })[e.match.type],
            e.match.value, e.match.platform, e.match.channel].filter(Boolean).join(" · ")}</p>}
        </article>)}
      {!!project.history.length && <details><summary>历程 · {project.history.length} 条记录</summary>
        {project.history.map(e => <p key={e.entryId+e.version}>{kinds[e.kind]} v{e.version} · {states[e.status]}　{e.body}</p>)}
      </details>}
      {active && !dirty && !busy && <ProjectHandoff key={"handoff:" + project.projectId + ":" + project.revision} project={project} />}
      {!dirty && <ProjectActivity key={project.projectId + project.revision + String(project.vaultUnavailable)} vault={vault && !project.vaultUnavailable} links={project.sources ?? []}
        active={active} restrictions={restrictions} openSource={visit} save={save} />}
    </>)}
  </fieldset>;
}
