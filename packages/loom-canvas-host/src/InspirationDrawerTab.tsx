import {
  dispatchLoomToast,
  INSPIRATION_DRAG_MIME,
  INSPIRATION_DROP_EVENT,
  PROMPT_GALLERY_PURPOSE_BUCKETS,
  PROMPT_GALLERY_STYLE_BUCKETS,
} from "@designpod/canvas-contracts";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type {
  InspirationCanvasDragPayload,
  InspirationCanvasDropDetail,
  PromptGalleryFacetValue,
  PromptGalleryListItem,
  WebInspirationItem,
} from "@designpod/canvas-contracts/inspiration";
import {
  Bookmark,
  BookmarkPlus,
  Check,
  ChevronDown,
  Copy,
  Globe,
  Image as ImageIcon,
  LoaderCircle,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
  X,
} from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import {
  DrawerPagePrefetcher,
  resolveDrawerAmbientStyle,
  resolveDrawerGalleryImageSources,
  warmDrawerImageUrls,
} from "./inspiration-prefetch";
import { isZhLocale, pickLocaleText } from "./locale-utils";
import type { LoomCanvasBackend } from "./types";

import {
  attachInspirationReference,
  stageDrawerReference,
} from "./workspace/inspiration-reference";

export type InspirationDrawerChannel = "visual" | "web" | "dataviz" | "slides";
export type InspirationWebScope = "full-site" | "all" | "section" | "b-end" | "mobile";
export type InspirationSlidesScope = "slides" | "dataviz";

export interface InspirationDrawerTabProps {
  onStageChatAttachments?: ((files: File[]) => Promise<void>) | undefined;
  active: boolean;
  agentId: string;
  projectId?: string | undefined;
  locale?: string | null;
  backend: LoomCanvasBackend;
  onNotice: (message: string | null) => void;
  onFilesMutated?: () => void;
}

interface UnifiedInspirationCardItem {
  readonly id: string;
  readonly channel: "visual" | "web" | "dataviz" | "slides";
  readonly title: string;
  readonly subtitle: string;
  readonly thumbUrl: string;
  readonly originalUrl: string;
  readonly fallbackUrl?: string | undefined;
  readonly colorHint?: string | undefined;
  readonly hueHint?: string | undefined;
  readonly videoUrl?: string | undefined;
  readonly aspectRatioNum: number;
  readonly aspectLabel: string;
  readonly liveUrl?: string | undefined;
  readonly prompt?: string | undefined;
  readonly description?: string | undefined;
  readonly purpose?: string | undefined;
  readonly style?: string | undefined;
  readonly tags: readonly string[];
  readonly itemId?: string | undefined;
  readonly itemType?: number | undefined;
  readonly sourceLabel: string;
}

type HoverPreviewTarget =
  | { readonly kind: "media"; readonly item: UnifiedInspirationCardItem }
  | { readonly kind: "design-system"; readonly ds: DesignSystemAssetSummary };

interface HoverPreviewState {
  readonly target: HoverPreviewTarget;
  readonly left: number;
  readonly top: number;
}

interface PillFilterOption {
  readonly value: string;
  readonly label: string;
  readonly count?: number | undefined;
}

const PREVIEW_OPEN_DELAY_MS = 140;
const PREVIEW_SWITCH_DELAY_MS = 30;
const PREVIEW_HIDE_DELAY_MS = 150;
const PREVIEW_VIDEO_DELAY_MS = 180;
const PAGE_SIZE = 24;

function extensionFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  return "jpg";
}

function parseAspectInfo(
  raw: string | null | undefined,
  fallbackNum: number,
  fallbackLabel: string,
): { num: number; label: string } {
  if (!raw) return { num: fallbackNum, label: fallbackLabel };
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/);
  if (!match) return { num: fallbackNum, label: fallbackLabel };
  const w = Number.parseFloat(match[1]!);
  const h = Number.parseFloat(match[2]!);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { num: fallbackNum, label: fallbackLabel };
  }
  return {
    num: Math.min(1.85, Math.max(0.62, w / h)),
    label: `${match[1]}:${match[2]}`,
  };
}

function resolveWebAspectInfo(item: WebInspirationItem): { num: number; label: string } {
  const suffix = item.previewVideoUrl || item.videoUrl ? "MP4" : item.liveUrl ? "LIVE" : "HD";
  if (
    typeof item.imageWidth === "number" &&
    typeof item.imageHeight === "number" &&
    item.imageWidth > 0 &&
    item.imageHeight > 0
  ) {
    const raw = item.imageWidth / item.imageHeight;
    const minRatio = item.platform === "mobile" ? 0.58 : 0.72;
    const clamped = Math.min(1.85, Math.max(minRatio, raw));
    const ratioTag =
      raw < 0.72 ? "9:16" : raw < 0.92 ? "3:4" : raw < 1.15 ? "1:1" : raw < 1.48 ? "4:3" : "16:9";
    return { num: clamped, label: `${ratioTag} · ${suffix}` };
  }
  return item.platform === "mobile"
    ? { num: 0.68, label: `9:16 · ${suffix}` }
    : { num: 1.38, label: `4:3 · ${suffix}` };
}

function normalizeVisualItem(
  item: PromptGalleryListItem,
  resolveImg?: (raw: string | null | undefined) => string,
): UnifiedInspirationCardItem {
  const thumbUrl = resolveImg ? resolveImg(item.thumbnailUrl) : item.thumbnailUrl || "";
  const title = item.title?.trim() || item.prompt?.slice(0, 48).trim() || item.source;
  const aspect = parseAspectInfo(item.aspect, 0.85, "3:4");
  return {
    id: item.id,
    channel: "visual",
    title,
    subtitle: item.style || item.purpose || item.source,
    thumbUrl,
    originalUrl: item.thumbnailUrl || thumbUrl,
    colorHint: item.palette?.[0]?.hex,
    hueHint: item.hue,
    aspectRatioNum: aspect.num,
    aspectLabel: `${aspect.label} · HD`,
    prompt: item.prompt?.trim() || undefined,
    purpose: item.purpose,
    style: item.style,
    tags: item.tags,
    itemId: item.source === "jimeng" ? item.id.replace(/^jimeng:/, "") : undefined,
    itemType: item.itemType,
    sourceLabel: item.source,
  };
}

function normalizeWebOrBrandItem(
  item: WebInspirationItem,
  channel: "web" | "dataviz" | "slides",
  resolveVideo?: (raw?: string | null) => string | undefined,
): UnifiedInspirationCardItem {
  const rawVideo = item.previewVideoUrl || item.videoUrl;
  const aspect = resolveWebAspectInfo(item);
  const imgSources = resolveDrawerGalleryImageSources(item.thumbnailUrl);
  return {
    id: `${channel}:${item.id}`,
    channel,
    title: item.title || item.sourceName,
    subtitle: item.category || item.styles[0] || item.sourceName,
    thumbUrl: imgSources.primary || item.thumbnailUrl,
    originalUrl: item.thumbnailUrl,
    fallbackUrl:
      imgSources.fallback && imgSources.fallback !== imgSources.primary
        ? imgSources.fallback
        : undefined,
    colorHint: item.color,
    videoUrl: rawVideo ? (resolveVideo ? resolveVideo(rawVideo) : rawVideo) : undefined,
    aspectRatioNum: aspect.num,
    aspectLabel: aspect.label,
    liveUrl: item.liveUrl,
    description: item.description,
    style: item.styles[0],
    tags: item.tags,
    sourceLabel: item.sourceName || channel,
  };
}

function buildDesignSystemSnapshot(ds: DesignSystemAssetSummary) {
  return {
    id: ds.id,
    name: ds.name,
    description: ds.description,
    displayFont: ds.displayFont,
    bodyFont: ds.bodyFont,
    previewSwatches: ds.previewSwatches,
    ...(ds.previewTheme ? { previewTheme: ds.previewTheme } : {}),
    ...(ds.coverImageUrl ? { coverImageUrl: ds.coverImageUrl } : {}),
    ...(ds.liveUrl ? { liveUrl: ds.liveUrl } : {}),
  };
}

/**
 * Deterministic shortest-column masonry allocator.
 * Eliminates CSS Grid row-height voids AND avoids CSS multi-column reflow jumps on infinite-scroll append.
 */
export function distributeMasonryColumns<T extends { readonly aspectRatioNum: number }>(
  items: readonly T[],
  columnCount: number,
): T[][] {
  const count = Math.max(1, columnCount);
  const columns: T[][] = Array.from({ length: count }, () => []);
  const heights = new Array<number>(count).fill(0);
  for (const item of items) {
    let shortestIdx = 0;
    for (let i = 1; i < count; i += 1) {
      if (heights[i]! < heights[shortestIdx]!) shortestIdx = i;
    }
    columns[shortestIdx]!.push(item);
    // Relative height = 1 / aspectRatio + caption + gap weight
    const estHeight = 1 / Math.max(0.5, item.aspectRatioNum) + 0.24;
    heights[shortestIdx] = heights[shortestIdx]! + estHeight;
  }
  return columns;
}

/**
 * Shared drop listener registered by LoomCanvasHost entrypoints so dragging an
 * inspiration card or design system from the drawer onto the canvas creates the
 * card right at the drop coordinates.
 */
export function registerInspirationDropListener(params: {
  agentId: string;
  projectId?: string | undefined;
  locale?: string | null;
  backend: LoomCanvasBackend;
  onFilesMutated?: (() => void) | undefined;
}): () => void {
  const { agentId, projectId, locale, backend, onFilesMutated } = params;
  const zh = isZhLocale(locale);
  const handleInspirationDrop = (event: Event) => {
    const detail = (event as CustomEvent<InspirationCanvasDropDetail | undefined>).detail;
    const payload = detail?.payload;
    if (!payload || payload.projectId !== agentId) return;

    if (payload.kind === "design-system") {
      void (async () => {
        const full = backend.getDesignSystem
          ? await backend.getDesignSystem(payload.designSystemId).catch(() => null)
          : null;
        window.dispatchEvent(
          new CustomEvent("loom:browser-spawn-design-system", {
            detail: {
              designSystemId: payload.designSystemId,
              title: payload.name,
              markdown: full?.markdown ?? "",
              snapshot: {
                id: payload.designSystemId,
                name: payload.name,
                description: payload.description ?? "",
                displayFont: payload.displayFont ?? "",
                bodyFont: payload.bodyFont ?? "",
                previewSwatches: payload.previewSwatches ?? [],
                ...(payload.previewTheme ? { previewTheme: payload.previewTheme } : {}),
                ...(payload.coverImageUrl ? { coverImageUrl: payload.coverImageUrl } : {}),
                ...(payload.liveUrl ? { liveUrl: payload.liveUrl } : {}),
              },
              x: detail.x,
              y: detail.y,
            },
          }),
        );
        dispatchLoomToast({
          tone: "success",
          message: zh
            ? `已将设计规范「${payload.name}」放到画布`
            : `Placed design system "${payload.name}" on canvas`,
        });
      })();
      return;
    }

    if (!backend.addInspirationToCanvas) return;
    void backend
      .addInspirationToCanvas({
        agentId,
        projectId,
        url: payload.url,
        fallbackUrl: payload.fallbackUrl,
        cardKind: payload.cardKind,
        browserUrl: payload.browserUrl,
        itemId: payload.itemId,
        itemType: payload.itemType,
        title: payload.title,
        prompt: payload.prompt,
        source: payload.source,
        x: detail.x,
        y: detail.y,
      })
      .then(() => {
        onFilesMutated?.();
        window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now"));
        dispatchLoomToast({
          tone: "success",
          message: zh ? `已将「${payload.title}」放到画布` : `Placed "${payload.title}" on canvas`,
        });
      })
      .catch((err) => {
        dispatchLoomToast({
          tone: "error",
          message:
            err instanceof Error ? err.message : zh ? "放到画布失败" : "Failed to add to canvas",
        });
      });
  };
  window.addEventListener(INSPIRATION_DROP_EVENT, handleInspirationDrop);
  return () => window.removeEventListener(INSPIRATION_DROP_EVENT, handleInspirationDrop);
}

/**
 * Ethereal Mist Tag-Cloud Filter Popover: replaces narrow vertical dropdown lists
 * with a clean multi-column pill cloud that fits all categories/styles at a glance.
 */
const InspirationFilterPopover = React.memo(function InspirationFilterPopover({
  label,
  value,
  defaultValue = "all",
  options,
  resetLabel,
  onChange,
  ariaLabel,
  testId,
}: {
  label: string;
  value: string;
  defaultValue?: string;
  options: readonly PillFilterOption[];
  resetLabel: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  testId?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [pos, setPos] = React.useState<{ left: number; top: number; width: number }>({
    left: 0,
    top: 0,
    width: 286,
  });
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  const selected = options.find((opt) => opt.value === value) ?? options[0];
  const isActive = value !== defaultValue;

  const updatePos = React.useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const sidebar = el.closest<HTMLElement>(".loom-assets-sidebar");
    const sidebarRect = sidebar?.getBoundingClientRect();
    const panelWidth = Math.min(312, Math.max(264, (sidebarRect?.width ?? 304) - 16));
    const preferredLeft = sidebarRect ? sidebarRect.left + 8 : rect.left;
    const left = Math.max(8, Math.min(preferredLeft, window.innerWidth - panelWidth - 8));
    const estHeight = 280;
    const top =
      rect.bottom + 6 + estHeight > window.innerHeight
        ? Math.max(8, rect.top - estHeight - 6)
        : rect.bottom + 6;
    setPos({ left, top, width: panelWidth });
  }, []);

  React.useEffect(() => {
    if (!open) return;
    updatePos();
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onViewport = () => setOpen(false);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onViewport);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewport);
    };
  }, [open, updatePos]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`loom-filter-trigger${open ? " is-open" : ""}${isActive ? " is-active" : ""}`}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid={testId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="loom-filter-trigger-label">{selected?.label ?? label}</span>
        <ChevronDown size={11} className="loom-filter-trigger-chevron" aria-hidden="true" />
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              className="loom-insp-filter-popover"
              role="dialog"
              aria-label={ariaLabel}
              style={{ left: pos.left, top: pos.top, width: pos.width }}
            >
              <div className="loom-insp-filter-popover-head">
                <span>{label}</span>
                {isActive ? (
                  <button
                    type="button"
                    className="loom-insp-filter-reset"
                    onClick={() => {
                      onChange(defaultValue);
                      setOpen(false);
                    }}
                  >
                    {resetLabel}
                  </button>
                ) : null}
              </div>
              <div className="loom-insp-filter-cloud">
                {options.map((opt) => {
                  const activeOpt = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      className={`loom-insp-filter-chip${activeOpt ? " is-active" : ""}`}
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                      }}
                    >
                      <span>{opt.label}</span>
                      {typeof opt.count === "number" && opt.count > 0 ? (
                        <span className="loom-insp-filter-chip-count">{opt.count}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
});

const InspirationMediaCard = React.memo(function InspirationMediaCard({
  item,
  agentId,
  busy,
  isBroken,
  canSaveToLibrary,
  t,
  onBroken,
  onAddToCanvas,
  onCiteToAi,
  onSaveToLibrary,
  onShowPreview,
  onHidePreview,
  onClearPreview,
}: {
  item: UnifiedInspirationCardItem;
  agentId: string;
  busy: boolean;
  isBroken: boolean;
  canSaveToLibrary: boolean;
  t: (zhText: string, enText: string) => string;
  onBroken: (id: string) => void;
  onAddToCanvas: (item: UnifiedInspirationCardItem, cardKind?: "image" | "browser") => void;
  onCiteToAi: (item: UnifiedInspirationCardItem) => void;
  onSaveToLibrary: (item: UnifiedInspirationCardItem) => void;
  onShowPreview: (target: HoverPreviewTarget, anchor: HTMLElement) => void;
  onHidePreview: () => void;
  onClearPreview: () => void;
}) {
  const [loaded, setLoaded] = React.useState(false);
  const [useFallback, setUseFallback] = React.useState(false);
  const imgRef = React.useRef<HTMLImageElement | null>(null);
  const activeSrc = useFallback && item.fallbackUrl ? item.fallbackUrl : item.thumbUrl;
  const ambientStyle = React.useMemo(
    () => resolveDrawerAmbientStyle(item.colorHint, item.hueHint),
    [item.colorHint, item.hueHint],
  );

  React.useEffect(() => {
    setUseFallback(false);
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [item.thumbUrl]);

  return (
    <article
      className={`loom-insp-card${busy ? " is-busy" : ""}`}
      data-testid={`inspiration-card-${item.id}`}
      draggable
      onDragStart={(event) => {
        onClearPreview();
        event.dataTransfer.effectAllowed = "copy";
        const payload: InspirationCanvasDragPayload = {
          kind: "media",
          projectId: agentId,
          url: item.originalUrl,
          ...(item.fallbackUrl ? { fallbackUrl: item.fallbackUrl } : {}),
          cardKind: "image",
          ...(item.liveUrl ? { browserUrl: item.liveUrl } : {}),
          ...(item.itemId ? { itemId: item.itemId } : {}),
          ...(item.itemType !== undefined ? { itemType: item.itemType } : {}),
          title: item.title,
          ...(item.prompt || item.description ? { prompt: item.prompt || item.description } : {}),
          source: item.sourceLabel,
        };
        event.dataTransfer.setData(INSPIRATION_DRAG_MIME, JSON.stringify(payload));
        event.dataTransfer.setData("text/plain", item.title);
      }}
      onMouseEnter={(e) => onShowPreview({ kind: "media", item }, e.currentTarget)}
      onMouseLeave={onHidePreview}
      onClick={() => onAddToCanvas(item, "image")}
    >
      <div
        className="loom-insp-card-media"
        style={{ aspectRatio: String(item.aspectRatioNum), ...ambientStyle }}
      >
        {!isBroken && !loaded ? (
          <div className="loom-insp-card-shimmer" aria-hidden="true" />
        ) : null}
        {isBroken ? (
          <div className="loom-insp-card-fallback">
            <ImageIcon size={18} strokeWidth={1.5} />
          </div>
        ) : (
          <img
            ref={imgRef}
            src={activeSrc}
            alt={item.title}
            loading="lazy"
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            className={loaded ? "is-loaded" : undefined}
            onLoad={() => setLoaded(true)}
            onError={() => {
              if (!useFallback && item.fallbackUrl && item.fallbackUrl !== item.thumbUrl) {
                setUseFallback(true);
                return;
              }
              setLoaded(true);
              onBroken(item.id);
            }}
          />
        )}

        {item.videoUrl ? (
          <span className="loom-insp-video-badge" aria-hidden="true">
            <Play size={10} fill="currentColor" />
          </span>
        ) : null}

        {busy ? (
          <div className="loom-insp-card-busy" aria-hidden="true">
            <LoaderCircle size={18} className="is-spinning" />
          </div>
        ) : (
          <div
            className="loom-insp-card-actions"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {item.channel === "web" && item.liveUrl && /^https?:\/\//i.test(item.liveUrl) ? (
              <button
                type="button"
                className="loom-insp-action-btn"
                title={t("以网页卡放到画布", "Add live webpage card")}
                aria-label={t("以网页卡放到画布", "Add live webpage card")}
                onClick={() => onAddToCanvas(item, "browser")}
              >
                <Globe size={12.5} />
              </button>
            ) : null}
            <button
              type="button"
              className="loom-insp-action-btn"
              title={t("引用给 AI", "Cite in chat")}
              aria-label={t("引用给 AI", "Cite in chat")}
              onClick={() => onCiteToAi(item)}
            >
              <Sparkles size={12.5} />
            </button>
            {canSaveToLibrary ? (
              <button
                type="button"
                className="loom-insp-action-btn"
                title={t("存到资料库", "Save to library")}
                aria-label={t("存到资料库", "Save to library")}
                onClick={() => onSaveToLibrary(item)}
              >
                <BookmarkPlus size={12.5} />
              </button>
            ) : null}
            <button
              type="button"
              className="loom-insp-action-btn is-primary"
              title={t("放到画布并定位", "Add to canvas")}
              aria-label={t("放到画布并定位", "Add to canvas")}
              onClick={() => onAddToCanvas(item, "image")}
            >
              <Plus size={13} />
            </button>
          </div>
        )}
      </div>
      <div className="loom-insp-card-caption">
        <span className="loom-insp-card-title">{item.title}</span>
      </div>
    </article>
  );
});

const InspirationDesignSystemCard = React.memo(function InspirationDesignSystemCard({
  ds,
  agentId,
  busy,
  t,
  onAddToCanvas,
  onCiteToAi,
  onShowPreview,
  onHidePreview,
  onClearPreview,
}: {
  ds: DesignSystemAssetSummary;
  agentId: string;
  busy: boolean;
  t: (zhText: string, enText: string) => string;
  onAddToCanvas: (ds: DesignSystemAssetSummary) => void;
  onCiteToAi: (ds: DesignSystemAssetSummary) => void;
  onShowPreview: (target: HoverPreviewTarget, anchor: HTMLElement) => void;
  onHidePreview: () => void;
  onClearPreview: () => void;
}) {
  const dots = ds.previewTheme?.dots?.length
    ? ds.previewTheme.dots.slice(0, 5)
    : ds.previewSwatches.slice(0, 5).map((s) => s.value);
  const bg = ds.previewTheme?.background || "var(--openbot-bg-grouped)";
  const coverSources = React.useMemo(
    () => resolveDrawerGalleryImageSources(ds.coverImageUrl, { allowDirectCdn: ds.isPreset }),
    [ds.coverImageUrl, ds.isPreset],
  );
  const [useFallbackCover, setUseFallbackCover] = React.useState(false);
  const coverSrc = useFallbackCover ? coverSources.fallback : coverSources.primary;

  React.useEffect(() => {
    setUseFallbackCover(false);
  }, [coverSources.primary]);

  return (
    <article
      className={`loom-insp-ds-card${busy ? " is-busy" : ""}`}
      data-testid={`inspiration-card-${ds.id}`}
      draggable
      onDragStart={(event) => {
        onClearPreview();
        event.dataTransfer.effectAllowed = "copy";
        const payload: InspirationCanvasDragPayload = {
          kind: "design-system",
          projectId: agentId,
          designSystemId: ds.id,
          name: ds.name,
          description: ds.description,
          displayFont: ds.displayFont,
          bodyFont: ds.bodyFont,
          previewSwatches: ds.previewSwatches,
          previewTheme: ds.previewTheme,
          coverImageUrl: ds.coverImageUrl,
          liveUrl: ds.liveUrl,
        };
        event.dataTransfer.setData(INSPIRATION_DRAG_MIME, JSON.stringify(payload));
        event.dataTransfer.setData("text/plain", ds.name);
      }}
      onMouseEnter={(e) => onShowPreview({ kind: "design-system", ds }, e.currentTarget)}
      onMouseLeave={onHidePreview}
      onClick={() => onAddToCanvas(ds)}
    >
      <div className="loom-insp-ds-swatch-bar" style={{ background: bg }}>
        {coverSrc ? (
          <img
            src={coverSrc}
            alt={ds.name}
            draggable={false}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => {
              if (
                !useFallbackCover &&
                coverSources.fallback &&
                coverSources.fallback !== coverSources.primary
              ) {
                setUseFallbackCover(true);
              }
            }}
          />
        ) : (
          <div className="loom-insp-ds-dots">
            {dots.map((color, idx) => (
              <span key={`${color}-${idx}`} style={{ background: color }} />
            ))}
          </div>
        )}
      </div>
      <div className="loom-insp-ds-body">
        <div className="loom-insp-ds-title">{ds.name}</div>
        <div className="loom-insp-ds-meta">
          {ds.isPreset ? t("官方预设", "Preset") : t("自定义", "Custom")}
          {ds.displayFont ? ` · ${ds.displayFont}` : ""}
        </div>
      </div>
      <div className="loom-insp-ds-actions" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="loom-assets-action-btn"
          title={t("引用给 AI", "Cite in chat")}
          aria-label={t("引用给 AI", "Cite in chat")}
          onClick={() => onCiteToAi(ds)}
        >
          <Sparkles size={13} />
        </button>
        <button
          type="button"
          className="loom-assets-action-btn"
          title={t("放到画布并定位", "Add to canvas")}
          aria-label={t("放到画布并定位", "Add to canvas")}
          disabled={busy}
          onClick={() => onAddToCanvas(ds)}
        >
          {busy ? <LoaderCircle size={13} className="is-spinning" /> : <Plus size={14} />}
        </button>
      </div>
    </article>
  );
});

interface InspirationHoverLayerHandle {
  show: (target: HoverPreviewTarget, anchor: HTMLElement) => void;
  hide: () => void;
  clear: () => void;
  setScrolling: (active: boolean) => void;
}

const InspirationHoverLayer = React.memo(
  React.forwardRef<
    InspirationHoverLayerHandle,
    {
      canSaveToLibrary: boolean;
      bookmarkedIds: ReadonlySet<string>;
      t: (zhText: string, enText: string) => string;
      onAddMediaToCanvas: (
        item: UnifiedInspirationCardItem,
        cardKind?: "image" | "browser",
      ) => void;
      onSaveMediaToLibrary: (item: UnifiedInspirationCardItem) => void;
      onCiteMediaToAi: (item: UnifiedInspirationCardItem) => void;
      onAddDesignSystemToCanvas: (ds: DesignSystemAssetSummary) => void;
      onCiteDesignSystemToAi: (ds: DesignSystemAssetSummary) => void;
    }
  >(function InspirationHoverLayer(
    {
      canSaveToLibrary,
      bookmarkedIds,
      t,
      onAddMediaToCanvas,
      onSaveMediaToLibrary,
      onCiteMediaToAi,
      onAddDesignSystemToCanvas,
      onCiteDesignSystemToAi,
    },
    ref,
  ) {
    const [hoverPreview, setHoverPreview] = React.useState<HoverPreviewState | null>(null);
    const [copiedId, setCopiedId] = React.useState<string | null>(null);
    const [videoReadyId, setVideoReadyId] = React.useState<string | null>(null);

    const openRef = React.useRef(false);
    openRef.current = hoverPreview !== null;
    const scrollingRef = React.useRef(false);
    const showTimerRef = React.useRef<number | null>(null);
    const hideTimerRef = React.useRef<number | null>(null);
    const copiedTimerRef = React.useRef<number | null>(null);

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

    React.useEffect(() => {
      return () => {
        clearTimers();
        if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      };
    }, [clearTimers]);

    // Defer remote MP4 decoding until cursor rests on the card so sweeping never stalls GPU/network.
    const activeMediaId =
      hoverPreview?.target.kind === "media" && hoverPreview.target.item.videoUrl
        ? hoverPreview.target.item.id
        : null;
    React.useEffect(() => {
      if (!activeMediaId) {
        setVideoReadyId(null);
        return;
      }
      setVideoReadyId(null);
      const timer = window.setTimeout(() => {
        setVideoReadyId(activeMediaId);
      }, PREVIEW_VIDEO_DELAY_MS);
      return () => window.clearTimeout(timer);
    }, [activeMediaId]);

    const scheduleHide = React.useCallback(() => {
      clearTimers();
      hideTimerRef.current = window.setTimeout(() => {
        setHoverPreview(null);
      }, PREVIEW_HIDE_DELAY_MS);
    }, [clearTimers]);

    React.useImperativeHandle(
      ref,
      () => ({
        show(target, anchor) {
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
            const previewHeight = 420;
            const left =
              anchorRight + 12 + previewWidth <= window.innerWidth
                ? anchorRight + 12
                : Math.max(12, anchorLeft - previewWidth - 12);
            const top = Math.min(
              Math.max(12, rect.top - 16),
              Math.max(12, window.innerHeight - previewHeight - 12),
            );
            setHoverPreview({ target, left, top });
          }, delay);
        },
        hide() {
          scheduleHide();
        },
        clear() {
          clearTimers();
          setHoverPreview(null);
        },
        setScrolling(active) {
          scrollingRef.current = active;
          if (active) {
            clearTimers();
            setHoverPreview(null);
          }
        },
      }),
      [clearTimers, scheduleHide],
    );

    const handleCopyPrompt = React.useCallback((item: UnifiedInspirationCardItem) => {
      const text = item.prompt || item.description || item.title;
      if (!text) return;
      void navigator.clipboard?.writeText(text).catch(() => undefined);
      setCopiedId(item.id);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedId((cur) => (cur === item.id ? null : cur));
      }, 1400);
    }, []);

    if (!hoverPreview || typeof document === "undefined") return null;

    return createPortal(
      hoverPreview.target.kind === "media"
        ? (() => {
            const item = hoverPreview.target.item;
            const isSaved = bookmarkedIds.has(item.id);
            const isCopied = copiedId === item.id;
            const showVideo = Boolean(item.videoUrl) && videoReadyId === item.id;
            const secondaryTag =
              item.tags[0] ||
              item.style ||
              (item.prompt
                ? t("提示词", "Prompt")
                : item.liveUrl
                  ? t("实时网页", "Live site")
                  : "");
            const copyText = item.prompt || item.description;
            return (
              <article
                className="loom-insp-hover-card"
                data-testid="loom-insp-hover-card"
                style={{ left: hoverPreview.left, top: hoverPreview.top }}
                onMouseEnter={clearTimers}
                onMouseLeave={scheduleHide}
              >
                <div className="loom-insp-hover-media-wrap">
                  <div className="loom-insp-hover-media">
                    {showVideo && item.videoUrl ? (
                      <video
                        src={item.videoUrl}
                        poster={item.thumbUrl}
                        autoPlay
                        muted
                        loop
                        playsInline
                      />
                    ) : (
                      <img src={item.thumbUrl} alt={item.title} referrerPolicy="no-referrer" />
                    )}
                    <div className="loom-insp-hover-scrim" aria-hidden="true" />
                    {item.subtitle ? (
                      <div className="loom-insp-hover-cat-pill">
                        <span className="loom-insp-dot is-apricot" aria-hidden="true" />
                        <span>{item.subtitle}</span>
                      </div>
                    ) : null}
                    <div className="loom-insp-hover-spec-pill">{item.aspectLabel}</div>
                  </div>
                </div>

                <div className="loom-insp-hover-body">
                  <div className="loom-insp-hover-header">
                    <h3 className="loom-insp-hover-title">{item.title}</h3>
                    <div className="loom-insp-hover-pills">
                      <span className="loom-insp-hover-source-pill">
                        <span className="loom-insp-dot is-lavender" aria-hidden="true" />
                        <span>{item.sourceLabel}</span>
                      </span>
                      {secondaryTag ? (
                        <span className="loom-insp-hover-tag-pill">{secondaryTag}</span>
                      ) : null}
                    </div>
                  </div>

                  {copyText ? <p className="loom-insp-hover-desc">{copyText}</p> : null}

                  <div className="loom-insp-hover-footer">
                    <div className="loom-insp-hover-footer-left">
                      {canSaveToLibrary ? (
                        <button
                          type="button"
                          className={`loom-insp-hover-icon-btn${isSaved ? " is-active" : ""}`}
                          title={t("收藏到资料库", "Save to library")}
                          aria-label={t("收藏到资料库", "Save to library")}
                          onClick={() => onSaveMediaToLibrary(item)}
                        >
                          {isSaved ? (
                            <Bookmark size={15} fill="currentColor" />
                          ) : (
                            <BookmarkPlus size={15} />
                          )}
                        </button>
                      ) : null}
                      {item.prompt ? (
                        <button
                          type="button"
                          className="loom-insp-hover-ghost-btn"
                          onClick={() => handleCopyPrompt(item)}
                        >
                          {isCopied ? <Check size={13.5} /> : <Copy size={13.5} />}
                          <span>
                            {isCopied ? t("已复制", "Copied") : t("复制提示词", "Copy prompt")}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="loom-insp-hover-ghost-btn"
                          onClick={() => onCiteMediaToAi(item)}
                        >
                          <Sparkles size={13.5} />
                          <span>{t("引用给 AI", "Cite to AI")}</span>
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      className="loom-insp-hover-primary-btn"
                      onClick={() => onAddMediaToCanvas(item, "image")}
                    >
                      <Plus size={14} />
                      <span>{t("放入画布", "Add to canvas")}</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })()
        : (() => {
            const ds = hoverPreview.target.ds;
            const theme = ds.previewTheme;
            const swatches = ds.previewSwatches.slice(0, 6);
            const dots = theme?.dots?.length
              ? theme.dots.slice(0, 5)
              : swatches.map((s) => s.value);
            return (
              <article
                className="loom-insp-hover-card"
                data-testid="loom-insp-hover-ds-card"
                style={{ left: hoverPreview.left, top: hoverPreview.top }}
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
                        <span>
                          {ds.isPreset ? t("官方预设", "Preset") : t("自定义规范", "Custom")}
                        </span>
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
                          {ds.bodyFont && ds.bodyFont !== ds.displayFont ? ` / ${ds.bodyFont}` : ""}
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
                      {ds.tags[0] ? (
                        <span className="loom-insp-hover-tag-pill">{ds.tags[0]}</span>
                      ) : null}
                      {typeof ds.auditScore === "number" && !ds.coverImageUrl ? (
                        <span className="loom-insp-hover-tag-pill">{ds.auditScore} 分</span>
                      ) : null}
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
                          <span
                            className="loom-insp-hover-swatch-dot"
                            style={{ background: sw.value }}
                          />
                          <span>{sw.value}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {ds.description ? <p className="loom-insp-hover-desc">{ds.description}</p> : null}

                  <div className="loom-insp-hover-footer">
                    <div className="loom-insp-hover-footer-left">
                      <button
                        type="button"
                        className="loom-insp-hover-ghost-btn"
                        onClick={() => onCiteDesignSystemToAi(ds)}
                      >
                        <Sparkles size={13.5} />
                        <span>{t("引用给 AI", "Cite to AI")}</span>
                      </button>
                    </div>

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
              </article>
            );
          })(),
      document.body,
    );
  }),
);

export function InspirationDrawerTab({
  active,
  agentId,
  projectId,
  locale,
  backend,
  onNotice,
  onStageChatAttachments,
  onFilesMutated,
}: InspirationDrawerTabProps) {
  const zh = isZhLocale(locale);
  const t = React.useCallback(
    (zhText: string, enText: string) => pickLocaleText(locale, zhText, enText),
    [locale],
  );

  const hasDesignSystemsBackend = Boolean(backend.searchDesignSystems || backend.listDesignSystems);
  const [visualEnabled, setVisualEnabled] = React.useState<boolean | null>(() =>
    backend.searchInspirationGallery ? null : false,
  );
  const [channel, setChannel] = React.useState<InspirationDrawerChannel>(() => {
    if (backend.searchInspirationGallery) return "visual";
    if (backend.searchWebInspiration || hasDesignSystemsBackend) return "web";
    return "slides";
  });

  const [query, setQuery] = React.useState("");
  const [debouncedQuery, setDebouncedQuery] = React.useState("");
  const [seed, setSeed] = React.useState<number>(() => Math.floor(Math.random() * 100000));

  // Channel filters — under "web", Design Systems live inside the "full-site" scope (matching outer Inspiration Hub)
  const defaultWebScope: InspirationWebScope = hasDesignSystemsBackend ? "full-site" : "all";
  const defaultSlidesScope: InspirationSlidesScope = backend.searchSlidesInspiration
    ? "slides"
    : "dataviz";
  const [visualPurpose, setVisualPurpose] = React.useState<string>("all");
  const [visualStyle, setVisualStyle] = React.useState<string>("all");
  const [webScope, setWebScope] = React.useState<InspirationWebScope>(defaultWebScope);
  const [webCategory, setWebCategory] = React.useState<string>("all");
  const [webStyle, setWebStyle] = React.useState<string>("all");
  const [slidesScope, setSlidesScope] = React.useState<InspirationSlidesScope>(defaultSlidesScope);
  const [datavizCategory, setDatavizCategory] = React.useState<string>("all");
  const [datavizStyle, setDatavizStyle] = React.useState<string>("all");
  const [slidesCategory, setSlidesCategory] = React.useState<string>("all");
  const [slidesStyle, setSlidesStyle] = React.useState<string>("all");
  const [dsScope, setDsScope] = React.useState<"all" | "preset" | "custom">("all");
  const isDesignSystemMode =
    channel === "web" && webScope === "full-site" && hasDesignSystemsBackend;
  const isDatavizFeed =
    channel === "dataviz" || (channel === "slides" && slidesScope === "dataviz");
  const isSlidesFeed = channel === "slides" && slidesScope === "slides";

  // Feed state
  const [items, setItems] = React.useState<UnifiedInspirationCardItem[]>([]);
  const [totalCount, setTotalCount] = React.useState<number | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [webHasMore, setWebHasMore] = React.useState(false);

  const [visualPurposes, setVisualPurposes] = React.useState<readonly PromptGalleryFacetValue[]>(
    () => PROMPT_GALLERY_PURPOSE_BUCKETS.map((value) => ({ value, count: 0 })),
  );
  const [visualStyles, setVisualStyles] = React.useState<readonly PromptGalleryFacetValue[]>(() =>
    PROMPT_GALLERY_STYLE_BUCKETS.map((value) => ({ value, count: 0 })),
  );
  const [webCategories, setWebCategories] = React.useState<readonly PromptGalleryFacetValue[]>([]);
  const [webStyles, setWebStyles] = React.useState<readonly PromptGalleryFacetValue[]>([]);
  const [datavizCategories, setDatavizCategories] = React.useState<
    readonly PromptGalleryFacetValue[]
  >([]);
  const [datavizStyles, setDatavizStyles] = React.useState<readonly PromptGalleryFacetValue[]>([]);
  const [slidesCategories, setSlidesCategories] = React.useState<
    readonly PromptGalleryFacetValue[]
  >([]);
  const [slidesStyles, setSlidesStyles] = React.useState<readonly PromptGalleryFacetValue[]>([]);

  const [designSystems, setDesignSystems] = React.useState<readonly DesignSystemAssetSummary[]>([]);
  const [dsLoaded, setDsLoaded] = React.useState(false);
  const [dsRefreshSeq, setDsRefreshSeq] = React.useState(0);
  const [dsTotal, setDsTotal] = React.useState<number>(0);
  const [dsCatalogTotal, setDsCatalogTotal] = React.useState<number>(0);
  const [dsHasMore, setDsHasMore] = React.useState<boolean>(false);
  const dsLengthRef = React.useRef(0);
  dsLengthRef.current = designSystems.length;
  const dsLoadedRef = React.useRef(false);
  dsLoadedRef.current = dsLoaded;

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [bookmarkedIds, setBookmarkedIds] = React.useState<Set<string>>(() => new Set());
  const [brokenImages, setBrokenImages] = React.useState<Set<string>>(() => new Set());
  const [columnCount, setColumnCount] = React.useState<number>(2);

  const hoverLayerRef = React.useRef<InspirationHoverLayerHandle>(null);
  const scrollElRef = React.useRef<HTMLDivElement>(null);
  const sentinelRef = React.useRef<HTMLDivElement>(null);
  const reqSeqRef = React.useRef(0);
  const loadingMoreRef = React.useRef(false);
  const itemsLengthRef = React.useRef(0);
  itemsLengthRef.current = items.length;
  const nextCursorRef = React.useRef<string | null>(null);
  nextCursorRef.current = nextCursor;
  const prefetcherRef = React.useRef<DrawerPagePrefetcher<unknown> | null>(null);
  if (!prefetcherRef.current) {
    prefetcherRef.current = new DrawerPagePrefetcher<unknown>();
  }

  const scrollIdleTimer = React.useRef<number | null>(null);

  const clearPreviewNow = React.useCallback(() => {
    hoverLayerRef.current?.clear();
  }, []);

  React.useEffect(() => {
    return () => {
      if (scrollIdleTimer.current !== null) window.clearTimeout(scrollIdleTimer.current);
      prefetcherRef.current?.clear();
    };
  }, []);

  // Responsive column count via ResizeObserver (2 cols < 440px, 3 cols >= 440px), synced before paint
  React.useLayoutEffect(() => {
    const el = scrollElRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const syncCols = (width: number) => {
      if (width <= 0) return;
      const next = width >= 440 ? 3 : 2;
      setColumnCount((prev) => (prev === next ? prev : next));
    };
    syncCols(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width ?? el.clientWidth;
      syncCols(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);

  // Debounce search input
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Capability check (StrictMode-safe)
  React.useEffect(() => {
    if (!active || visualEnabled !== null) return;
    if (!backend.searchInspirationGallery) {
      setVisualEnabled(false);
      return;
    }
    if (!backend.getInspirationCapabilities) {
      setVisualEnabled(true);
      return;
    }
    let cancelled = false;
    void backend
      .getInspirationCapabilities()
      .then((cap) => {
        if (cancelled) return;
        const enabled = Boolean(cap?.visualGalleryEnabled);
        setVisualEnabled(enabled);
        if (!enabled) {
          setChannel((cur) => {
            if (cur !== "visual") return cur;
            if (backend.searchWebInspiration || hasDesignSystemsBackend) return "web";
            return "slides";
          });
        }
      })
      .catch(() => {
        if (!cancelled) setVisualEnabled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [active, backend, visualEnabled]);

  const availableChannels = React.useMemo(() => {
    const list: { id: InspirationDrawerChannel; label: string }[] = [];
    if (backend.searchInspirationGallery && visualEnabled !== false) {
      list.push({ id: "visual", label: t("视觉", "Visual") });
    }
    if (backend.searchWebInspiration || hasDesignSystemsBackend) {
      list.push({ id: "web", label: t("UI 网页", "UI Web") });
    }
    if (backend.searchSlidesInspiration || backend.searchDatavizInspiration) {
      list.push({ id: "slides", label: t("演示", "Presentations") });
    }
    return list;
  }, [backend, t, visualEnabled]);

  const slidesScopeOptions = React.useMemo<readonly PillFilterOption[]>(() => {
    const opts: PillFilterOption[] = [];
    if (backend.searchSlidesInspiration) {
      opts.push({ value: "slides", label: t("演示页", "Slides") });
    }
    if (backend.searchDatavizInspiration) {
      opts.push({ value: "dataviz", label: t("图表与架构图", "Charts & Diagrams") });
    }
    return opts;
  }, [backend.searchDatavizInspiration, backend.searchSlidesInspiration, t]);

  const webScopeOptions = React.useMemo<readonly PillFilterOption[]>(() => {
    const opts: PillFilterOption[] = [];
    if (hasDesignSystemsBackend) {
      opts.push({
        value: "full-site",
        label: t("整站规范", "Full Site & Systems"),
        count: dsLoaded ? dsCatalogTotal || designSystems.length : undefined,
      });
    }
    if (backend.searchWebInspiration) {
      opts.push(
        { value: "all", label: t("全部界面", "All UI") },
        { value: "b-end", label: t("桌面应用", "Desktop Apps") },
        { value: "mobile", label: t("移动应用", "Mobile Apps") },
        { value: "section", label: t("网站区块", "Web Sections") },
      );
    }
    return opts;
  }, [
    backend.searchWebInspiration,
    designSystems.length,
    dsCatalogTotal,
    dsLoaded,
    hasDesignSystemsBackend,
    t,
  ]);

  React.useEffect(() => {
    if (availableChannels.length === 0) return;
    if (!availableChannels.some((c) => c.id === channel)) {
      setChannel(availableChannels[0]!.id);
    }
  }, [availableChannels, channel]);

  // Fetch visual gallery facets once when visual channel activates
  React.useEffect(() => {
    if (!active || channel !== "visual" || !backend.getInspirationGalleryFacets) return;
    let cancelled = false;
    void backend
      .getInspirationGalleryFacets({})
      .then((facets) => {
        if (cancelled) return;
        if (facets.purposes?.length) setVisualPurposes(facets.purposes);
        if (facets.styles?.length) setVisualStyles(facets.styles);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [active, backend, channel]);

  React.useEffect(() => {
    const onUpdated = () => {
      setDsLoaded(false);
      setDsRefreshSeq((prev) => prev + 1);
    };
    window.addEventListener("loom:design-systems-updated", onUpdated);
    return () => window.removeEventListener("loom:design-systems-updated", onUpdated);
  }, []);

  const loadFeed = React.useCallback(
    async (mode: "replace" | "append") => {
      if (!active) return;

      if (isDesignSystemMode) {
        if (backend.searchDesignSystems) {
          const dsQueryKey = JSON.stringify({
            kind: "ds",
            scope: dsScope,
            q: debouncedQuery,
          });
          if (mode === "append") {
            if (loadingMoreRef.current) return;
            loadingMoreRef.current = true;
            setLoadingMore(true);
          } else {
            prefetcherRef.current?.clear();
            loadingMoreRef.current = false;
            setLoadingMore(false);
            setLoading(true);
            setErrorMsg(null);
          }
          const seq = mode === "replace" ? ++reqSeqRef.current : reqSeqRef.current;
          const offset = mode === "append" ? dsLengthRef.current : 0;
          const apiScope =
            dsScope === "custom" ? "library" : dsScope === "preset" ? "market" : "all";
          const fetchDsPage = (pageOffset: number) =>
            backend.searchDesignSystems!({
              scope: apiScope,
              ...(debouncedQuery ? { q: debouncedQuery } : {}),
              offset: pageOffset,
              limit: PAGE_SIZE,
              includeCounts: false,
            });
          try {
            const res =
              mode === "append"
                ? ((await prefetcherRef.current!.consumeOrFetch(dsQueryKey, String(offset), () =>
                    fetchDsPage(offset),
                  )) as Awaited<ReturnType<typeof fetchDsPage>>)
                : await fetchDsPage(0);
            if (reqSeqRef.current !== seq) return;
            const prevIds = mode === "append" ? new Set(designSystems.map((x) => x.id)) : null;
            const freshCount =
              mode === "append"
                ? res.items.filter((x) => !prevIds?.has(x.id)).length
                : res.items.length;
            const nextLength = mode === "append" ? offset + freshCount : res.items.length;
            setDesignSystems((prev) => {
              if (mode !== "append") return res.items;
              const seen = new Set(prev.map((x) => x.id));
              const fresh = res.items.filter((x) => !seen.has(x.id));
              return fresh.length > 0 ? [...prev, ...fresh] : prev;
            });
            setDsLoaded(true);
            setDsTotal(res.total);
            setDsCatalogTotal(res.catalogTotal);
            const moreAvailable = res.hasMore && res.items.length > 0;
            setDsHasMore(moreAvailable);
            if (moreAvailable && freshCount > 0) {
              prefetcherRef.current?.prefetch(
                dsQueryKey,
                String(nextLength),
                () => fetchDsPage(nextLength),
                (nextPage) => {
                  const typed = nextPage as Awaited<ReturnType<typeof fetchDsPage>>;
                  warmDrawerImageUrls(
                    typed.items.map(
                      (it) =>
                        resolveDrawerGalleryImageSources(it.coverImageUrl, {
                          allowDirectCdn: it.isPreset,
                        }).primary,
                    ),
                  );
                },
              );
            }
          } catch (err) {
            if (reqSeqRef.current !== seq) return;
            if (mode === "replace") {
              setErrorMsg(
                err instanceof Error
                  ? err.message
                  : t("加载设计规范失败", "Failed to load systems"),
              );
            }
          } finally {
            if (reqSeqRef.current === seq) {
              setLoading(false);
              setLoadingMore(false);
              if (mode === "append" && typeof window !== "undefined") {
                window.requestAnimationFrame(() => {
                  loadingMoreRef.current = false;
                });
              } else {
                loadingMoreRef.current = false;
              }
            }
          }
          return;
        }
        if (!backend.listDesignSystems) return;
        if (mode === "replace" && dsLoadedRef.current) return;
        const seq = ++reqSeqRef.current;
        setLoading(true);
        setErrorMsg(null);
        try {
          const list = await backend.listDesignSystems();
          if (reqSeqRef.current !== seq) return;
          setDesignSystems(list);
          setDsTotal(list.length);
          setDsCatalogTotal(list.length);
          setDsHasMore(false);
          setDsLoaded(true);
        } catch (err) {
          if (reqSeqRef.current !== seq) return;
          setErrorMsg(
            err instanceof Error ? err.message : t("加载设计规范失败", "Failed to load systems"),
          );
        } finally {
          if (reqSeqRef.current === seq) setLoading(false);
        }
        return;
      }

      const queryKey = JSON.stringify({
        ch: channel,
        q: debouncedQuery,
        vp: visualPurpose,
        vs: visualStyle,
        ws: webScope,
        wc: webCategory,
        wst: webStyle,
        dc: datavizCategory,
        ds: datavizStyle,
        sc: slidesCategory,
        ss: slidesStyle,
        sd: seed,
      });

      if (mode === "append") {
        if (loadingMoreRef.current) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
      } else {
        prefetcherRef.current?.clear();
        loadingMoreRef.current = false;
        setLoadingMore(false);
        setLoading(true);
        setErrorMsg(null);
      }

      const seq = mode === "replace" ? ++reqSeqRef.current : reqSeqRef.current;

      try {
        if (channel === "visual") {
          if (!backend.searchInspirationGallery) return;
          const cursorToUse = mode === "append" ? nextCursorRef.current : null;
          if (mode === "append" && !cursorToUse) return;
          const fetchVisualPage = (cursorVal: string | null) =>
            backend.searchInspirationGallery!({
              ...(debouncedQuery ? { q: debouncedQuery } : {}),
              ...(visualPurpose !== "all" ? { purpose: visualPurpose } : {}),
              ...(visualStyle !== "all" ? { style: visualStyle } : {}),
              sort: debouncedQuery ? "latest" : "random",
              seed,
              limit: PAGE_SIZE,
              ...(cursorVal ? { cursor: cursorVal } : {}),
            });
          const res =
            mode === "append" && cursorToUse
              ? ((await prefetcherRef.current!.consumeOrFetch(queryKey, cursorToUse, () =>
                  fetchVisualPage(cursorToUse),
                )) as Awaited<ReturnType<typeof fetchVisualPage>>)
              : await fetchVisualPage(null);
          if (reqSeqRef.current !== seq) return;
          const normalized = res.items.map((it) =>
            normalizeVisualItem(it, backend.resolveInspirationImageUrl),
          );
          setItems((prev) => {
            if (mode !== "append") return normalized;
            const seen = new Set(prev.map((x) => x.id));
            const fresh = normalized.filter((x) => !seen.has(x.id));
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
          setTotalCount(typeof res.totalCount === "number" ? res.totalCount : null);
          setNextCursor(res.nextCursor);
          setWebHasMore(false);
          if (res.nextCursor) {
            const nextCur = res.nextCursor;
            prefetcherRef.current?.prefetch(
              queryKey,
              nextCur,
              () => fetchVisualPage(nextCur),
              (nextPage) => {
                const typed = nextPage as Awaited<ReturnType<typeof fetchVisualPage>>;
                warmDrawerImageUrls(
                  typed.items.map((it) =>
                    backend.resolveInspirationImageUrl
                      ? backend.resolveInspirationImageUrl(it.thumbnailUrl)
                      : it.thumbnailUrl,
                  ),
                );
              },
            );
          }
        } else if (channel === "web") {
          if (!backend.searchWebInspiration) return;
          const offset = mode === "append" ? itemsLengthRef.current : 0;
          const fetchWebPage = (pageOffset: number) =>
            backend.searchWebInspiration!({
              ...(webScope === "mobile"
                ? { platform: "mobile" as const }
                : webScope === "section" || webScope === "b-end"
                  ? { platform: "web" as const, webScope }
                  : { scope: "all" as const }),
              ...(debouncedQuery ? { q: debouncedQuery } : {}),
              ...(webCategory !== "all" ? { category: webCategory } : {}),
              ...(webStyle !== "all" ? { style: webStyle } : {}),
              sort: debouncedQuery ? "latest" : "random",
              seed,
              offset: pageOffset,
              limit: PAGE_SIZE,
            });
          const res =
            mode === "append"
              ? ((await prefetcherRef.current!.consumeOrFetch(queryKey, String(offset), () =>
                  fetchWebPage(offset),
                )) as Awaited<ReturnType<typeof fetchWebPage>>)
              : await fetchWebPage(0);
          if (reqSeqRef.current !== seq) return;
          const normalized = res.items.map((it) =>
            normalizeWebOrBrandItem(it, "web", backend.resolveInspirationVideoUrl),
          );
          let nextLength = normalized.length;
          setItems((prev) => {
            if (mode !== "append") return normalized;
            const seen = new Set(prev.map((x) => x.id));
            const fresh = normalized.filter((x) => !seen.has(x.id));
            const merged = fresh.length > 0 ? [...prev, ...fresh] : prev;
            nextLength = merged.length;
            return merged;
          });
          const moreAvailable = nextLength < res.total && normalized.length > 0;
          setTotalCount(res.total);
          setWebHasMore(moreAvailable);
          setNextCursor(null);
          const mergedCats = new Map<string, PromptGalleryFacetValue>();
          for (const entry of [
            ...(res.categories ?? []),
            ...res.fullSiteCategories,
            ...res.moduleCategories,
          ]) {
            if (!mergedCats.has(entry.value)) mergedCats.set(entry.value, entry);
          }
          setWebCategories(Array.from(mergedCats.values()));
          setWebStyles(res.styles);
          if (moreAvailable) {
            const nextOffset = nextLength;
            prefetcherRef.current?.prefetch(
              queryKey,
              String(nextOffset),
              () => fetchWebPage(nextOffset),
              (nextPage) => {
                const typed = nextPage as Awaited<ReturnType<typeof fetchWebPage>>;
                warmDrawerImageUrls(
                  typed.items.map(
                    (it) => resolveDrawerGalleryImageSources(it.thumbnailUrl).primary,
                  ),
                );
              },
            );
          }
        } else if (isDatavizFeed) {
          if (!backend.searchDatavizInspiration) return;
          const offset = mode === "append" ? itemsLengthRef.current : 0;
          const fetchDatavizPage = (pageOffset: number) =>
            backend.searchDatavizInspiration!({
              ...(debouncedQuery ? { q: debouncedQuery } : {}),
              ...(datavizCategory !== "all" ? { category: datavizCategory } : {}),
              ...(datavizStyle !== "all" ? { style: datavizStyle } : {}),
              sort: debouncedQuery ? "latest" : "random",
              seed,
              offset: pageOffset,
              limit: PAGE_SIZE,
            });
          const res =
            mode === "append"
              ? ((await prefetcherRef.current!.consumeOrFetch(queryKey, String(offset), () =>
                  fetchDatavizPage(offset),
                )) as Awaited<ReturnType<typeof fetchDatavizPage>>)
              : await fetchDatavizPage(0);
          if (reqSeqRef.current !== seq) return;
          const normalized = res.items.map((it) =>
            normalizeWebOrBrandItem(it, "dataviz", backend.resolveInspirationVideoUrl),
          );
          let nextLength = normalized.length;
          setItems((prev) => {
            if (mode !== "append") return normalized;
            const seen = new Set(prev.map((x) => x.id));
            const fresh = normalized.filter((x) => !seen.has(x.id));
            const merged = fresh.length > 0 ? [...prev, ...fresh] : prev;
            nextLength = merged.length;
            return merged;
          });
          const moreAvailable = nextLength < res.total && normalized.length > 0;
          setTotalCount(res.total);
          setWebHasMore(moreAvailable);
          setNextCursor(null);
          setDatavizCategories(
            res.moduleCategories.length > 0 ? res.moduleCategories : (res.categories ?? []),
          );
          setDatavizStyles(res.styles);
          if (moreAvailable) {
            const nextOffset = nextLength;
            prefetcherRef.current?.prefetch(
              queryKey,
              String(nextOffset),
              () => fetchDatavizPage(nextOffset),
              (nextPage) => {
                const typed = nextPage as Awaited<ReturnType<typeof fetchDatavizPage>>;
                warmDrawerImageUrls(
                  typed.items.map(
                    (it) => resolveDrawerGalleryImageSources(it.thumbnailUrl).primary,
                  ),
                );
              },
            );
          }
        } else if (isSlidesFeed) {
          if (!backend.searchSlidesInspiration) return;
          const offset = mode === "append" ? itemsLengthRef.current : 0;
          const fetchSlidesPage = (pageOffset: number) =>
            backend.searchSlidesInspiration!({
              ...(debouncedQuery ? { q: debouncedQuery } : {}),
              ...(slidesCategory !== "all" ? { category: slidesCategory } : {}),
              ...(slidesStyle !== "all" ? { style: slidesStyle } : {}),
              sort: debouncedQuery ? "latest" : "random",
              seed,
              offset: pageOffset,
              limit: PAGE_SIZE,
            });
          const res =
            mode === "append"
              ? ((await prefetcherRef.current!.consumeOrFetch(queryKey, String(offset), () =>
                  fetchSlidesPage(offset),
                )) as Awaited<ReturnType<typeof fetchSlidesPage>>)
              : await fetchSlidesPage(0);
          if (reqSeqRef.current !== seq) return;
          const normalized = res.items.map((it) =>
            normalizeWebOrBrandItem(it, "slides", backend.resolveInspirationVideoUrl),
          );
          let nextLength = normalized.length;
          setItems((prev) => {
            if (mode !== "append") return normalized;
            const seen = new Set(prev.map((x) => x.id));
            const fresh = normalized.filter((x) => !seen.has(x.id));
            const merged = fresh.length > 0 ? [...prev, ...fresh] : prev;
            nextLength = merged.length;
            return merged;
          });
          const moreAvailable = nextLength < res.total && normalized.length > 0;
          setTotalCount(res.total);
          setWebHasMore(moreAvailable);
          setNextCursor(null);
          setSlidesCategories(
            res.moduleCategories.length > 0 ? res.moduleCategories : (res.categories ?? []),
          );
          setSlidesStyles(res.styles);
          if (moreAvailable) {
            const nextOffset = nextLength;
            prefetcherRef.current?.prefetch(
              queryKey,
              String(nextOffset),
              () => fetchSlidesPage(nextOffset),
              (nextPage) => {
                const typed = nextPage as Awaited<ReturnType<typeof fetchSlidesPage>>;
                warmDrawerImageUrls(
                  typed.items.map(
                    (it) => resolveDrawerGalleryImageSources(it.thumbnailUrl).primary,
                  ),
                );
              },
            );
          }
        }
      } catch (err) {
        if (reqSeqRef.current !== seq) return;
        if (mode === "replace") {
          setErrorMsg(
            err instanceof Error ? err.message : t("加载灵感库失败", "Failed to load inspiration"),
          );
        }
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
          setLoadingMore(false);
          if (mode === "append" && typeof window !== "undefined") {
            window.requestAnimationFrame(() => {
              loadingMoreRef.current = false;
            });
          } else {
            loadingMoreRef.current = false;
          }
        }
      }
    },
    [
      active,
      backend,
      datavizCategory,
      datavizStyle,
      slidesCategory,
      slidesStyle,
      channel,
      debouncedQuery,
      dsLoaded,
      dsScope,
      isDatavizFeed,
      isDesignSystemMode,
      isSlidesFeed,
      seed,
      t,
      visualPurpose,
      visualStyle,
      webCategory,
      webScope,
      webStyle,
    ],
  );

  // Trigger initial load & filter-driven refresh
  React.useEffect(() => {
    if (!active) return;
    if (channel === "visual" && visualEnabled === null) return;
    clearPreviewNow();
    if (scrollElRef.current) scrollElRef.current.scrollTop = 0;
    void loadFeed("replace");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    active,
    channel,
    visualEnabled,
    debouncedQuery,
    visualPurpose,
    visualStyle,
    webScope,
    webCategory,
    webStyle,
    datavizCategory,
    datavizStyle,
    slidesScope,
    slidesCategory,
    slidesStyle,
    dsScope,
    seed,
    dsRefreshSeq,
  ]);

  const canLoadMore =
    !loading &&
    !errorMsg &&
    (isDesignSystemMode
      ? Boolean(backend.searchDesignSystems) && dsHasMore
      : (channel === "visual" && Boolean(nextCursor)) ||
        ((channel === "web" || channel === "dataviz" || channel === "slides") && webHasMore));

  // Automatic infinite lazy loading via IntersectionObserver (pre-fetches 1400px ahead)
  React.useEffect(() => {
    if (!active || !canLoadMore || loadingMore) return;
    const sentinel = sentinelRef.current;
    const root = scrollElRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadFeed("append");
        }
      },
      {
        root: root ?? null,
        rootMargin: "0px 0px 720px 0px",
        threshold: 0,
      },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [active, canLoadMore, loadFeed, loadingMore, items.length, designSystems.length]);

  const handleRefresh = React.useCallback(() => {
    if (isDesignSystemMode) {
      setDsLoaded(false);
      setDsRefreshSeq((prev) => prev + 1);
      return;
    }
    setSeed((prev) => prev + 1);
  }, [isDesignSystemMode]);

  const handleBrokenImage = React.useCallback((id: string) => {
    setBrokenImages((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const handleAddMediaToCanvas = React.useCallback(
    async (item: UnifiedInspirationCardItem, cardKind: "image" | "browser" = "image") => {
      if (!backend.addInspirationToCanvas) return;
      setBusyId((cur) => (cur ? cur : item.id));
      try {
        const added = await backend.addInspirationToCanvas({
          agentId,
          projectId,
          url: item.originalUrl,
          fallbackUrl: item.fallbackUrl,
          cardKind,
          ...(cardKind === "browser" && item.liveUrl ? { browserUrl: item.liveUrl } : {}),
          itemId: item.itemId,
          itemType: item.itemType,
          title: item.title,
          prompt: item.prompt || item.description,
          source: item.sourceLabel,
        });
        onFilesMutated?.();
        window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now"));
        if (added.cardId) {
          window.dispatchEvent(
            new CustomEvent("loom:locate-canvas-node", { detail: { nodeId: added.cardId } }),
          );
        }
      } catch (err) {
        onNotice(
          err instanceof Error ? err.message : t("添加到画布失败", "Failed to add to canvas"),
        );
      } finally {
        setBusyId((cur) => (cur === item.id ? null : cur));
      }
    },
    [agentId, backend, onFilesMutated, onNotice, projectId, t],
  );

  const handleSaveMediaToLibrary = React.useCallback(
    async (item: UnifiedInspirationCardItem) => {
      if (!backend.fetchInspirationOriginalImage || !backend.createPersonalAsset) return;
      setBusyId((cur) => (cur ? cur : item.id));
      try {
        const imgData = await backend.fetchInspirationOriginalImage({
          url: item.originalUrl,
          itemId: item.itemId,
          itemType: item.itemType,
        });
        const ext = extensionFromMime(imgData.contentType);
        await backend.createPersonalAsset({
          name: item.title.slice(0, 60) || t("灵感参考", "Inspiration"),
          kind: "image",
          description: item.description || item.prompt || undefined,
          style: item.style,
          usage: item.purpose,
          tags: item.tags,
          base64: imgData.base64,
          mime: imgData.contentType,
          filename: `inspiration-${Date.now()}.${ext}`,
          source: { url: item.originalUrl },
        });
        setBookmarkedIds((prev) => {
          const next = new Set(prev);
          next.add(item.id);
          return next;
        });
        onNotice(t("已存到资料库", "Saved to personal library"));
      } catch (err) {
        onNotice(
          err instanceof Error ? err.message : t("存入资料库失败", "Failed to save to library"),
        );
      } finally {
        setBusyId((cur) => (cur === item.id ? null : cur));
      }
    },
    [backend, onNotice, t],
  );

  const handleCiteMediaToAi = React.useCallback(
    async (item: UnifiedInspirationCardItem) => {
      if (busyId) return;
      setBusyId(item.id);
      try {
        if (!onStageChatAttachments) throw new Error("Chat unavailable");
        const image = await stageDrawerReference(backend, agentId, item);
        await attachInspirationReference(
          item,
          (zh ? "灵感 · " : "Inspire · ") + item.title.slice(0, 18),
          image,
          onStageChatAttachments,
        );
        onFilesMutated?.();
      } catch {
        onNotice(
          t("未能附上参考图，请重试。", "Could not attach the reference image. Please try again."),
        );
      } finally {
        setBusyId(null);
      }
    },
    [agentId, backend, busyId, onFilesMutated, onNotice, onStageChatAttachments, t, zh],
  );

  const handleAddDesignSystemToCanvas = React.useCallback(
    async (ds: DesignSystemAssetSummary) => {
      setBusyId((cur) => (cur ? cur : ds.id));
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
              snapshot: buildDesignSystemSnapshot(ds),
            },
          }),
        );
        window.dispatchEvent(
          new CustomEvent("loom:focus-design-system-card", {
            detail: { designSystemId: ds.id },
          }),
        );
      } catch (err) {
        onNotice(
          err instanceof Error ? err.message : t("添加到画布失败", "Failed to add to canvas"),
        );
      } finally {
        setBusyId((cur) => (cur === ds.id ? null : cur));
      }
    },
    [backend, onNotice, t],
  );

  const handleCiteDesignSystemToAi = React.useCallback(
    (ds: DesignSystemAssetSummary) => {
      window.dispatchEvent(
        new CustomEvent("loom:stage-composer-context", {
          detail: {
            id: `design-system:${ds.id}`,
            kind: "canvas",
            label: zh ? `规范 · ${ds.name.slice(0, 18)}` : `Spec · ${ds.name.slice(0, 18)}`,
            hiddenContext: `[引用官方设计规范：name: ${ds.name}, design_system_id: ${ds.id}${ds.description ? `, summary: ${ds.description}` : ""}（调用 loom_webpage / loom_slides 时直接绑定 design_system_id="${ds.id}"，或调用 loom_inspiration(action="get_design_system", asset_id="${ds.id}") 读取完整 DESIGN.md）]`,
          },
        }),
      );
      onNotice(t("已将设计规范加入对话", "Attached design system to chat"));
    },
    [onNotice, t, zh],
  );

  const showPreview = React.useCallback((target: HoverPreviewTarget, anchor: HTMLElement) => {
    hoverLayerRef.current?.show(target, anchor);
  }, []);

  const hidePreview = React.useCallback(() => {
    hoverLayerRef.current?.hide();
  }, []);

  const handleScroll = React.useCallback(() => {
    hoverLayerRef.current?.setScrolling(true);
    if (scrollIdleTimer.current !== null) window.clearTimeout(scrollIdleTimer.current);
    scrollIdleTimer.current = window.setTimeout(() => {
      hoverLayerRef.current?.setScrolling(false);
    }, 150);
  }, []);

  const filteredDesignSystems = React.useMemo(() => {
    if (!isDesignSystemMode) return [];
    if (backend.searchDesignSystems) return designSystems;
    const needle = debouncedQuery.toLocaleLowerCase();
    return designSystems.filter((ds) => {
      if (dsScope === "preset" && !ds.isPreset) return false;
      if (dsScope === "custom" && ds.isPreset) return false;
      if (!needle) return true;
      return [ds.name, ds.description, ds.displayFont, ds.bodyFont, ...ds.tags]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [backend.searchDesignSystems, debouncedQuery, designSystems, dsScope, isDesignSystemMode]);

  const masonryColumns = React.useMemo(
    () => (isDesignSystemMode ? [] : distributeMasonryColumns(items, columnCount)),
    [columnCount, isDesignSystemMode, items],
  );

  const canSaveToLibrary = Boolean(
    backend.fetchInspirationOriginalImage && backend.createPersonalAsset,
  );

  const displayCount = isDesignSystemMode
    ? backend.searchDesignSystems
      ? dsTotal
      : filteredDesignSystems.length
    : totalCount !== null && totalCount > 0
      ? totalCount
      : items.length;

  return (
    <div className="loom-insp-tab" data-testid="loom-inspiration-drawer-tab">
      <div className="loom-assets-toolbar">
        <label className="loom-assets-search-box">
          <Search size={14} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isDesignSystemMode
                ? t("搜索规范名称或字体…", "Search design systems…")
                : t("搜索灵感…", "Search inspiration…")
            }
            aria-label={t("搜索灵感库", "Search inspiration")}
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

        <button
          type="button"
          className="loom-assets-refresh-btn"
          title={isDesignSystemMode ? t("刷新规范", "Refresh") : t("换一批", "Shuffle")}
          aria-label={isDesignSystemMode ? t("刷新规范", "Refresh") : t("换一批", "Shuffle")}
          onClick={handleRefresh}
          disabled={loading}
        >
          {isDesignSystemMode ? (
            <RefreshCw size={14} className={loading ? "loom-assets-spin" : undefined} />
          ) : (
            <Shuffle size={14} />
          )}
        </button>
      </div>

      {availableChannels.length > 1 ? (
        <div
          className="loom-insp-channels"
          role="tablist"
          aria-label={t("灵感频道", "Inspiration channels")}
        >
          {availableChannels.map((ch) => {
            const isActive = channel === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`inspiration-channel-${ch.id}`}
                className={`loom-insp-channel-pill${isActive ? " is-active" : ""}`}
                onClick={() => setChannel(ch.id)}
              >
                {ch.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="loom-assets-filters">
        {channel === "visual" ? (
          <>
            <InspirationFilterPopover
              label={t("用途", "Purpose")}
              value={visualPurpose}
              resetLabel={t("重置", "Reset")}
              options={[
                { value: "all", label: t("全部用途", "All Uses") },
                ...visualPurposes.map((p) => ({ value: p.value, label: p.value, count: p.count })),
              ]}
              onChange={setVisualPurpose}
              ariaLabel={t("按用途筛选", "Filter by purpose")}
              testId="inspiration-filter-purpose"
            />
            <InspirationFilterPopover
              label={t("风格", "Style")}
              value={visualStyle}
              resetLabel={t("重置", "Reset")}
              options={[
                { value: "all", label: t("全部风格", "All Styles") },
                ...visualStyles.map((s) => ({ value: s.value, label: s.value, count: s.count })),
              ]}
              onChange={setVisualStyle}
              ariaLabel={t("按风格筛选", "Filter by style")}
              testId="inspiration-filter-style"
            />
          </>
        ) : channel === "web" ? (
          <>
            {webScopeOptions.length > 1 ? (
              <InspirationFilterPopover
                label={t("范围", "Scope")}
                value={webScope}
                defaultValue={defaultWebScope}
                resetLabel={t("重置", "Reset")}
                options={webScopeOptions}
                onChange={(nextVal) => {
                  const next = nextVal as InspirationWebScope;
                  setWebScope(next);
                  setWebCategory("all");
                  setWebStyle("all");
                }}
                ariaLabel={t("按页面范围筛选", "Filter by page scope")}
                testId="inspiration-filter-web-scope"
              />
            ) : null}
            {isDesignSystemMode ? (
              <InspirationFilterPopover
                label={t("来源", "Source")}
                value={dsScope}
                resetLabel={t("重置", "Reset")}
                options={[
                  { value: "all", label: t("全部规范", "All Systems") },
                  { value: "preset", label: t("官方预设", "Presets") },
                  { value: "custom", label: t("我的提取", "Custom") },
                ]}
                onChange={(val) => setDsScope(val as "all" | "preset" | "custom")}
                ariaLabel={t("按规范来源筛选", "Filter design systems")}
                testId="inspiration-filter-scope"
              />
            ) : (
              <>
                <InspirationFilterPopover
                  label={t("分类", "Category")}
                  value={webCategory}
                  resetLabel={t("重置", "Reset")}
                  options={[
                    { value: "all", label: t("全部分类", "All Types") },
                    ...webCategories.map((c) => ({
                      value: c.value,
                      label: c.value,
                      count: c.count,
                    })),
                  ]}
                  onChange={setWebCategory}
                  ariaLabel={t("按分类筛选", "Filter by category")}
                  testId="inspiration-filter-category"
                />
                <InspirationFilterPopover
                  label={t("风格", "Style")}
                  value={webStyle}
                  resetLabel={t("重置", "Reset")}
                  options={[
                    { value: "all", label: t("全部风格", "All Styles") },
                    ...webStyles.map((s) => ({ value: s.value, label: s.value, count: s.count })),
                  ]}
                  onChange={setWebStyle}
                  ariaLabel={t("按风格筛选", "Filter by style")}
                  testId="inspiration-filter-style"
                />
              </>
            )}
          </>
        ) : channel === "slides" || channel === "dataviz" ? (
          <>
            {slidesScopeOptions.length > 1 ? (
              <InspirationFilterPopover
                label={t("内容", "Content")}
                value={isDatavizFeed ? "dataviz" : "slides"}
                defaultValue={defaultSlidesScope}
                resetLabel={t("重置", "Reset")}
                options={slidesScopeOptions}
                onChange={(nextVal) => {
                  const next = nextVal as InspirationSlidesScope;
                  setSlidesScope(next);
                  setSlidesCategory("all");
                  setSlidesStyle("all");
                  setDatavizCategory("all");
                  setDatavizStyle("all");
                }}
                ariaLabel={t("切换演示或图表", "Switch slides or charts")}
                testId="inspiration-filter-slides-scope"
              />
            ) : null}
            {isDatavizFeed ? (
              <>
                <InspirationFilterPopover
                  label={t("图表类型", "Chart Type")}
                  value={datavizCategory}
                  resetLabel={t("重置", "Reset")}
                  options={[
                    { value: "all", label: t("全部图表", "All Charts") },
                    ...datavizCategories.map((c) => ({
                      value: c.value,
                      label: c.value,
                      count: c.count,
                    })),
                  ]}
                  onChange={setDatavizCategory}
                  ariaLabel={t("按图表类型筛选", "Filter by chart type")}
                  testId="inspiration-filter-category"
                />
                <InspirationFilterPopover
                  label={t("风格", "Style")}
                  value={datavizStyle}
                  resetLabel={t("重置", "Reset")}
                  options={[
                    { value: "all", label: t("全部风格", "All Styles") },
                    ...datavizStyles.map((s) => ({
                      value: s.value,
                      label: s.value,
                      count: s.count,
                    })),
                  ]}
                  onChange={setDatavizStyle}
                  ariaLabel={t("按风格筛选", "Filter by style")}
                  testId="inspiration-filter-style"
                />
              </>
            ) : (
              <>
                <InspirationFilterPopover
                  label={t("页型", "Slide Role")}
                  value={slidesCategory}
                  resetLabel={t("重置", "Reset")}
                  options={[
                    { value: "all", label: t("全部页型", "All Roles") },
                    ...slidesCategories.map((c) => ({
                      value: c.value,
                      label: c.value,
                      count: c.count,
                    })),
                  ]}
                  onChange={setSlidesCategory}
                  ariaLabel={t("按页型筛选", "Filter by slide role")}
                  testId="inspiration-filter-category"
                />
                <InspirationFilterPopover
                  label={t("流派", "Aesthetic")}
                  value={slidesStyle}
                  resetLabel={t("重置", "Reset")}
                  options={[
                    { value: "all", label: t("全部流派", "All Aesthetics") },
                    ...slidesStyles.map((s) => ({
                      value: s.value,
                      label: s.value,
                      count: s.count,
                    })),
                  ]}
                  onChange={setSlidesStyle}
                  ariaLabel={t("按设计流派筛选", "Filter by deck aesthetic")}
                  testId="inspiration-filter-style"
                />
              </>
            )}
          </>
        ) : null}
        {!loading && displayCount > 0 ? (
          <span className="loom-assets-filter-count">
            {zh ? `${displayCount} 项` : `${displayCount} items`}
          </span>
        ) : null}
      </div>

      <div ref={scrollElRef} className="loom-insp-scroll" onScroll={handleScroll}>
        {errorMsg ? (
          <div className="loom-assets-error">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => void loadFeed("replace")}>
              {t("重试", "Retry")}
            </button>
          </div>
        ) : loading && (isDesignSystemMode ? !dsLoaded : items.length === 0) ? (
          <div className="loom-insp-masonry" aria-busy="true">
            {Array.from({ length: columnCount }).map((_, colIdx) => (
              <div key={colIdx} className="loom-insp-masonry-col">
                {[148, 196, 132, 174].map((h, rowIdx) => (
                  <div
                    key={rowIdx}
                    className="loom-insp-skeleton-card"
                    style={{ height: `${h + ((colIdx * 23 + rowIdx * 17) % 36)}px` }}
                  />
                ))}
              </div>
            ))}
          </div>
        ) : isDesignSystemMode ? (
          filteredDesignSystems.length === 0 ? (
            <div className="loom-assets-empty">
              <span className="loom-assets-empty-glyph" aria-hidden="true">
                <Palette size={22} strokeWidth={1.5} />
              </span>
              <strong>{t("暂无匹配的设计规范", "No matching design systems")}</strong>
            </div>
          ) : (
            <>
              {loading ? (
                <div className="loom-insp-top-progress" aria-hidden="true">
                  <div className="loom-insp-top-progress-runner" />
                </div>
              ) : null}
              <div
                className="loom-insp-ds-list"
                style={loading ? { opacity: 0.72, transition: "opacity 140ms ease" } : undefined}
              >
                {filteredDesignSystems.map((ds) => (
                  <InspirationDesignSystemCard
                    key={ds.id}
                    ds={ds}
                    agentId={agentId}
                    busy={busyId === ds.id}
                    t={t}
                    onAddToCanvas={handleAddDesignSystemToCanvas}
                    onCiteToAi={handleCiteDesignSystemToAi}
                    onShowPreview={showPreview}
                    onHidePreview={hidePreview}
                    onClearPreview={clearPreviewNow}
                  />
                ))}
                {loadingMore ? (
                  <div
                    aria-hidden="true"
                    className="loom-insp-skeleton-card"
                    style={{ height: "148px" }}
                  />
                ) : null}
              </div>
              {canLoadMore ? (
                <div ref={sentinelRef} className="loom-insp-sentinel" aria-hidden="true">
                  {loadingMore ? <LoaderCircle size={14} className="loom-assets-spin" /> : null}
                </div>
              ) : null}
            </>
          )
        ) : items.length === 0 ? (
          <div className="loom-assets-empty">
            <span className="loom-assets-empty-glyph" aria-hidden="true">
              <ImageIcon size={22} strokeWidth={1.5} />
            </span>
            <strong>{t("暂无匹配的灵感内容", "No matching inspiration")}</strong>
          </div>
        ) : (
          <>
            {loading ? (
              <div className="loom-insp-top-progress" aria-hidden="true">
                <div className="loom-insp-top-progress-runner" />
              </div>
            ) : null}
            <div
              className="loom-insp-masonry"
              data-testid="loom-insp-masonry"
              style={loading ? { opacity: 0.72, transition: "opacity 140ms ease" } : undefined}
            >
              {masonryColumns.map((colItems, colIdx) => (
                <div key={colIdx} className="loom-insp-masonry-col">
                  {colItems.map((item) => (
                    <InspirationMediaCard
                      key={item.id}
                      item={item}
                      agentId={agentId}
                      busy={busyId === item.id}
                      isBroken={brokenImages.has(item.id) || !item.thumbUrl}
                      canSaveToLibrary={canSaveToLibrary}
                      t={t}
                      onBroken={handleBrokenImage}
                      onAddToCanvas={handleAddMediaToCanvas}
                      onCiteToAi={handleCiteMediaToAi}
                      onSaveToLibrary={handleSaveMediaToLibrary}
                      onShowPreview={showPreview}
                      onHidePreview={hidePreview}
                      onClearPreview={clearPreviewNow}
                    />
                  ))}
                  {loadingMore ? (
                    <div
                      aria-hidden="true"
                      className="loom-insp-skeleton-card"
                      style={{ height: `${144 + ((colIdx * 29) % 40)}px` }}
                    />
                  ) : null}
                </div>
              ))}
            </div>

            {canLoadMore ? (
              <div
                ref={sentinelRef}
                className="loom-insp-sentinel"
                data-testid="loom-insp-sentinel"
              >
                {loadingMore ? (
                  <span className="sr-only">{t("加载更多灵感…", "Loading more…")}</span>
                ) : null}
              </div>
            ) : items.length >= PAGE_SIZE ? (
              <div className="loom-insp-end-hint">{t("已加载全部结果", "End of results")}</div>
            ) : null}
          </>
        )}
      </div>

      <InspirationHoverLayer
        ref={hoverLayerRef}
        canSaveToLibrary={canSaveToLibrary}
        bookmarkedIds={bookmarkedIds}
        t={t}
        onAddMediaToCanvas={handleAddMediaToCanvas}
        onSaveMediaToLibrary={handleSaveMediaToLibrary}
        onCiteMediaToAi={handleCiteMediaToAi}
        onAddDesignSystemToCanvas={handleAddDesignSystemToCanvas}
        onCiteDesignSystemToAi={handleCiteDesignSystemToAi}
      />
    </div>
  );
}
