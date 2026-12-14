import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../../governance/canonical.ts";
import type { CognitiveOwner } from "../../governance/cognitive-store.ts";
import type { ResearchSnapshot } from "../../governance/research.ts";
import type { WikiClaim } from "../../governance/wiki-revisions.ts";
import { anchorOf, readWikiAnchor } from "./wiki-anchors.ts";
import { compareFacts, factsOf, parseFact, qualifies, type Fact, type Relation } from "./wiki-facts.ts";
import { architecture, coversEnvironment, requestedScope, validInstant } from "./research-scope.ts";
import { wikiRecordOrigins } from "./wiki-provenance.ts";

type Support = "supported" | "unknown" | "needs_review" | "refuted";
type ResearchClaim = WikiClaim & {
  quotes: string[];
  assessment: { location: "located"; support: Support; applicability: "historical" | "needs_recheck"; by: "deterministic" };
};
type Row = { claim: ResearchClaim; fact: Fact };
type Difference = { left: string; right: string; relation: Relation };

const amendment = /更正|纠正|勘误|修正|并非|例外|仅限|\b(?:correction|erratum|instead|except|however|only)\b/iu;
const withdrawal = /撤回|撤销|作废|不成立|已失效|\b(?:withdrawn|retracted|revoked|rescinded|obsolete|withdrawal|retraction)\b/iu;
const recordFields = ["project", "environment", "commit", "command", "inputSha256", "time"];
const missing = "缺少覆盖待查范围的可核对项目实测。保留原提醒，不把公告、旧版本或个人判断当成本次验证。";
const verify = "请在目标项目和环境中复验，补齐版本、平台、提交、输入指纹、命令、时间、退出码和结果。本次研究未执行项目命令。";

// An architecture suffix narrows a documented assertion; it cannot become
// an assertion about the entire platform. Preserve the full original unit.
function scoped(f: Fact): Fact {
  if (f.record || f.gaps.length) return f;
  const line = f.unit.text;
  const suffix = /\s+(\w+)(?=[。.!！]*$)/u.exec(line);
  const parsed = suffix && architecture.test(suffix[1]!) && !f.polarity
    ? parseFact({ ...f.unit, text: line.slice(0, suffix.index) }, f.context) : f;
  const origin = parsed.polarity && /公告|文档|声明|\b(?:announcement|documentation|bulletin)\b/iu.test(line)
    ? "external_claim" : f.origin;
  return { ...parsed, origin, unit: f.unit, condition: parsed === f ? f.condition : suffix![1]! };
}

// Markdown navigation, block quotes and fenced examples are never proof,
// but they can narrow or withdraw a statement in the surrounding prose.
function caveatsOf(snapshot: ResearchSnapshot, facts: Fact[]) {
  const caveats: Fact[] = [];
  let previous: Fact | undefined;
  for (const f of facts) {
    if (f.record) { previous = undefined; continue; }
    if (withdrawal.test(f.unit.text)) {
      // A singular back-reference limits the withdrawal to the preceding
      // assertion. An unscoped notice must still flag all possible matches.
      const refersBack = /^(?:this (?:claim|statement|announcement)|上述(?:公告|声明|说法)|前述声明)/iu.test(f.unit.text);
      caveats.push(!f.subject && refersBack && previous?.polarity
        ? { ...f, subject: previous.subject, version: previous.version } : f);
    } else if (amendment.test(f.unit.text) || !f.polarity && qualifies(f.unit.text)) caveats.push(f);
    previous = f;
  }
  const cited = facts.flatMap(f => f.context ? [f.context, f.unit] : [f.unit]).sort((a, b) => a.start - b.start);
  let at = 0;
  function inspect(end: number) {
    if (end <= at) return;
    const gap = snapshot.content.slice(at, end);
    const text = gap.trim();
    if (text && (qualifies(text) || withdrawal.test(text))) {
      const start = at + gap.length - gap.trimStart().length;
      caveats.push(parseFact({ text, start, end: start + text.length }));
    }
  }
  for (const span of cited) {
    inspect(span.start);
    at = Math.max(at, span.end);
  }
  inspect(snapshot.content.length);
  return caveats;
}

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

function rowOf(snapshot: ResearchSnapshot, fact: Fact, caveats: Fact[], now: number): Row {
  const { record, unit } = fact;
  const units = [unit, ...(fact.context ? [fact.context] : [])];
  const gaps = [...fact.gaps];
  // Quoting the first sentence alone may lose a same-line correction.
  // Include the caveat as a separate byte span, even across a newline.
  if (!record) {
    for (const other of caveats) {
      if (other.unit === unit || other.record) continue;
      if (fact.subject && other.subject && (fact.subject !== other.subject || fact.version !== other.version)) continue;
      units.push(other.unit);
    }
    if (amendment.test(unit.text) || withdrawal.test(unit.text) ||
        units.length > (fact.context ? 2 : 1)) gaps.push("qualifier_needs_review");
    if (fact.origin === "unclassified" && !gaps.length) gaps.push("provenance_missing");
  }
  if (record && fact.origin === "project_verified") {
    if (!validInstant(record.time!) || Date.parse(record.time!) > now) gaps.push("record_time_invalid");
    if (!completedObservation(fact)) gaps.push("result_not_confirmed");
    if (gaps.length) gaps.push("qualifier_needs_review");
  }
  const anchors = units.map(u => anchorOf(snapshot, u.start, u.end));
  const quotes = anchors.map((anchor, i) => {
    const text = readWikiAnchor(snapshot, anchor);
    if (!text || text !== units[i]!.text) throw new Error("research_evidence_blocked");
    return text;
  });
  const expired = Boolean(record?.reviewAt && Date.parse(record.reviewAt) <= now);
  if (expired) gaps.push("review_due");
  const unsupported = fact.origin === "unclassified" || !record && !(fact.subject && fact.version && fact.platform && fact.polarity);
  const support: Support = gaps.includes("qualifier_needs_review") ? "needs_review" : unsupported ? "unknown" : "supported";
  const claim: ResearchClaim = {
    claimId: sha256Hex(JSON.stringify(anchors)), subject: fact.subject, text: record?.claim ?? unit.text, anchors, quotes,
    origin: record && gaps.includes("qualifier_needs_review") ? "unclassified" : fact.origin, gaps, checkedAt: now,
    assessment: { location: "located", support, applicability: gaps.length ? "needs_recheck" : "historical", by: "deterministic" },
    appliesTo: {
      actor: record?.actor ?? null, reason: record?.reason ?? null, reviewAt: record?.reviewAt ?? null,
      version: fact.version, platform: fact.platform, condition: record?.constraint ?? fact.condition,
      quantity: gaps.includes("qualifier_needs_review") ? null : fact.quantity, polarity: fact.polarity,
      project: record?.project ?? null, environment: record?.environment ?? null, time: record?.time ?? null,
      commit: record?.commit ?? null, inputSha256: record?.inputSha256 ?? null, command: record?.command ?? null,
      exitCode: record?.exitCode ?? null, resultSha256: record?.resultSha256 ?? null,
    },
  };
  // Preserve a correction with its proposition when a caller renders just
  // the claim text. Do not restate a corrected number as the current value.
  if (gaps.includes("qualifier_needs_review")) {
    claim.text = [...units].sort((a, b) => a.start - b.start).map(u => u.text).join("\n");
    claim.appliesTo.polarity = null;
    claim.appliesTo.condition = claim.text;
  }
  return { claim, fact };
}

function relation(a: Row, b: Row): Relation {
  const x = a.fact, y = b.fact;
  if (!x.subject || !y.subject || x.subject !== y.subject) return "unrelated";
  if (x.origin === "personal_judgment" || y.origin === "personal_judgment") return "unclear";
  if (x.origin !== y.origin || x.record && y.record && recordFields.some(key => x.record![key] !== y.record![key])) {
    return "different_scope";
  }
  if (a.claim.gaps.length || b.claim.gaps.length) return "unclear";
  // The record's own scope is additional to conditions in its quoted
  // assertion. Unequal free text does not prove disjointness or overlap.
  const cx = x.record?.constraint, cy = y.record?.constraint;
  if (cx !== cy || cx !== undefined && (typeof cx !== "string" || !cx.trim())) return "unclear";
  return compareFacts(x, y);
}

// No model-generated summary, search snippet or prior report enters this
// function. A conclusion must be reproducible solely from frozen evidence.
export function researchClaims(db: DatabaseSync, owner: CognitiveOwner, snapshots: ResearchSnapshot[],
  question: string, unchecked: string[], now: number) {
  const rows: Row[] = [];
  const differences: Difference[] = [];
  const gaps = new Set<string>();
  const nextChecks = new Set<string>();
  const checked: { kind: ResearchSnapshot["source"]["kind"]; id: string; versionId: string; coverage: ResearchSnapshot["coverage"] }[] = [];
  if (unchecked.length) gaps.add("仍有未读取或无法取得的授权来源。");
  for (const snapshot of snapshots) {
    if (snapshot.coverage === "truncated" || snapshot.coverage === "unknown") {
      gaps.add("原文截断或覆盖不明，不以局部文字作结论。");
      unchecked.push(snapshot.source.id);
      continue;
    }
    const origins = snapshot.source.kind === "wiki" ? wikiRecordOrigins(db, owner, snapshot.source.id, snapshot) : undefined;
    const facts = factsOf(snapshot, origins).map(scoped);
    const caveats = caveatsOf(snapshot, facts);
    if (!facts.length) gaps.add("原文中没有可独立定位的陈述。");
    // Never drop a suffix or an inconvenient adjacent counterexample to
    // meet a display limit. Over-limit material remains explicitly unchecked.
    if (facts.length + rows.length > 48 || caveats.length > 6 ||
        [...facts, ...caveats].some(f => Buffer.byteLength(f.unit.text) > 8192)) {
      unchecked.push(snapshot.source.id);
      gaps.add("原文超出逐条核对范围，请缩小材料范围后复查。");
      continue;
    }
    checked.push({ kind: snapshot.source.kind, id: snapshot.source.id, versionId: snapshot.versionId, coverage: snapshot.coverage });
    for (const fact of facts) {
      const row = rowOf(snapshot, fact, caveats, now);
      if (row.claim.gaps.some(gap => gap === "incomplete_record" || gap === "record_origin_unverified")) {
        gaps.add("本地记录字段不全或原始出处不可核验。");
      }
      if (row.claim.gaps.includes("record_time_invalid")) gaps.add("实测日期无效或晚于本次核验时间，请核对原始运行记录。");
      else if (row.claim.gaps.includes("result_not_confirmed")) gaps.add("记录未能证明测试已执行并取得所述结果，请核对完整输出。");
      else if (row.claim.gaps.includes("qualifier_needs_review")) gaps.add("含更正或限制条件，请连同完整引文核对。");
      if (row.claim.gaps.includes("review_due")) gaps.add("个人决定已到复查时间。");
      rows.push(row);
    }
  }
  for (let i = 0; i < rows.length; i++) {
    const left = rows[i]!;
    for (const right of rows.slice(i + 1)) {
      const rel = relation(left, right);
      if (rel === "unrelated") continue;
      differences.push({ left: left.claim.claimId, right: right.claim.claimId, relation: rel });
      if (rel !== "contradicts") continue;
      for (const side of [left, right]) {
        side.claim.assessment.support = "needs_review";
        side.claim.assessment.applicability = "needs_recheck";
      }
      gaps.add("同一范围存在相反证据，请同时核对双方原文。");
    }
  }
  const measured = rows.filter(r => r.fact.origin === "project_verified" && r.claim.assessment.support === "supported");
  const requested = requestedScope(question);
  // Project, commit, build conditions, version and environment must be
  // satisfied on the same row. Keep other rows visible as historical facts.
  const scopedMeasurements = measured.filter(({ fact }) => requested.matches(fact));
  const { targets, environments, labels } = requested;
  if (requested.ambiguous) {
    gaps.add("部分限定条件不明确，不能确认实测覆盖了提问范围。");
    nextChecks.add("请写明项目、提交或条件；含空格的值用引号，时刻请注明时区。");
  }
  let uncovered = !targets.length || requested.ambiguous;
  for (const { subject, version } of targets) {
    for (const env of environments) {
      if (subject && scopedMeasurements.some(({ fact }) => fact.subject === subject && fact.version === version &&
          coversEnvironment(fact, env))) continue;
      uncovered = true;
      nextChecks.add("待复验：" + [subject, version, env.platform, env.arch, ...labels].filter(Boolean).join(" "));
    }
  }
  const announcements = rows.filter(({ fact }) => fact.origin === "external_claim" && fact.subject && fact.version &&
    (!targets.length || targets.some(t => t.subject === fact.subject && t.version === fact.version)));
  const pending = announcements.filter(({ fact }) => !scopedMeasurements.some(({ fact: m }) => {
    const arch = architecture.exec(fact.unit.text)?.[0].toLowerCase();
    return fact.subject === m.subject && fact.version === m.version && fact.platform === m.platform &&
      fact.polarity && fact.polarity === m.polarity && coversEnvironment(m, { arch });
  }));
  if (uncovered || pending.length) {
    gaps.add(missing);
    for (const { fact } of pending) nextChecks.add("待复验：" + [fact.subject, fact.version, fact.platform, fact.condition].filter(Boolean).join(" "));
    nextChecks.add(verify);
  }
  if (measured.length) nextChecks.add("项目记录只适用于所列提交、输入、版本和环境；换平台或条件须重新验证。");
  if (unchecked.length) nextChecks.add("补齐缺失原文或明确授权范围后，再发起新修订。");
  if (!rows.length) gaps.add("当前没有可用结论，不能据此推断不支持。");
  return { checked, unchecked: [...new Set(unchecked)], claims: rows.map(r => r.claim), differences,
    gaps: [...gaps], nextChecks: [...nextChecks] };
}
