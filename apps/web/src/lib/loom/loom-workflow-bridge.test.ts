import type {
  LoomWorkflowDefinition,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { describe, expect, it } from "vitest";
import {
  canvasGraphToLoomWorkflowInput,
  loomRunToCanvasRunDetail,
  loomWorkflowToCanvasDetail,
} from "./loom-workflow-bridge";

describe("loom-workflow-bridge", () => {
  it("converts LoomWorkflowDefinition <-> CanvasWorkflowGraph losslessly across all node kinds", () => {
    const workflow: LoomWorkflowDefinition = {
      id: "wf-1",
      name: "海报创作流",
      description: "测试工作流",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_005_000,
      nodes: [
        {
          id: "n-trig",
          kind: "trigger",
          title: "需求入口",
          position: { x: 80, y: 200 },
          config: { triggerType: "manual", defaultInput: "新品海报" },
        },
        {
          id: "n-asset",
          kind: "asset",
          title: "品牌规范",
          position: { x: 260, y: 200 },
          config: { text: "主色黑曜石" },
        },
        {
          id: "n-llm",
          kind: "llm",
          title: "创意发散",
          position: { x: 460, y: 200 },
          config: { prompt: "基于 {{input}} 输出三套方案" },
        },
        {
          id: "n-app",
          kind: "approval",
          title: "人工拍板",
          position: { x: 700, y: 200 },
          config: {
            mode: "custom",
            confirmType: "questions",
            questionPrompt: "选择方向",
            questions: [{ id: "q1", title: "风格", type: "single", options: ["极简", "国潮"] }],
          },
        },
        {
          id: "n-art-img",
          kind: "artifact",
          title: "主视觉海报",
          position: { x: 960, y: 120 },
          config: { kind: "image", title: "主视觉海报", prompt: "生成海报", aspect: "3:4" },
        },
        {
          id: "n-art-slides",
          kind: "artifact",
          title: "汇报 PPT",
          position: { x: 960, y: 360 },
          config: { kind: "slides", title: "汇报 PPT", prompt: "生成演示" },
        },
        {
          id: "n-out",
          kind: "notify",
          title: "飞书通知",
          position: { x: 1220, y: 200 },
          config: { target: "notify" },
        },
      ],
      edges: [
        { id: "e1", source: "n-trig", target: "n-llm" },
        { id: "e2", source: "n-asset", target: "n-llm" },
        { id: "e3", source: "n-llm", target: "n-app" },
        { id: "e4", source: "n-app", target: "n-art-img" },
        { id: "e5", source: "n-app", target: "n-art-slides" },
        { id: "e6", source: "n-art-img", target: "n-out" },
      ],
    };

    const detail = loomWorkflowToCanvasDetail(workflow, null);
    expect(detail.summary.id).toBe("wf-1");
    expect(detail.summary.steps).toBe(7);
    expect(detail.graph.nodes).toHaveLength(7);
    expect(detail.graph.edges).toHaveLength(6);

    const imgNode = detail.graph.nodes.find((n) => n.id === "n-art-img");
    expect(imgNode?.kind).toBe("image");
    expect(imgNode?.fields.artifactKind).toBe("image");

    const slidesNode = detail.graph.nodes.find((n) => n.id === "n-art-slides");
    expect(slidesNode?.kind).toBe("image");
    expect(slidesNode?.fields.artifactKind).toBe("presentation");

    const roundTrip = canvasGraphToLoomWorkflowInput("海报创作流（副本）", detail.graph);
    expect(roundTrip.name).toBe("海报创作流（副本）");
    expect(roundTrip.nodes).toHaveLength(7);
    expect(roundTrip.edges).toHaveLength(6);
    expect(roundTrip.nodes?.find((n) => n.id === "n-art-img")?.kind).toBe("artifact");
    expect(roundTrip.nodes?.find((n) => n.id === "n-art-img")?.config.kind).toBe("image");
    expect(roundTrip.nodes?.find((n) => n.id === "n-art-slides")?.config.kind).toBe("slides");
    expect(roundTrip.nodes?.find((n) => n.id === "n-out")?.kind).toBe("notify");
  });

  it("maps workflow run & waiting approval questions for CanvasFormCard", () => {
    const workflow: LoomWorkflowDefinition = {
      id: "wf-2",
      name: "审批流",
      description: "",
      createdAt: 1000,
      updatedAt: 2000,
      nodes: [
        { id: "n-app", kind: "approval", title: "确认", position: { x: 0, y: 0 }, config: {} },
        {
          id: "n-img",
          kind: "artifact",
          title: "出图",
          position: { x: 300, y: 0 },
          config: { kind: "image" },
        },
      ],
      edges: [{ id: "e1", source: "n-app", target: "n-img" }],
    };

    const run: LoomWorkflowRun = {
      id: "wfr-abc",
      workflowId: "wf-2",
      status: "waiting",
      waitingNodeId: "n-app",
      startedAt: 1000,
      stepRuns: {
        "n-app": {
          nodeId: "n-app",
          status: "waiting",
          startedAt: 1000,
          approvalQuestions: [
            { id: "q1", title: "选哪套方案？", type: "single", options: ["方案 A", "方案 B"] },
          ],
        },
        "n-img": {
          nodeId: "n-img",
          status: "pending",
        },
      },
    };

    const mapped = loomRunToCanvasRunDetail(run, workflow);
    expect(mapped.run.status).toBe("approval");
    expect(mapped.steps).toHaveLength(1);
    expect(mapped.steps[0]?.id).toBe("wfr-abc::n-app");
    expect(mapped.steps[0]?.status).toBe("approval");
    expect(JSON.parse(mapped.steps[0]?.output || "{}")).toEqual({
      __askMeQuestions: [
        { id: "q1", title: "选哪套方案？", type: "single", options: ["方案 A", "方案 B"] },
      ],
    });
  });

  it("preserves browser, tool, canvas_op, subworkflow, condition, and advanced configs across round-trip", () => {
    const workflow: LoomWorkflowDefinition = {
      id: "wf-all-kinds",
      name: "全节点无损校验",
      description: "包含 12 种执行节点与注释",
      createdAt: 1000,
      updatedAt: 2000,
      nodes: [
        {
          id: "n-trig",
          kind: "trigger",
          title: "触发器",
          position: { x: 0, y: 0 },
          config: { triggerType: "schedule", scheduleFreq: "daily", scheduleTime: "09:00" },
        },
        {
          id: "n-browser",
          kind: "browser",
          title: "竞品抓取",
          position: { x: 200, y: 0 },
          config: { action: "extract", url: "https://example.com", instruction: "提取卖点" },
        },
        {
          id: "n-tool",
          kind: "tool",
          title: "检索规范",
          position: { x: 400, y: 0 },
          config: { toolName: "loom_design_system_list", args: { query: "{{prev}}" } },
        },
        {
          id: "n-llm",
          kind: "llm",
          title: "策略生成",
          position: { x: 600, y: 0 },
          config: {
            prompt: "{{input}}",
            executionMode: "agent",
            agentId: "bot-design",
            skills: ["apple-design"],
            assetIds: ["asset-1"],
          },
        },
        {
          id: "n-cond",
          kind: "condition",
          title: "质检分流",
          position: { x: 800, y: 0 },
          config: {
            rule: "是否达标",
            maxLoops: 3,
            reasoning: "high",
            routes: [
              { id: "yes", label: "通过" },
              { id: "no", label: "重做" },
            ],
          },
        },
        {
          id: "n-sub",
          kind: "subworkflow",
          title: "子流精修",
          position: { x: 1000, y: 0 },
          config: { workflowId: "wf-child-1", inputTemplate: "{{prev}}" },
        },
        {
          id: "n-op",
          kind: "canvas_op",
          title: "整理画布",
          position: { x: 1200, y: 0 },
          config: { operation: "upsert_card", args: { title: "汇总" } },
        },
        {
          id: "n-note",
          kind: "note",
          title: "说明",
          position: { x: 0, y: 300 },
          config: { text: "仅作注释" },
        },
      ],
      edges: [
        { id: "e1", source: "n-trig", target: "n-browser" },
        { id: "e2", source: "n-browser", target: "n-tool" },
        { id: "e3", source: "n-tool", target: "n-llm" },
        { id: "e4", source: "n-llm", target: "n-cond" },
        { id: "e5", source: "n-cond", target: "n-sub", branch: "yes" },
        { id: "e6", source: "n-sub", target: "n-op" },
      ],
    };

    const detail = loomWorkflowToCanvasDetail(workflow, {
      id: "wfr-9",
      runNumber: 7,
      workflowId: workflow.id,
      status: "succeeded",
      startedAt: 1000,
      finishedAt: 1500,
      stepRuns: {},
    });
    expect(detail.graph.nodes.find((n) => n.id === "n-browser")?.kind).toBe("browser");
    expect(detail.graph.nodes.find((n) => n.id === "n-tool")?.kind).toBe("tool");
    expect(detail.graph.nodes.find((n) => n.id === "n-sub")?.kind).toBe("subworkflow");
    expect(detail.graph.nodes.find((n) => n.id === "n-op")?.kind).toBe("canvas_op");

    // Round-trip back to LoomWorkflowCreateInput preserves kinds and advanced configs
    const back = canvasGraphToLoomWorkflowInput("还原", detail.graph);
    expect(back.nodes?.find((n) => n.id === "n-browser")?.kind).toBe("browser");
    expect(back.nodes?.find((n) => n.id === "n-browser")?.config.url).toBe("https://example.com");
    expect(back.nodes?.find((n) => n.id === "n-tool")?.kind).toBe("tool");
    expect(back.nodes?.find((n) => n.id === "n-tool")?.config.toolName).toBe(
      "loom_design_system_list",
    );
    expect(back.nodes?.find((n) => n.id === "n-sub")?.kind).toBe("subworkflow");
    expect(back.nodes?.find((n) => n.id === "n-sub")?.config.workflowId).toBe("wf-child-1");
    expect(back.nodes?.find((n) => n.id === "n-op")?.kind).toBe("canvas_op");
    expect(back.nodes?.find((n) => n.id === "n-llm")?.config.skills).toEqual(["apple-design"]);
    expect(back.nodes?.find((n) => n.id === "n-llm")?.config.executionMode).toBe("agent");
    expect(back.nodes?.find((n) => n.id === "n-cond")?.config.maxLoops).toBe(3);

    const mappedRun = loomRunToCanvasRunDetail(
      {
        id: "wfr-9",
        runNumber: 7,
        workflowId: workflow.id,
        status: "succeeded",
        startedAt: 1000,
        finishedAt: 1500,
        stepRuns: {},
      },
      workflow,
    );
    expect(mappedRun.run.number).toBe(7);
  });

  it("preserves approval confirmType='approve', feedbackRequired, trigger includeCanvasContext=false, and media kind on round-trip", () => {
    const workflow: LoomWorkflowDefinition = {
      id: "wf-rt-p0",
      name: "Lossless Flags",
      description: "",
      revision: 1,
      createdAt: 1,
      updatedAt: 2,
      nodes: [
        {
          id: "n-trig",
          kind: "trigger",
          title: "Trigger",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual", defaultInput: "go", includeCanvasContext: false },
        },
        {
          id: "n-media",
          kind: "media",
          title: "Legacy Media",
          position: { x: 200, y: 0 },
          config: { surface: "image", prompt: "cat" },
        },
        {
          id: "n-ap",
          kind: "approval",
          title: "Sign Off",
          position: { x: 400, y: 0 },
          config: {
            mode: "custom",
            confirmType: "approve",
            feedbackRequired: true,
            allowRegenerate: false,
            questionPrompt: "Sign off?",
          },
        },
      ],
      edges: [
        { id: "e1", source: "n-trig", target: "n-media" },
        { id: "e2", source: "n-media", target: "n-ap" },
      ],
    };

    const detail = loomWorkflowToCanvasDetail(workflow, null);
    expect(detail.revision).toBe(1);
    expect(detail.revision).not.toBe(workflow.updatedAt);

    const back = canvasGraphToLoomWorkflowInput("Lossless Flags", detail.graph);
    const trig = back.nodes?.find((n) => n.id === "n-trig");
    const media = back.nodes?.find((n) => n.id === "n-media");
    const ap = back.nodes?.find((n) => n.id === "n-ap");

    expect(trig?.config.includeCanvasContext).toBe(false);
    expect(media?.kind).toBe("media");
    expect(ap?.config.confirmType).toBe("approve");
    expect(ap?.config.feedbackRequired).toBe(true);
    expect(ap?.config.allowRegenerate).toBe(false);
  });
});
