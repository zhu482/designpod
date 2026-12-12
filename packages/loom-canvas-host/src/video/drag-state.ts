import type { LoomProjectMediaItem } from "./runtime";
import type { TextStylePresetMeta } from "./types";

export const DESIGNPOD_VIDEO_DRAG_MIME = "application/x-loom-video-drag";
export const DESIGNPOD_VIDEO_MEDIA_LEGACY_MIME = "application/x-loom-media";

export type LoomVideoDragPayload =
  | {
      type: "media";
      item: LoomProjectMediaItem;
    }
  | {
      type: "text-preset";
      preset: TextStylePresetMeta;
    };

/**
 * In-memory active drag payload mirrors DataTransfer so `dragover` can render
 * live target-track & ghost-clip previews even while browsers restrict
 * `dataTransfer.getData()` before `drop`.
 */
let activeDragPayload: LoomVideoDragPayload | null = null;

export function startVideoDrag(ev: React.DragEvent, payload: LoomVideoDragPayload): void {
  activeDragPayload = payload;
  ev.dataTransfer.effectAllowed = "copy";
  try {
    const serialized = JSON.stringify(payload);
    ev.dataTransfer.setData(DESIGNPOD_VIDEO_DRAG_MIME, serialized);
    if (payload.type === "media") {
      ev.dataTransfer.setData(DESIGNPOD_VIDEO_MEDIA_LEGACY_MIME, JSON.stringify(payload.item));
    }
    ev.dataTransfer.setData(
      "text/plain",
      payload.type === "media" ? payload.item.name : payload.preset.labelZh,
    );
  } catch {
    // Fallback to in-memory payload if WebView blocks custom MIME writes.
  }
}

export function getActiveVideoDrag(): LoomVideoDragPayload | null {
  return activeDragPayload;
}

export function clearVideoDrag(): void {
  activeDragPayload = null;
}

export function hasFileDrag(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  return Array.from(dt.types ?? []).includes("Files");
}

export function hasVideoOrFileDrag(ev: React.DragEvent): boolean {
  if (activeDragPayload) return true;
  const types = Array.from(ev.dataTransfer?.types ?? []);
  return (
    types.includes(DESIGNPOD_VIDEO_DRAG_MIME) ||
    types.includes(DESIGNPOD_VIDEO_MEDIA_LEGACY_MIME) ||
    types.includes("Files")
  );
}

export function readVideoDragPayload(ev: React.DragEvent): LoomVideoDragPayload | null {
  try {
    const raw = ev.dataTransfer.getData(DESIGNPOD_VIDEO_DRAG_MIME);
    if (raw) {
      const parsed = JSON.parse(raw) as LoomVideoDragPayload;
      if (parsed && (parsed.type === "media" || parsed.type === "text-preset")) {
        return parsed;
      }
    }
    const legacy = ev.dataTransfer.getData(DESIGNPOD_VIDEO_MEDIA_LEGACY_MIME);
    if (legacy) {
      const item = JSON.parse(legacy) as LoomProjectMediaItem;
      if (item && typeof item.path === "string") {
        return { type: "media", item };
      }
    }
  } catch {
    // Ignore malformed external drag data.
  }
  return activeDragPayload;
}
