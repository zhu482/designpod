/**
 * Shared Loom infinite-canvas placement engine used across backend AI tools,
 * HTTP routes, frontend library/inspiration insertion, and chat-to-canvas sync.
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

export interface CreationPlacementOptions {
  readonly artifactGroup?: CanvasArtifactGroup | undefined;
  readonly upstreamNodeId?: string | undefined;
}

export interface CanvasLayoutBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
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

export interface CanvasPlacementInput {
  readonly images?: readonly ExistingCanvasImageLike[] | undefined;
  readonly basicNodes?: readonly ExistingCanvasBasicNodeLike[] | undefined;
  readonly instances?: readonly ExistingCanvasBasicNodeLike[] | undefined;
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

export const CANVAS_GAP_X = 32;
export const CANVAS_GAP_Y = 64;
export const CREATION_ORIGIN_X = 80;
export const CREATION_ORIGIN_Y = 80;
export const CREATION_MAX_ROW_WIDTH = 1680;
export const MODALITY_LANE_GAP_X = 220;
export const UPSTREAM_CHILD_GAP_X = 96;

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

export const MOODBOARD_COLS = 3;
export const MOODBOARD_COL_WIDTH = 468;
export const MOODBOARD_COL_GAP = 24;
export const MOODBOARD_STRIDE_X = MOODBOARD_COL_WIDTH + MOODBOARD_COL_GAP; // 492
export const MOODBOARD_ROW_GAP = 36;
export const MOODBOARD_LABEL_CLEARANCE = 28;
export const MOODBOARD_ORIGIN_Y = 80;
export const MOODBOARD_STRIP_WIDTH =
  MOODBOARD_COLS * MOODBOARD_COL_WIDTH + (MOODBOARD_COLS - 1) * MOODBOARD_COL_GAP; // 1452
export const MOODBOARD_BUFFER_TO_CREATION = 420;
export const MOODBOARD_RIGHT_EDGE = CREATION_ORIGIN_X - MOODBOARD_BUFFER_TO_CREATION; // -340
export const MOODBOARD_ORIGIN_X = MOODBOARD_RIGHT_EDGE - MOODBOARD_STRIP_WIDTH; // -1792
export const MOODBOARD_BOUND_PADDING = 160;

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function inferArtifactGroupFromNodeKind(kind?: unknown): CanvasArtifactGroup {
  if (kind === "video" || kind === "clip") return "video";
  if (kind === "page") return "page";
  if (kind === "storyboard") return "storyboard";
  if (kind === "sketch") return "sketch";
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

function shelfPackWithinBounds(
  originX: number,
  maxRowWidth: number,
  anchorBoxes: readonly CanvasLayoutBox[],
  allObstacles: readonly CanvasLayoutBox[],
  width: number,
  height: number,
): { x: number; y: number } {
  const rawYs = [
    CREATION_ORIGIN_Y,
    ...anchorBoxes.map((box) => Math.max(CREATION_ORIGIN_Y, Math.round(box.y))),
  ];
  rawYs.sort((a, b) => a - b);
  const shelfYs: number[] = [];
  for (const y of rawYs) {
    const prev = shelfYs.at(-1);
    if (prev === undefined || y - prev > 24) {
      shelfYs.push(y);
    }
  }

  const maxRightX = originX + maxRowWidth;
  for (const shelfY of shelfYs) {
    let x = originX;
    for (let guard = 0; guard < 120; guard += 1) {
      if (x > originX && x + width > maxRightX) break;
      const blocker = findFirstBlocker(
        { x, y: shelfY, width, height },
        allObstacles,
        CANVAS_GAP_X,
        CANVAS_GAP_Y,
      );
      if (!blocker) {
        return { x, y: shelfY };
      }
      x = Math.max(x + CANVAS_GAP_X, Math.round(blocker.x + blocker.width + CANVAS_GAP_X));
    }
  }

  let maxBottom = CREATION_ORIGIN_Y;
  for (const obs of anchorBoxes) {
    const bottom = Math.round(obs.y + obs.height + CANVAS_GAP_Y);
    if (bottom > maxBottom) maxBottom = bottom;
  }

  let rowY = maxBottom;
  for (let rowGuard = 0; rowGuard < 60; rowGuard += 1) {
    const blocker = findFirstBlocker(
      { x: originX, y: rowY, width, height },
      allObstacles,
      CANVAS_GAP_X,
      CANVAS_GAP_Y,
    );
    if (!blocker) {
      return { x: originX, y: rowY };
    }
    rowY = Math.max(rowY + CANVAS_GAP_Y, Math.round(blocker.y + blocker.height + CANVAS_GAP_Y));
  }

  return { x: originX, y: maxBottom };
}

/**
 * Dynamic shelf-packing placement for the main right-hand Creation Zone (`x >= 80`).
 * Supports:
 * - Upstream/downstream placement directly to the right of `upstreamNodeId`.
 * - Modality-separated horizontal lanes (`image`, `video`, `page`, `text`, `storyboard`, `sketch`)
 *   separated by `MODALITY_LANE_GAP_X` (220px).
 * - Compact left-to-right shelf packing within each modality lane (`32px x 40px` gaps).
 */
export function computeCreationZonePlacement(
  input: CanvasPlacementInput,
  size: { width: number; height: number },
  options?: CreationPlacementOptions,
): { x: number; y: number } {
  const width = Math.max(120, Math.round(size.width));
  const height = Math.max(80, Math.round(size.height));
  const allObstacles = extractCanvasObstacleBoxes(input);

  // Exception: downstream cards with an explicit upstream source sit right beside their parent.
  if (options?.upstreamNodeId) {
    const parent = allObstacles.find((box) => box.id === options.upstreamNodeId);
    if (parent) {
      const childX = Math.round(parent.x + parent.width + UPSTREAM_CHILD_GAP_X);
      let childY = Math.round(parent.y);
      for (let guard = 0; guard < 80; guard += 1) {
        const blocker = findFirstBlocker(
          { x: childX, y: childY, width, height },
          allObstacles,
          CANVAS_GAP_X,
          CANVAS_GAP_Y,
        );
        if (!blocker) {
          return { x: childX, y: childY };
        }
        childY = Math.max(
          childY + CANVAS_GAP_Y,
          Math.round(blocker.y + blocker.height + CANVAS_GAP_Y),
        );
      }
      return { x: childX, y: childY };
    }
  }

  const creationObstacles = allObstacles.filter(
    (box) =>
      box.chatSyncZone !== "moodboard" &&
      box.x >= CREATION_ORIGIN_X - 40 &&
      box.x + box.width > CREATION_ORIGIN_X - 40,
  );

  const boxById = new Map(allObstacles.map((box) => [box.id, box]));
  const crossModalityDownstreamIds = new Set<string>();
  for (const edge of input.edges ?? []) {
    if (typeof edge.source !== "string" || typeof edge.target !== "string") continue;
    const src = boxById.get(edge.source);
    const dst = boxById.get(edge.target);
    if (src && dst && src.artifactGroup !== dst.artifactGroup) {
      crossModalityDownstreamIds.add(dst.id);
    }
  }

  const laneAnchors = creationObstacles.filter((box) => !crossModalityDownstreamIds.has(box.id));
  const targetGroup = options?.artifactGroup;

  if (!targetGroup) {
    return shelfPackWithinBounds(
      CREATION_ORIGIN_X,
      CREATION_MAX_ROW_WIDTH,
      laneAnchors,
      allObstacles,
      width,
      height,
    );
  }

  const sameGroupBoxes = laneAnchors.filter((box) => box.artifactGroup === targetGroup);
  if (sameGroupBoxes.length > 0) {
    const laneOriginX = Math.max(
      CREATION_ORIGIN_X,
      Math.min(...sameGroupBoxes.map((box) => Math.round(box.x))),
    );
    const laneWidth = Math.max(MODALITY_LANE_WIDTHS[targetGroup], width);
    return shelfPackWithinBounds(
      laneOriginX,
      laneWidth,
      sameGroupBoxes,
      allObstacles,
      width,
      height,
    );
  }

  let laneOriginX = CREATION_ORIGIN_X;
  if (laneAnchors.length > 0) {
    const groups = new Map<CanvasArtifactGroup, CanvasLayoutBox[]>();
    for (const box of laneAnchors) {
      const list = groups.get(box.artifactGroup);
      if (list) list.push(box);
      else groups.set(box.artifactGroup, [box]);
    }
    let maxReservedRight = CREATION_ORIGIN_X;
    for (const [groupKey, groupBoxes] of groups) {
      const gOriginX = Math.max(
        CREATION_ORIGIN_X,
        Math.min(...groupBoxes.map((box) => Math.round(box.x))),
      );
      const gMaxRight = Math.max(...groupBoxes.map((box) => Math.round(box.x + box.width)));
      const gReservedRight = Math.max(gMaxRight, gOriginX + MODALITY_LANE_WIDTHS[groupKey]);
      if (gReservedRight > maxReservedRight) {
        maxReservedRight = gReservedRight;
      }
    }
    laneOriginX = Math.round(maxReservedRight + MODALITY_LANE_GAP_X);
  }

  return shelfPackWithinBounds(
    laneOriginX,
    Math.max(MODALITY_LANE_WIDTHS[targetGroup], width),
    [],
    allObstacles,
    width,
    height,
  );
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
