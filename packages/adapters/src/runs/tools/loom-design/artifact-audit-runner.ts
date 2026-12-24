import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  const key = input.cardKey.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "card";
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
      return {
        issues: [...report.issues, ...outlineIssues],
        screenshots,
        primaryShotPath: previewDir ? report.screenshots[0]?.path : undefined,
      };
    } finally {
      if (tempShotDir) {
        rmSync(tempShotDir, { recursive: true, force: true });
      }
    }
  }

  const primary = previewDir ? path.join(previewDir, `${key}-desktop.png`) : undefined;
  const secondary = previewDir ? path.join(previewDir, `${key}-mobile.png`) : undefined;
  const audit = await auditRenderedWebpageHtml(input.html, {
    desktopScreenshotPath: primary,
    mobileScreenshotPath: secondary,
    checkMobile: true,
    ...baseDir,
    ...(input.referenceFidelityTarget ? { referenceTarget: input.referenceFidelityTarget } : {}),
  });
  const rawDesktop = input.isMobileApp
    ? undefined
    : loadPng(audit.desktopScreenshotPath ?? primary, "rendered-primary.png");
  const rawMobile = loadPng(
    audit.mobileScreenshotPath ?? audit.tabletScreenshotPath ?? secondary,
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
      ? (audit.mobileScreenshotPath ?? secondary ?? audit.desktopScreenshotPath ?? primary)
      : (audit.desktopScreenshotPath ?? primary),
  };
}
