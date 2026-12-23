import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { searchSources, sourceLabels, sourceRef, useProjectRefresh,
  type ProjectSource, type SourceKind, type SourceLink } from "../client/projects";

export type SourceRestrictions = Partial<Record<SourceKind, string>>;
type Props = {
  restrictions: SourceRestrictions;
  vault: boolean;
  openSource: (source: SourceLink, top: number) => void;
  links: SourceLink[];
  active: boolean;
  save: (action: string, fields: object) => void;
};

function SourcePicker({ save, vault }: Pick<Props, "save" | "vault">) {
  const [kind, setKind] = useState<SourceKind>("conversation");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<{ offset: number; sources: ProjectSource[] }>();
  const [selected, setSelected] = useState<ProjectSource>();
  const [excerpt, setExcerpt] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef(0);
  function clear() {
    request.current++; setPage(undefined); setSelected(undefined); setExcerpt(""); setNotice("");
  }
  async function search(offset = 0) {
    clear(); setNotice("正在查找…");
    const token = request.current;
    try {
      const { sources } = await searchSources({ kind, query, offset });
      if (request.current !== token) return;
      setPage({ offset, sources });
      setNotice(sources.length ? "" : "未找到可关联的来源。");
    } catch { if (token === request.current) setNotice("无法读取来源，请核对权限或稍后重试。"); }
  }
  async function recheck() {
    if (!page) return;
    const token = ++request.current;
    try {
      const { sources } = await searchSources({ kind, query, offset: page.offset });
      if (token !== request.current) return;
      if (JSON.stringify(sources) === JSON.stringify(page.sources)) return;
    } catch { if (token !== request.current) return; }
    clear(); setNotice("来源或权限有变化，请重新查找。");
  }
  useProjectRefresh(recheck, clear);
  const allowExcerpt = selected && (selected.kind === "conversation" || selected.kind === "material");
  return <details data-project-picker>
    <summary>关联活动或摘取进展</summary>
    <p className="text-xs text-muted">仅在本地建立关联，不会向模型发送内容。一个对话最多关联一个项目。</p>
    <form className="project-actions" onSubmit={e => { e.preventDefault(); void search(); }}>
      <label>来源<select value={kind} onChange={e => { setKind(e.target.value as SourceKind); clear(); }}>
        {Object.entries(sourceLabels).map(([id,label]) =>
          <option key={id} value={id} disabled={!vault && id !== "conversation"}>{label}</option>)}
      </select></label>
      <label>查找<input value={query} maxLength={120} onChange={e => { clear(); setQuery(e.target.value); }}
        placeholder={kind === "material" ? "标题、路径或阅读要点" : "输入关键词"} /></label>
      <Button type="submit" hierarchy="secondary">搜索</Button>
    </form>
    {!vault && <span className="text-xs text-muted">当前可关联对话。查找资料、知识修订、研究与关注需在标准档使用项目对应的知识库。</span>}
    {notice && <p role="status">{notice}</p>}
    {page && <div className="project-actions">
      {page.sources.map(s => <Button key={s.id + s.version} data-project-result hierarchy={selected?.id === s.id ? "primary" : "tertiary"}
        onClick={() => { setSelected(s); setExcerpt(""); }}>{s.title}</Button>)}
      {page.offset > 0 && <Button hierarchy="tertiary" onClick={() => search(page.offset - 20)}>上一页</Button>}
      {page.sources.length === 20 && <Button hierarchy="tertiary" onClick={() => search(page.offset + 20)}>下一页</Button>}
    </div>}
    {selected && <div className="project-entry">
      <strong>{selected.title}</strong>
      <small>{selected.kind === "conversation" && selected.version === "empty" ? "当前无可摘取消息" : "版本 " + selected.version}</small>
      <blockquote>{selected.excerpt}</blockquote>
      {allowExcerpt && <label>摘取进展（可选，粘贴连续原文）
        <textarea data-project-excerpt value={excerpt} maxLength={1200} onChange={e => setExcerpt(e.target.value)} /></label>}
      <Button hierarchy="secondary" data-project-link onClick={() => save("link", {
        source: sourceRef(selected), ...(excerpt.trim() ? { excerpt: excerpt.trim() } : {}),
      })}>{excerpt.trim() ? "关联并记入进展" : "仅关联"}</Button>
    </div>}
  </details>;
}

export function ProjectActivity({ links, active, openSource, save, vault, restrictions }: Props) {
  const [remove, setRemove] = useState<string>();
  useEffect(() => { setRemove(undefined); }, [links]);
  return <section className="project-activity" aria-label="关联活动">
    <strong>关联资料与活动 · {links.length}</strong>
    {active && <SourcePicker save={save} vault={vault} />}
    {links.map(link => <div key={link.linkId} className="project-entry">
      <div className="project-actions">
        <strong>{sourceLabels[link.kind]} · {link.title}</strong>
        <span>{new Date(link.linkedAt).toLocaleString()}</span>
      </div>
      <small>{link.kind === "conversation" && link.version === "empty" ? "关联时无可摘取消息" : "版本 " + link.version}</small>
      {link.excerpt && <blockquote>{link.excerpt}</blockquote>}
      {!!link.activities?.length && <details>
        <summary>查看活动 · {link.activities.length}</summary>
        {link.activities.map((event,index) => <div key={index}>
          <p>{event.label}</p>
          <small>{new Date(event.at).toLocaleString()} · 版本 {event.version}</small>
        </div>)}
      </details>}
      <div className="project-actions">
        <Button data-project-open={link.linkId} hierarchy="secondary" disabled={!!restrictions[link.kind]}
          onClick={event => openSource(link, event.currentTarget.getBoundingClientRect().top)}>查看来源</Button>
        {restrictions[link.kind] && <span className="text-xs text-muted">{restrictions[link.kind]}</span>}
        {active && (remove !== link.linkId
          ? <Button data-project-unlink hierarchy="tertiary" onClick={() => setRemove(link.linkId)}>解除关联</Button>
          : <>
            <p>解除后，依赖这份来源的摘录和提示将失效。原始资料保留。</p>
            <Button data-project-unlink-confirm hierarchy="secondary" onClick={() => save("unlink", { linkId: link.linkId })}>确认解除</Button>
            <Button hierarchy="tertiary" onClick={() => setRemove(undefined)}>取消</Button>
          </>)}
      </div>
    </div>)}
  </section>;
}
