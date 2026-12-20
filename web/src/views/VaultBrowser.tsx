import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useRef, useState } from "react";
import { ChatMarkdown } from "../components/ChatMarkdown";
import { cognitiveApi } from "../client/api";

const sections = ["raw", "wiki", "briefings", "_conflicts"] as const;
const labels = { raw: "原典", wiki: "Wiki", briefings: "简报", _conflicts: "冲突副本" };

const button = "btn-framed rounded-md border border-line px-2 py-1";
type VaultFile = { relPath: string; content: string };

const propertyLabels = new Map(Object.entries({
  "- id": "来源编号", resource: "来源地址", source: "来源", title: "标题", url: "网址",
  created: "创建时间", updated: "更新时间", created_at: "创建时间", updated_at: "更新时间",
  captured_at: "归档时间", tags: "标签", aliases: "别名", sensitivity: "敏感级别",
  source_kind: "来源类型", content_sha256: "正文摘要值", type: "类型", status: "状态",
}));

function markdownParts(content: string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);
  const properties = match?.[1]?.split(/\r?\n/u).flatMap((line) => {
    const field = /^([^:#][^:]{0,79}):\s*(.*)$/u.exec(line);
    return field && field[2] ? [[propertyLabels.get(field[1]!.trim()) ?? field[1]!.trim(), field[2]]] : [];
  }) ?? [];
  const body = match ? content.slice(match[0].length).trimStart() : content;
  const ids = [...body.matchAll(/^\[\^(src-[a-f0-9]+)\]:/gmu)].map(m => m[1]);
  return { properties, body: body.replace(/\[\^(src-[a-f0-9]+)\](:)?/gu, (raw, id, definition) => {
    const index = ids.indexOf(id);
    return index < 0 ? raw : definition ? "**来源 " + (index + 1) + "**　" : "〔" + (index + 1) + "〕";
  }) };
}

export function VaultBrowser({ selectedPath, focusSelection = false }: { selectedPath?: string; focusSelection?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef(focusSelection);
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<typeof sections[number]>("wiki");
  const [rootFiles, setRootFiles] = useState<string[]>([]);
  const [file, setFile] = useState<VaultFile>();
  const [compare, setCompare] = useState<VaultFile>();
  const [source, setSource] = useState(false);
  const [query, setQuery] = useState("");
  const [loadingTree, setLoadingTree] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);

  useEffect(() => {
    if (!focusSelection) pendingFocus.current = false;
    if (!pendingFocus.current || !heading.current || file?.relPath !== selectedPath) return;
    pendingFocus.current = false;
    if (document.activeElement === document.body) {
      heading.current.focus({ preventScroll: true });
      heading.current.scrollIntoView({ block: "start" });
    }
  }, [focusSelection, file, selectedPath]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingTree(true);
    setRootFiles([]);
    setError("");
    void cognitiveApi.tree(section).then(({ data }) => {
      if (!active) return;
      if (data.ok) setRootFiles(data.files.map((entry) => entry.relPath));
      else setError("无法浏览 Vault，请检查标准信任档与 Vault 设置。");
    }).catch(() => { if (active) setError("无法载入 Vault。"); })
      .finally(() => { if (active) setLoadingTree(false); });
    return () => { active = false; };
  }, [open, section]);

  useEffect(() => {
    const directory = sections.find((entry) => selectedPath?.startsWith(entry + "/"));
    if (directory && selectedPath) {
      setOpen(true);
      setSection(directory);
      setQuery("");
      void select(selectedPath);
    }
  }, [selectedPath]);

  function clearSelection() {
    request.current++;
    setFile(undefined);
    setCompare(undefined);
    setError("");
  }

  async function select(path: string) {
    clearSelection();
    const id = request.current;
    try {
      const { data } = await cognitiveApi.file(path);
      if (id !== request.current) return;
      if (data.ok) {
        const directory = sections.find((entry) => data.file.relPath.startsWith(entry + "/"));
        if (directory) setSection(directory);
        setFile(data.file);
        setError("");
      } else setError("无法打开该文件。");
    } catch { if (id === request.current) setError("无法载入文件。"); }
  }

  const switchSection = (next: typeof sections[number]) => {
    clearSelection();
    setSection(next);
  };
  const archive = file?.relPath.match(/^(raw\/.+)\/(?:source\.md|critique\.json)$/u)?.[1];
  const markdown = file?.relPath.endsWith(".md") ? markdownParts(file.content) : undefined;
  const target = markdown?.properties.find(([name]) => name === "targetRelPath")?.[1]?.replace(/^"|"$/gu, "");
  const groups = new Map<string, string[]>();
  for (const path of rootFiles.filter((name) => name.toLowerCase().includes(query.toLowerCase()))) {
    const directory = path.split("/").slice(0, -1).join("/");
    groups.set(directory, [...groups.get(directory) ?? [], path]);
  }
  const wikiLink = (target: string, label: string) => {
    const name = target.split("#")[0]!.trim();
    if (!name || name.includes("..")) return label;
    const direct = name.endsWith(".md") ? name : name + ".md";
    const candidates = [direct, "wiki/topics/" + direct, "wiki/" + direct];
    const path = candidates.find((candidate) => rootFiles.includes(candidate)) ??
      (section === "wiki" ? undefined : direct.startsWith("wiki/") ? direct : "wiki/topics/" + direct);
    return path ? <button type="button" className="underline text-accent" onClick={() => void select(path)}>{label}</button> : "[[" + target + "]]";
  };
  let formatted = file?.content ?? "";
  if (!source && file?.relPath.endsWith(".json")) {
    try { formatted = JSON.stringify(JSON.parse(formatted), null, 2); } catch { /* Keep malformed source visible. */ }
  }
  return <Card className="rounded-xl border border-line bg-canvas p-4">
    <Button type="button" hierarchy="tertiary" data-vault-toggle aria-expanded={open}
      className="w-full !justify-start text-left font-semibold rounded-lg" onClick={() => { if (open) clearSelection(); setOpen(!open); }}>
      <span aria-hidden="true">{open ? "▼" : "▶"}</span> Vault 浏览器</Button>
    {open && <div className="mt-3 space-y-3" data-vault-browser>
      <div role="tablist" aria-label="Vault 目录" className="flex flex-wrap gap-2">
        {sections.map((entry) => <Button key={entry} role="tab" aria-selected={entry === section} hierarchy="tertiary"
          className={"rounded-md border border-line px-3 py-1 text-sm " + (entry === section ? "bg-filled" : "")}
          onClick={() => switchSection(entry)}>{labels[entry]}</Button>)}
      </div>
      {error && <p role="status" className="text-sm text-critical">{error}</p>}
      <div className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-2">
          <input type="search" aria-label="筛选 Vault 文件" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="筛选文件" className="w-full rounded-md border border-line bg-surface px-2 py-1 text-sm" />
          <div className="max-h-72 overflow-auto">
            {!loadingTree && !groups.size && <p className="text-xs text-muted">{query ? "没有匹配文件。" : section === "_conflicts" ?
              "暂无并发编辑冲突副本" : "此目录暂无文件。"}</p>}
            {[...groups].map(([directory, paths]) => <section className="mb-2" key={directory}>
              <h4 className="px-1 text-xs font-medium text-muted">{directory}</h4>
              <ul aria-label={directory}>{paths.map((path) => <li key={path}>
                <Button hierarchy="tertiary" aria-current={file?.relPath === path ? "true" : undefined}
                  className={button + " w-full !justify-start break-all !text-left text-xs"} onClick={() => void select(path)}>{path}</Button>
              </li>)}</ul>
            </section>)}
          </div>
        </div>
        {!file && <p className="rounded-lg border border-line p-3 text-sm text-muted">选择文件查看内容。</p>}
        {file && <article className="min-w-0 space-y-2">
          <h3 ref={heading} tabIndex={-1} className="break-all text-sm font-semibold">{file.relPath}</h3>
          {archive && <div className="flex gap-2">
            <Button hierarchy="tertiary" className={button} onClick={() => void select(archive + "/source.md")}>原文</Button>
            <Button hierarchy="tertiary" className={button} disabled={!rootFiles.includes(archive + "/critique.json")}
              onClick={() => void select(archive + "/critique.json")}>Critique</Button>
          </div>}
          <div className="flex flex-wrap gap-2">
            <Button hierarchy="tertiary" className={button} onClick={() => setSource(!source)}>{source ? "渲染视图" : "源码视图"}</Button>
            {target && <Button hierarchy="tertiary" className={button} onClick={async () => {
              if (compare) { setCompare(undefined); return; }
              const id = ++request.current;
              setError("");
              try {
                const { data } = await cognitiveApi.file(target);
                if (id !== request.current) return;
                if (data.ok) setCompare(data.file);
                else setError("无法打开当前版本。");
              } catch { if (id === request.current) setError("无法打开当前版本。"); }
            }}>{compare ? "关闭对比" : "与当前版本对比"}</Button>}
          </div>
          {!source && !!markdown?.properties.length && <dl className="flex flex-wrap gap-2 text-xs">
            {markdown.properties.map(([name, value], index) => <div key={index} className="max-w-full min-w-0 rounded border border-line px-2 py-1 break-all">
              <dt className="font-medium">{name}</dt><dd>{value}</dd>
            </div>)}
          </dl>}
          <div className={compare ? "grid gap-2 lg:grid-cols-2" : ""}>
            <div className="max-h-[32rem] min-w-0 overflow-auto rounded bg-surface p-3 text-sm">
              {compare && <h4 className="font-medium">冲突副本</h4>}
              {!source && markdown ? <ChatMarkdown text={markdown.body} wikiLink={wikiLink} /> :
                <pre className="whitespace-pre-wrap break-words">{formatted}</pre>}
            </div>
            {compare && <div className="max-h-[32rem] min-w-0 overflow-auto rounded bg-surface p-3 text-sm">
              <h4 className="font-medium">当前版本</h4>
              {source ? <pre className="whitespace-pre-wrap break-words">{compare.content}</pre> :
                <ChatMarkdown text={markdownParts(compare.content).body} wikiLink={wikiLink} />}
            </div>}
          </div>
        </article>}
      </div>
    </div>}
  </Card>;
}
