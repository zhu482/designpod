import { ConfirmDialog } from "@designpod/canvas-components";
import type {
  ArtifactKind,
  ProjectFileCanvasAddOptions,
  ProjectFileDragPayload,
  ProjectFileKind,
} from "@designpod/canvas-contracts";
import {
  dispatchLoomToast,
  PROJECT_FILE_ADD_TO_CANVAS_EVENT,
  PROJECT_FILE_DRAG_MIME,
} from "@designpod/canvas-contracts";
import {
  BookmarkPlus,
  Check,
  Crosshair,
  Ellipsis,
  ExternalLink,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  List,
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
import { InspirationDrawerTab } from "./InspirationDrawerTab";
import { buildLoomFileUrl } from "./ipc-transport";
import { isZhLocale, pickLocaleText } from "./locale-utils";
import { PersonalAssetsTab } from "./PersonalAssetsTab";
import { isPresentationFilePath } from "./presentation";
import type { DedupedProjectFile } from "./project-file-dedup";
import { dedupeProjectFiles, expandDedupedDeletePaths } from "./project-file-dedup";
import type {
  LoomArtifactResource,
  LoomBrowserCaptureBridgeStatus,
  LoomCanvasBackend,
  LoomCanvasFileInfo,
  LoomCollectorBrowserState,
  LoomPersonalAssetKind,
} from "./types";
import {
  parseReasoningFileEnvelope,
  renderWhiteboardEnvelopeFallbackDataUrl,
} from "./whiteboard/codec";
import { isReasoningFilePath, REASONING_PREVIEW_VERSION } from "./whiteboard/paths";

export const ASSETS_DRAWER_MIN_WIDTH = 240;
export const ASSETS_DRAWER_MAX_WIDTH = 680;
export const ASSETS_DRAWER_DEFAULT_WIDTH = 320;
const ASSETS_DRAWER_COMPACT_THRESHOLD = 248;
const PREVIEW_OPEN_DELAY_MS = 140;
const PREVIEW_SWITCH_DELAY_MS = 30;
const PREVIEW_HIDE_DELAY_MS = 150;
const PREVIEW_VIDEO_DELAY_MS = 180;
const INITIAL_RENDER_BATCH = 28;

function areFileListsEqual(
  a: readonly LoomCanvasFileInfo[],
  b: readonly LoomCanvasFileInfo[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.path !== right.path ||
      left.mtimeMs !== right.mtimeMs ||
      left.size !== right.size ||
      left.title !== right.title ||
      left.thumbnailUrl !== right.thumbnailUrl ||
      left.isPresentation !== right.isPresentation ||
      left.excerpt !== right.excerpt ||
      left.contentHash !== right.contentHash ||
      left.dedupKey !== right.dedupKey
    ) {
      return false;
    }
  }
  return true;
}

function areReferencesEqual(a: Record<string, string[]>, b: Record<string, string[]>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    const arrA = a[key];
    const arrB = b[key];
    if (!arrB || !arrA || arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i += 1) {
      if (arrA[i] !== arrB[i]) return false;
    }
  }
  return true;
}

type ViewMode = "list" | "grid";
type TimeFilter = "all" | "today" | "week" | "month";

export interface ProjectFilesDrawerProps {
  open: boolean;
  agentId: string;
  serverId?: string | undefined;
  projectId?: string | undefined;
  projectName?: string;
  locale?: string | null;
  backend: LoomCanvasBackend;
  width: number;
  onWidthChange: (width: number) => void;
  onClose: () => void;
  onOpenArtifact?: (resource: LoomArtifactResource) => void | Promise<void>;
  onRevealFile?: (relativePath?: string) => Promise<boolean> | boolean;
  onFilesMutated?: () => void;
  onStageChatAttachments?: ((files: File[]) => Promise<void>) | undefined;
  onOpenInspiration?: () => void;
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
  if (mimeType.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(lower))
    return "image";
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

function kindLabel(kind: ProjectFileKind, locale?: string | null): string {
  const zh = isZhLocale(locale);
  switch (kind) {
    case "image":
      return zh ? "图片" : "Image";
    case "video":
      return zh ? "视频" : "Video";
    case "presentation":
      return "PPT";
    case "html":
      return zh ? "网页" : "Webpage";
    case "sketch":
      return zh ? "白板" : "Whiteboard";
    case "text":
      return zh ? "文档" : "Doc";
    case "audio":
      return zh ? "音频" : "Audio";
    case "code":
      return zh ? "代码" : "Code";
    case "pdf":
      return "PDF";
    default:
      return zh ? "文件" : "File";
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

function toDragPayload(
  agentId: string,
  file: LoomCanvasFileInfo,
  locale?: string | null,
): ProjectFileDragPayload {
  const kind = inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation));
  const artifactKind = inferArtifactKind(file.path, Boolean(file.isPresentation));
  const title = formatWorkspaceFileTitle(file, locale);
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
  locale,
}: {
  agentId: string;
  serverId?: string | undefined;
  file: LoomCanvasFileInfo;
  backend: LoomCanvasBackend;
  locale?: string | null;
}) {
  const cacheKey = `${serverId ?? "local"}:${agentId}:${file.path}@${Math.floor(file.mtimeMs)}`;
  const anchorRef = React.useRef<HTMLSpanElement | null>(null);
  const [src, setSrc] = React.useState<string | null>(
    () => whiteboardThumbCache.get(cacheKey) ?? null,
  );
  const [inView, setInView] = React.useState(
    () => whiteboardThumbCache.has(cacheKey) || typeof IntersectionObserver === "undefined",
  );

  React.useEffect(() => {
    if (inView || typeof IntersectionObserver === "undefined") return;
    const target = anchorRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "180px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [inView]);

  React.useEffect(() => {
    if (whiteboardThumbCache.has(cacheKey)) {
      setSrc(whiteboardThumbCache.get(cacheKey) ?? null);
      return;
    }
    if (!inView) return;
    let cancelled = false;
    void backend
      .readTextFile(agentId, file.path)
      .then((res) => {
        if (cancelled) return;
        const env = parseReasoningFileEnvelope(res.content, file.path, locale);
        let resolved: string | null = null;
        if (env?.previewPngPath && (env.previewVersion ?? 0) >= REASONING_PREVIEW_VERSION) {
          resolved = `${buildLoomFileUrl(agentId, env.previewPngPath, serverId)}?v=${Math.floor(file.mtimeMs)}`;
        } else if (env) {
          resolved = renderWhiteboardEnvelopeFallbackDataUrl(env, false);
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
  }, [agentId, backend, cacheKey, file.mtimeMs, file.path, inView, locale, serverId]);

  return (
    <span
      ref={anchorRef}
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {src ? (
        <img src={src} alt="" draggable={false} decoding="async" />
      ) : (
        <FileGlyph kind="sketch" />
      )}
    </span>
  );
}

function thumbRevisionKey(file: Pick<LoomCanvasFileInfo, "path" | "mtimeMs">): string {
  return `${file.path}@${Math.floor(file.mtimeMs)}`;
}

function HtmlStaticFileThumb({
  agentId,
  file,
  fileUrl,
  title,
  compact,
  backend,
  resolvedThumbnailUrl,
  priority = "low",
  deferServerRender = false,
  onNeedVisiblePrewarm,
}: {
  agentId: string;
  file: LoomCanvasFileInfo;
  fileUrl: string;
  title: string;
  compact?: boolean;
  backend: LoomCanvasBackend;
  resolvedThumbnailUrl?: string | null;
  priority?: "high" | "low";
  deferServerRender?: boolean;
  onNeedVisiblePrewarm?: (file: LoomCanvasFileInfo) => void;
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
              ...(isPpt ? { variant: "presentation" } : {}),
            })
        : undefined,
    [agentId, backend, file.mtimeMs, file.path, isPpt],
  );
  const handleNeedPrewarm = React.useMemo(
    () => (onNeedVisiblePrewarm ? () => onNeedVisiblePrewarm(file) : undefined),
    [file, onNeedVisiblePrewarm],
  );
  return (
    <StaticHtmlThumb
      cacheKey={`ws:${agentId}:${file.path}@${Math.floor(file.mtimeMs)}`}
      sourceUrl={fileUrl}
      cachedThumbnailUrl={resolvedThumbnailUrl ?? file.thumbnailUrl ?? null}
      isPresentation={isPpt}
      priority={priority}
      deferServerRender={deferServerRender}
      onNeedVisiblePrewarm={handleNeedPrewarm}
      onPersist={onPersist}
      fallback={
        compact ? (
          <FileGlyph kind={isPpt ? "presentation" : "html"} />
        ) : (
          <MiniDocumentThumb title={title} excerpt={file.excerpt} badge={isPpt ? "PPT" : "HTML"} />
        )
      }
    />
  );
}

interface ProjectFileRowProps {
  file: LoomCanvasFileInfo;
  agentId: string;
  serverId?: string | undefined;
  locale?: string | null;
  backend: LoomCanvasBackend;
  viewMode: ViewMode;
  refsCount: number;
  resolvedThumbnailUrl?: string | null;
  deferServerHtmlThumb?: boolean;
  onNeedVisiblePrewarm?: (file: LoomCanvasFileInfo) => void;
  isSelected: boolean;
  isDragging: boolean;
  isChecked: boolean;
  isMenuOpen: boolean;
  busy: boolean;
  selecting: boolean;
  deleting: boolean;
  onSelectBatch: (filePath: string) => void;
  onSelectFile: (filePath: string) => void;
  onDragStart: (event: React.DragEvent<HTMLElement>, file: LoomCanvasFileInfo) => void;
  onDragEnd: () => void;
  onMouseEnter: (file: LoomCanvasFileInfo, anchor: HTMLElement) => void;
  onMouseLeave: () => void;
  onOpenFile: (file: LoomCanvasFileInfo) => void;
  onAddToCanvas: (file: LoomCanvasFileInfo) => void;
  onLocateFile: (file: LoomCanvasFileInfo) => void;
  onOpenMenu: (event: React.MouseEvent<HTMLButtonElement>, file: LoomCanvasFileInfo) => void;
}

const ProjectFileRow = React.memo(function ProjectFileRow({
  file,
  agentId,
  serverId,
  locale,
  backend,
  viewMode,
  refsCount,
  resolvedThumbnailUrl,
  deferServerHtmlThumb = false,
  onNeedVisiblePrewarm,
  isSelected,
  isDragging,
  isChecked,
  isMenuOpen,
  busy,
  selecting,
  deleting,
  onSelectBatch,
  onSelectFile,
  onDragStart,
  onDragEnd,
  onMouseEnter,
  onMouseLeave,
  onOpenFile,
  onAddToCanvas,
  onLocateFile,
  onOpenMenu,
}: ProjectFileRowProps) {
  const zh = isZhLocale(locale);
  const kind = inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation));
  const name = formatWorkspaceFileTitle(file, locale);
  const fileUrl = `${buildLoomFileUrl(agentId, file.path, serverId)}?v=${Math.floor(file.mtimeMs)}`;
  const compactThumb = viewMode === "list";

  return (
    <article
      className={`loom-assets-item${isSelected ? " is-selected" : ""}${isDragging ? " is-dragging" : ""}${isMenuOpen ? " is-menu-open" : ""}`}
      data-testid={`canvas-sidebar-file-${file.path}`}
      draggable={!selecting}
      onDragStart={(event) => onDragStart(event, file)}
      onDragEnd={onDragEnd}
      onMouseEnter={(event) => onMouseEnter(file, event.currentTarget)}
      onMouseLeave={onMouseLeave}
      onDoubleClick={() => {
        if (!selecting) onOpenFile(file);
      }}
    >
      <button
        type="button"
        className="loom-assets-item-main"
        disabled={deleting}
        title={`${name} (${file.path})`}
        onClick={() => {
          if (selecting) {
            onSelectBatch(file.path);
          } else {
            onSelectFile(file.path);
          }
        }}
      >
        {selecting ? (
          <span
            className="loom-assets-check"
            data-selected={isChecked ? "true" : "false"}
            aria-hidden="true"
          >
            {isChecked ? <Check size={11} strokeWidth={1.75} /> : null}
          </span>
        ) : null}

        <span className="loom-assets-thumb" data-kind={kind}>
          {kind === "image" ? (
            <img src={fileUrl} alt="" draggable={false} loading="lazy" decoding="async" />
          ) : kind === "video" ? (
            compactThumb ? (
              <FileGlyph kind="video" />
            ) : (
              <video src={fileUrl} muted preload="none" />
            )
          ) : kind === "html" || kind === "presentation" ? (
            <HtmlStaticFileThumb
              agentId={agentId}
              file={file}
              fileUrl={fileUrl}
              title={name}
              compact={compactThumb}
              backend={backend}
              resolvedThumbnailUrl={resolvedThumbnailUrl}
              priority="low"
              deferServerRender={deferServerHtmlThumb}
              onNeedVisiblePrewarm={onNeedVisiblePrewarm}
            />
          ) : kind === "sketch" ? (
            <WhiteboardThumbnail
              agentId={agentId}
              serverId={serverId}
              file={file}
              backend={backend}
              locale={locale}
            />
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
            {isPresentationFile(file) ? "PPT" : kindLabel(kind, locale)}
            {refsCount > 0 ? (zh ? ` · 画布 ${refsCount} 处` : ` · ${refsCount} on canvas`) : ""}
          </span>
        </span>
      </button>

      {!selecting ? (
        <div
          className="loom-assets-item-actions"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="loom-assets-action-btn"
            title={zh ? "添加到画布" : "Add to canvas"}
            aria-label={zh ? `将 ${name} 添加到画布` : `Add ${name} to canvas`}
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              onAddToCanvas(file);
            }}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="loom-assets-action-btn"
            title={
              refsCount > 1
                ? zh
                  ? "在画布中循环定位"
                  : "Cycle through canvas cards"
                : zh
                  ? "定位到画布卡片"
                  : "Locate on canvas"
            }
            aria-label={zh ? `定位 ${name}` : `Locate ${name}`}
            onClick={(event) => {
              event.stopPropagation();
              onLocateFile(file);
            }}
          >
            <Crosshair size={13.5} />
          </button>
          <span className="loom-assets-menu-anchor">
            <button
              type="button"
              className="loom-assets-action-btn"
              title={zh ? "更多操作" : "More actions"}
              aria-label={zh ? `${name} 更多操作` : `More actions for ${name}`}
              aria-expanded={isMenuOpen}
              onClick={(event) => onOpenMenu(event, file)}
            >
              <Ellipsis size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </span>
        </div>
      ) : null}
    </article>
  );
});

interface CanvasFileHoverHandle {
  show: (file: LoomCanvasFileInfo, anchor: HTMLElement) => void;
  hide: () => void;
  clear: () => void;
  clearIfPaths: (paths: readonly string[]) => void;
  setScrolling: (active: boolean) => void;
}

const CanvasFileHoverLayer = React.memo(
  React.forwardRef<
    CanvasFileHoverHandle,
    {
      agentId: string;
      serverId?: string | undefined;
      locale?: string | null;
      backend: LoomCanvasBackend;
      resolvedThumbs?: Record<string, string>;
      onLocateFile: (file: LoomCanvasFileInfo) => void;
      onOpenArtifact?: ((resource: LoomArtifactResource) => void | Promise<void>) | undefined;
      onRevealFile?: ((relativePath?: string) => Promise<boolean> | boolean) | undefined;
      onRevealInFinder: (filePath?: string) => Promise<void>;
      onAddToCanvas: (file: LoomCanvasFileInfo) => void;
    }
  >(function CanvasFileHoverLayer(
    {
      agentId,
      serverId,
      locale,
      backend,
      resolvedThumbs,
      onLocateFile,
      onOpenArtifact,
      onRevealFile,
      onRevealInFinder,
      onAddToCanvas,
    },
    ref,
  ) {
    const zh = isZhLocale(locale);
    const t = React.useCallback(
      (zhText: string, enText: string) => pickLocaleText(locale, zhText, enText),
      [locale],
    );
    const [preview, setPreview] = React.useState<PreviewState | null>(null);
    const [previewText, setPreviewText] = React.useState<string | null>(null);
    const [videoReadyPath, setVideoReadyPath] = React.useState<string | null>(null);

    const openRef = React.useRef(false);
    openRef.current = preview !== null;
    const scrollingRef = React.useRef(false);
    const showTimerRef = React.useRef<number | null>(null);
    const hideTimerRef = React.useRef<number | null>(null);

    const clearTimers = React.useCallback(() => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    }, []);

    React.useEffect(() => () => clearTimers(), [clearTimers]);

    // Load text preview lazily only inside the isolated hover layer (0 parent re-renders)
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
          if (active) setPreviewText(t("无法读取文本预览", "Unable to load text preview"));
        });
      return () => {
        active = false;
      };
    }, [agentId, backend, preview?.file, t]);

    // Defer video decoding until mouse settles so sweeping over video files stays 60fps
    const hoveredVideoPath = React.useMemo(() => {
      const file = preview?.file;
      if (!file) return null;
      const kind = inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation));
      return kind === "video" ? file.path : null;
    }, [preview?.file]);

    React.useEffect(() => {
      if (!hoveredVideoPath) {
        setVideoReadyPath(null);
        return;
      }
      setVideoReadyPath(null);
      const timer = window.setTimeout(() => {
        setVideoReadyPath(hoveredVideoPath);
      }, PREVIEW_VIDEO_DELAY_MS);
      return () => window.clearTimeout(timer);
    }, [hoveredVideoPath]);

    const scheduleHide = React.useCallback(() => {
      clearTimers();
      hideTimerRef.current = window.setTimeout(() => {
        setPreview(null);
      }, PREVIEW_HIDE_DELAY_MS);
    }, [clearTimers]);

    React.useImperativeHandle(
      ref,
      () => ({
        show(file, anchor) {
          if (scrollingRef.current) return;
          clearTimers();
          const delay = openRef.current ? PREVIEW_SWITCH_DELAY_MS : PREVIEW_OPEN_DELAY_MS;
          showTimerRef.current = window.setTimeout(() => {
            if (scrollingRef.current || !anchor.isConnected) return;
            const rect = anchor.getBoundingClientRect();
            const sidebarRect = anchor
              .closest<HTMLElement>(".loom-assets-sidebar")
              ?.getBoundingClientRect();
            const anchorRight = sidebarRect ? sidebarRect.right : rect.right;
            const anchorLeft = sidebarRect ? sidebarRect.left : rect.left;
            const previewWidth = 316;
            const previewHeight = 400;
            const left =
              anchorRight + 12 + previewWidth <= window.innerWidth
                ? anchorRight + 12
                : Math.max(12, anchorLeft - previewWidth - 12);
            const top = Math.min(
              Math.max(12, rect.top - 24),
              Math.max(12, window.innerHeight - previewHeight - 12),
            );
            setPreview({ file, left, top });
          }, delay);
        },
        hide() {
          scheduleHide();
        },
        clear() {
          clearTimers();
          setPreview(null);
        },
        clearIfPaths(paths) {
          setPreview((cur) => (cur && paths.includes(cur.file.path) ? null : cur));
        },
        setScrolling(active) {
          scrollingRef.current = active;
          if (active) {
            clearTimers();
            setPreview(null);
          }
        },
      }),
      [clearTimers, scheduleHide],
    );

    if (!preview || typeof document === "undefined") return null;

    const file = preview.file;
    const kind = inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation));
    const name = formatWorkspaceFileTitle(file, locale);
    const previewUrl = `${buildLoomFileUrl(agentId, file.path, serverId)}?v=${Math.floor(file.mtimeMs)}`;
    const typeLabel = isPresentationFile(file) ? "PPT" : kindLabel(kind, locale);
    const sizeLabel = formatFileSize(file.size);
    const modifiedLabel = formatModifiedTime(file.mtimeMs);
    const isMediaFullBleed = kind === "image" || kind === "video";
    const folderDir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";

    return createPortal(
      <article
        className="loom-insp-hover-card"
        data-testid="loom-canvas-file-hover-card"
        style={{ left: preview.left, top: preview.top }}
        onMouseEnter={clearTimers}
        onMouseLeave={scheduleHide}
        aria-label={zh ? `${name} 预览` : `${name} preview`}
      >
        <div className="loom-insp-hover-media-wrap">
          <div
            className="loom-insp-hover-media"
            data-contain={!isMediaFullBleed ? "true" : undefined}
            data-kind={kind}
          >
            {kind === "image" ? (
              <img src={previewUrl} alt={name} decoding="async" />
            ) : kind === "video" ? (
              videoReadyPath === file.path ? (
                <video src={previewUrl} muted autoPlay loop playsInline preload="metadata" />
              ) : (
                <span className="loom-assets-preview-glyph">
                  <FileGlyph kind={kind} size={24} />
                </span>
              )
            ) : kind === "html" || kind === "presentation" ? (
              <HtmlStaticFileThumb
                agentId={agentId}
                file={file}
                fileUrl={previewUrl}
                title={name}
                backend={backend}
                resolvedThumbnailUrl={
                  resolvedThumbs?.[thumbRevisionKey(file)] ?? file.thumbnailUrl ?? null
                }
                priority="high"
                deferServerRender={false}
              />
            ) : kind === "sketch" ? (
              <WhiteboardThumbnail
                agentId={agentId}
                serverId={serverId}
                file={file}
                backend={backend}
                locale={locale}
              />
            ) : kind === "pdf" ? (
              <PdfPageThumb fileUrl={previewUrl} title={name} />
            ) : kind === "text" || kind === "code" ? (
              <pre className="loom-insp-hover-pre">
                {previewText ?? t("正在读取预览…", "Loading preview…")}
              </pre>
            ) : (
              <span className="loom-assets-preview-glyph">
                <FileGlyph kind={kind} size={24} />
              </span>
            )}
            {isMediaFullBleed ? <div className="loom-insp-hover-scrim" aria-hidden="true" /> : null}
            <div className="loom-insp-hover-cat-pill">
              <span className="loom-insp-dot is-apricot" aria-hidden="true" />
              <span>{typeLabel}</span>
            </div>
            <div className="loom-insp-hover-spec-pill">{sizeLabel}</div>
          </div>
        </div>

        <div className="loom-insp-hover-body">
          <div className="loom-insp-hover-header">
            <h3 className="loom-insp-hover-title" title={file.path}>
              {name}
            </h3>
            <div className="loom-insp-hover-pills">
              <span className="loom-insp-hover-source-pill">
                <span className="loom-insp-dot is-lavender" aria-hidden="true" />
                <span>{modifiedLabel}</span>
              </span>
              {folderDir ? (
                <span
                  className="loom-insp-hover-tag-pill loom-insp-hover-path-pill"
                  title={file.path}
                >
                  {folderDir}
                </span>
              ) : null}
            </div>
          </div>

          <div className="loom-insp-hover-footer">
            <div className="loom-insp-hover-footer-left">
              <button
                type="button"
                className="loom-insp-hover-icon-btn"
                title={t("定位到画布卡片", "Locate on canvas")}
                aria-label={t("定位到画布卡片", "Locate on canvas")}
                onClick={() => onLocateFile(file)}
              >
                <Crosshair size={14.5} />
              </button>
              {onOpenArtifact ? (
                <button
                  type="button"
                  className="loom-insp-hover-icon-btn"
                  title={t("打开预览", "Open preview")}
                  aria-label={t("打开预览", "Open preview")}
                  onClick={() => {
                    clearTimers();
                    setPreview(null);
                    void onOpenArtifact({
                      kind: "project-file",
                      path: file.path,
                      mimeType: file.mimeType,
                    });
                  }}
                >
                  <ExternalLink size={14.5} />
                </button>
              ) : null}
              {onRevealFile ? (
                <button
                  type="button"
                  className="loom-insp-hover-icon-btn"
                  title={t("在 Finder 中显示", "Reveal in Finder")}
                  aria-label={t("在 Finder 中显示", "Reveal in Finder")}
                  onClick={() => void onRevealInFinder(file.path)}
                >
                  <FolderOpen size={14.5} />
                </button>
              ) : null}
            </div>

            <button
              type="button"
              className="loom-insp-hover-primary-btn"
              onClick={() => onAddToCanvas(file)}
            >
              <Plus size={14} />
              <span>{t("放入画布", "Add to canvas")}</span>
            </button>
          </div>
        </div>
      </article>,
      document.body,
    );
  }),
);

export function ProjectFilesDrawer({
  open,
  agentId,
  serverId,
  projectId,
  projectName,
  locale,
  backend,
  width,
  onWidthChange,
  onClose,
  onOpenArtifact,
  onRevealFile,
  onFilesMutated,
  onOpenInspiration,
  onStageChatAttachments,
}: ProjectFilesDrawerProps) {
  const zh = isZhLocale(locale);
  const t = React.useCallback(
    (zhText: string, enText: string) => pickLocaleText(locale, zhText, enText),
    [locale],
  );
  const [files, setFiles] = React.useState<readonly LoomCanvasFileInfo[]>([]);
  const filesRef = React.useRef(files);
  filesRef.current = files;
  const openRef = React.useRef(open);
  openRef.current = open;
  const [hasOpened, setHasOpened] = React.useState(open);
  const [renderLimit, setRenderLimit] = React.useState(INITIAL_RENDER_BATCH);
  const [loading, setLoading] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [addingPath, setAddingPath] = React.useState<string | null>(null);

  const [activeTab, setActiveTab] = React.useState<
    "canvas" | "library" | "inspiration" | "collector"
  >("canvas");
  const [bridgeStatus, setBridgeStatus] = React.useState<LoomBrowserCaptureBridgeStatus | null>(
    null,
  );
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

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const hoverLayerRef = React.useRef<CanvasFileHoverHandle>(null);
  const [focusSearchNonce, setFocusSearchNonce] = React.useState(0);
  const pendingFocusSearchRef = React.useRef(false);

  React.useEffect(() => {
    const onToggleAssets = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean; focusSearch?: boolean } | undefined>)
        .detail;
      if (!detail?.focusSearch) return;
      pendingFocusSearchRef.current = true;
      setActiveTab("canvas");
      setFocusSearchNonce((n) => n + 1);
    };
    window.addEventListener("loom:toggle-project-assets", onToggleAssets);
    return () => window.removeEventListener("loom:toggle-project-assets", onToggleAssets);
  }, []);

  React.useEffect(() => {
    if (!open || activeTab !== "canvas" || !pendingFocusSearchRef.current) return;
    pendingFocusSearchRef.current = false;
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
      searchInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, activeTab, focusSearchNonce]);
  const scrollIdleTimerRef = React.useRef<number | null>(null);
  const resizeCleanupRef = React.useRef<(() => void) | null>(null);

  const compact = width <= ASSETS_DRAWER_COMPACT_THRESHOLD;

  const showNotice = React.useCallback((message: string | null) => {
    if (!message) return;
    const isError =
      /失败|错误|异常|未能|超时|无法|failed|error|unable|could not|timeout|cannot/i.test(message);
    dispatchLoomToast({ tone: isError ? "error" : "success", message });
  }, []);

  const clearFilePreview = React.useCallback(() => {
    hoverLayerRef.current?.clear();
  }, []);

  React.useEffect(() => {
    return () => {
      if (scrollIdleTimerRef.current != null) window.clearTimeout(scrollIdleTimerRef.current);
      resizeCleanupRef.current?.();
    };
  }, []);

  const loadFiles = React.useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) {
        setLoading(true);
        setErrorMessage(null);
      }
      try {
        const list = await backend.listFiles(agentId);
        const visible = list
          .filter((item) => isVisibleProjectFile(item.path))
          .sort(compareProjectFiles);
        if (!areFileListsEqual(filesRef.current, visible)) {
          setFiles(visible);
        }
        if (silent) {
          setErrorMessage(null);
        }
      } catch (error) {
        if (!silent || filesRef.current.length === 0) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : t("读取项目资料失败", "Failed to load project files"),
          );
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [agentId, backend, t],
  );

  React.useEffect(() => {
    if (!open) {
      clearFilePreview();
      setMenu(null);
      return;
    }
    setHasOpened(true);
    if (filesRef.current.length === 0) {
      void loadFiles();
      return;
    }
    const timer = window.setTimeout(() => {
      void loadFiles({ silent: true });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, loadFiles, clearFilePreview]);

  // Reset selection state & thumbnail prewarm coordinator when switching agent
  const [resolvedThumbs, setResolvedThumbs] = React.useState<Record<string, string>>({});
  const prewarmPathKeyRef = React.useRef<Map<string, string>>(new Map());
  const pendingPrewarmPathsRef = React.useRef<Set<string>>(new Set());
  const queuedPrewarmPathsRef = React.useRef<Set<string>>(new Set());
  const prewarmFlushTimerRef = React.useRef<number | null>(null);
  const prewarmPollTimerRef = React.useRef<number | null>(null);
  const prewarmPollCountRef = React.useRef(0);
  const prewarmGenerationRef = React.useRef(0);

  const clearPrewarmCoordinator = React.useCallback(() => {
    prewarmGenerationRef.current += 1;
    if (prewarmFlushTimerRef.current !== null) {
      window.clearTimeout(prewarmFlushTimerRef.current);
      prewarmFlushTimerRef.current = null;
    }
    if (prewarmPollTimerRef.current !== null) {
      window.clearTimeout(prewarmPollTimerRef.current);
      prewarmPollTimerRef.current = null;
    }
    pendingPrewarmPathsRef.current.clear();
    queuedPrewarmPathsRef.current.clear();
    prewarmPathKeyRef.current.clear();
    prewarmPollCountRef.current = 0;
  }, []);

  React.useEffect(() => clearPrewarmCoordinator, [clearPrewarmCoordinator]);

  React.useEffect(() => {
    setFiles([]);
    setResolvedThumbs({});
    clearPrewarmCoordinator();
    setRenderLimit(INITIAL_RENDER_BATCH);
    setHasOpened(openRef.current);
    setSelectedBatch([]);
    setSelecting(false);
    setConfirmDeletePaths(null);
    setRenameTarget(null);
    setMenu(null);
    clearFilePreview();
  }, [agentId, clearFilePreview, clearPrewarmCoordinator]);

  React.useEffect(() => {
    if (open && activeTab === "canvas") return;
    if (prewarmFlushTimerRef.current !== null) {
      window.clearTimeout(prewarmFlushTimerRef.current);
      prewarmFlushTimerRef.current = null;
    }
    if (prewarmPollTimerRef.current !== null) {
      window.clearTimeout(prewarmPollTimerRef.current);
      prewarmPollTimerRef.current = null;
    }
  }, [activeTab, open]);

  const applyPrewarmReady = React.useCallback((ready: Record<string, string>) => {
    const entries = Object.entries(ready);
    if (entries.length === 0) return;
    setResolvedThumbs((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [relPath, thumbUrl] of entries) {
        const revKey = prewarmPathKeyRef.current.get(relPath);
        if (revKey && next[revKey] !== thumbUrl) {
          next[revKey] = thumbUrl;
          changed = true;
        }
        queuedPrewarmPathsRef.current.delete(relPath);
      }
      return changed ? next : prev;
    });
  }, []);

  const schedulePrewarmPoll = React.useCallback(() => {
    if (!backend.prewarmWorkspaceThumbnails || !open || activeTab !== "canvas") return;
    if (queuedPrewarmPathsRef.current.size === 0) return;
    if (prewarmPollCountRef.current >= 20) return;
    if (prewarmPollTimerRef.current !== null) return;
    const gen = prewarmGenerationRef.current;
    prewarmPollTimerRef.current = window.setTimeout(() => {
      prewarmPollTimerRef.current = null;
      if (gen !== prewarmGenerationRef.current || !open || activeTab !== "canvas") return;
      const batch = Array.from(queuedPrewarmPathsRef.current).slice(0, 16);
      if (batch.length === 0 || !backend.prewarmWorkspaceThumbnails) return;
      prewarmPollCountRef.current += 1;
      void backend
        .prewarmWorkspaceThumbnails({ agentId, paths: batch, checkOnly: true })
        .then((res) => {
          if (!res || gen !== prewarmGenerationRef.current) return;
          applyPrewarmReady(res.ready);
          for (const donePath of batch) {
            if (!res.queued.includes(donePath)) {
              queuedPrewarmPathsRef.current.delete(donePath);
            }
          }
          if (queuedPrewarmPathsRef.current.size > 0) {
            schedulePrewarmPoll();
          }
        })
        .catch(() => undefined);
    }, 1200);
  }, [activeTab, agentId, applyPrewarmReady, backend, open]);

  const flushPrewarmBatch = React.useCallback(() => {
    if (!backend.prewarmWorkspaceThumbnails || !open || activeTab !== "canvas") return;
    const batch = Array.from(pendingPrewarmPathsRef.current).slice(0, 16);
    if (batch.length === 0) return;
    for (const relPath of batch) {
      pendingPrewarmPathsRef.current.delete(relPath);
    }
    const gen = prewarmGenerationRef.current;
    void backend
      .prewarmWorkspaceThumbnails({ agentId, paths: batch })
      .then((res) => {
        if (!res || gen !== prewarmGenerationRef.current) return;
        applyPrewarmReady(res.ready);
        for (const relPath of res.queued) {
          queuedPrewarmPathsRef.current.add(relPath);
        }
        if (pendingPrewarmPathsRef.current.size > 0 && prewarmFlushTimerRef.current === null) {
          prewarmFlushTimerRef.current = window.setTimeout(() => {
            prewarmFlushTimerRef.current = null;
            flushPrewarmBatch();
          }, 80);
        }
        if (queuedPrewarmPathsRef.current.size > 0) {
          prewarmPollCountRef.current = 0;
          schedulePrewarmPoll();
        }
      })
      .catch(() => undefined);
  }, [activeTab, agentId, applyPrewarmReady, backend, open, schedulePrewarmPoll]);

  const requestVisiblePrewarm = React.useCallback(
    (file: LoomCanvasFileInfo) => {
      if (!backend.prewarmWorkspaceThumbnails || !open || activeTab !== "canvas") return;
      const revKey = thumbRevisionKey(file);
      prewarmPathKeyRef.current.set(file.path, revKey);
      if (queuedPrewarmPathsRef.current.has(file.path)) return;
      pendingPrewarmPathsRef.current.add(file.path);
      if (prewarmFlushTimerRef.current === null) {
        prewarmFlushTimerRef.current = window.setTimeout(() => {
          prewarmFlushTimerRef.current = null;
          flushPrewarmBatch();
        }, 80);
      }
    },
    [activeTab, backend.prewarmWorkspaceThumbnails, flushPrewarmBatch, open],
  );

  const dedupedEntries = React.useMemo(
    () =>
      dedupeProjectFiles(files, fileReferences).sort((a, b) => compareProjectFiles(a.file, b.file)),
    [fileReferences, files],
  );

  const dedupedFiles = React.useMemo(
    () => dedupedEntries.map((entry) => entry.file),
    [dedupedEntries],
  );

  const dedupedByPath = React.useMemo(() => {
    const map = new Map<string, DedupedProjectFile>();
    for (const entry of dedupedEntries) {
      map.set(entry.file.path, entry);
    }
    return map;
  }, [dedupedEntries]);

  React.useEffect(() => {
    setSelectedBatch((current) => current.filter((path) => dedupedByPath.has(path)));
  }, [dedupedByPath]);

  // Sync canvas file reference counts
  React.useEffect(() => {
    setFileReferences({});
    const receive = (event: Event) => {
      const detail = (
        event as CustomEvent<{ projectId?: string; references?: Record<string, string[]> }>
      ).detail;
      if (detail?.projectId === agentId && detail.references) {
        const nextRefs = detail.references;
        setFileReferences((prev) => (areReferencesEqual(prev, nextRefs) ? prev : nextRefs));
      }
    };
    window.addEventListener("loom:project-file-references", receive);
    window.dispatchEvent(
      new CustomEvent("loom:request-project-file-references", { detail: { projectId: agentId } }),
    );
    return () => window.removeEventListener("loom:project-file-references", receive);
  }, [agentId]);

  React.useEffect(() => {
    if (!open) return;
    const requestRefs = () =>
      window.dispatchEvent(
        new CustomEvent("loom:request-project-file-references", { detail: { projectId: agentId } }),
      );
    const timer = window.setTimeout(requestRefs, 280);
    return () => window.clearTimeout(timer);
  }, [agentId, open, files.length]);

  // Listen for locate result feedback from canvas
  React.useEffect(() => {
    const onLocationResult = (event: Event) => {
      const detail = (event as CustomEvent<{ fileName?: string; found?: boolean }>).detail;
      if (!detail?.fileName) return;
      showNotice(
        detail.found
          ? t("已定位到画布卡片", "Located card on canvas")
          : t(
              "暂未添加到当前画布，可拖拽或点击 + 添加",
              "Not yet on canvas. Drag or click + to add.",
            ),
      );
    };
    window.addEventListener("loom:project-file-location-result", onLocationResult);
    return () => window.removeEventListener("loom:project-file-location-result", onLocationResult);
  }, [showNotice, t]);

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

  const fileKinds = React.useMemo(() => {
    const kinds = new Set<ProjectFileKind>();
    for (const entry of dedupedEntries) {
      const file = entry.file;
      kinds.add(inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation)));
    }
    return [...kinds];
  }, [dedupedEntries]);

  const visibleEntries = React.useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return dedupedEntries
      .filter(
        ({ file }) =>
          kindFilter === "all" ||
          inferProjectFileKind(file.path, file.mimeType, Boolean(file.isPresentation)) ===
            kindFilter,
      )
      .filter(({ file }) => matchesTime(file.mtimeMs, timeFilter))
      .filter(({ file, duplicatePaths }) => {
        if (!needle) return true;
        const displayName = formatWorkspaceFileTitle(file, locale);
        return `${displayName} ${duplicatePaths.join(" ")}`.toLocaleLowerCase().includes(needle);
      });
  }, [dedupedEntries, kindFilter, locale, query, timeFilter]);

  const visibleFiles = React.useMemo(
    () => visibleEntries.map((entry) => entry.file),
    [visibleEntries],
  );

  React.useEffect(() => {
    if (!open) return;
    if (visibleFiles.length <= renderLimit) return;
    const frame = window.requestAnimationFrame(() => {
      React.startTransition(() => {
        setRenderLimit(visibleFiles.length);
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, renderLimit, visibleFiles.length]);

  const showFilePreview = React.useCallback(
    (file: LoomCanvasFileInfo, anchor: HTMLElement) => {
      if (selecting || menu) return;
      hoverLayerRef.current?.show(file, anchor);
    },
    [menu, selecting],
  );

  const handleContentScroll = React.useCallback(() => {
    hoverLayerRef.current?.setScrolling(true);
    if (scrollIdleTimerRef.current != null) window.clearTimeout(scrollIdleTimerRef.current);
    scrollIdleTimerRef.current = window.setTimeout(() => {
      hoverLayerRef.current?.setScrolling(false);
      scrollIdleTimerRef.current = null;
    }, 140);
  }, []);

  const hideFilePreview = React.useCallback(() => {
    hoverLayerRef.current?.hide();
  }, []);

  const handleAddToCanvas = React.useCallback(
    (file: LoomCanvasFileInfo) => {
      setAddingPath(file.path);
      const payload = toDragPayload(agentId, file, locale);
      const detail: ProjectFileDragPayload &
        ProjectFileCanvasAddOptions & {
          onComplete: (success: boolean) => void;
        } = {
        ...payload,
        onComplete: (success) => {
          setAddingPath((current) => (current === file.path ? null : current));
          if (success) {
            const title = formatWorkspaceFileTitle(file, locale);
            showNotice(zh ? `已将「${title}」添加到画布` : `Added "${title}" to canvas`);
          }
        },
      };
      window.dispatchEvent(new CustomEvent(PROJECT_FILE_ADD_TO_CANVAS_EVENT, { detail }));
    },
    [agentId, locale, showNotice, zh],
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
        showNotice(
          t(
            "仅桌面端支持在 Finder 中打开",
            "Reveal in Finder is only supported in the desktop app",
          ),
        );
        return;
      }
      const target = filePath ?? files[0]?.path;
      const ok = await onRevealFile(target);
      showNotice(
        ok
          ? t("已在 Finder 中打开", "Revealed in Finder")
          : t("当前目录暂无法在 Finder 中定位", "Cannot locate folder in Finder"),
      );
    },
    [files, onRevealFile, showNotice, t],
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
        showNotice(
          zh ? `已上传 ${count} 个文件` : `Uploaded ${count} file${count === 1 ? "" : "s"}`,
        );
      } catch (error) {
        setErrorMessage(
          error instanceof Error ? error.message : t("上传文件失败", "Failed to upload files"),
        );
      } finally {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [agentId, backend, loadFiles, onFilesMutated, showNotice, t, zh],
  );

  const handleConfirmDelete = React.useCallback(async () => {
    if (!confirmDeletePaths || confirmDeletePaths.length === 0) return;
    const primaryTargets = confirmDeletePaths;
    const expandedTargets = expandDedupedDeletePaths(primaryTargets, dedupedEntries);
    setConfirmDeletePaths(null);
    setDeleting(true);
    let deletedCount = 0;
    try {
      for (const path of expandedTargets) {
        try {
          await backend.deleteFile(agentId, path);
          deletedCount += 1;
        } catch {
          // continue deleting remaining items
        }
      }
      setSelectedBatch((current) => current.filter((path) => !primaryTargets.includes(path)));
      hoverLayerRef.current?.clearIfPaths(expandedTargets);
      await loadFiles();
      onFilesMutated?.();
      if (deletedCount === expandedTargets.length) {
        const extraCopies = expandedTargets.length - primaryTargets.length;
        showNotice(
          extraCopies > 0
            ? zh
              ? `已删除 ${primaryTargets.length} 项（含 ${extraCopies} 个重复副本）`
              : `Deleted ${primaryTargets.length} items (incl. ${extraCopies} duplicates)`
            : zh
              ? `已删除 ${primaryTargets.length} 个文件`
              : `Deleted ${primaryTargets.length} file${primaryTargets.length === 1 ? "" : "s"}`,
        );
      } else {
        const failedCount = expandedTargets.length - deletedCount;
        showNotice(
          zh
            ? `已删除 ${deletedCount} 个文件，${failedCount} 个删除失败`
            : `Deleted ${deletedCount} files, ${failedCount} failed`,
        );
      }
    } finally {
      setDeleting(false);
    }
  }, [
    agentId,
    backend,
    confirmDeletePaths,
    dedupedEntries,
    loadFiles,
    onFilesMutated,
    showNotice,
    zh,
  ]);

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
        showNotice(t("同名文件已存在，请换一个名称", "A file with this name already exists"));
        setRenaming(false);
        return;
      }
      const res = await fetch(buildLoomFileUrl(agentId, renameTarget.path, serverId));
      if (!res.ok) {
        throw new Error(
          zh ? `读取原文件失败 (${res.status})` : `Failed to read original file (${res.status})`,
        );
      }
      const base64 = await bytesToBase64(await res.arrayBuffer());
      await backend.writeFile({ agentId, path: nextPath, base64 });
      await backend.deleteFile(agentId, renameTarget.path);
      setRenameTarget(null);
      setSelectedFilePath(nextPath);
      await loadFiles();
      onFilesMutated?.();
      showNotice(zh ? `已重命名为「${nextBase}」` : `Renamed to "${nextBase}"`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("重命名失败", "Rename failed"));
    } finally {
      setRenaming(false);
    }
  }, [
    agentId,
    backend,
    loadFiles,
    onFilesMutated,
    renameDraft,
    renameTarget,
    serverId,
    showNotice,
    t,
    zh,
  ]);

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
      sidebar?.setAttribute(
        "data-compact",
        pendingWidth <= ASSETS_DRAWER_COMPACT_THRESHOLD ? "true" : "false",
      );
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

  const openItemMenu = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>, file: LoomCanvasFileInfo) => {
      event.stopPropagation();
      clearFilePreview();
      if (menu?.file.path === file.path) {
        setMenu(null);
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const menuWidth = 152;
      const menuHeight = 148;
      const left = Math.min(Math.max(8, rect.right - menuWidth), window.innerWidth - menuWidth - 8);
      const top =
        rect.bottom + 4 + menuHeight <= window.innerHeight
          ? rect.bottom + 4
          : Math.max(8, rect.top - menuHeight - 4);
      setMenu({ file, left, top });
    },
    [clearFilePreview, menu?.file.path],
  );

  const toggleBatchItem = React.useCallback((filePath: string) => {
    setSelectedBatch((current) =>
      current.includes(filePath)
        ? current.filter((item) => item !== filePath)
        : [...current, filePath],
    );
  }, []);

  const handleRowDragStart = React.useCallback(
    (event: React.DragEvent<HTMLElement>, file: LoomCanvasFileInfo) => {
      clearFilePreview();
      setMenu(null);
      setDraggingPath(file.path);
      setSelectedFilePath(file.path);
      const payload = toDragPayload(agentId, file, locale);
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData(PROJECT_FILE_DRAG_MIME, JSON.stringify(payload));
      event.dataTransfer.setData("text/plain", file.path);
    },
    [agentId, clearFilePreview, locale],
  );

  const handleRowDragEnd = React.useCallback(() => setDraggingPath(null), []);

  const handleRowOpenFile = React.useCallback(
    (file: LoomCanvasFileInfo) => {
      if (onOpenArtifact) {
        void onOpenArtifact({
          kind: "project-file",
          path: file.path,
          mimeType: file.mimeType,
        });
      } else {
        void handleRevealInFinder(file.path);
      }
    },
    [handleRevealInFinder, onOpenArtifact],
  );

  const selectedBatchSet = React.useMemo(() => new Set(selectedBatch), [selectedBatch]);

  const allVisibleSelected =
    visibleFiles.length > 0 && visibleFiles.every((file) => selectedBatch.includes(file.path));

  // Belt-and-suspenders: hide native collector WebContentsView whenever drawer closes or switches tabs
  React.useEffect(() => {
    if (!open || activeTab !== "collector") {
      void backend.collectorBrowserSetBounds?.({ visible: false }).catch(() => undefined);
    }
  }, [activeTab, backend, open]);

  const switchTab = React.useCallback(
    (next: "canvas" | "library" | "inspiration" | "collector") => {
      clearFilePreview();
      setMenu(null);
      setActiveTab(next);
    },
    [clearFilePreview],
  );

  const hasLibraryTab = Boolean(backend.listPersonalAssets);
  const hasInspirationTab = Boolean(
    backend.searchWebInspiration ||
      backend.searchInspirationGallery ||
      backend.searchDatavizInspiration ||
      backend.searchSlidesInspiration ||
      backend.searchDesignSystems ||
      backend.listDesignSystems,
  );
  const hasCollectorTab = Boolean(backend.collectorBrowserNavigate);
  const effectiveTab = activeTab;

  const ariaTitle =
    effectiveTab === "library"
      ? t("资料库", "Library")
      : effectiveTab === "inspiration"
        ? t("灵感库", "Inspiration")
        : effectiveTab === "collector"
          ? t("网页采集", "Web Collector")
          : projectName?.trim() || t("画布资料", "Canvas Files");

  if (!hasOpened && !open) return null;

  return (
    <section
      className="loom-assets-sidebar"
      data-testid="loom-project-files-drawer"
      data-compact={compact ? "true" : "false"}
      data-active-tab={effectiveTab}
      aria-label={ariaTitle}
    >
      <header className="loom-assets-topbar">
        {hasLibraryTab || hasInspirationTab || hasCollectorTab ? (
          <div
            className="loom-assets-seg-tabs"
            role="tablist"
            aria-label={t("资料库面板切换", "Assets panel tabs")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "canvas"}
              className={effectiveTab === "canvas" ? "is-active" : undefined}
              onClick={() => switchTab("canvas")}
            >
              {t("画布", "Canvas")}
            </button>
            {hasLibraryTab ? (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === "library"}
                className={effectiveTab === "library" ? "is-active" : undefined}
                onClick={() => switchTab("library")}
              >
                {t("资料库", "Library")}
              </button>
            ) : null}
            {hasInspirationTab ? (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === "inspiration"}
                className={effectiveTab === "inspiration" ? "is-active" : undefined}
                onClick={() => switchTab("inspiration")}
              >
                {t("灵感", "Inspire")}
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
                {t("采集", "Collect")}
              </button>
            ) : null}
          </div>
        ) : (
          <div className="loom-assets-ref-title">{projectName?.trim() || t("画布", "Canvas")}</div>
        )}

        <div className="loom-assets-header-actions">
          {effectiveTab === "canvas" && onRevealFile ? (
            <button
              type="button"
              className="loom-assets-icon-btn"
              title={t("在 Finder 中打开", "Reveal in Finder")}
              aria-label={t("在 Finder 中打开", "Reveal in Finder")}
              onClick={() => void handleRevealInFinder()}
            >
              <FolderOpen size={15} />
            </button>
          ) : null}
          {effectiveTab === "library" && backend.getBrowserCaptureStatus ? (
            <button
              type="button"
              className={`loom-assets-icon-btn loom-assets-plugin-btn${bridgeStatus?.extensionConnected ? " is-connected" : ""}`}
              title={
                bridgeStatus?.extensionConnected
                  ? t("浏览器采集插件已连接", "Browser clipper connected")
                  : t("安装浏览器采集插件", "Install browser clipper extension")
              }
              aria-label={t("浏览器采集插件", "Browser clipper extension")}
              onClick={() => setBridgeModalOpen(true)}
            >
              <Puzzle size={15} />
              <span className="loom-assets-dot-badge" />
            </button>
          ) : null}
          {effectiveTab === "inspiration" && onOpenInspiration ? (
            <button
              type="button"
              className="loom-assets-icon-btn"
              title={t("打开完整灵感库", "Open full Inspiration Hub")}
              aria-label={t("打开完整灵感库", "Open full Inspiration Hub")}
              onClick={onOpenInspiration}
            >
              <ExternalLink size={14.5} />
            </button>
          ) : null}
          {effectiveTab === "collector" && collectorState.url ? (
            <button
              type="button"
              className="loom-assets-icon-btn"
              title={t("在内置浏览器中打开", "Open in built-in browser")}
              aria-label={t("在内置浏览器中打开", "Open in built-in browser")}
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
            title={t("收起面板", "Collapse panel")}
            aria-label={t("收起面板", "Collapse panel")}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
      </header>

      {effectiveTab === "library" ? (
        <PersonalAssetsTab
          active={open}
          agentId={agentId}
          locale={locale}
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
      ) : effectiveTab === "inspiration" ? (
        <InspirationDrawerTab
          onStageChatAttachments={onStageChatAttachments}
          active={open && effectiveTab === "inspiration"}
          agentId={agentId}
          projectId={projectId}
          locale={locale}
          backend={backend}
          onNotice={showNotice}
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
          locale={locale}
          backend={backend}
          files={dedupedFiles}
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
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    onClose();
                  }
                }}
                placeholder={t("搜索文件…", "Search files…")}
                aria-label={t("搜索项目文件", "Search project files")}
              />
              {query ? (
                <button
                  type="button"
                  className="loom-assets-search-clear"
                  aria-label={t("清除搜索", "Clear search")}
                  onClick={() => setQuery("")}
                >
                  <X size={12} />
                </button>
              ) : null}
            </label>

            <div
              className="loom-assets-view-toggle"
              role="group"
              aria-label={t("切换视图", "Switch view")}
            >
              <button
                type="button"
                className={viewMode === "list" ? "is-active" : undefined}
                aria-pressed={viewMode === "list"}
                title={t("列表视图", "List view")}
                aria-label={t("列表视图", "List view")}
                onClick={() => setViewMode("list")}
              >
                <List size={15} />
              </button>
              <button
                type="button"
                className={viewMode === "grid" ? "is-active" : undefined}
                aria-pressed={viewMode === "grid"}
                title={t("网格视图", "Grid view")}
                aria-label={t("网格视图", "Grid view")}
                onClick={() => setViewMode("grid")}
              >
                <LayoutGrid size={14} />
              </button>
            </div>

            <button
              type="button"
              className="loom-assets-refresh-btn"
              title={loading ? t("刷新中…", "Refreshing…") : t("刷新列表", "Refresh list")}
              aria-label={t("刷新列表", "Refresh list")}
              disabled={loading}
              onClick={() => void loadFiles()}
            >
              <RefreshCw size={14} className={loading ? "loom-assets-spin" : undefined} />
            </button>
          </div>

          <div className="loom-assets-filters">
            <FilterDropdown
              value={kindFilter}
              ariaLabel={t("按类型筛选", "Filter by type")}
              active={kindFilter !== "all"}
              options={[
                { value: "all", label: t("全部类型", "All types") },
                ...fileKinds.map((kind) => ({ value: kind, label: kindLabel(kind, locale) })),
              ]}
              onChange={setKindFilter}
            />

            <FilterDropdown
              value={timeFilter}
              ariaLabel={t("按时间筛选", "Filter by time")}
              active={timeFilter !== "all"}
              options={[
                { value: "all", label: t("全部时间", "All time") },
                { value: "today", label: t("今天", "Today") },
                { value: "week", label: t("近 7 天", "Last 7 days") },
                { value: "month", label: t("近 30 天", "Last 30 days") },
              ]}
              onChange={(next) => setTimeFilter(next as TimeFilter)}
            />

            <span className="loom-assets-filter-count">
              {zh ? `${visibleFiles.length} 项` : `${visibleFiles.length} items`}
            </span>

            {files.length > 0 ? (
              <button
                type="button"
                className="loom-assets-batch-entry"
                disabled={deleting}
                onClick={() => {
                  setSelecting((current) => !current);
                  setSelectedBatch([]);
                  setMenu(null);
                  clearFilePreview();
                }}
              >
                {selecting ? t("完成", "Done") : t("选择", "Select")}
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
                {allVisibleSelected ? t("取消全选", "Deselect all") : t("全选", "Select all")}
              </button>
              <span>
                {zh ? `已选 ${selectedBatch.length} 项` : `${selectedBatch.length} selected`}
              </span>
              <button
                type="button"
                className="loom-assets-batch-delete"
                disabled={deleting || selectedBatch.length === 0}
                onClick={() => setConfirmDeletePaths(selectedBatch)}
              >
                <Trash2 size={13} />
                {deleting ? t("删除中…", "Deleting…") : t("删除", "Delete")}
              </button>
            </div>
          ) : null}

          <div className="loom-assets-content" data-view={viewMode} onScroll={handleContentScroll}>
            {errorMessage ? <div className="loom-assets-error">{errorMessage}</div> : null}

            {visibleEntries.slice(0, renderLimit).map((entry) => {
              const file = entry.file;
              const revKey = thumbRevisionKey(file);
              const resolvedThumbUrl = resolvedThumbs[revKey] ?? file.thumbnailUrl ?? null;
              return (
                <ProjectFileRow
                  key={file.path}
                  file={file}
                  agentId={agentId}
                  serverId={serverId}
                  locale={locale}
                  backend={backend}
                  viewMode={viewMode}
                  refsCount={entry.totalRefsCount}
                  resolvedThumbnailUrl={resolvedThumbUrl}
                  deferServerHtmlThumb={Boolean(backend.prewarmWorkspaceThumbnails)}
                  onNeedVisiblePrewarm={
                    backend.prewarmWorkspaceThumbnails ? requestVisiblePrewarm : undefined
                  }
                  isSelected={selectedFilePath === file.path}
                  isDragging={draggingPath === file.path}
                  isChecked={selectedBatchSet.has(file.path)}
                  isMenuOpen={menu?.file.path === file.path}
                  busy={addingPath === file.path}
                  selecting={selecting}
                  deleting={deleting}
                  onSelectBatch={toggleBatchItem}
                  onSelectFile={setSelectedFilePath}
                  onDragStart={handleRowDragStart}
                  onDragEnd={handleRowDragEnd}
                  onMouseEnter={showFilePreview}
                  onMouseLeave={hideFilePreview}
                  onOpenFile={handleRowOpenFile}
                  onAddToCanvas={handleAddToCanvas}
                  onLocateFile={handleLocateFile}
                  onOpenMenu={openItemMenu}
                />
              );
            })}

            {!loading && !errorMessage && visibleFiles.length === 0 ? (
              <div className="loom-assets-empty">
                <FolderOpen size={20} className="loom-assets-empty-glyph" />
                <strong>
                  {query || kindFilter !== "all" || timeFilter !== "all"
                    ? t("没有匹配的文件", "No matching files")
                    : t("暂无画布文件", "No canvas files yet")}
                </strong>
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
                      {t("重置筛选", "Reset filters")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="loom-assets-empty-link"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {t("上传文件", "Upload files")}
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
              title={t("上传文件", "Upload files")}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              <span>{uploading ? t("上传中…", "Uploading…") : t("上传文件", "Upload")}</span>
            </button>
          </footer>
        </>
      )}

      <div
        className="loom-assets-resize-handle"
        role="separator"
        aria-label={t("调整资料库侧栏宽度", "Resize assets sidebar")}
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
                    void onOpenArtifact({
                      kind: "project-file",
                      path: target.path,
                      mimeType: target.mimeType,
                    });
                  }}
                >
                  <ExternalLink size={13} />
                  {t("打开预览", "Open preview")}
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
                {t("添加到画布", "Add to canvas")}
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
                        name: formatWorkspaceFileTitle(target, locale),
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
                    window.dispatchEvent(
                      new CustomEvent("loom:open-library-save-draft", { detail: draftDetail }),
                    );
                    if (draftDetail.handled) {
                      void waitConfirm.catch((error) =>
                        showNotice(
                          error instanceof Error ? error.message : t("保存失败", "Save failed"),
                        ),
                      );
                      return;
                    }
                    showNotice(t("正在保存到资料库…", "Saving to library…"));
                    void backend
                      .saveWorkspaceFileToPersonalAssets?.({ agentId, path: target.path })
                      .then((saved) => {
                        showNotice(t("已保存到资料库", "Saved to library"));
                        if (saved?.id) {
                          window.dispatchEvent(
                            new CustomEvent("loom:open-library-inspector", {
                              detail: { assetId: saved.id, agentId },
                            }),
                          );
                        }
                      })
                      .catch((error) =>
                        showNotice(
                          error instanceof Error ? error.message : t("保存失败", "Save failed"),
                        ),
                      );
                  }}
                >
                  <BookmarkPlus size={13} />
                  {t("保存到资料库", "Save to library")}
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
                  {t("在 Finder 中显示", "Reveal in Finder")}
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
                {t("重命名", "Rename")}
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
                {t("删除", "Delete")}
              </button>
            </div>,
            document.body,
          )
        : null}

      <CanvasFileHoverLayer
        ref={hoverLayerRef}
        agentId={agentId}
        serverId={serverId}
        locale={locale}
        backend={backend}
        resolvedThumbs={resolvedThumbs}
        onLocateFile={handleLocateFile}
        onOpenArtifact={onOpenArtifact}
        onRevealFile={onRevealFile}
        onRevealInFinder={handleRevealInFinder}
        onAddToCanvas={handleAddToCanvas}
      />

      {confirmDeletePaths && typeof document !== "undefined"
        ? createPortal(
            (() => {
              const expandedCount = expandDedupedDeletePaths(
                confirmDeletePaths,
                dedupedEntries,
              ).length;
              const extraDuplicates = Math.max(0, expandedCount - confirmDeletePaths.length);
              const singleFile =
                confirmDeletePaths.length === 1
                  ? (dedupedByPath.get(confirmDeletePaths[0]!)?.file ??
                    files.find((f) => f.path === confirmDeletePaths[0]) ?? {
                      path: confirmDeletePaths[0]!,
                    })
                  : null;
              return (
                <ConfirmDialog
                  open
                  locale={locale}
                  title={
                    singleFile
                      ? zh
                        ? `删除「${formatWorkspaceFileTitle(singleFile, locale)}」？`
                        : `Delete "${formatWorkspaceFileTitle(singleFile, locale)}"?`
                      : zh
                        ? `删除选中的 ${confirmDeletePaths.length} 个文件？`
                        : `Delete ${confirmDeletePaths.length} selected files?`
                  }
                  description={
                    extraDuplicates > 0
                      ? zh
                        ? `删除后会从当前项目目录永久移除（含 ${extraDuplicates} 个重复副本），无法撤销。`
                        : `This will permanently delete from the project directory (including ${extraDuplicates} duplicate copies) and cannot be undone.`
                      : t(
                          "删除后会从当前项目目录永久移除，无法撤销。",
                          "This will permanently delete from the project directory and cannot be undone.",
                        )
                  }
                  confirmLabel={t("确认删除", "Delete")}
                  busy={deleting}
                  onCancel={() => setConfirmDeletePaths(null)}
                  onConfirm={() => void handleConfirmDelete()}
                />
              );
            })(),
            document.body,
          )
        : null}

      {renameTarget && typeof document !== "undefined"
        ? createPortal(
            <div
              className="loom-assets-modal-backdrop"
              onClick={() => !renaming && setRenameTarget(null)}
            >
              <div
                className="loom-assets-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <h3>{t("重命名文件", "Rename file")}</h3>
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
                      {t("取消", "Cancel")}
                    </button>
                    <button
                      type="submit"
                      className="is-primary"
                      disabled={renaming || !renameDraft.trim()}
                    >
                      {renaming ? t("保存中…", "Saving…") : t("确认", "Confirm")}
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
