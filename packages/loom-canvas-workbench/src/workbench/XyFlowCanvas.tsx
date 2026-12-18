"use client";

import {
  Button,
  RichInlineImageChip,
  RichInlinePillChip,
  RichInlineSurface,
} from "@designpod/canvas-components";
import type {
  ParsedFigmaClipboardPayload,
  ParsedFigmaShareUrl,
  ProjectFileDragPayload,
} from "@designpod/canvas-contracts";
import {
  extractFigmaClipboardPayload,
  IMAGE_GENERATION_RATIOS,
  IMAGE_GENERATION_RESOLUTIONS,
  INSPIRATION_DRAG_MIME,
  INSPIRATION_DROP_EVENT,
  PERSONAL_ASSET_DRAG_MIME,
  PERSONAL_ASSET_DROP_EVENT,
  PROJECT_FILE_DRAG_MIME,
  parseFigmaShareUrl,
  parseProjectFileDragPayload,
} from "@designpod/canvas-contracts";
import type {
  Connection,
  Edge,
  EdgeChange,
  Node,
  NodeProps,
  OnNodeDrag,
  OnNodesChange,
  OnSelectionChangeParams,
  Viewport as RFViewport,
} from "@xyflow/react";
import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  Handle,
  MarkerType,
  NodeToolbar,
  PanOnScrollMode,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useNodeConnections,
  useNodesState,
  useReactFlow,
  useStore,
  useUpdateNodeInternals,
  ViewportPortal,
} from "@xyflow/react";
import {
  Clock,
  Download,
  FileText,
  Image as ImageIcon,
  ImagePlus,
  Lock,
  Paperclip,
  RotateCw,
  Send,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { cr } from "../locales/canvas-remainder";
import { xy } from "../locales/xyflow-canvas";
import { getCanvasHostContext } from "../platform/api-base";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "../platform/canvas-event-bus";
import { useCanvasMediaCatalog } from "../platform/media-catalog";
import { useCanvasUiHost } from "../platform/ui-host";
import { AdaptiveCanvasBackground } from "./AdaptiveCanvasBackground";
import { CanvasAddNodeMenu } from "./CanvasAddNodeMenu";
import addMenuStyles from "./CanvasAddNodeMenu.module.css";
import { CanvasCardMoreMenu } from "./CanvasCardMoreMenu";
import type { CanvasContextMenuItem } from "./CanvasContextMenu";
import { CanvasContextMenu } from "./CanvasContextMenu";
import { CanvasEmptyState } from "./CanvasEmptyState";
import { CanvasGeneratingWave } from "./CanvasGeneratingWave";
import { CanvasMiniMap } from "./CanvasMiniMap";
import { CanvasGroupMemberActionProvider } from "./CanvasNodeActions";
import { CanvasPreviewImage } from "./CanvasPreviewImage";
import {
  CanvasConnectionLine,
  CanvasEdgeActions,
  CanvasReferenceEdge,
} from "./CanvasReferenceEdge";
import { CanvasSaveAssetButton } from "./CanvasSaveAssetButton";
import type {
  CanvasCascadeController,
  CascadeNodeRunner,
  CascadeRunProgress,
} from "./canvas-cascade-refresh";
import {
  CanvasCascadeContext,
  planDownstreamCascade,
  useRegisterCascadeRunner,
} from "./canvas-cascade-refresh";
import {
  CANVAS_CLIPBOARD_MARKER,
  type CanvasClipboardSnapshot,
  captureCanvasClipboardSnapshot,
} from "./canvas-clipboard";
import { buildCanvasContextMenuItems } from "./canvas-context-menu-items";
import {
  executeCanvasNodeDeletion,
  executeCanvasNodeDuplication,
  executeCanvasNodeUngroup,
  isCanvasDeletableNode,
  isCanvasGroupNode,
  isCanvasTimelineMergeableNode,
  isCanvasUserGroupNode,
  isCanvasWorkflowSaveableNode,
  resolveCanvasNodeSummary,
} from "./canvas-node-operations";
import type { TaskDraft } from "./model/canvas-domain";
import { canvasEdgeNodeStates } from "./canvas-edge-geometry";
import {
  canvasConnectionError,
  isDataFlowCanvasEdge,
  isProvenanceCanvasEdge,
  isStructuralCanvasEdge,
  resolveCanvasEdgeKind,
  stableCanvasHandleId,
} from "./canvas-edge-rules";
import { classifyImportableFile, clipboardImageFiles, pasteImageReferences } from "./canvas-file-import";
import {
  CANVAS_INPUT_SELECTOR,
  CANVAS_OVERLAY_SELECTOR,
  releaseCanvasInputFocus,
} from "./canvas-interaction";
import { canInnerCanvasElementScroll } from "./canvas-scroll-policy";
import { linkedAttachmentsFingerprint, reorderAttachmentPaths } from "./canvas-linked-attachments";
import type { CanvasNodeCreationKind } from "./canvas-node-catalog";
import { excludedCanvasDownstreamKinds } from "./canvas-node-catalog";
import type { CanvasAlignMode, CanvasAlignmentGuide, CanvasNodeBox } from "./canvas-power-ops";
import {
  computeAlignedNodePositions,
  computeGroupSmartAlignmentGuides,
  computeLineageHighlight,
  computeNudgedPositions,
} from "./canvas-power-ops";
import { countSourceCardImageTasks } from "./image-generation-lineage";
import { didParentRebase, fitStoryboardDragBounds } from "./storyboard-drag";
import { createStoryboardStackSignature } from "./storyboard-stack-state";
import { resolveVisualModelSelection } from "./visual-model-routing";
import { WorkflowQuestionNode, WorkflowRunGroupNode } from "./WorkflowRunGroupNode";
import "@xyflow/react/dist/style.css";
import { canvasSelectionChrome } from "../locales/chrome";
import { useCanvasHistory, useCanvasInteractionActivity, useCanvasState } from "../platform/canvas-compat";
import { useCanvasIdleWork } from "../platform/canvas-idle-work";
import { useCanvasLocale } from "../platform/canvas-locale";
import type { BasicCanvasNodeData } from "./BasicCanvasNode";
import { BasicCanvasNode } from "./BasicCanvasNode";
import { CanvasCardComposer } from "./CanvasCardComposer";
import { CanvasCollabCardBadges } from "./CanvasCollabCardBadges";
import { CanvasCollabLiveLayer } from "./CanvasCollabLiveLayer";
import { CanvasComposerFocusProvider } from "./CanvasComposerChrome";
import { useInlineAttachmentEditor } from "./useInlineCanvasTokens";
import { CanvasFailedState } from "./CanvasFailedState";
import { CanvasEmptyCardSurface } from "./CanvasNodeStarter";
import { CanvasFormCard } from "./CanvasFormCard";
import { CanvasNodeActions } from "./CanvasNodeActions";
import { CanvasNodeSourceHandle, CanvasSourceMenuRequest } from "./CanvasNodeSourceHandle";
import { CanvasRenderPolicyProvider } from "./CanvasRenderPolicy";
import { CanvasSelectionToolbar } from "./CanvasSelectionToolbar";
import { CanvasShortcutsOverlay } from "./CanvasShortcutsOverlay";
import { CanvasWorkflowFlowFrame } from "./CanvasWorkflowFlowFrame";
import { CompositionSafeTextarea } from "./CompositionSafeField";
import {
  cleanupGpuDragSession,
  createGpuDragSession,
  updateGpuDragSession,
  type GpuDragSession,
} from "./canvas-gpu-drag";
import type { GroupMemberGeometry } from "./canvas-group-operations";
import {
  collectRestoredNodeIds,
  computeLayeredZIndices,
  getNextCycledNodeId,
  isCanvasElementVisible,
  isCanvasShortcutBlockedElement,
  normalizeNodeIdList,
  partitionDeletableNodes,
  resolvePendingActivationIds,
} from "./canvas-shortcuts";
import CropEditor from "./crop/CropEditor";
import ImageAdjustOverlay from "./ImageAdjustOverlay";
import {
  AdjustIcon,
  AnnotateIcon,
  CropIcon,
  CutoutIcon,
  ImageAssetNode,
  imageFileUrl,
  resolveImageSrc,
} from "./ImageAssetNode";
import ImageEditorView from "./ImageEditorView";
import { ImageGenerationOptionControls } from "./ImageGenerationOptionControls";
import { ImageGroupNode } from "./ImageGroupNode";
import type { ReferenceImageAsset } from "./ImageReferenceResourcePicker";
import { ImageReferenceResourcePicker } from "./ImageReferenceResourcePicker";
import { formatNodeTimestamp } from "./node-timestamp";
import type { OrganizationGroupData } from "./OrganizationGroupNode";
import { OrganizationGroupNode } from "./OrganizationGroupNode";
import { PromptCardNode } from "./PromptCardNode";
import { mergeReferenceImagePrompt } from "./reference-image-prompt";
import { RotateCornerTriggers } from "./rotate/RotateCornerTriggers";
import RotateEditor from "./rotate/RotateEditor";
import type { InitialRotateDrag } from "./rotate/rotate-geometry";
import { StoryboardAssetGroupNode } from "./StoryboardAssetGroupNode";
import { StoryboardGalleryNode } from "./StoryboardGalleryNode";
import { StoryboardImageStackNode } from "./StoryboardImageStackNode";
import { WorkflowStageCard } from "./WorkflowStageCard";

export type { WorkflowStageInteraction } from "./WorkflowStageCard";
export { workflowResultItemHandleId } from "./WorkflowStageCard";

import {
  computeSelectionTidyPositions,
  computeTidyPositions,
  computeTypePositions,
  tidyNodeSize,
} from "./model/canvas-layout";
import {
  normalizedProjectFilePath,
  projectFileNodeIds,
  projectFileReferences,
} from "./model/project-file-locator";
import { focusedNodeViewport } from "./viewport-card-placement";

export { pickLatestEvaluation } from "./model/canvas-data";
export {
  computeSelectionTidyPositions,
  computeTidyPositions,
  computeTypePositions,
} from "./model/canvas-layout";
export {
  articleNodeId,
  type BuildCardNodeArgs,
  buildArticleNode,
  buildCardNode,
  buildWorkflowPendingNode,
  buildWorkflowStageNode,
  creativeNodeId,
  evaluationNodeId,
  processFlowNodeId,
  processKnowledgeNodeId,
  productNodeId,
  topicNodeId,
  workflowPendingNodeId,
  workflowStageNodeId,
} from "./model/canvas-node-builders";
export { projectFileNodeId } from "./model/project-file-locator";

import type {
  CanvasEdge,
  CanvasInteractionMode,
  CanvasLayoutPosition,
  CanvasViewport,
  FlowCanvasApi,
  StageEvaluation,
  VisualModel,
  VisualRatio,
  VisualResolution,
  WorkbenchCardData,
  WorkflowPendingData,
  WorkflowStageData,
} from "./model/canvas-domain";

export type { BasicCanvasNodeData, CanvasBasicNode, CanvasBasicNodeKind } from "./BasicCanvasNode";
export {
  buildBasicCanvasNode,
  createCanvasArtifactNode,
  STORYBOARD_CARD_DEFAULT_HEIGHT,
  STORYBOARD_CARD_DEFAULT_WIDTH,
  STORYBOARD_SOURCE_EXAMPLE,
  TEXT_CARD_DEFAULT_HEIGHT,
  TEXT_CARD_DEFAULT_WIDTH,
} from "./BasicCanvasNode";
export type {
  ContinueGenerateParams,
  ImageAssetData,
  ImageConnectedNodeKind,
  ImageConnectedNodeOrigin,
  WorkbenchImage,
} from "./ImageAssetNode";
export { buildImageNode, getImageDisplaySize, imageFileUrl } from "./ImageAssetNode";
export type { ImageGroup, ImageGroupData } from "./ImageGroupNode";
export { buildImageGroupNode, layoutGroupMembers } from "./ImageGroupNode";
export {
  ARTICLE_DOWNSTREAM_OPTIONS,
  type ArticleDocument,
  type ArticleReviewData,
  type ArticleSection,
  type CanvasEdge,
  type CanvasInstance,
  type CanvasInteractionMode,
  type CanvasLayoutPosition,
  type CanvasReferenceAsset,
  type CanvasViewport,
  type CaseArticle,
  type CaseCreative,
  type CaseEvaluations,
  type CaseProducts,
  type CaseTopics,
  type CreativeCard,
  type CreativeRound,
  type DownstreamCardOption,
  type EvaluationDimension,
  type EvaluationResultData,
  type FlatCreativeCard,
  type FlowCanvasApi,
  type InstanceKind,
  type ProductDocument,
  type ProductItem,
  type StageEvaluation,
  type TopicGroup,
  type TopicItem,
  type TopicRound,
  type VisualDirectionOption,
  type VisualPhase,
  type WorkflowPendingData,
  type WorkflowStageData,
} from "./model/canvas-domain";
export type { PromptCardData, WorkbenchPromptCard } from "./PromptCardNode";
export { buildPromptCardNode } from "./PromptCardNode";

const VISUAL_RATIOS: VisualRatio[] = [...IMAGE_GENERATION_RATIOS];
const VISUAL_RESOLUTIONS: VisualResolution[] = [...IMAGE_GENERATION_RESOLUTIONS];

import {
  getVisualImageNodeSize,
  VISUAL_NODE_SIZE as MINIMAX_IMAGE_NODE_SIZE,
} from "./visual-node-size";

function AttachIcon() {
  return <Paperclip size={15} strokeWidth={1.75} aria-hidden="true" />;
}

function SendIcon() {
  return <Send size={15} strokeWidth={1.75} aria-hidden="true" />;
}

function MiniMaxImagePlaceholderIcon() {
  return <ImageIcon size={22} strokeWidth={1.75} aria-hidden="true" />;
}

function MiniMaxImageGeneratorNode({
  data,
  selected,
}: {
  data: WorkbenchCardData;
  selected: boolean;
}) {
  const {
    instance,
    draft,
    feedback,
    isSending,
    canvasResources,
    primaryImage,
    primaryImageCropSaving,
    primaryImageCutoutBusy,
    primaryImageActions,
    onDraftChange,
    onDraftPatch,
    onAddAttachments,
    onRemoveAttachment,
    onSend,
    onAddConnectedNode,
    onRemove,
    onDuplicate,
  } = data;
  const isZh = useCanvasLocale() === "zh-CN";
  const { setNodes } = useReactFlow();
  const updateNodeInternals = useUpdateNodeInternals();
  const [expanded, setExpanded] = React.useState(false);
  const [resourcePickerOpen, setResourcePickerOpen] = React.useState(false);
  const [cropping, setCropping] = React.useState(false);
  const [adjusting, setAdjusting] = React.useState(false);
  const [annotating, setAnnotating] = React.useState(false);
  const [rotating, setRotating] = React.useState(false);
  const [initialRotateDrag, setInitialRotateDrag] = React.useState<InitialRotateDrag | null>(null);
  const closeResourcePicker = React.useCallback(() => setResourcePickerOpen(false), []);
  const selectedPromptImageRef = React.useRef<string | null>(null);
  const mediaCatalog = useCanvasMediaCatalog();
  const selectedModel = resolveVisualModelSelection(draft.models?.[0], mediaCatalog);
  const modelOptions = mediaCatalog.image.map((model) => ({
    value: model.id,
    label: model.label,
    provider: model.provider,
    ...(model.transport ? { transport: model.transport } : {}),
    ...(model.health ? { health: model.health } : {}),
  }));
  const modelAvailable = modelOptions.some((option) => option.value === selectedModel);
  const selectedRatio: VisualRatio = draft.imageRatios?.[0] || draft.imageRatio || "1:1";
  const [primaryNatural, setPrimaryNatural] = React.useState({
    w: primaryImage?.naturalWidth || 0,
    h: primaryImage?.naturalHeight || 0,
  });
  const primaryImageSrc = primaryImage?.path
    ? imageFileUrl(primaryImage.path)
    : resolveImageSrc(primaryImage?.src);
  React.useEffect(() => {
    setPrimaryNatural({
      w: primaryImage?.naturalWidth || 0,
      h: primaryImage?.naturalHeight || 0,
    });
  }, [primaryImageSrc, primaryImage?.naturalWidth, primaryImage?.naturalHeight]);
  const selectedResolution: VisualResolution = draft.imageResolution || "2K";
  const imageCount = Math.min(4, Math.max(1, draft.imageCount || 1));
  const sourceCardTaskCount = countSourceCardImageTasks({
    activeImageTasks: draft.activeImageTasks,
    legacyTaskId: draft.imageTaskId,
    legacySourceImageId: draft.sourceImageId,
    legacySourceGroupId: draft.sourceGroupId,
  });
  const generating = isSending || sourceCardTaskCount > 0;
  React.useEffect(() => {
    if (
      generating ||
      !mediaCatalog.ready ||
      !mediaCatalog.image.length ||
      selectedModel === draft.models?.[0]
    )
      return;
    onDraftPatch(instance.id, { models: [selectedModel] });
  }, [draft.models, generating, instance.id, mediaCatalog, onDraftPatch, selectedModel]);
  const hasPrimaryImage = Boolean(primaryImage?.path || primaryImage?.src);
  const primaryImageFailed = Boolean(!hasPrimaryImage && primaryImage?.status === "failed");
  const failed = Boolean(
    primaryImageFailed || (feedback && /失败|错误|error|No such file/i.test(feedback)),
  );
  const hasValidAttachments = draft.attachments.some((attachment) => !attachment.validationError);
  const canSubmit = Boolean(
    !generating && modelAvailable && (draft.text.trim() || hasValidAttachments),
  );
  const imageReady = !generating && !failed && hasPrimaryImage;
  // A new attempt never replaces an existing result with a loading/error slab.
  const displayPrimaryImage = hasPrimaryImage;
  const [draggingAttachmentPath, setDraggingAttachmentPath] = React.useState<string | null>(null);
  const [dropAttachmentPath, setDropAttachmentPath] = React.useState<string | null>(null);
  const linkedDraftAttachments = draft.attachments.filter((attachment) =>
    Boolean(attachment.sourceNodeId),
  );
  const upstreamUpdated = Boolean(
    displayPrimaryImage &&
      draft.lastGeneratedInputsHash &&
      linkedDraftAttachments.length > 0 &&
      linkedAttachmentsFingerprint(linkedDraftAttachments) !== draft.lastGeneratedInputsHash,
  );
  const resolvedPrimaryNaturalW = primaryNatural.w || primaryImage?.naturalWidth || 0;
  const resolvedPrimaryNaturalH = primaryNatural.h || primaryImage?.naturalHeight || 0;
  const nodeSize =
    displayPrimaryImage && primaryImage
      ? getVisualImageNodeSize(resolvedPrimaryNaturalW, resolvedPrimaryNaturalH, selectedRatio)
      : MINIMAX_IMAGE_NODE_SIZE[selectedRatio];
  React.useEffect(() => {
    updateNodeInternals(instance.id);
  }, [instance.id, nodeSize.width, nodeSize.height, updateNodeInternals]);

  React.useEffect(() => {
    if (!selected) {
      setResourcePickerOpen(false);
      setCropping(false);
      setAdjusting(false);
      setAnnotating(false);
      setRotating(false);
      setInitialRotateDrag(null);
      selectedPromptImageRef.current = null;
    }
  }, [selected]);

  React.useEffect(() => {
    if (!selected || !imageReady || !primaryImage) return;
    if (selectedPromptImageRef.current === primaryImage.id) return;
    selectedPromptImageRef.current = primaryImage.id;
    const generatedPrompt = primaryImage.prompt?.trim();
    if (generatedPrompt && generatedPrompt !== draft.text) {
      onDraftChange(instance.id, generatedPrompt);
    }
  }, [draft.text, imageReady, instance.id, onDraftChange, primaryImage, selected]);

  const submit = () => {
    const latestText = visualInlineEditor.flushPendingTextChange();
    const effectiveDraft = latestText === draft.text ? draft : { ...draft, text: latestText };
    if (generating || (!latestText.trim() && !(imageReady && Boolean(primaryImage?.path)) && effectiveDraft.attachments.length === 0)) return;
    // 把卡面此刻的草稿直接交给提交链路，避免 React Flow 节点 data 的回调闭包
    // 落后一个 render，出现“按钮已亮但提交读到旧空草稿”的假点击。
    if (imageReady && primaryImage?.path) {
      const byPath = new Map(effectiveDraft.attachments.map((attachment) => [attachment.path, attachment]));
      byPath.set(primaryImage.path, {
        name: primaryImage.name || "reference.png",
        path: primaryImage.path,
        size: 0,
        mimeType: "image/*",
      });
      onSend(instance, {
        ...effectiveDraft,
        models: [selectedModel],
        attachments: [...byPath.values()],
        sourceImageId: primaryImage.id,
        sourceGroupId: undefined,
        rawPrompt: true,
      });
      return;
    }
    onSend(instance, { ...effectiveDraft, models: [selectedModel] });
  };

  useRegisterCascadeRunner(instance.id, {
    title: () => instance.label || xy().image,
    trigger: () => submit(),
    isRunning: () => generating,
    isStale: () => upstreamUpdated,
    canRun: () => canSubmit,
  });

  const useCanvasResources = (assetIds: string[]) => {
    const selectedAssets = canvasResources
      .filter((resource) => assetIds.includes(resource.id) && resource.path)
      .map((resource) => ({
        name: resource.name,
        path: resource.path!,
        size: 0,
        mimeType: "image/*",
      }));
    const byPath = new Map(draft.attachments.map((attachment) => [attachment.path, attachment]));
    selectedAssets.forEach((attachment) => byPath.set(attachment.path, attachment));
    onDraftPatch(instance.id, { attachments: [...byPath.values()] });
    closeResourcePicker();
  };

  const useLibraryResources = async (
    files: readonly File[],
    assets: readonly ReferenceImageAsset[],
  ) => {
    const saved = await onAddAttachments(instance.id, files);
    if (!saved) return false;
    void assets;
    const nextText = mergeReferenceImagePrompt(draft.text);
    onDraftPatch(instance.id, {
      ...(nextText !== draft.text ? { text: nextText } : {}),
    });
    return true;
  };

  const attachmentByPath = React.useMemo(
    () => new Map(draft.attachments.map((attachment) => [attachment.path, attachment])),
    [draft.attachments],
  );
  const visualInlineItems = React.useMemo(
    () =>
      draft.attachments.map((attachment) => ({
        id: attachment.path,
        kind: (attachment.mimeType.startsWith("image/") ? "image" : "pill") as "image" | "pill",
        locked: Boolean(attachment.sourceNodeId),
      })),
    [draft.attachments],
  );
  const handleVisualDraftTextChange = React.useCallback(
    (text: string) => onDraftChange(instance.id, text),
    [instance.id, onDraftChange],
  );
  const handleVisualRemoveInline = React.useCallback(
    (path: string) => {
      const target = attachmentByPath.get(path);
      if (!target || target.sourceNodeId || generating) return;
      onRemoveAttachment(instance.id, path);
    },
    [attachmentByPath, generating, instance.id, onRemoveAttachment],
  );
  const visualInlineEditor = useInlineAttachmentEditor({
    ownerKey: instance.id,
    externalText: draft.text,
    items: visualInlineItems,
    onTextChange: handleVisualDraftTextChange,
    onRemoveItem: handleVisualRemoveInline,
    indexPrefix: isZh ? "图" : "Image",
    commitDebounceMs: 160,
  });
  const visualImageOrder = React.useMemo(() => {
    const order = new Map<string, number>();
    let n = 0;
    for (const tok of visualInlineEditor.tokens) {
      if (tok.kind === "image") {
        n += 1;
        order.set(tok.id, n);
      }
    }
    return order;
  }, [visualInlineEditor.tokens]);

  // Use the editor's numbering, including any gaps left by linked inputs.
  const previews = displayPrimaryImage ? [] : Array.from(visualImageOrder).flatMap(([path, index]) => {
    const file = attachmentByPath.get(path);
    return file && !file.sourceNodeId && !file.validationError ? [{ file, index }] : [];
  });

  const canDropReference = !generating && !cropping && !adjusting && !annotating && !rotating;
  const selectWholeImageCard = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || selected) return;
    const keepExistingSelection = event.shiftKey || event.metaKey || event.ctrlKey;
    setNodes((currentNodes) =>
      currentNodes.map((node) => {
        if (node.id === instance.id) return node.selected ? node : { ...node, selected: true };
        if (keepExistingSelection || !node.selected) return node;
        return { ...node, selected: false };
      }),
    );
  };

  return (
    <>
      <article
        className={`minimax-image-generator ${selected ? "is-selected" : ""} ${generating ? "is-generating" : ""} ${failed ? "is-failed" : ""} ${displayPrimaryImage ? "has-result" : ""}`}
        style={
          {
            width: nodeSize.width,
            minWidth: nodeSize.width,
            "--minimax-image-width": `${nodeSize.width}px`,
            "--minimax-image-height": `${nodeSize.height}px`,
          } as React.CSSProperties
        }
      >
        {/* 所有卡片操作统一收进顶部居中胶囊栏，不再单独挂第二条浮条。 */}
        <div className="minimax-image-title minimax-image-drag-handle">
          <span className="minimax-image-title-icon">
            <MiniMaxImagePlaceholderIcon />
          </span>
          <span className="minimax-image-title-text">{instance.label || xy().image}</span>
          {upstreamUpdated &&
            (canSubmit ? (
              <button
                type="button"
                className="canvas-upstream-stale-badge is-clickable nodrag nopan"
                title={cr().upstreamUpdatedHint}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  submit();
                }}
              >
                {cr().upstreamUpdated} ↻
              </button>
            ) : (
              <span className="canvas-upstream-stale-badge" title={cr().upstreamUpdatedHint}>
                {cr().upstreamUpdated}
              </span>
            ))}
          <span className="minimax-image-spec-badge">
            {selectedRatio}
            {selectedResolution ? ` · ${selectedResolution}` : ""}
          </span>
        </div>

        {!displayPrimaryImage && selected && !generating && !failed && (
          <div
            className="image-action-capsule image-empty-action-capsule nodrag nopan"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <label className="image-empty-upload-btn loom-tooltip" data-tooltip={xy().addReference}>
              <Upload size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{xy().addReference}</span>
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={generating}
                onChange={(event) => {
                  void onAddAttachments(instance.id, event.currentTarget.files).catch(() => {
                    /* Upload owner renders the error feedback. */
                  });
                  event.currentTarget.value = "";
                }}
              />
            </label>
            <span className="image-capsule-divider" aria-hidden="true" />
            <CanvasCardMoreMenu
              onDuplicate={() => onDuplicate(instance)}
              onRemove={() => onRemove(instance)}
            />
          </div>
        )}

        <div
          className="minimax-image-frame minimax-image-drag-handle"
          data-image-drop-target={canDropReference ? instance.id : undefined}
          data-state={
            displayPrimaryImage ? "ready" : generating ? "generating" : failed ? "failed" : "empty"
          }
          style={{ width: nodeSize.width, minWidth: nodeSize.width, height: nodeSize.height }}
          onPointerDown={selectWholeImageCard}
        >
          {displayPrimaryImage && primaryImage ? (
            <>
              <CanvasPreviewImage
                className="minimax-image-primary-result"
                src={primaryImageSrc}
                previewSize={Math.max(nodeSize.width, nodeSize.height)}
                original={cropping || adjusting || annotating || rotating}
                alt={primaryImage.name || xy().generateImage}
                draggable={false}
                style={cropping || rotating ? { visibility: "hidden" } : undefined}
                onLoad={(event) => {
                  const w = event.currentTarget.naturalWidth;
                  const h = event.currentTarget.naturalHeight;
                  if (w > 0 && h > 0) {
                    setPrimaryNatural((current) =>
                      current.w === w && current.h === h ? current : { w, h },
                    );
                  }
                }}
              />
              {generating ? (
                <CanvasGeneratingWave
                  variant="revise"
                  label={feedback || xy().generatingKeepOriginal}
                />
              ) : null}
            </>
          ) : generating ? (
            <CanvasGeneratingWave variant="create" label={feedback || xy().imageGenerating} />
          ) : failed ? (
            <CanvasFailedState
              kind="image"
              error={primaryImage?.error || feedback}
              onRetry={
                primaryImage &&
                primaryImage.assetKind === "cutout" &&
                primaryImage.cutoutSourceImageId
                  ? () => primaryImageActions.onRetry?.(primaryImage.id)
                  : canSubmit
                    ? () => submit()
                    : primaryImage && primaryImage.taskId && primaryImage.slotId
                      ? () => primaryImageActions.onRetry?.(primaryImage.id)
                      : undefined
              }
            />
          ) : previews.length ? (
            <div className="image-reference-grid" data-count={Math.min(previews.length, 4)}>
              {previews.slice(0, 4).map(({ file, index }, position) => (
                <div key={file.path}>
                  <CanvasPreviewImage
                    src={imageFileUrl(file.path)}
                    alt={file.name}
                    draggable={false}
                  />
                  <span>{isZh ? `图${index}` : `Image${index}`}</span>
                  {position === 3 && previews.length > 4 && <strong>+{previews.length - 4}</strong>}
                </div>
              ))}
            </div>
          ) : (
            <CanvasEmptyCardSurface
              className="minimax-image-empty"
              frameClassName="minimax-image-dropzone"
              icon={<ImagePlus size={22} strokeWidth={1.75} />}
              hint={feedback || (linkedDraftAttachments.length
                ? (isZh ? "已连接素材，输入提示词生成" : "Inputs linked. Enter a prompt to generate")
                : (isZh ? "拖入图片，或点击输入提示词生成" : "Drop an image or enter a prompt below"))}
            />
          )}

          {selected &&
            imageReady &&
            primaryImage &&
            !cropping &&
            !adjusting &&
            !annotating &&
            !rotating && (
              <>
                <RotateCornerTriggers
                  disabled={Boolean(primaryImageCropSaving)}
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
                  {primaryImageActions.onCutout && (
                    <Button
                      variant="ghost"
                      className="has-label loom-tooltip"
                      data-tooltip={xy().cutoutTitle}
                      aria-label={xy().cutout}
                      disabled={primaryImageCutoutBusy ?? Boolean(primaryImage.cutoutTaskId)}
                      onClick={() => primaryImageActions.onCutout?.(primaryImage.id)}
                    >
                      <CutoutIcon />
                      <span>
                        {(primaryImageCutoutBusy ?? Boolean(primaryImage.cutoutTaskId))
                          ? xy().cuttingOut
                          : xy().cutout}
                      </span>
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    className="has-label loom-tooltip"
                    data-tooltip={xy().crop}
                    aria-label={xy().crop}
                    onClick={() => setCropping(true)}
                  >
                    <CropIcon />
                    <span>{xy().crop}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    className="has-label loom-tooltip"
                    data-tooltip={xy().colorGrade}
                    aria-label={xy().colorGrade}
                    onClick={() => setAdjusting(true)}
                  >
                    <AdjustIcon />
                    <span>{xy().colorGrade}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    className="has-label loom-tooltip"
                    data-tooltip={xy().annotate}
                    aria-label={xy().annotate}
                    onClick={() => setAnnotating(true)}
                  >
                    <AnnotateIcon />
                    <span>{xy().annotate}</span>
                  </Button>
                  <span className="image-capsule-divider" aria-hidden="true" />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="loom-card-ai-btn loom-tooltip"
                    data-tooltip={xy().addToChat}
                    aria-label={xy().addToChat}
                    onClick={() => primaryImageActions.onAddToChat(primaryImage.id)}
                  >
                    <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                  <CanvasSaveAssetButton nodeId={primaryImage.id} />
                  <span className="image-capsule-divider" aria-hidden="true" />
                  <CanvasCardMoreMenu
                    extraItems={[
                      {
                        id: "rotate-image",
                        label: isZh ? "旋转 90°" : "Rotate 90°",
                        icon: <RotateCw size={14} strokeWidth={1.75} aria-hidden="true" />,
                        disabled: Boolean(primaryImageCropSaving),
                        onSelect: () => {
                          setInitialRotateDrag(null);
                          setRotating(true);
                        },
                      },
                      {
                        id: "download-image",
                        label: xy().downloadImage,
                        icon: <Download size={14} strokeWidth={1.75} aria-hidden="true" />,
                        onSelect: () => primaryImageActions.onDownload(primaryImage.id),
                      },
                    ]}
                    onDuplicate={() => onDuplicate(instance)}
                    onRemove={() => onRemove(instance)}
                  />
                </div>
              </>
            )}

          {adjusting && imageReady && primaryImage && (
            <ImageAdjustOverlay
              src={primaryImageSrc}
              name={primaryImage.name}
              busy={primaryImageCropSaving}
              onCancel={() => setAdjusting(false)}
              onCommit={async (file, meta) => {
                await primaryImageActions.onCropCommit(primaryImage.id, file, meta);
                setAdjusting(false);
              }}
            />
          )}

          {annotating && imageReady && primaryImage && (
            <ImageEditorView
              presentation="inline"
              src={primaryImageSrc}
              name={primaryImage.name}
              saving={primaryImageCropSaving}
              onClose={() => setAnnotating(false)}
              onCommit={async (file, meta) => {
                await primaryImageActions.onAnnotationCommit(primaryImage.id, file, meta);
                setAnnotating(false);
              }}
              onRegenerate={async (file, instruction) => {
                await primaryImageActions.onSendAnnotatedToAI(primaryImage.id, file, instruction);
                setAnnotating(false);
              }}
            />
          )}

          {cropping && imageReady && primaryImage && (
            <CropEditor
              src={primaryImageSrc}
              name={primaryImage.name}
              naturalWidth={resolvedPrimaryNaturalW || nodeSize.width}
              naturalHeight={resolvedPrimaryNaturalH || nodeSize.height}
              displayWidth={nodeSize.width}
              displayHeight={nodeSize.height}
              busy={primaryImageCropSaving}
              onCancel={() => setCropping(false)}
              onCommit={async (file, meta) => {
                if ((await primaryImageActions.onCropCommit(primaryImage.id, file, meta)) === false)
                  return false;
                setCropping(false);
              }}
            />
          )}

          {rotating && imageReady && primaryImage && (
            <RotateEditor
              src={primaryImageSrc}
              name={primaryImage.name}
              naturalWidth={resolvedPrimaryNaturalW || nodeSize.width}
              naturalHeight={resolvedPrimaryNaturalH || nodeSize.height}
              displayWidth={nodeSize.width}
              displayHeight={nodeSize.height}
              busy={primaryImageCropSaving}
              initialDrag={initialRotateDrag}
              onCancel={() => {
                setRotating(false);
                setInitialRotateDrag(null);
              }}
              onCommit={async (file, meta) => {
                if ((await primaryImageActions.onCropCommit(primaryImage.id, file, meta)) === false)
                  return false;
                setRotating(false);
                setInitialRotateDrag(null);
              }}
            />
          )}

          {displayPrimaryImage && (primaryImage?.error || failed) ? (
            <CanvasFailedState
              compact
              kind="image"
              error={primaryImage?.error || feedback || xy().thisGenFailedKept}
              onRetry={
                primaryImage &&
                primaryImage.assetKind === "cutout" &&
                primaryImage.cutoutSourceImageId
                  ? () => primaryImageActions.onRetry?.(primaryImage.id)
                  : canSubmit
                    ? () => submit()
                    : primaryImage && primaryImage.taskId && primaryImage.slotId
                      ? () => primaryImageActions.onRetry?.(primaryImage.id)
                      : undefined
              }
            />
          ) : null}
        </div>
        {selected && !cropping && !adjusting && !annotating && !rotating && (
          <CanvasCardComposer
            ownerId={instance.id}
            variant="image"
            expanded={expanded}
            onToggleExpand={() => setExpanded((value) => !value)}
            dataActionUiId="visual-image-composer"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
            editor={
              <RichInlineSurface
                editorRef={visualInlineEditor.editorRef}
                value={visualInlineEditor.richValue}
                tokens={visualInlineEditor.tokens}
                maxLength={7500}
                disabled={generating}
                placeholder={xy().describeWanted}
                ariaLabel={xy().imagePrompt}
                className="loom-card-composer-editor"
                onChange={visualInlineEditor.handleEditorChange}
                onPaste={(event) => {
                  if (generating) return;
                  pasteImageReferences(event, (files) => onAddAttachments(instance.id, files));
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    submit();
                  }
                }}
                renderToken={(token, { focusCaret }) => {
                  const attachment = attachmentByPath.get(token.id);
                  if (!attachment) return null;
                  const canRemove = !generating && !attachment.sourceNodeId;
                  if (attachment.mimeType.startsWith("image/")) {
                    const idx = visualImageOrder.get(token.id);
                    const draggable = draft.attachments.length > 1 && !generating;
                    return (
                      <RichInlineImageChip
                        src={imageFileUrl(attachment.path)}
                        alt={attachment.name}
                        badge={idx ? (isZh ? `图${idx}` : `Image${idx}`) : undefined}
                        title={
                          draggable
                            ? `${attachment.name} · ${cr().dragToReorderInput}`
                            : attachment.name
                        }
                        draggable={draggable}
                        dropTarget={
                          dropAttachmentPath === attachment.path &&
                          draggingAttachmentPath !== attachment.path
                        }
                        onDragStart={() => setDraggingAttachmentPath(attachment.path)}
                        onDragOver={(event) => {
                          if (!draggingAttachmentPath || draggingAttachmentPath === attachment.path)
                            return;
                          event.preventDefault();
                          setDropAttachmentPath(attachment.path);
                        }}
                        onDragLeave={() => {
                          if (dropAttachmentPath === attachment.path) setDropAttachmentPath(null);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          if (
                            draggingAttachmentPath &&
                            draggingAttachmentPath !== attachment.path
                          ) {
                            const nextOrder = reorderAttachmentPaths(
                              draft.attachments.map((entry) => entry.path),
                              draggingAttachmentPath,
                              attachment.path,
                            );
                            const byPath = new Map(
                              draft.attachments.map((entry) => [entry.path, entry]),
                            );
                            const reordered = nextOrder
                              .map((path) => byPath.get(path))
                              .filter((entry): entry is NonNullable<typeof entry> =>
                                Boolean(entry),
                              );
                            onDraftPatch(instance.id, {
                              attachments: reordered,
                              attachmentOrder: nextOrder,
                            });
                          }
                          setDraggingAttachmentPath(null);
                          setDropAttachmentPath(null);
                        }}
                        onDragEnd={() => {
                          setDraggingAttachmentPath(null);
                          setDropAttachmentPath(null);
                        }}
                        onFocusEdge={(side) =>
                          focusCaret(side === "before" ? token.start : token.end)
                        }
                        onRemove={
                          canRemove ? () => visualInlineEditor.removeItemById(token.id) : undefined
                        }
                        removeLabel={xy().removeAttachment(attachment.name)}
                      />
                    );
                  }
                  return (
                    <RichInlinePillChip
                      label={attachment.name}
                      icon={<FileText size={13} strokeWidth={1.75} />}
                      onFocusEdge={(side) =>
                        focusCaret(side === "before" ? token.start : token.end)
                      }
                      onRemove={
                        canRemove ? () => visualInlineEditor.removeItemById(token.id) : undefined
                      }
                      removeLabel={xy().removeAttachment(attachment.name)}
                    />
                  );
                }}
              />
            }
            showAddButton
            addLabel={xy().addReference}
            addDisabled={generating}
            onAddPointerDown={visualInlineEditor.captureSelection}
            onAdd={() => setResourcePickerOpen(true)}
            toolbarLeft={
              <ImageGenerationOptionControls
                model={selectedModel}
                modelOptions={modelOptions}
                ratio={selectedRatio}
                ratioOptions={VISUAL_RATIOS}
                selectedRatios={[selectedRatio]}
                resolution={selectedResolution}
                resolutionOptions={VISUAL_RESOLUTIONS}
                onModelChange={(model) =>
                  onDraftPatch(instance.id, { models: [model as VisualModel] })
                }
                onRatioChange={(ratio) =>
                  onDraftPatch(instance.id, {
                    imageRatio: ratio as VisualRatio,
                    imageRatios: [ratio as VisualRatio],
                  })
                }
                onResolutionChange={(resolution) =>
                  onDraftPatch(instance.id, { imageResolution: resolution as VisualResolution })
                }
                count={imageCount}
                onCountChange={(imageCount) => onDraftPatch(instance.id, { imageCount })}
              />
            }
            charCount={visualInlineEditor.visibleCharCount}
            maxLength={7500}
            submitDisabled={!canSubmit}
            submitBusy={generating}
            submitLabel={generating ? xy().generatingImage : xy().generateImage}
            submitTitle={
              !modelAvailable
                ? xy().selectAvailableModel
                : canSubmit
                  ? xy().generateImage
                  : xy().needPrompt
            }
            submitButtonClassName="minimax-image-submit"
          />
        )}
        <Handle
          type="target"
          position={Position.Left}
          className="basic-node-handle basic-node-handle-target"
        />
        {!cropping && !adjusting && !annotating && !rotating && (
          <CanvasNodeSourceHandle
            excludedKinds={excludedCanvasDownstreamKinds("image")}
            onAddNode={(kind) =>
              onAddConnectedNode(instance.id, kind, {
                x: instance.x,
                y: instance.y,
                width: nodeSize.width,
                height: nodeSize.height,
              })
            }
          />
        )}
      </article>
      <ImageReferenceResourcePicker
        open={resourcePickerOpen}
        libraryOnly={false}
        resources={canvasResources}
        includeLibraryTab={false}
        onClose={closeResourcePicker}
        onUseCanvas={useCanvasResources}
        onUseLibrary={useLibraryResources}
        onUpload={async (files) => {
          await onAddAttachments(instance.id, files);
        }}
      />
    </>
  );
}

const WorkbenchCardNode = React.memo(
  function WorkbenchCardNode(props: NodeProps<Node<WorkbenchCardData>>) {
    if (props.data.instance.kind === "plan") return null;
    return <OtherWorkbenchCardNode {...props} />;
  },
  (previous, next) => previous.data === next.data && previous.selected === next.selected,
);

function OtherWorkbenchCardNode({ data, selected }: NodeProps<Node<WorkbenchCardData>>) {
  if (data.instance.kind === "visual") {
    return <MiniMaxImageGeneratorNode data={data} selected={Boolean(selected)} />;
  }
  const {
    instance,
    meta,
    state,
    draft,
    feedback,
    isSending,
    isGeneratingCreative,
    isBoundToCase,
    onRemove,
    onDuplicate,
    onDraftChange,
    onAddAttachments,
    onRemoveAttachment,
    onSend,
  } = data;
  return (
    <article className={`canvas-node accent-${meta.accent} status-${state.status}`}>
      <Handle type="target" position={Position.Left} className="node-handle" />
      <Handle type="source" position={Position.Right} className="node-handle" />
      <div className="node-inner">
        <div className="node-drag-surface">
          <div className="node-topline">
            <span className="node-kind">{meta.eyebrow}</span>
            <CanvasNodeActions
              onDuplicate={() => onDuplicate(instance)}
              onRemove={() => onRemove(instance)}
              duplicateLabel={xy().duplicateCard}
              removeLabel={xy().removeCard}
            />
          </div>

          <div className="node-title-row">
            <h2>{instance.label || meta.title}</h2>
          </div>
        </div>

        {/* plan 已在上方独立返回，这里只剩 visual / video 两类能力卡 */}
        {isBoundToCase ? (
          <div className="task-actionbar nodrag nopan">
            <span className="task-locked">
              <Lock size={13} strokeWidth={1.75} aria-hidden="true" />
              {isGeneratingCreative ? xy().filedGenerating : xy().filedLocked}
            </span>
            {feedback && <span className="task-feedback">{feedback}</span>}
          </div>
        ) : (
          <div className="task-composer nodrag nopan">
            <CompositionSafeTextarea
              value={draft.text}
              onValueChange={(value) => onDraftChange(instance.id, value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  void onSend(instance);
                }
              }}
              placeholder={xy().taskPlaceholder(meta.title)}
              aria-label={xy().taskInput(meta.title)}
            />
            {draft.attachments.length > 0 && (
              <div className="task-attachments">
                {draft.attachments.map((attachment) => (
                  <span key={attachment.path} className="task-attachment">
                    <AttachIcon />
                    <span>{attachment.name}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => onRemoveAttachment(instance.id, attachment.path)}
                      aria-label={xy().removeAttachment(attachment.name)}
                    >
                      <X size={12} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </span>
                ))}
              </div>
            )}
            <div className="task-actions">
              <label className="task-attach" title={xy().uploadAttachment}>
                <AttachIcon />
                <span>{xy().attachment}</span>
                <input
                  type="file"
                  multiple
                  onChange={(event) => {
                    void onAddAttachments(instance.id, event.currentTarget.files).catch(() => {
                      /* Upload owner renders the error feedback. */
                    });
                    event.currentTarget.value = "";
                  }}
                />
              </label>
              <Button
                variant="primary"
                className="task-send"
                disabled={isSending}
                onClick={() => void onSend(instance)}
              >
                <SendIcon />
                {isSending ? xy().loading : xy().send}
              </Button>
            </div>
            {feedback && <span className="task-feedback">{feedback}</span>}
          </div>
        )}

        <div className="node-footline node-drag-surface">
          <span className="node-updated">
            <Clock size={10} strokeWidth={1.75} aria-hidden="true" />
            {formatNodeTimestamp(state.updatedAt)}
          </span>
          {state.contributors && state.contributors.length > 0 && (
            <span className="node-avatars" aria-label={xy().participants}>
              {state.contributors.map((c, i) => (
                <span key={i} className="node-avatar">
                  {c}
                </span>
              ))}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * 内联评测小卡：跟随每个创意轮次尾部展示该轮的独立评测。
 * 视觉与创意评审卡对齐（细边框 / 圆角 / 中性），通过=墨绿、待改=中性、载入=紫。
 */
function ProcessRoundEvaluation({
  evaluation,
  isLatest = false,
  onRequest,
  disabled = false,
}: {
  evaluation?: StageEvaluation;
  isLatest?: boolean;
  onRequest?: () => void;
  disabled?: boolean;
}) {
  if (!evaluation) {
    if (!isLatest || !onRequest) return null;
    return (
      <div className="process-eval process-eval-empty">
        <span>{xy().notEvaluated}</span>
        <Button variant="ghost" disabled={disabled} onClick={onRequest}>
          {xy().startEval}
        </Button>
      </div>
    );
  }

  const loading = evaluation.status === "running";
  if (loading) {
    return (
      <div className="process-eval is-running" aria-live="polite">
        <div className="process-eval-loading">
          <span className="process-eval-spinner" aria-hidden="true" />
          <div className="process-eval-loading-copy">
            <strong>{xy().generatingEval}</strong>
            <span>{xy().auditorWorking}</span>
          </div>
        </div>
      </div>
    );
  }

  if (evaluation.status === "error" || evaluation.status === "failed") {
    return (
      <div className="process-eval is-error" aria-live="polite">
        <div className="process-eval-loading">
          <div className="process-eval-loading-copy">
            <strong>{xy().evalFailed}</strong>
            <span>{evaluation.error || xy().autoReviewMissed}</span>
          </div>
          {isLatest && onRequest && (
            <Button
              variant="ghost"
              className="process-eval-retry"
              disabled={disabled}
              onClick={onRequest}
            >
              {xy().reEvaluate}
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (evaluation.status === "canceled") {
    return (
      <div className="process-eval is-error" aria-live="polite">
        <div className="process-eval-loading">
          <div className="process-eval-loading-copy">
            <strong>{xy().evalCancelled}</strong>
            <span>{evaluation.cancel_reason || xy().evalStopped}</span>
          </div>
          {isLatest && onRequest && (
            <Button
              variant="ghost"
              className="process-eval-retry"
              disabled={disabled}
              onClick={onRequest}
            >
              {xy().reEvaluate}
            </Button>
          )}
        </div>
      </div>
    );
  }

  const dimensions = [...(evaluation.dimensions || [])].sort(
    (left, right) => left.score - right.score,
  );
  const score = evaluation.score ?? 0;
  const passed = Boolean(evaluation.passed);
  const threshold = evaluation.threshold || 80;
  return (
    <details
      className={`process-eval nodrag nopan${passed ? " is-passed" : " is-revision"}${evaluation.stale ? " is-stale" : ""}`}
    >
      <summary className="process-eval-head">
        <span className="process-eval-kind">
          <i className="process-eval-dot" />
          {xy().thisRoundEval}
        </span>
        <span className={`process-eval-tag${passed ? " is-passed" : " is-revision"}`}>
          {evaluation.stale ? xy().pendingRetest : passed ? xy().humanReady : xy().needsEdits}
        </span>
        <span className="process-eval-score" aria-label={xy().evalScore(score)}>
          <strong>{score}</strong>
          <span>/ 100</span>
        </span>
        <i className="process-eval-caret" aria-hidden="true" />
      </summary>
      <div className="process-eval-body">
        <div className={`process-eval-verdict${passed ? " is-passed" : " is-revision"}`}>
          <strong>
            {evaluation.stale
              ? xy().contentUpdated
              : passed
                ? xy().canHumanReview
                : xy().editBeforeHuman}
          </strong>
          <span>
            {passed
              ? xy().reachedThreshold(threshold)
              : xy().shortOfThreshold(Math.max(0, Math.round((threshold - score) * 10) / 10))}
          </span>
        </div>
        {evaluation.cap_triggered && (
          <p className="process-eval-cap">
            {xy().triggerCap}
            {evaluation.cap_reason}
          </p>
        )}
        {(evaluation.major_problems || []).length > 0 && (
          <div className="process-eval-block">
            <h4>{xy().mainIssues}</h4>
            {(evaluation.major_problems || []).map((item, index) => (
              <p key={`${item}-${index}`}>{item}</p>
            ))}
          </div>
        )}
        {dimensions.length > 0 && (
          <div className="process-eval-dims">
            {dimensions.map((item) => (
              <details key={item.id} open={item.score < 80}>
                <summary>
                  <span>{item.label}</span>
                  <i>
                    <b style={{ width: `${Math.max(4, item.score)}%` }} />
                  </i>
                  <strong>{item.score}</strong>
                </summary>
                <p>{item.reason}</p>
                {item.improvement && (
                  <small>
                    <b>{xy().suggestions}</b>
                    {item.improvement}
                  </small>
                )}
              </details>
            ))}
          </div>
        )}
        {(evaluation.revision_priority || []).length > 0 && (
          <div className="process-eval-block is-priority">
            <h4>{xy().prioritize}</h4>
            {(evaluation.revision_priority || []).map((item, index) => (
              <p key={`${item}-${index}`}>
                <b>{index + 1}</b>
                {item}
              </p>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}

/**
 * 轮次意见回显：只显示「人工方向意见」。
 * 评测自动修改触发的意见（以「关联评测」开头）内容与下方评测卡完全重复，
 * 这里直接不显示，详情看本轮评测卡即可，避免画布冗余。
 */
const WorkflowStageNode = React.memo(
  function WorkflowStageNode({ id, data }: NodeProps<Node<WorkflowStageData>>) {
  const connections = useNodeConnections({ id, handleType: "source" });
  const connectedSourceHandles = connections.flatMap((connection) =>
    connection.sourceHandle ? [connection.sourceHandle] : [],
  );
  const updateNodeInternals = useUpdateNodeInternals();
  const cardRef = React.useRef<HTMLElement>(null);
  const itemLayoutSignature = (data.artifact.items ?? [])
    .map((item) => `${item.id}:${item.title}:${item.summary ?? ""}`)
    .join("|");

  React.useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return undefined;

    let frame = 0;
    const syncHandles = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => updateNodeInternals(id));
    };

    // React Flow 会跟踪节点外框，但子卡正文换行后，多个自定义 Handle 的内部
    // y 坐标仍可能停留在旧布局。节点和每张子卡任一尺寸变化时都重新测量。
    syncHandles();
    const observer = new ResizeObserver(syncHandles);
    observer.observe(card);
    card
      .querySelectorAll<HTMLElement>(".process-result-item, .workflow-result-item-handle")
      .forEach((item) => observer.observe(item));
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [id, itemLayoutSignature, updateNodeInternals]);

  /*
   * 评测入口复用已有的 ProcessRoundEvaluation（旧结果卡那条评测小卡），不另做一套：
   * 用户要的是「位置挪一下」，不是新视觉语言。
   *
   * 触发走 artifact.actions 里 capability 为 evaluate 的那个动作——找不到就没有评测
   * 能力（流程 MD 写了 `- 支持评测：否`），此时 onRequest 为空，卡片也不会渲染评测条。
   */
  const evaluateAction = data.artifact.actions.find((action) => action.capability === "evaluate");
  const requestEval = evaluateAction
    ? () => {
        void data.onInteract({
          actionId: evaluateAction.id,
          selectedIds: data.artifact.selectedIds ?? [],
          feedback: "",
        });
      }
    : undefined;
  return (
    <>
      <WorkflowStageCard
        connectedSourceHandles={connectedSourceHandles}
        artifact={data.artifact}
        busy={data.busy}
        rootRef={cardRef}
        evaluation={
          <ProcessRoundEvaluation
            {...(data.evaluation ? { evaluation: data.evaluation } : {})}
            isLatest
            {...(requestEval ? { onRequest: requestEval } : {})}
            disabled={data.busy}
          />
        }
        onInteract={data.onInteract}
      />
      <CanvasNodeActions onRemove={data.onRemove} removeLabel={xy().deletePlanCard} />
    </>
  );
  },
  (previous, next) =>
    previous.id === next.id &&
    previous.data === next.data &&
    previous.selected === next.selected,
);

/**
 * 生成中的占位卡：骨架屏 + 一句在等什么。
 *
 * 复用画板本地结果卡的外壳和骨架样式，
 * 这样它和随后顶替它的真结果卡是同一个外形，切换时不会突然换一张卡。
 * 没有任何按钮——这个阶段用户没什么可操作的，给按钮只会让人点了没反应。
 */
const WorkflowPendingNode = React.memo(
  function WorkflowPendingNode({ data }: NodeProps<Node<WorkflowPendingData>>) {
  const failed = data.status === "failed";
  return (
    <article className={`canvas-node workflow-pending-card status-${failed ? "failed" : "review"}`}>
      <Handle type="target" position={Position.Left} className="node-handle" />
      <Handle type="source" position={Position.Right} className="node-handle" />
      <div className="node-inner">
        <div className="node-drag-surface">
          <div className="node-title-row">
            <h2>{data.title}</h2>
            <span className="workflow-pending-meta">
              {failed ? xy().genFailed : xy().generating}
            </span>
          </div>
          {/*
           * hint 只做无障碍播报，不上卡面。
           *
           * 标题右边已经有「生成中」，正文再来一句「创意生成中」就是同一件事说两遍，
           * 还白占一行把骨架屏往下推。屏幕阅读器仍能从 loading 区的 aria-label 拿到它。
           */}
        </div>
        {failed ? (
          <CanvasFailedState kind="generic" error={data.hint} />
        ) : (
          <div className="canvas-result-loading-wave-shell">
            <CanvasGeneratingWave variant="create" label={data.hint} />
          </div>
        )}
      </div>
    </article>
  );
  },
  (previous, next) => previous.data === next.data && previous.selected === next.selected,
);

const nodeTypes = {
  workbenchCard: WorkbenchCardNode,
  // 创意、话题、产品句三阶段共用同一个过程结果节点。
  workflowStage: WorkflowStageNode,
  // 结果还没落盘时的占位（骨架屏），第一份 artifact 一到就被顶掉。
  workflowPending: WorkflowPendingNode,
  imageAsset: ImageAssetNode,
  imageGroup: ImageGroupNode,
  organizationGroup: OrganizationGroupNode,
  workflowRunGroup: WorkflowRunGroupNode,
  workflowQuestion: WorkflowQuestionNode,
  storyboardAssetGroup: StoryboardAssetGroupNode,
  storyboardGallery: StoryboardGalleryNode,
  storyboardImageStack: StoryboardImageStackNode,
  promptCard: PromptCardNode,
  basicCanvas: BasicCanvasNode,
  canvasForm: CanvasFormCard,
  workflowFlowFrame: CanvasWorkflowFlowFrame,
};

// React Flow receives these on every controlled-node update. Keep their
// identities stable so dragging one node does not make the canvas reconcile
// unrelated configuration objects on every pointer frame.
const FLOW_PRO_OPTIONS = { hideAttribution: true };
const FLOW_DEFAULT_EDGE_OPTIONS = {
  type: "reference",
  markerEnd: {
    type: MarkerType.ArrowClosed,
    width: 11,
    height: 11,
    color: "var(--canvas-edge-color, #98a2b3)",
  },
  interactionWidth: 24,
};
const FLOW_EDGE_TYPES = { reference: CanvasReferenceEdge };
const FLOW_CONNECTION_LINE_STYLE = {
  stroke: "var(--canvas-edge-active, #98a2b3)",
  strokeWidth: 1.35,
};
const FLOW_MULTI_SELECT_KEYS = ["Shift", "Meta", "Control"];
const FLOW_PAN_ON_DRAG_HAND = [0, 1];
const FLOW_PAN_ON_DRAG_POINTER = [1];

function toRFEdges(edges: CanvasEdge[]): Edge[] {
  return edges.map((edge) => {
    const structural = isStructuralCanvasEdge(edge);
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: stableCanvasHandleId(edge.sourceHandle) ?? undefined,
      targetHandle: stableCanvasHandleId(edge.targetHandle) ?? undefined,
      data: { ...edge.data, generated: structural },
      reconnectable: !structural,
      deletable: !structural,
      zIndex: -1,
    };
  });
}

function fromRFEdges(edges: Edge[]): CanvasEdge[] {
  return edges.map((edge) => {
    const {
      connectedAt: _pulse,
      generated: _generated,
      sourceTitle: _sourceTitle,
      targetTitle: _targetTitle,
      payloadSummary: _payloadSummary,
      hovered: _hovered,
      ...data
    } = edge.data ?? {};
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: stableCanvasHandleId(edge.sourceHandle),
      targetHandle: stableCanvasHandleId(edge.targetHandle),
      ...(Object.keys(data).length ? { data } : {}),
    };
  });
}

function edgesEqual(a: CanvasEdge[], b: CanvasEdge[]) {
  if (a.length !== b.length) return false;
  return a.every(
    (edge, index) =>
      edge.id === b[index]?.id &&
      edge.source === b[index]?.source &&
      edge.target === b[index]?.target &&
      (edge.sourceHandle ?? null) === (b[index]?.sourceHandle ?? null) &&
      (edge.targetHandle ?? null) === (b[index]?.targetHandle ?? null) &&
      Boolean(edge.data?.paused) === Boolean(b[index]?.data?.paused) &&
      resolveCanvasEdgeKind(edge) === resolveCanvasEdgeKind(b[index]!),
  );
}

type CanvasSurfaceProps = {
  nodes: Node[];
  edges: CanvasEdge[];
  viewport: CanvasViewport;
  apiRef?: React.MutableRefObject<FlowCanvasApi | null>;
  interactionMode?: CanvasInteractionMode;
  spacePanning?: boolean;
  onInteractionModeChange?: (mode: CanvasInteractionMode) => void;
  onEdgesChangePersist: (edges: CanvasEdge[]) => void;
  onNodePositionsCommit: (positions: Array<{ id: string; x: number; y: number }>) => void;
  priorLayout?: CanvasLayoutPosition[] | null;
  onPriorLayoutPersist?: (positions: CanvasLayoutPosition[] | null) => void;
  onViewportPersist: (viewport: CanvasViewport) => void;
  onFilesDrop?: (files: File[], flowPosition: { x: number; y: number }, targetId?: string) => void;
  onPasteText?: (text: string, flowPosition: { x: number; y: number }) => void;
  onPasteFigmaClipboard?: (
    payload: ParsedFigmaClipboardPayload & { fallbackImageFile?: File },
    flowPosition: { x: number; y: number },
  ) => void;
  onPasteFigmaUrl?: (
    parsed: ParsedFigmaShareUrl,
    flowPosition: { x: number; y: number },
  ) => void;
  getTaskDraft?: (instanceId: string) => TaskDraft | undefined;
  onPasteClipboard?: (
    snapshot: CanvasClipboardSnapshot,
    options?: { anchor?: { x: number; y: number }; cascadeStep?: number; suppressFocus?: boolean },
  ) => { createdIds: string[]; nextSnapshot: CanvasClipboardSnapshot } | null;
  onBatchSaveAssets?: (nodeIds: readonly string[]) => void;
  onBatchDownload?: (nodeIds: readonly string[]) => void;
  onProjectFileDrop?: (
    file: ProjectFileDragPayload,
    flowPosition: { x: number; y: number },
  ) => void;
  onAddNode?: (kind: CanvasNodeCreationKind, flowPosition: { x: number; y: number }) => void;
  onGroupSelectedImages?: (imageIds: string[], geometry?: GroupMemberGeometry[]) => string | void;
  onGroupSelection?: (nodes: Node[]) => string | void;
  onSaveAsWorkflow?: (nodes: Node[]) => void;
  onMergeToTimeline?: (nodes: Node[]) => void;
  onRemoveGroupMembers?: (ids: string[]) => void;
  /** 只影响呈现，不改连线数据；用于右上角的“显示连线”开关。 */
  edgesVisible?: boolean;
  /** 小地图独立于节点和视口数据，随用户的画布偏好保存。 */
  /** 画布背景是显示层偏好，不该影响已有的节点/连线能力。 */
  background?: "dots" | "grid" | "none";
  tone?:
    | "default"
    | "warm-gray"
    | "cool-gray"
    | "paper"
    | "sage"
    | "mist-blue"
    | "lavender"
    | "blush"
    | "sand";
  empty?: boolean;
};

type AlignmentGuidesStore = {
  get: () => CanvasAlignmentGuide[];
  set: (next: CanvasAlignmentGuide[]) => void;
  subscribe: (listener: () => void) => () => void;
};

function sameAlignmentGuides(
  a: readonly CanvasAlignmentGuide[],
  b: readonly CanvasAlignmentGuide[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ga = a[i]!;
    const gb = b[i]!;
    if (
      ga.orientation !== gb.orientation ||
      ga.pos !== gb.pos ||
      ga.from !== gb.from ||
      ga.to !== gb.to
    ) {
      return false;
    }
  }
  return true;
}

function createAlignmentGuidesStore(): AlignmentGuidesStore {
  let current: CanvasAlignmentGuide[] = [];
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (next) => {
      if (sameAlignmentGuides(current, next)) return;
      current = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const SmartAlignmentGuidesLayer = React.memo(function SmartAlignmentGuidesLayer({
  store,
}: {
  store: AlignmentGuidesStore;
}) {
  const guides = React.useSyncExternalStore(store.subscribe, store.get, store.get);
  return (
    <ViewportPortal>
      <div className="canvas-smart-guides-layer" aria-hidden="true">
        {guides.map((guide, index) => {
          const start = Math.min(guide.from, guide.to);
          const span = Math.max(0, Math.abs(guide.to - guide.from));
          return guide.orientation === "vertical" ? (
            <div
              key={`v-${index}`}
              className="canvas-smart-guide-line is-vertical"
              style={{
                transform: `translate3d(${guide.pos}px, ${start}px, 0)`,
                height: `${span}px`,
              }}
            />
          ) : (
            <div
              key={`h-${index}`}
              className="canvas-smart-guide-line is-horizontal"
              style={{
                transform: `translate3d(${start}px, ${guide.pos}px, 0)`,
                width: `${span}px`,
              }}
            />
          );
        })}
      </div>
    </ViewportPortal>
  );
});

function CanvasSurface({
  nodes: desiredNodes,
  edges: desiredEdges,
  viewport,
  apiRef,
  interactionMode = "pointer",
  spacePanning = false,
  onInteractionModeChange: _onInteractionModeChange,
  onEdgesChangePersist,
  onNodePositionsCommit,
  priorLayout,
  onPriorLayoutPersist,
  onViewportPersist,
  onFilesDrop,
  onPasteText,
  onPasteFigmaClipboard,
  onPasteFigmaUrl,
  getTaskDraft,
  onPasteClipboard,
  onBatchSaveAssets,
  onBatchDownload,
  onProjectFileDrop,
  onAddNode,
  onGroupSelectedImages,
  onGroupSelection,
  onSaveAsWorkflow,
  onMergeToTimeline,
  onRemoveGroupMembers,
  edgesVisible = true,
  background = "dots",
  tone = "default",
  empty,
}: CanvasSurfaceProps) {
  const history = useCanvasHistory();
  const idleWork = useCanvasIdleWork();
  const selectionChrome = canvasSelectionChrome(useCanvasLocale());
  const canvasRootRef = React.useRef<HTMLDivElement>(null);
  const [nodes, setNodes] = useNodesState<Node>(desiredNodes);
  const liveDragNodes = React.useRef(nodes);
  liveDragNodes.current = nodes;
  const dragBaseline = React.useRef<Node[] | null>(null);
  const [edges, setEdges] = React.useState<Edge[]>(() => toRFEdges(desiredEdges));
  const edgesRef = React.useRef(edges);
  const [isFileDrag, setIsFileDrag] = React.useState(false);
  const [isConnecting, setIsConnecting] = React.useState(false);
  const [hoveredEdgeId, setHoveredEdgeId] = React.useState<string | null>(null);
  const hoveredEdgeTimerRef = React.useRef<number | null>(null);
  const [tidyReviewVisible, setTidyReviewVisible] = React.useState(false);
  const altDragClonedRef = React.useRef(false);
  const [hoveredNodeId, setHoveredNodeId] = React.useState<string | null>(null);
  const hoveredNodeTimerRef = React.useRef<number | null>(null);
  const clearHoverTimers = React.useCallback(() => {
    if (hoveredNodeTimerRef.current !== null) {
      window.clearTimeout(hoveredNodeTimerRef.current);
      hoveredNodeTimerRef.current = null;
    }
    if (hoveredEdgeTimerRef.current !== null) {
      window.clearTimeout(hoveredEdgeTimerRef.current);
      hoveredEdgeTimerRef.current = null;
    }
  }, []);
  React.useEffect(() => clearHoverTimers, [clearHoverTimers]);
  const alignmentGuidesStoreRef = React.useRef<AlignmentGuidesStore | null>(null);
  if (!alignmentGuidesStoreRef.current) {
    alignmentGuidesStoreRef.current = createAlignmentGuidesStore();
  }
  const dragOtherBoxesCacheRef = React.useRef<{
    dragKey: string;
    boxes: CanvasNodeBox[];
  } | null>(null);
  const resolveDragOtherBoxes = React.useCallback(
    (nodesSnapshot: readonly Node[], movingIds: ReadonlySet<string>): CanvasNodeBox[] => {
      const dragKey = [...movingIds].sort().join(",");
      if (dragOtherBoxesCacheRef.current?.dragKey === dragKey) {
        return dragOtherBoxesCacheRef.current.boxes;
      }
      const otherBoxes: CanvasNodeBox[] = [];
      for (const candidate of nodesSnapshot) {
        if (
          movingIds.has(candidate.id) ||
          candidate.hidden ||
          candidate.parentId ||
          candidate.type === "promptCard"
        ) {
          continue;
        }
        const size = tidyNodeSize(candidate);
        otherBoxes.push({
          id: candidate.id,
          x: candidate.position.x,
          y: candidate.position.y,
          width: size.w,
          height: size.h,
        });
      }
      dragOtherBoxesCacheRef.current = { dragKey, boxes: otherBoxes };
      return otherBoxes;
    },
    [],
  );
  const gpuDragSessionRef = React.useRef<GpuDragSession | null>(null);
  const lastCommittedGpuDragPositionsRef = React.useRef<Map<string, { x: number; y: number }> | null>(
    null,
  );
  const lastPersistedViewportRef = React.useRef<CanvasViewport | null>(null);
  const [contextMenu, setContextMenu] = React.useState<{
    open: boolean;
    x: number;
    y: number;
    flow: { x: number; y: number };
    nodeId: string | null;
  }>({ open: false, x: 0, y: 0, flow: { x: 0, y: 0 }, nodeId: null });
  const altKeyDownRef = React.useRef(false);
  const lastPointerScreenRef = React.useRef<{ x: number; y: number } | null>(null);
  const clipboardSnapshotRef = React.useRef<CanvasClipboardSnapshot | null>(null);
  const lockedStorageKey = `loom:canvas-locked-nodes:${getCanvasHostContext().projectId || "default"}`;
  const [persistedLockedIds, setPersistedLockedIds] = useCanvasState<string[]>(
    "workbenchLockedNodeIds",
    [],
  );
  const lockedNodeIds = React.useMemo(
    () => new Set(Array.isArray(persistedLockedIds) ? persistedLockedIds : []),
    [persistedLockedIds],
  );
  const lockedNodeIdsRef = React.useRef(lockedNodeIds);
  lockedNodeIdsRef.current = lockedNodeIds;
  const migratedLockKeyRef = React.useRef<string>("");
  React.useEffect(() => {
    if (migratedLockKeyRef.current === lockedStorageKey) return;
    migratedLockKeyRef.current = lockedStorageKey;
    if (Array.isArray(persistedLockedIds) && persistedLockedIds.length > 0) return;
    try {
      const raw = window.localStorage?.getItem(lockedStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      const legacy = Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [];
      if (legacy.length > 0) setPersistedLockedIds(legacy);
    } catch {
      // Ignore storage errors
    }
  }, [lockedStorageKey, persistedLockedIds, setPersistedLockedIds]);
  React.useEffect(() => {
    const syncAlt = (event: KeyboardEvent | PointerEvent | MouseEvent) => {
      altKeyDownRef.current = Boolean(event.altKey);
    };
    const clearAlt = () => {
      altKeyDownRef.current = false;
    };
    window.addEventListener("keydown", syncAlt, true);
    window.addEventListener("keyup", syncAlt, true);
    window.addEventListener("pointerdown", syncAlt, true);
    window.addEventListener("mousedown", syncAlt, true);
    window.addEventListener("blur", clearAlt);
    document.addEventListener("visibilitychange", clearAlt);
    return () => {
      window.removeEventListener("keydown", syncAlt, true);
      window.removeEventListener("keyup", syncAlt, true);
      window.removeEventListener("pointerdown", syncAlt, true);
      window.removeEventListener("mousedown", syncAlt, true);
      window.removeEventListener("blur", clearAlt);
      document.removeEventListener("visibilitychange", clearAlt);
    };
  }, []);
  const [connectionNotice, setConnectionNotice] = React.useState("");
  const [sourceMenuRequest, setSourceMenuRequest] = React.useState<{
    nodeId: string;
    nonce: number;
  } | null>(null);
  const [paneMenu, setPaneMenu] = React.useState({
    open: false,
    screen: { x: 0, y: 0 },
    flow: { x: 0, y: 0 },
  });
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  const [nodeZIndices, setNodeZIndices] = useCanvasState<Record<string, number>>(
    "workbenchNodeZIndices",
    {},
  );
  const paneMenuScale = useStore((state) => (paneMenu.open ? state.transform[2] : 1));
  const connectionCancelledRef = React.useRef(false);
  const reconnectingIdRef = React.useRef<string | undefined>(undefined);
  const cancelConnection = useStore((state) => state.cancelConnection);
  React.useEffect(() => {
    if (!connectionNotice || isConnecting) return;
    const timer = window.setTimeout(() => setConnectionNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [connectionNotice, isConnecting]);
  const uiHost = useCanvasUiHost();
  const isChineseLocale = useCanvasLocale() !== "en";
  const showQuickNotice = React.useCallback((message: string) => {
    setConnectionNotice(message);
  }, []);
  const figmaCopySeqRef = React.useRef(0);
  const figmaCopyPendingRef = React.useRef(false);
  const emptySelectedNodesRef = React.useRef<Node[]>([]);

  const [isMarqueeSelecting, setIsMarqueeSelecting] = React.useState(false);
  const selectingRef = React.useRef(false);
  const selectedNodes = React.useMemo(() => nodes.filter((node) => node.selected), [nodes]);
  const selectedIdsKey = React.useMemo(
    () => JSON.stringify(selectedNodes.map((node) => node.id)),
    [selectedNodes],
  );
  // Freeze downstream selection effects (Shell/Stage events, lineage graph, edge re-styling)
  // while the user is actively dragging a marquee box, then commit once on pointer release.
  const committedSelectedIdsKeyRef = React.useRef(selectedIdsKey);
  if (!isMarqueeSelecting) {
    committedSelectedIdsKeyRef.current = selectedIdsKey;
  }
  const committedSelectedIdsKey = committedSelectedIdsKeyRef.current;
  const draggingRef = React.useRef(false);
  const minimapNodesRef = React.useRef(nodes);
  if (!isMarqueeSelecting && !draggingRef.current) {
    minimapNodesRef.current = nodes;
  }
  const minimapNodes = minimapNodesRef.current;
  const toolbarSelectedNodesRef = React.useRef(selectedNodes);
  if (!isMarqueeSelecting && !draggingRef.current) {
    toolbarSelectedNodesRef.current = selectedNodes;
  }
  const toolbarSelectedNodes = toolbarSelectedNodesRef.current;
  const selectedImageIds = React.useMemo(
    () =>
      selectedNodes.every((node) => node.type === "imageAsset" && !node.parentId)
        ? selectedNodes.map((node) => node.id)
        : [],
    [selectedNodes],
  );
  const selectedNodeIdsRef = React.useRef<Set<string>>(new Set());
  const pointerSelectionRef = React.useRef<Set<string> | null>(null);
  const pendingActivationNodeIdsRef = React.useRef<string[] | null>(null);
  const pendingHistorySelectUntilRef = React.useRef<number>(0);
  // Selection is the only owner of composer visibility. No second focus state
  // may keep a composer alive after multiselect, deselection or node removal.
  const activeComposerOwnerId = React.useMemo(() => {
    if (isMarqueeSelecting) return null;
    return selectedNodes.length === 1 && !edges.some((edge) => edge.selected)
      ? selectedNodes[0]!.id
      : null;
  }, [isMarqueeSelecting, selectedNodes, edges]);
  const { setViewport, getViewport, screenToFlowPosition, zoomIn, zoomOut, fitView } =
    useReactFlow();
  const handleMiniMapFitView = React.useCallback(() => {
    void fitView({ padding: 0.2, minZoom: 0.1, maxZoom: 1, duration: 220 });
  }, [fitView]);
  const flowWidth = useStore((state) => state.width);
  const flowHeight = useStore((state) => state.height);
  const movingRef = React.useRef(false);
  const wheelGesturingRef = React.useRef(false);
  const commitLiveWheelZoomRef = React.useRef<(() => void) | null>(null);
  const interactionActiveRef = React.useRef(false);
  const movementIdleTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const setCanvasInteractionActive = useCanvasInteractionActivity();
  const movingClassActiveRef = React.useRef(false);
  const syncInteractionActivity = React.useCallback(() => {
    const moving = movingRef.current;
    if (movingClassActiveRef.current !== moving) {
      movingClassActiveRef.current = moving;
      canvasRootRef.current?.classList.toggle("is-moving", moving);
    }
    const active = draggingRef.current || moving || selectingRef.current;
    if (interactionActiveRef.current === active) return;
    interactionActiveRef.current = active;
    canvasRootRef.current?.classList.toggle("is-interacting", active);
    setCanvasInteractionActive(active);
  }, [setCanvasInteractionActive]);

  React.useEffect(
    () => () => {
      if (movementIdleTimer.current) clearTimeout(movementIdleTimer.current);
      if (gpuDragSessionRef.current) {
        cleanupGpuDragSession(gpuDragSessionRef.current, canvasRootRef.current);
        gpuDragSessionRef.current = null;
      }
      interactionActiveRef.current = false;
      setCanvasInteractionActive(false);
    },
    [setCanvasInteractionActive],
  );
  const skipEdgeEcho = React.useRef(false);
  const edgeSyncReadyRef = React.useRef(false);
  const viewportReady = React.useRef(false);
  const focusViewportLockUntilRef = React.useRef(0);
  const fileDragDepth = React.useRef(0);
  const desiredNodesSigRef = React.useRef("");
  const desiredNodePositionsRef = React.useRef(
    new Map(desiredNodes.map((node) => [node.id, { x: node.position.x, y: node.position.y }])),
  );
  const nodeDataSignatureRef = React.useRef(new WeakMap<object, string>());
  const sharedObjectIdsRef = React.useRef<{ map: WeakMap<object, number>; nextId: number }>({
    map: new WeakMap(),
    nextId: 1,
  });
  const stackDataSignature = React.useRef(createStoryboardStackSignature());
  const priorLayoutRef = React.useRef<CanvasLayoutPosition[] | null>(priorLayout ?? null);

  React.useEffect(() => {
    priorLayoutRef.current = priorLayout ?? null;
  }, [priorLayout]);
  // 已完成「首次居中」的派生卡 id：处理过的卡永不再被自动移动，从根上杜绝拖动联动
  const centeredRef = React.useRef<Set<string>>(new Set());
  const promptCollisionRef = React.useRef<Set<string>>(new Set());

  const focusNodesById = React.useCallback(
    (nodeIds: string[]) => {
      const currentNodes = liveDragNodes.current;
      const wanted = new Set(nodeIds);
      const targets = currentNodes.filter((node) => wanted.has(node.id));
      if (targets.length === 0) return false;
      if (targets.length === 1) {
        const target = targets[0]!;
        const byId = new Map(currentNodes.map((n) => [n.id, n]));
        let worldX = target.position.x;
        let worldY = target.position.y;
        let cursor = target.parentId ? byId.get(target.parentId) : undefined;
        const visited = new Set<string>([target.id]);
        while (cursor && !visited.has(cursor.id)) {
          visited.add(cursor.id);
          worldX += cursor.position.x;
          worldY += cursor.position.y;
          cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
        }
        const width = target.measured?.width || target.width || 350;
        const height = target.measured?.height || target.height || 360;
        const nextViewport = focusedNodeViewport({
          viewportWidth: flowWidth,
          viewportHeight: flowHeight,
          node: {
            x: worldX,
            y: worldY,
            width,
            height,
          },
        });
        focusViewportLockUntilRef.current = performance.now() + 900;
        void setViewport(nextViewport, { duration: 260 });
        return true;
      }
      focusViewportLockUntilRef.current = performance.now() + 900;
      void fitView({
        nodes: targets,
        padding: 0.24,
        minZoom: 0.1,
        maxZoom: 1.25,
        duration: 260,
      });
      return true;
    },
    [fitView, flowHeight, flowWidth, setViewport],
  );

  const activateNodesByIds = React.useCallback(
    (rawIds: readonly string[]) => {
      const ids = normalizeNodeIdList(rawIds);
      if (ids.length === 0) return false;
      const currentIds = new Set(liveDragNodes.current.map((node) => node.id));
      if (!ids.every((id) => currentIds.has(id))) {
        pendingActivationNodeIdsRef.current = ids;
        return false;
      }
      pendingActivationNodeIdsRef.current = null;
      pendingHistorySelectUntilRef.current = 0;
      const wanted = new Set(ids);
      selectedNodeIdsRef.current = wanted;
      setEdges((current) =>
        current.some((edge) => edge.selected)
          ? current.map((edge) => (edge.selected ? { ...edge, selected: false } : edge))
          : current,
      );
      const active = document.activeElement;
      const singleId = ids.length === 1 ? ids[0] : null;
      if (
        !singleId ||
        !(active instanceof HTMLElement) ||
        active.closest(".react-flow__node")?.getAttribute("data-id") !== singleId
      ) {
        canvasRootRef.current?.focus({ preventScroll: true });
      }
      setNodes((current) =>
        current.map((node) =>
          node.selected === wanted.has(node.id)
            ? node
            : { ...node, selected: wanted.has(node.id) },
        ),
      );
      return true;
    },
    [setEdges, setNodes],
  );

  const activateNodeById = React.useCallback(
    (nodeId: string) => activateNodesByIds([nodeId]),
    [activateNodesByIds],
  );

  React.useEffect(() => {
    const pendingIds = pendingActivationNodeIdsRef.current;
    if (pendingIds && pendingIds.length > 0) activateNodesByIds(pendingIds);
  }, [activateNodesByIds, nodes]);

  // interactionMode 由上层注入：可含「空格按住」的临时抓手
  const isHandMode = interactionMode === "hand";

  const lastFileReferencesSignature = React.useRef("");
  React.useEffect(() => {
    const projectId = getCanvasHostContext().projectId;
    // File references depend on business data, never live drag positions.
    const references = projectFileReferences(desiredNodes);
    const publish = () =>
      emitLoomCanvasEvent("loom:project-file-references", { projectId, references });
    const signature = JSON.stringify([projectId, references]);
    if (signature !== lastFileReferencesSignature.current) {
      lastFileReferencesSignature.current = signature;
      publish();
    }
    return onLoomCanvasEvent("loom:request-project-file-references", (detail) => {
      if (detail?.projectId === projectId) publish();
    });
  }, [desiredNodes]);

  React.useEffect(() => {
    return onLoomCanvasEvent("loom:locate-project-file", (detail) => {
      if (detail?.projectId && detail.projectId !== getCanvasHostContext().projectId) return;
      const fileName = normalizedProjectFilePath(detail?.fileName);
      if (!fileName) return;
      const currentNodes = liveDragNodes.current;
      const ids = projectFileNodeIds(currentNodes, fileName);
      const currentIndex = ids.findIndex((id) =>
        currentNodes.some((node) => node.id === id && node.selected),
      );
      const targetId = ids[(currentIndex + 1) % ids.length];
      const target = targetId ? currentNodes.find((node) => node.id === targetId) : undefined;
      emitLoomCanvasEvent("loom:project-file-location-result", {
        fileName: detail.fileName,
        found: Boolean(target),
      });
      if (!target) return;
      setNodes((current) => current.map((node) => ({ ...node, selected: node.id === target.id })));
      window.requestAnimationFrame(() => {
        void fitView({
          nodes: [target],
          padding: 0.55,
          minZoom: 0.45,
          maxZoom: 1.25,
          duration: 260,
        });
      });
    });
  }, [fitView, setNodes]);

  const [aiHighlightIds, setAiHighlightIds] = React.useState<readonly string[]>([]);
  const aiHighlightTimerRef = React.useRef<number | null>(null);
  const flashAiHighlight = React.useCallback((ids: readonly string[], durationMs = 3200) => {
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return;
    setAiHighlightIds(unique);
    if (aiHighlightTimerRef.current !== null) {
      window.clearTimeout(aiHighlightTimerRef.current);
    }
    aiHighlightTimerRef.current = window.setTimeout(() => {
      aiHighlightTimerRef.current = null;
      setAiHighlightIds([]);
    }, durationMs);
  }, []);

  React.useEffect(
    () => () => {
      if (aiHighlightTimerRef.current !== null) {
        window.clearTimeout(aiHighlightTimerRef.current);
      }
    },
    [],
  );

  const resolveNodeSummary = React.useCallback(
    (node: Node) => resolveCanvasNodeSummary(node, { image: xy().image, card: xy().card }),
    [],
  );

  const lastEmittedSelectionSignatureRef = React.useRef("");
  React.useEffect(() => {
    const selectedIds: string[] = JSON.parse(committedSelectedIdsKey);
    const idSet = new Set(selectedIds);
    const selectedMeta = desiredNodes.filter((node) => idSet.has(node.id)).map(resolveNodeSummary);
    const signature = JSON.stringify([selectedIds, selectedMeta]);
    if (signature === lastEmittedSelectionSignatureRef.current) return;
    lastEmittedSelectionSignatureRef.current = signature;
    emitLoomCanvasEvent("loom:canvas-selection-changed", {
      selectedIds,
      selectedNodes: selectedMeta,
    });
  }, [desiredNodes, resolveNodeSummary, committedSelectedIdsKey]);

  React.useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const isUndo = key === "z" && !event.shiftKey;
      const isRedo = (key === "z" && event.shiftKey) || (key === "y" && !event.metaKey);
      if (!isUndo && !isRedo) return;
      const root = canvasRootRef.current;
      if (!isCanvasElementVisible(root)) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const checkEl = target ?? active;
      if (
        checkEl &&
        (checkEl.closest(CANVAS_INPUT_SELECTOR) ||
          checkEl.closest(CANVAS_OVERLAY_SELECTOR) ||
          checkEl.closest(".clip-canvas-node") ||
          checkEl.closest(".composer-editor-surface") ||
          checkEl.closest('[role="dialog"]'))
      ) {
        return;
      }
      if (isUndo && !history.canUndo) return;
      if (isRedo && !history.canRedo) return;
      event.preventDefault();
      event.stopPropagation();
      if (isRedo) history.redo();
      else history.undo();
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [history]);

  const pendingLocateRef = React.useRef<{ ids: string[]; expiresAt: number } | null>(null);
  const pendingAutoFollowRef = React.useRef<{
    ids: string[];
    expiresAt: number;
    requestedAt: number;
  } | null>(null);
  const seenCanvasNodeIdsRef = React.useRef<Set<string>>(new Set());
  const hasSettledInitialNodesRef = React.useRef(false);
  const autoFollowedAtRef = React.useRef<Map<string, number>>(new Map());
  const scheduleFitToNodeIds = React.useCallback(
    (nodeIds: readonly string[], options: { padding: number; minZoom: number; maxZoom: number; duration: number }) => {
      const targetRefs = nodeIds.map((id) => ({ id }));
      // Wait two animation frames so React Flow commits the new nodes and ResizeObserver measures them.
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (interactionActiveRef.current) return;
          void fitView({
            nodes: targetRefs,
            padding: options.padding,
            minZoom: options.minZoom,
            maxZoom: options.maxZoom,
            duration: options.duration,
          });
        });
      });
    },
    [fitView],
  );

  React.useEffect(() => {
    for (const node of nodes) {
      seenCanvasNodeIdsRef.current.add(node.id);
    }
    hasSettledInitialNodesRef.current = true;
    const pendingFollow = pendingAutoFollowRef.current;
    if (pendingFollow) {
      const now = Date.now();
      if (now > pendingFollow.expiresAt || interactionActiveRef.current) {
        pendingAutoFollowRef.current = null;
      } else {
        const idSet = new Set(pendingFollow.ids);
        const targets = nodes.filter((node) => idSet.has(node.id));
        const hasDimensions = targets.some(
          (node) => (node.measured?.width ?? node.width ?? 0) > 0,
        );
        if (targets.length > 0 && (hasDimensions || now - pendingFollow.requestedAt >= 350)) {
          pendingAutoFollowRef.current = null;
          const targetIds = targets.map((item) => item.id);
          for (const id of targetIds) autoFollowedAtRef.current.set(id, now);
          flashAiHighlight(targetIds, 3400);
          scheduleFitToNodeIds(targetIds, {
            padding: 0.48,
            minZoom: 0.45,
            maxZoom: 1.05,
            duration: 340,
          });
        }
      }
    }
    const pending = pendingLocateRef.current;
    if (!pending) return;
    if (Date.now() > pending.expiresAt) {
      pendingLocateRef.current = null;
      return;
    }
    const idSet = new Set(pending.ids);
    const targets = nodes.filter((node) => idSet.has(node.id));
    if (targets.length === 0) return;
    pendingLocateRef.current = null;
    setNodes((current) => current.map((node) => ({ ...node, selected: idSet.has(node.id) })));
    flashAiHighlight(
      targets.map((item) => item.id),
      2800,
    );
    window.requestAnimationFrame(() => {
      void fitView({
        nodes: targets,
        padding: targets.length > 1 ? 0.3 : 0.48,
        minZoom: 0.35,
        maxZoom: 1.25,
        duration: 280,
      });
    });
  }, [fitView, flashAiHighlight, nodes, scheduleFitToNodeIds, setNodes]);

  React.useEffect(() => {
    const offLocateNode = onLoomCanvasEvent("loom:locate-canvas-node", (detail) => {
      const ids =
        Array.isArray(detail?.nodeIds) && detail.nodeIds.length > 0
          ? detail.nodeIds.filter(
              (item): item is string => typeof item === "string" && item.trim().length > 0,
            )
          : detail?.nodeId?.trim()
            ? [detail.nodeId.trim()]
            : [];
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const targets = liveDragNodes.current.filter((node) => idSet.has(node.id));
      if (targets.length === 0) {
        pendingLocateRef.current = { ids, expiresAt: Date.now() + 6000 };
        return;
      }
      pendingLocateRef.current = null;
      setNodes((current) => current.map((node) => ({ ...node, selected: idSet.has(node.id) })));
      flashAiHighlight(
        targets.map((item) => item.id),
        2800,
      );
      window.requestAnimationFrame(() => {
        void fitView({
          nodes: targets,
          padding: targets.length > 1 ? 0.3 : 0.48,
          minZoom: 0.35,
          maxZoom: 1.25,
          duration: 280,
        });
      });
    });
    const offAiTouched = onLoomCanvasEvent("loom:ai-touched-nodes", (detail) => {
      if (Array.isArray(detail?.nodeIds) && detail.nodeIds.length > 0) {
        flashAiHighlight(detail.nodeIds, 3400);
        const idSet = new Set(detail.nodeIds);
        const touchedNodes = liveDragNodes.current.filter((node) => idSet.has(node.id));
        const root = canvasRootRef.current;
        let offscreen = false;
        if (root && touchedNodes.length > 0) {
          const rect = root.getBoundingClientRect();
          const vp = getViewport();
          const anyVisible = touchedNodes.some((node) => {
            const sx = node.position.x * vp.zoom + vp.x;
            const sy = node.position.y * vp.zoom + vp.y;
            const sw = (node.measured?.width ?? 280) * vp.zoom;
            const sh = (node.measured?.height ?? 180) * vp.zoom;
            return sx + sw >= 0 && sx <= rect.width && sy + sh >= 0 && sy <= rect.height;
          });
          offscreen = !anyVisible;
        }
        const now = Date.now();
        const brandNewIds = hasSettledInitialNodesRef.current
          ? detail.nodeIds.filter((id) => !seenCanvasNodeIdsRef.current.has(id))
          : [];
        const shouldAutoFollow =
          !interactionActiveRef.current &&
          (detail.phase === "creating" || brandNewIds.length > 0);
        if (shouldAutoFollow) {
          const candidateIds = detail.phase === "creating" ? detail.nodeIds : brandNewIds;
          const followIds = candidateIds.filter((id) => {
            const prevAt = autoFollowedAtRef.current.get(id);
            return prevAt === undefined || now - prevAt > 2500;
          });
          if (followIds.length > 0) {
            const followIdSet = new Set(followIds);
            const presentTargets = touchedNodes.filter((node) => followIdSet.has(node.id));
            const allPresentHaveSize =
              presentTargets.length === followIds.length &&
              presentTargets.every((node) => (node.measured?.width ?? node.width ?? 0) > 0);
            if (allPresentHaveSize) {
              pendingAutoFollowRef.current = null;
              for (const id of followIds) autoFollowedAtRef.current.set(id, now);
              scheduleFitToNodeIds(followIds, {
                padding: 0.48,
                minZoom: 0.45,
                maxZoom: 1.05,
                duration: 340,
              });
            } else {
              pendingAutoFollowRef.current = {
                ids: followIds,
                requestedAt: now,
                expiresAt: now + 5000,
              };
            }
          }
        }
        emitLoomCanvasEvent("loom:ai-touched-summary", {
          nodeIds: detail.nodeIds,
          titles: touchedNodes.map((node) => resolveNodeSummary(node).title),
          offscreen,
          phase: detail.phase,
          at: detail.at ?? Date.now(),
        });
      }
    });
    return () => {
      offLocateNode();
      offAiTouched();
    };
  }, [fitView, flashAiHighlight, getViewport, resolveNodeSummary, scheduleFitToNodeIds, setNodes]);

  const [deliverableNodeIds, setDeliverableNodeIds] = React.useState<Set<string>>(() => new Set());

  React.useEffect(() => {
    const offDeliverables = onLoomCanvasEvent("loom:project-deliverables-changed", (detail) => {
      if (!detail || !Array.isArray(detail.cardIds)) return;
      const next = new Set(
        detail.cardIds.filter((id): id is string => typeof id === "string" && id.length > 0),
      );
      setDeliverableNodeIds(next);
    });
    emitLoomCanvasEvent("loom:request-project-deliverables");
    return offDeliverables;
  }, []);

  const visibleNodes = React.useMemo(() => {
    if (aiHighlightIds.length === 0 && deliverableNodeIds.size === 0) return nodes;
    const highlightSet = aiHighlightIds.length > 0 ? new Set(aiHighlightIds) : null;
    return nodes.map((node) => {
      const wantHighlight = Boolean(highlightSet?.has(node.id));
      const wantDeliverable = deliverableNodeIds.has(node.id);
      if (!wantHighlight && !wantDeliverable) return node;
      let className = node.className ?? "";
      let changed = false;
      if (wantHighlight && !className.includes("is-ai-highlight")) {
        className = className ? `${className} is-ai-highlight` : "is-ai-highlight";
        changed = true;
      }
      if (wantDeliverable && !className.includes("is-loom-deliverable")) {
        className = className ? `${className} is-loom-deliverable` : "is-loom-deliverable";
        changed = true;
      }
      return changed ? { ...node, className } : node;
    });
  }, [aiHighlightIds, deliverableNodeIds, nodes]);

  const nodesWithEdges = React.useMemo(() => {
    const ids = new Set<string>();
    if (!edgesVisible) return ids;
    for (const edge of edges) {
      ids.add(edge.source);
      ids.add(edge.target);
    }
    return ids;
  }, [edges, edgesVisible]);

  const lineageState = React.useMemo(() => {
    if (!edgesVisible)
      return { seeds: new Set<string>(), highlight: computeLineageHighlight(new Set(), []) };
    const selectedIds = new Set<string>(JSON.parse(committedSelectedIdsKey));
    const seeds = new Set<string>();
    if (selectedIds.size > 0) {
      for (const id of selectedIds) seeds.add(id);
    } else if (hoveredNodeId) {
      seeds.add(hoveredNodeId);
    } else if (hoveredEdgeId) {
      const hoveredEdge = edges.find((edge) => edge.id === hoveredEdgeId);
      if (hoveredEdge) {
        seeds.add(hoveredEdge.source);
        seeds.add(hoveredEdge.target);
      }
    }
    return { seeds, highlight: computeLineageHighlight(seeds, edges) };
  }, [edges, edgesVisible, hoveredEdgeId, hoveredNodeId, committedSelectedIdsKey]);

  const visibleEdges = React.useMemo(() => {
    if (!edgesVisible) return [];
    const selectedIds = new Set<string>(JSON.parse(committedSelectedIdsKey));
    const titles = new Map(
      desiredNodes.map((node) => {
        const data = node.data as {
          node?: { title?: string; kind?: string };
          artifact?: { title?: string };
          title?: string;
          label?: string;
        };
        return [
          node.id,
          data.node?.title ||
            data.artifact?.title ||
            data.title ||
            data.label ||
            (node.type === "imageAsset" ? xy().image : xy().card),
        ];
      }),
    );
    const endpointStates = canvasEdgeNodeStates(desiredNodes, selectedIds);
    const hasLineageFocus = lineageState.seeds.size > 0;
    const { upstreamEdgeIds, downstreamEdgeIds, relatedEdgeIds } = lineageState.highlight;
    return edges
      .filter(
        (edge) =>
          endpointStates.get(edge.source)?.visible && endpointStates.get(edge.target)?.visible,
      )
      .map((edge) => {
        const isUpstream = upstreamEdgeIds.has(edge.id);
        const isDownstream = downstreamEdgeIds.has(edge.id);
        const isDirectRelated =
          endpointStates.get(edge.source)?.related || endpointStates.get(edge.target)?.related;
        const isRelated =
          relatedEdgeIds.has(edge.id) ||
          isDirectRelated ||
          edge.id === hoveredEdgeId ||
          edge.selected;
        return {
          ...edge,
          zIndex: Math.max(
            edge.zIndex ?? -1,
            endpointStates.get(edge.source)!.edgeFloor,
            endpointStates.get(edge.target)!.edgeFloor,
            isRelated && hasLineageFocus ? 12 : -1,
          ),
          ariaLabel: `${titles.get(edge.source) ?? xy().source} → ${titles.get(edge.target) ?? xy().target}，${isStructuralCanvasEdge(edge) ? xy().genSource : isProvenanceCanvasEdge(edge) ? cr().provenanceLink : xy().assetRef}`,
          data: {
            ...edge.data,
            sourceTitle: titles.get(edge.source),
            targetTitle: titles.get(edge.target),
            hovered: edge.id === hoveredEdgeId,
          },
          className: [
            edge.id === hoveredEdgeId ? "is-hover-highlight" : "",
            isStructuralCanvasEdge(edge) ? "is-structural" : "",
            isProvenanceCanvasEdge(edge) ? "is-provenance" : "",
            isDataFlowCanvasEdge(edge) && edge.data?.paused ? "is-paused" : "",
            hasLineageFocus
              ? isUpstream
                ? "is-related is-lineage-upstream"
                : isDownstream
                  ? "is-related is-lineage-downstream"
                  : isRelated
                    ? "is-related"
                    : "is-muted"
              : "",
          ]
            .filter(Boolean)
            .join(" "),
        };
      });
  }, [edgesVisible, edges, desiredNodes, committedSelectedIdsKey, hoveredEdgeId, lineageState]);

  const highlightNode = React.useMemo(() => {
    const endpointIds = edgesVisible
      ? new Set(
          edges
            .filter((edge) => edge.id === hoveredEdgeId || edge.selected)
            .flatMap((edge) => [edge.source, edge.target]),
        )
      : new Set<string>();
    const lineageNodeIds =
      edgesVisible && lineageState.highlight.relatedEdgeIds.size > 0
        ? lineageState.highlight.relatedNodeIds
        : new Set<string>();
    const hasLocks = lockedNodeIds.size > 0;
    const hasZOverrides = Object.keys(nodeZIndices).length > 0;
    if (!endpointIds.size && !lineageNodeIds.size && !hasLocks && !hasZOverrides) return null;
    const cached = new WeakMap<Node, Node>();
    return (node: Node): Node => {
      const isEndpoint = endpointIds.has(node.id);
      const isLineage = lineageNodeIds.has(node.id) && !lineageState.seeds.has(node.id);
      const isLocked = lockedNodeIds.has(node.id);
      const overrideZ = nodeZIndices[node.id];
      const hasOverrideZ = typeof overrideZ === "number" && node.zIndex !== overrideZ;
      if (!isEndpoint && !isLineage && !isLocked && !hasOverrideZ) return node;
      let highlighted = cached.get(node);
      if (!highlighted) {
        const extraClasses = [
          node.className ?? "",
          isEndpoint ? "is-edge-endpoint" : "",
          isLineage ? "is-lineage-node" : "",
          isLocked ? "is-locked-node" : "",
        ]
          .filter(Boolean)
          .join(" ");
        highlighted = {
          ...node,
          className: extraClasses,
          ...(isLocked ? { draggable: false } : {}),
          ...(hasOverrideZ ? { zIndex: overrideZ } : {}),
        };
        cached.set(node, highlighted);
      }
      return highlighted;
    };
  }, [edges, edgesVisible, hoveredEdgeId, lineageState, lockedNodeIds, nodeZIndices]);
  const highlightedNodes = React.useMemo(
    () => (highlightNode ? visibleNodes.map(highlightNode) : visibleNodes),
    [highlightNode, visibleNodes],
  );

  React.useEffect(() => {
    if (draggingRef.current || selectingRef.current) return;
    const sharedObjectToken = (value: object) => {
      const store = sharedObjectIdsRef.current;
      let id = store.map.get(value);
      if (id === undefined) {
        id = store.nextId++;
        store.map.set(value, id);
      }
      return `#ref:${id}`;
    };
    const SHARED_BULK_KEYS = new Set([
      "canvasResources",
      "canvasMediaResources",
      "referenceResources",
      "storyboardLibrary",
    ]);
    const dataSignature = (data: Node["data"]) => {
      const object = data as object;
      const cached = nodeDataSignatureRef.current.get(object);
      if (cached !== undefined) return cached;
      const signature =
        data.editor && data.versions
          ? stackDataSignature.current(data)
          : JSON.stringify(data, (key, value) => {
              if (typeof value === "function") return undefined;
              if (value && typeof value === "object" && SHARED_BULK_KEYS.has(key)) {
                return sharedObjectToken(value as object);
              }
              return value;
            });
      nodeDataSignatureRef.current.set(object, signature);
      return signature;
    };
    const nodeDim = (node: Node, axis: "width" | "height") => {
      const direct = node[axis];
      if (typeof direct === "number" && Number.isFinite(direct)) return direct;
      const styled = node.style?.[axis];
      return typeof styled === "number" && Number.isFinite(styled) ? styled : undefined;
    };
    const sameNode = (left: Node, right: Node) =>
      left.id === right.id &&
      left.type === right.type &&
      left.position.x === right.position.x &&
      left.position.y === right.position.y &&
      nodeDim(left, "width") === nodeDim(right, "width") &&
      nodeDim(left, "height") === nodeDim(right, "height") &&
      left.parentId === right.parentId &&
      !!left.hidden === !!right.hidden &&
      // `selected` is normally owned by React Flow. Only nodes whose business
      // model explicitly supplies a selection value may override it during
      // desired-state reconciliation. Basic nodes do not supply one.
      (right.selected === undefined || left.selected === right.selected) &&
      dataSignature(left.data) === dataSignature(right.data);
    const signature = desiredNodes
      .map((node) =>
        [
          node.id,
          node.type,
          node.position.x,
          node.position.y,
          nodeDim(node, "width") ?? "",
          nodeDim(node, "height") ?? "",
          node.parentId ?? "",
          node.hidden ? "hidden" : "visible",
          node.selected === undefined ? "" : node.selected ? "selected" : "unselected",
          dataSignature(node.data),
        ].join(":"),
      )
      .join("|");
    if (signature === desiredNodesSigRef.current) return;
    desiredNodesSigRef.current = signature;
    const previousDesiredPositions = desiredNodePositionsRef.current;
    desiredNodePositionsRef.current = new Map(
      desiredNodes.map((node) => [node.id, { x: node.position.x, y: node.position.y }]),
    );
    const desiredIdSet = new Set(desiredNodes.map((node) => node.id));
    for (const id of [...selectedNodeIdsRef.current]) {
      if (!desiredIdSet.has(id)) selectedNodeIdsRef.current.delete(id);
    }
    const { matchedIds: pendingMatchedIds, remainingPending } = resolvePendingActivationIds(
      pendingActivationNodeIdsRef.current,
      desiredIdSet,
    );
    pendingActivationNodeIdsRef.current = remainingPending;
    let forcedSelectionIds: string[] = pendingMatchedIds;
    if (forcedSelectionIds.length > 0) {
      pendingHistorySelectUntilRef.current = 0;
    } else if (pendingHistorySelectUntilRef.current > performance.now()) {
      const previousLiveIds = new Set(liveDragNodes.current.map((node) => node.id));
      const restored = collectRestoredNodeIds(desiredNodes, previousLiveIds);
      pendingHistorySelectUntilRef.current = 0;
      if (restored.length > 0) {
        forcedSelectionIds = restored;
      }
    }
    const forcedSelectionSet = forcedSelectionIds.length > 0 ? new Set(forcedSelectionIds) : null;
    if (forcedSelectionSet) {
      selectedNodeIdsRef.current = new Set(forcedSelectionSet);
      setEdges((current) =>
        current.some((edge) => edge.selected)
          ? current.map((edge) => (edge.selected ? { ...edge, selected: false } : edge))
          : current,
      );
      const active = document.activeElement;
      const singleId = forcedSelectionSet.size === 1 ? [...forcedSelectionSet][0] : null;
      if (
        !singleId ||
        !(active instanceof HTMLElement) ||
        active.closest(".react-flow__node")?.getAttribute("data-id") !== singleId
      ) {
        canvasRootRef.current?.focus({ preventScroll: true });
      }
    }
    setNodes((currentNodes) => {
      const currentById = new Map(currentNodes.map((node) => [node.id, node]));
      let changed = currentNodes.length !== desiredNodes.length;
      const nextNodes = desiredNodes.map((desired) => {
        const existing = currentById.get(desired.id);
        if (!existing) {
          changed = true;
          return forcedSelectionSet
            ? { ...desired, selected: forcedSelectionSet.has(desired.id) }
            : desired;
        }
        const previousDesiredPosition = previousDesiredPositions.get(desired.id);
        const positionChangedUpstream =
          Boolean(previousDesiredPosition) &&
          (previousDesiredPosition!.x !== desired.position.x ||
            previousDesiredPosition!.y !== desired.position.y);
        const parentRebased = didParentRebase(
          desired.parentId,
          previousDesiredPositions,
          desiredNodePositionsRef.current,
        );
        // Selection, card data and polling updates frequently rebuild desiredNodes with
        // the position from the previous render. Preserve React Flow's live position
        // unless the upstream position itself actually changed (layout, hydration, etc.).
        const reconciledDesired =
          positionChangedUpstream || parentRebased || existing.parentId !== desired.parentId
            ? desired
            : { ...desired, position: existing.position };
        const nextSelected = forcedSelectionSet
          ? forcedSelectionSet.has(desired.id)
          : (reconciledDesired.selected ?? existing.selected);
        if (
          sameNode(existing, reconciledDesired) &&
          Boolean(existing.selected) === Boolean(nextSelected)
        ) {
          return existing;
        }
        changed = true;
        const desiredW = nodeDim(reconciledDesired, "width");
        const desiredH = nodeDim(reconciledDesired, "height");
        const sizeChanged =
          desiredW !== nodeDim(existing, "width") || desiredH !== nodeDim(existing, "height");
        return {
          ...existing,
          ...reconciledDesired,
          ...(desiredW !== undefined ? { width: desiredW } : {}),
          ...(desiredH !== undefined ? { height: desiredH } : {}),
          parentId: reconciledDesired.parentId,
          hidden: reconciledDesired.hidden,
          selected: nextSelected,
          measured:
            sizeChanged && desiredW !== undefined && desiredH !== undefined
              ? { width: desiredW, height: desiredH }
              : existing.measured,
        };
      });
      if (!changed) return currentNodes;
      return fitStoryboardDragBounds(nextNodes);
    });
  }, [desiredNodes, setNodes]);

  React.useEffect(() => {
    if (draggingRef.current || selectingRef.current) return;
    const isChildCard = (node: Node) => node.type === "promptCard";
    const livePromptIds = new Set(nodes.filter(isChildCard).map((node) => node.id));
    for (const id of promptCollisionRef.current) {
      if (!livePromptIds.has(id)) promptCollisionRef.current.delete(id);
    }

    const positions: Array<{ id: string; x: number; y: number }> = [];
    const nextNodes = [...nodes];
    for (const prompt of nodes.filter(isChildCard)) {
      if (promptCollisionRef.current.has(prompt.id) || !prompt.parentId) continue;
      const parent = nextNodes.find((node) => node.id === prompt.parentId);
      if (!parent) continue;
      if (
        !parent.measured?.width ||
        !parent.measured?.height ||
        !prompt.measured?.width ||
        !prompt.measured?.height
      ) {
        continue;
      }
      const promptSize = tidyNodeSize(prompt);
      const promptRect = {
        x: parent.position.x + prompt.position.x,
        y: parent.position.y + prompt.position.y,
        w: promptSize.w,
        h: promptSize.h,
      };
      const blockers = [promptRect];
      const candidates = nextNodes
        .filter((node) => !node.parentId && node.id !== parent.id && !isChildCard(node))
        .sort((a, b) => a.position.x - b.position.x);

      for (const candidate of candidates) {
        const size = tidyNodeSize(candidate);
        let x = candidate.position.x;
        const y = candidate.position.y;
        let moved = false;
        for (let attempt = 0; attempt < 100; attempt += 1) {
          const collisions = blockers.filter(
            (rect) =>
              !(
                x + size.w + 12 <= rect.x ||
                x >= rect.x + rect.w + 12 ||
                y + size.h + 12 <= rect.y ||
                y >= rect.y + rect.h + 12
              ),
          );
          if (!collisions.length) break;
          x = Math.max(...collisions.map((rect) => rect.x + rect.w + 12));
          moved = true;
        }
        if (!moved) continue;
        candidate.position = { ...candidate.position, x };
        positions.push({ id: candidate.id, x, y });
        blockers.push({ x, y, w: size.w, h: size.h });
      }
      promptCollisionRef.current.add(prompt.id);
    }
    if (!positions.length) return;
    const moved = new Map(positions.map((position) => [position.id, position]));
    setNodes((current) =>
      current.map((node) => {
        const position = moved.get(node.id);
        return position ? { ...node, position: { x: position.x, y: position.y } } : node;
      }),
    );
    onNodePositionsCommit(positions);
  }, [nodes, onNodePositionsCommit, setNodes]);

  React.useEffect(() => {
    if (skipEdgeEcho.current) {
      skipEdgeEcho.current = false;
      return;
    }
    const previousById = new Map(edgesRef.current.map((edge) => [edge.id, edge]));
    const next = toRFEdges(desiredEdges).map((edge) => {
      const prev = previousById.get(edge.id);
      const isNew = edgeSyncReadyRef.current && !prev && !isStructuralCanvasEdge(edge);
      return {
        ...edge,
        ...(prev?.selected ? { selected: true } : {}),
        ...(isNew ? { data: { ...edge.data, connectedAt: Date.now() } } : {}),
      };
    });
    edgeSyncReadyRef.current = true;
    const prevEdges = edgesRef.current;
    const unchanged =
      prevEdges.length === next.length &&
      next.every((edge, idx) => {
        const prev = prevEdges[idx];
        return (
          prev &&
          prev.id === edge.id &&
          prev.source === edge.source &&
          prev.target === edge.target &&
          (prev.sourceHandle ?? undefined) === (edge.sourceHandle ?? undefined) &&
          (prev.targetHandle ?? undefined) === (edge.targetHandle ?? undefined) &&
          Boolean(prev.selected) === Boolean(edge.selected) &&
          Boolean(prev.data?.paused) === Boolean(edge.data?.paused) &&
          Boolean(prev.data?.skipSourceContext) === Boolean(edge.data?.skipSourceContext) &&
          resolveCanvasEdgeKind(prev) === resolveCanvasEdgeKind(edge) &&
          prev.data?.payloadSummary === edge.data?.payloadSummary &&
          prev.data?.connectedAt === edge.data?.connectedAt
        );
      });
    if (unchanged) return;
    edgesRef.current = next;
    setEdges(next);
  }, [desiredEdges]);

  React.useEffect(() => {
    // A card action can persist node data while a camera focus animation is in
    // flight. Ignore the old viewport bundled in that response; onMoveEnd will
    // persist the animation's final viewport once it has settled.
    if (performance.now() < focusViewportLockUntilRef.current) return;
    const echoed = lastPersistedViewportRef.current;
    if (
      echoed &&
      Math.abs(echoed.x - viewport.x) < 0.5 &&
      Math.abs(echoed.y - viewport.y) < 0.5 &&
      Math.abs(echoed.scale - viewport.scale) < 0.0005
    ) {
      viewportReady.current = true;
      return;
    }
    const next = { x: viewport.x, y: viewport.y, zoom: viewport.scale };
    void setViewport(next);
    viewportReady.current = true;
  }, [viewport.x, viewport.y, viewport.scale, setViewport]);

  /**
   * 首次挂载后校验：持久化视口是否让内容落在可视区外。
   *
   * 视口是无条件恢复的（见上一个 effect），但保存时的容器尺寸可能和现在不同
   * （例如上次全屏、这次作为 Loom 右侧面板只有几百像素宽）。此时原偏移
   * 会让卡片越界 —— 表现为"左边一片空白、卡片挤在右侧、只能看到半张卡"。
   *
   * 判据是「有没有**完整**可见的节点」而非「有没有交集」：
   * 后者过于宽松，卡片露出一条边就算通过，实际上仍然不可用。
   *
   * 只在挂载后做一次：之后用户手动调整的视野必须被尊重。
   */
  const initialFitCheckedRef = React.useRef(false);
  React.useEffect(() => {
    if (initialFitCheckedRef.current) return;
    if (nodes.length === 0) return;

    // 等 setViewport 与首次布局落定
    const timer = window.setTimeout(() => {
      const flow = document.querySelector(".react-flow");
      if (!(flow instanceof HTMLElement)) return;
      const bounds = flow.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;

      const elements = Array.from(flow.querySelectorAll(".react-flow__node"));
      // DOM 还没渲染出节点就不要落锁，留给下一次 nodes 变化重试，
      // 否则会出现"锁已置位但从未真正判定过"的空转。
      if (elements.length === 0) return;
      initialFitCheckedRef.current = true;

      const hasFullyVisibleNode = elements.some((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        return (
          rect.left >= bounds.left &&
          rect.right <= bounds.right &&
          rect.top >= bounds.top &&
          rect.bottom <= bounds.bottom
        );
      });

      if (!hasFullyVisibleNode) {
        void fitView({ padding: 0.16, minZoom: 0.28, maxZoom: 1, duration: 220 });
      }
    }, 320);

    return () => window.clearTimeout(timer);
  }, [nodes.length, fitView]);

  const applyLayout = React.useCallback(
    (positions: CanvasLayoutPosition[]) => {
      if (!positions.length) return;
      const map = new Map(positions.map((position) => [position.id, position]));
      const changed = nodes.some((node) => {
        const next = map.get(node.id);
        return (
          next &&
          (Math.abs(next.x - node.position.x) > 0.01 || Math.abs(next.y - node.position.y) > 0.01)
        );
      });
      if (!changed) return;
      // Only roots actually moved by this layout belong in its restore point.
      // Persisting parent-relative children here makes group commit treat them as moves.
      const snapshot = nodes
        .filter((node) => map.has(node.id))
        .map((node) => ({
          id: node.id,
          x: node.position.x,
          y: node.position.y,
          parentId: node.parentId ?? null,
        }));
      priorLayoutRef.current = snapshot;
      onPriorLayoutPersist?.(snapshot);
      setNodes((current) =>
        current.map((node) => {
          const next = map.get(node.id);
          return next ? { ...node, position: { x: next.x, y: next.y } } : node;
        }),
      );
      history.run(() => onNodePositionsCommit(positions));
    },
    [history, nodes, onNodePositionsCommit, onPriorLayoutPersist, setNodes],
  );

  const sortByTaskType = React.useCallback(() => {
    applyLayout(computeTypePositions(nodes, edges));
    window.setTimeout(() => {
      void fitView({ padding: 0.16, minZoom: 0.02, maxZoom: 1, duration: 220 });
    }, 60);
  }, [applyLayout, edges, fitView, nodes]);

  const sortByConnectionsAction = React.useCallback(() => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const selectedRootIds = new Set<string>();
    for (const node of nodes) {
      if (!node.selected || node.hidden || node.type === "promptCard") continue;
      let rootId = node.id;
      const visited = new Set<string>();
      while (byId.get(rootId)?.parentId && byId.has(byId.get(rootId)!.parentId!)) {
        if (visited.has(rootId)) break;
        visited.add(rootId);
        rootId = byId.get(rootId)!.parentId!;
      }
      selectedRootIds.add(rootId);
    }

    if (selectedRootIds.size >= 2) {
      const partial = computeSelectionTidyPositions(nodes, edges, selectedRootIds);
      if (partial.length > 0) {
        applyLayout(partial);
        return;
      }
    }

    applyLayout(computeTidyPositions(nodes, edges));
    window.setTimeout(() => {
      void fitView({ padding: 0.16, minZoom: 0.02, maxZoom: 1, duration: 220 });
    }, 60);
  }, [applyLayout, edges, fitView, nodes]);

  const revertLayoutAction = React.useCallback(() => {
    const previous = priorLayoutRef.current ?? priorLayout;
    setTidyReviewVisible(false);
    if (!previous) return;
    const currentRoots = new Set(
      nodes
        .filter(
          (node) => !node.parentId || !nodes.some((parent) => parent.id === node.parentId),
        )
        .map((node) => node.id),
    );
    const restorable = previous.filter(
      (position) =>
        currentRoots.has(position.id) ||
        ("parentId" in position &&
          nodes.some((node) => node.id === position.id && node.parentId === position.parentId)),
    );
    const map = new Map(restorable.map((position) => [position.id, position]));
    setNodes((current) =>
      current.map((node) => {
        const position = map.get(node.id);
        return position ? { ...node, position: { x: position.x, y: position.y } } : node;
      }),
    );
    history.run(() => onNodePositionsCommit(restorable));
    priorLayoutRef.current = null;
    onPriorLayoutPersist?.(null);
    window.setTimeout(() => {
      void fitView({ padding: 0.16, minZoom: 0.02, maxZoom: 1, duration: 220 });
    }, 60);
  }, [fitView, history, nodes, onNodePositionsCommit, onPriorLayoutPersist, priorLayout, setNodes]);

  React.useEffect(() => {
    if (!apiRef) return;
    apiRef.current = {
      zoomIn: () => {
        void zoomIn({ duration: 120 });
      },
      zoomOut: () => {
        void zoomOut({ duration: 120 });
      },
      zoomTo: (scale) => {
        const current = getViewport();
        void setViewport({ x: current.x, y: current.y, zoom: scale }, { duration: 160 });
      },
      fitView: () => {
        void fitView({ padding: 0.16, minZoom: 0.1, maxZoom: 1, duration: 220 });
      },
      activateNode: activateNodeById,
      activateNodes: activateNodesByIds,
      focusNode: (nodeId) => focusNodesById([nodeId]),
      focusNodes: focusNodesById,
      screenToFlow: (clientX, clientY) => screenToFlowPosition({ x: clientX, y: clientY }),
      getMeasuredSizes: () => {
        const sizes = new Map<string, { width: number; height: number }>();
        const source = liveDragNodes.current.length > 0 ? liveDragNodes.current : nodes;
        for (const item of source) {
          const w = item.measured?.width ?? item.width ?? Number(item.style?.width);
          const h = item.measured?.height ?? item.height ?? Number(item.style?.height);
          if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
            sizes.set(item.id, { width: w, height: h });
          }
        }
        return sizes;
      },
      sortByConnections: sortByConnectionsAction,
      sortByTaskType,
      revertLayout: revertLayoutAction,
    };
    return () => {
      apiRef.current = null;
    };
  }, [
    activateNodeById,
    activateNodesByIds,
    apiRef,
    applyLayout,
    edges,
    fitView,
    focusNodesById,
    getViewport,
    history,
    nodes,
    onNodePositionsCommit,
    onPriorLayoutPersist,
    priorLayout,
    revertLayoutAction,
    screenToFlowPosition,
    setViewport,
    sortByConnectionsAction,
    sortByTaskType,
    zoomIn,
    zoomOut,
    setNodes,
  ]);

  // Opening drawers or resizing panels changes the available area, not the
  // user's camera. Keep pan/zoom unchanged; explicit navigation commands and
  // the one-time visibility recovery above own viewport fitting.

  // 派生卡「首次出现」时做一次居中：对齐到根方案卡水平中心线，然后把结果持久化
  // （写回 positionsRef → 下次 build 时 autoCenter=false）。一旦居中并记入 centeredRef，
  // 该卡永不再被自动移动 —— 从根上杜绝「拖前面的，后面跟着动」的联动。
  React.useEffect(() => {
    if (draggingRef.current || selectingRef.current) return;
    const DERIVED = new Set(["workflowStage", "workflowPending", "resultCard"]);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const rootOf = (node: Node): Node | undefined => {
      let cur: Node | undefined = node;
      const seen = new Set<string>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        if (cur.type === "workbenchCard") return cur;
        const parentId = (cur.data as { parentId?: string } | undefined)?.parentId;
        if (!parentId) return undefined;
        cur = byId.get(parentId);
      }
      return undefined;
    };

    let patched: Array<{ id: string; x: number; y: number }> | null = null;
    for (const node of nodes) {
      if (!DERIVED.has(node.type || "") || node.parentId?.startsWith("workflow-run-group-"))
        continue;
      const data = node.data as { autoCenter?: boolean; parentId?: string };
      // 用户已定位（autoCenter=false）或本会话已居中过的卡，一律不再自动动
      if (!data.autoCenter || centeredRef.current.has(node.id)) continue;
      const childH = node.measured?.height;
      const root = rootOf(node);
      const rootH = root?.measured?.height;
      if (!childH || !rootH || !root) continue; // 尺寸还没测出来，等下一帧再处理（暂不标记）
      const targetY = root.position.y + rootH / 2 - childH / 2;
      centeredRef.current.add(node.id); // 尺寸就绪，标记为已处理，之后不再触碰
      (patched ??= []).push({ id: node.id, x: node.position.x, y: targetY });
    }
    if (patched) {
      const map = new Map(patched.map((p) => [p.id, p]));
      setNodes((current) =>
        current.map((n) => {
          const p = map.get(n.id);
          return p ? { ...n, position: { x: p.x, y: p.y } } : n;
        }),
      );
      // 持久化居中结果：写回 positionsRef，desiredNodes 不会再把它重置回顶部
      onNodePositionsCommit(patched.map((p) => ({ id: p.id, x: p.x, y: p.y })));
    }
  }, [nodes, setNodes, onNodePositionsCommit]);

  const flushGpuDragSession = React.useCallback((): Map<string, { x: number; y: number }> | null => {
    const session = gpuDragSessionRef.current;
    if (!session) return null;
    gpuDragSessionRef.current = null;
    const committedPositions = cleanupGpuDragSession(session, canvasRootRef.current);
    lastCommittedGpuDragPositionsRef.current = committedPositions;
    if (committedPositions.size > 0) {
      setNodes((current) => {
        let changed = false;
        const next = current.map((node) => {
          const pos = committedPositions.get(node.id);
          if (!pos) return node;
          if (node.position.x === pos.x && node.position.y === pos.y && !node.dragging) {
            return node;
          }
          changed = true;
          return { ...node, position: { x: pos.x, y: pos.y }, dragging: false };
        });
        const resolved = changed ? next : current;
        liveDragNodes.current = resolved;
        return resolved;
      });
    }
    return committedPositions;
  }, [setNodes]);

  const onNodesChange: OnNodesChange<Node> = React.useCallback(
    (changes) => {
      // Apply pure selection updates directly so marquee sweeping highlights and
      // un-highlights cards in real time while the floating toolbar stays hidden until drop.
      if (changes.length > 0 && changes.every((c) => c.type === "select")) {
        setNodes((current) => {
          const next = applyNodeChanges(changes, current);
          liveDragNodes.current = next;
          return next;
        });
        return;
      }

      // Zero-React GPU direct-drag fast path for top-level single-card & multi-card drags:
      // push DOM transforms + smart guides + connected edges directly at 120fps, then
      // commit snapped coordinates once on drag stop.
      const isPureActivePositionDrag =
        changes.length > 0 &&
        changes.every((c) => c.type === "position" && c.dragging === true && Boolean(c.position));
      if (isPureActivePositionDrag) {
        const unlockedPosChanges = changes.filter(
          (c): c is Extract<typeof c, { type: "position" }> =>
            c.type === "position" &&
            c.dragging === true &&
            Boolean(c.position) &&
            !lockedNodeIdsRef.current.has(c.id),
        );
        if (unlockedPosChanges.length === 0) return;

        let session = gpuDragSessionRef.current;
        const rootEl = canvasRootRef.current;
        if (!session && rootEl) {
          const current = liveDragNodes.current;
          session = createGpuDragSession({
            rootEl,
            currentNodes: current,
            currentEdges: edgesRef.current,
            draggedIds: unlockedPosChanges.map((c) => c.id),
          });
          if (session) {
            gpuDragSessionRef.current = session;
            lastCommittedGpuDragPositionsRef.current = null;
            if (!dragBaseline.current) dragBaseline.current = current;
            if (!draggingRef.current) {
              draggingRef.current = true;
              syncInteractionActivity();
            }
          }
        }

        if (session) {
          const positionsById = new Map<string, { x: number; y: number }>();
          for (let i = 0; i < unlockedPosChanges.length; i += 1) {
            const c = unlockedPosChanges[i]!;
            positionsById.set(c.id, { x: c.position!.x, y: c.position!.y });
          }

          if (unlockedPosChanges.length >= 1 && !altKeyDownRef.current) {
            const current = liveDragNodes.current;
            const byId = new Map(current.map((n) => [n.id, n]));
            const movingBoxes: CanvasNodeBox[] = [];
            for (const moveChange of unlockedPosChanges) {
              const movingNode = byId.get(moveChange.id);
              if (movingNode && !movingNode.parentId && moveChange.position) {
                const movingSize = tidyNodeSize(movingNode);
                movingBoxes.push({
                  id: movingNode.id,
                  x: moveChange.position.x,
                  y: moveChange.position.y,
                  width: movingSize.w,
                  height: movingSize.h,
                });
              }
            }
            if (movingBoxes.length > 0) {
              const movingIds = new Set(movingBoxes.map((b) => b.id));
              const otherBoxes = resolveDragOtherBoxes(current, movingIds);
              const snap = computeGroupSmartAlignmentGuides(movingBoxes, otherBoxes, 7);
              alignmentGuidesStoreRef.current?.set(snap.guides);
              if (snap.dx !== 0 || snap.dy !== 0) {
                for (const [id, pos] of positionsById.entries()) {
                  positionsById.set(id, { x: pos.x + snap.dx, y: pos.y + snap.dy });
                }
              }
            } else {
              alignmentGuidesStoreRef.current?.set([]);
            }
          } else {
            alignmentGuidesStoreRef.current?.set([]);
          }

          updateGpuDragSession(session, positionsById);
          emitLoomCanvasEvent("loom:canvas-collab-local-drag", {
            active: true,
            nodes: Array.from(positionsById, ([id, pos]) => ({ id, x: pos.x, y: pos.y })),
          });
          return;
        }
      }

      if (
        gpuDragSessionRef.current &&
        changes.some((change) => change.type === "position" && change.dragging === false)
      ) {
        dragOtherBoxesCacheRef.current = null;
        alignmentGuidesStoreRef.current?.set([]);
        flushGpuDragSession();
        emitLoomCanvasEvent("loom:canvas-collab-local-drag", { active: false, nodes: [] });
        // If every change in this batch was just the drag-end marker, we already committed it.
        if (changes.every((change) => change.type === "position" && change.dragging === false)) {
          window.setTimeout(() => {
            if (!draggingRef.current) return;
            draggingRef.current = false;
            dragBaseline.current = null;
            dragOtherBoxesCacheRef.current = null;
            alignmentGuidesStoreRef.current?.set([]);
            syncInteractionActivity();
          }, 0);
          return;
        }
      }

      const guidesBox: { value: CanvasAlignmentGuide[] | null } = { value: null };
      setNodes((current) => {
        const safe = changes
          .filter(
            (c) => c.type !== "remove" || current.find((n) => n.id === c.id)?.deletable !== false,
          )
          .filter((c) => !(c.type === "position" && lockedNodeIdsRef.current.has(c.id)));
        const moving = new Set(
          safe.flatMap((c) =>
            c.type === "position" && (c.dragging || (dragBaseline.current && c.dragging === false))
              ? [c.id]
              : [],
          ),
        );
        if (moving.size && !dragBaseline.current) dragBaseline.current = current;

        // Magnetic smart alignment guides when dragging one or more top-level unlocked cards (Alt bypasses snap)
        let adjustedChanges = safe;
        const activePosChanges = safe.filter(
          (c): c is Extract<typeof c, { type: "position" }> =>
            c.type === "position" && c.dragging === true && Boolean(c.position),
        );
        if (activePosChanges.length >= 1 && !altKeyDownRef.current) {
          const byId = new Map(current.map((n) => [n.id, n]));
          const movingBoxes: CanvasNodeBox[] = [];
          for (const moveChange of activePosChanges) {
            const movingNode = byId.get(moveChange.id);
            if (movingNode && !movingNode.parentId && moveChange.position) {
              const movingSize = tidyNodeSize(movingNode);
              movingBoxes.push({
                id: movingNode.id,
                x: moveChange.position.x,
                y: moveChange.position.y,
                width: movingSize.w,
                height: movingSize.h,
              });
            }
          }
          if (movingBoxes.length > 0) {
            const movingIds = new Set(movingBoxes.map((b) => b.id));
            const otherBoxes = resolveDragOtherBoxes(current, movingIds);
            const snap = computeGroupSmartAlignmentGuides(movingBoxes, otherBoxes, 7);
            guidesBox.value = snap.guides;
            if (snap.dx !== 0 || snap.dy !== 0) {
              const activeSet = new Set(activePosChanges);
              adjustedChanges = safe.map((change) =>
                activeSet.has(change as typeof activePosChanges[number]) &&
                change.type === "position" &&
                change.position
                  ? {
                      ...change,
                      position: {
                        x: change.position.x + snap.dx,
                        y: change.position.y + snap.dy,
                      },
                    }
                  : change,
              );
            }
          }
        } else if (activePosChanges.length === 0) {
          guidesBox.value = [];
        }

        let next = applyNodeChanges(adjustedChanges, current);
        next = fitStoryboardDragBounds(next);
        liveDragNodes.current = next;
        return next;
      });
      if (guidesBox.value !== null) {
        alignmentGuidesStoreRef.current?.set(guidesBox.value);
      }
      const started = changes.some(
        (change) => change.type === "position" && change.dragging === true,
      );
      const ended = changes.some(
        (change) => change.type === "position" && change.dragging === false,
      );
      if (started) {
        draggingRef.current = true;
        syncInteractionActivity();
        const fallbackDragNodes: Array<{ id: string; x: number; y: number }> = [];
        for (const change of changes) {
          if (
            change.type === "position" &&
            change.dragging === true &&
            change.position &&
            !lockedNodeIdsRef.current.has(change.id)
          ) {
            fallbackDragNodes.push({
              id: change.id,
              x: change.position.x,
              y: change.position.y,
            });
          }
        }
        if (fallbackDragNodes.length > 0) {
          emitLoomCanvasEvent("loom:canvas-collab-local-drag", {
            active: true,
            nodes: fallbackDragNodes,
          });
        }
      }
      if (ended) {
        emitLoomCanvasEvent("loom:canvas-collab-local-drag", { active: false, nodes: [] });
        dragOtherBoxesCacheRef.current = null;
        alignmentGuidesStoreRef.current?.set([]);
        window.setTimeout(() => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          dragBaseline.current = null;
          dragOtherBoxesCacheRef.current = null;
          alignmentGuidesStoreRef.current?.set([]);
          syncInteractionActivity();
        }, 0);
      }
    },
    [flushGpuDragSession, resolveDragOtherBoxes, setNodes, syncInteractionActivity],
  );

  /**
   * React Flow 拖拽中的 position change 只用来驱动画面。最终坐标以
   * drag-stop 为准持久化，避免某些节点/多选拖拽没有在最后一批
   * onNodesChange 里携带 position，随后又被 desiredNodes 的旧坐标覆盖。
   */
  const onNodeDragStop: OnNodeDrag<Node> = React.useCallback(
    (_event, node, draggedNodes) => {
      const flushedPositions = flushGpuDragSession() ?? lastCommittedGpuDragPositionsRef.current;
      lastCommittedGpuDragPositionsRef.current = null;
      draggingRef.current = false;
      emitLoomCanvasEvent("loom:canvas-collab-local-drag", { active: false, nodes: [] });
      altDragClonedRef.current = false;
      dragOtherBoxesCacheRef.current = null;
      alignmentGuidesStoreRef.current?.set([]);
      const stoppedNodes = (draggedNodes.length > 0 ? draggedNodes : [node]).filter(
        (item) => !lockedNodeIdsRef.current.has(item.id),
      );
      const positions = Array.from(
        new Map(
          stoppedNodes.map((item) => {
            const snapped = flushedPositions?.get(item.id);
            return [
              item.id,
              {
                id: item.id,
                x: snapped ? snapped.x : item.position.x,
                y: snapped ? snapped.y : item.position.y,
              },
            ];
          }),
        ).values(),
      );
      if (dragBaseline.current) {
        const old = new Map(dragBaseline.current.map((n) => [n.id, n]));
        const live = liveDragNodes.current;
        const touchedGroups = live.filter((n) => {
          const isAutoFitGroup =
            n.type === "storyboardGallery" ||
            (n.type === "organizationGroup" &&
              !(n.data as { group?: { collapsed?: boolean } } | undefined)?.group?.collapsed) ||
            (n.type === "workflowFlowFrame" &&
              !(n.data as { flow?: { collapsed?: boolean } } | undefined)?.flow?.collapsed);
          if (!isAutoFitGroup) return false;
          return (
            n.position.x !== old.get(n.id)?.position.x ||
            n.position.y !== old.get(n.id)?.position.y ||
            live.some(
              (c) =>
                c.parentId === n.id &&
                !c.hidden &&
                (c.position.x !== old.get(c.id)?.position.x ||
                  c.position.y !== old.get(c.id)?.position.y),
            )
          );
        });
        const touched = new Set(touchedGroups.map((g) => g.id));
        for (const n of live.filter(
          (n) => touched.has(n.id) || (n.parentId && !n.hidden && touched.has(n.parentId)),
        )) {
          const snapped = flushedPositions?.get(n.id);
          const value = {
            id: n.id,
            x: snapped ? snapped.x : n.position.x,
            y: snapped ? snapped.y : n.position.y,
          };
          const index = positions.findIndex((p) => p.id === n.id);
          if (index >= 0) positions[index] = value;
          else positions.push(value);
        }
      }
      dragBaseline.current = null;
      if (positions.length > 0) history.run(() => onNodePositionsCommit(positions));
      syncInteractionActivity();
    },
    [flushGpuDragSession, history, onNodePositionsCommit, syncInteractionActivity],
  );

  /**
   * 旧行为由 React Flow 先删内部列表，却不触碰业务状态与服务器快照；
   * 下一次新增触发 desiredNodes 对账时，节点便全部“复活”。现在关闭内置删除，
   * 统一经这里调用各类节点自己的持久化删除回调。
   */
  const persistNodeDeletion = React.useCallback(
    (deletedNodes: Node[]) => {
      for (const node of deletedNodes) {
        selectedNodeIdsRef.current.delete(node.id);
      }
      canvasRootRef.current?.focus({ preventScroll: true });
      history.run(() => {
        executeCanvasNodeDeletion(deletedNodes);
      });
    },
    [history],
  );

  React.useEffect(() => {
    const handleDeleteKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key !== "Backspace" && event.key !== "Delete") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const root = canvasRootRef.current;
      if (!isCanvasElementVisible(root)) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const checkEl = target ?? active;
      if (isCanvasShortcutBlockedElement(checkEl, CANVAS_INPUT_SELECTOR)) return;
      if (
        checkEl &&
        checkEl !== document.body &&
        checkEl !== document.documentElement &&
        !root.contains(checkEl) &&
        !checkEl.closest(".loom-card-more-wrap")
      ) {
        return;
      }
      // Keep a stable selection fallback. React Flow selection is local UI
      // state, while node data is reconciled from persisted canvas state; a
      // data refresh must not make Delete silently miss the card the user just
      // selected while card data refreshes frequently.
      const selectedList = nodes.filter(
        (node) => node.selected || selectedNodeIdsRef.current.has(node.id),
      );
      if (!selectedList.length) {
        const selectedEdges = edgesRef.current.filter(
          (edge) => edge.selected && !isStructuralCanvasEdge(edge),
        );
        if (selectedEdges.length > 0) {
          event.preventDefault();
          const ids = new Set(selectedEdges.map((edge) => edge.id));
          const next = edgesRef.current.filter((edge) => !ids.has(edge.id));
          edgesRef.current = next;
          setEdges(next);
          history.run(() => onEdgesChangePersist(fromRFEdges(next)));
          setConnectionNotice(xy().disconnectedKept);
        }
        return;
      }
      const { toDelete, blockedByLock } = partitionDeletableNodes(
        selectedList,
        lockedNodeIdsRef.current,
        isCanvasDeletableNode,
      );
      if (blockedByLock) {
        event.preventDefault();
        showQuickNotice(
          isChineseLocale
            ? "所选卡片已锁定，请先解锁再删除"
            : "Selected cards are locked — unlock first",
        );
        return;
      }
      if (!toDelete.length) return;
      event.preventDefault();
      persistNodeDeletion(toDelete);
    };
    window.addEventListener("keydown", handleDeleteKey);
    return () => window.removeEventListener("keydown", handleDeleteKey);
  }, [history, isChineseLocale, nodes, onEdgesChangePersist, persistNodeDeletion, setEdges, showQuickNotice]);

  const persistEdges = React.useCallback(
    (next: Edge[]) => {
      const serialized = fromRFEdges(next);
      if (edgesEqual(serialized, desiredEdges)) return;
      skipEdgeEcho.current = true;
      history.run(() => onEdgesChangePersist(serialized));
    },
    [desiredEdges, history, onEdgesChangePersist],
  );

  const isValidConnection = React.useCallback(
    (connection: Connection | Edge) => {
      const sourceNode = nodes.find((node) => node.id === connection.source);
      const targetNode = nodes.find((node) => node.id === connection.target);
      const resolveKind = (node: Node | undefined): string | undefined => {
        if (!node) return undefined;
        if (node.type === "basicCanvas") return (node.data as BasicCanvasNodeData).node.kind;
        if (node.type === "imageAsset") return "image";
        if (node.type === "workbenchCard") {
          const kind = (node.data as WorkbenchCardData).instance.kind;
          return kind === "visual" ? "image" : kind;
        }
        if (node.type === "imageGroup") return "imageGroup";
        if (node.type === "organizationGroup") return "organizationGroup";
        return node.type;
      };
      const sourceKind = resolveKind(sourceNode);
      const targetKind = resolveKind(targetNode);
      if (!sourceNode || !targetNode) return false;
      if (targetNode.type === "organizationGroup") return false;
      if (sourceNode.type === "organizationGroup") {
        if (!(sourceNode.data as OrganizationGroupData).referenceReady) return false;
      }
      const membershipEdges = nodes
        .filter((node) => node.parentId)
        .map((node) => ({ id: `membership:${node.id}`, source: node.id, target: node.parentId! }));
      return !canvasConnectionError(
        connection,
        [...edgesRef.current, ...membershipEdges],
        sourceKind,
        targetKind,
        reconnectingIdRef.current,
      );
    },
    [nodes],
  );

  const onConnect = React.useCallback(
    (connection: Connection) => {
      if (connectionCancelledRef.current) return;
      if (!isValidConnection(connection)) return;
      const next = addEdge(
        {
          ...connection,
          id: `e-${connection.source}-${connection.target}-${Date.now().toString(36)}`,
          data: { connectedAt: Date.now() },
        },
        edgesRef.current,
      );
      edgesRef.current = next;
      setEdges(next);
      persistEdges(next);
      setConnectionNotice(xy().connectedNoAuto);
    },
    [isValidConnection, persistEdges],
  );

  const disconnectEdge = React.useCallback(
    (id: string) => {
      const target = edgesRef.current.find((edge) => edge.id === id);
      if (!target || isStructuralCanvasEdge(target)) return;
      const next = edgesRef.current.filter((edge) => edge.id !== id);
      edgesRef.current = next;
      setEdges(next);
      persistEdges(next);
      setConnectionNotice(xy().disconnectedKept);
    },
    [persistEdges],
  );

  const togglePauseEdge = React.useCallback(
    (id: string) => {
      const target = edgesRef.current.find((edge) => edge.id === id);
      if (!target || !isDataFlowCanvasEdge(target)) return;
      let nextPaused = false;
      const next = edgesRef.current.map((edge) => {
        if (edge.id !== id) return edge;
        nextPaused = !edge.data?.paused;
        const { paused: _prevPaused, ...restData } = edge.data ?? {};
        return {
          ...edge,
          data: nextPaused ? { ...restData, paused: true } : restData,
        };
      });
      edgesRef.current = next;
      setEdges(next);
      persistEdges(next);
      setConnectionNotice(nextPaused ? cr().linkPausedNotice : cr().linkResumedNotice);
    },
    [persistEdges],
  );

  const edgeActions = React.useMemo(
    () => ({ disconnect: disconnectEdge, togglePause: togglePauseEdge }),
    [disconnectEdge, togglePauseEdge],
  );

  const onReconnect = React.useCallback(
    (edge: Edge, connection: Connection) => {
      if (connectionCancelledRef.current) return;
      if (isStructuralCanvasEdge(edge)) return;
      reconnectingIdRef.current = edge.id;
      if (!isValidConnection(connection)) return;
      const next = edgesRef.current.map((item) =>
        item.id === edge.id
          ? { ...item, ...connection, data: { ...item.data, connectedAt: Date.now() } }
          : item,
      );
      edgesRef.current = next;
      setEdges(next);
      persistEdges(next);
      setConnectionNotice(xy().relinkedKept);
    },
    [isValidConnection, persistEdges],
  );

  const onEdgesChange = React.useCallback(
    (changes: EdgeChange[]) => {
      const next = applyEdgeChanges(changes, edgesRef.current);
      edgesRef.current = next;
      setEdges(next);
      const structural = changes.some(
        (change) => change.type === "remove" || change.type === "add" || change.type === "replace",
      );
      if (structural) persistEdges(next);
    },
    [persistEdges],
  );

  const onMoveStart = React.useCallback(() => {
    movingRef.current = true;
    syncInteractionActivity();
    if (movementIdleTimer.current) clearTimeout(movementIdleTimer.current);
    // Interrupted programmatic zoom may omit move-end. Refresh only after
    // viewport movement has actually gone quiet; node drag remains independent.
    movementIdleTimer.current = setTimeout(() => {
      movingRef.current = false;
      syncInteractionActivity();
    }, 200);
  }, [syncInteractionActivity]);

  const pendingViewport = React.useRef<{ save: () => void; cancel: () => void } | null>(null);
  React.useEffect(() => {
    const flushViewport = () => {
      const pending = pendingViewport.current;
      pendingViewport.current = null;
      pending?.cancel();
      pending?.save();
    };
    const onVisibility = () => {
      if (document.hidden) flushViewport();
    };
    window.addEventListener("pagehide", flushViewport);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      flushViewport();
      window.removeEventListener("pagehide", flushViewport);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  const onMoveEnd = React.useCallback(
    (_: unknown, next: RFViewport) => {
      // Programmatic setViewport() inside a wheel gesture synchronously fires d3-zoom's
      // end event on every frame. Ignore those synthetic ends so .is-interacting and
      // idleWork stay continuously active until the wheel gesture actually settles.
      if (wheelGesturingRef.current) return;
      if (movementIdleTimer.current) clearTimeout(movementIdleTimer.current);
      movingRef.current = false;
      syncInteractionActivity();
      if (!viewportReady.current) return;
      pendingViewport.current?.cancel();
      const save = () => {
        const nextVp = { x: next.x, y: next.y, scale: next.zoom };
        lastPersistedViewportRef.current = nextVp;
        onViewportPersist(nextVp);
      };
      const cancel = idleWork.schedule(() => {
        pendingViewport.current = null;
        save();
      }, 900);
      pendingViewport.current = { save, cancel };
    },
    [onViewportPersist, syncInteractionActivity, idleWork],
  );

  // 统一在捕获阶段接管触控板双指平移与捏合/⌘+滚轮缩放：
  // 默认未选中卡片绝不截胡画布平移；选中/聚焦卡片内有真实溢出滚动容器时自动放行原生滚动。
  React.useEffect(() => {
    const root = canvasRootRef.current;
    if (!root) return;
    const canInnerScroll = (target: Element, dx: number, dy: number): boolean =>
      canInnerCanvasElementScroll(root, target, dx, dy);

    let wheelEndTimer: ReturnType<typeof setTimeout> | undefined;
    let wheelRafId: number | null = null;
    let cachedRootRect: DOMRect | null = null;
    let cachedViewportEl: HTMLElement | null = null;
    let cachedBgLayers: HTMLElement[] | null = null;
    let liveGestureViewport: RFViewport | null = null;
    let pendingPanX = 0;
    let pendingPanY = 0;
    let pendingZoomStep = 0;
    let pendingZoomClientX = 0;
    let pendingZoomClientY = 0;

    const getViewportEl = (): HTMLElement | null => {
      if (cachedViewportEl && root.contains(cachedViewportEl)) return cachedViewportEl;
      cachedViewportEl = root.querySelector<HTMLElement>(".react-flow__viewport");
      return cachedViewportEl;
    };

    const getBgLayers = (): HTMLElement[] => {
      if (cachedBgLayers && cachedBgLayers.every((el) => root.contains(el))) return cachedBgLayers;
      cachedBgLayers = Array.from(root.querySelectorAll<HTMLElement>(".xy-background-layer"));
      return cachedBgLayers;
    };

    const syncGpuBackground = (vp: RFViewport) => {
      const layers = getBgLayers();
      for (let i = 0; i < layers.length; i += 1) {
        const el = layers[i]!;
        const gap = Number(el.dataset.bgGap);
        if (!Number.isFinite(gap) || gap <= 0) continue;
        const ox = ((vp.x % gap) + gap) % gap;
        const oy = ((vp.y % gap) + gap) % gap;
        el.style.transform = `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 0)`;
      }
    };

    const finishWheelGesture = (finalViewport?: RFViewport) => {
      if (wheelEndTimer !== undefined) {
        clearTimeout(wheelEndTimer);
        wheelEndTimer = undefined;
      }
      const pendingViewportState = liveGestureViewport;
      liveGestureViewport = null;
      cachedRootRect = null;
      cachedBgLayers = null;
      root.classList.remove("is-zooming");
      const target = pendingViewportState ?? finalViewport;
      if (pendingViewportState) {
        // Keep wheelGesturingRef true across the single commit setViewport so its
        // synchronous synthetic onMoveEnd does not double-run; finalize right after.
        wheelGesturingRef.current = true;
        void setViewport(pendingViewportState);
      }
      wheelGesturingRef.current = false;
      if (target) onMoveEnd(null, target);
      else {
        if (movementIdleTimer.current) clearTimeout(movementIdleTimer.current);
        movingRef.current = false;
        syncInteractionActivity();
      }
    };

    commitLiveWheelZoomRef.current = () => {
      if (liveGestureViewport || wheelGesturingRef.current) {
        finishWheelGesture(liveGestureViewport ?? getViewport());
      }
    };

    const scheduleWheelEnd = (nextViewport: RFViewport) => {
      if (wheelEndTimer !== undefined) clearTimeout(wheelEndTimer);
      wheelEndTimer = setTimeout(() => finishWheelGesture(nextViewport), 110);
    };

    const flushWheelFrame = () => {
      wheelRafId = null;
      const panX = pendingPanX;
      const panY = pendingPanY;
      const zoomStep = pendingZoomStep;
      pendingPanX = 0;
      pendingPanY = 0;
      pendingZoomStep = 0;
      if (panX === 0 && panY === 0 && zoomStep === 0) return;

      const current = liveGestureViewport ?? getViewport();
      let nextViewport: RFViewport = current;

      if (zoomStep !== 0) {
        if (!root.classList.contains("is-zooming")) root.classList.add("is-zooming");
        const clampedStep = Math.max(-0.35, Math.min(0.35, zoomStep));
        const nextZoom = Math.max(0.02, Math.min(4, current.zoom * Math.exp(clampedStep)));
        if (nextZoom !== current.zoom) {
          if (!cachedRootRect) cachedRootRect = root.getBoundingClientRect();
          const cursorX = pendingZoomClientX - cachedRootRect.left;
          const cursorY = pendingZoomClientY - cachedRootRect.top;
          const flowX = (cursorX - current.x) / current.zoom;
          const flowY = (cursorY - current.y) / current.zoom;
          nextViewport = {
            x: cursorX - flowX * nextZoom,
            y: cursorY - flowY * nextZoom,
            zoom: nextZoom,
          };
        }
      }
      if (panX !== 0 || panY !== 0) {
        nextViewport = {
          x: nextViewport.x - panX,
          y: nextViewport.y - panY,
          zoom: nextViewport.zoom,
        };
      }
      if (
        nextViewport.x === current.x &&
        nextViewport.y === current.y &&
        nextViewport.zoom === current.zoom
      ) {
        return;
      }

      wheelGesturingRef.current = true;
      onMoveStart();

      // Pure GPU compositor pan & zoom: mutate the single promoted viewport transform
      // and lockstep CSS tile background directly at 60-120fps with zero React/Zustand/d3-zoom
      // work until the wheel gesture settles.
      const viewportEl = getViewportEl();
      if (viewportEl) {
        liveGestureViewport = nextViewport;
        viewportEl.style.transform = `translate3d(${nextViewport.x}px, ${nextViewport.y}px, 0) scale(${nextViewport.zoom})`;
        syncGpuBackground(nextViewport);
        scheduleWheelEnd(nextViewport);
        return;
      }

      void setViewport(nextViewport);
      scheduleWheelEnd(nextViewport);
    };

    const scheduleWheelFrame = () => {
      if (wheelRafId === null) {
        wheelRafId = window.requestAnimationFrame(flushWheelFrame);
      }
    };

    const onWindowResize = () => {
      cachedRootRect = null;
      cachedBgLayers = null;
    };
    const onPointerDownCapture = () => {
      if (liveGestureViewport) {
        finishWheelGesture(liveGestureViewport);
      }
    };
    window.addEventListener("resize", onWindowResize);
    root.addEventListener("pointerdown", onPointerDownCapture, { capture: true, passive: true });

    const handleWheelCapture = (event: WheelEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? root.clientHeight
            : 1;
      const dx = event.deltaX * unit;
      const dy = event.deltaY * unit;

      if (target.closest(`${CANVAS_OVERLAY_SELECTOR}, [data-loom-portal-layer]`)) {
        // Still block horizontal trackpad swipe-back when hovering non-horizontally-scrollable overlays.
        if (Math.abs(dx) > Math.abs(dy) && !canInnerScroll(target, dx, dy)) {
          event.preventDefault();
        }
        return;
      }

      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        const rate = event.ctrlKey ? 0.01 : 0.0025;
        const step = Math.max(-0.25, Math.min(0.25, -dy * rate));
        if (!Number.isFinite(step) || step === 0) return;
        pendingZoomStep += step;
        pendingZoomClientX = event.clientX;
        pendingZoomClientY = event.clientY;
        scheduleWheelFrame();
        return;
      }

      if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return;
      if (canInnerScroll(target, dx, dy)) return;

      event.preventDefault();
      event.stopPropagation();
      pendingPanX += dx;
      pendingPanY += dy;
      scheduleWheelFrame();
    };
    root.addEventListener("wheel", handleWheelCapture, { capture: true, passive: false });
    return () => {
      if (wheelRafId !== null) window.cancelAnimationFrame(wheelRafId);
      if (wheelEndTimer !== undefined) clearTimeout(wheelEndTimer);
      commitLiveWheelZoomRef.current = null;
      wheelGesturingRef.current = false;
      liveGestureViewport = null;
      cachedRootRect = null;
      cachedBgLayers = null;
      root.classList.remove("is-zooming");
      window.removeEventListener("resize", onWindowResize);
      root.removeEventListener("pointerdown", onPointerDownCapture, { capture: true });
      root.removeEventListener("wheel", handleWheelCapture, { capture: true });
    };
  }, [getViewport, onMoveEnd, onMoveStart, setViewport, syncInteractionActivity]);

  const hasCanvasDrop = React.useCallback(
    (event: React.DragEvent) =>
      Array.from(event.dataTransfer?.types || []).some(
        (type) =>
          type === "Files" ||
          type === PROJECT_FILE_DRAG_MIME ||
          type === PERSONAL_ASSET_DRAG_MIME ||
          type === INSPIRATION_DRAG_MIME,
      ),
    [],
  );

  const onDragEnter = React.useCallback(
    (event: React.DragEvent) => {
      if (!hasCanvasDrop(event)) return;
      event.preventDefault();
      fileDragDepth.current += 1;
      setIsFileDrag(true);
    },
    [hasCanvasDrop],
  );

  const onDragOver = React.useCallback(
    (event: React.DragEvent) => {
      if (!hasCanvasDrop(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    [hasCanvasDrop],
  );

  const onDragLeave = React.useCallback(
    (event: React.DragEvent) => {
      if (!hasCanvasDrop(event)) return;
      event.preventDefault();
      fileDragDepth.current = Math.max(0, fileDragDepth.current - 1);
      if (fileDragDepth.current === 0) setIsFileDrag(false);
    },
    [hasCanvasDrop],
  );

  const onDrop = React.useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      fileDragDepth.current = 0;
      setIsFileDrag(false);
      const flow = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const personalAsset = event.dataTransfer?.getData(PERSONAL_ASSET_DRAG_MIME);
      if (personalAsset) {
        try {
          const value = JSON.parse(personalAsset);
          if (typeof value.id === "string" && value.projectId === getCanvasHostContext().projectId)
            window.dispatchEvent(
              new CustomEvent(PERSONAL_ASSET_DROP_EVENT, {
                detail: {
                  id: value.id,
                  projectId: value.projectId,
                  clientX: event.clientX,
                  clientY: event.clientY,
                },
              }),
            );
        } catch {
          /* Ignore foreign or malformed drags. */
        }
        return;
      }
      const inspirationRaw = event.dataTransfer?.getData(INSPIRATION_DRAG_MIME);
      if (inspirationRaw) {
        try {
          const payload = JSON.parse(inspirationRaw);
          if (
            payload &&
            (payload.kind === "media" || payload.kind === "design-system") &&
            payload.projectId === getCanvasHostContext().projectId
          ) {
            window.dispatchEvent(
              new CustomEvent(INSPIRATION_DROP_EVENT, {
                detail: {
                  payload,
                  x: flow.x,
                  y: flow.y,
                  clientX: event.clientX,
                  clientY: event.clientY,
                },
              }),
            );
          }
        } catch {
          /* Ignore foreign or malformed drags. */
        }
        return;
      }
      const projectFile = parseProjectFileDragPayload(
        event.dataTransfer?.getData(PROJECT_FILE_DRAG_MIME) || "",
      );
      if (projectFile) {
        onProjectFileDrop?.(projectFile, flow);
        return;
      }
      if (!onFilesDrop) return;
      const files = Array.from(event.dataTransfer?.files || []).filter(
        (file) => classifyImportableFile(file.type, file.name) !== null,
      );
      if (!files.length) return;
      const frame = event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-image-drop-target]")
        : null;
      onFilesDrop(files, flow, frame?.dataset.imageDropTarget);
    },
    [onFilesDrop, onProjectFileDrop, screenToFlowPosition],
  );

  const onSelectionChange = React.useCallback((params: OnSelectionChangeParams) => {
    selectedNodeIdsRef.current = new Set(params.nodes.map((node) => node.id));
  }, []);

  const endMarqueeSelection = React.useCallback(() => {
    if (!selectingRef.current) return;
    selectingRef.current = false;
    canvasRootRef.current?.classList.remove("is-marquee-selecting");
    setIsMarqueeSelecting((prev) => (prev ? false : prev));
    syncInteractionActivity();
  }, [syncInteractionActivity]);

  const onSelectionStart = React.useCallback(() => {
    if (selectingRef.current) return;
    selectingRef.current = true;
    canvasRootRef.current?.classList.add("is-marquee-selecting");
    setIsMarqueeSelecting(true);
    setHoveredNodeId((prev) => (prev === null ? prev : null));
    setHoveredEdgeId((prev) => (prev === null ? prev : null));
    syncInteractionActivity();
  }, [syncInteractionActivity]);

  React.useEffect(() => {
    if (!isMarqueeSelecting) return;
    window.addEventListener("pointerup", endMarqueeSelection, true);
    window.addEventListener("mouseup", endMarqueeSelection, true);
    window.addEventListener("blur", endMarqueeSelection);
    return () => {
      window.removeEventListener("pointerup", endMarqueeSelection, true);
      window.removeEventListener("mouseup", endMarqueeSelection, true);
      window.removeEventListener("blur", endMarqueeSelection);
    };
  }, [endMarqueeSelection, isMarqueeSelecting]);

  function groupSelection() {
    if (onGroupSelection) {
      try {
        const error = onGroupSelection(selectedNodes);
        if (error) setConnectionNotice(error);
      } catch (error) {
        setConnectionNotice(error instanceof Error ? error.message : xy().groupFailed);
      }
      return;
    }
    if (!onGroupSelectedImages || selectedImageIds.length < 2) {
      setConnectionNotice(xy().groupNeedImages);
      return;
    }
    try {
      const geometry = selectedNodes.flatMap((node) => {
        const width = node.measured?.width ?? node.width;
        const height = node.measured?.height ?? node.height;
        return width && height ? [{ id: node.id, ...node.position, width, height }] : [];
      });
      const error = onGroupSelectedImages(selectedImageIds, geometry);
      if (error) setConnectionNotice(error);
    } catch (error) {
      setConnectionNotice(error instanceof Error ? error.message : xy().groupFailed);
    }
  }

  const clearCanvasSelection = React.useCallback(() => {
    pendingActivationNodeIdsRef.current = null;
    selectedNodeIdsRef.current = new Set();
    setNodes((current) =>
      current.map((node) => (node.selected ? { ...node, selected: false } : node)),
    );
    setEdges((current) =>
      current.map((edge) => (edge.selected ? { ...edge, selected: false } : edge)),
    );
    canvasRootRef.current?.focus({ preventScroll: true });
  }, [setNodes]);

  const onNodeClick = React.useCallback(
    (event: React.MouseEvent, clickedNode: Node) => {
      // A click on a non-focusable image frame does not naturally blur the
      // textarea used by the previously selected card. Without this, the next
      // Delete/Backspace is still targeted at that stale textarea and the canvas
      // correctly (but confusingly) refuses to delete the newly selected card.
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const target = event.target instanceof globalThis.Node ? event.target : null;
      const activeNodeEl = active?.closest('.react-flow__node') ?? null;
      const targetEl = target instanceof Element ? target : target?.parentElement ?? null;
      const targetNodeEl = targetEl?.closest('.react-flow__node') ?? null;
      const isSameNodeControl = Boolean(
        activeNodeEl &&
          targetNodeEl &&
          activeNodeEl === targetNodeEl &&
          targetEl?.closest(
            '.basic-text-floating-toolbar-host, .markdown-word-floating-toolbar, [role="toolbar"], .loom-card-composer',
          ),
      );
      if (
        active?.closest('input, textarea, select, [contenteditable="true"]') &&
        target &&
        !active.contains(target) &&
        !isSameNodeControl
      ) {
        active.blur();
      }

      // Image cards use their frame as a drag handle and disable select-on-drag.
      // Depending on where the click lands, React Flow therefore does not always
      // commit a selection change. Make click selection explicit so keyboard
      // actions have one reliable target. Shift keeps the existing multi-select
      // behavior and toggles the clicked node.
      pendingActivationNodeIdsRef.current = null;
      // Use the gesture's original selection, not React Flow's keyboard-store
      // timing. Modifier clicks must toggle identically for every node surface.
      const additive = event.shiftKey || event.metaKey || event.ctrlKey;
      const previousSelection = pointerSelectionRef.current ?? selectedNodeIdsRef.current;
      pointerSelectionRef.current = null;
      if (additive) {
        const nextSelection = new Set(previousSelection);
        if (nextSelection.has(clickedNode.id)) nextSelection.delete(clickedNode.id);
        else nextSelection.add(clickedNode.id);
        selectedNodeIdsRef.current = nextSelection;
        setNodes((current) =>
          current.map((node) =>
            node.selected === nextSelection.has(node.id)
              ? node
              : { ...node, selected: nextSelection.has(node.id) },
          ),
        );
        return;
      }
      setEdges((current) =>
        current.some((edge) => edge.selected)
          ? current.map((edge) => (edge.selected ? { ...edge, selected: false } : edge))
          : current,
      );
      setNodes((current) => {
        const selectedIds = new Set<string>();
        const next = current.map((node) => {
          const selected = node.id === clickedNode.id;
          if (selected) selectedIds.add(node.id);
          return node.selected === selected ? node : { ...node, selected };
        });
        selectedNodeIdsRef.current = selectedIds;
        return next;
      });
    },
    [setNodes],
  );

  const onNodeDoubleClick = React.useCallback(
    (_: React.MouseEvent, clickedNode: Node) => {
      if (
        clickedNode.type === "organizationGroup" ||
        clickedNode.type === "imageGroup" ||
        liveDragNodes.current.some(
          (node) =>
            node.id === clickedNode.parentId &&
            (node.type === "organizationGroup" || node.type === "imageGroup"),
        )
      ) {
        activateNodeById(clickedNode.id);
        return;
      }
      focusNodesById([clickedNode.id]);
    },
    [activateNodeById, focusNodesById],
  );

  React.useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-history-applied", (detail) => {
      if (!detail) return;
      if (detail.status === "skipped-conflict") {
        showQuickNotice(
          isChineseLocale
            ? "该内容已被 AI 或远程更新，已跳过此步撤回"
            : "Skipped undo — updated remotely",
        );
        return;
      }
      if (detail.status === "applied" && (detail.kind === "undo" || detail.kind === "redo")) {
        pendingHistorySelectUntilRef.current = performance.now() + 1200;
      }
    });
  }, [isChineseLocale, showQuickNotice]);

  // Topological cascade refresh engine (顺藤摸瓜一键刷新下游)
  const cascadeRunnersRef = React.useRef(new Map<string, CascadeNodeRunner>());
  const [cascadeRunnerTick, setCascadeRunnerTick] = React.useState(0);
  const cascadeAbortRef = React.useRef<{ aborted: boolean }>({ aborted: false });
  const [cascadeProgress, setCascadeProgress] = React.useState<CascadeRunProgress>({
    active: false,
    currentIndex: 0,
    total: 0,
    currentNodeId: null,
    currentTitle: "",
    completedCount: 0,
    skippedCount: 0,
  });

  const registerCascadeRunner = React.useCallback((nodeId: string, runner: CascadeNodeRunner) => {
    cascadeRunnersRef.current.set(nodeId, runner);
    setCascadeRunnerTick((tick) => tick + 1);
    return () => {
      cascadeRunnersRef.current.delete(nodeId);
      setCascadeRunnerTick((tick) => tick + 1);
    };
  }, []);

  const stopCascade = React.useCallback(() => {
    cascadeAbortRef.current.aborted = true;
    setCascadeProgress((prev) =>
      prev.active ? { ...prev, active: false, currentNodeId: null } : prev,
    );
    showQuickNotice(isChineseLocale ? "已停止下游刷新" : "Stopped downstream refresh");
  }, [isChineseLocale, showQuickNotice]);

  const getDownstreamStatus = React.useCallback((sourceNodeId: string) => {
    const runners = cascadeRunnersRef.current;
    const runnableIds = new Set<string>();
    const staleIds = new Set<string>();
    for (const [id, runner] of runners.entries()) {
      if (runner.canRun()) runnableIds.add(id);
      if (runner.isStale()) staleIds.add(id);
    }
    const edgeInfos = edgesRef.current
      .filter((edge) => isDataFlowCanvasEdge(edge))
      .map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        paused: Boolean(edge.data?.paused),
      }));
    const plan = planDownstreamCascade(new Set([sourceNodeId]), edgeInfos, staleIds, runnableIds);
    return {
      total: plan.orderedNodeIds.length,
      stale: plan.staleNodeIds.length,
      skippedPaused: plan.skippedPausedNodeIds.length,
    };
  }, []);

  const refreshSingleNode = React.useCallback((nodeId: string) => {
    const runner = cascadeRunnersRef.current.get(nodeId);
    if (!runner || !runner.canRun()) return;
    void runner.trigger();
  }, []);

  const refreshDownstream = React.useCallback(
    (sourceNodeId: string, options?: { onlyStale?: boolean }) => {
      const runners = cascadeRunnersRef.current;
      const runnableIds = new Set<string>();
      const staleIds = new Set<string>();
      for (const [id, runner] of runners.entries()) {
        if (runner.canRun()) runnableIds.add(id);
        if (runner.isStale()) staleIds.add(id);
      }
      const edgeInfos = edgesRef.current
        .filter((edge) => isDataFlowCanvasEdge(edge))
        .map((edge) => ({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          paused: Boolean(edge.data?.paused),
        }));
      const plan = planDownstreamCascade(new Set([sourceNodeId]), edgeInfos, staleIds, runnableIds);
      const queue = options?.onlyStale ? plan.staleNodeIds : plan.orderedNodeIds;
      if (queue.length === 0) {
        showQuickNotice(
          isChineseLocale ? "没有需要刷新的下游卡片" : "No downstream cards to refresh",
        );
        return;
      }

      cascadeAbortRef.current.aborted = true;
      const runToken = { aborted: false };
      cascadeAbortRef.current = runToken;

      const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

      void (async () => {
        let completedCount = 0;
        let skippedCount = plan.skippedPausedNodeIds.length;
        for (let index = 0; index < queue.length; index += 1) {
          if (runToken.aborted) break;
          const targetId = queue[index]!;
          const runner = cascadeRunnersRef.current.get(targetId);
          if (!runner || !runner.canRun()) {
            skippedCount += 1;
            continue;
          }
          const title = runner.title();
          setCascadeProgress({
            active: true,
            currentIndex: index + 1,
            total: queue.length,
            currentNodeId: targetId,
            currentTitle: title,
            completedCount,
            skippedCount,
          });
          try {
            await runner.trigger();
          } catch {
            skippedCount += 1;
            continue;
          }
          // Wait for the node to enter running state (grace window up to 1.8s), then settle
          const startDeadline = Date.now() + 1800;
          while (!runToken.aborted && Date.now() < startDeadline) {
            const live = cascadeRunnersRef.current.get(targetId);
            if (!live || live.isRunning()) break;
            await sleep(180);
          }
          const finishDeadline = Date.now() + 5 * 60 * 1000;
          while (!runToken.aborted && Date.now() < finishDeadline) {
            const live = cascadeRunnersRef.current.get(targetId);
            if (!live || !live.isRunning()) break;
            await sleep(350);
          }
          if (runToken.aborted) break;
          completedCount += 1;
          // Brief settle pause so updated file fingerprints propagate to the next stage
          if (index < queue.length - 1) await sleep(420);
        }

        if (!runToken.aborted) {
          setCascadeProgress({
            active: false,
            currentIndex: queue.length,
            total: queue.length,
            currentNodeId: null,
            currentTitle: "",
            completedCount,
            skippedCount,
          });
          const skippedNote =
            plan.skippedPausedNodeIds.length > 0
              ? isChineseLocale
                ? `（已跳过 ${plan.skippedPausedNodeIds.length} 张暂停连线的卡片）`
                : ` (${plan.skippedPausedNodeIds.length} paused skipped)`
              : "";
          showQuickNotice(
            isChineseLocale
              ? `已完成刷新 ${completedCount} 张下游卡片${skippedNote}`
              : `Refreshed ${completedCount} downstream card(s)${skippedNote}`,
          );
        }
      })();
    },
    [isChineseLocale, showQuickNotice],
  );

  const cascadeController = React.useMemo<CanvasCascadeController>(
    () => ({
      registerRunner: registerCascadeRunner,
      refreshNode: refreshSingleNode,
      refreshDownstream,
      getDownstreamStatus,
      progress: cascadeProgress,
      stop: stopCascade,
    }),
    [
      cascadeProgress,
      getDownstreamStatus,
      refreshDownstream,
      refreshSingleNode,
      registerCascadeRunner,
      stopCascade,
    ],
  );

  React.useEffect(() => {
    const timers: number[] = [];
    const offAiAction = onLoomCanvasEvent("loom:ai-canvas-action", (detail) => {
      if (!detail?.nodeId || !detail.type) return;
      // Wait briefly so React commits the synced state (updated prompt/edges) before running.
      const timer = window.setTimeout(() => {
        if (detail.type === "refresh-downstream") {
          refreshDownstream(detail.nodeId, { onlyStale: detail.onlyStale !== false });
        } else if (detail.type === "run-node") {
          refreshSingleNode(detail.nodeId);
        }
      }, 160);
      timers.push(timer);
    });
    return () => {
      offAiAction();
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [refreshDownstream, refreshSingleNode]);

  const singleSelectedNode = selectedNodes.length === 1 ? selectedNodes[0]! : null;
  const selectedDownstreamStatus = React.useMemo(() => {
    void cascadeRunnerTick;
    void desiredNodes;
    if (!singleSelectedNode || cascadeProgress.active)
      return { total: 0, stale: 0, skippedPaused: 0 };
    return getDownstreamStatus(singleSelectedNode.id);
  }, [
    cascadeProgress.active,
    cascadeRunnerTick,
    desiredNodes,
    edges,
    getDownstreamStatus,
    singleSelectedNode,
  ]);

  const persistLockedSet = React.useCallback(
    (next: Set<string>) => {
      const serialized = [...next];
      history.run(() => setPersistedLockedIds(serialized));
      try {
        window.localStorage?.setItem(lockedStorageKey, JSON.stringify(serialized));
      } catch {
        // Ignore storage errors
      }
    },
    [history, lockedStorageKey, setPersistedLockedIds],
  );

  const toggleLockNodes = React.useCallback(
    (targetIds: string[]) => {
      if (targetIds.length === 0) return;
      const allLocked = targetIds.every((id) => lockedNodeIdsRef.current.has(id));
      const next = new Set(lockedNodeIdsRef.current);
      for (const id of targetIds) {
        if (allLocked) next.delete(id);
        else next.add(id);
      }
      persistLockedSet(next);
    },
    [persistLockedSet],
  );

  const duplicateNodes = React.useCallback(
    (targetNodes: Node[]) => {
      if (targetNodes.length === 0) return;
      if (onPasteClipboard) {
        const snapshot = captureCanvasClipboardSnapshot(targetNodes, "copy", {
          allNodes: nodes,
          edges,
          getTaskDraft,
        });
        if (snapshot && snapshot.entries.length > 0) {
          const result = onPasteClipboard(snapshot);
          if (result && result.createdIds.length > 0) {
            return;
          }
        }
      }
      history.run(() => {
        executeCanvasNodeDuplication(targetNodes);
      });
    },
    [edges, getTaskDraft, history, nodes, onPasteClipboard],
  );

  const copySelectedNodes = React.useCallback(
    (targetNodes: Node[]) => {
      if (targetNodes.length === 0) return;
      const snapshot = captureCanvasClipboardSnapshot(targetNodes, "copy", {
        allNodes: nodes,
        edges,
        getTaskDraft,
      });
      if (!snapshot) return;
      clipboardSnapshotRef.current = snapshot;
      const copySeq = ++figmaCopySeqRef.current;

      // Always write the internal canvas marker immediately so fast Cmd+C -> Cmd+V inside ODB
      // works instantaneously with zero async race against Figma layer serialization.
      try {
        void navigator.clipboard?.writeText(CANVAS_CLIPBOARD_MARKER).catch(() => undefined);
      } catch {
        // Clipboard write may require secure context
      }

      // Single populated webpage card: also populate Figma native HTML layers alongside the
      // internal canvas marker so Cmd+V in Figma pastes editable layers while Cmd+V in ODB
      // still clones the canvas card.
      const singleTarget = targetNodes.length === 1 ? targetNodes[0] : null;
      const singleBasic =
        singleTarget?.type === "basicCanvas"
          ? (singleTarget.data as { node?: CanvasBasicNode } | undefined)?.node
          : undefined;
      if (
        singleTarget &&
        singleBasic?.kind === "page" &&
        singleBasic.artifactFormat !== "presentation" &&
        singleBasic.projectFilePath &&
        uiHost?.copyWebpageToFigma
      ) {
        const viewportWidth =
          singleBasic.viewportPreset === "mobile"
            ? 390
            : singleBasic.viewportPreset === "tablet"
              ? 768
              : 1440;
        const escapedId =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(singleTarget.id)
            : singleTarget.id.replace(/["\\]/g, "\\$&");
        const liveFrame =
          typeof document !== "undefined"
            ? document.querySelector<HTMLIFrameElement>(
                `.react-flow__node[data-id="${escapedId}"] iframe`,
              )
            : null;
        figmaCopyPendingRef.current = true;
        void uiHost
          .copyWebpageToFigma({
            title: singleBasic.title || "Webpage",
            viewportWidth,
            frame: liveFrame,
            path: singleBasic.projectFilePath,
            plainTextMarker: CANVAS_CLIPBOARD_MARKER,
          })
          .catch(() => {
            if (copySeq !== figmaCopySeqRef.current) return;
            try {
              void navigator.clipboard?.writeText(CANVAS_CLIPBOARD_MARKER).catch(() => undefined);
            } catch {
              // Clipboard write may require secure context
            }
          })
          .finally(() => {
            if (copySeq === figmaCopySeqRef.current) {
              figmaCopyPendingRef.current = false;
            }
          });
        return;
      }

      figmaCopyPendingRef.current = false;
    },
    [edges, getTaskDraft, nodes, uiHost],
  );

  const onNodeDragStart: OnNodeDrag<Node> = React.useCallback(
    (event, node, draggedNodes) => {
      setTidyReviewVisible(false);
      // Strictly trust the live pointer/mouse event's altKey state so a missed OS keyup
      // (e.g. macOS Option shortcuts or window switch) can NEVER trigger accidental clones.
      const isAltPressed = "altKey" in event ? Boolean(event.altKey) : false;
      altKeyDownRef.current = isAltPressed;
      if (!isAltPressed || altDragClonedRef.current || !onPasteClipboard) {
        altDragClonedRef.current = false;
        return;
      }
      const candidates = (draggedNodes.length > 0 ? draggedNodes : [node]).filter(
        (item) =>
          !item.parentId &&
          item.type !== "promptCard" &&
          !lockedNodeIdsRef.current.has(item.id),
      );
      if (candidates.length === 0) return;
      const snapshot = captureCanvasClipboardSnapshot(candidates, "copy", {
        allNodes: nodes,
        edges,
        getTaskDraft,
      });
      if (!snapshot || snapshot.entries.length === 0) return;
      altDragClonedRef.current = true;
      onPasteClipboard(snapshot, { cascadeStep: 0, suppressFocus: true });
    },
    [edges, getTaskDraft, nodes, onPasteClipboard],
  );

  const alignSelectedNodes = React.useCallback(
    (mode: CanvasAlignMode) => {
      const unlocked = selectedNodes.filter(
        (node) => !node.parentId && !lockedNodeIdsRef.current.has(node.id),
      );
      if (unlocked.length < 2) return;
      const boxes: CanvasNodeBox[] = unlocked.map((node) => {
        const size = tidyNodeSize(node);
        return {
          id: node.id,
          x: node.position.x,
          y: node.position.y,
          width: size.w,
          height: size.h,
        };
      });
      const nextPositions = computeAlignedNodePositions(boxes, mode);
      if (nextPositions.length === 0) return;
      const byId = new Map(nextPositions.map((pos) => [pos.id, pos]));
      setNodes((current) =>
        current.map((node) => {
          const next = byId.get(node.id);
          return next ? { ...node, position: { x: next.x, y: next.y } } : node;
        }),
      );
      history.run(() => onNodePositionsCommit(nextPositions));
    },
    [history, onNodePositionsCommit, selectedNodes, setNodes],
  );

  const nudgeSelectedNodes = React.useCallback(
    (dx: number, dy: number) => {
      const unlocked = selectedNodes.filter(
        (node) => !node.parentId && !lockedNodeIdsRef.current.has(node.id),
      );
      if (unlocked.length === 0) return;
      const boxes: CanvasNodeBox[] = unlocked.map((node) => {
        const size = tidyNodeSize(node);
        return {
          id: node.id,
          x: node.position.x,
          y: node.position.y,
          width: size.w,
          height: size.h,
        };
      });
      const nextPositions = computeNudgedPositions(boxes, dx, dy);
      const byId = new Map(nextPositions.map((pos) => [pos.id, pos]));
      setNodes((current) =>
        current.map((node) => {
          const next = byId.get(node.id);
          return next ? { ...node, position: { x: next.x, y: next.y } } : node;
        }),
      );
      const nudgeKey = `nudge:${nextPositions.map((pos) => pos.id).sort().join(",")}`;
      history.run(() => onNodePositionsCommit(nextPositions), {
        mergeKey: nudgeKey,
        mergeWindowMs: 800,
      });
    },
    [history, onNodePositionsCommit, selectedNodes, setNodes],
  );

  const selectAllVisibleNodes = React.useCallback(() => {
    const selectable = nodes.filter((node) => !node.hidden && node.type !== "promptCard");
    const allIds = new Set(selectable.map((node) => node.id));
    selectedNodeIdsRef.current = allIds;
    setNodes((current) =>
      current.map((node) => {
        const nextSel = allIds.has(node.id);
        return node.selected === nextSel ? node : { ...node, selected: nextSel };
      }),
    );
  }, [nodes, setNodes]);

  const cutSelectedNodes = React.useCallback(
    (targetNodes: Node[]) => {
      if (targetNodes.length === 0) return;
      const unlocked = targetNodes.filter((node) => !lockedNodeIdsRef.current.has(node.id));
      if (unlocked.length === 0) {
        showQuickNotice(
          isChineseLocale
            ? "所选卡片已锁定，请先解锁再剪切"
            : "Selected cards are locked — unlock first",
        );
        return;
      }
      const deletable = unlocked.filter(isCanvasDeletableNode);
      if (deletable.length === 0) return;
      const snapshot = captureCanvasClipboardSnapshot(deletable, "cut", {
        allNodes: nodes,
        edges,
        getTaskDraft,
      });
      if (snapshot) {
        clipboardSnapshotRef.current = snapshot;
        figmaCopySeqRef.current += 1;
        figmaCopyPendingRef.current = false;
        try {
          void navigator.clipboard?.writeText(CANVAS_CLIPBOARD_MARKER).catch(() => undefined);
        } catch {
          // Ignore clipboard permission errors
        }
      }
      persistNodeDeletion(deletable);
    },
    [edges, getTaskDraft, isChineseLocale, nodes, persistNodeDeletion, showQuickNotice],
  );

  const pasteClipboardSnapshot = React.useCallback(
    (anchor?: { x: number; y: number }): boolean => {
      const snapshot = clipboardSnapshotRef.current;
      if (!snapshot || snapshot.entries.length === 0) return false;
      if (onPasteClipboard) {
        const result = onPasteClipboard(snapshot, anchor ? { anchor } : undefined);
        if (result && result.createdIds.length > 0) {
          clipboardSnapshotRef.current = result.nextSnapshot;
          return true;
        }
        return false;
      }
      // Fallback for standalone mounts without Workbench snapshot paste handler
      const copiedSet = new Set(snapshot.sourceIds);
      const toDuplicate = nodes.filter((node) => copiedSet.has(node.id));
      if (toDuplicate.length > 0) {
        duplicateNodes(toDuplicate);
        return true;
      }
      return false;
    },
    [duplicateNodes, nodes, onPasteClipboard],
  );

  const ungroupSelection = React.useCallback(() => {
    const groupNodes = selectedNodes.filter(isCanvasUserGroupNode);
    if (groupNodes.length > 0) {
      history.run(() => {
        executeCanvasNodeUngroup(groupNodes);
      });
      return;
    }
    if (onRemoveGroupMembers) {
      const groupedMemberIds = selectedNodes
        .filter(
          (node) =>
            node.parentId &&
            nodes.some((p) => p.id === node.parentId && isCanvasUserGroupNode(p)),
        )
        .map((node) => node.id);
      if (groupedMemberIds.length > 0) {
        onRemoveGroupMembers(groupedMemberIds);
      }
    }
  }, [history, nodes, onRemoveGroupMembers, selectedNodes]);

  const layerSelectedNodes = React.useCallback(
    (direction: "front" | "back") => {
      if (selectedNodes.length === 0) return;
      const selectedSet = new Set(selectedNodes.map((node) => node.id));
      const layerInput = nodes.map((node) => ({
        id: node.id,
        zIndex: nodeZIndices[node.id] ?? node.zIndex,
        isGroup: isCanvasGroupNode(node),
      }));
      const nextMap = computeLayeredZIndices(layerInput, selectedSet, direction);
      history.run(() => setNodeZIndices(nextMap));
    },
    [history, nodeZIndices, nodes, selectedNodes, setNodeZIndices],
  );

  const cycleSelection = React.useCallback(
    (direction: 1 | -1) => {
      const selectable = nodes.filter((node) => !node.hidden && node.type !== "promptCard");
      const boxes: CanvasNodeBox[] = selectable.map((node) => {
        const size = tidyNodeSize(node);
        return {
          id: node.id,
          x: node.position.x,
          y: node.position.y,
          width: size.w,
          height: size.h,
        };
      });
      const nextId = getNextCycledNodeId(
        boxes,
        selectedNodes.map((node) => node.id),
        direction,
      );
      if (nextId) activateNodeById(nextId);
    },
    [activateNodeById, nodes, selectedNodes],
  );

  const resolvePasteFlowPoint = React.useCallback((): { x: number; y: number } => {
    const root = canvasRootRef.current;
    const pointer = lastPointerScreenRef.current;
    if (pointer && root) {
      const rect = root.getBoundingClientRect();
      if (
        pointer.x >= rect.left &&
        pointer.x <= rect.right &&
        pointer.y >= rect.top &&
        pointer.y <= rect.bottom
      ) {
        return screenToFlowPosition(pointer);
      }
    }
    if (root) {
      const rect = root.getBoundingClientRect();
      return screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    }
    return screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
  }, [screenToFlowPosition]);

  React.useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return;
      const target =
        (event.target instanceof HTMLElement ? event.target : null) ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      if (
        target &&
        (target.closest(CANVAS_INPUT_SELECTOR) ||
          target.closest(CANVAS_OVERLAY_SELECTOR) ||
          target.closest(".clip-canvas-node"))
      ) {
        return;
      }
      const root = canvasRootRef.current;
      if (!root) return;
      const pointer = lastPointerScreenRef.current;
      const rect = root.getBoundingClientRect();
      const pointerInside = Boolean(
        pointer &&
          pointer.x >= rect.left &&
          pointer.x <= rect.right &&
          pointer.y >= rect.top &&
          pointer.y <= rect.bottom,
      );
      const focusInside = Boolean(target && root.contains(target));
      const bodyFocus = !target || target === document.body || target === document.documentElement;
      if (!focusInside && !pointerInside && !(bodyFocus && isCanvasElementVisible(root))) return;

      const clipboard = event.clipboardData;
      if (!clipboard) return;

      // 0a. Internal canvas copy/cut marker takes priority over self-exported Figma HTML
      // so Cmd+C -> Cmd+V inside ODB clones the canvas card instead of re-importing via Figma.
      const text = clipboard.getData("text/plain") || "";
      if (
        (text === CANVAS_CLIPBOARD_MARKER || figmaCopyPendingRef.current) &&
        clipboardSnapshotRef.current &&
        clipboardSnapshotRef.current.entries.length > 0
      ) {
        event.preventDefault();
        pasteClipboardSnapshot();
        return;
      }

      // 0b. Native Figma clipboard (<!--(figmeta)...--><!--(figma)...--> Kiwi binary in text/html)
      const htmlData = clipboard.getData("text/html") || "";
      const figmaPayload = htmlData ? extractFigmaClipboardPayload(htmlData) : null;
      if (figmaPayload && onPasteFigmaClipboard) {
        const fallbackImageFile = clipboardImageFiles(clipboard)[0];
        event.preventDefault();
        onPasteFigmaClipboard(
          {
            ...figmaPayload,
            ...(fallbackImageFile ? { fallbackImageFile } : {}),
          },
          resolvePasteFlowPoint(),
        );
        return;
      }

      // 1. Pasted image / screenshot files
      const imageFiles = clipboardImageFiles(clipboard);
      if (imageFiles.length > 0 && onFilesDrop) {
        event.preventDefault();
        onFilesDrop(imageFiles, resolvePasteFlowPoint());
        return;
      }

      // 2. Empty plain text internal fallback or plain text / Figma URL paste
      if (
        !text.trim() &&
        clipboardSnapshotRef.current &&
        clipboardSnapshotRef.current.entries.length > 0
      ) {
        event.preventDefault();
        pasteClipboardSnapshot();
        return;
      }
      const trimmedText = text.trim();
      if (trimmedText) {
        const figmaUrl = parseFigmaShareUrl(trimmedText);
        if (figmaUrl && onPasteFigmaUrl) {
          event.preventDefault();
          onPasteFigmaUrl(figmaUrl, resolvePasteFlowPoint());
          return;
        }
        if (onPasteText) {
          event.preventDefault();
          onPasteText(text, resolvePasteFlowPoint());
        }
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [
    onFilesDrop,
    onPasteFigmaClipboard,
    onPasteFigmaUrl,
    onPasteText,
    pasteClipboardSnapshot,
    resolvePasteFlowPoint,
  ]);

  // Global designer keyboard shortcut handler (Figma / Miro / Lovart / LibTV muscle memory)
  React.useEffect(() => {
    const onDesignerKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const root = canvasRootRef.current;
      if (!isCanvasElementVisible(root)) return;

      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const checkEl = target ?? active;

      // Option + Shift + F: Tidy canvas with reversible review capsule
      if (
        event.altKey &&
        event.shiftKey &&
        !(event.metaKey || event.ctrlKey) &&
        event.code === "KeyF"
      ) {
        if (isCanvasShortcutBlockedElement(checkEl, CANVAS_INPUT_SELECTOR)) return;
        event.preventDefault();
        event.stopPropagation();
        sortByConnectionsAction();
        return;
      }

      if (event.altKey) return;

      // Cmd/Ctrl+F: open Project Files / Canvas Assets drawer and focus its search input
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "f") {
        const insideAssetsDrawer = Boolean(checkEl?.closest(".loom-assets-drawer"));
        if (
          !insideAssetsDrawer &&
          checkEl &&
          (checkEl.closest(CANVAS_INPUT_SELECTOR) ||
            checkEl.closest(
              '.clip-canvas-node, [data-testid="user-settings"], .composer-editor-surface, .rk-chat-composer, .rk-loom-detail-pane',
            ))
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        emitLoomCanvasEvent("loom:toggle-project-assets", { open: true, focusSearch: true });
        return;
      }

      // Toggle cheat sheet anytime with `?` unless typing in an input
      const isQuestionKey =
        (event.key === "?" || (event.shiftKey && event.code === "Slash")) &&
        !(event.metaKey || event.ctrlKey);
      if (isQuestionKey) {
        if (
          checkEl &&
          (checkEl.closest(CANVAS_INPUT_SELECTOR) ||
            checkEl.closest(
              '.clip-canvas-node, [data-testid="user-settings"], .composer-editor-surface, .rk-chat-composer, .rk-loom-detail-pane',
            ))
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (event.key === "Escape") {
        if (shortcutsOpen) {
          event.preventDefault();
          event.stopPropagation();
          setShortcutsOpen(false);
          return;
        }
        if (contextMenu.open) {
          event.preventDefault();
          event.stopPropagation();
          setContextMenu((prev) => ({ ...prev, open: false }));
          return;
        }
        if (isConnecting) {
          event.preventDefault();
          event.stopPropagation();
          connectionCancelledRef.current = true;
          cancelConnection?.();
          setIsConnecting(false);
          setConnectionNotice(xy().cancelConnectKept);
          return;
        }
        if (checkEl && checkEl.closest(".xy-flow-host") && releaseCanvasInputFocus(checkEl)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (
          !isCanvasShortcutBlockedElement(checkEl, CANVAS_INPUT_SELECTOR) &&
          selectedNodes.length > 0
        ) {
          event.preventDefault();
          event.stopPropagation();
          clearCanvasSelection();
        }
        return;
      }

      if (shortcutsOpen) return;
      if (isCanvasShortcutBlockedElement(checkEl, CANVAS_INPUT_SELECTOR)) return;
      if (
        checkEl &&
        checkEl !== document.body &&
        checkEl !== document.documentElement &&
        !root.contains(checkEl) &&
        !checkEl.closest(".loom-card-more-wrap")
      ) {
        return;
      }

      const mod = event.metaKey || event.ctrlKey;
      const keyLower = event.key.toLowerCase();

      // Viewport zoom & fit: Shift+1 fit all, Shift+2 zoom to selection, Cmd/Shift+0 100%, +/-
      if (!mod && event.shiftKey && event.code === "Digit1") {
        event.preventDefault();
        event.stopPropagation();
        void fitView({ padding: 0.2, minZoom: 0.1, maxZoom: 1, duration: 220 });
        return;
      }
      if (!mod && event.shiftKey && event.code === "Digit2" && selectedNodes.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        focusNodesById(selectedNodes.map((node) => node.id));
        return;
      }
      if ((mod || event.shiftKey) && event.code === "Digit0") {
        event.preventDefault();
        event.stopPropagation();
        const vp = getViewport();
        void setViewport({ x: vp.x, y: vp.y, zoom: 1 }, { duration: 160 });
        return;
      }
      if (event.key === "=" || event.key === "+") {
        event.preventDefault();
        event.stopPropagation();
        void zoomIn({ duration: 120 });
        return;
      }
      if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        event.stopPropagation();
        void zoomOut({ duration: 120 });
        return;
      }

      // Spatial Tab / Shift+Tab cycling
      if (!mod && event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        cycleSelection(event.shiftKey ? -1 : 1);
        return;
      }

      // Select All (Cmd+A)
      if (mod && !event.shiftKey && keyLower === "a") {
        event.preventDefault();
        event.stopPropagation();
        selectAllVisibleNodes();
        return;
      }
      // Duplicate (Cmd+D)
      if (mod && !event.shiftKey && keyLower === "d" && selectedNodes.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        duplicateNodes(selectedNodes);
        return;
      }
      // Copy (Cmd+C)
      if (mod && !event.shiftKey && keyLower === "c" && selectedNodes.length > 0) {
        const browserSel = window.getSelection()?.toString();
        if (!browserSel) {
          event.preventDefault();
          event.stopPropagation();
          copySelectedNodes(selectedNodes);
          return;
        }
      }
      // Cut (Cmd+X)
      if (mod && !event.shiftKey && keyLower === "x" && selectedNodes.length > 0) {
        const browserSel = window.getSelection()?.toString();
        if (!browserSel) {
          event.preventDefault();
          event.stopPropagation();
          cutSelectedNodes(selectedNodes);
          return;
        }
      }
      // Lock / Unlock (Cmd+Shift+L)
      if (mod && event.shiftKey && keyLower === "l" && selectedNodes.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        toggleLockNodes(selectedNodes.map((node) => node.id));
        return;
      }
      // Group / Ungroup (Cmd+G / Cmd+Shift+G)
      if (mod && keyLower === "g") {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) ungroupSelection();
        else groupSelection();
        return;
      }
      // Layer Z-order: ] / Cmd+] front, [ / Cmd+[ back
      if ((event.key === "]" || event.code === "BracketRight") && selectedNodes.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        layerSelectedNodes("front");
        return;
      }
      if ((event.key === "[" || event.code === "BracketLeft") && selectedNodes.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        layerSelectedNodes("back");
        return;
      }
      // Arrow nudge (1px / 10px with Shift)
      if (
        !mod &&
        selectedNodes.length > 0 &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
      ) {
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        nudgeSelectedNodes(dx, dy);
        return;
      }
      // Quick node creation (bare keys T/I/W when no modifiers & not repeating)
      if (!mod && !event.shiftKey && !event.repeat && onAddNode) {
        if (event.code === "KeyT") {
          event.preventDefault();
          event.stopPropagation();
          initialFitCheckedRef.current = true;
          onAddNode("text", resolvePasteFlowPoint());
          return;
        }
        if (event.code === "KeyI") {
          event.preventDefault();
          event.stopPropagation();
          initialFitCheckedRef.current = true;
          onAddNode("image", resolvePasteFlowPoint());
          return;
        }
        if (event.code === "KeyW") {
          event.preventDefault();
          event.stopPropagation();
          initialFitCheckedRef.current = true;
          onAddNode("sketch", resolvePasteFlowPoint());
          return;
        }
      }
    };
    window.addEventListener("keydown", onDesignerKeyDown);
    return () => window.removeEventListener("keydown", onDesignerKeyDown);
  }, [
    cancelConnection,
    clearCanvasSelection,
    contextMenu.open,
    copySelectedNodes,
    cutSelectedNodes,
    cycleSelection,
    duplicateNodes,
    fitView,
    focusNodesById,
    getViewport,
    groupSelection,
    isConnecting,
    layerSelectedNodes,
    nudgeSelectedNodes,
    onAddNode,
    resolvePasteFlowPoint,
    selectAllVisibleNodes,
    selectedNodes,
    setViewport,
    shortcutsOpen,
    sortByConnectionsAction,
    toggleLockNodes,
    ungroupSelection,
    zoomIn,
    zoomOut,
  ]);

  const contextMenuItems = React.useMemo<CanvasContextMenuItem[]>(() => {
    if (!contextMenu.open) return [];
    const targetNode = contextMenu.nodeId
      ? (nodes.find((node) => node.id === contextMenu.nodeId) ?? null)
      : null;
    return buildCanvasContextMenuItems({
      isChineseLocale,
      flowPosition: contextMenu.flow,
      nodes,
      selectedNodes,
      targetNode,
      lockedNodeIds,
      deliverableNodeIds,
      clipboardSnapshot: clipboardSnapshotRef.current,
      onAddNode: onAddNode
        ? (kind, flow) => {
            initialFitCheckedRef.current = true;
            onAddNode(kind, flow);
          }
        : undefined,
      onSelectAll: selectAllVisibleNodes,
      onFitView: () => {
        void fitView({ padding: 0.2, minZoom: 0.1, maxZoom: 1, duration: 220 });
      },
      onResetZoom100: () => {
        const vp = getViewport();
        void setViewport({ x: vp.x, y: vp.y, zoom: 1 }, { duration: 160 });
      },
      onPasteClipboard: (anchor) => {
        pasteClipboardSnapshot(anchor);
      },
      onSendToAi: (targets) => {
        const payload = targets.map(resolveNodeSummary);
        if (payload.length > 0) {
          emitLoomCanvasEvent("loom:canvas-send-selection-to-chat", { nodes: payload });
        }
      },
      onFocusNodes: focusNodesById,
      onCopyNodes: copySelectedNodes,
      onCutNodes: cutSelectedNodes,
      onDuplicateNodes: duplicateNodes,
      onToggleLock: toggleLockNodes,
      getDownstreamStatus,
      onRefreshDownstream: refreshDownstream,
      onToggleDeliverable: (node, isDeliverable) => {
        const summary = resolveNodeSummary(node);
        emitLoomCanvasEvent("loom:toggle-project-deliverable", {
          nodeId: node.id,
          title: summary.title,
          kind: summary.kind,
          isDeliverable,
        });
      },
      onSaveAsset: (nodeId) => {
        const host = canvasRootRef.current?.closest(".flow-canvas-host") ?? canvasRootRef.current;
        host?.dispatchEvent(
          new CustomEvent("canvas:save-resource", {
            bubbles: true,
            detail: {
              nodeId,
              resolve: () => undefined,
              reject: () => undefined,
            },
          }),
        );
      },
      onAlignNodes: alignSelectedNodes,
      onGroupSelection: groupSelection,
      onDeleteNodes: persistNodeDeletion,
    });
  }, [
    alignSelectedNodes,
    contextMenu,
    copySelectedNodes,
    cutSelectedNodes,
    deliverableNodeIds,
    duplicateNodes,
    fitView,
    focusNodesById,
    getDownstreamStatus,
    getViewport,
    groupSelection,
    isChineseLocale,
    lockedNodeIds,
    nodes,
    onAddNode,
    pasteClipboardSnapshot,
    persistNodeDeletion,
    refreshDownstream,
    resolveNodeSummary,
    selectAllVisibleNodes,
    selectedNodes,
    setViewport,
    toggleLockNodes,
  ]);

  return (
    <div
      ref={canvasRootRef}
      className={`flow-canvas xy-flow-host mode-${isHandMode ? "hand" : "pointer"}${spacePanning ? " is-space-panning" : ""}${isConnecting ? " is-connecting" : ""}${isFileDrag ? " is-file-drag" : ""}${selectedNodes.length > 1 ? " has-multiselection" : ""}`}
      style={{ containerType: "inline-size" }}
      data-canvas-tone={tone}
      tabIndex={-1}
      onPointerMove={(event) => {
        lastPointerScreenRef.current = { x: event.clientX, y: event.clientY };
      }}
      onDoubleClickCapture={(event) => {
        // Only the bare pane owns this shortcut. Node editors, edges and
        // overlays keep their own double-click behavior.
        if (
          !onAddNode ||
          event.button !== 0 ||
          !(event.target instanceof Element) ||
          !event.target.classList.contains("react-flow__pane")
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        clearCanvasSelection();
        const screen = { x: event.clientX, y: event.clientY };
        setPaneMenu({ open: true, screen, flow: screenToFlowPosition(screen) });
      }}
      onPointerDownCapture={(event) => {
        commitLiveWheelZoomRef.current?.();
        // Node labels and drag handles include SVG paths, not only HTML elements.
        // They must transfer focus to the card just like clicks on its frame.
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.closest(".xy-flow-host")) return;
        pointerSelectionRef.current = target.closest(".react-flow__node")
          ? new Set(selectedNodeIdsRef.current)
          : null;
        if (
          target?.closest(
            'input, textarea, select, button, a, [contenteditable="true"], [role="dialog"], [role="toolbar"], .basic-text-floating-toolbar-host, .markdown-word-floating-toolbar, .loom-card-composer',
          )
        )
          return;
        (target?.closest<HTMLElement>("[tabindex]") ?? event.currentTarget).focus({
          preventScroll: true,
        });
      }}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <CanvasCascadeContext.Provider value={cascadeController}>
        <CanvasEdgeActions.Provider value={edgeActions}>
          <CanvasSourceMenuRequest.Provider value={sourceMenuRequest}>
            <CanvasGroupMemberActionProvider
              value={
                onRemoveGroupMembers &&
                selectedNodes.length === 1 &&
                selectedNodes[0]?.parentId &&
                nodes.some(
                  (parent) =>
                    parent.id === selectedNodes[0]!.parentId &&
                    (parent.type === "organizationGroup" || parent.type === "imageGroup"),
                )
                  ? {
                      nodeId: selectedNodes[0]!.id,
                      onRemove: () => onRemoveGroupMembers([selectedNodes[0]!.id]),
                    }
                  : null
              }
            >
              <CanvasComposerFocusProvider activeOwnerId={activeComposerOwnerId}>
                <CanvasRenderPolicyProvider activeNodeId={activeComposerOwnerId}>
                  <ReactFlow
                    nodes={highlightedNodes}
                    edges={visibleEdges}
                    nodeTypes={nodeTypes}
                    edgeTypes={FLOW_EDGE_TYPES}
                    onEdgeMouseEnter={(_event, edge) => {
                      if (selectingRef.current || draggingRef.current || movingRef.current) return;
                      if (hoveredEdgeTimerRef.current !== null) {
                        window.clearTimeout(hoveredEdgeTimerRef.current);
                      }
                      hoveredEdgeTimerRef.current = window.setTimeout(() => {
                        hoveredEdgeTimerRef.current = null;
                        if (!selectingRef.current && !draggingRef.current && !movingRef.current) {
                          setHoveredEdgeId((prev) => (prev === edge.id ? prev : edge.id));
                        }
                      }, 35);
                    }}
                    onEdgeMouseLeave={() => {
                      if (hoveredEdgeTimerRef.current !== null) {
                        window.clearTimeout(hoveredEdgeTimerRef.current);
                        hoveredEdgeTimerRef.current = null;
                      }
                      if (!selectingRef.current) {
                        setHoveredEdgeId((prev) => (prev === null ? prev : null));
                      }
                    }}
                    onNodeMouseEnter={(_event, node) => {
                      if (
                        draggingRef.current ||
                        movingRef.current ||
                        selectingRef.current ||
                        selectedNodeIdsRef.current.size > 0 ||
                        !nodesWithEdges.has(node.id)
                      ) {
                        return;
                      }
                      if (hoveredNodeTimerRef.current !== null) {
                        window.clearTimeout(hoveredNodeTimerRef.current);
                      }
                      hoveredNodeTimerRef.current = window.setTimeout(() => {
                        hoveredNodeTimerRef.current = null;
                        if (
                          !draggingRef.current &&
                          !movingRef.current &&
                          !selectingRef.current &&
                          selectedNodeIdsRef.current.size === 0
                        ) {
                          setHoveredNodeId((prev) => (prev === node.id ? prev : node.id));
                        }
                      }, 60);
                    }}
                    onNodeMouseLeave={(_event, node) => {
                      if (hoveredNodeTimerRef.current !== null) {
                        window.clearTimeout(hoveredNodeTimerRef.current);
                        hoveredNodeTimerRef.current = null;
                      }
                      if (!selectingRef.current) {
                        setHoveredNodeId((current) => (current === node.id ? null : current));
                      }
                    }}
                    onPaneContextMenu={(event) => {
                      event.preventDefault();
                      setContextMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
                    }}
                    onNodeContextMenu={(event, node) => {
                      event.preventDefault();
                      if (!selectedNodeIdsRef.current.has(node.id)) {
                        activateNodeById(node.id);
                      }
                      setContextMenu({
                        open: true,
                        x: event.clientX,
                        y: event.clientY,
                        flow: screenToFlowPosition({ x: event.clientX, y: event.clientY }),
                        nodeId: node.id,
                      });
                    }}
                    onNodesChange={onNodesChange}
                    onNodeDragStart={onNodeDragStart}
                    onNodeDragStop={onNodeDragStop}
                    onEdgesChange={onEdgesChange}
                    onConnect={onConnect}
                    onConnectStart={() => {
                      connectionCancelledRef.current = false;
                      setIsConnecting(true);
                      setConnectionNotice(xy().connectHint);
                    }}
                    onConnectEnd={(event, state) => {
                      setIsConnecting(false);
                      if (connectionCancelledRef.current) return;
                      if (
                        !state.isValid &&
                        state.fromHandle?.type === "source" &&
                        event.target instanceof HTMLElement &&
                        event.target.closest(".react-flow__pane") &&
                        state.fromNode
                      ) {
                        setSourceMenuRequest({ nodeId: state.fromNode.id, nonce: Date.now() });
                        setConnectionNotice(xy().pickDownstream);
                        return;
                      }
                      if (!state.isValid) setConnectionNotice(xy().invalidConnect);
                    }}
                    onReconnect={onReconnect}
                    onReconnectStart={(_event, edge) => {
                      connectionCancelledRef.current = false;
                      reconnectingIdRef.current = edge.id;
                      setIsConnecting(true);
                    }}
                    onReconnectEnd={() => {
                      reconnectingIdRef.current = undefined;
                      setIsConnecting(false);
                    }}
                    isValidConnection={isValidConnection}
                    onMoveStart={onMoveStart}
                    onMove={onMoveStart}
                    onMoveEnd={onMoveEnd}
                    onNodeClick={onNodeClick}
                    onPaneClick={clearCanvasSelection}
                    onNodeDoubleClick={onNodeDoubleClick}
                    onSelectionStart={onSelectionStart}
                    onSelectionEnd={endMarqueeSelection}
                    onSelectionChange={onSelectionChange}
                    nodesDraggable={!isHandMode}
                    nodesConnectable={!isHandMode}
                    elementsSelectable
                    deleteKeyCode={null}
                    selectNodesOnDrag={false}
                    selectionOnDrag={!isHandMode}
                    selectionMode={SelectionMode.Partial}
                    panOnDrag={isHandMode ? FLOW_PAN_ON_DRAG_HAND : FLOW_PAN_ON_DRAG_POINTER}
                    panActivationKeyCode={null}
                    multiSelectionKeyCode={FLOW_MULTI_SELECT_KEYS}
                    panOnScroll={false}
                    panOnScrollMode={PanOnScrollMode.Free}
                    panOnScrollSpeed={1}
                    preventScrolling={false}
                    zoomOnScroll={false}
                    zoomOnPinch={false}
                    zoomActivationKeyCode={null}
                    zoomOnDoubleClick={!onAddNode}
                    minZoom={0.02}
                    maxZoom={4}
                    proOptions={FLOW_PRO_OPTIONS}
                    defaultEdgeOptions={FLOW_DEFAULT_EDGE_OPTIONS}
                    connectionLineComponent={CanvasConnectionLine}
                    connectionLineStyle={FLOW_CONNECTION_LINE_STYLE}
                  >
                    {background !== "none" && <AdaptiveCanvasBackground pattern={background} />}
                    <SmartAlignmentGuidesLayer store={alignmentGuidesStoreRef.current} />
                    <CanvasCollabLiveLayer rootRef={canvasRootRef} />
                    <CanvasMiniMap
                      nodes={minimapNodes}
                      lockedIds={lockedNodeIds}
                      onFitView={handleMiniMapFitView}
                    />
                    {singleSelectedNode &&
                      selectedDownstreamStatus.stale > 0 &&
                      !cascadeProgress.active && (
                        <NodeToolbar
                          nodeId={singleSelectedNode.id}
                          isVisible
                          position={Position.Bottom}
                          offset={12}
                          className="canvas-cascade-capsule nodrag nopan"
                        >
                          <span className="canvas-cascade-capsule-label">
                            {isChineseLocale
                              ? `下游 ${selectedDownstreamStatus.stale} 张卡已过期`
                              : `${selectedDownstreamStatus.stale} downstream outdated`}
                          </span>
                          <button
                            type="button"
                            className="canvas-cascade-capsule-btn"
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => {
                              event.stopPropagation();
                              refreshDownstream(singleSelectedNode.id, { onlyStale: true });
                            }}
                          >
                            {isChineseLocale ? "一键全部刷新 ↻" : "Refresh all ↻"}
                          </button>
                        </NodeToolbar>
                      )}
                  </ReactFlow>
                </CanvasRenderPolicyProvider>
              </CanvasComposerFocusProvider>
            </CanvasGroupMemberActionProvider>
          </CanvasSourceMenuRequest.Provider>
        </CanvasEdgeActions.Provider>
      </CanvasCascadeContext.Provider>
      <CanvasCollabCardBadges rootRef={canvasRootRef} />
      {cascadeProgress.active && (
        <div className="canvas-cascade-progress nodrag nopan" role="status" aria-live="polite">
          <span className="canvas-cascade-progress-dot" aria-hidden="true" />
          <span>
            {isChineseLocale
              ? `正在刷新下游 (${cascadeProgress.currentIndex}/${cascadeProgress.total}) · ${cascadeProgress.currentTitle}`
              : `Refreshing downstream (${cascadeProgress.currentIndex}/${cascadeProgress.total}) · ${cascadeProgress.currentTitle}`}
          </span>
          <button type="button" className="canvas-cascade-stop-btn" onClick={stopCascade}>
            {isChineseLocale ? "停止" : "Stop"}
          </button>
        </div>
      )}
      {!cascadeProgress.active && connectionNotice && (
        <div className="canvas-connection-notice" role="status">
          {connectionNotice}
        </div>
      )}

      {tidyReviewVisible && (
        <div
          className="canvas-tidy-review-bar nodrag nopan"
          role="status"
          aria-live="polite"
          data-testid="canvas-tidy-review-bar"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <span>{isChineseLocale ? "已整理画布，是否保留结果？" : "Canvas arranged — keep layout?"}</span>
          <div className="canvas-tidy-review-actions">
            <button
              type="button"
              className="canvas-tidy-review-btn is-secondary"
              onClick={revertLayoutAction}
            >
              {isChineseLocale ? "还原" : "Revert"}
            </button>
            <button
              type="button"
              className="canvas-tidy-review-btn is-primary"
              onClick={() => setTidyReviewVisible(false)}
            >
              {isChineseLocale ? "保留" : "Keep"}
            </button>
          </div>
        </div>
      )}

      <div className="xy-drop-hint" aria-hidden="true">
        <span className="xy-drop-hint-pill">
          <ImagePlus size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{isChineseLocale ? "松手添加到画布" : "Drop to add to canvas"}</span>
        </span>
      </div>

      <CanvasSelectionToolbar
        nodes={isMarqueeSelecting ? emptySelectedNodesRef.current : toolbarSelectedNodes}
        onGroup={groupSelection}
        onClear={clearCanvasSelection}
        onSendToAi={() => {
          const payload = selectedNodes.map(resolveNodeSummary);
          if (payload.length === 0) return;
          emitLoomCanvasEvent("loom:canvas-send-selection-to-chat", { nodes: payload });
        }}
        onSaveAsWorkflow={
          onSaveAsWorkflow &&
          selectedNodes.filter(isCanvasWorkflowSaveableNode).length >= 1
            ? () => onSaveAsWorkflow(selectedNodes)
            : undefined
        }
        onAlign={alignSelectedNodes}
        onSaveAssets={
          onBatchSaveAssets && selectedNodes.length > 0
            ? () => onBatchSaveAssets(selectedNodes.map((node) => node.id))
            : undefined
        }
        onDownloadAll={
          onBatchDownload && selectedNodes.length > 0
            ? () => onBatchDownload(selectedNodes.map((node) => node.id))
            : undefined
        }
        onDuplicate={() => duplicateNodes(selectedNodes)}
        onDelete={() => persistNodeDeletion(selectedNodes)}
        allLocked={
          selectedNodes.length > 0 && selectedNodes.every((node) => lockedNodeIds.has(node.id))
        }
        onToggleLock={() => toggleLockNodes(selectedNodes.map((node) => node.id))}
        onMergeToTimeline={
          onMergeToTimeline &&
          selectedNodes.length >= 2 &&
          selectedNodes.every(isCanvasTimelineMergeableNode)
            ? () => onMergeToTimeline(selectedNodes)
            : undefined
        }
        groupLabel={
          selectedNodes.some(isCanvasUserGroupNode)
            ? selectionChrome.moveIntoGroup
            : selectionChrome.group
        }
        onRemoveMembers={
          onRemoveGroupMembers &&
          selectedNodes.length > 1 &&
          selectedNodes.every(
            (node) =>
              node.parentId &&
              nodes.some((parent) => parent.id === node.parentId && isCanvasUserGroupNode(parent)),
          )
            ? () => onRemoveGroupMembers(selectedNodes.map((node) => node.id))
            : undefined
        }
      />

      <CanvasContextMenu
        open={contextMenu.open}
        position={{ x: contextMenu.x, y: contextMenu.y }}
        items={contextMenuItems}
        onClose={() => setContextMenu((prev) => ({ ...prev, open: false }))}
      />

      {empty && <CanvasEmptyState canDropFiles={Boolean(onFilesDrop)} />}
      {onAddNode &&
        typeof document !== "undefined" &&
        createPortal(
          <CanvasAddNodeMenu
            open={paneMenu.open}
            onOpenChange={(open) => setPaneMenu((current) => ({ ...current, open }))}
            side="bottom"
            scale={paneMenuScale}
            trigger={
              <span
                className={addMenuStyles.pointerAnchor}
                style={{ left: paneMenu.screen.x, top: paneMenu.screen.y }}
                tabIndex={-1}
                aria-hidden="true"
                onFocus={() => canvasRootRef.current?.focus({ preventScroll: true })}
              />
            }
            onAddNode={(kind) => {
              // A deliberate pointer placement must not trigger the initial
              // offscreen-content recovery when adding to an empty canvas.
              initialFitCheckedRef.current = true;
              onAddNode(kind, paneMenu.flow);
            }}
          />,
          document.body,
        )}
      <CanvasShortcutsOverlay open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}

export function XyFlowCanvas(props: CanvasSurfaceProps) {
  return (
    <ReactFlowProvider>
      <CanvasSurface {...props} />
    </ReactFlowProvider>
  );
}

// Reuse the personal canvas renderers while keeping all node editors inert.
// React Flow itself remains interactive for pan/zoom, with no mutation callbacks.
const previewNodeTypes = Object.fromEntries(
  Object.entries(nodeTypes).map(([type, Renderer]) => [
    type,
    function PreviewNode(props: NodeProps) {
      const Component = Renderer as React.ComponentType<any>;
      return (
        <div
          ref={(element) => {
            element?.setAttribute("inert", "");
          }}
        >
          <Component {...props} selected={false} />
        </div>
      );
    },
  ]),
);
function FitReadonlyCanvas() {
  const { fitView } = useReactFlow();
  const nodeCount = useStore((state) => state.nodeLookup.size);
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  React.useEffect(() => {
    if (!nodeCount || !width || !height) return;
    const frame = requestAnimationFrame(() => {
      void fitView({ padding: 0.2, maxZoom: 1 });
    });
    return () => cancelAnimationFrame(frame);
  }, [fitView, nodeCount, width, height]);
  return null;
}

export function ReadonlyCanvasSurface({ nodes, edges }: { nodes: Node[]; edges: CanvasEdge[] }) {
  return (
    <div className="flow-canvas xy-flow-host mode-hand" data-testid="canvas-readonly-preview">
      <ReactFlowProvider>
        <CanvasRenderPolicyProvider activeNodeId={null}>
          <ReactFlow
            nodes={nodes}
            edges={toRFEdges(edges)}
            nodeTypes={previewNodeTypes}
            edgeTypes={FLOW_EDGE_TYPES}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            deleteKeyCode={null}
            panOnDrag
            panOnScroll
            panOnScrollMode={PanOnScrollMode.Free}
            panOnScrollSpeed={1}
            zoomOnScroll={false}
            zoomOnPinch
            zoomActivationKeyCode="Meta"
            fitView
            fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
            minZoom={0.02}
            maxZoom={4}
            proOptions={FLOW_PRO_OPTIONS}
          >
            <AdaptiveCanvasBackground pattern="dots" />
            <FitReadonlyCanvas />
          </ReactFlow>
        </CanvasRenderPolicyProvider>
      </ReactFlowProvider>
    </div>
  );
}
