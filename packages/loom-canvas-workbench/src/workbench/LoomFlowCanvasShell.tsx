import '@xyflow/react/dist/style.css';
import '../canvas-workbench.css';

import React from 'react';
import {
  applyEdgeChanges,
  applyNodeChanges,
  BaseEdge,
  type Connection,
  type Edge,
  type EdgeChange,
  EdgeLabelRenderer,
  type EdgeProps,
  type EdgeTypes,
  getBezierPath,
  Handle,
  type Node,
  type NodeChange,
  type NodeProps,
  type NodeTypes,
  type OnConnect,
  type OnEdgesChange,
  type OnNodeDrag,
  type OnNodesChange,
  PanOnScrollMode,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  useStoreApi,
  useUpdateNodeInternals,
} from '@xyflow/react';
import { AdaptiveCanvasBackground } from './AdaptiveCanvasBackground';
import { useCanvasLocale } from '../platform/canvas-locale';
import { CanvasMiniMap } from './CanvasMiniMap';
import {
  CANVAS_INPUT_SELECTOR,
  CANVAS_OVERLAY_SELECTOR,
  releaseCanvasInputFocus,
} from './canvas-interaction';

export type FlowNode<T extends Record<string, unknown> = Record<string, unknown>> = Node<T>;
export type FlowEdge<T extends Record<string, unknown> = Record<string, unknown>> = Edge<T>;
export type FlowNodeProps = NodeProps;
export type FlowEdgeProps = EdgeProps;
export type FlowConnection = Connection;
export type FlowNodeChange<T extends Node = Node> = NodeChange<T>;
export type FlowEdgeChange<T extends Edge = Edge> = EdgeChange<T>;

export { BaseEdge, EdgeLabelRenderer, getBezierPath, Handle, Position, useUpdateNodeInternals };

export interface LoomFlowCanvasApi {
  fitView: (options?: { padding?: number; minZoom?: number; maxZoom?: number; duration?: number }) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  setZoom: (zoom: number) => void;
  getZoom: () => number;
  focusNode: (nodeId: string) => void;
  getViewportCenterFlowPosition: () => { x: number; y: number };
}

export interface LoomFlowCanvasShellProps {
  nodes: FlowNode[];
  edges: FlowEdge[];
  nodeTypes: NodeTypes;
  edgeTypes?: EdgeTypes;
  interactionMode?: 'pointer' | 'hand';
  background?: 'dots' | 'grid' | 'none';
  showMiniMap?: boolean;
  onMiniMapOpenChange?: (open: boolean) => void;
  className?: string;
  apiRef?: React.RefObject<LoomFlowCanvasApi | null>;
  onNodesChange: OnNodesChange<FlowNode>;
  onEdgesChange: OnEdgesChange<FlowEdge>;
  onNodeDragStop?: OnNodeDrag<FlowNode>;
  onConnect: OnConnect;
  onPaneClick?: () => void;
  onNodeClick?: (event: React.MouseEvent, node: FlowNode) => void;
  onEdgeClick?: (event: React.MouseEvent, edge: FlowEdge) => void;
  onZoomChange?: (zoom: number) => void;
  onDeleteSelected?: (selected: { nodeIds: string[]; edgeIds: string[] }) => void;
  children?: React.ReactNode;
}

const PRO_OPTIONS = { hideAttribution: true } as const;

function canInnerScroll(start: Element | null, dx: number, dy: number): boolean {
  let cursor: Element | null = start;
  while (cursor && cursor instanceof HTMLElement) {
    if (cursor.classList.contains('react-flow')) return false;
    const style = window.getComputedStyle(cursor);
    const canScrollY =
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      cursor.scrollHeight > cursor.clientHeight + 1;
    if (canScrollY && Math.abs(dy) > Math.abs(dx)) {
      const atTop = cursor.scrollTop <= 0;
      const atBottom = cursor.scrollTop + cursor.clientHeight >= cursor.scrollHeight - 1;
      if ((dy < 0 && !atTop) || (dy > 0 && !atBottom)) return true;
    }
    const canScrollX =
      (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
      cursor.scrollWidth > cursor.clientWidth + 1;
    if (canScrollX && Math.abs(dx) > Math.abs(dy)) {
      const atLeft = cursor.scrollLeft <= 0;
      const atRight = cursor.scrollLeft + cursor.clientWidth >= cursor.scrollWidth - 1;
      if ((dx < 0 && !atLeft) || (dx > 0 && !atRight)) return true;
    }
    cursor = cursor.parentElement;
  }
  return false;
}

const FlowZoomObserver = React.memo(function FlowZoomObserver({
  onZoomChange,
}: {
  onZoomChange?: (zoom: number) => void;
}) {
  const storeApi = useStoreApi();
  const onZoomChangeRef = React.useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  React.useEffect(() => {
    let lastZoom = Number(storeApi.getState().transform[2].toFixed(2));
    onZoomChangeRef.current?.(lastZoom);
    let timer: number | null = null;
    const unsub = storeApi.subscribe((state) => {
      const nextZoom = Number(state.transform[2].toFixed(2));
      if (nextZoom === lastZoom) return;
      lastZoom = nextZoom;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        onZoomChangeRef.current?.(lastZoom);
      }, 80);
    });
    return () => {
      unsub();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [storeApi]);

  return null;
});

function LoomFlowCanvasInner({
  nodes,
  edges,
  nodeTypes,
  edgeTypes,
  interactionMode = 'pointer',
  background = 'dots',
  showMiniMap = false,
  onMiniMapOpenChange,
  className = '',
  apiRef,
  onNodesChange,
  onEdgesChange,
  onNodeDragStop,
  onConnect,
  onPaneClick,
  onNodeClick,
  onEdgeClick,
  onZoomChange,
  onDeleteSelected,
  children,
}: LoomFlowCanvasShellProps) {
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const {
    fitView,
    zoomIn,
    zoomOut,
    zoomTo,
    getZoom,
    getViewport,
    setViewport,
    screenToFlowPosition,
    setCenter,
  } = useReactFlow();
  const [spacePanning, setSpacePanning] = React.useState(false);

  // Preserve ReactFlow v12 internal `measured` dimensions and live `dragging` coordinates
  // across parent re-renders (e.g. zoom updates) so nodes never lose measured state or vanish.
  const [internalNodes, setInternalNodes] = React.useState<FlowNode[]>(nodes);
  const [internalEdges, setInternalEdges] = React.useState<FlowEdge[]>(edges);

  React.useEffect(() => {
    setInternalNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]));
      return nodes.map((incoming) => {
        const existing = prevById.get(incoming.id);
        if (!existing) return incoming;
        return {
          ...existing,
          ...incoming,
          position: existing.dragging ? existing.position : incoming.position,
          ...(existing.measured ? { measured: existing.measured } : {}),
          ...(typeof existing.dragging === 'boolean' ? { dragging: existing.dragging } : {}),
        };
      });
    });
  }, [nodes]);

  React.useEffect(() => {
    setInternalEdges(edges);
  }, [edges]);

  const handleInternalNodesChange: OnNodesChange<FlowNode> = React.useCallback(
    (changes) => {
      setInternalNodes((prev) => applyNodeChanges(changes, prev));
      onNodesChange(changes);
    },
    [onNodesChange],
  );

  const handleInternalEdgesChange: OnEdgesChange<FlowEdge> = React.useCallback(
    (changes) => {
      setInternalEdges((prev) => applyEdgeChanges(changes, prev));
      onEdgesChange(changes);
    },
    [onEdgesChange],
  );

  const isHandMode = interactionMode === 'hand' || spacePanning;

  React.useImperativeHandle(
    apiRef,
    () => ({
      fitView: (opts) => {
        void fitView({
          padding: opts?.padding ?? 0.16,
          minZoom: opts?.minZoom ?? 0.25,
          maxZoom: opts?.maxZoom ?? 1,
          duration: opts?.duration ?? 200,
        });
      },
      zoomIn: () => {
        void zoomIn({ duration: 120 });
      },
      zoomOut: () => {
        void zoomOut({ duration: 120 });
      },
      setZoom: (z) => {
        void zoomTo(Math.max(0.1, Math.min(2.5, z)), { duration: 120 });
      },
      getZoom: () => getZoom(),
      focusNode: (nodeId) => {
        const target = internalNodes.find((n) => n.id === nodeId);
        if (!target) return;
        const w = target.measured?.width ?? 320;
        const h = target.measured?.height ?? 240;
        void setCenter(target.position.x + w / 2, target.position.y + h / 2, {
          zoom: Math.max(0.75, getZoom()),
          duration: 240,
        });
      },
      getViewportCenterFlowPosition: () => {
        const rect = rootRef.current?.getBoundingClientRect();
        if (!rect) return { x: 320, y: 220 };
        return screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
      },
    }),
    [fitView, zoomIn, zoomOut, zoomTo, getZoom, internalNodes, setCenter, screenToFlowPosition],
  );

  // Shared keyboard contract: Spacebar temporary hand pan, Escape focus release, Backspace/Delete delete selection
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (event.key === 'Escape') {
        if (releaseCanvasInputFocus(event.target)) {
          event.preventDefault();
        }
        return;
      }
      if (target?.closest(CANVAS_INPUT_SELECTOR) || target?.closest(CANVAS_OVERLAY_SELECTOR)) {
        return;
      }
      if (event.code === 'Space' && !event.repeat) {
        event.preventDefault();
        setSpacePanning(true);
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && onDeleteSelected) {
        const nodeIds = internalNodes.filter((n) => n.selected).map((n) => n.id);
        const edgeIds = internalEdges.filter((e) => e.selected).map((e) => e.id);
        if (nodeIds.length > 0 || edgeIds.length > 0) {
          event.preventDefault();
          onDeleteSelected({ nodeIds, edgeIds });
        }
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        setSpacePanning(false);
      }
    };
    const onBlur = () => setSpacePanning(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [internalNodes, internalEdges, onDeleteSelected]);

  // Shared trackpad pan & Ctrl/Cmd cursor-centered pinch-zoom capture (aligned with XyFlowCanvas)
  React.useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let rafId: number | null = null;
    let pendingPanX = 0;
    let pendingPanY = 0;
    let pendingZoomStep = 0;
    let zoomClientX = 0;
    let zoomClientY = 0;

    const flushFrame = () => {
      rafId = null;
      const panX = pendingPanX;
      const panY = pendingPanY;
      const zoomStep = pendingZoomStep;
      pendingPanX = 0;
      pendingPanY = 0;
      pendingZoomStep = 0;
      if (panX === 0 && panY === 0 && zoomStep === 0) return;

      const current = getViewport();
      let nextViewport = { ...current };
      if (zoomStep !== 0) {
        const rect = root.getBoundingClientRect();
        const cursorX = zoomClientX - rect.left;
        const cursorY = zoomClientY - rect.top;
        const nextZoom = Math.max(0.1, Math.min(2.5, current.zoom * Math.exp(zoomStep)));
        if (nextZoom !== current.zoom) {
          const flowX = (cursorX - current.x) / current.zoom;
          const flowY = (cursorY - current.y) / current.zoom;
          nextViewport = {
            x: cursorX - flowX * nextZoom,
            y: cursorY - flowY * nextZoom,
            zoom: nextZoom,
          };
        }
      }
      if (panX !== 0 || panY !== 0) {
        nextViewport = {
          x: nextViewport.x - panX,
          y: nextViewport.y - panY,
          zoom: nextViewport.zoom,
        };
      }
      void setViewport(nextViewport);
    };

    const scheduleFrame = () => {
      if (rafId === null) rafId = window.requestAnimationFrame(flushFrame);
    };

    const handleWheel = (event: WheelEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? root.clientHeight
            : 1;
      const dx = event.deltaX * unit;
      const dy = event.deltaY * unit;

      if (target.closest(CANVAS_OVERLAY_SELECTOR)) {
        if (Math.abs(dx) > Math.abs(dy) && !canInnerScroll(target, dx, dy)) {
          event.preventDefault();
        }
        return;
      }

      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        const rate = event.ctrlKey ? 0.01 : 0.0025;
        const step = Math.max(-0.25, Math.min(0.25, -dy * rate));
        if (!Number.isFinite(step) || step === 0) return;
        pendingZoomStep += step;
        zoomClientX = event.clientX;
        zoomClientY = event.clientY;
        scheduleFrame();
        return;
      }

      if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return;
      if (canInnerScroll(target, dx, dy)) return;

      event.preventDefault();
      event.stopPropagation();
      pendingPanX += dx;
      pendingPanY += dy;
      scheduleFrame();
    };

    root.addEventListener('wheel', handleWheel, { capture: true, passive: false });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      root.removeEventListener('wheel', handleWheel, { capture: true });
    };
  }, [getViewport, setViewport]);

  const canvasLocale = useCanvasLocale();
  return (
    <div className={`canvas-workbench relative h-full w-full ${className}`} data-locale={canvasLocale}>
      <div
        ref={rootRef}
        className={`flow-canvas xy-flow-host mode-${isHandMode ? 'hand' : 'pointer'}${spacePanning ? ' is-space-panning' : ''} relative h-full w-full`}
      >
        <ReactFlow
          nodes={internalNodes}
          edges={internalEdges}
          nodeTypes={nodeTypes}
          {...(edgeTypes ? { edgeTypes } : {})}
          onNodesChange={handleInternalNodesChange}
          onNodeDragStop={onNodeDragStop}
          onEdgesChange={handleInternalEdgesChange}
          onConnect={onConnect}
          onPaneClick={onPaneClick}
          onNodeClick={onNodeClick}
          onEdgeClick={onEdgeClick}
          nodesDraggable={!isHandMode}
          nodesConnectable={!isHandMode}
          elementsSelectable
          deleteKeyCode={null}
          selectNodesOnDrag={false}
          selectionOnDrag={!isHandMode}
          selectionMode={SelectionMode.Partial}
          panOnDrag={isHandMode ? [0, 1] : [1]}
          panActivationKeyCode={null}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          panOnScroll={false}
          panOnScrollMode={PanOnScrollMode.Free}
          preventScrolling={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomActivationKeyCode={null}
          zoomOnDoubleClick={false}
          minZoom={0.1}
          maxZoom={2.5}
          proOptions={PRO_OPTIONS}
        >
          {background !== 'none' && <AdaptiveCanvasBackground pattern={background} />}
          {onZoomChange && <FlowZoomObserver onZoomChange={onZoomChange} />}
          {showMiniMap && (
            <CanvasMiniMap
              nodes={internalNodes}
              controlledOpen={true}
              onOpenChange={onMiniMapOpenChange}
              onFitView={() => {
                void fitView({ padding: 0.16, minZoom: 0.25, maxZoom: 1, duration: 220 });
              }}
            />
          )}
        </ReactFlow>
        {children}
      </div>
    </div>
  );
}

/** Shared infinite canvas shell built on the main canvas `@xyflow/react` interaction stack. */
export function LoomFlowCanvasShell(props: LoomFlowCanvasShellProps) {
  return (
    <ReactFlowProvider>
      <LoomFlowCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
