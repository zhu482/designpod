// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { emitLoomCanvasEvent, loomCanvasBus, onLoomCanvasEvent } from "./canvas-event-bus";

describe("loomCanvasBus typed event bus", () => {
  it("delivers typed payloads and cleans up on unsubscribe", () => {
    const received: Array<{ canUndo: boolean; canRedo: boolean }> = [];
    const off = onLoomCanvasEvent("loom:canvas-history-state", (detail) => {
      received.push({ canUndo: detail.canUndo, canRedo: detail.canRedo });
    });

    emitLoomCanvasEvent("loom:canvas-history-state", {
      canUndo: true,
      canRedo: false,
      undoCount: 3,
      redoCount: 0,
    });
    off();
    emitLoomCanvasEvent("loom:canvas-history-state", {
      canUndo: false,
      canRedo: true,
      undoCount: 0,
      redoCount: 1,
    });

    expect(received).toEqual([{ canUndo: true, canRedo: false }]);
  });

  it("stays 100% wire-compatible with raw window CustomEvent dispatchers and listeners", () => {
    const busSpy = vi.fn();
    const rawSpy = vi.fn();

    const offBus = loomCanvasBus.on("loom:canvas-refresh-now", (detail) => {
      busSpy(detail);
    });
    window.addEventListener("loom:ai-touched-nodes", rawSpy);

    try {
      // Raw dispatch -> bus listener
      window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now", { detail: { revision: 9 } }));
      expect(busSpy).toHaveBeenCalledWith({ revision: 9 });

      // Bus dispatch -> raw listener
      loomCanvasBus.emit("loom:ai-touched-nodes", {
        nodeIds: ["card-1"],
        at: 123456,
        phase: "creating",
      });
      expect(rawSpy).toHaveBeenCalledTimes(1);
      const rawEvent = rawSpy.mock.calls[0]![0] as CustomEvent;
      expect(rawEvent.detail).toEqual({
        nodeIds: ["card-1"],
        at: 123456,
        phase: "creating",
      });
    } finally {
      offBus();
      window.removeEventListener("loom:ai-touched-nodes", rawSpy);
    }
  });

  it("supports zero-argument void events cleanly", () => {
    const spy = vi.fn();
    const off = onLoomCanvasEvent("loom:toggle-project-assets", () => spy());
    emitLoomCanvasEvent("loom:toggle-project-assets");
    off();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
