import React from "react";
import type { LoomVideoClipKind } from "./types";

const filmstripCache = new Map<string, string[]>();
const filmstripInFlight = new Map<string, Promise<string[]>>();

// Bound concurrent background thumbnail decoders to 2 so Chrome never starves playback decoders.
const MAX_CONCURRENT_THUMB_DECODERS = 2;
let activeThumbDecoders = 0;
const thumbQueue: Array<() => void> = [];

function enqueueThumbDecode<T>(run: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeThumbDecoders += 1;
      run()
        .then(resolve, reject)
        .finally(() => {
          activeThumbDecoders = Math.max(0, activeThumbDecoders - 1);
          const next = thumbQueue.shift();
          if (next) next();
        });
    };
    if (activeThumbDecoders < MAX_CONCURRENT_THUMB_DECODERS) {
      start();
    } else {
      thumbQueue.push(start);
    }
  });
}

function sampleVideoFrames(url: string, count = 4): Promise<string[]> {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return Promise.resolve([]);
  }
  const cacheKey = `v:${count}:${url}`;
  const existing = filmstripCache.get(cacheKey);
  if (existing) return Promise.resolve(existing);
  const inflight = filmstripInFlight.get(cacheKey);
  if (inflight) return inflight;

  const task = enqueueThumbDecode(
    () =>
      new Promise<string[]>((resolve) => {
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        video.crossOrigin = "anonymous";

        let finished = false;
        const finish = (frames: string[]) => {
          if (finished) return;
          finished = true;
          window.clearTimeout(timer);
          video.onloadedmetadata = null;
          video.onseeked = null;
          video.onerror = null;
          video.removeAttribute("src");
          video.load();
          filmstripCache.set(cacheKey, frames);
          while (filmstripCache.size > 96) {
            const firstKey = filmstripCache.keys().next().value;
            if (firstKey !== undefined) filmstripCache.delete(firstKey);
          }
          filmstripInFlight.delete(cacheKey);
          resolve(frames);
        };

        // Guard against browsers or jsdom environments that never decode video frames.
        const timer = window.setTimeout(() => finish([]), 3500);
        video.onerror = () => finish([]);

        const frames: string[] = [];
        const targetFractions = Array.from({ length: count }, (_, idx) => (idx + 0.5) / count);
        let cursor = 0;

        const canvas = document.createElement("canvas");
        canvas.width = count === 1 ? 192 : 96;
        canvas.height = count === 1 ? 120 : 54;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          finish([]);
          return;
        }

        const seekNext = () => {
          if (cursor >= targetFractions.length) {
            finish(frames);
            return;
          }
          const dur = Number.isFinite(video.duration) && video.duration > 0.2 ? video.duration : 1;
          const frac = targetFractions[cursor] ?? 0.5;
          const t =
            count === 1
              ? Math.min(dur - 0.05, 0.2)
              : Math.min(dur - 0.05, Math.max(0.05, frac * dur));
          cursor += 1;
          try {
            video.currentTime = Math.max(0, t);
          } catch {
            finish(frames);
          }
        };

        video.onseeked = () => {
          try {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            frames.push(canvas.toDataURL("image/jpeg", count === 1 ? 0.72 : 0.55));
          } catch {
            finish([]);
            return;
          }
          seekNext();
        };

        video.onloadedmetadata = () => {
          seekNext();
        };

        video.src = url;
      }),
  );

  filmstripInFlight.set(cacheKey, task);
  return task;
}

function sampleImageThumbnail(url: string, targetWidth = 128): Promise<string[]> {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return Promise.resolve([url]);
  }
  const cacheKey = `i:${targetWidth}:${url}`;
  const existing = filmstripCache.get(cacheKey);
  if (existing) return Promise.resolve(existing);
  const inflight = filmstripInFlight.get(cacheKey);
  if (inflight) return inflight;

  const task = enqueueThumbDecode(
    () =>
      new Promise<string[]>((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.decoding = "async";
        const finish = (frames: string[]) => {
          img.onload = null;
          img.onerror = null;
          filmstripCache.set(cacheKey, frames);
          while (filmstripCache.size > 96) {
            const firstKey = filmstripCache.keys().next().value;
            if (firstKey !== undefined) filmstripCache.delete(firstKey);
          }
          filmstripInFlight.delete(cacheKey);
          resolve(frames);
        };
        img.onload = () => {
          try {
            const canvas = document.createElement("canvas");
            const w = targetWidth;
            const h = Math.max(
              48,
              Math.min(
                targetWidth,
                Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w),
              ),
            );
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              finish([url]);
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            finish([canvas.toDataURL("image/jpeg", 0.74)]);
          } catch {
            finish([url]);
          }
        };
        img.onerror = () => finish([url]);
        img.src = url;
      }),
  );

  filmstripInFlight.set(cacheKey, task);
  return task;
}

/**
 * Generates a lightweight cached JPEG poster thumbnail for media bin cards
 * so large media libraries never hold live <video> decoders or 4K bitmaps in sidebar memory.
 */
export function useMediaPosterThumb(
  url: string | null,
  kind: "video" | "image" | "audio",
): string | null {
  const cacheKey = url ? (kind === "video" ? `v:1:${url}` : `i:200:${url}`) : null;
  const [poster, setPoster] = React.useState<string | null>(() => {
    if (!url || !cacheKey || kind === "audio") return null;
    const cached = filmstripCache.get(cacheKey);
    if (cached && cached.length > 0) return cached[0] ?? null;
    return kind === "image" ? url : null;
  });

  React.useEffect(() => {
    if (!url || !cacheKey || kind === "audio") {
      setPoster(null);
      return;
    }
    const cached = filmstripCache.get(cacheKey);
    if (cached && cached.length > 0) {
      setPoster(cached[0] ?? null);
      return;
    }
    let cancelled = false;
    const loader = kind === "video" ? sampleVideoFrames(url, 1) : sampleImageThumbnail(url, 200);
    void loader.then((list) => {
      if (!cancelled && list.length > 0) setPoster(list[0] ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, kind, url]);

  return poster;
}

export function useClipFilmstrip(
  url: string | null,
  kind: LoomVideoClipKind,
  enabled: boolean,
): readonly string[] {
  const cacheKey = url ? (kind === "image" ? `i:128:${url}` : `v:4:${url}`) : null;
  const [frames, setFrames] = React.useState<string[]>(() => {
    if (!enabled || !url || !cacheKey) return [];
    const cached = filmstripCache.get(cacheKey);
    if (cached) return cached;
    return kind === "image" ? [url] : [];
  });

  React.useEffect(() => {
    if (!enabled || !url || !cacheKey) {
      setFrames([]);
      return;
    }
    if (kind !== "image" && kind !== "video") {
      setFrames([]);
      return;
    }
    const cached = filmstripCache.get(cacheKey);
    if (cached) {
      setFrames(cached);
      return;
    }
    let cancelled = false;
    const loader = kind === "image" ? sampleImageThumbnail(url, 128) : sampleVideoFrames(url, 4);
    void loader.then((list) => {
      if (!cancelled) setFrames(list);
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, enabled, kind, url]);

  return frames;
}

/** Generates deterministic normalized waveform heights (0.22..0.94) for audio clip strips. */
export function buildWaveformBars(seedKey: string, count: number): number[] {
  const bars: number[] = [];
  let h = 2166136261;
  for (let i = 0; i < seedKey.length; i += 1) {
    h ^= seedKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const n = Math.max(4, Math.min(72, count));
  for (let i = 0; i < n; i += 1) {
    h ^= i + 1;
    h = Math.imul(h, 16777619);
    const norm = ((h >>> 0) % 1000) / 1000;
    const envelope = 0.72 + 0.28 * Math.sin((i / n) * Math.PI);
    bars.push(Number((0.22 + norm * 0.72 * envelope).toFixed(2)));
  }
  return bars;
}
