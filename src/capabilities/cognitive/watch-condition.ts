import { minimumVersion, versionMeets } from "../../governance/watch-version.ts";
import type { WatchJudgment, WatchRule } from "../../governance/watch.ts";
import { cleanWebText } from "../web/reader.ts";
import { architecture } from "./research-scope.ts";
import { readSentinelMatch } from "./sentinel.ts";
import { parseFact, sentences, type Unit } from "./wiki-facts.ts";

const invalid = (): never => { throw new Error("watch_rule_invalid"); };
const keys = ["subject", "scope", "metric", "operator", "threshold", "unit"];
const label = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_+.-]*(?: [\p{L}\p{N}][\p{L}\p{M}\p{N}_+.-]*)*$/u;
const release = /^([\p{L}][\p{L}\p{N}_+.-]{0,63}) v?(\d+(?:\.\d+){0,4})$/iu;
const unitLabel = /^[\p{L}%°][\p{L}\p{N}°%/²³]{0,15}$/u;
const decimal = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,6})?$/u;

export function parseWatchRule(input: unknown): WatchRule {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).length !== keys.length + Number(Object.hasOwn(input, "documentSubject")) || !keys.every(key => Object.hasOwn(input, key))) return invalid();
  const { subject, scope, metric, operator, threshold, unit } = input as WatchRule;
  if (typeof subject !== "string" || subject.length > 96 || !label.test(subject) ||
      typeof scope !== "string" || scope.length > 128 || scope && !label.test(scope) ||
      typeof metric !== "string" || metric.length > 48 || !metric.split("/").every(part => label.test(part)) ||
      typeof operator !== "string" || !["gte", "gt", "lte", "lt", "eq"].includes(operator) ||
      !(typeof threshold === "number" && decimal.test(String(threshold)) && threshold <= Number.MAX_SAFE_INTEGER ||
        typeof threshold === "string" && unit === "版" && /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){1,2}$/u.test(threshold)) ||
      typeof unit !== "string" || !unitLabel.test(unit)) return invalid();
  if (metric === "主版本" && (unit !== "版" || !release.test(subject) || !scope || !Number.isInteger(threshold))) {
    return invalid();
  }
  if (Object.hasOwn(input, "documentSubject")) {
    const { documentSubject } = input as WatchRule;
    if (typeof documentSubject !== "string" || documentSubject.length > 96 || !label.test(documentSubject) ||
        typeof threshold !== "string" || release.exec(subject)?.[1]?.toLowerCase() !== metric.toLowerCase()) return invalid();
    return { subject, scope, metric, operator, threshold, unit, documentSubject };
  }
  return { subject, scope, metric, operator, threshold, unit };
}

// Parse the unmodified provider response, not a previously extracted object.
// JSON.parse alone would silently take the last of two (possibly escaped)
// identical keys. Only a flat quote or the legacy sentinel envelope is legal.
function suggestion(raw: unknown, content: string) {
  if (typeof raw !== "string" || raw.length > 8192) return null;
  const text = raw.trim();
  const fence = /^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]+)\r?\n\x60{3}$/iu.exec(text);
  const json = fence?.[1] ?? text;
  try {
    const result: unknown = JSON.parse(json);
    if (!result || typeof result !== "object" || Array.isArray(result)) return null;
    const fields = Object.keys(result);
    const keysFound = json.match(/"(?:[^"\\]|\\.)*"(?=\s*:)/gu);
    if (keysFound?.length !== fields.length ||
        fields.some(key => !["matched", "reason", "confidence", "evidenceQuote"].includes(key))) return null;
    // The legacy checker is used solely for shape and quote validation.
    // Direction and truth are never taken from matched, reason or confidence.
    const { evidenceQuote } = readSentinelMatch({ matched: true, confidence: 0, reason: "quote", ...result }, content);
    return evidenceQuote.trim() && content.indexOf(evidenceQuote) >= 0 &&
      content.indexOf(evidenceQuote) === content.lastIndexOf(evidenceQuote) ? evidenceQuote : null;
  } catch { return null; }
}

function compare(rule: WatchRule, value: number | string) {
  if (typeof rule.threshold !== "number" || typeof value !== "number") return false;
  switch (rule.operator) {
    case "gte": return value >= rule.threshold;
    case "gt": return value > rule.threshold;
    case "lte": return value <= rule.threshold;
    case "lt": return value < rule.threshold;
    case "eq": return value === rule.threshold;
  }
}

const unknown = (reason: string): WatchJudgment =>
  ({ status: "unknown", value: null, quote: null, startByte: null, endByte: null, reason });

// Keep full-statement scope. A suffix, correction or second possible value
// must not disappear just because a model selected the first sentence.
const caveats = [
  /\b(?:if|unless|when|only|except|excluding|without|however|but|instead|despite|require[ds]?|depends?|depending|assum(?:ing|ed)|conditions?|conditional|subject to|limited to|restricted)\b/iu,
  /\b(?:not|never|denied|no|false|invalid|obsolete|historical|previously|deprecated|unverified|pending|withdrawn|retracted|revoked|wrong|incorrect|correction|errat(?:a|um)|amendment)\b/iu,
  /\b(?:estimated?|probably|might|possibly|example|sample|reportedly|rumou?rs?|hypothetical|unconfirmed|uncertain|provisional)\b/iu,
  /不支持|尚未|尚无|未经|未获|不能|没有|并非|不再|不适用|仅限|只限|限于|只在|仅在|仅适用|仅支持|只有|除非|如果|例外|前提|条件|限制|但|另需|必须/u,
  /更正|纠正|勘误|修正|撤回|撤销|作废|失效|误报|错误|未确认|可能|据称|据说|传闻|推测|推断|估计|示例|假设|以下为例|待核实|暂不|转述|不要采用|不可用|不成立|勿信|不准确|有误|历史记录|旧数据/u,
];
const numberUnit = /^(?: *[:：=] *| +(?:is )?| *为 *)(\d{1,16}(?:\.\d{1,6})?) *([^\s]+)$/u;
type Observation = { row: Unit; value: number | string };

// A missing qualifier cannot be established by a longer blacklist.
// Permit structurally independent observations, short navigation labels,
// publication dates and strictly presentational changes. Leave all other
// prose for review, even if it contains no familiar warning word.
const section = /^(?:(?:other|more|related|recent|latest|featured|all|technical|release)\s+)?(?:reports?|sources?|references?|notes?|links?|articles?|news|updates?|topics?|documentation|specifications?)$/iu;
const heading = /^(?:其他|相关|更多|最近|最新|全部|技术|发布)?(?:报告|来源|原文|参考|说明|链接|文章|新闻|资讯|公告|主题|文档|规格)$/u;
const stamp = /^(?:(?:(?:last )?(?:published|updated|edited|modified)(?: on)?|publication date)|(?:本文|本页|文章|页面)?(?:最后|最近|上次)?(?:发布|更新|编辑|修改)(?:于|时间|日期)?) *[:：]? */iu;
const calendar = /^(?:\d{4}(?:[-/.]\d{1,2}[-/.]\d{1,2}| *年(?: *\d{1,2} *月(?: *\d{1,2} *日)?)?)?|(?:January|February|March|April|May|June|July|August|September|October|November|December) (?:\d{1,2},? )?\d{4})$/iu;
const layoutEn = /^(?:(?:page|site|footer|header|font|theme|layout|navigation|style|typography|formatting)\s*){1,4}$/iu;
const layoutZh = /^(?:页面|网站|页眉|页脚|页尾|字体|字号|主题|布局|导航|样式|排版|格式|版式|配色){1,4}$/u;

function decorative(body: string) {
  if (body.length > 128) return false;
  if (stamp.test(body) && calendar.test(body.replace(stamp, ""))) return true;
  const plain = body.replace(/\s+\p{Extended_Pictographic}[\p{M}\p{S}\u{10000}-\u{10FFFF}\u200D]{0,5}$/u, "");
  if (section.test(plain) || heading.test(plain)) return true;
  const [change, note, ...more] = body.split(/[,，;；]/u);
  if (more.length || note && (!/^\s*(?:不(?:改|变|影响)|未(?:改|变)|no change\b|unchanged\b)/iu.test(note) ||
      /\d/u.test(note))) return false;
  const en = change!.replace(/^(?:new|updated|changed|modified|refreshed) | (?:was )?(?:updated|changed|modified|refreshed)$/iu, "");
  const zh = change!.replace(/^(?:本次|此次)?(?:只|仅|已)?(?:修改|更改|改|更新|调整|优化|刷新)了?|(?:已)?(?:修改|更新|调整|优化|刷新)$/u, "");
  return layoutEn.test(en) || layoutZh.test(zh);
}

function releaseFact(row: Unit) {
  // A CPU suffix belongs to the platform; never silently drop it.
  const suffix = /\s([\w-]{1,32})(?=[。.]?$)/u.exec(row.text);
  const scoped = suffix && architecture.exec(suffix[1]!)?.[0] === suffix[1];
  const text = scoped ? row.text.slice(0, suffix.index).trimEnd() : row.text;
  const fact = parseFact({ ...row, text });
  return { fact, text, scope: scoped ? [fact.platform, suffix[1]].join(" ") : fact.platform };
}

// C3 treats the optional release marker as syntax, not as a different
// product. Keep the full decimal segments as text: 6.1 is NOT 6.10.
// Never rewrite the recorded quote, its offsets or a unit.
function versionLabel(text: string) {
  const head = text.split(" ", 2).join(" ");
  const parts = release.exec(head);
  return parts ? parts[1] + " " + parts[2] + text.slice(head.length) : text;
}

const fold = (s: string) => s.normalize("NFKC").toLowerCase();

// Only for ruling OUT independence. Related spellings and CPU families
// may overlap; none supplies a positive match for a different label.
function scopeParts(value: string) {
  const text = fold(value);
  const cpu = architecture.exec(text);
  if (!cpu) return { os: text, family: "" };
  if (cpu.index + cpu[0].length !== text.length) return;
  const os = text.slice(0, cpu.index).replace(/[ _-]$/u, "");
  if (architecture.test(os)) return;
  const family = cpu[0].replace(/^(?:amd64|i[3-6]86)$/u, "x").replace(/^(?:aarch|armv)/u, "arm").replace(/\d.*$/u, "");
  return { os, family };
}

function overlap(left: string, right: string) {
  const a = scopeParts(left), b = scopeParts(right);
  if (!a || !b) return true;
  if (a.os && b.os && a.os !== b.os) {
    const [short, long] = a.os.length < b.os.length ? [a.os, b.os] : [b.os, a.os];
    return long.startsWith(short) && /^[ _-]/u.test(long.slice(short.length));
  }
  return !a.family || !b.family || a.family === b.family;
}

type Release = ReturnType<typeof releaseFact>;

// An explicit denial is scoped to the release it actually names. It can
// invalidate a wider or narrower assertion anywhere in the same source.
// An indirect, conditional or unparsed denial is not an independent fact.
function directDenial({ fact, text }: Release) {
  if (!fact.subject || !fact.version || !fact.platform || fact.condition) return false;
  const rest = text.slice(fact.subject.length).trim().replace(/^v?\d+(?:\.\d+){0,4}/iu, "").trim();
  return /^(?:(?:does not|doesn't)\s+support\s+[\p{L}\p{N}_+-]+|no\s+[\p{L}\p{N}_+-]+\s+support|(?:版)?(?:不|未)支持\s*[\p{L}\p{N}_+-]+)[。.]?$/iu.test(rest);
}

function independent(rule: WatchRule, row: Unit, { fact }: Release) {
  const body = row.text.replace(/[ \t]+/gu, " ").replace(/[。.]$/u, "");
  if (decorative(body)) return true;
  if (fact.subject && fact.version && fact.platform && fact.polarity === "yes" && !fact.condition) return true;
  // A neighboring scalar might be a correction in shorthand ("CPU: 2"
  // or "2 cores"). Require a full, separately qualified measurement.
  const split = body.search(/[:：=]| is |为/u);
  if (split < 0) return false;
  const match = numberUnit.exec(body.slice(split));
  const head = body.slice(0, split).trim();
  const fields = head.split(" ");
  const name = fields.slice(0, 2).join(" ");
  const metric = rule.metric.split(" ").length;
  const scope = fields.slice(2, -metric).join(" ");
  if (!match || !decimal.test(match[1]!) || !unitLabel.test(match[2]!) || !label.test(head) ||
      !release.test(name) || !release.test(rule.subject) ||
      fields.length !== 2 + metric + (rule.scope ? rule.scope.split(" ").length : 0)) return false;
  return fold(versionLabel(name)) !== fold(versionLabel(rule.subject)) ||
    fold(fields.slice(-metric).join(" ")) !== fold(rule.metric) || !overlap(scope, rule.scope);
}

// null means an ambiguous statement on this premise; undefined is unrelated.
// Only plain measured values are accepted. No inference from ranges, prices
// in a different currency, number words, dates or neighboring versions.
function quantity(rule: WatchRule, row: Unit): Observation | null | undefined {
  const expected = [rule.subject, rule.scope, rule.metric].filter(Boolean).join(" ");
  const plain = row.text.replace(/[ \t]+/gu, " ").replace(/[。.]$/u, "");
  const versioned = release.test(rule.subject);
  const prefix = versioned ? versionLabel(expected) : expected;
  const body = versioned ? versionLabel(plain) : plain;
  if (!body.startsWith(prefix)) return body.includes(prefix) ? null : undefined;
  const match = numberUnit.exec(body.slice(prefix.length));
  if (!match || !decimal.test(match[1]!) || match[2] !== rule.unit) return null;
  const value = Number(match[1]!);
  // Accept insignificant trailing fractional zeroes but never a number that
  // has been rounded to another decimal by conversion to the persisted type.
  const normalized = match[1]!.includes(".") ? match[1]!.replace(/0+$/u, "").replace(/\.$/u, "") : match[1]!;
  if (value > Number.MAX_SAFE_INTEGER || String(value) !== normalized) return null;
  return { row, value };
}

// The only cross-version rule is explicit platform support in a stable
// release. This is a statement in a source, not proof that a project ran.
function majorVersion(rule: WatchRule, row: Unit, parsed: Release): Observation | null | undefined {
  const subject = release.exec(rule.subject)![1]!;
  const { fact, text, scope } = parsed;
  if (fact.subject !== subject) return row.text.includes(subject) && row.text.includes(rule.scope) ? null : undefined;
  if (scope !== rule.scope) return;
  if (fact.polarity !== "yes" || !fact.version || !/^\d+(?:\.\d+){0,4}$/u.test(fact.version) ||
      fact.condition || /[?？]$/u.test(row.text)) return null;
  // C3 also recognizes second-hand reports. For a release trigger we
  // require a direct support statement, not an attribution or a title.
  const rest = text.slice(subject.length).trim().replace(/^v?\d+(?:\.\d+){0,4}/iu, "").trim();
  if (!/^(?:(?:supports?\s+[\p{L}\p{N}_+-]+|[\p{L}\p{N}_+-]+\s+support)|(?:版)?支持\s*[\p{L}\p{N}_+-]+)[。.]?$/iu.test(rest)) {
    return null;
  }
  const major = fact.version.split(".")[0]!;
  const value = Number(major);
  return Number.isSafeInteger(value) && String(value) === major ? { row, value } : null;
}

// The shared reader intentionally flattens HTML for display. Its text
// remains the authoritative snapshot; additionally require that the same
// complete sentence occurs in one ordinary body run. A quote, heading,
// example or two different blocks cannot collectively prove the claim.
// The witness is transient: it never rewrites the quote or retains markup.
const inline = new Set(["b", "strong", "i", "em", "span", "small", "u", "mark", "sub", "sup", "abbr"]);
const containers = new Set(["html", "body", "article", "main", "section", "p", "div", "ol", "ul", "li",
  "dl", "dd", "table", "tbody", "tr", "td"]);
const empty = new Set(["", "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
  "param", "source", "track", "wbr"]);
const nonBody = /\s(?:hidden\b|aria-hidden\s*=\s*["']?true\b|role\s*=\s*["']?(?:heading|navigation|banner|note|code)\b)|(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/iu;

type HtmlWitness = ((quote: string, repeated?: boolean) => boolean) & { structured?: string };

export function watchHtmlWitness(html: string): HtmlWitness {
  // Preserve a short inline command name when prose outside the code
  // supplies the requirement. Code blocks and code-only assertions stay excluded.
  html = html.replace(/<code>([\w.-]+(?: [\w.-]+){0,4})<\/code>(?=\s*(?:命令需要|command requires?)\s)/giu, "$1");
  html = html.replace(/((?:需要|requires?)\s+)<code>([\w.-]+(?:\s*(?:&gt;=|>=)\s*[\d.]+| [\d.]+\+)?)<\/code>/giu, "$1$2");
  const phrases: string[] = [];
  let start = 0, excluded = "", depth = 0;
  function block(end: number) {
    if (end <= start) return;
    const { text } = cleanWebText(html.slice(start, end));
    for (const row of sentences(text)) phrases.push(row.text);
  }
  for (const tag of html.matchAll(/<!--[\s\S]*?(?:-->|$)|<\/?([a-z][\w:-]*)\b[^<>]*>|<![^<>]*>/giu)) {
    const name = tag[1]?.toLowerCase() ?? "";
    const closing = tag[0].startsWith("</");
    if (excluded) {
      if (name === excluded) depth += closing ? -1 : 1;
      if (!depth) excluded = "";
    } else {
      const omit = nonBody.test(tag[0]);
      if (inline.has(name) && !omit) continue;
      block(tag.index);
      if (!closing && !empty.has(name) && (omit || !containers.has(name))) {
        excluded = name;
        depth = 1;
      }
    }
    start = tag.index + tag[0].length;
  }
  if (excluded) return () => false;
  block(html.length);
  const witness: HtmlWitness = (quote, repeated) => phrases.includes(quote) &&
    (repeated || phrases.indexOf(quote) === phrases.lastIndexOf(quote));
  // The generic reader flattens blocks. Restore separators only when the
  // leading H1 and every byte position can be checked against the snapshot.
  const heading = /<h1\b[^<>]*>([^<>]+)<\/h1>/iu.exec(html);
  if (heading && !nonBody.test(heading[0]) && html.match(/<h1\b/giu)?.length === 1) {
    const lines = cleanWebText(html.replace(/\s+/gu, " "), false, true).text
      .split(/\n+/u).map(line => line.trim()).filter(Boolean);
    if (lines[0] === cleanWebText(heading[0]).text) witness.structured = lines.join("\n");
  }
  return witness;
}

// Requirements and upper bounds are statements about a limit, never measurements.
// Require an exact document subject and an independent HTML witness. Retain
// the original sentence and reject conflicting values or local qualifications.
function documentedLimit(rule: WatchRule, content: string): Observation | undefined {
  const subject = (rule.documentSubject ?? rule.subject).toLowerCase();
  const title = content.split("\n", 1)[0]!.toLowerCase();
  if (!(title === subject || title.startsWith(subject + " - ") ||
      title.startsWith(subject + " ") && /^\d+(?:\.\d+)+$/u.test(title.slice(subject.length + 1)))) return;
  const metric = rule.metric.replaceAll(" ", "/").toLowerCase();
  const rows = sentences(content);
  if (rule.unit === "版") {
    let best: Observation | undefined;
    const fragments = new Set<string>();
    for (const row of rows) {
      if (/更正|撤回|勘误|\b(?:erratum|correction|retracted)\b/iu.test(row.text)) return;
      if (!row.text.toLowerCase().includes(metric)) continue;
      const plain = row.text.replace(/\brequires?\b/giu, "");
      if (caveats.some(re => re.test(plain)) || /不需要|无需|preview|beta/iu.test(plain)) return;
      const value = minimumVersion(rule, row.text);
      if (!value) {
        if (rule.scope && !plain.toLowerCase().includes(rule.scope.toLowerCase())) continue;
        if (/^(?:recommended|推荐版本?)\s*[:：]\s*[\w.-]+ [\d.]+\+?[。.]?$/iu.test(row.text)) continue;
        // Independently scoped requirements do not establish a global floor.
        if (!rule.scope && /^.+(?:命令|command)\s*(?:需要|requires?)\s/iu.test(row.text)) continue;
        // A clipped subordinate clause can contradict a full statement,
        // but cannot supply a positive observation on its own.
        const tail = row.text.split(/[;；]/u).at(-1)!.trim().replace(/[,，]$/u, "");
        const repeated = minimumVersion(rule, tail);
        if (repeated) fragments.add(repeated);
        else if (/\d+\.\d+|最低|minimum|需要|requires?|>=/iu.test(row.text)) return;
        continue;
      }
      const lead = content.slice(0, row.start).trimEnd().split("\n").at(-1) ?? "";
      if (/^(?:recommended|example|optional|legacy|preview|推荐|示例|可选|历史|预览)(?:\s+(?:versions?|requirements?))?[:：]?$/iu.test(lead)) return;
      const before = content.slice(0, row.start).split(/\n\s*\n/u).at(-1)?.trim() ?? "";
      if (caveats.some(re => re.test(before.replace(/\brequires?\b/giu, ""))) || /preview|beta/iu.test(before)) return;
      const after = content.slice(row.end).trimStart();
      if (/^(?:however|but|unless|only|except|not|if|但|除非|仅|不|如果)/iu.test(after)) return;
      if (best && !versionMeets({ ...rule, operator: "eq", threshold: best.value }, value)) return;
      best ??= { row, value };
    }
    if ([...fragments].some(value => value !== best?.value)) return;
    return best;
  }
  if (rule.scope || typeof rule.threshold === "string") return;
  let result: Observation | undefined;
  for (const row of rows) {
    const text = row.text;
    if (/更正|勘误|撤回|\b(?:erratum|correction|retracted)\b/iu.test(text)) return;
    const match = /^(?:[^.!?]{1,64} - )?The ([\w./-]+) preset is under (\d+(?:\.\d+)?)([a-zA-Z]+)\.$/iu.exec(text);
    if (match?.[1]?.toLowerCase() !== metric) {
      if (text.toLowerCase().includes(metric) &&
          (caveats.some(re => re.test(text)) || /preview|beta|不需要|无需|\d/iu.test(text))) return;
      continue;
    }
    const before = content.slice(0, row.start).split(/\n\s*\n/u).at(-1)?.trim() ?? "";
    const after = content.slice(row.end).split(/\n\s*\n/u)[0]?.trim() ?? "";
    if (/^(?:however|but|unless|only|except|not|if|this\b|但|除非|仅|不|如果)|preview|beta/iu.test(after)) return;
    if (result || caveats.some(re => re.test(before)) || /preview|beta/iu.test(before)) return;
    const value = Number(match[2]);
    if (!Number.isFinite(value) || String(value) !== match[2]) return;
    if (rule.unit !== match[3] || rule.operator !== "lt" || value > rule.threshold) return;
    result = { row, value };
  }
  return result;
}

export function judgeWatch(input: WatchRule, content: string, candidate?: unknown,
  witness?: HtmlWitness): WatchJudgment {
  const rule = parseWatchRule(input);
  if (typeof content !== "string" || !content.trim() || content.length > 64 * 1024 ||
      /[\u0000\uFFFD\uD800-\uDFFF\u202A-\u202E\u2066-\u2069]|\x60{3}|~{3}/u.test(content)) return unknown("invalid_source");
  const proposed = candidate === undefined ? undefined : suggestion(candidate, content);
  if (proposed === null) return unknown("ambiguous_candidate");
  const denials: Release[] = [];
  const lines = witness?.structured;
  const document = typeof rule.threshold === "string" && lines?.replaceAll("\n", " ") === content ? lines : content;
  const limit = witness && documentedLimit(rule, document);
  if (!limit && typeof rule.threshold === "string") return unknown("no_scoped_observation");
  let found: Observation | undefined = limit;
  for (const row of limit ? [] : sentences(content)) {
    const parsed = releaseFact(row);
    if (parsed.fact.polarity === "no") {
      if (!directDenial(parsed)) return unknown("qualified_source");
      denials.push(parsed);
      continue;
    }
    if (caveats.some(pattern => pattern.test(row.text))) return unknown("qualified_source");
    const hit = rule.metric === "主版本" ? majorVersion(rule, row, parsed) : quantity(rule, row);
    if (hit === null || hit && found) return unknown("ambiguous_source");
    if (hit) found = hit;
    else if (!independent(rule, row, parsed)) return unknown("qualified_source");
  }
  if (!found) return unknown("no_scoped_observation");
  const { row, value } = found;
  // Compare negative evidence to the observed release, not the older
  // release in a cross-version rule, and never just to the major number.
  const target = release.exec(rule.subject);
  const version = rule.metric === "主版本" ? releaseFact(row).fact.version : target?.[2];
  if (denials.some(({ fact, scope }) => fold(fact.subject) === fold(target?.[1] ?? rule.subject) &&
      (!version || fact.version === version) && (!scope || overlap(scope, rule.scope)))) return unknown("ambiguous_source");
  const quote = row.text;
  if (witness && !witness(quote, typeof value === "string")) return unknown("qualified_source");
  if (proposed !== undefined && proposed !== quote && proposed !== quote.replace(/[。.]$/u, "")) {
    return unknown("quote_mismatch");
  }
  if (content.slice(row.start, row.end) !== quote) return unknown("quote_mismatch");
  const startByte = Buffer.byteLength(content.slice(0, row.start));
  const endByte = startByte + Buffer.byteLength(quote);
  const met = typeof value === "string" ? versionMeets(rule, value) : !!limit || compare(rule, value);
  return { status: met ? "met" : "unmet", value, quote, startByte, endByte,
    reason: met ? "condition_met" : "condition_unmet" };
}
