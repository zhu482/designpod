import React from "react";
import { arrayBufferToBase64Chunked } from "../panels/shared";
import { importCaptionsToProject, parseSrtOrVtt } from "./engine";
import { inferMimeForPath } from "./media-probe";
import type { LoomProjectMediaItem, LoomTimelineManifest } from "./runtime";
import type { LoomVideoProject } from "./types";

export function parseTimelineManifestContent(
  content: string,
  fallbackTitle: string,
): LoomTimelineManifest | null {
  try {
    const rawParsed = JSON.parse(content) as Record<string, unknown> | null;
    if (!rawParsed || typeof rawParsed !== "object") return null;
    if (rawParsed.kind === "loom-timeline-manifest" && Array.isArray(rawParsed.clips)) {
      return rawParsed as unknown as LoomTimelineManifest;
    }
    const nested =
      rawParsed.clipTimeline && typeof rawParsed.clipTimeline === "object"
        ? (rawParsed.clipTimeline as Record<string, unknown>)
        : rawParsed;
    if (!Array.isArray(nested.clips)) return null;
    return {
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: typeof rawParsed.nodeId === "string" ? rawParsed.nodeId : "",
      title:
        typeof rawParsed.title === "string" && rawParsed.title.trim()
          ? rawParsed.title.trim()
          : fallbackTitle,
      width: typeof nested.width === "number" && nested.width > 0 ? nested.width : 1920,
      height: typeof nested.height === "number" && nested.height > 0 ? nested.height : 1080,
      clips: nested.clips as LoomTimelineManifest["clips"],
      ...(Array.isArray(nested.trackStates)
        ? { trackStates: nested.trackStates as LoomTimelineManifest["trackStates"] }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Provides a 120fps rAF-throttled pointer-resize helper that automatically detaches
 * window listeners and cancels pending animation frames if the workspace unmounts mid-drag.
 */
export function useRafPanelResize() {
  const cleanupRef = React.useRef<(() => void) | null>(null);

  React.useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    },
    [],
  );

  return React.useCallback(
    (ev: React.PointerEvent<HTMLDivElement>, onDrag: (moveEv: PointerEvent) => void) => {
      ev.preventDefault();
      cleanupRef.current?.();
      let latestEv: PointerEvent | null = null;
      let rafId: number | null = null;
      const flush = () => {
        rafId = null;
        if (latestEv) onDrag(latestEv);
      };
      const onMove = (m: PointerEvent) => {
        latestEv = m;
        if (rafId === null) rafId = window.requestAnimationFrame(flush);
      };
      const detach = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      };
      const onUp = () => {
        cleanupRef.current = null;
        detach();
        if (latestEv) onDrag(latestEv);
      };
      cleanupRef.current = detach;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [],
  );
}

export async function uploadStudioMediaFiles(params: {
  files: FileList;
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  videoPort: {
    writeBase64File(input: {
      agentId: string;
      serverId?: string | undefined;
      path: string;
      base64: string;
    }): Promise<unknown>;
  };
  target?: { trackId?: string; startSec?: number; overlayIfOccupied?: boolean } | undefined;
  updateProject: (updater: (prev: LoomVideoProject) => LoomVideoProject) => void;
  insertMediaClip: (
    item: LoomProjectMediaItem,
    trackId?: string,
    startSec?: number,
    opts?: { overlayIfOccupied?: boolean; overlayPos?: { x: number; y: number } },
  ) => Promise<number | undefined>;
  refreshMedia: () => Promise<void>;
}): Promise<void> {
  if (params.readOnly) return;
  let nextStart = params.target?.startSec;
  let uploadedAnyMedia = false;
  for (const file of Array.from(params.files)) {
    if (/\.(srt|vtt)$/i.test(file.name)) {
      const text = await file.text();
      const cues = parseSrtOrVtt(text);
      if (cues.length > 0) {
        params.updateProject((prev) => importCaptionsToProject(prev, cues));
      }
      continue;
    }
    const buffer = await file.arrayBuffer();
    const base64 = arrayBufferToBase64Chunked(buffer);
    const safeName = file.name.replace(/[^A-Za-z0-9._\u4e00-\u9fff-]+/g, "-");
    const targetPath = `assets/video-media/${Date.now()}-${safeName}`;
    await params.videoPort.writeBase64File({
      agentId: params.agentId,
      ...(params.serverId !== undefined ? { serverId: params.serverId } : {}),
      path: targetPath,
      base64,
    });
    const mime = file.type || inferMimeForPath(file.name);
    const kind: LoomProjectMediaItem["kind"] = mime.startsWith("audio/")
      ? "audio"
      : mime.startsWith("image/")
        ? "image"
        : "video";
    uploadedAnyMedia = true;
    const endSec = await params.insertMediaClip(
      { path: targetPath, name: file.name, kind, mimeType: mime },
      params.target?.trackId,
      nextStart,
      params.target?.overlayIfOccupied
        ? { overlayIfOccupied: true, overlayPos: { x: 0, y: 0 } }
        : undefined,
    );
    if (nextStart !== undefined && !params.target?.overlayIfOccupied && endSec !== undefined) {
      nextStart = endSec;
    }
  }
  if (uploadedAnyMedia) {
    await params.refreshMedia();
  }
}
