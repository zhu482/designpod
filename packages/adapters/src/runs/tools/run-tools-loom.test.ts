import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CREATION_ORIGIN_X,
  CREATION_ORIGIN_Y,
  WIDESCREEN_BLOCK_GAP_X,
} from "@designpod/canvas-contracts/canvas-layout";
import { buildLoomCanvasMapForPrompt } from "@designpod/studio-engine/canvas-context";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import { UPSTREAM_PROCESS_RESERVE_WIDTH } from "./loom-design/canvas-process-artifacts.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers, resolveLoomWorkspacePathForRun } from "./run-tools-loom.js";
import {
  claimPrecreatedCanvasCard,
  cleanupUnresolvedPrecreatedCanvasCards,
  getLoomServices,
  precreateLoomCanvasCardForStream,
  resolveSmartCardTitle,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-tools-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function fakeContext(
  dataDir: string,
  appendEvent?: (event: Record<string, unknown>) => Promise<void>,
): RunContext {
  return {
    deps: {
      dataDir,
      ...(appendEvent ? { events: { append: appendEvent } } : {}),
    },
    run: { spaceId: "space-1" },
    runId: "run-1",
    bot: { id: "bot-1" },
    thread: { id: "thread-1", groupId: null },
    workerId: "w-1",
    fence: 1,
    scripted: false,
    state: {
      precreatedCanvasCards: new Map(),
      pendingPrecreatePromises: new Map(),
    },
  } as unknown as RunContext;
}

async function runTool(
  name: keyof typeof loomToolHandlers,
  ctx: RunContext,
  args: Record<string, unknown>,
  executionId = "exec-1",
) {
  let output: unknown;
  const call: ToolCall = {
    name,
    args,
    executionId,
    finish(result: unknown) {
      output = result;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomToolHandlers[name]!(ctx, call);
  return output as Record<string, unknown>;
}

describe("resolveLoomWorkspacePathForRun", () => {
  it("resolves space and bot/group workspace path without creating directories", () => {
    const dataDir = makeDataDir();
    const botPath = resolveLoomWorkspacePathForRun(dataDir, "space-1", "bot-1", null);
    const groupPath = resolveLoomWorkspacePathForRun(dataDir, "space-1", "bot-1", "grp-9");

    expect(botPath).toBe(join(dataDir, "loom-workspaces", "space-1", "bot-1"));
    expect(groupPath).toBe(join(dataDir, "loom-workspaces", "space-1", "group-grp-9"));
    expect(existsSync(botPath!)).toBe(false);
    expect(existsSync(groupPath!)).toBe(false);
    expect(resolveLoomWorkspacePathForRun(dataDir, "../bad", "bot-1")).toBeNull();
  });
});

describe("loomToolHandlers canvas schema alignment", () => {
  it("writes files into workbenchBasicNodes with numeric loomLastAiEdit.at and concrete projectId", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const writeResult = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/pages/landing.html",
      text: "<!doctype html><html><body><h1>Loom</h1></body></html>",
      card_title: "官网落地页",
    });

    expect(writeResult.ok).toBe(true);
    const canvasCard = writeResult.canvasCard as {
      nodeId: string;
      revision: number;
      projectId: string;
    };
    expect(canvasCard.projectId).toBe("default");
    expect(canvasCard.nodeId).toMatch(/^basic-page-/);

    const canvasRead = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
      project_id: canvasCard.projectId,
    });
    const state = canvasRead.state as Record<string, unknown>;
    const basicNodes = state.workbenchBasicNodes as Array<Record<string, unknown>>;
    expect(basicNodes).toHaveLength(1);
    expect(basicNodes[0]).toMatchObject({
      id: canvasCard.nodeId,
      kind: "page",
      artifactFormat: "html",
      title: "官网落地页",
      projectFilePath: "outputs/pages/landing.html",
    });
    const aiEdit = state.loomLastAiEdit as { nodeIds: string[]; at: unknown };
    expect(aiEdit.nodeIds).toEqual([canvasCard.nodeId]);
    expect(typeof aiEdit.at).toBe("number");

    const wsPath = resolveLoomWorkspacePathForRun(dataDir, "space-1", "bot-1", null)!;
    const map = buildLoomCanvasMapForPrompt(wsPath, canvasCard.projectId);
    expect(map).toContain("官网落地页");
    expect(map).toContain(canvasCard.nodeId);
  });

  it("supports creating and updating note, presentation, and image cards via applyQueuedOp", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const wsPath = resolveLoomWorkspacePathForRun(dataDir, "space-1", "bot-1", null)!;
    mkdirSync(join(wsPath, "outputs", "images"), { recursive: true });
    writeFileSync(join(wsPath, "outputs", "images", "poster.png"), "png-bytes");

    const createdNote = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      title: "设计思路",
      kind: "note",
      content: "初版方向",
    });
    expect(createdNote.ok).toBe(true);
    const noteId = createdNote.nodeId as string;

    const updatedNote = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      card_id: noteId,
      title: "设计思路 v2",
      kind: "note",
      content: "精修方向",
    });
    expect(updatedNote.ok).toBe(true);
    expect(updatedNote.nodeId).toBe(noteId);

    const createdDeck = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/presentations/pitch.html",
      text: '<section class="loom-slide" data-loom-slide="1" data-slide-title="封面"><h1>Pitch</h1></section>',
      card_title: "路演稿",
    });
    expect(createdDeck.ok).toBe(true);

    const createdImg = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      title: "主视觉海报",
      kind: "image",
      file_path: "outputs/images/poster.png",
    });
    expect(createdImg.ok).toBe(true);
    expect(createdImg.nodeId as string).toMatch(/^image-/);

    const canvasRead = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const state = canvasRead.state as Record<string, unknown>;
    const basicNodes = state.workbenchBasicNodes as Array<Record<string, unknown>>;
    const images = state.workbenchImages as Array<Record<string, unknown>>;

    expect(basicNodes.find((n) => n.id === noteId)).toMatchObject({
      title: "设计思路 v2",
      text: "精修方向",
    });
    expect(basicNodes.some((n) => n.artifactFormat === "presentation")).toBe(true);
    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({
      path: "outputs/images/poster.png",
      title: "主视觉海报",
    });
    expect(readFileSync(join(wsPath, "outputs", "presentations", "pitch.html"), "utf8")).toContain(
      "Pitch",
    );
  });

  it("reuses streaming precreated card in-place when loom_canvas(write_file) completes and emits thread.meta events", async () => {
    const dataDir = makeDataDir();
    const events: Array<Record<string, unknown>> = [];
    const appendEvent = vi.fn(async (event: Record<string, unknown>) => {
      events.push(event);
    });
    const ctx = fakeContext(dataDir, appendEvent);
    const executionId = JSON.stringify(["pi-tool", "main", "call-web-1"]);

    await precreateLoomCanvasCardForStream(ctx, {
      executionId,
      name: "loom_canvas",
      args: {
        action: "write_file",
        kind: "webpage",
        title: "定价页",
        filePath: "outputs/pages/pricing.html",
        statusText: "正在设计网页…",
      },
    });

    const duringRead = await runTool(
      "loom_canvas_query",
      ctx,
      { action: "overview", include_raw_state: true },
      "exec-read-1",
    );
    const duringNodes = (
      duringRead.state as { workbenchBasicNodes: Array<Record<string, unknown>> }
    ).workbenchBasicNodes;
    expect(duringNodes).toHaveLength(1);
    const preCardId = duringNodes[0]!.id as string;
    expect(duringNodes[0]).toMatchObject({
      kind: "page",
      title: "定价页",
      generation: { status: "running", detail: "正在设计网页…" },
    });
    expect(duringNodes[0]!.projectFilePath).toBeUndefined();

    const writeResult = await runTool(
      "loom_canvas",
      ctx,
      {
        action: "write_file",
        path: "outputs/pages/pricing.html",
        card_title: "SaaS 定价页",
        text: "<!doctype html><html><body><h1>Pricing</h1></body></html>",
      },
      executionId,
    );
    expect(writeResult.ok).toBe(true);
    expect((writeResult.canvasCard as { nodeId: string }).nodeId).toBe(preCardId);

    const afterRead = await runTool(
      "loom_canvas_query",
      ctx,
      { action: "overview", include_raw_state: true },
      "exec-read-2",
    );
    const afterNodes = (afterRead.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    expect(afterNodes).toHaveLength(1);
    expect(afterNodes[0]).toMatchObject({
      id: preCardId,
      title: "SaaS 定价页",
      projectFilePath: "outputs/pages/pricing.html",
    });
    expect(afterNodes[0]!.generation).toBeUndefined();
    expect(
      events.map((e) => (e.payload as { loomCanvas: { phase: string } }).loomCanvas.phase),
    ).toEqual(["creating", "updated"]);
  });

  it("supports generating placeholders for all 7 card types and marks aborted placeholders failed", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const imgPre = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      kind: "image",
      title: "海报占位",
      status: "generating",
    });
    const vidPre = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      kind: "video",
      title: "视频占位",
      status: "generating",
    });
    const sketchPre = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      kind: "reasoning",
      title: "白板占位",
      status: "generating",
    });

    const abortedExecId = JSON.stringify(["pi-tool", "main", "call-aborted-1"]);
    await precreateLoomCanvasCardForStream(ctx, {
      executionId: abortedExecId,
      name: "loom_canvas",
      args: {
        action: "write_file",
        kind: "document",
        title: "中断文档",
        filePath: "sources/text/aborted.md",
      },
    });

    await cleanupUnresolvedPrecreatedCanvasCards(ctx, "连接断开");

    const canvasRead = await runTool(
      "loom_canvas_query",
      ctx,
      { action: "overview", include_raw_state: true },
      "exec-read-all",
    );
    const state = canvasRead.state as {
      workbenchBasicNodes: Array<Record<string, unknown>>;
      workbenchImages: Array<Record<string, unknown>>;
    };

    expect(state.workbenchImages.find((img) => img.id === imgPre.nodeId)).toMatchObject({
      status: "generating",
      name: "海报占位",
    });
    expect(state.workbenchBasicNodes.find((n) => n.id === vidPre.nodeId)).toMatchObject({
      kind: "video",
      status: "generating",
    });
    expect(state.workbenchBasicNodes.find((n) => n.id === sketchPre.nodeId)).toMatchObject({
      kind: "sketch",
      generation: { status: "running" },
    });
    expect(state.workbenchBasicNodes.find((n) => n.title === "中断文档")).toBeUndefined();
    const existingDoc = await upsertNodeOnCanvas(
      getLoomServices(dataDir).canvasStore,
      "space-1::bot-1",
      {
        projectId: "default",
        title: "已有文档",
        kind: "document",
        content: "原始内容",
        status: "done",
      },
    );
    await precreateLoomCanvasCardForStream(ctx, {
      executionId: JSON.stringify(["pi-tool", "main", "call-aborted-existing"]),
      name: "loom_canvas",
      args: {
        action: "upsert_card",
        cardId: existingDoc.nodeId,
        kind: "document",
        title: "已有文档",
      },
    });
    await cleanupUnresolvedPrecreatedCanvasCards(ctx);
    const afterRestore = await runTool(
      "loom_canvas_query",
      ctx,
      { action: "overview", include_raw_state: true },
      "exec-read-restored",
    );
    const restoredNodes = (
      afterRestore.state as { workbenchBasicNodes: Array<Record<string, unknown>> }
    ).workbenchBasicNodes;
    const restoredExisting = restoredNodes.find((n) => n.id === existingDoc.nodeId);
    expect(restoredExisting).toBeDefined();
    expect(restoredExisting?.generation).toBeUndefined();
  });

  it("reconciles stale zombie and settled generating image cards and discloses activeTurnPrecreatedCardIds", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const { canvasStore, mediaService, mediaReady } = getLoomServices(dataDir);
    await mediaReady;

    const wsPath = resolveLoomWorkspacePathForRun(dataDir, "space-1", "bot-1", null)!;
    mkdirSync(join(wsPath, ".loom"), { recursive: true });
    mkdirSync(join(wsPath, "outputs", "images"), { recursive: true });
    writeFileSync(join(wsPath, "outputs", "images", "settled.png"), "png-bytes");

    // Seed a legacy zombie card (missing taskId + generatingStartedAt) AND an active task-tracked generating card.
    await upsertNodeOnCanvas(canvasStore, "space-1::bot-1", {
      cardId: "image-zombie-cat",
      title: "僵尸猫",
      kind: "image",
      status: "generating",
      taskId: "task-settled-1",
    });
    const snapBefore = await canvasStore.getCanvasState("space-1::bot-1", "default");
    const seededImages =
      (snapBefore.state?.workbenchImages as Array<Record<string, unknown>>) ?? [];
    expect(seededImages[0]).toMatchObject({ id: "image-zombie-cat", taskId: "task-settled-1" });
    expect(typeof seededImages[0]?.generatingStartedAt).toBe("number");

    // Overwrite state with a legacy zombie missing taskId & generatingStartedAt + one active stream card.
    await canvasStore.patchCanvasState({
      agentId: "space-1::bot-1",
      projectId: "default",
      changes: {
        workbenchImages: [
          {
            id: "image-zombie-cat",
            path: "",
            name: "一只猫",
            title: "一只猫",
            status: "generating",
            x: 80,
            y: 80,
            width: 320,
            height: 320,
          },
        ],
      },
      base: {},
      expectedRevision: snapBefore.revision,
    });

    const activeExecId = JSON.stringify(["pi-tool", "main", "call-active-dog"]);
    await precreateLoomCanvasCardForStream(ctx, {
      executionId: activeExecId,
      name: "loom_media",
      args: { action: "generate", kind: "image", title: "一只狗", prompt: "一只狗" },
    });

    // Prompt map synchronously marks the legacy zombie as interrupted rather than generating.
    const mapBeforeReconcile = buildLoomCanvasMapForPrompt(wsPath, "default");
    expect(mapBeforeReconcile).toContain("[已中断]");

    // Reading canvas prunes the empty task-less/path-less zombie while keeping the active stream-precreated card intact.
    const readRes = await runTool(
      "loom_canvas_query",
      ctx,
      { action: "overview", include_raw_state: true, project_id: "default" },
      "exec-read-z",
    );
    expect(Array.isArray(readRes.activeTurnPrecreatedCardIds)).toBe(true);
    expect((readRes.activeTurnPrecreatedCardIds as string[]).length).toBe(1);

    const images = (readRes.state as { workbenchImages: Array<Record<string, unknown>> })
      .workbenchImages;
    const healedZombie = images.find((img) => img.id === "image-zombie-cat");
    const activeCard = images.find((img) => img.name === "一只狗");
    expect(healedZombie).toBeUndefined();
    expect(activeCard?.status).toBe("generating");

    // Startup recovery heals even recent orphaned cards without active running jobs.
    expect(
      await mediaService.reconcileCanvasGeneratingCards("space-1::bot-1", "default", {
        isStartupRecovery: true,
      }),
    ).toBe(true);
    expect(await mediaService.reconcileCanvasGeneratingCards("space-1::bot-1", "default")).toBe(
      false,
    );
  });

  it("keeps placeholder generating and hands off to background when waitForTask times out while still running", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const { mediaService, mediaReady } = getLoomServices(dataDir);
    await mediaReady;

    const taskRecord = {
      taskId: "task-slow-1",
      agentId: "bot-1",
      projectId: "default",
      surface: "image" as const,
      status: "running" as const,
      model: "codex-gpt-image-2",
      provider: "codex" as const,
      prompt: "一只猫",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const genSpy = vi.spyOn(mediaService, "generate").mockResolvedValue(taskRecord);
    const snapSpy = vi.spyOn(mediaService, "getTaskSnapshot").mockReturnValue(taskRecord);
    let waitCall = 0;
    const waitSpy = vi.spyOn(mediaService, "waitForTask").mockImplementation(async () => {
      waitCall += 1;
      if (waitCall === 1) {
        throw new Error("图像生成等待超时");
      }
      return {
        ...taskRecord,
        status: "done",
        file: { name: "outputs/images/slow-cat.png", mime: "image/png" },
      };
    });

    const execId = JSON.stringify(["pi-tool", "main", "call-slow-cat"]);
    await precreateLoomCanvasCardForStream(ctx, {
      executionId: execId,
      name: "loom_media",
      args: { action: "generate", kind: "image", title: "一只猫", prompt: "一只猫" },
    });

    const res = await runTool(
      "loom_media",
      ctx,
      { action: "generate", kind: "image", title: "一只猫", prompt: "一只猫", wait: true },
      execId,
    );

    expect(res.ok).toBe(true);
    expect(res.pending).toBe(true);
    expect(waitSpy).toHaveBeenNthCalledWith(1, "task-slow-1", 45_000);
    expect(waitSpy).toHaveBeenNthCalledWith(2, "task-slow-1", 0);

    // Wait a tick for the background finalizer promise to settle
    await new Promise((r) => setTimeout(r, 20));
    const readRes = await runTool(
      "loom_canvas_query",
      ctx,
      { action: "overview", include_raw_state: true, project_id: "default" },
      "exec-read-slow",
    );
    const imgs = (readRes.state as { workbenchImages: Array<Record<string, unknown>> })
      .workbenchImages;
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toMatchObject({
      name: "一只猫",
      status: "ready",
      path: "outputs/images/slow-cat.png",
      taskId: "task-slow-1",
    });

    genSpy.mockRestore();
    snapSpy.mockRestore();
    waitSpy.mockRestore();
  });

  it("extracts real titles without blocking when card_title is omitted or passed as a raw filename", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    // 1) HTML without card_title -> auto-extracts <title>
    const htmlRes = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/pages/landing.html",
      text: "<!doctype html><html><head><title>2026 产品发布会官网</title></head><body><h1>发布</h1></body></html>",
    });
    expect(htmlRes.ok).toBe(true);

    // 2) HTML where AI accidentally passed raw filename as card_title -> auto-upgrades to <h1>
    const pricingRes = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/pages/pricing.html",
      card_title: "pricing.html",
      text: "<!doctype html><html><head><title>Document</title></head><body><h1>SaaS 套餐定价页</h1></body></html>",
    });
    expect(pricingRes.ok).toBe(true);

    // 3) Markdown without card_title -> auto-extracts # Heading
    const mdRes = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "sources/text/basic-text-abc123.md",
      text: "# Q4 增长复盘与规划\n\n核心指标同比增长 42%。",
    });
    expect(mdRes.ok).toBe(true);

    const readRes = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
      project_id: "default",
    });
    const nodes = (readRes.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const byPath = new Map(nodes.map((n) => [String(n.projectFilePath), n]));
    expect(byPath.get("outputs/pages/landing.html")?.title).toBe("2026 产品发布会官网");
    expect(byPath.get("outputs/pages/pricing.html")?.title).toBe("SaaS 套餐定价页");
    expect(byPath.get("sources/text/basic-text-abc123.md")?.title).toBe("Q4 增长复盘与规划");
  });

  it("creates real table, storyboard (with shots), audio, and clip cards onto the canvas", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    // 1) CSV via loom_canvas(write_file) -> real table card with parsed columns/rows
    const csvRes = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/tables/q4-metrics.csv",
      card_title: "Q4 核心指标表",
      text: '渠道,曝光量,转化率\n"短视频,信息流",120000,4.2%\n搜索广告,85000,6.1%\n',
    });
    expect(csvRes.ok).toBe(true);

    // 2) Storyboard JSON via loom_canvas(write_file) -> real storyboard card with populated shots & JSON title
    const sbRes = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/storyboards/tvc.storyboard.json",
      text: JSON.stringify({
        title: "夏日饮品 15 秒广告分镜",
        aspectRatio: "16:9",
        visualStyle: "清爽日系胶片感",
        shots: [
          { description: "冰块落入玻璃杯特写", shotSize: "特写", durationSec: 3 },
          { description: "气泡升腾阳光穿过", shotSize: "近景", durationSec: 4 },
        ],
      }),
    });
    expect(sbRes.ok).toBe(true);

    // 3) Audio & Clip via loom_canvas(upsert_card)
    const audioRes = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      kind: "audio",
      title: "发布会开场配乐",
      file_path: "outputs/audio/intro.mp3",
    });
    expect(audioRes.ok).toBe(true);

    const clipRes = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      kind: "clip",
      title: "产品宣传片粗剪",
      file_path: "outputs/clips/promo.timeline.json",
    });
    expect(clipRes.ok).toBe(true);

    const readRes = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
      project_id: "default",
    });
    const nodes = (readRes.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;

    const tableNode = nodes.find((n) => n.kind === "table");
    expect(tableNode).toMatchObject({
      kind: "table",
      title: "Q4 核心指标表",
      projectFilePath: "outputs/tables/q4-metrics.csv",
      tableData: {
        columns: ["渠道", "曝光量", "转化率"],
        rows: [
          ["短视频,信息流", "120000", "4.2%"],
          ["搜索广告", "85000", "6.1%"],
        ],
      },
    });

    const sbNode = nodes.find((n) => n.kind === "storyboard");
    expect(sbNode).toMatchObject({
      kind: "storyboard",
      title: "夏日饮品 15 秒广告分镜",
      projectFilePath: "outputs/storyboards/tvc.storyboard.json",
      storyboardEntryMode: "edit",
    });
    const shots = (sbNode?.storyboard as { shots?: unknown[] })?.shots ?? [];
    expect(shots).toHaveLength(2);

    expect(nodes.find((n) => n.kind === "audio")).toMatchObject({
      kind: "audio",
      title: "发布会开场配乐",
      projectFilePath: "outputs/audio/intro.mp3",
    });
    expect(nodes.find((n) => n.kind === "clip")).toMatchObject({
      kind: "clip",
      title: "产品宣传片粗剪",
      timelineFilePath: "outputs/clips/promo.timeline.json",
    });
  });

  it("populates markdown story body into text canvas cards written via loom_canvas(write_file)", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const storyBody =
      "# 雨停的那一站\n\n末班车开走的时候，雨还没停。\n\n牛奶在便利店第二排。明天见。";

    const res = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/stories/雨停的那一站.md",
      card_title: "雨停的那一站",
      text: storyBody,
    });
    expect(res.ok).toBe(true);

    const readRes = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
      project_id: "default",
    });
    const nodes = (readRes.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const textNode = nodes.find((n) => n.kind === "text");
    expect(textNode).toMatchObject({
      kind: "text",
      title: "雨停的那一站",
      text: storyBody,
      projectFilePath: "outputs/stories/雨停的那一站.md",
    });
  });

  it("localizes default card titles, stream previews, and interrupted errors when locale is 'en'", async () => {
    expect(resolveSmartCardTitle({ kind: "webpage" })).toBe("网页成果");
    expect(resolveSmartCardTitle({ kind: "webpage", locale: "en" })).toBe("Webpage Artifact");
    expect(resolveSmartCardTitle({ kind: "presentation", locale: "en" })).toBe("Presentation");
    expect(resolveSmartCardTitle({ kind: "clip", locale: "en" })).toBe("Video Timeline");

    const dataDir = makeDataDir();
    const ctx = Object.assign(fakeContext(dataDir), { locale: "en" });
    await precreateLoomCanvasCardForStream(ctx, {
      executionId: "exec-en-1",
      name: "loom_canvas",
      args: { action: "write_file", kind: "webpage", title: "Landing" },
    });

    const readBefore = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
      project_id: "default",
    });
    const nodesBefore = (
      readBefore.state as { workbenchBasicNodes: Array<Record<string, unknown>> }
    ).workbenchBasicNodes;
    expect(nodesBefore[0]).toMatchObject({
      title: "Landing",
      generation: { status: "running", detail: "Designing webpage…" },
    });

    await cleanupUnresolvedPrecreatedCanvasCards(ctx);
    const readAfter = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
      project_id: "default",
    });
    const nodesAfter = (readAfter.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    expect(nodesAfter).toHaveLength(0);
  });

  it("ignores a late tool_preview after the tool handler already claimed executionId (prevents duplicate failed ghost cards)", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    // Simulate race where tool handler starts and claims executionId BEFORE queued tool_preview runs
    const claimed = await claimPrecreatedCanvasCard(ctx, "exec-race-1");
    expect(claimed).toBeUndefined();

    // Late tool_preview arrives from the async stream queue
    await precreateLoomCanvasCardForStream(ctx, {
      executionId: "exec-race-1",
      name: "loom_media",
      args: { action: "generate", kind: "image", title: "迟到占位卡" },
    });

    // Turn ends and runs cleanupUnresolvedPrecreatedCanvasCards
    await cleanupUnresolvedPrecreatedCanvasCards(ctx);

    const overview = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
      project_id: "default",
    });
    const state = overview.state as {
      workbenchImages?: unknown[];
      workbenchBasicNodes?: unknown[];
    };
    expect(state.workbenchImages ?? []).toHaveLength(0);
    expect(state.workbenchBasicNodes ?? []).toHaveLength(0);
  });

  it("places stream-precreated presentations at the normal frontier gap unless upstream corridor reservation is explicitly opted in", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const { canvasStore } = getLoomServices(dataDir);
    const scopedKey = `${ctx.run.spaceId}::${ctx.bot.id}`;

    const existingWeb = await upsertNodeOnCanvas(canvasStore, scopedKey, {
      projectId: "default",
      title: "Apple 官网",
      kind: "webpage",
      filePath: "outputs/pages/apple.html",
      status: "done",
      x: CREATION_ORIGIN_X,
      y: CREATION_ORIGIN_Y,
      width: 534,
      height: 300,
    });
    expect(existingWeb.nodeId).toBeTruthy();

    await precreateLoomCanvasCardForStream(ctx, {
      executionId: "exec-ppt-frontier-1",
      name: "loom_slides",
      args: {
        action: "generate",
        kind: "presentation",
        title: "常规演示文稿",
      },
    });

    const snapAfterPrecreate = await canvasStore.getCanvasState(scopedKey, "default");
    const nodesAfterPrecreate = (
      snapAfterPrecreate.state as { workbenchBasicNodes: Array<Record<string, unknown>> }
    ).workbenchBasicNodes;
    const precreatedPpt = nodesAfterPrecreate.find((n) => n.title === "常规演示文稿");
    expect(precreatedPpt).toMatchObject({
      x: CREATION_ORIGIN_X + 534 + WIDESCREEN_BLOCK_GAP_X,
      y: CREATION_ORIGIN_Y,
    });

    const reservedPpt = await upsertNodeOnCanvas(canvasStore, scopedKey, {
      projectId: "default",
      title: "带过程卡的演示文稿",
      kind: "presentation",
      status: "generating",
      reserveUpstreamCorridor: true,
    });
    const snapAfterReserved = await canvasStore.getCanvasState(scopedKey, "default");
    const nodesAfterReserved = (
      snapAfterReserved.state as { workbenchBasicNodes: Array<Record<string, unknown>> }
    ).workbenchBasicNodes;
    const reservedNode = nodesAfterReserved.find((n) => n.id === reservedPpt.nodeId);
    const precreatedRight = Number(precreatedPpt!.x) + Number(precreatedPpt!.width);
    expect(reservedNode?.x).toBe(
      precreatedRight + WIDESCREEN_BLOCK_GAP_X + UPSTREAM_PROCESS_RESERVE_WIDTH,
    );
  });
});
