/**
 * DA 与 OEM 产品共享的画布对外出口。
 *
 * 宿主只应该消费这里导出的东西——包内的 `Workbench.tsx`、`workbench/*`
 * 是内部实现，不作为公共 API。业务模块通过宿主配置启用，共用画布标准。
 */

export type { ViewName } from "./app/router";
export type {
  CanvasWorkbenchSurfaceProps,
  CanvasWorkflowPendingRequest,
} from "./CanvasWorkbenchSurface";
export { CanvasWorkbenchSurface, default } from "./CanvasWorkbenchSurface";
export { localizeDaemonMessage } from "./locales/daemon-messages";
export type {
  AgentTaskDisplay,
  CanvasArtifactGenerationResult,
  CanvasTextGenerationResult,
  HostConversationMessage,
} from "./platform/agent-bridge";
export {
  getCanvasNodeIdForFile,
  tagFileWithCanvasNode,
} from "./platform/agent-bridge";
export { type CanvasTransport, setCanvasTransport } from "./platform/api-base";
export type {
  ArtifactOpener,
  TextDocumentChange,
  TextDocumentOpener,
  TextDocumentOpenRequest,
  TextDocumentOpenResult,
} from "./platform/artifact-bridge";
export type {
  LoomCanvasAiActionDetail,
  LoomCanvasAiTouchedNodesDetail,
  LoomCanvasAiTouchedSummaryDetail,
  LoomCanvasCollabDragNodePosition,
  LoomCanvasCollabLocalCursorDetail,
  LoomCanvasCollabLocalDragDetail,
  LoomCanvasCollabPeer,
  LoomCanvasCollabRemoteCursorDetail,
  LoomCanvasCollabRemoteDragDetail,
  LoomCanvasEventMap,
  LoomCanvasEventName,
  LoomCanvasHistoryActionDetail,
  LoomCanvasHistoryAppliedDetail,
  LoomCanvasHistoryStateDetail,
  LoomCanvasNodeSummary,
  LoomCanvasSelectionChangedDetail,
  LoomCanvasSendSelectionToChatDetail,
  LoomCanvasToolActionDetail,
  LoomCanvasToolStateDetail,
  LoomCanvasViewActionDetail,
  LoomCanvasViewStateDetail,
} from "./platform/canvas-event-bus";
export {
  emitLoomCanvasEvent,
  loomCanvasBus,
  onLoomCanvasEvent,
} from "./platform/canvas-event-bus";
export type { ClipEditorHost, TimelineOpenRequest } from "./platform/clip-editor-host";
export { clipEditorTabId, clipNodeIdFromTab } from "./platform/clip-editor-host";
export { useCanvasImageModels, useCanvasMediaCatalog } from "./platform/media-catalog";
export type { CanvasObjectPreview, CanvasObjectReference } from "./platform/object-bridge";
export {
  continueCanvasObject,
  failCanvasObject,
  focusCanvasObject,
  prepareCanvasObject,
  readCanvasObject,
  readCanvasObjectPreview,
  registerCanvasNavigator,
  revealCanvasObject,
  subscribeCanvasObjectPreviews,
} from "./platform/object-bridge";
export type {
  CanvasAssetPickerProps,
  CanvasAssetPickerRenderer,
  CanvasDialogRenderer,
  CanvasDialogRenderProps,
  CanvasHoverCardRenderer,
  CanvasHoverCardRenderProps,
  CanvasMenuItem,
  CanvasMenuRenderer,
  CanvasMenuRenderProps,
  CanvasPopoverRenderer,
  CanvasPopoverRenderProps,
  CanvasResourceGridItem,
  CanvasResourceGridRenderer,
  CanvasResourceGridRenderProps,
  CanvasTabsItem,
  CanvasTabsRenderer,
  CanvasTabsRenderProps,
  CanvasUiHost,
} from "./platform/ui-host";
export { CanvasUiHostProvider } from "./platform/ui-host";
export type {
  CanvasWorkflowBridge,
  CanvasWorkflowDetail,
  CanvasWorkflowFieldValue,
  CanvasWorkflowGraph,
  CanvasWorkflowGraphEdge,
  CanvasWorkflowGraphNode,
  CanvasWorkflowRunDetail,
  CanvasWorkflowStep,
  CanvasWorkflowSummary,
} from "./platform/workflow-bridge";
export type { CanvasBasicNode } from "./workbench/BasicCanvasNode";
export { createCanvasArtifactNode } from "./workbench/BasicCanvasNode";
export type {
  CanvasSelectionItemProps,
  CanvasSelectionSemantics,
} from "./workbench/CanvasSelectionItem";
export { CanvasSelectionItem } from "./workbench/CanvasSelectionItem";
export type { CanvasArtifactLaunchRequest } from "./workbench/canvas-artifact";
export {
  isCanvasArtifactFile,
  projectFileArtifactDescriptor,
} from "./workbench/canvas-artifact";
export { extractReadableCanvasAttachmentText } from "./workbench/canvas-linked-attachments";
export type {
  CanvasNodeCreationKind,
  CanvasNodeCreationOption,
  CanvasNodeCreationRequest,
} from "./workbench/canvas-node-catalog";
export { canvasNodeCreationOptions } from "./workbench/canvas-node-catalog";
export { applyCanvasTextGenerationResults } from "./workbench/canvas-text-generation";
export type {
  ImageGenerationModelOption,
  ImageGenerationPopoverRenderer,
  ImageGenerationPopoverRenderProps,
} from "./workbench/ImageGenerationOptionControls";
export { ImageGenerationOptionControls } from "./workbench/ImageGenerationOptionControls";
export type {
  CanvasDesignSystemReference,
  CanvasReferenceResource,
  CanvasReferenceResourceKind,
  ImageReferenceResourceGridItem,
  ImageReferenceResourceGridRenderer,
  ImageReferenceResourceGridRenderProps,
  PositiveOperationReferenceAsset,
  PresentationTemplateReference,
  ReferenceImageAsset,
  ReferenceUploadFiles,
  ResourceDialogRenderer,
  ResourceDialogRenderProps,
  ResourceDialogTitleRenderer,
  WebpageTemplateReference,
} from "./workbench/ImageReferenceResourcePicker";
export {
  CanvasDesignSystemResourcePicker,
  downloadReferenceAssets,
  ImageReferenceResourcePicker,
  PresentationTemplateResourcePicker,
  WebpageTemplateResourcePicker,
} from "./workbench/ImageReferenceResourcePicker";
export type {
  CanvasImageGenerationIntent,
  CanvasImageGenerationLaunchRequest,
  CanvasImageGenerationModel,
  CanvasImageGenerationRatio,
  CanvasImageGenerationReference,
  CanvasImageGenerationResolution,
} from "./workbench/image-generation-launch";
export {
  CANVAS_IMAGE_GENERATION_MODELS,
  CANVAS_IMAGE_GENERATION_RATIOS,
  normalizeCanvasImageGenerationIntent,
} from "./workbench/image-generation-launch";
export type {
  FlowConnection,
  FlowEdge,
  FlowEdgeChange,
  FlowEdgeProps,
  FlowNode,
  FlowNodeChange,
  FlowNodeProps,
  LoomFlowCanvasApi,
  LoomFlowCanvasShellProps,
} from "./workbench/LoomFlowCanvasShell";
export {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  LoomFlowCanvasShell,
  Position,
  useUpdateNodeInternals,
} from "./workbench/LoomFlowCanvasShell";
export { PageGenerationOptionControls } from "./workbench/PageGenerationOptionControls";
export {
  mergeOrdinaryGlowReferencePrompt,
  mergePositiveOperationReferencePrompt,
  POSITIVE_OPERATION_REFERENCE_PROMPT,
} from "./workbench/positive-operation-reference-prompt";
export type {
  CanvasPresentationGenerationIntent,
  CanvasPresentationGenerationLaunchRequest,
  CanvasPresentationLength,
} from "./workbench/presentation-generation-launch";
export {
  createPresentationGenerationTask,
  normalizeCanvasPresentationGenerationIntent,
  PRESENTATION_LENGTH_OPTIONS,
} from "./workbench/presentation-generation-launch";
export { measureDocumentContentHeight } from "./workbench/progressive-html-morph";
export {
  mergeReferenceImagePrompt,
  REFERENCE_IMAGE_PROMPT,
} from "./workbench/reference-image-prompt";
export { TextGenerationOptionControls } from "./workbench/TextGenerationOptionControls";
export { VideoGenerationOptionControls } from "./workbench/VideoGenerationOptionControls";
export type { CanvasWebpageGenerationIntent } from "./workbench/webpage-generation-launch";
export {
  createWebpageGenerationTask,
  normalizeCanvasWebpageGenerationIntent,
} from "./workbench/webpage-generation-launch";
