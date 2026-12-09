// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { computeOverlayFrameTransform } from "./WebpageDirectEditor";

function mockRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({ left, top, right: left + width, bottom: top + height, width, height }),
  } as DOMRect;
}

describe("computeOverlayFrameTransform", () => {
  it("absorbs 1px frame border offset and stale node.width mismatch at 1x zoom", () => {
    const overlay = {
      clientWidth: 534,
      clientHeight: 334,
      getBoundingClientRect: () => mockRect(100, 200, 534, 334),
    };
    // Preview container sits inside 1px border => width 532, shifted by (+1, +1)
    const frame = {
      clientWidth: 1440,
      getBoundingClientRect: () => mockRect(101, 201, 532, 332.5),
    };

    const tx = computeOverlayFrameTransform(overlay, frame, 1440, 510);
    expect(tx.offsetX).toBeCloseTo(1, 5);
    expect(tx.offsetY).toBeCloseTo(1, 5);
    expect(tx.localScale).toBeCloseTo(532 / 1440, 6);
    expect(tx.frameScale).toBeCloseTo(532 / 1440, 6);
  });

  it("maps screen coordinates back to exact iframe coordinates across canvas zoom (0.5x and 1.5x)", () => {
    for (const zoom of [0.5, 1.5]) {
      const overlay = {
        clientWidth: 534,
        clientHeight: 334,
        getBoundingClientRect: () => mockRect(100, 200, 534 * zoom, 334 * zoom),
      };
      const frame = {
        clientWidth: 1440,
        getBoundingClientRect: () =>
          mockRect(100 + 1 * zoom, 200 + 1 * zoom, 532 * zoom, 332 * zoom),
      };

      const tx = computeOverlayFrameTransform(overlay, frame, 1440, 534);
      expect(tx.offsetX).toBeCloseTo(1, 5);
      expect(tx.offsetY).toBeCloseTo(1, 5);
      expect(tx.localScale).toBeCloseTo(532 / 1440, 6);

      // An element at (x=120, y=240, w=600, h=300) in iframe CSS px:
      const boxLeft = tx.offsetX + 120 * tx.localScale;
      const boxTop = tx.offsetY + 240 * tx.localScale;
      // Screen coordinate corresponding to overlay-local boxLeft/boxTop:
      const screenX = 100 + boxLeft * zoom;
      const screenY = 200 + boxTop * zoom;
      // Hit-test inverse:
      const iframeX = (screenX - tx.frameRect!.left) / tx.frameScale;
      const iframeY = (screenY - tx.frameRect!.top) / tx.frameScale;
      expect(iframeX).toBeCloseTo(120, 5);
      expect(iframeY).toBeCloseTo(240, 5);
    }
  });

  it("falls back cleanly to fallbackCardWidth / viewportWidth when rects are zero (jsdom)", () => {
    const overlay = {
      clientWidth: 0,
      clientHeight: 0,
      getBoundingClientRect: () => mockRect(0, 0, 0, 0),
    };
    const frame = {
      clientWidth: 1440,
      getBoundingClientRect: () => mockRect(0, 0, 0, 0),
    };

    const tx = computeOverlayFrameTransform(overlay, frame, 1440, 534);
    expect(tx.offsetX).toBe(0);
    expect(tx.offsetY).toBe(0);
    expect(tx.localScale).toBeCloseTo(534 / 1440, 6);
    expect(tx.frameRect).toBeNull();
  });
});
