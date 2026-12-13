type Term = { value: string; offset: number; length: number };
const han = /\p{Script=Han}/u;
const pattern = /\p{Script=Han}+|[vV]?\d+(?:\.\d+)+|(?:(?!\p{Script=Han})[\p{L}\p{N}\p{M}])+/gu;

export function wikiTerms(text: string): Term[] {
  return Array.from(text.matchAll(pattern), match => ({
    value: match[0].normalize("NFC").toLowerCase(), offset: match.index, length: match[0].length,
  }));
}

// Encode complete units, including dots, so FTS never interprets user syntax.
// Overlapping Han bigrams form an ordered FTS phrase for continuous runs.
function units(value: string): string[] {
  const chars = [...value];
  const words = han.test(value) && chars.length > 1
    ? chars.slice(1).map((next, i) => chars[i]! + next) : [value];
  return words.map(word => "x" + Buffer.from(word).toString("hex") + "z");
}

export function indexedTerms(text: string) {
  return wikiTerms(text).flatMap(term => units(term.value)).join(" ");
}

export function wikiQuery(text: string) {
  const terms = new Set<string>();
  const tokens = new Set<string>();
  let truncated = false;
  for (const { value } of wikiTerms(text)) {
    if (value.length < 2 || terms.has(value)) continue;
    const parts = units(value);
    const added = parts.filter(part => !tokens.has(part));
    if (tokens.size + added.length > 64 || terms.size === 64) { truncated = true; break; }
    terms.add(value);
    for (const token of added) tokens.add(token);
  }
  const values = [...terms];
  return { values, truncated, match: values.map(value => '"' + units(value).join(" ") + '"').join(" OR ") };
}

export function occurrences(text: string, values: string[]): Term[] {
  const matches: Term[] = [];
  for (const term of wikiTerms(text)) {
    if (!han.test(term.value)) {
      if (values.includes(term.value)) matches.push(term);
      continue;
    }
    for (const value of values) {
      if (!han.test(value)) continue;
      for (let i = term.value.indexOf(value); i !== -1; i = term.value.indexOf(value, i + 1)) {
        matches.push({ value, offset: term.offset + i, length: value.length });
      }
    }
  }
  return matches.sort((a,b) => a.offset - b.offset);
}
