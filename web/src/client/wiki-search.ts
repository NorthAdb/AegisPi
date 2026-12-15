import { AUTH_ENDED, clearAllDrafts } from "./tab-drafts";

export interface WikiCoverage {
  truncated: boolean;
  indexLag: boolean;
  titleOnly: boolean;
}

export interface WikiSpan {
  startByte: number;
  endByte: number;
}

export interface WikiWindowText {
  text: string;
  basis: "wiki_file" | "archived_body";
  span: WikiSpan;
  headingPath: string[];
  coverage: WikiCoverage;
}

export interface WikiSearchHit extends WikiWindowText {
  title: string;
  path: string;
  startLine: number;
  ref: string;
}

export interface WikiSearchSuccess {
  ok: true;
  indexVersion: string;
  coverage: WikiCoverage;
  hits: WikiSearchHit[];
}

export interface WikiLocateSuccess extends WikiWindowText {
  ok: true;
}

export interface WikiErrorResponse {
  ok?: false;
  error?: string;
}

export const WIKI_QUERY_MAX_BYTES = 1024;
export const WIKI_LIMIT_MIN = 1;
export const WIKI_LIMIT_MAX = 5;

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).length;
}

async function postWikiJson<T>(
  url: "/api/v3/wiki/search" | "/api/v3/wiki/locate",
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ status: number; data: T | WikiErrorResponse }> {
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as T | WikiErrorResponse;
  if (response.status === 401) {
    clearAllDrafts();
    window.dispatchEvent(new Event(AUTH_ENDED));
  }
  return { status: response.status, data };
}

export function searchWiki(query: string, limit = WIKI_LIMIT_MAX, signal?: AbortSignal) {
  return postWikiJson<WikiSearchSuccess>("/api/v3/wiki/search", { query, limit }, signal);
}

export function locateWiki(ref: string, signal?: AbortSignal) {
  return postWikiJson<WikiLocateSuccess>("/api/v3/wiki/locate", { ref }, signal);
}
