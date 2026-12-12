import {
  computeUnifiedCardPlacement,
  extractCanvasViewportHint,
  placeBatchCardsInGrid,
} from "@designpod/canvas-contracts/canvas-layout";
import { describe, expect, it } from "vitest";
import type { CanvasChildPlacementScene } from "./canvas-child-placement";
import {
  CHILD_CARD_GAP_X,
  CHILD_CARD_GAP_Y,
  collectVisibleCanvasObstacles,
  placeChildCardBesideParent,
  resolveVisibleParentAnchor,
} from "./canvas-child-placement";
import { isCardInsideViewportBounds, placeCardInViewport } from "./viewport-card-placement";

describe("unified canvas child-card placement", () => {
  it("anchors embedded primary image derivatives to the owning visual card instead of ghost image coordinates", () => {
    const scene: CanvasChildPlacementScene = {
      instances: [{ id: "visual-dog", kind: "visual", x: 11683, y: 2547 }],
      images: [
        {
          id: "img-embedded-dog",
          name: "dog.jpg",
          x: 13092, // stale ghost coordinate far to the right
          y: 2648,
          naturalWidth: 2048,
          naturalHeight: 2048,
          path: "outputs/images/dog.jpg",
          status: "ready",
          embeddedInSource: true,
          sourceInstanceId: "visual-dog",
        },
      ],
      basicNodes: [],
    };

    const anchor = resolveVisibleParentAnchor(scene, "img-embedded-dog");
    expect(anchor).not.toBeNull();
    expect(anchor!.x).toBe(11683);
    expect(anchor!.y).toBe(2547);

    const obstacles = collectVisibleCanvasObstacles(scene);
    // Hidden embedded image must not create a second ghost obstacle at x=13092.
    expect(obstacles).toHaveLength(1);
    expect(obstacles[0]?.x).toBe(11683);

    const placed = placeChildCardBesideParent({
      parent: anchor!,
      size: { width: 360, height: 360 },
      obstacles,
    });
    expect(placed).toEqual({
      x: 11683 + anchor!.width + CHILD_CARD_GAP_X,
      y: 2547,
    });
  });

  it("stacks up to 4 sibling derived cards cleanly down the right column before wrapping to column 2", () => {
    const parent = { x: 100, y: 200, width: 340, height: 340 };
    const size = { width: 340, height: 340 };
    const obstacles = [parent];
    const positions: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < 5; i += 1) {
      const pos = placeChildCardBesideParent({ parent, size, obstacles });
      positions.push(pos);
      obstacles.push({ ...pos, ...size });
    }

    const expectedCol1X = parent.x + parent.width + CHILD_CARD_GAP_X;
    // Cards 0..3 stay neatly aligned in column 1 directly beside parent.
    expect(positions[0]).toEqual({ x: expectedCol1X, y: 200 });
    expect(positions[1]).toEqual({ x: expectedCol1X, y: 200 + 340 + CHILD_CARD_GAP_Y });
    expect(positions[2]).toEqual({ x: expectedCol1X, y: 200 + (340 + CHILD_CARD_GAP_Y) * 2 });
    expect(positions[3]).toEqual({ x: expectedCol1X, y: 200 + (340 + CHILD_CARD_GAP_Y) * 3 });
    // Card 4 wraps cleanly into column 2 aligned back to parent.y.
    expect(positions[4]!.x).toBeGreaterThan(expectedCol1X + size.width);
    expect(positions[4]!.y).toBe(200);
  });

  it("avoids cross-type obstacles (text/video/visual cards) when spawning derived cards", () => {
    const scene: CanvasChildPlacementScene = {
      instances: [{ id: "visual-1", kind: "visual", x: 100, y: 100 }],
      images: [],
      basicNodes: [
        {
          id: "text-blocker",
          kind: "text",
          x: 536, // directly blocks parent.x + 340 + 96 = 536
          y: 100,
          width: 460,
          height: 340,
          title: "文案",
        },
      ],
    };

    const anchor = resolveVisibleParentAnchor(scene, "visual-1")!;
    const obstacles = collectVisibleCanvasObstacles(scene);
    const placed = placeChildCardBesideParent({
      parent: anchor,
      size: { width: 340, height: 340 },
      obstacles,
    });

    expect(placed.x).toBe(536);
    expect(placed.y).toBe(100 + 340 + CHILD_CARD_GAP_Y);
  });

  it("anchors group members to their owning group bounding box", () => {
    const scene: CanvasChildPlacementScene = {
      instances: [],
      images: [
        {
          id: "img-a",
          name: "a.png",
          x: 120,
          y: 120,
          naturalWidth: 400,
          naturalHeight: 400,
          groupId: "grp-1",
        },
      ],
      basicNodes: [],
      imageGroups: [{ id: "grp-1", x: 100, y: 100, width: 640, height: 420, memberIds: ["img-a"] }],
    };

    const anchor = resolveVisibleParentAnchor(scene, "img-a")!;
    expect(anchor).toEqual({ x: 100, y: 100, width: 640, height: 420 });
    const placed = placeChildCardBesideParent({
      parent: anchor,
      size: { width: 340, height: 340 },
      obstacles: collectVisibleCanvasObstacles(scene),
    });
    expect(placed).toEqual({ x: 100 + 640 + CHILD_CARD_GAP_X, y: 100 });
  });

  it("ignores embeddedInSource ghost images in shared @designpod/canvas-contracts/canvas-layout placement", () => {
    const placed = computeUnifiedCardPlacement(
      {
        instances: [{ id: "visual-dog", kind: "visual", x: 500, y: 200, width: 340, height: 340 }],
        images: [
          {
            id: "img-embedded-dog",
            x: 2400,
            y: 900,
            naturalWidth: 1024,
            naturalHeight: 1024,
            embeddedInSource: true,
            sourceInstanceId: "visual-dog",
          },
        ],
      },
      { width: 360, height: 360 },
      "creation",
      { artifactGroup: "image", upstreamNodeId: "img-embedded-dog" },
    );

    expect(placed).toEqual({ x: 500 + 340 + CHILD_CARD_GAP_X, y: 200 });
  });

  it("places unparented AI cards inside the user's active far viewport while keeping origin lanes when near origin", () => {
    // Near origin: keeps deterministic modality lane at (80, 80).
    const nearOrigin = computeUnifiedCardPlacement(
      { images: [], basicNodes: [] },
      { width: 420, height: 340 },
      "creation",
      {
        artifactGroup: "image",
        viewport: extractCanvasViewportHint({ x: 0, y: 0, scale: 1 }),
      },
    );
    expect(nearOrigin).toEqual({ x: 80, y: 80 });

    // Panned far away (exact real coordinates from user's workspace around x=11561, y=2491):
    const farViewport = extractCanvasViewportHint({
      x: -5289.7,
      y: -1105.1,
      scale: 0.4817,
    });
    const farPlaced = computeUnifiedCardPlacement(
      {
        instances: [
          { id: "visual-dog", kind: "visual", x: 11562, y: 2491, width: 350, height: 350 },
        ],
      },
      { width: 420, height: 340 },
      "creation",
      {
        artifactGroup: "image",
        viewport: farViewport,
      },
    );
    // Must land inside the user's active viewport (~11000..13800, ~2300..3900), NOT back at (80, 80).
    expect(farPlaced.x).toBeGreaterThan(10500);
    expect(farPlaced.x).toBeLessThan(14500);
    expect(farPlaced.y).toBeGreaterThan(2000);
    expect(farPlaced.y).toBeLessThan(4200);
    // And must not overlap the existing visual-dog card at (11562, 2491, 350x350).
    const overlapsDog =
      farPlaced.x < 11562 + 350 + 32 &&
      farPlaced.x + 420 + 32 > 11562 &&
      farPlaced.y < 2491 + 350 + 64 &&
      farPlaced.y + 340 + 64 > 2491;
    expect(overlapsDog).toBe(false);
  });

  it("arranges multi-file drops into a column-aligned 48x48 matrix while keeping single drop at cursor", () => {
    const single = placeBatchCardsInGrid({
      origin: { x: 400, y: 300 },
      items: [{ width: 320, height: 240 }],
    });
    expect(single).toEqual([{ x: 400, y: 300 }]);

    // 5 mixed portrait + landscape cards form a 3x2 column-aligned matrix (Col 0 width=300, Col 1 width=420).
    const items = [
      { width: 240, height: 360 }, // portrait
      { width: 420, height: 260 }, // landscape
      { width: 320, height: 320 }, // square
      { width: 300, height: 300 },
      { width: 300, height: 300 },
    ];
    const positions = placeBatchCardsInGrid({
      origin: { x: 100, y: 100 },
      items,
    });
    expect(positions).toHaveLength(5);
    expect(positions[0]).toEqual({ x: 100, y: 100 });
    expect(positions[1]).toEqual({ x: 100 + 300 + 48, y: 100 });
    expect(positions[2]).toEqual({ x: 100 + 300 + 48 + 420 + 48, y: 100 });
    // Row 2 clears tallest item in Row 1 (height=360) + gapY=48, and Col 1 aligns flush with Row 1 Col 1.
    expect(positions[3]).toEqual({ x: 100, y: 100 + 360 + 48 });
    expect(positions[4]).toEqual({ x: 100 + 300 + 48, y: 100 + 360 + 48 });
  });

  it("avoids imageGroups and organizationGroups in shared AI creation placement", () => {
    const placed = computeUnifiedCardPlacement(
      {
        images: [
          {
            id: "grouped-1",
            x: 100,
            y: 100,
            naturalWidth: 400,
            naturalHeight: 400,
            groupId: "grp-1",
          },
        ],
        imageGroups: [{ id: "grp-1", x: 80, y: 80, width: 720, height: 420 }],
      },
      { width: 420, height: 320 },
      "creation",
      { artifactGroup: "image" },
    );

    const overlapsGroup =
      placed.x < 80 + 720 + 32 &&
      placed.x + 420 + 32 > 80 &&
      placed.y < 80 + 420 + 64 &&
      placed.y + 320 + 64 > 80;
    expect(overlapsGroup).toBe(false);
  });

  it("never drops a new card onto an existing pile when the viewport is packed full", () => {
    const bounds = { left: 0, top: 0, right: 1000, bottom: 700 };
    const occupied = [
      { x: 40, y: 40, width: 440, height: 300 },
      { x: 520, y: 40, width: 440, height: 300 },
      { x: 40, y: 380, width: 440, height: 300 },
      { x: 520, y: 380, width: 440, height: 300 },
      // Off-screen card immediately to the right of the viewport cluster
      { x: 1000, y: 40, width: 420, height: 300 },
    ];
    const placed = placeCardInViewport({
      bounds,
      center: { x: 500, y: 350 },
      width: 420,
      height: 300,
      occupied,
    });

    for (const rect of occupied) {
      const overlaps =
        placed.x < rect.x + rect.width + 32 &&
        placed.x + 420 + 32 > rect.x &&
        placed.y < rect.y + rect.height + 44 &&
        placed.y + 300 + 44 > rect.y;
      expect(overlaps).toBe(false);
    }
    expect(isCardInsideViewportBounds(placed, 420, 300, bounds)).toBe(false);
  });

  it("honors measuredSizes in collectVisibleCanvasObstacles and supports avoidSingleOverlap in placeBatchCardsInGrid", () => {
    const scene: CanvasChildPlacementScene = {
      instances: [],
      images: [],
      basicNodes: [
        {
          id: "tall-doc",
          kind: "text",
          title: "Tall Doc",
          x: 100,
          y: 100,
          width: 320,
          height: 240,
        },
      ],
      measuredSizes: new Map([["tall-doc", { width: 420, height: 780 }]]),
    };
    const obstacles = collectVisibleCanvasObstacles(scene);
    expect(obstacles[0]).toEqual({ x: 100, y: 100, width: 420, height: 780 });

    const single = placeBatchCardsInGrid({
      origin: { x: 120, y: 120 },
      items: [{ width: 320, height: 240 }],
      obstacles,
      avoidSingleOverlap: true,
    });
    expect(single[0]!.x).toBeGreaterThanOrEqual(100 + 420 + 48);
  });

  it("enforces Creation Zone floor (x>=80, y>=80) and horizontal Right-Wing clearance for webpages in placeCardInViewport", () => {
    // User panned over negative Moodboard / Top Design System Shelf coordinates and hit manual '+'
    const placedFromNegative = placeCardInViewport({
      bounds: { left: -600, top: -800, right: 600, bottom: 500 },
      center: { x: -100, y: -200 },
      width: 460,
      height: 300,
      occupied: [],
      zoneFloor: { minX: 80, minY: 80 },
    });
    expect(placedFromNegative.x).toBeGreaterThanOrEqual(80);
    expect(placedFromNegative.y).toBeGreaterThanOrEqual(80);

    // Packed viewport with 4000px-tall webpages: manual webpage MUST scan rightward at y=80, never drop below y=4000
    const tallOccupied = [
      { x: 80, y: 80, width: 640, height: 4000 },
      { x: 752, y: 80, width: 640, height: 4000 },
    ];
    const placedPage = placeCardInViewport({
      bounds: { left: 80, top: 80, right: 1400, bottom: 900 },
      center: { x: 700, y: 400 },
      width: 534,
      height: 300,
      occupied: tallOccupied,
      zoneFloor: { minX: 80, minY: 80 },
      preserveBottomClearance: true,
    });
    expect(placedPage.y).toBe(80);
    expect(placedPage.x).toBeGreaterThanOrEqual(752 + 640 + 32);
  });
});
