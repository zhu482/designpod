import type { PromptGalleryListItem } from "@designpod/canvas-contracts/inspiration";

const DEFAULT_ATLAS_INDEX_URL = "/api/loom/inspiration/gallery/atlas-index";

/**
 * Compact tuple format produced by `scripts/cloud/build-visual-gallery-atlas.py`:
 * [id, sheetIdx, slotIdx, purposeIdx, styleIdx, toneIdx, hueIdx, aspectIdx, ratioX100, hex, title,
 *  ox, oy, pw, ph, palette]
 * where `palette` concatenates up to five `RRGGBBPP` groups (PP = share of the image in percent, hex).
 */
type RawAtlasTuple = readonly [
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  string,
  string,
  number?,
  number?,
  number?,
  number?,
  string?,
];

interface RawAtlasIndex {
  readonly v: number;
  readonly cellW: number;
  readonly cellH: number;
  readonly cols: number;
  readonly rows: number;
  readonly sheetBaseUrl: string;
  readonly thumbBaseUrl: string;
  readonly purposes: readonly string[];
  readonly styles: readonly string[];
  readonly tones: readonly string[];
  readonly hues: readonly string[];
  readonly aspects: readonly string[];
  readonly items: readonly RawAtlasTuple[];
}

export interface AtlasSlotInfo {
  readonly sheetIdx: number;
  readonly slotIdx: number;
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

export interface AtlasCatalog {
  readonly cellW: number;
  readonly cellH: number;
  readonly cols: number;
  readonly rows: number;
  readonly sheetBaseUrl: string;
  readonly items: readonly PromptGalleryListItem[];
  readonly slotById: ReadonlyMap<string, AtlasSlotInfo>;
}

function decodePalette(raw: string | undefined, fallbackHex: string | undefined) {
  if (raw && raw.length >= 8) {
    const swatches: { hex: string; pct: number }[] = [];
    for (let i = 0; i + 8 <= raw.length; i += 8) {
      swatches.push({
        hex: `#${raw.slice(i, i + 6)}`,
        pct: Number.parseInt(raw.slice(i + 6, i + 8), 16),
      });
    }
    return swatches;
  }
  return fallbackHex ? [{ hex: fallbackHex, pct: 100 }] : undefined;
}

const ASPECT_EN_TO_ZH: Record<string, string> = {
  portrait: "竖图",
  square: "方图",
  landscape: "横图",
};

let cachedCatalog: AtlasCatalog | null = null;
let inflightCatalog: Promise<AtlasCatalog | null> | null = null;

/**
 * Fetches and decodes the compact R2 Sprite Atlas index once per session.
 * Unlocks 0ms instant in-memory filtering and 256-posters-per-request sheet rendering.
 */
export function loadVisualAtlasCatalog(
  indexUrl = DEFAULT_ATLAS_INDEX_URL,
  headers?: HeadersInit,
): Promise<AtlasCatalog | null> {
  if (cachedCatalog) return Promise.resolve(cachedCatalog);
  if (inflightCatalog) return inflightCatalog;

  const fetchInit: RequestInit = indexUrl.startsWith("/")
    ? { credentials: "include", ...(headers ? { headers } : {}) }
    : { mode: "cors", credentials: "omit" };

  inflightCatalog = fetch(indexUrl, fetchInit)
    .then(async (resp) => {
      if (!resp.ok) return null;
      const raw = (await resp.json()) as RawAtlasIndex;
      if ((raw?.v !== 1 && raw?.v !== 2) || !Array.isArray(raw.items)) return null;

      const items: PromptGalleryListItem[] = new Array(raw.items.length);
      const slotById = new Map<string, AtlasSlotInfo>();
      const cols = Math.max(1, raw.cols || 16);
      const cellW = Math.max(32, raw.cellW || 128);
      const cellH = Math.max(32, raw.cellH || 160);

      for (let i = 0; i < raw.items.length; i += 1) {
        const tuple = raw.items[i];
        if (!tuple) continue;
        const [
          id,
          sheetIdx,
          slotIdx,
          purposeIdx,
          styleIdx,
          toneIdx,
          hueIdx,
          aspectIdx,
          ratioX100,
          hexRaw,
          title,
          oxRaw,
          oyRaw,
          pwRaw,
          phRaw,
          paletteRaw,
        ] = tuple;

        const purpose = raw.purposes[purposeIdx] ?? undefined;
        const style = raw.styles[styleIdx] ?? undefined;
        const tone = raw.tones[toneIdx] ?? undefined;
        const hue = raw.hues[hueIdx] ?? undefined;
        const aspectRaw = raw.aspects[aspectIdx] ?? "portrait";
        const ratio = Math.max(0.55, Math.min(1.8, (ratioX100 || 75) / 100));
        const aspect = `${Math.round(ratio * 100)}:100`;
        const hex = hexRaw ? `#${hexRaw}` : undefined;
        const thumbUrl = `${raw.thumbBaseUrl}${id}.webp`;

        items[i] = {
          id,
          source: "visual_gallery",
          url: thumbUrl,
          title: title || null,
          prompt: null,
          model: null,
          tags: [ASPECT_EN_TO_ZH[aspectRaw] ?? aspectRaw],
          thumbnailUrl: thumbUrl,
          author: null,
          aspect,
          purpose,
          style,
          tone,
          hue,
          palette: decodePalette(paletteRaw, hex),
        };

        const col = slotIdx % cols;
        const row = Math.floor(slotIdx / cols);
        const ox = typeof oxRaw === "number" ? oxRaw : 0;
        const oy = typeof oyRaw === "number" ? oyRaw : 0;
        const pw = typeof pwRaw === "number" && pwRaw > 0 ? pwRaw : cellW;
        const ph = typeof phRaw === "number" && phRaw > 0 ? phRaw : cellH;
        // Inset 0.5px on packed v2 sub-rects so linear texture filtering never samples adjacent letterbox border
        const pad = typeof pwRaw === "number" && pwRaw > 2 ? 0.5 : 0;
        slotById.set(id, {
          sheetIdx,
          slotIdx,
          sx: col * cellW + ox + pad,
          sy: row * cellH + oy + pad,
          sw: Math.max(1, pw - pad * 2),
          sh: Math.max(1, ph - pad * 2),
        });
      }

      cachedCatalog = {
        cellW,
        cellH,
        cols,
        rows: raw.rows || 16,
        sheetBaseUrl: raw.sheetBaseUrl,
        items,
        slotById,
      };
      return cachedCatalog;
    })
    .catch(() => null)
    .finally(() => {
      inflightCatalog = null;
    });

  return inflightCatalog;
}

export interface AtlasFilterCriteria {
  readonly query: string;
  readonly purpose?: string | undefined;
  readonly sort: "score" | "latest" | "random";
  readonly seed: number;
  /**
   * Color match per catalog item (same order as `catalog.items`), scored in tenths (0..1).
   * Items scoring 0 are left out; the rest are ordered by score, keeping the chosen sort order
   * among equal scores.
   */
  readonly colorScores?: Float32Array | undefined;
}

/**
 * Filters the full in-memory Atlas catalog in <2ms so clicking left-sidebar filters
 * immediately triggers the 2D FLIP & radial scatter animation with zero API wait.
 */
export function filterAtlasItems(
  catalog: AtlasCatalog,
  criteria: AtlasFilterCriteria,
): PromptGalleryListItem[] {
  const q = criteria.query.trim().toLowerCase();
  const out: PromptGalleryListItem[] = [];

  const scoreOf = new Map<PromptGalleryListItem, number>();
  const { colorScores } = criteria;
  for (let i = 0; i < catalog.items.length; i += 1) {
    const item = catalog.items[i];
    if (!item) continue;
    if (colorScores) {
      const score = colorScores[i] ?? 0;
      if (score <= 0) continue;
      scoreOf.set(item, score);
    }
    if (criteria.purpose && item.purpose !== criteria.purpose) continue;
    if (q) {
      const hay = `${item.title ?? ""} ${item.purpose ?? ""} ${item.style ?? ""}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    out.push(item);
  }

  if (criteria.sort === "random") {
    // Deterministic Fisher-Yates shuffle using user's random seed
    let s = (criteria.seed || 1337) >>> 0;
    for (let i = out.length - 1; i > 0; i -= 1) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const j = s % (i + 1);
      const tmp = out[i];
      const other = out[j];
      if (tmp && other) {
        out[i] = other;
        out[j] = tmp;
      }
    }
  } else if (criteria.sort === "latest") {
    out.reverse();
  }

  if (!colorScores) return out;
  // Runs on every pointer move while dragging the color bar: scores are tenths, so a stable
  // bucket pass replaces sorting and keeps the chosen order inside each bucket.
  const buckets: PromptGalleryListItem[][] = Array.from({ length: 11 }, () => []);
  for (const item of out) {
    buckets[Math.min(10, Math.round((scoreOf.get(item) ?? 0) * 10))]?.push(item);
  }
  const ranked: PromptGalleryListItem[] = [];
  for (let b = 10; b >= 1; b -= 1) {
    const bucket = buckets[b];
    if (bucket) for (const item of bucket) ranked.push(item);
  }
  return ranked;
}

export interface CachedAtlasSheet {
  readonly bitmap: ImageBitmap | HTMLImageElement;
  readonly loadedAt: number;
  readonly isBitmap: boolean;
}

function loadCorsSheetImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("atlas_image_load_failed"));
    img.src = url;
  });
}

const MAX_CONCURRENT_ATLAS_SHEETS = 6;

/**
 * Downloads and decodes immutable 256-poster WebP Sprite Atlas sheets on demand via
 * CORS-enabled `<img>` (`img-src https:`), bypassing `connect-src 'self'` CSP while keeping
 * WebGL textures origin-clean. Uses viewport-distance priority + 6-slot HTTP/2 concurrency
 * so panning rapidly across chunk boundaries fills the screen center first without connection stalls.
 */
export class AtlasSheetCache {
  private readonly sheets = new Map<number, CachedAtlasSheet>();
  private readonly inflight = new Set<number>();
  private readonly queue = new Map<number, number>();
  private readonly failed = new Map<number, number>();
  private readonly baseUrl: string;
  private readonly onReady: () => void;
  private disposed = false;

  public constructor(baseUrl: string, onReady: () => void) {
    this.baseUrl = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
    this.onReady = onReady;
  }

  public getOrLoad(sheetIdx: number, priority = 0): CachedAtlasSheet | null {
    if (this.disposed) return null;
    const hit = this.sheets.get(sheetIdx);
    if (hit) return hit;

    const failedAt = this.failed.get(sheetIdx);
    if (failedAt !== undefined && performance.now() - failedAt < 20_000) {
      return null;
    }
    if (this.inflight.has(sheetIdx)) return null;

    const existingPriority = this.queue.get(sheetIdx);
    if (existingPriority === undefined || priority < existingPriority) {
      this.queue.set(sheetIdx, priority);
    }
    return null;
  }

  public flushQueue(visibleSheets: ReadonlySet<number>): void {
    if (this.disposed) return;
    for (const sheetIdx of this.queue.keys()) {
      if (!visibleSheets.has(sheetIdx)) {
        this.queue.delete(sheetIdx);
      }
    }
    this.pump();
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.inflight.size < MAX_CONCURRENT_ATLAS_SHEETS && this.queue.size > 0) {
      let bestSheet: number | null = null;
      let bestPriority = Number.POSITIVE_INFINITY;
      for (const [sheetIdx, priority] of this.queue) {
        if (priority < bestPriority) {
          bestPriority = priority;
          bestSheet = sheetIdx;
        }
      }
      if (bestSheet === null) break;
      this.queue.delete(bestSheet);
      this.startLoad(bestSheet);
    }
  }

  private startLoad(sheetIdx: number): void {
    this.inflight.add(sheetIdx);
    const filename = `atlas-${String(sheetIdx).padStart(3, "0")}.webp`;
    const url = `${this.baseUrl}${filename}`;

    void loadCorsSheetImage(url)
      .then(async (img) => {
        let source: ImageBitmap | HTMLImageElement = img;
        let isBitmap = false;
        if (typeof createImageBitmap === "function") {
          try {
            source = await createImageBitmap(img);
            isBitmap = true;
          } catch {
            // Fall back to the already-decoded CORS-clean HTMLImageElement
          }
        }
        if (this.disposed) {
          if (isBitmap) (source as ImageBitmap).close();
          return;
        }
        this.sheets.set(sheetIdx, { bitmap: source, loadedAt: performance.now(), isBitmap });
        this.onReady();
      })
      .catch(() => {
        this.failed.set(sheetIdx, performance.now());
      })
      .finally(() => {
        this.inflight.delete(sheetIdx);
        if (!this.disposed) {
          this.pump();
        }
      });
  }

  public dispose(): void {
    this.disposed = true;
    this.queue.clear();
    this.inflight.clear();
    for (const entry of this.sheets.values()) {
      if (entry.isBitmap) {
        (entry.bitmap as ImageBitmap).close();
      }
    }
    this.sheets.clear();
    this.failed.clear();
  }
}
