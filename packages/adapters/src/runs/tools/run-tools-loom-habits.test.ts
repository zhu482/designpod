import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoomMediaGenerateInput } from "@designpod/canvas-contracts/ipc";
import { LoomBotHabitsStore } from "@designpod/studio-engine/bot-habits";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import { getLoomServices } from "./run-tools-loom-shared.js";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const tempDirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function fakeContext(dataDir: string, spaceId = "space-gen-1", botId = "chief"): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId },
    runId: "run-gen-1",
    bot: { id: botId },
    thread: { id: "thread-gen-1", groupId: null },
    workerId: "w-1",
    fence: 1,
    scripted: false,
    state: {
      precreatedCanvasCards: new Map(),
      pendingPrecreatePromises: new Map(),
    },
  } as unknown as RunContext;
}

async function callGenerateMedia(ctx: RunContext, args: Record<string, unknown>) {
  let output: unknown;
  const call: ToolCall = {
    name: "loom_media",
    args: { action: "generate", ...args },
    executionId: `exec-${Math.random().toString(36).slice(2)}`,
    finish(result: unknown) {
      output = result;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomToolHandlers.loom_media!(ctx, call);
  return output as Record<string, unknown>;
}

describe("loom_media + confirmed Creative Habits closure", () => {
  it("inherits confirmed default imageRatio, materializes personal-asset reference anchors, and respects explicit aspect_ratio override", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-gen-habits-"));
    tempDirs.push(dataDir);

    const services = getLoomServices(dataDir);
    const assetStore = services.getPersonalAssetStore("space-gen-1");
    const anchor = assetStore.create(
      {
        name: "东方品牌海报参考",
        kind: "image",
        style: "国风·东方",
        usage: "海报·品牌",
        tags: ["东方排版", "留白"],
      },
      { bytes: PNG_1X1, filename: "poster-ref.png", mime: "image/png" },
    );

    const habitsStore = new LoomBotHabitsStore(services.engineDataRoot);
    habitsStore.updateToolbox(
      "space-gen-1",
      "chief",
      { defaults: { imageRatio: "3:4", exportFormat: "PNG" } },
      { assets: assetStore.list() },
    );

    const capturedInputs: LoomMediaGenerateInput[] = [];
    vi.spyOn(services.mediaService, "generate").mockImplementation(async (input) => {
      capturedInputs.push(input);
      return {
        taskId: `task-${capturedInputs.length}`,
        status: "running",
        surface: input.surface,
        provider: "mock",
        model: "mock-image-v1",
      } as never;
    });

    const ctx = fakeContext(dataDir, "space-gen-1", "chief");

    // 1. Omit aspect_ratio & pass personal-asset:<id> -> inherits 3:4 & materializes reference image
    const res1 = await callGenerateMedia(ctx, {
      kind: "image",
      title: "秋季品牌主视觉",
      prompt: "东方极简品牌海报，留白充足，低饱和暖米白",
      reference_images: [`personal-asset:${anchor.id}`],
      place_on_canvas: false,
      wait: false,
    });
    expect(res1.error).toBeUndefined();
    expect(capturedInputs).toHaveLength(1);
    expect(capturedInputs[0]?.aspect).toBe("3:4");
    expect(capturedInputs[0]?.images).toHaveLength(1);
    const materializedRelPath = capturedInputs[0]!.images![0]!;
    expect(materializedRelPath).toMatch(/^inputs\/assets\/.*\.png$/);
    // File actually exists in bot workspace
    expect(
      existsSync(join(dataDir, "loom-workspaces", "space-gen-1", "chief", materializedRelPath)),
    ).toBe(true);
    // Usage count was recorded in personal_asset_uses and matches bare botId query too
    expect(assetStore.listUseCountsForAgent("space-gen-1::chief").get(anchor.id)?.count).toBe(1);
    expect(assetStore.listUseCountsForAgent("chief").get(anchor.id)?.count).toBe(1);

    // 2. Explicit aspect_ratio="16:9" MUST override the habit default ("3:4")
    const res2 = await callGenerateMedia(ctx, {
      kind: "image",
      title: "宽屏活动横幅",
      prompt: "横版活动主视觉",
      aspect_ratio: "16:9",
      place_on_canvas: false,
      wait: false,
    });
    expect(res2.error).toBeUndefined();
    expect(capturedInputs).toHaveLength(2);
    expect(capturedInputs[1]?.aspect).toBe("16:9");

    // 3. Workspace visual anchor reference_images bypasses Poster Director external reference search
    await services.canvasStore.writeFile({
      agentId: "space-gen-1::chief",
      path: "outputs/images/product-anchor.png",
      base64: PNG_1X1.toString("base64"),
    });
    const shotPrompt =
      "Shot 02 close-up of the anchored matte obsidian speaker on travertine stone";
    const res3 = await callGenerateMedia(ctx, {
      kind: "image",
      title: "02 · 硬件特写分镜",
      prompt: shotPrompt,
      aspect_ratio: "16:9",
      reference_images: ["outputs/images/product-anchor.png"],
      place_on_canvas: false,
      wait: false,
    });
    expect(res3.error).toBeUndefined();
    expect(capturedInputs).toHaveLength(3);
    expect(capturedInputs[2]?.images).toEqual(["outputs/images/product-anchor.png"]);
    expect(capturedInputs[2]?.prompt).toBe(shotPrompt);
  });
});

describe("loom_media reference delivery", () => {
  function setup() {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-delivery-"));
    tempDirs.push(dataDir);
    const services = getLoomServices(dataDir);
    const gallery = services.getInspirationService();
    vi.spyOn(gallery, "getGalleryItemAsync").mockResolvedValue({
      imageUrls: ["https://example.invalid/a.png"],
      thumbnailUrl: "/api/loom/thumbs/gallery/tea.png",
    } as never);
    vi.spyOn(gallery,"resolveThumb").mockResolvedValue(null);
    vi.spyOn(gallery,"getOriginalImageBuffer").mockResolvedValue({body:PNG_1X1,contentType:"image/png"});
    const generate = vi
      .spyOn(services.mediaService, "generate")
      .mockResolvedValue({ taskId: "task", status: "running" } as never);
    const wait = vi.spyOn(services.mediaService, "waitForTask");
    const ctx = fakeContext(dataDir);
    const args = {
      kind: "image",
      prompt: "新茶上市海报",
      place_on_canvas: false,
      wait: true,
      reference_images: ["inspiration:gallery:tea"],
    };
    return { ctx, args, gallery, generate, wait, services };
  }

  it.each([true, false])(
    "records only delivered references including background runs (wait=%s)",
    async (synchronous) => {
      const { ctx, args, gallery, wait, generate } = setup();
      gallery.recordVisualImpressions(["tea", "other"]);
      expect(gallery.getRecentVisualPicks()).toEqual([]);
      wait.mockResolvedValue({
        taskId: "task",
        status: "done",
        file: { name: "outputs/tea.jpg" },
      } as never);
      const result = await callGenerateMedia(ctx, {
        ...args,
        wait: synchronous,
        reference_roles: ["lighting"],
      });
      expect(result.error).toBeUndefined();
      expect(gallery.getOriginalImageBuffer).toHaveBeenCalledWith(expect.objectContaining({url:"https://example.invalid/a.png"}));
    expect(gallery.resolveThumb).not.toHaveBeenCalled();
    const request = generate.mock.calls[0]![0];
      expect(request.prompt).toContain("图1：只借光向");
      expect(request.prompt).not.toContain("用户真实产品");
      expect(result.posterDirector).toMatchObject({
        referenceCount: 1,
        references: [{ id: "tea", role: "lighting", position: 1, path: request.images![0] }],
      });
      await vi.waitFor(() => expect(gallery.getRecentVisualPicks()).toEqual(["tea"]));
      expect(gallery.getRecentVisualImpressions()).toEqual(["tea", "other"]);
    },
  );

  it.each(["failed", "cancelled", "interrupted"])(
    "does not count %s jobs as adoptions",
    async (status) => {
      const { ctx, args, wait, gallery } = setup();
      wait.mockResolvedValue({ taskId: "task", status, error: "no output" } as never);
      const response = await callGenerateMedia(ctx, args);
      expect(response.error).toBe("no output");
      expect(gallery.getRecentVisualPicks()).toEqual([]);
    },
  );

  it("rejects unreadable selections and misaligned roles before dispatch", async () => {
    const { ctx, args, generate } = setup();
    for (const overrides of [
      { reference_images: ["inputs/missing.png"] },
      { reference_roles: ["product", "style"] },
      { reference_roles: ["unknown"] },
      { reference_images: ["", "inputs/x.png"], reference_roles: ["style"] },
      {
        reference_images: ["inputs/a.png", "inputs/b.png"],
        reference_roles: ["replicate", "style"],
      },
    ]) {
      const result = await callGenerateMedia(ctx, { ...args, ...overrides });
      expect(result.error).toBeTruthy();
    }
    expect(generate).not.toHaveBeenCalled();
  });

  it("preserves older personal: links while honoring an explicit product in second position", async () => {
    const { ctx, args, services, generate } = setup();
    const asset = services
      .getPersonalAssetStore("space-gen-1")
      .create(
        { kind: "image", name: "海报参考" },
        { bytes: PNG_1X1, filename: "style.png", mime: "image/png" },
      );
    await services.canvasStore.writeFile({
      agentId: "space-gen-1::chief",
      path: "inputs/product.png",
      base64: PNG_1X1.toString("base64"),
    });
    const result = await callGenerateMedia(ctx, {
      ...args,
      wait: false,
      reference_images: [`personal:${asset.id}`, "inputs/product.png"],
    });
    expect(result.error).toBeUndefined();
    const request = generate.mock.calls[0]![0];
    expect(request.images?.[1]).toBe("inputs/product.png");
    expect(request.prompt).toContain("图1：提取");
    expect(request.prompt).toContain("图2：用户真实产品");
  });
});
