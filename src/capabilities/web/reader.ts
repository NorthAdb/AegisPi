import { sha256Hex } from "../../governance/canonical.ts";
import { quarantinedReasons, scanMemoryText, type ScannerControlClass } from "../../governance/scanner.ts";
import { parseWebUrl, readWebResponse, WebReadError, type WebHttpFixture } from "./http.ts";

const htmlEntities: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–",
  mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (matched, id: string) => {
    if (!id.startsWith("#")) return Object.hasOwn(htmlEntities, id) ? htmlEntities[id]! : matched;
    const hex = id[1]?.toLowerCase() === "x";
    const code = Number.parseInt(id.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "�";
  });
}

export function cleanWebText(html: string, preferArticle = false, structured = false): { title: string; text: string } {
  const skipped = new Set(["script", "style", "noscript", "iframe", "object", "embed", "template"]);
  if (preferArticle) for (const name of ["nav", "footer", "aside"]) skipped.add(name);
  const blocks = new Set(["article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption", "h1", "h2",
    "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "p", "pre", "section", "table", "td", "th", "tr"]);
  const text: string[] = [];
  const title: string[] = [];
  const article: string[] = [];
  const main: string[] = [];
  let articles = 0;
  let mains = 0;
  let start = 0;
  let hidden: string | null = null;
  let inTitle = false;
  const append = (value: string) => {
    if (inTitle) title.push(value);
    else {
      text.push(value);
      if (articles) article.push(value);
      if (mains) main.push(value);
    }
  };
  for (const tag of html.matchAll(/<!--[\s\S]*?(?:-->|$)|<\/?([a-z][\w:-]*)\b[^<>]*>|<![^<>]*>/gi)) {
    const name = tag[1]?.toLowerCase() ?? "";
    const closing = tag[0].startsWith("</");
    if (!hidden) append(html.slice(start, tag.index));
    start = tag.index + tag[0].length;
    if (hidden) {
      if (hidden === name && closing) hidden = null;
    } else if (!closing && skipped.has(name) && name !== "embed") {
      hidden = name;
    } else if (name === "title") {
      inTitle = !closing;
    } else if (blocks.has(name) && !inTitle) {
      append(structured ? "\n" : " ");
      if (name === "article") articles = Math.max(0, articles + (closing ? -1 : 1));
      if (name === "main") mains = Math.max(0, mains + (closing ? -1 : 1));
    }
  }
  if (!hidden) append(html.slice(start));
  const normalize = (value: string) => structured
    ? decodeEntities(value).replace(/\r\n?/gu, "\n").replace(/[ \t]+\n/gu, "\n").replace(/\n{3,}/gu, "\n\n").trim()
    : decodeEntities(value).replace(/\s+/gu, " ").trim();
  const preferred = preferArticle && (normalize(article.join("")) || normalize(main.join("")));
  return { title: normalize(title.join("")), text: preferred || normalize(text.join("")) };
}

export function clipWebText(value: string, limit: number): string {
  const bytes = Buffer.from(value);
  if (bytes.length <= limit) return value;
  return new TextDecoder().decode(bytes.subarray(0, limit), { stream: true });
}

export function scanWebText(...values: string[]): ScannerControlClass[] {
  const reasons = new Set<ScannerControlClass>();
  for (const value of values) {
    if (value.length > 8_000) reasons.add("capacity_overflow");
    for (let i = 0; i < value.length; i += 32_000) {
      for (const reason of quarantinedReasons(scanMemoryText(value.slice(i, i + 32_512), { capacityChars: 32_512 }))) {
        reasons.add(reason);
      }
    }
  }
  return [...reasons];
}

export async function fetchWebPage(rawUrl: string, opts: {
  signal?: AbortSignal; fixture?: WebHttpFixture; guard?: (value: string) => void;
  maxTextBytes?: 65536; preferArticle?: boolean; fullTextDigest?: boolean; document?: (url: string, html: string, title: string, text: string) => void;
} = {}) {
  const page = await readWebResponse(parseWebUrl(rawUrl), {
    signal: opts.signal, fixture: opts.fixture, maxRedirects: 3,
    documentTimeout: !!opts.document && new URL(rawUrl).origin === "https://github.com",
    checkUrl: (url) => opts.guard?.(url.href),
  });
  opts.guard?.(page.body);
  const { title, text } = ["text/html", "application/xhtml+xml", "application/xml", "text/xml"].includes(page.contentType)
    ? cleanWebText(page.body, opts.preferArticle) : { title: "", text: page.body.replace(/\s+/gu, " ").trim() };
  opts.guard?.(title + "\n" + text);
  if (!page.truncated && page.contentType === "text/html") opts.document?.(page.url, page.body, title, cleanWebText(page.body, opts.preferArticle, true).text);
  const shortened = clipWebText(text, opts.maxTextBytes === 65536 ? 65536 : 16 * 1024);
  const warnings = scanWebText(page.url, page.body, title + "\n" + text);
  const hint = page.status === 401 || page.status === 403
    ? `目标站点拒绝直接抓取或需要登录（HTTP ${page.status}），建议由用户直接粘贴正文或截图。`
    : page.status === 429
      ? "目标站点触发了频率限制（HTTP 429），请稍后重试或由用户直接提供内容。"
      : undefined;
  return {
    url: page.url, status: page.status, contentType: page.contentType, title: clipWebText(title, 512),
    truncated: page.truncated || shortened !== text, text: shortened,
    contentDigest: opts.fullTextDigest && !page.truncated ? sha256Hex(text.normalize("NFC")) : undefined,
    trust: "untrusted_external_web_data",
    ...(hint ? { hint } : {}),
    ...(warnings.length ? { injectionWarning: warnings } : {}),
  };
}

export function rejectWebSecret(value: string, secrets: readonly string[]) {
  if (secrets.some((secret) => secret && (value.includes(secret) || value.includes(encodeURIComponent(secret)) ||
      value.includes(Buffer.from(secret).toString("base64"))))) throw new WebReadError("web_sensitive_data_blocked");
}
