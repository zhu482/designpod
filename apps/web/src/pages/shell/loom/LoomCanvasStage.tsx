import "@loom/brand/tokens.css";
import "@loom/components/styles.css";
import "./loom-host.css";
import type {
  LoomAgentTaskDisplay,
  LoomArtifactResource,
  LoomCanvasArtifactGenerationResult,
  LoomCanvasHostProps,
  LoomCanvasObjectReference,
  LoomCanvasTextGenerationResult,
} from "@loom/canvas-host/canvas";
import {
  buildLoomFileUrl,
  isReasoningFilePath,
  isTimelineManifestPath,
  LoomCanvasHost,
  LoomFigmaImportModalView,
  LoomTableDetailWorkspace,
} from "@loom/canvas-host/canvas";
import type { LoomWebSelectionContext } from "@loom/canvas-host/panels/webpage";
import { formatWebSelectionChipLabel } from "@loom/canvas-host/panels/webpage";
import type {
  NewWorkspaceArtifactKind,
  PendingCanvasArtifactTask,
  PendingCanvasTextTask,
} from "@loom/canvas-host/workspace";
import {
  createUniqueWorkspaceArtifactFile,
  pollPendingArtifactTasks,
  publishLoomLiveFocusWith,
  readPersistedPendingArtifacts,
  readPersistedPendingTexts,
  reconcilePendingTextTasks,
  writePersistedPendingArtifacts,
  writePersistedPendingTexts,
} from "@loom/canvas-host/workspace";
import { extractReadableCanvasAttachmentText } from "@loom/canvas-workbench";
import {
  type CanvasTableData,
  isBinarySpreadsheetFile,
  isSpreadsheetFile,
} from "@loom/contracts";
import type { Bot, ThreadMessage } from "@rakazo/contracts";
import { humanizeUiError, PageCrashFallback, toast } from "@rakazo/ui-web";
import {
  Clapperboard,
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
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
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
import { encodeHiddenContextPrompt } from "../../../lib/loom/chat-message-display";
import {
  createRakazoLoomBackend,
  createRakazoLoomPorts,
  loomCanvasAiApi,
  loomFigmaApi,
} from "../../../lib/loom/loom-api-client";
import type {
  CanvasDetailComposerScope,
  CanvasDetailComposerSelection,
} from "../composer/chat-composer-area";
import { ChatTopBarLeftSlot } from "../shell-topbar-context";

const LoomDocumentDetailWorkspace = lazy(() =>
  import("@loom/canvas-host/panels/document").then((m) => ({
    default: m.LoomDocumentDetailWorkspace,
  })),
);
const LoomReasoningDetailWorkspace = lazy(() =>
  import("@loom/canvas-host/panels/reasoning").then((m) => ({
    default: m.LoomReasoningDetailWorkspace,
  })),
);
const LoomPresentationDetailWorkspace = lazy(() =>
  import("@loom/canvas-host/panels/presentation").then((m) => ({
    default: m.LoomPresentationDetailWorkspace,
  })),
);
const LoomWebDetailWorkspace = lazy(() =>
  import("@loom/canvas-host/panels/webpage").then((m) => ({
    default: m.LoomWebDetailWorkspace,
  })),
);
const LoomStoryboardDetailWorkspace = lazy(() =>
  import("@loom/canvas-host/panels/storyboard").then((m) => ({
    default: m.LoomStoryboardDetailWorkspace,
  })),
);
const LoomVideoDetailWorkspace = lazy(() =>
  import("@loom/canvas-host/panels/video").then((m) => ({
    default: m.LoomVideoDetailWorkspace,
  })),
);
const LoomBrowserDetailWorkspace = lazy(() =>
  import("./LoomBrowserDetailWorkspace").then((m) => ({
    default: m.LoomBrowserDetailWorkspace,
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
          title="画布渲染遇到异常"
          description="请重新加载画布，已有卡片和内容不会丢失。"
          error={this.state.error}
          primaryLabel="重新加载"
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
  onStageAttachments: (files: readonly File[]) => void;
  onSwitchToChat?: () => void;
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
  if (candidateTitle && !INTERNAL_CARD_STEM_RE.test(candidateTitle) && !TAB_GENERIC_TITLES.has(candidateTitle.toLowerCase())) {
    return candidateTitle.slice(0, 32);
  }
  if (isPresentation) {
    const slideTitle = /data-slide-title=["']([^"']+)["']/i.exec(html)?.[1]?.trim() ?? "";
    if (slideTitle && !INTERNAL_CARD_STEM_RE.test(slideTitle) && !TAB_GENERIC_TITLES.has(slideTitle.toLowerCase())) {
      return slideTitle.slice(0, 32);
    }
  }
  const heading = /<h[12][^>]*>([\s\S]*?)<\/h[12]>/i
    .exec(html)?.[1]
    ?.replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (heading && !INTERNAL_CARD_STEM_RE.test(heading) && !TAB_GENERIC_TITLES.has(heading.toLowerCase())) {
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
    if (candidate && !INTERNAL_CARD_STEM_RE.test(candidate) && !TAB_GENERIC_TITLES.has(candidate.toLowerCase())) {
      return candidate.slice(0, 32);
    }
  } catch {
    // Ignore malformed JSON.
  }
  return null;
}

function friendlyTabName(filePath: string, content: string, kind: OpenFileTabKind): string {
  const rawLeaf = filePath.split("/").at(-1) || filePath;
  const leaf = rawLeaf.replace(TAB_LEADING_TIMESTAMP_RE, "").replace(TAB_LEADING_TIMESTAMP_RE, "") || rawLeaf;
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
    const leadingH1 = /^#{1,2}\s+([^\n]+)/m.exec(content.trim())?.[1]?.trim();
    if (leadingH1 && !INTERNAL_CARD_STEM_RE.test(leadingH1) && !TAB_GENERIC_TITLES.has(leadingH1.toLowerCase())) {
      return leadingH1.slice(0, 32);
    }
  }
  if (stem && !INTERNAL_CARD_STEM_RE.test(stem)) {
    if (/\.(?:md|markdown|txt|html?|reasoning\.json|sketch\.json|storyboard\.json|timeline\.json)$/i.test(leaf)) {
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
    return "未命名文档";
  }
  if (kind === "reasoning") return "思考白板";
  if (kind === "webpage") return "未命名网页";
  if (kind === "presentation") return "未命名演示文稿";
  if (kind === "storyboard") return "分镜脚本";
  if (kind === "video") return "视频";
  if (kind === "table") return "数据表";
  return "未命名文件";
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
  if (/\.storyboard\.json$/i.test(lower)) return "storyboard";
  if (
    isTimelineManifestPath(filePath) ||
    /\.(mp4|webm|mov|m4v)$/i.test(lower) ||
    mimeType?.startsWith("video/")
  ) {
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
  if (/\.(md|markdown|txt|pdf)$/i.test(lower) || mimeType?.startsWith("text/markdown") || mimeType === "application/pdf") {
    return "document";
  }
  if (isSpreadsheetFile(mimeType ?? "", filePath)) {
    return "table";
  }
  return "raw";
}

function focusRakazoComposer(): void {
  window.setTimeout(() => {
    window.focus();
    const textarea = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="composer-bar"] textarea[name="chat-message"], textarea[name="chat-message"], textarea[data-composer-input], [data-testid="composer-input"]',
    );
    textarea?.focus({ preventScroll: true });
  }, 16);
}

function stageTextIntoRakazoComposer(text: string): void {
  const textarea = document.querySelector<HTMLTextAreaElement>(
    '[data-testid="composer-bar"] textarea[name="chat-message"], textarea[name="chat-message"], textarea[data-composer-input], form textarea, [data-testid="composer-input"]',
  );
  if (!textarea) return;
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  const existing = textarea.value.trim();
  const next = existing ? `${existing}\n${text}` : text;
  if (setter) setter.call(textarea, next);
  else textarea.value = next;
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.focus();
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

const CREATE_NODE_GROUPS: ReadonlyArray<{
  title: string;
  items: ReadonlyArray<{
    kind: InsertableNodeKind;
    label: string;
    icon: ReactNode;
    badgeBg: string;
  }>;
}> = [
  {
    title: "基础创作",
    items: [
      {
        kind: "image",
        label: "图片",
        icon: <ImageIcon className="size-3.5 text-[#3B5BDB]" />,
        badgeBg: "bg-[#EEF2FF] dark:bg-blue-500/15",
      },
      {
        kind: "text",
        label: "文本",
        icon: <FileText className="size-3.5 text-[#6741D9]" />,
        badgeBg: "bg-[#F3F0FF] dark:bg-violet-500/15",
      },
      {
        kind: "sketch",
        label: "白板",
        icon: <Workflow className="size-3.5 text-[#D97706]" />,
        badgeBg: "bg-[#FFF4E6] dark:bg-amber-500/15",
      },
      {
        kind: "browser",
        label: "浏览器",
        icon: <Globe className="size-3.5 text-sky-600 dark:text-sky-400" />,
        badgeBg: "bg-sky-500/10 dark:bg-sky-500/15",
      },
    ],
  },
  {
    title: "成品交付",
    items: [
      {
        kind: "page",
        label: "网页",
        icon: <FileCode2 className="size-3.5 text-[#0F766E]" />,
        badgeBg: "bg-[#E6FCF5] dark:bg-teal-500/15",
      },
      {
        kind: "presentation",
        label: "演示稿",
        icon: <Monitor className="size-3.5 text-[#C2410C]" />,
        badgeBg: "bg-[#FFF0EB] dark:bg-orange-500/15",
      },
    ],
  },
  {
    title: "动态影像",
    items: [
      {
        kind: "storyboard",
        label: "分镜",
        icon: <Clapperboard className="size-3.5 text-[#475569]" />,
        badgeBg: "bg-[#F1F5F9] dark:bg-slate-500/15",
      },
      {
        kind: "video",
        label: "视频",
        icon: <Video className="size-3.5 text-[#BE185D]" />,
        badgeBg: "bg-[#FFF0F6] dark:bg-pink-500/15",
      },
      {
        kind: "clip",
        label: "剪辑",
        icon: <Scissors className="size-3.5 text-[#141518] dark:text-foreground" />,
        badgeBg: "bg-[#EFEFF2] dark:bg-muted",
      },
    ],
  },
];

const NEW_FILE_ITEMS: ReadonlyArray<{
  kind: NewWorkspaceArtifactKind;
  label: string;
  icon: ReactNode;
}> = [
  {
    kind: "document",
    label: "新建文档",
    icon: <FileText className="size-3.5 text-muted-foreground" />,
  },
  {
    kind: "reasoning",
    label: "新建白板",
    icon: <Workflow className="size-3.5 text-muted-foreground" />,
  },
  {
    kind: "webpage",
    label: "新建网页",
    icon: <FileCode2 className="size-3.5 text-muted-foreground" />,
  },
  {
    kind: "presentation",
    label: "新建演示文稿",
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
  onProjectsMutated,
  onActiveTabChange,
  onDetailComposerScopeChange,
}: LoomCanvasStageProps) {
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
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [detailSelections, setDetailSelections] = useState<CanvasDetailComposerSelection[]>([]);
  const [presentationPresentMode, setPresentationPresentMode] = useState(false);
  const [presentationSlideScope, setPresentationSlideScope] = useState<{
    slideIndex: number;
    totalSlides: number;
    slideTitle: string;
    outline: string;
    displayTitle: string;
  } | null>(null);
  const detailFlushSaveRef = useRef<(() => Promise<void>) | null>(null);
  const [rawModeByPath, setRawModeByPath] = useState<Record<string, boolean>>({});
  const [editorTheme, setEditorTheme] = useState<"light" | "dark">(() => readDocumentTheme());

  // Floating HUD states (mutually exclusive popovers + full canvas view settings)
  const [openMenu, setOpenMenu] = useState<"none" | "new-tab" | "card-picker" | "canvas-settings">(
    "none",
  );
  const [figmaModalOpen, setFigmaModalOpen] = useState(false);
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [canvasBackground, setCanvasBackground] = useState<"dots" | "grid" | "none">("dots");
  const [canvasTone, setCanvasTone] = useState<"default" | "warm-gray" | "cool-gray">("default");
  const [connectionsVisible, setConnectionsVisible] = useState(true);
  const [canvasTool, setCanvasTool] = useState<"pointer" | "hand">("pointer");
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [filesDrawerOpen, setFilesDrawerOpen] = useState(false);
  const [historyState, setHistoryState] = useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  });
  const stageRootRef = useRef<HTMLDivElement>(null);

  const cardPickerOpen = openMenu === "card-picker";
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

  const backend = useMemo(
    () =>
      createRakazoLoomBackend({
        getAgents: () => botsRef.current.map((b) => ({ id: b.id, name: b.name })),
      }),
    [],
  );
  const ports = useMemo(() => createRakazoLoomPorts(backend), [backend]);

  const showToast = useCallback((msg: string) => {
    if (/失败|错误|异常|未能|超时|无法|不可用/.test(msg)) {
      toast.error(humanizeUiError(msg));
    } else if (/请在设置|先配置/.test(msg)) {
      toast.warning(msg);
    } else {
      toast.success(msg);
    }
  }, []);

  const toastAdapter = useMemo(
    () => ({
      success: (message: string) => toast.success(message),
      error: (message: string) => toast.error(humanizeUiError(message)),
    }),
    [],
  );

  // Live theme observer so editors & canvas stay 100% in sync with Rakazo appearance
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

  // Listen to canvas workbench HUD state broadcasts
  useEffect(() => {
    const onViewState = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          zoom?: number;
          background?: "dots" | "grid" | "none";
          tone?: "default" | "warm-gray" | "cool-gray";
          connectionsVisible?: boolean;
        }>
      ).detail;
      if (typeof detail?.zoom === "number" && Number.isFinite(detail.zoom)) {
        setCanvasZoom(detail.zoom);
      }
      if (detail?.background) setCanvasBackground(detail.background);
      if (
        detail?.tone === "default" ||
        detail?.tone === "warm-gray" ||
        detail?.tone === "cool-gray"
      ) {
        setCanvasTone(detail.tone);
      }
      if (typeof detail?.connectionsVisible === "boolean") {
        setConnectionsVisible(detail.connectionsVisible);
      }
    };
    const onToolState = (event: Event) => {
      const tool = (event as CustomEvent<{ tool?: "pointer" | "hand" }>).detail?.tool;
      if (tool === "pointer" || tool === "hand") setCanvasTool(tool);
    };
    const onMinimapState = (event: Event) => {
      const open = (event as CustomEvent<{ open?: boolean }>).detail?.open;
      if (typeof open === "boolean") setMinimapOpen(open);
    };
    const onAssetsState = (event: Event) => {
      const open = (event as CustomEvent<{ open?: boolean }>).detail?.open;
      if (typeof open === "boolean") setFilesDrawerOpen(open);
    };
    const onHistoryState = (event: Event) => {
      const detail = (event as CustomEvent<{ canUndo?: boolean; canRedo?: boolean }>).detail;
      if (detail) {
        setHistoryState({
          canUndo: Boolean(detail.canUndo),
          canRedo: Boolean(detail.canRedo),
        });
      }
    };
    window.addEventListener("loom:canvas-view-state", onViewState);
    window.addEventListener("loom:canvas-tool-state", onToolState);
    window.addEventListener("loom:canvas-minimap-state", onMinimapState);
    window.addEventListener("loom:project-assets-state", onAssetsState);
    window.addEventListener("loom:canvas-history-state", onHistoryState);
    return () => {
      window.removeEventListener("loom:canvas-view-state", onViewState);
      window.removeEventListener("loom:canvas-tool-state", onToolState);
      window.removeEventListener("loom:canvas-minimap-state", onMinimapState);
      window.removeEventListener("loom:project-assets-state", onAssetsState);
      window.removeEventListener("loom:canvas-history-state", onHistoryState);
    };
  }, []);

  // Reset open sub-tabs & hydrate pending tasks when switching agent or project
  useEffect(() => {
    setOpenTabs([]);
    setActiveTabPath(null);
    setSelectedNodeIds([]);
    setOpenMenu("none");
    pendingTextTasksRef.current = readPersistedPendingTexts(agentId, projectId);
    pendingArtifactTasksRef.current = readPersistedPendingArtifacts(agentId, projectId);
  }, [agentId, projectId]);

  // Track currently selected canvas node IDs and sync live focus to .loom/live-focus.json
  useEffect(() => {
    const onSelectionChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ selectedIds?: unknown }>).detail;
      const ids = Array.isArray(detail?.selectedIds)
        ? detail.selectedIds.filter(
            (id): id is string => typeof id === "string" && id.trim().length > 0,
          )
        : [];
      setSelectedNodeIds((prev) =>
        prev.length === ids.length && prev.every((v, idx) => v === ids[idx]) ? prev : ids,
      );
    };
    window.addEventListener("loom:canvas-selection-changed", onSelectionChanged);
    return () => window.removeEventListener("loom:canvas-selection-changed", onSelectionChanged);
  }, []);

  useEffect(() => {
    if (!agentId) return;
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
      selectedNodeIds,
    });
  }, [
    activeTabPath,
    agentId,
    isActive,
    ports.fileSyncPort,
    projectId,
    projectTitle,
    selectedNodeIds,
  ]);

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
      window.dispatchEvent(
        new CustomEvent("loom:locate-canvas-node", {
          detail: { nodeId: locateCardRequest.cardId },
        }),
      );
    };
    const rafId = window.requestAnimationFrame(dispatchLocate);
    const retryTimer = window.setTimeout(dispatchLocate, 350);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(retryTimer);
    };
  }, [isActive, locateCardRequest, projectId]);

  // Toast feedback & project count refresh when AI updates canvas cards
  useEffect(() => {
    const onAiTouchedSummary = (event: Event) => {
      if (!isActive) return;
      const detail = (event as CustomEvent<{ titles?: unknown }>).detail;
      const titles = Array.isArray(detail?.titles)
        ? detail.titles.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        : [];
      if (titles.length === 0) return;
      showToast(
        `AI 已更新画布卡片：${titles.slice(0, 2).join("、")}${titles.length > 2 ? " 等" : ""}`,
      );
      onProjectsMutatedRef.current?.();
    };
    window.addEventListener("loom:ai-touched-summary", onAiTouchedSummary);
    return () => window.removeEventListener("loom:ai-touched-summary", onAiTouchedSummary);
  }, [isActive, showToast]);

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

      void loomCanvasAiApi
        .pollGenerateTextJob(targetAgentId, entry.jobId)
        .then(({ content }) => {
          clearPersisted();
          setTextGenerationResults((prev) => [
            ...prev,
            {
              binding: entry.binding,
              assistantMessageId: `bg:${entry.binding.requestId}`,
              status: "succeeded",
              content,
            },
          ]);
          showToast(
            entry.binding.outputKind === "storyboard"
              ? "分镜脚本已生成并写入画布卡片"
              : "文本已生成并写入画布卡片",
          );
          onProjectsMutatedRef.current?.();
        })
        .catch((err) => {
          clearPersisted();
          const message = err instanceof Error ? err.message : "后台生成失败，请重试";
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
    [showToast],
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
          ? "正在规划演示结构与大纲…"
          : "正在构思页面结构与视觉样式…";
      setArtifactGenerationProgress((prev) => [
        ...prev.filter((item) => item.binding.requestId !== entry.binding.requestId),
        {
          binding: entry.binding,
          assistantMessageId: `bg:${entry.binding.requestId}`,
          status: "running",
          detail: initialDetail,
        },
      ]);

      const clearPersisted = () => {
        const remaining = readPersistedPendingArtifactJobs(targetAgentId, targetProjectId).filter(
          (item) => item.jobId !== entry.jobId,
        );
        writePersistedPendingArtifactJobs(targetAgentId, targetProjectId, remaining);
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
                detail: job.detail || initialDetail,
              },
            ]);
          },
        })
        .then(({ outputPath }) => {
          clearPersisted();
          setArtifactGenerationProgress((prev) =>
            prev.filter((item) => item.binding.requestId !== entry.binding.requestId),
          );
          setArtifactGenerationResults((prev) => [
            ...prev,
            {
              binding: entry.binding,
              assistantMessageId: `bg:${entry.binding.requestId}`,
              status: "succeeded",
              outputPath,
            },
          ]);
          window.dispatchEvent(
            new CustomEvent(
              entry.binding.format === "presentation"
                ? "loom:presentation-saved"
                : "loom:webpage-saved",
              { detail: { path: outputPath } },
            ),
          );
          showToast(
            entry.binding.format === "presentation"
              ? "演示文稿已生成并写入画布卡片"
              : "网页已生成并写入画布卡片",
          );
          onProjectsMutatedRef.current?.();
        })
        .catch((err) => {
          clearPersisted();
          const message = err instanceof Error ? err.message : "后台生成失败，请重试";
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
    [showToast],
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
          locale: "zh-CN",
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
        window.dispatchEvent(
          new CustomEvent("loom:canvas-tool-action", {
            detail: {
              action: "add-linked-file-node",
              kind: cardKind,
              filePath: createdPath,
              title: cleanTitle,
              ...(kind === "document" ? { initialText: initialWrittenText } : {}),
            },
          }),
        );
        onProjectsMutatedRef.current?.();
        await handleOpenArtifact({
          kind: "project-file",
          path: createdPath,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : "新建文件失败");
      }
    },
    [agentId, backend, handleOpenArtifact, showToast],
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
      const tabName = options?.title?.trim() || "浏览器";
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
    [],
  );

  useEffect(() => {
    const onOpenBrowserTab = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          sessionId?: string;
          nodeId?: string;
          title?: string;
          url?: string;
          mode?: "desktop" | "mobile";
        }>
      ).detail;
      handleOpenBrowserTab(detail);
    };
    window.addEventListener("loom:open-browser-tab", onOpenBrowserTab);
    return () => window.removeEventListener("loom:open-browser-tab", onOpenBrowserTab);
  }, [handleOpenBrowserTab]);

  useEffect(() => {
    const onOpenTableDetail = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          nodeId?: string;
          title?: string;
          tableData?: CanvasTableData;
        }>
      ).detail;
      if (!detail?.nodeId) return;
      const tabPath = `table://${detail.nodeId}`;
      const tabName = detail.title?.trim() || "数据表";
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
        return exists
          ? prev.map((t) => (t.path === tabPath ? nextTab : t))
          : [...prev, nextTab];
      });
      setActiveTabPath(tabPath);
    };
    window.addEventListener("loom:open-table-detail", onOpenTableDetail);
    return () => window.removeEventListener("loom:open-table-detail", onOpenTableDetail);
  }, []);

  const handleCloseTab = useCallback((path: string) => {
    const closing = openTabsRef.current.find((t) => t.path === path);
    if (closing?.kind === "browser" && closing.browserSessionId) {
      const nativeBrowser = window.rakazoDesktop?.browser;
      if (nativeBrowser) {
        void nativeBrowser.close(closing.browserSessionId).catch(() => undefined);
      } else if (!closing.browserNodeId) {
        void fetch(`/api/loom/browser/sessions/${encodeURIComponent(closing.browserSessionId)}`, {
          method: "DELETE",
          credentials: "include",
        }).catch(() => undefined);
      }
    }
    setOpenTabs((prev) => prev.filter((t) => t.path !== path));
    setActiveTabPath((current) => (current === path ? null : current));
  }, []);

  const handleStageText = useCallback(
    (text: string) => {
      const currentTab = openTabs.find((tab) => tab.path === activeTabPath) ?? null;
      const usesNativeCanvasComposer =
        currentTab !== null &&
        (currentTab.kind === "webpage" || currentTab.kind === "presentation") &&
        !presentationPresentMode;
      if (!usesNativeCanvasComposer) {
        onSwitchToChat?.();
      }
      window.setTimeout(() => stageTextIntoRakazoComposer(text), 40);
    },
    [activeTabPath, onSwitchToChat, openTabs, presentationPresentMode],
  );

  const handleAttachDetailSelection = useCallback((selection: LoomWebSelectionContext) => {
    const nextItem: CanvasDetailComposerSelection = {
      tag: selection.tag,
      path: selection.path,
      label: selection.label,
      chipLabel: formatWebSelectionChipLabel(selection),
      text: selection.text,
      html: selection.html,
    };
    setDetailSelections((prev) =>
      prev.some((item) => item.path === nextItem.path)
        ? prev.map((item) => (item.path === nextItem.path ? nextItem : item))
        : [...prev, nextItem],
    );
    focusRakazoComposer();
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
        ? `[画布对象：${ref.label}] (${ref.path})`
        : `[画布对象：${ref.label}]`;
      if (activeTabPath) {
        onSwitchToChat?.();
      }
      window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent("loom:stage-composer-context", {
            detail: {
              id: `canvas:${ref.path || ref.label}`,
              kind: "canvas",
              label: ref.label,
              hiddenContext,
            },
          }),
        );
        focusRakazoComposer();
      }, 60);
      showToast(`已将「${ref.label}」作为引用标签加入输入框`);
    },
    [activeTabPath, onSwitchToChat, showToast],
  );

  const handleSubmitAgentTask = useCallback(
    async (text: string, display?: LoomAgentTaskDisplay, attachments?: File[]) => {
      const textBinding = display?.canvasTextGeneration;
      const artifactBinding = display?.canvasArtifactGeneration;
      let finalPrompt = text;
      const imageFiles: File[] = [];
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
              inlineTextSections.push(
                isDesignSpec
                  ? `【连线设计规范 DESIGN.md（请严格遵循其色彩、字体、圆角与材质规范）：${file.name}】\n${readable}`
                  : `【上游附件：${file.name}】\n${readable}`,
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
        if (inlineTextSections.length > 0) {
          finalPrompt = `${finalPrompt}\n\n${inlineTextSections.join("\n\n")}`;
        }
      }

      // Text / Storyboard / Report split runs asynchronously in background and survives reloads.
      if (textBinding) {
        const encodedImages = await encodeImageFilesForBackgroundJob(imageFiles);
        showToast(
          textBinding.outputKind === "storyboard"
            ? "正在后台生成分镜脚本，完成后自动填入卡片"
            : "正在后台撰写文本，完成后自动填入卡片",
        );
        const payload = {
          agentId,
          prompt: finalPrompt,
          outputKind: textBinding.outputKind,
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
            if (/Loom API 404/.test(startMsg)) {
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
                showToast(
                  textBinding.outputKind === "storyboard"
                    ? "分镜脚本已生成并写入画布卡片"
                    : "文本已生成并写入画布卡片",
                );
                onProjectsMutatedRef.current?.();
                return;
              } catch (fallbackErr) {
                startErr = fallbackErr;
              }
            }
            const message = startErr instanceof Error ? startErr.message : "后台生成失败，请重试";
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
        showToast(
          artifactBinding.format === "presentation"
            ? "正在后台生成演示文稿，完成后自动写入卡片"
            : "正在后台生成网页，完成后自动写入卡片",
        );
        void loomCanvasAiApi
          .startGenerateArtifactJob({
            agentId,
            prompt: finalPrompt,
            format: artifactBinding.format,
            outputPath: targetOutputPath,
            ...(artifactBinding.sourcePath ? { sourcePath: artifactBinding.sourcePath } : {}),
            ...(display?.designSystemId ? { designSystemId: display.designSystemId } : {}),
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
            const message = startErr instanceof Error ? startErr.message : "后台生成失败，请重试";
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
      const tags = [
        ...(display?.title ? [{ kind: "task" as const, label: display.title }] : []),
        ...(attachments?.length
          ? [{ kind: "attachment" as const, label: `附带 ${attachments.length} 个上游素材` }]
          : []),
      ];
      const encodedPrompt = encodeHiddenContextPrompt({
        visibleText: visiblePrompt,
        hiddenContext: finalPrompt,
        tags,
      });
      await onSendMessageRef.current(encodedPrompt, attachments);
      showToast("已发送指令给助手处理");
    },
    [agentId, projectId, showToast, trackPendingArtifactJob, trackPendingTextJob],
  );

  const handleStageChatAttachments = useCallback(
    async (files: File[]) => {
      if (files.length > 0) {
        onStageAttachmentsRef.current(files);
        showToast(`已添加 ${files.length} 个附件到对话`);
      }
    },
    [showToast],
  );

  const readHostConversation = useCallback(() => {
    return transcriptRef.current.slice(-20).map((msg) => ({
      role: msg.role,
      text: extractMessageBody(msg),
    }));
  }, []);

  const canvasProps: LoomCanvasHostProps = useMemo(
    () => ({
      agentId,
      projectId,
      projectName: projectTitle || "当前主画布",
      locale: "zh-CN",
      backend,
      textGenerationResults,
      artifactGenerationResults,
      artifactGenerationProgress,
      onSubmitAgentTask: handleSubmitAgentTask,
      onStageChatAttachments: handleStageChatAttachments,
      onStageCanvasObject: handleStageCanvasObject,
      readHostConversation,
      onOpenArtifact: handleOpenArtifact,
      onFilesMutated: () => {
        onProjectsMutatedRef.current?.();
      },
    }),
    [
      agentId,
      artifactGenerationProgress,
      artifactGenerationResults,
      backend,
      handleOpenArtifact,
      handleStageCanvasObject,
      handleStageChatAttachments,
      handleSubmitAgentTask,
      projectId,
      projectTitle,
      readHostConversation,
      textGenerationResults,
    ],
  );

  const activeTab = useMemo(
    () => openTabs.find((tab) => tab.path === activeTabPath) ?? null,
    [activeTabPath, openTabs],
  );

  // Clear attached detail chips & fullscreen state whenever switching tabs or slides.
  useEffect(() => {
    setDetailSelections([]);
    setPresentationPresentMode(false);
    setPresentationSlideScope(null);
  }, [activeTab?.path]);

  useEffect(() => {
    setDetailSelections([]);
  }, [presentationSlideScope?.slideIndex]);

  // Keep the native floating canvas composer active on HTML Webpage & Presentation detail tabs
  // (hide it only for other detail editors or while presenting fullscreen).
  useEffect(() => {
    const isNativeComposerDetail =
      activeTab !== null &&
      (activeTab.kind === "webpage" || activeTab.kind === "presentation") &&
      !presentationPresentMode;
    onActiveTabChange?.(Boolean(activeTab) && !isNativeComposerDetail);

    if (!isNativeComposerDetail) {
      onDetailComposerScopeChange?.(null);
      return;
    }

    if (activeTab.kind === "webpage") {
      onDetailComposerScopeChange?.({
        kind: "webpage",
        filePath: activeTab.path,
        fileName: activeTab.name,
        scopeLabel: `当前页面 · ${activeTab.name}`,
        placeholder:
          detailSelections.length > 0 ? "描述要对选中区块做的修改…" : "描述要对当前页面做的修改…",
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
    const deckTitle = presentationSlideScope?.displayTitle || activeTab.name;
    onDetailComposerScopeChange?.({
      kind: "presentation",
      filePath: activeTab.path,
      fileName: activeTab.name,
      scopeLabel: `当前演示 · ${deckTitle} · 第 ${slideIndex + 1}/${totalSlides} 页`,
      placeholder:
        detailSelections.length > 0
          ? "描述要对选中元素做的修改…"
          : "描述要对当前页或整份演示文稿做的修改…",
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
      const detail = (event as CustomEvent<{ path?: string; markdown?: string }>).detail;
      if (!detail?.path || typeof detail.markdown !== "string") return;
      const savedPath = detail.path;
      const savedMarkdown = detail.markdown;
      setOpenTabs((prev) =>
        prev.map((tab) => {
          if (tab.path !== savedPath) return tab;
          const nextName = friendlyTabName(tab.path, savedMarkdown, tab.kind);
          return { ...tab, content: savedMarkdown, name: nextName };
        }),
      );
    };
    const onCardTextEdited = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string; text?: string }>).detail;
      if (!detail?.path || typeof detail.text !== "string") return;
      const targetPath = detail.path;
      const nextText = detail.text;
      const existingTimer = pendingWrites.get(targetPath);
      if (existingTimer) clearTimeout(existingTimer);
      pendingWrites.set(
        targetPath,
        setTimeout(() => {
          pendingWrites.delete(targetPath);
          void backend.writeFile({ agentId, path: targetPath, text: nextText }).catch(() => {
            // Non-fatal: canvas state still preserves the inline text
          });
          setOpenTabs((prev) =>
            prev.map((tab) => (tab.path === targetPath ? { ...tab, content: nextText } : tab)),
          );
        }, 600),
      );
    };
    window.addEventListener("loom:document-saved", onDocumentSaved);
    window.addEventListener("loom:canvas-text-card-edited", onCardTextEdited);
    return () => {
      window.removeEventListener("loom:document-saved", onDocumentSaved);
      window.removeEventListener("loom:canvas-text-card-edited", onCardTextEdited);
      for (const timer of pendingWrites.values()) clearTimeout(timer);
      pendingWrites.clear();
    };
  }, [agentId, backend]);

  const handleEditorSaved = useCallback(() => {
    onProjectsMutatedRef.current?.();
  }, []);

  const handleActiveRawModeChange = useCallback(
    (raw: boolean) => {
      if (!activeTabPath) return;
      setRawModeByPath((prev) =>
        prev[activeTabPath] === raw ? prev : { ...prev, [activeTabPath]: raw },
      );
      if (raw) {
        const targetPath = activeTabPath;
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
    [activeTabPath, agentId, ports.fileSyncPort],
  );

  const dispatchViewAction = useCallback(
    (
      detail:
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
        | { action: "set-tone"; tone: "default" | "warm-gray" | "cool-gray" },
    ) => {
      window.dispatchEvent(new CustomEvent("loom:canvas-view-action", { detail }));
    },
    [],
  );

  const dispatchHistoryAction = useCallback((action: "undo" | "redo") => {
    window.dispatchEvent(new CustomEvent("loom:canvas-history-action", { detail: { action } }));
  }, []);

  const dispatchToolMode = useCallback((tool: "pointer" | "hand") => {
    setCanvasTool(tool);
    window.dispatchEvent(
      new CustomEvent("loom:canvas-tool-action", { detail: { action: "set-tool", tool } }),
    );
  }, []);

  const dispatchAddNode = useCallback((kind: InsertableNodeKind) => {
    setOpenMenu("none");
    setActiveTabPath(null);
    window.dispatchEvent(
      new CustomEvent("loom:canvas-tool-action", { detail: { action: "add-node", kind } }),
    );
  }, []);

  useEffect(() => {
    const onFocusMain = () => setActiveTabPath(null);
    window.addEventListener("loom:canvas-focus-main", onFocusMain);
    return () => window.removeEventListener("loom:canvas-focus-main", onFocusMain);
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
            className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12px] transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              activeTabPath === null
                ? "bg-secondary font-medium text-foreground"
                : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
            }`}
          >
            <Layers className="size-3.5 shrink-0" strokeWidth={1.8} />
            <span>画布</span>
          </button>

          {openTabs.map((tab) => {
            const isSelected = activeTabPath === tab.path;
            return (
              <div
                key={tab.path}
                className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] transition-colors duration-120 ${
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
                  aria-label={`关闭 ${tab.name}`}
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
              aria-label="新建创作文件"
              title="新建文档 / 白板 / 网页 / 演示 / 浏览器 / 剪辑"
              className={`flex size-7 shrink-0 items-center justify-center rounded-full transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                newTabMenuOpen
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Plus className="size-4" strokeWidth={1.85} />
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
                    <span>{item.label}</span>
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="canvas-new-browser-tab"
                  onClick={() => handleOpenBrowserTab()}
                  className="flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors hover:bg-muted/75"
                >
                  <Globe className="size-3.5 text-muted-foreground" />
                  <span>新建浏览器</span>
                </button>
                <button
                  type="button"
                  data-testid="canvas-new-clip-tab"
                  onClick={() => void handleCreateNewFile("clip")}
                  className="flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors hover:bg-muted/75"
                >
                  <Scissors className="size-3.5 text-muted-foreground" />
                  <span>新建剪辑</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </ChatTopBarLeftSlot>

      {/* ================= BOTTOM-LEFT QUIET UTILITY PILL (Fused with MiniMap) ================= */}
      {!activeTab ? (
        <div
          data-loom-hud-popover
          className={`pointer-events-auto absolute bottom-4 start-4 inline-flex h-8 items-center gap-0.5 rounded-full border border-black/[0.06] bg-card/75 px-1.5 text-muted-foreground shadow-[0_2px_10px_rgba(20,21,24,0.04)] backdrop-blur-md transition-all duration-150 hover:bg-card hover:text-foreground hover:shadow-[0_4px_16px_rgba(20,21,24,0.07)] dark:border-border ${
            settingsMenuOpen ? "z-50 bg-card text-foreground" : "z-30"
          }`}
        >
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("loom:canvas-toggle-minimap"))}
            aria-label="小地图"
            title={minimapOpen ? "隐藏小地图" : "显示小地图"}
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
            title="点击重置为 100%"
            className="min-w-[38px] rounded-full px-1.5 py-0.5 text-center font-mono text-[11px] tabular-nums text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
          >
            {Math.round(canvasZoom * 100)}%
          </button>

          <button
            type="button"
            onClick={() => dispatchViewAction({ action: "fit-view" })}
            aria-label="适应视图"
            title="适应视图"
            className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
          >
            <Maximize2 className="size-3" />
          </button>

          <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />

          <button
            type="button"
            disabled={!historyState.canUndo}
            onClick={() => dispatchHistoryAction("undo")}
            aria-label="撤回"
            title="撤回 (⌘Z)"
            className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <Undo2 className="size-3.5" />
          </button>

          <button
            type="button"
            disabled={!historyState.canRedo}
            onClick={() => dispatchHistoryAction("redo")}
            aria-label="重做"
            title="重做 (⇧⌘Z)"
            className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <Redo2 className="size-3.5" />
          </button>

          <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />

          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === "canvas-settings" ? "none" : "canvas-settings"))
            }
            aria-label="画布整理与外观"
            title="画布整理与外观"
            className={`flex size-6 items-center justify-center rounded-full transition-colors ${
              settingsMenuOpen
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
            }`}
          >
            <SlidersHorizontal className="size-3" />
          </button>

          {settingsMenuOpen ? (
            <div className="absolute bottom-10 start-0 z-50 flex w-[216px] flex-col gap-2 rounded-2xl border border-black/[0.08] bg-white p-2.5 shadow-[0_14px_36px_rgba(20,21,24,0.14),0_2px_6px_rgba(20,21,24,0.05)] dark:border-border dark:bg-card">
              <div className="flex flex-col gap-0.5">
                <span className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/80">
                  画布整理
                </span>
                <button
                  type="button"
                  onClick={() => {
                    dispatchViewAction({ action: "tidy-connections" });
                    setOpenMenu("none");
                  }}
                  className="flex h-8 items-center gap-2 rounded-lg px-2 text-left text-[12.5px] font-normal text-foreground transition-colors hover:bg-muted/70"
                >
                  <Sparkles className="size-3.5 text-muted-foreground" />
                  <span>按连线流向整理</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dispatchViewAction({ action: "tidy-task-type" });
                    setOpenMenu("none");
                  }}
                  className="flex h-8 items-center gap-2 rounded-lg px-2 text-left text-[12.5px] font-normal text-foreground transition-colors hover:bg-muted/70"
                >
                  <LayoutGrid className="size-3.5 text-muted-foreground" />
                  <span>按类型分组整理</span>
                </button>
              </div>

              <span className="h-px w-full bg-border/60" aria-hidden="true" />

              <div className="flex flex-col gap-1.5 px-1">
                <span className="text-[11px] font-medium tracking-wide text-muted-foreground/80">
                  背景样式
                </span>
                <div className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-muted/70 p-0.5">
                  {(
                    [
                      { id: "dots", label: "点阵" },
                      { id: "grid", label: "网格" },
                      { id: "none", label: "纯净" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        dispatchViewAction({ action: "set-background", background: opt.id })
                      }
                      className={`h-7 rounded-[8px] text-[12px] font-medium transition-all ${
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
                <span className="text-[11px] font-medium tracking-wide text-muted-foreground/80">
                  画布底色
                </span>
                <div className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-muted/70 p-0.5">
                  {(
                    [
                      { id: "default", label: "雾灰" },
                      { id: "warm-gray", label: "暖灰" },
                      { id: "cool-gray", label: "冷灰" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => dispatchViewAction({ action: "set-tone", tone: opt.id })}
                      className={`h-7 rounded-[8px] text-[12px] font-medium transition-all ${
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

              <button
                type="button"
                role="switch"
                aria-checked={connectionsVisible}
                onClick={() => dispatchViewAction({ action: "toggle-connections" })}
                className="flex h-8 items-center justify-between rounded-lg px-2 text-[12.5px] text-foreground transition-colors hover:bg-muted/70"
              >
                <span className="inline-flex items-center gap-2">
                  {connectionsVisible ? (
                    <Eye className="size-3.5 text-muted-foreground" />
                  ) : (
                    <EyeOff className="size-3.5 text-muted-foreground" />
                  )}
                  <span>参考连线</span>
                </span>
                <span
                  className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                    connectionsVisible ? "bg-primary" : "bg-muted-foreground/30"
                  }`}
                >
                  <span
                    className={`size-3 rounded-full bg-white shadow-xs transition-transform ${
                      connectionsVisible ? "translate-x-3" : "translate-x-0"
                    }`}
                  />
                </span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ================= LEFT VERTICAL FLOATING TOOL DOCK (per ui.html) ================= */}
      {!activeTab ? (
        <div
          data-loom-hud-popover
          className={`pointer-events-none absolute start-4 top-1/2 flex -translate-y-1/2 items-center gap-2 ${
            cardPickerOpen ? "z-50" : "z-30"
          }`}
        >
          <div className="pointer-events-auto flex flex-col items-center gap-1 rounded-full border border-white/80 bg-card/88 p-1 shadow-[0_4px_14px_rgba(20,21,24,0.06)] backdrop-blur-md dark:border-border">
            <button
              type="button"
              onClick={() =>
                setOpenMenu((prev) => (prev === "card-picker" ? "none" : "card-picker"))
              }
              aria-label="添加基础卡片"
              title="添加卡片或导入 Figma"
              className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
                cardPickerOpen
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted/80 text-foreground hover:bg-primary hover:text-primary-foreground"
              }`}
            >
              <Plus className="size-4" />
            </button>

            <span className="my-0.5 h-px w-3.5 bg-border/70" aria-hidden="true" />

            <button
              type="button"
              onClick={() => dispatchToolMode("pointer")}
              aria-label="选择指针"
              title="选择指针 (V)"
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                canvasTool === "pointer"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
              }`}
            >
              <MousePointer2 className="size-3.5" />
            </button>

            <button
              type="button"
              onClick={() => dispatchToolMode("hand")}
              aria-label="抓手平移"
              title="抓手平移 (H)"
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                canvasTool === "hand"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
              }`}
            >
              <Hand className="size-3.5" />
            </button>

            <span className="my-0.5 h-px w-3.5 bg-border/70" aria-hidden="true" />

            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("loom:toggle-project-assets"))}
              aria-label="项目文件"
              title="项目文件"
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                filesDrawerOpen
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
              }`}
            >
              <FolderOpen className="size-3.5" />
            </button>
          </div>

          {/* Popover Menu for Left '+' Button — Crisp Monochrome 2-col Ethereal Mist Card (per hud_ethereal_mist.html) */}
          {cardPickerOpen ? (
            <div className="pointer-events-auto z-50 flex w-[240px] flex-col gap-3 rounded-[24px] border border-black/[0.08] bg-white p-3.5 shadow-[0_16px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] dark:border-border dark:bg-card">
              {CREATE_NODE_GROUPS.map((group) => (
                <div key={group.title} className="flex flex-col gap-1.5">
                  <span className="px-1.5 text-[11px] font-medium text-[#5B5E66] dark:text-muted-foreground">
                    {group.title}
                  </span>
                  <div className="grid grid-cols-2 gap-1">
                    {group.items.map((item) => (
                      <button
                        key={item.kind}
                        type="button"
                        onClick={() => dispatchAddNode(item.kind)}
                        className="group flex h-8 items-center gap-2 rounded-xl px-2 text-left text-[12.5px] font-medium text-[#141518] transition-colors hover:bg-[#F5F5F7] dark:text-foreground dark:hover:bg-muted/75"
                      >
                        <span className="flex size-4 shrink-0 items-center justify-center text-[#141518]/80 transition-colors group-hover:text-[#141518] dark:text-foreground/80">
                          {item.icon}
                        </span>
                        <span className="truncate">{item.label}</span>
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
                className="group flex h-8 items-center justify-between rounded-xl px-2 text-left text-[12.5px] font-medium text-[#141518] transition-colors hover:bg-[#F5F5F7] dark:text-foreground dark:hover:bg-muted/75"
              >
                <span className="inline-flex items-center gap-2">
                  <Layers className="size-4 text-[#141518]/80 dark:text-foreground/80" />
                  <span>导入 Figma</span>
                </span>
                <span className="font-mono text-[11px] text-[#5B5E66] dark:text-muted-foreground">
                  .fig
                </span>
              </button>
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
      {activeTab ? (
        <div className="rk-loom-detail-pane">
          {/* Do NOT apply backdrop-filter/transform on the editor container: BlockSuite & Windcraft floating toolbars rely on viewport-relative position:fixed */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
            <LoomStageErrorBoundary resetKey={activeTab.path}>
              <Suspense
                fallback={
                  <div className="grid flex-1 place-items-center text-body-sm text-muted-foreground">
                    正在打开编辑器…
                  </div>
                }
              >
                {activeTab.kind === "document" ? (
                  <LoomDocumentDetailWorkspace
                    agentId={agentId}
                    filePath={activeTab.path}
                    fileName={activeTab.name}
                    initialMarkdown={activeTab.content}
                    locale="zh-CN"
                    allowExternalOpen={false}
                    rawMode={Boolean(rawModeByPath[activeTab.path])}
                    onRawModeChange={handleActiveRawModeChange}
                    fileSyncPort={ports.fileSyncPort}
                    onOpenExternally={() =>
                      window.open(
                        buildLoomFileUrl(agentId, activeTab.path),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                    onStageText={handleStageText}
                    onSaved={handleEditorSaved}
                    toast={toastAdapter}
                  />
                ) : activeTab.kind === "reasoning" ? (
                  <LoomReasoningDetailWorkspace
                    agentId={agentId}
                    filePath={activeTab.path}
                    initialRawContent={activeTab.content}
                    locale="zh-CN"
                    fileSyncPort={ports.reasoningPort}
                    onStageText={handleStageText}
                    onSaved={handleEditorSaved}
                    toast={toastAdapter}
                  />
                ) : activeTab.kind === "presentation" ? (
                  <LoomPresentationDetailWorkspace
                    agentId={agentId}
                    filePath={activeTab.path}
                    fileName={activeTab.name}
                    initialHtml={activeTab.content}
                    theme={editorTheme}
                    locale="zh-CN"
                    allowExternalOpen={false}
                    rawMode={Boolean(rawModeByPath[activeTab.path])}
                    onRawModeChange={handleActiveRawModeChange}
                    presentationPort={ports.presentationPort}
                    onOpenExternally={() =>
                      window.open(
                        buildLoomFileUrl(agentId, activeTab.path),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                    onStageText={handleStageText}
                    onAttachSelection={handleAttachDetailSelection}
                    onSlideScopeChange={setPresentationSlideScope}
                    onPresentModeChange={setPresentationPresentMode}
                    onFlushSaveReady={handleRegisterDetailFlushSave}
                    isAgentRunning={isAgentRunning}
                    onSaved={handleEditorSaved}
                    toast={toastAdapter}
                  />
                ) : activeTab.kind === "webpage" ? (
                  <LoomWebDetailWorkspace
                    agentId={agentId}
                    filePath={activeTab.path}
                    fileName={activeTab.name}
                    initialHtml={activeTab.content}
                    theme={editorTheme}
                    locale="zh-CN"
                    allowExternalOpen={false}
                    rawMode={Boolean(rawModeByPath[activeTab.path])}
                    onRawModeChange={handleActiveRawModeChange}
                    fileSyncPort={ports.fileSyncPort}
                    onOpenExternally={() =>
                      window.open(
                        buildLoomFileUrl(agentId, activeTab.path),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                    onStageText={handleStageText}
                    onAttachSelection={handleAttachDetailSelection}
                    onFlushSaveReady={handleRegisterDetailFlushSave}
                    isAgentRunning={isAgentRunning}
                    onSaved={handleEditorSaved}
                    toast={toastAdapter}
                  />
                ) : activeTab.kind === "storyboard" ? (
                  <LoomStoryboardDetailWorkspace
                    agentId={agentId}
                    projectId={projectId}
                    filePath={activeTab.path}
                    fileName={activeTab.name}
                    initialRawContent={activeTab.content}
                    locale="zh-CN"
                    allowExternalOpen={false}
                    rawMode={Boolean(rawModeByPath[activeTab.path])}
                    onRawModeChange={handleActiveRawModeChange}
                    fileSyncPort={ports.fileSyncPort}
                    onOpenExternally={() =>
                      window.open(
                        buildLoomFileUrl(agentId, activeTab.path),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                    onBackToCanvas={() => setActiveTabPath(null)}
                    onStageText={handleStageText}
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
                    locale="zh-CN"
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
                    locale="zh-CN"
                    fileSyncPort={ports.fileSyncPort}
                    onStageText={handleStageText}
                    toast={toastAdapter}
                  />
                ) : activeTab.kind === "browser" ? (
                  <LoomBrowserDetailWorkspace
                    agentId={agentId}
                    projectId={projectId}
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
                                name: title.slice(0, 28) || "浏览器",
                                browserInitialUrl: url || tab.browserInitialUrl,
                              }
                            : tab,
                        ),
                      );
                    }}
                    onStageText={handleStageText}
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
                ) : (
                  <pre className="rk-scroll flex-1 overflow-auto p-4 font-mono text-xs text-foreground">
                    {activeTab.content}
                  </pre>
                )}
                {rawModeByPath[activeTab.path] && activeTab.kind === "video" ? (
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
                  <div className="rk-scroll flex-1 overflow-auto px-6 py-8">
                    <pre className="mx-auto w-full max-w-3xl whitespace-pre-wrap rounded-2xl border border-black/[0.08] bg-[#F5F5F7] p-5 font-mono text-xs leading-relaxed text-foreground dark:border-border dark:bg-muted/40">
                      {activeTab.content}
                    </pre>
                  </div>
                ) : null}
              </Suspense>
            </LoomStageErrorBoundary>
          </div>
        </div>
      ) : null}

      {/* ================= FULL FIGMA IMPORT MODAL (File + URL) ================= */}
      <LoomFigmaImportModalView
        open={figmaModalOpen}
        agentId={agentId}
        onClose={() => setFigmaModalOpen(false)}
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
          window.dispatchEvent(
            new CustomEvent("loom:stage-composer-context", {
              detail: {
                id: `figma-file:${filename}`,
                kind: "figma",
                label: `Figma · ${filename}`,
                hiddenContext: promptText,
              },
            }),
          );
          focusRakazoComposer();
          showToast(`已将 ${filename} 作为设计稿引用加入输入框`);
        }}
        onStageUrlPrompt={(promptText) => {
          setFigmaModalOpen(false);
          window.dispatchEvent(
            new CustomEvent("loom:stage-composer-context", {
              detail: {
                id: "figma-url",
                kind: "figma",
                label: "Figma 链接",
                hiddenContext: promptText,
              },
            }),
          );
          focusRakazoComposer();
          showToast("已将 Figma 设计稿引用加入输入框");
        }}
        onOpenPluginSetup={() => {
          setFigmaModalOpen(false);
          showToast("请在设置中配置 Figma MCP 扩展");
        }}
      />
    </div>
  );
});

export default LoomCanvasStage;
