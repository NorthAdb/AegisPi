import { useId, useState, type ReactNode } from "react";

type Value = string | number | null | undefined;
type Column = { label: string; align?: string; content?: ReactNode };
type Cell = { value: Value; content?: ReactNode; title?: string };
export type TableRow = { id: string; cells: Cell[]; search?: string };
const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
const units: Record<string, [string, number]> = {
  "": ["quantity", 1], "条": ["quantity", 1], "次": ["quantity", 1], "笔": ["quantity", 1],
  "万": ["quantity", 10_000], "千": ["quantity", 1000], k: ["quantity", 1000], tokens: ["quantity", 1],
  "%": ["ratio", 0.01], "$": ["usd", 1], usd: ["usd", 1], "μ$": ["usd", 1e-6], "微美元": ["usd", 1e-6],
  "¥": ["cny", 1], cny: ["cny", 1], "元": ["cny", 1], "€": ["eur", 1], "£": ["gbp", 1],
  ms: ["time", 1], "毫秒": ["time", 1], s: ["time", 1000], "秒": ["time", 1000], min: ["time", 60_000],
  b: ["bytes", 1], kb: ["bytes", 1000], mb: ["bytes", 1e6], gb: ["bytes", 1e9],
  kib: ["bytes", 1024], mib: ["bytes", 1024 ** 2], gib: ["bytes", 1024 ** 3],
};

export function parseTableNumber(value: Value): [string, number] | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? ["quantity", value] : undefined;
  if (value == null) return undefined;
  const text = value.trim().normalize("NFKC").replaceAll("−", "-").toLowerCase();
  const match = /^([+-]?)\s*(\$|¥|€|£|μ\$|usd|cny)?\s*([+-]?)\s*([\d.,][\d., ']*)(?:\s*([%$¥€£\p{L}μ]+))?$/u.exec(text);
  if (!match || (match[1] && match[3]) || (match[2] && match[5])) return undefined;
  const unit = units[match[2] ?? match[5] ?? ""];
  if (!unit) return undefined;
  const raw = match[4]!.trim().replaceAll("'", " ");
  const comma = raw.lastIndexOf(",");
  const dot = raw.lastIndexOf(".");
  const decimal = comma >= 0 && dot >= 0 ? (comma > dot ? "," : ".") :
    dot >= 0 && dot === raw.indexOf(".") ? "." :
      comma >= 0 && comma === raw.indexOf(",") && raw.length - comma - 1 !== 3 ? "," : null;
  const [whole = "", fraction, extra] = decimal ? raw.split(decimal) : [raw];
  if (extra !== undefined || (fraction !== undefined && !/^\d+$/.test(fraction))) return undefined;
  if (!/^\d*$|^\d{1,3}([., ])\d{3}(?:\1\d{3})*$/.test(whole)) return undefined;
  const number = Number(whole.replace(/[., ]/g, "") + (fraction === undefined ? "" : "." + fraction));
  const scaled = number * unit[1] * ((match[1] || match[3]) === "-" ? -1 : 1);
  return Number.isFinite(scaled) ? [unit[0], scaled] : undefined;
}

function compare(a: Value, b: Value): number {
  const left = parseTableNumber(a);
  const right = parseTableNumber(b);
  if (left && right) return collator.compare(left[0], right[0]) || left[1] - right[1];
  if (left || right) return left ? -1 : 1;
  return collator.compare(String(a ?? ""), String(b ?? ""));
}

export function SortableTable({ columns, rows, label, caption, interactive = true, className = "" }: {
  columns: Column[]; rows: TableRow[]; label: string; caption?: string; interactive?: boolean; className?: string;
}) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ index: number; ascending: boolean }>();
  const term = query.trim().normalize("NFKC").toLowerCase();
  const visible = term ? rows.filter((row) =>
    [...row.cells.flatMap((cell) => [cell.value, typeof cell.content === "string" || typeof cell.content === "number" ? cell.content : ""]), row.search].join(" ").normalize("NFKC").toLowerCase().includes(term)) : [...rows];
  if (sort) visible.sort((a, b) => compare(a.cells[sort.index]?.value, b.cells[sort.index]?.value) * (sort.ascending ? 1 : -1));
  return <div className={`sortable-table ${className}`} data-sortable-table={interactive || undefined}>
    {interactive && <div className="table-controls">
      <label className="sr-only" htmlFor={inputId}>筛选{label}</label>
      <input id={inputId} type="search" placeholder="筛选表格…" value={query} onChange={(event) => setQuery(event.target.value)} />
    </div>}
    <div className="chat-table-scroll" role="region" aria-label={label} tabIndex={0}>
      <table>
        {caption && <caption>{caption}</caption>}
        <thead><tr>{columns.map((column, index) => <th key={index} scope="col" data-align={column.align}
          aria-sort={sort?.index === index ? sort.ascending ? "ascending" : "descending" : undefined}>
          {interactive ? <button type="button" aria-label={`按${column.label}排序`} data-sort-column={index}
            onClick={() => setSort((old) => ({ index, ascending: old?.index === index ? !old.ascending : true }))}>
            {column.content ?? column.label}<span aria-hidden="true">{sort?.index === index ? sort.ascending ? "↑" : "↓" : "↕"}</span>
          </button> : column.content ?? column.label}
        </th>)}</tr></thead>
        <tbody>{visible.map(({ id, cells }) => <tr key={id}>{columns.map((column, index) => {
          const cell = cells[index];
          return <td key={index} data-align={column.align} title={cell?.title}>{cell?.content ?? cell?.value}</td>;
        })}</tr>)}
        {visible.length === 0 && rows.length > 0 && <tr><td colSpan={columns.length}>没有匹配的记录</td></tr>}</tbody>
      </table>
    </div>
  </div>;
}
