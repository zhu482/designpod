import fs from "node:fs";
import path from "node:path";
import {
  isLoomVisualGalleryEnabled,
  resolveLoomAssetsMirrorUrl,
  resolvePrivateVisualGalleryMirror,
} from "../cloud-mirror.js";

const ATLAS_INDEX_SUBPATH = "/visual-gallery/atlas/v2/index.json";
const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 25_000;

export interface VisualAtlasIndexPayload {
  readonly bytes: Buffer;
  readonly etag: string | null;
}

interface CachedEntry {
  readonly bytes: Buffer;
  readonly etag: string | null;
  readonly fetchedAt: number;
}

/**
 * Same-origin read-through cache for the Visual Gallery Sprite Atlas index (`index.json`).
 * Keeps desktop/web clients strictly under `connect-src 'self'` while caching the ~5MB index
 * atomically on disk with ETag revalidation so repeat opens are instant and survive offline periods.
 */
export class VisualAtlasIndexMirror {
  private readonly cacheFile: string;
  private readonly etagFile: string;
  private memory: CachedEntry | null = null;
  private inflight: Promise<VisualAtlasIndexPayload | null> | null = null;

  public constructor(inspirationDir: string) {
    const cacheDir = path.join(inspirationDir, "cache");
    this.cacheFile = path.join(cacheDir, "visual-atlas-v2-index.json");
    this.etagFile = path.join(cacheDir, "visual-atlas-v2-index.etag");
  }

  public async getIndex(): Promise<VisualAtlasIndexPayload | null> {
    const now = Date.now();
    if (this.memory && now - this.memory.fetchedAt < CACHE_TTL_MS) {
      return { bytes: this.memory.bytes, etag: this.memory.etag };
    }

    if (this.inflight) return this.inflight;

    this.inflight = this.refreshOrFallback().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private readDiskCache(): { readonly bytes: Buffer; readonly etag: string | null } | null {
    try {
      if (!fs.existsSync(this.cacheFile)) return null;
      const bytes = fs.readFileSync(this.cacheFile);
      if (bytes.length < 32) return null;
      const etag = fs.existsSync(this.etagFile)
        ? fs.readFileSync(this.etagFile, "utf8").trim() || null
        : null;
      return { bytes, etag };
    } catch {
      return null;
    }
  }

  private writeDiskCache(bytes: Buffer, etag: string | null): void {
    try {
      const dir = path.dirname(this.cacheFile);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.cacheFile}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, this.cacheFile);
      if (etag) {
        fs.writeFileSync(this.etagFile, etag, "utf8");
      }
    } catch {
      // Non-fatal: in-memory cache still serves the current session cleanly.
    }
  }

  private resolveUpstreamCandidates(): ReadonlyArray<{
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
  }> {
    if (!isLoomVisualGalleryEnabled()) return [];
    const seen = new Set<string>();
    const out: Array<{ readonly url: string; readonly headers: Readonly<Record<string, string>> }> =
      [];
    const privateMirror = resolvePrivateVisualGalleryMirror();
    const privateHeaders = privateMirror?.headers ?? {};
    const assetsMirror = resolveLoomAssetsMirrorUrl();

    const pushBase = (baseUrl: string | null | undefined, usePrivateHeaders: boolean) => {
      const clean = baseUrl?.trim().replace(/\/+$/, "");
      if (!clean) return;
      const full = `${clean}${ATLAS_INDEX_SUBPATH}`;
      if (seen.has(full)) return;
      seen.add(full);
      out.push({ url: full, headers: usePrivateHeaders ? privateHeaders : {} });
    };

    // Atlas v2 is published under the shared assets root (`<assetsMirror>/visual-gallery/atlas/v2/index.json`),
    // even when `DESIGNPOD_PRIVATE_GALLERY_URL` points to a subpath such as `https://assets.bezier.top/gallery`.
    if (assetsMirror) {
      let sameOriginAsPrivate = false;
      if (privateMirror) {
        try {
          sameOriginAsPrivate =
            new URL(assetsMirror).origin === new URL(privateMirror.baseUrl).origin;
        } catch {
          sameOriginAsPrivate = false;
        }
      }
      pushBase(assetsMirror, sameOriginAsPrivate);
    }

    if (privateMirror) {
      pushBase(privateMirror.baseUrl, true);
      try {
        pushBase(new URL(privateMirror.baseUrl).origin, true);
      } catch {
        // Ignore malformed URL; already normalized by cloud-mirror.
      }
    }

    return out;
  }

  private async refreshOrFallback(): Promise<VisualAtlasIndexPayload | null> {
    const disk = this.memory
      ? { bytes: this.memory.bytes, etag: this.memory.etag }
      : this.readDiskCache();

    const candidates = this.resolveUpstreamCandidates();
    if (candidates.length === 0) {
      return disk;
    }

    for (const candidate of candidates) {
      const headers: Record<string, string> = {
        Accept: "application/json",
        ...candidate.headers,
      };
      if (disk?.etag) {
        headers["If-None-Match"] = disk.etag;
      }

      try {
        const resp = await fetch(candidate.url, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });

        if (resp.status === 304 && disk) {
          const nextEtag = resp.headers.get("etag") ?? disk.etag;
          this.memory = { bytes: disk.bytes, etag: nextEtag, fetchedAt: Date.now() };
          return { bytes: disk.bytes, etag: nextEtag };
        }

        if (resp.ok) {
          const buf = Buffer.from(await resp.arrayBuffer());
          if (buf.length >= 32) {
            const etag = resp.headers.get("etag");
            this.memory = { bytes: buf, etag, fetchedAt: Date.now() };
            this.writeDiskCache(buf, etag);
            return { bytes: buf, etag };
          }
        }
      } catch {
        // Try next candidate or fall through to cached disk copy when offline/timeout.
      }
    }

    if (disk) {
      this.memory = { bytes: disk.bytes, etag: disk.etag, fetchedAt: Date.now() };
      return disk;
    }
    return null;
  }
}
