// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { emitLoomCanvasEvent } from "../../platform/canvas-event-bus";
import { textCardStreamStore } from "./text-stream-store";

describe("textCardStreamStore", () => {
  it("tracks live streaming text per card and clears on updated or failed phase", () => {
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    const unsubA = textCardStreamStore.subscribe("card-a", listenerA);
    const unsubB = textCardStreamStore.subscribe("card-b", listenerB);

    try {
      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        phase: "streaming",
        nodeIds: ["card-a"],
        streamPatch: { cardId: "card-a", text: "# 标题\n\n第一段" },
      });

      expect(textCardStreamStore.get("card-a")?.text).toBe("# 标题\n\n第一段");
      expect(textCardStreamStore.get("card-b")).toBeNull();
      expect(listenerA).toHaveBeenCalledTimes(1);
      expect(listenerB).not.toHaveBeenCalled();

      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        phase: "updated",
        nodeIds: ["card-a"],
      });
      expect(textCardStreamStore.get("card-a")).toBeNull();
      expect(listenerA).toHaveBeenCalledTimes(2);
    } finally {
      unsubA();
      unsubB();
    }
  });
});
