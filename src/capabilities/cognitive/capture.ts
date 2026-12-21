import { setTimeout as delay } from "node:timers/promises";
import { formatLocalIsoTimestamp } from "../../governance/local-time.ts";
import { sha256Hex } from "../../governance/canonical.ts";
import { classifyVaultPrivacy } from "../../governance/vault-privacy.ts";
import { isGrokBriefing, parseGrokBriefing } from "./grok-bridge.ts";
import { captureTitle, type CaptureEntry } from "./capture-entry.ts";
import type { CognitiveItem } from "../../governance/cognitive-store.ts";
import { documentScan } from "../web/document.ts";
import { fetchWebPage, scanWebText } from "../web/reader.ts";
import { parseWebUrl, type WebHttpFixture } from "../web/http.ts";
import { readWorkspaceFile, WorkspaceReadError } from "../workspace/reader.ts";
import type { createVaultWriter } from "./vault-writer.ts";

export const CAPTURE_LIMIT = 20;
export const CAPTURE_TEXT_BYTES = 64 * 1024;
export const UNTRUSTED_CAPTURE = "untrusted_external_web_data";
export type { CaptureEntry } from "./capture-entry.ts";

export function canonicalCaptureUrl(value: string): string {
  const url = parseWebUrl(value);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid|msclkid|igshid|spm|from|share_token|access_token|refresh_token|token|api[_-]?key|password|authorization|signature|x-amz-.+|x-goog-.+)$/i.test(key)) {
      url.searchParams.delete(key);
    }
  }
  // Preserve parameter ordering and serialize tracked and untracked variants consistently.
  url.search = url.searchParams.toString();
  return url.href;
}

export type CaptureMode = "auto" | "briefing" | "batch" | "note";

function sourceLabel(url: URL) {
  const repo = /^\/([\w.-]+\/[\w.-]+)(?:\/|$)/u.exec(url.pathname);
  return url.hostname === "github.com" && repo ? repo[1]! : url.hostname;
}

// Keep balanced parentheses inside a URL, including Markdown destinations.
function linkTokens(text: string) {
  const tokens = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"“”‘’，。（）【】《》；：！？]+/giu)) {
    let depth = 0, end = match[0].length;
    for (let i = 0; i < end; i++) {
      if (match[0][i] === "(") depth++;
      if (match[0][i] === ")" && --depth < 0) { end = i; break; }
    }
    const closed = text[match.index - 1] === "<" && text[match.index + end] === ">" ||
      text[match.index - 1] === "(" && match[0][end] === ")";
    const value = match[0].slice(0, end);
    const raw = closed ? value : value.replace(/[.,;']+$/u, "");
    tokens.push({ raw, start: match.index, end: match.index + raw.length });
  }
  return tokens;
}

export function captureLinks(text: string) {
  const links = new Map<string, { label: string; url: string }>();
  for (const token of linkTokens(text)) {
    try {
      const url = canonicalCaptureUrl(token.raw);
      const parsed = new URL(url);
      const leaf = parsed.pathname.split("/").filter(Boolean).pop();
      const label = text[token.end] === ")" && /\[([^\]\n]{1,60})\]\($/u.exec(text.slice(Math.max(0, token.start - 63), token.start));
      links.set(url, { label: label ? label[1]! : sourceLabel(parsed) + (leaf ? " · " + leaf : ""), url });
    } catch { /* Malformed links remain in the original text. */ }
  }
  return [...links.values()];
}

export function parseCaptureBatch(input: string, mode: CaptureMode = "auto"): CaptureEntry[] {
  if (typeof input !== "string" || Buffer.byteLength(input) > CAPTURE_LIMIT * CAPTURE_TEXT_BYTES) throw new Error("capture_size_invalid");
  // A malformed or restricted document must not be split into independent
  // captures (including URLs) before evaluating its properties.
  if (mode === "note" || classifyVaultPrivacy(input) !== "normal") {
    const text = input.replace(/\r\n?/g, "\n").normalize("NFC").trim();
    if (!text) throw new Error("capture_count_invalid");
    if (Buffer.byteLength(text) > CAPTURE_TEXT_BYTES) throw new Error("capture_size_invalid");
    return [{ text, title: captureTitle(mode === "note" ? text.split("\n", 1)[0]! : text), url: null, hash: sha256Hex(text), ...(mode === "note" ? { kind: "text" as const } : {}) }];
  }
  if (mode === "briefing" || mode === "auto" && isGrokBriefing(input)) return parseGrokBriefing(input, canonicalCaptureUrl, mode === "briefing");
  const entries: CaptureEntry[] = [];
  let pending: string[] = [];
  let group: string[] = [];
  function add(title: string, url: string | null, text: string | null) {
    entries.push({ title: captureTitle(title), url, text, hash: text === null ? null : sha256Hex(text) });
    if (entries.length > CAPTURE_LIMIT) throw new Error("capture_count_invalid");
  }
  function flush() {
    if (!pending.length) return;
    const text = [...group, ...pending].join("\n").normalize("NFC").trim();
    group = [];
    if (Buffer.byteLength(text) > CAPTURE_TEXT_BYTES) throw new Error("capture_size_invalid");
    add(pending[0]!, null, text);
    pending = [];
  }
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (/^\s*---[ \t]*(?:#.*)?$/u.test(line)) {
      // Keep document properties attached to the complete text, including paragraphs separated by blank lines.
      let hasProperties = false;
      for (let i = index + 1; i < lines.length; i++) {
        if (/^\s*(?:---|\.\.\.)[ \t]*(?:#.*)?$/u.test(lines[i]!)) break;
        if (/^[^\n:]{1,80}:(?:\s|$)/u.test(lines[i]!)) { hasProperties = true; break; }
      }
      if (hasProperties) {
        flush();
        group = [];
        pending = lines.slice(index);
        flush();
        break;
      }
    }
    if (!line.trim() || /^\s*[-—]{3,}\s*$/.test(line)) { flush(); continue; }
    const list = /^\s*(?:[-*•]|\d{1,3}[.)、])\s+(.+)$/.exec(line);
    if (list) flush();
    const value = (list?.[1] ?? line).trim();
    const decoration = /^\*\*([^*，。！？：:;]{1,15})\*\*$/u.exec(value);
    if (decoration && !/https?:/iu.test(value)) {
      flush();
      group.push(value);
      continue;
    }
    const tokens = linkTokens(value);
    if (tokens.length !== 1 || (value.match(/https?:\/\//giu)?.length ?? 0) > 1) { pending.push(value); continue; }
    const token = tokens[0]!;
    const prefix = value.slice(0, token.start), suffix = value.slice(token.end);
    const markdown = /^\)[.,;，。；！？]*$/u.test(suffix) && /^\[([^\]\n]{1,512})\]\($/u.exec(prefix);
    const bare = /^>?[.,;，。；！？]*$/u.test(suffix) && /^(?:(.{1,512}?)\s+)?<?$/u.exec(prefix);
    const quoted = /^(?:[\p{Script=Han}\s：:]{1,24})?[“‘《【（"'(]?$/u.test(prefix) &&
      /^[”’，。）】》；：！？"'),.;][\p{L}\p{M}\p{P}\s\d]{0,96}$/u.test(suffix);
    if (quoted && !group.length && !pending.length) {
      const url = canonicalCaptureUrl(token.raw);
      add(sourceLabel(new URL(url)), url, null);
      if (/[\p{L}\d]/u.test(suffix) || !/^参考链接|^[“‘《【（"'(]/u.test(prefix)) entries.at(-1)!.note = value;
      continue;
    }
    const match = markdown || bare;
    if (match) {
      let preceding = "";
      if (pending.length === 1 && pending[0]!.length <= 180) {
        preceding = pending.pop()!;
      } else flush();
      const url = canonicalCaptureUrl(token.raw);
      const title = match[1] ?? (preceding || sourceLabel(new URL(url)));
      if (group.length) {
        add(title, url, [...group, value].join("\n"));
        group = [];
      } else add(title, url, null);
    } else pending.push(value);
  }
  flush();
  if (!entries.length) throw new Error("capture_count_invalid");
  return entries;
}

const fetching = new Map<string, Promise<void>>();

async function fetchSerial(url: string, options: NonNullable<Parameters<typeof fetchWebPage>[1]> & { signal: AbortSignal }) {
  const host = new URL(url).hostname;
  const previous = fetching.get(host);
  let release!: () => void;
  const turn = new Promise<void>(resolve => { release = resolve; });
  fetching.set(host, turn);
  try {
    await previous;
    options.signal.throwIfAborted();
    for (let attempt = 0; ; attempt++) {
      try {
        const deadline = AbortSignal.timeout(8500);
        const page = await fetchWebPage(url, { ...options, signal: AbortSignal.any([deadline, options.signal]) })
          .catch(error => { if (deadline.aborted && !options.signal.aborted) throw new Error("web_timeout"); throw error; });
        if (attempt || ![429, 502, 503, 504].includes(page.status)) return page;
      } catch (error) {
        if (attempt || !(error instanceof Error) || !["web_timeout", "web_request_failed"].includes(error.message)) throw error;
      }
      await delay(450, undefined, { signal: options.signal });
    }
  } finally {
    release();
    if (fetching.get(host) === turn) fetching.delete(host);
  }
}

export async function fetchCaptureText(item: CognitiveItem, options: {
  signal: AbortSignal; guard: (text: string) => void; fixture?: WebHttpFixture;
}) {
  let body = item.capture_text ?? "";
  let title = item.title;
  let warnings: string[] = [...new Set([
    ...(JSON.parse(item.injection_warnings_json) as ReturnType<typeof scanWebText>),
    ...scanWebText(title, body, item.canonical_url ?? ""),
  ])];
  if (!item.canonical_url && ["text", "batch_paste"].includes(item.source_kind) &&
      Buffer.byteLength(body) <= CAPTURE_TEXT_BYTES && item.injection_warnings_json === "[]") {
    warnings = warnings.filter(w => w !== "capacity_overflow");
  }
  if (item.canonical_url && item.capture_text === null) {
    let document: ReturnType<typeof documentScan> | undefined;
    const response = await fetchSerial(item.canonical_url, { ...options,
      document: (url, html, title, text) => {
        if (item.source_kind === "url" || item.source_kind === "batch_paste") document = documentScan(url, html, title, text, true);
      }, maxTextBytes: 65536, preferArticle: true });
    if (response.status < 200 || response.status > 299 || !response.text) throw new Error("capture_web_unavailable");
    if (response.truncated || (document && Buffer.byteLength(document.body) > CAPTURE_TEXT_BYTES)) document = undefined;
    body = document?.body ?? response.text.normalize("NFC");
    title = document?.heading ? captureTitle(document.heading) : response.title ? captureTitle(response.title) : title;
    warnings = [...new Set([...warnings, ...(document?.warnings ?? response.injectionWarning ?? []), ...(response.truncated ? ["capacity_overflow" as const] : [])])];
  }
  options.guard(title + "\n" + body);
  return { title, body, warnings, hash: sha256Hex(body) };
}

export function archivePath(item: CognitiveItem, hash: string, zone?: string): string {
  const month = formatLocalIsoTimestamp(new Date(item.created_at), zone).slice(0, 7);
  const slug = item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "source";
  // Include the item identity so a previous owner or an unrelated short hash cannot claim the archive.
  return "raw/" + month + "/" + slug + "-" + sha256Hex(item.item_id + hash).slice(0, 16);
}

export function createArchiveFile(root: string, writer: ReturnType<typeof createVaultWriter>, relPath: string, content: string) {
  try {
    if (readWorkspaceFile(root, relPath).content === content) return;
    throw new Error("raw_archive_conflict");
  } catch (error) {
    if (!(error instanceof WorkspaceReadError) || error.code !== "workspace_file_missing") throw error;
  }
  if (writer.write({ relPath, content, createOnly: true }).outcome !== "WRITTEN") throw new Error("raw_archive_conflict");
}

export function archiveMetadata(item: CognitiveItem, sensitive: boolean, zone?: string) {
  const metadata = {
    sourceKind: item.source_kind, canonicalUrl: item.canonical_url, fetchedAt: formatLocalIsoTimestamp(new Date(item.fetched_at!), zone),
    contentSha256: item.content_sha256, injectionWarnings: JSON.parse(item.injection_warnings_json) as string[],
    trust: UNTRUSTED_CAPTURE, sensitive,
  };
  const head = Object.entries(metadata).map(([key, value]) => key + ": " + JSON.stringify(value)).join("\n");
  return { header: "---\n" + head + "\n---\n\n", meta: JSON.stringify(metadata, null, 2) + "\n" };
}

export function archiveCapture(root: string, writer: ReturnType<typeof createVaultWriter>, item: CognitiveItem, sensitive = false, zone?: string) {
  const relative = item.raw_rel_path!;
  const { header, meta } = archiveMetadata(item, sensitive || classifyVaultPrivacy(item.capture_text ?? "") !== "normal", zone);
  createArchiveFile(root, writer, relative + "/meta.json", meta);
  createArchiveFile(root, writer, relative + "/source.md", header + item.capture_text + "\n");
}
