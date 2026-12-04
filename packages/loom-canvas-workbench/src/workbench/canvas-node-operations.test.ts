import type { Node } from "@xyflow/react";
import { describe, expect, it, vi } from "vitest";
import {
  executeCanvasNodeDeletion,
  executeCanvasNodeDuplication,
  executeCanvasNodeUngroup,
  isCanvasDeletableNode,
  isCanvasDuplicatableNode,
  isCanvasGroupNode,
  isCanvasTimelineMergeableNode,
  isCanvasUserGroupNode,
  isCanvasWorkflowSaveableNode,
  resolveCanvasNodeSummary,
} from "./canvas-node-operations";

describe("canvas-node-operations unified capability registry", () => {
  it("classifies timeline-mergeable nodes including basicCanvas video and image cards", () => {
    expect(isCanvasTimelineMergeableNode({ type: "imageAsset", data: {} })).toBe(true);
    expect(
      isCanvasTimelineMergeableNode({
        type: "basicCanvas",
        data: { node: { id: "v-1", kind: "video" } },
      }),
    ).toBe(true);
    expect(
      isCanvasTimelineMergeableNode({
        type: "basicCanvas",
        data: { node: { id: "i-1", kind: "image" } },
      }),
    ).toBe(true);
    expect(
      isCanvasTimelineMergeableNode({
        type: "basicCanvas",
        data: { node: { id: "t-1", kind: "text" } },
      }),
    ).toBe(false);
    // Regression guard: legacy typo "basicNode" must not match
    expect(
      isCanvasTimelineMergeableNode({
        type: "basicNode",
        data: { node: { id: "v-legacy", kind: "video" } },
      }),
    ).toBe(false);
  });

  it("classifies deletable, duplicatable, group, and workflow-saveable nodes consistently", () => {
    expect(isCanvasDeletableNode({ type: "basicCanvas" })).toBe(true);
    expect(isCanvasDeletableNode({ type: "canvasForm" })).toBe(true);
    expect(isCanvasDeletableNode({ type: "workflowFlowFrame" })).toBe(true);
    expect(isCanvasDeletableNode({ type: "storyboardAssetGroup" })).toBe(false);
    expect(isCanvasDeletableNode({ type: "basicCanvas", deletable: false })).toBe(false);

    expect(isCanvasDuplicatableNode({ type: "basicCanvas" })).toBe(true);
    expect(isCanvasDuplicatableNode({ type: "imageGroup" })).toBe(true);
    expect(isCanvasDuplicatableNode({ type: "organizationGroup" })).toBe(false);

    expect(isCanvasGroupNode({ type: "workflowRunGroup" })).toBe(true);
    expect(isCanvasUserGroupNode({ type: "workflowRunGroup" })).toBe(false);
    expect(isCanvasUserGroupNode({ type: "organizationGroup" })).toBe(true);

    expect(isCanvasWorkflowSaveableNode({ type: "canvasForm" })).toBe(true);
    expect(isCanvasWorkflowSaveableNode({ type: "organizationGroup" })).toBe(false);
  });

  it("resolves normalized node summaries for basic, presentation, browser, and image cards", () => {
    const presentation = resolveCanvasNodeSummary(
      {
        id: "p-1",
        type: "basicCanvas",
        position: { x: 0, y: 0 },
        data: {
          node: {
            title: "季度汇报",
            kind: "page",
            artifactFormat: "presentation",
            projectFilePath: "presentations/q4.html",
            text: "  核心亮点  \n  第一页 ",
          },
        },
      },
      { image: "图片", card: "卡片" },
    );
    expect(presentation).toEqual({
      id: "p-1",
      title: "季度汇报",
      kind: "presentation",
      filePath: "presentations/q4.html",
      textExcerpt: "核心亮点 第一页",
    });

    const browser = resolveCanvasNodeSummary(
      {
        id: "b-1",
        type: "basicCanvas",
        position: { x: 0, y: 0 },
        data: {
          node: {
            kind: "browser",
            browserTitle: "Apple",
            browserUrl: "https://apple.com",
          },
        },
      },
      { image: "图片", card: "卡片" },
    );
    expect(browser).toMatchObject({
      id: "b-1",
      title: "Apple",
      kind: "browser",
      browserUrl: "https://apple.com",
      browserSessionId: "node-b-1",
    });
  });

  it("dispatches deletion, duplication, and ungroup across node types without double-deleting run-group children", () => {
    const removeBasic = vi.fn();
    const removeForm = vi.fn();
    const removeRunGroup = vi.fn();
    const removeChildInsideRun = vi.fn();
    const duplicateImage = vi.fn();
    const ungroupImageGroup = vi.fn();
    const dissolveOrg = vi.fn();

    const nodes: Node[] = [
      {
        id: "basic-1",
        type: "basicCanvas",
        position: { x: 0, y: 0 },
        data: { node: { id: "basic-1" }, onRemove: removeBasic, onDuplicate: vi.fn() },
      },
      {
        id: "form-1",
        type: "canvasForm",
        position: { x: 0, y: 0 },
        data: { node: { id: "form-1" }, onRemove: removeForm },
      },
      {
        id: "run-1",
        type: "workflowRunGroup",
        position: { x: 0, y: 0 },
        data: { onRemove: removeRunGroup },
      },
      {
        id: "child-in-run",
        type: "basicCanvas",
        parentId: "run-1",
        position: { x: 0, y: 0 },
        data: { node: { id: "child-in-run" }, onRemove: removeChildInsideRun },
      },
      {
        id: "img-1",
        type: "imageAsset",
        position: { x: 0, y: 0 },
        data: { image: { id: "img-1" }, onDuplicate: duplicateImage, onRemove: vi.fn() },
      },
      {
        id: "igrp-1",
        type: "imageGroup",
        position: { x: 0, y: 0 },
        data: { group: { id: "igrp-1" }, onUngroup: ungroupImageGroup },
      },
      {
        id: "ogrp-1",
        type: "organizationGroup",
        position: { x: 0, y: 0 },
        data: { onDissolve: dissolveOrg },
      },
    ];

    const deleted = executeCanvasNodeDeletion(nodes.slice(0, 4));
    expect(deleted).toBe(3);
    expect(removeBasic).toHaveBeenCalledWith("basic-1");
    expect(removeForm).toHaveBeenCalledWith("form-1");
    expect(removeRunGroup).toHaveBeenCalledTimes(1);
    expect(removeChildInsideRun).not.toHaveBeenCalled();

    const duplicated = executeCanvasNodeDuplication([nodes[4]!]);
    expect(duplicated).toBe(1);
    expect(duplicateImage).toHaveBeenCalledWith("img-1");

    const ungrouped = executeCanvasNodeUngroup([nodes[5]!, nodes[6]!]);
    expect(ungrouped).toBe(2);
    expect(ungroupImageGroup).toHaveBeenCalledWith("igrp-1");
    expect(dissolveOrg).toHaveBeenCalledTimes(1);
  });
});
