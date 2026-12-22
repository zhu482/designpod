import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CANVAS_GAP_X,
  CANVAS_GAP_Y,
  CREATION_ORIGIN_X,
  CREATION_ORIGIN_Y,
  computeCreationZonePlacement,
  DESIGN_SYSTEM_SHELF_BOTTOM_Y,
  DESIGN_SYSTEM_SHELF_GAP_X,
} from "@designpod/canvas-contracts/canvas-layout";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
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

  it("keeps long-running ai-* cards alive when tracked in-process or refreshed by heartbeat", async () => {
    const root = mkdtempSync(join(tmpdir(), "loom-canvas-live-"));
    try {
      const store = new LoomCanvasStore(() => root);
      const staleAt = Date.now() - 10 * 60 * 1000;
      await store.patchCanvasState({
        agentId: "space::bot",
        projectId: "default",
        changes: {
          workbenchBasicNodes: [
            {
              id: "basic-page-tracked",
              kind: "page",
              title: "长耗时运行中网页",
              generation: {
                requestId: "ai-basic-page-tracked",
                status: "running",
                startedAt: staleAt,
              },
            },
            {
              id: "basic-page-heartbeat",
              kind: "page",
              title: "心跳续命网页",
              generation: {
                requestId: "ai-basic-page-heartbeat",
                status: "running",
                startedAt: staleAt,
              },
            },
          ],
        },
        base: {},
        expectedRevision: 0,
      });

      const release = store.trackActiveAiGeneration("space::bot", "default", "basic-page-tracked");
      await store.touchAiGenerationHeartbeat("space::bot", "default", "basic-page-heartbeat");

      const whileActive = await store.getCanvasState("space::bot", "default");
      const activeNodes = whileActive.state.workbenchBasicNodes as Array<Record<string, unknown>>;
      expect(
        (
          activeNodes.find((n) => n.id === "basic-page-tracked")?.generation as {
            status?: string;
          }
        )?.status,
      ).toBe("running");
      expect(
        (
          activeNodes.find((n) => n.id === "basic-page-heartbeat")?.generation as {
            status?: string;
          }
        )?.status,
      ).toBe("running");

      release();
      const afterRelease = await store.getCanvasState("space::bot", "default");
      const afterNodes = afterRelease.state.workbenchBasicNodes as Array<Record<string, unknown>>;
      expect(
        (
          afterNodes.find((n) => n.id === "basic-page-tracked")?.generation as {
            status?: string;
          }
        )?.status,
      ).toBe("failed");
      expect(
        (
          afterNodes.find((n) => n.id === "basic-page-heartbeat")?.generation as {
            status?: string;
          }
        )?.status,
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
        {
          id: "deck-1",
          kind: "page",
          chatSyncZone: "creation",
          x: 80,
          y: 80,
          width: 534,
          height: 300,
        },
        {
          id: "web-1",
          kind: "page",
          chatSyncZone: "creation",
          x: 700,
          y: 80,
          width: 640,
          height: 4000,
        },
        {
          id: "web-2",
          kind: "page",
          chatSyncZone: "creation",
          x: 1400,
          y: 80,
          width: 640,
          height: 1800,
        },
        {
          id: "web-3",
          kind: "page",
          chatSyncZone: "creation",
          x: 80,
          y: 4200,
          width: 640,
          height: 3800,
        },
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

  it("replays live 40-card board: new presentation opens on the Right Frontier without pile-diving, webpage extends +200px, and new images form a fresh 48px frontier grid", () => {
    const tidyState: LoomCanvasRecord = {
      workbenchViewport: { x: -2400, y: 200, scale: 0.3 },
      workbenchBasicNodes: [
        {
          id: "basic-text-1",
          kind: "text",
          chatSyncZone: "creation",
          x: 80,
          y: 80,
          width: 460,
          height: 340,
        },
        {
          id: "ds-craft",
          kind: "design-system",
          chatSyncZone: "creation",
          x: 9144,
          y: -1040,
          width: 860,
          height: 980,
        },
        {
          id: "deck-1",
          kind: "page",
          artifactFormat: "presentation",
          chatSyncZone: "creation",
          x: 9307,
          y: 80,
          width: 534,
          height: 300,
        },
        {
          id: "web-1",
          kind: "page",
          artifactFormat: "html",
          chatSyncZone: "creation",
          x: 9889,
          y: 80,
          width: 534,
          height: 2901,
        },
        {
          id: "web-2",
          kind: "page",
          artifactFormat: "html",
          chatSyncZone: "creation",
          x: 10471,
          y: 80,
          width: 534,
          height: 1449,
        },
        {
          id: "web-3",
          kind: "page",
          artifactFormat: "html",
          chatSyncZone: "creation",
          x: 11053,
          y: 80,
          width: 534,
          height: 2802,
        },
      ],
      workbenchImages: [
        { id: "img-cluster-1", x: 8219, y: 80, width: 420, height: 260, chatSyncZone: "creation" },
        { id: "img-cluster-2", x: 8687, y: 80, width: 420, height: 260, chatSyncZone: "creation" },
      ],
      workbenchInstances: [],
      workbenchEdges: [{ id: "e-craft-deck", source: "ds-craft", target: "deck-1" }],
    };

    // 1. Adding a new Presentation does NOT wedge backward behind 3 tall webpages — opens cleanly on the Right Frontier at +200px, y=80
    const afterPres = applyQueuedOp(tidyState, {
      type: "add-page",
      id: "deck-2",
      format: "presentation",
      file: "outputs/presentations/deck-2.html",
      width: 640,
      height: 360,
    });
    const presNode = (
      afterPres!.workbenchBasicNodes as Array<{ id: string; x: number; y: number }>
    ).find((n) => n.id === "deck-2")!;
    expect(presNode.x).toBe(11053 + 534 + 200);
    expect(presNode.y).toBe(CREATION_ORIGIN_Y);

    // 1b. Another Presentation in the active frontier batch joins deck-2's 48px frontier grid
    const afterPres3 = applyQueuedOp(afterPres!, {
      type: "add-page",
      id: "deck-3",
      format: "presentation",
      file: "outputs/presentations/deck-3.html",
      width: 640,
      height: 360,
    });
    const pres3 = (
      afterPres3!.workbenchBasicNodes as Array<{ id: string; x: number; y: number }>
    ).find((n) => n.id === "deck-3")!;
    expect(pres3.x).toBe(presNode.x + 640 + 48);
    expect(pres3.y).toBe(CREATION_ORIGIN_Y);

    // 2. Adding a new HTML webpage opens a fresh block +200px right of deck-3 at y=80
    const afterWeb = applyQueuedOp(afterPres3!, {
      type: "add-page",
      id: "web-4",
      format: "html",
      file: "outputs/pages/web-4.html",
      width: 534,
      height: 400,
    });
    const web4 = (
      afterWeb!.workbenchBasicNodes as Array<{ id: string; x: number; y: number }>
    ).find((n) => n.id === "web-4")!;
    expect(web4.y).toBe(CREATION_ORIGIN_Y);
    expect(web4.x).toBe(pres3.x + 640 + 200);

    // 3. Adding new images opens a fresh image frontier block +200px right of web-4 at y=80, and pairs cleanly with 48px spacing
    const afterImg = applyQueuedOp(afterWeb!, {
      type: "add-image",
      id: "img-cluster-3",
      file: "outputs/images/new.png",
      naturalWidth: 1024,
      naturalHeight: 768,
    });
    const img3 = (
      afterImg!.workbenchImages as Array<{ id: string; x: number; y: number; width: number }>
    ).find((i) => i.id === "img-cluster-3")!;
    expect(img3.y).toBe(CREATION_ORIGIN_Y);
    expect(img3.x).toBe(web4.x + 534 + 200);

    const afterImg4 = applyQueuedOp(afterImg!, {
      type: "add-image",
      id: "img-cluster-4",
      file: "outputs/images/new-2.png",
      naturalWidth: 1024,
      naturalHeight: 768,
    });
    const img4 = (afterImg4!.workbenchImages as Array<{ id: string; x: number; y: number }>).find(
      (i) => i.id === "img-cluster-4",
    )!;
    expect(img4.y).toBe(CREATION_ORIGIN_Y);
    expect(img4.x).toBe(img3.x + img3.width + 48);
  });

  it("auto-removes emptied organizationGroups & imageGroups on delete-card and heals pre-existing empty ghost groups on read", async () => {
    const stateWithGroups: LoomCanvasRecord = {
      workbenchBasicNodes: [
        { id: "web-target", kind: "page", x: 600, y: 80, width: 640, height: 400 },
      ],
      workbenchImages: [
        { id: "ref-a", path: "inputs/references/a.png", x: 100, y: 120 },
        { id: "ref-b", path: "inputs/references/b.png", x: 320, y: 120 },
      ],
      workbenchOrganizationGroups: [
        {
          id: "proc-moodboard-1",
          name: "风格参考 · Test",
          memberIds: ["ref-a"],
          x: 80,
          y: 80,
          width: 464,
          height: 200,
        },
      ],
      workbenchImageGroups: [
        {
          id: "img-group-1",
          memberIds: ["ref-b"],
          x: 80,
          y: 340,
          width: 420,
          height: 200,
        },
      ],
      workbenchEdges: [
        { id: "e-org", source: "proc-moodboard-1", target: "web-target" },
        { id: "e-img", source: "img-group-1", target: "web-target" },
      ],
    };

    const afterDeleteA = applyQueuedOp(stateWithGroups, { type: "delete", id: "ref-a" })!;
    expect(afterDeleteA.workbenchOrganizationGroups).toEqual([]);
    expect((afterDeleteA.workbenchEdges as Array<{ id: string }>).map((e) => e.id)).toEqual([
      "e-img",
    ]);

    const afterDeleteB = applyQueuedOp(afterDeleteA, { type: "delete", id: "ref-b" })!;
    expect(afterDeleteB.workbenchImageGroups).toEqual([]);
    expect(afterDeleteB.workbenchEdges).toEqual([]);

    // Pre-existing persisted canvas with 0-live-member ghost groups heals automatically on getCanvasState
    const root = mkdtempSync(join(tmpdir(), "loom-ghost-group-"));
    try {
      const store = new LoomCanvasStore(() => root);
      await store.patchCanvasState({
        agentId: "space::bot",
        projectId: "default",
        changes: {
          workbenchBasicNodes: [
            { id: "web-1", kind: "page", x: 600, y: 80, width: 640, height: 400 },
          ],
          workbenchImages: [],
          workbenchOrganizationGroups: [
            {
              id: "ghost-org-empty",
              name: "风格参考 · 纽约国际主义",
              memberIds: [],
              x: 80,
              y: 80,
              width: 464,
              height: 200,
            },
            {
              id: "ghost-org-missing-members",
              name: "风格参考 · 瑞士网格",
              memberIds: ["deleted-anchor-1", "deleted-anchor-2"],
              x: 80,
              y: 340,
              width: 464,
              height: 200,
            },
          ],
          workbenchEdges: [
            { id: "e-ghost-1", source: "ghost-org-empty", target: "web-1" },
            { id: "e-ghost-2", source: "ghost-org-missing-members", target: "web-1" },
          ],
        },
        base: {},
        expectedRevision: 0,
      });

      const healedSnap = await store.getCanvasState("space::bot", "default");
      expect(healedSnap.state.workbenchOrganizationGroups).toEqual([]);
      expect(healedSnap.state.workbenchEdges).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("resizes mismatched generating image and video placeholders via update-card without breaking scaled cards", () => {
    // 1. Streaming 320x240 generating placeholder updates to 3:4 aspect while generating, then exact pixels when ready
    const preCreated = applyQueuedOp(
      { workbenchBasicNodes: [], workbenchImages: [], workbenchEdges: [] },
      { type: "add-image", id: "img-poster", title: "现代设计史", status: "generating" },
    )!;
    const preImg = (preCreated.workbenchImages as Array<{ width: number; height: number }>)[0]!;
    expect(preImg).toMatchObject({ width: 320, height: 240 });

    const updatedAspect = applyQueuedOp(preCreated, {
      type: "update-card",
      id: "img-poster",
      status: "generating",
      aspectRatio: "3:4",
    })!;
    const aspectImg = (updatedAspect.workbenchImages as Array<Record<string, unknown>>)[0]!;
    expect(aspectImg).toMatchObject({ width: 270, height: 360, ratio: "3:4" });

    const finalized = applyQueuedOp(preCreated, {
      type: "update-card",
      id: "img-poster",
      status: "done",
      file: "outputs/poster.png",
      aspectRatio: "3:4",
      naturalWidth: 896,
      naturalHeight: 1200,
    })!;
    const readyImg = (finalized.workbenchImages as Array<Record<string, unknown>>)[0]!;
    expect(readyImg).toMatchObject({
      width: 269,
      height: 360,
      naturalWidth: 896,
      naturalHeight: 1200,
    });

    // 2. Updating a ready image whose custom scale matches the output aspect preserves the user's size
    const customScaled = applyQueuedOp(
      {
        workbenchBasicNodes: [],
        workbenchImages: [
          {
            id: "img-scaled",
            path: "outputs/v1.png",
            status: "ready",
            width: 540,
            height: 720,
            naturalWidth: 896,
            naturalHeight: 1200,
          },
        ],
        workbenchEdges: [],
      },
      {
        type: "update-card",
        id: "img-scaled",
        status: "done",
        file: "outputs/v2.png",
        naturalWidth: 896,
        naturalHeight: 1200,
      },
    )!;
    expect((customScaled.workbenchImages as Array<Record<string, unknown>>)[0]).toMatchObject({
      width: 540,
      height: 720,
    });

    // 3. Pre-created 16:9 video placeholder updated to 9:16 or 21:9 resizes cleanly
    const vidPlaceholder = applyQueuedOp(
      { workbenchBasicNodes: [], workbenchImages: [], workbenchEdges: [] },
      { type: "add-video", id: "vid-1", title: "竖版片", status: "generating" },
    )!;
    const vidPortrait = applyQueuedOp(vidPlaceholder, {
      type: "update-card",
      id: "vid-1",
      status: "done",
      file: "outputs/v.mp4",
      aspectRatio: "9:16",
    })!;
    expect((vidPortrait.workbenchBasicNodes as Array<Record<string, unknown>>)[0]).toMatchObject({
      width: 270,
      height: 480,
      videoAspect: "9:16",
    });
    const vidUltrawide = applyQueuedOp(vidPlaceholder, {
      type: "update-card",
      id: "vid-1",
      status: "generating",
      aspectRatio: "21:9",
    })!;
    expect((vidUltrawide.workbenchBasicNodes as Array<Record<string, unknown>>)[0]).toMatchObject({
      width: 560,
      height: 240,
      videoAspect: "21:9",
    });
  });

  it("supports resize, rename, duplicate, viewport, and view-settings queued ops", () => {
    const base: LoomCanvasRecord = {
      workbenchBasicNodes: [
        {
          id: "note-1",
          kind: "note",
          title: "原始便签",
          text: "内容",
          x: 100,
          y: 120,
          width: 320,
          height: 220,
        },
      ],
      workbenchImages: [
        {
          id: "img-1",
          title: "海报初稿",
          path: "outputs/images/a.png",
          x: 500,
          y: 120,
          width: 300,
          height: 400,
        },
      ],
      workbenchInstances: [],
      workbenchEdges: [],
    };

    const resized = applyQueuedOp(base, { type: "resize", id: "note-1", width: 480, height: 30 })!;
    expect((resized.workbenchBasicNodes as Array<Record<string, unknown>>)[0]).toMatchObject({
      width: 480,
      height: 80, // clamped to >= 80
    });

    const renamed = applyQueuedOp(resized, { type: "rename", id: "img-1", title: "海报终稿" })!;
    expect((renamed.workbenchImages as Array<Record<string, unknown>>)[0]).toMatchObject({
      title: "海报终稿",
    });

    const duplicated = applyQueuedOp(renamed, {
      type: "duplicate",
      id: "note-1",
      title: "便签副本",
      offsetX: 60,
      offsetY: 30,
    })!;
    const basicNodes = duplicated.workbenchBasicNodes as Array<Record<string, unknown>>;
    expect(basicNodes).toHaveLength(2);
    expect(basicNodes[1]).toMatchObject({
      title: "便签副本",
      x: 160,
      y: 150,
      width: 480,
    });
    expect(basicNodes[1]!.id).not.toBe("note-1");

    const withViewport = applyQueuedOp(duplicated, {
      type: "viewport",
      mode: "focus",
      nodeIds: ["note-1"],
      zoom: 5, // clamped to 3
      select: true,
    })!;
    const withSettings = applyQueuedOp(withViewport, {
      type: "view-settings",
      background: "grid",
      tone: "cool-gray",
      connectionsVisible: false,
    })!;
    const queue = withSettings.loomAiActionQueue as Array<Record<string, unknown>>;
    expect(queue).toHaveLength(2);
    expect(queue[0]).toMatchObject({
      type: "viewport",
      mode: "focus",
      nodeIds: ["note-1"],
      zoom: 3,
      select: true,
    });
    expect(queue[1]).toMatchObject({
      type: "view-settings",
      background: "grid",
      tone: "cool-gray",
      connectionsVisible: false,
    });
  });

  it("marks completed page cards artifact.status='ready' and keeps server-deleted keys absent during 3-way merge", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "loom-canvas-merge-"));
    try {
      const store = new LoomCanvasStore(() => tmpDir);
      const created = applyQueuedOp(
        {},
        {
          type: "add-page",
          id: "page-merge-1",
          title: "流式测试页",
          status: "generating",
          format: "html",
        },
      )!;
      const r1 = await store.patchCanvasState({
        agentId: "agent-1",
        projectId: "default",
        changes: created,
        base: {},
        expectedRevision: 0,
      });

      const completed = applyQueuedOp(r1.state, {
        type: "update-card",
        id: "page-merge-1",
        file: "outputs/pages/demo.html",
        status: "done",
      })!;
      const doneNode = (completed.workbenchBasicNodes as Array<Record<string, unknown>>)[0]!;
      expect(doneNode.artifact).toMatchObject({ status: "ready" });
      expect("generation" in doneNode).toBe(false);

      await store.patchCanvasState({
        agentId: "agent-1",
        projectId: "default",
        changes: { workbenchBasicNodes: completed.workbenchBasicNodes ?? [] },
        base: r1.state,
        expectedRevision: r1.revision,
      });

      // Concurrent browser PATCH updates height from stale r1 base (where generation was still running)
      const localNodes = (r1.state.workbenchBasicNodes as Array<Record<string, unknown>>).map(
        (n) => ({ ...n, height: 1420 }),
      );
      const merged = await store.patchCanvasState({
        agentId: "agent-1",
        projectId: "default",
        changes: { workbenchBasicNodes: localNodes },
        base: r1.state,
        expectedRevision: r1.revision,
      });
      const finalNode = (merged.state.workbenchBasicNodes as Array<Record<string, unknown>>)[0]!;
      expect(finalNode.height).toBe(1420);
      expect(finalNode.projectFilePath).toBe("outputs/pages/demo.html");
      expect(finalNode.artifact).toMatchObject({ status: "ready" });
      expect("generation" in finalNode).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("creates Chat presentation cards at canonical 534x300 size with zero dimension drift across generating -> done", () => {
    const generating = applyQueuedOp(
      {},
      {
        type: "add-page",
        id: "ppt-canonical-1",
        format: "presentation",
        title: "季度复盘",
        status: "generating",
      },
    )!;
    const genNode = (generating.workbenchBasicNodes as Array<Record<string, unknown>>)[0]!;
    expect(genNode.width).toBe(534);
    expect(genNode.height).toBe(300);

    const completed = applyQueuedOp(generating, {
      type: "update-card",
      id: "ppt-canonical-1",
      file: "outputs/presentations/q4-review.html",
      status: "done",
    })!;
    const doneNode = (completed.workbenchBasicNodes as Array<Record<string, unknown>>)[0]!;
    expect(doneNode.width).toBe(534);
    expect(doneNode.height).toBe(300);
    expect(doneNode.x).toBe(genNode.x);
    expect(doneNode.y).toBe(genNode.y);
  });

  it("preserves storyboard shot fields, canonicalizes English enums, updates existing asset referencePath, and attaches workbenchImage", () => {
    const created = applyQueuedOp(
      {},
      {
        type: "add-storyboard",
        id: "sb-canon-1",
        title: "Brand Film",
        plan: {
          aspectRatio: "3:4",
          visualStyle: "Warm film",
          assets: [{ kind: "character", name: "Alice", description: "White coat" }],
          shots: [
            {
              id: "shot-1",
              description: "Morning cafe",
              shotSize: "Medium Shot",
              cameraMovement: "Static",
              durationSec: 5,
              finalPrompt: "Sunlit cafe medium shot",
              characters: [{ assetId: "character:alice" }],
            },
          ],
        },
      },
      "en-US",
    )!;

    const sbNode = (created.workbenchBasicNodes as Array<Record<string, unknown>>)[0]!;
    const sb = sbNode.storyboard as Record<string, unknown>;
    expect(sb.aspectRatio).toBe("3:4");
    const shot0 = (sb.shots as Array<Record<string, unknown>>)[0]!;
    expect(shot0.shotSize).toBe("中景");
    expect(shot0.cameraMovement).toBe("固定");
    expect(shot0.finalPrompt).toBe("Sunlit cafe medium shot");
    expect(shot0.characters).toEqual([
      { assetId: "storyboard-asset:sb-canon-1:character%3Aalice" },
    ]);

    // Updating existing asset must write variant.referencePath so the canvas asset panel renders it.
    const withRef = applyQueuedOp(
      created,
      {
        type: "update-storyboard",
        id: "sb-canon-1",
        action: "upsert-asset",
        asset: {
          kind: "character",
          name: "Alice",
          referencePath: "outputs/images/alice-ref.png",
        },
      },
      "en-US",
    )!;
    const updatedSb = (withRef.workbenchBasicNodes as Array<Record<string, unknown>>)[0]!
      .storyboard as Record<string, unknown>;
    const alice = (updatedSb.assets as Array<Record<string, unknown>>)[0]!;
    const aliceVar0 = (alice.variants as Array<Record<string, unknown>>)[0]!;
    expect(aliceVar0.referencePath).toBe("outputs/images/alice-ref.png");
    expect(alice.ownerStoryboardId).toBe("sb-canon-1");

    // Updating a shot with a generated image must also persist workbenchImages + imageNodeId + selectedImagePath.
    const withShotImg = applyQueuedOp(withRef, {
      type: "update-storyboard",
      id: "sb-canon-1",
      action: "update",
      shotIndex: 1,
      shot: {
        imageNodeId: "sb-shot-img-1",
        imageNodeHistoryIds: ["sb-shot-img-1"],
        selectedImagePath: "outputs/images/shot-1.png",
      },
      workbenchImage: {
        id: "img-1",
        sourceInstanceId: "sb-shot-img-1",
        name: "Shot 1",
        path: "outputs/images/shot-1.png",
        status: "ready",
      },
    })!;
    const afterShot = (
      (
        (withShotImg.workbenchBasicNodes as Array<Record<string, unknown>>)[0]!
          .storyboard as Record<string, unknown>
      ).shots as Array<Record<string, unknown>>
    )[0]!;
    expect(afterShot.imageNodeId).toBe("sb-shot-img-1");
    expect(afterShot.selectedImagePath).toBe("outputs/images/shot-1.png");
    const imgs = withShotImg.workbenchImages as Array<Record<string, unknown>>;
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.sourceInstanceId).toBe("sb-shot-img-1");
  });

  it("clusters consecutive add-audio and add-table cards horizontally with 48px gap", () => {
    let audioState: LoomCanvasRecord = {
      workbenchBasicNodes: [],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [],
    };
    audioState = applyQueuedOp(audioState, {
      type: "add-audio",
      id: "audio-1",
      title: "配乐 1",
      status: "generating",
    })!;
    audioState = applyQueuedOp(audioState, {
      type: "add-audio",
      id: "audio-2",
      title: "配乐 2",
      status: "generating",
    })!;
    const audios = audioState.workbenchBasicNodes as Array<{
      id: string;
      x: number;
      y: number;
      width: number;
    }>;
    expect(audios[1]!.y).toBe(audios[0]!.y);
    expect(audios[1]!.x - (audios[0]!.x + audios[0]!.width)).toBe(CANVAS_GAP_X);

    let tableState: LoomCanvasRecord = {
      workbenchBasicNodes: [],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [],
    };
    tableState = applyQueuedOp(tableState, {
      type: "add-table",
      id: "table-1",
      title: "表格 1",
      status: "generating",
    })!;
    tableState = applyQueuedOp(tableState, {
      type: "add-table",
      id: "table-2",
      title: "表格 2",
      status: "generating",
    })!;
    const tables = tableState.workbenchBasicNodes as Array<{
      id: string;
      x: number;
      y: number;
      width: number;
    }>;
    expect(tables[1]!.y).toBe(tables[0]!.y);
    expect(tables[1]!.x - (tables[0]!.x + tables[0]!.width)).toBe(CANVAS_GAP_X);
  });

  it("upgrades a pre-created text card to kind='brief' when update-card includes briefData", () => {
    let state: LoomCanvasRecord = {
      workbenchBasicNodes: [
        {
          id: "basic-text-legacy",
          kind: "text",
          title: "30s 竖屏宣传片 · 视觉定调卡",
          text: "旧占位内容",
          x: 80,
          y: 80,
          width: 420,
          height: 360,
        },
      ],
      workbenchImages: [],
      workbenchInstances: [],
      workbenchEdges: [],
    };
    state = applyQueuedOp(state, {
      type: "update-card",
      id: "basic-text-legacy",
      title: "30s 竖屏宣传片 · 视觉定调卡",
      briefData: {
        template: "video-direction",
        blocks: [
          { type: "header", headline: "前 2 秒强钩子抓停" },
          {
            type: "diagram",
            preset: "curve",
            points: [
              { label: "钩子", time: "0-2s", level: 0.9 },
              { label: "落版", time: "27-30s", level: 0.5 },
            ],
          },
        ],
      },
    })!;
    const nodes = state.workbenchBasicNodes as Array<Record<string, unknown>>;
    const updated = nodes.find((n) => n.id === "basic-text-legacy");
    expect(updated?.kind).toBe("brief");
    expect(updated?.width).toBe(560);
    expect(updated?.height).toBe(580);
    expect(updated?.briefData).toBeTruthy();
    expect(updated?.text).toContain("前 2 秒强钩子抓停");
  });
});
