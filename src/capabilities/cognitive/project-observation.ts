import { validInstant } from "./research-scope.ts";
import type { Fact } from "./wiki-facts.ts";

// C3 establishes the identity, hash, exit status and source of a local
// record. Those fields alone cannot say whether a test actually ran.
// Accept an explicit scoped observation and, if present, only affirmative
// test-status lines. Keep other transcripts available for local review.
const passed = /^(?:(?:(?:tests?|suite|verification|validation|checks?)(?: result)?[:：]?\s+)?(?:ok|pass(?:ed)?|success(?:ful)?|succeeded)|(?:测试|验证|实测|复测|检查)(?:结果)?[:：]?\s*(?:已)?(?:通过|成功))[.。!！]*$/iu;

function completedObservation(fact: Fact) {
  const r = fact.record!;
  const assertion = r.claim!.trim();
  if (!assertion.startsWith(fact.subject) || !fact.version || !fact.platform) return false;
  const versioned = assertion.slice(fact.subject.length).trimStart().replace(/^v/iu, "");
  if (!versioned.startsWith(fact.version)) return false;
  const body = versioned.slice(fact.version.length).trim().replace(/[.。!！]+$/u, "");
  const sides = body.split(fact.platform);
  if (sides.length !== 2) return false;
  const left = sides[0]!.trim(), right = sides[1]!.trim();
  // An observed lack of platform support is different from no observation.
  const support = fact.polarity && (
    !right && /^(?:(?:(?:does not|doesn't|no longer|never) )?supports?|(?:版)?(?:不|未|不再)?支持)$/iu.test(left) ||
    /^(?:no)?$/iu.test(left) && /^support$/iu.test(right));
  const explicitTest = /^(?:在|于|on)?$/iu.test(left) && passed.test(right.replace(/^[上下]\s*/u, "")) ||
    !right && /\s+on$/iu.test(left) && passed.test(left.replace(/\s+on$/iu, ""));
  if (!support && !explicitTest) return false;
  const lines = r.result!.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  return lines.filter(line => line === assertion).length === 1 &&
    lines.every(line => line === assertion || passed.test(line));
}

export function observationGaps(fact: Fact, now: number): string[] {
  if (fact.origin !== "project_verified" || !fact.record) return [];
  const gaps: string[] = [];
  const time = fact.record.time!;
  if (!validInstant(time) || Date.parse(time) > now) gaps.push("record_time_invalid");
  if (!completedObservation(fact)) gaps.push("result_not_confirmed");
  return gaps;
}
