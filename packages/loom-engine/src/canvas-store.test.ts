import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CANVAS_GAP_X, CANVAS_GAP_Y } from "@loom/contracts/canvas-layout";
import type { LoomCanvasRecord } from "@loom/contracts/ipc";
import { describe, expect, it } from "vitest";
import { LoomCanvasStore, applyQueuedOp } from "./canvas-store.js";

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
              generation: { requestId: "ai-basic-page-stale", status: "running", startedAt: staleAt },
            },
            {
              id: "basic-page-fresh",
              kind: "page",
              title: "正在生成的网页",
              generation: { requestId: "ai-basic-page-fresh", status: "running", startedAt: freshAt },
            },
          ],
        },
        base: {},
        expectedRevision: 0,
      });

      const snap = await store.getCanvasState("space::bot", "default");
      const nodes = snap.state.workbenchBasicNodes as Array<Record<string, unknown>>;
      expect((nodes.find((n) => n.id === "basic-page-stale")?.generation as { status?: string })?.status).toBe("failed");
      expect((nodes.find((n) => n.id === "basic-page-fresh")?.generation as { status?: string })?.status).toBe("running");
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
});
