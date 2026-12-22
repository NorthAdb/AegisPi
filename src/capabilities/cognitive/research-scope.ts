import { parseFact, type Fact } from "./wiki-facts.ts";
import { wikiTerms } from "./wiki-terms.ts";

// OS/CPU labels are qualifications, never interchangeable aliases. Treat
// underscores between the OS and CPU as separators, but keep x86_64 whole.
export const architecture = /(?<![a-z0-9])(?:aarch64|amd64|x86[_-]64|x64|x86|i[3-6]86|arm(?:64|v\d+[a-z]*)?|riscv(?:32|64)|loongarch(?:32|64)|ppc(?:32|64)(?:le)?|s390x|mips(?:32|64)?(?:el)?|sparc(?:64)?)(?![a-z0-9])/iu;

// Closed request grammar, independent of the candidate records. Names
// containing spaces or punctuation must be quoted. An unrecognized value
// after an explicit label is not permission to ignore that dimension.
const fields = {
  project: ["项目", "项目名", "项目名称", "project", "project name"],
  commit: ["提交", "提交号", "提交哈希", "提交哈希值", "commit", "commit hash", "commit sha", "sha"],
  constraint: ["条件", "约束", "前提", "condition", "constraint"],
  time: ["时间", "日期", "实测日期", "实测时间", "time", "date"],
  until: ["截至", "截止", "截止到", "as of"],
  arch: ["架构", "指令集", "arch", "architecture", "cpu"],
  platform: ["平台", "操作系统", "platform", "os"],
  environment: ["环境", "environment"],
  command: ["命令", "command"],
  inputSha256: ["输入指纹", "inputSha256"],
};
type Field = keyof typeof fields;
const byName = new Map<string, Field>();
for (const key of Object.keys(fields) as Field[]) {
  for (const name of fields[key]) byName.set(name.toLowerCase(), key);
}
const markers = new RegExp([...byName.keys()].sort((a, b) => b.length - a.length)
  .map(name => /^[a-z]/u.test(name) ? "\\b" + name + "\\b" : name).join("|"), "giu");
const quotes = new Map([["「", "」"], ["“", "”"], ['"', '"'], ["'", "'"], ["\x60", "\x60"]]);
const identifier = /^[@\p{L}\p{N}_][\p{L}\p{N}\p{M}_+./-]*$/u;
const anonymous = /^(?:当前|本|此|该|这个|本地|目标|现有)$/u;
const generic = /^(?:on|in|at|with|under|has|have|is|was|for|and|or|test(?:s|ed|ing)?|实测|测试|验证)$/iu;

// A bare English field can also be a noun in a question. Recognize
// interrogative phrases, function words, passive predicates and common
// noun compounds before masking values. Assignments and quoted names
// always take precedence, including values which are themselves verbs.
function fieldReference(prefix: string, token: string) {
  if (/\b(?:which|what|whose)(?:\s+(?:other|specific|target|supported))?\s+$/iu.test(prefix)) return true;
  if (/^(?:(?:are|is|was|were|do|does|did|can|could|will|would|should|has|have|had|must)(?:n['’]t)?|be|been|being|may|might|shall|of|on|in|at|by|with|for|from|to|under|and|or)$/iu.test(token)) return true;
  if (/\b(?:is|are|was|were|has|have|had)(?:\s+(?:the|a|an|this|that))?\s+$/iu.test(prefix) &&
      /^[a-z]{3,}ed$/iu.test(token)) return true;
  return /\b(?:the|a|an|this|that|our|their|its|current|has|have|had|with)\s+$/iu.test(prefix) &&
    /^(?:names?|labels?|support|compatibility|requirements?|syntax|details?|changes?|options?|versions?|checks?|results?)$/iu.test(token);
}

const nextMarker = new RegExp("^(?:" + markers.source + ")(?=\\s*[:：=＝为是「“'\"\\x60])", "iu");
const suffix = /^[的上下中里内时](?=$|\s|[，,。；;！？?!（）()[\]{}、])/u;
const projectPosition = /(?:^|[（(【\[，,；;：:在于对按])\s*$/u;

// A quote closes a value, not a prefix of a longer identifier. For an
// assignment, require punctuation, another selector or a clear transition
// back to prose; multi-word values must be quoted as a unit.
function valueBoundary(rest: string) {
  const next = rest.trimStart();
  if (!next || /^[，,。；;！？?!（）()[\]{}、]/u.test(next) || suffix.test(next)) return true;
  if (rest === next) return /^[上下中里内时](?:是否|能否|可否|有无|[有能可已](?=\s))/u.test(next);
  return nextMarker.test(next) || /^(?:on|in|at|under|for|with|and)\b/iu.test(next);
}

// Date.parse alone normalizes e.g. February 30 into March. Require a
// real local calendar date before applying an explicit UTC offset.
function calendarDay(day: string) {
  const ms = Date.parse(day + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

export function validInstant(value: string) {
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/u.test(value) &&
    value.slice(11, 13) < "24" && calendarDay(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}

// Zoned instants compare in UTC. A calendar date/month/year without a
// zone refers to the date written in the record. Cutoffs are inclusive.
function temporal(value: string, until: boolean) {
  if (validInstant(value)) {
    const instant = Date.parse(value);
    return (f: Fact) => until ? Date.parse(f.record!.time!) <= instant : Date.parse(f.record!.time!) === instant;
  }
  const parts = /^(\d{4})年(?:(\d{1,2})月(?:(\d{1,2})日)?)?$/u.exec(value) ??
    /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/u.exec(value);
  if (!parts) return;
  const day = parts.slice(1).filter(Boolean).map(part => part.padStart(2, "0")).join("-");
  if (!calendarDay((day + "-01-01").slice(0, 10))) return;
  return (f: Fact) => until ? f.record!.time!.slice(0, day.length) <= day : f.record!.time!.startsWith(day);
}

function selector(field: Field, value: string) {
  if (field === "time" || field === "until") return temporal(value, field === "until");
  if (field === "arch") return (f: Fact) => coversEnvironment(f, { arch: value.toLowerCase() });
  if (field === "platform") return (f: Fact) => coversEnvironment(f, { platform: value });
  const expected = field === "commit" || field === "inputSha256" ? value.toLowerCase() : value;
  return (f: Fact) => f.record![field] === expected;
}

export function requestedScope(input: string) {
  const tests: ((fact: Fact) => boolean)[] = [];
  const names = new Set<string>();
  let ambiguous = false;
  function requireValue(field: Field, value: string) {
    const test = value && value.length <= 128 && selector(field, value);
    if (!test || tests.length >= 16) { ambiguous = true; return; }
    tests.push(test);
    names.add(fields[field][0] + " " + value);
  }

  // Mask only the selected values and their labels before extracting
  // targets: a numeric commit is not a version, a project is not an OS.
  let question = input, consumed = 0, inquiry = false;
  for (const match of input.matchAll(markers)) {
    if (match.index < consumed) continue;
    const field = byName.get(match[0].toLowerCase())!;
    const rest = input.slice(match.index + match[0].length);
    const assignment = /^\s*(?:[:：=＝]|为|是(?!否))\s*/u.exec(rest);
    const tail = assignment ? rest.slice(assignment[0].length) : rest.trimStart();
    const close = quotes.get(tail[0]!);
    const explicit = assignment || close || field === "until";
    const prefix = input.slice(0, match.index);
    if (!explicit) {
      // In CJK a project label at a phrase boundary may directly
      // precede its name. A reference to the current project, a noun
      // such as "项目实测", or a suffix following a CPU isn't a selector.
      if (!tail || suffix.test(tail) || /^是否/u.test(tail)) continue;
      if (field === "arch" && architecture.test(/[\w-]+$/u.exec(prefix.trimEnd())?.[0] ?? "")) continue;
      if (tail === rest && !/^[a-z0-9_@]/iu.test(tail) &&
          (field !== "project" || !projectPosition.test(prefix) || /^(?:实测|测试|验证|记录|证据|范围)(?:是否|结果|吗|(?=\P{L}|$))/u.test(tail))) continue;
    }
    let value: string;
    let size: number;
    if (close) {
      const end = tail.indexOf(close, 1);
      if (end < 0) { ambiguous = true; break; }
      value = tail.slice(1, end).trim();
      size = end + 1;
    } else {
      const token = /^[^\s，,。；;！？?!（）()[\]{}、]+/u.exec(tail)?.[0] ?? "";
      if (!explicit && /^[a-z]/iu.test(match[0]) && fieldReference(prefix, token)) {
        inquiry = true;
        continue;
      }
      if (!explicit && (!token || field === "project" && (generic.test(token) ||
          /(?:当前|本|此|该|\b(?:current|this|our)\s+)$/iu.test(prefix)))) continue;
      size = token.length;
      value = /^\s/u.test(tail.slice(size)) || /[在于]$/u.test(prefix) ? token.replace(/的$/u, "") : token;
      // Check the whole identifier. Rejecting a suffix must not silently
      // select a shorter prefix from a different record.
      if (field !== "time" && field !== "until" && !identifier.test(value)) ambiguous = true;
    }
    // Keep the Chinese possessive particle for the boundary check.
    if (explicit && !valueBoundary(tail.slice(close ? size : value.length))) ambiguous = true;
    requireValue(field, value);
    consumed = input.length - tail.length + size;
    question = question.slice(0, match.index) + " ".repeat(consumed - match.index) + input.slice(consumed);
  }
  // An unqualified positive observation cannot answer a negative
  // question. Do this after masking explicit values, never inside them.
  if (inquiry && /\b(?:not|no|never|without|except|excluding)\b|n['’]t\b/iu.test(question)) ambiguous = true;
  question = question.replace(/在([\p{L}\p{N}\p{M}_+./-]+?)项目(?=[的上中里])/gu, (s, name: string) => {
    if (anonymous.test(name)) return s;
    requireValue("project", name);
    return " ";
  });
  question = question.replace(/在([^在，,。；;！？?\r\n]+?)(?:时(?!间|期|限|长)|的(?:条件|约束|前提)下)/gu,
    (s, clause: string) => {
      if (!clause.trim()) return s;
      requireValue("constraint", clause.trim());
      return " ";
    });
  question = question.replace(/(?<![a-z0-9_.-])\d{4}(?:年(?:\d{1,2}月(?:\d{1,2}日)?)?|[-/]\d{1,2}[-/]\d{1,2})(?:T[0-9:.+Z-]+|\s+\d{1,2}[:：][0-9:.+Z-]+)?/giu,
    date => { requireValue("time", date); return " "; });
  // An explicit platform outside the fact vocabulary still restricts the
  // question. Never collapse it into the unconstrained environment [{}].
  const environments = requestedEnvironments(question);
  // Look ahead so "support on <platform>" still visits the second marker.
  for (const match of question.matchAll(/(?:\bon\s+|\bsupports?\s+|支持\s*|在\s*)(?=([a-z][\w.+-]*)(?:\s|[上下面，。、？！?,!（）()]|$))/giu)) {
    const token = match[1]!;
    if (fieldReference("", token) || /^(?:the|this|that|our|project|commit|version|all|both|current)$/iu.test(token) ||
        architecture.test(token) || environments.some(e => e.platform?.toLowerCase() === token.toLowerCase())) continue;
    if (match[0].startsWith("在") && !/^\s*(?:上|下|是否|有|测|验证|实测|[?？]|$)/u.test(question.slice(match.index + match[0].length + token.length))) continue;
    ambiguous = true;
  }
  return {
    targets: requestedVersions(question), environments,
    labels: [...names], ambiguous, matches: (fact: Fact) => !ambiguous && tests.every(test => test(fact)),
  };
}

// Questions, unlike the statements handled by parseFact, can have a
// preamble and multiple targets. Keep each explicit component/version pair
// together. Never use a name from one row and a version from another.
function requestedVersions(question: string) {
  const targets: { subject?: string; version: string }[] = [];
  for (const { value, offset, length } of wikiTerms(question)) {
    if (!/^v?\d+(?:\.\d+)*$/u.test(value)) continue;
    const prefix = question.slice(0, offset);
    if (/^\d+$/u.test(value) && (/^\s*[年月日号]/u.test(question.slice(offset + length)) ||
        /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+$/iu.test(prefix))) continue;
    const token = /(?:^|[^\p{L}\p{N}_+.-])([\p{L}][\p{L}\p{N}_+.-]{0,63})\s+$/u.exec(prefix)?.[1];
    const inquiry = /^(?:能否|是否可以|可否)(?:认定|确认|判定|证明)/u;
    const subject = token?.replace(inquiry, "").replace(/^(?:请)?(?:核对|比较|对比|检查|验证|研究)(?=\p{L})/u, "") || undefined;
    if (!subject && !value.includes(".") && !value.startsWith("v")) continue;
    const suffix = /^-[a-z0-9-]+(?:\.[a-z0-9-]+)*/iu.exec(question.slice(offset + length))?.[0] ?? "";
    const version = value.replace(/^v/u, "") + suffix;
    // “Quartz 2.0 … 能否认定 2.0 …” restates the only named target.
    // Keep an unresolved version when there are competing components.
    if (!subject && token && inquiry.test(token) && targets.length === 1 &&
        targets[0]?.subject && targets[0].version === version) continue;
    targets.push({ subject, version });
  }
  return targets;
}

type Environment = { platform?: string; arch?: string };

// Keep adjacent platform/architecture labels together. An isolated
// architecture is a requirement too, not a license to change platforms.
function requestedEnvironments(question: string): Environment[] {
  const platforms = wikiTerms(question).flatMap(({ offset, length }) => {
    const text = question.slice(offset, offset + length);
    const platform = parseFact({ text, start: offset, end: offset + length }).platform;
    return platform ? [{ platform, start: offset, end: offset + length, arches: new Set<string>() }] : [];
  });
  const unmatched: Environment[] = [];
  for (const m of question.matchAll(new RegExp(architecture, "giu"))) {
    const arch = m[0].toLowerCase();
    const distance = (p: typeof platforms[number]) => Math.max(m.index - p.end, p.start - m.index - m[0].length);
    const closest = platforms.reduce<typeof platforms[number] | undefined>((best, p) =>
      !best || distance(p) < distance(best) ? p : best, undefined);
    if (closest) closest.arches.add(arch);
    else unmatched.push({ arch });
  }
  if (!platforms.length) return unmatched.length ? unmatched : [{}];
  return platforms.flatMap<Environment>(({ platform, arches }) => arches.size ?
    [...arches].map(arch => ({ platform, arch })) : [{ platform }]);
}

export function coversEnvironment(fact: Fact, { platform, arch }: Environment) {
  return (!platform || fact.platform?.toLowerCase() === platform.toLowerCase()) &&
    (!arch || architecture.exec(fact.record!.environment!)?.[0].toLowerCase() === arch);
}
