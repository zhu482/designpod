import {
  type ArtifactKind,
  dispatchLoomToast,
  PROJECT_FILE_ADD_TO_CANVAS_EVENT,
  PROJECT_FILE_DRAG_MIME,
  type ProjectFileCanvasAddOptions,
  type ProjectFileDragPayload,
  type ProjectFileKind,
} from "@loom/contracts";
import {
  BookmarkPlus,
  Check,
  Crosshair,
  ExternalLink,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Ellipsis,
  Music,
  Pencil,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Workflow,
  X,
} from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import {
  isReasoningFilePath,
  parseReasoningFileEnvelope,
  REASONING_PREVIEW_VERSION,
  renderReasoningSnapshotFallbackDataUrl,
} from "./blocksuite";
import { CollectorBrowserTab } from "./CollectorBrowserTab";
import { FilterDropdown } from "./FilterDropdown";
import {
  formatMiniDocBadge,
  formatWorkspaceFileTitle,
  isMonospaceDocFile,
  MiniDocumentThumb,
  PdfPageThumb,
  StaticHtmlThumb,
} from "./html-thumbnail";
import { buildLoomFileUrl } from "./ipc-transport";
import { PersonalAssetsTab } from "./PersonalAssetsTab";
import { isPresentationFilePath } from "./presentation";
import type {
  LoomArtifactResource,
  LoomBrowserCaptureBridgeStatus,
  LoomCanvasBackend,
  LoomCanvasFileInfo,
  LoomCollectorBrowserState,
  LoomPersonalAssetKind,
} from "./types";

export const ASSETS_DRAWER_MIN_WIDTH = 240;
export const ASSETS_DRAWER_MAX_WIDTH = 680;
export const ASSETS_DRAWER_DEFAULT_WIDTH = 320;
const ASSETS_DRAWER_COMPACT_THRESHOLD = 248;
const PREVIEW_SHOW_DELAY_MS = 180;
const PREVIEW_HIDE_DELAY_MS = 90;

type ViewMode = "list" | "grid";
type TimeFilter = "all" | "today" | "week" | "month";

export interface ProjectFilesDrawerProps {
  open: boolean;
  agentId: string;
  serverId?: string | undefined;
  projectName?: string;
  backend: LoomCanvasBackend;
  width: number;
  onWidthChange: (width: number) => void;
  onClose: () => void;
  onOpenArtifact?: (resource: LoomArtifactResource) => void | Promise<void>;
  onRevealFile?: (relativePath?: string) => Promise<boolean> | boolean;
  onFilesMutated?: () => void;
}

interface PreviewState {
  file: LoomCanvasFileInfo;
  left: number;
  top: number;
}

interface MenuState {
  file: LoomCanvasFileInfo;
  left: number;
  top: number;
}

function inferProjectFileKind(
  filePath: string,
  mimeType: string,
  isPresentation = false,
): ProjectFileKind {
  const lower = filePath.toLowerCase();
  if (mimeType.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(lower)) return "image";
  if (mimeType.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(lower)) return "video";
  if (mimeType.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac)$/i.test(lower)) return "audio";
  if (isPresentation || isPresentationFilePath(filePath)) return "presentation";
  if (/\.html?$/i.test(lower)) return "html";
  if (isReasoningFilePath(filePath) || /\.sketch\.json$/i.test(lower)) return "sketch";
  if (/\.(md|markdown|txt)$/i.test(lower)) return "text";
  if (/\.(ts|tsx|js|jsx|json|css|py|sh|yml|yaml)$/i.test(lower)) return "code";
  if (/\.pdf$/i.test(lower)) return "pdf";
  return "document";
}

function inferArtifactKind(filePath: string, isPresentation = false): ArtifactKind | undefined {
  if (isPresentation || isPresentationFilePath(filePath)) return "deck";
  const lower = filePath.toLowerCase();
  if (/\.html?$/i.test(lower)) return "html";
  if (/\.(md|markdown)$/i.test(lower)) return "markdown-document";
  return undefined;
}

function isPresentationFile(file: LoomCanvasFileInfo): boolean {
  return Boolean(file.isPresentation) || isPresentationFilePath(file.path);
}

function fileSortRank(file: LoomCanvasFileInfo): number {
  const kind = inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation));
  if (kind === "image") return 0;
  if (kind === "video") return 1;
  if (kind === "presentation") return 2;
  if (kind === "html") return 3;
  if (kind === "sketch") return 4;
  if (kind === "text") return 5;
  return 6;
}

function compareProjectFiles(a: LoomCanvasFileInfo, b: LoomCanvasFileInfo): number {
  return fileSortRank(a) - fileSortRank(b) || b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path);
}

function kindLabel(kind: ProjectFileKind): string {
  switch (kind) {
    case "image":
      return "图片";
    case "video":
      return "视频";
    case "presentation":
      return "PPT";
    case "html":
      return "网页";
    case "sketch":
      return "白板";
    case "text":
      return "文档";
    case "audio":
      return "音频";
    case "code":
      return "代码";
    case "pdf":
      return "PDF";
    default:
      return "文件";
  }
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatModifiedTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function matchesTime(timestamp: number, filter: TimeFilter): boolean {
  if (filter === "all") return true;
  const age = Date.now() - timestamp;
  const day = 24 * 60 * 60 * 1000;
  if (filter === "today") return age <= day;
  if (filter === "week") return age <= 7 * day;
  return age <= 30 * day;
}

function fileBaseName(filePath: string): string {
  return filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) || filePath;
}

function fileDirectory(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(0, idx) : "";
}

function isVisibleProjectFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return false;
  if (segments.some((segment) => segment.startsWith("."))) return false;
  // Filter internal canvas system scratch records (matching old Loom)
  if (normalized === "画布文本" || normalized.startsWith("画布文本/")) return false;
  if (/^canvas-basic-text-[a-z0-9-]+(?:-\d+)?\.md$/i.test(normalized)) return false;
  if (/^basic-text-[a-z0-9]+-[a-z0-9]+(?:-\d+)?\.md$/i.test(normalized)) return false;
  if (normalized.endsWith(".source.json")) return false;
  return true;
}

function safeUploadSegment(name: string): string {
  const leaf = name.split(/[/\\]/).pop() ?? "file";
  const cleaned = leaf.replace(/[^A-Za-z0-9._\u4e00-\u9fff-]/g, "_").replace(/^\.+/, "");
  return cleaned || "upload.bin";
}

async function bytesToBase64(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(chunks.join(""));
}

function toDragPayload(agentId: string, file: LoomCanvasFileInfo): ProjectFileDragPayload {
  const kind = inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation));
  const artifactKind = inferArtifactKind(file.path, Boolean(file.isPresentation));
  const title = formatWorkspaceFileTitle(file);
  return {
    projectId: agentId,
    name: file.path,
    title,
    size: file.size,
    mtime: file.mtimeMs,
    kind,
    mime: file.mimeType,
    ...(artifactKind ? { artifactKind } : {}),
  };
}

function FileGlyph({ kind, size = 15 }: { kind: ProjectFileKind; size?: number }) {
  if (kind === "image") return <ImageIcon size={size} />;
  if (kind === "video") return <Film size={size} />;
  if (kind === "audio") return <Music size={size} />;
  if (kind === "sketch") return <Workflow size={size} />;
  if (kind === "html" || kind === "code") return <FileCode2 size={size} />;
  return <FileText size={size} />;
}

const whiteboardThumbCache = new Map<string, string | null>();

function WhiteboardThumbnail({
  agentId,
  serverId,
  file,
  backend,
}: {
  agentId: string;
  serverId?: string | undefined;
  file: LoomCanvasFileInfo;
  backend: LoomCanvasBackend;
}) {
  const cacheKey = `${serverId ?? "local"}:${agentId}:${file.path}@${Math.floor(file.mtimeMs)}`;
  const [src, setSrc] = React.useState<string | null>(() => whiteboardThumbCache.get(cacheKey) ?? null);

  React.useEffect(() => {
    if (whiteboardThumbCache.has(cacheKey)) {
      setSrc(whiteboardThumbCache.get(cacheKey) ?? null);
      return;
    }
    let cancelled = false;
    void backend
      .readTextFile(agentId, file.path)
      .then((res) => {
        if (cancelled) return;
        const env = parseReasoningFileEnvelope(res.content, file.path);
        let resolved: string | null = null;
        if (env?.previewPngPath && (env.previewVersion ?? 0) >= REASONING_PREVIEW_VERSION) {
          resolved = `${buildLoomFileUrl(agentId, env.previewPngPath, serverId)}?v=${Math.floor(file.mtimeMs)}`;
        } else if (env?.snapshot) {
          resolved = renderReasoningSnapshotFallbackDataUrl(env.snapshot);
        }
        whiteboardThumbCache.set(cacheKey, resolved);
        setSrc(resolved);
      })
      .catch(() => {
        whiteboardThumbCache.set(cacheKey, null);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, backend, cacheKey, file.mtimeMs, file.path, serverId]);

  if (src) {
    return <img src={src} alt="" draggable={false} decoding="async" />;
  }
  return <FileGlyph kind="sketch" />;
}

function HtmlStaticFileThumb({
  agentId,
  file,
  fileUrl,
  title,
  compact,
  backend,
}: {
  agentId: string;
  file: LoomCanvasFileInfo;
  fileUrl: string;
  title: string;
  compact?: boolean;
  backend: LoomCanvasBackend;
}) {
  const isPpt = isPresentationFile(file);
  const onPersist = React.useMemo(
    () =>
      backend.saveWorkspaceThumbnail
        ? (dataUrl: string) =>
            backend.saveWorkspaceThumbnail!({
              agentId,
              path: file.path,
              mtimeMs: file.mtimeMs,
              dataUrl,
            })
        : undefined,
    [agentId, backend, file.mtimeMs, file.path],
  );
  return (
    <StaticHtmlThumb
      cacheKey={`ws:${agentId}:${file.path}@${Math.floor(file.mtimeMs)}`}
      sourceUrl={fileUrl}
      cachedThumbnailUrl={file.thumbnailUrl ?? null}
      isPresentation={isPpt}
      onPersist={onPersist}
      fallback={
        compact ? (
          <FileGlyph kind={isPpt ? "presentation" : "html"} />
        ) : (
          <MiniDocumentThumb
            title={title}
            excerpt={file.excerpt}
            badge={isPpt ? "PPT" : "HTML"}
          />
        )
      }
    />
  );
}

export function ProjectFilesDrawer({
  open,
  agentId,
  serverId,
  projectName,
  backend,
  width,
  onWidthChange,
  onClose,
  onOpenArtifact,
  onRevealFile,
  onFilesMutated,
}: ProjectFilesDrawerProps) {
  const [files, setFiles] = React.useState<readonly LoomCanvasFileInfo[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [addingPath, setAddingPath] = React.useState<string | null>(null);

  const [activeTab, setActiveTab] = React.useState<"canvas" | "library" | "collector">("canvas");
  const [bridgeStatus, setBridgeStatus] = React.useState<LoomBrowserCaptureBridgeStatus | null>(null);
  const [bridgeModalOpen, setBridgeModalOpen] = React.useState(false);
  const [collectorState, setCollectorState] = React.useState<LoomCollectorBrowserState>({
    url: "",
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    viewportMode: "mobile",
    loadError: null,
  });
  const [query, setQuery] = React.useState("");
  const [viewMode, setViewMode] = React.useState<ViewMode>("list");
  const [kindFilter, setKindFilter] = React.useState<string>("all");
  const [timeFilter, setTimeFilter] = React.useState<TimeFilter>("all");

  const [selectedFilePath, setSelectedFilePath] = React.useState<string | null>(null);
  const [draggingPath, setDraggingPath] = React.useState<string | null>(null);
  const [fileReferences, setFileReferences] = React.useState<Record<string, string[]>>({});

  const [selecting, setSelecting] = React.useState(false);
  const [selectedBatch, setSelectedBatch] = React.useState<string[]>([]);
  const [deleting, setDeleting] = React.useState(false);
  const [confirmDeletePaths, setConfirmDeletePaths] = React.useState<string[] | null>(null);
  const [renameTarget, setRenameTarget] = React.useState<LoomCanvasFileInfo | null>(null);
  const [renameDraft, setRenameDraft] = React.useState("");
  const [renaming, setRenaming] = React.useState(false);

  const [menu, setMenu] = React.useState<MenuState | null>(null);
  const [preview, setPreview] = React.useState<PreviewState | null>(null);
  const [previewText, setPreviewText] = React.useState<string | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const previewShowTimerRef = React.useRef<number | null>(null);
  const previewHideTimerRef = React.useRef<number | null>(null);
  const resizeCleanupRef = React.useRef<(() => void) | null>(null);

  const compact = width <= ASSETS_DRAWER_COMPACT_THRESHOLD;

  const showNotice = React.useCallback((message: string | null) => {
    if (!message) return;
    const isError = /失败|错误|异常|未能|超时|无法/.test(message);
    dispatchLoomToast({ tone: isError ? "error" : "success", message });
  }, []);

  const clearPreviewTimers = React.useCallback(() => {
    if (previewShowTimerRef.current != null) window.clearTimeout(previewShowTimerRef.current);
    if (previewHideTimerRef.current != null) window.clearTimeout(previewHideTimerRef.current);
    previewShowTimerRef.current = null;
    previewHideTimerRef.current = null;
  }, []);

  React.useEffect(() => {
    return () => {
      clearPreviewTimers();
      resizeCleanupRef.current?.();
    };
  }, [clearPreviewTimers]);

  const loadFiles = React.useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const list = await backend.listFiles(agentId);
      const visible = list.filter((item) => isVisibleProjectFile(item.path)).sort(compareProjectFiles);
      setFiles(visible);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "读取项目资料失败");
    } finally {
      setLoading(false);
    }
  }, [agentId, backend]);

  React.useEffect(() => {
    if (!open) {
      clearPreviewTimers();
      setPreview(null);
      setMenu(null);
      return;
    }
    void loadFiles();
  }, [open, loadFiles, clearPreviewTimers]);

  // Reset selection state when switching agent
  React.useEffect(() => {
    setSelectedBatch([]);
    setSelecting(false);
    setConfirmDeletePaths(null);
    setRenameTarget(null);
    setMenu(null);
    setPreview(null);
  }, [agentId]);

  React.useEffect(() => {
    setSelectedBatch((current) => current.filter((path) => files.some((item) => item.path === path)));
  }, [files]);

  // Sync canvas file reference counts
  React.useEffect(() => {
    setFileReferences({});
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId?: string; references?: Record<string, string[]> }>).detail;
      if (detail?.projectId === agentId && detail.references) {
        setFileReferences(detail.references);
      }
    };
    window.addEventListener("loom:project-file-references", receive);
    window.dispatchEvent(new CustomEvent("loom:request-project-file-references", { detail: { projectId: agentId } }));
    return () => window.removeEventListener("loom:project-file-references", receive);
  }, [agentId]);

  React.useEffect(() => {
    if (!open) return;
    const requestRefs = () =>
      window.dispatchEvent(new CustomEvent("loom:request-project-file-references", { detail: { projectId: agentId } }));
    requestRefs();
    const timer = window.setTimeout(requestRefs, 300);
    return () => window.clearTimeout(timer);
  }, [agentId, open, files.length]);

  // Listen for locate result feedback from canvas
  React.useEffect(() => {
    const onLocationResult = (event: Event) => {
      const detail = (event as CustomEvent<{ fileName?: string; found?: boolean }>).detail;
      if (!detail?.fileName) return;
      showNotice(detail.found ? "已定位到画布卡片" : "暂未添加到当前画布，可拖拽或点击 + 添加");
    };
    window.addEventListener("loom:project-file-location-result", onLocationResult);
    return () => window.removeEventListener("loom:project-file-location-result", onLocationResult);
  }, [showNotice]);

  // Close menus on outside pointerdown or Escape
  React.useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (confirmDeletePaths) {
        event.stopPropagation();
        setConfirmDeletePaths(null);
        return;
      }
      if (renameTarget) {
        event.stopPropagation();
        setRenameTarget(null);
        return;
      }
      if (menu) {
        event.stopPropagation();
        setMenu(null);
        return;
      }
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, confirmDeletePaths, renameTarget, menu, onClose]);

  // Load text snippet for hover preview
  React.useEffect(() => {
    const file = preview?.file;
    if (!file) {
      setPreviewText(null);
      return;
    }
    const kind = inferProjectFileKind(file.path, file.mimeType);
    if (kind !== "text" && kind !== "code") {
      setPreviewText(null);
      return;
    }
    let active = true;
    setPreviewText(null);
    void backend
      .readTextFile(agentId, file.path)
      .then((res) => {
        if (active) setPreviewText(res.content.slice(0, 2400));
      })
      .catch(() => {
        if (active) setPreviewText("无法读取文本预览");
      });
    return () => {
      active = false;
    };
  }, [agentId, backend, preview?.file]);

  const fileKinds = React.useMemo(() => {
    const kinds = new Set<ProjectFileKind>();
    for (const file of files) {
      kinds.add(inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation)));
    }
    return [...kinds];
  }, [files]);

  const visibleFiles = React.useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return files
      .filter(
        (file) =>
          kindFilter === "all" ||
          inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation)) === kindFilter,
      )
      .filter((file) => matchesTime(file.mtimeMs, timeFilter))
      .filter((file) => {
        if (!needle) return true;
        const displayName = formatWorkspaceFileTitle(file);
        return `${displayName} ${file.path}`.toLocaleLowerCase().includes(needle);
      });
  }, [files, kindFilter, query, timeFilter]);

  const showFilePreview = React.useCallback(
    (file: LoomCanvasFileInfo, anchor: HTMLElement) => {
      if (selecting || menu) return;
      clearPreviewTimers();
      const rect = anchor.getBoundingClientRect();
      const sidebarRect = anchor.closest<HTMLElement>(".loom-assets-sidebar")?.getBoundingClientRect();
      const anchorRight = sidebarRect ? sidebarRect.right : rect.right;
      const anchorLeft = sidebarRect ? sidebarRect.left : rect.left;
      previewShowTimerRef.current = window.setTimeout(() => {
        const previewWidth = 304;
        const previewHeight = 430;
        const left =
          anchorRight + 10 + previewWidth <= window.innerWidth
            ? anchorRight + 10
            : Math.max(12, anchorLeft - previewWidth - 10);
        const top = Math.min(Math.max(12, rect.top - 40), Math.max(12, window.innerHeight - previewHeight - 12));
        setPreview({ file, left, top });
      }, PREVIEW_SHOW_DELAY_MS);
    },
    [clearPreviewTimers, menu, selecting],
  );

  const hideFilePreview = React.useCallback(() => {
    if (previewShowTimerRef.current != null) window.clearTimeout(previewShowTimerRef.current);
    previewShowTimerRef.current = null;
    if (previewHideTimerRef.current != null) window.clearTimeout(previewHideTimerRef.current);
    previewHideTimerRef.current = window.setTimeout(() => setPreview(null), PREVIEW_HIDE_DELAY_MS);
  }, []);

  const keepFilePreview = React.useCallback(() => {
    if (previewHideTimerRef.current != null) window.clearTimeout(previewHideTimerRef.current);
    previewHideTimerRef.current = null;
  }, []);

  const handleAddToCanvas = React.useCallback(
    (file: LoomCanvasFileInfo) => {
      setAddingPath(file.path);
      const payload = toDragPayload(agentId, file);
      const detail: ProjectFileDragPayload &
        ProjectFileCanvasAddOptions & {
          onComplete: (success: boolean) => void;
        } = {
        ...payload,
        onComplete: (success) => {
          setAddingPath((current) => (current === file.path ? null : current));
          if (success) {
            showNotice(`已将「${formatWorkspaceFileTitle(file)}」添加到画布`);
          }
        },
      };
      window.dispatchEvent(new CustomEvent(PROJECT_FILE_ADD_TO_CANVAS_EVENT, { detail }));
    },
    [agentId, showNotice],
  );

  const handleLocateFile = React.useCallback(
    (file: LoomCanvasFileInfo) => {
      setSelectedFilePath(file.path);
      window.dispatchEvent(
        new CustomEvent("loom:locate-project-file", {
          detail: { projectId: agentId, fileName: file.path },
        }),
      );
    },
    [agentId],
  );

  const handleRevealInFinder = React.useCallback(
    async (filePath?: string) => {
      if (!onRevealFile) {
        showNotice("仅桌面端支持在 Finder 中打开");
        return;
      }
      const target = filePath ?? files[0]?.path;
      const ok = await onRevealFile(target);
      showNotice(ok ? "已在 Finder 中打开" : "当前目录暂无法在 Finder 中定位");
    },
    [files, onRevealFile, showNotice],
  );

  const handleUploadFiles = React.useCallback(
    async (selected: FileList | null) => {
      if (!selected || selected.length === 0) return;
      setUploading(true);
      setErrorMessage(null);
      try {
        let lastUploaded: string | null = null;
        let count = 0;
        for (const file of Array.from(selected)) {
          const base64 = await bytesToBase64(await file.arrayBuffer());
          const targetPath = `inputs/uploads/${Date.now()}-${safeUploadSegment(file.name)}`;
          await backend.writeFile({ agentId, path: targetPath, base64 });
          lastUploaded = targetPath;
          count += 1;
        }
        await loadFiles();
        onFilesMutated?.();
        if (lastUploaded) setSelectedFilePath(lastUploaded);
        showNotice(`已上传 ${count} 个文件`);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : "上传文件失败");
      } finally {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [agentId, backend, loadFiles, onFilesMutated, showNotice],
  );

  const handleConfirmDelete = React.useCallback(async () => {
    if (!confirmDeletePaths || confirmDeletePaths.length === 0) return;
    const targets = confirmDeletePaths;
    setConfirmDeletePaths(null);
    setDeleting(true);
    let deletedCount = 0;
    try {
      for (const path of targets) {
        try {
          await backend.deleteFile(agentId, path);
          deletedCount += 1;
        } catch {
          // continue deleting remaining items
        }
      }
      setSelectedBatch((current) => current.filter((path) => !targets.includes(path)));
      if (preview && targets.includes(preview.file.path)) setPreview(null);
      await loadFiles();
      onFilesMutated?.();
      if (deletedCount === targets.length) {
        showNotice(`已删除 ${deletedCount} 个文件`);
      } else {
        showNotice(`已删除 ${deletedCount} 个文件，${targets.length - deletedCount} 个删除失败`);
      }
    } finally {
      setDeleting(false);
    }
  }, [agentId, backend, confirmDeletePaths, loadFiles, onFilesMutated, preview, showNotice]);

  const handleConfirmRename = React.useCallback(async () => {
    if (!renameTarget) return;
    const nextBase = renameDraft.trim().replace(/[/\\]/g, "_");
    const oldBase = fileBaseName(renameTarget.path);
    if (!nextBase || nextBase === oldBase) {
      setRenameTarget(null);
      return;
    }
    const dir = fileDirectory(renameTarget.path);
    const nextPath = dir ? `${dir}/${nextBase}` : nextBase;
    setRenaming(true);
    setErrorMessage(null);
    try {
      const existing = await backend.statFile(agentId, nextPath);
      if (existing.exists) {
        showNotice("同名文件已存在，请换一个名称");
        setRenaming(false);
        return;
      }
      const res = await fetch(buildLoomFileUrl(agentId, renameTarget.path, serverId));
      if (!res.ok) throw new Error(`读取原文件失败 (${res.status})`);
      const base64 = await bytesToBase64(await res.arrayBuffer());
      await backend.writeFile({ agentId, path: nextPath, base64 });
      await backend.deleteFile(agentId, renameTarget.path);
      setRenameTarget(null);
      setSelectedFilePath(nextPath);
      await loadFiles();
      onFilesMutated?.();
      showNotice(`已重命名为「${nextBase}」`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "重命名失败");
    } finally {
      setRenaming(false);
    }
  }, [agentId, backend, loadFiles, onFilesMutated, renameDraft, renameTarget, serverId, showNotice]);

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    resizeCleanupRef.current?.();
    const handle = event.currentTarget;
    const sidebar = handle.parentElement;
    const slot = handle.closest<HTMLElement>("[data-loom-assets-slot]");
    handle.setPointerCapture?.(event.pointerId);
    const startX = event.clientX;
    const startWidth = slot?.getBoundingClientRect().width ?? width;
    let pendingWidth = startWidth;
    let frame: number | null = null;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    slot?.setAttribute("data-resizing", "true");
    document.body.style.cursor = "ew-resize";
    document.body.style.userSelect = "none";

    const paint = () => {
      frame = null;
      slot?.style.setProperty("--loom-assets-drawer-width", `${pendingWidth}px`);
      sidebar?.setAttribute("data-compact", pendingWidth <= ASSETS_DRAWER_COMPACT_THRESHOLD ? "true" : "false");
      handle.setAttribute("aria-valuenow", String(Math.round(pendingWidth)));
    };

    const move = (moveEvent: PointerEvent) => {
      pendingWidth = Math.max(
        ASSETS_DRAWER_MIN_WIDTH,
        Math.min(ASSETS_DRAWER_MAX_WIDTH, startWidth + moveEvent.clientX - startX),
      );
      if (frame == null) frame = window.requestAnimationFrame(paint);
    };

    const cleanup = () => {
      if (frame != null) window.cancelAnimationFrame(frame);
      frame = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", cancel);
      slot?.removeAttribute("data-resizing");
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null;
    };

    const stop = (stopEvent: PointerEvent) => {
      if (Number.isFinite(stopEvent.clientX)) {
        pendingWidth = Math.max(
          ASSETS_DRAWER_MIN_WIDTH,
          Math.min(ASSETS_DRAWER_MAX_WIDTH, startWidth + stopEvent.clientX - startX),
        );
      }
      if (frame != null) window.cancelAnimationFrame(frame);
      paint();
      cleanup();
      onWidthChange(Math.round(pendingWidth));
    };

    const cancel = () => {
      pendingWidth = startWidth;
      if (frame != null) window.cancelAnimationFrame(frame);
      paint();
      cleanup();
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", cancel);
  };

  const resizeWithKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === "Home"
        ? ASSETS_DRAWER_MIN_WIDTH
        : event.key === "End"
          ? ASSETS_DRAWER_MAX_WIDTH
          : event.key === "ArrowLeft"
            ? Math.max(ASSETS_DRAWER_MIN_WIDTH, width - 16)
            : event.key === "ArrowRight"
              ? Math.min(ASSETS_DRAWER_MAX_WIDTH, width + 16)
              : null;
    if (next == null) return;
    event.preventDefault();
    onWidthChange(next);
  };

  const openItemMenu = (event: React.MouseEvent<HTMLButtonElement>, file: LoomCanvasFileInfo) => {
    event.stopPropagation();
    clearPreviewTimers();
    setPreview(null);
    if (menu?.file.path === file.path) {
      setMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 152;
    const menuHeight = 148;
    const left = Math.min(Math.max(8, rect.right - menuWidth), window.innerWidth - menuWidth - 8);
    const top =
      rect.bottom + 4 + menuHeight <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - menuHeight - 4);
    setMenu({ file, left, top });
  };

  const toggleBatchItem = (filePath: string) => {
    setSelectedBatch((current) =>
      current.includes(filePath) ? current.filter((item) => item !== filePath) : [...current, filePath],
    );
  };

  const allVisibleSelected =
    visibleFiles.length > 0 && visibleFiles.every((file) => selectedBatch.includes(file.path));

  // Belt-and-suspenders: hide native collector WebContentsView whenever drawer closes or switches tabs
  React.useEffect(() => {
    if (!open || activeTab !== "collector") {
      void backend.collectorBrowserSetBounds?.({ visible: false }).catch(() => undefined);
    }
  }, [activeTab, backend, open]);

  const switchTab = React.useCallback(
    (next: "canvas" | "library" | "collector") => {
      clearPreviewTimers();
      setPreview(null);
      setMenu(null);
      setActiveTab(next);
    },
    [clearPreviewTimers],
  );

  const hasLibraryTab = Boolean(backend.listPersonalAssets);
  const hasCollectorTab = Boolean(backend.collectorBrowserNavigate);
  const effectiveTab = activeTab;

  const ariaTitle =
    effectiveTab === "library"
      ? "资料库"
      : effectiveTab === "collector"
        ? "网页采集"
        : projectName?.trim() || "画布资料";

  if (!open) return null;

  return (
    <section
      className="loom-assets-sidebar"
      data-testid="loom-project-files-drawer"
      data-compact={compact ? "true" : "false"}
      data-active-tab={effectiveTab}
      aria-label={ariaTitle}
    >
      <header className="loom-assets-topbar">
        {hasLibraryTab || hasCollectorTab ? (
          <div className="loom-assets-seg-tabs" role="tablist" aria-label="资料库面板切换">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "canvas"}
              className={effectiveTab === "canvas" ? "is-active" : undefined}
              onClick={() => switchTab("canvas")}
            >
              画布
            </button>
            {hasLibraryTab ? (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === "library"}
                className={effectiveTab === "library" ? "is-active" : undefined}
                onClick={() => switchTab("library")}
              >
                资料库
              </button>
            ) : null}
            {hasCollectorTab ? (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === "collector"}
                className={effectiveTab === "collector" ? "is-active" : undefined}
                onClick={() => switchTab("collector")}
              >
                采集
              </button>
            ) : null}
          </div>
        ) : (
          <div className="loom-assets-ref-title">{projectName?.trim() || "画布"}</div>
        )}

        <div className="loom-assets-header-actions">
          {effectiveTab === "canvas" && onRevealFile ? (
            <button
              type="button"
              className="loom-assets-icon-btn"
              title="在 Finder 中打开"
              aria-label="在 Finder 中打开"
              onClick={() => void handleRevealInFinder()}
            >
              <FolderOpen size={15} />
            </button>
          ) : null}
          {effectiveTab === "library" && backend.getBrowserCaptureStatus ? (
            <button
              type="button"
              className={`loom-assets-icon-btn loom-assets-plugin-btn${bridgeStatus?.extensionConnected ? " is-connected" : ""}`}
              title={bridgeStatus?.extensionConnected ? "浏览器采集插件已连接" : "安装浏览器采集插件"}
              aria-label="浏览器采集插件"
              onClick={() => setBridgeModalOpen(true)}
            >
              <Puzzle size={15} />
              <span className="loom-assets-dot-badge" />
            </button>
          ) : null}
          {effectiveTab === "collector" && collectorState.url ? (
            <button
              type="button"
              className="loom-assets-icon-btn"
              title="在内置浏览器中打开"
              aria-label="在内置浏览器中打开"
              onClick={() => {
                if (backend.openInBuiltInBrowser) {
                  void backend.openInBuiltInBrowser(collectorState.url);
                } else {
                  void backend.openExternalUrl(collectorState.url);
                }
              }}
            >
              <ExternalLink size={14.5} />
            </button>
          ) : null}
          <button
            type="button"
            className="loom-assets-icon-btn"
            title="收起面板"
            aria-label="收起面板"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
      </header>

      {effectiveTab === "library" ? (
        <PersonalAssetsTab
          agentId={agentId}
          backend={backend}
          onNotice={showNotice}
          bridgeModalOpen={bridgeModalOpen}
          onCloseBridgeModal={() => setBridgeModalOpen(false)}
          onBridgeStatusChange={setBridgeStatus}
          onSwitchToCollector={hasCollectorTab ? () => switchTab("collector") : undefined}
          onFilesMutated={() => {
            void loadFiles();
            onFilesMutated?.();
          }}
        />
      ) : effectiveTab === "collector" ? (
        <CollectorBrowserTab
          active={open && effectiveTab === "collector"}
          agentId={agentId}
          serverId={serverId}
          backend={backend}
          files={files}
          onNotice={showNotice}
          onFilesMutated={() => {
            void loadFiles();
            onFilesMutated?.();
          }}
          onAddFileToCanvas={handleAddToCanvas}
          onStateChange={setCollectorState}
        />
      ) : (
        <>

      <div className="loom-assets-toolbar">
        <label className="loom-assets-search-box">
          <Search size={14} />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索文件…"
            aria-label="搜索项目文件"
          />
          {query ? (
            <button
              type="button"
              className="loom-assets-search-clear"
              aria-label="清除搜索"
              onClick={() => setQuery("")}
            >
              <X size={12} />
            </button>
          ) : null}
        </label>

        <div className="loom-assets-view-toggle" role="group" aria-label="切换视图">
          <button
            type="button"
            className={viewMode === "list" ? "is-active" : undefined}
            aria-pressed={viewMode === "list"}
            title="列表视图"
            aria-label="列表视图"
            onClick={() => setViewMode("list")}
          >
            <List size={15} />
          </button>
          <button
            type="button"
            className={viewMode === "grid" ? "is-active" : undefined}
            aria-pressed={viewMode === "grid"}
            title="网格视图"
            aria-label="网格视图"
            onClick={() => setViewMode("grid")}
          >
            <LayoutGrid size={14} />
          </button>
        </div>

        <button
          type="button"
          className="loom-assets-refresh-btn"
          title={loading ? "刷新中…" : "刷新列表"}
          aria-label="刷新列表"
          disabled={loading}
          onClick={() => void loadFiles()}
        >
          <RefreshCw size={14} className={loading ? "loom-assets-spin" : undefined} />
        </button>
      </div>

      <div className="loom-assets-filters">
        <FilterDropdown
          value={kindFilter}
          ariaLabel="按类型筛选"
          active={kindFilter !== "all"}
          options={[
            { value: "all", label: "全部类型" },
            ...fileKinds.map((kind) => ({ value: kind, label: kindLabel(kind) })),
          ]}
          onChange={setKindFilter}
        />

        <FilterDropdown
          value={timeFilter}
          ariaLabel="按时间筛选"
          active={timeFilter !== "all"}
          options={[
            { value: "all", label: "全部时间" },
            { value: "today", label: "今天" },
            { value: "week", label: "近 7 天" },
            { value: "month", label: "近 30 天" },
          ]}
          onChange={(next) => setTimeFilter(next as TimeFilter)}
        />

        <span className="loom-assets-filter-count">{visibleFiles.length} 项</span>

        {files.length > 0 ? (
          <button
            type="button"
            className="loom-assets-batch-entry"
            disabled={deleting}
            onClick={() => {
              setSelecting((current) => !current);
              setSelectedBatch([]);
              setMenu(null);
              setPreview(null);
            }}
          >
            {selecting ? "完成" : "选择"}
          </button>
        ) : null}
      </div>

      {selecting ? (
        <div className="loom-assets-batch-bar">
          <button
            type="button"
            disabled={deleting || visibleFiles.length === 0}
            onClick={() =>
              setSelectedBatch(allVisibleSelected ? [] : visibleFiles.map((file) => file.path))
            }
          >
            {allVisibleSelected ? "取消全选" : "全选"}
          </button>
          <span>已选 {selectedBatch.length} 项</span>
          <button
            type="button"
            className="loom-assets-batch-delete"
            disabled={deleting || selectedBatch.length === 0}
            onClick={() => setConfirmDeletePaths(selectedBatch)}
          >
            <Trash2 size={13} />
            {deleting ? "删除中…" : "删除"}
          </button>
        </div>
      ) : null}

      <div className="loom-assets-content" data-view={viewMode}>
        {errorMessage ? <div className="loom-assets-error">{errorMessage}</div> : null}

        {visibleFiles.map((file) => {
          const kind = inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation));
          const name = formatWorkspaceFileTitle(file);
          const fileUrl = `${buildLoomFileUrl(agentId, file.path, serverId)}?v=${Math.floor(file.mtimeMs)}`;
          const refsCount = fileReferences[file.path]?.length ?? 0;
          const isSelected = selectedFilePath === file.path;
          const isChecked = selectedBatch.includes(file.path);
          const isMenuOpen = menu?.file.path === file.path;
          const busy = addingPath === file.path;
          const compactThumb = viewMode === "list";

          return (
            <article
              key={file.path}
              className={`loom-assets-item${isSelected ? " is-selected" : ""}${draggingPath === file.path ? " is-dragging" : ""}${isMenuOpen ? " is-menu-open" : ""}`}
              data-testid={`canvas-sidebar-file-${file.path}`}
              draggable={!selecting}
              onDragStart={(event) => {
                clearPreviewTimers();
                setPreview(null);
                setMenu(null);
                setDraggingPath(file.path);
                setSelectedFilePath(file.path);
                const payload = toDragPayload(agentId, file);
                event.dataTransfer.effectAllowed = "copy";
                event.dataTransfer.setData(PROJECT_FILE_DRAG_MIME, JSON.stringify(payload));
                event.dataTransfer.setData("text/plain", file.path);
              }}
              onDragEnd={() => setDraggingPath(null)}
              onMouseEnter={(event) => showFilePreview(file, event.currentTarget)}
              onMouseLeave={hideFilePreview}
              onDoubleClick={() => {
                if (selecting) return;
                if (onOpenArtifact) {
                  void onOpenArtifact({ kind: "project-file", path: file.path, mimeType: file.mimeType });
                } else {
                  void handleRevealInFinder(file.path);
                }
              }}
            >
              <button
                type="button"
                className="loom-assets-item-main"
                disabled={deleting}
                title={`${name} (${file.path})`}
                onClick={() => {
                  if (selecting) {
                    toggleBatchItem(file.path);
                  } else {
                    setSelectedFilePath(file.path);
                  }
                }}
              >
                {selecting ? (
                  <span className="loom-assets-check" data-selected={isChecked ? "true" : "false"} aria-hidden="true">
                    {isChecked ? <Check size={11} strokeWidth={1.75} /> : null}
                  </span>
                ) : null}

                <span className="loom-assets-thumb" data-kind={kind}>
                  {kind === "image" ? (
                    <img src={fileUrl} alt="" draggable={false} loading="lazy" decoding="async" />
                  ) : kind === "video" ? (
                    <video src={fileUrl} muted preload="metadata" />
                  ) : kind === "html" || kind === "presentation" ? (
                    <HtmlStaticFileThumb
                      agentId={agentId}
                      file={file}
                      fileUrl={fileUrl}
                      title={name}
                      compact={compactThumb}
                      backend={backend}
                    />
                  ) : kind === "sketch" ? (
                    <WhiteboardThumbnail agentId={agentId} serverId={serverId} file={file} backend={backend} />
                  ) : kind === "pdf" ? (
                    <PdfPageThumb fileUrl={fileUrl} title={name} compact={compactThumb} />
                  ) : !compactThumb && (kind === "text" || kind === "code" || kind === "document") ? (
                    <MiniDocumentThumb
                      title={name}
                      excerpt={file.excerpt}
                      badge={formatMiniDocBadge(file.path, file.mimeType)}
                      monospace={isMonospaceDocFile(file.path, file.mimeType)}
                    />
                  ) : (
                    <FileGlyph kind={kind} />
                  )}
                </span>

                <span className="loom-assets-item-text">
                  <span className="loom-assets-item-name">{name}</span>
                  <span className="loom-assets-item-sub">
                    {isPresentationFile(file) ? "PPT" : kindLabel(kind)}
                    {refsCount > 0 ? ` · 画布 ${refsCount} 处` : ""}
                  </span>
                </span>
              </button>

              {!selecting ? (
                <div className="loom-assets-item-actions" onPointerDown={(event) => event.stopPropagation()}>
                  <button
                    type="button"
                    className="loom-assets-action-btn"
                    title="添加到画布"
                    aria-label={`将 ${name} 添加到画布`}
                    disabled={busy}
                    onClick={(event) => {
                      event.stopPropagation();
                      handleAddToCanvas(file);
                    }}
                  >
                    <Plus size={14} />
                  </button>
                  <button
                    type="button"
                    className="loom-assets-action-btn"
                    title={refsCount > 1 ? "在画布中循环定位" : "定位到画布卡片"}
                    aria-label={`定位 ${name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      handleLocateFile(file);
                    }}
                  >
                    <Crosshair size={13.5} />
                  </button>
                  <span className="loom-assets-menu-anchor">
                    <button
                      type="button"
                      className="loom-assets-action-btn"
                      title="更多操作"
                      aria-label={`${name} 更多操作`}
                      aria-expanded={isMenuOpen}
                      onClick={(event) => openItemMenu(event, file)}
                    >
                      <Ellipsis size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </span>
                </div>
              ) : null}
            </article>
          );
        })}

        {!loading && !errorMessage && visibleFiles.length === 0 ? (
          <div className="loom-assets-empty">
            <FolderOpen size={20} className="loom-assets-empty-glyph" />
            <strong>{query || kindFilter !== "all" || timeFilter !== "all" ? "没有匹配的文件" : "暂无画布文件"}</strong>
            <div className="loom-assets-empty-actions">
              {query || kindFilter !== "all" || timeFilter !== "all" ? (
                <button
                  type="button"
                  className="loom-assets-empty-link"
                  onClick={() => {
                    setQuery("");
                    setKindFilter("all");
                    setTimeFilter("all");
                  }}
                >
                  重置筛选
                </button>
              ) : (
                <button
                  type="button"
                  className="loom-assets-empty-link"
                  onClick={() => fileInputRef.current?.click()}
                >
                  上传文件
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>

      <footer className="loom-assets-footer">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => void handleUploadFiles(event.target.files)}
        />
        <button
          type="button"
          className="loom-assets-upload-btn"
          disabled={uploading}
          title="上传文件"
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={14} />
          <span>{uploading ? "上传中…" : "上传文件"}</span>
        </button>
      </footer>
        </>
      )}

      <div
        className="loom-assets-resize-handle"
        role="separator"
        aria-label="调整资料库侧栏宽度"
        aria-orientation="vertical"
        aria-valuemin={ASSETS_DRAWER_MIN_WIDTH}
        aria-valuemax={ASSETS_DRAWER_MAX_WIDTH}
        aria-valuenow={Math.round(width)}
        tabIndex={0}
        onKeyDown={resizeWithKeyboard}
        onPointerDown={startResize}
      />

      {menu && typeof document !== "undefined"
        ? createPortal(
            <div
              className="loom-assets-item-menu"
              role="menu"
              style={{ left: menu.left, top: menu.top }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {onOpenArtifact ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = menu.file;
                    setMenu(null);
                    void onOpenArtifact({ kind: "project-file", path: target.path, mimeType: target.mimeType });
                  }}
                >
                  <ExternalLink size={13} />
                  打开预览
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = menu.file;
                  setMenu(null);
                  handleAddToCanvas(target);
                }}
              >
                <Plus size={13} />
                添加到画布
              </button>
              {backend.saveWorkspaceFileToPersonalAssets ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = menu.file;
                    setMenu(null);
                    const fileName = target.path.split("/").filter(Boolean).pop() || target.path;
                    const lower = fileName.toLowerCase();
                    const mime = (target.mimeType || "application/octet-stream").toLowerCase();
                    const inferredKind =
                      mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(lower)
                        ? "image"
                        : mime.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(lower)
                          ? "video"
                          : mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac)$/i.test(lower)
                            ? "audio"
                            : isPresentationFile(target)
                              ? "slides"
                              : /\.html?$/i.test(lower)
                                ? "webpage"
                                : /\.(md|txt|markdown)$/i.test(lower) || mime.startsWith("text/")
                                  ? "text"
                                  : "file";
                    const draftDetail: {
                      agentId: string;
                      handled: boolean;
                      draft: {
                        name: string;
                        filename: string;
                        kind: LoomPersonalAssetKind;
                        mime: string;
                        size: number;
                        sourcePath: string;
                        previewUrl: string;
                      };
                      resolve?: (saved: boolean) => void;
                      reject?: (error: Error) => void;
                    } = {
                      agentId,
                      handled: false,
                      draft: {
                        name: formatWorkspaceFileTitle(target),
                        filename: fileName,
                        kind: inferredKind,
                        mime: target.mimeType || "application/octet-stream",
                        size: target.size,
                        sourcePath: target.path,
                        previewUrl: `${buildLoomFileUrl(agentId, target.path, serverId)}?v=${Math.floor(target.mtimeMs)}`,
                      },
                    };
                    const waitConfirm = new Promise<boolean>((resolve, reject) => {
                      draftDetail.resolve = resolve;
                      draftDetail.reject = reject;
                    });
                    window.dispatchEvent(new CustomEvent("loom:open-library-save-draft", { detail: draftDetail }));
                    if (draftDetail.handled) {
                      void waitConfirm.catch((error) => showNotice(error instanceof Error ? error.message : "保存失败"));
                      return;
                    }
                    showNotice("正在保存到资料库…");
                    void backend
                      .saveWorkspaceFileToPersonalAssets?.({ agentId, path: target.path })
                      .then((saved) => {
                        showNotice("已保存到资料库");
                        if (saved?.id) {
                          window.dispatchEvent(
                            new CustomEvent("loom:open-library-inspector", {
                              detail: { assetId: saved.id, agentId },
                            }),
                          );
                        }
                      })
                      .catch((error) => showNotice(error instanceof Error ? error.message : "保存失败"));
                  }}
                >
                  <BookmarkPlus size={13} />
                  保存到资料库
                </button>
              ) : null}
              {onRevealFile ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = menu.file;
                    setMenu(null);
                    void handleRevealInFinder(target.path);
                  }}
                >
                  <FolderOpen size={13} />
                  在 Finder 中显示
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = menu.file;
                  setMenu(null);
                  setRenameTarget(target);
                  setRenameDraft(fileBaseName(target.path));
                }}
              >
                <Pencil size={13} />
                重命名
              </button>
              <div className="loom-assets-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="is-danger"
                onClick={() => {
                  const target = menu.file;
                  setMenu(null);
                  setConfirmDeletePaths([target.path]);
                }}
              >
                <Trash2 size={13} />
                删除
              </button>
            </div>,
            document.body,
          )
        : null}

      {preview && typeof document !== "undefined"
        ? createPortal(
            (() => {
              const file = preview.file;
              const kind = inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation));
              const name = formatWorkspaceFileTitle(file);
              const previewUrl = `${buildLoomFileUrl(agentId, file.path, serverId)}?v=${Math.floor(file.mtimeMs)}`;
              return (
                <aside
                  className="loom-assets-preview-card"
                  style={{ left: preview.left, top: preview.top }}
                  onMouseEnter={keepFilePreview}
                  onMouseLeave={hideFilePreview}
                  aria-label={`${name} 预览`}
                >
                  <div className="loom-assets-preview-header">
                    <strong title={file.path}>{name}</strong>
                    <div className="loom-assets-preview-header-actions">
                      <button
                        type="button"
                        title="定位到画布卡片"
                        aria-label="定位到画布卡片"
                        onClick={() => handleLocateFile(file)}
                      >
                        <Crosshair size={14} />
                      </button>
                      {onOpenArtifact ? (
                        <button
                          type="button"
                          title="打开预览"
                          aria-label="打开预览"
                          onClick={() => {
                            setPreview(null);
                            void onOpenArtifact({ kind: "project-file", path: file.path, mimeType: file.mimeType });
                          }}
                        >
                          <ExternalLink size={14} />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="loom-assets-preview-media" data-kind={kind}>
                    {kind === "image" ? (
                      <img src={previewUrl} alt="" decoding="async" />
                    ) : kind === "video" ? (
                      <video src={previewUrl} muted autoPlay loop playsInline preload="metadata" />
                    ) : kind === "html" || kind === "presentation" ? (
                      <HtmlStaticFileThumb
                        agentId={agentId}
                        file={file}
                        fileUrl={previewUrl}
                        title={name}
                        backend={backend}
                      />
                    ) : kind === "sketch" ? (
                      <WhiteboardThumbnail agentId={agentId} file={file} backend={backend} />
                    ) : kind === "pdf" ? (
                      <PdfPageThumb fileUrl={previewUrl} title={name} />
                    ) : kind === "text" || kind === "code" ? (
                      <pre>{previewText ?? "正在读取预览…"}</pre>
                    ) : (
                      <span className="loom-assets-preview-glyph">
                        <FileGlyph kind={kind} size={24} />
                      </span>
                    )}
                  </div>

                  <dl className="loom-assets-preview-meta">
                    <dt>类型</dt>
                    <dd>{isPresentationFile(file) ? "PPT" : kindLabel(kind)}</dd>
                    <dt>路径</dt>
                    <dd title={file.path}>{file.path}</dd>
                    <dt>大小</dt>
                    <dd>{formatFileSize(file.size)}</dd>
                    <dt>修改时间</dt>
                    <dd>{formatModifiedTime(file.mtimeMs)}</dd>
                  </dl>

                  <div className="loom-assets-preview-footer">
                    {onRevealFile ? (
                      <button
                        type="button"
                        className="loom-assets-preview-link"
                        onClick={() => void handleRevealInFinder(file.path)}
                      >
                        <FolderOpen size={13} />
                        在 Finder 中显示
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      className="loom-assets-preview-link"
                      onClick={() => handleAddToCanvas(file)}
                    >
                      <Plus size={13} />
                      添加到画布
                    </button>
                  </div>
                </aside>
              );
            })(),
            document.body,
          )
        : null}

      {confirmDeletePaths && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-assets-modal-backdrop" onClick={() => setConfirmDeletePaths(null)}>
              <div
                className="loom-assets-modal"
                role="alertdialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <h3>
                  {confirmDeletePaths.length === 1
                    ? `删除「${formatWorkspaceFileTitle(files.find((f) => f.path === confirmDeletePaths[0]) ?? { path: confirmDeletePaths[0]! })}」？`
                    : `删除选中的 ${confirmDeletePaths.length} 个文件？`}
                </h3>
                <p>删除后会从当前项目目录永久移除，无法撤销。</p>
                <div className="loom-assets-modal-actions">
                  <button type="button" onClick={() => setConfirmDeletePaths(null)}>
                    取消
                  </button>
                  <button type="button" className="is-danger" onClick={() => void handleConfirmDelete()}>
                    确认删除
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {renameTarget && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-assets-modal-backdrop" onClick={() => !renaming && setRenameTarget(null)}>
              <div
                className="loom-assets-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <h3>重命名文件</h3>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleConfirmRename();
                  }}
                >
                  <input
                    type="text"
                    value={renameDraft}
                    autoFocus
                    disabled={renaming}
                    onChange={(event) => setRenameDraft(event.target.value)}
                  />
                  <div className="loom-assets-modal-actions">
                    <button type="button" disabled={renaming} onClick={() => setRenameTarget(null)}>
                      取消
                    </button>
                    <button type="submit" className="is-primary" disabled={renaming || !renameDraft.trim()}>
                      {renaming ? "保存中…" : "确认"}
                    </button>
                  </div>
                </form>
              </div>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}
