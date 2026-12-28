import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type {
  DeckReadingMode,
  ReferenceFidelityTarget,
  WebpageAuditIssue,
} from "@designpod/studio-engine/web-design";
import {
  auditRenderedDeckHtml,
  auditRenderedWebpageHtml,
} from "@designpod/studio-engine/web-design";
import type { SlideOutline } from "./slide-outline.js";
import { checkDeckAgainstOutline } from "./slide-outline.js";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export interface ArtifactAuditSnapshot {
  readonly issues: readonly WebpageAuditIssue[];
  /** Rendered PNGs for the multimodal evaluator, in reading order. */
  readonly screenshots: readonly AgentInputImage[];
  /** Representative screenshot kept as the card's visual anchor. */
  readonly primaryShotPath?: string | undefined;
}

function loadPng(filePath: string | undefined, name: string): AgentInputImage | undefined {
  if (!filePath || !existsSync(filePath)) return undefined;
  try {
    const buf = readFileSync(filePath);
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) return undefined;
    return { name, mimeType: "image/png", data: new Uint8Array(buf) };
  } catch {
    return undefined;
  }
}

/**
 * Slices tall rendered webpage screenshots (e.g. 1440×5500px) into readable 1024px-wide WebP
 * viewport bands (hero + mid + lower) plus a top mobile frame so the multimodal evaluator can
 * inspect actual text contrast, overlap, and alignment below the fold instead of a blurred strip.
 */
export async function sliceRenderedWebpageScreenshotsForVision(input: {
  readonly desktopBytes?: Uint8Array | undefined;
  readonly mobileBytes?: Uint8Array | undefined;
}): Promise<readonly AgentInputImage[]> {
  const results: AgentInputImage[] = [];
  let sharpMod: typeof import("sharp")["default"] | undefined;
  try {
    const loaded = await import("sharp");
    sharpMod = loaded.default;
  } catch {
    sharpMod = undefined;
  }

  if (input.desktopBytes && input.desktopBytes.byteLength > 0) {
    let slicedDesktop = false;
    if (sharpMod) {
      try {
        const meta = await sharpMod(input.desktopBytes, {
          limitInputPixels: 120_000_000,
          animated: false,
        }).metadata();
        const width = meta.width ?? 0;
        const height = meta.height ?? 0;
        if (width > 0 && height > 0) {
          const targetWidth = Math.min(1024, width);
          if (height > width * 1.9) {
            const bandHeight = Math.min(height, Math.round(width * 1.15));
            const heroBuf = await sharpMod(input.desktopBytes, {
              limitInputPixels: 120_000_000,
              animated: false,
            })
              .extract({ left: 0, top: 0, width, height: bandHeight })
              .resize({ width: targetWidth, withoutEnlargement: true })
              .webp({ quality: 84 })
              .toBuffer();
            results.push({
              name: "rendered-desktop-hero.webp",
              mimeType: "image/webp",
              data: new Uint8Array(heroBuf),
            });

            const midTop = Math.min(
              Math.max(0, height - bandHeight),
              Math.max(Math.round(bandHeight * 0.85), Math.round((height - bandHeight) * 0.5)),
            );
            if (midTop > Math.round(bandHeight * 0.35)) {
              const midBuf = await sharpMod(input.desktopBytes, {
                limitInputPixels: 120_000_000,
                animated: false,
              })
                .extract({ left: 0, top: midTop, width, height: bandHeight })
                .resize({ width: targetWidth, withoutEnlargement: true })
                .webp({ quality: 84 })
                .toBuffer();
              results.push({
                name: "rendered-desktop-mid.webp",
                mimeType: "image/webp",
                data: new Uint8Array(midBuf),
              });
            }

            const lowerTop = Math.max(0, height - bandHeight);
            if (lowerTop > midTop + Math.round(bandHeight * 0.35)) {
              const lowerBuf = await sharpMod(input.desktopBytes, {
                limitInputPixels: 120_000_000,
                animated: false,
              })
                .extract({ left: 0, top: lowerTop, width, height: bandHeight })
                .resize({ width: targetWidth, withoutEnlargement: true })
                .webp({ quality: 84 })
                .toBuffer();
              results.push({
                name: "rendered-desktop-lower.webp",
                mimeType: "image/webp",
                data: new Uint8Array(lowerBuf),
              });
            }
            slicedDesktop = true;
          }
        }
      } catch {
        // Fall back to intact raw PNG if sharp fails on unexpected bytes
      }
    }
    if (!slicedDesktop) {
      results.push({
        name: "rendered-primary.png",
        mimeType: "image/png",
        data: input.desktopBytes,
      });
    }
  }

  if (input.mobileBytes && input.mobileBytes.byteLength > 0) {
    let slicedMobile = false;
    if (sharpMod) {
      try {
        const meta = await sharpMod(input.mobileBytes, {
          limitInputPixels: 120_000_000,
          animated: false,
        }).metadata();
        const width = meta.width ?? 0;
        const height = meta.height ?? 0;
        if (width > 0 && height > width * 2.6) {
          const topHeight = Math.min(height, Math.round(width * 2.4));
          const buf = await sharpMod(input.mobileBytes, {
            limitInputPixels: 120_000_000,
            animated: false,
          })
            .extract({ left: 0, top: 0, width, height: topHeight })
            .webp({ quality: 84 })
            .toBuffer();
          results.push({
            name: "rendered-mobile-top.webp",
            mimeType: "image/webp",
            data: new Uint8Array(buf),
          });
          slicedMobile = true;
        }
      } catch {
        // Fall back to intact raw PNG
      }
    }
    if (!slicedMobile) {
      results.push({
        name: "rendered-secondary.png",
        mimeType: "image/png",
        data: input.mobileBytes,
      });
    }
  }

  return results;
}

/**
 * One audit entry for both artifact kinds: webpages get the desktop + mobile pass, decks get the
 * per-slide pass (every slide measured, representative slides screenshotted) plus the outline check.
 */
export async function runArtifactAudit(input: {
  readonly format: "webpage" | "presentation";
  readonly html: string;
  readonly cardKey: string;
  readonly workspacePath?: string | undefined;
  readonly referenceFidelityTarget?: ReferenceFidelityTarget | undefined;
  readonly deckMode?: DeckReadingMode | undefined;
  readonly designSystemMarkdown?: string | undefined;
  readonly slideOutline?: SlideOutline | undefined;
  readonly isMobileApp?: boolean | undefined;
}): Promise<ArtifactAuditSnapshot> {
  const previewDir = input.workspacePath
    ? path.join(input.workspacePath, ".loom", "artifact-previews")
    : undefined;
  // Preserve distinguishing suffixes (e.g. `-after` / `-recheck`) even for long cardIds and
  // tag each audit run with a short nonce so failed screenshots never reuse a stale PNG.
  const cleanCardKey = input.cardKey.replace(/[^a-zA-Z0-9._-]/g, "_") || "card";
  const suffixMatch = /-(after|recheck)$/.exec(cleanCardKey);
  const baseKey = suffixMatch
    ? cleanCardKey.slice(0, -suffixMatch[0].length).slice(0, 44)
    : cleanCardKey.slice(0, 48);
  const key = `${baseKey}${suffixMatch?.[0] ?? ""}-${randomBytes(3).toString("hex")}`;
  const baseDir = input.workspacePath ? { baseDir: input.workspacePath } : {};
  if (previewDir) mkdirSync(previewDir, { recursive: true });

  if (input.format === "presentation") {
    const tempShotDir = previewDir ? undefined : mkdtempSync(path.join(tmpdir(), "loom-deck-qa-"));
    const screenshotDir = previewDir ? path.join(previewDir, `${key}-deck`) : tempShotDir!;
    try {
      const report = await auditRenderedDeckHtml(input.html, {
        mode: input.deckMode,
        ...(input.designSystemMarkdown ? { designSystemMarkdown: input.designSystemMarkdown } : {}),
        screenshotDir,
        maxScreenshots: 12,
        ...baseDir,
      });
      const outlineIssues = input.slideOutline
        ? checkDeckAgainstOutline(input.html, input.slideOutline)
        : [];
      const screenshots = report.screenshots
        .map((shot) => loadPng(shot.path, `slide-${String(shot.slide).padStart(2, "0")}.png`))
        .filter((img): img is AgentInputImage => Boolean(img));
      const coverShot = report.screenshots.find((shot) => shot.slide === 1)?.path;
      return {
        issues: [...report.issues, ...outlineIssues],
        screenshots,
        primaryShotPath: previewDir ? coverShot : undefined,
      };
    } finally {
      if (tempShotDir) {
        rmSync(tempShotDir, { recursive: true, force: true });
      }
    }
  }

  const primary = previewDir ? path.join(previewDir, `${key}-desktop.png`) : undefined;
  const secondary = previewDir ? path.join(previewDir, `${key}-mobile.png`) : undefined;
  if (primary && existsSync(primary)) {
    try {
      unlinkSync(primary);
    } catch {
      // Ignore cleanup errors
    }
  }
  if (secondary && existsSync(secondary)) {
    try {
      unlinkSync(secondary);
    } catch {
      // Ignore cleanup errors
    }
  }
  const audit = await auditRenderedWebpageHtml(input.html, {
    desktopScreenshotPath: primary,
    mobileScreenshotPath: secondary,
    checkMobile: true,
    ...baseDir,
    ...(input.referenceFidelityTarget ? { referenceTarget: input.referenceFidelityTarget } : {}),
  });
  const rawDesktop = input.isMobileApp
    ? undefined
    : loadPng(audit.desktopScreenshotPath, "rendered-primary.png");
  const rawMobile = loadPng(
    audit.mobileScreenshotPath ?? audit.tabletScreenshotPath,
    input.isMobileApp ? "rendered-primary.png" : "rendered-secondary.png",
  );
  const screenshots = await sliceRenderedWebpageScreenshotsForVision({
    desktopBytes: rawDesktop?.data,
    mobileBytes: rawMobile?.data,
  });
  return {
    issues: audit.issues,
    screenshots,
    primaryShotPath: input.isMobileApp
      ? (audit.mobileScreenshotPath ?? audit.desktopScreenshotPath)
      : audit.desktopScreenshotPath,
  };
}

export interface CanvasThumbnailSeedStore {
  resolveSafeFilePath(agentId: string, relPath: string): Promise<string>;
  writeThumbnail(
    agentId: string,
    relPath: string,
    mtimeMs: number,
    jpegBytes: Buffer,
    variant?: string,
  ): Promise<string>;
}

/**
 * Single-capture thumbnail cache seeder: converts the audit PNG already captured during L5
 * verification into compressed JPEG cache entries (`hero` + `canvas-1440` for webpages, or
 * `presentation` for slide decks) keyed by the saved HTML file's real on-disk `mtimeMs`,
 * eliminating a duplicate headless Chromium render when the canvas loads the card.
 */
export async function seedCanvasThumbnailCacheFromAuditShot(input: {
  readonly canvasStore: CanvasThumbnailSeedStore;
  readonly agentId: string;
  readonly relPath: string;
  readonly format: "webpage" | "presentation";
  readonly anchorScreenshotPath?: string | undefined;
  /** Exact `mtimeMs` returned when the audited HTML was persisted; skips seeding if a concurrent writer (e.g. late-media backfill) updated the file in the meantime. */
  readonly expectedMtimeMs?: number | undefined;
}): Promise<boolean> {
  if (!input.anchorScreenshotPath || !existsSync(input.anchorScreenshotPath)) return false;
  try {
    const absHtmlPath = await input.canvasStore.resolveSafeFilePath(input.agentId, input.relPath);
    if (!existsSync(absHtmlPath)) return false;
    const mtimeMs = statSync(absHtmlPath).mtimeMs;
    if (
      typeof input.expectedMtimeMs === "number" &&
      Math.floor(mtimeMs) !== Math.floor(input.expectedMtimeMs)
    ) {
      return false;
    }
    const pngBytes = readFileSync(input.anchorScreenshotPath);
    if (pngBytes.byteLength === 0) return false;

    const loaded = await import("sharp");
    const sharpMod = loaded.default;
    const meta = await sharpMod(pngBytes, {
      limitInputPixels: 120_000_000,
      animated: false,
    }).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width <= 0 || height <= 0) return false;

    if (input.format === "presentation") {
      const jpegBuf = await sharpMod(pngBytes, {
        limitInputPixels: 120_000_000,
        animated: false,
      })
        .resize({ width: Math.min(1280, width), withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer();
      await input.canvasStore.writeThumbnail(
        input.agentId,
        input.relPath,
        mtimeMs,
        jpegBuf,
        "presentation",
      );
      return true;
    }

    // Never seed desktop 1440px webpage cache entries from a narrow mobile screenshot.
    if (width < 1000) return false;

    const heroHeight = Math.min(height, 900);
    const canvasHeight = Math.min(height, 12_000);
    const [heroBuf, canvasBuf] = await Promise.all([
      sharpMod(pngBytes, { limitInputPixels: 120_000_000, animated: false })
        .extract({ left: 0, top: 0, width, height: heroHeight })
        .jpeg({ quality: 80 })
        .toBuffer(),
      sharpMod(pngBytes, { limitInputPixels: 120_000_000, animated: false })
        .extract({ left: 0, top: 0, width, height: canvasHeight })
        .jpeg({ quality: 78 })
        .toBuffer(),
    ]);

    await Promise.all([
      input.canvasStore.writeThumbnail(input.agentId, input.relPath, mtimeMs, heroBuf, undefined),
      input.canvasStore.writeThumbnail(
        input.agentId,
        input.relPath,
        mtimeMs,
        canvasBuf,
        "canvas-1440",
      ),
    ]);
    return true;
  } catch {
    return false;
  }
}
