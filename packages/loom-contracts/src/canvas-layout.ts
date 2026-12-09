/**
 * Shared Loom infinite-canvas placement & Flow-Band Matrix layout engine used across
 * backend AI tools, HTTP routes, frontend library/inspiration insertion,
 * chat-to-canvas sync, and frontend/backend auto-layout.
 *
 * Pure TypeScript only — safe for Node, browser, workers, and tests.
 */

export type CanvasPlacementZone = "creation" | "moodboard";

export type CanvasArtifactGroup =
  | "image"
  | "video"
  | "page"
  | "text"
  | "storyboard"
  | "sketch"
  | "table"
  | "chart"
  | "audio";

export interface ExistingCanvasEdgeLike {
  readonly source?: unknown;
  readonly target?: unknown;
}

export interface CanvasViewportHint {
  readonly x: number;
  readonly y: number;
  readonly scale?: number | undefined;
  readonly zoom?: number | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

export interface CreationPlacementOptions {
  readonly artifactGroup?: CanvasArtifactGroup | undefined;
  readonly upstreamNodeId?: string | undefined;
  readonly upstreamNodeIds?: readonly string[] | undefined;
  readonly viewport?: CanvasViewportHint | undefined;
  /** When true, avoids landing above any existing obstacle so dynamic vertical growth never covers cards below. */
  readonly preserveBottomClearance?: boolean | undefined;
}

export function extractCanvasViewportHint(raw: unknown): CanvasViewportHint | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const x = typeof rec.x === "number" && Number.isFinite(rec.x) ? rec.x : undefined;
  const y = typeof rec.y === "number" && Number.isFinite(rec.y) ? rec.y : undefined;
  if (x === undefined || y === undefined) return undefined;
  const rawScale =
    typeof rec.scale === "number" && Number.isFinite(rec.scale) && rec.scale > 0
      ? rec.scale
      : typeof rec.zoom === "number" && Number.isFinite(rec.zoom) && rec.zoom > 0
        ? rec.zoom
        : undefined;
  const width =
    typeof rec.width === "number" && Number.isFinite(rec.width) && rec.width > 0
      ? rec.width
      : undefined;
  const height =
    typeof rec.height === "number" && Number.isFinite(rec.height) && rec.height > 0
      ? rec.height
      : undefined;
  return {
    x,
    y,
    ...(rawScale !== undefined ? { scale: rawScale } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
  };
}

export interface CanvasLayoutBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly nodeKind?: string | undefined;
  readonly chatSyncZone?: CanvasPlacementZone | undefined;
  readonly artifactGroup: CanvasArtifactGroup;
}

export interface ExistingCanvasImageLike {
  readonly id?: unknown;
  readonly x?: unknown;
  readonly y?: unknown;
  readonly width?: unknown;
  readonly height?: unknown;
  readonly naturalWidth?: unknown;
  readonly naturalHeight?: unknown;
  readonly groupId?: unknown;
  readonly embeddedInSource?: unknown;
  readonly sourceInstanceId?: unknown;
  readonly chatSyncZone?: unknown;
  readonly chatSyncHash?: unknown;
  readonly chatArtifactIds?: unknown;
}

export interface ExistingCanvasBasicNodeLike {
  readonly id?: unknown;
  readonly kind?: unknown;
  readonly artifactFormat?: unknown;
  readonly x?: unknown;
  readonly y?: unknown;
  readonly width?: unknown;
  readonly height?: unknown;
  readonly chatSyncZone?: unknown;
  readonly chatSyncHash?: unknown;
  readonly chatArtifactIds?: unknown;
}

export interface ExistingCanvasGroupLike {
  readonly id?: unknown;
  readonly x?: unknown;
  readonly y?: unknown;
  readonly width?: unknown;
  readonly height?: unknown;
  readonly chatSyncZone?: unknown;
}

export interface CanvasPlacementInput {
  readonly images?: readonly ExistingCanvasImageLike[] | undefined;
  readonly basicNodes?: readonly ExistingCanvasBasicNodeLike[] | undefined;
  readonly instances?: readonly ExistingCanvasBasicNodeLike[] | undefined;
  readonly organizationGroups?: readonly ExistingCanvasGroupLike[] | undefined;
  readonly imageGroups?: readonly ExistingCanvasGroupLike[] | undefined;
  readonly edges?: readonly ExistingCanvasEdgeLike[] | undefined;
}

export const IMAGE_MAX_W = 462;
export const IMAGE_MAX_H = 360;

/**
 * Single authoritative default card dimensions shared by canvas creation,
 * obstacle avoidance, chat-to-canvas sync, and backend placement.
 */
export const CANVAS_CARD_DEFAULT_SIZES = {
  text: { width: 460, height: 340 },
  sketch: { width: 460, height: 300 },
  storyboard: { width: 460, height: 296 },
  page: { width: 534, height: 300 },
  presentation: { width: 534, height: 300 },
  browser: { width: 640, height: 460 },
  "design-system": { width: 860, height: 980 },
  video: { width: 534, height: 300 },
  clip: { width: 760, height: 156 },
  table: { width: 460, height: 300 },
  chart: { width: 460, height: 300 },
  audio: { width: 340, height: 168 },
  image: { width: 460, height: 300 },
  instance: { width: 340, height: 340 },
} as const;

export type CanvasSizedCardKind = keyof typeof CANVAS_CARD_DEFAULT_SIZES;

export function resolveCanvasCardDefaultSize(
  kind: unknown,
  options?: { videoSize?: { width: number; height: number } },
): { width: number; height: number } {
  const normalized = typeof kind === "string" ? kind.trim().toLowerCase() : "";
  if (normalized === "video" && options?.videoSize) {
    return { width: options.videoSize.width, height: options.videoSize.height };
  }
  if (normalized === "webpage" || normalized === "html") {
    return { ...CANVAS_CARD_DEFAULT_SIZES.page };
  }
  if (normalized === "reasoning") {
    return { ...CANVAS_CARD_DEFAULT_SIZES.sketch };
  }
  if (normalized === "document" || normalized === "note") {
    return { ...CANVAS_CARD_DEFAULT_SIZES.text };
  }
  if (normalized in CANVAS_CARD_DEFAULT_SIZES) {
    return { ...CANVAS_CARD_DEFAULT_SIZES[normalized as CanvasSizedCardKind] };
  }
  return { ...CANVAS_CARD_DEFAULT_SIZES.image };
}

const IMAGE_ASPECT_DISPLAY_SIZES: Readonly<Record<string, { width: number; height: number }>> = {
  "1:1": { width: 340, height: 340 },
  "16:9": { width: 462, height: 260 },
  "9:16": { width: 203, height: 360 },
  "4:3": { width: 440, height: 330 },
  "3:4": { width: 270, height: 360 },
  "3:2": { width: 462, height: 308 },
  "2:3": { width: 240, height: 360 },
  "4:5": { width: 288, height: 360 },
  "5:4": { width: 440, height: 352 },
  "21:9": { width: 462, height: 198 },
};

const VIDEO_ASPECT_DISPLAY_SIZES: Readonly<Record<string, { width: number; height: number }>> = {
  "16:9": { width: 534, height: 300 },
  "9:16": { width: 270, height: 480 },
  "4:3": { width: 460, height: 345 },
  "3:4": { width: 330, height: 440 },
  "1:1": { width: 360, height: 360 },
  "21:9": { width: 560, height: 240 },
};

export function resolveImageAspectSize(
  aspectRatio?: string,
): { width: number; height: number } | undefined {
  if (!aspectRatio) return undefined;
  const trimmed = aspectRatio.trim();
  const preset = IMAGE_ASPECT_DISPLAY_SIZES[trimmed];
  if (preset) return { ...preset };
  const match = /^(\d+(?:\.\d+)?)\s*[:/xX]\s*(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (!match) return undefined;
  const rw = Number(match[1]);
  const rh = Number(match[2]);
  if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) return undefined;
  return estimateCanvasImageDisplaySize(rw * 1000, rh * 1000);
}

export function resolveVideoAspectSize(aspectRatio?: string): { width: number; height: number } {
  if (!aspectRatio) return { ...CANVAS_CARD_DEFAULT_SIZES.video };
  const trimmed = aspectRatio.trim();
  const preset = VIDEO_ASPECT_DISPLAY_SIZES[trimmed];
  if (preset) return { ...preset };
  const match = /^(\d+(?:\.\d+)?)\s*[:/xX]\s*(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (!match) return { ...CANVAS_CARD_DEFAULT_SIZES.video };
  const rw = Number(match[1]);
  const rh = Number(match[2]);
  if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) {
    return { ...CANVAS_CARD_DEFAULT_SIZES.video };
  }
  const scale = Math.min(560 / rw, 480 / rh);
  return {
    width: Math.max(220, Math.round(rw * scale)),
    height: Math.max(180, Math.round(rh * scale)),
  };
}

export const CANVAS_GAP_X = 32;
export const CANVAS_GAP_Y = 64;
export const CREATION_ORIGIN_X = 80;
export const CREATION_ORIGIN_Y = 80;
export const CREATION_MAX_ROW_WIDTH = 1680;
export const MODALITY_LANE_GAP_X = 220;
export const UPSTREAM_CHILD_GAP_X = 96;

/** Flow-Band Matrix spacing constants (Stitch-grade boxy rhythm + zero-crossing DAG edges). */
export const FLOW_COLUMN_GAP_X = 96;
export const FLOW_BRANCH_GAP_Y = 48;
export const FLOW_BAND_GAP_Y = 120;
export const FLOW_STANDALONE_GAP_X = 48;
export const FLOW_STANDALONE_GAP_Y = 48;
export const FLOW_STANDALONE_MAX_PER_ROW = 4;
export const DEFAULT_CHAT_DOCK_WIDTH = 420;
/** Threshold above which a card (e.g. full-length webpage) is treated as a tall monolith. */
export const TALL_MONOLITH_HEIGHT = 1200;
/** Vertical budget per widescreen column before opening a side-by-side column to the right. */
export const WIDESCREEN_STACK_THRESHOLD_Y = 1400;
export const WIDESCREEN_BLOCK_GAP_X = 200;

export interface WidescreenBlockInput {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

export interface WidescreenBlockPlacement {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/**
 * Packs independent canvas blocks (connected workflow flows, standalone modality grids)
 * strictly left-to-right along a single top-aligned skyline (`y = originY`) with uniform
 * horizontal separation (`gapX = 200px`). Guaranteed 100% overlap-free regardless of block width or height.
 */
export function packWidescreenBlocks(
  blocks: readonly WidescreenBlockInput[],
  options?: {
    readonly originX?: number | undefined;
    readonly originY?: number | undefined;
    readonly gapX?: number | undefined;
    readonly gapY?: number | undefined;
    readonly stackThresholdY?: number | undefined;
  },
): WidescreenBlockPlacement[] {
  if (blocks.length === 0) return [];
  const originX = Math.round(options?.originX ?? CREATION_ORIGIN_X);
  const originY = Math.round(options?.originY ?? CREATION_ORIGIN_Y);
  const gapX = Math.round(options?.gapX ?? WIDESCREEN_BLOCK_GAP_X);

  const placements: WidescreenBlockPlacement[] = [];
  let cursorX = originX;

  for (const block of blocks) {
    const w = Math.max(120, Math.round(block.width));
    placements.push({ id: block.id, x: cursorX, y: originY });
    cursorX = Math.round(cursorX + w + gapX);
  }

  return placements;
}

export const MODALITY_LANE_WIDTHS: Record<CanvasArtifactGroup, number> = {
  image: 960,
  video: 992,
  text: 900,
  sketch: 1080,
  storyboard: 1020,
  page: 1320,
  table: 960,
  chart: 960,
  audio: 720,
};

export const ALL_CANVAS_MODALITIES: readonly CanvasArtifactGroup[] = [
  "image",
  "video",
  "page",
  "text",
  "storyboard",
  "sketch",
  "table",
  "chart",
  "audio",
];

export const MOODBOARD_COLS = 3;
export const MOODBOARD_COL_WIDTH = 468;
export const MOODBOARD_COL_GAP = 48;
export const MOODBOARD_STRIDE_X = MOODBOARD_COL_WIDTH + MOODBOARD_COL_GAP; // 516
export const MOODBOARD_ROW_GAP = 48;
export const MOODBOARD_LABEL_CLEARANCE = 28;
export const MOODBOARD_ORIGIN_Y = 80;
export const MOODBOARD_STRIP_WIDTH =
  MOODBOARD_COLS * MOODBOARD_COL_WIDTH + (MOODBOARD_COLS - 1) * MOODBOARD_COL_GAP; // 1500
export const MOODBOARD_BUFFER_TO_CREATION = 360;
export const MOODBOARD_RIGHT_EDGE = CREATION_ORIGIN_X - MOODBOARD_BUFFER_TO_CREATION; // -280
export const MOODBOARD_ORIGIN_X = MOODBOARD_RIGHT_EDGE - MOODBOARD_STRIP_WIDTH; // -1780
export const MOODBOARD_BOUND_PADDING = 160;

export const DESIGN_SYSTEM_SHELF_GAP_Y = 140;
export const DESIGN_SYSTEM_SHELF_GAP_X = 64;
export const DESIGN_SYSTEM_SHELF_BOTTOM_Y = CREATION_ORIGIN_Y - DESIGN_SYSTEM_SHELF_GAP_Y; // -60

export function isDesignSystemLayoutBox(box: {
  readonly nodeKind?: string | undefined;
}): boolean {
  return box.nodeKind === "design-system";
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function inferArtifactGroupFromNodeKind(kind?: unknown): CanvasArtifactGroup {
  if (kind === "video" || kind === "clip") return "video";
  if (kind === "page" || kind === "webpage" || kind === "html" || kind === "presentation") {
    return "page";
  }
  if (kind === "storyboard") return "storyboard";
  if (kind === "sketch" || kind === "reasoning") return "sketch";
  if (kind === "image") return "image";
  if (kind === "table") return "table";
  if (kind === "chart") return "chart";
  if (kind === "audio") return "audio";
  return "text";
}

export function estimateCanvasImageDisplaySize(
  naturalWidth?: number,
  naturalHeight?: number,
): { width: number; height: number } {
  const w = naturalWidth && naturalWidth > 0 ? naturalWidth : 320;
  const h = naturalHeight && naturalHeight > 0 ? naturalHeight : 240;
  const scale = Math.min(1, IMAGE_MAX_W / w, IMAGE_MAX_H / h);
  return {
    width: Math.round(w * scale),
    height: Math.round(h * scale),
  };
}

function normalizeZone(value: unknown): CanvasPlacementZone | undefined {
  return value === "moodboard" || value === "creation" ? value : undefined;
}

export function extractCanvasObstacleBoxes(input: CanvasPlacementInput): CanvasLayoutBox[] {
  const boxes: CanvasLayoutBox[] = [];

  for (const img of input.images ?? []) {
    if (typeof img.id !== "string" || !img.id) continue;
    if (img.embeddedInSource === true) continue;
    if (typeof img.groupId === "string" && img.groupId) continue;
    const explicitW =
      typeof img.width === "number" && Number.isFinite(img.width) && img.width > 0 ? img.width : 0;
    const explicitH =
      typeof img.height === "number" && Number.isFinite(img.height) && img.height > 0
        ? img.height
        : 0;
    const naturalW =
      typeof img.naturalWidth === "number" &&
      Number.isFinite(img.naturalWidth) &&
      img.naturalWidth > 0
        ? img.naturalWidth
        : undefined;
    const naturalH =
      typeof img.naturalHeight === "number" &&
      Number.isFinite(img.naturalHeight) &&
      img.naturalHeight > 0
        ? img.naturalHeight
        : undefined;
    const hasNatural = Boolean(naturalW && naturalH);
    const estimated = estimateCanvasImageDisplaySize(naturalW, naturalH);
    boxes.push({
      id: img.id,
      x: asFiniteNumber(img.x, 0),
      y: asFiniteNumber(img.y, 0),
      width: Math.max(80, hasNatural ? estimated.width : explicitW || estimated.width),
      height: Math.max(60, hasNatural ? estimated.height : explicitH || estimated.height),
      chatSyncZone: normalizeZone(img.chatSyncZone),
      artifactGroup: "image",
    });
  }

  for (const node of input.basicNodes ?? []) {
    if (typeof node.id !== "string" || !node.id) continue;
    const fallbackSize = resolveCanvasCardDefaultSize(node.kind);
    boxes.push({
      id: node.id,
      x: asFiniteNumber(node.x, 0),
      y: asFiniteNumber(node.y, 0),
      width: Math.max(120, asFiniteNumber(node.width, fallbackSize.width)),
      height: Math.max(80, asFiniteNumber(node.height, fallbackSize.height)),
      nodeKind: typeof node.kind === "string" ? node.kind : undefined,
      chatSyncZone: normalizeZone(node.chatSyncZone),
      artifactGroup: inferArtifactGroupFromNodeKind(node.kind),
    });
  }

  for (const inst of input.instances ?? []) {
    if (typeof inst.id !== "string" || !inst.id) continue;
    boxes.push({
      id: inst.id,
      x: asFiniteNumber(inst.x, 0),
      y: asFiniteNumber(inst.y, 0),
      width: Math.max(120, asFiniteNumber(inst.width, 360)),
      height: Math.max(80, asFiniteNumber(inst.height, 340)),
      chatSyncZone: normalizeZone(inst.chatSyncZone),
      artifactGroup: "image",
    });
  }

  for (const group of [...(input.organizationGroups ?? []), ...(input.imageGroups ?? [])]) {
    if (typeof group.id !== "string" || !group.id) continue;
    boxes.push({
      id: group.id,
      x: asFiniteNumber(group.x, 0),
      y: asFiniteNumber(group.y, 0),
      width: Math.max(120, asFiniteNumber(group.width, 400)),
      height: Math.max(80, asFiniteNumber(group.height, 320)),
      chatSyncZone: normalizeZone(group.chatSyncZone),
      artifactGroup: "image",
    });
  }

  return boxes;
}

function boxesOverlapWithClearance(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  gapX: number,
  gapY: number,
): boolean {
  return (
    a.x < b.x + b.width + gapX &&
    a.x + a.width + gapX > b.x &&
    a.y < b.y + b.height + gapY &&
    a.y + a.height + gapY > b.y
  );
}

function findFirstBlocker(
  candidate: { x: number; y: number; width: number; height: number },
  obstacles: readonly CanvasLayoutBox[],
  gapX: number,
  gapY: number,
): CanvasLayoutBox | null {
  let leftmostBlocker: CanvasLayoutBox | null = null;
  for (const obs of obstacles) {
    if (!boxesOverlapWithClearance(candidate, obs, gapX, gapY)) continue;
    if (!leftmostBlocker || obs.x < leftmostBlocker.x) {
      leftmostBlocker = obs;
    }
  }
  return leftmostBlocker;
}

function hasObstacleDirectlyBelow(
  x: number,
  y: number,
  width: number,
  obstacles: readonly CanvasLayoutBox[],
  gapX: number,
): boolean {
  for (const obs of obstacles) {
    const overlapsX = x < obs.x + obs.width + gapX && x + width + gapX > obs.x;
    if (overlapsX && obs.y >= y) {
      return true;
    }
  }
  return false;
}

function computeVisibleViewportRect(viewport: CanvasViewportHint): {
  left: number;
  top: number;
  right: number;
  bottom: number;
  centerX: number;
  centerY: number;
} {
  const scale = Math.max(0.1, Math.min(4, viewport.scale ?? viewport.zoom ?? 1));
  const vw = Math.max(400, viewport.width ?? 1440);
  const vh = Math.max(300, viewport.height ?? 900);
  const padLeft = Math.min(72, vw * 0.08);
  // When backend uses the full default window width (no explicit narrowed pane width),
  // reserve room for the docked right-hand chat sidebar so cards never spawn behind it.
  const chatReserve = viewport.width === undefined && vw >= 1100 ? DEFAULT_CHAT_DOCK_WIDTH : 0;
  const padRight = Math.min(vw * 0.42, Math.min(72, vw * 0.08) + chatReserve);
  const padTop = Math.min(96, vh * 0.12);
  const padBottom = Math.min(140, vh * 0.18);
  const left = (padLeft - viewport.x) / scale;
  const top = (padTop - viewport.y) / scale;
  const right = Math.max(left + 320, (vw - padRight - viewport.x) / scale);
  const bottom = Math.max(top + 240, (vh - padBottom - viewport.y) / scale);
  return {
    left,
    top,
    right,
    bottom,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2,
  };
}

function isRectVisibleInViewport(
  pos: { x: number; y: number },
  width: number,
  height: number,
  vis: { left: number; top: number; right: number; bottom: number },
): boolean {
  const cx = pos.x + width / 2;
  const cy = pos.y + height / 2;
  return cx >= vis.left && cx <= vis.right && cy >= vis.top && cy <= vis.bottom;
}

/**
 * Forward-only Flow-Band frontier placement (NEVER backfills holes in older rows,
 * NEVER scatters across invisible modality lanes, NEVER spirals into middle of clusters).
 */
function placeAtBandFrontier(params: {
  readonly baselineX: number;
  readonly originY: number;
  readonly maxRowWidth: number;
  readonly anchorBoxes: readonly CanvasLayoutBox[];
  readonly allObstacles: readonly CanvasLayoutBox[];
  readonly connectedIds: ReadonlySet<string>;
  readonly width: number;
  readonly height: number;
  readonly preserveBottomClearance: boolean;
}): { x: number; y: number } {
  const {
    baselineX,
    originY,
    maxRowWidth,
    anchorBoxes,
    allObstacles,
    connectedIds,
    width,
    height,
    preserveBottomClearance,
  } = params;

  const findCleanRowBelow = (startY: number): { x: number; y: number } => {
    let rowY = Math.round(startY);
    for (let guard = 0; guard < 120; guard += 1) {
      const blocker = findFirstBlocker(
        { x: baselineX, y: rowY, width, height },
        allObstacles,
        CANVAS_GAP_X,
        CANVAS_GAP_Y,
      );
      if (!blocker) {
        if (
          !preserveBottomClearance ||
          !hasObstacleDirectlyBelow(baselineX, rowY, width, allObstacles, CANVAS_GAP_X)
        ) {
          return { x: baselineX, y: rowY };
        }
        // Push below the deepest obstacle in this column so growing cards have an unobstructed runway.
        let deepest = rowY;
        for (const obs of allObstacles) {
          const overlapsX =
            baselineX < obs.x + obs.width + CANVAS_GAP_X &&
            baselineX + width + CANVAS_GAP_X > obs.x;
          if (overlapsX && obs.y >= rowY) {
            deepest = Math.max(deepest, Math.round(obs.y + obs.height + CANVAS_GAP_Y));
          }
        }
        rowY = Math.max(rowY + CANVAS_GAP_Y, deepest);
        continue;
      }
      rowY = Math.max(rowY + CANVAS_GAP_Y, Math.round(blocker.y + blocker.height + CANVAS_GAP_Y));
    }
    return { x: baselineX, y: rowY };
  };

  if (anchorBoxes.length === 0) {
    return findCleanRowBelow(originY);
  }

  // Only inspect the bottom-most (latest) row — never jump backwards into historical holes.
  const latestBandY = Math.round(Math.max(...anchorBoxes.map((box) => box.y)));
  const latestRowBoxes = anchorBoxes.filter((box) => Math.abs(box.y - latestBandY) <= 40);
  const latestRowTopY = Math.round(Math.min(...latestRowBoxes.map((box) => box.y)));
  const latestRowIsConnectedWorkflow = latestRowBoxes.some((box) => connectedIds.has(box.id));

  // Standalone cards can extend the latest standalone row horizontally (top-aligned, Stitch-like),
  // as long as the row isn't a connected workflow band, hasn't hit max row count/width, and stays clear.
  if (!latestRowIsConnectedWorkflow && latestRowBoxes.length < FLOW_STANDALONE_MAX_PER_ROW) {
    const rightmostEdge = Math.max(...latestRowBoxes.map((box) => Math.round(box.x + box.width)));
    const candidateX = Math.round(rightmostEdge + CANVAS_GAP_X);
    const fitsRowWidth = candidateX + width <= baselineX + maxRowWidth;
    if (fitsRowWidth) {
      const blocker = findFirstBlocker(
        { x: candidateX, y: latestRowTopY, width, height },
        allObstacles,
        CANVAS_GAP_X,
        CANVAS_GAP_Y,
      );
      const bottomClear =
        !preserveBottomClearance ||
        !hasObstacleDirectlyBelow(candidateX, latestRowTopY, width, allObstacles, CANVAS_GAP_X);
      if (!blocker && bottomClear) {
        return { x: candidateX, y: latestRowTopY };
      }
    }
  }

  // Otherwise start a fresh Flow Band aligned cleanly to baselineX below the entire working set.
  let maxBottom = originY;
  for (const box of anchorBoxes) {
    const bottom = Math.round(box.y + box.height);
    if (bottom > maxBottom) maxBottom = bottom;
  }
  const bandGap = latestRowIsConnectedWorkflow ? FLOW_BAND_GAP_Y : CANVAS_GAP_Y;
  return findCleanRowBelow(maxBottom + bandGap);
}

function isTopShelfDesignSystemBox(box: CanvasLayoutBox): boolean {
  return isDesignSystemLayoutBox(box) && box.y + box.height <= CREATION_ORIGIN_Y;
}

export interface DesignSystemShelfPlacementOptions {
  readonly targetNodeIds?: readonly string[] | undefined;
  readonly preferredX?: number | undefined;
}

/**
 * Places a Design System card in the dedicated Top Design System Shelf above the Creation Zone
 * (`y + height <= CREATION_ORIGIN_Y - DESIGN_SYSTEM_SHELF_GAP_Y`), centered horizontally over its
 * linked target cards and scanning outward along the shelf if occupied — never dropping below tall webpages.
 */
export function computeDesignSystemShelfPlacement(
  input: CanvasPlacementInput,
  size: { width: number; height: number } = CANVAS_CARD_DEFAULT_SIZES["design-system"],
  options?: DesignSystemShelfPlacementOptions,
): { x: number; y: number } {
  const width = Math.max(240, Math.round(size.width));
  const height = Math.max(200, Math.round(size.height));
  const allObstacles = extractCanvasObstacleBoxes(input);

  const uniqueTargetIds: string[] = [];
  for (const rawId of options?.targetNodeIds ?? []) {
    if (typeof rawId === "string") {
      const trimmed = rawId.trim();
      if (trimmed && !uniqueTargetIds.includes(trimmed)) uniqueTargetIds.push(trimmed);
    }
  }
  const targetIdSet = new Set(uniqueTargetIds);
  const targets = allObstacles.filter((box) => targetIdSet.has(box.id));

  let minShelfX = CREATION_ORIGIN_X;
  let idealX = Math.max(CREATION_ORIGIN_X, Math.round(options?.preferredX ?? CREATION_ORIGIN_X));
  let shelfBottomY = DESIGN_SYSTEM_SHELF_BOTTOM_Y;

  if (targets.length > 0) {
    const targetMinX = Math.min(...targets.map((t) => t.x));
    const targetMaxRight = Math.max(...targets.map((t) => t.x + t.width));
    const targetMinY = Math.min(...targets.map((t) => t.y));
    const inCreationZone = targetMinX >= CREATION_ORIGIN_X - 40;
    minShelfX = inCreationZone ? CREATION_ORIGIN_X : -Infinity;
    const centeredX = Math.round((targetMinX + targetMaxRight) / 2 - width / 2);
    idealX = Number.isFinite(minShelfX) ? Math.max(minShelfX, centeredX) : centeredX;
    shelfBottomY = Math.min(
      DESIGN_SYSTEM_SHELF_BOTTOM_Y,
      Math.round(targetMinY - DESIGN_SYSTEM_SHELF_GAP_Y),
    );
  }

  const shelfY = Math.round(shelfBottomY - height);
  const blockerAt = (candX: number): CanvasLayoutBox | null =>
    findFirstBlocker(
      { x: candX, y: shelfY, width, height },
      allObstacles,
      DESIGN_SYSTEM_SHELF_GAP_X,
      CANVAS_GAP_Y,
    );

  if (!blockerAt(idealX)) {
    return { x: idealX, y: shelfY };
  }

  let rightCandidate: number | null = null;
  let rightX = idealX;
  for (let guard = 0; guard < 60; guard += 1) {
    const blocker = blockerAt(rightX);
    if (!blocker) {
      rightCandidate = rightX;
      break;
    }
    rightX = Math.max(
      rightX + DESIGN_SYSTEM_SHELF_GAP_X,
      Math.round(blocker.x + blocker.width + DESIGN_SYSTEM_SHELF_GAP_X),
    );
  }

  let leftCandidate: number | null = null;
  let leftX = idealX;
  for (let guard = 0; guard < 60; guard += 1) {
    if (leftX < minShelfX) break;
    const blocker = blockerAt(leftX);
    if (!blocker) {
      leftCandidate = leftX;
      break;
    }
    leftX = Math.min(
      leftX - DESIGN_SYSTEM_SHELF_GAP_X,
      Math.round(blocker.x - width - DESIGN_SYSTEM_SHELF_GAP_X),
    );
  }

  if (rightCandidate !== null && leftCandidate !== null) {
    const rightDist = Math.abs(rightCandidate - idealX);
    const leftDist = Math.abs(leftCandidate - idealX);
    return { x: leftDist < rightDist ? leftCandidate : rightCandidate, y: shelfY };
  }
  if (rightCandidate !== null) return { x: rightCandidate, y: shelfY };
  if (leftCandidate !== null) return { x: leftCandidate, y: shelfY };

  const maxRight = allObstacles.reduce(
    (acc, obs) => Math.max(acc, Math.round(obs.x + obs.width + DESIGN_SYSTEM_SHELF_GAP_X)),
    CREATION_ORIGIN_X,
  );
  return { x: Math.max(CREATION_ORIGIN_X, maxRight), y: shelfY };
}

/**
 * Flow-Band Matrix live placement for the Creation Zone (`x >= 80`).
 *
 * Rules:
 * 1. Upstream/downstream cards (`upstreamNodeId` / `upstreamNodeIds`):
 *    - Placed directly to the right (`+96px`) of the rightmost upstream, top-aligned with the topmost upstream.
 *    - If derived solely from Top Shelf Design System card(s), placed cleanly below in the Creation Zone (`y = CREATION_ORIGIN_Y`).
 *    - Sibling derivatives from the same upstream stack vertically in the same column (knife-edge left aligned).
 *    - If the immediate right slot is blocked (e.g., deriving from the middle card of a horizontal row),
 *      drops cleanly down the same column below the blocker so edges curve through the gutter without crossing cards.
 *    - Guaranteed collision-free (never returns an unverified overlapping fallback).
 * 2. Standalone cards (no upstream):
 *    - Forward-only Flow-Band frontier: extends the bottom-most standalone row horizontally (top-aligned)
 *      or opens a new left-aligned band below. Never backfills holes inside older card piles and never
 *      scatters one project's doc + images + webpage across invisible modality lanes.
 *    - Webpage cards (`artifactGroup === "page"`) always claim an unobstructed bottom runway so streaming
 *      height growth never covers cards underneath.
 *    - Respects panned viewports (deducting right-hand chat dock space) without center-spiral diving.
 */
export function computeCreationZonePlacement(
  input: CanvasPlacementInput,
  size: { width: number; height: number },
  options?: CreationPlacementOptions,
): { x: number; y: number } {
  const width = Math.max(120, Math.round(size.width));
  const height = Math.max(80, Math.round(size.height));
  const allObstacles = extractCanvasObstacleBoxes(input);
  const preserveBottomClearance =
    options?.preserveBottomClearance ?? options?.artifactGroup === "page";

  // Rule 1: Upstream-linked derivative card (1->1 straight right, 1->N vertical branches, N->1 merge right).
  const rawUpstreamIds: string[] = [];
  if (options?.upstreamNodeId) rawUpstreamIds.push(options.upstreamNodeId);
  for (const id of options?.upstreamNodeIds ?? []) {
    if (id && !rawUpstreamIds.includes(id)) rawUpstreamIds.push(id);
  }

  if (rawUpstreamIds.length > 0) {
    const resolvedUpstreamIds = rawUpstreamIds.map((rawId) => {
      const embeddedSource = (input.images ?? []).find(
        (img) =>
          img.id === rawId &&
          img.embeddedInSource === true &&
          typeof img.sourceInstanceId === "string" &&
          img.sourceInstanceId,
      );
      return embeddedSource && typeof embeddedSource.sourceInstanceId === "string"
        ? embeddedSource.sourceInstanceId
        : rawId;
    });

    const parentSet = new Set(resolvedUpstreamIds);
    const parents = allObstacles.filter((box) => parentSet.has(box.id));
    if (parents.length > 0) {
      const shelfDsParents = parents.filter(isTopShelfDesignSystemBox);
      const nonShelfParents = parents.filter((box) => !isTopShelfDesignSystemBox(box));

      // Cards derived solely from Top Shelf Design System(s) land cleanly below in the Creation Zone.
      if (nonShelfParents.length === 0 && shelfDsParents.length > 0) {
        const shelfParentSet = new Set(shelfDsParents.map((p) => p.id));
        const anchorMinX = Math.max(
          CREATION_ORIGIN_X,
          Math.round(Math.min(...shelfDsParents.map((p) => p.x))),
        );
        const rowY = Math.max(
          CREATION_ORIGIN_Y,
          Math.round(
            Math.max(...shelfDsParents.map((p) => p.y + p.height)) + DESIGN_SYSTEM_SHELF_GAP_Y,
          ),
        );
        const childIds = new Set<string>();
        for (const edge of input.edges ?? []) {
          if (
            typeof edge.source === "string" &&
            typeof edge.target === "string" &&
            shelfParentSet.has(edge.source)
          ) {
            childIds.add(edge.target);
          }
        }
        const existingChildrenOnRow = allObstacles.filter(
          (box) =>
            childIds.has(box.id) &&
            !isTopShelfDesignSystemBox(box) &&
            Math.abs(box.y - rowY) <= 80,
        );
        let candX =
          existingChildrenOnRow.length > 0
            ? Math.round(
                Math.max(...existingChildrenOnRow.map((c) => c.x + c.width)) + CANVAS_GAP_X,
              )
            : anchorMinX;
        for (let guard = 0; guard < 60; guard += 1) {
          const blocker = findFirstBlocker(
            { x: candX, y: rowY, width, height },
            allObstacles,
            CANVAS_GAP_X,
            CANVAS_GAP_Y,
          );
          const bottomBlocked =
            preserveBottomClearance &&
            hasObstacleDirectlyBelow(candX, rowY, width, allObstacles, CANVAS_GAP_X);
          if (!blocker && !bottomBlocked) {
            return { x: candX, y: rowY };
          }
          if (blocker) {
            candX = Math.max(
              candX + CANVAS_GAP_X,
              Math.round(blocker.x + blocker.width + CANVAS_GAP_X),
            );
          } else {
            let nextX = candX + CANVAS_GAP_X;
            for (const obs of allObstacles) {
              if (
                candX < obs.x + obs.width + CANVAS_GAP_X &&
                candX + width + CANVAS_GAP_X > obs.x &&
                obs.y >= rowY
              ) {
                nextX = Math.max(nextX, Math.round(obs.x + obs.width + CANVAS_GAP_X));
              }
            }
            candX = nextX;
          }
        }
        return { x: candX, y: rowY };
      }

      const effectiveParents = nonShelfParents.length > 0 ? nonShelfParents : parents;
      const effectiveParentSet = new Set(effectiveParents.map((p) => p.id));
      const targetX = Math.round(
        Math.max(...effectiveParents.map((p) => p.x + p.width)) + UPSTREAM_CHILD_GAP_X,
      );
      const targetY = Math.round(Math.min(...effectiveParents.map((p) => p.y)));

      // Detect existing sibling derivatives already stacked in the target right column.
      const siblingIds = new Set<string>();
      for (const edge of input.edges ?? []) {
        if (
          typeof edge.source === "string" &&
          typeof edge.target === "string" &&
          effectiveParentSet.has(edge.source)
        ) {
          siblingIds.add(edge.target);
        }
      }
      const existingSiblings = allObstacles.filter(
        (box) => siblingIds.has(box.id) && box.x >= targetX - 64 && box.x <= targetX + 180,
      );

      const colX =
        existingSiblings.length > 0
          ? Math.round(Math.min(...existingSiblings.map((s) => s.x)))
          : targetX;
      let childY =
        existingSiblings.length > 0
          ? Math.round(Math.max(...existingSiblings.map((s) => s.y + s.height)) + CANVAS_GAP_Y)
          : targetY;

      // Scan downward strictly along colX until collision-free (never overwrite & never cross cards).
      for (let guard = 0; guard < 120; guard += 1) {
        const blocker = findFirstBlocker(
          { x: colX, y: childY, width, height },
          allObstacles,
          CANVAS_GAP_X,
          CANVAS_GAP_Y,
        );
        if (!blocker) {
          return { x: colX, y: childY };
        }
        childY = Math.max(
          childY + CANVAS_GAP_Y,
          Math.round(blocker.y + blocker.height + CANVAS_GAP_Y),
        );
      }

      // Extreme fallback: place below the lowest obstacle in this column cleanly.
      let maxBottom = childY;
      for (const obs of allObstacles) {
        if (colX < obs.x + obs.width + CANVAS_GAP_X && colX + width + CANVAS_GAP_X > obs.x) {
          maxBottom = Math.max(maxBottom, Math.round(obs.y + obs.height + CANVAS_GAP_Y));
        }
      }
      return { x: colX, y: maxBottom };
    }
  }

  // Rule 2: Standalone creation card -> forward-only Flow-Band frontier (cohesive, no 6-lane split, no hole backfilling).
  const connectedIds = new Set<string>();
  const boxIdSet = new Set(allObstacles.map((box) => box.id));
  for (const edge of input.edges ?? []) {
    if (
      typeof edge.source === "string" &&
      typeof edge.target === "string" &&
      edge.source !== edge.target &&
      boxIdSet.has(edge.source) &&
      boxIdSet.has(edge.target)
    ) {
      connectedIds.add(edge.source);
      connectedIds.add(edge.target);
    }
  }

  const creationObstacles = allObstacles.filter(
    (box) =>
      box.chatSyncZone !== "moodboard" &&
      !isTopShelfDesignSystemBox(box) &&
      box.x >= CREATION_ORIGIN_X - 40 &&
      box.x + box.width > CREATION_ORIGIN_X - 40,
  );

  const globalPos = placeAtBandFrontier({
    baselineX: CREATION_ORIGIN_X,
    originY: CREATION_ORIGIN_Y,
    maxRowWidth: Math.max(CREATION_MAX_ROW_WIDTH, width),
    anchorBoxes: creationObstacles,
    allObstacles,
    connectedIds,
    width,
    height,
    preserveBottomClearance,
  });

  if (!options?.viewport) {
    return globalPos;
  }

  const vis = computeVisibleViewportRect(options.viewport);
  if (isRectVisibleInViewport(globalPos, width, height, vis)) {
    return globalPos;
  }

  // User panned to a distant region of the infinite canvas: extend the frontier of visible cards there
  // instead of jumping off-screen or spiral-diving into a cluster center.
  const visibleCreation = allObstacles.filter(
    (box) =>
      box.chatSyncZone !== "moodboard" &&
      !isTopShelfDesignSystemBox(box) &&
      box.x + box.width >= vis.left &&
      box.x <= vis.right &&
      box.y + box.height >= vis.top &&
      box.y <= vis.bottom,
  );

  if (visibleCreation.length > 0) {
    const localBaselineX = Math.round(Math.min(...visibleCreation.map((box) => box.x)));
    const localMaxRowWidth = Math.max(
      width,
      Math.min(CREATION_MAX_ROW_WIDTH, Math.round(vis.right - localBaselineX)),
    );
    return placeAtBandFrontier({
      baselineX: localBaselineX,
      originY: Math.round(Math.min(...visibleCreation.map((box) => box.y))),
      maxRowWidth: localMaxRowWidth,
      anchorBoxes: visibleCreation,
      allObstacles,
      connectedIds,
      width,
      height,
      preserveBottomClearance,
    });
  }

  // Panned into clean open space: start a crisp Flow Band at top-left of the usable visible viewport.
  const openX = Math.round(vis.left + 40);
  const openY = Math.round(vis.top + 40);
  return placeAtBandFrontier({
    baselineX: openX,
    originY: openY,
    maxRowWidth: Math.max(width, Math.round(vis.right - openX)),
    anchorBoxes: [],
    allObstacles,
    connectedIds,
    width,
    height,
    preserveBottomClearance,
  });
}

/**
 * Elastic downward push-down when an existing card grows vertically (e.g., streaming webpage
 * expanding from 400px to 2600px) or a new branch expands below its band.
 *
 * Shifts only bands/cards strictly below the expanded card in its horizontal corridor,
 * keeping connected workflow components intact so edges are never torn apart.
 */
export function computeDownwardPushShifts(input: {
  readonly expandedBox: {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly chatSyncZone?: CanvasPlacementZone | undefined;
  };
  readonly obstacles: readonly CanvasLayoutBox[];
  readonly edges?: readonly ExistingCanvasEdgeLike[] | undefined;
  readonly gapY?: number | undefined;
}): Array<{ id: string; deltaY: number }> {
  const { expandedBox, obstacles } = input;
  const gapY = input.gapY ?? CANVAS_GAP_Y;
  const isMoodboard = expandedBox.chatSyncZone === "moodboard";

  // Build undirected adjacency across other obstacles so whole connected bands move together.
  const otherBoxes = obstacles.filter(
    (box) =>
      box.id !== expandedBox.id &&
      (isMoodboard ? box.chatSyncZone === "moodboard" : box.chatSyncZone !== "moodboard"),
  );
  if (otherBoxes.length === 0) return [];

  const byId = new Map(otherBoxes.map((box) => [box.id, box]));
  const adj = new Map<string, Set<string>>(otherBoxes.map((box) => [box.id, new Set()]));
  for (const edge of input.edges ?? []) {
    if (typeof edge.source !== "string" || typeof edge.target !== "string") continue;
    if (!byId.has(edge.source) || !byId.has(edge.target) || edge.source === edge.target) continue;
    adj.get(edge.source)!.add(edge.target);
    adj.get(edge.target)!.add(edge.source);
  }

  // Group into connected components (with cached bounding boxes).
  const compOf = new Map<string, number>();
  const comps: CanvasLayoutBox[][] = [];
  for (const box of otherBoxes) {
    if (compOf.has(box.id)) continue;
    const compIndex = comps.length;
    const members: CanvasLayoutBox[] = [];
    const stack = [box.id];
    compOf.set(box.id, compIndex);
    while (stack.length > 0) {
      const id = stack.pop()!;
      const member = byId.get(id);
      if (member) members.push(member);
      for (const nextId of adj.get(id) ?? []) {
        if (compOf.has(nextId)) continue;
        compOf.set(nextId, compIndex);
        stack.push(nextId);
      }
    }
    comps.push(members);
  }

  // Track cumulative deltaY per component; cascade smoothly top-to-bottom.
  const compShift = new Array<number>(comps.length).fill(0);
  const activeZones: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    compIdx: number;
  }> = [
    {
      x: expandedBox.x,
      y: expandedBox.y,
      width: expandedBox.width,
      height: expandedBox.height,
      compIdx: -1,
    },
  ];

  // Process pushing zones in BFS order (bounded to avoid pathological loops).
  for (let i = 0; i < activeZones.length && i < 200; i += 1) {
    const pusher = activeZones[i]!;
    const pusherBottomWithGap = pusher.y + pusher.height + gapY;

    for (let compIdx = 0; compIdx < comps.length; compIdx += 1) {
      if (compIdx === pusher.compIdx) continue;
      const members = comps[compIdx]!;
      const currentShift = compShift[compIdx]!;

      let requiredAdditionalShift = 0;
      for (const member of members) {
        const curY = member.y + currentShift;
        // Only push cards whose top sits strictly below the pusher's top (never push siblings/ancestors above).
        if (curY <= pusher.y + 16) continue;
        const overlapsX =
          pusher.x < member.x + member.width + CANVAS_GAP_X &&
          pusher.x + pusher.width + CANVAS_GAP_X > member.x;
        if (!overlapsX) continue;
        if (curY < pusherBottomWithGap) {
          requiredAdditionalShift = Math.max(
            requiredAdditionalShift,
            Math.round(pusherBottomWithGap - curY),
          );
        }
      }

      if (requiredAdditionalShift > 0) {
        compShift[compIdx] = currentShift + requiredAdditionalShift;
        for (const member of members) {
          activeZones.push({
            x: member.x,
            y: member.y + compShift[compIdx]!,
            width: member.width,
            height: member.height,
            compIdx,
          });
        }
      }
    }
  }

  const shifts: Array<{ id: string; deltaY: number }> = [];
  for (let compIdx = 0; compIdx < comps.length; compIdx += 1) {
    const deltaY = compShift[compIdx]!;
    if (deltaY <= 0) continue;
    for (const member of comps[compIdx]!) {
      shifts.push({ id: member.id, deltaY });
    }
  }
  return shifts;
}

export interface FlowBandLayoutNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly nodeKind?: string | undefined;
  readonly artifactGroup?: CanvasArtifactGroup | undefined;
  readonly chatSyncZone?: CanvasPlacementZone | undefined;
}

export interface ShelfPlacementBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Arranges Design System cards in a single collision-free horizontal shelf directly above
 * the Creation Zone (`y + height === shelfBottomY`), aligning each card horizontally above the
 * combined span of its linked targets.
 */
export function layoutDesignSystemShelfNodes(
  designSystemNodes: readonly ShelfPlacementBox[],
  placedTargetsById: ReadonlyMap<string, { readonly x: number; readonly y: number; readonly width: number; readonly height: number }>,
  edges: readonly ExistingCanvasEdgeLike[],
  options?: {
    readonly originX?: number | undefined;
    readonly shelfBottomY?: number | undefined;
    readonly gapX?: number | undefined;
  },
): FlowBandLayoutPosition[] {
  if (designSystemNodes.length === 0) return [];
  const originX = Math.round(options?.originX ?? CREATION_ORIGIN_X);
  const shelfBottomY = Math.round(options?.shelfBottomY ?? DESIGN_SYSTEM_SHELF_BOTTOM_Y);
  const gapX = Math.round(options?.gapX ?? DESIGN_SYSTEM_SHELF_GAP_X);

  const dsIds = new Set(designSystemNodes.map((n) => n.id));
  const linkedByDs = new Map<string, Set<string>>(designSystemNodes.map((n) => [n.id, new Set()]));

  for (const edge of edges) {
    if (typeof edge.source !== "string" || typeof edge.target !== "string") continue;
    if (dsIds.has(edge.source) && placedTargetsById.has(edge.target)) {
      linkedByDs.get(edge.source)!.add(edge.target);
    }
    if (dsIds.has(edge.target) && placedTargetsById.has(edge.source)) {
      linkedByDs.get(edge.target)!.add(edge.source);
    }
  }

  const annotated = designSystemNodes.map((ds) => {
    const dsWidth = Math.max(240, Math.round(ds.width));
    const dsHeight = Math.max(200, Math.round(ds.height));
    const targetIds = [...(linkedByDs.get(ds.id) ?? [])];
    const targetRects = targetIds
      .map((id) => placedTargetsById.get(id))
      .filter((rect): rect is { x: number; y: number; width: number; height: number } => Boolean(rect));
    let desiredX = Number.POSITIVE_INFINITY;
    let hasTarget = false;
    if (targetRects.length > 0) {
      hasTarget = true;
      const minX = Math.min(...targetRects.map((t) => t.x));
      const maxRight = Math.max(...targetRects.map((t) => t.x + t.width));
      desiredX = Math.max(originX, Math.round((minX + maxRight) / 2 - dsWidth / 2));
    }
    return { ds, dsWidth, dsHeight, desiredX, hasTarget };
  });

  annotated.sort((a, b) => {
    if (a.hasTarget !== b.hasTarget) return a.hasTarget ? -1 : 1;
    if (a.desiredX !== b.desiredX) return a.desiredX - b.desiredX;
    return stableBoxCompare(a.ds, b.ds);
  });

  const positions: FlowBandLayoutPosition[] = [];
  let cursorX = originX;
  for (const entry of annotated) {
    const x = Math.round(
      Math.max(cursorX, Number.isFinite(entry.desiredX) ? entry.desiredX : cursorX),
    );
    const y = Math.round(shelfBottomY - entry.dsHeight);
    positions.push({ id: entry.ds.id, x, y });
    cursorX = x + entry.dsWidth + gapX;
  }
  return positions;
}

export interface FlowBandLayoutPosition {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface FlowBandMatrixOptions {
  readonly mode?: "flow" | "type" | undefined;
  readonly originX?: number | undefined;
  readonly originY?: number | undefined;
  readonly columnGap?: number | undefined;
  readonly branchGap?: number | undefined;
  readonly bandGap?: number | undefined;
  readonly standaloneGapX?: number | undefined;
  readonly standaloneGapY?: number | undefined;
  readonly maxStandalonePerRow?: number | undefined;
}

function stableBoxCompare(
  a: { x: number; y: number; id: string },
  b: { x: number; y: number; id: string },
): number {
  return a.y - b.y || a.x - b.x || a.id.localeCompare(b.id);
}

/**
 * Pure Flow-Band Matrix layout engine shared by backend `auto-layout` and frontend organize tools.
 *
 * Guarantees:
 * - Left moodboard items stay neatly packed left of `MOODBOARD_RIGHT_EDGE` (`>=420px` buffer).
 * - Connected workflows form horizontal Left->Right Flow Bands stacked top-to-bottom,
 *   all aligned to the same left baseline, top-aligned spine per column, left-edge aligned
 *   vertical branches, and barycenter ordering to eliminate crossed edges.
 * - Mode `"flow"`: connected workflows on top, standalone creation cards in crisp top-aligned
 *   rows below (Stitch-like boxy matrix).
 * - Mode `"type"`: standalone/single-modality cards separated into modality blocks (all 9
 *   modalities including table/chart/audio), cross-modality workflows kept intact below.
 */
export function computeFlowBandMatrixLayout(
  nodes: readonly FlowBandLayoutNode[],
  edges: readonly ExistingCanvasEdgeLike[],
  options?: FlowBandMatrixOptions,
): FlowBandLayoutPosition[] {
  if (nodes.length === 0) return [];

  const mode = options?.mode ?? "flow";
  const originX = options?.originX ?? CREATION_ORIGIN_X;
  const originY = options?.originY ?? CREATION_ORIGIN_Y;
  const columnGap = options?.columnGap ?? FLOW_COLUMN_GAP_X;
  const branchGap = options?.branchGap ?? FLOW_BRANCH_GAP_Y;
  const bandGap = options?.bandGap ?? FLOW_BAND_GAP_Y;
  const standaloneGapX = options?.standaloneGapX ?? FLOW_STANDALONE_GAP_X;
  const standaloneGapY = options?.standaloneGapY ?? FLOW_STANDALONE_GAP_Y;
  const maxStandalonePerRow = options?.maxStandalonePerRow ?? FLOW_STANDALONE_MAX_PER_ROW;

  const designSystemNodes = nodes.filter(isDesignSystemLayoutBox);
  const workNodes = nodes.filter((node) => !isDesignSystemLayoutBox(node));
  const workIds = new Set(workNodes.map((n) => n.id));
  const workEdges = edges.filter(
    (edge) =>
      typeof edge.source === "string" &&
      typeof edge.target === "string" &&
      workIds.has(edge.source) &&
      workIds.has(edge.target),
  );

  const byId = new Map(workNodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, Set<string>>(workNodes.map((n) => [n.id, new Set()]));
  const incoming = new Map<string, Set<string>>(workNodes.map((n) => [n.id, new Set()]));
  const neighbours = new Map<string, Set<string>>(workNodes.map((n) => [n.id, new Set()]));

  for (const edge of workEdges) {
    if (typeof edge.source !== "string" || typeof edge.target !== "string") continue;
    if (edge.source === edge.target || !byId.has(edge.source) || !byId.has(edge.target)) continue;
    outgoing.get(edge.source)!.add(edge.target);
    incoming.get(edge.target)!.add(edge.source);
    neighbours.get(edge.source)!.add(edge.target);
    neighbours.get(edge.target)!.add(edge.source);
  }

  // Extract connected components deterministically.
  const components: FlowBandLayoutNode[][] = [];
  const seen = new Set<string>();
  for (const start of [...workNodes].sort(stableBoxCompare)) {
    if (seen.has(start.id)) continue;
    const stack = [start.id];
    const comp: FlowBandLayoutNode[] = [];
    seen.add(start.id);
    while (stack.length > 0) {
      const id = stack.pop()!;
      const item = byId.get(id);
      if (item) comp.push(item);
      for (const nextId of neighbours.get(id) ?? []) {
        if (seen.has(nextId)) continue;
        seen.add(nextId);
        stack.push(nextId);
      }
    }
    components.push(comp.sort(stableBoxCompare));
  }

  const componentAnchor = (comp: readonly FlowBandLayoutNode[]) => {
    const ids = new Set(comp.map((n) => n.id));
    return (
      comp
        .filter((n) => ![...(incoming.get(n.id) ?? [])].some((src) => ids.has(src)))
        .sort(stableBoxCompare)[0] ?? [...comp].sort(stableBoxCompare)[0]!
    );
  };

  const layoutConnectedBands = (
    bands: readonly FlowBandLayoutNode[][],
    startY: number,
  ): { positions: FlowBandLayoutPosition[]; nextY: number } => {
    const positions: FlowBandLayoutPosition[] = [];
    let bandTop = Math.round(startY);

    const sortedBands = [...bands].sort((a, b) =>
      stableBoxCompare(componentAnchor(a), componentAnchor(b)),
    );

    for (const comp of sortedBands) {
      const ids = new Set(comp.map((n) => n.id));
      const indegree = new Map(
        comp.map((n) => [
          n.id,
          [...(incoming.get(n.id) ?? [])].filter((src) => ids.has(src)).length,
        ]),
      );
      const rank = new Map(comp.map((n) => [n.id, 0]));
      const ready = comp.filter((n) => indegree.get(n.id) === 0).sort(stableBoxCompare);
      const processed = new Set<string>();

      while (ready.length > 0) {
        const cur = ready.shift()!;
        processed.add(cur.id);
        for (const dstId of outgoing.get(cur.id) ?? []) {
          if (!ids.has(dstId)) continue;
          rank.set(dstId, Math.max(rank.get(dstId) ?? 0, (rank.get(cur.id) ?? 0) + 1));
          const nextIn = (indegree.get(dstId) ?? 0) - 1;
          indegree.set(dstId, nextIn);
          if (nextIn === 0) {
            ready.push(byId.get(dstId)!);
            ready.sort(stableBoxCompare);
          }
        }
      }

      // Cycle-safe placement for user-created back edges.
      const cyclic = comp
        .filter((n) => !processed.has(n.id))
        .sort((a, b) => a.x - b.x || stableBoxCompare(a, b));
      let cycleRank = Math.max(0, ...rank.values());
      for (const node of cyclic) {
        cycleRank += 1;
        rank.set(node.id, cycleRank);
      }

      const layers = new Map<number, FlowBandLayoutNode[]>();
      for (const node of comp) {
        const layer = rank.get(node.id) ?? 0;
        const list = layers.get(layer) ?? [];
        list.push(node);
        layers.set(layer, list);
      }

      const orderedLayers = [...layers.keys()].sort((a, b) => a - b);
      const placedY = new Map<string, number>();
      let colX = Math.round(originX);
      let bandMaxHeight = 0;

      for (const layer of orderedLayers) {
        const group = layers.get(layer)!;
        const isFirstLayer = layer === orderedLayers[0];
        const monoliths = group.filter(
          (n) => Math.max(80, Math.round(n.height)) >= TALL_MONOLITH_HEIGHT,
        );
        const compacts = group.filter(
          (n) => Math.max(80, Math.round(n.height)) < TALL_MONOLITH_HEIGHT,
        );

        const sortSubset = (subset: FlowBandLayoutNode[]) => {
          if (isFirstLayer) {
            subset.sort(stableBoxCompare);
          } else {
            const barycenter = (node: FlowBandLayoutNode): number => {
              const parentYs: number[] = [];
              for (const srcId of incoming.get(node.id) ?? []) {
                const py = placedY.get(srcId);
                if (py !== undefined) parentYs.push(py);
              }
              if (parentYs.length === 0) return Number.POSITIVE_INFINITY;
              return parentYs.reduce((acc, v) => acc + v, 0) / parentYs.length;
            };
            subset.sort((a, b) => barycenter(a) - barycenter(b) || stableBoxCompare(a, b));
          }
        };

        sortSubset(monoliths);
        sortSubset(compacts);

        // When a column mixes tall monoliths (e.g. 10,000px webpages) and compact cards,
        // split them into side-by-side TOP-ALIGNED sub-columns so nothing gets pushed down 10,000px
        // and every tall monolith expands strictly horizontally along bandTop.
        // - Layer 0: [monoliths... | compacts] -> compact sources sit right beside the webpage & next to Layer 1.
        // - Layer >= 1: [compacts | monoliths...] -> compact targets sit right next to Layer k-1, monoliths side-by-side to the right.
        const monolithCols = monoliths.map((m) => [m]);
        const subColumns: FlowBandLayoutNode[][] =
          monolithCols.length > 0 && compacts.length > 0
            ? isFirstLayer
              ? [...monolithCols, compacts]
              : [compacts, ...monolithCols]
            : monolithCols.length > 0
              ? monolithCols
              : [compacts];

        for (const subCol of subColumns) {
          const colWidth = Math.max(...subCol.map((n) => Math.max(120, Math.round(n.width))));
          let cursorY = bandTop;
          for (const node of subCol) {
            const h = Math.max(80, Math.round(node.height));
            positions.push({ id: node.id, x: colX, y: cursorY });
            placedY.set(node.id, cursorY + h / 2);
            cursorY += h + branchGap;
          }
          const colHeight = subCol.length > 0 ? cursorY - branchGap - bandTop : 0;
          bandMaxHeight = Math.max(bandMaxHeight, colHeight);
          colX += colWidth + columnGap;
        }
      }

      bandTop += bandMaxHeight + bandGap;
    }

    return { positions, nextY: bandTop };
  };

  /**
   * Tight actual-width right-aligned moodboard columns (48px col gap, 48px row gap,
   * 200px clean buffer from Creation Zone) — eliminates wide dead gaps between narrow portrait posters.
   */
  const layoutMoodboard = (items: readonly FlowBandLayoutNode[]): FlowBandLayoutPosition[] => {
    if (items.length === 0) return [];
    const sorted = [...items].sort(stableBoxCompare);
    const colCount = Math.min(MOODBOARD_COLS, sorted.length);
    const colItems: FlowBandLayoutNode[][] = Array.from({ length: colCount }, () => []);
    const colHeights = new Array<number>(colCount).fill(0);

    // Fill right-to-left (col 0 = rightmost column adjacent to Creation Zone) balancing column heights.
    for (const node of sorted) {
      let bestCol = 0;
      for (let c = 1; c < colCount; c += 1) {
        if (colHeights[c]! < colHeights[bestCol]!) bestCol = c;
      }
      colItems[bestCol]!.push(node);
      const h = Math.max(60, Math.round(node.height));
      colHeights[bestCol] =
        colHeights[bestCol]! + h + MOODBOARD_ROW_GAP + MOODBOARD_LABEL_CLEARANCE;
    }

    const colWidths = colItems.map((list) =>
      Math.max(80, ...list.map((n) => Math.max(80, Math.round(n.width)))),
    );
    const positions: FlowBandLayoutPosition[] = [];
    let cursorRight = MOODBOARD_RIGHT_EDGE;

    for (let c = 0; c < colCount; c += 1) {
      const colWidth = colWidths[c]!;
      const colLeft = Math.round(cursorRight - colWidth);
      let y = MOODBOARD_ORIGIN_Y;
      for (const node of colItems[c]!) {
        const w = Math.max(80, Math.round(node.width));
        const h = Math.max(60, Math.round(node.height));
        // Align cards flush to column left edge so vertical seams stay laser-straight.
        positions.push({ id: node.id, x: colLeft + Math.max(0, colWidth - w), y });
        y += h + MOODBOARD_ROW_GAP + MOODBOARD_LABEL_CLEARANCE;
      }
      cursorRight = colLeft - MOODBOARD_COL_GAP;
    }

    return positions;
  };

  if (mode === "type") {
    const moodboardNodes: FlowBandLayoutNode[] = [];
    const singleModalityNodes: FlowBandLayoutNode[] = [];
    const crossWorkflows: FlowBandLayoutNode[][] = [];

    for (const comp of components) {
      if (comp.length > 1) {
        const hasMoodboard = comp.some((n) => n.chatSyncZone === "moodboard");
        const hasCreation = comp.some((n) => n.chatSyncZone !== "moodboard");
        const modalities = new Set(comp.map((n) => n.artifactGroup ?? "text"));
        if ((hasMoodboard && hasCreation) || modalities.size > 1) {
          crossWorkflows.push(comp);
          continue;
        }
      }
      for (const node of comp) {
        if (node.chatSyncZone === "moodboard") moodboardNodes.push(node);
        else singleModalityNodes.push(node);
      }
    }

    const moodboardPositions = layoutMoodboard(moodboardNodes);
    const buckets = new Map<CanvasArtifactGroup, FlowBandLayoutNode[]>(
      ALL_CANVAS_MODALITIES.map((group) => [group, []]),
    );
    for (const node of singleModalityNodes) {
      const group = node.artifactGroup ?? "text";
      buckets.get(group)!.push(node);
    }

    const typePositions: FlowBandLayoutPosition[] = [];
    let laneX = Math.round(originX);
    let maxBottom = Math.round(originY);

    for (const group of ALL_CANVAS_MODALITIES) {
      const items = buckets.get(group)!;
      if (items.length === 0) continue;
      items.sort(stableBoxCompare);
      const widest = Math.max(...items.map((n) => Math.max(120, Math.round(n.width))));
      const hasTallMonolith = items.some(
        (n) => Math.max(80, Math.round(n.height)) >= TALL_MONOLITH_HEIGHT,
      );
      const laneMaxWidth = Math.max(MODALITY_LANE_WIDTHS[group], widest);
      let x = laneX;
      let y = Math.round(originY);
      let rowHeight = 0;
      let laneMaxRight = laneX;

      for (const node of items) {
        const w = Math.max(120, Math.round(node.width));
        const h = Math.max(80, Math.round(node.height));
        if (!hasTallMonolith && x > laneX && x + w > laneX + laneMaxWidth) {
          x = laneX;
          y += rowHeight + standaloneGapY;
          rowHeight = 0;
        }
        typePositions.push({ id: node.id, x, y });
        laneMaxRight = Math.max(laneMaxRight, x + w);
        maxBottom = Math.max(maxBottom, y + h);
        x += w + CANVAS_GAP_X;
        rowHeight = Math.max(rowHeight, h);
      }

      laneX = Math.max(laneMaxRight, laneX + MODALITY_LANE_WIDTHS[group]) + MODALITY_LANE_GAP_X;
    }

    const crossStartY = singleModalityNodes.length > 0 ? maxBottom + bandGap : originY;
    const crossResult = layoutConnectedBands(crossWorkflows, crossStartY);

    const nonDsPositions = [...moodboardPositions, ...typePositions, ...crossResult.positions];
    const placedTargetsById = new Map<
      string,
      { x: number; y: number; width: number; height: number }
    >();
    for (const pos of nonDsPositions) {
      const node = byId.get(pos.id);
      if (!node) continue;
      placedTargetsById.set(pos.id, {
        x: pos.x,
        y: pos.y,
        width: Math.max(80, Math.round(node.width)),
        height: Math.max(60, Math.round(node.height)),
      });
    }
    const dsPositions = layoutDesignSystemShelfNodes(designSystemNodes, placedTargetsById, edges, {
      originX,
      shelfBottomY: Math.round(originY - DESIGN_SYSTEM_SHELF_GAP_Y),
    });

    return [...nonDsPositions, ...dsPositions];
  }

  // Default mode: "flow" — Widescreen-Balanced Flow-Band Matrix:
  // Each connected workflow, standalone creation gallery, and unconnected reference gallery is a tidy
  // rectangular block. Short blocks stack cleanly on the left baseline; whenever a tall monolith
  // (like a 3000-10000px webpage) occupies a column, subsequent blocks open cleanly to its right at y=originY.
  const connectedBands: FlowBandLayoutNode[][] = [];
  const standaloneMoodboard: FlowBandLayoutNode[] = [];
  const standaloneCreation: FlowBandLayoutNode[] = [];

  for (const comp of components) {
    if (comp.length > 1) {
      connectedBands.push(comp);
    } else if (comp[0]) {
      if (comp[0].chatSyncZone === "moodboard") standaloneMoodboard.push(comp[0]);
      else standaloneCreation.push(comp[0]);
    }
  }

  /**
   * Column-aligned boxy grid for a standalone modality block:
   * - Every column has a uniform width (max card width in that column) so vertical seams align laser-straight.
   * - Strict 48px horizontal & vertical intra-group gaps.
   */
  const layoutColumnAlignedGridLocal = (
    items: readonly FlowBandLayoutNode[],
  ): { positions: FlowBandLayoutPosition[]; width: number; height: number } => {
    if (items.length === 0) return { positions: [], width: 0, height: 0 };
    const sorted = [...items].sort(stableBoxCompare);
    const maxItemWidth = Math.max(...sorted.map((n) => Math.max(120, Math.round(n.width))));
    const hasTallMonolith = sorted.some(
      (n) => Math.max(80, Math.round(n.height)) >= TALL_MONOLITH_HEIGHT,
    );
    const cols = hasTallMonolith
      ? sorted.length
      : maxItemWidth >= 900
        ? Math.min(2, sorted.length)
        : sorted.length <= 3
          ? sorted.length
          : sorted.length <= 6
            ? 3
            : Math.min(maxStandalonePerRow, 4);

    const rowCount = Math.ceil(sorted.length / cols);
    const colWidths = new Array<number>(cols).fill(0);
    const rowHeights = new Array<number>(rowCount).fill(0);

    for (let idx = 0; idx < sorted.length; idx += 1) {
      const node = sorted[idx]!;
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      colWidths[col] = Math.max(colWidths[col]!, Math.max(120, Math.round(node.width)));
      rowHeights[row] = Math.max(rowHeights[row]!, Math.max(80, Math.round(node.height)));
    }

    const colXs: number[] = [];
    let curX = 0;
    for (let col = 0; col < cols; col += 1) {
      colXs.push(curX);
      curX += colWidths[col]! + standaloneGapX;
    }

    const rowYs: number[] = [];
    let curY = 0;
    for (let row = 0; row < rowCount; row += 1) {
      rowYs.push(curY);
      curY += rowHeights[row]! + standaloneGapY;
    }

    const positions: FlowBandLayoutPosition[] = [];
    for (let idx = 0; idx < sorted.length; idx += 1) {
      const node = sorted[idx]!;
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      positions.push({ id: node.id, x: colXs[col]!, y: rowYs[row]! });
    }

    const totalWidth = cols > 0 ? curX - standaloneGapX : 0;
    const totalHeight = rowCount > 0 ? curY - standaloneGapY : 0;
    return { positions, width: totalWidth, height: totalHeight };
  };

  type LocalBlock = {
    readonly id: string;
    readonly width: number;
    readonly height: number;
    readonly positions: readonly FlowBandLayoutPosition[];
  };
  const blocks: LocalBlock[] = [];

  const sortedBands = [...connectedBands].sort((a, b) =>
    stableBoxCompare(componentAnchor(a), componentAnchor(b)),
  );
  for (let i = 0; i < sortedBands.length; i += 1) {
    const band = sortedBands[i]!;
    const raw = layoutConnectedBands([band], 0).positions;
    if (raw.length === 0) continue;
    const minX = Math.min(...raw.map((p) => p.x));
    const minY = Math.min(...raw.map((p) => p.y));
    const localPos = raw.map((p) => ({ id: p.id, x: p.x - minX, y: p.y - minY }));
    let width = 0;
    let height = 0;
    for (const pos of localPos) {
      const n = byId.get(pos.id);
      if (!n) continue;
      width = Math.max(width, pos.x + Math.max(120, Math.round(n.width)));
      height = Math.max(height, pos.y + Math.max(80, Math.round(n.height)));
    }
    blocks.push({ id: `band-${i}`, width, height, positions: localPos });
  }

  if (standaloneCreation.length > 0) {
    // Separate standalone AI artifacts cleanly by modality (images, webpages, videos, docs, etc.)
    // so HTML webpages never mix into the image grid.
    const byModality = new Map<CanvasArtifactGroup, FlowBandLayoutNode[]>();
    for (const node of standaloneCreation) {
      const group = node.artifactGroup ?? "text";
      const list = byModality.get(group) ?? [];
      list.push(node);
      byModality.set(group, list);
    }
    for (const group of ALL_CANVAS_MODALITIES) {
      const groupItems = byModality.get(group);
      if (!groupItems || groupItems.length === 0) continue;
      const gridBlock = layoutColumnAlignedGridLocal(groupItems);
      blocks.push({
        id: `standalone-${group}`,
        width: gridBlock.width,
        height: gridBlock.height,
        positions: gridBlock.positions,
      });
    }
  }

  const moodboardPositions = layoutMoodboard(standaloneMoodboard);

  const blockOffsets = new Map(
    packWidescreenBlocks(blocks, { originX, originY, gapY: bandGap }).map((p) => [p.id, p]),
  );

  const finalPositions: FlowBandLayoutPosition[] = [...moodboardPositions];
  for (const block of blocks) {
    const offset = blockOffsets.get(block.id);
    if (!offset) continue;
    for (const pos of block.positions) {
      finalPositions.push({
        id: pos.id,
        x: Math.round(offset.x + pos.x),
        y: Math.round(offset.y + pos.y),
      });
    }
  }

  const placedTargetsById = new Map<
    string,
    { x: number; y: number; width: number; height: number }
  >();
  for (const pos of finalPositions) {
    const node = byId.get(pos.id);
    if (!node) continue;
    placedTargetsById.set(pos.id, {
      x: pos.x,
      y: pos.y,
      width: Math.max(80, Math.round(node.width)),
      height: Math.max(60, Math.round(node.height)),
    });
  }
  const dsPositions = layoutDesignSystemShelfNodes(designSystemNodes, placedTargetsById, edges, {
    originX,
    shelfBottomY: Math.round(originY - DESIGN_SYSTEM_SHELF_GAP_Y),
  });

  return [...finalPositions, ...dsPositions];
}

/**
 * Fixed-anchor 3-column masonry pack for left-side Moodboard cards.
 * Fills right-to-left (`col 2 -> col 1 -> col 0`) so uploaded items stay visibly
 * adjacent to the Creation Zone while maintaining at least a `MOODBOARD_BUFFER_TO_CREATION` (420px)
 * channel to `CREATION_ORIGIN_X` (80).
 */
export function computeMoodboardPlacement(
  input: CanvasPlacementInput,
  size: { width: number; height: number },
): { x: number; y: number } {
  const width = Math.max(80, Math.round(size.width));
  const height = Math.max(60, Math.round(size.height));
  const originX = MOODBOARD_ORIGIN_X;
  const stripLeft = originX - MOODBOARD_BOUND_PADDING;
  const stripRight = MOODBOARD_RIGHT_EDGE;

  const colBottoms = new Array<number>(MOODBOARD_COLS).fill(MOODBOARD_ORIGIN_Y);
  const allObstacles = extractCanvasObstacleBoxes(input);

  for (const box of allObstacles) {
    if (box.chatSyncZone !== "moodboard") continue;
    if (box.x < stripLeft || box.x >= stripRight) continue;
    const rawCol = Math.round((box.x - originX) / MOODBOARD_STRIDE_X);
    const col = Math.max(0, Math.min(MOODBOARD_COLS - 1, rawCol));
    const cardBottom = Math.round(
      box.y + box.height + MOODBOARD_ROW_GAP + MOODBOARD_LABEL_CLEARANCE,
    );
    if (cardBottom > colBottoms[col]!) {
      colBottoms[col] = cardBottom;
    }
  }

  // Prefer rightmost column first (closest to the 420px separation channel).
  let bestCol = MOODBOARD_COLS - 1;
  for (let col = MOODBOARD_COLS - 2; col >= 0; col -= 1) {
    if (colBottoms[col]! < colBottoms[bestCol]!) {
      bestCol = col;
    }
  }

  const colX = Math.min(originX + bestCol * MOODBOARD_STRIDE_X, MOODBOARD_RIGHT_EDGE - width);
  let colY = colBottoms[bestCol]!;
  for (let guard = 0; guard < 40; guard += 1) {
    const blocker = findFirstBlocker(
      { x: colX, y: colY, width, height },
      allObstacles,
      MOODBOARD_COL_GAP,
      MOODBOARD_ROW_GAP,
    );
    if (!blocker) break;
    colY = Math.max(
      colY + MOODBOARD_ROW_GAP + MOODBOARD_LABEL_CLEARANCE,
      Math.round(blocker.y + blocker.height + MOODBOARD_ROW_GAP + MOODBOARD_LABEL_CLEARANCE),
    );
  }

  return { x: colX, y: colY };
}

/**
 * Unified single entrypoint for all canvas card insertion paths (AI, Inspiration, Library,
 * Chat Sync, and canvas drops).
 */
export function computeUnifiedCardPlacement(
  input: CanvasPlacementInput,
  size: { width: number; height: number },
  zone: CanvasPlacementZone = "creation",
  options?: CreationPlacementOptions,
): { x: number; y: number } {
  return zone === "moodboard"
    ? computeMoodboardPlacement(input, size)
    : computeCreationZonePlacement(input, size, options);
}

/**
 * Row-aware compact grid placement for multi-file drops and clipboard batch pastes.
 * - Single item: respects the user's exact cursor drop position.
 * - 2+ items: arranges into a balanced 2..4 column moodboard grid with clean gaps
 *   (`gapX = 24px`, `gapY = 32px`), row-height awareness (no overlap between portrait
 *   and landscape cards), and collision avoidance against existing canvas cards.
 */
export function placeBatchCardsInGrid(input: {
  readonly origin: { readonly x: number; readonly y: number };
  readonly items: ReadonlyArray<{ readonly width: number; readonly height: number }>;
  readonly obstacles?: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }>;
  readonly maxColumns?: number;
  readonly gapX?: number;
  readonly gapY?: number;
  /** When true, even a single item avoids overlapping existing obstacles (e.g. paste/click-add). */
  readonly avoidSingleOverlap?: boolean;
}): Array<{ x: number; y: number }> {
  const { origin, items } = input;
  if (items.length === 0) return [];
  if (items.length === 1 && !input.avoidSingleOverlap) {
    return [{ x: Math.round(origin.x), y: Math.round(origin.y) }];
  }

  const gapX = input.gapX ?? 24;
  const gapY = input.gapY ?? 32;
  const cols =
    input.maxColumns && input.maxColumns > 0
      ? Math.min(items.length, input.maxColumns)
      : items.length <= 3
        ? items.length
        : Math.min(4, Math.ceil(Math.sqrt(items.length)));

  const placedObstacles: Array<{ x: number; y: number; width: number; height: number }> = [
    ...(input.obstacles ?? []),
  ];
  const results: Array<{ x: number; y: number }> = [];

  let curY = Math.round(origin.y);
  let idx = 0;

  while (idx < items.length) {
    let curX = Math.round(origin.x);
    let rowMaxBottom = curY;

    for (let col = 0; col < cols && idx < items.length; col += 1) {
      const raw = items[idx]!;
      const width = Math.max(80, Math.round(raw.width));
      const height = Math.max(60, Math.round(raw.height));
      let x = curX;
      const y = curY;

      // Avoid stomping on pre-existing canvas cards while preserving tidy row alignment.
      for (let guard = 0; guard < 30; guard += 1) {
        const blocker = placedObstacles.find(
          (obs) =>
            x < obs.x + obs.width + gapX &&
            x + width + gapX > obs.x &&
            y < obs.y + obs.height + gapY &&
            y + height + gapY > obs.y,
        );
        if (!blocker) break;
        x = Math.round(blocker.x + blocker.width + gapX);
      }

      results.push({ x, y });
      placedObstacles.push({ x, y, width, height });
      curX = x + width + gapX;
      if (y + height > rowMaxBottom) {
        rowMaxBottom = y + height;
      }
      idx += 1;
    }

    curY = rowMaxBottom + gapY;
  }

  return results;
}
