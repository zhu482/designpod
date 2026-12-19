import { tHost } from "../locale-utils";
import { clampNumber, createBaseClip, nextVideoId, roundTime, sortTracksOrder } from "./project-io";
import type {
  LoomVideoClip,
  LoomVideoClipKind,
  LoomVideoColorAdjustments,
  LoomVideoCrop,
  LoomVideoFilterPreset,
  LoomVideoProject,
  LoomVideoTextStyle,
  LoomVideoTrack,
  LoomVideoTrackKind,
  LoomVideoTransform,
} from "./types";
import {
  DEFAULT_COLOR,
  DEFAULT_CROP,
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  FILTER_PRESETS,
} from "./types";

export * from "./project-io";

export function getProjectDuration(project: LoomVideoProject): number {
  let maxEnd = 0;
  for (const clip of project.clips) {
    const end = clip.start + clip.duration;
    if (end > maxEnd) maxEnd = end;
  }
  return roundTime(maxEnd);
}

export function isTrackAudible(project: LoomVideoProject, trackId: string): boolean {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track || track.muted) return false;
  const anySolo = project.tracks.some((t) => (t.kind === "audio" || t.kind === "video") && t.solo);
  if (anySolo && !track.solo) return false;
  return true;
}

export function isTrackVisible(project: LoomVideoProject, trackId: string): boolean {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track || track.hidden) return false;
  const anySolo = project.tracks.some((t) => t.kind !== "audio" && t.solo);
  if (anySolo && !track.solo) return false;
  return true;
}

/** Returns clips intersecting `time`, ordered bottom-to-top for painting. */
export function getActiveClipsAtTime(project: LoomVideoProject, time: number): LoomVideoClip[] {
  const trackRank = new Map<string, number>();
  const total = project.tracks.length;
  project.tracks.forEach((t, idx) => {
    trackRank.set(t.id, total - idx);
  });

  const active = project.clips.filter((clip) => {
    if (time < clip.start || time >= clip.start + clip.duration) return false;
    if (clip.kind === "audio") return isTrackAudible(project, clip.trackId);
    return isTrackVisible(project, clip.trackId);
  });

  return active.sort((a, b) => {
    const ra = trackRank.get(a.trackId) ?? 0;
    const rb = trackRank.get(b.trackId) ?? 0;
    if (ra !== rb) return ra - rb;
    return a.start - b.start;
  });
}

export function computeClipCssFilter(clip: LoomVideoClip): string {
  const parts: string[] = [];
  const preset = FILTER_PRESETS.find((p) => p.id === clip.filterPreset);
  if (preset?.cssFilter) parts.push(preset.cssFilter);

  const c = clip.color;
  const brightness = 1 + (c.brightness + c.exposure * 0.5) / 100;
  const contrast = 1 + c.contrast / 100;
  const saturate = 1 + c.saturation / 100;

  if (Math.abs(brightness - 1) > 0.005) parts.push(`brightness(${brightness.toFixed(3)})`);
  if (Math.abs(contrast - 1) > 0.005) parts.push(`contrast(${contrast.toFixed(3)})`);
  if (Math.abs(saturate - 1) > 0.005) parts.push(`saturate(${saturate.toFixed(3)})`);
  if (c.temperature > 1) {
    parts.push(`sepia(${(c.temperature / 260).toFixed(3)})`);
  } else if (c.temperature < -1) {
    parts.push(`hue-rotate(${(c.temperature * 0.28).toFixed(1)}deg)`);
  }
  if (c.blur > 0.1) parts.push(`blur(${c.blur.toFixed(1)}px)`);

  return parts.join(" ");
}

export function computeClipVisualStateAtTime(
  clip: LoomVideoClip,
  time: number,
): {
  opacity: number;
  offsetXPercent: number;
  offsetYPercent: number;
  scaleMult: number;
} {
  const local = clampNumber(time - clip.start, 0, clip.duration);
  const remaining = Math.max(0, clip.duration - local);

  let opacity = clip.transform.opacity;
  let offsetXPercent = 0;
  let offsetYPercent = 0;
  let scaleMult = 1;

  const inDur =
    clip.transitionIn !== "none" ? Math.min(clip.duration / 2, clip.transitionInDuration) : 0;
  if (inDur > 0 && local < inDur) {
    const p = clampNumber(local / inDur, 0, 1);
    const eased = 1 - (1 - p) ** 2;
    if (clip.transitionIn === "fade" || clip.transitionIn === "dissolve") {
      opacity *= eased;
    } else if (clip.transitionIn === "slide-left") {
      offsetXPercent += (1 - eased) * 28;
      opacity *= eased;
    } else if (clip.transitionIn === "slide-right") {
      offsetXPercent -= (1 - eased) * 28;
      opacity *= eased;
    } else if (clip.transitionIn === "slide-up") {
      offsetYPercent += (1 - eased) * 24;
      opacity *= eased;
    } else if (clip.transitionIn === "slide-down") {
      offsetYPercent -= (1 - eased) * 24;
      opacity *= eased;
    } else if (clip.transitionIn === "zoom-in") {
      scaleMult *= 0.82 + 0.18 * eased;
      opacity *= eased;
    } else if (clip.transitionIn === "zoom-out") {
      scaleMult *= 1.18 - 0.18 * eased;
      opacity *= eased;
    }
  }

  const outDur =
    clip.transitionOut !== "none" ? Math.min(clip.duration / 2, clip.transitionOutDuration) : 0;
  if (outDur > 0 && remaining < outDur) {
    const p = clampNumber(remaining / outDur, 0, 1);
    const eased = 1 - (1 - p) ** 2;
    if (clip.transitionOut === "fade" || clip.transitionOut === "dissolve") {
      opacity *= eased;
    } else if (clip.transitionOut === "slide-left") {
      offsetXPercent -= (1 - eased) * 28;
      opacity *= eased;
    } else if (clip.transitionOut === "slide-right") {
      offsetXPercent += (1 - eased) * 28;
      opacity *= eased;
    } else if (clip.transitionOut === "slide-up") {
      offsetYPercent -= (1 - eased) * 24;
      opacity *= eased;
    } else if (clip.transitionOut === "slide-down") {
      offsetYPercent += (1 - eased) * 24;
      opacity *= eased;
    } else if (clip.transitionOut === "zoom-in") {
      scaleMult *= 1 + (1 - eased) * 0.18;
      opacity *= eased;
    } else if (clip.transitionOut === "zoom-out") {
      scaleMult *= 0.82 + 0.18 * eased;
      opacity *= eased;
    }
  }

  return {
    opacity: clampNumber(opacity, 0, 1),
    offsetXPercent,
    offsetYPercent,
    scaleMult,
  };
}

export function computeClipAudioGainAtTime(clip: LoomVideoClip, time: number): number {
  if (clip.muted) return 0;
  const local = clampNumber(time - clip.start, 0, clip.duration);
  const remaining = Math.max(0, clip.duration - local);
  let gain = clampNumber(clip.volume, 0, 2);
  if (clip.fadeIn > 0 && local < clip.fadeIn) {
    gain *= clampNumber(local / clip.fadeIn, 0, 1);
  }
  if (clip.fadeOut > 0 && remaining < clip.fadeOut) {
    gain *= clampNumber(remaining / clip.fadeOut, 0, 1);
  }
  return gain;
}

export function computeClipSourceTime(clip: LoomVideoClip, time: number): number {
  const rate = clampNumber(clip.playbackRate || 1, 0.25, 4);
  const local = clampNumber(time - clip.start, 0, Math.max(0, clip.duration - 0.001));
  const elapsed = local * rate;
  if (clip.loop && clip.sourceDuration && clip.sourceDuration > 0.05) {
    return (clip.sourceIn + elapsed) % clip.sourceDuration;
  }
  if (clip.sourceDuration && clip.sourceDuration > 0.05) {
    return Math.min(clip.sourceDuration - 0.001, clip.sourceIn + elapsed);
  }
  return clip.sourceIn + elapsed;
}

export function hasTrackClipOverlap(
  project: LoomVideoProject,
  trackId: string,
  start: number,
  duration: number,
  excludeClipId?: string,
): boolean {
  const end = start + Math.max(0.05, duration);
  return project.clips.some(
    (c) =>
      c.trackId === trackId &&
      c.id !== excludeClipId &&
      c.start < end - 0.02 &&
      c.start + c.duration > start + 0.02,
  );
}

export function findTargetTrackForKind(
  project: LoomVideoProject,
  kind: LoomVideoClipKind,
  preferredTrackId?: string,
): { project: LoomVideoProject; trackId: string } {
  const targetTrackKind: LoomVideoTrackKind =
    kind === "audio" ? "audio" : kind === "text" ? "text" : "video";
  if (preferredTrackId) {
    const matched = project.tracks.find(
      (t) => t.id === preferredTrackId && t.kind === targetTrackKind && !t.locked,
    );
    if (matched) return { project, trackId: matched.id };
  }
  const sameKindUnlocked = project.tracks.filter((t) => t.kind === targetTrackKind && !t.locked);
  // Base video track sits at the bottom of the video stack (主视频); overlay tracks stack upward above it.
  const defaultMatch = targetTrackKind === "video" ? sameKindUnlocked.at(-1) : sameKindUnlocked[0];
  if (defaultMatch) return { project, trackId: defaultMatch.id };

  const withNewTrack = addTrack(project, targetTrackKind);
  const created = withNewTrack.tracks.find((t) => !project.tracks.some((p) => p.id === t.id));
  return {
    project: withNewTrack,
    trackId: created?.id ?? withNewTrack.tracks[0]?.id ?? "track-video-1",
  };
}

/**
 * Resolves a non-overlapping track by stacking UPWARD (creating a new overlay track above
 * occupied lanes when needed) instead of replacing or colliding with existing clips.
 */
export function findOverlayTrackForSpan(
  project: LoomVideoProject,
  kind: LoomVideoClipKind,
  start: number,
  duration: number,
  preferredTrackId?: string,
): { project: LoomVideoProject; trackId: string; isOverlayLayer: boolean } {
  const targetTrackKind: LoomVideoTrackKind =
    kind === "audio" ? "audio" : kind === "text" ? "text" : "video";
  const sameKind = project.tracks.filter((t) => t.kind === targetTrackKind);
  const baseTrackId = targetTrackKind === "video" ? sameKind.at(-1)?.id : sameKind[0]?.id;

  // Build upward search order: for video/text, bottom-to-top (idx decreasing = visually higher).
  let candidates: LoomVideoTrack[];
  if (preferredTrackId) {
    const prefIdx = sameKind.findIndex((t) => t.id === preferredTrackId && !t.locked);
    if (prefIdx >= 0) {
      candidates =
        targetTrackKind === "audio"
          ? sameKind.slice(prefIdx).filter((t) => !t.locked)
          : sameKind
              .slice(0, prefIdx + 1)
              .reverse()
              .filter((t) => !t.locked);
    } else {
      candidates = (targetTrackKind === "audio" ? sameKind : [...sameKind].reverse()).filter(
        (t) => !t.locked,
      );
    }
  } else {
    candidates = (targetTrackKind === "audio" ? sameKind : [...sameKind].reverse()).filter(
      (t) => !t.locked,
    );
  }

  for (const track of candidates) {
    if (!hasTrackClipOverlap(project, track.id, start, duration)) {
      const isOverlayLayer =
        targetTrackKind === "video" && baseTrackId !== undefined && track.id !== baseTrackId;
      return { project, trackId: track.id, isOverlayLayer };
    }
  }

  // Every existing compatible track is occupied in this span -> create a new track ABOVE.
  const withNewTrack = addTrack(project, targetTrackKind);
  const created = withNewTrack.tracks.find((t) => !project.tracks.some((p) => p.id === t.id));
  return {
    project: withNewTrack,
    trackId: created?.id ?? withNewTrack.tracks[0]?.id ?? "track-video-1",
    isOverlayLayer: targetTrackKind === "video",
  };
}

export function trackEndTime(project: LoomVideoProject, trackId: string): number {
  let maxEnd = 0;
  for (const clip of project.clips) {
    if (clip.trackId !== trackId) continue;
    const end = clip.start + clip.duration;
    if (end > maxEnd) maxEnd = end;
  }
  return roundTime(maxEnd);
}

export function addClipToProject(
  project: LoomVideoProject,
  input: Omit<Parameters<typeof createBaseClip>[0], "trackId"> & {
    trackId?: string | undefined;
    insertAtEnd?: boolean | undefined;
    overlayIfOccupied?: boolean | undefined;
  },
): { project: LoomVideoProject; clip: LoomVideoClip; isOverlayLayer: boolean } {
  const duration = Math.max(0.2, input.duration);
  let targetProject: LoomVideoProject;
  let targetTrackId: string;
  let start: number;
  let isOverlayLayer = false;

  if (input.overlayIfOccupied && !input.insertAtEnd) {
    start = Math.max(0, input.start);
    const resolved = findOverlayTrackForSpan(project, input.kind, start, duration, input.trackId);
    targetProject = resolved.project;
    targetTrackId = resolved.trackId;
    isOverlayLayer = resolved.isOverlayLayer;
  } else {
    const ensured = findTargetTrackForKind(project, input.kind, input.trackId);
    targetProject = ensured.project;
    targetTrackId = ensured.trackId;
    start = input.insertAtEnd
      ? trackEndTime(targetProject, targetTrackId)
      : Math.max(0, input.start);
  }

  const clip = createBaseClip({
    ...input,
    trackId: targetTrackId,
    start,
  });
  return {
    project: {
      ...targetProject,
      clips: [...targetProject.clips, clip],
    },
    clip,
    isOverlayLayer,
  };
}

export function updateClip(
  project: LoomVideoProject,
  clipId: string,
  patch: Partial<LoomVideoClip>,
): LoomVideoProject {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
  };
}

export function updateClipTransform(
  project: LoomVideoProject,
  clipId: string,
  patch: Partial<LoomVideoTransform>,
): LoomVideoProject {
  return {
    ...project,
    clips: project.clips.map((c) =>
      c.id === clipId ? { ...c, transform: { ...c.transform, ...patch } } : c,
    ),
  };
}

export function updateClipColor(
  project: LoomVideoProject,
  clipId: string,
  patch: Partial<LoomVideoColorAdjustments>,
): LoomVideoProject {
  return {
    ...project,
    clips: project.clips.map((c) =>
      c.id === clipId ? { ...c, color: { ...c.color, ...patch } } : c,
    ),
  };
}

export function updateClipCrop(
  project: LoomVideoProject,
  clipId: string,
  patch: Partial<LoomVideoCrop>,
): LoomVideoProject {
  return {
    ...project,
    clips: project.clips.map((c) =>
      c.id === clipId
        ? {
            ...c,
            crop: {
              top: clampNumber(patch.top ?? c.crop.top, 0, 45),
              right: clampNumber(patch.right ?? c.crop.right, 0, 45),
              bottom: clampNumber(patch.bottom ?? c.crop.bottom, 0, 45),
              left: clampNumber(patch.left ?? c.crop.left, 0, 45),
            },
          }
        : c,
    ),
  };
}

export function updateClipText(
  project: LoomVideoProject,
  clipId: string,
  patch: Partial<LoomVideoTextStyle>,
): LoomVideoProject {
  return {
    ...project,
    clips: project.clips.map((c) =>
      c.id === clipId
        ? {
            ...c,
            name: patch.text !== undefined ? patch.text.trim().slice(0, 24) || c.name : c.name,
            textStyle: { ...(c.textStyle ?? DEFAULT_TEXT_STYLE), ...patch },
          }
        : c,
    ),
  };
}

export function applyFilterPreset(
  project: LoomVideoProject,
  clipId: string,
  preset: LoomVideoFilterPreset,
): LoomVideoProject {
  return updateClip(project, clipId, { filterPreset: preset });
}

export function applyQuickLayout(
  project: LoomVideoProject,
  clipId: string,
  layout: "fit" | "fill" | "pip-tr" | "pip-br" | "pip-bl" | "reset",
): LoomVideoProject {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return project;
  if (layout === "reset") {
    return updateClip(project, clipId, {
      transform: { ...DEFAULT_TRANSFORM },
      crop: { ...DEFAULT_CROP },
    });
  }
  if (layout === "fit") {
    return updateClipTransform(project, clipId, {
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      fit: "contain",
    });
  }
  if (layout === "fill") {
    return updateClipTransform(project, clipId, {
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      fit: "cover",
    });
  }
  if (layout === "pip-tr") {
    return updateClipTransform(project, clipId, {
      x: 30,
      y: -28,
      scale: 0.34,
      borderRadius: 16,
      fit: "cover",
    });
  }
  if (layout === "pip-br") {
    return updateClipTransform(project, clipId, {
      x: 30,
      y: 28,
      scale: 0.34,
      borderRadius: 16,
      fit: "cover",
    });
  }
  return updateClipTransform(project, clipId, {
    x: -30,
    y: 28,
    scale: 0.34,
    borderRadius: 16,
    fit: "cover",
  });
}

export function splitClipAtTime(
  project: LoomVideoProject,
  clipId: string,
  time: number,
): { project: LoomVideoProject; rightClipId: string | null } {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return { project, rightClipId: null };
  const track = project.tracks.find((t) => t.id === clip.trackId);
  if (track?.locked) return { project, rightClipId: null };

  const leftDur = roundTime(time - clip.start);
  const rightDur = roundTime(clip.start + clip.duration - time);
  if (leftDur < 0.12 || rightDur < 0.12) return { project, rightClipId: null };

  const rate = clampNumber(clip.playbackRate || 1, 0.25, 4);
  const leftClip: LoomVideoClip = {
    ...clip,
    duration: leftDur,
    fadeOut: Math.min(clip.fadeOut, leftDur),
  };
  const rightId = nextVideoId("clip");
  const rightClip: LoomVideoClip = {
    ...clip,
    id: rightId,
    start: roundTime(time),
    sourceIn:
      clip.kind === "image" || clip.kind === "text"
        ? clip.sourceIn
        : roundTime(clip.sourceIn + leftDur * rate),
    duration: rightDur,
    fadeIn: Math.min(clip.fadeIn, rightDur),
  };

  return {
    project: {
      ...project,
      clips: project.clips.flatMap((c) => (c.id === clipId ? [leftClip, rightClip] : [c])),
    },
    rightClipId: rightId,
  };
}

export function trimClipEdge(
  project: LoomVideoProject,
  clipId: string,
  edge: "start" | "end",
  targetTime: number,
): LoomVideoProject {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return project;
  const track = project.tracks.find((t) => t.id === clip.trackId);
  if (track?.locked) return project;

  const rate = clampNumber(clip.playbackRate || 1, 0.25, 4);
  const minDur = 0.15;

  if (edge === "start") {
    const maxStart = clip.start + clip.duration - minDur;
    let minStart = 0;
    if ((clip.kind === "video" || clip.kind === "audio") && !clip.loop) {
      minStart = Math.max(0, clip.start - clip.sourceIn / rate);
    }
    const nextStart = clampNumber(roundTime(targetTime), minStart, maxStart);
    const delta = roundTime(nextStart - clip.start);
    const nextDuration = roundTime(clip.duration - delta);
    const nextSourceIn =
      clip.kind === "video" || clip.kind === "audio"
        ? Math.max(0, roundTime(clip.sourceIn + delta * rate))
        : clip.sourceIn;
    return updateClip(project, clipId, {
      start: nextStart,
      duration: nextDuration,
      sourceIn: nextSourceIn,
    });
  }

  let maxEnd = Number.POSITIVE_INFINITY;
  if ((clip.kind === "video" || clip.kind === "audio") && !clip.loop && clip.sourceDuration) {
    const availSource = Math.max(minDur * rate, clip.sourceDuration - clip.sourceIn);
    maxEnd = clip.start + availSource / rate;
  }
  const nextEnd = clampNumber(roundTime(targetTime), clip.start + minDur, maxEnd);
  return updateClip(project, clipId, { duration: roundTime(nextEnd - clip.start) });
}

export function moveClip(
  project: LoomVideoProject,
  clipId: string,
  targetTrackId: string,
  desiredStart: number,
  options?: { snap?: boolean; snapThresholdSec?: number; playhead?: number },
): { project: LoomVideoProject; snappedPoint: number | null } {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return { project, snappedPoint: null };
  const sourceTrack = project.tracks.find((t) => t.id === clip.trackId);
  if (sourceTrack?.locked) return { project, snappedPoint: null };

  const targetTrack = project.tracks.find((t) => t.id === targetTrackId);
  const compatible =
    targetTrack &&
    !targetTrack.locked &&
    ((clip.kind === "audio" && targetTrack.kind === "audio") ||
      (clip.kind === "text" && targetTrack.kind === "text") ||
      ((clip.kind === "video" || clip.kind === "image") && targetTrack.kind === "video"));
  const nextTrackId = compatible ? targetTrack.id : clip.trackId;

  let nextStart = Math.max(0, roundTime(desiredStart));
  let snappedPoint: number | null = null;

  if (options?.snap !== false) {
    const threshold = options?.snapThresholdSec ?? 0.18;
    const anchors = new Set<number>([0]);
    if (options?.playhead !== undefined) anchors.add(roundTime(options.playhead));
    for (const other of project.clips) {
      if (other.id === clipId) continue;
      anchors.add(other.start);
      anchors.add(roundTime(other.start + other.duration));
    }
    let bestDist = threshold;
    for (const anchor of anchors) {
      const distStart = Math.abs(nextStart - anchor);
      if (distStart < bestDist) {
        bestDist = distStart;
        nextStart = anchor;
        snappedPoint = anchor;
      }
      const distEnd = Math.abs(nextStart + clip.duration - anchor);
      if (distEnd < bestDist) {
        bestDist = distEnd;
        nextStart = Math.max(0, roundTime(anchor - clip.duration));
        snappedPoint = anchor;
      }
    }
  }

  return {
    project: updateClip(project, clipId, {
      trackId: nextTrackId,
      start: Math.max(0, roundTime(nextStart)),
    }),
    snappedPoint,
  };
}

export function duplicateClip(
  project: LoomVideoProject,
  clipId: string,
): { project: LoomVideoProject; duplicateId: string | null } {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return { project, duplicateId: null };
  const newId = nextVideoId("clip");
  const copy: LoomVideoClip = {
    ...clip,
    id: newId,
    name: `${clip.name} ${tHost("副本", "Copy")}`,
    start: roundTime(clip.start + clip.duration),
    transform: { ...clip.transform },
    crop: { ...clip.crop },
    color: { ...clip.color },
    ...(clip.textStyle ? { textStyle: { ...clip.textStyle } } : {}),
  };
  return {
    project: { ...project, clips: [...project.clips, copy] },
    duplicateId: newId,
  };
}

export function deleteClips(
  project: LoomVideoProject,
  clipIds: readonly string[],
  ripple = false,
): LoomVideoProject {
  const removeSet = new Set(clipIds);
  const removed = project.clips.filter((c) => removeSet.has(c.id));
  if (removed.length === 0) return project;

  let nextClips = project.clips.filter((c) => !removeSet.has(c.id));
  if (ripple) {
    for (const r of removed) {
      nextClips = nextClips.map((c) =>
        c.trackId === r.trackId && c.start >= r.start + r.duration - 0.001
          ? { ...c, start: Math.max(0, roundTime(c.start - r.duration)) }
          : c,
      );
    }
  }
  return { ...project, clips: nextClips };
}

export function detachAudioFromClip(
  project: LoomVideoProject,
  clipId: string,
): { project: LoomVideoProject; audioClipId: string | null } {
  const clip = project.clips.find((c) => c.id === clipId);
  if (clip?.kind !== "video" || !clip.path) {
    return { project, audioClipId: null };
  }
  const mutedProject = updateClip(project, clipId, { muted: true });
  const ensured = findTargetTrackForKind(mutedProject, "audio");
  const audioId = nextVideoId("clip");
  const audioClip = createBaseClip({
    id: audioId,
    trackId: ensured.trackId,
    kind: "audio",
    name: `${clip.name} (${tHost("音频", "Audio")})`,
    path: clip.path,
    mimeType: clip.mimeType,
    start: clip.start,
    sourceIn: clip.sourceIn,
    duration: clip.duration,
    sourceDuration: clip.sourceDuration,
    volume: clip.volume,
    muted: false,
    playbackRate: clip.playbackRate,
    loop: clip.loop,
  });
  return {
    project: { ...ensured.project, clips: [...ensured.project.clips, audioClip] },
    audioClipId: audioId,
  };
}

export function crossfadeWithPrevious(project: LoomVideoProject, clipId: string): LoomVideoProject {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip || clip.kind === "audio") return project;
  const track = project.tracks.find((t) => t.id === clip.trackId);
  if (track?.locked) return project;
  const prev = project.clips
    .filter((c) => c.trackId === clip.trackId && c.id !== clip.id && c.start < clip.start)
    .sort((a, b) => b.start + b.duration - (a.start + a.duration))[0];
  if (!prev) return project;
  const overlap = roundTime(
    Math.min(clip.transitionInDuration || 0.5, clip.duration / 2, prev.duration / 2, 1.5),
  );
  return {
    ...project,
    clips: project.clips.map((c) => {
      if (c.id === prev.id) {
        return { ...c, transitionOut: "dissolve", transitionOutDuration: overlap };
      }
      if (c.id === clip.id) {
        return {
          ...c,
          start: Math.max(0, roundTime(prev.start + prev.duration - overlap)),
          transitionIn: "dissolve",
          transitionInDuration: overlap,
        };
      }
      return c;
    }),
  };
}

export function clearCrossfadeWithPrevious(
  project: LoomVideoProject,
  clipId: string,
): LoomVideoProject {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip || clip.kind === "audio") return project;
  const track = project.tracks.find((t) => t.id === clip.trackId);
  if (track?.locked) return project;
  const prev = project.clips
    .filter((c) => c.trackId === clip.trackId && c.id !== clip.id && c.start < clip.start)
    .sort((a, b) => b.start + b.duration - (a.start + a.duration))[0];
  const prevEnd = prev ? roundTime(prev.start + prev.duration) : clip.start;
  const shiftDelta = prev && clip.start < prevEnd ? roundTime(prevEnd - clip.start) : 0;
  return {
    ...project,
    clips: project.clips.map((c) => {
      if (prev && c.id === prev.id) {
        return { ...c, transitionOut: "none", transitionOutDuration: 0 };
      }
      if (c.id === clip.id) {
        return {
          ...c,
          start: shiftDelta > 0 ? prevEnd : c.start,
          transitionIn: "none",
          transitionInDuration: 0,
        };
      }
      if (shiftDelta > 0 && c.trackId === clip.trackId && c.start > clip.start) {
        return {
          ...c,
          start: roundTime(c.start + shiftDelta),
        };
      }
      return c;
    }),
  };
}

export function addTrack(project: LoomVideoProject, kind: LoomVideoTrackKind): LoomVideoProject {
  const count = project.tracks.filter((t) => t.kind === kind).length + 1;
  const newTrack: LoomVideoTrack = {
    id: nextVideoId(`track-${kind}`),
    kind,
    name:
      kind === "text"
        ? tHost(`文字 ${count}`, `Text ${count}`)
        : kind === "audio"
          ? tHost(`音频 ${count}`, `Audio ${count}`)
          : tHost(`视频 ${count}`, `Video ${count}`),
    muted: false,
    hidden: false,
    locked: false,
    solo: false,
  };
  // Visual/text overlay tracks stack UPWARD (higher index = lower paint rank, index 0 = frontmost).
  const ordered = kind === "audio" ? [...project.tracks, newTrack] : [newTrack, ...project.tracks];
  return {
    ...project,
    tracks: sortTracksOrder(ordered),
  };
}

export function toggleTrackFlag(
  project: LoomVideoProject,
  trackId: string,
  flag: "muted" | "hidden" | "locked" | "solo",
): LoomVideoProject {
  return {
    ...project,
    tracks: project.tracks.map((t) => (t.id === trackId ? { ...t, [flag]: !t[flag] } : t)),
  };
}

export function deleteTrackIfAllowed(project: LoomVideoProject, trackId: string): LoomVideoProject {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) return project;
  const sameKindCount = project.tracks.filter((t) => t.kind === track.kind).length;
  if (sameKindCount <= 1) return project;
  return {
    ...project,
    tracks: project.tracks.filter((t) => t.id !== trackId),
    clips: project.clips.filter((c) => c.trackId !== trackId),
  };
}

export function importCaptionsToProject(
  project: LoomVideoProject,
  cues: ReadonlyArray<{ start: number; end: number; text: string }>,
): LoomVideoProject {
  if (cues.length === 0) return project;
  const ensured = findTargetTrackForKind(project, "text");
  const added: LoomVideoClip[] = cues.map((cue) => {
    const clip = createBaseClip({
      trackId: ensured.trackId,
      kind: "text",
      name: cue.text.slice(0, 20),
      start: cue.start,
      duration: Math.max(0.25, roundTime(cue.end - cue.start)),
      textStyle: {
        ...DEFAULT_TEXT_STYLE,
        text: cue.text,
        fontSize: 38,
        fontWeight: 600,
        backgroundColor: "#141518",
        backgroundOpacity: 0.72,
        backgroundPaddingX: 18,
        backgroundPaddingY: 8,
        backgroundRadius: 10,
      },
    });
    return { ...clip, transform: { ...clip.transform, y: 34 } };
  });
  return { ...ensured.project, clips: [...ensured.project.clips, ...added] };
}

export function applyStyleToAllTextClips(
  project: LoomVideoProject,
  templateStyle: LoomVideoTextStyle,
  templateY: number,
): LoomVideoProject {
  return {
    ...project,
    clips: project.clips.map((c) =>
      c.kind === "text" && c.textStyle
        ? {
            ...c,
            transform: { ...c.transform, y: templateY },
            textStyle: { ...templateStyle, text: c.textStyle.text },
          }
        : c,
    ),
  };
}

export { DEFAULT_COLOR, DEFAULT_CROP, DEFAULT_TRANSFORM };
