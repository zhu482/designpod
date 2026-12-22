import type { ClipEditorExportFormat, ClipEditorVisual } from "@designpod/canvas-contracts";
import { clipCompositionDuration, parseShotScriptMarkdown } from "@designpod/canvas-contracts";
import { cr } from "../locales/canvas-remainder";
export type CanvasClipMediaKind = "image" | "video" | "audio";

export type CanvasTimelineClip = {
  id: string;
  kind: CanvasClipMediaKind;
  name: string;
  path: string;
  mimeType: string;
  sourceNodeId?: string;
  /** Originating member node id when synced from a multi-item canvas group. */
  sourceMemberId?: string;
  /** Row index when synced from an Ordered Table Group (`layoutMode === "table"`). */
  sourceRowIndex?: number;
  /** Row id when synced from an Ordered Table Group. */
  sourceRowId?: string;
  /** Originating HTML workspace path when baked from a webpage / motion card. */
  sourceHtmlPath?: string;
  /** Signature of the last baked HTML source (path + updatedAt) for live re-bake detection. */
  bakedSourceSignature?: string;
  /** 1-hop upstream node IDs when this clip was derived from another card (e.g. still -> video). */
  derivedFromNodeIds?: string[];
  /** Per-shot narrative prose synced with the linked script card & storyline detail editor. */
  story?: string;
  /** Optional voiceover / subtitle line synced with storyline detail editor. */
  subtitle?: string;
  /** Optional transition note describing flow into the next shot. */
  nextFlow?: string;
  /** Position on the composition timeline, in seconds. */
  start: number;
  /** In-point inside the source media, in seconds. Images always use zero. */
  sourceIn: number;
  /** Visible/audible length on the composition timeline, in seconds. */
  duration: number;
  /** Full source length when metadata is available. */
  sourceDuration?: number;
  volume?: number;
  muted?: boolean;
  fit?: "contain" | "cover";
  track?: number;
  visual?: ClipEditorVisual;
  fadeIn?: number;
  fadeOut?: number;
  playbackRate?: number;
  loop?: boolean;
};

export type CanvasClipTimeline = {
  version: 1;
  clips: CanvasTimelineClip[];
  selectedClipId?: string;
  playhead: number;
  width?: number;
  height?: number;
  /** Preferred output format; the export panel uses this as its initial value. */
  exportFormat?: ClipEditorExportFormat;
  videoTracks?: number;
  audioTracks?: number;
  markers?: { id: string; time: number; label: string }[];
  trackStates?: {
    kind: "visual" | "audio";
    index: number;
    locked?: boolean;
    muted?: boolean;
    solo?: boolean;
  }[];
  /** Linked canvas script text card ID acting as bidirectional narrative source of truth. */
  scriptNodeId?: string;
  /** Signature of the last synced script text so canvas & detail edits never loop. */
  scriptSignature?: string;
};

export const CLIP_MIN_DURATION = 0.25;
export const CLIP_DEFAULT_IMAGE_DURATION = 3;
export const CLIP_DEFAULT_MEDIA_DURATION = 5;

export function createEmptyClipTimeline(): CanvasClipTimeline {
  return { version: 1, clips: [], playhead: 0 };
}

export function clipTrack(kind: CanvasClipMediaKind): "visual" | "audio" {
  return kind === "audio" ? "audio" : "visual";
}

/** The detailed editor only renders real tracks. A virtual drop row is the sole empty row. */
export function populatedTimelineTrackCount(
  timeline: CanvasClipTimeline,
  kind: "visual" | "audio",
): number {
  return timeline.clips.reduce(
    (count, clip) =>
      clipTrack(clip.kind) === kind ? Math.max(count, (clip.track || 0) + 1) : count,
    0,
  );
}

/**
 * Legacy timelines could retain their old track capacity after a clip was removed.
 * Keep gaps below a populated track intact, but discard only empty trailing tracks
 * and controls that belonged to them.
 */
export function pruneEmptyTimelineTracks(timeline: CanvasClipTimeline): CanvasClipTimeline {
  const videoTracks = populatedTimelineTrackCount(timeline, "visual");
  const audioTracks = populatedTimelineTrackCount(timeline, "audio");
  const trackStates = timeline.trackStates?.filter(
    (state) =>
      state.index >= 0 && state.index < (state.kind === "visual" ? videoTracks : audioTracks),
  );
  const changed =
    (timeline.videoTracks !== undefined && timeline.videoTracks !== videoTracks) ||
    (timeline.audioTracks !== undefined && timeline.audioTracks !== audioTracks) ||
    (timeline.trackStates !== undefined && trackStates!.length !== timeline.trackStates.length);
  if (!changed) return timeline;
  return {
    ...timeline,
    ...(timeline.videoTracks === undefined ? {} : { videoTracks }),
    ...(timeline.audioTracks === undefined ? {} : { audioTracks }),
    ...(timeline.trackStates === undefined ? {} : { trackStates }),
  };
}

export function timelineDuration(timeline: CanvasClipTimeline): number {
  return clipCompositionDuration(timeline);
}

export function appendClip(
  timeline: CanvasClipTimeline,
  input: Omit<CanvasTimelineClip, "start" | "sourceIn">,
): CanvasClipTimeline {
  const track = clipTrack(input.kind);
  const start = timeline.clips
    .filter((clip) => clipTrack(clip.kind) === track && (clip.track || 0) === (input.track || 0))
    .reduce((maximum, clip) => Math.max(maximum, clip.start + clip.duration), 0);
  const clip: CanvasTimelineClip = { ...input, start, sourceIn: 0 };
  return { ...timeline, clips: [...timeline.clips, clip], selectedClipId: clip.id };
}

export function moveClip(
  timeline: CanvasClipTimeline,
  clipId: string,
  start: number,
): CanvasClipTimeline {
  return {
    ...timeline,
    clips: timeline.clips.map((clip) =>
      clip.id === clipId ? { ...clip, start: Math.max(0, start) } : clip,
    ),
    selectedClipId: clipId,
  };
}

export function trimClip(
  timeline: CanvasClipTimeline,
  clipId: string,
  edge: "start" | "end",
  delta: number,
): CanvasClipTimeline {
  return {
    ...timeline,
    clips: timeline.clips.map((clip) => {
      if (clip.id !== clipId) return clip;
      if (edge === "start") {
        const maximum = clip.duration - CLIP_MIN_DURATION;
        const bounded = Math.max(-clip.start, Math.min(maximum, delta));
        const rate = clip.playbackRate || 1;
        const sourceBounded =
          clip.kind === "image" ? bounded : Math.max(-clip.sourceIn / rate, bounded);
        const sourceIn = clip.kind === "image" ? 0 : clip.sourceIn + sourceBounded * rate;
        return {
          ...clip,
          start: clip.start + sourceBounded,
          sourceIn: clip.loop && clip.sourceDuration ? sourceIn % clip.sourceDuration : sourceIn,
          duration: clip.duration - sourceBounded,
        };
      }
      const sourceRemaining =
        clip.kind === "image" || clip.sourceDuration === undefined
          ? Number.POSITIVE_INFINITY
          : clip.loop
            ? Number.POSITIVE_INFINITY
            : (clip.sourceDuration - clip.sourceIn) / (clip.playbackRate || 1) - clip.duration;
      const bounded = Math.max(
        -(clip.duration - CLIP_MIN_DURATION),
        Math.min(sourceRemaining, delta),
      );
      return { ...clip, duration: clip.duration + bounded };
    }),
    selectedClipId: clipId,
  };
}

export function splitClip(
  timeline: CanvasClipTimeline,
  clipId: string,
  at: number,
  nextId: string,
): CanvasClipTimeline {
  const clip = timeline.clips.find((item) => item.id === clipId);
  if (
    !clip ||
    at <= clip.start + CLIP_MIN_DURATION ||
    at >= clip.start + clip.duration - CLIP_MIN_DURATION
  )
    return timeline;
  const leftDuration = at - clip.start;
  const right: CanvasTimelineClip = {
    ...clip,
    id: nextId,
    start: at,
    sourceIn:
      clip.kind === "image"
        ? 0
        : clip.loop && clip.sourceDuration
          ? (clip.sourceIn + leftDuration * (clip.playbackRate || 1)) % clip.sourceDuration
          : clip.sourceIn + leftDuration * (clip.playbackRate || 1),
    duration: clip.duration - leftDuration,
  };
  return {
    ...timeline,
    clips: timeline.clips.flatMap((item) =>
      item.id === clipId ? [{ ...item, duration: leftDuration }, right] : [item],
    ),
    selectedClipId: right.id,
  };
}

export function duplicateClip(
  timeline: CanvasClipTimeline,
  clipId: string,
  nextId: string,
): CanvasClipTimeline {
  const clip = timeline.clips.find((item) => item.id === clipId);
  if (!clip) return timeline;
  const copy = {
    ...clip,
    id: nextId,
    start: clip.start + clip.duration,
    name: cr().clipCopy(clip.name),
  };
  return { ...timeline, clips: [...timeline.clips, copy], selectedClipId: copy.id };
}

export function removeClip(timeline: CanvasClipTimeline, clipId: string): CanvasClipTimeline {
  return pruneEmptyTimelineTracks({
    ...timeline,
    clips: timeline.clips.filter((clip) => clip.id !== clipId),
    selectedClipId: timeline.selectedClipId === clipId ? undefined : timeline.selectedClipId,
  });
}

/** Remove one clip and close the exact gap for material starting after it. */
export function rippleRemoveClip(timeline: CanvasClipTimeline, clipId: string): CanvasClipTimeline {
  const removed = timeline.clips.find((clip) => clip.id === clipId);
  if (!removed) return timeline;
  const end = removed.start + removed.duration;
  return pruneEmptyTimelineTracks({
    ...timeline,
    clips: timeline.clips
      .filter((clip) => clip.id !== clipId)
      .map((clip) =>
        clip.start >= end ? { ...clip, start: Math.max(0, clip.start - removed.duration) } : clip,
      ),
    markers: (timeline.markers || []).map((marker) =>
      marker.time >= end
        ? { ...marker, time: Math.max(0, marker.time - removed.duration) }
        : marker,
    ),
    selectedClipId: undefined,
  });
}

/** Pack clips contiguously from t=0 per track (no gaps or overlaps). */
export function closeTrackGaps(
  timeline: CanvasClipTimeline,
  targetKind?: "visual" | "audio",
  targetTrackIndex?: number,
): CanvasClipTimeline {
  const byTrack = new Map<string, CanvasTimelineClip[]>();
  for (const clip of timeline.clips) {
    const kind = clipTrack(clip.kind);
    const index = clip.track || 0;
    const key = `${kind}:${index}`;
    const list = byTrack.get(key) || [];
    list.push(clip);
    byTrack.set(key, list);
  }

  const nextStartById = new Map<string, number>();
  for (const [key, list] of byTrack.entries()) {
    const [kind, indexText] = key.split(":") as ["visual" | "audio", string];
    const index = Number(indexText);
    const shouldPack =
      !targetKind ||
      (kind === targetKind && (targetTrackIndex === undefined || index === targetTrackIndex));
    if (!shouldPack) continue;
    let cursor = 0;
    for (const clip of [...list].sort((a, b) => a.start - b.start)) {
      nextStartById.set(clip.id, cursor);
      cursor += clip.duration;
    }
  }

  const next: CanvasClipTimeline = {
    ...timeline,
    clips: timeline.clips.map((clip) => {
      const nextStart = nextStartById.get(clip.id);
      return nextStart === undefined ? clip : { ...clip, start: nextStart };
    }),
  };
  return {
    ...next,
    playhead: Math.max(0, Math.min(next.playhead, timelineDuration(next))),
  };
}

/** Centisecond display, rounded before carrying into minutes. */
export function formatClipTime(seconds: number, precise = true): string {
  const ticks = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 100);
  const minutes = Math.floor(ticks / 6000);
  const whole = Math.floor(ticks / 100) % 60;
  return `${String(minutes).padStart(2, "0")}:${String(whole).padStart(2, "0")}${precise ? `.${String(ticks % 100).padStart(2, "0")}` : ""}`;
}

export function clipRuler(duration: number) {
  const extent = Math.max(10, duration * 1.15);
  const step =
    [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((value) => extent / value <= 8) ||
    Math.ceil(extent / 480) * 60;
  const end = Math.ceil(extent / step) * step;
  return {
    duration: end,
    step,
    marks: Array.from({ length: Math.round(end / step) + 1 }, (_, i) => i * step),
  };
}

export type ClipGestureMode = "move" | "trim-start" | "trim-end";

/** Keep the selected source interval, rather than changing which footage is used. */
export function clipSpeedPatch(
  clip: CanvasTimelineClip,
  playbackRate: number,
): Partial<CanvasTimelineClip> {
  if (!Number.isFinite(playbackRate) || playbackRate < 0.5 || playbackRate > 2) return {};
  const duration = (clip.duration * (clip.playbackRate || 1)) / playbackRate;
  if (duration < CLIP_MIN_DURATION) return {};
  return {
    playbackRate,
    duration,
    fadeIn: Math.min(clip.fadeIn || 0, duration),
    fadeOut: Math.min(clip.fadeOut || 0, duration),
  };
}

/** Snap screen-distance-near boundaries; always apply source/minimum bounds afterwards. */
export function editClipGesture(
  timeline: CanvasClipTimeline,
  clipId: string,
  mode: ClipGestureMode,
  delta: number,
  threshold = 0,
): { timeline: CanvasClipTimeline; snap?: number } {
  const clip = timeline.clips.find((entry) => entry.id === clipId);
  if (!clip) return { timeline };
  const targets = [
    0,
    timeline.playhead,
    ...timeline.clips
      .filter((entry) => entry.id !== clipId)
      .flatMap((entry) => [entry.start, entry.start + entry.duration]),
  ];
  const edges =
    mode === "move"
      ? [clip.start + delta, clip.start + clip.duration + delta]
      : [mode === "trim-start" ? clip.start + delta : clip.start + clip.duration + delta];
  let adjustment = threshold;
  let snap: number | undefined;
  for (const target of targets)
    for (const edge of edges) {
      if (Math.abs(target - edge) < Math.abs(adjustment)) {
        adjustment = target - edge;
        snap = target;
      }
    }
  const adjusted = delta + (snap === undefined ? 0 : adjustment);
  const next =
    mode === "move"
      ? moveClip(timeline, clipId, clip.start + adjusted)
      : trimClip(timeline, clipId, mode === "trim-start" ? "start" : "end", adjusted);
  const edited = next.clips.find((entry) => entry.id === clipId)!;
  if (
    snap !== undefined &&
    Math.abs(edited.start - snap) > 0.001 &&
    Math.abs(edited.start + edited.duration - snap) > 0.001
  )
    snap = undefined;
  return { timeline: next, snap };
}

export interface TimelineLinkedMediaInput {
  kind: CanvasClipMediaKind;
  name: string;
  path: string;
  mimeType: string;
  sourceNodeId: string;
  sourceMemberId?: string;
  sourceRowIndex?: number;
  sourceRowId?: string;
  derivedFromNodeIds?: readonly string[];
  story?: string;
  subtitle?: string;
  nextFlow?: string;
}

export interface TimelineLinkedScriptInput {
  sourceNodeId: string;
  content: string;
  signature: string;
}

export function timelineSourceSyncKey(item: {
  sourceNodeId?: string;
  sourceMemberId?: string;
}): string | null {
  const key = item.sourceMemberId?.trim() || item.sourceNodeId?.trim();
  return key || null;
}

/**
 * Reconciles a canvas timeline card against its currently wired upstream media & script attachments:
 * - Preserves clips when their source card updates its output path (hot-swapping in place so
 *   position, duration, split slices, volume, and playbackRate survive v1 -> v2 updates).
 * - Upgrades still image clips in place when a derived video card (`still -> video`) is wired,
 *   preserving shot story, subtitle, transition, and timeline position with zero duplicates.
 * - Syncs per-shot stories from a linked Script Text Card into visual clips.
 * - Keeps baked HTML clips intact while their originating HTML sourceNodeId remains wired.
 * - Removes clips only when their originating sourceNodeId/sourceMemberId is disconnected.
 * - Appends newly wired attachments that are not yet represented on the timeline.
 */
export interface TimelineLinkedHtmlMeta {
  sourceRowIndex?: number;
  sourceRowId?: string;
  story?: string;
  subtitle?: string;
  nextFlow?: string;
}

export function syncTimelineWithLinkedAttachments(
  timeline: CanvasClipTimeline,
  mediaInputs: readonly TimelineLinkedMediaInput[],
  options?: {
    connectedHtmlSourceIds?: ReadonlySet<string>;
    connectedHtmlMetaByKey?: ReadonlyMap<string, TimelineLinkedHtmlMeta>;
    scriptInput?: TimelineLinkedScriptInput | null;
    createId?: () => string;
  },
): { timeline: CanvasClipTimeline; changed: boolean } {
  const createId =
    options?.createId ??
    (() => `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  const htmlIds = options?.connectedHtmlSourceIds ?? new Set<string>();

  // If a derived video card is wired alongside its upstream still image, let the derived video
  // take over the shot slot so users never see duplicate still + video clips for the same beat.
  const supersededStillIds = new Set<string>();
  for (const input of mediaInputs) {
    if (input.kind !== "video") continue;
    for (const parentId of input.derivedFromNodeIds ?? []) {
      const clean = parentId.trim();
      if (clean) supersededStillIds.add(clean);
    }
  }

  // Inside an Ordered Table Group row planned for a start+end (`firstlast`) video transition
  // (`[Story, StartFrame, EndFrame]`), collapse multiple stills in the same row to the first
  // (start) frame as the timeline preview slot until the derived video takes over.
  const seenStillRowIds = new Set<string>();
  const effectiveInputs = mediaInputs.filter((input) => {
    if (input.kind !== "image") return true;
    const syncKey = timelineSourceSyncKey(input);
    if (syncKey && supersededStillIds.has(syncKey)) return false;
    if (input.sourceRowId) {
      if (seenStillRowIds.has(input.sourceRowId)) return false;
      seenStillRowIds.add(input.sourceRowId);
    }
    return true;
  });

  const bySyncKey = new Map<string, TimelineLinkedMediaInput>();
  const videoByParentId = new Map<string, TimelineLinkedMediaInput>();
  for (const input of effectiveInputs) {
    const syncKey = timelineSourceSyncKey(input);
    if (syncKey && !bySyncKey.has(syncKey)) {
      bySyncKey.set(syncKey, input);
    }
    if (input.kind === "video") {
      for (const parentId of input.derivedFromNodeIds ?? []) {
        const clean = parentId.trim();
        if (clean && !videoByParentId.has(clean)) {
          videoByParentId.set(clean, input);
        }
      }
    }
  }

  let changed = false;
  const matchedKeys = new Set<string>();
  const keptClips: CanvasTimelineClip[] = [];

  for (const clip of timeline.clips) {
    const clipKey = timelineSourceSyncKey(clip);
    if (!clipKey) {
      keptClips.push(clip);
      continue;
    }

    // HTML-baked clips are managed by the bake pipeline while their source page stays connected.
    if (clip.sourceHtmlPath) {
      if (htmlIds.has(clipKey) || (clip.sourceNodeId && htmlIds.has(clip.sourceNodeId))) {
        const htmlMeta =
          options?.connectedHtmlMetaByKey?.get(clipKey) ??
          (clip.sourceNodeId ? options?.connectedHtmlMetaByKey?.get(clip.sourceNodeId) : undefined);
        if (
          htmlMeta &&
          (clip.sourceRowIndex !== htmlMeta.sourceRowIndex ||
            clip.sourceRowId !== htmlMeta.sourceRowId ||
            (htmlMeta.story !== undefined && (clip.story ?? "") !== htmlMeta.story) ||
            (htmlMeta.subtitle !== undefined && (clip.subtitle ?? "") !== htmlMeta.subtitle) ||
            (htmlMeta.nextFlow !== undefined && (clip.nextFlow ?? "") !== htmlMeta.nextFlow))
        ) {
          changed = true;
          keptClips.push({
            ...clip,
            ...(htmlMeta.sourceRowIndex !== undefined
              ? { sourceRowIndex: htmlMeta.sourceRowIndex }
              : { sourceRowIndex: undefined }),
            ...(htmlMeta.sourceRowId
              ? { sourceRowId: htmlMeta.sourceRowId }
              : { sourceRowId: undefined }),
            ...(htmlMeta.story !== undefined ? { story: htmlMeta.story } : {}),
            ...(htmlMeta.subtitle !== undefined ? { subtitle: htmlMeta.subtitle } : {}),
            ...(htmlMeta.nextFlow !== undefined ? { nextFlow: htmlMeta.nextFlow } : {}),
          });
        } else {
          keptClips.push(clip);
        }
      } else {
        changed = true;
      }
      continue;
    }

    let incoming = bySyncKey.get(clipKey);
    let upgradedFromStill = false;
    if (!incoming && clip.kind === "image") {
      const derivedVideo = videoByParentId.get(clipKey);
      const derivedKey = derivedVideo ? timelineSourceSyncKey(derivedVideo) : null;
      if (derivedVideo && derivedKey && !matchedKeys.has(derivedKey)) {
        incoming = derivedVideo;
        upgradedFromStill = true;
      }
    }

    if (!incoming) {
      changed = true;
      continue;
    }

    const incomingKey = timelineSourceSyncKey(incoming) ?? clipKey;
    matchedKeys.add(incomingKey);
    const pathChanged = clip.path !== incoming.path;
    const kindChanged = clip.kind !== incoming.kind;
    const nextDerivedIds = incoming.derivedFromNodeIds?.length
      ? [...incoming.derivedFromNodeIds]
      : undefined;
    const derivedChanged =
      (clip.derivedFromNodeIds?.join(",") ?? "") !== (nextDerivedIds?.join(",") ?? "");
    const rowMetaChanged =
      clip.sourceRowIndex !== incoming.sourceRowIndex || clip.sourceRowId !== incoming.sourceRowId;
    const rowStoryChanged =
      (incoming.story !== undefined && (clip.story ?? "") !== incoming.story) ||
      (incoming.subtitle !== undefined && (clip.subtitle ?? "") !== incoming.subtitle) ||
      (incoming.nextFlow !== undefined && (clip.nextFlow ?? "") !== incoming.nextFlow);
    const metaChanged =
      upgradedFromStill ||
      pathChanged ||
      kindChanged ||
      derivedChanged ||
      rowMetaChanged ||
      rowStoryChanged ||
      clip.mimeType !== incoming.mimeType ||
      clip.name !== incoming.name ||
      clip.sourceNodeId !== incoming.sourceNodeId ||
      clip.sourceMemberId !== incoming.sourceMemberId;

    if (!metaChanged) {
      keptClips.push(clip);
      continue;
    }

    changed = true;
    const nextClip: CanvasTimelineClip = {
      ...clip,
      kind: incoming.kind,
      name: incoming.name,
      path: incoming.path,
      mimeType: incoming.mimeType,
      sourceNodeId: incoming.sourceNodeId,
      ...(incoming.sourceMemberId ? { sourceMemberId: incoming.sourceMemberId } : {}),
      ...(incoming.sourceRowIndex !== undefined
        ? { sourceRowIndex: incoming.sourceRowIndex }
        : { sourceRowIndex: undefined }),
      ...(incoming.sourceRowId
        ? { sourceRowId: incoming.sourceRowId }
        : { sourceRowId: undefined }),
      ...(nextDerivedIds
        ? { derivedFromNodeIds: nextDerivedIds }
        : { derivedFromNodeIds: undefined }),
      ...(incoming.story !== undefined ? { story: incoming.story } : {}),
      ...(incoming.subtitle !== undefined ? { subtitle: incoming.subtitle } : {}),
      ...(incoming.nextFlow !== undefined ? { nextFlow: incoming.nextFlow } : {}),
      // Reset sourceDuration on path/kind change so metadata duration re-probes cleanly.
      ...(pathChanged || kindChanged ? { sourceDuration: undefined } : {}),
      // Switching to an image always uses sourceIn = 0.
      ...(incoming.kind === "image" ? { sourceIn: 0 } : {}),
    };
    keptClips.push(nextClip);
  }

  let next: CanvasClipTimeline = changed ? { ...timeline, clips: keptClips } : timeline;

  for (const input of effectiveInputs) {
    const syncKey = timelineSourceSyncKey(input);
    if (!syncKey || matchedKeys.has(syncKey)) continue;
    matchedKeys.add(syncKey);
    next = appendClip(next, {
      id: createId(),
      kind: input.kind,
      name: input.name,
      path: input.path,
      mimeType: input.mimeType,
      sourceNodeId: input.sourceNodeId,
      ...(input.sourceMemberId ? { sourceMemberId: input.sourceMemberId } : {}),
      ...(input.sourceRowIndex !== undefined ? { sourceRowIndex: input.sourceRowIndex } : {}),
      ...(input.sourceRowId ? { sourceRowId: input.sourceRowId } : {}),
      ...(input.derivedFromNodeIds?.length
        ? { derivedFromNodeIds: [...input.derivedFromNodeIds] }
        : {}),
      ...(input.story !== undefined ? { story: input.story } : {}),
      ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
      ...(input.nextFlow !== undefined ? { nextFlow: input.nextFlow } : {}),
      duration: input.kind === "image" ? CLIP_DEFAULT_IMAGE_DURATION : CLIP_DEFAULT_MEDIA_DURATION,
    });
    changed = true;
  }

  // When clips carry explicit row indices from an Ordered Table Group, keep visual clips
  // strictly aligned to the group's row order (e.g. when the user drags Row 02 above Row 01).
  const rowOrderedVisuals = next.clips.filter(
    (c) => (c.kind === "image" || c.kind === "video") && c.sourceRowIndex !== undefined,
  );
  if (rowOrderedVisuals.length >= 2) {
    const sortedVisuals = next.clips
      .filter((c) => c.kind === "image" || c.kind === "video")
      .slice()
      .sort((a, b) => {
        const ra = a.sourceRowIndex ?? Number.MAX_SAFE_INTEGER;
        const rb = b.sourceRowIndex ?? Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        return a.start - b.start;
      });
    const currentVisualIds = next.clips
      .filter((c) => c.kind === "image" || c.kind === "video")
      .slice()
      .sort((a, b) => a.start - b.start)
      .map((c) => c.id);
    const desiredVisualIds = sortedVisuals.map((c) => c.id);
    const orderChanged = currentVisualIds.some((id, idx) => id !== desiredVisualIds[idx]);
    if (orderChanged) {
      let cursor = 0;
      const resequencedVisuals = sortedVisuals.map((clip) => {
        const updated = { ...clip, start: Math.round(cursor * 1000) / 1000 };
        cursor += clip.duration;
        return updated;
      });
      const audioClips = next.clips.filter((c) => c.kind === "audio");
      next = { ...next, clips: [...resequencedVisuals, ...audioClips] };
      changed = true;
    }
  }

  // Sync structured per-shot stories from the linked Script Text Card (single source of truth).
  const scriptInput = options?.scriptInput;
  if (scriptInput?.sourceNodeId && scriptInput.content.trim()) {
    const scriptChanged =
      next.scriptNodeId !== scriptInput.sourceNodeId ||
      next.scriptSignature !== scriptInput.signature;
    const visualClipsChrono = next.clips
      .filter((c) => c.kind === "image" || c.kind === "video")
      .sort((a, b) => a.start - b.start);
    const hasMissingStory = visualClipsChrono.some((c) => !c.story?.trim());

    if (scriptChanged || hasMissingStory) {
      const parsedShots = parseShotScriptMarkdown(scriptInput.content);
      if (parsedShots.length > 0 && visualClipsChrono.length > 0) {
        const shotByClipId = new Map<string, (typeof parsedShots)[number]>();
        for (let i = 0; i < visualClipsChrono.length; i += 1) {
          const clip = visualClipsChrono[i]!;
          const shot = parsedShots[i];
          if (shot) shotByClipId.set(clip.id, shot);
        }

        let storyUpdated = false;
        const enrichedClips = next.clips.map((clip) => {
          const shot = shotByClipId.get(clip.id);
          if (!shot) return clip;
          const nextStory = shot.story || clip.story || "";
          const nextSubtitle = shot.subtitle || clip.subtitle || "";
          const nextFlow = shot.nextFlow || clip.nextFlow || "";
          if (
            (clip.story ?? "") === nextStory &&
            (clip.subtitle ?? "") === nextSubtitle &&
            (clip.nextFlow ?? "") === nextFlow
          ) {
            return clip;
          }
          storyUpdated = true;
          return {
            ...clip,
            ...(nextStory ? { story: nextStory } : {}),
            ...(nextSubtitle ? { subtitle: nextSubtitle } : {}),
            ...(nextFlow ? { nextFlow } : {}),
          };
        });

        if (storyUpdated || scriptChanged) {
          next = {
            ...next,
            clips: storyUpdated ? enrichedClips : next.clips,
            scriptNodeId: scriptInput.sourceNodeId,
            scriptSignature: scriptInput.signature,
          };
          changed = true;
        }
      } else if (next.scriptNodeId !== scriptInput.sourceNodeId) {
        next = {
          ...next,
          scriptNodeId: scriptInput.sourceNodeId,
          scriptSignature: scriptInput.signature,
        };
        changed = true;
      }
    }
  }

  return { timeline: next, changed };
}
