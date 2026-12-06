import { sha256Hex } from "../../governance/canonical.ts";
import { clipWebText } from "../web/reader.ts";
import type { CaptureEntry } from "./capture.ts";

export function readSentinelMatch(value: unknown, content: string) {
  const result = value as { matched?: unknown; confidence?: unknown; reason?: unknown; evidenceQuote?: unknown } | null;
  if (typeof result?.matched !== "boolean" || typeof result.confidence !== "number" ||
      !Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1 ||
      typeof result.reason !== "string" || !result.reason.trim() || result.reason.length > 500 ||
      typeof result.evidenceQuote !== "string" || result.evidenceQuote.length > 800 ||
      (result.matched && (!result.evidenceQuote.trim() || !content.includes(result.evidenceQuote)))) {
    throw new Error("sentinel_result_invalid");
  }
  return { matched: result.matched, confidence: result.confidence, reason: result.reason, evidenceQuote: result.evidenceQuote };
}

export function sentinelCapture(input: { sourceId: string; hash: string; url: string; title: string; pageText: string }): CaptureEntry {
  const title = clipWebText(input.title, 512);
  const text = title + "\n\n" + clipWebText(input.pageText, 8_000) + "\n\n" + input.url + "\n\n" + input.sourceId + "/" + input.hash;
  // A single URL may yield multiple independent alert items over time.
  return { kind: "sentinel", title, url: null, text, hash: sha256Hex(text) };
}
