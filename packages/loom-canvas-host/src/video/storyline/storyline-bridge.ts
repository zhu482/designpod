import type {
  StoryboardAspectRatio,
  VideoMusicTrack,
  VideoStorylineProject,
  VideoStorylineSegment,
} from "@designpod/canvas-contracts";
import {
  createEmptyVideoStorylineProject,
  parseVideoStorylineProject,
  toClipEditorTimeline,
} from "@designpod/canvas-contracts";
import { createBaseClip, createDefaultSettings } from "../project-io";
import type { LoomTimelineManifest, LoomTimelineManifestClip } from "../runtime";
import { isTimelineManifestPath } from "../runtime";
import type { LoomVideoClip, LoomVideoProject, LoomVideoTrack } from "../types";
import { DEFAULT_TEXT_STYLE } from "../types";

export interface StorylineHistoryState {
  past: VideoStorylineProject[];
  present: VideoStorylineProject;
  future: VideoStorylineProject[];
  lastCoalesceKey?: string | undefined;
}

export interface ParsedStorylineDocument {
  project: VideoStorylineProject;
  sourceKind: "storyline" | "timeline_manifest";
  sourceNodeId?: string | undefined;
  autoAction?: "export" | "saveToCanvas" | undefined;
}

const MAX_HISTORY_STEPS = 40;

export function createStorylineHistory(initial: VideoStorylineProject): StorylineHistoryState {
  return {
    past: [],
    present: initial,
    future: [],
    lastCoalesceKey: undefined,
  };
}

export function pushStorylineHistory(
  history: StorylineHistoryState,
  next: VideoStorylineProject,
  coalesceKey?: string,
): StorylineHistoryState {
  if (next === history.present) return history;
  if (coalesceKey && history.lastCoalesceKey === coalesceKey && history.past.length > 0) {
    return {
      past: history.past,
      present: next,
      future: [],
      lastCoalesceKey: coalesceKey,
    };
  }
  const past = [...history.past, history.present];
  if (past.length > MAX_HISTORY_STEPS) past.shift();
  return {
    past,
    present: next,
    future: [],
    lastCoalesceKey: coalesceKey,
  };
}

export function undoStorylineHistory(history: StorylineHistoryState): StorylineHistoryState {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1]!;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, MAX_HISTORY_STEPS),
    lastCoalesceKey: undefined,
  };
}

export function redoStorylineHistory(history: StorylineHistoryState): StorylineHistoryState {
  if (history.future.length === 0) return history;
  const next = history.future[0]!;
  return {
    past: [...history.past, history.present].slice(-MAX_HISTORY_STEPS),
    present: next,
    future: history.future.slice(1),
    lastCoalesceKey: undefined,
  };
}

function inferAspectRatio(width: number, height: number): StoryboardAspectRatio {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return "16:9";
  }
  const ratio = width / height;
  if (Math.abs(ratio - 9 / 16) < 0.12) return "9:16";
  if (Math.abs(ratio - 1) < 0.12) return "1:1";
  if (Math.abs(ratio - 4 / 3) < 0.12) return "4:3";
  if (Math.abs(ratio - 3 / 4) < 0.12) return "3:4";
  return "16:9";
}

function clipToStorylineSegment(
  clip: LoomTimelineManifestClip,
  index: number,
): VideoStorylineSegment {
  const code = String(index + 1).padStart(2, "0");
  const isVideo = clip.kind === "video";
  const durationSec = Math.max(0.4, Math.round((clip.duration || 3) * 1000) / 1000);
  const nowIso = new Date(0).toISOString();
  return {
    id: clip.id || `clip-${index + 1}`,
    code,
    beatLabel: clip.name?.trim() || `镜头 ${code}`,
    state: isVideo ? "video" : "still",
    durationSec,
    story: clip.story ?? "",
    subtitle: clip.subtitle ?? "",
    nextFlow: clip.nextFlow ?? "",
    engine: clip.sourceHtmlPath ? "code" : "ai_video",
    assetRefs: [],
    ...(isVideo ? { videoPath: clip.path } : { stillPath: clip.path }),
    ...(clip.mimeType ? { mimeType: clip.mimeType } : {}),
    ...(clip.sourceNodeId ? { sourceNodeId: clip.sourceNodeId } : {}),
    ...(clip.sourceMemberId ? { sourceMemberId: clip.sourceMemberId } : {}),
    ...(clip.sourceHtmlPath ? { sourceHtmlPath: clip.sourceHtmlPath } : {}),
    sourceIn: Math.max(0, clip.sourceIn ?? 0),
    ...(clip.sourceDuration !== undefined && clip.sourceDuration > 0
      ? { sourceDuration: clip.sourceDuration }
      : {}),
    playbackRate: clip.playbackRate ?? 1,
    volume: clip.volume ?? 1,
    muted: Boolean(clip.muted),
    activeVersion: 1,
    versions: [
      {
        version: 1,
        state: isVideo ? "video" : "still",
        engine: "ai_video",
        note: isVideo ? "v1 · 导入视频" : "v1 · 导入静帧",
        createdAt: nowIso,
        ...(isVideo ? { videoPath: clip.path } : { stillPath: clip.path }),
        ...(clip.mimeType ? { mimeType: clip.mimeType } : {}),
      },
    ],
  };
}

function audioClipToMusicTrack(clip: LoomTimelineManifestClip): VideoMusicTrack {
  return {
    id: clip.id || "bgm-1",
    name: clip.name?.trim() || "配乐",
    path: clip.path,
    mimeType: clip.mimeType || "audio/mpeg",
    ...(clip.sourceNodeId ? { sourceNodeId: clip.sourceNodeId } : {}),
    offsetSec: Math.max(0, clip.sourceIn ?? 0),
    volume: clip.volume ?? 0.8,
    muted: Boolean(clip.muted),
    fadeIn: clip.fadeIn ?? 0,
    fadeOut: clip.fadeOut ?? 0,
  };
}

/**
 * Converts a legacy or canvas-originated `LoomTimelineManifest` into a unified v2 `VideoStorylineProject`.
 */
export function fromTimelineManifest(
  manifest: LoomTimelineManifest,
  fallback: { id: string; title: string },
): VideoStorylineProject {
  const width = manifest.width > 0 ? manifest.width : 1920;
  const height = manifest.height > 0 ? manifest.height : 1080;
  const base = createEmptyVideoStorylineProject({
    id: fallback.id,
    title: manifest.title?.trim() || fallback.title,
    aspectRatio: inferAspectRatio(width, height),
  });

  const visualClips = manifest.clips
    .filter((c) => c.kind === "image" || c.kind === "video")
    .sort((a, b) => a.start - b.start);
  const audioClip = manifest.clips.find((c) => c.kind === "audio");

  const segments: VideoStorylineSegment[] = [];
  let cursor = 0;
  let visualIndex = 0;
  for (const clip of visualClips) {
    const gapSec = Math.round((clip.start - cursor) * 1000) / 1000;
    if (gapSec >= 0.2) {
      segments.push({
        id: `gap-${visualIndex}-${Math.round(cursor * 100)}`,
        code: "空档",
        beatLabel: "待补齐",
        state: "gap",
        durationSec: gapSec,
        story: "",
        subtitle: "",
        nextFlow: "",
        engine: "ai_video",
        assetRefs: [],
        sourceIn: 0,
        playbackRate: 1,
        volume: 1,
        muted: false,
        activeVersion: 0,
        versions: [],
      });
    }
    const seg = clipToStorylineSegment(clip, visualIndex);
    segments.push(seg);
    visualIndex += 1;
    cursor = Math.max(cursor, clip.start + seg.durationSec);
  }

  return {
    ...base,
    width,
    height,
    segments,
    ...(manifest.scriptNodeId ? { scriptNodeId: manifest.scriptNodeId } : {}),
    ...(audioClip ? { music: audioClipToMusicTrack(audioClip) } : {}),
  };
}

function manifestClipSyncKey(clip: {
  sourceNodeId?: string | undefined;
  sourceMemberId?: string | undefined;
}): string | null {
  const key = clip.sourceMemberId?.trim() || clip.sourceNodeId?.trim();
  return key || null;
}

/**
 * Reconciles a previously saved storyline inside a `.timeline.json` manifest with
 * live updates from upstream canvas cards:
 * - Hot-swaps media in place when an existing source card updates its path (preserving story,
 *   subtitle, nextFlow, duration, splits, and recording a new segment version).
 * - Updates the music track in place when the wired audio card changes version (preserving BPM & mix).
 * - Appends genuinely new clips added on the canvas since the last detail-mode edit.
 */
function reconcileStorylineWithManifest(
  saved: VideoStorylineProject,
  manifest: LoomTimelineManifest,
): VideoStorylineProject {
  const visualClips = manifest.clips
    .filter((c) => (c.kind === "image" || c.kind === "video") && Boolean(c.path))
    .sort((a, b) => a.start - b.start);

  const incomingBySyncKey = new Map<string, LoomTimelineManifestClip>();
  const incomingVideoByParentId = new Map<string, LoomTimelineManifestClip>();
  for (const clip of visualClips) {
    const syncKey = manifestClipSyncKey(clip);
    if (syncKey && !incomingBySyncKey.has(syncKey)) {
      incomingBySyncKey.set(syncKey, clip);
    }
    if (clip.kind === "video") {
      for (const parentId of clip.derivedFromNodeIds ?? []) {
        const clean = parentId.trim();
        if (clean && !incomingVideoByParentId.has(clean)) {
          incomingVideoByParentId.set(clean, clip);
        }
      }
    }
  }

  let changed = false;
  const matchedSyncKeys = new Set<string>();
  const existingPaths = new Set<string>();
  const existingIds = new Set<string>();
  const nowIso = new Date().toISOString();

  const updatedSegments = saved.segments.map((seg) => {
    existingIds.add(seg.id);
    const segSyncKey = manifestClipSyncKey(seg);
    if (segSyncKey) {
      let incoming = incomingBySyncKey.get(segSyncKey);
      let upgradedFromStill = false;
      if (!incoming && seg.state === "still") {
        const derived = incomingVideoByParentId.get(segSyncKey);
        const derivedKey = derived ? manifestClipSyncKey(derived) : null;
        if (derived && derivedKey && !matchedSyncKeys.has(derivedKey)) {
          incoming = derived;
          upgradedFromStill = true;
        }
      }
      if (incoming) {
        const incomingSyncKey = manifestClipSyncKey(incoming) ?? segSyncKey;
        matchedSyncKeys.add(incomingSyncKey);
        const currentPath = seg.state === "video" ? seg.videoPath : seg.stillPath;
        const incomingIsVideo = incoming.kind === "video";
        const nextState = incomingIsVideo ? "video" : "still";
        const mediaChanged =
          upgradedFromStill ||
          currentPath !== incoming.path ||
          seg.state !== nextState ||
          (incoming.sourceHtmlPath && seg.sourceHtmlPath !== incoming.sourceHtmlPath);
        const incomingStory = incoming.story?.trim() ?? "";
        const incomingSubtitle = incoming.subtitle?.trim() ?? "";
        const incomingNextFlow = incoming.nextFlow?.trim() ?? "";
        const storySyncChanged =
          (incomingStory && !seg.story.trim()) ||
          (incomingSubtitle && !seg.subtitle.trim()) ||
          (incomingNextFlow && !seg.nextFlow.trim());
        if (mediaChanged || storySyncChanged) {
          changed = true;
          const nextVersionNum =
            seg.versions.reduce((max, v) => Math.max(max, v.version), seg.activeVersion || 0) + 1;
          const nextSeg: VideoStorylineSegment = {
            ...seg,
            state: nextState,
            story: seg.story.trim() ? seg.story : incomingStory,
            subtitle: seg.subtitle.trim() ? seg.subtitle : incomingSubtitle,
            nextFlow: seg.nextFlow.trim() ? seg.nextFlow : incomingNextFlow,
            ...(incoming.sourceNodeId ? { sourceNodeId: incoming.sourceNodeId } : {}),
            ...(incoming.sourceMemberId ? { sourceMemberId: incoming.sourceMemberId } : {}),
            ...(incomingIsVideo
              ? { videoPath: incoming.path }
              : { stillPath: incoming.path, videoPath: undefined }),
            ...(incoming.mimeType ? { mimeType: incoming.mimeType } : {}),
            ...(incoming.sourceHtmlPath ? { sourceHtmlPath: incoming.sourceHtmlPath } : {}),
            ...(incoming.sourceDuration !== undefined && incoming.sourceDuration > 0
              ? { sourceDuration: incoming.sourceDuration }
              : incomingIsVideo
                ? { sourceDuration: undefined }
                : {}),
            sourceIn: incomingIsVideo ? seg.sourceIn : 0,
            ...(mediaChanged
              ? {
                  activeVersion: nextVersionNum,
                  versions: [
                    ...seg.versions,
                    {
                      version: nextVersionNum,
                      state: nextState,
                      engine: incoming.sourceHtmlPath ? "code" : seg.engine,
                      note: upgradedFromStill
                        ? `v${nextVersionNum} · 静帧升级成片`
                        : incoming.sourceHtmlPath
                          ? `v${nextVersionNum} · 网页动效同步`
                          : incomingIsVideo
                            ? `v${nextVersionNum} · 源视频同步`
                            : `v${nextVersionNum} · 源图片同步`,
                      createdAt: nowIso,
                      ...(incomingIsVideo
                        ? { videoPath: incoming.path }
                        : { stillPath: incoming.path }),
                      ...(incoming.mimeType ? { mimeType: incoming.mimeType } : {}),
                    },
                  ],
                }
              : {}),
          };
          existingPaths.add(incoming.path);
          return nextSeg;
        }
      }
    }
    if (seg.videoPath) existingPaths.add(seg.videoPath);
    if (seg.stillPath) existingPaths.add(seg.stillPath);
    return seg;
  });

  const newVisualClips = visualClips.filter((c) => {
    const syncKey = manifestClipSyncKey(c);
    if (syncKey && matchedSyncKeys.has(syncKey)) return false;
    return !existingIds.has(c.id) && !existingPaths.has(c.path);
  });

  const audioClip = manifest.clips.find((c) => c.kind === "audio" && c.path);
  let nextMusic = saved.music;
  if (audioClip) {
    if (!saved.music) {
      nextMusic = audioClipToMusicTrack(audioClip);
      changed = true;
    } else if (
      audioClip.path !== saved.music.path &&
      (!saved.music.sourceNodeId ||
        !audioClip.sourceNodeId ||
        saved.music.sourceNodeId === audioClip.sourceNodeId)
    ) {
      nextMusic = {
        ...saved.music,
        name: audioClip.name?.trim() || saved.music.name,
        path: audioClip.path,
        mimeType: audioClip.mimeType || saved.music.mimeType,
        ...(audioClip.sourceNodeId ? { sourceNodeId: audioClip.sourceNodeId } : {}),
      };
      changed = true;
    }
  }

  const nextScriptNodeId = manifest.scriptNodeId || saved.scriptNodeId;
  const scriptNodeChanged = Boolean(nextScriptNodeId && nextScriptNodeId !== saved.scriptNodeId);

  if (newVisualClips.length === 0 && !changed && !scriptNodeChanged) {
    return saved;
  }

  const baseCount = updatedSegments.filter((s) => s.state !== "gap").length;
  const appended = newVisualClips.map((clip, i) => clipToStorylineSegment(clip, baseCount + i));
  return {
    ...saved,
    segments: appended.length > 0 ? [...updatedSegments, ...appended] : updatedSegments,
    ...(nextScriptNodeId ? { scriptNodeId: nextScriptNodeId } : {}),
    ...(nextMusic ? { music: nextMusic } : {}),
  };
}

function isTimelineManifestRecord(value: unknown): value is LoomTimelineManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return rec.kind === "loom-timeline-manifest" && Array.isArray(rec.clips);
}

/**
 * Unified parser for `.storyboard.json`, `.timeline.json`, and `.clip.json`:
 * - Native v2 `VideoStorylineProject`
 * - Legacy v1 `StoryboardPlan` (auto-upgraded)
 * - Canvas `LoomTimelineManifest` (preserving embedded v2 storyline & reconciling new canvas clips)
 */
export function parseStorylineDocument(
  rawContent: string,
  fallback: { id: string; title: string },
): ParsedStorylineDocument | null {
  try {
    const parsed: unknown = JSON.parse(rawContent);
    if (isTimelineManifestRecord(parsed)) {
      const embedded = parsed.storyline
        ? parseVideoStorylineProject(parsed.storyline, fallback)
        : null;
      const project = embedded
        ? reconcileStorylineWithManifest(embedded, parsed)
        : fromTimelineManifest(parsed, fallback);
      return {
        project,
        sourceKind: "timeline_manifest",
        sourceNodeId: parsed.nodeId?.trim() || undefined,
        autoAction: parsed.autoAction,
      };
    }

    const project = parseVideoStorylineProject(parsed, fallback);
    if (!project) return null;
    return {
      project,
      sourceKind: "storyline",
    };
  } catch {
    return null;
  }
}

/**
 * Parses a workspace `.storyboard.json` or `.timeline.json` into a canonical v2 VideoStorylineProject.
 */
export function parseInitialStoryline(
  rawContent: string,
  fallback: { id: string; title: string },
): VideoStorylineProject | null {
  return parseStorylineDocument(rawContent, fallback)?.project ?? null;
}

/**
 * Serializes a v2 VideoStorylineProject back to disk:
 * - For `.timeline.json` / `.clip.json`, writes a dual-compatible `LoomTimelineManifest` envelope
 *   containing both projected `clips` and the lossless `storyline` payload.
 * - For `.storyboard.json`, writes the canonical v2 `VideoStorylineProject`.
 */
export function serializeStorylineDocument(
  project: VideoStorylineProject,
  meta: {
    filePath: string;
    sourceKind?: "storyline" | "timeline_manifest" | undefined;
    sourceNodeId?: string | undefined;
  },
): string {
  if (meta.sourceKind === "timeline_manifest" || isTimelineManifestPath(meta.filePath)) {
    const projected = toClipEditorTimeline(project);
    const envelope: LoomTimelineManifest = {
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: meta.sourceNodeId ?? "",
      title: project.title,
      width: project.width,
      height: project.height,
      clips: projected.clips,
      ...(projected.trackStates ? { trackStates: projected.trackStates } : {}),
      ...(project.scriptNodeId ? { scriptNodeId: project.scriptNodeId } : {}),
      storyline: project,
    };
    return `${JSON.stringify(envelope, null, 2)}\n`;
  }
  return `${JSON.stringify(project, null, 2)}\n`;
}

/**
 * Projects a unified v2 VideoStorylineProject into a `LoomVideoProject`
 * consumed directly by the existing `PreviewStage`, `PlaybackClock`, `ExportVideoModal`,
 * and `executeVideoExport` (local FFmpeg pipeline).
 */
export function storylineToLoomVideoProject(storyline: VideoStorylineProject): LoomVideoProject {
  const clipTimeline = toClipEditorTimeline(storyline);
  const settings = createDefaultSettings({
    width: storyline.width,
    height: storyline.height,
    fps: storyline.fps,
    backgroundColor: "#0b0c0f",
  });

  const tracks: LoomVideoTrack[] = [
    {
      id: "track-text-1",
      kind: "text",
      name: "字幕",
      muted: false,
      hidden: false,
      locked: false,
      solo: false,
    },
    {
      id: "track-video-1",
      kind: "video",
      name: "主画面",
      muted: false,
      hidden: false,
      locked: false,
      solo: false,
    },
    {
      id: "track-audio-1",
      kind: "audio",
      name: "音乐",
      muted: Boolean(storyline.music?.muted),
      hidden: false,
      locked: false,
      solo: false,
    },
  ];

  const clips: LoomVideoClip[] = [];

  for (const mc of clipTimeline.clips) {
    clips.push(
      createBaseClip({
        id: mc.id,
        trackId: mc.kind === "audio" ? "track-audio-1" : "track-video-1",
        kind: mc.kind,
        name: mc.name,
        path: mc.path,
        mimeType: mc.mimeType,
        start: mc.start,
        sourceIn: mc.sourceIn,
        duration: mc.duration,
        sourceDuration: mc.sourceDuration,
        volume: mc.volume,
        muted: mc.muted,
        fit: mc.fit ?? "cover",
        playbackRate: mc.playbackRate,
        loop: mc.loop,
        fadeIn: mc.fadeIn,
        fadeOut: mc.fadeOut,
      }),
    );
  }

  // Project non-empty segment subtitles onto the standard text track so both PreviewStage
  // and FFmpeg PNG text overlays render subtitles identically without duplication.
  let cursor = 0;
  for (const seg of storyline.segments) {
    const start = Math.round(cursor * 1000) / 1000;
    const duration = Math.max(0.1, Math.round(seg.durationSec * 1000) / 1000);
    cursor += duration;
    const subtitle = seg.subtitle.trim();
    if (!subtitle || seg.state === "gap") continue;
    clips.push(
      createBaseClip({
        id: `sub-${seg.id}`,
        trackId: "track-text-1",
        kind: "text",
        name: `${seg.code} 字幕`,
        path: "",
        mimeType: "text/plain",
        start,
        sourceIn: 0,
        duration,
        textStyle: {
          ...DEFAULT_TEXT_STYLE,
          text: subtitle,
          fontSize: 40,
          fontWeight: 600,
          color: "#ffffff",
          backgroundColor: "#0b0c0f",
          backgroundOpacity: 0.68,
          backgroundPaddingX: 20,
          backgroundPaddingY: 8,
          backgroundRadius: 999,
          strokeWidth: 0,
          shadowEnabled: false,
        },
      }),
    );
    const last = clips[clips.length - 1];
    if (last) {
      last.transform = {
        ...last.transform,
        y: 38,
      };
    }
  }

  return {
    version: 2,
    id: storyline.id,
    title: storyline.title,
    settings,
    tracks,
    clips,
  };
}
