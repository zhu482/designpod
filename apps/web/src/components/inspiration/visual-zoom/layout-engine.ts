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
  readonly colTiles: readonly (readonly TileLayout[])[];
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

const ATLAS_SHEET_BLOCK_SIZE = 256;
const MACRO_BLOCK_COLS = 16;
const STREAMING_TOP_OFFSET_Y = -Math.round(WORLD_ROW_STRIDE * 2.5);

export interface SolidWallLayoutOptions {
  /**
   * Locks the column count and top-anchored Y origin for incremental streaming appends so
   * already-placed tiles NEVER shift their `(col, x, y, w, h)` when new batches arrive.
   */
  readonly lockedCols?: number | undefined;
  /** Overrides 4-way infinite chunk wrapping (disabled during incremental streaming appends). */
  readonly infiniteWrap?: boolean | undefined;
}

function bijectIndex(index: number, modulus: number, seedA: number, seedB: number): number {
  if (modulus <= 1) return 0;
  let h = Math.imul(seedA, 374761393) ^ Math.imul(seedB, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;

  let stride = ((h % Math.max(1, modulus - 1)) + 1) | 1;
  while (gcd(stride, modulus) !== 1) {
    stride = (stride + 1) % modulus || 1;
  }
  const offset = (h >>> 5) % modulus;
  return (Math.imul(index, stride) + offset) % modulus;
}

/**
 * O(1) deterministic, sheet-coherent bijective permutation of item indices for non-origin infinite
 * chunks `(cx, cy)`. Shuffles at the 256-slot Sprite Atlas sheet granularity first and then inside
 * each block, so neighboring chunks look freshly scrambled with zero grid repetition while pulling
 * from ~1–2 Atlas sheets instead of all 99 sheets at once across chunk boundaries.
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
  const safeSlot = ((slotIndex % totalCount) + totalCount) % totalCount;
  const fullBlocks = Math.floor(totalCount / ATLAS_SHEET_BLOCK_SIZE);
  if (fullBlocks < 2) {
    return bijectIndex(safeSlot, totalCount, chunkX, chunkY);
  }
  const fullCount = fullBlocks * ATLAS_SHEET_BLOCK_SIZE;
  if (safeSlot < fullCount) {
    const blockIdx = Math.floor(safeSlot / ATLAS_SHEET_BLOCK_SIZE);
    const inBlock = safeSlot % ATLAS_SHEET_BLOCK_SIZE;
    const permBlock = bijectIndex(blockIdx, fullBlocks, chunkX, chunkY);
    const permInBlock = bijectIndex(
      inBlock,
      ATLAS_SHEET_BLOCK_SIZE,
      Math.imul(chunkX, 31) ^ permBlock,
      Math.imul(chunkY, 17) ^ 0x5bd1e995,
    );
    return permBlock * ATLAS_SHEET_BLOCK_SIZE + permInBlock;
  }
  const tailSize = totalCount - fullCount;
  const permTail = bijectIndex(safeSlot - fullCount, tailSize, chunkX ^ 0x51, chunkY ^ 0x29);
  return fullCount + permTail;
}

/**
 * Packs ALL items into a seamless, height-normalized masonry rectangle centered at `(0, 0)`.
 * When `items.length >= 15` (and not in locked-column streaming mode), every column is normalized
 * to the exact same `chunkHeight` so chunks tile infinitely in all 4 directions with zero seams.
 */
export function computeSolidWallLayout(
  items: readonly PromptGalleryListItem[],
  options?: SolidWallLayoutOptions,
): SolidWallLayoutResult {
  const count = items.length;
  if (count === 0) {
    return {
      tiles: [],
      colTiles: [],
      byId: new Map(),
      wallCols: 0,
      wallRows: 0,
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
      chunkWidth: 0,
      chunkHeight: 0,
      infiniteWrap: false,
    };
  }

  const isLockedStreaming = typeof options?.lockedCols === "number" && options.lockedCols > 0;
  const infiniteWrap =
    options?.infiniteWrap !== undefined
      ? options.infiniteWrap && count >= INFINITE_WRAP_MIN_ITEMS
      : !isLockedStreaming && count >= INFINITE_WRAP_MIN_ITEMS;

  // For large catalogs (>= 2 Sprite Atlas sheets), cluster each 256-item Atlas sheet into a
  // 16-column 2D macro-block spiraled outward from the center so any viewport touches only
  // ~2–4 Atlas sheets instead of 14–16 row-striped sheets (cuts per-screen transfer by 4–6x).
  const useSheetMacroBlocks = infiniteWrap && count >= ATLAS_SHEET_BLOCK_SIZE * 2;
  let macroCols = 1;
  let macroRows = 1;
  let wallCols: number;

  if (useSheetMacroBlocks) {
    const numBlocks = Math.ceil(count / ATLAS_SHEET_BLOCK_SIZE);
    const ideal = Math.sqrt(numBlocks * 1.35);
    const candA = Math.max(2, Math.floor(ideal));
    const candB = Math.max(2, Math.ceil(ideal));
    const wasteA = candA * Math.ceil(numBlocks / candA) - numBlocks;
    const wasteB = candB * Math.ceil(numBlocks / candB) - numBlocks;
    macroCols = wasteA <= wasteB ? candA : candB;
    macroRows = Math.ceil(numBlocks / macroCols);
    wallCols = macroCols * MACRO_BLOCK_COLS;
  } else {
    wallCols = isLockedStreaming
      ? Math.max(1, Math.min(count, Math.round(options.lockedCols!)))
      : count <= 12
        ? Math.max(1, Math.min(4, count))
        : Math.max(5, Math.round(Math.sqrt(count * 1.45)));
  }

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

  const placeItemInColRange = (i: number, colStart: number, colEnd: number) => {
    const item = items[i];
    if (!item) return;

    let bestCol = colStart;
    let bestH = colHeights[colStart] ?? 0;
    for (let c = colStart + 1; c < colEnd; c += 1) {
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
  };

  if (useSheetMacroBlocks) {
    const numBlocks = Math.ceil(count / ATLAS_SHEET_BLOCK_SIZE);
    const centerMc = (macroCols - 1) * 0.5;
    const centerMr = (macroRows - 1) * 0.5;
    const slots: Array<{ readonly mc: number; readonly mr: number; readonly distSq: number }> = [];
    for (let mr = 0; mr < macroRows; mr += 1) {
      for (let mc = 0; mc < macroCols; mc += 1) {
        const dmc = mc - centerMc;
        const dmr = mr - centerMr;
        slots.push({ mc, mr, distSq: dmc * dmc + dmr * dmr });
      }
    }
    slots.sort((a, b) => a.distSq - b.distSq || a.mr - b.mr || a.mc - b.mc);

    const macroGrid: Array<Array<number | undefined>> = Array.from(
      { length: macroCols },
      () => new Array<number | undefined>(macroRows),
    );
    for (let b = 0; b < numBlocks; b += 1) {
      const slot = slots[b];
      if (!slot) break;
      macroGrid[slot.mc]![slot.mr] = b;
    }

    // Pack each macro-column top-to-bottom so every `colTileIndices[c]` stays strictly sorted by y.
    for (let mc = 0; mc < macroCols; mc += 1) {
      const colStart = mc * MACRO_BLOCK_COLS;
      const colEnd = colStart + MACRO_BLOCK_COLS;
      for (let mr = 0; mr < macroRows; mr += 1) {
        const b = macroGrid[mc]?.[mr];
        if (b === undefined) continue;
        const startIdx = b * ATLAS_SHEET_BLOCK_SIZE;
        const endIdx = Math.min(count, startIdx + ATLAS_SHEET_BLOCK_SIZE);
        for (let i = startIdx; i < endIdx; i += 1) {
          placeItemInColRange(i, colStart, colEnd);
        }
      }
    }
  } else {
    for (let i = 0; i < count; i += 1) {
      placeItemInColRange(i, 0, wallCols);
    }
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
  // In locked-column streaming mode, anchor the top edge at a constant world Y so appending
  // new batches strictly extends the bottom without shifting any existing tile upward.
  const offsetY = isLockedStreaming ? STREAMING_TOP_OFFSET_Y : -chunkHeight * 0.5;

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

  // Construct colTiles from colTileIndices so every column stays strictly sorted by ascending y.
  const colTiles: TileLayout[][] = colTileIndices.map((indices) => {
    const col: TileLayout[] = [];
    for (const idx of indices) {
      const tile = tiles[idx];
      if (tile) col.push(tile);
    }
    return col;
  });

  return {
    tiles,
    colTiles,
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
 * O(visible columns * log(rows) + visible tiles) spatial query over a layout chunk.
 * Eliminates scanning all 25,313 tiles per frame during high-FPS panning & zooming.
 */
export function forEachVisibleLayoutTile(
  layout: SolidWallLayoutResult,
  localMinX: number,
  localMaxX: number,
  localMinY: number,
  localMaxY: number,
  visit: (tile: TileLayout) => void,
): void {
  const { colTiles, wallCols, bounds } = layout;
  if (wallCols <= 0 || colTiles.length === 0) return;

  const minCol = Math.max(0, Math.floor((localMinX - bounds.minX) / WORLD_CELL_STRIDE));
  const maxCol = Math.min(wallCols - 1, Math.floor((localMaxX - bounds.minX) / WORLD_CELL_STRIDE));

  for (let c = minCol; c <= maxCol; c += 1) {
    const col = colTiles[c];
    if (!col || col.length === 0) continue;

    // Binary search for the first tile whose bottom edge reaches localMinY
    let lo = 0;
    let hi = col.length - 1;
    let startIdx = col.length;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const t = col[mid]!;
      if (t.y + t.h >= localMinY) {
        startIdx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    for (let i = startIdx; i < col.length; i += 1) {
      const t = col[i]!;
      if (t.y > localMaxY) break;
      if (t.x + t.w >= localMinX && t.x <= localMaxX) {
        visit(t);
      }
    }
  }
}

/**
 * O(log(rows)) hit test for a single world-local point against a settled layout chunk.
 */
export function hitTestLayoutTiles(
  layout: SolidWallLayoutResult,
  localX: number,
  localY: number,
): TileLayout | null {
  const { colTiles, wallCols, bounds } = layout;
  if (wallCols <= 0) return null;
  const colIdx = Math.floor((localX - bounds.minX) / WORLD_CELL_STRIDE);
  if (colIdx < 0 || colIdx >= wallCols) return null;
  const col = colTiles[colIdx];
  if (!col || col.length === 0) return null;

  let lo = 0;
  let hi = col.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const t = col[mid]!;
    if (localY < t.y) {
      hi = mid - 1;
    } else if (localY > t.y + t.h) {
      lo = mid + 1;
    } else {
      return localX >= t.x && localX <= t.x + t.w ? t : null;
    }
  }
  return null;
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
