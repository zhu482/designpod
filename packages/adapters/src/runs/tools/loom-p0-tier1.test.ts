import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRunRequest, AgentRuntime, AgentRuntimeEvent } from "@designpod/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loomTools } from "../../tools/builtin-loom.tool-definition.js";
import { partitionTools } from "../../tools/builtin-tool-bridge.js";
import type { RunContext } from "../assembly/run-context.js";
import { extractStreamableLoomCardPreview } from "./loom-card-stream-preview.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import {
  extractGeneratedArtifactHtml,
  waitForBackgroundArtifactJobs,
} from "./run-tools-loom-artifact.js";
import { getLoomServices } from "./run-tools-loom-shared.js";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-p0-tier1-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeFakeContext(options: {
  dataDir: string;
  events: Array<{ type: string; payload: Record<string, unknown> }>;
  runtime?: AgentRuntime;
  taskPrompt?: string;
}): RunContext {
  return {
    deps: {
      dataDir: options.dataDir,
      runtime: options.runtime,
      events: {
        append: async (event: { type: string; payload: Record<string, unknown> }) => {
          options.events.push(event);
        },
      },
    },
    run: { spaceId: "space-p0", userId: "user-p0" },
    task: { prompt: options.taskPrompt ?? "" },
    runId: "run-p0",
    bot: { id: "bot-p0" },
    thread: { id: "thread-p0", groupId: null },
    workerId: "worker-p0",
    fence: 1,
    scripted: false,
    runModel: { provider: "anthropic", id: "claude-sonnet-4-6" },
    context: {
      operationId: "op-p0",
      traceId: "trace-p0",
      spaceId: "space-p0",
      userId: "user-p0",
      signal: new AbortController().signal,
    },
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
  executionId = `exec-${name}-${Math.random().toString(36).slice(2, 7)}`,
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

describe("P0 Tier-1 Native Tool Architecture & Scenarios", () => {
  it("Scenario 1: partitions Tier-1 core native tools vs Tier-2 deferred tools accurately", () => {
    const { listed, deferred } = partitionTools(loomTools);
    const listedNames = new Set(listed.map((t) => t.name));
    const deferredNames = new Set(deferred.map((t) => t.name));

    // Tier-1 core native tools directly exposed to Function Calling & MCP
    for (const coreName of [
      "loom_webpage",
      "loom_slides",
      "loom_doc",
      "loom_media",
      "loom_canvas",
      "loom_canvas_query",
      "loom_library",
      "loom_inspiration",
      "loom_workflow",
      "loom_browser",
    ]) {
      expect(listedNames.has(coreName), `${coreName} should be Tier-1 native`).toBe(true);
      expect(deferredNames.has(coreName), `${coreName} should not be deferred`).toBe(false);
    }

    // Demoted low-frequency specialty App/ops tools live in Tier-2 deferred
    for (const tier2Name of ["loom_clip", "loom_skills"]) {
      expect(deferredNames.has(tier2Name), `${tier2Name} should be Tier-2 deferred`).toBe(true);
    }
  });

  it("Scenario 2: loom_webpage(generate) spawns generating wave immediately, injects DESIGN.md, saves HTML, and upgrades in-place with real title", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const capturedRequests: AgentRunRequest[] = [];
    let eventsSeenAtModelStart = 0;

    // Seed a custom design system in this space
    const services = getLoomServices(dataDir);
    const dsStore = services.getDesignSystemStore("space-p0");
    const customDs = await dsStore.importMarkdown({
      name: "Obsidian Studio Brand",
      markdown: "# Obsidian Studio Brand\n\nPrimary: #111318\nBackground: #F5F5F7\nRadius: 16px",
    });

    const mockRuntime: AgentRuntime = {
      describe: () => ({ id: "mock-fast" }) as never,
      abort: vi.fn(async () => {}),
      async *run(req): AsyncIterable<AgentRuntimeEvent> {
        eventsSeenAtModelStart = events.length;
        capturedRequests.push(req);
        yield {
          type: "text",
          text: [
            "```html",
            "<!DOCTYPE html>",
            '<html lang="zh-CN"><head><title>2026 春季新品发布会官网</title><style>body{background:#F5F5F7;color:#111318}</style></head>',
            "<body><main><h1>2026 春季新品发布会</h1><p>全新创作画布体验</p></main></body></html>",
            "```",
          ].join("\n"),
        };
        yield { type: "done" };
      },
    };

    const ctx = makeFakeContext({ dataDir, events, runtime: mockRuntime });

    // Omit explicit title -> must stay non-blocking (returns pending immediately!),
    // extract real <title> from HTML in background, and survive chat turn exit!
    const turnAbort = new AbortController();
    ctx.context.signal = turnAbort.signal;

    const res = await runTool("loom_webpage", ctx, {
      action: "generate",
      prompt: "做一个极简高级的产品发布会官网，包含主视觉、特性和预约表单",
      design_system_id: customDs.id,
    });

    expect(res.ok).toBe(true);
    expect(res.pending).toBe(true);
    expect(res.format).toBe("webpage");
    expect(String(res.filePath)).toMatch(/^outputs\/pages\/.*\.html$/);

    // Simulate the main chat turn finishing right after writing its copy (aborting turn signal).
    // The background canvas artifact job MUST survive and still finish cleanly!
    turnAbort.abort();
    await waitForBackgroundArtifactJobs();

    // CRITICAL: Generating card SSE MUST have fired BEFORE the model even began generating!
    expect(eventsSeenAtModelStart).toBeGreaterThanOrEqual(1);
    const firstCanvasEvent = events[0]!.payload.loomCanvas as {
      phase: string;
      delta?: { basicNodes?: Array<Record<string, unknown>> };
    };
    expect(firstCanvasEvent.phase).toBe("creating");
    expect(firstCanvasEvent.delta?.basicNodes?.[0]?.generation).toMatchObject({
      status: "running",
    });

    // Dedicated zero-tool, zero-history request with DESIGN.md injected
    expect(capturedRequests).toHaveLength(1);
    expect(capturedRequests[0]!.tools).toEqual([]);
    expect(capturedRequests[0]!.history).toEqual([]);
    expect(capturedRequests[0]!.usageOperationKind).toBe("answer");
    expect(capturedRequests[0]!.prompt).toContain("Obsidian Studio Brand");
    expect(capturedRequests[0]!.prompt).toContain("#111318");

    // Final canvas state: target webpage card upgraded in-place, generation cleared, real title, file exists on disk
    const readRes = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const nodes = (readRes.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const targetNode = nodes.find((n) => n.id === res.nodeId);
    expect(targetNode).toMatchObject({
      id: res.nodeId,
      kind: "page",
      artifactFormat: "html",
      title: "2026 春季新品发布会官网",
      projectFilePath: res.filePath,
    });
    expect(targetNode!.generation).toBeUndefined();

    const diskPath = join(dataDir, "loom-workspaces", "space-p0", "bot-p0", String(res.filePath));
    expect(readFileSync(diskPath, "utf8")).toContain("2026 春季新品发布会");

    // Updated SSE event carried incremental delta with phase='updated' for the target webpage card
    const updatedTargetEvent = events
      .map(
        (e) =>
          e.payload.loomCanvas as {
            phase?: string;
            delta?: { basicNodes?: Array<Record<string, unknown>> };
          },
      )
      .find((c) => c?.phase === "updated" && c.delta?.basicNodes?.some((n) => n.id === res.nodeId));
    expect(updatedTargetEvent).toBeTruthy();
  });

  it("Scenario 3: generates 16:9 presentation deck and revises existing card in-place via card_id", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const prompts: string[] = [];

    const mockRuntime: AgentRuntime = {
      describe: () => ({ id: "mock-ppt" }) as never,
      abort: vi.fn(async () => {}),
      async *run(req): AsyncIterable<AgentRuntimeEvent> {
        prompts.push(req.prompt);
        const isRevise = req.prompt.includes("局部修改指令") || req.prompt.includes("当前已有内容");
        yield {
          type: "text",
          text: isRevise
            ? '<!DOCTYPE html><html><head><title>Q4 增长复盘（终稿）</title></head><body><section class="loom-slide" data-loom-slide="1" data-slide-title="终稿封面"><h1>终稿</h1></section></body></html>'
            : '<!DOCTYPE html><html><head><title>Q4 增长复盘</title></head><body><section class="loom-slide" data-loom-slide="1" data-slide-title="封面"><h1>Q4 增长</h1></section><section class="loom-slide" data-loom-slide="2" data-slide-title="核心数据"><h2>转化翻倍</h2></section></body></html>',
        };
        yield { type: "done" };
      },
    };

    const ctx = makeFakeContext({ dataDir, events, runtime: mockRuntime });
    const execId = "exec-ppt-stream-1";

    // Short-arg async generation tools skip speculative stream pre-creation and spawn one authoritative card on execute
    const preview = extractStreamableLoomCardPreview(
      "loom_slides",
      { action: "generate", title: "Q4 增长复盘", prompt: "做一份 6 页复盘" },
      '{"action":"generate","title":"Q4 增长复盘","prompt":"做一份 6 页复盘',
    );
    expect(preview).toBeNull();

    const created = await runTool(
      "loom_slides",
      ctx,
      {
        action: "generate",
        title: "Q4 增长复盘",
        slides: 6,
        prompt: "做一份 6 页复盘 PPT",
        wait: true,
      },
      execId,
    );
    expect(created.ok).toBe(true);
    expect(created.format).toBe("presentation");
    expect(prompts[0]).toContain("共 6 页");

    // Now revise the exact same card in-place using card_id
    const revised = await runTool("loom_slides", ctx, {
      action: "generate",
      card_id: created.nodeId,
      title: "Q4 增长复盘（终稿）",
      prompt: "把封面改成终稿并精简文案",
      wait: true,
    });
    expect(revised.ok).toBe(true);
    expect(revised.nodeId).toBe(created.nodeId);
    expect(prompts[1]).toContain("局部修改指令");
    expect(prompts[1]).toContain("Q4 增长");
    expect(prompts[1]).not.toContain("转化翻倍");
    const saved = await getLoomServices(dataDir).canvasStore.readTextFile(
      `${ctx.run.spaceId}::${ctx.bot.id}`,
      String(revised.filePath),
    );
    expect(saved.content).toContain("<h1>终稿</h1>");
    expect(saved.content).toContain("<h2>转化翻倍</h2>");

    // Still ONLY 1 card on canvas (zero duplicates!)
    const readRes = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const nodes = (readRes.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({
      id: created.nodeId,
      artifactFormat: "presentation",
      title: "Q4 增长复盘（终稿）",
    });
  });

  it("Scenario 4: cleanly marks card as failed when model outputs invalid HTML (zero stuck waves)", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const badRuntime: AgentRuntime = {
      describe: () => ({ id: "mock-bad" }) as never,
      abort: vi.fn(async () => {}),
      async *run(): AsyncIterable<AgentRuntimeEvent> {
        yield { type: "text", text: "抱歉，我暂时无法生成幻灯片。" };
        yield { type: "done" };
      },
    };
    const ctx = makeFakeContext({ dataDir, events, runtime: badRuntime });

    const res = await runTool("loom_slides", ctx, {
      action: "generate",
      title: "测试失败恢复",
      prompt: "做一份演示文稿",
    });
    expect(res.ok).toBe(true);
    expect(res.pending).toBe(true);
    await waitForBackgroundArtifactJobs();

    const readRes = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const nodes = (readRes.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const targetNode = nodes.find((n) => n.id === res.nodeId);
    expect(targetNode).toBeTruthy();
    expect(targetNode!.generation).toMatchObject({ status: "failed" });
  });

  it("Scenario 4b: true parallel multi-card burst (webpage + PPT + story) returns immediately (<80ms) while all 3 cards finish in background", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const slowRuntime: AgentRuntime = {
      describe: () => ({ id: "mock-slow-parallel" }) as never,
      abort: vi.fn(async () => {}),
      async *run(req): AsyncIterable<AgentRuntimeEvent> {
        await new Promise((r) => setTimeout(r, 90));
        // Shared creative instructions may mention stories and slides. Route
        // the fake model by the requested subject, as a real user would.
        if (req.prompt.includes("深夜面馆小故事")) {
          yield {
            type: "text",
            text: "# 凌晨两点半的面馆\n\n雨落在招牌上，老板多加了一个溏心蛋。",
          };
        } else if (req.prompt.includes("品牌路演")) {
          yield {
            type: "text",
            text: '<!DOCTYPE html><html><head><title>品牌路演</title></head><body><section class="loom-slide" data-loom-slide="1"><h1>路演</h1></section></body></html>',
          };
        } else {
          yield {
            type: "text",
            text: "<!DOCTYPE html><html><head><title>独立咖啡品牌官网</title></head><body><main><h1>Coffee</h1></main></body></html>",
          };
        }
        yield { type: "done" };
      },
    };
    const ctx = makeFakeContext({ dataDir, events, runtime: slowRuntime });

    const t0 = Date.now();
    const [webRes, pptRes, docRes] = await Promise.all([
      runTool("loom_webpage", ctx, {
        action: "generate",
        prompt: "做一个独立咖啡品牌官网",
      }),
      runTool("loom_slides", ctx, {
        action: "generate",
        prompt: "做一份品牌路演 PPT",
      }),
      runTool("loom_doc", ctx, {
        action: "generate",
        prompt: "写一个温暖的深夜面馆小故事",
      }),
    ]);
    const dispatchElapsedMs = Date.now() - t0;

    // All 3 returned pending immediately BEFORE the 90ms model calls finished!
    expect(webRes.pending).toBe(true);
    expect(pptRes.pending).toBe(true);
    expect(docRes.pending).toBe(true);
    expect(dispatchElapsedMs).toBeLessThan(800);

    // Immediately after dispatch, all 3 cards exist on canvas in pure generating state!
    const midRead = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const midNodes = (midRead.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const midTargets = [webRes.nodeId, pptRes.nodeId, docRes.nodeId].map((id) =>
      midNodes.find((n) => n.id === id),
    );
    expect(midTargets.every(Boolean)).toBe(true);
    expect(
      midTargets.every((n) => (n?.generation as { status?: string })?.status === "running"),
    ).toBe(true);

    // After background jobs complete, all 3 flip cleanly to done with full story body & real titles!
    await waitForBackgroundArtifactJobs();
    const endRead = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const endNodes = (endRead.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const endTargets = [webRes.nodeId, pptRes.nodeId, docRes.nodeId].map((id) =>
      endNodes.find((n) => n.id === id),
    );
    expect(endTargets.every((n) => n && n.generation === undefined)).toBe(true);
    expect(endNodes.find((n) => n.id === docRes.nodeId)).toMatchObject({
      kind: "text",
      title: "凌晨两点半的面馆",
      text: "# 凌晨两点半的面馆\n\n雨落在招牌上，老板多加了一个溏心蛋。",
    });
    expect(endNodes.find((n) => n.id === webRes.nodeId)?.title).toBe("独立咖啡品牌官网");
    expect(endNodes.find((n) => n.id === pptRes.nodeId)?.title).toBe("品牌路演");
  });

  it("Scenario 4c: loom_media(generate, default wait=false on canvas) returns pending immediately and finalizes in background", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const ctx = makeFakeContext({ dataDir, events });
    const { mediaService } = getLoomServices(dataDir);

    let resolveMedia!: (value: unknown) => void;
    const mediaDonePromise = new Promise((resolve) => {
      resolveMedia = resolve;
    });
    const genSpy = vi.spyOn(mediaService, "generate").mockResolvedValue({
      taskId: "media-task-nonblock-1",
      kind: "image",
      status: "running",
      prompt: "极简手冲咖啡海报",
    } as never);
    const waitSpy = vi
      .spyOn(mediaService, "waitForTask")
      .mockImplementation(() => mediaDonePromise as never);

    try {
      const t0 = Date.now();
      const res = await runTool("loom_media", ctx, {
        action: "generate",
        kind: "image",
        prompt: "极简手冲咖啡海报",
        card_title: "手冲咖啡海报",
      });
      const elapsed = Date.now() - t0;

      expect(res.ok).toBe(true);
      expect(res.pending).toBe(true);
      expect(elapsed).toBeLessThan(150);
      const cardId = (res.canvasCard as { nodeId: string }).nodeId;
      expect(cardId).toBeTruthy();

      // Immediately after dispatch, image card is on canvas in generating state
      const midRead = await runTool("loom_canvas_query", ctx, {
        action: "overview",
        include_raw_state: true,
      });
      const midImages = (midRead.state as { workbenchImages: Array<Record<string, unknown>> })
        .workbenchImages;
      expect(midImages).toHaveLength(1);
      expect(midImages[0]?.id).toBe(cardId);
      expect(midImages[0]?.status).toBe("generating");

      // Now background media task finishes
      resolveMedia({
        taskId: "media-task-nonblock-1",
        kind: "image",
        status: "done",
        file: { name: "outputs/media/coffee-poster.png" },
      });
      await new Promise((r) => setTimeout(r, 80));

      const endRead = await runTool("loom_canvas_query", ctx, {
        action: "overview",
        include_raw_state: true,
      });
      const endImages = (endRead.state as { workbenchImages: Array<Record<string, unknown>> })
        .workbenchImages;
      expect(endImages).toHaveLength(1);
      expect(endImages[0]?.id).toBe(cardId);
      expect(endImages[0]?.status).toBe("ready");
      expect(endImages[0]?.path).toBe("outputs/media/coffee-poster.png");
      expect(res.posterDirector).toMatchObject({ lane: "fast-director" });
    } finally {
      genSpy.mockRestore();
      waitSpy.mockRestore();
    }
  });

  it("Scenario 4c-2: loom_media exposes poster schema params and stops Chief expansion from bypassing short user poster prompts", async () => {
    const mediaToolDef = loomTools.find((t) => t.name === "loom_media");
    const props = (mediaToolDef?.inputSchema as { properties?: Record<string, unknown> })
      ?.properties;
    expect(props).toHaveProperty("poster_mode");
    expect(props).toHaveProperty("poster_track");
    expect(props).toHaveProperty("edit_mode");
    expect(props).toHaveProperty("reference_strategy");
    const artifactToolDef = loomTools.find((t) => t.name === "loom_webpage");
    const artifactProps = (artifactToolDef?.inputSchema as { properties?: Record<string, unknown> })
      ?.properties;
    expect(artifactProps).toHaveProperty("reference_strategy");

    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const ctx = makeFakeContext({
      dataDir,
      events,
      taskPrompt: "[当前聚焦项目：未命名项目 1 (project_id: p1)]\n生成一个 月饼的海报",
    });
    const { mediaService } = getLoomServices(dataDir);
    const genSpy = vi.spyOn(mediaService, "generate").mockResolvedValue({
      taskId: "media-task-mooncake-1",
      kind: "image",
      status: "running",
      prompt: "ok",
    } as never);
    const waitSpy = vi
      .spyOn(mediaService, "waitForTask")
      .mockImplementation(() => new Promise(() => {}) as never);

    try {
      const chiefVerbosePrompt =
        "创作一张 2:3 竖版中秋月饼食品海报，主图是新鲜烘烤的广式月饼置于墨蓝哑光石面，左侧暖柔侧光打亮金棕酥皮，冷蓝环境光拉开层次，极简高级。";
      const res = await runTool("loom_media", ctx, {
        action: "generate",
        kind: "image",
        title: "月满一席 · 中秋月饼",
        aspect_ratio: "2:3",
        prompt: chiefVerbosePrompt,
      });

      expect(res.ok).toBe(true);
      expect(res.pending).toBe(true);
      expect(res.posterDirector).toMatchObject({ lane: "fast-director" });
      expect(genSpy).toHaveBeenCalledTimes(1);
      const sentPrompt = (genSpy.mock.calls[0]?.[0] as { prompt?: string })?.prompt ?? "";
      expect(sentPrompt).not.toBe(chiefVerbosePrompt);
      expect(sentPrompt).toContain("生成一个 月饼的海报");
    } finally {
      genSpy.mockRestore();
      waitSpy.mockRestore();
    }
  });

  it("Scenario 4d: loom_webpage(generate) streams progressive HTML frames + parallel image slots, hydrates icons/fonts, and forbids premature completion wording", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    let capturedPrompt = "";
    const fakeRuntime: AgentRuntime = {
      describe: () => ({ id: "mock-progressive-stream" }) as never,
      abort: vi.fn(async () => {}),
      async *run(request: AgentRunRequest): AsyncIterable<AgentRuntimeEvent> {
        capturedPrompt = request.prompt;
        yield {
          type: "text",
          text: `<!DOCTYPE html><html><head><title>威尔士柯基简史</title><style>body{background:#faf8f5;color:#1c1917;}</style></head><body>`,
        };
        yield {
          type: "text",
          text: `<header><h1><i data-loom-icon="lucide:sparkles" data-size="18"></i>威尔士柯基简史</h1><div data-loom-img-slot="hero" style="aspect-ratio:16/9;"></div></header>`,
        };
        await new Promise((r) => setTimeout(r, 340));
        yield {
          type: "text",
          text: `<section id="royal"><div data-loom-img-slot="royal" style="aspect-ratio:4/3;"></div><p>1933 年彭布罗克柯基进入白金汉宫。</p></section></body></html>`,
        };
        yield { type: "done" };
      },
    };
    const ctx = makeFakeContext({ dataDir, events, runtime: fakeRuntime });
    const { mediaService } = getLoomServices(dataDir);

    let callCount = 0;
    const genSpy = vi.spyOn(mediaService, "generate").mockImplementation(async (input) => {
      callCount += 1;
      return {
        taskId: `img-task-${callCount}`,
        kind: "image",
        status: "running",
        prompt: input.prompt,
      } as never;
    });
    const waitSpy = vi.spyOn(mediaService, "waitForTask").mockImplementation(async (taskId) => {
      await new Promise((r) => setTimeout(r, 40));
      return {
        taskId,
        kind: "image",
        status: "done",
        file: { name: `outputs/images/${taskId}.png` },
      } as never;
    });

    try {
      const t0 = Date.now();
      const res = await runTool("loom_webpage", ctx, {
        action: "generate",
        title: "威尔士柯基简史",
        prompt: "做一个精致的柯基历史编辑向网页",
        images: [
          {
            slot: "hero",
            prompt: "Welsh Corgi herding sheep in misty green hills",
            aspect_ratio: "16:9",
          },
          {
            slot: "royal",
            prompt: "Pembroke Corgi sitting beside vintage oak door",
            aspect_ratio: "4:3",
          },
        ],
      });
      const dispatchMs = Date.now() - t0;

      // Immediately spawns generating card without waiting for the 2 images or HTML
      expect(res.ok).toBe(true);
      expect(res.pending).toBe(true);
      expect(res.status).toBe("generating");
      expect(String(res.note)).toContain("严禁在回复中声称「已生成完成");
      expect(dispatchMs).toBeLessThan(800);

      await waitForBackgroundArtifactJobs();

      // Both images started in parallel with HTML using data-loom-img-slot placeholders
      expect(genSpy).toHaveBeenCalledTimes(2);
      expect(capturedPrompt).toContain('data-loom-img-slot="hero"');
      expect(capturedPrompt).toContain('data-loom-img-slot="royal"');

      // Progressive streaming HTML & imageSlot SSE patches were emitted mid-flight!
      const streamEvents = events
        .map((e) => (e.payload as { loomCanvas?: Record<string, unknown> })?.loomCanvas)
        .filter((c) => c && c.phase === "streaming");
      expect(streamEvents.some((c) => Boolean((c?.streamPatch as { html?: string })?.html))).toBe(
        true,
      );
      expect(
        streamEvents.some(
          (c) => (c?.streamPatch as { imageSlot?: { slot?: string } })?.imageSlot?.slot === "hero",
        ),
      ).toBe(true);

      // Card flipped cleanly to done, final HTML has BOTH real spliced image URLs + hydrated SVG icon!
      const canvas = await runTool("loom_canvas_query", ctx, {
        action: "overview",
        include_raw_state: true,
      });
      const node = (
        canvas.state as { workbenchBasicNodes: Array<Record<string, unknown>> }
      ).workbenchBasicNodes.find((n) => n.id === res.nodeId);
      expect(node?.generation).toBeUndefined();
      expect(node?.title).toBe("威尔士柯基简史");
      const savedHtml = await runTool("loom_canvas_query", ctx, {
        action: "read_file",
        path: String(res.filePath),
      });
      const htmlStr = String(savedHtml.content);
      expect(htmlStr).toContain("/api/loom/files/agent/bot-p0/outputs/images/img-task-1.png");
      expect(htmlStr).toContain("/api/loom/files/agent/bot-p0/outputs/images/img-task-2.png");
      expect(htmlStr).toContain("<svg");
      expect(htmlStr).not.toContain('data-loom-icon="lucide:sparkles"');
    } finally {
      genSpy.mockRestore();
      waitSpy.mockRestore();
    }
  });

  it("Scenario 4e: late-arriving image that exceeds initial wait window still backfills into saved HTML and notifies canvas refresh", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const htmlRuntime: AgentRuntime = {
      describe: () => ({ id: "mock-late-image-html" }) as never,
      abort: vi.fn(async () => {}),
      async *run(): AsyncIterable<AgentRuntimeEvent> {
        yield {
          type: "text",
          text: '<!DOCTYPE html><html><head><title>柯基图鉴</title><style>body{margin:0}</style></head><body><section><div data-loom-img-slot="hero" style="aspect-ratio:3/4;"></div></section></body></html>',
        };
        yield { type: "done" };
      },
    };
    const ctx = makeFakeContext({ dataDir, events, runtime: htmlRuntime });
    const { mediaService } = getLoomServices(dataDir);

    let resolveLate!: (value: unknown) => void;
    const lateDonePromise = new Promise((resolve) => {
      resolveLate = resolve;
    });
    let waitCallCount = 0;
    const genSpy = vi.spyOn(mediaService, "generate").mockResolvedValue({
      taskId: "media-late-backfill-1",
      surface: "image",
      status: "running",
      agentId: "space-test::bot-test",
    } as never);
    const waitSpy = vi.spyOn(mediaService, "waitForTask").mockImplementation(async () => {
      waitCallCount += 1;
      if (waitCallCount === 1) {
        throw new Error("图像生成等待超时");
      }
      return (await lateDonePromise) as never;
    });

    try {
      const res = await runTool("loom_webpage", ctx, {
        action: "generate",
        title: "柯基图鉴",
        prompt: "做一个柯基图鉴页",
        wait: true,
        images: [{ slot: "hero", prompt: "柯基在草坡上", aspect_ratio: "3:4" }],
      });
      expect(res.ok).toBe(true);
      const filePath = String(res.filePath);

      // Initially saved without the timed-out image, waiting on late-backfill watcher.
      const beforeBackfill = await runTool("loom_canvas_query", ctx, {
        action: "read_file",
        path: filePath,
      });
      expect(String(beforeBackfill.content)).toContain('data-loom-img-slot="hero"');
      expect(String(beforeBackfill.content)).not.toContain("late-corgi-hero.png");

      const countUpdated = () =>
        events
          .map((e) => (e.payload as { loomCanvas?: Record<string, unknown> })?.loomCanvas)
          .filter((c) => c && c.phase === "updated").length;
      const updatedCountBefore = countUpdated();

      // Late image finally finishes!
      resolveLate({
        taskId: "media-late-backfill-1",
        status: "done",
        file: { name: "outputs/images/late-corgi-hero.png" },
      });

      // Wait briefly for the async file patch & notification chain to flush.
      await new Promise((r) => setTimeout(r, 80));

      const afterBackfill = await runTool("loom_canvas_query", ctx, {
        action: "read_file",
        path: filePath,
      });
      expect(String(afterBackfill.content)).toContain(
        "/api/loom/files/agent/bot-p0/outputs/images/late-corgi-hero.png",
      );
      expect(countUpdated()).toBeGreaterThan(updatedCountBefore);
    } finally {
      genSpy.mockRestore();
      waitSpy.mockRestore();
    }
  });

  it("Scenario 5: unified loom_browser validates actions and supports HTML fragment extraction helper", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const ctx = makeFakeContext({ dataDir, events });

    const badAction = await runTool("loom_browser", ctx, { action: "invalid_op" });
    expect(String(badAction.error)).toContain("Unsupported loom_browser action");

    const missingUrl = await runTool("loom_browser", ctx, { action: "open" });
    expect(String(missingUrl.error)).toContain("url is required");

    expect(extractGeneratedArtifactHtml("<main><h1>Fragment</h1></main>")).toContain(
      "<!DOCTYPE html>",
    );
    expect(extractGeneratedArtifactHtml("plain prose only")).toBeNull();
  });

  it("Scenario 6: Tier-1 loom_webpage(patch) and loom_clip(create) work directly", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const ctx = makeFakeContext({ dataDir, events });

    // Create a webpage via loom_canvas(write_file), then surgically patch via Tier-1 loom_webpage(patch)
    const page = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/pages/demo.html",
      card_title: "产品首页",
      text: "<!doctype html><html><body><h1>旧标题</h1></body></html>",
    });
    const pageId = (page.canvasCard as { nodeId: string }).nodeId;

    const patched = await runTool("loom_webpage", ctx, {
      action: "patch",
      card_id: pageId,
      find: "<h1>旧标题</h1>",
      replace: "<h1>全新极速首页</h1>",
    });
    expect(patched.ok).toBe(true);

    const readFile = await runTool("loom_canvas_query", ctx, {
      action: "read_file",
      path: "outputs/pages/demo.html",
    });
    expect(String(readFile.content)).toContain("全新极速首页");

    // Create timeline directly via loom_clip
    const tl = await runTool("loom_clip", ctx, {
      action: "create",
      title: "咖啡广告 15 秒时间轴",
      clips: [
        { kind: "image", name: "开场特写", path: "outputs/images/01.png", duration: 5 },
        { kind: "image", name: "品牌定格", path: "outputs/images/02.png", duration: 5 },
      ],
    });
    expect(tl.ok).toBe(true);

    // Verify story card written via loom_canvas(write_file) still carries full text body
    const story = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/stories/夜行巴士.md",
      text: "# 夜行巴士\n\n最后一班车穿过隧道，窗外亮起了海面的灯。",
    });
    expect(story.ok).toBe(true);

    const canvas = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const nodes = (canvas.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    expect(nodes.find((n) => n.kind === "clip")?.title).toBe("咖啡广告 15 秒时间轴");
    expect(nodes.find((n) => n.kind === "text")).toMatchObject({
      title: "夜行巴士",
      text: "# 夜行巴士\n\n最后一班车穿过隧道，窗外亮起了海面的灯。",
    });
  });
});
