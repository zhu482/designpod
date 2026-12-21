import { describe, expect, it } from "vitest";
import type { StoryboardAsset } from "./storyboard-assets.js";
import { storyboardAssetId } from "./storyboard-assets.js";
import {
  createEmptyVideoStorylineProject,
  fromStoryboardAsset,
  normalizeVideoProjectAssetKind,
  normalizeVideoShotEngine,
  toStoryboardAsset,
  videoProjectAssetId,
} from "./video-storyline.js";
import {
  parseVideoStorylineProject,
  toClipEditorTimeline,
  toLegacyStoryboardPlan,
} from "./video-storyline-io.js";
import {
  addStorylineSegment,
  beatIntervalSec,
  deleteStorylineSegment,
  fillGapWithBridgeVideo,
  generateBeatGridMarkers,
  projectDurationSec,
  promoteSegmentToVideo,
  refineSegmentStill,
  removeProjectAsset,
  reorderStorylineSegment,
  resizeStorylineSegment,
  resolveSegmentAtTime,
  segmentStartSec,
  setProjectMusic,
  setSegmentAssetLink,
  snapDurationToBeat,
  splitStorylineSegment,
  switchSegmentVersion,
  updateSegmentStory,
  upsertProjectAsset,
} from "./video-storyline-ops.js";

describe("video-storyline unified contract & operations", () => {
  it("generalizes project assets while keeping 1:1 identity parity with legacy character/scene assets", () => {
    expect(videoProjectAssetId("character", "  主角A ")).toBe(
      storyboardAssetId("character", "  主角A "),
    );
    expect(videoProjectAssetId("scene", "影棚")).toBe(storyboardAssetId("scene", "影棚"));
    expect(videoProjectAssetId("webpage", "降噪控制台")).toBe(
      "webpage:%E9%99%8D%E5%99%AA%E6%8E%A7%E5%88%B6%E5%8F%B0",
    );

    expect(normalizeVideoProjectAssetKind("产品")).toBe("subject");
    expect(normalizeVideoProjectAssetKind("html")).toBe("webpage");
    expect(normalizeVideoProjectAssetKind("3D")).toBe("model3d");
    expect(normalizeVideoProjectAssetKind("配乐")).toBe("audio");
    expect(normalizeVideoProjectAssetKind("人物")).toBe("character");
    expect(normalizeVideoProjectAssetKind("场景")).toBe("scene");

    expect(normalizeVideoShotEngine("html")).toBe("remotion");
    expect(normalizeVideoShotEngine("threejs")).toBe("code");
    expect(normalizeVideoShotEngine("3d")).toBe("blender");
    expect(normalizeVideoShotEngine("unknown")).toBe("ai_video");

    const legacyChar: StoryboardAsset = {
      id: "character:hero",
      kind: "character",
      name: "主角",
      description: "黑衣极简风",
      revision: 2,
      activeVariantId: "v1",
      variants: [{ id: "v1", name: "默认", description: "正面", referencePath: "assets/hero.png" }],
    };
    const upgraded = fromStoryboardAsset(legacyChar);
    expect(upgraded.sourcePath).toBe("assets/hero.png");
    expect(toStoryboardAsset(upgraded)).toEqual(legacyChar);
    expect(
      toStoryboardAsset({
        id: "webpage:ui",
        kind: "webpage",
        name: "降噪界面",
        description: "HTML 卡",
        revision: 1,
      }),
    ).toBeNull();
  });

  it("upgrades legacy v1 StoryboardPlan losslessly and round-trips back to v1", () => {
    const legacyPlan = {
      version: 1,
      aspectRatio: "9:16",
      visualStyle: "极简雾感影棚",
      assets: [
        {
          id: "character:alice",
          kind: "character" as const,
          name: "Alice",
          description: "女设计师",
          revision: 1,
          variants: [{ id: "default", name: "默认", description: "", referencePath: "a.png" }],
        },
        {
          id: "scene:studio",
          kind: "scene" as const,
          name: "Studio",
          description: "纯白影棚",
          revision: 1,
          variants: [{ id: "default", name: "默认", description: "", referencePath: "s.png" }],
        },
      ],
      shots: [
        {
          id: "shot-1",
          description: "开场光束扫过机身",
          shotSize: "特写",
          cameraMovement: "推进",
          durationSec: 3.5,
          dialogue: "安静，从此刻开始",
          selectedImagePath: "outputs/images/s1.png",
          characters: [{ assetId: "character:alice" }],
          scene: { assetId: "scene:studio" },
        },
        {
          id: "shot-2",
          description: "产品悬浮特写",
          durationSec: 4,
          dialogue: "",
          videoPath: "outputs/videos/s2.mp4",
        },
      ],
    };

    const project = parseVideoStorylineProject(legacyPlan, { id: "proj-1", title: "新品片" });
    expect(project).not.toBeNull();
    expect(project!.version).toBe(2);
    expect(project!.aspectRatio).toBe("9:16");
    expect(project!.width).toBe(1080);
    expect(project!.height).toBe(1920);
    expect(project!.segments).toHaveLength(2);
    expect(project!.segments[0]!.state).toBe("still");
    expect(project!.segments[0]!.stillPath).toBe("outputs/images/s1.png");
    expect(project!.segments[0]!.assetRefs).toEqual([
      { assetId: "character:alice" },
      { assetId: "scene:studio" },
    ]);
    expect(project!.segments[1]!.state).toBe("video");
    expect(project!.segments[1]!.videoPath).toBe("outputs/videos/s2.mp4");

    const projectedBack = toLegacyStoryboardPlan(project!);
    expect(projectedBack.version).toBe(1);
    expect(projectedBack.assets).toHaveLength(2);
    expect(projectedBack.shots).toHaveLength(2);
    expect(projectedBack.shots[0]!.characters).toEqual([{ assetId: "character:alice" }]);
    expect(projectedBack.shots[0]!.scene).toEqual({ assetId: "scene:studio" });
    expect(projectedBack.shots[0]!.selectedImagePath).toBe("outputs/images/s1.png");
  });

  it("handles in-place still->video promotion, non-destructive split, gap leave & bridge-fill, and version rollback", () => {
    let project = createEmptyVideoStorylineProject({ id: "p1", title: "Aura Pro" });
    const added1 = addStorylineSegment(project, {
      id: "seg-1",
      story: "开场静帧",
      durationSec: 3,
      stillPath: "outputs/images/s1.png",
    });
    project = added1.project;
    const added2 = addStorylineSegment(project, {
      id: "seg-2",
      story: "主体旋转",
      durationSec: 4,
      engine: "blender",
      stillPath: "outputs/images/s2.png",
    });
    project = added2.project;

    // Still refine increments version without changing state to video
    project = refineSegmentStill(project, "seg-1", {
      stillPath: "outputs/images/s1-v2.png",
      note: "右移留白",
    });
    expect(project.segments[0]!.state).toBe("still");
    expect(project.segments[0]!.activeVersion).toBe(2);
    expect(project.segments[0]!.versions).toHaveLength(2);

    // Promote seg-2 in-place to video (sourceDuration = 5s)
    project = promoteSegmentToVideo(project, "seg-2", {
      videoPath: "outputs/videos/s2.mp4",
      sourceDuration: 5,
      durationSec: 4,
      note: "Blender 360°",
    });
    expect(project.segments[1]!.state).toBe("video");
    expect(project.segments[1]!.videoPath).toBe("outputs/videos/s2.mp4");
    expect(projectDurationSec(project)).toBe(7);

    // Non-destructive split inside seg-2 at t = 5.2s (local 2.2s inside seg-2)
    project = updateSegmentStory(project, "seg-2", { playbackRate: 1.5 });
    const split = splitStorylineSegment(project, 5.2, { leftId: "seg-2a", rightId: "seg-2b" });
    expect(split.ok).toBe(true);
    if (!split.ok) return;
    project = split.project;
    expect(project.segments).toHaveLength(3);
    expect(split.leftSegment.code).toBe("02-A");
    expect(split.leftSegment.durationSec).toBe(2.2);
    expect(split.leftSegment.sourceIn).toBe(0);
    expect(split.rightSegment.code).toBe("02-B");
    expect(split.rightSegment.durationSec).toBe(1.8);
    // Exact non-destructive sourceIn accounting for playbackRate 1.5: 2.2 * 1.5 = 3.3s
    expect(split.rightSegment.sourceIn).toBe(3.3);
    expect(split.rightSegment.parentSegmentId).toBe("seg-2");

    // Delete right half leaving a bridgeable gap
    const del = deleteStorylineSegment(project, "seg-2b", "leave_gap", { gapId: "gap-1" });
    project = del.project;
    expect(del.gapSegment?.state).toBe("gap");
    expect(del.gapSegment?.bridgeContext?.prevSegmentId).toBe("seg-2a");
    expect(projectDurationSec(project)).toBe(7);

    // Splitting a gap must be rejected cleanly
    expect(splitStorylineSegment(project, 6.0)).toEqual({ ok: false, reason: "gap" });

    // Bridge-fill gap back into video in-place
    project = fillGapWithBridgeVideo(project, "gap-1", {
      videoPath: "outputs/videos/bridge.mp4",
      story: "平滑衔接下一幕",
      sourceDuration: 2,
    });
    expect(project.segments[2]!.state).toBe("video");
    expect(project.segments[2]!.videoPath).toBe("outputs/videos/bridge.mp4");
    expect(project.segments[2]!.bridgeContext).toBeUndefined();

    // Promote seg-1 to video, then roll back to v1 still inside the slot
    project = promoteSegmentToVideo(project, "seg-1", {
      videoPath: "outputs/videos/s1.mp4",
      sourceDuration: 4,
    });
    expect(project.segments[0]!.state).toBe("video");
    project = switchSegmentVersion(project, "seg-1", 1);
    expect(project.segments[0]!.state).toBe("still");
    expect(project.segments[0]!.stillPath).toBe("outputs/images/s1.png");
    expect(project.segments[0]!.videoPath).toBeUndefined();
  });

  it("supports BPM beat snapping, reorder, source-duration resize guard, asset binding, and ClipEditorTimeline export", () => {
    let project = createEmptyVideoStorylineProject({ id: "p2", title: "Beat Demo" });
    project = setProjectMusic(project, {
      id: "bgm-1",
      name: "Pulse",
      path: "assets/bgm.wav",
      mimeType: "audio/wav",
      bpm: 120, // 0.5s exact beat
      offsetSec: 0.5,
      volume: 0.85,
      muted: false,
      fadeIn: 0.2,
      fadeOut: 0.4,
    });

    expect(beatIntervalSec(120)).toBe(0.5);
    expect(snapDurationToBeat(2.38, 120, true)).toBe(2.5);
    expect(snapDurationToBeat(2.38, 120, false)).toBe(2.38);
    expect(generateBeatGridMarkers(2.0, 120)).toHaveLength(5);

    project = addStorylineSegment(project, {
      id: "a",
      durationSec: 2,
      stillPath: "assets/a.png",
    }).project;
    project = addStorylineSegment(project, {
      id: "b",
      durationSec: 2,
      stillPath: "assets/b.png",
    }).project;
    project = promoteSegmentToVideo(project, "b", {
      videoPath: "assets/b.mp4",
      sourceDuration: 2.5,
      durationSec: 2,
    });

    // Resize video beyond sourceDuration clamps safely to 2.5s
    project = resizeStorylineSegment(project, "b", 5.0);
    expect(project.segments[1]!.durationSec).toBe(2.5);

    // Reorder b before a
    project = reorderStorylineSegment(project, "b", "a");
    expect(project.segments.map((s) => s.id)).toEqual(["b", "a"]);
    expect(segmentStartSec(project, "a")).toBe(2.5);
    expect(resolveSegmentAtTime(project, 3.0)?.segment.id).toBe("a");

    // Asset CRUD + cascading unlink on remove
    project = upsertProjectAsset(project, {
      id: "webpage:console",
      kind: "webpage",
      name: "降噪控制台",
      description: "HTML",
      revision: 1,
      sourcePath: "outputs/pages/console.html",
    });
    project = setSegmentAssetLink(project, "a", { assetId: "webpage:console" }, true);
    expect(project.segments[1]!.assetRefs).toEqual([{ assetId: "webpage:console" }]);
    project = removeProjectAsset(project, "webpage:console");
    expect(project.segments[1]!.assetRefs).toEqual([]);

    // Project to ClipEditorTimeline for FFmpeg export
    const timeline = toClipEditorTimeline(project);
    expect(timeline.width).toBe(1920);
    expect(timeline.height).toBe(1080);
    expect(timeline.clips).toHaveLength(3); // video b, image a, audio bgm-1
    expect(timeline.clips[0]!.kind).toBe("video");
    expect(timeline.clips[0]!.start).toBe(0);
    expect(timeline.clips[1]!.kind).toBe("image");
    expect(timeline.clips[1]!.start).toBe(2.5);
    expect(timeline.clips[2]!.kind).toBe("audio");
    expect(timeline.clips[2]!.duration).toBe(4.5);
    expect(timeline.clips[2]!.sourceIn).toBe(0.5);
  });

  it("rejects malformed payloads safely when parsing", () => {
    expect(parseVideoStorylineProject(null)).toBeNull();
    expect(parseVideoStorylineProject("not-an-object")).toBeNull();
    expect(parseVideoStorylineProject({})).toBeNull();
  });
});
