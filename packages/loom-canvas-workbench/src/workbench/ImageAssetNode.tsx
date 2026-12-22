"use client";
import { CanvasFailedState } from "./CanvasFailedState";
import { isVisualModelEnabled, resolveImageEditVisualModel } from "./visual-model-routing";
import { useCanvasImageModels } from "../platform/media-catalog";
import {
  Crop,
  FileText,
  Link2,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Wand2,
} from "lucide-react";
import { CanvasCardMoreMenu } from "./CanvasCardMoreMenu";
import { CanvasExportButton } from "./CanvasExportButton";
import { CanvasSaveAssetButton } from "./CanvasSaveAssetButton";
import { ian } from "../locales/image-asset-node";
import { cr } from "../locales/canvas-remainder";

import React from "react";
import {
  ImageReferenceResourcePicker,
  type CanvasReferenceResource,
} from "./ImageReferenceResourcePicker";
import type { CanvasResultSnapshot } from "@designpod/canvas-contracts";
import {
  isCanvasCardAspectMismatched,
  resolveImageAspectSize,
} from "@designpod/canvas-contracts/canvas-layout";
import { pasteImageReferences } from "./canvas-file-import";
import { CanvasPreviewImage } from "./CanvasPreviewImage";
import { CanvasGeneratingWave } from "./CanvasGeneratingWave";
import {
  Button,
  RichInlineImageChip,
  RichInlinePillChip,
  RichInlineSurface,
} from "@designpod/canvas-components";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { projectScopedUrl, projectFileUrl } from "../platform/api-base";
import { useCanvasLocale } from "../platform/canvas-locale";
import { setImageGroupHot, scheduleClearImageGroupHot } from "./imageGroupHot";
import CropEditor from "./crop/CropEditor";
import RotateEditor from "./rotate/RotateEditor";
import { RotateCornerTriggers } from "./rotate/RotateCornerTriggers";
import type { InitialRotateDrag } from "./rotate/rotate-geometry";
import ImageAdjustOverlay from "./ImageAdjustOverlay";
import ImageEditorView from "./ImageEditorView";
import type { CanvasNodeCreationKind } from "./canvas-node-catalog";
import { excludedCanvasDownstreamKinds } from "./canvas-node-catalog";
import { CanvasNodeSourceHandle } from "./CanvasNodeSourceHandle";
import { CanvasNodeActions } from "./CanvasNodeActions";
import {
  CanvasWorkflowStepBadge,
  type CanvasWorkflowStepBadgeInfo,
  resolveWorkflowStepFailure,
} from "./CanvasWorkflowStepBadge";
import {
  linkedAttachmentsFingerprint,
  type CanvasLinkedAttachment,
} from "./canvas-linked-attachments";
import { useRegisterCascadeRunner } from "./canvas-cascade-refresh";
import { openCanvasProjectAssets } from "./CanvasComposerChrome";
import { CanvasCardComposer } from "./CanvasCardComposer";
import { ImageGenerationOptionControls } from "./ImageGenerationOptionControls";
import { useInlineAttachmentEditor } from "./useInlineCanvasTokens";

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
  width?: number;
  height?: number;
  status?: "ready" | "generating" | "failed";
  generatingStartedAt?: number;
  taskId?: string;
  slotId?: string;
  ratio?: "1:1" | "2:3" | "3:2" | "3:4" | "4:3" | "4:5" | "5:4" | "9:16" | "16:9" | "21:9";
  model?: string;
  variant?: string;
  outputIndex?: number;
  prompt?: string;
  negativePrompt?: string;
  resolution?: "2K" | "4K";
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
  assetKind?: "generated" | "cutout";
  /** Media-task id while this source is being cut out or while its derivative is pending. */
  cutoutTaskId?: string;
  /** Deterministic fingerprint of upstream data-edge attachments when this image last generated. */
  lastGeneratedInputsHash?: string;
  /** Source node id retained by a transparent-background derivative. */
  cutoutSourceImageId?: string;
  /** True while placed by a workflow flow before its image step has generated output. */
  workflowPending?: boolean;
  /** Canvas layout zone tag persisted for Moodboard vs. Creation separation. */
  chatSyncZone?: "creation" | "moodboard";
  source?: string;
};

const RATIO_SIZE: Record<
  NonNullable<WorkbenchImage["ratio"]>,
  { width: number; height: number }
> = {
  "1:1": { width: 320, height: 320 },
  "2:3": { width: 240, height: 360 },
  "3:2": { width: 420, height: 280 },
  "3:4": { width: 270, height: 360 },
  "4:3": { width: 420, height: 315 },
  "4:5": { width: 288, height: 360 },
  "5:4": { width: 400, height: 320 },
  "9:16": { width: 203, height: 360 },
  "16:9": { width: 420, height: 236 },
  "21:9": { width: 462, height: 198 },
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
  onAddConnectedNode: (
    sourceId: string,
    kind: ImageConnectedNodeKind,
    origin: ImageConnectedNodeOrigin,
  ) => void;
  /** 画布内裁剪完成：直接用裁剪结果替换本节点图片 */
  onCropCommit: (
    id: string,
    file: File,
    meta: { width: number; height: number },
  ) => boolean | void | Promise<boolean | void>;
  /** 标注属于派生版本：保留原图，在右侧创建新图片并连线。 */
  onAnnotationCommit: (
    id: string,
    file: File,
    meta: { width: number; height: number },
  ) => boolean | void | Promise<boolean | void>;
};

export type ContinueGenerateParams = {
  references?: Array<{
    name: string;
    path: string;
    mimeType: string;
    size: number;
    content?: string;
    sourceNodeId?: string;
    validationError?: string;
  }>;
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
  storyboardEntryMode?: "generate";
  title?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional storyboard seed when a shot materializes into an image generator. */
  prompt?: string;
  attachments?: Array<{ name: string; path: string; size: number; mimeType: string }>;
  imageRatio?: "1:1" | "2:3" | "3:2" | "3:4" | "4:3" | "4:5" | "5:4" | "9:16" | "16:9" | "21:9";
};

const IMAGE_PROMPT_RATIOS = [
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
] as const;
const IMAGE_PROMPT_RESOLUTIONS = ["2K", "4K"] as const;

export function CropIcon() {
  return <Crop size={18} strokeWidth={1.75} aria-hidden="true" />;
}

export function AnnotateIcon() {
  return <Pencil size={18} strokeWidth={1.75} aria-hidden="true" />;
}

export function AdjustIcon() {
  return <SlidersHorizontal size={18} strokeWidth={1.75} aria-hidden="true" />;
}

export function RotateIcon() {
  return <RotateCw size={18} strokeWidth={1.75} aria-hidden="true" />;
}

export function CutoutIcon() {
  return <Wand2 size={18} strokeWidth={1.75} aria-hidden="true" />;
}

export function ChatAddIcon() {
  return <MessageSquarePlus size={18} strokeWidth={1.75} aria-hidden="true" />;
}

export function imageFileUrl(path: string, version?: string | number) {
  const base = projectFileUrl(path);
  return version === undefined || base.startsWith("blob:")
    ? base
    : `${base}${base.includes("?") ? "&" : "?"}v=${encodeURIComponent(String(version))}`;
}

/**
 * 修正持久化在画布状态里的历史 `image.src`。
 *
 * 早期版本把裸 `/api/files?path=...` 直接写进了 canvas state。
 * 代码侧已统一走 `imageFileUrl`，但**存量数据无法回溯**，故渲染前兜一层。
 * `projectScopedUrl` 幂等：已是项目作用域或绝对 URL 都原样返回。
 */
export function resolveImageSrc(src: string | undefined): string {
  if (!src) return "";
  if (/^(https?:|data:|blob:)/i.test(src)) return src;
  return projectScopedUrl(src);
}

function ImageAssetNodeComponent({ data, selected }: NodeProps<Node<ImageAssetData>>) {
  const isZh = useCanvasLocale() === "zh-CN";
  const {
    image,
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
  const wfStep = resolveWorkflowStepFailure(data.workflowStepBadge);
  const status =
    image.status === "generating" || wfStep.running
      ? "generating"
      : image.status === "failed" || wfStep.failed
        ? "failed"
        : "ready";
  // Imported inspiration may carry a seed prompt. Preserve generation controls
  // for results and for existing work with attached inputs.
  const material =
    image.chatSyncZone === "moodboard" &&
    !image.assetKind &&
    !image.taskId &&
    !image.sourceInstanceId &&
    !image.parentImageId &&
    !image.parentGroupId &&
    !image.generationDraft?.references?.length &&
    !data.linkedAttachments?.length;
  const canRetryImageTask = Boolean(
    (image.assetKind === "cutout" && image.cutoutSourceImageId) || (image.taskId && image.slotId),
  );
  const retryHandler = wfStep.onRetry ?? (canRetryImageTask ? () => onRetry(image.id) : undefined);
  const [cropping, setCropping] = React.useState(false);
  const [adjusting, setAdjusting] = React.useState(false);
  const [annotating, setAnnotating] = React.useState(false);
  const [rotating, setRotating] = React.useState(false);
  const [initialRotateDrag, setInitialRotateDrag] = React.useState<InitialRotateDrag | null>(null);
  const [promptDraft, setPromptDraft] = React.useState(
    image.generationDraft?.prompt ?? image.prompt ?? "",
  );
  const [referencePickerOpen, setReferencePickerOpen] = React.useState(false);
  const [extraReferences, setExtraReferences] = React.useState<
    NonNullable<ContinueGenerateParams["references"]>
  >(image.generationDraft?.references || []);
  const [promptSubmitting, setPromptSubmitting] = React.useState(false);
  const [promptError, setPromptError] = React.useState("");
  React.useEffect(() => {
    setPromptError("");
  }, [image.id]);
  React.useEffect(() => {
    if (!selected) {
      setCropping(false);
      setAdjusting(false);
      setAnnotating(false);
      setRotating(false);
      setInitialRotateDrag(null);
    }
  }, [selected]);
  const addReferences = (references: NonNullable<ContinueGenerateParams["references"]>) =>
    setExtraReferences((current) => [
      ...new Map([...current, ...references].map((ref) => [ref.path, ref])).values(),
    ]);
  const uploadReferences = async (files: readonly File[]) => {
    try {
      if (!data.onUploadReference) throw new Error(ian().uploadUnsupported);
      if (files.some((file) => !file.type.startsWith("image/")))
        throw new Error(ian().pickImageRef);
      const refs = await Promise.all(
        files.map(async (file) => ({
          ...(await data.onUploadReference!(file)),
          name: file.name,
          mimeType: file.type,
          size: file.size,
        })),
      );
      addReferences(refs);
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error : new Error(ian().uploadFailed);
      setPromptError(reason.message);
      throw reason;
    }
  };
  const IMAGE_PROMPT_MODELS = useCanvasImageModels();
  const [promptModel, setPromptModel] = React.useState(() =>
    resolveImageEditVisualModel(image.generationDraft?.models[0] || image.model),
  );
  React.useEffect(() => {
    if (!IMAGE_PROMPT_MODELS.length) return;
    if (!isVisualModelEnabled(promptModel)) {
      setPromptModel(resolveImageEditVisualModel(promptModel));
    }
  }, [IMAGE_PROMPT_MODELS, promptModel]);
  const [promptRatio, setPromptRatio] = React.useState<NonNullable<WorkbenchImage["ratio"]>>(
    (image.generationDraft?.ratios[0] as WorkbenchImage["ratio"]) || image.ratio || "1:1",
  );
  const [promptResolution, setPromptResolution] = React.useState<
    NonNullable<WorkbenchImage["resolution"]>
  >(
    (image.generationDraft?.resolution as WorkbenchImage["resolution"]) || image.resolution || "2K",
  );
  const [promptCount, setPromptCount] = React.useState(image.generationDraft?.count || 1);
  const [promptExpanded, setPromptExpanded] = React.useState(false);
  const [natural, setNatural] = React.useState({
    w: image.naturalWidth || 0,
    h: image.naturalHeight || 0,
  });

  const resolvedImageSrc = image.path ? imageFileUrl(image.path) : resolveImageSrc(image.src);

  React.useEffect(() => {
    setNatural({ w: image.naturalWidth || 0, h: image.naturalHeight || 0 });
  }, [resolvedImageSrc, image.naturalWidth, image.naturalHeight]);

  const display = React.useMemo(() => {
    if (data.displaySize) return data.displaySize;
    const hasStoredSize =
      typeof image.width === "number" &&
      Number.isFinite(image.width) &&
      image.width > 0 &&
      typeof image.height === "number" &&
      Number.isFinite(image.height) &&
      image.height > 0;
    if (status === "ready" && natural.w > 0 && natural.h > 0) {
      if (
        hasStoredSize &&
        !isCanvasCardAspectMismatched(image.width, image.height, natural.w, natural.h)
      ) {
        return { width: Math.round(image.width!), height: Math.round(image.height!) };
      }
      return getImageDisplaySize(natural.w, natural.h);
    }
    const ratioSize = image.ratio
      ? (RATIO_SIZE[image.ratio] ?? resolveImageAspectSize(image.ratio))
      : undefined;
    if (
      ratioSize &&
      (!hasStoredSize ||
        isCanvasCardAspectMismatched(image.width, image.height, ratioSize.width, ratioSize.height))
    ) {
      return ratioSize;
    }
    if (hasStoredSize) {
      return { width: Math.round(image.width!), height: Math.round(image.height!) };
    }
    return getImageDisplaySize(natural.w, natural.h);
  }, [data.displaySize, image.height, image.ratio, image.width, natural, status]);

  const lastDraft = React.useRef(
    JSON.stringify({
      prompt: promptDraft,
      models: [promptModel],
      ratios: [promptRatio],
      resolution: promptResolution,
      count: promptCount,
      references: extraReferences,
    }),
  );
  // Persist user edits only. Mounting a new image must not mutate its history snapshot.
  React.useEffect(() => {
    const draft = {
      prompt: promptDraft,
      models: [promptModel],
      ratios: [promptRatio],
      resolution: promptResolution,
      count: promptCount,
      references: extraReferences,
    };
    const serialized = JSON.stringify(draft);
    if (serialized === lastDraft.current) return;
    lastDraft.current = serialized;
    if (serialized !== JSON.stringify(image.generationDraft)) data.onDraftChange?.(image.id, draft);
  }, [
    promptDraft,
    promptModel,
    promptRatio,
    promptResolution,
    promptCount,
    extraReferences,
    image.id,
    image.generationDraft,
    data.onDraftChange,
  ]);

  const linkedAttachments = React.useMemo(
    () => (data.linkedAttachments || []).filter((item) => !item.validationError),
    [data.linkedAttachments],
  );
  const inlineRefEntries = React.useMemo(() => {
    const entries: Array<{
      id: string;
      name: string;
      path: string;
      mimeType: string;
      isImage: boolean;
      locked: boolean;
      source: "self" | "linked" | "extra";
    }> = [];
    const seen = new Set<string>();
    const seenPaths = new Set<string>();
    const hasOtherImageRef = Boolean(
      image.path &&
        (linkedAttachments.some(
          (ref) => ref.mimeType.startsWith("image/") && ref.path !== image.path,
        ) ||
          extraReferences.some(
            (ref) => ref.mimeType.startsWith("image/") && ref.path !== image.path,
          )),
    );
    // Match generateVisualFromImage ordering: when additional image refs exist, show the
    // current image first as locked Image1 so extra refs align 1:1 with 圖2, 圖3, etc.
    if (hasOtherImageRef && image.path) {
      const selfId = `self:${image.path}`;
      seen.add(selfId);
      seenPaths.add(image.path);
      entries.push({
        id: selfId,
        name: image.name || ian().currentImage,
        path: image.path,
        mimeType: "image/*",
        isImage: true,
        locked: true,
        source: "self",
      });
    }
    for (const ref of linkedAttachments) {
      if (hasOtherImageRef && seenPaths.has(ref.path)) continue;
      const id = `linked:${ref.sourceNodeId}:${ref.path}`;
      if (seen.has(id)) continue;
      seen.add(id);
      if (ref.path) seenPaths.add(ref.path);
      entries.push({
        id,
        name: ref.name,
        path: ref.path,
        mimeType: ref.mimeType,
        isImage: ref.mimeType.startsWith("image/"),
        locked: true,
        source: "linked",
      });
    }
    for (const ref of extraReferences) {
      if (hasOtherImageRef && seenPaths.has(ref.path)) continue;
      const id = `extra:${ref.path}`;
      if (seen.has(id)) continue;
      seen.add(id);
      if (ref.path) seenPaths.add(ref.path);
      entries.push({
        id,
        name: ref.name,
        path: ref.path,
        mimeType: ref.mimeType,
        isImage: ref.mimeType.startsWith("image/"),
        locked: false,
        source: "extra",
      });
    }
    return entries;
  }, [image.name, image.path, linkedAttachments, extraReferences]);

  const inlineRefById = React.useMemo(
    () => new Map(inlineRefEntries.map((entry) => [entry.id, entry])),
    [inlineRefEntries],
  );
  const inlineItems = React.useMemo(
    () =>
      inlineRefEntries.map((entry) => ({
        id: entry.id,
        kind: (entry.isImage ? "image" : "pill") as "image" | "pill",
        locked: entry.locked,
        pinToStart: entry.source === "self",
      })),
    [inlineRefEntries],
  );

  const handleRemoveInlineRef = React.useCallback((id: string) => {
    if (!id.startsWith("extra:")) return;
    const targetPath = id.slice("extra:".length);
    setExtraReferences((current) => current.filter((item) => item.path !== targetPath));
  }, []);

  const inlineEditor = useInlineAttachmentEditor({
    ownerKey: image.id,
    externalText: promptDraft,
    items: inlineItems,
    onTextChange: setPromptDraft,
    onRemoveItem: handleRemoveInlineRef,
    indexPrefix: isZh ? "图" : "Image",
    commitDebounceMs: 160,
  });

  const inlineImageOrder = React.useMemo(() => {
    const order = new Map<string, number>();
    let n = 0;
    for (const tok of inlineEditor.tokens) {
      if (tok.kind === "image") {
        n += 1;
        order.set(tok.id, n);
      }
    }
    return order;
  }, [inlineEditor.tokens]);

  const imageModelOptions = React.useMemo(() => {
    const enabled = IMAGE_PROMPT_MODELS.filter((option) => isVisualModelEnabled(option.value));
    if (enabled.some((option) => option.value === promptModel)) return enabled;
    return [{ value: promptModel, label: ian().modelUnconfigured(promptModel) }, ...enabled];
  }, [IMAGE_PROMPT_MODELS, promptModel]);

  const currentInputsHash = linkedAttachmentsFingerprint(data.linkedAttachments);
  const upstreamUpdated = Boolean(
    status === "ready" &&
      image.lastGeneratedInputsHash &&
      currentInputsHash &&
      image.lastGeneratedInputsHash !== currentInputsHash,
  );
  const canSubmitPrompt = Boolean(
    !promptSubmitting && (promptDraft.trim() || linkedAttachments.length > 0),
  );

  async function runGeneratePrompt(promptOverride?: string) {
    const flushedDraft =
      promptOverride === undefined ? inlineEditor.flushPendingTextChange() : promptDraft;
    const resolvedPrompt = (promptOverride ?? flushedDraft).trim();
    if (promptSubmitting || (!resolvedPrompt && linkedAttachments.length === 0)) return;
    setPromptSubmitting(true);
    setPromptError("");
    try {
      await onGenerate(image.id, {
        references: [...linkedAttachments, ...extraReferences],
        models: [promptModel],
        count: promptCount,
        ratios: [promptRatio],
        resolution: promptResolution,
        prompt: resolvedPrompt,
      });
      if (promptOverride === undefined) setPromptDraft("");
    } catch (error) {
      setPromptError(error instanceof Error ? error.message : ian().generateFailed);
    } finally {
      setPromptSubmitting(false);
    }
  }

  async function submitPrompt(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    inlineEditor.flushPendingTextChange();
    await runGeneratePrompt();
  }

  useRegisterCascadeRunner(image.id, {
    title: () => image.name || ian().generateImage,
    trigger: () => runGeneratePrompt(promptDraft.trim() || image.prompt?.trim() || ""),
    isRunning: () => status === "generating" || promptSubmitting,
    isStale: () => upstreamUpdated,
    canRun: () =>
      !material &&
      status === "ready" &&
      !promptSubmitting &&
      (Boolean(promptDraft.trim() || image.prompt?.trim()) || linkedAttachments.length > 0),
  });

  const canEdit = status === "ready" && !cropping && !adjusting && !annotating && !rotating;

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
      className={`image-asset-node is-${status} ${material ? "is-material" : ""} ${selected ? "is-selected" : ""} ${grouped ? "is-grouped" : ""}`}
      style={{ width: display.width }}
      onPointerEnter={markGroupHot}
      onPointerLeave={scheduleGroupCold}
    >
      <CanvasWorkflowStepBadge info={data.workflowStepBadge} />
      {upstreamUpdated && !grouped && (
        <button
          type="button"
          className="canvas-upstream-stale-badge nodrag nopan"
          style={{ position: "absolute", top: -28, right: 0, zIndex: 5 }}
          title={cr().upstreamUpdatedHint}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            void runGeneratePrompt(promptDraft.trim() || image.prompt?.trim() || "");
          }}
        >
          <RefreshCw size={11} strokeWidth={2} aria-hidden="true" />
          <span>{cr().upstreamUpdated}</span>
        </button>
      )}
      <Handle type="target" position={Position.Left} className="node-handle" />
      {/* 所有卡片操作统一在点击选中后显示：就绪图片用顶部胶囊栏，空/生成态选中后用 CanvasNodeActions，失败态保持干净无右上角浮层。 */}
      {!grouped && selected && status !== "ready" && status !== "failed" && (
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
          excludedKinds={excludedCanvasDownstreamKinds("image")}
          onAddNode={(kind) =>
            onAddConnectedNode(image.id, kind, {
              x: image.x,
              y: image.y,
              width: display.width,
              height: display.height,
              ...(material && kind === "image"
                ? { prompt: promptDraft, imageRatio: image.ratio }
                : {}),
            })
          }
        />
      )}

      <div
        className="image-asset-frame"
        data-image-drop-target={!material && canEdit ? image.id : undefined}
        style={{ width: display.width, height: display.height }}
      >
        {(status === "ready" || (status === "generating" && Boolean(resolvedImageSrc))) &&
        resolvedImageSrc ? (
          <CanvasPreviewImage
            className="image-asset-media"
            previewSize={Math.max(display.width, display.height)}
            original={!image.naturalWidth || !image.naturalHeight}
            loading="lazy"
            decoding="async"
            src={resolvedImageSrc}
            alt={image.name}
            draggable={false}
            onLoad={(event) => {
              const w = event.currentTarget.naturalWidth;
              const h = event.currentTarget.naturalHeight;
              if (w && h && (w !== natural.w || h !== natural.h)) setNatural({ w, h });
              if (
                w &&
                h &&
                (w !== image.naturalWidth ||
                  h !== image.naturalHeight ||
                  isCanvasCardAspectMismatched(image.width, image.height, w, h))
              ) {
                data.onNaturalSize?.(w, h);
              }
            }}
          />
        ) : status === "generating" ? (
          <CanvasGeneratingWave
            variant="create"
            label={[
              ian().generating,
              image.variant,
              image.model,
              image.outputIndex ? ian().outputIndex(image.outputIndex) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        ) : image.workflowPending && status !== "failed" ? (
          <div className="image-generation-state">
            <strong>{image.name || (isZh ? "画布产物 · 图片" : "Canvas output · Image")}</strong>
            <span>
              {image.prompt
                ? image.prompt.slice(0, 72)
                : isZh
                  ? "等待上游步骤完成后自动生成图片"
                  : "Waiting for upstream step to generate image"}
            </span>
          </div>
        ) : (
          <CanvasFailedState
            kind="image"
            error={image.error || wfStep.error || ian().generateFailedBody}
            retryLabel={wfStep.onRetry ? (isZh ? "重试此步" : "Retry step") : undefined}
            onRetry={retryHandler}
          />
        )}

        {Boolean(resolvedImageSrc) && (status === "generating" || cutoutBusy) ? (
          <CanvasGeneratingWave
            variant="revise"
            label={cutoutBusy ? ian().cuttingOut : ian().generating}
          />
        ) : null}

        {selected && canEdit && (
          <>
            <RotateCornerTriggers
              disabled={Boolean(cropSaving)}
              onStartDrag={(drag) => {
                setInitialRotateDrag(drag);
                setRotating(true);
              }}
            />
            <div
              className="image-action-capsule nodrag nopan"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <Button
                variant="ghost"
                className="has-label loom-tooltip"
                data-tooltip={ian().cutoutTitle}
                aria-label={ian().cutout}
                disabled={cutoutBusy}
                onClick={() => onCutout(image.id)}
              >
                <CutoutIcon />
                <span>{cutoutBusy ? ian().cuttingOut : ian().cutout}</span>
              </Button>
              <Button
                variant="ghost"
                className="has-label loom-tooltip"
                data-tooltip={ian().crop}
                aria-label={ian().crop}
                onClick={() => setCropping(true)}
              >
                <CropIcon />
                <span>{ian().crop}</span>
              </Button>
              <Button
                variant="ghost"
                className="has-label loom-tooltip"
                data-tooltip={ian().adjust}
                aria-label={ian().adjust}
                onClick={() => setAdjusting(true)}
              >
                <AdjustIcon />
                <span>{ian().adjust}</span>
              </Button>
              <Button
                variant="ghost"
                className="has-label loom-tooltip"
                data-tooltip={ian().annotate}
                aria-label={ian().annotate}
                onClick={() => setAnnotating(true)}
              >
                <AnnotateIcon />
                <span>{ian().annotate}</span>
              </Button>
              <span className="image-capsule-divider" aria-hidden="true" />
              <Button
                variant="ghost"
                size="icon"
                className="loom-card-ai-btn loom-tooltip"
                data-tooltip={ian().addToChat}
                aria-label={ian().addToChat}
                onClick={() => onAddToChat(image.id)}
              >
                <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />
              </Button>
              <CanvasSaveAssetButton nodeId={image.id} />
              <CanvasExportButton
                testId="image-card-export-btn"
                tooltip={ian().downloadImage}
                ariaLabel={ian().downloadImage}
                onDownload={() => onDownload(image.id)}
              />
              <span className="image-capsule-divider" aria-hidden="true" />
              <CanvasCardMoreMenu
                extraItems={[
                  {
                    id: "rotate-image",
                    label: isZh ? "旋转 90°" : "Rotate 90°",
                    icon: <RotateCw size={14} strokeWidth={1.75} aria-hidden="true" />,
                    disabled: Boolean(cropSaving),
                    onSelect: () => {
                      setInitialRotateDrag(null);
                      setRotating(true);
                    },
                  },
                ]}
                onDuplicate={!grouped ? () => onDuplicate(image.id) : undefined}
                onRemove={!grouped ? () => onRemove(image.id) : undefined}
              />
            </div>
          </>
        )}

        {adjusting && status === "ready" && resolvedImageSrc && (
          <ImageAdjustOverlay
            src={resolvedImageSrc}
            name={image.name}
            busy={cropSaving}
            onCancel={() => setAdjusting(false)}
            onCommit={async (file, meta) => {
              await onCropCommit(image.id, file, meta);
              setAdjusting(false);
            }}
          />
        )}

        {annotating && status === "ready" && resolvedImageSrc && (
          <ImageEditorView
            presentation="inline"
            src={resolvedImageSrc}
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

        {cropping && status === "ready" && resolvedImageSrc && (
          <CropEditor
            src={resolvedImageSrc}
            name={image.name}
            naturalWidth={image.naturalWidth || natural.w || display.width}
            naturalHeight={image.naturalHeight || natural.h || display.height}
            displayWidth={display.width}
            displayHeight={display.height}
            busy={cropSaving}
            onCancel={() => setCropping(false)}
            onCommit={async (file, meta) => {
              if ((await onCropCommit(image.id, file, meta)) === false) return false;
              setCropping(false);
            }}
          />
        )}

        {rotating && status === "ready" && resolvedImageSrc && (
          <RotateEditor
            src={resolvedImageSrc}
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
              if ((await onCropCommit(image.id, file, meta)) === false) return false;
              setRotating(false);
              setInitialRotateDrag(null);
            }}
          />
        )}

        {status === "ready" && (promptError || image.error || wfStep.error) ? (
          <CanvasFailedState
            compact
            kind="image"
            error={promptError || image.error || wfStep.error}
            retryLabel={
              !promptError && wfStep.onRetry ? (isZh ? "重试此步" : "Retry step") : undefined
            }
            onRetry={promptError ? undefined : retryHandler}
          />
        ) : null}
      </div>

      {!material && selected && canEdit && resolvedImageSrc && (
        <CanvasCardComposer
          ownerId={data.composerOwnerId || image.id}
          variant="image"
          expanded={promptExpanded}
          onToggleExpand={() => setPromptExpanded((value) => !value)}
          className="image-asset-prompt-composer"
          dataActionUiId="image-asset-prompt-composer"
          onSubmit={submitPrompt}
          editor={
            <>
              <RichInlineSurface
                editorRef={inlineEditor.editorRef}
                value={inlineEditor.richValue}
                tokens={inlineEditor.tokens}
                maxLength={7500}
                disabled={promptSubmitting}
                placeholder={ian().promptPlaceholder}
                ariaLabel={ian().promptAria}
                className="loom-card-composer-editor"
                onChange={inlineEditor.handleEditorChange}
                onPaste={(event) => {
                  if (!promptSubmitting) pasteImageReferences(event, uploadReferences);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.closest("form")?.requestSubmit();
                  }
                }}
                renderToken={(token, { focusCaret }) => {
                  const ref = inlineRefById.get(token.id);
                  if (!ref) return null;
                  if (ref.isImage) {
                    const idx = inlineImageOrder.get(token.id);
                    const chipTitle =
                      ref.source === "self"
                        ? ref.name === ian().currentImage
                          ? ian().currentImage
                          : `${ian().currentImage} · ${ref.name}`
                        : ref.source === "linked"
                          ? `${ref.name} · ${cr().linkedChipLockedHint}`
                          : ref.name;
                    return (
                      <RichInlineImageChip
                        src={imageFileUrl(ref.path)}
                        alt={ref.name}
                        badge={idx ? (isZh ? `图${idx}` : `Image${idx}`) : undefined}
                        title={chipTitle}
                        onFocusEdge={(side) =>
                          focusCaret(side === "before" ? token.start : token.end)
                        }
                        onRemove={
                          !ref.locked ? () => inlineEditor.removeItemById(token.id) : undefined
                        }
                        removeLabel={ian().removeRefNamed(ref.name)}
                      />
                    );
                  }
                  return (
                    <RichInlinePillChip
                      label={ref.name}
                      icon={
                        ref.locked ? (
                          <Link2 size={13} strokeWidth={1.75} />
                        ) : (
                          <FileText size={13} strokeWidth={1.75} />
                        )
                      }
                      title={ref.locked ? `${ref.name} · ${cr().linkedChipLockedHint}` : ref.name}
                      onFocusEdge={(side) =>
                        focusCaret(side === "before" ? token.start : token.end)
                      }
                      onRemove={
                        !ref.locked ? () => inlineEditor.removeItemById(token.id) : undefined
                      }
                      removeLabel={ian().removeRefNamed(ref.name)}
                    />
                  );
                }}
              />
              {referencePickerOpen && (
                <ImageReferenceResourcePicker
                  open
                  resources={data.referenceResources || []}
                  onClose={() => setReferencePickerOpen(false)}
                  onUseCanvas={(ids) => {
                    addReferences(
                      (data.referenceResources || [])
                        .filter((r) => ids.includes(r.id) && r.path)
                        .map((r) => ({
                          name: r.name,
                          path: r.path!,
                          mimeType: r.mimeType || "image/png",
                          size: 0,
                        })),
                    );
                    setReferencePickerOpen(false);
                  }}
                  onUseLibrary={(files) => uploadReferences(files)}
                  onUpload={(files) => uploadReferences(Array.from(files || []))}
                />
              )}
            </>
          }
          showAddButton
          addLabel={ian().addReference}
          addDisabled={promptSubmitting}
          onAddPointerDown={inlineEditor.captureSelection}
          onAdd={
            data.referenceResources ? () => setReferencePickerOpen(true) : openCanvasProjectAssets
          }
          toolbarLeft={
            <ImageGenerationOptionControls
              model={promptModel}
              modelOptions={imageModelOptions}
              ratio={promptRatio}
              ratioOptions={IMAGE_PROMPT_RATIOS}
              selectedRatios={[promptRatio]}
              resolution={promptResolution}
              resolutionOptions={IMAGE_PROMPT_RESOLUTIONS}
              onModelChange={setPromptModel}
              onRatioChange={(ratio) =>
                setPromptRatio(ratio as NonNullable<WorkbenchImage["ratio"]>)
              }
              onResolutionChange={(resolution) =>
                setPromptResolution(resolution as NonNullable<WorkbenchImage["resolution"]>)
              }
              count={promptCount}
              onCountChange={setPromptCount}
            />
          }
          charCount={inlineEditor.visibleCharCount}
          maxLength={7500}
          submitDisabled={!canSubmitPrompt}
          submitBusy={promptSubmitting}
          submitLabel={ian().generateImage}
          submitTitle={canSubmitPrompt ? ian().generateImage : ian().needPrompt}
          submitButtonClassName="minimax-image-submit"
        />
      )}
    </article>
  );
}

export const ImageAssetNode = React.memo(
  ImageAssetNodeComponent,
  (previous, next) => previous.data === next.data && previous.selected === next.selected,
);

export function buildImageNode(args: {
  image: WorkbenchImage;
  promptOpen?: boolean;
  cropSaving?: boolean;
  cutoutBusy?: boolean;
  workflowStepBadge?: CanvasWorkflowStepBadgeInfo;
  linkedAttachments?: CanvasLinkedAttachment[];
  callbacks: Omit<
    ImageAssetData,
    "image" | "promptOpen" | "cropSaving" | "cutoutBusy" | "workflowStepBadge" | "linkedAttachments"
  >;
}): Node<ImageAssetData> {
  return {
    id: args.image.id,
    type: "imageAsset",
    position: { x: args.image.x, y: args.image.y },
    parentId: args.image.groupId,
    draggable: true,
    selectable: true,
    dragHandle: ".image-asset-frame",
    data: {
      image: args.image,
      promptOpen: args.promptOpen,
      cropSaving: args.cropSaving,
      cutoutBusy: args.cutoutBusy,
      ...(args.workflowStepBadge ? { workflowStepBadge: args.workflowStepBadge } : {}),
      ...(args.linkedAttachments?.length ? { linkedAttachments: args.linkedAttachments } : {}),
      ...args.callbacks,
    },
  };
}
