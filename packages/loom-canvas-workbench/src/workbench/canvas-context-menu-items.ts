import type { Node } from "@xyflow/react";
import type { LoomCanvasNodeSummary } from "../platform/canvas-event-bus";
import type { CanvasContextMenuItem } from "./CanvasContextMenu";
import type { CanvasClipboardSnapshot } from "./canvas-clipboard";
import type { CanvasNodeCreationKind } from "./canvas-node-catalog";
import type { CanvasAlignMode } from "./canvas-power-ops";

export interface BuildCanvasContextMenuParams {
  isChineseLocale: boolean;
  flowPosition: { x: number; y: number };
  nodes: readonly Node[];
  selectedNodes: readonly Node[];
  targetNode: Node | null;
  lockedNodeIds: ReadonlySet<string>;
  deliverableNodeIds: ReadonlySet<string>;
  clipboardSnapshot: CanvasClipboardSnapshot | null;
  onAddNode?: (kind: CanvasNodeCreationKind, flowPosition: { x: number; y: number }) => void;
  onSelectAll: () => void;
  onFitView: () => void;
  onResetZoom100: () => void;
  onPasteClipboard: (anchor: { x: number; y: number }) => void;
  onSendToAi: (targets: Node[]) => void;
  onFocusNodes: (ids: string[]) => void;
  onCopyNodes: (targets: Node[]) => void;
  onCutNodes: (targets: Node[]) => void;
  onDuplicateNodes: (targets: Node[]) => void;
  onToggleLock: (ids: string[]) => void;
  getDownstreamStatus: (nodeId: string) => { total: number; stale: number };
  onRefreshDownstream: (nodeId: string, options: { onlyStale: boolean }) => void;
  onToggleDeliverable: (node: Node, isDeliverable: boolean) => void;
  onSaveAsset: (nodeId: string) => void;
  onAlignNodes: (mode: CanvasAlignMode) => void;
  onGroupSelection: () => void;
  onDeleteNodes: (targets: Node[]) => void;
  resolveNodeSummary?: (node: Node) => LoomCanvasNodeSummary;
}

/**
 * Pure builder for canvas right-click context menu items (both bare pane and
 * single/multi-selected card menus). Keeps menu structure consistent with the
 * selection capsule toolbar and directly unit-testable.
 */
export function buildCanvasContextMenuItems(
  params: BuildCanvasContextMenuParams,
): CanvasContextMenuItem[] {
  const {
    isChineseLocale,
    flowPosition,
    nodes,
    selectedNodes,
    targetNode,
    lockedNodeIds,
    deliverableNodeIds,
    clipboardSnapshot,
  } = params;

  if (!targetNode) {
    const items: CanvasContextMenuItem[] = [];
    if (params.onAddNode) {
      const addNode = params.onAddNode;
      const quickKinds: Array<{ kind: CanvasNodeCreationKind; label: string }> = [
        { kind: "text", label: isChineseLocale ? "新建文本卡" : "New text card" },
        { kind: "image", label: isChineseLocale ? "新建生图卡" : "New image card" },
        { kind: "video", label: isChineseLocale ? "新建视频卡" : "New video card" },
        { kind: "page", label: isChineseLocale ? "新建网页卡" : "New webpage card" },
        { kind: "presentation", label: isChineseLocale ? "新建 PPT 卡" : "New slides card" },
        { kind: "sketch", label: isChineseLocale ? "新建推演白板" : "New whiteboard" },
      ];
      for (const entry of quickKinds) {
        items.push({
          kind: "action",
          id: `add-${entry.kind}`,
          label: entry.label,
          onSelect: () => addNode(entry.kind, flowPosition),
        });
      }
      items.push({ kind: "separator", id: "sep-pane-1" });
    }
    items.push(
      {
        kind: "action",
        id: "pane-select-all",
        label: isChineseLocale ? "全选卡片" : "Select all",
        shortcut: "⌘A",
        disabled: nodes.length === 0,
        onSelect: params.onSelectAll,
      },
      {
        kind: "action",
        id: "pane-fit",
        label: isChineseLocale ? "适配全览" : "Fit view",
        shortcut: "⇧1",
        disabled: nodes.length === 0,
        onSelect: params.onFitView,
      },
      {
        kind: "action",
        id: "pane-zoom-100",
        label: isChineseLocale ? "重置缩放到 100%" : "Reset zoom 100%",
        shortcut: "⌘0",
        onSelect: params.onResetZoom100,
      },
    );
    if (clipboardSnapshot && clipboardSnapshot.entries.length > 0) {
      const count = clipboardSnapshot.entries.length;
      const isCut = clipboardSnapshot.mode === "cut";
      items.push({ kind: "separator", id: "sep-pane-2" });
      items.push({
        kind: "action",
        id: "pane-paste-copied",
        label: isChineseLocale
          ? isCut
            ? `粘贴已剪切的 ${count} 张卡片`
            : `粘贴已复制的 ${count} 张卡片`
          : isCut
            ? `Paste ${count} cut cards`
            : `Paste ${count} copied cards`,
        shortcut: "⌘V",
        onSelect: () => params.onPasteClipboard(flowPosition),
      });
    }
    return items;
  }

  const targets = selectedNodes.some((node) => node.id === targetNode.id)
    ? [...selectedNodes]
    : [targetNode];
  const targetIds = targets.map((node) => node.id);
  const allLocked = targetIds.every((id) => lockedNodeIds.has(id));

  const items: CanvasContextMenuItem[] = [
    {
      kind: "action",
      id: "node-send-ai",
      label: isChineseLocale ? "发给 AI" : "Ask AI",
      onSelect: () => params.onSendToAi(targets),
    },
    {
      kind: "action",
      id: "node-focus",
      label: isChineseLocale ? "聚焦到视图中央" : "Focus selection",
      shortcut: "⇧2",
      onSelect: () => params.onFocusNodes(targetIds),
    },
    { kind: "separator", id: "sep-node-1" },
    {
      kind: "action",
      id: "node-copy",
      label: isChineseLocale ? "复制" : "Copy",
      shortcut: "⌘C",
      onSelect: () => params.onCopyNodes(targets),
    },
    {
      kind: "action",
      id: "node-cut",
      label: isChineseLocale ? "剪切" : "Cut",
      shortcut: "⌘X",
      disabled: allLocked,
      onSelect: () => params.onCutNodes(targets),
    },
    {
      kind: "action",
      id: "node-duplicate",
      label: isChineseLocale ? "创建副本" : "Duplicate",
      shortcut: "⌘D",
      onSelect: () => params.onDuplicateNodes(targets),
    },
    {
      kind: "action",
      id: "node-lock",
      label: allLocked
        ? isChineseLocale
          ? "解锁位置"
          : "Unlock"
        : isChineseLocale
          ? "锁定位置"
          : "Lock position",
      shortcut: "⌘⇧L",
      onSelect: () => params.onToggleLock(targetIds),
    },
  ];

  if (targets.length === 1) {
    const downstream = params.getDownstreamStatus(targetNode.id);
    if (downstream.total > 0) {
      items.push({
        kind: "action",
        id: "node-cascade-refresh",
        label:
          downstream.stale > 0
            ? isChineseLocale
              ? `一键刷新下游 (${downstream.stale} 张已过期)`
              : `Refresh stale downstream (${downstream.stale})`
            : isChineseLocale
              ? `一键刷新下游 (${downstream.total} 张)`
              : `Refresh downstream (${downstream.total})`,
        onSelect: () =>
          params.onRefreshDownstream(targetNode.id, { onlyStale: downstream.stale > 0 }),
      });
    }
    const isDeliverable = deliverableNodeIds.has(targetNode.id);
    items.push({
      kind: "action",
      id: "node-toggle-deliverable",
      label: isDeliverable
        ? isChineseLocale
          ? "取消正式产出标记"
          : "Unmark deliverable"
        : isChineseLocale
          ? "★ 标为正式产出"
          : "Mark as deliverable",
      onSelect: () => params.onToggleDeliverable(targetNode, isDeliverable),
    });
    items.push({
      kind: "action",
      id: "node-save-asset",
      label: isChineseLocale ? "保存到资料库" : "Save to library",
      onSelect: () => params.onSaveAsset(targetNode.id),
    });
  }

  if (targets.length >= 2) {
    items.push(
      { kind: "separator", id: "sep-node-align" },
      {
        kind: "action",
        id: "node-align-left",
        label: isChineseLocale ? "左对齐" : "Align left",
        onSelect: () => params.onAlignNodes("left"),
      },
      {
        kind: "action",
        id: "node-align-top",
        label: isChineseLocale ? "顶对齐" : "Align top",
        onSelect: () => params.onAlignNodes("top"),
      },
      {
        kind: "action",
        id: "node-group",
        label: isChineseLocale ? "打组" : "Group",
        shortcut: "⌘G",
        onSelect: params.onGroupSelection,
      },
    );
  }

  items.push(
    { kind: "separator", id: "sep-node-del" },
    {
      kind: "action",
      id: "node-delete",
      label: isChineseLocale ? "删除" : "Delete",
      shortcut: "⌫",
      danger: true,
      onSelect: () => params.onDeleteNodes(targets),
    },
  );
  return items;
}
