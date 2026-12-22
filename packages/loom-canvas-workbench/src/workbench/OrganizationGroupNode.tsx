"use client";

import type { Node, NodeProps } from "@xyflow/react";
import { NodeResizer } from "@xyflow/react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import React, { memo } from "react";
import { cr } from "../locales/canvas-remainder";
import { useCanvasLocale } from "../platform/canvas-locale";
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
import type {
  OrganizationGroup,
  OrganizationGroupColor,
  OrganizationGroupLayoutMode,
  OrganizationGroupRowBand,
} from "./canvas-organization-groups";
import { TABLE_GROUP_FOOTER_HEIGHT } from "./canvas-organization-groups";

export { GROUP_COLOR_SWATCHES, type GroupArrangeMode };

export type OrganizationGroupData = {
  group: OrganizationGroup;
  count: number;
  rowBands?: OrganizationGroupRowBand[];
  onRename: (name: string) => void;
  onDissolve: () => string | void;
  onRemove?: () => void;
  onAddNode: (kind: CanvasNodeCreationKind) => string | void;
  onSetColor?: (color: OrganizationGroupColor) => void;
  onToggleCollapse?: () => void;
  onArrangeMembers?: (mode: GroupArrangeMode) => void;
  onSetLayoutMode?: (mode: OrganizationGroupLayoutMode) => void;
  onReorderRow?: (fromIndex: number, toIndex: number) => void;
  onAddRow?: () => void;
  onRemoveEmptyRow?: (rowId: string) => void;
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
  const locale = useCanvasLocale();
  const isChinese = locale !== "en";
  const collapsed = Boolean(data.group.collapsed);
  const currentColor: OrganizationGroupColor = data.group.color ?? "neutral";
  const isTable = data.group.layoutMode === "table";
  const rowBands = data.rowBands ?? [];
  const [draggingRowIdx, setDraggingRowIdx] = React.useState<number | null>(null);
  const [dragOverRowIdx, setDragOverRowIdx] = React.useState<number | null>(null);

  const countLabel =
    isTable && rowBands.length > 0
      ? isChinese
        ? `${rowBands.length} 行`
        : `${rowBands.length} rows`
      : undefined;

  return (
    <CanvasGroupFrame
      selected={selected}
      color={currentColor}
      collapsed={collapsed}
      className={isTable && !collapsed ? "is-table-mode" : ""}
    >
      {!collapsed && !isTable && data.onResizeEnd ? (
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
          excludedKinds={["storyboard"]}
        />
      ) : null}

      {collapsed ? (
        <CanvasGroupCollapsedCard
          name={data.group.name}
          countText={countLabel ?? cr().itemCount(data.count)}
          color={currentColor}
          onExpand={data.onToggleCollapse}
        />
      ) : (
        <>
          <CanvasGroupHeaderBar
            name={data.group.name}
            count={data.count}
            countLabel={countLabel}
            color={currentColor}
            selected={Boolean(selected)}
            layoutMode={data.group.layoutMode ?? "free"}
            onSetLayoutMode={data.onSetLayoutMode}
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

          {isTable && rowBands.length > 0 ? (
            <div
              className="loom-group-table-surface"
              role="list"
              aria-label={isChinese ? "排序表" : "Ordered table"}
            >
              {rowBands.map((band) => {
                const code = String(band.index + 1).padStart(2, "0");
                const isFirst = band.index === 0;
                const isLast = band.index === rowBands.length - 1;
                const isEmpty = band.memberIds.length === 0;
                const isDragOver = dragOverRowIdx === band.index && draggingRowIdx !== band.index;
                return (
                  <div
                    key={band.id}
                    role="listitem"
                    className={`loom-group-table-row${draggingRowIdx === band.index ? " is-dragging" : ""}${isDragOver ? " is-drag-over" : ""}${isEmpty ? " is-empty" : ""}`}
                    style={{ top: band.y, height: band.height }}
                    onDragOver={(event) => {
                      if (draggingRowIdx === null) return;
                      event.preventDefault();
                      if (dragOverRowIdx !== band.index) setDragOverRowIdx(band.index);
                    }}
                    onDragLeave={() => {
                      if (dragOverRowIdx === band.index) setDragOverRowIdx(null);
                    }}
                    onDrop={(event) => {
                      if (draggingRowIdx === null) return;
                      event.preventDefault();
                      const from = draggingRowIdx;
                      setDraggingRowIdx(null);
                      setDragOverRowIdx(null);
                      if (from !== band.index) {
                        data.onReorderRow?.(from, band.index);
                      }
                    }}
                  >
                    <div
                      className="loom-group-row-rail nodrag nopan"
                      role="group"
                      aria-label={isChinese ? `第 ${code} 行` : `Row ${code}`}
                      draggable={Boolean(data.onReorderRow)}
                      onPointerDown={(event) => event.stopPropagation()}
                      onDragStart={(event) => {
                        event.stopPropagation();
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", band.id);
                        setDraggingRowIdx(band.index);
                      }}
                      onDragEnd={() => {
                        setDraggingRowIdx(null);
                        setDragOverRowIdx(null);
                      }}
                      title={
                        isChinese ? "拖拽或点击箭头调整行序" : "Drag or click arrows to reorder row"
                      }
                    >
                      <button
                        type="button"
                        className="loom-group-row-step-btn"
                        disabled={isFirst}
                        aria-label={isChinese ? `上移第 ${code} 行` : `Move row ${code} up`}
                        onClick={(event) => {
                          event.stopPropagation();
                          data.onReorderRow?.(band.index, band.index - 1);
                        }}
                      >
                        <ChevronUp size={12} strokeWidth={2} aria-hidden="true" />
                      </button>
                      <span className="loom-group-row-num">{code}</span>
                      <button
                        type="button"
                        className="loom-group-row-step-btn"
                        disabled={isLast}
                        aria-label={isChinese ? `下移第 ${code} 行` : `Move row ${code} down`}
                        onClick={(event) => {
                          event.stopPropagation();
                          data.onReorderRow?.(band.index, band.index + 1);
                        }}
                      >
                        <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>

                    {isEmpty ? (
                      <div className="loom-group-row-empty-hint">
                        <span>{isChinese ? "拖入任意卡片到此行" : "Drop cards into this row"}</span>
                        {rowBands.length > 1 && data.onRemoveEmptyRow ? (
                          <button
                            type="button"
                            className="loom-group-row-remove-btn nodrag nopan"
                            aria-label={isChinese ? "移除空行" : "Remove empty row"}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => {
                              event.stopPropagation();
                              data.onRemoveEmptyRow?.(band.id);
                            }}
                          >
                            <X size={12} strokeWidth={1.9} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {data.onAddRow ? (
                <button
                  type="button"
                  className="loom-group-table-add-row nodrag nopan"
                  style={{ height: TABLE_GROUP_FOOTER_HEIGHT }}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    data.onAddRow?.();
                  }}
                >
                  <Plus size={13} strokeWidth={1.9} aria-hidden="true" />
                  <span>{isChinese ? "新增一行" : "Add row"}</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </CanvasGroupFrame>
  );
});
