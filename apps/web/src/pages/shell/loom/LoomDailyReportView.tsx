import type {
  DailyReport,
  DailyReportKind,
  DailyReportListEntry,
  NativeAiDailyDigestResponse,
  NewsFeedItem,
  NewsFeedResponse,
} from "@designpod/canvas-contracts/inspiration";
import { ListSearchInput } from "@designpod/ui-web";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  Layers,
  LoaderCircle,
  Palette,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  InspirationMasonrySkeleton,
  InspirationTopProgressBar,
} from "../../../components/inspiration/InspirationLoadingPrimitives";
import { warmImageUrls } from "../../../components/inspiration/inspiration-prefetch";
import { useInfiniteScrollSentinel } from "../../../components/inspiration/use-infinite-scroll-sentinel";
import { loomInspirationApi } from "../../../lib/loom/loom-api-client";
import type { ExploreChannelOption } from "./LoomExploreFilterSidebar";
import {
  ExploreChannelGroup,
  ExploreFilterRow,
  ExploreFilterSection,
  LoomExploreFilterSidebar,
} from "./LoomExploreFilterSidebar";
import { LoomNewsSourceIcon } from "./LoomNewsSourceIcon";

const NEWS_CHANNEL_OPTIONS: readonly ExploreChannelOption<DailyReportKind>[] = [
  { id: "design", label: msg`Design News`, icon: Palette, testId: "news-channel-design" },
  { id: "ai", label: msg`AI Frontier`, icon: Cpu, testId: "news-channel-ai" },
];

export interface NewsActionItem {
  readonly id: string;
  readonly category: DailyReportKind;
  readonly title: string;
  readonly summary: string;
  readonly source: string;
  readonly href?: string | undefined;
  readonly timeLabel?: string | undefined;
  readonly thumbnail?: string | undefined;
  readonly kicker?: string | undefined;
}

export interface DailyReportChatPayload {
  readonly kind: DailyReportKind;
  readonly headline: string;
  readonly summary: string;
  readonly source: string;
  readonly href?: string | undefined;
  readonly mode?: "single" | "topic-summary" | undefined;
  readonly items?: readonly NewsActionItem[] | undefined;
}

interface TopDigestRow {
  readonly id: string;
  readonly category: DailyReportKind;
  readonly title: string;
  readonly oneLiner: string;
  readonly sourceName: string;
  readonly href?: string | undefined;
  readonly timeLabel?: string | undefined;
  readonly thumbnail?: string | undefined;
}

const NEWS_WATERFALL_PAGE_SIZE = 48;
const newsFeedCache = new Map<string, NewsFeedResponse>();
const cachedNativeAiDigestByLocale = new Map<string, NativeAiDailyDigestResponse>();
const HAN_RE = /[\u4e00-\u9fff]/;

function openExternalUrl(href?: string | null): void {
  if (!href) return;
  window.open(href, "_blank", "noopener,noreferrer");
}

function formatShortTodayLabel(dateStr?: string): string {
  const parsed = dateStr ? new Date(`${dateStr}T00:00:00+08:00`) : new Date();
  if (Number.isNaN(parsed.getTime())) return dateStr || "";
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", weekday: "short" });
}

function formatRelativeNewsTime(tsMs: number | null | undefined): string {
  if (!tsMs || !Number.isFinite(tsMs)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - tsMs) / 60_000));
  if (diffMin < 2) return coreT`Just now`;
  if (diffMin < 60) return coreT`${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return coreT`${diffHr}h ago`;
  const d = new Date(tsMs);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function normalizeUrlForDedup(url?: string | null): string {
  if (!url) return "";
  try {
    const parsed = new URL(url.trim());
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "").toLowerCase();
  } catch {
    return url.trim().replace(/\/+$/, "").toLowerCase();
  }
}

function MasonryCoverImage({
  src,
  alt,
  sourceName,
  eager = false,
}: {
  src: string;
  alt: string;
  sourceName: string;
  eager?: boolean;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!src) return null;
  return (
    <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-border/40 bg-muted/35">
      {!loaded && !failed ? (
        <div
          aria-hidden="true"
          className="loom-insp-shimmer pointer-events-none absolute inset-0 bg-muted/55"
        />
      ) : null}
      {failed ? (
        <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-label font-medium text-muted-foreground/70">
          <span className="truncate">{sourceName}</span>
        </div>
      ) : (
        <img
          src={src}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={eager ? "high" : "auto"}
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => {
            setFailed(true);
            setLoaded(true);
          }}
          className={`block size-full object-cover transition-all duration-300 group-hover:scale-[1.02] ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
    </div>
  );
}

const NewsStreamCard = memo(function NewsStreamCard({
  item,
  index,
  selected,
  onToggleSelect,
  onChat,
  onAddToCanvas,
  onSaveToLibrary,
}: {
  item: NewsFeedItem;
  index: number;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onChat: (actionItem: NewsActionItem) => void;
  onAddToCanvas?: (items: readonly NewsActionItem[]) => Promise<void> | void;
  onSaveToLibrary?: (items: readonly NewsActionItem[]) => Promise<void> | void;
}) {
  const { i18n, t } = useLingui();
  const isZh = i18n.locale.toLowerCase().startsWith("zh");
  const title = isZh ? item.titleZh || item.title : item.titleEn || item.title;
  const summary = isZh
    ? item.summaryZh || item.summary || ""
    : item.summaryEn || item.summary || "";
  const timeLabel = formatRelativeNewsTime(item.publishedAt || item.fetchedAt);
  const actionItem: NewsActionItem = {
    id: item.id,
    category: item.category,
    title,
    summary,
    source: item.sourceName,
    href: item.url,
    timeLabel,
    thumbnail: item.thumbnail,
    kicker: item.kicker,
  };

  return (
    <article
      onClick={() => openExternalUrl(item.url)}
      className={`group overflow-hidden rounded-2xl border bg-card transition-all duration-150 hover:border-foreground/20 hover:shadow-[0_10px_28px_rgba(20,21,24,0.06)] ${
        item.url ? "cursor-pointer" : ""
      } ${selected ? "border-primary/50 ring-2 ring-primary/15" : "border-border/60"}`}
    >
      {item.thumbnail ? (
        <MasonryCoverImage
          src={item.thumbnail}
          alt={title}
          sourceName={item.sourceName}
          eager={index < 12}
        />
      ) : null}

      <div className="flex flex-col gap-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              aria-label={selected ? t`Deselect` : t`Select`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect(item.id);
              }}
              className={`flex size-4 shrink-0 items-center justify-center rounded border transition-all ${
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-transparent opacity-0 group-hover:opacity-100 hover:border-foreground/40"
              }`}
            >
              <Check className="size-3" />
            </button>
            <span className="truncate text-caption font-medium text-muted-foreground">
              {item.sourceName}
            </span>
          </div>
          <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
            {timeLabel}
          </span>
        </div>

        <h3 className="text-[14.5px] font-semibold leading-snug text-foreground group-hover:text-primary">
          {title}
        </h3>

        {summary ? (
          <p className="line-clamp-3 text-body-sm leading-[1.6] text-muted-foreground">{summary}</p>
        ) : null}

        <div
          className="flex items-center justify-end gap-1.5 pt-1 opacity-0 transition-opacity group-hover:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onChat(actionItem)}
            className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-caption font-medium text-primary-foreground"
          >
            <Sparkles className="size-3" />
            <span>{t`Ask AI`}</span>
          </button>
          {onAddToCanvas ? (
            <button
              type="button"
              aria-label={t`Add to canvas`}
              title={t`Add to canvas`}
              onClick={() => void onAddToCanvas([actionItem])}
              className="flex size-6 items-center justify-center rounded-full border border-border/70 bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground"
            >
              <Layers className="size-3" />
            </button>
          ) : null}
          {onSaveToLibrary ? (
            <button
              type="button"
              aria-label={t`Save to library`}
              title={t`Save to library`}
              onClick={() => void onSaveToLibrary([actionItem])}
              className="flex size-6 items-center justify-center rounded-full border border-border/70 bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground"
            >
              <Bookmark className="size-3" />
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
});

export function LoomDailyReportView({
  report,
  activeKind,
  loading,
  generating,
  onSelectIssue,
  onGenerate,
  onOpenConfig,
  onChatAboutItem,
  onAddNewsToCanvas,
  onSaveNewsToLibrary,
}: {
  report: DailyReport | null;
  issues?: readonly DailyReportListEntry[];
  activeKind: DailyReportKind;
  activeDate?: string | undefined;
  loading: boolean;
  generating: boolean;
  enabledSourcesCount?: number;
  onSelectIssue: (kind: DailyReportKind, date: string) => void;
  onGenerate: (kind: DailyReportKind) => void;
  onRegenerateIssue?: (kind: DailyReportKind, date: string) => void;
  onDeleteIssue?: (kind: DailyReportKind, date: string) => void;
  onOpenConfig: () => void;
  onChatAboutItem: (payload: DailyReportChatPayload) => void;
  onAddNewsToCanvas?: (items: readonly NewsActionItem[]) => Promise<void> | void;
  onSaveNewsToLibrary?: (items: readonly NewsActionItem[]) => Promise<void> | void;
}) {
  const { i18n, t } = useLingui();
  const isZh = i18n.locale.toLowerCase().startsWith("zh");
  const currentKind: DailyReportKind = activeKind;
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const [mainScrollEl, setMainScrollEl] = useState<HTMLElement | null>(null);
  const setMainScrollNode = useCallback((node: HTMLElement | null) => {
    mainScrollRef.current = node;
    setMainScrollEl(node);
  }, []);
  const streamSectionRef = useRef<HTMLElement | null>(null);

  // Native AI Digest (LearnPrompt Top 20 + agents-radar topic digests)
  const [aiDigest, setAiDigest] = useState<NativeAiDailyDigestResponse | null>(null);
  const [loadingAiDigest, setLoadingAiDigest] = useState(false);
  const [refreshingAiDigest, setRefreshingAiDigest] = useState(false);
  const [digestExpanded, setDigestExpanded] = useState(false);

  // Masonry Stream State
  const [streamSourceId, setStreamSourceId] = useState<string | undefined>(undefined);
  const [searchInput, setSearchInput] = useState("");
  const [feedData, setFeedData] = useState<NewsFeedResponse | null>(null);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [refreshingFeed, setRefreshingFeed] = useState(false);
  const [visibleFeedCount, setVisibleFeedCount] = useState(NEWS_WATERFALL_PAGE_SIZE);
  const [streamColumnCount, setStreamColumnCount] = useState(3);

  useEffect(() => {
    const el = streamSectionRef.current ?? mainScrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateCols = (width: number) => {
      if (width >= 980) setStreamColumnCount(3);
      else if (width >= 600) setStreamColumnCount(2);
      else setStreamColumnCount(1);
    };
    updateCols(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) updateCols(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState<"canvas" | "library" | null>(null);

  const pollFeedTimerRef = useRef<number | null>(null);
  const pollAiDigestTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setStreamSourceId(undefined);
    setSearchInput("");
    setSelectedIds(new Set());
    setDigestExpanded(false);
    setVisibleFeedCount(NEWS_WATERFALL_PAGE_SIZE);
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [currentKind]);

  useEffect(() => {
    setVisibleFeedCount(NEWS_WATERFALL_PAGE_SIZE);
  }, [searchInput, streamSourceId]);

  // Load Native AI Digest when on AI tab
  const loadAiDigest = useCallback(
    async (opts?: { silent?: boolean }) => {
      const localeKey = i18n.locale || "en";
      const cached = cachedNativeAiDigestByLocale.get(localeKey);
      if (!opts?.silent && cached) {
        setAiDigest(cached);
        setLoadingAiDigest(false);
        // Keep polling when cached snapshot was still refreshing so the spinner resolves once done.
        if (!cached.refreshing) return;
      }
      if (!opts?.silent && !cached) setLoadingAiDigest(true);
      try {
        const res = await loomInspirationApi.getNativeAiDigest();
        cachedNativeAiDigestByLocale.set(localeKey, res);
        setAiDigest(res);
        if (res.refreshing) {
          if (pollAiDigestTimerRef.current) window.clearTimeout(pollAiDigestTimerRef.current);
          pollAiDigestTimerRef.current = window.setTimeout(() => {
            void loadAiDigest({ silent: true });
          }, 2200);
        }
      } catch {
        // non-fatal
      } finally {
        if (!opts?.silent) setLoadingAiDigest(false);
      }
    },
    [i18n.locale],
  );

  useEffect(() => {
    if (currentKind === "ai") {
      void loadAiDigest();
    }
  }, [currentKind, loadAiDigest]);

  const handleRefreshAiDigest = useCallback(async () => {
    if (refreshingAiDigest) return;
    setRefreshingAiDigest(true);
    try {
      const res = await loomInspirationApi.refreshNativeAiDigest();
      cachedNativeAiDigestByLocale.set(i18n.locale || "en", res);
      setAiDigest(res);
      if (res.refreshing) {
        if (pollAiDigestTimerRef.current) window.clearTimeout(pollAiDigestTimerRef.current);
        pollAiDigestTimerRef.current = window.setTimeout(() => {
          void loadAiDigest({ silent: true });
        }, 2200);
      }
    } finally {
      setRefreshingAiDigest(false);
    }
  }, [i18n.locale, refreshingAiDigest]);

  // Load Live News Feed
  const loadNewsFeed = useCallback(
    async (opts?: { silent?: boolean }) => {
      const cacheKey = `${i18n.locale}|${currentKind}|${streamSourceId ?? ""}|${searchInput.trim()}`;
      if (!opts?.silent) {
        const hit = newsFeedCache.get(cacheKey);
        if (hit) {
          setFeedData(hit);
          setLoadingFeed(false);
          // Do not freeze on a stale refreshing snapshot when switching tabs/filters back and forth.
          if (!hit.refreshing) return;
        } else {
          setLoadingFeed(true);
        }
      }
      try {
        const res = await loomInspirationApi.getNewsFeed({
          category: currentKind,
          sourceId: streamSourceId,
          q: searchInput.trim() || undefined,
          limit: 240,
        });
        newsFeedCache.set(cacheKey, res);
        if (newsFeedCache.size > 24) {
          const oldest = newsFeedCache.keys().next().value as string | undefined;
          if (oldest !== undefined) newsFeedCache.delete(oldest);
        }
        setFeedData(res);
        if (res.refreshing) {
          if (pollFeedTimerRef.current) window.clearTimeout(pollFeedTimerRef.current);
          pollFeedTimerRef.current = window.setTimeout(() => {
            void loadNewsFeed({ silent: true });
          }, 2600);
        }
      } catch {
        // non-fatal
      } finally {
        if (!opts?.silent) setLoadingFeed(false);
      }
    },
    [currentKind, i18n.locale, searchInput, streamSourceId],
  );

  useEffect(() => {
    const timer = window.setTimeout(
      () => {
        void loadNewsFeed();
      },
      searchInput ? 180 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [loadNewsFeed, searchInput]);

  useEffect(() => {
    return () => {
      if (pollFeedTimerRef.current) window.clearTimeout(pollFeedTimerRef.current);
      if (pollAiDigestTimerRef.current) window.clearTimeout(pollAiDigestTimerRef.current);
    };
  }, []);

  const handleRefreshNews = useCallback(async () => {
    if (refreshingFeed) return;
    setRefreshingFeed(true);
    newsFeedCache.clear();
    try {
      const res = await loomInspirationApi.refreshNewsFeed({
        category: currentKind,
        sourceId: streamSourceId,
        q: searchInput.trim() || undefined,
        limit: 240,
      });
      const cacheKey = `${i18n.locale}|${currentKind}|${streamSourceId ?? ""}|${searchInput.trim()}`;
      newsFeedCache.set(cacheKey, res);
      setFeedData(res);
      if (res.refreshing) {
        if (pollFeedTimerRef.current) window.clearTimeout(pollFeedTimerRef.current);
        pollFeedTimerRef.current = window.setTimeout(() => {
          void loadNewsFeed({ silent: true });
        }, 2600);
      }
    } finally {
      setRefreshingFeed(false);
    }
  }, [currentKind, i18n.locale, refreshingFeed, searchInput, streamSourceId]);

  const handleSwitchChannel = useCallback(
    (nextKind: DailyReportKind) => {
      if (nextKind === currentKind) return;
      onSelectIssue(nextKind, "");
    },
    [currentKind, onSelectIssue],
  );

  const resolveReportSourceName = useCallback(
    (sourceKey: string) => report?.sources?.[sourceKey]?.name || sourceKey,
    [report?.sources],
  );

  const allDesignPicks = useMemo(() => {
    if (!report || currentKind !== "design") return [];
    return [
      ...(report.highlights ?? []),
      ...(report.sections ?? []).flatMap((sec) => sec.items ?? []),
    ];
  }, [currentKind, report]);

  const aiTopicDigests = aiDigest?.topicDigests ?? [];
  const aiBriefItems = aiDigest?.briefItems ?? [];

  // Unified One-Line Digest Rows for the single top module
  const topDigestRows: readonly TopDigestRow[] = useMemo(() => {
    if (currentKind === "design") {
      return allDesignPicks.map((item) => ({
        id: item.id,
        category: "design",
        title: isZh ? item.titleZh || item.headline : item.titleEn || item.headline,
        oneLiner: isZh
          ? item.why || item.take || item.summaryZh || item.summary || ""
          : item.summaryEn || item.why || item.take || item.summary || "",
        sourceName: resolveReportSourceName(item.source),
        href: item.href,
        timeLabel: item.time,
        thumbnail: item.thumbnail,
      }));
    }
    return aiBriefItems.map((item) => ({
      id: item.id,
      category: "ai",
      title: isZh ? item.title : item.titleEn || item.title,
      oneLiner: isZh
        ? item.reason || ""
        : item.reasonEn || (HAN_RE.test(item.reason || "") ? "" : item.reason || ""),
      sourceName: item.originalSource,
      href: item.url,
      timeLabel: formatRelativeNewsTime(item.publishedAt),
    }));
  }, [aiBriefItems, allDesignPicks, currentKind, isZh, resolveReportSourceName]);

  const visibleDigestRows = digestExpanded ? topDigestRows : topDigestRows.slice(0, 5);

  // Deduplicate waterfall items against articles already featured in the top digest module
  const topDigestUrlSet = useMemo(() => {
    const set = new Set<string>();
    for (const row of topDigestRows) {
      const norm = normalizeUrlForDedup(row.href);
      if (norm) set.add(norm);
    }
    return set;
  }, [topDigestRows]);

  const rawFeedItems = feedData?.items ?? [];
  const otherFeedItems = useMemo(() => {
    if (streamSourceId || searchInput.trim()) return rawFeedItems;
    if (topDigestUrlSet.size === 0) return rawFeedItems;
    const deduped = rawFeedItems.filter(
      (item) => !topDigestUrlSet.has(normalizeUrlForDedup(item.url)),
    );
    // Keep items visible instead of showing an empty "No matching news" waterfall when all items appear in top digest.
    return deduped.length > 0 ? deduped : rawFeedItems;
  }, [rawFeedItems, searchInput, streamSourceId, topDigestUrlSet]);

  // Deterministic row-major fixed columns so cards never jump between columns when images load or pages append
  const streamColumns = useMemo(() => {
    const visible = otherFeedItems.slice(0, visibleFeedCount);
    const cols: Array<Array<{ item: NewsFeedItem; index: number }>> = Array.from(
      { length: streamColumnCount },
      () => [],
    );
    for (let i = 0; i < visible.length; i += 1) {
      cols[i % streamColumnCount]!.push({ item: visible[i]!, index: i });
    }
    return cols;
  }, [otherFeedItems, streamColumnCount, visibleFeedCount]);

  const sourcesList = feedData?.sources ?? [];

  const feedItemToActionItem = useCallback(
    (item: NewsFeedItem): NewsActionItem => ({
      id: item.id,
      category: item.category,
      title: isZh ? item.titleZh || item.title : item.titleEn || item.title,
      summary: isZh ? item.summaryZh || item.summary || "" : item.summaryEn || item.summary || "",
      source: item.sourceName,
      href: item.url,
      timeLabel: formatRelativeNewsTime(item.publishedAt || item.fetchedAt),
      thumbnail: item.thumbnail,
      kicker: item.kicker,
    }),
    [isZh],
  );

  const handleChatActionItem = useCallback(
    (actionItem: NewsActionItem) => {
      onChatAboutItem({
        kind: actionItem.category,
        headline: actionItem.title,
        summary: actionItem.summary,
        source: actionItem.source,
        href: actionItem.href,
        mode: "single",
        items: [actionItem],
      });
    },
    [onChatAboutItem],
  );

  const toggleSelectItem = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectedFeedItems = useMemo(
    () => otherFeedItems.filter((item) => selectedIds.has(item.id)),
    [otherFeedItems, selectedIds],
  );

  useEffect(() => {
    if (visibleFeedCount >= otherFeedItems.length) return;
    const upcoming = otherFeedItems.slice(visibleFeedCount, visibleFeedCount + 18);
    return warmImageUrls(
      upcoming.map((it) => it.thumbnail),
      { maxCount: 18 },
    );
  }, [otherFeedItems, visibleFeedCount]);

  const handleLoadMoreNews = useCallback(() => {
    setVisibleFeedCount((prev) => prev + NEWS_WATERFALL_PAGE_SIZE);
  }, []);

  const loadMoreFeedRef = useInfiniteScrollSentinel({
    enabled: !loadingFeed && visibleFeedCount < otherFeedItems.length,
    onLoadMore: handleLoadMoreNews,
    root: mainScrollEl,
    preloadMarginPx: 600,
    recheckKey: `${currentKind}:${streamSourceId ?? ""}:${visibleFeedCount}:${otherFeedItems.length}`,
  });

  const handleBatchTopicSummary = useCallback(() => {
    if (selectedFeedItems.length === 0) return;
    const actionItems = selectedFeedItems.map(feedItemToActionItem);
    const first = actionItems[0]!;
    onChatAboutItem({
      kind: currentKind,
      headline:
        actionItems.length === 1
          ? first.title
          : coreT`Topic summary of ${actionItems.length} curated stories`,
      summary: first.summary,
      source: first.source,
      href: first.href,
      mode: actionItems.length > 1 ? "topic-summary" : "single",
      items: actionItems,
    });
    setSelectedIds(new Set());
  }, [currentKind, feedItemToActionItem, onChatAboutItem, selectedFeedItems]);

  const handleBatchAddCanvas = useCallback(async () => {
    if (!onAddNewsToCanvas || selectedFeedItems.length === 0 || batchBusy) return;
    setBatchBusy("canvas");
    try {
      await onAddNewsToCanvas(selectedFeedItems.map(feedItemToActionItem));
      setSelectedIds(new Set());
    } finally {
      setBatchBusy(null);
    }
  }, [batchBusy, feedItemToActionItem, onAddNewsToCanvas, selectedFeedItems]);

  const handleBatchSaveLibrary = useCallback(async () => {
    if (!onSaveNewsToLibrary || selectedFeedItems.length === 0 || batchBusy) return;
    setBatchBusy("library");
    try {
      await onSaveNewsToLibrary(selectedFeedItems.map(feedItemToActionItem));
      setSelectedIds(new Set());
    } finally {
      setBatchBusy(null);
    }
  }, [batchBusy, feedItemToActionItem, onSaveNewsToLibrary, selectedFeedItems]);

  const activeSourceObj = useMemo(
    () => sourcesList.find((s) => s.id === streamSourceId),
    [sourcesList, streamSourceId],
  );

  const digestBusy =
    currentKind === "design" ? generating : refreshingAiDigest || Boolean(aiDigest?.refreshing);
  const digestInitialLoading =
    currentKind === "design" ? loading && !report : loadingAiDigest && !aiDigest;
  const digestDateLabel = formatShortTodayLabel(
    currentKind === "design" ? report?.date : aiDigest?.date,
  );

  return (
    <div className="relative flex min-h-0 flex-1">
      {/* Unified Filter Sidebar (same w-64 width & Studio spec as Gallery) */}
      <LoomExploreFilterSidebar
        ariaLabel={t`News filter sidebar`}
        footer={
          <button
            type="button"
            onClick={onOpenConfig}
            className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-background px-3 py-2 text-label leading-[16px] font-medium text-foreground transition-colors duration-120 hover:bg-secondary dark:bg-secondary/75 dark:hover:bg-secondary"
          >
            <SlidersHorizontal className="size-3.5 text-muted-foreground" />
            <span>{t`Feed Settings`}</span>
          </button>
        }
      >
        {/* 1. News Channels (Scalable Open Studio List) */}
        <ExploreChannelGroup
          title={t`Channels`}
          ariaLabel={t`Channels`}
          options={NEWS_CHANNEL_OPTIONS}
          activeId={currentKind}
          onSelect={handleSwitchChannel}
        />

        {/* 2. Sources Filter (Equal-Width Full-Row Mist Items with Brand Emblems) */}
        <ExploreFilterSection
          title={t`Sources`}
          actionLabel={streamSourceId ? t`Reset` : undefined}
          onAction={() => setStreamSourceId(undefined)}
        >
          <div className="flex flex-col gap-1">
            <ExploreFilterRow
              active={streamSourceId === undefined}
              onClick={() => setStreamSourceId(undefined)}
            >
              <span className="truncate">{t`All Sources`}</span>
              {sourcesList.length > 0 ? (
                <span className="shrink-0 font-mono text-caption tabular-nums opacity-65">
                  {sourcesList.reduce((acc, s) => acc + s.count, 0)}
                </span>
              ) : null}
            </ExploreFilterRow>
            {sourcesList.map((src) => {
              const active = streamSourceId === src.id;
              return (
                <ExploreFilterRow
                  key={src.id}
                  title={src.name}
                  active={active}
                  onClick={() => {
                    const next = active ? undefined : src.id;
                    setStreamSourceId(next);
                    if (next) {
                      streamSectionRef.current?.scrollIntoView({
                        behavior: "smooth",
                        block: "start",
                      });
                    }
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <LoomNewsSourceIcon
                      id={src.id}
                      name={src.name}
                      mark={src.mark}
                      bg={src.bg}
                      fg={src.fg}
                      className="size-4 shrink-0"
                    />
                    <span className="truncate">{src.name}</span>
                  </span>
                  {src.count > 0 ? (
                    <span className="shrink-0 font-mono text-caption tabular-nums opacity-65">
                      {src.count}
                    </span>
                  ) : null}
                </ExploreFilterRow>
              );
            })}
          </div>
        </ExploreFilterSection>
      </LoomExploreFilterSidebar>

      {/* Main Content: ONE Top Digest Module + Masonry Waterfall Below */}
      <main
        ref={setMainScrollNode}
        className="rk-scroll relative min-w-0 flex-1 overflow-y-auto px-7 py-6 pb-24"
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-7">
          {/* ========================================================= */}
          {/* TOP: SINGLE UNIFIED ONE-LINE DIGEST MODULE                */}
          {/* ========================================================= */}
          <section
            id="section-daily-digest"
            className="overflow-hidden rounded-2xl border border-[#C7BEDB]/45 bg-card/95 shadow-[0_8px_28px_rgba(20,21,24,0.03)] dark:border-border"
          >
            {/* Compact Module Header */}
            <div className="flex items-center justify-between gap-3 border-b border-border/45 bg-muted/65 px-5 py-3 dark:bg-secondary/35">
              <div className="flex items-center gap-2.5">
                <span className="size-2 rounded-full bg-primary" />
                <h1 className="text-body font-semibold tracking-tight text-foreground">
                  {currentKind === "design" ? t`Design Briefing` : t`Today's AI Briefing`}
                </h1>
                <span className="font-mono text-label text-muted-foreground">
                  {currentKind === "design" ? t`Last 7 days · ${digestDateLabel}` : digestDateLabel}
                </span>
              </div>
              <button
                type="button"
                disabled={digestBusy}
                onClick={() =>
                  currentKind === "design" ? onGenerate("design") : void handleRefreshAiDigest()
                }
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-label font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground disabled:opacity-50"
              >
                {digestBusy ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                <span>
                  {digestBusy
                    ? t`Updating…`
                    : currentKind === "design"
                      ? report
                        ? t`Update Summary`
                        : t`Generate Summary`
                      : t`Sync`}
                </span>
              </button>
            </div>

            {/* One-Sentence Digest Rows — Direct Click Opens Original Webpage */}
            {digestInitialLoading ? (
              <div className="flex min-h-[216px] flex-col justify-center gap-3 px-5 py-5">
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-5 animate-pulse rounded-md bg-secondary/75"
                    style={{ width: `${88 - idx * 6}%` }}
                  />
                ))}
              </div>
            ) : topDigestRows.length === 0 ? (
              <div className="flex items-center justify-between gap-4 px-5 py-5">
                <span className="text-body-sm text-muted-foreground">
                  {currentKind === "design"
                    ? t`Today's design briefing hasn't been generated yet. Click the button to distill key highlights.`
                    : t`Waiting for upstream AI summary sync.`}
                </span>
                {currentKind === "design" ? (
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => onGenerate("design")}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-label font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    <Sparkles className="size-3.5" />
                    <span>{t`Generate Today's Briefing`}</span>
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                <ul className="divide-y divide-border/40">
                  {visibleDigestRows.map((row, idx) => (
                    <li
                      key={row.id}
                      onClick={() => openExternalUrl(row.href)}
                      className={`group flex items-start gap-3 px-5 py-2.5 transition-colors hover:bg-muted/50 dark:hover:bg-muted/35 ${
                        row.href ? "cursor-pointer" : ""
                      }`}
                    >
                      <span className="mt-0.5 shrink-0 font-mono text-caption font-medium tabular-nums text-muted-foreground/70">
                        {String(idx + 1).padStart(2, "0")}
                      </span>

                      <div className="min-w-0 flex-1 text-body-sm leading-[1.6]">
                        {row.href ? (
                          <a
                            href={row.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="font-medium text-foreground transition-colors group-hover:text-primary"
                          >
                            {row.title}
                          </a>
                        ) : (
                          <span className="font-medium text-foreground">{row.title}</span>
                        )}
                        {row.oneLiner ? (
                          <span className="text-muted-foreground"> — {row.oneLiner}</span>
                        ) : null}
                      </div>

                      <div
                        className="mt-0.5 flex shrink-0 items-center gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="hidden max-w-[120px] truncate text-caption text-muted-foreground sm:inline">
                          {row.sourceName}
                        </span>
                        {row.timeLabel ? (
                          <span className="hidden shrink-0 font-mono text-caption tabular-nums text-muted-foreground/75 md:inline">
                            {row.timeLabel}
                          </span>
                        ) : null}
                        <button
                          type="button"
                          onClick={() =>
                            handleChatActionItem({
                              id: row.id,
                              category: row.category,
                              title: row.title,
                              summary: row.oneLiner,
                              source: row.sourceName,
                              href: row.href,
                              timeLabel: row.timeLabel,
                              thumbnail: row.thumbnail,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-caption font-medium text-primary-foreground opacity-0 transition-opacity group-hover:opacity-100"
                        >
                          <Sparkles className="size-3" />
                          <span>{t`Ask AI`}</span>
                        </button>
                        {row.href ? (
                          <a
                            href={row.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={t`Open original: ${row.title}`}
                            className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <ExternalLink className="size-3.5" />
                          </a>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Compact Footer inside the SAME card */}
                {topDigestRows.length > 5 || (currentKind === "ai" && aiTopicDigests.length > 0) ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/40 bg-muted/15 px-5 py-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-label text-muted-foreground">
                      {currentKind === "ai" && aiTopicDigests.length > 0 ? (
                        <>
                          <span className="shrink-0 font-medium text-foreground/75">
                            {t`Topic Reports:`}
                          </span>
                          {aiTopicDigests.map((topic) => (
                            <a
                              key={topic.id}
                              href={topic.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 transition-colors hover:text-foreground hover:underline"
                            >
                              <span>{isZh ? topic.label : topic.labelEn || topic.label}</span>
                            </a>
                          ))}
                        </>
                      ) : null}
                    </div>

                    {topDigestRows.length > 5 ? (
                      <button
                        type="button"
                        onClick={() => setDigestExpanded((v) => !v)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-label font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                      >
                        <span>
                          {digestExpanded ? t`Collapse` : t`Show all ${topDigestRows.length}`}
                        </span>
                        {digestExpanded ? (
                          <ChevronUp className="size-3.5" />
                        ) : (
                          <ChevronDown className="size-3.5" />
                        )}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </section>

          {/* ========================================================= */}
          {/* BOTTOM: MASONRY WATERFALL OF OTHER NEWS                   */}
          {/* ========================================================= */}
          <section ref={streamSectionRef} id="section-live-stream" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h2 className="text-body-lg font-semibold tracking-tight text-foreground">
                  {t`More News`}
                </h2>
                <span className="font-mono text-label tabular-nums text-muted-foreground">
                  {otherFeedItems.length}
                </span>
                {activeSourceObj ? (
                  <button
                    type="button"
                    onClick={() => setStreamSourceId(undefined)}
                    className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-label font-medium text-foreground hover:bg-muted/75"
                  >
                    <span>{activeSourceObj.name}</span>
                    <X className="size-3" />
                  </button>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                <ListSearchInput
                  query={searchInput}
                  setQuery={setSearchInput}
                  label={t`Search news`}
                  placeholder={t`Search news…`}
                  shape="pill"
                  size="sm"
                  surface="card"
                  className="w-52"
                />

                <button
                  type="button"
                  disabled={refreshingFeed}
                  onClick={() => void handleRefreshNews()}
                  aria-label={t`Refresh news`}
                  className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card px-3 py-1.5 text-label font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground disabled:opacity-55"
                >
                  {refreshingFeed || feedData?.refreshing ? (
                    <LoaderCircle className="size-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="size-3.5" />
                  )}
                  <span>{t`Refresh`}</span>
                </button>
              </div>
            </div>

            {loadingFeed && !feedData ? (
              <InspirationMasonrySkeleton
                variant="news"
                columns={streamColumns.length || 3}
                itemsPerColumn={3}
                srLabel={t`Loading news feed…`}
              />
            ) : otherFeedItems.length === 0 ? (
              <div className="rounded-2xl border border-border/60 bg-card/70 p-6 text-body-sm text-muted-foreground">
                {t`No matching news found.`}
              </div>
            ) : (
              /* Fixed-Column Zero-Jank Masonry Waterfall — Cards Never Jump Across Columns */
              <div className="relative">
                <InspirationTopProgressBar active={loadingFeed || refreshingFeed} />
                <div className="flex items-start gap-4">
                  {streamColumns.map((col, colIdx) => (
                    <div key={colIdx} className="flex min-w-0 flex-1 flex-col gap-4">
                      {col.map(({ item, index }) => (
                        <NewsStreamCard
                          key={item.id}
                          item={item}
                          index={index}
                          selected={selectedIds.has(item.id)}
                          onToggleSelect={toggleSelectItem}
                          onChat={handleChatActionItem}
                          onAddToCanvas={onAddNewsToCanvas}
                          onSaveToLibrary={onSaveNewsToLibrary}
                        />
                      ))}
                    </div>
                  ))}
                </div>
                {visibleFeedCount < otherFeedItems.length ? (
                  <div ref={loadMoreFeedRef} className="flex justify-center py-4">
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleFeedCount((prev) =>
                          Math.min(otherFeedItems.length, prev + NEWS_WATERFALL_PAGE_SIZE),
                        )
                      }
                      className="rounded-full border border-border/70 bg-card/85 px-4 py-1.5 text-label font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
                    >
                      {(() => {
                        const shownCount = Math.min(visibleFeedCount, otherFeedItems.length);
                        return t`Load more (showing ${shownCount} / ${otherFeedItems.length})`;
                      })()}
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        </div>

        {/* Floating Obsidian Multi-Select Bar */}
        {selectedFeedItems.length > 0 ? (
          <div className="pointer-events-none sticky bottom-5 z-30 mt-6 flex justify-center">
            <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-full bg-primary px-3 py-2 text-primary-foreground shadow-[0_16px_42px_rgba(20,21,24,0.28)]">
              <span className="px-2 text-label font-medium tabular-nums">
                {t`${selectedFeedItems.length} selected`}
              </span>
              <button
                type="button"
                onClick={handleBatchTopicSummary}
                className="inline-flex items-center gap-1.5 rounded-full bg-background px-3.5 py-1.5 text-label font-semibold text-foreground transition-opacity hover:opacity-90"
              >
                <Sparkles className="size-3.5" />
                <span>{t`Summarize with AI`}</span>
              </button>
              {onAddNewsToCanvas ? (
                <button
                  type="button"
                  disabled={batchBusy !== null}
                  onClick={() => void handleBatchAddCanvas()}
                  className="inline-flex items-center gap-1 rounded-full bg-primary-foreground/15 px-3 py-1.5 text-label font-medium text-primary-foreground transition-colors hover:bg-primary-foreground/25 disabled:opacity-50"
                >
                  {batchBusy === "canvas" ? (
                    <LoaderCircle className="size-3.5 animate-spin" />
                  ) : (
                    <Layers className="size-3.5" />
                  )}
                  <span>{t`Add to canvas`}</span>
                </button>
              ) : null}
              {onSaveNewsToLibrary ? (
                <button
                  type="button"
                  disabled={batchBusy !== null}
                  onClick={() => void handleBatchSaveLibrary()}
                  className="inline-flex items-center gap-1 rounded-full bg-primary-foreground/15 px-3 py-1.5 text-label font-medium text-primary-foreground transition-colors hover:bg-primary-foreground/25 disabled:opacity-50"
                >
                  {batchBusy === "library" ? (
                    <LoaderCircle className="size-3.5 animate-spin" />
                  ) : (
                    <Bookmark className="size-3.5" />
                  )}
                  <span>{t`Save to library`}</span>
                </button>
              ) : null}
              <button
                type="button"
                aria-label={t`Clear selection`}
                onClick={() => setSelectedIds(new Set())}
                className="flex size-7 items-center justify-center rounded-full text-primary-foreground/75 transition-colors hover:bg-primary-foreground/15 hover:text-primary-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
