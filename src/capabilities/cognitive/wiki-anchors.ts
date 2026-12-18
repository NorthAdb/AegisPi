import { isUtf8 } from "node:buffer";
import { sha256Hex } from "../../governance/canonical.ts";
import type { WikiAnchor, WikiSnapshot } from "../../governance/wiki-revisions.ts";
import { wikiWindow } from "./wiki-window.ts";

// Host-only provenance. compileMaterial deliberately omits this evidence.
export type WikiRecordOrigins = ReadonlyMap<number, {
  versionId: string; digest: string; text: string; original: WikiAnchor;
}>;

// The caller owns the ledger and checks authorization. Never dereference a
// path, temporary search reference, current document or model output here.
export type WikiDraftInput = {
  source: WikiSnapshot;
  previous: WikiSnapshot | null;
  title: string;
  target: string;
  quote?: string;
  pasted?: boolean;
  canonicalUrl?: string | null;
  takeaways?: string[];
  recordOrigins?: WikiRecordOrigins;
};

function validSnapshot(s: WikiSnapshot) {
  return Boolean(s.sourceId && s.versionId && s.content.trim()) &&
    Buffer.from(s.content).toString("utf8") === s.content && sha256Hex(s.content) === s.contentSha256;
}

export function anchorOf(s: WikiSnapshot, start: number, end: number): WikiAnchor {
  const startByte = Buffer.byteLength(s.content.slice(0, start));
  const endByte = startByte + Buffer.byteLength(s.content.slice(start, end));
  return { sourceId: s.sourceId, versionId: s.versionId, basis: s.basis,
    contentSha256: s.contentSha256, startByte, endByte };
}

export function readWikiAnchor(snapshot: WikiSnapshot, anchor: WikiAnchor): string | null {
  if (!validSnapshot(snapshot) || snapshot.sourceId !== anchor.sourceId || snapshot.versionId !== anchor.versionId ||
    snapshot.basis !== anchor.basis || snapshot.contentSha256 !== anchor.contentSha256) return null;
  const { startByte, endByte } = anchor;
  const data = Buffer.from(snapshot.content);
  if (![startByte, endByte].every(Number.isSafeInteger) ||
    startByte < 0 || endByte <= startByte || endByte > data.byteLength) return null;
  const span = data.subarray(startByte, endByte);
  return isUtf8(span) ? span.toString("utf8") : null;
}

export function locateWikiQuote(snapshot: WikiSnapshot, quote: string) {
  if (!validSnapshot(snapshot)) return { status: "stale" as const };
  const at = snapshot.content.indexOf(quote);
  if (!quote.trim() || at < 0) return { status: "missing" as const };
  if (snapshot.content.indexOf(quote, at + 1) !== -1) return { status: "ambiguous" as const };
  const anchor = anchorOf(snapshot, at, at + quote.length);
  if (readWikiAnchor(snapshot, anchor) !== quote) return { status: "missing" as const };
  return { status: "located" as const, anchor };
}

// Keep the serialized request bounded even for escaped input. A cut window
// is useful for orientation, never a substitute for complete evidence.
function material(snapshot: WikiSnapshot, quote?: string, budget = 28 * 1024) {
  const { content, basis, coverage } = snapshot;
  if (!validSnapshot(snapshot)) throw new Error("wiki_source_stale");
  const complete = Buffer.byteLength(JSON.stringify(content)) <= budget;
  if (complete) return { basis, coverage, truncated: false,
    windows: [{ text: content, span: { startByte: 0, endByte: Buffer.byteLength(content) } }] };
  const tail = content.length - (content.codePointAt(content.length - 2)! > 0xffff ? 2 : 1);
  const refs = new Set([0, tail]);
  if (budget === 16 * 1024) {
    for (const match of content.matchAll(/^.*(?:requirements?|installation|支持|安装|依赖|运行环境|兼容|限制|注意事项).*$/gimu)) {
      if ([...refs].every(pos => Math.abs(pos - match.index) > 900)) refs.add(match.index);
      if (refs.size >= 7) break;
    }
  }
  if (quote && quote.length <= 600 && content.includes(quote)) refs.add(content.indexOf(quote));
  const windows = [...refs].sort((a, b) => a - b).map(offset => {
    const width = content.codePointAt(offset)! > 0xffff ? 2 : 1;
    const { span, text } = wikiWindow(content, offset, width, { bytes: 1400 });
    return { span, text };
  });
  return { basis, coverage, truncated: true, windows };
}

export function compileMaterial(input: WikiDraftInput) {
  const { source, previous, title, target, quote } = input;
  if (source.basis !== "archived_body" || previous && previous.basis !== "wiki_file") throw new Error("wiki_source_stale");
  return { title, target, source: material(source, quote, !previous && source.coverage === "extracted" ? 16 * 1024 : undefined), previous: previous ? material(previous) : null };
}
