import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CANVAS_GAP_X,
  CANVAS_GAP_Y,
  CREATION_ORIGIN_X,
  CREATION_ORIGIN_Y,
  DESIGN_SYSTEM_SHELF_BOTTOM_Y,
  DESIGN_SYSTEM_SHELF_GAP_X,
  computeCreationZonePlacement,
} from "@loom/contracts/canvas-layout";
import type { LoomCanvasRecord } from "@loom/contracts/ipc";
import { describe, expect, it } from "vitest";
import { applyQueuedOp, LoomCanvasStore } from "./canvas-store.js";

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

  it("auto-heals stale orphaned ai-* generating cards on read while keeping fresh ones running", async () => {
    const root = mkdtempSync(join(tmpdir(), "loom-canvas-heal-"));
    try {
      const store = new LoomCanvasStore(() => root);
      const staleAt = Date.now() - 10 * 60 * 1000;
      const freshAt = Date.now() - 5_000;
      await store.patchCanvasState({
        agentId: "space::bot",
        projectId: "default",
        changes: {
          workbenchBasicNodes: [
            {
              id: "basic-page-stale",
              kind: "page",
              title: "旧中断网页",
              generation: {
                requestId: "ai-basic-page-stale",
                status: "running",
                startedAt: staleAt,
              },
            },
            {
              id: "basic-page-fresh",
              kind: "page",
              title: "正在生成的网页",
              generation: {
                requestId: "ai-basic-page-fresh",
                status: "running",
                startedAt: freshAt,
              },
            },
          ],
        },
        base: {},
        expectedRevision: 0,
      });

      const snap = await store.getCanvasState("space::bot", "default");
      const nodes = snap.state.workbenchBasicNodes as Array<Record<string, unknown>>;
      expect(
        (nodes.find((n) => n.id === "basic-page-stale")?.generation as { status?: string })?.status,
      ).toBe("failed");
      expect(
        (nodes.find((n) => n.id === "basic-page-fresh")?.generation as { status?: string })?.status,
      ).toBe("running");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("places unparented AI ops inside a panned user viewport instead of jumping back to origin", () => {
    const state: LoomCanvasRecord = {
      workbenchViewport: { x: -5289.7, y: -1105.1, scale: 0.4817 },
      workbenchInstances: [{ id: "visual-dog", kind: "visual", x: 11562, y: 2491 }],
      workbenchImages: [],
      workbenchBasicNodes: [],
      workbenchEdges: [],
    };

    const next = applyQueuedOp(state, {
      type: "add-text",
      id: "ai-note-1",
      title: "镜头说明",
      text: "柔和日光人像",
    });
    expect(next).not.toBeNull();
    const nodes = (next?.workbenchBasicNodes ?? []) as Array<{ id: string; x: number; y: number }>;
    const added = nodes.find((node) => node.id === "ai-note-1");
    expect(added).toBeDefined();
    expect(added!.x).toBeGreaterThan(10500);
    expect(added!.x).toBeLessThan(14500);
    expect(added!.y).toBeGreaterThan(2000);
    expect(added!.y).toBeLessThan(4200);
  });

  it("keeps collected image prompts empty unless explicitly provided and links upstream browser edges", () => {
    const state: LoomCanvasRecord = {
      workbenchBasicNodes: [
        { id: "basic-browser-1", kind: "browser", x: 100, y: 120, width: 640, height: 460 },
      ],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [],
    };

    const collected = applyQueuedOp(state, {
      type: "add-image",
      id: "collected-img-1",
      file: "inputs/collected/courtyard.png",
      title: "Suzhou Museum I.M. Pei courtyard的搜索结果_百度",
      upstreamNodeId: "basic-browser-1",
    });
    expect(collected).not.toBeNull();
    const collectedImages = (collected?.workbenchImages ?? []) as Array<Record<string, unknown>>;
    expect(collectedImages).toHaveLength(1);
    expect(collectedImages[0]?.title).toBe("Suzhou Museum I.M. Pei courtyard的搜索结果_百度");
    expect(collectedImages[0]?.prompt).toBe("");
    const edges = (collected?.workbenchEdges ?? []) as Array<{ source?: string; target?: string }>;
    expect(edges).toContainEqual(
      expect.objectContaining({ source: "basic-browser-1", target: "collected-img-1" }),
    );

    const generated = applyQueuedOp(collected!, {
      type: "add-image",
      id: "gen-img-1",
      file: "outputs/gen.png",
      title: "Architecture",
      prompt: "Modern courtyard photography, daylight",
    });
    const generatedImages = (generated?.workbenchImages ?? []) as Array<Record<string, unknown>>;
    expect(generatedImages.find((img) => img.id === "gen-img-1")?.prompt).toBe(
      "Modern courtyard photography, daylight",
    );
  });

  it("sizes portrait videos accurately by aspectRatio, pushes lower bands down when a webpage grows, and preserves workflow edges in auto-layout", () => {
    // 1. Portrait 9:16 video reserves vertical aspect dimensions immediately
    const withVideo = applyQueuedOp(
      { workbenchBasicNodes: [], workbenchImages: [], workbenchEdges: [] },
      { type: "add-video", id: "vid-portrait", file: "outputs/v.mp4", aspectRatio: "9:16" },
    );
    const vidNode = ((withVideo?.workbenchBasicNodes ?? []) as Array<Record<string, unknown>>)[0];
    expect(vidNode?.width).toBe(270);
    expect(vidNode?.height).toBe(480);

    // 2. Webpage height expansion via update-card pushes colliding lower flow band intact downward
    const twoBandState: LoomCanvasRecord = {
      workbenchBasicNodes: [
        {
          id: "page-1",
          kind: "page",
          x: 80,
          y: 80,
          width: 640,
          height: 400,
          chatSyncZone: "creation",
        },
        {
          id: "band2-a",
          kind: "text",
          x: 80,
          y: 580,
          width: 420,
          height: 300,
          chatSyncZone: "creation",
        },
        {
          id: "band2-b",
          kind: "text",
          x: 596,
          y: 580,
          width: 420,
          height: 300,
          chatSyncZone: "creation",
        },
      ],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [{ id: "e-b2", source: "band2-a", target: "band2-b" }],
    };
    const expanded = applyQueuedOp(twoBandState, {
      type: "update-card",
      id: "page-1",
      height: 1600,
    });
    const expandedNodes = (expanded?.workbenchBasicNodes ?? []) as Array<{
      id: string;
      x: number;
      y: number;
      height: number;
    }>;
    const band2A = expandedNodes.find((n) => n.id === "band2-a")!;
    const band2B = expandedNodes.find((n) => n.id === "band2-b")!;
    // Both cards in Band 2 move down together keeping their horizontal alignment and clearing page-1 + gap
    expect(band2A.y).toBeGreaterThanOrEqual(80 + 1600 + CANVAS_GAP_Y);
    expect(band2B.y).toBe(band2A.y);

    // 3. Backend auto-layout uses Flow-Band Matrix: preserves Left->Right edges & top-aligned spine
    const messyFlow: LoomCanvasRecord = {
      workbenchBasicNodes: [
        {
          id: "brief",
          kind: "text",
          x: 900,
          y: 600,
          width: 460,
          height: 320,
          chatSyncZone: "creation",
        },
        {
          id: "web-final",
          kind: "page",
          x: 100,
          y: 100,
          width: 640,
          height: 1400,
          chatSyncZone: "creation",
        },
      ],
      workbenchImages: [
        { id: "poster-1", x: 1200, y: 80, width: 320, height: 320, chatSyncZone: "creation" },
        { id: "poster-2", x: 1200, y: 500, width: 320, height: 320, chatSyncZone: "creation" },
      ],
      workbenchInstances: [],
      workbenchEdges: [
        { id: "e1", source: "brief", target: "poster-1" },
        { id: "e2", source: "brief", target: "poster-2" },
        { id: "e3", source: "poster-1", target: "web-final" },
        { id: "e4", source: "poster-2", target: "web-final" },
      ],
    };
    const laidOut = applyQueuedOp(messyFlow, { type: "auto-layout" });
    const laidBasic = (laidOut?.workbenchBasicNodes ?? []) as Array<{
      id: string;
      x: number;
      y: number;
    }>;
    const laidImages = (laidOut?.workbenchImages ?? []) as Array<{
      id: string;
      x: number;
      y: number;
    }>;
    const briefPos = laidBasic.find((n) => n.id === "brief")!;
    const p1Pos = laidImages.find((n) => n.id === "poster-1")!;
    const p2Pos = laidImages.find((n) => n.id === "poster-2")!;
    const webPos = laidBasic.find((n) => n.id === "web-final")!;

    expect(briefPos.x).toBeLessThan(p1Pos.x);
    expect(p1Pos.x).toBe(p2Pos.x);
    expect(p1Pos.y).toBeLessThan(p2Pos.y);
    expect(p1Pos.x).toBeLessThan(webPos.x);
    // Strict top-aligned spine across all three workflow stages
    expect(briefPos.y).toBe(p1Pos.y);
    expect(p1Pos.y).toBe(webPos.y);
  });

  it("reuses existing design-system cards by designSystemId, places new ones on the Top Shelf centered over target, and replaces stale design-system edges on re-bind", () => {
    const initial: LoomCanvasRecord = {
      workbenchBasicNodes: [
        {
          id: "manual-ds-a",
          kind: "design-system",
          designSystemId: "ds-alpha",
          title: "Alpha System",
          x: 100,
          y: 120,
          width: 860,
          height: 980,
        },
        {
          id: "page-1",
          kind: "page",
          title: "Landing A",
          x: 1200,
          y: 120,
          width: 640,
          height: 900,
        },
        {
          id: "page-2",
          kind: "page",
          title: "Landing B",
          x: 3200,
          y: 120,
          width: 640,
          height: 900,
        },
      ],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [],
    };

    // 1. Linking ds-alpha to page-1 MUST reuse the user's existing manual-ds-a node (no duplicate!)
    const afterAlpha = applyQueuedOp(initial, {
      type: "add-design-system",
      designSystemId: "ds-alpha",
      title: "Alpha System",
      targetCardIds: ["page-1"],
      replaceDesignSystemEdges: true,
    });
    const nodesAfterAlpha = (afterAlpha?.workbenchBasicNodes ?? []) as Array<{
      id: string;
      kind: string;
      designSystemId?: string;
    }>;
    const edgesAfterAlpha = (afterAlpha?.workbenchEdges ?? []) as Array<{
      source: string;
      target: string;
    }>;
    expect(nodesAfterAlpha.filter((n) => n.kind === "design-system")).toHaveLength(1);
    expect(edgesAfterAlpha).toContainEqual(
      expect.objectContaining({ source: "manual-ds-a", target: "page-1" }),
    );

    // 2. Adding a brand-new ds-beta for page-2 places ds-beta on the Top Design System Shelf centered over page-2
    const afterBeta = applyQueuedOp(afterAlpha!, {
      type: "add-design-system",
      designSystemId: "ds-beta",
      title: "Beta System",
      targetCardIds: ["page-2"],
      replaceDesignSystemEdges: true,
    });
    const nodesAfterBeta = (afterBeta?.workbenchBasicNodes ?? []) as Array<{
      id: string;
      kind: string;
      designSystemId?: string;
      x: number;
      y: number;
    }>;
    const dsBetaNode = nodesAfterBeta.find((n) => n.designSystemId === "ds-beta");
    expect(dsBetaNode).toBeDefined();
    expect(dsBetaNode!.x).toBe(Math.round((3200 + 3840) / 2 - 860 / 2));
    expect(dsBetaNode!.y).toBe(DESIGN_SYSTEM_SHELF_BOTTOM_Y - 980);

    // 3. Re-binding page-1 to ds-beta cleanly removes manual-ds-a -> page-1 and links ds-beta -> page-1
    const afterSwitch = applyQueuedOp(afterBeta!, {
      type: "add-design-system",
      designSystemId: "ds-beta",
      title: "Beta System",
      targetCardIds: ["page-1"],
      replaceDesignSystemEdges: true,
    });
    const edgesAfterSwitch = (afterSwitch?.workbenchEdges ?? []) as Array<{
      source: string;
      target: string;
    }>;
    expect(edgesAfterSwitch).not.toContainEqual(
      expect.objectContaining({ source: "manual-ds-a", target: "page-1" }),
    );
    expect(edgesAfterSwitch).toContainEqual(
      expect.objectContaining({ source: dsBetaNode!.id, target: "page-1" }),
    );
    expect(edgesAfterSwitch).toContainEqual(
      expect.objectContaining({ source: dsBetaNode!.id, target: "page-2" }),
    );
  });

  it("keeps new Design System cards on the Top Shelf even next to packed 4000px-tall webpages, and scans horizontally without colliding", () => {
    const initial: LoomCanvasRecord = {
      workbenchBasicNodes: [
        { id: "tall-1", kind: "page", title: "Page 1", x: 80, y: 80, width: 640, height: 4000 },
        { id: "tall-2", kind: "page", title: "Page 2", x: 760, y: 80, width: 640, height: 3900 },
        { id: "tall-3", kind: "page", title: "Page 3", x: 1440, y: 80, width: 640, height: 4100 },
        { id: "tall-4", kind: "page", title: "Page 4", x: 2120, y: 80, width: 640, height: 900 },
      ],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [],
    };

    const withFirstDs = applyQueuedOp(initial, {
      type: "add-design-system",
      designSystemId: "ds-four",
      title: "System Four",
      targetCardIds: ["tall-4"],
    });
    const nodes1 = (withFirstDs?.workbenchBasicNodes ?? []) as Array<{
      id: string;
      kind: string;
      designSystemId?: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    const dsFour = nodes1.find((n) => n.designSystemId === "ds-four")!;
    expect(dsFour).toBeDefined();
    expect(dsFour.y).toBe(DESIGN_SYSTEM_SHELF_BOTTOM_Y - 980);
    expect(dsFour.y + dsFour.height).toBe(DESIGN_SYSTEM_SHELF_BOTTOM_Y);
    expect(dsFour.x).toBe(Math.round((2120 + 2760) / 2 - 860 / 2));

    // Adding a second Design System targeting tall-3 (whose center-aligned slot overlaps dsFour) shifts cleanly horizontally on the Top Shelf
    const withSecondDs = applyQueuedOp(withFirstDs!, {
      type: "add-design-system",
      designSystemId: "ds-three",
      title: "System Three",
      targetCardIds: ["tall-3"],
    });
    const nodes2 = (withSecondDs?.workbenchBasicNodes ?? []) as Array<{
      id: string;
      kind: string;
      designSystemId?: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    const dsThree = nodes2.find((n) => n.designSystemId === "ds-three")!;
    expect(dsThree).toBeDefined();
    expect(dsThree.y).toBe(DESIGN_SYSTEM_SHELF_BOTTOM_Y - 980);
    const horizontalClearance =
      dsThree.x < dsFour.x
        ? dsFour.x - (dsThree.x + dsThree.width)
        : dsThree.x - (dsFour.x + dsFour.width);
    expect(horizontalClearance).toBeGreaterThanOrEqual(DESIGN_SYSTEM_SHELF_GAP_X);
  });

  it("ignores Top Shelf Design System cards in Creation Zone frontier and places DS-derived cards below in Creation Zone", () => {
    const shelfDs = {
      id: "ds-top",
      kind: "design-system",
      chatSyncZone: "creation",
      x: CREATION_ORIGIN_X,
      y: DESIGN_SYSTEM_SHELF_BOTTOM_Y - 980,
      width: 860,
      height: 980,
    };

    const standalonePos = computeCreationZonePlacement(
      { basicNodes: [shelfDs], images: [], instances: [], edges: [] },
      { width: 534, height: 300 },
      { artifactGroup: "page" },
    );
    expect(standalonePos.x).toBe(CREATION_ORIGIN_X);
    expect(standalonePos.y).toBe(CREATION_ORIGIN_Y);

    const derivedPos = computeCreationZonePlacement(
      { basicNodes: [shelfDs], images: [], instances: [], edges: [] },
      { width: 534, height: 300 },
      { upstreamNodeId: "ds-top", artifactGroup: "page" },
    );
    expect(derivedPos.x).toBe(CREATION_ORIGIN_X);
    expect(derivedPos.y).toBe(CREATION_ORIGIN_Y);
  });

  it("moves Design System cards to the Top Shelf during backend organize-canvas", () => {
    const state: LoomCanvasRecord = {
      workbenchBasicNodes: [
        {
          id: "ds-misplaced",
          kind: "design-system",
          chatSyncZone: "creation",
          x: 80,
          y: 4200,
          width: 860,
          height: 980,
        },
        {
          id: "web-1",
          kind: "page",
          chatSyncZone: "creation",
          x: 80,
          y: 80,
          width: 640,
          height: 1800,
        },
      ],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [{ id: "e-ds", source: "ds-misplaced", target: "web-1" }],
    };

    const organized = applyQueuedOp(state, { type: "auto-layout", mode: "flow" });
    expect(organized).not.toBeNull();
    const nodes = (organized!.workbenchBasicNodes ?? []) as Array<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    const ds = nodes.find((n) => n.id === "ds-misplaced")!;
    const web = nodes.find((n) => n.id === "web-1")!;
    expect(web.x).toBe(CREATION_ORIGIN_X);
    expect(web.y).toBe(CREATION_ORIGIN_Y);
    expect(ds.y + ds.height).toBe(DESIGN_SYSTEM_SHELF_BOTTOM_Y);
  });

  it("keeps 4+ tall monolith webpages horizontal at y=80 in both flow and type auto-layout modes", () => {
    const baseState: LoomCanvasRecord = {
      workbenchBasicNodes: [
        { id: "deck-1", kind: "page", chatSyncZone: "creation", x: 80, y: 80, width: 534, height: 300 },
        { id: "web-1", kind: "page", chatSyncZone: "creation", x: 700, y: 80, width: 640, height: 4000 },
        { id: "web-2", kind: "page", chatSyncZone: "creation", x: 1400, y: 80, width: 640, height: 1800 },
        { id: "web-3", kind: "page", chatSyncZone: "creation", x: 80, y: 4200, width: 640, height: 3800 },
      ],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [],
    };

    for (const mode of ["flow", "type"] as const) {
      const organized = applyQueuedOp(baseState, { type: "auto-layout", mode });
      expect(organized).not.toBeNull();
      const nodes = (organized!.workbenchBasicNodes ?? []) as Array<{
        id: string;
        x: number;
        y: number;
        width: number;
      }>;
      expect(nodes).toHaveLength(4);
      for (const n of nodes) {
        expect(n.y).toBe(CREATION_ORIGIN_Y);
      }
      const sorted = [...nodes].sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i += 1) {
        expect(sorted[i]!.x).toBeGreaterThan(sorted[i - 1]!.x + sorted[i - 1]!.width);
      }
    }
  });
});
