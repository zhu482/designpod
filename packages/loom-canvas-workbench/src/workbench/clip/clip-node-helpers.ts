import { Scissors } from "lucide-react";
import { createElement } from "react";
import type { CanvasClipMediaKind, CanvasClipTimeline } from "../clip-timeline";
import {
  appendClip,
  CLIP_DEFAULT_IMAGE_DURATION,
  CLIP_DEFAULT_MEDIA_DURATION,
} from "../clip-timeline";
import type { CanvasReferenceResource } from "../ImageReferenceResourcePicker";

export const CLIP_EMPTY_NODE_HEIGHT = 156;

export function ScissorsGlyph({ size = 16 }: { size?: number }) {
  return createElement(Scissors, { size, strokeWidth: 1.75, "aria-hidden": "true" });
}

export function uid(prefix = "clip"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function mediaKind(mimeType: string): CanvasClipMediaKind | null {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return null;
}

export function appendCanvasMediaResources(
  timeline: CanvasClipTimeline,
  resources: readonly CanvasReferenceResource[],
  assetIds: readonly string[],
  createId: () => string = uid,
): CanvasClipTimeline {
  let next = timeline;
  for (const resource of resources) {
    if (!assetIds.includes(resource.id) || !resource.path) continue;
    const kind = resource.kind || mediaKind(resource.mimeType || "");
    if (!kind) continue;
    next = appendClip(next, {
      id: createId(),
      kind,
      name: resource.name,
      path: resource.path,
      mimeType: resource.mimeType || `${kind}/*`,
      duration: kind === "image" ? CLIP_DEFAULT_IMAGE_DURATION : CLIP_DEFAULT_MEDIA_DURATION,
    });
  }
  return next;
}

export function readMediaDuration(
  url: string,
  kind: CanvasClipMediaKind,
): Promise<number | undefined> {
  if (kind === "image") return Promise.resolve(CLIP_DEFAULT_IMAGE_DURATION);
  return new Promise((resolve) => {
    const media = document.createElement(kind === "audio" ? "audio" : "video");
    let settled = false;
    const finish = (value?: number) => {
      if (settled) return;
      settled = true;
      media.onloadedmetadata = null;
      media.onerror = null;
      media.removeAttribute("src");
      media.load();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(), 8_000);
    media.preload = "metadata";
    media.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(Number.isFinite(media.duration) && media.duration > 0 ? media.duration : undefined);
    };
    media.onerror = () => {
      window.clearTimeout(timer);
      finish();
    };
    media.src = url;
  });
}
