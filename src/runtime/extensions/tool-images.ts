import { createFitImagesExtension, fitImages } from "@earendil-works/pi-durable/images/fit";
import { imageLimits, type ImageProcessor } from "@earendil-works/pi-durable/tools";
import { type ImageContent, type Model, type Api, type TextContent } from "@earendil-works/pi-ai";
import { validateAttachmentImage } from "../../capabilities/attachments/images.ts";
import { isImageMime, type ImageInputContract } from "../../governance/image-input.ts";
import { scanBufferInMemory, type SlotMarkerSpec } from "../../governance/leak-scanner.ts";

export type ToolImageDestination = {
  model: Model<Api>;
  contract: ImageInputContract;
};

const base64Length = (length: number) => Math.ceil(length / 3) * 4;
const omission = "图片未发送。图像损坏、超出大小限制，或当前模型不支持该图像。";

export function createToolImageProcessor(markers: () => SlotMarkerSpec[]): ImageProcessor {
  return {
    async prepare(bytes, mimeType, limits) {
      // The tool boundary requires a bounded pixel-stream check before storage.
      if (mimeType !== "image/png" || base64Length(bytes.length) > limits.maxBytes) return undefined;
      const payload = Buffer.from(bytes);
      if (scanBufferInMemory(payload, markers()).totalForbiddenHits) return undefined;
      const image = validateAttachmentImage(mimeType, payload, { verifyPixelStream: true });
      if (image.width > limits.maxWidth || image.height > limits.maxHeight) return undefined;
      return { data: image.bytes.toString("base64"), mimeType };
    },
  };
}

export function installToolImageBoundary(
  processor: ImageProcessor, destinationFor: (id: string) => ToolImageDestination | undefined,
) {
  return {
    extension: createFitImagesExtension(processor),
    prepare: async (conversationId: string, content: (TextContent | ImageContent)[]) => {
      if (!content.some((part) => part.type === "image")) return content;
      const destination = destinationFor(conversationId);
      let images = 0;
      let omitted = false;
      const limits = imageLimits(destination?.model);
      const maxImages = Math.min(destination?.model.inputLimits?.images?.maxPerMessage ?? Infinity,
        destination?.contract.maxImagesPerMessage ?? 0);
      const maxBytes = Math.min(limits.maxBytes, base64Length(destination?.contract.maxBytesPerImage ?? 0));
      const bounded = content.filter((part) => {
        if (part.type === "text") return true;
        if (destination && isImageMime(part.mimeType) && destination.contract.mimeTypes.includes(part.mimeType) &&
            part.data.length <= maxBytes && ++images <= maxImages) return true;
        omitted = true;
        return false;
      });
      const fitted = await fitImages(bounded, {
        maxWidth: Math.min(limits.maxWidth, destination?.contract.maxDimensionPx ?? 0),
        maxHeight: Math.min(limits.maxHeight, destination?.contract.maxDimensionPx ?? 0),
        maxBytes,
      }, processor);
      const clean = fitted.kind === "fitted" ? fitted.content : bounded;
      if (omitted || (fitted.kind === "fitted" && fitted.notes.length)) clean.push({ type: "text", text: omission });
      return clean;
    },
  };
}
