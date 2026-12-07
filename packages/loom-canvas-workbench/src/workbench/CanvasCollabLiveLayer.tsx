"use client";

import { useReactFlow, useStoreApi, ViewportPortal } from "@xyflow/react";
import React from "react";
import {
  emitLoomCanvasEvent,
  type LoomCanvasCollabRemoteCursorDetail,
  type LoomCanvasCollabRemoteDragDetail,
  onLoomCanvasEvent,
} from "../platform/canvas-event-bus";

const CURSOR_IDLE_FADE_MS = 8_000;
const REMOTE_DRAG_STALE_MS = 4_000;
const REMOTE_DRAG_RECONCILE_GRACE_MS = 1_500;

interface CursorEntry {
  el: HTMLDivElement;
  labelEl: HTMLSpanElement;
  x: number;
  y: number;
  idleTimer: number | null;
}

interface RemoteDragNodeEntry {
  el: HTMLElement;
  originalTransform: string;
  lastTransform: string;
}

interface RemoteDragPeerState {
  nodes: Map<string, RemoteDragNodeEntry>;
  staleTimer: number | null;
  reconcileTimer: number | null;
}

function clampCursorInverseScale(zoom: number): string {
  if (!Number.isFinite(zoom) || zoom <= 0) return "1";
  const inv = Math.min(2.4, Math.max(0.45, 1 / zoom));
  return String(Math.round(inv * 1000) / 1000);
}

function buildCursorElement(color: string, name: string): {
  el: HTMLDivElement;
  labelEl: HTMLSpanElement;
} {
  const el = document.createElement("div");
  el.className = "loom-collab-cursor";
  el.setAttribute("data-testid", "loom-collab-cursor");
  el.style.setProperty("--loom-collab-color", color);

  const inner = document.createElement("div");
  inner.className = "loom-collab-cursor-inner";

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "loom-collab-cursor-arrow");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");

  const path = document.createElementNS(svgNS, "path");
  path.setAttribute("d", "M2.4 1.8L15.2 7.5L9.5 9.6L7.2 15.3L2.4 1.8Z");
  path.setAttribute("fill", "var(--loom-collab-color, #4f46e5)");
  path.setAttribute("stroke", "#ffffff");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);

  const labelEl = document.createElement("span");
  labelEl.className = "loom-collab-cursor-label";
  labelEl.textContent = name || "协作者";

  inner.append(svg, labelEl);
  el.append(inner);
  return { el, labelEl };
}

/**
 * Pure imperative L2 collaboration overlay mounted inside `<ReactFlow>`:
 * - Renders remote collaborator cursors inside `<ViewportPortal>` at exact canvas world
 *   coordinates with inverse-zoom screen-constant sizing and GPU-composited smoothing.
 * - Applies smooth GPU `translate()` overrides while remote peers drag cards so teammates
 *   watch cards glide in real time, then hands off seamlessly to the committed L1 revision.
 * - Emits local pointer coordinates ONLY while at least one remote peer is online (zero
 *   `pointermove` listeners, zero DOM nodes, zero React re-renders when working solo).
 */
export const CanvasCollabLiveLayer = React.memo(function CanvasCollabLiveLayer({
  rootRef,
}: {
  rootRef: React.RefObject<HTMLDivElement | null>;
}) {
  const { screenToFlowPosition, setCenter } = useReactFlow();
  const storeApi = useStoreApi();
  const cursorLayerRef = React.useRef<HTMLDivElement | null>(null);
  const screenToFlowRef = React.useRef(screenToFlowPosition);
  screenToFlowRef.current = screenToFlowPosition;
  const setCenterRef = React.useRef(setCenter);
  setCenterRef.current = setCenter;

  // Keep cursor arrows crisp & screen-constant across canvas zoom without React re-renders.
  React.useEffect(() => {
    const applyZoom = (zoom: number) => {
      const layer = cursorLayerRef.current;
      if (!layer) return;
      layer.style.setProperty("--loom-collab-cursor-inv-scale", clampCursorInverseScale(zoom));
    };
    applyZoom(storeApi.getState().transform[2]);
    let lastZoom = storeApi.getState().transform[2];
    return storeApi.subscribe((state) => {
      const nextZoom = state.transform[2];
      if (nextZoom === lastZoom) return;
      lastZoom = nextZoom;
      applyZoom(nextZoom);
    });
  }, [storeApi]);

  React.useEffect(() => {
    const cursors = new Map<string, CursorEntry>();
    const remoteDrags = new Map<string, RemoteDragPeerState>();
    let pointerListenersAttached = false;
    let lastEmittedX = Number.NaN;
    let lastEmittedY = Number.NaN;

    const removeCursor = (clientId: string) => {
      const entry = cursors.get(clientId);
      if (!entry) return;
      if (entry.idleTimer !== null) window.clearTimeout(entry.idleTimer);
      entry.el.remove();
      cursors.delete(clientId);
    };

    const finishRemoteDrag = (clientId: string, restoreOriginal: boolean) => {
      const state = remoteDrags.get(clientId);
      if (!state) return;
      if (state.staleTimer !== null) {
        window.clearTimeout(state.staleTimer);
        state.staleTimer = null;
      }
      if (state.reconcileTimer !== null) {
        window.clearTimeout(state.reconcileTimer);
        state.reconcileTimer = null;
      }
      for (const nodeEntry of state.nodes.values()) {
        nodeEntry.el.classList.remove("is-collab-remote-dragging");
        if (restoreOriginal && nodeEntry.el.style.transform === nodeEntry.lastTransform) {
          nodeEntry.el.style.transform = nodeEntry.originalTransform;
        }
      }
      remoteDrags.delete(clientId);
    };

    const endRemoteDragGracefully = (clientId: string) => {
      const state = remoteDrags.get(clientId);
      if (!state) return;
      if (state.staleTimer !== null) {
        window.clearTimeout(state.staleTimer);
        state.staleTimer = null;
      }
      // Remove drag styling immediately, but hold final position briefly until L1 revision
      // reconciles React Flow state so there is zero snap-back flicker.
      for (const nodeEntry of state.nodes.values()) {
        nodeEntry.el.classList.remove("is-collab-remote-dragging");
      }
      if (state.reconcileTimer !== null) {
        window.clearTimeout(state.reconcileTimer);
      }
      state.reconcileTimer = window.setTimeout(() => {
        finishRemoteDrag(clientId, true);
      }, REMOTE_DRAG_RECONCILE_GRACE_MS);
    };

    const handlePointerMove = (event: PointerEvent) => {
      const flow = screenToFlowRef.current({ x: event.clientX, y: event.clientY });
      if (!Number.isFinite(flow.x) || !Number.isFinite(flow.y)) return;
      if (
        Number.isFinite(lastEmittedX) &&
        Math.abs(flow.x - lastEmittedX) < 1 &&
        Math.abs(flow.y - lastEmittedY) < 1
      ) {
        return;
      }
      lastEmittedX = flow.x;
      lastEmittedY = flow.y;
      emitLoomCanvasEvent("loom:canvas-collab-local-cursor", {
        x: flow.x,
        y: flow.y,
        visible: true,
      });
    };

    const handlePointerLeave = () => {
      lastEmittedX = Number.NaN;
      lastEmittedY = Number.NaN;
      emitLoomCanvasEvent("loom:canvas-collab-local-cursor", {
        x: 0,
        y: 0,
        visible: false,
      });
    };

    const syncPointerListeners = (shouldListen: boolean) => {
      const root = rootRef.current;
      if (!root) return;
      if (shouldListen && !pointerListenersAttached) {
        root.addEventListener("pointermove", handlePointerMove, { passive: true });
        root.addEventListener("pointerleave", handlePointerLeave, { passive: true });
        pointerListenersAttached = true;
      } else if (!shouldListen && pointerListenersAttached) {
        root.removeEventListener("pointermove", handlePointerMove);
        root.removeEventListener("pointerleave", handlePointerLeave);
        pointerListenersAttached = false;
        lastEmittedX = Number.NaN;
        lastEmittedY = Number.NaN;
      }
    };

    const applyRemoteCursor = (detail: LoomCanvasCollabRemoteCursorDetail) => {
      const layer = cursorLayerRef.current;
      if (!layer || !detail.clientId) return;

      if (!detail.visible) {
        const existing = cursors.get(detail.clientId);
        if (existing) {
          existing.el.classList.add("is-hidden");
        }
        return;
      }

      let entry = cursors.get(detail.clientId);
      if (!entry) {
        const built = buildCursorElement(detail.color, detail.name);
        built.el.style.transform = `translate3d(${detail.x}px, ${detail.y}px, 0)`;
        layer.append(built.el);
        entry = {
          el: built.el,
          labelEl: built.labelEl,
          x: detail.x,
          y: detail.y,
          idleTimer: null,
        };
        cursors.set(detail.clientId, entry);
      } else {
        entry.x = detail.x;
        entry.y = detail.y;
        entry.el.style.setProperty("--loom-collab-color", detail.color);
        if (detail.name && entry.labelEl.textContent !== detail.name) {
          entry.labelEl.textContent = detail.name;
        }
        entry.el.style.transform = `translate3d(${detail.x}px, ${detail.y}px, 0)`;
      }
      entry.el.classList.remove("is-hidden");

      if (entry.idleTimer !== null) window.clearTimeout(entry.idleTimer);
      entry.idleTimer = window.setTimeout(() => {
        const current = cursors.get(detail.clientId);
        if (current) {
          current.el.classList.add("is-hidden");
          current.idleTimer = null;
        }
      }, CURSOR_IDLE_FADE_MS);
    };

    const applyRemoteDrag = (detail: LoomCanvasCollabRemoteDragDetail) => {
      const root = rootRef.current;
      if (!root || !detail.clientId) return;

      if (!detail.active || detail.nodes.length === 0) {
        endRemoteDragGracefully(detail.clientId);
        return;
      }

      let state = remoteDrags.get(detail.clientId);
      if (!state) {
        state = { nodes: new Map(), staleTimer: null, reconcileTimer: null };
        remoteDrags.set(detail.clientId, state);
      } else if (state.reconcileTimer !== null) {
        window.clearTimeout(state.reconcileTimer);
        state.reconcileTimer = null;
      }

      const activeIds = new Set<string>();
      for (const pos of detail.nodes) {
        if (!pos.id || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) continue;
        activeIds.add(pos.id);
        const nodeEl = root.querySelector<HTMLElement>(
          `.react-flow__node[data-id="${CSS.escape(pos.id)}"]`,
        );
        if (!nodeEl) continue;
        if (nodeEl.classList.contains("dragging")) {
          // Local drag always takes precedence — strip any pending remote transition immediately.
          nodeEl.classList.remove("is-collab-remote-dragging");
          state.nodes.delete(pos.id);
          continue;
        }
        let nodeEntry = state.nodes.get(pos.id);
        if (!nodeEntry || nodeEntry.el !== nodeEl) {
          nodeEntry = {
            el: nodeEl,
            originalTransform: nodeEl.style.transform,
            lastTransform: nodeEl.style.transform,
          };
          state.nodes.set(pos.id, nodeEntry);
        }
        const nextTransform = `translate(${pos.x}px, ${pos.y}px)`;
        nodeEntry.lastTransform = nextTransform;
        nodeEl.style.setProperty("--loom-collab-color", detail.color);
        nodeEl.classList.add("is-collab-remote-dragging");
        nodeEl.style.transform = nextTransform;
      }

      for (const [nodeId, nodeEntry] of state.nodes) {
        if (activeIds.has(nodeId)) continue;
        nodeEntry.el.classList.remove("is-collab-remote-dragging");
        state.nodes.delete(nodeId);
      }

      if (state.staleTimer !== null) window.clearTimeout(state.staleTimer);
      state.staleTimer = window.setTimeout(() => {
        finishRemoteDrag(detail.clientId, true);
      }, REMOTE_DRAG_STALE_MS);
    };

    const offPresence = onLoomCanvasEvent("loom:canvas-collab-presence", (detail) => {
      const peers = Array.isArray(detail?.peers) ? detail.peers : [];
      syncPointerListeners(peers.length > 0);
      const activeIds = new Set(peers.map((p) => p.clientId));
      for (const clientId of [...cursors.keys()]) {
        if (!activeIds.has(clientId)) removeCursor(clientId);
      }
      for (const clientId of [...remoteDrags.keys()]) {
        if (!activeIds.has(clientId)) finishRemoteDrag(clientId, true);
      }
    });

    const offCursor = onLoomCanvasEvent("loom:canvas-collab-remote-cursor", (detail) => {
      if (!detail) return;
      applyRemoteCursor(detail);
    });

    const offDrag = onLoomCanvasEvent("loom:canvas-collab-remote-drag", (detail) => {
      if (!detail) return;
      applyRemoteDrag(detail);
    });

    const offFocusPeer = onLoomCanvasEvent("loom:canvas-collab-focus-peer", (detail) => {
      if (!detail?.clientId) return;
      const entry = cursors.get(detail.clientId);
      if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.y)) return;
      const currentZoom = storeApi.getState().transform[2] || 1;
      void setCenterRef.current(entry.x, entry.y, {
        zoom: Math.max(currentZoom, 0.75),
        duration: 360,
      });
    });

    const offRefresh = onLoomCanvasEvent("loom:canvas-refresh-now", () => {
      // An authoritative L1 revision has arrived; cancel pending reconcile rollbacks
      // so React Flow keeps the newly committed position even if it equals lastTransform.
      for (const [clientId, state] of [...remoteDrags]) {
        if (state.reconcileTimer !== null) {
          finishRemoteDrag(clientId, false);
        }
      }
    });

    return () => {
      offPresence();
      offCursor();
      offDrag();
      offFocusPeer();
      offRefresh();
      syncPointerListeners(false);
      for (const clientId of [...cursors.keys()]) removeCursor(clientId);
      for (const clientId of [...remoteDrags.keys()]) finishRemoteDrag(clientId, true);
    };
  }, [rootRef]);

  return (
    <ViewportPortal>
      <div ref={cursorLayerRef} className="loom-collab-cursors-layer" aria-hidden="true" />
    </ViewportPortal>
  );
});
