import { observationGaps } from "./project-observation.ts";
import { sha256Hex } from "../../governance/canonical.ts";
import type { WikiAnchor, WikiClaim, WikiSnapshot } from "../../governance/wiki-revisions.ts";
import { anchorOf, compileMaterial, locateWikiQuote, type WikiDraftInput } from "./wiki-anchors.ts";
import { compareFacts, factsOf, parseFact, qualifies, sameStatement, sentences,
  type Fact, type Relation } from "./wiki-facts.ts";

export { compileMaterial, locateWikiQuote, readWikiAnchor, type WikiDraftInput } from "./wiki-anchors.ts";

type Location = "located" | "missing" | "stale" | "ambiguous";
type Support = "supported" | "unknown" | "needs_review" | "refuted";
type Assessment = { location: Location; relation: Relation | null; support: Support;
  applicability: "current" | "historical" | "needs_recheck"; by: "deterministic";
  originalRecord?: Omit<WikiAnchor, "contentSha256"> };

function anchors(snapshot: WikiSnapshot, fact: Fact) {
  const units = fact.context ? [fact.unit, fact.context] : [fact.unit];
  return units.map(unit => anchorOf(snapshot, unit.start, unit.end));
}

function claim(text: string, fact: Fact, cites: WikiAnchor[], assessment: Assessment, gaps: string[], order: number): WikiClaim {
  return {
    claimId: sha256Hex(JSON.stringify([order, text, cites])), text, subject: fact.subject,
    appliesTo: { version: fact.version, platform: fact.platform, project: fact.record?.project ?? null,
      time: fact.record?.time ?? null, preconditions: fact.record?.constraint ?? fact.condition, quantity: fact.quantity },
    origin: fact.origin, anchors: cites, assessment, gaps, checkedAt: Date.now(),
  };
}

function historical(snapshot: WikiSnapshot, fact: Fact, order: number) {
  const expired = fact.record?.reviewAt && Date.parse(fact.record.reviewAt) <= Date.now();
  const gaps = [...fact.gaps];
  if (expired) gaps.push("review_due");
  if (fact.origin === "unclassified" && !gaps.length) gaps.push("provenance_missing");
  const cites = anchors(snapshot, fact);
  const original = fact.original ?? cites[0]!;
  return claim(fact.record?.claim ?? fact.unit.text, fact, cites, {
    ...(fact.record ? { originalRecord: { sourceId: original.sourceId, versionId: original.versionId,
      basis: original.basis, startByte: original.startByte, endByte: original.endByte } } : {}),
    location: "located", relation: null, support: fact.origin === "unclassified" ? "unknown" : "supported",
    applicability: expired ? "needs_recheck" : "historical", by: "deterministic",
  }, gaps, order);
}

function normalize(value: string) {
  return value.toLowerCase().split(/[^\p{L}\p{N}_+-]+/u).filter(Boolean);
}

function headingOf(markdown: string) {
  return /^\uFEFF?#[ \t]+([^\r\n]+)/mu.exec(markdown)?.[1]?.trim() ?? "";
}

function matchesHeading(heading: string, selected: Fact[]) {
  const named = selected.filter(fact => fact.subject);
  if (!named.length) return selected.some(({ unit }) => unit.text === heading ||
    unit.text.startsWith(heading + " ") || unit.text.startsWith(heading + "。"));
  return named.every(({ subject, version }) => heading === subject ||
    version && (heading === subject + " " + version || heading === subject + " v" + version));
}

// Heading, blockquote and fence text cannot prove a fact, but may qualify
// one. Inspect the gaps *between* selected source spans, including the tail.
function omittedQualifier(text: string, selected: Fact[], source = true) {
  const spans = selected.flatMap(fact => fact.context ? [fact.context, fact.unit] : [fact.unit]);
  let at = 0;
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    if (span.start > at && qualifies(text.slice(at, span.start))) return true;
    at = Math.max(at, span.end);
  }
  if (qualifies(text.slice(at))) return true;
  if (!source) return false;
  // A physical line is not proof of a sentence boundary. Require coverage
  // of every other substantive line around a scoped fact, even when a
  // continuation uses no words in our condition vocabulary. A privacy-only
  // header and a matching subject heading are not additional assertions.
  const header = /^\uFEFF?---\r?\n(?:(?:x-aegispi-)?(?:sensitivity|local-only):[ \t]*(?:normal|private|true|false)\r?\n)+---\r?\n/u.exec(text);
  const start = header?.[0].length ?? 0;
  const plain = selected.every(row => !row.subject && !row.quantity && !row.platform && !row.condition);
  // A selected sentence does not cover the rest of its physical line.
  // Treat standalone identifier labels and repeated padding as non-prose.
  // Any other unquoted text on that line may narrow or correct the claim.
  const substantive = (fragment: string) => fragment.split(/\s+/u).some(token => {
    const word = token.replace(/[.。]$/u, "");
    return /[\p{L}\p{N}]/u.test(word) && !/^[A-Z]+(?:_[A-Z]+)+$/u.test(word) &&
      !/^(\p{L})\1{15,}$/u.test(word);
  });
  for (const line of text.matchAll(/[^\r\n\u2028\u2029]+/gu)) {
    const value = line[0].trim();
    if (!value || line.index < start) continue;
    const end = line.index + line[0].length;
    let cursor = line.index;
    for (const span of spans) {
      if (span.end <= cursor || span.start >= end) continue;
      if (substantive(text.slice(cursor, span.start))) return true;
      cursor = span.end;
    }
    if (cursor > line.index) {
      if (substantive(text.slice(cursor, end))) return true;
      continue;
    }
    const heading = /^#{1,6}[ \t]+(.+)$/u.exec(value);
    if (heading && matchesHeading(heading[1]!, selected)) continue;
    // Separate complete, unscoped observations with a repeated explicit
    // subject can still be selected individually. Never infer a qualifier
    // for a versioned assertion from a neighboring, unquoted line.
    const name = /^(\p{Lu}[\p{L}_-]+) [^:;!?。]+[.]$/u.exec(value)?.[1];
    if (plain && name && selected.every(row => row.unit.text.startsWith(name + " ") &&
        row.unit.text.endsWith("."))) continue;
    return true;
  }
  return false;
}

function omittedOldCondition(page: WikiSnapshot, fact: Fact, old: Fact[]) {
  // A structured local record binds its own environment and conditions.
  // An independent, explicitly scoped statement elsewhere in the retained
  // page is not an exception to this statement (e.g. another version).
  if (fact.record) return false;
  const independent = old.filter(row => row === fact || row.record ||
    row.subject && row.version && row.platform && row.polarity &&
    (row.subject !== fact.subject || row.version !== fact.version || row.platform !== fact.platform));
  return omittedQualifier(page.content, independent, false);
}

function counterpart(fact: Fact, old: Fact[], heading: string) {
  // Never select the target via a model relationship. Here we only pair
  // facts *inside* the already authorized, host-selected snapshot.
  if (!fact.subject) {
    const tokens = normalize(fact.unit.text);
    const linked = normalize(heading).some(term => term.length >= 2 && tokens.includes(term));
    return linked && old.length === 1 && !old[0]!.subject ? old : [];
  }
  const matches = old.filter(row => row.subject === fact.subject);
  if (!matches.length && old.length === 1 && old[0]!.subject) return old;
  const same = matches.filter(row => row.version === fact.version && row.platform === fact.platform);
  if (same.length) return same;
  const nearby = matches.filter(row => row.platform && row.platform === fact.platform);
  return nearby.length ? nearby : matches;
}

function render(input: WikiDraftInput, heading: string, lines: string[]) {
  const { source, previous } = input;
  const digest = sha256Hex(JSON.stringify([source.sourceId, source.versionId, source.basis, source.contentSha256]));
  const id = "src-" + digest.slice(0, 24);
  const ref = "[^" + id + "]";
  if (previous?.content.includes(ref)) return null;
  const resource = "urn:aegispi:source:" + digest;
  const beginning = previous ? previous.content + (previous.content.endsWith("\n") ? "" : "\n") :
    "---\ntype: concept\nsources:\n  - id: " + id + "\n    resource: " + resource + "\n---\n# " + heading + "\n";
  return beginning + lines.map(text => text + ref).join("\n") + "\n\n" + ref +
    (input.pasted && source.coverage === "complete" && ["text", "batch_paste"].includes(source.kind)
      ? ": 手动粘贴，未作项目验证。" : ": 外部声明，未作项目验证。") + resource + "\n";
}

// The only generative freedom is selecting complete statements and a
// closed, versioned platform-support grammar. A missing premise is never
// inferred from a title, a summary, retrieval score or the model relation.
export function verifyWikiDraft(input: WikiDraftInput, content: string) {
  const { source, previous, quote } = input;
  const gaps = new Set<string>();
  const claims: WikiClaim[] = [];
  let relation: Relation | null = previous ? "unclear" : null;
  const result = (rendered = content) => ({ approved: !gaps.size, content: rendered, claims,
    gaps: [...gaps], relation: relation as Relation | null });
  try {
    const material = compileMaterial(input);
    for (const item of [material.source, material.previous]) {
      if (item && (item.truncated || item.coverage === "unknown" || item.coverage === "truncated")) gaps.add("coverage_incomplete");
    }
  } catch {
    gaps.add("source_stale");
    return result();
  }
  if (!content.trim() || content.length > 24_000 || Buffer.from(content).toString() !== content) {
    gaps.add("draft_unavailable");
    return result();
  }
  const current = factsOf(source);
  const old = previous ? factsOf(previous, input.recordOrigins).map((fact): Fact => {
    const gaps = observationGaps(fact, Date.now());
    return gaps.length ? { ...fact, origin: "unclassified", gaps: [...fact.gaps, ...gaps] } : fact;
  }) : [];
  if (old.some(row => row.gaps.includes("record_origin_unverified"))) gaps.add("record_origin_unverified");
  const heading = previous ? headingOf(previous.content) : headingOf(content);
  const raw = previous && content.startsWith(previous.content) ? content.slice(previous.content.length) : content;
  if (previous && (!content.startsWith(previous.content) ||
    (!previous.content.endsWith("\n") && !/^\r?\n/u.test(raw)))) gaps.add("unrelated_change");
  if (!previous && (!heading || !/^# [^\r\n]{1,150}\r?\n/u.test(raw) ||
      !/^[\p{L}\p{M}\p{N} _+.-]+$/u.test(heading) || !source.content.includes(heading))) gaps.add("heading_unbound");
  const quoteMatch = quote === undefined ? null : locateWikiQuote(source, quote);
  if (quoteMatch && quoteMatch.status !== "located") gaps.add("quote_" + quoteMatch.status);
  const additions = sentences(previous ? raw : raw.replace(/^# [^\r\n]+\r?\n/u, ""));
  if (!additions.length || additions.length > 32 || old.length > 128 || current.length > 2048) {
    gaps.add("claim_count_out_of_range");
    return result();
  }
  const factsSeen = new Set<Fact>();
  const relations = new Set<Relation>();
  function pair(fact: Fact) {
    const choices = counterpart(fact, old, heading);
    const other = choices.length === 1 ? choices[0] : undefined;
    let rel: Relation = other ? compareFacts(fact, other) : "unclear";
    if (previous && other && (rel === "supports" || rel === "contradicts") &&
        (omittedOldCondition(previous, other, old) || omittedQualifier(source.content, [fact]))) rel = "unclear";
    return { other, rel, choices };
  }

  // A malformed rewrite may still be useful as read-only evidence. Compute
  // the relation from the two original statements, not from that rewrite.
  const linked = quote ? current.filter(row => row.unit.text.includes(quote)) : [];
  if (previous && linked.length === 1 && quoteMatch?.status === "located") {
    const original = linked[0]!;
    const match = pair(original);
    if (match.other) {
      relation = match.rel;
    }
  }
  for (const unit of additions) {
    const problems: string[] = [];
    const draft = parseFact(unit);
    if (/^(?:#|---|>|~{3}|\x60{3}|\[\^|project-test:|personal-decision:)/u.test(unit.text) ||
        /[\u0000-\u001f]|\[\^|!\[|<[^>]*>/u.test(unit.text)) problems.push("non_statement");
    if (/(?:[;；]|\b(?:but also|and|or)\b|而且|并且|同时|或者)/iu.test(unit.text)) problems.push("compound_claim");
    if (/(?:\b(?:we (?:verified|tested)|project[_ ]verified|verified (?:locally|in our project)|our tests? passed)\b|本项目(?:验证通过|实测)|已验证|实测通过)/iu.test(unit.text)) {
      problems.push("unverified_promotion");
    }
    const found = current.filter(row => row.unit.text === unit.text || sameStatement(draft, row));
    const hit = found.length === 1 ? found[0] : undefined;
    const location: Location = found.length > 1 ? "ambiguous" : hit ? "located" : "missing";
    const cites: WikiAnchor[] = [];
    let rel: Relation | null = previous ? "unclear" : null;
    let support: Support = "supported";
    if (!hit) {
      problems.push("claim_" + location);
      support = "unknown";
      const contrary = current.filter(row => compareFacts(row, draft) === "contradicts");
      if (contrary.length === 1) {
        cites.push(...anchors(source, contrary[0]!));
        support = "refuted";
      }
    } else {
      if (factsSeen.has(hit)) problems.push("repeated_addition");
      factsSeen.add(hit);
      cites.push(...anchors(source, hit));
      problems.push(...hit.gaps);
      if (hit.context && !draft.subject) problems.push("dropped_scope");
      if (!hit.version && (hit.polarity || hit.quantity || /\bsupport(?:s|ed)?\b|支持/iu.test(unit.text))) {
        problems.push("missing_version");
      }
      if (/\b(?:only|always|all platforms|every|exclusively|all versions)\b|唯一|只支持|所有平台|任意版本/iu.test(unit.text)) {
        problems.push("additional_evidence_required");
      }
      if (previous) {
        const { other, rel: compared, choices } = pair(hit);
        rel = compared;
        if (!other) problems.push(choices.length ? "old_ambiguous" : "old_missing");
        else {
          cites.push(...anchors(previous, other));
          if (compared === "unclear") problems.push("unclear_scope");
          if (compared === "unrelated") problems.push("unrelated_subject");
          if (compared === "repeats") problems.push("already_recorded");
        }
        if (rel !== "unclear") relations.add(rel);
      }
    }
    if (problems.length && support === "supported") support = "needs_review";
    claims.push(claim(unit.text, hit ?? { ...draft, origin: "unclassified" }, cites, {
      location, relation: rel, support, applicability: problems.length ? "needs_recheck" : "current", by: "deterministic",
    }, problems, claims.length));
    for (const problem of problems) gaps.add(problem);
  }
  if (relations.size === 1) relation = [...relations][0]!;
  if (relations.size > 1) relation = "unclear";
  if (quote && ![...factsSeen].some(fact => fact.unit.text.includes(quote) || fact.context?.text.includes(quote))) {
    gaps.add("quote_not_used");
  }
  if (!previous && !matchesHeading(heading, [...factsSeen])) gaps.add("heading_mismatch");
  // Check the *entire* archived input, including the tail. A qualifier
  // outside the cited sentence must not disappear in a short paraphrase.
  if (omittedQualifier(source.content, [...factsSeen])) {
    gaps.add("qualifier_omitted");
    for (const row of claims) {
      const check = row.assessment as Assessment;
      if (check.support !== "supported") continue;
      check.support = "needs_review";
      check.applicability = "needs_recheck";
      row.gaps.push("qualifier_omitted");
    }
  }
  if (previous) {
    for (const row of old) {
      claims.push(historical(previous, row, claims.length));
    }
    if (quoteMatch?.status === "located" && linked.length === 1 && !factsSeen.has(linked[0]!)) {
      const value = linked[0]!;
      const cites = anchors(source, value);
      const { other, rel } = pair(value);
      if (other) cites.push(...anchors(previous, other));
      claims.push(claim(value.unit.text, value, cites, {
        location: "located", relation: rel, support: "needs_review", applicability: "needs_recheck", by: "deterministic",
      }, ["quote_not_used"], claims.length));
    }
  }
  if (gaps.size) return result();
  const rendered = render(input, heading, additions.map(unit => unit.text));
  if (!rendered || rendered.length > 24_000) {
    gaps.add(rendered ? "rendered_too_large" : "source_already_cited");
    return result();
  }
  return result(rendered);
}

// Source cards quote archived text only. An update appends an attributed
// excerpt to a matching card, without revising the old claims or their scope.
export function sourceCard(input: WikiDraftInput, title?: string) {
  const { source, previous } = input;
  const noteHeading = source.content.split(/\r?\n/u, 1)[0]!;
  const titledNote = input.pasted && ["text", "batch_paste"].includes(source.kind) && (noteHeading === input.title || input.title.startsWith(noteHeading + " ")) &&
    /^[\p{L}\p{N} _+.-]{2,40}$/u.test(noteHeading) && !qualifies(noteHeading) &&
    /^\r?\n/u.test(source.content.slice(noteHeading.length));
  if (!["complete", "extracted"].includes(source.coverage) ||
      !["url", "text", "batch_paste"].includes(source.kind) ||
      (input.pasted && source.content.length > 3200) ||
      /project-test:|personal-decision:/iu.test(source.content)) return;
  // A note is admissible only as a complete sequence of attributed quotations.
  // Never detach a qualification or sort exceptions away from their antecedents.
  const noteRows = input.pasted ? sentences(source.content)
    .filter(unit => !(titledNote && unit.start === 0)).map(unit => parseFact(unit)) : undefined;
  const eligible = (noteRows ?? factsOf(source)).filter(fact => {
    const text = fact.unit.text;
    // Check markup on a projection only. Keep the archived quote and its
    // offsets intact. Neither a version comparison nor a quoted package
    // extra can open an HTML tag, a Markdown link or a Wiki link here.
    const prose = input.pasted ? text : text
      .replace(/>=(?=\s*\d)/gu, "")
      .replace(/\b(uv add|pip install) "([\w.-]+)\[[\w.,-]+\]"/gu, '$1 "$2"');
    return (input.pasted || !/实测|已验证|验证通过|本项目|\b(?:verified|tested|our tests?|project_verified)\b/iu.test(text)) &&
      !/^(?:read|see|visit|view|check out|learn more|click|follow|join|sponsor)\b|^copyright\b|^license\b|^star history\b|^Star 趋势|contributing guide|sponsored|sign up|advertis|observability (?:and [a-z]+ )?platform|(?:documentation|guide) is available|^explore\b|we.ve (?:built|created|released)|推广|赞助/iu.test(text) &&
      !fact.record && !fact.context && text.length >= (input.pasted ? 4 : 14) && text.length <= 420 &&
      /^[\p{L}\p{N}][^\r\n<>\x60[\]{}|\\]*[.!?。！？]$/u.test(prose) &&
      !/https?:|[#*_]{2}/iu.test(text) &&
      source.content.indexOf(text) === source.content.lastIndexOf(text);
  });
  // Never truncate a paragraph at the quota or silently drop a correction.
  // Only separately delimited web paragraphs can stand on their own.
  const rows: Fact[] = [];
  if (input.pasted) {
    const selected = titledNote
      ? [...eligible, parseFact({ text: noteHeading, start: 0, end: noteHeading.length })] : eligible;
    if (noteRows?.length !== eligible.length || eligible.length > 8 || omittedQualifier(source.content, selected)) return;
    rows.push(...eligible);
  } else {
    if (/有误|更正|勘误|撤回|\b(?:correction|erratum|retracted|confined to)\b/iu.test(source.content)) return;
    const byText = new Map(eligible.map(fact => [fact.unit.text, fact]));
    const blocks = source.content.split(/\r?\n[ \t]*\r?\n/u);
    // Triage may rank complete archived paragraphs, never supply their text.
    const hints = new Set((input.takeaways ?? []).flatMap(t => t.match(/\d+(?:\.\d+)+|(?:pip install|uv add|npm install) [\w.-]+/giu) ?? []));
    const priority = (s: string) => [...hints].some(hint => s.includes(hint)) ? 4 : /(?:需要|requires?) .{0,48}\d+\.\d+|预览版|暂不支持|仅支持|preset is under|(?:pip|npm) install|uv add|runtime|minimum|最低|>=\s*\d|\d+\.\d+\+|\w+\.v\d/iu.test(s) ? 3 :
      /运行环境|依赖|限制|requires?|dependencies|runtime|framework|validation/iu.test(s) ? 2 : 0;
    const prerequisite = /\bmust have [\w.-]+ .{0,80}\d+\.\d+|\binstall with (?:uv add|pip install|npm install)\b/iu;
    // A complete standalone prerequisite may sit next to navigation or a numbered step.
    for (const fact of eligible) {
      if (rows.length === 4) break;
      if ((prerequisite.test(fact.unit.text) || /^(?:需要 [\w.-]+ [\d.]+\+|[\w.-]+ 预览版需|install using |(?:pip install|uv add|npm install) |[\w.-]+ requires? [\w.-]+ [\d.]+)/iu.test(fact.unit.text)) &&
          !/例外|除非|更正|\b(?:except|unless|however)\b/iu.test(source.content.slice(fact.unit.end, fact.unit.end + 90))) rows.push(fact);
    }
    for (const block of blocks.sort((a, b) => priority(b) - priority(a))) {
      const paragraph = sentences(block).filter(unit => !/^\d+\.$/u.test(unit.text)).map(unit => byText.get(unit.text));
      if (!paragraph.every((row): row is Fact => !!row)) continue;
      const additions = paragraph.filter(row => !rows.includes(row));
      if (rows.length + additions.length <= 8) rows.push(...additions);
    }
    // A short exception can fail the prose filter or fall beyond the quota.
    // Never publish the preceding sentence in isolation in that case.
    const chosen = new Set(rows.map(row => row.unit.start));
    for (const row of rows) {
      const following = sentences(source.content.slice(row.unit.end), row.unit.end)[0];
      if (following && !chosen.has(following.start) &&
          /^(?:仅|只在|例外|除非|但|不支持|only\b|except\b|unless\b|however\b|but\b|not\b)/iu.test(following.text)) return;
    }
  }
  rows.sort((a, b) => a.unit.start - b.unit.start);
  if (!rows.length) return;
  const first = rows[0]!.unit.text;
  const label = source.content.split(/\r?\n/u, 1)[0]?.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+.]+$/gu, "");
  const subject = /^[\p{L}\p{N}][\p{L}\p{N}_+-]*(?: v?\d+(?:\.\d+)+)?/u.exec(first)?.[0] ?? "";
  // Metadata only nominates a name. Require a complete token in the
  // archived body and retain the spelling found there, including case.
  const candidate = !input.pasted && source.kind === "url" && input.canonicalUrl?.match(
    /^https:\/\/(?:github|gitlab)\.com\/[\w.-]+\/([\w.-]{2,64})(?=\/|[?#]|$)/iu)?.[1];
  const repository = candidate ? source.content.match(/[\p{L}\p{N}_+-]+(?:\.[\p{L}\p{N}_+-]+)*/gu)
    ?.find(word => word.toLowerCase() === candidate.toLowerCase()) : undefined;
  const heading = title ?? (titledNote ? noteHeading : undefined) ?? repository ?? (label && /^[\p{L}\p{N} _+.-]{2,40}$/u.test(label) ? label : subject.slice(0, 40));
  if (/^(?:a|an|the)$/iu.test(heading) || /实测|已验证|验证通过|本项目|\b(?:verified|tested|our tests?|project_verified)\b/iu.test(heading)) return;
  if (!/^[\p{L}\p{M}\p{N} _+.-]{1,80}$/u.test(heading) || !source.content.includes(heading)) return;
  if (previous) {
    if (input.pasted || previous.coverage !== "complete" || headingOf(previous.content) !== heading ||
        source.content.split(/\r?\n/u, 1)[0] !== heading ||
        !previous.content.includes("资料摘录，未作项目验证。") ||
        /project-test:|personal-decision:|\x60{3}|~{3}/iu.test(previous.content)) return;
    const prior = new Set(Array.from(previous.content.matchAll(/^> (.+)\[\^src-[a-f0-9]{24}\]\r?$/gmu), m => m[1]));
    if (!prior.size || rows.every(row => prior.has(row.unit.text))) return;
    // Keep a whole paragraph when an exception or a premise changes.
    const additions = source.content.split(/\r?\n[ \t]*\r?\n/u).filter(block =>
      rows.some(row => !prior.has(row.unit.text) && block.includes(row.unit.text)));
    for (let i = rows.length - 1; i >= 0; i--) {
      if (!additions.some(block => block.includes(rows[i]!.unit.text))) rows.splice(i, 1);
    }
  }
  if (input.quote !== undefined && (!previous || locateWikiQuote(source, input.quote).status !== "located" ||
      !rows.some(row => row.unit.text.includes(input.quote!)))) return;
  const claims = rows.map((row, i) => claim(row.unit.text, { ...row, origin: "external_claim" },
    anchors(source, row), { location: "located", relation: null, support: "supported",
      applicability: "needs_recheck", by: "deterministic" }, [], i));
  const condition = (text: string) => /最低|minimum|>=\s*\d|需要|依赖|预览|限制|不支持|requires?|dependencies|only|under \d|must have|install|uv add|\d+\.\d+\+/iu.test(text);
  if (!input.pasted) claims.sort((a, b) => Number(condition(a.text)) - Number(condition(b.text)));
  let section = "";
  const content = render(input, heading, claims.map((c, i) => {
    const next = !input.pasted && condition(c.text) ? "运行条件与限制" : "要点";
    const header = section === next ? "" : "## " + next + "\n\n";
    section = next;
    return (i ? "\n" : "") + header + "> " + c.text;
  }));
  if (!content) return;
  if (previous) {
    const appended = previous.content + "\n\n## 新增资料摘录\n\n未作项目验证。请对照旧资料核对版本与例外，原判断保留。\n\n" +
      content.slice(previous.content.length).trimStart().replace(/^## /gmu, "### ");
    if (appended.length > 24_000) return;
    return { approved: true, content: appended, claims, gaps: [] as string[], relation: "unclear" as const, heading };
  }
  return { approved: true, content: content.replace("# " + heading + "\n",
    "# " + heading + "\n\n资料摘录，未作项目验证。请结合原文核对适用范围和例外。\n\n"),
    claims, gaps: [] as string[], relation: null, heading };
}
