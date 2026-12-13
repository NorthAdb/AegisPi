import type { ResearchSnapshot } from "../../governance/research.ts";
import { locateWikiQuote } from "./wiki-anchors.ts";
import { bestOccurrence } from "./archive-window.ts";
import { UNTRUSTED_CAPTURE } from "./capture.ts";
import { occurrences, wikiQuery } from "./wiki-terms.ts";
import { wikiWindow } from "./wiki-window.ts";

export type ResearchAction =
  | { tool: "search"; query: string }
  | { tool: "locate"; index: number; quote?: string }
  | { tool: "web"; index: number };

// One bounded, labelled window is orientation for a model decision, not
// authority for an assertion. Keep the source byte span for audit.
export function excerptOf(s: ResearchSnapshot, offset = 0, length?: number) {
  const text = s.content;
  const width = length ?? (text.codePointAt(offset)! > 0xffff ? 2 : 1);
  const bytes = Math.max(1400, Buffer.byteLength(text.slice(offset, offset + width)));
  const window = wikiWindow(text, offset, width, { bytes });
  return {
    trust: UNTRUSTED_CAPTURE, excerpt: window.text.replace(/^\uFEFF/u, ""),
    span: window.span, excerptTruncated: window.coverage.truncated, coverage: s.coverage,
  };
}

export function locateResearchText(s: ResearchSnapshot, index: number, quote?: string) {
  const tool = "locate" as const;
  if (s.coverage === "truncated" || s.coverage === "unknown") return { tool, index, found: false, coverage: s.coverage };
  if (!quote) return { tool, index, found: true, ...excerptOf(s) };
  const location = locateWikiQuote(s, quote);
  if (location.status !== "located") return { tool, index, found: false, reason: location.status };
  return { tool, index, found: true, ...excerptOf(s, s.content.indexOf(quote), quote.length) };
}

export function searchResearchText(snapshots: ResearchSnapshot[], visible: Set<number>, query: string) {
  const terms = wikiQuery(query);
  const hits = snapshots.flatMap((s, index) => {
    if (!visible.has(index) || s.coverage === "truncated" || s.coverage === "unknown") return [];
    const at = bestOccurrence(s.content, terms.values);
    if (!at) return [];
    const window = excerptOf(s, at.offset, at.length);
    const termsCovered = new Set(occurrences(window.excerpt, terms.values).map(hit => hit.value)).size;
    return [{ index, termsCovered, ...window }];
  });
  hits.sort((a, b) => b.termsCovered - a.termsCovered || a.index - b.index);
  return { tool: "search" as const, found: hits.length > 0, hits: hits.slice(0, 5),
    truncated: terms.truncated || hits.length > 5 };
}
