import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers, resolveLoomWorkspacePathForRun } from "./run-tools-loom.js";

const tempDirs: string[] = [];

// Valid 1x1 red PNG bytes for real multimodal image preview verification.
const TINY_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-canvas-query-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function fakeContext(dataDir: string, options?: { modelSeesImages?: boolean }): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId: "space-canvas-query" },
    bot: { id: "bot-canvas-query" },
    thread: { groupId: null },
    computer: { modelSeesImages: options?.modelSeesImages ?? false },
  } as unknown as RunContext;
}

async function runTool(
  name: keyof typeof loomToolHandlers,
  ctx: RunContext,
  args: Record<string, unknown>,
): Promise<unknown> {
  let output: unknown;
  const call: ToolCall = {
    name,
    args,
    finish(result: unknown) {
      output = result;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomToolHandlers[name]!(ctx, call);
  return output;
}

describe("loom_canvas_query unified active-project canvas reader", () => {
  it("lists active-project cards/files with kind & query filters and reads workspace files with truncation", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const docWrite = (await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/docs/brand-brief.md",
      card_title: "品牌视觉简报",
      text: "# 品牌视觉简报\n\n极简温润陶瓷与原木风格，突出柔和留白。",
    })) as Record<string, unknown>;
    const docCardId = (docWrite.canvasCard as { nodeId: string }).nodeId;

    await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/pages/landing.html",
      card_title: "产品发布会官网",
      text: "<!doctype html><html><body><h1>Launch Hero</h1></body></html>",
    });

    const overview = (await runTool("loom_canvas_query", ctx, {
      action: "overview",
    })) as {
      projectId: string;
      cards: Array<{ id: string; kind: string; title: string; filePath?: string }>;
      files: Array<{ path: string }>;
    };
    expect(overview.projectId).toBeTruthy();
    expect(overview.cards.length).toBeGreaterThanOrEqual(2);
    expect(overview.cards.some((c) => c.id === docCardId && c.title === "品牌视觉简报")).toBe(true);
    expect(overview.files.some((f) => f.path === "outputs/docs/brand-brief.md")).toBe(true);

    const pageOnly = (await runTool("loom_canvas_query", ctx, {
      action: "overview",
      kind: "page",
      query: "发布会",
    })) as { cards: Array<{ title: string }> };
    expect(pageOnly.cards).toHaveLength(1);
    expect(pageOnly.cards[0]?.title).toBe("产品发布会官网");

    const cardDetail = (await runTool("loom_canvas_query", ctx, {
      action: "get_card",
      card_id: docCardId,
    })) as { card: { id: string; content?: string } };
    expect(cardDetail.card.id).toBe(docCardId);
    expect(cardDetail.card.content).toContain("极简温润陶瓷");

    const fileRead = (await runTool("loom_canvas_query", ctx, {
      action: "read_file",
      path: "outputs/docs/brand-brief.md",
      max_chars: 12,
    })) as { path: string; content: string; truncated?: boolean; totalChars?: number };
    expect(fileRead.path).toBe("outputs/docs/brand-brief.md");
    expect(fileRead.content).toHaveLength(12);
    expect(fileRead.truncated).toBe(true);
    expect((fileRead.totalChars ?? 0) > 12).toBe(true);
  });

  it("enforces strict active-project isolation and redirects list_projects to loom_canvas", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    // Reject list_projects cleanly with pointer to loom_canvas
    const rejectedList = (await runTool("loom_canvas_query", ctx, {
      action: "list_projects",
    })) as { error?: string };
    expect(rejectedList.error).toContain("loom_canvas(action='list_projects')");

    // Put a card on Project A (initial active project)
    const cardA = (await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/docs/project-a.md",
      card_title: "项目A专属卡片",
      text: "Only belongs to Project A",
    })) as Record<string, unknown>;
    const cardAId = (cardA.canvasCard as { nodeId: string }).nodeId;

    // Create & switch to Project B
    const createdB = (await runTool("loom_canvas", ctx, {
      action: "create_project",
      title: "Project B",
    })) as { project: { id: string } };
    await runTool("loom_canvas", ctx, {
      action: "select_project",
      project_id: createdB.project.id,
    });

    // Put a card on Project B
    const cardB = (await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/docs/project-b.md",
      card_title: "项目B专属卡片",
      text: "Only belongs to Project B",
    })) as Record<string, unknown>;
    const cardBId = (cardB.canvasCard as { nodeId: string }).nodeId;

    // overview must ONLY return Project B's cards, never leaking Project A
    const overviewB = (await runTool("loom_canvas_query", ctx, {
      action: "overview",
    })) as { projectId: string; cards: Array<{ id: string; title: string }> };
    expect(overviewB.projectId).toBe(createdB.project.id);
    expect(overviewB.cards.some((c) => c.id === cardBId)).toBe(true);
    expect(overviewB.cards.some((c) => c.id === cardAId)).toBe(false);

    // get_card must reject Project A's card ID even if requested directly
    const crossProjectLookup = (await runTool("loom_canvas_query", ctx, {
      action: "get_card",
      card_id: cardAId,
    })) as { error?: string };
    expect(crossProjectLookup.error).toContain("not found");
  });

  it("returns real visual image preview blocks on get_card for image cards when modelSeesImages is true", async () => {
    const dataDir = makeDataDir();
    const ws = resolveLoomWorkspacePathForRun(
      dataDir,
      "space-canvas-query",
      "bot-canvas-query",
      null,
    )!;
    mkdirSync(join(ws, "outputs/images"), { recursive: true });
    writeFileSync(join(ws, "outputs/images/hero-poster.png"), TINY_PNG_BYTES);

    const ctxVision = fakeContext(dataDir, { modelSeesImages: true });
    const placed = (await runTool("loom_canvas", ctxVision, {
      action: "upsert_card",
      kind: "image",
      title: "发布会主视觉海报",
      file_path: "outputs/images/hero-poster.png",
    })) as Record<string, unknown>;
    const imageCardId =
      (placed.nodeId as string | undefined) ??
      (placed.touchedNodeIds as string[] | undefined)?.[0] ??
      "";
    expect(imageCardId).toBeTruthy();

    // Vision-enabled model receives real image content block alongside JSON metadata
    const visionResult = (await runTool("loom_canvas_query", ctxVision, {
      action: "get_card",
      card_id: imageCardId,
    })) as {
      kind?: string;
      content?: Array<{ type: string; text?: string; mimeType?: string; data?: string }>;
      details?: { visualPreviews?: Array<{ label: string }> };
    };
    expect(visionResult.kind).toBe("agent_tool_result");
    const blocks = visionResult.content ?? [];
    expect(
      blocks.some((b) => b.type === "text" && (b.text ?? "").includes("发布会主视觉海报")),
    ).toBe(true);
    expect(blocks.some((b) => b.type === "image" && Boolean(b.data) && Boolean(b.mimeType))).toBe(
      true,
    );
    expect(visionResult.details?.visualPreviews?.[0]?.label).toContain("发布会主视觉海报");

    // Non-vision model receives plain JSON details without raw image block
    const ctxTextOnly = fakeContext(dataDir, { modelSeesImages: false });
    const textOnlyResult = (await runTool("loom_canvas_query", ctxTextOnly, {
      action: "get_card",
      card_id: imageCardId,
    })) as { kind?: string; card?: { id?: string } };
    expect(textOnlyResult.kind).toBeUndefined();
    expect(textOnlyResult.card?.id).toBe(imageCardId);
  });

  it("returns structured storyboard and clipTimeline payloads in get_card and keeps unexported clip timelineFilePath separate", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const sbCreated = (await runTool("loom_storyboard", ctx, {
      action: "create",
      title: "雨夜追逐分镜",
      aspect_ratio: "16:9",
      visual_style: "neo-noir",
      shots: [
        {
          title: "开场雨巷",
          description: "霓虹倒影中的脚步声",
          shotSize: "全景",
          cameraMovement: "推镜",
          durationSec: 4,
        },
      ],
    })) as { cardId?: string; nodeId?: string; touchedNodeIds?: string[] };
    const sbCardId = sbCreated.cardId ?? sbCreated.nodeId ?? sbCreated.touchedNodeIds?.[0] ?? "";
    expect(sbCardId).toBeTruthy();

    const sbCard = (await runTool("loom_canvas_query", ctx, {
      action: "get_card",
      card_id: sbCardId,
    })) as {
      card?: {
        id?: string;
        kind?: string;
        storyboard?: {
          aspectRatio?: string;
          visualStyle?: string;
          shots?: Array<{ title?: string; shotSize?: string; cameraMovement?: string }>;
        };
      };
    };
    expect(sbCard.card?.kind).toBe("storyboard");
    expect(sbCard.card?.storyboard?.aspectRatio).toBe("16:9");
    expect(sbCard.card?.storyboard?.shots?.[0]?.title).toBe("开场雨巷");
    expect(sbCard.card?.storyboard?.shots?.[0]?.shotSize).toBe("全景");

    const clipCreated = (await runTool("loom_clip", ctx, {
      action: "create",
      title: "主预告剪辑",
      clips: [
        {
          kind: "video",
          name: "镜头1",
          path: "outputs/videos/shot1.mp4",
          duration: 4,
          source_in: 1,
        },
      ],
    })) as { cardId?: string; filePath?: string };
    expect(clipCreated.cardId).toBeTruthy();

    const clipCard = (await runTool("loom_canvas_query", ctx, {
      action: "get_card",
      card_id: clipCreated.cardId,
    })) as {
      card?: {
        kind?: string;
        filePath?: string;
        timelineFilePath?: string;
        clipTimeline?: { clips?: Array<{ name?: string; sourceIn?: number }> };
      };
    };
    expect(clipCard.card?.kind).toBe("clip");
    // Unexported clip card must store timeline JSON under timelineFilePath, not projectFilePath
    expect(clipCard.card?.timelineFilePath).toBe(clipCreated.filePath);
    expect(clipCard.card?.filePath).toBeUndefined();
    expect(clipCard.card?.clipTimeline?.clips?.[0]?.name).toBe("镜头1");
    expect(clipCard.card?.clipTimeline?.clips?.[0]?.sourceIn).toBe(1);
  });

  it("normalizes storyboard string refs to owner-scoped assetIds, keeps same-name character/scene distinct, and returns 1-based shot index", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const created = (await runTool("loom_storyboard", ctx, {
      action: "create",
      title: "资产映射测试",
      assets: [
        { kind: "character", name: "Nova", description: "主角" },
        { kind: "scene", name: "Nova", description: "同名咖啡馆" },
      ],
      shots: [
        {
          title: "首镜",
          description: "走进店里",
          characters: ["Nova"],
          scene: "Nova",
        },
      ],
    })) as { cardId?: string; nodeId?: string; touchedNodeIds?: string[] };
    const cardId = created.cardId ?? created.nodeId ?? created.touchedNodeIds?.[0] ?? "";
    expect(cardId).toBeTruthy();

    const card = (await runTool("loom_canvas_query", ctx, {
      action: "get_card",
      card_id: cardId,
    })) as {
      card?: {
        storyboard?: {
          assets?: Array<{ id: string; kind: string; name: string }>;
          shots?: Array<{
            index: number;
            shotIndex0: number;
            characters?: Array<{ assetId: string }>;
            scene?: { assetId: string };
          }>;
        };
      };
    };

    const assets = card.card?.storyboard?.assets ?? [];
    const charAsset = assets.find((a) => a.kind === "character" && a.name === "Nova");
    const sceneAsset = assets.find((a) => a.kind === "scene" && a.name === "Nova");
    expect(charAsset).toBeDefined();
    expect(sceneAsset).toBeDefined();
    expect(charAsset?.id).not.toBe(sceneAsset?.id);

    const shot = card.card?.storyboard?.shots?.[0];
    expect(shot?.index).toBe(1);
    expect(shot?.shotIndex0).toBe(0);
    expect(shot?.characters?.[0]?.assetId).toBe(charAsset?.id);
    expect(shot?.scene?.assetId).toBe(sceneAsset?.id);
  });
});
