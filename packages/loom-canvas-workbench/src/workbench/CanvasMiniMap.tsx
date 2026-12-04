'use client';

import React from 'react';
import { useReactFlow, useStore, type Node } from '@xyflow/react';
import { useCanvasLocale } from '../platform/canvas-locale';
import {
  computeMiniMapGeometry,
  miniMapPointToViewport,
  type CanvasNodeBox,
} from './canvas-power-ops';
import type { BasicCanvasNodeData } from './BasicCanvasNode';

const MINIMAP_STORAGE_KEY = 'loom:canvas-minimap-open';
const MAP_WIDTH = 196;
const MAP_HEIGHT = 128;

function readInitialMiniMapOpen(): boolean {
  try {
    const raw = window.localStorage?.getItem(MINIMAP_STORAGE_KEY);
    if (raw === '0') return false;
    if (raw === '1') return true;
  } catch {
    // Ignore storage errors
  }
  return false;
}

function nodeMiniMapColor(node: Node): string {
  if (node.selected) return 'var(--minimap-node-selected, #18181b)';
  if (node.type === 'imageAsset' || node.type === 'workbenchCard') {
    return 'var(--minimap-node-media, #94a3b8)';
  }
  if (node.type === 'organizationGroup' || node.type === 'imageGroup' || node.type === 'workflowRunGroup') {
    return 'var(--minimap-node-group, rgba(148, 163, 184, 0.28))';
  }
  if (node.type === 'basicCanvas') {
    const kind = (node.data as BasicCanvasNodeData | undefined)?.node?.kind;
    if (kind === 'video' || kind === 'clip') return 'var(--minimap-node-video, #7c8aa5)';
    if (kind === 'page' || kind === 'browser' || kind === 'design-system') return 'var(--minimap-node-page, #8b9ab0)';
    if (kind === 'sketch') return 'var(--minimap-node-sketch, #9aa5b1)';
    if (kind === 'storyboard') return 'var(--minimap-node-storyboard, #71717a)';
  }
  return 'var(--minimap-node-default, #cbd5e1)';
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
  const width = node.measured?.width ?? (typeof node.width === 'number' ? node.width : undefined) ?? (typeof node.style?.width === 'number' ? node.style.width : 320);
  const height = node.measured?.height ?? (typeof node.height === 'number' ? node.height : undefined) ?? (typeof node.style?.height === 'number' ? node.style.height : 220);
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
  const transform = useStore(state => state.transform);
  const flowWidth = useStore(state => state.width);
  const flowHeight = useStore(state => state.height);
  const svgRef = React.useRef<SVGSVGElement | null>(null);
  const draggingRef = React.useRef(false);

  const visibleNodes = React.useMemo(
    () => nodes.filter(node => !node.hidden && node.type !== 'promptCard'),
    [nodes],
  );

  const nodeById = React.useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);

  const boxes = React.useMemo(
    () => visibleNodes.map(node => resolveWorldBox(node, nodeById)),
    [nodeById, visibleNodes],
  );

  const viewport = React.useMemo(
    () => ({
      x: transform[0],
      y: transform[1],
      zoom: transform[2],
      width: flowWidth || 1200,
      height: flowHeight || 800,
    }),
    [flowHeight, flowWidth, transform],
  );

  const geometry = React.useMemo(
    () => computeMiniMapGeometry(boxes, viewport, MAP_WIDTH, MAP_HEIGHT, 10),
    [boxes, viewport],
  );

  const panToClientPoint = React.useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const mapX = ((clientX - rect.left) / rect.width) * MAP_WIDTH;
      const mapY = ((clientY - rect.top) / rect.height) * MAP_HEIGHT;
      const next = miniMapPointToViewport(mapX, mapY, geometry, viewport);
      void setViewport(next);
    },
    [geometry, setViewport, viewport],
  );

  return (
    <aside
      className="canvas-minimap-dock nodrag nopan"
      aria-label={isChinese ? '画布小地图' : 'Canvas minimap'}
      onPointerDown={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
    >
      <div className="canvas-minimap-head">
        <span className="canvas-minimap-title">
          {isChinese ? `小地图 · ${visibleNodes.length}` : `Map · ${visibleNodes.length}`}
        </span>
        <div className="canvas-minimap-actions">
          <button
            type="button"
            className="canvas-minimap-icon-btn"
            title={isChinese ? '适配全览 (⇧1)' : 'Fit view (⇧1)'}
            aria-label={isChinese ? '适配全览' : 'Fit view'}
            onClick={onFitView}
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path d="M2.5 5.5V3a.5.5 0 0 1 .5-.5h2.5M10.5 2.5H13a.5.5 0 0 1 .5.5v2.5M13.5 10.5V13a.5.5 0 0 1-.5.5h-2.5M5.5 13.5H3a.5.5 0 0 1-.5-.5v-2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            className="canvas-minimap-icon-btn"
            title={isChinese ? '收起小地图' : 'Hide minimap'}
            aria-label={isChinese ? '收起小地图' : 'Hide minimap'}
            onClick={onCollapse}
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path d="M4 8h8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      <svg
        ref={svgRef}
        className="canvas-minimap-svg"
        viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
        onPointerDown={event => {
          event.preventDefault();
          event.stopPropagation();
          draggingRef.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          panToClientPoint(event.clientX, event.clientY);
        }}
        onPointerMove={event => {
          if (!draggingRef.current) return;
          panToClientPoint(event.clientX, event.clientY);
        }}
        onPointerUp={event => {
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
          const isGroup = node.type === 'organizationGroup' || node.type === 'imageGroup' || node.type === 'workflowRunGroup';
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
              stroke={isGroup ? 'var(--border-default, #d4d4d8)' : isLocked ? '#f59e0b' : 'none'}
              strokeWidth={isGroup || isLocked ? 0.9 : 0}
              strokeDasharray={isGroup ? '2 2' : undefined}
            />
          );
        })}

        <rect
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
  const isChinese = locale !== 'en';
  const [open, setOpen] = React.useState<boolean>(() => readInitialMiniMapOpen());
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : open;

  const toggleOpen = React.useCallback((next: boolean) => {
    if (isControlled) {
      onOpenChange?.(next);
      return;
    }
    setOpen(next);
    try {
      window.localStorage?.setItem(MINIMAP_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, [isControlled, onOpenChange]);

  const handleCollapse = React.useCallback(() => toggleOpen(false), [toggleOpen]);

  React.useEffect(() => {
    if (isControlled) return;
    window.dispatchEvent(new CustomEvent('loom:canvas-minimap-state', { detail: { open } }));
  }, [isControlled, open]);

  React.useEffect(() => {
    if (isControlled) return;
    const onToggle = () => {
      setOpen(prev => {
        const next = !prev;
        try {
          window.localStorage?.setItem(MINIMAP_STORAGE_KEY, next ? '1' : '0');
        } catch {
          // Ignore storage errors
        }
        return next;
      });
    };
    window.addEventListener('loom:canvas-toggle-minimap', onToggle);
    return () => window.removeEventListener('loom:canvas-toggle-minimap', onToggle);
  }, [isControlled]);

  if (!isOpen) {
    return (
      <div className="canvas-minimap-dock is-collapsed nodrag nopan" onPointerDown={event => event.stopPropagation()}>
        <button
          type="button"
          className="canvas-minimap-toggle-pill"
          title={isChinese ? '展开小地图' : 'Show minimap'}
          aria-label={isChinese ? '展开小地图' : 'Show minimap'}
          onClick={() => toggleOpen(true)}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="2" y="2.5" width="12" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <rect x="4.2" y="4.8" width="3.6" height="2.8" rx="0.7" fill="currentColor" opacity="0.65" />
            <rect x="8.8" y="8.2" width="3.2" height="2.8" rx="0.7" fill="currentColor" opacity="0.45" />
          </svg>
          <span>{isChinese ? '小地图' : 'Map'}</span>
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
