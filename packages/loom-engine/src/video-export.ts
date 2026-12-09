import type { ChildProcess } from "node:child_process";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { LoomCanvasStore } from "./canvas-store.js";
import { resolveFfmpegBinary } from "./web-design/video-hydrator.js";

const execFileAsync = promisify(execFile);

export interface VideoExportTrackInput {
  id: string;
  kind: "video" | "text" | "audio";
  muted?: boolean | undefined;
  hidden?: boolean | undefined;
  solo?: boolean | undefined;
}

export interface VideoExportClipInput {
  id: string;
  trackId: string;
  kind: "video" | "image" | "audio" | "text";
  path: string;
  start: number;
  sourceIn: number;
  duration: number;
  sourceDuration?: number | undefined;
  playbackRate?: number | undefined;
  loop?: boolean | undefined;
  volume?: number | undefined;
  muted?: boolean | undefined;
  fadeIn?: number | undefined;
  fadeOut?: number | undefined;
  transform?: {
    x?: number | undefined;
    y?: number | undefined;
    scale?: number | undefined;
    rotation?: number | undefined;
    opacity?: number | undefined;
    flipH?: boolean | undefined;
    flipV?: boolean | undefined;
    fit?: "contain" | "cover" | undefined;
  };
  crop?: {
    top?: number | undefined;
    right?: number | undefined;
    bottom?: number | undefined;
    left?: number | undefined;
  };
  filterPreset?: string | undefined;
  color?: {
    brightness?: number | undefined;
    contrast?: number | undefined;
    saturation?: number | undefined;
    exposure?: number | undefined;
    temperature?: number | undefined;
    blur?: number | undefined;
  };
  transitionIn?: string | undefined;
  transitionInDuration?: number | undefined;
  transitionOut?: string | undefined;
  transitionOutDuration?: number | undefined;
}

export interface VideoExportProjectInput {
  title?: string | undefined;
  settings: {
    width: number;
    height: number;
    fps: number;
    backgroundColor?: string | undefined;
  };
  tracks: VideoExportTrackInput[];
  clips: VideoExportClipInput[];
}

export interface VideoExportOptionsInput {
  format: "mp4" | "webm" | "png";
  quality: "low" | "medium" | "high" | "ultra";
  fps: 24 | 30 | 60;
  width: number;
  height: number;
  includeAudio: boolean;
  stillTime?: number | undefined;
}

export interface StartVideoExportInput {
  project: VideoExportProjectInput;
  outputPath: string;
  options: VideoExportOptionsInput;
  textOverlays?: Record<string, string> | undefined;
}

export interface VideoExportJobSnapshot {
  ok: true;
  jobId: string;
  status: "queued" | "running" | "complete" | "failed" | "cancelled";
  progress: number;
  exportedPath?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  duration?: number | undefined;
  size?: number | undefined;
  error?: string | undefined;
}

interface InternalJob {
  agentId: string;
  snapshot: VideoExportJobSnapshot;
  process: ChildProcess | null;
  tempDir: string | null;
  tmpOutputAbs: string | null;
  createdAt: number;
}

export class FfmpegUnavailableError extends Error {
  readonly code = "FFMPEG_UNAVAILABLE";
  constructor(message = "FFmpeg binary is not available on this host") {
    super(message);
    this.name = "FfmpegUnavailableError";
  }
}

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min;
}

function normalizeEvenDimension(v: number, fallback: number): number {
  const n = Number.isFinite(v) && v > 0 ? v : fallback;
  return Math.max(2, Math.round(n / 2) * 2);
}

function sanitizeHexColor(raw: string | undefined): string {
  const clean = (raw ?? "#000000").trim();
  return /^#[0-9a-fA-F]{6}$/.test(clean) ? `0x${clean.slice(1)}` : "0x000000";
}

function buildAtempoChain(rate: number): string {
  let r = clamp(rate, 0.25, 4);
  const filters: string[] = [];
  while (r > 2.0 + 1e-4) {
    filters.push("atempo=2.0");
    r /= 2.0;
  }
  while (r < 0.5 - 1e-4) {
    filters.push("atempo=0.5");
    r /= 0.5;
  }
  if (Math.abs(r - 1) > 1e-3) {
    filters.push(`atempo=${r.toFixed(4)}`);
  }
  return filters.join(",");
}

async function resolveFfprobeBinary(ffmpegBin: string): Promise<string | null> {
  const dir = path.dirname(ffmpegBin);
  const candidate =
    dir && dir !== "."
      ? path.join(dir, path.basename(ffmpegBin).replace(/ffmpeg/i, "ffprobe"))
      : "ffprobe";
  const checks = [candidate, "/opt/homebrew/bin/ffprobe", "/usr/local/bin/ffprobe", "ffprobe"];
  for (const item of checks) {
    try {
      if (item.includes(path.sep)) {
        await access(item);
        return item;
      }
      await execFileAsync(item, ["-version"], { timeout: 3000 });
      return item;
    } catch {}
  }
  return null;
}

async function probeHasAudioStream(ffprobeBin: string | null, filePath: string): Promise<boolean> {
  if (!ffprobeBin) return false;
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin,
      [
        "-v",
        "error",
        "-select_streams",
        "a",
        "-show_entries",
        "stream=index",
        "-of",
        "csv=p=0",
        filePath,
      ],
      { timeout: 5000 },
    );
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

function isTrackVisible(tracks: VideoExportTrackInput[], trackId: string): boolean {
  const track = tracks.find((t) => t.id === trackId);
  if (!track || track.hidden) return false;
  const anySolo = tracks.some((t) => t.kind !== "audio" && t.solo);
  return !anySolo || Boolean(track.solo);
}

function isTrackAudible(tracks: VideoExportTrackInput[], trackId: string): boolean {
  const track = tracks.find((t) => t.id === trackId);
  if (!track || track.muted) return false;
  const anySolo = tracks.some((t) => t.solo);
  return !anySolo || Boolean(track.solo);
}

function sortClipsForComposite(
  tracks: VideoExportTrackInput[],
  clips: VideoExportClipInput[],
): VideoExportClipInput[] {
  const rank = new Map<string, number>();
  tracks.forEach((t, idx) => {
    rank.set(t.id, tracks.length - idx);
  });
  return [...clips].sort((a, b) => {
    const ra = rank.get(a.trackId) ?? 0;
    const rb = rank.get(b.trackId) ?? 0;
    if (ra !== rb) return ra - rb;
    return a.start - b.start;
  });
}

function computeFilterEqArgs(clip: VideoExportClipInput): string[] {
  const filters: string[] = [];
  const preset = clip.filterPreset ?? "none";
  let brightness = ((clip.color?.brightness ?? 0) + (clip.color?.exposure ?? 0) * 0.5) / 100;
  let contrast = 1 + (clip.color?.contrast ?? 0) / 100;
  let saturation = 1 + (clip.color?.saturation ?? 0) / 100;

  if (preset === "cinema") {
    contrast *= 1.12;
    saturation *= 0.88;
    brightness -= 0.04;
  } else if (preset === "warm") {
    saturation *= 1.16;
    brightness += 0.03;
  } else if (preset === "cool") {
    saturation *= 0.92;
    contrast *= 1.06;
  } else if (preset === "bw") {
    saturation = 0;
    contrast *= 1.14;
  } else if (preset === "vivid") {
    saturation *= 1.32;
    contrast *= 1.08;
    brightness += 0.02;
  } else if (preset === "fade") {
    contrast *= 0.86;
    saturation *= 0.82;
    brightness += 0.06;
  } else if (preset === "vintage") {
    contrast *= 1.04;
    saturation *= 0.82;
    brightness -= 0.05;
  }

  brightness = clamp(brightness, -1, 1);
  contrast = clamp(contrast, 0.2, 2.5);
  saturation = clamp(saturation, 0, 3);

  if (
    Math.abs(brightness) > 0.005 ||
    Math.abs(contrast - 1) > 0.005 ||
    Math.abs(saturation - 1) > 0.005
  ) {
    filters.push(
      `eq=brightness=${brightness.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}`,
    );
  }
  const blur = clamp(clip.color?.blur ?? 0, 0, 24);
  if (blur > 0.2) {
    filters.push(`gblur=sigma=${(blur * 0.7).toFixed(2)}`);
  }
  return filters;
}

export interface BuildExportArgsContext {
  spec: StartVideoExportInput;
  resolvedPaths: ReadonlyMap<string, string>;
  hasAudioByPath: ReadonlyMap<string, boolean>;
  textPngPaths: ReadonlyMap<string, string>;
  outputAbsPath: string;
}

export function buildFfmpegExportArgs(ctx: BuildExportArgsContext): {
  args: string[];
  totalDuration: number;
  width: number;
  height: number;
} {
  const { spec, resolvedPaths, hasAudioByPath, textPngPaths, outputAbsPath } = ctx;
  const width = normalizeEvenDimension(spec.options.width, spec.project.settings.width || 1920);
  const height = normalizeEvenDimension(spec.options.height, spec.project.settings.height || 1080);
  const fps = spec.options.fps || 30;
  const bg = sanitizeHexColor(spec.project.settings.backgroundColor);

  let totalDuration = 0;
  for (const clip of spec.project.clips) {
    const end = clip.start + clip.duration;
    if (end > totalDuration) totalDuration = end;
  }
  totalDuration = Math.max(0.2, Math.round(totalDuration * 1000) / 1000);

  const args: string[] = ["-y"];
  const inputArgs: string[] = [];
  const filterParts: string[] = [];

  const visualClips = sortClipsForComposite(
    spec.project.tracks,
    spec.project.clips.filter(
      (c) => c.kind !== "audio" && isTrackVisible(spec.project.tracks, c.trackId),
    ),
  );

  let nextInputIdx = 0;
  const visualInputByClipId = new Map<string, number>();

  for (const clip of visualClips) {
    if (clip.kind === "text") {
      const pngPath = textPngPaths.get(clip.id);
      if (!pngPath) continue;
      inputArgs.push("-loop", "1", "-t", clip.duration.toFixed(3), "-i", pngPath);
      visualInputByClipId.set(clip.id, nextInputIdx);
      nextInputIdx += 1;
      continue;
    }

    const absPath = resolvedPaths.get(clip.path);
    if (!absPath) continue;

    if (clip.kind === "image") {
      inputArgs.push("-loop", "1", "-t", clip.duration.toFixed(3), "-i", absPath);
      visualInputByClipId.set(clip.id, nextInputIdx);
      nextInputIdx += 1;
    } else if (clip.kind === "video") {
      const rate = clamp(clip.playbackRate ?? 1, 0.25, 4);
      const sourceSpan = clip.duration * rate;
      if (clip.loop) {
        inputArgs.push(
          "-stream_loop",
          "-1",
          "-ss",
          Math.max(0, clip.sourceIn).toFixed(3),
          "-t",
          sourceSpan.toFixed(3),
          "-i",
          absPath,
        );
      } else {
        inputArgs.push(
          "-ss",
          Math.max(0, clip.sourceIn).toFixed(3),
          "-t",
          sourceSpan.toFixed(3),
          "-i",
          absPath,
        );
      }
      visualInputByClipId.set(clip.id, nextInputIdx);
      nextInputIdx += 1;
    }
  }

  const audioCandidates = spec.options.includeAudio
    ? spec.project.clips.filter((c) => {
        if (c.muted || !c.path) return false;
        if (!isTrackAudible(spec.project.tracks, c.trackId)) return false;
        if (c.kind === "audio") return true;
        if (c.kind === "video") {
          const abs = resolvedPaths.get(c.path);
          return Boolean(abs && hasAudioByPath.get(abs));
        }
        return false;
      })
    : [];

  const audioInputByClipId = new Map<string, number>();
  for (const clip of audioCandidates) {
    const absPath = resolvedPaths.get(clip.path);
    if (!absPath) continue;
    const rate = clamp(clip.playbackRate ?? 1, 0.25, 4);
    const sourceSpan = clip.duration * rate;
    if (clip.loop) {
      inputArgs.push(
        "-stream_loop",
        "-1",
        "-ss",
        Math.max(0, clip.sourceIn).toFixed(3),
        "-t",
        sourceSpan.toFixed(3),
        "-i",
        absPath,
      );
    } else {
      inputArgs.push(
        "-ss",
        Math.max(0, clip.sourceIn).toFixed(3),
        "-t",
        sourceSpan.toFixed(3),
        "-i",
        absPath,
      );
    }
    audioInputByClipId.set(clip.id, nextInputIdx);
    nextInputIdx += 1;
  }

  args.push(...inputArgs);

  // Base canvas stream
  filterParts.push(
    `color=c=${bg}:s=${width}x${height}:r=${fps}:d=${totalDuration.toFixed(3)}[vbase0]`,
  );
  let prevVisualLabel = "vbase0";
  let stageCounter = 0;

  for (const clip of visualClips) {
    const idx = visualInputByClipId.get(clip.id);
    if (idx === undefined) continue;
    stageCounter += 1;
    const layerLabel = `vlayer${stageCounter}`;
    const nextBaseLabel = `vbase${stageCounter}`;
    const start = Math.max(0, clip.start);
    const end = Math.min(totalDuration, start + clip.duration);

    if (clip.kind === "text") {
      const chain: string[] = [`scale=${width}:${height}`, "format=rgba"];
      if (clip.transitionIn && clip.transitionIn !== "none") {
        const d = Math.min(clip.duration / 2, clip.transitionInDuration ?? 0.4);
        if (d > 0.02) chain.push(`fade=t=in:st=0:d=${d.toFixed(3)}:alpha=1`);
      }
      if (clip.transitionOut && clip.transitionOut !== "none") {
        const d = Math.min(clip.duration / 2, clip.transitionOutDuration ?? 0.4);
        if (d > 0.02) {
          chain.push(
            `fade=t=out:st=${Math.max(0, clip.duration - d).toFixed(3)}:d=${d.toFixed(3)}:alpha=1`,
          );
        }
      }
      chain.push(`setpts=PTS-STARTPTS+${start.toFixed(3)}/TB`);
      filterParts.push(`[${idx}:v]${chain.join(",")}[${layerLabel}]`);
      filterParts.push(
        `[${prevVisualLabel}][${layerLabel}]overlay=x=0:y=0:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})':eof_action=pass[${nextBaseLabel}]`,
      );
      prevVisualLabel = nextBaseLabel;
      continue;
    }

    const rate = clip.kind === "video" ? clamp(clip.playbackRate ?? 1, 0.25, 4) : 1;
    const chain: string[] = [];
    if (Math.abs(rate - 1) > 1e-3) {
      chain.push(`setpts=PTS/${rate.toFixed(4)}`);
    }

    const cropL = clamp(clip.crop?.left ?? 0, 0, 45) / 100;
    const cropR = clamp(clip.crop?.right ?? 0, 0, 45) / 100;
    const cropT = clamp(clip.crop?.top ?? 0, 0, 45) / 100;
    const cropB = clamp(clip.crop?.bottom ?? 0, 0, 45) / 100;
    if (cropL > 0 || cropR > 0 || cropT > 0 || cropB > 0) {
      const wFactor = Math.max(0.1, 1 - cropL - cropR).toFixed(4);
      const hFactor = Math.max(0.1, 1 - cropT - cropB).toFixed(4);
      chain.push(`crop=iw*${wFactor}:ih*${hFactor}:iw*${cropL.toFixed(4)}:ih*${cropT.toFixed(4)}`);
    }

    const scale = clamp(clip.transform?.scale ?? 1, 0.1, 4);
    const targetW = Math.max(2, Math.round((width * scale) / 2) * 2);
    const targetH = Math.max(2, Math.round((height * scale) / 2) * 2);
    if (clip.transform?.fit === "cover") {
      chain.push(
        `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase`,
        `crop=${targetW}:${targetH}`,
      );
    } else {
      chain.push(`scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease`);
    }

    if (clip.transform?.flipH) chain.push("hflip");
    if (clip.transform?.flipV) chain.push("vflip");

    chain.push(...computeFilterEqArgs(clip));
    chain.push("format=rgba");

    const rotDeg = clip.transform?.rotation ?? 0;
    if (Math.abs(rotDeg) > 0.1) {
      const rad = ((rotDeg * Math.PI) / 180).toFixed(5);
      chain.push(`rotate=${rad}:c=none:ow=rotw(${rad}):oh=roth(${rad})`);
    }

    const opacity = clamp(clip.transform?.opacity ?? 1, 0, 1);
    if (opacity < 0.995) {
      chain.push(`colorchannelmixer=aa=${opacity.toFixed(3)}`);
    }

    if (clip.transitionIn && clip.transitionIn !== "none") {
      const d = Math.min(clip.duration / 2, clip.transitionInDuration ?? 0.4);
      if (d > 0.02) chain.push(`fade=t=in:st=0:d=${d.toFixed(3)}:alpha=1`);
    }
    if (clip.transitionOut && clip.transitionOut !== "none") {
      const d = Math.min(clip.duration / 2, clip.transitionOutDuration ?? 0.4);
      if (d > 0.02) {
        chain.push(
          `fade=t=out:st=${Math.max(0, clip.duration - d).toFixed(3)}:d=${d.toFixed(3)}:alpha=1`,
        );
      }
    }

    chain.push(`fps=${fps}`, `setpts=PTS-STARTPTS+${start.toFixed(3)}/TB`);
    filterParts.push(`[${idx}:v]${chain.join(",")}[${layerLabel}]`);

    const offsetX = (((clip.transform?.x ?? 0) / 100) * width).toFixed(1);
    const offsetY = (((clip.transform?.y ?? 0) / 100) * height).toFixed(1);
    filterParts.push(
      `[${prevVisualLabel}][${layerLabel}]overlay=x='(W-w)/2+(${offsetX})':y='(H-h)/2+(${offsetY})':enable='between(t,${start.toFixed(3)},${end.toFixed(3)})':eof_action=pass[${nextBaseLabel}]`,
    );
    prevVisualLabel = nextBaseLabel;
  }

  let finalVideoLabel = prevVisualLabel;
  if (spec.options.format === "png") {
    const stillTime = clamp(spec.options.stillTime ?? 0, 0, Math.max(0, totalDuration - 0.05));
    filterParts.push(
      `[${prevVisualLabel}]trim=start=${stillTime.toFixed(3)}:duration=0.100,setpts=PTS-STARTPTS[vstill]`,
    );
    finalVideoLabel = "vstill";
  }

  const audioLabels: string[] = [];
  if (spec.options.format !== "png" && audioInputByClipId.size > 0) {
    let audioCounter = 0;
    for (const clip of audioCandidates) {
      const idx = audioInputByClipId.get(clip.id);
      if (idx === undefined) continue;
      audioCounter += 1;
      const aLabel = `alayer${audioCounter}`;
      const aChain: string[] = ["asetpts=PTS-STARTPTS"];
      const tempo = buildAtempoChain(clip.playbackRate ?? 1);
      if (tempo) aChain.push(tempo);
      aChain.push(`atrim=duration=${clip.duration.toFixed(3)}`, "asetpts=PTS-STARTPTS");
      const vol = clamp(clip.volume ?? 1, 0, 2);
      if (Math.abs(vol - 1) > 0.01) aChain.push(`volume=${vol.toFixed(3)}`);
      if ((clip.fadeIn ?? 0) > 0.02) {
        aChain.push(`afade=t=in:st=0:d=${Math.min(clip.duration, clip.fadeIn!).toFixed(3)}`);
      }
      if ((clip.fadeOut ?? 0) > 0.02) {
        const d = Math.min(clip.duration, clip.fadeOut!);
        aChain.push(
          `afade=t=out:st=${Math.max(0, clip.duration - d).toFixed(3)}:d=${d.toFixed(3)}`,
        );
      }
      const delayMs = Math.max(0, Math.round(clip.start * 1000));
      if (delayMs > 0) aChain.push(`adelay=${delayMs}|${delayMs}`);
      filterParts.push(`[${idx}:a]${aChain.join(",")}[${aLabel}]`);
      audioLabels.push(`[${aLabel}]`);
    }
    if (audioLabels.length > 0) {
      filterParts.push(
        `${audioLabels.join("")}amix=inputs=${audioLabels.length}:duration=longest:dropout_transition=0:normalize=0[aout]`,
      );
    }
  }

  args.push("-filter_complex", filterParts.join(";"), "-map", `[${finalVideoLabel}]`);

  if (spec.options.format === "png") {
    args.push("-frames:v", "1", outputAbsPath);
    return { args, totalDuration, width, height };
  }

  if (audioLabels.length > 0) {
    args.push("-map", "[aout]");
  }

  if (spec.options.format === "webm") {
    const crf =
      spec.options.quality === "ultra"
        ? "18"
        : spec.options.quality === "high"
          ? "24"
          : spec.options.quality === "medium"
            ? "30"
            : "36";
    args.push("-c:v", "libvpx-vp9", "-crf", crf, "-b:v", "0");
    if (audioLabels.length > 0) args.push("-c:a", "libopus", "-b:a", "128k");
  } else {
    const crf =
      spec.options.quality === "ultra"
        ? "15"
        : spec.options.quality === "high"
          ? "18"
          : spec.options.quality === "medium"
            ? "23"
            : "28";
    args.push(
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "fast",
      "-crf",
      crf,
      "-movflags",
      "+faststart",
    );
    if (audioLabels.length > 0) args.push("-c:a", "aac", "-b:a", "192k");
  }

  args.push("-t", totalDuration.toFixed(3), "-progress", "pipe:1", "-nostats", outputAbsPath);
  return { args, totalDuration, width, height };
}

export class LoomVideoExportManager {
  private readonly canvasStore: LoomCanvasStore;
  private readonly jobs = new Map<string, InternalJob>();

  constructor(deps: { canvasStore: LoomCanvasStore }) {
    this.canvasStore = deps.canvasStore;
  }

  private pruneOldJobs(): void {
    const cutoff = Date.now() - 15 * 60_000;
    for (const [id, job] of this.jobs.entries()) {
      if (
        job.createdAt < cutoff &&
        job.snapshot.status !== "queued" &&
        job.snapshot.status !== "running"
      ) {
        this.jobs.delete(id);
      }
    }
  }

  async startJob(agentId: string, spec: StartVideoExportInput): Promise<VideoExportJobSnapshot> {
    this.pruneOldJobs();
    const ffmpegBin = await resolveFfmpegBinary();
    if (!ffmpegBin) {
      throw new FfmpegUnavailableError();
    }
    const ffprobeBin = await resolveFfprobeBinary(ffmpegBin);

    const outputAbsPath = await this.canvasStore.resolveSafeFilePath(agentId, spec.outputPath);
    await mkdir(path.dirname(outputAbsPath), { recursive: true });

    const resolvedPaths = new Map<string, string>();
    const hasAudioByPath = new Map<string, boolean>();
    for (const clip of spec.project.clips) {
      if (!clip.path || clip.kind === "text") continue;
      if (!resolvedPaths.has(clip.path)) {
        const abs = await this.canvasStore.resolveSafeFilePath(agentId, clip.path);
        resolvedPaths.set(clip.path, abs);
        if (clip.kind === "video") {
          hasAudioByPath.set(abs, await probeHasAudioStream(ffprobeBin, abs));
        }
      }
    }

    const tempDir = await mkdtemp(path.join(os.tmpdir(), "loom-video-export-"));
    const textPngPaths = new Map<string, string>();
    if (spec.textOverlays) {
      for (const [clipId, base64] of Object.entries(spec.textOverlays)) {
        if (!base64) continue;
        const safeName = clipId.replace(/[^A-Za-z0-9_-]+/g, "_") || "text";
        const pngAbs = path.join(tempDir, `${safeName}.png`);
        await writeFile(pngAbs, Buffer.from(base64, "base64"));
        textPngPaths.set(clipId, pngAbs);
      }
    }

    const jobId = `vexp-${randomUUID().slice(0, 12)}`;
    const ext = path.extname(outputAbsPath) || `.${spec.options.format}`;
    const tmpOutputAbs = path.join(path.dirname(outputAbsPath), `.loom-export-${jobId}${ext}`);

    const { args, totalDuration, width, height } = buildFfmpegExportArgs({
      spec,
      resolvedPaths,
      hasAudioByPath,
      textPngPaths,
      outputAbsPath: tmpOutputAbs,
    });

    const job: InternalJob = {
      agentId,
      snapshot: {
        ok: true,
        jobId,
        status: "running",
        progress: 0.02,
        width,
        height,
        duration: totalDuration,
      },
      process: null,
      tempDir,
      tmpOutputAbs,
      createdAt: Date.now(),
    };
    this.jobs.set(jobId, job);

    const child = spawn(ffmpegBin, args, { stdio: ["ignore", "pipe", "pipe"] });
    job.process = child;

    let stderrTail = "";
    let stdoutBuf = "";

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("out_time_us=")) {
          const micros = Number(line.slice("out_time_us=".length));
          if (Number.isFinite(micros) && totalDuration > 0) {
            const pct = clamp(micros / 1_000_000 / totalDuration, 0.02, 0.98);
            if (job.snapshot.status === "running") {
              job.snapshot = { ...job.snapshot, progress: pct };
            }
          }
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString("utf8")}`.slice(-1800);
    });

    child.on("error", (err) => {
      if (job.snapshot.status === "cancelled") return;
      job.snapshot = {
        ...job.snapshot,
        status: "failed",
        error: err.message,
      };
      void this.cleanupJobArtifacts(job);
    });

    child.on("close", async (code) => {
      job.process = null;
      if (job.snapshot.status === "cancelled") {
        await this.cleanupJobArtifacts(job);
        return;
      }
      if (code === 0) {
        try {
          await rename(tmpOutputAbs, outputAbsPath);
          const info = await stat(outputAbsPath);
          this.canvasStore.notifyChanged(agentId);
          job.snapshot = {
            ...job.snapshot,
            status: "complete",
            progress: 1,
            exportedPath: spec.outputPath,
            size: info.size,
          };
        } catch (err) {
          job.snapshot = {
            ...job.snapshot,
            status: "failed",
            error: err instanceof Error ? err.message : String(err),
          };
        }
      } else {
        job.snapshot = {
          ...job.snapshot,
          status: "failed",
          error:
            stderrTail.trim().split("\n").slice(-3).join(" | ") ||
            `FFmpeg exited with code ${code}`,
        };
      }
      await this.cleanupJobArtifacts(job, true);
    });

    return { ...job.snapshot };
  }

  private async cleanupJobArtifacts(job: InternalJob, keepRenamedOutput = false): Promise<void> {
    if (job.tempDir) {
      try {
        await rm(job.tempDir, { recursive: true, force: true });
      } catch {
        // Best-effort temp cleanup.
      }
      job.tempDir = null;
    }
    if (!keepRenamedOutput && job.tmpOutputAbs) {
      try {
        await unlink(job.tmpOutputAbs);
      } catch {
        // Best-effort temp output cleanup.
      }
    }
    job.tmpOutputAbs = null;
  }

  getJob(agentId: string, jobId: string): VideoExportJobSnapshot | null {
    const job = this.jobs.get(jobId);
    if (!job || job.agentId !== agentId) return null;
    return { ...job.snapshot };
  }

  async cancelJob(agentId: string, jobId: string): Promise<VideoExportJobSnapshot | null> {
    const job = this.jobs.get(jobId);
    if (!job || job.agentId !== agentId) return null;
    if (job.snapshot.status === "queued" || job.snapshot.status === "running") {
      job.snapshot = { ...job.snapshot, status: "cancelled" };
      job.process?.kill("SIGTERM");
      await this.cleanupJobArtifacts(job);
    }
    return { ...job.snapshot };
  }

  dispose(): void {
    for (const job of this.jobs.values()) {
      job.process?.kill("SIGTERM");
      void this.cleanupJobArtifacts(job);
    }
    this.jobs.clear();
  }
}
