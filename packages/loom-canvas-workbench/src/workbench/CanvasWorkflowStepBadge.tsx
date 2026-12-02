'use client';

import { useCanvasLocale } from '../platform/canvas-locale';
import type { CanvasWorkflowStepStatus } from '../platform/workflow-bridge';
import styles from './CanvasWorkflowStepBadge.module.css';

export type CanvasWorkflowStepBadgeInfo = {
  roleLabel: string;
  status: CanvasWorkflowStepStatus | 'idle';
  stepId?: string;
  error?: string | null;
  onRetryStep?: (stepId: string) => void;
  onRunFromHere?: () => void;
};

export function CanvasWorkflowStepBadge({ info }: { info?: CanvasWorkflowStepBadgeInfo }) {
  const locale = useCanvasLocale();
  const isZh = locale !== 'en';
  if (!info) return null;

  const statusLabel = (() => {
    if (info.status === 'running') return isZh ? '生成中…' : 'Running…';
    if (info.status === 'done') return isZh ? '已完成' : 'Done';
    if (info.status === 'failed') return isZh ? '执行失败' : 'Failed';
    if (info.status === 'stopped') return isZh ? '已停止' : 'Stopped';
    if (info.status === 'skipped') return isZh ? '已跳过' : 'Skipped';
    return isZh ? '等待上游' : 'Waiting';
  })();

  return (
    <>
      <div
        className={`${styles.strip} nodrag nopan`}
        onPointerDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
      >
        <span className={styles.pill} data-status={info.status}>
          <span>{info.roleLabel}</span>
          <span>·</span>
          <span>{statusLabel}</span>
        </span>
        {info.status === 'done' && info.onRunFromHere && (
          <button
            type="button"
            className={styles.actionBtn}
            title={isZh ? '从这张卡片重新往后运行' : 'Re-run from this card'}
            onClick={info.onRunFromHere}
          >
            {isZh ? '从此步重跑 ↻' : 'Run from here ↻'}
          </button>
        )}
      </div>

      {info.status === 'failed' && (
        <div
          className={`${styles.errorBar} nodrag nopan`}
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
        >
          <span className={styles.errorText} title={info.error || undefined}>
            {info.error || (isZh ? '步骤执行失败' : 'Step failed')}
          </span>
          {info.stepId && info.onRetryStep && (
            <button
              type="button"
              className={styles.retryBtn}
              onClick={() => info.onRetryStep?.(info.stepId!)}
            >
              {isZh ? '重试这一步 ↻' : 'Retry ↻'}
            </button>
          )}
        </div>
      )}
    </>
  );
}
