import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { buildLoomCanvasMapForPrompt } from "@designpod/studio-engine/canvas-context";
import { resolveFfmpegBinary } from "@designpod/studio-engine/web-design";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers, resolveLoomWorkspacePathForRun } from "./run-tools-loom.js";
import { getLoomServices } from "./run-tools-loom-shared.js";

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "loom-clip-e2e-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function fakeContext(dataDir: string): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId: "space-clip-e2e" },
    bot: { id: "bot-clip-e2e" },
    thread: { groupId: null },
    computer: { modelSeesImages: false },
    context: { signal: new AbortController().signal },
  } as unknown as RunContext;
}

async function runTool(
  name: keyof typeof loomToolHandlers,
  ctx: RunContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  let output: unknown;
  const handler = loomToolHandlers[name];
  if (!handler) throw new Error(`Missing handler ${String(name)}`);
  await handler(ctx, {
    id: `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: String(name),
    args,
    finish: (res: unknown) => {
      output = res;
      return res;
    },
  } as unknown as ToolCall);
  return (output ?? {}) as Record<string, unknown>;
}

async function inspectMediaWithFfmpeg(ffmpegBin: string, filePath: string): Promise<string> {
  try {
    const { stderr } = await execFileAsync(ffmpegBin, ["-hide_banner", "-i", filePath]);
    return stderr;
  } catch (err) {
    return err && typeof err === "object" && "stderr" in err && typeof err.stderr === "string"
      ? err.stderr
      : "";
  }
}

describe("loom_clip end-to-end timeline and unified FFmpeg export", () => {
  it("creates, updates, exports a real multi-track MP4 via LoomVideoExportManager, and flips export status", async () => {
    const ffmpegBin = await resolveFfmpegBinary();
    if (!ffmpegBin) return;

    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const ws = resolveLoomWorkspacePathForRun(dataDir, "space-clip-e2e", "bot-clip-e2e", null)!;
    mkdirSync(path.join(ws, "outputs/videos"), { recursive: true });

    const shot1Abs = path.join(ws, "outputs/videos/shot1.mp4");
    const shot2Abs = path.join(ws, "outputs/videos/shot2.mp4");
    const bgmAbs = path.join(ws, "outputs/videos/bgm.wav");

    await execFileAsync(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x1e3a8a:s=320x180:d=2.5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2.5",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      shot1Abs,
    ]);
    await execFileAsync(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x065f46:s=320x180:d=2.5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=660:duration=2.5",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      shot2Abs,
    ]);
    await execFileAsync(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=220:duration=3.5",
      bgmAbs,
    ]);

    const created = await runTool("loom_clip", ctx, {
      action: "create",
      title: "赛博广告成片时间轴",
      width: 320,
      height: 180,
      export_format: "mp4",
      clips: [
        {
          kind: "video",
          name: "开场镜头",
          path: "outputs/videos/shot1.mp4",
          start: 0,
          source_in: 0.3,
          duration: 1.5,
          playback_rate: 1.25,
          fade_in: 0.2,
          fade_out: 0.2,
        },
        {
          kind: "video",
          name: "特写镜头",
          path: "outputs/videos/shot2.mp4",
          start: 1.5,
          source_in: 0.1,
          duration: 1.5,
        },
        {
          kind: "audio",
          name: "背景音轨",
          path: "outputs/videos/bgm.wav",
          start: 0.2,
          duration: 2.5,
          volume: 0.5,
          fade_in: 0.2,
          fade_out: 0.3,
        },
      ],
    });
    expect(created.ok).toBe(true);
    const clipCardId = String(created.cardId ?? "");
    expect(clipCardId).toBeTruthy();

    // Unexported clip card must store timeline JSON under timelineFilePath, not projectFilePath
    const beforeCard = (await runTool("loom_canvas_query", ctx, {
      action: "get_card",
      card_id: clipCardId,
    })) as { card?: { filePath?: string; timelineFilePath?: string } };
    expect(beforeCard.card?.filePath).toBeUndefined();
    expect(beforeCard.card?.timelineFilePath).toBe(created.filePath);

    const projectId = String(created.projectId ?? "");
    const ctxBefore = buildLoomCanvasMapForPrompt(ws, projectId) ?? "";
    expect(ctxBefore).toContain("未导出");

    const exported = await runTool("loom_clip", ctx, {
      action: "export_video",
      card_id: clipCardId,
      output_path: "outputs/videos/final-cut.mp4",
      place_on_canvas: true,
    });
    expect(exported.ok, JSON.stringify(exported)).toBe(true);
    const outAbs = path.join(ws, String(exported.outputPath));
    expect(statSync(outAbs).size).toBeGreaterThan(1_000);

    const mediaInfo = await inspectMediaWithFfmpeg(ffmpegBin, outAbs);
    expect(mediaInfo).toMatch(/Stream #\d+:\d+.*Video:.*320x180/);
    expect(mediaInfo).toMatch(/Stream #\d+:\d+.*Audio:/);
    expect(Number(exported.durationSec)).toBeGreaterThanOrEqual(2.5);

    const ctxAfter = buildLoomCanvasMapForPrompt(ws, projectId) ?? "";
    expect(ctxAfter).toContain("已导出");

    // Also verify video-only timeline preserves original embedded video audio even without ffprobe
    const vidOnlyCreate = await runTool("loom_clip", ctx, {
      action: "create",
      title: "纯视频原声验证",
      width: 320,
      height: 180,
      clips: [
        {
          kind: "video",
          name: "原声片段",
          path: "outputs/videos/shot1.mp4",
          start: 0,
          source_in: 0,
          duration: 1.5,
        },
      ],
    });
    const vidOnlyExport = await runTool("loom_clip", ctx, {
      action: "export_video",
      card_id: String(vidOnlyCreate.cardId),
      output_path: "outputs/videos/video-original-audio.mp4",
      place_on_canvas: false,
    });
    expect(vidOnlyExport.ok, JSON.stringify(vidOnlyExport)).toBe(true);
    const vidOnlyInfo = await inspectMediaWithFfmpeg(
      ffmpegBin,
      path.join(ws, "outputs/videos/video-original-audio.mp4"),
    );
    expect(vidOnlyInfo).toMatch(/Stream #\d+:\d+.*Video:.*320x180/);
    expect(vidOnlyInfo).toMatch(/Stream #\d+:\d+.*Audio:/);
  }, 20_000);

  it("runs storyboard create -> bind_assets -> generate_shots -> generate_videos -> query end-to-end", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const ws = resolveLoomWorkspacePathForRun(dataDir, "space-clip-e2e", "bot-clip-e2e", null)!;
    mkdirSync(path.join(ws, "outputs/images"), { recursive: true });
    mkdirSync(path.join(ws, "outputs/videos"), { recursive: true });
    writeFileSync(path.join(ws, "outputs/images/char-ref.png"), Buffer.from("png-ref"));

    const services = getLoomServices(dataDir);
    const generatedCalls: Array<Record<string, unknown>> = [];
    const genSpy = vi.spyOn(services.mediaService, "generate").mockImplementation(async (req) => {
      generatedCalls.push(req as unknown as Record<string, unknown>);
      const idx = generatedCalls.length;
      return {
        taskId: `task-${idx}`,
        status: "running",
      } as never;
    });
    const waitSpy = vi
      .spyOn(services.mediaService, "waitForTask")
      .mockImplementation(async (taskId) => {
        const isVideo = taskId === "task-2";
        const fileName = isVideo ? "outputs/videos/sb-shot1.mp4" : "outputs/images/sb-shot1.png";
        return {
          taskId,
          status: "done",
          file: { name: fileName },
        } as never;
      });

    try {
      const sbCreate = await runTool("loom_storyboard", ctx, {
        action: "create",
        title: "霓虹短片分镜",
        aspect_ratio: "3:4",
        visual_style: "anamorphic cyberpunk",
        assets: [{ id: "char-1", kind: "character", name: "主角", description: "银发风衣" }],
        shots: [
          {
            id: "shot-1",
            title: "雨夜转身",
            description: "主角在霓虹雨巷中回眸",
            shotSize: "中景",
            cameraMovement: "推镜",
            lighting: "蓝紫逆光",
            dialogue: "开始吧。",
            durationSec: 6,
            characters: [{ assetId: "char-1" }],
          },
        ],
      });
      const sbCardId =
        (sbCreate.cardId as string) ||
        (sbCreate.nodeId as string) ||
        ((sbCreate.touchedNodeIds as string[] | undefined)?.[0] ?? "");
      expect(sbCardId).toBeTruthy();

      await runTool("loom_storyboard", ctx, {
        action: "bind_assets",
        card_id: sbCardId,
        assets: [
          {
            id: "char-1",
            kind: "character",
            name: "主角",
            imagePath: "outputs/images/char-ref.png",
          },
        ],
      });

      const shotGen = await runTool("loom_storyboard", ctx, {
        action: "generate_shots",
        card_id: sbCardId,
      });
      expect(shotGen.ok).toBe(true);
      expect(shotGen.succeededCount).toBe(1);
      expect(generatedCalls[0]?.surface).toBe("image");
      expect(generatedCalls[0]?.aspect).toBe("3:4");
      expect(generatedCalls[0]?.images).toEqual(["outputs/images/char-ref.png"]);

      const videoGen = await runTool("loom_storyboard", ctx, {
        action: "generate_videos",
        card_id: sbCardId,
        generate_audio: true,
      });
      expect(videoGen.ok).toBe(true);
      expect(videoGen.succeededCount).toBe(1);
      expect(generatedCalls[1]?.surface).toBe("video");
      expect(generatedCalls[1]?.videoMode).toBe("i2v");
      expect(generatedCalls[1]?.images).toEqual(["outputs/images/sb-shot1.png"]);
      expect(generatedCalls[1]?.generateAudio).toBe(true);
      expect(generatedCalls[1]?.length).toBe(6);
      expect(String(generatedCalls[1]?.prompt)).toContain("推进");

      const inspected = (await runTool("loom_canvas_query", ctx, {
        action: "get_card",
        card_id: sbCardId,
      })) as {
        card?: {
          storyboard?: {
            shots?: Array<{
              selectedImagePath?: string;
              imageNodeId?: string;
              videoNodeId?: string;
            }>;
          };
        };
      };
      const shot = inspected.card?.storyboard?.shots?.[0];
      expect(shot?.selectedImagePath).toBe("outputs/images/sb-shot1.png");
      expect(shot?.imageNodeId).toBeTruthy();
      expect(shot?.videoNodeId).toBeTruthy();
    } finally {
      genSpy.mockRestore();
      waitSpy.mockRestore();
    }
  });
});
