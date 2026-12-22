import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildLoomCanvasMapForPrompt } from "@designpod/studio-engine/canvas-context";
import { afterEach, describe, expect, it } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import { getLoomServices, precreateLoomCanvasCardForStream } from "./run-tools-loom-shared.js";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-brief-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function fakeContext(dataDir: string): RunContext {
  return {
    deps: { dataDir },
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
  executionId = "exec-brief",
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

describe("loom_canvas brief card end-to-end", () => {
  it("creates, updates, queries, and summarizes a Visual Brief card", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const created = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      title: "视频定调",
      brief_data: {
        template: "video-direction",
        blocks: [
          {
            type: "header",
            eyebrow: "30s 竖屏",
            headline: "别再让 AI 画发光黑框",
            chips: ["9:16", "3D ≤ 2 镜"],
          },
          {
            type: "diagram",
            preset: "curve",
            points: [
              { label: "钩子", time: "0-3s", level: 0.8, note: "反差开场" },
              { label: "高潮", time: "15s", level: 0.95, note: "真实演示" },
            ],
          },
          {
            type: "actions",
            primary: { label: "确认方向，生成分镜墙" },
          },
        ],
      },
    });

    expect(created.ok).toBe(true);
    const nodeId = String(created.nodeId);
    const projectId = String(created.projectId);
    expect(nodeId).toBeTruthy();

    const { canvasStore } = getLoomServices(dataDir);
    const snap = await canvasStore.getCanvasState("space-1::bot-1", projectId);
    const nodes = (snap.state as { workbenchBasicNodes?: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const saved = nodes?.find((n) => n.id === nodeId);
    expect(saved?.kind).toBe("brief");
    expect(saved?.text).toContain("别再让 AI 画发光黑框");
    expect(saved?.text).toContain("0-3s 钩子(80%)");

    // In-place update with storyboard beats
    const updated = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      card_id: nodeId,
      kind: "brief",
      title: "分镜总览",
      brief_data: {
        template: "storyboard",
        blocks: [
          {
            type: "beats",
            items: [{ code: "01", duration: "3s", tag: "网页动效", line: "开场反差对比" }],
          },
        ],
      },
    });
    expect(updated.ok).toBe(true);

    const overview = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      kind: "brief",
    });
    expect(JSON.stringify(overview)).toContain(nodeId);

    const workspaceRoot = join(dataDir, "loom-workspaces", "space-1", "bot-1");
    const promptMap = buildLoomCanvasMapForPrompt(workspaceRoot, projectId);
    expect(promptMap).toContain("开场反差对比");
  });

  it("keeps kind='brief' and full briefData after streaming pre-creation", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    await precreateLoomCanvasCardForStream(ctx, {
      executionId: "exec-stream-brief",
      name: "loom_canvas",
      args: {
        kind: "brief",
        title: "30s 竖屏宣传片 · 视觉定调卡",
      },
    });

    const finished = await runTool(
      "loom_canvas",
      ctx,
      {
        action: "upsert_card",
        kind: "brief",
        title: "30s 竖屏宣传片 · 视觉定调卡",
        brief_data: {
          template: "video-direction",
          blocks: [
            { type: "header", headline: "前 2 秒反差抓停" },
            {
              type: "diagram",
              preset: "curve",
              points: [
                { label: "抓停", time: "0-2s", level: 0.9 },
                { label: "落版", time: "27-30s", level: 0.6 },
              ],
            },
          ],
        },
      },
      "exec-stream-brief",
    );

    expect(finished.ok).toBe(true);
    const { canvasStore } = getLoomServices(dataDir);
    const snap = await canvasStore.getCanvasState("space-1::bot-1", String(finished.projectId));
    const nodes = (snap.state as { workbenchBasicNodes?: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const saved = nodes?.find((n) => n.id === finished.nodeId);
    expect(saved?.kind).toBe("brief");
    expect(saved?.briefData).toMatchObject({
      template: "video-direction",
      blocks: expect.arrayContaining([
        expect.objectContaining({ type: "diagram", preset: "curve" }),
      ]),
    });
  });

  it("upgrades a pre-created text card and parses stringified JSON brief_data", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    await precreateLoomCanvasCardForStream(ctx, {
      executionId: "exec-legacy-text",
      name: "loom_canvas",
      args: {
        kind: "note",
        title: "旧路径预建卡",
      },
    });

    const finished = await runTool(
      "loom_canvas",
      ctx,
      {
        action: "upsert_card",
        kind: "brief",
        title: "旧路径预建卡",
        brief_data: JSON.stringify({
          template: "architecture",
          blocks: [
            { type: "header", headline: "架构总览" },
            {
              type: "diagram",
              preset: "layers",
              layers: [{ label: "输入层", detail: "用户需求" }],
            },
          ],
        }),
      },
      "exec-legacy-text",
    );

    expect(finished.ok).toBe(true);
    const { canvasStore } = getLoomServices(dataDir);
    const snap = await canvasStore.getCanvasState("space-1::bot-1", String(finished.projectId));
    const nodes = (snap.state as { workbenchBasicNodes?: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const saved = nodes?.find((n) => n.id === finished.nodeId);
    expect(saved?.kind).toBe("brief");
    expect(saved?.briefData).toMatchObject({
      template: "architecture",
      blocks: expect.arrayContaining([
        expect.objectContaining({ type: "diagram", preset: "layers" }),
      ]),
    });
  });
});
