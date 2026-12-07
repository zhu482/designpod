import type { Edge, Node } from "@xyflow/react";

export type GpuDragNodeEntry = {
  id: string;
  el: HTMLElement;
  baseX: number;
  baseY: number;
  curX: number;
  curY: number;
  isRootDragged: boolean;
  /** For child nodes inside a dragged parent group, points to the top-level dragged ancestor. */
  ancestorRootId?: string;
};

type StretchedPathEntry = {
  el: SVGPathElement;
  origD: string;
  sx: number;
  sy: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  tx: number;
  ty: number;
};

export type GpuDragEdgeEntry =
  | {
      mode: "shift";
      gEl: SVGGElement;
      baseTransform: string;
      anchorNodeId: string;
    }
  | {
      mode: "stretch";
      gEl: SVGGElement;
      paths: StretchedPathEntry[];
      movingEnd: "source" | "target";
      movedNodeId: string;
    };

export type GpuDragToolbarEntry = {
  el: HTMLElement;
  baseTransform: string;
};

export type GpuDragSession = {
  nodes: Map<string, GpuDragNodeEntry>;
  rootIds: Set<string>;
  latestPositions: Map<string, { x: number; y: number }>;
  anchorId: string;
  selectionContainerEl: HTMLElement | null;
  selectionBaseTransform: string;
  toolbars: GpuDragToolbarEntry[];
  viewportEl: HTMLElement | null;
  viewportBaseX: number;
  viewportBaseY: number;
  viewportZoom: number;
  edges: GpuDragEdgeEntry[];
};

const CUBIC_BEZIER_RE =
  /^M\s*(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)\s*C\s*(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)\s*$/i;

const TRANSLATE_RE = /translate(?:3d)?\(\s*(-?\d+(?:\.\d+)?)px\s*,\s*(-?\d+(?:\.\d+)?)px/i;
const SCALE_RE = /scale\(\s*(-?\d+(?:\.\d+)?)/i;
const MATRIX_RE = /matrix\(\s*(-?\d+(?:\.\d+)?)\s*,/i;

function parseViewportZoom(rootEl: HTMLElement): number {
  const viewport = rootEl.querySelector<HTMLElement>(".react-flow__viewport");
  const transform = viewport?.style.transform || (viewport ? getComputedStyle(viewport).transform : "");
  if (!transform || transform === "none") return 1;
  const scaleMatch = SCALE_RE.exec(transform);
  if (scaleMatch) {
    const z = Number(scaleMatch[1]);
    if (Number.isFinite(z) && z > 0) return z;
  }
  const matrixMatch = MATRIX_RE.exec(transform);
  if (matrixMatch) {
    const z = Number(matrixMatch[1]);
    if (Number.isFinite(z) && z > 0) return z;
  }
  return 1;
}

function parseDomTranslate(el: HTMLElement): { x: number; y: number } | null {
  const inline = el.style.transform;
  const match = inline ? TRANSLATE_RE.exec(inline) : null;
  if (!match) return null;
  const x = Number(match[1]);
  const y = Number(match[2]);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function escapeSelectorAttr(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

function resolveAbsolutePosition(node: Node, byId: Map<string, Node>): { x: number; y: number } {
  let x = node.position.x;
  let y = node.position.y;
  let parentId = node.parentId;
  let guard = 0;
  while (parentId && guard++ < 8) {
    const parent = byId.get(parentId);
    if (!parent) break;
    x += parent.position.x;
    y += parent.position.y;
    parentId = parent.parentId;
  }
  return { x, y };
}

/**
 * Starts a zero-React GPU direct-drag session for top-level single-card or multi-card drags.
 * Returns null if dragging child nodes inside a parent group (which relies on dynamic group
 * auto-expansion) or if any dragged node lacks a mounted DOM wrapper.
 */
export function createGpuDragSession(params: {
  rootEl: HTMLElement;
  currentNodes: Node[];
  currentEdges: Edge[];
  draggedIds: string[];
}): GpuDragSession | null {
  const { rootEl, currentNodes, currentEdges, draggedIds } = params;
  if (draggedIds.length === 0) return null;

  const byId = new Map<string, Node>(currentNodes.map((n) => [n.id, n]));
  const rootIds = new Set<string>();
  for (const id of draggedIds) {
    const node = byId.get(id);
    if (!node) return null;
    // Child-inside-group drag may dynamically resize the parent group via fitStoryboardDragBounds.
    if (node.parentId) return null;
    rootIds.add(id);
  }

  // Collect visible descendants of any dragged parent group so child cards move in lockstep.
  const descendantToRoot = new Map<string, string>();
  let changed = true;
  let depth = 0;
  while (changed && depth++ < 8) {
    changed = false;
    for (const node of currentNodes) {
      if (node.hidden || !node.parentId || rootIds.has(node.id) || descendantToRoot.has(node.id)) {
        continue;
      }
      if (rootIds.has(node.parentId)) {
        descendantToRoot.set(node.id, node.parentId);
        changed = true;
      } else if (descendantToRoot.has(node.parentId)) {
        descendantToRoot.set(node.id, descendantToRoot.get(node.parentId)!);
        changed = true;
      }
    }
  }

  const allMovedIds = new Set<string>([...rootIds, ...descendantToRoot.keys()]);
  const nodeEls = new Map<string, HTMLElement>();
  const domNodes = rootEl.querySelectorAll<HTMLElement>(".react-flow__node[data-id]");
  for (let i = 0; i < domNodes.length; i += 1) {
    const el = domNodes[i]!;
    const id = el.dataset.id;
    if (id && allMovedIds.has(id)) {
      nodeEls.set(id, el);
    }
  }

  const nodes = new Map<string, GpuDragNodeEntry>();
  const latestPositions = new Map<string, { x: number; y: number }>();

  for (const id of allMovedIds) {
    const node = byId.get(id);
    const el = nodeEls.get(id);
    const isRootDragged = rootIds.has(id);
    if (!node) {
      if (isRootDragged) return null;
      continue;
    }
    if (!el) {
      // Only abort if a root dragged node lacks a DOM wrapper; offscreen/culled child cards
      // may be unmounted while the parent group still drags smoothly on the GPU.
      if (isRootDragged) return null;
      continue;
    }
    const domPos = parseDomTranslate(el);
    const absPos =
      domPos ??
      (isRootDragged
        ? { x: node.position.x, y: node.position.y }
        : resolveAbsolutePosition(node, byId));
    nodes.set(id, {
      id,
      el,
      baseX: absPos.x,
      baseY: absPos.y,
      curX: absPos.x,
      curY: absPos.y,
      isRootDragged,
      ancestorRootId: isRootDragged ? undefined : descendantToRoot.get(id),
    });
    if (isRootDragged) {
      latestPositions.set(id, { x: node.position.x, y: node.position.y });
    }
  }

  const anchorId = draggedIds[0]!;
  const selectionContainerEl = rootEl.querySelector<HTMLElement>(".react-flow__nodesselection");
  const selectionBaseTransform = selectionContainerEl?.style.transform ?? "";
  const viewportEl = rootEl.querySelector<HTMLElement>(".react-flow__viewport");
  const viewportBase = viewportEl ? parseDomTranslate(viewportEl) : null;
  const viewportBaseX = viewportBase?.x ?? 0;
  const viewportBaseY = viewportBase?.y ?? 0;
  const viewportZoom = parseViewportZoom(rootEl);
  const toolbarEls = rootEl.querySelectorAll<HTMLElement>(".react-flow__node-toolbar");
  const toolbars: GpuDragToolbarEntry[] = [];
  for (let i = 0; i < toolbarEls.length; i += 1) {
    const el = toolbarEls[i]!;
    toolbars.push({
      el,
      baseTransform: el.style.transform || "",
    });
  }

  // Map connected edges so arrows track cards live at 120fps without React re-renders.
  const edges: GpuDragEdgeEntry[] = [];
  for (const edge of currentEdges) {
    const srcMoved = allMovedIds.has(edge.source);
    const tgtMoved = allMovedIds.has(edge.target);
    if (!srcMoved && !tgtMoved) continue;
    const gEl = rootEl.querySelector<SVGGElement>(
      `.react-flow__edge[data-id="${escapeSelectorAttr(edge.id)}"]`,
    );
    if (!gEl) continue;

    if (srcMoved && tgtMoved) {
      const srcEntry = nodes.get(edge.source);
      const anchorNodeId = srcEntry?.isRootDragged
        ? srcEntry.id
        : (srcEntry?.ancestorRootId ?? anchorId);
      edges.push({
        mode: "shift",
        gEl,
        baseTransform: gEl.style.transform || "",
        anchorNodeId,
      });
    } else {
      const movingEnd: "source" | "target" = srcMoved ? "source" : "target";
      const movedId = srcMoved ? edge.source : edge.target;
      const movedEntry = nodes.get(movedId);
      const movedNodeId = movedEntry?.isRootDragged
        ? movedEntry.id
        : (movedEntry?.ancestorRootId ?? anchorId);
      const pathEls = gEl.querySelectorAll<SVGPathElement>("path");
      const paths: StretchedPathEntry[] = [];
      for (let i = 0; i < pathEls.length; i += 1) {
        const p = pathEls[i]!;
        const origD = p.getAttribute("d") || "";
        const match = CUBIC_BEZIER_RE.exec(origD.trim());
        if (!match) continue;
        paths.push({
          el: p,
          origD,
          sx: Number(match[1]),
          sy: Number(match[2]),
          c1x: Number(match[3]),
          c1y: Number(match[4]),
          c2x: Number(match[5]),
          c2y: Number(match[6]),
          tx: Number(match[7]),
          ty: Number(match[8]),
        });
      }
      if (paths.length > 0) {
        edges.push({ mode: "stretch", gEl, paths, movingEnd, movedNodeId });
      }
    }
  }

  for (const entry of nodes.values()) {
    entry.el.classList.add("dragging");
  }
  rootEl.classList.add("is-gpu-dragging");

  return {
    nodes,
    rootIds,
    latestPositions,
    anchorId,
    selectionContainerEl,
    selectionBaseTransform,
    toolbars,
    viewportEl,
    viewportBaseX,
    viewportBaseY,
    viewportZoom,
    edges,
  };
}

export function updateGpuDragSession(
  session: GpuDragSession,
  positionsById: Map<string, { x: number; y: number }>,
): void {
  const rootDeltas = new Map<string, { dx: number; dy: number }>();

  for (const [id, pos] of positionsById) {
    const entry = session.nodes.get(id);
    if (!entry || !entry.isRootDragged) continue;
    entry.curX = pos.x;
    entry.curY = pos.y;
    entry.el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    session.latestPositions.set(id, { x: pos.x, y: pos.y });
    rootDeltas.set(id, { dx: pos.x - entry.baseX, dy: pos.y - entry.baseY });
  }

  // Move children of dragged parent groups in lockstep.
  if (rootDeltas.size > 0) {
    for (const entry of session.nodes.values()) {
      if (entry.isRootDragged || !entry.ancestorRootId) continue;
      const delta = rootDeltas.get(entry.ancestorRootId);
      if (!delta) continue;
      const nx = entry.baseX + delta.dx;
      const ny = entry.baseY + delta.dy;
      entry.curX = nx;
      entry.curY = ny;
      entry.el.style.transform = `translate(${nx}px, ${ny}px)`;
    }
  }

  const anchorDelta = rootDeltas.get(session.anchorId);
  if (session.selectionContainerEl && anchorDelta) {
    const prefix = session.selectionBaseTransform ? `${session.selectionBaseTransform} ` : "";
    session.selectionContainerEl.style.transform = `${prefix}translate3d(${anchorDelta.dx}px, ${anchorDelta.dy}px, 0)`;
  }

  if (anchorDelta && session.toolbars.length > 0) {
    const vpCur = session.viewportEl ? parseDomTranslate(session.viewportEl) : null;
    const vpDx = vpCur ? vpCur.x - session.viewportBaseX : 0;
    const vpDy = vpCur ? vpCur.y - session.viewportBaseY : 0;
    const screenDx = anchorDelta.dx * session.viewportZoom + vpDx;
    const screenDy = anchorDelta.dy * session.viewportZoom + vpDy;
    for (let i = 0; i < session.toolbars.length; i += 1) {
      const tb = session.toolbars[i]!;
      const suffix = tb.baseTransform ? ` ${tb.baseTransform}` : "";
      tb.el.style.transform = `translate3d(${screenDx}px, ${screenDy}px, 0)${suffix}`;
    }
  }

  for (let i = 0; i < session.edges.length; i += 1) {
    const edge = session.edges[i]!;
    if (edge.mode === "shift") {
      const delta = rootDeltas.get(edge.anchorNodeId) ?? anchorDelta;
      if (!delta) continue;
      const prefix = edge.baseTransform ? `${edge.baseTransform} ` : "";
      edge.gEl.style.transform = `${prefix}translate3d(${delta.dx}px, ${delta.dy}px, 0)`;
    } else {
      const delta = rootDeltas.get(edge.movedNodeId);
      if (!delta) continue;
      for (let j = 0; j < edge.paths.length; j += 1) {
        const p = edge.paths[j]!;
        if (edge.movingEnd === "source") {
          const sx = p.sx + delta.dx;
          const sy = p.sy + delta.dy;
          const c1x = p.c1x + delta.dx;
          const c1y = p.c1y + delta.dy;
          p.el.setAttribute(
            "d",
            `M${sx},${sy} C${c1x},${c1y} ${p.c2x},${p.c2y} ${p.tx},${p.ty}`,
          );
        } else {
          const c2x = p.c2x + delta.dx;
          const c2y = p.c2y + delta.dy;
          const tx = p.tx + delta.dx;
          const ty = p.ty + delta.dy;
          p.el.setAttribute(
            "d",
            `M${p.sx},${p.sy} C${p.c1x},${p.c1y} ${c2x},${c2y} ${tx},${ty}`,
          );
        }
      }
    }
  }
}

export function cleanupGpuDragSession(
  session: GpuDragSession,
  rootEl: HTMLElement | null,
): Map<string, { x: number; y: number }> {
  for (const entry of session.nodes.values()) {
    entry.el.classList.remove("dragging");
  }
  rootEl?.classList.remove("is-gpu-dragging");
  if (session.selectionContainerEl) {
    session.selectionContainerEl.style.transform = session.selectionBaseTransform;
  }
  for (let i = 0; i < session.toolbars.length; i += 1) {
    const tb = session.toolbars[i]!;
    tb.el.style.transform = tb.baseTransform;
  }
  for (let i = 0; i < session.edges.length; i += 1) {
    const edge = session.edges[i]!;
    if (edge.mode === "shift") {
      edge.gEl.style.transform = edge.baseTransform;
    } else {
      for (let j = 0; j < edge.paths.length; j += 1) {
        const p = edge.paths[j]!;
        p.el.setAttribute("d", p.origD);
      }
    }
  }
  return session.latestPositions;
}
