import { sha256Hex } from "../../governance/canonical.ts";
import type { WikiAnchor, WikiClaim, WikiSnapshot } from "../../governance/wiki-revisions.ts";

import type { WikiRecordOrigins } from "./wiki-anchors.ts";

export type Unit = { start: number; end: number; text: string };
export type Fact = {
  unit: Unit;
  // An inherited version must be cited separately from a short assertion.
  context?: Unit;
  subject: string;
  version: string | null;
  platform: string | null;
  polarity: "yes" | "no" | null;
  quantity: string | null;
  condition: string | null;
  origin: WikiClaim["origin"];
  record?: Record<string, string>;
  original?: WikiAnchor;
  gaps: string[];
};
export type Relation = "supports" | "repeats" | "contradicts" | "different_scope" | "unrelated" | "unclear";

const versioned = /^([\p{L}][\p{L}\p{N}_+.-]{0,63})\s+v?(\d+(?:\.\d+){0,4}(?:-[a-z0-9.-]+)?)(?=\s|$|[版，：]|支持|不支持)/iu;
const platform = /\b(?:Linux|Windows|macOS|Android|iOS|FreeBSD|OpenBSD|NetBSD|Darwin|Unix|Solaris|ChromeOS)\b/iu;
const quantity = /\b\d+(?:\.\d+)?\s*(?:[kMGT]i?B|[kMGT]?Hz|ms|seconds?|minutes?|hours?|bytes?|cores?|[μµ]s|s|B)\b|\d+(?:\.\d+)?\s*(?:秒|分钟|毫秒|核|字节|%)/iu;
const conditional = /\b(?:if|unless|except|when|no longer|never|requires?|provided|only|without|instead|with|before|after|until|assuming|excluding|restricted|under|limited|but|however|depending)\b|条件|前提|不再|仅|必须|不能|除非|例外|不含|但是|只有|只要|需[要求]|限于|不适用/iu;
const caveat = /\b(?:no|not|never|except(?:ion)?s?|cannot|unsupported|exclude[ds]?|unless|only|provided|otherwise|requires?|without|but|however|limitations?|correction|conditional|caution|warning|excepting|when|if|incompatible|excluding|deprecated|restricted|instead|false|subject to|limited|doesn't)\b|否定|不支持|没有|不适用|不能|未支持|除非|例外|限制|仅限|只有|前提|条件|但是|不含|更正|必须|仅|只在|不过|并非|未能|不再|排除/iu;

// A condition recognized in a statement is also a condition if another
// statement boundary or line break puts it outside the selected quote.
export const qualifies = (text: string) => conditional.test(text) || caveat.test(text);

// Split at actual sentence boundaries, not decimal points, filenames or CRLF.
// Markdown headings are navigation, not a replacement for source text.
export function sentences(text: string, base = 0): Unit[] {
  const rows: Unit[] = [];
  let left = 0;
  function take(right: number) {
    const raw = text.slice(left, right);
    const value = raw.trim();
    if (value) {
      const start = base + left + raw.length - raw.trimStart().length;
      rows.push({ start, end: start + value.length, text: value });
    }
    left = right;
  }
  for (const m of text.matchAll(/[\r\n]+|[。！？]+|[.!?]+(?=\s|$)/gu)) take(m.index + m[0].length);
  take(text.length);
  return rows;
}

export function bodyUnits(content: string) {
  const units: Unit[] = [];
  const header = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u.exec(content);
  const start = header?.[0].length ?? 0;
  let fence = "";
  for (const m of content.slice(start).matchAll(/[^\r\n]+/gu)) {
    const line = m[0].trim();
    const marker = /^(?:\x60{3,}|~{3,})/u.exec(line)?.[0];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = "";
      continue;
    }
    if (fence || /^(?:#{1,6}\s|\[\^[^\]]+\]:|>)/u.test(line)) continue;
    const value = line.replace(/\[\^src-[a-f0-9]{24}\]$/u, "");
    const offset = start + m.index + m[0].indexOf(line);
    if (/^(?:project-test|personal-decision):/u.test(value)) {
      units.push({ start: offset, end: offset + value.length, text: value });
    } else {
      units.push(...sentences(value, offset));
    }
  }
  return units;
}

const endPunctuation = /[。.!！]+$/u;
const metadata = /\s*\((?:external (?:source|claim|statement)|not (?:locally )?verified|unverified(?: locally)?|pending verification)(?:,\s*(?:unverified(?: locally)?|not (?:locally )?verified|pending verification))*\)$/iu;

// Closed grammar for platform support only. Unparsed text cannot support a
// paraphrase by word overlap; an unchanged, independently scoped quote can.
export function parseFact(unit: Unit, context?: Unit): Fact {
  let body = unit.text.replace(endPunctuation, "").replace(metadata, "");
  const on = /^on\s+([\p{L}\p{N}_+-]+),\s+/iu.exec(body);
  if (on) body = body.slice(on[0].length);
  const own = versioned.exec(body);
  const scope = own ?? (context && versioned.exec(context.text.replace(endPunctuation, "")));
  const rest = (own ? body.slice(own[0].length) : body).trim();
  const direct = /^(?:(?:release|announcement|statement|documentation|docs?|report|bulletin)\s+)?(?:(?:reports?|states?|notes?|claims?|announces?|lists?)\s+)?(?:(does not|doesn't|no longer|never)\s+)?supports?\s+([\p{L}\p{N}_+-]+)$/iu.exec(rest);
  const reversed = /^(?:(?:release|announcement|statement|documentation|docs?|report|bulletin)\s+)?(?:(?:reports?|states?|notes?|claims?|announces?|lists?)\s+)?(no\s+)?([\p{L}\p{N}_+-]+)\s+support$/iu.exec(rest);
  const zh = /^(?:版)?(?:文档|公告|声明)?(?:表示|声明|声称|显示)?\s*(不|未|不再)?支持\s*([\p{L}\p{N}_+-]+)$/u.exec(rest);
  const match = direct ?? reversed ?? zh;
  const condition = conditional.exec(body);
  const named = own?.[1] ?? (match ? scope?.[1] : undefined);
  return {
    unit, subject: named ?? "", version: own?.[2] ?? (match ? scope?.[2] : undefined) ?? null,
    context: !own && match ? context : undefined,
    platform: on?.[1] ?? match?.[2] ?? platform.exec(body)?.[0] ?? null,
    polarity: match && !on ? (match[1] ? "no" : "yes") : null,
    quantity: quantity.exec(body)?.[0] ?? null,
    condition: condition ? body.slice(condition.index) : null,
    origin: "external_claim", gaps: [],
  };
}

function complete(record: Record<string, unknown>, names: string[]) {
  return names.every(key => typeof record[key] === "string" && record[key].trim().length > 0);
}

// A second-hand sentence is never a test result. Only an original local
// record with its own replayable evidence is eligible. This proves the
// frozen record, not execution by the assistant or a wider platform claim.
function ledgerFact(unit: Unit, snapshot: WikiSnapshot, records?: WikiRecordOrigins): Fact | undefined {
  const marker = /^(project-test|personal-decision):\s*(\{.*\})$/u.exec(unit.text);
  if (!marker) return;
  const invalid: Fact = { ...parseFact(unit), origin: "unclassified", gaps: ["incomplete_record"] };
  if (snapshot.kind !== "wiki" || snapshot.basis !== "wiki_file") return invalid;
  const proof = snapshot.parents.length ? records?.get(unit.start) : undefined;
  if (snapshot.parents.length && (!proof || proof.versionId !== snapshot.versionId ||
      proof.digest !== snapshot.contentSha256 || proof.text !== unit.text)) {
    return { ...invalid, gaps: ["record_origin_unverified"] };
  }
  try {
    const value: unknown = JSON.parse(marker[2]!);
    if (!value || typeof value !== "object" || Array.isArray(value)) return invalid;
    const r = value as Record<string, string>;
    // Unambiguous local record: disallow duplicate fields, escaped aliases
    // or noncanonical encodings. The original JSON is preserved for audit.
    if (JSON.stringify(r) !== marker[2] || !complete(r, ["claim", "subject", "time"]) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/u.test(r.time!) ||
      !Number.isFinite(Date.parse(r.time!))) return invalid;
    const claim = { ...parseFact({ ...unit, text: r.claim! }), original: proof?.original };
    if (marker[1] === "personal-decision") {
      if (!complete(r, ["actor", "constraint", "reason", "reviewAt"]) ||
        (claim.subject && claim.subject !== r.subject) ||
        !Number.isFinite(Date.parse(r.reviewAt!))) return invalid;
      return { ...claim, subject: r.subject!, unit, origin: "personal_judgment", record: r };
    }
    if (!complete(r, ["project", "commit", "inputSha256", "environment", "command", "version", "platform",
      "result", "resultSha256", "exitCode"]) ||
      !/^[0-9a-f]{7,64}$/u.test(r.commit!) || !/^[0-9a-f]{64}$/u.test(r.inputSha256!) ||
      r.exitCode !== "0" || sha256Hex(r.result!) !== r.resultSha256 || !r.result!.split("\n").includes(r.claim!) ||
      !r.environment!.toLowerCase().split(/[^\p{L}\p{N}_+-]+/u).includes(r.platform!.toLowerCase()) ||
      claim.subject !== r.subject ||
      claim.platform !== r.platform || claim.version !== r.version) return invalid;
    return { ...claim, unit, origin: "project_verified", record: r };
  } catch { return invalid; }
}

export function factsOf(snapshot: WikiSnapshot, records?: WikiRecordOrigins) {
  const facts: Fact[] = [];
  let context: Unit | undefined;
  for (const unit of bodyUnits(snapshot.content)) {
    const statement = unit.text.replace(endPunctuation, "");
    const identity = versioned.exec(statement);
    const descriptor = identity && /^(?:(?:only|statement|announcement|release|documentation|report|notes?|docs?|bulletin)|公告|声明|文档)?$/iu
      .test(statement.slice(identity[0].length).trim());
    if (descriptor) { context = unit; continue; }
    if (context && (unit.start - context.end > 256 || /\n[\t ]*\n|#{1,6}\s/u.test(snapshot.content.slice(context.end, unit.start)))) context = undefined;

    const record = ledgerFact(unit, snapshot, records);
    const value = record ?? parseFact(unit, context);
    // An adjacent release label can repeat an explicit subject/version.
    // Preserve it as a separate citation rather than omitting that context.
    if (!record && context && value.subject && !value.context) {
      const label = versioned.exec(context.text.replace(endPunctuation, ""));
      if (label?.[1] === value.subject && label[2] === value.version) value.context = context;
    }
    if (!record && snapshot.basis === "wiki_file") {
      const marked = /^\[\^src-[0-9a-f]{24}\]/u.test(snapshot.content.slice(unit.end, unit.end + 31));
      value.origin = marked || /(?:外部声明|\bexternal (?:claim|statement)\b)/iu.test(unit.text)
        ? "external_claim" : "unclassified";
      if (/(?:项目实测|已验证|通过测试|verified locally|our tests? passed)/iu.test(statement)) value.gaps.push("original_test_missing");
    }
    facts.push(value);
    // Short labels do not reset a neighboring release heading. A full
    // intervening sentence, a new version or qualifier does.
    if (value.subject || qualifies(statement) || /\s/u.test(statement) ||
      statement.length > 48 || /\d/u.test(statement)) context = undefined;
  }
  return facts;
}

export function compareFacts(a: Fact, b: Fact): Relation {
  if (!a.subject || !b.subject) {
    const plain = (f: Fact) => f.unit.text.normalize("NFC").trim().replace(endPunctuation, "").toLowerCase();
    if (plain(a) === plain(b)) return "repeats";
    // Only separately attributed, additive observations can stand beside an
    // unstructured note. Never infer agreement from a shared page heading.
    if ([a, b].some(f => f.subject || f.platform || f.quantity || f.gaps.length ||
        qualifies(f.unit.text) || /[\d:;，；]|\b(?:none|only|without|denies|lacks)\b/iu.test(f.unit.text))) return "unclear";
    const additive = /^(?:[\p{L}-]+ ){1,4}(?:includes?|contains?|documents?|mentions?|lists?|records?|describes?|(?:appears?|grows?|occurs?|lives?) near) [\p{L} -]+$/u;
    const label = /^(?:a|an) (?:new )?[\p{L}-]+ (?:note|concept|topic|entry|reference)$/u;
    if (additive.test(plain(a)) || label.test(plain(a))) return "different_scope";
    return "unclear";
  }
  if (a.subject !== b.subject) return "unrelated";
  if (a.version && b.version && a.version !== b.version ||
      a.platform && b.platform && a.platform.toLowerCase() !== b.platform.toLowerCase()) return "different_scope";
  // Mere wording differences do not prove that two preconditions are disjoint.
  if (!a.version || !b.version || !a.platform || !b.platform || a.condition !== b.condition ||
      a.quantity !== b.quantity || a.gaps.length || b.gaps.length) return "unclear";
  if (a.unit.text === b.unit.text) return "repeats";
  if (a.polarity && b.polarity) return a.polarity === b.polarity ? "supports" : "contradicts";
  return "unclear";
}

export function sameStatement(a: Fact, b: Fact) {
  return Boolean(a.polarity && a.subject && a.platform && a.version &&
    a.subject === b.subject && a.version === b.version && a.platform === b.platform &&
    a.polarity === b.polarity && !a.condition && !b.condition && !a.quantity && !b.quantity);
}
