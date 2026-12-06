import { Fragment, type ReactNode } from "react";
import { CopyButton, Prose } from "@earendil-works/elanor-react";
import { SortableTable } from "./SortableTable";

const inlineToken = /\[\[[^\]\n]+\]\]|\\[\\|*_~`\[\]]|`[^`\n]+`|!?\[[^\]\n]*\]\((?:[^()\s]|\([^()\s]*\))*\)|<[^<>\n]+>|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*(?!\s|\*)[^*\n]+\*/g;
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

type WikiLink = (target: string, label: string) => ReactNode;

function inline(text: string, wikiLink?: WikiLink): ReactNode[] {
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(inlineToken)) {
    const token = match[0];
    const start = match.index;
    nodes.push(text.slice(offset, start));
    offset = start + token.length;
    const link = markdownLink.exec(token);
    if (wikiLink && token.startsWith("[[")) {
      const [target, label = target] = token.slice(2, -2).split("|");
      nodes.push(<Fragment key={start}>{wikiLink(target!, label!)}</Fragment>);
    } else if (link) {
      const url = safeLink(link[2]!);
      nodes.push(url ? <a key={start} href={url} target="_blank" rel="noopener noreferrer">{link[1]}</a> : token);
    } else if (token.startsWith("\\")) nodes.push(token.slice(1));
    else if (token.startsWith("`")) nodes.push(<code key={start}>{token.slice(1, -1)}</code>);
    else if (token.startsWith("**")) nodes.push(<strong key={start}>{inline(token.slice(2, -2), wikiLink)}</strong>);
    else if (token.startsWith("~~")) nodes.push(<del key={start}>{inline(token.slice(2, -2), wikiLink)}</del>);
    else if (token.startsWith("*")) nodes.push(<em key={start}>{inline(token.slice(1, -1), wikiLink)}</em>);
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

const codeToken = /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)|(?<string>"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(?<number>\b\d+(?:\.\d+)?\b)|(?<keyword>\b(?:async|await|break|case|class|const|def|else|export|false|for|from|function|if|import|interface|let|new|null|return|select|throw|true|try|type|undefined|var|while|with)\b)/giu;

function highlightedCode(code: string, language: string) {
  if (!language || code.length > 30_000) return code;
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const match of code.matchAll(codeToken)) {
    const kind = Object.keys(match.groups ?? {}).find((name) => match.groups?.[name] !== undefined);
    nodes.push(code.slice(offset, match.index), <span key={match.index} className={`code-token-${kind}`}>{match[0]}</span>);
    offset = match.index + match[0].length;
  }
  nodes.push(code.slice(offset));
  return nodes;
}

function renderBlocks(lines: string[], wikiLink?: WikiLink, depth = 0): ReactNode[] {
  const renderInline = (text: string) => inline(text, wikiLink);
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
      const language = line.trim().slice(3).trim().match(/^[\w+-]{1,24}/u)?.[0] ?? "";
      blocks.push(<figure key={start} className="chat-code">
        <div className="chat-code-toolbar">
          <span>{language}</span><CopyButton aria-label="复制代码" value={value} />
        </div>
        <pre><code>{highlightedCode(value, language)}</code></pre>
      </figure>);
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
      blocks.push(<blockquote key={start}>{renderBlocks(group, wikiLink, depth + 1)}</blockquote>);
      continue;
    }
    const title = heading.exec(line);
    if (title) {
      blocks.push(<h2 key={start} className="font-semibold">{renderInline(title[1]!)}</h2>);
      continue;
    }
    const table = tableAt(line, lines[index]);
    if (table) {
      index++;
      const rows = [];
      while (index < lines.length && lines[index]!.includes("|") &&
        !quote.test(lines[index]!) && !fencedCode.test(lines[index]!)) rows.push(tableCells(lines[index++]!));
      blocks.push(<SortableTable key={start} label="可横向滚动的表格" interactive={rows.length >= 4}
        columns={table.names.map((label, index) => ({ label, align: table.columns[index], content: rows.length < 4 ? renderInline(label) : undefined }))}
        rows={rows.map((cells, index) => ({ id: String(index), cells: cells.map((value) => ({ value, content: renderInline(value) })) }))} />);
      continue;
    }
    const first = unorderedOrOrdered.exec(line);
    if (first) {
      const ordered = /^\d/.test(first[1]!);
      const List = ordered ? "ol" : "ul";
      const items = [first[2]!];
      while (index < lines.length) {
        const nextIndex = lines[index]!.trim() ? index : index + 1;
        const line = lines[nextIndex] ?? "";
        const next = unorderedOrOrdered.exec(line);
        if (!next || /^\d/.test(next[1]!) !== ordered || divider.test(line)) break;
        items.push(next[2]!);
        index = nextIndex + 1;
      }
      const startNumber = ordered ? Number.parseInt(first[1]!, 10) : undefined;
      blocks.push(<List key={start} start={Number.isSafeInteger(startNumber) ? startNumber : undefined} className={ordered ? "list-decimal pl-5" : "list-disc pl-5"}>
        {items.map((value, itemIndex) => <li key={itemIndex}>{renderInline(value)}</li>)}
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
    blocks.push(<p key={start} className="whitespace-pre-wrap">{renderInline(paragraph.join("\n"))}</p>);
  }
  return blocks;
}

export function ChatMarkdown({ text, wikiLink }: { text: string; wikiLink?: WikiLink }) {
  return <Prose className="chat-prose">
    <Fragment>{renderBlocks(text.replace(/\r\n?/g, "\n").split("\n"), wikiLink)}</Fragment>
  </Prose>;
}
