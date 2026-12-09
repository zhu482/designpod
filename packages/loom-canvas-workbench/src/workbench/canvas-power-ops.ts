export type CanvasAlignMode =
  | 'grid'
  | 'row'
  | 'column'
  | 'left'
  | 'center-x'
  | 'right'
  | 'top'
  | 'center-y'
  | 'bottom'
  | 'distribute-x'
  | 'distribute-y';

export interface CanvasNodeBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasAlignmentGuide {
  readonly orientation: 'vertical' | 'horizontal';
  /** Coordinate along X (vertical line) or Y (horizontal line) in flow space. */
  readonly pos: number;
  /** Span start along the perpendicular axis in flow space. */
  readonly from: number;
  /** Span end along the perpendicular axis in flow space. */
  readonly to: number;
}

export interface SmartSnapResult {
  readonly snappedX: number;
  readonly snappedY: number;
  readonly guides: CanvasAlignmentGuide[];
}

export interface GroupSmartSnapResult {
  readonly dx: number;
  readonly dy: number;
  readonly guides: CanvasAlignmentGuide[];
}

export interface LineageHighlightResult {
  readonly upstreamNodeIds: ReadonlySet<string>;
  readonly downstreamNodeIds: ReadonlySet<string>;
  readonly relatedNodeIds: ReadonlySet<string>;
  readonly upstreamEdgeIds: ReadonlySet<string>;
  readonly downstreamEdgeIds: ReadonlySet<string>;
  readonly relatedEdgeIds: ReadonlySet<string>;
}

export interface MiniMapNodeRect {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MiniMapGeometry {
  readonly worldMinX: number;
  readonly worldMinY: number;
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly nodes: MiniMapNodeRect[];
  readonly viewportRect: { x: number; y: number; width: number; height: number };
}

export function computeAlignedNodePositions(
  boxes: readonly CanvasNodeBox[],
  mode: CanvasAlignMode,
  options?: { gap?: number },
): Array<{ id: string; x: number; y: number }> {
  if (boxes.length < 2) return [];
  const arrangeGap = options?.gap ?? 24;

  if (mode === 'row') {
    const sorted = [...boxes].sort((a, b) => a.x - b.x || a.y - b.y);
    const originX = Math.min(...sorted.map(item => item.x));
    const originY = Math.min(...sorted.map(item => item.y));
    let cursorX = originX;
    return sorted.map(item => {
      const next = { id: item.id, x: Math.round(cursorX), y: Math.round(originY) };
      cursorX += item.width + arrangeGap;
      return next;
    });
  }

  if (mode === 'column') {
    const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x);
    const originX = Math.min(...sorted.map(item => item.x));
    const originY = Math.min(...sorted.map(item => item.y));
    let cursorY = originY;
    return sorted.map(item => {
      const next = { id: item.id, x: Math.round(originX), y: Math.round(cursorY) };
      cursorY += item.height + arrangeGap;
      return next;
    });
  }

  if (mode === 'grid') {
    const originX = Math.min(...boxes.map(item => item.x));
    const originY = Math.min(...boxes.map(item => item.y));
    const cols = Math.max(2, Math.ceil(Math.sqrt(boxes.length)));
    const avgHeight =
      boxes.reduce((sum, item) => sum + item.height, 0) / Math.max(1, boxes.length);
    const rowBand = Math.max(48, avgHeight * 0.6);
    const sorted = [...boxes].sort((a, b) => {
      const rowDiff = Math.round((a.y - originY) / rowBand) - Math.round((b.y - originY) / rowBand);
      return rowDiff !== 0 ? rowDiff : a.x - b.x;
    });

    const colWidths = Array.from({ length: cols }, () => 0);
    const rowCount = Math.ceil(sorted.length / cols);
    const rowHeights = Array.from({ length: rowCount }, () => 0);
    sorted.forEach((item, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      if (item.width > colWidths[col]!) colWidths[col] = item.width;
      if (item.height > rowHeights[row]!) rowHeights[row] = item.height;
    });

    const colOffsets: number[] = [];
    let cx = originX;
    for (let c = 0; c < cols; c++) {
      colOffsets.push(cx);
      cx += colWidths[c]! + arrangeGap;
    }

    const rowOffsets: number[] = [];
    let cy = originY;
    for (let r = 0; r < rowCount; r++) {
      rowOffsets.push(cy);
      cy += rowHeights[r]! + arrangeGap;
    }

    return sorted.map((item, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      return {
        id: item.id,
        x: Math.round(colOffsets[col]!),
        y: Math.round(rowOffsets[row]!),
      };
    });
  }

  if (mode === 'distribute-x' || mode === 'distribute-y') {
    if (boxes.length < 3) return [];
    const horizontal = mode === 'distribute-x';
    const sorted = [...boxes].sort((a, b) =>
      horizontal ? (a.x + a.width / 2) - (b.x + b.width / 2) : (a.y + a.height / 2) - (b.y + b.height / 2),
    );
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    const totalExtent = horizontal
      ? (last.x + last.width) - first.x
      : (last.y + last.height) - first.y;
    const sumSizes = sorted.reduce((acc, item) => acc + (horizontal ? item.width : item.height), 0);
    const gap = (totalExtent - sumSizes) / (sorted.length - 1);
    let cursor = horizontal ? first.x : first.y;
    return sorted.map((item, index) => {
      if (index === 0) {
        cursor += (horizontal ? item.width : item.height) + gap;
        return { id: item.id, x: item.x, y: item.y };
      }
      if (index === sorted.length - 1) {
        return { id: item.id, x: item.x, y: item.y };
      }
      const next = horizontal
        ? { id: item.id, x: Math.round(cursor), y: item.y }
        : { id: item.id, x: item.x, y: Math.round(cursor) };
      cursor += (horizontal ? item.width : item.height) + gap;
      return next;
    });
  }

  const minX = Math.min(...boxes.map(item => item.x));
  const maxX = Math.max(...boxes.map(item => item.x + item.width));
  const centerX = (minX + maxX) / 2;
  const minY = Math.min(...boxes.map(item => item.y));
  const maxY = Math.max(...boxes.map(item => item.y + item.height));
  const centerY = (minY + maxY) / 2;

  return boxes.map(item => {
    switch (mode) {
      case 'left':
        return { id: item.id, x: Math.round(minX), y: item.y };
      case 'center-x':
        return { id: item.id, x: Math.round(centerX - item.width / 2), y: item.y };
      case 'right':
        return { id: item.id, x: Math.round(maxX - item.width), y: item.y };
      case 'top':
        return { id: item.id, x: item.x, y: Math.round(minY) };
      case 'center-y':
        return { id: item.id, x: item.x, y: Math.round(centerY - item.height / 2) };
      case 'bottom':
        return { id: item.id, x: item.x, y: Math.round(maxY - item.height) };
    }
  });
}

export function computeSmartAlignmentGuides(
  moving: CanvasNodeBox,
  others: readonly CanvasNodeBox[],
  threshold = 7,
): SmartSnapResult {
  if (others.length === 0) {
    return { snappedX: moving.x, snappedY: moving.y, guides: [] };
  }
  const movingXAnchors = [
    { offset: 0, value: moving.x },
    { offset: moving.width / 2, value: moving.x + moving.width / 2 },
    { offset: moving.width, value: moving.x + moving.width },
  ];
  const movingYAnchors = [
    { offset: 0, value: moving.y },
    { offset: moving.height / 2, value: moving.y + moving.height / 2 },
    { offset: moving.height, value: moving.y + moving.height },
  ];

  let bestDx = Number.POSITIVE_INFINITY;
  let bestXPos = 0;
  let bestXMatch: CanvasNodeBox | null = null;

  let bestDy = Number.POSITIVE_INFINITY;
  let bestYPos = 0;
  let bestYMatch: CanvasNodeBox | null = null;

  for (const other of others) {
    if (other.id === moving.id) continue;
    const otherXAnchors = [other.x, other.x + other.width / 2, other.x + other.width];
    for (const m of movingXAnchors) {
      for (const targetX of otherXAnchors) {
        const delta = targetX - m.value;
        if (Math.abs(delta) <= threshold && Math.abs(delta) < Math.abs(bestDx)) {
          bestDx = delta;
          bestXPos = targetX;
          bestXMatch = other;
        }
      }
    }

    const otherYAnchors = [other.y, other.y + other.height / 2, other.y + other.height];
    for (const m of movingYAnchors) {
      for (const targetY of otherYAnchors) {
        const delta = targetY - m.value;
        if (Math.abs(delta) <= threshold && Math.abs(delta) < Math.abs(bestDy)) {
          bestDy = delta;
          bestYPos = targetY;
          bestYMatch = other;
        }
      }
    }
  }

  const snappedX = Number.isFinite(bestDx) ? moving.x + bestDx : moving.x;
  const snappedY = Number.isFinite(bestDy) ? moving.y + bestDy : moving.y;
  const guides: CanvasAlignmentGuide[] = [];

  if (bestXMatch) {
    guides.push({
      orientation: 'vertical',
      pos: bestXPos,
      from: Math.min(snappedY, bestXMatch.y) - 18,
      to: Math.max(snappedY + moving.height, bestXMatch.y + bestXMatch.height) + 18,
    });
  }
  if (bestYMatch) {
    guides.push({
      orientation: 'horizontal',
      pos: bestYPos,
      from: Math.min(snappedX, bestYMatch.x) - 18,
      to: Math.max(snappedX + moving.width, bestYMatch.x + bestYMatch.width) + 18,
    });
  }

  return { snappedX, snappedY, guides };
}

/**
 * Computes magnetic alignment guides and uniform `(dx, dy)` delta for one or more moving cards
 * using their union bounding box against unselected neighbors.
 */
export function computeGroupSmartAlignmentGuides(
  movingBoxes: readonly CanvasNodeBox[],
  otherBoxes: readonly CanvasNodeBox[],
  threshold = 7,
): GroupSmartSnapResult {
  if (movingBoxes.length === 0 || otherBoxes.length === 0) {
    return { dx: 0, dy: 0, guides: [] };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const box of movingBoxes) {
    if (box.x < minX) minX = box.x;
    if (box.y < minY) minY = box.y;
    if (box.x + box.width > maxX) maxX = box.x + box.width;
    if (box.y + box.height > maxY) maxY = box.y + box.height;
  }
  const groupBox: CanvasNodeBox = {
    id: '__selection_group__',
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
  const snap = computeSmartAlignmentGuides(groupBox, otherBoxes, threshold);
  return {
    dx: snap.snappedX - groupBox.x,
    dy: snap.snappedY - groupBox.y,
    guides: snap.guides,
  };
}

export function computeLineageHighlight(
  seedNodeIds: ReadonlySet<string>,
  edges: ReadonlyArray<{ readonly id: string; readonly source: string; readonly target: string }>,
): LineageHighlightResult {
  const upstreamNodeIds = new Set<string>();
  const downstreamNodeIds = new Set<string>();
  const relatedNodeIds = new Set<string>(seedNodeIds);
  const upstreamEdgeIds = new Set<string>();
  const downstreamEdgeIds = new Set<string>();
  const relatedEdgeIds = new Set<string>();

  if (seedNodeIds.size === 0 || edges.length === 0) {
    return {
      upstreamNodeIds,
      downstreamNodeIds,
      relatedNodeIds,
      upstreamEdgeIds,
      downstreamEdgeIds,
      relatedEdgeIds,
    };
  }

  const incomingByTarget = new Map<string, Array<{ id: string; source: string; target: string }>>();
  const outgoingBySource = new Map<string, Array<{ id: string; source: string; target: string }>>();
  for (const edge of edges) {
    const incoming = incomingByTarget.get(edge.target);
    if (incoming) incoming.push(edge);
    else incomingByTarget.set(edge.target, [edge]);

    const outgoing = outgoingBySource.get(edge.source);
    if (outgoing) outgoing.push(edge);
    else outgoingBySource.set(edge.source, [edge]);
  }

  // Upward BFS: find all upstream ancestors and edges
  const upQueue = [...seedNodeIds];
  const upVisited = new Set<string>(seedNodeIds);
  while (upQueue.length > 0) {
    const current = upQueue.shift()!;
    for (const edge of incomingByTarget.get(current) ?? []) {
      upstreamEdgeIds.add(edge.id);
      relatedEdgeIds.add(edge.id);
      if (!upVisited.has(edge.source)) {
        upVisited.add(edge.source);
        upstreamNodeIds.add(edge.source);
        relatedNodeIds.add(edge.source);
        upQueue.push(edge.source);
      }
    }
  }

  // Downward BFS: find all downstream descendants and edges
  const downQueue = [...seedNodeIds];
  const downVisited = new Set<string>(seedNodeIds);
  while (downQueue.length > 0) {
    const current = downQueue.shift()!;
    for (const edge of outgoingBySource.get(current) ?? []) {
      downstreamEdgeIds.add(edge.id);
      relatedEdgeIds.add(edge.id);
      if (!downVisited.has(edge.target)) {
        downVisited.add(edge.target);
        downstreamNodeIds.add(edge.target);
        relatedNodeIds.add(edge.target);
        downQueue.push(edge.target);
      }
    }
  }

  return {
    upstreamNodeIds,
    downstreamNodeIds,
    relatedNodeIds,
    upstreamEdgeIds,
    downstreamEdgeIds,
    relatedEdgeIds,
  };
}

export function computeNudgedPositions(
  boxes: readonly CanvasNodeBox[],
  dx: number,
  dy: number,
): Array<{ id: string; x: number; y: number }> {
  return boxes.map(box => ({
    id: box.id,
    x: Math.round(box.x + dx),
    y: Math.round(box.y + dy),
  }));
}

export function computeMiniMapGeometry(
  boxes: readonly CanvasNodeBox[],
  viewport: { x: number; y: number; zoom: number; width: number; height: number },
  mapWidth: number,
  mapHeight: number,
  padding = 10,
): MiniMapGeometry {
  const safeZoom = Math.max(0.02, viewport.zoom || 1);
  const vpWorldX = -viewport.x / safeZoom;
  const vpWorldY = -viewport.y / safeZoom;
  const vpWorldW = Math.max(100, (viewport.width || 1200) / safeZoom);
  const vpWorldH = Math.max(100, (viewport.height || 800) / safeZoom);

  let minX = vpWorldX;
  let minY = vpWorldY;
  let maxX = vpWorldX + vpWorldW;
  let maxY = vpWorldY + vpWorldH;

  for (const box of boxes) {
    if (box.x < minX) minX = box.x;
    if (box.y < minY) minY = box.y;
    if (box.x + box.width > maxX) maxX = box.x + box.width;
    if (box.y + box.height > maxY) maxY = box.y + box.height;
  }

  const margin = Math.max(120, Math.min(480, Math.max(maxX - minX, maxY - minY) * 0.08));
  minX -= margin;
  minY -= margin;
  maxX += margin;
  maxY += margin;

  const worldWidth = Math.max(1, maxX - minX);
  const worldHeight = Math.max(1, maxY - minY);
  const innerW = Math.max(1, mapWidth - padding * 2);
  const innerH = Math.max(1, mapHeight - padding * 2);
  const scale = Math.min(innerW / worldWidth, innerH / worldHeight);
  const offsetX = padding + (innerW - worldWidth * scale) / 2;
  const offsetY = padding + (innerH - worldHeight * scale) / 2;

  const projectX = (wx: number) => offsetX + (wx - minX) * scale;
  const projectY = (wy: number) => offsetY + (wy - minY) * scale;

  return {
    worldMinX: minX,
    worldMinY: minY,
    worldWidth,
    worldHeight,
    scale,
    offsetX,
    offsetY,
    nodes: boxes.map(box => ({
      id: box.id,
      x: projectX(box.x),
      y: projectY(box.y),
      width: Math.max(3, box.width * scale),
      height: Math.max(2.5, box.height * scale),
    })),
    viewportRect: {
      x: projectX(vpWorldX),
      y: projectY(vpWorldY),
      width: Math.max(10, vpWorldW * scale),
      height: Math.max(8, vpWorldH * scale),
    },
  };
}

export function miniMapPointToViewport(
  mapX: number,
  mapY: number,
  geometry: MiniMapGeometry,
  viewport: { zoom: number; width: number; height: number },
): { x: number; y: number; zoom: number } {
  const safeZoom = Math.max(0.02, viewport.zoom || 1);
  const worldCenterX = geometry.worldMinX + (mapX - geometry.offsetX) / geometry.scale;
  const worldCenterY = geometry.worldMinY + (mapY - geometry.offsetY) / geometry.scale;
  return {
    x: viewport.width / 2 - worldCenterX * safeZoom,
    y: viewport.height / 2 - worldCenterY * safeZoom,
    zoom: safeZoom,
  };
}
