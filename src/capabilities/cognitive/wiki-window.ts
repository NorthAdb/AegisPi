type Part = { start: number; end: number; headingPath: string[]; type: "heading" | "fence" | "blank" | "paragraph" };
type Budget = { bytes?: number; units?: number };

// Keep offsets in the saved string. In particular, stripping the BOM or converting
// CRLF when recognizing Markdown must not move a single output byte.
export function linesOf(text: string): Part[] {
  const lines: Part[] = [];
  const headings: { level: number; label: string }[] = [];
  let headingPath: string[] = [];
  let closing: RegExp | undefined;
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/gu)) {
    if (!match[0]) continue;
    const start = match.index;
    const end = start + match[0].length;
    const content = match[0].replace(/[\r\n]+$/u, "");
    const line = start === 0 ? content.replace(/^\uFEFF/u, "") : content;
    let type: Part["type"] = "paragraph";
    if (closing) {
      type = "fence";
      if (closing.test(line)) closing = undefined;
    } else {
      const open = /^ {0,3}(\x60{3,}|~{3,})/u.exec(line)?.[1];
      const title = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/u.exec(line);
      if (open) {
        type = "fence";
        closing = new RegExp("^[ ]{0,3}" + open[0] + "{" + open.length + ",}[ \\t]*$");
      } else if (title) {
        type = "heading";
        const level = title[1]!.length;
        while (headings.length && headings.at(-1)!.level >= level) headings.pop();
        const label = (title[2] ?? "").replace(/[ \t]+#+[ \t]*$/u, "").trim();
        if (label) headings.push({ level, label });
        headingPath = headings.map(entry => entry.label);
      } else if (!line.trim()) type = "blank";
    }
    lines.push({ start, end, type, headingPath });
  }
  return lines;
}

export function wikiBlocks(text: string) {
  const blocks: { startByte: number; endByte: number; headingPath: string[]; text: string }[] = [];
  const lines = linesOf(text);
  let startByte = 0;
  for (let i = 0; i < lines.length;) {
    const first = lines[i++]!;
    if (first.type !== "heading") {
      while (i < lines.length && lines[i]!.type === first.type) i++;
    }
    while (i < lines.length && lines[i]!.type === "blank") i++;
    const chunk = text.slice(first.start, lines[i - 1]!.end);
    const endByte = startByte + Buffer.byteLength(chunk);
    blocks.push({ startByte, endByte, headingPath: first.headingPath, text: chunk });
    startByte = endByte;
  }
  return blocks;
}

function splitsPair(text: string, at: number) {
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff && text.charCodeAt(at - 1) >= 0xd800 && text.charCodeAt(at - 1) <= 0xdbff;
}

export function wikiWindow(text: string, offset: number, length: number, budget: Budget = {}) {
  const bytes = Math.min(3600, budget.bytes ?? 3600);
  const units = budget.units ?? text.length;
  const end = offset + length;
  if (![offset, length, bytes, units].every(Number.isSafeInteger) || offset < 0 || length < 1 ||
      end > text.length || splitsPair(text, offset) || splitsPair(text, end)) {
    throw new RangeError("invalid_wiki_match");
  }
  let used = Buffer.byteLength(text.slice(offset, end));
  if (used > bytes || length > units) throw new RangeError("wiki_match_over_budget");
  const lines = linesOf(text);
  const first = lines.findIndex(line => line.end > offset);
  const last = lines.findIndex(line => line.end >= end);
  const hit = lines[first]!;
  let left = offset, right = end;

  // Expand around the actual occurrence, not around the first identical quote.
  // Fit the four-line neighborhood before spending spare capacity on more context.
  // For a very long line each side gets a turn until one hits the budget.
  function expand(min: number, max: number) {
    function step(before: boolean) {
      let a = before ? left - 1 : right;
      let b = before ? left : right + 1;
      if (before && (splitsPair(text, a) || (text[a] === "\n" && text[a - 1] === "\r"))) a--;
      if (!before && (splitsPair(text, b) || (text[b] === "\n" && text[b - 1] === "\r"))) b++;
      if (a < min || b > max || right - left + b - a > units) return false;
      const extra = Buffer.byteLength(text.slice(a, b));
      if (used + extra > bytes) return false;
      used += extra;
      if (before) left = a;
      else right = b;
      return true;
    }
    let before = true, after = true;
    while (before || after) {
      if (before) before = step(true);
      if (after) after = step(false);
    }
  }
  expand(lines[Math.max(0, first - 1)]!.start, lines[Math.min(lines.length - 1, last + 2)]!.end);
  expand(0, text.length);
  const startByte = Buffer.byteLength(text.slice(0, left));
  return {
    basis: "wiki_file" as const,
    span: { startByte, endByte: startByte + used },
    text: text.slice(left, right),
    headingPath: hit.headingPath,
    coverage: { truncated: left !== 0 || right !== text.length, indexLag: false,
      titleOnly: first === last && hit.type === "heading" },
  };
}
