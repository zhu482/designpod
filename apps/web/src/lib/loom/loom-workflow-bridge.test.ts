import type { LoomWorkflowDefinition, LoomWorkflowRun } from "@designpod/canvas-contracts/workflow-graph";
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
});
