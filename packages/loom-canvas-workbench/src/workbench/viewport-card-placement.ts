export type CanvasRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CanvasViewportBounds = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type CanvasViewport = {
  x: number;
  y: number;
  zoom: number;
};

type FocusedNodeViewportInput = {
  viewportWidth: number;
  viewportHeight: number;
  node: CanvasRect;
  maxZoom?: number;
  minZoom?: number;
  inset?: {
    top?: number;
    right?: number;
    bottom?: number;
    left?: number;
  };
};

type ViewportCardPlacementInput = {
  bounds: CanvasViewportBounds;
  center: { x: number; y: number };
  width: number;
  height: number;
  occupied: CanvasRect[];
  gap?: number;
  zoneFloor?: { readonly minX?: number; readonly minY?: number };
  preserveBottomClearance?: boolean;
};

function clamp(value: number, min: number, max: number) {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

function overlapsWithGap(
  candidate: CanvasRect,
  occupied: CanvasRect,
  gapX: number,
  gapY: number = gapX,
) {
  return (
    candidate.x < occupied.x + occupied.width + gapX &&
    candidate.x + candidate.width + gapX > occupied.x &&
    candidate.y < occupied.y + occupied.height + gapY &&
    candidate.y + candidate.height + gapY > occupied.y
  );
}

export function isCardInsideViewportBounds(
  pos: { x: number; y: number },
  width: number,
  height: number,
  bounds: CanvasViewportBounds,
): boolean {
  const cx = pos.x + width / 2;
  const cy = pos.y + height / 2;
  return cx >= bounds.left && cx <= bounds.right && cy >= bounds.top && cy <= bounds.bottom;
}

/**
 * Centers one node in the readable part of the canvas. The asymmetric top
 * inset leaves room for node labels and floating editing controls.
 */
export function focusedNodeViewport({
  viewportWidth,
  viewportHeight,
  node,
  maxZoom = 2,
  minZoom = 0.1,
  inset,
}: FocusedNodeViewportInput): CanvasViewport {
  const top = inset?.top ?? 136;
  const right = inset?.right ?? 64;
  const bottom = inset?.bottom ?? 64;
  const left = inset?.left ?? 64;
  const availableWidth = Math.max(1, viewportWidth - left - right);
  const availableHeight = Math.max(1, viewportHeight - top - bottom);
  const width = Math.max(1, node.width);
  const height = Math.max(1, node.height);
  const zoom = clamp(Math.min(availableWidth / width, availableHeight / height), minZoom, maxZoom);
  const centerX = left + availableWidth / 2;
  const centerY = top + availableHeight / 2;

  return {
    x: centerX - (node.x + width / 2) * zoom,
    y: centerY - (node.y + height / 2) * zoom,
    zoom,
  };
}

/**
 * Finds a guaranteed non-overlapping top-left position for a newly created card.
 *
 * Phase 1: Prefers open space inside the user's current canvas viewport (center,
 *   edge-snapped slots beside visible cards, and an outward spiral).
 * Phase 2: When the viewport is packed wall-to-wall with cards, expands cleanly
 *   outside the crowded visible cluster (to its right, then below, then outward)
 *   so new cards NEVER get dropped on top of an existing pile of cards.
 */
export function placeCardInViewport({
  bounds,
  center,
  width,
  height,
  occupied,
  gap = 48,
  zoneFloor,
  preserveBottomClearance = false,
}: ViewportCardPlacementInput) {
  const gapX = Math.max(16, Math.round(gap));
  const gapY = Math.max(gapX, 48); // leave breathing room for floating card headers
  const minX = Math.max(
    Math.round(bounds.left),
    zoneFloor?.minX !== undefined ? Math.round(zoneFloor.minX) : Number.NEGATIVE_INFINITY,
  );
  const minY = Math.max(
    Math.round(bounds.top),
    zoneFloor?.minY !== undefined ? Math.round(zoneFloor.minY) : Number.NEGATIVE_INFINITY,
  );
  const maxX = Math.max(minX, Math.round(bounds.right - width));
  const maxY = Math.max(minY, Math.round(bounds.bottom - height));
  const origin = {
    x: Math.round(clamp(center.x - width / 2, minX, maxX)),
    y: Math.round(clamp(center.y - height / 2, minY, maxY)),
  };

  const bottomClearanceDepth = Math.max(height + 1200, 2600);
  const hasBottomBlocker = (x: number, y: number): boolean => {
    if (!preserveBottomClearance) return false;
    return occupied.some(
      (rect) =>
        x < rect.x + rect.width + gapX &&
        x + width + gapX > rect.x &&
        rect.y >= y &&
        rect.y < y + bottomClearanceDepth,
    );
  };

  const isFree = (x: number, y: number): boolean => {
    const candidate = { x, y, width, height };
    return (
      !occupied.some((rect) => overlapsWithGap(candidate, rect, gapX, gapY)) &&
      !hasBottomBlocker(x, y)
    );
  };

  // Fast path: viewport center is completely clear.
  if (isFree(origin.x, origin.y)) {
    return origin;
  }

  // Phase 1: Search inside viewport bounds — first try edge-snapped slots beside
  // visible obstacles (finds crisp gaps cleanly), then an outward spiral.
  const visibleObstacles = occupied.filter(
    (rect) =>
      rect.x + rect.width >= bounds.left &&
      rect.x <= bounds.right &&
      rect.y + rect.height >= bounds.top &&
      rect.y <= bounds.bottom,
  );

  const seen = new Set<string>();
  const inViewCandidates: Array<{ x: number; y: number }> = [];
  const addInViewCandidate = (rawX: number, rawY: number) => {
    const next = {
      x: Math.round(clamp(rawX, minX, maxX)),
      y: Math.round(clamp(rawY, minY, maxY)),
    };
    const key = `${next.x}:${next.y}`;
    if (seen.has(key)) return;
    seen.add(key);
    inViewCandidates.push(next);
  };

  // Edge-snapped candidates right beside visible cards, sorted closest to center.
  const snapped: Array<{ x: number; y: number; distSq: number }> = [];
  for (const rect of visibleObstacles) {
    const probes: Array<[number, number]> = [
      [rect.x + rect.width + gapX, rect.y],
      [rect.x - width - gapX, rect.y],
      [rect.x, rect.y + rect.height + gapY],
      [rect.x, rect.y - height - gapY],
    ];
    for (const [px, py] of probes) {
      if (px < minX || px > maxX || py < minY || py > maxY) continue;
      const dx = px - origin.x;
      const dy = py - origin.y;
      snapped.push({ x: Math.round(px), y: Math.round(py), distSq: dx * dx + dy * dy });
    }
  }
  snapped.sort((a, b) => a.distSq - b.distSq);
  for (const pt of snapped) addInViewCandidate(pt.x, pt.y);

  const step = Math.max(40, Math.min(64, Math.round(Math.min(width, height) / 4)));
  const MAX_RINGS = 24;
  for (let ring = 1; ring <= MAX_RINGS; ring += 1) {
    for (let offset = -ring; offset <= ring; offset += 1) {
      addInViewCandidate(origin.x + offset * step, origin.y - ring * step);
      addInViewCandidate(origin.x + offset * step, origin.y + ring * step);
      addInViewCandidate(origin.x - ring * step, origin.y + offset * step);
      addInViewCandidate(origin.x + ring * step, origin.y + offset * step);
    }
  }

  const inViewHit = inViewCandidates.find((pos) => isFree(pos.x, pos.y));
  if (inViewHit) return inViewHit;

  // Phase 2: Viewport is full — NEVER drop on top of the existing card pile.
  // Anchor neatly to the right of the crowded visible cluster first, then below,
  // stepping past any off-screen obstacles until guaranteed collision-free.
  const cluster = visibleObstacles.length > 0 ? visibleObstacles : occupied;
  const clusterRight = cluster.reduce(
    (max, r) => Math.max(max, Math.round(r.x + r.width)),
    Math.round(bounds.right),
  );
  const clusterTop = cluster.reduce((min, r) => Math.min(min, Math.round(r.y)), minY);
  const clusterBottom = cluster.reduce(
    (max, r) => Math.max(max, Math.round(r.y + r.height)),
    Math.round(bounds.bottom),
  );
  const clusterLeft = cluster.reduce((min, r) => Math.min(min, Math.round(r.x)), minX);

  // 2a. Column immediately to the right of the visible cluster (top-aligned with cluster/viewport)
  const rightStartX = Math.max(minX, clusterRight + Math.max(gapX, 48));
  const rightAnchorY = Math.max(minY, clusterTop);
  const clusterHasTallMonolith = clusterBottom - clusterTop >= 1200;
  let cxRight = rightStartX;
  for (let col = 0; col < 64; col += 1) {
    let cy = rightAnchorY;
    const maxRows = preserveBottomClearance ? 1 : 6;
    let nextXJump = cxRight + width + gapX;
    for (let row = 0; row < maxRows; row += 1) {
      if (clusterHasTallMonolith && cy + height > rightAnchorY + 1480) break;
      if (isFree(cxRight, cy)) return { x: cxRight, y: cy };
      const blocker = occupied.find((rect) =>
        overlapsWithGap({ x: cxRight, y: cy, width, height }, rect, gapX, gapY),
      );
      if (blocker) {
        nextXJump = Math.max(nextXJump, Math.round(blocker.x + blocker.width + gapX));
        if (preserveBottomClearance) break;
        cy = Math.max(cy + height + gapY, Math.round(blocker.y + blocker.height + gapY));
      } else {
        // Only blocked below (preserveBottomClearance): jump past obstacles in this x-column within runway depth.
        for (const rect of occupied) {
          if (
            cxRight < rect.x + rect.width + gapX &&
            cxRight + width + gapX > rect.x &&
            rect.y >= cy &&
            rect.y < cy + bottomClearanceDepth
          ) {
            nextXJump = Math.max(nextXJump, Math.round(rect.x + rect.width + gapX));
          }
        }
        break;
      }
    }
    cxRight = nextXJump;
  }

  // 2b. Row immediately below the visible cluster (never when bottom clearance or tall monoliths disallow dropping below)
  if (!preserveBottomClearance && !clusterHasTallMonolith) {
    const belowStartY = Math.max(minY, clusterBottom + Math.max(gapY, 48));
    for (let row = 0; row < 16; row += 1) {
      const cy = belowStartY + row * (height + gapY);
      let cx = Math.max(minX, clusterLeft);
      for (let col = 0; col < 8; col += 1) {
        if (isFree(cx, cy)) return { x: cx, y: cy };
        const blocker = occupied.find((rect) =>
          overlapsWithGap({ x: cx, y: cy, width, height }, rect, gapX, gapY),
        );
        if (!blocker) return { x: cx, y: cy };
        cx = Math.max(cx + width + gapX, Math.round(blocker.x + blocker.width + gapX));
      }
    }
  }

  // 2c. Absolute guaranteed fallback: strictly past the global rightmost obstacle
  const globalMaxRight = occupied.reduce(
    (max, r) => Math.max(max, Math.round(r.x + r.width)),
    origin.x,
  );
  return { x: Math.max(minX, globalMaxRight + Math.max(gapX, 48)), y: rightAnchorY };
}
