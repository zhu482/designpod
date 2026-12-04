'use client';

import React from 'react';
import { NodeToolbar, Position, type Node } from '@xyflow/react';
import { AlignStartVertical, Copy, Lock, Trash2, Unlock } from 'lucide-react';
import { Button } from '@loom/components';
import { Icon } from '../ui/Icon';
import { canvasSelectionChrome } from '../locales/chrome';
import { useCanvasLocale } from '../platform/canvas-locale';
import type { CanvasAlignMode } from './canvas-power-ops';
import { WorkflowDockIcon } from './CanvasWorkflowPicker';

/** A selection owns one toolbar. React Flow owns viewport-relative placement. */
export function CanvasSelectionToolbar({
  nodes,
  onGroup,
  onMergeToTimeline,
  onClear,
  groupLabel,
  onRemoveMembers,
  onSendToAi,
  onSaveAsWorkflow,
  onAlign,
  onDuplicate,
  onDelete,
  allLocked,
  onToggleLock,
}: {
  nodes: Node[];
  onGroup: () => void;
  onMergeToTimeline?: () => void;
  onClear: () => void;
  groupLabel?: string;
  onRemoveMembers?: () => void;
  onSendToAi?: () => void;
  onSaveAsWorkflow?: () => void;
  onAlign?: (mode: CanvasAlignMode) => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  allLocked?: boolean;
  onToggleLock?: () => void;
}) {
  const locale = useCanvasLocale();
  const isChinese = locale !== 'en';
  const chrome = canvasSelectionChrome(locale);
  const sendLabel = isChinese ? '发给 AI' : 'Ask AI';
  const saveWorkflowLabel = isChinese ? '沉淀为工作流' : 'Save as Workflow';
  const alignLabel = isChinese ? '对齐' : 'Align';
  const resolvedGroupLabel = groupLabel ?? chrome.group;
  const [alignOpen, setAlignOpen] = React.useState(false);

  React.useEffect(() => {
    setAlignOpen(false);
  }, [nodes.length]);

  if (nodes.length < 2 && !onRemoveMembers) return null;

  const alignOptions: Array<{ mode: CanvasAlignMode; label: string }> = [
    { mode: 'left', label: isChinese ? '左对齐' : 'Align left' },
    { mode: 'center-x', label: isChinese ? '水平居中' : 'Align center' },
    { mode: 'right', label: isChinese ? '右对齐' : 'Align right' },
    { mode: 'top', label: isChinese ? '顶对齐' : 'Align top' },
    { mode: 'center-y', label: isChinese ? '垂直居中' : 'Align middle' },
    { mode: 'bottom', label: isChinese ? '底对齐' : 'Align bottom' },
    ...(nodes.length >= 3
      ? [
          { mode: 'distribute-x' as const, label: isChinese ? '水平等距分布' : 'Distribute horizontally' },
          { mode: 'distribute-y' as const, label: isChinese ? '垂直等距分布' : 'Distribute vertically' },
        ]
      : []),
  ];

  return (
    <NodeToolbar
      nodeId={nodes.map(node => node.id)}
      isVisible
      position={Position.Top}
      offset={14}
      className="canvas-action-surface selection-group-capsule nodrag nopan"
      role="group"
      aria-label={chrome.actions}
      onPointerDown={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      <span className="selection-group-count">{chrome.selected(nodes.length)}</span>
      {onSendToAi && (
        <Button variant="ghost" aria-label={sendLabel} onClick={onSendToAi}>
          <Icon name="sparkle" size={15} />
          <span>{sendLabel}</span>
        </Button>
      )}
      {onSaveAsWorkflow && !onRemoveMembers && (
        <Button variant="ghost" aria-label={saveWorkflowLabel} onClick={onSaveAsWorkflow}>
          <WorkflowDockIcon size={15} />
          <span>{saveWorkflowLabel}</span>
        </Button>
      )}
      {!onRemoveMembers && (
        <Button variant="ghost" aria-label={resolvedGroupLabel} onClick={onGroup}>
          <Icon name="layers" size={16} />
          <span>{resolvedGroupLabel}</span>
        </Button>
      )}
      {onMergeToTimeline ? (
        <Button variant="ghost" aria-label={chrome.mergeToTimeline} onClick={onMergeToTimeline}>
          <Icon name="video" size={15} />
          <span>{chrome.mergeToTimeline}</span>
        </Button>
      ) : null}
      {onRemoveMembers && <Button variant="ghost" onClick={onRemoveMembers}>{chrome.removeFromGroup}</Button>}
      {onAlign && nodes.length >= 2 && (
        <div className="selection-align-anchor">
          <Button
            variant="ghost"
            aria-label={alignLabel}
            aria-expanded={alignOpen}
            onClick={() => setAlignOpen(current => !current)}
          >
            <AlignStartVertical size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{alignLabel}</span>
          </Button>
          {alignOpen ? (
            <div className="selection-align-popover" role="menu" aria-label={alignLabel}>
              {alignOptions.map(option => (
                <button
                  key={option.mode}
                  type="button"
                  role="menuitem"
                  className="selection-align-option"
                  onClick={() => {
                    onAlign(option.mode);
                    setAlignOpen(false);
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
      {(onDuplicate || onToggleLock || onDelete) && <span className="selection-group-divider" aria-hidden="true" />}
      {onDuplicate && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={isChinese ? '批量复制 (⌘D)' : 'Duplicate (⌘D)'}
          title={isChinese ? '批量复制 (⌘D)' : 'Duplicate (⌘D)'}
          onClick={onDuplicate}
        >
          <Copy size={14} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      )}
      {onToggleLock && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={allLocked ? (isChinese ? '解锁位置 (⌘⇧L)' : 'Unlock (⌘⇧L)') : (isChinese ? '锁定位置 (⌘⇧L)' : 'Lock (⌘⇧L)')}
          title={allLocked ? (isChinese ? '解锁位置 (⌘⇧L)' : 'Unlock (⌘⇧L)') : (isChinese ? '锁定位置 (⌘⇧L)' : 'Lock (⌘⇧L)')}
          onClick={onToggleLock}
        >
          {allLocked ? (
            <Lock size={14} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Unlock size={14} strokeWidth={1.75} aria-hidden="true" />
          )}
        </Button>
      )}
      {onDelete && (
        <Button
          variant="ghost"
          size="icon"
          className="selection-group-danger"
          aria-label={isChinese ? '删除选中 (⌫)' : 'Delete selected (⌫)'}
          title={isChinese ? '删除选中 (⌫)' : 'Delete selected (⌫)'}
          onClick={onDelete}
        >
          <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      )}
      <span className="selection-group-divider" aria-hidden="true" />
      <Button variant="ghost" size="icon" className="selection-group-dismiss" aria-label={chrome.clear} title={chrome.clear} onClick={onClear}>
        <Icon name="close" size={14} />
      </Button>
    </NodeToolbar>
  );
}
