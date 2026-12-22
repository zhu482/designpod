import { ConfirmDialog } from "@designpod/canvas-components";
import type {
  ProjectFileCanvasAddOptions,
  ProjectFileDragPayload,
  ProjectFileKind,
} from "@designpod/canvas-contracts";
import {
  PERSONAL_ASSET_DRAG_MIME,
  PROJECT_FILE_ADD_TO_CANVAS_EVENT,
} from "@designpod/canvas-contracts";
import { taxonomyToSearchTerms } from "@designpod/canvas-contracts/asset-taxonomy";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type {
  LoomLibraryModality,
  LoomLibraryModalityFilter,
} from "@designpod/canvas-contracts/library";
import {
  classifyLibraryModality,
  classifyLibrarySubkind,
  DESIGNPOD_LIBRARY_MODALITY_FILTERS,
  extractMarkdownFromBytes,
  formatLibraryModalityLabel,
  inferPersonalAssetKind,
  isBinarySpreadsheetFile,
  isWordDocumentFile,
  matchesPersonalAssetBotId,
  matchesPersonalAssetSearch,
  parseSpreadsheetBytes,
  personalAssetThumbnailCacheKey,
  resolvePersonalAssetBotId,
} from "@designpod/canvas-contracts/library";
import {
  Ellipsis,
  ExternalLink,
  FileCode2,
  FilePlus2,
  FileText,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Music,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Star,
  Table2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { FilterDropdown } from "./FilterDropdown";
import {
  formatMiniDocBadge,
  isMonospaceDocFile,
  MiniDocumentThumb,
  StaticHtmlThumb,
} from "./html-thumbnail";
import { isZhLocale, pickLocaleText } from "./locale-utils";
import { buildPersonalAssetFileUrl } from "./loom-file-url";
import type {
  LoomBrowserCaptureBridgeStatus,
  LoomCanvasBackend,
  LoomPersonalAssetItem,
  LoomPersonalAssetKind,
} from "./types";
import {
  parseReasoningFileEnvelope,
  renderWhiteboardEnvelopeFallbackDataUrl,
} from "./whiteboard/codec";
import { isReasoningFilePath } from "./whiteboard/paths";

type ViewMode = "list" | "grid";
type KindTab = LoomLibraryModalityFilter;

const MODALITY_LABELS_EN: Readonly<Record<string, string>> = {
  all: "All types",
  image: "Image",
  video: "Video",
  audio: "Audio",
  doc: "Doc",
  webpage: "Webpage",
  presentation: "Deck",
  whiteboard: "Whiteboard",
  table: "Table",
  code: "Code",
  "design-systems": "Design Systems",
  file: "File",
};

function getKindOptions(locale?: string | null): readonly { id: KindTab; label: string }[] {
  const zh = isZhLocale(locale);
  return DESIGNPOD_LIBRARY_MODALITY_FILTERS.map((entry) => ({
    id: entry.id,
    label: zh
      ? entry.id === "all"
        ? "全部类型"
        : entry.label
      : (MODALITY_LABELS_EN[entry.id] ?? entry.label),
  }));
}

function formatModalityLabelForLocale(
  modality: LoomLibraryModality,
  subkind: "clip" | "storyboard" | undefined,
  locale?: string | null,
): string {
  if (isZhLocale(locale)) return formatLibraryModalityLabel(modality, subkind);
  if (modality === "video") {
    if (subkind === "clip") return "Clip";
    if (subkind === "storyboard") return "Storyboard";
    return "Video";
  }
  return MODALITY_LABELS_EN[modality] ?? formatLibraryModalityLabel(modality, subkind);
}

function resolveAssetModality(asset: LoomPersonalAssetItem): {
  modality: LoomLibraryModality;
  subkind?: "clip" | "storyboard";
} {
  const latest = asset.versions.at(-1);
  const fileHint = latest?.filename || asset.source?.filename || asset.name;
  const mime = latest?.mime || "application/octet-stream";
  const modality = classifyLibraryModality(fileHint, mime, asset.kind);
  const subkind = classifyLibrarySubkind(fileHint, asset.kind);
  return { modality, ...(subkind ? { subkind } : {}) };
}

export function isWhiteboardPersonalAsset(
  asset: Pick<LoomPersonalAssetItem, "versions" | "source">,
): boolean {
  const latestName = asset.versions.at(-1)?.filename ?? "";
  const sourceName = asset.source?.filename ?? "";
  return (
    isReasoningFilePath(latestName) ||
    isReasoningFilePath(sourceName) ||
    /\.(?:reasoning|sketch)\.json$/i.test(latestName) ||
    /\.(?:reasoning|sketch)\.json$/i.test(sourceName)
  );
}

export async function materializeWhiteboardAssetFile(
  backend: LoomCanvasBackend,
  agentId: string,
  asset: LoomPersonalAssetItem,
  writtenFile: { path: string; size: number; mtimeMs: number; mimeType: string },
  locale?: string | null,
): Promise<{ path: string; size: number; mtimeMs: number; mimeType: string }> {
  if (isReasoningFilePath(writtenFile.path)) return writtenFile;
  const raw = await backend.readTextFile(agentId, writtenFile.path);
  const safeStem =
    (asset.name || pickLocaleText(locale, "推演", "Whiteboard"))
      .trim()
      .replace(/[^A-Za-z0-9._\u4e00-\u9fff-]/g, "_")
      .replace(/\.(?:reasoning|sketch)(?:\.json)?$/i, "")
      .slice(0, 60) || "whiteboard";
  const targetPath = `inputs/assets/${safeStem}-${Date.now().toString(36)}.reasoning.json`;
  const created = await backend.writeFile({
    agentId,
    path: targetPath,
    text: raw.content,
  });
  void backend.deleteFile(agentId, writtenFile.path).catch(() => undefined);
  return created;
}

const whiteboardThumbCache = new Map<string, string | null>();
const whiteboardThumbInFlight = new Map<string, Promise<string | null>>();

function loadWhiteboardAssetThumb(url: string, filename: string): Promise<string | null> {
  if (whiteboardThumbCache.has(url)) return Promise.resolve(whiteboardThumbCache.get(url) ?? null);
  const pending = whiteboardThumbInFlight.get(url);
  if (pending) return pending;
  const task = fetch(url)
    .then((res) => (res.ok ? res.text() : ""))
    .then((content) => {
      if (!content) return null;
      const envelope = parseReasoningFileEnvelope(content, filename || "board.reasoning.json");
      const dataUrl = envelope ? renderWhiteboardEnvelopeFallbackDataUrl(envelope, false) : null;
      whiteboardThumbCache.set(url, dataUrl);
      while (whiteboardThumbCache.size > 48) {
        whiteboardThumbCache.delete(whiteboardThumbCache.keys().next().value!);
      }
      return dataUrl;
    })
    .catch(() => null)
    .finally(() => {
      whiteboardThumbInFlight.delete(url);
    });
  whiteboardThumbInFlight.set(url, task);
  return task;
}

function WhiteboardAssetThumb({
  url,
  filename,
  size = 16,
}: {
  url: string | null;
  filename: string;
  size?: number;
}) {
  const [dataUrl, setDataUrl] = React.useState<string | null>(() =>
    url ? (whiteboardThumbCache.get(url) ?? null) : null,
  );
  React.useEffect(() => {
    if (!url) return;
    let alive = true;
    void loadWhiteboardAssetThumb(url, filename).then((next) => {
      if (alive) setDataUrl(next);
    });
    return () => {
      alive = false;
    };
  }, [filename, url]);
  if (dataUrl) {
    return (
      <img
        src={dataUrl}
        alt=""
        draggable={false}
        decoding="async"
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
          background: "var(--openbot-bg-grouped, var(--muted, #f5f5f7))",
        }}
      />
    );
  }
  return <Layers size={size} />;
}

export function personalAssetFileUrl(
  assetId: string,
  versionId?: string,
  revision?: number,
): string {
  const base = buildPersonalAssetFileUrl(assetId, versionId);
  return revision ? `${base}?r=${revision}` : base;
}

function toProjectFileKind(kind: LoomPersonalAssetKind): ProjectFileKind {
  if (kind === "image" || kind === "video" || kind === "audio" || kind === "text") return kind;
  if (kind === "webpage") return "html";
  if (kind === "slides") return "presentation";
  return "document";
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function hostFromUrl(url?: string): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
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

function AssetGlyph({
  kind,
  modality,
  size = 15,
}: {
  kind: LoomPersonalAssetKind;
  modality?: LoomLibraryModality;
  size?: number;
}) {
  if (modality === "image" || kind === "image") return <ImageIcon size={size} />;
  if (modality === "video" || kind === "video") return <Film size={size} />;
  if (modality === "audio" || kind === "audio") return <Music size={size} />;
  if (modality === "table") return <Table2 size={size} />;
  if (modality === "whiteboard") return <Layers size={size} />;
  if (
    modality === "code" ||
    modality === "webpage" ||
    modality === "presentation" ||
    kind === "webpage" ||
    kind === "slides"
  ) {
    return <FileCode2 size={size} />;
  }
  return <FileText size={size} />;
}

function DesignSystemThumb({ ds }: { ds: DesignSystemAssetSummary }) {
  if (ds.coverImageUrl) {
    return (
      <img src={ds.coverImageUrl} alt={ds.name} draggable={false} loading="lazy" decoding="async" />
    );
  }
  const dots = ds.previewTheme?.dots?.length
    ? ds.previewTheme.dots.slice(0, 4)
    : ds.previewSwatches.slice(0, 4).map((s) => s.value);
  const bg = ds.previewTheme?.background || "#f8f9fa";
  const border = ds.previewTheme?.border || "rgba(0,0,0,0.08)";
  return (
    <span
      className="loom-assets-ds-swatch"
      style={{ background: bg, borderColor: border }}
      aria-hidden="true"
    >
      {dots.length > 0 ? (
        <span className="loom-assets-ds-dots">
          {dots.map((color, idx) => (
            <span key={`${color}-${idx}`} style={{ background: color }} />
          ))}
        </span>
      ) : (
        <Palette size={15} />
      )}
    </span>
  );
}

export interface PersonalAssetsTabProps {
  active?: boolean;
  agentId: string;
  locale?: string | null;
  backend: LoomCanvasBackend;
  onNotice: (message: string | null) => void;
  onCountChange?: (count: number) => void;
  onFilesMutated?: () => void;
  bridgeModalOpen: boolean;
  onCloseBridgeModal: () => void;
  onBridgeStatusChange?: (status: LoomBrowserCaptureBridgeStatus | null) => void;
  onSwitchToCollector?: () => void;
}

type PersonalHoverTarget =
  | { readonly kind: "asset"; readonly asset: LoomPersonalAssetItem }
  | { readonly kind: "design-system"; readonly ds: DesignSystemAssetSummary };

interface PersonalHoverState {
  readonly target: PersonalHoverTarget;
  readonly left: number;
  readonly top: number;
}

interface PersonalAssetHoverHandle {
  show: (target: PersonalHoverTarget, anchor: HTMLElement) => void;
  hide: () => void;
  clear: () => void;
  setScrolling: (active: boolean) => void;
}

const PERSONAL_PREVIEW_OPEN_DELAY_MS = 140;
const PERSONAL_PREVIEW_SWITCH_DELAY_MS = 30;
const PERSONAL_PREVIEW_HIDE_DELAY_MS = 150;
const PERSONAL_PREVIEW_VIDEO_DELAY_MS = 180;
const MAX_HOVER_WORD_PARSE_BYTES = 12 * 1024 * 1024;
const MAX_HOVER_SHEET_PARSE_BYTES = 8 * 1024 * 1024;
const MAX_HOVER_TEXT_CACHE_ENTRIES = 40;

type HoverTextPreviewResult =
  | { readonly kind: "loading" }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "card" };

const PERSONAL_TEXT_PREVIEW_CACHE = new Map<
  string,
  Exclude<HoverTextPreviewResult, { kind: "loading" }>
>();

function rememberHoverTextPreview(
  key: string,
  value: Exclude<HoverTextPreviewResult, { kind: "loading" }>,
): void {
  if (PERSONAL_TEXT_PREVIEW_CACHE.has(key)) PERSONAL_TEXT_PREVIEW_CACHE.delete(key);
  PERSONAL_TEXT_PREVIEW_CACHE.set(key, value);
  if (PERSONAL_TEXT_PREVIEW_CACHE.size > MAX_HOVER_TEXT_CACHE_ENTRIES) {
    const oldest = PERSONAL_TEXT_PREVIEW_CACHE.keys().next();
    if (!oldest.done) PERSONAL_TEXT_PREVIEW_CACHE.delete(oldest.value);
  }
}

function looksLikeBinaryPayload(sample: string): boolean {
  if (!sample) return false;
  if (sample.startsWith("PK\u0003\u0004") || sample.startsWith("%PDF-")) return true;
  const head = sample.slice(0, 1024);
  let suspicious = 0;
  for (let i = 0; i < head.length; i += 1) {
    const code = head.charCodeAt(i);
    if (code === 0 || code === 0xfffd) {
      suspicious += 1;
    } else if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      suspicious += 1;
    }
  }
  return suspicious >= 4 && suspicious / head.length > 0.03;
}

function isPdfAssetFile(filename: string, mime: string): boolean {
  return mime.toLowerCase() === "application/pdf" || /\.pdf$/i.test(filename);
}

function isOpaqueBinaryDocFile(filename: string, mime: string): boolean {
  const lower = filename.toLowerCase();
  const lowerMime = mime.toLowerCase();
  if (isPdfAssetFile(lower, lowerMime)) return true;
  if (
    /\.(?:pptx?|odp|odt|ods|pages|key|numbers|zip|tar|gz|7z|rar|dmg|exe|bin|woff2?|ttf|otf)$/i.test(
      lower,
    )
  ) {
    return true;
  }
  if (
    /^application\/(?:pdf|zip|octet-stream|x-zip|vnd\.openxmlformats-officedocument\.presentationml)/i.test(
      lowerMime,
    )
  ) {
    return true;
  }
  return false;
}

function formatMarkdownSnippetForHover(md: string): string {
  return md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => (alt ? `[图片: ${alt}]` : "[图片]"))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/<\/?mark>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const PersonalAssetHoverLayer = React.memo(
  React.forwardRef<
    PersonalAssetHoverHandle,
    {
      locale?: string | null;
      backend: LoomCanvasBackend;
      resolveAgentName: (ownerId?: string) => string;
      onOpenEditor: (asset: LoomPersonalAssetItem) => void;
      onUseOnCanvas: (asset: LoomPersonalAssetItem) => void;
      onAddDesignSystemToCanvas: (ds: DesignSystemAssetSummary) => void;
    }
  >(function PersonalAssetHoverLayer(
    { locale, backend, resolveAgentName, onOpenEditor, onUseOnCanvas, onAddDesignSystemToCanvas },
    ref,
  ) {
    const t = React.useCallback(
      (zhText: string, enText: string) => pickLocaleText(locale, zhText, enText),
      [locale],
    );
    const [preview, setPreview] = React.useState<PersonalHoverState | null>(null);
    const [previewContent, setPreviewContent] = React.useState<HoverTextPreviewResult>({
      kind: "loading",
    });
    const [videoReadyId, setVideoReadyId] = React.useState<string | null>(null);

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

    // Fetch text snippet only inside the isolated hover layer (0 parent re-renders)
    const hoveredAsset = preview?.target.kind === "asset" ? preview.target.asset : null;
    React.useEffect(() => {
      if (!hoveredAsset) {
        setPreviewContent({ kind: "loading" });
        return;
      }
      const { modality } = resolveAssetModality(hoveredAsset);
      if (
        modality !== "doc" &&
        modality !== "code" &&
        modality !== "table" &&
        hoveredAsset.kind !== "text" &&
        hoveredAsset.kind !== "script"
      ) {
        setPreviewContent({ kind: "loading" });
        return;
      }
      const latest = hoveredAsset.versions.at(-1);
      if (!latest) {
        setPreviewContent(
          hoveredAsset.description
            ? { kind: "text", text: hoveredAsset.description }
            : { kind: "card" },
        );
        return;
      }
      const fileHint = latest.filename || hoveredAsset.source.filename || hoveredAsset.name;
      const mime = latest.mime || "";
      const cacheKey = `${hoveredAsset.id}:${latest.id}:${hoveredAsset.revision}`;
      const cached = PERSONAL_TEXT_PREVIEW_CACHE.get(cacheKey);
      if (cached) {
        setPreviewContent(cached);
        return;
      }

      const isWord = isWordDocumentFile(mime, fileHint);
      const isBinarySheet = isBinarySpreadsheetFile(mime, fileHint);

      // PDF and other opaque binary containers render as clean MiniDocumentThumb cards
      if (!isWord && !isBinarySheet && isOpaqueBinaryDocFile(fileHint, mime)) {
        const result: Exclude<HoverTextPreviewResult, { kind: "loading" }> = { kind: "card" };
        rememberHoverTextPreview(cacheKey, result);
        setPreviewContent(result);
        return;
      }

      if (
        (isWord && latest.size > MAX_HOVER_WORD_PARSE_BYTES) ||
        (isBinarySheet && latest.size > MAX_HOVER_SHEET_PARSE_BYTES)
      ) {
        const result: Exclude<HoverTextPreviewResult, { kind: "loading" }> = { kind: "card" };
        rememberHoverTextPreview(cacheKey, result);
        setPreviewContent(result);
        return;
      }

      let active = true;
      setPreviewContent({ kind: "loading" });
      const url = personalAssetFileUrl(hoveredAsset.id, latest.id, hoveredAsset.revision);

      const load = async (): Promise<Exclude<HoverTextPreviewResult, { kind: "loading" }>> => {
        const res = await fetch(url);
        if (!res.ok) return { kind: "card" };

        if (isWord) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          const extracted = formatMarkdownSnippetForHover(
            await extractMarkdownFromBytes(bytes, fileHint, mime),
          );
          if (extracted && !looksLikeBinaryPayload(extracted)) {
            return { kind: "text", text: extracted.slice(0, 2400) };
          }
          return { kind: "card" };
        }

        if (isBinarySheet) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          const parsed = await parseSpreadsheetBytes(bytes, fileHint, mime);
          const firstSheet = parsed?.sheets?.[0];
          if (firstSheet && (firstSheet.columns.length > 0 || firstSheet.rows.length > 0)) {
            const lines: string[] = [];
            if (firstSheet.columns.length > 0) {
              lines.push(firstSheet.columns.join("  |  "));
              lines.push(firstSheet.columns.map(() => "---").join("  |  "));
            }
            for (const row of firstSheet.rows.slice(0, 12)) {
              lines.push(row.map((cell) => String(cell ?? "")).join("  |  "));
            }
            const snippet = lines.join("\n").trim();
            if (snippet) return { kind: "text", text: snippet.slice(0, 2400) };
          }
          return { kind: "card" };
        }

        const rawText = await res.text();
        if (!rawText.trim() || looksLikeBinaryPayload(rawText)) {
          return { kind: "card" };
        }
        return { kind: "text", text: rawText.slice(0, 2400) };
      };

      void load()
        .then((result) => {
          rememberHoverTextPreview(cacheKey, result);
          if (active) setPreviewContent(result);
        })
        .catch(() => {
          if (active) {
            setPreviewContent(
              hoveredAsset.description
                ? { kind: "text", text: hoveredAsset.description }
                : { kind: "card" },
            );
          }
        });
      return () => {
        active = false;
      };
    }, [hoveredAsset]);

    // Defer video decoding until mouse rests on the card
    const hoveredVideoId = React.useMemo(() => {
      if (!hoveredAsset) return null;
      const { modality, subkind } = resolveAssetModality(hoveredAsset);
      return modality === "video" && !subkind ? hoveredAsset.id : null;
    }, [hoveredAsset]);

    React.useEffect(() => {
      if (!hoveredVideoId) {
        setVideoReadyId(null);
        return;
      }
      setVideoReadyId(null);
      const timer = window.setTimeout(() => {
        setVideoReadyId(hoveredVideoId);
      }, PERSONAL_PREVIEW_VIDEO_DELAY_MS);
      return () => window.clearTimeout(timer);
    }, [hoveredVideoId]);

    const scheduleHide = React.useCallback(() => {
      clearTimers();
      hideTimerRef.current = window.setTimeout(() => {
        setPreview(null);
      }, PERSONAL_PREVIEW_HIDE_DELAY_MS);
    }, [clearTimers]);

    React.useImperativeHandle(
      ref,
      () => ({
        show(target, anchor) {
          if (scrollingRef.current) return;
          clearTimers();
          const delay = openRef.current
            ? PERSONAL_PREVIEW_SWITCH_DELAY_MS
            : PERSONAL_PREVIEW_OPEN_DELAY_MS;
          showTimerRef.current = window.setTimeout(() => {
            if (scrollingRef.current || !anchor.isConnected) return;
            const rect = anchor.getBoundingClientRect();
            const sidebarRect = anchor
              .closest<HTMLElement>(".loom-assets-sidebar")
              ?.getBoundingClientRect();
            const anchorRight = sidebarRect ? sidebarRect.right : rect.right;
            const anchorLeft = sidebarRect ? sidebarRect.left : rect.left;
            const previewWidth = 316;
            const previewHeight = 420;
            const left =
              anchorRight + 12 + previewWidth <= window.innerWidth
                ? anchorRight + 12
                : Math.max(12, anchorLeft - previewWidth - 12);
            const top = Math.min(
              Math.max(12, rect.top - 24),
              Math.max(12, window.innerHeight - previewHeight - 12),
            );
            setPreview({ target, left, top });
          }, delay);
        },
        hide() {
          scheduleHide();
        },
        clear() {
          clearTimers();
          setPreview(null);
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

    if (preview.target.kind === "design-system") {
      const ds = preview.target.ds;
      const theme = ds.previewTheme;
      const swatches = ds.previewSwatches.slice(0, 6);
      const dots = theme?.dots?.length ? theme.dots.slice(0, 5) : swatches.map((s) => s.value);
      return createPortal(
        <article
          className="loom-insp-hover-card"
          data-testid="loom-personal-ds-hover-card"
          style={{ left: preview.left, top: preview.top }}
          onMouseEnter={clearTimers}
          onMouseLeave={scheduleHide}
        >
          <div className="loom-insp-hover-media-wrap">
            {ds.coverImageUrl ? (
              <div className="loom-insp-hover-media">
                <img src={ds.coverImageUrl} alt={ds.name} referrerPolicy="no-referrer" />
                <div className="loom-insp-hover-scrim" aria-hidden="true" />
                <div className="loom-insp-hover-cat-pill">
                  <span className="loom-insp-dot is-apricot" aria-hidden="true" />
                  <span>{ds.isPreset ? t("官方预设", "Preset") : t("自定义规范", "Custom")}</span>
                </div>
                {typeof ds.auditScore === "number" ? (
                  <div className="loom-insp-hover-spec-pill">{ds.auditScore} PTS</div>
                ) : null}
              </div>
            ) : (
              <div
                className="loom-insp-hover-ds-stage"
                style={{
                  background: theme?.background || "#F5F5F7",
                  color: theme?.ink || "#141518",
                  borderColor: theme?.border || "rgba(20, 21, 24, 0.08)",
                }}
              >
                <div className="loom-insp-hover-ds-stage-top">
                  <span
                    className="loom-insp-hover-ds-specimen"
                    style={{ fontFamily: ds.displayFont || undefined }}
                  >
                    Aa
                  </span>
                  <span
                    className="loom-insp-hover-ds-cta-mock"
                    style={{
                      background: theme?.primary || "#141518",
                      color: theme?.onPrimary || "#FFFFFF",
                    }}
                  >
                    {ds.isPreset ? t("官方预设", "Preset") : t("自定义", "Custom")}
                  </span>
                </div>
                <div
                  className="loom-insp-hover-ds-surface-mock"
                  style={{
                    background: theme?.surface || "#FFFFFF",
                    borderColor: theme?.border || "rgba(20, 21, 24, 0.08)",
                  }}
                >
                  <div className="loom-insp-hover-ds-swatch-strip">
                    {dots.map((hex, i) => (
                      <span key={`${hex}-${i}`} style={{ background: hex }} title={hex} />
                    ))}
                  </div>
                  <span
                    className="loom-insp-hover-ds-font-line"
                    style={{ color: theme?.mutedInk || "#5B5E66" }}
                  >
                    {ds.displayFont || "System Sans"}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="loom-insp-hover-body">
            <div className="loom-insp-hover-header">
              <h3 className="loom-insp-hover-title">{ds.name}</h3>
              <div className="loom-insp-hover-pills">
                <span className="loom-insp-hover-source-pill">
                  <span className="loom-insp-dot is-lavender" aria-hidden="true" />
                  <span>{ds.displayFont || t("默认字体", "Default font")}</span>
                </span>
                {ds.tags[0] ? <span className="loom-insp-hover-tag-pill">{ds.tags[0]}</span> : null}
              </div>
            </div>
            {swatches.length > 0 ? (
              <div className="loom-insp-hover-swatches">
                {swatches.map((sw, idx) => (
                  <span
                    key={`${sw.key}-${idx}`}
                    className="loom-insp-hover-swatch-chip"
                    title={`${sw.label}: ${sw.value}`}
                  >
                    <span className="loom-insp-hover-swatch-dot" style={{ background: sw.value }} />
                    <span>{sw.value}</span>
                  </span>
                ))}
              </div>
            ) : null}
            {ds.description ? <p className="loom-insp-hover-desc">{ds.description}</p> : null}
            <div className="loom-insp-hover-footer">
              <span />
              <button
                type="button"
                className="loom-insp-hover-primary-btn"
                onClick={() => onAddDesignSystemToCanvas(ds)}
              >
                <Plus size={14} />
                <span>{t("放入画布", "Add to canvas")}</span>
              </button>
            </div>
          </div>
        </article>,
        document.body,
      );
    }

    const asset = preview.target.asset;
    const latest = asset.versions.at(-1);
    const url = latest ? personalAssetFileUrl(asset.id, latest.id, asset.revision) : null;
    const dims = latest?.imageMetadata;
    const { modality: previewModality, subkind: previewSubkind } = resolveAssetModality(asset);
    const isMediaFullBleed =
      (previewModality === "image" && Boolean(url)) ||
      (previewModality === "video" && !previewSubkind && Boolean(url));
    const typeLabel = formatModalityLabelForLocale(previewModality, previewSubkind, locale);
    const specBadge =
      dims?.width && dims?.height
        ? `${dims.width}×${dims.height}`
        : latest
          ? formatBytes(latest.size)
          : formatDate(asset.updatedAt);
    const sourceHost = asset.source.url ? hostFromUrl(asset.source.url) : "";
    const ownerLabel = sourceHost || resolveAgentName(asset.source.projectId);
    const secondaryTag = asset.tags[0] || (latest ? formatBytes(latest.size) : "");

    return createPortal(
      <article
        className="loom-insp-hover-card"
        data-testid="loom-personal-asset-hover-card"
        style={{ left: preview.left, top: preview.top }}
        onMouseEnter={clearTimers}
        onMouseLeave={scheduleHide}
      >
        <div className="loom-insp-hover-media-wrap">
          <div
            className="loom-insp-hover-media"
            data-contain={!isMediaFullBleed ? "true" : undefined}
            data-kind={previewModality === "whiteboard" ? "whiteboard" : asset.kind}
          >
            {previewModality === "image" && url ? (
              <img src={url} alt={asset.name} decoding="async" />
            ) : previewModality === "video" && !previewSubkind && url ? (
              videoReadyId === asset.id ? (
                <video src={url} muted autoPlay loop playsInline preload="metadata" />
              ) : (
                <span className="loom-assets-preview-glyph">
                  <AssetGlyph kind={asset.kind} modality={previewModality} size={24} />
                </span>
              )
            ) : previewModality === "whiteboard" ? (
              <WhiteboardAssetThumb url={url} filename={latest?.filename || asset.name} size={24} />
            ) : (previewModality === "webpage" || previewModality === "presentation") &&
              (url || asset.thumbnailUrl) ? (
              (() => {
                const thumbKey = personalAssetThumbnailCacheKey(asset);
                return (
                  <StaticHtmlThumb
                    cacheKey={`pa:${asset.id}@${thumbKey}`}
                    sourceUrl={url}
                    cachedThumbnailUrl={asset.thumbnailUrl ?? null}
                    isPresentation={previewModality === "presentation"}
                    onPersist={
                      backend.savePersonalAssetThumbnail
                        ? (dataUrl) =>
                            backend.savePersonalAssetThumbnail!({
                              assetId: asset.id,
                              cacheKey: thumbKey,
                              dataUrl,
                            })
                        : undefined
                    }
                    fallback={
                      <MiniDocumentThumb
                        title={asset.name}
                        excerpt={asset.description}
                        badge={previewModality === "presentation" ? "PPT" : "HTML"}
                      />
                    }
                  />
                );
              })()
            ) : previewModality === "doc" ||
              previewModality === "code" ||
              previewModality === "table" ||
              asset.kind === "text" ||
              asset.kind === "script" ? (
              previewContent.kind === "card" ? (
                <MiniDocumentThumb
                  title={asset.name}
                  excerpt={asset.description}
                  badge={formatMiniDocBadge(
                    latest?.filename || asset.source.filename || asset.name,
                    latest?.mime || "",
                  )}
                />
              ) : (
                <pre className="loom-insp-hover-pre">
                  {previewContent.kind === "text"
                    ? previewContent.text
                    : t("正在解析文档…", "Parsing document…")}
                </pre>
              )
            ) : (
              <span className="loom-assets-preview-glyph">
                <AssetGlyph kind={asset.kind} modality={previewModality} size={24} />
              </span>
            )}
            {isMediaFullBleed ? <div className="loom-insp-hover-scrim" aria-hidden="true" /> : null}
            <div className="loom-insp-hover-cat-pill">
              <span className="loom-insp-dot is-apricot" aria-hidden="true" />
              <span>{typeLabel}</span>
            </div>
            <div className="loom-insp-hover-spec-pill">{specBadge}</div>
          </div>
        </div>

        <div className="loom-insp-hover-body">
          <div className="loom-insp-hover-header">
            <h3 className="loom-insp-hover-title" title={asset.name}>
              {asset.name}
            </h3>
            <div className="loom-insp-hover-pills">
              <span className="loom-insp-hover-source-pill">
                <span className="loom-insp-dot is-lavender" aria-hidden="true" />
                <span>{ownerLabel}</span>
              </span>
              {secondaryTag ? (
                <span className="loom-insp-hover-tag-pill">{secondaryTag}</span>
              ) : null}
            </div>
          </div>

          {asset.description ? <p className="loom-insp-hover-desc">{asset.description}</p> : null}

          <div className="loom-insp-hover-footer">
            <div className="loom-insp-hover-footer-left">
              <button
                type="button"
                className="loom-insp-hover-icon-btn"
                title={t("编辑详情", "Edit details")}
                aria-label={t("编辑详情", "Edit details")}
                onClick={() => {
                  clearTimers();
                  setPreview(null);
                  onOpenEditor(asset);
                }}
              >
                <Pencil size={14} />
              </button>
              {asset.source.url ? (
                <button
                  type="button"
                  className="loom-insp-hover-ghost-btn"
                  onClick={() => void backend.openExternalUrl(asset.source.url!)}
                >
                  <Globe size={13.5} />
                  <span>{t("打开来源", "Source")}</span>
                </button>
              ) : null}
            </div>

            <button
              type="button"
              className="loom-insp-hover-primary-btn"
              onClick={() => onUseOnCanvas(asset)}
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

export function PersonalAssetsTab({
  active = true,
  agentId,
  locale,
  backend,
  onNotice,
  onCountChange,
  onFilesMutated,
  bridgeModalOpen,
  onCloseBridgeModal,
  onBridgeStatusChange,
  onSwitchToCollector,
}: PersonalAssetsTabProps) {
  const zh = isZhLocale(locale);
  const t = React.useCallback(
    (zhText: string, enText: string) => pickLocaleText(locale, zhText, enText),
    [locale],
  );
  const kindOptions = React.useMemo(() => getKindOptions(locale), [locale]);
  const [assets, setAssets] = React.useState<readonly LoomPersonalAssetItem[]>([]);
  const [designSystems, setDesignSystems] = React.useState<readonly DesignSystemAssetSummary[]>([]);
  const [includePresetDesignSystems, setIncludePresetDesignSystems] = React.useState(false);
  const [agents, setAgents] = React.useState<
    readonly { readonly id: string; readonly name: string }[]
  >([]);
  const [activeAgentId, setActiveAgentId] = React.useState<string>("all");
  const [kindTab, setKindTab] = React.useState<KindTab>("all");
  const [query, setQuery] = React.useState("");
  const [viewMode, setViewMode] = React.useState<ViewMode>("grid");
  const [loading, setLoading] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [addingId, setAddingId] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const [bridgeStatus, setBridgeStatus] = React.useState<LoomBrowserCaptureBridgeStatus | null>(
    null,
  );
  const [showNewTextModal, setShowNewTextModal] = React.useState(false);
  const [newTextName, setNewTextName] = React.useState("");
  const [newTextBody, setNewTextBody] = React.useState("");
  const [newTextTags, setNewTextTags] = React.useState("");

  const [menu, setMenu] = React.useState<{
    asset: LoomPersonalAssetItem;
    left: number;
    top: number;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState<LoomPersonalAssetItem | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const hoverLayerRef = React.useRef<PersonalAssetHoverHandle>(null);
  const scrollIdleTimerRef = React.useRef<number | null>(null);

  const clearPreviewNow = React.useCallback(() => {
    hoverLayerRef.current?.clear();
  }, []);

  const loadAll = React.useCallback(async () => {
    if (!backend.listPersonalAssets) return;
    setLoading(true);
    try {
      const [res, status, agentList, dsList] = await Promise.all([
        backend.listPersonalAssets(),
        backend.getBrowserCaptureStatus?.().catch(() => null),
        backend.listAgents?.().catch(() => []) ?? Promise.resolve([]),
        backend.listDesignSystems?.().catch(() => []) ?? Promise.resolve([]),
      ]);
      const activeAssets = res.assets.filter((a) => !a.deletedAt && a.kind !== "folder");
      setAssets(activeAssets);
      setDesignSystems(dsList);
      setAgents(
        agentList.length > 0 ? agentList : [{ id: agentId, name: t("当前智能体", "Current bot") }],
      );
      onCountChange?.(activeAssets.length);
      if (status) {
        setBridgeStatus(status);
        onBridgeStatusChange?.(status);
      }
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : t("加载资料库失败", "Failed to load library"),
      );
    } finally {
      setLoading(false);
    }
  }, [agentId, backend, onBridgeStatusChange, onCountChange, onNotice, t]);

  React.useEffect(() => {
    void loadAll();
    const unsub = backend.subscribePersonalAssetsChanged?.(() => {
      void loadAll();
    });
    const onDesignSystemsUpdated = () => {
      void backend
        .listDesignSystems?.()
        .then((list) => setDesignSystems(list))
        .catch(() => undefined);
    };
    window.addEventListener("loom:design-systems-updated", onDesignSystemsUpdated);
    return () => {
      unsub?.();
      window.removeEventListener("loom:design-systems-updated", onDesignSystemsUpdated);
      if (scrollIdleTimerRef.current != null) window.clearTimeout(scrollIdleTimerRef.current);
    };
  }, [backend, loadAll]);

  React.useEffect(() => {
    if (!active) return;
    const statusTimer = window.setInterval(() => {
      void backend
        .getBrowserCaptureStatus?.()
        .then((s) => {
          setBridgeStatus(s);
          onBridgeStatusChange?.(s);
        })
        .catch(() => undefined);
    }, 10_000);
    return () => window.clearInterval(statusTimer);
  }, [active, backend, onBridgeStatusChange]);

  React.useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  const visibleAssets = React.useMemo(() => {
    if (kindTab === "design-systems") return [];
    const needle = query.trim().toLocaleLowerCase();
    return assets
      .filter((asset) => {
        if (asset.deletedAt || asset.kind === "folder") return false;
        if (
          activeAgentId !== "all" &&
          !matchesPersonalAssetBotId(asset.source.projectId, activeAgentId)
        ) {
          return false;
        }
        if (kindTab !== "all") {
          const { modality } = resolveAssetModality(asset);
          if (modality !== kindTab) return false;
        }
        if (!needle) return true;
        return matchesPersonalAssetSearch(
          {
            name: asset.name,
            description: asset.description,
            tags: asset.tags,
            aiTags: asset.aiTags,
            style: asset.style,
            usage: asset.usage,
            ocrText: asset.ocrText,
            extraTerms: [
              ...(asset.source.url ? [asset.source.url] : []),
              ...(asset.taxonomy ? taxonomyToSearchTerms(asset.taxonomy) : []),
            ],
          },
          needle,
        );
      })
      .sort((a, b) => (b.createdAt || b.updatedAt) - (a.createdAt || a.updatedAt));
  }, [activeAgentId, assets, kindTab, query]);

  React.useEffect(() => {
    if (!includePresetDesignSystems || kindTab !== "design-systems") return;
    if (!backend.searchDesignSystems) return;
    let cancelled = false;
    void backend
      .searchDesignSystems({
        scope: "all",
        ...(query.trim() ? { q: query.trim() } : {}),
        offset: 0,
        limit: 36,
        includeCounts: false,
      })
      .then((res) => {
        if (!cancelled) setDesignSystems(res.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [backend, includePresetDesignSystems, kindTab, query]);

  const personalDesignSystemCount = React.useMemo(
    () => designSystems.filter((ds) => !ds.isPreset).length,
    [designSystems],
  );

  const visibleDesignSystems = React.useMemo(() => {
    if (kindTab !== "design-systems") return [];
    const needle = query.trim().toLocaleLowerCase();
    const scoped = includePresetDesignSystems
      ? designSystems
      : designSystems.filter((ds) => !ds.isPreset);
    if (!needle) return scoped;
    return scoped.filter((ds) =>
      [ds.name, ds.description, ds.displayFont, ds.bodyFont, ...ds.tags]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle),
    );
  }, [designSystems, includePresetDesignSystems, kindTab, query]);

  const handleAddDesignSystemToCanvas = React.useCallback(
    async (ds: DesignSystemAssetSummary) => {
      setAddingId(ds.id);
      try {
        const full = backend.getDesignSystem
          ? await backend.getDesignSystem(ds.id).catch(() => null)
          : null;
        window.dispatchEvent(
          new CustomEvent("loom:browser-spawn-design-system", {
            detail: {
              designSystemId: ds.id,
              title: ds.name,
              markdown: full?.markdown ?? "",
              snapshot: {
                id: ds.id,
                name: ds.name,
                description: ds.description,
                displayFont: ds.displayFont,
                bodyFont: ds.bodyFont,
                previewSwatches: ds.previewSwatches,
                ...(ds.previewTheme ? { previewTheme: ds.previewTheme } : {}),
                ...(ds.coverImageUrl ? { coverImageUrl: ds.coverImageUrl } : {}),
                ...(ds.liveUrl ? { liveUrl: ds.liveUrl } : {}),
              },
            },
          }),
        );
        onNotice(
          zh
            ? `已将设计规范「${ds.name}」添加到画布`
            : `Added design system "${ds.name}" to canvas`,
        );
      } catch (error) {
        onNotice(
          error instanceof Error
            ? error.message
            : t("添加设计规范失败", "Failed to add design system"),
        );
      } finally {
        setAddingId((cur) => (cur === ds.id ? null : cur));
      }
    },
    [backend, onNotice, t, zh],
  );

  const showPreview = React.useCallback(
    (target: PersonalHoverTarget, anchor: HTMLElement) => {
      if (menu) return;
      hoverLayerRef.current?.show(target, anchor);
    },
    [menu],
  );

  const handleContentScroll = React.useCallback(() => {
    hoverLayerRef.current?.setScrolling(true);
    if (scrollIdleTimerRef.current != null) window.clearTimeout(scrollIdleTimerRef.current);
    scrollIdleTimerRef.current = window.setTimeout(() => {
      hoverLayerRef.current?.setScrolling(false);
      scrollIdleTimerRef.current = null;
    }, 140);
  }, []);

  const hidePreview = React.useCallback(() => {
    hoverLayerRef.current?.hide();
  }, []);

  const handleUseOnCanvas = React.useCallback(
    async (asset: LoomPersonalAssetItem) => {
      if (!backend.usePersonalAssetInWorkspace) return;
      setAddingId(asset.id);
      try {
        const { file: rawFile } = await backend.usePersonalAssetInWorkspace({
          assetId: asset.id,
          agentId,
        });
        const whiteboard = isWhiteboardPersonalAsset(asset);
        const file = whiteboard
          ? await materializeWhiteboardAssetFile(backend, agentId, asset, rawFile, locale)
          : rawFile;
        onFilesMutated?.();
        const payload: ProjectFileDragPayload = {
          projectId: agentId,
          name: file.path,
          size: file.size,
          mtime: file.mtimeMs,
          kind: whiteboard ? "sketch" : toProjectFileKind(asset.kind),
          mime: file.mimeType,
        };
        const detail: ProjectFileDragPayload &
          ProjectFileCanvasAddOptions & { onComplete: (success: boolean) => void } = {
          ...payload,
          onComplete: (success) => {
            setAddingId((cur) => (cur === asset.id ? null : cur));
            if (success) {
              onNotice(zh ? `已将「${asset.name}」添加到画布` : `Added "${asset.name}" to canvas`);
            }
          },
        };
        window.dispatchEvent(new CustomEvent(PROJECT_FILE_ADD_TO_CANVAS_EVENT, { detail }));
      } catch (error) {
        setAddingId(null);
        onNotice(
          error instanceof Error ? error.message : t("添加到画布失败", "Failed to add to canvas"),
        );
      }
    },
    [agentId, backend, locale, onFilesMutated, onNotice, t, zh],
  );

  const handleUpload = React.useCallback(
    async (list: FileList | null) => {
      if (
        !list ||
        list.length === 0 ||
        (!backend.uploadPersonalAssetFile && !backend.createPersonalAsset)
      ) {
        return;
      }
      setUploading(true);
      try {
        let count = 0;
        const targetAgentId = activeAgentId === "all" ? agentId : activeAgentId;
        for (const file of Array.from(list)) {
          const kind = inferPersonalAssetKind(file.name, file.type || "");
          const stem = file.name.replace(/\.[^.]+$/, "") || file.name;
          if (backend.uploadPersonalAssetFile) {
            await backend.uploadPersonalAssetFile({
              file,
              name: stem,
              kind,
              projectId: targetAgentId,
            });
          } else if (backend.createPersonalAsset) {
            const base64 = await bytesToBase64(await file.arrayBuffer());
            await backend.createPersonalAsset({
              name: stem,
              kind,
              base64,
              filename: file.name,
              mime: file.type || "application/octet-stream",
              source: { projectId: targetAgentId },
            });
          }
          count += 1;
        }
        await loadAll();
        onNotice(zh ? `已存入 ${count} 份资料` : `Saved ${count} item${count === 1 ? "" : "s"}`);
      } catch (error) {
        onNotice(error instanceof Error ? error.message : t("上传失败", "Upload failed"));
      } finally {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [activeAgentId, agentId, backend, loadAll, onNotice, t, zh],
  );

  const openEditor = (asset: LoomPersonalAssetItem) => {
    window.dispatchEvent(
      new CustomEvent("loom:open-library-inspector", {
        detail: { assetId: asset.id, agentId },
      }),
    );
  };

  const handleToggleFavorite = async (asset: LoomPersonalAssetItem) => {
    if (!backend.updatePersonalAsset) return;
    try {
      await backend.updatePersonalAsset({
        id: asset.id,
        patch: { favorite: !asset.favorite, revision: asset.revision },
      });
      await loadAll();
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : t("更新收藏状态失败", "Failed to update favorite status"),
      );
    }
  };

  const handleCreateTextAsset = async () => {
    const name = newTextName.trim();
    const content = newTextBody.trim();
    if (!name || !content || !backend.createPersonalAsset) return;
    try {
      const targetAgentId = activeAgentId === "all" ? agentId : activeAgentId;
      await backend.createPersonalAsset({
        name,
        kind: "text",
        content,
        tags: newTextTags
          .split(/[,，\n]/)
          .map((s) => s.trim())
          .filter(Boolean),
        source: { projectId: targetAgentId },
      });
      setNewTextName("");
      setNewTextBody("");
      setNewTextTags("");
      setShowNewTextModal(false);
      await loadAll();
      onNotice(zh ? `已保存文本资料「${name}」` : `Saved text note "${name}"`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : t("创建失败", "Failed to create"));
    }
  };

  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, asset: LoomPersonalAssetItem) => {
    event.stopPropagation();
    clearPreviewNow();
    if (menu?.asset.id === asset.id) {
      setMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 148;
    const menuHeight = 144;
    const left = Math.min(Math.max(8, rect.right - menuWidth), window.innerWidth - menuWidth - 8);
    const top =
      rect.bottom + 4 + menuHeight <= window.innerHeight
        ? rect.bottom + 4
        : Math.max(8, rect.top - menuHeight - 4);
    setMenu({ asset, left, top });
  };

  const agentNameOf = (ownerId?: string) => {
    if (!ownerId) return t("未指定", "Unspecified");
    const resolvedId = resolvePersonalAssetBotId(
      ownerId,
      agents.map((a) => a.id),
    );
    if (resolvedId) {
      return agents.find((a) => a.id === resolvedId)?.name ?? t("当前智能体", "Current bot");
    }
    return matchesPersonalAssetBotId(ownerId, agentId)
      ? t("当前智能体", "Current bot")
      : t("已删除智能体", "Deleted bot");
  };

  return (
    <div className="loom-personal-tab">
      <div className="loom-assets-toolbar">
        <label className="loom-assets-search-box">
          <Search size={14} />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("搜索名称或标签…", "Search name or tags…")}
            aria-label={t("搜索资料", "Search assets")}
          />
          {query ? (
            <button type="button" className="loom-assets-search-clear" onClick={() => setQuery("")}>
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
            title={t("列表视图", "List view")}
            onClick={() => setViewMode("list")}
          >
            <List size={15} />
          </button>
          <button
            type="button"
            className={viewMode === "grid" ? "is-active" : undefined}
            title={t("网格视图", "Grid view")}
            onClick={() => setViewMode("grid")}
          >
            <LayoutGrid size={14} />
          </button>
        </div>

        <button
          type="button"
          className="loom-assets-refresh-btn"
          title={t("刷新资料库", "Refresh library")}
          disabled={loading}
          onClick={() => void loadAll()}
        >
          <RefreshCw size={14} className={loading ? "loom-assets-spin" : undefined} />
        </button>
      </div>

      <div className="loom-assets-filters">
        {kindTab !== "design-systems" ? (
          <FilterDropdown
            value={activeAgentId}
            ariaLabel={t("按智能体筛选", "Filter by bot")}
            active={activeAgentId !== "all"}
            options={[
              { value: "all", label: t("全部智能体", "All bots") },
              ...agents.map((agent) => ({
                value: agent.id,
                label:
                  agent.id === agentId && agents.length > 1
                    ? `${agent.name}${t("（当前）", " (Current)")}`
                    : agent.name,
              })),
            ]}
            onChange={setActiveAgentId}
          />
        ) : (
          <button
            type="button"
            className={`loom-assets-ds-scope-toggle${includePresetDesignSystems ? " is-active" : ""}`}
            onClick={() => setIncludePresetDesignSystems((v) => !v)}
            title={t("切换是否包含官方预设设计规范", "Toggle official preset design systems")}
          >
            {includePresetDesignSystems
              ? t("含官方预设", "Incl. Presets")
              : t("仅我的规范", "My Systems")}
          </button>
        )}

        <FilterDropdown
          value={kindTab}
          ariaLabel={t("按类型筛选", "Filter by type")}
          active={kindTab !== "all"}
          options={kindOptions
            .filter(
              (option) => option.id !== "design-systems" || Boolean(backend.listDesignSystems),
            )
            .map((option) => ({
              value: option.id,
              label:
                option.id === "design-systems" && personalDesignSystemCount > 0
                  ? `${option.label} (${personalDesignSystemCount})`
                  : option.label,
            }))}
          onChange={(next) => setKindTab(next as KindTab)}
        />

        {(kindTab === "design-systems" ? visibleDesignSystems.length : visibleAssets.length) > 0 ? (
          <span className="loom-assets-filter-count">
            {(() => {
              const count =
                kindTab === "design-systems" ? visibleDesignSystems.length : visibleAssets.length;
              return zh ? `${count} 项` : `${count} items`;
            })()}
          </span>
        ) : null}
      </div>

      <div className="loom-assets-content" data-view={viewMode} onScroll={handleContentScroll}>
        {kindTab === "design-systems"
          ? visibleDesignSystems.map((ds) => {
              const busy = addingId === ds.id;
              return (
                <article
                  key={ds.id}
                  className={`loom-assets-item${selectedId === ds.id ? " is-selected" : ""}`}
                  data-testid={`personal-design-system-item-${ds.id}`}
                  onMouseEnter={(event) =>
                    showPreview({ kind: "design-system", ds }, event.currentTarget)
                  }
                  onMouseLeave={hidePreview}
                  onDoubleClick={() => void handleAddDesignSystemToCanvas(ds)}
                >
                  <button
                    type="button"
                    className="loom-assets-item-main"
                    title={ds.description || ds.name}
                    onClick={() => setSelectedId(ds.id)}
                  >
                    <span className="loom-assets-thumb" data-kind="design-system">
                      <DesignSystemThumb ds={ds} />
                    </span>
                    <span className="loom-assets-item-text">
                      <span className="loom-assets-item-name">{ds.name}</span>
                      <span className="loom-assets-item-sub">
                        {ds.isPreset
                          ? t("官方预设", "Official Preset")
                          : t("设计规范", "Design System")}
                        {ds.displayFont ? ` · ${ds.displayFont}` : ""}
                      </span>
                    </span>
                  </button>
                  <div
                    className="loom-assets-item-actions"
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="loom-assets-action-btn"
                      title={t("添加到画布", "Add to canvas")}
                      disabled={busy}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleAddDesignSystemToCanvas(ds);
                      }}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </article>
              );
            })
          : visibleAssets.map((asset) => {
              const latest = asset.versions.at(-1);
              const url = latest ? personalAssetFileUrl(asset.id, latest.id, asset.revision) : null;
              const domain = hostFromUrl(asset.source.url);
              const busy = addingId === asset.id;
              const { modality, subkind } = resolveAssetModality(asset);

              return (
                <article
                  key={asset.id}
                  className={`loom-assets-item${selectedId === asset.id ? " is-selected" : ""}${menu?.asset.id === asset.id ? " is-menu-open" : ""}`}
                  data-testid={`personal-asset-item-${asset.id}`}
                  draggable
                  onDragStart={(event) => {
                    clearPreviewNow();
                    setMenu(null);
                    setSelectedId(asset.id);
                    event.dataTransfer.effectAllowed = "copy";
                    event.dataTransfer.setData(
                      PERSONAL_ASSET_DRAG_MIME,
                      JSON.stringify({ id: asset.id, projectId: agentId }),
                    );
                    event.dataTransfer.setData("text/plain", asset.name);
                  }}
                  onMouseEnter={(event) =>
                    showPreview({ kind: "asset", asset }, event.currentTarget)
                  }
                  onMouseLeave={hidePreview}
                  onDoubleClick={() => openEditor(asset)}
                >
                  <button
                    type="button"
                    className="loom-assets-item-main"
                    title={asset.name}
                    onClick={() => setSelectedId(asset.id)}
                  >
                    <span
                      className="loom-assets-thumb"
                      data-kind={modality === "whiteboard" ? "whiteboard" : asset.kind}
                    >
                      {modality === "image" && url ? (
                        <img src={url} alt="" draggable={false} loading="lazy" decoding="async" />
                      ) : modality === "video" && !subkind && url ? (
                        viewMode === "list" ? (
                          <AssetGlyph kind={asset.kind} modality={modality} />
                        ) : (
                          <video src={url} muted preload="none" />
                        )
                      ) : modality === "whiteboard" ? (
                        <WhiteboardAssetThumb url={url} filename={latest?.filename || asset.name} />
                      ) : (modality === "webpage" || modality === "presentation") &&
                        (url || asset.thumbnailUrl) ? (
                        (() => {
                          const thumbKey = personalAssetThumbnailCacheKey(asset);
                          return (
                            <StaticHtmlThumb
                              cacheKey={`pa:${asset.id}@${thumbKey}`}
                              sourceUrl={url}
                              cachedThumbnailUrl={asset.thumbnailUrl ?? null}
                              isPresentation={modality === "presentation"}
                              onPersist={
                                backend.savePersonalAssetThumbnail
                                  ? (dataUrl) =>
                                      backend.savePersonalAssetThumbnail!({
                                        assetId: asset.id,
                                        cacheKey: thumbKey,
                                        dataUrl,
                                      })
                                  : undefined
                              }
                              fallback={
                                viewMode === "list" ? (
                                  <AssetGlyph kind={asset.kind} modality={modality} />
                                ) : (
                                  <MiniDocumentThumb
                                    title={asset.name}
                                    excerpt={asset.description}
                                    badge={modality === "presentation" ? "PPT" : "HTML"}
                                  />
                                )
                              }
                            />
                          );
                        })()
                      ) : viewMode === "grid" &&
                        (modality === "doc" || modality === "code" || modality === "table") ? (
                        <MiniDocumentThumb
                          title={asset.name}
                          excerpt={asset.description}
                          badge={formatMiniDocBadge(latest?.filename || asset.name, latest?.mime)}
                          monospace={isMonospaceDocFile(
                            latest?.filename || asset.name,
                            latest?.mime,
                          )}
                        />
                      ) : (
                        <AssetGlyph kind={asset.kind} modality={modality} />
                      )}
                    </span>

                    <span className="loom-assets-item-text">
                      <span className="loom-assets-item-name">{asset.name}</span>
                      <span className="loom-assets-item-sub">
                        {formatModalityLabelForLocale(modality, subkind, locale)}
                        {domain ? ` · ${domain}` : asset.tags[0] ? ` · #${asset.tags[0]}` : ""}
                      </span>
                    </span>
                  </button>

                  <div
                    className="loom-assets-item-actions"
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="loom-assets-action-btn"
                      title={t("添加到画布", "Add to canvas")}
                      disabled={busy}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleUseOnCanvas(asset);
                      }}
                    >
                      <Plus size={14} />
                    </button>
                    <button
                      type="button"
                      className="loom-assets-action-btn"
                      title={asset.favorite ? t("取消收藏", "Unfavorite") : t("收藏", "Favorite")}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleToggleFavorite(asset);
                      }}
                    >
                      <Star
                        size={13}
                        fill={asset.favorite ? "#f59e0b" : "none"}
                        color={asset.favorite ? "#f59e0b" : "currentColor"}
                      />
                    </button>
                    <button
                      type="button"
                      className="loom-assets-action-btn"
                      title={t("更多操作", "More actions")}
                      onClick={(event) => openMenu(event, asset)}
                    >
                      <Ellipsis size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>
                </article>
              );
            })}

        {!loading &&
        (kindTab === "design-systems"
          ? visibleDesignSystems.length === 0
          : visibleAssets.length === 0) ? (
          <div className="loom-assets-empty">
            {kindTab === "design-systems" ? (
              <Palette size={20} className="loom-assets-empty-glyph" />
            ) : (
              <Layers size={20} className="loom-assets-empty-glyph" />
            )}
            <strong>
              {kindTab === "design-systems"
                ? query
                  ? t("没有匹配的设计规范", "No matching design systems")
                  : includePresetDesignSystems
                    ? t("暂无设计规范", "No design systems")
                    : t("暂无个人设计规范", "No personal design systems")
                : query || kindTab !== "all" || activeAgentId !== "all"
                  ? t("没有匹配的资料", "No matching items")
                  : t("暂无资料", "No assets yet")}
            </strong>
            <div className="loom-assets-empty-actions">
              {kindTab === "design-systems" &&
              !includePresetDesignSystems &&
              designSystems.length > 0 ? (
                <button
                  type="button"
                  className="loom-assets-empty-link"
                  onClick={() => setIncludePresetDesignSystems(true)}
                >
                  {zh
                    ? `查看官方预设（${designSystems.length}）`
                    : `Show official presets (${designSystems.length})`}
                </button>
              ) : query || kindTab !== "all" || activeAgentId !== "all" ? (
                <button
                  type="button"
                  className="loom-assets-empty-link"
                  onClick={() => {
                    setQuery("");
                    setKindTab("all");
                    setActiveAgentId("all");
                  }}
                >
                  {t("重置筛选", "Reset filters")}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="loom-assets-empty-link"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {t("上传素材", "Upload files")}
                  </button>
                  {onSwitchToCollector ? (
                    <>
                      <span className="loom-assets-empty-dot">·</span>
                      <button
                        type="button"
                        className="loom-assets-empty-link"
                        onClick={onSwitchToCollector}
                      >
                        {t("去采集看看", "Browse & collect")}
                      </button>
                    </>
                  ) : null}
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>

      <footer className="loom-assets-footer loom-personal-footer">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => void handleUpload(event.target.files)}
        />
        <button
          type="button"
          className="loom-assets-upload-btn"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={14} />
          <span>{uploading ? t("上传中…", "Uploading…") : t("上传素材", "Upload")}</span>
        </button>
        <button
          type="button"
          className="loom-assets-secondary-icon-btn"
          title={t("新建文本资料", "New text note")}
          aria-label={t("新建文本资料", "New text note")}
          onClick={() => setShowNewTextModal(true)}
        >
          <FilePlus2 size={15} />
        </button>
      </footer>

      {menu && typeof document !== "undefined"
        ? createPortal(
            <div
              className="loom-assets-item-menu"
              role="menu"
              style={{ left: menu.left, top: menu.top }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = menu.asset;
                  setMenu(null);
                  void handleUseOnCanvas(target);
                }}
              >
                <Plus size={13} />
                {t("添加到画布", "Add to canvas")}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = menu.asset;
                  setMenu(null);
                  openEditor(target);
                }}
              >
                <Pencil size={13} />
                {t("编辑详情 / YAML", "Edit details / YAML")}
              </button>
              {menu.asset.source.url ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const url = menu.asset.source.url!;
                    setMenu(null);
                    void backend.openExternalUrl(url);
                  }}
                >
                  <ExternalLink size={13} />
                  {t("打开来源网页", "Open source URL")}
                </button>
              ) : null}
              <div className="loom-assets-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="is-danger"
                onClick={() => {
                  const target = menu.asset;
                  setMenu(null);
                  setConfirmDelete(target);
                }}
              >
                <Trash2 size={13} />
                {t("永久删除", "Delete permanently")}
              </button>
            </div>,
            document.body,
          )
        : null}

      <PersonalAssetHoverLayer
        ref={hoverLayerRef}
        locale={locale}
        backend={backend}
        resolveAgentName={agentNameOf}
        onOpenEditor={openEditor}
        onUseOnCanvas={(asset) => void handleUseOnCanvas(asset)}
        onAddDesignSystemToCanvas={(ds) => void handleAddDesignSystemToCanvas(ds)}
      />

      {bridgeModalOpen && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-assets-modal-backdrop" onClick={onCloseBridgeModal}>
              <div
                className="loom-assets-modal loom-bridge-modal"
                onClick={(e) => e.stopPropagation()}
              >
                <h3>{t("浏览器采集插件", "Browser Clipper Extension")}</h3>
                <p>
                  {bridgeStatus?.running
                    ? bridgeStatus.extensionConnected
                      ? t(
                          "插件已连接，在 Chrome 或 Edge 中选中文字或悬停图片即可直接存到这里。",
                          "Extension connected. Select text or hover images in Chrome or Edge to save here directly.",
                        )
                      : t(
                          "本机接收服务已就绪。如果你已在 Chrome / Edge 装过插件，刷新网页即可自动连上。",
                          "Local receiver ready. If you already installed the extension in Chrome or Edge, refresh the page to connect.",
                        )
                    : t("本机采集服务暂未启动。", "Local collector service is not running.")}
                </p>
                <ol className="loom-bridge-steps">
                  <li>
                    {t(
                      "打开 Chrome / Edge 扩展管理页，开启右上角「开发者模式」",
                      "Open Chrome / Edge Extensions and enable Developer mode",
                    )}
                  </li>
                  <li>
                    {t(
                      "点击「加载已解压的扩展程序」，选择下方打开的插件目录",
                      "Click Load unpacked and select the extension folder below",
                    )}
                  </li>
                  <li>
                    {t(
                      "回到任意网站选中文字或悬停图片，点「保存到 DesignPod」即可自动同步到这里",
                      "Select text or hover images on any site and click Save to DesignPod to sync here",
                    )}
                  </li>
                </ol>
                <div className="loom-assets-modal-actions">
                  <button
                    type="button"
                    onClick={() => {
                      void backend.openBrowserExtensionFolder?.().then((ok) => {
                        if (ok)
                          onNotice(
                            t("已在 Finder 中打开插件目录", "Opened extension folder in Finder"),
                          );
                      });
                    }}
                  >
                    <FolderOpen size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
                    {t("打开插件目录", "Open Extension Folder")}
                  </button>
                  <button type="button" className="is-primary" onClick={onCloseBridgeModal}>
                    {t("知道了", "Got it")}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {showNewTextModal && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-assets-modal-backdrop" onClick={() => setShowNewTextModal(false)}>
              <div
                className="loom-assets-modal loom-personal-edit-modal"
                onClick={(e) => e.stopPropagation()}
              >
                <h3>{t("新建文本资料", "New Text Note")}</h3>
                <div className="loom-personal-form">
                  <label>
                    <span>{t("名称", "Title")}</span>
                    <input
                      value={newTextName}
                      autoFocus
                      placeholder={t(
                        "例如：首页 Hero 文案参考",
                        "e.g. Hero section copy reference",
                      )}
                      onChange={(e) => setNewTextName(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>{t("正文内容", "Content")}</span>
                    <textarea
                      rows={5}
                      value={newTextBody}
                      placeholder={t(
                        "粘贴或输入要收藏的参考文案、提示词或笔记…",
                        "Paste or enter reference copy, prompts, or notes…",
                      )}
                      onChange={(e) => setNewTextBody(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>{t("标签（可选，逗号分隔）", "Tags (optional, comma-separated)")}</span>
                    <input
                      value={newTextTags}
                      placeholder={t("文案, 营销", "copy, marketing")}
                      onChange={(e) => setNewTextTags(e.target.value)}
                    />
                  </label>
                </div>
                <div className="loom-assets-modal-actions">
                  <button type="button" onClick={() => setShowNewTextModal(false)}>
                    {t("取消", "Cancel")}
                  </button>
                  <button
                    type="button"
                    className="is-primary"
                    disabled={!newTextName.trim() || !newTextBody.trim()}
                    onClick={() => void handleCreateTextAsset()}
                  >
                    {t("保存到资料库", "Save to library")}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {confirmDelete && typeof document !== "undefined"
        ? createPortal(
            <ConfirmDialog
              open
              locale={locale}
              title={zh ? `删除「${confirmDelete.name}」？` : `Delete "${confirmDelete.name}"?`}
              description={t(
                "该资料将从资料库永久移除，不影响已经复制到画布里的副本。",
                "This asset will be permanently removed from your library without affecting copies already placed on canvases.",
              )}
              confirmLabel={t("确认删除", "Delete")}
              onCancel={() => setConfirmDelete(null)}
              onConfirm={() => {
                const target = confirmDelete;
                setConfirmDelete(null);
                void backend.deletePersonalAssets?.([target.id]).then(async () => {
                  await loadAll();
                  onNotice(zh ? `已删除「${target.name}」` : `Deleted "${target.name}"`);
                });
              }}
            />,
            document.body,
          )
        : null}
    </div>
  );
}
