import { sha256Hex } from "./canonical.ts";
import type { DecisionMatch } from "./project-store.ts";

interface Impact {
  level: 1 | 2;
  reason: string;
  topic: string;
  startByte: number;
  endByte: number;
}

const fold = (s: string) => s.trim().toLowerCase();
const number = String.raw`(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){0,3}`;
function version(value: string) {
  if (!new RegExp("^v?" + number + "$", "i").test(value)) return;
  const parts = value.replace(/^v/i, "").split(".").map(Number);
  while (parts.length < 4) parts.push(0);
  return parts;
}
function literal(s: string) {
  return s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
}
function term(s: string) {
  return "(?<![a-z0-9_./-])" + literal(s.trim()) + "(?![a-z0-9_/-]|\\.[a-z0-9])";
}

const drop = /(?:drops?|dropped|ends?|ended)\s+support\s+for|no longer supports?|停止支持|不再支持|取消支持|移除支持/i;
const dropped = /^(?:is |are )?(?:no longer supported|unsupported)\b|^(?:已)?(?:停止支持(?=\s*(?:$|[，,]))|不再受支持)/i;
const through = /^(?:及(?:以下|更早)(?:版本)?|(?:and|or) earlier(?: versions?)?\b)\s*/i;
const request = /(?:\brequires?|\bminimum|needs?|最低要求|至少需要|需要|要求|最低支持版本|最低版本|依赖|必须使用)\s*[:：]?\s*$/i;
const minimum = /^(?:minimum(?: version)?|version|最低(?:支持)?版本(?:要求)?|最低要求|最低|至少|要求)(?:\s*(?:从|由)\s*v?[\d.]+)?(?:\s*(?:is|为|提升到|提高到|升至|提高至|提升至|调整为))?\s*[:：]?\s*/i;
const preview = /\b(?:preview|experimental|alpha|beta|nightly|rc\d*|pre-release|canary)\b|预览|实验性|测试版|候选版/i;
const tentative = /\b(?:optional|recommended|may|might|could|proposed|plans?|if|unless|except|excluding|only)\b|可选|建议|可能|计划|拟|如果|例外|除外|除[^，。]*外|仅限|尚未|暂定/i;
const negative = /\b(?:not|never|without|false|incorrect|no longer requires?|doesn't|don't|won't|isn't|no requirement)\b|不需要|无需|不要求|不再要求|并非|(?:未|没有|不|不会|勿|不要)(?:停止|取消|移除)支持|否认|并未|仍然支持|仍支持|[?？]/i;
const legacy = /\b(?:legacy|historical|obsolete|archived|previously|formerly)\b|历史版本|旧版本|旧版公告|已过时|已撤回|仅供回顾/i;
const systems = /\b(?:windows|macos|linux|android|ios|freebsd|darwin|ubuntu|win32|wasm|arm64|x86_64)\b/gi;

// Parse only a requirement attached to the named dependency. A nearby product
// release number, an unrelated requirement or a bare version is not evidence.
function fact(match: DecisionMatch, before: string, after: string) {
  const stops = new RegExp("(?:" + drop.source + ")\\s*$", "i").test(before);
  if (match.type === "capability") {
    const capability = term(match.value);
    const direct = new RegExp("^(?:" + drop.source + ")\\s*" + capability, "i");
    const named = new RegExp("^" + capability + "\\s*", "i").exec(after);
    return direct.test(after) || (named && (stops || dropped.test(after.slice(named[0].length))))
      ? { operator: "drop", value: fold(match.value), excludes: true } : null;
  }
  const locked = version(fold(match.value));
  if (!locked) return null;
  const label = minimum.exec(after)?.[0] ?? "";
  const found = new RegExp("^(>=|≥|>)?\\s*v?(" + number + ")(\\.x|\\s*系列|\\s+series)?(?![\\w.-])", "i").exec(after.slice(label.length));
  if (!found) return null;
  const rest = after.slice(label.length + found[0].length).trim();
  if (/^(?:[<>≤≥|/%~]|or\s+v?\d|或\s*v?\d|(?:ms|kb|mb|gb|seconds?|days?)\b|天|秒|分钟|个)/i.test(rest)) return null;
  const incoming = version(found[2]!)!;
  const range = through.exec(rest);
  const suffix = rest.slice(range?.[0].length ?? 0);
  if (stops || dropped.test(suffix)) {
    // A feature of a release can lose support while the release remains supported.
    if (stops && !/^(?:$|[，,]|except\b|excluding\b|unless\b|除外)/i.test(suffix)) return null;
    if (found[1] || /^(?:\+|or later|及以上|以下|之前|以前)/i.test(rest)) return null;
    // Compare only stated components. A bare major could denote a single
    // release or a whole series, so a different patch needs human review.
    const prefix = incoming.slice(0, found[2]!.split(".").length);
    const i = prefix.findIndex((part, index) => part !== locked[index]);
    const excludes = i < 0 || (!!range && prefix[i]! > locked[i]!);
    const ambiguous = !range && !found[3] && locked.slice(prefix.length).some(n => n !== 0);
    const value = range || found[3] || ambiguous
      ? prefix.join(".") + (range ? " and earlier" : found[3] ? ".x" : "") : incoming.join(".");
    return { operator: "drop", value, excludes, ambiguous };
  }
  if (range || found[3]) return null;
  if (!found[1] && !request.test(before) && !/最低|至少|要求|minimum/i.test(label) &&
      !/^(?:is (?:the )?minimum|is required|及以上为必需)/i.test(rest)) return null;
  const i = incoming.findIndex((part, index) => part !== locked[index]);
  const operator = found[1] === ">" ? "gt" : "gte";
  const excludes = i < 0 ? operator !== "gte" : incoming[i]! > locked[i]!;
  return { operator, value: incoming.join("."), excludes };
}

export function matchImpact(match: DecisionMatch, title: string, text: string,
  measured?: { startByte: number; endByte: number }): Impact | null {
  if (!match.subject.trim() || !match.value.trim() || legacy.test(title) || negative.test(title)) return null;
  const names = [match.subject, ...match.aliases].filter(s => s.trim()).sort((a, b) => b.length - a.length);
  const target = new RegExp(names.map(term).join("|"), "gi");
  const platform = fold(match.platform), channel = fold(match.channel);
  let candidate: Impact | null = null;
  // Keep indices in the unchanged text until a quote has been chosen.
  const sentences = /[^。！？!?;\n；]+?(?:[。！？!?;；\n]|\.(?=\s|$)|$)/gu;
  let cursor = 0, offset = 0;
  for (const row of text.matchAll(sentences)) {
    let quote = row[0].trim();
    if (!quote || quote.length > 1200 || legacy.test(quote) || negative.test(quote)) continue;
    const at = row.index + row[0].indexOf(quote);
    // A Watch may measure one clause in a sentence or just one sentence
    // on a page. Require the whole assertion inside its verified byte range.
    if (measured) {
      offset += Buffer.byteLength(text.slice(cursor, at));
      cursor = at;
      if (offset >= measured.endByte) break;
      if (offset + Buffer.byteLength(quote) > measured.endByte) quote = quote.replace(/[。.;；]$/u, "");
      if (offset < measured.startByte || offset + Buffer.byteLength(quote) > measured.endByte) continue;
    }
    const next = row.index + row[0].length;
    const tail = text.slice(next, next + 160).trim();
    const caveat = /^(?:however|except|unless|but |only |not |仅|但|除|不过|并非|注意|例外)/i.test(tail)
      ? tail.split(/[。！？!?\n]/)[0]! : "";
    if (negative.test(caveat)) continue;
    const heading = text.slice(Math.max(0, at - 120), at).trim().split("\n").at(-1) ?? "";
    const context = [title, /[:：]$/.test(heading) ? heading : "", quote, caveat].join(" ");
    if (negative.test(context) || legacy.test(context)) continue;
    const platforms = [...new Set(context.toLowerCase().match(systems))].sort();
    if (platforms.length && platform && !platforms.some(p => platform.includes(p))) continue;
    const prerelease = preview.test(context);
    const scoped = platform ? context.toLowerCase().includes(platform) : platforms.length === 0;
    const uncertain = !scoped || prerelease || tentative.test(context) || !!caveat || platforms.length > 1 ||
      (!!channel && !/^(?:stable|正式版?)$/.test(channel) && !context.toLowerCase().includes(channel));
    for (const name of quote.matchAll(target)) {
      const before = quote.slice(0, name.index);
      const after = quote.slice(name.index + name[0].length).replace(/[。.;；]$/u, "").trim();
      const change = fact(match, before, after);
      if (!change?.excludes) continue;
      const level = uncertain || change.ambiguous || match.type === "minimum" ? 1 : 2;
      if (candidate && candidate.level >= level) continue;
      const detail = change.ambiguous ? "停支公告未写明是否包括" :
        change.operator === "drop" ? "原文提及停止支持" : "原文要求的版本高于";
      const reason = (prerelease ? "材料提及预览或实验版本，请核对是否适用。" : "") + detail + " " + match.subject + " " + match.value +
        (match.type === "minimum" ? "，需核实项目实际使用版本" : level === 1 ? "，适用范围或发布条件仍待核实" : "，请核对当前决定");
      const topic = sha256Hex(JSON.stringify([fold(match.subject), match.type, fold(match.value), platform, channel,
        change.operator, change.value, platforms, prerelease ? "preview" : uncertain ? "conditional" : "regular"]));
      const startByte = Buffer.byteLength(text.slice(0, at));
      candidate = { level, reason, topic, startByte, endByte: startByte + Buffer.byteLength(quote) };
      if (level === 2) return candidate;
    }
  }
  return candidate;
}
