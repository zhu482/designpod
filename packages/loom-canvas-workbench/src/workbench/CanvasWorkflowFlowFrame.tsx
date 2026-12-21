"use client";

import { Button } from "@designpod/canvas-components";
import type { NodeProps } from "@xyflow/react";
import { memo, useEffect, useRef, useState } from "react";
import { useCanvasLocale } from "../platform/canvas-locale";
import type { CanvasWorkflowRunStatus } from "../platform/workflow-bridge";
import { CanvasGroupFrame } from "./CanvasGroupFrame";
import { CanvasNodeActions } from "./CanvasNodeActions";
import { WorkflowDockIcon } from "./CanvasWorkflowPicker";

export type CanvasWorkflowFlowInstance = {
  id: string;
  workflowId: string;
  title: string;
  syncedRevision?: number;
  /** Deterministic hash/fingerprint of mapped canvas cards' editable fields at last sync. */
  syncedFingerprint?: string;
  /** Strict 1:1 mapping from workflow nodeId to canvas nodeId. */
  nodeMap: Record<string, string>;
  /** Ordered workflow step IDs for progress counting. */
  stepOrder: string[];
  /** Maps workflow nodeId -> canvas node family. */
  nodeKinds: Record<string, "canvasForm" | "basicCanvas" | "imageAsset">;
  lastRunId?: string;
  /** Keys (`${runId}:${wfNodeId}:${attempt}`) already written to native canvas cards. */
  appliedOutputs?: string[];
  collapsed?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CanvasWorkflowFlowFrameData = {
  flow: CanvasWorkflowFlowInstance;
  liveTitle: string;
  runStatus: CanvasWorkflowRunStatus | "idle";
  doneCount: number;
  totalCount: number;
  hasUpstreamUpdate: boolean;
  hasLocalChanges?: boolean;
  hasSyncConflict?: boolean;
  isSyncing?: boolean;
  isStartingRun?: boolean;
  onRun: () => void;
  onStop: () => void;
  onSyncFromUpstream?: () => void;
  onPushToWorkflow?: () => void;
  onForcePushToWorkflow?: () => void;
  onToggleCollapse: () => void;
  onOpenEditor: () => void;
  onUngroup: () => void;
  onRemove: () => void;
};

/**
 * Reuses the exact native Design Canvas group frame (`CanvasGroupFrame` + `.image-group-chrome` + `CanvasNodeActions`)
 * so workflow groups match ordinary canvas groups visually and drag all member cards in lockstep via React Flow `parentId`.
 */
export const CanvasWorkflowFlowFrame = memo(function CanvasWorkflowFlowFrame({
  data,
  selected,
}: NodeProps) {
  const typed = data as CanvasWorkflowFlowFrameData;
  const {
    flow,
    liveTitle,
    runStatus,
    doneCount,
    totalCount,
    hasUpstreamUpdate,
    hasLocalChanges = false,
    hasSyncConflict = false,
    isSyncing = false,
    isStartingRun = false,
    onRun,
    onStop,
    onSyncFromUpstream,
    onPushToWorkflow,
    onForcePushToWorkflow,
    onToggleCollapse,
    onOpenEditor,
    onUngroup,
    onRemove,
  } = typed;
  const locale = useCanvasLocale();
  const isZh = locale !== "en";
  const active = runStatus === "running" || runStatus === "approval" || runStatus === "stopping";
  const [conflictMenuOpen, setConflictMenuOpen] = useState(false);
  const conflictMenuContainerRef = useRef<HTMLDivElement>(null);

  const isConflict = hasSyncConflict || (hasUpstreamUpdate && hasLocalChanges);

  useEffect(() => {
    if (!isConflict && conflictMenuOpen) {
      setConflictMenuOpen(false);
    }
  }, [conflictMenuOpen, isConflict]);

  useEffect(() => {
    if (!conflictMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConflictMenuOpen(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && conflictMenuContainerRef.current?.contains(target)) return;
      setConflictMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [conflictMenuOpen]);

  const statusSummary = (() => {
    if (runStatus === "running")
      return isZh ? `运行中 ${doneCount}/${totalCount}` : `Running ${doneCount}/${totalCount}`;
    if (runStatus === "approval")
      return isZh ? `待你确认 ${doneCount}/${totalCount}` : `Needs You ${doneCount}/${totalCount}`;
    if (runStatus === "done")
      return isZh ? `已完成 ${totalCount}/${totalCount}` : `Done ${totalCount}/${totalCount}`;
    if (runStatus === "failed") return isZh ? `有步骤失败` : `Failed`;
    if (runStatus === "stopped") return isZh ? `已停止` : `Stopped`;
    return isZh ? `${totalCount} 步` : `${totalCount} steps`;
  })();

  const syncHint = isConflict
    ? isZh
      ? " · 双端有改动"
      : " · Conflict"
    : hasUpstreamUpdate
      ? isZh
        ? " · 原流程有更新"
        : " · Updated"
      : hasLocalChanges
        ? isZh
          ? " · 画布有修改"
          : " · Modified"
        : "";

  return (
    <CanvasGroupFrame
      selected={selected}
      className={`node-drag-surface${flow.collapsed ? " is-collapsed" : ""}`}
      data-testid="canvas-workflow-flow-frame"
      data-collapsed={flow.collapsed ? "true" : undefined}
    >
      <div className="image-group-chrome nopan">
        <div className="image-group-anchor">
          <div
            className="image-group-label node-drag-surface"
            title={isZh ? "拖动整组工作流卡片" : "Drag whole workflow group"}
          >
            <WorkflowDockIcon size={15} />
            <span>
              {liveTitle} · {statusSummary}
              {syncHint}
            </span>
          </div>
          <CanvasNodeActions
            onRemove={onRemove}
            removeLabel={isZh ? "删除整组工作流" : "Delete workflow group"}
          >
            <Button
              variant="ghost"
              disabled={!active && isStartingRun}
              onClick={(e) => {
                e.stopPropagation();
                if (active) onStop();
                else onRun();
              }}
            >
              {active
                ? isZh
                  ? "停止"
                  : "Stop"
                : isStartingRun
                  ? isZh
                    ? "启动中…"
                    : "Starting…"
                  : isZh
                    ? "运行 ▷"
                    : "Run ▷"}
            </Button>
            {isConflict ? (
              <div ref={conflictMenuContainerRef} className="relative inline-flex items-center">
                <Button
                  variant="ghost"
                  disabled={isSyncing}
                  aria-expanded={conflictMenuOpen}
                  aria-haspopup="menu"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConflictMenuOpen((open) => !open);
                  }}
                >
                  {isSyncing ? (isZh ? "同步中…" : "Syncing…") : isZh ? "解决冲突" : "Resolve"}
                </Button>
                {conflictMenuOpen ? (
                  <div
                    role="menu"
                    className="selection-align-popover loom-group-menu-popover"
                    style={{
                      position: "absolute",
                      top: "calc(100% + 6px)",
                      left: 0,
                      transform: "none",
                      minWidth: 224,
                      zIndex: 50,
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setConflictMenuOpen(false);
                      e.stopPropagation();
                    }}
                  >
                    {onSyncFromUpstream ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="selection-align-option"
                        onClick={() => {
                          setConflictMenuOpen(false);
                          onSyncFromUpstream();
                        }}
                      >
                        <span>
                          {isZh ? "拉取最新模板（保留排版与已出图）" : "Pull latest template"}
                        </span>
                      </button>
                    ) : null}
                    {onForcePushToWorkflow ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="selection-align-option"
                        onClick={() => {
                          setConflictMenuOpen(false);
                          onForcePushToWorkflow();
                        }}
                      >
                        <span>
                          {isZh ? "以画布修改覆盖模板" : "Overwrite template with canvas"}
                        </span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : hasUpstreamUpdate && onSyncFromUpstream ? (
              <Button
                variant="ghost"
                disabled={isSyncing}
                onClick={(e) => {
                  e.stopPropagation();
                  onSyncFromUpstream();
                }}
              >
                {isSyncing ? (isZh ? "同步中…" : "Syncing…") : isZh ? "同步更新" : "Pull Update"}
              </Button>
            ) : hasLocalChanges && onPushToWorkflow ? (
              <Button
                variant="ghost"
                disabled={isSyncing}
                onClick={(e) => {
                  e.stopPropagation();
                  onPushToWorkflow();
                }}
              >
                {isSyncing ? (isZh ? "回写中…" : "Saving…") : isZh ? "回写模板" : "Push to Flow"}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse();
              }}
            >
              {flow.collapsed ? (isZh ? "展开" : "Expand") : isZh ? "收起" : "Collapse"}
            </Button>
            <Button
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                onOpenEditor();
              }}
            >
              {isZh ? "去编辑 ↗" : "Edit ↗"}
            </Button>
            <Button
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                onUngroup();
              }}
            >
              {isZh ? "解组" : "Ungroup"}
            </Button>
          </CanvasNodeActions>
        </div>
      </div>
      {flow.collapsed ? (
        <div className="workflow-group-collapsed-hint">
          {isZh
            ? `已收起 · 共 ${totalCount} 张流程卡片，点击上方「展开」查看`
            : `Collapsed · ${totalCount} flow cards, click Expand above`}
        </div>
      ) : null}
    </CanvasGroupFrame>
  );
});
