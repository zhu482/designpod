import { describe, expect, it } from "vitest";
import {
  CANVAS_GAP_X,
  CANVAS_GAP_Y,
  CREATION_ORIGIN_X,
  CREATION_ORIGIN_Y,
  computeCreationZonePlacement,
  computeFlowBandMatrixLayout,
  computeMoodboardPlacement,
  DESIGN_SYSTEM_SHELF_BOTTOM_Y,
  extractCanvasViewportHint,
  FLOW_STANDALONE_GAP_X,
  FLOW_STANDALONE_GAP_Y,
  isCanvasCardAspectMismatched,
  MOODBOARD_BUFFER_TO_CREATION,
  MOODBOARD_COL_GAP,
  MOODBOARD_ORIGIN_Y,
  MOODBOARD_RIGHT_EDGE,
  MOODBOARD_ROW_GAP,
  placeBatchCardsInGrid,
  resolveCanonicalImageCardSize,
  WIDESCREEN_BLOCK_GAP_X,
} from "./canvas-layout";

describe("Organize-isomorphic incremental canvas placement", () => {
  it("uses 48/48 unified standalone rhythm constants", () => {
    expect(CANVAS_GAP_X).toBe(48);
    expect(CANVAS_GAP_Y).toBe(48);
  });

  it("packs 4 mixed-aspect reference uploads into tight 48px right-to-left columns matching Organize", () => {
    const images: Array<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
      chatSyncZone: "moodboard";
    }> = [];
    const sizes = [
      { id: "m1", width: 462, height: 260 }, // 16:9 -> Col 0 (rightmost)
      { id: "m2", width: 203, height: 360 }, // 9:16 -> Col 1
      { id: "m3", width: 340, height: 340 }, // 1:1  -> Col 2
      { id: "m4", width: 340, height: 340 }, // 1:1  -> wraps cleanly under shallowest Col 0!
    ];

    for (const item of sizes) {
      const pos = computeMoodboardPlacement({ images, basicNodes: [] }, item);
      images.push({ ...item, ...pos, chatSyncZone: "moodboard" });
    }

    const [m1, m2, m3, m4] = images;
    // Rightmost column sits flush at MOODBOARD_RIGHT_EDGE (-280 -> 360px channel to x=80)
    expect(m1!.x + m1!.width).toBe(MOODBOARD_RIGHT_EDGE);
    expect(CREATION_ORIGIN_X - (m1!.x + m1!.width)).toBe(MOODBOARD_BUFFER_TO_CREATION);
    expect(m1!.y).toBe(MOODBOARD_ORIGIN_Y);

    // Adjacent columns tighten to exact 48px column gaps instead of 468px fixed dead strides
    expect(m2!.y).toBe(MOODBOARD_ORIGIN_Y);
    expect(m1!.x - (m2!.x + m2!.width)).toBe(MOODBOARD_COL_GAP);
    expect(m3!.y).toBe(MOODBOARD_ORIGIN_Y);
    expect(m2!.x - (m3!.x + m3!.width)).toBe(MOODBOARD_COL_GAP);

    // 4th card wraps under Col 0 (shallowest: 260px), right-aligned to Col 0 right edge
    expect(m4!.x + m4!.width).toBe(MOODBOARD_RIGHT_EDGE);
    expect(m4!.y).toBeGreaterThanOrEqual(m1!.y + m1!.height + MOODBOARD_ROW_GAP);

    // Total column right-edges form exact 3 tight columns anchored from MOODBOARD_RIGHT_EDGE (-280) with 48px col gaps
    const uniqueRightEdges = [...new Set(images.map((img) => img.x + img.width))].sort(
      (a, b) => b - a,
    );
    expect(uniqueRightEdges).toEqual([
      MOODBOARD_RIGHT_EDGE,
      m1!.x - MOODBOARD_COL_GAP,
      m2!.x - MOODBOARD_COL_GAP,
    ]);

    // computeFlowBandMatrixLayout places the exact same rightmost column at MOODBOARD_RIGHT_EDGE
    const organized = computeFlowBandMatrixLayout(
      images.map((img) => ({
        id: img.id,
        x: img.x,
        y: img.y,
        width: img.width,
        height: img.height,
        chatSyncZone: "moodboard" as const,
        artifactGroup: "image" as const,
      })),
      [],
      { mode: "flow" },
    );
    const orgRightmost = Math.max(
      ...organized.map((p) => {
        const img = images.find((i) => i.id === p.id)!;
        return p.x + img.width;
      }),
    );
    expect(orgRightmost).toBe(MOODBOARD_RIGHT_EDGE);
  });

  it("forms a laser-aligned 48x48 column grid across mixed-aspect standalone images", () => {
    const images: Array<{
      id: string;
      x: number;
      y: number;
      naturalWidth: number;
      naturalHeight: number;
      width: number;
      height: number;
      chatSyncZone: "creation";
    }> = [];
    const specs = [
      { id: "i1", nw: 1600, nh: 900, width: 462, height: 260 },
      { id: "i2", nw: 900, nh: 1600, width: 203, height: 360 },
      { id: "i3", nw: 1024, nh: 1024, width: 360, height: 360 },
      { id: "i4", nw: 900, nh: 1600, width: 203, height: 360 },
      { id: "i5", nw: 900, nh: 1600, width: 203, height: 360 }, // Row 2 Col 0
      { id: "i6", nw: 1024, nh: 1024, width: 360, height: 360 }, // Row 2 Col 1
    ];

    for (const spec of specs) {
      const pos = computeCreationZonePlacement(
        { images, basicNodes: [] },
        { width: spec.width, height: spec.height },
        { artifactGroup: "image" },
      );
      images.push({
        id: spec.id,
        naturalWidth: spec.nw,
        naturalHeight: spec.nh,
        width: spec.width,
        height: spec.height,
        ...pos,
        chatSyncZone: "creation",
      });
    }

    const [i1, i2, i3, i4, i5, i6] = images;
    expect(i1!.y).toBe(CREATION_ORIGIN_Y);
    expect(i2!.x - (i1!.x + i1!.width)).toBe(FLOW_STANDALONE_GAP_X);
    expect(i3!.x - (i2!.x + i2!.width)).toBe(FLOW_STANDALONE_GAP_X);
    expect(i4!.x - (i3!.x + i3!.width)).toBe(FLOW_STANDALONE_GAP_X);

    // Row 2 shares exact vertical column seams with Row 1!
    expect(i5!.x).toBe(i1!.x);
    expect(i5!.y).toBe(i2!.y + i2!.height + FLOW_STANDALONE_GAP_Y);
    expect(i6!.x).toBe(i2!.x);
    expect(i6!.y).toBe(i5!.y);
  });

  it("never dives backward behind newer blocks when adding standalone cards across turns", () => {
    // Turn 1: Image block at x=80
    const images: Array<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
      chatSyncZone: "creation";
    }> = [{ id: "img-1", x: 80, y: 80, width: 340, height: 340, chatSyncZone: "creation" }];

    // Turn 2: Webpage opens a new block +200px right at y=80
    const pagePos = computeCreationZonePlacement(
      { images, basicNodes: [] },
      { width: 640, height: 400 },
      { artifactGroup: "page", preserveBottomClearance: true },
    );
    expect(pagePos).toEqual({ x: 80 + 340 + WIDESCREEN_BLOCK_GAP_X, y: CREATION_ORIGIN_Y });

    const basicNodes = [
      {
        id: "web-1",
        kind: "page",
        x: pagePos.x,
        y: pagePos.y,
        width: 640,
        height: 1800,
        chatSyncZone: "creation" as const,
      },
    ];

    // Turn 3: Presentation opens +200px right of webpage at y=80
    const pptPos = computeCreationZonePlacement(
      { images, basicNodes },
      { width: 534, height: 300 },
      { artifactGroup: "presentation" },
    );
    expect(pptPos).toEqual({
      x: pagePos.x + 640 + WIDESCREEN_BLOCK_GAP_X,
      y: CREATION_ORIGIN_Y,
    });
    basicNodes.push({
      id: "ppt-1",
      kind: "presentation" as "page",
      x: pptPos.x,
      y: pptPos.y,
      width: 534,
      height: 300,
      chatSyncZone: "creation" as const,
    });

    // Turn 4: Brand-new Image MUST open a clean block on the Right Frontier (+200px from ppt-1),
    // NEVER diving backward into img-1 behind web-1 & ppt-1!
    const nextImgPos = computeCreationZonePlacement(
      { images, basicNodes },
      { width: 340, height: 340 },
      { artifactGroup: "image" },
    );
    expect(nextImgPos).toEqual({
      x: pptPos.x + 534 + WIDESCREEN_BLOCK_GAP_X,
      y: CREATION_ORIGIN_Y,
    });
  });

  it("opens on the Right Frontier instead of burying below old cards when referencing a Top Shelf Design System", () => {
    const basicNodes = [
      {
        id: "ds-top",
        kind: "design-system",
        x: CREATION_ORIGIN_X,
        y: DESIGN_SYSTEM_SHELF_BOTTOM_Y - 980,
        width: 860,
        height: 980,
        chatSyncZone: "creation" as const,
      },
      {
        id: "old-web",
        kind: "page",
        x: CREATION_ORIGIN_X,
        y: CREATION_ORIGIN_Y,
        width: 640,
        height: 400,
        chatSyncZone: "creation" as const,
      },
      {
        id: "later-block",
        kind: "page",
        x: CREATION_ORIGIN_X + 640 + WIDESCREEN_BLOCK_GAP_X,
        y: CREATION_ORIGIN_Y,
        width: 640,
        height: 400,
        chatSyncZone: "creation" as const,
      },
    ];

    const derived = computeCreationZonePlacement(
      { basicNodes, images: [] },
      { width: 640, height: 400 },
      { artifactGroup: "page", upstreamNodeId: "ds-top", preserveBottomClearance: true },
    );
    expect(derived).toEqual({
      x: CREATION_ORIGIN_X + 640 + WIDESCREEN_BLOCK_GAP_X + 640 + FLOW_STANDALONE_GAP_X,
      y: CREATION_ORIGIN_Y,
    });
  });

  it("snaps to the main y=80 skyline when camera is only moderately panned into empty space", () => {
    const basicNodes = [
      {
        id: "web-1",
        kind: "page",
        x: CREATION_ORIGIN_X,
        y: CREATION_ORIGIN_Y,
        width: 640,
        height: 1600,
        chatSyncZone: "creation" as const,
      },
    ];
    // Pan slightly right/down into blank space (~1200px right of web-1, centered around y=420)
    const viewport = extractCanvasViewportHint({
      x: -1100,
      y: -120,
      scale: 0.7,
      width: 1440,
      height: 900,
    });
    const placed = computeCreationZonePlacement(
      { basicNodes, images: [] },
      { width: 534, height: 300 },
      { artifactGroup: "presentation", viewport },
    );
    expect(placed).toEqual({
      x: CREATION_ORIGIN_X + 640 + WIDESCREEN_BLOCK_GAP_X,
      y: CREATION_ORIGIN_Y,
    });
  });

  it("arranges batch drops in a column-aligned 48x48 matrix", () => {
    const positions = placeBatchCardsInGrid({
      origin: { x: 100, y: 100 },
      items: [
        { width: 240, height: 360 },
        { width: 420, height: 260 },
        { width: 320, height: 320 },
        { width: 300, height: 300 }, // Col 0 width becomes max(240, 300) = 300
        { width: 300, height: 300 }, // Col 1 width stays max(420, 300) = 420
      ],
    });
    expect(positions).toEqual([
      { x: 100, y: 100 },
      { x: 100 + 300 + 48, y: 100 },
      { x: 100 + 300 + 48 + 420 + 48, y: 100 },
      { x: 100, y: 100 + 360 + 48 },
      { x: 100 + 300 + 48, y: 100 + 360 + 48 },
    ]);
  });

  it("detects aspect-ratio mismatch and resolves canonical image sizes prioritizing real pixels", () => {
    // 320x240 landscape placeholder vs 3:4 portrait output -> mismatched
    expect(isCanvasCardAspectMismatched(320, 240, 270, 360)).toBe(true);
    // 3:4 user-scaled card at 405x540 -> matches 896x1200 within tolerance
    expect(isCanvasCardAspectMismatched(405, 540, 896, 1200)).toBe(false);
    // Real pixels override requested aspectRatio when they differ
    expect(
      resolveCanonicalImageCardSize({
        naturalWidth: 896,
        naturalHeight: 1200,
        aspectRatio: "16:9",
      }),
    ).toEqual({ width: 269, height: 360 });
    // Falls back to aspect preset while still generating
    expect(resolveCanonicalImageCardSize({ aspectRatio: "3:4" })).toEqual({
      width: 270,
      height: 360,
    });
  });

  it("fits four consecutive 16:9 images on one row and wraps the fifth to row two", () => {
    const images: Array<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
      chatSyncZone: "creation";
    }> = [];
    for (let i = 0; i < 5; i += 1) {
      const size = { width: 462, height: 260 };
      const pos = computeCreationZonePlacement({ images, basicNodes: [] }, size, {
        artifactGroup: "image",
      });
      images.push({ id: `wide-${i + 1}`, ...pos, ...size, chatSyncZone: "creation" });
    }

    expect(images.slice(0, 4).map((img) => img.y)).toEqual([
      CREATION_ORIGIN_Y,
      CREATION_ORIGIN_Y,
      CREATION_ORIGIN_Y,
      CREATION_ORIGIN_Y,
    ]);
    expect(images[4]!.x).toBe(CREATION_ORIGIN_X);
    expect(images[4]!.y).toBe(CREATION_ORIGIN_Y + 260 + FLOW_STANDALONE_GAP_Y);
  });
});
