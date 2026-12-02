import React from 'react';
import { useCanvasPreviewScale } from './CanvasRenderPolicy';
import { useCanvasIdleWork } from '../platform/canvas-idle-work';

const PREVIEW_BUCKETS = [128, 256, 512, 1024, 2048] as const;
const CLIENT_THUMB_MAX_BUCKET = 1024;
const CLIENT_THUMB_CACHE_LIMIT = 200;
const CLIENT_THUMB_CONCURRENCY = 3;

let decoding = 0;
const decodeQueue = new Set<() => void>();
function drainDecodes() {
  while (decoding < 2 && decodeQueue.size) {
    const start = decodeQueue.values().next().value!;
    decodeQueue.delete(start);
    start();
  }
}

/** Upgrades are bounded; canceled or failed upgrades leave the decoded image intact. */
function decodePreview(src: string, ready: () => void, work: ReturnType<typeof useCanvasIdleWork>) {
  let cancelled = false;
  let stop: (() => void) | undefined;
  const start = () => {
    decoding++;
    // A waiting decode slot may become available in the middle of a new gesture.
    const cancelStart = work.schedule(() => {
      const image = new Image();
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        image.onload = null; image.onerror = null;
        decoding--;
        drainDecodes();
      };
      const timer = setTimeout(finish, 10_000);
      stop = () => { finish(); image.src = ''; };
      image.onload = async () => {
        try {
          await image.decode();
          if (!cancelled && !finished) ready();
        } catch { /* Keep the already displayed preview. */ }
        finally { finish(); }
      };
      image.onerror = finish;
      image.src = src;
    }, 0);
    stop = () => { cancelStart(); decoding--; drainDecodes(); };
  };
  decodeQueue.add(start);
  drainDecodes();
  return () => {
    if (cancelled) return;
    cancelled = true;
    decodeQueue.delete(start);
    stop?.();
  };
}

export function previewWidthBucket(width: number): number {
  return PREVIEW_BUCKETS.find(value => value >= width) ?? 2048;
}

/** Preserve workspace credentials and revision; never rewrite external/data URLs. */
export function canvasPreviewUrl(src: string, kind: 'image' | 'poster' | 'video', width: number): string {
  if (!/^\/api\/projects\/[^/]+\/(?:files|raw)\//.test(src)) return src;
  const [base, hash] = src.split('#');
  const bucket = previewWidthBucket(width);
  return `${base}${base!.includes('?') ? '&' : '?'}odCanvasPreview=${kind}&odPreviewWidth=${bucket}${hash ? `#${hash}` : ''}`;
}

type ClientThumbEntry = {
  url: string;
  isBlob: boolean;
  naturalWidth?: number;
  naturalHeight?: number;
};

const clientThumbCache = new Map<string, ClientThumbEntry>();
const clientThumbInFlight = new Map<string, Promise<ClientThumbEntry>>();
const clientThumbQueue: Array<() => void> = [];
let clientThumbActive = 0;

function drainClientThumbs() {
  while (clientThumbActive < CLIENT_THUMB_CONCURRENCY && clientThumbQueue.length) {
    clientThumbQueue.shift()!();
  }
}

function cacheClientThumb(key: string, entry: ClientThumbEntry) {
  const existing = clientThumbCache.get(key);
  if (existing) {
    clientThumbCache.delete(key);
    if (existing.isBlob && existing.url !== entry.url) {
      URL.revokeObjectURL(existing.url);
    }
  }
  clientThumbCache.set(key, entry);
  while (clientThumbCache.size > CLIENT_THUMB_CACHE_LIMIT) {
    const oldestKey = clientThumbCache.keys().next().value!;
    const oldest = clientThumbCache.get(oldestKey);
    clientThumbCache.delete(oldestKey);
    if (oldest?.isBlob) URL.revokeObjectURL(oldest.url);
  }
}

function supportsClientDownscale(src: string, bucket: number): boolean {
  if (!src || bucket > CLIENT_THUMB_MAX_BUCKET) return false;
  if (src.startsWith('blob:') || src.startsWith('data:')) return false;
  if (/\.svg(?:[?#]|$)/i.test(src)) return false;
  // Server-backed project URLs already have their own resizing path.
  if (/^\/api\/projects\/[^/]+\/(?:files|raw)\//.test(src)) return false;
  return src.startsWith('loom-file://') || src.startsWith('/');
}

function bestCachedClientThumb(src: string, bucket: number): ClientThumbEntry | undefined {
  const exact = clientThumbCache.get(`${src}|${bucket}`);
  if (exact) return exact;
  // Prefer any already-cached smaller/nearby bucket to avoid a flash or 4K decode while upgrading.
  for (const candidateBucket of PREVIEW_BUCKETS) {
    if (candidateBucket > CLIENT_THUMB_MAX_BUCKET) break;
    const hit = clientThumbCache.get(`${src}|${candidateBucket}`);
    if (hit) return hit;
  }
  return undefined;
}

function generateClientThumb(src: string, bucket: number): Promise<ClientThumbEntry> {
  const key = `${src}|${bucket}`;
  const cached = clientThumbCache.get(key);
  if (cached) {
    cacheClientThumb(key, cached);
    return Promise.resolve(cached);
  }
  const existing = clientThumbInFlight.get(key);
  if (existing) return existing;

  const task = new Promise<ClientThumbEntry>((resolve) => {
    const run = async () => {
      clientThumbActive++;
      let bitmap: ImageBitmap | null = null;
      try {
        if (typeof fetch !== 'function' || typeof createImageBitmap !== 'function') {
          resolve({ url: src, isBlob: false });
          return;
        }
        const response = await fetch(src);
        if (!response.ok) {
          resolve({ url: src, isBlob: false });
          return;
        }
        const blob = await response.blob();
        if (!blob.type.startsWith('image/') || blob.type === 'image/svg+xml' || blob.type === 'image/gif') {
          const passthrough: ClientThumbEntry = { url: src, isBlob: false };
          cacheClientThumb(key, passthrough);
          resolve(passthrough);
          return;
        }
        bitmap = await createImageBitmap(blob);
        const naturalWidth = bitmap.width;
        const naturalHeight = bitmap.height;
        if (!naturalWidth || !naturalHeight || Math.max(naturalWidth, naturalHeight) <= Math.round(bucket * 1.15)) {
          const passthrough: ClientThumbEntry = { url: src, isBlob: false, naturalWidth, naturalHeight };
          cacheClientThumb(key, passthrough);
          resolve(passthrough);
          return;
        }
        const ratio = bucket / Math.max(naturalWidth, naturalHeight);
        const targetW = Math.max(1, Math.round(naturalWidth * ratio));
        const targetH = Math.max(1, Math.round(naturalHeight * ratio));

        let thumbBlob: Blob | null = null;
        if (typeof OffscreenCanvas !== 'undefined') {
          const canvas = new OffscreenCanvas(targetW, targetH);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bitmap, 0, 0, targetW, targetH);
            thumbBlob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.84 });
          }
        } else if (typeof document !== 'undefined') {
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bitmap, 0, 0, targetW, targetH);
            thumbBlob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/webp', 0.84));
          }
        }
        if (!thumbBlob) {
          const passthrough: ClientThumbEntry = { url: src, isBlob: false, naturalWidth, naturalHeight };
          cacheClientThumb(key, passthrough);
          resolve(passthrough);
          return;
        }
        const entry: ClientThumbEntry = {
          url: URL.createObjectURL(thumbBlob),
          isBlob: true,
          naturalWidth,
          naturalHeight,
        };
        cacheClientThumb(key, entry);
        resolve(entry);
      } catch {
        resolve({ url: src, isBlob: false });
      } finally {
        bitmap?.close();
        clientThumbActive--;
        drainClientThumbs();
      }
    };
    clientThumbQueue.push(() => { void run(); });
    drainClientThumbs();
  });

  clientThumbInFlight.set(key, task);
  task.finally(() => { clientThumbInFlight.delete(key); }).catch(() => {});
  return task;
}

export function CanvasPreviewImage({ src = '', previewSize = 420, original = false, onLoad, onError, ...props }:
  React.ImgHTMLAttributes<HTMLImageElement> & { previewSize?: number; original?: boolean }) {
  const scale = useCanvasPreviewScale();
  const idleWork = useCanvasIdleWork();
  const targetWidth = previewSize * scale * Math.min(globalThis.devicePixelRatio || 1, 2);
  const bucket = previewWidthBucket(targetWidth);
  const useClientThumb = !original && supportsClientDownscale(src, bucket);
  const serverCandidate = original ? src : canvasPreviewUrl(src, 'image', targetWidth);

  const [displayed, setDisplayed] = React.useState<{ source: string; url: string }>(() => {
    if (useClientThumb) {
      const hit = bestCachedClientThumb(src, bucket);
      return { source: src, url: hit?.url || src };
    }
    return { source: src, url: serverCandidate };
  });

  React.useEffect(() => {
    if (!useClientThumb) {
      if (displayed.source !== src || (original && displayed.url !== serverCandidate)) {
        setDisplayed({ source: src, url: serverCandidate });
        return;
      }
      if (displayed.url === serverCandidate) return;
      let cancelDecode: (() => void) | undefined;
      let cancelCommit: (() => void) | undefined;
      const cancel = idleWork.schedule(() => {
        cancelDecode = decodePreview(serverCandidate, () => {
          cancelCommit = idleWork.schedule(() => setDisplayed({ source: src, url: serverCandidate }), 0);
        }, idleWork);
      }, 0);
      return () => { cancel(); cancelDecode?.(); cancelCommit?.(); };
    }

    const exact = clientThumbCache.get(`${src}|${bucket}`);
    if (exact) {
      if (displayed.source !== src || displayed.url !== exact.url) {
        setDisplayed({ source: src, url: exact.url });
      }
      return;
    }

    if (displayed.source !== src) {
      const fallback = bestCachedClientThumb(src, bucket);
      setDisplayed({ source: src, url: fallback?.url || src });
    }

    let disposed = false;
    const cancel = idleWork.schedule(() => {
      void generateClientThumb(src, bucket).then(entry => {
        if (disposed) return;
        setDisplayed(current => (current.source === src && current.url === entry.url
          ? current
          : { source: src, url: entry.url }));
      });
    }, 0);
    return () => { disposed = true; cancel(); };
  }, [bucket, displayed, idleWork, original, serverCandidate, src, useClientThumb]);

  const resolvedPreview = displayed.source === src && !original
    ? displayed.url
    : (useClientThumb ? (bestCachedClientThumb(src, bucket)?.url || src) : serverCandidate);
  const [failed, setFailed] = React.useState('');
  const resolved = failed === resolvedPreview ? src : resolvedPreview;

  return <img {...props} src={resolved} loading="lazy" decoding="async" onLoad={event => {
    // A preview's natural dimensions must never overwrite original asset metadata.
    if (resolved === src) onLoad?.(event);
  }} onError={event => { if (resolved !== src) setFailed(resolvedPreview); else onError?.(event); }} />;
}
