import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { resolveFfmpegBinary } from "../web-design/video-hydrator.js";
import {
  adaptLegacyHtmlToHyperframes,
  CodeVideoValidationError,
  collectHyperframesDependencyPaths,
  detectCodeVideoDriveMode,
  lintCodeVideoHtml,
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
      tags?: Record<string, string | undefined>;
    }>;
  };
  const video = parsed.streams.find((s) => s.codec_type === "video");
  const audio = parsed.streams.find((s) => s.codec_type === "audio");
  const alphaMode =
    video?.tags?.alpha_mode ??
    video?.tags?.ALPHA_MODE ??
    Object.entries(video?.tags ?? {}).find(([k]) => k.toLowerCase() === "alpha_mode")?.[1] ??
    "";
  return {
    codec: video?.codec_name ?? "",
    pixFmt: video?.pix_fmt ?? "",
    alphaMode,
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    nbFrames: Number.parseInt(video?.nb_read_frames ?? "0", 10),
    hasAudio: Boolean(audio),
  };
}

describe("code-video-renderer (HyperFrames engine)", () => {
  it("validates specs, clamps dimensions to even values, and detects drive modes", () => {
    expect(() => validateCodeVideoInput({ outputPath: "/tmp/out.mp4", durationSec: 3 })).toThrow(
      CodeVideoValidationError,
    );
    expect(() =>
      validateCodeVideoInput({ html: "<div>hi</div>", outputPath: "/tmp/out.mp4", durationSec: 0 }),
    ).toThrow(CodeVideoValidationError);

    expect(
      validateCodeVideoInput({
        html: "<div>hi</div>",
        outputPath: "/tmp/out.mp4",
        durationSec: 2.5,
        fps: 30,
        width: 1281,
        height: 721,
      }),
    ).toMatchObject({
      width: 1280,
      height: 720,
      fps: 30,
      totalFrames: 75,
      format: "mp4",
      transparent: false,
    });

    expect(
      validateCodeVideoInput({
        html: "<div>overlay</div>",
        outputPath: "/tmp/hud.webm",
        durationSec: 1.0,
        transparent: true,
      }),
    ).toMatchObject({ format: "webm", transparent: true });

    expect(detectCodeVideoDriveMode(`<div data-composition-id="main"></div>`)).toBe("hyperframes");
    expect(detectCodeVideoDriveMode(`<script>window.__dpRenderAt = (t) => {};</script>`)).toBe(
      "hook",
    );
    expect(detectCodeVideoDriveMode(`<style>@keyframes a {}</style>`)).toBe("css-animations");
  });

  it("adapts legacy HTML into a data-no-timeline HyperFrames document with audio attributes", () => {
    const wrapped = adaptLegacyHtmlToHyperframes({
      html: `<!DOCTYPE html><html><body style="display:grid;place-items:center"><canvas id="c"></canvas><script>window.__dpRenderAt=(t)=>{};</script></body></html>`,
      durationSec: 3.5,
      fps: 30,
      width: 1280,
      height: 720,
      transparent: false,
      audio: {
        relativeSrc: "__dp_audio.wav",
        offsetSec: 1.2,
        volume: 0.75,
        fadeInSec: 0.3,
        fadeOutSec: 0.5,
      },
    });
    expect(wrapped).toContain('data-composition-id="dp-root"');
    expect(wrapped).toContain("data-no-timeline");
    expect(wrapped).toContain('data-duration="3.500"');
    expect(wrapped).toContain('data-media-start="1.200"');
    expect(wrapped).toContain('data-volume="0.750"');
    expect(wrapped).toContain('data-fade-in="0.300"');
    expect(wrapped).toContain('data-fade-out="0.500"');
    expect(wrapped).toContain("waitUntil");
    expect(wrapped).toContain("hf-seek");
  });

  it("lints HyperFrames HTML in-process and reports missing timeline contract errors", async () => {
    const bad = await lintCodeVideoHtml(
      `<div id="root" data-composition-id="main" data-start="0" data-duration="2" data-width="640" data-height="360"></div>`,
    );
    expect(bad.ok).toBe(false);
    expect(bad.errors.some((e) => e.code === "missing_timeline_registry")).toBe(true);
  });

  it("renders a real frame-accurate H.264 MP4 via window.__dpRenderAt + HyperFrames", async () => {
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
  }, 60_000);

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
  }, 60_000);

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
  }, 60_000);

  it("renders a native HyperFrames composition with variable overrides", async () => {
    const chrome = resolveChromeBinary();
    const ffmpeg = await resolveFfmpegBinary();
    if (!chrome || !ffmpeg) return;

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "code-video-hf-"));
    try {
      const outMp4 = path.join(tmpDir, "hf-native.mp4");
      const html = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><style>
  html, body { margin: 0; padding: 0; width: 640px; height: 360px; overflow: hidden; background: #111315; }
  #root { width: 640px; height: 360px; display: flex; align-items: center; justify-content: center; color: #fff; font: 600 36px sans-serif; }
</style></head>
<body>
  <div id="root" data-composition-id="dp-native" data-composition-variables='{"title":"Default"}' data-start="0" data-duration="0.5" data-width="640" data-height="360" data-no-timeline>
    <div id="headline" data-var-text="title">Default</div>
  </div>
  <script>
    const el = document.getElementById("headline");
    window.addEventListener("hf-seek", (ev) => {
      const t = ev.detail?.time ?? 0;
      el.style.transform = "translateY(" + ((1 - Math.min(1, t / 0.5)) * 24).toFixed(2) + "px)";
    });
  </script>
</body>
</html>`;

      const result = await renderCodeAnimationToVideo({
        html,
        outputPath: outMp4,
        durationSec: 0.5,
        fps: 20,
        width: 640,
        height: 360,
        variables: { title: "DesignPod HF" },
      });

      expect(result.ok).toBe(true);
      expect(result.driveMode).toBe("hyperframes");
      expect(result.totalFrames).toBe(10);
      const meta = await probeVideoMeta(outMp4);
      expect(meta.codec).toBe("h264");
      expect(meta.width).toBe(640);
      expect(meta.height).toBe(360);
      expect(meta.nbFrames).toBe(10);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("awaits async window.__dpRenderAt hooks via hf-seek waitUntil", async () => {
    const chrome = resolveChromeBinary();
    const ffmpeg = await resolveFfmpegBinary();
    if (!chrome || !ffmpeg) return;

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "code-video-async-"));
    try {
      const outMp4 = path.join(tmpDir, "async-hook.mp4");
      const html = `<!DOCTYPE html><html><body style="margin:0;background:#101418;display:flex;align-items:center;justify-content:center;height:100vh;">
        <div id="box" style="width:120px;height:120px;border-radius:20px;background:#2563eb;"></div>
        <script>
          window.__dpRenderAt = async (t) => {
            await Promise.resolve();
            const scale = (0.7 + Math.min(1, t / 0.4) * 0.5).toFixed(3);
            document.getElementById("box").style.transform = "scale(" + scale + ")";
          };
        </script>
      </body></html>`;

      const result = await renderCodeAnimationToVideo({
        html,
        outputPath: outMp4,
        durationSec: 0.4,
        fps: 15,
        width: 480,
        height: 270,
      });

      expect(result.ok).toBe(true);
      expect(result.driveMode).toBe("hook");
      const meta = await probeVideoMeta(outMp4);
      expect(meta.codec).toBe("h264");
      expect(meta.nbFrames).toBe(6);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("muxes an external audio track cleanly through HyperFrames", async () => {
    const chrome = resolveChromeBinary();
    const ffmpeg = await resolveFfmpegBinary();
    if (!chrome || !ffmpeg) return;

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "code-video-audio-"));
    try {
      const audioWav = path.join(tmpDir, "tone.wav");
      await execFileAsync(
        ffmpeg,
        [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=440:duration=0.4",
          "-ac",
          "2",
          "-ar",
          "48000",
          audioWav,
        ],
        { timeout: 10_000 },
      );

      const outMp4 = path.join(tmpDir, "with-audio.mp4");
      const html = `<!DOCTYPE html><html><body style="margin:0;background:#111315;">
        <div id="bar" style="width:100px;height:40px;background:#fff;margin:100px;"></div>
        <script>
          window.__dpRenderAt = (t) => {
            document.getElementById("bar").style.transform = "translateX(" + (t * 200).toFixed(1) + "px)";
          };
        </script>
      </body></html>`;

      const result = await renderCodeAnimationToVideo({
        html,
        outputPath: outMp4,
        durationSec: 0.6,
        fps: 20,
        width: 480,
        height: 270,
        audioPath: audioWav,
        audioVolume: 0.7,
        audioFadeInSec: 0.1,
        audioFadeOutSec: 0.1,
      });

      expect(result.ok).toBe(true);
      const meta = await probeVideoMeta(outMp4);
      expect(meta.codec).toBe("h264");
      expect(meta.hasAudio).toBe(true);
      expect(meta.nbFrames).toBe(12);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("renders a multi-file HyperFrames project and returns its actual duration and dimensions", async () => {
    const chrome = resolveChromeBinary();
    const ffmpeg = await resolveFfmpegBinary();
    if (!chrome || !ffmpeg) return;

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "code-video-multifile-"));
    try {
      const compDir = path.join(tmpDir, "compositions");
      await mkdir(compDir, { recursive: true });
      const sceneHtml = path.join(compDir, "scene-1.html");
      const indexHtml = path.join(tmpDir, "index.html");

      await writeFile(
        sceneHtml,
        `<template>
  <style>
    #root { position: relative; width: 480px; height: 270px; background: #161b22; display: flex; align-items: center; justify-content: center; color: #ffffff; font: 600 28px sans-serif; }
  </style>
  <div id="root" data-composition-id="scene-1" data-start="0" data-duration="0.6" data-width="480" data-height="270" data-no-timeline>
    <div id="label">Scene One</div>
  </div>
  <script>
    const el = document.getElementById("label");
    window.addEventListener("hf-seek", (ev) => {
      const t = ev.detail?.time ?? 0;
      el.style.transform = "translateY(" + ((1 - Math.min(1, t / 0.6)) * 18).toFixed(2) + "px)";
    });
  </script>
</template>`,
        "utf8",
      );

      await writeFile(
        indexHtml,
        `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><style>
  html, body { margin: 0; padding: 0; width: 480px; height: 270px; overflow: hidden; background: #161b22; }
  #root { position: relative; width: 480px; height: 270px; }
</style></head>
<body>
  <div id="root" data-composition-id="main" data-start="0" data-duration="0.6" data-width="480" data-height="270" data-no-timeline>
    <div class="clip" data-start="0" data-duration="0.6" data-composition-src="compositions/scene-1.html"></div>
  </div>
</body>
</html>`,
        "utf8",
      );

      const deps = await collectHyperframesDependencyPaths(indexHtml);
      expect(deps).toEqual([sceneHtml]);

      const outMp4 = path.join(tmpDir, "multi.mp4");
      const result = await renderCodeAnimationToVideo({
        htmlPath: indexHtml,
        workspaceRoot: tmpDir,
        outputPath: outMp4,
        // Intentionally pass mismatched defaults to verify true composition metadata wins.
        durationSec: 4,
        fps: 20,
        width: 1280,
        height: 720,
      });

      expect(result.ok).toBe(true);
      expect(result.driveMode).toBe("hyperframes");
      expect(result.durationSec).toBe(0.6);
      expect(result.width).toBe(480);
      expect(result.height).toBe(270);
      expect(result.totalFrames).toBe(12);

      const meta = await probeVideoMeta(outMp4);
      expect(meta.codec).toBe("h264");
      expect(meta.width).toBe(480);
      expect(meta.height).toBe(270);
      expect(meta.nbFrames).toBe(12);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);
});
