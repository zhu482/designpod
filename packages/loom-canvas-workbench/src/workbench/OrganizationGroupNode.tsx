"use client";

import type { Node, NodeProps } from "@xyflow/react";
import { NodeResizer } from "@xyflow/react";
import { memo } from "react";
import { cr } from "../locales/canvas-remainder";
import { notifyCanvasToast } from "../platform/canvas-toast";
import type { GroupArrangeMode } from "./CanvasGroupChrome";
import {
  CanvasGroupCollapsedCard,
  CanvasGroupHeaderBar,
  GROUP_COLOR_SWATCHES,
} from "./CanvasGroupChrome";
import { CanvasGroupFrame } from "./CanvasGroupFrame";
import { CanvasNodeSourceHandle } from "./CanvasNodeSourceHandle";
import type { CanvasNodeCreationKind } from "./canvas-node-catalog";
import type { OrganizationGroup, OrganizationGroupColor } from "./canvas-organization-groups";

export { GROUP_COLOR_SWATCHES, type GroupArrangeMode };

export type OrganizationGroupData = {
  group: OrganizationGroup;
  count: number;
  onRename: (name: string) => void;
  onDissolve: () => string | void;
  onRemove?: () => void;
  onAddNode: (kind: CanvasNodeCreationKind) => string | void;
  onSetColor?: (color: OrganizationGroupColor) => void;
  onToggleCollapse?: () => void;
  onArrangeMembers?: (mode: GroupArrangeMode) => void;
  onResizeEnd?: (bounds: { x: number; y: number; width: number; height: number }) => void;
  onSendToAi?: () => void;
  onSaveAllAssets?: () => void;
  onDownloadAll?: () => void;
  referenceReady: boolean;
};

export const OrganizationGroupNode = memo(function OrganizationGroupNode({
  data,
  selected,
}: NodeProps<Node<OrganizationGroupData>>) {
  const collapsed = Boolean(data.group.collapsed);
  const currentColor: OrganizationGroupColor = data.group.color ?? "neutral";

  return (
    <CanvasGroupFrame selected={selected} color={currentColor} collapsed={collapsed}>
      {!collapsed && data.onResizeEnd ? (
        <NodeResizer
          isVisible={Boolean(selected)}
          minWidth={240}
          minHeight={160}
          lineClassName="loom-group-resizer-line"
          handleClassName="loom-group-resizer-handle"
          onResizeEnd={(_event, params) => {
            data.onResizeEnd?.({
              x: Math.round(params.x),
              y: Math.round(params.y),
              width: Math.round(params.width),
              height: Math.round(params.height),
            });
          }}
        />
      ) : null}

      {!collapsed ? (
        <CanvasNodeSourceHandle
          level="group"
          onAddNode={(kind) => {
            const error = data.onAddNode(kind);
            if (error) notifyCanvasToast(error, "error");
          }}
          excludedKinds={["clip", "video", "storyboard", "text"]}
        />
      ) : null}

      {collapsed ? (
        <CanvasGroupCollapsedCard
          name={data.group.name}
          countText={cr().itemCount(data.count)}
          color={currentColor}
          onExpand={data.onToggleCollapse}
        />
      ) : (
        <CanvasGroupHeaderBar
          name={data.group.name}
          count={data.count}
          color={currentColor}
          selected={Boolean(selected)}
          onRename={data.onRename}
          onSetColor={data.onSetColor}
          onArrangeMembers={data.onArrangeMembers}
          onSendToAi={data.onSendToAi}
          onSaveAllAssets={data.onSaveAllAssets}
          onDownloadAll={data.onDownloadAll}
          onToggleCollapse={data.onToggleCollapse}
          onUngroup={data.onDissolve}
          onRemove={data.onRemove}
        />
      )}
    </CanvasGroupFrame>
  );
});
