import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveFfmpegBinary } from "@designpod/studio-engine/web-design";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loomTools } from "../../tools/builtin-loom.tool-definition.js";
import { BUILTIN_AGENT_SKILLS } from "../../tools/builtin-skills.prompt.js";
import type { RunContext } from "../assembly/run-context.js";
import { DESIGNPOD_STUDIO_SYSTEM_PROMPT } from "../assembly/run-instructions.prompt.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import { getLoomServices } from "./run-tools-loom-shared.js";

const TINY_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);
const TINY_MP3_BYTES = Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x00dummy-mp3-frame", "utf8");

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-module1-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient handle cleanup delays.
    }
  }
});

function fakeContext(dataDir: string, spaceId = "space-m1", botId = "bot-m1"): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId },
    bot: { id: botId },
    thread: { groupId: null },
    runModel: { provider: "openai", id: "gpt-4o-mini", apiKey: "test-key" },
  } as unknown as RunContext;
}

async function runTool(
  name: keyof typeof loomToolHandlers,
  ctx: RunContext,
  args: Record<string, unknown>,
) {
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
  return output as Record<string, unknown>;
}

describe("Module 1: Infinite Canvas & 8 Detail Editors end-to-end", () => {
  it("covers version history, primary promotion, slide reorder/ratio, pptx/table export, reasoning graph, and table patch", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const { canvasStore } = getLoomServices(dataDir);
    const agentKey = "space-m1::bot-m1";

    // Seed an image with version history & alternate primary switching
    await canvasStore.writeFile({
      agentId: agentKey,
      path: "outputs/images/v1.png",
      base64: TINY_PNG_BYTES.toString("base64"),
    });
    await canvasStore.writeFile({
      agentId: agentKey,
      path: "outputs/images/v2.png",
      base64: TINY_PNG_BYTES.toString("base64"),
    });
    const imgCard = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      kind: "image",
      title: "主视觉海报",
      file_path: "outputs/images/v1.png",
    });
    expect(imgCard.ok).toBe(true);
    const imgCardId = String(imgCard.nodeId);

    const promoted = await runTool("loom_canvas", ctx, {
      action: "set_primary_version",
      card_id: imgCardId,
      file_path: "outputs/images/v2.png",
    });
    expect(promoted.ok).toBe(true);

    const history = await runTool("loom_canvas", ctx, {
      action: "list_card_history",
      card_id: imgCardId,
    });
    expect(history.ok).toBe(true);
    expect(history.currentPath).toBe("outputs/images/v2.png");
    expect((history.versions as unknown[]).length).toBeGreaterThanOrEqual(2);

    // Slide reorder, set_aspect_ratio & PPTX export
    const deckHtml = `<!doctype html><html><body>
      <section class="loom-slide" data-loom-slide="1" data-slide-title="开篇" data-speaker-notes="开场"><h1>A</h1></section>
      <section class="loom-slide" data-loom-slide="2" data-slide-title="结论" data-speaker-notes="总结"><h2>B</h2></section>
    </body></html>`;
    const deckCard = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/presentations/q4.html",
      card_title: "Q4 汇报",
      text: deckHtml,
    });
    expect(deckCard.ok).toBe(true);
    const deckCardId = String((deckCard.canvasCard as { nodeId: string }).nodeId);

    const reordered = await runTool("loom_slides", ctx, {
      action: "update_slide",
      card_id: deckCardId,
      slide_action: "reorder",
      from_index: 2,
      to_index: 1,
    });
    expect(reordered.ok).toBe(true);

    const ratioRes = await runTool("loom_slides", ctx, {
      action: "update_slide",
      card_id: deckCardId,
      slide_action: "set_aspect_ratio",
      aspect_ratio: "4:3",
    });
    expect(ratioRes.aspectRatio).toBe("4:3");

    const pptxRes = await runTool("loom_slides", ctx, {
      action: "export",
      format: "pptx",
      card_id: deckCardId,
      aspect_ratio: "4:3",
    });
    expect(pptxRes.ok).toBe(true);
    expect(String(pptxRes.outputPath)).toMatch(/\.pptx$/);
    const absPptx = await canvasStore.resolveSafeFilePath(agentKey, String(pptxRes.outputPath));
    expect(existsSync(absPptx)).toBe(true);
    const pptxBytes = readFileSync(absPptx);
    expect(pptxBytes.subarray(0, 2).toString("utf8")).toBe("PK");
    expect(pptxBytes.includes("ppt/slides/slide1.xml")).toBe(true);

    // Reasoning whiteboard structured nodes/edges via unified draw action
    const boardCard = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/whiteboards/plan.reasoning.json",
      card_title: "方案结构图",
      text: "{}",
    });
    const boardCardId = String((boardCard.canvasCard as { nodeId: string }).nodeId);
    const boardUpdated = await runTool("loom_whiteboard", ctx, {
      action: "draw",
      card_id: boardCardId,
      replace_board: true,
      nodes: [
        { id: "a", title: "需求输入" },
        { id: "b", title: "设计方案" },
      ],
      edges: [{ from: "a", to: "b", label: "推导" }],
    });
    expect(boardUpdated.ok).toBe(true);
    expect(boardUpdated.nodeCount).toBe(2);
    expect(boardUpdated.edgeCount).toBe(1);
    const savedBoardRaw = await canvasStore.readTextFile(
      agentKey,
      "outputs/whiteboards/plan.reasoning.json",
    );
    expect(savedBoardRaw.content).toContain('"previewSvg": "<svg');

    // Table surgical edits + TSV/JSON export
    const tableCard = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/tables/budget.csv",
      card_title: "渠道预算表",
      text: "渠道,预算\n抖音,5000\n",
    });
    const tableCardId = String((tableCard.canvasCard as { nodeId: string }).nodeId);
    const patched = await runTool("loom_doc", ctx, {
      action: "patch_table",
      card_id: tableCardId,
      table_action: "add_row",
      values: { 渠道: "小红书", 预算: "8000" },
    });
    expect(patched.ok).toBe(true);
    expect(patched.rowCount).toBe(2);
    expect(patched.columns).toEqual(["渠道", "预算"]);

    const sortedTable = await runTool("loom_doc", ctx, {
      action: "patch_table",
      card_id: tableCardId,
      table_action: "sort",
      column: "预算",
      direction: "desc",
    });
    expect(sortedTable.ok).toBe(true);

    const tsvExport = await runTool("loom_doc", ctx, {
      action: "export",
      format: "tsv",
      card_id: tableCardId,
    });
    expect(tsvExport.ok).toBe(true);
    const absTsv = await canvasStore.resolveSafeFilePath(agentKey, String(tsvExport.outputPath));
    expect(readFileSync(absTsv, "utf8")).toContain("小红书\t8000");

    const jsonExport = await runTool("loom_doc", ctx, {
      action: "export",
      format: "json",
      card_id: tableCardId,
    });
    expect(jsonExport.ok).toBe(true);
    const absJson = await canvasStore.resolveSafeFilePath(agentKey, String(jsonExport.outputPath));
    const parsedJson = JSON.parse(readFileSync(absJson, "utf8")) as Array<Record<string, string>>;
    expect(parsedJson[0]).toEqual({ 渠道: "小红书", 预算: "8000" });
  });

  it("covers storyboard asset binding, batch shot generation, image edits, clip timeline, music->audio card, and design system placement", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const services = getLoomServices(dataDir);
    const { canvasStore, mediaService } = services;
    const agentKey = "space-m1::bot-m1";

    await canvasStore.writeFile({
      agentId: agentKey,
      path: "inputs/char-hero.png",
      base64: TINY_PNG_BYTES.toString("base64"),
    });
    await canvasStore.writeFile({
      agentId: agentKey,
      path: "outputs/images/shot-1.png",
      base64: TINY_PNG_BYTES.toString("base64"),
    });
    await canvasStore.writeFile({
      agentId: agentKey,
      path: "outputs/images/cutout-1.png",
      base64: TINY_PNG_BYTES.toString("base64"),
    });
    await canvasStore.writeFile({
      agentId: agentKey,
      path: "outputs/music/theme.mp3",
      base64: TINY_MP3_BYTES.toString("utf8"),
    });

    let seq = 0;
    vi.spyOn(mediaService, "generate").mockImplementation(async (input) => {
      seq += 1;
      return {
        taskId: `mock-task-${seq}`,
        agentId: input.agentId,
        surface: input.surface ?? "image",
        status: "running",
        model: input.model ?? "mock-model",
        provider: "mock",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    });
    vi.spyOn(mediaService, "waitForTask").mockImplementation(async (taskId) => {
      const name =
        taskId === "mock-task-2"
          ? "outputs/images/cutout-1.png"
          : taskId === "mock-task-3"
            ? "outputs/music/theme.mp3"
            : "outputs/images/shot-1.png";
      return {
        taskId,
        agentId: agentKey,
        surface: name.endsWith(".mp3") ? "music" : "image",
        status: "done",
        model: "mock-model",
        provider: "mock",
        file: { name },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as never;
    });

    // Storyboard create -> bind_assets -> generate_shots
    const sb = await runTool("loom_storyboard", ctx, {
      action: "create",
      title: "新品短片分镜",
      shots: [{ id: "s1", title: "主角登场", prompt: "霓虹雨夜回头" }],
    });
    expect(sb.ok).toBe(true);
    const sbId = String((sb.touchedNodeIds as string[])[0]);

    const bound = await runTool("loom_storyboard", ctx, {
      action: "bind_assets",
      card_id: sbId,
      assets: [
        { id: "char-1", kind: "character", name: "主角小夏", imagePath: "inputs/char-hero.png" },
      ],
    });
    expect(bound.ok).toBe(true);
    expect(bound.boundCount).toBe(1);

    const generatedShots = await runTool("loom_storyboard", ctx, {
      action: "generate_shots",
      card_id: sbId,
      shot_indices: [0],
    });
    expect(generatedShots.ok).toBe(true);
    expect(generatedShots.succeededCount).toBe(1);

    // Image edit_image (AI cutout)
    const imgCard = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      kind: "image",
      title: "待抠图商品",
      file_path: "outputs/images/shot-1.png",
    });
    const cutout = await runTool("loom_media", ctx, {
      action: "edit_image",
      card_id: imgCard.nodeId,
      edit_mode: "cutout",
    });
    expect(cutout.ok).toBe(true);
    expect(cutout.filePath).toBe("outputs/images/cutout-1.png");

    // Local image edit validation guard (negative crop dimensions rejected cleanly)
    const badCrop = await runTool("loom_media", ctx, {
      action: "edit_image",
      card_id: imgCard.nodeId,
      edit_mode: "crop",
      crop_rect: { x: 0, y: 0, width: 0, height: 10 },
    });
    expect(badCrop.error).toMatch(/positive width and height/i);

    // Music generation landing on canvas as native kind="audio" card
    const musicRes = await runTool("loom_media", ctx, {
      action: "generate",
      kind: "music",
      title: "赛博朋克主题曲",
      prompt: "Synthwave electronic BGM at 118 BPM with warm analog bass",
      wait: true,
    });
    expect(musicRes.ok).toBe(true);
    const audioNodeId = (musicRes.canvasCard as { nodeId?: string } | undefined)?.nodeId;
    expect(audioNodeId).toBeTruthy();

    // Clip timeline create -> add_clip -> add_marker -> set_settings
    const clipCreated = await runTool("loom_clip", ctx, {
      action: "create",
      title: "产品宣传片剪辑",
      clips: [{ kind: "audio", name: "主题曲", path: "outputs/music/theme.mp3", duration: 6 }],
    });
    expect(clipCreated.ok).toBe(true);
    const clipCardId = String(clipCreated.cardId);

    const clipAdded = await runTool("loom_clip", ctx, {
      action: "add_clip",
      card_id: clipCardId,
      kind: "image",
      name: "片头画面",
      path: "outputs/images/shot-1.png",
      duration: 3,
    });
    expect(clipAdded.ok).toBe(true);
    expect(clipAdded.clipCount).toBe(2);

    const markerRes = await runTool("loom_clip", ctx, {
      action: "add_marker",
      card_id: clipCardId,
      time: 3,
      label: "主标题切入",
    });
    expect(markerRes.ok).toBe(true);

    // Place Design System card wired to targets
    const dsStore = services.getDesignSystemStore("space-m1");
    const dsList = await dsStore.listWithMirror();
    const firstDs = dsList.assets[0]!;
    expect(firstDs).toBeDefined();

    const placedDs = await runTool("loom_canvas", ctx, {
      action: "place_design_system",
      design_system_id: firstDs.id,
      target_card_ids: [String(imgCard.nodeId)],
    });
    expect(placedDs.ok).toBe(true);

    // Verify persisted storyboard assets & shot imagePath, audio card, and design-system wiring
    const canvasSnap = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const state = canvasSnap.state as {
      workbenchBasicNodes: Array<Record<string, unknown>>;
      workbenchEdges: Array<Record<string, unknown>>;
    };
    const sbCard = state.workbenchBasicNodes.find((n) => n.id === sbId);
    const sbData = sbCard?.storyboard as {
      assets?: Array<{ imagePath?: string }>;
      shots?: Array<{ imagePath?: string; images?: string[] }>;
    };
    expect(sbData?.assets?.[0]?.imagePath).toBe("inputs/char-hero.png");
    expect(sbData?.shots?.[0]?.imagePath).toBe("outputs/images/shot-1.png");
    expect(sbData?.shots?.[0]?.images).toContain("outputs/images/shot-1.png");

    // Verify local ffmpeg rotate edit if ffmpeg binary is available on this machine
    if (await resolveFfmpegBinary()) {
      const rotated = await runTool("loom_media", ctx, {
        action: "edit_image",
        card_id: imgCard.nodeId,
        edit_mode: "rotate",
        rotate_deg: 90,
      });
      expect(rotated.ok).toBe(true);
      expect(rotated.previousPath).toBe("outputs/images/cutout-1.png");
      const absRot = await canvasStore.resolveSafeFilePath(agentKey, String(rotated.filePath));
      expect(existsSync(absRot)).toBe(true);
    }

    const audioCard = state.workbenchBasicNodes.find((n) => n.id === audioNodeId);
    expect(audioCard?.kind).toBe("audio");
    expect(audioCard?.sourceMime).toBe("audio/mpeg");

    const dsCard = state.workbenchBasicNodes.find((n) => n.kind === "design-system");
    expect(dsCard?.designSystemId).toBe(firstDs.id);
    expect(
      state.workbenchEdges.some((e) => e.source === dsCard?.id && e.target === imgCard.nodeId),
    ).toBe(true);

    const webDesignSchema = loomTools.find((t) => t.name === "loom_webpage");
    const webDesignProps = webDesignSchema?.inputSchema.properties as
      | Record<string, unknown>
      | undefined;
    expect(webDesignProps?.check_tablet).toBeDefined();

    const byName = new Map(BUILTIN_AGENT_SKILLS.map((s) => [s.name, s]));
    expect(byName.get("DesignPod Slides")?.content).toContain("set_aspect_ratio");
    expect(byName.get("DesignPod Whiteboard")?.content).toContain("loom_whiteboard");
    expect(byName.get("DesignPod Music & Sound")?.content).toContain('kind: "music"');
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("图像与视频创作");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("outputs/pages/*.html");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("[卡片标题](canvas:");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("分镜脚本");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("视频剪辑时间轴");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_canvas");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_webpage");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_slides");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_doc");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_media");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_storyboard");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_clip");
  });
});
