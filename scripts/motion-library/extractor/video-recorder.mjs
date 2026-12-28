/**
 * Smooth 30fps CDP Screencast Recorder & 6-Frame High-Res Storyboard Exporter.
 *
 * Uses Chromium's native CDP `Page.startScreencast` (`everyNthFrame: 1`, JPEG q=88)
 * so the page animates unobstructed at 60fps with ZERO screenshot-blocking stutter.
 * Each frame's exact wall-clock timestamp is preserved via ffmpeg's concat demuxer
 * and encoded to a silky 30fps 960x600 H.264 MP4 + a crisp 3x2 (1920x800) storyboard JPG.
 * Uses system `ffmpeg` directly (zero dependency on Playwright's bundled ffmpeg).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export class BandScreencastRecorder {
  constructor(cdpSession, tempDir) {
    this.cdp = cdpSession;
    this.tempDir = tempDir;
    this.frames = [];
    this.recording = false;
    this.startTimeMs = 0;
    this._onFrame = this._handleFrame.bind(this);
  }

  async _handleFrame(event) {
    const { data, sessionId, metadata } = event;
    // Always acknowledge immediately so Chromium keeps streaming frames at full speed
    this.cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    if (!this.recording) return;

    const nowMs = metadata?.timestamp ? metadata.timestamp * 1000 : Date.now();
    const idx = this.frames.length;
    const filePath = path.join(this.tempDir, `f-${String(idx).padStart(5, "0")}.jpg`);
    fs.writeFileSync(filePath, Buffer.from(data, "base64"));
    this.frames.push({ filePath, tsMs: nowMs });
  }

  async start() {
    fs.rmSync(this.tempDir, { recursive: true, force: true });
    fs.mkdirSync(this.tempDir, { recursive: true });
    this.frames = [];
    this.recording = true;
    this.startTimeMs = Date.now();

    this.cdp.on("Page.screencastFrame", this._onFrame);
    await this.cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 88,
      maxWidth: 1280,
      maxHeight: 800,
      everyNthFrame: 1,
    });
  }

  async stopAndExport({ mp4OutPath, storyboardOutPath, page }) {
    this.recording = false;
    await this.cdp.send("Page.stopScreencast").catch(() => {});
    this.cdp.off("Page.screencastFrame", this._onFrame);

    fs.mkdirSync(path.dirname(mp4OutPath), { recursive: true });
    fs.mkdirSync(path.dirname(storyboardOutPath), { recursive: true });

    // Guarantee at least 2 frames even if a band was completely static (no repaints)
    if (this.frames.length < 2 && page) {
      const fallbackPath = path.join(this.tempDir, "fallback.jpg");
      await page.screenshot({ path: fallbackPath, type: "jpeg", quality: 88 });
      const t = Date.now();
      this.frames.push({ filePath: fallbackPath, tsMs: t });
      this.frames.push({ filePath: fallbackPath, tsMs: t + 1200 });
    }

    // Build exact-PTS ffmpeg concat manifest so playback speed is 1:1 true real-time
    const concatPath = path.join(this.tempDir, "frames.txt");
    const lines = [];
    let totalDurationSec = 0;

    for (let i = 0; i < this.frames.length; i++) {
      const cur = this.frames[i];
      const next = this.frames[i + 1];
      let durSec = next ? (next.tsMs - cur.tsMs) / 1000 : 0.12;
      // Clamp outliers (e.g. compositor pause) while preserving true cadence
      if (!Number.isFinite(durSec) || durSec <= 0.008) durSec = 0.033;
      if (durSec > 1.2) durSec = 1.2;
      totalDurationSec += durSec;
      lines.push(`file '${cur.filePath.replace(/'/g, "'\\''")}'`);
      lines.push(`duration ${durSec.toFixed(4)}`);
    }
    // Repeat final frame per ffmpeg concat demuxer spec
    const last = this.frames[this.frames.length - 1];
    lines.push(`file '${last.filePath.replace(/'/g, "'\\''")}'`);
    fs.writeFileSync(concatPath, `${lines.join("\n")}\n`);

    // 1. Encode silky 30fps 960x600 H.264 MP4
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatPath,
        "-fps_mode",
        "cfr",
        "-r",
        "30",
        "-vf",
        "scale=960:600:force_original_aspect_ratio=decrease,pad=960:600:(ow-iw)/2:(oh-ih)/2:color=#0e0f13",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        mp4OutPath,
      ],
      { stdio: "inherit" },
    );

    // 2. Pick 6 evenly-spaced crisp raw frames and tile into a 3x2 (1920x800) storyboard JPG
    const picks = [0, 0.2, 0.4, 0.6, 0.8, 1].map((frac) => {
      const idx = Math.min(this.frames.length - 1, Math.round(frac * (this.frames.length - 1)));
      return this.frames[idx].filePath;
    });

    const args = ["-y", "-loglevel", "error"];
    for (const p of picks) args.push("-i", p);
    args.push(
      "-filter_complex",
      "[0:v]scale=640:400:force_original_aspect_ratio=decrease,pad=640:400:(ow-iw)/2:(oh-ih)/2:color=#0e0f13[a];" +
        "[1:v]scale=640:400:force_original_aspect_ratio=decrease,pad=640:400:(ow-iw)/2:(oh-ih)/2:color=#0e0f13[b];" +
        "[2:v]scale=640:400:force_original_aspect_ratio=decrease,pad=640:400:(ow-iw)/2:(oh-ih)/2:color=#0e0f13[c];" +
        "[3:v]scale=640:400:force_original_aspect_ratio=decrease,pad=640:400:(ow-iw)/2:(oh-ih)/2:color=#0e0f13[d];" +
        "[4:v]scale=640:400:force_original_aspect_ratio=decrease,pad=640:400:(ow-iw)/2:(oh-ih)/2:color=#0e0f13[e];" +
        "[5:v]scale=640:400:force_original_aspect_ratio=decrease,pad=640:400:(ow-iw)/2:(oh-ih)/2:color=#0e0f13[f];" +
        "[a][b][c]hstack=inputs=3[top];[d][e][f]hstack=inputs=3[bot];[top][bot]vstack=inputs=2",
      "-frames:v",
      "1",
      "-q:v",
      "3",
      storyboardOutPath,
    );
    execFileSync("ffmpeg", args, { stdio: "inherit" });

    const capturedFrames = this.frames.length;
    fs.rmSync(this.tempDir, { recursive: true, force: true });
    return { capturedFrames, durationSec: Number(totalDurationSec.toFixed(2)) };
  }
}
