'use client';
import { CanvasFailedState } from './CanvasFailedState';
import { defaultVisualModel, isVisualModelEnabled } from './visual-model-routing';
import { useCanvasImageModels } from '../platform/media-catalog';
import { ArrowUp, Download, MessageSquarePlus, RotateCw, Sparkles } from 'lucide-react';
import { CanvasCardMoreMenu } from './CanvasCardMoreMenu';
import { CanvasSaveAssetButton } from './CanvasSaveAssetButton';
import { ian } from '../locales/image-asset-node';

import React from 'react';
import { Icon } from '../ui/Icon';
import { ImageReferenceResourcePicker, type CanvasReferenceResource } from './ImageReferenceResourcePicker';
import type { CanvasResultSnapshot } from '@loom/contracts';
import { CanvasPreviewImage } from './CanvasPreviewImage';
import { CanvasGeneratingWave } from './CanvasGeneratingWave';
import { Button, Select } from '@loom/components';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { projectScopedUrl, projectFileUrl } from '../platform/api-base';
import { setImageGroupHot, scheduleClearImageGroupHot } from './imageGroupHot';
import CropEditor from './crop/CropEditor';
import RotateEditor from './rotate/RotateEditor';
import { RotateCornerTriggers } from './rotate/RotateCornerTriggers';
import type { InitialRotateDrag } from './rotate/rotate-geometry';
import ImageAdjustOverlay from './ImageAdjustOverlay';
import ImageEditorView from './ImageEditorView';
import type { CanvasNodeCreationKind } from './canvas-node-catalog';
import { excludedCanvasDownstreamKinds } from './canvas-node-catalog';
import { CanvasNodeSourceHandle } from './CanvasNodeSourceHandle';
import { CanvasNodeActions } from './CanvasNodeActions';
import { CanvasWorkflowStepBadge, type CanvasWorkflowStepBadgeInfo } from './CanvasWorkflowStepBadge';
import type { CanvasLinkedAttachment } from './canvas-linked-attachments';
import { CompositionSafeTextarea } from './CompositionSafeField';
import {
  CanvasComposerAttachment,
  CanvasComposerHeader,
  CanvasComposerShell,
  openCanvasProjectAssets,
} from './CanvasComposerChrome';

const MAX_W = 420;
const MAX_H = 360;

export type WorkbenchImage = {
  /** Original native-media inputs for an explicit new attempt, never an automatic replay. */
  mediaRequest?: Record<string, unknown>;
  mediaDelivery?: Record<string, unknown>;
  /** Unsubmitted controls, independent of generated output metadata. */
  generationDraft?: ContinueGenerateParams;
  id: string;
  src?: string;
  path?: string;
  /** Retained snapshots for legacy data and storyboard edits, never ordinary image version UI. */
  resultHistory?: CanvasResultSnapshot[];
  replacementRequestId?: string;
  name: string;
  x: number;
  y: number;
  naturalWidth?: number;
  naturalHeight?: number;
  status?: 'ready' | 'generating' | 'failed';
  taskId?: string;
  slotId?: string;
  ratio?: '1:1' | '2:3' | '3:2' | '3:4' | '4:3' | '4:5' | '5:4' | '9:16' | '16:9' | '21:9';
  model?: string;
  variant?: string;
  outputIndex?: number;
  prompt?: string;
  negativePrompt?: string;
  resolution?: '2K' | '4K';
  error?: string;
  /** 生图结果所属的视觉母卡；手动导入图片无此字段。 */
  sourceInstanceId?: string;
  /** 首张生图结果直接显示在视觉母卡中，不再渲染为独立图片节点。 */
  embeddedInSource?: boolean;
  /** 继续生图时的直接父图；首代图片无此字段。 */
  parentImageId?: string;
  /** 参考图组继续生图时的直接父组。 */
  parentGroupId?: string;
  /** New outputs of a grouped card stay independent until explicitly regrouped. */
  excludeFromAutoGroup?: boolean;
  /** 所属参考图组；有值时 x/y 为相对组内坐标 */
  groupId?: string;
  assetKind?: 'generated' | 'cutout';
  /** Media-task id while this source is being cut out or while its derivative is pending. */
  cutoutTaskId?: string;
  /** Source node id retained by a transparent-background derivative. */
  cutoutSourceImageId?: string;
  /** True while placed by a workflow flow before its image step has generated output. */
  workflowPending?: boolean;
  /** Canvas layout zone tag persisted for Moodboard vs. Creation separation. */
  chatSyncZone?: 'creation' | 'moodboard';
  source?: string;
};

const RATIO_SIZE: Record<NonNullable<WorkbenchImage['ratio']>, { width: number; height: number }> = {
  '1:1': { width: 320, height: 320 },
  '2:3': { width: 240, height: 360 },
  '3:2': { width: 420, height: 280 },
  '3:4': { width: 270, height: 360 },
  '4:3': { width: 420, height: 315 },
  '4:5': { width: 288, height: 360 },
  '5:4': { width: 400, height: 320 },
  '9:16': { width: 203, height: 360 },
  '16:9': { width: 420, height: 236 },
  '21:9': { width: 462, height: 198 },
};

export function getImageDisplaySize(naturalWidth?: number, naturalHeight?: number) {
  const w = naturalWidth || 320;
  const h = naturalHeight || 240;
  const scale = Math.min(1, MAX_W / w, MAX_H / h);
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

export type ImageAssetData = {
  referenceResources?: CanvasReferenceResource[];
  onUploadReference?: (file: File) => Promise<{ path: string; src?: string }>;
  image: WorkbenchImage;
  onDraftChange?: (id: string, draft: ContinueGenerateParams) => void;
  displaySize?: { width: number; height: number };
  composerOwnerId?: string;
  onNaturalSize?: (width: number, height: number) => void;
  toast?: string;
  promptOpen?: boolean;
  /** 该图正在提交裁剪结果 */
  cropSaving?: boolean;
  /** The source node has an active transparent-background task. */
  cutoutBusy?: boolean;
  workflowStepBadge?: CanvasWorkflowStepBadgeInfo;
  /** Project-backed inputs derived from incoming canvas edges. */
  linkedAttachments?: CanvasLinkedAttachment[];
  onReplace: (id: string, file: File) => void;
  onDownload: (id: string) => void;
  onGenerate: (id: string, params: ContinueGenerateParams) => void | Promise<void>;
  onTogglePrompt: (id: string) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRetry: (id: string) => void;
  onRotate: (id: string) => void;
  onCutout: (id: string) => void;
  onAddToChat: (id: string) => void;
  onSendAnnotatedToAI: (id: string, file: File, instruction: string) => void | Promise<void>;
  onAddConnectedNode: (sourceId: string, kind: ImageConnectedNodeKind, origin: ImageConnectedNodeOrigin) => void;
  /** 画布内裁剪完成：直接用裁剪结果替换本节点图片 */
  onCropCommit: (id: string, file: File, meta: { width: number; height: number }) => boolean | void | Promise<boolean | void>;
  /** 标注属于派生版本：保留原图，在右侧创建新图片并连线。 */
  onAnnotationCommit: (id: string, file: File, meta: { width: number; height: number }) => boolean | void | Promise<boolean | void>;
};

export type ContinueGenerateParams = {
  references?: Array<{ name: string; path: string; mimeType: string; size: number; content?: string; sourceNodeId?: string; validationError?: string }>;
  models: string[];
  count: number;
  ratios: string[];
  resolution: string;
  prompt: string;
};

export type ImageConnectedNodeKind = CanvasNodeCreationKind;

export type ImageConnectedNodeOrigin = {
  /** Reference/shot image prompts already contain their scoped context. */
  skipSourceContext?: boolean;
  /** Initial instruction for a connected text generator; source content stays upstream. */
  textInstruction?: string;
  /** Skip the storyboard entry choice when the source action already defines the route. */
  storyboardEntryMode?: 'generate';
  title?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional storyboard seed when a shot materializes into an image generator. */
  prompt?: string;
  attachments?: Array<{ name: string; path: string; size: number; mimeType: string }>;
  imageRatio?: '1:1' | '2:3' | '3:2' | '3:4' | '4:3' | '4:5' | '5:4' | '9:16' | '16:9' | '21:9';
};

const IMAGE_PROMPT_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'] as const;
const IMAGE_PROMPT_RESOLUTIONS = ['2K', '4K'] as const;

export function CropIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M5 2v13h13M2 5h13v13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function AnnotateIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4 14.5 13.2 5.3a1.8 1.8 0 0 1 2.5 2.5L6.5 17H4v-2.5ZM12 6.5l1.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function AdjustIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4 4v12M10 4v12M16 4v12M2.5 7h3M8.5 13h3M14.5 9h3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="4" cy="7" r="1.6" fill="white" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="10" cy="13" r="1.6" fill="white" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="16" cy="9" r="1.6" fill="white" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

export function RotateIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M15.8 7.5A6.2 6.2 0 1 0 16 13M15.8 7.5V3.8m0 3.7h-3.7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CutoutIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 3.2c2.4 0 4.3 2 4.3 4.4v1.2c0 1.3.5 2.4 1.5 3.3l.5.5-2 2.1-1.1-1.1a5.4 5.4 0 0 1-6.4 0l-1.1 1.1-2-2.1.5-.5c1-.9 1.5-2 1.5-3.3V7.6c0-2.4 1.9-4.4 4.3-4.4Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M7.6 8.2h.1m4.5 0h.1M8.1 11.2c1 .7 2.8.7 3.8 0" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function ChatAddIcon() {
  return <MessageSquarePlus size={18} strokeWidth={1.75} aria-hidden="true" />;
}

export function imageFileUrl(path: string, version?: string | number) {
  const base = projectFileUrl(path);
  return version === undefined || base.startsWith('blob:') ? base : `${base}${base.includes('?') ? '&' : '?'}v=${encodeURIComponent(String(version))}`;
}

/**
 * 修正持久化在画布状态里的历史 `image.src`。
 *
 * 早期版本把裸 `/api/files?path=...` 直接写进了 canvas state。
 * 代码侧已统一走 `imageFileUrl`，但**存量数据无法回溯**，故渲染前兜一层。
 * `projectScopedUrl` 幂等：已是项目作用域或绝对 URL 都原样返回。
 */
export function resolveImageSrc(src: string | undefined): string {
  if (!src) return '';
  if (/^(https?:|data:|blob:)/i.test(src)) return src;
  return projectScopedUrl(src);
}

function ImageAssetNodeComponent({ data, selected }: NodeProps<Node<ImageAssetData>>) {
  const {
    image,
    toast,
    cropSaving,
    onDownload,
    onGenerate,
    onRemove,
    onDuplicate,
    onRetry,
    onCutout,
    onCropCommit,
    onAddToChat,
    onSendAnnotatedToAI,
    onAddConnectedNode,
    onAnnotationCommit,
    cutoutBusy,
  } = data;
  const grouped = Boolean(image.groupId);
  const status = image.status === 'generating' || image.status === 'failed' ? image.status : 'ready';
  const [cropping, setCropping] = React.useState(false);
  const [adjusting, setAdjusting] = React.useState(false);
  const [annotating, setAnnotating] = React.useState(false);
  const [rotating, setRotating] = React.useState(false);
  const [initialRotateDrag, setInitialRotateDrag] = React.useState<InitialRotateDrag | null>(null);
  const [promptDraft, setPromptDraft] = React.useState(image.generationDraft?.prompt ?? image.prompt ?? '');
  const [referencePickerOpen, setReferencePickerOpen] = React.useState(false);
  const [extraReferences, setExtraReferences] = React.useState<NonNullable<ContinueGenerateParams['references']>>(image.generationDraft?.references || []);
  const [promptSubmitting, setPromptSubmitting] = React.useState(false);
  const [promptError, setPromptError] = React.useState('');
  React.useEffect(() => { setPromptError(''); }, [image.id]);
  React.useEffect(() => {
    if (!selected) {
      setCropping(false);
      setAdjusting(false);
      setAnnotating(false);
      setRotating(false);
      setInitialRotateDrag(null);
    }
  }, [selected]);
  const addReferences = (references: NonNullable<ContinueGenerateParams['references']>) => setExtraReferences(current => [...new Map([...current, ...references].map(ref => [ref.path, ref])).values()]);
  const uploadReferences = async (files: readonly File[]) => {
    try {
      if (!data.onUploadReference) throw new Error(ian().uploadUnsupported);
      if (files.some(file => !file.type.startsWith('image/'))) throw new Error(ian().pickImageRef);
      const refs = await Promise.all(files.map(async file => ({ ...await data.onUploadReference!(file), name: file.name, mimeType: file.type, size: file.size })));
      addReferences(refs); return true;
    } catch (error) { const reason = error instanceof Error ? error : new Error(ian().uploadFailed); setPromptError(reason.message); throw reason; }
  };
  const IMAGE_PROMPT_MODELS = useCanvasImageModels();
  const [promptModel, setPromptModel] = React.useState(image.generationDraft?.models[0] || image.model || defaultVisualModel());
  const [promptRatio, setPromptRatio] = React.useState<NonNullable<WorkbenchImage['ratio']>>(image.generationDraft?.ratios[0] as WorkbenchImage['ratio'] || image.ratio || '1:1');
  const [promptResolution, setPromptResolution] = React.useState<NonNullable<WorkbenchImage['resolution']>>(image.generationDraft?.resolution as WorkbenchImage['resolution'] || image.resolution || '2K');
  const [promptCount, setPromptCount] = React.useState(image.generationDraft?.count || 1);
  const [promptExpanded, setPromptExpanded] = React.useState(false);
  const [natural, setNatural] = React.useState({
    w: image.naturalWidth || 0,
    h: image.naturalHeight || 0,
  });

  React.useEffect(() => {
    setNatural({ w: image.naturalWidth || 0, h: image.naturalHeight || 0 });
  }, [image.src, image.naturalWidth, image.naturalHeight]);

  const display = React.useMemo(() => {
    if (data.displaySize) return data.displaySize;
    if (status !== 'ready' && image.ratio) return RATIO_SIZE[image.ratio];
    return getImageDisplaySize(natural.w, natural.h);
  }, [data.displaySize, image.ratio, natural, status]);

  const lastDraft = React.useRef(JSON.stringify({ prompt: promptDraft, models: [promptModel], ratios: [promptRatio],
    resolution: promptResolution, count: promptCount, references: extraReferences }));
  // Persist user edits only. Mounting a new image must not mutate its history snapshot.
  React.useEffect(() => {
    const draft = { prompt: promptDraft, models: [promptModel], ratios: [promptRatio],
      resolution: promptResolution, count: promptCount, references: extraReferences };
    const serialized = JSON.stringify(draft);
    if (serialized === lastDraft.current) return;
    lastDraft.current = serialized;
    if (serialized !== JSON.stringify(image.generationDraft)) data.onDraftChange?.(image.id, draft);
  }, [promptDraft, promptModel, promptRatio, promptResolution, promptCount, extraReferences, image.id, image.generationDraft, data.onDraftChange]);

  const linkedAttachments = React.useMemo(
    () => (data.linkedAttachments || []).filter(item => !item.validationError),
    [data.linkedAttachments],
  );
  const canSubmitPrompt = Boolean(!promptSubmitting && (promptDraft.trim() || linkedAttachments.length > 0));

  async function submitPrompt(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!canSubmitPrompt) return;
    setPromptSubmitting(true); setPromptError('');
    try {
      await onGenerate(image.id, {
        references: [...linkedAttachments, ...extraReferences],
        models: [promptModel],
        count: promptCount,
        ratios: [promptRatio],
        resolution: promptResolution,
        prompt: promptDraft.trim(),
      });
      setPromptDraft('');
    } catch (error) { setPromptError(error instanceof Error ? error.message : ian().generateFailed); }
    finally { setPromptSubmitting(false); }
  }

  function markGroupHot() {
    if (!image.groupId) return;
    setImageGroupHot(image.groupId);
  }

  function scheduleGroupCold() {
    if (!image.groupId) return;
    scheduleClearImageGroupHot();
  }

  return (
    <article
      className={`image-asset-node is-${status} ${selected ? 'is-selected' : ''} ${grouped ? 'is-grouped' : ''}`}
      style={{ width: display.width }}
      onPointerEnter={markGroupHot}
      onPointerLeave={scheduleGroupCold}
    >
      <CanvasWorkflowStepBadge info={data.workflowStepBadge} />
      <Handle type="target" position={Position.Left} className="node-handle" />
      {/* 所有卡片操作统一在点击选中后显示：就绪图片用顶部胶囊栏，空/生成态选中后用 CanvasNodeActions，失败态保持干净无右上角浮层。 */}
      {(!grouped && selected && status !== 'ready' && status !== 'failed') && (
        <CanvasNodeActions
          floating
          placement="outside"
          onDuplicate={() => onDuplicate(image.id)}
          onRemove={() => onRemove(image.id)}
          duplicateLabel={ian().duplicateImage}
          removeLabel={ian().removeImage}
        />
      )}
      {!cropping && !adjusting && !annotating && !rotating && (
        <CanvasNodeSourceHandle
          excludedKinds={excludedCanvasDownstreamKinds('image')}
          onAddNode={kind => onAddConnectedNode(image.id, kind, {
            x: image.x,
            y: image.y,
            width: display.width,
            height: display.height,
          })}
        />
      )}

      <div
        className="image-asset-frame"
        style={{ width: display.width, height: display.height }}
      >
        {(status === 'ready' || (status === 'generating' && Boolean(image.src))) && image.src ? (
          <CanvasPreviewImage
            className="image-asset-media"
            previewSize={Math.max(display.width, display.height)}
            original={!image.naturalWidth || !image.naturalHeight}
            loading="lazy"
            decoding="async"
            src={resolveImageSrc(image.src)}
            alt={image.name}
            draggable={false}
            onLoad={event => {
              const w = event.currentTarget.naturalWidth;
              const h = event.currentTarget.naturalHeight;
              if (w && h && (w !== natural.w || h !== natural.h)) setNatural({ w, h });
              if (w && h && (w !== image.naturalWidth || h !== image.naturalHeight)) data.onNaturalSize?.(w, h);
            }}
          />
        ) : status === 'generating' ? (
          <CanvasGeneratingWave
            variant="create"
            label={[ian().generating, image.variant, image.model, image.outputIndex ? ian().outputIndex(image.outputIndex) : ''].filter(Boolean).join(' · ')}
          />
        ) : image.workflowPending && status !== 'failed' ? (
          <div className="image-generation-state">
            <strong>{image.name || '画布产物 · 图片'}</strong>
            <span>{image.prompt ? image.prompt.slice(0, 72) : '等待上游步骤完成后自动生成图片'}</span>
          </div>
        ) : (
          <CanvasFailedState
            kind="image"
            error={image.error || ian().generateFailedBody}
            onRetry={() => onRetry(image.id)}
          />
        )}

        {Boolean(image.src) && (status === 'generating' || cutoutBusy) ? (
          <CanvasGeneratingWave
            variant="revise"
            label={cutoutBusy ? ian().cuttingOut : ian().generating}
          />
        ) : null}

        {selected && status === 'ready' && !cropping && !adjusting && !annotating && !rotating && (
          <>
            <RotateCornerTriggers
              disabled={Boolean(cropSaving)}
              onStartDrag={drag => {
                setInitialRotateDrag(drag);
                setRotating(true);
              }}
            />
            <div className="image-action-capsule nodrag nopan" onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
              <Button variant="ghost" className="has-label loom-tooltip" data-tooltip={ian().cutoutTitle} aria-label={ian().cutout} disabled={cutoutBusy} onClick={() => onCutout(image.id)}>
                <CutoutIcon /><span>{cutoutBusy ? ian().cuttingOut : ian().cutout}</span>
              </Button>
              <Button variant="ghost" className="has-label loom-tooltip" data-tooltip={ian().crop} aria-label={ian().crop} onClick={() => setCropping(true)}>
                <CropIcon /><span>{ian().crop}</span>
              </Button>
              <Button variant="ghost" className="has-label loom-tooltip" data-tooltip={ian().adjust} aria-label={ian().adjust} onClick={() => setAdjusting(true)}>
                <AdjustIcon /><span>{ian().adjust}</span>
              </Button>
              <Button variant="ghost" className="has-label loom-tooltip" data-tooltip={ian().annotate} aria-label={ian().annotate} onClick={() => setAnnotating(true)}>
                <AnnotateIcon /><span>{ian().annotate}</span>
              </Button>
              <span className="image-capsule-divider" aria-hidden="true" />
              <Button variant="ghost" size="icon" className="loom-card-ai-btn loom-tooltip" data-tooltip={ian().addToChat} aria-label={ian().addToChat} onClick={() => onAddToChat(image.id)}>
                <Sparkles size={15} strokeWidth={1.9} aria-hidden="true" />
              </Button>
              <CanvasSaveAssetButton nodeId={image.id} />
              <span className="image-capsule-divider" aria-hidden="true" />
              <CanvasCardMoreMenu
                extraItems={[
                  {
                    id: 'rotate-image',
                    label: '旋转 90°',
                    icon: <RotateCw size={14} strokeWidth={1.85} aria-hidden="true" />,
                    disabled: Boolean(cropSaving),
                    onSelect: () => { setInitialRotateDrag(null); setRotating(true); },
                  },
                  {
                    id: 'download-image',
                    label: ian().downloadImage,
                    icon: <Download size={14} strokeWidth={1.85} aria-hidden="true" />,
                    onSelect: () => onDownload(image.id),
                  },
                ]}
                onDuplicate={!grouped ? () => onDuplicate(image.id) : undefined}
                onRemove={!grouped ? () => onRemove(image.id) : undefined}
              />
            </div>
          </>
        )}


        {adjusting && status === 'ready' && image.src && (
          <ImageAdjustOverlay
            src={resolveImageSrc(image.src)}
            name={image.name}
            busy={cropSaving}
            onCancel={() => setAdjusting(false)}
            onCommit={async (file, meta) => {
              await onCropCommit(image.id, file, meta);
              setAdjusting(false);
            }}
          />
        )}

        {annotating && status === 'ready' && image.src && (
          <ImageEditorView
            presentation="inline"
            src={resolveImageSrc(image.src)}
            name={image.name}
            saving={cropSaving}
            onClose={() => setAnnotating(false)}
            onCommit={async (file, meta) => {
              await onAnnotationCommit(image.id, file, meta);
              setAnnotating(false);
            }}
            onRegenerate={async (file, instruction) => {
              await onSendAnnotatedToAI(image.id, file, instruction);
              setAnnotating(false);
            }}
          />
        )}

        {cropping && status === 'ready' && image.src && (
          <CropEditor
            src={resolveImageSrc(image.src) || (image.path ? imageFileUrl(image.path) : '')}
            name={image.name}
            naturalWidth={image.naturalWidth || natural.w || display.width}
            naturalHeight={image.naturalHeight || natural.h || display.height}
            displayWidth={display.width}
            displayHeight={display.height}
            busy={cropSaving}
            onCancel={() => setCropping(false)}
            onCommit={async (file, meta) => {
              if (await onCropCommit(image.id, file, meta) === false) return false;
              setCropping(false);
            }}
          />
        )}

        {rotating && status === 'ready' && image.src && (
          <RotateEditor
            src={resolveImageSrc(image.src) || (image.path ? imageFileUrl(image.path) : '')}
            name={image.name}
            naturalWidth={image.naturalWidth || natural.w || display.width}
            naturalHeight={image.naturalHeight || natural.h || display.height}
            displayWidth={display.width}
            displayHeight={display.height}
            busy={cropSaving}
            initialDrag={initialRotateDrag}
            onCancel={() => {
              setRotating(false);
              setInitialRotateDrag(null);
            }}
            onCommit={async (file, meta) => {
              if (await onCropCommit(image.id, file, meta) === false) return false;
              setRotating(false);
              setInitialRotateDrag(null);
            }}
          />
        )}

        {status === 'ready' && (promptError || image.error) ? (
          <CanvasFailedState
            compact
            kind="image"
            error={promptError || image.error}
            onRetry={promptError ? undefined : () => onRetry(image.id)}
          />
        ) : null}
        {toast && !cropping && !adjusting && !annotating && !rotating && <span className="image-asset-toast nodrag nopan">{toast}</span>}
      </div>

      {selected && status === 'ready' && image.src && !cropping && !adjusting && !annotating && !rotating && (
        <CanvasComposerShell
          ownerId={data.composerOwnerId || image.id}
          expanded={promptExpanded}
          className="image-asset-prompt-composer"
          onSubmit={submitPrompt}
          data-action-ui-id="image-asset-prompt-composer"
        >
          <CanvasComposerHeader
            attachmentsLabel={ian().references}
            addLabel={ian().addReference}
            onAdd={data.referenceResources ? () => setReferencePickerOpen(true) : openCanvasProjectAssets}
            expanded={promptExpanded}
            onExpand={() => setPromptExpanded(value => !value)}
          >
            <CanvasComposerAttachment name={image.name || ian().currentImage} mimeType="image/png" src={resolveImageSrc(image.src)} className="is-source" />
            {linkedAttachments.map(ref => (
              <CanvasComposerAttachment
                key={`${ref.sourceNodeId}:${ref.path}`}
                name={ref.name}
                mimeType={ref.mimeType}
                src={ref.mimeType.startsWith('image/') ? imageFileUrl(ref.path) : undefined}
                className="is-linked"
              />
            ))}
            {extraReferences.map(ref => <CanvasComposerAttachment key={ref.path} name={ref.name} mimeType={ref.mimeType} src={imageFileUrl(ref.path)}><Button type="button" variant="ghost" size="icon" aria-label={ian().removeRefNamed(ref.name)} onClick={() => setExtraReferences(current => current.filter(item => item.path !== ref.path))}><Icon name="close" /></Button></CanvasComposerAttachment>)}
          </CanvasComposerHeader>
          {referencePickerOpen && <ImageReferenceResourcePicker open resources={data.referenceResources || []} onClose={() => setReferencePickerOpen(false)} onUseCanvas={ids => { addReferences((data.referenceResources || []).filter(r => ids.includes(r.id) && r.path).map(r => ({ name: r.name, path: r.path!, mimeType: r.mimeType || 'image/png', size: 0 }))); setReferencePickerOpen(false); }} onUseLibrary={files => uploadReferences(files)} onUpload={files => uploadReferences(Array.from(files || []))} />}
          <div className="minimax-image-prompt-wrap">
            <CompositionSafeTextarea
              value={promptDraft}
              maxLength={7500}
              placeholder={ian().promptPlaceholder}
              aria-label={ian().promptAria}
              onValueChange={setPromptDraft}
              onKeyDown={event => {
                if (event.key !== 'Enter' || event.shiftKey) return;
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
            />
            <span className="minimax-image-prompt-count">{promptDraft.length} / 7500</span>
          </div>
          <div className="minimax-image-toolbar">
            <div className="minimax-image-toolbar-left">
              <label className="minimax-image-chip image-prompt-select-chip">
                <Select aria-label={ian().selectModel} value={promptModel} onChange={event => setPromptModel(event.target.value)}>
                  {!IMAGE_PROMPT_MODELS.some(option => option.value === promptModel) && <option value={promptModel} disabled>{ian().modelUnconfigured(promptModel)}</option>}
                  {IMAGE_PROMPT_MODELS.filter(option => isVisualModelEnabled(option.value)).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </Select>
              </label>
              <span className="minimax-image-divider" aria-hidden="true" />
              <label className="minimax-image-chip image-prompt-select-chip is-ratio">
                <span className="minimax-ratio-icon" aria-hidden="true" style={{ aspectRatio: promptRatio.replace(':', ' / ') }} />
                <Select aria-label={ian().selectRatio} value={promptRatio} onChange={event => setPromptRatio(event.target.value as NonNullable<WorkbenchImage['ratio']>)}>
                  {IMAGE_PROMPT_RATIOS.map(ratio => <option key={ratio} value={ratio}>{ratio}</option>)}
                </Select>
              </label>
              <label className="minimax-image-chip image-prompt-select-chip">
                <Select aria-label={ian().selectResolution} value={promptResolution} onChange={event => setPromptResolution(event.target.value as NonNullable<WorkbenchImage['resolution']>)}>
                  {IMAGE_PROMPT_RESOLUTIONS.map(resolution => <option key={resolution} value={resolution}>{resolution}</option>)}
                </Select>
              </label>
              <span className="minimax-image-divider" aria-hidden="true" />
              <label className="minimax-image-chip image-prompt-select-chip is-count">
                <span aria-hidden="true">×</span>
                <Select aria-label={ian().generateCount} value={promptCount} onChange={event => setPromptCount(Number(event.target.value))}>
                  {[1, 2, 3, 4].map(count => <option key={count} value={count}>{count}</option>)}
                </Select>
              </label>
            </div>
            <div className="minimax-image-toolbar-right">
              <Button type="submit" variant="primary" size="icon" className="minimax-image-submit" disabled={!canSubmitPrompt} aria-busy={promptSubmitting} aria-label={ian().generateImage} title={canSubmitPrompt ? ian().generateImage : ian().needPrompt}>
                {promptSubmitting ? <span className="minimax-image-submit-spinner" aria-hidden="true" /> : <ArrowUp size={16} strokeWidth={2.2} aria-hidden="true" />}
              </Button>
            </div>
          </div>
        </CanvasComposerShell>
      )}
    </article>
  );
}

export const ImageAssetNode = React.memo(ImageAssetNodeComponent,
  (previous, next) => previous.data === next.data && previous.selected === next.selected);

export function buildImageNode(args: {
  image: WorkbenchImage;
  toast?: string;
  promptOpen?: boolean;
  cropSaving?: boolean;
  cutoutBusy?: boolean;
  workflowStepBadge?: CanvasWorkflowStepBadgeInfo;
  linkedAttachments?: CanvasLinkedAttachment[];
  callbacks: Omit<ImageAssetData, 'image' | 'toast' | 'promptOpen' | 'cropSaving' | 'cutoutBusy' | 'workflowStepBadge' | 'linkedAttachments'>;
}): Node<ImageAssetData> {
  return {
    id: args.image.id,
    type: 'imageAsset',
    position: { x: args.image.x, y: args.image.y },
    parentId: args.image.groupId,
    draggable: true,
    selectable: true,
    dragHandle: '.image-asset-frame',
    data: {
      image: args.image,
      toast: args.toast,
      promptOpen: args.promptOpen,
      cropSaving: args.cropSaving,
      cutoutBusy: args.cutoutBusy,
      ...(args.workflowStepBadge ? { workflowStepBadge: args.workflowStepBadge } : {}),
      ...(args.linkedAttachments?.length ? { linkedAttachments: args.linkedAttachments } : {}),
      ...args.callbacks,
    },
  };
}
