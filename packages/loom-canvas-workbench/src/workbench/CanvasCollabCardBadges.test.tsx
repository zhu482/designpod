// @vitest-environment jsdom

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emitLoomCanvasEvent } from "../platform/canvas-event-bus";
import { CanvasCollabCardBadges } from "./CanvasCollabCardBadges";

describe("CanvasCollabCardBadges", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("decorates occupied nodes imperatively, prioritizes editing peers, and cleans up on leave", () => {
    function Harness() {
      const ref = React.useRef<HTMLDivElement>(null);
      return (
        <div ref={ref} className="canvas-workbench">
          <div className="react-flow__node" data-id="card-1" />
          <div className="react-flow__node" data-id="card-2" />
          <CanvasCollabCardBadges rootRef={ref} />
        </div>
      );
    }

    act(() => {
      root.render(<Harness />);
    });

    const card1 = container.querySelector<HTMLElement>('[data-id="card-1"]')!;
    const card2 = container.querySelector<HTMLElement>('[data-id="card-2"]')!;

    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-presence", {
        peers: [
          {
            clientId: "c-1",
            userId: "u-1",
            name: "Alice",
            color: "#4F46E5",
            selectedNodeIds: ["card-1"],
            editingNodeId: null,
          },
          {
            clientId: "c-2",
            userId: "u-2",
            name: "Bob",
            color: "#059669",
            selectedNodeIds: ["card-1", "card-2"],
            editingNodeId: "card-1",
          },
        ],
      });
    });

    expect(card1.classList.contains("is-collab-occupied")).toBe(true);
    expect(card1.style.getPropertyValue("--loom-collab-color")).toBe("#059669");
    expect(card1.querySelector('[data-testid="loom-collab-card-badge"]')?.textContent).toBe(
      "Bob +1 正在编辑",
    );
    expect(card2.classList.contains("is-collab-occupied")).toBe(true);
    expect(card2.querySelector('[data-testid="loom-collab-card-badge"]')?.textContent).toBe("Bob");

    // Clear presence -> removes all classes and badges cleanly
    act(() => {
      emitLoomCanvasEvent("loom:canvas-collab-presence", { peers: [] });
    });

    expect(card1.classList.contains("is-collab-occupied")).toBe(false);
    expect(card1.querySelector('[data-testid="loom-collab-card-badge"]')).toBeNull();
    expect(card2.classList.contains("is-collab-occupied")).toBe(false);
    expect(card2.querySelector('[data-testid="loom-collab-card-badge"]')).toBeNull();
  });
});
