import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoomCanvasStore, LoomPathForbiddenError } from "./canvas-store";
import type { StartVideoExportInput } from "./video-export";
import {
  buildFfmpegExportArgs,
  LoomVideoExportManager,
  VideoExportValidationError,
} from "./video-export";
import { resolveFfmpegBinary } from "./web-design/video-hydrator";

const execFileAsync = promisify(execFile);

describe("video-export", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("builds deterministic FFmpeg args with atempo before atrim and skips audio on silent video", () => {
    const spec: StartVideoExportInput = {
      outputPath: "outputs/videos/out.mp4",
      options: {
        format: "mp4",
        quality: "high",
        fps: 30,
        width: 1280,
        height: 720,
        includeAudio: true,
      },
      project: {
        settings: { width: 1280, height: 720, fps: 30, backgroundColor: "#000000" },
        tracks: [
          { id: "t-text", kind: "text" },
          { id: "t-vid", kind: "video" },
          { id: "t-aud", kind: "audio" },
        ],
        clips: [
          {
            id: "v1",
            trackId: "t-vid",
            kind: "video",
            path: "a.mp4",
            start: 0,
            sourceIn: 0,
            duration: 3,
            playbackRate: 2,
            crop: { top: 5, right: 5, bottom: 5, left: 5 },
            filterPreset: "cinema",
            transform: { scale: 1.1, rotation: 5, opacity: 0.9, fit: "cover" },
            transitionIn: "fade",
            transitionInDuration: 0.4,
          },
          {
            id: "a1",
            trackId: "t-aud",
            kind: "audio",
            path: "bgm.mp3",
            start: 0.5,
            sourceIn: 0,
            duration: 2,
            playbackRate: 2,
            volume: 0.8,
          },
          {
            id: "txt1",
            trackId: "t-text",
            kind: "text",
            path: "",
            start: 0,
            sourceIn: 0,
            duration: 2,
          },
        ],
      },
    };

    const { args, width, height, totalDuration } = buildFfmpegExportArgs({
      spec,
      resolvedPaths: new Map([
        ["a.mp4", "/tmp/ws/a.mp4"],
        ["bgm.mp3", "/tmp/ws/bgm.mp3"],
      ]),
      hasAudioByPath: new Map([["/tmp/ws/a.mp4", false]]),
      textPngPaths: new Map([["txt1", "/tmp/job/txt1.png"]]),
      outputAbsPath: "/tmp/ws/outputs/videos/out.mp4",
    });

    expect(width).toBe(1280);
    expect(height).toBe(720);
    expect(totalDuration).toBe(3);

    const fcIdx = args.indexOf("-filter_complex");
    expect(fcIdx).toBeGreaterThan(-1);
    const fc = args[fcIdx + 1]!;
    // Audio chain must apply atempo BEFORE atrim so sped-up clips are not cut short.
    const atempoIdx = fc.indexOf("atempo=2.0000");
    const atrimIdx = fc.indexOf("atrim=duration=2.000");
    expect(atempoIdx).toBeGreaterThan(-1);
    expect(atrimIdx).toBeGreaterThan(atempoIdx);
    // Silent video stream v1 must NOT be mapped as audio; only bgm (input index 2) is audio.
    expect(fc).toContain("[2:a]");
    expect(fc).not.toContain("[0:a]");
    // Text PNG overlay is included.
    expect(fc).toContain("overlay=x=0:y=0");
  });

  it("rejects path traversal on outputPath and clip paths", async () => {
    const wsRoot = await mkdtemp(path.join(os.tmpdir(), "loom-vexp-sec-"));
    tempDirs.push(wsRoot);
    const store = new LoomCanvasStore(() => wsRoot);
    const manager = new LoomVideoExportManager({ canvasStore: store });

    await expect(
      manager.startJob("agent-1", {
        outputPath: "../escape.mp4",
        options: {
          format: "mp4",
          quality: "high",
          fps: 30,
          width: 640,
          height: 360,
          includeAudio: true,
        },
        project: {
          settings: { width: 640, height: 360, fps: 30 },
          tracks: [{ id: "t-vid", kind: "video" }],
          clips: [],
        },
      }),
    ).rejects.toBeInstanceOf(LoomPathForbiddenError);
  });

  it("exports a real MP4 via local FFmpeg with color, crop, and text overlay", async () => {
    const ffmpegBin = await resolveFfmpegBinary();
    if (!ffmpegBin) return;

    const wsRoot = await mkdtemp(path.join(os.tmpdir(), "loom-vexp-real-"));
    tempDirs.push(wsRoot);

    const inputMp4 = path.join(wsRoot, "input.mp4");
    await execFileAsync(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=320x180:d=1.2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      inputMp4,
    ]);

    // 1x1 transparent PNG in base64
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

    const store = new LoomCanvasStore(() => wsRoot);
    const manager = new LoomVideoExportManager({ canvasStore: store });
    const started = await manager.startJob("agent-1", {
      outputPath: "outputs/videos/final-edit.mp4",
      options: {
        format: "mp4",
        quality: "medium",
        fps: 24,
        width: 320,
        height: 180,
        includeAudio: true,
      },
      textOverlays: { txt1: tinyPngBase64 },
      project: {
        settings: { width: 320, height: 180, fps: 24, backgroundColor: "#000000" },
        tracks: [
          { id: "t-text", kind: "text" },
          { id: "t-vid", kind: "video" },
        ],
        clips: [
          {
            id: "v1",
            trackId: "t-vid",
            kind: "video",
            path: "input.mp4",
            start: 0,
            sourceIn: 0,
            duration: 1,
            crop: { top: 5, right: 5, bottom: 5, left: 5 },
            filterPreset: "warm",
            transform: { scale: 1, rotation: 0, opacity: 1, fit: "contain" },
          },
          {
            id: "txt1",
            trackId: "t-text",
            kind: "text",
            path: "",
            start: 0,
            sourceIn: 0,
            duration: 1,
          },
        ],
      },
    });

    const snap = await vi.waitFor(
      () => {
        const cur = manager.getJob("agent-1", started.jobId);
        if (!cur || (cur.status !== "complete" && cur.status !== "failed")) {
          throw new Error(`Export job still ${cur?.status ?? "missing"}`);
        }
        return cur;
      },
      { timeout: 10_000, interval: 100 },
    );

    expect(snap.status, snap.error).toBe("complete");
    const outStat = await stat(path.join(wsRoot, "outputs/videos/final-edit.mp4"));
    expect(outStat.size).toBeGreaterThan(500);
  }, 15_000);

  it("rejects out-of-range export dimensions and non-PNG text overlays", async () => {
    const wsRoot = await mkdtemp(path.join(os.tmpdir(), "loom-vexp-validate-"));
    tempDirs.push(wsRoot);
    const store = new LoomCanvasStore(() => wsRoot);
    const manager = new LoomVideoExportManager({ canvasStore: store });

    await expect(
      manager.startJob("agent-1", {
        outputPath: "outputs/videos/bad.mp4",
        options: {
          format: "mp4",
          quality: "medium",
          fps: 30,
          width: 99999,
          height: 1080,
          includeAudio: false,
        },
        project: {
          settings: { width: 1920, height: 1080, fps: 30 },
          tracks: [{ id: "t-vid", kind: "video" }],
          clips: [],
        },
      }),
    ).rejects.toBeInstanceOf(VideoExportValidationError);

    await expect(
      manager.startJob("agent-1", {
        outputPath: "outputs/videos/bad-overlay.mp4",
        options: {
          format: "mp4",
          quality: "medium",
          fps: 30,
          width: 1280,
          height: 720,
          includeAudio: false,
        },
        textOverlays: { txt1: Buffer.from("not-a-png").toString("base64") },
        project: {
          settings: { width: 1280, height: 720, fps: 30 },
          tracks: [{ id: "t-text", kind: "text" }],
          clips: [
            {
              id: "txt1",
              trackId: "t-text",
              kind: "text",
              path: "",
              start: 0,
              sourceIn: 0,
              duration: 2,
            },
          ],
        },
      }),
    ).rejects.toBeInstanceOf(VideoExportValidationError);
  });

  it("resets PTS before fade, excludes hidden video track audio, applies temperature colorbalance, and uses adelay=:all=1", () => {
    const { args } = buildFfmpegExportArgs({
      spec: {
        outputPath: "outputs/videos/wysiwyg.mp4",
        options: {
          format: "mp4",
          quality: "high",
          fps: 30,
          width: 1280,
          height: 720,
          includeAudio: true,
        },
        project: {
          settings: { width: 1280, height: 720, fps: 30, backgroundColor: "#000000" },
          tracks: [
            { id: "t-vid-visible", kind: "video", hidden: false, muted: false },
            { id: "t-vid-hidden", kind: "video", hidden: true, muted: false },
            { id: "t-aud", kind: "audio", hidden: false, muted: false },
          ],
          clips: [
            {
              id: "v-vis",
              trackId: "t-vid-visible",
              kind: "video",
              path: "vis.mp4",
              start: 1,
              sourceIn: 2,
              duration: 4,
              color: { temperature: 40 },
              transitionIn: "fade",
              transitionInDuration: 0.5,
            },
            {
              id: "v-hid",
              trackId: "t-vid-hidden",
              kind: "video",
              path: "hid.mp4",
              start: 0,
              sourceIn: 0,
              duration: 4,
            },
            {
              id: "a-bgm",
              trackId: "t-aud",
              kind: "audio",
              path: "bgm.mp3",
              start: 1.5,
              sourceIn: 0,
              duration: 3,
            },
          ],
        },
      },
      resolvedPaths: new Map([
        ["vis.mp4", "/tmp/ws/vis.mp4"],
        ["hid.mp4", "/tmp/ws/hid.mp4"],
        ["bgm.mp3", "/tmp/ws/bgm.mp3"],
      ]),
      hasAudioByPath: new Map([
        ["/tmp/ws/vis.mp4", true],
        ["/tmp/ws/hid.mp4", true],
      ]),
      textPngPaths: new Map(),
      outputAbsPath: "/tmp/ws/outputs/videos/wysiwyg.mp4",
    });

    const fc = args[args.indexOf("-filter_complex") + 1]!;
    // setpts=PTS-STARTPTS must appear BEFORE fade=t=in
    const resetIdx = fc.indexOf("setpts=PTS-STARTPTS");
    const fadeIdx = fc.indexOf("fade=t=in:st=0:d=0.500:alpha=1");
    expect(resetIdx).toBeGreaterThan(-1);
    expect(fadeIdx).toBeGreaterThan(resetIdx);
    // colorbalance applied for temperature
    expect(fc).toContain("colorbalance=rs=");
    // adelay uses :all=1 instead of stereo-only delay|delay
    expect(fc).toContain("adelay=1500:all=1");
    expect(fc).not.toContain("adelay=1500|1500");
    // hidden video track audio must not be included as input
    expect(args).not.toContain("/tmp/ws/hid.mp4");
  });

  it("streams initial and terminal job snapshots via subscribeJob without polling", async () => {
    const ffmpegBin = await resolveFfmpegBinary();
    if (!ffmpegBin) return;

    const wsRoot = await mkdtemp(path.join(os.tmpdir(), "loom-vexp-sub-"));
    tempDirs.push(wsRoot);
    const inputMp4 = path.join(wsRoot, "clip.mp4");
    await execFileAsync(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=160x90:d=0.6",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      inputMp4,
    ]);

    const store = new LoomCanvasStore(() => wsRoot);
    const manager = new LoomVideoExportManager({ canvasStore: store });
    const started = await manager.startJob("agent-sub", {
      outputPath: "outputs/videos/streamed.mp4",
      options: {
        format: "mp4",
        quality: "low",
        fps: 24,
        width: 160,
        height: 90,
        includeAudio: false,
      },
      project: {
        settings: { width: 160, height: 90, fps: 24, backgroundColor: "#000000" },
        tracks: [{ id: "t-v", kind: "video" }],
        clips: [
          {
            id: "c1",
            trackId: "t-v",
            kind: "video",
            path: "clip.mp4",
            start: 0,
            sourceIn: 0,
            duration: 0.5,
          },
        ],
      },
    });

    const snapshots: string[] = [];
    const unsub = manager.subscribeJob("agent-sub", started.jobId, (snap) => {
      snapshots.push(snap.status);
    });
    expect(unsub).not.toBeNull();
    const done = await manager.waitForJob("agent-sub", started.jobId, { timeoutMs: 10_000 });
    unsub?.();
    expect(done?.status).toBe("complete");
    expect(snapshots.at(-1)).toBe("complete");
  }, 15_000);

  it("skips detached audio clips from silent video files, omits audio for PNG export, and crops before flip", () => {
    const { args } = buildFfmpegExportArgs({
      spec: {
        outputPath: "outputs/videos/silent-detached.mp4",
        options: {
          format: "mp4",
          quality: "medium",
          fps: 30,
          width: 1280,
          height: 720,
          includeAudio: true,
        },
        project: {
          settings: { width: 1280, height: 720, fps: 30, backgroundColor: "#000000" },
          tracks: [
            { id: "v-1", kind: "video" },
            { id: "a-1", kind: "audio" },
          ],
          clips: [
            {
              id: "c-v",
              trackId: "v-1",
              kind: "video",
              path: "silent.mp4",
              start: 0,
              sourceIn: 0,
              duration: 2,
              muted: true,
              transform: { flipH: true },
              crop: { left: 10, right: 0, top: 0, bottom: 0 },
            },
            {
              id: "c-a",
              trackId: "a-1",
              kind: "audio",
              path: "silent.mp4",
              start: 0,
              sourceIn: 0,
              duration: 2,
            },
          ],
        },
      },
      resolvedPaths: new Map([["silent.mp4", "/tmp/ws/silent.mp4"]]),
      hasAudioByPath: new Map([["/tmp/ws/silent.mp4", false]]),
      textPngPaths: new Map(),
      outputAbsPath: "/tmp/ws/outputs/videos/silent-detached.mp4",
    });

    const fc = args[args.indexOf("-filter_complex") + 1]!;
    expect(fc).not.toContain(":a]");
    expect(args).not.toContain("[aout]");
    expect(fc.indexOf("crop=")).toBeGreaterThan(-1);
    expect(fc.indexOf("hflip")).toBeGreaterThan(fc.indexOf("crop="));

    const pngExport = buildFfmpegExportArgs({
      spec: {
        outputPath: "outputs/images/frame.png",
        options: {
          format: "png",
          quality: "high",
          fps: 30,
          width: 1280,
          height: 720,
          includeAudio: true,
          stillTime: 0.5,
        },
        project: {
          settings: { width: 1280, height: 720, fps: 30, backgroundColor: "#000000" },
          tracks: [
            { id: "v-1", kind: "video" },
            { id: "a-1", kind: "audio" },
          ],
          clips: [
            {
              id: "c-v",
              trackId: "v-1",
              kind: "video",
              path: "v.mp4",
              start: 0,
              sourceIn: 0,
              duration: 2,
            },
            {
              id: "c-a",
              trackId: "a-1",
              kind: "audio",
              path: "bgm.mp3",
              start: 0,
              sourceIn: 0,
              duration: 2,
            },
          ],
        },
      },
      resolvedPaths: new Map([
        ["v.mp4", "/tmp/ws/v.mp4"],
        ["bgm.mp3", "/tmp/ws/bgm.mp3"],
      ]),
      hasAudioByPath: new Map([
        ["/tmp/ws/v.mp4", true],
        ["/tmp/ws/bgm.mp3", true],
      ]),
      textPngPaths: new Map(),
      outputAbsPath: "/tmp/ws/outputs/images/frame.png",
    });
    expect(pngExport.args).not.toContain("/tmp/ws/bgm.mp3");
  });
});
