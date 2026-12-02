import { crc32 } from "node:zlib";
import { IMAGE_INPUT_LIMITS, type ImageMime } from "../../governance/image-input.ts";

export class AttachmentError extends Error {}

type Image = { bytes: Buffer; width: number; height: number };

function invalid(): never {
  throw new AttachmentError("invalid_image");
}

function png(bytes: Buffer): Image {
  if (bytes.length < 45 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") invalid();
  let width = 0;
  let height = 0;
  let imageData = false;
  const kept = [bytes.subarray(0, 8)];
  for (let i = 8; i + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(i);
    const type = bytes.toString("ascii", i + 4, i + 8);
    const end = i + size + 12;
    if (end > bytes.length || crc32(bytes.subarray(i + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) invalid();
    if (i === 8) {
      if (type !== "IHDR" || size !== 13) invalid();
      width = bytes.readUInt32BE(i + 8);
      height = bytes.readUInt32BE(i + 12);
    } else if (type === "IHDR") invalid();
    if (type === "IDAT" && size > 0) imageData = true;
    if (["IHDR", "PLTE", "tRNS", "IDAT", "IEND"].includes(type)) kept.push(bytes.subarray(i, end));
    else if (/^[A-Z]/.test(type) || ["acTL", "fcTL", "fdAT"].includes(type)) invalid();
    if (type === "IEND") {
      if (size !== 0 || end !== bytes.length || !imageData) invalid();
      return { bytes: Buffer.concat(kept), width, height };
    }
    i = end;
  }
  return invalid();
}

function jpeg(bytes: Buffer): Image {
  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) invalid();
  const chunks = [bytes.subarray(0, 2)];
  let width = 0;
  let height = 0;
  let scanned = false;
  for (let i = 2; i + 2 <= bytes.length;) {
    const start = i;
    if (bytes[i++] !== 0xff) invalid();
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    if (marker === 0xd9) {
      if (!scanned || i !== bytes.length) invalid();
      return { bytes: Buffer.concat([...chunks, bytes.subarray(start, i)]), width, height };
    }
    if (marker === undefined || marker === 0 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8) || i + 2 > bytes.length) invalid();
    const size = bytes.readUInt16BE(i);
    const end = i + size;
    if (size < 2 || end > bytes.length) invalid();
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (![0xc0, 0xc1, 0xc2].includes(marker) || size < 8 || width || height) invalid();
      height = bytes.readUInt16BE(i + 3);
      width = bytes.readUInt16BE(i + 5);
    }
    const application = marker >= 0xe0 && marker <= 0xef;
    if (marker !== 0xfe && (!application || marker === 0xe0 && size === 16 || marker === 0xee && size === 14)) {
      chunks.push(bytes.subarray(start, end));
    }
    i = end;
    if (marker === 0xda) {
      if (!width || !height) invalid();
      scanned = true;
      while (i + 1 < bytes.length) {
        const next = bytes.indexOf(0xff, i);
        if (next < 0 || next + 1 >= bytes.length) invalid();
        const code = bytes[next + 1]!;
        if (code !== 0 && (code < 0xd0 || code > 0xd7)) {
          chunks.push(bytes.subarray(end, next));
          i = next;
          break;
        }
        i = next + 2;
      }
    }
  }
  return invalid();
}

function webp(bytes: Buffer): Image {
  if (bytes.length < 22 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP" ||
      bytes.readUInt32LE(4) !== bytes.length - 8) invalid();
  let width = 0;
  let height = 0;
  let canvas: [number, number] | undefined;
  let hasAlpha = false;
  const chunks: Buffer[] = [];
  let i = 12;
  for (; i + 8 <= bytes.length;) {
    const type = bytes.toString("ascii", i, i + 4);
    const size = bytes.readUInt32LE(i + 4);
    const p = i + 8;
    const next = p + size + (size % 2);
    if (next > bytes.length) invalid();
    if (type === "VP8X" && i === 12 && size === 10) {
      if (bytes[p]! & ~0x3c) invalid();
      canvas = [bytes.readUIntLE(p + 4, 3) + 1, bytes.readUIntLE(p + 7, 3) + 1];
      const extended = Buffer.from(bytes.subarray(i, next));
      extended[8] = bytes[p]! & 0x10;
      chunks.push(extended);
    } else if (type === "VP8 " && size >= 10 && !width && bytes.subarray(p + 3, p + 6).toString("hex") === "9d012a") {
      width = bytes.readUInt16LE(p + 6) & 0x3fff;
      height = bytes.readUInt16LE(p + 8) & 0x3fff;
      chunks.push(bytes.subarray(i, next));
    } else if (type === "VP8L" && size >= 5 && !width && bytes[p] === 0x2f) {
      const bits = bytes.readUInt32LE(p + 1);
      if (bits >>> 29 || hasAlpha) invalid();
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
      chunks.push(bytes.subarray(i, next));
    } else if (type === "ALPH" && canvas && !hasAlpha && !width) {
      hasAlpha = true;
      chunks.push(bytes.subarray(i, next));
    } else if (!canvas || !["ICCP", "EXIF", "XMP "].includes(type)) invalid();
    i = next;
  }
  if (!width || !height || i !== bytes.length || (canvas && (canvas[0] !== width || canvas[1] !== height))) invalid();
  const clean = Buffer.concat([bytes.subarray(0, 12), ...chunks]);
  clean.writeUInt32LE(clean.length - 8, 4);
  return { bytes: clean, width, height };
}

export function validateAttachmentImage(mime: ImageMime, bytes: Buffer): Image {
  if (bytes.length > IMAGE_INPUT_LIMITS.maxBytesPerImage) throw new AttachmentError("image_too_large");
  const image = (mime === "image/png" ? png : mime === "image/jpeg" ? jpeg : webp)(bytes);
  if (image.width < 1 || image.height < 1 || image.width > IMAGE_INPUT_LIMITS.maxDimensionPx ||
      image.height > IMAGE_INPUT_LIMITS.maxDimensionPx) throw new AttachmentError("image_dimensions_exceeded");
  return image;
}
