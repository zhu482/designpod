import type { Node } from "@xyflow/react";
import { describe, expect, it, vi } from "vitest";
import type { CanvasClipboardSnapshot } from "./canvas-clipboard";
import type { BuildCanvasContextMenuParams } from "./canvas-context-menu-items";
import { buildCanvasContextMenuItems } from "./canvas-context-menu-items";

function makeBaseParams(
  overrides: Partial<BuildCanvasContextMenuParams> = {},
): BuildCanvasContextMenuParams {
  return {
    isChineseLocale: true,
    flowPosition: { x: 320, y: 240 },
    nodes: [],
    selectedNodes: [],
    targetNode: null,
    lockedNodeIds: new Set(),
    deliverableNodeIds: new Set(),
    clipboardSnapshot: null,
    onAddNode: vi.fn(),
    onSelectAll: vi.fn(),
    onFitView: vi.fn(),
    onResetZoom100: vi.fn(),
    onPasteClipboard: vi.fn(),
    onSendToAi: vi.fn(),
    onFocusNodes: vi.fn(),
    onCopyNodes: vi.fn(),
    onCutNodes: vi.fn(),
    onDuplicateNodes: vi.fn(),
    onToggleLock: vi.fn(),
    getDownstreamStatus: () => ({ total: 0, stale: 0 }),
    onRefreshDownstream: vi.fn(),
    onToggleDeliverable: vi.fn(),
    onSaveAsset: vi.fn(),
    onAlignNodes: vi.fn(),
    onGroupSelection: vi.fn(),
    onDeleteNodes: vi.fn(),
    ...overrides,
  };
}

describe("buildCanvasContextMenuItems", () => {
  it("builds pane menu with cut-paste label and forwards right-click anchor position", () => {
    const onPasteClipboard = vi.fn();
    const cutSnapshot: CanvasClipboardSnapshot = {
      mode: "cut",
      sourceIds: ["n-1", "n-2"],
      entries: [
        {
          kind: "basic",
          sourceId: "n-1",
          node: { id: "n-1", kind: "text", title: "文案 1", x: 0, y: 0 },
        },
        {
          kind: "basic",
          sourceId: "n-2",
          node: { id: "n-2", kind: "text", title: "文案 2", x: 10, y: 10 },
        },
      ],
      pasteCount: 0,
    };

    const items = buildCanvasContextMenuItems(
      makeBaseParams({
        flowPosition: { x: 640, y: 420 },
        clipboardSnapshot: cutSnapshot,
        onPasteClipboard,
      }),
    );

    const pasteItem = items.find(
      (item) => item.kind === "action" && item.id === "pane-paste-copied",
    );
    expect(pasteItem).toBeDefined();
    if (pasteItem?.kind === "action") {
      expect(pasteItem.label).toBe("粘贴已剪切的 2 张卡片");
      pasteItem.onSelect();
    }
    expect(onPasteClipboard).toHaveBeenCalledWith({ x: 640, y: 420 });
  });

  it("disables cut on locked single node and exposes downstream refresh + deliverable toggle", () => {
    const node: Node = { id: "card-1", type: "basicCanvas", position: { x: 0, y: 0 }, data: {} };
    const onRefreshDownstream = vi.fn();
    const onToggleDeliverable = vi.fn();

    const items = buildCanvasContextMenuItems(
      makeBaseParams({
        nodes: [node],
        selectedNodes: [node],
        targetNode: node,
        lockedNodeIds: new Set(["card-1"]),
        deliverableNodeIds: new Set(["card-1"]),
        getDownstreamStatus: () => ({ total: 3, stale: 2 }),
        onRefreshDownstream,
        onToggleDeliverable,
      }),
    );

    const cutItem = items.find((item) => item.kind === "action" && item.id === "node-cut");
    expect(cutItem?.kind === "action" && cutItem.disabled).toBe(true);

    const refreshItem = items.find(
      (item) => item.kind === "action" && item.id === "node-cascade-refresh",
    );
    expect(refreshItem?.kind === "action" && refreshItem.label).toContain("2 张已过期");
    if (refreshItem?.kind === "action") refreshItem.onSelect();
    expect(onRefreshDownstream).toHaveBeenCalledWith("card-1", { onlyStale: true });

    const deliverableItem = items.find(
      (item) => item.kind === "action" && item.id === "node-toggle-deliverable",
    );
    expect(deliverableItem?.kind === "action" && deliverableItem.label).toBe("取消正式产出标记");
    if (deliverableItem?.kind === "action") deliverableItem.onSelect();
    expect(onToggleDeliverable).toHaveBeenCalledWith(node, true);
  });

  it("includes align and group actions for multi-selection and hides single-node-only items", () => {
    const n1: Node = { id: "c-1", type: "basicCanvas", position: { x: 0, y: 0 }, data: {} };
    const n2: Node = { id: "c-2", type: "basicCanvas", position: { x: 200, y: 0 }, data: {} };

    const items = buildCanvasContextMenuItems(
      makeBaseParams({
        nodes: [n1, n2],
        selectedNodes: [n1, n2],
        targetNode: n1,
      }),
    );

    const ids = items.filter((item) => item.kind === "action").map((item) => item.id);
    expect(ids).toContain("node-align-left");
    expect(ids).toContain("node-align-top");
    expect(ids).toContain("node-group");
    expect(ids).not.toContain("node-toggle-deliverable");
    expect(ids).not.toContain("node-save-asset");
  });
});
