import type { ChildProcess } from "node:child_process";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { LoomCanvasStore } from "./canvas-store.js";
import type { StartVideoExportInput, VideoExportJobSnapshot } from "./video-export-args.js";
import {
  buildFfmpegExportArgs,
  clampVideoExportNumber,
  decodeValidatedPngOverlay,
  FfmpegUnavailableError,
  VideoExportBusyError,
  validateVideoExportInput,
} from "./video-export-args.js";
import { resolveFfmpegBinary } from "./web-design/video-hydrator.js";

export type {
  BuildExportArgsContext,
  StartVideoExportInput,
  VideoExportClipInput,
  VideoExportJobSnapshot,
  VideoExportOptionsInput,
  VideoExportProjectInput,
  VideoExportTrackInput,
} from "./video-export-args.js";
export {
  buildFfmpegExportArgs,
  FfmpegUnavailableError,
  VideoExportBusyError,
  VideoExportValidationError,
} from "./video-export-args.js";

const execFileAsync = promisify(execFile);
const MAX_CONCURRENT_VIDEO_EXPORTS = 3;

interface InternalJob {
  agentId: string;
  snapshot: VideoExportJobSnapshot;
  process: ChildProcess | null;
  tempDir: string | null;
  tmpOutputAbs: string | null;
  createdAt: number;
  done: Promise<VideoExportJobSnapshot>;
  resolveDone: (snap: VideoExportJobSnapshot) => void;
  listeners: Set<(snap: VideoExportJobSnapshot) => void>;
}

async function resolveFfprobeBinary(ffmpegBin: string): Promise<string | null> {
  const dir = path.dirname(ffmpegBin);
  const candidate =
    dir && dir !== "."
      ? path.join(dir, path.basename(ffmpegBin).replace(/ffmpeg/i, "ffprobe"))
      : "ffprobe";
  const checks = [candidate, "/opt/homebrew/bin/ffprobe", "/usr/local/bin/ffprobe", "ffprobe"];
  for (const item of checks) {
    try {
      if (item.includes(path.sep)) {
        await access(item);
        return item;
      }
      await execFileAsync(item, ["-version"], { timeout: 3000 });
      return item;
    } catch {}
  }
  return null;
}

async function probeHasAudioStream(
  ffprobeBin: string | null,
  ffmpegBin: string,
  filePath: string,
): Promise<boolean> {
  if (ffprobeBin) {
    try {
      const { stdout } = await execFileAsync(
        ffprobeBin,
        [
          "-v",
          "error",
          "-select_streams",
          "a",
          "-show_entries",
          "stream=index",
          "-of",
          "csv=p=0",
          filePath,
        ],
        { timeout: 5000 },
      );
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }
  try {
    await execFileAsync(ffmpegBin, ["-hide_banner", "-i", filePath], { timeout: 5000 });
    return false;
  } catch (err) {
    const stderr =
      err && typeof err === "object" && "stderr" in err && typeof err.stderr === "string"
        ? err.stderr
        : "";
    return /Stream #\d+:\d+(?:\[[^\]]*\])?(?:\([^)]*\))?:\s*Audio:/i.test(stderr);
  }
}

export class LoomVideoExportManager {
  private readonly canvasStore: LoomCanvasStore;
  private readonly jobs = new Map<string, InternalJob>();

  constructor(deps: { canvasStore: LoomCanvasStore }) {
    this.canvasStore = deps.canvasStore;
  }

  private emitSnapshot(job: InternalJob): void {
    const copy = { ...job.snapshot };
    for (const listener of job.listeners) {
      try {
        listener(copy);
      } catch {
        // Isolate subscriber errors from export lifecycle.
      }
    }
  }

  private pruneOldJobs(): void {
    const cutoff = Date.now() - 15 * 60_000;
    for (const [id, job] of this.jobs.entries()) {
      if (
        job.createdAt < cutoff &&
        job.snapshot.status !== "queued" &&
        job.snapshot.status !== "running"
      ) {
        this.jobs.delete(id);
      }
    }
  }

  async startJob(agentId: string, spec: StartVideoExportInput): Promise<VideoExportJobSnapshot> {
    this.pruneOldJobs();
    validateVideoExportInput(spec);
    let runningCount = 0;
    for (const existing of this.jobs.values()) {
      if (existing.snapshot.status === "queued" || existing.snapshot.status === "running") {
        runningCount += 1;
      }
    }
    if (runningCount >= MAX_CONCURRENT_VIDEO_EXPORTS) {
      throw new VideoExportBusyError();
    }
    const ffmpegBin = await resolveFfmpegBinary();
    if (!ffmpegBin) {
      throw new FfmpegUnavailableError();
    }
    const ffprobeBin = await resolveFfprobeBinary(ffmpegBin);

    const outputAbsPath = await this.canvasStore.resolveSafeFilePath(agentId, spec.outputPath);
    await mkdir(path.dirname(outputAbsPath), { recursive: true });

    const resolvedPaths = new Map<string, string>();
    const hasAudioByPath = new Map<string, boolean>();
    for (const clip of spec.project.clips) {
      if (!clip.path || clip.kind === "text") continue;
      let abs = resolvedPaths.get(clip.path);
      if (!abs) {
        abs = await this.canvasStore.resolveSafeFilePath(agentId, clip.path);
        resolvedPaths.set(clip.path, abs);
      }
      if ((clip.kind === "video" || clip.kind === "audio") && !hasAudioByPath.has(abs)) {
        hasAudioByPath.set(abs, await probeHasAudioStream(ffprobeBin, ffmpegBin, abs));
      }
    }

    const decodedOverlays: Array<{ clipId: string; safeName: string; bytes: Buffer }> = [];
    if (spec.textOverlays) {
      for (const [clipId, base64] of Object.entries(spec.textOverlays)) {
        if (!base64) continue;
        const safeName = clipId.replace(/[^A-Za-z0-9_-]+/g, "_") || "text";
        decodedOverlays.push({
          clipId,
          safeName,
          bytes: decodeValidatedPngOverlay(clipId, base64),
        });
      }
    }

    const tempDir = await mkdtemp(path.join(os.tmpdir(), "loom-video-export-"));
    const textPngPaths = new Map<string, string>();
    const jobId = `vexp-${randomUUID().slice(0, 12)}`;
    const ext = path.extname(outputAbsPath) || `.${spec.options.format}`;
    const tmpOutputAbs = path.join(path.dirname(outputAbsPath), `.loom-export-${jobId}${ext}`);

    let builtExport: ReturnType<typeof buildFfmpegExportArgs>;
    try {
      for (const overlay of decodedOverlays) {
        const pngAbs = path.join(tempDir, `${overlay.safeName}.png`);
        await writeFile(pngAbs, overlay.bytes);
        textPngPaths.set(overlay.clipId, pngAbs);
      }
      builtExport = buildFfmpegExportArgs({
        spec,
        resolvedPaths,
        hasAudioByPath,
        textPngPaths,
        outputAbsPath: tmpOutputAbs,
      });
    } catch (err) {
      try {
        await rm(tempDir, { recursive: true, force: true });
      } catch {
        // Best-effort temp dir cleanup on pre-spawn error.
      }
      throw err;
    }
    const { args, totalDuration, width, height } = builtExport;

    let resolveDone!: (snap: VideoExportJobSnapshot) => void;
    const done = new Promise<VideoExportJobSnapshot>((resolve) => {
      resolveDone = resolve;
    });
    const job: InternalJob = {
      agentId,
      snapshot: {
        ok: true,
        jobId,
        status: "running",
        progress: 0.02,
        width,
        height,
        duration: totalDuration,
      },
      process: null,
      tempDir,
      tmpOutputAbs,
      createdAt: Date.now(),
      done,
      resolveDone,
      listeners: new Set(),
    };
    this.jobs.set(jobId, job);

    const child = spawn(ffmpegBin, args, { stdio: ["ignore", "pipe", "pipe"] });
    job.process = child;

    let stderrTail = "";
    let stdoutBuf = "";

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("out_time_us=")) {
          const micros = Number(line.slice("out_time_us=".length));
          if (Number.isFinite(micros) && totalDuration > 0) {
            const pct = clampVideoExportNumber(micros / 1_000_000 / totalDuration, 0.02, 0.98);
            if (
              job.snapshot.status === "running" &&
              Math.abs(pct - job.snapshot.progress) >= 0.01
            ) {
              job.snapshot = { ...job.snapshot, progress: pct };
              this.emitSnapshot(job);
            }
          }
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString("utf8")}`.slice(-1800);
    });

    child.on("error", (err) => {
      if (job.snapshot.status === "cancelled") return;
      job.snapshot = {
        ...job.snapshot,
        status: "failed",
        error: err.message,
      };
      this.emitSnapshot(job);
      void this.cleanupJobArtifacts(job);
      job.resolveDone({ ...job.snapshot });
    });

    child.on("close", async (code) => {
      job.process = null;
      if (job.snapshot.status === "cancelled") {
        await this.cleanupJobArtifacts(job);
        this.emitSnapshot(job);
        job.resolveDone({ ...job.snapshot });
        return;
      }
      if (code === 0) {
        try {
          await rename(tmpOutputAbs, outputAbsPath);
          const info = await stat(outputAbsPath);
          this.canvasStore.notifyChanged(agentId);
          job.snapshot = {
            ...job.snapshot,
            status: "complete",
            progress: 1,
            exportedPath: spec.outputPath,
            size: info.size,
          };
        } catch (err) {
          job.snapshot = {
            ...job.snapshot,
            status: "failed",
            error: err instanceof Error ? err.message : String(err),
          };
        }
      } else {
        job.snapshot = {
          ...job.snapshot,
          status: "failed",
          error:
            stderrTail.trim().split("\n").slice(-3).join(" | ") ||
            `FFmpeg exited with code ${code}`,
        };
      }
      await this.cleanupJobArtifacts(job, job.snapshot.status === "complete");
      this.emitSnapshot(job);
      job.resolveDone({ ...job.snapshot });
    });

    return { ...job.snapshot };
  }

  private async cleanupJobArtifacts(job: InternalJob, keepRenamedOutput = false): Promise<void> {
    if (job.tempDir) {
      try {
        await rm(job.tempDir, { recursive: true, force: true });
      } catch {
        // Best-effort temp cleanup.
      }
      job.tempDir = null;
    }
    if (!keepRenamedOutput && job.tmpOutputAbs) {
      try {
        await unlink(job.tmpOutputAbs);
      } catch {
        // Best-effort temp output cleanup.
      }
    }
    job.tmpOutputAbs = null;
  }

  getJob(agentId: string, jobId: string): VideoExportJobSnapshot | null {
    const job = this.jobs.get(jobId);
    if (!job || job.agentId !== agentId) return null;
    return { ...job.snapshot };
  }

  subscribeJob(
    agentId: string,
    jobId: string,
    listener: (snap: VideoExportJobSnapshot) => void,
  ): (() => void) | null {
    const job = this.jobs.get(jobId);
    if (!job || job.agentId !== agentId) return null;
    listener({ ...job.snapshot });
    if (
      job.snapshot.status === "complete" ||
      job.snapshot.status === "failed" ||
      job.snapshot.status === "cancelled"
    ) {
      return () => undefined;
    }
    job.listeners.add(listener);
    return () => {
      job.listeners.delete(listener);
    };
  }

  async waitForJob(
    agentId: string,
    jobId: string,
    options?: { signal?: AbortSignal | undefined; timeoutMs?: number | undefined },
  ): Promise<VideoExportJobSnapshot | null> {
    const job = this.jobs.get(jobId);
    if (!job || job.agentId !== agentId) return null;
    if (
      job.snapshot.status === "complete" ||
      job.snapshot.status === "failed" ||
      job.snapshot.status === "cancelled"
    ) {
      return { ...job.snapshot };
    }
    const signal = options?.signal;
    const onAbort = () => {
      void this.cancelJob(agentId, jobId);
    };
    if (signal) {
      if (signal.aborted) {
        await this.cancelJob(agentId, jobId);
        return { ...job.snapshot };
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutMs = options?.timeoutMs ?? 120_000;
      const timeoutPromise = new Promise<VideoExportJobSnapshot>((resolve) => {
        timer = setTimeout(() => {
          void this.cancelJob(agentId, jobId).then(() =>
            resolve({
              ...job.snapshot,
              status: "failed",
              error: "Video export timed out",
            }),
          );
        }, timeoutMs);
      });
      return await Promise.race([job.done, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async cancelJob(agentId: string, jobId: string): Promise<VideoExportJobSnapshot | null> {
    const job = this.jobs.get(jobId);
    if (!job || job.agentId !== agentId) return null;
    if (job.snapshot.status === "queued" || job.snapshot.status === "running") {
      job.snapshot = { ...job.snapshot, status: "cancelled" };
      const hadProcess = Boolean(job.process);
      job.process?.kill("SIGTERM");
      if (!hadProcess) {
        await this.cleanupJobArtifacts(job, false);
      }
      this.emitSnapshot(job);
      job.resolveDone({ ...job.snapshot });
    }
    return { ...job.snapshot };
  }

  dispose(): void {
    for (const job of this.jobs.values()) {
      job.process?.kill("SIGTERM");
      job.listeners.clear();
      void this.cleanupJobArtifacts(job);
    }
    this.jobs.clear();
  }
}
