import type { WatchJudgment, WatchRule } from "../../governance/watch.ts";
import { cleanWebText } from "../web/reader.ts";
import { readSentinelMatch } from "./sentinel.ts";
import { parseFact, sentences, type Unit } from "./wiki-facts.ts";

const invalid = (): never => { throw new Error("watch_rule_invalid"); };
const keys = ["subject", "scope", "metric", "operator", "threshold", "unit"];
const label = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_+.-]*(?: [\p{L}\p{N}][\p{L}\p{M}\p{N}_+.-]*)*$/u;
const release = /^([\p{L}][\p{L}\p{N}_+.-]{0,63}) v?(\d+(?:\.\d+){0,4})$/u;
const decimal = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,6})?$/u;

export function parseWatchRule(input: unknown): WatchRule {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).length !== keys.length || !keys.every(key => Object.hasOwn(input, key))) return invalid();
  const { subject, scope, metric, operator, threshold, unit } = input as WatchRule;
  if (typeof subject !== "string" || subject.length > 96 || !label.test(subject) ||
      typeof scope !== "string" || scope.length > 128 || scope && !label.test(scope) ||
      typeof metric !== "string" || metric.length > 48 || !label.test(metric) ||
      typeof operator !== "string" || !["gte", "gt", "lte", "lt", "eq"].includes(operator) ||
      typeof threshold !== "number" || !decimal.test(String(threshold)) || threshold > Number.MAX_SAFE_INTEGER ||
      typeof unit !== "string" || !/^[\p{L}%°][\p{L}\p{N}°%/²³]{0,15}$/u.test(unit)) return invalid();
  if (metric === "主版本" && (unit !== "版" || !release.test(subject) || !scope || !Number.isInteger(threshold))) {
    return invalid();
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

function compare(rule: WatchRule, value: number) {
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
  /\b(?:estimated?|probably|might|may|possibly|example|sample|reportedly|rumou?rs?|hypothetical|unconfirmed|uncertain|provisional)\b/iu,
  /不支持|尚未|尚无|未经|未获|不能|没有|并非|不再|不适用|仅限|只限|限于|只在|仅在|仅适用|仅支持|只有|除非|如果|例外|前提|条件|限制|但|另需|必须/u,
  /更正|纠正|勘误|修正|撤回|撤销|作废|失效|误报|错误|未确认|可能|据称|据说|传闻|推测|推断|估计|示例|假设|以下为例|待核实|暂不|转述|不要采用|不可用|不成立|勿信|不准确|有误|历史记录|旧数据/u,
];
const numberUnit = /^(?: *[:：=] *| +(?:is )?| *为 *)(\d+(?:\.\d+)?) *([^\s]+)$/u;
type Observation = { row: Unit; value: number };

// A neighboring value might be a correction stated in shorthand ("CPU: 2"
// or just "2 cores"). Ignore it only when it is a separate measurement
// with an explicit version and as many qualifiers as the selected rule.
function overlaps(rule: WatchRule, body: string, prefix: string) {
  const fold = (s: string) => s.normalize("NFKC").toLowerCase();
  if (fold(body).includes(fold(prefix))) return true;
  const numeric = body.matchAll(/\d+(?:\.\d+)? */gu);
  const metric = fold(body).includes(fold(rule.metric));
  for (const number of numeric) {
    const end = number.index + number[0].length;
    if (!metric && !body.startsWith(rule.unit, end)) continue;
    const split = body.search(/[:：=]| is |为/u);
    if (split < 0 || !numberUnit.test(body.slice(split))) return true;
    const head = body.slice(0, split).trim();
    const fields = head.split(" ");
    return !label.test(head) || !release.test(fields.slice(0, 2).join(" ")) ||
      fields.length !== prefix.split(" ").length;
  }
  return false;
}

// null means an ambiguous statement on this premise; undefined is unrelated.
// Only plain measured values are accepted. No inference from ranges, prices
// in a different currency, number words, dates or neighboring versions.
function quantity(rule: WatchRule, row: Unit): Observation | null | undefined {
  const prefix = [rule.subject, rule.scope, rule.metric].filter(Boolean).join(" ");
  const body = row.text.replace(/[ \t]+/gu, " ").replace(/[。.]$/u, "");
  if (!body.startsWith(prefix)) {
    return overlaps(rule, body, prefix) ? null : undefined;
  }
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
function majorVersion(rule: WatchRule, row: Unit): Observation | null | undefined {
  const subject = release.exec(rule.subject)![1]!;
  const fact = parseFact(row);
  if (fact.subject !== subject) return row.text.includes(subject) && row.text.includes(rule.scope) ? null : undefined;
  if (fact.platform !== rule.scope) return;
  if (fact.polarity !== "yes" || !fact.version || !/^\d+(?:\.\d+){0,4}$/u.test(fact.version) ||
      fact.condition || /[?？]$/u.test(row.text)) return null;
  // C3 also recognizes second-hand reports. For a release trigger we
  // require a direct support statement, not an attribution or a title.
  const rest = row.text.slice(subject.length).trim().replace(/^v?\d+(?:\.\d+){0,4}/iu, "").trim();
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

export function watchHtmlWitness(html: string): (quote: string) => boolean {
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
  return quote => phrases.includes(quote) && phrases.indexOf(quote) === phrases.lastIndexOf(quote);
}

export function judgeWatch(input: WatchRule, content: string, candidate?: unknown,
  witness?: (quote: string) => boolean): WatchJudgment {
  const rule = parseWatchRule(input);
  if (typeof content !== "string" || !content.trim() || content.length > 64 * 1024 ||
      /[\u0000\uFFFD\uD800-\uDFFF\u202A-\u202E\u2066-\u2069]|\x60{3}|~{3}/u.test(content)) return unknown("invalid_source");
  const proposed = candidate === undefined ? undefined : suggestion(candidate, content);
  if (proposed === null) return unknown("ambiguous_candidate");
  if (caveats.some(pattern => pattern.test(content))) return unknown("qualified_source");
  let found: Observation | undefined;
  for (const row of sentences(content)) {
    const hit = rule.metric === "主版本" ? majorVersion(rule, row) : quantity(rule, row);
    if (hit === null || hit && found) return unknown("ambiguous_source");
    if (hit) found = hit;
  }
  if (!found) return unknown("no_scoped_observation");
  const { row, value } = found;
  const quote = row.text;
  if (witness && !witness(quote)) return unknown("qualified_source");
  if (proposed !== undefined && proposed !== quote && proposed !== quote.replace(/[。.]$/u, "")) {
    return unknown("quote_mismatch");
  }
  const startByte = Buffer.byteLength(content.slice(0, row.start));
  const endByte = startByte + Buffer.byteLength(quote);
  const met = compare(rule, value);
  return { status: met ? "met" : "unmet", value, quote, startByte, endByte,
    reason: met ? "condition_met" : "condition_unmet" };
}
