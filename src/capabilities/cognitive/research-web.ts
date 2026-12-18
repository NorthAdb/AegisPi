import { randomUUID } from "node:crypto";
import { sha256Hex } from "../../governance/canonical.ts";
import type { ResearchSnapshot } from "../../governance/research.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { classifyVaultPrivacy } from "../../governance/vault-privacy.ts";
import { parseWebUrl, readWebResponse, WebReadError, type WebHttpFixture } from "../web/http.ts";
import { documentScan } from "../web/document.ts";
import { cleanWebText } from "../web/reader.ts";
import { canonicalCaptureUrl } from "./capture.ts";

const blocked = (): never => { throw new Error("research_evidence_blocked"); };

// A user grants one concrete GET, not the host, a prefix, a redirect, or
// a model-provided URL. Never retain or silently strip sensitive parameters.
export function researchUrl(raw: string, guard: (value: string) => void) {
  try {
    const url = parseWebUrl(raw);
    if (raw.includes("#") || new URL(canonicalCaptureUrl(raw)).searchParams.size !== url.searchParams.size ||
        [...url.searchParams.keys()].some(key => /auth|secret|credential|session|token|signature|password|(?:^|[-_])(?:key|sig)(?:$|[-_])/iu.test(key))) {
      return blocked();
    }
    for (const text of [raw, url.href, decodeURIComponent(url.href)]) {
      guard(text);
      if (!scanMemoryText(text).clean) return blocked();
    }
    return url.href;
  } catch { return blocked(); }
}

export async function readResearchPage(approved: string, options: {
  signal: AbortSignal; fixture?: WebHttpFixture; guard: (value: string) => void;
  check: () => void; now: () => number;
  // Optional local structural check. Never transmit or persist the markup.
  standardWatch?: boolean;
  observeHtml?: (html: string) => void;
}): Promise<ResearchSnapshot | null> {
  const { guard, signal, fixture, check } = options;
  if (researchUrl(approved, guard) !== approved) return blocked();
  check();
  const link = new URL(approved);
  const article = options.standardWatch && link.origin === "https://github.com" && /^\/[^/]+\/[^/]+\/blob\//u.test(link.pathname);
  let response: Awaited<ReturnType<typeof readWebResponse>>;
  try {
    response = await readWebResponse(parseWebUrl(approved), {
      signal, fixture, documentTimeout: article, maxBodyBytes: 1024 * 1024, maxRedirects: 0, beforeRequest: check,
      checkUrl(url) {
        if (url.href !== approved) blocked();
        check();
      },
    });
  } catch (error) {
    signal.throwIfAborted();
    check();
    // Inaccessible pages are gaps. No URL, response text or error is
    // reflected into a prompt; failed validation is not permission to retry.
    if (options.standardWatch && error instanceof WebReadError && ["web_timeout", "web_redirect_blocked"].includes(error.message)) throw error;
    if (error instanceof WebReadError) return null;
    return blocked();
  }
  signal.throwIfAborted();
  check();
  if (response.url !== approved) return blocked();
  if (article && response.status !== 200) throw new Error("watch_http_error");
  if (response.status !== 200 || !response.body.trim()) return null;
  const html = response.contentType === "text/html" || response.contentType === "application/xhtml+xml";
  if (!html && !["text/plain", "text/markdown"].includes(response.contentType)) return null;
  if (article && response.contentType === "text/html") {
    if (response.truncated || response.body.match(/<article\b/giu)?.length !== 1 ||
        !/<\/article>/iu.test(response.body)) throw new Error("watch_document_incomplete");
    guard(response.body);
    const extracted = cleanWebText(response.body, true, true);
    const doc = documentScan(approved, response.body, extracted.title, extracted.text);
    if (doc.warnings.length) throw new Error("watch_document_unsafe");
    if (Buffer.byteLength(doc.body) > 65536) throw new Error("watch_document_incomplete");
    options.observeHtml?.(response.body.match(/<article\b[^>]*>[\s\S]*?<\/article>/iu)![0]
      .replace(/<code>([\w.-]+\/[\w.-]+)<\/code>/gu, "$1"));
    response = { ...response, body: doc.body };
  }
  guard(response.body);
  if (response.body.includes("\uFFFD") || classifyVaultPrivacy(response.body) !== "normal") return blocked();
  const ordinaryHtml = html && !article;
  if (ordinaryHtml && /<meta\b[^>]*http-equiv\s*=\s*["']?refresh\b/iu.test(response.body)) {
    if (options.standardWatch) throw new Error("web_redirect_blocked");
    return null;
  }
  // Discard executable markup. An instruction hidden in a comment or an
  // attribute must still fail even if extraction would remove it.
  let document = response.body;
  if (ordinaryHtml) {
    // A standalone installer example is never evidence. Do not allow
    // arbitrary arguments, hosts, surrounding commands or prose.
    document = document.replace(/<pre\b[^<>]*>[\s\S]*?<\/pre>/giu, block =>
      ["curl https://install.duckdb.org | bash", "curl -fsSL https://biomejs.dev/install | bash"].includes(cleanWebText(block).text) &&
      !/<!--|<(?!\/?(?:pre|code|span)\b)/iu.test(block) ? "<pre>[已移除安装命令]</pre>" : block);
    const markup = document.replace(/ data-code="curl -fsSL https:\/\/biomejs\.dev\/install \| bash"/gu, "")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, " ")
      .replace(/<!--([\s\S]*?)-->/gu, " $1 ")
      .replace(/(<path\b[^<>]*?\s)d="[\d., +\-MmLlHhVvCcSsQqTtAaZzEe]+"/gu, "$1")
      .replace(/<\/(?:pre|p|div|li|section)>/giu, tag => tag + "\n");
    if (!scanMemoryText(markup, { capacityChars: 256 * 1024 }).clean) return blocked();
  }
  const extracted = ordinaryHtml ? cleanWebText(document, /<(?:article|main)\b/iu.test(document)).text : document;
  const bytes = Buffer.from(extracted);
  const cut = bytes.length > 65536;
  const content = cut ? new TextDecoder().decode(bytes.subarray(0, 65536), { stream: true }) : extracted;
  guard(content);
  if (content.includes("\uFFFD") || !scanMemoryText(content, { capacityChars: 64 * 1024 }).clean ||
      classifyVaultPrivacy(content) !== "normal") return blocked();
  if (!content.trim()) return null;
  if (ordinaryHtml && !response.truncated && !cut) options.observeHtml?.(document);
  const sourceId = randomUUID(), versionId = randomUUID(), contentSha256 = sha256Hex(content);
  // Hash only the frozen extracted bytes. A fresh remote read is never
  // evidence for a prior answer, and a cut response proves no conclusion.
  return {
    source: { kind: "web", id: approved, sourceId, versionId, contentSha256 },
    sourceId, versionId, contentSha256, content, capturedAt: options.now(),
    kind: "web", basis: "archived_body", parents: [], restriction: "normal",
    coverage: response.truncated || cut ? "truncated" : "extracted",
  };
}
