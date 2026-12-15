import { describe, expect, it, vi } from "vitest";
import {
  clearCutoutLinksOnRemove,
  failCanvasCutout,
  hasActiveCutoutForSource,
  pruneOrphanedCutoutTaskIds,
  stageCanvasCutout,
  submitCanvasCutout,
} from "./canvas-cutout-submission";
import { matchesNativeMediaTask, nativeMediaTaskAsImageTask } from "./model/workbench-model";
import { commitCanvasImageEdit } from "./canvas-image-edit";
import { applyCanvasImageReplacement } from "./canvas-image-replacement";
import { resolveVideoFrameSize } from "./video-frame-size";

describe("media task sync helpers", () => {
  it("matchesNativeMediaTask resolves both canonical scoped taskId and optimistic canvas-<clientRequestId>", () => {
    const requestId = "f75eff59-8a6f-4627-b656-dc8ffec255e6";
    const serverTask = {
      taskId: `canvas-a2f0d99141-${requestId}`,
      clientRequestId: requestId,
    };

    expect(matchesNativeMediaTask(serverTask, serverTask.taskId)).toBe(true);
    expect(matchesNativeMediaTask(serverTask, `canvas-${requestId}`)).toBe(true);
    expect(matchesNativeMediaTask(serverTask, "canvas-other-id")).toBe(false);
  });

  it("nativeMediaTaskAsImageTask maps interrupted tasks to failed status with error message", () => {
    const mapped = nativeMediaTaskAsImageTask(
      {
        taskId: "canvas-a2f0d99141-req1",
        clientRequestId: "req1",
        status: "interrupted",
        error: "应用重启，生图任务已中断",
      },
      {
        taskId: "canvas-a2f0d99141-req1",
        nativeMedia: true,
        backendOwned: true,
        ratio: "1:1",
        resolution: "2K",
      },
    );

    expect(mapped.status).toBe("failed");
    expect(mapped.error).toContain("中断");
    expect(mapped.slots?.[0]?.status).toBe("failed");
  });

  it("submitCanvasCutout forwards server-assigned taskId to accepted callback", async () => {
    const accepted = vi.fn();
    const failed = vi.fn();
    await submitCanvasCutout({
      isCurrent: () => true,
      stage: () => undefined,
      flush: async () => undefined,
      exists: () => true,
      submit: async () =>
        new Response(JSON.stringify({ taskId: "canvas-a2f0d99141-cut1" }), {
          status: 202,
          headers: { "Content-Type": "application/json" },
        }),
      accepted,
      failed,
    });

    expect(accepted).toHaveBeenCalledWith("canvas-a2f0d99141-cut1");
    expect(failed).not.toHaveBeenCalled();
  });

  it("failCanvasCutout clears optimistic cutoutTaskId on source and marks derivative failed", () => {
    const updated = failCanvasCutout(
      [
        { id: "src-1", name: "a.png", x: 0, y: 0, path: "a.png", status: "ready", cutoutTaskId: "canvas-req-2" },
        { id: "cut-1", name: "a-cut.png", x: 100, y: 0, status: "generating", taskId: "canvas-req-2", cutoutTaskId: "canvas-req-2" },
      ],
      { sourceId: "src-1", derivativeId: "cut-1", taskId: "canvas-req-2" },
      "model unavailable",
    );

    expect(updated[0]?.cutoutTaskId).toBeUndefined();
    expect(updated[1]?.status).toBe("failed");
    expect(updated[1]?.error).toBe("model unavailable");
    expect(updated[1]?.cutoutTaskId).toBeUndefined();
  });

  it("hasActiveCutoutForSource ignores stale source cutoutTaskId when no generating cutout derivative exists", () => {
    const staleImages = [
      { id: "src-1", name: "dog.png", x: 0, y: 0, path: "dog.png", status: "ready" as const, cutoutTaskId: "canvas-old" },
      { id: "cut-1", name: "dog-cut.png", x: 360, y: 0, status: "failed" as const, assetKind: "cutout" as const, cutoutSourceImageId: "src-1", taskId: "canvas-old" },
    ];
    expect(hasActiveCutoutForSource(staleImages, "src-1")).toBe(false);

    const activeImages = [
      { id: "src-1", name: "dog.png", x: 0, y: 0, path: "dog.png", status: "ready" as const, cutoutTaskId: "canvas-live" },
      { id: "cut-1", name: "dog-cut.png", x: 360, y: 0, status: "generating" as const, assetKind: "cutout" as const, cutoutSourceImageId: "src-1", taskId: "canvas-live", cutoutTaskId: "canvas-live" },
    ];
    expect(hasActiveCutoutForSource(activeImages, "src-1")).toBe(true);
    expect(hasActiveCutoutForSource(activeImages, "src-1", "cut-1")).toBe(false);
  });

  it("pruneOrphanedCutoutTaskIds heals stuck source locks while preserving active cutouts", () => {
    const stuck = [
      { id: "src-1", name: "dog.png", x: 0, y: 0, path: "dog.png", status: "ready" as const, cutoutTaskId: "canvas-interrupted" },
    ];
    const healed = pruneOrphanedCutoutTaskIds(stuck);
    expect(healed).not.toBe(stuck);
    expect(healed[0]?.cutoutTaskId).toBeUndefined();
    expect(pruneOrphanedCutoutTaskIds(healed)).toBe(healed);

    const active = [
      { id: "src-1", name: "dog.png", x: 0, y: 0, path: "dog.png", status: "ready" as const, cutoutTaskId: "canvas-live" },
      { id: "cut-1", name: "dog-cut.png", x: 360, y: 0, status: "generating" as const, assetKind: "cutout" as const, cutoutSourceImageId: "src-1", taskId: "canvas-live", cutoutTaskId: "canvas-live" },
    ];
    expect(pruneOrphanedCutoutTaskIds(active)).toBe(active);
  });

  it("stageCanvasCutout retries a failed cutout card in place even when source still carries a stale cutoutTaskId", () => {
    const before = [
      { id: "src-1", name: "dog.png", x: 0, y: 0, path: "dog.png", status: "ready" as const, cutoutTaskId: "canvas-interrupted" },
      {
        id: "cut-1",
        name: "dog.抠图",
        x: 420,
        y: 80,
        status: "failed" as const,
        error: "应用重启，生图任务已中断",
        assetKind: "cutout" as const,
        cutoutSourceImageId: "src-1",
        parentImageId: "src-1",
        taskId: "canvas-interrupted",
      },
    ];
    const startedAt = 1_700_000_000_000;
    const after = stageCanvasCutout(before, {
      sourceId: "src-1",
      taskId: "canvas-retry-1",
      retryDerivativeId: "cut-1",
      derivative: {
        id: "cut-1",
        name: "dog.抠图",
        x: 420,
        y: 80,
        status: "generating",
        generatingStartedAt: startedAt,
        taskId: "canvas-retry-1",
        cutoutTaskId: "canvas-retry-1",
        cutoutSourceImageId: "src-1",
        parentImageId: "src-1",
        model: "codex-gpt-image-2",
        prompt: "transparent",
        assetKind: "cutout",
      },
    });

    expect(after).toHaveLength(2);
    expect(after[0]?.cutoutTaskId).toBe("canvas-retry-1");
    expect(after[1]?.id).toBe("cut-1");
    expect(after[1]?.x).toBe(420);
    expect(after[1]?.y).toBe(80);
    expect(after[1]?.status).toBe("generating");
    expect(after[1]?.error).toBeUndefined();
    expect(after[1]?.taskId).toBe("canvas-retry-1");
    expect(after[1]?.generatingStartedAt).toBe(startedAt);
  });

  it("clearCutoutLinksOnRemove releases source cutoutTaskId when removing a generating cutout card", () => {
    const before = [
      { id: "src-1", name: "dog.png", x: 0, y: 0, path: "dog.png", status: "ready" as const, cutoutTaskId: "canvas-live" },
      { id: "cut-1", name: "dog.抠图", x: 360, y: 0, status: "generating" as const, assetKind: "cutout" as const, cutoutSourceImageId: "src-1", taskId: "canvas-live", cutoutTaskId: "canvas-live" },
    ];
    const after = clearCutoutLinksOnRemove(before, new Set(["cut-1"]));
    expect(after).toHaveLength(1);
    expect(after[0]?.id).toBe("src-1");
    expect(after[0]?.cutoutTaskId).toBeUndefined();
  });

  it("resolveVideoFrameSize heals mismatched stored dimensions and supports 21:9", () => {
    // 534x300 (16:9) placeholder holding a 9:16 portrait video snaps to portrait 169x300
    expect(resolveVideoFrameSize(534, 300, "9:16")).toEqual({ width: 169, height: 300 });
    // User-scaled matching 9:16 card keeps custom dimensions
    expect(resolveVideoFrameSize(270, 480, "9:16")).toEqual({ width: 270, height: 480 });
    // 21:9 ultrawide preset resolves cleanly
    expect(resolveVideoFrameSize(534, 300, "21:9")).toEqual({ width: 560, height: 240 });
  });

  it("commitCanvasImageEdit and applyCanvasImageReplacement sync card dimensions when edits or replacements change aspect ratio", () => {
    let list = [
      {
        id: "img-1",
        name: "poster.png",
        x: 0,
        y: 0,
        width: 270,
        height: 360,
        naturalWidth: 900,
        naturalHeight: 1200,
        status: "ready" as const,
      },
      {
        id: "img-custom",
        name: "scaled.png",
        x: 400,
        y: 0,
        width: 540,
        height: 720,
        naturalWidth: 900,
        naturalHeight: 1200,
        status: "ready" as const,
      },
    ];
    const history = { run: <T,>(fn: () => T) => fn() };
    const setImages = (updater: unknown) => {
      list = typeof updater === "function" ? (updater as (c: typeof list) => typeof list)(list) : (updater as typeof list);
    };

    // 90° rotation of 3:4 portrait -> 4:3 landscape snaps card frame to landscape display size
    commitCanvasImageEdit(history, setImages as never, "img-1", {
      src: "/rotated.png",
      path: "rotated.png",
      name: "rotated.png",
      naturalWidth: 1200,
      naturalHeight: 900,
    });
    expect(list[0]).toMatchObject({ width: 420, height: 315, naturalWidth: 1200, naturalHeight: 900 });

    // Replacing a same-aspect image keeps user's custom 540x720 scaling intact
    commitCanvasImageEdit(history, setImages as never, "img-custom", {
      src: "/same-ratio.png",
      path: "same-ratio.png",
      name: "same-ratio.png",
      naturalWidth: 750,
      naturalHeight: 1000,
    });
    expect(list[1]).toMatchObject({ width: 540, height: 720 });

    // Legacy replacement delivery onto a 4:3 placeholder with a 3:4 portrait result snaps card dimensions
    const replaced = applyCanvasImageReplacement(
      [
        {
          id: "rep-1",
          name: "rep.png",
          x: 0,
          y: 0,
          width: 320,
          height: 240,
          replacementRequestId: "req-9",
          status: "generating",
        },
      ],
      { imageId: "rep-1", requestId: "req-9" },
      [{ path: "out.png", src: "/out.png", naturalWidth: 900, naturalHeight: 1200 }],
    );
    expect(replaced[0]).toMatchObject({ width: 270, height: 360, naturalWidth: 900, naturalHeight: 1200 });
  });
});
