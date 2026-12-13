import { occurrences, wikiQuery } from "./wiki-terms.ts";
import { wikiWindow } from "./wiki-window.ts";

type RelatedPage = { title: string; excerpt: string };

// Select a single contiguous source span. Count distinct shared terms in
// a neighborhood so a repeated heading alone does not win over a close match.
export function bestOccurrence(body: string, values: string[]) {
  const hits = occurrences(body, values);
  const local = new Map<string, number>();
  let left = 0, right = 0, best = 0;
  let anchor: typeof hits[number] | undefined;
  for (const hit of hits) {
    while (right < hits.length && hits[right]!.offset <= hit.offset + 160) {
      const term = hits[right++]!.value;
      local.set(term, (local.get(term) ?? 0) + 1);
    }
    while (hits[left]!.offset < hit.offset - 160) {
      const term = hits[left++]!.value;
      const count = local.get(term)!;
      if (count === 1) local.delete(term);
      else local.set(term, count - 1);
    }
    if (local.size > best) {
      best = local.size;
      anchor = hit;
    }
  }
  return anchor;
}

export function archiveWindow(body: string, pages: RelatedPage[], related = "") {
  const text = [...pages.map(page => page.title), ...pages.map(page => page.excerpt)].join("\n");
  const terms = wikiQuery(related);
  // A short query may appear inside longer Han phrases on both sides.
  const shared = new Set(occurrences(text, terms.values).map(hit => hit.value));
  const query = wikiQuery([...shared, text].join("\n"));
  const anchor = bestOccurrence(body, query.values);
  // A title-only association may have no matching body term. Preserve a
  // bounded prefix for that case, and never claim full coverage when clipped.
  const offset = anchor?.offset ?? 0;
  const length = anchor?.length ?? (body.codePointAt(0)! > 0xffff ? 2 : 1);
  const fragment = wikiWindow(body, offset, length);
  return { ...fragment, basis: "archived_body" as const,
    coverage: { ...fragment.coverage, truncated: fragment.coverage.truncated || query.truncated || terms.truncated } };
}
