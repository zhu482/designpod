import { describe, expect, it } from "vitest";
import { normalizeCanvasCardKind, resolveCanvasCardKindLabel } from "./canvas-card-meta";
import {
  CANVAS_CARD_DEFAULT_SIZES,
  extractCanvasObstacleBoxes,
  resolveCanvasCardDefaultSize,
} from "./canvas-layout";

describe("canonical canvas card kind & default dimensions", () => {
  it("normalizes all card kind aliases consistently across frontend and backend", () => {
    expect(normalizeCanvasCardKind("page", "presentation")).toBe("presentation");
    expect(normalizeCanvasCardKind("ppt")).toBe("presentation");
    expect(normalizeCanvasCardKind("page")).toBe("webpage");
    expect(normalizeCanvasCardKind("html")).toBe("webpage");
    expect(normalizeCanvasCardKind("reasoning")).toBe("sketch");
    expect(normalizeCanvasCardKind("document")).toBe("text");
    expect(normalizeCanvasCardKind("note")).toBe("text");
    expect(normalizeCanvasCardKind("table")).toBe("table");
    expect(normalizeCanvasCardKind("chart")).toBe("chart");
    expect(normalizeCanvasCardKind("audio")).toBe("audio");
    expect(normalizeCanvasCardKind("browser")).toBe("browser");
    expect(normalizeCanvasCardKind("design_system")).toBe("design-system");
    expect(normalizeCanvasCardKind("clip")).toBe("clip");
    expect(normalizeCanvasCardKind("unknown-future")).toBe("other");
  });

  it("provides consistent zh-CN and en labels for every canonical kind", () => {
    expect(resolveCanvasCardKindLabel("presentation", "zh-CN")).toBe("演示文稿");
    expect(resolveCanvasCardKindLabel("design-system", "zh-CN")).toBe("设计规范");
    expect(resolveCanvasCardKindLabel("table", "zh-CN")).toBe("表格");
    expect(resolveCanvasCardKindLabel("chart", "en")).toBe("Chart");
    expect(resolveCanvasCardKindLabel("browser", "en")).toBe("Browser");
  });

  it("resolves accurate per-kind default card dimensions and feeds obstacle extraction", () => {
    expect(resolveCanvasCardDefaultSize("design-system")).toEqual(
      CANVAS_CARD_DEFAULT_SIZES["design-system"],
    );
    expect(resolveCanvasCardDefaultSize("browser")).toEqual({ width: 640, height: 460 });
    expect(resolveCanvasCardDefaultSize("text")).toEqual({ width: 460, height: 340 });
    expect(resolveCanvasCardDefaultSize("storyboard")).toEqual({ width: 460, height: 296 });
    expect(resolveCanvasCardDefaultSize("sketch")).toEqual({ width: 460, height: 300 });
    expect(resolveCanvasCardDefaultSize("page")).toEqual({ width: 534, height: 300 });
    expect(resolveCanvasCardDefaultSize("presentation")).toEqual({ width: 534, height: 300 });
    expect(resolveCanvasCardDefaultSize("video")).toEqual({ width: 534, height: 300 });
    expect(resolveCanvasCardDefaultSize("clip")).toEqual({ width: 760, height: 156 });
    expect(
      resolveCanvasCardDefaultSize("video", { videoSize: { width: 300, height: 500 } }),
    ).toEqual({
      width: 300,
      height: 500,
    });

    const boxes = extractCanvasObstacleBoxes({
      basicNodes: [
        { id: "ds-1", kind: "design-system", x: 10, y: 20 },
        { id: "br-1", kind: "browser", x: 900, y: 20 },
      ],
    });
    expect(boxes[0]).toMatchObject({ id: "ds-1", width: 860, height: 980 });
    expect(boxes[1]).toMatchObject({ id: "br-1", width: 640, height: 460 });
  });
});
