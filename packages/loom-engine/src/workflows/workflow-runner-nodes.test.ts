import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoomWorkflowRunner } from "./workflow-runner.js";
import { LoomWorkflowStore } from "./workflow-store.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createTempStore() {
  const dir = mkdtempSync(join(tmpdir(), "loom-wf-nodes-"));
  tempDirs.push(dir);
  return new LoomWorkflowStore(dir);
}

describe("LoomWorkflowRunner new P1 node kinds (browser, tool, canvas_op, subworkflow)", () => {
  it("executes browser, tool, canvas_op, and subworkflow nodes with template interpolation", async () => {
    const store = createTempStore();

    const child = store.create({
      name: "子流 · 摘要加工",
      nodes: [
        {
          id: "c_trig",
          kind: "trigger",
          title: "入口",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual" },
        },
        {
          id: "c_llm",
          kind: "llm",
          title: "提炼",
          position: { x: 240, y: 0 },
          config: { prompt: "子流收到的输入：{{input}}" },
        },
      ],
      edges: [{ id: "ce1", source: "c_trig", target: "c_llm" }],
    });

    const parent = store.create({
      name: "主流程 · 竞品采集到画布",
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "输入链接",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual" },
        },
        {
          id: "b1",
          kind: "browser",
          title: "抓取官网",
          position: { x: 240, y: 0 },
          config: { action: "extract", url: "{{input}}" },
        },
        {
          id: "tool1",
          kind: "tool",
          title: "检索规范",
          position: { x: 480, y: 0 },
          config: { toolName: "loom_design_system_list", args: { query: "{{prev}}" } },
        },
        {
          id: "sub1",
          kind: "subworkflow",
          title: "调用子流",
          position: { x: 720, y: 0 },
          config: { workflowId: child.id },
        },
        {
          id: "op1",
          kind: "canvas_op",
          title: "落画布卡片",
          position: { x: 960, y: 0 },
          config: { operation: "upsert_card", args: { title: "汇总卡片", content: "{{prev}}" } },
        },
      ],
      edges: [
        { id: "e1", source: "t1", target: "b1" },
        { id: "e2", source: "b1", target: "tool1" },
        { id: "e3", source: "tool1", target: "sub1" },
        { id: "e4", source: "sub1", target: "op1" },
      ],
    });

    const runBrowserAction = vi.fn(async (input: { url?: string }) => ({
      text: `页面正文(${input.url})`,
      url: input.url,
    }));
    const invokeTool = vi.fn(async (input: { toolName: string; args: Record<string, unknown> }) => ({
      text: `tool:${input.toolName}:${String(input.args.query ?? "")}`,
    }));
    const executeCanvasOp = vi.fn(async (input: { operation: string; args: Record<string, unknown> }) => ({
      text: `canvas:${input.operation}:${String(input.args.content ?? "")}`,
      cardId: "card-new-1",
    }));

    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (prompt) => `LLM[${prompt}]`,
      runBrowserAction,
      invokeTool,
      executeCanvasOp,
    });

    const started = runner.startRun(parent.id, {
      triggerInput: "https://example.com/product",
      agentId: "bot-1",
      projectId: "proj-1",
    });
    const finished = await runner.waitForIdle(started.id);
    expect(finished?.status).toBe("succeeded");
    expect(runBrowserAction).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://example.com/product", action: "extract" }),
    );
    expect(invokeTool).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: "loom_design_system_list" }),
    );
    expect(executeCanvasOp).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "upsert_card" }),
    );
    expect(finished?.stepRuns.op1?.outputCanvasCardId).toBe("card-new-1");
    expect(finished?.stepRuns.op1?.outputText).toContain("子流收到的输入");
  });

  it("blocks cyclic subworkflow references cleanly", async () => {
    const store = createTempStore();
    const wf = store.create({
      name: "自循环工作流",
      nodes: [
        {
          id: "sub_self",
          kind: "subworkflow",
          title: "递归自调用",
          position: { x: 0, y: 0 },
          config: { workflowId: "placeholder" },
        },
      ],
      edges: [],
    });
    const updated = store.update(wf.id, {
      nodes: [
        {
          id: "sub_self",
          kind: "subworkflow",
          title: "递归自调用",
          position: { x: 0, y: 0 },
          config: { workflowId: wf.id },
        },
      ],
    });
    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async () => "ok",
    });
    const started = runner.startRun(updated.id, { agentId: "bot-1" });
    const finished = await runner.waitForIdle(started.id);
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toContain("循环引用");
  });
});
