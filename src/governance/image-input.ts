export const IMAGE_INPUT_LIMITS = {
  mimeTypes: ["image/png", "image/jpeg", "image/webp"] as const,
  maxImagesPerMessage: 4,
  maxBytesPerImage: 4_718_592,
  maxDimensionPx: 2000,
};

export type ImageMime = typeof IMAGE_INPUT_LIMITS.mimeTypes[number];

export type ImageInputContract = {
  readonly mimeTypes: readonly ImageMime[];
  readonly maxImagesPerMessage: number;
  readonly maxBytesPerImage: number;
  readonly maxDimensionPx: number;
  readonly verifiedLiveWire: boolean;
};

export function isImageMime(mime: unknown): mime is ImageMime {
  return IMAGE_INPUT_LIMITS.mimeTypes.some((value) => value === mime);
}

export function decodeImageBase64(value: unknown, maxBytes: number): Buffer | null {
  if (typeof value !== "string" || !value.length || value.length % 4 !== 0 ||
      value.length > Math.ceil(maxBytes / 3) * 4 || /[^A-Za-z0-9+/=]/.test(value)) return null;
  const binary = Buffer.from(value, "base64");
  return binary.length && binary.length <= maxBytes && binary.toString("base64") === value ? binary : null;
}
