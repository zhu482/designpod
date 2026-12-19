import type { CanvasHostContext } from "../platform/api-base";
import type { CanvasClipTimeline } from "./clip-timeline";
import { clipTrack } from "./clip-timeline";

/** Selection and scrubbing do not change the rendered composition. */
export function clipCompositionKey(timeline: CanvasClipTimeline): string {
  const { playhead: _p, selectedClipId: _c, ...composition } = timeline;
  return JSON.stringify(composition);
}

export function clipSessionKey(context: CanvasHostContext, nodeId: string): string {
  return JSON.stringify([
    context.workspaceContext?.workspaceId,
    context.workspaceContext?.workspaceMemberId,
    context.projectId,
    nodeId,
  ]);
}

type ClipHistory = { past: CanvasClipTimeline[]; future: CanvasClipTimeline[]; current: string };
const histories = new Map<string, ClipHistory>();

function preventTrackOverlaps(timeline: CanvasClipTimeline): CanvasClipTimeline {
  const byTrack = new Map<string, typeof timeline.clips>();
  for (const clip of timeline.clips) {
    const key = `${clipTrack(clip.kind)}:${clip.track || 0}`;
    const list = byTrack.get(key) || [];
    list.push(clip);
    byTrack.set(key, list);
  }
  const adjustedStarts = new Map<string, number>();
  for (const list of byTrack.values()) {
    let cursor = 0;
    for (const clip of [...list].sort((a, b) => a.start - b.start)) {
      const nextStart = Math.max(cursor, clip.start);
      if (nextStart !== clip.start) adjustedStarts.set(clip.id, nextStart);
      cursor = nextStart + clip.duration;
    }
  }
  if (adjustedStarts.size === 0) return timeline;
  return {
    ...timeline,
    clips: timeline.clips.map((clip) => {
      const start = adjustedStarts.get(clip.id);
      return start === undefined ? clip : { ...clip, start };
    }),
  };
}

/** Metadata hydration is not a user edit and must not consume an undo step. */
export function hydrateClipDuration(
  history: ClipHistory,
  timeline: CanvasClipTimeline,
  path: string,
  duration: number,
): CanvasClipTimeline {
  const hydrate = (snapshot: CanvasClipTimeline): CanvasClipTimeline =>
    preventTrackOverlaps({
      ...snapshot,
      clips: snapshot.clips.map((clip) =>
        clip.path === path && !clip.sourceDuration
          ? {
              ...clip,
              sourceDuration: duration,
              duration: Math.min(
                clip.duration,
                Math.max(0, duration - clip.sourceIn) / (clip.playbackRate || 1),
              ),
            }
          : clip,
      ),
    });
  history.past = history.past.map(hydrate);
  history.future = history.future.map(hydrate);
  const next = hydrate(timeline);
  history.current = clipCompositionKey(next);
  return next;
}

/** Survives mode switches, but never applies history to externally replaced content. */
export function clipHistoryFor(key: string, timeline: CanvasClipTimeline): ClipHistory {
  const current = clipCompositionKey(timeline);
  let history = histories.get(key);
  if (!history || history.current !== current) {
    history = { past: [], future: [], current };
    histories.set(key, history);
  }
  if (histories.size > 100) histories.delete(histories.keys().next().value!);
  return history;
}
