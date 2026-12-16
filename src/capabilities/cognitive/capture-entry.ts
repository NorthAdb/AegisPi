import type { CognitiveSource } from "../../governance/cognitive-store.ts";

export type CaptureEntry = { title: string; url: string | null; text: string | null; hash: string | null;
  note?: string; kind?: CognitiveSource; warnings?: string[] };

export function captureTitle(text: string): string {
  const cleaned = text.replace(/\[([^\]\n]+)\]\(https?:\/\/[^)]+\)/giu, "$1")
    .replace(/https?:\/\/[^\s<>]+/giu, "").replace(/[`*#_]/gu, "").replace(/\s+/gu, " ").trim();
  const firstSentence = cleaned.split(/[。！？!?](?:\s*|$)/u, 1)[0] ?? "";
  const chars = Array.from(firstSentence || cleaned || "未命名资料");
  return chars.length > 48 ? chars.slice(0, 48).join("") + "…" : chars.join("");
}
