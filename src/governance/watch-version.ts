import type { WatchRule } from "./watch.ts";

// Compare the documented minimum runtime versions, never floating point values.
export function versionMeets(rule: WatchRule, value: string) {
  const left = value.split(".").map(Number), right = String(rule.threshold).split(".").map(Number);
  let order = 0;
  for (let i = 0; i < Math.max(left.length, right.length) && !order; i++) {
    order = (left[i] ?? 0) - (right[i] ?? 0);
  }
  return { gte: order >= 0, gt: order > 0, eq: order === 0, lt: order < 0, lte: order <= 0 }[rule.operator];
}

const version = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){1,2}$/u;
type Floor = { metric: string; value: string };

// Parse the complete statement once for both the observation and receipt checks.
// Neither an upper bound nor one arm of a compatibility range is a floor.
export function requirements(subject: string, quote: string) {
  const text = quote.trim().replace(/[。.]$/u, "");
  const named = /^(?:minimum ([\w.-]+) version|([\w.-]+)\s*最低版本)\s*[:：]\s*([\d.]+)$/iu.exec(text);
  if (named && version.test(named[3]!)) {
    return { scope: "", floors: [{ metric: named[1] ?? named[2]!, value: named[3]! }] };
  }
  const prefix = text.toLowerCase().startsWith(subject.toLowerCase() + " ") ? text.slice(subject.length).trim() : text;
  const required = /^(?:([\w.-]+(?: [\w.-]+){0,4})\s*(?:命令| command)\s*)?(?:需要|requires?)\s+(.+)$/iu.exec(prefix);
  if (!required && !/^[\w.-]+\s*>=/u.test(text)) return;
  const floors: Floor[] = [];
  let scope = "";
  for (const term of (required?.[2] ?? text).split(/\s+(?:和|与|and)\s+|、/iu)) {
    const pair = /^([\w.-]+)(?:\s*(>=)\s*|\s+)([\d.]+)(\+| or (?:later|higher|newer)|\s*及以上)?(?:（[\w. ]+ LTS）)?$/iu.exec(term);
    if (!pair) {
      if (!required || scope || !/^(?:macOS|Linux|Windows)(?: (?:或|or) (?:macOS|Linux|Windows))?$/iu.test(term)) return;
      scope = term;
      continue;
    }
    if (!version.test(pair[3]!) || Boolean(pair[2]) === Boolean(pair[4])) return;
    floors.push({ metric: pair[1]!, value: pair[3]! });
  }
  if (!floors.length || required?.[1] && !scope) return;
  return { scope, floors };
}

export function minimumVersion(rule: WatchRule, quote: string) {
  const parsed = requirements(rule.documentSubject ?? rule.subject, quote);
  if (rule.unit !== "版" || !parsed || parsed.scope.toLowerCase() !== rule.scope.toLowerCase()) return;
  const values = new Set(parsed.floors.filter(f => f.metric.toLowerCase() === rule.metric.toLowerCase()).map(f => f.value));
  if (values.size === 1) return [...values][0];
}
