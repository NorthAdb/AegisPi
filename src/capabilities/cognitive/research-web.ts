import { randomUUID } from "node:crypto";
import { sha256Hex } from "../../governance/canonical.ts";
import type { ResearchSnapshot } from "../../governance/research.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { classifyVaultPrivacy } from "../../governance/vault-privacy.ts";
import { parseWebUrl, readWebResponse, WebReadError, type WebHttpFixture } from "../web/http.ts";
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
  observeHtml?: (html: string) => void;
}): Promise<ResearchSnapshot | null> {
  const { guard, signal, fixture, check } = options;
  if (researchUrl(approved, guard) !== approved) return blocked();
  check();
  let response: Awaited<ReturnType<typeof readWebResponse>>;
  try {
    response = await readWebResponse(parseWebUrl(approved), {
      signal, fixture, maxBodyBytes: 64 * 1024, maxRedirects: 0, beforeRequest: check,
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
    if (error instanceof WebReadError) return null;
    return blocked();
  }
  signal.throwIfAborted();
  check();
  if (response.url !== approved) return blocked();
  if (response.status !== 200 || !response.body.trim()) return null;
  const html = response.contentType === "text/html" || response.contentType === "application/xhtml+xml";
  if (!html && !["text/plain", "text/markdown"].includes(response.contentType)) return null;
  const content = html ? cleanWebText(response.body).text : response.body;
  for (const value of [response.body, content]) {
    guard(value);
    if (value.includes("\uFFFD") || !scanMemoryText(value, { capacityChars: 64 * 1024 }).clean ||
        classifyVaultPrivacy(value) !== "normal") return blocked();
  }
  if (!content.trim()) return null;
  if (html && !response.truncated) options.observeHtml?.(response.body);
  const sourceId = randomUUID(), versionId = randomUUID(), contentSha256 = sha256Hex(content);
  // Hash only the frozen extracted bytes. A fresh remote read is never
  // evidence for a prior answer, and a cut response proves no conclusion.
  return {
    source: { kind: "web", id: approved, sourceId, versionId, contentSha256 },
    sourceId, versionId, contentSha256, content, capturedAt: options.now(),
    kind: "web", basis: "archived_body", parents: [], restriction: "normal",
    coverage: response.truncated ? "truncated" : "extracted",
  };
}
