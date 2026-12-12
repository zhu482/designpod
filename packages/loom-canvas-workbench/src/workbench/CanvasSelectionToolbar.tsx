'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import { NodeToolbar, Position, type Node } from '@xyflow/react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  BookmarkPlus,
  Columns3,
  Copy,
  Download,
  Film,
  Layers,
  LayoutGrid,
  Lock,
  MoreHorizontal,
  Rows3,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { Button } from '@designpod/canvas-components';
import { canvasSelectionChrome } from '../locales/chrome';
import { useCanvasLocale } from '../platform/canvas-locale';
import type { CanvasAlignMode } from './canvas-power-ops';
import { WorkflowDockIcon } from './CanvasWorkflowPicker';

type PopoverAnchor = {
  top: number;
  left: number;
  right: number;
  align: 'center' | 'end';
};

/**
 * Floating toolbar for multi-selected ungrouped cards.
 * Aligned strictly to Loom's Group 2.0 chrome grammar: 36px frosted pill,
 * 28px controls, concise primary actions, instant Obsidian `data-tip` tooltips,
 * and body-portaled dropdown menus (`z-index: 9999`) that are never occluded.
 */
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
  onSaveAssets,
  onDownloadAll,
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
  onSaveAssets?: () => void;
  onDownloadAll?: () => void;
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
  const alignLabel = isChinese ? '排列' : 'Arrange';
  const resolvedGroupLabel = groupLabel ?? chrome.group;

  const [openMenu, setOpenMenu] = React.useState<'none' | 'align' | 'more'>('none');
  const [popoverAnchor, setPopoverAnchor] = React.useState<PopoverAnchor | null>(null);
  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  const portalRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    setOpenMenu('none');
    setPopoverAnchor(null);
  }, [nodes.length]);

  React.useEffect(() => {
    if (openMenu === 'none') return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof globalThis.Node ? event.target : null;
      if (
        (target && toolbarRef.current?.contains(target)) ||
        (target && portalRef.current?.contains(target))
      ) {
        return;
      }
      setOpenMenu('none');
      setPopoverAnchor(null);
    };
    const handleDismiss = () => {
      setOpenMenu('none');
      setPopoverAnchor(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleDismiss();
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('wheel', handleDismiss, { capture: true, passive: true });
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('wheel', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [openMenu]);

  if (nodes.length < 2 && !onRemoveMembers) return null;

  function toggleMenu(
    kind: 'align' | 'more',
    triggerEl: HTMLElement,
    align: 'center' | 'end' = 'center',
  ) {
    if (openMenu === kind) {
      setOpenMenu('none');
      setPopoverAnchor(null);
      return;
    }
    const rect = triggerEl.getBoundingClientRect();
    setPopoverAnchor({
      top: rect.bottom + 8,
      left: rect.left + rect.width / 2,
      right: rect.right,
      align,
    });
    setOpenMenu(kind);
  }

  function closeMenus() {
    setOpenMenu('none');
    setPopoverAnchor(null);
  }

  const arrangeOptions: Array<{ mode: CanvasAlignMode; label: string; icon: React.ReactNode }> = [
    { mode: 'grid', label: isChinese ? '宫格排列' : 'Grid layout', icon: <LayoutGrid size={13} strokeWidth={1.75} aria-hidden="true" /> },
    { mode: 'row', label: isChinese ? '水平排列' : 'Row layout', icon: <Columns3 size={13} strokeWidth={1.75} aria-hidden="true" /> },
    { mode: 'column', label: isChinese ? '垂直排列' : 'Column layout', icon: <Rows3 size={13} strokeWidth={1.75} aria-hidden="true" /> },
  ];

  const alignOptions: Array<{ mode: CanvasAlignMode; label: string; icon: React.ReactNode }> = [
    { mode: 'left', label: isChinese ? '左对齐' : 'Align left', icon: <AlignStartVertical size={13} strokeWidth={1.75} aria-hidden="true" /> },
    { mode: 'center-x', label: isChinese ? '水平居中' : 'Align center', icon: <AlignCenterVertical size={13} strokeWidth={1.75} aria-hidden="true" /> },
    { mode: 'right', label: isChinese ? '右对齐' : 'Align right', icon: <AlignEndVertical size={13} strokeWidth={1.75} aria-hidden="true" /> },
    { mode: 'top', label: isChinese ? '顶对齐' : 'Align top', icon: <AlignStartHorizontal size={13} strokeWidth={1.75} aria-hidden="true" /> },
    { mode: 'center-y', label: isChinese ? '垂直居中' : 'Align middle', icon: <AlignCenterHorizontal size={13} strokeWidth={1.75} aria-hidden="true" /> },
    { mode: 'bottom', label: isChinese ? '底对齐' : 'Align bottom', icon: <AlignEndHorizontal size={13} strokeWidth={1.75} aria-hidden="true" /> },
    ...(nodes.length >= 3
      ? [
          {
            mode: 'distribute-x' as const,
            label: isChinese ? '水平等距分布' : 'Distribute horizontally',
            icon: <AlignHorizontalDistributeCenter size={13} strokeWidth={1.75} aria-hidden="true" />,
          },
          {
            mode: 'distribute-y' as const,
            label: isChinese ? '垂直等距分布' : 'Distribute vertically',
            icon: <AlignVerticalDistributeCenter size={13} strokeWidth={1.75} aria-hidden="true" />,
          },
        ]
      : []),
  ];

  const hasMoreItems = Boolean(
    (onSaveAsWorkflow && !onRemoveMembers) ||
      onMergeToTimeline ||
      onSaveAssets ||
      onDownloadAll ||
      onDelete,
  );

  const duplicateTip = isChinese ? '批量复制 ⌘D' : 'Duplicate ⌘D';
  const lockTip = allLocked
    ? isChinese
      ? '解锁位置 ⌘⇧L'
      : 'Unlock ⌘⇧L'
    : isChinese
      ? '锁定位置 ⌘⇧L'
      : 'Lock ⌘⇧L';
  const moreTip = isChinese ? '更多操作' : 'More actions';
  const clearTip = isChinese ? '取消选择 Esc' : 'Clear selection Esc';

  const portalStyle: React.CSSProperties | undefined = popoverAnchor
    ? popoverAnchor.align === 'end'
      ? {
          position: 'fixed',
          top: popoverAnchor.top,
          left: Math.max(8, popoverAnchor.right),
          transform: 'translateX(-100%)',
          zIndex: 9999,
        }
      : {
          position: 'fixed',
          top: popoverAnchor.top,
          left: popoverAnchor.left,
          transform: 'translateX(-50%)',
          zIndex: 9999,
        }
    : undefined;

  return (
    <NodeToolbar
      nodeId={nodes.map((node) => node.id)}
      isVisible
      position={Position.Top}
      offset={12}
      className="canvas-action-surface selection-group-capsule nodrag nopan"
      role="toolbar"
      aria-label={chrome.actions}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div ref={toolbarRef} className="selection-group-capsule-inner">
        {/* Segment 1: Count pill badge */}
        <span className="selection-group-count">
          {isChinese ? `已选 ${nodes.length}` : `${nodes.length} selected`}
        </span>

        {/* Segment 2: High-frequency primary actions */}
        {!onRemoveMembers ? (
          <Button
            variant="ghost"
            className="selection-group-primary-btn"
            aria-label={resolvedGroupLabel}
            data-tip={isChinese ? '合并成组 ⌘G' : 'Group ⌘G'}
            onClick={() => {
              closeMenus();
              onGroup();
            }}
          >
            <Layers size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{resolvedGroupLabel}</span>
          </Button>
        ) : (
          <Button
            variant="ghost"
            className="selection-group-primary-btn"
            onClick={() => {
              closeMenus();
              onRemoveMembers();
            }}
          >
            <span>{chrome.removeFromGroup}</span>
          </Button>
        )}

        {onSendToAi ? (
          <Button
            variant="ghost"
            className="selection-group-primary-btn"
            aria-label={sendLabel}
            data-tip={isChinese ? '发给 AI 对话' : 'Send to AI chat'}
            onClick={() => {
              closeMenus();
              onSendToAi();
            }}
          >
            <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{sendLabel}</span>
          </Button>
        ) : null}

        {onAlign && nodes.length >= 2 ? (
          <Button
            variant="ghost"
            className={`selection-group-primary-btn${openMenu === 'align' ? ' is-active' : ''}`}
            aria-label={alignLabel}
            aria-expanded={openMenu === 'align'}
            data-tip={isChinese ? '排列与对齐' : 'Arrange & align'}
            onClick={(event) => toggleMenu('align', event.currentTarget, 'center')}
          >
            <LayoutGrid size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{alignLabel}</span>
          </Button>
        ) : null}

        {/* Segment 3: Compact icon utilities + More menu */}
        {(onDuplicate || onToggleLock || hasMoreItems) ? (
          <span className="selection-group-divider" aria-hidden="true" />
        ) : null}

        {onDuplicate ? (
          <Button
            variant="ghost"
            size="icon"
            className="selection-group-icon-btn"
            aria-label={duplicateTip}
            data-tip={duplicateTip}
            onClick={() => {
              closeMenus();
              onDuplicate();
            }}
          >
            <Copy size={14} strokeWidth={1.75} aria-hidden="true" />
          </Button>
        ) : null}

        {onToggleLock ? (
          <Button
            variant="ghost"
            size="icon"
            className={`selection-group-icon-btn${allLocked ? ' is-active' : ''}`}
            aria-label={lockTip}
            data-tip={lockTip}
            onClick={() => {
              closeMenus();
              onToggleLock();
            }}
          >
            {allLocked ? (
              <Lock size={14} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Unlock size={14} strokeWidth={1.75} aria-hidden="true" />
            )}
          </Button>
        ) : null}

        {hasMoreItems ? (
          <Button
            variant="ghost"
            size="icon"
            className={`selection-group-icon-btn${openMenu === 'more' ? ' is-active' : ''}`}
            aria-label={moreTip}
            aria-expanded={openMenu === 'more'}
            data-tip={moreTip}
            onClick={(event) => toggleMenu('more', event.currentTarget, 'end')}
          >
            <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
          </Button>
        ) : null}

        {/* Segment 4: Dismiss selection */}
        <span className="selection-group-divider" aria-hidden="true" />
        <Button
          variant="ghost"
          size="icon"
          className="selection-group-icon-btn selection-group-dismiss"
          aria-label={chrome.clear}
          data-tip={clearTip}
          onClick={() => {
            closeMenus();
            onClear();
          }}
        >
          <X size={14} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </div>

      {/* Body-portaled dropdown menus (z-index 9999, zero occlusion) */}
      {openMenu !== 'none' && portalStyle && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={portalRef}
              className="canvas-workbench canvas-workbench-portal loom-group-portal-layer nodrag nopan"
              data-loom-portal-layer="true"
              style={portalStyle}
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              {openMenu === 'align' && onAlign ? (
                <div
                  className="selection-align-popover loom-group-menu-popover is-portaled"
                  role="menu"
                  aria-label={alignLabel}
                >
                  {arrangeOptions.map((option) => (
                    <button
                      key={option.mode}
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        onAlign(option.mode);
                        closeMenus();
                      }}
                    >
                      {option.icon}
                      <span>{option.label}</span>
                    </button>
                  ))}
                  <div className="selection-align-divider" role="separator" />
                  {alignOptions.map((option) => (
                    <button
                      key={option.mode}
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        onAlign(option.mode);
                        closeMenus();
                      }}
                    >
                      {option.icon}
                      <span>{option.label}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              {openMenu === 'more' ? (
                <div
                  className="selection-align-popover loom-group-menu-popover is-portaled"
                  role="menu"
                  aria-label={moreTip}
                >
                  {onSaveAsWorkflow && !onRemoveMembers ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        closeMenus();
                        onSaveAsWorkflow();
                      }}
                    >
                      <WorkflowDockIcon size={13} />
                      <span>{saveWorkflowLabel}</span>
                    </button>
                  ) : null}

                  {onMergeToTimeline ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        closeMenus();
                        onMergeToTimeline();
                      }}
                    >
                      <Film size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{chrome.mergeToTimeline}</span>
                    </button>
                  ) : null}

                  {onSaveAssets ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        closeMenus();
                        onSaveAssets();
                      }}
                    >
                      <BookmarkPlus size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{isChinese ? '批量存入资料库' : 'Save selected to library'}</span>
                    </button>
                  ) : null}

                  {onDownloadAll ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        closeMenus();
                        onDownloadAll();
                      }}
                    >
                      <Download size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{isChinese ? '批量下载' : 'Download selected'}</span>
                    </button>
                  ) : null}

                  {onDelete ? (
                    <>
                      <div className="selection-align-divider" role="separator" />
                      <button
                        type="button"
                        role="menuitem"
                        className="selection-align-option is-danger"
                        onClick={() => {
                          closeMenus();
                          onDelete();
                        }}
                      >
                        <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
                        <span>{isChinese ? '删除选中 (⌫)' : 'Delete selected (⌫)'}</span>
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </NodeToolbar>
  );
}
