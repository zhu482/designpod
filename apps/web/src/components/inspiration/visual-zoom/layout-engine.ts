import type { PromptGalleryListItem } from "@designpod/canvas-contracts/inspiration";

export const MIN_ZOOM_COLUMNS = 3;
/**
 * Maximum zoom-out density: 40 columns lets users zoom all the way out into an
 * ultra-dense poster universe (powered by 256-in-1 WebP Sprite Atlases at 60fps).
 */
export const MAX_ZOOM_COLUMNS = 40;
/**
 * Minimum item count required to activate 4-direction infinite chunk-shuffled panning.
 * Narrow searches with fewer than 15 items stay centered as a clean finite wall.
 */
export const INFINITE_WRAP_MIN_ITEMS = 15;

export const WORLD_TILE_WIDTH = 240;
export const WORLD_GAP = 14;
export const WORLD_CELL_STRIDE = WORLD_TILE_WIDTH + WORLD_GAP;
export const WORLD_ROW_STRIDE = 310;

export interface WorldBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
}

export interface TileLayout {
  readonly id: string;
  readonly index: number;
  readonly col: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly aspectRatio: number;
  readonly dominantHex: string | null;
}

export interface SolidWallLayoutResult {
  readonly tiles: readonly TileLayout[];
  readonly byId: ReadonlyMap<string, TileLayout>;
  readonly wallCols: number;
  readonly wallRows: number;
  readonly bounds: WorldBounds;
  readonly chunkWidth: number;
  readonly chunkHeight: number;
  readonly infiniteWrap: boolean;
}

/**
 * Parses `PromptGalleryListItem.aspect` into a width/height ratio clamped to a
 * visually balanced range so extreme panoramas never distort dense grids.
 */
export function parseAspectRatio(aspect: string | null | undefined): number {
  if (!aspect) return 0.8;
  const trimmed = aspect.trim().toLowerCase();
  if (!trimmed) return 0.8;
  if (trimmed === "方图" || trimmed === "square" || trimmed === "1:1") return 1;
  if (trimmed === "横图" || trimmed === "landscape") return 4 / 3;
  if (trimmed === "竖图" || trimmed === "portrait") return 3 / 4;
  const match = /^(\d+(?:\.\d+)?)\s*[:/x×]\s*(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (match?.[1] && match[2]) {
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return Math.min(1.65, Math.max(0.62, w / h));
    }
  }
  return 0.8;
}

export function clampZoomColumns(columns: number): number {
  if (!Number.isFinite(columns)) return 6;
  return Math.max(MIN_ZOOM_COLUMNS, Math.min(MAX_ZOOM_COLUMNS, Math.round(columns)));
}

export function columnsToCameraZoom(columns: number, viewportWidth: number): number {
  const safeW = Math.max(320, viewportWidth);
  const clampedCols = Math.max(MIN_ZOOM_COLUMNS, Math.min(MAX_ZOOM_COLUMNS, columns));
  return safeW / (clampedCols * WORLD_CELL_STRIDE);
}

export function cameraZoomToColumns(zoom: number, viewportWidth: number): number {
  const safeW = Math.max(320, viewportWidth);
  const safeZoom = Math.max(0.01, zoom);
  return clampZoomColumns(safeW / (safeZoom * WORLD_CELL_STRIDE));
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

/**
 * O(1) deterministic bijective permutation of item indices for non-origin infinite chunks `(cx, cy)`.
 * Ensures neighboring chunks show freshly scrambled poster orders with zero repeating grid feel
 * while chunk `(0, 0)` preserves the user's exact active sort order.
 */
export function permuteChunkItemIndex(
  slotIndex: number,
  totalCount: number,
  chunkX: number,
  chunkY: number,
): number {
  if (totalCount <= 1 || (chunkX === 0 && chunkY === 0)) {
    return slotIndex % Math.max(1, totalCount);
  }
  // Mix chunk coordinates into a deterministic 32-bit hash
  let h = Math.imul(chunkX, 374761393) ^ Math.imul(chunkY, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;

  // Pick a coprime stride so `index -> (index * stride + offset) % N` is a true bijection
  let stride = ((h % Math.max(1, totalCount - 1)) + 1) | 1;
  while (gcd(stride, totalCount) !== 1) {
    stride = (stride + 1) % totalCount || 1;
  }
  const offset = (h >>> 5) % totalCount;
  return (Math.imul(slotIndex, stride) + offset) % totalCount;
}

/**
 * Packs ALL items into a seamless, height-normalized masonry rectangle centered at `(0, 0)`.
 * When `items.length >= 15`, every column is normalized to the exact same `chunkHeight` (typically
 * within +-2% of natural height) so chunks tile infinitely in all 4 directions with zero seams.
 */
export function computeSolidWallLayout(
  items: readonly PromptGalleryListItem[],
): SolidWallLayoutResult {
  const count = items.length;
  if (count === 0) {
    return {
      tiles: [],
      byId: new Map(),
      wallCols: 0,
      wallRows: 0,
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
      chunkWidth: 0,
      chunkHeight: 0,
      infiniteWrap: false,
    };
  }

  const infiniteWrap = count >= INFINITE_WRAP_MIN_ITEMS;
  const wallCols =
    count <= 12
      ? Math.max(1, Math.min(4, count))
      : Math.max(5, Math.round(Math.sqrt(count * 1.45)));

  const colHeights = new Float64Array(wallCols);
  const colTileIndices: number[][] = Array.from({ length: wallCols }, () => []);
  const rawTiles: Array<{
    readonly id: string;
    readonly index: number;
    readonly col: number;
    x: number;
    y: number;
    readonly w: number;
    h: number;
    readonly aspectRatio: number;
    readonly dominantHex: string | null;
  }> = new Array(count);

  for (let i = 0; i < count; i += 1) {
    const item = items[i];
    if (!item) continue;

    let bestCol = 0;
    let bestH = colHeights[0] ?? 0;
    for (let c = 1; c < wallCols; c += 1) {
      const h = colHeights[c] ?? 0;
      if (h < bestH) {
        bestH = h;
        bestCol = c;
      }
    }

    const aspectRatio = parseAspectRatio(item.aspect);
    const h = Math.max(140, Math.min(400, Math.round(WORLD_TILE_WIDTH / aspectRatio)));
    const x = bestCol * WORLD_CELL_STRIDE;
    const y = bestH;

    rawTiles[i] = {
      id: item.id,
      index: i,
      col: bestCol,
      x,
      y,
      w: WORLD_TILE_WIDTH,
      h,
      aspectRatio,
      dominantHex: item.palette?.[0]?.hex ?? null,
    };
    colTileIndices[bestCol]?.push(i);
    colHeights[bestCol] = y + h + WORLD_GAP;
  }

  const chunkWidth = wallCols * WORLD_CELL_STRIDE;
  const totalWidth = chunkWidth - WORLD_GAP;

  // Compute target uniform height for seamless 4-way chunk tiling
  let sumH = 0;
  let maxColHeight = 0;
  for (let c = 0; c < wallCols; c += 1) {
    const h = colHeights[c] ?? 0;
    sumH += h;
    if (h > maxColHeight) maxColHeight = h;
  }
  const chunkHeight = infiniteWrap
    ? Math.max(WORLD_ROW_STRIDE, Math.round(sumH / wallCols))
    : maxColHeight;

  // Gently normalize each column's Y positions & heights to hit exact `chunkHeight` for seamless wrapping
  if (infiniteWrap) {
    for (let c = 0; c < wallCols; c += 1) {
      const colH = colHeights[c] ?? 0;
      const indices = colTileIndices[c];
      if (!indices || indices.length === 0 || colH <= 0) continue;
      const scale = chunkHeight / colH;
      let cursorY = 0;
      for (const tileIdx of indices) {
        const tile = rawTiles[tileIdx];
        if (!tile) continue;
        tile.y = cursorY;
        const scaledH = Math.max(80, tile.h * scale);
        tile.h = scaledH;
        cursorY += scaledH + WORLD_GAP * scale;
      }
    }
  }

  const offsetX = -chunkWidth * 0.5;
  const offsetY = -chunkHeight * 0.5;

  const tiles: TileLayout[] = new Array(count);
  const byId = new Map<string, TileLayout>();

  for (let i = 0; i < count; i += 1) {
    const raw = rawTiles[i];
    if (!raw) continue;
    const tile: TileLayout = {
      id: raw.id,
      index: raw.index,
      col: raw.col,
      x: raw.x + offsetX,
      y: raw.y + offsetY,
      w: raw.w,
      h: raw.h,
      aspectRatio: raw.aspectRatio,
      dominantHex: raw.dominantHex,
    };
    tiles[i] = tile;
    byId.set(tile.id, tile);
  }

  return {
    tiles,
    byId,
    wallCols,
    wallRows: Math.ceil(count / wallCols),
    bounds: {
      minX: offsetX,
      minY: offsetY,
      maxX: offsetX + totalWidth,
      maxY: offsetY + Math.max(0, chunkHeight - WORLD_GAP),
      width: totalWidth,
      height: Math.max(0, chunkHeight - WORLD_GAP),
    },
    chunkWidth,
    chunkHeight,
    infiniteWrap,
  };
}

/**
 * Computes camera bounds:
 * - In infinite wrap mode (`infiniteWrap === true`): X and Y are COMPLETELY UNBOUNDED so the user
 *   can pan endlessly in all 4 directions without ever hitting a wall; only zoom stays within 3..40 cols.
 * - In finite mode (`items.length < 15`): clamps X, Y, and zoom cleanly around the few centered cards.
 */
export function clampCameraToWall(
  cam: { readonly x: number; readonly y: number; readonly zoom: number },
  bounds: WorldBounds,
  viewportWidth: number,
  viewportHeight: number,
  infiniteWrap = false,
): {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
  readonly minZoom: number;
  readonly maxZoom: number;
} {
  const safeVpW = Math.max(320, viewportWidth);
  const safeVpH = Math.max(240, viewportHeight);
  const maxZoom = columnsToCameraZoom(MIN_ZOOM_COLUMNS, safeVpW);
  const densityMinZoom = columnsToCameraZoom(MAX_ZOOM_COLUMNS, safeVpW);

  if (infiniteWrap) {
    const zoom = Math.max(densityMinZoom, Math.min(maxZoom, cam.zoom));
    return { x: cam.x, y: cam.y, zoom, minZoom: densityMinZoom, maxZoom };
  }

  let fitMinZoom = densityMinZoom;
  if (bounds.width > 0 && bounds.height > 0) {
    const coverW = safeVpW / bounds.width;
    const coverH = safeVpH / bounds.height;
    fitMinZoom = Math.max(densityMinZoom, coverW, coverH);
  }
  const minZoom = Math.min(maxZoom, fitMinZoom);
  const zoom = Math.max(minZoom, Math.min(maxZoom, cam.zoom));

  const halfWorldW = safeVpW / (2 * zoom);
  const halfWorldH = safeVpH / (2 * zoom);
  const centerX = (bounds.minX + bounds.maxX) * 0.5;
  const centerY = (bounds.minY + bounds.maxY) * 0.5;

  const minCamX = bounds.minX + halfWorldW;
  const maxCamX = bounds.maxX - halfWorldW;
  const x = minCamX <= maxCamX ? Math.max(minCamX, Math.min(maxCamX, cam.x)) : centerX;

  const minCamY = bounds.minY + halfWorldH;
  const maxCamY = bounds.maxY - halfWorldH;
  const y = minCamY <= maxCamY ? Math.max(minCamY, Math.min(maxCamY, cam.y)) : centerY;

  return { x, y, zoom, minZoom, maxZoom };
}
