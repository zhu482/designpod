"use client";

import {
  Button,
  RichInlineImageChip,
  RichInlinePillChip,
  RichInlineSurface,
} from "@designpod/canvas-components";
import type {
  ArtifactDescriptor,
  ArtifactPageOptions,
  ArtifactPresentationOptions,
  ArtifactTextOptions,
  CanvasResultSnapshot,
} from "@designpod/canvas-contracts";
import {
  canvasArtifactProjection,
  dispatchLoomToast,
  humanizeErrorMessage,
  PROJECT_LAYOUT,
  projectLayoutPath,
} from "@designpod/canvas-contracts";
import type { Node, NodeProps } from "@xyflow/react";
import { Handle, NodeResizer, Position } from "@xyflow/react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Copy,
  FilePenLine,
  FileText,
  Globe,
  History,
  ImagePlus,
  Link2,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointer2,
  Palette,
  Pencil,
  Pointer,
  Presentation,
  RefreshCw,
  Smartphone,
  Sparkles,
  Tablet,
  Undo2,
} from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { bn } from "../locales/basic-node";
import { cr } from "../locales/canvas-remainder";
import { submitAgentTask } from "../platform/agent-bridge";
import { getCanvasHostContext, projectFetch, projectFileUrl } from "../platform/api-base";
import { openArtifact, openTextDocument } from "../platform/artifact-bridge";
import { useCanvasFlush, useCanvasInteractionStatus } from "../platform/canvas-compat";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "../platform/canvas-event-bus";
import { useCanvasLocale } from "../platform/canvas-locale";
import { canvasObjectReference, stageCanvasObject } from "../platform/object-bridge";
import { useCanvasUiHost } from "../platform/ui-host";
import type { IconName } from "../ui/Icon";
import { Icon } from "../ui/Icon";
import {
  BROWSER_CARD_DEFAULT_HEIGHT,
  BROWSER_CARD_DEFAULT_WIDTH,
  BrowserCanvasNode,
} from "./BrowserCanvasNode";
import { CanvasCardComposer } from "./CanvasCardComposer";
import { CanvasCardMoreMenu } from "./CanvasCardMoreMenu";
import { CanvasEditableTitle, handleCanvasCardKeyDown } from "./CanvasCardPrimitives";
import { useIsCanvasComposerOwner } from "./CanvasComposerChrome";
import { CanvasFailedState } from "./CanvasFailedState";
import { CanvasGeneratingWave } from "./CanvasGeneratingWave";
import { CanvasNodeActions } from "./CanvasNodeActions";
import { CanvasNodeSourceHandle } from "./CanvasNodeSourceHandle";
import { CanvasEmptyCardSurface, CanvasNodeStarter, CanvasTicketFooter } from "./CanvasNodeStarter";
import { CanvasOutputFrame, CanvasOutputNode, CanvasOutputStatus } from "./CanvasOutputNode";
import { CanvasNodeRenderBoundary, useCanvasRenderDetail } from "./CanvasRenderPolicy";
import { CanvasSaveAssetButton } from "./CanvasSaveAssetButton";
import { CanvasTextToolbar } from "./CanvasTextToolbar";
import textToolbarStyles from "./CanvasTextToolbar.module.css";
import type { CanvasWorkflowStepBadgeInfo } from "./CanvasWorkflowStepBadge";
import { CanvasWorkflowStepBadge } from "./CanvasWorkflowStepBadge";
import { ClipCanvasNode } from "./ClipCanvasNode";
import { CompositionSafeInput, CompositionSafeTextarea } from "./CompositionSafeField";
import { useCanvasCascade, useRegisterCascadeRunner } from "./canvas-cascade-refresh";
import { CANVAS_INPUT_SELECTOR, releaseCanvasInputFocus } from "./canvas-interaction";
import type { CanvasLinkedAttachment } from "./canvas-linked-attachments";
import {
  linkedAttachmentsFingerprint,
  mergeCanvasAttachments,
  reorderAttachmentPaths,
} from "./canvas-linked-attachments";
import { excludedCanvasDownstreamKinds } from "./canvas-node-catalog";
import type { CanvasClipTimeline } from "./clip-timeline";
import type { CanvasChartData, CanvasTableData } from "./DataMediaCanvasNodes";
import { AudioCanvasNode, ChartCanvasNode, TableCanvasNode } from "./DataMediaCanvasNodes";
import type { DesignSystemCardSnapshot } from "./DesignSystemCanvasNode";
import { DesignSystemCanvasNode } from "./DesignSystemCanvasNode";
import type { CanvasFigmaSource } from "./figma-canvas-card";
import {
  buildFigmaCardLocalAttachments,
  buildFigmaSourceFromResult,
  buildFigmaSyncUrl,
  computeFigmaCardSize,
  resolveNodeFigmaSource,
} from "./figma-canvas-card";
import type { ImageConnectedNodeKind, ImageConnectedNodeOrigin } from "./ImageAssetNode";
import type { CanvasReferenceResource } from "./ImageReferenceResourcePicker";
import { canvasTextDocumentPath } from "./model/canvas-text-files";
import { PageGenerationOptionControls } from "./PageGenerationOptionControls";
import {
  ProgressiveWebpagePreview,
  useCardPolishingStatus,
  useProgressiveHtmlStream,
} from "./ProgressiveWebpagePreview";
import {
  createPresentationGenerationTask,
  normalizeCanvasPresentationGenerationIntent,
  presentationOutputPath,
} from "./presentation-generation-launch";
import { progressiveHtmlStreamStore } from "./progressive-html-morph";
import { ResultCard } from "./ResultCard";
import type { StoryboardEntryMode } from "./StoryboardCanvasNode";
import {
  StoryboardCanvasBody,
  StoryboardEntryBody,
  StoryboardGenerationComposer,
} from "./StoryboardCanvasNode";
import {
  storyboardReferenceContext,
  storyboardReferenceImage,
  storyboardReferenceImageLabels,
  storyboardShotReferences,
} from "./storyboard-assets";
import type { StoryboardGenerationType, StoryboardPlan } from "./storyboard-card";
import {
  buildStoryboardGenerationPrompt,
  buildStoryboardShotPrompt,
  createDefaultStoryboardPlan,
} from "./storyboard-card";
import { selectedStoryboardShotImage } from "./storyboard-shot-images";
import { TextGenerationOptionControls } from "./TextGenerationOptionControls";
import type { InlineCanvasAttachmentItem } from "./useInlineCanvasTokens";
import { useInlineAttachmentEditor } from "./useInlineCanvasTokens";
import { VideoCanvasNode } from "./VideoCanvasNode";
import type { VideoCameraMove } from "./video-camera-move";
import { resolveVideoFrameSize } from "./video-frame-size";
import { HTML_PAGE_CARD_SIZE } from "./visual-node-size";
import { WebpageDirectEditor } from "./WebpageDirectEditor";
import type {
  WebpageElementAnchor,
  WebpageInteractionMode,
  WebpageViewportPreset,
} from "./webpage-dom-editor";
import {
  applyImageReplace,
  computeWebpageCardHeight,
  formatElementChipLabel,
  HtmlHistoryStack,
  imageSrcToUploadFile,
  matchClosestImageRatio,
  replaceHtmlImageBySelectorOrSrc,
  serializeDocumentHtml,
  WEBPAGE_FOLD_HEIGHTS,
  WEBPAGE_LONG_PAGE_THRESHOLD,
  WEBPAGE_VIEWPORT_WIDTHS,
} from "./webpage-dom-editor";
import {
  createWebpageGenerationTask,
  normalizeCanvasWebpageGenerationIntent,
} from "./webpage-generation-launch";

export type CanvasBasicNodeKind =
  | "text"
  | "sketch"
  | "page"
  | "image"
  | "artifact"
  | "storyboard"
  | "video"
  | "clip"
  | "browser"
  | "design-system"
  | "table"
  | "chart"
  | "audio";

export const TEXT_CARD_DEFAULT_WIDTH = 460;
export const TEXT_CARD_DEFAULT_HEIGHT = 340;
export const STORYBOARD_CARD_DEFAULT_WIDTH = TEXT_CARD_DEFAULT_WIDTH;
export const STORYBOARD_CARD_DEFAULT_HEIGHT = 296;
// Compact storyboard board/list editor defaults to a readable 3-column cinema card grid (980px).
export const STORYBOARD_EDITOR_DEFAULT_WIDTH = 980;
export const STORYBOARD_EDITOR_MIN_WIDTH = 760;
export const STORYBOARD_EDITOR_MIN_HEIGHT = 320;
export const STORYBOARD_EDITOR_MAX_HEIGHT = 760;
const STORYBOARD_EDITOR_CHROME_HEIGHT = 128;

export function storyboardEditorHeight(shotCount: number): number {
  const rows = Math.max(1, Math.ceil(Math.max(1, Math.floor(shotCount)) / 3));
  const contentHeight = STORYBOARD_EDITOR_CHROME_HEIGHT + Math.min(rows, 2) * 332;
  return Math.max(STORYBOARD_EDITOR_MIN_HEIGHT, contentHeight);
}

export const STORYBOARD_SOURCE_EXAMPLE = bn().sampleScript;

export type CanvasVideoResult = {
  id: string;
  path: string;
  createdAt: number;
  model: string;
  aspect: string;
  length: number;
  resolution: string;
};

export type CanvasBasicNode = {
  id: string;
  kind: CanvasBasicNodeKind;
  x: number;
  y: number;
  width?: number;
  height?: number;
  title: string;
  text?: string;
  /** Built-in live browser node URL/title/mode persistence. */
  browserUrl?: string;
  browserTitle?: string;
  browserMode?: "desktop" | "mobile";
  /** Bound Loom Design System Asset ID & lightweight visual snapshot. */
  designSystemId?: string;
  designSystemSnapshot?: DesignSystemCardSnapshot;
  /** Authoritative Figma source metadata persisted for one-click re-sync and AI context. */
  figmaSource?: CanvasFigmaSource;
  /** Once entered, a text card remains in its inline editor across selection changes and reloads. */
  textEntryMode?: "edit";
  textInstruction?: string;
  textOptions?: ArtifactTextOptions;
  videoModel?: string;
  videoMode?: "t2v" | "i2v" | "firstlast" | "omni";
  /** Explicit storyboard frame slots must not be replaced by generic upstream references. */
  storyboardVideoSource?: { storyboardId: string; shotId: string };
  storyboardVideoFrames?: CanvasLinkedAttachment[];
  /** Frame images picked or uploaded directly on this card; merged after linked image attachments. */
  videoReferenceFrames?: CanvasLinkedAttachment[];
  /** Optional external video or audio URLs used in omni reference mode. */
  videoReferenceMedia?: Array<{ id: string; kind: "video" | "audio"; url: string; label?: string }>;
  /** Swap order between slot 0 and slot 1 in first/last frame mode. */
  videoFramesSwapped?: boolean;
  /** Provider-compatible public URL used as the first frame for i2v. */
  videoFirstFrameUrl?: string;
  /** Provider-compatible public URL used as the last frame for first/last-frame video. */
  videoLastFrameUrl?: string;
  videoCameraMove?: VideoCameraMove;
  videoAspect?: string;
  videoLength?: number;
  videoSubmitRequestId?: string;
  videoResolution?: string;
  videoTask?: {
    backendOwned?: boolean;
    id: string;
    status: "running" | "done" | "failed";
    path?: string;
    error?: string;
    progress?: string[];
    model?: string;
    aspect?: string;
    length?: number;
    resolution?: string;
    createdAt?: number;
  };
  videoResults?: CanvasVideoResult[];
  activeVideoResultId?: string;
  clipTimeline?: CanvasClipTimeline;
  /** Rendered composition identity; stale output must not flow downstream. */
  clipExportKey?: string;
  /** Desired format while this is still a creation brief. */
  artifactFormat?: "html" | "presentation";
  viewportPreset?: WebpageViewportPreset;
  contentCollapsed?: boolean;
  /** Linked image-generation cards that auto-backfill specific webpage image slots on completion. */
  webpageImageBindings?: Array<{
    imageNodeId: string;
    selector: string;
    originalSrc?: string;
    appliedImagePath?: string;
  }>;
  presentationOptions?: ArtifactPresentationOptions & {
    length: NonNullable<ArtifactPresentationOptions["length"]>;
    template: string;
  };
  webpageOptions?: ArtifactPageOptions;
  /** Existing project file represented by this canvas node. */
  projectFilePath?: string;
  /** Only a newly inserted blank card may create its backing file on first open. */
  sketchPending?: boolean;
  resultHistory?: CanvasResultSnapshot[];
  activeVersionId?: string;
  sourceMime?: string;
  tableData?: CanvasTableData;
  chartData?: CanvasChartData;
  /** A durable reference to a project or live artifact; its editor remains in the host workspace. */
  artifact?: ArtifactDescriptor;
  /** Project-backed inputs derived from incoming canvas edges. */
  linkedAttachments?: CanvasLinkedAttachment[];
  /** Ephemeral local references attached via composer `+` (never spawns canvas cards or edges). */
  localAttachments?: CanvasLinkedAttachment[];
  /** Canvas layout zone tag persisted for Moodboard vs. Creation separation. */
  chatSyncZone?: "creation" | "moodboard";
  /** User-defined ordering of linked input paths (persisted via drag-reorder). */
  linkedAttachmentOrder?: string[];
  /** Process-artifact role metadata populated by the dynamic provenance planner. */
  processRole?: "insight" | "moodboard" | "design-spec" | "blueprint";
  processForCardId?: string;
  /** Roles explicitly removed/dismissed by the user so AI will not resurrect them on regenerate. */
  dismissedProcessRoles?: Array<"insight" | "moodboard" | "design-spec" | "blueprint">;
  /** Deterministic fingerprint of linked inputs when this card last generated. */
  lastGeneratedInputsHash?: string;
  /** Canvas-native shot order and generation intent. Media remains in image/video nodes. */
  storyboard?: StoryboardPlan;
  /** Empty storyboard cards choose generation or direct editing before materializing shots. */
  storyboardEntryMode?: StoryboardEntryMode;
  /** User-authored context layered on top of connected text when generating shots. */
  storyboardPrompt?: string;
  storyboardRequirements?: import("@designpod/canvas-contracts").ReportStoryboardRequirements;
  /** First delivery only; manual movement is never continuously constrained. */
  storyboardInitialLayoutPending?: boolean;
  /** One-time marker after Plan A (Text → Assets → Storyboard) alignment has been applied. */
  storyboardFlowAligned?: boolean;
  /** Planner profile selected in the storyboard generation composer. */
  storyboardGenerationType?: StoryboardGenerationType;
  source?: {
    workflowRunId: string;
    stepRunId: string;
    nodeId: string;
    agentStepRunId?: string;
    resultId?: string;
    itemIds?: string[];
  };
  generation?: {
    requestId: string;
    baseStoryboard?: string;
    baseText?: string;
    candidateText?: string;
    runId?: string;
    appliedRequestId?: string;
    status: "running" | "awaiting_confirmation" | "succeeded" | "failed" | "canceled";
    previewPath?: string;
    totalSlides?: number;
    detail?: string;
    error?: string;
  };
};

export type BasicCanvasNodeData = {
  storyboardLibrary?: import("./storyboard-assets").StoryboardAssetLibrary;
  onSelect?: (id: string) => void;
  onFocus?: (id: string) => void;
  node: CanvasBasicNode;
  generationProgress?: import("../platform/agent-bridge").CanvasArtifactGenerationResult;
  onPatch: (id: string, patch: Partial<CanvasBasicNode>) => void;
  /** Spawn a derived card to the right with a provenance wire for follow-up revisions on populated cards. */
  onSpawnDerivedNode?: (sourceId: string, patch: Partial<CanvasBasicNode>) => string | undefined;
  onRemoveReference?: (targetId: string, sourceId: string) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  onPickImage: (id: string, file: File) => void;
  onUploadReference?: (file: File) => Promise<{ path: string; src?: string }>;
  canvasMediaResources?: CanvasReferenceResource[];
  onAddConnectedNode: (
    sourceId: string,
    kind: ImageConnectedNodeKind,
    origin: ImageConnectedNodeOrigin,
  ) => string | void;
  onAddUpstreamTextNode?: (targetId: string, origin: ImageConnectedNodeOrigin) => void;
  onSendStoryboardToTimeline?: (nodeId: string) => void;
  workflowStepBadge?: CanvasWorkflowStepBadgeInfo;
};

function NodeGlyph({ kind }: { kind: CanvasBasicNodeKind }) {
  const names: Record<CanvasBasicNodeKind, IconName> = {
    text: "text",
    sketch: "edit",
    page: "code",
    image: "image",
    artifact: "layers",
    storyboard: "storyboard",
    video: "video",
    clip: "storyboard",
    browser: "browser",
    "design-system": "layers",
    table: "layers",
    chart: "eye",
    audio: "play",
  };
  return <Icon name={names[kind]} size={18} />;
}

export function CanvasNodeLabel({
  kind,
  title,
  actions,
}: {
  kind: CanvasBasicNodeKind;
  title: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="basic-canvas-label node-drag-surface">
      <span className="basic-node-kind-icon">
        <NodeGlyph kind={kind} />
      </span>
      {title}
      {actions}
    </div>
  );
}

export function TextDocumentIcon({ size = 20 }: { size?: number }) {
  return <Icon name="file" size={size} />;
}

function resolveFriendlyTextTitle(
  title: string | undefined,
  text: string | undefined,
  fallback: string,
): string {
  const stripMdDecorations = (raw: string): string =>
    raw
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s+/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/^\*+|\*+$/g, "")
      .trim();

  const cleaned = stripMdDecorations(title || "");
  const isInternalId = /^(?:canvas-)?basic-text-[a-z0-9-]+$/i.test(cleaned);
  if (cleaned && !isInternalId) return cleaned;
  const firstLine = (text || "")
    .split(/\r?\n/)
    .map((line) => stripMdDecorations(line))
    .find(Boolean);
  if (firstLine) return firstLine.length > 20 ? `${firstLine.slice(0, 20)}…` : firstLine;
  return fallback;
}

function countTextChars(text: string | undefined): number {
  if (!text) return 0;
  return text.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/[#*_`~>\-\s]+/g, "").length;
}

function isBasicNodeUpstreamUpdated(node: CanvasBasicNode, hasOutput: boolean): boolean {
  if (!hasOutput || !node.lastGeneratedInputsHash) return false;
  const linked = node.linkedAttachments || [];
  if (linked.length === 0) return false;
  return linkedAttachmentsFingerprint(linked) !== node.lastGeneratedInputsHash;
}

async function loadLinkedAttachmentFile(attachment: CanvasLinkedAttachment): Promise<File> {
  if (attachment.validationError) throw new Error(attachment.validationError);
  const ensureTextFileName = (rawName: string, mimeType: string) => {
    const trimmed = rawName.trim() || "document";
    if (/\.[a-z0-9]{1,8}$/i.test(trimmed)) return trimmed;
    if (mimeType === "text/markdown" || mimeType === "text/plain" || !mimeType) {
      return `${trimmed}.md`;
    }
    return trimmed;
  };
  if (attachment.content !== undefined) {
    const mimeType = attachment.mimeType || "text/markdown";
    return new File([attachment.content], ensureTextFileName(attachment.name, mimeType), {
      type: mimeType,
    });
  }
  const response = await fetch(projectFileUrl(attachment.path), { credentials: "include" });
  if (!response.ok)
    throw new Error(bn().prompts.linkedAttachmentHttp(attachment.name, response.status));
  const blob = await response.blob();
  const mimeType = attachment.mimeType || blob.type || "text/markdown";
  return new File([blob], ensureTextFileName(attachment.name, mimeType), {
    type: mimeType,
  });
}

function safeProjectFileUrl(relativePath: string | undefined): string {
  if (!relativePath?.trim()) return "";
  try {
    return projectFileUrl(relativePath);
  } catch {
    return "";
  }
}

type PdfPageDim = { page: number; width: number; height: number };
type PdfDocInfo = { pageCount: number; pages: PdfPageDim[] };

const MAX_PDF_BLOB_CACHE = 24;
const pdfBlobUrlCache = new Map<string, string>();
const pdfInFlightFetches = new Map<string, Promise<string>>();
const pdfInfoCache = new Map<string, PdfDocInfo>();
const pdfInfoInFlight = new Map<string, Promise<PdfDocInfo | null>>();

function appendUrlQuery(url: string, query: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}${query}`;
}

async function loadCachedPdfInfo(sourceUrl: string): Promise<PdfDocInfo | null> {
  const existing = pdfInfoCache.get(sourceUrl);
  if (existing) {
    pdfInfoCache.delete(sourceUrl);
    pdfInfoCache.set(sourceUrl, existing);
    return existing;
  }
  const pending = pdfInfoInFlight.get(sourceUrl);
  if (pending) return pending;

  const task = (async (): Promise<PdfDocInfo | null> => {
    try {
      const res = await fetch(appendUrlQuery(sourceUrl, "pdf=info"), { credentials: "include" });
      if (!res.ok) return null;
      const payload = (await res.json()) as { pageCount?: number; pages?: PdfPageDim[] };
      if (
        !payload ||
        !Number.isFinite(payload.pageCount) ||
        !Array.isArray(payload.pages) ||
        payload.pages.length === 0
      ) {
        return null;
      }
      const info: PdfDocInfo = {
        pageCount: Number(payload.pageCount),
        pages: payload.pages,
      };
      if (pdfInfoCache.size >= MAX_PDF_BLOB_CACHE) {
        const oldest = pdfInfoCache.keys().next();
        if (!oldest.done) pdfInfoCache.delete(oldest.value);
      }
      pdfInfoCache.set(sourceUrl, info);
      return info;
    } catch {
      return null;
    }
  })();

  pdfInfoInFlight.set(sourceUrl, task);
  try {
    return await task;
  } finally {
    if (pdfInfoInFlight.get(sourceUrl) === task) {
      pdfInfoInFlight.delete(sourceUrl);
    }
  }
}

async function loadCachedPdfBlobUrl(sourceUrl: string): Promise<string> {
  const existing = pdfBlobUrlCache.get(sourceUrl);
  if (existing) {
    // Refresh LRU order
    pdfBlobUrlCache.delete(sourceUrl);
    pdfBlobUrlCache.set(sourceUrl, existing);
    return existing;
  }
  const pending = pdfInFlightFetches.get(sourceUrl);
  if (pending) return pending;

  const task = (async () => {
    const res = await fetch(sourceUrl, { credentials: "include" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = await res.arrayBuffer();
    const createdUrl = URL.createObjectURL(new Blob([buffer], { type: "application/pdf" }));
    if (pdfBlobUrlCache.size >= MAX_PDF_BLOB_CACHE) {
      const oldest = pdfBlobUrlCache.keys().next();
      if (!oldest.done) {
        const oldUrl = pdfBlobUrlCache.get(oldest.value);
        pdfBlobUrlCache.delete(oldest.value);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
      }
    }
    pdfBlobUrlCache.set(sourceUrl, createdUrl);
    return createdUrl;
  })();

  pdfInFlightFetches.set(sourceUrl, task);
  try {
    return await task;
  } finally {
    if (pdfInFlightFetches.get(sourceUrl) === task) {
      pdfInFlightFetches.delete(sourceUrl);
    }
  }
}

function CanvasPdfCardSurface({
  filePath,
  title,
  selected,
  onPageCount,
}: {
  filePath: string;
  title: string;
  selected?: boolean;
  onPageCount?: (count: number) => void;
}) {
  const { nearby } = useCanvasRenderDetail();
  const isZh = useCanvasLocale() === "zh-CN";
  const sourceUrl = React.useMemo(() => safeProjectFileUrl(filePath), [filePath]);
  const [pdfInfo, setPdfInfo] = React.useState<PdfDocInfo | null>(() =>
    sourceUrl ? (pdfInfoCache.get(sourceUrl) ?? null) : null,
  );
  const [mode, setMode] = React.useState<"loading" | "raster" | "iframe" | "error">(() =>
    sourceUrl && pdfInfoCache.has(sourceUrl) ? "raster" : "loading",
  );
  const [blobUrl, setBlobUrl] = React.useState<string | null>(() =>
    sourceUrl ? (pdfBlobUrlCache.get(sourceUrl) ?? null) : null,
  );
  const [wheelActive, setWheelActive] = React.useState(false);
  const wheelTimerRef = React.useRef<number | null>(null);
  const onPageCountRef = React.useRef(onPageCount);
  onPageCountRef.current = onPageCount;

  React.useEffect(() => {
    if (pdfInfo?.pageCount) {
      onPageCountRef.current?.(pdfInfo.pageCount);
    }
  }, [pdfInfo?.pageCount]);

  React.useEffect(() => {
    if (!selected) {
      setWheelActive(false);
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
      }
    }
  }, [selected]);

  React.useEffect(
    () => () => {
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
      }
    },
    [],
  );

  React.useEffect(() => {
    if (!nearby) return;
    if (!sourceUrl) {
      setPdfInfo(null);
      setBlobUrl(null);
      setMode("error");
      return;
    }
    const cachedInfo = pdfInfoCache.get(sourceUrl);
    if (cachedInfo) {
      setPdfInfo(cachedInfo);
      setMode("raster");
      return;
    }
    let cancelled = false;
    setMode("loading");
    void loadCachedPdfInfo(sourceUrl).then(async (info) => {
      if (cancelled) return;
      if (info) {
        setPdfInfo(info);
        setMode("raster");
        return;
      }
      // Fallback to Chromium blob iframe when server PDF rasterization is unavailable.
      const cachedBlob = pdfBlobUrlCache.get(sourceUrl);
      if (cachedBlob) {
        setBlobUrl(cachedBlob);
        setMode("iframe");
        return;
      }
      try {
        const url = await loadCachedPdfBlobUrl(sourceUrl);
        if (!cancelled) {
          setBlobUrl(url);
          setMode("iframe");
        }
      } catch {
        if (!cancelled) setMode("error");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [nearby, sourceUrl]);

  const handleIframeWheelCapture = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!selected || mode !== "iframe") return;
    event.stopPropagation();
    if (!wheelActive) setWheelActive(true);
    if (wheelTimerRef.current !== null) {
      window.clearTimeout(wheelTimerRef.current);
    }
    wheelTimerRef.current = window.setTimeout(() => {
      wheelTimerRef.current = null;
      setWheelActive(false);
    }, 750);
  };

  if (nearby && mode === "raster" && pdfInfo && sourceUrl) {
    return (
      <div
        className={`basic-pdf-pages-scroll${selected ? " nowheel" : ""}`}
        onWheel={(event) => {
          if (selected) event.stopPropagation();
        }}
        style={{
          width: "100%",
          height: "100%",
          minHeight: 160,
          overflowY: "auto",
          overflowX: "hidden",
          background: "#ffffff",
        }}
      >
        <div
          style={{ display: "flex", flexDirection: "column", width: "100%", background: "#ffffff" }}
        >
          {pdfInfo.pages.map((p, idx) => (
            <div
              key={p.page}
              style={{
                width: "100%",
                aspectRatio: `${Math.max(1, p.width)} / ${Math.max(1, p.height)}`,
                background: "#ffffff",
                borderTop: idx > 0 ? "1px solid rgba(20, 21, 24, 0.06)" : undefined,
                overflow: "hidden",
                flexShrink: 0,
              }}
            >
              <img
                src={appendUrlQuery(sourceUrl, `pdf=page&page=${p.page}&width=900`)}
                alt={isZh ? `${title} - 第 ${p.page} 页` : `${title} - Page ${p.page}`}
                loading={idx < 2 ? "eager" : "lazy"}
                decoding="async"
                draggable={false}
                style={{ width: "100%", height: "auto", display: "block", background: "#ffffff" }}
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className={selected && mode === "iframe" ? "nowheel" : undefined}
      onWheel={handleIframeWheelCapture}
      onPointerLeave={() => {
        if (wheelActive) setWheelActive(false);
        if (wheelTimerRef.current !== null) {
          window.clearTimeout(wheelTimerRef.current);
          wheelTimerRef.current = null;
        }
      }}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        minHeight: 160,
        overflow: "hidden",
        background: "#ffffff",
      }}
    >
      {nearby && mode === "iframe" && blobUrl ? (
        <iframe
          title={title}
          src={`${blobUrl}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
          style={{
            position: "relative",
            left: "-12px",
            width: "calc(100% + 30px)",
            height: "100%",
            minHeight: 160,
            border: "none",
            pointerEvents: selected && wheelActive ? "auto" : "none",
            display: "block",
            background: "#ffffff",
          }}
        />
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            width: "100%",
            height: "100%",
            minHeight: 160,
            padding: 20,
            textAlign: "center",
            color: "#475569",
            background: "#ffffff",
          }}
        >
          <Icon name="file" size={24} />
          <span
            style={{ fontSize: 13, fontWeight: 600, color: "#0f172a", wordBreak: "break-word" }}
          >
            {title}
          </span>
          <span style={{ fontSize: 11.5, color: "#64748b" }}>
            {nearby && mode === "loading"
              ? isZh
                ? "PDF 预览加载中…"
                : "Loading PDF preview…"
              : isZh
                ? "PDF 文档"
                : "PDF Document"}
          </span>
        </div>
      )}
    </div>
  );
}

function TextArtifactNode({
  data,
  selected,
}: Pick<NodeProps<Node<BasicCanvasNodeData>>, "data" | "selected">) {
  const item = data.node;
  const isZh = useCanvasLocale() === "zh-CN";
  const textUiHost = useCanvasUiHost();
  const selectText = () => data.onSelect?.(item.id);
  const isComposerOwner = useIsCanvasComposerOwner(item.id);
  const isSoleSelected = Boolean(selected && isComposerOwner);
  const [editingInline, setEditingInline] = React.useState(false);
  const [editorFocused, setEditorFocused] = React.useState(false);
  React.useEffect(() => {
    if (!isSoleSelected) {
      setEditingInline(false);
      setEditorFocused(false);
    }
  }, [isSoleSelected]);
  const [toolbarContainer, setToolbarContainer] = React.useState<HTMLElement | null>(null);
  const [composerExpanded, setComposerExpanded] = React.useState(false);
  const [draggingAttachmentPath, setDraggingAttachmentPath] = React.useState<string | null>(null);
  const [dropAttachmentPath, setDropAttachmentPath] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const submissionRef = React.useRef(false);
  const lastInstructionRef = React.useRef("");
  const running = submitting || item.generation?.status === "running";
  const linkedAttachments = React.useMemo(
    () =>
      mergeCanvasAttachments(
        item.linkedAttachments,
        item.localAttachments,
        item.linkedAttachmentOrder,
      ),
    [item.linkedAttachmentOrder, item.linkedAttachments, item.localAttachments],
  );
  const prompt = item.textInstruction || "";
  const hasInstruction = Boolean(prompt.trim() || item.textOptions?.templatePrompt?.trim());
  const canRetryText = hasInstruction || Boolean(lastInstructionRef.current);

  const textAttachmentByTokenId = React.useMemo(() => {
    const map = new Map<string, CanvasLinkedAttachment>();
    for (const attachment of linkedAttachments) {
      map.set(`att:${attachment.sourceNodeId ? "link" : "local"}:${attachment.path}`, attachment);
    }
    return map;
  }, [linkedAttachments]);

  const textInlineItems = React.useMemo<InlineCanvasAttachmentItem[]>(
    () =>
      linkedAttachments.map((attachment) => ({
        id: `att:${attachment.sourceNodeId ? "link" : "local"}:${attachment.path}`,
        kind: attachment.mimeType.startsWith("image/") ? "image" : "pill",
        locked: Boolean(attachment.sourceNodeId),
      })),
    [linkedAttachments],
  );

  const handleTextInstructionChange = React.useCallback(
    (nextPlain: string) => {
      data.onPatch(item.id, { textInstruction: nextPlain });
    },
    [data, item.id],
  );

  const handleRemoveTextInlineItem = React.useCallback(
    (tokenId: string) => {
      const target = textAttachmentByTokenId.get(tokenId);
      if (!target || target.sourceNodeId) return;
      data.onPatch(item.id, {
        localAttachments: (item.localAttachments ?? []).filter(
          (entry) => entry.path !== target.path,
        ),
      });
    },
    [data, item.id, item.localAttachments, textAttachmentByTokenId],
  );

  const textInlineEditor = useInlineAttachmentEditor({
    ownerKey: item.id,
    externalText: prompt,
    items: textInlineItems,
    onTextChange: handleTextInstructionChange,
    onRemoveItem: handleRemoveTextInlineItem,
    indexPrefix: isZh ? "图" : "Image",
    commitDebounceMs: 160,
  });

  const textInlineImageOrder = React.useMemo(() => {
    const order = new Map<string, number>();
    let n = 0;
    for (const tok of textInlineEditor.tokens) {
      if (tok.kind === "image") {
        n += 1;
        order.set(tok.id, n);
      }
    }
    return order;
  }, [textInlineEditor.tokens]);

  const orderedTextAttachments = React.useMemo(() => {
    if (linkedAttachments.length <= 1) return linkedAttachments;
    const placed: CanvasLinkedAttachment[] = [];
    const seen = new Set<string>();
    for (const tok of textInlineEditor.tokens) {
      const att = textAttachmentByTokenId.get(tok.id);
      if (att && !seen.has(tok.id)) {
        seen.add(tok.id);
        placed.push(att);
      }
    }
    for (const att of linkedAttachments) {
      const id = `att:${att.sourceNodeId ? "link" : "local"}:${att.path}`;
      if (!seen.has(id)) {
        seen.add(id);
        placed.push(att);
      }
    }
    return placed;
  }, [linkedAttachments, textAttachmentByTokenId, textInlineEditor.tokens]);

  const handleSwapTextAttachments = React.useCallback(
    (fromPath: string, toPath: string) => {
      if (fromPath === toPath) return;
      const fromAtt = linkedAttachments.find((entry) => entry.path === fromPath);
      const toAtt = linkedAttachments.find((entry) => entry.path === toPath);
      if (fromAtt && toAtt) {
        textInlineEditor.swapTokenIds(
          `att:${fromAtt.sourceNodeId ? "link" : "local"}:${fromAtt.path}`,
          `att:${toAtt.sourceNodeId ? "link" : "local"}:${toAtt.path}`,
        );
      }
      const nextOrder = reorderAttachmentPaths(
        linkedAttachments.map((entry) => entry.path),
        fromPath,
        toPath,
      );
      data.onPatch(item.id, { linkedAttachmentOrder: nextOrder });
    },
    [data, item.id, linkedAttachments, textInlineEditor],
  );

  async function generateText(useLastInstruction = false) {
    const flushedPrompt = textInlineEditor.flushPendingTextChange();
    const rawInstruction = (
      flushedPrompt.trim() || (useLastInstruction ? lastInstructionRef.current : "")
    ).trim();
    const runnable = Boolean(rawInstruction || item.textOptions?.templatePrompt?.trim());
    if (submissionRef.current || running || !runnable) return;
    if (rawInstruction) lastInstructionRef.current = rawInstruction;
    submissionRef.current = true;
    setSubmitting(true);
    const requestId = globalThis.crypto.randomUUID();
    const inputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
    const shouldSpawnDerived =
      !useLastInstruction && Boolean(item.text?.trim()) && Boolean(data.onSpawnDerivedNode);
    const targetNodeId = shouldSpawnDerived
      ? (data.onSpawnDerivedNode!(item.id, {
          text: "",
          textInstruction: "",
          projectFilePath: undefined,
          generation: { requestId, status: "running", baseText: "" },
        }) ?? item.id)
      : item.id;
    if (shouldSpawnDerived) {
      if (flushedPrompt.trim()) data.onPatch(item.id, { textInstruction: "" });
    } else {
      data.onPatch(item.id, {
        ...(inputsHash ? { lastGeneratedInputsHash: inputsHash } : {}),
        ...(flushedPrompt.trim() ? { textInstruction: "" } : {}),
        generation: { requestId, status: "running", baseText: item.text || "" },
      });
    }
    try {
      textUiHost?.getExecutionSnapshot?.();
      const files = await Promise.all(orderedTextAttachments.map(loadLinkedAttachmentFile));
      await submitAgentTask(
        bn().prompts.textGeneration(rawInstruction, item.text || "", item.textOptions || {}),
        {
          kind: "instruction-card",
          title: bn().actions.generateText,
          visiblePrompt:
            rawInstruction || item.textOptions?.templateTitle || bn().actions.generateText,
          canvasTextGeneration: { requestId, nodeId: targetNodeId },
          taskContext: {
            targetLabel: item.title || bn().labels.text,
            baseVersionKind: "target-snapshot",
            baseVersionSource: JSON.stringify({
              text: item.text || "",
              prompt: rawInstruction,
              options: item.textOptions || {},
              attachments: orderedTextAttachments.map(({ name, path }) => ({ name, path })),
            }),
          },
        },
        files,
      );
    } catch (error) {
      data.onPatch(targetNodeId, {
        generation: {
          requestId,
          status: "failed",
          error: error instanceof Error ? error.message : bn().errors.startFailed,
        },
      });
    } finally {
      submissionRef.current = false;
      setSubmitting(false);
    }
  }
  const inlineEditorRef = React.useRef<HTMLDivElement>(null);
  const focusEditorRequestedRef = React.useRef(false);
  const beginInlineEditing = (focusEditor = true, selectNode = true) => {
    if (running) return;
    if (selectNode) selectText();
    focusEditorRequestedRef.current = focusEditor;
    setEditingInline(true);
  };
  React.useEffect(() => {
    if (!focusEditorRequestedRef.current || !selected) return;
    const input = inlineEditorRef.current?.querySelector<HTMLElement>(CANVAS_INPUT_SELECTOR);
    if (!input) return;
    focusEditorRequestedRef.current = false;
    input.focus({ preventScroll: true });
  }, [editingInline, selected]);

  const enterTextEditing = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    beginInlineEditing();
  };
  const [openingDocument, setOpeningDocument] = React.useState(false);
  const [pdfPageCount, setPdfPageCount] = React.useState<number | null>(null);

  const isPdf =
    (typeof item.sourceMime === "string" && item.sourceMime.toLowerCase() === "application/pdf") ||
    /\.pdf$/i.test(item.projectFilePath || "");
  const wordExtBadge =
    /\.(docx)$/i.test(item.projectFilePath || "") ||
    item.sourceMime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      ? "DOCX"
      : /\.(doc)$/i.test(item.projectFilePath || "") || item.sourceMime === "application/msword"
        ? "DOC"
        : /\.(rtf)$/i.test(item.projectFilePath || "") ||
            item.sourceMime === "application/rtf" ||
            item.sourceMime === "text/rtf"
          ? "RTF"
          : "";
  const documentPath = canvasTextDocumentPath(item);
  const hydratedFilePathRef = React.useRef<string>("");
  const onPatchRef = React.useRef(data.onPatch);
  onPatchRef.current = data.onPatch;

  React.useEffect(() => {
    if (isPdf || wordExtBadge || running) return;
    if (item.text?.trim()) return;
    const linkedPath = item.projectFilePath?.trim() || "";
    if (!linkedPath || !/\.(md|markdown|txt)$/i.test(linkedPath)) return;
    if (hydratedFilePathRef.current === linkedPath) return;
    const url = safeProjectFileUrl(linkedPath);
    if (!url) return;
    hydratedFilePathRef.current = linkedPath;
    let cancelled = false;
    void fetch(url, { credentials: "include" })
      .then((res) => (res.ok ? res.text() : ""))
      .then((content) => {
        if (!cancelled && content.trim()) {
          onPatchRef.current(item.id, { text: content });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isPdf, item.id, item.projectFilePath, item.text, running, wordExtBadge]);

  const artifact = React.useMemo<ArtifactDescriptor>(
    () => ({
      id: `canvas-text-${item.id}`,
      projectId: "",
      title: item.title || bn().labels.text,
      renderer: "document",
      resource: {
        kind: "project-file",
        path: isPdf && item.projectFilePath ? item.projectFilePath : documentPath,
        mimeType: isPdf ? "application/pdf" : "text/markdown",
      },
      preview: item.text?.trim() ? { markdown: item.text } : undefined,
      capabilities: isPdf ? [] : ["edit"],
      status: "ready",
      updatedAt: new Date(0).toISOString(),
    }),
    [documentPath, isPdf, item.id, item.projectFilePath, item.text, item.title],
  );

  async function openEditor() {
    if (openingDocument) return;
    setOpeningDocument(true);
    try {
      if (isPdf && item.projectFilePath) {
        await openArtifact({
          kind: "project-file",
          path: item.projectFilePath,
          mimeType: "application/pdf",
        });
        return;
      }
      const result = await openTextDocument({
        preferContent: Boolean(item.text?.trim()),
        path: documentPath,
        title: item.title || bn().labels.text,
        content: item.text || "",
      });
      if (result.content !== (item.text || "")) {
        data.onPatch(item.id, { text: result.content });
      }
    } catch {
      // Detail view is optional; keep the inline document available on failure.
    } finally {
      setOpeningDocument(false);
    }
  }

  function startConnected(kind: ImageConnectedNodeKind) {
    if (running) return;
    data.onAddConnectedNode(item.id, kind, {
      x: item.x,
      y: item.y,
      width: item.width || TEXT_CARD_DEFAULT_WIDTH,
      height: item.height || TEXT_CARD_DEFAULT_HEIGHT,
      ...(kind === "storyboard" ? { storyboardEntryMode: "generate" as const } : {}),
    });
    // Creating a downstream card does not opt the source into manual writing.
    // Selection and composer ownership remain with the newly created card.
  }

  const isEmpty = isPdf ? false : !item.text?.trim();
  const textFailed = item.generation?.status === "failed";
  const displayTitle = resolveFriendlyTextTitle(
    item.title,
    item.text,
    isPdf ? (isZh ? "PDF 文档" : "PDF Document") : bn().labels.text,
  );
  const textCharCount = countTextChars(item.text);
  const upstreamUpdated = isBasicNodeUpstreamUpdated(item, !isEmpty);
  useRegisterCascadeRunner(item.id, {
    title: () => displayTitle,
    trigger: () => generateText(true),
    isRunning: () => running,
    isStale: () => upstreamUpdated,
    canRun: () => !running && canRetryText,
  });
  const showInlineEditor = !isPdf && !getCanvasHostContext().preview && editingInline;
  // Inline editing only opens on explicit edit action or double-click, never on single-click selection.
  const showInlineToolbar = Boolean(selected && showInlineEditor && editorFocused);
  const contextActions =
    getCanvasHostContext().preview || !selected ? null : (
      <CanvasTicketFooter
        className="basic-text-context-actions nodrag nopan"
        ariaLabel={bn().actions.continueFromText}
      >
        <Button
          type="button"
          variant="ghost"
          onClick={(event) => {
            event.stopPropagation();
            startConnected("storyboard");
          }}
        >
          <Icon name="storyboard" size={15} />
          <span>{bn().actions.splitStoryboard}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={(event) => {
            event.stopPropagation();
            startConnected("image");
          }}
        >
          <Icon name="image" size={15} />
          <span>{bn().actions.generateImage}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={(event) => {
            event.stopPropagation();
            startConnected("video");
          }}
        >
          <Icon name="video" size={15} />
          <span>{bn().actions.textToVideo}</span>
        </Button>
      </CanvasTicketFooter>
    );

  return (
    <article
      ref={setToolbarContainer}
      data-canvas-node-surface
      className={`basic-text-artifact-node${selected ? " is-selected" : ""}${isEmpty ? " is-empty" : " is-filled"}${openingDocument ? " is-opening-document" : ""}`}
      tabIndex={0}
      onKeyDown={(event) =>
        handleCanvasCardKeyDown(event, { onRemove: () => data.onRemove(item.id) })
      }
    >
      <NodeResizer
        isVisible={selected}
        minWidth={200}
        minHeight={100}
        lineClassName="basic-node-resizer-line"
        handleClassName="basic-node-resizer-handle"
        onResizeEnd={(_, params) =>
          data.onPatch(item.id, { width: params.width, height: params.height })
        }
      />
      <CanvasNodeLabel
        kind="text"
        title={
          <>
            <CanvasEditableTitle
              title={displayTitle}
              onRename={(title) => data.onPatch(item.id, { title })}
            />
            {upstreamUpdated &&
              (hasInstruction && !running ? (
                <button
                  type="button"
                  className="canvas-upstream-stale-badge is-clickable nodrag nopan"
                  title={cr().upstreamUpdatedHint}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    void generateText();
                  }}
                >
                  {cr().upstreamUpdated} ↻
                </button>
              ) : (
                <span className="canvas-upstream-stale-badge" title={cr().upstreamUpdatedHint}>
                  {cr().upstreamUpdated}
                </span>
              ))}
            <span className="basic-text-char-count">
              {isPdf
                ? pdfPageCount
                  ? `PDF · ${pdfPageCount} ${isZh ? "页" : "p"}`
                  : "PDF"
                : wordExtBadge
                  ? `${wordExtBadge} · ${textCharCount} ${isZh ? "字" : "chars"}`
                  : `${textCharCount} ${isZh ? "字" : "chars"}`}
            </span>
          </>
        }
        actions={undefined}
      />
      {!getCanvasHostContext().preview &&
        isSoleSelected &&
        isEmpty &&
        !editorFocused &&
        !running &&
        !textFailed && (
          <div
            className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
            role="group"
            aria-label={bn().actions.editText}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <Button
              type="button"
              variant="ghost"
              className="basic-output-open loom-tooltip"
              data-tooltip={bn().panels.writeYourself}
              onClick={() => beginInlineEditing()}
            >
              <Pencil size={14.5} strokeWidth={1.75} aria-hidden="true" />
              <span>{isZh ? "自己编写" : "Write"}</span>
            </Button>
            <span className="basic-output-primary-divider" aria-hidden="true" />
            <CanvasCardMoreMenu
              onDuplicate={() => data.onDuplicate(item.id)}
              onRemove={() => data.onRemove(item.id)}
            />
          </div>
        )}
      {!getCanvasHostContext().preview &&
        isSoleSelected &&
        !isEmpty &&
        !editorFocused &&
        !running && (
          <div
            className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
            role="group"
            aria-label={bn().actions.editText}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {!isPdf ? (
              <Button
                type="button"
                variant="ghost"
                className="basic-output-open loom-tooltip"
                data-tooltip={bn().actions.editText}
                onClick={enterTextEditing}
              >
                <Pencil size={14.5} strokeWidth={1.75} aria-hidden="true" />
                <span>{bn().actions.editText}</span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              className="basic-output-open loom-tooltip"
              data-tooltip={
                isPdf
                  ? isZh
                    ? "查看 PDF 文档"
                    : "View PDF"
                  : isZh
                    ? "打开详情文档"
                    : "Open detail"
              }
              onClick={(event) => {
                event.stopPropagation();
                void openEditor();
              }}
            >
              <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
              <span>{isZh ? "预览" : "Preview"}</span>
            </Button>
            <span className="basic-output-primary-divider" aria-hidden="true" />
            <CanvasSendToChatButton node={item} />
            <CanvasSaveAssetButton nodeId={item.id} />
            <span className="basic-output-primary-divider" aria-hidden="true" />
            <CanvasCardMoreMenu
              extraItems={
                isPdf
                  ? []
                  : [
                      {
                        id: "copy-full-text",
                        label: isZh ? "复制全文" : "Copy text",
                        icon: <Copy size={14} strokeWidth={1.75} aria-hidden="true" />,
                        onSelect: () => {
                          if (item.text?.trim()) void navigator.clipboard?.writeText(item.text);
                        },
                      },
                    ]
              }
              onDuplicate={() => data.onDuplicate(item.id)}
              onRemove={() => data.onRemove(item.id)}
            />
          </div>
        )}
      {showInlineEditor ? (
        <div
          ref={inlineEditorRef}
          className="basic-text-inline-editor nodrag nopan nowheel"
          onFocusCapture={() => {
            setEditingInline(true);
            setEditorFocused(true);
            if (!selected) selectText();
          }}
          onBlurCapture={(event) => {
            const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
            if (
              next &&
              (inlineEditorRef.current?.contains(next) ||
                (next instanceof Element && next.closest(".basic-text-floating-toolbar-host")))
            ) {
              return;
            }
            setEditorFocused(false);
          }}
          onPointerDown={(event) => {
            if (!selected) selectText();
            event.stopPropagation();
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDownCapture={(event) => {
            if (
              !event.nativeEvent.isComposing &&
              event.key === "Escape" &&
              releaseCanvasInputFocus(event.target)
            ) {
              event.preventDefault();
              event.stopPropagation();
              setEditorFocused(false);
              setEditingInline(false);
            }
          }}
          onKeyDown={(event) => {
            // Portal toolbars share this React ancestry, but are not text inputs.
            // Only the editor owns typing keys; card controls must reach canvas shortcuts.
            if (!(event.target instanceof Element) || !event.target.closest(CANVAS_INPUT_SELECTOR))
              return;
            if (
              !event.defaultPrevented &&
              !event.nativeEvent.isComposing &&
              event.key === "Escape" &&
              releaseCanvasInputFocus(event.target)
            ) {
              event.preventDefault();
              setEditorFocused(false);
              setEditingInline(false);
            }
            event.stopPropagation();
          }}
          onWheel={(event) => event.stopPropagation()}
        >
          <div className={`basic-text-inline-body ${textToolbarStyles.body}`}>
            {textUiHost?.renderTextEditor ? (
              textUiHost.renderTextEditor({
                markdown: item.text || "",
                onChange: (text) => data.onPatch(item.id, { text }),
                onOpenDetail: () => {
                  void openEditor();
                },
                // Keep the floating toolbar outside the editor's clipped, scrollable body.
                renderToolbar: (toolbar) => {
                  if (!showInlineToolbar || !toolbarContainer) return null;
                  const trailing = (
                    <>
                      <span className="markdown-word-toolbar-divider" aria-hidden="true" />
                      <button
                        type="button"
                        className="markdown-word-tool loom-tooltip"
                        data-tooltip={isZh ? "打开详情文档" : "Open detail"}
                        aria-label={isZh ? "打开详情文档" : "Open detail"}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={(event) => {
                          event.stopPropagation();
                          void openEditor();
                        }}
                      >
                        <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                      {!isEmpty ? (
                        <>
                          <CanvasSendToChatButton node={item} />
                          <CanvasSaveAssetButton nodeId={item.id} className="markdown-word-tool" />
                        </>
                      ) : null}
                      <span className="markdown-word-toolbar-divider" aria-hidden="true" />
                      <CanvasCardMoreMenu
                        extraItems={
                          isEmpty
                            ? []
                            : [
                                {
                                  id: "copy-full-text",
                                  label: isZh ? "复制全文" : "Copy text",
                                  icon: <Copy size={14} strokeWidth={1.75} aria-hidden="true" />,
                                  onSelect: () => {
                                    if (item.text?.trim())
                                      void navigator.clipboard?.writeText(item.text);
                                  },
                                },
                              ]
                        }
                        onDuplicate={() => data.onDuplicate(item.id)}
                        onRemove={() => data.onRemove(item.id)}
                      />
                    </>
                  );
                  const mergedToolbar = React.isValidElement<{ children?: React.ReactNode }>(
                    toolbar,
                  ) ? (
                    React.cloneElement(toolbar, undefined, toolbar.props.children, trailing)
                  ) : (
                    <>
                      {toolbar}
                      {trailing}
                    </>
                  );
                  return createPortal(
                    <CanvasTextToolbar container={toolbarContainer}>
                      {mergedToolbar}
                    </CanvasTextToolbar>,
                    toolbarContainer,
                  );
                },
              })
            ) : (
              <CompositionSafeTextarea
                aria-label={bn().panels.bodyInCard}
                value={item.text || ""}
                onValueChange={(text) => data.onPatch(item.id, { text })}
              />
            )}
          </div>
          {contextActions}
        </div>
      ) : running && isEmpty ? (
        <CanvasOutputFrame state="generating">
          <CanvasOutputStatus
            detail={(item.generation as { detail?: string } | undefined)?.detail}
          />
        </CanvasOutputFrame>
      ) : textFailed && isEmpty ? (
        <CanvasOutputFrame state="failed">
          <CanvasFailedState
            kind="text"
            error={item.generation?.error}
            onRetry={
              canRetryText
                ? () => {
                    void generateText(true);
                  }
                : undefined
            }
          />
        </CanvasOutputFrame>
      ) : isEmpty ? (
        <div className="basic-text-starter-card node-drag-surface">
          <CanvasNodeStarter
            icon="text"
            title={isZh ? "空白文本" : "Blank text"}
            subtitle={
              isZh
                ? "双击直接落笔，或选用下方快捷指令"
                : "Double-click to write, or pick an action below"
            }
            actionsLabel={isZh ? "快捷指令" : "Quick actions"}
            onHeaderDoubleClick={(event) => {
              event.stopPropagation();
              beginInlineEditing();
            }}
            actions={
              <>
                <Button
                  type="button"
                  variant="ghost"
                  onDoubleClick={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    beginInlineEditing();
                  }}
                >
                  <Icon name="edit" size={16} />
                  <span>{bn().panels.writeYourself}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    startConnected("storyboard");
                  }}
                >
                  <Icon name="storyboard" size={16} />
                  <span>{bn().actions.splitStoryboard}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    startConnected("image");
                  }}
                >
                  <Icon name="image" size={16} />
                  <span>{bn().actions.generateImage}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    startConnected("video");
                  }}
                >
                  <Icon name="video" size={16} />
                  <span>{bn().actions.textToVideo}</span>
                </Button>
              </>
            }
          />
        </div>
      ) : isPdf && item.projectFilePath ? (
        <div
          className="basic-text-result article-review-node node-drag-surface"
          data-generating={running ? "true" : undefined}
          onDoubleClick={(event) => {
            event.stopPropagation();
            void openEditor();
          }}
        >
          <CanvasPdfCardSurface
            filePath={item.projectFilePath}
            title={displayTitle}
            selected={selected}
            onPageCount={setPdfPageCount}
          />
          {contextActions}
          {running ? (
            <CanvasGeneratingWave
              variant="revise"
              label={
                (item.generation as { detail?: string } | undefined)?.detail ||
                bn().status.generating
              }
            />
          ) : null}
          {!running && textFailed ? (
            <CanvasFailedState
              compact
              kind="text"
              error={item.generation?.error}
              onRetry={
                canRetryText
                  ? () => {
                      void generateText(true);
                    }
                  : undefined
              }
            />
          ) : null}
        </div>
      ) : (
        <div
          className={`basic-text-result article-review-node node-drag-surface${selected ? " nowheel" : ""}`}
          data-generating={running ? "true" : undefined}
          onWheel={selected ? (event) => event.stopPropagation() : undefined}
          onDoubleClick={(event) => {
            event.stopPropagation();
            void openEditor();
          }}
        >
          <ResultCard
            artifact={artifact}
            showHeader={false}
            showFooter={false}
            openLabel={bn().actions.selectTextCard}
            onOpen={(event) => {
              event.stopPropagation();
              selectText();
            }}
          />
          {contextActions}
          {running ? (
            <CanvasGeneratingWave
              variant="revise"
              label={
                (item.generation as { detail?: string } | undefined)?.detail ||
                bn().status.generating
              }
            />
          ) : null}
          {!running && textFailed ? (
            <CanvasFailedState
              compact
              kind="text"
              error={item.generation?.error}
              onRetry={
                canRetryText
                  ? () => {
                      void generateText(true);
                    }
                  : undefined
              }
            />
          ) : null}
        </div>
      )}
      {selected && !showInlineEditor && (
        <CanvasCardComposer
          ownerId={item.id}
          variant="text"
          expanded={composerExpanded}
          onToggleExpand={() => setComposerExpanded((current) => !current)}
          className="basic-output-composer basic-text-composer"
          ariaLabel={bn().panels.textGenerationPanel}
          dataActionUiId="text-generation-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void generateText();
          }}
          editor={
            <RichInlineSurface
              editorRef={textInlineEditor.editorRef}
              value={textInlineEditor.richValue}
              tokens={textInlineEditor.tokens}
              maxLength={7500}
              disabled={running}
              className="loom-card-composer-editor"
              ariaLabel={bn().panels.textPrompt}
              placeholder={bn().panels.textPromptPlaceholder}
              onChange={textInlineEditor.handleEditorChange}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void generateText();
                }
              }}
              renderToken={(token, { focusCaret }) => {
                const attachment = textAttachmentByTokenId.get(token.id);
                if (!attachment) return null;
                const isLinkedEdge = Boolean(attachment.sourceNodeId);
                const canRemove = !running && !isLinkedEdge;
                if (attachment.mimeType.startsWith("image/")) {
                  const idx = textInlineImageOrder.get(token.id);
                  const draggable = linkedAttachments.length > 1 && !running;
                  const chipTitle = [
                    attachment.name,
                    isLinkedEdge ? cr().linkedChipLockedHint : "",
                    draggable ? cr().dragToReorderInput : "",
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <RichInlineImageChip
                      src={projectFileUrl(attachment.path)}
                      alt={attachment.name}
                      badge={idx ? (isZh ? `图${idx}` : `Image${idx}`) : undefined}
                      title={chipTitle}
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
                        if (draggingAttachmentPath && draggingAttachmentPath !== attachment.path) {
                          handleSwapTextAttachments(draggingAttachmentPath, attachment.path);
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
                        canRemove ? () => textInlineEditor.removeItemById(token.id) : undefined
                      }
                      removeLabel={bn().actions.removeReference(attachment.name)}
                    />
                  );
                }
                const isDesignSystem = /-DESIGN\.md$/i.test(attachment.path);
                return (
                  <RichInlinePillChip
                    label={attachment.name}
                    icon={
                      isDesignSystem ? (
                        <Palette size={13} strokeWidth={1.75} />
                      ) : isLinkedEdge ? (
                        <Link2 size={13} strokeWidth={1.75} />
                      ) : (
                        <FileText size={13} strokeWidth={1.75} />
                      )
                    }
                    title={
                      isLinkedEdge
                        ? `${attachment.name} · ${cr().linkedChipLockedHint}`
                        : attachment.name
                    }
                    onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                    onRemove={
                      canRemove ? () => textInlineEditor.removeItemById(token.id) : undefined
                    }
                    removeLabel={bn().actions.removeReference(attachment.name)}
                  />
                );
              }}
            />
          }
          showAddButton
          addLabel={bn().actions.addReference}
          addDisabled={!textUiHost?.selectTextReference || running}
          onAddPointerDown={() => textInlineEditor.captureSelection()}
          onAdd={() => textUiHost?.selectTextReference?.(item.id)}
          toolbarLeft={
            <TextGenerationOptionControls
              value={item.textOptions || {}}
              onChange={(textOptions) => data.onPatch(item.id, { textOptions })}
            />
          }
          charCount={textInlineEditor.visibleCharCount}
          maxLength={7500}
          submitDisabled={running || !hasInstruction}
          submitBusy={running}
          submitLabel={running ? bn().status.generating : bn().actions.generateText}
          submitButtonClassName="minimax-image-submit basic-output-submit"
        />
      )}
      <Handle
        type="target"
        position={Position.Left}
        className="basic-node-handle basic-node-handle-target"
      />
      <CanvasNodeSourceHandle
        excludedKinds={excludedCanvasDownstreamKinds("text")}
        onAddNode={(kind) => startConnected(kind)}
      />
    </article>
  );
}

function OutputIcon({ format, size = 15 }: { format: "html" | "presentation"; size?: number }) {
  return format === "html" ? (
    <Globe size={size} strokeWidth={1.75} aria-hidden="true" />
  ) : (
    <Presentation size={size} strokeWidth={1.75} aria-hidden="true" />
  );
}

/**
 * Resolves the rendered canvas width for an HTML/Presentation page node so `PageBody`
 * and ReactFlow's outer node wrapper always agree (even for legacy nodes whose saved width < 534).
 */
export function resolveHtmlPageCardWidth(
  node: Pick<CanvasBasicNode, "width" | "artifactFormat" | "viewportPreset" | "projectFilePath"> & {
    generation?: CanvasBasicNode["generation"];
  },
): number {
  if (node.artifactFormat === "presentation") {
    return Math.max(node.width || 0, HTML_PAGE_CARD_SIZE.width);
  }
  const isEmptyPage = !node.projectFilePath && node.generation?.status !== "running";
  if (isEmptyPage && node.width === 640) {
    return HTML_PAGE_CARD_SIZE.width;
  }
  if (
    node.viewportPreset === "mobile" ||
    node.viewportPreset === "tablet" ||
    resolveNodeFigmaSource(node)
  ) {
    return Math.max(node.width || 0, 360);
  }
  return Math.max(node.width || 0, HTML_PAGE_CARD_SIZE.width);
}

function PageBody({
  node,
  selected,
  generationProgress,
  canvasMediaResources,
  onSelect,
  onUploadReference,
  onAddConnectedNode,
  onDuplicate,
  onRemove,
  onRemoveReference: _onRemoveReference,
  onReorderReferences,
  onPatch,
  onPatchById,
  onSpawnDerivedNode,
  onCommit,
  onProjectFilePathChange,
  onPresentationOptionsChange,
  onWebpageOptionsChange,
  onGeneration,
  onNaturalSizeChange,
  onNaturalHeightChange,
  manualHeightLockedRef,
}: {
  node: CanvasBasicNode;
  selected: boolean;
  generationProgress?: BasicCanvasNodeData["generationProgress"];
  versions?: React.ReactNode;
  canvasMediaResources?: BasicCanvasNodeData["canvasMediaResources"];
  onSelect?: BasicCanvasNodeData["onSelect"];
  onUploadReference?: BasicCanvasNodeData["onUploadReference"];
  onAddConnectedNode?: (
    kind: ImageConnectedNodeKind,
    origin: ImageConnectedNodeOrigin,
  ) => string | void;
  onDuplicate?: () => void;
  onRemove?: () => void;
  onRemoveReference?: BasicCanvasNodeData["onRemoveReference"];
  onReorderReferences?: (order: string[]) => void;
  onPatch: (patch: Partial<CanvasBasicNode>) => void;
  onPatchById?: BasicCanvasNodeData["onPatch"];
  onSpawnDerivedNode?: BasicCanvasNodeData["onSpawnDerivedNode"];
  onCommit: (text: string) => void;
  onProjectFilePathChange: (projectFilePath: string) => void;
  onPresentationOptionsChange: (
    options: NonNullable<CanvasBasicNode["presentationOptions"]>,
  ) => void;
  onWebpageOptionsChange: (options: NonNullable<CanvasBasicNode["webpageOptions"]>) => void;
  onGeneration: (
    generation: CanvasBasicNode["generation"],
    lastGeneratedInputsHash?: string,
  ) => void;
  onNaturalSizeChange?: (size: { width: number; height: number }) => void;
  onNaturalHeightChange?: (height: number) => void;
  manualHeightLockedRef?: React.MutableRefObject<boolean>;
}) {
  const uiHost = useCanvasUiHost();
  const isZh = useCanvasLocale() === "zh-CN";
  const { detail, nearby, active } = useCanvasRenderDetail();
  const isComposerOwner = useIsCanvasComposerOwner(node.id);
  const isSoleSelected = Boolean(selected && isComposerOwner);
  const isCanvasInteractionActive = useCanvasInteractionStatus();
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const [draggingAttachmentPath, setDraggingAttachmentPath] = React.useState<string | null>(null);
  const [dropAttachmentPath, setDropAttachmentPath] = React.useState<string | null>(null);
  const [interactionMode, setInteractionMode] = React.useState<WebpageInteractionMode>("select");
  const [inlineTextEditing, setInlineTextEditing] = React.useState(false);
  const [attachedElements, setAttachedElements] = React.useState<WebpageElementAnchor[]>([]);
  const [versionMenuOpen, setVersionMenuOpen] = React.useState(false);
  const [restoringVersionId, setRestoringVersionId] = React.useState<string | null>(null);
  const [, setHistoryTick] = React.useState(0);
  const historyRef = React.useRef<HtmlHistoryStack>(new HtmlHistoryStack());
  const cancelReference = React.useRef<(() => void) | void>(undefined);
  React.useEffect(() => () => cancelReference.current?.(), [selected, node.id]);
  React.useEffect(() => {
    if (!isSoleSelected) {
      setInteractionMode("select");
      setInlineTextEditing(false);
      setVersionMenuOpen(false);
    }
  }, [isSoleSelected]);
  const format = node.artifactFormat ?? "html";
  const isPresentation = format === "presentation";
  const viewportPreset: WebpageViewportPreset = node.viewportPreset ?? "desktop";
  const viewportWidth = WEBPAGE_VIEWPORT_WIDTHS[viewportPreset];
  const figmaSource = React.useMemo(
    () => (!isPresentation ? resolveNodeFigmaSource(node) : undefined),
    [isPresentation, node],
  );
  const figmaIntrinsicSize =
    !isPresentation && viewportPreset === "desktop" ? figmaSource?.frameSize : undefined;
  const [contentSize, setContentSize] = React.useState<{ width: number; height: number }>(() => ({
    width: figmaIntrinsicSize?.width ?? viewportWidth,
    height: figmaIntrinsicSize?.height ?? WEBPAGE_FOLD_HEIGHTS[viewportPreset],
  }));
  const previewPath = node.projectFilePath || node.generation?.previewPath;
  const prevPreviewPathRef = React.useRef<string | undefined>(previewPath);
  const prevViewportPresetRef = React.useRef<WebpageViewportPreset>(viewportPreset);
  React.useEffect(() => {
    const prevPath = prevPreviewPathRef.current;
    const prevPreset = prevViewportPresetRef.current;
    prevPreviewPathRef.current = previewPath;
    prevViewportPresetRef.current = viewportPreset;
    // Keep the streamed contentSize intact on initial `undefined -> path` v1 commit so the
    // header dimension badge and height math never briefly snap back to 900px fold height.
    if (prevPreset === viewportPreset && !prevPath && previewPath) {
      return;
    }
    setContentSize({
      width: figmaIntrinsicSize?.width ?? viewportWidth,
      height: figmaIntrinsicSize?.height ?? WEBPAGE_FOLD_HEIGHTS[viewportPreset],
    });
  }, [
    viewportPreset,
    viewportWidth,
    previewPath,
    figmaIntrinsicSize?.width,
    figmaIntrinsicSize?.height,
  ]);
  const effectiveViewportWidth = viewportPreset === "desktop" ? contentSize.width : viewportWidth;
  const naturalHeight = contentSize.height;
  const cardWidth = resolveHtmlPageCardWidth(node);
  const cardHeight = Math.max(node.height || HTML_PAGE_CARD_SIZE.height, 240);
  const presentationOptions: NonNullable<CanvasBasicNode["presentationOptions"]> =
    node.presentationOptions ?? {
      length: "standard",
      template: "smart",
      templateTitle: bn().lengths.smartMatch,
    };
  const webpageOptions: NonNullable<CanvasBasicNode["webpageOptions"]> = node.webpageOptions ?? {};
  const linkedAttachments = React.useMemo(
    () =>
      mergeCanvasAttachments(
        node.linkedAttachments,
        node.localAttachments,
        node.linkedAttachmentOrder,
      ),
    [node.linkedAttachmentOrder, node.linkedAttachments, node.localAttachments],
  );
  const elementByTokenId = React.useMemo(() => {
    const map = new Map<string, WebpageElementAnchor>();
    for (const element of attachedElements) map.set(`el:${element.selector}`, element);
    return map;
  }, [attachedElements]);
  const attachmentByTokenId = React.useMemo(() => {
    const map = new Map<string, CanvasLinkedAttachment>();
    for (const attachment of linkedAttachments) {
      map.set(`att:${attachment.sourceNodeId ? "link" : "local"}:${attachment.path}`, attachment);
    }
    return map;
  }, [linkedAttachments]);
  const pageInlineItems = React.useMemo<InlineCanvasAttachmentItem[]>(() => {
    const items: InlineCanvasAttachmentItem[] = [];
    for (const element of attachedElements) {
      items.push({ id: `el:${element.selector}`, kind: "pill" });
    }
    for (const attachment of linkedAttachments) {
      items.push({
        id: `att:${attachment.sourceNodeId ? "link" : "local"}:${attachment.path}`,
        kind: attachment.mimeType.startsWith("image/") ? "image" : "pill",
        locked: Boolean(attachment.sourceNodeId),
      });
    }
    return items;
  }, [attachedElements, linkedAttachments]);
  const handleRemovePageInlineItem = React.useCallback(
    (tokenId: string) => {
      if (tokenId.startsWith("el:")) {
        const selector = tokenId.slice("el:".length);
        setAttachedElements((prev) => prev.filter((item) => item.selector !== selector));
        return;
      }
      if (tokenId.startsWith("att:")) {
        const target = attachmentByTokenId.get(tokenId);
        if (!target || target.sourceNodeId) return;
        onPatch?.({
          localAttachments: (node.localAttachments ?? []).filter(
            (entry) => entry.path !== target.path,
          ),
        });
      }
    },
    [attachmentByTokenId, node.localAttachments, onPatch],
  );
  const pageInlineEditor = useInlineAttachmentEditor({
    ownerKey: node.id,
    externalText: value,
    items: pageInlineItems,
    onTextChange: setValue,
    onRemoveItem: handleRemovePageInlineItem,
    indexPrefix: isZh ? "图" : "Image",
    commitDebounceMs: 160,
  });
  const pageInlineImageOrder = React.useMemo(() => {
    const order = new Map<string, number>();
    let n = 0;
    for (const tok of pageInlineEditor.tokens) {
      if (tok.kind === "image") {
        n += 1;
        order.set(tok.id, n);
      }
    }
    return order;
  }, [pageInlineEditor.tokens]);
  const orderedLinkedAttachments = React.useMemo(() => {
    if (linkedAttachments.length <= 1) return linkedAttachments;
    const placed: CanvasLinkedAttachment[] = [];
    const seen = new Set<string>();
    for (const tok of pageInlineEditor.tokens) {
      const att = attachmentByTokenId.get(tok.id);
      if (att && !seen.has(tok.id)) {
        seen.add(tok.id);
        placed.push(att);
      }
    }
    for (const att of linkedAttachments) {
      const id = `att:${att.sourceNodeId ? "link" : "local"}:${att.path}`;
      if (!seen.has(id)) {
        seen.add(id);
        placed.push(att);
      }
    }
    return placed;
  }, [attachmentByTokenId, linkedAttachments, pageInlineEditor.tokens]);
  const handleSwapPageAttachments = React.useCallback(
    (fromPath: string, toPath: string) => {
      if (fromPath === toPath) return;
      const fromAtt = linkedAttachments.find((entry) => entry.path === fromPath);
      const toAtt = linkedAttachments.find((entry) => entry.path === toPath);
      if (fromAtt && toAtt) {
        pageInlineEditor.swapTokenIds(
          `att:${fromAtt.sourceNodeId ? "link" : "local"}:${fromAtt.path}`,
          `att:${toAtt.sourceNodeId ? "link" : "local"}:${toAtt.path}`,
        );
      }
      const nextOrder = reorderAttachmentPaths(
        linkedAttachments.map((entry) => entry.path),
        fromPath,
        toPath,
      );
      onReorderReferences?.(nextOrder);
    },
    [linkedAttachments, onReorderReferences, pageInlineEditor],
  );
  const nodeGenStatus = node.generation?.status;
  const nodeGenTerminal =
    nodeGenStatus === "succeeded" ||
    nodeGenStatus === "failed" ||
    nodeGenStatus === "canceled" ||
    nodeGenStatus === "awaiting_confirmation";
  const progressStatus =
    !nodeGenTerminal && generationProgress?.binding.requestId === node.generation?.requestId
      ? generationProgress?.status
      : undefined;
  const running =
    busy || progressStatus === "running" || (!progressStatus && nodeGenStatus === "running");
  const awaitingConfirmation =
    !running &&
    (progressStatus === "awaiting_confirmation" || nodeGenStatus === "awaiting_confirmation");
  const failed =
    !running &&
    !awaitingConfirmation &&
    (progressStatus ? progressStatus === "failed" : nodeGenStatus === "failed");
  const liveStream = useProgressiveHtmlStream(node.id);
  const polishingStatus = useCardPolishingStatus(node.id);
  const [handoffStream, setHandoffStream] = React.useState<{
    readonly html: string;
    readonly imageSlots: Readonly<Record<string, string>>;
    readonly statusText?: string;
  } | null>(null);
  const [previewVisualReady, setPreviewVisualReady] = React.useState(false);
  const prevRunningForStreamRef = React.useRef(running);
  React.useEffect(() => {
    const wasRunning = prevRunningForStreamRef.current;
    prevRunningForStreamRef.current = running;
    if (running && !wasRunning) {
      setPreviewVisualReady(false);
      setHandoffStream(null);
      if (manualHeightLockedRef) manualHeightLockedRef.current = false;
    }
  }, [running, manualHeightLockedRef]);
  React.useEffect(() => {
    if (liveStream?.html) {
      setHandoffStream({
        html: liveStream.html,
        imageSlots: liveStream.imageSlots,
        ...(liveStream.statusText ? { statusText: liveStream.statusText } : {}),
      });
    }
  }, [liveStream]);
  React.useEffect(() => {
    if (failed || awaitingConfirmation) {
      setHandoffStream(null);
    }
  }, [failed, awaitingConfirmation]);
  const activeStreamSnapshot = liveStream?.html ? liveStream : handoffStream;
  const showProgressiveStream = Boolean(running && activeStreamSnapshot?.html);
  const showHandoffBackdrop = Boolean(
    !running && !failed && !awaitingConfirmation && handoffStream?.html && !previewVisualReady,
  );
  React.useEffect(() => {
    if (!showHandoffBackdrop) return;
    const timer = window.setTimeout(() => {
      setPreviewVisualReady(true);
      setHandoffStream(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [showHandoffBackdrop]);
  const handlePreviewVisualReady = React.useCallback(() => {
    setPreviewVisualReady(true);
    setHandoffStream(null);
  }, []);
  const structuredVersions = React.useMemo(() => {
    const raw = Array.isArray(node.resultHistory) ? node.resultHistory : [];
    const items: Array<{
      readonly id: string;
      readonly version: number;
      readonly label: string;
      readonly summary?: string;
      readonly projectFilePath: string;
    }> = [];
    for (let i = 0; i < raw.length; i += 1) {
      const entry = raw[i];
      if (!entry || typeof entry !== "object") continue;
      const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : "";
      const path =
        typeof entry.projectFilePath === "string" && entry.projectFilePath.trim()
          ? entry.projectFilePath.trim()
          : "";
      if (!id || !path) continue;
      const version =
        typeof entry.version === "number" && Number.isFinite(entry.version)
          ? Math.round(entry.version)
          : items.length + 1;
      const label =
        typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : `v${version}`;
      const summary =
        typeof entry.summary === "string" && entry.summary.trim()
          ? entry.summary.trim()
          : undefined;
      items.push({ id, version, label, ...(summary ? { summary } : {}), projectFilePath: path });
    }
    return items;
  }, [node.resultHistory]);
  const activeArtifactVersion =
    structuredVersions.find((v) => v.id === node.activeVersionId) ??
    structuredVersions[structuredVersions.length - 1];
  React.useEffect(() => {
    if (!running) {
      progressiveHtmlStreamStore.clear(node.id);
    }
  }, [running, node.id]);
  const generationError =
    (progressStatus ? generationProgress?.error : undefined) ||
    node.generation?.error ||
    bn().status.retryAfterEdit;
  type PreviewFileStatus = "empty" | "loading" | "ready" | "missing";

  const totalSlides = node.generation?.totalSlides ?? 0;
  const [filePreviewRevision, setFilePreviewRevision] = React.useState(0);
  const fileFingerprintRef = React.useRef("");
  const previewFrameRef = React.useRef<HTMLIFrameElement | null>(null);
  const eventPreviewRevision = generationProgress?.previewRevision ?? 0;
  const previewRevision = Math.max(eventPreviewRevision, filePreviewRevision);
  const previewUrl = previewPath ? projectFileUrl(previewPath) : "";
  const hasPersistedArtifact = Boolean(
    previewUrl &&
      !running &&
      (node.artifact?.status === "ready" || node.generation?.status === "succeeded"),
  );
  const [probeState, setProbeState] = React.useState<{
    url: string;
    status: PreviewFileStatus;
  }>({ url: "", status: "empty" });
  const [probeNonce, setProbeNonce] = React.useState(0);
  const probeRef = React.useRef<() => Promise<void>>(async () => undefined);
  const previewStatus: PreviewFileStatus = !previewUrl
    ? "empty"
    : probeState.url === previewUrl && probeState.status !== "loading"
      ? probeState.status
      : hasPersistedArtifact
        ? "ready"
        : "loading";
  const previewReady = previewStatus === "ready";
  // A reloaded card can miss completion. Only open this request's saved deck, never a prior version.
  const savedDeck =
    isPresentation &&
    previewReady &&
    !busy &&
    !progressStatus &&
    !showProgressiveStream &&
    node.generation?.status === "running" &&
    previewPath === node.generation.previewPath &&
    /^[0-9a-f]{8}-/i.test(node.generation.requestId) &&
    previewPath === presentationOutputPath(node.generation.requestId)
      ? node.generation
      : undefined;
  const detailBlocked = running && !savedDeck;

  const [justFinished, setJustFinished] = React.useState(false);
  const [streamingClickHint, setStreamingClickHint] = React.useState(false);
  const prevRunningRef = React.useRef(running);
  React.useEffect(() => {
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = running;
    if (running) {
      setJustFinished(false);
      return;
    }
    setStreamingClickHint(false);
    if (wasRunning && previewReady && !failed) {
      setJustFinished(true);
    }
  }, [running, previewReady, failed]);
  React.useEffect(() => {
    if (!justFinished) return;
    const timer = window.setTimeout(() => setJustFinished(false), 1400);
    return () => window.clearTimeout(timer);
  }, [justFinished]);
  React.useEffect(() => {
    if (!streamingClickHint) return;
    const timer = window.setTimeout(() => setStreamingClickHint(false), 1800);
    return () => window.clearTimeout(timer);
  }, [streamingClickHint]);
  const previewSrc = previewUrl.startsWith("blob:")
    ? previewUrl
    : previewUrl
      ? `${previewUrl}${previewUrl.includes("?") ? "&" : "?"}live=${filePreviewRevision}${
          node.activeVersionId ? `&ver=${encodeURIComponent(node.activeVersionId)}` : ""
        }`
      : "";
  const completedSlides = Math.max(0, Math.min(totalSlides, previewRevision - 1));
  const progressDetail =
    generationProgress?.detail ||
    (node.generation as { detail?: string } | undefined)?.detail ||
    (previewRevision === 0
      ? bn().status.planningOutline
      : filePreviewRevision > 0 && eventPreviewRevision === 0
        ? bn().status.livePreviewUpdated
        : previewRevision === 1
          ? bn().status.deckSkeleton
          : bn().status.slidesProgress(completedSlides, totalSlides));
  React.useEffect(() => {
    fileFingerprintRef.current = "";
    setFilePreviewRevision(0);
  }, [previewUrl]);
  React.useEffect(() => {
    if (!previewUrl) {
      probeRef.current = async () => undefined;
      return;
    }
    let disposed = false;
    let inFlight = false;
    // Completed previews still get their initial probe. Live revisions catch up
    // on the next tick after interaction; keep the existing iframe mounted.
    const deferLiveRefresh = () =>
      running && (document.visibilityState !== "visible" || isCanvasInteractionActive());
    const probe = async () => {
      if (disposed || inFlight || deferLiveRefresh()) return;
      inFlight = true;
      try {
        const response = await fetch(previewUrl, {
          method: "HEAD",
          cache: "no-store",
          credentials: "include",
        });
        if (disposed || deferLiveRefresh()) return;
        if (!response.ok) {
          if (response.status === 404) {
            setProbeState({
              url: previewUrl,
              status: hasPersistedArtifact ? "missing" : "empty",
            });
          } else if (!hasPersistedArtifact) {
            setProbeState({ url: previewUrl, status: "empty" });
          }
          return;
        }
        setProbeState({ url: previewUrl, status: "ready" });
        const fingerprint = [
          response.headers.get("etag"),
          response.headers.get("last-modified"),
          response.headers.get("content-length"),
        ]
          .filter(Boolean)
          .join(":");
        if (!fileFingerprintRef.current) {
          fileFingerprintRef.current = fingerprint;
        } else if (fingerprint !== fileFingerprintRef.current) {
          fileFingerprintRef.current = fingerprint;
          setFilePreviewRevision((revision) => revision + 1);
        }
      } catch {
        // On transient network errors, never downgrade a known persisted artifact into an empty card.
        if (!disposed && !hasPersistedArtifact) {
          setProbeState((prev) =>
            prev.url === previewUrl && prev.status === "ready"
              ? prev
              : { url: previewUrl, status: "empty" },
          );
        }
      } finally {
        inFlight = false;
      }
    };
    probeRef.current = probe;
    void probe();
    let refreshTimer: number | null = null;
    const unsubCanvasUpdate = onLoomCanvasEvent("loom:canvas-refresh-now", (detailEvent) => {
      if (disposed || detailEvent?.phase === "streaming") return;
      if (Array.isArray(detailEvent?.nodeIds)) {
        if (detailEvent.nodeIds.includes(node.id)) {
          void probe();
        }
        return;
      }
      if (document.visibilityState !== "visible") return;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        if (!disposed) void probe();
      }, 200);
    });
    if (!running) {
      return () => {
        disposed = true;
        if (refreshTimer !== null) window.clearTimeout(refreshTimer);
        unsubCanvasUpdate();
      };
    }
    const timer = window.setInterval(() => {
      void probe();
    }, 1_000);
    return () => {
      disposed = true;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      unsubCanvasUpdate();
      window.clearInterval(timer);
    };
  }, [previewUrl, running, node.id, hasPersistedArtifact, probeNonce, isCanvasInteractionActive]);
  React.useEffect(() => {
    if (!previewPath) return;
    const normalizedPreviewPath = previewPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const eventName = isPresentation ? "loom:presentation-saved" : "loom:webpage-saved";
    return onLoomCanvasEvent(eventName, (detailEvent) => {
      if (detailEvent?.reloadIframe === false) return;
      const savedPath =
        typeof detailEvent?.path === "string"
          ? detailEvent.path.replace(/\\/g, "/").replace(/^\/+/, "")
          : "";
      if (!savedPath || savedPath !== normalizedPreviewPath) return;
      if (savedDeck) {
        onPatch({
          projectFilePath: savedPath,
          generation: { ...savedDeck, status: "succeeded" },
        });
      }
      if (previewUrl) setProbeState({ url: previewUrl, status: "ready" });
      setFilePreviewRevision((revision) => revision + 1);
    });
  }, [isPresentation, previewPath, previewUrl, savedDeck, onPatch]);
  const [openingDetail, setOpeningDetail] = React.useState(false);
  const [figmaSyncing, setFigmaSyncing] = React.useState(false);
  const [figmaSavingDs, setFigmaSavingDs] = React.useState(false);
  const [figmaSavedDs, setFigmaSavedDs] = React.useState(false);
  const [figmaCopying, setFigmaCopying] = React.useState(false);
  const [figmaCopied, setFigmaCopied] = React.useState(false);
  const figmaSyncUrl = React.useMemo(() => buildFigmaSyncUrl(figmaSource), [figmaSource]);

  const handleCopyWebpageToFigma = React.useCallback(async () => {
    if (!uiHost?.copyWebpageToFigma || figmaCopying || running) return;
    setFigmaCopying(true);
    try {
      await uiHost.copyWebpageToFigma({
        title: node.title || "Webpage",
        viewportWidth: effectiveViewportWidth,
        frame: previewFrameRef.current,
        previewUrl: previewUrl || undefined,
        path: previewPath || undefined,
      });
      setFigmaCopied(true);
    } catch (error) {
      dispatchLoomToast({
        tone: "error",
        message: humanizeErrorMessage(
          error,
          isZh ? "复制到 Figma 失败，请重试" : "Failed to copy webpage to Figma",
        ),
      });
    } finally {
      setFigmaCopying(false);
    }
  }, [
    effectiveViewportWidth,
    figmaCopying,
    isZh,
    node.title,
    previewPath,
    previewUrl,
    running,
    uiHost,
  ]);

  const handleSyncFigmaLatest = React.useCallback(async () => {
    if (!figmaSyncUrl || !uiHost?.importFigmaUrl || figmaSyncing || running) return;
    setFigmaSyncing(true);
    try {
      const result = await uiHost.importFigmaUrl({
        url: figmaSyncUrl,
        bypassCache: true,
      });
      if (!result) return;
      if ("tokenRequired" in result) {
        dispatchLoomToast({
          tone: "info",
          message:
            result.reason === "rejected"
              ? isZh
                ? "Figma Token 已失效，请在设置中重新连接"
                : "Your Figma token stopped working. Reconnect in Settings."
              : isZh
                ? "请先在设置中连接 Figma Token 再同步最新稿"
                : "Connect a Figma token in Settings to sync the latest design.",
        });
        emitLoomCanvasEvent("loom:figma-setup-requested", { reason: result.reason });
        return;
      }
      if (!result.previewHtmlPath) return;
      const nextSize = computeFigmaCardSize(result.frameSize, {
        width: cardWidth,
        height: cardHeight,
      });
      const nextSource = buildFigmaSourceFromResult(result);
      const summary = isZh
        ? `Figma ${result.inventory.frameCount || 1} 画板 · ${result.inventory.nodeCount} 节点`
        : `Figma ${result.inventory.frameCount || 1} frame(s) · ${result.inventory.nodeCount} nodes`;
      onPatch({
        title: result.label || node.title,
        width: nextSize.width,
        height: nextSize.height,
        projectFilePath: result.previewHtmlPath,
        figmaSource: nextSource,
        localAttachments: buildFigmaCardLocalAttachments(result, isZh),
        artifact: {
          id: `project-file:${result.previewHtmlPath}`,
          projectId: getCanvasHostContext().projectId,
          title: result.label || node.title,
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
      });
      setFigmaSavedDs(false);
      setFilePreviewRevision((revision) => revision + 1);
      dispatchLoomToast({
        tone: "success",
        message: isZh
          ? `已同步 Figma 最新稿「${result.label}」`
          : `Synced latest Figma design "${result.label}"`,
      });
    } catch (error) {
      dispatchLoomToast({
        tone: "error",
        message: humanizeErrorMessage(
          error,
          isZh ? "同步 Figma 最新稿失败" : "Failed to sync latest Figma design",
        ),
      });
    } finally {
      setFigmaSyncing(false);
    }
  }, [
    figmaSyncUrl,
    uiHost,
    figmaSyncing,
    running,
    isZh,
    cardWidth,
    cardHeight,
    onPatch,
    node.title,
  ]);

  const handleSaveFigmaDesignSystem = React.useCallback(async () => {
    if (!figmaSource || !uiHost?.importDesignSystemMarkdown || figmaSavingDs) return;
    setFigmaSavingDs(true);
    try {
      const dsPath = figmaSource.designSystemPath || `${figmaSource.snapshotDir}/DESIGN.md`;
      let markdown = "";
      for (const candidatePath of [dsPath, figmaSource.contextPath]) {
        if (!candidatePath) continue;
        const url = projectFileUrl(candidatePath);
        if (!url) continue;
        const res = await fetch(url, { cache: "no-store", credentials: "include" }).catch(
          () => null,
        );
        if (res?.ok) {
          const text = (await res.text()).trim();
          if (text) {
            markdown = text;
            break;
          }
        }
      }
      if (!markdown) {
        throw new Error(
          isZh
            ? "未找到该 Figma 快照的 DESIGN.md 文件"
            : "DESIGN.md not found for this Figma snapshot",
        );
      }
      const saved = await uiHost.importDesignSystemMarkdown({
        name: node.title?.trim() || "Figma Design System",
        markdown,
        source: "figma",
        tags: ["figma"],
      });
      if (saved) {
        setFigmaSavedDs(true);
        emitLoomCanvasEvent("loom:design-systems-updated", { id: saved.id, name: saved.name });
        dispatchLoomToast({
          tone: "success",
          message: isZh
            ? `已将「${saved.name}」存为设计规范`
            : `Saved "${saved.name}" as Design System`,
        });
      }
    } catch (error) {
      dispatchLoomToast({
        tone: "error",
        message: humanizeErrorMessage(
          error,
          isZh ? "保存设计规范失败" : "Failed to save design system",
        ),
      });
    } finally {
      setFigmaSavingDs(false);
    }
  }, [figmaSource, uiHost, figmaSavingDs, isZh, node.title]);

  async function openHtmlDetail(kind: "web" | "presentation") {
    if (detailBlocked || openingDetail || previewStatus === "missing") return;
    const safeNodeSuffix =
      node.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(-12) || Date.now().toString(36);
    const defaultPath =
      kind === "presentation"
        ? projectLayoutPath(PROJECT_LAYOUT.presentations, `canvas-ppt-${safeNodeSuffix}.html`)
        : projectLayoutPath(PROJECT_LAYOUT.pages, `canvas-web-${safeNodeSuffix}.html`);
    const targetPath = previewPath || defaultPath;
    setOpeningDetail(true);
    try {
      if (previewStatus === "empty" && !hasPersistedArtifact) {
        if (kind === "presentation") {
          await uiHost?.createPresentationFile?.({ path: targetPath, title: node.title });
        } else {
          await uiHost?.createWebPageFile?.({ path: targetPath, title: node.title });
        }
      }
      if (targetPath !== node.projectFilePath) {
        onProjectFilePathChange(targetPath);
      }
      const nextUrl = projectFileUrl(targetPath);
      if (nextUrl) setProbeState({ url: nextUrl, status: "ready" });
      setFilePreviewRevision((revision) => revision + 1);
      await openArtifact({ kind: "project-file", path: targetPath, mimeType: "text/html" });
    } finally {
      setOpeningDetail(false);
    }
  }
  function preparePreviewFrame(frame: HTMLIFrameElement) {
    if (!frame || !frame.isConnected) return;
    previewFrameRef.current = frame;
    if (!uiHost?.renderArtifactPreview) uiHost?.cacheArtifactThumbnail?.(previewSrc, frame);
    if (!isPresentation) return;
    try {
      const document = frame.contentDocument;
      if (!document || document.querySelector("style[data-da-canvas-preview]")) return;
      const style = document.createElement("style");
      style.dataset.daCanvasPreview = "true";
      // Hide only presentation navigation, not generic .controls inside slide
      // content. Keep the DOM alive: the host pager invokes its click handlers.
      style.textContent = bn().pagerHideCss;
      document.head.appendChild(style);
    } catch {
      // The preview remains readable even when a non-standard renderer blocks DOM access.
    }
  }

  function stepPreview(direction: "previous" | "next") {
    const frame = previewFrameRef.current;
    const contentWindow = frame?.contentWindow;
    const document = frame?.contentDocument;
    if (!contentWindow || !document) return;
    const label = direction === "previous" ? bn().actions.prev : bn().actions.next;
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (candidate) =>
        candidate.getAttribute("aria-label") === label || candidate.textContent?.trim() === label,
    );
    if (button) {
      button.click();
      return;
    }
    contentWindow.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: direction === "previous" ? "ArrowLeft" : "ArrowRight",
        bubbles: true,
      }),
    );
  }

  const canCascadePage =
    !running &&
    (Boolean(value.trim()) || Boolean(node.text?.trim()) || linkedAttachments.length > 0);
  const pageStale = isBasicNodeUpstreamUpdated(
    node,
    Boolean(node.projectFilePath || node.generation?.previewPath),
  );
  useRegisterCascadeRunner(node.id, {
    title: () => node.title || (isPresentation ? "PPT" : bn().labels.web),
    trigger: () => submit({ useSavedPrompt: true }),
    isRunning: () => running,
    isStale: () => pageStale,
    canRun: () => canCascadePage,
  });

  async function submit(options?: { useSavedPrompt?: boolean }) {
    const latestValue = pageInlineEditor.flushPendingTextChange();
    const submittedText = latestValue.trim();
    const fallbackSaved = options?.useSavedPrompt ? node.text?.trim() || "" : "";
    if (running || (!submittedText && !fallbackSaved && linkedAttachments.length === 0)) return;
    const promptText = submittedText || fallbackSaved;
    const effectivePrompt =
      promptText ||
      (isPresentation ? bn().prompts.pptFromAttachments : bn().prompts.webFromAttachments);
    const requestId = globalThis.crypto.randomUUID();
    const presentationTask = isPresentation
      ? createPresentationGenerationTask(
          normalizeCanvasPresentationGenerationIntent({
            prompt: effectivePrompt,
            ...presentationOptions,
          }),
          requestId,
        )
      : null;
    const webpageTask = !isPresentation
      ? createWebpageGenerationTask(
          normalizeCanvasWebpageGenerationIntent({ prompt: effectivePrompt, ...webpageOptions }),
          requestId,
        )
      : null;
    const hasCompletedPreview = Boolean(
      node.projectFilePath ||
        (node.generation?.status === "succeeded" && node.generation?.previewPath),
    );
    const hasElementTargets = !isPresentation && attachedElements.length > 0 && hasCompletedPreview;
    const shouldSpawnDerived =
      !options?.useSavedPrompt && hasCompletedPreview && Boolean(onSpawnDerivedNode);
    const outputPath =
      hasElementTargets && !shouldSpawnDerived
        ? previewPath!
        : (presentationTask?.outputPath ?? webpageTask!.outputPath);
    const totalSlides = presentationTask?.totalSlides;
    if (submittedText) {
      if (!shouldSpawnDerived) onCommit(submittedText);
      setValue("");
    }
    const targetNodeId = shouldSpawnDerived
      ? (onSpawnDerivedNode!(node.id, {
          projectFilePath: undefined,
          text: promptText,
          generation: {
            requestId,
            status: "running",
            previewPath: outputPath,
            ...(totalSlides ? { totalSlides } : {}),
          },
        }) ?? node.id)
      : node.id;
    if (!shouldSpawnDerived) {
      onGeneration(
        {
          requestId,
          status: "running",
          previewPath: outputPath,
          ...(totalSlides ? { totalSlides } : {}),
        },
        linkedAttachmentsFingerprint(node.linkedAttachments) || undefined,
      );
    }
    setBusy(true);
    try {
      const attachmentFiles = await Promise.all(
        orderedLinkedAttachments.map(loadLinkedAttachmentFile),
      );
      const elementContextBlock = hasElementTargets
        ? [
            isZh
              ? shouldSpawnDerived
                ? `请基于源网页 ${previewPath} 复制并输出到新文件 ${outputPath}，只修改以下用户选中的元素，不要改动页面其他无关区域：`
                : `请只修改网页 ${outputPath} 中以下用户选中的元素，不要改动页面其他无关区域：`
              : shouldSpawnDerived
                ? `Copy ${previewPath} to ${outputPath} and modify only the selected elements below; leave everything else untouched:`
                : `Modify only the selected elements below in ${outputPath}; leave everything else untouched:`,
            ...attachedElements.map((el, idx) =>
              [
                isZh
                  ? `[元素 ${idx + 1}] <${el.tag}> (${el.selector})`
                  : `[Element ${idx + 1}] <${el.tag}> (${el.selector})`,
                el.textPreview
                  ? isZh
                    ? `文本：${el.textPreview}`
                    : `Text: ${el.textPreview}`
                  : "",
                el.imageSrc ? (isZh ? `图片：${el.imageSrc}` : `Image: ${el.imageSrc}`) : "",
                `HTML：\n${el.outerHtmlSnippet}`,
              ]
                .filter(Boolean)
                .join("\n"),
            ),
            `${isZh ? "用户修改要求：" : "Requested changes:"}\n${effectivePrompt}`,
          ].join("\n\n")
        : "";
      const executionPrompt = hasElementTargets
        ? `${elementContextBlock}${attachmentFiles.length > 0 ? bn().prompts.webKeepUpstream : ""}`
        : presentationTask
          ? `${presentationTask.agentPrompt}${attachmentFiles.length > 0 ? bn().prompts.pptKeepUpstream : ""}`
          : `${webpageTask!.agentPrompt}${attachmentFiles.length > 0 ? bn().prompts.webKeepUpstream : ""}`;
      const linkedDesignSystemId = linkedAttachments
        .map((att) => /^inputs\/design-systems\/(.+)-DESIGN\.md$/i.exec(att.path)?.[1]?.trim())
        .find((id): id is string => Boolean(id));
      const resolvedDesignSystemId =
        (isPresentation ? presentationTask?.designSystemId : webpageTask?.designSystemId) ||
        linkedDesignSystemId;
      const upstreamCardIds = Array.from(
        new Set(
          [
            ...(shouldSpawnDerived ? [node.id] : []),
            ...linkedAttachments.map((att) => att.sourceNodeId),
          ].filter((id): id is string => typeof id === "string" && id.trim().length > 0),
        ),
      );
      await submitAgentTask(
        executionPrompt,
        {
          kind: "instruction-card",
          title: hasElementTargets
            ? bn().actions.webAskAi
            : isPresentation
              ? bn().actions.generatePpt
              : bn().actions.generateWeb,
          visiblePrompt: hasElementTargets
            ? `${attachedElements.map(formatElementChipLabel).join(" · ")} — ${effectivePrompt}`
            : isPresentation
              ? presentationTask?.visiblePrompt
              : webpageTask?.visiblePrompt,
          canvasArtifactGeneration: {
            requestId,
            nodeId: targetNodeId,
            format,
            outputPath,
            ...(previewPath && previewPath !== outputPath ? { sourcePath: previewPath } : {}),
            ...(upstreamCardIds.length > 0 ? { upstreamCardIds } : {}),
          },
          ...(webpageTask && !hasElementTargets ? { skillIds: webpageTask.skillIds } : {}),
          taskContext: {
            targetLabel: isPresentation ? bn().labels.pptCard : bn().labels.webCard,
            baseVersionKind: "target-snapshot",
            baseVersionSource: JSON.stringify({
              text: promptText,
              format,
              options: isPresentation ? presentationOptions : webpageOptions,
              attachments: linkedAttachments.map((attachment) => ({
                name: attachment.name,
                path: attachment.path,
              })),
            }),
          },
          ...(resolvedDesignSystemId ? { designSystemId: resolvedDesignSystemId } : {}),
        },
        attachmentFiles,
      );
      if (hasElementTargets) setAttachedElements([]);
    } catch (error) {
      const failedGen = {
        requestId,
        status: "failed" as const,
        error: error instanceof Error ? error.message : bn().errors.startFailed,
      };
      if (shouldSpawnDerived && onPatchById) {
        onPatchById(targetNodeId, { generation: failedGen });
      } else {
        onGeneration(failedGen);
      }
    } finally {
      setBusy(false);
    }
  }

  const lastStreamHeightPatchAtRef = React.useRef(0);
  const hasMeasuredContentSizeRef = React.useRef(false);
  const wasRunningForHeightRef = React.useRef(running);
  const applyMeasuredContentSize = React.useCallback(
    (nextWidth: number, nextHeight: number) => {
      const safeWidth =
        viewportPreset === "desktop" && nextWidth >= 320 ? Math.round(nextWidth) : viewportWidth;
      const safeHeight = Math.max(240, Math.round(nextHeight));
      hasMeasuredContentSizeRef.current = true;
      setContentSize((prev) =>
        prev.width === safeWidth && Math.abs(prev.height - safeHeight) <= 4
          ? prev
          : { width: safeWidth, height: safeHeight },
      );
      onNaturalSizeChange?.({ width: safeWidth, height: safeHeight });
      onNaturalHeightChange?.(safeHeight);
      if (isPresentation) return;
      if (running && !showProgressiveStream) return;
      const targetHeight = computeWebpageCardHeight({
        cardWidth,
        viewportPreset,
        naturalHeight: safeHeight,
        designWidth: safeWidth,
        collapsed: node.contentCollapsed,
      });
      const currentHeight = node.height || HTML_PAGE_CARD_SIZE.height;
      if (running) {
        // Grow monotonically while streaming so stripped-script frames never ratchet the card
        // shorter mid-stream and bounce back once final scripts/fonts execute.
        if (targetHeight <= currentHeight + 24) return;
        const now = Date.now();
        if (now - lastStreamHeightPatchAtRef.current < 400) return;
        lastStreamHeightPatchAtRef.current = now;
        onPatch({ height: targetHeight });
        return;
      }
      if (manualHeightLockedRef?.current) return;
      if (Math.abs(currentHeight - targetHeight) > 16) {
        onPatch({ height: targetHeight });
      }
    },
    [
      isPresentation,
      running,
      showProgressiveStream,
      cardWidth,
      viewportPreset,
      viewportWidth,
      node.contentCollapsed,
      node.height,
      onPatch,
      onNaturalSizeChange,
      onNaturalHeightChange,
      manualHeightLockedRef,
    ],
  );
  // Once generation / auto-polish finishes (`running: true -> false`), reconcile any
  // inflated mid-stream card height down to the final settled content/thumbnail height.
  React.useEffect(() => {
    const wasRunning = wasRunningForHeightRef.current;
    wasRunningForHeightRef.current = running;
    if (
      !wasRunning ||
      running ||
      isPresentation ||
      !hasMeasuredContentSizeRef.current ||
      manualHeightLockedRef?.current
    ) {
      return;
    }
    const targetHeight = computeWebpageCardHeight({
      cardWidth,
      viewportPreset,
      naturalHeight: contentSize.height,
      designWidth: effectiveViewportWidth,
      collapsed: node.contentCollapsed,
    });
    const currentHeight = node.height || HTML_PAGE_CARD_SIZE.height;
    if (Math.abs(currentHeight - targetHeight) > 16) {
      onPatch({ height: targetHeight });
    }
  }, [
    running,
    isPresentation,
    cardWidth,
    viewportPreset,
    contentSize.height,
    effectiveViewportWidth,
    node.contentCollapsed,
    node.height,
    onPatch,
    manualHeightLockedRef,
  ]);
  const handleContentSizeChange = React.useCallback(
    (next: { width: number; height: number }) => {
      applyMeasuredContentSize(next.width, next.height);
    },
    [applyMeasuredContentSize],
  );
  const handleContentHeightChange = React.useCallback(
    (measured: number) => {
      applyMeasuredContentSize(effectiveViewportWidth, measured);
    },
    [applyMeasuredContentSize, effectiveViewportWidth],
  );

  const handleToggleViewport = React.useCallback(
    (nextPreset: WebpageViewportPreset) => {
      if (nextPreset === viewportPreset) return;
      const nextWidth =
        nextPreset === "mobile" ? 390 : nextPreset === "tablet" ? 520 : HTML_PAGE_CARD_SIZE.width;
      const nextDesignWidth =
        nextPreset === "desktop" && figmaSource?.frameSize?.width
          ? figmaSource.frameSize.width
          : WEBPAGE_VIEWPORT_WIDTHS[nextPreset];
      const nextHeight = computeWebpageCardHeight({
        cardWidth: nextWidth,
        viewportPreset: nextPreset,
        naturalHeight,
        designWidth: nextDesignWidth,
        collapsed: node.contentCollapsed,
      });
      if (manualHeightLockedRef) manualHeightLockedRef.current = false;
      onPatch({ viewportPreset: nextPreset, width: nextWidth, height: nextHeight });
    },
    [
      viewportPreset,
      naturalHeight,
      node.contentCollapsed,
      figmaSource?.frameSize?.width,
      onPatch,
      manualHeightLockedRef,
    ],
  );

  const handleAttachElementToComposer = React.useCallback(
    (anchor: WebpageElementAnchor) => {
      pageInlineEditor.captureSelection();
      setAttachedElements((prev) =>
        prev.some((item) => item.selector === anchor.selector)
          ? prev.map((item) => (item.selector === anchor.selector ? anchor : item))
          : [...prev, anchor],
      );
      requestAnimationFrame(() => pageInlineEditor.editorRef.current?.focus());
    },
    [pageInlineEditor],
  );

  const handleToggleCollapse = React.useCallback(() => {
    const nextCollapsed = !node.contentCollapsed;
    const nextHeight = computeWebpageCardHeight({
      cardWidth,
      viewportPreset,
      naturalHeight,
      designWidth: effectiveViewportWidth,
      collapsed: nextCollapsed,
    });
    if (manualHeightLockedRef) manualHeightLockedRef.current = false;
    onPatch({ contentCollapsed: nextCollapsed, height: nextHeight });
  }, [
    node.contentCollapsed,
    cardWidth,
    viewportPreset,
    naturalHeight,
    effectiveViewportWidth,
    onPatch,
    manualHeightLockedRef,
  ]);

  const handlePersistHtml = React.useCallback(
    async (html: string, notify = false) => {
      if (!previewPath || !uiHost?.writeWebPageFile) return;
      await uiHost.writeWebPageFile({ path: previewPath, html, notify });
    },
    [previewPath, uiHost],
  );

  const handleSelectArtifactVersion = React.useCallback(
    async (entry: { readonly id: string; readonly projectFilePath: string }) => {
      if (!previewPath || restoringVersionId) return;
      setRestoringVersionId(entry.id);
      try {
        const res = await fetch(projectFileUrl(entry.projectFilePath), {
          cache: "no-store",
          credentials: "include",
        });
        if (!res.ok) return;
        const html = await res.text();
        if (!html.trim()) return;
        if (uiHost?.writeWebPageFile) {
          await uiHost.writeWebPageFile({ path: previewPath, html, notify: true });
        } else {
          await projectFetch("/files", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ path: previewPath, text: html }),
          });
        }
        onPatch?.({ activeVersionId: entry.id });
        if (manualHeightLockedRef) manualHeightLockedRef.current = false;
        setFilePreviewRevision((revision) => revision + 1);
        emitLoomCanvasEvent(isPresentation ? "loom:presentation-saved" : "loom:webpage-saved", {
          path: previewPath,
        });
        setVersionMenuOpen(false);
      } catch {
        // Non-blocking: ignore transient restore errors.
      } finally {
        setRestoringVersionId(null);
      }
    },
    [isPresentation, onPatch, previewPath, restoringVersionId, uiHost],
  );

  const handleUndoDirectEdit = React.useCallback(async () => {
    const doc = previewFrameRef.current?.contentDocument;
    if (!doc || !previewPath || !historyRef.current.canUndo) return;
    const previous = historyRef.current.undo(serializeDocumentHtml(doc));
    if (!previous) return;
    setHistoryTick((tick) => tick + 1);
    try {
      await handlePersistHtml(previous, true);
      setFilePreviewRevision((revision) => revision + 1);
    } catch {
      /* ignore save error */
    }
  }, [previewPath, handlePersistHtml]);

  const handleSubmitElementAi = React.useCallback(
    async (input: {
      agentPrompt: string;
      visiblePrompt: string;
      anchor: import("./webpage-dom-editor").WebpageElementAnchor;
    }) => {
      if (!previewPath || running) return;
      const requestId = globalThis.crypto.randomUUID();
      onGeneration({ requestId, status: "running", previewPath });
      setBusy(true);
      try {
        await submitAgentTask(input.agentPrompt, {
          kind: "instruction-card",
          title: bn().actions.webAskAi,
          visiblePrompt: input.visiblePrompt,
          canvasArtifactGeneration: { requestId, nodeId: node.id, format, outputPath: previewPath },
          taskContext: {
            targetLabel: `${bn().labels.webCard} · ${input.anchor.selector}`,
            baseVersionKind: "target-snapshot",
            baseVersionSource: JSON.stringify({
              selector: input.anchor.selector,
              kind: input.anchor.kind,
              path: previewPath,
            }),
          },
        });
      } catch (error) {
        onGeneration({
          requestId,
          status: "failed",
          error: error instanceof Error ? error.message : bn().errors.startFailed,
        });
      } finally {
        setBusy(false);
      }
    },
    [previewPath, running, onGeneration, node.id, format],
  );

  const handleExtractImageToCanvas = React.useCallback(
    (src: string, label: string) => {
      if (!onAddConnectedNode) return;
      onAddConnectedNode("image", {
        x: node.x,
        y: node.y,
        width: cardWidth,
        height: cardHeight,
        prompt: isZh
          ? `参考网页图片（${label}）：${src}`
          : `Reference webpage image (${label}): ${src}`,
        skipSourceContext: true,
      });
    },
    [onAddConnectedNode, node.x, node.y, cardWidth, cardHeight, isZh],
  );

  const handleSpawnImageGenerator = React.useCallback(
    async (anchor: WebpageElementAnchor) => {
      if (!onAddConnectedNode) return;
      let attachments: Array<{ name: string; path: string; size: number; mimeType: string }> = [];
      if (anchor.imageSrc && onUploadReference) {
        const refFile = await imageSrcToUploadFile(
          anchor.imageSrc,
          `${node.title || "webpage"}-img.png`,
        );
        if (refFile) {
          try {
            const uploaded = await onUploadReference(refFile);
            if (uploaded?.path) {
              attachments = [
                {
                  name: refFile.name,
                  path: uploaded.path,
                  size: refFile.size,
                  mimeType: refFile.type || "image/png",
                },
              ];
            }
          } catch {
            /* continue spawning image card even if reference upload fails */
          }
        }
      }
      const matchedRatio = matchClosestImageRatio(anchor.aspectWidth, anchor.aspectHeight);
      const imageNodeId = onAddConnectedNode("image", {
        x: node.x,
        y: node.y,
        width: cardWidth,
        height: cardHeight,
        attachments,
        imageRatio: matchedRatio,
        skipSourceContext: true,
      });
      if (typeof imageNodeId === "string" && imageNodeId) {
        const existing = node.webpageImageBindings ?? [];
        const nextBindings = [
          ...existing.filter((item) => item.imageNodeId !== imageNodeId),
          {
            imageNodeId,
            selector: anchor.selector,
            ...(anchor.imageSrc ? { originalSrc: anchor.imageSrc } : {}),
          },
        ];
        onPatch({ webpageImageBindings: nextBindings });
        onSelect?.(imageNodeId);
      }
    },
    [
      onAddConnectedNode,
      onUploadReference,
      node.title,
      node.x,
      node.y,
      node.webpageImageBindings,
      cardWidth,
      cardHeight,
      onPatch,
      onSelect,
    ],
  );

  const backfillingKeysRef = React.useRef<Set<string>>(new Set());
  React.useEffect(() => {
    if (isPresentation || !previewPath || !uiHost?.writeWebPageFile) return;
    const bindings = node.webpageImageBindings;
    if (!bindings?.length || !canvasMediaResources?.length) return;

    const pendingUpdates = bindings.flatMap((binding) => {
      const produced = canvasMediaResources
        .filter(
          (item) =>
            item.kind === "image" &&
            item.sourceInstanceId === binding.imageNodeId &&
            Boolean(item.path),
        )
        .at(-1);
      if (!produced?.path || produced.path === binding.appliedImagePath) return [];
      const lockKey = `${binding.imageNodeId}:${produced.path}`;
      if (backfillingKeysRef.current.has(lockKey)) return [];
      return [{ binding, produced, lockKey }];
    });
    if (pendingUpdates.length === 0) return;

    let cancelled = false;
    void (async () => {
      let nextBindings = bindings;
      let mutated = false;
      for (const { binding, produced, lockKey } of pendingUpdates) {
        backfillingKeysRef.current.add(lockKey);
        try {
          // Always resolve via canonical projectFileUrl(path) so the iframe can load the image on the same route.
          const nextSrc = produced.path ? projectFileUrl(produced.path) : produced.src || "";
          const doc = previewFrameRef.current?.contentDocument;
          const liveEl = doc?.querySelector(binding.selector) ?? null;
          const liveImgSrc =
            liveEl instanceof HTMLImageElement
              ? liveEl.getAttribute("src") || liveEl.src || undefined
              : undefined;
          const effectiveOriginalSrc = binding.originalSrc || liveImgSrc;
          let updatedHtml: string | null = null;
          let updatedSelector = binding.selector;

          // Prefer patching canonical raw HTML first so JS-rendered images (`<script>` asset maps)
          // update cleanly without baking live-DOM mutations back into static HTML.
          if (previewUrl) {
            const rawHtml = await fetch(previewUrl, { cache: "no-store" })
              .then((res) => (res.ok ? res.text() : ""))
              .catch(() => "");
            if (rawHtml) {
              updatedHtml = replaceHtmlImageBySelectorOrSrc(rawHtml, {
                selector: binding.selector,
                originalSrc: effectiveOriginalSrc,
                nextSrc,
              });
            }
          }
          if (!updatedHtml && doc && liveEl) {
            const parentEl = liveEl.parentElement;
            const childIndex = parentEl ? Array.from(parentEl.children).indexOf(liveEl) : -1;
            if (applyImageReplace(liveEl, nextSrc, produced.name)) {
              const replacement =
                parentEl && childIndex >= 0 ? parentEl.children[childIndex] : liveEl;
              if (replacement && replacement !== liveEl) {
                replacement.setAttribute("data-loom-slot", binding.imageNodeId);
                updatedSelector = `[data-loom-slot="${binding.imageNodeId}"]`;
              }
              updatedHtml = serializeDocumentHtml(doc);
            }
          }
          if (updatedHtml && !cancelled) {
            const mutatedLiveDom = Boolean(
              doc && liveEl && applyImageReplace(liveEl, nextSrc, produced.name),
            );
            await uiHost.writeWebPageFile!({
              path: previewPath,
              html: updatedHtml,
              notify: !mutatedLiveDom,
            });
            nextBindings = nextBindings.map((item) =>
              item.imageNodeId === binding.imageNodeId
                ? {
                    ...item,
                    selector: updatedSelector,
                    originalSrc: nextSrc,
                    appliedImagePath: produced.path,
                  }
                : item,
            );
            mutated = true;
          }
        } catch {
          backfillingKeysRef.current.delete(lockKey);
        }
      }
      if (mutated && !cancelled) {
        onPatch({ webpageImageBindings: nextBindings });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    isPresentation,
    previewPath,
    previewUrl,
    node.webpageImageBindings,
    canvasMediaResources,
    uiHost,
    onPatch,
  ]);

  // Only enable raw iframe pointer events in interact mode or active inline text editing
  // so wheel/trackpad panning over the card flows natively to the canvas in select mode.
  const allowWebPointerEvents =
    !isPresentation &&
    isSoleSelected &&
    previewReady &&
    (interactionMode === "interact" || inlineTextEditing);
  const isLongWebpage =
    !isPresentation && previewReady && naturalHeight > WEBPAGE_LONG_PAGE_THRESHOLD;
  const canvasImageChoices = React.useMemo(
    () => (canvasMediaResources || []).filter((item) => item.kind === "image"),
    [canvasMediaResources],
  );

  return (
    <>
      <div
        style={{ display: "contents" }}
        onDoubleClick={(event) => {
          if (detailBlocked) {
            if (showProgressiveStream) {
              event.stopPropagation();
              setStreamingClickHint(true);
            }
            return;
          }
          if (!isPresentation && isSoleSelected && previewReady) return;
          event.stopPropagation();
          void openHtmlDetail(isPresentation ? "presentation" : "web");
        }}
      >
        <CanvasOutputFrame
          state={
            running
              ? "generating"
              : failed
                ? "failed"
                : previewReady || showHandoffBackdrop
                  ? "preview"
                  : "empty"
          }
          hasContent={previewReady && !showProgressiveStream}
          generatingLabel={progressDetail}
          streaming={showProgressiveStream || polishingStatus?.phase === "working"}
        >
          {showProgressiveStream || previewReady || showHandoffBackdrop ? (
            <>
              {(showProgressiveStream || showHandoffBackdrop) &&
              (showProgressiveStream ? activeStreamSnapshot : handoffStream) ? (
                <ProgressiveWebpagePreview
                  html={(showProgressiveStream ? activeStreamSnapshot : handoffStream)!.html}
                  imageSlots={
                    (showProgressiveStream ? activeStreamSnapshot : handoffStream)!.imageSlots
                  }
                  title={node.title}
                  presentation={isPresentation}
                  viewportWidth={viewportWidth}
                  onContentHeightChange={
                    showProgressiveStream && !isPresentation ? handleContentHeightChange : undefined
                  }
                />
              ) : null}
              {showProgressiveStream ? (
                <div
                  className="basic-output-stream-pill nodrag nopan"
                  data-hint={streamingClickHint ? "true" : undefined}
                  role="status"
                  aria-live="polite"
                >
                  <span className="basic-output-stream-dot" aria-hidden="true" />
                  <span>
                    {streamingClickHint
                      ? isZh
                        ? "正在生成收尾，完成后即可进入详情"
                        : "Finishing up — detail view unlocks once ready"
                      : activeStreamSnapshot?.statusText ||
                        progressDetail ||
                        (isZh ? "实时生成中…" : "Generating live…")}
                  </span>
                </div>
              ) : (
                <>
                  {previewReady ? (
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        ...(showHandoffBackdrop
                          ? { opacity: 0, pointerEvents: "none" as const }
                          : {}),
                      }}
                    >
                      {uiHost?.renderArtifactPreview ? (
                        uiHost.renderArtifactPreview({
                          src: previewSrc,
                          title: node.title,
                          presentation: isPresentation,
                          detail,
                          nearby,
                          active,
                          viewportWidth: isPresentation ? undefined : viewportWidth,
                          ...(figmaIntrinsicSize ? { intrinsicSize: figmaIntrinsicSize } : {}),
                          allowPointerEvents: allowWebPointerEvents,
                          onContentSizeChange: isPresentation ? undefined : handleContentSizeChange,
                          onContentHeightChange: isPresentation
                            ? undefined
                            : handleContentHeightChange,
                          onVisualReady: handlePreviewVisualReady,
                          onFrameReady: preparePreviewFrame,
                        })
                      ) : nearby && detail ? (
                        <iframe
                          ref={previewFrameRef}
                          key={`${previewPath}:${previewRevision}`}
                          className="basic-output-live-preview nodrag nopan"
                          style={{ pointerEvents: allowWebPointerEvents ? "auto" : "none" }}
                          src={previewSrc}
                          title={
                            isPresentation ? bn().panels.pptLivePreview : bn().panels.webLivePreview
                          }
                          sandbox="allow-scripts allow-same-origin"
                          onLoad={(event) => {
                            preparePreviewFrame(event.currentTarget);
                            handlePreviewVisualReady();
                          }}
                        />
                      ) : (
                        <div className="canvas-static-preview" data-canvas-preview="static">
                          {nearby && uiHost?.renderArtifactThumbnail ? (
                            uiHost.renderArtifactThumbnail({
                              src: previewSrc,
                              title: node.title,
                              presentation: isPresentation,
                            })
                          ) : (
                            <span>{node.title || (isPresentation ? "PPT" : bn().labels.web)}</span>
                          )}
                        </div>
                      )}
                    </div>
                  ) : null}
                  {figmaSyncing ? (
                    <div
                      className="basic-output-stream-pill nodrag nopan"
                      role="status"
                      aria-live="polite"
                    >
                      <span className="basic-output-stream-dot" aria-hidden="true" />
                      <span>{isZh ? "正在同步 Figma 最新稿…" : "Syncing latest from Figma…"}</span>
                    </div>
                  ) : polishingStatus ? (
                    <div
                      className={`basic-output-stream-pill${polishingStatus.phase === "done" ? " is-done" : ""} nodrag nopan`}
                      data-polish-phase={polishingStatus.phase}
                      role="status"
                      aria-live="polite"
                    >
                      {polishingStatus.phase === "done" ? (
                        <Check size={12.5} strokeWidth={2.2} aria-hidden="true" />
                      ) : (
                        <span className="basic-output-stream-dot" aria-hidden="true" />
                      )}
                      <span>{polishingStatus.text}</span>
                    </div>
                  ) : justFinished ? (
                    <div
                      className="basic-output-stream-pill is-done nodrag nopan"
                      role="status"
                      aria-live="polite"
                    >
                      <Check size={12.5} strokeWidth={2.2} aria-hidden="true" />
                      <span>{isZh ? "已生成" : "Ready"}</span>
                    </div>
                  ) : isSoleSelected && isLongWebpage ? (
                    <button
                      type="button"
                      className="basic-output-fold-toggle nodrag nopan"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={handleToggleCollapse}
                    >
                      {node.contentCollapsed ? (
                        <Maximize2 size={13} strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <Minimize2 size={13} strokeWidth={1.75} aria-hidden="true" />
                      )}
                      <span>
                        {node.contentCollapsed
                          ? bn().actions.webExpandFullPage
                          : bn().actions.webCollapseFold}
                      </span>
                    </button>
                  ) : null}
                  {isPresentation && isSoleSelected && (
                    <div
                      className="basic-output-preview-nav nodrag nopan"
                      aria-label={bn().panels.pptPager}
                      onPointerDown={(event) => event.stopPropagation()}
                    >
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={bn().actions.prevSlide}
                        onClick={() => stepPreview("previous")}
                      >
                        <ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={bn().actions.nextSlide}
                        onClick={() => stepPreview("next")}
                      >
                        <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                  {failed ? (
                    <CanvasFailedState
                      compact
                      kind={isPresentation ? "presentation" : "page"}
                      error={generationError}
                      onRetry={() => {
                        void submit({ useSavedPrompt: true });
                      }}
                    />
                  ) : null}
                </>
              )}
            </>
          ) : running ? (
            <>
              <CanvasOutputStatus detail={liveStream?.statusText || progressDetail} />
              <div
                className="basic-output-stream-pill nodrag nopan"
                role="status"
                aria-live="polite"
              >
                <span className="basic-output-stream-dot" aria-hidden="true" />
                <span>{liveStream?.statusText || progressDetail || bn().status.generating}</span>
              </div>
            </>
          ) : awaitingConfirmation ? (
            <div
              className="basic-output-checkpoint nodrag nopan"
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                height: "100%",
                padding: "24px 20px",
                textAlign: "center",
                gap: 10,
              }}
            >
              <OutputIcon format={format} size={22} />
              <strong style={{ fontSize: 14, fontWeight: 600 }}>
                {isZh ? "蓝图与规范已就绪" : "Blueprint & spec ready"}
              </strong>
              <span style={{ fontSize: 12, opacity: 0.72, maxWidth: 280, lineHeight: 1.5 }}>
                {node.generation?.detail ||
                  (isZh
                    ? "可直接编辑或删改左侧过程卡，满意后一键按你的版本生成"
                    : "Edit upstream cards on the left if needed, then continue generation")}
              </span>
              <Button
                variant="default"
                size="sm"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  void submit({ useSavedPrompt: true });
                }}
              >
                {isZh ? "按左侧蓝图继续生成" : "Continue from blueprint"}
              </Button>
            </div>
          ) : failed ? (
            <CanvasFailedState
              kind={isPresentation ? "presentation" : "page"}
              error={generationError}
              onRetry={() => {
                void submit({ useSavedPrompt: true });
              }}
            />
          ) : previewStatus === "loading" ? (
            <div
              className="basic-output-loading-skeleton"
              data-testid="canvas-preview-loading"
              aria-busy="true"
              aria-label={isZh ? "正在加载预览" : "Loading preview"}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 12,
                padding: 24,
                height: "100%",
                boxSizing: "border-box",
                background: "var(--openbot-bg-surface, #ffffff)",
              }}
            >
              <div
                style={{
                  width: "42%",
                  height: 14,
                  borderRadius: 7,
                  background: "var(--openbot-border-subtle, #e2e8f0)",
                }}
              />
              <div
                style={{
                  width: "100%",
                  height: "42%",
                  borderRadius: 12,
                  background: "var(--openbot-bg-grouped, #f1f5f9)",
                }}
              />
              <div
                style={{
                  width: "76%",
                  height: 10,
                  borderRadius: 5,
                  background: "var(--openbot-border-subtle, #e2e8f0)",
                }}
              />
            </div>
          ) : previewStatus === "missing" ? (
            <div
              className="basic-output-missing-file nodrag nopan"
              data-testid="canvas-preview-missing"
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                height: "100%",
                padding: "24px 20px",
                textAlign: "center",
                gap: 10,
              }}
            >
              <OutputIcon format={format} size={22} />
              <strong style={{ fontSize: 13.5, fontWeight: 600 }}>
                {isZh ? "文件不存在或已被移动" : "File not found or moved"}
              </strong>
              <span style={{ fontSize: 12, opacity: 0.7, maxWidth: 260, lineHeight: 1.5 }}>
                {previewPath}
              </span>
              <Button
                variant="outline"
                size="sm"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  setProbeNonce((n) => n + 1);
                  void probeRef.current();
                }}
              >
                {isZh ? "重试加载" : "Retry"}
              </Button>
            </div>
          ) : (
            <CanvasEmptyCardSurface
              icon={<OutputIcon format={format} size={22} />}
              hint={
                isPresentation
                  ? isZh
                    ? "进入详情逐页制作，或在下方让 AI 生成演示文稿"
                    : "Open detail to edit slides, or generate with AI below"
                  : isZh
                    ? "进入详情可视化精修，或在下方让 AI 生成网页"
                    : "Open detail for visual editing, or generate with AI below"
              }
              onDoubleClick={(event) => {
                event.stopPropagation();
                if (!openingDetail) void openHtmlDetail(isPresentation ? "presentation" : "web");
              }}
            />
          )}
        </CanvasOutputFrame>
      </div>
      {!isPresentation && previewPath && (
        <WebpageDirectEditor
          active={Boolean(isSoleSelected && previewReady && !running)}
          mode={interactionMode}
          frameRef={previewFrameRef}
          previewPath={previewPath}
          viewportWidth={effectiveViewportWidth}
          cardWidth={cardWidth}
          cardHeight={cardHeight}
          history={historyRef.current}
          canvasImages={canvasImageChoices}
          onHistoryChange={() => setHistoryTick((tick) => tick + 1)}
          onEditingTextChange={setInlineTextEditing}
          onPersistHtml={(html) => handlePersistHtml(html, false)}
          onUploadImage={onUploadReference}
          onAttachElementToComposer={handleAttachElementToComposer}
          onSpawnImageGenerator={handleSpawnImageGenerator}
          onSubmitElementAi={handleSubmitElementAi}
          onExtractImageToCanvas={handleExtractImageToCanvas}
        />
      )}
      {isSoleSelected && (previewReady || (!running && !failed)) && (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label={isPresentation ? bn().panels.pptActions : bn().panels.webActions}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {!isPresentation && previewReady && (
            <>
              <div
                className="basic-output-mode-switch"
                role="group"
                aria-label={bn().panels.webActions}
              >
                <button
                  type="button"
                  className={`loom-tooltip ${interactionMode === "select" ? "is-active" : ""}`}
                  data-tooltip={bn().actions.webSelectModeTip}
                  aria-pressed={interactionMode === "select"}
                  onClick={() => setInteractionMode("select")}
                >
                  <MousePointer2 size={13} strokeWidth={1.75} aria-hidden="true" />
                  <span>{bn().actions.webSelectMode}</span>
                </button>
                <button
                  type="button"
                  className={`loom-tooltip ${interactionMode === "interact" ? "is-active" : ""}`}
                  data-tooltip={bn().actions.webInteractModeTip}
                  aria-pressed={interactionMode === "interact"}
                  onClick={() => setInteractionMode("interact")}
                >
                  <Pointer size={13} strokeWidth={1.75} aria-hidden="true" />
                  <span>{bn().actions.webInteractMode}</span>
                </button>
              </div>
              <span className="basic-output-primary-divider" aria-hidden="true" />
              <div className="basic-output-mode-switch" role="group" aria-label="Viewport">
                <button
                  type="button"
                  className={`is-icon loom-tooltip ${viewportPreset === "desktop" ? "is-active" : ""}`}
                  data-tooltip={bn().actions.webDesktopViewport}
                  aria-label={bn().actions.webDesktopViewport}
                  aria-pressed={viewportPreset === "desktop"}
                  onClick={() => handleToggleViewport("desktop")}
                >
                  <Monitor size={13.5} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`is-icon loom-tooltip ${viewportPreset === "tablet" ? "is-active" : ""}`}
                  data-tooltip={bn().actions.webTabletViewport}
                  aria-label={bn().actions.webTabletViewport}
                  aria-pressed={viewportPreset === "tablet"}
                  onClick={() => handleToggleViewport("tablet")}
                >
                  <Tablet size={13.5} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`is-icon loom-tooltip ${viewportPreset === "mobile" ? "is-active" : ""}`}
                  data-tooltip={bn().actions.webMobileViewport}
                  aria-label={bn().actions.webMobileViewport}
                  aria-pressed={viewportPreset === "mobile"}
                  onClick={() => handleToggleViewport("mobile")}
                >
                  <Smartphone size={13.5} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
              {historyRef.current.canUndo && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="loom-tooltip"
                  data-tooltip={bn().actions.webUndo}
                  aria-label={bn().actions.webUndo}
                  onClick={() => {
                    void handleUndoDirectEdit();
                  }}
                >
                  <Undo2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
                </Button>
              )}
              <span className="basic-output-primary-divider" aria-hidden="true" />
            </>
          )}
          <Button
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip={isPresentation ? bn().actions.editPpt : bn().actions.openDetail}
            disabled={openingDetail}
            aria-label={isPresentation ? bn().actions.editPpt : bn().actions.openDetail}
            onClick={() => {
              void openHtmlDetail(isPresentation ? "presentation" : "web");
            }}
          >
            <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
            <span>{isPresentation ? bn().actions.editPpt : bn().actions.openDetail}</span>
          </Button>
          {previewReady && structuredVersions.length >= 2 && activeArtifactVersion ? (
            <>
              <span className="basic-output-primary-divider" aria-hidden="true" />
              <div className="basic-output-version-wrap">
                <button
                  type="button"
                  className="basic-output-version-trigger loom-tooltip"
                  data-tooltip={isZh ? "切换/回退历史版本" : "Switch or restore version"}
                  aria-label={isZh ? "版本历史" : "Version history"}
                  aria-expanded={versionMenuOpen}
                  aria-haspopup="menu"
                  disabled={Boolean(restoringVersionId)}
                  onClick={() => {
                    setVersionMenuOpen((open) => !open);
                  }}
                >
                  <History size={13.5} strokeWidth={1.75} aria-hidden="true" />
                  <span>v{activeArtifactVersion.version}</span>
                  <ChevronDown size={12} strokeWidth={1.75} aria-hidden="true" />
                </button>
                {versionMenuOpen ? (
                  <div
                    className="basic-output-version-menu nodrag nopan nowheel"
                    role="menu"
                    aria-label={isZh ? "历史版本列表" : "Artifact versions"}
                    onWheel={(event) => event.stopPropagation()}
                  >
                    {[...structuredVersions].reverse().map((entry) => {
                      const isCurrent = entry.id === activeArtifactVersion.id;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isCurrent}
                          className={`basic-output-version-item${isCurrent ? " is-active" : ""}`}
                          disabled={Boolean(restoringVersionId)}
                          onClick={() => {
                            if (isCurrent) {
                              setVersionMenuOpen(false);
                              return;
                            }
                            void handleSelectArtifactVersion(entry);
                          }}
                        >
                          <span className="basic-output-version-meta">
                            <span className="basic-output-version-title">
                              v{entry.version} · {entry.label}
                            </span>
                            {entry.summary ? (
                              <span className="basic-output-version-summary">{entry.summary}</span>
                            ) : null}
                          </span>
                          {isCurrent ? (
                            <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
          <span className="basic-output-primary-divider" aria-hidden="true" />
          {!isPresentation && previewReady && figmaSource ? (
            <>
              {figmaSyncUrl && uiHost?.importFigmaUrl ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="loom-tooltip"
                  data-testid="figma-card-sync-latest"
                  data-tooltip={isZh ? "同步 Figma 最新稿" : "Sync latest from Figma"}
                  aria-label={isZh ? "同步 Figma 最新稿" : "Sync latest from Figma"}
                  disabled={figmaSyncing || running}
                  onClick={() => {
                    void handleSyncFigmaLatest();
                  }}
                >
                  <RefreshCw
                    size={14.5}
                    strokeWidth={1.75}
                    className={figmaSyncing ? "animate-spin" : undefined}
                    aria-hidden="true"
                  />
                </Button>
              ) : null}
              {uiHost?.importDesignSystemMarkdown ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="loom-tooltip"
                  data-testid="figma-card-save-design-system"
                  data-tooltip={
                    figmaSavedDs
                      ? isZh
                        ? "已存为设计规范"
                        : "Saved to Design Systems"
                      : isZh
                        ? "提取为设计规范 (DESIGN.md)"
                        : "Save as Design System (DESIGN.md)"
                  }
                  aria-label={isZh ? "提取为设计规范" : "Save as Design System"}
                  disabled={figmaSavingDs}
                  onClick={() => {
                    void handleSaveFigmaDesignSystem();
                  }}
                >
                  {figmaSavedDs ? (
                    <Check size={14.5} strokeWidth={2.2} aria-hidden="true" />
                  ) : (
                    <Palette size={14.5} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </Button>
              ) : null}
              <span className="basic-output-primary-divider" aria-hidden="true" />
            </>
          ) : null}
          <CanvasSendToChatButton node={node} />
          {!isPresentation && previewReady && uiHost?.copyWebpageToFigma ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="loom-tooltip"
              data-testid="webpage-copy-to-figma"
              data-tooltip={
                figmaCopied
                  ? isZh
                    ? "已复制到剪贴板，去 Figma 按 ⌘V 粘贴"
                    : "Copied to clipboard. Press ⌘V in Figma."
                  : isZh
                    ? "复制到 Figma（按 ⌘V 粘贴为可编辑图层）"
                    : "Copy to Figma (press ⌘V to paste editable layers)"
              }
              aria-label={isZh ? "复制到 Figma" : "Copy to Figma"}
              disabled={figmaCopying || running}
              onClick={() => {
                void handleCopyWebpageToFigma();
              }}
            >
              {figmaCopying ? (
                <RefreshCw
                  size={14.5}
                  strokeWidth={1.75}
                  className="animate-spin"
                  aria-hidden="true"
                />
              ) : figmaCopied ? (
                <Check size={14.5} strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <svg
                  width={14.5}
                  height={14.5}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.75}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 5.5A3.5 3.5 0 0 1 8.5 2H12v7H8.5A3.5 3.5 0 0 1 5 5.5z" />
                  <path d="M12 2h3.5a3.5 3.5 0 1 1 0 7H12V2z" />
                  <path d="M12 12.5a3.5 3.5 0 1 1 7 0 3.5 3.5 0 1 1-7 0z" />
                  <path d="M5 19.5A3.5 3.5 0 0 1 8.5 16H12v3.5a3.5 3.5 0 1 1-7 0z" />
                  <path d="M5 12.5A3.5 3.5 0 0 1 8.5 9H12v7H8.5A3.5 3.5 0 0 1 5 12.5z" />
                </svg>
              )}
            </Button>
          ) : null}
          {previewReady ? <CanvasSaveAssetButton nodeId={node.id} /> : null}
          {onDuplicate || onRemove ? (
            <>
              <span className="basic-output-primary-divider" aria-hidden="true" />
              <CanvasCardMoreMenu onDuplicate={onDuplicate} onRemove={onRemove} />
            </>
          ) : null}
        </div>
      )}
      {selected && (
        <CanvasCardComposer
          ownerId={node.id}
          variant="web"
          expanded={expanded}
          onToggleExpand={() => setExpanded((current) => !current)}
          className="basic-output-composer"
          dataActionUiId={
            isPresentation ? "presentation-generation-composer" : "webpage-generation-composer"
          }
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          topSlot={undefined}
          editor={
            <RichInlineSurface
              editorRef={pageInlineEditor.editorRef}
              value={pageInlineEditor.richValue}
              tokens={pageInlineEditor.tokens}
              maxLength={7500}
              disabled={running}
              className="loom-card-composer-editor"
              placeholder={
                previewReady && attachedElements.length === 0
                  ? isPresentation
                    ? bn().panels.pptFollowupPlaceholder
                    : bn().panels.webFollowupPlaceholder
                  : isPresentation
                    ? bn().panels.pptPromptPlaceholder
                    : bn().panels.webPromptPlaceholder
              }
              ariaLabel={isPresentation ? bn().panels.pptPrompt : bn().panels.webPrompt}
              onChange={pageInlineEditor.handleEditorChange}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void submit();
                }
              }}
              renderToken={(token, { focusCaret }) => {
                const element = elementByTokenId.get(token.id);
                if (element) {
                  return (
                    <RichInlinePillChip
                      label={formatElementChipLabel(element)}
                      icon={<MousePointer2 size={12.5} strokeWidth={1.85} />}
                      title={element.selector}
                      onFocusEdge={(side) =>
                        focusCaret(side === "before" ? token.start : token.end)
                      }
                      onRemove={
                        !running ? () => pageInlineEditor.removeItemById(token.id) : undefined
                      }
                      removeLabel={bn().actions.removeReference(element.selector)}
                    />
                  );
                }
                const attachment = attachmentByTokenId.get(token.id);
                if (!attachment) return null;
                const isLinkedEdge = Boolean(attachment.sourceNodeId);
                const canRemove = !running && !isLinkedEdge;
                if (attachment.mimeType.startsWith("image/")) {
                  const idx = pageInlineImageOrder.get(token.id);
                  const draggable = linkedAttachments.length > 1 && !running;
                  const chipTitle = [
                    attachment.name,
                    isLinkedEdge ? cr().linkedChipLockedHint : "",
                    draggable ? cr().dragToReorderInput : "",
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <RichInlineImageChip
                      src={projectFileUrl(attachment.path)}
                      alt={attachment.name}
                      badge={idx ? (isZh ? `图${idx}` : `Image${idx}`) : undefined}
                      title={chipTitle}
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
                        if (draggingAttachmentPath && draggingAttachmentPath !== attachment.path) {
                          handleSwapPageAttachments(draggingAttachmentPath, attachment.path);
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
                        canRemove ? () => pageInlineEditor.removeItemById(token.id) : undefined
                      }
                      removeLabel={bn().actions.removeReference(attachment.name)}
                    />
                  );
                }
                const isDesignSystem = /-DESIGN\.md$/i.test(attachment.path);
                return (
                  <RichInlinePillChip
                    label={attachment.name}
                    icon={
                      isDesignSystem ? (
                        <Palette size={13} strokeWidth={1.75} />
                      ) : isLinkedEdge ? (
                        <Link2 size={13} strokeWidth={1.75} />
                      ) : (
                        <FileText size={13} strokeWidth={1.75} />
                      )
                    }
                    title={
                      isLinkedEdge
                        ? `${attachment.name} · ${cr().linkedChipLockedHint}`
                        : attachment.name
                    }
                    onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                    onRemove={
                      canRemove ? () => pageInlineEditor.removeItemById(token.id) : undefined
                    }
                    removeLabel={bn().actions.removeReference(attachment.name)}
                  />
                );
              }}
            />
          }
          showAddButton
          addLabel={bn().actions.addReference}
          addDisabled={running || !uiHost?.selectTextReference}
          onAddPointerDown={() => pageInlineEditor.captureSelection()}
          onAdd={() => {
            cancelReference.current?.();
            cancelReference.current = uiHost?.selectTextReference?.(node.id);
          }}
          toolbarLeft={
            <PageGenerationOptionControls
              isPresentation={isPresentation}
              presentationOptions={presentationOptions}
              webpageOptions={webpageOptions}
              onPresentationOptionsChange={onPresentationOptionsChange}
              onWebpageOptionsChange={onWebpageOptionsChange}
            />
          }
          charCount={pageInlineEditor.visibleCharCount}
          maxLength={7500}
          submitDisabled={running || (!value.trim() && linkedAttachments.length === 0)}
          submitBusy={running}
          submitLabel={
            running
              ? bn().status.generating
              : isPresentation
                ? bn().actions.generatePpt
                : bn().actions.generateWeb
          }
          submitButtonClassName="minimax-image-submit basic-output-submit"
        />
      )}
    </>
  );
}

export function CanvasSendToChatButton({
  node,
  className,
}: {
  node: CanvasBasicNode;
  className?: string;
  variant?: "icon" | "pill";
}) {
  const [error, setError] = React.useState("");
  const stage = () => {
    try {
      stageCanvasObject(canvasObjectReference(getCanvasHostContext().projectId, node, "reference"));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : bn().status.cannotConnectChat);
    }
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={`loom-card-ai-btn loom-tooltip ${className || ""}`}
        data-tooltip={error || bn().actions.sendToChat}
        aria-label={bn().actions.sendToChat}
        onClick={stage}
      >
        <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />
      </Button>
      {error ? (
        <span className="sr-only" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

function PageCanvasNode({
  data,
  selected,
  versions,
}: Pick<NodeProps<Node<BasicCanvasNodeData>>, "data" | "selected"> & {
  versions?: React.ReactNode;
}) {
  const cascade = useCanvasCascade();
  const isZh = useCanvasLocale() === "zh-CN";
  const item = data.node;
  const isPresentation = item.artifactFormat === "presentation";
  const defaultTitle = isPresentation ? (isZh ? "演示文稿" : "Slides") : bn().labels.web;
  const visibleTitle =
    !item.title || [bn().labels.artifact, bn().labels.page, "PPT"].includes(item.title)
      ? defaultTitle
      : item.title;
  const upstreamUpdated = isBasicNodeUpstreamUpdated(
    item,
    Boolean(item.projectFilePath || item.generation?.previewPath),
  );
  const slideCount = item.generation?.totalSlides || item.presentationOptions?.pages;
  const viewportPreset: WebpageViewportPreset = item.viewportPreset ?? "desktop";
  const viewportWidth = WEBPAGE_VIEWPORT_WIDTHS[viewportPreset];
  const figmaSource = !isPresentation ? resolveNodeFigmaSource(item) : undefined;
  const figmaIntrinsicSize =
    !isPresentation && viewportPreset === "desktop" ? figmaSource?.frameSize : undefined;
  const manualHeightLockedRef = React.useRef(false);
  const [contentSize, setContentSize] = React.useState<{ width: number; height: number }>(() => ({
    width: figmaIntrinsicSize?.width ?? viewportWidth,
    height: figmaIntrinsicSize?.height ?? WEBPAGE_FOLD_HEIGHTS[viewportPreset],
  }));
  React.useEffect(() => {
    setContentSize({
      width: figmaIntrinsicSize?.width ?? viewportWidth,
      height: figmaIntrinsicSize?.height ?? WEBPAGE_FOLD_HEIGHTS[viewportPreset],
    });
  }, [
    viewportPreset,
    viewportWidth,
    item.projectFilePath,
    figmaIntrinsicSize?.width,
    figmaIntrinsicSize?.height,
  ]);
  const effectiveViewportWidth = viewportPreset === "desktop" ? contentSize.width : viewportWidth;
  const displayHeight = item.contentCollapsed
    ? WEBPAGE_FOLD_HEIGHTS[viewportPreset]
    : contentSize.height;
  const metaBadge = isPresentation
    ? slideCount
      ? isZh
        ? `${slideCount} 页`
        : `${slideCount} slides`
      : "16:9"
    : `${effectiveViewportWidth} × ${displayHeight}`;

  return (
    <CanvasOutputNode
      className={
        isPresentation
          ? "basic-page-node basic-presentation-node"
          : "basic-page-node basic-webpage-node"
      }
      excludedNodeKinds={excludedCanvasDownstreamKinds(isPresentation ? "presentation" : "page")}
      selected={selected}
      title={visibleTitle}
      titleRight={<span className="basic-output-meta-badge">{metaBadge}</span>}
      hideNodeActions
      upstreamUpdated={upstreamUpdated}
      onRefreshStale={cascade ? () => cascade.refreshNode(item.id) : undefined}
      icon={<OutputIcon format={item.artifactFormat ?? "html"} size={15} />}
      minWidth={isPresentation ? HTML_PAGE_CARD_SIZE.width : 360}
      minHeight={isPresentation ? HTML_PAGE_CARD_SIZE.height : 240}
      keepAspectRatio={isPresentation}
      onRemove={() => data.onRemove(item.id)}
      onDuplicate={() => data.onDuplicate(item.id)}
      onResizeEnd={(width, height) => {
        manualHeightLockedRef.current = true;
        data.onPatch(item.id, { width, height });
      }}
      onRenameTitle={(title) => data.onPatch(item.id, { title })}
      sourceOrigin={{
        x: item.x,
        y: item.y,
        width: Math.max(item.width || 0, HTML_PAGE_CARD_SIZE.width),
        height: Math.max(item.height || 0, HTML_PAGE_CARD_SIZE.height),
      }}
      onAddConnectedNode={(kind, origin) => data.onAddConnectedNode(item.id, kind, origin)}
    >
      <PageBody
        node={item}
        selected={Boolean(selected)}
        generationProgress={data.generationProgress}
        versions={versions}
        canvasMediaResources={data.canvasMediaResources}
        onSelect={data.onSelect}
        onUploadReference={data.onUploadReference}
        onAddConnectedNode={(kind, origin) => data.onAddConnectedNode(item.id, kind, origin)}
        onDuplicate={() => data.onDuplicate(item.id)}
        onRemove={() => data.onRemove(item.id)}
        onRemoveReference={data.onRemoveReference}
        onReorderReferences={(linkedAttachmentOrder) =>
          data.onPatch(item.id, { linkedAttachmentOrder })
        }
        onPatch={(patch) => data.onPatch(item.id, patch)}
        onPatchById={data.onPatch}
        onSpawnDerivedNode={data.onSpawnDerivedNode}
        onCommit={(text) => data.onPatch(item.id, { text })}
        onProjectFilePathChange={(projectFilePath) => data.onPatch(item.id, { projectFilePath })}
        onPresentationOptionsChange={(presentationOptions) =>
          data.onPatch(item.id, { presentationOptions })
        }
        onWebpageOptionsChange={(webpageOptions) => data.onPatch(item.id, { webpageOptions })}
        onGeneration={(generation, lastGeneratedInputsHash) =>
          data.onPatch(item.id, {
            generation,
            ...(lastGeneratedInputsHash ? { lastGeneratedInputsHash } : {}),
          })
        }
        onNaturalSizeChange={setContentSize}
        manualHeightLockedRef={manualHeightLockedRef}
      />
    </CanvasOutputNode>
  );
}

function CanvasArtifactNode({
  data,
  selected,
}: Pick<NodeProps<Node<BasicCanvasNodeData>>, "data" | "selected">) {
  const item = data.node;
  const artifact = item.artifact;

  if (!artifact) {
    return (
      <article
        data-canvas-node-surface
        className={`basic-canvas-node basic-canvas-artifact-node${selected ? " is-selected" : ""}`}
      >
        <div className="canvas-artifact-missing">{bn().status.artifactStale}</div>
      </article>
    );
  }

  return (
    <article
      data-canvas-node-surface
      className={`basic-canvas-node basic-canvas-artifact-node${selected ? " is-selected" : ""}`}
      tabIndex={0}
    >
      <NodeResizer
        isVisible={selected}
        minWidth={320}
        minHeight={260}
        lineClassName="basic-node-resizer-line"
        handleClassName="basic-node-resizer-handle"
        onResizeEnd={(_, params) =>
          data.onPatch(item.id, { width: params.width, height: params.height })
        }
      />
      {/* 复制/移出原本是 ResultCard 页脚里的两个文字按钮。挪到统一的操作条上
          —— 页脚那两个是「卡片级」动作，和旁边的「打开详情」（内容级）混排在
          一起读起来是同一类，实际不是；其他卡片也已经统一在右上角浮出。 */}
      <CanvasNodeActions
        floating
        onDuplicate={() => data.onDuplicate(item.id)}
        onRemove={() => data.onRemove(item.id)}
        duplicateLabel={bn().actions.copyCard}
        removeLabel={bn().actions.removeFromCanvas}
      />
      {selected && artifact.resource.kind === "project-file" && (
        <div className="image-action-capsule nodrag nopan">
          <CanvasSaveAssetButton nodeId={item.id} />
        </div>
      )}
      <ResultCard
        artifact={artifact}
        onOpen={() => {
          void openArtifact(artifact.resource);
        }}
      />
      <Handle
        type="target"
        position={Position.Left}
        className="basic-node-handle basic-node-handle-target"
      />
      <CanvasNodeSourceHandle
        onAddNode={(kind) =>
          data.onAddConnectedNode(item.id, kind, {
            x: item.x,
            y: item.y,
            width: Math.max(item.width || 0, 320),
            height: Math.max(item.height || 0, 260),
          })
        }
      />
    </article>
  );
}

function ImageBody({ onPick }: { onPick: (file: File) => void }) {
  const isZh = useCanvasLocale() === "zh-CN";
  const inputRef = React.useRef<HTMLInputElement>(null);
  return (
    <CanvasEmptyCardSurface
      className="nodrag"
      icon={<ImagePlus size={22} strokeWidth={1.75} />}
      hint={isZh ? "拖入图片，或点击输入提示词生成" : "Drop an image or enter a prompt below"}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const file = Array.from(event.dataTransfer.files).find((item) =>
          item.type.startsWith("image/"),
        );
        if (file) onPick(file);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onPick(file);
          event.currentTarget.value = "";
        }}
      />
    </CanvasEmptyCardSurface>
  );
}

function StoryboardArtifactNode({
  data,
  selected,
}: Pick<NodeProps<Node<BasicCanvasNodeData>>, "data" | "selected">) {
  const isZh = useCanvasLocale() === "zh-CN";
  const item = data.node;
  const allLinkedSources = mergeCanvasAttachments(
    item.linkedAttachments,
    item.localAttachments,
    item.linkedAttachmentOrder,
  ).filter((attachment) => !attachment.validationError);
  const sourceDocuments = allLinkedSources.filter(
    (attachment) => !attachment.mimeType.startsWith("image/"),
  );
  const sourceImages = allLinkedSources.filter((attachment) =>
    attachment.mimeType.startsWith("image/"),
  );
  const lastStoryboardPromptRef = React.useRef("");
  const running = item.generation?.status === "running";
  const editorWidth = item.storyboard
    ? (item.width || 0) < STORYBOARD_EDITOR_MIN_WIDTH
      ? STORYBOARD_EDITOR_DEFAULT_WIDTH
      : item.width!
    : item.width || STORYBOARD_CARD_DEFAULT_WIDTH;
  const editorHeight = item.storyboard
    ? item.height || storyboardEditorHeight(item.storyboard.shots.length)
    : item.height || STORYBOARD_CARD_DEFAULT_HEIGHT;

  React.useEffect(() => {
    if (!item.storyboard) return;
    const patch: Partial<CanvasBasicNode> = {};
    if ((item.width || 0) < STORYBOARD_EDITOR_MIN_WIDTH)
      patch.width = STORYBOARD_EDITOR_DEFAULT_WIDTH;
    if (item.height !== editorHeight) patch.height = editorHeight;
    if (Object.keys(patch).length > 0) data.onPatch(item.id, patch);
  }, [data, editorHeight, item.height, item.id, item.storyboard, item.width]);

  async function generateStoryboardScript(overridePrompt?: string, useLastPrompt = false) {
    const supplemental = (
      overridePrompt ??
      (item.storyboardPrompt || (useLastPrompt ? lastStoryboardPromptRef.current : ""))
    ).trim();
    if ((allLinkedSources.length === 0 && !supplemental) || running) return;
    if (supplemental) {
      lastStoryboardPromptRef.current = supplemental;
    }
    const requestId = globalThis.crypto.randomUUID();
    const plan = item.storyboard || createDefaultStoryboardPlan();
    const inputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
    const shouldSpawnDerived =
      !useLastPrompt && Boolean(item.storyboard?.shots.length) && Boolean(data.onSpawnDerivedNode);
    const targetNodeId = shouldSpawnDerived
      ? (data.onSpawnDerivedNode!(item.id, {
          storyboard: undefined,
          storyboardPrompt: "",
          storyboardEntryMode: "generate",
          storyboardInitialLayoutPending: true,
          generation: {
            requestId,
            status: "running",
            baseStoryboard: JSON.stringify(null),
          },
        }) ?? item.id)
      : item.id;
    if (shouldSpawnDerived) {
      if (overridePrompt?.trim() || item.storyboardPrompt)
        data.onPatch(item.id, { storyboardPrompt: "" });
    } else {
      data.onPatch(item.id, {
        ...(!item.storyboard ? { storyboardInitialLayoutPending: true } : {}),
        ...(inputsHash ? { lastGeneratedInputsHash: inputsHash } : {}),
        ...(overridePrompt?.trim() || item.storyboardPrompt ? { storyboardPrompt: "" } : {}),
        generation: {
          requestId,
          status: "running",
          baseStoryboard: JSON.stringify(item.storyboard ?? null),
        },
      });
    }
    try {
      const files = await Promise.all(allLinkedSources.map(loadLinkedAttachmentFile));
      const basePrompt = buildStoryboardGenerationPrompt(
        plan,
        supplemental,
        item.storyboardGenerationType || "general",
        data.storyboardLibrary?.assets || [],
        item.storyboardRequirements,
      );
      const visualRefHint =
        sourceImages.length > 0
          ? isZh
            ? `\n\n【上游视觉参考图】已附带 ${sourceImages.length} 张参考图片（${sourceImages.map((img) => img.name).join("、")}），请在分镜景别、光线色调、场景氛围与角色造型描述中保持与参考图一致。`
            : `\n\n[Upstream visual references] ${sourceImages.length} reference image(s) attached (${sourceImages.map((img) => img.name).join(", ")}). Keep shot framing, lighting, color palette, atmosphere, and character appearance consistent with these references.`
          : "";
      await submitAgentTask(
        `${basePrompt}${visualRefHint}`,
        {
          kind: "instruction-card",
          title: bn().actions.generateVideoStoryboard,
          visiblePrompt:
            supplemental ||
            (allLinkedSources.length
              ? bn().prompts.storyboardFromDoc(allLinkedSources[0]!.name)
              : bn().actions.generateStoryboardScript),
          canvasTextGeneration: { requestId, nodeId: targetNodeId, outputKind: "storyboard" },
          taskContext: {
            targetLabel: bn().labels.storyboardCard,
            baseVersionKind: "target-snapshot",
            baseVersionSource: JSON.stringify({
              storyboard: plan,
              supplemental,
              generationType: item.storyboardGenerationType || "general",
              sources: allLinkedSources.map((source) => ({ name: source.name, path: source.path })),
            }),
          },
        },
        files,
      );
    } catch (error) {
      data.onPatch(targetNodeId, {
        generation: {
          requestId,
          status: "failed",
          error: error instanceof Error ? error.message : bn().status.chatUnavailable,
        },
      });
    }
  }

  function chooseTextGeneration() {
    if (allLinkedSources.length > 0 || !data.onAddUpstreamTextNode) {
      data.onPatch(item.id, { storyboardEntryMode: "generate" });
      return;
    }
    data.onAddUpstreamTextNode(item.id, {
      x: item.x,
      y: item.y,
      width: item.width || STORYBOARD_CARD_DEFAULT_WIDTH,
      height: item.height || STORYBOARD_CARD_DEFAULT_HEIGHT,
    });
  }

  function enterManualStoryboardEdit() {
    data.onPatch(item.id, {
      storyboardEntryMode: "edit",
      storyboard: createDefaultStoryboardPlan(),
      storyboardInitialLayoutPending: true,
      generation: undefined,
      width: STORYBOARD_EDITOR_DEFAULT_WIDTH,
      height: STORYBOARD_EDITOR_MIN_HEIGHT,
    });
  }

  const upstreamUpdated = isBasicNodeUpstreamUpdated(item, Boolean(item.storyboard?.shots.length));
  const storyboardFailed = item.generation?.status === "failed";
  const canGenerateStoryboard =
    allLinkedSources.length > 0 || Boolean(item.storyboardPrompt?.trim());
  const canRetryStoryboard = canGenerateStoryboard || Boolean(lastStoryboardPromptRef.current);
  const linkedSummaryLabel = (() => {
    const parts: string[] = [];
    if (sourceDocuments.length > 0)
      parts.push(`${sourceDocuments.length} ${isZh ? "文本" : "text"}`);
    if (sourceImages.length > 0) parts.push(`${sourceImages.length} ${isZh ? "图" : "img"}`);
    return parts.length > 0
      ? isZh
        ? `已连 ${parts.join(" · ")}`
        : `Linked ${parts.join(" · ")}`
      : "";
  })();
  useRegisterCascadeRunner(item.id, {
    title: () => item.title || bn().labels.storyboardScript,
    trigger: () => generateStoryboardScript(undefined, true),
    isRunning: () => running,
    isStale: () => upstreamUpdated,
    canRun: () => !running && canRetryStoryboard,
  });

  return (
    <CanvasOutputNode
      className={`storyboard-output-generator${item.storyboard ? " is-expanded" : " is-collapsed"}`}
      excludedNodeKinds={excludedCanvasDownstreamKinds("storyboard")}
      icon={<Clapperboard size={15} strokeWidth={1.75} aria-hidden="true" />}
      title={item.title || bn().labels.storyboardScript}
      titleRight={
        !item.storyboard && linkedSummaryLabel ? (
          <span className="basic-output-meta-badge">{linkedSummaryLabel}</span>
        ) : undefined
      }
      hideNodeActions
      upstreamUpdated={upstreamUpdated}
      onRefreshStale={() => {
        void generateStoryboardScript(undefined, true);
      }}
      minWidth={item.storyboard ? STORYBOARD_EDITOR_MIN_WIDTH : STORYBOARD_CARD_DEFAULT_WIDTH}
      minHeight={item.storyboard ? editorHeight : STORYBOARD_CARD_DEFAULT_HEIGHT}
      maxHeight={item.storyboard ? editorHeight : undefined}
      selected={selected}
      onRenameTitle={(title) => data.onPatch(item.id, { title })}
      sourceOrigin={{
        x: item.x,
        y: item.y,
        width: editorWidth,
        height: editorHeight,
      }}
      onRemove={() => data.onRemove(item.id)}
      onDuplicate={() => data.onDuplicate(item.id)}
      extraActions={
        item.storyboard?.shots.length ? <CanvasSaveAssetButton nodeId={item.id} /> : undefined
      }
      onResizeEnd={(width, height) =>
        data.onPatch(item.id, {
          width,
          height: item.storyboard ? editorHeight : height,
        })
      }
      onAddConnectedNode={(kind, origin) => data.onAddConnectedNode(item.id, kind, origin)}
    >
      {selected && !running && !storyboardFailed ? (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label={bn().labels.storyboardCard}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {!item.storyboard ? (
            <>
              <Button
                type="button"
                variant="ghost"
                className="basic-output-open loom-tooltip"
                data-tooltip={isZh ? "手动编写分镜" : "Write shots manually"}
                onClick={(event) => {
                  event.stopPropagation();
                  enterManualStoryboardEdit();
                }}
              >
                <Pencil size={14.5} strokeWidth={1.75} aria-hidden="true" />
                <span>{isZh ? "自由编辑" : "Edit"}</span>
              </Button>
              <span className="basic-output-primary-divider" aria-hidden="true" />
            </>
          ) : null}
          <CanvasSendToChatButton node={item} />
          {item.storyboard?.shots.length ? <CanvasSaveAssetButton nodeId={item.id} /> : null}
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            onDuplicate={() => data.onDuplicate(item.id)}
            onRemove={() => data.onRemove(item.id)}
          />
        </div>
      ) : null}
      <CanvasOutputFrame
        state={
          running
            ? "generating"
            : item.storyboard
              ? "preview"
              : storyboardFailed
                ? "failed"
                : "empty"
        }
        hasContent={Boolean(item.storyboard)}
        generatingLabel={
          (item.generation as { detail?: string } | undefined)?.detail ||
          bn().status.readingForShots
        }
      >
        {item.storyboard ? (
          <>
            <StoryboardCanvasBody
              selected={selected}
              onHeightChange={(height) => {
                if (item.height !== height) data.onPatch(item.id, { height });
              }}
              library={data.storyboardLibrary}
              plan={item.storyboard}
              isGeneratingScript={running}
              scriptPrompt={item.storyboardPrompt || ""}
              onRefineScript={(instruction) => {
                void generateStoryboardScript(instruction);
              }}
              onSendToTimeline={
                data.onSendStoryboardToTimeline
                  ? () => data.onSendStoryboardToTimeline?.(item.id)
                  : undefined
              }
              onChange={(storyboard) =>
                data.onPatch(item.id, {
                  storyboard,
                  height: storyboardEditorHeight(storyboard.shots.length),
                })
              }
              onCreateImageNode={(shot) => {
                const plan = item.storyboard!;
                const assets = data.storyboardLibrary?.assets || [];
                const refs = storyboardShotReferences(shot, assets);
                const references = refs.map(({ asset, variant }) => ({
                  assetId: asset.id,
                  name: asset.name,
                  path:
                    variant?.referencePath ||
                    storyboardReferenceImage(variant, data.storyboardLibrary?.images || [])?.path,
                }));
                const prompt = [
                  buildStoryboardShotPrompt(plan, shot),
                  storyboardReferenceContext(shot, assets),
                  storyboardReferenceImageLabels(references, assets),
                ]
                  .filter(Boolean)
                  .join("\n\n");
                const attachments = refs.flatMap(({ asset, variant }) => {
                  const image = storyboardReferenceImage(
                    variant,
                    data.storyboardLibrary?.images || [],
                  );
                  const path = variant?.referencePath || image?.path;
                  return path
                    ? [
                        {
                          name: bn().prompts.refImage(asset.name),
                          path,
                          mimeType: "image/png",
                          size: 0,
                        },
                      ]
                    : [];
                });
                const imageInputSignature = JSON.stringify({
                  prompt,
                  attachments,
                  ratio: plan.aspectRatio,
                });
                if (
                  shot.imageNodeId &&
                  shot.imageInputSignature === imageInputSignature &&
                  data.storyboardLibrary?.imageNodeIds?.includes(shot.imageNodeId)
                ) {
                  data.onSelect?.(shot.imageNodeId);
                  return;
                }
                const imageNodeId = data.onAddConnectedNode(item.id, "image", {
                  skipSourceContext: true,
                  x: item.x,
                  y: item.y,
                  width: editorWidth,
                  height: editorHeight,
                  prompt,
                  attachments,
                  imageRatio: plan.aspectRatio,
                });
                if (imageNodeId)
                  data.onPatch(item.id, {
                    storyboard: {
                      ...plan,
                      shots: plan.shots.map((s) =>
                        s.id === shot.id
                          ? {
                              ...s,
                              imageNodeId,
                              imageInputSignature,
                              selectedImagePath: selectedStoryboardShotImage(
                                s,
                                data.storyboardLibrary?.images || [],
                              )?.path,
                              imageSources: {
                                ...s.imageSources,
                                [imageNodeId]: {
                                  prompt,
                                  references: refs.map(({ asset, variant }) => ({
                                    assetId: asset.id,
                                    name: asset.name,
                                    path: variant?.referencePath,
                                    revision: asset.revision,
                                  })),
                                },
                              },
                              imageNodeHistoryIds: [
                                ...new Set([
                                  ...(s.imageNodeHistoryIds || []),
                                  ...(s.imageNodeId ? [s.imageNodeId] : []),
                                ]),
                              ],
                              imageAssetRevisions: Object.fromEntries(
                                refs.map(({ asset }) => [asset.id, asset.revision]),
                              ),
                            }
                          : s,
                      ),
                    },
                  });
              }}
            />
            {storyboardFailed ? (
              <CanvasFailedState
                compact
                kind="storyboard"
                error={item.generation?.error}
                onRetry={
                  canRetryStoryboard
                    ? () => {
                        void generateStoryboardScript(undefined, true);
                      }
                    : undefined
                }
              />
            ) : null}
          </>
        ) : running ? (
          <CanvasOutputStatus
            detail={
              (item.generation as { detail?: string } | undefined)?.detail ||
              bn().status.readingForShots
            }
          />
        ) : storyboardFailed ? (
          <CanvasFailedState
            kind="storyboard"
            error={item.generation?.error}
            onRetry={
              canRetryStoryboard
                ? () => {
                    void generateStoryboardScript(undefined, true);
                  }
                : undefined
            }
          />
        ) : item.storyboardEntryMode === "generate" ? (
          <CanvasEmptyCardSurface
            interactive={false}
            icon={<Clapperboard size={22} strokeWidth={1.75} />}
            hint={
              allLinkedSources.length > 0
                ? isZh
                  ? `已连入「${allLinkedSources[0]!.name}」${allLinkedSources.length > 1 ? `等 ${allLinkedSources.length} 项素材` : ""}，在下方补充风格或直接生成`
                  : `Linked "${allLinkedSources[0]!.name}"${allLinkedSources.length > 1 ? ` (+${allLinkedSources.length - 1})` : ""} — add style notes or generate below`
                : isZh
                  ? "连入脚本文本或参考图，或在下方输入剧情一键拆解分镜"
                  : "Connect a script or reference image, or describe your story below"
            }
          />
        ) : (
          <StoryboardEntryBody
            onChooseGenerate={chooseTextGeneration}
            onChooseEdit={enterManualStoryboardEdit}
          />
        )}
      </CanvasOutputFrame>
      {selected && !item.storyboard ? (
        <StoryboardGenerationComposer
          ownerId={item.id}
          generationType={item.storyboardGenerationType || "general"}
          prompt={item.storyboardPrompt || ""}
          linkedAttachments={allLinkedSources}
          generation={
            item.generation && item.generation.status !== "awaiting_confirmation"
              ? { ...item.generation, status: item.generation.status }
              : undefined
          }
          onGenerationTypeChange={(storyboardGenerationType) =>
            data.onPatch(item.id, { storyboardGenerationType })
          }
          onPromptChange={(storyboardPrompt) => data.onPatch(item.id, { storyboardPrompt })}
          onRemoveReference={data.onRemoveReference}
          onRemoveLocalAttachment={(path) =>
            data.onPatch(item.id, {
              localAttachments: (item.localAttachments ?? []).filter(
                (entry) => entry.path !== path,
              ),
            })
          }
          onReorderReferences={(linkedAttachmentOrder) =>
            data.onPatch(item.id, { linkedAttachmentOrder })
          }
          onGenerate={(latestPrompt) => {
            void generateStoryboardScript(latestPrompt);
          }}
        />
      ) : null}
    </CanvasOutputNode>
  );
}

function SketchCanvasNode({ data, selected }: { data: BasicCanvasNodeData; selected?: boolean }) {
  const isZh = useCanvasLocale() === "zh-CN";
  const flush = useCanvasFlush();
  const host = useCanvasUiHost();
  const item = data.node;
  const [opening, setOpening] = React.useState(false);
  const [statsText, setStatsText] = React.useState("");
  const path = item.projectFilePath || `canvas-${item.id}.reasoning.json`;
  const pending = item.sketchPending === true;
  const running = item.generation?.status === "running";
  const failed = item.generation?.status === "failed";
  const sketchStatusDetail =
    (item.generation as { detail?: string } | undefined)?.detail ||
    (isZh ? "正在绘制思考白板…" : "Drawing whiteboard…");

  const handleCreated = React.useCallback(async () => {
    if (item.sketchPending) {
      data.onPatch(item.id, { sketchPending: false });
      await flush(["workbenchBasicNodes"]);
    }
  }, [data, flush, item.id, item.sketchPending]);

  const handleOpen = React.useCallback(async () => {
    if (opening) return;
    setOpening(true);
    try {
      if (host?.openSketch) {
        await host.openSketch({ path, pending, onCreated: handleCreated });
      } else {
        await openArtifact({ kind: "project-file", path, mimeType: "application/json" });
      }
    } finally {
      setOpening(false);
    }
  }, [handleCreated, host, opening, path, pending]);

  return (
    <CanvasOutputNode
      className="basic-sketch-node"
      excludedNodeKinds={excludedCanvasDownstreamKinds("sketch")}
      icon={<FilePenLine size={15} strokeWidth={1.75} aria-hidden="true" />}
      title={item.title || (isZh ? "白板" : "Whiteboard")}
      titleRight={
        <span className="basic-output-meta-badge">
          {statsText || (isZh ? "0 元素" : "0 items")}
        </span>
      }
      hideNodeActions
      hideTargetHandle
      selected={selected}
      minWidth={280}
      minHeight={200}
      sourceOrigin={{ x: item.x, y: item.y, width: item.width || 460, height: item.height || 300 }}
      onResizeEnd={(width, height) => data.onPatch(item.id, { width, height })}
      onRenameTitle={(title) => data.onPatch(item.id, { title })}
      onRemove={() => data.onRemove(item.id)}
      onDuplicate={() => data.onDuplicate(item.id)}
      onAddConnectedNode={(kind, origin) => data.onAddConnectedNode(item.id, kind, origin)}
    >
      {selected && !running && !(failed && pending) ? (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label={bn().panels.reasoningActions}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Button
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip={bn().actions.openReasoning}
            disabled={opening}
            aria-label={bn().actions.openReasoning}
            onClick={(event) => {
              event.stopPropagation();
              void handleOpen();
            }}
          >
            <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
            <span>{bn().actions.openReasoning}</span>
          </Button>
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasSendToChatButton node={item} />
          {!pending ? <CanvasSaveAssetButton nodeId={item.id} /> : null}
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            onDuplicate={() => data.onDuplicate(item.id)}
            onRemove={() => data.onRemove(item.id)}
          />
        </div>
      ) : null}
      <CanvasOutputFrame
        state={running ? "generating" : failed ? "failed" : "preview"}
        hasContent={!pending && Boolean(item.projectFilePath)}
        generatingLabel={sketchStatusDetail}
      >
        {running && !(!pending && Boolean(item.projectFilePath)) ? (
          <CanvasOutputStatus detail={sketchStatusDetail} />
        ) : failed ? (
          <CanvasFailedState
            kind="sketch"
            error={item.generation?.error}
            onRetry={
              data.workflowStepBadge?.status === "failed" &&
              data.workflowStepBadge.stepId &&
              data.workflowStepBadge.onRetryStep
                ? () => data.workflowStepBadge?.onRetryStep?.(data.workflowStepBadge.stepId!)
                : undefined
            }
          />
        ) : (
          host?.renderSketch?.({
            path,
            selected: Boolean(selected),
            pending,
            onCreated: handleCreated,
            onStatsChange: setStatsText,
          })
        )}
      </CanvasOutputFrame>
    </CanvasOutputNode>
  );
}

function BasicCanvasNodeComponent({ data, selected }: NodeProps<Node<BasicCanvasNodeData>>) {
  // Read compatibility for persisted placeholder cards; retain node identity and edges.
  if (data.node.kind === "artifact" && data.node.artifact) {
    const projection = canvasArtifactProjection(data.node.artifact);
    const projected = { ...data, node: { ...data.node, ...projection } };
    if (projection.kind === "page") return <PageCanvasNode data={projected} selected={selected} />;
    if (projection.kind === "video")
      return <VideoCanvasNode data={projected} selected={selected} />;
    if (projection.kind === "text")
      return <TextArtifactNode data={projected} selected={selected} />;
  }
  if (data.node.kind === "sketch") return <SketchCanvasNode data={data} selected={selected} />;
  if (data.node.kind === "video") return <VideoCanvasNode data={data} selected={selected} />;
  if (data.node.kind === "clip") return <ClipCanvasNode data={data} selected={selected} />;
  if (data.node.kind === "browser") return <BrowserCanvasNode data={data} selected={selected} />;
  if (data.node.kind === "design-system")
    return <DesignSystemCanvasNode data={data} selected={selected} />;
  const item = data.node;
  if (item.kind === "text") return <TextArtifactNode data={data} selected={selected} />;
  if (item.kind === "table")
    return (
      <TableCanvasNode
        node={item}
        selected={selected}
        onPatch={data.onPatch}
        onDuplicate={data.onDuplicate}
        onRemove={data.onRemove}
        onAddConnectedNode={data.onAddConnectedNode}
      />
    );
  if (item.kind === "chart")
    return (
      <ChartCanvasNode
        node={item}
        selected={selected}
        onPatch={data.onPatch}
        onDuplicate={data.onDuplicate}
        onRemove={data.onRemove}
        onAddConnectedNode={data.onAddConnectedNode}
      />
    );
  if (item.kind === "audio")
    return (
      <AudioCanvasNode
        node={item}
        selected={selected}
        onPatch={data.onPatch}
        onDuplicate={data.onDuplicate}
        onRemove={data.onRemove}
        onAddConnectedNode={data.onAddConnectedNode}
      />
    );
  if (item.kind === "artifact") return <CanvasArtifactNode data={data} selected={selected} />;
  if (item.kind === "page") return <PageCanvasNode data={data} selected={selected} />;
  if (item.kind === "storyboard") return <StoryboardArtifactNode data={data} selected={selected} />;

  const [renaming, setRenaming] = React.useState(false);
  const visibleItemTitle = item.title;
  const [title, setTitle] = React.useState(visibleItemTitle);
  React.useEffect(() => setTitle(visibleItemTitle), [visibleItemTitle]);

  function commitTitle() {
    const next = title.trim() || bn().labels.image;
    setTitle(next);
    data.onPatch(item.id, { title: next });
    setRenaming(false);
  }

  return (
    <article
      data-canvas-node-surface
      className={`basic-canvas-node basic-canvas-node-${item.kind}${selected ? " is-selected" : ""}`}
      tabIndex={0}
    >
      <NodeResizer
        isVisible={selected}
        minWidth={260}
        minHeight={190}
        lineClassName="basic-node-resizer-line"
        handleClassName="basic-node-resizer-handle"
        onResizeEnd={(_, params) =>
          data.onPatch(item.id, { width: params.width, height: params.height })
        }
      />
      <CanvasNodeLabel
        kind={item.kind}
        title={
          renaming ? (
            <CompositionSafeInput
              className="basic-node-title-input nodrag"
              autoFocus
              value={title}
              onValueChange={setTitle}
              onBlur={commitTitle}
              onKeyDown={(event) => {
                if (event.key === "Enter") commitTitle();
                if (event.key === "Escape") {
                  setTitle(item.title);
                  setRenaming(false);
                }
              }}
            />
          ) : (
            <Button
              variant="ghost"
              className="basic-node-title"
              onDoubleClick={() => setRenaming(true)}
            >
              {item.title}
            </Button>
          )
        }
        actions={
          <CanvasNodeActions
            onDuplicate={() => data.onDuplicate(item.id)}
            onRemove={() => data.onRemove(item.id)}
          />
        }
      />

      {item.kind === "image" && <ImageBody onPick={(file) => data.onPickImage(item.id, file)} />}
      <Handle
        type="target"
        position={Position.Left}
        className="basic-node-handle basic-node-handle-target"
      />
      <CanvasNodeSourceHandle
        onAddNode={(kind) =>
          data.onAddConnectedNode(item.id, kind, {
            x: item.x,
            y: item.y,
            width:
              item.kind === "storyboard"
                ? Math.max(item.width || 0, 480)
                : Math.max(item.width || 0, 260),
            height:
              item.kind === "storyboard"
                ? Math.max(item.height || 0, 380)
                : Math.max(item.height || 0, 190),
          })
        }
      />
    </article>
  );
}

/**
 * React Flow changes position-related node props on every drag frame. The card
 * body does not read those props: its visual position is owned by React Flow's
 * outer node wrapper. Keep the expensive editors, previews and media controls
 * out of that hot path, while still re-rendering whenever business data or
 * selection actually changes.
 */
export const BasicCanvasNode = React.memo(
  function BasicCanvasNodeWithPolicy(props: NodeProps<Node<BasicCanvasNodeData>>) {
    return (
      <CanvasNodeRenderBoundary nodeId={props.data.node.id} selected={props.selected}>
        <CanvasWorkflowStepBadge info={props.data.workflowStepBadge} />
        <BasicCanvasNodeComponent {...props} />
      </CanvasNodeRenderBoundary>
    );
  },
  (previous, next) => previous.data === next.data && previous.selected === next.selected,
);

/** Construct a persistent canvas card for an already-created project artifact. */
export function createCanvasArtifactNode(args: {
  id: string;
  x: number;
  y: number;
  artifact: ArtifactDescriptor;
  width?: number;
  height?: number;
}): CanvasBasicNode {
  return {
    id: args.id,
    ...canvasArtifactProjection(args.artifact),
    x: args.x,
    y: args.y,
    width: args.width ?? (args.artifact.renderer === "html" ? HTML_PAGE_CARD_SIZE.width : 420),
    height: args.height ?? (args.artifact.renderer === "html" ? HTML_PAGE_CARD_SIZE.height : 320),
    title: args.artifact.title,
    artifact: args.artifact,
    ...(args.artifact.resource.kind === "project-file"
      ? {
          projectFilePath: args.artifact.resource.path,
          sourceMime: args.artifact.resource.mimeType,
        }
      : {}),
  };
}

export function buildBasicCanvasNode(args: {
  storyboardLibrary?: BasicCanvasNodeData["storyboardLibrary"];
  onSelect?: BasicCanvasNodeData["onSelect"];
  onFocus?: BasicCanvasNodeData["onFocus"];
  node: CanvasBasicNode;
  selected?: boolean;
  generationProgress?: BasicCanvasNodeData["generationProgress"];
  onPatch: BasicCanvasNodeData["onPatch"];
  onSpawnDerivedNode?: BasicCanvasNodeData["onSpawnDerivedNode"];
  onRemoveReference?: BasicCanvasNodeData["onRemoveReference"];
  onRemove: BasicCanvasNodeData["onRemove"];
  onDuplicate: BasicCanvasNodeData["onDuplicate"];
  onPickImage: BasicCanvasNodeData["onPickImage"];
  onUploadReference?: BasicCanvasNodeData["onUploadReference"];
  canvasMediaResources?: CanvasReferenceResource[];
  onAddConnectedNode: BasicCanvasNodeData["onAddConnectedNode"];
  onAddUpstreamTextNode?: BasicCanvasNodeData["onAddUpstreamTextNode"];
  onSendStoryboardToTimeline?: BasicCanvasNodeData["onSendStoryboardToTimeline"];
  workflowStepBadge?: CanvasWorkflowStepBadgeInfo;
}): Node<BasicCanvasNodeData> {
  const isHtmlPage = args.node.kind === "page";
  const isBrowser = args.node.kind === "browser";
  const isStoryboard = args.node.kind === "storyboard";
  const isSketch = args.node.kind === "sketch";
  const isVideo = args.node.kind === "video";
  const isClip = args.node.kind === "clip";
  const isEmptyText =
    args.node.kind === "text" && !args.node.text?.trim() && !args.node.projectFilePath;
  const isEmptyPage = isHtmlPage && !args.node.projectFilePath;
  const isEmptySketch = isSketch && args.node.sketchPending === true;
  const storyboardHeight =
    isStoryboard && args.node.storyboard
      ? args.node.height || storyboardEditorHeight(args.node.storyboard.shots.length)
      : undefined;
  const videoFrame = isVideo
    ? resolveVideoFrameSize(args.node.width, args.node.height, args.node.videoAspect)
    : null;
  const resolvedWidth =
    args.node.kind === "text" &&
    (args.node.width === 350 || args.node.width === 440 || (isEmptyText && args.node.width === 420))
      ? TEXT_CARD_DEFAULT_WIDTH
      : isBrowser
        ? Math.max(args.node.width || 0, BROWSER_CARD_DEFAULT_WIDTH)
        : isHtmlPage
          ? resolveHtmlPageCardWidth(args.node)
          : isSketch
            ? isEmptySketch && (!args.node.width || args.node.width === 420)
              ? 460
              : args.node.width || 460
            : isStoryboard
              ? args.node.storyboard
                ? (args.node.width || 0) < STORYBOARD_EDITOR_MIN_WIDTH
                  ? STORYBOARD_EDITOR_DEFAULT_WIDTH
                  : args.node.width
                : args.node.width === 420 || args.node.width === 480 || args.node.width === 680
                  ? STORYBOARD_CARD_DEFAULT_WIDTH
                  : Math.max(args.node.width || 0, STORYBOARD_CARD_DEFAULT_WIDTH)
              : isVideo
                ? videoFrame!.width
                : isClip
                  ? Math.max(args.node.width || 0, 760)
                  : args.node.width;
  const resolvedHeight =
    args.node.kind === "text" &&
    (args.node.height === 360 ||
      args.node.height === 500 ||
      args.node.height === 620 ||
      (isEmptyText && args.node.height === 520))
      ? TEXT_CARD_DEFAULT_HEIGHT
      : isBrowser
        ? Math.max(args.node.height || 0, BROWSER_CARD_DEFAULT_HEIGHT)
        : isHtmlPage
          ? isEmptyPage && args.node.height === 360
            ? HTML_PAGE_CARD_SIZE.height
            : Math.max(args.node.height || 0, HTML_PAGE_CARD_SIZE.height)
          : isSketch
            ? args.node.height || 300
            : isStoryboard
              ? (storyboardHeight ??
                (args.node.height === 420 || args.node.height === 520 || args.node.height === 560
                  ? STORYBOARD_CARD_DEFAULT_HEIGHT
                  : Math.max(args.node.height || 0, STORYBOARD_CARD_DEFAULT_HEIGHT)))
              : isVideo
                ? videoFrame!.height
                : isClip
                  ? Math.max(args.node.height || 0, 146)
                  : args.node.height;
  return {
    id: args.node.id,
    type: "basicCanvas",
    position: { x: args.node.x, y: args.node.y },
    width: resolvedWidth,
    height: resolvedHeight,
    ...(args.selected === undefined ? {} : { selected: args.selected }),
    draggable: true,
    dragHandle: ".node-drag-surface",
    data: {
      storyboardLibrary: args.storyboardLibrary,
      onSelect: args.onSelect,
      onFocus: args.onFocus,
      node: args.node,
      ...(args.generationProgress ? { generationProgress: args.generationProgress } : {}),
      onPatch: args.onPatch,
      onSpawnDerivedNode: args.onSpawnDerivedNode,
      onRemoveReference: args.onRemoveReference,
      onRemove: args.onRemove,
      onDuplicate: args.onDuplicate,
      onPickImage: args.onPickImage,
      onUploadReference: args.onUploadReference,
      canvasMediaResources: args.canvasMediaResources,
      onAddConnectedNode: args.onAddConnectedNode,
      onAddUpstreamTextNode: args.onAddUpstreamTextNode,
      onSendStoryboardToTimeline: args.onSendStoryboardToTimeline,
      ...(args.workflowStepBadge ? { workflowStepBadge: args.workflowStepBadge } : {}),
    },
  };
}
