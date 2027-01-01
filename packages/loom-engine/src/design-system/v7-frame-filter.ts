/**
 * Smart Scroll-Stop Computation, Blank/Duplicate Pixel Filtering, WebP Conversion,
 * Full-Page Vertical Stitcher, and 3x2 Contact-Sheet Builder for DesignPod V7.7 Capture.
 *
 * Uses the engine's existing `ffmpeg` binary resolver (zero new external dependencies),
 * guaranteeing identical zero-blank / zero-dup keyframe fidelity across Desktop, Server, and CLI.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { resolveFfmpegBinary } from "../web-design/video-hydrator.js";
import type {
  V7ProbeCanvasEntry,
  V7ProbeLayeredDepthStage,
  V7ProbeScrollTriggerEntry,
  V7ProbeVisualModule,
} from "./v7-web-probes.types.js";

const execFileAsync = promisify(execFile);

export interface SmartScrollStop {
  readonly y: number;
  readonly inScrub: boolean;
  readonly label: string;
}

export interface FramePixelMetrics {
  readonly avgStd: number;
  readonly dominantSolidRatio: number;
  readonly smallRgb: Uint8Array;
}

/**
 * Computes scrub-aware full-page scroll stops (`0.85 * vh` overlap cadence plus dense
 * `[0.25, 0.55, 0.85]` stops inside scroll-scrub canvases, pinned ScrollTriggers, and 2.5D stages).
 */
export function computeSmartScrollStops(
  input: {
    readonly scrollHeight: number;
    readonly viewportHeight?: number;
    readonly canvases?: readonly V7ProbeCanvasEntry[];
    readonly scrollTriggers?: readonly V7ProbeScrollTriggerEntry[];
    readonly layeredDepthStages?: readonly V7ProbeLayeredDepthStage[];
    readonly visualModules?: readonly V7ProbeVisualModule[];
  },
  defaultVh = 900,
): {
  readonly stops: readonly SmartScrollStop[];
  readonly activeScrubRanges: ReadonlyArray<readonly [number, number]>;
} {
  const vh = Math.max(600, input.viewportHeight ?? defaultVh);
  const docH = Math.max(vh, input.scrollHeight);
  const maxScroll = Math.max(0, docH - vh);
  const stepPx = Math.round(vh * 0.85);
  const stopsSet = new Set<number>([0]);

  for (let y = stepPx; y < maxScroll; y += stepPx) {
    stopsSet.add(y);
  }
  if (maxScroll > 0) stopsSet.add(maxScroll);

  const activeScrubRanges: Array<readonly [number, number]> = [];
  for (const c of input.canvases ?? []) {
    if (c.role === "scroll-scrub-canvas") {
      const sY = Math.max(0, Math.round(c.yVh * vh));
      const eY = Math.min(
        maxScroll,
        Math.round((c.yVh + Math.max(1.6, c.trackHeightVh) - 0.5) * vh),
      );
      activeScrubRanges.push([sY, eY]);
    }
  }
  for (const st of input.scrollTriggers ?? []) {
    if ((st.scrub || st.pin) && st.endVh - st.startVh >= 1.2) {
      const sY = Math.max(0, Math.round(st.startVh * vh));
      const eY = Math.min(maxScroll, Math.round(st.endVh * vh));
      activeScrubRanges.push([sY, eY]);
    }
  }
  for (const ld of input.layeredDepthStages ?? []) {
    const sY = Math.max(0, Math.round(ld.yVh * vh));
    const eY = Math.min(maxScroll, Math.round((ld.yVh + Math.max(1.5, ld.heightVh) - 0.4) * vh));
    activeScrubRanges.push([sY, eY]);
  }

  for (const [sY, eY] of activeScrubRanges) {
    if (eY - sY >= 400) {
      for (const frac of [0.25, 0.55, 0.85]) {
        stopsSet.add(Math.min(maxScroll, Math.round(sY + (eY - sY) * frac)));
      }
    }
  }

  const rawStops = Array.from(stopsSet).sort((a, b) => a - b);
  const dedupedY: number[] = [];
  for (const y of rawStops) {
    if (dedupedY.length === 0 || y - dedupedY[dedupedY.length - 1]! >= 220 || y === maxScroll) {
      dedupedY.push(y);
    }
  }

  const modules = input.visualModules ?? [];
  const labelForY = (y: number): string => {
    if (y === 0) return "hero";
    if (maxScroll > 0 && Math.abs(y - maxScroll) <= 60) return "footer";
    const nearby = modules.find((m) => m.absY >= y - 120 && m.absY <= y + vh * 0.65);
    if (nearby?.text) return nearby.text.slice(0, 32);
    return `y=${(y / vh).toFixed(1)}vh`;
  };

  const stops: SmartScrollStop[] = dedupedY.map((y) => ({
    y,
    inScrub: activeScrubRanges.some(([sY, eY]) => y >= sY && y <= eY),
    label: labelForY(y),
  }));

  return { stops, activeScrubRanges };
}

/**
 * Computes `160x100` RGB pixel variance and dominant solid-bin ratio directly from raw RGB bytes.
 */
export function computeRgbMetricsFromBuffer(rgb: Uint8Array): FramePixelMetrics {
  const pixelCount = Math.floor(rgb.length / 3);
  if (pixelCount === 0) {
    return { avgStd: 0, dominantSolidRatio: 1, smallRgb: rgb };
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  const bins = new Map<number, number>();
  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 3;
    const r = rgb[off]!;
    const g = rgb[off + 1]!;
    const b = rgb[off + 2]!;
    sumR += r;
    sumG += g;
    sumB += b;
    const binKey = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    bins.set(binKey, (bins.get(binKey) ?? 0) + 1);
  }

  const meanR = sumR / pixelCount;
  const meanG = sumG / pixelCount;
  const meanB = sumB / pixelCount;
  let varR = 0;
  let varG = 0;
  let varB = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 3;
    const dr = rgb[off]! - meanR;
    const dg = rgb[off + 1]! - meanG;
    const db = rgb[off + 2]! - meanB;
    varR += dr * dr;
    varG += dg * dg;
    varB += db * db;
  }

  const avgStd =
    (Math.sqrt(varR / pixelCount) + Math.sqrt(varG / pixelCount) + Math.sqrt(varB / pixelCount)) /
    3;
  let maxBin = 0;
  for (const count of bins.values()) {
    if (count > maxBin) maxBin = count;
  }

  return {
    avgStd: Math.round(avgStd * 100) / 100,
    dominantSolidRatio: Math.round((maxBin / pixelCount) * 1000) / 1000,
    smallRgb: rgb,
  };
}

export function computeFrameDiffRatio(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 1;
  let sum = 0;
  for (let i = 0; i < len; i += 1) {
    sum += Math.abs(a[i]! - b[i]!);
  }
  return Math.round((sum / (len * 255)) * 10000) / 10000;
}

/**
 * Luxury-safe blank-void gate: drops dead empty voids while protecting minimalist editorial pages.
 */
export function isBlankVoidFrame(metrics: FramePixelMetrics, isHero: boolean): boolean {
  const { avgStd, dominantSolidRatio } = metrics;
  return (
    dominantSolidRatio > 0.985 ||
    (dominantSolidRatio > (isHero ? 0.97 : 0.945) && avgStd < (isHero ? 7.0 : 12.0)) ||
    avgStd < (isHero ? 4.5 : 6.0)
  );
}

/**
 * Sticky-track duplicate gate: tighter threshold inside active scrub/pin/2.5D tracks so subtle
 * choreography deltas survive while static pinned duplicates are dropped cleanly.
 */
export function isDuplicateFrame(diffRatio: number, inScrub: boolean): boolean {
  return diffRatio < (inScrub ? 0.008 : 0.014);
}

export async function analyzeImageFrameMetrics(
  imagePath: string,
): Promise<FramePixelMetrics | null> {
  try {
    const ffmpegBin = (await resolveFfmpegBinary()) ?? "ffmpeg";
    const { stdout } = await execFileAsync(
      ffmpegBin,
      [
        "-v",
        "error",
        "-i",
        imagePath,
        "-vf",
        "scale=160:100:flags=bilinear",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
      ],
      { encoding: "buffer", maxBuffer: 2 * 1024 * 1024, timeout: 15_000 },
    );
    if (!stdout || stdout.length < 160 * 100 * 3) return null;
    return computeRgbMetricsFromBuffer(new Uint8Array(stdout));
  } catch {
    return null;
  }
}

export async function convertFrameToWebp(
  srcPath: string,
  destWebpPath: string,
  quality = 84,
): Promise<boolean> {
  try {
    const ffmpegBin = (await resolveFfmpegBinary()) ?? "ffmpeg";
    await execFileAsync(
      ffmpegBin,
      [
        "-v",
        "error",
        "-y",
        "-i",
        srcPath,
        "-c:v",
        "libwebp",
        "-quality",
        String(quality),
        destWebpPath,
      ],
      { timeout: 15_000 },
    );
    return existsSync(destWebpPath);
  } catch {
    return false;
  }
}

/**
 * Builds `fullpage_clean.webp` by vertically stitching kept keyframes at `1080px` width while
 * strictly respecting the WebP `16383px` physical encoder height ceiling.
 */
export async function writeFullpagePreviewWebp(
  framePaths: readonly string[],
  outPath: string,
): Promise<boolean> {
  if (framePaths.length === 0) return false;
  try {
    const ffmpegBin = (await resolveFfmpegBinary()) ?? "ffmpeg";
    const stitchW = 1080;
    const stitchHPer = Math.max(
      120,
      Math.min(Math.floor((900 * stitchW) / 1440), Math.floor(15800 / framePaths.length)),
    );
    // Keep even dimensions for clean encoder compatibility
    const evenH = stitchHPer - (stitchHPer % 2);
    if (framePaths.length === 1) {
      await execFileAsync(
        ffmpegBin,
        [
          "-v",
          "error",
          "-y",
          "-i",
          framePaths[0]!,
          "-vf",
          `scale=${stitchW}:${evenH}`,
          "-c:v",
          "libwebp",
          "-quality",
          "80",
          outPath,
        ],
        { timeout: 30_000 },
      );
      return existsSync(outPath);
    }
    const inputs: string[] = [];
    const scaleFilters: string[] = [];
    const stackInputs: string[] = [];
    for (let i = 0; i < framePaths.length; i += 1) {
      inputs.push("-i", framePaths[i]!);
      scaleFilters.push(`[${i}:v]scale=${stitchW}:${evenH}[v${i}]`);
      stackInputs.push(`[v${i}]`);
    }
    const filterComplex = `${scaleFilters.join(";")};${stackInputs.join("")}vstack=inputs=${framePaths.length}[out]`;
    await execFileAsync(
      ffmpegBin,
      [
        "-v",
        "error",
        "-y",
        ...inputs,
        "-filter_complex",
        filterComplex,
        "-map",
        "[out]",
        "-c:v",
        "libwebp",
        "-quality",
        "80",
        outPath,
      ],
      { timeout: 45_000 },
    );
    return existsSync(outPath);
  } catch {
    return false;
  }
}

/**
 * Builds a compact 3x2 `keyframes_sheet.jpg` contact sheet spanning hero -> mid -> footer.
 */
export async function writeContactSheetJpg(
  framePaths: readonly string[],
  outPath: string,
): Promise<boolean> {
  if (framePaths.length === 0) return false;
  try {
    const ffmpegBin = (await resolveFfmpegBinary()) ?? "ffmpeg";
    const n = framePaths.length;
    const picked: string[] = [];
    if (n <= 6) {
      picked.push(...framePaths);
    } else {
      const seenIdx = new Set<number>();
      for (let i = 0; i < 6; i += 1) {
        const idx = Math.round((i * (n - 1)) / 5);
        if (!seenIdx.has(idx)) {
          seenIdx.add(idx);
          picked.push(framePaths[idx]!);
        }
      }
    }
    const cols = Math.min(3, picked.length);
    const rows = Math.ceil(picked.length / cols);
    const tw = 480;
    const th = 300;
    const inputs: string[] = [];
    const filters: string[] = [];
    const labels: string[] = [];
    for (let i = 0; i < picked.length; i += 1) {
      inputs.push("-i", picked[i]!);
      filters.push(`[${i}:v]scale=${tw}:${th}[t${i}]`);
      labels.push(`[t${i}]`);
    }
    const layoutParts: string[] = [];
    for (let i = 0; i < picked.length; i += 1) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      layoutParts.push(`${c * tw}_${r * th}`);
    }
    const filterComplex =
      picked.length === 1
        ? `[0:v]scale=${tw}:${th}[out]`
        : `${filters.join(";")};${labels.join("")}xstack=inputs=${picked.length}:layout=${layoutParts.join("|")}:fill=#121216[out]`;
    await execFileAsync(
      ffmpegBin,
      [
        "-v",
        "error",
        "-y",
        ...inputs,
        "-filter_complex",
        filterComplex,
        "-map",
        "[out]",
        "-q:v",
        "4",
        outPath,
      ],
      { timeout: 30_000 },
    );
    void rows;
    return existsSync(outPath);
  } catch {
    return false;
  }
}
