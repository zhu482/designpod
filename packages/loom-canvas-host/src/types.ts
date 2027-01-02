import type { PersonalAssetTaxonomy } from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
} from "@designpod/canvas-contracts/design-system";
import type {
  LoomInspirationFetchImageInput,
  LoomInspirationImageDataResult,
  PromptGalleryFacetsInput,
  PromptGalleryFacetsResponse,
  PromptGallerySearchInput,
  PromptGallerySearchResponse,
  WebInspirationQueryInput,
  WebInspirationResponse,
} from "@designpod/canvas-contracts/inspiration";

export type LoomCanvasJsonPrimitive = string | number | boolean | null;

export type LoomCanvasJsonValue =
  | LoomCanvasJsonPrimitive
  | LoomCanvasJsonValue[]
  | { [key: string]: LoomCanvasJsonValue };

export type LoomCanvasStateRecord = { [key: string]: LoomCanvasJsonValue };

export interface LoomCanvasFileInfo {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly mimeType: string;
  readonly title?: string | undefined;
  readonly excerpt?: string | undefined;
  readonly isPresentation?: boolean | undefined;
  readonly thumbnailUrl?: string | undefined;
  readonly contentHash?: string | undefined;
  readonly dedupKey?: string | undefined;
}

export interface LoomCanvasFileStatInfo {
  readonly exists: boolean;
  readonly size: number;
  readonly mtimeMs: number;
}

export interface LoomLibraryFileItem {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly kind: "image" | "file";
  readonly mimeType: string;
  readonly previewKind: "image" | "pdf" | "text" | "none";
  readonly previewUrl: string | null;
  readonly createdAt: string;
  readonly agentId?: string | null;
  readonly conversationTitle?: string | null;
}

export type LoomPersonalAssetKind =
  | "folder"
  | "text"
  | "script"
  | "image"
  | "video"
  | "audio"
  | "slides"
  | "webpage"
  | "motion"
  | "file";

export interface LoomPersonalAssetVersion {
  readonly id: string;
  readonly hash: string;
  readonly filename: string;
  readonly mime: string;
  readonly size: number;
  readonly createdAt: number;
  readonly imageMetadata?:
    | {
        readonly width?: number | undefined;
        readonly height?: number | undefined;
        readonly format?: string | undefined;
        readonly colors: readonly { readonly hex: string; readonly weight: number }[];
        readonly status: "ready" | "unsupported";
      }
    | undefined;
}

export interface LoomPersonalAssetItem {
  readonly id: string;
  readonly owner: "local-personal";
  readonly kind: LoomPersonalAssetKind;
  readonly name: string;
  readonly parentId: string | null;
  readonly spaceId?: string | undefined;
  readonly description: string;
  readonly prompt?:
    | { readonly text: string; readonly versionId: string; readonly generatedAt: number }
    | undefined;
  readonly style?: string | undefined;
  readonly usage?: string | undefined;
  readonly tags: readonly string[];
  readonly aiTags?: readonly string[] | undefined;
  readonly ocrText?: string | undefined;
  readonly taxonomy?: PersonalAssetTaxonomy | undefined;
  readonly favorite: boolean;
  readonly rating?: number | undefined;
  readonly source: {
    readonly url?: string | undefined;
    readonly projectId?: string | undefined;
    readonly filename?: string | undefined;
    readonly nodeId?: string | undefined;
    readonly attachmentId?: string | undefined;
  };
  readonly versions: readonly LoomPersonalAssetVersion[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
  readonly revision: number;
  readonly thumbnailUrl?: string | undefined;
}

export interface LoomPersonalAssetSpaceItem {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
}

export interface LoomBrowserCaptureBridgeStatus {
  readonly running: boolean;
  readonly port: number | null;
  readonly extensionConnected: boolean;
  readonly lastSeenAt: number | null;
  readonly extensionDistPath: string;
}

export interface LoomCollectorBrowserState {
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly viewportMode: "mobile" | "desktop";
  readonly loadError?: string | null | undefined;
  readonly active?: boolean | undefined;
}

export type LoomCollectorBrowserEvent =
  | { readonly type: "state"; readonly state: LoomCollectorBrowserState }
  | {
      readonly type: "captured-to-canvas";
      readonly agentId: string;
      readonly file: LoomCanvasFileInfo;
    }
  | { readonly type: "captured-to-library"; readonly assetId: string; readonly name: string }
  | { readonly type: "error"; readonly message: string };

export interface LoomCanvasBackend {
  readonly getCanvasState: (
    agentId: string,
    projectId?: string,
  ) => Promise<{ state: LoomCanvasStateRecord; revision: number }>;
  readonly getCanvasRevision: (
    agentId: string,
    projectId?: string,
  ) => Promise<{ revision: number }>;
  readonly patchCanvasState: (input: {
    agentId: string;
    projectId?: string | undefined;
    changes: LoomCanvasStateRecord;
    base: LoomCanvasStateRecord;
    expectedRevision: number;
  }) => Promise<{ state: LoomCanvasStateRecord; revision: number }>;
  readonly listFiles: (agentId: string) => Promise<readonly LoomCanvasFileInfo[]>;
  readonly listAgents?: () => Promise<readonly { readonly id: string; readonly name: string }[]>;
  readonly statFile: (agentId: string, path: string) => Promise<LoomCanvasFileStatInfo>;
  readonly readTextFile: (
    agentId: string,
    path: string,
  ) => Promise<{ content: string; size: number }>;
  readonly writeFile: (input: {
    agentId: string;
    path: string;
    base64?: string;
    text?: string;
  }) => Promise<LoomCanvasFileInfo>;
  readonly deleteFile: (agentId: string, path: string) => Promise<void>;
  readonly saveWorkspaceThumbnail?: (input: {
    agentId: string;
    path: string;
    mtimeMs: number;
    dataUrl: string;
    variant?: string | undefined;
  }) => Promise<{ thumbnailUrl: string } | null>;
  readonly prewarmWorkspaceThumbnails?: (input: {
    agentId: string;
    paths: readonly string[];
    checkOnly?: boolean | undefined;
  }) => Promise<{
    ready: Record<string, string>;
    queued: readonly string[];
  } | null>;
  readonly savePersonalAssetThumbnail?: (input: {
    assetId: string;
    cacheKey?: string | undefined;
    revision?: number | undefined;
    dataUrl: string;
  }) => Promise<{ thumbnailUrl: string } | null>;
  readonly openExternalUrl: (url: string) => Promise<void>;
  readonly openInBuiltInBrowser?: (url: string) => Promise<void>;
  readonly downloadFile?: (input: { url: string; fileName: string }) => Promise<void>;
  readonly getMediaModels?: () => Promise<object>;
  readonly getMediaConfig?: () => Promise<object>;
  readonly generateMedia?: (input: LoomCanvasStateRecord) => Promise<object>;
  readonly listMediaTasks?: (query: {
    agentId: string;
    taskIds?: readonly string[];
    includeDone?: boolean;
  }) => Promise<{ tasks: readonly object[] }>;
  readonly cancelMediaTask?: (input: { agentId: string; taskId: string }) => Promise<object>;
  readonly listPersonalAssets?: () => Promise<{
    assets: readonly LoomPersonalAssetItem[];
    spaces: readonly LoomPersonalAssetSpaceItem[];
  }>;
  readonly listDesignSystems?: () => Promise<readonly DesignSystemAssetSummary[]>;
  readonly searchDesignSystems?: (input: {
    readonly scope?: "market" | "library" | "all" | undefined;
    readonly q?: string | undefined;
    readonly tone?: "all" | "light" | "dark" | undefined;
    readonly offset?: number | undefined;
    readonly limit?: number | undefined;
    readonly includeCounts?: boolean | undefined;
  }) => Promise<{
    readonly items: readonly DesignSystemAssetSummary[];
    readonly total: number;
    readonly catalogTotal: number;
    readonly hasMore: boolean;
  }>;
  readonly getDesignSystem?: (id: string) => Promise<DesignSystemAsset>;
  readonly importFigmaFile?: (input: {
    agentId: string;
    filename: string;
    base64: string;
    source?: "offline-fig" | "clipboard" | undefined;
    clipboardMeta?: Record<string, unknown> | undefined;
    fallbackThumbnailBase64?: string | undefined;
    notes?: string | undefined;
  }) => Promise<import("@designpod/canvas-contracts").LoomFigmaImportResult>;
  /** Imports a Figma share link via the user's Figma token; reports when a token is needed. */
  readonly importFigmaUrl?: (input: {
    agentId: string;
    url: string;
    notes?: string | undefined;
    bypassCache?: boolean | undefined;
  }) => Promise<
    | import("@designpod/canvas-contracts").LoomFigmaImportResult
    | { tokenRequired: true; reason: "missing" | "rejected" }
  >;
  readonly importDesignSystemMarkdown?: (input: {
    name: string;
    markdown: string;
    source?: string | undefined;
    tags?: readonly string[] | undefined;
  }) => Promise<{ readonly id: string; readonly name: string }>;
  readonly listLibraryFiles?: () => Promise<readonly LoomLibraryFileItem[]>;
  readonly createPersonalAsset?: (input: {
    name: string;
    kind: LoomPersonalAssetKind;
    spaceId?: string | undefined;
    description?: string | undefined;
    style?: string | undefined;
    usage?: string | undefined;
    tags?: readonly string[] | undefined;
    rating?: number | undefined;
    content?: string | undefined;
    base64?: string | undefined;
    filename?: string | undefined;
    mime?: string | undefined;
    source?: { url?: string; projectId?: string; filename?: string } | undefined;
  }) => Promise<LoomPersonalAssetItem>;
  readonly uploadPersonalAssetFile?: (input: {
    file: File;
    name?: string | undefined;
    kind?: LoomPersonalAssetKind | undefined;
    spaceId?: string | undefined;
    projectId?: string | undefined;
    skipAutoAnalyze?: boolean | undefined;
  }) => Promise<LoomPersonalAssetItem>;
  readonly updatePersonalAsset?: (input: {
    id: string;
    patch: {
      name?: string | undefined;
      spaceId?: string | undefined;
      agentId?: string | null | undefined;
      description?: string | undefined;
      style?: string | undefined;
      usage?: string | undefined;
      tags?: readonly string[] | undefined;
      favorite?: boolean | undefined;
      rating?: number | undefined;
      revision?: number | undefined;
    };
  }) => Promise<LoomPersonalAssetItem>;
  readonly deletePersonalAssets?: (
    ids: readonly string[],
  ) => Promise<{ deletedIds: readonly string[] }>;
  readonly savePersonalAssetSpace?: (input: { id?: string; name: string }) => Promise<{
    spaces: readonly LoomPersonalAssetSpaceItem[];
  }>;
  readonly saveWorkspaceFileToPersonalAssets?: (input: {
    agentId: string;
    path: string;
    name?: string | undefined;
    spaceId?: string | undefined;
    nodeId?: string | undefined;
  }) => Promise<LoomPersonalAssetItem>;
  readonly usePersonalAssetInWorkspace?: (input: {
    assetId: string;
    agentId: string;
    versionId?: string | undefined;
  }) => Promise<{ asset: LoomPersonalAssetItem; file: LoomCanvasFileInfo }>;
  readonly getBrowserCaptureStatus?: () => Promise<LoomBrowserCaptureBridgeStatus>;
  readonly openBrowserExtensionFolder?: () => Promise<boolean>;
  readonly subscribePersonalAssetsChanged?: (listener: () => void) => () => void;
  readonly bakeHtmlVideo?: (input: {
    agentId: string;
    htmlPath: string;
    durationSec?: number | undefined;
    fps?: number | undefined;
    width?: number | undefined;
    height?: number | undefined;
    transparent?: boolean | undefined;
    signal?: AbortSignal | undefined;
  }) => Promise<{
    readonly ok: true;
    readonly outputPath: string;
    readonly mimeType: string;
    readonly durationSec: number;
    readonly width: number;
    readonly height: number;
    readonly fps: number;
    readonly cached: boolean;
    readonly hash: string;
  }>;
  readonly collectorBrowserSetBounds?: (input: {
    visible: boolean;
    agentId?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }) => Promise<LoomCollectorBrowserState>;
  readonly collectorBrowserNavigate?: (input: {
    action: "load" | "back" | "forward" | "reload" | "home" | "set-mode";
    url?: string;
    mode?: "mobile" | "desktop";
  }) => Promise<LoomCollectorBrowserState>;
  readonly collectorBrowserCapturePage?: (input: {
    agentId: string;
    target: "canvas" | "personal-asset";
    fullPage?: boolean;
  }) => Promise<{
    ok: boolean;
    filePath?: string;
    file?: LoomCanvasFileInfo;
    asset?: LoomPersonalAssetItem;
  }>;
  readonly collectorBrowserGetState?: () => Promise<LoomCollectorBrowserState>;
  readonly collectorBrowserExtractPage?: () => Promise<{
    url: string;
    title: string;
    description: string;
    text: string;
    images: readonly { src: string; alt: string; width: number; height: number }[];
  }>;
  readonly collectorBrowserSaveImage?: (input: {
    agentId: string;
    imageUrl: string;
    title?: string;
    target?: "canvas" | "personal-asset";
  }) => Promise<{
    ok: boolean;
    filePath?: string;
    file?: LoomCanvasFileInfo;
    asset?: LoomPersonalAssetItem;
  }>;
  readonly collectorBrowserSendInput?: (event: Record<string, unknown>) => Promise<boolean>;
  readonly collectorBrowserStreamUrl?: string;
  readonly subscribeCollectorBrowserEvent?: (
    listener: (event: LoomCollectorBrowserEvent) => void,
  ) => () => void;
  readonly getInspirationCapabilities?: () => Promise<{
    readonly ok: boolean;
    readonly visualGalleryEnabled: boolean;
  }>;
  readonly searchInspirationGallery?: (
    input?: PromptGallerySearchInput,
  ) => Promise<PromptGallerySearchResponse>;
  readonly getInspirationGalleryFacets?: (
    input?: PromptGalleryFacetsInput,
  ) => Promise<PromptGalleryFacetsResponse>;
  readonly searchWebInspiration?: (
    input?: WebInspirationQueryInput,
  ) => Promise<WebInspirationResponse>;
  readonly searchDatavizInspiration?: (
    input?: WebInspirationQueryInput,
  ) => Promise<WebInspirationResponse>;
  readonly searchSlidesInspiration?: (
    input?: WebInspirationQueryInput,
  ) => Promise<WebInspirationResponse>;
  readonly addInspirationToCanvas?: (input: {
    readonly agentId: string;
    readonly projectId?: string | null | undefined;
    readonly url: string;
    readonly fallbackUrl?: string | undefined;
    readonly cardKind?: "image" | "browser" | undefined;
    readonly browserUrl?: string | undefined;
    readonly itemId?: string | undefined;
    readonly itemType?: number | undefined;
    readonly title: string;
    readonly prompt?: string | undefined;
    readonly source?: string | undefined;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
  }) => Promise<{
    readonly cardId: string;
    readonly cardKind?: "image" | "browser" | undefined;
    readonly browserUrl?: string | undefined;
    readonly relPath?: string | undefined;
    readonly src?: string | undefined;
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly contentType?: string | undefined;
  }>;
  readonly getInspirationOriginalUrl?: (id: string) => Promise<string | undefined>;
  readonly fetchInspirationOriginalImage?: (
    input: LoomInspirationFetchImageInput,
  ) => Promise<LoomInspirationImageDataResult>;
  readonly resolveInspirationImageUrl?: (raw: string | null | undefined) => string;
  readonly resolveInspirationVideoUrl?: (rawUrl?: string | null) => string | undefined;
}

export interface LoomTextGenerationBinding {
  requestId: string;
  nodeId: string;
  outputKind?: "storyboard" | "text";
  instruction?: string;
  currentText?: string;
  length?: "auto" | "short" | "medium" | "long";
  outputPath?: string;
}

export interface LoomArtifactGenerationBinding {
  requestId: string;
  nodeId: string;
  format: "html" | "presentation";
  outputPath?: string;
  sourcePath?: string;
  upstreamCardIds?: readonly string[];
}

export interface LoomAgentTaskDisplay {
  kind: "instruction-card";
  title: string;
  summary?: string;
  visiblePrompt?: string;
  canvasTextGeneration?: LoomTextGenerationBinding;
  canvasArtifactGeneration?: LoomArtifactGenerationBinding;
  skillIds?: string[];
  designSystemId?: string;
  taskContext?: {
    targetLabel?: string;
    baseVersionSource?: string;
    baseVersionKind?: "target-snapshot" | "submission-input";
  };
}

export interface LoomCanvasTextGenerationResult {
  runId?: string;
  binding: LoomTextGenerationBinding;
  assistantMessageId: string;
  status: "succeeded" | "failed" | "canceled";
  content?: string;
  outputPath?: string;
  isQaPolish?: boolean;
  previousContent?: string;
  error?: string;
}

export interface LoomCanvasArtifactGenerationResult {
  binding: LoomArtifactGenerationBinding;
  assistantMessageId: string;
  status: "running" | "awaiting_confirmation" | "succeeded" | "failed" | "canceled";
  phase?: "planning" | "awaiting_confirmation" | "generating" | "saving" | "done" | "failed";
  previewRevision?: number;
  detail?: string;
  outputPath?: string;
  error?: string;
}

export interface LoomCanvasObjectReference {
  projectId: string;
  nodeId: string;
  kind: "text" | "page" | "sketch" | "clip";
  label: string;
  text: string;
  path?: string | undefined;
  format?: "html" | "presentation" | undefined;
  intent: "reference" | "modify";
  requestId?: string | undefined;
}

export type LoomArtifactResource =
  | {
      kind: "project-file";
      path: string;
      mimeType?: string | undefined;
    }
  | {
      kind: "live-artifact";
      artifactId: string;
    };

export interface LoomCanvasWorkflowGraphNode {
  id: string;
  kind: string;
  at: { x: number; y: number };
  fields: Record<string, string | number | boolean>;
}

export interface LoomCanvasWorkflowGraphEdge {
  id: string;
  from: string;
  to: string;
  type: "text" | "image" | "file";
  branch?: string;
}

export interface LoomCanvasWorkflowGraph {
  nodes: LoomCanvasWorkflowGraphNode[];
  edges: LoomCanvasWorkflowGraphEdge[];
  strokes: Array<{
    id: string;
    brush: string;
    color: string;
    width: number;
    points: Array<{ x: number; y: number }>;
  }>;
}

export interface LoomCanvasWorkflowSummary {
  id: string;
  title: string;
  steps: number;
  updatedAt: string;
  lastRun: { status: string; at: string } | null;
}

export interface LoomCanvasWorkflowDetail {
  summary: LoomCanvasWorkflowSummary;
  graph: LoomCanvasWorkflowGraph;
  revision: number;
}

export type LoomCanvasWorkflowStepStatus =
  | "running"
  | "approval"
  | "done"
  | "failed"
  | "stopped"
  | "skipped";
export type LoomCanvasWorkflowRunStatus =
  | "running"
  | "approval"
  | "stopping"
  | "done"
  | "failed"
  | "stopped";

export interface LoomCanvasWorkflowStep {
  id: string;
  workflowId: string;
  runId: string | null;
  nodeId: string;
  attempt: number;
  status: LoomCanvasWorkflowStepStatus;
  output: string | null;
  outputPath?: string | null;
  branch: string | null;
  error: string | null;
  startedAt: string | null;
  endedAt: string | null;
}

export interface LoomCanvasWorkflowRunDetail {
  run: {
    id: string;
    workflowId: string;
    number: number;
    status: LoomCanvasWorkflowRunStatus;
    error: string | null;
    startedAt: string;
    endedAt: string | null;
  };
  steps: LoomCanvasWorkflowStep[];
}

export interface LoomCanvasWorkflowDistillResult {
  detail: LoomCanvasWorkflowDetail;
  cardIdByNodeId: Record<string, string>;
  parameterized: boolean;
  warnings?: string[];
}

export type LoomCanvasWorkflowUpdateResult =
  | { ok: true; detail: LoomCanvasWorkflowDetail }
  | { ok: false; conflict: true; latest: LoomCanvasWorkflowDetail | null };

export interface LoomCanvasWorkflowActiveChatRun {
  workflowId: string;
  workflowTitle: string;
  runId: string;
  status: LoomCanvasWorkflowRunStatus;
  startedAtMs: number;
  triggerInput?: string;
}

export interface LoomCanvasWorkflowBridge {
  listWorkflows: () => Promise<LoomCanvasWorkflowSummary[]>;
  listActiveChatRuns?: () => Promise<LoomCanvasWorkflowActiveChatRun[]>;
  getWorkflow: (workflowId: string) => Promise<LoomCanvasWorkflowDetail | null>;
  createWorkflow: (input: {
    title: string;
    graph: LoomCanvasWorkflowGraph;
  }) => Promise<{ id: string; title: string }>;
  distillFromCanvas?: (input: {
    canvasState: Record<string, unknown>;
    title?: string;
    parameterize?: boolean;
  }) => Promise<LoomCanvasWorkflowDistillResult>;
  updateWorkflow?: (input: {
    workflowId: string;
    title?: string;
    graph: LoomCanvasWorkflowGraph;
    expectedRevision?: number;
  }) => Promise<LoomCanvasWorkflowUpdateResult>;
  startRun: (input: {
    workflowId: string;
    requestId: string;
    payload?: string;
    imagePaths?: string[];
    fromNodeId?: string;
  }) => Promise<LoomCanvasWorkflowRunDetail>;
  getRun: (runId: string) => Promise<LoomCanvasWorkflowRunDetail | null>;
  stopRun: (runId: string) => Promise<void>;
  retryStep: (input: { stepId: string; requestId: string }) => Promise<void>;
  decideStep: (input: { stepId: string; approved: boolean; response?: string }) => Promise<void>;
  openWorkflowEditor: (workflowId?: string) => void;
  mediaUrl: (attachmentId: string, kind: "image" | "video") => string;
  subscribeChanged?: (listener: (workflowId: string | null) => void) => () => void;
  notifySavedAsWorkflow?: (workflowId: string, title: string) => void;
  notifyWorkflowSynced?: (kind: "pulled" | "pushed" | "conflict", title: string) => void;
}

export interface LoomCanvasModelIconProps {
  modelId?: string;
  provider?: string;
  label?: string;
  kind?: "image" | "video" | "music" | "chat";
  className?: string;
}

export interface LoomCanvasHostProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  projectId?: string | undefined;
  projectName?: string | undefined;
  locale?: string | null;
  backend: LoomCanvasBackend;
  workflowBridge?: LoomCanvasWorkflowBridge | null;
  renderModelIcon?: (props: LoomCanvasModelIconProps) => import("react").ReactNode;
  onInteractionActiveChange?: (active: boolean) => void;
  onSubmitAgentTask?: (
    text: string,
    display?: LoomAgentTaskDisplay,
    attachments?: File[],
  ) => Promise<void>;
  onStageChatAttachments?: (attachments: File[]) => Promise<void>;
  onStageCanvasObject?: (reference: LoomCanvasObjectReference) => void;
  readHostConversation?: () => Array<{ role: string; text: string }>;
  onOpenArtifact?: (resource: LoomArtifactResource) => void | Promise<void>;
  onRevealFile?: (relativePath?: string) => Promise<boolean> | boolean;
  onFilesMutated?: () => void;
  onOpenInspiration?: () => void;
  textGenerationResults?: LoomCanvasTextGenerationResult[];
  artifactGenerationResults?: LoomCanvasArtifactGenerationResult[];
  artifactGenerationProgress?: LoomCanvasArtifactGenerationResult[];
}

export interface LoomCanvasMountHandle {
  update: (nextProps: LoomCanvasHostProps) => void;
  unmount: () => void;
}
