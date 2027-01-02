import type {
  PromptGalleryFacetsResponse,
  PromptGalleryListItem,
} from "@designpod/canvas-contracts/inspiration";
import { describe, expect, it } from "vitest";
import { buildFacetShardQueue } from "./facet-shard-queue";
import {
  cameraZoomToColumns,
  clampCameraToWall,
  columnsToCameraZoom,
  computeSolidWallLayout,
  forEachVisibleLayoutTile,
  hitTestLayoutTiles,
  parseAspectRatio,
  permuteChunkItemIndex,
} from "./layout-engine";
import { GallerySpringAnimator, hitTestAnimatedTiles } from "./spring-animator";
import { computeOpticalCurvature, mapCurvedScreenToSource } from "./webgl-curved-lens";

function makeItem(id: string, aspect = "3:4"): PromptGalleryListItem {
  return {
    id,
    source: "test",
    url: `https://example.com/${id}`,
    title: `Poster ${id}`,
    prompt: null,
    model: null,
    tags: [],
    thumbnailUrl: `https://assets.bezier.top/test/${id}.webp`,
    author: null,
    aspect,
    palette: [{ hex: "#1f2937", pct: 60 }],
  };
}

const SHARD_FACETS: PromptGalleryFacetsResponse = {
  sources: [],
  models: [],
  tags: [],
  purposes: [
    { value: "poster", count: 500 },
    { value: "fashion", count: 400 },
  ],
  styles: [
    { value: "photo", count: 600 },
    { value: "3d", count: 300 },
  ],
  aspects: [{ value: "portrait", count: 700 }],
  tones: [
    { value: "light", count: 400 },
    { value: "dark", count: 500 },
  ],
  hues: [
    { value: "red", count: 200 },
    { value: "blue", count: 200 },
  ],
};

describe("visual-zoom solid edge-to-edge wall engine", () => {
  it("parses standard, Chinese, and invalid aspect ratios safely", () => {
    expect(parseAspectRatio("16:9")).toBeCloseTo(1.65, 2);
    expect(parseAspectRatio("3:4")).toBeCloseTo(0.75, 3);
    expect(parseAspectRatio("方图")).toBe(1);
    expect(parseAspectRatio("横图")).toBeCloseTo(4 / 3, 3);
    expect(parseAspectRatio("竖图")).toBeCloseTo(0.75, 3);
    expect(parseAspectRatio(null)).toBe(0.8);
    expect(parseAspectRatio("invalid")).toBe(0.8);
  });

  it("packs 2,560 items into a seamless infinite chunk with bijective chunk shuffling and zero-corner WebGL lens", () => {
    const items = Array.from({ length: 2560 }, (_, i) =>
      makeItem(`item-${i}`, i % 3 === 0 ? "3:4" : i % 3 === 1 ? "1:1" : "4:3"),
    );
    const layout = computeSolidWallLayout(items);
    expect(layout.tiles).toHaveLength(2560);
    expect(layout.infiniteWrap).toBe(true);
    expect(layout.chunkWidth).toBeGreaterThan(10_000);
    expect(layout.chunkHeight).toBeGreaterThan(8_000);

    // Infinite wrap allows unbounded panning in all 4 directions
    const panned = clampCameraToWall(
      { x: -999999, y: 888888, zoom: 0.001 },
      layout.bounds,
      1440,
      900,
      true,
    );
    expect(panned.x).toBe(-999999);
    expect(panned.y).toBe(888888);

    // Bijective chunk permutation covers every item exactly once in a scrambled order
    const seen = new Set<number>();
    for (let i = 0; i < 60; i += 1) {
      seen.add(permuteChunkItemIndex(i, 60, 1, -2));
    }
    expect(seen.size).toBe(60);

    // Sheet-coherent bijection for large Atlas catalogs (non-multiple of 256):
    // covers every item [0..N-1] exactly once AND maps any 256-slot block into a single Atlas sheet
    const largeTotal = 2531;
    const seenLarge = new Set<number>();
    for (let i = 0; i < largeTotal; i += 1) {
      const mapped = permuteChunkItemIndex(i, largeTotal, 0, -1);
      expect(mapped).toBeGreaterThanOrEqual(0);
      expect(mapped).toBeLessThan(largeTotal);
      seenLarge.add(mapped);
    }
    expect(seenLarge.size).toBe(largeTotal);
    const firstBlockSheets = new Set<number>();
    for (let i = 0; i < 256; i += 1) {
      firstBlockSheets.add(Math.floor(permuteChunkItemIndex(i, largeTotal, 0, -1) / 256));
    }
    expect(firstBlockSheets.size).toBe(1);

    // Locked-column streaming mode keeps already-placed tiles at exact bit-for-bit identical
    // coordinates when new items append (zero layout jump on pagination)
    const batch1 = items.slice(0, 60);
    const batch2 = items.slice(0, 360);
    const l1 = computeSolidWallLayout(batch1, { lockedCols: 18, infiniteWrap: false });
    const l2 = computeSolidWallLayout(batch2, { lockedCols: 18, infiniteWrap: false });
    expect(l1.infiniteWrap).toBe(false);
    expect(l2.infiniteWrap).toBe(false);
    for (let i = 0; i < batch1.length; i += 1) {
      expect(l2.tiles[i]?.x).toBe(l1.tiles[i]?.x);
      expect(l2.tiles[i]?.y).toBe(l1.tiles[i]?.y);
      expect(l2.tiles[i]?.w).toBe(l1.tiles[i]?.w);
      expect(l2.tiles[i]?.h).toBe(l1.tiles[i]?.h);
    }

    // O(log N) spatial culling & hit testing match brute-force bounds on 2,560-tile walls
    // AND 16x16 sheet-block clustering keeps a wide 24-col viewport inside <= 6 Atlas sheets
    const culledIds = new Set<string>();
    const culledSheets = new Set<number>();
    forEachVisibleLayoutTile(layout, -3000, 3000, -1800, 1800, (t) => {
      culledIds.add(t.id);
      culledSheets.add(Math.floor(t.index / 256));
    });
    const bruteIds = new Set(
      layout.tiles
        .filter((t) => t.x + t.w >= -3000 && t.x <= 3000 && t.y + t.h >= -1800 && t.y <= 1800)
        .map((t) => t.id),
    );
    expect(culledIds).toEqual(bruteIds);
    expect(culledSheets.size).toBeLessThanOrEqual(6);
    expect(culledSheets.has(0)).toBe(true);
    for (const col of layout.colTiles) {
      for (let i = 1; i < col.length; i += 1) {
        expect(col[i]!.y).toBeGreaterThanOrEqual(col[i - 1]!.y);
      }
    }
    const sampleTile = layout.tiles[1234]!;
    expect(
      hitTestLayoutTiles(
        layout,
        sampleTile.x + sampleTile.w * 0.5,
        sampleTile.y + sampleTile.h * 0.5,
      )?.id,
    ).toBe(sampleTile.id);

    // WebGL optical curvature is 0 when zoomed close (<= 7 cols) and subtle (<= 0.13) at 40 cols,
    // and keeps all 4 screen corners strictly inside [0, vpW] x [0, vpH] (zero white corners!)
    expect(computeOpticalCurvature(4, true)).toBe(0);
    const maxCurve = computeOpticalCurvature(40, true);
    expect(maxCurve).toBeGreaterThan(0.1);
    expect(maxCurve).toBeLessThanOrEqual(0.13);
    for (const [sx, sy] of [
      [0, 0],
      [1440, 0],
      [0, 900],
      [1440, 900],
    ] as const) {
      const mapped = mapCurvedScreenToSource(sx, sy, 1440, 900, maxCurve);
      expect(mapped.srcX).toBeGreaterThanOrEqual(-0.01);
      expect(mapped.srcX).toBeLessThanOrEqual(1440.01);
      expect(mapped.srcY).toBeGreaterThanOrEqual(-0.01);
      expect(mapped.srcY).toBeLessThanOrEqual(900.01);
    }
  });

  it("round-trips camera zoom and equivalent column count cleanly across 3..40", () => {
    for (const cols of [3, 4, 12, 24, 40]) {
      const z = columnsToCameraZoom(cols, 1280);
      expect(cameraZoomToColumns(z, 1280)).toBe(cols);
    }
  });

  it("shards unselected facet dimensions while preserving actively selected filters", () => {
    const shards = buildFacetShardQueue({ purpose: "poster" }, SHARD_FACETS);
    expect(shards.length).toBeGreaterThan(6);
    for (const s of shards) {
      expect(s.filter.purpose).toBe("poster");
    }
  });

  it("drops hue and tone shards while a picked color ranks the results", () => {
    const shards = buildFacetShardQueue({ colorActive: true }, SHARD_FACETS);
    expect(shards.length).toBeGreaterThan(0);
    for (const s of shards) {
      expect(s.filter.hue).toBeUndefined();
      expect(s.filter.tone).toBeUndefined();
    }
  });
});

describe("GallerySpringAnimator 2D world transitions", () => {
  it("runs 2D FLIP glide for matched tiles and radial scatter for unmatched tiles", () => {
    const animator = new GallerySpringAnimator();
    const initialItems = [makeItem("a"), makeItem("b"), makeItem("c"), makeItem("d")];
    const initialMap = new Map(initialItems.map((it) => [it.id, it]));
    const initialLayout = computeSolidWallLayout(initialItems);
    const view = {
      minX: -2000,
      minY: -2000,
      maxX: 2000,
      maxY: 2000,
      centerX: 0,
      centerY: 0,
      radius: 1500,
    };

    animator.applyTiles(initialLayout.tiles, initialMap, "instant", view);

    const nextItems = [makeItem("d"), makeItem("b"), makeItem("e")];
    const nextMap = new Map(nextItems.map((it) => [it.id, it]));
    const nextLayout = computeSolidWallLayout(nextItems);
    animator.applyTiles(nextLayout.tiles, nextMap, "filter", view);

    expect(animator.getTile("a")?.phase).toBe("exiting");
    expect(animator.getTile("c")?.phase).toBe("exiting");
    expect(animator.getTile("b")?.phase).toBe("active");
    expect(animator.getTile("e")?.phase).toBe("entering");

    let active = true;
    for (let f = 0; f < 140 && active; f += 1) {
      active = animator.step(16);
    }

    expect(active).toBe(false);
    expect(animator.getTile("a")).toBeUndefined();
    expect(animator.getTile("c")).toBeUndefined();
    expect(animator.getTile("e")?.phase).toBe("active");
    const targetD = nextLayout.byId.get("d");
    expect(targetD).toBeDefined();
    if (targetD) {
      const hit = hitTestAnimatedTiles(
        animator,
        targetD.x + targetD.w * 0.5,
        targetD.y + targetD.h * 0.5,
      );
      expect(hit?.id).toBe("d");
    }
  });
});
