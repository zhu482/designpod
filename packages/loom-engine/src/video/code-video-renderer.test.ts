import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { resolveFfmpegBinary } from "../web-design/video-hydrator.js";
import {
  buildCodeVideoFfmpegArgs,
  CodeVideoValidationError,
  renderCodeAnimationToVideo,
  resolveChromeBinary,
  validateCodeVideoInput,
} from "./code-video-renderer.js";

const execFileAsync = promisify(execFile);

async function probeVideoMeta(filePath: string): Promise<{
  codec: string;
  pixFmt: string;
  alphaMode: string;
  width: number;
  height: number;
  nbFrames: number;
  hasAudio: boolean;
}> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,codec_name,pix_fmt,width,height,nb_read_frames:stream_tags=alpha_mode",
      "-count_frames",
      "-of",
      "json",
      filePath,
    ],
    { timeout: 10_000 },
  );
  const parsed = JSON.parse(stdout) as {
    streams: Array<{
      codec_type?: string;
      codec_name?: string;
      pix_fmt?: string;
      width?: number;
      height?: number;
      nb_read_frames?: string;
      tags?: { alpha_mode?: string };
    }>;
  };
  const video = parsed.streams.find((s) => s.codec_type === "video");
  const audio = parsed.streams.find((s) => s.codec_type === "audio");
  return {
    codec: video?.codec_name ?? "",
    pixFmt: video?.pix_fmt ?? "",
    alphaMode: video?.tags?.alpha_mode ?? "",
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    nbFrames: Number.parseInt(video?.nb_read_frames ?? "0", 10),
    hasAudio: Boolean(audio),
  };
}

describe("code-video-renderer", () => {
  it("validates specs, clamps dimensions to even values, and builds correct FFmpeg args", () => {
    expect(() => validateCodeVideoInput({ outputPath: "/tmp/out.mp4", durationSec: 3 })).toThrow(
      CodeVideoValidationError,
    );
    expect(() =>
      validateCodeVideoInput({ html: "<div>hi</div>", outputPath: "/tmp/out.mp4", durationSec: 0 }),
    ).toThrow(CodeVideoValidationError);

    const mp4Spec = validateCodeVideoInput({
      html: "<div>hi</div>",
      outputPath: "/tmp/out.mp4",
      durationSec: 2.5,
      fps: 30,
      width: 1281,
      height: 721,
    });
    expect(mp4Spec).toMatchObject({
      width: 1280,
      height: 720,
      fps: 30,
      totalFrames: 75,
      format: "mp4",
      transparent: false,
    });

    const mp4Args = buildCodeVideoFfmpegArgs({
      spec: mp4Spec,
      outputPath: "/tmp/out.mp4",
      audioPath: "/tmp/bgm.wav",
      audioVolume: 0.75,
      audioFadeInSec: 0.3,
      audioFadeOutSec: 0.5,
    });
    expect(mp4Args).toContain("mjpeg");
    expect(mp4Args).toContain("libx264");
    expect(mp4Args).toContain("aac");
    expect(mp4Args.join(" ")).toContain("volume=0.750");

    const alphaSpec = validateCodeVideoInput({
      html: "<div>overlay</div>",
      outputPath: "/tmp/hud.webm",
      durationSec: 1.0,
      transparent: true,
    });
    expect(alphaSpec.format).toBe("webm");
    const alphaArgs = buildCodeVideoFfmpegArgs({ spec: alphaSpec, outputPath: "/tmp/hud.webm" });
    expect(alphaArgs).toContain("png");
    expect(alphaArgs).toContain("libvpx-vp9");
    expect(alphaArgs).toContain("yuva420p");
  });

  it("renders a real frame-accurate H.264 MP4 via window.__dpRenderAt + local Chrome & FFmpeg", async () => {
    const chrome = resolveChromeBinary();
    const ffmpeg = await resolveFfmpegBinary();
    if (!chrome || !ffmpeg) return;

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "code-video-test-"));
    try {
      const outMp4 = path.join(tmpDir, "hook-demo.mp4");
      const html = `<!DOCTYPE html><html><body style="margin:0;background:#0b0c0f;overflow:hidden;">
        <canvas id="c" width="640" height="360"></canvas>
        <script>
          const ctx = document.getElementById("c").getContext("2d");
          window.__dpRenderAt = (t) => {
            ctx.fillStyle = "#0b0c0f";
            ctx.fillRect(0, 0, 640, 360);
            const p = Math.min(1, t / 1.0);
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            ctx.arc(80 + p * 480, 180, 48, 0, Math.PI * 2);
            ctx.fill();
          };
          window.__dpRenderAt(0);
        </script>
      </body></html>`;

      const result = await renderCodeAnimationToVideo({
        html,
        outputPath: outMp4,
        durationSec: 1.0,
        fps: 24,
        width: 640,
        height: 360,
      });

      expect(result.ok).toBe(true);
      expect(result.driveMode).toBe("hook");
      expect(result.totalFrames).toBe(24);
      expect(result.bytes).toBeGreaterThan(1500);

      const fileInfo = await stat(outMp4);
      expect(fileInfo.size).toBe(result.bytes);

      const meta = await probeVideoMeta(outMp4);
      expect(meta.codec).toBe("h264");
      expect(meta.width).toBe(640);
      expect(meta.height).toBe(360);
      expect(meta.nbFrames).toBe(24);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("auto-drives plain CSS @keyframes animations without a custom JS hook", async () => {
    const chrome = resolveChromeBinary();
    const ffmpeg = await resolveFfmpegBinary();
    if (!chrome || !ffmpeg) return;

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "code-video-css-"));
    try {
      const outMp4 = path.join(tmpDir, "css-demo.mp4");
      const html = `<!DOCTYPE html><html><head><style>
        body { margin: 0; background: #f5f5f7; display: flex; align-items: center; height: 100vh; }
        .pill { width: 120px; height: 48px; border-radius: 999px; background: #141518; animation: slide 1s linear forwards; }
        @keyframes slide { from { transform: translateX(20px); } to { transform: translateX(480px); } }
      </style></head><body><div class="pill"></div></body></html>`;

      const result = await renderCodeAnimationToVideo({
        html,
        outputPath: outMp4,
        durationSec: 0.5,
        fps: 20,
        width: 640,
        height: 360,
      });

      expect(result.driveMode).toBe("css-animations");
      expect(result.totalFrames).toBe(10);
      expect(result.bytes).toBeGreaterThan(1000);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("renders a real transparent VP9 WebM overlay (yuva420p)", async () => {
    const chrome = resolveChromeBinary();
    const ffmpeg = await resolveFfmpegBinary();
    if (!chrome || !ffmpeg) return;

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "code-video-alpha-"));
    try {
      const outWebm = path.join(tmpDir, "overlay.webm");
      const html = `<!DOCTYPE html><html><body style="margin:0;background:transparent;">
        <div id="badge" style="position:fixed;left:40px;bottom:40px;padding:12px 24px;border-radius:999px;background:#141518;color:#fff;font:600 22px sans-serif;">LIVE OVERLAY</div>
        <script>
          window.__dpRenderAt = (t) => {
            document.getElementById("badge").style.opacity = String(Math.min(1, 0.2 + t));
          };
        </script>
      </body></html>`;

      const result = await renderCodeAnimationToVideo({
        html,
        outputPath: outWebm,
        durationSec: 0.4,
        fps: 15,
        width: 640,
        height: 360,
        transparent: true,
      });

      expect(result.format).toBe("webm");
      expect(result.transparent).toBe(true);
      const meta = await probeVideoMeta(outWebm);
      expect(meta.codec).toBe("vp9");
      expect(meta.alphaMode).toBe("1");
      expect(meta.nbFrames).toBe(6);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);
});
