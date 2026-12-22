"use client";

import { useCanvasLocale } from "../platform/canvas-locale";
import type { CanvasWorkflowStepStatus } from "../platform/workflow-bridge";
import styles from "./CanvasWorkflowStepBadge.module.css";

export type CanvasWorkflowStepBadgeInfo = {
  roleLabel: string;
  status: CanvasWorkflowStepStatus | "idle";
  stepId?: string;
  error?: string | null;
  onRetryStep?: (stepId: string) => void;
  onRunFromHere?: () => void;
};

/**
 * Single source of truth for mapping workflow step execution state into any canvas
 * artifact card's unified running/failed/retry surface (`CanvasFailedState`).
 */
export function resolveWorkflowStepFailure(info?: CanvasWorkflowStepBadgeInfo): {
  readonly running: boolean;
  readonly failed: boolean;
  readonly error?: string;
  readonly onRetry?: () => void;
} {
  if (!info) return { running: false, failed: false };
  const running = info.status === "running";
  const failed = info.status === "failed";
  const onRetry =
    failed && info.stepId && info.onRetryStep ? () => info.onRetryStep?.(info.stepId!) : undefined;
  return {
    running,
    failed,
    ...(failed && info.error?.trim() ? { error: info.error.trim() } : {}),
    ...(onRetry ? { onRetry } : {}),
  };
}

/**
 * Top workflow-step status pill.
 * Failure details & retry actions live exclusively inside the card's unified CanvasFailedState
 * so a card never displays duplicate top/center/bottom failure banners.
 */
export function CanvasWorkflowStepBadge({ info }: { info?: CanvasWorkflowStepBadgeInfo }) {
  const locale = useCanvasLocale();
  const isZh = locale !== "en";
  if (!info) return null;

  const statusLabel = (() => {
    if (info.status === "running") return isZh ? "生成中…" : "Running…";
    if (info.status === "done") return isZh ? "已完成" : "Done";
    if (info.status === "failed") return isZh ? "执行失败" : "Failed";
    if (info.status === "stopped") return isZh ? "已停止" : "Stopped";
    if (info.status === "skipped") return isZh ? "已跳过" : "Skipped";
    return isZh ? "等待上游" : "Waiting";
  })();

  return (
    <div className={`${styles.strip} nodrag nopan`}>
      <span className={styles.pill} data-status={info.status}>
        <span>{info.roleLabel}</span>
        <span>·</span>
        <span>{statusLabel}</span>
      </span>
      {info.status === "done" && info.onRunFromHere && (
        <button
          type="button"
          className={styles.actionBtn}
          title={isZh ? "从这张卡片重新往后运行" : "Re-run from this card"}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            info.onRunFromHere?.();
          }}
        >
          {isZh ? "从此步重跑 ↻" : "Run from here ↻"}
        </button>
      )}
    </div>
  );
}
