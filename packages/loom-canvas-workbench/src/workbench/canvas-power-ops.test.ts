import { describe, expect, it } from "vitest";
import { computeAlignedNodePositions, type CanvasNodeBox } from "./canvas-power-ops";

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
