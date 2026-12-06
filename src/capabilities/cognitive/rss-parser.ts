export const RSS_XML_BYTES = 512 * 1024;

export type FeedItem = { id: string; url: string; title: string; description: string; publishedAt: number | null };

function decodeXml(value: string): string {
  const entities: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  };
  return value.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{1,12});/gi, (entity, key: string) => {
    if (key[0] !== "#") return Object.hasOwn(entities, key) ? entities[key]! : entity;
    const code = key[1]?.toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "�";
  });
}

const fields = new Set(["title", "link", "guid", "id", "pubdate", "updated", "published", "date", "description", "summary", "content", "encoded"]);

export function parseRssFeed(xml: string, maxBytes = RSS_XML_BYTES): FeedItem[] {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || Buffer.byteLength(xml) > Math.min(maxBytes, RSS_XML_BYTES)) throw new Error("rss_size_exceeded");
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(xml)) throw new Error("rss_declaration_blocked");
  const stack: string[] = [];
  let root = "";
  let item: Map<string, string> | undefined;
  let itemDepth = 0;
  let field: { name: string; chunks: string[] } | undefined;
  const episodes: FeedItem[] = [];
  const local = (name: string) => name.slice(name.lastIndexOf(":") + 1).toLowerCase();
  const invalid = () => { throw new Error("rss_xml_invalid"); };

  function close() {
    if (item && stack.length === itemDepth + 1 && field) {
      if (!item.has(field.name)) item.set(field.name, field.chunks.join("").trim());
      field = undefined;
    }
    if (item && stack.length === itemDepth) {
      const id = item.get("id") || item.get("guid") || item.get("link") || "";
      const date = Date.parse(item.get("pubdate") || item.get("published") || item.get("updated") || item.get("date") || "");
      if (id) episodes.push({ id, url: item.get("link") || "", title: item.get("title") || "",
        description: item.get("encoded") || item.get("content") || item.get("description") || item.get("summary") || "",
        publishedAt: Number.isFinite(date) ? date : null });
      item = undefined;
    }
    stack.pop();
  }

  for (let cursor = 0; cursor < xml.length;) {
    if (xml[cursor] !== "<") {
      const next = xml.indexOf("<", cursor);
      const end = next < 0 ? xml.length : next;
      const value = xml.slice(cursor, end);
      if (!stack.length && value.trim()) invalid();
      field?.chunks.push(decodeXml(value));
      cursor = end;
      continue;
    }
    const section = xml.startsWith("<!--", cursor) ? ["<!--", "-->"] :
      xml.startsWith("<![CDATA[", cursor) ? ["<![CDATA[", "]]>"] :
      xml.startsWith("<?", cursor) ? ["<?", "?>"] : undefined;
    if (section) {
      const start = cursor + section[0]!.length;
      const end = xml.indexOf(section[1]!, start);
      if (end < 0) invalid();
      if (section[0] === "<![CDATA[") field?.chunks.push(xml.slice(start, end));
      cursor = end + section[1]!.length;
      continue;
    }
    let end = cursor + 1;
    let quote = "";
    for (; end < xml.length && end - cursor <= 8192; end++) {
      const char = xml[end]!;
      if (quote) { if (char === quote) quote = ""; }
      else if (char === '"' || char === "'") quote = char;
      else if (char === ">") break;
      else if (char === "<") invalid();
    }
    if (xml[end] !== ">" || quote) invalid();
    const tag = xml.slice(cursor + 1, end);
    cursor = end + 1;
    const match = /^(\/?)([\w:.-]{1,128})(?=\s|\/|$)/u.exec(tag);
    if (!match) throw new Error("rss_xml_invalid");
    const name = match[2]!;
    if (match[1]) {
      if (stack.at(-1) !== name || tag.slice(match[0].length).trim()) invalid();
      close();
      continue;
    }
    const empty = tag.endsWith("/");
    const attributes = new Map<string, string>();
    const tail = tag.slice(match[0].length, empty ? -1 : undefined);
    const attribute = /\s+([\w:.-]{1,128})\s*=\s*(?:"([^"]*)"|'([^']*)')/uy;
    let offset = 0;
    while (offset < tail.length) {
      attribute.lastIndex = offset;
      const attr = attribute.exec(tail);
      if (!attr) {
        if (tail.slice(offset).trim()) invalid();
        break;
      }
      if (attributes.has(attr[1]!)) invalid();
      attributes.set(attr[1]!, decodeXml(attr[2] ?? attr[3]!));
      offset = attribute.lastIndex;
    }
    const kind = local(name);
    if (!stack.length) {
      if (root || !["rss", "feed", "rdf"].includes(kind)) invalid();
      root = kind;
    }
    stack.push(name);
    if (stack.length > 48) invalid();
    if (!item && ((root === "feed" && kind === "entry" && stack.length === 2) ||
        (root === "rdf" && kind === "item" && stack.length === 2) ||
        (root === "rss" && kind === "item" && stack.length === 3 && local(stack[1]!) === "channel"))) {
      item = new Map();
      itemDepth = stack.length;
    } else if (item && stack.length === itemDepth + 1 && fields.has(kind)) {
      if (root === "feed" && kind === "link") {
        const href = attributes.get("href");
        if (href && (!attributes.has("rel") || attributes.get("rel") === "alternate") && !item.has("link")) item.set("link", href);
      } else field = { name: kind, chunks: [] };
    } else if (field) field.chunks.push(" ");
    if (empty) close();
  }
  if (!root || stack.length) invalid();
  return episodes;
}
