import { isPngBytes } from "./media/media-sniff.js";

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

export class FfmpegUnavailableError extends Error {
  readonly code = "FFMPEG_UNAVAILABLE";
  constructor(message = "FFmpeg binary is not available on this host") {
    super(message);
    this.name = "FfmpegUnavailableError";
  }
}

export class VideoExportValidationError extends Error {
  readonly code = "VIDEO_EXPORT_INVALID";
  constructor(message: string) {
    super(message);
    this.name = "VideoExportValidationError";
  }
}

export class VideoExportBusyError extends Error {
  readonly code = "VIDEO_EXPORT_BUSY";
  constructor(message = "Too many video exports are already running. Please try again shortly.") {
    super(message);
    this.name = "VideoExportBusyError";
  }
}

const MAX_VIDEO_EXPORT_DIMENSION = 3840;
const MIN_VIDEO_EXPORT_DIMENSION = 64;
const MAX_VIDEO_EXPORT_TRACKS = 32;
const MAX_VIDEO_EXPORT_CLIPS = 300;
const MAX_VIDEO_EXPORT_CLIP_DURATION_SEC = 3600;
const MAX_VIDEO_EXPORT_OVERLAYS = 100;
const MAX_VIDEO_EXPORT_OVERLAY_BYTES = 16 * 1024 * 1024;

export function validateVideoExportInput(spec: StartVideoExportInput): void {
  const { options, project, textOverlays } = spec;
  if (options.format !== "mp4" && options.format !== "webm" && options.format !== "png") {
    throw new VideoExportValidationError(`Unsupported export format: ${String(options.format)}`);
  }
  if (
    !Number.isFinite(options.width) ||
    !Number.isFinite(options.height) ||
    options.width < MIN_VIDEO_EXPORT_DIMENSION ||
    options.width > MAX_VIDEO_EXPORT_DIMENSION ||
    options.height < MIN_VIDEO_EXPORT_DIMENSION ||
    options.height > MAX_VIDEO_EXPORT_DIMENSION
  ) {
    throw new VideoExportValidationError(
      `Export dimensions must be between ${MIN_VIDEO_EXPORT_DIMENSION} and ${MAX_VIDEO_EXPORT_DIMENSION}.`,
    );
  }
  if (options.fps !== 24 && options.fps !== 30 && options.fps !== 60) {
    throw new VideoExportValidationError(`Unsupported export fps: ${String(options.fps)}`);
  }
  if (project.tracks.length > MAX_VIDEO_EXPORT_TRACKS) {
    throw new VideoExportValidationError(
      `Export project exceeds maximum of ${MAX_VIDEO_EXPORT_TRACKS} tracks.`,
    );
  }
  if (project.clips.length > MAX_VIDEO_EXPORT_CLIPS) {
    throw new VideoExportValidationError(
      `Export project exceeds maximum of ${MAX_VIDEO_EXPORT_CLIPS} clips.`,
    );
  }
  for (const clip of project.clips) {
    if (
      !Number.isFinite(clip.duration) ||
      clip.duration <= 0 ||
      clip.duration > MAX_VIDEO_EXPORT_CLIP_DURATION_SEC
    ) {
      throw new VideoExportValidationError(
        `Clip duration must be positive and at most ${MAX_VIDEO_EXPORT_CLIP_DURATION_SEC}s.`,
      );
    }
    if (!Number.isFinite(clip.start) || clip.start < 0) {
      throw new VideoExportValidationError("Clip start time must be non-negative.");
    }
  }
  if (textOverlays) {
    const entries = Object.entries(textOverlays);
    if (entries.length > MAX_VIDEO_EXPORT_OVERLAYS) {
      throw new VideoExportValidationError(
        `Export exceeds maximum of ${MAX_VIDEO_EXPORT_OVERLAYS} text overlays.`,
      );
    }
  }
}

export function decodeValidatedPngOverlay(clipId: string, base64: string): Buffer {
  const cleaned = base64.replace(/^data:image\/png;base64,/i, "").trim();
  const estimatedBytes = Math.ceil((cleaned.length * 3) / 4);
  if (estimatedBytes > MAX_VIDEO_EXPORT_OVERLAY_BYTES) {
    throw new VideoExportValidationError(
      `Text overlay "${clipId}" exceeds maximum size of ${MAX_VIDEO_EXPORT_OVERLAY_BYTES} bytes.`,
    );
  }
  const bytes = Buffer.from(cleaned, "base64");
  if (bytes.length > MAX_VIDEO_EXPORT_OVERLAY_BYTES || !isPngBytes(bytes)) {
    throw new VideoExportValidationError(`Text overlay "${clipId}" is not a valid PNG image.`);
  }
  return bytes;
}

export function clampVideoExportNumber(v: number, min: number, max: number): number {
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
  let r = clampVideoExportNumber(rate, 0.25, 4);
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

function isTrackVisible(tracks: VideoExportTrackInput[], trackId: string): boolean {
  const track = tracks.find((t) => t.id === trackId);
  if (!track || track.hidden) return false;
  const anySolo = tracks.some((t) => t.kind !== "audio" && t.solo);
  return !anySolo || Boolean(track.solo);
}

function isTrackAudible(tracks: VideoExportTrackInput[], trackId: string): boolean {
  const track = tracks.find((t) => t.id === trackId);
  if (!track || track.muted) return false;
  const anySolo = tracks.some((t) => (t.kind === "audio" || t.kind === "video") && t.solo);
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
  let presetTempBias = 0;

  if (preset === "cinema") {
    contrast *= 1.12;
    saturation *= 0.88;
    brightness -= 0.04;
  } else if (preset === "warm") {
    saturation *= 1.16;
    brightness += 0.03;
    presetTempBias = 18;
  } else if (preset === "cool") {
    saturation *= 0.92;
    contrast *= 1.06;
    presetTempBias = -18;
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
    presetTempBias = 15;
  }

  brightness = clampVideoExportNumber(brightness, -1, 1);
  contrast = clampVideoExportNumber(contrast, 0.2, 2.5);
  saturation = clampVideoExportNumber(saturation, 0, 3);

  if (
    Math.abs(brightness) > 0.005 ||
    Math.abs(contrast - 1) > 0.005 ||
    Math.abs(saturation - 1) > 0.005
  ) {
    filters.push(
      `eq=brightness=${brightness.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}`,
    );
  }
  const tempNorm = clampVideoExportNumber(
    ((clip.color?.temperature ?? 0) + presetTempBias) / 100,
    -1,
    1,
  );
  if (Math.abs(tempNorm) > 0.01) {
    const rs = (tempNorm * 0.2).toFixed(3);
    const rm = (tempNorm * 0.15).toFixed(3);
    const bs = (-tempNorm * 0.2).toFixed(3);
    const bm = (-tempNorm * 0.15).toFixed(3);
    filters.push(`colorbalance=rs=${rs}:rm=${rm}:bs=${bs}:bm=${bm}`);
  }
  const blur = clampVideoExportNumber(clip.color?.blur ?? 0, 0, 24);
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
      const rate = clampVideoExportNumber(clip.playbackRate ?? 1, 0.25, 4);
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

  const audioCandidates =
    spec.options.format !== "png" && spec.options.includeAudio
      ? spec.project.clips.filter((c) => {
          if (c.muted || !c.path) return false;
          if (!isTrackAudible(spec.project.tracks, c.trackId)) return false;
          const abs = resolvedPaths.get(c.path);
          if (c.kind === "audio") {
            return Boolean(abs && (!hasAudioByPath.has(abs) || hasAudioByPath.get(abs)));
          }
          if (c.kind === "video") {
            if (!isTrackVisible(spec.project.tracks, c.trackId)) return false;
            return Boolean(abs && hasAudioByPath.get(abs));
          }
          return false;
        })
      : [];

  const audioInputByClipId = new Map<string, number>();
  for (const clip of audioCandidates) {
    const absPath = resolvedPaths.get(clip.path);
    if (!absPath) continue;
    const rate = clampVideoExportNumber(clip.playbackRate ?? 1, 0.25, 4);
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
      const chain: string[] = [
        "setpts=PTS-STARTPTS",
        `scale=${width}:${height}`,
        "format=rgba",
        `fps=${fps}`,
      ];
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
      if (start > 0) {
        chain.push(`setpts=PTS+${start.toFixed(3)}/TB`);
      }
      filterParts.push(`[${idx}:v]${chain.join(",")}[${layerLabel}]`);
      filterParts.push(
        `[${prevVisualLabel}][${layerLabel}]overlay=x=0:y=0:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})':eof_action=pass[${nextBaseLabel}]`,
      );
      prevVisualLabel = nextBaseLabel;
      continue;
    }

    const rate =
      clip.kind === "video" ? clampVideoExportNumber(clip.playbackRate ?? 1, 0.25, 4) : 1;
    const chain: string[] = [
      Math.abs(rate - 1) > 1e-3
        ? `setpts=(PTS-STARTPTS)/${rate.toFixed(4)}`
        : "setpts=PTS-STARTPTS",
    ];

    const scale = clampVideoExportNumber(clip.transform?.scale ?? 1, 0.1, 4);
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

    chain.push(...computeFilterEqArgs(clip));
    chain.push("format=rgba");

    const cropL = clampVideoExportNumber(clip.crop?.left ?? 0, 0, 45) / 100;
    const cropR = clampVideoExportNumber(clip.crop?.right ?? 0, 0, 45) / 100;
    const cropT = clampVideoExportNumber(clip.crop?.top ?? 0, 0, 45) / 100;
    const cropB = clampVideoExportNumber(clip.crop?.bottom ?? 0, 0, 45) / 100;
    if (cropL > 0 || cropR > 0 || cropT > 0 || cropB > 0) {
      const wFactor = Math.max(0.1, 1 - cropL - cropR).toFixed(4);
      const hFactor = Math.max(0.1, 1 - cropT - cropB).toFixed(4);
      chain.push(
        `crop=max(2\\,iw*${wFactor}):max(2\\,ih*${hFactor}):iw*${cropL.toFixed(4)}:ih*${cropT.toFixed(4)}`,
        `pad='max(iw,ceil(iw/${wFactor}))':'max(ih,ceil(ih/${hFactor}))':'min(ow-iw,floor(ow*${cropL.toFixed(4)}))':'min(oh-ih,floor(oh*${cropT.toFixed(4)}))':color=0x00000000`,
      );
    }

    if (clip.transform?.flipH) chain.push("hflip");
    if (clip.transform?.flipV) chain.push("vflip");

    const rotDeg = clip.transform?.rotation ?? 0;
    if (Math.abs(rotDeg) > 0.1) {
      const rad = ((rotDeg * Math.PI) / 180).toFixed(5);
      chain.push(`rotate=${rad}:c=none:ow=rotw(${rad}):oh=roth(${rad})`);
    }

    const opacity = clampVideoExportNumber(clip.transform?.opacity ?? 1, 0, 1);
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

    chain.push(`fps=${fps}`);
    if (start > 0) {
      chain.push(`setpts=PTS+${start.toFixed(3)}/TB`);
    }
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
    const stillTime = clampVideoExportNumber(
      spec.options.stillTime ?? 0,
      0,
      Math.max(0, totalDuration - 0.05),
    );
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
      const vol = clampVideoExportNumber(clip.volume ?? 1, 0, 2);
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
      if (delayMs > 0) aChain.push(`adelay=${delayMs}:all=1`);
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
