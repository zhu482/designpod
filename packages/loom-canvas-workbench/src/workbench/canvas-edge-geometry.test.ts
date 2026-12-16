import { Position } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { resolveCanvasEdgeGeometry } from "./canvas-edge-geometry";

function makeNode(x: number, y: number, width: number, height: number, kind = "page") {
  return {
    measured: { width, height },
    internals: { positionAbsolute: { x, y } },
    data: { node: { kind } },
  };
}

describe("resolveCanvasEdgeGeometry", () => {
  it("routes Bottom -> Top when a Top Shelf Design System links to a webpage below", () => {
    const ds = makeNode(80, -1040, 860, 980, "design-system");
    const page = makeNode(240, 80, 540, 1200, "page");

    const res = resolveCanvasEdgeGeometry({
      source: ds,
      target: page,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      fallbackSource: { x: 940, y: -550 },
      fallbackTarget: { x: 240, y: 680 },
    });

    expect(res.sourcePosition).toBe(Position.Bottom);
    expect(res.targetPosition).toBe(Position.Top);
    expect(res.start).toEqual({ x: 80 + 860 / 2, y: -60 });
    expect(res.end).toEqual({ x: 240 + 540 / 2, y: 80 });
  });

  it("routes Top -> Bottom when a Creation Zone browser node extracts into a Top Shelf Design System above", () => {
    const browser = makeNode(200, 80, 640, 460, "browser");
    const ds = makeNode(90, -1040, 860, 980, "design-system");

    const res = resolveCanvasEdgeGeometry({
      source: browser,
      target: ds,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      fallbackSource: { x: 840, y: 310 },
      fallbackTarget: { x: 90, y: -550 },
    });

    expect(res.sourcePosition).toBe(Position.Top);
    expect(res.targetPosition).toBe(Position.Bottom);
    expect(res.start).toEqual({ x: 200 + 640 / 2, y: 80 });
    expect(res.end).toEqual({ x: 90 + 860 / 2, y: -60 });
  });

  it("keeps Right -> Left when the user drags a Design System card side-by-side to the left of a webpage", () => {
    const ds = makeNode(80, 80, 860, 980, "design-system");
    const page = makeNode(1036, 80, 540, 980, "page");

    const res = resolveCanvasEdgeGeometry({
      source: ds,
      target: page,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      fallbackSource: { x: 940, y: 570 },
      fallbackTarget: { x: 1036, y: 570 },
    });

    expect(res.sourcePosition).toBe(Position.Right);
    expect(res.targetPosition).toBe(Position.Left);
    expect(res.start).toEqual({ x: 940, y: 80 + 980 / 2 });
    expect(res.end).toEqual({ x: 1036, y: 80 + 980 / 2 });
  });

  it("never overrides named source/target handles", () => {
    const topCard = makeNode(80, 80, 460, 300, "storyboard");
    const bottomCard = makeNode(80, 600, 460, 300, "image");

    const res = resolveCanvasEdgeGeometry({
      source: topCard,
      target: bottomCard,
      sourceHandleId: "result-item:0",
      targetHandleId: "input-left",
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      fallbackSource: { x: 540, y: 210 },
      fallbackTarget: { x: 80, y: 750 },
    });

    expect(res.sourcePosition).toBe(Position.Right);
    expect(res.targetPosition).toBe(Position.Left);
    expect(res.start).toEqual({ x: 540, y: 210 });
    expect(res.end).toEqual({ x: 80, y: 750 });
  });

  it("keeps Right -> Left for an inline process design-spec card sitting to the left and slightly above its PPT target", () => {
    const procDesignSpec = {
      measured: { width: 460, height: 340 },
      internals: { positionAbsolute: { x: 1440, y: 500 } },
      data: {
        node: { kind: "design-system", processRole: "design-spec", processForCardId: "ppt-1" },
      },
    };
    const ppt = makeNode(2000, 900, 640, 360, "page");

    const res = resolveCanvasEdgeGeometry({
      source: procDesignSpec,
      target: ppt,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      fallbackSource: { x: 1900, y: 670 },
      fallbackTarget: { x: 2000, y: 1080 },
    });

    expect(res.sourcePosition).toBe(Position.Right);
    expect(res.targetPosition).toBe(Position.Left);
    expect(res.start).toEqual({ x: 1900, y: 670 });
    expect(res.end).toEqual({ x: 2000, y: 1080 });
  });

  it("routes Left -> Right when the source sits strictly to the right of its target", () => {
    const ds = makeNode(1600, 200, 460, 340, "design-system");
    const ppt = makeNode(800, 200, 640, 360, "page");

    const res = resolveCanvasEdgeGeometry({
      source: ds,
      target: ppt,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      fallbackSource: { x: 2060, y: 370 },
      fallbackTarget: { x: 800, y: 380 },
    });

    expect(res.sourcePosition).toBe(Position.Left);
    expect(res.targetPosition).toBe(Position.Right);
    expect(res.start).toEqual({ x: 1600, y: 370 });
    expect(res.end).toEqual({ x: 1440, y: 380 });
  });
});
