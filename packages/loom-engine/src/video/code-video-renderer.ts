import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { FfmpegUnavailableError } from "../video-export-args.js";
import { resolveFfmpegBinary } from "../web-design/video-hydrator.js";
import type {
  CodeVideoDriveMode,
  CodeVideoLintIssue,
  CodeVideoLintResult,
} from "./hyperframes-adapter.js";
import {
  adaptLegacyHtmlToHyperframes,
  collectHyperframesDependencyPaths,
  detectCodeVideoDriveMode,
  lintCodeVideoHtml,
  lintCodeVideoProject,
  prepareHyperframesProject,
} from "./hyperframes-adapter.js";

export type { CodeVideoDriveMode, CodeVideoLintIssue, CodeVideoLintResult };
export {
  adaptLegacyHtmlToHyperframes,
  collectHyperframesDependencyPaths,
  detectCodeVideoDriveMode,
  lintCodeVideoHtml,
  lintCodeVideoProject,
};

export type CodeVideoFormat = "mp4" | "webm" | "mov" | "gif";
export type CodeVideoQuality = "low" | "medium" | "high" | "ultra";

export interface CodeVideoMotionBlur {
  readonly samples?: number | undefined;
  readonly shutterAngle?: number | undefined;
}

export interface CodeVideoRenderProgress {
  readonly phase: "launching" | "rendering" | "encoding" | "done";
  readonly frame: number;
  readonly totalFrames: number;
  readonly progress: number;
}

export interface RenderCodeVideoInput {
  /** HTML content (native HyperFrames composition or single-file HTML/CSS/SVG/Canvas/Three.js). */
  readonly html?: string | undefined;
  /** Path to an HTML file on disk (absolute or workspaceRoot-relative). */
  readonly htmlPath?: string | undefined;
  /** Workspace root used to safely resolve workspace-relative paths and sibling assets. */
  readonly workspaceRoot?: string | undefined;
  /** Final output video path on disk (written atomically). */
  readonly outputPath: string;
  /** Video duration in seconds (0.2 .. 120). */
  readonly durationSec: number;
  /** Frames per second (1 .. 60, default 30). */
  readonly fps?: number | undefined;
  /** Output width in pixels (even, 64 .. 3840, default 1920). */
  readonly width?: number | undefined;
  /** Output height in pixels (even, 64 .. 2160, default 1080). */
  readonly height?: number | undefined;
  /** Container format (default "mp4", forced to "webm" when transparent is true and format is not "mov"/"gif"). */
  readonly format?: CodeVideoFormat | undefined;
  /** Transparent alpha channel overlay output (VP9 WebM yuva420p by default). */
  readonly transparent?: boolean | undefined;
  /** Encoding quality preset (default "high"). */
  readonly quality?: CodeVideoQuality | undefined;
  /** Optional local audio track to mux into the rendered video. */
  readonly audioPath?: string | undefined;
  readonly audioOffsetSec?: number | undefined;
  readonly audioVolume?: number | undefined;
  readonly audioFadeInSec?: number | undefined;
  readonly audioFadeOutSec?: number | undefined;
  /** Optional render-time HyperFrames variable overrides (`window.__hfVariables`). */
  readonly variables?: Record<string, unknown> | undefined;
  /** Optional multi-sample subframe motion blur. */
  readonly motionBlur?: CodeVideoMotionBlur | undefined;
  /** Optional worker count override (defaults to HyperFrames auto sizing). */
  readonly workers?: number | undefined;
  /** When true on native HyperFrames HTML, run static lint before launching Chrome. */
  readonly lint?: boolean | undefined;
  /** Optional binary path overrides. */
  readonly chromePath?: string | undefined;
  readonly ffmpegPath?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: CodeVideoRenderProgress) => void) | undefined;
}

export interface RenderCodeVideoResult {
  readonly ok: true;
  readonly outputPath: string;
  readonly format: CodeVideoFormat;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationSec: number;
  readonly totalFrames: number;
  readonly bytes: number;
  readonly driveMode: CodeVideoDriveMode;
  readonly transparent: boolean;
  readonly renderMs: number;
  readonly warnings?: readonly string[] | undefined;
}

export class CodeVideoValidationError extends Error {
  readonly lintErrors?: readonly CodeVideoLintIssue[] | undefined;

  constructor(message: string, lintErrors?: readonly CodeVideoLintIssue[]) {
    super(message);
    this.name = "CodeVideoValidationError";
    this.lintErrors = lintErrors;
  }
}

export class ChromeUnavailableError extends Error {
  constructor(message?: string) {
    super(
      message ||
        "Local Chrome/Chromium binary not found. Install Google Chrome or Chromium, or set CHROME_PATH.",
    );
    this.name = "ChromeUnavailableError";
  }
}

const DEFAULT_CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((p): p is string => Boolean(p));

function clampEven(value: number, min: number, max: number): number {
  const clamped = Math.max(min, Math.min(max, Math.round(value)));
  return Math.max(min, clamped - (clamped % 2));
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function resolveChromeBinary(override?: string): string | null {
  if (override && existsSync(override)) return override;
  for (const candidate of DEFAULT_CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function resolveFfprobeSibling(ffmpegBin: string): string | null {
  const dir = path.dirname(ffmpegBin);
  const candidate =
    dir && dir !== "."
      ? path.join(dir, path.basename(ffmpegBin).replace(/ffmpeg/i, "ffprobe"))
      : "ffprobe";
  const checks = [candidate, "/opt/homebrew/bin/ffprobe", "/usr/local/bin/ffprobe"];
  for (const item of checks) {
    if (existsSync(item)) return item;
  }
  return null;
}

export interface NormalizedCodeVideoSpec {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationSec: number;
  readonly totalFrames: number;
  readonly format: CodeVideoFormat;
  readonly transparent: boolean;
  readonly quality: CodeVideoQuality;
}

export function validateCodeVideoInput(input: RenderCodeVideoInput): NormalizedCodeVideoSpec {
  const hasHtml = typeof input.html === "string" && input.html.trim().length > 0;
  const hasHtmlPath = typeof input.htmlPath === "string" && input.htmlPath.trim().length > 0;
  if (!hasHtml && !hasHtmlPath) {
    throw new CodeVideoValidationError("Either `html` or `htmlPath` is required.");
  }
  if (!input.outputPath?.trim()) {
    throw new CodeVideoValidationError("`outputPath` is required.");
  }
  if (!Number.isFinite(input.durationSec) || input.durationSec < 0.2 || input.durationSec > 120) {
    throw new CodeVideoValidationError("`durationSec` must be between 0.2 and 120 seconds.");
  }
  const fps = Math.round(clampNumber(input.fps ?? 30, 1, 60));
  const width = clampEven(input.width ?? 1920, 64, 3840);
  const height = clampEven(input.height ?? 1080, 64, 2160);
  const transparent = Boolean(input.transparent);
  const requested: CodeVideoFormat =
    input.format === "webm" || input.format === "mov" || input.format === "gif"
      ? input.format
      : "mp4";
  const format: CodeVideoFormat = transparent && requested === "mp4" ? "webm" : requested;
  const quality: CodeVideoQuality =
    input.quality === "low" ||
    input.quality === "medium" ||
    input.quality === "high" ||
    input.quality === "ultra"
      ? input.quality
      : "high";
  const durationSec = Math.round(input.durationSec * 1000) / 1000;
  const totalFrames = Math.max(1, Math.round(durationSec * fps));
  return {
    width,
    height,
    fps,
    durationSec,
    totalFrames,
    format,
    transparent,
    quality,
  };
}

function canonicalizePath(targetPath: string): string {
  const abs = path.resolve(targetPath);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

function resolveWithinRoot(rootDir: string, relOrAbs: string): string {
  const absRoot = canonicalizePath(rootDir);
  const candidate = path.isAbsolute(relOrAbs)
    ? canonicalizePath(relOrAbs)
    : path.resolve(absRoot, relOrAbs);
  const rel = path.relative(absRoot, candidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new CodeVideoValidationError(`Path escapes workspace root: ${relOrAbs}`);
  }
  return candidate;
}

function mapQualityToProducer(quality: CodeVideoQuality): {
  producerQuality: "draft" | "standard" | "high";
  crf?: number;
} {
  switch (quality) {
    case "low":
      return { producerQuality: "draft" };
    case "medium":
      return { producerQuality: "standard" };
    case "ultra":
      return { producerQuality: "high", crf: 14 };
    default:
      return { producerQuality: "high" };
  }
}

function mapProducerStageToPhase(
  stage: string,
  progress: number,
): CodeVideoRenderProgress["phase"] {
  const lower = stage.toLowerCase();
  if (progress >= 1 || lower === "complete" || lower === "done") return "done";
  if (lower.includes("encode") || lower.includes("assemble") || lower.includes("mux")) {
    return "encoding";
  }
  if (lower.includes("capture") || lower.includes("render") || lower.includes("frame")) {
    return "rendering";
  }
  return "launching";
}

function ensureHyperframesMediaEnv(ffmpegBin: string, explicitOverride: boolean): void {
  if ((explicitOverride || !process.env.HYPERFRAMES_FFMPEG_PATH) && path.isAbsolute(ffmpegBin)) {
    process.env.HYPERFRAMES_FFMPEG_PATH = ffmpegBin;
  }
  if (explicitOverride || !process.env.HYPERFRAMES_FFPROBE_PATH) {
    const ffprobeBin = resolveFfprobeSibling(ffmpegBin);
    if (ffprobeBin) {
      process.env.HYPERFRAMES_FFPROBE_PATH = ffprobeBin;
    }
  }
}

/**
 * Renders HTML / CSS / SVG / Canvas / WebGL / Three.js / HyperFrames compositions into
 * deterministic MP4, transparent VP9 WebM, ProRes MOV, or GIF videos using `@hyperframes/producer`
 * as the single unified rendering engine (reusing DesignPod's local Chrome and FFmpeg).
 */
export async function renderCodeAnimationToVideo(
  input: RenderCodeVideoInput,
): Promise<RenderCodeVideoResult> {
  const startedAt = Date.now();
  const spec = validateCodeVideoInput(input);

  const chromeBin = resolveChromeBinary(input.chromePath);
  if (!chromeBin) {
    throw new ChromeUnavailableError();
  }
  const ffmpegBin = input.ffmpegPath ?? (await resolveFfmpegBinary());
  if (!ffmpegBin) {
    throw new FfmpegUnavailableError();
  }
  ensureHyperframesMediaEnv(ffmpegBin, Boolean(input.ffmpegPath));

  let rawHtml: string;
  let sourceHtmlAbsPath: string | undefined;
  let effectiveRoot = input.workspaceRoot;

  if (typeof input.html === "string" && input.html.trim().length > 0) {
    rawHtml = input.html;
  } else if (input.htmlPath) {
    sourceHtmlAbsPath = input.workspaceRoot
      ? resolveWithinRoot(input.workspaceRoot, input.htmlPath)
      : path.resolve(input.htmlPath);
    rawHtml = await readFile(sourceHtmlAbsPath, "utf8");
    if (!effectiveRoot) {
      effectiveRoot = path.dirname(sourceHtmlAbsPath);
    }
  } else {
    throw new CodeVideoValidationError("Either `html` or `htmlPath` is required.");
  }

  let resolvedAudioPath: string | undefined;
  if (input.audioPath) {
    resolvedAudioPath = input.workspaceRoot
      ? resolveWithinRoot(input.workspaceRoot, input.audioPath)
      : path.resolve(input.audioPath);
  }

  const detectedMode = detectCodeVideoDriveMode(rawHtml);
  const warnings: string[] = [];

  if (input.lint && detectedMode === "hyperframes") {
    const lintRes = sourceHtmlAbsPath
      ? await lintCodeVideoProject(
          path.dirname(sourceHtmlAbsPath),
          path.basename(sourceHtmlAbsPath),
        )
      : await lintCodeVideoHtml(rawHtml, {
          filePath: "index.html",
          host: "cli",
        });
    for (const w of lintRes.warnings) {
      warnings.push(`[${w.code}] ${w.message}`);
    }
    if (!lintRes.ok) {
      const summary = lintRes.errors.map((e) => `[${e.code}] ${e.message}`).join("; ");
      throw new CodeVideoValidationError(`Composition lint failed: ${summary}`, lintRes.errors);
    }
  }

  const prepared = await prepareHyperframesProject({
    html: rawHtml,
    sourceHtmlAbsPath,
    workspaceRoot: effectiveRoot,
    durationSec: spec.durationSec,
    fps: spec.fps,
    width: spec.width,
    height: spec.height,
    transparent: spec.transparent,
    audioAbsPath: resolvedAudioPath,
    audioOffsetSec: input.audioOffsetSec,
    audioVolume: input.audioVolume,
    audioFadeInSec: input.audioFadeInSec,
    audioFadeOutSec: input.audioFadeOutSec,
  });

  const finalOutAbs = path.resolve(input.outputPath);
  await mkdir(path.dirname(finalOutAbs), { recursive: true });
  const tmpVideoPath = path.join(
    path.dirname(finalOutAbs),
    `.${path.basename(finalOutAbs)}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${spec.format}`,
  );

  try {
    input.onProgress?.({
      phase: "launching",
      frame: 0,
      totalFrames: spec.totalFrames,
      progress: 0.02,
    });

    const { createRenderJob, executeRenderJob, resolveConfig } = await import(
      "@hyperframes/producer"
    );

    const producerConfig = resolveConfig({
      chromePath: chromeBin,
      browserGpuMode: "auto",
      ...(input.workers && input.workers > 0 ? { concurrency: input.workers } : {}),
    });

    const { producerQuality, crf } = mapQualityToProducer(spec.quality);
    const motionBlur =
      input.motionBlur && (input.motionBlur.samples ?? 0) > 1
        ? {
            samples: Math.max(2, Math.min(16, Math.round(input.motionBlur.samples!))),
            shutterAngle: input.motionBlur.shutterAngle ?? 180,
          }
        : undefined;

    const job = createRenderJob({
      fps: spec.fps,
      quality: producerQuality,
      format: spec.format,
      entryFile: prepared.entryFile,
      allowOutsideProjectAssets: prepared.allowOutsideProjectAssets,
      producerConfig,
      ...(spec.format === "mp4" && crf !== undefined ? { crf } : {}),
      ...(input.workers && input.workers > 0 ? { workers: input.workers } : {}),
      ...(input.variables ? { variables: input.variables } : {}),
      ...(motionBlur ? { motionBlur } : {}),
    });

    await executeRenderJob(
      job,
      prepared.projectDir,
      tmpVideoPath,
      (updatedJob, message) => {
        const pct = Math.max(0, Math.min(1, updatedJob.progress / 100));
        const frame =
          updatedJob.framesRendered ??
          Math.min(spec.totalFrames, Math.round(pct * spec.totalFrames));
        input.onProgress?.({
          phase: mapProducerStageToPhase(updatedJob.currentStage || message, pct),
          frame,
          totalFrames: spec.totalFrames,
          progress: pct,
        });
      },
      input.signal,
    );

    for (const w of job.warnings) {
      if (typeof w.message === "string" && w.message.trim()) {
        warnings.push(w.message.trim());
      }
    }

    const info = await stat(tmpVideoPath);
    if (info.size <= 0) {
      throw new Error("Rendered video file is empty.");
    }
    await rename(tmpVideoPath, finalOutAbs);

    const actualDurationSec =
      typeof job.duration === "number" && Number.isFinite(job.duration) && job.duration > 0
        ? Math.round(job.duration * 1000) / 1000
        : spec.durationSec;
    const actualTotalFrames =
      typeof job.totalFrames === "number" && job.totalFrames > 0
        ? job.totalFrames
        : spec.totalFrames;
    const actualWidth =
      job.perfSummary?.resolution?.width && job.perfSummary.resolution.width > 0
        ? job.perfSummary.resolution.width
        : spec.width;
    const actualHeight =
      job.perfSummary?.resolution?.height && job.perfSummary.resolution.height > 0
        ? job.perfSummary.resolution.height
        : spec.height;

    input.onProgress?.({
      phase: "done",
      frame: actualTotalFrames,
      totalFrames: actualTotalFrames,
      progress: 1,
    });

    return {
      ok: true,
      outputPath: finalOutAbs,
      format: spec.format,
      width: actualWidth,
      height: actualHeight,
      fps: spec.fps,
      durationSec: actualDurationSec,
      totalFrames: actualTotalFrames,
      bytes: info.size,
      driveMode: prepared.driveMode,
      transparent: spec.transparent,
      renderMs: Date.now() - startedAt,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  } catch (err) {
    try {
      await rm(tmpVideoPath, { force: true });
    } catch {
      // Ignore cleanup failure for partial temporary output.
    }
    throw err;
  } finally {
    if (prepared.cleanupDir) {
      try {
        await rm(prepared.cleanupDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure for temporary staging directory.
      }
    }
  }
}
