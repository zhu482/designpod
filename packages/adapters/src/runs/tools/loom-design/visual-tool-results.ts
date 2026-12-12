import { existsSync, readFileSync, statSync } from "node:fs";
import type { DesignSystemAsset } from "@designpod/canvas-contracts/design-system";
import type { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { AgentInputImage } from "@designpod/adapter-kit";
import { detectImageMimeType } from "../../../media/image-mime-type.js";

const MAX_PREVIEW_BYTES = 6 * 1024 * 1024;
const DEFAULT_FETCH_TIMEOUT_MS = 3_000;

export interface PersonalAssetPreviewResult {
  readonly bytes?: Uint8Array;
  readonly mime?: string;
  readonly textExcerpt?: string;
}

/**
 * Loads either visual bytes (for images) or a short text excerpt (for docs/html/slides/csv)
 * from a Personal Library asset without throwing on missing or oversized blobs.
 */
export function loadPersonalAssetPreview(
  store: LoomPersonalAssetStore,
  assetId: string,
): PersonalAssetPreviewResult {
  try {
    const { version, bytes } = store.content(assetId);
    if (!bytes || bytes.byteLength === 0) return {};
    const mime = version.mime || "";
    const detected = detectImageMimeType(bytes);
    if (detected || mime.startsWith("image/")) {
      if (bytes.byteLength > MAX_PREVIEW_BYTES || !detected) return {};
      return { bytes: new Uint8Array(bytes), mime: detected };
    }
    if (
      mime.startsWith("text/") ||
      mime === "application/json" ||
      /\.(?:md|markdown|txt|html?|csv|tsv|json)$/i.test(version.filename)
    ) {
      const textExcerpt = bytes
        .subarray(0, 2400)
        .toString("utf8")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 480);
      return textExcerpt ? { textExcerpt, mime } : {};
    }
    return {};
  } catch {
    return {};
  }
}

/**
 * Safely reads a local PNG/JPEG/WebP/GIF screenshot file from disk (<= 6MB).
 */
export function loadLocalImageFileBytes(absPath: string | undefined): Uint8Array | undefined {
  if (!absPath) return undefined;
  try {
    if (!existsSync(absPath)) return undefined;
    const stat = statSync(absPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_PREVIEW_BYTES) return undefined;
    const buf = readFileSync(absPath);
    return detectImageMimeType(buf) ? new Uint8Array(buf) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolves cover image bytes for a Design System (local cache/mirror in production, local disk only in VITEST).
 */
export async function loadDesignSystemCoverBytes(
  store: LoomDesignSystemStore,
  coverImageUrl: string | undefined,
): Promise<Uint8Array | undefined> {
  if (!coverImageUrl?.trim()) return undefined;
  try {
    const localPath = process.env.VITEST
      ? store.resolveLocalMediaPath(coverImageUrl)
      : await Promise.race([
          store.resolveOrFetchLocalMediaPath(coverImageUrl),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), DEFAULT_FETCH_TIMEOUT_MS)),
        ]);
    return loadLocalImageFileBytes(localPath ?? undefined);
  } catch {
    return undefined;
  }
}

function extractLastPathSegment(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const clean = url.split(/[?#]/)[0]?.trim();
  if (!clean) return undefined;
  const seg = clean.split("/").filter(Boolean).at(-1);
  if (!seg) return undefined;
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

/**
 * Loads cached or mirrored preview image bytes for gallery, web, or brand inspiration items.
 * Never makes outbound network calls during VITEST runs.
 */
export async function loadInspirationItemImageBytes(
  inspirationService: LoomInspirationService,
  item: {
    readonly id?: string;
    readonly imagePath?: string | null | undefined;
    readonly thumbnailUrl?: string | null | undefined;
    readonly imageUrl?: string | null | undefined;
    readonly fallbackUrl?: string | null | undefined;
    readonly kind: "gallery" | "web" | "brand" | "dataviz" | "slides";
  },
): Promise<Uint8Array | undefined> {
  const resolveLocalFilename = (): string | undefined =>
    extractLastPathSegment(item.imagePath ?? undefined) ??
    extractLastPathSegment(item.thumbnailUrl ?? undefined);
  try {
    if (item.kind === "web") {
      const filename = resolveLocalFilename();
      if (filename) {
        const res = await withTimeout(
          inspirationService.getWebInspirationImage(filename),
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (res?.body && res.body.byteLength > 0 && res.body.byteLength <= MAX_PREVIEW_BYTES) {
          return new Uint8Array(res.body);
        }
      }
    }

    if (item.kind === "brand") {
      const filename = resolveLocalFilename();
      if (filename) {
        const res = await withTimeout(
          inspirationService.getBrandInspirationImage(filename),
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (res?.body && res.body.byteLength > 0 && res.body.byteLength <= MAX_PREVIEW_BYTES) {
          return new Uint8Array(res.body);
        }
      }
    }

    if (item.kind === "dataviz") {
      const filename = resolveLocalFilename();
      if (filename) {
        const res = await withTimeout(
          inspirationService.getDatavizInspirationImage(filename),
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (res?.body && res.body.byteLength > 0 && res.body.byteLength <= MAX_PREVIEW_BYTES) {
          return new Uint8Array(res.body);
        }
      }
    }

    if (item.kind === "slides") {
      const filename = resolveLocalFilename();
      if (filename) {
        const res = await withTimeout(
          inspirationService.getSlidesInspirationImage(filename),
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (res?.body && res.body.byteLength > 0 && res.body.byteLength <= MAX_PREVIEW_BYTES) {
          return new Uint8Array(res.body);
        }
      }
    }

    if (item.kind === "gallery") {
      const thumbUrl = item.thumbnailUrl ?? "";
      const key = extractLastPathSegment(thumbUrl);
      if (key && thumbUrl.includes("/thumbs/jimeng/")) {
        const res = await withTimeout(
          inspirationService.resolveThumb("jimeng", key),
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (res?.body && res.body.byteLength > 0 && res.body.byteLength <= MAX_PREVIEW_BYTES) {
          return new Uint8Array(res.body);
        }
      }
      if (key && thumbUrl.includes("/thumbs/gallery/")) {
        const res = await withTimeout(
          inspirationService.resolveThumb("gallery", key),
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (res?.body && res.body.byteLength > 0 && res.body.byteLength <= MAX_PREVIEW_BYTES) {
          return new Uint8Array(res.body);
        }
      }
    }

    if (process.env.VITEST) return undefined;

    const remoteUrl =
      (item.imageUrl && /^https?:\/\//i.test(item.imageUrl) ? item.imageUrl : undefined) ??
      (item.thumbnailUrl && /^https?:\/\//i.test(item.thumbnailUrl)
        ? item.thumbnailUrl
        : undefined) ??
      (item.fallbackUrl && /^https?:\/\//i.test(item.fallbackUrl) ? item.fallbackUrl : undefined);
    const jimengId = item.id?.startsWith("jimeng:") ? item.id.slice("jimeng:".length) : undefined;
    if (!remoteUrl && !jimengId) return undefined;

    const fetched = await withTimeout(
      inspirationService.getOriginalImageBuffer({
        url: remoteUrl ?? "",
        ...(jimengId ? { itemId: jimengId } : {}),
        ...(item.fallbackUrl ? { fallbackUrl: item.fallbackUrl } : {}),
      }),
      DEFAULT_FETCH_TIMEOUT_MS,
    );
    if (
      fetched?.body &&
      fetched.body.byteLength > 0 &&
      fetched.body.byteLength <= MAX_PREVIEW_BYTES &&
      detectImageMimeType(fetched.body)
    ) {
      return new Uint8Array(fetched.body);
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export interface DesignSystemReferenceImagesResult {
  readonly images: readonly AgentInputImage[];
  readonly hasHeroCover: boolean;
  readonly hasFullPageSlices: boolean;
  readonly sliceLabels: readonly string[];
}

function isFullPagePreviewFrame(frame: { readonly url: string; readonly label?: string }): boolean {
  return /fullpage|full-page/i.test(frame.url) || /全站长图|全站完整/.test(frame.label ?? "");
}

/**
 * Slices a tall full-page screenshot (e.g. 1440×8000 WebP) into 1–2 readable 1024px-wide WebP
 * views (mid-page section cadence + lower CTA/footer craft) so multimodal LLMs can actually read
 * the typography, card surfaces, and spacing below the fold instead of downscaling a 1:8 strip
 * into an unreadable blur.
 */
export async function sliceFullPageScreenshotForVision(
  rawBytes: Uint8Array,
): Promise<
  readonly { readonly name: string; readonly label: string; readonly data: Uint8Array }[]
> {
  try {
    const { default: sharp } = await import("sharp");
    const meta = await sharp(rawBytes, {
      limitInputPixels: 120_000_000,
      animated: false,
    }).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width <= 0 || height <= 0) return [];

    const targetWidth = Math.min(1024, width);
    // Already compact full-page capture: resize cleanly to 1 readable frame
    if (height <= width * 2.2) {
      const buf = await sharp(rawBytes, { limitInputPixels: 120_000_000, animated: false })
        .resize({ width: targetWidth, withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      return [
        {
          name: "ds-ref-fullpage.webp",
          label: "全站完整参考图（整页节奏与页脚）",
          data: new Uint8Array(buf),
        },
      ];
    }

    const slices: Array<{ name: string; label: string; data: Uint8Array }> = [];
    const sliceHeight = Math.min(height, Math.round(width * 1.25));
    // Slice 1: Mid-page cadence (~28% down, skipping the hero already covered by coverImageUrl)
    const midTop = Math.min(
      Math.max(0, height - sliceHeight),
      Math.max(Math.round(width * 0.55), Math.round(height * 0.28)),
    );
    const midBuf = await sharp(rawBytes, { limitInputPixels: 120_000_000, animated: false })
      .extract({ left: 0, top: midTop, width, height: sliceHeight })
      .resize({ width: targetWidth, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    slices.push({
      name: "ds-ref-midpage.webp",
      label: "中段区块节奏、网格与卡片材质参考",
      data: new Uint8Array(midBuf),
    });

    // Slice 2: Lower sections + CTA + Footer (only when meaningfully below the mid slice)
    const footerHeight = Math.min(height, Math.round(width * 1.15));
    const footerTop = Math.max(0, height - footerHeight);
    if (footerTop > midTop + Math.round(sliceHeight * 0.45)) {
      const footerBuf = await sharp(rawBytes, { limitInputPixels: 120_000_000, animated: false })
        .extract({ left: 0, top: footerTop, width, height: footerHeight })
        .resize({ width: targetWidth, withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      slices.push({
        name: "ds-ref-footer.webp",
        label: "底部收口、行动召唤区与页脚密度参考",
        data: new Uint8Array(footerBuf),
      });
    }

    return slices;
  } catch {
    return [];
  }
}

/**
 * Loads the intact full-page screenshot for a bound Design System directly (no slicing, no separate
 * hero cover) so generation and review models see the complete page cadence in one image.
 * Falls back to `coverImageUrl` only when the Design System has no full-page frame stored.
 */
export async function prepareDesignSystemReferenceImages(
  store: LoomDesignSystemStore,
  asset: Pick<DesignSystemAsset, "coverImageUrl" | "previewFrames"> | undefined,
  options?: { readonly maxImages?: number },
): Promise<DesignSystemReferenceImagesResult> {
  if (!asset) {
    return { images: [], hasHeroCover: false, hasFullPageSlices: false, sliceLabels: [] };
  }
  const maxImages = Math.max(1, options?.maxImages ?? 1);
  const images: AgentInputImage[] = [];
  const sliceLabels: string[] = [];
  let hasHeroCover = false;
  let hasFullPageSlices = false;

  const resolveMediaBytes = async (
    rawUrl: string | undefined,
  ): Promise<{ bytes: Uint8Array; mime: AgentInputImage["mimeType"] } | undefined> => {
    if (!rawUrl) return undefined;
    try {
      const localPath = process.env.VITEST
        ? store.resolveLocalMediaPath(rawUrl)
        : await store.resolveOrFetchLocalMediaPath(rawUrl);
      if (!localPath) return undefined;
      const bytes = loadLocalImageFileBytes(localPath);
      if (!bytes) return undefined;
      const mime = detectImageMimeType(bytes);
      if (!mime) return undefined;
      return { bytes, mime };
    } catch {
      return undefined;
    }
  };

  const extForMime = (mime: AgentInputImage["mimeType"]): string =>
    mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "webp";

  // Primary: send ONLY the single intact full-page screenshot (no slicing, no separate hero cover)
  const fullPageFrame = asset.previewFrames?.find(
    (frame) => isFullPagePreviewFrame(frame) && Boolean(frame.url),
  );
  if (fullPageFrame && images.length < maxImages) {
    const fullPage = await resolveMediaBytes(fullPageFrame.url);
    if (fullPage) {
      const name = `ds-ref-fullpage.${extForMime(fullPage.mime)}`;
      images.push({
        name,
        mimeType: fullPage.mime,
        data: fullPage.bytes,
      });
      sliceLabels.push(
        `\`${name}\`：全站完整长图参考（完整首屏构图、中段区块节奏、卡片材质与页脚收口）`,
      );
      hasFullPageSlices = true;
      return { images, hasHeroCover, hasFullPageSlices, sliceLabels };
    }
  }

  // Fallback only when no full-page frame exists on this Design System
  if (asset.coverImageUrl && images.length < maxImages) {
    const hero = await resolveMediaBytes(asset.coverImageUrl);
    if (hero) {
      const name = `ds-ref-cover.${extForMime(hero.mime)}`;
      images.push({
        name,
        mimeType: hero.mime,
        data: hero.bytes,
      });
      sliceLabels.push(`\`${name}\`：封面参考图（该设计系统暂无全站长图，使用封面图兜底）`);
      hasHeroCover = true;
    }
  }

  return { images, hasHeroCover, hasFullPageSlices, sliceLabels };
}
