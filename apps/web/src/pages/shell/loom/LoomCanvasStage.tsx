import type { CanvasTableData } from "@designpod/canvas-contracts";
import {
  extractLeadingMarkdownHeading,
  isBinarySpreadsheetFile,
  isSpreadsheetFile,
} from "@designpod/canvas-contracts";
import type {
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetKind,
} from "@designpod/canvas-contracts/ipc";
import {
  classifyLibraryModality,
  classifyLibrarySubkind,
  resolvePersonalAssetBotId,
} from "@designpod/canvas-contracts/library";
import type {
  LoomAgentTaskDisplay,
  LoomArtifactResource,
  LoomCanvasArtifactGenerationResult,
  LoomCanvasHostProps,
  LoomCanvasObjectReference,
  LoomCanvasTextGenerationResult,
  LoomCanvasWorkflowSummary,
  LoomFigmaMcpServerLike,
} from "@designpod/canvas-host/canvas";
import {
  buildLoomFileUrl,
  isReasoningFilePath,
  isTimelineManifestPath,
  LoomCanvasHost,
  LoomFigmaImportModalView,
  LoomTableDetailWorkspace,
} from "@designpod/canvas-host/canvas";
import type { LoomTimelineDetailScope } from "@designpod/canvas-host/panels/storyboard";
import type { LoomWebSelectionContext } from "@designpod/canvas-host/panels/webpage";
import { formatWebSelectionChipLabel } from "@designpod/canvas-host/panels/webpage";
import type {
  NewWorkspaceArtifactKind,
  PendingCanvasArtifactTask,
  PendingCanvasTextTask,
} from "@designpod/canvas-host/workspace";
import {
  createUniqueWorkspaceArtifactFile,
  emitDocumentSavedEvent,
  isSelfDocumentSyncOrigin,
  markDocumentSelfWritten,
  pollPendingArtifactTasks,
  publishLoomLiveFocusWith,
  readPersistedPendingArtifacts,
  readPersistedPendingTexts,
  reconcilePendingTextTasks,
  writePersistedPendingArtifacts,
  writePersistedPendingTexts,
} from "@designpod/canvas-host/workspace";
import {
  emitLoomCanvasEvent,
  extractReadableCanvasAttachmentText,
  onLoomCanvasEvent,
} from "@designpod/canvas-workbench";
import type { Bot, ThreadMessage } from "@designpod/contracts";
import { bestEffort } from "@designpod/logging/best-effort";
import {
  humanizeUiError,
  ListSearchInput,
  PageCrashFallback,
  Switch,
  toast,
} from "@designpod/ui-web";
import { msg, t as translate } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  Film as Clapperboard,
  Eye,
  EyeOff,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  Globe,
  Hand,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Minus,
  Monitor,
  MousePointer2,
  Music2,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Table2,
  Undo2,
  Video,
  Workflow,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  Component,
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { IconTooltip } from "../../../components/IconTooltip";
import { MediaLightbox } from "../../../components/MediaLightbox";
import { ProviderBrandIcon } from "../../../components/models/ProviderBrandIcon";
import { encodeHiddenContextPrompt } from "../../../lib/loom/chat-message-display";
import { requestFigmaSetup } from "../../../lib/loom/figma-setup-request";
import {
  createOdbLoomBackend,
  createOdbLoomPorts,
  loomCanvasAiApi,
  loomDesignSystemsApi,
  loomExternalDocApi,
  loomFigmaApi,
  loomPersonalAssetsApi,
} from "../../../lib/loom/loom-api-client";
import { createLoomWorkflowBridge } from "../../../lib/loom/loom-workflow-bridge";
import { withSpaceHeaders } from "../../../lib/query/rpc";
import type {
  CanvasDetailComposerScope,
  CanvasDetailComposerSelection,
} from "../composer/chat-composer-area";
import { ChatTopBarLeftSlot } from "../shell-topbar-context";
import { CanvasCollabPresence } from "./CanvasCollabPresence";
import type { LibraryItem } from "./LoomLibraryDetailModal";
import type { LoomLibrarySaveDraftRequest } from "./LoomLibrarySaveDraftModal";

const LoomDocumentDetailWorkspace = lazy(() =>
  import("@designpod/canvas-host/panels/document").then((m) => ({
    default: m.LoomDocumentDetailWorkspace,
  })),
);
const LoomReasoningDetailWorkspace = lazy(() =>
  import("@designpod/canvas-host/panels/reasoning").then((m) => ({
    default: m.LoomReasoningDetailWorkspace,
  })),
);
const LoomPresentationDetailWorkspace = lazy(() =>
  import("@designpod/canvas-host/panels/presentation").then((m) => ({
    default: m.LoomPresentationDetailWorkspace,
  })),
);
const LoomWebDetailWorkspace = lazy(() =>
  import("@designpod/canvas-host/panels/webpage").then((m) => ({
    default: m.LoomWebDetailWorkspace,
  })),
);
const LoomStoryboardDetailWorkspace = lazy(() =>
  import("@designpod/canvas-host/panels/storyboard").then((m) => ({
    default: m.LoomStoryboardDetailWorkspace,
  })),
);
const LoomVideoDetailWorkspace = lazy(() =>
  import("@designpod/canvas-host/panels/video").then((m) => ({
    default: m.LoomVideoDetailWorkspace,
  })),
);
const LoomBrowserDetailWorkspace = lazy(() =>
  import("./LoomBrowserDetailWorkspace").then((m) => ({
    default: m.LoomBrowserDetailWorkspace,
  })),
);
const LoomLibraryDetailModal = lazy(() =>
  import("./LoomLibraryDetailModal").then((m) => ({
    default: m.LoomLibraryDetailModal,
  })),
);
const LoomLibrarySaveDraftModal = lazy(() =>
  import("./LoomLibrarySaveDraftModal").then((m) => ({
    default: m.LoomLibrarySaveDraftModal,
  })),
);

class LoomStageErrorBoundary extends Component<
  { children: ReactNode; resetKey: string },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  override render() {
    if (this.state.error) {
      return (
        <PageCrashFallback
          title={translate`Canvas rendering error`}
          description={translate`Please reload the canvas. Existing cards and content will not be lost.`}
          error={this.state.error}
          primaryLabel={translate`Reload`}
          onPrimary={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}

type OpenFileTabKind =
  | "document"
  | "reasoning"
  | "presentation"
  | "webpage"
  | "storyboard"
  | "video"
  | "table"
  | "image"
  | "browser"
  | "raw";

interface OpenFileTab {
  readonly path: string;
  readonly name: string;
  readonly kind: OpenFileTabKind;
  readonly content: string;
  readonly mimeType: string;
  readonly syncOrigin?: "self" | "external";
  readonly tableData?: CanvasTableData;
  readonly browserSessionId?: string;
  readonly browserNodeId?: string;
  readonly browserInitialUrl?: string;
  readonly browserInitialMode?: "desktop" | "mobile";
}

export interface LoomCanvasStageProps {
  agentId: string;
  projectId: string;
  projectTitle: string;
  bots: readonly Bot[];
  transcript: readonly ThreadMessage[];
  isAgentRunning?: boolean;
  isActive?: boolean;
  locateCardRequest?: { projectId: string; cardId: string; nonce: number } | null;
  onSendMessage: (text: string, attachments?: File[]) => Promise<void>;
  onStageAttachments: (files: readonly File[]) => boolean;
  onSwitchToChat?: () => void;
  onOpenWorkflows?: (workflowId?: string) => void;
  onOpenIntegrations?: () => void;
  onOpenInspiration?: () => void;
  onListMcpServers?: () => Promise<readonly LoomFigmaMcpServerLike[]>;
  onConnectMcpServer?: (serverId: string) => Promise<void>;
  onProjectsMutated?: () => void;
  onActiveTabChange?: (hasActiveTab: boolean) => void;
  onDetailComposerScopeChange?: (scope: CanvasDetailComposerScope | null) => void;
}

const INTERNAL_CARD_STEM_RE =
  /^(?:canvas-)?(?:basic-(?:text|sketch|page|storyboard|video|audio|table)|ppt|webpage|page|doc|clip|sketch)-[a-z0-9_-]+$/i;
const TAB_LEADING_TIMESTAMP_RE = /^\d{10,14}[-_]+/;
const TAB_GENERIC_TITLES = new Set([
  "未命名",
  "未命名文档",
  "未命名网页",
  "未命名演示",
  "未命名演示文稿",
  "未命名白板",
  "document",
  "untitled",
  "index",
]);

function extractHtmlFriendlyTitle(html: string, isPresentation: boolean): string | null {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const candidateTitle = titleMatch?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  if (
    candidateTitle &&
    !INTERNAL_CARD_STEM_RE.test(candidateTitle) &&
    !TAB_GENERIC_TITLES.has(candidateTitle.toLowerCase())
  ) {
    return candidateTitle.slice(0, 32);
  }
  if (isPresentation) {
    const slideTitle = /data-slide-title=["']([^"']+)["']/i.exec(html)?.[1]?.trim() ?? "";
    if (
      slideTitle &&
      !INTERNAL_CARD_STEM_RE.test(slideTitle) &&
      !TAB_GENERIC_TITLES.has(slideTitle.toLowerCase())
    ) {
      return slideTitle.slice(0, 32);
    }
  }
  const heading = /<h[12][^>]*>([\s\S]*?)<\/h[12]>/i
    .exec(html)?.[1]
    ?.replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (
    heading &&
    !INTERNAL_CARD_STEM_RE.test(heading) &&
    !TAB_GENERIC_TITLES.has(heading.toLowerCase())
  ) {
    return heading.slice(0, 32);
  }
  return null;
}

function extractJsonFriendlyTitle(raw: string): string | null {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as { title?: unknown; name?: unknown };
    const candidate =
      (typeof parsed.title === "string" && parsed.title.trim()) ||
      (typeof parsed.name === "string" && parsed.name.trim()) ||
      "";
    if (
      candidate &&
      !INTERNAL_CARD_STEM_RE.test(candidate) &&
      !TAB_GENERIC_TITLES.has(candidate.toLowerCase())
    ) {
      return candidate.slice(0, 32);
    }
  } catch {
    // Ignore malformed JSON.
  }
  return null;
}

function friendlyTabName(filePath: string, content: string, kind: OpenFileTabKind): string {
  const rawLeaf = filePath.split("/").at(-1) || filePath;
  const leaf =
    rawLeaf.replace(TAB_LEADING_TIMESTAMP_RE, "").replace(TAB_LEADING_TIMESTAMP_RE, "") || rawLeaf;
  const stem = leaf.replace(
    /\.(md|markdown|txt|reasoning\.json|sketch\.json|storyboard\.json|timeline\.json|deck\.html?|slides\.html?|ppt\.html?|html?)$/i,
    "",
  );
  if (kind === "webpage" || kind === "presentation") {
    const htmlTitle = extractHtmlFriendlyTitle(content, kind === "presentation");
    if (htmlTitle) return htmlTitle;
  }
  if (kind === "reasoning" || kind === "storyboard" || isTimelineManifestPath(filePath)) {
    const jsonTitle = extractJsonFriendlyTitle(content);
    if (jsonTitle) return jsonTitle;
  }
  if (kind === "document" && content.trim()) {
    const leadingH1 = extractLeadingMarkdownHeading(content, 2);
    if (leadingH1 && !TAB_GENERIC_TITLES.has(leadingH1.toLowerCase())) {
      return leadingH1.slice(0, 32);
    }
  }
  if (stem && !INTERNAL_CARD_STEM_RE.test(stem)) {
    if (
      /\.(?:md|markdown|txt|html?|reasoning\.json|sketch\.json|storyboard\.json|timeline\.json)$/i.test(
        leaf,
      )
    ) {
      return stem;
    }
    return leaf;
  }
  if (kind === "document") {
    const firstLine = content
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, "").trim())
      .find((l) => l.length > 0 && !l.startsWith("![") && !INTERNAL_CARD_STEM_RE.test(l));
    if (firstLine) return firstLine.slice(0, 24);
    return translate`Untitled Document`;
  }
  if (kind === "reasoning") return translate`Reasoning Whiteboard`;
  if (kind === "webpage") return translate`Untitled Webpage`;
  if (kind === "presentation") return translate`Untitled Presentation`;
  if (kind === "storyboard") {
    return isTimelineManifestPath(filePath) ? translate`Timeline` : translate`Storyboard`;
  }
  if (kind === "video") return translate`Video`;
  if (kind === "table") return translate`Data Table`;
  return translate`Untitled File`;
}

function readDocumentTheme(): "light" | "dark" {
  if (typeof document === "undefined") return "light";
  const root = document.documentElement;
  const scheme = root.dataset.theme || root.dataset.openbotColorScheme;
  if (scheme === "dark" || root.classList.contains("dark")) return "dark";
  return "light";
}

function inferTabKind(filePath: string, content: string, mimeType?: string): OpenFileTabKind {
  const lower = filePath.toLowerCase();
  if (isReasoningFilePath(filePath) || /\.(?:reasoning|sketch)\.json$/i.test(lower)) {
    return "reasoning";
  }
  if (/\.storyboard\.json$/i.test(lower) || isTimelineManifestPath(filePath)) return "storyboard";
  if (/\.(mp4|webm|mov|m4v)$/i.test(lower) || mimeType?.startsWith("video/")) {
    return "video";
  }
  if (/\.(png|jpe?g|webp|gif|avif|svg)$/i.test(lower) || mimeType?.startsWith("image/")) {
    return "image";
  }
  if (/\.html?$/i.test(lower) || mimeType === "text/html") {
    if (
      /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(content) ||
      /(?:^|\/)(?:presentations?|decks?|slides?|ppt)\//i.test(lower) ||
      /canvas-ppt-/i.test(lower)
    ) {
      return "presentation";
    }
    return "webpage";
  }
  if (
    /\.(md|markdown|txt|pdf)$/i.test(lower) ||
    mimeType?.startsWith("text/markdown") ||
    mimeType === "application/pdf"
  ) {
    return "document";
  }
  if (isSpreadsheetFile(mimeType ?? "", filePath)) {
    return "table";
  }
  return "raw";
}

function focusOdbComposer(): void {
  window.setTimeout(() => {
    window.focus();
    const textarea = document.querySelector<HTMLElement>(
      '[data-testid="composer-bar"] [data-composer-input="true"], [data-testid="composer-bar"] [data-testid="composer-input"], [data-testid="composer-bar"] textarea[name="chat-message"], textarea[name="chat-message"], textarea[data-composer-input], [data-testid="composer-input"]',
    );
    textarea?.focus({ preventScroll: true });
  }, 16);
}

function stageTextIntoOdbComposer(text: string): void {
  const input = document.querySelector<HTMLElement & { value?: string }>(
    '[data-testid="composer-bar"] [data-composer-input="true"], [data-testid="composer-bar"] [data-testid="composer-input"], [data-testid="composer-bar"] textarea[name="chat-message"], textarea[name="chat-message"], textarea[data-composer-input], [data-testid="composer-input"]',
  );
  if (!input) return;
  const existing = (input.value ?? input.textContent ?? "").trim();
  const next = existing ? `${existing}\n${text}` : text;
  input.focus({ preventScroll: true });
  if (input instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    if (setter) setter.call(input, next);
    else input.value = next;
  } else {
    input.value = next;
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function tabIcon(kind: OpenFileTabKind) {
  switch (kind) {
    case "document":
      return <FileText className="size-3.5" />;
    case "reasoning":
      return <Workflow className="size-3.5" />;
    case "presentation":
      return <Monitor className="size-3.5" />;
    case "webpage":
      return <FileCode2 className="size-3.5" />;
    case "storyboard":
    case "video":
      return <Film className="size-3.5" />;
    case "table":
      return <Table2 className="size-3.5" />;
    case "image":
      return <ImageIcon className="size-3.5" />;
    case "browser":
      return <Globe className="size-3.5" />;
    default:
      return <FileText className="size-3.5" />;
  }
}

function extractMessageBody(msg: ThreadMessage): string {
  return msg.blocks
    .map((block) => (block.kind === "text" ? block.text : ""))
    .filter(Boolean)
    .join("\n");
}

type InsertableNodeKind =
  | "image"
  | "text"
  | "sketch"
  | "browser"
  | "page"
  | "presentation"
  | "storyboard"
  | "video"
  | "clip";

const CREATE_NODE_GROUPS = [
  {
    title: msg`Basics`,
    items: [
      {
        kind: "image" as const,
        label: msg`Image`,
        icon: <ImageIcon className="size-3.5 text-[#3B5BDB]" />,
        badgeBg: "bg-[#EEF2FF] dark:bg-blue-500/15",
      },
      {
        kind: "text" as const,
        label: msg`Text`,
        icon: <FileText className="size-3.5 text-[#6741D9]" />,
        badgeBg: "bg-[#F3F0FF] dark:bg-violet-500/15",
      },
      {
        kind: "sketch" as const,
        label: msg`Whiteboard`,
        icon: <Workflow className="size-3.5 text-[#D97706]" />,
        badgeBg: "bg-[#FFF4E6] dark:bg-amber-500/15",
      },
      {
        kind: "browser" as const,
        label: msg`Browser`,
        icon: <Globe className="size-3.5 text-sky-600 dark:text-sky-400" />,
        badgeBg: "bg-sky-500/10 dark:bg-sky-500/15",
      },
    ],
  },
  {
    title: msg`Deliverables`,
    items: [
      {
        kind: "page" as const,
        label: msg`Webpage`,
        icon: <FileCode2 className="size-3.5 text-[#0F766E]" />,
        badgeBg: "bg-[#E6FCF5] dark:bg-teal-500/15",
      },
      {
        kind: "presentation" as const,
        label: msg`Slides`,
        icon: <Monitor className="size-3.5 text-[#C2410C]" />,
        badgeBg: "bg-[#FFF0EB] dark:bg-orange-500/15",
      },
    ],
  },
  {
    title: msg`Motion & Video`,
    items: [
      {
        kind: "video" as const,
        label: msg`Video`,
        icon: <Video className="size-3.5 text-[#BE185D]" />,
        badgeBg: "bg-[#FFF0F6] dark:bg-pink-500/15",
      },
      {
        kind: "audio" as const,
        label: msg`Audio`,
        icon: <Music2 className="size-3.5 text-cyan-600 dark:text-cyan-400" />,
        badgeBg: "bg-cyan-500/10 dark:bg-cyan-500/15",
      },
      {
        kind: "clip" as const,
        label: msg`Timeline`,
        icon: <Clapperboard className="size-3.5 text-[#475569]" />,
        badgeBg: "bg-[#F1F5F9] dark:bg-slate-500/15",
      },
    ],
  },
];

const NEW_FILE_ITEMS = [
  {
    kind: "document" as const,
    label: msg`New Document`,
    icon: <FileText className="size-3.5 text-muted-foreground" />,
  },
  {
    kind: "reasoning" as const,
    label: msg`New Whiteboard`,
    icon: <Workflow className="size-3.5 text-muted-foreground" />,
  },
  {
    kind: "webpage" as const,
    label: msg`New Webpage`,
    icon: <FileCode2 className="size-3.5 text-muted-foreground" />,
  },
  {
    kind: "presentation" as const,
    label: msg`New Presentation`,
    icon: <Monitor className="size-3.5 text-muted-foreground" />,
  },
];

/**
 * Unified Ethereal Mist & Obsidian Canvas Stage (aligned with ui.html).
 * - Top-Left floating capsule: 主画布 + open detail editor tabs + '+' new artifact menu
 * - Top-Right unified floating capsule: 撤销 | 重做 | - 缩放% + | 适应视图 | 小地图
 * - Left vertical centered floating dock: + (insert cards + Figma import) | 指针/平移 | 项目文件
 * - Full AI card generation feedback loop (text + artifact progress & results)
 */
const PENDING_TEXT_JOB_TTL_MS = 15 * 60 * 1000;

interface PendingCanvasTextJob {
  readonly binding: NonNullable<LoomAgentTaskDisplay["canvasTextGeneration"]>;
  readonly jobId: string;
  readonly createdAt: number;
}

function pendingTextJobsStorageKey(agentId: string, projectId: string): string {
  return `loom:pending-text-jobs:${agentId}:${projectId}`;
}

function readPersistedPendingTextJobs(agentId: string, projectId: string): PendingCanvasTextJob[] {
  try {
    const raw = window.localStorage.getItem(pendingTextJobsStorageKey(agentId, projectId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(
      (entry): entry is PendingCanvasTextJob =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof entry.jobId === "string" &&
        Boolean(entry.binding) &&
        typeof entry.binding.requestId === "string" &&
        typeof entry.binding.nodeId === "string" &&
        typeof entry.createdAt === "number" &&
        now - entry.createdAt <= PENDING_TEXT_JOB_TTL_MS,
    );
  } catch {
    return [];
  }
}

function writePersistedPendingTextJobs(
  agentId: string,
  projectId: string,
  jobs: readonly PendingCanvasTextJob[],
): void {
  try {
    const key = pendingTextJobsStorageKey(agentId, projectId);
    if (jobs.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(jobs));
    }
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

interface PendingCanvasArtifactJob {
  readonly binding: NonNullable<LoomAgentTaskDisplay["canvasArtifactGeneration"]>;
  readonly jobId: string;
  readonly createdAt: number;
}

function pendingArtifactJobsStorageKey(agentId: string, projectId: string): string {
  return `loom:pending-artifact-jobs:${agentId}:${projectId}`;
}

function readPersistedPendingArtifactJobs(
  agentId: string,
  projectId: string,
): PendingCanvasArtifactJob[] {
  try {
    const raw = window.localStorage.getItem(pendingArtifactJobsStorageKey(agentId, projectId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(
      (entry): entry is PendingCanvasArtifactJob =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof entry.jobId === "string" &&
        Boolean(entry.binding) &&
        typeof entry.binding.requestId === "string" &&
        typeof entry.binding.nodeId === "string" &&
        (entry.binding.format === "html" || entry.binding.format === "presentation") &&
        typeof entry.createdAt === "number" &&
        now - entry.createdAt <= PENDING_TEXT_JOB_TTL_MS,
    );
  } catch {
    return [];
  }
}

function writePersistedPendingArtifactJobs(
  agentId: string,
  projectId: string,
  jobs: readonly PendingCanvasArtifactJob[],
): void {
  try {
    const key = pendingArtifactJobsStorageKey(agentId, projectId);
    if (jobs.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(jobs));
    }
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

async function encodeImageFilesForBackgroundJob(
  files: readonly File[],
): Promise<Array<{ name: string; mimeType: string; base64: string }>> {
  return Promise.all(
    files.map(async (file) => ({
      name: file.name,
      mimeType: file.type || "image/png",
      base64: await fileToBase64(file),
    })),
  );
}

type CanvasViewActionDetail =
  | {
      action:
        | "zoom-in"
        | "zoom-out"
        | "fit-view"
        | "tidy-connections"
        | "tidy-task-type"
        | "toggle-connections";
    }
  | { action: "zoom-to"; zoom: number }
  | { action: "set-background"; background: "dots" | "grid" | "none" }
  | { action: "set-tone"; tone: "default" | "warm-gray" | "cool-gray" };

const CanvasToolModeToggle = memo(function CanvasToolModeToggle() {
  const [canvasTool, setCanvasTool] = useState<"pointer" | "hand">("pointer");
  const toolRef = useRef<"pointer" | "hand">("pointer");

  useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-tool-state", (_detail, event) => {
      const tool = (event as CustomEvent<{ tool?: "pointer" | "hand" }>).detail?.tool;
      if (tool === "pointer" || tool === "hand") {
        toolRef.current = tool;
        setCanvasTool(tool);
      }
    });
  }, []);

  const toggle = useCallback(() => {
    const next = toolRef.current === "pointer" ? "hand" : "pointer";
    toolRef.current = next;
    setCanvasTool(next);
    emitLoomCanvasEvent("loom:canvas-tool-action", { action: "set-tool", tool: next });
  }, []);

  const { t } = useLingui();

  return (
    <IconTooltip
      side="inline-end"
      label={
        canvasTool === "pointer"
          ? t`Select mode (V) · Click for hand`
          : t`Hand mode (H) · Click for select`
      }
    >
      <button
        type="button"
        data-testid="canvas-tool-mode-toggle"
        onClick={toggle}
        aria-label={
          canvasTool === "pointer"
            ? t`Select tool (click to switch to hand pan)`
            : t`Hand tool (click to switch to select)`
        }
        className="flex size-[34px] items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90"
      >
        {canvasTool === "pointer" ? (
          <MousePointer2 className="size-4" />
        ) : (
          <Hand className="size-4" />
        )}
      </button>
    </IconTooltip>
  );
});

const CanvasBottomHudCapsule = memo(function CanvasBottomHudCapsule({
  hidden,
  settingsMenuOpen,
  onToggleSettingsMenu,
  onCloseSettingsMenu,
  dispatchViewAction,
  dispatchHistoryAction,
}: {
  hidden: boolean;
  settingsMenuOpen: boolean;
  onToggleSettingsMenu: () => void;
  onCloseSettingsMenu: () => void;
  dispatchViewAction: (detail: CanvasViewActionDetail) => void;
  dispatchHistoryAction: (action: "undo" | "redo") => void;
}) {
  const { t } = useLingui();
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [canvasBackground, setCanvasBackground] = useState<"dots" | "grid" | "none">("dots");
  const [canvasTone, setCanvasTone] = useState<"default" | "warm-gray" | "cool-gray">("default");
  const [connectionsVisible, setConnectionsVisible] = useState(true);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [historyState, setHistoryState] = useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  });

  useEffect(() => {
    const offView = onLoomCanvasEvent("loom:canvas-view-state", (_detail, event) => {
      const detail = (
        event as CustomEvent<{
          zoom?: number;
          background?: "dots" | "grid" | "none";
          tone?: "default" | "warm-gray" | "cool-gray";
          connectionsVisible?: boolean;
        }>
      ).detail;
      if (typeof detail?.zoom === "number" && Number.isFinite(detail.zoom)) {
        setCanvasZoom((prev) => (prev === detail.zoom ? prev : detail.zoom!));
      }
      if (detail?.background) {
        setCanvasBackground((prev) => (prev === detail.background ? prev : detail.background!));
      }
      if (
        detail?.tone === "default" ||
        detail?.tone === "warm-gray" ||
        detail?.tone === "cool-gray"
      ) {
        const nextTone = detail.tone;
        setCanvasTone((prev) => (prev === nextTone ? prev : nextTone));
      }
      if (typeof detail?.connectionsVisible === "boolean") {
        const nextVis = detail.connectionsVisible;
        setConnectionsVisible((prev) => (prev === nextVis ? prev : nextVis));
      }
    });
    const offMinimap = onLoomCanvasEvent("loom:canvas-minimap-state", (_detail, event) => {
      const open = (event as CustomEvent<{ open?: boolean }>).detail?.open;
      if (typeof open === "boolean") setMinimapOpen((prev) => (prev === open ? prev : open));
    });
    const offHistory = onLoomCanvasEvent("loom:canvas-history-state", (_detail, event) => {
      const detail = (event as CustomEvent<{ canUndo?: boolean; canRedo?: boolean }>).detail;
      if (detail) {
        const nextUndo = Boolean(detail.canUndo);
        const nextRedo = Boolean(detail.canRedo);
        setHistoryState((prev) =>
          prev.canUndo === nextUndo && prev.canRedo === nextRedo
            ? prev
            : { canUndo: nextUndo, canRedo: nextRedo },
        );
      }
    });
    return () => {
      offView();
      offMinimap();
      offHistory();
    };
  }, []);

  if (hidden) return null;

  return (
    <div
      data-loom-hud-popover
      className={`pointer-events-auto absolute bottom-4 start-4 inline-flex h-8 items-center gap-0.5 rounded-full border border-black/[0.06] bg-card/95 px-1.5 text-muted-foreground shadow-[0_2px_10px_rgba(20,21,24,0.05)] transition-colors duration-150 hover:bg-card hover:text-foreground hover:shadow-[0_4px_16px_rgba(20,21,24,0.08)] dark:border-border ${
        settingsMenuOpen ? "z-[60] bg-card text-foreground" : "z-30"
      }`}
    >
      <button
        type="button"
        onClick={() => emitLoomCanvasEvent("loom:canvas-toggle-minimap")}
        aria-label={t`Minimap`}
        title={minimapOpen ? t`Hide minimap` : t`Show minimap`}
        className={`flex size-6 items-center justify-center rounded-full transition-colors ${
          minimapOpen
            ? "bg-muted text-foreground"
            : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
        }`}
      >
        <MapIcon className="size-3.5" />
      </button>

      <button
        type="button"
        onClick={() => dispatchViewAction({ action: "zoom-to", zoom: 1 })}
        title={t`Click to reset to 100%`}
        className="min-w-[38px] rounded-full px-1.5 py-0.5 text-center font-mono text-caption tabular-nums text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
      >
        {Math.round(canvasZoom * 100)}%
      </button>

      <button
        type="button"
        onClick={() => dispatchViewAction({ action: "fit-view" })}
        aria-label={t`Fit view`}
        title={t`Fit view`}
        className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
      >
        <Maximize2 className="size-3" />
      </button>

      <button
        type="button"
        onClick={() => {
          onCloseSettingsMenu();
          dispatchViewAction({ action: "tidy-connections" });
        }}
        aria-label={t`Arrange Canvas`}
        title={`${t`Arrange Canvas`} (⌥⇧F)`}
        className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
      >
        <LayoutGrid className="size-3.5" />
      </button>

      <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />

      <button
        type="button"
        disabled={!historyState.canUndo}
        onClick={() => dispatchHistoryAction("undo")}
        aria-label={t`Undo`}
        title={t`Undo (⌘Z)`}
        className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
      >
        <Undo2 className="size-3.5" />
      </button>

      <button
        type="button"
        disabled={!historyState.canRedo}
        onClick={() => dispatchHistoryAction("redo")}
        aria-label={t`Redo`}
        title={t`Redo (⇧⌘Z)`}
        className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
      >
        <Redo2 className="size-3.5" />
      </button>

      <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />

      <button
        type="button"
        onClick={onToggleSettingsMenu}
        aria-label={t`Appearance`}
        title={t`Appearance`}
        className={`flex size-6 items-center justify-center rounded-full transition-colors ${
          settingsMenuOpen
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
        }`}
      >
        <SlidersHorizontal className="size-3" />
      </button>

      {settingsMenuOpen ? (
        <div className="rk-hud-pop-up absolute bottom-10 start-0 z-[60] flex w-[216px] flex-col gap-2 rounded-2xl border border-black/[0.08] bg-white p-2.5 shadow-[0_14px_36px_rgba(20,21,24,0.14),0_2px_6px_rgba(20,21,24,0.05)] dark:border-border dark:bg-card">
          <div className="flex flex-col gap-1.5 px-1">
            <span className="text-caption font-medium tracking-wide text-muted-foreground/80">
              {t`Background Style`}
            </span>
            <div className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-muted/70 p-0.5">
              {(
                [
                  { id: "dots", label: t`Dots` },
                  { id: "grid", label: t`Grid` },
                  { id: "none", label: t`Clean` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    dispatchViewAction({ action: "set-background", background: opt.id })
                  }
                  className={`h-7 rounded-[8px] text-label font-medium transition-colors ${
                    canvasBackground === opt.id
                      ? "bg-white text-foreground shadow-[0_1px_3px_rgba(20,21,24,0.08)] dark:bg-background"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5 px-1">
            <span className="text-caption font-medium tracking-wide text-muted-foreground/80">
              {t`Canvas Tone`}
            </span>
            <div className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-muted/70 p-0.5">
              {(
                [
                  { id: "default", label: t`Mist` },
                  { id: "warm-gray", label: t`Warm` },
                  { id: "cool-gray", label: t`Cool` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => dispatchViewAction({ action: "set-tone", tone: opt.id })}
                  className={`h-7 rounded-[8px] text-label font-medium transition-colors ${
                    canvasTone === opt.id
                      ? "bg-white text-foreground shadow-[0_1px_3px_rgba(20,21,24,0.08)] dark:bg-background"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <span className="h-px w-full bg-border/60" aria-hidden="true" />

          <label className="flex h-8 cursor-pointer items-center justify-between rounded-lg px-2 text-body-sm text-foreground transition-colors hover:bg-muted/70">
            <span className="inline-flex items-center gap-2">
              {connectionsVisible ? (
                <Eye className="size-3.5 text-muted-foreground" />
              ) : (
                <EyeOff className="size-3.5 text-muted-foreground" />
              )}
              <span>{t`Reference links`}</span>
            </span>
            <Switch
              size="sm"
              checked={connectionsVisible}
              aria-label={t`Reference links`}
              onCheckedChange={() => dispatchViewAction({ action: "toggle-connections" })}
            />
          </label>
        </div>
      ) : null}
    </div>
  );
});

const ProjectFilesToggleButton = memo(function ProjectFilesToggleButton({
  onBeforeToggle,
}: {
  onBeforeToggle: () => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    return onLoomCanvasEvent("loom:project-assets-state", (_detail, event) => {
      const next = (event as CustomEvent<{ open?: boolean }>).detail?.open;
      if (typeof next === "boolean") setOpen(next);
    });
  }, []);

  return (
    <IconTooltip side="inline-end" label={open ? t`Collapse project files` : t`Project files`}>
      <button
        type="button"
        onClick={() => {
          onBeforeToggle();
          emitLoomCanvasEvent("loom:toggle-project-assets");
        }}
        aria-label={t`Project files`}
        className={`flex size-[34px] items-center justify-center rounded-full transition-colors ${
          open
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
        }`}
      >
        <FolderOpen className="size-4" />
      </button>
    </IconTooltip>
  );
});

export const LoomCanvasStage = memo(function LoomCanvasStage({
  agentId,
  projectId,
  projectTitle,
  bots,
  transcript,
  isAgentRunning = false,
  isActive = true,
  locateCardRequest,
  onSendMessage,
  onStageAttachments,
  onSwitchToChat,
  onOpenWorkflows,
  onOpenIntegrations,
  onOpenInspiration,
  onListMcpServers,
  onConnectMcpServer,
  onProjectsMutated,
  onActiveTabChange,
  onDetailComposerScopeChange,
}: LoomCanvasStageProps) {
  const { t, i18n } = useLingui();
  const activeLocale = i18n.locale === "zh-CN" ? "zh-CN" : "en";
  const [openTabs, setOpenTabs] = useState<OpenFileTab[]>([]);
  const openTabsRef = useRef(openTabs);
  openTabsRef.current = openTabs;
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);

  // Auto-upgrade any previously opened spreadsheet raw tab after HMR or session restore.
  useEffect(() => {
    setOpenTabs((prev) => {
      let changed = false;
      const next = prev.map((tab) => {
        if (tab.kind === "raw" && isSpreadsheetFile(tab.mimeType, tab.path)) {
          changed = true;
          return { ...tab, kind: "table" as const };
        }
        return tab;
      });
      return changed ? next : prev;
    });
  }, []);
  const selectedNodeIdsRef = useRef<string[]>([]);
  const liveFocusTimerRef = useRef<number | null>(null);
  const [detailSelections, setDetailSelections] = useState<CanvasDetailComposerSelection[]>([]);
  const [presentationPresentMode, setPresentationPresentMode] = useState(false);
  const [presentationSlideScope, setPresentationSlideScope] = useState<{
    slideIndex: number;
    totalSlides: number;
    slideTitle: string;
    outline: string;
    displayTitle: string;
  } | null>(null);
  const [timelineDetailScope, setTimelineDetailScope] = useState<LoomTimelineDetailScope | null>(
    null,
  );
  const detailFlushSaveRef = useRef<(() => Promise<void>) | null>(null);
  const [rawModeByPath, setRawModeByPath] = useState<Record<string, boolean>>({});
  const [docImagePreview, setDocImagePreview] = useState<{
    src: string;
    alt?: string;
    caption?: string;
  } | null>(null);
  const [editorTheme, setEditorTheme] = useState<"light" | "dark">(() => readDocumentTheme());

  // Floating HUD states (mutually exclusive popovers + full canvas view settings)
  const [openMenu, setOpenMenu] = useState<
    "none" | "new-tab" | "card-picker" | "workflow-picker" | "canvas-settings"
  >("none");
  const [workflowPickerItems, setWorkflowPickerItems] = useState<LoomCanvasWorkflowSummary[]>([]);
  const [workflowPickerLoading, setWorkflowPickerLoading] = useState(false);
  const [workflowPickerQuery, setWorkflowPickerQuery] = useState("");
  const workflowPickerLoadedRef = useRef(false);
  const [figmaModalOpen, setFigmaModalOpen] = useState(false);
  const [inspectedAsset, setInspectedAsset] = useState<LoomPersonalAsset | null>(null);
  const [pendingSaveDraft, setPendingSaveDraft] = useState<LoomLibrarySaveDraftRequest | null>(
    null,
  );
  const pendingSaveDraftRef = useRef<LoomLibrarySaveDraftRequest | null>(null);
  pendingSaveDraftRef.current = pendingSaveDraft;
  const handleCloseSaveDraft = useCallback((saved: boolean) => {
    const activeDraft = pendingSaveDraftRef.current;
    pendingSaveDraftRef.current = null;
    setPendingSaveDraft(null);
    activeDraft?.resolve?.(saved);
  }, []);
  const filesDrawerOpenRef = useRef(false);
  const closeAllHudMenus = useCallback(() => setOpenMenu("none"), []);
  const toggleSettingsMenu = useCallback(
    () => setOpenMenu((prev) => (prev === "canvas-settings" ? "none" : "canvas-settings")),
    [],
  );
  const stageRootRef = useRef<HTMLDivElement>(null);

  const cardPickerOpen = openMenu === "card-picker";
  const workflowPickerOpen = openMenu === "workflow-picker";
  const newTabMenuOpen = openMenu === "new-tab";
  const settingsMenuOpen = openMenu === "canvas-settings";

  // Close floating popovers on Escape or outside pointerdown
  useEffect(() => {
    if (openMenu === "none") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu("none");
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-loom-hud-popover]")) return;
      setOpenMenu("none");
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [openMenu]);

  // Listen for drawer/collector "edit library asset" inspector requests
  useEffect(() => {
    const onOpenInspector = (event: Event) => {
      const detail = (event as CustomEvent<{ assetId?: string }>).detail;
      const assetId = detail?.assetId?.trim();
      if (!assetId) return;
      void loomPersonalAssetsApi
        .list()
        .then((res) => {
          const found = res.assets.find((item) => item.id === assetId && !item.deletedAt);
          if (found) setInspectedAsset(found);
        })
        .catch(() => undefined);
    };
    window.addEventListener("loom:open-library-inspector", onOpenInspector);
    return () => window.removeEventListener("loom:open-library-inspector", onOpenInspector);
  }, []);

  // Listen for canvas card / project file / collector "save to library" draft requests
  useEffect(() => {
    const onOpenSaveDraft = (event: Event) => {
      if (!isActive) return;
      if (
        !(event instanceof CustomEvent) ||
        typeof event.detail !== "object" ||
        event.detail === null
      ) {
        return;
      }
      const detail = event.detail as {
        agentId?: unknown;
        handled?: boolean;
        draft?: {
          name?: unknown;
          filename?: unknown;
          kind?: unknown;
          mime?: unknown;
          size?: unknown;
          sourcePath?: unknown;
          nodeId?: unknown;
          text?: unknown;
          url?: unknown;
          previewUrl?: unknown;
        };
        resolve?: (saved: boolean) => void;
        reject?: (error: Error) => void;
      };
      const targetAgent =
        typeof detail.agentId === "string" && detail.agentId ? detail.agentId : agentId;
      if (targetAgent && agentId && targetAgent !== agentId) return;
      const d = detail.draft;
      if (!d || typeof d.name !== "string" || typeof d.kind !== "string") return;

      detail.handled = true;
      let settled = false;
      const settle = (saved: boolean) => {
        if (settled) return;
        settled = true;
        detail.resolve?.(saved);
      };

      const prevDraft = pendingSaveDraftRef.current;
      if (prevDraft) {
        prevDraft.resolve?.(false);
      }

      const nextRequest: LoomLibrarySaveDraftRequest = {
        draftId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        agentId: targetAgent || agentId,
        draft: {
          name: d.name,
          filename: typeof d.filename === "string" && d.filename ? d.filename : d.name,
          kind: d.kind as LoomPersonalAssetKind,
          mime: typeof d.mime === "string" && d.mime ? d.mime : "application/octet-stream",
          ...(typeof d.size === "number" ? { size: d.size } : {}),
          ...(typeof d.sourcePath === "string" && d.sourcePath ? { sourcePath: d.sourcePath } : {}),
          ...(typeof d.nodeId === "string" && d.nodeId ? { nodeId: d.nodeId } : {}),
          ...(typeof d.text === "string" ? { text: d.text } : {}),
          ...(typeof d.url === "string" && d.url ? { url: d.url } : {}),
          ...(typeof d.previewUrl === "string" && d.previewUrl ? { previewUrl: d.previewUrl } : {}),
        },
        resolve: settle,
        reject: detail.reject,
      };
      pendingSaveDraftRef.current = nextRequest;
      setPendingSaveDraft(nextRequest);
    };
    window.addEventListener("loom:open-library-save-draft", onOpenSaveDraft);
    return () => {
      window.removeEventListener("loom:open-library-save-draft", onOpenSaveDraft);
      const stale = pendingSaveDraftRef.current;
      if (stale) {
        pendingSaveDraftRef.current = null;
        setPendingSaveDraft(null);
        stale.resolve?.(false);
      }
    };
  }, [agentId, isActive]);

  // Hide any native collector WebContentsView when a modal or detail overlay covers the canvas
  useEffect(() => {
    const overlayOpen = Boolean(
      inspectedAsset || pendingSaveDraft || figmaModalOpen || activeTabPath,
    );
    window.dispatchEvent(
      new CustomEvent("loom:inspector-visibility-changed", { detail: { open: overlayOpen } }),
    );
  }, [activeTabPath, figmaModalOpen, inspectedAsset, pendingSaveDraft]);

  const botsById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);

  const inspectedLibraryItem = useMemo<LibraryItem | null>(() => {
    if (!inspectedAsset) return null;
    const latest = inspectedAsset.versions.at(-1);
    const mimeType = latest?.mime || "application/octet-stream";
    const fileHint = latest?.filename || inspectedAsset.source?.filename || inspectedAsset.name;
    const modality = classifyLibraryModality(fileHint, mimeType, inspectedAsset.kind);
    const subkind = classifyLibrarySubkind(fileHint, inspectedAsset.kind);
    const extMatch = /\.([a-zA-Z0-9]{1,8})$/.exec(fileHint.trim());
    const extLabel =
      modality === "whiteboard"
        ? t`Whiteboard`
        : subkind === "clip"
          ? t`Clip`
          : subkind === "storyboard"
            ? t`Storyboard`
            : modality === "presentation"
              ? "PPT"
              : (extMatch?.[1]?.toUpperCase() ?? "FILE");
    return {
      key: `personal:${inspectedAsset.id}`,
      sourceType: "personal",
      id: inspectedAsset.id,
      name: inspectedAsset.name,
      description: inspectedAsset.description,
      mimeType,
      extLabel,
      modality,
      ...(subkind ? { subkind } : {}),
      sizeBytes: latest?.size ?? 0,
      createdAtMs: inspectedAsset.createdAt || inspectedAsset.updatedAt,
      botId: resolvePersonalAssetBotId(
        inspectedAsset.source?.projectId,
        bots.map((b) => b.id),
      ),
      spaceId: inspectedAsset.spaceId ?? null,
      tags: Array.from(new Set([...inspectedAsset.tags, ...(inspectedAsset.aiTags ?? [])])),
      rating: inspectedAsset.rating ?? null,
      style: inspectedAsset.style || undefined,
      usage: inspectedAsset.usage || undefined,
      previewUrl: loomPersonalAssetsApi.fileUrl(inspectedAsset.id, latest?.id),
      personalAsset: inspectedAsset,
    };
  }, [bots, inspectedAsset, t]);

  // Card AI generation feedback loop
  const [textGenerationResults, setTextGenerationResults] = useState<
    LoomCanvasTextGenerationResult[]
  >([]);
  const [artifactGenerationResults, setArtifactGenerationResults] = useState<
    LoomCanvasArtifactGenerationResult[]
  >([]);
  const [artifactGenerationProgress, setArtifactGenerationProgress] = useState<
    LoomCanvasArtifactGenerationResult[]
  >([]);
  const pendingTextTasksRef = useRef<PendingCanvasTextTask[]>([]);
  const pendingArtifactTasksRef = useRef<PendingCanvasArtifactTask[]>([]);
  const wasAgentRunningRef = useRef(isAgentRunning);

  const botsRef = useRef(bots);
  botsRef.current = bots;
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;
  const onSendMessageRef = useRef(onSendMessage);
  onSendMessageRef.current = onSendMessage;
  const onStageAttachmentsRef = useRef(onStageAttachments);
  onStageAttachmentsRef.current = onStageAttachments;
  const onProjectsMutatedRef = useRef(onProjectsMutated);
  onProjectsMutatedRef.current = onProjectsMutated;
  const onSwitchToChatRef = useRef(onSwitchToChat);
  onSwitchToChatRef.current = onSwitchToChat;

  const backend = useMemo(
    () =>
      createOdbLoomBackend({
        getAgents: () => botsRef.current.map((b) => ({ id: b.id, name: b.name })),
      }),
    [],
  );
  const ports = useMemo(() => createOdbLoomPorts(backend), [backend]);

  const showToast = useCallback((msg: string) => {
    if (
      /fail|error|exception|timed?\s*out|unable|unavailable|could not|cannot|失败|错误|异常|未能|超时|无法|不可用/i.test(
        msg,
      )
    ) {
      toast.error(humanizeUiError(msg));
    } else if (/in settings|configure .* settings|请在设置|先配置/i.test(msg)) {
      toast.warning(msg);
    } else {
      toast.success(msg);
    }
  }, []);

  const toastAdapter = useMemo(
    () => ({
      info: (message: string) => toast.info(message),
      success: (message: string) => toast.success(message),
      error: (message: string) => toast.error(humanizeUiError(message)),
    }),
    [],
  );

  // Live theme observer so editors & canvas stay 100% in sync with DesignPod appearance
  useEffect(() => {
    const sync = () => {
      const next = readDocumentTheme();
      setEditorTheme(next);
      if (document.documentElement.dataset.openbotColorScheme !== next) {
        document.documentElement.dataset.openbotColorScheme = next;
      }
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-openbot-color-scheme", "class"],
    });
    return () => observer.disconnect();
  }, []);

  // Track project assets drawer open state in a ref (all visual HUD pills subscribe locally
  // so zoom/tool/minimap/history updates never re-render the 3k-line stage shell).
  useEffect(() => {
    return onLoomCanvasEvent("loom:project-assets-state", (_detail, event) => {
      const open = (event as CustomEvent<{ open?: boolean }>).detail?.open;
      if (typeof open === "boolean") filesDrawerOpenRef.current = open;
    });
  }, []);

  // Reset open sub-tabs & hydrate pending tasks when switching agent or project
  useEffect(() => {
    setOpenTabs([]);
    setActiveTabPath(null);
    selectedNodeIdsRef.current = [];
    setOpenMenu("none");
    pendingTextTasksRef.current = readPersistedPendingTexts(agentId, projectId);
    pendingArtifactTasksRef.current = readPersistedPendingArtifacts(agentId, projectId);
  }, [agentId, projectId]);

  // Track currently selected canvas node IDs in a ref (never re-rendering the 3k-line
  // stage shell on every card click) and debounce syncing live focus to .loom/live-focus.json.
  const liveFocusContextRef = useRef({
    agentId,
    isActive,
    activeTabPath,
    projectId,
    projectTitle,
    fileSyncPort: ports.fileSyncPort,
  });
  liveFocusContextRef.current = {
    agentId,
    isActive,
    activeTabPath,
    projectId,
    projectTitle,
    fileSyncPort: ports.fileSyncPort,
  };
  useEffect(() => {
    const offSelection = onLoomCanvasEvent("loom:canvas-selection-changed", (detail) => {
      const ids = Array.isArray(detail?.selectedIds)
        ? detail.selectedIds.filter(
            (id): id is string => typeof id === "string" && id.trim().length > 0,
          )
        : [];
      const prev = selectedNodeIdsRef.current;
      if (prev.length === ids.length && prev.every((v, idx) => v === ids[idx])) return;
      selectedNodeIdsRef.current = ids;
      if (liveFocusTimerRef.current !== null) {
        window.clearTimeout(liveFocusTimerRef.current);
      }
      liveFocusTimerRef.current = window.setTimeout(() => {
        liveFocusTimerRef.current = null;
        const ctx = liveFocusContextRef.current;
        if (!ctx.agentId || !ctx.isActive || ctx.activeTabPath) return;
        publishLoomLiveFocusWith(ctx.fileSyncPort, {
          agentId: ctx.agentId,
          projectId: ctx.projectId,
          projectTitle: ctx.projectTitle,
          activeView: "canvas",
          selectedNodeIds: selectedNodeIdsRef.current,
        });
      }, 180);
    });
    return () => {
      offSelection();
      if (liveFocusTimerRef.current !== null) {
        window.clearTimeout(liveFocusTimerRef.current);
        liveFocusTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!agentId) return;
    if (liveFocusTimerRef.current !== null) {
      window.clearTimeout(liveFocusTimerRef.current);
      liveFocusTimerRef.current = null;
    }
    if (!isActive) {
      publishLoomLiveFocusWith(ports.fileSyncPort, {
        agentId,
        activeView: "none",
      });
      return;
    }
    if (activeTabPath) return;
    publishLoomLiveFocusWith(ports.fileSyncPort, {
      agentId,
      projectId,
      projectTitle,
      activeView: "canvas",
      selectedNodeIds: selectedNodeIdsRef.current,
    });
  }, [activeTabPath, agentId, isActive, ports.fileSyncPort, projectId, projectTitle]);

  // Jump to and flash-highlight a cited canvas card when triggered from chat
  useEffect(() => {
    if (!isActive || !locateCardRequest?.cardId) return;
    if (
      locateCardRequest.projectId &&
      locateCardRequest.projectId !== "active" &&
      locateCardRequest.projectId !== projectId
    ) {
      return;
    }
    setActiveTabPath(null);
    const dispatchLocate = () => {
      emitLoomCanvasEvent("loom:locate-canvas-node", { nodeId: locateCardRequest.cardId });
    };
    const rafId = window.requestAnimationFrame(dispatchLocate);
    const retryTimer = window.setTimeout(dispatchLocate, 350);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(retryTimer);
    };
  }, [isActive, locateCardRequest, projectId]);

  // Refresh project counts silently when AI updates canvas cards (in-place highlight / diff bar already gives visual feedback)
  useEffect(() => {
    return onLoomCanvasEvent("loom:ai-touched-summary", (detail) => {
      if (!isActive) return;
      const hasTouched =
        (Array.isArray(detail?.nodeIds) && detail.nodeIds.length > 0) ||
        (Array.isArray(detail?.titles) && detail.titles.length > 0);
      if (!hasTouched) return;
      onProjectsMutatedRef.current?.();
    });
  }, [isActive]);

  // Reconcile pending card text generation tasks when transcript or running state updates
  useEffect(() => {
    const tasks = pendingTextTasksRef.current;
    if (tasks.length === 0) {
      wasAgentRunningRef.current = isAgentRunning;
      return;
    }
    const normalizedMessages = transcript.map((msg) => ({
      id: msg.id,
      author: msg.role === "bot" ? "agent" : msg.role,
      body: extractMessageBody(msg),
      // While the bot turn is still active, treat bot replies as streaming so partial
      // chunks (e.g. half-written storyboard JSON) never resolve prematurely.
      streaming: isAgentRunning && msg.role === "bot",
    }));
    const { resolved, remaining } = reconcilePendingTextTasks({
      tasks,
      messages: normalizedMessages,
      working: isAgentRunning,
      wasWorking: wasAgentRunningRef.current,
    });
    wasAgentRunningRef.current = isAgentRunning;
    if (resolved.length > 0) {
      pendingTextTasksRef.current = remaining;
      writePersistedPendingTexts(agentId, projectId, remaining);
      setTextGenerationResults((prev) => [...prev, ...resolved]);
    }
  }, [agentId, isAgentRunning, projectId, transcript]);

  const activeTextJobIdsRef = useRef(new Set<string>());

  const trackPendingTextJob = useCallback(
    (entry: PendingCanvasTextJob, targetAgentId: string, targetProjectId: string) => {
      if (activeTextJobIdsRef.current.has(entry.jobId)) return;
      activeTextJobIdsRef.current.add(entry.jobId);
      const clearPersisted = () => {
        const remaining = readPersistedPendingTextJobs(targetAgentId, targetProjectId).filter(
          (item) => item.jobId !== entry.jobId,
        );
        writePersistedPendingTextJobs(targetAgentId, targetProjectId, remaining);
      };

      const cardId = entry.binding.nodeId;
      let initialDeliveredContent: string | undefined;
      void loomCanvasAiApi
        .streamGenerateTextJob(targetAgentId, entry.jobId, {
          onPartial: (partialContent) => {
            if (!cardId || entry.binding.outputKind === "storyboard") return;
            emitLoomCanvasEvent("loom:canvas-refresh-now", {
              phase: "streaming",
              nodeIds: [cardId],
              streamPatch: {
                cardId,
                text: partialContent,
              },
            });
          },
          onQaRepaired: ({ content: repairedContent, outputPath: qaOutputPath }) => {
            if (entry.binding.outputKind === "storyboard") return;
            const resolvedPath = qaOutputPath ?? entry.binding.outputPath;
            if (cardId) {
              emitLoomCanvasEvent("loom:canvas-refresh-now", {
                phase: "updated",
                nodeIds: [cardId],
              });
            }
            if (resolvedPath) {
              emitDocumentSavedEvent({
                agentId: targetAgentId,
                path: resolvedPath,
                markdown: repairedContent,
                origin: "external",
              });
            }
            setTextGenerationResults((prev) => [
              ...prev,
              {
                binding: entry.binding,
                assistantMessageId: `bg-qa:${entry.binding.requestId}`,
                status: "succeeded",
                content: repairedContent,
                ...(resolvedPath ? { outputPath: resolvedPath } : {}),
                isQaPolish: true,
                ...(initialDeliveredContent ? { previousContent: initialDeliveredContent } : {}),
              },
            ]);
            onProjectsMutatedRef.current?.();
          },
        })
        .then(({ content, outputPath }) => {
          initialDeliveredContent = content;
          clearPersisted();
          const resolvedOutputPath = outputPath ?? entry.binding.outputPath;
          if (cardId && entry.binding.outputKind !== "storyboard") {
            emitLoomCanvasEvent("loom:canvas-refresh-now", {
              phase: "updated",
              nodeIds: [cardId],
            });
          }
          if (resolvedOutputPath && entry.binding.outputKind !== "storyboard") {
            // Broadcast as external update so any open detail editor highlights minimal AI diff hunks.
            emitDocumentSavedEvent({
              agentId: targetAgentId,
              path: resolvedOutputPath,
              markdown: content,
              origin: "external",
            });
          }
          setTextGenerationResults((prev) => [
            ...prev,
            {
              binding: entry.binding,
              assistantMessageId: `bg:${entry.binding.requestId}`,
              status: "succeeded",
              content,
              ...(resolvedOutputPath ? { outputPath: resolvedOutputPath } : {}),
            },
          ]);
          onProjectsMutatedRef.current?.();
        })
        .catch((err) => {
          clearPersisted();
          if (cardId && entry.binding.outputKind !== "storyboard") {
            emitLoomCanvasEvent("loom:canvas-refresh-now", {
              phase: "failed",
              nodeIds: [cardId],
            });
          }
          const message =
            err instanceof Error ? err.message : t`Background generation failed. Please retry.`;
          setTextGenerationResults((prev) => [
            ...prev,
            {
              binding: entry.binding,
              assistantMessageId: `bg-err:${entry.binding.requestId}`,
              status: "failed",
              error: message,
            },
          ]);
          showToast(message);
        })
        .finally(() => {
          activeTextJobIdsRef.current.delete(entry.jobId);
        });
    },
    [showToast, t],
  );

  // Resume any in-flight background text/storyboard jobs after a page reload
  useEffect(() => {
    const surviving = readPersistedPendingTextJobs(agentId, projectId);
    if (surviving.length === 0) return;
    writePersistedPendingTextJobs(agentId, projectId, surviving);
    for (const entry of surviving) {
      trackPendingTextJob(entry, agentId, projectId);
    }
  }, [agentId, projectId, trackPendingTextJob]);

  const activeArtifactJobIdsRef = useRef(new Set<string>());

  const trackPendingArtifactJob = useCallback(
    (entry: PendingCanvasArtifactJob, targetAgentId: string, targetProjectId: string) => {
      if (activeArtifactJobIdsRef.current.has(entry.jobId)) return;
      activeArtifactJobIdsRef.current.add(entry.jobId);
      const initialDetail =
        entry.binding.format === "presentation"
          ? t`Planning presentation structure and outline…`
          : t`Designing page structure and visual style…`;
      setArtifactGenerationProgress((prev) => [
        ...prev.filter((item) => item.binding.requestId !== entry.binding.requestId),
        {
          binding: entry.binding,
          assistantMessageId: `bg:${entry.binding.requestId}`,
          status: "running",
          phase: "planning",
          detail: initialDetail,
        },
      ]);

      const clearPersisted = () => {
        const remaining = readPersistedPendingArtifactJobs(targetAgentId, targetProjectId).filter(
          (item) => item.jobId !== entry.jobId,
        );
        writePersistedPendingArtifactJobs(targetAgentId, targetProjectId, remaining);
      };

      const cardId = entry.binding.nodeId;
      const seenSlots = new Set<string>();
      let lastStreamedHtml = "";
      let lastCanvasSyncRevision: number | undefined;

      const watchAsyncPolish = (outputPath: string, initialPolishDetail?: string) => {
        if (!cardId) return;
        emitLoomCanvasEvent("loom:canvas-refresh-now", {
          phase: "streaming",
          nodeIds: [cardId],
          streamPatch: {
            cardId,
            polishPhase: "working",
            statusText: initialPolishDetail || t`Polishing visual details…`,
          },
        });
        void (async () => {
          const maxTicks = 45; // ~90s upper bound, completely non-blocking after v1 is already live
          for (let tick = 0; tick < maxTicks; tick += 1) {
            await new Promise<void>((r) => setTimeout(r, 2_000));
            try {
              const { job } = await loomCanvasAiApi.getGenerateArtifactJob(
                targetAgentId,
                entry.jobId,
              );
              if (job.polishPhase === "working") {
                if (job.polishDetail) {
                  emitLoomCanvasEvent("loom:canvas-refresh-now", {
                    phase: "streaming",
                    nodeIds: [cardId],
                    streamPatch: {
                      cardId,
                      polishPhase: "working",
                      statusText: job.polishDetail,
                    },
                  });
                }
                continue;
              }
              if (job.polishPhase === "done" && job.polishRevised) {
                emitLoomCanvasEvent(
                  entry.binding.format === "presentation"
                    ? "loom:presentation-saved"
                    : "loom:webpage-saved",
                  { agentId: targetAgentId, path: outputPath },
                );
                emitLoomCanvasEvent("loom:canvas-refresh-now", {
                  phase: "streaming",
                  nodeIds: [cardId],
                  streamPatch: {
                    cardId,
                    polishPhase: "done",
                    statusText: job.polishDetail || t`Visual details polished`,
                  },
                });
              } else {
                emitLoomCanvasEvent("loom:canvas-refresh-now", {
                  phase: "streaming",
                  nodeIds: [cardId],
                  streamPatch: {
                    cardId,
                    polishPhase: "clear",
                  },
                });
              }
              return;
            } catch {
              emitLoomCanvasEvent("loom:canvas-refresh-now", {
                phase: "streaming",
                nodeIds: [cardId],
                streamPatch: {
                  cardId,
                  polishPhase: "clear",
                },
              });
              return;
            }
          }
          emitLoomCanvasEvent("loom:canvas-refresh-now", {
            phase: "streaming",
            nodeIds: [cardId],
            streamPatch: {
              cardId,
              polishPhase: "clear",
            },
          });
        })();
      };

      void loomCanvasAiApi
        .pollGenerateArtifactJob(targetAgentId, entry.jobId, {
          onProgress: (job) => {
            setArtifactGenerationProgress((prev) => [
              ...prev.filter((item) => item.binding.requestId !== entry.binding.requestId),
              {
                binding: entry.binding,
                assistantMessageId: `bg:${entry.binding.requestId}`,
                status: "running",
                phase: job.phase,
                detail: job.detail || initialDetail,
              },
            ]);
            if (
              job.canvasSyncRevision !== undefined &&
              job.canvasSyncRevision !== lastCanvasSyncRevision
            ) {
              lastCanvasSyncRevision = job.canvasSyncRevision;
              emitLoomCanvasEvent("loom:canvas-refresh-now", {
                revision: job.canvasSyncRevision,
              });
            }
            if (cardId) {
              if (job.streamHtml && job.streamHtml !== lastStreamedHtml) {
                lastStreamedHtml = job.streamHtml;
                emitLoomCanvasEvent("loom:canvas-refresh-now", {
                  phase: "streaming",
                  nodeIds: [cardId],
                  streamPatch: {
                    cardId,
                    html: job.streamHtml,
                    statusText: job.detail || initialDetail,
                  },
                });
              }
              if (job.streamImageSlots) {
                for (const [slot, url] of Object.entries(job.streamImageSlots)) {
                  if (!url || seenSlots.has(slot)) continue;
                  seenSlots.add(slot);
                  emitLoomCanvasEvent("loom:canvas-refresh-now", {
                    phase: "streaming",
                    nodeIds: [cardId],
                    streamPatch: {
                      cardId,
                      imageSlot: { slot, url },
                    },
                  });
                }
              }
            }
          },
        })
        .then(({ outputPath, job }) => {
          clearPersisted();
          setArtifactGenerationProgress((prev) =>
            prev.filter((item) => item.binding.requestId !== entry.binding.requestId),
          );
          if (job.phase === "awaiting_confirmation") {
            setArtifactGenerationResults((prev) => [
              ...prev,
              {
                binding: entry.binding,
                assistantMessageId: `bg:${entry.binding.requestId}`,
                status: "awaiting_confirmation",
                phase: "awaiting_confirmation",
                detail: job.detail,
              },
            ]);
            if (
              job.canvasSyncRevision !== undefined &&
              job.canvasSyncRevision !== lastCanvasSyncRevision
            ) {
              lastCanvasSyncRevision = job.canvasSyncRevision;
              emitLoomCanvasEvent("loom:canvas-refresh-now", {
                revision: job.canvasSyncRevision,
              });
            }
            if (cardId) {
              emitLoomCanvasEvent("loom:canvas-refresh-now", {
                phase: "updated",
                nodeIds: [cardId],
              });
            }
            return;
          }
          setArtifactGenerationResults((prev) => [
            ...prev,
            {
              binding: entry.binding,
              assistantMessageId: `bg:${entry.binding.requestId}`,
              status: "succeeded",
              phase: "done",
              outputPath,
            },
          ]);
          if (
            job.canvasSyncRevision !== undefined &&
            job.canvasSyncRevision !== lastCanvasSyncRevision
          ) {
            lastCanvasSyncRevision = job.canvasSyncRevision;
            emitLoomCanvasEvent("loom:canvas-refresh-now", {
              revision: job.canvasSyncRevision,
            });
          }
          if (cardId) {
            emitLoomCanvasEvent("loom:canvas-refresh-now", {
              phase: "updated",
              nodeIds: [cardId],
            });
          }
          emitLoomCanvasEvent(
            entry.binding.format === "presentation"
              ? "loom:presentation-saved"
              : "loom:webpage-saved",
            { agentId: targetAgentId, path: outputPath },
          );
          if (job.polishPhase === "working") {
            watchAsyncPolish(outputPath, job.polishDetail);
          }
          onProjectsMutatedRef.current?.();
        })
        .catch((err) => {
          clearPersisted();
          const message =
            err instanceof Error ? err.message : t`Background generation failed. Please retry.`;
          if (cardId) {
            emitLoomCanvasEvent("loom:canvas-refresh-now", {
              phase: "failed",
              nodeIds: [cardId],
            });
          }
          setArtifactGenerationProgress((prev) =>
            prev.filter((item) => item.binding.requestId !== entry.binding.requestId),
          );
          setArtifactGenerationResults((prev) => [
            ...prev,
            {
              binding: entry.binding,
              assistantMessageId: `bg-err:${entry.binding.requestId}`,
              status: "failed",
              error: message,
            },
          ]);
          showToast(message);
        })
        .finally(() => {
          activeArtifactJobIdsRef.current.delete(entry.jobId);
        });
    },
    [showToast, t],
  );

  // Resume any in-flight background webpage/PPT jobs after a page reload
  useEffect(() => {
    const surviving = readPersistedPendingArtifactJobs(agentId, projectId);
    if (surviving.length === 0) return;
    writePersistedPendingArtifactJobs(agentId, projectId, surviving);
    for (const entry of surviving) {
      trackPendingArtifactJob(entry, agentId, projectId);
    }
  }, [agentId, projectId, trackPendingArtifactJob]);

  // Poll pending card artifact generation tasks for file creation / updates
  useEffect(() => {
    let disposed = false;
    const timer = window.setInterval(() => {
      if (
        disposed ||
        pendingArtifactTasksRef.current.length === 0 ||
        (typeof document !== "undefined" && document.hidden)
      ) {
        return;
      }
      void pollPendingArtifactTasks({
        tasks: pendingArtifactTasksRef.current,
        working: isAgentRunning,
        statFile: async (filePath) => {
          try {
            const res = await backend.statFile(agentId, filePath);
            return res ? { exists: res.exists, mtimeMs: res.mtimeMs ?? 0 } : null;
          } catch {
            return null;
          }
        },
        isAborted: () => disposed,
      }).then((outcome) => {
        if (disposed || outcome.aborted) return;
        pendingArtifactTasksRef.current = outcome.remaining;
        writePersistedPendingArtifacts(agentId, projectId, outcome.remaining);
        if (outcome.progressUpdates.length > 0) {
          setArtifactGenerationProgress((prev) => [...prev, ...outcome.progressUpdates]);
        }
        if (outcome.settledResults.length > 0) {
          const settledIds = new Set(outcome.settledResults.map((item) => item.binding.requestId));
          setArtifactGenerationProgress((prev) =>
            prev.filter((item) => !settledIds.has(item.binding.requestId)),
          );
          setArtifactGenerationResults((prev) => [...prev, ...outcome.settledResults]);
          onProjectsMutatedRef.current?.();
        }
      });
    }, 1800);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [agentId, backend, isAgentRunning, projectId]);

  const handleOpenArtifact = useCallback(
    async (resource: LoomArtifactResource) => {
      if (resource.kind !== "project-file") return;
      const filePath = resource.path;
      const existing = openTabs.find((tab) => tab.path === filePath);
      if (existing) {
        if (existing.kind === "document" && !/\.pdf$/i.test(filePath)) {
          try {
            const read = await backend.readTextFile(agentId, filePath);
            if (read.content !== existing.content) {
              const nextName = friendlyTabName(filePath, read.content, existing.kind);
              setOpenTabs((prev) =>
                prev.map((tab) =>
                  tab.path === filePath
                    ? { ...tab, content: read.content, name: nextName, syncOrigin: "self" }
                    : tab,
                ),
              );
            }
          } catch {
            // Keep existing cached content if disk read fails transiently.
          }
        }
        setActiveTabPath(filePath);
        return;
      }
      const fileName = filePath.split("/").at(-1) || filePath;
      const isBinary =
        /\.(mp4|webm|mov|m4v|png|jpe?g|webp|gif|avif|svg|pdf|mp3|wav|ogg|m4a|xlsx|xlsm|xls)$/i.test(
          filePath,
        ) ||
        isBinarySpreadsheetFile(resource.mimeType ?? "", filePath) ||
        Boolean(
          resource.mimeType?.startsWith("video/") ||
            resource.mimeType?.startsWith("image/") ||
            resource.mimeType?.startsWith("audio/") ||
            resource.mimeType === "application/pdf",
        );
      let content = "";
      if (!isBinary) {
        try {
          const read = await backend.readTextFile(agentId, filePath);
          content = read.content;
        } catch {
          content = "";
        }
      }
      const kind = inferTabKind(filePath, content, resource.mimeType);
      const displayName = friendlyTabName(filePath, content, kind);
      const nextTab: OpenFileTab = {
        path: filePath,
        name: displayName,
        kind,
        content,
        mimeType: resource.mimeType ?? "text/plain",
      };
      setOpenTabs((prev) => [...prev.filter((t) => t.path !== filePath), nextTab]);
      setActiveTabPath(filePath);
    },
    [agentId, backend, openTabs],
  );

  const handleCreateNewFile = useCallback(
    async (kind: NewWorkspaceArtifactKind) => {
      setOpenMenu("none");
      try {
        let initialWrittenText = "";
        const createdPath = await createUniqueWorkspaceArtifactFile({
          kind,
          locale: activeLocale,
          listExistingPaths: async () => {
            try {
              const entries = await backend.listFiles(agentId);
              return entries.map((e) => e.path);
            } catch {
              return [];
            }
          },
          writeTextFile: async (filePath, content) => {
            initialWrittenText = content;
            await backend.writeFile({ agentId, path: filePath, text: content });
          },
        });
        const cardKind =
          kind === "document"
            ? "text"
            : kind === "reasoning"
              ? "sketch"
              : kind === "webpage"
                ? "page"
                : kind === "clip"
                  ? "clip"
                  : "presentation";
        const fileName = createdPath.split("/").pop() ?? createdPath;
        const cleanTitle =
          fileName.replace(
            /\.(md|markdown|reasoning\.json|sketch\.json|timeline\.json|ppt\.html|html)$/i,
            "",
          ) || fileName;
        emitLoomCanvasEvent("loom:canvas-tool-action", {
          action: "add-linked-file-node",
          kind: cardKind,
          filePath: createdPath,
          title: cleanTitle,
          ...(kind === "document" ? { initialText: initialWrittenText } : {}),
        });
        onProjectsMutatedRef.current?.();
        await handleOpenArtifact({
          kind: "project-file",
          path: createdPath,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : t`Failed to create file`);
      }
    },
    [activeLocale, agentId, backend, handleOpenArtifact, showToast, t],
  );

  const handleOpenBrowserTab = useCallback(
    (options?: {
      sessionId?: string;
      nodeId?: string;
      title?: string;
      url?: string;
      mode?: "desktop" | "mobile";
    }) => {
      setOpenMenu("none");
      const sessionId =
        options?.sessionId?.trim() ||
        `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const tabPath = `browser://${sessionId}`;
      const tabName = options?.title?.trim() || t`Browser`;
      setOpenTabs((prev) => {
        const existing = prev.find((t) => t.path === tabPath);
        if (existing) {
          return prev.map((t) =>
            t.path === tabPath
              ? {
                  ...t,
                  name: options?.title?.trim() || t.name,
                  browserNodeId: options?.nodeId ?? t.browserNodeId,
                  browserInitialUrl: options?.url ?? t.browserInitialUrl,
                  browserInitialMode: options?.mode ?? t.browserInitialMode,
                }
              : t,
          );
        }
        return [
          ...prev,
          {
            path: tabPath,
            name: tabName,
            kind: "browser",
            content: "",
            mimeType: "text/html",
            browserSessionId: sessionId,
            browserNodeId: options?.nodeId,
            browserInitialUrl: options?.url,
            browserInitialMode: options?.mode ?? "desktop",
          },
        ];
      });
      setActiveTabPath(tabPath);
    },
    [t],
  );

  useEffect(() => {
    return onLoomCanvasEvent("loom:open-browser-tab", (detail) => {
      handleOpenBrowserTab(
        detail as {
          sessionId?: string;
          nodeId?: string;
          title?: string;
          url?: string;
          mode?: "desktop" | "mobile";
        },
      );
    });
  }, [handleOpenBrowserTab]);

  useEffect(() => {
    return onLoomCanvasEvent("loom:open-table-detail", (rawDetail) => {
      const detail = rawDetail as {
        nodeId?: string;
        title?: string;
        tableData?: CanvasTableData;
      };
      if (!detail?.nodeId) return;
      const tabPath = `table://${detail.nodeId}`;
      const tabName = detail.title?.trim() || t`Data Table`;
      setOpenTabs((prev) => {
        const nextTab: OpenFileTab = {
          path: tabPath,
          name: tabName,
          kind: "table",
          content: "",
          mimeType: "text/csv",
          ...(detail.tableData ? { tableData: detail.tableData } : {}),
        };
        const exists = prev.some((t) => t.path === tabPath);
        return exists ? prev.map((t) => (t.path === tabPath ? nextTab : t)) : [...prev, nextTab];
      });
      setActiveTabPath(tabPath);
    });
  }, [t]);

  const handleCloseTab = useCallback((path: string) => {
    const closing = openTabsRef.current.find((t) => t.path === path);
    if (closing?.kind === "browser" && closing.browserSessionId && !closing.browserNodeId) {
      const nativeBrowser = window.odbDesktop?.browser;
      if (nativeBrowser) {
        void nativeBrowser.close(closing.browserSessionId).catch(() => undefined);
      }
      void fetch(`/api/loom/browser/sessions/${encodeURIComponent(closing.browserSessionId)}`, {
        method: "DELETE",
        credentials: "include",
        headers: withSpaceHeaders(),
      }).catch(() => undefined);
    }
    setOpenTabs((prev) => prev.filter((t) => t.path !== path));
    setActiveTabPath((current) => (current === path ? null : current));
  }, []);

  const handleStageText = useCallback(
    (text: string) => {
      const currentTab = openTabs.find((tab) => tab.path === activeTabPath) ?? null;
      const usesNativeCanvasComposer =
        currentTab !== null &&
        (currentTab.kind === "webpage" ||
          currentTab.kind === "presentation" ||
          currentTab.kind === "document" ||
          currentTab.kind === "storyboard") &&
        !presentationPresentMode;
      if (!usesNativeCanvasComposer) {
        onSwitchToChat?.();
      }
      window.setTimeout(() => stageTextIntoOdbComposer(text), 40);
    },
    [activeTabPath, onSwitchToChat, openTabs, presentationPresentMode],
  );

  const handleAttachDetailSelection = useCallback((selection: LoomWebSelectionContext) => {
    const useDirectLabel =
      selection.path.startsWith("doc-excerpt:") || selection.path.startsWith("wb-selection:");
    const nextItem: CanvasDetailComposerSelection = {
      tag: selection.tag,
      path: selection.path,
      label: selection.label,
      chipLabel: useDirectLabel ? selection.label : formatWebSelectionChipLabel(selection),
      text: selection.text,
      html: selection.html,
    };
    setDetailSelections((prev) =>
      prev.some((item) => item.path === nextItem.path)
        ? prev.map((item) => (item.path === nextItem.path ? nextItem : item))
        : [...prev, nextItem],
    );
    focusOdbComposer();
  }, []);

  const handleRemoveDetailSelection = useCallback((path: string) => {
    setDetailSelections((prev) => prev.filter((item) => item.path !== path));
  }, []);

  const handleClearDetailSelections = useCallback(() => {
    setDetailSelections([]);
  }, []);

  const handleRegisterDetailFlushSave = useCallback((flush: (() => Promise<void>) | null) => {
    detailFlushSaveRef.current = flush;
  }, []);

  const handleStageCanvasObject = useCallback(
    (ref: LoomCanvasObjectReference) => {
      const hiddenContext = ref.path
        ? t`[Canvas object: ${ref.label}] (${ref.path})`
        : t`[Canvas object: ${ref.label}]`;
      if (activeTabPath) {
        onSwitchToChatRef.current?.();
      }
      window.setTimeout(() => {
        emitLoomCanvasEvent("loom:stage-composer-context", {
          id: `canvas:${ref.path || ref.label}`,
          kind: "canvas",
          label: ref.label,
          hiddenContext,
        });
        focusOdbComposer();
      }, 60);
      showToast(t`Added "${ref.label}" as a reference tag`);
    },
    [activeTabPath, showToast, t],
  );

  const handleSubmitAgentTask = useCallback(
    async (text: string, display?: LoomAgentTaskDisplay, attachments?: File[]) => {
      const textBinding = display?.canvasTextGeneration;
      const artifactBinding = display?.canvasArtifactGeneration;
      let finalPrompt = text;
      const imageFiles: File[] = [];
      const structuredTextAttachments: Array<{
        name: string;
        content: string;
        role: "design-spec" | "upstream";
      }> = [];
      if (attachments?.length) {
        const inlineTextSections: string[] = [];
        for (const file of attachments) {
          const isTextLike =
            file.type.startsWith("text/") ||
            file.type.includes("json") ||
            /\.(md|markdown|txt|html?|json)$/i.test(file.name);
          if (isTextLike && file.size > 0 && file.size <= 2 * 1024 * 1024) {
            const rawContent = await file.text().catch(() => "");
            const readable = extractReadableCanvasAttachmentText(
              rawContent,
              file.type,
              file.name,
              20_000,
            );
            if (readable) {
              const isDesignSpec = /-DESIGN\.md$/i.test(file.name);
              structuredTextAttachments.push({
                name: file.name,
                content: readable,
                role: isDesignSpec ? "design-spec" : "upstream",
              });
              inlineTextSections.push(
                isDesignSpec
                  ? t`[Linked design spec DESIGN.md (strictly follow its color, typography, radius, and surface tokens): ${file.name}]\n${readable}`
                  : t`[Upstream attachment: ${file.name}]\n${readable}`,
              );
            }
          } else if (
            file.type.startsWith("image/") &&
            file.size > 0 &&
            file.size <= 6 * 1024 * 1024 &&
            imageFiles.length < 6
          ) {
            imageFiles.push(file);
          }
        }
        if (inlineTextSections.length > 0 && !textBinding?.instruction) {
          finalPrompt = `${finalPrompt}\n\n${inlineTextSections.join("\n\n")}`;
        }
      }

      // Text / Storyboard / Report split runs asynchronously in background and survives reloads.
      if (textBinding) {
        const encodedImages = await encodeImageFilesForBackgroundJob(imageFiles);
        const payload = {
          activeLocale,
          agentId,
          prompt: finalPrompt,
          ...(textBinding.instruction ? { instruction: textBinding.instruction } : {}),
          ...(textBinding.currentText !== undefined
            ? { currentText: textBinding.currentText }
            : {}),
          ...(textBinding.length ? { length: textBinding.length } : {}),
          ...(structuredTextAttachments.length > 0
            ? { attachments: structuredTextAttachments }
            : {}),
          ...(textBinding.nodeId ? { cardId: textBinding.nodeId } : {}),
          ...(textBinding.outputPath ? { outputPath: textBinding.outputPath } : {}),
          outputKind: textBinding.outputKind,
          ...(projectId ? { projectId } : {}),
          ...(encodedImages.length > 0 ? { images: encodedImages } : {}),
        };
        void loomCanvasAiApi
          .startGenerateTextJob(payload)
          .then(({ job }) => {
            const entry: PendingCanvasTextJob = {
              binding: textBinding,
              jobId: job.id,
              createdAt: Date.now(),
            };
            const existing = readPersistedPendingTextJobs(agentId, projectId).filter(
              (item) => item.binding.requestId !== textBinding.requestId,
            );
            writePersistedPendingTextJobs(agentId, projectId, [...existing, entry]);
            trackPendingTextJob(entry, agentId, projectId);
          })
          .catch(async (startErr) => {
            const startMsg = startErr instanceof Error ? startErr.message : "";
            if (/(?:DesignPod|ODB|Loom) API 404/.test(startMsg)) {
              try {
                const { content } = await loomCanvasAiApi.generateText(payload);
                setTextGenerationResults((prev) => [
                  ...prev,
                  {
                    binding: textBinding,
                    assistantMessageId: `bg:${textBinding.requestId}`,
                    status: "succeeded",
                    content,
                  },
                ]);
                onProjectsMutatedRef.current?.();
                return;
              } catch (fallbackErr) {
                startErr = fallbackErr;
              }
            }
            const message =
              startErr instanceof Error
                ? startErr.message
                : t`Background generation failed. Please retry.`;
            setTextGenerationResults((prev) => [
              ...prev,
              {
                binding: textBinding,
                assistantMessageId: `bg-err:${textBinding.requestId}`,
                status: "failed",
                error: message,
              },
            ]);
            showToast(message);
          });
        return;
      }

      // HTML Webpage / PPT cards run asynchronously in background without hijacking main chat.
      if (artifactBinding) {
        const encodedImages = await encodeImageFilesForBackgroundJob(imageFiles);
        const targetOutputPath =
          artifactBinding.outputPath ||
          (artifactBinding.format === "presentation"
            ? `outputs/presentations/canvas-ppt-${artifactBinding.requestId.slice(0, 8)}.html`
            : `outputs/pages/canvas-web-${artifactBinding.requestId.slice(0, 8)}.html`);
        void loomCanvasAiApi
          .startGenerateArtifactJob({
            agentId,
            prompt: finalPrompt,
            format: artifactBinding.format,
            outputPath: targetOutputPath,
            ...(artifactBinding.sourcePath ? { sourcePath: artifactBinding.sourcePath } : {}),
            ...(artifactBinding.targetSelector
              ? { targetSelector: artifactBinding.targetSelector }
              : {}),
            ...(display?.designSystemId ? { designSystemId: display.designSystemId } : {}),
            ...(projectId ? { projectId } : {}),
            ...(artifactBinding.nodeId ? { cardId: artifactBinding.nodeId } : {}),
            ...(artifactBinding.upstreamCardIds?.length
              ? { upstreamCardIds: artifactBinding.upstreamCardIds }
              : {}),
            ...(display?.title ? { title: display.title } : {}),
            ...(encodedImages.length > 0 ? { images: encodedImages } : {}),
          })
          .then(({ job }) => {
            const entry: PendingCanvasArtifactJob = {
              binding: { ...artifactBinding, outputPath: job.outputPath },
              jobId: job.id,
              createdAt: Date.now(),
            };
            const existing = readPersistedPendingArtifactJobs(agentId, projectId).filter(
              (item) => item.binding.requestId !== artifactBinding.requestId,
            );
            writePersistedPendingArtifactJobs(agentId, projectId, [...existing, entry]);
            trackPendingArtifactJob(entry, agentId, projectId);
          })
          .catch((startErr) => {
            const message =
              startErr instanceof Error
                ? startErr.message
                : t`Background generation failed. Please retry.`;
            setArtifactGenerationProgress((prev) =>
              prev.filter((item) => item.binding.requestId !== artifactBinding.requestId),
            );
            setArtifactGenerationResults((prev) => [
              ...prev,
              {
                binding: artifactBinding,
                assistantMessageId: `bg-err:${artifactBinding.requestId}`,
                status: "failed",
                error: message,
              },
            ]);
            showToast(message);
          });
        return;
      }
      const visiblePrompt = display?.visiblePrompt?.trim() || display?.title?.trim() || text;
      const attachmentCount = attachments?.length ?? 0;
      const tags = [
        ...(display?.title ? [{ kind: "task" as const, label: display.title }] : []),
        ...(attachmentCount > 0
          ? [{ kind: "attachment" as const, label: t`${attachmentCount} upstream assets` }]
          : []),
      ];
      const encodedPrompt = encodeHiddenContextPrompt({
        visibleText: visiblePrompt,
        hiddenContext: finalPrompt,
        tags,
      });
      await onSendMessageRef.current(encodedPrompt, attachments);
    },
    [activeLocale, agentId, projectId, showToast, t, trackPendingArtifactJob, trackPendingTextJob],
  );

  const handleStageChatAttachments = useCallback(
    async (files: File[]) => {
      if (files.length > 0) {
        if (onStageAttachmentsRef.current(files) === false) throw new Error("Attachment rejected");
        const fileCount = files.length;
        showToast(t`Added ${fileCount} attachments to chat`);
      }
    },
    [showToast, t],
  );

  const readHostConversation = useCallback(() => {
    return transcriptRef.current.slice(-20).map((msg) => ({
      role: msg.role,
      text: extractMessageBody(msg),
    }));
  }, []);

  const onOpenWorkflowsRef = useRef(onOpenWorkflows);
  onOpenWorkflowsRef.current = onOpenWorkflows;

  const workflowBridge = useMemo(
    () =>
      createLoomWorkflowBridge({
        agentId,
        projectId,
        onOpenWorkflows: (workflowId) => onOpenWorkflowsRef.current?.(workflowId),
      }),
    [agentId, projectId],
  );

  useEffect(() => {
    workflowPickerLoadedRef.current = false;
    setWorkflowPickerItems([]);
  }, [workflowBridge]);

  useEffect(() => {
    if (!isActive || workflowPickerLoadedRef.current) return;
    let cancelled = false;
    void workflowBridge
      .listWorkflows()
      .then((list) => {
        if (!cancelled) {
          workflowPickerLoadedRef.current = true;
          setWorkflowPickerItems(list);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isActive, workflowBridge]);

  useEffect(() => {
    if (!workflowPickerOpen) return;
    let cancelled = false;
    if (!workflowPickerLoadedRef.current) {
      setWorkflowPickerLoading(true);
    }
    void workflowBridge
      .listWorkflows()
      .then((list) => {
        if (!cancelled) {
          workflowPickerLoadedRef.current = true;
          setWorkflowPickerItems(list);
        }
      })
      .catch(() => {
        if (!cancelled && !workflowPickerLoadedRef.current) setWorkflowPickerItems([]);
      })
      .finally(() => {
        if (!cancelled) setWorkflowPickerLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workflowPickerOpen, workflowBridge]);

  const filteredWorkflowPickerItems = useMemo(() => {
    const q = workflowPickerQuery.trim().toLowerCase();
    if (!q) return workflowPickerItems;
    return workflowPickerItems.filter((item) => item.title.toLowerCase().includes(q));
  }, [workflowPickerItems, workflowPickerQuery]);

  const renderCanvasModelIcon = useCallback<NonNullable<LoomCanvasHostProps["renderModelIcon"]>>(
    ({ modelId, provider, label, kind, className }) => (
      <ProviderBrandIcon
        size="sm"
        providerId={provider}
        modelId={modelId}
        name={label}
        kind={kind === "video" ? "video" : kind === "music" ? "music" : "media"}
        className={className}
      />
    ),
    [],
  );

  const canvasProps: LoomCanvasHostProps = useMemo(
    () => ({
      agentId,
      projectId,
      projectName: projectTitle || t`Main Canvas`,
      locale: activeLocale,
      backend,
      workflowBridge,
      renderModelIcon: renderCanvasModelIcon,
      textGenerationResults,
      artifactGenerationResults,
      artifactGenerationProgress,
      onSubmitAgentTask: handleSubmitAgentTask,
      onStageChatAttachments: handleStageChatAttachments,
      onStageCanvasObject: handleStageCanvasObject,
      readHostConversation,
      onOpenArtifact: handleOpenArtifact,
      onOpenInspiration,
      onFilesMutated: () => {
        onProjectsMutatedRef.current?.();
      },
    }),
    [
      activeLocale,
      agentId,
      artifactGenerationProgress,
      artifactGenerationResults,
      backend,
      handleOpenArtifact,
      handleStageCanvasObject,
      handleStageChatAttachments,
      handleSubmitAgentTask,
      onOpenInspiration,
      projectId,
      projectTitle,
      readHostConversation,
      renderCanvasModelIcon,
      textGenerationResults,
      workflowBridge,
    ],
  );

  const activeTab = useMemo(
    () => openTabs.find((tab) => tab.path === activeTabPath) ?? null,
    [activeTabPath, openTabs],
  );
  const reasoningTabs = useMemo(
    () => openTabs.filter((tab) => tab.kind === "reasoning"),
    [openTabs],
  );
  const documentTabs = useMemo(() => openTabs.filter((tab) => tab.kind === "document"), [openTabs]);
  const presentationTabs = useMemo(
    () => openTabs.filter((tab) => tab.kind === "presentation"),
    [openTabs],
  );
  const webpageTabs = useMemo(() => openTabs.filter((tab) => tab.kind === "webpage"), [openTabs]);

  // Preload heavy detail workspace chunks once when the canvas stage is idle so opening detail tabs feels instant.
  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;
    const preload = () => {
      if (cancelled) return;
      void bestEffort(
        "Preload Excalidraw whiteboard workspace",
        import("@designpod/canvas-host/panels/reasoning"),
      );
      void bestEffort(
        "Preload webpage detail workspace",
        import("@designpod/canvas-host/panels/webpage"),
      );
      void bestEffort(
        "Preload presentation detail workspace",
        import("@designpod/canvas-host/panels/presentation"),
      );
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(preload, { timeout: 2500 });
      return () => {
        cancelled = true;
        w.cancelIdleCallback?.(id);
      };
    }
    const timer = setTimeout(preload, 800);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isActive]);

  // Clear attached detail chips & fullscreen state whenever switching tabs or slides.
  useEffect(() => {
    setDetailSelections([]);
    setPresentationPresentMode(false);
    setPresentationSlideScope(null);
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && activeEl.closest(".rk-loom-detail-pane[hidden]")) {
      activeEl.blur();
    }
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const anchor = sel.anchorNode;
      const anchorEl = anchor instanceof Element ? anchor : anchor?.parentElement;
      if (anchorEl?.closest(".rk-loom-detail-pane[hidden]")) {
        sel.removeAllRanges();
      }
    }
  }, [activeTab?.path]);

  useEffect(() => {
    setDetailSelections([]);
  }, [presentationSlideScope?.slideIndex]);

  // Keep the native floating canvas composer active on HTML Webpage, Presentation, Document, and Whiteboard detail tabs
  // (hide it only for other detail editors or while presenting fullscreen).
  useEffect(() => {
    const isNativeComposerDetail =
      activeTab !== null &&
      (activeTab.kind === "webpage" ||
        activeTab.kind === "presentation" ||
        activeTab.kind === "document" ||
        activeTab.kind === "reasoning" ||
        activeTab.kind === "storyboard") &&
      !presentationPresentMode;
    onActiveTabChange?.(Boolean(activeTab) && !isNativeComposerDetail);

    if (!isNativeComposerDetail) {
      onDetailComposerScopeChange?.(null);
      return;
    }

    if (activeTab.kind === "storyboard") {
      const title =
        timelineDetailScope?.displayTitle ||
        activeTab.name.replace(/\.(?:storyboard|timeline|clip)\.json$/i, "") ||
        activeTab.name;
      const totalSegments = timelineDetailScope?.totalSegments ?? 0;
      const segIndex = timelineDetailScope?.segmentIndex ?? -1;
      const segNumber = segIndex >= 0 ? segIndex + 1 : 0;
      const scopeLabel =
        totalSegments > 0 && segNumber > 0
          ? t`Timeline · ${title} · Shot ${segNumber}/${totalSegments}`
          : t`Timeline · ${title}`;
      onDetailComposerScopeChange?.({
        kind: "timeline",
        filePath: activeTab.path,
        fileName: activeTab.name,
        scopeLabel,
        placeholder:
          segNumber > 0
            ? t`Describe changes for shot ${segNumber} or this timeline…`
            : t`Ask AI to add shots, write storylines, or render code motion…`,
        ...(timelineDetailScope ? { timelineScope: timelineDetailScope } : {}),
        selections: detailSelections,
        onRemoveSelection: handleRemoveDetailSelection,
        onClearSelections: handleClearDetailSelections,
        onBeforeSend: async () => {
          await detailFlushSaveRef.current?.();
        },
      });
      return;
    }

    if (activeTab.kind === "reasoning") {
      onDetailComposerScopeChange?.({
        kind: "reasoning",
        filePath: activeTab.path,
        fileName: activeTab.name,
        scopeLabel: t`Whiteboard · ${activeTab.name}`,
        placeholder:
          detailSelections.length > 0
            ? t`Ask AI to expand, reorganize, or edit the selected whiteboard items…`
            : t`Draw a mind map, flowchart, or brainstorm on this whiteboard…`,
        selections: detailSelections,
        onRemoveSelection: handleRemoveDetailSelection,
        onClearSelections: handleClearDetailSelections,
        onBeforeSend: async () => {
          await detailFlushSaveRef.current?.();
        },
      });
      return;
    }

    if (activeTab.kind === "document") {
      onDetailComposerScopeChange?.({
        kind: "document",
        filePath: activeTab.path,
        fileName: activeTab.name,
        scopeLabel: t`Doc · ${activeTab.name}`,
        placeholder:
          detailSelections.length > 0
            ? t`Describe changes for the selected excerpt…`
            : t`Edit, polish, expand, or ask about this document…`,
        selections: detailSelections,
        onRemoveSelection: handleRemoveDetailSelection,
        onClearSelections: handleClearDetailSelections,
        onBeforeSend: async () => {
          await detailFlushSaveRef.current?.();
        },
      });
      return;
    }

    if (activeTab.kind === "webpage") {
      onDetailComposerScopeChange?.({
        kind: "webpage",
        filePath: activeTab.path,
        fileName: activeTab.name,
        scopeLabel: t`Page · ${activeTab.name}`,
        placeholder:
          detailSelections.length > 0
            ? t`Describe changes for the selected section…`
            : t`Describe changes for this page…`,
        selections: detailSelections,
        onRemoveSelection: handleRemoveDetailSelection,
        onClearSelections: handleClearDetailSelections,
        onBeforeSend: async () => {
          await detailFlushSaveRef.current?.();
        },
      });
      return;
    }

    const slideIndex = presentationSlideScope?.slideIndex ?? 0;
    const totalSlides = presentationSlideScope?.totalSlides ?? 1;
    const slideNumber = slideIndex + 1;
    const deckTitle = presentationSlideScope?.displayTitle || activeTab.name;
    onDetailComposerScopeChange?.({
      kind: "presentation",
      filePath: activeTab.path,
      fileName: activeTab.name,
      scopeLabel: t`Slides · ${deckTitle} · Slide ${slideNumber}/${totalSlides}`,
      placeholder:
        detailSelections.length > 0
          ? t`Describe changes for the selected element…`
          : t`Describe changes for this slide or the whole presentation…`,
      slideIndex,
      totalSlides,
      ...(presentationSlideScope?.slideTitle
        ? { slideTitle: presentationSlideScope.slideTitle }
        : {}),
      ...(presentationSlideScope?.outline ? { outline: presentationSlideScope.outline } : {}),
      selections: detailSelections,
      onRemoveSelection: handleRemoveDetailSelection,
      onClearSelections: handleClearDetailSelections,
      onBeforeSend: async () => {
        await detailFlushSaveRef.current?.();
      },
    });
  }, [
    activeTab,
    detailSelections,
    handleClearDetailSelections,
    handleRemoveDetailSelection,
    onActiveTabChange,
    onDetailComposerScopeChange,
    presentationPresentMode,
    presentationSlideScope,
    timelineDetailScope,
    t,
  ]);

  useEffect(() => {
    return () => {
      onActiveTabChange?.(false);
      onDetailComposerScopeChange?.(null);
    };
  }, [onActiveTabChange, onDetailComposerScopeChange]);

  // Keep open tab content synced when document saves OR when a linked canvas text card is edited inline.
  useEffect(() => {
    const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>();
    const onDocumentSaved = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          path?: string;
          markdown?: string;
          origin?: "detail" | "raw" | "card" | "external";
        }>
      ).detail;
      if (!detail?.path || typeof detail.markdown !== "string") return;
      const savedPath = detail.path;
      const savedMarkdown = detail.markdown;
      const nextSyncOrigin = isSelfDocumentSyncOrigin(detail.origin) ? "self" : "external";
      setOpenTabs((prev) =>
        prev.map((tab) => {
          if (tab.path !== savedPath) return tab;
          const nextName = friendlyTabName(tab.path, savedMarkdown, tab.kind);
          return { ...tab, content: savedMarkdown, name: nextName, syncOrigin: nextSyncOrigin };
        }),
      );
    };
    const onCardTextEdited = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string; text?: string }>).detail;
      if (!detail?.path || typeof detail.text !== "string") return;
      const targetPath = detail.path;
      const nextText = detail.text;
      markDocumentSelfWritten(agentId, targetPath);
      const existingTimer = pendingWrites.get(targetPath);
      if (existingTimer) clearTimeout(existingTimer);
      pendingWrites.set(
        targetPath,
        setTimeout(() => {
          pendingWrites.delete(targetPath);
          markDocumentSelfWritten(agentId, targetPath);
          void backend.writeFile({ agentId, path: targetPath, text: nextText }).catch(() => {
            // Non-fatal: canvas state still preserves the inline text
          });
          setOpenTabs((prev) =>
            prev.map((tab) =>
              tab.path === targetPath
                ? {
                    ...tab,
                    content: nextText,
                    name: friendlyTabName(tab.path, nextText, tab.kind),
                    syncOrigin: "self",
                  }
                : tab,
            ),
          );
        }, 600),
      );
    };
    const offDocSaved = onLoomCanvasEvent("loom:document-saved", (_detail, event) =>
      onDocumentSaved(event),
    );
    const offCardEdited = onLoomCanvasEvent("loom:canvas-text-card-edited", (_detail, event) =>
      onCardTextEdited(event),
    );
    return () => {
      offDocSaved();
      offCardEdited();
      for (const timer of pendingWrites.values()) clearTimeout(timer);
      pendingWrites.clear();
    };
  }, [agentId, backend]);

  const handleEditorSaved = useCallback(() => {
    onProjectsMutatedRef.current?.();
  }, []);

  const handleListWorkspaceDocs = useCallback(async () => {
    try {
      const entries = await backend.listFiles(agentId);
      const mdEntries = entries.filter((entry) => {
        const normalized = entry.path.replace(/\\/g, "/");
        if (normalized.startsWith(".loom/") || normalized.includes("/.loom/")) return false;
        return /\.(md|markdown)$/i.test(normalized);
      });
      const openByPath = new Map(openTabsRef.current.map((tab) => [tab.path, tab]));
      const docs = await Promise.all(
        mdEntries.slice(0, 40).map(async (entry) => {
          const openTab = openByPath.get(entry.path);
          if (openTab?.name) {
            return { path: entry.path, title: openTab.name };
          }
          const initialName = friendlyTabName(entry.path, "", "document");
          if (
            initialName &&
            !INTERNAL_CARD_STEM_RE.test(initialName) &&
            !entry.path.startsWith("canvas-basic-text-")
          ) {
            return { path: entry.path, title: initialName };
          }
          try {
            const read = await backend.readTextFile(agentId, entry.path);
            return {
              path: entry.path,
              title: friendlyTabName(entry.path, read.content, "document"),
            };
          } catch {
            return { path: entry.path, title: initialName };
          }
        }),
      );
      return docs;
    } catch {
      return [];
    }
  }, [agentId, backend]);

  const handleCreateLinkedDoc = useCallback(
    async (input: { title: string; markdown: string }) => {
      const cleanTitle = input.title.trim() || t`Untitled Document`;
      const safeStem = cleanTitle.replace(/[\\/:*?"<>|]/g, "-").trim() || "Untitled";
      const existingPaths = new Set(
        (await backend.listFiles(agentId).catch(() => [])).map((e) => e.path.toLowerCase()),
      );
      let candidate = `${safeStem}.md`;
      let suffix = 2;
      while (existingPaths.has(candidate.toLowerCase())) {
        candidate = `${safeStem} ${suffix}.md`;
        suffix += 1;
      }
      await backend.writeFile({
        agentId,
        path: candidate,
        text: input.markdown,
      });
      emitLoomCanvasEvent("loom:canvas-tool-action", {
        action: "add-linked-file-node",
        kind: "text",
        filePath: candidate,
        title: cleanTitle,
        initialText: input.markdown,
      });
      onProjectsMutatedRef.current?.();
      return { path: candidate, title: cleanTitle };
    },
    [agentId, backend, t],
  );

  const handleOpenLinkedDoc = useCallback(
    async (filePath: string) => {
      await handleOpenArtifact({
        kind: "project-file",
        path: filePath,
      });
    },
    [handleOpenArtifact],
  );

  const handleTabRawModeChange = useCallback(
    (targetPath: string, raw: boolean) => {
      setRawModeByPath((prev) =>
        prev[targetPath] === raw ? prev : { ...prev, [targetPath]: raw },
      );
      if (raw) {
        void ports.fileSyncPort
          .readTextFile({ agentId, path: targetPath })
          .then((res) => {
            setOpenTabs((prev) =>
              prev.map((tab) => (tab.path === targetPath ? { ...tab, content: res.content } : tab)),
            );
          })
          .catch(() => {
            // Non-fatal: keep existing cached content if binary or unreadable
          });
      }
    },
    [agentId, ports.fileSyncPort],
  );

  const handleActiveRawModeChange = useCallback(
    (raw: boolean) => {
      if (activeTabPath) handleTabRawModeChange(activeTabPath, raw);
    },
    [activeTabPath, handleTabRawModeChange],
  );

  const dispatchViewAction = useCallback((detail: CanvasViewActionDetail) => {
    emitLoomCanvasEvent("loom:canvas-view-action", detail);
  }, []);

  const dispatchHistoryAction = useCallback((action: "undo" | "redo") => {
    emitLoomCanvasEvent("loom:canvas-history-action", { action });
  }, []);

  const dispatchAddNode = useCallback((kind: InsertableNodeKind) => {
    setOpenMenu("none");
    setActiveTabPath(null);
    emitLoomCanvasEvent("loom:canvas-tool-action", { action: "add-node", kind });
  }, []);

  useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-focus-main", () => setActiveTabPath(null));
  }, []);

  return (
    <div
      ref={stageRootRef}
      className="rk-loom-root rk-loom-stage relative flex min-h-0 flex-1 flex-col overflow-hidden bg-transparent"
    >
      {/* ================= CANVAS TAB BAR IN UNIFIED 48px TOPBAR (Pinned 画布 Tab + Open Detail Tabs + '+' 新建创作文件) ================= */}
      <ChatTopBarLeftSlot active={isActive}>
        <div data-loom-hud-popover className="app-no-drag relative flex min-w-0 items-center gap-1">
          <button
            type="button"
            data-testid="canvas-main-tab"
            aria-current={activeTabPath === null ? "page" : undefined}
            onClick={() => setActiveTabPath(null)}
            className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-label transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              activeTabPath === null
                ? "bg-secondary font-medium text-foreground"
                : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
            }`}
          >
            <Layers className="size-3.5 shrink-0" />
            <span>{t`Canvas`}</span>
          </button>

          {openTabs.map((tab) => {
            const isSelected = activeTabPath === tab.path;
            return (
              <div
                key={tab.path}
                className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-label transition-colors duration-120 ${
                  isSelected
                    ? "bg-secondary font-medium text-foreground"
                    : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabPath(tab.path)}
                  className="inline-flex items-center gap-1.5"
                  title={tab.path}
                >
                  {tabIcon(tab.kind)}
                  <span className="max-w-[140px] truncate">{tab.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCloseTab(tab.path)}
                  aria-label={t`Close ${tab.name}`}
                  className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </div>
            );
          })}

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setOpenMenu((prev) => (prev === "new-tab" ? "none" : "new-tab"))}
              aria-label={t`New creative file`}
              title={t`New Document / Whiteboard / Webpage / Slides / Browser / Clip`}
              className={`flex size-7 shrink-0 items-center justify-center rounded-full transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                newTabMenuOpen
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Plus className="size-4" />
            </button>

            {newTabMenuOpen ? (
              <div className="absolute start-0 top-full z-50 mt-2 flex w-44 flex-col gap-0.5 rounded-2xl border border-border/80 bg-popover p-1.5 shadow-[0_14px_36px_rgba(20,21,24,0.14),0_2px_6px_rgba(20,21,24,0.05)]">
                {NEW_FILE_ITEMS.map((item) => (
                  <button
                    key={item.kind}
                    type="button"
                    onClick={() => void handleCreateNewFile(item.kind)}
                    className="flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors hover:bg-muted/75"
                  >
                    {item.icon}
                    <span>{i18n._(item.label)}</span>
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="canvas-new-browser-tab"
                  onClick={() => handleOpenBrowserTab()}
                  className="flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors hover:bg-muted/75"
                >
                  <Globe className="size-3.5 text-muted-foreground" />
                  <span>{t`New Browser`}</span>
                </button>
                <button
                  type="button"
                  data-testid="canvas-new-clip-tab"
                  onClick={() => void handleCreateNewFile("clip")}
                  className="flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors hover:bg-muted/75"
                >
                  <Scissors className="size-3.5 text-muted-foreground" />
                  <span>{t`New Timeline`}</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </ChatTopBarLeftSlot>

      {/* ================= BOTTOM-LEFT QUIET UTILITY PILL (Fused with MiniMap) ================= */}
      <CanvasBottomHudCapsule
        hidden={Boolean(activeTab)}
        settingsMenuOpen={settingsMenuOpen}
        onToggleSettingsMenu={toggleSettingsMenu}
        onCloseSettingsMenu={closeAllHudMenus}
        dispatchViewAction={dispatchViewAction}
        dispatchHistoryAction={dispatchHistoryAction}
      />

      {/* ================= TOP-RIGHT COLLABORATOR PRESENCE PILL (L1 Real-Time Collab) ================= */}
      <CanvasCollabPresence
        agentId={agentId}
        projectId={projectId}
        hidden={Boolean(activeTab) || !isActive}
      />

      {/* ================= LEFT VERTICAL FLOATING TOOL DOCK (per ui.html) ================= */}
      {!activeTab ? (
        <div
          data-loom-hud-popover
          className={`pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 ${
            cardPickerOpen || workflowPickerOpen ? "z-50" : "z-[45]"
          }`}
        >
          <div className="pointer-events-auto flex flex-col items-center gap-1 rounded-full border border-black/[0.06] bg-card p-[5px] shadow-[0_8px_24px_rgba(20,21,24,0.09),0_1px_3px_rgba(20,21,24,0.04)] dark:border-border">
            <IconTooltip side="inline-end" label={t`Add card`}>
              <button
                type="button"
                onClick={() => {
                  if (!cardPickerOpen && filesDrawerOpenRef.current) {
                    emitLoomCanvasEvent("loom:toggle-project-assets");
                  }
                  setOpenMenu((prev) => (prev === "card-picker" ? "none" : "card-picker"));
                }}
                aria-label={t`Add basic card`}
                className={`flex size-[34px] items-center justify-center rounded-full transition-colors duration-120 ${
                  cardPickerOpen
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/80 text-foreground hover:bg-primary hover:text-primary-foreground"
                }`}
              >
                <Plus className="size-[18px]" />
              </button>
            </IconTooltip>

            <IconTooltip side="inline-end" label={t`Insert workflow`}>
              <button
                type="button"
                onClick={() => {
                  if (!workflowPickerOpen && filesDrawerOpenRef.current) {
                    emitLoomCanvasEvent("loom:toggle-project-assets");
                  }
                  setOpenMenu((prev) => (prev === "workflow-picker" ? "none" : "workflow-picker"));
                }}
                aria-label={t`Insert workflow`}
                className={`flex size-[34px] items-center justify-center rounded-full transition-colors duration-120 ${
                  workflowPickerOpen
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                }`}
              >
                <Workflow className="size-4" />
              </button>
            </IconTooltip>

            <span className="my-0.5 h-px w-4 bg-border/70" aria-hidden="true" />

            <CanvasToolModeToggle />

            <span className="my-0.5 h-px w-4 bg-border/70" aria-hidden="true" />

            <ProjectFilesToggleButton onBeforeToggle={closeAllHudMenus} />
          </div>

          {/* Popover Menu for Left '+' Button — Crisp Monochrome 2-col Ethereal Mist Card (per hud_ethereal_mist.html) */}
          {cardPickerOpen ? (
            <div className="rk-hud-pop-right pointer-events-auto absolute start-[calc(100%+12px)] top-0 z-50 flex w-[240px] flex-col gap-3 rounded-[24px] border border-black/[0.08] bg-white p-3.5 shadow-[0_16px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] dark:border-border dark:bg-card">
              {CREATE_NODE_GROUPS.map((group, groupIdx) => (
                <div key={groupIdx} className="flex flex-col gap-1.5">
                  <span className="px-1.5 text-caption font-medium text-muted-foreground dark:text-muted-foreground">
                    {i18n._(group.title)}
                  </span>
                  <div className="grid grid-cols-2 gap-1">
                    {group.items.map((item) => (
                      <button
                        key={item.kind}
                        type="button"
                        onClick={() => dispatchAddNode(item.kind)}
                        className="group flex h-8 items-center gap-2 rounded-xl px-2 text-left text-body-sm font-medium text-foreground transition-colors hover:bg-background dark:text-foreground dark:hover:bg-muted/75"
                      >
                        <span className="flex size-4 shrink-0 items-center justify-center text-foreground/80 transition-colors group-hover:text-foreground dark:text-foreground/80">
                          {item.icon}
                        </span>
                        <span className="truncate">{i18n._(item.label)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              <span className="h-px w-full bg-black/[0.06] dark:bg-border/60" aria-hidden="true" />

              <button
                type="button"
                onClick={() => {
                  setOpenMenu("none");
                  setFigmaModalOpen(true);
                }}
                className="group flex h-8 items-center justify-between rounded-xl px-2 text-left text-body-sm font-medium text-foreground transition-colors hover:bg-background dark:text-foreground dark:hover:bg-muted/75"
              >
                <span className="inline-flex items-center gap-2">
                  <Layers className="size-4 text-foreground/80 dark:text-foreground/80" />
                  <span>{t`Import Figma`}</span>
                </span>
                <span className="font-mono text-caption text-muted-foreground dark:text-muted-foreground">
                  .fig
                </span>
              </button>
            </div>
          ) : null}

          {workflowPickerOpen ? (
            <div className="rk-hud-pop-right pointer-events-auto absolute start-[calc(100%+12px)] top-0 z-50 flex w-[276px] flex-col gap-2.5 rounded-[24px] border border-black/[0.08] bg-white p-3.5 shadow-[0_16px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] dark:border-border dark:bg-card">
              <div className="flex items-center justify-between px-1">
                <span className="text-body-sm font-semibold text-foreground">{t`Insert Workflow`}</span>
                {onOpenWorkflows ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu("none");
                      onOpenWorkflows();
                    }}
                    className="rounded-lg px-1.5 py-0.5 text-label text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
                  >
                    {t`Manage workflows ↗`}
                  </button>
                ) : null}
              </div>

              <ListSearchInput
                query={workflowPickerQuery}
                setQuery={setWorkflowPickerQuery}
                label={t`Search saved workflows`}
                placeholder={t`Search saved workflows…`}
                shape="default"
                size="sm"
                surface="muted"
              />

              <div className="flex max-h-[260px] min-h-[96px] flex-col gap-1 overflow-y-auto">
                {workflowPickerLoading ? (
                  <div className="py-6 text-center text-label text-muted-foreground">
                    {t`Loading workflows…`}
                  </div>
                ) : filteredWorkflowPickerItems.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-5 text-center text-label text-muted-foreground">
                    <span>
                      {workflowPickerQuery.trim()
                        ? t`No matching workflows found`
                        : t`No saved workflows yet`}
                    </span>
                    {onOpenWorkflows ? (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu("none");
                          onOpenWorkflows();
                        }}
                        className="rounded-full bg-primary px-3 py-1 text-label font-medium text-primary-foreground transition-opacity hover:opacity-90"
                      >
                        {t`Create in Workflows`}
                      </button>
                    ) : null}
                  </div>
                ) : (
                  filteredWorkflowPickerItems.map((wf) => (
                    <div
                      key={wf.id}
                      className="group flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-muted/70"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu("none");
                          window.dispatchEvent(
                            new CustomEvent("loom:canvas-insert-workflow", {
                              detail: { workflowId: wf.id, title: wf.title },
                            }),
                          );
                        }}
                        className="flex min-w-0 flex-1 flex-col text-left"
                      >
                        <span className="truncate text-body-sm font-medium text-foreground">
                          {wf.title}
                        </span>
                        <span className="text-caption text-muted-foreground">
                          {t`${wf.steps} steps`}
                          {wf.lastRun?.status === "done"
                            ? t` · Last succeeded`
                            : wf.lastRun?.status === "failed"
                              ? t` · Last failed`
                              : wf.lastRun?.status === "running"
                                ? t` · Running`
                                : wf.lastRun?.status === "approval"
                                  ? t` · Pending approval`
                                  : ""}
                        </span>
                      </button>
                      {onOpenWorkflows ? (
                        <button
                          type="button"
                          title={t`Edit in Workflows`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenu("none");
                            onOpenWorkflows(wf.id);
                          }}
                          className="shrink-0 rounded-lg px-1.5 py-0.5 text-caption text-muted-foreground opacity-0 transition-opacity hover:bg-background hover:text-foreground group-hover:opacity-100"
                        >
                          {t`Edit`}
                        </button>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ================= INFINITE CANVAS HOST (Preserves existing card rendering) ================= */}
      <div className="rk-loom-canvas-host" hidden={Boolean(activeTab)}>
        <LoomStageErrorBoundary resetKey={`${agentId}:${projectId}`}>
          <LoomCanvasHost {...canvasProps} />
        </LoomStageErrorBoundary>
      </div>

      {/* ================= DETAIL EDITOR STAGE (All 6 Lazy-Loaded Editors) ================= */}
      {reasoningTabs.map((tab) => {
        const isTabActive = activeTab?.path === tab.path;
        return (
          <div key={tab.path} className="rk-loom-detail-pane" hidden={!isTabActive}>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
              <LoomStageErrorBoundary resetKey={tab.path}>
                <Suspense
                  fallback={
                    <div className="grid flex-1 place-items-center text-body-sm text-muted-foreground">
                      {t`Opening editor…`}
                    </div>
                  }
                >
                  <LoomReasoningDetailWorkspace
                    agentId={agentId}
                    filePath={tab.path}
                    initialRawContent={tab.content}
                    isActive={isActive && isTabActive}
                    locale={activeLocale}
                    fileSyncPort={ports.reasoningPort}
                    onStageText={handleStageText}
                    onAttachSelection={handleAttachDetailSelection}
                    onRegisterFlushSave={isTabActive ? handleRegisterDetailFlushSave : undefined}
                    onSaved={handleEditorSaved}
                    toast={toastAdapter}
                  />
                </Suspense>
              </LoomStageErrorBoundary>
            </div>
          </div>
        );
      })}

      {documentTabs.map((tab) => {
        const isTabActive = activeTab?.path === tab.path;
        return (
          <div
            key={tab.path}
            className="rk-loom-detail-pane"
            hidden={!isTabActive}
            inert={!isTabActive || undefined}
          >
            {/* Do NOT apply backdrop-filter/transform on the editor container: BlockSuite & Windcraft floating toolbars rely on viewport-relative position:fixed */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
              <LoomStageErrorBoundary resetKey={tab.path}>
                <Suspense
                  fallback={
                    <div className="grid flex-1 place-items-center text-body-sm text-muted-foreground">
                      {t`Opening editor…`}
                    </div>
                  }
                >
                  <LoomDocumentDetailWorkspace
                    agentId={agentId}
                    filePath={tab.path}
                    fileName={tab.name}
                    initialMarkdown={tab.content}
                    isActive={isActive && isTabActive}
                    syncOrigin={tab.syncOrigin}
                    locale={activeLocale}
                    allowExternalOpen={false}
                    fileSyncPort={ports.fileSyncPort}
                    onOpenExternally={() =>
                      window.open(
                        buildLoomFileUrl(agentId, tab.path),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                    onStageText={handleStageText}
                    onAttachSelection={handleAttachDetailSelection}
                    onPreviewImage={setDocImagePreview}
                    onSaved={handleEditorSaved}
                    onRegisterFlushSave={isTabActive ? handleRegisterDetailFlushSave : undefined}
                    listWorkspaceDocs={handleListWorkspaceDocs}
                    onCreateLinkedDoc={handleCreateLinkedDoc}
                    onOpenLinkedDoc={handleOpenLinkedDoc}
                    onPublishToExternal={(input) =>
                      loomExternalDocApi.publishDoc(agentId, {
                        app: input.app,
                        filePath: input.filePath,
                        title: input.title,
                      })
                    }
                    toast={toastAdapter}
                  />
                </Suspense>
              </LoomStageErrorBoundary>
            </div>
          </div>
        );
      })}

      {presentationTabs.map((tab) => {
        const isTabActive = activeTab?.path === tab.path;
        return (
          <div
            key={tab.path}
            className="rk-loom-detail-pane"
            hidden={!isTabActive}
            inert={!isTabActive || undefined}
          >
            {/* Do NOT apply backdrop-filter/transform on the editor container: BlockSuite & Windcraft floating toolbars rely on viewport-relative position:fixed */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
              <LoomStageErrorBoundary resetKey={tab.path}>
                <Suspense
                  fallback={
                    <div className="grid flex-1 place-items-center text-body-sm text-muted-foreground">
                      {t`Opening editor…`}
                    </div>
                  }
                >
                  <LoomPresentationDetailWorkspace
                    agentId={agentId}
                    isActive={isActive && isTabActive}
                    filePath={tab.path}
                    fileName={tab.name}
                    initialHtml={tab.content}
                    theme={editorTheme}
                    locale={activeLocale}
                    allowExternalOpen={false}
                    rawMode={Boolean(rawModeByPath[tab.path])}
                    onRawModeChange={(raw) => handleTabRawModeChange(tab.path, raw)}
                    presentationPort={ports.presentationPort}
                    onOpenExternally={() =>
                      window.open(
                        buildLoomFileUrl(agentId, tab.path),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                    onStageText={handleStageText}
                    onAttachSelection={handleAttachDetailSelection}
                    onSlideScopeChange={isTabActive ? setPresentationSlideScope : undefined}
                    onPresentModeChange={isTabActive ? setPresentationPresentMode : undefined}
                    onFlushSaveReady={isTabActive ? handleRegisterDetailFlushSave : undefined}
                    isAgentRunning={isAgentRunning}
                    onSaved={handleEditorSaved}
                    toast={toastAdapter}
                  />
                </Suspense>
              </LoomStageErrorBoundary>
            </div>
          </div>
        );
      })}

      {webpageTabs.map((tab) => {
        const isTabActive = activeTab?.path === tab.path;
        return (
          <div
            key={tab.path}
            className="rk-loom-detail-pane"
            hidden={!isTabActive}
            inert={!isTabActive || undefined}
          >
            {/* Do NOT apply backdrop-filter/transform on the editor container: BlockSuite & Windcraft floating toolbars rely on viewport-relative position:fixed */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
              <LoomStageErrorBoundary resetKey={tab.path}>
                <Suspense
                  fallback={
                    <div className="grid flex-1 place-items-center text-body-sm text-muted-foreground">
                      {t`Opening editor…`}
                    </div>
                  }
                >
                  <LoomWebDetailWorkspace
                    agentId={agentId}
                    isActive={isActive && isTabActive}
                    filePath={tab.path}
                    fileName={tab.name}
                    initialHtml={tab.content}
                    theme={editorTheme}
                    locale={activeLocale}
                    allowExternalOpen={false}
                    rawMode={Boolean(rawModeByPath[tab.path])}
                    onRawModeChange={(raw) => handleTabRawModeChange(tab.path, raw)}
                    fileSyncPort={ports.fileSyncPort}
                    onOpenExternally={() =>
                      window.open(
                        buildLoomFileUrl(agentId, tab.path),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                    onStageText={handleStageText}
                    onAttachSelection={handleAttachDetailSelection}
                    onFlushSaveReady={isTabActive ? handleRegisterDetailFlushSave : undefined}
                    isAgentRunning={isAgentRunning}
                    onSaved={handleEditorSaved}
                    toast={toastAdapter}
                  />
                </Suspense>
              </LoomStageErrorBoundary>
            </div>
          </div>
        );
      })}

      {activeTab &&
      activeTab.kind !== "reasoning" &&
      activeTab.kind !== "document" &&
      activeTab.kind !== "presentation" &&
      activeTab.kind !== "webpage" ? (
        <div className="rk-loom-detail-pane">
          {/* Do NOT apply backdrop-filter/transform on the editor container: BlockSuite & Windcraft floating toolbars rely on viewport-relative position:fixed */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
            <LoomStageErrorBoundary resetKey={activeTab.path}>
              <Suspense
                fallback={
                  <div className="grid flex-1 place-items-center text-body-sm text-muted-foreground">
                    {t`Opening editor…`}
                  </div>
                }
              >
                {activeTab.kind === "storyboard" ? (
                  <LoomStoryboardDetailWorkspace
                    agentId={agentId}
                    projectId={projectId}
                    filePath={activeTab.path}
                    fileName={activeTab.name}
                    initialRawContent={activeTab.content}
                    theme={editorTheme}
                    locale={activeLocale}
                    allowExternalOpen={false}
                    rawMode={Boolean(rawModeByPath[activeTab.path])}
                    onRawModeChange={handleActiveRawModeChange}
                    fileSyncPort={ports.fileSyncPort}
                    videoPort={ports.videoPort}
                    onOpenExternally={() =>
                      window.open(
                        buildLoomFileUrl(agentId, activeTab.path),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                    onBackToCanvas={() => setActiveTabPath(null)}
                    onStageText={handleStageText}
                    onTimelineScopeChange={setTimelineDetailScope}
                    onFlushSaveReady={handleRegisterDetailFlushSave}
                    onSaved={handleEditorSaved}
                    toast={toastAdapter}
                  />
                ) : activeTab.kind === "video" ? (
                  <LoomVideoDetailWorkspace
                    agentId={agentId}
                    projectId={projectId}
                    filePath={activeTab.path}
                    fileName={activeTab.name}
                    theme={editorTheme}
                    locale={activeLocale}
                    allowExternalOpen={false}
                    rawMode={Boolean(rawModeByPath[activeTab.path])}
                    onRawModeChange={handleActiveRawModeChange}
                    videoPort={ports.videoPort}
                    onOpenExternally={() =>
                      window.open(
                        buildLoomFileUrl(agentId, activeTab.path),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                    onBackToCanvas={() => setActiveTabPath(null)}
                    onSaved={handleEditorSaved}
                    toast={toastAdapter}
                  />
                ) : activeTab.kind === "table" ? (
                  <LoomTableDetailWorkspace
                    agentId={agentId}
                    filePath={activeTab.path}
                    fileName={activeTab.name}
                    mimeType={activeTab.mimeType}
                    initialContent={activeTab.content}
                    initialTableData={activeTab.tableData}
                    locale={activeLocale}
                    fileSyncPort={ports.fileSyncPort}
                    onStageText={handleStageText}
                    toast={toastAdapter}
                  />
                ) : activeTab.kind === "browser" ? (
                  <LoomBrowserDetailWorkspace
                    key={activeTab.path}
                    agentId={agentId}
                    sessionId={
                      activeTab.browserSessionId || activeTab.path.replace("browser://", "")
                    }
                    nodeId={activeTab.browserNodeId}
                    initialUrl={activeTab.browserInitialUrl}
                    initialMode={activeTab.browserInitialMode}
                    onMetaChange={({ title, url }) => {
                      setOpenTabs((prev) =>
                        prev.map((tab) =>
                          tab.path === activeTab.path
                            ? {
                                ...tab,
                                name: title.slice(0, 28) || t`Browser`,
                                browserInitialUrl: url,
                              }
                            : tab,
                        ),
                      );
                    }}
                    onBackToCanvas={() => setActiveTabPath(null)}
                    onNotice={showToast}
                  />
                ) : activeTab.kind === "image" ? (
                  <div className="flex flex-1 items-center justify-center overflow-auto bg-muted/30 p-6">
                    <img
                      src={buildLoomFileUrl(agentId, activeTab.path)}
                      alt={activeTab.name}
                      className="max-h-full max-w-full rounded-2xl border border-border object-contain shadow-sm"
                    />
                  </div>
                ) : !rawModeByPath[activeTab.path] ? (
                  <pre className="rk-scroll flex-1 overflow-auto p-4 font-mono text-xs text-foreground">
                    {activeTab.content}
                  </pre>
                ) : null}
                {rawModeByPath[activeTab.path] &&
                activeTab.kind === "video" &&
                !isTimelineManifestPath(activeTab.path) ? (
                  <div className="flex flex-1 items-center justify-center overflow-auto bg-black/95 p-6">
                    <video
                      controls
                      src={buildLoomFileUrl(agentId, activeTab.path)}
                      className="max-h-full max-w-full rounded-xl"
                    />
                  </div>
                ) : rawModeByPath[activeTab.path] &&
                  activeTab.kind !== "image" &&
                  activeTab.kind !== "table" &&
                  activeTab.kind !== "browser" ? (
                  <div className="rk-scroll flex-1 overflow-auto px-6 pt-8 pb-48">
                    <pre className="mx-auto w-full max-w-3xl whitespace-pre-wrap rounded-2xl border border-black/[0.08] bg-background p-5 font-mono text-xs leading-relaxed text-foreground dark:border-border dark:bg-muted/40">
                      {activeTab.content}
                    </pre>
                  </div>
                ) : null}
              </Suspense>
            </LoomStageErrorBoundary>
          </div>
        </div>
      ) : null}

      {inspectedLibraryItem ? (
        <Suspense fallback={null}>
          <LoomLibraryDetailModal
            item={inspectedLibraryItem}
            botsById={botsById}
            starred={
              Boolean(inspectedAsset?.favorite) ||
              (inspectedAsset?.rating !== undefined && inspectedAsset.rating >= 4)
            }
            onToggleStar={(item) => {
              const current = item.personalAsset;
              if (!current) return;
              const nextFavorite = !current.favorite;
              setInspectedAsset({ ...current, favorite: nextFavorite });
              void loomPersonalAssetsApi
                .patch(current.id, { favorite: nextFavorite, revision: current.revision })
                .then((updated) => setInspectedAsset(updated))
                .catch(() => setInspectedAsset(current));
            }}
            onClose={() => setInspectedAsset(null)}
            onUseInChat={(item) => {
              setInspectedAsset(null);
              const refText = item.description?.trim()
                ? `${item.name} (${item.description.trim()})`
                : item.name;
              emitLoomCanvasEvent("loom:stage-composer-context", {
                id: item.key,
                kind: "library-asset",
                label: item.name,
                hiddenContext: t`Reference: ${refText}`,
              });
              focusOdbComposer();
              showToast(t`Added "${item.name}" to chat references`);
            }}
            onAddToCanvas={async (item) => {
              const res = await loomPersonalAssetsApi.useInWorkspace({
                assetId: item.id,
                agentId,
              });
              const kind =
                item.modality === "image"
                  ? "image"
                  : item.modality === "video"
                    ? "video"
                    : item.modality === "audio"
                      ? "audio"
                      : item.modality === "webpage"
                        ? "html"
                        : item.modality === "presentation"
                          ? "presentation"
                          : item.modality === "whiteboard"
                            ? "sketch"
                            : "document";
              window.dispatchEvent(
                new CustomEvent("loom:add-project-file-to-canvas", {
                  detail: {
                    projectId: agentId,
                    name: res.file.path,
                    size: res.file.size,
                    mtime: Date.now(),
                    kind,
                    mime: item.mimeType,
                  },
                }),
              );
              setInspectedAsset(null);
              showToast(t`Added "${item.name}" to canvas`);
            }}
            onDelete={async (item) => {
              await loomPersonalAssetsApi.remove([item.id]);
              setInspectedAsset(null);
              showToast(t`Deleted "${item.name}"`);
            }}
            onPersonalAssetUpdated={(updated) => setInspectedAsset(updated)}
            onAnalyzeAsset={async (
              assetId: string,
              kind: LoomPersonalAssetAnalysisKind = "metadata",
            ) => {
              await loomPersonalAssetsApi.analyze(assetId, kind);
              showToast(
                kind === "prompt" ? t`AI reverse prompt submitted` : t`AI auto-summary submitted`,
              );
            }}
          />
        </Suspense>
      ) : null}

      {pendingSaveDraft ? (
        <Suspense fallback={null}>
          <LoomLibrarySaveDraftModal request={pendingSaveDraft} onClose={handleCloseSaveDraft} />
        </Suspense>
      ) : null}

      {/* ================= FULL FIGMA IMPORT MODAL (File + URL) ================= */}
      <LoomFigmaImportModalView
        open={figmaModalOpen}
        agentId={agentId}
        onClose={() => setFigmaModalOpen(false)}
        onListMcpServers={onListMcpServers}
        onConnectMcpServer={onConnectMcpServer}
        onImportFigmaFile={async ({ filename, base64, notes }) => {
          const result = await loomFigmaApi.importFile({
            agentId,
            filename,
            base64,
            notes,
          });
          onProjectsMutatedRef.current?.();
          return result;
        }}
        onStageFileResult={({ promptText, filename }) => {
          setFigmaModalOpen(false);
          emitLoomCanvasEvent("loom:stage-composer-context", {
            id: `figma-file:${filename}`,
            kind: "figma",
            label: `Figma · ${filename}`,
            hiddenContext: promptText,
          });
          focusOdbComposer();
          showToast(t`Added ${filename} as a design reference`);
        }}
        onStageUrlPrompt={(promptText) => {
          setFigmaModalOpen(false);
          emitLoomCanvasEvent("loom:stage-composer-context", {
            id: "figma-url",
            kind: "figma",
            label: t`Figma Link`,
            hiddenContext: promptText,
          });
          focusOdbComposer();
          showToast(t`Added Figma design reference to input`);
        }}
        onOpenPluginSetup={(slug) => {
          setFigmaModalOpen(false);
          if (slug === "figma") {
            // The Figma token is configured in Settings > Figma, which opens its setup dialog.
            requestFigmaSetup();
          } else if (onOpenIntegrations) {
            onOpenIntegrations();
          } else {
            showToast(t`Please configure the Figma MCP extension in Settings`);
          }
        }}
        onSaveAsDesignSystem={async ({ name, markdown }) => {
          const imported = await loomDesignSystemsApi.importMarkdown({
            name,
            markdown,
            source: "figma",
            tags: ["figma"],
          });
          showToast(t`Saved "${imported.asset.name}" as Design System`);
        }}
      />

      <MediaLightbox
        open={Boolean(docImagePreview)}
        onClose={() => setDocImagePreview(null)}
        title={docImagePreview?.alt || docImagePreview?.caption || t`Image preview`}
        subtitle={docImagePreview?.caption || undefined}
        downloadHref={docImagePreview?.src}
        downloadFilename={docImagePreview?.alt || "image.png"}
        testId="loom-doc-image-lightbox"
      >
        {docImagePreview ? (
          <img
            src={docImagePreview.src}
            alt={docImagePreview.alt || docImagePreview.caption || ""}
            className="max-h-full max-w-full rounded-lg object-contain select-none"
          />
        ) : null}
      </MediaLightbox>
    </div>
  );
});

export default LoomCanvasStage;
