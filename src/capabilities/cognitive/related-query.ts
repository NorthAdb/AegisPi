// Keep control fields out of discovery. Limit evidence to words actually
// present in the authorized source, with exact English word boundaries.
export function relatedQuery(title: string, body: string, triage: Record<string, unknown>): string {
  const clean = (value: string) => value.replace(/https?:\/\/\S+/giu, " ").normalize("NFC");
  const words = (value: string) => clean(value).match(/\p{Script=Han}+|[0-9]+(?:\.[0-9]+)+|(?:(?!\p{Script=Han})[\p{L}\p{N}_])+/gu) ?? [];
  const text = clean(body);
  const tokens = new Set(words(text).map(word => word.toLowerCase()));
  const result = new Set(words(title));
  const points = Array.isArray(triage.takeaways) ? triage.takeaways : [];
  for (const point of points) {
    if (typeof point !== "string") continue;
    for (const word of words(point)) {
      if (tokens.has(word.toLowerCase()) || (/\p{Script=Han}/u.test(word) && text.includes(word))) result.add(word);
    }
  }
  return [...result].join(" ");
}
