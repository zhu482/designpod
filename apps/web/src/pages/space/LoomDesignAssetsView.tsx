import { useLingui } from "@lingui/react/macro";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
  DesignSystemCaptureMode,
} from "@designpod/canvas-contracts/design-system";
import {
  Button,
  FailureStateCard,
  humanizeUiError,
  InlineFieldError,
  ListSearchInput,
  Spinner,
  toast,
} from "@designpod/ui-web";
import {
  ArrowLeft,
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
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import type { MiniSpecimenPalette } from "../../components/design-system/DesignSystemVisualizerCard";
import {
  DesignSystemMiniScreen,
  DesignSystemVisualizerCard,
} from "../../components/design-system/DesignSystemVisualizerCard";
import type { DesignSystemFilterState } from "../../components/design-system/design-system-filters";
import {
  EMPTY_DESIGN_SYSTEM_FILTERS,
  listActiveDesignSystemFilterChips,
  matchesDesignSystemFilters,
} from "../../components/design-system/design-system-filters";
import { resolveGalleryImageSources } from "../../lib/loom/gallery-image-url";
import { loomDesignSystemsApi } from "../../lib/loom/loom-api-client";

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
  const palette = useMemo(() => summaryToMiniPalette(item), [item]);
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
  const eager = index < 12;
  const hasCover = Boolean(coverSrc) && !imgBroken;
  const showDelete = !item.isPreset || scope === "market";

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
      <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-border/55 bg-muted/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_34px_rgba(12,18,24,0.09)]">
        <button
          type="button"
          onClick={() => onOpenDetail(item.id)}
          aria-label={item.name}
          className="block size-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {hasCover ? (
            <img
              src={coverSrc}
              alt={item.name}
              loading={eager ? "eager" : "lazy"}
              decoding="async"
              fetchPriority={eager ? "high" : "low"}
              referrerPolicy="no-referrer"
              onLoad={() => setImgLoaded(true)}
              onError={() => {
                if (
                  !useFallbackSrc &&
                  coverSources.fallback &&
                  coverSources.fallback !== coverSources.primary
                ) {
                  setUseFallbackSrc(true);
                  return;
                }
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

        {/* Quiet Top-Right Utility Icons (Hover Only) */}
        <div className="pointer-events-none absolute top-2.5 right-2.5 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
          <button
            type="button"
            title={t`Export bundle`}
            aria-label={t`Export ${item.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onExport(item.id);
            }}
            className="pointer-events-auto flex size-7 items-center justify-center rounded-full bg-neutral-950/80 text-white ring-1 ring-white/15 backdrop-blur-md transition-colors hover:bg-neutral-950"
          >
            <Download className="size-3.5" />
          </button>
          {showDelete ? (
            <button
              type="button"
              disabled={isDeleting}
              title={
                item.isPreset
                  ? t`Remove from market (added to server sync deletion list)`
                  : t`Delete design system`
              }
              aria-label={t`Delete ${item.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onDelete(item);
              }}
              className="pointer-events-auto flex size-7 items-center justify-center rounded-full bg-neutral-950/80 text-white ring-1 ring-white/15 backdrop-blur-md transition-colors hover:bg-destructive disabled:opacity-50"
            >
              {isDeleting ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
            </button>
          ) : null}
        </div>

        {/* Clean Hover Primary Actions Scrim */}
        {onUseInChat || (scope === "market" && item.isPreset) ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-end gap-1.5 bg-gradient-to-t from-black/60 via-black/20 to-transparent px-3 pt-8 pb-2.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
            {scope === "market" && item.isPreset ? (
              <button
                type="button"
                disabled={isAdopting}
                title={
                  isAdopted
                    ? t`Saved to Library (click to save another copy)`
                    : t`Save to my Library`
                }
                aria-label={t`Save ${item.name} to Library`}
                onClick={(e) => {
                  e.stopPropagation();
                  onAdoptToLibrary(item);
                }}
                className="pointer-events-auto inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full bg-neutral-950/85 px-2.5 text-label font-medium text-white shadow-sm ring-1 ring-white/15 backdrop-blur-md transition-colors hover:bg-neutral-950 disabled:opacity-60"
              >
                {isAdopting ? (
                  <LoaderCircle className="size-3 animate-spin" />
                ) : isAdopted ? (
                  <BookmarkCheck className="size-3" />
                ) : (
                  <BookmarkPlus className="size-3" />
                )}
                <span>{isAdopted ? t`Saved` : t`Save`}</span>
              </button>
            ) : null}
            {onUseInChat ? (
              <button
                type="button"
                title={t`Use this design system in chat`}
                aria-label={t`Use ${item.name} in chat`}
                onClick={(e) => {
                  e.stopPropagation();
                  onUseInChat(item);
                }}
                className="pointer-events-auto inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full bg-neutral-950 px-3 text-label font-medium text-white shadow-sm ring-1 ring-white/15 transition-colors hover:bg-neutral-900"
              >
                <span>{t`Use`}</span>
              </button>
            ) : null}
          </div>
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
  readonly onClearExternalFilters?: () => void;
  readonly onRemoveExternalFilter?: (key: keyof DesignSystemFilterState) => void;
  readonly onBrowseMarket?: () => void;
  readonly onSelectTag?: (tag: string) => void;
  readonly onUseInChat?: (
    asset: Pick<DesignSystemAssetSummary, "id" | "name" | "description">,
  ) => void;
}

const DESIGN_SYSTEMS_CACHE_TTL_MS = 60_000;
let cachedDesignSystemsList: { at: number; assets: readonly DesignSystemAssetSummary[] } | null =
  null;

/**
 * Refero-inspired Editorial Design Assets Gallery & Detail View.
 * Renders as:
 * - Public curated market under 灵感 → 画廊 → 设计规范 (`scope="market"`)
 * - Personal design assets under 资料库 → 设计规范 (`scope="library"`)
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
  const initialCached =
    !isTestMode &&
    cachedDesignSystemsList &&
    Date.now() - cachedDesignSystemsList.at < DESIGN_SYSTEMS_CACHE_TTL_MS
      ? cachedDesignSystemsList.assets
      : null;
  const [assets, setAssets] = useState<readonly DesignSystemAssetSummary[]>(
    () => initialCached ?? [],
  );
  const [loading, setLoading] = useState(() => initialCached === null);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [toneFilter, setToneFilter] = useState<ToneFilter>("all");
  const [visibleCount, setVisibleCount] = useState(GALLERY_PAGE_SIZE);
  const rootContainerRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const savedScrollTopRef = useRef<number | null>(null);
  const prevSelectedIdRef = useRef<string | null>(null);
  const detailRequestSeqRef = useRef(0);
  const filterInitRef = useRef(false);

  const [selectedAsset, setSelectedAsset] = useState<DesignSystemAsset | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [adoptingId, setAdoptingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const lastCreateSignalRef = useRef(createModalSignal ?? 0);

  const effectiveQuery = externalQuery !== undefined ? externalQuery : query;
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

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>("url");
  const [createName, setCreateName] = useState("");
  const [createUrl, setCreateUrl] = useState("");
  const [captureMode, setCaptureMode] = useState<DesignSystemCaptureMode>("quick");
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

  const loadList = useCallback(
    async (silent = false, force = false) => {
      if (
        !force &&
        !isTestMode &&
        cachedDesignSystemsList &&
        Date.now() - cachedDesignSystemsList.at < DESIGN_SYSTEMS_CACHE_TTL_MS
      ) {
        setAssets(cachedDesignSystemsList.assets);
        onCountChange?.(countForScope(cachedDesignSystemsList.assets));
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await loomDesignSystemsApi.list();
        if (!isTestMode) {
          cachedDesignSystemsList = { at: Date.now(), assets: res.assets };
        }
        setAssets(res.assets);
        onCountChange?.(countForScope(res.assets));
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : t`Failed to load design systems`);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [countForScope, isTestMode, onCountChange],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    return onLoomCanvasEvent("loom:design-systems-updated", (detail) => {
      if (
        detail &&
        typeof detail === "object" &&
        (detail as { action?: string }).action === "market-delete" &&
        scope === "market"
      ) {
        return;
      }
      cachedDesignSystemsList = null;
      void loadList(true, true);
    });
  }, [loadList, scope]);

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
    for (const item of assets) {
      if (!item.isPreset) {
        set.add(item.name.trim().toLowerCase());
      }
    }
    return set;
  }, [assets]);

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
        cachedDesignSystemsList = null;
        emitLoomCanvasEvent("loom:design-systems-updated", { assetId: imported.asset.id });
        await loadList(true, true);
        toast.success(t`Saved "${detail.name}" to Library`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : t`Failed to save to Library`;
        setError(msg);
        toast.error(humanizeUiError(err, t`Failed to save to Library`));
      } finally {
        setAdoptingId(null);
      }
    },
    [loadList, t],
  );

  const openDetail = useCallback(
    async (id: string) => {
      if (!selectedAssetRef.current) {
        const scroller = findScrollContainer(rootContainerRef.current);
        savedScrollTopRef.current = scroller ? scroller.scrollTop : window.scrollY;
      }
      const seq = ++detailRequestSeqRef.current;
      setLoadingDetail(true);
      setError(null);
      try {
        const res = await loomDesignSystemsApi.get(id);
        if (seq !== detailRequestSeqRef.current) return;
        setSelectedAsset(res.asset);
      } catch (err) {
        if (seq !== detailRequestSeqRef.current) return;
        setError(err instanceof Error ? err.message : t`Failed to load design system details`);
      } finally {
        if (seq === detailRequestSeqRef.current) {
          setLoadingDetail(false);
        }
      }
    },
    [t],
  );

  const counts = useMemo(() => {
    let preset = 0;
    let custom = 0;
    for (const item of assets) {
      if (item.isPreset) preset++;
      else custom++;
    }
    return { all: assets.length, preset, custom };
  }, [assets]);

  const filtered = useMemo(() => {
    return assets.filter((item) => {
      if (scope === "market" && !item.isPreset) return false;
      if (scope === "library" && item.isPreset) return false;
      if (scope === "all") {
        if (sourceFilter === "preset" && !item.isPreset) return false;
        if (sourceFilter === "custom" && item.isPreset) return false;
      }
      return matchesDesignSystemFilters(item, mergedFilters, effectiveQuery, effectiveTagFilter);
    });
  }, [assets, scope, sourceFilter, mergedFilters, effectiveTagFilter, effectiveQuery]);

  const activeChips = useMemo(
    () => listActiveDesignSystemFilterChips(mergedFilters),
    [mergedFilters],
  );
  const scopeTotalCount = useMemo(() => countForScope(assets), [assets, countForScope]);

  useEffect(() => {
    setVisibleCount(GALLERY_PAGE_SIZE);
    if (!filterInitRef.current) {
      filterInitRef.current = true;
      return;
    }
    savedScrollTopRef.current = null;
    setSelectedAsset((prev) => (prev ? null : prev));
    const scroller = findScrollContainer(rootContainerRef.current);
    if (scroller) scroller.scrollTop = 0;
  }, [scope, sourceFilter, mergedFilters, effectiveTagFilter, effectiveQuery]);

  useLayoutEffect(() => {
    const prevId = prevSelectedIdRef.current;
    const nextId = selectedAsset?.id ?? null;
    prevSelectedIdRef.current = nextId;

    const scroller = findScrollContainer(rootContainerRef.current);

    if (!prevId && nextId) {
      if (scroller) {
        scroller.scrollTop = 0;
      } else {
        window.scrollTo({ top: 0, behavior: "auto" });
      }
      return undefined;
    }

    if (prevId && !nextId && savedScrollTopRef.current !== null) {
      const targetTop = savedScrollTopRef.current;
      savedScrollTopRef.current = null;
      const applyScroll = () => {
        const currentScroller = findScrollContainer(rootContainerRef.current);
        if (currentScroller) {
          currentScroller.scrollTop = targetTop;
        } else {
          window.scrollTo({ top: targetTop, behavior: "auto" });
        }
      };
      applyScroll();
      const rafId = window.requestAnimationFrame(applyScroll);
      return () => window.cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [selectedAsset]);

  useEffect(() => {
    if (!selectedAsset || showCreateModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setSelectedAsset(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedAsset, showCreateModal]);

  const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const hasMore = visibleCount < filtered.length;

  const filteredLengthRef = useRef(filtered.length);
  filteredLengthRef.current = filtered.length;

  useEffect(() => {
    if (!hasMore || loading || loadingDetail || selectedAsset) return;
    const node = loadMoreRef.current;
    if (!node) return;

    const scrollRoot = findScrollContainer(node);
    const loadNextPage = () => {
      startTransition(() => {
        setVisibleCount((prev) => Math.min(filteredLengthRef.current, prev + GALLERY_PAGE_SIZE));
      });
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            loadNextPage();
          }
        },
        { root: scrollRoot, rootMargin: "1000px 0px" },
      );
      observer.observe(node);
    }

    const rafId = window.requestAnimationFrame(() => {
      if (scrollRoot) {
        if (scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 1000) {
          loadNextPage();
        }
      } else {
        const rect = node.getBoundingClientRect();
        if (rect.top <= window.innerHeight + 1000) {
          loadNextPage();
        }
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [hasMore, visibleCount, loading, loadingDetail, selectedAsset]);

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
      const allowPresetDelete = scope === "market";
      if (item.isPreset && !allowPresetDelete) {
        setError(t`Official featured presets are protected and cannot be deleted directly.`);
        return;
      }
      const ok = await confirm({
        title: t`Delete design system "${item.name}"?`,
        description: item.isPreset
          ? t`This will remove the featured preset from the market and add it to the server sync deletion list. This cannot be undone.`
          : t`This will permanently remove the design system and its version history. This cannot be undone.`,
        confirmLabel: t`Delete`,
      });
      if (!ok) return;
      setDeletingId(item.id);
      setError(null);
      try {
        await loomDesignSystemsApi.remove(item.id, item.isPreset && allowPresetDelete);
        if (selectedAssetRef.current?.id === item.id) setSelectedAsset(null);
        // Update list in-place to preserve exact scroll position during rapid manual curation!
        setAssets((prev) => {
          const next = prev.filter((a) => a.id !== item.id);
          if (!isTestMode) {
            cachedDesignSystemsList = { at: Date.now(), assets: next };
          }
          onCountChange?.(countForScope(next));
          return next;
        });
        emitLoomCanvasEvent("loom:design-systems-updated", {
          assetId: item.id,
          action: item.isPreset ? "market-delete" : "delete",
        });
        toast.success(
          item.isPreset
            ? t`Deleted "${item.name}" (added to server sync deletion list)`
            : t`Deleted design system "${item.name}"`,
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : t`Failed to delete design system`);
      } finally {
        setDeletingId(null);
      }
    },
    [confirm, countForScope, isTestMode, onCountChange, scope, t],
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

  async function handleRollback(versionId: string) {
    if (!selectedAsset) return;
    setError(null);
    try {
      const res = await loomDesignSystemsApi.rollback(selectedAsset.id, versionId);
      setSelectedAsset(res.asset);
      await loadList(false, true);
      toast.success(t`Rolled back to version ${versionId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to roll back version`);
    }
  }

  function resetCreateModal() {
    setCreateName("");
    setCreateUrl("");
    setCreateMarkdown("");
    setSelectedFile(null);
    setCreateError(null);
    setCreating(false);
  }

  async function handleCreateSubmit() {
    setCreateError(null);
    setCreating(true);
    try {
      let created: DesignSystemAsset;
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

      setShowCreateModal(false);
      resetCreateModal();
      cachedDesignSystemsList = null;
      emitLoomCanvasEvent("loom:design-systems-updated", { assetId: created.id });
      await loadList(false, true);
      savedScrollTopRef.current = 0;
      setSelectedAsset(created);
      toast.success(
        t`Design system "${created.name}" created and scored ${created.audit.totalScore}/100`,
      );
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : t`Failed to extract or import`);
    } finally {
      setCreating(false);
    }
  }

  // Keep gallery grid mounted (hidden) while Detail View is active so returning restores exact scroll & cached images instantly
  return (
    <div
      ref={rootContainerRef}
      className={
        embedded
          ? "flex shrink-0 flex-col pt-1 pb-12"
          : "rk-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5"
      }
    >
      {/* Detail View (Refero Editorial Detail Layout) */}
      {selectedAsset ? (
        <div className="flex flex-col">
          <div className="mx-auto mb-3 flex w-full max-w-[1160px] items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setSelectedAsset(null)}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-body-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" />
              <span>
                {scope === "market"
                  ? t`Back to design system market`
                  : scope === "library"
                    ? t`Back to my design systems`
                    : t`Back to all design systems`}
              </span>
            </button>

            {selectedAsset.isPreset ? (
              <button
                type="button"
                disabled={adoptingId === selectedAsset.id}
                onClick={() => void handleAdoptToLibrary(selectedAsset)}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-4 text-body-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-60"
              >
                {adoptingId === selectedAsset.id ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : adoptedNameSet.has(selectedAsset.name.trim().toLowerCase()) ? (
                  <BookmarkCheck className="size-3.5" />
                ) : (
                  <BookmarkPlus className="size-3.5" />
                )}
                <span>
                  {adoptingId === selectedAsset.id
                    ? t`Saving…`
                    : adoptedNameSet.has(selectedAsset.name.trim().toLowerCase())
                      ? t`Save another copy to Library`
                      : t`Save to Library`}
                </span>
              </button>
            ) : null}
          </div>

          {error ? (
            <FailureStateCard
              variant="bar"
              className="mx-auto mb-4 w-full max-w-[1160px]"
              error={error}
              reason={humanizeUiError(error)}
              onDismiss={() => setError(null)}
            />
          ) : null}

          <DesignSystemVisualizerCard
            asset={selectedAsset}
            allowDeletePreset={scope === "market"}
            onUseInChat={onUseInChat ? () => onUseInChat(selectedAsset) : undefined}
            onSelectTag={(tag) => {
              setSelectedAsset(null);
              if (onSelectTag) {
                onSelectTag(tag);
              } else {
                setQuery(tag);
              }
            }}
            onRollbackVersion={handleRollback}
            onExport={() => void handleExport(selectedAsset.id)}
            onDelete={() => void handleDelete(selectedAsset)}
          />
        </div>
      ) : null}

      {/* Refero-Style Gallery Grid View (stays mounted while detail is open to preserve scroll position) */}
      <div
        className={selectedAsset ? "hidden" : "flex min-h-0 flex-1 flex-col"}
        aria-hidden={selectedAsset ? true : undefined}
      >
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
                {t`${filtered.length} / ${scopeTotalCount} specs`}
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
          <div className="grid flex-1 place-items-center py-20 text-body-sm text-muted-foreground">
            <Spinner aria-label={t`Loading design systems…`} />
          </div>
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
            <div className="@container">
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
                    {t`Loaded ${visibleItems.length} / ${filtered.length} design systems`}
                  </span>
                </span>
              ) : filtered.length > 0 ? (
                <span className="tabular-nums">{t`Showing all ${filtered.length} design systems`}</span>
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
