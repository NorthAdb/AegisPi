export type VaultPrivacy = "normal" | "private" | "unknown" | "local-only";

// ADR-0011 accepts a deliberately small subset of Obsidian properties. Never
// infer disclosure permission from a partially parsed mapping.
function scalar(raw: string): string | undefined {
  const s = raw.trim();
  if (/^"[^"\\]*"$|^'[^']*'$/u.test(s)) return s.slice(1, -1).trim();
  if (/^[-?:](?:\s|$)|^[!&*|>%@]|[\[\]{}'"\\]|:(?:\s|$)/u.test(s)) return;
  return s;
}

function uncomment(value: string): string {
  let quote = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (quote) {
      if (quote === c) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#" && (i === 0 || /\s/u.test(value[i - 1]!)) &&
      !(i === 0 && /^#(?:local-only|sensitive)(?:\s|$)/iu.test(value))) return value.slice(0, i).trimEnd();
  }
  return value;
}

export function classifyVaultPrivacy(text: string): VaultPrivacy {
  const lines = text.replace(/^\uFEFF/u, "").split(/\r\n?|\n/u);
  const start = lines.findIndex(line => line.trim());
  if (start < 0 || !/^---(?:\s|$)/u.test(lines[start]!.trimStart())) return "normal";
  if (!/^ *--- *(?:#.*)?$/u.test(lines[start]!)) return "unknown";
  const keys = new Set<string>();
  let local = false, restricted = false, invalid = false, ordinary = false;
  let closed = false, list: string | undefined, indent: number | undefined;
  function consume(key: string, raw: string) {
    const value = scalar(raw)?.toLowerCase();
    if (value === undefined) { invalid = true; return; }
    if (key === "tags") {
      for (const tag of value.split(/[,\s]+/u)) {
        if (/^#?local-only$/u.test(tag)) local = true;
        if (/^#?sensitive$/u.test(tag)) restricted = true;
      }
    } else if (key === "sensitivity" || key === "x-aegispi-sensitivity") {
      if (value === "local-only") local = true;
      else if (value === "private") restricted = true;
      else if (value === "public" || value === "normal") ordinary = true;
      else invalid = true;
    } else if (key === "sensitive" || key === "local-only" || key === "x-aegispi-local-only") {
      if (value === "false") ordinary = true;
      else if (value !== "true") invalid = true;
      else if (key === "sensitive") restricted = true;
      else local = true;
    }
  }
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^(?:---|\.\.\.) *(?:#.*)?$/u.test(line)) { closed = true; break; }
    if (/^\s*(?:#.*)?$/u.test(line)) continue;
    if (line.includes("\t")) invalid = true;
    const item = /^ *- +(.+)$/u.exec(line);
    if (list && item) { consume(list, uncomment(item[1]!)); continue; }
    list = undefined;
    const pair = /^ *(?:"([\w-]+)"|'([\w-]+)'|([\w-]+)) *:(?: +(.*)| *)$/u.exec(line);
    if (!pair) { invalid = true; continue; }
    indent ??= line.length - line.trimStart().length;
    if (indent !== line.length - line.trimStart().length) invalid = true;
    const key = (pair[1] ?? pair[2] ?? pair[3]!).toLowerCase();
    if (keys.has(key)) invalid = true;
    keys.add(key);
    // C3 emits a single stable, opaque citation. Recognize the complete
    // production only; never skip other nested properties or a privacy key.
    if (line === "sources:" && /^  - id: src-[a-f0-9]{24}$/u.test(lines[i + 1] ?? "") &&
        /^    resource: urn:aegispi:source:[a-f0-9]{64}$/u.test(lines[i + 2] ?? "")) {
      i += 2;
      continue;
    }
    const raw = uncomment((pair[4] ?? "").trim());
    if (!raw) {
      list = key;
      if (key !== "tags") consume(key, "");
    } else if (raw.startsWith("[") && raw.endsWith("]")) {
      if (key !== "tags") consume(key, "");
      for (const entry of raw.slice(1, -1).split(",")) consume(key, entry);
    } else consume(key, raw);
  }
  if (local) return "local-only";
  if (!closed || invalid || (ordinary && restricted)) return "unknown";
  return restricted ? "private" : "normal";
}
