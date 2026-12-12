import type { Node } from "@xyflow/react";
import { describe, expect, it, vi } from "vitest";
import { planGroupDissolve } from "./canvas-group-operations";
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
import type { OrganizationGroup } from "./canvas-organization-groups";
import {
  findEmptiedOrganizationGroupIds,
  removeOrganizationMembers,
} from "./canvas-organization-groups";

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

  it("deletes organizationGroup and imageGroup via onRemove without double-deleting children, and preserves dissolve on ungroup", () => {
    const removeOrg = vi.fn();
    const dissolveOrg = vi.fn();
    const removeImgGroup = vi.fn();
    const ungroupImgGroup = vi.fn();
    const removeChild = vi.fn();

    const nodes: Node[] = [
      {
        id: "org-1",
        type: "organizationGroup",
        position: { x: 0, y: 0 },
        data: { onRemove: removeOrg, onDissolve: dissolveOrg },
      },
      {
        id: "img-inside-org",
        type: "imageAsset",
        parentId: "org-1",
        position: { x: 20, y: 20 },
        data: { image: { id: "img-inside-org" }, onRemove: removeChild },
      },
      {
        id: "igrp-1",
        type: "imageGroup",
        position: { x: 400, y: 0 },
        data: { group: { id: "igrp-1" }, onRemove: removeImgGroup, onUngroup: ungroupImgGroup },
      },
      {
        id: "img-inside-igrp",
        type: "imageAsset",
        parentId: "igrp-1",
        position: { x: 20, y: 20 },
        data: { image: { id: "img-inside-igrp" }, onRemove: removeChild },
      },
    ];

    const deleted = executeCanvasNodeDeletion(nodes);
    expect(deleted).toBe(2);
    expect(removeOrg).toHaveBeenCalledTimes(1);
    expect(dissolveOrg).not.toHaveBeenCalled();
    expect(removeImgGroup).toHaveBeenCalledWith("igrp-1");
    expect(ungroupImgGroup).not.toHaveBeenCalled();
    expect(removeChild).not.toHaveBeenCalled();

    const ungrouped = executeCanvasNodeUngroup([nodes[0]!, nodes[2]!]);
    expect(ungrouped).toBe(2);
    expect(dissolveOrg).toHaveBeenCalledTimes(1);
    expect(ungroupImgGroup).toHaveBeenCalledWith("igrp-1");
  });

  it("auto-prunes organizationGroups when all members are removed and dissolves process moodboard/empty groups cleanly", () => {
    const groups: OrganizationGroup[] = [
      {
        id: "g-1",
        name: "风格参考 1",
        memberIds: ["m-1", "m-2"],
        x: 0,
        y: 0,
        width: 460,
        height: 300,
      },
      {
        id: "g-2",
        name: "风格参考 2",
        memberIds: ["m-3", "m-4"],
        x: 500,
        y: 0,
        width: 460,
        height: 300,
      },
    ];
    expect(findEmptiedOrganizationGroupIds(["m-1", "m-3", "m-4"], groups)).toEqual(["g-2"]);
    const remaining = removeOrganizationMembers(["m-1", "m-3", "m-4"], groups);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({ id: "g-1", memberIds: ["m-2"] });

    // Dissolving an AI moodboard organizationGroup with `data` / `provenance` edges succeeds cleanly
    const dissolvedProcess = planGroupDissolve(
      { id: "proc-mb-1", memberIds: ["a-1", "a-2"], x: 100, y: 100, width: 460, height: 220 },
      [
        { id: "a-1", x: 20, y: 40 },
        { id: "a-2", x: 240, y: 40 },
      ],
      [
        {
          id: "e-data",
          source: "proc-mb-1",
          target: "web-1",
          data: { edgeKind: "data", skipSourceContext: false },
        },
      ],
    );
    expect(dissolvedProcess.edges).toEqual([
      expect.objectContaining({ source: "a-1", target: "web-1" }),
      expect.objectContaining({ source: "a-2", target: "web-1" }),
    ]);

    // Dissolving an already-empty ghost group drops its stale outgoing edges without throwing
    const dissolvedEmpty = planGroupDissolve(
      { id: "ghost-1", memberIds: [], x: 100, y: 100, width: 460, height: 220 },
      [],
      [{ id: "e-stale", source: "ghost-1", target: "web-1", data: { edgeKind: "data" } }],
    );
    expect(dissolvedEmpty.edges).toEqual([]);
  });
});
