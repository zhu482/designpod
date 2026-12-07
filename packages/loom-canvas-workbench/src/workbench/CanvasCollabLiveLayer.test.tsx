// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  emitLoomCanvasEvent,
  onLoomCanvasEvent,
} from "../platform/canvas-event-bus";

const mockTransform = [0, 0, 0.5] as [number, number, number];
const mockListeners = new Set<(state: { transform: [number, number, number] }) => void>();
const mockSetCenter = vi.fn();

vi.mock("@xyflow/react", () => ({
  ViewportPortal: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="viewport-portal">{children}</div>
  ),
  useReactFlow: () => ({
    screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x: x * 2, y: y * 2 }),
    setCenter: mockSetCenter,
  }),
  useStoreApi: () => ({
    getState: () => ({ transform: mockTransform }),
    subscribe: (listener: (state: { transform: [number, number, number] }) => void) => {
      mockListeners.add(listener);
      return () => mockListeners.delete(listener);
    },
  }),
}));

import { CanvasCollabLiveLayer } from "./CanvasCollabLiveLayer";

describe("CanvasCollabLiveLayer", () => {
    afterEach(() => {
    vi.useRealTimers();
    mockListeners.clear();
    mockSetCenter.mockClear();
    document.body.innerHTML = "";
  });

  it("renders remote cursors with inverse-zoom scale, applies live remote drag, and stays zero-overhead when solo", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();

    const localCursors: Array<{ x: number; y: number; visible: boolean }> = [];
    const offLocal = onLoomCanvasEvent("loom:canvas-collab-local-cursor", (detail) => {
      localCursors.push(detail);
    });

    function Harness() {
      const rootRef = React.useRef<HTMLDivElement | null>(null);
      return (
        <div ref={rootRef} className="canvas-workbench">
          <div
            className="react-flow__node"
            data-id="card-1"
            style={{ transform: "translate(100px, 200px)" }}
          />
          <CanvasCollabLiveLayer rootRef={rootRef} />
        </div>
      );
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const reactRoot = createRoot(host);
    act(() => {
      reactRoot.render(<Harness />);
    });

    const root = host.firstElementChild as HTMLDivElement;
    const node1 = root.querySelector<HTMLElement>('[data-id="card-1"]')!;
    const layer = root.querySelector<HTMLElement>(".loom-collab-cursors-layer")!;

    // Inverse zoom scale applied for zoom = 0.5 => inv = 2
    expect(layer.style.getPropertyValue("--loom-collab-cursor-inv-scale")).toBe("2");

    // Solo mode: pointermove emits ZERO local cursor events
    act(() => {
      root.dispatchEvent(new MouseEvent("pointermove", { clientX: 50, clientY: 60 }));
    });
    expect(localCursors).toHaveLength(0);

    // Peer joins -> pointermove starts emitting world-space coordinates
    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-presence", {
        peers: [
          {
            clientId: "peer-a",
            userId: "u-a",
            name: "Alice",
            color: "#4F46E5",
            selectedNodeIds: [],
            editingNodeId: null,
          },
        ],
      });
    });

    act(() => {
      root.dispatchEvent(new MouseEvent("pointermove", { clientX: 50, clientY: 60 }));
    });
    expect(localCursors).toEqual([{ x: 100, y: 120, visible: true }]);

    // Remote cursor renders & moves smoothly
    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-remote-cursor", {
        clientId: "peer-a",
        name: "Alice",
        color: "#4F46E5",
        x: 320,
        y: 440,
        visible: true,
        at: Date.now(),
      });
    });
    const cursorEl = layer.querySelector<HTMLElement>('[data-testid="loom-collab-cursor"]');
    expect(cursorEl).not.toBeNull();
    expect(cursorEl?.style.transform).toBe("translate3d(320px, 440px, 0)");
    expect(cursorEl?.textContent).toBe("Alice");

    // Clicking peer avatar focuses viewport on peer's live cursor position
    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-focus-peer", { clientId: "peer-a" });
    });
    expect(mockSetCenter).toHaveBeenCalledWith(320, 440, { zoom: 0.75, duration: 360 });

    // Remote drag updates card transform smoothly
    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-remote-drag", {
        clientId: "peer-a",
        name: "Alice",
        color: "#4F46E5",
        active: true,
        nodes: [{ id: "card-1", x: 520, y: 610 }],
        at: Date.now(),
      });
    });
    expect(node1.classList.contains("is-collab-remote-dragging")).toBe(true);
    expect(node1.style.transform).toBe("translate(520px, 610px)");

    // Local drag immediately preempts and strips remote drag transition class
    node1.classList.add("dragging");
    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-remote-drag", {
        clientId: "peer-a",
        name: "Alice",
        color: "#4F46E5",
        active: true,
        nodes: [{ id: "card-1", x: 999, y: 999 }],
        at: Date.now(),
      });
    });
    expect(node1.classList.contains("is-collab-remote-dragging")).toBe(false);
    expect(node1.style.transform).toBe("translate(520px, 610px)");
    node1.classList.remove("dragging");

    // Resume remote drag then end gracefully
    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-remote-drag", {
        clientId: "peer-a",
        name: "Alice",
        color: "#4F46E5",
        active: true,
        nodes: [{ id: "card-1", x: 520, y: 610 }],
        at: Date.now(),
      });
    });

    // End drag removes drag class immediately without snap-back flicker
    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-remote-drag", {
        clientId: "peer-a",
        name: "Alice",
        color: "#4F46E5",
        active: false,
        nodes: [],
        at: Date.now(),
      });
    });
    expect(node1.classList.contains("is-collab-remote-dragging")).toBe(false);
    expect(node1.style.transform).toBe("translate(520px, 610px)");

    // Authoritative L1 revision arrives -> cancels rollback timer so final position stays committed
    act(() => {
      emitLoomCanvasEvent("loom:canvas-refresh-now", { revision: 2 });
      vi.advanceTimersByTime(2_000);
    });
    expect(node1.style.transform).toBe("translate(520px, 610px)");

    // Peer leaves -> cursor cleaned up and solo mode detaches pointermove
    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-presence", { peers: [] });
    });
    expect(layer.querySelector('[data-testid="loom-collab-cursor"]')).toBeNull();

    localCursors.length = 0;
    act(() => {
      root.dispatchEvent(new MouseEvent("pointermove", { clientX: 80, clientY: 90 }));
    });
    expect(localCursors).toHaveLength(0);

    offLocal();
    act(() => {
      reactRoot.unmount();
    });
  });
});
