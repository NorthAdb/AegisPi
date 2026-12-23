
export function memorySimilarityTerms(body: string): Set<string> {
  const terms = new Set<string>();
  const input = body.normalize("NFKC").toLowerCase().slice(0, 3000);
  for (const match of input.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+|[a-z0-9]+/gu)) {
    if (/^[a-z0-9]/.test(match[0])) terms.add(match[0]);
    else {
      const chars = [...match[0]];
      for (let i = 0; i + 1 < chars.length; i++) {
        terms.add(chars[i]! + chars[i + 1]!);
        if (i + 2 < chars.length) terms.add(chars[i]! + chars[i + 1]! + chars[i + 2]!);
      }
    }
  }
  return terms;
}

const stop = new Set(("the and what which when how who can is this that you for are me about project " +
  "这个 那个 这些 那些 项目 资料 问题 有关 相关 之前 以前 现在 需要 还有 是否 什么 怎么 怎样 如何 为什么 " +
  "哪些 哪个 哪里 时候 一下 帮忙 看看 请问 帮我 告诉 我们 咱们 上次 有什么 有没有 怎么样").split(" "));
const words = new Intl.Segmenter("zh", { granularity: "word" });
const han = /\p{Script=Han}/u;
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().trim();

// Chinese text and identifier separators (go.mod, go-kit) may touch an ASCII word.
function containsTerm(text: string, term: string) {
  if (!term) return false;
  const left = /^[a-z0-9]/.test(term), right = /[a-z0-9]$/.test(term);
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) {
    if (left && /[a-z0-9]/.test(text.charAt(i - 1))) continue;
    if (right && /[a-z0-9]/.test(text.charAt(i + term.length))) continue;
    return true;
  }
  return false;
}

export function memoryQuery(raw: string) {
  const query = normalize(raw.slice(0, 1000));
  const terms = new Set<string>();
  const fragments = new Set<string>();
  for (const { segment, isWordLike } of words.segment(query)) {
    if (!isWordLike || segment.length < 2 || stop.has(segment)) continue;
    terms.add(segment);
    if (han.test(segment)) {
      for (const term of memorySimilarityTerms(segment)) if (!stop.has(term)) fragments.add(term);
    }
    if (terms.size >= 24) break;
  }
  // Segmenter can split a two-character query into two discarded singletons.
  if (!terms.size && /^\p{Script=Han}{2}$/u.test(query) && !stop.has(query)) terms.add(query);
  return {
    terms: [...terms],
    chinese: han.test(query),
    score(title: string, body: string, fts: boolean) {
      const label = normalize(title), text = normalize(body);
      if (label === query) return 10000;
      if (query.length >= 2 && (containsTerm(label, query) || containsTerm(text, query))) return 5000;
      let score = 0;
      for (const term of terms) {
        const weight = han.test(term) ? 2 : 5;
        if (containsTerm(label, term)) score += weight * 3;
        else if (containsTerm(text, term)) score += weight;
      }
      let partial = 0;
      for (const term of fragments) if (containsTerm(label, term) || containsTerm(text, term)) partial++;
      return score || partial >= 2 || fts ? score + partial + Number(fts) : 0;
    },
  };
}
