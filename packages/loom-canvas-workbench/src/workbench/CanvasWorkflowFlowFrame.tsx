'use client';

import { memo } from 'react';
import { Button } from '@designpod/canvas-components';
import type { NodeProps } from '@xyflow/react';
import { useCanvasLocale } from '../platform/canvas-locale';
import type { CanvasWorkflowRunStatus } from '../platform/workflow-bridge';
import { CanvasGroupFrame } from './CanvasGroupFrame';
import { CanvasNodeActions } from './CanvasNodeActions';
import { WorkflowDockIcon } from './CanvasWorkflowPicker';

export type CanvasWorkflowFlowInstance = {
  id: string;
  workflowId: string;
  title: string;
  syncedRevision?: number;
  /** Strict 1:1 mapping from workflow nodeId to canvas nodeId. */
  nodeMap: Record<string, string>;
  /** Ordered workflow step IDs for progress counting. */
  stepOrder: string[];
  /** Maps workflow nodeId -> canvas node family. */
  nodeKinds: Record<string, 'canvasForm' | 'basicCanvas' | 'imageAsset'>;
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
  runStatus: CanvasWorkflowRunStatus | 'idle';
  doneCount: number;
  totalCount: number;
  hasUpstreamUpdate: boolean;
  onRun: () => void;
  onStop: () => void;
  onToggleCollapse: () => void;
  onOpenEditor: () => void;
  onUngroup: () => void;
  onRemove: () => void;
};

/**
 * Reuses the exact native Design Canvas group frame (`CanvasGroupFrame` + `.image-group-chrome` + `CanvasNodeActions`)
 * so workflow groups match ordinary canvas groups visually and drag all member cards in lockstep via React Flow `parentId`.
 */
export const CanvasWorkflowFlowFrame = memo(function CanvasWorkflowFlowFrame({ data, selected }: NodeProps) {
  const typed = data as CanvasWorkflowFlowFrameData;
  const {
    flow,
    liveTitle,
    runStatus,
    doneCount,
    totalCount,
    hasUpstreamUpdate,
    onRun,
    onStop,
    onToggleCollapse,
    onOpenEditor,
    onUngroup,
    onRemove,
  } = typed;
  const locale = useCanvasLocale();
  const isZh = locale !== 'en';
  const active = runStatus === 'running' || runStatus === 'approval' || runStatus === 'stopping';

  const statusSummary = (() => {
    if (runStatus === 'running') return isZh ? `运行中 ${doneCount}/${totalCount}` : `Running ${doneCount}/${totalCount}`;
    if (runStatus === 'approval') return isZh ? `待你确认 ${doneCount}/${totalCount}` : `Needs You ${doneCount}/${totalCount}`;
    if (runStatus === 'done') return isZh ? `已完成 ${totalCount}/${totalCount}` : `Done ${totalCount}/${totalCount}`;
    if (runStatus === 'failed') return isZh ? `有步骤失败` : `Failed`;
    if (runStatus === 'stopped') return isZh ? `已停止` : `Stopped`;
    return isZh ? `${totalCount} 步` : `${totalCount} steps`;
  })();

  return (
    <CanvasGroupFrame
      selected={selected}
      className={`node-drag-surface${flow.collapsed ? ' is-collapsed' : ''}`}
      data-testid="canvas-workflow-flow-frame"
      data-collapsed={flow.collapsed ? 'true' : undefined}
    >
      <div className="image-group-chrome nopan">
        <div className="image-group-anchor">
          <div
            className="image-group-label node-drag-surface"
            title={isZh ? '拖动整组工作流卡片' : 'Drag whole workflow group'}
          >
            <WorkflowDockIcon size={15} />
            <span>
              {liveTitle} · {statusSummary}
              {hasUpstreamUpdate ? (isZh ? ' · 原流程有更新' : ' · Updated') : ''}
            </span>
          </div>
          <CanvasNodeActions onRemove={onRemove} removeLabel={isZh ? '删除整组工作流' : 'Delete workflow group'}>
            <Button
              variant="ghost"
              onClick={e => {
                e.stopPropagation();
                if (active) onStop();
                else onRun();
              }}
            >
              {active ? (isZh ? '停止' : 'Stop') : (isZh ? '运行 ▷' : 'Run ▷')}
            </Button>
            <Button
              variant="ghost"
              onClick={e => {
                e.stopPropagation();
                onToggleCollapse();
              }}
            >
              {flow.collapsed ? (isZh ? '展开' : 'Expand') : (isZh ? '收起' : 'Collapse')}
            </Button>
            <Button
              variant="ghost"
              onClick={e => {
                e.stopPropagation();
                onOpenEditor();
              }}
            >
              {isZh ? '去编辑 ↗' : 'Edit ↗'}
            </Button>
            <Button
              variant="ghost"
              onClick={e => {
                e.stopPropagation();
                onUngroup();
              }}
            >
              {isZh ? '解组' : 'Ungroup'}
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
