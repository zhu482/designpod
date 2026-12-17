import type { AgentToolExecutionResult, AgentToolResultContent } from "@designpod/adapter-kit";
import type { AttachmentImageMimeType } from "@designpod/contracts";
import { ATTACHMENT_MAX_BYTES } from "@designpod/contracts";
import { getLogger } from "@designpod/logging";
import { detectImageMimeType } from "./image-mime-type.js";
import { IMAGE_MODEL_CANNOT_SEE, IMAGE_UNREADABLE } from "./tool-result-image.prompt.js";

/** Largest picture a tool reads to show the model. */
export const TOOL_IMAGE_MAX_BYTES = ATTACHMENT_MAX_BYTES;
/** Longest edge sent to the model; larger pictures are scaled down to fit. */
export const TOOL_IMAGE_MAX_EDGE = 1568;
/**
 * Base64 size ceiling for images sent inline to model providers (5 MiB covers strict
 * direct provider APIs as well as 10 MB proxies).
 */
export const MODEL_IMAGE_MAX_BASE64_BYTES = 5 * 1024 * 1024;
/** Largest raw image byte length whose base64 encoding fits within MODEL_IMAGE_MAX_BASE64_BYTES. */
export const MODEL_IMAGE_MAX_RAW_BYTES = Math.floor(MODEL_IMAGE_MAX_BASE64_BYTES / 4) * 3;
/** Above this size a lossless copy is re-encoded as JPEG. */
const PNG_OUTPUT_MAX_BYTES = 1_500_000;
const JPEG_FALLBACK_QUALITIES = [85, 70, 55, 40] as const;
// Refuse decompression bombs before their pixels are decoded.
const MAX_INPUT_PIXELS = 50_000_000;

/** Tools whose pictures are files, library/inspiration references, or QA captures read by the model, not screenshots to keep with the reply. */
export const PICTURE_READING_TOOLS = new Set([
  "read_file",
  "web_fetch",
  "loom_canvas_query",
  "loom_library",
  "loom_inspiration",
  "loom_webpage",
]);

type ToolResultImage = Extract<AgentToolResultContent, { type: "image" }>;

const DEFAULT_MULTI_IMAGE_MAX = 4;
const DEFAULT_MULTI_IMAGE_MAX_EDGE = 1024;

export interface MultiToolImageInput {
  readonly label: string;
  readonly bytes: Uint8Array;
}

export interface EncodedToolImagePreview {
  readonly index: number;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

/** Whether these bytes are a picture a tool can show the model (PNG, JPEG, GIF or WebP). */
export function isToolImage(bytes: Uint8Array): boolean {
  return detectImageMimeType(bytes) !== undefined;
}

/**
 * A tool result that hands the model the picture itself, scaled to fit and re-encoded as PNG or
 * JPEG, with `details` as its text. A model that takes text only gets a short note instead, and
 * only `details` (never the pixels) is what callers store.
 */
export async function imageToolResult(
  bytes: Uint8Array,
  details: Record<string, unknown>,
  modelSeesImages: boolean,
): Promise<AgentToolExecutionResult | ({ error: string } & Record<string, unknown>)> {
  const format = detectImageMimeType(bytes);
  if (!format) return { ...details, error: IMAGE_UNREADABLE };
  if (!modelSeesImages) return { ...details, mimeType: format, error: IMAGE_MODEL_CANNOT_SEE };
  const image = await encodeForModel(bytes, format);
  if (!image) return { ...details, mimeType: format, error: IMAGE_UNREADABLE };
  const described = {
    ...details,
    mimeType: format,
    width: image.width,
    height: image.height,
    ...(image.scaled ? { scaledTo: `${image.sentWidth}x${image.sentHeight}` } : {}),
  };
  return {
    kind: "agent_tool_result",
    content: [
      { type: "text", text: JSON.stringify(described) },
      { type: "image", data: image.data.toString("base64"), mimeType: image.mimeType },
    ],
    details: described,
  };
}

/**
 * A tool result that hands the model multiple reference/inspection pictures alongside JSON `details`.
 * Falls back cleanly to plain `details` if the model cannot see images or no valid images decode.
 */
export async function multiImageToolResult(
  images: readonly MultiToolImageInput[],
  details: Record<string, unknown>,
  modelSeesImages: boolean,
  options?: { readonly maxImages?: number; readonly maxEdge?: number },
): Promise<AgentToolExecutionResult | Record<string, unknown>> {
  if (!modelSeesImages || images.length === 0) return details;
  const maxImages = Math.max(1, Math.min(6, options?.maxImages ?? DEFAULT_MULTI_IMAGE_MAX));
  const maxEdge = Math.max(
    256,
    Math.min(TOOL_IMAGE_MAX_EDGE, options?.maxEdge ?? DEFAULT_MULTI_IMAGE_MAX_EDGE),
  );
  const encodedParts: ToolResultImage[] = [];
  const visualPreviews: EncodedToolImagePreview[] = [];

  for (const item of images) {
    if (encodedParts.length >= maxImages) break;
    const format = detectImageMimeType(item.bytes);
    if (!format) continue;
    const encoded = await encodeForModel(item.bytes, format, maxEdge);
    if (!encoded) continue;
    encodedParts.push({
      type: "image",
      data: encoded.data.toString("base64"),
      mimeType: encoded.mimeType,
    });
    visualPreviews.push({
      index: encodedParts.length,
      label: item.label,
      width: encoded.width,
      height: encoded.height,
    });
  }

  if (encodedParts.length === 0) return details;
  const described = { ...details, visualPreviews };
  return {
    kind: "agent_tool_result",
    content: [{ type: "text", text: JSON.stringify(described) }, ...encodedParts],
    details: described,
  };
}

/**
 * Prepare a stored image attachment or screenshot for a model turn. Images that already fit
 * within MODEL_IMAGE_MAX_BASE64_BYTES pass through unchanged (with magic-byte MIME detection);
 * larger images are scaled and re-encoded through encodeForModel, and an oversized image that
 * cannot be decoded is omitted rather than sent raw to fail the turn.
 */
export async function prepareImageForModel(
  bytes: Uint8Array,
  declaredMimeType: AttachmentImageMimeType,
): Promise<{ data: Uint8Array; mimeType: AttachmentImageMimeType } | undefined> {
  const format = detectImageMimeType(bytes);
  if (bytes.byteLength <= MODEL_IMAGE_MAX_RAW_BYTES) {
    return { data: bytes, mimeType: format ?? declaredMimeType };
  }
  if (!format) {
    getLogger().warn("model_image.oversized_unrecognized", {
      "image.bytes": bytes.byteLength,
      "image.declared_mime_type": declaredMimeType,
    });
    return undefined;
  }
  const encoded = await encodeForModel(bytes, format);
  if (!encoded) return undefined;
  return { data: encoded.data, mimeType: encoded.mimeType };
}

const TALL_REFERENCE_ASPECT_RATIO = 2.2;
const DEFAULT_TALL_SLICE_WIDTH = 1024;
const DEFAULT_TALL_SLICE_HEIGHT_RATIO = 1.45;

export interface NormalizedReferenceImageSlice {
  readonly data: Uint8Array;
  readonly mimeType: AttachmentImageMimeType;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly sliceRole: "full" | "hero-top" | "mid-section";
}

/**
 * Normalizes a reference image for multimodal models while protecting tall full-page webpage
 * screenshots from being crushed into unreadable `184x1024` vertical noodles.
 *
 * - Regular images (`height / width <= 2.2`): scaled normally to `<= maxEdge`.
 * - Tall vertical screenshots (`height / width > 2.2`): scaled to crisp `maxEdge` width
 *   (`1024px`) and sliced into up to `maxSlices` readable viewports (Hero top + core mid section).
 */
export async function normalizeReferenceImageSlicesForModel(
  bytes: Uint8Array,
  declaredMimeType: AttachmentImageMimeType,
  options?: {
    readonly maxEdge?: number | undefined;
    readonly maxSlices?: number | undefined;
    readonly allowInTests?: boolean | undefined;
  },
): Promise<readonly NormalizedReferenceImageSlice[]> {
  const maxEdge = options?.maxEdge ?? DEFAULT_TALL_SLICE_WIDTH;
  const maxSlices = Math.max(1, Math.min(3, options?.maxSlices ?? 2));
  const format = detectImageMimeType(bytes) ?? declaredMimeType;
  if (process.env.VITEST && !options?.allowInTests) {
    return [{ data: bytes, mimeType: format, sliceRole: "full" }];
  }

  try {
    const { default: sharp } = await import("sharp");
    const source = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: false }).rotate();
    const metadata = await source.metadata();
    const swapped = (metadata.orientation ?? 1) >= 5;
    const width = (swapped ? metadata.height : metadata.width) ?? 0;
    const height = (swapped ? metadata.width : metadata.height) ?? 0;
    if (width < 1 || height < 1) {
      return [{ data: bytes, mimeType: format, sliceRole: "full" }];
    }

    // Tall webpage screenshot guard: preserve crisp 1024px width via viewport slicing!
    if (height / width > TALL_REFERENCE_ASPECT_RATIO) {
      const targetWidth = Math.min(width, maxEdge);
      const scaledHeight = Math.max(1, Math.round((height * targetWidth) / width));
      const sliceHeight = Math.min(
        scaledHeight,
        Math.round(targetWidth * DEFAULT_TALL_SLICE_HEIGHT_RATIO),
      );
      const resizedBuffer = await source
        .resize({ width: targetWidth, withoutEnlargement: true })
        .png()
        .toBuffer();

      const slicePlans: Array<{ readonly top: number; readonly role: "hero-top" | "mid-section" }> =
        [{ top: 0, role: "hero-top" }];
      if (maxSlices >= 2 && scaledHeight > Math.round(sliceHeight * 1.35)) {
        const midTop = Math.min(
          scaledHeight - sliceHeight,
          Math.max(sliceHeight, Math.round((scaledHeight - sliceHeight) * 0.42)),
        );
        slicePlans.push({ top: midTop, role: "mid-section" });
      }

      const slices: NormalizedReferenceImageSlice[] = [];
      for (const plan of slicePlans) {
        const cropped = await sharp(resizedBuffer)
          .extract({
            left: 0,
            top: plan.top,
            width: targetWidth,
            height: Math.min(sliceHeight, scaledHeight - plan.top),
          })
          .flatten({ background: "#ffffff" })
          .jpeg({ quality: 84 })
          .toBuffer({ resolveWithObject: true });
        slices.push({
          data: new Uint8Array(cropped.data),
          mimeType: "image/jpeg",
          width: cropped.info.width,
          height: cropped.info.height,
          sliceRole: plan.role,
        });
      }
      if (slices.length > 0) return slices;
    }

    // Normal aspect ratio image: pass through or scale cleanly
    if (
      (format === "image/jpeg" || format === "image/png") &&
      bytes.byteLength <= MODEL_IMAGE_MAX_RAW_BYTES &&
      Math.max(width, height) <= maxEdge
    ) {
      return [{ data: bytes, mimeType: format, width, height, sliceRole: "full" }];
    }
    const encoded = await encodeForModel(bytes, format, maxEdge);
    if (!encoded) {
      return [{ data: bytes, mimeType: format, width, height, sliceRole: "full" }];
    }
    return [
      {
        data: new Uint8Array(encoded.data),
        mimeType: encoded.mimeType,
        width: encoded.sentWidth,
        height: encoded.sentHeight,
        sliceRole: "full",
      },
    ];
  } catch {
    return [{ data: bytes, mimeType: format, sliceRole: "full" }];
  }
}

/**
 * Normalizes reference images (especially `.webp` inspiration assets) into provider-universal
 * PNG/JPEG (`<= maxEdge`) before passing them in `currentTurnImages` to sub-models.
 * Some OpenAI-compatible/xAI vision gateways reject raw `image/webp` payloads.
 */
export async function normalizeReferenceImageForModel(
  bytes: Uint8Array,
  declaredMimeType: AttachmentImageMimeType,
  maxEdge: number = DEFAULT_MULTI_IMAGE_MAX_EDGE,
): Promise<{ data: Uint8Array; mimeType: AttachmentImageMimeType }> {
  const format = detectImageMimeType(bytes) ?? declaredMimeType;
  if (
    process.env.VITEST ||
    ((format === "image/jpeg" || format === "image/png") &&
      bytes.byteLength <= MODEL_IMAGE_MAX_RAW_BYTES)
  ) {
    return { data: bytes, mimeType: format };
  }
  const encoded = await encodeForModel(bytes, format, maxEdge);
  if (!encoded) {
    return { data: bytes, mimeType: format };
  }
  return { data: new Uint8Array(encoded.data), mimeType: encoded.mimeType };
}

async function encodeForModel(
  bytes: Uint8Array,
  format: string,
  maxEdge: number = TOOL_IMAGE_MAX_EDGE,
): Promise<
  | {
      data: Buffer;
      mimeType: ToolResultImage["mimeType"];
      width: number;
      height: number;
      sentWidth: number;
      sentHeight: number;
      scaled: boolean;
    }
  | undefined
> {
  try {
    // sharp is a native addon; load it inside the try so a missing binary degrades cleanly.
    const { default: sharp } = await import("sharp");
    // An animation is shown by its first frame.
    const source = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: false }).rotate();
    const metadata = await source.metadata();
    // EXIF orientations 5 to 8 swap the stored width and height.
    const swapped = (metadata.orientation ?? 1) >= 5;
    const width = (swapped ? metadata.height : metadata.width) ?? 0;
    const height = (swapped ? metadata.width : metadata.height) ?? 0;
    if (width < 1 || height < 1) return undefined;
    const resized = source.resize(maxEdge, maxEdge, {
      fit: "inside",
      withoutEnlargement: true,
    });
    let output: { data: Buffer; info: { width: number; height: number } } | undefined;
    let mimeType: ToolResultImage["mimeType"] = "image/png";
    if (format === "image/png" || metadata.hasAlpha) {
      output = await resized.clone().png().toBuffer({ resolveWithObject: true });
      if (output.data.byteLength > PNG_OUTPUT_MAX_BYTES) output = undefined;
    }
    if (!output) {
      mimeType = "image/jpeg";
      for (const quality of JPEG_FALLBACK_QUALITIES) {
        const candidate = await resized
          .clone()
          .flatten({ background: "#ffffff" })
          .jpeg({ quality })
          .toBuffer({ resolveWithObject: true });
        if (candidate.data.byteLength <= MODEL_IMAGE_MAX_RAW_BYTES) {
          output = candidate;
          break;
        }
      }
      if (!output) return undefined;
    }
    return {
      data: output.data,
      mimeType,
      width,
      height,
      sentWidth: output.info.width,
      sentHeight: output.info.height,
      scaled: output.info.width !== width || output.info.height !== height,
    };
  } catch (error) {
    // Truncated, corrupt or over the pixel limit. Logged so a broken decoder shows as one.
    getLogger().warn("tool_image.decode_failed", { error, "image.format": format });
    return undefined;
  }
}
