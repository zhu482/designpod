import { createEmptyVideoStorylineProject } from "@designpod/canvas-contracts";
import { describe, expect, it } from "vitest";
import { parseStoryboardDetailView } from "../../panels/StoryboardDetailWorkspace";
import {
  createStorylineHistory,
  parseInitialStoryline,
  parseStorylineDocument,
  pushStorylineHistory,
  redoStorylineHistory,
  serializeStorylineDocument,
  storylineToLoomVideoProject,
  undoStorylineHistory,
} from "./storyline-bridge";

describe("storyline-bridge", () => {
  it("parses native v2 VideoStorylineProject and auto-upgrades legacy v1 StoryboardPlan", () => {
    const v1Json = JSON.stringify({
      aspectRatio: "16:9",
      visualStyle: "Ethereal mist studio lighting",
      assets: [{ id: "a1", kind: "character", name: "Host", description: "Calm narrator" }],
      shots: [
        {
          id: "s1",
          description: "Opening matte hardware sweep",
          durationSec: 3.5,
          dialogue: "Silence begins here.",
          cameraMovement: "Slow push in",
        },
      ],
    });

    const upgraded = parseInitialStoryline(v1Json, { id: "proj-1", title: "Demo" });
    expect(upgraded).not.toBeNull();
    expect(upgraded?.version).toBe(2);
    expect(upgraded?.segments).toHaveLength(1);
    expect(upgraded?.segments[0]?.story).toBe("Opening matte hardware sweep");
    expect(upgraded?.segments[0]?.subtitle).toBe("Silence begins here.");
    expect(upgraded?.segments[0]?.durationSec).toBe(3.5);

    const v2Json = JSON.stringify(upgraded);
    const reparsed = parseInitialStoryline(v2Json, { id: "proj-1", title: "Demo" });
    expect(reparsed).toEqual(upgraded);

    expect(parseInitialStoryline("{not-json", { id: "proj-1", title: "Demo" })).toBeNull();
  });

  it("projects mixed still, video, gap, subtitle, and music tracks into LoomVideoProject", () => {
    const base = createEmptyVideoStorylineProject({ id: "sl-1", title: "Aura Pro" });
    const project = {
      ...base,
      music: {
        id: "bgm-1",
        name: "Minimal Pulse",
        path: "outputs/audio/bgm.mp3",
        mimeType: "audio/mpeg",
        bpm: 128,
        offsetSec: 1.5,
        volume: 0.7,
        muted: false,
        fadeIn: 0.5,
        fadeOut: 1.0,
      },
      segments: [
        {
          id: "seg-1",
          code: "01",
          beatLabel: "开场",
          state: "still" as const,
          durationSec: 2.5,
          story: "Matte black silhouette",
          subtitle: "安静，从这一秒开始",
          nextFlow: "拉近特写",
          engine: "ai_video" as const,
          stillPath: "outputs/images/01.png",
          assetRefs: [],
          sourceIn: 0,
          playbackRate: 1,
          volume: 1,
          muted: false,
          activeVersion: 1,
          versions: [],
        },
        {
          id: "gap-1",
          code: "空档",
          beatLabel: "待补齐",
          state: "gap" as const,
          durationSec: 1.5,
          story: "",
          subtitle: "should be ignored on gap",
          nextFlow: "",
          engine: "ai_video" as const,
          assetRefs: [],
          sourceIn: 0,
          playbackRate: 1,
          volume: 1,
          muted: false,
          activeVersion: 0,
          versions: [],
        },
        {
          id: "seg-2",
          code: "02-B",
          beatLabel: "特写",
          state: "video" as const,
          durationSec: 3.0,
          story: "360 orbit closeup",
          subtitle: "",
          nextFlow: "",
          engine: "ai_video" as const,
          videoPath: "outputs/videos/02.mp4",
          stillPath: "outputs/images/02.png",
          assetRefs: [],
          sourceIn: 1.25,
          sourceDuration: 6.0,
          playbackRate: 1.5,
          volume: 0.8,
          muted: false,
          activeVersion: 2,
          versions: [],
        },
      ],
    };

    const videoProject = storylineToLoomVideoProject(project);
    expect(videoProject.version).toBe(2);
    expect(videoProject.tracks.map((t) => t.kind)).toEqual(["text", "video", "audio"]);

    const visualClips = videoProject.clips.filter((c) => c.trackId === "track-video-1");
    expect(visualClips).toHaveLength(2);
    expect(visualClips[0]).toMatchObject({
      id: "seg-1",
      kind: "image",
      start: 0,
      duration: 2.5,
      path: "outputs/images/01.png",
    });
    // Gap of 1.5s shifts seg-2 start to 2.5 + 1.5 = 4.0s
    expect(visualClips[1]).toMatchObject({
      id: "seg-2",
      kind: "video",
      start: 4.0,
      sourceIn: 1.25,
      duration: 3.0,
      playbackRate: 1.5,
      path: "outputs/videos/02.mp4",
    });

    const textClips = videoProject.clips.filter((c) => c.trackId === "track-text-1");
    expect(textClips).toHaveLength(1);
    expect(textClips[0]).toMatchObject({
      id: "sub-seg-1",
      start: 0,
      duration: 2.5,
    });
    expect(textClips[0]?.textStyle?.text).toBe("安静，从这一秒开始");
    expect(textClips[0]?.transform.y).toBe(38);

    const audioClips = videoProject.clips.filter((c) => c.trackId === "track-audio-1");
    expect(audioClips).toHaveLength(1);
    expect(audioClips[0]).toMatchObject({
      id: "bgm-1",
      kind: "audio",
      start: 0,
      sourceIn: 1.5,
      duration: 7.0,
      loop: true,
    });
  });

  it("coalesces repeated updates on the same coalesceKey and supports undo/redo", () => {
    const p0 = createEmptyVideoStorylineProject({ id: "h-1", title: "v0" });
    const p1 = { ...p0, title: "v1" };
    const p2 = { ...p0, title: "v2" };
    const p3 = { ...p0, title: "v3" };

    let h = createStorylineHistory(p0);
    h = pushStorylineHistory(h, p1, "resize-1");
    h = pushStorylineHistory(h, p2, "resize-1");
    expect(h.past).toHaveLength(1);
    expect(h.present.title).toBe("v2");

    h = pushStorylineHistory(h, p3);
    expect(h.past).toHaveLength(2);
    expect(h.present.title).toBe("v3");

    h = undoStorylineHistory(h);
    expect(h.present.title).toBe("v2");
    h = undoStorylineHistory(h);
    expect(h.present.title).toBe("v0");
    h = redoStorylineHistory(h);
    expect(h.present.title).toBe("v2");
  });

  it("keeps parseStoryboardDetailView compatible with v2 VideoStorylineProject", () => {
    const p = createEmptyVideoStorylineProject({ id: "compat-1", title: "Compat" });
    p.segments.push({
      id: "s1",
      code: "01",
      beatLabel: "开场",
      state: "still",
      durationSec: 4,
      story: "A calm product reveal",
      subtitle: "Hello world",
      nextFlow: "Cut to macro",
      engine: "ai_video",
      assetRefs: [],
      sourceIn: 0,
      playbackRate: 1,
      volume: 1,
      muted: false,
      activeVersion: 1,
      versions: [],
    });
    const view = parseStoryboardDetailView(JSON.stringify(p));
    expect(view).not.toBeNull();
    expect(view?.shots).toHaveLength(1);
    expect(view?.shots[0]?.description).toBe("A calm product reveal");
    expect(view?.shots[0]?.dialogue).toBe("Hello world");
    expect(view?.totalSeconds).toBe(4);
  });

  it("parses LoomTimelineManifest (.timeline.json), round-trips dual envelope, and reconciles new canvas clips", () => {
    const manifestJson = JSON.stringify({
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: "clip-node-42",
      title: "发布会剪辑",
      width: 1920,
      height: 1080,
      autoAction: "export",
      clips: [
        {
          id: "c1",
          kind: "image",
          name: "开场静帧",
          path: "outputs/images/01.png",
          mimeType: "image/png",
          start: 0,
          sourceIn: 0,
          duration: 2.5,
        },
        {
          id: "c2",
          kind: "video",
          name: "产品特写",
          path: "outputs/videos/02.mp4",
          mimeType: "video/mp4",
          start: 4.0,
          sourceIn: 1.0,
          duration: 3.0,
          sourceDuration: 6.0,
          playbackRate: 1.25,
        },
        {
          id: "bgm",
          kind: "audio",
          name: "Pulse BGM",
          path: "outputs/audio/pulse.mp3",
          mimeType: "audio/mpeg",
          start: 0,
          sourceIn: 0.5,
          duration: 7.0,
          volume: 0.65,
        },
      ],
    });

    const parsed = parseStorylineDocument(manifestJson, { id: "tl-1", title: "Fallback" });
    expect(parsed).not.toBeNull();
    expect(parsed?.sourceKind).toBe("timeline_manifest");
    expect(parsed?.sourceNodeId).toBe("clip-node-42");
    expect(parsed?.autoAction).toBe("export");
    expect(parsed?.project.segments).toHaveLength(3);
    expect(parsed?.project.segments[0]).toMatchObject({
      state: "still",
      stillPath: "outputs/images/01.png",
      durationSec: 2.5,
    });
    expect(parsed?.project.segments[1]).toMatchObject({
      state: "gap",
      durationSec: 1.5,
    });
    expect(parsed?.project.segments[2]).toMatchObject({
      state: "video",
      videoPath: "outputs/videos/02.mp4",
      sourceIn: 1.0,
      playbackRate: 1.25,
    });
    expect(parsed?.project.music?.path).toBe("outputs/audio/pulse.mp3");

    // Edit storyline prose & serialize back to .timeline.json envelope
    const edited = {
      ...parsed!.project,
      segments: parsed!.project.segments.map((seg, i) =>
        i === 0 ? { ...seg, story: "哑光机身慢推入画", subtitle: "安静开始" } : seg,
      ),
    };
    const serialized = serializeStorylineDocument(edited, {
      filePath: ".loom/video-edits/timeline-clip-node-42.timeline.json",
      sourceKind: "timeline_manifest",
      sourceNodeId: "clip-node-42",
    });
    const envelope = JSON.parse(serialized) as {
      kind: string;
      nodeId: string;
      clips: Array<{ id: string; path: string }>;
      storyline: { version: number; segments: Array<{ story: string }> };
    };
    expect(envelope.kind).toBe("loom-timeline-manifest");
    expect(envelope.nodeId).toBe("clip-node-42");
    expect(envelope.clips.length).toBe(3);
    expect(envelope.storyline.version).toBe(2);
    expect(envelope.storyline.segments[0]?.story).toBe("哑光机身慢推入画");

    // Re-opening after canvas appends a brand-new clip reconciles without dropping storyline edits
    const withNewCanvasClip = JSON.stringify({
      ...envelope,
      clips: [
        ...envelope.clips,
        {
          id: "c3",
          kind: "video",
          name: "尾声定版",
          path: "outputs/videos/03.mp4",
          mimeType: "video/mp4",
          start: 7.0,
          sourceIn: 0,
          duration: 2.0,
        },
      ],
    });
    const reconciled = parseStorylineDocument(withNewCanvasClip, { id: "tl-1", title: "Fallback" });
    expect(reconciled?.project.segments).toHaveLength(4);
    expect(reconciled?.project.segments[0]?.story).toBe("哑光机身慢推入画");
    expect(reconciled?.project.segments[3]?.videoPath).toBe("outputs/videos/03.mp4");
  });

  it("hot-swaps visual segments and music in place by sourceNodeId/sourceMemberId while preserving storyline notes and BPM", () => {
    const base = createEmptyVideoStorylineProject({ id: "sync-1", title: "活水时间轴" });
    const saved = {
      ...base,
      music: {
        id: "bgm-1",
        name: "Pulse v1",
        path: "outputs/audio/pulse-v1.mp3",
        mimeType: "audio/mpeg",
        sourceNodeId: "audio-node-1",
        bpm: 128,
        offsetSec: 0,
        volume: 0.65,
        muted: false,
        fadeIn: 0.4,
        fadeOut: 0.8,
      },
      segments: [
        {
          id: "seg-1",
          code: "01",
          beatLabel: "开场静帧",
          state: "still" as const,
          durationSec: 3.5,
          story: "清晨阳光穿过百叶窗",
          subtitle: "每一帧都从光线开始",
          nextFlow: "切到硬件特写",
          engine: "ai_video" as const,
          stillPath: "outputs/images/shot1-v1.png",
          sourceNodeId: "group-1",
          sourceMemberId: "img-1",
          assetRefs: [],
          sourceIn: 0,
          playbackRate: 1,
          volume: 1,
          muted: false,
          activeVersion: 1,
          versions: [
            {
              version: 1,
              state: "still" as const,
              engine: "ai_video" as const,
              note: "v1 · 初始",
              createdAt: "2026-12-20T00:00:00.000Z",
              stillPath: "outputs/images/shot1-v1.png",
            },
          ],
        },
      ],
    };

    const manifestJson = JSON.stringify({
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: "clip-99",
      title: "活水时间轴",
      width: 1920,
      height: 1080,
      clips: [
        {
          id: "canvas-clip-1",
          kind: "image",
          name: "开场静帧 v2",
          path: "outputs/images/shot1-v2.png",
          mimeType: "image/png",
          sourceNodeId: "group-1",
          sourceMemberId: "img-1",
          start: 0,
          sourceIn: 0,
          duration: 3.5,
        },
        {
          id: "canvas-bgm-1",
          kind: "audio",
          name: "Pulse v2",
          path: "outputs/audio/pulse-v2.mp3",
          mimeType: "audio/mpeg",
          sourceNodeId: "audio-node-1",
          start: 0,
          sourceIn: 0,
          duration: 3.5,
        },
      ],
      storyline: saved,
    });

    const parsed = parseStorylineDocument(manifestJson, { id: "sync-1", title: "Fallback" });
    expect(parsed?.project.segments).toHaveLength(1);
    expect(parsed?.project.segments[0]).toMatchObject({
      id: "seg-1",
      stillPath: "outputs/images/shot1-v2.png",
      story: "清晨阳光穿过百叶窗",
      subtitle: "每一帧都从光线开始",
      nextFlow: "切到硬件特写",
      durationSec: 3.5,
      activeVersion: 2,
    });
    expect(parsed?.project.segments[0]?.versions).toHaveLength(2);
    expect(parsed?.project.music).toMatchObject({
      path: "outputs/audio/pulse-v2.mp3",
      bpm: 128,
      volume: 0.65,
      fadeIn: 0.4,
      fadeOut: 0.8,
    });
  });

  it("upgrades a still segment in place when a derived video card arrives via derivedFromNodeIds and preserves scriptNodeId", () => {
    const saved = {
      version: 2 as const,
      id: "lineage-1",
      title: "发布片",
      aspectRatio: "16:9" as const,
      width: 1280,
      height: 720,
      fps: 30 as const,
      visualStyle: "",
      beatSnapEnabled: true,
      scriptNodeId: "script-node-1",
      assets: [],
      segments: [
        {
          id: "seg-03",
          code: "01",
          beatLabel: "声场粒子",
          state: "still" as const,
          durationSec: 3.0,
          story: "140 颗噪点粒子向中心收敛",
          subtitle: "杂音退场，细节浮现",
          nextFlow: "叠化切换品牌定版",
          engine: "ai_video" as const,
          stillPath: "outputs/demo-aura/shot-03-still.png",
          sourceNodeId: "img-shot-03",
          assetRefs: [],
          sourceIn: 0,
          playbackRate: 1,
          volume: 1,
          muted: false,
          activeVersion: 1,
          versions: [
            {
              version: 1,
              state: "still" as const,
              engine: "ai_video" as const,
              note: "v1 · 分镜静帧",
              createdAt: "2026-12-21T00:00:00.000Z",
              stillPath: "outputs/demo-aura/shot-03-still.png",
            },
          ],
        },
      ],
    };

    const manifestJson = JSON.stringify({
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: "clip-1",
      title: "发布片",
      width: 1280,
      height: 720,
      scriptNodeId: "script-node-1",
      clips: [
        {
          id: "clip-video-03",
          kind: "video",
          name: "03 声场粒子成片",
          path: "outputs/demo-aura/shot-03.mp4",
          mimeType: "video/mp4",
          sourceNodeId: "vid-shot-03",
          derivedFromNodeIds: ["img-shot-03"],
          start: 0,
          sourceIn: 0,
          duration: 3.0,
        },
      ],
      storyline: saved,
    });

    const parsed = parseStorylineDocument(manifestJson, { id: "lineage-1", title: "Fallback" });
    expect(parsed?.project.scriptNodeId).toBe("script-node-1");
    expect(parsed?.project.segments).toHaveLength(1);
    expect(parsed?.project.segments[0]).toMatchObject({
      id: "seg-03",
      state: "video",
      sourceNodeId: "vid-shot-03",
      videoPath: "outputs/demo-aura/shot-03.mp4",
      story: "140 颗噪点粒子向中心收敛",
      subtitle: "杂音退场，细节浮现",
      nextFlow: "叠化切换品牌定版",
      activeVersion: 2,
    });
    expect(parsed?.project.segments[0]?.versions).toHaveLength(2);
    expect(parsed?.project.segments[0]?.versions[1]?.note).toContain("静帧升级成片");

    const serialized = JSON.parse(
      serializeStorylineDocument(parsed!.project, {
        filePath: ".loom/video-edits/timeline-clip-1.timeline.json",
        sourceKind: "timeline_manifest",
        sourceNodeId: "clip-1",
      }),
    ) as { scriptNodeId?: string; storyline?: { scriptNodeId?: string } };
    expect(serialized.scriptNodeId).toBe("script-node-1");
    expect(serialized.storyline?.scriptNodeId).toBe("script-node-1");
  });
});
