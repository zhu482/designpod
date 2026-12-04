import type {
  WebInspirationItem,
  WebInspirationResponse,
  WebInspirationScope,
} from "@loom/contracts/inspiration";
import {
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  Megaphone,
  Pipette,
  Play,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loomInspirationApi } from "../../../lib/loom/loom-api-client";
import type { ExploreChannelOption, ExploreSegmentedOption } from "./LoomExploreFilterSidebar";
import {
  ExploreChannelGroup,
  ExploreFilterGrid,
  ExploreFilterPill,
  ExploreFilterSection,
  ExploreSegmentedBar,
  LoomExploreFilterSidebar,
} from "./LoomExploreFilterSidebar";
import { LoomWebDetailModal } from "./LoomWebDetailModal";

export type GalleryChannel = "visual" | "web" | "brand";

export const GALLERY_CHANNEL_OPTIONS: readonly ExploreChannelOption<GalleryChannel>[] = [
  { id: "visual", label: "视觉图像", icon: ImageIcon, testId: "gallery-channel-visual" },
  { id: "web", label: "网页灵感", icon: Globe, testId: "gallery-channel-web" },
  { id: "brand", label: "品牌宣发", icon: Megaphone, testId: "gallery-channel-brand" },
];

const webInspirationCache = new Map<string, WebInspirationResponse>();

const SCOPE_OPTIONS: readonly ExploreSegmentedOption<"all" | WebInspirationScope>[] = [
  {
    id: "all",
    label: "全部",
    icon: (
      <svg
        className="size-3.5 shrink-0"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1.2" />
        <rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1.2" />
        <rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1.2" />
        <rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1.2" />
      </svg>
    ),
  },
  {
    id: "full-site",
    label: "整站",
    icon: (
      <svg
        className="size-3.5 shrink-0"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <rect x="2" y="2.5" width="12" height="11" rx="2" />
        <path d="M2.5 5.8H13.5" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "module",
    label: "模块",
    icon: (
      <svg
        className="size-3.5 shrink-0"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <rect x="2" y="2.5" width="12" height="4.5" rx="1.5" />
        <rect x="2" y="9" width="12" height="4.5" rx="1.5" />
      </svg>
    ),
  },
];

const WebInspirationCard = memo(function WebInspirationCard({
  item,
  index,
  extracting,
  hideExtractDesignSystem = false,
  onSelect,
  onExtractDesignSystem,
  onAddToCanvas,
}: {
  item: WebInspirationItem;
  index: number;
  extracting: boolean;
  hideExtractDesignSystem?: boolean;
  onSelect: (index: number) => void;
  onExtractDesignSystem: (item: WebInspirationItem) => void;
  onAddToCanvas?: (item: WebInspirationItem) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [broken, setBroken] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [videoActivated, setVideoActivated] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const previewVideo = loomInspirationApi.resolveInspirationVideoUrl(
    item.previewVideoUrl || item.videoUrl,
  );
  const hasVideo = Boolean(previewVideo) && !videoFailed;

  // Imperatively sync muted + play/pause to bypass React's `muted` attribute autoplay quirk
  // and keep the decoded video element warm in memory for instant 0ms replay on re-hover.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !hasVideo) return;
    if (hovered) {
      el.defaultMuted = true;
      el.muted = true;
      void el.play().catch(() => {
        // retry when canplay fires
      });
    } else {
      el.pause();
      setVideoPlaying(false);
    }
  }, [hasVideo, hovered, videoActivated]);

  // Lock deterministic aspect ratio before image loads so cards NEVER jump or reflow
  const lockedRatio = useMemo(() => {
    if (
      typeof item.imageWidth === "number" &&
      typeof item.imageHeight === "number" &&
      item.imageWidth > 0 &&
      item.imageHeight > 0
    ) {
      const raw = item.imageWidth / item.imageHeight;
      return Math.min(2.1, Math.max(0.85, raw));
    }
    return 16 / 10;
  }, [item.imageHeight, item.imageWidth]);

  const eager = index < 16;

  return (
    <article
      onClick={() => onSelect(index)}
      onMouseEnter={() => {
        setHovered(true);
        if (hasVideo) setVideoActivated(true);
      }}
      onMouseLeave={() => setHovered(false)}
      className="group cursor-pointer overflow-hidden rounded-2xl border border-border/60 bg-card shadow-[0_6px_20px_rgba(20,21,24,0.04)] transition-all duration-150 hover:border-foreground/20 hover:shadow-[0_14px_34px_rgba(20,21,24,0.09)]"
    >
      <div
        className="relative w-full overflow-hidden bg-muted/45"
        style={{ aspectRatio: String(lockedRatio) }}
      >
        {!loaded && !broken ? (
          <div
            aria-hidden="true"
            className="absolute inset-0 animate-pulse bg-gradient-to-br from-secondary/80 via-muted/40 to-secondary/70"
          />
        ) : null}

        {broken ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-4 text-center text-muted-foreground/70">
            <Globe className="size-5 opacity-55" aria-hidden="true" />
            <span className="truncate text-[11px]">{item.sourceName}</span>
          </div>
        ) : (
          <img
            src={item.thumbnailUrl}
            alt={item.title}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            fetchPriority={eager ? "high" : "auto"}
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            onError={() => {
              setBroken(true);
              setLoaded(true);
            }}
            className={`block size-full object-cover object-top transition-all duration-300 group-hover:scale-[1.02] ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        )}

        {/* Native Video Loop on Hover (stays warm once activated; fades in seamlessly on playing) */}
        {hasVideo && videoActivated ? (
          <video
            ref={videoRef}
            src={previewVideo}
            poster={item.thumbnailUrl}
            loop
            muted
            playsInline
            preload="auto"
            onCanPlay={(e) => {
              if (!hovered) return;
              const el = e.currentTarget;
              el.defaultMuted = true;
              el.muted = true;
              void el.play().catch(() => {});
            }}
            onPlaying={() => setVideoPlaying(true)}
            onError={() => {
              setVideoFailed(true);
              setVideoPlaying(false);
            }}
            className={`pointer-events-none absolute inset-0 size-full object-cover object-top transition-opacity duration-200 ${
              hovered && videoPlaying ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : null}

        {/* Subtle Top-Right Animated / Buffering Badge */}
        {hasVideo ? (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm transition-opacity duration-150 ${
              hovered && videoPlaying ? "opacity-0" : "opacity-100"
            }`}
          >
            {hovered && !videoPlaying ? (
              <Loader2 className="size-2.5 animate-spin" />
            ) : (
              <Play className="size-2.5 fill-current" />
            )}
            <span>{hovered && !videoPlaying ? "缓冲中" : "动态"}</span>
          </div>
        ) : null}

        {/* Centered Hover Action */}
        {!hideExtractDesignSystem ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className={`pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center bg-gradient-to-t from-black/65 via-black/25 to-transparent p-3.5 pt-10 transition-opacity duration-150 ${
              extracting ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            }`}
          >
            <button
              type="button"
              disabled={extracting}
              onClick={() => onExtractDesignSystem(item)}
              className="pointer-events-auto inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-card px-4 py-1.5 text-[12px] font-medium text-foreground shadow-[0_4px_14px_rgba(20,21,24,0.22)] transition-transform duration-150 hover:scale-[1.03] hover:bg-secondary disabled:opacity-75"
            >
              {extracting ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Pipette className="size-3.5" />
              )}
              <span>{extracting ? "提取中…" : "提取规范"}</span>
            </button>
          </div>
        ) : onAddToCanvas ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center bg-gradient-to-t from-black/65 via-black/25 to-transparent p-3.5 pt-10 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
          >
            <button
              type="button"
              onClick={() => onAddToCanvas(item)}
              className="pointer-events-auto inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-card px-4 py-1.5 text-[12px] font-medium text-foreground shadow-[0_4px_14px_rgba(20,21,24,0.22)] transition-transform duration-150 hover:scale-[1.03] hover:bg-secondary"
            >
              <Layers className="size-3.5" />
              <span>写入画布</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* Minimal Card Footer */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {item.color ? (
            <span
              className="size-2.5 shrink-0 rounded-full border border-black/10"
              style={{ backgroundColor: item.color }}
            />
          ) : null}
          <h3 className="truncate text-[13px] font-medium text-foreground group-hover:text-primary">
            {item.title}
          </h3>
        </div>
        <span className="shrink-0 rounded-full bg-secondary/85 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
          {item.category}
        </span>
      </div>
    </article>
  );
});

export function LoomWebInspirationView({
  mode = "web",
  searchQuery,
  sort,
  seed,
  refreshSignal,
  onSwitchChannel,
  onRefreshingChange,
  onExtractDesignSystem,
  onAddToCanvas,
}: {
  mode?: "web" | "brand";
  searchQuery: string;
  sort: "latest" | "random";
  seed: number;
  refreshSignal: number;
  onSwitchChannel: (channel: GalleryChannel) => void;
  onRefreshingChange?: (refreshing: boolean) => void;
  onExtractDesignSystem: (item: WebInspirationItem) => Promise<void> | void;
  onAddToCanvas?: (item: WebInspirationItem) => void;
}) {
  const isBrandMode = mode === "brand";
  const [scope, setScope] = useState<"all" | WebInspirationScope>("all");
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [style, setStyle] = useState<string | undefined>(undefined);
  const [sourceId, setSourceId] = useState<string | undefined>(undefined);
  const [categoriesExpanded, setCategoriesExpanded] = useState(false);

  const [data, setData] = useState<WebInspirationResponse | null>(null);
  const [items, setItems] = useState<WebInspirationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [columnCount, setColumnCount] = useState(3);

  const handleExtractDesignSystem = useCallback(
    async (item: WebInspirationItem) => {
      if (extractingId) return;
      setExtractingId(item.id);
      try {
        await onExtractDesignSystem(item);
      } finally {
        setExtractingId((cur) => (cur === item.id ? null : cur));
      }
    },
    [extractingId, onExtractDesignSystem],
  );

  const pollTimerRef = useRef<number | null>(null);
  const lastRefreshSignalRef = useRef(refreshSignal);
  const loadingMoreRef = useRef(false);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateCols = (width: number) => {
      if (width >= 1380) setColumnCount(4);
      else if (width >= 960) setColumnCount(3);
      else if (width >= 600) setColumnCount(2);
      else setColumnCount(1);
    };
    updateCols(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) updateCols(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Stable row-major column assignment: cards never jump columns when images load or pages append
  const columns = useMemo(() => {
    const cols: Array<Array<{ item: WebInspirationItem; index: number }>> = Array.from(
      { length: columnCount },
      () => [],
    );
    for (let i = 0; i < items.length; i += 1) {
      cols[i % columnCount]!.push({ item: items[i]!, index: i });
    }
    return cols;
  }, [columnCount, items]);

  const PAGE_SIZE = 60;

  const loadWebItems = useCallback(
    async (opts?: { silent?: boolean; forceRefresh?: boolean; append?: boolean; offset?: number }) => {
      const append = opts?.append === true;
      const offset = append ? (opts?.offset ?? 0) : 0;
      const query = {
        ...(isBrandMode ? {} : { scope }),
        category,
        style,
        ...(sourceId ? { sourceId } : {}),
        q: searchQuery.trim() || undefined,
        sort,
        seed: sort === "random" ? seed : undefined,
        offset,
        limit: PAGE_SIZE,
      };
      const cacheKey = `${mode}:${JSON.stringify(query)}`;
      if (opts?.forceRefresh) {
        webInspirationCache.clear();
      } else if (!opts?.silent && !append) {
        const hit = webInspirationCache.get(cacheKey);
        if (hit) {
          setData(hit);
          setItems([...hit.items]);
          setLoading(false);
          onRefreshingChange?.(hit.refreshing);
          return;
        }
      }
      if (append) {
        if (loadingMoreRef.current) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
      } else if (!opts?.silent) {
        setLoading(true);
      }
      if (opts?.forceRefresh) onRefreshingChange?.(true);
      try {
        const res = isBrandMode
          ? opts?.forceRefresh
            ? await loomInspirationApi.refreshBrandInspiration(query)
            : await loomInspirationApi.searchBrandInspiration(query)
          : opts?.forceRefresh
            ? await loomInspirationApi.refreshWebInspiration(query)
            : await loomInspirationApi.searchWebInspiration(query);
        if (!append) {
          webInspirationCache.set(cacheKey, res);
          if (webInspirationCache.size > 32) {
            const oldest = webInspirationCache.keys().next().value as string | undefined;
            if (oldest !== undefined) webInspirationCache.delete(oldest);
          }
          setData(res);
          setItems([...res.items]);
        } else {
          setData(res);
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const next = [...prev];
            for (const it of res.items) {
              if (!seen.has(it.id)) {
                seen.add(it.id);
                next.push(it);
              }
            }
            return next;
          });
        }
        onRefreshingChange?.(res.refreshing);
        if (res.refreshing && !append) {
          if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
          pollTimerRef.current = window.setTimeout(() => {
            void loadWebItems({ silent: true });
          }, 2200);
        }
      } catch {
        onRefreshingChange?.(false);
      } finally {
        if (append) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        } else if (!opts?.silent) {
          setLoading(false);
        }
        if (opts?.forceRefresh) onRefreshingChange?.(false);
      }
    },
    [category, isBrandMode, mode, onRefreshingChange, scope, searchQuery, seed, sort, sourceId, style],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadWebItems();
    }, searchQuery ? 160 : 0);
    return () => window.clearTimeout(timer);
  }, [loadWebItems, searchQuery]);

  useEffect(() => {
    if (refreshSignal !== lastRefreshSignalRef.current) {
      lastRefreshSignalRef.current = refreshSignal;
      void loadWebItems({ silent: Boolean(data), forceRefresh: true });
    }
  }, [data, loadWebItems, refreshSignal]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setSelectedIdx(null);
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [category, scope, searchQuery, sort, sourceId, style]);

  const totalMatched = data?.total ?? items.length;
  const hasMore = items.length < totalMatched;

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    const root = scrollContainerRef.current;
    if (!sentinel || !root || !hasMore || loading || loadingMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadWebItems({ append: true, offset: items.length });
        }
      },
      { root, rootMargin: "320px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, items.length, loadWebItems, loading, loadingMore]);

  const fullSiteCategories = data?.fullSiteCategories ?? [];
  const moduleCategories = data?.moduleCategories ?? [];
  const styles = data?.styles ?? [];
  const sources = data?.sources ?? [];

  // Flat, dynamically linked categories matching the active scope
  const visibleCategories = useMemo(() => {
    if (isBrandMode) return moduleCategories;
    if (scope === "full-site") return fullSiteCategories;
    if (scope === "module") return moduleCategories;
    return [...fullSiteCategories, ...moduleCategories].sort((a, b) => b.count - a.count);
  }, [fullSiteCategories, isBrandMode, moduleCategories, scope]);

  const COLLAPSED_ALL_CATEGORY_LIMIT = 9;
  const canCollapseCategories =
    !isBrandMode && scope === "all" && visibleCategories.length > COLLAPSED_ALL_CATEGORY_LIMIT;
  const selectedOutsideCollapsed =
    canCollapseCategories &&
    Boolean(category) &&
    visibleCategories.findIndex((c) => c.value === category) >= COLLAPSED_ALL_CATEGORY_LIMIT;
  const isCategoriesExpanded = categoriesExpanded || selectedOutsideCollapsed;
  const displayedCategories =
    canCollapseCategories && !isCategoriesExpanded
      ? visibleCategories.slice(0, COLLAPSED_ALL_CATEGORY_LIMIT)
      : visibleCategories;

  const allCategoryLabel = isBrandMode
    ? "全部品牌"
    : scope === "full-site"
      ? "全部整站"
      : scope === "module"
        ? "全部模块"
        : "全部网页";
  const hasFilters = Boolean(
    (!isBrandMode && scope !== "all") || category || style || sourceId || searchQuery.trim(),
  );

  const resetFilters = () => {
    setScope("all");
    setCategory(undefined);
    setStyle(undefined);
    setSourceId(undefined);
    setCategoriesExpanded(false);
  };

  return (
    <div className="flex min-h-0 flex-1">
      {/* Unified Filter Sidebar (matches Visual Gallery & Daily News pixel-for-pixel) */}
      <LoomExploreFilterSidebar ariaLabel={isBrandMode ? "品牌宣发筛选栏" : "网页灵感筛选栏"}>
        {/* 1. Primary Gallery Channel Switcher */}
        <ExploreChannelGroup
          title="内容类型"
          ariaLabel="内容类型"
          options={GALLERY_CHANNEL_OPTIONS}
          activeId={mode}
          onSelect={onSwitchChannel}
        />

        {/* 2. 页面范围 (Web mode only) */}
        {!isBrandMode ? (
          <ExploreFilterSection
            title="页面范围"
            actionLabel={hasFilters ? "重置" : undefined}
            onAction={resetFilters}
          >
            <ExploreSegmentedBar
              ariaLabel="页面范围"
              options={SCOPE_OPTIONS}
              activeId={scope}
              onSelect={(nextScope) => {
                setScope(nextScope);
                setCategory(undefined);
              }}
            />
          </ExploreFilterSection>
        ) : null}

        {/* 3. 页面分类 / 宣发用途 (Equal-Width 2-Column Borderless Mist Pills) */}
        <ExploreFilterSection
          title={isBrandMode ? "宣发用途" : "页面分类"}
          actionLabel={
            isBrandMode
              ? hasFilters
                ? "重置"
                : undefined
              : canCollapseCategories
                ? isCategoriesExpanded
                  ? "收起"
                  : `展开全部 (${visibleCategories.length})`
                : undefined
          }
          onAction={
            isBrandMode
              ? hasFilters
                ? resetFilters
                : undefined
              : canCollapseCategories
                ? () => setCategoriesExpanded((prev) => !prev)
                : undefined
          }
        >
          <ExploreFilterGrid>
            <ExploreFilterPill
              title={allCategoryLabel}
              active={category === undefined}
              onClick={() => setCategory(undefined)}
            >
              <span className="truncate">{allCategoryLabel}</span>
            </ExploreFilterPill>
            {displayedCategories.map((cat) => {
              const active = category === cat.value;
              return (
                <ExploreFilterPill
                  key={cat.value}
                  title={`${cat.value} (${cat.count})`}
                  active={active}
                  onClick={() => setCategory(active ? undefined : cat.value)}
                >
                  <span className="truncate">{cat.value}</span>
                </ExploreFilterPill>
              );
            })}
          </ExploreFilterGrid>
        </ExploreFilterSection>

        {/* 3.5 内容来源 (Brand mode with multiple curated sources) */}
        {isBrandMode && sources.length > 1 ? (
          <ExploreFilterSection title="内容来源">
            <ExploreFilterGrid>
              <ExploreFilterPill
                title="全部来源"
                active={sourceId === undefined}
                onClick={() => setSourceId(undefined)}
              >
                <span className="truncate">全部来源</span>
              </ExploreFilterPill>
              {sources.map((src) => {
                const active = sourceId === src.id;
                return (
                  <ExploreFilterPill
                    key={src.id}
                    title={`${src.name} (${src.count})`}
                    active={active}
                    onClick={() => setSourceId(active ? undefined : src.id)}
                  >
                    <span className="truncate">{src.name}</span>
                  </ExploreFilterPill>
                );
              })}
            </ExploreFilterGrid>
          </ExploreFilterSection>
        ) : null}

        {/* 4. 视觉风格 (Equal-Width 2-Column Borderless Mist Pills) */}
        {styles.length > 0 ? (
          <ExploreFilterSection title="视觉风格">
            <ExploreFilterGrid>
              {styles.map((st) => {
                const active = style === st.value;
                return (
                  <ExploreFilterPill
                    key={st.value}
                    title={st.value}
                    active={active}
                    onClick={() => setStyle(active ? undefined : st.value)}
                  >
                    <span className="truncate">{st.value}</span>
                  </ExploreFilterPill>
                );
              })}
            </ExploreFilterGrid>
          </ExploreFilterSection>
        ) : null}
      </LoomExploreFilterSidebar>

      {/* Main Waterfall Area — 100% pure full-bleed waterfall with zero top filter clutter */}
      <main
        ref={scrollContainerRef}
        className="rk-scroll flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
      >

        {/* Content Masonry Waterfall */}
        {loading && !data ? (
          <div className="flex flex-1 items-center justify-center py-24 text-[13px] text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" />
            <span>{isBrandMode ? "正在加载品牌宣发…" : "正在加载网页灵感…"}</span>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border/60 bg-card/75 py-20 text-center">
            <Globe className="size-7 text-muted-foreground/60" />
            <p className="text-[13px] text-muted-foreground">
              {isBrandMode ? "当前筛选条件下没有匹配的品牌宣发灵感。" : "当前筛选条件下没有匹配的网页灵感。"}
            </p>
            {hasFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-full bg-primary px-4 py-1.5 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
              >
                {isBrandMode ? "查看全部品牌宣发" : "查看全部网页灵感"}
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <div
              className={`flex items-start gap-4 transition-opacity duration-150 ${
                loading ? "opacity-75" : "opacity-100"
              }`}
            >
              {columns.map((col, colIdx) => (
                <div key={colIdx} className="flex min-w-0 flex-1 flex-col gap-4">
                  {col.map(({ item, index }) => (
                    <WebInspirationCard
                      key={item.id}
                      item={item}
                      index={index}
                      extracting={extractingId === item.id}
                      hideExtractDesignSystem={isBrandMode}
                      onSelect={setSelectedIdx}
                      onExtractDesignSystem={(it) => void handleExtractDesignSystem(it)}
                      onAddToCanvas={onAddToCanvas}
                    />
                  ))}
                </div>
              ))}
            </div>

            <div
              ref={loadMoreSentinelRef}
              className="flex min-h-12 items-center justify-center py-4 text-[12px] text-muted-foreground"
            >
              {loadingMore ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="size-3.5 animate-spin" />
                  <span>{isBrandMode ? "正在加载更多品牌宣发…" : "正在加载更多网页灵感…"}</span>
                </span>
              ) : hasMore ? (
                <button
                  type="button"
                  onClick={() => void loadWebItems({ append: true, offset: items.length })}
                  className="rounded-full border border-border/60 bg-card/90 px-4 py-1.5 text-[12px] font-medium text-foreground shadow-2xs transition-colors hover:bg-card"
                >
                  加载更多（已展示 {items.length} / {totalMatched}）
                </button>
              ) : (
                <span>
                  已展示全部 {items.length} 条{isBrandMode ? "品牌宣发" : "网页灵感"}
                </span>
              )}
            </div>
          </>
        )}
      </main>

      {/* Split Editorial Detail Modal (Mobbin-style) */}
      <LoomWebDetailModal
        item={selectedIdx !== null ? (items[selectedIdx] ?? null) : null}
        index={selectedIdx ?? 0}
        total={items.length}
        hideExtractDesignSystem={isBrandMode}
        onClose={() => setSelectedIdx(null)}
        onPrev={
          items.length > 1
            ? () =>
                setSelectedIdx((prev) =>
                  prev !== null ? (prev - 1 + items.length) % items.length : 0,
                )
            : undefined
        }
        onNext={
          items.length > 1
            ? () => setSelectedIdx((prev) => (prev !== null ? (prev + 1) % items.length : 0))
            : undefined
        }
        extracting={
          selectedIdx !== null && items[selectedIdx]
            ? extractingId === items[selectedIdx]!.id
            : false
        }
        onExtractDesignSystem={(it) => void handleExtractDesignSystem(it)}
        onAddToCanvas={onAddToCanvas}
      />
    </div>
  );
}
