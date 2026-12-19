"use client";

import type { Node } from "@xyflow/react";
import { useReactFlow, useStore, useStoreApi } from "@xyflow/react";
import { Map as MapIcon, Maximize2, Minus } from "lucide-react";
import React from "react";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "../platform/canvas-event-bus";
import { useCanvasLocale } from "../platform/canvas-locale";
import type { BasicCanvasNodeData } from "./BasicCanvasNode";
import type { CanvasNodeBox } from "./canvas-power-ops";
import { computeMiniMapGeometry, miniMapPointToViewport } from "./canvas-power-ops";

const MINIMAP_STORAGE_KEY = "loom:canvas-minimap-open";
const MAP_WIDTH = 196;
const MAP_HEIGHT = 128;

function readInitialMiniMapOpen(): boolean {
  try {
    const raw = window.localStorage?.getItem(MINIMAP_STORAGE_KEY);
    if (raw === "0") return false;
    if (raw === "1") return true;
  } catch {
    // Ignore storage errors
  }
  return false;
}

function nodeMiniMapColor(node: Node): string {
  if (node.selected) return "var(--minimap-node-selected, #18181b)";
  if (node.type === "imageAsset" || node.type === "workbenchCard") {
    return "var(--minimap-node-media, #94a3b8)";
  }
  if (node.type === "organizationGroup" || node.type === "imageGroup") {
    return "var(--minimap-node-group, rgba(148, 163, 184, 0.28))";
  }
  if (node.type === "basicCanvas") {
    const kind = (node.data as BasicCanvasNodeData | undefined)?.node?.kind;
    if (kind === "video" || kind === "clip") return "var(--minimap-node-video, #7c8aa5)";
    if (kind === "page" || kind === "browser" || kind === "design-system")
      return "var(--minimap-node-page, #8b9ab0)";
    if (kind === "sketch") return "var(--minimap-node-sketch, #9aa5b1)";
    if (kind === "storyboard") return "var(--minimap-node-storyboard, #71717a)";
  }
  return "var(--minimap-node-default, #cbd5e1)";
}

function resolveWorldBox(node: Node, byId: ReadonlyMap<string, Node>): CanvasNodeBox {
  let x = node.position.x;
  let y = node.position.y;
  let cursor = node.parentId ? byId.get(node.parentId) : undefined;
  const visited = new Set<string>([node.id]);
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    x += cursor.position.x;
    y += cursor.position.y;
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  const width =
    node.measured?.width ??
    (typeof node.width === "number" ? node.width : undefined) ??
    (typeof node.style?.width === "number" ? node.style.width : 320);
  const height =
    node.measured?.height ??
    (typeof node.height === "number" ? node.height : undefined) ??
    (typeof node.style?.height === "number" ? node.style.height : 220);
  return { id: node.id, x, y, width, height };
}

const CanvasMiniMapExpanded = React.memo(function CanvasMiniMapExpanded({
  nodes,
  lockedIds,
  isChinese,
  onFitView,
  onCollapse,
}: {
  nodes: readonly Node[];
  lockedIds?: ReadonlySet<string>;
  isChinese: boolean;
  onFitView: () => void;
  onCollapse: () => void;
}) {
  const { setViewport } = useReactFlow();
  const storeApi = useStoreApi();
  const flowWidth = useStore((state) => state.width);
  const flowHeight = useStore((state) => state.height);
  const svgRef = React.useRef<SVGSVGElement | null>(null);
  const viewportRectRef = React.useRef<SVGRectElement | null>(null);
  const draggingRef = React.useRef(false);
  const [committedTransform, setCommittedTransform] = React.useState<[number, number, number]>(
    () => storeApi.getState().transform,
  );

  const visibleNodes = React.useMemo(
    () => nodes.filter((node) => !node.hidden && node.type !== "promptCard"),
    [nodes],
  );

  const nodeById = React.useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);

  const boxes = React.useMemo(
    () => visibleNodes.map((node) => resolveWorldBox(node, nodeById)),
    [nodeById, visibleNodes],
  );

  const viewport = React.useMemo(
    () => ({
      x: committedTransform[0],
      y: committedTransform[1],
      zoom: committedTransform[2],
      width: flowWidth || 1200,
      height: flowHeight || 800,
    }),
    [committedTransform, flowHeight, flowWidth],
  );

  const geometry = React.useMemo(
    () => computeMiniMapGeometry(boxes, viewport, MAP_WIDTH, MAP_HEIGHT, 10),
    [boxes, viewport],
  );
  const geometryRef = React.useRef(geometry);
  geometryRef.current = geometry;

  // Track live pan/zoom imperatively on the single viewport <rect> at 120fps
  // with zero React re-renders while the viewport stays within the current world bounds.
  React.useEffect(() => {
    let rafId = 0;
    let rescaleTimer: number | null = null;
    let lastT = storeApi.getState().transform;

    const applyImperativeViewport = (t: [number, number, number]) => {
      const geo = geometryRef.current;
      const rectEl = viewportRectRef.current;
      if (!rectEl) return;
      const safeZoom = Math.max(0.02, t[2] || 1);
      const vpWorldX = -t[0] / safeZoom;
      const vpWorldY = -t[1] / safeZoom;
      const vpWorldW = Math.max(100, (flowWidth || 1200) / safeZoom);
      const vpWorldH = Math.max(100, (flowHeight || 800) / safeZoom);
      const outside =
        vpWorldX < geo.worldMinX ||
        vpWorldY < geo.worldMinY ||
        vpWorldX + vpWorldW > geo.worldMinX + geo.worldWidth ||
        vpWorldY + vpWorldH > geo.worldMinY + geo.worldHeight;
      if (outside) {
        if (rescaleTimer === null) {
          rescaleTimer = window.setTimeout(() => {
            rescaleTimer = null;
            setCommittedTransform(storeApi.getState().transform);
          }, 66);
        }
        return;
      }
      const rx = geo.offsetX + (vpWorldX - geo.worldMinX) * geo.scale;
      const ry = geo.offsetY + (vpWorldY - geo.worldMinY) * geo.scale;
      const rw = Math.max(10, vpWorldW * geo.scale);
      const rh = Math.max(8, vpWorldH * geo.scale);
      rectEl.setAttribute("x", rx.toFixed(2));
      rectEl.setAttribute("y", ry.toFixed(2));
      rectEl.setAttribute("width", rw.toFixed(2));
      rectEl.setAttribute("height", rh.toFixed(2));
    };

    const unsub = storeApi.subscribe((state) => {
      const nextT = state.transform;
      if (nextT[0] === lastT[0] && nextT[1] === lastT[1] && nextT[2] === lastT[2]) return;
      lastT = nextT;
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        applyImperativeViewport(lastT);
      });
    });

    return () => {
      unsub();
      if (rafId) window.cancelAnimationFrame(rafId);
      if (rescaleTimer !== null) window.clearTimeout(rescaleTimer);
    };
  }, [flowHeight, flowWidth, storeApi]);

  const panToClientPoint = React.useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const mapX = ((clientX - rect.left) / rect.width) * MAP_WIDTH;
      const mapY = ((clientY - rect.top) / rect.height) * MAP_HEIGHT;
      const liveT = storeApi.getState().transform;
      const liveViewport = {
        x: liveT[0],
        y: liveT[1],
        zoom: liveT[2],
        width: flowWidth || 1200,
        height: flowHeight || 800,
      };
      const next = miniMapPointToViewport(mapX, mapY, geometryRef.current, liveViewport);
      void setViewport(next);
    },
    [flowHeight, flowWidth, setViewport, storeApi],
  );

  return (
    <aside
      className="canvas-minimap-dock nodrag nopan"
      aria-label={isChinese ? "画布小地图" : "Canvas minimap"}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div className="canvas-minimap-head">
        <span className="canvas-minimap-title">
          {isChinese ? `小地图 · ${visibleNodes.length}` : `Map · ${visibleNodes.length}`}
        </span>
        <div className="canvas-minimap-actions">
          <button
            type="button"
            className="canvas-minimap-icon-btn"
            title={isChinese ? "适配全览 (⇧1)" : "Fit view (⇧1)"}
            aria-label={isChinese ? "适配全览" : "Fit view"}
            onClick={onFitView}
          >
            <Maximize2 size={12} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="canvas-minimap-icon-btn"
            title={isChinese ? "收起小地图" : "Hide minimap"}
            aria-label={isChinese ? "收起小地图" : "Hide minimap"}
            onClick={onCollapse}
          >
            <Minus size={12} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      <svg
        ref={svgRef}
        className="canvas-minimap-svg"
        viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          draggingRef.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          panToClientPoint(event.clientX, event.clientY);
        }}
        onPointerMove={(event) => {
          if (!draggingRef.current) return;
          panToClientPoint(event.clientX, event.clientY);
        }}
        onPointerUp={(event) => {
          draggingRef.current = false;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
      >
        {geometry.nodes.map((rect, index) => {
          const node = visibleNodes[index];
          if (!node) return null;
          const isGroup = node.type === "organizationGroup" || node.type === "imageGroup";
          const isLocked = Boolean(lockedIds?.has(node.id));
          return (
            <rect
              key={rect.id}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              rx={isGroup ? 3 : 2}
              fill={nodeMiniMapColor(node)}
              stroke={isGroup ? "var(--border-default, #d4d4d8)" : isLocked ? "#f59e0b" : "none"}
              strokeWidth={isGroup || isLocked ? 0.9 : 0}
              strokeDasharray={isGroup ? "2 2" : undefined}
            />
          );
        })}

        <rect
          ref={viewportRectRef}
          className="canvas-minimap-viewport"
          x={geometry.viewportRect.x}
          y={geometry.viewportRect.y}
          width={geometry.viewportRect.width}
          height={geometry.viewportRect.height}
          rx={3}
        />
      </svg>
    </aside>
  );
});

export const CanvasMiniMap = React.memo(function CanvasMiniMap({
  nodes,
  lockedIds,
  onFitView,
  controlledOpen,
  onOpenChange,
}: {
  nodes: readonly Node[];
  lockedIds?: ReadonlySet<string>;
  onFitView: () => void;
  controlledOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const locale = useCanvasLocale();
  const isChinese = locale !== "en";
  const [open, setOpen] = React.useState<boolean>(() => readInitialMiniMapOpen());
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : open;

  const toggleOpen = React.useCallback(
    (next: boolean) => {
      if (isControlled) {
        onOpenChange?.(next);
        return;
      }
      setOpen(next);
      try {
        window.localStorage?.setItem(MINIMAP_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
    },
    [isControlled, onOpenChange],
  );

  const handleCollapse = React.useCallback(() => toggleOpen(false), [toggleOpen]);

  React.useEffect(() => {
    if (isControlled) return;
    emitLoomCanvasEvent("loom:canvas-minimap-state", { open });
  }, [isControlled, open]);

  React.useEffect(() => {
    if (isControlled) return;
    return onLoomCanvasEvent("loom:canvas-toggle-minimap", () => {
      setOpen((prev) => {
        const next = !prev;
        try {
          window.localStorage?.setItem(MINIMAP_STORAGE_KEY, next ? "1" : "0");
        } catch {
          // Ignore storage errors
        }
        return next;
      });
    });
  }, [isControlled]);

  if (!isOpen) {
    return (
      <div
        className="canvas-minimap-dock is-collapsed nodrag nopan"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="canvas-minimap-toggle-pill"
          title={isChinese ? "展开小地图" : "Show minimap"}
          aria-label={isChinese ? "展开小地图" : "Show minimap"}
          onClick={() => toggleOpen(true)}
        >
          <MapIcon size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>{isChinese ? "小地图" : "Map"}</span>
        </button>
      </div>
    );
  }

  return (
    <CanvasMiniMapExpanded
      nodes={nodes}
      lockedIds={lockedIds}
      isChinese={isChinese}
      onFitView={onFitView}
      onCollapse={handleCollapse}
    />
  );
});
