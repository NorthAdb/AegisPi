import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useRef, useState } from "react";
import { cognitiveApi } from "../client/api";

const sections = ["raw", "wiki", "briefings", "_conflicts"] as const;
const labels = { raw: "原典", wiki: "Wiki", briefings: "简报", _conflicts: "冲突副本" };

export function VaultBrowser() {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<typeof sections[number]>("wiki");
  const [rootFiles, setRootFiles] = useState<string[]>([]);
  const [file, setFile] = useState<{ relPath: string; content: string }>();
  const [error, setError] = useState("");
  const request = useRef(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setRootFiles([]);
    setError("");
    void cognitiveApi.tree(section).then(({ data }) => {
      if (!active) return;
      if (data.ok) setRootFiles(data.files.map((entry) => entry.relPath));
      else setError("无法浏览 Vault，请检查标准信任档与 Vault 设置。");
    }).catch(() => { if (active) setError("无法载入 Vault。"); });
    return () => { active = false; };
  }, [open, section]);

  async function select(path: string) {
    const id = ++request.current;
    try {
      const { data } = await cognitiveApi.file(path);
      if (id !== request.current) return;
      if (data.ok) { setFile(data.file); setError(""); }
      else setError("无法打开该文件。");
    } catch { if (id === request.current) setError("无法载入文件。"); }
  }

  const switchSection = (next: typeof sections[number]) => {
    request.current++;
    setFile(undefined);
    setSection(next);
  };
  const archive = file?.relPath.match(/^(raw\/.+)\/(?:source\.md|critique\.json)$/u)?.[1];
  const parts = file?.content.split(/(\[\[[^\]\r\n]+\]\])/gu) ?? [];

  return <Card className="rounded-xl border border-line bg-canvas p-4">
    <Button type="button" hierarchy="tertiary" data-vault-toggle aria-expanded={open}
      className="font-semibold" onClick={() => setOpen((value) => !value)}>Vault 浏览器</Button>
    {open && <div className="mt-3 space-y-3" data-vault-browser>
      <div role="tablist" aria-label="Vault 目录" className="flex flex-wrap gap-2">
        {sections.map((entry) => <Button key={entry} role="tab" aria-selected={entry === section} hierarchy="tertiary"
          className={"rounded-md border border-line px-3 py-1 text-sm " + (entry === section ? "bg-filled" : "")}
          onClick={() => switchSection(entry)}>{labels[entry]}</Button>)}
      </div>
      {error && <p role="status" className="text-sm text-critical">{error}</p>}
      <div className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <ul className="max-h-72 overflow-auto" aria-label="文件列表">
          {rootFiles.filter((path) => !path.endsWith("/critique.json")).map((path) => <li key={path}>
            <Button hierarchy="tertiary" className="w-full break-all px-2 py-1 text-left text-xs" onClick={() => void select(path)}>
              {path}
            </Button>
          </li>)}
        </ul>
        {file && <article className="min-w-0 space-y-2">
          <h3 className="break-all text-sm font-semibold">{file.relPath}</h3>
          {archive && <div className="flex gap-2">
            <Button hierarchy="tertiary" onClick={() => void select(archive + "/source.md")}>原文</Button>
            <Button hierarchy="tertiary" disabled={!rootFiles.includes(archive + "/critique.json")}
              onClick={() => void select(archive + "/critique.json")}>Critique</Button>
          </div>}
          <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded bg-surface p-3 text-sm">{parts.map((part, index) => {
            if (index % 2 === 0 || !file.relPath.startsWith("wiki/")) return part;
            const [target, label] = part.slice(2, -2).split("|");
            const name = target!.split("#")[0]!.trim();
            const relative = name.startsWith("wiki/topics/") ? name : "wiki/topics/" + name;
            const candidate = relative.endsWith(".md") ? relative : relative + ".md";
            const path = rootFiles.find((entry) => entry === candidate || entry === "wiki/" + name + ".md");
            return path ? <button key={index} type="button" className="underline" onClick={() => void select(path)}>{label ?? target}</button> : part;
          })}</pre>
        </article>}
      </div>
    </div>}
  </Card>;
}
