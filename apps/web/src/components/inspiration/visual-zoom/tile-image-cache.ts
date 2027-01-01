export interface CachedTileBitmap {
  readonly source: ImageBitmap | HTMLImageElement;
  readonly width: number;
  readonly height: number;
  readonly loadedAt: number;
  readonly isBitmap: boolean;
}

interface PendingRequest {
  readonly url: string;
  priority: number;
  targetWidth: number;
}

/**
 * Cloudflare HTTP/2 (`assets.bezier.top`) multiplexes small ~35KB WebP thumbnails cleanly.
 * 48 concurrent fetches saturates the pipe without stalling API requests on localhost.
 */
const MAX_CONCURRENT_LOADS = 48;
const MAX_CACHE_ENTRIES = 1800;
const FAILED_RETRY_TTL_MS = 20_000;

/**
 * Viewport-first, high-concurrency LRU image cache using off-thread `fetch` +
 * `createImageBitmap(blob, { resizeWidth })` so 50-column infinite walls fill in seconds
 * while keeping GPU memory under ~80MB.
 */
export class TileImageCache {
  private readonly cache = new Map<string, CachedTileBitmap>();
  private readonly failed = new Map<string, number>();
  private readonly inflight = new Set<string>();
  private readonly queue = new Map<string, PendingRequest>();
  private readonly onDecodeReady: () => void;
  private disposed = false;

  public constructor(onDecodeReady: () => void) {
    this.onDecodeReady = onDecodeReady;
  }

  public getOrQueue(url: string, priority: number, targetWidth: number): CachedTileBitmap | null {
    if (!url || this.disposed) return null;

    const hit = this.cache.get(url);
    if (hit) {
      this.cache.delete(url);
      this.cache.set(url, hit);
      return hit;
    }

    const failedAt = this.failed.get(url);
    if (failedAt !== undefined && performance.now() - failedAt < FAILED_RETRY_TTL_MS) {
      return null;
    }

    if (this.inflight.has(url)) {
      return null;
    }

    // Quantize decode width into two tiers (160px micro / 360px detail) so zooming
    // does not force redundant re-decodes while keeping 1,200 bitmaps lightweight.
    const quantizedWidth = targetWidth <= 180 ? 160 : 360;
    const existing = this.queue.get(url);
    if (existing) {
      if (priority < existing.priority) existing.priority = priority;
      return null;
    }

    this.queue.set(url, { url, priority, targetWidth: quantizedWidth });
    return null;
  }

  public flushQueue(visibleUrls: ReadonlySet<string>): void {
    if (this.disposed) return;

    for (const url of this.queue.keys()) {
      if (!visibleUrls.has(url)) {
        this.queue.delete(url);
      }
    }

    this.pump();
  }

  public dispose(): void {
    this.disposed = true;
    this.queue.clear();
    this.inflight.clear();
    for (const entry of this.cache.values()) {
      if (entry.isBitmap) {
        (entry.source as ImageBitmap).close();
      }
    }
    this.cache.clear();
    this.failed.clear();
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.inflight.size < MAX_CONCURRENT_LOADS && this.queue.size > 0) {
      let best: PendingRequest | null = null;
      for (const req of this.queue.values()) {
        if (!best || req.priority < best.priority) {
          best = req;
        }
      }
      if (!best) break;
      this.queue.delete(best.url);
      void this.loadOne(best);
    }
  }

  private async loadOne(req: PendingRequest): Promise<void> {
    this.inflight.add(req.url);
    try {
      const entry = await fetchAndDecodeTile(req.url, req.targetWidth);
      if (this.disposed) {
        if (entry.isBitmap) (entry.source as ImageBitmap).close();
        return;
      }

      this.put(req.url, entry);
      this.onDecodeReady();
    } catch {
      this.failed.set(req.url, performance.now());
    } finally {
      this.inflight.delete(req.url);
      if (!this.disposed) {
        this.pump();
      }
    }
  }

  private put(url: string, entry: CachedTileBitmap): void {
    const old = this.cache.get(url);
    if (old?.isBitmap) {
      (old.source as ImageBitmap).close();
    }
    this.cache.delete(url);
    this.cache.set(url, entry);

    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey === undefined) break;
      const evicted = this.cache.get(firstKey);
      this.cache.delete(firstKey);
      if (evicted?.isBitmap) {
        (evicted.source as ImageBitmap).close();
      }
    }
  }
}

function isSameOriginUrl(url: string): boolean {
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  if (typeof window !== "undefined" && window.location?.origin) {
    return url.startsWith(`${window.location.origin}/`);
  }
  return false;
}

/**
 * Loads an origin-clean tile bitmap without violating `connect-src 'self'`:
 * - Same-origin proxy URLs use authenticated `fetch` + off-thread `createImageBitmap`.
 * - Cross-origin CDN URLs load via CORS-enabled `<img>` (`img-src https:`) + `createImageBitmap`,
 *   avoiding CSP blocks and guaranteeing WebGL textures are never tainted.
 */
async function fetchAndDecodeTile(url: string, targetWidth: number): Promise<CachedTileBitmap> {
  const sameOrigin = isSameOriginUrl(url);

  if (sameOrigin && typeof fetch === "function" && typeof createImageBitmap === "function") {
    try {
      const resp = await fetch(url, { credentials: "same-origin" });
      if (resp.ok) {
        const blob = await resp.blob();
        const bitmap = await createImageBitmap(blob, {
          resizeWidth: targetWidth,
          resizeQuality: "medium",
        });
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          loadedAt: performance.now(),
          isBitmap: true,
        };
      }
    } catch {
      // Fall back to same-origin Image element
    }
  }

  const img = await decodeHtmlImage(url, !sameOrigin);
  if (typeof createImageBitmap === "function") {
    try {
      const naturalW = img.naturalWidth || targetWidth;
      const resizeW = Math.min(naturalW, targetWidth);
      const bitmap =
        resizeW > 0 && resizeW < naturalW
          ? await createImageBitmap(img, { resizeWidth: resizeW, resizeQuality: "medium" })
          : await createImageBitmap(img);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        loadedAt: performance.now(),
        isBitmap: true,
      };
    } catch {
      // Fall back to the already-decoded origin-clean HTMLImageElement
    }
  }

  return {
    source: img,
    width: img.naturalWidth || 1,
    height: img.naturalHeight || 1,
    loadedAt: performance.now(),
    isBitmap: false,
  };
}

function decodeHtmlImage(url: string, crossOrigin: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) {
      img.crossOrigin = "anonymous";
      img.referrerPolicy = "no-referrer";
    }
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image_load_failed"));
    img.src = url;
  });
}
