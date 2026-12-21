import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, stat } from "node:fs/promises";
import type { Server } from "node:http";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { CdpClient } from "../browser/cdp-client.js";
import { FfmpegUnavailableError } from "../video-export-args.js";
import { resolveFfmpegBinary } from "../web-design/video-hydrator.js";

export type CodeVideoFormat = "mp4" | "webm";
export type CodeVideoQuality = "low" | "medium" | "high" | "ultra";
export type CodeVideoDriveMode = "hook" | "css-animations";

export interface CodeVideoRenderProgress {
  readonly phase: "launching" | "rendering" | "encoding" | "done";
  readonly frame: number;
  readonly totalFrames: number;
  readonly progress: number;
}

export interface RenderCodeVideoInput {
  /** Single-file HTML content (HTML + CSS + SVG + Canvas / Three.js). */
  readonly html?: string | undefined;
  /** Path to an HTML file on disk (absolute or workspaceRoot-relative). */
  readonly htmlPath?: string | undefined;
  /** Workspace root served over ephemeral 127.0.0.1 HTTP for relative assets (images, fonts, CSS). */
  readonly workspaceRoot?: string | undefined;
  /** Final output video path on disk (written atomically). */
  readonly outputPath: string;
  /** Video duration in seconds (0.2 .. 120). */
  readonly durationSec: number;
  /** Frames per second (1 .. 60, default 30). */
  readonly fps?: number | undefined;
  /** Output width in pixels (even, 64 .. 3840, default 1920). */
  readonly width?: number | undefined;
  /** Output height in pixels (even, 64 .. 2160, default 1080). */
  readonly height?: number | undefined;
  /** Container format (default "mp4", forced to "webm" when transparent is true). */
  readonly format?: CodeVideoFormat | undefined;
  /** Transparent alpha channel overlay output (VP9 WebM with yuva420p). */
  readonly transparent?: boolean | undefined;
  /** Encoding quality preset (default "high"). */
  readonly quality?: CodeVideoQuality | undefined;
  /** Optional local audio track to mux into the rendered video. */
  readonly audioPath?: string | undefined;
  readonly audioOffsetSec?: number | undefined;
  readonly audioVolume?: number | undefined;
  readonly audioFadeInSec?: number | undefined;
  readonly audioFadeOutSec?: number | undefined;
  /** Optional binary path overrides. */
  readonly chromePath?: string | undefined;
  readonly ffmpegPath?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: CodeVideoRenderProgress) => void) | undefined;
}

export interface RenderCodeVideoResult {
  readonly ok: true;
  readonly outputPath: string;
  readonly format: CodeVideoFormat;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationSec: number;
  readonly totalFrames: number;
  readonly bytes: number;
  readonly driveMode: CodeVideoDriveMode;
  readonly transparent: boolean;
  readonly renderMs: number;
}

export class CodeVideoValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodeVideoValidationError";
  }
}

export class ChromeUnavailableError extends Error {
  constructor(message?: string) {
    super(
      message ||
        "Local Chrome/Chromium binary not found. Install Google Chrome or Chromium, or set CHROME_PATH.",
    );
    this.name = "ChromeUnavailableError";
  }
}

const DEFAULT_CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((p): p is string => Boolean(p));

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
};

function clampEven(value: number, min: number, max: number): number {
  const clamped = Math.max(min, Math.min(max, Math.round(value)));
  return Math.max(min, clamped - (clamped % 2));
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function resolveChromeBinary(override?: string): string | null {
  if (override && existsSync(override)) return override;
  for (const candidate of DEFAULT_CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export interface NormalizedCodeVideoSpec {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationSec: number;
  readonly totalFrames: number;
  readonly format: CodeVideoFormat;
  readonly transparent: boolean;
  readonly quality: CodeVideoQuality;
}

export function validateCodeVideoInput(input: RenderCodeVideoInput): NormalizedCodeVideoSpec {
  const hasHtml = typeof input.html === "string" && input.html.trim().length > 0;
  const hasHtmlPath = typeof input.htmlPath === "string" && input.htmlPath.trim().length > 0;
  if (!hasHtml && !hasHtmlPath) {
    throw new CodeVideoValidationError("Either `html` or `htmlPath` is required.");
  }
  if (!input.outputPath?.trim()) {
    throw new CodeVideoValidationError("`outputPath` is required.");
  }
  if (!Number.isFinite(input.durationSec) || input.durationSec < 0.2 || input.durationSec > 120) {
    throw new CodeVideoValidationError("`durationSec` must be between 0.2 and 120 seconds.");
  }
  const fps = Math.round(clampNumber(input.fps ?? 30, 1, 60));
  const width = clampEven(input.width ?? 1920, 64, 3840);
  const height = clampEven(input.height ?? 1080, 64, 2160);
  const transparent = Boolean(input.transparent);
  const format: CodeVideoFormat = transparent ? "webm" : input.format === "webm" ? "webm" : "mp4";
  const quality: CodeVideoQuality =
    input.quality === "low" ||
    input.quality === "medium" ||
    input.quality === "high" ||
    input.quality === "ultra"
      ? input.quality
      : "high";
  const durationSec = Math.round(input.durationSec * 1000) / 1000;
  const totalFrames = Math.max(1, Math.round(durationSec * fps));
  return {
    width,
    height,
    fps,
    durationSec,
    totalFrames,
    format,
    transparent,
    quality,
  };
}

export function buildCodeVideoFfmpegArgs(params: {
  readonly spec: NormalizedCodeVideoSpec;
  readonly outputPath: string;
  readonly audioPath?: string | undefined;
  readonly audioOffsetSec?: number | undefined;
  readonly audioVolume?: number | undefined;
  readonly audioFadeInSec?: number | undefined;
  readonly audioFadeOutSec?: number | undefined;
}): string[] {
  const { spec, outputPath } = params;
  const inputCodec = spec.transparent ? "png" : "mjpeg";
  const args: string[] = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "image2pipe",
    "-vcodec",
    inputCodec,
    "-framerate",
    String(spec.fps),
    "-i",
    "pipe:0",
  ];

  const hasAudio = Boolean(params.audioPath);
  if (hasAudio && params.audioPath) {
    const offset = Math.max(0, params.audioOffsetSec ?? 0);
    if (offset > 0) {
      args.push("-ss", offset.toFixed(3));
    }
    args.push("-stream_loop", "-1", "-i", params.audioPath);
  }

  args.push("-map", "0:v:0");
  if (hasAudio) {
    args.push("-map", "1:a:0");
  }

  if (spec.format === "webm") {
    const crf =
      spec.quality === "ultra"
        ? "18"
        : spec.quality === "high"
          ? "24"
          : spec.quality === "medium"
            ? "30"
            : "36";
    args.push(
      "-c:v",
      "libvpx-vp9",
      "-crf",
      crf,
      "-b:v",
      "0",
      "-deadline",
      "good",
      "-cpu-used",
      "2",
      "-pix_fmt",
      spec.transparent ? "yuva420p" : "yuv420p",
    );
    if (hasAudio) {
      args.push("-c:a", "libopus", "-b:a", "192k");
    }
  } else {
    const crf =
      spec.quality === "ultra"
        ? "14"
        : spec.quality === "high"
          ? "18"
          : spec.quality === "medium"
            ? "22"
            : "27";
    const preset = spec.quality === "ultra" ? "slow" : "medium";
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      preset,
      "-crf",
      crf,
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
    );
    if (hasAudio) {
      args.push("-c:a", "aac", "-b:a", "192k");
    }
  }

  if (hasAudio) {
    const audioFilters: string[] = [];
    const vol = clampNumber(params.audioVolume ?? 1, 0, 2);
    if (Math.abs(vol - 1) > 0.001) {
      audioFilters.push(`volume=${vol.toFixed(3)}`);
    }
    const fadeIn = Math.max(0, Math.min(spec.durationSec * 0.5, params.audioFadeInSec ?? 0));
    if (fadeIn > 0.01) {
      audioFilters.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
    }
    const fadeOut = Math.max(0, Math.min(spec.durationSec * 0.5, params.audioFadeOutSec ?? 0));
    if (fadeOut > 0.01) {
      const fadeOutStart = Math.max(0, spec.durationSec - fadeOut);
      audioFilters.push(`afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOut.toFixed(3)}`);
    }
    if (audioFilters.length > 0) {
      args.push("-af", audioFilters.join(","));
    }
    args.push("-t", spec.durationSec.toFixed(3));
  }

  args.push(outputPath);
  return args;
}

function canonicalizePath(targetPath: string): string {
  const abs = path.resolve(targetPath);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

/**
 * Resolves a workspace-relative path safely, preventing directory traversal outside `rootDir`.
 * Canonicalizes macOS/Linux symlinks (e.g. `/var` -> `/private/var`) on both sides.
 */
function resolveWithinRoot(rootDir: string, relOrAbs: string): string {
  const absRoot = canonicalizePath(rootDir);
  const candidate = path.isAbsolute(relOrAbs)
    ? canonicalizePath(relOrAbs)
    : path.resolve(absRoot, relOrAbs);
  const rel = path.relative(absRoot, candidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new CodeVideoValidationError(`Path escapes workspace root: ${relOrAbs}`);
  }
  return candidate;
}

async function startAssetHttpServer(params: {
  readonly entryHtml: string;
  readonly workspaceRoot?: string | undefined;
}): Promise<{ server: Server; entryUrl: string }> {
  const absRoot = params.workspaceRoot ? path.resolve(params.workspaceRoot) : null;
  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const rawUrl = req.url ?? "/";
        const urlPath = decodeURIComponent(rawUrl.split("?")[0] ?? "/");
        if (urlPath === "/" || urlPath === "/__dp_entry.html") {
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          });
          res.end(params.entryHtml);
          return;
        }
        if (!absRoot) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }
        const stripped = urlPath.replace(/^\/+/, "");
        const resolved = path.resolve(absRoot, stripped);
        const rel = path.relative(absRoot, resolved);
        if (rel.startsWith("..") || path.isAbsolute(rel)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }
        const content = await readFile(resolved);
        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream",
          "Cache-Control": "no-store",
        });
        res.end(content);
      } catch {
        res.writeHead(404);
        res.end("Not Found");
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("Failed to bind local code-video asset server.");
  }
  return {
    server,
    entryUrl: `http://127.0.0.1:${addr.port}/__dp_entry.html`,
  };
}

async function launchHeadlessChrome(params: {
  readonly chromeBin: string;
  readonly userDataDir: string;
  readonly width: number;
  readonly height: number;
}): Promise<{ proc: ChildProcess; wsPort: number }> {
  const proc = spawn(
    params.chromeBin,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      "--remote-debugging-address=127.0.0.1",
      `--user-data-dir=${params.userDataDir}`,
      `--window-size=${params.width},${params.height}`,
      "--force-device-scale-factor=1",
      "--hide-scrollbars",
      "--mute-audio",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--disable-sync",
      "--autoplay-policy=no-user-gesture-required",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );

  const wsPort = await new Promise<number>((resolve, reject) => {
    let stderrBuf = "";
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for headless Chrome DevTools port.\n${stderrBuf}`));
    }, 15_000);

    const onData = (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf8");
      const match = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(stderrBuf);
      if (match?.[1]) {
        cleanup();
        resolve(Number.parseInt(match[1], 10));
      }
    };
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`Headless Chrome exited prematurely (code=${code}).\n${stderrBuf}`));
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      clearTimeout(timeout);
      proc.stderr?.off("data", onData);
      proc.off("exit", onExit);
      proc.off("error", onError);
    };

    proc.stderr?.on("data", onData);
    proc.once("exit", onExit);
    proc.once("error", onError);
  });

  return { proc, wsPort };
}

async function resolvePageTargetWsUrl(port: number): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!res.ok) {
    throw new Error(`Failed to query Chrome DevTools targets (HTTP ${res.status}).`);
  }
  const targets = (await res.json()) as Array<{
    type?: string;
    webSocketDebuggerUrl?: string;
  }>;
  const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
  if (!page?.webSocketDebuggerUrl) {
    throw new Error("No inspectable Chrome page target found.");
  }
  return page.webSocketDebuggerUrl;
}

const STEP_DRIVER_INSTALL_EXPR = `(() => {
  const hook =
    typeof window.__dpRenderAt === "function"
      ? window.__dpRenderAt
      : typeof window.__seek === "function"
        ? window.__seek
        : typeof window.renderAt === "function"
          ? window.renderAt
          : null;
  if (hook) {
    window.__dpDriveMode = "hook";
    window.__dpStep = async (t, meta) => {
      await hook(t, meta);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    };
    return "hook";
  }
  window.__dpDriveMode = "css-animations";
  window.__dpStep = async (t) => {
    const ms = t * 1000;
    const anims = typeof document.getAnimations === "function" ? document.getAnimations() : [];
    for (const anim of anims) {
      try {
        anim.pause();
        anim.currentTime = ms;
      } catch {}
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  };
  return "css-animations";
})()`;

const WAIT_READY_EXPR = `(async () => {
  if (document.fonts && document.fonts.ready) {
    try { await document.fonts.ready; } catch {}
  }
  const imgs = Array.from(document.images || []);
  await Promise.all(
    imgs.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => resolve();
        img.addEventListener("load", done, { once: true });
        img.addEventListener("error", done, { once: true });
        setTimeout(done, 4000);
      });
    }),
  );
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return true;
})()`;

async function killProcessGracefully(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.exitCode !== null || proc.killed) return;
  try {
    proc.kill("SIGTERM");
  } catch {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Already gone.
      }
      resolve();
    }, 2000);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * Renders a deterministic single-file HTML animation (HTML / CSS / SVG / Canvas / WebGL / Three.js)
 * into a frame-accurate MP4 or transparent WebM video using local headless Chrome (via native CDP)
 * streamed directly into local FFmpeg with zero temporary frame files on disk.
 */
export async function renderCodeAnimationToVideo(
  input: RenderCodeVideoInput,
): Promise<RenderCodeVideoResult> {
  const startedAt = Date.now();
  const spec = validateCodeVideoInput(input);

  const chromeBin = resolveChromeBinary(input.chromePath);
  if (!chromeBin) {
    throw new ChromeUnavailableError();
  }
  const ffmpegBin = input.ffmpegPath ?? (await resolveFfmpegBinary());
  if (!ffmpegBin) {
    throw new FfmpegUnavailableError();
  }

  let entryHtml: string;
  let effectiveRoot = input.workspaceRoot;
  if (typeof input.html === "string" && input.html.trim().length > 0) {
    entryHtml = input.html;
  } else if (input.htmlPath) {
    const resolvedHtml = input.workspaceRoot
      ? resolveWithinRoot(input.workspaceRoot, input.htmlPath)
      : path.resolve(input.htmlPath);
    entryHtml = await readFile(resolvedHtml, "utf8");
    if (!effectiveRoot) {
      effectiveRoot = path.dirname(resolvedHtml);
    }
  } else {
    throw new CodeVideoValidationError("Either `html` or `htmlPath` is required.");
  }

  let resolvedAudioPath: string | undefined;
  if (input.audioPath) {
    resolvedAudioPath = input.workspaceRoot
      ? resolveWithinRoot(input.workspaceRoot, input.audioPath)
      : path.resolve(input.audioPath);
  }

  const finalOutAbs = path.resolve(input.outputPath);
  await mkdir(path.dirname(finalOutAbs), { recursive: true });
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "loom-code-video-"));
  const chromeProfileDir = path.join(tempDir, "chrome-profile");
  const tmpVideoPath = path.join(
    path.dirname(finalOutAbs),
    `.${path.basename(finalOutAbs)}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${spec.format}`,
  );

  let httpServer: Server | null = null;
  let chromeProc: ChildProcess | null = null;
  let cdp: CdpClient | null = null;
  let ffmpegProc: ChildProcess | null = null;

  const checkAborted = () => {
    if (input.signal?.aborted) {
      throw new Error("Code video render aborted");
    }
  };

  try {
    input.onProgress?.({
      phase: "launching",
      frame: 0,
      totalFrames: spec.totalFrames,
      progress: 0.02,
    });
    checkAborted();

    const served = await startAssetHttpServer({ entryHtml, workspaceRoot: effectiveRoot });
    httpServer = served.server;

    const launched = await launchHeadlessChrome({
      chromeBin,
      userDataDir: chromeProfileDir,
      width: spec.width,
      height: spec.height,
    });
    chromeProc = launched.proc;
    checkAborted();

    const wsUrl = await resolvePageTargetWsUrl(launched.wsPort);
    cdp = await CdpClient.connect(wsUrl, { timeoutMs: 10_000 });

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: spec.width,
      height: spec.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    if (spec.transparent) {
      await cdp.send("Emulation.setDefaultBackgroundColorOverride", {
        color: { r: 0, g: 0, b: 0, a: 0 },
      });
    }

    const loadDone = cdp.waitForEvent("Page.loadEventFired", { timeoutMs: 20_000 });
    await cdp.send("Page.navigate", { url: served.entryUrl });
    await loadDone;
    checkAborted();

    await cdp.send(
      "Runtime.evaluate",
      { expression: WAIT_READY_EXPR, awaitPromise: true, returnByValue: true },
      { timeoutMs: 15_000 },
    );

    const modeRes = await cdp.send<{
      result?: { value?: string };
      exceptionDetails?: { text?: string };
    }>("Runtime.evaluate", {
      expression: STEP_DRIVER_INSTALL_EXPR,
      returnByValue: true,
    });
    if (modeRes.exceptionDetails) {
      throw new Error(
        `Failed to initialize animation driver: ${modeRes.exceptionDetails.text ?? "script error"}`,
      );
    }
    const driveMode: CodeVideoDriveMode =
      modeRes.result?.value === "hook" ? "hook" : "css-animations";

    const ffmpegArgs = buildCodeVideoFfmpegArgs({
      spec,
      outputPath: tmpVideoPath,
      audioPath: resolvedAudioPath,
      audioOffsetSec: input.audioOffsetSec,
      audioVolume: input.audioVolume,
      audioFadeInSec: input.audioFadeInSec,
      audioFadeOutSec: input.audioFadeOutSec,
    });

    ffmpegProc = spawn(ffmpegBin, ffmpegArgs, { stdio: ["pipe", "ignore", "pipe"] });
    let ffmpegStderr = "";
    ffmpegProc.stderr?.on("data", (chunk: Buffer) => {
      ffmpegStderr += chunk.toString("utf8");
    });
    ffmpegProc.stdin?.on("error", () => {
      // Handled via ffmpeg exit promise below.
    });

    const ffmpegExitPromise = new Promise<void>((resolve, reject) => {
      ffmpegProc?.once("error", reject);
      ffmpegProc?.once("close", (code) => {
        if (code === 0) resolve();
        else
          reject(
            new Error(
              `FFmpeg exited with code ${code}${ffmpegStderr.trim() ? `: ${ffmpegStderr.trim()}` : ""}`,
            ),
          );
      });
    });

    const captureParams: Record<string, unknown> = spec.transparent
      ? { format: "png", fromSurface: true }
      : { format: "jpeg", quality: 94, fromSurface: true };

    for (let frame = 0; frame < spec.totalFrames; frame += 1) {
      checkAborted();
      const timeSec = Math.round((frame / spec.fps) * 1_000_000) / 1_000_000;
      const metaJson = JSON.stringify({
        frame,
        totalFrames: spec.totalFrames,
        fps: spec.fps,
        durationSec: spec.durationSec,
        width: spec.width,
        height: spec.height,
      });

      const stepRes = await cdp.send<{
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>(
        "Runtime.evaluate",
        {
          expression: `window.__dpStep(${timeSec}, ${metaJson})`,
          awaitPromise: true,
        },
        { timeoutMs: 15_000 },
      );
      if (stepRes.exceptionDetails) {
        const detail =
          stepRes.exceptionDetails.exception?.description ||
          stepRes.exceptionDetails.text ||
          "Animation frame evaluation threw an exception";
        throw new Error(`Animation error at frame ${frame} (${timeSec.toFixed(3)}s): ${detail}`);
      }

      const shot = await cdp.send<{ data?: string }>("Page.captureScreenshot", captureParams, {
        timeoutMs: 15_000,
      });
      if (!shot.data) {
        throw new Error(`Empty screenshot returned at frame ${frame}`);
      }
      const frameBytes = Buffer.from(shot.data, "base64");

      if (!ffmpegProc.stdin || ffmpegProc.stdin.destroyed) {
        throw new Error(
          `FFmpeg stdin closed unexpectedly at frame ${frame}${ffmpegStderr.trim() ? `: ${ffmpegStderr.trim()}` : ""}`,
        );
      }
      const canContinue = ffmpegProc.stdin.write(frameBytes);
      if (!canContinue) {
        await once(ffmpegProc.stdin, "drain");
      }

      if (
        frame === 0 ||
        frame === spec.totalFrames - 1 ||
        frame % Math.max(1, Math.floor(spec.fps / 2)) === 0
      ) {
        input.onProgress?.({
          phase: "rendering",
          frame: frame + 1,
          totalFrames: spec.totalFrames,
          progress: 0.05 + ((frame + 1) / spec.totalFrames) * 0.85,
        });
      }
    }

    input.onProgress?.({
      phase: "encoding",
      frame: spec.totalFrames,
      totalFrames: spec.totalFrames,
      progress: 0.94,
    });

    ffmpegProc.stdin?.end();
    await ffmpegExitPromise;

    const info = await stat(tmpVideoPath);
    if (info.size <= 0) {
      throw new Error("Rendered video file is empty.");
    }
    await rename(tmpVideoPath, finalOutAbs);

    input.onProgress?.({
      phase: "done",
      frame: spec.totalFrames,
      totalFrames: spec.totalFrames,
      progress: 1,
    });

    return {
      ok: true,
      outputPath: finalOutAbs,
      format: spec.format,
      width: spec.width,
      height: spec.height,
      fps: spec.fps,
      durationSec: spec.durationSec,
      totalFrames: spec.totalFrames,
      bytes: info.size,
      driveMode,
      transparent: spec.transparent,
      renderMs: Date.now() - startedAt,
    };
  } catch (err) {
    await rm(tmpVideoPath, { force: true }).catch(() => undefined);
    throw err;
  } finally {
    if (cdp) {
      try {
        cdp.close();
      } catch {
        // Ignore close error.
      }
    }
    await killProcessGracefully(ffmpegProc);
    await killProcessGracefully(chromeProc);
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer?.close(() => resolve()));
    }
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
