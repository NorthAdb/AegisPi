import { Button } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { cognitiveApi } from "../client/api";

export type Material = { kind: "item" | "page" | "extra"; value: string; label: string; archive?: string; excerpt?: string; privacy?: string };
// Only use the host's existing authorized, vault-relative display metadata.
// The delegation still sends IDs or explicitly selected Wiki paths, never hints.
const location = (row: Material) => row.kind === "item" ? row.archive : row.value;
export const materialName = (row: Material) => {
  const path = location(row);
  return path && path !== row.label ? row.label + " · " + path : row.label;
};
function Caption({ row }: { row: Material }) {
  const path = location(row);
  return <span className="research-grow">{row.label}
    {row.excerpt && <small>{row.excerpt}</small>}
    {path && path !== row.label && <small>{path}</small>}
  </span>;
}
const labels = { item: "归档", page: "Wiki", extra: "允许补查" };

export function ResearchPrivacyLink({ slot }: { slot: "router" | "worker" }) {
  return <a className="underline" href={"#workspace/privacy-" + slot} target="_blank" rel="noopener noreferrer">
    核对 {slot} 的资料分析授权（新标签页）</a>;
}

export function MaterialPicker({ selected, onChange, lockedId, slot }: {
  slot?: "router" | "worker";
  selected: Material[];
  onChange: (next: Material[]) => void;
  lockedId?: string;
}) {
  const [picker, setPicker] = useState<"item" | "page">();
  const [offset, setOffset] = useState(0);
  const [choices, setChoices] = useState<Material[]>();
  const [next, setNext] = useState(false);
  const [issue, setIssue] = useState(false);
  const [filter, setFilter] = useState("");

  const query = picker === "item" ? filter.trim() : "";
  useEffect(() => {
    setChoices(undefined);
    setIssue(false);
    setNext(false);
    if (!picker) return;
    let current = true;
    const controller = new AbortController();
    const timer = setTimeout(() => void (async () => {
      if (picker === "item") {
        const { data } = await cognitiveApi.materials(offset, query, controller.signal);
        if (!current) return;
        if (!data.ok) return setIssue(true);
        setNext(data.items.length === 20);
        setChoices(data.items.filter((row) => row.rawPath && (row.status === "READY" || (row.status === "FAILED" && !row.injectionWarnings.length)))
          .map((row) => {
            const preview = row.preview?.trim() ?? "";
            const rest = preview.startsWith(row.title) ? preview.slice(row.title.length).trim() : preview;
            return { kind: "item", value: row.id, label: row.title, archive: row.rawPath!,
              excerpt: Array.from(rest.replace(/\s+/gu, " ")).slice(0, 64).join("") };
          }));
      } else {
        const { data } = await cognitiveApi.tree("wiki", true);
        if (!current) return;
        if (!data.ok) return setIssue(true);
        setChoices(data.files.filter(({ relPath }) => /^wiki\/topics\/[^/]+\.md$/u.test(relPath) && relPath.length <= 256)
          .map(({ relPath, title, privacy }) => ({ kind: "page", privacy, value: relPath, label: title || relPath })));
      }
    })().catch(() => { if (current) setIssue(true); }), query ? 200 : 0);
    return () => { current = false; clearTimeout(timer); controller.abort(); };
  }, [picker, offset, query]);

  const frequencies = new Map<string, number>();
  for (const choice of choices ?? []) frequencies.set(choice.label, (frequencies.get(choice.label) ?? 0) + 1);
  const optionName = (row: Material) => row.kind === "item" || (frequencies.get(row.label) ?? 0) > 1
    ? materialName(row) : row.label;
  const filtered = picker === "item" ? choices : choices?.filter((row) => (row.label + " " + row.value).toLowerCase().includes(filter.toLowerCase()));
  const picked = (value: string) => selected.some((entry) => entry.value === value);
  const toggle = (kind: typeof picker) => {
    setFilter("");
    setPicker(picker === kind ? undefined : kind);
    setOffset(0);
    setChoices(undefined);
  };
  return (
    <fieldset data-materials>
      <legend>允许读取的资料 <span className="research-note">{selected.length} / 8</span></legend>
      {selected.map((material) => (
        <div className="research-row" key={material.value}>
          <span className="research-tag">{labels[material.kind]}</span>
          <Caption row={material} />
          {lockedId === material.value ? <span className="research-note">当前资料</span> :
            <Button hierarchy="tertiary" type="button" aria-label={"移除 " + materialName(material)}
              onClick={() => onChange(selected.filter((other) => other.value !== material.value))}>移除</Button>}
        </div>
      ))}
      <div className="research-actions">
        <Button type="button" hierarchy="tertiary" data-action="pick-research-item" aria-expanded={picker === "item"}
          className="btn-framed" onClick={() => toggle("item")}>选归档资料</Button>
        <Button type="button" hierarchy="tertiary" data-action="pick-research-page" aria-expanded={picker === "page"}
          className="btn-framed" onClick={() => toggle("page")}>选 Wiki 页</Button>
      </div>
      {picker && (
        <div className="research-picker">
          {picker && <input type="search" maxLength={128} placeholder="筛选全部标题或路径" aria-label={picker === "page" ? "筛选 Wiki 页" : "筛选归档资料标题"}
            value={filter} onChange={(event) => { setOffset(0); setFilter(event.target.value); }} />}
          {issue ? <p role="alert">无法加载材料，请核对权限后再试。</p> :
            !filtered ? <p role="status">读取可选资料…</p> :
              !filtered.length ? <p role="status">本页没有符合条件的资料。</p> :
                <div className="research-options custom-scroll">
                  {filtered.map((row) => (
                    <div className="research-row" key={row.value}>
                      <Caption row={row} />
                      {row.privacy === "local-only" && <small>仅本地（不可送模）</small>}
                      {row.privacy === "unknown" && <small>无法识别隐私标记，请先修订页头</small>}
                      {row.privacy === "private" && <small>私密 · 仅限已授权版本。{slot ? <ResearchPrivacyLink slot={slot} /> : "请先选择目标模型。"}</small>}
                      <Button hierarchy="tertiary" type="button" data-action="add-research-material"
                        aria-label={"选用 " + optionName(row)} disabled={row.privacy === "local-only" || row.privacy === "unknown" || picked(row.value) || selected.length >= 8}
                        onClick={() => onChange([...selected, row])}>{picked(row.value) ? "已选" : "选用"}</Button>
                      {row.kind === "page" && !picked(row.value) && (
                        <Button hierarchy="tertiary" type="button" data-action="allow-research-page" aria-label={"允许补查 " + optionName(row)}
                          disabled={row.privacy === "local-only" || row.privacy === "unknown" || selected.length >= 8}
                          onClick={() => onChange([...selected, { ...row, kind: "extra" }])}>仅补查</Button>
                      )}
                    </div>
                  ))}
                </div>}
          <div className="research-actions">
            {picker === "item" && (offset > 0 || next) && <>
              <Button hierarchy="tertiary" type="button" disabled={!offset} onClick={() => setOffset(offset - 20)}>上一页</Button>
              <Button hierarchy="tertiary" type="button" disabled={!next} onClick={() => setOffset(offset + 20)}>下一页</Button>
            </>}
            <Button hierarchy="tertiary" type="button" onClick={() => setPicker(undefined)}>收起选材</Button>
          </div>
        </div>
      )}
      <p className="research-note">所选归档资料和 Wiki 页（含补查页）提交时在本地核验并冻结。补查页正文仅在获准定位后用于模型分析和报告。网页须另行授权，成功读取后才冻结。</p>
    </fieldset>
  );
}
