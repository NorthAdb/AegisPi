import { Button } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { cognitiveApi } from "../client/api";

export type Material = { kind: "item" | "page" | "extra"; value: string; label: string };
const labels = { item: "归档", page: "Wiki", extra: "允许补查" };

export function MaterialPicker({ selected, onChange, lockedId }: {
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

  useEffect(() => {
    setChoices(undefined);
    setIssue(false);
    setFilter("");
    setNext(false);
    if (!picker) return;
    let current = true;
    void (async () => {
      if (picker === "item") {
        const { data } = await cognitiveApi.items(offset, "all");
        if (!current) return;
        if (!data.ok) return setIssue(true);
        setNext(data.items.length === 20);
        setChoices(data.items.filter((row) => row.rawPath && row.status === "READY")
          .map((row) => ({ kind: "item", value: row.id, label: row.title })));
      } else {
        const { data } = await cognitiveApi.tree("wiki", true);
        if (!current) return;
        if (!data.ok) return setIssue(true);
        setChoices(data.files.filter(({ relPath }) => /^wiki\/topics\/[^/]+\.md$/u.test(relPath) && relPath.length <= 256)
          .map(({ relPath, title }) => ({ kind: "page", value: relPath, label: title || relPath })));
      }
    })().catch(() => { if (current) setIssue(true); });
    return () => { current = false; };
  }, [picker, offset]);

  const filtered = choices?.filter((row) => (row.label + " " + row.value).toLowerCase().includes(filter.toLowerCase()));
  const picked = (value: string) => selected.some((entry) => entry.value === value);
  const toggle = (kind: typeof picker) => {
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
          <span className="research-grow">{material.label}
            {material.kind !== "item" && material.value !== material.label && <small>{material.value}</small>}
          </span>
          {lockedId === material.value ? <span className="research-note">当前资料</span> :
            <Button hierarchy="tertiary" type="button" aria-label={"移除 " + material.label}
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
          {picker === "page" && <input type="search" placeholder="筛选可见标题或路径" aria-label="筛选 Wiki 页"
            value={filter} onChange={(event) => setFilter(event.target.value)} />}
          {issue ? <p role="alert">无法加载材料，请核对权限后再试。</p> :
            !filtered ? <p role="status">读取可选资料…</p> :
              !filtered.length ? <p role="status">本页没有符合条件的资料。</p> :
                <div className="research-options custom-scroll">
                  {filtered.map((row) => (
                    <div className="research-row" key={row.value}>
                      <span className="research-grow">{row.label}
                        {row.kind === "page" && row.label !== row.value && <small>{row.value}</small>}
                      </span>
                      <Button hierarchy="tertiary" type="button" data-action="add-research-material"
                        aria-label={"选用 " + row.label} disabled={picked(row.value) || selected.length >= 8}
                        onClick={() => onChange([...selected, row])}>{picked(row.value) ? "已选" : "选用"}</Button>
                      {row.kind === "page" && !picked(row.value) && (
                        <Button hierarchy="tertiary" type="button" data-action="allow-research-page" aria-label={"允许补查 " + row.label}
                          disabled={selected.length >= 8}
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
