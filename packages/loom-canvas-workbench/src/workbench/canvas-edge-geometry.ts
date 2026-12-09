import { Position, type Node } from '@xyflow/react';
import { stableCanvasHandleId } from './canvas-edge-rules';

type Point = { x: number; y: number };
type Bounds = {
  measured?: { width?: number; height?: number };
  internals: { positionAbsolute: Point };
  data?: unknown;
};

function isDesignSystemBounds(node: Bounds | undefined): boolean {
  if (!node?.data || typeof node.data !== 'object') return false;
  const nested = (node.data as { node?: { kind?: unknown } }).node;
  return nested?.kind === 'design-system';
}

function hasMeasuredGeometry(
  node: Bounds | undefined,
): node is { measured: { width: number; height: number }; internals: { positionAbsolute: Point }; data?: unknown } {
  const width = node?.measured?.width;
  const height = node?.measured?.height;
  return Boolean(
    node &&
      typeof width === 'number' &&
      Number.isFinite(width) &&
      width > 0 &&
      typeof height === 'number' &&
      Number.isFinite(height) &&
      height > 0,
  );
}

/** Default ports belong to the card boundary. Named ports belong to their
 * branch/item, so preserve React Flow's measured position. All coordinates
 * are canvas-world coordinates; zoom must never be applied a second time. */
export function canvasEdgeAnchor(node: Bounds | undefined, handleId: string | null | undefined, position: Position, fallback: Point): Point {
  if (stableCanvasHandleId(handleId) || !node) return fallback;
  const { width, height } = node.measured ?? {};
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height)) return fallback;
  const { x, y } = node.internals.positionAbsolute;
  switch (position) {
    case Position.Left: return { x, y: y + height / 2 };
    case Position.Right: return { x: x + width, y: y + height / 2 };
    case Position.Top: return { x: x + width / 2, y };
    case Position.Bottom: return { x: x + width / 2, y: y + height };
  }
}

/**
 * Dynamically chooses vertical Top/Bottom anchors when a default-handle edge connects cards
 * stacked vertically (e.g., Top Design System Shelf -> Creation Webpage below), falling back
 * smoothly to Left/Right whenever cards sit side-by-side or when named item handles are used.
 */
export function resolveCanvasEdgeGeometry(params: {
  source: Bounds | undefined;
  target: Bounds | undefined;
  sourceHandleId?: string | null;
  targetHandleId?: string | null;
  sourcePosition: Position;
  targetPosition: Position;
  fallbackSource: Point;
  fallbackTarget: Point;
}): {
  start: Point;
  end: Point;
  sourcePosition: Position;
  targetPosition: Position;
} {
  let effectiveSourcePosition = params.sourcePosition;
  let effectiveTargetPosition = params.targetPosition;

  if (
    !stableCanvasHandleId(params.sourceHandleId) &&
    !stableCanvasHandleId(params.targetHandleId) &&
    hasMeasuredGeometry(params.source) &&
    hasMeasuredGeometry(params.target)
  ) {
    const sPos = params.source.internals.positionAbsolute;
    const tPos = params.target.internals.positionAbsolute;
    const sW = params.source.measured.width;
    const sH = params.source.measured.height;
    const tW = params.target.measured.width;
    const tH = params.target.measured.height;
    const sTop = sPos.y;
    const sBottom = sPos.y + sH;
    const sLeft = sPos.x;
    const sRight = sPos.x + sW;
    const tTop = tPos.y;
    const tBottom = tPos.y + tH;
    const tLeft = tPos.x;
    const tRight = tPos.x + tW;
    const horizontallyClose = sLeft <= tRight + 240 && sRight >= tLeft - 240;

    if (sBottom <= tTop - 24 && (isDesignSystemBounds(params.source) || horizontallyClose)) {
      effectiveSourcePosition = Position.Bottom;
      effectiveTargetPosition = Position.Top;
    } else if (tBottom <= sTop - 24 && (isDesignSystemBounds(params.target) || horizontallyClose)) {
      effectiveSourcePosition = Position.Top;
      effectiveTargetPosition = Position.Bottom;
    }
  }

  return {
    start: canvasEdgeAnchor(
      params.source,
      params.sourceHandleId,
      effectiveSourcePosition,
      params.fallbackSource,
    ),
    end: canvasEdgeAnchor(
      params.target,
      params.targetHandleId,
      effectiveTargetPosition,
      params.fallbackTarget,
    ),
    sourcePosition: effectiveSourcePosition,
    targetPosition: effectiveTargetPosition,
  };
}

/** Precompute ancestor state once per projection, not once per edge or frame. */
export function canvasEdgeNodeStates(nodes: Node[], selected: ReadonlySet<string>) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const states = new Map<string, { visible: boolean; related: boolean; z: number; edgeFloor: number }>();
  const visit = (id: string, visiting = new Set<string>()): ReturnType<typeof states.get> => {
    if (states.has(id)) return states.get(id);
    const node = byId.get(id);
    if (!node || visiting.has(id)) return undefined;
    visiting.add(id);
    const parent = node.parentId ? visit(node.parentId, visiting) : undefined;
    const ownZ = (node.zIndex ?? 0) + (selected.has(id) ? 1000 : 0);
    const state = {
      visible: !node.hidden && (!node.parentId || !!parent?.visible),
      related: selected.has(id) || !!parent?.related,
      z: Math.max(ownZ, parent ? parent.z + 1 : ownZ),
      edgeFloor: parent ? parent.z + 1 : -1,
    };
    states.set(id, state);
    visiting.delete(id);
    return state;
  };
  for (const node of nodes) visit(node.id);
  return states;
}
