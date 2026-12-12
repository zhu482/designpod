'use client';
import { defaultVisualModel, isVisualModelEnabled } from './visual-model-routing';
import { useCanvasImageModels } from '../platform/media-catalog';
import { ign } from '../locales/image-group-node';

import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { notifyCanvasToast } from '../platform/canvas-toast';
import { CanvasGroupFrame } from './CanvasGroupFrame';
import { Button, formatCleanModelLabel } from '@designpod/canvas-components';
import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import { getImageDisplaySize, type ContinueGenerateParams, type WorkbenchImage } from './ImageAssetNode';
import { setImageGroupHot, scheduleClearImageGroupHot, subscribeImageGroupHot, getImageGroupHot } from './imageGroupHot';
import { CanvasSelectionItem } from './CanvasSelectionItem';
import { CompositionSafeTextarea } from './CompositionSafeField';
import { CanvasPreviewImage } from './CanvasPreviewImage';
import type { OrganizationGroupColor } from './canvas-organization-groups';
import {
  CanvasGroupCollapsedCard,
  CanvasGroupHeaderBar,
  type GroupArrangeMode,
} from './CanvasGroupChrome';

export type ImageGroup = {
  name?: string;
  id: string;
  memberIds: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  visualInstanceId?: string;
  /** New user groups preserve their layout; legacy auto-layout groups remain compatible. */
  layoutMode?: 'free';
  color?: OrganizationGroupColor;
  collapsed?: boolean;
};

export type ImageGroupData = {
  onRename?: (groupId: string, name: string) => void;
  group: ImageGroup;
  members: WorkbenchImage[];
  memberCount: number;
  onGenerate: (groupId: string, params: ContinueGenerateParams) => string | void;
  onUngroup: (groupId: string) => string | void;
  /** 复制整组：组 + 组内每张图都建副本。 */
  onDuplicate: (groupId: string) => void;
  /** 删除整组，连组内图片一起（区别于「解散」——那个只拆框、留图）。 */
  onRemove: (groupId: string) => void;
  onSetColor?: (groupId: string, color: OrganizationGroupColor) => void;
  onToggleCollapse?: (groupId: string) => void;
  onArrangeMembers?: (groupId: string, mode: GroupArrangeMode) => void;
  onResizeEnd?: (
    groupId: string,
    bounds: { x: number; y: number; width: number; height: number },
  ) => void;
  onSendToAi?: (groupId: string) => void;
  onSaveAllAssets?: (groupId: string) => void;
  onDownloadAll?: (groupId: string) => void;
};

/** 虚线框到组内图片的四向留白 */
export const GROUP_PAD = 16;
export const GROUP_GAP = 16;

function useImageGroupHot(groupId: string) {
  const [hot, setHot] = React.useState(getImageGroupHot() === groupId);
  React.useEffect(() => {
    return subscribeImageGroupHot((id) => setHot(id === groupId));
  }, [groupId]);
  return hot;
}

export function layoutGroupMembers(members: WorkbenchImage[]) {
  const sizes = members.map((item) => getImageDisplaySize(item.naturalWidth, item.naturalHeight));
  const maxH = Math.max(120, ...sizes.map((item) => item.height));
  let cursorX = GROUP_PAD;
  // 顶对齐，避免矮图垂直居中导致「顶部空隙看起来更宽」
  const placements = members.map((member, index) => {
    const size = sizes[index] ?? getImageDisplaySize(member.naturalWidth, member.naturalHeight);
    const placement = {
      id: member.id,
      x: cursorX,
      y: GROUP_PAD,
      width: size.width,
      height: size.height,
    };
    cursorX += size.width + GROUP_GAP;
    return placement;
  });
  const width = Math.max(220, cursorX - GROUP_GAP + GROUP_PAD);
  const height = GROUP_PAD * 2 + maxH;
  return { placements, width, height };
}

export const ImageGroupNode = React.memo(function ImageGroupNode({ data, selected }: NodeProps<Node<ImageGroupData>>) {
  const {
    group,
    members,
    memberCount,
    onGenerate,
    onUngroup,
    onDuplicate,
    onRemove,
    onSetColor,
    onToggleCollapse,
    onArrangeMembers,
    onResizeEnd,
    onSendToAi,
    onSaveAllAssets,
    onDownloadAll,
  } = data;
  const sharedHot = useImageGroupHot(group.id);
  const [genOpen, setGenOpen] = React.useState(false);
  const [genAnchor, setGenAnchor] = React.useState<{ top: number; left: number } | null>(null);
  const [genModels, setGenModels] = React.useState<string[]>([defaultVisualModel()]);
  const modelOptions = useCanvasImageModels();
  React.useEffect(() => {
    const enabledIds = modelOptions
      .filter(({ value }) => isVisualModelEnabled(value))
      .map(({ value }) => value);
    if (enabledIds.length === 0) return;
    setGenModels((prev) => {
      const valid = prev.filter((id) => enabledIds.includes(id));
      if (valid.length > 0) return valid.length === prev.length ? prev : valid;
      const fallback = defaultVisualModel();
      return [enabledIds.includes(fallback) ? fallback : enabledIds[0]!];
    });
  }, [modelOptions]);
  const [genCount, setGenCount] = React.useState(1);
  const [genRatios, setGenRatios] = React.useState<string[]>([members[0]?.ratio || '9:16']);
  const [genResolution, setGenResolution] = React.useState('2K');
  const [genPrompt, setGenPrompt] = React.useState('');

  const collapsed = Boolean(group.collapsed);
  const currentColor: OrganizationGroupColor = group.color ?? 'neutral';
  const groupTitle = group.name || ign().defaultName;

  React.useEffect(() => {
    if (!selected || collapsed) {
      setGenOpen(false);
      setGenAnchor(null);
    }
  }, [selected, collapsed]);

  function markHot() {
    setImageGroupHot(group.id);
  }

  function scheduleCold() {
    scheduleClearImageGroupHot();
  }

  const open = selected || sharedHot;
  const estimate = Math.max(1, genModels.length) * genCount * Math.max(1, genRatios.length);

  function toggleValue(value: string, values: string[], setValues: React.Dispatch<React.SetStateAction<string[]>>) {
    setValues(values.includes(value) ? (values.length > 1 ? values.filter((item) => item !== value) : values) : [...values, value]);
  }

  function submitGenerate() {
    if (!memberCount) return;
    const error = onGenerate(group.id, {
      models: genModels,
      count: genCount,
      ratios: genRatios,
      resolution: genResolution,
      prompt: genPrompt.trim(),
    });
    if (error) {
      notifyCanvasToast(error, 'error');
      return;
    }
    setGenOpen(false);
    setGenAnchor(null);
    setGenPrompt('');
  }

  return (
    <CanvasGroupFrame
      selected={selected}
      color={currentColor}
      collapsed={collapsed}
      className={`image-group-drag-handle ${open ? 'is-hot' : ''}`}
      onPointerEnter={markHot}
      onPointerLeave={scheduleCold}
    >
      {!collapsed && onResizeEnd ? (
        <NodeResizer
          isVisible={Boolean(selected)}
          minWidth={220}
          minHeight={140}
          lineClassName="loom-group-resizer-line"
          handleClassName="loom-group-resizer-handle"
          onResizeEnd={(_event, params) => {
            onResizeEnd(group.id, {
              x: Math.round(params.x),
              y: Math.round(params.y),
              width: Math.round(params.width),
              height: Math.round(params.height),
            });
          }}
        />
      ) : null}

      <Handle type="target" position={Position.Left} className="node-handle" />
      <Handle type="source" position={Position.Right} className="node-handle" />

      {collapsed ? (
        <CanvasGroupCollapsedCard
          name={groupTitle}
          countText={ign().countSuffix(memberCount)}
          color={currentColor}
          dragHandleClassName="image-group-drag-handle node-drag-surface"
          onExpand={onToggleCollapse ? () => onToggleCollapse(group.id) : undefined}
        />
      ) : (
        <CanvasGroupHeaderBar
          name={groupTitle}
          count={memberCount}
          color={currentColor}
          selected={Boolean(selected)}
          dragHandleClassName="image-group-drag-handle node-drag-surface"
          onRename={data.onRename ? (nextName) => data.onRename?.(group.id, nextName) : undefined}
          onSetColor={onSetColor ? (nextColor) => onSetColor(group.id, nextColor) : undefined}
          onArrangeMembers={onArrangeMembers ? (mode) => onArrangeMembers(group.id, mode) : undefined}
          onToggleGenerate={(anchorRect) => {
            setGenOpen((value) => {
              const next = !value;
              if (next && anchorRect && typeof window !== 'undefined') {
                const panelW = 320;
                const clampedLeft = Math.max(
                  12,
                  Math.min(window.innerWidth - panelW - 12, anchorRect.left - panelW / 2 + anchorRect.width / 2),
                );
                const clampedTop = Math.max(56, Math.min(window.innerHeight - 420, anchorRect.bottom + 10));
                setGenAnchor({ top: clampedTop, left: clampedLeft });
              } else if (!next) {
                setGenAnchor(null);
              }
              return next;
            });
          }}
          generateActive={genOpen}
          generateLabel={ign().generate}
          onSendToAi={onSendToAi ? () => onSendToAi(group.id) : undefined}
          onSaveAllAssets={onSaveAllAssets ? () => onSaveAllAssets(group.id) : undefined}
          onDownloadAll={onDownloadAll ? () => onDownloadAll(group.id) : undefined}
          onToggleCollapse={onToggleCollapse ? () => onToggleCollapse(group.id) : undefined}
          onUngroup={() => onUngroup(group.id)}
          onDuplicate={() => onDuplicate(group.id)}
          onRemove={() => onRemove(group.id)}
          duplicateLabel={ign().duplicate}
          removeLabel={ign().remove}
        />
      )}

      {!collapsed && genOpen && genAnchor && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="canvas-workbench canvas-workbench-portal loom-group-portal-layer nodrag nopan"
              data-loom-portal-layer="true"
              style={{ position: 'fixed', top: genAnchor.top, left: genAnchor.left, zIndex: 9999 }}
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="image-continue-panel image-group-continue-panel">
                <div className="image-continue-head">
                  <strong>{ign().genTitle}</strong>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={ign().close}
                    onClick={() => {
                      setGenOpen(false);
                      setGenAnchor(null);
                    }}
                  >
                    <X size={15} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>
                <div className="icp-field">
                  <span className="icp-label">{ign().model}</span>
                  <div className="icp-chip-row">
                    {modelOptions.filter(({ value }) => isVisualModelEnabled(value)).map(({ value, label }) => (
                      <CanvasSelectionItem
                        key={value}
                        selected={genModels.includes(value)}
                        className="icp-chip icp-chip-grow"
                        onClick={() => toggleValue(value, genModels, setGenModels)}
                      >
                        {formatCleanModelLabel(label)}
                      </CanvasSelectionItem>
                    ))}
                  </div>
                </div>
                <div className="icp-field">
                  <span className="icp-label">{ign().ratio}</span>
                  <div className="icp-chip-row icp-ratio-row">
                    {['1:1', '3:4', '4:3', '9:16', '16:9'].map((ratio) => (
                      <CanvasSelectionItem
                        key={ratio}
                        selected={genRatios.includes(ratio)}
                        className="icp-chip icp-chip-grow"
                        onClick={() => toggleValue(ratio, genRatios, setGenRatios)}
                      >
                        {ratio}
                      </CanvasSelectionItem>
                    ))}
                  </div>
                </div>
                <div className="icp-options-row">
                  <div className="icp-field">
                    <span className="icp-label">{ign().count}</span>
                    <div className="icp-stepper">
                      <Button variant="ghost" size="icon" disabled={genCount <= 1} onClick={() => setGenCount((count) => Math.max(1, count - 1))}>−</Button>
                      <strong>{genCount}</strong>
                      <Button variant="ghost" size="icon" disabled={genCount >= 4} onClick={() => setGenCount((count) => Math.min(4, count + 1))}>+</Button>
                    </div>
                  </div>
                  <div className="icp-field icp-field-grow">
                    <span className="icp-label">{ign().resolution}</span>
                    <div className="icp-chip-row">
                      {['2K', '4K'].map((resolution) => (
                        <CanvasSelectionItem
                          key={resolution}
                          selected={genResolution === resolution}
                          className="icp-chip icp-chip-grow"
                          onClick={() => setGenResolution(resolution)}
                        >
                          {resolution}
                        </CanvasSelectionItem>
                      ))}
                    </div>
                  </div>
                </div>
                <span className="icp-estimate">{ign().estimate(estimate, memberCount)}</span>
                <div className="icp-field">
                  <span className="icp-label">{ign().references}</span>
                  <div className="icp-ref icp-ref-group">
                    {members.map((member) => (
                      <div className="icp-ref-thumb" key={member.id}>
                        <CanvasPreviewImage src={member.src} previewSize={96} alt="" draggable={false} />
                      </div>
                    ))}
                  </div>
                </div>
                <CompositionSafeTextarea
                  className="icp-brief"
                  value={genPrompt}
                  onValueChange={setGenPrompt}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                      event.preventDefault();
                      submitGenerate();
                    }
                  }}
                  placeholder={ign().placeholder}
                />
                <Button variant="primary" disabled={!memberCount} className="icp-submit" onClick={submitGenerate}>
                  {ign().submit}
                </Button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </CanvasGroupFrame>
  );
});

export function buildImageGroupNode(args: {
  group: ImageGroup;
  members: WorkbenchImage[];
  callbacks: Omit<ImageGroupData, 'group' | 'members' | 'memberCount'>;
}): Node<ImageGroupData> {
  return {
    id: args.group.id,
    type: 'imageGroup',
    position: { x: args.group.x, y: args.group.y },
    style: args.group.collapsed
      ? { width: Math.max(248, Math.min(340, args.group.width)), height: 48 }
      : { width: args.group.width, height: args.group.height },
    dragHandle: '.image-group-drag-handle',
    data: {
      group: args.group,
      members: args.members,
      memberCount: args.group.memberIds.length,
      ...args.callbacks,
    },
  };
}
