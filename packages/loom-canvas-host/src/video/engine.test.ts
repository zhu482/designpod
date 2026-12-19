import { describe, expect, it } from "vitest";
import {
  addClipToProject,
  applyFilterPreset,
  applyQuickLayout,
  clearCrossfadeWithPrevious,
  computeClipCssFilter,
  computeTimelineFingerprint,
  createProjectFromManifest,
  createSingleVideoProject,
  createVideoHistory,
  crossfadeWithPrevious,
  deleteClips,
  detachAudioFromClip,
  getActiveClipsAtTime,
  getProjectDuration,
  importCaptionsToProject,
  moveClip,
  parseSrtOrVtt,
  pushVideoHistory,
  reconcileProjectWithManifest,
  redoVideoHistory,
  splitClipAtTime,
  trimClipEdge,
  undoVideoHistory,
} from "./engine";
import type { LoomTimelineManifest } from "./runtime";

describe("video engine", () => {
  it("creates single video project and computes duration & active clips", () => {
    const project = createSingleVideoProject("p1", "Demo", "outputs/videos/demo.mp4", {
      duration: 8,
      width: 1920,
      height: 1080,
      mimeType: "video/mp4",
    });
    expect(project.clips).toHaveLength(1);
    expect(getProjectDuration(project)).toBe(8);
    expect(getActiveClipsAtTime(project, 2.5)).toHaveLength(1);
    expect(getActiveClipsAtTime(project, 8.1)).toHaveLength(0);
  });

  it("splits clip with playbackRate and maintains accurate sourceIn offset", () => {
    let project = createSingleVideoProject("p1", "Demo", "outputs/videos/demo.mp4", {
      duration: 10,
      width: 1280,
      height: 720,
      mimeType: "video/mp4",
    });
    const clipId = project.clips[0]!.id;
    project = {
      ...project,
      clips: project.clips.map((c) => ({ ...c, playbackRate: 2, duration: 5 })),
    };
    const { project: afterSplit, rightClipId } = splitClipAtTime(project, clipId, 2);
    expect(afterSplit.clips).toHaveLength(2);
    expect(rightClipId).toBeTruthy();
    const [left, right] = afterSplit.clips;
    expect(left!.duration).toBe(2);
    expect(right!.start).toBe(2);
    expect(right!.duration).toBe(3);
    expect(right!.sourceIn).toBe(4);
  });

  it("trims clip edges within source duration bounds", () => {
    const project = createSingleVideoProject("p1", "Demo", "outputs/videos/demo.mp4", {
      duration: 6,
      width: 1280,
      height: 720,
      mimeType: "video/mp4",
    });
    const clipId = project.clips[0]!.id;
    const trimmedStart = trimClipEdge(project, clipId, "start", 1.5);
    expect(trimmedStart.clips[0]!.start).toBe(1.5);
    expect(trimmedStart.clips[0]!.sourceIn).toBe(1.5);
    expect(trimmedStart.clips[0]!.duration).toBe(4.5);

    const clampedEnd = trimClipEdge(trimmedStart, clipId, "end", 20);
    expect(clampedEnd.clips[0]!.duration).toBe(4.5);
  });

  it("moves clip with magnetic snapping and supports ripple delete", () => {
    let project = createSingleVideoProject("p1", "A", "a.mp4", {
      duration: 4,
      width: 1280,
      height: 720,
      mimeType: "video/mp4",
    });
    const second = addClipToProject(project, {
      kind: "video",
      name: "B",
      path: "b.mp4",
      start: 6,
      duration: 3,
    });
    project = second.project;
    const moved = moveClip(project, second.clip.id, second.clip.trackId, 4.05, {
      snap: true,
      snapThresholdSec: 0.2,
    });
    expect(moved.snappedPoint).toBe(4);
    expect(moved.project.clips[1]!.start).toBe(4);

    const afterRipple = deleteClips(moved.project, [project.clips[0]!.id], true);
    expect(afterRipple.clips).toHaveLength(1);
    expect(afterRipple.clips[0]!.start).toBe(0);
  });

  it("detaches audio from video clip and crossfades sequential visual clips", () => {
    const project = createSingleVideoProject("p1", "A", "a.mp4", {
      duration: 4,
      width: 1280,
      height: 720,
      mimeType: "video/mp4",
    });
    const detached = detachAudioFromClip(project, project.clips[0]!.id);
    expect(detached.audioClipId).toBeTruthy();
    expect(detached.project.clips[0]!.muted).toBe(true);
    expect(detached.project.clips.find((c) => c.id === detached.audioClipId)?.kind).toBe("audio");

    const added = addClipToProject(detached.project, {
      kind: "video",
      name: "B",
      path: "b.mp4",
      start: 4,
      duration: 4,
    });
    const faded = crossfadeWithPrevious(added.project, added.clip.id);
    const clipB = faded.clips.find((c) => c.id === added.clip.id)!;
    expect(clipB.transitionIn).toBe("dissolve");
    expect(clipB.start).toBeLessThan(4);
  });

  it("applies color filter presets, quick layouts, and preserves edits across manifest reconcile", () => {
    const manifest: LoomTimelineManifest = {
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: "node-1",
      title: "Cut 1",
      width: 1920,
      height: 1080,
      clips: [
        {
          id: "c1",
          kind: "video",
          name: "Shot 1",
          path: "s1.mp4",
          mimeType: "video/mp4",
          start: 0,
          sourceIn: 0,
          duration: 4,
        },
      ],
    };
    const fp1 = computeTimelineFingerprint(manifest);
    let project = createProjectFromManifest("p1", manifest, fp1);
    project = applyFilterPreset(project, "c1", "cinema");
    project = applyQuickLayout(project, "c1", "pip-tr");
    expect(computeClipCssFilter(project.clips[0]!)).toContain("contrast");
    expect(project.clips[0]!.transform.scale).toBe(0.34);

    project = importCaptionsToProject(project, [{ start: 0.5, end: 2.0, text: "Hello" }]);
    const manifest2: LoomTimelineManifest = {
      ...manifest,
      clips: [
        ...manifest.clips,
        {
          id: "c2",
          kind: "video",
          name: "Shot 2",
          path: "s2.mp4",
          mimeType: "video/mp4",
          start: 4,
          sourceIn: 0,
          duration: 3,
        },
      ],
    };
    const reconciled = reconcileProjectWithManifest(
      project,
      manifest2,
      computeTimelineFingerprint(manifest2),
    );
    expect(reconciled.clips.find((c) => c.id === "c1")?.filterPreset).toBe("cinema");
    expect(reconciled.clips.some((c) => c.kind === "text" && c.textStyle?.text === "Hello")).toBe(
      true,
    );
  });

  it("parses SRT and VTT captions and supports undo/redo coalescing", () => {
    const cues = parseSrtOrVtt(
      `1\n00:00:01,000 --> 00:00:03,500\n第一句字幕\n\n2\n00:00:04,000 --> 00:00:06,000\n第二句字幕`,
    );
    expect(cues).toEqual([
      { start: 1, end: 3.5, text: "第一句字幕" },
      { start: 4, end: 6, text: "第二句字幕" },
    ]);

    const p0 = createSingleVideoProject("p1", "Demo", "demo.mp4", {
      duration: 5,
      width: 1280,
      height: 720,
      mimeType: "video/mp4",
    });
    let h = createVideoHistory(p0);
    const p1 = applyFilterPreset(p0, p0.clips[0]!.id, "warm");
    h = pushVideoHistory(h, p1, "slider-a");
    const p2 = applyFilterPreset(p1, p1.clips[0]!.id, "cool");
    h = pushVideoHistory(h, p2, "slider-a");
    expect(h.past).toHaveLength(1);
    h = undoVideoHistory(h);
    expect(h.present.clips[0]!.filterPreset).toBe("none");
    h = redoVideoHistory(h);
    expect(h.present.clips[0]!.filterPreset).toBe("cool");
  });

  it("stacks overlapping drops upward onto new overlay video tracks painted above main video", () => {
    const p0 = createSingleVideoProject("p1", "Base", "base.mp4", {
      duration: 6,
      width: 1920,
      height: 1080,
      mimeType: "video/mp4",
    });
    const baseClip = p0.clips[0]!;

    // Dropping a second visual at t=1 with overlayIfOccupied creates 视频 2 ABOVE 主视频.
    const r1 = addClipToProject(p0, {
      kind: "image",
      name: "Overlay 1",
      path: "o1.png",
      start: 1,
      duration: 4,
      overlayIfOccupied: true,
    });
    expect(r1.isOverlayLayer).toBe(true);
    expect(r1.clip.trackId).not.toBe(baseClip.trackId);

    // Track order must place 视频 2 ABOVE 主视频 (smaller index -> higher paint rank).
    const overlayTrackIdx = r1.project.tracks.findIndex((t) => t.id === r1.clip.trackId);
    const baseTrackIdx = r1.project.tracks.findIndex((t) => t.id === baseClip.trackId);
    expect(overlayTrackIdx).toBeGreaterThanOrEqual(0);
    expect(overlayTrackIdx).toBeLessThan(baseTrackIdx);

    // getActiveClipsAtTime paints bottom-to-top -> baseClip first, overlay clip ON TOP last.
    const activeAt2 = getActiveClipsAtTime(r1.project, 2);
    expect(activeAt2.map((c) => c.id)).toEqual([baseClip.id, r1.clip.id]);

    // Dropping a third visual overlapping t=2 stacks 视频 3 ABOVE 视频 2.
    const r2 = addClipToProject(r1.project, {
      kind: "image",
      name: "Overlay 2",
      path: "o2.png",
      start: 2,
      duration: 3,
      overlayIfOccupied: true,
    });
    expect(r2.isOverlayLayer).toBe(true);
    const activeAt25 = getActiveClipsAtTime(r2.project, 2.5);
    expect(activeAt25.map((c) => c.id)).toEqual([baseClip.id, r1.clip.id, r2.clip.id]);

    // Sequential append (insertAtEnd) still targets the base 主视频 track, NOT the upper overlay.
    const appended = addClipToProject(r2.project, {
      kind: "video",
      name: "Next Shot",
      path: "next.mp4",
      start: 0,
      duration: 4,
      insertAtEnd: true,
    });
    expect(appended.clip.trackId).toBe(baseClip.trackId);
    expect(appended.clip.start).toBe(6);
  });

  it("maps higher canvas track indices above lower tracks and preserves studio-added clips on manifest reconcile", () => {
    const manifest: LoomTimelineManifest = {
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: "clip-zorder",
      title: "ZOrder",
      width: 1280,
      height: 720,
      clips: [
        {
          id: "base",
          kind: "video",
          name: "Base",
          path: "base.mp4",
          mimeType: "video/mp4",
          start: 0,
          sourceIn: 0,
          duration: 5,
          track: 0,
        },
        {
          id: "pip",
          kind: "image",
          name: "PiP",
          path: "pip.png",
          mimeType: "image/png",
          start: 1,
          sourceIn: 0,
          duration: 3,
          track: 1,
        },
      ],
    };

    const project = createProjectFromManifest(
      "p-z",
      manifest,
      computeTimelineFingerprint(manifest),
    );
    const activeAt2 = getActiveClipsAtTime(project, 2);
    expect(activeAt2.map((c) => c.id)).toEqual(["base", "pip"]);

    // Add a studio-only B-roll clip and verify reconciling a modified manifest keeps it intact.
    const withStudioClip = addClipToProject(project, {
      kind: "audio",
      name: "Studio BGM",
      path: "bgm.mp3",
      start: 0,
      duration: 5,
    }).project;
    const updatedManifest: LoomTimelineManifest = {
      ...manifest,
      clips: [
        ...manifest.clips,
        {
          id: "base-2",
          kind: "video",
          name: "Base 2",
          path: "base2.mp4",
          mimeType: "video/mp4",
          start: 5,
          sourceIn: 0,
          duration: 4,
          track: 0,
        },
      ],
    };
    const reconciled = reconcileProjectWithManifest(
      withStudioClip,
      updatedManifest,
      computeTimelineFingerprint(updatedManifest),
    );
    expect(reconciled.clips.some((c) => c.path === "bgm.mp3" && c.kind === "audio")).toBe(true);
    expect(reconciled.clips.some((c) => c.id === "base-2")).toBe(true);
  });

  it("clearCrossfadeWithPrevious clears both transition sides and restores abutting start", () => {
    const p0 = createSingleVideoProject("p-cf", "Base", "a.mp4", {
      duration: 4,
      width: 1280,
      height: 720,
      mimeType: "video/mp4",
    });
    const added = addClipToProject(p0, {
      kind: "video",
      name: "Second",
      path: "b.mp4",
      start: 4,
      duration: 4,
    });
    const crossed = crossfadeWithPrevious(added.project, added.clip.id);
    const prevCrossed = crossed.clips.find((c) => c.id === p0.clips[0]!.id)!;
    const nextCrossed = crossed.clips.find((c) => c.id === added.clip.id)!;
    expect(prevCrossed.transitionOut).toBe("dissolve");
    expect(nextCrossed.transitionIn).toBe("dissolve");
    expect(nextCrossed.start).toBeLessThan(4);

    const cleared = clearCrossfadeWithPrevious(crossed, added.clip.id);
    const prevCleared = cleared.clips.find((c) => c.id === p0.clips[0]!.id)!;
    const nextCleared = cleared.clips.find((c) => c.id === added.clip.id)!;
    expect(prevCleared.transitionOut).toBe("none");
    expect(prevCleared.transitionOutDuration).toBe(0);
    expect(nextCleared.transitionIn).toBe("none");
    expect(nextCleared.transitionInDuration).toBe(0);
    expect(nextCleared.start).toBe(4);
  });
});
