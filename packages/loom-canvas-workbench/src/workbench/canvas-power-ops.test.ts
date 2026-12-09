import { describe, expect, it } from "vitest";
import type { CanvasNodeBox } from "./canvas-power-ops";
import { computeAlignedNodePositions, computeGroupSmartAlignmentGuides } from "./canvas-power-ops";

describe("computeAlignedNodePositions arrange modes (grid / row / column)", () => {
  const boxes: CanvasNodeBox[] = [
    { id: "a", x: 100, y: 120, width: 200, height: 150 },
    { id: "b", x: 480, y: 100, width: 220, height: 180 },
    { id: "c", x: 130, y: 380, width: 180, height: 140 },
    { id: "d", x: 460, y: 410, width: 200, height: 160 },
  ];

  it("arranges cards into a balanced grid with uniform 24px spacing", () => {
    const next = computeAlignedNodePositions(boxes, "grid", { gap: 24 });
    const byId = new Map(next.map((item) => [item.id, item]));
    expect(byId.get("a")).toEqual({ id: "a", x: 100, y: 100 });
    // col 0 max width = max(200, 180) = 200 -> col 1 starts at 100 + 200 + 24 = 324
    expect(byId.get("b")).toEqual({ id: "b", x: 324, y: 100 });
    // row 0 max height = max(150, 180) = 180 -> row 1 starts at 100 + 180 + 24 = 304
    expect(byId.get("c")).toEqual({ id: "c", x: 100, y: 304 });
    expect(byId.get("d")).toEqual({ id: "d", x: 324, y: 304 });
  });

  it("arranges cards horizontally in a single top-aligned row", () => {
    const next = computeAlignedNodePositions(boxes.slice(0, 3), "row", { gap: 24 });
    expect(next).toEqual([
      { id: "a", x: 100, y: 100 },
      { id: "c", x: 324, y: 100 },
      { id: "b", x: 528, y: 100 },
    ]);
  });

  it("arranges cards vertically in a single left-aligned column", () => {
    const next = computeAlignedNodePositions(boxes.slice(0, 3), "column", { gap: 24 });
    expect(next).toEqual([
      { id: "b", x: 100, y: 100 },
      { id: "a", x: 100, y: 304 },
      { id: "c", x: 100, y: 478 },
    ]);
  });
});

describe("computeGroupSmartAlignmentGuides", () => {
  it("snaps a multi-selection union bounding box to nearby neighbors and produces alignment guides", () => {
    const moving: CanvasNodeBox[] = [
      { id: "m1", x: 204, y: 100, width: 100, height: 80 },
      { id: "m2", x: 340, y: 203, width: 120, height: 100 },
    ];
    // Union box of moving: x=204..460 (w=256), y=100..303 (h=203)
    const others: CanvasNodeBox[] = [
      { id: "o1", x: 200, y: 420, width: 180, height: 100 }, // left x=200 (dx=-4)
      { id: "o2", x: 600, y: 105, width: 160, height: 120 }, // top y=105 (dy=+5)
    ];

    const snap = computeGroupSmartAlignmentGuides(moving, others, 7);
    expect(snap.dx).toBe(-4);
    expect(snap.dy).toBe(5);
    expect(snap.guides).toHaveLength(2);
    expect(snap.guides.map((g) => g.orientation)).toEqual(["vertical", "horizontal"]);
  });

  it("handles single box snap and returns zero delta when outside threshold or neighbors are empty", () => {
    const single: CanvasNodeBox[] = [{ id: "m1", x: 103, y: 200, width: 100, height: 100 }];
    const neighbor: CanvasNodeBox[] = [{ id: "o1", x: 100, y: 400, width: 100, height: 100 }];
    expect(computeGroupSmartAlignmentGuides(single, neighbor, 7)).toMatchObject({
      dx: -3,
      dy: 0,
    });

    expect(
      computeGroupSmartAlignmentGuides(
        [{ id: "m1", x: 900, y: 900, width: 100, height: 100 }],
        neighbor,
        7,
      ),
    ).toEqual({ dx: 0, dy: 0, guides: [] });

    expect(computeGroupSmartAlignmentGuides(single, [], 7)).toEqual({
      dx: 0,
      dy: 0,
      guides: [],
    });
  });
});
