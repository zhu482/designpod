import { describe, expect, it } from "vitest";
import type { CanvasWorkflowDetail } from "../platform/workflow-bridge";
import type { CanvasBasicNode } from "./BasicCanvasNode";
import type { CanvasFormCardNode } from "./CanvasFormCard";
import type { WorkbenchImage } from "./ImageAssetNode";
import {
  buildInPlaceWorkflowFlow,
  computeCanvasFlowLocalDirty,
  extractCanvasFlowPushGraph,
  pullWorkflowUpdatesIntoCanvas,
  selectActiveChatRunsToAttach,
} from "./workflow-canvas-sync";

function makeDetail(
  revision = 2,
  imagePrompt = "根据 {{trigger.input}} 生成 3:4 主视觉",
): CanvasWorkflowDetail {
  return {
    summary: {
      id: "wf-1",
      title: "新品视觉首发流",
      steps: 2,
      updatedAt: "2026-12-19T00:00:00.000Z",
      lastRun: null,
    },
    revision,
    graph: {
      nodes: [
        {
          id: "n-trigger",
          kind: "trigger",
          at: { x: 80, y: 200 },
          fields: { label: "需求输入", trigger: "manual", defaultPrompt: "输入产品名称" },
        },
        {
          id: "n-img-1",
          kind: "image",
          at: { x: 480, y: 200 },
          fields: {
            artifactKind: "image",
            artifactTitle: "棚拍主视觉",
            prompt: imagePrompt,
            aspect: "3:4",
            rawConfigJson: JSON.stringify({
              kind: "image",
              aspect: "3:4",
              prompt: imagePrompt,
              deliverToCanvas: true,
            }),
          },
        },
      ],
      edges: [{ id: "e1", from: "n-trigger", to: "n-img-1", type: "text" }],
      strokes: [],
    },
  };
}

describe("workflow-canvas-sync (in-place upgrade & bidirectional sync)", () => {
  it("upgrades selected canvas cards in-place, preserving image position & media and synthesizing a left trigger form card", () => {
    const img: WorkbenchImage = {
      id: "img-orig",
      name: "棚拍主视觉",
      src: "/api/loom/raw/poster.png",
      path: "outputs/poster.png",
      x: 500,
      y: 220,
      width: 300,
      height: 360,
      status: "ready",
      ratio: "3:4",
      prompt: "旧咖啡杯硬编码文案",
    };

    const built = buildInPlaceWorkflowFlow({
      detail: makeDetail(2),
      cardIdByNodeId: { "n-img-1": "img-orig" },
      basicNodes: [],
      images: [img],
      canvasForms: [],
      edges: [],
    });

    expect(built).not.toBeNull();
    expect(built!.flow.syncedRevision).toBe(2);
    expect(built!.flow.nodeMap["n-img-1"]).toBe("img-orig");
    expect(built!.newFormCards).toHaveLength(1);
    expect(built!.newFormCards[0]!.role).toBe("trigger");
    expect(built!.newFormCards[0]!.x).toBeLessThan(img.x);
    expect(built!.updatedImageIds.get("img-orig")?.prompt).toBe(
      "根据 {{trigger.input}} 生成 3:4 主视觉",
    );
    expect(built!.newEdges).toHaveLength(1);
    expect(built!.newEdges[0]!.target).toBe("img-orig");
    expect(built!.flow.syncedFingerprint).toBeTruthy();

    // Upstream template update (revision 2 -> 3) must NOT falsely flag local canvas dirty
    const updatedImg = { ...img, ...built!.updatedImageIds.get("img-orig") };
    const upstreamDetail = makeDetail(3, "上游编辑器修改后的全新提示词");
    expect(
      computeCanvasFlowLocalDirty({
        flow: built!.flow,
        detail: upstreamDetail,
        hasUpstreamUpdate: true,
        basicNodes: [],
        images: [updatedImg],
        canvasForms: built!.newFormCards,
      }),
    ).toBe(false);
  });

  it("detects genuine local prompt edits without false positives on trigger run input, and extracts round-trip push graph", () => {
    const detail = makeDetail(2);
    const img: WorkbenchImage = {
      id: "img-orig",
      name: "棚拍主视觉",
      src: "/api/loom/raw/poster.png",
      x: 500,
      y: 220,
      status: "ready",
      ratio: "3:4",
      prompt: "根据 {{trigger.input}} 生成 3:4 主视觉",
    };
    const triggerForm: CanvasFormCardNode = {
      id: "form-trig",
      workflowId: "wf-1",
      workflowNodeId: "n-trigger",
      role: "trigger",
      title: "需求输入",
      x: 100,
      y: 220,
      width: 300,
      height: 224,
      textValue: "临时输入：春季抹茶拿铁", // one-off run brief should NOT mark dirty!
      defaultText: "输入产品名称",
      description: "",
    };

    const flow = {
      id: "flow-1",
      workflowId: "wf-1",
      title: "新品视觉首发流",
      syncedRevision: 2,
      nodeMap: { "n-trigger": "form-trig", "n-img-1": "img-orig" },
      stepOrder: ["n-trigger", "n-img-1"],
      nodeKinds: { "n-trigger": "canvasForm" as const, "n-img-1": "imageAsset" as const },
      x: 70,
      y: 180,
      width: 800,
      height: 440,
    };

    expect(
      computeCanvasFlowLocalDirty({
        flow,
        detail,
        basicNodes: [],
        images: [img],
        canvasForms: [triggerForm],
      }),
    ).toBe(false);

    // Editing image prompt flips local dirty true and produces push graph preserving rawConfigJson keys
    const editedImg: WorkbenchImage = {
      ...img,
      prompt: "根据 {{trigger.input}} 生成柔光逆光 5200K 棚拍主视觉",
    };
    expect(
      computeCanvasFlowLocalDirty({
        flow,
        detail,
        basicNodes: [],
        images: [editedImg],
        canvasForms: [triggerForm],
      }),
    ).toBe(true);

    const pushedGraph = extractCanvasFlowPushGraph({
      flow,
      detail,
      basicNodes: [],
      images: [editedImg],
      canvasForms: [triggerForm],
      edges: [],
    });
    const pushedImgNode = pushedGraph.nodes.find((n) => n.id === "n-img-1");
    expect(pushedImgNode?.fields.prompt).toBe(
      "根据 {{trigger.input}} 生成柔光逆光 5200K 棚拍主视觉",
    );
    const parsedRaw = JSON.parse(String(pushedImgNode?.fields.rawConfigJson));
    expect(parsedRaw.deliverToCanvas).toBe(true);
    expect(parsedRaw.prompt).toBe("根据 {{trigger.input}} 生成柔光逆光 5200K 棚拍主视觉");
  });

  it("pulls upstream template updates in-place without clobbering canvas positions or generated media, and appends newly added steps", () => {
    const img: WorkbenchImage = {
      id: "img-orig",
      name: "棚拍主视觉",
      src: "/api/loom/raw/poster.png",
      x: 500,
      y: 220,
      status: "ready",
      ratio: "3:4",
      prompt: "旧提示词",
    };
    const basic: CanvasBasicNode = {
      id: "b-1",
      kind: "text",
      title: "旧文案",
      text: "已生成的正文内容",
      textInstruction: "旧文案指令",
      x: 100,
      y: 220,
      width: 300,
      height: 240,
    };

    const flow = {
      id: "flow-1",
      workflowId: "wf-1",
      title: "新品视觉首发流",
      syncedRevision: 2,
      nodeMap: { "n-trigger": "b-1", "n-img-1": "img-orig" },
      stepOrder: ["n-trigger", "n-img-1"],
      nodeKinds: { "n-trigger": "basicCanvas" as const, "n-img-1": "imageAsset" as const },
      x: 70,
      y: 180,
      width: 800,
      height: 440,
    };

    const updatedDetail = makeDetail(5, "上游新提示词：电影级侧逆光");
    updatedDetail.graph.nodes.push({
      id: "n-llm-new",
      kind: "llm",
      at: { x: 880, y: 200 },
      fields: { label: "配文润色", prompt: "为 {{n-img-1.output}} 写配文" },
    });
    updatedDetail.graph.edges.push({ id: "e2", from: "n-img-1", to: "n-llm-new", type: "text" });

    const pulled = pullWorkflowUpdatesIntoCanvas({
      flow,
      detail: updatedDetail,
      basicNodes: [basic],
      images: [img],
      canvasForms: [],
      edges: [],
    });

    expect(pulled.flow.syncedRevision).toBe(5);
    expect(pulled.updatedImages.get("img-orig")?.prompt).toBe("上游新提示词：电影级侧逆光");
    // Image src/position are untouched (not in patch)
    expect(pulled.updatedImages.get("img-orig")?.src).toBeUndefined();
    expect(pulled.updatedImages.get("img-orig")?.x).toBeUndefined();
    // Newly added step materialized cleanly
    expect(pulled.addedBasicNodes).toHaveLength(1);
    expect(pulled.addedBasicNodes[0]!.title).toBe("配文润色");
    expect(pulled.flow.nodeMap["n-llm-new"]).toBe(pulled.addedBasicNodes[0]!.id);
    expect(pulled.addedEdges.some((e) => e.source === "img-orig")).toBe(true);
  });

  it("selects newly triggered or fresh in-flight chat runs while ignoring historical finished or already-claimed runs", () => {
    const mountedAtMs = 1_700_000_000_000;
    const nowMs = mountedAtMs + 5_000;
    const existingFlow = {
      id: "flow-existing",
      workflowId: "wf-bound",
      title: "已绑定的流",
      lastRunId: "run-already-bound",
      nodeMap: {},
      stepOrder: [],
      nodeKinds: {},
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    };

    const selected = selectActiveChatRunsToAttach({
      mountedAtMs,
      nowMs,
      flows: [existingFlow],
      claimedRunIds: new Set(["run-deleted-by-user"]),
      runs: [
        // 1. Historical finished run from before canvas mount -> IGNORE
        {
          workflowId: "wf-old",
          workflowTitle: "老记录",
          runId: "run-old-done",
          status: "done",
          startedAtMs: mountedAtMs - 60_000,
        },
        // 2. Fresh in-flight run started 30s before user switched to canvas -> ATTACH
        {
          workflowId: "wf-inflight",
          workflowTitle: "小红书图文流",
          runId: "run-inflight",
          status: "approval",
          startedAtMs: mountedAtMs - 30_000,
          triggerInput: "钛金属咖啡杯",
        },
        // 3. Fast-completed run triggered AFTER canvas mount -> ATTACH
        {
          workflowId: "wf-fast",
          workflowTitle: "极速总结流",
          runId: "run-fast-done",
          status: "done",
          startedAtMs: mountedAtMs + 1_000,
        },
        // 4. Already bound to existing canvas flow -> IGNORE
        {
          workflowId: "wf-bound",
          workflowTitle: "已绑定的流",
          runId: "run-already-bound",
          status: "running",
          startedAtMs: mountedAtMs + 2_000,
        },
        // 5. Previously claimed / user deleted the frame -> IGNORE
        {
          workflowId: "wf-dismissed",
          workflowTitle: "用户删掉的流",
          runId: "run-deleted-by-user",
          status: "running",
          startedAtMs: mountedAtMs + 3_000,
        },
      ],
    });

    expect(selected.map((r) => r.runId)).toEqual(["run-inflight", "run-fast-done"]);
  });
});
