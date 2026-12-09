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
  readonly viewport?: CanvasViewportHint | undefined;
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
  const padX = Math.min(72, vw * 0.1);
  const padTop = Math.min(96, vh * 0.12);
  const padBottom = Math.min(140, vh * 0.18);
  const left = (padX - viewport.x) / scale;
  const top = (padTop - viewport.y) / scale;
  const right = (vw - padX - viewport.x) / scale;
  const bottom = (vh - padBottom - viewport.y) / scale;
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

function placeInsideViewportFreeSpace(
  vis: { left: number; top: number; right: number; bottom: number; centerX: number; centerY: number },
  width: number,
  height: number,
  allObstacles: readonly CanvasLayoutBox[],
  targetGroup?: CanvasArtifactGroup,
): { x: number; y: number } {
  const visWidth = Math.max(width, vis.right - vis.left);
  const visibleObstacles = allObstacles.filter(
    (box) =>
      box.x + box.width >= vis.left &&
      box.x <= vis.right &&
      box.y + box.height >= vis.top &&
      box.y <= vis.bottom,
  );

  // If the user already has creation cards of this modality inside the viewport,
  // place cleanly adjacent within the viewport shelf before falling back to center spiral.
  if (targetGroup) {
    const visibleSameGroup = visibleObstacles.filter(
      (box) => box.chatSyncZone !== "moodboard" && box.artifactGroup === targetGroup,
    );
    if (visibleSameGroup.length > 0) {
      const anchorOriginX = Math.max(
        Math.round(vis.left),
        Math.min(...visibleSameGroup.map((box) => Math.round(box.x))),
      );
      const localLaneWidth = Math.max(
        width,
        Math.min(MODALITY_LANE_WIDTHS[targetGroup], Math.round(vis.right - anchorOriginX)),
      );
      const shelfCandidate = shelfPackWithinBounds(
        anchorOriginX,
        localLaneWidth,
        visibleSameGroup,
        allObstacles,
        width,
        height,
      );
      if (isRectVisibleInViewport(shelfCandidate, width, height, vis)) {
        return shelfCandidate;
      }
    }
  }

  // Spiral outward from viewport center so unparented AI cards always appear in front of the user.
  const minX = Math.round(vis.left);
  const minY = Math.round(vis.top);
  const maxX = Math.max(minX, Math.round(vis.right - width));
  const maxY = Math.max(minY, Math.round(vis.bottom - height));
  const clampVal = (val: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, val));
  const originX = clampVal(Math.round(vis.centerX - width / 2), minX, maxX);
  const originY = clampVal(Math.round(vis.centerY - height / 2), minY, maxY);

  const step = Math.max(64, Math.min(120, Math.round(visWidth / 14)));
  const maxRings = 16;
  const seen = new Set<string>();
  const tryPos = (rawX: number, rawY: number): { x: number; y: number } | null => {
    const x = clampVal(Math.round(rawX), minX, maxX);
    const y = clampVal(Math.round(rawY), minY, maxY);
    const key = `${x}:${y}`;
    if (seen.has(key)) return null;
    seen.add(key);
    const blocker = findFirstBlocker(
      { x, y, width, height },
      allObstacles,
      CANVAS_GAP_X,
      CANVAS_GAP_Y,
    );
    return blocker ? null : { x, y };
  };

  const centerHit = tryPos(originX, originY);
  if (centerHit) return centerHit;

  for (let ring = 1; ring <= maxRings; ring += 1) {
    for (let offset = -ring; offset <= ring; offset += 1) {
      const candidates: Array<[number, number]> = [
        [originX + offset * step, originY - ring * step],
        [originX + offset * step, originY + ring * step],
        [originX - ring * step, originY + offset * step],
        [originX + ring * step, originY + offset * step],
      ];
      for (const [cx, cy] of candidates) {
        const hit = tryPos(cx, cy);
        if (hit) return hit;
      }
    }
  }

  // Viewport is packed wall-to-wall: anchor neatly right beside the rightmost visible card.
  const rightEdge = visibleObstacles.length
    ? Math.max(...visibleObstacles.map((box) => Math.round(box.x + box.width)))
    : Math.round(vis.right);
  const sideX = rightEdge + UPSTREAM_CHILD_GAP_X;
  let sideY = minY;
  for (let guard = 0; guard < 40; guard += 1) {
    const blocker = findFirstBlocker(
      { x: sideX, y: sideY, width, height },
      allObstacles,
      CANVAS_GAP_X,
      CANVAS_GAP_Y,
    );
    if (!blocker) return { x: sideX, y: sideY };
    sideY = Math.max(sideY + CANVAS_GAP_Y, Math.round(blocker.y + blocker.height + CANVAS_GAP_Y));
  }
  return { x: sideX, y: sideY };
}

/**
 * Dynamic shelf-packing placement for the main right-hand Creation Zone (`x >= 80`).
 * Supports:
 * - Upstream/downstream placement directly to the right of `upstreamNodeId` (vertical column, wraps after 4 rows).
 * - Viewport-aware placement when `options.viewport` is provided and the default modality lane is off-screen.
 * - Modality-separated horizontal lanes (`image`, `video`, `page`, `text`, `storyboard`, `sketch`)
 *   separated by `MODALITY_LANE_GAP_X` (220px).
 * - Compact left-to-right shelf packing within each modality lane (`32px x 64px` gaps).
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
    let resolvedUpstreamId = options.upstreamNodeId;
    const embeddedSource = (input.images ?? []).find(
      (img) =>
        img.id === resolvedUpstreamId &&
        img.embeddedInSource === true &&
        typeof img.sourceInstanceId === "string" &&
        img.sourceInstanceId,
    );
    if (embeddedSource && typeof embeddedSource.sourceInstanceId === "string") {
      resolvedUpstreamId = embeddedSource.sourceInstanceId;
    }
    const parent = allObstacles.find((box) => box.id === resolvedUpstreamId);
    if (parent) {
      const baseX = Math.round(parent.x + parent.width + UPSTREAM_CHILD_GAP_X);
      const baseY = Math.round(parent.y);
      const colStep = Math.max(width, 280) + Math.max(UPSTREAM_CHILD_GAP_X * 0.5, 48);
      let fallback = { x: baseX, y: baseY };
      for (let col = 0; col < 12; col += 1) {
        const childX = Math.round(baseX + col * colStep);
        let childY = baseY;
        for (let row = 0; row < 4; row += 1) {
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
            childY + height + CANVAS_GAP_Y,
            Math.round(blocker.y + blocker.height + CANVAS_GAP_Y),
          );
        }
        fallback = { x: childX, y: childY };
      }
      return fallback;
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

  const computeDefaultLanePosition = (): { x: number; y: number } => {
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
  };

  const lanePos = computeDefaultLanePosition();
  if (!options?.viewport) {
    return lanePos;
  }

  const vis = computeVisibleViewportRect(options.viewport);
  if (isRectVisibleInViewport(lanePos, width, height, vis)) {
    return lanePos;
  }

  return placeInsideViewportFreeSpace(vis, width, height, allObstacles, targetGroup);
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
