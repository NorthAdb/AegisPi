import path from "node:path";
import { crc32, inflateRawSync, inflateSync } from "node:zlib";
import { AttachmentError } from "./images.ts";

export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
const MAX_INFLATED = 4 * 1024 * 1024;
const MAX_TEXT = 24 * 1024;
const textExtensions = new Set([".txt", ".md", ".json", ".csv", ".ts", ".tsx", ".js", ".jsx", ".py", ".html", ".css", ".yml", ".yaml", ".xml", ".log", ".sql", ".toml", ".ini", ".sh", ".ps1"]);
const utf8 = new TextDecoder("utf-8", { fatal: true });

function xmlEntity(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g, (entity) => {
    const named: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
    if (entity in named) return named[entity]!;
    const scalar = entity.startsWith("&#x") ? parseInt(entity.slice(3), 16) : parseInt(entity.slice(2), 10);
    return scalar > 0 && scalar <= 0x10ffff && !(scalar >= 0xd800 && scalar <= 0xdfff) ? String.fromCodePoint(scalar) : "�";
  });
}

function invalidDocx(): never { throw new AttachmentError("invalid_docx"); }

function readDocx(bytes: Buffer): string {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) invalidDocx();
  let end = bytes.length - 22;
  const first = Math.max(0, end - 65535);
  while (end >= first && !(bytes.readUInt32LE(end) === 0x06054b50 && end + 22 + bytes.readUInt16LE(end + 20) === bytes.length)) end--;
  if (end < first || bytes.readUInt32LE(end + 4) !== 0) invalidDocx();
  const count = bytes.readUInt16LE(end + 10);
  const offset = bytes.readUInt32LE(end + 16);
  if (!count || count > 1024 || count !== bytes.readUInt16LE(end + 8) || offset + bytes.readUInt32LE(end + 12) !== end) invalidDocx();
  let cursor = offset;
  let document: Buffer | undefined;
  const names = new Set<string>();
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) invalidDocx();
    const flags = bytes.readUInt16LE(cursor + 8);
    const method = bytes.readUInt16LE(cursor + 10);
    const checksum = bytes.readUInt32LE(cursor + 16);
    const packed = bytes.readUInt32LE(cursor + 20);
    const unpacked = bytes.readUInt32LE(cursor + 24);
    const nameSize = bytes.readUInt16LE(cursor + 28);
    const local = bytes.readUInt32LE(cursor + 42);
    const nameEnd = cursor + 46 + nameSize;
    const next = nameEnd + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
    if (next > end || flags & 1 || bytes.readUInt16LE(cursor + 34)) invalidDocx();
    if (unpacked > MAX_INFLATED) throw new AttachmentError("document_decompression_limit");
    const rawName = bytes.subarray(cursor + 46, nameEnd);
    const name = utf8.decode(rawName);
    if (!name || names.has(name) || /[\\:\x00-\x1f]/.test(name) || name.startsWith("/") ||
        name.replace(/\/$/, "").split("/").some((seg) => !seg || seg === ".." || seg === ".")) invalidDocx();
    names.add(name);
    if (local + 30 > offset || bytes.readUInt32LE(local) !== 0x04034b50 ||
        bytes.readUInt16LE(local + 6) !== flags || bytes.readUInt16LE(local + 8) !== method ||
        bytes.readUInt16LE(local + 26) !== nameSize || !rawName.equals(bytes.subarray(local + 30, local + 30 + nameSize))) invalidDocx();
    const start = local + 30 + nameSize + bytes.readUInt16LE(local + 28);
    if (start + packed > offset) invalidDocx();
    if (name === "word/document.xml") {
      if (method !== 0 && method !== 8) invalidDocx();
      const payload = bytes.subarray(start, start + packed);
      try { document = method === 8 ? inflateRawSync(payload, { maxOutputLength: MAX_INFLATED }) : payload; }
      catch { throw new AttachmentError("document_decompression_limit"); }
      if (document.length !== unpacked || crc32(document) !== checksum) invalidDocx();
    }
    cursor = next;
  }
  if (cursor !== end || !document) invalidDocx();
  const xml = utf8.decode(document);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || !/<w:document[\s>]/.test(xml)) invalidDocx();
  const values: string[] = [];
  for (const token of xml.matchAll(/<w:t(?:\s[^<>]*)?>([^<>]*)<\/w:t\s*>|<w:(tab|br)\s*\/\s*>|<\/w:(p|tc)\s*>/g)) {
    values.push(token[1] !== undefined ? xmlEntity(token[1]) : token[2] === "tab" || token[3] === "tc" ? "\t" : "\n");
  }
  return values.join("");
}

function pdfTextString(value: string): string {
  let bytes: Buffer;
  if (value.startsWith("<")) {
    const hex = value.slice(1, -1).replace(/\s/g, "");
    bytes = Buffer.from(hex + (hex.length % 2 ? "0" : ""), "hex");
  } else {
    const unescaped = value.slice(1, -1).replace(/\\([0-7]{1,3}|\r\n|[\s\S])/g, (_, code: string) => {
      if (/^[0-7]/.test(code)) return String.fromCharCode(parseInt(code, 8) & 255);
      if (/\r|\n/.test(code)) return "";
      return ({ n: "\n", r: "\n", t: "\t", b: "", f: "" } as Record<string, string>)[code] ?? code;
    });
    bytes = Buffer.from(unescaped, "latin1");
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff && !(bytes.length % 2)) {
    return new TextDecoder("utf-16be", { fatal: true }).decode(bytes.subarray(2));
  }
  if (bytes.some((b) => b === 0 || b < 32 && b !== 9 && b !== 10 && b !== 13)) return "";
  try { return utf8.decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

function readPdf(bytes: Buffer): string {
  const raw = bytes.toString("latin1");
  const noText = () => new AttachmentError("pdf_no_extractable_text");
  if (!/^%PDF-\d\.\d\b/.test(raw) || !/%%EOF\s*$/.test(raw) || /\/Encrypt\b|\/ToUnicode\b/.test(raw)) throw noText();
  const texts: string[] = [];
  let total = 0;
  let streams = 0;
  const objects = /(?:^|[\r\n])\s*\d+\s+\d+\s+obj\b\s*<<((?:(?!\bendobj\b)[\s\S])*?)>>\s*stream(?:\r\n|\n|\r)/g;
  for (let stream = objects.exec(raw); stream; stream = objects.exec(raw)) {
    if (++streams > 2048) throw new AttachmentError("document_decompression_limit");
    const descriptor = stream[1]!;
    const directSize = /\/Length\s+(\d+)(?!\d)(?!\s+\d+\s+R\b)/.exec(descriptor);
    const start = objects.lastIndex;
    const end = directSize ? start + Number(directSize[1]) : raw.indexOf("endstream", start);
    if (end < start || end > raw.length) throw noText();
    const close = /^(?:\r\n|\r|\n)?endstream\b/.exec(raw.slice(end, end + 14));
    if (!close) throw noText();
    objects.lastIndex = end + close[0].length;
    if (/\/Subtype\s*\/Image\b|\/Type\s*\/(?:XRef|ObjStm)\b/.test(descriptor)) continue;
    const filter = /\/Filter\s*(\/\w+|\[\s*\/\w+\s*\])/.exec(descriptor)?.[1];
    if (/\/Filter\b/.test(descriptor) && !/^(?:\/FlateDecode|\[\s*\/FlateDecode\s*\])$/.test(filter ?? "")) continue;
    let data = bytes.subarray(start, end);
    if (filter) {
      if (total >= MAX_INFLATED) throw new AttachmentError("document_decompression_limit");
      try { data = inflateSync(data, { maxOutputLength: MAX_INFLATED - total }); }
      catch { throw new AttachmentError("document_decompression_limit"); }
    }
    total += data.length;
    if (total > MAX_INFLATED) throw new AttachmentError("document_decompression_limit");
    const content = data.toString("latin1");
    const token = /\((?:\\[\s\S]|[^()\\]|\((?:\\[\s\S]|[^()\\])*\))*\)|<[0-9A-Fa-f\s]+>|\[|\]|%[^\r\n]*|[^\s()[\]<>%]+/g;
    let inText = false;
    let pending: string[] = [];
    for (const [value] of content.matchAll(token)) {
      if (value === "BT") { inText = true; pending = []; }
      else if (value === "ET") { inText = false; pending = []; }
      else if (!inText || value.startsWith("%")) continue;
      else if (value === "Tj" || value === "TJ" || value === "'" || value === '"') {
        if (pending.length) texts.push(pending.join(""));
        pending = [];
      } else if (value.startsWith("(") || value.startsWith("<")) pending.push(pdfTextString(value));
      else if (value !== "[" && value !== "]" && !/^[+-]?(?:\d|\.\d)/.test(value)) pending = [];
    }
  }
  const output = texts.join("\n").trim();
  if (!output || /[\u0000-\u0008\u000e-\u001f\ufffd]/.test(output)) throw noText();
  return output;
}

export function extractAttachmentText(filename: string, bytes: Buffer): { text: string; mime: string; truncated: boolean } {
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new AttachmentError("document_too_large");
  const extension = path.extname(filename).toLowerCase();
  let text: string;
  let mime: string;
  try {
    if (extension === ".docx") {
      text = readDocx(bytes);
      mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    } else if (extension === ".pdf") {
      text = readPdf(bytes);
      mime = "application/pdf";
    } else if (textExtensions.has(extension)) {
      text = utf8.decode(bytes);
      mime = "text/plain";
    } else throw new AttachmentError("attachment_type_unsupported");
  } catch (error) {
    if (error instanceof AttachmentError) throw error;
    throw new AttachmentError(extension === ".pdf" ? "pdf_no_extractable_text" : extension === ".docx" ? "invalid_docx" : "invalid_document_encoding");
  }
  if (!text.trim() || text.includes("\0")) throw new AttachmentError("document_no_extractable_text");
  const encoded = Buffer.from(text, "utf8");
  const truncated = encoded.length > MAX_TEXT;
  return { mime, text: truncated ? new TextDecoder().decode(encoded.subarray(0, MAX_TEXT), { stream: true }) : text, truncated };
}
