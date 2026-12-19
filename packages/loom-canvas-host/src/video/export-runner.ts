import { pickLocaleText } from "../locale-utils";
import { buildLoomFileUrl } from "../loom-file-url";
import type { LoomPanelToastAdapter } from "../panels/shared";
import { arrayBufferToBase64Chunked } from "../panels/shared";
import { dispatchVideoExportedToCanvas, isTimelineManifestPath, videoDisplayName } from "./runtime";
import { exportProjectClientFallback, renderTextClipToPngBase64 } from "./text-overlay-renderer";
import type { LoomVideoExportJobStatus, LoomVideoExportOptions, LoomVideoProject } from "./types";

export interface VideoExportPortLike {
  writeBase64File(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }): Promise<unknown>;
  startVideoExport?(input: {
    agentId: string;
    serverId?: string | undefined;
    project: LoomVideoProject;
    outputPath: string;
    options: LoomVideoExportOptions;
    textOverlays?: Record<string, string> | undefined;
  }): Promise<{ ok: true; jobId: string }>;
  getVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
  }): Promise<LoomVideoExportJobStatus>;
  subscribeVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
    signal?: AbortSignal | undefined;
    onUpdate: (status: LoomVideoExportJobStatus) => void;
  }): Promise<LoomVideoExportJobStatus>;
}

export function buildIncrementalVideoExportPath(
  sourcePath: string,
  filename: string,
  customStem?: string,
): string {
  const normalized = sourcePath.replace(/\\/g, "/");
  const isManifest = isTimelineManifestPath(normalized);
  const lastSlash = normalized.lastIndexOf("/");
  const dir = isManifest ? "outputs/videos" : lastSlash >= 0 ? normalized.slice(0, lastSlash) : "";
  const extMatch = filename.match(/(\.[a-z0-9]+)$/i);
  const ext = extMatch?.[1]?.toLowerCase() || ".mp4";
  const sourceLeaf =
    customStem ||
    (lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized).replace(
      /(\.timeline\.json|\.[^.]+)$/i,
      "",
    );
  const cleanStem =
    (sourceLeaf || "video")
      .replace(/-edit-\d{6,}$/i, "")
      .replace(/[^A-Za-z0-9._\u4e00-\u9fff-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "video";
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, "")
    .slice(0, 14);
  const outName = `${cleanStem}-edit-${stamp}${ext}`;
  return dir ? `${dir}/${outName}` : `outputs/videos/${outName}`;
}

export async function executeVideoExport(params: {
  mode: "canvas" | "download";
  agentId: string;
  serverId?: string | undefined;
  projectId: string;
  filePath: string;
  fileName: string;
  readOnly?: boolean | undefined;
  locale?: string | undefined;
  timelineTitle?: string | undefined;
  sourceNodeId?: string | undefined;
  stillTime: number;
  project: LoomVideoProject;
  options: LoomVideoExportOptions;
  videoPort: VideoExportPortLike;
  abortController: AbortController;
  onJobId: (jobId: string) => void;
  onProgress: (progress: number) => void;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}): Promise<"done" | "cancelled"> {
  const { mode, agentId, serverId, projectId, filePath, fileName, locale, options, project } =
    params;
  const isEn = !String(locale || "")
    .toLowerCase()
    .startsWith("zh");

  if (mode === "canvas" && params.readOnly) {
    throw new Error(
      pickLocaleText(
        locale,
        "当前为只读权限，无法保存到共享画布",
        "Read-only permission: cannot save to shared canvas",
      ),
    );
  }
  if (project.clips.length === 0) {
    throw new Error(
      pickLocaleText(locale, "请先添加素材到时间轴", "Add clips to the timeline first"),
    );
  }

  const ext = options.format === "png" ? "png" : options.format === "webm" ? "webm" : "mp4";
  const mimeType =
    options.format === "png" ? "image/png" : options.format === "webm" ? "video/webm" : "video/mp4";
  const displayTitle =
    params.timelineTitle ||
    fileName.replace(/(\.(?:timeline|clip|video-edit)\.json|\.[^.]+)$/i, "") ||
    videoDisplayName(filePath, locale);
  const outputPath = buildIncrementalVideoExportPath(
    filePath,
    `video-edit.${ext}`,
    params.timelineTitle,
  );

  const textOverlays: Record<string, string> = {};
  for (const clip of project.clips) {
    if (clip.kind === "text") {
      const b64 = renderTextClipToPngBase64(
        clip,
        options.width,
        options.height,
        project.settings.width,
      );
      if (b64) textOverlays[clip.id] = b64;
    }
  }

  const finalizeExportedFile = async (exportedPath: string, overrideMimeType?: string) => {
    const resolvedMimeType = overrideMimeType ?? mimeType;
    if (mode === "canvas") {
      const leafTitle =
        exportedPath
          .split("/")
          .at(-1)
          ?.replace(/\.[^.]+$/, "") || `${displayTitle} (Edit)`;
      dispatchVideoExportedToCanvas({
        agentId,
        projectId,
        sourceVideoPath: filePath,
        ...(params.sourceNodeId ? { sourceNodeId: params.sourceNodeId } : {}),
        exportedPath,
        title: leafTitle,
        mimeType: resolvedMimeType,
        width: options.width,
        height: options.height,
        createdAt: Date.now(),
      });
      params.onSaved?.();
      params.toast?.success?.(
        resolvedMimeType.startsWith("image/")
          ? isEn
            ? "Saved frame snapshot to canvas"
            : "已将当前帧存回画布"
          : isEn
            ? "Saved edited video to canvas"
            : "已将剪辑成品存回画布",
      );
    } else {
      const url = buildLoomFileUrl(agentId, exportedPath, serverId);
      const a = document.createElement("a");
      a.href = url;
      a.download = exportedPath.split("/").at(-1) || `video-edit.${ext}`;
      a.click();
      params.toast?.success?.(isEn ? "Exported video downloaded" : "视频已导出并开始下载");
    }
  };

  if (params.videoPort.startVideoExport && params.videoPort.getVideoExportJob) {
    try {
      const { jobId } = await params.videoPort.startVideoExport({
        agentId,
        ...(serverId !== undefined ? { serverId } : {}),
        project,
        outputPath,
        options: { ...options, stillTime: params.stillTime },
        textOverlays,
      });
      params.onJobId(jobId);

      if (params.videoPort.subscribeVideoExportJob) {
        try {
          const finalStatus = await params.videoPort.subscribeVideoExportJob({
            agentId,
            ...(serverId !== undefined ? { serverId } : {}),
            jobId,
            signal: params.abortController.signal,
            onUpdate: (snap) => {
              if (snap.status === "running" || snap.status === "queued") {
                params.onProgress(snap.progress || 0.05);
              }
            },
          });
          if (params.abortController.signal.aborted || finalStatus.status === "cancelled") {
            return "cancelled";
          }
          if (finalStatus.status === "failed") {
            throw new Error(finalStatus.error || "FFmpeg export failed");
          }
          if (finalStatus.status === "complete") {
            await finalizeExportedFile(finalStatus.exportedPath || outputPath);
            return "done";
          }
        } catch (sseErr) {
          if (
            params.abortController.signal.aborted ||
            (sseErr instanceof DOMException && sseErr.name === "AbortError")
          ) {
            return "cancelled";
          }
          // Fall through to polling if SSE drops mid-stream.
        }
      }

      while (true) {
        if (params.abortController.signal.aborted) return "cancelled";
        await new Promise((r) => window.setTimeout(r, 350));
        if (params.abortController.signal.aborted) return "cancelled";
        const status = await params.videoPort.getVideoExportJob({
          agentId,
          ...(serverId !== undefined ? { serverId } : {}),
          jobId,
        });
        if (status.status === "cancelled") return "cancelled";
        if (status.status === "failed") {
          throw new Error(status.error || "FFmpeg export failed");
        }
        if (status.status === "complete") {
          await finalizeExportedFile(status.exportedPath || outputPath);
          return "done";
        }
        params.onProgress(status.progress || 0.05);
      }
    } catch (err) {
      if (
        params.abortController.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return "cancelled";
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (!/FFMPEG_UNAVAILABLE|not available/i.test(msg)) {
        throw err;
      }
    }
  }

  const result = await exportProjectClientFallback(
    project,
    (p) => buildLoomFileUrl(agentId, p, serverId),
    { ...options, stillTime: params.stillTime },
    params.onProgress,
    params.abortController.signal,
  );

  if (mode === "canvas") {
    const buf = await result.blob.arrayBuffer();
    const b64 = arrayBufferToBase64Chunked(buf);
    const fallbackPath = buildIncrementalVideoExportPath(
      filePath,
      `video-edit.${result.extension}`,
      params.timelineTitle,
    );
    await params.videoPort.writeBase64File({
      agentId,
      ...(serverId !== undefined ? { serverId } : {}),
      path: fallbackPath,
      base64: b64,
    });
    await finalizeExportedFile(
      fallbackPath,
      result.blob.type ||
        (result.extension === "png"
          ? "image/png"
          : result.extension === "webm"
            ? "video/webm"
            : "video/mp4"),
    );
  } else {
    const dlUrl = URL.createObjectURL(result.blob);
    const a = document.createElement("a");
    a.href = dlUrl;
    a.download = `${displayTitle}-edit.${result.extension}`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1000);
    params.toast?.success?.(isEn ? "Exported video downloaded" : "视频已导出并开始下载");
  }
  return "done";
}
