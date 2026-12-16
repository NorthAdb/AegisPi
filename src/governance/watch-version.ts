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

export function minimumVersion(rule: WatchRule, quote: string) {
  const requirement = /^(?:.{1,80}(?:命令|command)\s*)?(?:需要|requires?)\s+(.+?)[。.]?$/iu.exec(quote);
  if (!requirement || rule.unit !== "版") return;
  const terms = requirement[1]!.split(/\s+(?:和|与|and)\s+|、/iu);
  let value: string | undefined;
  let scoped = !rule.scope;
  for (const term of terms) {
    if (rule.scope && term.toLowerCase() === rule.scope.toLowerCase()) { scoped = true; continue; }
    const pair = /^([\w.-]+)\s+(?:>=\s*)?((?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){1,2})(\+)?(?:（[\w. ]+ LTS）)?$/iu.exec(term);
    if (!pair || !pair[3] && !term.includes(">=")) return;
    if (pair[1]!.toLowerCase() === rule.metric.toLowerCase()) {
      if (value && value !== pair[2]) return;
      value = pair[2];
    }
  }
  return scoped ? value : undefined;
}
