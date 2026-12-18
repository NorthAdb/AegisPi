import { requirements } from "../../governance/watch-version.ts";
import { observationGaps } from "./project-observation.ts";
import type { DatabaseSync } from "node:sqlite";
import type { CognitiveOwner } from "../../governance/cognitive-store.ts";
import type { WatchBasis, WatchRule } from "../../governance/watch.ts";
import type { WikiClaim, WikiEvidence } from "../../governance/wiki-revisions.ts";
import type { researchClaims } from "./research-claims.ts";
import { architecture, requestedScope, validInstant } from "./research-scope.ts";
import { readWikiAnchor } from "./wiki-anchors.ts";
import { factsOf, parseFact } from "./wiki-facts.ts";
import { wikiRecordOrigins } from "./wiki-provenance.ts";

type Premise = Omit<WatchBasis, "state" | "fingerprint" | "versionId">;
type Report = ReturnType<typeof researchClaims>;
const words = (...fields: unknown[]) => fields.filter(Boolean).join(" ");
const string = (value: unknown) => typeof value === "string" && value.trim() ? value : null;

// This is a selector, not a general inference about whether the old decision
// is right. A rule can narrow a premise whose platform was unspecified. It
// cannot drop a stated platform, architecture or version from the identity.
export function matchesPremise(basis: WatchBasis, rule: WatchRule) {
  return basis.state !== "missing" && basis.state !== "edited" && basis.subject === rule.subject &&
    (!basis.scope || basis.scope === rule.scope);
}

// A C3 quotation may be valid yet too broad for automatic checks. Preserve
// an explicit architecture. Decline a composite environment, an unresolved
// precondition or unparsed trailing restrictions instead of widening it.
function externalScope(claim: WikiClaim, quote: string, platform: string | null) {
  const offset = quote.startsWith(claim.subject + " ") ? claim.subject.length : 0;
  const statement = quote.slice(offset);
  if (claim.appliesTo.preconditions || requestedScope(statement).environments.length !== 1) return;
  const arch = architecture.exec(statement)?.[0] ?? null;
  const text = (quote.slice(0, offset) + statement.replace(architecture, "")).replace(/ +([。.])$/u, "$1").trim();
  const fact = parseFact({ text, start: 0, end: text.length });
  if (fact.platform !== platform || fact.condition) return;
  if (platform || arch) {
    const measured = fact.quantity && text.replace(/[。.]$/u, "").endsWith(fact.quantity);
    if (!fact.polarity && !measured) return;
  }
  return { arch };
}

// Caller has checked the publication and local read authority. A C3 assertion
// can cite both versions: the first anchor is the statement it asserts, not
// the comparison partner. Never derive scope from the second assertion.
export function approvedPremises(db: DatabaseSync, owner: CognitiveOwner, target: string, data: WikiEvidence) {
  const previous = data.snapshots.find(s => s.basis === "wiki_file");
  const records = previous ? factsOf(previous, wikiRecordOrigins(db, owner, target, previous)) : [];
  function premise(claim: WikiClaim): Premise | undefined {
    const check = claim.assessment as { location?: string; support?: string };
    const first = claim.anchors[0];
    if (!first || claim.origin === "unclassified" || check.location !== "located" ||
        check.support !== "supported" || claim.gaps.some(g => g !== "review_due")) return;
    const quotes: string[] = [];
    for (const anchor of claim.anchors) {
      const frozen = data.snapshots.find(s => s.versionId === anchor.versionId);
      if (!frozen || frozen.coverage === "truncated" || frozen.coverage === "unknown") return;
      const quote = readWikiAnchor(frozen, anchor);
      if (!quote) return;
      quotes.push(quote);
    }
    const source = data.snapshots.find(s => s.versionId === first.versionId);
    if (claim.origin === "external_claim" && source?.coverage === "extracted" && source.basis === "archived_body" &&
        quotes.length === 1 && quotes[0] === claim.text) {
      const heading = source.content.split("\n",1)[0]!.split(" - ",1)[0]!.trim();
      const limit = /^(?:(?:Lightweight \p{Extended_Pictographic} - )?The [\w./-]+ preset is under [\d.]+[A-Za-z]+\.)$/iu;
      if (/^[\p{L}][\p{L}\d.-]*(?: v?\d+(?:\.\d+)*)?$/u.test(heading) &&
          (requirements(heading, claim.text)?.scope === "" || limit.test(claim.text)))
        return { text: claim.text, reason: null, condition: null, subject: heading, scope: "",
          quotes, anchors: claim.anchors, checkedAt: claim.checkedAt, reviewAt: null };
    }
    if (!claim.subject) return;
    const version = string(claim.appliesTo.version);
    const platform = string(claim.appliesTo.platform);
    let reason: string | null = null, reviewAt: number | null = null, arch: string | null = null;
    if (claim.origin === "external_claim") {
      const scope = externalScope(claim, quotes[0]!, platform);
      if (scope) arch = scope.arch;
      else {
        // Keep the entire alternative, never silently choose the first OS.
        const pair = /命令需要 ((?:macOS|Linux|Windows) 或 (?:macOS|Linux|Windows))。$/u.exec(quotes[0]!);
        if (!pair || !version || !quotes[0]!.startsWith(claim.subject + " " + version + " ") ||
            !/^的运行环境要求包括 [\w.]+ [\d.]+\+，其中 [\w -]+命令需要 /u.test(quotes[0]!.slice(claim.subject.length + version.length + 2))) return;
        arch = pair[1]!.slice((platform ?? "").length).trim();
      }
    } else if (claim.origin === "personal_judgment" || claim.origin === "project_verified") {
      // Re-open the original structured fact, including local provenance.
      // An approved page or line in an externally supplied document is not
      // enough to turn a quotation into a decision or a project test.
      if (!previous || previous.versionId !== first.versionId) return;
      const match = records.find(f => f.origin === claim.origin && f.subject === claim.subject &&
        f.record?.claim === claim.text && f.unit.text === quotes[0] &&
        Buffer.byteLength(previous.content.slice(0, f.unit.start)) === first.startByte);
      const r = match?.record;
      if (!match || !r || observationGaps(match, claim.checkedAt).length) return;
      if (claim.origin === "personal_judgment") {
        if (!r.reviewAt || !validInstant(r.reviewAt)) return;
        reason = r.reason!;
        reviewAt = Date.parse(r.reviewAt);
      } else {
        arch = architecture.exec(r.environment!)?.[0] ?? null;
      }
    }
    return { text: claim.text, reason, condition: string(claim.appliesTo.preconditions),
      subject: words(claim.subject, version), scope: words(platform, arch),
      quotes, anchors: claim.anchors, checkedAt: claim.checkedAt, reviewAt };
  }
  return data.claims.flatMap(claim => {
    const decision = premise(claim);
    return decision ? [{ claimId: claim.claimId, decision }] : [];
  });
}

export function researchPremise(question: string, report: Report, gapIndex: number, checkedAt: number): Premise | undefined {
  const step = report.nextChecks[gapIndex];
  if (!Number.isSafeInteger(gapIndex) || gapIndex < 0 || !step || !report.gaps.length) return;
  const request = requestedScope(question);
  if (request.ambiguous) return;
  const pending = step.startsWith("待复验：");
  const requested = request.targets.flatMap(t => !t.subject ? [] : request.environments.map(env =>
    ({ subject: words(t.subject, t.version), scope: words(env.platform, env.arch, ...request.labels) })));
  let selected: (typeof requested)[number] | undefined;
  if (pending) {
    selected = requested.find(p => step === "待复验：" + words(p.subject, p.scope));
    // A platform-specific pending statement may be more precise than
    // the question, but cannot silently discard an explicit qualification.
    if (!selected && !request.labels.length) {
      for (const c of report.claims) {
        if (c.origin !== "external_claim" || !c.subject || !c.appliesTo.version ||
            c.gaps.length || c.assessment.support !== "supported") continue;
        const subject = words(c.subject, c.appliesTo.version);
        const scope = words(c.appliesTo.platform, c.appliesTo.condition);
        if (step !== "待复验：" + words(subject, scope)) continue;
        if (requested.length && !requested.some(p => p.subject === subject && (!p.scope || p.scope === scope))) continue;
        selected = { subject, scope };
      }
    }
  } else if (requested.length === 1 && (step.startsWith("请在目标项目") || step.startsWith("补齐缺失原文"))) {
    selected = requested[0];
  }
  if (!selected) return;
  const { subject, scope } = selected;
  // The report may be entirely gaps. Keep it that way. In particular, do
  // not manufacture an original quote from the question or suggested test.
  const related = report.claims.filter(c => c.origin === "external_claim" && !c.gaps.length &&
    c.assessment.support === "supported" && words(c.subject, c.appliesTo.version) === subject &&
    words(c.appliesTo.platform, c.appliesTo.condition) === scope);
  return { text: step, reason: question, subject, scope, condition: scope || null, checkedAt, reviewAt: null,
    anchors: related.flatMap(c => c.anchors), quotes: related.flatMap(c => c.quotes) };
}
