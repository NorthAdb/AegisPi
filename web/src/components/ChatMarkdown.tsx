import { Fragment, type ReactNode } from "react";
import { CodeSnippet, CopyButton, Prose } from "@earendil-works/elanor-react";

const inlineToken = /\\[\\|*_~`\[\]]|`[^`\n]+`|!?\[[^\]\n]*\]\((?:[^()\s]|\([^()\s]*\))*\)|<[^<>\n]+>|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*(?!\s|\*)[^*\n]+\*/g;
const markdownLink = /^\[([^\]\n]*)\]\((.+)\)$/;
const unorderedOrOrdered = /^\s{0,3}([-*+]|\d+[.)])\s+(.+)$/;
const fencedCode = /^\s{0,3}```/;
const heading = /^\s{0,3}#{1,6}\s+(.+)$/;
const quote = /^\s{0,3}> ?(.*)$/;
const divider = /^\s{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,})$/;

function safeLink(raw: string) {
  if (!/^https?:\/\//i.test(raw) || /[\u0000-\u0020\u007f\\]/u.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(inlineToken)) {
    const token = match[0];
    const start = match.index;
    nodes.push(text.slice(offset, start));
    offset = start + token.length;
    const link = markdownLink.exec(token);
    if (link) {
      const url = safeLink(link[2]!);
      nodes.push(url ? <a key={start} href={url} target="_blank" rel="noopener noreferrer">{link[1]}</a> : token);
    } else if (token.startsWith("\\")) nodes.push(token.slice(1));
    else if (token.startsWith("`")) nodes.push(<code key={start}>{token.slice(1, -1)}</code>);
    else if (token.startsWith("**")) nodes.push(<strong key={start}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("~~")) nodes.push(<del key={start}>{token.slice(2, -2)}</del>);
    else if (token.startsWith("*")) nodes.push(<em key={start}>{token.slice(1, -1)}</em>);
    else nodes.push(token);
  }
  nodes.push(text.slice(offset));
  return nodes;
}

function tableCells(line: string): string[] {
  const cells = [];
  let current = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (char === "\\" && i + 1 < line.length) current += char + line[++i]!;
    else if (char === "|") {
      cells.push(current.trim());
      current = "";
    } else current += char;
  }
  cells.push(current.trim());
  if (line.trimStart().startsWith("|")) cells.shift();
  if (current.trim() === "" && cells.length > 1) cells.pop();
  return cells;
}

function tableAt(line: string, next: string | undefined) {
  if (!line.includes("|") || !next || !/^[\s|:\-]+$/.test(next)) return null;
  const names = tableCells(line);
  const markers = tableCells(next);
  if (!names.length || names.length !== markers.length || !markers.every((cell) => /^:?-+:?$/.test(cell))) return null;
  const columns = markers.map((cell) => cell.endsWith(":") ? (cell.startsWith(":") ? "center" : "right") : "left");
  return { names, columns };
}

function renderBlocks(lines: string[], depth = 0): ReactNode[] {
  const blocks: ReactNode[] = [];
  for (let index = 0; index < lines.length;) {
    const start = index;
    const line = lines[index++]!;
    if (!line.trim()) continue;
    if (fencedCode.test(line)) {
      const code = [];
      while (index < lines.length && !/^\s{0,3}```\s*$/.test(lines[index]!)) code.push(lines[index++]!);
      if (index < lines.length) index++;
      const value = code.join("\n");
      blocks.push(<CodeSnippet key={start} actions={<CopyButton aria-label="复制代码" value={value} />}>{value}</CodeSnippet>);
      continue;
    }
    if (divider.test(line)) {
      blocks.push(<hr key={start} />);
      continue;
    }
    const quoted = quote.exec(line);
    if (quoted && depth < 6) {
      const group = [quoted[1]!];
      while (index < lines.length) {
        const next = quote.exec(lines[index]!);
        if (!next) break;
        index++;
        group.push(next[1]!);
      }
      blocks.push(<blockquote key={start}>{renderBlocks(group, depth + 1)}</blockquote>);
      continue;
    }
    const title = heading.exec(line);
    if (title) {
      blocks.push(<h2 key={start} className="font-semibold">{inline(title[1]!)}</h2>);
      continue;
    }
    const table = tableAt(line, lines[index]);
    if (table) {
      index++;
      const rows = [];
      while (index < lines.length && lines[index]!.includes("|") &&
        !quote.test(lines[index]!) && !fencedCode.test(lines[index]!)) rows.push(tableCells(lines[index++]!));
      blocks.push(<div key={start} className="chat-table-scroll" role="region" aria-label="可横向滚动的表格" tabIndex={0}>
        <table>
          <thead><tr>{table.names.map((name, column) => <th key={column} scope="col" data-align={table.columns[column]}>{inline(name)}</th>)}</tr></thead>
          <tbody>{rows.map((cells, row) => <tr key={row}>{table.columns.map((align, column) =>
            <td key={column} data-align={align}>{inline(cells[column] ?? "")}</td>)}</tr>)}</tbody>
        </table>
      </div>);
      continue;
    }
    const first = unorderedOrOrdered.exec(line);
    if (first) {
      const ordered = /^\d/.test(first[1]!);
      const List = ordered ? "ol" : "ul";
      const items = [first[2]!];
      while (index < lines.length) {
        const next = unorderedOrOrdered.exec(lines[index]!);
        if (!next || /^\d/.test(next[1]!) !== ordered || divider.test(lines[index]!)) break;
        items.push(next[2]!);
        index++;
      }
      blocks.push(<List key={start} className={ordered ? "list-decimal pl-5" : "list-disc pl-5"}>
        {items.map((value, itemIndex) => <li key={itemIndex}>{inline(value)}</li>)}
      </List>);
      continue;
    }
    const paragraph = [line];
    while (index < lines.length) {
      const next = lines[index]!;
      if (!next.trim() || fencedCode.test(next) || heading.test(next) || divider.test(next) ||
          (depth < 6 && quote.test(next)) || unorderedOrOrdered.test(next) || tableAt(next, lines[index + 1])) break;
      paragraph.push(next);
      index++;
    }
    blocks.push(<p key={start} className="whitespace-pre-wrap">{inline(paragraph.join("\n"))}</p>);
  }
  return blocks;
}

export function ChatMarkdown({ text }: { text: string }) {
  return <Prose className="chat-prose">
    <Fragment>{renderBlocks(text.replace(/\r\n?/g, "\n").split("\n"))}</Fragment>
  </Prose>;
}
