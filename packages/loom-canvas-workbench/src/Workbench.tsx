"use client";

import { Button } from "@designpod/canvas-components";
import type {
  LoomFigmaImportResult,
  ParsedFigmaClipboardPayload,
  ParsedFigmaShareUrl,
  ProjectFile,
  ProjectFileCanvasAddOptions,
  ProjectFileDragPayload,
} from "@designpod/canvas-contracts";
import {
  canvasArtifactProjection,
  dispatchLoomToast,
  extractLeadingMarkdownHeading,
  humanizeErrorMessage,
  PROJECT_FILE_ADD_TO_CANVAS_EVENT,
  PROJECT_LAYOUT,
  parseProjectFileDragPayload,
  projectLayoutPath,
} from "@designpod/canvas-contracts";
import {
  CREATION_ORIGIN_X,
  CREATION_ORIGIN_Y,
  computeCreationZonePlacement,
  computeDesignSystemShelfPlacement,
  computeDownwardPushShifts,
  extractCanvasObstacleBoxes,
  inferArtifactGroupFromNodeKind,
  isCanvasCardAspectMismatched,
  placeBatchCardsInGrid,
  resolveCanvasCardDefaultSize,
} from "@designpod/canvas-contracts/canvas-layout";
import type { Node as FlowNode } from "@xyflow/react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleHelp,
  Film,
  Folder,
  Grip,
  LayoutGrid,
  Image as LucideImage,
  Map as LucideMap,
  MessageCircle,
  PanelsTopLeft,
  Presentation,
  RotateCcw,
  Shapes,
  Square,
  Type,
  Video,
  Waypoints,
  X,
} from "lucide-react";
import React from "react";
import { IpHand, IpMinus, IpPlus, IpPointer, IpTidy } from "./icons/ip";
import { localizeDaemonMessage } from "./locales/daemon-messages";
import { canvasAddNodeChrome } from "./locales/node-catalog";
import { workbenchShell } from "./locales/workbench-shell";
import { workbenchShellExtra } from "./locales/workbench-shell-extra";
import type {
  CanvasArtifactGenerationResult,
  CanvasTextGenerationResult,
} from "./platform/agent-bridge";
import {
  stageHostChatAttachments,
  submitAgentTask,
  tagFileWithCanvasNode,
} from "./platform/agent-bridge";
import {
  getCanvasHostContext,
  projectApiFetch,
  projectFetch,
  projectFileUrl,
} from "./platform/api-base";
import {
  useCanvasFlush,
  useCanvasHistory,
  useCanvasSnapshot,
  useCanvasState,
} from "./platform/canvas-compat";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "./platform/canvas-event-bus";
import { uploadCanvasAttachment } from "./platform/canvas-file-upload";
import { getCanvasActiveLocale, useCanvasLocale } from "./platform/canvas-locale";
import { notifyCanvasToast } from "./platform/canvas-toast";
import {
  getCanvasMediaSnapshot,
  refreshCanvasMediaCatalog,
  useCanvasMediaCatalog,
} from "./platform/media-catalog";
import type { Submission } from "./platform/media-submission";
import { useCanvasMediaSubmission } from "./platform/media-submission";
import { canvasObjectReference, registerCanvasObjects } from "./platform/object-bridge";
import { requireCanvasPopoverRenderer, useCanvasUiHost } from "./platform/ui-host";
import type {
  CanvasWorkflowActiveChatRun,
  CanvasWorkflowSummary,
} from "./platform/workflow-bridge";
import { useCanvasWorkflowBridge } from "./platform/workflow-bridge";
import { Icon } from "./ui/Icon";
import { buildAnnotationRegenerateTarget } from "./workbench/annotation-regenerate";
import type { BasicCanvasNodeData } from "./workbench/BasicCanvasNode";
import { BROWSER_CARD_DEFAULT_WIDTH } from "./workbench/BrowserCanvasNode";
import { CanvasAddNodeMenu } from "./workbench/CanvasAddNodeMenu";
import type { CanvasFormCardNode, CanvasFormWiredInput } from "./workbench/CanvasFormCard";
import type { CanvasWorkflowFlowInstance } from "./workbench/CanvasWorkflowFlowFrame";
import { CanvasWorkflowPicker, WorkflowDockIcon } from "./workbench/CanvasWorkflowPicker";
import type { CanvasArtifactLaunchRequest } from "./workbench/canvas-artifact";
import { isCanvasArtifactFile, projectFileArtifactDescriptor } from "./workbench/canvas-artifact";
import type { CanvasChildPlacementScene } from "./workbench/canvas-child-placement";
import {
  CHILD_CARD_GAP_X,
  collectVisibleCanvasObstacles,
  placeChildCardBesideParent,
  resolveVisibleParentAnchor,
} from "./workbench/canvas-child-placement";
import type { CanvasClipboardSnapshot } from "./workbench/canvas-clipboard";
import { materializeCanvasClipboardPaste } from "./workbench/canvas-clipboard";
import {
  clearCutoutLinksOnRemove,
  failCanvasCutout,
  hasActiveCutoutForSource,
  pruneOrphanedCutoutTaskIds,
  stageCanvasCutout,
  submitCanvasCutout,
} from "./workbench/canvas-cutout-submission";
import { isDataFlowCanvasEdge } from "./workbench/canvas-edge-rules";
import {
  classifyImportableFile,
  extractMarkdownFromBytes,
  isSpreadsheetFile,
  isWordDocumentFile,
  parseSpreadsheetBytes,
} from "./workbench/canvas-file-import";
import type { GroupMemberGeometry } from "./workbench/canvas-group-operations";
import {
  fitGroupBounds,
  groupCandidateReason,
  planGroupDissolve,
  planGroupGeometry,
} from "./workbench/canvas-group-operations";
import { snapshotImageGroupReferences } from "./workbench/canvas-group-reference";
import { commitCanvasImageEdit } from "./workbench/canvas-image-edit";
import { applyCanvasImageReplacement } from "./workbench/canvas-image-replacement";
import type { CanvasLinkedAttachment } from "./workbench/canvas-linked-attachments";
import {
  applyAttachmentOrder,
  classifyCanvasAttachmentMedia,
  extractReadableCanvasAttachmentText,
  linkedAttachmentsByTarget,
  linkedAttachmentsFingerprint,
  resolveCanvasSourceAttachments,
  sameLinkedAttachments,
  summarizeEdgePayload,
} from "./workbench/canvas-linked-attachments";
import type {
  CanvasNodeCreationKind,
  CanvasNodeCreationRequest,
} from "./workbench/canvas-node-catalog";
import { canvasNodeDefaultTitle } from "./workbench/canvas-node-catalog";
import type {
  OrganizationGroup,
  OrganizationGroupColor,
  OrganizationGroupLayoutMode,
} from "./workbench/canvas-organization-groups";
import {
  addOrganizationGroupRow,
  addOrganizationMembers,
  computeOrganizationTableLayout,
  createOrganizationGroup,
  findEmptiedOrganizationGroupIds,
  moveRelativeGroupMembers,
  organizationMembers,
  organizationMove,
  removeOrganizationGroupRow,
  removeOrganizationMembers,
  reorderOrganizationGroupRow,
} from "./workbench/canvas-organization-groups";
import { duplicateCanvasPage } from "./workbench/canvas-page-duplication";
import { computeAlignedNodePositions } from "./workbench/canvas-power-ops";
import { isCanvasElementVisible } from "./workbench/canvas-shortcuts";
import { applyCanvasTextGenerationResults } from "./workbench/canvas-text-generation";
import { buildWorkflowGraphFromCanvasSelection } from "./workbench/canvas-to-workflow";
import type { CanvasClipTimeline } from "./workbench/clip-timeline";
import {
  appendClip,
  CLIP_DEFAULT_IMAGE_DURATION,
  CLIP_DEFAULT_MEDIA_DURATION,
  createEmptyClipTimeline,
  timelineDuration,
} from "./workbench/clip-timeline";
import {
  inheritConnectedVisualDraftSettings,
  resolveConnectedVisualSourceDraft,
} from "./workbench/connected-visual-draft";
import type { DesignSystemCardSnapshot } from "./workbench/DesignSystemCanvasNode";
import {
  DESIGN_SYSTEM_CARD_DEFAULT_HEIGHT,
  DESIGN_SYSTEM_CARD_DEFAULT_WIDTH,
} from "./workbench/DesignSystemCanvasNode";
import {
  buildFigmaCardLocalAttachments,
  buildFigmaSourceFromResult,
  computeFigmaCardSize,
} from "./workbench/figma-canvas-card";
import {
  rememberPendingFigmaUrlPaste,
  takeReadyFigmaUrlPaste,
} from "./workbench/figma-url-pending";
import type {
  CanvasReferenceResource,
  ReferenceUploadFiles,
} from "./workbench/ImageReferenceResourcePicker";
import type { CanvasImageGenerationLaunchRequest } from "./workbench/image-generation-launch";
import {
  deriveImageLineage,
  reconcileImageLineageEdges,
  resolveGenerationParent,
  resolveImageGenerationLineage,
} from "./workbench/image-generation-lineage";
import { embedLegacyPrimaryImages } from "./workbench/image-primary-state";
import type {
  ActiveImageTask,
  TaskAttachment,
  TaskDraft,
  TaskDrafts,
  VisualBusiness,
  VisualModel,
  VisualResolution,
} from "./workbench/model/canvas-domain";
import {
  canvasTextDocumentPath,
  canvasTextPatchWithCopyOnWrite,
  normalizeCanvasProjectFilePath,
  shareCanvasTextForDuplicate,
} from "./workbench/model/canvas-text-files";
import type { ImageTask, NativeMediaTask } from "./workbench/model/workbench-model";
import {
  backendStyleId,
  nativeMediaTaskAsImageTask,
  normalizeTaskDrafts,
  sameViewportValue,
} from "./workbench/model/workbench-model";
import { recoverNativeImageOutput } from "./workbench/native-media-recovery";
import type { CanvasPresentationGenerationLaunchRequest } from "./workbench/presentation-generation-launch";
import { createPresentationGenerationTask } from "./workbench/presentation-generation-launch";
import { cloneStoryboardPlan, parseSavedStoryboardPlan } from "./workbench/storyboard-card";
import { useCanvasWorkflowFlowRuns } from "./workbench/useCanvasWorkflowFlowRuns";
import { getVideoFrameSize } from "./workbench/video-frame-size";
import {
  isCardInsideViewportBounds,
  placeCardInViewport,
} from "./workbench/viewport-card-placement";
import {
  resolveDraftVisualModel,
  resolveImageEditVisualModel,
  resolveVisualModelSelection,
  visualModelToNativeMediaModel,
} from "./workbench/visual-model-routing";
import { HTML_PAGE_CARD_SIZE } from "./workbench/visual-node-size";
import {
  buildInPlaceWorkflowFlow,
  serializeCanvasSelectionForDistill,
} from "./workbench/workflow-canvas-sync";
import { buildSpreadWorkflowFlow } from "./workbench/workflow-to-canvas";
import type {
  CanvasBasicNode,
  CanvasBasicNodeKind,
  CanvasEdge,
  CanvasInstance,
  CanvasInteractionMode,
  CanvasLayoutPosition,
  CanvasViewport,
  ContinueGenerateParams,
  FlowCanvasApi,
  ImageConnectedNodeKind,
  ImageConnectedNodeOrigin,
  ImageGroup,
  InstanceKind,
  WorkbenchImage,
  WorkbenchPromptCard,
} from "./workbench/XyFlowCanvas";
import {
  articleNodeId,
  buildBasicCanvasNode,
  buildCardNode,
  buildImageGroupNode,
  buildImageNode,
  createCanvasArtifactNode,
  creativeNodeId,
  evaluationNodeId,
  getImageDisplaySize,
  imageFileUrl,
  layoutGroupMembers,
  productNodeId,
  ReadonlyCanvasSurface,
  TEXT_CARD_DEFAULT_HEIGHT,
  TEXT_CARD_DEFAULT_WIDTH,
  topicNodeId,
  XyFlowCanvas,
} from "./workbench/XyFlowCanvas";

// 团队知识库管理台。整页体量不小且不是主路径，懒加载，别拖慢画布首屏。

type Viewport = CanvasViewport;

/**
 * A direct delivery is materialized by the daemon, so its loader has to use
 * the same deterministic position calculation as `canvas-state.ts`. Otherwise
 * the real card appears in a second, distant slot instead of taking the
 * skeleton over.
 */
function useEffectEvent<TArgs extends unknown[], TResult>(
  handler: (...args: TArgs) => TResult,
): (...args: TArgs) => TResult {
  const handlerRef = React.useRef(handler);
  // 用 layout effect 而非 effect：确保同一次提交内后续读取到的已是新实现。
  React.useLayoutEffect(() => {
    handlerRef.current = handler;
  });
  return React.useCallback((...args: TArgs) => handlerRef.current(...args), []);
}

function cardMeta(
  locale?: string | null,
): Record<InstanceKind, { title: string; eyebrow: string; description: string; accent: string }> {
  const shell = workbenchShell(locale);
  return {
    plan: {
      title: shell.card.plan.title,
      eyebrow: "PLAN",
      description: shell.card.plan.description,
      accent: "plan",
    },
    visual: {
      title: shell.card.visual.title,
      eyebrow: "VISUAL",
      description: shell.card.visual.description,
      accent: "visual",
    },
    video: {
      title: shell.card.video.title,
      eyebrow: "VIDEO",
      description: shell.card.video.description,
      accent: "video",
    },
  };
}

type InstanceStatus =
  | "draft" // 未开始 / 空实例
  | "inProgress" // 进行中
  | "review" // 待审 / 待确认
  | "ready"; // 已完成

type InstanceMetric = { label: string; value: string };
type InstanceState = {
  status: InstanceStatus;
  statusLabel: string;
  progress: number; // 0..1
  updatedAt: string; // 人读时间
  metrics: InstanceMetric[]; // 2 条指标
  contributors?: string[]; // 头像文字
};

function statusMeta(
  locale?: string | null,
): Record<InstanceStatus, { label: string; dot: string; text: string; bg: string }> {
  const shell = workbenchShell(locale);
  return {
    draft: {
      label: shell.status.draft,
      dot: "#b1b7c0",
      text: "#57606a",
      bg: "rgba(87, 96, 106, 0.08)",
    },
    inProgress: {
      label: shell.status.inProgress,
      dot: "#7c7ff2",
      text: "#5457e6",
      bg: "rgba(124, 127, 242, 0.12)",
    },
    review: {
      label: shell.status.review,
      dot: "#a9abf6",
      text: "#5457e6",
      bg: "rgba(124, 127, 242, 0.08)",
    },
    ready: {
      label: shell.status.ready,
      dot: "#7c7ff2",
      text: "#5457e6",
      bg: "rgba(124, 127, 242, 0.14)",
    },
  };
}

// 占位数据源 —— 后面接真实状态只要替换本函数
function getInstanceState(isSending = false, locale?: string | null): InstanceState {
  const shell = workbenchShell(locale);
  if (isSending) {
    return {
      status: "inProgress",
      statusLabel: shell.status.waitingModel,
      progress: 0.08,
      updatedAt: shell.status.intakeSubmitted,
      metrics: [
        { label: shell.status.task, value: "—" },
        { label: shell.status.stage, value: shell.status.processing },
      ],
    };
  }
  return {
    status: "draft",
    statusLabel: shell.status.draft,
    progress: 0,
    updatedAt: shell.status.notStartedYet,
    metrics: [
      { label: shell.status.task, value: "—" },
      { label: shell.status.stage, value: shell.status.pendingSubmit },
    ],
  };
}

function ToolIcon({
  name,
}: {
  name:
    | "pointer"
    | "hand"
    | "minus"
    | "plus"
    | "tidy"
    | "collapse"
    | "expand"
    | "chat"
    | "chevronDown"
    | "chevronUp"
    | "chevronRight"
    | "grid"
    | "edges"
    | "map"
    | "dots"
    | "blank"
    | "shapes"
    | "library"
    | "revert"
    | "close"
    | "check"
    | "folder"
    | "help"
    | "text"
    | "storyboard"
    | "page"
    | "presentation"
    | "image"
    | "video";
}) {
  const p = { size: 16, strokeWidth: 1.75, "aria-hidden": true as const };
  if (name === "pointer") return <IpPointer />;
  if (name === "hand") return <IpHand />;
  if (name === "minus") return <IpMinus />;
  if (name === "plus") return <IpPlus />;
  if (name === "tidy") return <IpTidy />;
  if (name === "chevronDown") return <ChevronDown {...p} />;
  if (name === "chevronRight") return <ChevronRight {...p} />;
  if (name === "chevronUp") return <ChevronUp {...p} />;
  if (name === "grid") return <LayoutGrid {...p} />;
  if (name === "edges") return <Waypoints {...p} />;
  if (name === "map") return <LucideMap {...p} />;
  if (name === "dots") return <Grip {...p} />;
  if (name === "blank") return <Square {...p} />;
  if (name === "shapes") return <Shapes {...p} />;
  if (name === "library") return <BookOpen {...p} />;
  if (name === "revert") return <RotateCcw {...p} />;
  if (name === "close") return <X {...p} />;
  if (name === "check") return <Check {...p} />;
  if (name === "folder") return <Folder {...p} />;
  if (name === "help") return <CircleHelp {...p} />;
  if (name === "text") return <Type {...p} />;
  if (name === "storyboard") return <Film {...p} />;
  if (name === "page") return <PanelsTopLeft {...p} />;
  if (name === "presentation") return <Presentation {...p} />;
  if (name === "image") return <LucideImage {...p} />;
  if (name === "video") return <Video {...p} />;
  if (name === "collapse") return <ChevronLeft {...p} />;
  if (name === "expand") return <ChevronRight {...p} />;
  return <MessageCircle {...p} />;
}

const INITIAL_CANVAS_VIEWPORT: Viewport = { x: 0, y: 0, scale: 1 };

/** Camera saves must not rebuild FlowHome's business nodes and editors. */
function PersistedCanvasSurface(
  props: Omit<React.ComponentProps<typeof XyFlowCanvas>, "viewport" | "onViewportPersist">,
) {
  const [viewport, setViewport] = useCanvasState("workbenchViewport", INITIAL_CANVAS_VIEWPORT);
  const persist = React.useCallback(
    (next: Viewport) => {
      setViewport((current) => (sameViewportValue(current, next) ? current : next));
    },
    [setViewport],
  );
  return <XyFlowCanvas {...props} viewport={viewport} onViewportPersist={persist} />;
}

function ProductionCanvasViewToolbar({
  apiRef,
  background,
  tone,
  onBackgroundChange,
  onToneChange,
  connectionsVisible,
  onConnectionsVisibleChange,
}: {
  apiRef: React.RefObject<FlowCanvasApi | null>;
  background: "dots" | "grid" | "none";
  tone:
    | "default"
    | "warm-gray"
    | "cool-gray"
    | "paper"
    | "sage"
    | "mist-blue"
    | "lavender"
    | "blush"
    | "sand";
  onBackgroundChange: (value: "dots" | "grid" | "none") => void;
  onToneChange: (value: "default" | "warm-gray" | "cool-gray") => void;
  connectionsVisible: boolean;
  onConnectionsVisibleChange: (value: boolean) => void;
}) {
  const [viewport] = useCanvasState("workbenchViewport", INITIAL_CANVAS_VIEWPORT);
  React.useEffect(() => {
    emitLoomCanvasEvent("loom:canvas-view-state", {
      zoom: viewport.scale,
      background,
      tone,
      connectionsVisible,
    });
  }, [viewport.scale, background, tone, connectionsVisible]);
  React.useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-view-action", (detail) => {
      if (!detail?.action) return;
      if (detail.action === "zoom-in") apiRef.current?.zoomIn();
      else if (detail.action === "zoom-out") apiRef.current?.zoomOut();
      else if (detail.action === "fit-view") apiRef.current?.fitView();
      else if (detail.action === "zoom-to" && typeof detail.zoom === "number")
        apiRef.current?.zoomTo(detail.zoom);
      else if (detail.action === "tidy-connections") apiRef.current?.sortByConnections();
      else if (detail.action === "tidy-task-type") apiRef.current?.sortByTaskType();
      else if (detail.action === "revert-layout") apiRef.current?.revertLayout();
      else if (detail.action === "set-background" && detail.background)
        onBackgroundChange(detail.background);
      else if (detail.action === "set-tone" && detail.tone) onToneChange(detail.tone);
      else if (detail.action === "toggle-connections") {
        onConnectionsVisibleChange(
          typeof detail.connectionsVisible === "boolean"
            ? detail.connectionsVisible
            : !connectionsVisible,
        );
      }
    });
  }, [apiRef, connectionsVisible, onBackgroundChange, onConnectionsVisibleChange, onToneChange]);
  // Rendered by host's unified floating HUD capsule; keep this bridge headless to avoid duplicate overlapping toolbars.
  return null;
}

function FlowHome({
  projectPath,
  defaultVisualModel,
  instances,
  setInstances,
  images,
  setImages,
  promptCards,
  setPromptCards,
  basicNodes,
  setBasicNodes,
  imageGroups,
  setImageGroups,
  edges,
  setEdges,
  taskDrafts,
  setTaskDrafts,
  nodeCreationRequest,
  onNodeCreationConsumed,
  artifactLaunchRequest,
  onArtifactLaunchConsumed,
  imageGenerationLaunchRequest,
  onImageGenerationLaunchConsumed,
  presentationGenerationLaunchRequest,
  onPresentationGenerationLaunchConsumed,
  textGenerationResults,
  artifactGenerationResults,
  artifactGenerationProgress,
}: {
  projectPath: string;
  defaultVisualModel: VisualModel;
  instances: CanvasInstance[];
  setInstances: React.Dispatch<React.SetStateAction<CanvasInstance[]>>;
  images: WorkbenchImage[];
  setImages: React.Dispatch<React.SetStateAction<WorkbenchImage[]>>;
  promptCards: WorkbenchPromptCard[];
  setPromptCards: React.Dispatch<React.SetStateAction<WorkbenchPromptCard[]>>;
  basicNodes: CanvasBasicNode[];
  setBasicNodes: React.Dispatch<React.SetStateAction<CanvasBasicNode[]>>;
  imageGroups: ImageGroup[];
  setImageGroups: React.Dispatch<React.SetStateAction<ImageGroup[]>>;
  edges: CanvasEdge[];
  setEdges: React.Dispatch<React.SetStateAction<CanvasEdge[]>>;
  taskDrafts: TaskDrafts;
  setTaskDrafts: React.Dispatch<React.SetStateAction<TaskDrafts>>;
  nodeCreationRequest?: CanvasNodeCreationRequest | null;
  onNodeCreationConsumed?: (nonce: string, nodeId: string) => void;
  artifactLaunchRequest?: CanvasArtifactLaunchRequest | null;
  onArtifactLaunchConsumed?: (nonce: string) => void;
  imageGenerationLaunchRequest?: CanvasImageGenerationLaunchRequest | null;
  onImageGenerationLaunchConsumed?: (nonce: string) => void;
  presentationGenerationLaunchRequest?: CanvasPresentationGenerationLaunchRequest | null;
  onPresentationGenerationLaunchConsumed?: (nonce: string) => void;
  textGenerationResults?: CanvasTextGenerationResult[];
  artifactGenerationResults?: CanvasArtifactGenerationResult[];
  artifactGenerationProgress?: CanvasArtifactGenerationResult[];
}) {
  const uiHost = useCanvasUiHost();
  const canvasLocale = useCanvasLocale();
  const shell = workbenchShell(canvasLocale);
  const x = workbenchShellExtra(canvasLocale);
  const addNodeChrome = canvasAddNodeChrome(canvasLocale);
  const history = useCanvasHistory();
  const flushCanvas = useCanvasFlush();
  const submitMedia = useCanvasMediaSubmission();
  const getCanvasSnapshot = useCanvasSnapshot();
  const [organizationGroups, setOrganizationGroups] = useCanvasState<OrganizationGroup[]>(
    "workbenchOrganizationGroups",
    [],
  );
  const [canvasForms, setCanvasForms] = useCanvasState<CanvasFormCardNode[]>(
    "workbenchCanvasForms",
    [],
  );
  const canvasFormsRef = React.useRef(canvasForms);
  canvasFormsRef.current = Array.isArray(canvasForms) ? canvasForms : [];
  const [workflowFlows, setWorkflowFlows] = useCanvasState<CanvasWorkflowFlowInstance[]>(
    "workbenchWorkflowFlows",
    [],
  );
  const workflowFlowsRef = React.useRef(workflowFlows);
  workflowFlowsRef.current = Array.isArray(workflowFlows) ? workflowFlows : [];
  const claimedChatRunIdsRef = React.useRef<Set<string>>(new Set());
  for (const flow of workflowFlowsRef.current) {
    if (flow.lastRunId) claimedChatRunIdsRef.current.add(flow.lastRunId);
  }
  const attachActiveChatRunRef = React.useRef<
    ((run: CanvasWorkflowActiveChatRun) => void | Promise<void>) | null
  >(null);
  const attachChatRunChainRef = React.useRef<Promise<void>>(Promise.resolve());
  const workflowBridge = useCanvasWorkflowBridge();
  const workflowFlowRuns = useCanvasWorkflowFlowRuns({
    bridge: workflowBridge,
    flows: workflowFlowsRef.current,
    setFlows: setWorkflowFlows,
    canvasForms: canvasFormsRef.current,
    setCanvasForms,
    basicNodes,
    setBasicNodes,
    images,
    setImages,
    edges,
    setEdges,
    runInHistory: (fn) => history.run(fn),
    claimedChatRunIdsRef,
    onAttachActiveChatRun: (run) => {
      attachChatRunChainRef.current = attachChatRunChainRef.current
        .catch(() => undefined)
        .then(() => attachActiveChatRunRef.current?.(run));
    },
  });
  const renderPopover = requireCanvasPopoverRenderer(uiHost);
  const [sendingId, setSendingId] = React.useState("");
  const imageSubmissionLocksRef = React.useRef(new Set<string>());
  const [feedback, setFeedback] = React.useState<Record<string, string>>({});
  const consumedImageLaunchNonceRef = React.useRef<string | null>(null);
  const consumedPresentationLaunchNonceRef = React.useRef<string | null>(null);
  const consumedNodeCreationNonceRef = React.useRef<string | null>(null);
  /**
   * 对话区是否展开。
   * 用 useCanvasState 持久化：折叠状态属于用户的工作布局偏好，
   * 刷新页面后被重置回展开会很烦人。
   */
  const consumedArtifactLaunchNonceRef = React.useRef<string | null>(null);
  // Server-delivered images persist portable paths; resolve URLs in this workspace.
  React.useEffect(() => {
    if (!images.some((image) => image.path && !image.src)) return;
    setImages((current) =>
      current.map((image) =>
        image.path && !image.src ? { ...image, src: imageFileUrl(image.path) } : image,
      ),
    );
  }, [images, setImages]);

  // Upgrade persisted HTML placeholders using authoritative file semantics.
  // Keep ids, geometry and edges; never recreate a deleted node or replay AI.
  const legacyArtifactKey = basicNodes
    .filter((node) => node.kind === "artifact" && node.artifact?.renderer === "html")
    .map((node) => node.id)
    .sort()
    .join("|");
  React.useEffect(() => {
    if (!legacyArtifactKey) return;
    const controller = new AbortController();
    void (async () => {
      const response = await projectFetch("/files", { signal: controller.signal });
      if (!response.ok) return;
      const payload = (await response.json()) as { files?: ProjectFile[] };
      if (controller.signal.aborted) return;
      const files = new Map((payload.files ?? []).map((file) => [file.path || file.name, file]));
      setBasicNodes((nodes) =>
        nodes.map((node) => {
          if (
            node.kind !== "artifact" ||
            node.artifact?.renderer !== "html" ||
            node.artifact.resource.kind !== "project-file"
          )
            return node;
          const file = files.get(node.artifact.resource.path);
          if (!file) return node;
          const fresh = projectFileArtifactDescriptor(getCanvasHostContext().projectId, {
            ...file,
            projectId: getCanvasHostContext().projectId,
            artifactKind: file.artifactManifest?.kind ?? file.artifactKind,
          });
          const artifact = { ...node.artifact, preview: fresh.preview };
          return { ...node, artifact, ...canvasArtifactProjection(artifact) };
        }),
      );
    })().catch((error) => {
      if (!controller.signal.aborted)
        console.warn("Unable to reconcile legacy canvas artifacts", error);
    });
    return () => controller.abort();
  }, [legacyArtifactKey, setBasicNodes]);

  React.useEffect(() => {
    if (!textGenerationResults?.length) return;
    setBasicNodes((nodes) => applyCanvasTextGenerationResults(nodes, textGenerationResults));
  }, [setBasicNodes, textGenerationResults]);
  React.useEffect(() => {
    if (!artifactGenerationResults?.length) return;
    const results = new Map(
      artifactGenerationResults.map((result) => [result.binding.requestId, result]),
    );
    setBasicNodes((nodes) =>
      nodes.map((node) => {
        const result =
          node.kind === "page" && node.generation
            ? results.get(node.generation.requestId)
            : undefined;
        if (
          !result ||
          result.binding.nodeId !== node.id ||
          (node.generation?.status === result.status &&
            node.generation?.appliedRequestId === result.binding.requestId)
        )
          return node;
        const patch = {
          ...node,
          ...(result.status === "succeeded" && result.outputPath
            ? { projectFilePath: result.outputPath }
            : {}),
          generation: {
            ...node.generation,
            requestId: result.binding.requestId,
            status: result.status,
            ...(result.status === "succeeded" && result.outputPath
              ? { previewPath: result.outputPath, appliedRequestId: result.binding.requestId }
              : {}),
            ...(result.detail ? { detail: result.detail } : {}),
            ...(result.error ? { error: result.error } : {}),
          },
        };
        return patch;
      }),
    );
  }, [artifactGenerationResults, setBasicNodes]);
  const [imageEditorSaving, setImageEditorSaving] = React.useState(false);
  const [canvasTool, setCanvasTool] = React.useState<CanvasInteractionMode>("pointer");
  React.useEffect(() => {
    emitLoomCanvasEvent("loom:canvas-tool-state", { tool: canvasTool });
  }, [canvasTool]);
  React.useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-tool-action", (detail) => {
      if (!detail?.action) return;
      if (detail.action === "set-tool" && (detail.tool === "pointer" || detail.tool === "hand")) {
        setCanvasTool(detail.tool);
      } else if (detail.action === "add-node" && detail.kind) {
        addNodeFromCatalog(detail.kind as CanvasNodeCreationKind);
      } else if (detail.action === "add-linked-file-node" && detail.kind && detail.filePath) {
        const targetKind = detail.kind as CanvasNodeCreationKind;
        const targetPath = detail.filePath;
        const targetTitle = detail.title;
        const targetText = detail.initialText;
        // Skip if a card on this canvas already points to the same file
        if (basicNodesRef.current.some((node) => node.projectFilePath === targetPath)) return;
        const basicKind: CanvasBasicNodeKind =
          targetKind === "presentation"
            ? "page"
            : targetKind === "sketch"
              ? "sketch"
              : targetKind === "page"
                ? "page"
                : targetKind === "clip"
                  ? "clip"
                  : "text";
        const artifactFormat: "html" | "presentation" | undefined =
          targetKind === "presentation"
            ? "presentation"
            : targetKind === "page"
              ? "html"
              : undefined;
        const nodeId = addBasicNode(basicKind, artifactFormat);
        if (nodeId) {
          const patchNode = (node: CanvasBasicNode): CanvasBasicNode =>
            node.id === nodeId
              ? {
                  ...node,
                  ...(targetTitle ? { title: targetTitle } : {}),
                  projectFilePath: targetPath,
                  ...(basicKind === "sketch" ? { sketchPending: false } : {}),
                  ...(basicKind === "text" && targetText !== undefined ? { text: targetText } : {}),
                }
              : node;
          setBasicNodes((current) => (Array.isArray(current) ? current : []).map(patchNode));
          basicNodesRef.current = basicNodesRef.current.map(patchNode);
        }
      }
    });
  }, []);
  // Listen to inline chat retry events for failed canvas image cards.
  const retryImageRef = React.useRef<((id: string) => Promise<void>) | null>(null);
  retryImageRef.current = retryImage;
  React.useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-retry-card", (detail) => {
      const cardId = detail?.cardId;
      if (!cardId) return;
      const targetImage = imagesRef.current.find((item) => item.id === cardId);
      const canNativeRetry = Boolean(
        targetImage &&
          ((targetImage.assetKind === "cutout" && targetImage.cutoutSourceImageId) ||
            (targetImage.taskId &&
              targetImage.slotId &&
              (targetImage.status === "failed" || targetImage.error))),
      );
      if (!canNativeRetry) return;
      if (detail) detail.handled = true;
      void retryImageRef.current?.(cardId);
    });
  }, []);
  // Listen to browser node promotion and browser capture/extract spawn events.
  React.useEffect(() => {
    const onCreateBrowserNode = (event: Event) => {
      const detail = (
        event as CustomEvent<{ url?: string; title?: string; mode?: "desktop" | "mobile" }>
      ).detail;
      const nodeId = addBasicNode("browser");
      if (!nodeId) return;
      const patchNode = (node: CanvasBasicNode): CanvasBasicNode =>
        node.id === nodeId
          ? {
              ...node,
              ...(detail?.title
                ? { title: detail.title.slice(0, 48), browserTitle: detail.title }
                : {}),
              ...(detail?.url ? { browserUrl: detail.url } : {}),
              ...(detail?.mode ? { browserMode: detail.mode } : {}),
            }
          : node;
      setBasicNodes((current) => (Array.isArray(current) ? current : []).map(patchNode));
      basicNodesRef.current = basicNodesRef.current.map(patchNode);
      flowApiRef.current?.activateNode(nodeId);
      if (typeof detail.x !== "number" || typeof detail.y !== "number") {
        requestAnimationFrame(() => {
          flowApiRef.current?.focusNode(nodeId);
        });
      }
    };

    const onBrowserSpawnImage = (event: Event) => {
      const detail = (
        event as CustomEvent<{ sourceNodeId?: string; path?: string; title?: string }>
      ).detail;
      const relPath = detail?.path?.trim();
      if (!relPath) return;
      const source = detail?.sourceNodeId
        ? basicNodesRef.current.find((n) => n.id === detail.sourceNodeId)
        : undefined;
      const targetX = source ? source.x + (source.width || BROWSER_CARD_DEFAULT_WIDTH) + 88 : 260;
      const targetY = source ? source.y : 180;
      const src = imageFileUrl(relPath);
      void probeImageSize(src).then((size) => {
        const display = getImageDisplaySize(size.width, size.height);
        const scene = buildChildPlacementScene();
        const parentAnchor = source
          ? (resolveVisibleParentAnchor(scene, source.id) ?? {
              x: source.x,
              y: source.y,
              width: source.width || BROWSER_CARD_DEFAULT_WIDTH,
              height: source.height || 460,
            })
          : null;
        const placed = parentAnchor
          ? placeChildCardBesideParent({
              parent: parentAnchor,
              size: display,
              obstacles: collectVisibleCanvasObstacles(scene),
            })
          : (currentViewportPlacement(display.width, display.height) ??
            placeWithoutOverlap(targetX, targetY));
        const image: WorkbenchImage = {
          id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          src,
          path: relPath,
          name:
            detail?.title?.trim() ||
            relPath.split("/").at(-1) ||
            (getCanvasActiveLocale() === "en" ? "Webpage image" : "网页图片"),
          x: placed.x,
          y: placed.y,
          naturalWidth: size.width,
          naturalHeight: size.height,
        };
        history.run(() => {
          setImages((current) => [...(Array.isArray(current) ? current : []), image]);
          if (source) {
            setEdges((current) => [
              ...(Array.isArray(current) ? current : []),
              {
                id: `edge-${source.id}-${image.id}`,
                source: source.id,
                target: image.id,
                data: { edgeKind: "provenance", skipSourceContext: true },
              },
            ]);
          }
        });
        flowApiRef.current?.activateNode(image.id);
      });
    };

    const onBrowserSpawnText = (event: Event) => {
      const detail = (
        event as CustomEvent<{ sourceNodeId?: string; title?: string; text?: string }>
      ).detail;
      if (!detail?.text?.trim()) return;
      const source = detail?.sourceNodeId
        ? basicNodesRef.current.find((n) => n.id === detail.sourceNodeId)
        : undefined;
      const targetPos = (() => {
        if (!source) return undefined;
        const scene = buildChildPlacementScene();
        const parentAnchor = resolveVisibleParentAnchor(scene, source.id) ?? {
          x: source.x,
          y: source.y,
          width: source.width || BROWSER_CARD_DEFAULT_WIDTH,
          height: source.height || 460,
        };
        return placeChildCardBesideParent({
          parent: parentAnchor,
          size: resolveCanvasCardDefaultSize("text"),
          obstacles: collectVisibleCanvasObstacles(scene),
        });
      })();
      const nodeId = addBasicNode("text", undefined, targetPos, targetPos ? "none" : "forward");
      if (!nodeId) return;
      const patchNode = (node: CanvasBasicNode): CanvasBasicNode =>
        node.id === nodeId
          ? {
              ...node,
              title:
                detail.title?.trim() ||
                (getCanvasActiveLocale() === "en" ? "Webpage summary" : "网页摘要"),
              text: detail.text!,
            }
          : node;
      setBasicNodes((current) => (Array.isArray(current) ? current : []).map(patchNode));
      basicNodesRef.current = basicNodesRef.current.map(patchNode);
      if (source) {
        setEdges((current) => [
          ...(Array.isArray(current) ? current : []),
          {
            id: `edge-${source.id}-${nodeId}`,
            source: source.id,
            target: nodeId,
            data: { edgeKind: "provenance", skipSourceContext: true },
          },
        ]);
      }
      flowApiRef.current?.activateNode(nodeId);
      if (typeof detail.x !== "number" || typeof detail.y !== "number") {
        requestAnimationFrame(() => {
          flowApiRef.current?.focusNode(nodeId);
        });
      }
    };

    const onBrowserSpawnDesignSystem = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          sourceNodeId?: string;
          designSystemId: string;
          title?: string;
          markdown?: string;
          snapshot?: DesignSystemCardSnapshot;
          x?: number;
          y?: number;
        }>
      ).detail;
      if (!detail?.designSystemId) return;

      // Reuse existing card if this exact design system is already spawned on the canvas
      const existing = basicNodesRef.current.find(
        (n) => n.kind === "design-system" && n.designSystemId === detail.designSystemId,
      );
      if (existing) {
        const needsResize =
          (existing.width || 0) < DESIGN_SYSTEM_CARD_DEFAULT_WIDTH ||
          (existing.height || 0) < DESIGN_SYSTEM_CARD_DEFAULT_HEIGHT;
        if (needsResize || (detail.markdown && detail.markdown !== existing.text)) {
          const patchExisting = (node: CanvasBasicNode): CanvasBasicNode =>
            node.id === existing.id
              ? {
                  ...node,
                  ...(needsResize
                    ? {
                        width: Math.max(existing.width || 0, DESIGN_SYSTEM_CARD_DEFAULT_WIDTH),
                        height: Math.max(existing.height || 0, DESIGN_SYSTEM_CARD_DEFAULT_HEIGHT),
                      }
                    : {}),
                  ...(detail.markdown ? { text: detail.markdown } : {}),
                  ...(detail.snapshot ? { designSystemSnapshot: detail.snapshot } : {}),
                }
              : node;
          setBasicNodes((current) => (Array.isArray(current) ? current : []).map(patchExisting));
          basicNodesRef.current = basicNodesRef.current.map(patchExisting);
        }
        flowApiRef.current?.activateNode(existing.id);
        return;
      }

      const source = detail.sourceNodeId
        ? basicNodesRef.current.find((n) => n.id === detail.sourceNodeId)
        : undefined;
      const targetPos = (() => {
        if (
          typeof detail.x === "number" &&
          Number.isFinite(detail.x) &&
          typeof detail.y === "number" &&
          Number.isFinite(detail.y)
        ) {
          return {
            x: Math.round(detail.x - DESIGN_SYSTEM_CARD_DEFAULT_WIDTH / 2),
            y: Math.round(detail.y - DESIGN_SYSTEM_CARD_DEFAULT_HEIGHT / 2),
          };
        }
        return computeDesignSystemShelfPlacement(
          {
            basicNodes: basicNodesRef.current,
            images: imagesRef.current,
            instances: instancesRef.current,
            organizationGroups: organizationGroupsRef.current,
            imageGroups: imageGroupsRef.current,
            edges: edgesRef.current,
          },
          resolveCanvasCardDefaultSize("design-system"),
          source ? { targetNodeIds: [source.id] } : undefined,
        );
      })();
      const nodeId = addBasicNode("design-system", undefined, targetPos, "none");
      if (!nodeId) return;
      const patchNode = (node: CanvasBasicNode): CanvasBasicNode =>
        node.id === nodeId
          ? {
              ...node,
              title:
                detail.title?.trim() ||
                detail.snapshot?.name ||
                (getCanvasActiveLocale() === "en" ? "Design System" : "设计规范"),
              text: detail.markdown || "",
              designSystemId: detail.designSystemId,
              ...(detail.snapshot ? { designSystemSnapshot: detail.snapshot } : {}),
            }
          : node;
      setBasicNodes((current) => (Array.isArray(current) ? current : []).map(patchNode));
      basicNodesRef.current = basicNodesRef.current.map(patchNode);
      if (source) {
        setEdges((current) => [
          ...(Array.isArray(current) ? current : []),
          {
            id: `edge-${source.id}-${nodeId}`,
            source: source.id,
            target: nodeId,
            data: { edgeKind: "provenance", skipSourceContext: true },
          },
        ]);
      }
      flowApiRef.current?.activateNode(nodeId);
      if (typeof detail.x !== "number" || typeof detail.y !== "number") {
        requestAnimationFrame(() => {
          flowApiRef.current?.focusNode(nodeId);
        });
      }
    };

    const onFocusDesignSystemCard = (event: Event) => {
      const detail = (event as CustomEvent<{ designSystemId?: string; sourceNodeId?: string }>)
        .detail;
      const targetId = detail?.designSystemId;
      if (!targetId) return;
      const focusNow = () => {
        const match = basicNodesRef.current.find(
          (n) => n.kind === "design-system" && n.designSystemId === targetId,
        );
        if (!match) return false;
        flowApiRef.current?.activateNode(match.id);
        flowApiRef.current?.focusNode(match.id);
        return true;
      };
      if (!focusNow()) {
        window.setTimeout(focusNow, 120);
      } else {
        window.requestAnimationFrame(() => {
          const match = basicNodesRef.current.find(
            (n) => n.kind === "design-system" && n.designSystemId === targetId,
          );
          if (match) flowApiRef.current?.focusNode(match.id);
        });
      }
    };

    const offCreateBrowser = onLoomCanvasEvent("loom:create-browser-node", (_detail, event) =>
      onCreateBrowserNode(event),
    );
    const offSpawnImage = onLoomCanvasEvent("loom:browser-spawn-image", (_detail, event) =>
      onBrowserSpawnImage(event),
    );
    const offSpawnText = onLoomCanvasEvent("loom:browser-spawn-text", (_detail, event) =>
      onBrowserSpawnText(event),
    );
    const offSpawnDesignSystem = onLoomCanvasEvent(
      "loom:browser-spawn-design-system",
      (_detail, event) => onBrowserSpawnDesignSystem(event),
    );
    const offFocusDesignSystem = onLoomCanvasEvent(
      "loom:focus-design-system-card",
      (_detail, event) => onFocusDesignSystemCard(event),
    );
    return () => {
      offCreateBrowser();
      offSpawnImage();
      offSpawnText();
      offSpawnDesignSystem();
      offFocusDesignSystem();
    };
  }, []);
  // Sync document detail-editor saves back onto any linked text card on the canvas in real time.
  React.useEffect(() => {
    return onLoomCanvasEvent("loom:document-saved", (detail) => {
      if (detail?.origin === "card") return;
      const savedPath = normalizeCanvasProjectFilePath(detail?.path);
      if (!savedPath || typeof detail?.markdown !== "string") return;
      const markdown = detail.markdown;
      const leadingH1 = extractLeadingMarkdownHeading(markdown, 1);
      let changed = false;
      const updateNode = (node: CanvasBasicNode): CanvasBasicNode => {
        if (node.kind !== "text") return node;
        if (canvasTextDocumentPath(node) !== savedPath) return node;
        if ((node.text || "") === markdown && (!leadingH1 || node.title === leadingH1)) return node;
        changed = true;
        return {
          ...node,
          text: markdown,
          ...(leadingH1 ? { title: leadingH1 } : {}),
        };
      };
      const next = basicNodesRef.current.map(updateNode);
      if (!changed) return;
      basicNodesRef.current = next;
      setBasicNodes((current) => (Array.isArray(current) ? current : []).map(updateNode));
    });
  }, [setBasicNodes]);
  // 这些是视图偏好，不碰画布业务数据；刷新后仍保留用户上次的观看方式。
  const [canvasEdgesVisible, setCanvasEdgesVisible] = useCanvasState<boolean>(
    "workbenchCanvasEdgesVisible",
    true,
  );
  const [canvasBackground, setCanvasBackground] = useCanvasState<"dots" | "grid" | "none">(
    "workbenchCanvasBackground",
    "dots",
  );
  const [canvasTone, setCanvasTone] = useCanvasState<
    | "default"
    | "warm-gray"
    | "cool-gray"
    | "paper"
    | "sage"
    | "mist-blue"
    | "lavender"
    | "blush"
    | "sand"
  >("workbenchCanvasTone", "default");
  const [canvasPriorLayout, setCanvasPriorLayout] = React.useState<CanvasLayoutPosition[] | null>(
    null,
  );
  // 按住空格临时切到抓手拖动画布，松开恢复当前工具（默认指针）
  const [spacePanning, setSpacePanning] = React.useState(false);
  const spacePanningRef = React.useRef(false);
  const canvasHoveredRef = React.useRef(false);
  const effectiveTool: CanvasInteractionMode = spacePanning ? "hand" : canvasTool;
  // 工作流上拉菜单
  const [workflowMenuOpen, setWorkflowMenuOpen] = React.useState(false);
  const [workflowPickerOpen, setWorkflowPickerOpen] = React.useState(false);

  const [toolModeMenuOpen, setToolModeMenuOpen] = React.useState(false);
  const [projectAssetsOpen, setProjectAssetsOpen] = React.useState(false);

  React.useEffect(() => {
    return onLoomCanvasEvent("loom:project-assets-state", (detail) => {
      setProjectAssetsOpen(Boolean(detail?.open));
    });
  }, []);

  // Transient image action feedback now routes exclusively through notifyCanvasToast (global toast).
  const instancesRef = React.useRef(instances);
  const basicNodesRef = React.useRef(basicNodes);
  const imagesRef = React.useRef(images);
  const promptCardsRef = React.useRef(promptCards);
  const imageGroupsRef = React.useRef(imageGroups);
  const edgesRef = React.useRef(edges);
  const canvasHostRef = React.useRef<HTMLElement | null>(null);
  const flowApiRef = React.useRef<FlowCanvasApi | null>(null);
  React.useEffect(
    () =>
      registerCanvasObjects(getCanvasHostContext().projectId, {
        preview: (nodeId) => {
          const node = basicNodes.find((value) => value.id === nodeId);
          if (!node) return null;
          return {
            label: node.title || "",
            text: (node.text || "").slice(0, 600),
            path: node.kind === "page" ? node.projectFilePath : undefined,
            format: node.artifactFormat,
            revision: node.generation?.requestId,
            shots: node.storyboard?.shots.slice(0, 3).map((shot) => shot.description.slice(0, 100)),
          };
        },
        fail: (nodeId, requestId, error) =>
          setBasicNodes((nodes) =>
            nodes.map((node) =>
              node.id === nodeId && node.generation?.requestId === requestId
                ? { ...node, generation: { ...node.generation, status: "failed", error } }
                : node,
            ),
          ),
        read: (nodeId) => {
          const node = basicNodes.find((value) => value.id === nodeId);
          return node && (node.kind === "text" || node.kind === "page")
            ? canvasObjectReference(getCanvasHostContext().projectId, node, "reference")
            : null;
        },
        focus: (nodeId) => {
          if (!basicNodes.some((node) => node.id === nodeId) || !flowApiRef.current) return false;
          flowApiRef.current.activateNode(nodeId);
          flowApiRef.current.focusNode(nodeId);
          return true;
        },
        prepare: async (reference, requestId) => {
          const node = basicNodes.find((value) => value.id === reference.nodeId);
          if (
            !node ||
            node.kind !== reference.kind ||
            (node.text || "") !== reference.text ||
            node.projectFilePath !== reference.path
          )
            throw new Error(shell.errors.targetChanged);
          if (node.generation?.status === "running") throw new Error(shell.errors.targetBusy);
          setBasicNodes((nodes) =>
            nodes.map((value) =>
              value.id === node.id
                ? {
                    ...value,
                    generation: {
                      requestId,
                      status: "running",
                      ...(node.kind === "text" ? { baseText: reference.text } : {}),
                    },
                  }
                : value,
            ),
          );
          await flushCanvas();
        },
      }),
    [basicNodes, setBasicNodes, flushCanvas],
  );
  const SOURCE_GHOST_W = 248;
  const creativePositionsRef = React.useRef<Record<string, { x: number; y: number }>>({});
  const topicPositionsRef = React.useRef<Record<string, { x: number; y: number }>>({});
  const productPositionsRef = React.useRef<Record<string, { x: number; y: number }>>({});
  const articlePositionsRef = React.useRef<Record<string, { x: number; y: number }>>({});
  const evaluationPositionsRef = React.useRef<Record<string, { x: number; y: number }>>({});
  // Legacy per-image toast timers removed; global toast owns dismissal.
  const finalizingImageTasksRef = React.useRef(new Set<string>());
  // 终态任务在 state 移除落盘前可能被下一次轮询再次看到。仅靠 finalizing 锁只能防并发，
  // 防不住前一次已经结束、下一拍又覆写同一成图 URL，后者正是卡片闪烁的来源。
  const finalizedImageTasksRef = React.useRef(new Set<string>());
  const safeTaskDrafts = normalizeTaskDrafts(taskDrafts);
  const safeTaskDraftsRef = React.useRef(safeTaskDrafts);
  safeTaskDraftsRef.current = safeTaskDrafts;
  const organizationGroupsRef = React.useRef(organizationGroups);
  organizationGroupsRef.current = organizationGroups;

  function buildChildPlacementScene(imagesOverride?: WorkbenchImage[]): CanvasChildPlacementScene {
    return {
      instances: instancesRef.current,
      images: imagesOverride ?? imagesRef.current,
      basicNodes: basicNodesRef.current,
      organizationGroups: organizationGroupsRef.current,
      imageGroups: imageGroupsRef.current,
      drafts: safeTaskDraftsRef.current,
      videoSize: getVideoFrameSize(),
      measuredSizes: flowApiRef.current?.getMeasuredSizes?.(),
    };
  }

  instancesRef.current = instances;
  basicNodesRef.current = Array.isArray(basicNodes) ? basicNodes : [];
  imagesRef.current = Array.isArray(images) ? images : [];
  promptCardsRef.current = Array.isArray(promptCards) ? promptCards : [];
  imageGroupsRef.current = Array.isArray(imageGroups) ? imageGroups : [];
  edgesRef.current = Array.isArray(edges) ? edges : [];

  // A canvas edge is also a data dependency: every project-backed output on
  // the source side becomes an input attachment on the target side. Deriving
  // this from the persisted edge list keeps click-to-create, manual connect,
  // reconnect and disconnect on one path instead of copying files ad hoc.
  const linkedInputsSignatureRef = React.useRef("");
  React.useEffect(() => {
    const safeEdges = Array.isArray(edges) ? edges : [];
    if (safeEdges.length === 0) {
      const hasStaleBasicLinks = basicNodesRef.current.some(
        (node) => (node.linkedAttachments?.length ?? 0) > 0,
      );
      const hasStaleDraftLinks =
        !hasStaleBasicLinks &&
        Object.values(safeTaskDrafts).some((draft) =>
          draft.attachments.some((attachment) => Boolean(attachment.sourceNodeId)),
        );
      if (!hasStaleBasicLinks && !hasStaleDraftLinks) {
        linkedInputsSignatureRef.current = "empty";
        return;
      }
    }
    const orderByTarget = new Map<string, readonly string[]>();
    for (const node of basicNodesRef.current) {
      if (node.linkedAttachmentOrder?.length)
        orderByTarget.set(node.id, node.linkedAttachmentOrder);
    }
    for (const [id, draft] of Object.entries(safeTaskDrafts)) {
      if (draft.attachmentOrder?.length) orderByTarget.set(id, draft.attachmentOrder);
    }
    const linkedByTarget = linkedAttachmentsByTarget({
      edges: safeEdges,
      basicNodes: basicNodesRef.current,
      images: imagesRef.current,
      groups: organizationGroups,
      orderByTarget,
    });
    const signature = JSON.stringify([
      [...linkedByTarget],
      [...orderByTarget],
      instancesRef.current.filter((item) => item.kind === "visual").map((item) => item.id),
      basicNodesRef.current.map((item) => [item.id, item.linkedAttachments]),
    ]);
    if (linkedInputsSignatureRef.current === signature) return;
    linkedInputsSignatureRef.current = signature;

    setTaskDrafts((current) => {
      const drafts = normalizeTaskDrafts(current);
      const visualIds = new Set(
        instancesRef.current.filter((item) => item.kind === "visual").map((item) => item.id),
      );
      const targets = new Set([
        ...visualIds,
        ...Object.entries(drafts)
          .filter(([, draft]) =>
            draft.attachments.some((attachment) => Boolean(attachment.sourceNodeId)),
          )
          .map(([id]) => id),
      ]);
      let changed = false;
      const next = { ...drafts };
      for (const targetId of targets) {
        const draft = drafts[targetId] || { text: "", attachments: [] };
        const linked = linkedByTarget.get(targetId) || [];
        const normalizePath = (value: string) =>
          value.trim().replace(/\\/g, "/").replace(/^\/+/, "");
        const linkedPaths = new Set(linked.map((attachment) => normalizePath(attachment.path)));
        const manual = draft.attachments.filter(
          (attachment) =>
            !attachment.sourceNodeId && !linkedPaths.has(normalizePath(attachment.path)),
        );
        const attachments: TaskAttachment[] = applyAttachmentOrder(
          [...manual, ...linked],
          draft.attachmentOrder,
        );
        if (JSON.stringify(attachments) === JSON.stringify(draft.attachments)) continue;
        next[targetId] = { ...draft, attachments };
        changed = true;
      }
      return changed ? next : current;
    });

    setBasicNodes((current) => {
      let changed = false;
      const next = current.map((node) => {
        const linked = linkedByTarget.get(node.id) || [];
        if (sameLinkedAttachments(node.linkedAttachments, linked)) return node;
        changed = true;
        return { ...node, linkedAttachments: linked };
      });
      return changed ? next : current;
    });
  }, [
    basicNodes,
    edges,
    images,
    instances,
    organizationGroups,
    safeTaskDrafts,
    setBasicNodes,
    setTaskDrafts,
  ]);

  // 内嵌首图属于视觉母卡本身：它不再是独立画布节点，也不应保留一条指向
  // 不存在节点的历史连线。图片状态变化后统一清掉，兼容任务轮询与旧数据。
  React.useEffect(() => {
    const embeddedIds = new Set(
      (Array.isArray(images) ? images : [])
        .filter((image) => image.embeddedInSource)
        .map((image) => image.id),
    );
    if (!embeddedIds.size) return;
    setEdges((current) => {
      const source = Array.isArray(current) ? current : [];
      const next = source.filter(
        (edge) => !embeddedIds.has(edge.source) && !embeddedIds.has(edge.target),
      );
      return next.length === source.length ? source : next;
    });
  }, [images, setEdges]);

  const imageLineage = React.useMemo(
    () =>
      deriveImageLineage({
        images: Array.isArray(images) ? images : [],
        instanceIds: instances.map((instance) => instance.id),
        groupIds: (Array.isArray(imageGroups) ? imageGroups : []).map((group) => group.id),
      }),
    [imageGroups, images, instances],
  );

  // 图片节点只保存父子关系，边统一由关系派生。这样任务轮询、刷新恢复与旧数据
  // 迁移都走同一条路径，不再由各个生图入口各写一份、再被清理器互相覆盖。
  React.useEffect(() => {
    setEdges((current) =>
      reconcileImageLineageEdges(
        Array.isArray(current) ? current : [],
        imageLineage.edges,
        imageLineage.managedTargetIds,
      ),
    );
  }, [edges, imageLineage, setEdges]);

  // 兼容已经落盘的旧画布：首代生成图过去被存成独立节点，但它本质上就是
  // 视觉母卡的结果。载入时只迁移每张母卡的一张首图，后续衍生图仍保留为节点。
  React.useEffect(() => {
    const source = Array.isArray(images) ? images : [];
    const normalized = embedLegacyPrimaryImages(
      source,
      instances.filter((item) => item.kind === "visual").map((item) => item.id),
    );
    if (normalized !== source) setImages(normalized);
  }, [images, instances, setImages]);

  // 自愈残余 cutoutTaskId：若对应的抠图衍生卡已经完成、失败或被删除，立即解除源图按钮锁死。
  React.useEffect(() => {
    const source = Array.isArray(images) ? images : [];
    const cleaned = pruneOrphanedCutoutTaskIds(source);
    if (cleaned !== source) setImages(cleaned);
  }, [images, setImages]);

  React.useEffect(() => {
    const groups = Array.isArray(imageGroups) ? imageGroups : [];
    const sourceImages = Array.isArray(images) ? images : [];
    if (!groups.length) return;

    const placements = new Map<string, { x: number; y: number }>();
    let groupsChanged = false;
    const normalizedGroups = groups.map((group) => {
      if (group.layoutMode === "free") return group;
      const members = group.memberIds
        .map((id) => sourceImages.find((image) => image.id === id))
        .filter((image): image is WorkbenchImage => Boolean(image));
      if (members.length < 2) return group;

      const layout = layoutGroupMembers(members);
      layout.placements.forEach((item) => placements.set(item.id, { x: item.x, y: item.y }));
      if (group.width === layout.width && group.height === layout.height) return group;
      groupsChanged = true;
      return { ...group, width: layout.width, height: layout.height };
    });

    let imagesChanged = false;
    const normalizedImages = sourceImages.map((image) => {
      const placement = placements.get(image.id);
      if (!placement || (image.x === placement.x && image.y === placement.y)) return image;
      imagesChanged = true;
      return { ...image, ...placement };
    });

    if (groupsChanged) setImageGroups(normalizedGroups);
    if (imagesChanged) setImages(normalizedImages);
  }, [imageGroups, images, setImageGroups, setImages]);

  // 空格按住临时切抓手，V / H 切换指针与抓手；输入焦点内（如左侧聊天框、卡片编辑器）绝不拦截
  React.useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      return Boolean(
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"], .clip-canvas-node',
        ),
      );
    };

    const isOverlayTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      return Boolean(
        target.closest(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-testid="user-settings"], .composer-editor-surface, .rk-chat-composer',
        ),
      );
    };

    const canHandleCanvasShortcut = (target: EventTarget | null) => {
      if (
        target instanceof HTMLElement &&
        target.closest(".rk-loom-detail-pane, .loom-doc-editor-root")
      ) {
        return false;
      }
      if (
        isEditableTarget(target) ||
        isEditableTarget(document.activeElement) ||
        isOverlayTarget(target)
      ) {
        return false;
      }
      const host = document.querySelector<HTMLElement>(".xy-flow-host");
      if (!isCanvasElementVisible(host)) return false;
      if (target instanceof HTMLElement && target.closest(".xy-flow-host")) {
        return true;
      }
      if (
        target instanceof HTMLElement &&
        target !== document.body &&
        target.closest('button, a, [role="tab"], [role="menuitem"], .loom-agent-dock-root')
      ) {
        return false;
      }
      return (
        canvasHoveredRef.current || target === document.body || target === document.documentElement
      );
    };

    const setSpaceActive = (active: boolean) => {
      if (spacePanningRef.current === active) return;
      spacePanningRef.current = active;
      setSpacePanning(active);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.code === "Space") {
        if (!canHandleCanvasShortcut(event.target)) return;
        event.preventDefault();
        if (!event.repeat) setSpaceActive(true);
        return;
      }
      if (event.shiftKey || event.repeat || !canHandleCanvasShortcut(event.target)) return;
      if (event.code === "KeyV") {
        event.preventDefault();
        setCanvasTool("pointer");
      } else if (event.code === "KeyH") {
        event.preventDefault();
        setCanvasTool("hand");
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      if (spacePanningRef.current) {
        event.preventDefault();
        setSpaceActive(false);
      }
    };

    const clearSpace = () => setSpaceActive(false);
    const onVisibilityChange = () => {
      if (document.hidden) clearSpace();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", clearSpace);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", clearSpace);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  /**
   * Home image mode lands here instead of starting an Agent chat run.
   * Materialize the same visual card the canvas creates locally, copy every
   * selected control/reference into its persisted draft, then call the normal
   * direct generator. From this point onward Home and canvas are one path.
   */
  const consumeImageGenerationLaunch = useEffectEvent(
    (request: CanvasImageGenerationLaunchRequest) => {
      if (consumedImageLaunchNonceRef.current === request.nonce) return;
      consumedImageLaunchNonceRef.current = request.nonce;
      const instanceId = addInstance("visual", undefined, undefined, "center");
      if (!instanceId) {
        consumedImageLaunchNonceRef.current = null;
        return;
      }
      const instance = instancesRef.current.find((item) => item.id === instanceId);
      if (!instance) {
        consumedImageLaunchNonceRef.current = null;
        return;
      }
      const model: VisualModel =
        request.model === "codex-gpt-image-2" ? "codex-gpt2" : request.model;
      const draft: TaskDraft = {
        text: request.prompt,
        attachments: request.references.map((reference) => ({
          name: reference.name,
          path: reference.path,
          size: reference.size ?? 0,
          mimeType: "image/*",
        })),
        models: [model],
        imageCount: 1,
        imageRatio: request.ratio,
        imageRatios: [request.ratio],
        imageResolution: request.resolution,
        rawPrompt: true,
      };
      updateDraft(instanceId, draft);
      onImageGenerationLaunchConsumed?.(request.nonce);
      void generateImageDirect(instance, draft);
    },
  );

  React.useEffect(() => {
    if (!projectPath || !imageGenerationLaunchRequest) return;
    if (consumedImageLaunchNonceRef.current === imageGenerationLaunchRequest.nonce) return;
    // Deferring consumption keeps the StrictMode probe cancellable. The nonce
    // is marked only inside the real callback, never by the discarded setup.
    const timer = window.setTimeout(
      () => consumeImageGenerationLaunch(imageGenerationLaunchRequest),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [consumeImageGenerationLaunch, imageGenerationLaunchRequest, projectPath]);

  /** Home PPT mode creates and starts the same persistent PPT card used in-canvas. */
  const consumePresentationGenerationLaunch = useEffectEvent(
    (request: CanvasPresentationGenerationLaunchRequest) => {
      if (consumedPresentationLaunchNonceRef.current === request.nonce) return;
      consumedPresentationLaunchNonceRef.current = request.nonce;
      const nodeId = addBasicNode("page", "presentation");
      const task = createPresentationGenerationTask(request);
      patchBasicNode(nodeId, {
        text: request.prompt,
        presentationOptions: {
          length: request.length,
          template: request.template,
          templateTitle: request.templateTitle,
          templateDescription: request.templateDescription,
          templateReferencePath: request.templateReferencePath,
          templatePrompt: request.templatePrompt,
        },
        generation: {
          requestId: task.requestId,
          status: "running",
          previewPath: task.outputPath,
          totalSlides: task.totalSlides,
        },
      });
      onPresentationGenerationLaunchConsumed?.(request.nonce);
      void submitAgentTask(task.agentPrompt, {
        kind: "instruction-card",
        title: shell.ppt.generate,
        visiblePrompt: task.visiblePrompt,
        canvasArtifactGeneration: {
          requestId: task.requestId,
          nodeId,
          format: "presentation",
          outputPath: task.outputPath,
        },
        taskContext: {
          targetLabel: shell.ppt.card,
          baseVersionKind: "submission-input",
          baseVersionSource: JSON.stringify({
            prompt: request.prompt,
            length: request.length,
            template: request.template,
            templateTitle: request.templateTitle,
            templateReferencePath: request.templateReferencePath,
          }),
        },
      }).catch((error) => {
        patchBasicNode(nodeId, {
          generation: {
            requestId: task.requestId,
            status: "failed",
            previewPath: task.outputPath,
            totalSlides: task.totalSlides,
            error: error instanceof Error ? error.message : shell.workflow.startFailed,
          },
        });
      });
    },
  );

  React.useEffect(() => {
    if (!projectPath || !presentationGenerationLaunchRequest) return;
    if (consumedPresentationLaunchNonceRef.current === presentationGenerationLaunchRequest.nonce)
      return;
    const timer = window.setTimeout(
      () => consumePresentationGenerationLaunch(presentationGenerationLaunchRequest),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [consumePresentationGenerationLaunch, presentationGenerationLaunchRequest, projectPath]);

  function persistInstances(next: CanvasInstance[]) {
    instancesRef.current = next;
    setInstances(next);
  }

  function placeWithoutOverlap(x: number, y: number, ignoreId?: string) {
    const defaultSize = resolveCanvasCardDefaultSize("instance");
    const CARD_W = defaultSize.width;
    const CARD_H = defaultSize.height;
    const obstacles = collectVisibleCanvasObstacles(
      buildChildPlacementScene(),
      ignoreId ? { ignoreIds: new Set([ignoreId]) } : undefined,
    );
    const placed = placeChildCardBesideParent({
      parent: { x, y, width: 0, height: CARD_H },
      size: { width: CARD_W, height: CARD_H },
      obstacles,
      gapX: 0,
    });
    return placed;
  }

  function currentViewportPlacementWithVisibility(
    width: number,
    height: number,
    options?: { preserveBottomClearance?: boolean },
  ) {
    const rect = canvasHostRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const padding = 24;
    const topLeft = toFlowPoint(rect.left + padding, rect.top + padding);
    const bottomRight = toFlowPoint(rect.right - padding, rect.bottom - padding);
    const bounds = { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
    const occupied = collectVisibleCanvasObstacles(buildChildPlacementScene());
    const pos = placeCardInViewport({
      bounds,
      center: toFlowPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
      width,
      height,
      occupied,
      zoneFloor: { minX: CREATION_ORIGIN_X, minY: CREATION_ORIGIN_Y },
      preserveBottomClearance: options?.preserveBottomClearance,
    });
    return {
      x: pos.x,
      y: pos.y,
      inViewport: isCardInsideViewportBounds(pos, width, height, bounds),
    };
  }

  function currentViewportPlacement(width: number, height: number) {
    const res = currentViewportPlacementWithVisibility(width, height);
    return res ? { x: res.x, y: res.y } : null;
  }

  function revealCardIfOutOfView(id: string, inViewport: boolean | undefined) {
    if (inViewport === false) {
      requestAnimationFrame(() => {
        flowApiRef.current?.focusNode(id);
      });
    }
  }

  function toFlowPoint(clientX: number, clientY: number) {
    const api = flowApiRef.current;
    if (api) return api.screenToFlow(clientX, clientY);
    return { x: clientX, y: clientY };
  }

  function ghostScreenOrigin(clientX: number, clientY: number) {
    return {
      x: clientX - SOURCE_GHOST_W / 2,
      y: clientY - 28,
    };
  }

  /**
   * 在画布上加一张卡。
   *
   * 返回新卡 id（没建成返回空串）—— 调用方有时要拿着 id 继续往卡里写东西，
   * 比如首页把用户敲的那句指令带进来时要写进这张卡的输入草稿。
   */
  function addInstance(
    ...args: Parameters<typeof addInstanceImpl>
  ): ReturnType<typeof addInstanceImpl> {
    return history.run(() => addInstanceImpl(...args));
  }

  function addInstanceImpl(
    kind: InstanceKind,
    clientX?: number,
    clientY?: number,
    mode: "center" | "ghost" = "center",
    // 走流程链路的卡带上流程 id；不传即默认流程，兼容单流程时的一键添加
    flowId?: string,
    requestedPosition?: { x: number; y: number },
  ): string {
    const host = canvasHostRef.current;
    const rect = host?.getBoundingClientRect();
    const defaultX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const defaultY = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const dropX = clientX ?? defaultX;
    const dropY = clientY ?? defaultY;
    const anchor = mode === "ghost" ? ghostScreenOrigin(dropX, dropY) : { x: dropX, y: dropY };
    const world = toFlowPoint(anchor.x, anchor.y);
    const instanceSize = resolveCanvasCardDefaultSize("instance");
    const visiblePlacement =
      clientX == null && clientY == null && mode === "center"
        ? currentViewportPlacementWithVisibility(instanceSize.width, instanceSize.height)
        : null;
    const placed =
      requestedPosition ??
      (visiblePlacement ? { x: visiblePlacement.x, y: visiblePlacement.y } : null) ??
      placeWithoutOverlap(
        mode === "ghost" ? world.x : world.x - instanceSize.width / 2,
        mode === "ghost" ? world.y : world.y - instanceSize.height / 2,
      );
    const instance: CanvasInstance = {
      id: `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      x: placed.x,
      y: placed.y,
      ...(flowId ? { flowId } : {}),
      // 项目为容器，每张业务卡独立建档：拖入时不继承全局项目路径；
      // 建档由可选业务模块负责，画布只持久化返回的绑定。
    };
    persistInstances([...instancesRef.current, instance]);
    revealCardIfOutOfView(instance.id, visiblePlacement?.inViewport);
    return instance.id;
  }

  function addBasicNode(
    ...args: Parameters<typeof addBasicNodeImpl>
  ): ReturnType<typeof addBasicNodeImpl> {
    return history.run(() => addBasicNodeImpl(...args));
  }

  function addBasicNodeImpl(
    kind: CanvasBasicNodeKind,
    artifactFormat?: "html" | "presentation",
    requestedPosition?: { x: number; y: number },
    collisionDirection: "forward" | "backward" | "none" = "forward",
  ): string {
    const host = canvasHostRef.current;
    const rect = host?.getBoundingClientRect();
    const screenX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const screenY = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const world = toFlowPoint(screenX, screenY);
    const id = `basic-${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const title = canvasNodeDefaultTitle(canvasLocale, kind, artifactFormat);
    const defaultVideoFrame = getVideoFrameSize();
    const { width, height } = resolveCanvasCardDefaultSize(kind, { videoSize: defaultVideoFrame });
    const shelfPlacement =
      !requestedPosition && kind === "design-system"
        ? computeDesignSystemShelfPlacement(
            {
              basicNodes: basicNodesRef.current,
              images: imagesRef.current,
              instances: instancesRef.current,
              organizationGroups: organizationGroupsRef.current,
              imageGroups: imageGroupsRef.current,
              edges: edgesRef.current,
            },
            { width, height },
          )
        : null;
    const visiblePlacement =
      requestedPosition || shelfPlacement
        ? null
        : currentViewportPlacementWithVisibility(width, height, {
            preserveBottomClearance: kind === "page" && artifactFormat !== "presentation",
          });
    let x = requestedPosition?.x ?? shelfPlacement?.x ?? visiblePlacement?.x ?? world.x - width / 2;
    let y =
      requestedPosition?.y ?? shelfPlacement?.y ?? visiblePlacement?.y ?? world.y - height / 2;
    if (requestedPosition && collisionDirection !== "none") {
      const obstacles = collectVisibleCanvasObstacles(buildChildPlacementScene());
      const placed = placeChildCardBesideParent({
        parent: {
          x: collisionDirection === "backward" ? x + width : x,
          y,
          width: 0,
          height,
        },
        size: { width, height },
        obstacles,
        gapX: 0,
        direction: collisionDirection === "backward" ? "left" : "right",
      });
      x = placed.x;
      y = placed.y;
    }
    const item: CanvasBasicNode = {
      id,
      kind,
      x,
      y,
      width,
      height,
      title,
      ...(kind === "sketch"
        ? {
            sketchPending: true,
            projectFilePath: projectLayoutPath(
              PROJECT_LAYOUT.sketches,
              `canvas-${id}.reasoning.json`,
            ),
          }
        : {}),
      ...(kind === "page" ? { artifactFormat: artifactFormat ?? "html" } : {}),
      ...(kind === "text" || kind === "page" ? { text: "" } : {}),
      ...(kind === "video"
        ? { text: "", videoAspect: "16:9", videoLength: 5, videoResolution: "720p" }
        : {}),
      ...(kind === "audio" ? { text: "", audioModel: "auto" } : {}),
    };
    setBasicNodes((current) => [...(Array.isArray(current) ? current : []), item]);
    basicNodesRef.current = [...basicNodesRef.current, item];
    flowApiRef.current?.activateNode(id);
    revealCardIfOutOfView(id, shelfPlacement ? false : visiblePlacement?.inViewport);
    return id;
  }

  function addPastedTextCard(
    rawText: string,
    flowPosition?: { x: number; y: number },
  ): string | null {
    const trimmed = rawText.trim();
    if (!trimmed) return null;
    const firstLine =
      trimmed
        .split(/\r?\n/)
        .find((line) => line.trim())
        ?.replace(/^#+\s*/, "")
        .trim() || "";
    const title = firstLine ? firstLine.slice(0, 36) : canvasNodeDefaultTitle(canvasLocale, "text");
    const id = `basic-text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const width = TEXT_CARD_DEFAULT_WIDTH;
    const height = TEXT_CARD_DEFAULT_HEIGHT;
    const host = canvasHostRef.current;
    const rect = host?.getBoundingClientRect();
    const fallbackWorld = toFlowPoint(
      rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
      rect ? rect.top + rect.height / 2 : window.innerHeight / 2,
    );
    const x = Math.round((flowPosition?.x ?? fallbackWorld.x) - width / 2);
    const y = Math.round((flowPosition?.y ?? fallbackWorld.y) - height / 2);
    const created: CanvasBasicNode = {
      id,
      kind: "text",
      title,
      text: trimmed,
      x,
      y,
      width,
      height,
    };
    history.run(() => {
      const next = [...basicNodesRef.current, created];
      basicNodesRef.current = next;
      setBasicNodes(next);
    });
    flowApiRef.current?.activateNode(id);
    return id;
  }

  async function encodeFileToBase64(file: File): Promise<string> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const chunk = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(binary);
  }

  function extractFigmaTitleHintFromUrl(normalizedUrl: string): string | null {
    try {
      const parsed = new URL(normalizedUrl);
      const parts = parsed.pathname.split("/").filter(Boolean);
      const rawSlug = parts[2];
      if (!rawSlug) return null;
      const decoded = decodeURIComponent(rawSlug).replace(/[-_]+/g, " ").trim();
      return decoded ? decoded.slice(0, 48) : null;
    } catch {
      return null;
    }
  }

  function createPendingFigmaLoadingCard(
    flowPosition: { x: number; y: number },
    title: string,
    detail: string,
  ): string {
    const width = HTML_PAGE_CARD_SIZE.width;
    const height = HTML_PAGE_CARD_SIZE.height;
    const origin = {
      x: Math.round(flowPosition.x - width / 2),
      y: Math.round(flowPosition.y - height / 2),
    };
    const slot =
      placeBatchCardsInGrid({
        origin,
        items: [{ width, height }],
        obstacles: collectVisibleCanvasObstacles(buildChildPlacementScene()),
      })[0] ?? origin;
    const nodeId = `basic-page-figma-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const requestId = `figma-import-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const pendingNode: CanvasBasicNode = {
      id: nodeId,
      kind: "page",
      chatSyncZone: "moodboard",
      artifactFormat: "html",
      x: slot.x,
      y: slot.y,
      width,
      height,
      title,
      generation: {
        requestId,
        status: "running",
        detail,
      },
    };
    basicNodesRef.current = [...basicNodesRef.current, pendingNode];
    setBasicNodes(basicNodesRef.current);
    flowApiRef.current?.activateNode(nodeId);
    revealCardIfOutOfView(nodeId, true);
    return nodeId;
  }

  function removePendingFigmaLoadingCard(pendingId: string | undefined) {
    if (!pendingId) return;
    if (!basicNodesRef.current.some((node) => node.id === pendingId)) return;
    basicNodesRef.current = basicNodesRef.current.filter((node) => node.id !== pendingId);
    setBasicNodes(basicNodesRef.current);
  }

  function buildStagedFigmaCanvasEntry(
    result: LoomFigmaImportResult,
    flowPosition: { x: number; y: number },
    preferredNodeId?: string,
  ):
    | { kind: "image"; width: number; height: number; node: WorkbenchImage }
    | { kind: "basic"; width: number; height: number; node: CanvasBasicNode } {
    const context = getCanvasHostContext();
    const isZh = canvasLocale !== "en";
    const attachments = buildFigmaCardLocalAttachments(result, isZh);
    const figmaSource = buildFigmaSourceFromResult(result);

    if (result.previewHtmlPath) {
      const { width: cardW, height: cardH } = computeFigmaCardSize(
        result.frameSize,
        HTML_PAGE_CARD_SIZE,
      );
      const nodeId =
        preferredNodeId ||
        `basic-page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const summary = isZh
        ? `Figma ${result.inventory.frameCount || 1} 画板 · ${result.inventory.nodeCount} 节点`
        : `Figma ${result.inventory.frameCount || 1} frame(s) · ${result.inventory.nodeCount} nodes`;
      return {
        kind: "basic",
        width: cardW,
        height: cardH,
        node: {
          id: nodeId,
          kind: "page",
          chatSyncZone: "moodboard",
          artifactFormat: "html",
          x: Math.round(flowPosition.x - cardW / 2),
          y: Math.round(flowPosition.y - cardH / 2),
          width: cardW,
          height: cardH,
          title: result.label,
          projectFilePath: result.previewHtmlPath,
          sourceMime: "text/html; charset=utf-8",
          figmaSource,
          localAttachments: attachments,
          generation: {
            requestId: `figma-ready-${Date.now().toString(36)}`,
            status: "succeeded",
            previewPath: result.previewHtmlPath,
          },
          artifact: {
            id: `project-file:${result.previewHtmlPath}`,
            projectId: context.projectId,
            title: result.label,
            summary,
            renderer: "html",
            preview: { artifactFormat: "html" },
            resource: {
              kind: "project-file",
              path: result.previewHtmlPath,
              mimeType: "text/html; charset=utf-8",
            },
            capabilities: ["edit", "export", "download"],
            status: "ready",
            updatedAt: new Date().toISOString(),
          },
        },
      };
    }

    if (result.thumbnailPath) {
      const src = projectFileUrl(result.thumbnailPath, context);
      const width = 420;
      const height = 280;
      return {
        kind: "image",
        width,
        height,
        node: {
          id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          src,
          path: result.thumbnailPath,
          name: result.label,
          x: Math.round(flowPosition.x - width / 2),
          y: Math.round(flowPosition.y - height / 2),
          chatSyncZone: "moodboard",
        },
      };
    }

    const nodeId =
      preferredNodeId ||
      `basic-text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    return {
      kind: "basic",
      width: TEXT_CARD_DEFAULT_WIDTH,
      height: TEXT_CARD_DEFAULT_HEIGHT,
      node: {
        id: nodeId,
        kind: "text",
        chatSyncZone: "moodboard",
        x: Math.round(flowPosition.x - TEXT_CARD_DEFAULT_WIDTH / 2),
        y: Math.round(flowPosition.y - TEXT_CARD_DEFAULT_HEIGHT / 2),
        width: TEXT_CARD_DEFAULT_WIDTH,
        height: TEXT_CARD_DEFAULT_HEIGHT,
        title: `Figma · ${result.label}`,
        text: result.designSystemMarkdown || result.suggestedPrompt,
        projectFilePath: result.contextPath,
        figmaSource,
        localAttachments: attachments,
      },
    };
  }

  function placeImportedFigmaResultOnCanvas(
    result: LoomFigmaImportResult,
    flowPosition: { x: number; y: number },
    pendingNodeId?: string,
  ) {
    const existingPending = pendingNodeId
      ? basicNodesRef.current.find((node) => node.id === pendingNodeId)
      : undefined;
    if (pendingNodeId && !existingPending) {
      // User manually removed the loading placeholder card before import finished; respect cancellation.
      return;
    }

    const stagedEntry = buildStagedFigmaCanvasEntry(
      result,
      flowPosition,
      existingPending ? existingPending.id : undefined,
    );
    const slot = existingPending
      ? { x: existingPending.x, y: existingPending.y }
      : (placeBatchCardsInGrid({
          origin: {
            x: Math.round(flowPosition.x - stagedEntry.width / 2),
            y: Math.round(flowPosition.y - stagedEntry.height / 2),
          },
          items: [{ width: stagedEntry.width, height: stagedEntry.height }],
          obstacles: collectVisibleCanvasObstacles(buildChildPlacementScene()),
        })[0] ?? {
          x: Math.round(flowPosition.x - stagedEntry.width / 2),
          y: Math.round(flowPosition.y - stagedEntry.height / 2),
        });

    history.run(() => {
      if (stagedEntry.kind === "image") {
        if (existingPending) {
          basicNodesRef.current = basicNodesRef.current.filter(
            (node) => node.id !== existingPending.id,
          );
          setBasicNodes(basicNodesRef.current);
        }
        const nextImg = { ...stagedEntry.node, x: slot.x, y: slot.y };
        setImages((current) => [...(Array.isArray(current) ? current : []), nextImg]);
      } else {
        const nextNode = { ...stagedEntry.node, x: slot.x, y: slot.y };
        basicNodesRef.current = existingPending
          ? basicNodesRef.current.map((node) => (node.id === existingPending.id ? nextNode : node))
          : [...basicNodesRef.current, nextNode];
        setBasicNodes(basicNodesRef.current);
      }
    });
    flowApiRef.current?.activateNode(stagedEntry.node.id);
    revealCardIfOutOfView(stagedEntry.node.id, true);

    const isZh = canvasLocale !== "en";
    if (result.renderMode === "offline-kiwi" && result.fallbackReason) {
      const reason = result.fallbackReason;
      const missingContentScope = /file_content:read/i.test(reason);
      const hint = missingContentScope
        ? isZh
          ? "Token 漏勾了 file_content:read 权限，请去 Figma Security 重新勾选 Files → File content: Read-only"
          : "token is missing file_content:read scope — regenerate in Figma Security with File content: Read-only"
        : reason.startsWith("not_found:")
          ? isZh
            ? "当前 Figma Token 账号下找不到该文件（请确认复制页与已绑定 Figma 账号一致）"
            : "file not found under your connected Figma account (check that both match)"
          : reason.startsWith("forbidden:") || reason.startsWith("unauthorized:")
            ? isZh
              ? "当前 Figma Token 无权访问该文件（请确认账号一致且勾选了 file_content:read）"
              : "your Figma token cannot access this file (check account & file_content:read scope)"
            : reason.startsWith("rate_limited:")
              ? isZh
                ? "Figma API 触发限流，已自动本地兜底"
                : "Figma rate limit reached, used offline fallback"
              : isZh
                ? "官方渲染暂不可用，已自动本地兜底"
                : "official render unavailable, used offline fallback";
      dispatchLoomToast({
        tone: "info",
        message: isZh
          ? `已用本地解码贴入「${result.label}」（${hint}）`
          : `Pasted "${result.label}" offline (${hint})`,
      });
      return;
    }
    const renderTag =
      result.renderMode === "official-rest-svg"
        ? isZh
          ? "官方 100% 渲染"
          : "official render"
        : isZh
          ? "本地解码"
          : "offline decode";
    dispatchLoomToast({
      tone: "success",
      message: isZh
        ? `已贴入 Figma「${result.label}」（${renderTag} · ${result.inventory.nodeCount} 节点）`
        : `Pasted Figma "${result.label}" (${renderTag} · ${result.inventory.nodeCount} nodes)`,
    });
  }

  async function handlePasteFigmaClipboard(
    payload: ParsedFigmaClipboardPayload & { fallbackImageFile?: File },
    flowPosition: { x: number; y: number },
  ) {
    const isZh = canvasLocale !== "en";
    if (!uiHost?.importFigmaPayload) {
      dispatchLoomToast({
        tone: "info",
        message: isZh
          ? "当前画布环境未连接 Figma 解析服务，请使用「+ → 导入 Figma」上传 .fig 文件。"
          : "Figma parser backend is unavailable here. Use '+ → Import Figma' instead.",
      });
      return;
    }
    const pendingId = createPendingFigmaLoadingCard(
      flowPosition,
      isZh ? "Figma 设计稿" : "Figma Design",
      isZh ? "正在从 Figma 渲染画板…" : "Rendering Figma frame…",
    );
    try {
      dispatchLoomToast({
        tone: "info",
        message: isZh ? "正在导入 Figma 画板…" : "Importing Figma frame…",
      });
      const fallbackThumbnailBase64 = payload.fallbackImageFile
        ? await encodeFileToBase64(payload.fallbackImageFile)
        : undefined;
      const result = await uiHost.importFigmaPayload({
        filename: "figma-clipboard.fig",
        base64: payload.bufferBase64,
        source: "clipboard",
        ...(payload.meta ? { clipboardMeta: payload.meta } : {}),
        ...(fallbackThumbnailBase64 ? { fallbackThumbnailBase64 } : {}),
      });
      if (!result) {
        removePendingFigmaLoadingCard(pendingId);
        return;
      }
      placeImportedFigmaResultOnCanvas(result, flowPosition, pendingId);
    } catch (error) {
      removePendingFigmaLoadingCard(pendingId);
      dispatchLoomToast({
        tone: "error",
        message: humanizeErrorMessage(
          error,
          isZh ? "Figma 剪贴板解析失败" : "Failed to decode Figma clipboard",
        ),
      });
    }
  }

  /** Plain reference card for links Figma's REST API cannot render (FigJam, Slides, Make). */
  function addFigmaLinkCard(parsed: ParsedFigmaShareUrl, flowPosition: { x: number; y: number }) {
    const isZh = canvasLocale !== "en";
    const kindNames: Record<ParsedFigmaShareUrl["kind"], string> = isZh
      ? {
          design: "设计稿",
          file: "文件",
          board: "FigJam 白板",
          slides: "Slides 演示",
          proto: "原型",
          make: "Figma Make",
        }
      : {
          design: "Design",
          file: "File",
          board: "FigJam",
          slides: "Slides",
          proto: "Prototype",
          make: "Figma Make",
        };
    const title = `Figma · ${kindNames[parsed.kind]}`;
    const body = [
      `# ${title}`,
      "",
      `- ${isZh ? "链接" : "URL"}: ${parsed.normalizedUrl}`,
      `- File Key: \`${parsed.fileKey}\``,
      ...(parsed.nodeId ? [`- Node ID: \`${parsed.nodeId}\``] : []),
      "",
      isZh
        ? "> 提示：可将此卡片连线到右侧「网页 / PPT 卡片」让 AI 按链接参考结构与视觉还原（需启用 Figma MCP）；也可以直接在 Figma 中 `Cmd+C` 选中画板再回到画布 `Cmd+V` 离线秒解。"
        : "> Tip: Connect this card to a Webpage or PPT card for AI reference (requires Figma MCP), or press `Cmd+C` on any frame in Figma and `Cmd+V` directly onto the canvas.",
    ].join("\n");
    const createdId = addPastedTextCard(body, flowPosition);
    if (createdId) {
      dispatchLoomToast({
        tone: "success",
        message: isZh
          ? `已创建 ${title} 参考卡（也可直接在 Figma 中 Cmd+C 画板后贴入）`
          : `Added ${title} link card (or copy frames in Figma and paste directly)`,
      });
    }
  }

  async function handlePasteFigmaUrl(
    parsed: ParsedFigmaShareUrl,
    flowPosition: { x: number; y: number },
  ) {
    const isZh = canvasLocale !== "en";
    const renderable =
      parsed.kind === "design" || parsed.kind === "file" || parsed.kind === "proto";
    if (!renderable || !uiHost?.importFigmaUrl) {
      addFigmaLinkCard(parsed, flowPosition);
      return;
    }
    const titleHint =
      extractFigmaTitleHintFromUrl(parsed.normalizedUrl) ||
      (isZh ? "Figma 设计稿" : "Figma Design");
    const pendingId = createPendingFigmaLoadingCard(
      flowPosition,
      titleHint,
      isZh ? "正在从 Figma 官方渲染设计稿…" : "Rendering design from Figma…",
    );
    try {
      dispatchLoomToast({
        tone: "info",
        message: isZh ? "正在通过 Figma 官方渲染导入链接…" : "Importing Figma link…",
      });
      const result = await uiHost.importFigmaUrl({ url: parsed.normalizedUrl });
      if (!result) {
        removePendingFigmaLoadingCard(pendingId);
        return;
      }
      if ("tokenRequired" in result) {
        removePendingFigmaLoadingCard(pendingId);
        // Settings > Figma opens with the token dialog; once connected this paste resumes.
        rememberPendingFigmaUrlPaste(parsed, flowPosition);
        dispatchLoomToast({
          tone: "info",
          message:
            result.reason === "rejected"
              ? isZh
                ? "Figma Token 已失效，请重新连接，连接后会自动贴入这个链接"
                : "Your Figma token stopped working. Reconnect and this link will be placed automatically."
              : isZh
                ? "连接 Figma 后可直接贴入设计稿，连接完成会自动贴入这个链接"
                : "Connect Figma to paste design links. This link will be placed once you connect.",
        });
        emitLoomCanvasEvent("loom:figma-setup-requested", { reason: result.reason });
        return;
      }
      placeImportedFigmaResultOnCanvas(result, flowPosition, pendingId);
    } catch (error) {
      removePendingFigmaLoadingCard(pendingId);
      dispatchLoomToast({
        tone: "error",
        message: humanizeErrorMessage(
          error,
          isZh ? "Figma 链接导入失败，已改为链接卡片" : "Could not import the Figma link",
        ),
      });
      addFigmaLinkCard(parsed, flowPosition);
    }
  }

  // A link pasted before Figma was connected is placed as soon as the token is saved, including
  // when this canvas remounts after the user comes back from Settings.
  const handlePasteFigmaUrlRef = React.useRef(handlePasteFigmaUrl);
  handlePasteFigmaUrlRef.current = handlePasteFigmaUrl;
  React.useEffect(() => {
    const resume = () => {
      const ready = takeReadyFigmaUrlPaste();
      if (ready) void handlePasteFigmaUrlRef.current(ready.parsed, ready.flowPosition);
    };
    resume();
    return onLoomCanvasEvent("loom:figma-token-connected", () => {
      // Let the module-level listener mark the paste ready first.
      queueMicrotask(resume);
    });
  }, []);

  const bindTriggerInputForFlow = React.useCallback(
    (flow: CanvasWorkflowFlowInstance, triggerInput: string | undefined) => {
      const cleanInput = triggerInput?.trim();
      if (!cleanInput) return;
      const memberIds = new Set(Object.values(flow.nodeMap));
      setCanvasForms((current) => {
        const source = Array.isArray(current) ? current : [];
        let changed = false;
        const next = source.map((item) => {
          if (
            (item.flowInstanceId === flow.id || memberIds.has(item.id)) &&
            item.role === "trigger" &&
            item.textValue !== cleanInput
          ) {
            changed = true;
            return { ...item, textValue: cleanInput };
          }
          return item;
        });
        if (!changed) return current;
        canvasFormsRef.current = next;
        return next;
      });
    },
    [setCanvasForms],
  );

  const insertWorkflowFlow = React.useCallback(
    async (
      summary: CanvasWorkflowSummary,
      options?: {
        initialRunId?: string;
        initialTriggerInput?: string;
        reuseExisting?: boolean;
      },
    ) => {
      if (!workflowBridge) return;
      if (options?.reuseExisting) {
        const existing = workflowFlowsRef.current.find((fl) => fl.workflowId === summary.id);
        if (existing) {
          if (options.initialRunId && existing.lastRunId !== options.initialRunId) {
            setWorkflowFlows((current) => {
              const next = (Array.isArray(current) ? current : []).map((fl) =>
                fl.id === existing.id ? { ...fl, lastRunId: options.initialRunId } : fl,
              );
              workflowFlowsRef.current = next;
              return next;
            });
          }
          bindTriggerInputForFlow(existing, options.initialTriggerInput);
          requestAnimationFrame(() => {
            flowApiRef.current?.focusNode(existing.id);
          });
          return;
        }
      }
      const detail = await workflowBridge.getWorkflow(summary.id);
      if (!detail) return;
      if (options?.reuseExisting) {
        const existingAfterFetch = workflowFlowsRef.current.find(
          (fl) => fl.workflowId === summary.id,
        );
        if (existingAfterFetch) {
          if (options.initialRunId && existingAfterFetch.lastRunId !== options.initialRunId) {
            setWorkflowFlows((current) => {
              const next = (Array.isArray(current) ? current : []).map((fl) =>
                fl.id === existingAfterFetch.id ? { ...fl, lastRunId: options.initialRunId } : fl,
              );
              workflowFlowsRef.current = next;
              return next;
            });
          }
          bindTriggerInputForFlow(existingAfterFetch, options.initialTriggerInput);
          requestAnimationFrame(() => {
            flowApiRef.current?.focusNode(existingAfterFetch.id);
          });
          return;
        }
      }
      const host = canvasHostRef.current;
      const rect = host?.getBoundingClientRect();
      const center = toFlowPoint(
        rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
        rect ? rect.top + rect.height / 2 : window.innerHeight / 2,
      );
      const existingRects = [
        ...basicNodesRef.current.map((n) => ({
          x: n.x,
          y: n.y,
          width: n.width || 440,
          height: n.height || (n.kind === "text" || n.kind === "storyboard" ? 520 : 340),
        })),
        ...images.map((img) => ({ x: img.x, y: img.y, width: 320, height: 320 })),
        ...organizationGroups.map((g) => ({ x: g.x, y: g.y, width: g.width, height: g.height })),
        ...canvasFormsRef.current.map((f) => ({
          x: f.x,
          y: f.y,
          width: f.width || 300,
          height: f.height || 240,
        })),
        ...workflowFlowsRef.current.map((fl) => ({
          x: fl.x,
          y: fl.y,
          width: fl.width,
          height: fl.height,
        })),
      ];
      const built = buildSpreadWorkflowFlow(detail, center, existingRects);
      if (!built) return;

      const cleanTriggerInput = options?.initialTriggerInput?.trim();
      const formCardsToAdd = cleanTriggerInput
        ? built.formCards.map((card) =>
            card.role === "trigger" ? { ...card, textValue: cleanTriggerInput } : card,
          )
        : built.formCards;
      const flowToAdd: CanvasWorkflowFlowInstance = options?.initialRunId
        ? { ...built.flow, lastRunId: options.initialRunId }
        : built.flow;

      history.run(() => {
        if (formCardsToAdd.length > 0) {
          const nextForms = [...canvasFormsRef.current, ...formCardsToAdd];
          canvasFormsRef.current = nextForms;
          setCanvasForms(nextForms);
        }
        if (built.basicNodes.length > 0) {
          const nextBasics = [...basicNodesRef.current, ...built.basicNodes];
          basicNodesRef.current = nextBasics;
          setBasicNodes(nextBasics);
        }
        if (built.images.length > 0) {
          setImages((current) => [...(Array.isArray(current) ? current : []), ...built.images]);
        }
        if (built.edges.length > 0) {
          setEdges((current) => [...current, ...built.edges]);
        }
        const nextFlows = [...workflowFlowsRef.current, flowToAdd];
        workflowFlowsRef.current = nextFlows;
        setWorkflowFlows(nextFlows);
      });
      requestAnimationFrame(() => {
        flowApiRef.current?.focusNode(flowToAdd.id);
      });
    },
    [
      workflowBridge,
      bindTriggerInputForFlow,
      history,
      images,
      organizationGroups,
      setCanvasForms,
      setBasicNodes,
      setImages,
      setEdges,
      setWorkflowFlows,
      toFlowPoint,
    ],
  );

  attachActiveChatRunRef.current = async (run) => {
    await insertWorkflowFlow(
      {
        id: run.workflowId,
        title: run.workflowTitle,
        steps: 0,
        updatedAt: "",
        lastRun: null,
      },
      {
        initialRunId: run.runId,
        initialTriggerInput: run.triggerInput,
        reuseExisting: true,
      },
    );
  };

  React.useEffect(() => {
    const onInsertWorkflow = (event: Event) => {
      const detail = (event as CustomEvent<{ workflowId?: string; title?: string }>).detail;
      if (!detail?.workflowId) return;
      void insertWorkflowFlow({
        id: detail.workflowId,
        title: detail.title || "",
        steps: 0,
        updatedAt: new Date().toISOString(),
        lastRun: null,
      });
    };
    window.addEventListener("loom:canvas-insert-workflow", onInsertWorkflow);
    return () => window.removeEventListener("loom:canvas-insert-workflow", onInsertWorkflow);
  }, [insertWorkflowFlow]);

  const patchCanvasFormNode = React.useCallback(
    (nodeId: string, patch: Partial<CanvasFormCardNode>) => {
      setCanvasForms((current) => {
        const source = Array.isArray(current) ? current : [];
        const next = source.map((item) => (item.id === nodeId ? { ...item, ...patch } : item));
        canvasFormsRef.current = next;
        return next;
      });
    },
    [setCanvasForms],
  );

  const removeCanvasFormNode = React.useCallback(
    (nodeId: string) => {
      history.run(() => {
        setCanvasForms((current) => {
          const source = Array.isArray(current) ? current : [];
          const next = source.filter((item) => item.id !== nodeId);
          canvasFormsRef.current = next;
          return next;
        });
        setEdges((current) =>
          current.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
        );
      });
    },
    [history, setCanvasForms, setEdges],
  );

  const toggleWorkflowFlowCollapse = React.useCallback(
    (flowId: string) => {
      setWorkflowFlows((current) => {
        const next = (Array.isArray(current) ? current : []).map((fl) =>
          fl.id === flowId ? { ...fl, collapsed: !fl.collapsed } : fl,
        );
        workflowFlowsRef.current = next;
        return next;
      });
    },
    [setWorkflowFlows],
  );

  const ungroupWorkflowFlow = React.useCallback(
    (flowId: string) => {
      const target = workflowFlowsRef.current.find((fl) => fl.id === flowId);
      if (target?.lastRunId) claimedChatRunIdsRef.current.add(target.lastRunId);
      history.run(() => {
        setCanvasForms((current) => {
          const next = (Array.isArray(current) ? current : []).map((item) =>
            item.flowInstanceId === flowId ? { ...item, flowInstanceId: undefined } : item,
          );
          canvasFormsRef.current = next;
          return next;
        });
        setWorkflowFlows((current) => {
          const next = (Array.isArray(current) ? current : []).filter((fl) => fl.id !== flowId);
          workflowFlowsRef.current = next;
          return next;
        });
      });
    },
    [history, setCanvasForms, setWorkflowFlows],
  );

  const removeWorkflowFlow = React.useCallback(
    (flowId: string) => {
      const flow = workflowFlowsRef.current.find((fl) => fl.id === flowId);
      if (flow?.lastRunId) claimedChatRunIdsRef.current.add(flow.lastRunId);
      const memberIds = new Set(flow ? Object.values(flow.nodeMap) : []);
      history.run(() => {
        if (memberIds.size > 0) {
          setCanvasForms((current) => {
            const next = (Array.isArray(current) ? current : []).filter(
              (item) => !memberIds.has(item.id),
            );
            canvasFormsRef.current = next;
            return next;
          });
          setBasicNodes((current) => {
            const next = (Array.isArray(current) ? current : []).filter(
              (item) => !memberIds.has(item.id),
            );
            basicNodesRef.current = next;
            return next;
          });
          setImages((current) =>
            (Array.isArray(current) ? current : []).filter((item) => !memberIds.has(item.id)),
          );
          setEdges((current) =>
            current.filter((edge) => !memberIds.has(edge.source) && !memberIds.has(edge.target)),
          );
        }
        setWorkflowFlows((current) => {
          const next = (Array.isArray(current) ? current : []).filter((fl) => fl.id !== flowId);
          workflowFlowsRef.current = next;
          return next;
        });
      });
    },
    [history, setCanvasForms, setBasicNodes, setImages, setEdges, setWorkflowFlows],
  );

  const savingWorkflowRef = React.useRef(false);

  const handleSaveSelectionAsWorkflow = React.useCallback(
    (selectedNodes: FlowNode[]) => {
      if (!workflowBridge || savingWorkflowRef.current) return;
      savingWorkflowRef.current = true;
      const runSave = async () => {
        // Prefer 3A unified distillation endpoint (parameterizes copy & returns 1:1 cardIdByNodeId)
        if (workflowBridge.distillFromCanvas) {
          const canvasState = serializeCanvasSelectionForDistill({
            selectedNodes,
            basicNodes: basicNodesRef.current,
            images: imagesRef.current,
            canvasForms: canvasFormsRef.current,
            edges: edgesRef.current,
          });
          const distilled = await workflowBridge.distillFromCanvas({
            canvasState,
            parameterize: true,
          });
          const inPlace = buildInPlaceWorkflowFlow({
            detail: distilled.detail,
            cardIdByNodeId: distilled.cardIdByNodeId,
            basicNodes: basicNodesRef.current,
            images: imagesRef.current,
            canvasForms: canvasFormsRef.current,
            edges: edgesRef.current,
          });
          if (inPlace) {
            history.run(() => {
              if (inPlace.updatedFormIds.size > 0 || inPlace.newFormCards.length > 0) {
                const nextForms = [
                  ...canvasFormsRef.current.map((f) => {
                    const patch = inPlace.updatedFormIds.get(f.id);
                    return patch ? { ...f, ...patch } : f;
                  }),
                  ...inPlace.newFormCards,
                ];
                canvasFormsRef.current = nextForms;
                setCanvasForms(nextForms);
              }
              if (inPlace.updatedBasicIds.size > 0) {
                const nextBasics = basicNodesRef.current.map((b) => {
                  const patch = inPlace.updatedBasicIds.get(b.id);
                  return patch ? { ...b, ...patch } : b;
                });
                basicNodesRef.current = nextBasics;
                setBasicNodes(nextBasics);
              }
              if (inPlace.updatedImageIds.size > 0) {
                setImages((current) =>
                  (Array.isArray(current) ? current : []).map((img) => {
                    const patch = inPlace.updatedImageIds.get(img.id);
                    return patch ? { ...img, ...patch } : img;
                  }),
                );
              }
              if (inPlace.newEdges.length > 0) {
                setEdges((current) => [...current, ...inPlace.newEdges]);
              }
              const nextFlows = [...workflowFlowsRef.current, inPlace.flow];
              workflowFlowsRef.current = nextFlows;
              setWorkflowFlows(nextFlows);
            });
          }
          workflowBridge.notifySavedAsWorkflow?.(
            distilled.detail.summary.id,
            distilled.detail.summary.title,
          );
          return;
        }

        const built = buildWorkflowGraphFromCanvasSelection({
          selectedNodes,
          basicNodes: basicNodesRef.current,
          images: imagesRef.current,
          canvasForms: canvasFormsRef.current,
          edges: edgesRef.current,
        });
        if (!built) return;
        const created = await workflowBridge.createWorkflow({
          title: built.title,
          graph: built.graph,
        });
        workflowBridge.notifySavedAsWorkflow?.(created.id, created.title);
      };

      void runSave()
        .catch((error) => {
          dispatchLoomToast({
            tone: "error",
            message: humanizeErrorMessage(
              error,
              canvasLocale !== "en"
                ? "保存为工作流失败，请稍后重试"
                : "Could not save selection as a workflow",
            ),
          });
        })
        .finally(() => {
          savingWorkflowRef.current = false;
        });
    },
    [
      workflowBridge,
      history,
      canvasLocale,
      setCanvasForms,
      setBasicNodes,
      setImages,
      setEdges,
      setWorkflowFlows,
    ],
  );

  function addNodeFromCatalog(
    ...args: Parameters<typeof addNodeFromCatalogImpl>
  ): ReturnType<typeof addNodeFromCatalogImpl> {
    return history.run(() => addNodeFromCatalogImpl(...args));
  }

  function addNodeFromCatalogImpl(
    kind: CanvasNodeCreationKind,
    position?: { x: number; y: number },
  ): string {
    // The pointer shortcut supplies canvas coordinates captured at double-click;
    // the dock keeps its existing automatic placement in the visible viewport.
    const addBasic = (nodeKind: CanvasBasicNodeKind, format?: "html" | "presentation") =>
      addBasicNode(nodeKind, format, position, position ? "none" : "forward");
    if (kind === "sketch") return addBasic("sketch");
    const nodeId =
      kind === "clip"
        ? addBasic("clip")
        : kind === "video"
          ? addBasic("video")
          : kind === "text"
            ? addBasic("text")
            : kind === "storyboard"
              ? addBasic("storyboard")
              : kind === "page"
                ? addBasic("page", "html")
                : kind === "presentation"
                  ? addBasic("page", "presentation")
                  : kind === "browser"
                    ? addBasic("browser")
                    : kind === "design-system"
                      ? addBasic("design-system")
                      : kind === "table"
                        ? addBasic("table")
                        : kind === "chart"
                          ? addBasic("chart")
                          : kind === "audio"
                            ? addBasic("audio")
                            : kind === "image"
                              ? addInstance(
                                  "visual",
                                  undefined,
                                  undefined,
                                  "center",
                                  undefined,
                                  position,
                                )
                              : "";
    // addBasicNodeImpl already activates newly created basic nodes; only activate
    // visual/image instances created via addInstance here to avoid double selection churn.
    if (nodeId && kind === "image") flowApiRef.current?.activateNode(nodeId);
    return nodeId;
  }

  function mergeSelectionToTimeline(selected: FlowNode[]) {
    type TimelineMergeEntry = {
      sourceNodeId: string;
      kind: "image" | "video";
      name: string;
      path: string;
      mimeType: string;
      x: number;
      y: number;
    };

    const entries: TimelineMergeEntry[] = [];
    for (const node of selected) {
      if (node.type === "imageAsset") {
        const img = imagesRef.current.find((entry) => entry.id === node.id);
        if (!img?.path) continue;
        entries.push({
          sourceNodeId: img.id,
          kind: "image",
          name: img.name || "Image",
          path: img.path,
          mimeType: "image/png",
          x: node.position.x,
          y: node.position.y,
        });
      } else if (node.type === "basicCanvas") {
        const basic = basicNodesRef.current.find((entry) => entry.id === node.id);
        if (!basic) continue;
        if (basic.kind === "video") {
          const activeRes =
            basic.videoResults?.find((r) => r.id === basic.activeVideoResultId) ??
            basic.videoResults?.at(-1);
          const path = activeRes?.path || basic.projectFilePath || basic.videoTask?.path;
          if (!path) continue;
          entries.push({
            sourceNodeId: basic.id,
            kind: "video",
            name: basic.title || "Video",
            path,
            mimeType: basic.sourceMime || "video/mp4",
            x: node.position.x,
            y: node.position.y,
          });
        } else if (basic.kind === "image" && basic.projectFilePath) {
          entries.push({
            sourceNodeId: basic.id,
            kind: "image",
            name: basic.title || "Image",
            path: basic.projectFilePath,
            mimeType: basic.sourceMime || "image/png",
            x: node.position.x,
            y: node.position.y,
          });
        }
      }
    }

    entries.sort((a, b) => a.x - b.x || a.y - b.y);
    if (entries.length < 2) return;

    let clipTimeline = createEmptyClipTimeline();
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]!;
      clipTimeline = appendClip(clipTimeline, {
        id: `clip-${Date.now().toString(36)}-${index}`,
        kind: entry.kind,
        name: entry.name,
        path: entry.path,
        mimeType: entry.mimeType,
        sourceNodeId: entry.sourceNodeId,
        duration:
          entry.kind === "image" ? CLIP_DEFAULT_IMAGE_DURATION : CLIP_DEFAULT_MEDIA_DURATION,
      });
    }

    const maxRight = selected.reduce(
      (max, node) => Math.max(max, node.position.x + (node.measured?.width ?? node.width ?? 360)),
      Number.NEGATIVE_INFINITY,
    );
    const minY = selected.reduce(
      (min, node) => Math.min(min, node.position.y),
      Number.POSITIVE_INFINITY,
    );
    const newId = `basic-clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const newNode: CanvasBasicNode = {
      id: newId,
      kind: "clip",
      title: canvasNodeDefaultTitle(canvasLocale, "clip"),
      x: Number.isFinite(maxRight) ? maxRight + 64 : 160,
      y: Number.isFinite(minY) ? minY : 160,
      width: 760,
      height: 156,
      clipTimeline,
    };

    history.run(() => {
      setBasicNodes((current) => {
        const base = Array.isArray(current) ? current : [];
        const next = [...base, newNode];
        basicNodesRef.current = next;
        return next;
      });
      setEdges((current) => {
        const next = [...current];
        for (const entry of entries) {
          if (!next.some((edge) => edge.source === entry.sourceNodeId && edge.target === newId)) {
            next.push({
              id: `e-${entry.sourceNodeId}-${newId}`,
              source: entry.sourceNodeId,
              target: newId,
            });
          }
        }
        edgesRef.current = next;
        return next;
      });
      flowApiRef.current?.activateNode(newId);
    });
    void flushCanvas(["workbenchBasicNodes", "workbenchEdges"]);
  }

  React.useEffect(() => {
    if (!nodeCreationRequest) return;
    if (consumedNodeCreationNonceRef.current === nodeCreationRequest.nonce) return;
    const nodeId = addNodeFromCatalog(nodeCreationRequest.kind);
    if (!nodeId) return;
    consumedNodeCreationNonceRef.current = nodeCreationRequest.nonce;
    onNodeCreationConsumed?.(nodeCreationRequest.nonce, nodeId);
  }, [nodeCreationRequest, onNodeCreationConsumed]);

  function addConnectedNode(
    ...args: Parameters<typeof addConnectedNodeImpl>
  ): ReturnType<typeof addConnectedNodeImpl> {
    return history.run(() => addConnectedNodeImpl(...args));
  }

  function addConnectedNodeImpl(
    sourceId: string,
    kind: ImageConnectedNodeKind,
    origin: ImageConnectedNodeOrigin,
  ) {
    const scene = buildChildPlacementScene();
    const parentAnchor = resolveVisibleParentAnchor(scene, sourceId, {
      x: origin.x,
      y: origin.y,
      width: Math.max(120, origin.width),
      height: Math.max(80, origin.height),
    }) ?? {
      x: origin.x,
      y: origin.y,
      width: Math.max(120, origin.width),
      height: Math.max(80, origin.height),
    };
    const obstacles = collectVisibleCanvasObstacles(scene);
    const sourceBasic = basicNodesRef.current.find((n) => n.id === sourceId);
    const isTopShelfDsSource = Boolean(
      sourceBasic &&
        sourceBasic.kind === "design-system" &&
        sourceBasic.processRole !== "design-spec" &&
        !sourceBasic.processForCardId &&
        sourceBasic.y + (sourceBasic.height || DESIGN_SYSTEM_CARD_DEFAULT_HEIGHT) <=
          CREATION_ORIGIN_Y,
    );
    const placementInput = {
      basicNodes: basicNodesRef.current,
      images: imagesRef.current,
      instances: instancesRef.current,
      organizationGroups: organizationGroupsRef.current,
      imageGroups: imageGroupsRef.current,
      edges: edgesRef.current,
    };
    let targetId = "";

    if (
      kind === "sketch" ||
      kind === "clip" ||
      kind === "video" ||
      kind === "text" ||
      kind === "storyboard" ||
      kind === "page" ||
      kind === "presentation" ||
      kind === "browser" ||
      kind === "design-system"
    ) {
      const basicKind =
        kind === "sketch"
          ? "sketch"
          : kind === "clip"
            ? "clip"
            : kind === "video"
              ? "video"
              : kind === "text"
                ? "text"
                : kind === "storyboard"
                  ? "storyboard"
                  : kind === "browser"
                    ? "browser"
                    : kind === "design-system"
                      ? "design-system"
                      : "page";
      const childSize = resolveCanvasCardDefaultSize(basicKind, {
        videoSize: getVideoFrameSize(),
      });
      const placed =
        basicKind === "design-system"
          ? computeDesignSystemShelfPlacement(placementInput, childSize, {
              targetNodeIds: [sourceId],
            })
          : isTopShelfDsSource
            ? computeCreationZonePlacement(placementInput, childSize, {
                upstreamNodeId: sourceId,
                artifactGroup:
                  kind === "presentation"
                    ? "presentation"
                    : inferArtifactGroupFromNodeKind(basicKind),
                preserveBottomClearance: kind === "page",
              })
            : placeChildCardBesideParent({
                parent: parentAnchor,
                size: childSize,
                obstacles,
                ...(kind === "page" ? { maxRowsPerColumn: 1 } : {}),
              });
      targetId = addBasicNode(
        basicKind,
        kind === "presentation" ? "presentation" : kind === "page" ? "html" : undefined,
        placed,
        "none",
      );
      if (basicKind === "design-system" || isTopShelfDsSource) {
        revealCardIfOutOfView(targetId, false);
      }
      if (kind === "text" && origin.textInstruction) {
        patchBasicNode(targetId, {
          textInstruction: origin.textInstruction,
          title: origin.title || shell.workflow.text,
        });
      }
      if (kind === "storyboard" && origin.storyboardEntryMode === "generate") {
        patchBasicNode(targetId, { storyboardEntryMode: "generate", generation: undefined });
      }
      if (kind === "video") patchBasicNode(targetId, { text: origin.prompt || "" });
    } else {
      const visualSize = resolveCanvasCardDefaultSize("instance");
      const placed = isTopShelfDsSource
        ? computeCreationZonePlacement(placementInput, visualSize, {
            upstreamNodeId: sourceId,
            artifactGroup: "image",
          })
        : placeChildCardBesideParent({
            parent: parentAnchor,
            size: visualSize,
            obstacles,
          });
      targetId = `visual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const instance: CanvasInstance = { id: targetId, kind: "visual", x: placed.x, y: placed.y };
      persistInstances([...instancesRef.current, instance]);
      if (isTopShelfDsSource) {
        revealCardIfOutOfView(targetId, false);
      }

      const sourceImage =
        imagesRef.current.find((image) => image.id === sourceId) ??
        imagesRef.current.find(
          (image) => image.sourceInstanceId === sourceId && image.embeddedInSource,
        );
      setTaskDrafts((current) => {
        const drafts = normalizeTaskDrafts(current);
        // 独立图片节点用 image.id 连线，但生图设置仍存放在它所属的视觉卡草稿中。
        const sourceDraft = resolveConnectedVisualSourceDraft(
          drafts,
          sourceId,
          sourceImage?.sourceInstanceId,
        );
        return {
          ...drafts,
          [targetId]: {
            text: origin.prompt || "",
            attachments: origin.attachments || [],
            ...inheritConnectedVisualDraftSettings(sourceDraft),
            ...(origin.imageRatio
              ? { imageRatio: origin.imageRatio, imageRatios: [origin.imageRatio] }
              : {}),
          },
        };
      });
    }

    setEdges((current) => {
      const next = Array.isArray(current) ? current : [];
      return [
        ...next,
        {
          id: `e-${sourceId}-${targetId}-${Date.now().toString(36)}`,
          source: sourceId,
          target: targetId,
          ...(origin.skipSourceContext ? { data: { skipSourceContext: true } } : {}),
        },
        ...(origin.attachments || []).flatMap((attachment) => {
          const sourceNodeId = "sourceNodeId" in attachment ? String(attachment.sourceNodeId) : "";
          return sourceNodeId &&
            sourceNodeId !== sourceId &&
            !next.some((edge) => edge.source === sourceNodeId && edge.target === targetId)
            ? [{ id: `e-${sourceNodeId}-${targetId}`, source: sourceNodeId, target: targetId }]
            : [];
        }),
      ];
    });
    // Downstream creation has one exit: once the new node reaches React Flow,
    // it becomes the sole selection and owns the only Composer. Activation
    // deliberately leaves the viewport untouched; the API only keeps a pending
    // selection when this call arrives before the controlled node has mounted.
    flowApiRef.current?.activateNode(targetId);
    return targetId;
  }

  function patchBasicNode(id: string, patch: Partial<CanvasBasicNode>) {
    const apply = () => {
      const prevNode = basicNodesRef.current.find((item) => item.id === id);
      const safePatch = canvasTextPatchWithCopyOnWrite(basicNodesRef.current, id, patch);
      let editedDoc: { path: string; text: string } | null = null;
      let expandedNode: CanvasBasicNode | null = null;
      const next = basicNodesRef.current.map((item) => {
        if (item.id !== id) return item;
        const merged = { ...item, ...safePatch };
        if (merged.kind === "text" && typeof patch.text === "string" && merged.projectFilePath) {
          editedDoc = { path: merged.projectFilePath, text: patch.text };
        }
        const defaultSize = resolveCanvasCardDefaultSize(merged.kind);
        const prevH = item.height || defaultSize.height;
        const nextH = merged.height || defaultSize.height;
        if (
          typeof patch.height === "number" &&
          patch.y === undefined &&
          prevNode &&
          merged.generation?.status !== "running" &&
          nextH > prevH + 8
        ) {
          expandedNode = merged;
        }
        return merged;
      });

      if (expandedNode) {
        const grown: CanvasBasicNode = expandedNode;
        const defaultSize = resolveCanvasCardDefaultSize(grown.kind);
        const obstacles = extractCanvasObstacleBoxes({
          basicNodes: next,
          images: imagesRef.current,
          instances: instancesRef.current,
        });
        const shifts = computeDownwardPushShifts({
          expandedBox: {
            id: grown.id,
            x: grown.x,
            y: grown.y,
            width: grown.width || defaultSize.width,
            height: grown.height || defaultSize.height,
            chatSyncZone: grown.chatSyncZone === "moodboard" ? "moodboard" : "creation",
          },
          obstacles,
          edges: edgesRef.current,
        });
        if (shifts.length > 0) {
          const shiftMap = new Map(shifts.map((entry) => [entry.id, entry.deltaY]));
          const shiftedBasic = next.map((item) => {
            const deltaY = shiftMap.get(item.id);
            return deltaY ? { ...item, y: Math.round(item.y + deltaY) } : item;
          });
          basicNodesRef.current = shiftedBasic;
          setBasicNodes(shiftedBasic);
          if (imagesRef.current.some((img) => shiftMap.has(img.id))) {
            const shiftedImages = imagesRef.current.map((img) => {
              const deltaY = shiftMap.get(img.id);
              return deltaY ? { ...img, y: Math.round(img.y + deltaY) } : img;
            });
            imagesRef.current = shiftedImages;
            setImages(shiftedImages);
          }
          if (instancesRef.current.some((inst) => shiftMap.has(inst.id))) {
            const shiftedInstances = instancesRef.current.map((inst) => {
              const deltaY = shiftMap.get(inst.id);
              return deltaY ? { ...inst, y: Math.round(inst.y + deltaY) } : inst;
            });
            instancesRef.current = shiftedInstances;
            setInstances(shiftedInstances);
          }
          if (editedDoc) {
            emitLoomCanvasEvent("loom:canvas-text-card-edited", editedDoc);
          }
          return;
        }
      }

      basicNodesRef.current = next;
      setBasicNodes(next);
      if (editedDoc) {
        emitLoomCanvasEvent("loom:canvas-text-card-edited", editedDoc);
      }
    };
    // Editor content and generation updates retain their own lifecycle, while
    // resize, card rename, and direct user text edits participate in canvas undo
    // (with short-window coalescing for typing so each edit block is one step).
    const fields = Object.keys(patch);
    if (fields.length && fields.every((key) => key === "width" || key === "height")) {
      history.run(apply);
    } else if (fields.length === 1 && fields[0] === "title") {
      history.run(apply, { mergeKey: `title:${id}`, mergeWindowMs: 2500 });
    } else if (fields.length === 1 && fields[0] === "text") {
      history.run(apply, { mergeKey: `text:${id}`, mergeWindowMs: 2500 });
    } else {
      apply();
    }
  }

  function recordDismissedProcessRole(role: unknown, targetCardId: unknown) {
    if (
      typeof targetCardId !== "string" ||
      !targetCardId.trim() ||
      (role !== "insight" && role !== "moodboard" && role !== "design-spec" && role !== "blueprint")
    ) {
      return;
    }
    const target = basicNodesRef.current.find((item) => item.id === targetCardId);
    if (!target) return;
    const prevRoles = Array.isArray(target.dismissedProcessRoles)
      ? target.dismissedProcessRoles
      : [];
    if (prevRoles.includes(role)) return;
    const nextNodes = basicNodesRef.current.map((item) =>
      item.id === targetCardId ? { ...item, dismissedProcessRoles: [...prevRoles, role] } : item,
    );
    basicNodesRef.current = nextNodes;
    setBasicNodes(nextNodes);
  }

  function removeBasicNode(
    ...args: Parameters<typeof removeBasicNodeImpl>
  ): ReturnType<typeof removeBasicNodeImpl> {
    return history.run(() => removeBasicNodeImpl(...args));
  }

  function removeBasicNodeImpl(id: string) {
    const removed = basicNodesRef.current.find((item) => item.id === id);
    const next = basicNodesRef.current
      .filter((item) => item.id !== id)
      .map((item) => {
        if (
          removed?.kind !== "video" ||
          !item.storyboard?.shots.some((shot) => shot.videoNodeId === id)
        ) {
          return item;
        }
        return {
          ...item,
          storyboard: {
            ...item.storyboard,
            shots: item.storyboard.shots.map((shot) =>
              shot.videoNodeId === id ? { ...shot, videoNodeId: undefined } : shot,
            ),
          },
        };
      });
    basicNodesRef.current = next;
    setBasicNodes(next);
    if (removed) {
      recordDismissedProcessRole(removed.processRole, removed.processForCardId);
    }
    setEdges((current) =>
      (Array.isArray(current) ? current : []).filter(
        (edge) => edge.source !== id && edge.target !== id,
      ),
    );
    pruneEmptyOrgGroupsForRemovedIds([id]);
  }

  /**
   * Unified follow-up generation primitive for populated basic cards
   * (Text / Webpage / PPT / Storyboard / Video): spawns a fresh card to the right
   * and connects a dashed provenance edge instead of overwriting the original card.
   */
  function spawnDerivedBasicNode(
    sourceId: string,
    patch: Partial<CanvasBasicNode>,
  ): string | undefined {
    return history.run(() => {
      const source = basicNodesRef.current.find((item) => item.id === sourceId);
      if (!source) return undefined;
      const defaultSize = resolveCanvasCardDefaultSize(source.kind, {
        videoSize: getVideoFrameSize(),
      });
      const width = source.width || defaultSize.width;
      const height = source.height || defaultSize.height;
      const scene = buildChildPlacementScene();
      const parentAnchor = resolveVisibleParentAnchor(scene, source.id) ?? {
        x: source.x,
        y: source.y,
        width,
        height,
      };
      const placed = placeChildCardBesideParent({
        parent: parentAnchor,
        size: { width, height },
        obstacles: collectVisibleCanvasObstacles(scene),
      });
      const id = `basic-${source.kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const nextNode: CanvasBasicNode = {
        id,
        kind: source.kind,
        title: source.title,
        x: placed.x,
        y: placed.y,
        ...(source.width ? { width: source.width } : {}),
        ...(source.height ? { height: source.height } : {}),
        ...(source.artifactFormat ? { artifactFormat: source.artifactFormat } : {}),
        ...(source.viewportPreset ? { viewportPreset: source.viewportPreset } : {}),
        ...(source.textOptions ? { textOptions: source.textOptions } : {}),
        ...(source.webpageOptions ? { webpageOptions: source.webpageOptions } : {}),
        ...(source.presentationOptions ? { presentationOptions: source.presentationOptions } : {}),
        ...(source.storyboardGenerationType
          ? { storyboardGenerationType: source.storyboardGenerationType }
          : {}),
        ...(source.storyboardRequirements
          ? { storyboardRequirements: source.storyboardRequirements }
          : {}),
        ...(source.videoModel ? { videoModel: source.videoModel } : {}),
        ...(source.videoAspect ? { videoAspect: source.videoAspect } : {}),
        ...(source.videoLength ? { videoLength: source.videoLength } : {}),
        ...(source.videoResolution ? { videoResolution: source.videoResolution } : {}),
        ...(source.videoCameraMove ? { videoCameraMove: source.videoCameraMove } : {}),
        ...patch,
        resultHistory: undefined,
      };
      const nextNodes = [...basicNodesRef.current, nextNode];
      basicNodesRef.current = nextNodes;
      setBasicNodes(nextNodes);
      setEdges((current) => {
        const base = Array.isArray(current) ? current : [];
        const inheritedEdges: CanvasEdge[] = [];
        const seenSources = new Set<string>();
        for (const edge of base) {
          if (edge.target !== source.id || !edge.source || edge.source === id) continue;
          const edgeData =
            edge.data && typeof edge.data === "object"
              ? (edge.data as Record<string, unknown>)
              : undefined;
          if (
            edgeData?.edgeKind === "provenance" ||
            edgeData?.paused === true ||
            edgeData?.skipSourceContext === true
          ) {
            continue;
          }
          if (seenSources.has(edge.source)) continue;
          seenSources.add(edge.source);
          inheritedEdges.push({
            id: `e-inherit-${edge.source}-${id}`,
            source: edge.source,
            target: id,
            data: { edgeKind: "data" },
          });
        }
        const provenanceEdge: CanvasEdge = {
          id: `e-prov-${source.id}-${id}`,
          source: source.id,
          target: id,
          data: { edgeKind: "provenance", skipSourceContext: true },
        };
        const nextEdges = [...base, ...inheritedEdges, provenanceEdge];
        edgesRef.current = nextEdges;
        return nextEdges;
      });
      flowApiRef.current?.activateNode(id);
      return id;
    });
  }

  async function duplicateBasicNode(id: string): Promise<void> {
    const source = basicNodesRef.current.find((item) => item.id === id);
    if (!source) return;
    if (source.kind === "page") {
      const context = getCanvasHostContext();
      const version = JSON.stringify([
        source.projectFilePath,
        source.generation,
        source.resultHistory,
      ]);
      try {
        const patch = await duplicateCanvasPage(source, context, () => {
          const current = basicNodesRef.current.find((item) => item.id === id);
          return (
            getCanvasHostContext().projectId === context.projectId &&
            Boolean(current) &&
            JSON.stringify([
              current?.projectFilePath,
              current?.generation,
              current?.resultHistory,
            ]) === version
          );
        });
        if (patch) history.run(() => duplicateBasicNodeImpl(id, patch));
      } catch (error) {
        dispatchLoomToast({
          tone: "error",
          message: humanizeErrorMessage(error, shell.workflow.opFailed),
        });
      }
      return;
    }
    if (source.kind !== "sketch") {
      history.run(() => duplicateBasicNodeImpl(id));
      return;
    }
    const projectId = getCanvasHostContext().projectId;
    const destination = projectLayoutPath(
      PROJECT_LAYOUT.sketches,
      `canvas-${crypto.randomUUID()}.reasoning.json`,
    );
    try {
      if (!uiHost?.duplicateSketch) throw new Error(shell.workflow.opFailed);
      await uiHost.duplicateSketch(
        source.projectFilePath || `canvas-${id}.reasoning.json`,
        destination,
        source.sketchPending === true,
      );
      if (
        getCanvasHostContext().projectId !== projectId ||
        !basicNodesRef.current.some((item) => item.id === id)
      )
        return;
      history.run(() =>
        duplicateBasicNodeImpl(id, { projectFilePath: destination, sketchPending: false }),
      );
    } catch (error) {
      dispatchLoomToast({
        tone: "error",
        message: humanizeErrorMessage(error, shell.workflow.opFailed),
      });
    }
  }

  function duplicateBasicNodeImpl(id: string, patch?: Partial<CanvasBasicNode>) {
    const source = basicNodesRef.current.find((item) => item.id === id);
    if (!source) return;
    let duplicate: CanvasBasicNode = {
      ...source,
      id: `basic-${source.kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      x: source.x + 36,
      y: source.y + 36,
      ...patch,
      ...(source.storyboard ? { storyboard: cloneStoryboardPlan(source.storyboard) } : {}),
    };
    let sourceForNext = source;
    if (source.kind === "text") {
      const shared = shareCanvasTextForDuplicate(source, duplicate);
      sourceForNext = shared.source;
      duplicate = shared.duplicate;
    }
    basicNodesRef.current = [
      ...basicNodesRef.current.map((item) => (item.id === source.id ? sourceForNext : item)),
      duplicate,
    ];
    setBasicNodes(basicNodesRef.current);
    flowApiRef.current?.activateNode(duplicate.id);
  }

  function pasteClipboardSnapshot(
    snapshot: CanvasClipboardSnapshot,
    options?: { anchor?: { x: number; y: number }; cascadeStep?: number; suppressFocus?: boolean },
  ) {
    const materialized = materializeCanvasClipboardPaste(snapshot, options);
    if (materialized.createdIds.length === 0) return null;
    history.run(() => {
      if (materialized.basicNodes.length > 0) {
        let nextBasic = [...basicNodesRef.current];
        const sourceIdByNewId = new Map<string, string>();
        let basicCursor = 0;
        for (const entry of snapshot.entries) {
          if (entry.kind === "basic") {
            const pasted = materialized.basicNodes[basicCursor++];
            if (pasted) sourceIdByNewId.set(pasted.id, entry.sourceId);
          }
        }
        const appended: CanvasBasicNode[] = [];
        for (const pasted of materialized.basicNodes) {
          if (pasted.kind === "text") {
            const sourceId = sourceIdByNewId.get(pasted.id);
            const liveSource = sourceId
              ? nextBasic.find((item) => item.id === sourceId)
              : undefined;
            if (liveSource) {
              const shared = shareCanvasTextForDuplicate(liveSource, pasted);
              nextBasic = nextBasic.map((item) =>
                item.id === liveSource.id ? shared.source : item,
              );
              appended.push(shared.duplicate);
              continue;
            }
          }
          appended.push(pasted);
        }
        basicNodesRef.current = [...nextBasic, ...appended];
        setBasicNodes(basicNodesRef.current);
      }
      if (materialized.images.length > 0) {
        setImages((current) => [
          ...(Array.isArray(current) ? current : []),
          ...materialized.images,
        ]);
      }
      if (materialized.imageGroups.length > 0) {
        setImageGroups((current) => [
          ...(Array.isArray(current) ? current : []),
          ...materialized.imageGroups,
        ]);
      }
      if (materialized.instances.length > 0) {
        for (const [draftId, draft] of Object.entries(materialized.taskDrafts)) {
          updateDraft(draftId, draft);
        }
        persistInstances([...instancesRef.current, ...materialized.instances]);
      }
      if (materialized.edges.length > 0) {
        setEdges((current) => [
          ...(Array.isArray(current) ? current : []),
          ...(materialized.edges as CanvasEdge[]),
        ]);
      }
    });
    if (!options?.suppressFocus && materialized.createdIds.length > 0) {
      flowApiRef.current?.activateNodes(materialized.createdIds);
    }
    return {
      createdIds: materialized.createdIds,
      nextSnapshot: materialized.nextSnapshot,
    };
  }

  function resolveDownloadTargetForNode(
    nodeId: string,
  ): { url: string; fileName: string; nodeId: string } | null {
    const img = images.find((item) => item.id === nodeId);
    if (img?.path) {
      const leaf = img.path.split("/").pop() || `${img.id}.png`;
      return { url: projectFileUrl(img.path), fileName: leaf, nodeId };
    }
    const basic = basicNodes.find((item) => item.id === nodeId);
    if (basic) {
      const filePath =
        basic.projectFilePath ||
        basic.videoResults?.find((v) => v.id === basic.activeVideoResultId)?.path ||
        basic.videoTask?.path ||
        (basic.artifact?.resource.kind === "project-file"
          ? basic.artifact.resource.path
          : undefined) ||
        basic.generation?.previewPath;
      if (filePath) {
        const leaf = filePath.split("/").pop() || `${basic.title || basic.id}.bin`;
        return { url: projectFileUrl(filePath), fileName: leaf, nodeId };
      }
    }
    return null;
  }

  async function batchSaveNodesToLibrary(nodeIds: readonly string[]) {
    const host = canvasHostRef.current;
    if (!host || nodeIds.length === 0) return;
    let saved = 0;
    let skipped = 0;
    for (const nodeId of nodeIds) {
      try {
        await new Promise<void>((resolve, reject) => {
          host.dispatchEvent(
            new CustomEvent("canvas:save-resource", {
              bubbles: true,
              detail: {
                nodeId,
                resolve: () => resolve(),
                reject: (err: unknown) => reject(err),
              },
            }),
          );
        });
        saved += 1;
      } catch {
        skipped += 1;
      }
    }
    if (saved > 0) {
      notifyCanvasToast(
        canvasLocale === "en"
          ? skipped > 0
            ? `Saved ${saved} item(s) to library (${skipped} skipped)`
            : `Saved ${saved} item(s) to library`
          : skipped > 0
            ? `已存 ${saved} 项到资料库（${skipped} 项暂无可保存内容）`
            : `已将 ${saved} 项存入资料库`,
        "success",
      );
    } else {
      notifyCanvasToast(
        canvasLocale === "en"
          ? "No saveable content in selected cards"
          : "选中卡片暂无可存入资料库的内容",
        "error",
      );
    }
  }

  async function batchDownloadNodes(nodeIds: readonly string[]) {
    const targets = nodeIds
      .map((id) => resolveDownloadTargetForNode(id))
      .filter((item): item is { url: string; fileName: string; nodeId: string } => Boolean(item));
    if (targets.length === 0) {
      notifyCanvasToast(
        canvasLocale === "en"
          ? "No downloadable files in selected cards"
          : "选中卡片暂无可下载的文件",
        "error",
      );
      return;
    }
    let count = 0;
    for (const target of targets) {
      try {
        if (uiHost?.downloadResource) {
          await uiHost.downloadResource(target);
        } else {
          const anchor = document.createElement("a");
          anchor.href = target.url;
          anchor.download = target.fileName;
          anchor.rel = "noopener noreferrer";
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
        }
        count += 1;
      } catch {
        // continue remaining downloads
      }
    }
    if (count > 0) {
      notifyCanvasToast(
        canvasLocale === "en"
          ? `Started downloading ${count} file(s)`
          : `已开始下载 ${count} 个文件`,
        "success",
      );
    }
  }

  function getOrganizationMemberMetrics(group: OrganizationGroup) {
    const measured = flowApiRef.current?.getMeasuredSizes?.() ?? new Map();
    const sizeMap = new Map<string, { width: number; height: number }>();
    const boxMap = new Map<
      string,
      { id: string; x: number; y: number; width: number; height: number }
    >();
    const flowById = new Map(flowNodes.map((n) => [n.id, n]));
    for (const id of group.memberIds) {
      const flowNode = flowById.get(id);
      const size = measured.get(id);
      const width =
        size?.width ??
        flowNode?.measured?.width ??
        flowNode?.width ??
        Number(flowNode?.style?.width) ??
        320;
      const height =
        size?.height ??
        flowNode?.measured?.height ??
        flowNode?.height ??
        Number(flowNode?.style?.height) ??
        200;
      const safeW = Number.isFinite(width) && width > 0 ? width : 320;
      const safeH = Number.isFinite(height) && height > 0 ? height : 200;
      sizeMap.set(id, { width: safeW, height: safeH });
      boxMap.set(id, {
        id,
        x: flowNode?.position.x ?? group.x,
        y: flowNode?.position.y ?? group.y,
        width: safeW,
        height: safeH,
      });
    }
    return { sizeMap, boxMap };
  }

  function applyOrganizationTableGroup(nextGroup: OrganizationGroup) {
    const { sizeMap, boxMap } = getOrganizationMemberMetrics(nextGroup);
    const laidOut = computeOrganizationTableLayout(nextGroup, sizeMap, boxMap);
    history.run(() => {
      if (laidOut.positions.length > 0) {
        onNodePositionsCommit(laidOut.positions);
      }
      setOrganizationGroups((current) =>
        current.map((item) => (item.id === nextGroup.id ? laidOut.group : item)),
      );
    });
  }

  function setOrganizationGroupLayoutMode(
    group: OrganizationGroup,
    mode: OrganizationGroupLayoutMode,
  ) {
    if (mode === "table") {
      applyOrganizationTableGroup({ ...group, layoutMode: "table" });
      return;
    }
    history.run(() => {
      setOrganizationGroups((current) =>
        current.map((item) =>
          item.id === group.id ? { ...item, layoutMode: "free", rows: undefined } : item,
        ),
      );
    });
  }

  function reorderOrganizationGroupRowAt(
    group: OrganizationGroup,
    fromIndex: number,
    toIndex: number,
  ) {
    const reordered = reorderOrganizationGroupRow(group, fromIndex, toIndex);
    if (reordered === group) return;
    applyOrganizationTableGroup(reordered);
  }

  function addOrganizationGroupRowAction(group: OrganizationGroup) {
    const withRow = addOrganizationGroupRow(group);
    applyOrganizationTableGroup(withRow);
  }

  function removeOrganizationGroupEmptyRow(group: OrganizationGroup, rowId: string) {
    const pruned = removeOrganizationGroupRow(group, rowId);
    if (pruned === group) return;
    applyOrganizationTableGroup(pruned);
  }

  function arrangeOrganizationGroup(group: OrganizationGroup, mode: "grid" | "row" | "column") {
    const measured = flowApiRef.current?.getMeasuredSizes?.() ?? new Map();
    const boxes: Array<{ id: string; x: number; y: number; width: number; height: number }> = [];
    for (const id of group.memberIds) {
      const flowNode = flowNodes.find((item) => item.id === id);
      if (!flowNode) continue;
      const size = measured.get(id);
      const width =
        size?.width ??
        flowNode.measured?.width ??
        flowNode.width ??
        Number(flowNode.style?.width) ??
        320;
      const height =
        size?.height ??
        flowNode.measured?.height ??
        flowNode.height ??
        Number(flowNode.style?.height) ??
        240;
      boxes.push({
        id,
        x: flowNode.position.x,
        y: flowNode.position.y,
        width: Number.isFinite(width) && width > 0 ? width : 320,
        height: Number.isFinite(height) && height > 0 ? height : 240,
      });
    }
    if (boxes.length < 2) return;
    const arranged = computeAlignedNodePositions(boxes, mode, { gap: 24 });
    if (arranged.length === 0) return;
    const sizeById = new Map(boxes.map((b) => [b.id, b]));
    const fitted = fitGroupBounds(
      arranged.map((pos) => {
        const box = sizeById.get(pos.id)!;
        return { x: pos.x, y: pos.y, width: box.width, height: box.height };
      }),
      20,
    );
    history.run(() => {
      onNodePositionsCommit(arranged);
      if (fitted) {
        setOrganizationGroups((current) =>
          current.map((item) =>
            item.id === group.id
              ? {
                  ...item,
                  x: fitted.x,
                  y: fitted.y,
                  width: fitted.width,
                  height: fitted.height,
                }
              : item,
          ),
        );
      }
    });
  }

  function arrangeImageGroup(groupId: string, mode: "grid" | "row" | "column") {
    const group = imageGroups.find((item) => item.id === groupId);
    if (!group) return;
    const measured = flowApiRef.current?.getMeasuredSizes?.() ?? new Map();
    const members = imagesRef.current.filter((image) => group.memberIds.includes(image.id));
    if (members.length < 2) return;
    const boxes = members.map((image) => {
      const size =
        measured.get(image.id) ?? getImageDisplaySize(image.naturalWidth, image.naturalHeight);
      const width = Number.isFinite(size.width) && size.width > 0 ? size.width : 240;
      const height = Number.isFinite(size.height) && size.height > 0 ? size.height : 240;
      return {
        id: image.id,
        x: image.x,
        y: image.y,
        width,
        height,
      };
    });
    const arranged = computeAlignedNodePositions(boxes, mode, { gap: 16 });
    if (arranged.length === 0) return;
    const minX = Math.min(...arranged.map((p) => p.x));
    const minY = Math.min(...arranged.map((p) => p.y));
    const pad = 16;
    const normalized = new Map(
      arranged.map((pos) => [
        pos.id,
        { x: Math.round(pos.x - minX + pad), y: Math.round(pos.y - minY + pad) },
      ]),
    );
    const sizeById = new Map(boxes.map((b) => [b.id, b]));
    let maxRight = 220;
    let maxBottom = 140;
    for (const [id, pos] of normalized) {
      const box = sizeById.get(id);
      if (!box) continue;
      maxRight = Math.max(maxRight, pos.x + box.width + pad);
      maxBottom = Math.max(maxBottom, pos.y + box.height + pad);
    }
    history.run(() => {
      setImages((current) =>
        current.map((image) => {
          const nextPos = normalized.get(image.id);
          return nextPos ? { ...image, x: nextPos.x, y: nextPos.y } : image;
        }),
      );
      setImageGroups((current) =>
        current.map((item) =>
          item.id === groupId
            ? {
                ...item,
                layoutMode: "free",
                width: Math.round(maxRight),
                height: Math.round(maxBottom),
              }
            : item,
        ),
      );
    });
  }

  async function pickImageForBasicNode(id: string, file: File) {
    const source = basicNodesRef.current.find((item) => item.id === id);
    if (!source) return;
    const added = await addImagesFromFiles([file], { x: source.x, y: source.y });
    if (added) removeBasicNode(id);
  }

  function duplicateInstance(
    ...args: Parameters<typeof duplicateInstanceImpl>
  ): ReturnType<typeof duplicateInstanceImpl> {
    return history.run(() => duplicateInstanceImpl(...args));
  }

  /**
   * 复制一张能力卡（方案 / 视觉 / 视频），连同卡内那份草稿一起。
   *
   * 草稿才是用户真正配出来的东西——提示词、模型、比例、分辨率、附件、流程参数
   * 全在 taskDrafts[instanceId] 里，只克隆 instance 会得到一张空壳。所以这里
   * 一并把草稿按新 id 写一份。
   *
   * 有两类字段必须丢掉，否则副本会被当成原卡：
   *   - imageTaskId / activeImageTasks / visualRequestId：在途生成任务的回执
   *     地址，继承会让副本一直显示「生成中」，或把结果同时写进两张卡。
   *   - visualPhase：跟着上面那批任务走，一并回到 idle。
   *
   * 附件整份带走，但连线带来的那些（attachment.sourceNodeId 有值）会在下一轮
   * 连线同步里被自动摘掉——副本身上没有那条连线，留着就是悬空引用。用户手动
   * 传的附件没有 sourceNodeId，不受影响。这是期望行为，不是丢数据。
   */
  function duplicateInstanceImpl(instance: CanvasInstance) {
    const source = instancesRef.current.find((item) => item.id === instance.id);
    if (!source) return;
    const duplicate: CanvasInstance = {
      ...source,
      id: `${source.kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      x: source.x + 36,
      y: source.y + 36,
    };
    const sourceDraft = safeTaskDrafts[source.id];
    if (sourceDraft) {
      const {
        imageTaskId: _imageTaskId,
        activeImageTasks: _activeImageTasks,
        visualRequestId: _visualRequestId,
        visualPhase: _visualPhase,
        ...draftConfig
      } = sourceDraft;
      updateDraft(duplicate.id, {
        ...draftConfig,
        attachments: [...(sourceDraft.attachments || [])],
        ...(sourceDraft.planParameters
          ? { planParameters: { ...sourceDraft.planParameters } }
          : {}),
        ...(sourceDraft.models ? { models: [...sourceDraft.models] } : {}),
        ...(sourceDraft.imageRatios ? { imageRatios: [...sourceDraft.imageRatios] } : {}),
      });
    }
    persistInstances([...instancesRef.current, duplicate]);
    flowApiRef.current?.activateNode(duplicate.id);
  }

  function onNodeRemove(
    ...args: Parameters<typeof onNodeRemoveImpl>
  ): ReturnType<typeof onNodeRemoveImpl> {
    return history.run(() => onNodeRemoveImpl(...args));
  }

  function onNodeRemoveImpl(instance: CanvasInstance) {
    const removedIds = new Set([
      instance.id,
      creativeNodeId(instance.id),
      topicNodeId(instance.id),
      articleNodeId(instance.id),
      evaluationNodeId(instance.id, "creative"),
      evaluationNodeId(instance.id, "topic"),
      evaluationNodeId(instance.id, "product_sentence"),
      evaluationNodeId(instance.id, "plan"),
    ]);
    persistInstances(instancesRef.current.filter((item) => item.id !== instance.id));
    setImages((current) =>
      (Array.isArray(current) ? current : []).filter(
        (image) => !(image.sourceInstanceId === instance.id && image.embeddedInSource),
      ),
    );
    setEdges((current) =>
      (Array.isArray(current) ? current : []).filter(
        (edge) => !removedIds.has(edge.source) && !removedIds.has(edge.target),
      ),
    );
    delete creativePositionsRef.current[creativeNodeId(instance.id)];
    delete topicPositionsRef.current[topicNodeId(instance.id)];
    for (const id of Object.keys(productPositionsRef.current)) {
      if (
        id === productNodeId(instance.id) ||
        id.startsWith(`${productNodeId(instance.id)}-round-`)
      ) {
        delete productPositionsRef.current[id];
      }
    }
    delete articlePositionsRef.current[articleNodeId(instance.id)];
    for (const stage of ["creative", "topic", "product_sentence", "plan"] as const) {
      delete evaluationPositionsRef.current[evaluationNodeId(instance.id, stage)];
    }
    pruneEmptyOrgGroupsForRemovedIds([...removedIds]);
  }

  function showImageToast(_id: string, message: string) {
    notifyCanvasToast(message);
  }

  async function uploadImageFile(file: File, _instanceId = "canvas-assets") {
    const context = getCanvasHostContext();
    const uploaded = await uploadCanvasAttachment(file, context);
    return { ...uploaded, src: projectFileUrl(uploaded.path, context) };
  }

  async function probeImageSize(src: string) {
    return new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve({ width: img.naturalWidth || 320, height: img.naturalHeight || 240 });
      img.onerror = () => resolve({ width: 320, height: 240 });
      img.src = src;
    });
  }

  async function addImagesFromFiles(files: File[], flowPosition: { x: number; y: number }) {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (!imageFiles.length) return false;
    try {
      const staged: Array<{
        uploaded: Awaited<ReturnType<typeof uploadImageFile>>;
        size: { width: number; height: number };
        display: { width: number; height: number };
      }> = [];
      for (const file of imageFiles) {
        const uploaded = await uploadImageFile(file);
        const size = await probeImageSize(uploaded.src);
        staged.push({
          uploaded,
          size,
          display: getImageDisplaySize(size.width, size.height),
        });
      }
      const positions = placeBatchCardsInGrid({
        origin: flowPosition,
        items: staged.map((entry) => entry.display),
        obstacles: collectVisibleCanvasObstacles(buildChildPlacementScene()),
        avoidSingleOverlap: true,
      });
      const created: WorkbenchImage[] = staged.map((entry, index) => ({
        id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        src: entry.uploaded.src,
        path: entry.uploaded.path,
        name: entry.uploaded.name,
        x: positions[index]?.x ?? flowPosition.x,
        y: positions[index]?.y ?? flowPosition.y,
        naturalWidth: entry.size.width,
        naturalHeight: entry.size.height,
        chatSyncZone: "moodboard",
      }));
      history.run(() =>
        setImages((current) => [...(Array.isArray(current) ? current : []), ...created]),
      );
      return true;
    } catch (error) {
      dispatchLoomToast({
        tone: "error",
        message: humanizeErrorMessage(error, shell.errors.imageUploadFailed),
      });
      return false;
    }
  }

  async function addDroppedFilesToCanvas(
    files: File[],
    flowPosition: { x: number; y: number },
    targetId?: string,
  ) {
    if (!files.length) return false;
    const context = getCanvasHostContext();
    const staged: Array<
      | { kind: "image"; width: number; height: number; node: WorkbenchImage }
      | { kind: "basic"; width: number; height: number; node: CanvasBasicNode }
    > = [];

    try {
      for (const file of files) {
        const modality = classifyImportableFile(file.type, file.name);
        if (!modality) continue;

        if (modality === "image") {
          const uploaded = await uploadImageFile(file);
          const size = await probeImageSize(uploaded.src);
          const display = getImageDisplaySize(size.width, size.height);
          staged.push({
            kind: "image",
            width: display.width,
            height: display.height,
            node: {
              id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              src: uploaded.src,
              path: uploaded.path,
              name: uploaded.name,
              x: flowPosition.x,
              y: flowPosition.y,
              naturalWidth: size.width,
              naturalHeight: size.height,
              chatSyncZone: "moodboard",
            },
          });
        } else if (modality === "video") {
          const uploaded = await uploadCanvasAttachment(file, context);
          const frame = getVideoFrameSize();
          const nodeId = `basic-video-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const baseTitle =
            file.name.replace(/\.[^/.]+$/, "").trim() ||
            canvasNodeDefaultTitle(canvasLocale, "video");
          staged.push({
            kind: "basic",
            width: frame.width,
            height: frame.height,
            node: {
              id: nodeId,
              kind: "video",
              chatSyncZone: "moodboard",
              x: flowPosition.x,
              y: flowPosition.y,
              width: frame.width,
              height: frame.height,
              title: baseTitle,
              projectFilePath: uploaded.path,
              sourceMime: uploaded.mimeType || file.type || "video/mp4",
              activeVideoResultId: nodeId,
              videoResults: [
                {
                  id: nodeId,
                  path: uploaded.path,
                  createdAt: Date.now(),
                  model: "upload",
                  aspect: "16:9",
                  length: 5,
                  resolution: "720p",
                },
              ],
            },
          });
        } else if (modality === "page") {
          const [uploaded, htmlText] = await Promise.all([
            uploadCanvasAttachment(file, context),
            file.text(),
          ]);
          const nodeId = `basic-page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const baseTitle =
            file.name.replace(/\.[^/.]+$/, "").trim() ||
            canvasNodeDefaultTitle(canvasLocale, "page", "html");
          staged.push({
            kind: "basic",
            width: HTML_PAGE_CARD_SIZE.width,
            height: HTML_PAGE_CARD_SIZE.height,
            node: {
              id: nodeId,
              kind: "page",
              chatSyncZone: "moodboard",
              artifactFormat: "html",
              x: flowPosition.x,
              y: flowPosition.y,
              width: HTML_PAGE_CARD_SIZE.width,
              height: HTML_PAGE_CARD_SIZE.height,
              title: baseTitle,
              projectFilePath: uploaded.path,
              text: htmlText,
            },
          });
        } else if (modality === "pdf") {
          const uploaded = await uploadCanvasAttachment(file, context);
          const nodeId = `basic-text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const baseTitle =
            file.name.replace(/\.[^/.]+$/, "").trim() ||
            (canvasLocale === "en" ? "PDF Document" : "PDF 文档");
          staged.push({
            kind: "basic",
            width: TEXT_CARD_DEFAULT_WIDTH,
            height: TEXT_CARD_DEFAULT_HEIGHT,
            node: {
              id: nodeId,
              kind: "text",
              chatSyncZone: "moodboard",
              x: flowPosition.x,
              y: flowPosition.y,
              width: TEXT_CARD_DEFAULT_WIDTH,
              height: TEXT_CARD_DEFAULT_HEIGHT,
              title: baseTitle,
              projectFilePath: uploaded.path,
              sourceMime: "application/pdf",
              text: "",
            },
          });
        } else if (modality === "figma") {
          if (uiHost?.importFigmaPayload) {
            const isZh = canvasLocale !== "en";
            dispatchLoomToast({
              tone: "info",
              message: isZh ? "正在解析 Figma 文件…" : "Importing Figma file…",
            });
            const base64 = await encodeFileToBase64(file);
            const result = await uiHost.importFigmaPayload({
              filename: file.name,
              base64,
              source: "offline-fig",
            });
            if (result) {
              staged.push(buildStagedFigmaCanvasEntry(result, flowPosition));
            }
          }
        } else if (modality === "audio") {
          const uploaded = await uploadCanvasAttachment(file, context);
          const nodeId = `basic-audio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const baseTitle =
            file.name.replace(/\.[^/.]+$/, "").trim() ||
            canvasNodeDefaultTitle(canvasLocale, "audio");
          staged.push({
            kind: "basic",
            width: 340,
            height: 168,
            node: {
              id: nodeId,
              kind: "audio",
              chatSyncZone: "moodboard",
              x: flowPosition.x,
              y: flowPosition.y,
              width: 340,
              height: 168,
              title: baseTitle,
              projectFilePath: uploaded.path,
              sourceMime: uploaded.mimeType || file.type || "audio/mpeg",
            },
          });
        } else if (modality === "table") {
          const [uploaded, bytes] = await Promise.all([
            uploadCanvasAttachment(file, context),
            file.arrayBuffer().then((buf) => new Uint8Array(buf)),
          ]);
          const nodeId = `basic-table-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const baseTitle =
            file.name.replace(/\.[^/.]+$/, "").trim() ||
            canvasNodeDefaultTitle(canvasLocale, "table");
          const tableData = (await parseSpreadsheetBytes(bytes, file.name, file.type)) ?? {
            columns: [canvasLocale === "en" ? "Notice" : "提示"],
            rows: [
              [
                canvasLocale === "en"
                  ? "Could not extract previewable rows from this spreadsheet (it may be encrypted or empty). The original file is saved — download it or ask AI to inspect it."
                  : "未能从该表格中提取可展示的数据（可能已加密或为空），原文件已保存，可点击下载或发给 AI 分析。",
              ],
            ],
          };
          const wideTable = tableData.columns.length >= 4 || (tableData.sheets?.length ?? 0) > 1;
          const width = wideTable ? 520 : 460;
          const height = wideTable ? 360 : 320;
          staged.push({
            kind: "basic",
            width,
            height,
            node: {
              id: nodeId,
              kind: "table",
              chatSyncZone: "moodboard",
              x: flowPosition.x,
              y: flowPosition.y,
              width,
              height,
              title: baseTitle,
              projectFilePath: uploaded.path,
              sourceMime: uploaded.mimeType || file.type || "text/csv",
              tableData,
            },
          });
        } else {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const isWordDoc = isWordDocumentFile(file.type, file.name);
          const docxMediaPrefix = `docx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          let docxImgSeq = 0;
          const [markdown, uploadedWord] = await Promise.all([
            extractMarkdownFromBytes(bytes, file.name, file.type, {
              resolveImageUrl: isWordDoc
                ? async (img) => {
                    const ext = img.fileName.split(".").pop()?.toLowerCase() || "png";
                    const safeName = `${docxMediaPrefix}-${++docxImgSeq}.${ext}`;
                    const imgFile = new File([img.bytes as BlobPart], safeName, {
                      type: img.mimeType,
                    });
                    const uploaded = await uploadCanvasAttachment(imgFile, context);
                    return projectFileUrl(uploaded.path, context);
                  }
                : undefined,
            }),
            isWordDoc ? uploadCanvasAttachment(file, context) : Promise.resolve(null),
          ]);
          const nodeId = `basic-text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const baseTitle =
            file.name.replace(/\.[^/.]+$/, "").trim() ||
            canvasNodeDefaultTitle(canvasLocale, "text");
          staged.push({
            kind: "basic",
            width: TEXT_CARD_DEFAULT_WIDTH,
            height: TEXT_CARD_DEFAULT_HEIGHT,
            node: {
              id: nodeId,
              kind: "text",
              chatSyncZone: "moodboard",
              x: flowPosition.x,
              y: flowPosition.y,
              width: TEXT_CARD_DEFAULT_WIDTH,
              height: TEXT_CARD_DEFAULT_HEIGHT,
              title: baseTitle,
              ...(uploadedWord
                ? {
                    projectFilePath: uploadedWord.path,
                    sourceMime: uploadedWord.mimeType || file.type,
                  }
                : {}),
              text: markdown,
            },
          });
        }
      }

      if (!staged.length) return false;
      if (getCanvasHostContext().projectId !== context.projectId)
        throw new Error(shell.errors.projectSwitched);
      const scene = buildChildPlacementScene();
      // Recheck the target after upload. It may have been removed while reading files.
      const target =
        targetId && staged.every((entry) => entry.kind === "image")
          ? resolveVisibleParentAnchor(scene, targetId)
          : null;
      const positions = placeBatchCardsInGrid({
        origin: target
          ? {
              x: target.x - CHILD_CARD_GAP_X - Math.max(...staged.map((entry) => entry.width)),
              y: target.y,
            }
          : flowPosition,
        maxColumns: target ? 1 : undefined,
        avoidSingleOverlap: Boolean(target),
        items: staged,
        obstacles: collectVisibleCanvasObstacles(scene),
      });
      const createdImages: WorkbenchImage[] = [];
      const createdBasicNodes: CanvasBasicNode[] = [];
      staged.forEach((entry, index) => {
        const pos = positions[index] ?? flowPosition;
        if (entry.kind === "image") {
          createdImages.push({ ...entry.node, x: pos.x, y: pos.y });
        } else {
          createdBasicNodes.push({ ...entry.node, x: pos.x, y: pos.y });
        }
      });

      history.run(() => {
        if (createdImages.length) {
          setImages((current) => [...(Array.isArray(current) ? current : []), ...createdImages]);
        }
        if (target && targetId) {
          setEdges((current) => [
            ...current,
            ...createdImages.map(({ id }) => ({
              id: `e-${id}-${targetId}`,
              source: id,
              target: targetId,
            })),
          ]);
        }
        if (createdBasicNodes.length) {
          setBasicNodes((current) => [
            ...(Array.isArray(current) ? current : []),
            ...createdBasicNodes,
          ]);
        }
      });
      return true;
    } catch (error) {
      dispatchLoomToast({
        tone: "error",
        message: humanizeErrorMessage(error, shell.errors.imageUploadFailed),
      });
      return false;
    }
  }

  function addPersonalAssetTemplateToCanvas(
    file: ProjectFileDragPayload,
    flowPosition: { x: number; y: number },
  ) {
    const source = file.sourceAsset;
    const template = source?.template;
    if (!source || !template) return false;

    const title = source.name || file.name.split("/").pop() || file.name;
    const prompt = template.prompt.trim();
    if (source.kind === "slides" || template.type === "Slides") {
      const nodeId = addBasicNode(
        "page",
        "presentation",
        { x: flowPosition.x - 320, y: flowPosition.y - 180 },
        "none",
      );
      patchBasicNode(nodeId, {
        title,
        text: prompt,
        presentationOptions: {
          length: "standard",
          template: template.id,
          templateTitle: title,
          templateDescription: source.description,
          templateReferencePath: template.referencePath,
          templatePrompt: prompt,
        },
      });
      return true;
    }

    if (
      source.kind === "webpage" ||
      source.kind === "motion" ||
      template.type === "Prototype" ||
      template.type === "HyperFrames"
    ) {
      const nodeId = addBasicNode(
        "page",
        "html",
        { x: flowPosition.x - 260, y: flowPosition.y - 180 },
        "none",
      );
      patchBasicNode(nodeId, {
        title,
        text: prompt,
        webpageOptions: {
          template: template.id,
          templateTitle: title,
          templateDescription: source.description,
          templateReferencePath: template.referencePath,
          templatePrompt: prompt,
        },
      });
      return true;
    }

    const instanceKind: InstanceKind | null =
      source.kind === "image" || template.type === "Image"
        ? "visual"
        : source.kind === "video" || template.type === "Video"
          ? "video"
          : null;
    if (!instanceKind) return false;
    const placed = placeWithoutOverlap(flowPosition.x - 180, flowPosition.y - 120);
    const instance: CanvasInstance = {
      id: `${instanceKind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: instanceKind,
      x: placed.x,
      y: placed.y,
      label: title,
    };
    history.run(() => persistInstances([...instancesRef.current, instance]));
    updateDraft(instance.id, {
      text: prompt,
      attachments: [],
      ...(instanceKind === "visual" ? { rawPrompt: true } : {}),
    });
    flowApiRef.current?.activateNode(instance.id);
    return true;
  }

  async function addProjectFileToCanvas(
    file: ProjectFileDragPayload,
    flowPosition: { x: number; y: number },
    referenceTargetId?: string,
    shouldApply: () => boolean = () => true,
    autoPlace = false,
  ) {
    if (file.projectId !== getCanvasHostContext().projectId) {
      dispatchLoomToast({ tone: "error", message: shell.errors.onlyProjectFiles });
      return false;
    }
    const targetExists = () =>
      shouldApply() &&
      (!referenceTargetId || basicNodesRef.current.some((node) => node.id === referenceTargetId));
    if (!targetExists()) return false;
    const resolveCardSlot = (
      width: number,
      height: number,
      fallbackX: number,
      fallbackY: number,
    ): { x: number; y: number; inViewport?: boolean } => {
      if (autoPlace && !referenceTargetId) {
        const slot = currentViewportPlacementWithVisibility(width, height);
        if (slot) return slot;
      }
      return { x: fallbackX, y: fallbackY };
    };
    const finish = (sourceId: string, inViewport?: boolean) => {
      if (!referenceTargetId) {
        flowApiRef.current?.activateNode(sourceId);
        revealCardIfOutOfView(sourceId, inViewport);
        return;
      }
      setEdges((current) => {
        if (current.some((edge) => edge.source === sourceId && edge.target === referenceTargetId))
          return current;
        const next = [
          ...current,
          { id: `e-${sourceId}-${referenceTargetId}`, source: sourceId, target: referenceTargetId },
        ];
        edgesRef.current = next;
        return next;
      });
      flowApiRef.current?.activateNode(referenceTargetId);
    };
    try {
      if (referenceTargetId) {
        // Unified rule: composer `+` attaches a pure local reference chip without
        // spawning cards or edges on the canvas (matching Image & Video cards).
        const title =
          file.sourceAsset?.name || file.title?.trim() || file.name.split("/").pop() || file.name;
        const inferredMime = (() => {
          const explicit = file.mime?.trim();
          if (explicit) return explicit;
          if (file.kind === "image" || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(file.name)) {
            if (/\.png$/i.test(file.name)) return "image/png";
            if (/\.webp$/i.test(file.name)) return "image/webp";
            if (/\.gif$/i.test(file.name)) return "image/gif";
            if (/\.svg$/i.test(file.name)) return "image/svg+xml";
            return "image/jpeg";
          }
          if (file.kind === "video" || /\.(mp4|mov|webm|mkv)$/i.test(file.name)) return "video/mp4";
          if (/\.(mp3|wav|m4a|aac|ogg)$/i.test(file.name)) return "audio/mpeg";
          if (file.kind === "pdf" || /\.pdf$/i.test(file.name)) return "application/pdf";
          if (/\.html?$/i.test(file.name)) return "text/html";
          if (/\.json$/i.test(file.name)) return "application/json";
          return "text/markdown";
        })();
        const localRef: CanvasLinkedAttachment = {
          name: title,
          path: file.name,
          size: 0,
          mimeType: inferredMime,
          sourceNodeId: "",
        };
        if (!targetExists()) return false;
        history.run(() => {
          const next = basicNodesRef.current.map((node) => {
            if (node.id !== referenceTargetId) return node;
            const currentLocal = node.localAttachments ?? [];
            if (currentLocal.some((entry) => entry.path === localRef.path)) return node;
            return { ...node, localAttachments: [...currentLocal, localRef] };
          });
          basicNodesRef.current = next;
          setBasicNodes(next);
        });
        flowApiRef.current?.activateNode(referenceTargetId);
        return true;
      }
      if (!referenceTargetId && addPersonalAssetTemplateToCanvas(file, flowPosition)) return true;
      const title =
        file.sourceAsset?.name || file.title?.trim() || file.name.split("/").pop() || file.name;
      if (/\.storyboard\.json$/i.test(file.name) || file.kind === "video") {
        const script = /\.storyboard\.json$/i.test(file.name);
        let storyboard;
        if (script) {
          const response = await fetch(projectFileUrl(file.name));
          if (!response.ok) throw new Error(shell.errors.readStoryboardFailed);
          storyboard = parseSavedStoryboardPlan(await response.text());
        }
        const slotW = script ? 560 : 480;
        const slotH = script ? 380 : 300;
        const slot = resolveCardSlot(slotW, slotH, flowPosition.x - 240, flowPosition.y - 80);
        const node: CanvasBasicNode = {
          id: `basic-${script ? "storyboard" : "video"}-${crypto.randomUUID()}`,
          kind: script ? "storyboard" : "video",
          title,
          x: slot.x,
          y: slot.y,
          projectFilePath: file.name,
          sourceMime: file.mime,
          ...(storyboard
            ? { storyboard, storyboardEntryMode: "edit" as const }
            : {
                width: 480,
                height: 300,
                videoTask: {
                  id: `import-${crypto.randomUUID()}`,
                  status: "done" as const,
                  path: file.name,
                },
              }),
        };
        if (!targetExists()) return false;
        history.run(() => {
          basicNodesRef.current = [...basicNodesRef.current, node];
          setBasicNodes(basicNodesRef.current);
          finish(node.id, slot.inViewport);
        });
        return true;
      }
      if (file.kind === "pdf" || file.mime === "application/pdf" || /\.pdf$/i.test(file.name)) {
        const slot = resolveCardSlot(
          TEXT_CARD_DEFAULT_WIDTH,
          TEXT_CARD_DEFAULT_HEIGHT,
          flowPosition.x - TEXT_CARD_DEFAULT_WIDTH / 2,
          flowPosition.y - 60,
        );
        const node: CanvasBasicNode = {
          id: `basic-text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          kind: "text",
          x: slot.x,
          y: slot.y,
          width: TEXT_CARD_DEFAULT_WIDTH,
          height: TEXT_CARD_DEFAULT_HEIGHT,
          title:
            title.replace(/\.pdf$/i, "").trim() ||
            (canvasLocale === "en" ? "PDF Document" : "PDF 文档"),
          projectFilePath: file.name,
          sourceMime: "application/pdf",
          text: "",
        };
        if (!targetExists()) return false;
        history.run(() => {
          basicNodesRef.current = [...basicNodesRef.current, node];
          setBasicNodes(basicNodesRef.current);
          finish(node.id, slot.inViewport);
        });
        return true;
      }
      if (isSpreadsheetFile(file.mime, file.name)) {
        const response = await fetch(projectFileUrl(file.name));
        if (!response.ok) throw new Error(shell.errors.readTitleFailed(title, response.status));
        const bytes = new Uint8Array(await response.arrayBuffer());
        const tableData = (await parseSpreadsheetBytes(bytes, file.name, file.mime)) ?? {
          columns: [canvasLocale === "en" ? "Notice" : "提示"],
          rows: [
            [
              canvasLocale === "en"
                ? "Could not extract previewable rows from this spreadsheet (it may be encrypted or empty). The original file is saved — download it or ask AI to inspect it."
                : "未能从该表格中提取可展示的数据（可能已加密或为空），原文件已保存，可点击下载或发给 AI 分析。",
            ],
          ],
        };
        const wideTable = tableData.columns.length >= 4 || (tableData.sheets?.length ?? 0) > 1;
        const w = wideTable ? 520 : 460;
        const h = wideTable ? 360 : 320;
        const slot = resolveCardSlot(w, h, flowPosition.x - w / 2, flowPosition.y - h / 2);
        const node: CanvasBasicNode = {
          id: `basic-table-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          kind: "table",
          x: slot.x,
          y: slot.y,
          width: w,
          height: h,
          title:
            title.replace(/\.(?:xlsx|xlsm|xls|csv|tsv)$/i, "").trim() ||
            canvasNodeDefaultTitle(canvasLocale, "table"),
          projectFilePath: file.name,
          sourceMime:
            file.mime ||
            (/\.xlsx$/i.test(file.name)
              ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              : /\.xls$/i.test(file.name)
                ? "application/vnd.ms-excel"
                : "text/csv"),
          tableData,
        };
        if (!targetExists()) return false;
        history.run(() => {
          basicNodesRef.current = [...basicNodesRef.current, node];
          setBasicNodes(basicNodesRef.current);
          finish(node.id, slot.inViewport);
        });
        return true;
      }
      if (isWordDocumentFile(file.mime, file.name)) {
        const context = getCanvasHostContext();
        const response = await fetch(projectFileUrl(file.name, context));
        if (!response.ok) throw new Error(shell.errors.readTitleFailed(title, response.status));
        const bytes = new Uint8Array(await response.arrayBuffer());
        const docxMediaPrefix = `docx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        let docxImgSeq = 0;
        const text = await extractMarkdownFromBytes(bytes, file.name, file.mime, {
          resolveImageUrl: async (img) => {
            const ext = img.fileName.split(".").pop()?.toLowerCase() || "png";
            const safeName = `${docxMediaPrefix}-${++docxImgSeq}.${ext}`;
            const imgFile = new File([img.bytes as BlobPart], safeName, {
              type: img.mimeType,
            });
            const uploaded = await uploadCanvasAttachment(imgFile, context);
            return projectFileUrl(uploaded.path, context);
          },
        });
        const slot = resolveCardSlot(
          TEXT_CARD_DEFAULT_WIDTH,
          TEXT_CARD_DEFAULT_HEIGHT,
          flowPosition.x - TEXT_CARD_DEFAULT_WIDTH / 2,
          flowPosition.y - 60,
        );
        const node: CanvasBasicNode = {
          id: `basic-text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          kind: "text",
          x: slot.x,
          y: slot.y,
          width: TEXT_CARD_DEFAULT_WIDTH,
          height: TEXT_CARD_DEFAULT_HEIGHT,
          title:
            title.replace(/\.(?:docx|doc|rtf)$/i, "").trim() ||
            canvasNodeDefaultTitle(canvasLocale, "text"),
          text,
          projectFilePath: file.name,
          sourceMime:
            file.mime ||
            (/\.docx$/i.test(file.name)
              ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              : /\.rtf$/i.test(file.name)
                ? "application/rtf"
                : "application/msword"),
        };
        if (!targetExists()) return false;
        history.run(() => {
          basicNodesRef.current = [...basicNodesRef.current, node];
          setBasicNodes(basicNodesRef.current);
          finish(node.id, slot.inViewport);
        });
        return true;
      }
      if (
        file.kind === "audio" ||
        /^audio\//i.test(file.mime) ||
        /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(file.name)
      ) {
        const slot = resolveCardSlot(340, 168, flowPosition.x - 170, flowPosition.y - 84);
        const node: CanvasBasicNode = {
          id: `basic-audio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          kind: "audio",
          x: slot.x,
          y: slot.y,
          width: 340,
          height: 168,
          title:
            title.replace(/\.[^/.]+$/, "").trim() || canvasNodeDefaultTitle(canvasLocale, "audio"),
          projectFilePath: file.name,
          sourceMime: file.mime || "audio/mpeg",
        };
        if (!targetExists()) return false;
        history.run(() => {
          basicNodesRef.current = [...basicNodesRef.current, node];
          setBasicNodes(basicNodesRef.current);
          finish(node.id, slot.inViewport);
        });
        return true;
      }
      if (isCanvasArtifactFile(file)) {
        const artifactDesc = {
          ...projectFileArtifactDescriptor(getCanvasHostContext().projectId, file),
          title,
        };
        const slot = resolveCardSlot(
          HTML_PAGE_CARD_SIZE.width,
          HTML_PAGE_CARD_SIZE.height,
          flowPosition.x - HTML_PAGE_CARD_SIZE.width / 2,
          flowPosition.y - HTML_PAGE_CARD_SIZE.height / 2,
        );
        history.run(() =>
          finish(
            addArtifactToCanvasImpl(artifactDesc, {
              x: slot.x + HTML_PAGE_CARD_SIZE.width / 2,
              y: slot.y + HTML_PAGE_CARD_SIZE.height / 2,
            }),
            slot.inViewport,
          ),
        );
        return true;
      }
      if (file.kind === "image") {
        const src = imageFileUrl(file.name);
        const size = await probeImageSize(src);
        const display = getImageDisplaySize(size.width, size.height);
        const slot = resolveCardSlot(display.width, display.height, flowPosition.x, flowPosition.y);
        const image: WorkbenchImage = {
          id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          src,
          path: file.name,
          name: title,
          x: slot.x,
          y: slot.y,
          naturalWidth: size.width,
          naturalHeight: size.height,
        };
        if (!targetExists()) return false;
        history.run(() => {
          setImages((current) => [...(Array.isArray(current) ? current : []), image]);
          finish(image.id, slot.inViewport);
        });
        return true;
      }

      if (file.kind === "sketch") {
        const cleanSketchTitle =
          title.replace(/\.(?:reasoning|sketch)(?:\.json)?$/i, "").trim() || shell.workflow.sketch;
        const slot = resolveCardSlot(460, 300, flowPosition.x - 230, flowPosition.y - 150);
        const node: CanvasBasicNode = {
          id: `basic-sketch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          kind: "sketch",
          title: cleanSketchTitle,
          projectFilePath: file.name,
          x: slot.x,
          y: slot.y,
          width: 460,
          height: 300,
        };
        history.run(() => {
          basicNodesRef.current = [...basicNodesRef.current, node];
          setBasicNodes(basicNodesRef.current);
          finish(node.id, slot.inViewport);
        });
        return true;
      }
      const textual =
        ["text", "code", "html"].includes(file.kind) ||
        (file.kind === "document" &&
          (/^text\//i.test(file.mime) || /\.(md|markdown|txt)$/i.test(file.name)));
      let text = "";
      if (textual) {
        const encodedPath = file.name.split("/").map(encodeURIComponent).join("/");
        const response = await projectFetch(`/text-preview/${encodedPath}?limit=120000`);
        const payload = (await response.json().catch(() => null)) as {
          text?: string;
          truncated?: boolean;
        } | null;
        if (!response.ok || typeof payload?.text !== "string") {
          throw new Error(shell.errors.readTitleFailed(title, response.status));
        }
        text = payload.text + (payload.truncated ? shell.content.truncatedCanvas : "");
      } else {
        text = shell.content.projectFileRef(file);
      }
      const kind: CanvasBasicNodeKind = file.kind === "html" ? "page" : "text";
      const nodeW = kind === "text" ? TEXT_CARD_DEFAULT_WIDTH : HTML_PAGE_CARD_SIZE.width;
      const nodeH = kind === "text" ? TEXT_CARD_DEFAULT_HEIGHT : HTML_PAGE_CARD_SIZE.height;
      const slot = resolveCardSlot(
        nodeW,
        nodeH,
        flowPosition.x - nodeW / 2,
        flowPosition.y - (kind === "text" ? 60 : nodeH / 2),
      );
      const node: CanvasBasicNode = {
        id: `basic-${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        kind,
        x: slot.x,
        y: slot.y,
        width: nodeW,
        height: nodeH,
        title,
        text,
        projectFilePath: file.name,
        sourceMime: file.mime,
      };
      if (!targetExists()) return false;
      history.run(() => {
        basicNodesRef.current = [...basicNodesRef.current, node];
        setBasicNodes(basicNodesRef.current);
        finish(node.id, slot.inViewport);
      });
      return true;
    } catch (error) {
      dispatchLoomToast({
        tone: "error",
        message: humanizeErrorMessage(error, shell.errors.cannotAddFile(file.name)),
      });
      return false;
    }
  }

  const addCollectedFileRef = React.useRef(addProjectFileToCanvas);
  React.useEffect(() => {
    const host = canvasHostRef.current;
    if (!host || !uiHost?.saveResource) return;
    const saveResource = uiHost.saveResource;
    const save = (event: Event) => {
      const detail = (event as CustomEvent).detail as {
        nodeId: string;
        resolve: (saved?: boolean | void) => void;
        reject: (error: Error) => void;
      };
      event.stopPropagation();
      const basic = basicNodesRef.current.find((n) => n.id === detail.nodeId);
      const image = imagesRef.current.find((n) => n.id === detail.nodeId);
      let input: Parameters<NonNullable<typeof uiHost.saveResource>>[0] | undefined;
      if (image)
        input = {
          name: image.name || shell.labels.boardImage,
          filename: image.name || "image.png",
          sourcePath: image.path,
          mime: "image/png",
          url: image.path ? imageFileUrl(image.path) : image.src,
        };
      else if (
        basic?.kind === "text" &&
        (basic.sourceMime?.toLowerCase() === "application/pdf" ||
          /\.pdf$/i.test(basic.projectFilePath || "")) &&
        basic.projectFilePath
      ) {
        input = {
          name: basic.title || (canvasLocale === "en" ? "PDF Document" : "PDF 文档"),
          filename: basic.projectFilePath.split("/").pop() || `${basic.title || "document"}.pdf`,
          sourcePath: basic.projectFilePath,
          mime: "application/pdf",
          url: projectFileUrl(basic.projectFilePath),
        };
      } else if (
        basic?.kind === "text" &&
        isWordDocumentFile(basic.sourceMime || "", basic.projectFilePath || "") &&
        basic.projectFilePath
      ) {
        input = {
          name: basic.title || (canvasLocale === "en" ? "Word Document" : "Word 文档"),
          filename: basic.projectFilePath.split("/").pop() || `${basic.title || "document"}.docx`,
          sourcePath: basic.projectFilePath,
          mime:
            basic.sourceMime ||
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          url: projectFileUrl(basic.projectFilePath),
        };
      } else if (basic?.kind === "text")
        input = {
          name: basic.title,
          filename: `${basic.title}.md`,
          mime: "text/plain",
          text: basic.text || "",
          kind: "text",
        };
      else if (basic?.storyboard)
        input = {
          name: basic.title,
          filename: `${basic.title}.storyboard.json`,
          mime: "application/json",
          text: JSON.stringify(basic.storyboard, null, 2),
          kind: "script",
        };
      else if (basic?.kind === "sketch") {
        const file =
          basic.projectFilePath ||
          (!basic.sketchPending ? `canvas-${basic.id}.reasoning.json` : undefined);
        if (file) {
          input = {
            name: basic.title || shell.workflow.sketch,
            filename: file.split("/").pop() || `canvas-${basic.id}.reasoning.json`,
            sourcePath: file,
            mime: "application/json",
            url: projectFileUrl(file),
          };
        }
      } else if (basic?.kind === "page") {
        const isPresentation = basic.artifactFormat === "presentation";
        const file =
          basic.projectFilePath ||
          (basic.artifact?.resource.kind === "project-file"
            ? basic.artifact.resource.path
            : undefined);
        const defaultExt = isPresentation ? ".ppt.html" : ".html";
        const fallbackName = isPresentation
          ? canvasLocale === "en"
            ? "Slides"
            : "演示文稿"
          : canvasLocale === "en"
            ? "Web page"
            : "网页";
        const title = basic.title || fallbackName;
        if (file) {
          input = {
            name: title,
            filename: file.split("/").pop() || `${title}${defaultExt}`,
            sourcePath: file,
            mime: "text/html",
            url: projectFileUrl(file),
            kind: isPresentation ? "slides" : "webpage",
          };
        } else if (typeof basic.text === "string" && basic.text.trim()) {
          input = {
            name: title,
            filename: `${title}${defaultExt}`,
            mime: "text/html",
            text: basic.text,
            kind: isPresentation ? "slides" : "webpage",
          };
        }
      } else if (basic?.kind === "table") {
        const file = basic.projectFilePath;
        const title = basic.title || (canvasLocale === "en" ? "Data Table" : "数据表格");
        if (file) {
          input = {
            name: title,
            filename: file.split("/").pop() || `${title}.csv`,
            sourcePath: file,
            mime: basic.sourceMime || "text/csv",
            url: projectFileUrl(file),
          };
        } else if (basic.tableData) {
          const escapeCell = (cell: string) =>
            /[",\n\r]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
          const csvLines = [
            basic.tableData.columns.map(escapeCell).join(","),
            ...basic.tableData.rows.map((row) =>
              row.map((v) => escapeCell(String(v ?? ""))).join(","),
            ),
          ].join("\n");
          input = {
            name: title,
            filename: `${title}.csv`,
            mime: "text/csv",
            text: csvLines,
            kind: "text",
          };
        }
      } else if (basic) {
        const file =
          basic.projectFilePath ||
          basic.videoResults?.find((v) => v.id === basic.activeVideoResultId)?.path ||
          basic.videoTask?.path ||
          (basic.artifact?.resource.kind === "project-file"
            ? basic.artifact.resource.path
            : undefined) ||
          basic.generation?.previewPath;
        if (file) {
          const leaf = file.split("/").pop()!;
          const isTimeline = /\.(?:timeline|video-edit)\.json$/i.test(leaf);
          input = {
            name:
              basic.title ||
              (isTimeline ? (canvasLocale === "en" ? "Video Clip" : "视频剪辑") : leaf),
            filename: leaf,
            sourcePath: file,
            mime: isTimeline
              ? "application/json"
              : basic.sourceMime ||
                (basic.kind === "video" ? "video/mp4" : "application/octet-stream"),
            url: projectFileUrl(file),
          };
        }
      }
      if (!input || (!input.url && input.text === undefined)) {
        detail.reject(new Error(shell.errors.finishBeforeSaveAsset));
        return;
      }
      if (basic && !input.sourcePath)
        input.sourcePath =
          basic.projectFilePath ||
          basic.videoResults?.find((v) => v.id === basic.activeVideoResultId)?.path ||
          basic.videoTask?.path ||
          (basic.artifact?.resource.kind === "project-file"
            ? basic.artifact.resource.path
            : undefined) ||
          basic.generation?.previewPath;
      void saveResource({ ...input, nodeId: detail.nodeId }).then(detail.resolve, detail.reject);
    };
    host.addEventListener("canvas:save-resource", save);
    return () => host.removeEventListener("canvas:save-resource", save);
  }, [uiHost]);
  addCollectedFileRef.current = addProjectFileToCanvas;
  React.useEffect(() => {
    const addFile = (event: Event) => {
      const file = parseProjectFileDragPayload(
        JSON.stringify((event as CustomEvent).detail ?? null),
      );
      if (!file || file.projectId !== getCanvasHostContext().projectId) return;
      const rect = canvasHostRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const drop = (event as CustomEvent).detail as ProjectFileCanvasAddOptions & {
        onComplete?: (success: boolean) => void;
      };
      const hasDropPoint = Number.isFinite(drop.clientX) && Number.isFinite(drop.clientY);
      const x = hasDropPoint ? drop.clientX! : rect.left + rect.width / 2;
      const y = hasDropPoint ? drop.clientY! : rect.top + rect.height / 2;
      const target =
        drop.referenceTargetId &&
        basicNodesRef.current.find((node) => node.id === drop.referenceTargetId);
      const position = target
        ? { x: target.x - TEXT_CARD_DEFAULT_WIDTH / 2 - 80, y: target.y + 60 }
        : toFlowPoint(x, y);
      void addCollectedFileRef
        .current(file, position, drop.referenceTargetId, drop.shouldApply, !hasDropPoint && !target)
        .then((success) => drop.onComplete?.(success));
    };
    window.addEventListener(PROJECT_FILE_ADD_TO_CANVAS_EVENT, addFile);
    return () => window.removeEventListener(PROJECT_FILE_ADD_TO_CANVAS_EVENT, addFile);
  }, []);

  function addArtifactToCanvas(
    ...args: Parameters<typeof addArtifactToCanvasImpl>
  ): ReturnType<typeof addArtifactToCanvasImpl> {
    return history.run(() => addArtifactToCanvasImpl(...args));
  }

  function addArtifactToCanvasImpl(
    artifact: CanvasArtifactLaunchRequest["artifact"],
    flowPosition: { x: number; y: number },
  ): string {
    if (artifact.renderer === "image" && artifact.resource.kind === "project-file") {
      const image: WorkbenchImage = {
        id: `img-${crypto.randomUUID()}`,
        name: artifact.title,
        path: artifact.resource.path,
        src: imageFileUrl(artifact.resource.path),
        x: flowPosition.x,
        y: flowPosition.y,
        status: "ready",
      };
      setImages((current) => [...current, image]);
      return image.id;
    }
    const node = createCanvasArtifactNode({
      id: `basic-artifact-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      x: flowPosition.x - HTML_PAGE_CARD_SIZE.width / 2,
      y: flowPosition.y - HTML_PAGE_CARD_SIZE.height / 2,
      artifact,
    });
    basicNodesRef.current = [...basicNodesRef.current, node];
    setBasicNodes(basicNodesRef.current);
    flowApiRef.current?.activateNode(node.id);
    return node.id;
  }

  const consumeArtifactLaunch = useEffectEvent((request: CanvasArtifactLaunchRequest) => {
    if (consumedArtifactLaunchNonceRef.current === request.nonce) return;
    consumedArtifactLaunchNonceRef.current = request.nonce;
    const slot = request.position
      ? null
      : currentViewportPlacementWithVisibility(
          HTML_PAGE_CARD_SIZE.width,
          HTML_PAGE_CARD_SIZE.height,
        );
    const pos =
      request.position ??
      (slot
        ? { x: slot.x + HTML_PAGE_CARD_SIZE.width / 2, y: slot.y + HTML_PAGE_CARD_SIZE.height / 2 }
        : { x: 360, y: 240 });
    const createdId = addArtifactToCanvas(request.artifact, pos);
    revealCardIfOutOfView(createdId, slot?.inViewport);
    onArtifactLaunchConsumed?.(request.nonce);
  });

  React.useEffect(() => {
    if (!artifactLaunchRequest) return;
    consumeArtifactLaunch(artifactLaunchRequest);
  }, [artifactLaunchRequest, consumeArtifactLaunch]);

  React.useEffect(() => {
    const onVideoExported = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          agentId?: string;
          projectId?: string;
          sourceVideoPath?: string;
          sourceNodeId?: string;
          exportedPath?: string;
          title?: string;
          mimeType?: string;
          width?: number;
          height?: number;
          createdAt?: number;
        }>
      ).detail;
      if (!detail?.exportedPath) return;
      const hostProjectId = getCanvasHostContext().projectId;
      const matchesHost =
        (!detail.projectId && !detail.agentId) ||
        detail.projectId === hostProjectId ||
        detail.agentId === hostProjectId;
      if (!matchesHost) return;

      const nodes = basicNodesRef.current;
      const sourceNode = detail.sourceNodeId
        ? nodes.find((node) => node.id === detail.sourceNodeId)
        : detail.sourceVideoPath
          ? nodes.find(
              (node) =>
                node.kind === "video" &&
                (node.projectFilePath === detail.sourceVideoPath ||
                  node.videoTask?.path === detail.sourceVideoPath ||
                  node.videoResults?.some((result) => result.path === detail.sourceVideoPath)),
            )
          : undefined;

      const rawWidth = typeof detail.width === "number" && detail.width > 0 ? detail.width : 16;
      const rawHeight = typeof detail.height === "number" && detail.height > 0 ? detail.height : 9;
      const cardWidth = rawHeight > rawWidth ? 280 : 480;
      const cardHeight = Math.max(158, Math.round((cardWidth * rawHeight) / rawWidth));
      const aspectLabel = rawHeight > rawWidth ? "9:16" : rawWidth === rawHeight ? "1:1" : "16:9";
      const sourceResult =
        sourceNode?.videoResults?.find((r) => r.id === sourceNode.activeVideoResultId) ??
        sourceNode?.videoResults?.at(-1);

      const fallbackSourceWidth = sourceNode?.kind === "clip" ? 760 : 480;
      const targetX = sourceNode
        ? sourceNode.x + (sourceNode.width || fallbackSourceWidth) + 64
        : 240;
      let targetY = sourceNode ? sourceNode.y : 180;
      while (
        nodes.some((node) => Math.abs(node.x - targetX) < 32 && Math.abs(node.y - targetY) < 32)
      ) {
        targetY += cardHeight + 48;
      }

      const isImageExport =
        Boolean(detail.mimeType?.toLowerCase().startsWith("image/")) ||
        /\.(png|jpe?g|webp)$/i.test(detail.exportedPath);
      if (isImageExport) {
        const newImageId = `img-export-${crypto.randomUUID()}`;
        const newImage: WorkbenchImage = {
          id: newImageId,
          name: detail.title || detail.exportedPath.split("/").at(-1) || "Frame Snapshot",
          path: detail.exportedPath,
          src: projectFileUrl(detail.exportedPath),
          x: targetX,
          y: targetY,
          width: cardWidth,
          height: cardHeight,
          naturalWidth: rawWidth > 20 ? rawWidth : 1280,
          naturalHeight: rawHeight > 20 ? rawHeight : 720,
          status: "ready",
        };
        history.run(() => {
          setImages((current) => {
            const base = Array.isArray(current) ? current : [];
            const next = [...base, newImage];
            imagesRef.current = next;
            return next;
          });
          if (sourceNode) {
            const edgeId = `e-${sourceNode.id}-${newImageId}`;
            setEdges((current) => {
              if (
                current.some((edge) => edge.source === sourceNode.id && edge.target === newImageId)
              ) {
                return current;
              }
              const next = [...current, { id: edgeId, source: sourceNode.id, target: newImageId }];
              edgesRef.current = next;
              return next;
            });
          }
          flowApiRef.current?.activateNode(newImageId);
        });
        void flushCanvas(["workbenchImages", "workbenchEdges"]);
        return;
      }

      const exportResultId = `export-${crypto.randomUUID()}`;
      const newNode: CanvasBasicNode = {
        id: `basic-video-${crypto.randomUUID()}`,
        kind: "video",
        title: detail.title || detail.exportedPath.split("/").at(-1) || "Video Edit",
        x: targetX,
        y: targetY,
        width: cardWidth,
        height: cardHeight,
        projectFilePath: detail.exportedPath,
        sourceMime: detail.mimeType || "video/mp4",
        videoTask: {
          id: exportResultId,
          status: "done",
          path: detail.exportedPath,
        },
        videoResults: [
          {
            id: exportResultId,
            path: detail.exportedPath,
            createdAt: detail.createdAt || Date.now(),
            model: sourceResult?.model || sourceNode?.videoModel || "video-editor",
            aspect: sourceResult?.aspect || aspectLabel,
            length: sourceResult?.length || 5,
            resolution: `${rawWidth}x${rawHeight}`,
          },
        ],
        activeVideoResultId: exportResultId,
      };

      history.run(() => {
        setBasicNodes((current) => {
          const base = Array.isArray(current) ? current : [];
          const next = [...base, newNode];
          basicNodesRef.current = next;
          return next;
        });
        if (sourceNode) {
          const edgeId = `e-${sourceNode.id}-${newNode.id}`;
          setEdges((current) => {
            if (
              current.some((edge) => edge.source === sourceNode.id && edge.target === newNode.id)
            ) {
              return current;
            }
            const next = [...current, { id: edgeId, source: sourceNode.id, target: newNode.id }];
            edgesRef.current = next;
            return next;
          });
        }
        flowApiRef.current?.activateNode(newNode.id);
      });
      void flushCanvas(["workbenchBasicNodes", "workbenchEdges"]);
    };

    return onLoomCanvasEvent("loom:video-exported-to-canvas", (_detail, event) =>
      onVideoExported(event),
    );
  }, [flushCanvas, history, setBasicNodes, setEdges]);

  React.useEffect(() => {
    return onLoomCanvasEvent("loom:timeline-saved", (detail) => {
      if (!detail || !Array.isArray(detail.clips)) return;
      const hostCtx = getCanvasHostContext();
      if (detail.agentId && hostCtx.projectId && detail.agentId !== hostCtx.projectId) return;
      const targetNodeId = typeof detail.nodeId === "string" ? detail.nodeId.trim() : "";
      const targetPath = typeof detail.filePath === "string" ? detail.filePath.trim() : "";
      const scriptNodeId =
        typeof detail.scriptNodeId === "string" ? detail.scriptNodeId.trim() : "";
      const scriptMarkdown = typeof detail.scriptMarkdown === "string" ? detail.scriptMarkdown : "";
      if (!targetNodeId && !targetPath) return;

      let matched = false;
      setBasicNodes((current) => {
        const nextNodes = current.map((node) => {
          if (
            scriptNodeId &&
            scriptMarkdown.trim() &&
            node.kind === "text" &&
            node.id === scriptNodeId
          ) {
            if ((node.text ?? "").trim() === scriptMarkdown.trim()) return node;
            matched = true;
            return {
              ...node,
              text: scriptMarkdown,
              updatedAt: detail.savedAt ?? Date.now(),
            };
          }
          if (node.kind !== "clip") return node;
          const isMatch =
            (targetNodeId && node.id === targetNodeId) ||
            (targetPath && node.timelineFilePath === targetPath);
          if (!isMatch) return node;
          matched = true;
          const prevTimeline = node.clipTimeline ?? createEmptyClipTimeline();
          const nextClips = (detail.clips ?? []) as CanvasClipTimeline["clips"];
          const nextScriptSignature =
            scriptNodeId && scriptMarkdown.trim()
              ? `${scriptNodeId}::${scriptMarkdown.trim()}`
              : prevTimeline.scriptSignature;
          const nextTimeline: CanvasClipTimeline = {
            ...prevTimeline,
            width:
              typeof detail.width === "number" && detail.width > 0
                ? detail.width
                : prevTimeline.width,
            height:
              typeof detail.height === "number" && detail.height > 0
                ? detail.height
                : prevTimeline.height,
            clips: nextClips,
            ...(scriptNodeId ? { scriptNodeId } : {}),
            ...(nextScriptSignature ? { scriptSignature: nextScriptSignature } : {}),
            ...(Array.isArray(detail.trackStates)
              ? { trackStates: detail.trackStates as CanvasClipTimeline["trackStates"] }
              : {}),
          };
          const nextDuration = timelineDuration(nextTimeline);
          nextTimeline.playhead = Math.max(0, Math.min(prevTimeline.playhead || 0, nextDuration));
          const nextTitle =
            typeof detail.title === "string" && detail.title.trim()
              ? detail.title.trim()
              : node.title;
          return {
            ...node,
            title: nextTitle,
            clipTimeline: nextTimeline,
            ...(targetPath ? { timelineFilePath: targetPath } : {}),
            updatedAt: detail.savedAt ?? Date.now(),
          };
        });
        if (!matched) return current;
        basicNodesRef.current = nextNodes;
        return nextNodes;
      });
      if (matched) {
        void flushCanvas(["workbenchBasicNodes"]);
      }
    });
  }, [flushCanvas, setBasicNodes]);

  function removeImage(
    ...args: Parameters<typeof removeImageImpl>
  ): ReturnType<typeof removeImageImpl> {
    return history.run(() => removeImageImpl(...args));
  }

  function removeImageImpl(id: string) {
    const image = imagesRef.current.find((item) => item.id === id);
    const groupId = image?.groupId;
    setImages((current) =>
      clearCutoutLinksOnRemove(Array.isArray(current) ? current : [], new Set([id])),
    );
    setPromptCards((current) =>
      (Array.isArray(current) ? current : []).filter((card) => card.imageId !== id),
    );
    setEdges((current) =>
      (Array.isArray(current) ? current : []).filter(
        (edge) => edge.source !== id && edge.target !== id,
      ),
    );
    pruneEmptyOrgGroupsForRemovedIds([id]);
    if (!groupId) return;
    const group = imageGroupsRef.current.find((item) => item.id === groupId);
    if (!group) return;
    const remaining = group.memberIds.filter((memberId) => memberId !== id);
    if (remaining.length === 0) {
      setImageGroups((current) =>
        (Array.isArray(current) ? current : []).filter((item) => item.id !== groupId),
      );
      setEdges((current) =>
        (Array.isArray(current) ? current : []).filter(
          (edge) => edge.source !== groupId && edge.target !== groupId,
        ),
      );
      return;
    }
    const members = imagesRef.current.filter((item) => remaining.includes(item.id));
    const memberNodes = members.map((item) => ({
      id: item.id,
      position: { x: item.x, y: item.y },
      measured: getImageDisplaySize(item.naturalWidth, item.naturalHeight),
      data: {},
    }));
    const layout = moveRelativeGroupMembers(
      memberNodes.slice(0, 1).map((item) => ({ id: item.id, ...item.position })),
      [{ ...group, layoutMode: "free" as const, memberIds: remaining }],
      memberNodes,
    );
    const placeById = new Map(layout.positions.map((item) => [item.id, item]));
    setImageGroups((current) =>
      (Array.isArray(current) ? current : []).map((item) =>
        item.id === groupId ? layout.groups[0]! : item,
      ),
    );
    setImages((current) =>
      (Array.isArray(current) ? current : []).map((item) => {
        const place = placeById.get(item.id);
        return place ? { ...item, x: place.x, y: place.y } : item;
      }),
    );
  }

  function duplicateImage(
    ...args: Parameters<typeof duplicateImageImpl>
  ): ReturnType<typeof duplicateImageImpl> {
    return history.run(() => duplicateImageImpl(...args));
  }

  /**
   * 复制一张图片节点：保留全部生成配置，素材文件本身共用不另存一份。
   *
   * 沿用基础卡 duplicateBasicNode 的约定 —— 新 id、右下偏移 36px、进历史栈、
   * 复制完激活新节点。差别在于图片带着一批「身份字段」，照搬会让副本被系统
   * 误认成原图：
   *
   *   - taskId / cutoutTaskId：指向生成任务。留着的话任务回调会把结果同时写进
   *     两个节点，或者让副本一直显示「生成中」。
   *   - groupId：副本会被当成参考图组成员，但组的 memberIds 里并没有它，
   *     位置计算会错乱（组内 x/y 是相对坐标）。
   *   - sourceInstanceId / embeddedInSource：标记「这是某张视觉母卡的首张结果」，
   *     副本继承会导致母卡内嵌显示错位。
   * 这些一律丢弃；用户可见的配置（提示词、模型、比例、分辨率、合成参数等）
   * 全部保留，避免复制动作改变原节点状态。
   */
  function duplicateImageImpl(id: string) {
    const source = imagesRef.current.find((item) => item.id === id);
    if (!source) return;
    const {
      taskId: _taskId,
      cutoutTaskId: _cutoutTaskId,
      cutoutSourceImageId: _cutoutSourceImageId,
      groupId: _groupId,
      sourceInstanceId: _sourceInstanceId,
      embeddedInSource: _embeddedInSource,
      slotId: _slotId,
      outputIndex: _outputIndex,
      error: _error,
      ...config
    } = source;
    const anchor = resolveVisibleParentAnchor(buildChildPlacementScene(), source.id);
    const duplicate: WorkbenchImage = {
      ...config,
      id: `image-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      x: (anchor?.x ?? source.x) + 36,
      y: (anchor?.y ?? source.y) + 36,
      status: "ready",
      parentImageId: undefined,
      parentGroupId: undefined,
    };
    setImages((current) => [...(Array.isArray(current) ? current : []), duplicate]);
    flowApiRef.current?.activateNode(duplicate.id);
  }

  function groupSelectedImages(
    ...args: Parameters<typeof groupSelectedImagesImpl>
  ): ReturnType<typeof groupSelectedImagesImpl> {
    return history.run(() => groupSelectedImagesImpl(...args));
  }

  function groupSelectedImagesImpl(imageIds: string[], geometry?: GroupMemberGeometry[]) {
    const uniqueIds = [...new Set(imageIds)];
    if (uniqueIds.length < 2) return shell.errors.pickAtLeastTwoImages;
    const members = uniqueIds.map((id) => imagesRef.current.find((item) => item.id === id));
    if (members.some((item) => !item)) return shell.errors.imageNotReady;
    for (const item of members) {
      const error = groupCandidateReason({
        id: item!.id,
        type: "imageAsset",
        parentId: item!.groupId,
        embedded: item!.embeddedInSource,
      });
      if (error) return error;
    }
    const validMembers = members as WorkbenchImage[];
    const groupId = `img-group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const liveGeometry = new Map((geometry ?? []).map((item) => [item.id, item]));
    const layout = planGroupGeometry(
      groupId,
      validMembers.map(
        (member) =>
          liveGeometry.get(member.id) ?? {
            id: member.id,
            x: member.x,
            y: member.y,
            ...getImageDisplaySize(member.naturalWidth, member.naturalHeight),
          },
      ),
    );
    const group: ImageGroup = {
      ...layout.group,
      layoutMode: "free",
    };
    const placeById = new Map(layout.placements.map((item) => [item.id, item]));
    setImageGroups((current) => [...(Array.isArray(current) ? current : []), group]);
    setImages((current) =>
      (Array.isArray(current) ? current : []).map((item) => {
        const place = placeById.get(item.id);
        if (!place) return item;
        return { ...item, groupId, x: place.x, y: place.y };
      }),
    );
    flowApiRef.current?.activateNode(groupId);
  }

  function duplicateImageGroup(
    ...args: Parameters<typeof duplicateImageGroupImpl>
  ): ReturnType<typeof duplicateImageGroupImpl> {
    return history.run(() => duplicateImageGroupImpl(...args));
  }

  /**
   * 复制整个参考图组：组本身 + 组内每一张图。
   *
   * 组和成员是两份状态（imageGroups / images），成员靠 groupId 回指。所以不能
   * 只克隆组——那样新组的 memberIds 指向老图，两个组会抢同一批图片，拖动其中
   * 一个另一个跟着动。这里给每张成员图也建副本，并把 memberIds 换成新 id。
   *
   * 成员的 x/y 是**相对组原点**的坐标（见 ungroupImages 里的 group.x + item.x），
   * 所以成员副本的 x/y 原样照抄，只有组自己偏移 36px。
   */
  function duplicateImageGroupImpl(groupId: string) {
    const source = imageGroupsRef.current.find((item) => item.id === groupId);
    if (!source) return;
    const members = imagesRef.current.filter((item) => source.memberIds.includes(item.id));
    if (!members.length) return;
    const stamp = Date.now().toString(36);
    const newGroupId = `group-${stamp}-${Math.random().toString(36).slice(2, 6)}`;
    const copies = members.map((member, index) => {
      const {
        taskId: _taskId,
        cutoutTaskId: _cutoutTaskId,
        cutoutSourceImageId: _cutoutSourceImageId,
        sourceInstanceId: _sourceInstanceId,
        embeddedInSource: _embeddedInSource,
        slotId: _slotId,
        outputIndex: _outputIndex,
        error: _error,
        ...config
      } = member;
      return {
        ...config,
        id: `image-${stamp}-${index}-${Math.random().toString(36).slice(2, 5)}`,
        groupId: newGroupId,
        status: "ready" as const,
        parentImageId: member.id,
      };
    });
    const duplicate: ImageGroup = {
      ...source,
      id: newGroupId,
      memberIds: copies.map((item) => item.id),
      x: source.x + 36,
      y: source.y + 36,
    };
    setImages((current) => [...(Array.isArray(current) ? current : []), ...copies]);
    setImageGroups((current) => [...(Array.isArray(current) ? current : []), duplicate]);
    flowApiRef.current?.activateNode(duplicate.id);
  }

  function removeImageGroup(
    ...args: Parameters<typeof removeImageGroupImpl>
  ): ReturnType<typeof removeImageGroupImpl> {
    return history.run(() => removeImageGroupImpl(...args));
  }

  /**
   * 删除整个参考图组，连组内图片一起。
   *
   * 和「解散」是两件事：解散只是拆掉框，图片留在画布上（ungroupImages 会把相对
   * 坐标还原成绝对坐标）；删除是把这一组素材整体请出画布。两个入口都留着，
   * 语义不同。
   */
  function removeImageGroupImpl(groupId: string) {
    const group = imageGroupsRef.current.find((item) => item.id === groupId);
    if (!group) return;
    const memberSet = new Set(group.memberIds);
    setImages((current) =>
      clearCutoutLinksOnRemove(Array.isArray(current) ? current : [], memberSet),
    );
    setImageGroups((current) =>
      (Array.isArray(current) ? current : []).filter((item) => item.id !== groupId),
    );
    setEdges((current) =>
      (Array.isArray(current) ? current : []).filter(
        (edge) =>
          edge.source !== groupId &&
          edge.target !== groupId &&
          !memberSet.has(edge.source) &&
          !memberSet.has(edge.target),
      ),
    );
  }

  function pruneEmptyOrgGroupsForRemovedIds(removedIds: readonly string[]) {
    if (removedIds.length === 0) return;
    const currentGroups = organizationGroupsRef.current;
    const emptiedIds = findEmptiedOrganizationGroupIds(removedIds, currentGroups);
    const nextGroups = removeOrganizationMembers([...removedIds], currentGroups);
    if (
      nextGroups.length !== currentGroups.length ||
      nextGroups.some((g, i) => g !== currentGroups[i])
    ) {
      organizationGroupsRef.current = nextGroups;
    }
    setOrganizationGroups((current) => removeOrganizationMembers([...removedIds], current));
    if (emptiedIds.length === 0) return;
    const emptiedSet = new Set(emptiedIds);
    for (const group of currentGroups) {
      if (!emptiedSet.has(group.id)) continue;
      const rawGroup = group as OrganizationGroup & {
        processRole?: unknown;
        processForCardId?: unknown;
      };
      recordDismissedProcessRole(rawGroup.processRole, rawGroup.processForCardId);
    }
    setEdges((current) =>
      (Array.isArray(current) ? current : []).filter(
        (edge) => !emptiedSet.has(edge.source) && !emptiedSet.has(edge.target),
      ),
    );
  }

  function removeOrganizationGroup(
    ...args: Parameters<typeof removeOrganizationGroupImpl>
  ): ReturnType<typeof removeOrganizationGroupImpl> {
    return history.run(() => removeOrganizationGroupImpl(...args));
  }

  function removeOrganizationGroupImpl(groupId: string) {
    const group = organizationGroupsRef.current.find((item) => item.id === groupId);
    if (!group) return;
    const memberSet = new Set(group.memberIds);
    const nextOrgGroups = organizationGroupsRef.current.filter((item) => item.id !== groupId);
    organizationGroupsRef.current = nextOrgGroups;
    setOrganizationGroups((current) => current.filter((item) => item.id !== groupId));

    const rawGroup = group as OrganizationGroup & {
      processRole?: unknown;
      processForCardId?: unknown;
    };
    recordDismissedProcessRole(rawGroup.processRole, rawGroup.processForCardId);

    if (memberSet.size > 0) {
      const removedBasicNodes = basicNodesRef.current.filter((item) => memberSet.has(item.id));
      if (removedBasicNodes.length > 0) {
        const nextBasicNodes = basicNodesRef.current.filter((item) => !memberSet.has(item.id));
        basicNodesRef.current = nextBasicNodes;
        setBasicNodes(nextBasicNodes);
        for (const removed of removedBasicNodes) {
          recordDismissedProcessRole(removed.processRole, removed.processForCardId);
        }
      }

      const removedInstances = instancesRef.current.filter((item) => memberSet.has(item.id));
      if (removedInstances.length > 0) {
        persistInstances(instancesRef.current.filter((item) => !memberSet.has(item.id)));
      }

      setImages((current) =>
        clearCutoutLinksOnRemove(Array.isArray(current) ? current : [], memberSet).filter(
          (image) =>
            !(
              image.sourceInstanceId &&
              memberSet.has(image.sourceInstanceId) &&
              image.embeddedInSource
            ),
        ),
      );
      setPromptCards((current) =>
        (Array.isArray(current) ? current : []).filter((card) => !memberSet.has(card.imageId)),
      );
    }

    setEdges((current) =>
      (Array.isArray(current) ? current : []).filter(
        (edge) =>
          edge.source !== groupId &&
          edge.target !== groupId &&
          !memberSet.has(edge.source) &&
          !memberSet.has(edge.target),
      ),
    );
  }

  function ungroupImages(
    ...args: Parameters<typeof ungroupImagesImpl>
  ): ReturnType<typeof ungroupImagesImpl> {
    return history.run(() => ungroupImagesImpl(...args));
  }

  function ungroupImagesImpl(groupId: string) {
    const group = imageGroupsRef.current.find((item) => item.id === groupId);
    if (!group) return;
    const members = imagesRef.current.filter(
      (item) => group.memberIds.includes(item.id) && item.groupId === groupId,
    );
    let plan: ReturnType<typeof planGroupDissolve<CanvasEdge>>;
    try {
      plan = planGroupDissolve(group, members, Array.isArray(edges) ? edges : []);
    } catch (error) {
      return error instanceof Error ? error.message : shell.errors.cannotUngroupSafely;
    }
    const positions = new Map(plan.positions.map((position) => [position.id, position]));
    setImages((current) =>
      (Array.isArray(current) ? current : []).map((item) => {
        const position = positions.get(item.id);
        if (!position || item.groupId !== groupId) return item;
        return {
          ...item,
          groupId: undefined,
          x: position.x,
          y: position.y,
        };
      }),
    );
    setImageGroups((current) =>
      (Array.isArray(current) ? current : []).filter((item) => item.id !== groupId),
    );
    setEdges(plan.edges);
  }

  function generateVisualFromGroup(groupId: string, params: ContinueGenerateParams) {
    const group = imageGroupsRef.current.find((item) => item.id === groupId);
    if (!group) return shell.errors.groupGone;
    let attachments: TaskAttachment[];
    try {
      // Preserve the existing entry cap, not a claim about every provider's capability.
      attachments = snapshotImageGroupReferences(group.memberIds, imagesRef.current, 8).map(
        (item) => ({ ...item, sourceNodeId: group.id }),
      );
    } catch (error) {
      return error instanceof Error ? error.message : shell.errors.cannotReadGroup;
    }
    const sourceInstance: CanvasInstance = { id: group.id, kind: "visual", x: group.x, y: group.y };
    const prevDraft = safeTaskDrafts[group.id] || { text: "", attachments: [] };
    const nextDraft: TaskDraft = {
      ...prevDraft,
      text: params.prompt || shell.prompts.fromAllReferences,
      attachments,
      models: (params.models.length
        ? [...params.models]
        : [defaultVisualModel]) as TaskDraft["models"],
      imageCount: params.count,
      imageRatios: [...params.ratios] as TaskDraft["imageRatios"],
      imageResolution: params.resolution as TaskDraft["imageResolution"],
      sourceImageId: undefined,
      sourceGroupId: group.id,
      rawPrompt: true,
    };
    updateDraft(sourceInstance.id, nextDraft);
    setFeedback((current) => ({
      ...current,
      [sourceInstance.id]: shell.prompts.generatingFromGroup(attachments.length),
    }));
    void generateImageDirect(sourceInstance, nextDraft);
  }

  async function replaceImage(id: string, file: File) {
    try {
      const uploaded = await uploadImageFile(file);
      const size = await probeImageSize(uploaded.src);
      commitCanvasImageEdit(history, setImages, id, {
        src: uploaded.src,
        path: uploaded.path,
        name: uploaded.name,
        naturalWidth: size.width,
        naturalHeight: size.height,
      });
      showImageToast(id, shell.toasts.replaced);
    } catch (error) {
      showImageToast(id, error instanceof Error ? error.message : shell.errors.replaceFailed);
    }
  }

  async function saveEditedImage(
    id: string,
    file: File,
    meta: { width: number; height: number },
  ): Promise<void> {
    setImageEditorSaving(true);
    try {
      const uploaded = await uploadImageFile(file);
      const patch = {
        src: uploaded.src,
        path: uploaded.path,
        name: uploaded.name,
        naturalWidth: meta.width,
        naturalHeight: meta.height,
      };
      commitCanvasImageEdit(history, setImages, id, patch);
      showImageToast(id, shell.toasts.editSaved);
    } catch (error) {
      const reason = error instanceof Error ? error : new Error(shell.errors.saveFailed);
      showImageToast(id, reason.message);
      throw reason;
    } finally {
      setImageEditorSaving(false);
    }
  }

  async function saveAnnotatedImageAsDerivative(
    id: string,
    file: File,
    meta: { width: number; height: number },
  ): Promise<void> {
    const source = imagesRef.current.find((item) => item.id === id);
    if (!source) throw new Error(shell.errors.originalMissing);
    setImageEditorSaving(true);
    try {
      const uploaded = await uploadImageFile(file);
      const sourceInstance = source.sourceInstanceId
        ? instancesRef.current.find((instance) => instance.id === source.sourceInstanceId)
        : findSourceInstanceForImage(source);
      const scene = buildChildPlacementScene();
      const sourceDisplay = getImageDisplaySize(source.naturalWidth, source.naturalHeight);
      const parentAnchor = resolveVisibleParentAnchor(scene, source.id) ?? {
        x: source.embeddedInSource && sourceInstance ? sourceInstance.x : source.x,
        y: source.embeddedInSource && sourceInstance ? sourceInstance.y : source.y,
        width: sourceDisplay.width,
        height: sourceDisplay.height,
      };
      const derivativeDisplay = getImageDisplaySize(meta.width, meta.height);
      const placed = placeChildCardBesideParent({
        parent: parentAnchor,
        size: derivativeDisplay,
        obstacles: collectVisibleCanvasObstacles(scene),
      });
      const targetX = placed.x;
      const targetY = placed.y;

      const derivativeId = `img-annotated-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      if (!imagesRef.current.some((image) => image.id === source.id)) return;
      const derivative: WorkbenchImage = {
        ...source,
        id: derivativeId,
        src: uploaded.src,
        path: uploaded.path,
        name: uploaded.name,
        x: targetX,
        y: targetY,
        width: derivativeDisplay.width,
        height: derivativeDisplay.height,
        naturalWidth: meta.width,
        naturalHeight: meta.height,
        status: "ready",
        taskId: undefined,
        generationDraft: undefined,
        resultHistory: undefined,
        mediaRequest: undefined,
        mediaDelivery: undefined,
        replacementRequestId: undefined,
        error: undefined,
        slotId: undefined,
        outputIndex: undefined,
        sourceInstanceId: sourceInstance?.id || source.sourceInstanceId,
        embeddedInSource: false,
        parentImageId: source.id,
        parentGroupId: undefined,
        groupId: undefined,
        assetKind: "generated",
      };
      history.run(() =>
        setImages((current) => [...(Array.isArray(current) ? current : []), derivative]),
      );
    } catch (error) {
      const reason = error instanceof Error ? error : new Error(shell.errors.annotationSaveFailed);
      showImageToast(id, reason.message);
      throw reason;
    } finally {
      setImageEditorSaving(false);
    }
  }

  async function imageAsFile(image: WorkbenchImage): Promise<File> {
    const source = image.path ? imageFileUrl(image.path) : image.src;
    if (!source) throw new Error(shell.errors.imageFileMissing);
    const response = await fetch(source);
    if (!response.ok) throw new Error(shell.errors.imageReadFailed);
    const blob = await response.blob();
    return new File([blob], image.name || "image.png", {
      type: blob.type || "image/png",
    });
  }

  async function rotateImage(id: string, degrees: number) {
    const image = imagesRef.current.find((item) => item.id === id);
    if (!image) return;
    setImageEditorSaving(true);
    try {
      const file = await imageAsFile(image);
      const bitmap = await createImageBitmap(file);
      const quarterTurns = ((Math.round(degrees / 90) % 4) + 4) % 4;
      const swapSides = quarterTurns % 2 === 1;
      const canvas = document.createElement("canvas");
      canvas.width = swapSides ? bitmap.height : bitmap.width;
      canvas.height = swapSides ? bitmap.width : bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error(shell.errors.rotateUnsupported);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((quarterTurns * Math.PI) / 2);
      ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
      bitmap.close();
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error(shell.errors.rotateExportFailed);
      const base = image.name.replace(/\.[^.]+$/, "") || "image";
      await saveEditedImage(id, new File([blob], `${base}-rotated.png`, { type: "image/png" }), {
        width: canvas.width,
        height: canvas.height,
      });
      showImageToast(id, shell.toasts.rotatedRight90);
    } catch (error) {
      showImageToast(id, error instanceof Error ? error.message : shell.errors.rotateFailed);
    } finally {
      setImageEditorSaving(false);
    }
  }

  async function addImageToChat(id: string) {
    const image = imagesRef.current.find((item) => item.id === id);
    if (!image) return;
    try {
      const file = tagFileWithCanvasNode(await imageAsFile(image), image.id);
      await stageHostChatAttachments([file]);
      showImageToast(id, shell.toasts.addedToChat);
    } catch (error) {
      showImageToast(id, error instanceof Error ? error.message : shell.errors.addToChatFailed);
    }
  }

  /** 溯源：从某张图找到其所属视觉卡实例 */
  function findSourceInstanceForImage(image: WorkbenchImage): CanvasInstance | null {
    const instanceIds = new Set(instancesRef.current.map((item) => item.id));
    let sourceInstanceId = image.sourceInstanceId;
    let cursor = image.id;
    const seen = new Set<string>();
    while (!sourceInstanceId && !seen.has(cursor)) {
      seen.add(cursor);
      const incoming = edgesRef.current.find((edge) => edge.target === cursor);
      if (!incoming) break;
      if (instanceIds.has(incoming.source)) {
        sourceInstanceId = incoming.source;
        break;
      }
      cursor = incoming.source;
    }
    return instancesRef.current.find((item) => item.id === sourceInstanceId) || null;
  }

  /** 标注 → 图生图：标注图是唯一参考；新建右侧视觉卡承载结果，不依赖历史归属卡。 */
  async function sendAnnotatedToAI(id: string, annotatedFile: File, instruction: string) {
    const image = imagesRef.current.find((item) => item.id === id);
    if (!image) {
      const reason = new Error(shell.errors.annotationUnsupported);
      showImageToast(id, reason.message);
      throw reason;
    }
    const resolvedModel = resolveImageEditVisualModel(image.model, getCanvasMediaSnapshot());
    try {
      visualModelToNativeMediaModel(resolvedModel);
    } catch {
      const reason = new Error(shell.errors.modelUnavailable);
      showImageToast(id, reason.message);
      throw reason;
    }
    setImageEditorSaving(true);
    try {
      // 标注导出图已同时包含原画面与修改指示，只传这一张，避免多参考图冲突。
      const annotated = await uploadImageFile(annotatedFile);
      const owner = findSourceInstanceForImage(image);
      const scene = buildChildPlacementScene();
      const sourceDisplay = getImageDisplaySize(image.naturalWidth, image.naturalHeight);
      const parentAnchor = resolveVisibleParentAnchor(scene, image.id) ?? {
        x: image.embeddedInSource && owner ? owner.x : image.x,
        y: image.embeddedInSource && owner ? owner.y : image.y,
        width: sourceDisplay.width,
        height: sourceDisplay.height,
      };
      const placed = placeChildCardBesideParent({
        parent: parentAnchor,
        size: resolveCanvasCardDefaultSize("instance"),
        obstacles: collectVisibleCanvasObstacles(scene),
      });
      const targetId = `visual-annotation-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const target = buildAnnotationRegenerateTarget({
        source: image,
        owner,
        annotated,
        instruction,
        model: resolvedModel,
        targetId,
        targetX: placed.x,
        targetY: placed.y,
        edgeId: `e-${image.id}-${targetId}-${Date.now().toString(36)}`,
      });

      // 显式边是画布关系，生成任务本身作为目标卡的首图回填，不再反查旧母卡。
      const { targetInstance, edge, draft: nextDraft } = target;
      persistInstances([...instancesRef.current, targetInstance]);
      const nextEdges = [...edgesRef.current, edge];
      edgesRef.current = nextEdges;
      setEdges(nextEdges);
      updateDraft(targetId, nextDraft);
      showImageToast(id, shell.toasts.annotationEditing);
      await generateImageDirect(targetInstance, nextDraft);
    } catch (error) {
      const reason = error instanceof Error ? error : new Error(shell.errors.submitFailed);
      showImageToast(id, reason.message);
      throw reason;
    } finally {
      setImageEditorSaving(false);
    }
  }

  async function downloadImage(id: string) {
    const image = imagesRef.current.find((item) => item.id === id);
    if (!image?.path && !image?.src) return;
    try {
      if (uiHost?.downloadResource) {
        await uiHost.downloadResource({
          url: image.path ? imageFileUrl(image.path) : image.src!,
          fileName: image.path || image.name || "image",
          nodeId: id,
        });
        return;
      }
      const response = await fetch(image.path ? imageFileUrl(image.path) : image.src!);
      if (!response.ok) throw new Error(shell.errors.downloadFailed);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = image.name || "image";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      showImageToast(id, error instanceof Error ? error.message : shell.errors.downloadFailed);
    }
  }

  function generateVisualFromImage(id: string, params: ContinueGenerateParams) {
    const image = imagesRef.current.find((item) => item.id === id);
    if (!image?.path) {
      showImageToast(id, shell.errors.continueGenUnsupported);
      return;
    }
    const instanceIds = new Set(instancesRef.current.map((item) => item.id));
    let sourceInstanceId = image.sourceInstanceId;
    let cursor = image.id;
    const seen = new Set<string>();
    while (!sourceInstanceId && !seen.has(cursor)) {
      seen.add(cursor);
      const incoming = edgesRef.current.find((edge) => edge.target === cursor);
      if (!incoming) break;
      if (instanceIds.has(incoming.source)) {
        sourceInstanceId = incoming.source;
        break;
      }
      cursor = incoming.source;
    }
    // Imported images have no visual parent. Use their own stable identity for
    // task ownership; do not create an extra canvas card merely to run a task.
    const sourceInstance: CanvasInstance = instancesRef.current.find(
      (item) => item.id === sourceInstanceId,
    ) || { id: image.id, kind: "visual", x: image.x, y: image.y };
    const prevDraft = safeTaskDrafts[sourceInstance.id] || { text: "", attachments: [] };
    const nextDraft: TaskDraft = {
      ...prevDraft,
      text: params.prompt.trim(),
      replacement: undefined,
      // Use only this image + its own linked/manual references so stale non-image
      // attachments from an ancestral visual card never contaminate child images.
      attachments: [
        ...new Map(
          [
            { name: image.name || "reference.png", path: image.path, size: 0, mimeType: "image/*" },
            ...(params.references || []),
          ].map((ref) => [ref.path, ref]),
        ).values(),
      ],
      models: (params.models.length ? params.models : [defaultVisualModel]) as TaskDraft["models"],
      imageCount: params.count,
      imageRatios: params.ratios as TaskDraft["imageRatios"],
      imageResolution: params.resolution as TaskDraft["imageResolution"],
      sourceImageId: image.id,
      sourceGroupId: undefined,
      rawPrompt: true,
    };
    if (imageSubmissionLocksRef.current.has(sourceInstance.id)) return;
    updateDraft(sourceInstance.id, { ...nextDraft, replacement: undefined });
    const linkedHash = linkedAttachmentsFingerprint(
      (params.references || []).filter((ref) => Boolean(ref.sourceNodeId)),
    );
    if (!image.sourceInstanceId || linkedHash) {
      setImages((current) =>
        (Array.isArray(current) ? current : []).map((item) =>
          item.id === image.id
            ? {
                ...item,
                ...(!item.sourceInstanceId ? { sourceInstanceId: sourceInstance.id } : {}),
                ...(linkedHash ? { lastGeneratedInputsHash: linkedHash } : {}),
              }
            : item,
        ),
      );
    }
    void generateImageDirect(sourceInstance, nextDraft);
  }

  /**
   * 统一解析某张图的提示词：优先用图片卡上已回填的字段，
   * 其次回读 /api/image-tasks/{taskId}，读到后回写到图片卡，避免每次都依赖任务文件。
   */
  async function resolveImagePrompt(
    id: string,
  ): Promise<{ prompt: string; negative?: string; resolution?: VisualResolution } | null> {
    const image = imagesRef.current.find((item) => item.id === id);
    if (!image) return null;
    let task: ImageTask | null = null;
    let variant: { prompt?: string; negative?: string } | undefined = image.prompt
      ? { prompt: image.prompt, negative: image.negativePrompt }
      : undefined;
    if (image.taskId) {
      try {
        const response = await projectApiFetch(
          `/api/image-tasks/${encodeURIComponent(image.taskId)}`,
        );
        const payload = await response.json();
        if (!response.ok || payload.ok === false)
          throw new Error(payload.error || shell.errors.readPromptFailed);
        task = payload.task as ImageTask;
        const variantIndex = Math.max(
          0,
          (task.slots?.find((slot) => slot.slotId === image.slotId)?.variantIndex || 1) - 1,
        );
        variant =
          task.retryContext?.variants?.[variantIndex] ||
          task.retryContext?.variants?.[0] ||
          variant;
      } catch (error) {
        if (!variant?.prompt?.trim()) throw error;
      }
    }
    const text = variant?.prompt?.trim() || image.prompt?.trim();
    if (!text) return null;
    const negative = variant?.negative || image.negativePrompt;
    const resolution = task?.resolution || image.resolution;
    setImages((current) =>
      (Array.isArray(current) ? current : []).map((item) =>
        item.id === id
          ? {
              ...item,
              prompt: item.prompt || text,
              negativePrompt: item.negativePrompt || negative,
              resolution: item.resolution || resolution,
            }
          : item,
      ),
    );
    return { prompt: text, negative, resolution };
  }

  async function toggleImagePrompt(id: string) {
    const existing = promptCardsRef.current.find((card) => card.imageId === id);
    if (existing) {
      setPromptCards((current) => current.filter((card) => card.id !== existing.id));
      return;
    }
    const image = imagesRef.current.find((item) => item.id === id);
    if (!image?.taskId && !image?.prompt?.trim()) {
      showImageToast(id, shell.errors.noTraceablePrompt);
      return;
    }
    try {
      const resolved = await resolveImagePrompt(id);
      if (!resolved) throw new Error(shell.errors.noTraceablePrompt);
      const display = getImageDisplaySize(image.naturalWidth, image.naturalHeight);
      const promptHeight = 348;
      const card: WorkbenchPromptCard = {
        id: `prompt-${image.id}`,
        imageId: image.id,
        taskId: image.taskId || "",
        x: display.width + 12,
        y: (display.height - promptHeight) / 2,
        text: resolved.prompt,
        negativePrompt: resolved.negative,
        model: image.model,
        ratio: image.ratio,
        resolution: resolved.resolution,
      };
      setPromptCards((current) => [...current.filter((item) => item.imageId !== id), card]);
    } catch (error) {
      showImageToast(id, error instanceof Error ? error.message : shell.errors.readPromptFailed);
    }
  }

  async function retryImage(id: string) {
    const image = imagesRef.current.find((item) => item.id === id);
    if (image?.assetKind === "cutout" && image.cutoutSourceImageId) {
      await requestImageCutout(image.cutoutSourceImageId, { retryDerivativeId: id });
      return;
    }
    if (!image?.taskId || !image.slotId || (image.status !== "failed" && !image.error)) {
      showImageToast(id, x.imageCannotRetry);
      return;
    }
    if (image.taskId.startsWith("canvas-")) {
      if (!image.mediaRequest) {
        const sourceInstance = image.sourceInstanceId
          ? instancesRef.current.find((item) => item.id === image.sourceInstanceId)
          : undefined;
        if (image.embeddedInSource && sourceInstance) {
          await generateImageDirect(sourceInstance);
          return;
        }
        showImageToast(id, x.imageCannotRetry);
        return;
      }
      const lockKey = `retry:${id}`;
      if (imageSubmissionLocksRef.current.has(lockKey)) return;
      imageSubmissionLocksRef.current.add(lockKey);
      const ownerId =
        image.sourceInstanceId &&
        instancesRef.current.some((item) => item.id === image.sourceInstanceId)
          ? image.sourceInstanceId
          : image.id;
      const requestId = crypto.randomUUID();
      const predictedTaskId = `canvas-${requestId}`;
      const output = projectLayoutPath(PROJECT_LAYOUT.images, `${id}-${requestId}.png`);
      const tracked: ActiveImageTask = {
        taskId: predictedTaskId,
        nativeMedia: true,
        backendOwned: true,
        embedInSource: Boolean(image.embeddedInSource),
        parentImageId: image.parentImageId,
        parentGroupId: image.parentGroupId,
        models: image.model ? [image.model] : undefined,
        ratio: image.ratio,
        resolution: image.resolution,
        modelId:
          typeof image.mediaRequest.model === "string" ? image.mediaRequest.model : image.model,
        outputPath: output,
        startedAt: Date.now(),
      };
      let pendingRetryTaskId: string | null = predictedTaskId;
      try {
        setImages((current) =>
          (Array.isArray(current) ? current : []).map((item) =>
            item.id === id
              ? {
                  ...item,
                  status: "generating",
                  error: "",
                  taskId: predictedTaskId,
                  generatingStartedAt: Date.now(),
                }
              : item,
          ),
        );
        await flushCanvas();
        const response = await submitMedia({
          ...image.mediaRequest,
          clientRequestId: requestId,
          output,
          canvasDelivery: {
            nodeId: id,
            kind: "image",
            basePath: image.path || "",
            baseVersion: image.replacementRequestId || "",
            fileUrl: imageFileUrl(output),
          },
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.taskId)
          throw new Error(
            typeof payload?.error === "string"
              ? payload.error
              : payload?.error?.message || shell.toasts.retryFailed,
          );
        pendingRetryTaskId = null;
        if (payload.taskId !== predictedTaskId) {
          reconcileAcceptedImageTaskId(ownerId, id, predictedTaskId, payload.taskId);
          tracked.taskId = payload.taskId;
        }
        appendActiveImageTask(ownerId, tracked);
      } catch (error) {
        const message = error instanceof Error ? error.message : shell.toasts.retryFailed;
        if (pendingRetryTaskId) {
          removeActiveImageTask(ownerId, pendingRetryTaskId);
          setImages((current) =>
            (Array.isArray(current) ? current : []).map((item) =>
              item.id === id && item.status === "generating" && !item.path
                ? { ...item, status: "failed", error: message }
                : item,
            ),
          );
        }
        showImageToast(id, message);
      } finally {
        imageSubmissionLocksRef.current.delete(lockKey);
      }
      return;
    }
    setImages((current) =>
      (Array.isArray(current) ? current : []).map((item) =>
        item.id === id ? { ...item, status: "generating", error: "" } : item,
      ),
    );
    try {
      const response = await projectApiFetch(
        `/api/image-tasks/${encodeURIComponent(image.taskId)}/slots/${encodeURIComponent(image.slotId)}/retry`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );
      const payload = await response.json();
      if (!response.ok || payload.ok === false)
        throw new Error(payload.error || shell.toasts.retryFailed);
      const sourceId =
        image.sourceInstanceId || edgesRef.current.find((edge) => edge.target === image.id)?.source;
      const sourceInstance = instancesRef.current.find((item) => item.id === sourceId);
      if (!sourceInstance) throw new Error(x.visualCardMissing);
      finalizingImageTasksRef.current.delete(image.taskId);
      finalizedImageTasksRef.current.delete(image.taskId);
      const draft = safeTaskDrafts[sourceInstance.id];
      appendActiveImageTask(sourceInstance.id, {
        taskId: image.taskId,
        parentImageId: image.parentImageId,
        parentGroupId: image.parentGroupId,
        business: draft?.visualBusiness,
        styleId: backendStyleId(draft?.visualStyleId),
        evalEnabled: draft?.visualEvalEnabled,
        models: draft?.models,
      });
    } catch (error) {
      setImages((current) =>
        (Array.isArray(current) ? current : []).map((item) =>
          item.id === id
            ? {
                ...item,
                status: "failed",
                error: error instanceof Error ? error.message : x.imageRetryFailed,
              }
            : item,
        ),
      );
    }
  }

  /** Queue a transparent-background derivative without ever replacing the source image. */
  async function requestImageCutout(id: string, options?: { retryDerivativeId?: string }) {
    const lockKey = `cutout:${id}`;
    if (imageSubmissionLocksRef.current.has(lockKey)) return;
    imageSubmissionLocksRef.current.add(lockKey);
    try {
      await requestImageCutoutUnlocked(id, options);
    } finally {
      imageSubmissionLocksRef.current.delete(lockKey);
    }
  }

  async function requestImageCutoutUnlocked(id: string, options?: { retryDerivativeId?: string }) {
    const retryDerivativeId = options?.retryDerivativeId;
    const currentImages = imagesRef.current;
    const source = currentImages.find((item) => item.id === id);
    if (!source?.path) {
      showImageToast(retryDerivativeId ?? id, x.noCutoutFile);
      return;
    }
    if (hasActiveCutoutForSource(currentImages, source.id, retryDerivativeId)) {
      showImageToast(retryDerivativeId ?? id, x.cutoutInProgress);
      return;
    }
    const existingRetryCard = retryDerivativeId
      ? currentImages.find((item) => item.id === retryDerivativeId)
      : undefined;
    const context = getCanvasHostContext();
    const isCurrent = () => {
      const current = getCanvasHostContext();
      return (
        current.projectId === context.projectId &&
        current.workspaceContext?.workspaceId === context.workspaceContext?.workspaceId &&
        current.workspaceContext?.workspaceMemberId === context.workspaceContext?.workspaceMemberId
      );
    };
    const owner = findSourceInstanceForImage(source);
    const draft = resolveConnectedVisualSourceDraft(safeTaskDrafts, source.id, owner?.id);
    const availableImages = getCanvasMediaSnapshot().image;
    const preferredRaw = draft?.models?.[0] ?? defaultVisualModel;
    const transparentCandidate =
      availableImages.find(
        (item) =>
          item.id === preferredRaw && item.imageCapabilities?.transparentBackground === true,
      ) ?? availableImages.find((item) => item.imageCapabilities?.transparentBackground === true);
    let model: string;
    try {
      model = visualModelToNativeMediaModel(transparentCandidate?.id ?? preferredRaw);
    } catch {
      showImageToast(retryDerivativeId ?? id, shell.errors.modelUnavailable);
      return;
    }
    const display = getImageDisplaySize(source.naturalWidth, source.naturalHeight);
    let placedX: number;
    let placedY: number;
    if (existingRetryCard) {
      placedX = existingRetryCard.x;
      placedY = existingRetryCard.y;
    } else {
      const scene = buildChildPlacementScene();
      const parentAnchor = resolveVisibleParentAnchor(scene, source.id) ?? {
        x: source.x,
        y: source.y,
        width: display.width,
        height: display.height,
      };
      const placed = placeChildCardBesideParent({
        parent: parentAnchor,
        size: display,
        obstacles: collectVisibleCanvasObstacles(scene),
      });
      placedX = placed.x;
      placedY = placed.y;
    }
    const derivativeId =
      existingRetryCard?.id ??
      `cutout-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const output = projectLayoutPath(
      PROJECT_LAYOUT.images,
      `cutouts/${source.id}-${Date.now().toString(36)}.png`,
    );
    const requestId = crypto.randomUUID();
    const taskId = `canvas-${requestId}`;
    const derivative: WorkbenchImage = {
      id: derivativeId,
      name:
        existingRetryCard?.name ||
        x.cutoutSuffixDot(source.name.replace(/(\.[^.]+)?$/, "") || shell.labels.image),
      x: placedX,
      y: placedY,
      naturalWidth: source.naturalWidth,
      naturalHeight: source.naturalHeight,
      ratio: source.ratio,
      resolution: source.resolution,
      status: "generating",
      generatingStartedAt: Date.now(),
      taskId,
      cutoutTaskId: taskId,
      cutoutSourceImageId: source.id,
      parentImageId: source.id,
      model,
      prompt: x.keepSubjectTransparent,
      assetKind: "cutout",
    };
    await submitCanvasCutout({
      isCurrent,
      stage: () =>
        setImages((current) =>
          isCurrent()
            ? stageCanvasCutout(Array.isArray(current) ? current : [], {
                sourceId: source.id,
                taskId,
                derivative,
                retryDerivativeId: existingRetryCard?.id,
              })
            : current,
        ),
      flush: flushCanvas,
      exists: () =>
        ((getCanvasSnapshot().workbenchImages ?? []) as WorkbenchImage[]).some(
          (item) => item.id === derivativeId && item.taskId === taskId,
        ),
      submit: () =>
        submitMedia({
          surface: "image",
          fallbackModels: [],
          model,
          operation: "cutout",
          clientRequestId: requestId,
          canvasDelivery: {
            nodeId: derivativeId,
            kind: "image",
            basePath: "",
            baseVersion: "",
            fileUrl: projectFileUrl(output, context),
          },
          image: source.path,
          aspect: source.ratio || "1:1",
          output,
          slot: { id: derivativeId, kind: "canvas-cutout", label: x.transparentCutout },
          lineage: { sourceNodeIds: [source.id], sourceAssetPath: source.path },
        }),
      accepted: (acceptedTaskId) => {
        if (acceptedTaskId && acceptedTaskId !== taskId && isCurrent()) {
          setImages((current) =>
            (Array.isArray(current) ? current : []).map((item) => {
              if (item.id === source.id && item.cutoutTaskId === taskId) {
                return { ...item, cutoutTaskId: acceptedTaskId };
              }
              if (item.id === derivativeId && item.taskId === taskId) {
                return {
                  ...item,
                  taskId: acceptedTaskId,
                  cutoutTaskId: item.cutoutTaskId === taskId ? acceptedTaskId : item.cutoutTaskId,
                };
              }
              return item;
            }),
          );
        }
      },
      failed: (message) => {
        setImages((current) =>
          isCurrent()
            ? failCanvasCutout(current, { sourceId: source.id, derivativeId, taskId }, message)
            : current,
        );
        showImageToast(existingRetryCard ? derivativeId : source.id, message);
      },
    });
  }

  const prevImageReferenceResourcesRef = React.useRef<
    Array<{ id: string; name: string; path: string; src: string | undefined; kind: "image" }>
  >([]);
  const imageReferenceResources = React.useMemo(() => {
    const next = (Array.isArray(images) ? images : [])
      .filter(
        (image): image is WorkbenchImage & { path: string } =>
          Boolean(image.path) && (!image.status || image.status === "ready"),
      )
      .map((image) => ({
        id: image.id,
        name: image.name,
        path: image.path,
        src: image.src,
        kind: "image" as const,
      }));
    const prev = prevImageReferenceResourcesRef.current;
    if (
      prev.length === next.length &&
      prev.every(
        (item, idx) =>
          item.id === next[idx]?.id &&
          item.name === next[idx]?.name &&
          item.path === next[idx]?.path &&
          item.src === next[idx]?.src,
      )
    ) {
      return prev;
    }
    prevImageReferenceResourcesRef.current = next;
    return next;
  }, [images]);

  function syncImageNaturalSize(
    imageId: string,
    width: number,
    height: number,
    fallbackImage?: WorkbenchImage,
  ) {
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return;
    const roundedW = Math.round(width);
    const roundedH = Math.round(height);
    const patchImage = (image: WorkbenchImage): WorkbenchImage => {
      const display = isCanvasCardAspectMismatched(image.width, image.height, roundedW, roundedH)
        ? getImageDisplaySize(roundedW, roundedH)
        : undefined;
      return {
        ...image,
        naturalWidth: roundedW,
        naturalHeight: roundedH,
        ...(display ? { width: display.width, height: display.height } : {}),
      };
    };
    setImages((current) => {
      const list = Array.isArray(current) ? current : [];
      if (!list.some((image) => image.id === imageId)) {
        return fallbackImage ? [...list, patchImage(fallbackImage)] : current;
      }
      let changed = false;
      const next = list.map((image) => {
        if (image.id !== imageId) return image;
        const needsUpdate =
          image.naturalWidth !== roundedW ||
          image.naturalHeight !== roundedH ||
          isCanvasCardAspectMismatched(image.width, image.height, roundedW, roundedH);
        if (!needsUpdate) return image;
        changed = true;
        return patchImage(image);
      });
      return changed ? next : current;
    });
  }

  const imageCallbacksHandlersRef = React.useRef({
    uploadImageFile,
    setImages,
    saveEditedImage,
    saveAnnotatedImageAsDerivative,
    rotateImage,
    requestImageCutout,
    addImageToChat,
    sendAnnotatedToAI,
    replaceImage,
    downloadImage,
    generateVisualFromImage,
    removeImage,
    duplicateImage,
    retryImage,
    addConnectedNode,
    syncImageNaturalSize,
  });
  imageCallbacksHandlersRef.current = {
    uploadImageFile,
    setImages,
    saveEditedImage,
    saveAnnotatedImageAsDerivative,
    rotateImage,
    requestImageCutout,
    addImageToChat,
    sendAnnotatedToAI,
    replaceImage,
    downloadImage,
    generateVisualFromImage,
    removeImage,
    duplicateImage,
    retryImage,
    addConnectedNode,
    syncImageNaturalSize,
  };

  // Ref-backed handlers keep object identity stable across renders while always reading latest state.
  const imageCallbacks = React.useMemo(
    () => ({
      referenceResources: imageReferenceResources,
      onUploadReference: (...args: Parameters<typeof uploadImageFile>) =>
        imageCallbacksHandlersRef.current.uploadImageFile(...args),
      onDraftChange: (id: string, draft: ContinueGenerateParams) =>
        imageCallbacksHandlersRef.current.setImages((current) =>
          current.map((image) => (image.id === id ? { ...image, generationDraft: draft } : image)),
        ),
      // 画布内裁剪完成：直接替换该节点图片，不再打开弹窗
      onCropCommit: (id: string, file: File, meta: { width: number; height: number }) =>
        imageCallbacksHandlersRef.current.saveEditedImage(id, file, meta),
      onAnnotationCommit: (id: string, file: File, meta: { width: number; height: number }) =>
        imageCallbacksHandlersRef.current.saveAnnotatedImageAsDerivative(id, file, meta),
      onRotate: (id: string) => {
        void imageCallbacksHandlersRef.current.rotateImage(id, 90);
      },
      onCutout: (id: string) => {
        void imageCallbacksHandlersRef.current.requestImageCutout(id);
      },
      onAddToChat: (id: string) => {
        void imageCallbacksHandlersRef.current.addImageToChat(id);
      },
      onSendAnnotatedToAI: (id: string, file: File, instruction: string) =>
        imageCallbacksHandlersRef.current.sendAnnotatedToAI(id, file, instruction),
      onReplace: (id: string, file: File) => {
        void imageCallbacksHandlersRef.current.replaceImage(id, file);
      },
      onDownload: (id: string) => {
        void imageCallbacksHandlersRef.current.downloadImage(id);
      },
      onGenerate: (...args: Parameters<typeof generateVisualFromImage>) =>
        imageCallbacksHandlersRef.current.generateVisualFromImage(...args),
      onRemove: (...args: Parameters<typeof removeImage>) =>
        imageCallbacksHandlersRef.current.removeImage(...args),
      onDuplicate: (...args: Parameters<typeof duplicateImage>) =>
        imageCallbacksHandlersRef.current.duplicateImage(...args),
      onRetry: (id: string) => {
        void imageCallbacksHandlersRef.current.retryImage(id);
      },
      onAddConnectedNode: (...args: Parameters<typeof addConnectedNode>) =>
        imageCallbacksHandlersRef.current.addConnectedNode(...args),
    }),
    [imageReferenceResources],
  );

  function updateDraft(instanceId: string, update: Partial<TaskDraft>) {
    setTaskDrafts((current) => {
      const prev = normalizeTaskDrafts(current)[instanceId] || { text: "", attachments: [] };
      return {
        ...normalizeTaskDrafts(current),
        [instanceId]: {
          ...prev,
          text: prev.text || "",
          attachments: prev.attachments || [],
          ...update,
        },
      };
    });
  }

  function appendActiveImageTask(instanceId: string, task: ActiveImageTask) {
    setTaskDrafts((current) => {
      const drafts = normalizeTaskDrafts(current);
      const previous = drafts[instanceId] || { text: "", attachments: [] };
      const active = previous.activeImageTasks || [];
      if (active.some((item) => item.taskId === task.taskId)) return current;
      return {
        ...drafts,
        [instanceId]: {
          ...previous,
          activeImageTasks: [...active, task],
          imageTaskId: undefined,
        },
      };
    });
  }

  function removeActiveImageTask(instanceId: string, taskId: string) {
    setTaskDrafts((current) => {
      const drafts = normalizeTaskDrafts(current);
      const previous = drafts[instanceId];
      if (!previous) return current;
      return {
        ...drafts,
        [instanceId]: {
          ...previous,
          activeImageTasks: (previous.activeImageTasks || []).filter(
            (item) => item.taskId !== taskId,
          ),
          imageTaskId: previous.imageTaskId === taskId ? undefined : previous.imageTaskId,
        },
      };
    });
  }

  function replaceActiveImageTaskId(instanceId: string, oldTaskId: string, newTaskId: string) {
    if (!oldTaskId || !newTaskId || oldTaskId === newTaskId) return;
    setTaskDrafts((current) => {
      const drafts = normalizeTaskDrafts(current);
      const previous = drafts[instanceId];
      if (!previous) return current;
      const active = previous.activeImageTasks || [];
      if (!active.some((item) => item.taskId === oldTaskId)) return current;
      const seen = new Set<string>();
      const nextActive: ActiveImageTask[] = [];
      for (const item of active) {
        const nextItem = item.taskId === oldTaskId ? { ...item, taskId: newTaskId } : item;
        if (seen.has(nextItem.taskId)) continue;
        seen.add(nextItem.taskId);
        nextActive.push(nextItem);
      }
      return {
        ...drafts,
        [instanceId]: {
          ...previous,
          activeImageTasks: nextActive,
          imageTaskId: previous.imageTaskId === oldTaskId ? newTaskId : previous.imageTaskId,
        },
      };
    });
  }

  function reconcileAcceptedImageTaskId(
    instanceId: string,
    targetId: string,
    oldTaskId: string,
    newTaskId: string,
  ) {
    if (!oldTaskId || !newTaskId || oldTaskId === newTaskId) return;
    replaceActiveImageTaskId(instanceId, oldTaskId, newTaskId);
    setImages((current) =>
      (Array.isArray(current) ? current : []).map((item) =>
        (item.id === targetId || item.taskId === oldTaskId) && item.taskId === oldTaskId
          ? { ...item, taskId: newTaskId }
          : item,
      ),
    );
  }

  /**
   * 给附件生成 AI 可直接执行的读法。
   * 关键：Read 工具会直接拒绝 docx/xlsx/pdf 等二进制（报 "cannot read binary files"），
   * 笼统写「去读附件」等于让 AI 撞墙后放弃。按扩展名给确定命令，AI 照抄即可。
   * 一律用系统自带或项目已依赖的工具，不引入新依赖、不写死本机路径。
   */
  function attachmentReadHint(name: string): string {
    const ext = name.toLowerCase().split(".").pop() || "";
    if (["md", "txt", "json", "csv", "log", "yml", "yaml"].includes(ext)) {
      return x.readWithReadTool;
    }
    if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) {
      return x.viewWithReadTool;
    }
    if (["docx", "doc", "odt", "rtf", "wordml"].includes(ext)) {
      return x.readDocViaTextutil;
    }
    if (["xlsx", "xlsm", "xls"].includes(ext)) {
      return x.readXlsxHint;
    }
    if (ext === "pdf") {
      return x.readPdfHint;
    }
    return shell.agentHints.probeType;
  }

  /** 把附件清单渲染成指令片段：显式列出路径 + 读法，不让 AI 去 intake JSON 里挖 */
  function attachmentInstruction(attachments: TaskAttachment[]): string {
    if (!attachments.length) return "";
    const lines = attachments.map((item, index) =>
      item.content !== undefined
        ? shell.content.attachmentInline(index + 1, item.name, item.content.slice(0, 60_000))
        : shell.content.attachmentPath(
            index + 1,
            item.name,
            item.path,
            attachmentReadHint(item.name),
          ),
    );
    return [
      shell.content.attachmentMustRead(attachments.length),
      ...lines,
      shell.agentHints.replacePath,
    ].join("\n");
  }

  function imageTaskAttachments(attachments: readonly TaskAttachment[]): TaskAttachment[] {
    return attachments.filter((attachment) => attachment.mimeType.startsWith("image/"));
  }

  async function textAttachmentContext(attachments: readonly TaskAttachment[]): Promise<string> {
    const invalid = attachments.find((item) => item.validationError);
    if (invalid) throw new Error(invalid.validationError);
    const textual = attachments.filter((attachment) => {
      const kind = classifyCanvasAttachmentMedia(attachment);
      return kind === "text" || kind === "file";
    });
    if (textual.length === 0) return "";
    const sections = await Promise.all(
      textual.map(async (attachment) => {
        const rawContent =
          attachment.content !== undefined
            ? attachment.content
            : await (async () => {
                const response = await fetch(projectFileUrl(attachment.path));
                if (!response.ok)
                  throw new Error(
                    shell.errors.linkedAttachmentHttp(attachment.name, response.status),
                  );
                return response.text();
              })();
        const readable = extractReadableCanvasAttachmentText(
          rawContent,
          attachment.mimeType,
          attachment.path,
          4_000,
        );
        if (!readable) return "";
        return shell.content.attachmentBlock(attachment.name, readable);
      }),
    );
    return sections.filter(Boolean).join("\n\n");
  }

  async function addAttachments(
    instanceId: string,
    files: ReferenceUploadFiles,
  ): Promise<readonly TaskAttachment[] | false> {
    if (!files?.length) return false;
    setFeedback((current) => ({ ...current, [instanceId]: shell.toasts.savingAttachments }));
    try {
      const context = getCanvasHostContext();
      const saved = await Promise.all(
        [...files].map((file) => uploadCanvasAttachment(file, context)),
      );
      if (getCanvasHostContext().projectId !== context.projectId)
        throw new Error(shell.errors.projectSwitched);
      setTaskDrafts((current) => {
        const drafts = normalizeTaskDrafts(current);
        const draft = drafts[instanceId] || { text: "", attachments: [] };
        return {
          ...drafts,
          [instanceId]: { ...draft, attachments: [...draft.attachments, ...saved] },
        };
      });
      const showsPreview =
        saved.some((file) => file.mimeType.startsWith("image/")) &&
        instancesRef.current.some((item) => item.id === instanceId && item.kind === "visual");
      setFeedback((currentFeedback) => ({
        ...currentFeedback,
        [instanceId]: showsPreview ? "" : shell.toasts.addedAttachments(saved.length),
      }));
      return saved;
    } catch (error) {
      const reason = error instanceof Error ? error : new Error(shell.errors.attachmentSaveFailed);
      setFeedback((current) => ({ ...current, [instanceId]: reason.message }));
      // Picker owners keep their selection open and show this specific error.
      throw reason;
    }
  }

  function removeAttachment(instanceId: string, path: string) {
    const draft = safeTaskDrafts[instanceId] || { text: "", attachments: [] };
    updateDraft(instanceId, {
      attachments: draft.attachments.filter((item) => item.path !== path),
    });
  }

  async function sendTask(instance: CanvasInstance, draftOverride?: TaskDraft) {
    const draft = draftOverride || safeTaskDrafts[instance.id] || { text: "", attachments: [] };
    const text = draft.text.trim();
    const isVisual = instance.kind === "visual";
    if (isVisual) {
      // 图片节点统一走通用媒体生成路径。
      const linkedHash = linkedAttachmentsFingerprint(
        draft.attachments.filter((attachment) => Boolean(attachment.sourceNodeId)),
      );
      if (linkedHash) {
        updateDraft(instance.id, { lastGeneratedInputsHash: linkedHash });
      }
      await generateImageDirect(instance, {
        ...draft,
        ...(linkedHash ? { lastGeneratedInputsHash: linkedHash } : {}),
        visualBusiness: undefined,
        visualStyleId: undefined,
        visualAssetId: undefined,
        visualAssetPath: undefined,
        visualAssetPromptPath: undefined,
        visualAssetTitle: undefined,
        visualAssetThumbnailPath: undefined,
        visualEvalEnabled: false,
        rawPrompt: true,
      });
      return;
    }
    // 视觉卡在上面已全部 return；其它通用任务走 Intake。
    if (!text && !draft.attachments.length) {
      setFeedback((current) => ({ ...current, [instance.id]: shell.errors.needTaskOrAttachment }));
      return;
    }
    const meta = cardMeta(canvasLocale)[instance.kind];
    setSendingId(instance.id);
    setFeedback((current) => ({ ...current, [instance.id]: shell.toasts.sendingToAi }));
    try {
      const message = [
        text || shell.prompts.startWithAttachments(meta.title),
        attachmentInstruction(draft.attachments),
      ]
        .filter(Boolean)
        .join("\n\n");
      await submitAgentTask(message, {
        kind: "instruction-card",
        title: meta.title,
        visiblePrompt: text.trim() || meta.title,
      });
      updateDraft(instance.id, { text: "", attachments: [] });
      setFeedback((current) => ({
        ...current,
        [instance.id]: shell.toasts.sentToAi,
      }));
    } catch (error) {
      setFeedback((current) => ({
        ...current,
        [instance.id]: error instanceof Error ? error.message : shell.errors.sendFailed,
      }));
    } finally {
      setSendingId("");
    }
  }

  function findNextGeneratedImagePosition(
    instance: CanvasInstance,
    occupied: WorkbenchImage[],
    parentImageId?: string,
    parentGroupId?: string,
    expectedSize?: { width: number; height: number },
  ) {
    const scene = buildChildPlacementScene(occupied);
    const anchorId = parentGroupId || parentImageId || instance.id;
    const parentAnchor = resolveVisibleParentAnchor(scene, anchorId) ?? {
      x: instance.x,
      y: instance.y,
      width: 340,
      height: 340,
    };
    const childSize = expectedSize ?? { width: 340, height: 340 };
    return placeChildCardBesideParent({
      parent: parentAnchor,
      size: childSize,
      obstacles: collectVisibleCanvasObstacles(scene),
    });
  }

  async function syncImageTaskSlots(
    instance: CanvasInstance,
    task: ImageTask,
    parentImageId?: string,
    _taskBusiness?: VisualBusiness,
    parentGroupId?: string,
    shouldApply: () => boolean = () => true,
    embedFirstOutput?: boolean,
    replacement?: ActiveImageTask["replacement"],
  ) {
    if (replacement && !task.slots?.length && task.outputs?.length) {
      task = {
        ...task,
        slots: task.outputs.map((output, index) => ({
          slotId: output.slotId || `${task.id}-${index}`,
          variantIndex: 1,
          variant: "",
          model: output.model,
          outputIndex: index + 1,
          status: "completed" as const,
          path: output.path,
          name: output.name,
          error: "",
        })),
      };
    }
    if (!task.slots?.length) return;
    const completedSizes = new Map<string, { width: number; height: number }>();
    await Promise.all(
      task.slots.map(async (slot) => {
        const current = imagesRef.current.find((image) => image.slotId === slot.slotId);
        if (slot.status !== "completed" || !slot.path || current?.status === "ready") return;
        completedSizes.set(slot.slotId, await probeImageSize(imageFileUrl(slot.path)));
      }),
    );

    if (!shouldApply()) return;
    setImages((current) => {
      if (!shouldApply()) return current;
      const source = Array.isArray(current) ? current : [];
      if (replacement) {
        // No placeholder/child node for an in-card edit. Deleted or superseded
        // targets stay untouched; failures leave the previous result visible.
        return applyCanvasImageReplacement(
          source,
          replacement,
          task.slots!.flatMap((slot) => {
            if (slot.status !== "completed" || !slot.path) return [];
            const size = completedSizes.get(slot.slotId);
            return [
              {
                path: slot.path,
                src: imageFileUrl(slot.path),
                naturalWidth: size?.width,
                naturalHeight: size?.height,
              },
            ];
          }),
        );
      }
      const bySlot = new Map(source.map((image) => [image.slotId, image]));
      const occupied = [...source];
      let hasEmbeddedPrimary = source.some(
        (image) => image.sourceInstanceId === instance.id && image.embeddedInSource,
      );
      const slotImages = task.slots!.map((slot, slotIndex): WorkbenchImage => {
        const existing = bySlot.get(slot.slotId);
        const size = completedSizes.get(slot.slotId);
        const incomingStatus =
          slot.status === "completed"
            ? "ready"
            : slot.status === "failed"
              ? "failed"
              : "generating";
        const status =
          existing?.status === "ready" && incomingStatus !== "ready"
            ? "ready"
            : existing?.status === "failed" && incomingStatus === "generating"
              ? "failed"
              : incomingStatus;
        const completedPath = slot.status === "completed" ? slot.path : undefined;
        const variantIndex = Math.max(0, (slot.variantIndex || 1) - 1);
        const variantPrompt =
          task.retryContext?.variants?.[variantIndex] || task.retryContext?.variants?.[0];
        const embeddedInSource = existing
          ? Boolean(existing.embeddedInSource)
          : Boolean(
              !parentImageId &&
                !parentGroupId &&
                !isGroupedOutputSource(instance.id, parentImageId, parentGroupId) &&
                (embedFirstOutput === undefined
                  ? !hasEmbeddedPrimary
                  : embedFirstOutput && slotIndex === 0),
            );
        if (embeddedInSource) hasEmbeddedPrimary = true;
        const expectedSize = getImageDisplaySize(
          size?.width || existing?.naturalWidth,
          size?.height || existing?.naturalHeight,
        );
        const position = embeddedInSource
          ? { x: instance.x, y: instance.y }
          : existing
            ? { x: existing.x, y: existing.y }
            : findNextGeneratedImagePosition(
                instance,
                occupied,
                parentImageId,
                parentGroupId,
                expectedSize,
              );
        const image: WorkbenchImage = {
          id: existing?.id || `img-slot-${slot.slotId}`,
          src: completedPath ? imageFileUrl(completedPath) : existing?.src,
          path: completedPath || existing?.path,
          name: slot.name || `${slot.variant} · ${slot.model} · ${slot.outputIndex}`,
          x: position.x,
          y: position.y,
          naturalWidth: size?.width || existing?.naturalWidth,
          naturalHeight: size?.height || existing?.naturalHeight,
          status,
          taskId: task.id,
          slotId: slot.slotId,
          ratio: (slot.ratio ||
            task.ratio ||
            task.ratios?.[0] ||
            existing?.ratio) as WorkbenchImage["ratio"],
          model: slot.model,
          variant: slot.variant,
          outputIndex: slot.outputIndex,
          prompt: existing?.prompt || variantPrompt?.prompt,
          negativePrompt: existing?.negativePrompt || variantPrompt?.negative,
          resolution: existing?.resolution || task.resolution,
          error: status === "ready" ? undefined : slot.error || existing?.error,
          sourceInstanceId: existing?.sourceInstanceId || instance.id,
          embeddedInSource,
          parentImageId: existing?.parentImageId || parentImageId,
          parentGroupId: existing?.parentGroupId || parentGroupId,
          excludeFromAutoGroup: existing
            ? existing.excludeFromAutoGroup
            : isGroupedOutputSource(instance.id, parentImageId, parentGroupId),
          assetKind: existing?.assetKind || "generated",
          ...(existing?.mediaRequest ? { mediaRequest: existing.mediaRequest } : {}),
        };
        if (!existing) occupied.push(image);
        return image;
      });
      const slotIds = new Set(task.slots!.map((slot) => slot.slotId));
      const replaceEmbeddedPrimary =
        embedFirstOutput === true &&
        !parentImageId &&
        !parentGroupId &&
        !isGroupedOutputSource(instance.id, parentImageId, parentGroupId);
      return [
        ...source.filter(
          (image) =>
            !slotIds.has(image.slotId || "") &&
            !(
              replaceEmbeddedPrimary &&
              image.sourceInstanceId === instance.id &&
              image.embeddedInSource
            ),
        ),
        ...slotImages,
      ];
    });
  }

  function isGroupedOutputSource(
    instanceId: string,
    parentImageId?: string,
    parentGroupId?: string,
  ) {
    const ids = new Set([instanceId, parentImageId].filter(Boolean));
    return (
      Boolean(parentGroupId) ||
      [...organizationGroups, ...imageGroupsRef.current].some((group) =>
        group.memberIds.some((id) => ids.has(id)),
      )
    );
  }

  async function generateNativeImageDirectUnlocked(instance: CanvasInstance, draft: TaskDraft) {
    let linkedTextContext = "";
    try {
      linkedTextContext = await textAttachmentContext(draft.attachments);
    } catch (error) {
      setFeedback((current) => ({
        ...current,
        [instance.id]: error instanceof Error ? error.message : shell.errors.linkedAttachmentFailed,
      }));
      return;
    }
    const imageAttachments = imageTaskAttachments(draft.attachments);
    const basePrompt =
      draft.text.trim() ||
      (imageAttachments.length
        ? shell.prompts.fromReference
        : linkedTextContext
          ? shell.prompts.fromText
          : "");
    const prompt = [basePrompt, linkedTextContext].filter(Boolean).join("\n\n");
    if (!prompt) {
      setFeedback((current) => ({ ...current, [instance.id]: shell.errors.needPromptOrReference }));
      return;
    }
    const model = resolveDraftVisualModel({
      draftModel: draft.models?.[0],
      explicit: draft.modelExplicitlySelected,
      hasReferenceImages: imageAttachments.length > 0,
      catalog: getCanvasMediaSnapshot(),
    });
    let modelId: string;
    try {
      modelId = visualModelToNativeMediaModel(model);
    } catch {
      setFeedback((current) => ({ ...current, [instance.id]: shell.errors.modelUnavailable }));
      return;
    }
    const ratio = draft.imageRatios?.[0] || draft.imageRatio || "1:1";
    const resolution = draft.imageResolution || "2K";
    const count = Math.min(4, Math.max(1, draft.imageCount || 1));
    const batchId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const jobs = Array.from({ length: count }, (_, outputIndex) => ({ ratio, outputIndex }));
    const generationParent = resolveGenerationParent({
      instanceId: instance.id,
      sourceImageId: draft.sourceImageId,
      sourceGroupId: draft.sourceGroupId,
      images: imagesRef.current,
      edges: edgesRef.current,
      hasEmbeddedOutput: imagesRef.current.some(
        (image) => image.sourceInstanceId === instance.id && image.embeddedInSource && image.path,
      ),
    });
    const requestLineage = resolveImageGenerationLineage({
      instanceId: instance.id,
      sourceImageId: generationParent.parentImageId,
      sourceGroupId: generationParent.parentGroupId,
      outputIndex: 0,
    });
    if (requestLineage.markSourceCardBusy) {
      setSendingId(instance.id);
      setFeedback((current) => ({ ...current, [instance.id]: shell.toasts.imageJobQueued }));
    }
    const attempts: Array<{ targetId: string; tracked: ActiveImageTask; body: Submission }> = [];
    const rejectAttempt = (targetId: string, taskId: string, message: string) => {
      removeActiveImageTask(instance.id, taskId);
      setImages((current) =>
        (Array.isArray(current) ? current : []).map((image) =>
          image.id === targetId &&
          image.taskId === taskId &&
          image.status === "generating" &&
          !image.path
            ? { ...image, status: "failed", error: message }
            : image,
        ),
      );
    };
    try {
      for (const [jobIndex, job] of jobs.entries()) {
        const lineage = resolveImageGenerationLineage({
          instanceId: instance.id,
          sourceImageId: generationParent.parentImageId,
          sourceGroupId: generationParent.parentGroupId,
          outputIndex: jobIndex,
        });
        const ratioKey = job.ratio.replace(":", "x");
        const outputPath = projectLayoutPath(
          PROJECT_LAYOUT.images,
          `${instance.id}-${batchId}-${ratioKey}-${job.outputIndex + 1}.png`,
        );
        const requestId = crypto.randomUUID();
        const predictedTaskId = `canvas-${requestId}`;
        const tracked: ActiveImageTask = {
          taskId: predictedTaskId,
          nativeMedia: true,
          backendOwned: true,
          embedInSource: lineage.embedInSource,
          parentImageId: lineage.parentImageId,
          parentGroupId: lineage.parentGroupId,
          models: [model],
          ratio: job.ratio,
          resolution,
          modelId,
          outputPath,
          startedAt: Date.now(),
        };
        const mediaRequest: Record<string, unknown> = {
          surface: "image",
          // Pin a single provider only when the user explicitly chose a model on this card;
          // implicit default runs keep Settings fallbackImageModels and zero-cost CLI failover active.
          ...(draft.modelExplicitlySelected ? { fallbackModels: [] } : {}),
          model: modelId,
          prompt,
          aspect: job.ratio,
          resolution,
          ...(imageAttachments.length ? { images: imageAttachments.map((item) => item.path) } : {}),
          slot: {
            id: `${instance.id}-${batchId}-${ratioKey}-${job.outputIndex + 1}`,
            kind: "canvas-image",
            label: shell.content.imageIndex(job.outputIndex + 1),
          },
          lineage: { sourceNodeIds: [lineage.sourceNodeId] },
        };
        const targetId = `img-slot-media-${predictedTaskId}`;
        await syncImageTaskSlots(
          instance,
          nativeMediaTaskAsImageTask({ taskId: predictedTaskId, status: "queued" }, tracked),
          tracked.parentImageId,
          undefined,
          tracked.parentGroupId,
          () => true,
          tracked.embedInSource,
        );
        setImages((current) =>
          (Array.isArray(current) ? current : []).map((image) =>
            image.id === targetId ? { ...image, mediaRequest } : image,
          ),
        );
        attempts.push({
          targetId,
          tracked,
          body: {
            ...mediaRequest,
            output: outputPath,
            clientRequestId: requestId,
            canvasDelivery: {
              nodeId: targetId,
              kind: "image",
              basePath: "",
              baseVersion: "",
              fileUrl: imageFileUrl(outputPath),
            },
          },
        });
      }
      const results = await submitMedia.batch(
        attempts.map((item) => item.body),
        (body) =>
          ((getCanvasSnapshot().workbenchImages ?? []) as WorkbenchImage[]).some(
            (image) =>
              image.id === body.canvasDelivery.nodeId &&
              image.taskId === `canvas-${body.clientRequestId}`,
          ),
      );
      let accepted = 0;
      let firstFailure = "";
      for (const [index, result] of results.entries()) {
        const { targetId, tracked } = attempts[index]!;
        const predictedTaskId = tracked.taskId;
        try {
          if (result.status === "rejected") throw result.reason;
          const response = result.value;
          const payload = (await response.json().catch(() => null)) as
            | NativeMediaTask
            | { error?: string | { message?: string } }
            | null;
          if (!response.ok || !payload || !("taskId" in payload)) {
            const responseError =
              payload && "error" in payload
                ? typeof payload.error === "string"
                  ? payload.error
                  : payload.error?.message
                : "";
            throw new Error(responseError || shell.errors.createImageJobHttp(response.status));
          }
          if (payload.taskId !== predictedTaskId) {
            reconcileAcceptedImageTaskId(instance.id, targetId, predictedTaskId, payload.taskId);
            tracked.taskId = payload.taskId;
          }
          appendActiveImageTask(instance.id, tracked);
          accepted++;
          if (!payload.canvasDeliveryOwned)
            await syncImageTaskSlots(
              instance,
              nativeMediaTaskAsImageTask(payload, tracked),
              tracked.parentImageId,
              undefined,
              tracked.parentGroupId,
              () => true,
              tracked.embedInSource,
            );
        } catch (error) {
          const message = error instanceof Error ? error.message : shell.errors.unknownError;
          firstFailure ||= message;
          rejectAttempt(targetId, predictedTaskId, message);
        }
      }
      if (!requestLineage.parentImageId) {
        setFeedback((current) => ({
          ...current,
          [instance.id]: accepted
            ? shell.toasts.submittedImagesGenerating(accepted)
            : shell.errors.createImageJob(firstFailure),
        }));
      } else if (firstFailure) showImageToast(requestLineage.parentImageId, firstFailure);
    } catch (error) {
      const rawError = error instanceof Error ? error.message : shell.errors.unknownError;
      for (const item of attempts) rejectAttempt(item.targetId, item.tracked.taskId, rawError);
      const message = shell.errors.createImageJob(rawError);
      if (requestLineage.parentImageId) showImageToast(requestLineage.parentImageId, message);
      else setFeedback((current) => ({ ...current, [instance.id]: message }));
    } finally {
      if (requestLineage.markSourceCardBusy) setSendingId("");
    }
  }

  async function generateImageDirect(instance: CanvasInstance, draftOverride?: TaskDraft) {
    if (imageSubmissionLocksRef.current.has(instance.id)) return;
    imageSubmissionLocksRef.current.add(instance.id);
    // New requests always create independent outputs. A persisted replacement
    // draft must not revive the old in-card version workflow; already accepted
    // legacy tasks keep their delivery targets through ActiveImageTask.
    const draft = draftOverride || safeTaskDrafts[instance.id] || { text: "", attachments: [] };
    try {
      await generateImageDirectUnlocked(instance, { ...draft, replacement: undefined });
    } finally {
      imageSubmissionLocksRef.current.delete(instance.id);
    }
  }

  async function generateImageDirectUnlocked(instance: CanvasInstance, draftOverride?: TaskDraft) {
    await generateNativeImageDirectUnlocked(
      instance,
      draftOverride || safeTaskDrafts[instance.id] || { text: "", attachments: [] },
    );
  }

  const pendingImageTasks = React.useMemo(() => {
    const standaloneImageOwners: CanvasInstance[] = imagesRef.current
      .filter(
        (image) =>
          safeTaskDrafts[image.id]?.activeImageTasks?.length &&
          !instances.some((instance) => instance.id === image.id),
      )
      .map((image) => ({ id: image.id, kind: "visual", x: image.x, y: image.y }));
    const groupOwners: CanvasInstance[] = imageGroups
      .filter((group) => safeTaskDrafts[group.id]?.activeImageTasks?.length)
      .map((group) => ({ id: group.id, kind: "visual", x: group.x, y: group.y }));
    return [...instances, ...standaloneImageOwners, ...groupOwners]
      .filter((instance) => instance.kind === "visual")
      .flatMap((instance) => {
        const draft = safeTaskDrafts[instance.id];
        const active = [...(draft?.activeImageTasks || [])];
        if (draft?.imageTaskId && !active.some((item) => item.taskId === draft.imageTaskId)) {
          active.push({
            taskId: draft.imageTaskId,
            parentImageId: draft.sourceImageId,
            parentGroupId: draft.sourceGroupId,
            business: draft.visualBusiness,
            styleId: draft.visualStyleId,
            evalEnabled: draft.visualEvalEnabled,
            models: draft.models,
          });
        }
        return active.map((task) => ({ instance, task }));
      });
  }, [instances, safeTaskDrafts, imageGroups]);

  const pendingImageTasksRef = React.useRef(pendingImageTasks);
  pendingImageTasksRef.current = pendingImageTasks;

  // Reconcile whenever any tracked image card settles, changes taskId, or is deleted
  // (e.g. peer update, manual deletion while generating, or definitive outbox rejection).
  const trackedImageCardsSignature = React.useMemo(
    () =>
      (Array.isArray(images) ? images : [])
        .filter((item) => Boolean(item.taskId))
        .map((item) => `${item.id}:${item.taskId}:${item.status ?? ""}`)
        .join("|"),
    [images],
  );
  const activeImageTasksKey = React.useMemo(
    () =>
      pendingImageTasks
        .map(
          ({ instance, task }) =>
            `${instance.id}:${task.taskId}:${task.nativeMedia ? 1 : 0}:${task.backendOwned ? 1 : 0}`,
        )
        .join("|"),
    [pendingImageTasks],
  );

  React.useEffect(() => {
    if (!activeImageTasksKey) return;
    let refreshRequested = false;
    let disposed = false;
    let polling = false;
    const controller = new AbortController();
    const refresh = async () => {
      if (disposed) return;
      if (polling) {
        refreshRequested = true;
        return;
      }
      if (typeof document !== "undefined" && document.hidden) return;
      const currentPending = pendingImageTasksRef.current;
      if (!currentPending.length) return;
      polling = true;
      try {
        const ids = currentPending
          .filter(({ task }) => task.nativeMedia)
          .map(({ task }) => task.taskId);
        const tasks = new Map<string, NativeMediaTask>();
        for (let start = 0; start < ids.length; start += 40) {
          const response = await projectFetch(
            "/media/tasks?includeDone=1&taskIds=" +
              encodeURIComponent(ids.slice(start, start + 40).join(",")),
            { signal: controller.signal },
          );
          const result = (await response.json().catch(() => null)) as {
            tasks?: NativeMediaTask[];
            error?: string;
          } | null;
          if (!response.ok || !Array.isArray(result?.tasks))
            throw new Error(result?.error || shell.errors.queryImageJobFailed);
          for (const task of result.tasks) {
            tasks.set(task.taskId, task);
            if (task.clientRequestId) tasks.set(`canvas-${task.clientRequestId}`, task);
          }
        }
        if (disposed) return;
        await Promise.all(
          currentPending.map(async ({ instance, task: tracked }) => {
            if (
              finalizingImageTasksRef.current.has(tracked.taskId) ||
              finalizedImageTasksRef.current.has(tracked.taskId)
            )
              return;
            let terminalTask = false;
            let resolvedTaskId = tracked.taskId;
            let recoveredLocally = false;
            try {
              let task: ImageTask;
              if (tracked.nativeMedia) {
                let nativeTask = tasks.get(tracked.taskId);
                if (nativeTask && nativeTask.taskId !== tracked.taskId) {
                  resolvedTaskId = nativeTask.taskId;
                  reconcileAcceptedImageTaskId(
                    instance.id,
                    `img-slot-media-${tracked.taskId}`,
                    tracked.taskId,
                    nativeTask.taskId,
                  );
                }
                if (!nativeTask) {
                  const snapshot = getCanvasSnapshot();
                  const submissions = snapshot.workbenchMediaSubmissions as
                    | Record<string, Submission>
                    | undefined;
                  if (submissions?.[tracked.taskId.replace(/^canvas-/, "")]) return;
                  if (
                    tracked.backendOwned &&
                    imagesRef.current.some(
                      (item) => item.taskId === tracked.taskId && item.status === "failed",
                    )
                  ) {
                    terminalTask = true;
                    return;
                  }
                  // Legacy versions expired task rows. Retain the existing
                  // deterministic-file fallback for those historical tasks;
                  // new task receipts remain durable across refresh/restart.
                  const filesResponse = await projectFetch("/files", { signal: controller.signal });
                  const filesPayload = (await filesResponse.json().catch(() => null)) as {
                    files?: ProjectFile[];
                  } | null;
                  if (!filesResponse.ok || !filesPayload)
                    throw new Error(shell.errors.queryImageOutputFailed);
                  const recoveredFile = recoverNativeImageOutput(
                    filesPayload.files || [],
                    tracked.outputPath,
                    instance.id,
                  );
                  if (recoveredFile) {
                    recoveredLocally = true;
                    nativeTask = {
                      taskId: tracked.taskId,
                      status: "done",
                      model: tracked.modelId,
                      aspect: tracked.ratio,
                      resolution: tracked.resolution,
                      file: {
                        name: recoveredFile.path || recoveredFile.name,
                        mime: recoveredFile.mime,
                      },
                    };
                  } else if (tracked.startedAt && Date.now() - tracked.startedAt > 15 * 60 * 1000) {
                    recoveredLocally = true;
                    nativeTask = {
                      taskId: tracked.taskId,
                      status: "failed",
                      error: shell.errors.jobEndedNoOutput,
                    };
                  } else if (!tracked.startedAt || Date.now() - tracked.startedAt < 15_000) {
                    // Task creation receipt can lag briefly behind poll start; wait silently.
                    return;
                  } else {
                    throw new Error(shell.errors.jobNotSynced);
                  }
                }
                if (
                  tracked.backendOwned &&
                  nativeTask.canvasDelivery?.status === "pending" &&
                  nativeTask.status !== "failed" &&
                  nativeTask.status !== "interrupted" &&
                  nativeTask.status !== "cancelled"
                ) {
                  return;
                }
                if (tracked.backendOwned && nativeTask.canvasDelivery?.status === "skipped") {
                  terminalTask = true;
                  return;
                }
                if (
                  tracked.backendOwned &&
                  nativeTask.canvasDelivery?.error &&
                  !nativeTask.file?.name
                )
                  nativeTask = {
                    ...nativeTask,
                    status: "failed",
                    error: nativeTask.canvasDelivery.error,
                  };
                task = nativeMediaTaskAsImageTask(nativeTask, tracked);
              } else {
                const response = await projectApiFetch(
                  `/api/image-tasks/${encodeURIComponent(tracked.taskId)}`,
                  { signal: controller.signal },
                );
                const payload = await response.json();
                if (!response.ok || payload.ok === false)
                  throw new Error(payload.error || shell.errors.queryImageJobFailed);
                task = payload.task as ImageTask;
              }
              if (disposed) return;
              if (!tracked.backendOwned || recoveredLocally)
                await syncImageTaskSlots(
                  instance,
                  task,
                  tracked.parentImageId,
                  tracked.business,
                  tracked.parentGroupId,
                  () => !disposed,
                  tracked.embedInSource,
                  tracked.replacement,
                );
              else if (task.status === "completed" && task.outputs[0]?.path) {
                const deliveredPath = task.outputs[0].path;
                const deliveredUrl = imageFileUrl(deliveredPath);
                setImages((current) =>
                  (Array.isArray(current) ? current : []).map((item) =>
                    (item.taskId === tracked.taskId || item.taskId === resolvedTaskId) && !item.path
                      ? {
                          ...item,
                          taskId: resolvedTaskId,
                          path: deliveredPath,
                          src: deliveredUrl,
                          name: deliveredPath.split("/").at(-1) || item.name,
                          status: "ready",
                          error: undefined,
                        }
                      : item,
                  ),
                );
              } else if (task.status === "failed") {
                void refreshCanvasMediaCatalog();
                const failedMessage = localizeDaemonMessage(
                  task.error || shell.errors.roundFailedSeeCard,
                );
                setImages((current) =>
                  (Array.isArray(current) ? current : []).map((item) =>
                    (item.taskId === tracked.taskId || item.taskId === resolvedTaskId) &&
                    item.status === "generating" &&
                    !item.path
                      ? { ...item, status: "failed", error: failedMessage }
                      : item,
                  ),
                );
              }
              if (disposed) return;
              if (!["completed", "failed"].includes(task.status)) return;

              terminalTask = true;
              finalizingImageTasksRef.current.add(tracked.taskId);
              if (resolvedTaskId !== tracked.taskId) {
                finalizingImageTasksRef.current.add(resolvedTaskId);
              }
              if (!disposed) {
                const completedCount = task.slots?.length
                  ? task.slots.filter((slot) => slot.status === "completed").length
                  : task.outputs.length;
                const message =
                  task.status === "completed"
                    ? tracked.replacement
                      ? shell.toasts.generatedVersions(completedCount)
                      : shell.toasts.generatedImagesContinue(completedCount)
                    : shell.errors.roundFailed(
                        localizeDaemonMessage(
                          task.error ||
                            (tracked.replacement
                              ? shell.errors.roundFailedKeepOriginal
                              : shell.errors.roundFailedSeeCard),
                        ),
                      );
                if (tracked.parentImageId) {
                  if (task.status === "failed") notifyCanvasToast(message, "error");
                } else {
                  setFeedback((current) => ({ ...current, [instance.id]: message }));
                }
              }
            } catch (error) {
              if (!disposed && !(error instanceof DOMException && error.name === "AbortError")) {
                const message =
                  error instanceof Error ? error.message : shell.errors.restoreImageJobFailed;
                if (tracked.parentImageId) notifyCanvasToast(message, "error");
                else setFeedback((current) => ({ ...current, [instance.id]: message }));
              }
            } finally {
              finalizingImageTasksRef.current.delete(tracked.taskId);
              if (resolvedTaskId !== tracked.taskId) {
                finalizingImageTasksRef.current.delete(resolvedTaskId);
              }
              // 任务已进入终态就必须退出源卡的 busy 计数。
              // 交付失败只影响结果卡，不能让已完成的来源节点永久显示“生成中”。
              if (!disposed && terminalTask) {
                removeActiveImageTask(instance.id, tracked.taskId);
                if (resolvedTaskId !== tracked.taskId) {
                  removeActiveImageTask(instance.id, resolvedTaskId);
                }
              }
            }
          }),
        );
      } catch (error) {
        if (!disposed && !controller.signal.aborted) {
          const message = error instanceof Error ? error.message : shell.errors.queryImageJobFailed;
          setFeedback((current) => ({
            ...current,
            ...Object.fromEntries(currentPending.map(({ instance }) => [instance.id, message])),
          }));
        }
      } finally {
        polling = false;
        if (refreshRequested && !disposed) {
          refreshRequested = false;
          void refresh();
        }
      }
    };
    const wake = () => {
      void refresh();
    };
    const off = onLoomCanvasEvent("loom:canvas-refresh-now", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    // Slow safety-net sweep (>=30s) so active cards never stay stuck if WebSocket is unavailable
    // (e.g. hidden tab or offline gap) and a card was skipped/deleted without bumping canvas revision.
    const sweepTimer = window.setInterval(wake, 30_000);
    wake();
    return () => {
      disposed = true;
      off();
      window.clearInterval(sweepTimer);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeImageTasksKey, trackedImageCardsSignature]);

  const cardCallbacksHandlersRef = React.useRef({
    history,
    onRemove: onNodeRemove,
    onDuplicate: duplicateInstance,
    updateDraft,
    addAttachments,
    removeAttachment,
    sendTask,
    addConnectedNode,
  });
  cardCallbacksHandlersRef.current = {
    history,
    onRemove: onNodeRemove,
    onDuplicate: duplicateInstance,
    updateDraft,
    addAttachments,
    removeAttachment,
    sendTask,
    addConnectedNode,
  };

  const cardCallbacks = React.useMemo(
    () => ({
      onRemove: (...args: Parameters<typeof onNodeRemove>) =>
        cardCallbacksHandlersRef.current.onRemove(...args),
      onDuplicate: (...args: Parameters<typeof duplicateInstance>) =>
        cardCallbacksHandlersRef.current.onDuplicate(...args),
      onDraftChange: (instanceId: string, text: string) =>
        cardCallbacksHandlersRef.current.history.run(
          () => cardCallbacksHandlersRef.current.updateDraft(instanceId, { text }),
          { mergeKey: `draft:${instanceId}`, mergeWindowMs: 2500 },
        ),
      onDraftPatch: (instanceId: string, patch: Partial<TaskDraft>) =>
        cardCallbacksHandlersRef.current.updateDraft(instanceId, patch),
      onAddAttachments: (instanceId: string, files: ReferenceUploadFiles) =>
        cardCallbacksHandlersRef.current.addAttachments(instanceId, files),
      onRemoveAttachment: (...args: Parameters<typeof removeAttachment>) =>
        cardCallbacksHandlersRef.current.removeAttachment(...args),
      onSend: (instance: CanvasInstance, draftOverride?: TaskDraft) => {
        void cardCallbacksHandlersRef.current.sendTask(instance, draftOverride);
      },
      onAnalyze: (instance: CanvasInstance) => {
        void cardCallbacksHandlersRef.current.sendTask(instance);
      },
      onAddConnectedNode: (...args: Parameters<typeof addConnectedNode>) =>
        cardCallbacksHandlersRef.current.addConnectedNode(...args),
    }),
    [],
  );

  const prevSharedVisualResourcesRef = React.useRef<
    Array<CanvasReferenceResource & { naturalWidth?: number; naturalHeight?: number }>
  >([]);
  const sharedVisualResources = React.useMemo<CanvasReferenceResource[]>(() => {
    const next = (Array.isArray(images) ? images : [])
      .filter((image) => image.status !== "generating" && Boolean(image.path))
      .map((image) => ({
        id: image.id,
        name: image.name,
        path: image.path,
        src: image.src,
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
      }));
    const prev = prevSharedVisualResourcesRef.current;
    if (
      prev.length === next.length &&
      prev.every(
        (item, idx) =>
          item.id === next[idx]?.id &&
          item.name === next[idx]?.name &&
          item.path === next[idx]?.path &&
          item.src === next[idx]?.src &&
          item.naturalWidth === next[idx]?.naturalWidth &&
          item.naturalHeight === next[idx]?.naturalHeight,
      )
    ) {
      return prev;
    }
    prevSharedVisualResourcesRef.current = next;
    return next;
  }, [images]);
  const prevCanvasMediaResourcesRef = React.useRef<CanvasReferenceResource[]>([]);
  const canvasMediaResources = React.useMemo<CanvasReferenceResource[]>(() => {
    const next: CanvasReferenceResource[] = [
      ...(Array.isArray(images) ? images : [])
        .filter((image) => image.status !== "generating" && Boolean(image.path))
        .map((image) => ({
          id: image.id,
          name: image.name,
          path: image.path,
          src: image.src,
          kind: "image" as const,
          mimeType: "image/*",
          sourceInstanceId: image.sourceInstanceId,
        })),
      ...(Array.isArray(basicNodes) ? basicNodes : []).flatMap((node) => {
        const activeVideo =
          node.kind === "video"
            ? (node.videoResults?.find((result) => result.id === node.activeVideoResultId) ??
              node.videoResults?.at(-1))
            : undefined;
        const path = node.projectFilePath || activeVideo?.path || node.videoTask?.path;
        const mimeType = node.sourceMime || (node.kind === "video" && path ? "video/mp4" : "");
        const kind = (
          mimeType.startsWith("image/")
            ? "image"
            : mimeType.startsWith("video/")
              ? "video"
              : mimeType.startsWith("audio/")
                ? "audio"
                : null
        ) as CanvasReferenceResource["kind"] | null;
        if (!path || !kind) return [];
        return [
          {
            id: node.id,
            name: node.title || path.split("/").at(-1) || shell.labels.material,
            path,
            kind,
            mimeType,
          },
        ];
      }),
    ];
    const prev = prevCanvasMediaResourcesRef.current;
    if (
      prev.length === next.length &&
      prev.every(
        (item, idx) =>
          item.id === next[idx]?.id &&
          item.name === next[idx]?.name &&
          item.path === next[idx]?.path &&
          item.src === next[idx]?.src &&
          item.kind === next[idx]?.kind &&
          item.mimeType === next[idx]?.mimeType,
      )
    ) {
      return prev;
    }
    prevCanvasMediaResourcesRef.current = next;
    return next;
  }, [images, basicNodes, shell.labels.material]);
  const primaryImageActions = React.useMemo(
    () => ({
      onRetry: imageCallbacks.onRetry,
      onReplace: imageCallbacks.onReplace,
      onDownload: imageCallbacks.onDownload,
      onGenerate: imageCallbacks.onGenerate,
      onTogglePrompt: (id: string) => {
        void toggleImagePrompt(id);
      },
      onRemove: imageCallbacks.onRemove,
      onCropCommit: imageCallbacks.onCropCommit,
      onCutout: imageCallbacks.onCutout,
      onAnnotationCommit: imageCallbacks.onAnnotationCommit,
      onRotate: imageCallbacks.onRotate,
      onAddToChat: imageCallbacks.onAddToChat,
      onSendAnnotatedToAI: imageCallbacks.onSendAnnotatedToAI,
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }),
    [imageCallbacks],
  );

  const basicNodeHandlersRef = React.useRef({
    flowApiRef,
    patchBasicNode,
    spawnDerivedBasicNode,
    history,
    setEdges,
    removeBasicNode,
    duplicateBasicNode,
    pickImageForBasicNode,
    uploadImageFile,
    addConnectedNode,
  });
  basicNodeHandlersRef.current = {
    flowApiRef,
    patchBasicNode,
    spawnDerivedBasicNode,
    history,
    setEdges,
    removeBasicNode,
    duplicateBasicNode,
    pickImageForBasicNode,
    uploadImageFile,
    addConnectedNode,
  };

  const basicNodeCallbacks = React.useMemo<{
    onSelect: NonNullable<BasicCanvasNodeData["onSelect"]>;
    onFocus: NonNullable<BasicCanvasNodeData["onFocus"]>;
    onPatch: BasicCanvasNodeData["onPatch"];
    onSpawnDerivedNode: NonNullable<BasicCanvasNodeData["onSpawnDerivedNode"]>;
    onRemoveReference: NonNullable<BasicCanvasNodeData["onRemoveReference"]>;
    onRemove: BasicCanvasNodeData["onRemove"];
    onDuplicate: BasicCanvasNodeData["onDuplicate"];
    onPickImage: BasicCanvasNodeData["onPickImage"];
    onUploadReference: NonNullable<BasicCanvasNodeData["onUploadReference"]>;
    onAddConnectedNode: BasicCanvasNodeData["onAddConnectedNode"];
  }>(
    () => ({
      onSelect: (id) => {
        basicNodeHandlersRef.current.flowApiRef.current?.activateNode(id);
      },
      onFocus: (id) => {
        basicNodeHandlersRef.current.flowApiRef.current?.focusNode(id);
      },
      onPatch: (id, patch) => basicNodeHandlersRef.current.patchBasicNode(id, patch),
      onSpawnDerivedNode: (id, patch) =>
        basicNodeHandlersRef.current.spawnDerivedBasicNode(id, patch),
      onRemoveReference: (targetId, sourceId) =>
        basicNodeHandlersRef.current.history.run(() =>
          basicNodeHandlersRef.current.setEdges((current) =>
            current.filter((edge) => edge.target !== targetId || edge.source !== sourceId),
          ),
        ),
      onRemove: (id) => basicNodeHandlersRef.current.removeBasicNode(id),
      onDuplicate: (id) => basicNodeHandlersRef.current.duplicateBasicNode(id),
      onPickImage: (id, file) => {
        void basicNodeHandlersRef.current.pickImageForBasicNode(id, file);
      },
      onUploadReference: (file) => basicNodeHandlersRef.current.uploadImageFile(file),
      onAddConnectedNode: (...args) => basicNodeHandlersRef.current.addConnectedNode(...args),
    }),
    [],
  );

  const basicFlowNodeCacheRef = React.useRef<
    Map<
      string,
      {
        node: CanvasBasicNode;
        generationProgress: unknown;
        workflowStepBadge: unknown;
        canvasMediaResources: unknown;
        flowNode: import("@xyflow/react").Node<BasicCanvasNodeData>;
      }
    >
  >(new Map());

  const flowNodes = React.useMemo<FlowNode[]>(() => {
    const cards = instances
      .filter((instance) => instance.kind !== "plan")
      .map((instance) => {
        const meta = cardMeta(canvasLocale)[instance.kind];
        const storedDraft = safeTaskDrafts[instance.id] || { text: "", attachments: [] };
        const draft: TaskDraft =
          instance.kind === "visual" && !storedDraft.models?.length
            ? { ...storedDraft, models: [defaultVisualModel] }
            : storedDraft;
        const state = getInstanceState(sendingId === instance.id, canvasLocale);
        const safeImages = Array.isArray(images) ? images : [];
        const primaryImage = safeImages.find(
          (image) => image.sourceInstanceId === instance.id && image.embeddedInSource,
        );
        return buildCardNode({
          instance,
          projectPath,
          meta,
          state,
          statusMeta: statusMeta(canvasLocale)[state.status],
          draft,
          feedback: feedback[instance.id],
          isSending:
            sendingId === instance.id ||
            (instance.kind === "visual" && draft.visualPhase === "planning"),
          isGeneratingCreative: false,
          isBoundToCase: false,
          autoReviewEnabled: Boolean(draft.autoReview),
          autoReviewBusy: false,
          primaryImage,
          primaryImageCropSaving: imageEditorSaving,
          primaryImageCutoutBusy: primaryImage
            ? hasActiveCutoutForSource(safeImages, primaryImage.id)
            : false,
          primaryImageActions,
          canvasResources: sharedVisualResources,
          callbacks: cardCallbacks,
        });
      });

    const groupNodes = (Array.isArray(imageGroups) ? imageGroups : []).map((group) =>
      buildImageGroupNode({
        group,
        members: imagesRef.current.filter((image) => group.memberIds.includes(image.id)),
        callbacks: {
          onRename: (id, name) =>
            history.run(() =>
              setImageGroups((current) =>
                current.map((item) => (item.id === id ? { ...item, name } : item)),
              ),
            ),
          onSetColor: (id, color) =>
            history.run(() =>
              setImageGroups((current) =>
                current.map((item) => (item.id === id ? { ...item, color } : item)),
              ),
            ),
          onToggleCollapse: (id) =>
            history.run(() =>
              setImageGroups((current) =>
                current.map((item) =>
                  item.id === id ? { ...item, collapsed: !item.collapsed } : item,
                ),
              ),
            ),
          onArrangeMembers: (id, mode) => arrangeImageGroup(id, mode),
          onResizeEnd: (id, bounds) =>
            history.run(() =>
              setImageGroups((current) =>
                current.map((item) =>
                  item.id === id
                    ? {
                        ...item,
                        layoutMode: "free",
                        x: bounds.x,
                        y: bounds.y,
                        width: bounds.width,
                        height: bounds.height,
                      }
                    : item,
                ),
              ),
            ),
          onSendToAi: (id) => {
            const targetGroup = imageGroups.find((item) => item.id === id);
            if (!targetGroup) return;
            const memberNodes = targetGroup.memberIds
              .map((memberId) => imagesRef.current.find((img) => img.id === memberId))
              .filter((img): img is NonNullable<typeof img> => Boolean(img))
              .map((img) => ({
                id: img.id,
                title: img.prompt?.slice(0, 28) || (canvasLocale === "en" ? "Image" : "图片"),
                kind: "image",
                ...(img.path ? { path: img.path } : {}),
              }));
            if (memberNodes.length === 0) return;
            emitLoomCanvasEvent("loom:canvas-send-selection-to-chat", { nodes: memberNodes });
            notifyCanvasToast(
              canvasLocale === "en"
                ? `Sent ${memberNodes.length} image(s) from "${targetGroup.name || shell.labels.referenceGroup}" to AI`
                : `已将分组「${targetGroup.name || shell.labels.referenceGroup}」的 ${memberNodes.length} 张图片发给 AI`,
              "success",
            );
          },
          onSaveAllAssets: (id) => {
            const targetGroup = imageGroups.find((item) => item.id === id);
            if (targetGroup) void batchSaveNodesToLibrary(targetGroup.memberIds);
          },
          onDownloadAll: (id) => {
            const targetGroup = imageGroups.find((item) => item.id === id);
            if (targetGroup) void batchDownloadNodes(targetGroup.memberIds);
          },
          onGenerate: generateVisualFromGroup,
          onUngroup: (id) => ungroupImages(id),
          onDuplicate: (id) => duplicateImageGroup(id),
          onRemove: (id) => removeImageGroup(id),
        },
      }),
    );

    const collapsedFlowMemberIds = new Set(
      (Array.isArray(workflowFlows) ? workflowFlows : [])
        .filter((fl) => fl.collapsed)
        .flatMap((fl) => Object.values(fl.nodeMap)),
    );
    const collapsedImageGroupIds = new Set(
      (Array.isArray(imageGroups) ? imageGroups : [])
        .filter((group) => group.collapsed)
        .map((group) => group.id),
    );
    const linkedByImageTarget = linkedAttachmentsByTarget({
      edges: Array.isArray(edges) ? edges : [],
      basicNodes: Array.isArray(basicNodes) ? basicNodes : [],
      images: Array.isArray(images) ? images : [],
      groups: organizationGroups,
    });
    const safeImageList = Array.isArray(images) ? images : [];
    const imageNodes = safeImageList
      .filter((image) => !image.embeddedInSource)
      .map((image) => {
        const imageNode = buildImageNode({
          image,
          cropSaving: imageEditorSaving,
          cutoutBusy: hasActiveCutoutForSource(safeImageList, image.id),
          workflowStepBadge: workflowFlowRuns.nativeBadgeByCanvasId.get(image.id),
          linkedAttachments: linkedByImageTarget.get(image.id),
          callbacks: {
            ...imageCallbacks,
            onNaturalSize: (width: number, height: number) =>
              imageCallbacksHandlersRef.current.syncImageNaturalSize(image.id, width, height),
            onTogglePrompt: (id: string) => {
              void toggleImagePrompt(id);
            },
          },
        });
        const hiddenByFlow =
          collapsedFlowMemberIds.has(image.id) ||
          Boolean(image.groupId && collapsedImageGroupIds.has(image.groupId));
        return hiddenByFlow ? { ...imageNode, hidden: true } : imageNode;
      });

    const liveArtifactProgress = new Map(
      (artifactGenerationProgress ?? []).map((result) => [result.binding.requestId, result]),
    );
    const basicFlowNodeCache = basicFlowNodeCacheRef.current;
    const seenBasicIds = new Set<string>();
    const basicCanvasNodes = (Array.isArray(basicNodes) ? basicNodes : []).map((node) => {
      seenBasicIds.add(node.id);
      const generationProgress = node.generation
        ? liveArtifactProgress.get(node.generation.requestId)
        : undefined;
      const workflowStepBadge = workflowFlowRuns.nativeBadgeByCanvasId.get(node.id);
      if (node.kind !== "storyboard") {
        const cached = basicFlowNodeCache.get(node.id);
        if (
          cached &&
          cached.node === node &&
          cached.generationProgress === generationProgress &&
          cached.workflowStepBadge === workflowStepBadge &&
          cached.canvasMediaResources === canvasMediaResources
        ) {
          return cached.flowNode;
        }
      }
      const built = buildBasicCanvasNode({
        node,
        generationProgress,
        onSelect: basicNodeCallbacks.onSelect,
        onFocus: basicNodeCallbacks.onFocus,
        onPatch: basicNodeCallbacks.onPatch,
        onSpawnDerivedNode: basicNodeCallbacks.onSpawnDerivedNode,
        onRemoveReference: basicNodeCallbacks.onRemoveReference,
        onRemove: basicNodeCallbacks.onRemove,
        onDuplicate: basicNodeCallbacks.onDuplicate,
        onPickImage: basicNodeCallbacks.onPickImage,
        onUploadReference: basicNodeCallbacks.onUploadReference,
        canvasMediaResources,
        onAddConnectedNode: basicNodeCallbacks.onAddConnectedNode,
        workflowStepBadge,
      });
      if (node.kind !== "storyboard") {
        basicFlowNodeCache.set(node.id, {
          node,
          generationProgress,
          workflowStepBadge,
          canvasMediaResources,
          flowNode: built,
        });
      } else {
        basicFlowNodeCache.delete(node.id);
      }
      return built;
    });
    for (const cachedId of basicFlowNodeCache.keys()) {
      if (!seenBasicIds.has(cachedId)) basicFlowNodeCache.delete(cachedId);
    }

    const arrangedBasicNodes = basicCanvasNodes.map((card) => {
      const hiddenByFlow = collapsedFlowMemberIds.has(card.id);
      return hiddenByFlow ? { ...card, hidden: true } : card;
    });

    const allFlowList = Array.isArray(workflowFlows) ? workflowFlows : [];
    const allFormList = Array.isArray(canvasForms) ? canvasForms : [];
    const flowById = new Map(allFlowList.map((fl) => [fl.id, fl]));

    const canvasFormNodes: FlowNode[] = allFormList.map((formNode) => {
      const ownerFlow = formNode.flowInstanceId ? flowById.get(formNode.flowInstanceId) : undefined;
      const ownerMemberIds = new Set(ownerFlow ? Object.values(ownerFlow.nodeMap) : []);
      const incomingExternalEdges = edges.filter(
        (edge) => edge.target === formNode.id && !ownerMemberIds.has(edge.source),
      );
      const connectedInputs: CanvasFormWiredInput[] = [];
      for (const edge of incomingExternalEdges) {
        const srcBasic = basicNodes.find((item) => item.id === edge.source);
        if (srcBasic) {
          connectedInputs.push({
            sourceNodeId: srcBasic.id,
            label: srcBasic.title || (canvasLocale === "en" ? "Canvas card" : "画布卡片"),
            text: srcBasic.text || srcBasic.textInstruction || "",
            imagePath: srcBasic.projectFilePath,
          });
          continue;
        }
        const srcImage = images.find((item) => item.id === edge.source);
        if (srcImage) {
          connectedInputs.push({
            sourceNodeId: srcImage.id,
            label: srcImage.name || (canvasLocale === "en" ? "Reference image" : "参考图片"),
            text: srcImage.prompt || "",
            imagePath: srcImage.path || srcImage.src,
          });
          continue;
        }
        const srcPrompt = promptCards.find((item) => item.id === edge.source);
        if (srcPrompt) {
          connectedInputs.push({
            sourceNodeId: srcPrompt.id,
            label: srcPrompt.text
              ? srcPrompt.text.slice(0, 16)
              : canvasLocale === "en"
                ? "Prompt"
                : "提示词",
            text: srcPrompt.text || "",
          });
        }
      }
      return {
        id: formNode.id,
        type: "canvasForm",
        position: { x: formNode.x, y: formNode.y },
        draggable: true,
        ...(collapsedFlowMemberIds.has(formNode.id) ? { hidden: true } : {}),
        data: {
          node: formNode,
          connectedInputs,
          live: workflowFlowRuns.formLiveByCanvasId.get(formNode.id),
          onPatchNode: patchCanvasFormNode,
          onRemove: removeCanvasFormNode,
          ...(ownerFlow
            ? {
                onRunFlow: () => {
                  void workflowFlowRuns.runFlow(ownerFlow.id);
                },
                onStopFlow: () => {
                  void workflowFlowRuns.stopFlow(ownerFlow.id);
                },
                onRetryStep: (stepId: string) => {
                  void workflowFlowRuns.retryStep(ownerFlow.id, stepId);
                },
                onRetryUpstream: (upstreamNodeId: string, feedback?: string) => {
                  void workflowFlowRuns.retryUpstream(ownerFlow.id, upstreamNodeId, feedback);
                },
                onDecideApproval: (stepId: string, approved: boolean, response?: string) => {
                  void workflowFlowRuns.decideApproval(ownerFlow.id, stepId, approved, response);
                },
                onOpenWorkflowEditor: () =>
                  workflowBridge?.openWorkflowEditor(ownerFlow.workflowId),
              }
            : formNode.workflowId
              ? {
                  onOpenWorkflowEditor: () =>
                    workflowBridge?.openWorkflowEditor(formNode.workflowId!),
                }
              : {}),
        },
      };
    });
    return [...cards, ...groupNodes, ...imageNodes, ...arrangedBasicNodes, ...canvasFormNodes];
  }, [
    instances,
    images,
    promptCards,
    imageGroups,
    basicNodes,
    canvasForms,
    workflowFlows,
    workflowFlowRuns,
    workflowBridge,
    patchCanvasFormNode,
    removeCanvasFormNode,
    artifactGenerationProgress,
    safeTaskDrafts,
    feedback,
    sendingId,
    cardCallbacks,
    basicNodeCallbacks,
    imageCallbacks,
    primaryImageActions,
    sharedVisualResources,
    canvasMediaResources,
    projectPath,
    edges,
    defaultVisualModel,
  ]);

  function onNodePositionsCommit(positions: Array<{ id: string; x: number; y: number }>) {
    const legacy = moveRelativeGroupMembers(
      positions,
      imageGroups,
      flowNodes.map((node) => {
        const image = images.find((item) => item.id === node.id && item.groupId);
        return image
          ? { ...node, measured: getImageDisplaySize(image.naturalWidth, image.naturalHeight) }
          : node;
      }),
    );
    positions = legacy.positions;
    if (legacy.groups.some((group, index) => group !== imageGroups[index]))
      setImageGroups(legacy.groups);
    const liveMeasured = flowApiRef.current?.getMeasuredSizes?.();
    const imageById = new Map((Array.isArray(images) ? images : []).map((item) => [item.id, item]));
    const formById = new Map(
      (Array.isArray(canvasForms) ? canvasForms : []).map((item) => [item.id, item]),
    );
    const measuredFlowNodes = flowNodes.map((node) => {
      const live = liveMeasured?.get(node.id);
      if (live) return { ...node, measured: live };
      const img = imageById.get(node.id);
      if (img)
        return { ...node, measured: getImageDisplaySize(img.naturalWidth, img.naturalHeight) };
      const form = formById.get(node.id);
      if (form)
        return { ...node, measured: { width: form.width || 300, height: form.height || 180 } };
      return node;
    });
    const organization = organizationMove(positions, organizationGroups, measuredFlowNodes);
    positions = organization.positions;
    if (organization.groups.some((group, index) => group !== organizationGroups[index]))
      setOrganizationGroups(organization.groups);
    const activeFlows = Array.isArray(workflowFlowsRef.current) ? workflowFlowsRef.current : [];
    if (activeFlows.length > 0) {
      const flowGroups: OrganizationGroup[] = activeFlows.map((flow) => ({
        id: flow.id,
        name: flow.title,
        x: flow.x,
        y: flow.y,
        width: flow.width,
        height: flow.height,
        memberIds: Object.values(flow.nodeMap),
      }));
      const existingIds = new Set(measuredFlowNodes.map((n) => n.id));
      const hiddenFlowMemberNodes: Parameters<typeof organizationMove>[2] = [];
      for (const fl of activeFlows) {
        if (!fl.collapsed) continue;
        const memberSet = new Set(Object.values(fl.nodeMap));
        for (const f of Array.isArray(canvasForms) ? canvasForms : []) {
          if (memberSet.has(f.id) && !existingIds.has(f.id)) {
            hiddenFlowMemberNodes.push({ id: f.id, position: { x: f.x, y: f.y }, data: {} });
          }
        }
        for (const b of basicNodes) {
          if (memberSet.has(b.id) && !existingIds.has(b.id)) {
            hiddenFlowMemberNodes.push({ id: b.id, position: { x: b.x, y: b.y }, data: {} });
          }
        }
        for (const img of Array.isArray(images) ? images : []) {
          if (memberSet.has(img.id) && !existingIds.has(img.id)) {
            hiddenFlowMemberNodes.push({ id: img.id, position: { x: img.x, y: img.y }, data: {} });
          }
        }
      }
      const movedFlows = organizationMove(
        positions,
        flowGroups,
        hiddenFlowMemberNodes.length > 0
          ? [...measuredFlowNodes, ...hiddenFlowMemberNodes]
          : measuredFlowNodes,
      );
      positions = movedFlows.positions;
      if (movedFlows.groups.some((g, idx) => g !== flowGroups[idx])) {
        setWorkflowFlows((current) => {
          const next = (Array.isArray(current) ? current : []).map((flow, idx) => {
            const updated = movedFlows.groups[idx];
            if (!updated || updated.id !== flow.id) return flow;
            if (flow.collapsed) return { ...flow, x: updated.x, y: updated.y };
            return {
              ...flow,
              x: updated.x,
              y: updated.y,
              width: updated.width,
              height: updated.height,
            };
          });
          workflowFlowsRef.current = next;
          return next;
        });
      }
    }
    const byId = new Map(positions.map((item) => [item.id, item]));
    setInstances((current) => {
      let changed = false;
      const nextItems = current.map((item) => {
        const next = byId.get(item.id);
        if (!next || (item.x === next.x && item.y === next.y)) return item;
        changed = true;
        return { ...item, x: next.x, y: next.y };
      });
      return changed ? nextItems : current;
    });
    setImageGroups((current) => {
      const source = Array.isArray(current) ? current : [];
      let changed = false;
      const nextItems = source.map((item) => {
        const next = byId.get(item.id);
        if (!next || (item.x === next.x && item.y === next.y)) return item;
        changed = true;
        return { ...item, x: next.x, y: next.y };
      });
      return changed ? nextItems : source;
    });
    setImages((current) => {
      const source = Array.isArray(current) ? current : [];
      let changed = false;
      const nextItems = source.map((item) => {
        const next = byId.get(item.id);
        if (!next || (item.x === next.x && item.y === next.y)) return item;
        changed = true;
        return { ...item, x: next.x, y: next.y };
      });
      return changed ? nextItems : source;
    });
    setPromptCards((current) => {
      const source = Array.isArray(current) ? current : [];
      let changed = false;
      const nextItems = source.map((item) => {
        const next = byId.get(item.id);
        if (!next || (item.x === next.x && item.y === next.y)) return item;
        changed = true;
        return { ...item, x: next.x, y: next.y };
      });
      return changed ? nextItems : source;
    });
    setBasicNodes((current) => {
      const source = Array.isArray(current) ? current : [];
      let changed = false;
      const nextItems = source.map((item) => {
        const next = byId.get(item.id);
        if (!next || (item.x === next.x && item.y === next.y)) return item;
        changed = true;
        return { ...item, x: next.x, y: next.y };
      });
      return changed ? nextItems : source;
    });
    setCanvasForms((current) => {
      const source = Array.isArray(current) ? current : [];
      let changed = false;
      const nextItems = source.map((item) => {
        const next = byId.get(item.id);
        if (!next || (item.x === next.x && item.y === next.y)) return item;
        changed = true;
        return { ...item, x: next.x, y: next.y };
      });
      if (changed) canvasFormsRef.current = nextItems;
      return changed ? nextItems : source;
    });
    for (const pos of positions) {
      if (pos.id.startsWith("creative-")) {
        creativePositionsRef.current[pos.id] = { x: pos.x, y: pos.y };
      }
      if (pos.id.startsWith("topic-")) {
        topicPositionsRef.current[pos.id] = { x: pos.x, y: pos.y };
      }
      if (pos.id.startsWith("product-")) {
        productPositionsRef.current[pos.id] = { x: pos.x, y: pos.y };
      }
      if (pos.id.startsWith("article-")) {
        articlePositionsRef.current[pos.id] = { x: pos.x, y: pos.y };
      }
      if (pos.id.startsWith("evaluation-")) {
        evaluationPositionsRef.current[pos.id] = { x: pos.x, y: pos.y };
      }
    }
  }

  const hiddenCaseNodeIds = React.useMemo(
    () =>
      new Set(
        instances
          .filter((instance) => instance.kind === "plan")
          .flatMap((instance) => [instance.id, articleNodeId(instance.id)]),
      ),
    [instances],
  );
  const visibleCaseEdge = React.useCallback(
    (edge: CanvasEdge) =>
      !hiddenCaseNodeIds.has(edge.source) && !hiddenCaseNodeIds.has(edge.target),
    [hiddenCaseNodeIds],
  );
  const surfaceNodes = React.useMemo(() => {
    const flowNodeIds = new Set(flowNodes.map((node) => node.id));
    const allFlows = Array.isArray(workflowFlows) ? workflowFlows : [];
    const flowGroupsForParenting: OrganizationGroup[] = allFlows.map((flow) => ({
      id: flow.id,
      name: flow.title,
      x: flow.x,
      y: flow.y,
      width: flow.width,
      height: flow.height,
      memberIds: Object.values(flow.nodeMap),
    }));
    const workflowFlowNodes = allFlows.map((flow) => {
      const summary = workflowFlowRuns.flowSummaryById.get(flow.id);
      return {
        id: flow.id,
        type: "workflowFlowFrame",
        position: { x: flow.x, y: flow.y },
        style: flow.collapsed
          ? { width: 420, height: 52 }
          : { width: flow.width, height: flow.height },
        dragHandle: ".node-drag-surface",
        draggable: true,
        selectable: true,
        data: {
          flow,
          liveTitle: summary?.liveTitle || flow.title,
          runStatus: summary?.runStatus ?? "idle",
          doneCount: summary?.doneCount ?? 0,
          totalCount: summary?.totalCount ?? flow.stepOrder.length,
          hasUpstreamUpdate: summary?.hasUpstreamUpdate ?? false,
          hasLocalChanges: summary?.hasLocalChanges ?? false,
          hasSyncConflict: summary?.hasSyncConflict ?? false,
          isSyncing: workflowFlowRuns.syncingFlowIds.has(flow.id),
          isStartingRun: workflowFlowRuns.startingRunFlowIds.has(flow.id),
          onRun: () => {
            void workflowFlowRuns.runFlow(flow.id);
          },
          onStop: () => {
            void workflowFlowRuns.stopFlow(flow.id);
          },
          onSyncFromUpstream: () => {
            void workflowFlowRuns.syncFromUpstream(flow.id);
          },
          onPushToWorkflow: () => {
            void workflowFlowRuns.pushToWorkflow(flow.id);
          },
          onForcePushToWorkflow: () => {
            void workflowFlowRuns.pushToWorkflow(flow.id, { force: true });
          },
          onToggleCollapse: () => toggleWorkflowFlowCollapse(flow.id),
          onOpenEditor: () => workflowBridge?.openWorkflowEditor(flow.workflowId),
          onUngroup: () => ungroupWorkflowFlow(flow.id),
          onRemove: () => removeWorkflowFlow(flow.id),
        },
      };
    });
    const liveOrganizationGroups = organizationGroups.filter((group) =>
      group.memberIds.some((id) => flowNodeIds.has(id)),
    );
    const collapsedOrgMemberIds = new Set(
      liveOrganizationGroups.filter((group) => group.collapsed).flatMap((group) => group.memberIds),
    );
    const flowNodeById = new Map(flowNodes.map((n) => [n.id, n]));
    const liveMeasuredForGroups = flowApiRef.current?.getMeasuredSizes?.();

    const tableLayoutByGroupId = new Map<
      string,
      ReturnType<typeof computeOrganizationTableLayout>
    >();
    const tableMemberWorldPosById = new Map<string, { x: number; y: number }>();
    for (const group of liveOrganizationGroups) {
      if (group.layoutMode !== "table" || group.collapsed) continue;
      const sizeMap = new Map<string, { width: number; height: number }>();
      for (const id of group.memberIds) {
        const fn = flowNodeById.get(id);
        const live = liveMeasuredForGroups?.get(id);
        const w =
          (live?.width && live.width > 0 ? live.width : undefined) ??
          fn?.measured?.width ??
          fn?.width ??
          Number(fn?.style?.width) ??
          320;
        const h =
          (live?.height && live.height > 0 ? live.height : undefined) ??
          fn?.measured?.height ??
          fn?.height ??
          Number(fn?.style?.height) ??
          200;
        sizeMap.set(id, {
          width: Number.isFinite(w) && w > 0 ? w : 320,
          height: Number.isFinite(h) && h > 0 ? h : 200,
        });
      }
      const tableLayout = computeOrganizationTableLayout(group, sizeMap);
      tableLayoutByGroupId.set(group.id, tableLayout);
      for (const pos of tableLayout.positions) {
        tableMemberWorldPosById.set(pos.id, { x: pos.x, y: pos.y });
      }
    }

    const flowNodesWithTableLayout =
      tableMemberWorldPosById.size > 0
        ? flowNodes.map((node) => {
            const pos = tableMemberWorldPosById.get(node.id);
            return pos ? { ...node, position: pos } : node;
          })
        : flowNodes;

    const parentedMembers = organizationMembers(flowNodesWithTableLayout, [
      ...liveOrganizationGroups,
      ...flowGroupsForParenting,
    ]).map((node) => (collapsedOrgMemberIds.has(node.id) ? { ...node, hidden: true } : node));

    return [
      ...liveOrganizationGroups.map((group) => {
        const tableLayout = tableLayoutByGroupId.get(group.id);
        const rowBands = tableLayout?.rowBands;
        const resolvedWidth = tableLayout ? tableLayout.group.width : group.width;
        const resolvedHeight = tableLayout ? tableLayout.group.height : group.height;
        return {
          id: group.id,
          type: "organizationGroup",
          position: { x: group.x, y: group.y },
          style: group.collapsed
            ? { width: Math.max(248, Math.min(340, group.width)), height: 48 }
            : { width: resolvedWidth, height: resolvedHeight },
          dragHandle: ".node-drag-surface",
          data: {
            group,
            count: group.memberIds.filter((id) => flowNodeIds.has(id)).length,
            ...(rowBands ? { rowBands } : {}),
            referenceReady:
              group.memberIds.length > 0 &&
              group.memberIds.some((id) => {
                const refs = resolveCanvasSourceAttachments({
                  sourceNodeId: id,
                  basicNodes,
                  images,
                });
                return refs.some((item) => !item.validationError);
              }),
            onRename: (name: string) =>
              history.run(() =>
                setOrganizationGroups((current) =>
                  current.map((item) => (item.id === group.id ? { ...item, name } : item)),
                ),
              ),
            onSetColor: (color: OrganizationGroupColor) =>
              history.run(() =>
                setOrganizationGroups((current) =>
                  current.map((item) => (item.id === group.id ? { ...item, color } : item)),
                ),
              ),
            onToggleCollapse: () =>
              history.run(() =>
                setOrganizationGroups((current) =>
                  current.map((item) =>
                    item.id === group.id ? { ...item, collapsed: !item.collapsed } : item,
                  ),
                ),
              ),
            onArrangeMembers: (mode: "grid" | "row" | "column") =>
              arrangeOrganizationGroup(group, mode),
            onSetLayoutMode: (mode: OrganizationGroupLayoutMode) =>
              setOrganizationGroupLayoutMode(group, mode),
            onReorderRow: (fromIndex: number, toIndex: number) =>
              reorderOrganizationGroupRowAt(group, fromIndex, toIndex),
            onAddRow: () => addOrganizationGroupRowAction(group),
            onRemoveEmptyRow: (rowId: string) => removeOrganizationGroupEmptyRow(group, rowId),
            onResizeEnd: (bounds: { x: number; y: number; width: number; height: number }) =>
              history.run(() =>
                setOrganizationGroups((current) =>
                  current.map((item) =>
                    item.id === group.id
                      ? {
                          ...item,
                          x: bounds.x,
                          y: bounds.y,
                          width: bounds.width,
                          height: bounds.height,
                        }
                      : item,
                  ),
                ),
              ),
            onSendToAi: () => {
              const memberNodes = group.memberIds
                .map((id) => {
                  const basic = basicNodes.find((b) => b.id === id);
                  if (basic) {
                    return {
                      id: basic.id,
                      title: basic.title || group.name,
                      kind: basic.kind,
                      ...(basic.projectFilePath ? { path: basic.projectFilePath } : {}),
                    };
                  }
                  const img = images.find((im) => im.id === id);
                  if (img) {
                    return {
                      id: img.id,
                      title: img.prompt?.slice(0, 28) || (canvasLocale === "en" ? "Image" : "图片"),
                      kind: "image",
                      ...(img.path ? { path: img.path } : {}),
                    };
                  }
                  return null;
                })
                .filter((item): item is NonNullable<typeof item> => Boolean(item));
              if (memberNodes.length === 0) return;
              emitLoomCanvasEvent("loom:canvas-send-selection-to-chat", { nodes: memberNodes });
              notifyCanvasToast(
                canvasLocale === "en"
                  ? `Sent ${memberNodes.length} card(s) from "${group.name}" to AI`
                  : `已将分组「${group.name}」的 ${memberNodes.length} 张卡片发给 AI`,
                "success",
              );
            },
            onSaveAllAssets: () => {
              void batchSaveNodesToLibrary(group.memberIds);
            },
            onDownloadAll: () => {
              void batchDownloadNodes(group.memberIds);
            },
            onAddNode: (kind: CanvasNodeCreationKind) => {
              if (
                !group.memberIds.length ||
                !group.memberIds.some((id) => {
                  const refs = resolveCanvasSourceAttachments({
                    sourceNodeId: id,
                    basicNodes,
                    images,
                  });
                  return refs.some((item) => !item.validationError);
                })
              )
                return shell.errors.groupRefNeedsImages;
              addConnectedNode(group.id, kind, {
                x: group.x,
                y: group.y,
                width: resolvedWidth,
                height: resolvedHeight,
              });
            },
            onDissolve: () =>
              history.run(() => {
                try {
                  const plan = planGroupDissolve(
                    group,
                    group.memberIds.map((id) => ({ id, x: 0, y: 0 })),
                    edgesRef.current,
                  );
                  setEdges(plan.edges);
                  setOrganizationGroups((current) =>
                    current.filter((item) => item.id !== group.id),
                  );
                  const rawGroup = group as OrganizationGroup & {
                    processRole?: unknown;
                    processForCardId?: unknown;
                  };
                  recordDismissedProcessRole(rawGroup.processRole, rawGroup.processForCardId);
                } catch (error) {
                  return error instanceof Error ? error.message : shell.errors.cannotUngroup;
                }
              }),
            onRemove: () => removeOrganizationGroup(group.id),
          },
        };
      }),
      ...workflowFlowNodes,
      ...parentedMembers,
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    basicNodes,
    flowNodes,
    images,
    organizationGroups,
    workflowFlows,
    workflowFlowRuns,
    workflowBridge,
    toggleWorkflowFlowCollapse,
    ungroupWorkflowFlow,
    removeWorkflowFlow,
  ]);

  const surfaceEdges = React.useMemo(() => {
    const collapsedIds = new Set([
      ...(Array.isArray(workflowFlows) ? workflowFlows : [])
        .filter((fl) => fl.collapsed)
        .flatMap((fl) => Object.values(fl.nodeMap)),
      ...organizationGroups.filter((group) => group.collapsed).flatMap((group) => group.memberIds),
      ...(Array.isArray(imageGroups) ? imageGroups : [])
        .filter((group) => group.collapsed)
        .flatMap((group) => group.memberIds),
    ]);
    return edges
      .filter(
        (edge) =>
          visibleCaseEdge(edge) && !collapsedIds.has(edge.source) && !collapsedIds.has(edge.target),
      )
      .map((edge: CanvasEdge) => {
        if (edge.id.startsWith("gen-") || !isDataFlowCanvasEdge(edge)) return edge;
        const payload = resolveCanvasSourceAttachments({
          sourceNodeId: edge.source,
          basicNodes,
          images,
          groups: organizationGroups,
        });
        const payloadSummary = summarizeEdgePayload(payload, false);
        return {
          ...edge,
          data: {
            ...edge.data,
            payloadSummary,
          },
        };
      });
  }, [basicNodes, edges, imageGroups, images, organizationGroups, visibleCaseEdge, workflowFlows]);

  if (getCanvasHostContext().preview)
    return (
      <main className="flow-home">
        <section className="flow-canvas-host" aria-label={shell.view.freeCanvas}>
          <ReadonlyCanvasSurface
            nodes={[
              ...organizationGroups.map((group) => ({
                id: group.id,
                type: "organizationGroup",
                position: { x: group.x, y: group.y },
                style: { width: group.width, height: group.height },
                data: { group, count: group.memberIds.length },
              })),
              ...organizationMembers(flowNodes, organizationGroups),
            ]}
            edges={edges}
          />
        </section>
      </main>
    );

  return (
    <main className="flow-home">
      <section
        ref={canvasHostRef}
        className="flow-canvas-host"
        onPointerEnter={() => {
          canvasHoveredRef.current = true;
        }}
        onPointerLeave={() => {
          canvasHoveredRef.current = false;
        }}
        aria-label={shell.view.freeCanvas}
      >
        <PersistedCanvasSurface
          nodes={surfaceNodes}
          edges={surfaceEdges}
          apiRef={flowApiRef}
          interactionMode={effectiveTool}
          spacePanning={spacePanning}
          onInteractionModeChange={setCanvasTool}
          edgesVisible={canvasEdgesVisible}
          background={canvasBackground}
          tone={canvasTone}
          empty={flowNodes.length === 0}
          onEdgesChangePersist={(next) => {
            const retained = next.filter(
              (edge) =>
                !edge.id.startsWith("chain-storyboard-assets:") &&
                !edge.id.startsWith("chain-storyboard-source:") &&
                !edge.id.startsWith("chain-storyboard-video:"),
            );
            const nextIds = new Set(retained.map((edge) => edge.id));
            const disconnectedLineageTargets = new Set<string>();
            for (const edge of edgesRef.current) {
              if (edge.id.startsWith("image-lineage:") && !nextIds.has(edge.id)) {
                disconnectedLineageTargets.add(edge.target);
              }
            }
            if (disconnectedLineageTargets.size > 0) {
              setImages((currentImages) =>
                (Array.isArray(currentImages) ? currentImages : []).map((img) => {
                  if (!disconnectedLineageTargets.has(img.id) || img.embeddedInSource) return img;
                  return {
                    ...img,
                    parentImageId: undefined,
                    parentGroupId: undefined,
                    sourceInstanceId: undefined,
                  };
                }),
              );
            }
            setEdges((current) => {
              const collapsedIds = new Set([
                ...(Array.isArray(workflowFlows) ? workflowFlows : [])
                  .filter((fl) => fl.collapsed)
                  .flatMap((fl) => Object.values(fl.nodeMap)),
                ...organizationGroups
                  .filter((group) => group.collapsed)
                  .flatMap((group) => group.memberIds),
                ...(Array.isArray(imageGroups) ? imageGroups : [])
                  .filter((group) => group.collapsed)
                  .flatMap((group) => group.memberIds),
              ]);
              const visibleIds = new Set(
                current
                  .filter(
                    (edge) =>
                      !collapsedIds.has(edge.source) &&
                      !collapsedIds.has(edge.target) &&
                      visibleCaseEdge(edge),
                  )
                  .map((edge) => edge.id),
              );
              return [
                ...retained,
                ...current.filter((edge) => !visibleIds.has(edge.id) && !nextIds.has(edge.id)),
              ];
            });
          }}
          onNodePositionsCommit={onNodePositionsCommit}
          priorLayout={canvasPriorLayout}
          onPriorLayoutPersist={setCanvasPriorLayout}
          onFilesDrop={addDroppedFilesToCanvas}
          onPasteText={(text, flowPosition) => {
            addPastedTextCard(text, flowPosition);
          }}
          onPasteFigmaClipboard={(payload, flowPosition) => {
            void handlePasteFigmaClipboard(payload, flowPosition);
          }}
          onPasteFigmaUrl={(parsed, flowPosition) => {
            void handlePasteFigmaUrl(parsed, flowPosition);
          }}
          getTaskDraft={(instanceId) => safeTaskDrafts[instanceId]}
          onPasteClipboard={pasteClipboardSnapshot}
          onBatchSaveAssets={batchSaveNodesToLibrary}
          onBatchDownload={batchDownloadNodes}
          onProjectFileDrop={(file, flowPosition) => {
            void addProjectFileToCanvas(file, flowPosition);
          }}
          onAddNode={addNodeFromCatalog}
          onGroupSelectedImages={groupSelectedImages}
          onSaveAsWorkflow={workflowBridge ? handleSaveSelectionAsWorkflow : undefined}
          onMergeToTimeline={mergeSelectionToTimeline}
          onGroupSelection={(selected) => {
            const selectedGroups = selected.filter(
              (node) => node.type === "organizationGroup" || node.type === "imageGroup",
            );
            if (selectedGroups.length) {
              if (selectedGroups.length !== 1) return shell.errors.oneGroupOnly;
              const legacy = imageGroups.find((group) => group.id === selectedGroups[0]!.id);
              if (legacy) {
                const incoming = selected.filter(
                  (node) => node.id !== legacy.id && !legacy.memberIds.includes(node.id),
                );
                if (incoming.some((node) => node.type !== "imageAsset"))
                  return shell.errors.refGroupImagesOnly;
                const next = addOrganizationMembers(
                  legacy.id,
                  incoming,
                  [
                    ...organizationGroups,
                    ...imageGroups.map((item) => ({
                      ...item,
                      name: item.name || shell.labels.referenceGroup,
                    })),
                  ],
                  edges,
                ).find((item) => item.id === legacy.id)!;
                const added = new Map(incoming.map((node) => [node.id, node.position]));
                history.run(() => {
                  setImages((current) =>
                    current.map((image) => {
                      const position = added.get(image.id);
                      if (position)
                        return {
                          ...image,
                          groupId: legacy.id,
                          x: position.x - next.x,
                          y: position.y - next.y,
                        };
                      return image.groupId === legacy.id
                        ? {
                            ...image,
                            x: image.x + legacy.x - next.x,
                            y: image.y + legacy.y - next.y,
                          }
                        : image;
                    }),
                  );
                  setImageGroups((current) =>
                    current.map((group) =>
                      group.id === legacy.id ? { ...group, ...next, layoutMode: "free" } : group,
                    ),
                  );
                });
                flowApiRef.current?.activateNode(legacy.id);
                return;
              }
              const allGroups = [
                ...organizationGroups,
                ...imageGroups.map((item) => ({
                  ...item,
                  name: item.name || shell.labels.referenceGroup,
                })),
              ];
              const next = addOrganizationMembers(
                selectedGroups[0]!.id,
                selected,
                allGroups,
                edges,
              ).filter((item) => organizationGroups.some((group) => group.id === item.id));
              history.run(() => setOrganizationGroups(next));
              flowApiRef.current?.activateNode(selectedGroups[0]!.id);
              return;
            }
            // Preserve the established pure-image reference-group workflow.
            if (selected.every((node) => node.type === "imageAsset" && !node.parentId)) {
              return groupSelectedImages(
                selected.map((node) => node.id),
                selected.map((node) => ({
                  id: node.id,
                  ...node.position,
                  width: node.measured?.width ?? node.width ?? 0,
                  height: node.measured?.height ?? node.height ?? 0,
                })),
              );
            }
            const group = createOrganizationGroup(
              `organization-${globalThis.crypto.randomUUID()}`,
              selected,
              organizationGroups,
            );
            history.run(() => setOrganizationGroups((current) => [...current, group]));
            flowApiRef.current?.activateNode(group.id);
          }}
          onRemoveGroupMembers={(ids) =>
            history.run(() => {
              const removed = new Set(ids);
              const byId = new Map(imageGroups.map((group) => [group.id, group]));
              setImages((current) =>
                current.map((image) => {
                  const group = image.groupId ? byId.get(image.groupId) : undefined;
                  return group && removed.has(image.id)
                    ? { ...image, groupId: undefined, x: group.x + image.x, y: group.y + image.y }
                    : image;
                }),
              );
              const emptiedImgGroupIds = new Set(
                imageGroups
                  .filter(
                    (group) =>
                      group.memberIds.length > 0 && group.memberIds.every((id) => removed.has(id)),
                  )
                  .map((group) => group.id),
              );
              setImageGroups((current) =>
                current
                  .map((group) =>
                    group.memberIds.some((id) => removed.has(id))
                      ? {
                          ...group,
                          layoutMode: "free" as const,
                          memberIds: group.memberIds.filter((id) => !removed.has(id)),
                        }
                      : group,
                  )
                  .filter((group) => group.memberIds.length > 0),
              );
              if (emptiedImgGroupIds.size > 0) {
                setEdges((current) =>
                  (Array.isArray(current) ? current : []).filter(
                    (edge) =>
                      !emptiedImgGroupIds.has(edge.source) && !emptiedImgGroupIds.has(edge.target),
                  ),
                );
              }
              pruneEmptyOrgGroupsForRemovedIds(ids);
            })
          }
        />
      </section>

      <ProductionCanvasViewToolbar
        apiRef={flowApiRef}
        background={canvasBackground}
        tone={canvasTone}
        onBackgroundChange={setCanvasBackground}
        onToneChange={setCanvasTone}
        connectionsVisible={canvasEdgesVisible}
        onConnectionsVisibleChange={setCanvasEdgesVisible}
      />
      <footer className="capability-dock">
        <div className="dock-workflow-anchor">
          <CanvasAddNodeMenu
            open={workflowMenuOpen}
            onOpenChange={setWorkflowMenuOpen}
            trigger={
              <Button
                variant="primary"
                size="icon"
                className={`dock-primary loom-tooltip${workflowMenuOpen ? " is-active" : ""}`}
                data-tooltip={addNodeChrome.addNode}
                data-tooltip-placement="top"
                aria-label={addNodeChrome.startWorkflow}
              >
                <Icon name="plus" size={18} strokeWidth={1.75} />
              </Button>
            }
            onAddNode={(kind) => addNodeFromCatalog(kind)}
          />
        </div>
        {workflowBridge && (
          <div className="dock-mode-anchor">
            {renderPopover({
              open: workflowPickerOpen,
              onOpenChange: setWorkflowPickerOpen,
              ariaLabel: canvasLocale === "en" ? "Workflows" : "置入工作流",
              contentClassName: "dock-workflow-picker-popover",
              wrapDomainMenu: false,
              role: "dialog",
              side: "top",
              align: "center",
              sideOffset: 12,
              trigger: (
                <Button
                  variant="ghost"
                  size="icon"
                  className={`dock-mode-button loom-tooltip${workflowPickerOpen ? " is-active" : ""}`}
                  data-tooltip={canvasLocale === "en" ? "Insert Workflow" : "工作流"}
                  data-tooltip-placement="top"
                  aria-label={canvasLocale === "en" ? "Insert Workflow" : "置入工作流"}
                  aria-expanded={workflowPickerOpen}
                  data-testid="dock-workflow-picker-btn"
                >
                  <WorkflowDockIcon size={17} />
                </Button>
              ),
              children: (
                <CanvasWorkflowPicker
                  open={workflowPickerOpen}
                  onSelectWorkflow={(summary) => {
                    void insertWorkflowFlow(summary);
                  }}
                  onClose={() => setWorkflowPickerOpen(false)}
                />
              ),
            })}
          </div>
        )}
        <div className="dock-mode-anchor">
          {renderPopover({
            open: toolModeMenuOpen,
            onOpenChange: setToolModeMenuOpen,
            ariaLabel: shell.tools.mode,
            contentClassName: "dock-mode-popover",
            wrapDomainMenu: false,
            role: "dialog",
            side: "top",
            align: "center",
            sideOffset: 12,
            trigger: (
              <Button
                variant="ghost"
                size="icon"
                className={`dock-mode-button loom-tooltip${toolModeMenuOpen ? " is-active" : ""}`}
                data-tooltip={
                  effectiveTool === "hand" ? shell.tools.handTip : shell.tools.selectTip
                }
                data-tooltip-placement="top"
                aria-label={shell.tools.switchMode}
                aria-expanded={toolModeMenuOpen}
              >
                <ToolIcon name={effectiveTool === "hand" ? "hand" : "pointer"} />
              </Button>
            ),
            children: (
              <div className="dock-mode-options">
                {(["pointer", "hand"] as const).map((mode) => (
                  <Button
                    key={mode}
                    variant="ghost"
                    className="dock-mode-option"
                    aria-pressed={canvasTool === mode}
                    title={mode === "pointer" ? shell.tools.selectHint : shell.tools.handHint}
                    onClick={() => {
                      setCanvasTool(mode);
                      setToolModeMenuOpen(false);
                    }}
                  >
                    <ToolIcon name={mode === "pointer" ? "pointer" : "hand"} />
                    <span>{mode === "pointer" ? shell.tools.select : shell.tools.hand}</span>
                    <small>{mode === "pointer" ? "V" : "H"}</small>
                  </Button>
                ))}
              </div>
            ),
          })}
        </div>
        <span className="dock-divider" aria-hidden="true" />
        <Button
          variant="ghost"
          size="icon"
          className={`dock-assets-button loom-tooltip${projectAssetsOpen ? " is-active" : ""}`}
          onClick={() => emitLoomCanvasEvent("loom:toggle-project-assets")}
          aria-label={shell.view.projectAssets}
          aria-pressed={projectAssetsOpen}
          data-tooltip={projectAssetsOpen ? shell.view.collapseAssets : shell.view.openAssets}
          data-tooltip-placement="top"
        >
          <ToolIcon name="folder" />
        </Button>
      </footer>
    </main>
  );
}

export default function Workbench({
  nodeCreationRequest,
  onNodeCreationConsumed,
  artifactLaunchRequest,
  onArtifactLaunchConsumed,
  imageGenerationLaunchRequest,
  onImageGenerationLaunchConsumed,
  presentationGenerationLaunchRequest,
  onPresentationGenerationLaunchConsumed,
  textGenerationResults,
  artifactGenerationResults,
  artifactGenerationProgress,
}: {
  activeAgentId?: string;
  nodeCreationRequest?: CanvasNodeCreationRequest | null;
  onNodeCreationConsumed?: (nonce: string, nodeId: string) => void;
  artifactLaunchRequest?: CanvasArtifactLaunchRequest | null;
  onArtifactLaunchConsumed?: (nonce: string) => void;
  imageGenerationLaunchRequest?: CanvasImageGenerationLaunchRequest | null;
  onImageGenerationLaunchConsumed?: (nonce: string) => void;
  presentationGenerationLaunchRequest?: CanvasPresentationGenerationLaunchRequest | null;
  onPresentationGenerationLaunchConsumed?: (nonce: string) => void;
  textGenerationResults?: CanvasTextGenerationResult[];
  artifactGenerationResults?: CanvasArtifactGenerationResult[];
  artifactGenerationProgress?: CanvasArtifactGenerationResult[];
}) {
  const [instances, setInstances] = useCanvasState<CanvasInstance[]>("workbenchInstances", []);
  const [images, setImages] = useCanvasState<WorkbenchImage[]>("workbenchImages", []);
  const [promptCards, setPromptCards] = useCanvasState<WorkbenchPromptCard[]>(
    "workbenchPromptCards",
    [],
  );
  const [basicNodes, setBasicNodes] = useCanvasState<CanvasBasicNode[]>("workbenchBasicNodes", []);
  const [imageGroups, setImageGroups] = useCanvasState<ImageGroup[]>("workbenchImageGroups", []);
  const [edges, setEdges] = useCanvasState<CanvasEdge[]>("workbenchEdges", []);
  const [taskDrafts, setTaskDrafts] = useCanvasState<TaskDrafts>("workbenchTaskDrafts", {});
  // Match the visible media picker default; chat identity never selects a billed provider.
  // Available per-card choices remain authoritative; new cards use discovery.
  const mediaCatalog = useCanvasMediaCatalog();
  const defaultVisualModel = resolveVisualModelSelection(undefined, mediaCatalog);
  const [projectPath] = useCanvasState("projectPath", "");

  return (
    <div className="workbench-shell">
      <div className="home-layer">
        <FlowHome
          projectPath={projectPath}
          defaultVisualModel={defaultVisualModel}
          instances={instances}
          setInstances={setInstances}
          images={images}
          setImages={setImages}
          promptCards={promptCards}
          setPromptCards={setPromptCards}
          basicNodes={basicNodes}
          setBasicNodes={setBasicNodes}
          imageGroups={imageGroups}
          setImageGroups={setImageGroups}
          edges={edges}
          setEdges={setEdges}
          taskDrafts={taskDrafts}
          setTaskDrafts={setTaskDrafts}
          nodeCreationRequest={nodeCreationRequest}
          onNodeCreationConsumed={onNodeCreationConsumed}
          artifactLaunchRequest={artifactLaunchRequest}
          onArtifactLaunchConsumed={onArtifactLaunchConsumed}
          imageGenerationLaunchRequest={imageGenerationLaunchRequest}
          onImageGenerationLaunchConsumed={onImageGenerationLaunchConsumed}
          presentationGenerationLaunchRequest={presentationGenerationLaunchRequest}
          onPresentationGenerationLaunchConsumed={onPresentationGenerationLaunchConsumed}
          textGenerationResults={textGenerationResults}
          artifactGenerationResults={artifactGenerationResults}
          artifactGenerationProgress={artifactGenerationProgress}
        />
      </div>
    </div>
  );
}
