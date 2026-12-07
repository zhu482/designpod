import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { CanvasBasicNode } from "./BasicCanvasNode";
import {
  captureCanvasClipboardSnapshot,
  materializeCanvasClipboardPaste,
} from "./canvas-clipboard";
import type { WorkbenchImage } from "./ImageAssetNode";
import type { ImageGroup } from "./ImageGroupNode";
import type { CanvasInstance, TaskDraft } from "./model/canvas-domain";

function makeBasicNode(overrides: Partial<CanvasBasicNode> = {}): CanvasBasicNode {
  return {
    id: "basic-text-1",
    kind: "text",
    x: 100,
    y: 200,
    width: 320,
    height: 240,
    title: "策略文案",
    text: "核心结论 A",
    ...overrides,
  };
}

function makeImage(overrides: Partial<WorkbenchImage> = {}): WorkbenchImage {
  return {
    id: "image-1",
    name: "poster.png",
    src: "/api/files/poster.png",
    naturalWidth: 1024,
    naturalHeight: 1024,
    x: 500,
    y: 260,
    status: "generating",
    taskId: "task-live-99",
    slotId: "slot-0",
    error: "transient",
    prompt: "Studio light product shot",
    ...overrides,
  } as WorkbenchImage;
}

describe("canvas-clipboard snapshot cut/copy/paste", () => {
  it("restores cut cards intact after source nodes are deleted and cascades subsequent pastes", () => {
    const basic = makeBasicNode({ id: "basic-table-1", kind: "table", title: "数据表" });
    const img = makeImage({ id: "image-cut-1" });
    const instance = {
      id: "visual-1",
      kind: "visual",
      title: "主视觉",
      x: 300,
      y: 350,
    } as CanvasInstance;
    const draft = {
      text: "Warm editorial light",
      imageTaskId: "in-flight-task",
      visualPhase: "running",
      attachments: [{ id: "att-1", name: "ref.png", src: "/ref.png" }],
    } as unknown as TaskDraft;

    const nodes: Node[] = [
      { id: basic.id, type: "basicCanvas", position: { x: 120, y: 210 }, data: { node: basic } },
      { id: img.id, type: "imageAsset", position: { x: 520, y: 270 }, data: { image: img } },
      {
        id: instance.id,
        type: "workbenchCard",
        position: { x: 320, y: 360 },
        data: { instance },
      },
    ];

    const snapshot = captureCanvasClipboardSnapshot(nodes, "cut", {
      allNodes: nodes,
      getTaskDraft: (id) => (id === instance.id ? draft : undefined),
    });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.mode).toBe("cut");
    expect(snapshot?.entries).toHaveLength(3);

    // Mutate source objects to simulate deletion / state clearing after cut
    basic.text = "MUTATED_AFTER_CUT";

    let seq = 0;
    const idFactory = (prefix: string) => `${prefix}-new-${++seq}`;

    // First paste after cut restores at original coordinates (dx=0, dy=0) with fresh IDs
    const paste1 = materializeCanvasClipboardPaste(snapshot!, { idFactory });
    expect(paste1.createdIds).toHaveLength(3);
    expect(paste1.basicNodes[0]?.id).not.toBe("basic-table-1");
    expect(paste1.basicNodes[0]?.text).toBe("核心结论 A");
    expect(paste1.basicNodes[0]?.x).toBe(120);
    expect(paste1.basicNodes[0]?.y).toBe(210);

    // Transient image fields are stripped and status normalized to ready
    expect(paste1.images[0]?.status).toBe("ready");
    expect(paste1.images[0]?.taskId).toBeUndefined();
    expect(paste1.images[0]?.slotId).toBeUndefined();
    expect(paste1.images[0]?.error).toBeUndefined();
    expect(paste1.images[0]?.prompt).toBe("Studio light product shot");

    // Instance draft keeps text/attachments while stripping in-flight task IDs
    const pastedInstanceId = paste1.instances[0]!.id;
    expect(paste1.taskDrafts[pastedInstanceId]?.text).toBe("Warm editorial light");
    expect(paste1.taskDrafts[pastedInstanceId]?.imageTaskId).toBeUndefined();
    expect(paste1.taskDrafts[pastedInstanceId]?.visualPhase).toBeUndefined();

    // Second paste after cut cascades by +36px
    const paste2 = materializeCanvasClipboardPaste(paste1.nextSnapshot, { idFactory });
    expect(paste2.basicNodes[0]?.x).toBe(156);
    expect(paste2.basicNodes[0]?.y).toBe(246);
    expect(paste2.basicNodes[0]?.id).not.toBe(paste1.basicNodes[0]?.id);
  });

  it("cascades copy pastes by +36px and supports anchor positioning preserving relative offsets", () => {
    const a = makeBasicNode({ id: "t-a", x: 100, y: 100 });
    const b = makeBasicNode({ id: "t-b", x: 300, y: 180 });
    const nodes: Node[] = [
      { id: a.id, type: "basicCanvas", position: { x: 100, y: 100 }, data: { node: a } },
      { id: b.id, type: "basicCanvas", position: { x: 300, y: 180 }, data: { node: b } },
    ];

    const snapshot = captureCanvasClipboardSnapshot(nodes, "copy");
    expect(snapshot).not.toBeNull();

    const paste1 = materializeCanvasClipboardPaste(snapshot!);
    expect(paste1.basicNodes[0]).toMatchObject({ x: 136, y: 136 });
    expect(paste1.basicNodes[1]).toMatchObject({ x: 336, y: 216 });

    const paste2 = materializeCanvasClipboardPaste(paste1.nextSnapshot);
    expect(paste2.basicNodes[0]).toMatchObject({ x: 172, y: 172 });
    expect(paste2.basicNodes[1]).toMatchObject({ x: 372, y: 252 });

    // Anchor paste translates bounding-box origin (100, 100) to (800, 500) while preserving (200, 80) delta
    const anchored = materializeCanvasClipboardPaste(snapshot!, { anchor: { x: 800, y: 500 } });
    expect(anchored.basicNodes[0]).toMatchObject({ x: 800, y: 500 });
    expect(anchored.basicNodes[1]).toMatchObject({ x: 1000, y: 580 });
  });

  it("deduplicates imageGroup members and remaps memberIds to fresh IDs", () => {
    const group: ImageGroup = {
      id: "grp-1",
      name: "参考图组",
      x: 200,
      y: 200,
      width: 420,
      height: 300,
      memberIds: ["m-1", "m-2"],
      layoutMode: "free",
    };
    const m1 = makeImage({ id: "m-1", groupId: "grp-1", x: 16, y: 24 });
    const m2 = makeImage({ id: "m-2", groupId: "grp-1", x: 200, y: 24 });

    const allNodes: Node[] = [
      { id: group.id, type: "imageGroup", position: { x: 200, y: 200 }, data: { group } },
      {
        id: m1.id,
        type: "imageAsset",
        parentId: group.id,
        position: { x: 16, y: 24 },
        data: { image: m1 },
      },
      {
        id: m2.id,
        type: "imageAsset",
        parentId: group.id,
        position: { x: 200, y: 24 },
        data: { image: m2 },
      },
    ];

    // Even if both the group and one of its members are selected, only 1 group entry is captured
    const snapshot = captureCanvasClipboardSnapshot([allNodes[0]!, allNodes[1]!], "copy", {
      allNodes,
    });
    expect(snapshot?.entries).toHaveLength(1);
    expect(snapshot?.entries[0]?.kind).toBe("imageGroup");

    const pasted = materializeCanvasClipboardPaste(snapshot!);
    expect(pasted.imageGroups).toHaveLength(1);
    expect(pasted.images).toHaveLength(2);
    const newGroup = pasted.imageGroups[0]!;
    expect(newGroup.id).not.toBe("grp-1");
    expect(newGroup.x).toBe(236);
    expect(newGroup.y).toBe(236);
    expect(newGroup.memberIds).toEqual(pasted.images.map((item) => item.id));
    expect(pasted.images.every((item) => item.groupId === newGroup.id)).toBe(true);
    // Relative member positions stay intact
    expect(pasted.images[0]).toMatchObject({ x: 16, y: 24 });
    expect(pasted.images[1]).toMatchObject({ x: 200, y: 24 });
  });

  it("captures and remaps internal edges between copied nodes while ignoring external/pending edges", () => {
    const n1: Node = {
      id: "b-1",
      type: "basicCanvas",
      position: { x: 100, y: 100 },
      data: { node: makeBasicNode({ id: "b-1", x: 100, y: 100 }) },
    };
    const n2: Node = {
      id: "b-2",
      type: "basicCanvas",
      position: { x: 520, y: 100 },
      data: { node: makeBasicNode({ id: "b-2", x: 520, y: 100 }) },
    };
    const edges = [
      { id: "e-internal", source: "b-1", target: "b-2", type: "reference", data: { connectedAt: 123, role: "style" } },
      { id: "e-external", source: "b-2", target: "outside-node", type: "reference" },
      { id: "pending-1", source: "b-1", target: "b-2", type: "reference" },
    ];

    const snapshot = captureCanvasClipboardSnapshot([n1, n2], "copy", { edges });
    expect(snapshot?.edges).toHaveLength(1);
    expect(snapshot?.edges?.[0]).toMatchObject({
      source: "b-1",
      target: "b-2",
      data: { role: "style" },
    });
    expect(snapshot?.edges?.[0]?.data).not.toHaveProperty("connectedAt");

    let seq = 0;
    const pasted = materializeCanvasClipboardPaste(snapshot!, {
      cascadeStep: 0,
      idFactory: (prefix) => `${prefix}-${++seq}`,
    });
    expect(pasted.basicNodes).toHaveLength(2);
    expect(pasted.edges).toHaveLength(1);
    expect(pasted.edges[0]?.source).toBe(pasted.basicNodes[0]?.id);
    expect(pasted.edges[0]?.target).toBe(pasted.basicNodes[1]?.id);
    expect(pasted.edges[0]?.source).not.toBe("b-1");
    expect(pasted.edges[0]?.target).not.toBe("b-2");
    expect(pasted.basicNodes[0]).toMatchObject({ x: 100, y: 100 });
  });
});
