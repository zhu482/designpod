"use client";

import { Handle, NodeResizer, Position } from "@xyflow/react";
import React from "react";
import { cr } from "../locales/canvas-remainder";
import { CanvasNodeOverlayPortalProvider } from "../platform/ui-host";
import { CanvasEditableTitle, handleCanvasCardKeyDown } from "./CanvasCardPrimitives";
import { CanvasGeneratingWave } from "./CanvasGeneratingWave";
import { CanvasNodeActions } from "./CanvasNodeActions";
import { CanvasNodeSourceHandle } from "./CanvasNodeSourceHandle";
import type { CanvasNodeCreationKind } from "./canvas-node-catalog";
import type { ImageConnectedNodeKind, ImageConnectedNodeOrigin } from "./ImageAssetNode";

export type CanvasOutputState = "empty" | "generating" | "failed" | "preview";

export function CanvasOutputFrame({
  children,
  state,
  hasContent = false,
  generatingLabel,
  streaming = false,
}: {
  children: React.ReactNode;
  state: CanvasOutputState;
  hasContent?: boolean;
  generatingLabel?: string;
  streaming?: boolean;
}) {
  return (
    <div
      className="basic-output-frame node-drag-surface"
      data-state={state}
      data-has-content={hasContent ? "true" : undefined}
      data-streaming={streaming ? "true" : undefined}
    >
      {children}
      {(state === "generating" && hasContent) || streaming ? (
        <CanvasGeneratingWave variant="revise" label={generatingLabel || cr().generating} />
      ) : null}
    </div>
  );
}

export function CanvasOutputStatus({ detail = cr().taskContinuesBg }: { detail?: string }) {
  return <CanvasGeneratingWave variant="create" label={detail || cr().generating} />;
}

export const CanvasOutputNode = React.memo(function CanvasOutputNode({
  children,
  className = "",
  excludedNodeKinds,
  extraActions,
  hideNodeActions = false,
  hideTargetHandle = false,
  icon,
  keepAspectRatio = false,
  maxHeight,
  minHeight,
  minWidth,
  onAddConnectedNode,
  onRemove,
  onDuplicate,
  onDownload,
  downloadLabel,
  onResizeEnd,
  onRenameTitle,
  selected = false,
  sourceOrigin,
  title,
  titleRight,
  upstreamUpdated = false,
  onRefreshStale,
}: {
  children: React.ReactNode;
  className?: string;
  excludedNodeKinds?: readonly CanvasNodeCreationKind[];
  extraActions?: React.ReactNode;
  hideNodeActions?: boolean;
  hideTargetHandle?: boolean;
  icon: React.ReactNode;
  keepAspectRatio?: boolean;
  maxHeight?: number;
  minHeight: number;
  minWidth: number;
  onAddConnectedNode: (kind: ImageConnectedNodeKind, origin: ImageConnectedNodeOrigin) => void;
  onRemove: () => void;
  /** 省略则不显示复制按钮。 */
  onDuplicate?: () => void;
  onDownload?: () => void;
  downloadLabel?: string;
  onResizeEnd: (width: number, height: number) => void;
  onRenameTitle?: (nextTitle: string) => void;
  selected?: boolean;
  sourceOrigin: ImageConnectedNodeOrigin;
  title: string;
  titleRight?: React.ReactNode;
  upstreamUpdated?: boolean;
  onRefreshStale?: () => void;
}) {
  const [overlayPortalContainer, setOverlayPortalContainer] = React.useState<HTMLDivElement | null>(
    null,
  );

  return (
    <CanvasNodeOverlayPortalProvider container={overlayPortalContainer}>
      <article
        data-canvas-node-surface
        className={`basic-output-generator${className ? ` ${className}` : ""}${selected ? " is-selected" : ""}`}
        tabIndex={0}
        onKeyDown={(event) => handleCanvasCardKeyDown(event, { onRemove })}
      >
        <NodeResizer
          isVisible={selected}
          maxHeight={maxHeight}
          minWidth={minWidth}
          minHeight={minHeight}
          keepAspectRatio={keepAspectRatio}
          lineClassName="basic-node-resizer-line"
          handleClassName="basic-node-resizer-handle"
          onResizeEnd={(_, value) => onResizeEnd(value.width, value.height)}
        />
        <div className="basic-output-title node-drag-surface">
          <span className="basic-output-title-icon">{icon}</span>
          <CanvasEditableTitle
            title={title}
            onRename={onRenameTitle}
            className="basic-output-title-label"
          />
          {upstreamUpdated &&
            (onRefreshStale ? (
              <button
                type="button"
                className="canvas-upstream-stale-badge is-clickable nodrag nopan"
                title={cr().upstreamUpdatedHint}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onRefreshStale();
                }}
              >
                {cr().upstreamUpdated} ↻
              </button>
            ) : (
              <span className="canvas-upstream-stale-badge" title={cr().upstreamUpdatedHint}>
                {cr().upstreamUpdated}
              </span>
            ))}
          {titleRight}
          {!hideNodeActions && (
            <CanvasNodeActions
              onDuplicate={onDuplicate}
              onDownload={onDownload}
              downloadLabel={downloadLabel}
              onRemove={onRemove}
              duplicateLabel={cr().duplicateTitle(title)}
              removeLabel={cr().deleteTitle(title)}
            >
              {extraActions}
            </CanvasNodeActions>
          )}
        </div>
        {children}
        <div ref={setOverlayPortalContainer} className="canvas-node-overlay-portal" />
        {!hideTargetHandle ? (
          <Handle
            type="target"
            position={Position.Left}
            className="basic-node-handle basic-node-handle-target"
          />
        ) : null}
        <CanvasNodeSourceHandle
          excludedKinds={excludedNodeKinds}
          onAddNode={(kind) => onAddConnectedNode(kind, sourceOrigin)}
        />
      </article>
    </CanvasNodeOverlayPortalProvider>
  );
});
