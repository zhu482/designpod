import type { LoomCanvasFileListResult } from "@designpod/canvas-contracts/ipc";
import type { LoomProjectMediaItem } from "./runtime";

export function inferMimeForPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".wav")) return "audio/wav";
  return "video/mp4";
}

const probeCache = new Map<string, Promise<{ duration: number; width: number; height: number }>>();

export function probeMediaMetadata(
  url: string,
  kind: "video" | "audio" | "image",
): Promise<{ duration: number; width: number; height: number }> {
  if (typeof document === "undefined") {
    return Promise.resolve({ duration: 5, width: 1920, height: 1080 });
  }
  const cacheKey = `${kind}:${url}`;
  const cached = probeCache.get(cacheKey);
  if (cached) return cached;

  const task: Promise<{ duration: number; width: number; height: number }> =
    kind === "image"
      ? new Promise((resolve) => {
          const img = new Image();
          img.decoding = "async";
          let settled = false;
          const finish = (meta: { duration: number; width: number; height: number }) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            img.onload = null;
            img.onerror = null;
            resolve(meta);
          };
          const timer = window.setTimeout(
            () => finish({ duration: 5, width: 1920, height: 1080 }),
            2500,
          );
          img.onload = () =>
            finish({
              duration: 5,
              width: img.naturalWidth || 1920,
              height: img.naturalHeight || 1080,
            });
          img.onerror = () => finish({ duration: 5, width: 1920, height: 1080 });
          img.src = url;
        })
      : new Promise((resolve) => {
          const el = document.createElement(kind === "audio" ? "audio" : "video");
          el.preload = "metadata";
          let settled = false;
          const finish = (meta: { duration: number; width: number; height: number }) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            el.onloadedmetadata = null;
            el.onerror = null;
            // Release hardware media decoder immediately after probing metadata.
            el.removeAttribute("src");
            el.load();
            resolve(meta);
          };
          const timer = window.setTimeout(
            () => finish({ duration: 5, width: 1920, height: 1080 }),
            2500,
          );
          el.onloadedmetadata = () => {
            const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 5;
            const width =
              el instanceof HTMLVideoElement && el.videoWidth > 0 ? el.videoWidth : 1920;
            const height =
              el instanceof HTMLVideoElement && el.videoHeight > 0 ? el.videoHeight : 1080;
            finish({ duration, width, height });
          };
          el.onerror = () => finish({ duration: 5, width: 1920, height: 1080 });
          el.src = url;
        });

  probeCache.set(cacheKey, task);
  while (probeCache.size > 120) {
    const oldest = probeCache.keys().next().value;
    if (oldest !== undefined) probeCache.delete(oldest);
  }
  return task;
}

export function filterProjectMediaFiles(
  files: LoomCanvasFileListResult["files"],
): LoomProjectMediaItem[] {
  const out: LoomProjectMediaItem[] = [];
  for (const file of files || []) {
    const normalized = file.path.replace(/\\/g, "/");
    const segments = normalized.split("/").filter(Boolean);
    if (segments.length === 0 || segments.some((seg) => seg.startsWith("."))) continue;
    const lower = normalized.toLowerCase();
    const mime = (file.mimeType || "").toLowerCase();
    let kind: LoomProjectMediaItem["kind"] | null = null;
    if (
      /\.(mp4|webm|mov|m4v)$/.test(lower) ||
      mime === "video/mp4" ||
      mime === "video/webm" ||
      mime === "video/quicktime"
    ) {
      kind = "video";
    } else if (
      /\.(png|jpe?g|gif|webp)$/.test(lower) ||
      mime === "image/png" ||
      mime === "image/jpeg" ||
      mime === "image/gif" ||
      mime === "image/webp"
    ) {
      kind = "image";
    } else if (/\.(mp3|wav|aac|m4a|ogg)$/.test(lower) || mime.startsWith("audio/")) {
      kind = "audio";
    }
    if (!kind) continue;
    out.push({
      path: file.path,
      name: segments.at(-1) || normalized,
      kind,
      mimeType:
        file.mimeType ||
        (kind === "video" ? "video/mp4" : kind === "audio" ? "audio/mpeg" : "image/png"),
    });
  }
  return out;
}
