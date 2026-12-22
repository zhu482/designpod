import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LoomWorkflowDefinition,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { afterEach, describe, expect, it, vi } from "vitest";

const createThreadMessageInTransaction = vi.hoisted(() =>
  vi.fn(async (_tx: unknown, input: { blocks: unknown[] }) => ({
    id: "msg-1",
    blocks: input.blocks,
  })),
);
const appendEventInTransaction = vi.hoisted(() => vi.fn(async () => ({ seq: 42 })));
const runAsSystem = vi.hoisted(() => vi.fn((_reason: string, fn: () => unknown) => fn()));

vi.mock("@designpod/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@designpod/db")>();
  return {
    ...actual,
    createThreadMessageInTransaction,
    appendEventInTransaction,
    runAsSystem,
  };
});

import {
  buildWorkflowResultBlock,
  buildWorkflowSummaryBlock,
  deliverWorkflowOriginChatEvent,
  markChatRunAwaitingWorkflow,
} from "./chat-callback.js";

const tempDirs: string[] = [];

afterEach(() => {
  createThreadMessageInTransaction.mockClear();
  appendEventInTransaction.mockClear();
  runAsSystem.mockClear();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeStore(): LoomWorkflowStore {
  const dir = mkdtempSync(join(tmpdir(), "wf-chat-cb-"));
  tempDirs.push(dir);
  return new LoomWorkflowStore(dir);
}

const sampleWorkflow: LoomWorkflowDefinition = {
  id: "wf-1",
  name: "Poster Flow",
  description: "",
  nodes: [
    { id: "ap1", kind: "approval", title: "Pick Direction", position: { x: 0, y: 0 }, config: {} },
    { id: "art1", kind: "artifact", title: "Hero Poster", position: { x: 200, y: 0 }, config: {} },
  ],
  edges: [{ id: "e1", source: "ap1", target: "art1" }],
  createdAt: 1,
  updatedAt: 1,
};

function makeDeps(store: LoomWorkflowStore) {
  const notify = vi.fn(async () => undefined);
  const prisma = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn({
        thread: {
          findFirst: async () => ({ id: "thread-1" }),
        },
      }),
  } as unknown as Parameters<typeof deliverWorkflowOriginChatEvent>[0]["prisma"];
  const events = { notify } as unknown as Parameters<
    typeof deliverWorkflowOriginChatEvent
  >[0]["events"];
  return { spaceId: "space-1", store, prisma, events, notify };
}

describe("deliverWorkflowOriginChatEvent", () => {
  it("posts interactive workflow_approval block once and deduplicates repeat events", async () => {
    const store = makeStore();
    const deps = makeDeps(store);
    const run: LoomWorkflowRun = {
      id: "wfr-1",
      workflowId: "wf-1",
      status: "waiting",
      waitingNodeId: "ap1",
      origin: { kind: "chat", threadId: "th-1", botId: "bot-1", chatRunId: "crun-1" },
      stepRuns: {
        ap1: {
          nodeId: "ap1",
          status: "waiting",
          startedAt: 1000,
          approvalQuestions: [{ id: "q1", title: "Style?", type: "single", options: ["A", "B"] }],
        },
      },
      startedAt: 900,
    };

    const first = await deliverWorkflowOriginChatEvent(deps, {
      type: "waiting_approval",
      run,
      workflow: sampleWorkflow,
      node: sampleWorkflow.nodes[0]!,
      stepRun: run.stepRuns.ap1!,
    });
    const second = await deliverWorkflowOriginChatEvent(deps, {
      type: "waiting_approval",
      run,
      workflow: sampleWorkflow,
      node: sampleWorkflow.nodes[0]!,
      stepRun: run.stepRuns.ap1!,
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(createThreadMessageInTransaction).toHaveBeenCalledTimes(1);
    const postedBlocks = createThreadMessageInTransaction.mock.calls[0]?.[1].blocks as Array<{
      kind: string;
      runId?: string;
    }>;
    expect(postedBlocks[0]?.kind).toBe("workflow_approval");
    expect(postedBlocks[0]?.runId).toBe("wfr-1");
    expect(deps.notify).toHaveBeenCalledWith("th-1", 42);
    store.close();
  });

  it("suppresses terminal report while inline chat turn is waiting, then delivers canvas preview link asynchronously", async () => {
    const store = makeStore();
    const deps = makeDeps(store);
    const run: LoomWorkflowRun = {
      id: "wfr-2",
      workflowId: "wf-1",
      status: "succeeded",
      projectId: "proj-abc",
      origin: { kind: "chat", threadId: "th-2", botId: "bot-2", chatRunId: "crun-inline" },
      stepRuns: {
        art1: {
          nodeId: "art1",
          status: "succeeded",
          outputCanvasCardId: "card-99",
          outputText: "Done",
        },
      },
      startedAt: 1000,
      finishedAt: 5000,
    };

    const release = markChatRunAwaitingWorkflow("crun-inline");
    try {
      const suppressed = await deliverWorkflowOriginChatEvent(deps, {
        type: "completed",
        run,
        workflow: sampleWorkflow,
      });
      expect(suppressed).toBe(false);
      expect(createThreadMessageInTransaction).not.toHaveBeenCalled();
    } finally {
      release();
    }

    const delivered = await deliverWorkflowOriginChatEvent(deps, {
      type: "completed",
      run,
      workflow: sampleWorkflow,
    });
    expect(delivered).toBe(true);
    expect(createThreadMessageInTransaction).toHaveBeenCalledTimes(1);
    const blocks = createThreadMessageInTransaction.mock.calls[0]?.[1].blocks as Array<{
      kind: string;
      status?: string;
      deliverables?: Array<{ title: string; canvasCardId?: string }>;
    }>;
    expect(blocks[0]?.kind).toBe("workflow_result");
    expect(blocks[0]?.status).toBe("succeeded");
    expect(blocks[0]?.deliverables?.[0]).toMatchObject({
      title: "Hero Poster",
      canvasCardId: "card-99",
    });
    store.close();
  });

  it("builds human-readable workflow_summary with trunk steps, indented branches, and zero raw IDs", () => {
    const wf: LoomWorkflowDefinition = {
      id: "wf-xhs-1",
      name: "小红书内容流",
      description: "",
      nodes: [
        {
          id: "n-trigger",
          kind: "trigger",
          title: "输入主题",
          position: { x: 0, y: 0 },
          config: {},
        },
        {
          id: "n-llm",
          kind: "llm",
          title: "生成文案与选题",
          position: { x: 240, y: 0 },
          config: {},
        },
        {
          id: "n-approval",
          kind: "approval",
          title: "选定方向",
          position: { x: 480, y: 0 },
          config: {},
        },
        {
          id: "n-cond",
          kind: "condition",
          title: "内容校验",
          position: { x: 720, y: 0 },
          config: {
            routes: [
              { id: "yes", label: "通过" },
              { id: "no", label: "待补全" },
            ],
          },
        },
        {
          id: "n-img",
          kind: "artifact",
          title: "生成封面图",
          position: { x: 960, y: -80 },
          config: { kind: "image" },
        },
        {
          id: "n-doc",
          kind: "artifact",
          title: "输出内容包",
          position: { x: 1200, y: -80 },
          config: { kind: "document" },
        },
        {
          id: "n-notify",
          kind: "notify",
          title: "待补全提醒",
          position: { x: 960, y: 120 },
          config: { target: "notify" },
        },
        { id: "n-note", kind: "note", title: "批注", position: { x: 0, y: 200 }, config: {} },
      ],
      edges: [
        { id: "e1", source: "n-trigger", target: "n-llm" },
        { id: "e2", source: "n-llm", target: "n-approval" },
        { id: "e3", source: "n-approval", target: "n-cond" },
        { id: "e4", source: "n-cond", target: "n-img", branch: "yes", label: "yes" },
        { id: "e5", source: "n-img", target: "n-doc" },
        { id: "e6", source: "n-cond", target: "n-notify", branch: "no", label: "no" },
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    const summary = buildWorkflowSummaryBlock(wf, {
      mode: "updated",
      addedNodeIds: ["n-img"],
      patchedNodeIds: ["n-llm"],
      locale: "zh-CN",
    });

    expect(summary.stepCount).toBe(7); // excludes note
    expect(summary.steps.map((s) => s.title)).toEqual([
      "输入主题",
      "生成文案与选题",
      "选定方向",
      "内容校验",
    ]);
    expect(summary.steps[1]?.change).toBe("updated");
    expect(summary.branches).toEqual([
      { label: "通过", steps: ["生成封面图", "输出内容包"] },
      { label: "待补全", steps: ["待补全提醒"] },
    ]);
    expect(summary.changedSummary).toContain("生成封面图");
    expect(summary.changedSummary).toContain("生成文案与选题");
    expect(JSON.stringify(summary.steps)).not.toContain("n-trigger");
    expect(JSON.stringify(summary.branches)).not.toContain("yes");

    // Parallel edges sharing the same branch route must merge into a single branch row.
    const parallelWf: LoomWorkflowDefinition = {
      ...wf,
      edges: [
        { id: "e1", source: "n-trigger", target: "n-llm" },
        { id: "e2", source: "n-llm", target: "n-approval" },
        { id: "e3", source: "n-approval", target: "n-cond" },
        { id: "e4", source: "n-cond", target: "n-img", branch: "yes", label: "通过" },
        { id: "e5", source: "n-cond", target: "n-doc", branch: "yes", label: "通过" },
        { id: "e6", source: "n-cond", target: "n-notify", branch: "no", label: "待补全" },
      ],
    };
    const parallelSummary = buildWorkflowSummaryBlock(parallelWf, {
      mode: "created",
      locale: "zh-CN",
    });
    expect(parallelSummary.branches).toEqual([
      { label: "通过", steps: ["生成封面图", "输出内容包"] },
      { label: "待补全", steps: ["待补全提醒"] },
    ]);
  });

  it("builds workflow_result with cleaned summary and failed step diagnostics", () => {
    const failedRun: LoomWorkflowRun = {
      id: "wfr-fail",
      workflowId: "wf-1",
      status: "failed",
      error: "Model rate limited",
      stepRuns: {
        ap1: { nodeId: "ap1", status: "succeeded", outputText: "### **已确认** 方向 A" },
        art1: { nodeId: "art1", status: "failed", error: "Image provider 429" },
      },
      startedAt: 1000,
      finishedAt: 2000,
    };
    const result = buildWorkflowResultBlock(
      { type: "failed", run: failedRun, workflow: sampleWorkflow, error: "Image provider 429" },
      "zh-CN",
    );
    expect(result.status).toBe("failed");
    expect(result.completedSteps).toBe(1);
    expect(result.totalSteps).toBe(2);
    expect(result.failedStepTitle).toBe("Hero Poster");
    expect(result.error).toBe("Image provider 429");
  });

  it("never leaks raw HTML source into workflow_result summary", () => {
    const htmlRun: LoomWorkflowRun = {
      id: "wfr-html",
      workflowId: "wf-1",
      status: "succeeded",
      stepRuns: {
        ap1: { nodeId: "ap1", status: "succeeded", outputText: "已完成选题策划" },
        art1: {
          nodeId: "art1",
          status: "succeeded",
          outputText:
            '<!DOCTYPE html>\n<html lang="zh-CN"><head><title>Preview</title></head></html>',
          outputPath: "outputs/pages/preview.html",
          outputCanvasCardId: "card-web-1",
        },
      },
      startedAt: 1000,
      finishedAt: 2000,
    };
    const result = buildWorkflowResultBlock(
      { type: "completed", run: htmlRun, workflow: sampleWorkflow },
      "zh-CN",
    );
    expect(result.status).toBe("succeeded");
    expect(result.summary ?? "").not.toContain("<!DOCTYPE");
    expect(result.summary ?? "").not.toContain("<html");
    expect(result.deliverables?.[0]?.canvasCardId).toBe("card-web-1");
  });
});
