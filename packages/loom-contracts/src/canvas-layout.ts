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
  | "presentation"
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
  /** Reserves clear horizontal room to the left of the placed card for upcoming upstream process cards so the card never jumps rightward when milestones materialize. */
  readonly reserveLeftWidth?: number | undefined;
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
  readonly processRole?: string | undefined;
  readonly processForCardId?: string | undefined;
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
  readonly processRole?: unknown;
  readonly processForCardId?: unknown;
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
  readonly processRole?: unknown;
  readonly processForCardId?: unknown;
}

export interface ExistingCanvasGroupLike {
  readonly id?: unknown;
  readonly x?: unknown;
  readonly y?: unknown;
  readonly width?: unknown;
  readonly height?: unknown;
  readonly chatSyncZone?: unknown;
  readonly processRole?: unknown;
  readonly processForCardId?: unknown;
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
  audio: { width: 380, height: 188 },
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

/**
 * Returns true when stored card dimensions are missing or noticeably off-aspect compared to
 * the target media dimensions or aspect preset (e.g. a 320x240 placeholder holding a 3:4 poster).
 */
export function isCanvasCardAspectMismatched(
  currentWidth: number | undefined,
  currentHeight: number | undefined,
  targetWidth: number,
  targetHeight: number,
  tolerance = 0.03,
): boolean {
  if (
    typeof currentWidth !== "number" ||
    !Number.isFinite(currentWidth) ||
    currentWidth <= 0 ||
    typeof currentHeight !== "number" ||
    !Number.isFinite(currentHeight) ||
    currentHeight <= 0 ||
    !Number.isFinite(targetWidth) ||
    targetWidth <= 0 ||
    !Number.isFinite(targetHeight) ||
    targetHeight <= 0
  ) {
    return true;
  }
  const currentRatio = currentWidth / currentHeight;
  const targetRatio = targetWidth / targetHeight;
  return Math.abs(currentRatio - targetRatio) / targetRatio > tolerance;
}

/**
 * Resolves the authoritative canvas display size for an image card.
 * Real pixel dimensions always win over requested aspect presets because models may output a
 * slightly different ratio than requested.
 */
export function resolveCanonicalImageCardSize(input: {
  readonly naturalWidth?: number | undefined;
  readonly naturalHeight?: number | undefined;
  readonly aspectRatio?: string | undefined;
}): { width: number; height: number } | undefined {
  if (
    typeof input.naturalWidth === "number" &&
    Number.isFinite(input.naturalWidth) &&
    input.naturalWidth > 0 &&
    typeof input.naturalHeight === "number" &&
    Number.isFinite(input.naturalHeight) &&
    input.naturalHeight > 0
  ) {
    return estimateCanvasImageDisplaySize(input.naturalWidth, input.naturalHeight);
  }
  return resolveImageAspectSize(input.aspectRatio);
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

export const CANVAS_GAP_X = 48;
export const CANVAS_GAP_Y = 48;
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
export const WIDESCREEN_STACK_THRESHOLD_Y = 1480;
export const WIDESCREEN_BLOCK_GAP_X = 200;

export interface WidescreenBlockInput {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  /** When true (and height < TALL_MONOLITH_HEIGHT), allows stacking consecutive bounded blocks in one column up to stackThresholdY. */
  readonly allowStack?: boolean | undefined;
}

export interface WidescreenBlockPlacement {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/**
 * Packs independent canvas blocks (connected workflow flows, standalone modality grids)
 * across a balanced 16:9 widescreen board: bounded short blocks with `allowStack: true` may stack
 * vertically within `stackThresholdY` (`1480px`), while tall monolith blocks and non-stacking blocks
 * open cleanly left-to-right at `y = originY`. Guaranteed 100% overlap-free.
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
  const gapY = Math.round(options?.gapY ?? FLOW_BAND_GAP_Y);
  const stackThresholdY = Math.round(options?.stackThresholdY ?? WIDESCREEN_STACK_THRESHOLD_Y);

  const placements: WidescreenBlockPlacement[] = [];
  let colX = originX;
  let colWidth = 0;
  let colNextY = originY;
  let colAllowStack = false;

  for (const block of blocks) {
    const w = Math.max(120, Math.round(block.width));
    const h = Math.max(80, Math.round(block.height));
    const wantsStack = Boolean(block.allowStack) && h < TALL_MONOLITH_HEIGHT;
    const canStackInCurrentCol =
      wantsStack && colAllowStack && colWidth > 0 && colNextY - originY + h <= stackThresholdY;

    if (canStackInCurrentCol) {
      placements.push({ id: block.id, x: colX, y: colNextY });
      colWidth = Math.max(colWidth, w);
      colNextY = Math.round(colNextY + h + gapY);
    } else {
      if (colWidth > 0) {
        colX = Math.round(colX + colWidth + gapX);
      }
      placements.push({ id: block.id, x: colX, y: originY });
      colWidth = w;
      colNextY = Math.round(originY + h + gapY);
      colAllowStack = wantsStack;
    }
  }

  return placements;
}

export const MODALITY_LANE_WIDTHS: Record<CanvasArtifactGroup, number> = {
  image: 960,
  video: 992,
  presentation: 1200,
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
  "presentation",
  "text",
  "storyboard",
  "sketch",
  "table",
  "chart",
  "audio",
  "page",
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

export function isDesignSystemLayoutBox(box: { readonly nodeKind?: string | undefined }): boolean {
  return box.nodeKind === "design-system";
}

export function isTopShelfDesignSystemCandidate(box: {
  readonly nodeKind?: string | undefined;
  readonly processRole?: string | undefined;
  readonly processForCardId?: string | undefined;
}): boolean {
  return isDesignSystemLayoutBox(box) && !box.processForCardId && box.processRole !== "design-spec";
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function inferArtifactGroupFromNodeKind(
  kind?: unknown,
  artifactFormat?: unknown,
): CanvasArtifactGroup {
  if (kind === "video" || kind === "clip") return "video";
  if (kind === "presentation" || artifactFormat === "presentation") return "presentation";
  if (kind === "page" || kind === "webpage" || kind === "html") return "page";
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

function normalizeNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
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
    const processRole = normalizeNonEmptyString(img.processRole);
    const processForCardId = normalizeNonEmptyString(img.processForCardId);
    boxes.push({
      id: img.id,
      x: asFiniteNumber(img.x, 0),
      y: asFiniteNumber(img.y, 0),
      width: Math.max(80, hasNatural ? estimated.width : explicitW || estimated.width),
      height: Math.max(60, hasNatural ? estimated.height : explicitH || estimated.height),
      chatSyncZone: normalizeZone(img.chatSyncZone),
      artifactGroup: "image",
      ...(processRole ? { processRole } : {}),
      ...(processForCardId ? { processForCardId } : {}),
    });
  }

  for (const node of input.basicNodes ?? []) {
    if (typeof node.id !== "string" || !node.id) continue;
    const fallbackSize = resolveCanvasCardDefaultSize(node.kind);
    const processRole = normalizeNonEmptyString(node.processRole);
    const processForCardId = normalizeNonEmptyString(node.processForCardId);
    boxes.push({
      id: node.id,
      x: asFiniteNumber(node.x, 0),
      y: asFiniteNumber(node.y, 0),
      width: Math.max(120, asFiniteNumber(node.width, fallbackSize.width)),
      height: Math.max(80, asFiniteNumber(node.height, fallbackSize.height)),
      nodeKind: typeof node.kind === "string" ? node.kind : undefined,
      chatSyncZone: normalizeZone(node.chatSyncZone),
      artifactGroup: inferArtifactGroupFromNodeKind(node.kind, node.artifactFormat),
      ...(processRole ? { processRole } : {}),
      ...(processForCardId ? { processForCardId } : {}),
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
    const processRole = normalizeNonEmptyString(group.processRole);
    const processForCardId = normalizeNonEmptyString(group.processForCardId);
    boxes.push({
      id: group.id,
      x: asFiniteNumber(group.x, 0),
      y: asFiniteNumber(group.y, 0),
      width: Math.max(120, asFiniteNumber(group.width, 400)),
      height: Math.max(80, asFiniteNumber(group.height, 320)),
      chatSyncZone: normalizeZone(group.chatSyncZone),
      artifactGroup: "image",
      ...(processRole ? { processRole } : {}),
      ...(processForCardId ? { processForCardId } : {}),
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

const MONOLITH_BOTTOM_CLEARANCE_DEPTH = 2600;
const PRIMARY_ISLAND_GAP_PX = 1800;

function hasObstacleDirectlyBelow(
  x: number,
  y: number,
  width: number,
  height: number,
  obstacles: readonly CanvasLayoutBox[],
  gapX: number,
): boolean {
  const clearanceBottom = y + Math.max(height + 1200, MONOLITH_BOTTOM_CLEARANCE_DEPTH);
  for (const obs of obstacles) {
    const overlapsX = x < obs.x + obs.width + gapX && x + width + gapX > obs.x;
    if (overlapsX && obs.y >= y && obs.y < clearanceBottom) {
      return true;
    }
  }
  return false;
}

/**
 * Selects the primary workspace spatial island when stray/remote cards sit >1800px away
 * from the main board, preventing one outlier image at x=10000 from hijacking skylineRightEdge.
 */
function selectPrimarySpatialIsland(
  boxes: readonly CanvasLayoutBox[],
  viewportRect?: { left: number; top: number; right: number; bottom: number },
): readonly CanvasLayoutBox[] {
  if (boxes.length <= 1) return boxes;
  const visited = new Set<string>();
  const islands: CanvasLayoutBox[][] = [];

  for (const seed of boxes) {
    if (visited.has(seed.id)) continue;
    const island: CanvasLayoutBox[] = [];
    const queue = [seed];
    visited.add(seed.id);
    while (queue.length > 0) {
      const cur = queue.pop()!;
      island.push(cur);
      for (const other of boxes) {
        if (visited.has(other.id)) continue;
        const gapX = Math.max(0, other.x - (cur.x + cur.width), cur.x - (other.x + other.width));
        const gapY = Math.max(0, other.y - (cur.y + cur.height), cur.y - (other.y + other.height));
        if (gapX <= PRIMARY_ISLAND_GAP_PX && gapY <= PRIMARY_ISLAND_GAP_PX) {
          visited.add(other.id);
          queue.push(other);
        }
      }
    }
    islands.push(island);
  }

  if (islands.length <= 1) return boxes;

  const distScore = (island: readonly CanvasLayoutBox[]): number => {
    const minX = Math.min(...island.map((b) => b.x));
    const minY = Math.min(...island.map((b) => b.y));
    return Math.hypot(Math.max(0, minX - CREATION_ORIGIN_X), Math.max(0, minY - CREATION_ORIGIN_Y));
  };

  if (viewportRect) {
    const visibleIslands = islands.filter((island) =>
      island.some(
        (b) =>
          b.x + b.width >= viewportRect.left &&
          b.x <= viewportRect.right &&
          b.y + b.height >= viewportRect.top &&
          b.y <= viewportRect.bottom,
      ),
    );
    if (visibleIslands.length > 0) {
      let bestVisible = visibleIslands[0]!;
      for (const isl of visibleIslands.slice(1)) {
        if (
          isl.length > bestVisible.length ||
          (isl.length === bestVisible.length && distScore(isl) < distScore(bestVisible))
        ) {
          bestVisible = isl;
        }
      }
      return bestVisible;
    }
  }

  const maxCount = Math.max(...islands.map((isl) => isl.length));
  const candidates = islands.filter((isl) => maxCount < 3 || isl.length * 2 >= maxCount);
  let best = candidates[0] ?? islands[0]!;
  let bestScore = Infinity;
  for (const island of candidates) {
    const score = distScore(island);
    if (
      score < bestScore - 1 ||
      (Math.abs(score - bestScore) <= 1 && island.length > best.length)
    ) {
      best = island;
      bestScore = score;
    }
  }
  return best;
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

function isTopShelfDesignSystemBox(box: CanvasLayoutBox): boolean {
  return isTopShelfDesignSystemCandidate(box) && box.y + box.height <= CREATION_ORIGIN_Y;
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
 * Unified 4-priority placement for Creation Zone (`x >= 80, y >= 80`), strictly aligned with the
 * 3-zone / 2-class canvas architecture:
 * 1. Explicit Upstream (`upstreamNodeId` / `upstreamNodeIds`):
 *    - Solely from Top Shelf Design System(s): lands below in Creation Zone (`y = CREATION_ORIGIN_Y`),
 *      stacking bounded children within `1480px` height or expanding monoliths rightward.
 *    - From Creation/Moodboard parent(s): sits `+96px` to the right; bounded siblings stack vertically
 *      (stepping right past tall monolith blockers), while monolith siblings expand horizontally side-by-side.
 * 2. Modality Cluster Affinity (standalone cards): joins existing same-modality cluster horizontally or
 *    wraps within `1480px` column budget for bounded cards; HTML monoliths extend the Right-Wing row horizontally.
 * 3. Active Skyline Frontier: extends rightward from the top skyline edge (`y = skylineTopY`) with guaranteed clear bottom runway for monoliths.
 * 4. Far-Panned Isolated Viewport: only opens a local island when the visible cluster is >2000px away from the main board (or empty space).
 */
export function computeCreationZonePlacement(
  input: CanvasPlacementInput,
  size: { width: number; height: number },
  options?: CreationPlacementOptions,
): { x: number; y: number } {
  const width = Math.max(120, Math.round(size.width));
  const height = Math.max(80, Math.round(size.height));
  const allObstacles = extractCanvasObstacleBoxes(input);
  const isMonolith = Boolean(
    options?.preserveBottomClearance ??
      (options?.artifactGroup === "page" || height >= TALL_MONOLITH_HEIGHT),
  );
  const preserveBottomClearance = isMonolith;
  const reserveLeftWidth =
    typeof options?.reserveLeftWidth === "number" &&
    Number.isFinite(options.reserveLeftWidth) &&
    options.reserveLeftWidth > 0
      ? Math.round(options.reserveLeftWidth)
      : 0;

  const boxById = new Map(allObstacles.map((box) => [box.id, box]));
  const vis = options?.viewport ? computeVisibleViewportRect(options.viewport) : undefined;
  // Edges involving a Top Shelf Design System are cross-zone vertical references — they must never
  // treat target cards as horizontal workflow chains. Process cards & their owning target card form
  // an explicit connected workflow unit so they never act as standalone modality magnets.
  const horizontalConnectedIds = new Set<string>();
  for (const box of allObstacles) {
    if (box.processForCardId) {
      horizontalConnectedIds.add(box.id);
      horizontalConnectedIds.add(box.processForCardId);
    }
  }
  for (const edge of input.edges ?? []) {
    if (
      typeof edge.source !== "string" ||
      typeof edge.target !== "string" ||
      edge.source === edge.target
    ) {
      continue;
    }
    const srcBox = boxById.get(edge.source);
    const dstBox = boxById.get(edge.target);
    if (!srcBox || !dstBox) continue;
    if (isTopShelfDesignSystemBox(srcBox) || isTopShelfDesignSystemBox(dstBox)) continue;
    horizontalConnectedIds.add(edge.source);
    horizontalConnectedIds.add(edge.target);
  }

  const scanRightwardOnRow = (
    startX: number,
    rowY: number,
    gapX: number,
    requireBottomClear: boolean,
    leftReserve = 0,
  ): { x: number; y: number } => {
    const horizontalGap = leftReserve > 0 ? WIDESCREEN_BLOCK_GAP_X : FLOW_STANDALONE_GAP_X;
    const collisionObstacles =
      leftReserve > 0
        ? allObstacles.filter((obs) => !isTopShelfDesignSystemBox(obs))
        : allObstacles;
    let candX = Math.round(startX);
    for (let guard = 0; guard < 120; guard += 1) {
      const checkBox =
        leftReserve > 0
          ? { x: candX - leftReserve, y: rowY, width: width + leftReserve, height }
          : { x: candX, y: rowY, width, height };
      const blocker = findFirstBlocker(
        checkBox,
        collisionObstacles,
        horizontalGap,
        FLOW_STANDALONE_GAP_Y,
      );
      const bottomBlocked =
        requireBottomClear &&
        hasObstacleDirectlyBelow(candX, rowY, width, height, allObstacles, FLOW_STANDALONE_GAP_X);
      if (!blocker && !bottomBlocked) {
        return { x: candX, y: rowY };
      }
      if (blocker) {
        candX = Math.max(
          candX + gapX,
          Math.round(
            blocker.x + blocker.width + (leftReserve > 0 ? horizontalGap : gapX) + leftReserve,
          ),
        );
      } else {
        const clearanceBottom = rowY + Math.max(height + 1200, MONOLITH_BOTTOM_CLEARANCE_DEPTH);
        let nextX = candX + gapX;
        for (const obs of allObstacles) {
          if (
            candX < obs.x + obs.width + FLOW_STANDALONE_GAP_X &&
            candX + width + FLOW_STANDALONE_GAP_X > obs.x &&
            obs.y >= rowY &&
            obs.y < clearanceBottom
          ) {
            nextX = Math.max(nextX, Math.round(obs.x + obs.width + gapX));
          }
        }
        candX = nextX;
      }
    }
    return { x: candX, y: rowY };
  };

  // Priority 1: Explicit Upstream-linked derivative card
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

      // Priority 1a: Derived solely from Top Shelf Design System(s) -> land cleanly below only when
      // that slot sits at an unburied top skyline; otherwise open at the Right Frontier.
      if (nonShelfParents.length === 0 && shelfDsParents.length > 0) {
        const anchorMinX = Math.max(
          CREATION_ORIGIN_X,
          Math.round(Math.min(...shelfDsParents.map((p) => p.x))),
        );
        const topY = Math.max(
          CREATION_ORIGIN_Y,
          Math.round(
            Math.max(...shelfDsParents.map((p) => p.y + p.height)) + DESIGN_SYSTEM_SHELF_GAP_Y,
          ),
        );
        const blockerAtIdeal = findFirstBlocker(
          { x: anchorMinX, y: topY, width, height },
          allObstacles,
          FLOW_STANDALONE_GAP_X,
          FLOW_STANDALONE_GAP_Y,
        );
        const bottomBlockedAtIdeal =
          preserveBottomClearance &&
          hasObstacleDirectlyBelow(
            anchorMinX,
            topY,
            width,
            height,
            allObstacles,
            FLOW_STANDALONE_GAP_X,
          );
        const hasRightwardBlocks = allObstacles.some(
          (obs) =>
            obs.chatSyncZone !== "moodboard" &&
            !isTopShelfDesignSystemBox(obs) &&
            obs.x + obs.width > anchorMinX + width + WIDESCREEN_BLOCK_GAP_X,
        );
        if (!blockerAtIdeal && !bottomBlockedAtIdeal && !hasRightwardBlocks) {
          return { x: anchorMinX, y: topY };
        }
      } else {
        // Priority 1b: Derived from Creation/Moodboard parent(s)
        const effectiveParents = nonShelfParents.length > 0 ? nonShelfParents : parents;
        const effectiveParentSet = new Set(effectiveParents.map((p) => p.id));
        const targetX = Math.round(
          Math.max(...effectiveParents.map((p) => p.x + p.width)) + UPSTREAM_CHILD_GAP_X,
        );
        const targetY = Math.round(Math.min(...effectiveParents.map((p) => p.y)));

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

        if (isMonolith) {
          const sameRowSiblings = allObstacles.filter(
            (box) =>
              siblingIds.has(box.id) && box.x >= targetX - 64 && Math.abs(box.y - targetY) <= 80,
          );
          const startX =
            sameRowSiblings.length > 0
              ? Math.round(
                  Math.max(...sameRowSiblings.map((s) => s.x + s.width)) + FLOW_STANDALONE_GAP_X,
                )
              : targetX;
          return scanRightwardOnRow(startX, targetY, FLOW_STANDALONE_GAP_X, true);
        }

        const existingSiblings = allObstacles.filter(
          (box) => siblingIds.has(box.id) && box.x >= targetX - 64 && box.x <= targetX + 180,
        );

        let colX =
          existingSiblings.length > 0
            ? Math.round(Math.min(...existingSiblings.map((s) => s.x)))
            : targetX;
        let childY =
          existingSiblings.length > 0
            ? Math.round(
                Math.max(...existingSiblings.map((s) => s.y + s.height)) + FLOW_BRANCH_GAP_Y,
              )
            : targetY;

        for (let guard = 0; guard < 120; guard += 1) {
          if (childY - targetY + height > WIDESCREEN_STACK_THRESHOLD_Y) {
            colX = Math.round(colX + width + FLOW_COLUMN_GAP_X);
            childY = targetY;
            continue;
          }
          const blocker = findFirstBlocker(
            { x: colX, y: childY, width, height },
            allObstacles,
            FLOW_STANDALONE_GAP_X,
            FLOW_BRANCH_GAP_Y,
          );
          if (!blocker) {
            return { x: colX, y: childY };
          }
          // Bounded cards never drop 4000px underneath a tall webpage; step past it horizontally instead.
          if (blocker.height >= TALL_MONOLITH_HEIGHT) {
            colX = Math.max(
              colX + FLOW_COLUMN_GAP_X,
              Math.round(blocker.x + blocker.width + FLOW_COLUMN_GAP_X),
            );
            childY = targetY;
            continue;
          }
          childY = Math.max(
            childY + FLOW_BRANCH_GAP_Y,
            Math.round(blocker.y + blocker.height + FLOW_BRANCH_GAP_Y),
          );
        }

        return scanRightwardOnRow(colX, targetY, FLOW_COLUMN_GAP_X, false);
      }
    }
  }

  const computeCanonicalStandalonePlacement = (
    subsetObstacles: readonly CanvasLayoutBox[],
    obstacles: readonly CanvasLayoutBox[],
  ): { x: number; y: number } => {
    if (subsetObstacles.length === 0) {
      return scanRightwardOnRow(
        CREATION_ORIGIN_X,
        CREATION_ORIGIN_Y,
        FLOW_STANDALONE_GAP_X,
        preserveBottomClearance,
        reserveLeftWidth,
      );
    }
    const primaryIsland = selectPrimarySpatialIsland(subsetObstacles, vis);
    const rawSkylineTopY = Math.round(Math.min(...primaryIsland.map((box) => box.y)));
    const skylineTopY =
      Math.abs(rawSkylineTopY - CREATION_ORIGIN_Y) <= 40
        ? CREATION_ORIGIN_Y
        : Math.max(CREATION_ORIGIN_Y, rawSkylineTopY);
    const islandRightEdge = Math.round(Math.max(...primaryIsland.map((box) => box.x + box.width)));

    let effectiveGroup = options?.artifactGroup;
    if (!effectiveGroup) {
      if (isMonolith) {
        effectiveGroup = "page";
      } else {
        let rightmostUnconnected: CanvasLayoutBox | undefined;
        for (const box of primaryIsland) {
          if (horizontalConnectedIds.has(box.id)) continue;
          if (
            !rightmostUnconnected ||
            box.x + box.width > rightmostUnconnected.x + rightmostUnconnected.width
          ) {
            rightmostUnconnected = box;
          }
        }
        if (
          rightmostUnconnected &&
          rightmostUnconnected.x + rightmostUnconnected.width >= islandRightEdge - 16
        ) {
          effectiveGroup = rightmostUnconnected.artifactGroup;
        }
      }
    }

    // Priority 2: Right-Frontier Modality Grid (joins ONLY when the frontier cluster is NOT buried
    // behind newer blocks on the right and this card does not need a reserved left upstream corridor).
    if (effectiveGroup && reserveLeftWidth === 0) {
      const peers = primaryIsland.filter(
        (box) => box.artifactGroup === effectiveGroup && !horizontalConnectedIds.has(box.id),
      );
      if (peers.length > 0) {
        const clusters: CanvasLayoutBox[][] = [];
        const visited = new Set<string>();
        for (const seed of peers) {
          if (visited.has(seed.id)) continue;
          const cluster: CanvasLayoutBox[] = [];
          const queue = [seed];
          visited.add(seed.id);
          while (queue.length > 0) {
            const cur = queue.pop()!;
            cluster.push(cur);
            for (const other of peers) {
              if (visited.has(other.id)) continue;
              const gapX = Math.max(
                0,
                other.x - (cur.x + cur.width),
                cur.x - (other.x + other.width),
              );
              const gapY = Math.max(
                0,
                other.y - (cur.y + cur.height),
                cur.y - (other.y + other.height),
              );
              const overlapsHorizontally =
                other.x < cur.x + cur.width && other.x + other.width > cur.x;
              if ((gapX <= 120 && gapY <= 120) || (overlapsHorizontally && gapY <= 240)) {
                visited.add(other.id);
                queue.push(other);
              }
            }
          }
          clusters.push(cluster);
        }

        let frontierCluster = clusters[0]!;
        let clusterRightEdge = -Infinity;
        for (const c of clusters) {
          const cRight = Math.round(Math.max(...c.map((p) => p.x + p.width)));
          if (cRight > clusterRightEdge) {
            clusterRightEdge = cRight;
            frontierCluster = c;
          }
        }

        const clusterIds = new Set(frontierCluster.map((p) => p.id));
        const buriedBehindNewerBlock = primaryIsland.some(
          (other) => !clusterIds.has(other.id) && other.x + other.width > clusterRightEdge + 16,
        );

        if (!buriedBehindNewerBlock) {
          if (isMonolith) {
            const topRowY = Math.round(Math.min(...frontierCluster.map((p) => p.y)));
            const candX = Math.round(clusterRightEdge + FLOW_STANDALONE_GAP_X);
            const blocker = findFirstBlocker(
              { x: candX, y: topRowY, width, height },
              obstacles,
              FLOW_STANDALONE_GAP_X,
              FLOW_STANDALONE_GAP_Y,
            );
            if (
              !blocker &&
              !hasObstacleDirectlyBelow(
                candX,
                topRowY,
                width,
                height,
                obstacles,
                FLOW_STANDALONE_GAP_X,
              )
            ) {
              return { x: candX, y: topRowY };
            }
          } else {
            const clusterLeftX = Math.round(Math.min(...frontierCluster.map((p) => p.x)));
            const clusterTopY = Math.round(Math.min(...frontierCluster.map((p) => p.y)));
            const clusterBottomEdge = Math.round(
              Math.max(...frontierCluster.map((p) => p.y + p.height)),
            );

            // Partition cluster into crisp visual rows & laser-aligned column anchors.
            const sorted = [...frontierCluster].sort((a, b) => a.y - b.y || a.x - b.x);
            const rows: CanvasLayoutBox[][] = [];
            for (const item of sorted) {
              const lastRow = rows[rows.length - 1];
              if (lastRow && Math.abs(item.y - lastRow[0]!.y) <= 36) {
                lastRow.push(item);
              } else {
                rows.push([item]);
              }
            }
            for (const r of rows) r.sort((a, b) => a.x - b.x);

            const distinctXs = [...new Set(frontierCluster.map((p) => Math.round(p.x)))].sort(
              (a, b) => a - b,
            );
            const anchorXs: number[] = [];
            for (const xVal of distinctXs) {
              const prev = anchorXs[anchorXs.length - 1];
              if (prev === undefined || xVal - prev > 64) {
                anchorXs.push(xVal);
              }
            }
            const colOf = (item: CanvasLayoutBox): number => {
              let bestIdx = 0;
              let bestDist = Infinity;
              for (let c = 0; c < anchorXs.length; c += 1) {
                const d = Math.abs(item.x - anchorXs[c]!);
                if (d < bestDist) {
                  bestDist = d;
                  bestIdx = c;
                }
              }
              return bestIdx;
            };
            const colWidths = new Array<number>(anchorXs.length).fill(0);
            for (const p of frontierCluster) {
              const c = colOf(p);
              colWidths[c] = Math.max(colWidths[c]!, Math.round(p.width));
            }
            const colStartX: number[] = [];
            for (let c = 0; c < anchorXs.length; c += 1) {
              if (c === 0) {
                colStartX.push(clusterLeftX);
              } else {
                colStartX.push(
                  Math.max(
                    anchorXs[c]!,
                    Math.round(colStartX[c - 1]! + colWidths[c - 1]! + FLOW_STANDALONE_GAP_X),
                  ),
                );
              }
            }

            const maxCols =
              width >= 900 || effectiveGroup === "presentation" || effectiveGroup === "video"
                ? 2
                : FLOW_STANDALONE_MAX_PER_ROW;
            const bottomRow = rows[rows.length - 1]!;
            const bottomRowTopY = Math.round(Math.min(...bottomRow.map((p) => p.y)));
            const rightmostInBottom = bottomRow[bottomRow.length - 1]!;
            const nextCol = colOf(rightmostInBottom) + 1;

            if (nextCol < maxCols) {
              const candX =
                nextCol < colStartX.length
                  ? Math.max(
                      colStartX[nextCol]!,
                      Math.round(
                        rightmostInBottom.x + rightmostInBottom.width + FLOW_STANDALONE_GAP_X,
                      ),
                    )
                  : Math.round(
                      rightmostInBottom.x + rightmostInBottom.width + FLOW_STANDALONE_GAP_X,
                    );
              const fitsRowBudget = candX - clusterLeftX + width <= CREATION_MAX_ROW_WIDTH;
              if (
                fitsRowBudget &&
                !findFirstBlocker(
                  { x: candX, y: bottomRowTopY, width, height },
                  obstacles,
                  FLOW_STANDALONE_GAP_X,
                  FLOW_STANDALONE_GAP_Y,
                )
              ) {
                return { x: candX, y: bottomRowTopY };
              }
            }

            // Wrap cleanly to the next row aligned flush with `clusterLeftX`
            let nextRowY = Math.round(clusterBottomEdge + FLOW_STANDALONE_GAP_Y);
            for (let guard = 0; guard < 12; guard += 1) {
              if (nextRowY - clusterTopY + height > WIDESCREEN_STACK_THRESHOLD_Y) break;
              const blocker = findFirstBlocker(
                { x: clusterLeftX, y: nextRowY, width, height },
                obstacles,
                FLOW_STANDALONE_GAP_X,
                FLOW_STANDALONE_GAP_Y,
              );
              if (!blocker) {
                return { x: clusterLeftX, y: nextRowY };
              }
              if (blocker.height >= TALL_MONOLITH_HEIGHT) break;
              nextRowY = Math.max(
                nextRowY + FLOW_STANDALONE_GAP_Y,
                Math.round(blocker.y + blocker.height + FLOW_STANDALONE_GAP_Y),
              );
            }
          }
        }
      }
    }

    // Priority 3: Open a brand-new project/modality block on the Right Frontier (+200px, skyline-top aligned)
    return scanRightwardOnRow(
      islandRightEdge + WIDESCREEN_BLOCK_GAP_X + reserveLeftWidth,
      skylineTopY,
      WIDESCREEN_BLOCK_GAP_X,
      preserveBottomClearance,
      reserveLeftWidth,
    );
  };

  const creationObstacles = allObstacles.filter(
    (box) =>
      box.chatSyncZone !== "moodboard" &&
      !isTopShelfDesignSystemBox(box) &&
      box.x >= CREATION_ORIGIN_X - 40 &&
      box.x + box.width > CREATION_ORIGIN_X - 40,
  );

  const canonicalPos = computeCanonicalStandalonePlacement(creationObstacles, allObstacles);

  if (!vis) {
    return canonicalPos;
  }

  if (isRectVisibleInViewport(canonicalPos, width, height, vis)) {
    return canonicalPos;
  }

  // Priority 4: Viewport handling — snap to canonical skyline unless user intentionally panned >2400px away into empty space
  const visibleCreation = allObstacles.filter(
    (box) =>
      box.chatSyncZone !== "moodboard" &&
      !isTopShelfDesignSystemBox(box) &&
      box.x + box.width >= vis.left &&
      box.x <= vis.right &&
      box.y + box.height >= vis.top &&
      box.y <= vis.bottom,
  );

  if (visibleCreation.length === 0) {
    if (creationObstacles.length === 0) {
      const openX = Math.max(CREATION_ORIGIN_X, Math.round(vis.left + 40));
      const openY =
        vis.top <= CREATION_ORIGIN_Y + 320 && vis.bottom >= CREATION_ORIGIN_Y + 120
          ? CREATION_ORIGIN_Y
          : Math.max(CREATION_ORIGIN_Y, Math.round(vis.top + 40));
      return scanRightwardOnRow(openX, openY, FLOW_STANDALONE_GAP_X, preserveBottomClearance);
    }
    if (vis.left <= canonicalPos.x + 2400 && Math.abs(vis.centerY - canonicalPos.y) <= 2000) {
      return canonicalPos;
    }
    const openX = Math.max(CREATION_ORIGIN_X, Math.round(vis.left + 80));
    const openY =
      canonicalPos.y >= vis.top - 200 && canonicalPos.y <= vis.bottom - 120
        ? canonicalPos.y
        : Math.max(CREATION_ORIGIN_Y, Math.round(vis.top + 40));
    return scanRightwardOnRow(openX, openY, WIDESCREEN_BLOCK_GAP_X, preserveBottomClearance);
  }

  return canonicalPos;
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
  readonly processRole?: string | undefined;
  readonly processForCardId?: string | undefined;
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
  placedTargetsById: ReadonlyMap<
    string,
    { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  >,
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
      .filter((rect): rect is { x: number; y: number; width: number; height: number } =>
        Boolean(rect),
      );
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

  const designSystemNodes = nodes.filter(isTopShelfDesignSystemCandidate);
  const workNodes = nodes.filter((node) => !isTopShelfDesignSystemCandidate(node));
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
    const allPresentations = sorted.every((n) => n.artifactGroup === "presentation");
    const cols = hasTallMonolith
      ? sorted.length
      : maxItemWidth >= 900 || allPresentations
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
    readonly allowStack?: boolean | undefined;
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
    blocks.push({
      id: `band-${i}`,
      width,
      height,
      allowStack: height < TALL_MONOLITH_HEIGHT,
      positions: localPos,
    });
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
 * Organize-aligned tight 48px right-to-left reference columns for left-side Moodboard cards:
 * - Packs right-to-left from `MOODBOARD_RIGHT_EDGE` (-280px, 360px channel to Creation Zone `x = 80`).
 * - Sizes each column dynamically to actual card widths (eliminating dead horizontal air).
 * - Right-aligns cards within each column and stacks cleanly with `48px` gaps, top-aligned at `y = 80`.
 */
export function computeMoodboardPlacement(
  input: CanvasPlacementInput,
  size: { width: number; height: number },
): { x: number; y: number } {
  const width = Math.max(80, Math.round(size.width));
  const height = Math.max(60, Math.round(size.height));
  const allObstacles = extractCanvasObstacleBoxes(input);

  const moodboardBoxes = allObstacles.filter(
    (box) =>
      box.chatSyncZone === "moodboard" &&
      box.x >= MOODBOARD_ORIGIN_X - 600 &&
      box.x + box.width <= MOODBOARD_RIGHT_EDGE + 40,
  );

  // Group into existing visual columns by horizontal overlap / shared right seam.
  const rawCols: CanvasLayoutBox[][] = [];
  for (const box of [...moodboardBoxes].sort((a, b) => b.x + b.width - (a.x + a.width))) {
    const match = rawCols.find((col) =>
      col.some(
        (existing) =>
          Math.min(existing.x + existing.width, box.x + box.width) - Math.max(existing.x, box.x) >=
            24 || Math.abs(existing.x + existing.width - (box.x + box.width)) <= 36,
      ),
    );
    if (match) {
      match.push(box);
    } else {
      rawCols.push([box]);
    }
  }

  const columns = rawCols
    .map((items) => ({
      items,
      left: Math.round(Math.min(...items.map((b) => b.x))),
      right: Math.round(Math.max(...items.map((b) => b.x + b.width))),
      bottom: Math.round(
        Math.max(
          ...items.map((b) => b.y + b.height + MOODBOARD_ROW_GAP + MOODBOARD_LABEL_CLEARANCE),
        ),
      ),
    }))
    .sort((a, b) => b.right - a.right);

  while (columns.length > MOODBOARD_COLS) {
    const extra = columns.pop()!;
    const target = columns[MOODBOARD_COLS - 1]!;
    target.items.push(...extra.items);
    target.left = Math.min(target.left, extra.left);
    target.right = Math.max(target.right, extra.right);
    target.bottom = Math.max(target.bottom, extra.bottom);
  }

  const resolveColumnY = (colX: number, startY: number): number => {
    let colY = Math.round(startY);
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
    return colY;
  };

  if (columns.length < MOODBOARD_COLS) {
    const targetRight =
      columns.length === 0
        ? MOODBOARD_RIGHT_EDGE
        : Math.round(columns[columns.length - 1]!.left - MOODBOARD_COL_GAP);
    const colX = Math.min(MOODBOARD_RIGHT_EDGE - width, Math.round(targetRight - width));
    return { x: colX, y: resolveColumnY(colX, MOODBOARD_ORIGIN_Y) };
  }

  let bestPos: { x: number; y: number } | null = null;
  for (let c = 0; c < columns.length; c += 1) {
    const col = columns[c]!;
    let colX = Math.min(MOODBOARD_RIGHT_EDGE - width, Math.round(col.right - width));
    if (c + 1 < columns.length && colX < columns[c + 1]!.right + MOODBOARD_COL_GAP) {
      colX = Math.min(
        MOODBOARD_RIGHT_EDGE - width,
        Math.max(colX, Math.round(columns[c + 1]!.right + MOODBOARD_COL_GAP)),
      );
    }
    const candY = resolveColumnY(colX, col.bottom);
    if (!bestPos || candY < bestPos.y) {
      bestPos = { x: colX, y: candY };
    }
  }

  return bestPos ?? { x: MOODBOARD_RIGHT_EDGE - width, y: MOODBOARD_ORIGIN_Y };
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
 * Column-aligned Organize-grade matrix placement (`48 x 48` gaps, flush vertical & horizontal seams)
 * for multi-file drops and clipboard batch pastes.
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

  const gapX = input.gapX ?? FLOW_STANDALONE_GAP_X;
  const gapY = input.gapY ?? FLOW_STANDALONE_GAP_Y;
  const cols =
    input.maxColumns && input.maxColumns > 0
      ? Math.min(items.length, input.maxColumns)
      : items.length <= 3
        ? items.length
        : Math.min(FLOW_STANDALONE_MAX_PER_ROW, Math.ceil(Math.sqrt(items.length)));
  const rowCount = Math.ceil(items.length / cols);

  const normalized = items.map((raw) => ({
    width: Math.max(80, Math.round(raw.width)),
    height: Math.max(60, Math.round(raw.height)),
  }));
  const colWidths = new Array<number>(cols).fill(0);
  const rowHeights = new Array<number>(rowCount).fill(0);

  for (let idx = 0; idx < normalized.length; idx += 1) {
    const item = normalized[idx]!;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    colWidths[col] = Math.max(colWidths[col]!, item.width);
    rowHeights[row] = Math.max(rowHeights[row]!, item.height);
  }

  const colOffsets: number[] = [];
  let accX = 0;
  for (let col = 0; col < cols; col += 1) {
    colOffsets.push(accX);
    accX += colWidths[col]! + gapX;
  }
  const gridWidth = Math.max(0, accX - gapX);

  const rowOffsets: number[] = [];
  let accY = 0;
  for (let row = 0; row < rowCount; row += 1) {
    rowOffsets.push(accY);
    accY += rowHeights[row]! + gapY;
  }
  const gridHeight = Math.max(0, accY - gapY);

  let baseX = Math.round(origin.x);
  const baseY = Math.round(origin.y);
  const obstacles = input.obstacles ?? [];
  for (let guard = 0; guard < 40; guard += 1) {
    const blocker = obstacles.find(
      (obs) =>
        baseX < obs.x + obs.width + gapX &&
        baseX + gridWidth + gapX > obs.x &&
        baseY < obs.y + obs.height + gapY &&
        baseY + gridHeight + gapY > obs.y,
    );
    if (!blocker) break;
    baseX = Math.round(blocker.x + blocker.width + gapX);
  }

  return normalized.map((_, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    return {
      x: Math.round(baseX + colOffsets[col]!),
      y: Math.round(baseY + rowOffsets[row]!),
    };
  });
}
