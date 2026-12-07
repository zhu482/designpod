import { describe, expect, it } from "vitest";
import { computeAnchoredFloatingPosition } from "./anchored-floating";

describe("computeAnchoredFloatingPosition", () => {
  const viewport = { width: 1440, height: 900 };
  const floating = { width: 200, height: 180 };

  it("places top-aligned overlays cleanly above the anchor with requested offset", () => {
    const pos = computeAnchoredFloatingPosition({
      anchor: { left: 420, right: 540, top: 660, bottom: 690, width: 120, height: 30 },
      floating,
      viewport,
      side: "top",
      align: "start",
      sideOffset: 10,
      horizontalNudge: -4,
    });
    expect(pos).toEqual({ left: 416, top: 470, hidden: false });
  });

  it("updates coordinates in lockstep as the anchor pans across the canvas", () => {
    const before = computeAnchoredFloatingPosition({
      anchor: { left: 420, right: 540, top: 660, bottom: 690, width: 120, height: 30 },
      floating,
      viewport,
      side: "top",
      sideOffset: 10,
    });
    const afterPan = computeAnchoredFloatingPosition({
      anchor: { left: 260, right: 380, top: 520, bottom: 550, width: 120, height: 30 },
      floating,
      viewport,
      side: "top",
      sideOffset: 10,
    });
    expect(afterPan.left - before.left).toBe(-160);
    expect(afterPan.top - before.top).toBe(-140);
    expect(afterPan.hidden).toBe(false);
  });

  it("flips below when there is no room above, and clamps inside viewport edges", () => {
    const nearTop = computeAnchoredFloatingPosition({
      anchor: { left: 1320, right: 1420, top: 60, bottom: 90, width: 100, height: 30 },
      floating,
      viewport,
      side: "top",
      sideOffset: 10,
      margin: 12,
    });
    expect(nearTop.top).toBe(100);
    expect(nearTop.left).toBe(1440 - 200 - 12);
    expect(nearTop.hidden).toBe(false);
  });

  it("hides cleanly when the anchor pans completely outside the viewport or collapses", () => {
    expect(
      computeAnchoredFloatingPosition({
        anchor: { left: -200, right: -40, top: 300, bottom: 330, width: 160, height: 30 },
        floating,
        viewport,
      }).hidden,
    ).toBe(true);

    expect(
      computeAnchoredFloatingPosition({
        anchor: { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
        floating,
        viewport,
      }).hidden,
    ).toBe(true);
  });

  it("keeps 0x0 fixed pointer anchors visible at explicit screen coordinates (canvas double-click)", () => {
    const pos = computeAnchoredFloatingPosition({
      anchor: { left: 400, right: 400, top: 300, bottom: 300, width: 0, height: 0 },
      floating,
      viewport,
      side: "bottom",
      align: "start",
      sideOffset: 10,
      horizontalNudge: -4,
    });
    expect(pos).toEqual({ left: 396, top: 310, hidden: false });
  });
});
