"use client";

import React from "react";
import {
  type LoomCanvasCollabPeer,
  onLoomCanvasEvent,
} from "../platform/canvas-event-bus";
import { useCanvasLocale } from "../platform/canvas-locale";

const BADGE_CLASS = "loom-collab-card-badge";
const RING_CLASS = "loom-collab-card-ring";
const OCCUPIED_CLASS = "is-collab-occupied";

function syncRingGeometry(nodeEl: HTMLElement, ring: HTMLDivElement): void {
  const frame = nodeEl.querySelector<HTMLElement>(
    ":scope > .minimax-image-generator > .minimax-image-frame",
  );
  if (frame && frame.offsetHeight > 0) {
    ring.style.top = `${frame.offsetTop - 3}px`;
    ring.style.height = `${frame.offsetHeight + 6}px`;
    ring.style.bottom = "auto";
  } else {
    ring.style.removeProperty("top");
    ring.style.removeProperty("height");
    ring.style.removeProperty("bottom");
  }
}

function peerBadgeLabel(
  occupants: readonly { name: string; editing: boolean }[],
  isChinese: boolean,
): string {
  const first = occupants[0]!;
  const suffix = first.editing
    ? isChinese
      ? " 正在编辑"
      : " editing"
    : "";
  if (occupants.length === 1) return `${first.name}${suffix}`;
  return `${first.name} +${occupants.length - 1}${suffix}`;
}

/**
 * Pure imperative DOM occupancy layer for remote collaborators (L1).
 * Subscribes directly to `loom:canvas-collab-presence` so peer selection/edit
 * transitions trigger ZERO React re-renders across `XyFlowCanvas` or card nodes.
 */
export const CanvasCollabCardBadges = React.memo(function CanvasCollabCardBadges({
  rootRef,
}: {
  rootRef: React.RefObject<HTMLDivElement | null>;
}) {
  const isChinese = useCanvasLocale() !== "en";
  const isChineseRef = React.useRef(isChinese);
  isChineseRef.current = isChinese;

  React.useEffect(() => {
    const decorated = new Map<
      string,
      { el: HTMLElement; ring: HTMLDivElement; badge: HTMLDivElement; observer: ResizeObserver | null }
    >();

    const clearNode = (nodeId: string) => {
      const entry = decorated.get(nodeId);
      if (!entry) return;
      entry.observer?.disconnect();
      entry.el.classList.remove(OCCUPIED_CLASS);
      entry.el.style.removeProperty("--loom-collab-color");
      entry.ring.remove();
      entry.badge.remove();
      decorated.delete(nodeId);
    };

    const clearAll = () => {
      for (const nodeId of [...decorated.keys()]) clearNode(nodeId);
    };

    const applyPeers = (peers: readonly LoomCanvasCollabPeer[]) => {
      const root = rootRef.current;
      if (!root || peers.length === 0) {
        clearAll();
        return;
      }

      const byNode = new Map<
        string,
        Array<{ name: string; color: string; editing: boolean }>
      >();

      for (const peer of peers) {
        const ids = new Set<string>(peer.selectedNodeIds);
        if (peer.editingNodeId) ids.add(peer.editingNodeId);
        for (const nodeId of ids) {
          let occupants = byNode.get(nodeId);
          if (!occupants) {
            occupants = [];
            byNode.set(nodeId, occupants);
          }
          occupants.push({
            name: peer.name,
            color: peer.color,
            editing: peer.editingNodeId === nodeId,
          });
        }
      }

      // Clear stale decorations first
      for (const nodeId of [...decorated.keys()]) {
        if (!byNode.has(nodeId)) clearNode(nodeId);
      }

      // Apply or update active decorations
      for (const [nodeId, occupants] of byNode) {
        // Prefer editing peer's color & name first
        occupants.sort((a, b) => Number(b.editing) - Number(a.editing));
        const leadColor = occupants[0]!.color;
        const nodeEl = root.querySelector<HTMLElement>(
          `.react-flow__node[data-id="${CSS.escape(nodeId)}"]`,
        );
        if (!nodeEl) {
          clearNode(nodeId);
          continue;
        }
        const label = peerBadgeLabel(occupants, isChineseRef.current);
        let entry = decorated.get(nodeId);
        if (entry && entry.el !== nodeEl) {
          clearNode(nodeId);
          entry = undefined;
        }
        if (!entry) {
          const ring = document.createElement("div");
          ring.className = RING_CLASS;
          ring.setAttribute("aria-hidden", "true");
          syncRingGeometry(nodeEl, ring);
          let observer: ResizeObserver | null = null;
          if (typeof ResizeObserver !== "undefined") {
            const frame = nodeEl.querySelector<HTMLElement>(
              ":scope > .minimax-image-generator > .minimax-image-frame",
            );
            if (frame) {
              observer = new ResizeObserver(() => syncRingGeometry(nodeEl, ring));
              observer.observe(frame);
            }
          }
          const badge = document.createElement("div");
          badge.className = BADGE_CLASS;
          badge.setAttribute("data-testid", "loom-collab-card-badge");
          const dot = document.createElement("span");
          dot.className = "loom-collab-card-badge-dot";
          const text = document.createElement("span");
          text.textContent = label;
          badge.append(dot, text);
          nodeEl.append(ring, badge);
          nodeEl.classList.add(OCCUPIED_CLASS);
          nodeEl.style.setProperty("--loom-collab-color", leadColor);
          decorated.set(nodeId, { el: nodeEl, ring, badge, observer });
        } else {
          syncRingGeometry(nodeEl, entry.ring);
          nodeEl.style.setProperty("--loom-collab-color", leadColor);
          const textNode = entry.badge.lastElementChild;
          if (textNode && textNode.textContent !== label) {
            textNode.textContent = label;
          }
        }
      }
    };

    const off = onLoomCanvasEvent("loom:canvas-collab-presence", (detail) => {
      applyPeers(Array.isArray(detail?.peers) ? detail.peers : []);
    });

    return () => {
      off();
      clearAll();
    };
  }, [rootRef]);

  return null;
});
