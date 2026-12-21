import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  addStorylineSegment,
  createEmptyVideoStorylineProject,
  deleteStorylineSegment,
  promoteSegmentToVideo,
  setProjectMusic,
  splitStorylineSegment,
} from "@designpod/canvas-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { applyQueuedOp, LoomCanvasStore } from "../canvas-store.js";
import { LoomVideoExportManager } from "../video-export.js";
import { resolveFfmpegBinary } from "../web-design/video-hydrator.js";
import { buildVideoExportInputFromStoryline, readNodeVideoStoryline } from "./storyline-store.js";

const execFileAsync = promisify(execFile);

describe("video storyline persistence and real FFmpeg export bridge", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("persists upsert-video-storyline through canvas-store while keeping legacy storyboard projection synced", () => {
    let project = createEmptyVideoStorylineProject({
      id: "dir-1",
      title: "Aura Pro 发布片",
      aspectRatio: "16:9",
    });
    project = addStorylineSegment(project, {
      id: "seg-1",
      beatLabel: "开场",
      story: "暗调光束扫过机身",
      durationSec: 3,
      stillPath: "outputs/images/s1.png",
    }).project;

    const initialState = {
      workbenchBasicNodes: [],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [],
    };
    const next = applyQueuedOp(
      initialState,
      {
        type: "upsert-video-storyline",
        id: "dir-1",
        storyline: JSON.parse(JSON.stringify(project)),
      },
      "zh-CN",
    );
    expect(next).not.toBeNull();
    const nodes = (next?.workbenchBasicNodes as Array<Record<string, unknown>>) ?? [];
    expect(nodes).toHaveLength(1);
    const node = nodes[0]!;
    expect(node.id).toBe("dir-1");
    expect(node.kind).toBe("storyboard");

    const restored = readNodeVideoStoryline(node as never);
    expect(restored?.version).toBe(2);
    expect(restored?.title).toBe("Aura Pro 发布片");
    expect(restored?.segments[0]?.story).toBe("暗调光束扫过机身");
    expect((node.storyboard as { shots?: unknown[] })?.shots).toHaveLength(1);

    // Rejects malformed storyline op cleanly without corrupting state
    expect(
      applyQueuedOp(next!, {
        type: "upsert-video-storyline",
        id: "dir-1",
        storyline: { bad: true },
      }),
    ).toBeNull();
  });

  it("auto-upgrades legacy v1 storyboard node via readNodeVideoStoryline without mutating disk state", () => {
    const legacyNode = {
      id: "sb-legacy",
      kind: "storyboard",
      title: "老短剧脚本",
      storyboard: {
        version: 1,
        aspectRatio: "9:16",
        visualStyle: "电影胶片",
        assets: [],
        shots: [
          {
            id: "s1",
            description: "雨夜街头回头",
            durationSec: 4,
            dialogue: "你终于来了",
            characters: [{ assetId: "storyboard-asset:sb-legacy:character%3Ahero" }],
          },
        ],
      },
    };
    const globalAssets = [
      {
        id: "storyboard-asset:sb-legacy:character%3Ahero",
        ownerStoryboardId: "sb-legacy",
        kind: "character",
        name: "Hero",
        description: "风衣主角",
        revision: 1,
        variants: [{ id: "default", name: "默认", description: "", referencePath: "hero.png" }],
      },
      {
        id: "storyboard-asset:other-card:character%3Astranger",
        ownerStoryboardId: "other-card",
        kind: "character",
        name: "Stranger",
        description: "不相关卡片角色",
        revision: 1,
        variants: [{ id: "default", name: "默认", description: "" }],
      },
    ];

    const upgraded = readNodeVideoStoryline(legacyNode as never, globalAssets as never);
    expect(upgraded?.version).toBe(2);
    expect(upgraded?.assets.map((a) => a.name)).toEqual(["Hero"]);
    expect(upgraded?.segments[0]?.story).toBe("雨夜街头回头");
    expect(upgraded?.segments[0]?.subtitle).toBe("你终于来了");
  });

  it("exports a real MP4 from a mixed VideoStorylineProject (still + split video + gap + music) via local FFmpeg", async () => {
    const ffmpegBin = await resolveFfmpegBinary();
    if (!ffmpegBin) return;

    const wsRoot = await mkdtemp(path.join(os.tmpdir(), "loom-storyline-export-"));
    tempDirs.push(wsRoot);

    const stillPng = path.join(wsRoot, "still.png");
    const clipMp4 = path.join(wsRoot, "clip.mp4");
    const bgmWav = path.join(wsRoot, "bgm.wav");

    await execFileAsync(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x1e2430:s=320x180:d=0.1",
      "-frames:v",
      "1",
      stillPng,
    ]);
    await execFileAsync(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x38bdf8:s=320x180:d=2.4",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      clipMp4,
    ]);
    await execFileAsync(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=4.0",
      "-ar",
      "44100",
      "-ac",
      "2",
      bgmWav,
    ]);

    let project = createEmptyVideoStorylineProject({
      id: "real-1",
      title: "Real Storyline Export",
      aspectRatio: "16:9",
      fps: 24,
    });
    project = addStorylineSegment(project, {
      id: "seg-still",
      story: "静帧开场",
      durationSec: 0.8,
      stillPath: "still.png",
    }).project;
    project = addStorylineSegment(project, {
      id: "seg-vid",
      story: "主体视频",
      durationSec: 1.6,
    }).project;
    project = promoteSegmentToVideo(project, "seg-vid", {
      videoPath: "clip.mp4",
      sourceDuration: 2.4,
      durationSec: 1.6,
    });
    // Split seg-vid at t = 1.6s (0.8s into seg-vid), then delete left half leaving a gap
    const split = splitStorylineSegment(project, 1.6, { leftId: "vid-a", rightId: "vid-b" });
    expect(split.ok).toBe(true);
    if (!split.ok) return;
    project = deleteStorylineSegment(split.project, "vid-a", "leave_gap").project;
    project = setProjectMusic(project, {
      id: "bgm-1",
      name: "BGM",
      path: "bgm.wav",
      mimeType: "audio/wav",
      bpm: 120,
      offsetSec: 0,
      volume: 0.6,
      muted: false,
      fadeIn: 0.1,
      fadeOut: 0.1,
    });

    const exportSpec = buildVideoExportInputFromStoryline(project, {
      outputPath: "outputs/videos/storyline-out.mp4",
      width: 320,
      height: 180,
      fps: 24,
    });

    const store = new LoomCanvasStore(() => wsRoot);
    const manager = new LoomVideoExportManager({ canvasStore: store });
    const started = await manager.startJob("agent-storyline", exportSpec);

    const terminal = await manager.waitForJob("agent-storyline", started.jobId, {
      timeoutMs: 20_000,
    });

    expect(terminal?.status).toBe("complete");
    expect(terminal?.exportedPath).toBe("outputs/videos/storyline-out.mp4");
    const outStat = await stat(path.join(wsRoot, "outputs/videos/storyline-out.mp4"));
    expect(outStat.size).toBeGreaterThan(2000);
  });
});
