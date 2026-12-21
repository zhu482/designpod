import type { StoryboardAssetRef } from "./storyboard-assets.js";
import type {
  VideoMusicTrack,
  VideoProjectAsset,
  VideoSegmentVersion,
  VideoShotEngine,
  VideoStorylineProject,
  VideoStorylineSegment,
} from "./video-storyline.js";
import {
  clampStorylineNumber,
  normalizeVideoShotEngine,
  roundStorylineSec,
} from "./video-storyline.js";

export const MIN_STORYLINE_SEGMENT_SEC = 0.4;
export const MAX_STORYLINE_SEGMENT_SEC = 60;

function createStorylineId(prefix: string): string {
  return `${prefix}-${globalThis.crypto?.randomUUID?.()?.slice(0, 8) || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`}`;
}

export function projectDurationSec(project: Pick<VideoStorylineProject, "segments">): number {
  let total = 0;
  for (const seg of project.segments) {
    total += Math.max(0, seg.durationSec);
  }
  return roundStorylineSec(total);
}

export function segmentStartSec(
  project: Pick<VideoStorylineProject, "segments">,
  segmentId: string,
): number {
  let cursor = 0;
  for (const seg of project.segments) {
    if (seg.id === segmentId) return roundStorylineSec(cursor);
    cursor += Math.max(0, seg.durationSec);
  }
  return -1;
}

export interface ResolvedStorylinePosition {
  segment: VideoStorylineSegment;
  index: number;
  startSec: number;
  localSec: number;
}

export function resolveSegmentAtTime(
  project: Pick<VideoStorylineProject, "segments">,
  timeSec: number,
): ResolvedStorylinePosition | null {
  if (project.segments.length === 0) return null;
  const clamped = Math.max(0, Number.isFinite(timeSec) ? timeSec : 0);
  let cursor = 0;
  for (let i = 0; i < project.segments.length; i += 1) {
    const segment = project.segments[i]!;
    const end = cursor + segment.durationSec;
    if (clamped < end || i === project.segments.length - 1) {
      return {
        segment,
        index: i,
        startSec: roundStorylineSec(cursor),
        localSec: roundStorylineSec(clampStorylineNumber(clamped - cursor, 0, segment.durationSec)),
      };
    }
    cursor = end;
  }
  return null;
}

/** Exact duration of one musical beat in seconds (e.g. 128 BPM -> 0.469s). */
export function beatIntervalSec(bpm: number | undefined): number | null {
  if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm < 30 || bpm > 260) return null;
  return 60 / bpm;
}

/**
 * Snaps a duration to the nearest musical beat grid (when BPM is configured)
 * or falls back to clean 0.5s increments when beatSnap is enabled without BPM.
 */
export function snapDurationToBeat(
  durationSec: number,
  bpm: number | undefined,
  enabled = true,
): number {
  const safe = clampStorylineNumber(
    durationSec,
    MIN_STORYLINE_SEGMENT_SEC,
    MAX_STORYLINE_SEGMENT_SEC,
  );
  if (!enabled) return roundStorylineSec(safe);
  const interval = beatIntervalSec(bpm) ?? 0.5;
  const snapped = Math.round(safe / interval) * interval;
  return roundStorylineSec(
    clampStorylineNumber(
      snapped < MIN_STORYLINE_SEGMENT_SEC
        ? Math.ceil(MIN_STORYLINE_SEGMENT_SEC / interval) * interval
        : snapped,
      MIN_STORYLINE_SEGMENT_SEC,
      MAX_STORYLINE_SEGMENT_SEC,
    ),
  );
}

/** Generate beat timestamps across the project duration for timeline ruler & audio markers. */
export function generateBeatGridMarkers(
  totalDurationSec: number,
  bpm: number | undefined,
): Array<{ timeSec: number; strong: boolean; beatIndex: number }> {
  const interval = beatIntervalSec(bpm);
  if (!interval || totalDurationSec <= 0) return [];
  const markers: Array<{ timeSec: number; strong: boolean; beatIndex: number }> = [];
  const maxBeats = Math.min(2000, Math.floor(totalDurationSec / interval));
  for (let i = 0; i <= maxBeats; i += 1) {
    markers.push({
      timeSec: roundStorylineSec(i * interval),
      strong: i % 4 === 0,
      beatIndex: i,
    });
  }
  return markers;
}

export function reorderStorylineSegment(
  project: VideoStorylineProject,
  fromId: string,
  toId: string,
): VideoStorylineProject {
  if (fromId === toId) return project;
  const fromIdx = project.segments.findIndex((s) => s.id === fromId);
  const toIdx = project.segments.findIndex((s) => s.id === toId);
  if (fromIdx === -1 || toIdx === -1) return project;
  const segments = [...project.segments];
  const [moved] = segments.splice(fromIdx, 1);
  if (!moved) return project;
  segments.splice(toIdx, 0, moved);
  return { ...project, segments };
}

export function resizeStorylineSegment(
  project: VideoStorylineProject,
  segmentId: string,
  nextDurationSec: number,
  options?: { snapToBeat?: boolean },
): VideoStorylineProject {
  const idx = project.segments.findIndex((s) => s.id === segmentId);
  if (idx === -1) return project;
  const target = project.segments[idx]!;
  const snap = options?.snapToBeat ?? project.beatSnapEnabled;
  let duration = snapDurationToBeat(nextDurationSec, project.music?.bpm, snap);

  // Never allow a non-looping video segment to exceed its available source media duration.
  if (target.state === "video" && target.sourceDuration !== undefined) {
    const maxPlayable = roundStorylineSec(
      Math.max(
        MIN_STORYLINE_SEGMENT_SEC,
        (target.sourceDuration - target.sourceIn) / Math.max(0.25, target.playbackRate),
      ),
    );
    duration = Math.min(duration, maxPlayable);
  }
  duration = roundStorylineSec(
    clampStorylineNumber(duration, MIN_STORYLINE_SEGMENT_SEC, MAX_STORYLINE_SEGMENT_SEC),
  );
  if (duration === target.durationSec) return project;

  const segments = [...project.segments];
  segments[idx] = { ...target, durationSec: duration };
  return { ...project, segments };
}

export function updateSegmentStory(
  project: VideoStorylineProject,
  segmentId: string,
  patch: {
    beatLabel?: string;
    story?: string;
    subtitle?: string;
    nextFlow?: string;
    engine?: VideoShotEngine;
    engineConfig?: Record<string, unknown>;
    volume?: number;
    muted?: boolean;
    playbackRate?: number;
  },
): VideoStorylineProject {
  const idx = project.segments.findIndex((s) => s.id === segmentId);
  if (idx === -1) return project;
  const target = project.segments[idx]!;
  const updated: VideoStorylineSegment = {
    ...target,
    ...(patch.beatLabel !== undefined
      ? { beatLabel: patch.beatLabel.trim() || target.beatLabel }
      : {}),
    ...(patch.story !== undefined ? { story: patch.story } : {}),
    ...(patch.subtitle !== undefined ? { subtitle: patch.subtitle } : {}),
    ...(patch.nextFlow !== undefined ? { nextFlow: patch.nextFlow } : {}),
    ...(patch.engine !== undefined
      ? { engine: normalizeVideoShotEngine(patch.engine, target.engine) }
      : {}),
    ...(patch.engineConfig !== undefined ? { engineConfig: { ...patch.engineConfig } } : {}),
    ...(patch.volume !== undefined ? { volume: clampStorylineNumber(patch.volume, 0, 2) } : {}),
    ...(patch.muted !== undefined ? { muted: Boolean(patch.muted) } : {}),
    ...(patch.playbackRate !== undefined
      ? { playbackRate: clampStorylineNumber(patch.playbackRate, 0.25, 4) }
      : {}),
  };
  const segments = [...project.segments];
  segments[idx] = updated;
  return { ...project, segments };
}

export function addStorylineSegment(
  project: VideoStorylineProject,
  input?: {
    id?: string;
    beatLabel?: string;
    story?: string;
    subtitle?: string;
    nextFlow?: string;
    durationSec?: number;
    engine?: VideoShotEngine;
    stillPath?: string;
    assetRefs?: StoryboardAssetRef[];
  },
  insertIndex?: number,
): { project: VideoStorylineProject; segment: VideoStorylineSegment } {
  const num = String(project.segments.length + 1).padStart(2, "0");
  const id = input?.id?.trim() || createStorylineId("seg");
  const engine = normalizeVideoShotEngine(input?.engine, "ai_video");
  const durationSec = roundStorylineSec(
    clampStorylineNumber(
      input?.durationSec ?? 3,
      MIN_STORYLINE_SEGMENT_SEC,
      MAX_STORYLINE_SEGMENT_SEC,
    ),
  );
  const nowIso = new Date().toISOString();
  const segment: VideoStorylineSegment = {
    id,
    code: num,
    beatLabel: input?.beatLabel?.trim() || `第 ${num} 幕`,
    state: "still",
    durationSec,
    story: input?.story ?? "",
    subtitle: input?.subtitle ?? "",
    nextFlow: input?.nextFlow ?? "",
    engine,
    assetRefs: input?.assetRefs ? [...input.assetRefs] : [],
    ...(input?.stillPath ? { stillPath: input.stillPath } : {}),
    sourceIn: 0,
    playbackRate: 1,
    volume: 1,
    muted: false,
    activeVersion: 1,
    versions: [
      {
        version: 1,
        state: "still",
        engine,
        note: "v1 · 新建分镜",
        createdAt: nowIso,
        ...(input?.stillPath ? { stillPath: input.stillPath } : {}),
      },
    ],
  };
  const segments = [...project.segments];
  if (
    typeof insertIndex === "number" &&
    Number.isInteger(insertIndex) &&
    insertIndex >= 0 &&
    insertIndex <= segments.length
  ) {
    segments.splice(insertIndex, 0, segment);
  } else {
    segments.push(segment);
  }
  return { project: { ...project, segments }, segment };
}

function buildSplitCodes(code: string): [string, string] {
  if (/-([AB])$/.test(code)) {
    return [`${code}1`, `${code}2`];
  }
  return [`${code}-A`, `${code}-B`];
}

export type SplitStorylineResult =
  | {
      ok: true;
      project: VideoStorylineProject;
      leftSegment: VideoStorylineSegment;
      rightSegment: VideoStorylineSegment;
    }
  | { ok: false; reason: "empty" | "gap" | "too_short" };

/**
 * Non-destructive split at an absolute timeline timestamp (seconds).
 * Computes exact `sourceIn` offset for the right-hand clip while keeping parent lineage intact.
 */
export function splitStorylineSegment(
  project: VideoStorylineProject,
  timeSec: number,
  options?: { leftId?: string; rightId?: string },
): SplitStorylineResult {
  const pos = resolveSegmentAtTime(project, timeSec);
  if (!pos) return { ok: false, reason: "empty" };
  const target = pos.segment;
  if (target.state === "gap") return { ok: false, reason: "gap" };
  if (target.durationSec < MIN_STORYLINE_SEGMENT_SEC * 2) {
    return { ok: false, reason: "too_short" };
  }

  let splitLocal = pos.localSec;
  if (
    splitLocal < MIN_STORYLINE_SEGMENT_SEC ||
    splitLocal > target.durationSec - MIN_STORYLINE_SEGMENT_SEC
  ) {
    splitLocal = roundStorylineSec(target.durationSec / 2);
  } else {
    splitLocal = roundStorylineSec(splitLocal);
  }
  const leftDuration = splitLocal;
  const rightDuration = roundStorylineSec(target.durationSec - leftDuration);
  if (leftDuration < MIN_STORYLINE_SEGMENT_SEC || rightDuration < MIN_STORYLINE_SEGMENT_SEC) {
    return { ok: false, reason: "too_short" };
  }

  const [leftCode, rightCode] = buildSplitCodes(target.code);
  const parentSegmentId = target.parentSegmentId ?? target.id;
  const rightSourceIn =
    target.state === "video"
      ? roundStorylineSec(target.sourceIn + leftDuration * target.playbackRate)
      : 0;

  const leftSegment: VideoStorylineSegment = {
    ...structuredClone(target),
    id: options?.leftId?.trim() || createStorylineId("seg"),
    code: leftCode,
    durationSec: leftDuration,
    nextFlow: "",
    parentSegmentId,
  };
  const rightSegment: VideoStorylineSegment = {
    ...structuredClone(target),
    id: options?.rightId?.trim() || createStorylineId("seg"),
    code: rightCode,
    durationSec: rightDuration,
    sourceIn: rightSourceIn,
    parentSegmentId,
  };

  const segments = [...project.segments];
  segments.splice(pos.index, 1, leftSegment, rightSegment);
  return {
    ok: true,
    project: { ...project, segments },
    leftSegment,
    rightSegment,
  };
}

export function deleteStorylineSegment(
  project: VideoStorylineProject,
  segmentId: string,
  mode: "ripple" | "leave_gap",
  options?: { gapId?: string },
): { project: VideoStorylineProject; gapSegment?: VideoStorylineSegment } {
  const idx = project.segments.findIndex((s) => s.id === segmentId);
  if (idx === -1) return { project };
  const target = project.segments[idx]!;
  const segments = [...project.segments];

  if (mode === "leave_gap") {
    const prevSegment = idx > 0 ? segments[idx - 1] : undefined;
    const nextSegment = idx + 1 < segments.length ? segments[idx + 1] : undefined;
    const gapSegment: VideoStorylineSegment = {
      id: options?.gapId?.trim() || createStorylineId("gap"),
      code: "空档",
      beatLabel: "待补齐",
      state: "gap",
      durationSec: target.durationSec,
      story: "",
      subtitle: "",
      nextFlow: target.nextFlow,
      engine: target.engine,
      assetRefs: [...target.assetRefs],
      sourceIn: 0,
      playbackRate: 1,
      volume: 1,
      muted: false,
      bridgeContext: {
        ...(prevSegment && prevSegment.state !== "gap" ? { prevSegmentId: prevSegment.id } : {}),
        ...(nextSegment && nextSegment.state !== "gap" ? { nextSegmentId: nextSegment.id } : {}),
      },
      activeVersion: 0,
      versions: [],
    };
    segments.splice(idx, 1, gapSegment);
    return { project: { ...project, segments }, gapSegment };
  }

  segments.splice(idx, 1);
  return { project: { ...project, segments } };
}

/**
 * In-place promotion (`still -> video`) or targeted re-generation (`video -> video v+1`).
 * Never leaves the timeline; preserves storyline, ordering, and slot-internal version rollback.
 */
export function promoteSegmentToVideo(
  project: VideoStorylineProject,
  segmentId: string,
  input: {
    videoPath: string;
    mimeType?: string;
    engine?: VideoShotEngine;
    sourceDuration?: number;
    durationSec?: number;
    note?: string;
    story?: string;
    engineConfig?: Record<string, unknown>;
    createdAt?: string;
  },
): VideoStorylineProject {
  const idx = project.segments.findIndex((s) => s.id === segmentId);
  if (idx === -1) return project;
  const target = project.segments[idx]!;
  const videoPath = input.videoPath.trim();
  if (!videoPath) return project;

  const engine = normalizeVideoShotEngine(input.engine, target.engine);
  const nextVersion =
    Math.max(target.activeVersion, ...target.versions.map((v) => v.version), 0) + 1;
  const mimeType = input.mimeType?.trim() || "video/mp4";
  const sourceDuration =
    typeof input.sourceDuration === "number" &&
    Number.isFinite(input.sourceDuration) &&
    input.sourceDuration > 0
      ? roundStorylineSec(input.sourceDuration)
      : undefined;
  const durationSec = roundStorylineSec(
    clampStorylineNumber(
      input.durationSec ?? target.durationSec,
      MIN_STORYLINE_SEGMENT_SEC,
      sourceDuration !== undefined
        ? Math.min(MAX_STORYLINE_SEGMENT_SEC, sourceDuration)
        : MAX_STORYLINE_SEGMENT_SEC,
    ),
  );
  const versionEntry: VideoSegmentVersion = {
    version: nextVersion,
    state: "video",
    engine,
    note: input.note?.trim() || `v${nextVersion}`,
    createdAt: input.createdAt || new Date().toISOString(),
    ...(target.stillPath ? { stillPath: target.stillPath } : {}),
    videoPath,
    mimeType,
    ...(sourceDuration !== undefined ? { sourceDuration } : {}),
    ...(input.engineConfig ? { engineConfig: { ...input.engineConfig } } : {}),
  };

  const segments = [...project.segments];
  segments[idx] = {
    ...target,
    state: "video",
    engine,
    videoPath,
    mimeType,
    sourceIn: 0,
    durationSec,
    ...(sourceDuration !== undefined ? { sourceDuration } : {}),
    ...(input.story !== undefined ? { story: input.story } : {}),
    ...(input.engineConfig ? { engineConfig: { ...input.engineConfig } } : {}),
    activeVersion: nextVersion,
    versions: [...target.versions, versionEntry],
  };
  return { ...project, segments };
}

export function refineSegmentStill(
  project: VideoStorylineProject,
  segmentId: string,
  input: {
    stillPath: string;
    mimeType?: string;
    story?: string;
    note?: string;
    createdAt?: string;
  },
): VideoStorylineProject {
  const idx = project.segments.findIndex((s) => s.id === segmentId);
  if (idx === -1) return project;
  const target = project.segments[idx]!;
  const stillPath = input.stillPath.trim();
  if (!stillPath) return project;

  const nextVersion =
    Math.max(target.activeVersion, ...target.versions.map((v) => v.version), 0) + 1;
  const mimeType = input.mimeType?.trim() || "image/png";
  const versionEntry: VideoSegmentVersion = {
    version: nextVersion,
    state: "still",
    engine: target.engine,
    note: input.note?.trim() || `v${nextVersion} · 静帧更新`,
    createdAt: input.createdAt || new Date().toISOString(),
    stillPath,
    mimeType,
  };

  const segments = [...project.segments];
  segments[idx] = {
    ...target,
    state: "still",
    stillPath,
    mimeType,
    ...(input.story !== undefined ? { story: input.story } : {}),
    activeVersion: nextVersion,
    versions: [...target.versions, versionEntry],
  };
  return { ...project, segments };
}

/**
 * Replaces a deleted gap segment in-place with a newly generated bridge video clip.
 */
export function fillGapWithBridgeVideo(
  project: VideoStorylineProject,
  gapId: string,
  input: {
    videoPath: string;
    story: string;
    code?: string;
    beatLabel?: string;
    engine?: VideoShotEngine;
    mimeType?: string;
    sourceDuration?: number;
    createdAt?: string;
  },
): VideoStorylineProject {
  const idx = project.segments.findIndex((s) => s.id === gapId);
  if (idx === -1) return project;
  const gap = project.segments[idx]!;
  if (gap.state !== "gap") return project;
  const videoPath = input.videoPath.trim();
  if (!videoPath) return project;

  const engine = normalizeVideoShotEngine(input.engine, gap.engine);
  const mimeType = input.mimeType?.trim() || "video/mp4";
  const sourceDuration =
    typeof input.sourceDuration === "number" &&
    Number.isFinite(input.sourceDuration) &&
    input.sourceDuration > 0
      ? roundStorylineSec(input.sourceDuration)
      : undefined;
  const versionEntry: VideoSegmentVersion = {
    version: 1,
    state: "video",
    engine,
    note: "v1 · 首尾帧桥接补全",
    createdAt: input.createdAt || new Date().toISOString(),
    videoPath,
    mimeType,
    ...(sourceDuration !== undefined ? { sourceDuration } : {}),
  };

  const filled: VideoStorylineSegment = {
    ...gap,
    code: input.code?.trim() || `补${String(idx + 1).padStart(2, "0")}`,
    beatLabel: input.beatLabel?.trim() || "桥接补拍",
    state: "video",
    story: input.story,
    engine,
    videoPath,
    mimeType,
    sourceIn: 0,
    ...(sourceDuration !== undefined ? { sourceDuration } : {}),
    activeVersion: 1,
    versions: [versionEntry],
  };
  delete filled.bridgeContext;

  const segments = [...project.segments];
  segments[idx] = filled;
  return { ...project, segments };
}

export function switchSegmentVersion(
  project: VideoStorylineProject,
  segmentId: string,
  versionNumber: number,
): VideoStorylineProject {
  const idx = project.segments.findIndex((s) => s.id === segmentId);
  if (idx === -1) return project;
  const target = project.segments[idx]!;
  const chosen = target.versions.find((v) => v.version === versionNumber);
  if (!chosen) return project;

  const nextSourceIn =
    chosen.state === "video" && chosen.sourceDuration !== undefined
      ? clampStorylineNumber(
          target.sourceIn,
          0,
          Math.max(0, chosen.sourceDuration - MIN_STORYLINE_SEGMENT_SEC),
        )
      : chosen.state === "video"
        ? target.sourceIn
        : 0;

  const updated: VideoStorylineSegment = {
    ...target,
    state: chosen.state,
    engine: chosen.engine,
    activeVersion: chosen.version,
    sourceIn: roundStorylineSec(nextSourceIn),
    ...(chosen.stillPath ? { stillPath: chosen.stillPath } : {}),
    ...(chosen.videoPath ? { videoPath: chosen.videoPath } : {}),
    ...(chosen.mimeType ? { mimeType: chosen.mimeType } : {}),
    ...(chosen.sourceDuration !== undefined ? { sourceDuration: chosen.sourceDuration } : {}),
    ...(chosen.engineConfig ? { engineConfig: { ...chosen.engineConfig } } : {}),
  };
  if (chosen.state === "still" && !chosen.videoPath) {
    delete updated.videoPath;
  }

  const segments = [...project.segments];
  segments[idx] = updated;
  return { ...project, segments };
}

export function upsertProjectAsset(
  project: VideoStorylineProject,
  asset: VideoProjectAsset,
): VideoStorylineProject {
  const idx = project.assets.findIndex((a) => a.id === asset.id);
  const assets = [...project.assets];
  if (idx === -1) {
    assets.push({ ...asset });
  } else {
    assets[idx] = { ...assets[idx]!, ...asset };
  }
  return { ...project, assets };
}

export function removeProjectAsset(
  project: VideoStorylineProject,
  assetId: string,
): VideoStorylineProject {
  const assets = project.assets.filter((a) => a.id !== assetId);
  if (assets.length === project.assets.length) return project;
  const segments = project.segments.map((seg) => ({
    ...seg,
    assetRefs: seg.assetRefs.filter((ref) => ref.assetId !== assetId),
  }));
  return { ...project, assets, segments };
}

export function setSegmentAssetLink(
  project: VideoStorylineProject,
  segmentId: string,
  ref: StoryboardAssetRef,
  linked: boolean,
): VideoStorylineProject {
  const idx = project.segments.findIndex((s) => s.id === segmentId);
  if (idx === -1) return project;
  const target = project.segments[idx]!;
  const exists = target.assetRefs.some(
    (r) => r.assetId === ref.assetId && (r.variantId ?? "") === (ref.variantId ?? ""),
  );
  if (exists === linked) return project;
  const assetRefs = linked
    ? [
        ...target.assetRefs,
        ref.variantId
          ? { assetId: ref.assetId, variantId: ref.variantId }
          : { assetId: ref.assetId },
      ]
    : target.assetRefs.filter(
        (r) => !(r.assetId === ref.assetId && (r.variantId ?? "") === (ref.variantId ?? "")),
      );
  const segments = [...project.segments];
  segments[idx] = { ...target, assetRefs };
  return { ...project, segments };
}

export function setProjectMusic(
  project: VideoStorylineProject,
  music: VideoMusicTrack | undefined,
): VideoStorylineProject {
  const next: VideoStorylineProject = { ...project };
  if (music) {
    next.music = { ...music };
  } else {
    delete next.music;
  }
  return next;
}
