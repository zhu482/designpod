import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
  DesignSystemCaptureMode,
} from "@designpod/canvas-contracts/design-system";
import type { DesignSystemFilterCounts } from "@designpod/canvas-contracts/design-system-filters";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import {
  Button,
  FailureStateCard,
  humanizeUiError,
  InlineFieldError,
  ListSearchInput,
  Spinner,
  toast,
} from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import {
  BookmarkCheck,
  BookmarkPlus,
  Compass,
  Download,
  FileCode2,
  Globe,
  Image as ImageIcon,
  Layers,
  LoaderCircle,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import {
  DesignSystemDetailModal,
  resolveDesignSystemPrimaryVisualUrl,
} from "../../components/design-system/DesignSystemDetailModal";
import type { MiniSpecimenPalette } from "../../components/design-system/DesignSystemVisualizerCard";
import { DesignSystemMiniScreen } from "../../components/design-system/DesignSystemVisualizerCard";
import type { DesignSystemFilterState } from "../../components/design-system/design-system-filters";
import {
  EMPTY_DESIGN_SYSTEM_FILTERS,
  listActiveDesignSystemFilterChips,
  matchesDesignSystemFilters,
} from "../../components/design-system/design-system-filters";
import {
  InspirationMasonrySkeleton,
  InspirationTopProgressBar,
} from "../../components/inspiration/InspirationLoadingPrimitives";
import {
  PrefetchPageBuffer,
  resolveAmbientPlaceholderStyle,
  trackPriorityImageLoad,
  warmImageUrls,
} from "../../components/inspiration/inspiration-prefetch";
import { resolveGalleryImageSources } from "../../lib/loom/gallery-image-url";
import type { DesignSystemSearchResponse } from "../../lib/loom/loom-api-client";
import { loomDesignSystemsApi } from "../../lib/loom/loom-api-client";
import {
  GalleryCardBottomAction,
  GalleryCardIconButton,
  GalleryCardTopActions,
} from "../shell/loom/LoomGalleryCardOverlay";

type SourceFilter = "all" | "preset" | "custom";
type ToneFilter = "all" | "light" | "dark";
type CreateMode = "url" | "image" | "markdown";
const GALLERY_PAGE_SIZE = 36;

function findScrollContainer(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null;
  const rkScroll = el.closest(".rk-scroll") as HTMLElement | null;
  if (rkScroll) return rkScroll;
  let cur: HTMLElement | null = el;
  while (cur) {
    const overflowY = window.getComputedStyle(cur).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

function fileToBase64(file: File): Promise<string> {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  });
}

function triggerDownloadText(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function summaryToMiniPalette(item: DesignSystemAssetSummary): MiniSpecimenPalette {
  const pt = item.previewTheme;
  const sw = item.previewSwatches;
  const isDark = pt?.isDark ?? /dark|beam/i.test(item.materialArchetype);
  const background = pt?.background || (isDark ? "#07080A" : "#F5F5F7");
  const surface = pt?.surface || sw[3]?.value || (isDark ? "#131419" : "#FFFFFF");
  const primary = pt?.primary || sw[0]?.value || (isDark ? "#FFFFFF" : "#141518");
  const onPrimary = pt?.onPrimary || (isDark ? "#07080A" : "#FFFFFF");
  const ink = pt?.ink || (isDark ? "#F5F5F7" : "#141518");
  const mutedInk = pt?.mutedInk || sw[1]?.value || (isDark ? "#9EA3B0" : "#6C727B");
  const accent1 = sw[2]?.value || pt?.dots[1] || "#C7BEDB";
  const accent2 = pt?.dots[2] || "#EFB490";
  const border = pt?.border || (isDark ? "rgba(255,255,255,0.10)" : "rgba(12,18,24,0.08)");
  return {
    isDark,
    background,
    surface,
    subtleSurface: isDark ? "rgba(255,255,255,0.06)" : "rgba(12,18,24,0.04)",
    ink,
    mutedInk,
    primary,
    onPrimary,
    accent1,
    accent2,
    border,
    displayFont: item.displayFont,
    archetype: item.materialArchetype,
    title: item.name,
  };
}

const DesignSystemGalleryCard = memo(function DesignSystemGalleryCard({
  item,
  index,
  scope,
  isAdopted,
  isAdopting,
  isDeleting,
  onOpenDetail,
  onUseInChat,
  onAdoptToLibrary,
  onExport,
  onDelete,
}: {
  readonly item: DesignSystemAssetSummary;
  readonly index: number;
  readonly scope: DesignAssetsScope;
  readonly isAdopted: boolean;
  readonly isAdopting: boolean;
  readonly isDeleting: boolean;
  readonly onOpenDetail: (id: string) => void;
  readonly onUseInChat?: (
    asset: Pick<DesignSystemAssetSummary, "id" | "name" | "description">,
  ) => void;
  readonly onAdoptToLibrary: (item: DesignSystemAssetSummary) => void;
  readonly onExport: (id: string) => void;
  readonly onDelete: (item: DesignSystemAssetSummary) => void;
}) {
  const { t } = useLingui();
  const [imgLoaded, setImgLoaded] = useState(false);
  const [useFallbackSrc, setUseFallbackSrc] = useState(false);
  const [imgBroken, setImgBroken] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const palette = useMemo(() => summaryToMiniPalette(item), [item]);
  const ambientStyle = useMemo(
    () => resolveAmbientPlaceholderStyle(palette.accent1 || palette.background),
    [palette.accent1, palette.background],
  );
  const dots = useMemo(
    () =>
      item.previewTheme?.dots && item.previewTheme.dots.length > 0
        ? item.previewTheme.dots
        : item.previewSwatches.map((s) => s.value),
    [item.previewSwatches, item.previewTheme?.dots],
  );
  const coverSources = useMemo(
    () => resolveGalleryImageSources(item.coverImageUrl, { allowDirectCdn: item.isPreset }),
    [item.coverImageUrl, item.isPreset],
  );
  const coverSrc = useFallbackSrc ? coverSources.fallback : coverSources.primary;
  const priorityReleaseRef = useRef<(() => void) | null>(null);
  const eager = index < 9;
  const isFirstFoldPriority = index < 6;
  useEffect(() => {
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      setImgLoaded(true);
      priorityReleaseRef.current?.();
      priorityReleaseRef.current = null;
      return;
    }
    if (!isFirstFoldPriority || !coverSrc) return;
    const release = trackPriorityImageLoad();
    priorityReleaseRef.current = release;
    return () => {
      release();
      if (priorityReleaseRef.current === release) {
        priorityReleaseRef.current = null;
      }
    };
  }, [coverSrc, isFirstFoldPriority]);
  const hasCover = Boolean(coverSrc) && !imgBroken;
  const showDelete = scope !== "market" && !item.isPreset;

  return (
    <article
      style={
        imgLoaded && !eager
          ? {
              contentVisibility: "auto",
              containIntrinsicSize: "320px 236px",
            }
          : undefined
      }
      className="group flex min-w-0 flex-col"
    >
      {/* Pure Full-Bleed Card Frame */}
      <div
        style={hasCover ? ambientStyle : undefined}
        className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-border/55 bg-muted/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_34px_rgba(12,18,24,0.09)]"
      >
        <button
          type="button"
          onClick={() => onOpenDetail(item.id)}
          aria-label={item.name}
          className="block size-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {hasCover && !imgLoaded ? (
            <div
              aria-hidden="true"
              className="loom-insp-shimmer pointer-events-none absolute inset-0 opacity-75"
            />
          ) : null}
          {hasCover ? (
            <img
              ref={imgRef}
              src={coverSrc}
              alt={item.name}
              loading={eager ? "eager" : "lazy"}
              decoding="async"
              fetchPriority={eager ? "high" : "low"}
              referrerPolicy="no-referrer"
              onLoad={() => {
                priorityReleaseRef.current?.();
                priorityReleaseRef.current = null;
                setImgLoaded(true);
              }}
              onError={() => {
                if (
                  !useFallbackSrc &&
                  coverSources.fallback &&
                  coverSources.fallback !== coverSources.primary
                ) {
                  setUseFallbackSrc(true);
                  return;
                }
                priorityReleaseRef.current?.();
                priorityReleaseRef.current = null;
                setImgBroken(true);
                setImgLoaded(true);
              }}
              className={`block size-full object-cover object-top transition-all duration-300 group-hover:scale-[1.015] ${
                imgLoaded ? "opacity-100" : "opacity-0"
              }`}
            />
          ) : (
            <div className="relative size-full">
              <DesignSystemMiniScreen palette={palette} variant="hero" />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-2.5 left-2.5 rounded-md bg-black/45 px-1.5 py-0.5 text-caption font-semibold text-white backdrop-blur-sm"
                style={{ fontFamily: `"${item.displayFont}", sans-serif` }}
              >
                Aa
              </span>
            </div>
          )}
        </button>

        {/* Unified Top-Right Utility Icons (Hover Only) */}
        <GalleryCardTopActions>
          {scope === "market" && item.isPreset ? (
            <GalleryCardIconButton
              disabled={isAdopting}
              title={
                isAdopted ? t`Saved to Library (click to save another copy)` : t`Save to my Library`
              }
              ariaLabel={t`Save ${item.name} to Library`}
              onClick={() => onAdoptToLibrary(item)}
            >
              {isAdopting ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : isAdopted ? (
                <BookmarkCheck className="size-3.5" />
              ) : (
                <BookmarkPlus className="size-3.5" />
              )}
            </GalleryCardIconButton>
          ) : null}
          <GalleryCardIconButton
            title={t`Export bundle`}
            ariaLabel={t`Export ${item.name}`}
            onClick={() => onExport(item.id)}
          >
            <Download className="size-3.5" />
          </GalleryCardIconButton>
          {showDelete ? (
            <GalleryCardIconButton
              disabled={isDeleting}
              tone="danger"
              title={t`Delete design system`}
              ariaLabel={t`Delete ${item.name}`}
              onClick={() => onDelete(item)}
            >
              {isDeleting ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
            </GalleryCardIconButton>
          ) : null}
        </GalleryCardTopActions>

        {/* Unified Bottom-Centered Primary Action */}
        {onUseInChat ? (
          <GalleryCardBottomAction
            label={t`Add to canvas`}
            title={t`Add to canvas`}
            ariaLabel={t`Add ${item.name} to canvas`}
            onClick={() => onUseInChat(item)}
          />
        ) : null}
      </div>

      {/* Pure Single-Line Footer Outside Card */}
      <div className="mt-2 flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={() => onOpenDetail(item.id)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {item.brandIconUrl ? (
            <img
              src={item.brandIconUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-4 shrink-0 rounded-[4px] border border-border/60 object-cover"
            />
          ) : null}
          <span className="truncate text-body-sm font-medium text-foreground/90 group-hover:text-foreground">
            {item.name}
          </span>
        </button>

        {dots.length > 0 ? (
          <div className="flex shrink-0 items-center gap-1 opacity-80" aria-hidden="true">
            {dots.slice(0, 3).map((hex, i) => (
              <span
                key={`${item.id}-d-${i}`}
                className="size-2 rounded-full ring-1 ring-black/10 dark:ring-white/15"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        ) : null}
      </div>
    </article>
  );
});

export type DesignAssetsScope = "all" | "market" | "library";

export interface LoomDesignAssetsViewProps {
  readonly embedded?: boolean;
  /**
   * - `"all"` (default): shows both official presets and personal assets (standalone view).
   * - `"market"`: shows official/public curated design systems inside 灵感 → 设计规范, with one-click adopt to Library.
   * - `"library"`: shows ONLY user-owned design systems (created, extracted, or adopted from 灵感) inside 资料库 → 设计规范.
   */
  readonly scope?: DesignAssetsScope;
  readonly hideToolbar?: boolean;
  readonly externalQuery?: string;
  readonly externalToneFilter?: ToneFilter;
  readonly externalTagFilter?: string;
  readonly externalFilters?: DesignSystemFilterState;
  readonly createModalSignal?: number;
  readonly onCountChange?: (count: number) => void;
  readonly onAssetsLoaded?: (assets: readonly DesignSystemAssetSummary[]) => void;
  readonly onMarketMetaChange?: (meta: {
    readonly counts?: DesignSystemFilterCounts | undefined;
    readonly total: number;
    readonly catalogTotal: number;
  }) => void;
  readonly onClearExternalFilters?: () => void;
  readonly onRemoveExternalFilter?: (key: keyof DesignSystemFilterState) => void;
  readonly onBrowseMarket?: () => void;
  readonly onSelectTag?: (tag: string) => void;
  readonly onUseInChat?: (
    asset: Pick<DesignSystemAssetSummary, "id" | "name" | "description">,
  ) => void;
}

const DESIGN_SYSTEMS_CACHE_TTL_MS = 5 * 60_000;
const MARKET_SNAPSHOT_STORAGE_KEY = "dp:ds-market-first-page:v2";
const MARKET_SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
let cachedPersonalDesignSystems: {
  at: number;
  assets: readonly DesignSystemAssetSummary[];
} | null = null;
let cachedMarketFirstPage: {
  at: number;
  key: string;
  response: DesignSystemSearchResponse;
} | null = null;

function readPersistedMarketSnapshot(key: string): DesignSystemSearchResponse | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(MARKET_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      at?: number;
      key?: string;
      response?: DesignSystemSearchResponse;
    };
    if (
      !parsed ||
      parsed.key !== key ||
      typeof parsed.at !== "number" ||
      Date.now() - parsed.at > MARKET_SNAPSHOT_MAX_AGE_MS ||
      !Array.isArray(parsed.response?.items) ||
      parsed.response.items.length === 0
    ) {
      return null;
    }
    return parsed.response;
  } catch {
    return null;
  }
}

function writePersistedMarketSnapshot(key: string, response: DesignSystemSearchResponse): void {
  if (typeof window === "undefined" || response.items.length === 0) return;
  try {
    window.localStorage.setItem(
      MARKET_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({ at: Date.now(), key, response }),
    );
  } catch {
    // non-fatal storage quota / privacy mode
  }
}

/**
 * Refero-inspired Editorial Design Assets Gallery & Detail View.
 * Renders as:
 * - Public curated market under 灵感 → 画廊 → 设计规范 (`scope="market"`, server-paginated + prefetched)
 * - Personal design assets under 资料库 → 设计规范 (`scope="library"`, local-first)
 */
export function LoomDesignAssetsView({
  embedded = false,
  scope = "all",
  hideToolbar = false,
  externalQuery,
  externalToneFilter,
  externalTagFilter,
  externalFilters,
  createModalSignal,
  onCountChange,
  onAssetsLoaded,
  onMarketMetaChange,
  onClearExternalFilters,
  onRemoveExternalFilter,
  onBrowseMarket,
  onSelectTag,
  onUseInChat,
}: LoomDesignAssetsViewProps = {}) {
  const { i18n, t } = useLingui();
  const isTestMode =
    typeof import.meta !== "undefined" &&
    (import.meta as { env?: { MODE?: string } }).env?.MODE === "test";
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [toneFilter, setToneFilter] = useState<ToneFilter>("all");
  const effectiveQuery = externalQuery !== undefined ? externalQuery : query;
  const deferredQuery = useDeferredValue(effectiveQuery.trim());
  const effectiveToneFilter =
    externalFilters !== undefined
      ? externalFilters.tone
      : externalToneFilter !== undefined
        ? externalToneFilter
        : toneFilter;
  const effectiveTagFilter = (externalTagFilter ?? "").trim().toLowerCase();
  const mergedFilters = useMemo<DesignSystemFilterState>(
    () =>
      externalFilters
        ? { ...externalFilters, tone: effectiveToneFilter }
        : { ...EMPTY_DESIGN_SYSTEM_FILTERS, tone: effectiveToneFilter },
    [externalFilters, effectiveToneFilter],
  );

  const isServerPaginated =
    (scope === "market" || (scope === "all" && sourceFilter !== "custom")) &&
    typeof loomDesignSystemsApi.search === "function";

  const serverScope: "market" | "all" =
    scope === "market" || sourceFilter === "preset" ? "market" : "all";

  const marketQueryKey = useMemo(
    () =>
      JSON.stringify({
        scope: serverScope,
        q: deferredQuery,
        tag: effectiveTagFilter,
        tone: mergedFilters.tone,
        hue: mergedFilters.colorHue,
        domain: mergedFilters.domain,
        cat: mergedFilters.websiteCategory ?? "",
        style: mergedFilters.style,
        layout: mergedFilters.layout,
        font: mergedFilters.fontStyle,
      }),
    [serverScope, deferredQuery, effectiveTagFilter, mergedFilters],
  );

  const isDefaultUnfilteredMarketQuery =
    serverScope === "market" &&
    !deferredQuery &&
    !effectiveTagFilter &&
    mergedFilters.tone === "all" &&
    !mergedFilters.colorHue &&
    !mergedFilters.domain &&
    !mergedFilters.websiteCategory &&
    !mergedFilters.style &&
    !mergedFilters.layout &&
    !mergedFilters.fontStyle;

  const memoryMarketHit =
    isServerPaginated &&
    !isTestMode &&
    cachedMarketFirstPage &&
    cachedMarketFirstPage.key === marketQueryKey &&
    Date.now() - cachedMarketFirstPage.at < DESIGN_SYSTEMS_CACHE_TTL_MS
      ? cachedMarketFirstPage.response
      : null;

  const persistedMarketHit = useMemo(
    () =>
      !memoryMarketHit && isServerPaginated && !isTestMode && isDefaultUnfilteredMarketQuery
        ? readPersistedMarketSnapshot(marketQueryKey)
        : null,
    [
      isDefaultUnfilteredMarketQuery,
      isServerPaginated,
      isTestMode,
      marketQueryKey,
      memoryMarketHit,
    ],
  );
  const hasPersistedSnapshotRef = useRef(Boolean(persistedMarketHit));
  hasPersistedSnapshotRef.current = Boolean(persistedMarketHit);

  const initialMarketHit = memoryMarketHit ?? persistedMarketHit;

  const initialPersonalHit =
    !isServerPaginated &&
    !isTestMode &&
    cachedPersonalDesignSystems &&
    Date.now() - cachedPersonalDesignSystems.at < DESIGN_SYSTEMS_CACHE_TTL_MS
      ? cachedPersonalDesignSystems.assets
      : null;

  const [assets, setAssets] = useState<readonly DesignSystemAssetSummary[]>(
    () => initialMarketHit?.items ?? initialPersonalHit ?? [],
  );
  const [personalAssets, setPersonalAssets] = useState<readonly DesignSystemAssetSummary[]>(
    () => cachedPersonalDesignSystems?.assets ?? [],
  );
  const [serverTotal, setServerTotal] = useState<number>(() => initialMarketHit?.total ?? 0);
  const [serverCatalogTotal, setServerCatalogTotal] = useState<number>(
    () => initialMarketHit?.catalogTotal ?? 0,
  );
  const [serverHasMore, setServerHasMore] = useState<boolean>(
    () => initialMarketHit?.hasMore ?? false,
  );
  const [loading, setLoading] = useState(
    () => initialMarketHit === null && initialPersonalHit === null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [visibleCount, setVisibleCount] = useState(GALLERY_PAGE_SIZE);
  const rootContainerRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const detailRequestSeqRef = useRef(0);
  const listReqSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const prefetcherRef = useRef<PrefetchPageBuffer<DesignSystemSearchResponse> | null>(null);
  if (!prefetcherRef.current) {
    prefetcherRef.current = new PrefetchPageBuffer<DesignSystemSearchResponse>();
  }
  const detailCacheRef = useRef<Map<string, DesignSystemAsset>>(new Map());
  const assetsRef = useRef<readonly DesignSystemAssetSummary[]>([]);
  assetsRef.current = assets;
  const filterInitRef = useRef(false);

  const [selectedSummary, setSelectedSummary] = useState<DesignSystemAssetSummary | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<DesignSystemAsset | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [adoptingId, setAdoptingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const lastCreateSignalRef = useRef(createModalSignal ?? 0);

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>("url");
  const [createName, setCreateName] = useState("");
  const [createUrl, setCreateUrl] = useState("");
  const [captureMode, setCaptureMode] = useState<DesignSystemCaptureMode>("deep");
  const [createMarkdown, setCreateMarkdown] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mdFileInputRef = useRef<HTMLInputElement>(null);

  const countForScope = useCallback(
    (list: readonly DesignSystemAssetSummary[]) => {
      if (scope === "library") return list.filter((item) => !item.isPreset).length;
      if (scope === "market") return list.filter((item) => item.isPreset).length;
      return list.length;
    },
    [scope],
  );

  const loadPersonalLibrary = useCallback(async () => {
    try {
      const res = await loomDesignSystemsApi.list({ scope: "library" });
      const personal = res.assets.filter((item) => !item.isPreset);
      if (!isTestMode) {
        cachedPersonalDesignSystems = { at: Date.now(), assets: personal };
      }
      setPersonalAssets(personal);
      return personal;
    } catch {
      return [];
    }
  }, [isTestMode]);

  useEffect(() => {
    if (scope === "library") return;
    void loadPersonalLibrary();
  }, [loadPersonalLibrary, scope]);

  useEffect(() => {
    if (!onAssetsLoaded) return;
    if (scope === "market") {
      onAssetsLoaded(assets.filter((item) => item.isPreset));
    } else if (scope === "library") {
      onAssetsLoaded(assets.filter((item) => !item.isPreset));
    } else {
      onAssetsLoaded(assets);
    }
  }, [assets, onAssetsLoaded, scope]);

  const cancelWarmRef = useRef<(() => void) | null>(null);
  const warmPageCovers = useCallback((items: readonly DesignSystemAssetSummary[]) => {
    cancelWarmRef.current?.();
    cancelWarmRef.current = warmImageUrls(
      items.map(
        (it) =>
          resolveGalleryImageSources(it.coverImageUrl, { allowDirectCdn: it.isPreset }).primary,
      ),
      { maxCount: 18 },
    );
  }, []);
  useEffect(
    () => () => {
      cancelWarmRef.current?.();
      cancelWarmRef.current = null;
    },
    [],
  );

  const fetchMarketPage = useCallback(
    (pageOffset: number, includeCounts: boolean) =>
      loomDesignSystemsApi.search({
        scope: serverScope,
        ...(deferredQuery ? { q: deferredQuery } : {}),
        ...(effectiveTagFilter ? { tag: effectiveTagFilter } : {}),
        tone: mergedFilters.tone,
        ...(mergedFilters.colorHue ? { colorHue: mergedFilters.colorHue } : {}),
        ...(mergedFilters.domain ? { domain: mergedFilters.domain } : {}),
        ...(mergedFilters.websiteCategory
          ? { websiteCategory: mergedFilters.websiteCategory }
          : {}),
        ...(mergedFilters.style ? { style: mergedFilters.style } : {}),
        ...(mergedFilters.layout ? { layout: mergedFilters.layout } : {}),
        ...(mergedFilters.fontStyle ? { fontStyle: mergedFilters.fontStyle } : {}),
        offset: pageOffset,
        limit: GALLERY_PAGE_SIZE,
        includeCounts,
      }),
    [deferredQuery, effectiveTagFilter, mergedFilters, serverScope],
  );

  const scheduleMarketPrefetch = useCallback(
    (key: string, nextOffset: number) => {
      prefetcherRef.current?.prefetch(
        key,
        String(nextOffset),
        () => fetchMarketPage(nextOffset, false),
        {
          onResolved: (nextRes) => {
            warmPageCovers(nextRes.items);
          },
        },
      );
    },
    [fetchMarketPage, warmPageCovers],
  );

  const loadList = useCallback(
    async (silent = false, force = false) => {
      const seq = ++listReqSeqRef.current;

      if (isServerPaginated) {
        if (
          !force &&
          !isTestMode &&
          cachedMarketFirstPage &&
          cachedMarketFirstPage.key === marketQueryKey &&
          Date.now() - cachedMarketFirstPage.at < DESIGN_SYSTEMS_CACHE_TTL_MS
        ) {
          const hit = cachedMarketFirstPage.response;
          setAssets(hit.items);
          setServerTotal(hit.total);
          setServerCatalogTotal(hit.catalogTotal);
          setServerHasMore(hit.hasMore);
          onCountChange?.(hit.catalogTotal);
          onMarketMetaChange?.({
            counts: hit.counts,
            total: hit.total,
            catalogTotal: hit.catalogTotal,
          });
          setLoading(false);
          setRefreshing(false);
          loadingMoreRef.current = false;
          setLoadingMore(false);
          if (hit.hasMore) {
            scheduleMarketPrefetch(marketQueryKey, hit.items.length);
          }
          return;
        }

        cancelWarmRef.current?.();
        cancelWarmRef.current = null;
        prefetcherRef.current?.clear();
        loadingMoreRef.current = false;
        setLoadingMore(false);
        const hasExisting = assetsRef.current.length > 0;
        if (!silent) {
          if (hasExisting) {
            setRefreshing(true);
          } else {
            setLoading(true);
          }
        }
        setError(null);
        try {
          const res = await fetchMarketPage(0, true);
          if (listReqSeqRef.current !== seq) return;
          if (!isTestMode) {
            cachedMarketFirstPage = { at: Date.now(), key: marketQueryKey, response: res };
            if (isDefaultUnfilteredMarketQuery) {
              writePersistedMarketSnapshot(marketQueryKey, res);
            }
          }
          setAssets(res.items);
          setServerTotal(res.total);
          setServerCatalogTotal(res.catalogTotal);
          setServerHasMore(res.hasMore);
          onCountChange?.(res.catalogTotal);
          onMarketMetaChange?.({
            counts: res.counts,
            total: res.total,
            catalogTotal: res.catalogTotal,
          });
          if (res.hasMore) {
            scheduleMarketPrefetch(marketQueryKey, res.items.length);
          }
        } catch (err) {
          if (listReqSeqRef.current !== seq) return;
          if (!silent) {
            setError(err instanceof Error ? err.message : t`Failed to load design systems`);
          }
        } finally {
          if (listReqSeqRef.current === seq) {
            setLoading(false);
            setRefreshing(false);
          }
        }
        return;
      }

      if (
        !force &&
        !isTestMode &&
        cachedPersonalDesignSystems &&
        Date.now() - cachedPersonalDesignSystems.at < DESIGN_SYSTEMS_CACHE_TTL_MS
      ) {
        setAssets(cachedPersonalDesignSystems.assets);
        setPersonalAssets(cachedPersonalDesignSystems.assets);
        onCountChange?.(countForScope(cachedPersonalDesignSystems.assets));
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await loomDesignSystemsApi.list(
          scope === "library" || sourceFilter === "custom" ? { scope: "library" } : undefined,
        );
        if (listReqSeqRef.current !== seq) return;
        const personal = res.assets.filter((item) => !item.isPreset);
        if (!isTestMode) {
          cachedPersonalDesignSystems = { at: Date.now(), assets: personal };
        }
        setAssets(res.assets);
        setPersonalAssets(personal);
        onCountChange?.(countForScope(res.assets));
      } catch (err) {
        if (listReqSeqRef.current !== seq) return;
        if (!silent) {
          setError(err instanceof Error ? err.message : t`Failed to load design systems`);
        }
      } finally {
        if (listReqSeqRef.current === seq) setLoading(false);
      }
    },
    [
      countForScope,
      fetchMarketPage,
      isDefaultUnfilteredMarketQuery,
      isServerPaginated,
      isTestMode,
      marketQueryKey,
      onCountChange,
      onMarketMetaChange,
      scheduleMarketPrefetch,
      scope,
      sourceFilter,
      t,
    ],
  );

  const loadMoreMarket = useCallback(async () => {
    if (!isServerPaginated || !serverHasMore || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const seq = listReqSeqRef.current;
    const offset = assetsRef.current.length;
    try {
      const res = await prefetcherRef.current!.consumeOrFetch(marketQueryKey, String(offset), () =>
        fetchMarketPage(offset, false),
      );
      if (listReqSeqRef.current !== seq) return;
      const existingIds = new Set(assetsRef.current.map((x) => x.id));
      const freshItems = res.items.filter((x) => !existingIds.has(x.id));
      const nextOffset = offset + freshItems.length;
      setAssets((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const fresh = res.items.filter((x) => !seen.has(x.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
      setServerHasMore(res.hasMore && res.items.length > 0);
      if (res.hasMore && freshItems.length > 0) {
        scheduleMarketPrefetch(marketQueryKey, nextOffset);
      }
    } catch {
      // Non-fatal: keep existing items visible on transient tail load error
    } finally {
      if (listReqSeqRef.current === seq) {
        setLoadingMore(false);
        if (typeof window !== "undefined") {
          window.requestAnimationFrame(() => {
            loadingMoreRef.current = false;
          });
        } else {
          loadingMoreRef.current = false;
        }
      }
    }
  }, [fetchMarketPage, isServerPaginated, marketQueryKey, scheduleMarketPrefetch, serverHasMore]);

  // Hydrate parent sidebar counts immediately from persisted snapshot on mount (zero flash)
  const hydratedSnapshotMetaRef = useRef(false);
  useEffect(() => {
    if (hydratedSnapshotMetaRef.current || !persistedMarketHit) return;
    hydratedSnapshotMetaRef.current = true;
    onCountChange?.(persistedMarketHit.catalogTotal);
    onMarketMetaChange?.({
      counts: persistedMarketHit.counts,
      total: persistedMarketHit.total,
      catalogTotal: persistedMarketHit.catalogTotal,
    });
  }, [onCountChange, onMarketMetaChange, persistedMarketHit]);

  useEffect(() => {
    void loadList(hasPersistedSnapshotRef.current);
  }, [loadList]);

  useEffect(() => {
    return () => {
      prefetcherRef.current?.clear();
    };
  }, []);

  useEffect(() => {
    return onLoomCanvasEvent("loom:design-systems-updated", (detail) => {
      cachedPersonalDesignSystems = null;
      void loadPersonalLibrary();
      if (
        detail &&
        typeof detail === "object" &&
        (detail as { action?: string }).action === "market-delete" &&
        scope === "market"
      ) {
        return;
      }
      cachedMarketFirstPage = null;
      if (!isServerPaginated) {
        void loadList(true, true);
      }
    });
  }, [isServerPaginated, loadList, loadPersonalLibrary, scope]);

  useEffect(() => {
    const nextSig = createModalSignal ?? 0;
    if (nextSig > lastCreateSignalRef.current) {
      lastCreateSignalRef.current = nextSig;
      resetCreateModal();
      setShowCreateModal(true);
    }
  }, [createModalSignal]);

  const adoptedNameSet = useMemo(() => {
    const set = new Set<string>();
    for (const item of personalAssets) {
      if (!item.isPreset) {
        set.add(item.name.trim().toLowerCase());
      }
    }
    for (const item of assets) {
      if (!item.isPreset) {
        set.add(item.name.trim().toLowerCase());
      }
    }
    return set;
  }, [assets, personalAssets]);

  const adoptingIdRef = useRef<string | null>(null);
  adoptingIdRef.current = adoptingId;
  const deletingIdRef = useRef<string | null>(null);
  deletingIdRef.current = deletingId;
  const selectedAssetRef = useRef<DesignSystemAsset | null>(null);
  selectedAssetRef.current = selectedAsset;

  const handleAdoptToLibrary = useCallback(
    async (item: { id: string; name: string; coverImageUrl?: string; brandIconUrl?: string }) => {
      if (adoptingIdRef.current) return;
      setAdoptingId(item.id);
      setError(null);
      try {
        const detailRes = await loomDesignSystemsApi.get(item.id);
        const detail = detailRes.asset;
        const customTags = [
          ...detail.tags.filter(
            (tag) => !["官方精选", "官方预置", "Official Pick", "Official Preset"].includes(tag),
          ),
          t`From Inspiration`,
        ];
        const imported = await loomDesignSystemsApi.importMarkdown({
          name: detail.name,
          markdown: detail.markdown,
          source: detail.source,
          tags: [...new Set(customTags)],
          ...(detail.coverImageUrl || item.coverImageUrl
            ? { coverImageUrl: detail.coverImageUrl ?? item.coverImageUrl }
            : {}),
          ...(detail.brandIconUrl || item.brandIconUrl
            ? { brandIconUrl: detail.brandIconUrl ?? item.brandIconUrl }
            : {}),
        });
        cachedPersonalDesignSystems = null;
        emitLoomCanvasEvent("loom:design-systems-updated", { assetId: imported.asset.id });
        await loadPersonalLibrary();
        if (!isServerPaginated) {
          await loadList(true, true);
        }
        toast.success(t`Saved "${detail.name}" to Library`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : t`Failed to save to Library`;
        setError(msg);
        toast.error(humanizeUiError(err, t`Failed to save to Library`));
      } finally {
        setAdoptingId(null);
      }
    },
    [isServerPaginated, loadList, loadPersonalLibrary, t],
  );

  const closeDetail = useCallback(() => {
    detailRequestSeqRef.current += 1;
    setSelectedSummary(null);
    setSelectedAsset(null);
    setLoadingDetail(false);
  }, []);

  const openDetail = useCallback(
    async (id: string, summaryOverride?: DesignSystemAssetSummary) => {
      const seq = ++detailRequestSeqRef.current;
      const summary = summaryOverride ?? assetsRef.current.find((a) => a.id === id) ?? null;
      if (summary) {
        setSelectedSummary(summary);
      }
      const cached = detailCacheRef.current.get(id);
      if (cached) {
        setSelectedAsset(cached);
        setLoadingDetail(false);
        return;
      }
      setLoadingDetail(true);
      setError(null);
      try {
        const res = await loomDesignSystemsApi.get(id);
        if (seq !== detailRequestSeqRef.current) return;
        if (detailCacheRef.current.size > 60) {
          const oldest = detailCacheRef.current.keys().next().value;
          if (oldest) detailCacheRef.current.delete(oldest);
        }
        detailCacheRef.current.set(id, res.asset);
        setSelectedAsset(res.asset);
      } catch (err) {
        if (seq !== detailRequestSeqRef.current) return;
        const msg = err instanceof Error ? err.message : t`Failed to load design system details`;
        setSelectedSummary(null);
        setSelectedAsset(null);
        setError(msg);
        toast.error(humanizeUiError(err, t`Failed to load design system details`));
      } finally {
        if (seq === detailRequestSeqRef.current) {
          setLoadingDetail(false);
        }
      }
    },
    [t],
  );

  const counts = useMemo(() => {
    const custom = personalAssets.length;
    if (isServerPaginated || (scope === "all" && serverCatalogTotal > 0)) {
      const preset = Math.max(0, serverCatalogTotal - (serverScope === "all" ? custom : 0));
      return { all: preset + custom, preset, custom };
    }
    let preset = 0;
    let localCustom = 0;
    for (const item of assets) {
      if (item.isPreset) preset++;
      else localCustom++;
    }
    return { all: assets.length, preset, custom: localCustom };
  }, [assets, isServerPaginated, personalAssets.length, scope, serverCatalogTotal, serverScope]);

  const filtered = useMemo(() => {
    if (isServerPaginated) {
      return assets;
    }
    return assets.filter((item) => {
      if (scope === "market" && !item.isPreset) return false;
      if (scope === "library" && item.isPreset) return false;
      if (scope === "all") {
        if (sourceFilter === "preset" && !item.isPreset) return false;
        if (sourceFilter === "custom" && item.isPreset) return false;
      }
      return matchesDesignSystemFilters(item, mergedFilters, effectiveQuery, effectiveTagFilter);
    });
  }, [
    assets,
    effectiveQuery,
    effectiveTagFilter,
    isServerPaginated,
    mergedFilters,
    scope,
    sourceFilter,
  ]);

  const activeChips = useMemo(
    () => listActiveDesignSystemFilterChips(mergedFilters),
    [mergedFilters],
  );
  const scopeTotalCount = useMemo(
    () => (isServerPaginated ? serverCatalogTotal : countForScope(assets)),
    [assets, countForScope, isServerPaginated, serverCatalogTotal],
  );
  const matchedTotalCount = isServerPaginated ? serverTotal : filtered.length;

  useEffect(() => {
    setVisibleCount(GALLERY_PAGE_SIZE);
    if (!filterInitRef.current) {
      filterInitRef.current = true;
      return;
    }
    setSelectedSummary((prev) => (prev ? null : prev));
    setSelectedAsset((prev) => (prev ? null : prev));
    const scroller = findScrollContainer(rootContainerRef.current);
    if (scroller) scroller.scrollTop = 0;
  }, [scope, sourceFilter, mergedFilters, effectiveTagFilter, effectiveQuery]);

  const activeModalId = selectedSummary?.id ?? selectedAsset?.id ?? null;
  const selectedFilteredIndex = useMemo(() => {
    if (!activeModalId) return -1;
    return filtered.findIndex((item) => item.id === activeModalId);
  }, [activeModalId, filtered]);

  const prevDetailItem = useMemo(() => {
    if (filtered.length <= 1 || selectedFilteredIndex < 0) return null;
    const prevIdx = selectedFilteredIndex > 0 ? selectedFilteredIndex - 1 : filtered.length - 1;
    return filtered[prevIdx] ?? null;
  }, [filtered, selectedFilteredIndex]);

  const nextDetailItem = useMemo(() => {
    if (filtered.length <= 1 || selectedFilteredIndex < 0) return null;
    const nextIdx = selectedFilteredIndex < filtered.length - 1 ? selectedFilteredIndex + 1 : 0;
    return filtered[nextIdx] ?? null;
  }, [filtered, selectedFilteredIndex]);

  const handlePrevDetail = useCallback(() => {
    if (prevDetailItem) void openDetail(prevDetailItem.id, prevDetailItem);
  }, [openDetail, prevDetailItem]);

  const handleNextDetail = useCallback(() => {
    if (nextDetailItem) void openDetail(nextDetailItem.id, nextDetailItem);
  }, [nextDetailItem, openDetail]);

  const visibleItems = useMemo(
    () => (isServerPaginated ? filtered : filtered.slice(0, visibleCount)),
    [filtered, isServerPaginated, visibleCount],
  );
  const hasMore = isServerPaginated ? serverHasMore : visibleCount < filtered.length;

  useEffect(() => {
    if (isServerPaginated || !hasMore || loading) return;
    const upcoming = filtered.slice(visibleCount, visibleCount + 24);
    if (upcoming.length === 0) return;
    return warmImageUrls(
      upcoming.map(
        (it) =>
          resolveGalleryImageSources(it.coverImageUrl, { allowDirectCdn: it.isPreset }).primary,
      ),
      { maxCount: 24 },
    );
  }, [filtered, hasMore, isServerPaginated, loading, visibleCount]);

  const filteredLengthRef = useRef(filtered.length);
  filteredLengthRef.current = filtered.length;

  useEffect(() => {
    if (!hasMore || loading || loadingMore || loadingDetail || activeModalId) return;
    const node = loadMoreRef.current;
    if (!node) return;

    const scrollRoot = findScrollContainer(node);
    const loadNextPage = () => {
      if (isServerPaginated) {
        void loadMoreMarket();
        return;
      }
      startTransition(() => {
        setVisibleCount((prev) => Math.min(filteredLengthRef.current, prev + GALLERY_PAGE_SIZE));
      });
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (scrollRoot && scrollRoot.clientHeight <= 0) return;
          if (
            entries.some(
              (e) =>
                e.isIntersecting &&
                (e.boundingClientRect.width > 0 || e.boundingClientRect.height > 0),
            )
          ) {
            loadNextPage();
          }
        },
        { root: scrollRoot, rootMargin: "900px 0px" },
      );
      observer.observe(node);
    }

    const rafId = window.requestAnimationFrame(() => {
      if (scrollRoot) {
        if (scrollRoot.clientHeight <= 0 || scrollRoot.scrollHeight <= 0) return;
        if (scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 900) {
          loadNextPage();
        }
      } else {
        const rect = node.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        if (rect.top <= window.innerHeight + 900) {
          loadNextPage();
        }
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [
    activeModalId,
    hasMore,
    isServerPaginated,
    loadMoreMarket,
    loading,
    loadingDetail,
    loadingMore,
    visibleCount,
    visibleItems.length,
  ]);

  const handleExport = useCallback(
    async (id: string) => {
      setError(null);
      try {
        const res = await loomDesignSystemsApi.exportBundle(id);
        const slug =
          res.bundle.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-") || "design-system";
        triggerDownloadText(
          `${slug}-DESIGN.md`,
          res.bundle.files["DESIGN.md"],
          "text/markdown;charset=utf-8",
        );
        triggerDownloadText(
          `${slug}-tokens.css`,
          res.bundle.files["tokens.css"],
          "text/css;charset=utf-8",
        );
        toast.success(t`Exported DESIGN.md and tokens.css`);
      } catch (err) {
        setError(err instanceof Error ? err.message : t`Failed to export bundle`);
      }
    },
    [t],
  );

  const { confirm, dialog: confirmDialog } = useConfirm();

  const handleDelete = useCallback(
    async (item: { id: string; name: string; isPreset: boolean }) => {
      if (deletingIdRef.current) return;
      if (item.isPreset || scope === "market") {
        setError(t`Official featured presets are protected and cannot be deleted directly.`);
        return;
      }
      const ok = await confirm({
        title: t`Delete design system "${item.name}"?`,
        description: t`This will permanently remove the design system and its version history. This cannot be undone.`,
        confirmLabel: t`Delete`,
      });
      if (!ok) return;
      setDeletingId(item.id);
      setError(null);
      try {
        await loomDesignSystemsApi.remove(item.id, false);
        if (selectedAssetRef.current?.id === item.id) closeDetail();
        detailCacheRef.current.delete(item.id);
        cachedMarketFirstPage = null;
        const nextAssets = assetsRef.current.filter((a) => a.id !== item.id);
        const nextPersonal = personalAssets.filter((a) => a.id !== item.id);
        if (!isTestMode) {
          cachedPersonalDesignSystems = { at: Date.now(), assets: nextPersonal };
        }
        setAssets(nextAssets);
        setPersonalAssets(nextPersonal);
        if (isServerPaginated) {
          setServerTotal((prev) => Math.max(0, prev - 1));
          setServerCatalogTotal((prev) => Math.max(0, prev - 1));
          onCountChange?.(Math.max(0, serverCatalogTotal - 1));
        } else {
          onCountChange?.(countForScope(nextAssets));
        }
        emitLoomCanvasEvent("loom:design-systems-updated", {
          assetId: item.id,
          action: "delete",
        });
        toast.success(t`Deleted design system "${item.name}"`);
      } catch (err) {
        setError(err instanceof Error ? err.message : t`Failed to delete design system`);
      } finally {
        setDeletingId(null);
      }
    },
    [
      closeDetail,
      confirm,
      countForScope,
      isServerPaginated,
      isTestMode,
      onCountChange,
      personalAssets,
      scope,
      serverCatalogTotal,
      t,
    ],
  );

  const handleOpenDetailSync = useCallback(
    (id: string) => {
      void openDetail(id);
    },
    [openDetail],
  );
  const handleAdoptSync = useCallback(
    (item: DesignSystemAssetSummary) => {
      void handleAdoptToLibrary(item);
    },
    [handleAdoptToLibrary],
  );
  const handleExportSync = useCallback(
    (id: string) => {
      void handleExport(id);
    },
    [handleExport],
  );
  const handleDeleteSync = useCallback(
    (item: DesignSystemAssetSummary) => {
      void handleDelete(item);
    },
    [handleDelete],
  );

  function resetCreateModal() {
    setCreateName("");
    setCreateUrl("");
    setCreateMarkdown("");
    setCaptureMode("deep");
    setSelectedFile(null);
    setCreateError(null);
    setCreating(false);
  }

  async function handleCreateSubmit() {
    setCreateError(null);
    setCreating(true);
    try {
      let created: DesignSystemAsset;
      let extractedDepth: "full" | "visual" | undefined;
      let fallbackReason: string | undefined;
      if (createMode === "url") {
        const cleanUrl = createUrl.trim();
        if (!/^https?:\/\//i.test(cleanUrl)) {
          throw new Error(t`Enter a valid URL starting with http:// or https://`);
        }
        const res = await loomDesignSystemsApi.extract({
          mode: "url",
          url: cleanUrl,
          captureMode,
          ...(createName.trim() ? { name: createName.trim() } : {}),
        });
        created = res.asset;
        extractedDepth = res.extractedDepth;
        fallbackReason = res.fallbackReason;
      } else if (createMode === "image") {
        if (!selectedFile) {
          throw new Error(t`Select a reference image first`);
        }
        const base64 = await fileToBase64(selectedFile);
        const res = await loomDesignSystemsApi.extract({
          mode: "image",
          base64,
          filename: selectedFile.name,
          mime: selectedFile.type,
          captureMode,
          ...(createName.trim() ? { name: createName.trim() } : {}),
        });
        created = res.asset;
        extractedDepth = res.extractedDepth;
      } else {
        if (!createMarkdown.trim()) {
          throw new Error(t`Paste or upload DESIGN.md content`);
        }
        const res = await loomDesignSystemsApi.importMarkdown({
          markdown: createMarkdown,
          ...(createName.trim() ? { name: createName.trim() } : {}),
        });
        created = res.asset;
      }

      const wasDeepRequested = createMode === "url" && captureMode === "deep";
      setShowCreateModal(false);
      resetCreateModal();
      cachedPersonalDesignSystems = null;
      cachedMarketFirstPage = null;
      emitLoomCanvasEvent("loom:design-systems-updated", { assetId: created.id });
      await loadPersonalLibrary();
      await loadList(false, true);
      setSelectedAsset(created);
      if (wasDeepRequested && extractedDepth !== "full") {
        toast.warning(
          fallbackReason
            ? t`Design system "${created.name}" created as visual spec (deep synthesis fell back: ${fallbackReason})`
            : t`Design system "${created.name}" created as visual spec (connect a default multimodal model for full multi-act extraction)`,
        );
      } else {
        toast.success(
          t`Design system "${created.name}" created and scored ${created.audit.totalScore}/100`,
        );
      }
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : t`Failed to extract or import`);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div
      ref={rootContainerRef}
      className={
        embedded
          ? "flex shrink-0 flex-col pt-1 pb-12"
          : "rk-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5"
      }
    >
      {/* Unified Detail Modal (matches Visual Gallery & Web Inspiration modals) */}
      <DesignSystemDetailModal
        summary={selectedSummary}
        asset={selectedAsset}
        showSaveToLibrary={Boolean((selectedSummary ?? selectedAsset)?.isPreset)}
        isAdopted={Boolean(
          (selectedSummary ?? selectedAsset) &&
            adoptedNameSet.has((selectedSummary ?? selectedAsset)!.name.trim().toLowerCase()),
        )}
        isAdopting={Boolean(activeModalId && adoptingId === activeModalId)}
        prevVisualUrl={
          prevDetailItem ? resolveDesignSystemPrimaryVisualUrl(prevDetailItem) : undefined
        }
        nextVisualUrl={
          nextDetailItem ? resolveDesignSystemPrimaryVisualUrl(nextDetailItem) : undefined
        }
        onClose={closeDetail}
        onPrev={prevDetailItem ? handlePrevDetail : undefined}
        onNext={nextDetailItem ? handleNextDetail : undefined}
        onSelectSimilar={(id, sim) => void openDetail(id, sim)}
        onSelectTag={(tag) => {
          closeDetail();
          if (onSelectTag) {
            onSelectTag(tag);
          } else {
            setQuery(tag);
          }
        }}
        onSaveToLibrary={
          (selectedSummary ?? selectedAsset)?.isPreset
            ? () => void handleAdoptToLibrary((selectedSummary ?? selectedAsset)!)
            : undefined
        }
        onUseInChat={
          (selectedSummary ?? selectedAsset) && onUseInChat
            ? () => {
                const target = (selectedSummary ?? selectedAsset)!;
                closeDetail();
                onUseInChat(target);
              }
            : undefined
        }
        onExport={activeModalId ? () => void handleExport(activeModalId) : undefined}
        onDelete={
          (selectedSummary ?? selectedAsset) &&
          scope !== "market" &&
          !(selectedSummary ?? selectedAsset)!.isPreset
            ? () => void handleDelete((selectedSummary ?? selectedAsset)!)
            : undefined
        }
      />

      {/* Gallery Grid View (stays visible behind modal so scroll position never shifts) */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <InspirationTopProgressBar active={refreshing} />
        {/* Clean Top Controls Bar */}
        {!hideToolbar ? (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <ListSearchInput
                query={query}
                setQuery={setQuery}
                label={t`Search design systems`}
                placeholder={
                  scope === "library"
                    ? t`Search my design systems, fonts, or tags…`
                    : t`Search styles, fonts, materials, or tags…`
                }
                shape="pill"
                size="default"
                surface="card"
                className="w-72 max-w-full"
              />

              {scope === "all" ? (
                <div
                  role="group"
                  aria-label={t`Design system source filter`}
                  className="inline-flex items-center gap-0.5 rounded-full bg-muted/85 p-0.5"
                >
                  {(
                    [
                      { id: "all", label: t`All ${counts.all}` },
                      { id: "preset", label: t`Official ${counts.preset}` },
                      { id: "custom", label: t`Extracted ${counts.custom}` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSourceFilter(f.id)}
                      className={`h-7 whitespace-nowrap rounded-full px-3 text-label font-medium tabular-nums transition-all ${
                        sourceFilter === f.id
                          ? "bg-card text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div
                role="group"
                aria-label={t`Design system theme filter`}
                className="inline-flex items-center gap-0.5 rounded-full bg-muted/70 p-0.5"
              >
                {(
                  [
                    { id: "all", label: t`All tones` },
                    { id: "light", label: t`Light` },
                    { id: "dark", label: t`Dark` },
                  ] as const
                ).map((tone) => (
                  <button
                    key={tone.id}
                    type="button"
                    onClick={() => setToneFilter(tone.id)}
                    className={`h-7 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-all ${
                      toneFilter === tone.id
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {tone.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {scope === "library" && onBrowseMarket ? (
                <button
                  type="button"
                  onClick={onBrowseMarket}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card px-3.5 text-body-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted/60"
                >
                  <Compass className="size-3.5 text-muted-foreground" />
                  <span>{t`Browse Inspiration`}</span>
                </button>
              ) : null}
              <Button
                size="sm"
                onClick={() => {
                  resetCreateModal();
                  setShowCreateModal(true);
                }}
                className="h-9 gap-1.5 rounded-full px-4 shadow-[0_4px_14px_rgba(20,21,24,0.14)]"
              >
                <Plus className="size-4" />
                <span>{t`New design system`}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {hideToolbar && (activeChips.length > 0 || effectiveQuery.trim().length > 0) ? (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-caption font-medium tabular-nums text-muted-foreground">
                {t`${matchedTotalCount} / ${scopeTotalCount} specs`}
              </span>
              {activeChips.map((chip) => {
                const chipLabel = i18n._(chip.label);
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => onRemoveExternalFilter?.(chip.key)}
                    className="inline-flex h-6 items-center gap-1 rounded-full bg-card px-2.5 text-caption font-medium text-foreground shadow-2xs ring-1 ring-border/50 transition-colors hover:bg-secondary"
                  >
                    <span>{chipLabel}</span>
                    <X className="size-3 text-muted-foreground" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
            {onClearExternalFilters ? (
              <button
                type="button"
                onClick={onClearExternalFilters}
                className="text-caption font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {t`Clear all`}
              </button>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <FailureStateCard
            variant="bar"
            className="mb-4"
            error={error}
            reason={humanizeUiError(error)}
            onDismiss={() => setError(null)}
          />
        ) : null}

        {loading ? (
          <InspirationMasonrySkeleton
            variant="design-system"
            columns={4}
            itemsPerColumn={3}
            srLabel={t`Loading design systems…`}
          />
        ) : filtered.length === 0 ? (
          <div className="grid flex-1 place-items-center py-16 text-center">
            <div className="max-w-md">
              <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <Layers className="size-5" />
              </div>
              <h2 className="text-body-lg font-semibold text-foreground">
                {(scope === "library" || sourceFilter === "custom") && counts.custom === 0
                  ? t`No personal design systems in Library yet`
                  : t`No matching design systems`}
              </h2>
              <p className="mt-1.5 text-body-sm text-muted-foreground">
                {(scope === "library" || sourceFilter === "custom") && counts.custom === 0
                  ? t`Curated official presets live in Inspiration -> Design Systems. Save any you like in one click, or create your own from a URL or image below.`
                  : scope === "market"
                    ? t`Try clearing your search or switching filters on the left to view all curated design systems.`
                    : t`Click "New design system" in the top right to paste a URL, upload a reference image, or import DESIGN.md.`}
              </p>
              {scope === "library" && counts.custom === 0 ? (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  {onBrowseMarket ? (
                    <Button
                      size="sm"
                      onClick={onBrowseMarket}
                      className="h-9 gap-1.5 rounded-full px-4"
                    >
                      <Compass className="size-4" />
                      <span>{t`Browse Inspiration`}</span>
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      resetCreateModal();
                      setShowCreateModal(true);
                    }}
                    className="h-9 gap-1.5 rounded-full px-4"
                  >
                    <Plus className="size-4" />
                    <span>{t`Create or extract design system`}</span>
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          /* Pure Full-Bleed Gallery Cards (1 -> 2 -> 3 default -> 4 max cols via @container) */
          <>
            <div
              className="@container transition-opacity duration-150"
              style={refreshing ? { opacity: 0.72 } : undefined}
            >
              <div className="grid grid-cols-1 gap-x-4 gap-y-5 @min-[580px]:grid-cols-2 @min-[840px]:grid-cols-3 @min-[1340px]:grid-cols-4">
                {visibleItems.map((item, idx) => (
                  <DesignSystemGalleryCard
                    key={item.id}
                    item={item}
                    index={idx}
                    scope={scope}
                    isAdopted={adoptedNameSet.has(item.name.trim().toLowerCase())}
                    isAdopting={adoptingId === item.id}
                    isDeleting={deletingId === item.id}
                    onOpenDetail={handleOpenDetailSync}
                    onUseInChat={onUseInChat}
                    onAdoptToLibrary={handleAdoptSync}
                    onExport={handleExportSync}
                    onDelete={handleDeleteSync}
                  />
                ))}
                {loadingMore
                  ? Array.from({ length: 4 }, (_, sIdx) => (
                      <div
                        key={`tail-sk-${sIdx}`}
                        aria-hidden="true"
                        className="flex min-w-0 flex-col"
                      >
                        <div className="loom-insp-shimmer aspect-[16/10] w-full rounded-2xl border border-border/35 bg-muted/40" />
                        <div className="mt-2 flex items-center justify-between gap-2 px-1">
                          <div className="loom-insp-shimmer h-3.5 w-2/3 rounded-full bg-muted/50" />
                          <div className="flex items-center gap-1">
                            <span className="size-2 rounded-full bg-muted/60" />
                            <span className="size-2 rounded-full bg-muted/60" />
                          </div>
                        </div>
                      </div>
                    ))
                  : null}
              </div>
            </div>

            <div
              ref={loadMoreRef}
              className="mt-6 flex min-h-10 items-center justify-center gap-3 py-3 text-label text-muted-foreground"
            >
              {hasMore ? (
                <span className="inline-flex items-center gap-2 opacity-60">
                  <LoaderCircle className="size-3.5 animate-spin" />
                  <span className="tabular-nums">
                    {t`Loaded ${visibleItems.length} / ${matchedTotalCount} design systems`}
                  </span>
                </span>
              ) : matchedTotalCount > 0 ? (
                <span className="tabular-nums">{t`Showing all ${visibleItems.length} design systems`}</span>
              ) : null}
            </div>
          </>
        )}
      </div>

      {loadingDetail && !selectedAsset ? (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border/80 bg-card/95 px-4 py-2 text-label font-medium text-foreground shadow-lg backdrop-blur-sm">
          <LoaderCircle className="size-3.5 animate-spin text-muted-foreground" />
          <span>{t`Opening design system details…`}</span>
        </div>
      ) : null}

      {showCreateModal ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t`New design system`}
          className="fixed inset-0 z-[var(--z-modal,60)] flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-lg overflow-hidden rounded-[16px] border border-border/80 bg-dialog shadow-[0_18px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)]">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div>
                <h2 className="text-body-lg font-semibold text-foreground">{t`New design system`}</h2>
                <p className="mt-0.5 text-label text-muted-foreground">
                  {t`Automatically extracts colors, typography, and materials with contrast checks into visual cards and DESIGN.md`}
                </p>
              </div>
              <button
                type="button"
                aria-label={t`Close modal`}
                onClick={() => setShowCreateModal(false)}
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
                {(
                  [
                    { id: "url", label: t`URL`, icon: Globe },
                    { id: "image", label: t`Image`, icon: ImageIcon },
                    { id: "markdown", label: t`Import MD`, icon: FileCode2 },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = createMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setCreateMode(m.id);
                        setCreateError(null);
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-label font-medium transition-all ${
                        active
                          ? "bg-card text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Icon className="size-3.5" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="mb-1.5 block text-label font-medium text-foreground">
                  {t`Design system name (optional)`}
                </label>
                <input
                  type="text"
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  placeholder={t`e.g. Minimal Frosted Glass System`}
                  className="h-9 w-full rounded-lg border border-input bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </div>

              {createMode === "url" ? (
                <div className="space-y-3">
                  <div>
                    <label className="mb-1.5 block text-label font-medium text-foreground">
                      {t`Target webpage URL`}
                    </label>
                    <input
                      type="url"
                      value={createUrl}
                      onChange={(e) => setCreateUrl(e.target.value)}
                      placeholder="https://linear.app"
                      className="h-9 w-full rounded-lg border border-input bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
                    />
                  </div>
                  <div className="flex items-center gap-2 text-label">
                    <span className="text-muted-foreground">{t`Capture mode:`}</span>
                    {(["quick", "deep"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setCaptureMode(m)}
                        className={`rounded-full px-3 py-1 text-label font-medium ${
                          captureMode === m
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {m === "quick" ? t`Quick extract (~8s)` : t`Deep extract`}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {createMode === "image" ? (
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/35 px-4 py-8 text-center transition-colors hover:border-foreground/30 hover:bg-muted/55"
                  >
                    <Upload className="mb-2 size-6 text-muted-foreground" />
                    <div className="text-body-sm font-medium text-foreground">
                      {selectedFile
                        ? selectedFile.name
                        : t`Click to choose reference image (auto-strips showcase frames)`}
                    </div>
                    <div className="mt-1 text-label text-muted-foreground">
                      {t`Supports PNG / JPG / WebP`}
                    </div>
                  </button>
                </div>
              ) : null}

              {createMode === "markdown" ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-label font-medium text-foreground">
                      {t`Paste DESIGN.md content`}
                    </label>
                    <input
                      ref={mdFileInputRef}
                      type="file"
                      accept=".md,.markdown,text/markdown,text/plain"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        void file.text().then((txt) => {
                          setCreateMarkdown(txt);
                          if (!createName.trim()) {
                            setCreateName(file.name.replace(/\.[^.]+$/, ""));
                          }
                        });
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => mdFileInputRef.current?.click()}
                      className="text-label font-medium text-foreground underline-offset-2 hover:underline"
                    >
                      {t`Load from local .md file`}
                    </button>
                  </div>
                  <textarea
                    rows={7}
                    value={createMarkdown}
                    onChange={(e) => setCreateMarkdown(e.target.value)}
                    placeholder={t`Paste DESIGN.md following v2.4 / standard YAML spec…`}
                    className="w-full rounded-lg border border-input bg-background p-3 font-mono text-label text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
                  />
                </div>
              ) : null}

              <InlineFieldError message={createError ? humanizeUiError(createError) : null} />
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
              <Button
                size="sm"
                variant="ghost"
                disabled={creating}
                onClick={() => setShowCreateModal(false)}
              >
                {t`Cancel`}
              </Button>
              <Button
                size="sm"
                disabled={creating}
                onClick={() => void handleCreateSubmit()}
                className="gap-1.5 rounded-full px-5"
              >
                {creating ? <Spinner className="size-3.5" /> : <Sparkles className="size-3.5" />}
                <span>{creating ? t`Extracting & auditing…` : t`Generate design system`}</span>
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {confirmDialog}
    </div>
  );
}
