export * from "./types";

import type { VideoStorylineProject } from "@designpod/canvas-contracts";
import type {
  LoomCanvasFileEntry,
  LoomCanvasFileListResult,
  LoomCanvasFileStatResult,
  LoomCanvasReadTextResult,
  LoomFigmaImportResult,
  LoomPersonalAsset,
  LoomPersonalAssetKind,
  LoomPersonalAssetPatchInput,
  LoomProjectDecisionSource,
  LoomProjectDeliverableBreakdown,
  LoomProjectDeliverableKind,
  LoomProjectMeta,
  LoomProjectMetaPatchInput,
  LoomProjectSummary,
} from "@designpod/canvas-contracts/ipc";
import type {
  LoomArtifactGenerationBinding,
  LoomCanvasArtifactGenerationResult,
  LoomCanvasHostProps,
  LoomCanvasMountHandle,
  LoomCanvasObjectReference,
  LoomCanvasTextGenerationResult,
  LoomTextGenerationBinding,
} from "./types";

export declare function mountLoomCanvas(
  container: HTMLElement,
  props: LoomCanvasHostProps,
): LoomCanvasMountHandle;
export declare function buildLoomFileUrl(
  agentId: string,
  relativePath: string,
  serverId?: string,
): string;
export declare function scopeLoomHttpUrl(url: string, spaceId?: string | null): string;
export declare function isLoomFileUrl(url: string | null | undefined): boolean;
export declare function isLoomAgentFileUrl(url: string | null | undefined): boolean;
export declare const PROJECT_FILE_ADD_TO_CANVAS_EVENT: string;

export interface LoomReasoningStats {
  notes: number;
  mindmaps: number;
  shapes: number;
  connectors: number;
  frames: number;
  links: number;
  attachments: number;
  drawings: number;
}

export interface LoomReasoningFileEnvelope {
  format: "loom-reasoning-v1";
  title: string;
  updatedAt: string;
  snapshot: unknown;
  assets?: Record<string, { mimeType: string; base64: string }>;
  aiContextMarkdown: string;
  previewPngPath?: string;
  previewVersion?: number;
  aiContextPath?: string;
  stats: LoomReasoningStats;
}

export interface LoomDocumentEditorProps {
  filePath: string;
  fileName: string;
  initialMarkdown: string;
  locale?: string | undefined;
  readOnly?: boolean | undefined;
  onSaveMarkdown: (markdown: string) => Promise<void> | void;
  onSaveStateChange?: ((state: "idle" | "saving" | "saved" | "error") => void) | undefined;
  resolveAssetUrl?: ((relPath: string) => string) | undefined;
  onWriteBase64File?: ((relPath: string, base64: string) => Promise<void>) | undefined;
  listWorkspaceDocs?: (() => Promise<Array<{ path: string; title: string }>>) | undefined;
  onCreateLinkedDoc?:
    | ((input: {
        title: string;
        markdown: string;
      }) => Promise<{ path: string; title: string } | null>)
    | undefined;
  onOpenLinkedDoc?: ((filePath: string) => Promise<void> | void) | undefined;
  onStageText?: ((text: string) => void) | undefined;
  onAttachSelection?: ((selection: LoomWebSelectionContext) => void) | undefined;
  onPreviewImage?:
    | ((image: { src: string; alt?: string | undefined; caption?: string | undefined }) => void)
    | undefined;
}

export interface LoomDocumentEditorHandle {
  getMarkdown: () => string;
  getHtml?: () => string;
  getScrollTop?: () => number;
  setScrollTop?: (top: number) => void;
  updateExternalMarkdown: (markdown: string, options?: { silent?: boolean }) => void;
  flushSave: () => Promise<void>;
}

export interface ReasoningAiExportPayload {
  title: string;
  markdown: string;
  stats: LoomReasoningStats;
  pngFile: File | null;
  previewPngPath: string;
  aiContextPath: string;
  tagRefId: string;
  selectedOnly: boolean;
  selectedCount: number;
}

export interface MountBlocksuiteReasoningOptions {
  agentId: string;
  filePath: string;
  initialRawContent: string;
  onWriteTextFile: (path: string, text: string) => Promise<void>;
  onWriteBase64File: (path: string, base64: string) => Promise<void>;
  onSaveStateChange?: (state: "idle" | "saving" | "saved" | "error") => void;
  onStatsChange?: (stats: LoomReasoningStats, markdown: string) => void;
  onSelectionCountChange?: (count: number) => void;
}

export interface BlocksuiteReasoningHandle {
  flushSave: () => Promise<void>;
  exportForAi: (scope?: "all" | "selection") => Promise<ReasoningAiExportPayload>;
  getAiMarkdown: () => string;
  unmount: () => void;
}

export interface LoomReasoningSavedDetail {
  agentId: string;
  path: string;
  previewPngPath: string;
  previewUpdated?: boolean;
  previewCleared?: boolean;
  isEmpty?: boolean;
  aiContextPath: string;
  updatedAt: string;
  stats: LoomReasoningStats;
}

export declare const DESIGNPOD_REASONING_SAVED_EVENT: string;
export declare function isReasoningFilePath(filePath: string): boolean;
export declare function isMarkdownFilePath(filePath: string): boolean;
export declare function reasoningDisplayName(filePath: string): string;
export declare function reasoningPreviewPngPath(filePath: string): string;
export declare function reasoningAiContextPath(filePath: string): string;
export declare function parseReasoningFileEnvelope(
  rawText: string,
  filePath?: string,
): LoomReasoningFileEnvelope | null;
export declare function renderReasoningSnapshotFallbackDataUrl(
  snapshot: unknown,
  isDark?: boolean,
): string | null;
export declare function formatReasoningStatsBadge(stats: LoomReasoningStats): string;
export declare function registerActiveReasoningHandle(
  agentId: string,
  filePath: string,
  handle: unknown,
): () => void;
export declare function exportActiveReasoningForAi(
  agentId: string,
  filePath: string,
  scope?: "all" | "selection",
): Promise<ReasoningAiExportPayload | null>;

export interface LoomWebSavedDetail {
  agentId: string;
  path: string;
  savedAt: number;
  mtimeMs?: number;
  reloadIframe?: boolean;
}

export interface LoomWebSelectionContext {
  tag: string;
  path: string;
  label: string;
  text: string;
  html: string;
}

export interface LoomWebEditorUiState {
  tool: string;
  viewport: string;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  leftOpen: boolean;
  panelOpen: boolean;
  previewMode: boolean;
}

export interface LoomWebSiblingPage {
  id: string;
  title: string;
  htmlCode: string;
  kind?: "page" | "component";
}

export interface MountLoomWebEditorOptions {
  agentId: string;
  filePath: string;
  title: string;
  initialHtml: string;
  theme?: "light" | "dark";
  locale?: string;
  siblingPages?: readonly LoomWebSiblingPage[];
  onWriteHtml: (filePath: string, html: string) => Promise<void> | void;
  onCreateSiblingPage?: (fields: {
    title: string;
    htmlCode: string;
  }) => Promise<{ id: string; version: number }>;
  onSaveStateChange?: (state: "idle" | "saving" | "saved" | "error") => void;
  onSelectionChange?: (selection: LoomWebSelectionContext | null) => void;
  onSendSelectionToAi?: (selection: LoomWebSelectionContext | null) => void;
  onUiStateChange?: (state: LoomWebEditorUiState) => void;
  onHtmlChange?: (html: string) => void;
}

export interface LoomWebEditorHandle {
  getHtml: () => string;
  updateExternalHtml: (html: string) => void;
  flushSave: () => Promise<void>;
  setTheme: (theme: "light" | "dark") => void;
  setLocale: (locale: string) => void;
  setTool: (
    tool: "move" | "text" | "hand" | "interact" | "frame" | "rect" | "ellipse" | "arrow" | "line",
  ) => void;
  setViewport: (viewport: "1280" | "768" | "390" | "fill") => void;
  fitCanvas: () => void;
  undo: () => void;
  redo: () => void;
  setLeftOpen: (open: boolean) => void;
  setPanelOpen: (open: boolean) => void;
  setPreviewMode: (preview: boolean) => void;
  getSelection: () => LoomWebSelectionContext | null;
  unmount: () => void;
}

export declare const DESIGNPOD_WEB_SAVED_EVENT: string;
export declare const DEFAULT_NEW_WEBPAGE_HTML: string;
export declare function isWebPageFilePath(filePath: string): boolean;
export declare function webPageDisplayName(filePath: string): string;
export declare function dispatchWebPageSaved(detail: LoomWebSavedDetail): void;
export declare function mountLoomWebEditor(
  container: HTMLElement,
  options: MountLoomWebEditorOptions,
): LoomWebEditorHandle;

export interface LoomPresentationSavedDetail {
  agentId: string;
  path: string;
  savedAt: number;
  mtimeMs?: number;
  reloadIframe?: boolean;
}

export interface LoomPresentationSlide {
  id: string;
  title: string;
  bodyHtml: string;
  styleAttr: string;
  classAttr: string;
  notes: string;
}

export type LoomPresentationLayoutId =
  | "cover"
  | "section"
  | "title-bullets"
  | "split-media"
  | "metrics"
  | "three-cards"
  | "blank";

export interface LoomPresentationLayoutOption {
  id: LoomPresentationLayoutId;
  name: string;
  nameEn: string;
  description: string;
}

export type LoomPresentationAspectRatioId = "16:9" | "4:3" | "16:10" | "1:1" | "3:4" | "9:16";

export interface LoomPresentationAspectRatioOption {
  id: LoomPresentationAspectRatioId;
  label: string;
  labelEn: string;
  width: number;
  height: number;
}

export interface LoomPresentationDeck {
  title: string;
  headMarkup: string;
  aspectRatio?: LoomPresentationAspectRatioId | undefined;
  slides: LoomPresentationSlide[];
}

export interface MountLoomPresentationEditorOptions {
  agentId: string;
  filePath: string;
  title: string;
  initialSlideHtml: string;
  slideSize?: { width: number; height: number };
  theme?: "light" | "dark";
  locale?: string;
  onSlideHtmlChange?: (slideHtml: string) => void;
  onSelectionChange?: (selection: LoomWebSelectionContext | null) => void;
  onSendSelectionToAi?: (selection: LoomWebSelectionContext) => void;
  onToolChange?: (tool: string) => void;
  onPickImage?: () => Promise<string | null>;
  onPanelLayoutChange?: (layout: { open: boolean; width: number }) => void;
}

export interface LoomPresentationEditorHandle {
  loadSlide: (slideHtml: string) => void;
  insertImage: (url: string) => void;
  insertBlock: (html: string) => void;
  setTool: (tool: string) => void;
  setSlideSize: (width: number, height: number) => void;
  setTheme: (theme: "light" | "dark") => void;
  setLocale: (locale: string) => void;
  setPanelOpen: (open: boolean) => void;
  getSelection: () => LoomWebSelectionContext | null;
  unmount: () => void;
}

export declare const DESIGNPOD_PRESENTATION_SAVED_EVENT: string;
export declare const DEFAULT_BLANK_SLIDE_BODY: string;
export declare const DEFAULT_NEW_PRESENTATION_HTML: string;
export declare const PRESENTATION_ASPECT_RATIOS: readonly LoomPresentationAspectRatioOption[];
export declare const PRESENTATION_LAYOUTS: readonly LoomPresentationLayoutOption[];
export declare function getPresentationAspectRatio(
  id?: string | null,
): LoomPresentationAspectRatioOption;
export declare function resizeSlideBodyHtml(
  bodyHtml: string,
  width: number,
  height: number,
): string;
export declare function buildLayoutSlideBody(
  layoutId: LoomPresentationLayoutId,
  aspectRatio?: LoomPresentationAspectRatioId,
): string;
export declare function isPresentationFilePath(filePath: string): boolean;
export declare function presentationDisplayName(filePath: string): string;
export declare function dispatchPresentationSaved(detail: LoomPresentationSavedDetail): void;
export declare function createSlideId(index: number): string;
export declare function createBlankSlide(
  index: number,
  bodyHtml?: string,
  notes?: string,
): LoomPresentationSlide;
export declare function parsePresentationDeck(
  rawHtml: string,
  fallbackTitle?: string,
): LoomPresentationDeck;
export interface BuildSingleSlideDocumentOptions {
  readonly mode?: "edit" | "present" | undefined;
}
export declare function buildSingleSlideDocument(
  deck: Pick<LoomPresentationDeck, "headMarkup" | "aspectRatio">,
  slide: LoomPresentationSlide,
  options?: BuildSingleSlideDocumentOptions,
): string;
export declare function buildPrintableDeckHtml(deck: LoomPresentationDeck): string;
export declare function extractSlideFromSingleDocument(
  slideDocHtml: string,
  previous: LoomPresentationSlide,
  index: number,
): LoomPresentationSlide;
export declare function serializePresentationDeck(deck: LoomPresentationDeck): string;
export declare function inlineDeckImagesForPrint(deck: LoomPresentationDeck): Promise<string>;
export declare function exportPresentationToPptxBase64(deck: LoomPresentationDeck): Promise<string>;
export declare function mountLoomPresentationEditor(
  container: HTMLElement,
  options: MountLoomPresentationEditorOptions,
): LoomPresentationEditorHandle;

export interface LoomTimelineManifestClip {
  id: string;
  kind: "image" | "video" | "audio";
  name: string;
  path: string;
  mimeType: string;
  start: number;
  sourceIn: number;
  duration: number;
  sourceDuration?: number;
  volume?: number;
  muted?: boolean;
  fit?: "contain" | "cover";
  track?: number;
  playbackRate?: number;
  loop?: boolean;
}

export interface LoomTimelineManifest {
  kind: "loom-timeline-manifest";
  version: 1;
  nodeId: string;
  title: string;
  width: number;
  height: number;
  clips: LoomTimelineManifestClip[];
  trackStates?: Array<{
    kind: "visual" | "audio";
    index: number;
    locked?: boolean;
    muted?: boolean;
    solo?: boolean;
  }>;
  autoAction?: "export" | "saveToCanvas";
  storyline?: VideoStorylineProject;
}

export interface LoomProjectMediaItem {
  path: string;
  name: string;
  kind: "image" | "video" | "audio";
  mimeType: string;
}

export interface LoomVideoExportedDetail {
  agentId: string;
  projectId: string;
  sourceVideoPath: string;
  sourceNodeId?: string;
  exportedPath: string;
  title: string;
  mimeType: string;
  width?: number;
  height?: number;
  createdAt: number;
}

export interface LoomVideoExportJobStatus {
  ok: boolean;
  jobId: string;
  status: "queued" | "running" | "complete" | "failed" | "cancelled";
  progress: number;
  exportedPath?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  duration?: number | undefined;
  size?: number | undefined;
  error?: string | undefined;
}

export declare const DESIGNPOD_VIDEO_EXPORTED_EVENT: string;
export declare function isVideoFilePath(filePath: string): boolean;
export declare function isTimelineManifestPath(filePath: string): boolean;
export declare function videoDisplayName(filePath: string, locale?: string | null): string;
export declare function videoProjectIdForPath(agentId: string, filePath: string): string;
export declare function timelineManifestPathForNode(nodeId: string): string;
export declare function videoProjectJsonPath(filePath: string): string;
export declare function dispatchVideoExportedToCanvas(detail: LoomVideoExportedDetail): void;

/* -------------------------------------------------------------------------- */
/* Workspace Orchestration & Project State Controllers                        */
/* -------------------------------------------------------------------------- */

export type LoomChatTagKind =
  | "agent"
  | "skill"
  | "mcp"
  | "quote"
  | "tab"
  | "thread"
  | "reasoning"
  | "canvas";
export declare function serializeLoomChatTagReference(
  kind: LoomChatTagKind,
  name: string,
  id: string,
): string;
export declare function formatReasoningChatTag(label: string, tagRefId: string): string;
export declare function parseReasoningTagFilePath(refId: string): string;
export declare function formatCanvasObjectReferenceText(
  reference: LoomCanvasObjectReference,
): string;

export interface LiveFocusPatch {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  projectId?: string | undefined;
  projectTitle?: string | undefined;
  activeView?: "canvas" | "file" | "none" | undefined;
  selectedNodeIds?: readonly string[] | undefined;
  activeFilePath?: string | undefined;
  activeFileKind?:
    | "document"
    | "reasoning"
    | "webpage"
    | "presentation"
    | "video"
    | "other"
    | undefined;
  activeSlideIndex?: number | undefined;
  activeSlideCount?: number | undefined;
  activeSlideTitle?: string | undefined;
  activeElementLabel?: string | undefined;
}

export interface LoomWorkspaceFileSyncPort {
  writeFile(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    text: string;
  }): Promise<unknown>;
  statFile(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
  }): Promise<LoomCanvasFileStatResult>;
  readTextFile(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
  }): Promise<LoomCanvasReadTextResult>;
}

export interface ExternalFileWatcherOptions {
  agentId: () => string;
  serverId?: (() => string | undefined) | undefined;
  filePath: () => string;
  isLocallyBusy: () => boolean;
  getLastSelfWriteAt: () => number;
  getCurrentContent: () => string;
  onExternalContent: (nextContent: string) => void;
  intervalMs?: number | undefined;
}

export declare function publishLoomLiveFocusWith(
  port: Pick<LoomWorkspaceFileSyncPort, "writeFile">,
  patch: LiveFocusPatch,
): void;
export declare function startExternalFileWatcherWith(
  port: Pick<LoomWorkspaceFileSyncPort, "statFile" | "readTextFile">,
  options: ExternalFileWatcherOptions,
): () => void;

export declare const DELIVERABLE_KIND_LABELS: Readonly<Record<LoomProjectDeliverableKind, string>>;
export declare const DECISION_SOURCE_LABELS: Readonly<Record<LoomProjectDecisionSource, string>>;

export interface BotProjectDashboardStats {
  readonly totalProjects: number;
  readonly activeRecentProjects: number;
  readonly totalOutputs: number;
  readonly outputBreakdown: LoomProjectDeliverableBreakdown;
  readonly totalDeliverables: number;
  readonly deliverableBreakdown: LoomProjectDeliverableBreakdown;
  readonly totalDecisions: number;
  readonly projectsWithDecisions: number;
  readonly recentConclusions: readonly {
    readonly projectId: string;
    readonly projectTitle: string;
    readonly conclusion: string;
    readonly source?: LoomProjectDecisionSource | undefined;
    readonly updatedAt: string;
  }[];
}

export declare function inferDeliverableKindFromRaw(raw: string): LoomProjectDeliverableKind;
export declare function aggregateBotProjectStats(
  projects: readonly LoomProjectSummary[],
  nowMs?: number,
): BotProjectDashboardStats;
export declare function formatBreakdownSummary(
  breakdown?: LoomProjectDeliverableBreakdown,
  maxParts?: number,
): string;
export declare function formatDeliverableBreakdownSummary(
  breakdown?: LoomProjectDeliverableBreakdown,
): string;

export interface ResolvedReasoningAiContext {
  title: string;
  filePath: string;
  tagRefId: string;
  markdown: string;
  pngFile: File | null;
  selectedOnly: boolean;
}

export interface ReasoningAiReadPort {
  readTextFile(input: {
    agentId: string;
    path: string;
    serverId?: string | undefined;
  }): Promise<LoomCanvasReadTextResult>;
  fetchFn?: typeof fetch | undefined;
}

export declare function resolveReasoningForAiWith(
  port: ReasoningAiReadPort,
  agentId: string,
  filePath: string,
  scope?: "all" | "selection",
  serverId?: string,
): Promise<ResolvedReasoningAiContext | null>;

export interface LoomSelectedCanvasNode {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
}

export type LoomFocusTarget =
  | {
      readonly kind: "project";
      readonly projectId: string;
      readonly projectTitle: string;
      readonly selectedNodes?: readonly LoomSelectedCanvasNode[];
    }
  | {
      readonly kind: "file";
      readonly projectId: string;
      readonly projectTitle: string;
      readonly fileName: string;
      readonly filePath: string;
    };

export interface LoomCanvasCardSummary {
  id: string;
  title: string;
  kindLabel: string;
}

export declare const DESIGNPOD_LOCAL_SERVER_ID: string;
export declare function readStoredOpenProjectIds(
  serverId: string,
  agentId: string,
  localServerId?: string,
): string[] | null;
export declare function writeStoredOpenProjectIds(
  serverId: string,
  agentId: string,
  ids: readonly string[],
): void;
export declare function readStoredActiveProjectId(serverId: string, agentId: string): string | null;
export declare function writeStoredActiveProjectId(
  serverId: string,
  agentId: string,
  projectId: string,
): void;
export declare function sanitizeOpenProjectIds(
  candidates: readonly string[] | null,
  projects: readonly LoomProjectSummary[],
  activeId: string,
  ensureActiveIfEmpty: boolean,
): string[];
export declare function basenameOfWorkspacePath(filePath: string): string;
export declare function resolveWorkspaceFileDisplayName(
  filePath: string,
  fallbackName?: string,
): string;
export declare function projectCanvasStateRelativePath(projectId: string): string;
export declare function parseCanvasCardsFromStateJson(
  projectId: string,
  rawJson: string,
): LoomCanvasCardSummary[];
export declare function parseCanvasSelectionEvent(event: Event): LoomSelectedCanvasNode[] | null;
export declare function parseOpenFocusTargetEvent(
  event: Event,
): { projectId: string; filePath: string } | null;
export declare function formatLoomFocusPrefix(target: LoomFocusTarget | null): string | null;

export interface PendingCanvasTextTask {
  binding: LoomTextGenerationBinding;
  baselineIds: ReadonlySet<string>;
  createdAt: number;
  sawWorking: boolean;
}

export interface PendingCanvasArtifactTask {
  binding: LoomArtifactGenerationBinding;
  lastMtimeMs: number;
  revision: number;
  createdAt?: number | undefined;
  sawWorking?: boolean | undefined;
}

export interface PendingPersonalAssetSaveDraft {
  draftId: string;
  agentId: string;
  name: string;
  filename: string;
  kind: LoomPersonalAssetKind;
  mime: string;
  size?: number | undefined;
  sourcePath?: string | undefined;
  nodeId?: string | undefined;
  text?: string | undefined;
  url?: string | undefined;
  previewUrl?: string | undefined;
  fetchedBase64?: string | undefined;
  resolve?: ((saved: boolean) => void) | undefined;
  reject?: ((error: Error) => void) | undefined;
}

export type NewWorkspaceArtifactKind =
  | "document"
  | "reasoning"
  | "webpage"
  | "presentation"
  | "clip";

export declare function readPersistedPendingTexts(
  agentId: string,
  projectId: string,
): PendingCanvasTextTask[];
export declare function writePersistedPendingTexts(
  agentId: string,
  projectId: string,
  tasks: readonly PendingCanvasTextTask[],
): void;
export declare function readPersistedPendingArtifacts(
  agentId: string,
  projectId: string,
): PendingCanvasArtifactTask[];
export declare function writePersistedPendingArtifacts(
  agentId: string,
  projectId: string,
  tasks: readonly PendingCanvasArtifactTask[],
): void;
export declare function reconcilePendingTextTasks<
  TMessage extends {
    id: string;
    author: string;
    body: string;
    kind?: string | undefined;
    streaming?: boolean;
  },
>(input: {
  tasks: PendingCanvasTextTask[];
  messages: readonly TMessage[];
  working: boolean;
  wasWorking: boolean;
  now?: number | undefined;
}): {
  resolved: LoomCanvasTextGenerationResult[];
  remaining: PendingCanvasTextTask[];
};
export declare function pollPendingArtifactTasks(input: {
  tasks: readonly PendingCanvasArtifactTask[];
  working: boolean;
  statFile: (path: string) => Promise<{ exists: boolean; mtimeMs: number } | null>;
  isAborted?: () => boolean;
}): Promise<{
  aborted: boolean;
  remaining: PendingCanvasArtifactTask[];
  progressUpdates: LoomCanvasArtifactGenerationResult[];
  settledResults: LoomCanvasArtifactGenerationResult[];
}>;
export declare function toHostLocale(appLocale: string): string;
export declare function isVisibleWorkspaceFile(filePath: string): boolean;
export declare function topRecentVisibleWorkspaceFiles(
  files: readonly LoomCanvasFileEntry[],
  limit?: number,
): LoomCanvasFileEntry[];
export declare function toCanvasFileKind(
  asset: LoomPersonalAsset,
): "image" | "video" | "audio" | "text" | "html" | "presentation" | "document" | "sketch";
export declare function arrayBufferToBase64Chunked(buffer: ArrayBuffer): string;
export declare function mergeDraftAssetPatch(
  current: LoomPersonalAsset,
  patch: LoomPersonalAssetPatchInput,
): LoomPersonalAsset;
export declare function buildInitialDraftPersonalAsset(
  draft: PendingPersonalAssetSaveDraft,
  existing?: LoomPersonalAsset | undefined,
  now?: number,
): LoomPersonalAsset;
export declare function createUniqueWorkspaceArtifactFile(input: {
  kind: NewWorkspaceArtifactKind;
  locale: string;
  listExistingPaths: () => Promise<readonly string[]>;
  writeTextFile: (path: string, content: string) => Promise<void>;
}): Promise<string>;

/* -------------------------------------------------------------------------- */
/* Workspace Detail Panels, Archive Drawer & Figma Import Modal Mounts        */
/* -------------------------------------------------------------------------- */

export interface LoomPanelMountHandle<TProps> {
  update: (nextProps: TProps) => void;
  unmount: () => void;
}

export interface LoomPanelToastAdapter {
  info?: (message: string) => void;
  success?: (message: string) => void;
  error?: (message: string) => void;
}

export declare function resolveSaveStatusLabel(
  state: "idle" | "saving" | "saved" | "error",
  labels?: {
    saving?: string | undefined;
    saved?: string | undefined;
    saveFailed?: string | undefined;
  },
  isEn?: boolean,
): string;

export type FigmaPluginSlug = "figma-context" | "figma" | "figma-console";

export interface LoomFigmaMcpServerLike {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly url: string;
  readonly enabled: boolean;
  readonly oauthStatus?: "none" | "connected" | "reconnect" | undefined;
  readonly healthStatus?: string | undefined;
}

export interface FigmaMcpOption {
  readonly slug: FigmaPluginSlug;
  readonly title: string;
  readonly badge: string;
  readonly description: string;
  readonly matchers: readonly string[];
}

export interface ParsedFigmaUrlInfo {
  valid: boolean;
  kindLabel: string;
  fileKey?: string | undefined;
  nodeId?: string | undefined;
  normalizedUrl: string;
}

export interface LoomFigmaImportModalHostProps {
  open: boolean;
  agentId?: string | undefined;
  mcpServers?: readonly LoomFigmaMcpServerLike[] | undefined;
  onClose: () => void;
  onListMcpServers?: (() => Promise<readonly LoomFigmaMcpServerLike[]>) | undefined;
  onImportFigmaFile: (input: {
    agentId: string;
    filename: string;
    base64: string;
    notes?: string | undefined;
  }) => Promise<LoomFigmaImportResult>;
  onStageFileResult: (input: {
    result: LoomFigmaImportResult;
    promptText: string;
    filename: string;
  }) => Promise<void> | void;
  onStageUrlPrompt: (promptText: string) => void;
  onOpenPluginSetup: (slug: FigmaPluginSlug) => void;
  onConnectMcpServer?: ((serverId: string) => Promise<void> | void) | undefined;
}

export declare const FIGMA_MCP_OPTIONS: readonly FigmaMcpOption[];
export declare function bytesToBase64(bytes: Uint8Array): string;
export declare function base64ToBytes(base64: string): Uint8Array;
export declare function parseFigmaUrlInfo(rawUrl: string): ParsedFigmaUrlInfo;
export declare function matchFigmaMcpServer(
  server: LoomFigmaMcpServerLike,
  option: FigmaMcpOption,
): boolean;
export declare function buildFigmaUrlPrompt(input: {
  rawUrl: string;
  urlInfo: ParsedFigmaUrlInfo;
  enabledServerNames: readonly string[];
  notes: string;
}): string;
export declare function mountLoomFigmaImportModal(
  container: HTMLElement,
  initialProps: LoomFigmaImportModalHostProps,
): LoomPanelMountHandle<LoomFigmaImportModalHostProps>;

export interface ParsedStoryboardShotView {
  index: number;
  id: string;
  description: string;
  shotSize: string;
  cameraMovement: string;
  durationSec: number;
  dialogue: string;
  lighting: string;
  sound: string;
}

export interface ParsedStoryboardAssetView {
  id: string;
  kind: "character" | "scene";
  name: string;
  description: string;
}

export interface ParsedStoryboardDetailView {
  aspectRatio: string;
  visualStyle: string;
  assets: ParsedStoryboardAssetView[];
  shots: ParsedStoryboardShotView[];
  totalSeconds: number;
}

export interface LoomStoryboardDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  projectId: string;
  filePath: string;
  fileName: string;
  initialRawContent: string;
  theme?: "light" | "dark" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  fileSyncPort: Pick<LoomWorkspaceFileSyncPort, "writeFile">;
  videoPort?: LoomVideoWorkspacePort | undefined;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onBackToCanvas?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onAttachSelection?: ((selection: LoomWebSelectionContext) => void) | undefined;
  onPreviewImage?:
    | ((image: { src: string; alt?: string | undefined; caption?: string | undefined }) => void)
    | undefined;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export declare function parseStoryboardDetailView(raw: string): ParsedStoryboardDetailView | null;
export declare function mountLoomStoryboardDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomStoryboardDetailWorkspaceProps,
): LoomPanelMountHandle<LoomStoryboardDetailWorkspaceProps>;

export interface LoomDocumentDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  filePath: string;
  fileName: string;
  initialMarkdown: string;
  isActive?: boolean | undefined;
  syncOrigin?: "self" | "external" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  fileSyncPort: LoomWorkspaceFileSyncPort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onAttachSelection?: ((selection: LoomWebSelectionContext) => void) | undefined;
  onPreviewImage?:
    | ((image: { src: string; alt?: string | undefined; caption?: string | undefined }) => void)
    | undefined;
  onSaved?: (() => void) | undefined;
  onRegisterFlushSave?: ((flush: (() => Promise<void>) | null) => void) | undefined;
  listWorkspaceDocs?: (() => Promise<Array<{ path: string; title: string }>>) | undefined;
  onCreateLinkedDoc?:
    | ((input: {
        title: string;
        markdown: string;
      }) => Promise<{ path: string; title: string } | null>)
    | undefined;
  onOpenLinkedDoc?: ((filePath: string) => Promise<void> | void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export declare function mountLoomDocumentDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomDocumentDetailWorkspaceProps,
): LoomPanelMountHandle<LoomDocumentDetailWorkspaceProps>;

export interface LoomReasoningWritePort extends LoomWorkspaceFileSyncPort {
  writeBase64File(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }): Promise<unknown>;
  startVideoExport?(input: {
    agentId: string;
    serverId?: string | undefined;
    project: unknown;
    outputPath: string;
    options: unknown;
    textOverlays?: Record<string, string> | undefined;
  }): Promise<{ ok: true; jobId: string }>;
  getVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
  }): Promise<LoomVideoExportJobStatus>;
  subscribeVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
    signal?: AbortSignal | undefined;
    onUpdate: (status: LoomVideoExportJobStatus) => void;
  }): Promise<LoomVideoExportJobStatus>;
  cancelVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
  }): Promise<{ ok: boolean }>;
}

export interface LoomReasoningDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  isActive?: boolean | undefined;
  filePath: string;
  initialRawContent: string;
  locale?: string | undefined;
  fileSyncPort: LoomReasoningWritePort;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onAttachSelection?: ((selection: LoomWebSelectionContext) => void) | undefined;
  onPreviewImage?:
    | ((image: { src: string; alt?: string | undefined; caption?: string | undefined }) => void)
    | undefined;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export declare function mountLoomReasoningDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomReasoningDetailWorkspaceProps,
): LoomPanelMountHandle<LoomReasoningDetailWorkspaceProps>;

export interface LoomWebDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  isActive?: boolean | undefined;
  filePath: string;
  fileName: string;
  initialHtml: string;
  theme?: "light" | "dark" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  fileSyncPort: LoomWorkspaceFileSyncPort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onAttachSelection?: ((selection: LoomWebSelectionContext) => void) | undefined;
  onFlushSaveReady?: ((flush: (() => Promise<void>) | null) => void) | undefined;
  onSendPagePrompt?: ((prompt: string) => Promise<void> | void) | undefined;
  isAgentRunning?: boolean | undefined;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export declare function formatWebSelectionChipLabel(selection: LoomWebSelectionContext): string;
export declare function formatWebSelectionPrompt(
  filePath: string,
  fileName: string,
  selection: LoomWebSelectionContext,
): string;
export declare function buildWebPageScopedPrompt(input: {
  filePath: string;
  fileName: string;
  userPrompt: string;
  selections?: readonly LoomWebSelectionContext[];
}): string;
export declare function mountLoomWebDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomWebDetailWorkspaceProps,
): LoomPanelMountHandle<LoomWebDetailWorkspaceProps>;

export interface LoomVideoWorkspacePort extends LoomWorkspaceFileSyncPort {
  listFiles(input: {
    agentId: string;
    serverId?: string | undefined;
  }): Promise<LoomCanvasFileListResult>;
  writeBase64File(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }): Promise<unknown>;
  startVideoExport?(input: {
    agentId: string;
    serverId?: string | undefined;
    project: unknown;
    outputPath: string;
    options: unknown;
    textOverlays?: Record<string, string> | undefined;
  }): Promise<{ ok: true; jobId: string }>;
  getVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
  }): Promise<LoomVideoExportJobStatus>;
  subscribeVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
    signal?: AbortSignal | undefined;
    onUpdate: (status: LoomVideoExportJobStatus) => void;
  }): Promise<LoomVideoExportJobStatus>;
  cancelVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
  }): Promise<{ ok: boolean }>;
}

export interface LoomVideoDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  projectId: string;
  filePath: string;
  fileName: string;
  theme?: "light" | "dark" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  videoPort: LoomVideoWorkspacePort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onBackToCanvas: () => void;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export declare function buildIncrementalVideoExportPath(
  sourcePath: string,
  filename: string,
  customStem?: string,
): string;
export declare function mountLoomVideoDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomVideoDetailWorkspaceProps,
): LoomPanelMountHandle<LoomVideoDetailWorkspaceProps>;

export interface LoomPresentationWorkspacePort extends LoomWorkspaceFileSyncPort {
  writeBase64File(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }): Promise<unknown>;
  exportHtmlPdf(input: { html: string; defaultName: string }): Promise<{ saved: boolean }>;
  saveBinaryFile(input: {
    defaultName: string;
    extension: string;
    filterName: string;
    base64: string;
  }): Promise<{ saved: boolean }>;
}

export interface LoomPresentationDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  isActive?: boolean | undefined;
  filePath: string;
  fileName: string;
  initialHtml: string;
  theme?: "light" | "dark" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  presentationPort: LoomPresentationWorkspacePort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onAttachSelection?: ((selection: LoomWebSelectionContext) => void) | undefined;
  onSlideScopeChange?:
    | ((scope: {
        slideIndex: number;
        totalSlides: number;
        slideTitle: string;
        outline: string;
        displayTitle: string;
      }) => void)
    | undefined;
  onPresentModeChange?: ((presentMode: boolean) => void) | undefined;
  onFlushSaveReady?: ((flush: (() => Promise<void>) | null) => void) | undefined;
  onSendPagePrompt?: ((prompt: string) => Promise<void> | void) | undefined;
  isAgentRunning?: boolean | undefined;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export declare function formatSlideSelectionPrompt(
  filePath: string,
  fileName: string,
  slideIndex: number,
  totalSlides: number,
  selection: { tag: string; label: string; text: string; html: string },
): string;
export declare function buildPresentationScopedPrompt(input: {
  filePath: string;
  fileName: string;
  slideIndex: number;
  totalSlides: number;
  slideTitle?: string;
  outline?: string;
  userPrompt: string;
  selections?: readonly LoomWebSelectionContext[];
}): string;
export declare function mountLoomPresentationDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomPresentationDetailWorkspaceProps,
): LoomPanelMountHandle<LoomPresentationDetailWorkspaceProps>;
