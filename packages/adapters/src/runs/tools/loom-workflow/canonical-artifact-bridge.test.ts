import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkflowCanonicalArtifactBridge } from "./canonical-artifact-bridge.js";

const mockArtifactCalls: Array<Record<string, unknown>> = [];
const mockMediaCalls: Array<Record<string, unknown>> = [];
const mockWhiteboardCalls: Array<Record<string, unknown>> = [];

vi.mock("../run-tools-loom-artifact.js", () => ({
  loomGenerateArtifact: async (
    _ctx: unknown,
    call: { args: Record<string, unknown>; finish: (v: unknown) => Promise<unknown> },
  ) => {
    mockArtifactCalls.push(call.args);
    return call.finish({
      ok: true,
      nodeId: call.args.place_on_canvas === false ? undefined : "card-art-1",
      filePath:
        call.args.format === "presentation"
          ? "outputs/presentations/demo.html"
          : "outputs/pages/demo.html",
      title: String(call.args.title ?? "Demo"),
      format: call.args.format,
      matchedDesignSystem: { id: "ds-1", name: "Editorial Warm" },
    });
  },
}));

vi.mock("../run-tools-loom.js", () => ({
  loomGenerateMedia: async (
    _ctx: unknown,
    call: { args: Record<string, unknown>; finish: (v: unknown) => Promise<unknown> },
  ) => {
    mockMediaCalls.push(call.args);
    if (call.args.model_id === "deleted/old-model") {
      return call.finish({
        code: "MEDIA_MODEL_REMOVED",
        cardId: "card-orphan-guard",
        error: "Model deleted/old-model is not configured",
      });
    }
    return call.finish({
      ok: true,
      path: "outputs/images/poster-1.png",
      canvasCard: call.args.place_on_canvas === false ? undefined : { nodeId: "card-media-1" },
    });
  },
}));

vi.mock("../run-tools-loom-whiteboard.js", () => ({
  loomWhiteboard: async (
    _ctx: unknown,
    call: { args: Record<string, unknown>; finish: (v: unknown) => Promise<unknown> },
  ) => {
    mockWhiteboardCalls.push(call.args);
    return call.finish({
      ok: true,
      filePath: "outputs/whiteboards/arch-1.reasoning.json",
      cardId: call.args.place_on_canvas === false ? undefined : "card-wb-1",
      nodeCount: 5,
    });
  },
}));

vi.mock("../../../models/model-oneshot.js", () => ({
  runOneShotModelPrompt: async () =>
    JSON.stringify({
      diagram: {
        type: "flow",
        title: "生产链路",
        direction: "LR",
        nodes: [
          { id: "n1", label: "输入主题" },
          { id: "n2", label: "产出成品" },
        ],
        edges: [{ from: "n1", to: "n2" }],
      },
    }),
}));

describe("createWorkflowCanonicalArtifactBridge", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    mockArtifactCalls.length = 0;
    mockMediaCalls.length = 0;
    mockWhiteboardCalls.length = 0;
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeBridge() {
    const dir = mkdtempSync(join(tmpdir(), "dp-canon-bridge-"));
    tempDirs.push(dir);
    return createWorkflowCanonicalArtifactBridge({
      dataDir: dir,
      spaceId: "space-1",
      resolveUserId: async () => "user-1",
      resolveRunModel: async () => ({
        provider: "google",
        id: "gemini-test",
        apiKey: "fake-key",
      }),
      getLocale: () => "zh-CN",
    });
  }

  it("delegates webpage and slides synchronously to loomGenerateArtifact with referenceStrategy and slides count", async () => {
    const bridge = makeBridge();
    const res = await bridge({
      agentId: "bot-1",
      projectId: "proj-1",
      workflowId: "wf-1",
      runId: "run-1",
      nodeId: "n-slides",
      batchIndex: 0,
      modality: "slides",
      title: "季度复盘",
      prompt: "生成 8 页复盘演示文稿",
      slideCount: 8,
      referenceStrategy: "library_first",
      deliverToCanvas: true,
    });

    expect(mockArtifactCalls).toHaveLength(1);
    expect(mockArtifactCalls[0]).toMatchObject({
      format: "presentation",
      title: "季度复盘",
      slides: 8,
      reference_strategy: "library_first",
      place_on_canvas: true,
      wait: true,
      project_id: "proj-1",
    });
    expect(res.outputPath).toBe("outputs/presentations/demo.html");
    expect(res.cardId).toBe("card-art-1");
    expect(res.matchedDesignSystemName).toBe("Editorial Warm");
  });

  it("delegates image to loomGenerateMedia with reference_strategy, retries cleanly if remembered model was deleted, and respects deliverToCanvas=false", async () => {
    const bridge = makeBridge();
    const res = await bridge({
      agentId: "bot-1",
      workflowId: "wf-1",
      runId: "run-1",
      nodeId: "n-img",
      batchIndex: 0,
      modality: "image",
      title: "主海报",
      prompt: "极简咖啡海报",
      model: "deleted/old-model",
      aspect: "3:4",
      referenceStrategy: "auto",
      upstreamImagePaths: ["outputs/images/ref.png"],
      deliverToCanvas: false,
    });

    expect(mockMediaCalls).toHaveLength(2);
    expect(mockMediaCalls[0]).toMatchObject({
      action: "generate",
      kind: "image",
      model_id: "deleted/old-model",
      aspect_ratio: "3:4",
      reference_strategy: "auto",
      reference_images: ["outputs/images/ref.png"],
      place_on_canvas: false,
      wait: true,
    });
    expect(mockMediaCalls[1]?.model_id).toBeUndefined();
    expect(res.outputPath).toBe("outputs/images/poster-1.png");
    expect(res.cardId).toBeUndefined();
    expect(res.previewUrl).toBe("/api/loom/files/agent/bot-1/outputs/images/poster-1.png");

    // When deliverToCanvas=true and the remembered model was deleted, reuse the first attempt's card_id.
    mockMediaCalls.length = 0;
    await bridge({
      agentId: "bot-1",
      workflowId: "wf-1",
      runId: "run-2",
      nodeId: "n-img",
      batchIndex: 0,
      modality: "image",
      title: "主海报",
      prompt: "极简咖啡海报",
      model: "deleted/old-model",
      deliverToCanvas: true,
    });
    expect(mockMediaCalls).toHaveLength(2);
    expect(mockMediaCalls[1]?.card_id).toBe("card-orphan-guard");
  });

  it("structures whiteboard content into DiagramSpec and delegates directly to loomWhiteboard", async () => {
    const bridge = makeBridge();
    const res = await bridge({
      agentId: "bot-1",
      workflowId: "wf-1",
      runId: "run-1",
      nodeId: "n-wb",
      batchIndex: 0,
      modality: "whiteboard",
      title: "内容生产架构",
      prompt: "输入主题 -> 生成配图 -> 排版交付",
      deliverToCanvas: true,
    });

    expect(mockWhiteboardCalls).toHaveLength(1);
    expect(mockWhiteboardCalls[0]).toMatchObject({
      action: "draw",
      title: "内容生产架构",
      place_on_canvas: true,
      replace_board: true,
    });
    expect(mockWhiteboardCalls[0]?.diagram).toBeDefined();
    expect(res.outputPath).toBe("outputs/whiteboards/arch-1.reasoning.json");
    expect(res.cardId).toBe("card-wb-1");
  });
});
