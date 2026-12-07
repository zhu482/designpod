import { canvasConnectionRejectionReason } from './canvas-node-catalog';
import { cr } from '../locales/canvas-remainder';

type Link = { id?: string; source: string | null; target: string | null; sourceHandle?: string | null; targetHandle?: string | null };

/**
 * Canonical 3-kind edge taxonomy across the entire Loom canvas:
 * - 'data': user-managed upstream -> downstream data pipeline (passes context, triggers stale/cascade, pausable & disconnectable)
 * - 'provenance': source/extraction record (browser capture/extract, cutout, annotated save, detached version — no context, no stale/cascade, disconnectable)
 * - 'structural': system-managed module wire (storyboard gallery, workflow run graph — read-only, non-disconnectable)
 */
export type CanvasEdgeKind = 'data' | 'provenance' | 'structural';

export type CanvasEdgeMetaLike = {
  id: string;
  data?: {
    edgeKind?: CanvasEdgeKind | string;
    skipSourceContext?: boolean;
    paused?: boolean;
    generated?: boolean;
  };
};

export const isGeneratedCanvasEdge = (id: string) => id.startsWith('chain-');

export function resolveCanvasEdgeKind(edge: CanvasEdgeMetaLike): CanvasEdgeKind {
  const explicit = edge.data?.edgeKind;
  if (explicit === 'data' || explicit === 'provenance' || explicit === 'structural') {
    return explicit;
  }
  if (isGeneratedCanvasEdge(edge.id) || edge.data?.generated) return 'structural';
  if (edge.data?.skipSourceContext || edge.id.startsWith('edge-basic-browser-')) return 'provenance';
  return 'data';
}

export function isStructuralCanvasEdge(edge: CanvasEdgeMetaLike): boolean {
  return resolveCanvasEdgeKind(edge) === 'structural';
}

export function isProvenanceCanvasEdge(edge: CanvasEdgeMetaLike): boolean {
  return resolveCanvasEdgeKind(edge) === 'provenance';
}

export function isDataFlowCanvasEdge(edge: CanvasEdgeMetaLike): boolean {
  return resolveCanvasEdgeKind(edge) === 'data';
}

/** Older menu-wrapped ports accidentally persisted a per-mount Radix DOM id. */
export function stableCanvasHandleId(id: string | null | undefined): string | null {
  return !id || /^radix-[:_]/.test(id) ? null : id;
}

/** Existing graphs remain intact; validate only a proposed connection/reconnection. */
export function canvasConnectionError(link: Link, edges: readonly Link[], sourceKind?: string, targetKind?: string, replacingId?: string): string | null {
  if (!link.source || !link.target) return cr().pickInOut;
  if (link.source === link.target) return cr().noSelfLink;
  const incompatibleReason = canvasConnectionRejectionReason(sourceKind, targetKind);
  if (incompatibleReason) return incompatibleReason;
  const others = edges.filter(edge => !replacingId || edge.id !== replacingId);
  if (others.some(edge => edge.source === link.source && edge.target === link.target
    && stableCanvasHandleId(edge.sourceHandle) === stableCanvasHandleId(link.sourceHandle)
    && stableCanvasHandleId(edge.targetHandle) === stableCanvasHandleId(link.targetHandle))) return cr().portsAlreadyLinked;
  const downstream = new Map<string, string[]>();
  for (const edge of others) {
    if (!edge.source || !edge.target) continue;
    downstream.set(edge.source, [...(downstream.get(edge.source) ?? []), edge.target]);
  }
  const queue = [link.target];
  const visited = new Set<string>();
  while (queue.length) {
    const id = queue.pop()!;
    if (id === link.source) return cr().noCycles;
    if (visited.has(id)) continue;
    visited.add(id);
    queue.push(...(downstream.get(id) ?? []));
  }
  return null;
}
