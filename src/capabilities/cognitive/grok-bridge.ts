import { sha256Hex } from "../../governance/canonical.ts";
import { classifyVaultPrivacy } from "../../governance/vault-privacy.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { captureTitle, type CaptureEntry } from "./capture-entry.ts";

export const GROK_BRIEFING_TAG = "[Grok-Briefing]";
export const GROK_BRIEFING_LIMIT = 20;

export function isGrokBriefing(text: string) {
  const intro = text.slice(0, 400);
  const tag = /^\s*(?:#{1,6}\s*)?(?:\*\*)?(?:\[Grok-Briefing\]|Grok(?: Bot)?\s*(?:技术)?(?:早报|briefing)|(?:AI\s*)?每日早报|技术早报|Daily Briefing)(?=\s|[·:：*]|$)/iu;
  if (tag.test(intro)) return true;
  const sample = text.slice(0, 16_000);
  const linkedItems = sample.match(/^\s*(?:[-*•]|\d{1,2}[.)、])\s+[^\r\n]+https?:\/\/(?:www\.)?(?:x\.com|github\.com)\//gimu) ?? [];
  if (linkedItems.length >= 2) return true;
  return /^(?:#{1,6}\s+|\s*\d{1,2}[.)、]\s+)\S/imu.test(sample) &&
    /(?:^|\n)\s*(?:[-*]\s*)?(?:\*\*)?(?:亮点|highlights?)\s*[:：]/iu.test(sample) &&
    /(?:^|\n)\s*(?:[-*]\s*)?(?:\*\*)?(?:争议点|controversy|caveats?)\s*[:：]/iu.test(sample) &&
    /https?:\/\/(?:www\.)?(?:x\.com|github\.com)\//iu.test(sample);
}

export function parseGrokBriefing(input: string, normalizeUrl: (value: string) => string, allowParagraphs = false): CaptureEntry[] {
  if (Buffer.byteLength(input) > 256 * 1024) throw new Error("capture_size_invalid");
  if (classifyVaultPrivacy(input) !== "normal") throw new Error("grok_mail_quarantined");
  const text = input.replace(/\r\n?/g, "\n").trim();
  const entries: CaptureEntry[] = [];
  let current: { title: string; lines: string[] } | undefined;
  const append = () => {
    if (!current) return;
    const material = [current.title, ...current.lines].join("\n").trim();
    const link = /https?:\/\/[^\s<>()\[\]”’，。）】》；：！？]{1,2048}/iu.exec(material)?.[0]?.replace(/[.,;，。]+$/u, "");
    let url: string | null = null;
    if (link) try { url = normalizeUrl(link); } catch { /* Keep the original text available for quarantine. */ }
    if (!url && !material.trim()) return;
    if (Buffer.byteLength(material) > 64 * 1024) throw new Error("capture_size_invalid");
    const warnings = [...new Set(scanMemoryText(material, { capacityChars: 64 * 1024 }).hits.map((hit) => hit.class))];
    entries.push({ title: captureTitle(current.title), url, text: material, hash: sha256Hex(material),
      kind: "grok_briefing", warnings });
    if (entries.length > GROK_BRIEFING_LIMIT) throw new Error("capture_count_invalid");
  };
  const intro: string[] = [];
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    if (isGrokBriefing(line)) continue;
    const item = /^\s*(?:[-*•]|\d{1,2}[.)、])\s+(\S.*)$/u.exec(line)?.[1];
    const heading = /^#{1,6}\s+(\S.*)$/u.exec(line)?.[1];
    let following = index + 1;
    if (heading) while (following < lines.length && !lines[following]?.trim()) following++;
    if (/^\s*\*\*[^*]+\*\*\s*$/u.test(line) ||
        (heading && /^\s*(?:[-*•]|\d{1,2}[.)、])\s/u.test(lines[following] ?? ""))) {
      append();
      current = undefined;
      intro.push(line);
      continue;
    }
    const title = item ?? heading;
    if (title) {
      if (item && /^(?:\*\*)?(?:亮点|争议点|highlights?|caveats?)\s*[:：]/iu.test(item) && current) {
        current.lines.push(line);
        continue;
      }
      append();
      current = { title, lines: [] };
    } else if (current) current.lines.push(line);
    else if (!isGrokBriefing(line)) intro.push(line);
  }
  append();
  // Only an explicitly pasted briefing opts into unstructured paragraphs.
  // Keep mailbox detection, preamble scanning and per-entry limits unchanged.
  if (!entries.length && allowParagraphs) {
    for (const paragraph of intro.join("\n").split(/\n[ \t]*\n+/u)) {
      const [title, ...body] = paragraph.trim().split("\n");
      if (!title || /^#{1,6}\s/u.test(title) && !body.length) continue;
      current = { title, lines: body };
      append();
    }
  }
  if (!entries.length) throw new Error("capture_count_invalid");
  const preamble = scanMemoryText(intro.join("\n"), { capacityChars: 256 * 1024 });
  if (!preamble.clean) {
    const warnings = preamble.hits.map((hit) => hit.class);
    for (const entry of entries) entry.warnings = [...new Set([...entry.warnings ?? [], ...warnings])];
  }
  return entries;
}

export function decodeGrokMail(body: string, contentType = "", encoding = ""): string {
  const read = (value: string, type: string, transfer: string, depth: number): string[] => {
    if (depth > 4 || Buffer.byteLength(value) > 256 * 1024) throw new Error("grok_mail_invalid");
    if (/^multipart\//iu.test(type)) {
      const boundary = /(?:^|;)\s*boundary\s*=\s*(?:"([^"]{1,100})"|([^\s;]{1,100}))/iu.exec(type);
      if (!boundary) throw new Error("grok_mail_invalid");
      const delimiter = "--" + (boundary[1] ?? boundary[2]);
      const parts: string[][] = [];
      let lines: string[] | undefined;
      for (const line of value.split(/\r?\n/u)) {
        if (line === delimiter || line === delimiter + "--") {
          if (lines) parts.push(lines);
          lines = [];
          if (parts.length > 20) throw new Error("grok_mail_invalid");
          if (line.endsWith("--") && line !== delimiter) break;
        } else lines?.push(line);
      }
      return parts.flatMap((part) => {
        const separator = part.indexOf("");
        if (separator < 0) return [];
        const headers = part.slice(0, separator).join("\n").replace(/\n[ \t]+/g, " ");
        if (/^content-disposition:\s*attachment/imu.test(headers)) return [];
        const childType = /^content-type:\s*([^\n]+)/imu.exec(headers)?.[1] ?? "";
        const childTransfer = /^content-transfer-encoding:\s*([^\n]+)/imu.exec(headers)?.[1] ?? "";
        return read(part.slice(separator + 1).join("\n"), childType, childTransfer, depth + 1);
      });
    }
    if (type && !/^text\/(?:plain|markdown|html)\b/iu.test(type)) return [];
    let decoded = value;
    if (/^base64$/iu.test(transfer.trim())) decoded = Buffer.from(value, "base64").toString("utf8");
    if (/^quoted-printable$/iu.test(transfer.trim())) {
      const octets = value.replace(/=\r?\n/gu, "");
      const bytes: number[] = [];
      for (let i = 0; i < octets.length;) {
        const escaped = octets[i] === "=" && /^[\da-f]{2}$/iu.test(octets.slice(i + 1, i + 3));
        if (escaped) { bytes.push(parseInt(octets.slice(i + 1, i + 3), 16)); i += 3; }
        else { const char = String.fromCodePoint(octets.codePointAt(i)!); bytes.push(...Buffer.from(char)); i += char.length; }
      }
      decoded = Buffer.from(bytes).toString("utf8");
    }
    if (/^text\/html\b/iu.test(type)) {
      // Text alternatives can contain hidden directives absent from the plain part.
      const scan = scanMemoryText(decoded, { capacityChars: 128 * 1024 });
      if (scan.hits.some((hit) => hit.class !== "hidden_html_or_comment") || /<!--|\bhidden\b|display\s*:\s*none/iu.test(decoded)) {
        throw new Error("grok_mail_quarantined");
      }
      return [];
    }
    return [decoded];
  };
  return read(body, contentType, encoding, 0).join("\n\n");
}

export function grokFocusPrompt(index: string, log: string) {
  const labels = [...log.split("\n").reverse(), ...index.split("\n")].flatMap((line) =>
    [...line.matchAll(/\[\[([^\]\n|#]{1,100})(?:[^\]\n]*)\]\]/gu)].map((match) => match[1]!.split("/").at(-1)!));
  const topics = [...new Set(labels)].slice(0, 5);
  return [
    "关注方向：" + (topics.length ? topics.join("、") : "近期技术进展与现有知识库专题"),
    "优先覆盖过去 24 小时内有可验证原始出处的进展。",
    "每项提供标题、X 或 GitHub 原链，以及可复核的亮点。",
    "注明争议点、局限和需要后续核验的问题。",
    "使用 [Grok-Briefing] 标题，逐条用 Markdown 二级标题分隔。",
  ].join("\n");
}
