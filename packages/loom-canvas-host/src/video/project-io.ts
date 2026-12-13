import { tHost } from "../locale-utils";
import type { LoomTimelineManifest } from "./runtime";
import type {
  LoomVideoClip,
  LoomVideoClipKind,
  LoomVideoProject,
  LoomVideoSettings,
  LoomVideoTextStyle,
  LoomVideoTrack,
} from "./types";
import { DEFAULT_COLOR, DEFAULT_CROP, DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM } from "./types";

let clipCounter = 0;
export function nextVideoId(prefix: string): string {
  clipCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${clipCounter.toString(36)}`;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function roundTime(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function sortTracksOrder(tracks: LoomVideoTrack[]): LoomVideoTrack[] {
  const textTracks = tracks.filter((t) => t.kind === "text");
  const videoTracks = tracks.filter((t) => t.kind === "video");
  const audioTracks = tracks.filter((t) => t.kind === "audio");
  return [...textTracks, ...videoTracks, ...audioTracks];
}

export function defaultTracks(): LoomVideoTrack[] {
  return [
    {
      id: "track-text-1",
      kind: "text",
      name: tHost("文字", "Text"),
      muted: false,
      hidden: false,
      locked: false,
      solo: false,
    },
    {
      id: "track-video-1",
      kind: "video",
      name: tHost("主视频", "Main Video"),
      muted: false,
      hidden: false,
      locked: false,
      solo: false,
    },
    {
      id: "track-audio-1",
      kind: "audio",
      name: tHost("音频", "Audio"),
      muted: false,
      hidden: false,
      locked: false,
      solo: false,
    },
  ];
}

export function createDefaultSettings(partial?: Partial<LoomVideoSettings>): LoomVideoSettings {
  const width = Math.max(2, Math.round((partial?.width ?? 1920) / 2) * 2);
  const height = Math.max(2, Math.round((partial?.height ?? 1080) / 2) * 2);
  return {
    width,
    height,
    fps: partial?.fps ?? 30,
    backgroundColor: partial?.backgroundColor ?? "#000000",
    guide: partial?.guide ?? "none",
  };
}

export function createEmptyProject(
  id: string,
  title: string,
  settings?: Partial<LoomVideoSettings>,
): LoomVideoProject {
  return {
    version: 2,
    id,
    title,
    settings: createDefaultSettings(settings),
    tracks: defaultTracks(),
    clips: [],
  };
}

export function createBaseClip(input: {
  id?: string | undefined;
  trackId: string;
  kind: LoomVideoClipKind;
  name: string;
  path?: string | undefined;
  mimeType?: string | undefined;
  start: number;
  sourceIn?: number | undefined;
  duration: number;
  sourceDuration?: number | undefined;
  intrinsicWidth?: number | undefined;
  intrinsicHeight?: number | undefined;
  volume?: number | undefined;
  muted?: boolean | undefined;
  fit?: "contain" | "cover" | undefined;
  playbackRate?: number | undefined;
  loop?: boolean | undefined;
  textStyle?: LoomVideoTextStyle | undefined;
}): LoomVideoClip {
  return {
    id: input.id ?? nextVideoId("clip"),
    trackId: input.trackId,
    kind: input.kind,
    name: input.name,
    path: input.path ?? "",
    mimeType: input.mimeType ?? (input.kind === "text" ? "text/plain" : "video/mp4"),
    start: Math.max(0, roundTime(input.start)),
    sourceIn: Math.max(0, roundTime(input.sourceIn ?? 0)),
    duration: Math.max(0.1, roundTime(input.duration)),
    ...(input.sourceDuration !== undefined ? { sourceDuration: input.sourceDuration } : {}),
    ...(input.intrinsicWidth !== undefined ? { intrinsicWidth: input.intrinsicWidth } : {}),
    ...(input.intrinsicHeight !== undefined ? { intrinsicHeight: input.intrinsicHeight } : {}),
    playbackRate: clampNumber(input.playbackRate ?? 1, 0.25, 4),
    loop: Boolean(input.loop),
    volume: clampNumber(input.volume ?? 1, 0, 2),
    muted: Boolean(input.muted),
    fadeIn: 0,
    fadeOut: 0,
    transform: {
      ...DEFAULT_TRANSFORM,
      fit: input.fit ?? "contain",
    },
    crop: { ...DEFAULT_CROP },
    filterPreset: "none",
    color: { ...DEFAULT_COLOR },
    transitionIn: "none",
    transitionInDuration: 0.4,
    transitionOut: "none",
    transitionOutDuration: 0.4,
    ...(input.textStyle ? { textStyle: { ...input.textStyle } } : {}),
  };
}

export function createSingleVideoProject(
  id: string,
  title: string,
  filePath: string,
  meta: {
    duration: number;
    width: number;
    height: number;
    mimeType: string;
  },
): LoomVideoProject {
  const duration = Math.max(0.5, roundTime(meta.duration || 5));
  const width = meta.width > 0 ? Math.max(2, Math.round(meta.width / 2) * 2) : 1920;
  const height = meta.height > 0 ? Math.max(2, Math.round(meta.height / 2) * 2) : 1080;
  const base = createEmptyProject(id, title, { width, height });
  const videoTrack = base.tracks.find((t) => t.kind === "video")!;
  const clip = createBaseClip({
    trackId: videoTrack.id,
    kind: "video",
    name: title,
    path: filePath,
    mimeType: meta.mimeType,
    start: 0,
    sourceIn: 0,
    duration,
    sourceDuration: duration,
    intrinsicWidth: width,
    intrinsicHeight: height,
  });
  return { ...base, clips: [clip] };
}

export function computeTimelineFingerprint(manifest: LoomTimelineManifest): string {
  const raw = JSON.stringify({
    width: manifest.width,
    height: manifest.height,
    clips: manifest.clips,
    trackStates: manifest.trackStates,
  });
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function createProjectFromManifest(
  id: string,
  manifest: LoomTimelineManifest,
  fingerprint: string,
): LoomVideoProject {
  const settings = createDefaultSettings({
    width: manifest.width > 0 ? manifest.width : 1920,
    height: manifest.height > 0 ? manifest.height : 1080,
  });
  const tracks: LoomVideoTrack[] = [
    {
      id: "track-text-1",
      kind: "text",
      name: tHost("文字", "Text"),
      muted: false,
      hidden: false,
      locked: false,
      solo: false,
    },
  ];

  const visualTrackMap = new Map<number, string>();
  const audioTrackMap = new Map<number, string>();

  const ensureVisualTrack = (idx: number): string => {
    const existing = visualTrackMap.get(idx);
    if (existing) return existing;
    const trackId = idx === 0 ? "track-video-1" : `track-video-${idx + 1}`;
    const state = manifest.trackStates?.find((s) => s.kind === "visual" && s.index === idx);
    tracks.push({
      id: trackId,
      kind: "video",
      name:
        idx === 0 ? tHost("主视频", "Main Video") : tHost(`视频 ${idx + 1}`, `Video ${idx + 1}`),
      muted: Boolean(state?.muted),
      hidden: false,
      locked: Boolean(state?.locked),
      solo: Boolean(state?.solo),
    });
    visualTrackMap.set(idx, trackId);
    return trackId;
  };

  const ensureAudioTrack = (idx: number): string => {
    const existing = audioTrackMap.get(idx);
    if (existing) return existing;
    const trackId = idx === 0 ? "track-audio-1" : `track-audio-${idx + 1}`;
    const state = manifest.trackStates?.find((s) => s.kind === "audio" && s.index === idx);
    tracks.push({
      id: trackId,
      kind: "audio",
      name: idx === 0 ? tHost("音频", "Audio") : tHost(`音频 ${idx + 1}`, `Audio ${idx + 1}`),
      muted: Boolean(state?.muted),
      hidden: false,
      locked: Boolean(state?.locked),
      solo: Boolean(state?.solo),
    });
    audioTrackMap.set(idx, trackId);
    return trackId;
  };

  ensureVisualTrack(0);
  ensureAudioTrack(0);

  const clips: LoomVideoClip[] = [];
  for (const mc of manifest.clips || []) {
    const trackIdx = Math.max(0, mc.track ?? 0);
    const trackId = mc.kind === "audio" ? ensureAudioTrack(trackIdx) : ensureVisualTrack(trackIdx);
    clips.push(
      createBaseClip({
        id: mc.id || nextVideoId("clip"),
        trackId,
        kind: mc.kind,
        name: mc.name || "Clip",
        path: mc.path,
        mimeType: mc.mimeType,
        start: mc.start,
        sourceIn: mc.sourceIn,
        duration: mc.duration,
        sourceDuration: mc.sourceDuration,
        volume: mc.volume,
        muted: mc.muted,
        fit: mc.fit,
        playbackRate: mc.playbackRate,
        loop: mc.loop,
      }),
    );
  }

  return {
    version: 2,
    id,
    title: manifest.title || "Timeline",
    settings,
    tracks: sortTracksOrder(tracks),
    clips,
    timelineFingerprint: fingerprint,
  };
}

export function reconcileProjectWithManifest(
  saved: LoomVideoProject,
  manifest: LoomTimelineManifest,
  fingerprint: string,
): LoomVideoProject {
  if (saved.timelineFingerprint === fingerprint) {
    return saved;
  }
  const fresh = createProjectFromManifest(saved.id, manifest, fingerprint);
  const savedById = new Map(saved.clips.map((c) => [c.id, c]));
  const mergedBaseClips = fresh.clips.map((clip) => {
    const prev = savedById.get(clip.id);
    if (!prev) return clip;
    return {
      ...clip,
      intrinsicWidth: prev.intrinsicWidth ?? clip.intrinsicWidth,
      intrinsicHeight: prev.intrinsicHeight ?? clip.intrinsicHeight,
      transform: prev.transform,
      crop: prev.crop,
      filterPreset: prev.filterPreset,
      color: prev.color,
      transitionIn: prev.transitionIn,
      transitionInDuration: prev.transitionInDuration,
      transitionOut: prev.transitionOut,
      transitionOutDuration: prev.transitionOutDuration,
      fadeIn: prev.fadeIn,
      fadeOut: prev.fadeOut,
    };
  });
  const preservedTextClips = saved.clips.filter((c) => c.kind === "text");
  const existingTrackIds = new Set(fresh.tracks.map((t) => t.id));
  const extraTracks = saved.tracks.filter((t) => t.kind === "text" && !existingTrackIds.has(t.id));
  return {
    ...fresh,
    settings: {
      ...fresh.settings,
      fps: saved.settings.fps,
      backgroundColor: saved.settings.backgroundColor,
      guide: saved.settings.guide,
    },
    tracks: sortTracksOrder([...fresh.tracks, ...extraTracks]),
    clips: [...mergedBaseClips, ...preservedTextClips],
  };
}

export function parseSavedVideoProject(raw: string): LoomVideoProject | null {
  try {
    const parsed = JSON.parse(raw) as Partial<LoomVideoProject> | null;
    if (
      parsed?.version !== 2 ||
      !Array.isArray(parsed.tracks) ||
      !Array.isArray(parsed.clips) ||
      !parsed.settings
    ) {
      return null;
    }
    return parsed as LoomVideoProject;
  } catch {
    return null;
  }
}

function parseCueTimestamp(raw: string): number {
  const clean = raw.trim().replace(",", ".");
  const parts = clean.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
  if (parts.length === 2) return (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
  return parts[0] ?? 0;
}

export function parseSrtOrVtt(raw: string): Array<{ start: number; end: number; text: string }> {
  const normalized = raw
    .replace(/\r\n/g, "\n")
    .replace(/^WEBVTT[^\n]*\n+/i, "")
    .trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\n{2,}/);
  const cues: Array<{ start: number; end: number; text: string }> = [];
  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trimEnd())
      .filter(Boolean);
    const arrowIdx = lines.findIndex((l) => l.includes("-->"));
    if (arrowIdx < 0) continue;
    const timingLine = lines[arrowIdx]!;
    const [startRaw, endRaw] = timingLine.split("-->");
    if (!startRaw || !endRaw) continue;
    const start = roundTime(parseCueTimestamp(startRaw));
    const end = roundTime(parseCueTimestamp(endRaw.trim().split(/\s+/)[0] ?? endRaw));
    const text = lines
      .slice(arrowIdx + 1)
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!text || end <= start) continue;
    cues.push({ start, end, text });
  }
  return cues;
}

export interface VideoHistoryState {
  past: LoomVideoProject[];
  present: LoomVideoProject;
  future: LoomVideoProject[];
  lastCoalesceKey: string | null;
  lastCoalesceAt: number;
}

const MAX_HISTORY = 60;

export function createVideoHistory(initial: LoomVideoProject): VideoHistoryState {
  return {
    past: [],
    present: initial,
    future: [],
    lastCoalesceKey: null,
    lastCoalesceAt: 0,
  };
}

export function pushVideoHistory(
  history: VideoHistoryState,
  next: LoomVideoProject,
  coalesceKey?: string,
): VideoHistoryState {
  if (next === history.present) return history;
  const now = Date.now();
  if (
    coalesceKey &&
    history.lastCoalesceKey === coalesceKey &&
    now - history.lastCoalesceAt < 800
  ) {
    return {
      ...history,
      present: next,
      future: [],
      lastCoalesceAt: now,
    };
  }
  const nextPast = [...history.past, history.present];
  if (nextPast.length > MAX_HISTORY) nextPast.shift();
  return {
    past: nextPast,
    present: next,
    future: [],
    lastCoalesceKey: coalesceKey ?? null,
    lastCoalesceAt: now,
  };
}

export function undoVideoHistory(history: VideoHistoryState): VideoHistoryState {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1]!;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, MAX_HISTORY),
    lastCoalesceKey: null,
    lastCoalesceAt: 0,
  };
}

export function redoVideoHistory(history: VideoHistoryState): VideoHistoryState {
  if (history.future.length === 0) return history;
  const next = history.future[0]!;
  return {
    past: [...history.past, history.present].slice(-MAX_HISTORY),
    present: next,
    future: history.future.slice(1),
    lastCoalesceKey: null,
    lastCoalesceAt: 0,
  };
}

export { DEFAULT_TEXT_STYLE };
