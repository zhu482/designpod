import { CANVAS_GAP_X, CANVAS_GAP_Y } from "@loom/contracts/canvas-layout";
import type { LoomCanvasRecord } from "@loom/contracts/ipc";
import { describe, expect, it } from "vitest";
import { applyQueuedOp } from "./canvas-store.js";

describe("applyQueuedOp add-image layout", () => {
  it("sizes consecutive tall portrait images using natural dimensions and preserves non-overlapping gaps", () => {
    let state: LoomCanvasRecord = {
      workbenchNodes: [{ id: "browser-1", kind: "browser", x: 80, y: 80, width: 640, height: 400 }],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [],
    };

    for (let i = 0; i < 5; i++) {
      const next = applyQueuedOp(state, {
        type: "add-image",
        id: `img-${i + 1}`,
        file: `inputs/collected/arch-${i + 1}.png`,
        title: `建筑参考 ${i + 1}`,
        naturalWidth: 800,
        naturalHeight: 1400,
      });
      expect(next).not.toBeNull();
      state = next as LoomCanvasRecord;
    }

    const images = state.workbenchImages as Array<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
      naturalWidth?: number;
      naturalHeight?: number;
    }>;
    expect(images).toHaveLength(5);

    for (const img of images) {
      expect(img.naturalWidth).toBe(800);
      expect(img.naturalHeight).toBe(1400);
      expect(img.width).toBe(206);
      expect(img.height).toBe(360);
    }

    for (let a = 0; a < images.length; a++) {
      for (let b = a + 1; b < images.length; b++) {
        const left = images[a];
        const right = images[b];
        if (!left || !right) continue;
        const horizontalGap = Math.max(
          left.x - (right.x + right.width),
          right.x - (left.x + left.width),
        );
        const verticalGap = Math.max(
          left.y - (right.y + right.height),
          right.y - (left.y + left.height),
        );
        const separated = horizontalGap >= CANVAS_GAP_X || verticalGap >= CANVAS_GAP_Y;
        expect(separated).toBe(true);
      }
    }
  });
});
