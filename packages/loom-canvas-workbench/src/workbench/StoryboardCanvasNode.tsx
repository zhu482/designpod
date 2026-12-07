'use client';
import { CanvasFailedState } from './CanvasFailedState';
import { useCanvasLocale } from '../platform/canvas-locale';
import { storyboardNodeCopy } from '../locales/storyboard-node';
import {
  STORYBOARD_SHOT_SIZES,
  STORYBOARD_CAMERA_MOVEMENTS,
  SHOT_SIZE_EXTREME_WIDE,
  SHOT_SIZE_WIDE,
  SHOT_SIZE_CLOSE,
  SHOT_SIZE_MEDIUM,
  CAMERA_MOVEMENT_PUSH,
} from '../locales/storyboard-enums';

import React from 'react';
import { FileText, Link2, Palette } from 'lucide-react';
import { createPortal } from 'react-dom';
import { CanvasSegmentedControl } from './CanvasSegmentedControl';
import { storyboardTableViewportHeight } from './storyboard-table-layout';
import { projectFileUrl } from '../platform/api-base';
import { CanvasPreviewImage } from './CanvasPreviewImage';
import { useCanvasRenderDetail } from './CanvasRenderPolicy';
import { AssetPopover, StoryboardShotAssets } from './StoryboardAssetsControl';
import { storyboardFrame, storyboardShotImages, selectedStoryboardShotImage } from './storyboard-shot-images';
import { ImageReferenceResourcePicker } from './ImageReferenceResourcePicker';
import { relatedStoryboardShots } from './storyboard-relations';
import { resolveStoryboardAsset, type StoryboardAssetLibrary, type StoryboardShotVideoState } from './storyboard-assets';
import { Button, RichInlineImageChip, RichInlinePillChip, RichInlineSurface, Select } from '@loom/components';
import {
  requireCanvasMenuRenderer,
  useCanvasUiHost,
  useCanvasNodeOverlayPortalContainer,
} from '../platform/ui-host';
import { Icon } from '../ui/Icon';
import { reorderAttachmentPaths, type CanvasLinkedAttachment } from './canvas-linked-attachments';
import { openCanvasProjectAssets } from './CanvasComposerChrome';
import { CanvasCardComposer } from './CanvasCardComposer';
import { CanvasNodeStarter } from './CanvasNodeStarter';
import { cr } from '../locales/canvas-remainder';
import {
  useInlineAttachmentEditor,
  type InlineCanvasAttachmentItem,
} from './useInlineCanvasTokens';
import { CompositionSafeInput, CompositionSafeTextarea } from './CompositionSafeField';
import { VideoCameraMoveControl } from './VideoCameraMoveControl';
import {
  DEFAULT_VIDEO_CAMERA_MOVE,
  videoCameraMoveSummary,
  type VideoCameraMove,
  type VideoCameraMoveId,
  type VideoCameraShot,
} from './video-camera-move';
import {
  createStoryboardShot,
  buildStoryboardShotPrompt,
  duplicateStoryboardShot,
  reorderStoryboardShot,
  removeStoryboardShot,
  storyboardDuration,
  type StoryboardCameraMovement,
  type StoryboardGenerationType,
  type StoryboardPlan,
  type StoryboardShot,
  type StoryboardShotSize,
} from './storyboard-card';

function useStoryboardCopy() {
  return storyboardNodeCopy(useCanvasLocale());
}

const SHOT_SIZES = STORYBOARD_SHOT_SIZES;

const STORYBOARD_TO_VIDEO_MOVE: Partial<Record<StoryboardCameraMovement, VideoCameraMoveId>> = {
  推进: 'push_in',
  拉远: 'pull_out',
  横移: 'track_right',
  跟拍: 'track_right',
  环绕: 'orbit_right',
};

function storyboardShotToVideoCameraMove(shot: StoryboardShot): VideoCameraMove | undefined {
  if (shot.cameraMove) return shot.cameraMove;
  const move = STORYBOARD_TO_VIDEO_MOVE[shot.cameraMovement];
  if (!move) return undefined;
  const videoShot: VideoCameraShot = shot.shotSize === SHOT_SIZE_EXTREME_WIDE || shot.shotSize === SHOT_SIZE_WIDE
    ? 'wide'
    : shot.shotSize === SHOT_SIZE_MEDIUM
      ? 'medium'
      : 'close';
  return { ...DEFAULT_VIDEO_CAMERA_MOVE, move, shot: videoShot };
}

function videoMoveToStoryboardMovement(move: VideoCameraMoveId): StoryboardCameraMovement {
  if (move === 'push_in' || move === 'zoom_in') return CAMERA_MOVEMENT_PUSH;
  if (move === 'pull_out' || move === 'zoom_out' || move === 'dolly_zoom') return STORYBOARD_CAMERA_MOVEMENTS[2];
  if (move === 'orbit_left' || move === 'orbit_right') return STORYBOARD_CAMERA_MOVEMENTS[5];
  if (move === 'crane_up' || move === 'crane_down') return STORYBOARD_CAMERA_MOVEMENTS[4];
  return STORYBOARD_CAMERA_MOVEMENTS[3];
}

function videoShotToStoryboardShotSize(shot: VideoCameraShot): StoryboardShotSize {
  if (shot === 'wide') return SHOT_SIZE_EXTREME_WIDE;
  if (shot === 'close') return SHOT_SIZE_CLOSE;
  return SHOT_SIZE_MEDIUM;
}

export type StoryboardEntryMode = 'generate' | 'edit';
type StoryboardViewMode = 'board' | 'list';

export function StoryboardEntryBody({
  onChooseEdit,
  onChooseGenerate,
}: {
  onChooseEdit: () => void;
  onChooseGenerate: () => void;
}) {
  const isZh = useCanvasLocale() === 'zh-CN';
  const sb = useStoryboardCopy();
  return (
    <CanvasNodeStarter
      icon="storyboard"
      title={isZh ? '空白镜头脚本' : 'Blank storyboard'}
      subtitle={isZh ? '双击自由编写，或在下方输入生成' : 'Double-click to write, or generate below'}
      actionsLabel={isZh ? '快捷指令' : 'Quick actions'}
      onHeaderDoubleClick={event => {
        event.stopPropagation();
        onChooseEdit();
      }}
      actions={<>
        <Button type="button" variant="ghost" onClick={event => { event.stopPropagation(); onChooseGenerate(); }}><Icon name="sparkle" size={16} /><span>{sb.type.fromText}</span></Button>
        <Button type="button" variant="ghost" onClick={event => { event.stopPropagation(); onChooseEdit(); }}><Icon name="edit" size={16} /><span>{sb.type.freeEdit}</span></Button>
      </>}
    />
  );
}

export function StoryboardGenerationComposer({
  generationType,
  generation,
  linkedAttachments,
  versions,
  onGenerationTypeChange,
  onGenerate,
  onPromptChange,
  onRemoveReference: _onRemoveReference,
  onRemoveLocalAttachment,
  onReorderReferences,
  ownerId,
  prompt,
}: {
  generationType: StoryboardGenerationType;
  generation?: { status: 'running' | 'succeeded' | 'failed' | 'canceled'; error?: string };
  linkedAttachments: readonly CanvasLinkedAttachment[];
  versions?: React.ReactNode;
  onGenerationTypeChange: (value: StoryboardGenerationType) => void;
  onGenerate: () => void;
  onPromptChange: (value: string) => void;
  onRemoveReference?: (targetId: string, sourceId: string) => void;
  onRemoveLocalAttachment?: (path: string) => void;
  onReorderReferences?: (nextOrder: string[]) => void;
  ownerId: string;
  prompt: string;
}) {
  const sb = useStoryboardCopy();
  const [expanded, setExpanded] = React.useState(false);
  const [typeMenuOpen, setTypeMenuOpen] = React.useState(false);
  const [draggingAttachmentPath, setDraggingAttachmentPath] = React.useState<string | null>(null);
  const [dropAttachmentPath, setDropAttachmentPath] = React.useState<string | null>(null);
  const uiHost = useCanvasUiHost();
  const renderMenu = requireCanvasMenuRenderer(uiHost);
  const linkedSources = React.useMemo(
    () => linkedAttachments.filter(attachment => !attachment.validationError),
    [linkedAttachments],
  );
  const running = generation?.status === 'running';
  const canGenerate = !running && Boolean(linkedSources.length || prompt.trim());

  const sourceByTokenId = React.useMemo(() => {
    const map = new Map<string, CanvasLinkedAttachment>();
    for (const source of linkedSources) {
      map.set(`att:${source.sourceNodeId ? 'link' : 'local'}:${source.path}`, source);
    }
    return map;
  }, [linkedSources]);

  const inlineItems = React.useMemo<InlineCanvasAttachmentItem[]>(
    () => linkedSources.map(source => ({
      id: `att:${source.sourceNodeId ? 'link' : 'local'}:${source.path}`,
      kind: source.mimeType.startsWith('image/') ? 'image' : 'pill',
      locked: Boolean(source.sourceNodeId),
    })),
    [linkedSources],
  );

  const handleRemoveInlineItem = React.useCallback((tokenId: string) => {
    const target = sourceByTokenId.get(tokenId);
    if (!target || target.sourceNodeId) return;
    onRemoveLocalAttachment?.(target.path);
  }, [onRemoveLocalAttachment, sourceByTokenId]);

  const isZh = useCanvasLocale() === 'zh-CN';
  const storyboardInlineEditor = useInlineAttachmentEditor({
    ownerKey: ownerId,
    externalText: prompt,
    items: inlineItems,
    onTextChange: onPromptChange,
    onRemoveItem: handleRemoveInlineItem,
    indexPrefix: isZh ? '图' : 'Image',
  });

  const inlineImageOrder = React.useMemo(() => {
    const order = new Map<string, number>();
    let n = 0;
    for (const tok of storyboardInlineEditor.tokens) {
      if (tok.kind === 'image') {
        n += 1;
        order.set(tok.id, n);
      }
    }
    return order;
  }, [storyboardInlineEditor.tokens]);

  const handleSwapAttachments = React.useCallback((fromPath: string, toPath: string) => {
    if (fromPath === toPath) return;
    const fromSource = linkedSources.find(entry => entry.path === fromPath);
    const toSource = linkedSources.find(entry => entry.path === toPath);
    if (fromSource && toSource) {
      storyboardInlineEditor.swapTokenIds(
        `att:${fromSource.sourceNodeId ? 'link' : 'local'}:${fromSource.path}`,
        `att:${toSource.sourceNodeId ? 'link' : 'local'}:${toSource.path}`,
      );
    }
    const nextOrder = reorderAttachmentPaths(
      linkedSources.map(entry => entry.path),
      fromPath,
      toPath,
    );
    onReorderReferences?.(nextOrder);
  }, [linkedSources, onReorderReferences, storyboardInlineEditor]);

  return (
    <CanvasCardComposer
      ownerId={ownerId}
      variant="web"
      expanded={expanded}
      onToggleExpand={() => setExpanded(current => !current)}
      className="basic-output-composer storyboard-output-composer"
      ariaLabel={sb.panel.scriptPanel}
      dataActionUiId="storyboard-generation-composer"
      onSubmit={event => {
        event.preventDefault();
        if (canGenerate) onGenerate();
      }}
      topSlot={versions}
      editor={
        <RichInlineSurface
          editorRef={storyboardInlineEditor.editorRef}
          value={storyboardInlineEditor.richValue}
          tokens={storyboardInlineEditor.tokens}
          maxLength={7500}
          disabled={running}
          className="loom-card-composer-editor"
          ariaLabel={sb.panel.extraInfo}
          placeholder={sb.panel.extraPlaceholder}
          onChange={storyboardInlineEditor.handleEditorChange}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              if (canGenerate) onGenerate();
            }
          }}
          renderToken={(token, { focusCaret }) => {
            const source = sourceByTokenId.get(token.id);
            if (!source) return null;
            const isLinkedEdge = Boolean(source.sourceNodeId);
            const canRemove = !running && !isLinkedEdge;
            if (source.mimeType.startsWith('image/')) {
              const idx = inlineImageOrder.get(token.id);
              const draggable = linkedSources.length > 1 && !running;
              const chipTitle = [
                source.name,
                isLinkedEdge ? cr().linkedChipLockedHint : '',
                draggable ? cr().dragToReorderInput : '',
              ].filter(Boolean).join(' · ');
              return (
                <RichInlineImageChip
                  src={projectFileUrl(source.path)}
                  alt={source.name}
                  badge={idx ? (isZh ? `图${idx}` : `Image${idx}`) : undefined}
                  title={chipTitle}
                  draggable={draggable}
                  dropTarget={dropAttachmentPath === source.path && draggingAttachmentPath !== source.path}
                  onDragStart={() => setDraggingAttachmentPath(source.path)}
                  onDragOver={event => {
                    if (!draggingAttachmentPath || draggingAttachmentPath === source.path) return;
                    event.preventDefault();
                    setDropAttachmentPath(source.path);
                  }}
                  onDragLeave={() => {
                    if (dropAttachmentPath === source.path) setDropAttachmentPath(null);
                  }}
                  onDrop={event => {
                    event.preventDefault();
                    if (draggingAttachmentPath && draggingAttachmentPath !== source.path) {
                      handleSwapAttachments(draggingAttachmentPath, source.path);
                    }
                    setDraggingAttachmentPath(null);
                    setDropAttachmentPath(null);
                  }}
                  onDragEnd={() => {
                    setDraggingAttachmentPath(null);
                    setDropAttachmentPath(null);
                  }}
                  onFocusEdge={side => focusCaret(side === 'before' ? token.start : token.end)}
                  onRemove={canRemove ? () => storyboardInlineEditor.removeItemById(token.id) : undefined}
                  removeLabel={source.name}
                />
              );
            }
            const isDesignSystem = /-DESIGN\.md$/i.test(source.path);
            return (
              <RichInlinePillChip
                label={source.name}
                icon={isDesignSystem ? <Palette size={13} strokeWidth={1.75} /> : isLinkedEdge ? <Link2 size={13} strokeWidth={1.75} /> : <FileText size={13} strokeWidth={1.75} />}
                title={isLinkedEdge ? `${source.name} · ${cr().linkedChipLockedHint}` : source.name}
                onFocusEdge={side => focusCaret(side === 'before' ? token.start : token.end)}
                onRemove={canRemove ? () => storyboardInlineEditor.removeItemById(token.id) : undefined}
                removeLabel={source.name}
              />
            );
          }}
        />
      }
      showAddButton
      addLabel={sb.panel.addReference}
      addDisabled={running}
      onAddPointerDown={() => storyboardInlineEditor.captureSelection()}
      onAdd={() => {
        if (uiHost?.selectTextReference) {
          uiHost.selectTextReference(ownerId);
        } else {
          openCanvasProjectAssets();
        }
      }}
      toolbarLeft={
        <div className="basic-output-options">
          {renderMenu({
            open: typeMenuOpen,
            onOpenChange: setTypeMenuOpen,
            contentClassName: 'basic-output-option-menu storyboard-type-menu',
            ariaLabel: sb.panel.pickType,
            label: sb.panel.type,
            side: 'top',
            align: 'start',
            selectedValue: generationType,
            onSelectedValueChange: value => onGenerationTypeChange(value as StoryboardGenerationType),
            trigger: (
              <Button
                type="button"
                variant="ghost"
                className="minimax-image-chip basic-output-option-chip storyboard-type-trigger nodrag nopan"
                aria-label={sb.panel.pickTypeAria(generationType === 'short-drama' ? sb.type.shortDrama : sb.type.general)}
                aria-expanded={typeMenuOpen}
              >
                <Icon name="tag" />
                <span>{generationType === 'short-drama' ? sb.type.shortDrama : sb.type.general}</span>
              </Button>
            ),
            items: [
              { id: 'general', value: 'general', content: <><Icon name="storyboard" /><span>{sb.type.general}</span></> },
              { id: 'short-drama', value: 'short-drama', content: <><Icon name="video" /><span>{sb.type.shortDrama}</span></> },
            ],
          })}
        </div>
      }
      charCount={storyboardInlineEditor.visibleCharCount}
      maxLength={7500}
      submitDisabled={!canGenerate}
      submitBusy={running}
      submitLabel={running ? sb.panel.generatingScript : sb.panel.generateScript}
      submitButtonClassName="minimax-image-submit basic-output-submit"
    />
  );
}

function patchShot(plan: StoryboardPlan, shotId: string, patch: Partial<StoryboardShot>): StoryboardPlan {
  return { ...plan, shots: plan.shots.map(shot => shot.id === shotId ? { ...shot, ...patch } : shot) };
}

function clampDuration(sec: number): number {
  return Math.min(30, Math.max(1, Math.round(sec)));
}

function StoryboardDurationStepper({
  index,
  value,
  onChange,
  compact = false,
}: {
  index: number;
  value: number;
  onChange: (nextSec: number) => void;
  compact?: boolean;
}) {
  const sb = useStoryboardCopy();
  return (
    <div
      className={`storyboard-duration-stepper nodrag nopan${compact ? ' is-compact' : ''}`}
      role="group"
      aria-label={sb.shotUi.durationAria(index + 1)}
      onPointerDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
    >
      <button
        type="button"
        className="storyboard-duration-step-btn"
        aria-label={`${sb.shotUi.durationAria(index + 1)} -1`}
        disabled={value <= 1}
        onClick={() => onChange(clampDuration(value - 1))}
      >
        −
      </button>
      <span className="storyboard-duration-step-val">{value}s</span>
      <button
        type="button"
        className="storyboard-duration-step-btn"
        aria-label={`${sb.shotUi.durationAria(index + 1)} +1`}
        disabled={value >= 30}
        onClick={() => onChange(clampDuration(value + 1))}
      >
        +
      </button>
    </div>
  );
}

function StoryboardCameraMoveField({
  index,
  onChange,
  plan,
  shot,
  className = '',
}: {
  index: number;
  onChange: (plan: StoryboardPlan) => void;
  plan: StoryboardPlan;
  shot: StoryboardShot;
  className?: string;
}) {
  const sb = useStoryboardCopy();
  const portalContainer = useCanvasNodeOverlayPortalContainer();
  const value = storyboardShotToVideoCameraMove(shot);
  const displaySummary = value ? videoCameraMoveSummary(value) : shot.cameraMovement;

  return (
    <VideoCameraMoveControl
      value={value}
      ariaLabel={sb.shotUi.cameraSettingsAria(index + 1)}
      footerHint={sb.shotUi.applyCameraHint}
      portalContainer={portalContainer}
      renderTrigger={({ open }) => (
        <Button
          type="button"
          variant="ghost"
          className={`storyboard-camera-trigger nodrag nopan ${className}`.trim()}
          aria-label={sb.shotUi.editCameraAria(index + 1, displaySummary)}
          aria-expanded={open}
        >
          <span className="storyboard-camera-trigger__label">{displaySummary}</span>
          <Icon name="arrow-down" size={11} />
        </Button>
      )}
      onChange={cameraMove => onChange(patchShot(plan, shot.id, {
        cameraMove,
        cameraMovement: videoMoveToStoryboardMovement(cameraMove.move),
        shotSize: videoShotToStoryboardShotSize(cameraMove.shot),
      }))}
    />
  );
}

function StoryboardShotVideoButton({
  shot,
  library,
  videoState,
  compact = false,
  hideWhenUnavailable = false,
}: {
  shot: StoryboardShot;
  library?: StoryboardAssetLibrary;
  videoState?: StoryboardShotVideoState;
  compact?: boolean;
  hideWhenUnavailable?: boolean;
}) {
  const sb = useStoryboardCopy();
  if (!library?.onCreateShotVideo) return null;

  const hasFirstImage = Boolean(selectedStoryboardShotImage(shot, library.images));
  const missingTail = Boolean(shot.tailFrame && !selectedStoryboardShotImage(shot.tailFrame, library.images));
  const disabled = !hasFirstImage || missingTail;

  if (videoState?.status === 'running') {
    return (
      <Button
        type="button"
        variant="ghost"
        className={`storyboard-shot-video-btn is-running nodrag nopan${compact ? ' is-compact' : ''}`}
        onClick={event => { event.stopPropagation(); library.onFocusShotVideo?.(shot.id); }}
      >
        <span className="basic-output-spinner" aria-hidden="true" />
        <span>{sb.labels.videoRunning}</span>
      </Button>
    );
  }

  if (videoState?.status === 'failed') {
    return (
      <Button
        type="button"
        variant="ghost"
        className={`storyboard-shot-video-btn is-failed nodrag nopan${compact ? ' is-compact' : ''}`}
        title={videoState.error || sb.labels.videoRetry}
        disabled={disabled}
        onClick={event => { event.stopPropagation(); library.onCreateShotVideo?.(shot.id); }}
      >
        <Icon name="refresh" size={12} />
        <span>{sb.labels.videoRetry}</span>
      </Button>
    );
  }

  if (hideWhenUnavailable && disabled) return null;

  return (
    <Button
      type="button"
      variant="primary"
      className={`storyboard-shot-video-btn is-primary nodrag nopan${compact ? ' is-compact' : ''}`}
      disabled={disabled}
      onClick={event => { event.stopPropagation(); library.onCreateShotVideo?.(shot.id); }}
    >
      <Icon name="video" size={13} />
      <span>{shot.tailFrame ? sb.labels.firstLastComposite : (compact ? sb.labels.videoAction : sb.labels.imageToVideo)}</span>
    </Button>
  );
}

function StoryboardShotMoreMenu({
  index,
  plan,
  shot,
  onChange,
  onOpenInspector,
}: {
  index: number;
  plan: StoryboardPlan;
  shot: StoryboardShot;
  onChange: (plan: StoryboardPlan) => void;
  onOpenInspector: () => void;
}) {
  const sb = useStoryboardCopy();
  const uiHost = useCanvasUiHost();
  const renderMenu = requireCanvasMenuRenderer(uiHost);
  const [open, setOpen] = React.useState(false);

  return renderMenu({
    open,
    onOpenChange: setOpen,
    contentClassName: 'storyboard-shot-menu',
    ariaLabel: sb.shotUi.shotActionsAria(index + 1),
    label: sb.shotUi.shotLabel(index + 1),
    side: 'bottom',
    align: 'end',
    trigger: (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="storyboard-shot-more nodrag nopan"
        aria-label={sb.shotUi.moreActionsAria(index + 1)}
        aria-expanded={open}
        title={sb.labels.moreActions}
        onPointerDown={event => event.stopPropagation()}
      >
        <Icon name="more" size={14} />
      </Button>
    ),
    items: [
      {
        id: 'inspect',
        content: <><Icon name="edit" size={14} /><span>{sb.labels.details}</span></>,
        onSelect: onOpenInspector,
      },
      {
        id: 'duplicate',
        content: <><Icon name="copy" size={14} /><span>{sb.actions.duplicateShot}</span></>,
        onSelect: () => onChange(duplicateStoryboardShot(plan, shot.id)),
      },
      { id: 'separator', kind: 'separator' },
      {
        id: 'delete',
        content: <><Icon name="trash" size={14} /><span>{sb.actions.deleteShot}</span></>,
        className: 'storyboard-shot-menu-destructive',
        disabled: plan.shots.length <= 1,
        onSelect: () => onChange(removeStoryboardShot(plan, shot.id)),
      },
    ],
  });
}

function StoryboardShotImage({
  shot: owner,
  frame = 'first',
  initialOpen = false,
  plan,
  index,
  library,
  onOpen,
  surface = 'thumb',
}: {
  shot: StoryboardShot;
  frame?: 'first' | 'last';
  initialOpen?: boolean;
  plan: StoryboardPlan;
  index: number;
  library?: StoryboardAssetLibrary;
  onOpen: () => void;
  surface?: 'card' | 'split' | 'thumb';
}) {
  const sb = useStoryboardCopy();
  const shot = {
    ...owner,
    imageNodeId: undefined,
    imageNodeHistoryIds: undefined,
    selectedImagePath: undefined,
    imageSources: undefined,
    imageAssetRevisions: undefined,
    ...storyboardFrame(owner, frame),
  };
  const [prompt, setPrompt] = React.useState<string>();
  const [count, setCount] = React.useState('1');
  const [ratioOverride, setImageRatio] = React.useState<StoryboardPlan['aspectRatio']>();
  const imageRatio = ratioOverride ?? storyboardFrame(owner, frame).imageRatio ?? plan.aspectRatio;
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState('');
  const [submitted, setSubmitted] = React.useState(false);
  const [picker, setPicker] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [hoveredVersionPath, setHoveredVersionPath] = React.useState<string>();
  const uploadRef = React.useRef<HTMLInputElement>(null);

  async function uploadFrame(files: readonly File[]) {
    if (!files.length) return false;
    if (files.length !== 1) { setError(sb.hints.pickOneImage); return false; }
    if (!files[0]!.type.startsWith('image/')) { setError(sb.hints.pickImageFile); return false; }
    setUploading(true); setError('');
    try {
      if (!library?.onUpload || !library.onUseShotImage) throw new Error(sb.hints.uploadUnsupported);
      const result = await library.onUpload(files[0]!);
      library.onUseShotImage(owner.id, result.path, frame);
      setPicker(false); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : sb.hints.uploadFailed); return false; }
    finally { setUploading(false); }
  }

  const text = prompt ?? (frame === 'last' ? sb.hints.lastFramePrompt : '') + buildStoryboardShotPrompt({ ...plan, aspectRatio: imageRatio }, shot);
  const images = storyboardShotImages(shot, library?.images || []);
  const ready: typeof images = [];
  for (const item of images) {
    if (item.path && item.status !== 'generating' && item.status !== 'failed' && !ready.some(existing => existing.path === item.path)) {
      ready.push(item);
    }
  }
  const image = selectedStoryboardShotImage(shot, library?.images || []);
  const activeVersionIdx = image?.path ? Math.max(0, ready.findIndex(item => item.path === image.path)) : 0;
  const previewPath = hoveredVersionPath || image?.path;
  const pending = images.some(image => image.status === 'generating');
  const failed = !image && images.some(image => image.status === 'failed');
  const stepVersion = (delta: -1 | 1, event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (ready.length < 2 || !library?.onSelectShotImage) return;
    const nextIdx = (activeVersionIdx + delta + ready.length) % ready.length;
    const target = ready[nextIdx];
    if (target?.path) library.onSelectShotImage(owner.id, target.path, frame);
  };
  const used = image?.sourceInstanceId ? shot.imageSources?.[image.sourceInstanceId]?.references : undefined;
  const currentRefs = [...(shot.characters || []), ...(shot.scene ? [shot.scene] : [])];
  const changed = library && shot.imageNodeId && (used
    ? used.length !== currentRefs.length || currentRefs.some(ref => {
      const current = resolveStoryboardAsset(ref, library.assets);
      const saved = used.find(item => item.assetId === ref.assetId);
      return !saved || saved.revision !== current?.asset.revision || saved.path !== current?.variant?.referencePath;
    })
    : currentRefs.some(ref => library.assets.find(a => a.id === ref.assetId)?.revision !== shot.imageAssetRevisions?.[ref.assetId]));

  const trigger = (
    <Button
      variant="ghost"
      className={`storyboard-shot-image storyboard-shot-image--${surface} nodrag nopan`}
      aria-label={sb.shotUi.genFrameAria(index + 1, frame === 'last')}
      title={sb.shotUi.frameSettings}
      onClick={library?.onGenerateShot ? undefined : onOpen}
    >
      {image?.path ? (
        <CanvasPreviewImage src={projectFileUrl(image.path)} previewSize={surface === 'thumb' ? 160 : 320} alt={sb.shotUi.shotFrameAria(index + 1)} draggable={false} />
      ) : (
        <div className="storyboard-shot-image-placeholder">
          <span className={`storyboard-shot-gen-cta${pending ? ' is-pending' : ''}${failed ? ' is-failed' : ''}`}>
            {pending ? <span className="basic-output-spinner" aria-hidden="true" /> : <Icon name="image" size={surface === 'card' ? 15 : 13} />}
            <span>{pending ? sb.labels.generating : failed ? sb.labels.retry : (surface === 'card' ? sb.labels.generateStoryboard : sb.labels.generateImage)}</span>
          </span>
        </div>
      )}
      {image?.path && pending && (
        <span className="storyboard-shot-pending-pill" role="status">
          <span className="basic-output-spinner" aria-hidden="true" />
          <span>{sb.labels.generating}</span>
        </span>
      )}
      {surface === 'thumb' && ready.length > 1 && <small className="storyboard-shot-version-pill">{ready.length} {sb.labels.versionShort}</small>}
      {changed && (
        <span className="storyboard-shot-changed-badge" title={sb.shotUi.settingsUpdatedKept} aria-label={sb.shotUi.settingsUpdated}>
          {sb.labels.assetChangedBadge}
        </span>
      )}
    </Button>
  );

  const inlineVersionSwitcher = (
    ready.length > 1 && library?.onSelectShotImage && surface === 'card' ? (
      <div
        className="storyboard-card-version-pill nodrag nopan"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}
      >
        <button type="button" aria-label={sb.actions.prevVersion} title={sb.actions.prevVersion} onClick={event => stepVersion(-1, event)}>‹</button>
        <span>{activeVersionIdx + 1}/{ready.length}</span>
        <button type="button" aria-label={sb.actions.nextVersion} title={sb.actions.nextVersion} onClick={event => stepVersion(1, event)}>›</button>
      </div>
    ) : null
  );

  const splitLabelBar = surface === 'split' ? (
    <div
      className={`storyboard-shot-card__split-label${ready.length > 1 ? ' has-versions' : ''} nodrag nopan`}
      onPointerDown={event => { if (ready.length > 1) event.stopPropagation(); }}
      onClick={event => { if (ready.length > 1) event.stopPropagation(); }}
    >
      <span>{frame === 'last' ? sb.labels.lastFrame : sb.labels.firstFrame}</span>
      {ready.length > 1 && library?.onSelectShotImage ? (
        <span className="storyboard-split-version-ctrl">
          <button type="button" aria-label={sb.actions.prevVersion} title={sb.actions.prevVersion} onClick={event => stepVersion(-1, event)}>‹</button>
          <em>{activeVersionIdx + 1}/{ready.length}</em>
          <button type="button" aria-label={sb.actions.nextVersion} title={sb.actions.nextVersion} onClick={event => stepVersion(1, event)}>›</button>
        </span>
      ) : null}
    </div>
  ) : null;

  if (!library?.onGenerateShot) {
    return <>
      {trigger}
      {inlineVersionSwitcher}
      {splitLabelBar}
    </>;
  }

  return (
    <>
      <AssetPopover
        initialOpen={initialOpen}
        label={sb.shotUi.frameTitle(String(index + 1).padStart(2, '0'), frame === 'last' ? 'last' : owner.tailFrame ? 'first' : 'storyboard')}
        trigger={trigger}
      >
        <form
          className={`storyboard-shot-settings nodrag nopan${previewPath ? ' has-preview' : ''}`}
          onSubmit={async event => {
            event.preventDefault();
            if (submitting || pending || !text.trim()) return;
            setSubmitting(true); setError(''); setSubmitted(false);
            try { await library.onGenerateShot!(shot.id, text, Number(count), frame, imageRatio); setSubmitted(true); }
            catch (cause) { setError(cause instanceof Error ? cause.message : sb.hints.genFailedRetry); }
            finally { setSubmitting(false); }
          }}
        >
          {previewPath && (
            <div className="storyboard-shot-popover-stage" onPointerLeave={() => setHoveredVersionPath(undefined)}>
              <div className="storyboard-shot-popover-preview">
                <img src={projectFileUrl(previewPath)} alt={sb.shotUi.shotFrameAria(index + 1)} draggable={false} />
                {pending && (
                  <span className="storyboard-shot-pending-pill is-stage" role="status">
                    <span className="basic-output-spinner" aria-hidden="true" />
                    <span>{sb.labels.generating}</span>
                  </span>
                )}
              </div>
              {ready.length > 1 && library.onSelectShotImage && (
                <div className="storyboard-shot-popover-versions" role="group" aria-label={sb.labels.versionShort}>
                  {ready.map((ver, idx) => (
                    <button
                      key={ver.path}
                      type="button"
                      className={ver.path === image?.path ? 'is-active' : ''}
                      aria-pressed={ver.path === image?.path}
                      onPointerEnter={() => setHoveredVersionPath(ver.path)}
                      onFocus={() => setHoveredVersionPath(ver.path)}
                      onBlur={() => setHoveredVersionPath(undefined)}
                      onClick={() => { setHoveredVersionPath(undefined); if (ver.path) library.onSelectShotImage?.(owner.id, ver.path, frame); }}
                    >
                      <CanvasPreviewImage src={projectFileUrl(ver.path!)} previewSize={96} alt="" draggable={false} />
                      <span>{idx + 1}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {library.onUseShotImage && (
            <div className="storyboard-frame-import-actions">
              <Button type="button" variant="ghost" disabled={uploading || !library.onUpload} onClick={() => uploadRef.current?.click()}><Icon name="image" size={14} />{uploading ? sb.hints.uploading : sb.actions.uploadImage}</Button>
              <Button type="button" variant="ghost" disabled={uploading} onClick={() => { setError(''); setPicker(true); }}><Icon name="folder" size={14} />{sb.actions.pickAsset}</Button>
              <input ref={uploadRef} type="file" accept="image/*" hidden aria-label={sb.actions.uploadCurrentFrame} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; void uploadFrame(files); }} />
            </div>
          )}
          <CompositionSafeTextarea aria-label={sb.hints.storyboardPrompt} value={text} onValueChange={setPrompt} />
          <div className="storyboard-shot-settings-refs">
            {currentRefs.length ? currentRefs.map(ref => {
              const resolved = resolveStoryboardAsset(ref, library.assets);
              if (!resolved) return null;
              return <span key={ref.assetId}>{resolved.variant?.referencePath && <CanvasPreviewImage src={projectFileUrl(resolved.variant.referencePath)} previewSize={64} alt="" />}{resolved.asset.name}</span>;
            }) : <span>{sb.hints.noRefFromPrompt}</span>}
          </div>
          <div className="storyboard-asset-scene-view">
            <span>{sb.hints.genAspect}</span>
            <CanvasSegmentedControl
              label={sb.hints.storyboardAspect}
              value={imageRatio}
              options={(['16:9', '9:16', '1:1', '4:3', '3:4'] as const).map(id => ({ id, label: id }))}
              onChange={ratio => {
                setImageRatio(ratio);
                setPrompt(current => current?.replace(/画幅[：:]\s*(?:16:9|9:16|1:1|4:3|3:4)/g, sb.shotUi.aspectAria(ratio)));
              }}
            />
          </div>
          <div className="storyboard-shot-settings-actions">
            <Select aria-label={sb.hints.genCount} value={count} onChange={event => setCount(event.target.value)}>
              {[1, 2, 4].map(n => <option key={n} value={n}>{n} {sb.hints.sheets}</option>)}
            </Select>
            {image && <Button type="button" variant="ghost" onClick={() => library.onFocusShotImage?.(shot.id, frame)}>{sb.actions.editCurrent}</Button>}
            <Button type="submit" variant="primary" aria-label={submitting || pending ? sb.labels.generating : image ? sb.labels.generateNewVersion : sb.labels.generateStoryboard} aria-busy={submitting || pending} disabled={submitting || pending || !text.trim()}>
              {submitting || pending ? <span className="basic-output-spinner" aria-hidden="true" /> : <><Icon name="image" size={14} />{image ? sb.labels.generateNewVersion : sb.labels.generateStoryboard}</>}
            </Button>
          </div>
          {error && <CanvasFailedState compact kind="storyboard" error={error} />}
          {submitted && !error && <p role="status">{sb.hints.submittedSeeCanvas}</p>}
        </form>
        {picker && (
          <ImageReferenceResourcePicker
            open
            singleSelection
            resources={(library.images || []).filter(i => i.path && i.status !== 'generating' && i.status !== 'failed').map(i => ({ id: i.id, name: i.name || sb.labels.image, path: i.path, src: i.src, kind: 'image' }))}
            onClose={() => setPicker(false)}
            onUseCanvas={ids => {
              if (ids.length !== 1) { setError(sb.hints.pickOneImage); return; }
              const selected = library.images.find(i => i.id === ids[0]);
              if (!selected?.path) { setError(sb.hints.imageUnavailable); return; }
              try { library.onUseShotImage?.(owner.id, selected.path, frame); setError(''); setPicker(false); }
              catch (cause) { setPicker(false); setError(cause instanceof Error ? cause.message : sb.hints.selectFailed); }
            }}
            onUseLibrary={files => uploadFrame(files)}
            onUpload={files => uploadFrame(Array.from(files || []))}
          />
        )}
      </AssetPopover>
      {inlineVersionSwitcher}
      {splitLabelBar}
    </>
  );
}

function StoryboardShotInspectorDrawer({
  plan,
  shot,
  index,
  library,
  videoState,
  onChange,
  onCreateImageNode,
  onSelectShot,
  onClose,
}: {
  plan: StoryboardPlan;
  shot: StoryboardShot;
  index: number;
  library?: StoryboardAssetLibrary;
  videoState?: StoryboardShotVideoState;
  onChange: (plan: StoryboardPlan) => void;
  onCreateImageNode: (shot: StoryboardShot) => void;
  onSelectShot: (shotId: string) => void;
  onClose: () => void;
}) {
  const sb = useStoryboardCopy();
  const [newTail, setNewTail] = React.useState(false);
  const [generatingQuick, setGeneratingQuick] = React.useState(false);
  const shotNum = String(index + 1).padStart(2, '0');

  React.useEffect(() => {
    setNewTail(false);
  }, [shot.id]);

  React.useEffect(() => {
    if (newTail && shot.tailFrame) {
      setNewTail(false);
    }
  }, [newTail, shot.tailFrame]);
  const prevShot = index > 0 ? plan.shots[index - 1] : undefined;
  const nextShot = index < plan.shots.length - 1 ? plan.shots[index + 1] : undefined;
  const imgs = library?.images || [];
  const hasImage = Boolean(selectedStoryboardShotImage(shot, imgs)?.path);
  const imagePending = generatingQuick || storyboardShotImages(shot, imgs).some(item => item.status === 'generating');

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('[data-loom-portal-layer="popover"], [data-loom-portal-layer="dialog"], [data-loom-portal-layer="menu"]')) return;
      onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleQuickGenerate = async () => {
    if (!library?.onGenerateShot || imagePending) return;
    const ratio = storyboardFrame(shot, 'first').imageRatio ?? plan.aspectRatio;
    const prompt = buildStoryboardShotPrompt({ ...plan, aspectRatio: ratio }, shot);
    if (!prompt.trim()) return;
    setGeneratingQuick(true);
    try {
      await library.onGenerateShot(shot.id, prompt, 1, 'first', ratio);
    } finally {
      setGeneratingQuick(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <aside
      className="canvas-workbench storyboard-inspector-viewport-panel nodrag nopan nowheel"
      data-loom-portal-layer="inspector"
      aria-label={sb.labels.inspectorTitle(shotNum)}
      onPointerDown={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
    >
      <header className="storyboard-inspector-header">
        <div className="storyboard-inspector-title-group">
          <strong>{sb.labels.inspectorTitle(shotNum)}</strong>
          <span>{index + 1} / {plan.shots.length}</span>
        </div>
        <div className="storyboard-inspector-nav">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={!prevShot}
            aria-label={sb.labels.prevShot}
            title={sb.labels.prevShot}
            onClick={() => { if (prevShot) onSelectShot(prevShot.id); }}
          >
            ‹
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={!nextShot}
            aria-label={sb.labels.nextShot}
            title={sb.labels.nextShot}
            onClick={() => { if (nextShot) onSelectShot(nextShot.id); }}
          >
            ›
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={sb.labels.collapseList}
            onClick={onClose}
          >
            <Icon name="close" size={14} />
          </Button>
        </div>
      </header>

      <div className="storyboard-inspector-body nowheel">
        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.labels.framesSection}</span>
          <div className="storyboard-frame-pair storyboard-inspector-frames">
            <div>
              <small>{shot.tailFrame ? sb.labels.firstFrame : sb.labels.storyboardImage}</small>
              <StoryboardShotImage
                shot={shot}
                plan={plan}
                index={index}
                library={library}
                surface="thumb"
                onOpen={() => hasImage && library?.onFocusShotImage
                  ? library.onFocusShotImage(shot.id)
                  : onCreateImageNode(shot)}
              />
            </div>
            {shot.tailFrame ? (
              <div>
                <small>
                  {sb.labels.lastFrame}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={sb.shotUi.removeLastFrameAria(index + 1)}
                    onClick={() => { setNewTail(false); onChange(patchShot(plan, shot.id, { tailFrame: undefined })); }}
                  >
                    <Icon name="close" size={10} />
                  </Button>
                </small>
                <StoryboardShotImage
                  shot={shot}
                  frame="last"
                  initialOpen={newTail}
                  plan={plan}
                  index={index}
                  library={library}
                  surface="thumb"
                  onOpen={() => library?.onFocusShotImage?.(shot.id, 'last')}
                />
              </div>
            ) : library?.onGenerateShot ? (
              <Button
                variant="ghost"
                className="storyboard-add-tail nodrag nopan"
                aria-label={sb.shotUi.addLastFrameAria(index + 1)}
                onClick={() => { setNewTail(true); onChange(patchShot(plan, shot.id, { tailFrame: {} })); }}
              >
                <Icon name="plus" size={12} />
                <span>{sb.labels.addLastFrame}</span>
              </Button>
            ) : null}
          </div>
        </section>

        {library ? (
          <section className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.refsSection}</span>
            <StoryboardShotAssets
              shot={shot}
              library={library}
              onChange={next => onChange(patchShot(plan, shot.id, { ...next, imageAssetRevisions: shot.imageNodeId ? {} : undefined }))}
            />
          </section>
        ) : null}

        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.labels.description}</span>
          <CompositionSafeTextarea
            aria-label={sb.shotUi.descriptionAria(index + 1)}
            className="storyboard-inspector-textarea"
            value={shot.description}
            rows={4}
            placeholder={sb.hints.descriptionPlaceholder}
            onValueChange={description => onChange(patchShot(plan, shot.id, { description }))}
          />
        </section>

        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.hints.dialogueLabel}</span>
          <CompositionSafeTextarea
            aria-label={sb.shotUi.dialogueAria(index + 1)}
            className="storyboard-inspector-textarea"
            value={shot.dialogue}
            rows={2}
            placeholder={sb.hints.dialoguePlaceholder}
            onValueChange={dialogue => onChange(patchShot(plan, shot.id, { dialogue }))}
          />
        </section>

        <section className="storyboard-inspector-row">
          <div className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.duration}</span>
            <StoryboardDurationStepper
              index={index}
              value={shot.durationSec}
              onChange={durationSec => onChange(patchShot(plan, shot.id, { durationSec }))}
            />
          </div>
          <div className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.shotSize}</span>
            <Select
              aria-label={sb.shotUi.shotSizeOptionsAria(index + 1)}
              className="storyboard-inline-select"
              value={shot.shotSize}
              onChange={event => onChange(patchShot(plan, shot.id, { shotSize: event.target.value as StoryboardShotSize }))}
            >
              {SHOT_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
            </Select>
          </div>
        </section>

        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.labels.cameraMove}</span>
          <StoryboardCameraMoveField index={index} plan={plan} shot={shot} onChange={onChange} className="is-full-width" />
        </section>

        <section className="storyboard-inspector-row">
          <div className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.lighting}</span>
            <CompositionSafeInput
              aria-label={sb.shotUi.lightingAria(index + 1)}
              className="storyboard-inspector-input"
              value={shot.lighting || ''}
              placeholder={sb.hints.lightingPlaceholder}
              onValueChange={lighting => onChange(patchShot(plan, shot.id, { lighting }))}
            />
          </div>
          <div className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.sfx}</span>
            <CompositionSafeInput
              aria-label={sb.shotUi.sfxAria(index + 1)}
              className="storyboard-inspector-input"
              value={shot.sound || ''}
              placeholder={sb.hints.sfxPlaceholder}
              onValueChange={sound => onChange(patchShot(plan, shot.id, { sound }))}
            />
          </div>
        </section>

        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.labels.finalPrompt}</span>
          <CompositionSafeTextarea
            aria-label={sb.shotUi.finalPromptAria(index + 1)}
            className="storyboard-inspector-textarea"
            value={shot.finalPrompt || ''}
            rows={4}
            placeholder={sb.hints.finalPromptAuto}
            onValueChange={finalPrompt => onChange(patchShot(plan, shot.id, { finalPrompt }))}
          />
        </section>
      </div>

      <footer className="storyboard-inspector-footer">
        <div className="storyboard-inspector-footer-left">
          {library?.onGenerateShot && (
            <Button
              type="button"
              variant="primary"
              className="storyboard-inspector-gen-btn"
              disabled={imagePending || (!shot.description.trim() && !shot.finalPrompt?.trim())}
              onClick={() => void handleQuickGenerate()}
            >
              {imagePending ? <span className="basic-output-spinner" aria-hidden="true" /> : <Icon name="image" size={13} />}
              <span>{imagePending ? sb.labels.generating : (hasImage ? sb.labels.generateNewVersion : sb.labels.generateStoryboard)}</span>
            </Button>
          )}
          <StoryboardShotVideoButton shot={shot} library={library} videoState={videoState} hideWhenUnavailable />
        </div>
        <div className="storyboard-inspector-footer-right">
          <Button type="button" variant="ghost" size="icon" title={sb.actions.duplicateShot} aria-label={sb.actions.duplicateShot} onClick={() => onChange(duplicateStoryboardShot(plan, shot.id))}>
            <Icon name="copy" size={14} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="is-destructive"
            title={sb.actions.deleteShot}
            aria-label={sb.actions.deleteShot}
            disabled={plan.shots.length <= 1}
            onClick={() => {
              onChange(removeStoryboardShot(plan, shot.id));
              onClose();
            }}
          >
            <Icon name="trash" size={14} />
          </Button>
        </div>
      </footer>
    </aside>,
    document.body,
  );
}

export function StoryboardCanvasBody({
  plan,
  onChange,
  onCreateImageNode,
  library,
  onHeightChange,
  isGeneratingScript = false,
  scriptPrompt = '',
  onRefineScript,
  onSendToTimeline,
}: {
  library?: StoryboardAssetLibrary;
  plan: StoryboardPlan;
  onChange: (plan: StoryboardPlan) => void;
  onCreateImageNode: (shot: StoryboardShot) => void;
  onHeightChange?: (height: number) => void;
  isGeneratingScript?: boolean;
  scriptPrompt?: string;
  onRefineScript?: (instruction: string) => void;
  onSendToTimeline?: () => void;
}) {
  const sb = useStoryboardCopy();
  const [viewMode, setViewMode] = React.useState<StoryboardViewMode>('board');
  const [expandedAll, setExpandedAll] = React.useState(false);
  const [inspectingShotId, setInspectingShotId] = React.useState<string | null>(null);
  const [refineOpen, setRefineOpen] = React.useState(false);
  const [refineDraft, setRefineDraft] = React.useState(scriptPrompt);
  const [draggingShotId, setDraggingShotId] = React.useState<string | null>(null);
  const [newTailId, setNewTailId] = React.useState<string>();
  const [dropTarget, setDropTarget] = React.useState<{ shotId: string; placement: 'before' | 'after' } | null>(null);
  const [batchProgress, setBatchProgress] = React.useState<{ kind: 'image' | 'video'; done: number; total: number } | null>(null);

  const { detail } = useCanvasRenderDetail();
  const duration = storyboardDuration(plan);
  const relatedShots = relatedStoryboardShots(plan.shots, library?.assets || [], library?.relation);
  const imgs = library?.images || [];
  const shotVideos = library?.shotVideos || {};

  // Progress counts for the topbar status strip
  const readyImageCount = React.useMemo(() => (
    plan.shots.filter(shot => Boolean(selectedStoryboardShotImage(shot, imgs)?.path)).length
  ), [imgs, plan.shots]);

  const generatingImageCount = React.useMemo(() => (
    plan.shots.filter(shot => storyboardShotImages(shot, imgs).some(item => item.status === 'generating')).length
  ), [imgs, plan.shots]);

  const readyVideoCount = React.useMemo(() => (
    plan.shots.filter(shot => shotVideos[shot.id]?.status === 'done').length
  ), [plan.shots, shotVideos]);

  const generatingVideoCount = React.useMemo(() => (
    plan.shots.filter(shot => shotVideos[shot.id]?.status === 'running').length
  ), [plan.shots, shotVideos]);

  const hasAnyMedia = readyImageCount > 0 || readyVideoCount > 0 || plan.shots.some(shot => Boolean(shot.videoNodeId || shot.selectedImagePath));

  const missingImageShots = React.useMemo(() => {
    if (!library?.onGenerateShot) return [];
    return plan.shots.filter(shot => {
      if (!shot.description.trim() && !shot.finalPrompt?.trim()) return false;
      const ready = selectedStoryboardShotImage(shot, imgs);
      if (ready?.path) return false;
      const pending = storyboardShotImages(shot, imgs).some(item => item.status === 'generating');
      return !pending;
    });
  }, [imgs, library?.onGenerateShot, plan.shots]);

  const readyVideoShots = React.useMemo(() => {
    if (!library?.onCreateShotVideo) return [];
    return plan.shots.filter(shot => {
      const vState = shotVideos[shot.id];
      if (vState?.status === 'done' || vState?.status === 'running') return false;
      if (shot.videoNodeId && !vState) return false;
      const firstReady = Boolean(selectedStoryboardShotImage(shot, imgs)?.path);
      if (!firstReady) return false;
      if (shot.tailFrame && !selectedStoryboardShotImage(shot.tailFrame, imgs)?.path) return false;
      return true;
    });
  }, [imgs, library?.onCreateShotVideo, plan.shots, shotVideos]);

  const handleBatchGenerateImages = React.useCallback(async () => {
    if (!library?.onGenerateShot || batchProgress || missingImageShots.length === 0) return;
    const targets = [...missingImageShots];
    setBatchProgress({ kind: 'image', done: 0, total: targets.length });
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const shot = targets[i]!;
        const ratio = storyboardFrame(shot, 'first').imageRatio ?? plan.aspectRatio;
        const prompt = buildStoryboardShotPrompt({ ...plan, aspectRatio: ratio }, shot);
        if (prompt.trim()) {
          try {
            await library.onGenerateShot(shot.id, prompt, 1, 'first', ratio);
          } catch {
            // Continue remaining shots even if one fails.
          }
        }
        setBatchProgress({ kind: 'image', done: i + 1, total: targets.length });
        if (i < targets.length - 1) {
          await new Promise(resolve => window.setTimeout(resolve, 220));
        }
      }
    } finally {
      setBatchProgress(null);
    }
  }, [batchProgress, library, missingImageShots, plan]);

  const handleBatchCreateVideos = React.useCallback(async () => {
    if (!library?.onCreateShotVideo || batchProgress || readyVideoShots.length === 0) return;
    const targets = [...readyVideoShots];
    setBatchProgress({ kind: 'video', done: 0, total: targets.length });
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const shot = targets[i]!;
        library.onCreateShotVideo(shot.id);
        setBatchProgress({ kind: 'video', done: i + 1, total: targets.length });
        if (i < targets.length - 1) {
          await new Promise(resolve => window.setTimeout(resolve, 200));
        }
      }
    } finally {
      setBatchProgress(null);
    }
  }, [batchProgress, library, readyVideoShots]);

  const inspectingIndex = inspectingShotId ? plan.shots.findIndex(s => s.id === inspectingShotId) : -1;
  const inspectingShot = inspectingIndex >= 0 ? plan.shots[inspectingIndex] : undefined;

  React.useEffect(() => {
    if (inspectingShotId && !inspectingShot) setInspectingShotId(null);
  }, [inspectingShot, inspectingShotId]);

  React.useEffect(() => {
    if (!newTailId) return;
    if (plan.shots.some(shot => shot.id === newTailId && Boolean(shot.tailFrame))) {
      setNewTailId(undefined);
    }
  }, [newTailId, plan.shots]);

  const bodyRef = React.useRef<HTMLDivElement>(null);
  const tableRef = React.useRef<HTMLElement>(null);
  const [tableHeight, setTableHeight] = React.useState<number>();

  React.useLayoutEffect(() => {
    const table = tableRef.current;
    if (viewMode !== 'list' || expandedAll || !table || typeof ResizeObserver === 'undefined') {
      setTableHeight(undefined);
      return;
    }
    const rows = [...table.querySelectorAll<HTMLElement>('.storyboard-shot-item')];
    const header = table.querySelector<HTMLElement>('.storyboard-shot-grid-head');
    const measure = () => setTableHeight(storyboardTableViewportHeight(rows.map(row => row.offsetHeight), header?.offsetHeight || 0));
    measure();
    const observer = new ResizeObserver(measure);
    rows.slice(0, 4).forEach(row => observer.observe(row));
    if (header) observer.observe(header);
    return () => observer.disconnect();
  }, [expandedAll, plan.shots, viewMode]);

  React.useEffect(() => {
    const body = bodyRef.current;
    if (!detail || !body || !onHeightChange || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (body.offsetHeight > 0) onHeightChange(Math.ceil(body.offsetHeight) + 2);
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [detail, onHeightChange]);

  const canToggleExpand = viewMode === 'board' ? plan.shots.length > 6 : plan.shots.length > 4;
  const boardScrollable = viewMode === 'board' && !expandedAll && plan.shots.length > 6;
  const listScrollable = viewMode === 'list' && !expandedAll && plan.shots.length > 4;

  const isShotRelated = (shot: StoryboardShot) => (
    relatedShots.some(s => s.id === shot.id)
    || Boolean(library?.focusedAssetId && (shot.characters?.some(r => r.assetId === library.focusedAssetId) || shot.scene?.assetId === library.focusedAssetId))
  );

  return (
    <div
      ref={bodyRef}
      className={`storyboard-node-body${inspectingShot ? ' is-inspecting' : ''}`}
      data-storyboard-scope={library?.storyboardId}
      data-relation-active={Boolean(library?.relation)}
    >
      <header className="storyboard-card-toolbar node-drag-surface">
        <div className="storyboard-card-stats">
          <span className="storyboard-stat-summary">{plan.shots.length} {sb.labels.shotAbbrev} {duration} {sb.labels.seconds}</span>
          <span className={`storyboard-progress-chip${readyImageCount === plan.shots.length && plan.shots.length > 0 ? ' is-done' : ''}${generatingImageCount > 0 ? ' is-running' : ''}`}>
            <i className="storyboard-progress-dot" aria-hidden="true" />
            {sb.labels.progressImages(readyImageCount, plan.shots.length)}
          </span>
          {(readyVideoCount > 0 || generatingVideoCount > 0) && (
            <span className={`storyboard-progress-chip${readyVideoCount === plan.shots.length && plan.shots.length > 0 ? ' is-done' : ''}${generatingVideoCount > 0 ? ' is-running' : ''}`}>
              <i className="storyboard-progress-dot" aria-hidden="true" />
              {sb.labels.progressVideos(readyVideoCount, plan.shots.length)}
            </span>
          )}
        </div>

        <div className="storyboard-card-actions nodrag nopan">
          <div className="storyboard-view-switch" role="group" aria-label={sb.labels.storyboardScript}>
            <button
              type="button"
              className={viewMode === 'board' ? 'is-active' : ''}
              onClick={() => { setNewTailId(undefined); setViewMode('board'); }}
            >
              {sb.labels.viewBoard}
            </button>
            <button
              type="button"
              className={viewMode === 'list' ? 'is-active' : ''}
              onClick={() => { setNewTailId(undefined); setViewMode('list'); }}
            >
              {sb.labels.viewList}
            </button>
          </div>

          {canToggleExpand && (
            <Button
              type="button"
              variant="ghost"
              className="storyboard-action-secondary"
              onClick={() => setExpandedAll(current => !current)}
            >
              <Icon name={expandedAll ? 'collapse' : 'expand'} size={13} />
              <span>{expandedAll ? sb.labels.collapseList : sb.labels.expandAll}</span>
            </Button>
          )}

          {onRefineScript && (
            <Button
              type="button"
              variant="ghost"
              className={`storyboard-action-secondary${refineOpen ? ' is-active' : ''}`}
              disabled={isGeneratingScript}
              onClick={() => setRefineOpen(current => !current)}
            >
              <Icon name="sparkle" size={13} />
              <span>{sb.labels.aiRefine}</span>
            </Button>
          )}

          {library?.onGenerateShot && (missingImageShots.length > 0 || batchProgress?.kind === 'image') && (
            <Button
              type="button"
              variant="ghost"
              className="storyboard-action-secondary"
              disabled={Boolean(batchProgress)}
              onClick={() => void handleBatchGenerateImages()}
            >
              <Icon name="image" size={13} />
              <span>
                {batchProgress?.kind === 'image'
                  ? sb.labels.batchImagesProgress(batchProgress.done, batchProgress.total)
                  : sb.labels.batchImages(missingImageShots.length)}
              </span>
            </Button>
          )}

          {library?.onCreateShotVideo && (readyVideoShots.length > 0 || batchProgress?.kind === 'video') && (
            <Button
              type="button"
              variant="ghost"
              className="storyboard-action-secondary"
              disabled={Boolean(batchProgress)}
              onClick={() => void handleBatchCreateVideos()}
            >
              <Icon name="video" size={13} />
              <span>
                {batchProgress?.kind === 'video'
                  ? sb.labels.batchVideosProgress(batchProgress.done, batchProgress.total)
                  : sb.labels.batchVideos(readyVideoShots.length)}
              </span>
            </Button>
          )}

          {onSendToTimeline && hasAnyMedia && (
            <Button
              type="button"
              variant="ghost"
              className="storyboard-action-secondary storyboard-action-timeline"
              onClick={onSendToTimeline}
            >
              <Icon name="clip" size={13} />
              <span>{sb.labels.sendToTimeline}</span>
            </Button>
          )}

          <Button
            type="button"
            variant="primary"
            className="storyboard-action-primary"
            onClick={() => onChange({ ...plan, shots: [...plan.shots, createStoryboardShot()] })}
          >
            <Icon name="plus" size={13} />
            <span>{sb.labels.addShot}</span>
          </Button>
        </div>
      </header>

      {(isGeneratingScript || refineOpen) && onRefineScript && (
        <div className="storyboard-refine-bar nodrag nopan" onPointerDown={event => event.stopPropagation()}>
          {isGeneratingScript ? (
            <div className="storyboard-refine-running" role="status">
              <span className="basic-output-spinner" aria-hidden="true" />
              <span>{sb.labels.aiRefiningBanner}</span>
            </div>
          ) : (
            <form
              className="storyboard-refine-form"
              onSubmit={event => {
                event.preventDefault();
                if (!refineDraft.trim()) return;
                onRefineScript(refineDraft.trim());
                setRefineOpen(false);
              }}
            >
              <Icon name="sparkle" size={14} className="storyboard-refine-icon" />
              <CompositionSafeInput
                aria-label={sb.labels.aiRefine}
                className="storyboard-refine-input"
                value={refineDraft}
                placeholder={sb.labels.aiRefinePlaceholder}
                onValueChange={setRefineDraft}
              />
              <Button type="submit" variant="primary" className="storyboard-refine-submit" disabled={!refineDraft.trim()}>
                {sb.labels.aiRefineSubmit}
              </Button>
              <Button type="button" variant="ghost" size="icon" className="storyboard-refine-close" onClick={() => setRefineOpen(false)}>
                <Icon name="close" size={13} />
              </Button>
            </form>
          )}
        </div>
      )}

      <div className="storyboard-workspace-stage">
        {!detail ? (
          <section className="storyboard-board-section" aria-label={sb.labels.shotList}>
            <div className="storyboard-board-grid">
              {plan.shots.map((shot, index) => {
                const shotImage = selectedStoryboardShotImage(shot, imgs);
                return (
                  <article key={shot.id} data-shot-id={shot.id} className="storyboard-overview-card">
                    <div className="storyboard-overview-stage">
                      {shotImage?.path ? (
                        <CanvasPreviewImage src={projectFileUrl(shotImage.path)} previewSize={240} alt="" draggable={false} />
                      ) : null}
                      <span className="storyboard-overview-num">{String(index + 1).padStart(2, '0')}</span>
                    </div>
                    <p className="storyboard-overview-caption">{shot.description || shot.dialogue || ''}</p>
                  </article>
                );
              })}
            </div>
          </section>
        ) : viewMode === 'board' ? (
          <section
            className={`storyboard-board-section nodrag nopan${boardScrollable ? ' is-scrollable' : ''}`}
            aria-label={sb.labels.shotList}
          >
            <div className="storyboard-board-grid">
              {plan.shots.map((shot, index) => {
                const videoState = shotVideos[shot.id];
                const hasImage = Boolean(selectedStoryboardShotImage(shot, imgs)?.path);
                const cameraMove = storyboardShotToVideoCameraMove(shot);
                const cameraTooltip = cameraMove ? videoCameraMoveSummary(cameraMove) : shot.cameraMovement;
                const shortCamera = shot.cameraMovement || '';
                const hasDialogue = Boolean(shot.dialogue?.trim());
                return (
                  <article
                    key={shot.id}
                    data-shot-id={shot.id}
                    data-asset-related={isShotRelated(shot)}
                    className={`storyboard-shot-card${draggingShotId === shot.id ? ' is-dragging' : ''}${dropTarget?.shotId === shot.id ? ` is-drop-${dropTarget.placement}` : ''}${inspectingShotId === shot.id ? ' is-inspecting' : ''}`}
                    onClick={event => {
                      if ((event.target as Element).closest('button,input,textarea,select,[contenteditable="true"],[role="button"]')) return;
                      library?.onPinRelation?.({ kind: 'shot', id: shot.id });
                    }}
                    onPointerEnter={event => { if (!draggingShotId && event.pointerType !== 'touch') library?.onHoverRelation?.({ kind: 'shot', id: shot.id }); }}
                    onPointerLeave={() => library?.onHoverRelation?.()}
                    onFocusCapture={() => library?.onHoverRelation?.({ kind: 'shot', id: shot.id })}
                    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) library?.onHoverRelation?.(); }}
                    onDragOver={event => {
                      if (!draggingShotId || draggingShotId === shot.id) return;
                      event.preventDefault();
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setDropTarget({ shotId: shot.id, placement: event.clientX < bounds.left + bounds.width / 2 ? 'before' : 'after' });
                    }}
                    onDrop={event => {
                      event.preventDefault();
                      const draggedId = event.dataTransfer.getData('text/plain') || draggingShotId;
                      if (draggedId && draggedId !== shot.id) {
                        const bounds = event.currentTarget.getBoundingClientRect();
                        const placement = event.clientX < bounds.left + bounds.width / 2 ? 'before' : 'after';
                        onChange(reorderStoryboardShot(plan, draggedId, shot.id, placement));
                      }
                      setDraggingShotId(null);
                      setDropTarget(null);
                    }}
                  >
                    <div className={`storyboard-shot-card__stage${hasImage ? ' has-image' : ''}${shot.tailFrame ? ' has-tail-frame' : ''}`}>
                      {shot.tailFrame ? (
                        <div className="storyboard-shot-card__split-stage">
                          <div className="storyboard-shot-card__split-pane">
                            <StoryboardShotImage
                              shot={shot}
                              plan={plan}
                              index={index}
                              library={library}
                              surface="split"
                              onOpen={() => hasImage && library?.onFocusShotImage
                                ? library.onFocusShotImage(shot.id)
                                : onCreateImageNode(shot)}
                            />
                          </div>
                          <span className="storyboard-shot-card__split-arrow" aria-hidden="true">→</span>
                          <div className="storyboard-shot-card__split-pane">
                            <StoryboardShotImage
                              shot={shot}
                              frame="last"
                              initialOpen={newTailId === shot.id}
                              plan={plan}
                              index={index}
                              library={library}
                              surface="split"
                              onOpen={() => library?.onFocusShotImage?.(shot.id, 'last')}
                            />
                            <button
                              type="button"
                              className="storyboard-shot-card__tail-remove nodrag nopan"
                              aria-label={sb.shotUi.removeLastFrameAria(index + 1)}
                              onClick={event => { event.stopPropagation(); onChange(patchShot(plan, shot.id, { tailFrame: undefined })); }}
                            >
                              <Icon name="close" size={10} />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <StoryboardShotImage
                            shot={shot}
                            plan={plan}
                            index={index}
                            library={library}
                            surface="card"
                            onOpen={() => hasImage && library?.onFocusShotImage
                              ? library.onFocusShotImage(shot.id)
                              : onCreateImageNode(shot)}
                          />
                          {library?.onGenerateShot ? (
                            <button
                              type="button"
                              className="storyboard-shot-card__add-tail nodrag nopan"
                              aria-label={sb.shotUi.addLastFrameAria(index + 1)}
                              onPointerDown={event => event.stopPropagation()}
                              onClick={event => { event.stopPropagation(); setNewTailId(shot.id); onChange(patchShot(plan, shot.id, { tailFrame: {} })); }}
                            >
                              <Icon name="plus" size={11} />
                              <span>{sb.labels.lastFrame}</span>
                            </button>
                          ) : null}
                        </>
                      )}

                      <div className="storyboard-shot-card__overlay-top">
                        <div className="storyboard-shot-card__top-left">
                          <button
                            type="button"
                            draggable
                            className="storyboard-shot-badge-num nodrag nopan"
                            aria-label={sb.shotUi.dragSortAria(index + 1)}
                            title={sb.hints.dragToPinSort}
                            aria-pressed={library?.pinnedRelation?.kind === 'shot' && library.pinnedRelation.id === shot.id}
                            onClick={event => { event.preventDefault(); event.stopPropagation(); library?.onPinRelation?.({ kind: 'shot', id: shot.id }); }}
                            onDragStart={event => {
                              event.dataTransfer.effectAllowed = 'move';
                              event.dataTransfer.setData('text/plain', shot.id);
                              setDraggingShotId(shot.id);
                              library?.onHoverRelation?.();
                            }}
                            onDragEnd={() => { setDraggingShotId(null); setDropTarget(null); }}
                          >
                            {String(index + 1).padStart(2, '0')}
                          </button>
                          <StoryboardDurationStepper
                            index={index}
                            value={shot.durationSec}
                            compact
                            onChange={durationSec => onChange(patchShot(plan, shot.id, { durationSec }))}
                          />
                        </div>

                        <button
                          type="button"
                          className="storyboard-shot-badge-camera nodrag nopan"
                          onClick={event => { event.stopPropagation(); setInspectingShotId(shot.id); }}
                          title={cameraTooltip || sb.labels.details}
                        >
                          <span>{shot.shotSize}</span>
                          {shortCamera ? <><i>·</i><span>{shortCamera}</span></> : null}
                        </button>
                      </div>
                    </div>

                    <div className="storyboard-shot-card__body" onPointerDown={event => event.stopPropagation()}>
                      <CompositionSafeTextarea
                        aria-label={sb.shotUi.descriptionAria(index + 1)}
                        className="storyboard-card-desc-input nodrag nopan"
                        value={shot.description}
                        rows={3}
                        placeholder={sb.hints.descriptionPlaceholder}
                        onValueChange={description => onChange(patchShot(plan, shot.id, { description }))}
                      />
                      <div className={`storyboard-card-dialogue-row${hasDialogue ? ' has-value' : ' is-empty'}`}>
                        <span className="storyboard-card-dialogue-mark" aria-hidden="true">“</span>
                        <CompositionSafeInput
                          aria-label={sb.shotUi.dialogueAria(index + 1)}
                          className="storyboard-card-dialogue-input nodrag nopan"
                          value={shot.dialogue}
                          placeholder={sb.labels.dialogueShortPlaceholder}
                          onValueChange={dialogue => onChange(patchShot(plan, shot.id, { dialogue }))}
                        />
                      </div>
                    </div>

                    <footer className="storyboard-shot-card__footer" onPointerDown={event => event.stopPropagation()}>
                      <div className="storyboard-shot-card__footer-left">
                        {library ? (
                          <StoryboardShotAssets
                            shot={shot}
                            library={library}
                            onChange={next => onChange(patchShot(plan, shot.id, { ...next, imageAssetRevisions: shot.imageNodeId ? {} : undefined }))}
                          />
                        ) : null}
                      </div>
                      <div className="storyboard-shot-card__footer-right">
                        {hasImage ? (
                          <StoryboardShotVideoButton shot={shot} library={library} videoState={videoState} compact hideWhenUnavailable />
                        ) : null}
                        <StoryboardShotMoreMenu
                          index={index}
                          plan={plan}
                          shot={shot}
                          onChange={onChange}
                          onOpenInspector={() => setInspectingShotId(shot.id)}
                        />
                      </div>
                    </footer>
                  </article>
                );
              })}
            </div>
          </section>
        ) : (
          <section
            ref={tableRef}
            className={`storyboard-shot-section nodrag nopan${listScrollable ? ' is-scrollable' : ''}`}
            style={{ maxHeight: listScrollable ? tableHeight : undefined }}
            aria-label={sb.labels.shotList}
            role="table"
          >
            <div className="storyboard-shot-grid storyboard-shot-grid--compact storyboard-shot-grid-head" role="row">
              {[sb.labels.shotNumber, sb.labels.colMedia, sb.labels.colScript, sb.labels.colParams, sb.labels.actions].map(label => (
                <span key={label} role="columnheader">{label}</span>
              ))}
            </div>
            <div className="storyboard-shot-list" role="rowgroup">
              {plan.shots.map((shot, index) => {
                const videoState = shotVideos[shot.id];
                return (
                  <div
                    className={`storyboard-shot-item storyboard-shot-editor storyboard-shot-grid storyboard-shot-grid--compact${draggingShotId === shot.id ? ' is-dragging' : ''}${dropTarget?.shotId === shot.id ? ` is-drop-${dropTarget.placement}` : ''}${inspectingShotId === shot.id ? ' is-inspecting' : ''}`}
                    key={shot.id}
                    data-shot-id={shot.id}
                    onClick={event => {
                      if ((event.target as Element).closest('button,input,textarea,select,[contenteditable="true"],[role="button"]')) return;
                      library?.onPinRelation?.({ kind: 'shot', id: shot.id });
                    }}
                    data-asset-related={isShotRelated(shot)}
                    onPointerEnter={event => { if (!draggingShotId && event.pointerType !== 'touch') library?.onHoverRelation?.({ kind: 'shot', id: shot.id }); }}
                    onPointerLeave={() => library?.onHoverRelation?.()}
                    onFocusCapture={() => library?.onHoverRelation?.({ kind: 'shot', id: shot.id })}
                    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) library?.onHoverRelation?.(); }}
                    role="row"
                    onDragOver={event => {
                      if (!draggingShotId || draggingShotId === shot.id) return;
                      event.preventDefault();
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setDropTarget({ shotId: shot.id, placement: event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after' });
                    }}
                    onDrop={event => {
                      event.preventDefault();
                      const draggedId = event.dataTransfer.getData('text/plain') || draggingShotId;
                      if (draggedId && draggedId !== shot.id) {
                        const bounds = event.currentTarget.getBoundingClientRect();
                        const placement = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
                        onChange(reorderStoryboardShot(plan, draggedId, shot.id, placement));
                      }
                      setDraggingShotId(null);
                      setDropTarget(null);
                    }}
                  >
                    <span className="storyboard-shot-cell storyboard-shot-number" role="cell">
                      <Button
                        variant="ghost"
                        draggable
                        className="storyboard-shot-drag-handle nodrag nopan"
                        aria-label={sb.shotUi.dragSortAria(index + 1)}
                        title={sb.hints.dragToPinSort}
                        aria-pressed={library?.pinnedRelation?.kind === 'shot' && library.pinnedRelation.id === shot.id}
                        onClick={event => { event.preventDefault(); event.stopPropagation(); library?.onPinRelation?.({ kind: 'shot', id: shot.id }); }}
                        onDragStart={event => {
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', shot.id);
                          setDraggingShotId(shot.id);
                          library?.onHoverRelation?.();
                        }}
                        onDragEnd={() => { setDraggingShotId(null); setDropTarget(null); }}
                      >
                        <span>{String(index + 1).padStart(2, '0')}</span>
                      </Button>
                    </span>

                    <span className="storyboard-shot-cell storyboard-shot-image-cell" role="cell">
                      <div className="storyboard-frame-pair">
                        <div>
                          <small>{shot.tailFrame ? sb.labels.firstFrame : sb.labels.storyboardImage}</small>
                          <StoryboardShotImage
                            shot={shot}
                            plan={plan}
                            index={index}
                            library={library}
                            surface="thumb"
                            onOpen={() => selectedStoryboardShotImage(shot, imgs) && library?.onFocusShotImage
                              ? library.onFocusShotImage(shot.id)
                              : onCreateImageNode(shot)}
                          />
                        </div>
                        {shot.tailFrame ? (
                          <div>
                            <small>
                              {sb.labels.lastFrame}
                              <Button variant="ghost" size="icon" aria-label={sb.shotUi.removeLastFrameAria(index + 1)} onClick={() => onChange(patchShot(plan, shot.id, { tailFrame: undefined }))}>
                                <Icon name="close" size={10} />
                              </Button>
                            </small>
                            <StoryboardShotImage
                              shot={shot}
                              frame="last"
                              initialOpen={newTailId === shot.id}
                              plan={plan}
                              index={index}
                              library={library}
                              surface="thumb"
                              onOpen={() => library?.onFocusShotImage?.(shot.id, 'last')}
                            />
                          </div>
                        ) : library?.onGenerateShot ? (
                          <Button
                            variant="ghost"
                            className="storyboard-add-tail nodrag nopan"
                            aria-label={sb.shotUi.addLastFrameAria(index + 1)}
                            onPointerDown={event => event.stopPropagation()}
                            onClick={event => { event.stopPropagation(); setNewTailId(shot.id); onChange(patchShot(plan, shot.id, { tailFrame: {} })); }}
                          >
                            <Icon name="plus" size={12} />
                            <span>{sb.labels.addLastFrame}</span>
                          </Button>
                        ) : null}
                      </div>
                      <div className="storyboard-list-media-bar">
                        {library ? (
                          <StoryboardShotAssets
                            shot={shot}
                            library={library}
                            onChange={next => onChange(patchShot(plan, shot.id, { ...next, imageAssetRevisions: shot.imageNodeId ? {} : undefined }))}
                          />
                        ) : null}
                        <StoryboardShotVideoButton shot={shot} library={library} videoState={videoState} compact />
                      </div>
                    </span>

                    <span className="storyboard-shot-cell storyboard-list-script-cell" role="cell" onPointerDown={event => event.stopPropagation()}>
                      <CompositionSafeTextarea
                        aria-label={sb.shotUi.descriptionAria(index + 1)}
                        className="storyboard-list-desc-input nodrag nopan"
                        value={shot.description}
                        rows={2}
                        placeholder={sb.hints.descriptionPlaceholder}
                        onValueChange={description => onChange(patchShot(plan, shot.id, { description }))}
                      />
                      <div className="storyboard-card-dialogue-row">
                        <span className="storyboard-card-dialogue-mark" aria-hidden="true">“</span>
                        <CompositionSafeInput
                          aria-label={sb.shotUi.dialogueAria(index + 1)}
                          className="storyboard-card-dialogue-input nodrag nopan"
                          value={shot.dialogue}
                          placeholder={sb.labels.dialogueShortPlaceholder}
                          onValueChange={dialogue => onChange(patchShot(plan, shot.id, { dialogue }))}
                        />
                      </div>
                    </span>

                    <span className="storyboard-shot-cell storyboard-list-params-cell" role="cell" onPointerDown={event => event.stopPropagation()}>
                      <div className="storyboard-list-params-row">
                        <StoryboardDurationStepper
                          index={index}
                          value={shot.durationSec}
                          compact
                          onChange={durationSec => onChange(patchShot(plan, shot.id, { durationSec }))}
                        />
                        <Select
                          aria-label={sb.shotUi.shotSizeOptionsAria(index + 1)}
                          className="storyboard-inline-select is-compact"
                          value={shot.shotSize}
                          onChange={event => onChange(patchShot(plan, shot.id, { shotSize: event.target.value as StoryboardShotSize }))}
                        >
                          {SHOT_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
                        </Select>
                      </div>
                      <StoryboardCameraMoveField index={index} plan={plan} shot={shot} onChange={onChange} className="is-compact" />
                      {(shot.lighting?.trim() || shot.sound?.trim()) && (
                        <button
                          type="button"
                          className="storyboard-list-extra-hint nodrag nopan"
                          onClick={() => setInspectingShotId(shot.id)}
                        >
                          {[shot.lighting?.trim(), shot.sound?.trim()].filter(Boolean).join(' · ')}
                        </button>
                      )}
                    </span>

                    <span className="storyboard-shot-cell storyboard-shot-actions" role="cell">
                      <StoryboardShotMoreMenu
                        index={index}
                        plan={plan}
                        shot={shot}
                        onChange={onChange}
                        onOpenInspector={() => setInspectingShotId(shot.id)}
                      />
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {inspectingShot && (
          <StoryboardShotInspectorDrawer
            plan={plan}
            shot={inspectingShot}
            index={inspectingIndex}
            library={library}
            videoState={shotVideos[inspectingShot.id]}
            onChange={onChange}
            onCreateImageNode={onCreateImageNode}
            onSelectShot={setInspectingShotId}
            onClose={() => setInspectingShotId(null)}
          />
        )}
      </div>
    </div>
  );
}
