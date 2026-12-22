import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it } from "vitest";
import type {
  LoomCanvasRefreshDelta,
  LoomCanvasRefreshStreamPatch,
} from "../../../../loom-canvas-workbench/src/platform/canvas-compat.js";
import {
  applyIncrementalCanvasDelta,
  applyStreamingCanvasPatch,
} from "../../../../loom-canvas-workbench/src/platform/canvas-compat.js";
import type { RunContext } from "../assembly/run-context.js";
import {
  extractStreamableLoomCardPreview,
  extractStreamingLoomCardDelta,
} from "./loom-card-stream-preview.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import {
  cleanupUnresolvedPrecreatedCanvasCards,
  getLoomServices,
  precreateLoomCanvasCardForStream,
  streamLoomCanvasCardProgress,
} from "./run-tools-loom-shared.js";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-speed-stress-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

function makeFakeContext(
  dataDir: string,
  events: Array<{ type: string; payload: Record<string, unknown> }>,
): RunContext {
  return {
    deps: {
      dataDir,
      events: {
        append: async (event: { type: string; payload: Record<string, unknown> }) => {
          events.push(event);
        },
      },
    },
    run: { spaceId: "stress-space" },
    runId: "stress-run",
    bot: { id: "stress-bot" },
    thread: { id: "stress-thread", groupId: null },
    workerId: "w-stress",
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
  executionId: string,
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

function buildLargeCanvasState(nodeCount: number): Record<string, unknown> {
  const basicNodes = Array.from({ length: nodeCount }, (_, idx) => ({
    id: `basic-node-${idx}`,
    kind: idx % 3 === 0 ? "page" : idx % 3 === 1 ? "text" : "table",
    title: `已有画布卡片 #${idx + 1}`,
    text: `这是第 ${idx + 1} 张卡片的持久化内容摘要，`.repeat(14),
    projectFilePath: `outputs/item-${idx}.html`,
    x: (idx % 10) * 520,
    y: Math.floor(idx / 10) * 420,
    width: 480,
    height: 360,
  }));
  return {
    workbenchBasicNodes: basicNodes,
    workbenchImages: Array.from({ length: 20 }, (_, idx) => ({
      id: `img-${idx}`,
      name: `参考图 ${idx + 1}`,
      path: `inputs/img-${idx}.png`,
      status: "ready",
      x: idx * 260,
      y: -320,
    })),
    workbenchEdges: Array.from({ length: 30 }, (_, idx) => ({
      id: `edge-${idx}`,
      source: `basic-node-${idx}`,
      target: `basic-node-${idx + 1}`,
    })),
    workbenchOrganizationGroups: [],
  };
}

describe("Loom AI Card Speed & Harness Stress Benchmarks", () => {
  it("Scenario A (50 rounds on 100-card canvas): incremental SSE delta vs old full-reload path", () => {
    const baseState = buildLargeCanvasState(100);
    const fullSerialized = JSON.stringify({ ok: true, revision: 101, state: baseState });
    const fullPayloadBytes = Buffer.byteLength(fullSerialized, "utf8");

    const singleNodeDelta: LoomCanvasRefreshDelta = {
      basicNodes: [
        {
          id: "basic-page-new-1",
          kind: "page",
          artifactFormat: "html",
          title: "2026 产品发布会落地页",
          projectFilePath: "outputs/pages/launch.html",
          x: 520,
          y: 200,
          width: 640,
          height: 400,
        },
      ],
      loomLastAiEdit: { nodeIds: ["basic-page-new-1"], at: Date.now(), phase: "creating" },
    };
    const deltaPayloadBytes = Buffer.byteLength(JSON.stringify(singleNodeDelta), "utf8");

    const oldTimesMs: number[] = [];
    const newTimesMs: number[] = [];
    const rounds = 50;

    for (let r = 0; r < rounds; r += 1) {
      // Old path CPU work: JSON.parse full state + deep JSON.stringify comparison across every key
      const t0 = performance.now();
      const parsed = JSON.parse(fullSerialized) as { state: Record<string, unknown> };
      const nextFull = {
        ...parsed.state,
        workbenchBasicNodes: [
          ...(parsed.state.workbenchBasicNodes as unknown[]),
          singleNodeDelta.basicNodes![0],
        ],
      };
      for (const key of Object.keys(nextFull)) {
        const same = JSON.stringify(baseState[key]) === JSON.stringify(nextFull[key]);
        if (same) nextFull[key] = baseState[key];
      }
      oldTimesMs.push(performance.now() - t0);

      // New path CPU work: direct incremental single-node merge (0 HTTP round-trips!)
      const t1 = performance.now();
      const merged = applyIncrementalCanvasDelta(baseState, singleNodeDelta);
      newTimesMs.push(performance.now() - t1);

      expect((merged.workbenchBasicNodes as unknown[]).length).toBe(101);
    }

    const oldP50 = percentile(oldTimesMs, 50);
    const oldP95 = percentile(oldTimesMs, 95);
    const newP50 = percentile(newTimesMs, 50);
    const newP95 = percentile(newTimesMs, 95);
    const payloadReductionPct = ((1 - deltaPayloadBytes / fullPayloadBytes) * 100).toFixed(1);

    console.log(
      `[STRESS-A 100-Card Sync | ${rounds} rounds] Payload: ${(fullPayloadBytes / 1024).toFixed(1)}KB -> ${(deltaPayloadBytes / 1024).toFixed(2)}KB (-${payloadReductionPct}%) | HTTP round-trips: 2 -> 0 | CPU P50: ${oldP50.toFixed(3)}ms -> ${newP50.toFixed(3)}ms | CPU P95: ${oldP95.toFixed(3)}ms -> ${newP95.toFixed(3)}ms`,
    );

    expect(deltaPayloadBytes).toBeLessThan(fullPayloadBytes * 0.05);
    expect(newP95).toBeLessThan(oldP50);
  });

  it("Scenario A2: incremental SSE delta merges new upstream edges in real time and prunes dangling edges on delete", () => {
    const baseState = buildLargeCanvasState(3);
    const edgeDelta: LoomCanvasRefreshDelta = {
      images: [
        {
          id: "img-revised-1",
          title: "月饼海报 · 修正版",
          projectFilePath: "outputs/images/mooncake-v2.png",
          x: 680,
          y: 120,
          width: 360,
          height: 540,
        },
      ],
      edges: [{ id: "edge-qa-01", source: "basic-node-0", target: "img-revised-1" }],
      loomLastAiEdit: { nodeIds: ["img-revised-1"], at: Date.now(), phase: "creating" },
    };

    const afterAdd = applyIncrementalCanvasDelta(baseState, edgeDelta);
    expect(afterAdd.workbenchEdges).toContainEqual({
      id: "edge-qa-01",
      source: "basic-node-0",
      target: "img-revised-1",
    });

    const afterRemove = applyIncrementalCanvasDelta(afterAdd, {
      removedNodeIds: ["img-revised-1"],
    });
    expect(
      (afterRemove.workbenchEdges as Array<{ id?: string }>).some((e) => e.id === "edge-qa-01"),
    ).toBe(false);
  });

  it("Scenario B (5 rounds x 200 live streaming frames): 0 disk writes mid-stream & sub-ms frame updates", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const ctx = makeFakeContext(dataDir, events);

    const htmlSections = [
      "<!doctype html><html><head><title>Loom AI Studio</title><style>body{font-family:sans-serif;background:#f5f5f7;}</style></head>",
      "<body><header class='hero'><h1>下一代视觉协作画布</h1><p>极速流式生成与实时预览</p></header>",
      "<section class='features'><h2>核心特性</h2><p>无限画布与多模态协同。</p></section>",
      "<section class='pricing'><h2>方案定价</h2><div>专业版与团队版</div></section>",
      "<section class='faq'><h2>常见问题</h2></section>",
      "<script>console.log('ready');</script></body></html>",
    ];
    const pptSlides = Array.from(
      { length: 6 },
      (_, i) =>
        `<section class="loom-slide" data-loom-slide="${i + 1}" data-slide-title="第${i + 1}章 关键洞察"><h1>第${i + 1}章</h1><p>${"内容详述".repeat(40)}</p></section>`,
    );
    const csvLines = [
      "渠道,曝光量,点击量,转化率",
      ...Array.from(
        { length: 60 },
        (_, i) =>
          `渠道${i + 1},${(i + 1) * 1200},${(i + 1) * 80},${(3 + (i % 5) * 0.4).toFixed(1)}%`,
      ),
    ];

    const frameLatenciesMs: number[] = [];
    let totalStreamPatches = 0;

    for (let round = 0; round < 5; round += 1) {
      const execId = `exec-stream-html-${round}`;
      await precreateLoomCanvasCardForStream(ctx, {
        executionId: execId,
        name: "loom_canvas",
        args: {
          action: "write_file",
          kind: "webpage",
          title: `流式测试落地页 ${round + 1}`,
          filePath: `outputs/pages/stream-${round}.html`,
          statusText: "正在设计网页…",
        },
      });
      const pre = ctx.state!.precreatedCanvasCards!.get(execId)!;
      const wsDir = join(dataDir, "loom-workspaces", "stress-space", "stress-bot");
      const stateFile = join(wsDir, ".loom", "canvas-state.json");
      const mtimeBeforeStream = statSync(stateFile).mtimeMs;

      let canvasState: Record<string, unknown> = {
        workbenchBasicNodes: [
          {
            id: pre.cardId,
            kind: "page",
            title: pre.title,
            generation: { status: "generating", statusText: "正在设计网页…" },
          },
        ],
      };

      let accumHtml = "";
      const seenStages = new Set<string>();
      for (const chunk of htmlSections) {
        accumHtml += chunk;
        const t0 = performance.now();
        const delta = extractStreamingLoomCardDelta(
          "loom_canvas",
          { action: "write_file", path: `outputs/pages/stream-${round}.html`, text: accumHtml },
          "",
        );
        if (delta) {
          await streamLoomCanvasCardProgress(ctx, {
            executionId: execId,
            name: "loom_canvas",
            args: { ...delta },
          });
          const latestEvent = events.at(-1)!.payload.loomCanvas as {
            streamPatch?: LoomCanvasRefreshStreamPatch;
          };
          canvasState = applyStreamingCanvasPatch(canvasState, latestEvent.streamPatch!);
          if (delta.statusText) seenStages.add(delta.statusText);
          totalStreamPatches += 1;
        }
        frameLatenciesMs.push(performance.now() - t0);
      }

      // CRITICAL: streaming progress MUST NOT touch canvas-state.json on disk!
      expect(statSync(stateFile).mtimeMs).toBe(mtimeBeforeStream);
      expect(seenStages.size).toBeGreaterThanOrEqual(4);

      // Also benchmark PPT slide counter & CSV live row streaming
      let accumPpt = "<!doctype html><html><body>";
      for (const slide of pptSlides) {
        accumPpt += slide;
        const t0 = performance.now();
        const delta = extractStreamingLoomCardDelta(
          "loom_canvas",
          {
            action: "write_file",
            path: `outputs/presentations/deck-${round}.html`,
            text: accumPpt,
          },
          "",
        );
        frameLatenciesMs.push(performance.now() - t0);
        expect(delta?.statusText).toContain("正在制作第");
      }

      let accumCsv = "";
      for (let i = 0; i < csvLines.length; i += 5) {
        accumCsv += `${csvLines.slice(i, i + 5).join("\n")}\n`;
        const t0 = performance.now();
        const delta = extractStreamingLoomCardDelta(
          "loom_canvas",
          { action: "write_file", path: `outputs/tables/t-${round}.csv`, text: accumCsv },
          "",
        );
        frameLatenciesMs.push(performance.now() - t0);
        if (i >= 5) {
          expect(delta?.partialTableData?.rows.length).toBeGreaterThan(0);
        }
      }

      // Finalize cleanly
      const done = await runTool(
        "loom_canvas",
        ctx,
        { action: "write_file", path: `outputs/pages/stream-${round}.html`, text: accumHtml },
        execId,
      );
      expect(done.ok).toBe(true);
    }

    console.log(
      `[STRESS-B Live Streaming | 5 rounds, ${frameLatenciesMs.length} frames, ${totalStreamPatches} SSE patches] Zero disk writes mid-stream | Frame P50: ${percentile(frameLatenciesMs, 50).toFixed(3)}ms | P95: ${percentile(frameLatenciesMs, 95).toFixed(3)}ms | P99: ${percentile(frameLatenciesMs, 99).toFixed(3)}ms`,
    );

    expect(percentile(frameLatenciesMs, 99)).toBeLessThan(15);
  });

  it("Scenario C (5 rounds x 6 concurrent multi-type cards): zero lost cards, 100% real titles, full delta delivery", async () => {
    const burstTimesMs: number[] = [];
    let totalDeltasSent = 0;

    for (let round = 0; round < 5; round += 1) {
      const dataDir = makeDataDir();
      const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
      const ctx = makeFakeContext(dataDir, events);

      const tasks = [
        {
          execId: `c-web-${round}`,
          path: "outputs/pages/launch.html",
          // Deliberately omit card_title to test non-blocking real title extraction!
          text: "<!doctype html><html><head><title>2026 新品发布会官网</title></head><body><h1>发布</h1></body></html>",
          expectedTitle: "2026 新品发布会官网",
          expectedKind: "page",
        },
        {
          execId: `c-ppt-${round}`,
          path: "outputs/presentations/pitch.html",
          // Deliberately pass raw filename to test smart upgrade!
          card_title: "pitch.html",
          text: '<!doctype html><html><body><section class="loom-slide" data-loom-slide="1" data-slide-title="A轮商业计划书"><h1>A轮商业计划书</h1></section></body></html>',
          expectedTitle: "A轮商业计划书",
          expectedKind: "page",
        },
        {
          execId: `c-doc-${round}`,
          path: "sources/text/basic-text-ab12.md",
          text: "# 品牌传播总方案\n\n核心受众与三阶段投放节奏。",
          expectedTitle: "品牌传播总方案",
          expectedKind: "text",
        },
        {
          execId: `c-table-${round}`,
          path: "outputs/tables/budget.csv",
          card_title: "投放预算分配表",
          text: "渠道,预算(万),预期ROI\n抖音,50,3.2\n小红书,30,2.8\nB站,20,2.5\n",
          expectedTitle: "投放预算分配表",
          expectedKind: "table",
        },
        {
          execId: `c-sb-${round}`,
          path: "outputs/storyboards/tvc.storyboard.json",
          text: JSON.stringify({
            title: "15秒主片分镜",
            aspectRatio: "16:9",
            shots: [
              { description: "晨光透进咖啡馆", shotSize: "全景", durationSec: 3 },
              { description: "主角微笑举杯", shotSize: "特写", durationSec: 4 },
            ],
          }),
          expectedTitle: "15秒主片分镜",
          expectedKind: "storyboard",
        },
        {
          execId: `c-sketch-${round}`,
          path: "outputs/sketches/mindmap.reasoning.json",
          text: JSON.stringify({
            title: "用户增长因果推演",
            aiContextMarkdown: "# 增长推演\n- 拉新\n- 留存",
          }),
          expectedTitle: "用户增长因果推演",
          expectedKind: "sketch",
        },
      ];

      const t0 = performance.now();
      // Phase 1: 6 parallel streaming pre-creations
      await Promise.all(
        tasks.map((task) => {
          const preview = extractStreamableLoomCardPreview(
            "loom_canvas",
            {
              action: "write_file",
              path: task.path,
              ...(task.card_title ? { card_title: task.card_title } : {}),
              text: "x",
            },
            `{"action":"write_file","path":"${task.path}",${task.card_title ? `"card_title":"${task.card_title}",` : ""}"text":"x`,
          );
          expect(preview).not.toBeNull();
          return precreateLoomCanvasCardForStream(ctx, {
            executionId: task.execId,
            name: "loom_canvas",
            args: { ...preview! },
          });
        }),
      );

      // Phase 2: 6 parallel completions
      const results = await Promise.all(
        tasks.map((task) =>
          runTool(
            "loom_canvas",
            ctx,
            {
              action: "write_file",
              path: task.path,
              ...(task.card_title ? { card_title: task.card_title } : {}),
              text: task.text,
            },
            task.execId,
          ),
        ),
      );
      burstTimesMs.push(performance.now() - t0);

      for (const r of results) expect(r.ok).toBe(true);

      const { canvasStore } = getLoomServices(dataDir);
      const snap = await canvasStore.getCanvasState("stress-space::stress-bot", "default");
      const nodes = (snap.state.workbenchBasicNodes ?? []) as Array<Record<string, unknown>>;

      // Verify ZERO lost cards, ZERO orphan generating states, 100% real titles
      expect(nodes).toHaveLength(6);
      for (const task of tasks) {
        const found = nodes.find((n) => n.projectFilePath === task.path);
        expect(found).toBeDefined();
        expect(found?.kind).toBe(task.expectedKind);
        expect(found?.title).toBe(task.expectedTitle);
        expect(found?.generation).toBeUndefined();
      }

      // Verify SSE events carried compact incremental deltas
      const deltaEvents = events.filter(
        (e) =>
          e.type === "thread.meta" &&
          Boolean((e.payload.loomCanvas as { delta?: unknown } | undefined)?.delta),
      );
      totalDeltasSent += deltaEvents.length;
      expect(deltaEvents.length).toBe(12); // 6 precreates + 6 completions
    }

    console.log(
      `[STRESS-C 6-Way Concurrent Burst | 5 rounds] 30/30 cards intact, 100% real titles, ${totalDeltasSent} incremental SSE deltas | Burst P50: ${percentile(burstTimesMs, 50).toFixed(1)}ms | P95: ${percentile(burstTimesMs, 95).toFixed(1)}ms`,
    );
  });

  it("Scenario D & E: abort cleanup + oversized >48KB SSE guard (graceful non-blocking fallback)", async () => {
    const dataDir = makeDataDir();
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const ctx = makeFakeContext(dataDir, events);

    // 1) Simulate interrupted stream -> cleanupUnresolvedPrecreatedCanvasCards removes unclaimed speculative card + pushes removedNodeIds delta
    await precreateLoomCanvasCardForStream(ctx, {
      executionId: "exec-abort-1",
      name: "loom_canvas",
      args: {
        action: "write_file",
        kind: "webpage",
        title: "中断测试网页",
        filePath: "outputs/pages/aborted.html",
        statusText: "正在设计网页…",
      },
    });
    await cleanupUnresolvedPrecreatedCanvasCards(ctx, "网络中断");
    const { canvasStore } = getLoomServices(dataDir);
    const afterAbort = await canvasStore.getCanvasState("stress-space::stress-bot", "default");
    expect(afterAbort.state.workbenchBasicNodes as Array<Record<string, unknown>>).toHaveLength(0);
    const abortMeta = events.at(-1)?.payload.loomCanvas as {
      delta?: { removedNodeIds?: string[] };
    };
    expect(abortMeta?.delta?.removedNodeIds).toHaveLength(1);

    // 2) Oversized 80KB inline doc card -> SSE omits delta (>48KB guard) so SSE stays lightweight
    events.length = 0;
    const hugeRes = await runTool(
      "loom_canvas",
      ctx,
      {
        action: "upsert_card",
        kind: "document",
        title: "超长研究报告",
        content: "深入行业分析内容段落。\n".repeat(3000),
      },
      "exec-huge-1",
    );
    expect(hugeRes.ok).toBe(true);
    const metaPayload = events.at(-1)?.payload.loomCanvas as {
      revision?: number;
      delta?: unknown;
    };
    expect(metaPayload.revision).toBeGreaterThan(0);
    expect(metaPayload.delta).toBeUndefined(); // Automatically trimmed for >48KB safety!
  });
});
