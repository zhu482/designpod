import type {
  DailyReport,
  DailyReportKind,
  DailyReportListEntry,
  PromptGalleryCollectStatus,
  PromptGalleryFacetValue,
  PromptGalleryListItem,
  PromptGallerySourceInfo,
} from "@loom/contracts/inspiration";
import type { Bot } from "@rakazo/contracts";
import type { connectedAppMarks } from "@rakazo/core";
import {
  Blocks,
  Bot as BotIcon,
  Check,
  Clock,
  Copy,
  LayoutGrid,
  Loader2,
  Newspaper,
  Pause,
  RefreshCw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loomInspirationApi, resolveInspirationImageUrl } from "../../../lib/loom/loom-api-client";
import { ShellTopBarSlot } from "../shell-topbar-context";
import type { DailyReportChatPayload, NewsActionItem } from "./LoomDailyReportView";
import { LoomDailyReportView } from "./LoomDailyReportView";
import { LoomInspirationConfigModal } from "./LoomInspirationConfigModal";
import type { InspirationActionPayload } from "./LoomInspirationDetailModal";
import { LoomInspirationDetailModal } from "./LoomInspirationDetailModal";
import { LoomMarketplaceView } from "./LoomMarketplaceView";

export type InspirationHubTab = "gallery" | "daily" | "assistants" | "skills" | "apps";

export interface InspirationMarketplaceProps {
  activeBotId?: string;
  bots?: readonly Bot[];
  onConnectedAppsChange?: (apps: ReturnType<typeof connectedAppMarks>) => void;
  onOpenCustomMcp: () => void;
  onOpenSkillsOverlay: () => void;
  onOpenBot: (bot: Bot) => void;
}

const VISIBLE_TABS_STORAGE_KEY = "loom:inspiration-visible-tabs";

const HUB_CHANNELS: readonly {
  id: InspirationHubTab;
  label: string;
  desc: string;
  icon: typeof LayoutGrid;
}[] = [
  { id: "gallery", label: "画廊", desc: "视觉参考与风格词", icon: LayoutGrid },
  { id: "daily", label: "新闻", desc: "实时资讯流与 AI 日报总结", icon: Newspaper },
  { id: "assistants", label: "助手", desc: "开箱即用的专业角色", icon: BotIcon },
  { id: "skills", label: "技能", desc: "可装配的创作与分析能力", icon: Wand2 },
  { id: "apps", label: "应用", desc: "外部设计工具与服务连接", icon: Blocks },
];

const ALL_HUB_TAB_IDS: readonly InspirationHubTab[] = HUB_CHANNELS.map((c) => c.id);

function loadVisibleTabs(): InspirationHubTab[] {
  try {
    const raw = window.localStorage.getItem(VISIBLE_TABS_STORAGE_KEY);
    if (!raw) return [...ALL_HUB_TAB_IDS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...ALL_HUB_TAB_IDS];
    const valid = ALL_HUB_TAB_IDS.filter((id) => parsed.includes(id));
    return valid.length > 0 ? valid : [...ALL_HUB_TAB_IDS];
  } catch {
    return [...ALL_HUB_TAB_IDS];
  }
}

const DEFAULT_PURPOSES = [
  "海报·品牌",
  "电商·产品",
  "人像·时尚",
  "角色·IP",
  "场景·空间",
  "自然·静物",
] as const;

const DEFAULT_STYLES = [
  "摄影写实",
  "3D·CG",
  "插画·绘画",
  "动漫·卡通",
  "国风·东方",
  "平面·极简",
  "复古·印刷",
] as const;

const ASPECT_OPTIONS = [
  { id: "方图", label: "方图" },
  { id: "竖图", label: "竖图" },
  { id: "横图", label: "横图" },
] as const;

const SOURCE_LABELS: Record<string, string> = {
  "sref-archive": "Sref Archive",
  designhint: "DesignHint",
  kajimelo: "Kajimelo",
  promptsgalleryai: "PromptsGallery",
  "east-asian-graphics-archive": "东亚平面档案",
  jimeng: "即梦",
};

const GALLERY_PAGE_SIZE = 60;

function parseAspectMeta(aspect: string | null | undefined): {
  cssRatio: string | undefined;
  heightWeight: number;
} {
  if (!aspect) return { cssRatio: undefined, heightWeight: 1.22 };
  const match = /^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/i.exec(aspect);
  if (!match) return { cssRatio: undefined, heightWeight: 1.22 };
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { cssRatio: undefined, heightWeight: 1.22 };
  }
  const clampedRatio = Math.min(2.4, Math.max(0.42, w / h));
  return {
    cssRatio: `${clampedRatio.toFixed(4)} / 1`,
    heightWeight: 1 / clampedRatio,
  };
}

const GalleryCard = memo(function GalleryCard({
  item,
  isCopied,
  onSelect,
  onHide,
  onRemix,
  onCopyPrompt,
}: {
  item: PromptGalleryListItem;
  isCopied: boolean;
  onSelect: (item: PromptGalleryListItem) => void;
  onHide: (item: PromptGalleryListItem) => void;
  onRemix: (item: PromptGalleryListItem) => void;
  onCopyPrompt: (item: PromptGalleryListItem) => void;
}) {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const thumbSrc = useMemo(
    () => resolveInspirationImageUrl(item.thumbnailUrl),
    [item.thumbnailUrl],
  );
  const { cssRatio, heightWeight } = useMemo(() => parseAspectMeta(item.aspect), [item.aspect]);
  const title = item.title || item.prompt || "灵感作品";
  const intrinsicHeight = Math.round(260 * heightWeight);

  return (
    <article
      onClick={() => onSelect(item)}
      style={{
        contentVisibility: "auto",
        containIntrinsicSize: `260px ${intrinsicHeight}px`,
      }}
      className="group relative cursor-pointer overflow-hidden rounded-xl bg-card shadow-[0_6px_20px_rgba(20,21,24,0.05)] transition-shadow hover:shadow-[0_12px_32px_rgba(20,21,24,0.10)]"
    >
      {thumbSrc && !broken ? (
        <div
          style={cssRatio ? { aspectRatio: cssRatio } : undefined}
          className="relative w-full overflow-hidden bg-muted/60"
        >
          <img
            src={thumbSrc}
            alt={title}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setBroken(true)}
            className={`block w-full object-cover transition-opacity duration-200 ${
              cssRatio ? "h-full" : "h-auto"
            } ${loaded ? "opacity-100" : "opacity-0"}`}
          />
        </div>
      ) : (
        <div className="flex h-48 w-full flex-col justify-between bg-gradient-to-br from-[#F4F2F7] via-card to-[#F0B699]/20 p-4 dark:from-[#26282E] dark:via-card dark:to-[#2E2623]">
          <span className="w-fit rounded-full bg-card/85 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            {item.style || item.purpose || SOURCE_LABELS[item.source] || "灵感"}
          </span>
          <p className="line-clamp-3 text-body-sm font-medium leading-relaxed text-foreground/85">
            {title}
          </p>
        </div>
      )}

      <button
        type="button"
        aria-label="隐藏"
        onClick={(e) => {
          e.stopPropagation();
          onHide(item);
        }}
        className="absolute right-2.5 top-2.5 flex size-6 items-center justify-center rounded-full bg-foreground/65 text-background opacity-0 transition-opacity group-hover:opacity-100 hover:bg-foreground/85"
      >
        <X className="size-3.5" strokeWidth={2} />
      </button>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col justify-end gap-2 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-3 pt-10 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
        {item.prompt ? (
          <p className="line-clamp-2 text-body-sm leading-snug text-white">{item.prompt}</p>
        ) : null}
        <div className="pointer-events-auto flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemix(item);
            }}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-white px-3 py-1 text-label font-medium text-[#141518] shadow-[0_2px_8px_rgba(20,21,24,0.16)] transition-colors hover:bg-[#F5F5F7]"
          >
            <Sparkles className="size-3.5" strokeWidth={1.8} />
            <span>做同款</span>
          </button>
          <button
            type="button"
            aria-label="复制提示词"
            onClick={(e) => {
              e.stopPropagation();
              onCopyPrompt(item);
            }}
            className="flex size-7 items-center justify-center rounded-full bg-white/20 text-white transition-colors hover:bg-white/30"
          >
            {isCopied ? (
              <Check className="size-3.5 text-emerald-300" strokeWidth={2} />
            ) : (
              <Copy className="size-3.5" strokeWidth={1.8} />
            )}
          </button>
        </div>
      </div>
    </article>
  );
});

const MasonryColumn = memo(function MasonryColumn({
  items,
  onSelect,
  onHide,
  onRemix,
  onCopyPrompt,
  copiedId,
}: {
  items: readonly PromptGalleryListItem[];
  onSelect: (item: PromptGalleryListItem) => void;
  onHide: (item: PromptGalleryListItem) => void;
  onRemix: (item: PromptGalleryListItem) => void;
  onCopyPrompt: (item: PromptGalleryListItem) => void;
  copiedId: string | null;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      {items.map((item) => (
        <GalleryCard
          key={item.id}
          item={item}
          isCopied={copiedId === item.id}
          onSelect={onSelect}
          onHide={onHide}
          onRemix={onRemix}
          onCopyPrompt={onCopyPrompt}
        />
      ))}
    </div>
  );
});

export function LoomInspirationView({
  initialTab = "gallery",
  marketplaceProps,
  onRemix,
  onSaveToLibrary,
  onAddToCanvas,
  onChatAboutReportItem,
  onAddNewsToCanvas,
  onSaveNewsToLibrary,
}: {
  initialTab?: InspirationHubTab;
  marketplaceProps?: InspirationMarketplaceProps;
  onRemix: (payload: InspirationActionPayload) => Promise<void> | void;
  onSaveToLibrary: (payload: InspirationActionPayload) => Promise<void>;
  onAddToCanvas: (payload: InspirationActionPayload) => Promise<void>;
  onChatAboutReportItem: (payload: DailyReportChatPayload) => void;
  onAddNewsToCanvas?: (items: readonly NewsActionItem[]) => Promise<void> | void;
  onSaveNewsToLibrary?: (items: readonly NewsActionItem[]) => Promise<void> | void;
}) {
  const [visibleTabs, setVisibleTabs] = useState<InspirationHubTab[]>(() => loadVisibleTabs());
  const [activeTab, setActiveTab] = useState<InspirationHubTab>(() => {
    const saved = loadVisibleTabs();
    return initialTab && (saved.includes(initialTab) || initialTab !== "gallery")
      ? initialTab
      : (saved[0] ?? "gallery");
  });
  const [channelMenuOpen, setChannelMenuOpen] = useState(false);
  const channelMenuRef = useRef<HTMLDivElement | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!channelMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (channelMenuRef.current && !channelMenuRef.current.contains(event.target as Node)) {
        setChannelMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [channelMenuOpen]);

  const toggleVisibleTab = useCallback((id: InspirationHubTab) => {
    setVisibleTabs((prev) => {
      const exists = prev.includes(id);
      if (exists && prev.length <= 1) return prev;
      const next = exists
        ? prev.filter((item) => item !== id)
        : ALL_HUB_TAB_IDS.filter((tabId) => tabId === id || prev.includes(tabId));
      try {
        window.localStorage.setItem(VISIBLE_TABS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage write failure
      }
      setActiveTab((current) => (next.includes(current) ? current : (next[0] ?? "gallery")));
      return next;
    });
  }, []);

  const resetVisibleTabs = useCallback(() => {
    const next = [...ALL_HUB_TAB_IDS];
    setVisibleTabs(next);
    try {
      window.localStorage.setItem(VISIBLE_TABS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write failure
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  // --- Gallery state ---
  const [searchInput, setSearchInput] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  const [purpose, setPurpose] = useState<string | undefined>(undefined);
  const [style, setStyle] = useState<string | undefined>(undefined);
  const [aspect, setAspect] = useState<string | undefined>(undefined);
  const [source, setSource] = useState<string | undefined>(undefined);
  const [sort, setSort] = useState<"latest" | "random">("latest");
  const [seed, setSeed] = useState<number>(() => Math.floor(Math.random() * 100000));

  const [items, setItems] = useState<PromptGalleryListItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [columnCount, setColumnCount] = useState<number>(4);

  const galleryScrollRef = useRef<HTMLElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingMoreRef = useRef(false);
  const nextCursorRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const itemsRef = useRef<PromptGalleryListItem[]>([]);
  itemsRef.current = items;
  nextCursorRef.current = nextCursor;

  const [purposeFacets, setPurposeFacets] = useState<readonly PromptGalleryFacetValue[]>([]);
  const [styleFacets, setStyleFacets] = useState<readonly PromptGalleryFacetValue[]>([]);
  const [gallerySources, setGallerySources] = useState<readonly PromptGallerySourceInfo[]>([]);
  const [collectStatus, setCollectStatus] = useState<PromptGalleryCollectStatus | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [configOpen, setConfigOpen] = useState(false);

  // --- Daily report state (Design & AI reports switched via top tab) ---
  const [dailyKind, setDailyKind] = useState<DailyReportKind>("design");
  const [dailyDate, setDailyDate] = useState<string | undefined>(undefined);
  const [dailyReport, setDailyReport] = useState<DailyReport | null>(null);
  const [dailyIssues, setDailyIssues] = useState<readonly DailyReportListEntry[]>([]);
  const [dailyEnabledSourcesCount, setDailyEnabledSourcesCount] = useState<number>(18);
  const [loadingDaily, setLoadingDaily] = useState(false);
  const [generatingDaily, setGeneratingDaily] = useState(false);

  const fetchGallery = useCallback(
    async (append = false, cursorOverride?: string | null) => {
      if (append) {
        if (loadingMoreRef.current) return;
        const activeCursor = cursorOverride ?? nextCursorRef.current;
        if (!activeCursor) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
        setLoadMoreError(false);
      } else {
        requestSeqRef.current += 1;
        loadingMoreRef.current = false;
        setLoadingGallery(true);
        setLoadingMore(false);
        setLoadMoreError(false);
      }
      const seq = requestSeqRef.current;
      try {
        const res = await loomInspirationApi.searchGallery({
          q: committedQuery || undefined,
          purpose,
          style,
          aspect,
          source,
          sort,
          seed: sort === "random" ? seed : undefined,
          cursor: append ? (cursorOverride ?? nextCursorRef.current ?? undefined) : undefined,
          limit: GALLERY_PAGE_SIZE,
        });
        if (seq !== requestSeqRef.current) return;
        setItems((prev) => {
          if (!append) return [...res.items];
          const seen = new Set(prev.map((x) => x.id));
          const fresh = res.items.filter((x) => !seen.has(x.id));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
        setNextCursor(res.nextCursor);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        if (append) setLoadMoreError(true);
        showToast(err instanceof Error ? err.message : "加载灵感画廊失败");
      } finally {
        if (seq === requestSeqRef.current) {
          setLoadingGallery(false);
          setLoadingMore(false);
          loadingMoreRef.current = false;
        }
      }
    },
    [aspect, committedQuery, purpose, seed, showToast, sort, source, style],
  );

  const fetchFacetsAndSources = useCallback(async () => {
    try {
      const [facetsRes, sourcesRes, collectRes] = await Promise.all([
        loomInspirationApi.getGalleryFacets({
          q: committedQuery || undefined,
          purpose,
          style,
          aspect,
          source,
        }),
        loomInspirationApi.getGallerySources(),
        loomInspirationApi.getCollectStatus(),
      ]);
      setPurposeFacets(facetsRes.purposes ?? []);
      setStyleFacets(facetsRes.styles ?? []);
      setGallerySources(sourcesRes.sources ?? []);
      setCollectStatus(collectRes);
    } catch {
      // ignore non-fatal facet refresh error
    }
  }, [aspect, committedQuery, purpose, source, style]);

  useEffect(() => {
    galleryScrollRef.current?.scrollTo({ top: 0 });
    void fetchGallery(false);
    void fetchFacetsAndSources();
  }, [fetchFacetsAndSources, fetchGallery]);

  // Responsive masonry column count synced to container width
  useEffect(() => {
    if (activeTab !== "gallery") return;
    const container = galleryScrollRef.current;
    if (!container) return;
    const computeCols = (width: number) => {
      if (width >= 1520) return 5;
      if (width >= 1020) return 4;
      if (width >= 660) return 3;
      return 2;
    };
    setColumnCount(computeCols(container.clientWidth));
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? container.clientWidth;
      const next = computeCols(w);
      setColumnCount((prev) => (prev === next ? prev : next));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [activeTab]);

  // Automatic infinite scroll via IntersectionObserver (preloads 1200px before bottom)
  useEffect(() => {
    if (activeTab !== "gallery" || !nextCursor || loadingGallery || loadMoreError) return;
    const root = galleryScrollRef.current;
    const sentinel = loadMoreSentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void fetchGallery(true, nextCursorRef.current);
        }
      },
      {
        root,
        rootMargin: "0px 0px 1200px 0px",
        threshold: 0,
      },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [activeTab, fetchGallery, items.length, loadMoreError, loadingGallery, nextCursor]);

  useEffect(() => {
    if (collectStatus?.state !== "running") return;
    const timer = window.setInterval(() => {
      loomInspirationApi
        .getCollectStatus()
        .then((next) => {
          setCollectStatus(next);
          if (next.state !== "running") {
            void fetchGallery(false);
            void fetchFacetsAndSources();
          }
        })
        .catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [collectStatus?.state, fetchFacetsAndSources, fetchGallery]);

  const loadDailyData = useCallback(
    async (kind: DailyReportKind, date?: string) => {
      setLoadingDaily(true);
      try {
        const [designList, aiList, reportRes, sourcesRes] = await Promise.all([
          loomInspirationApi.listDailyReports({ kind: "design", limit: 25 }),
          loomInspirationApi.listDailyReports({ kind: "ai", limit: 25 }),
          loomInspirationApi.getDailyReport({ kind, ...(date ? { date } : {}) }),
          loomInspirationApi.getDailyReportSources(kind).catch(() => null),
        ]);
        if (sourcesRes) {
          setDailyEnabledSourcesCount(sourcesRes.sources.filter((s) => s.enabled).length);
        }
        const merged = [...(designList.items ?? []), ...(aiList.items ?? [])].sort((a, b) =>
          b.date.localeCompare(a.date),
        );
        setDailyIssues(merged);
        if (reportRes.report) {
          setDailyReport(reportRes.report);
        } else if (!date && reportRes.latest) {
          const fallback = await loomInspirationApi.getDailyReport({
            kind,
            date: reportRes.latest,
          });
          setDailyReport(fallback.report);
        } else {
          setDailyReport(null);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "加载日报失败");
      } finally {
        setLoadingDaily(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    void loadDailyData(dailyKind, dailyDate);
  }, [dailyDate, dailyKind, loadDailyData]);

  const handleGenerateDaily = async (kind: DailyReportKind, date?: string) => {
    setGeneratingDaily(true);
    try {
      const job = await loomInspirationApi.generateDailyReport({
        kind,
        ...(date ? { date } : {}),
        force: true,
      });
      const poll = async (): Promise<void> => {
        const status = await loomInspirationApi.getDailyReportJobStatus(job.jobId);
        if (status.status === "running") {
          window.setTimeout(() => void poll(), 1500);
          return;
        }
        setGeneratingDaily(false);
        if (status.status === "succeeded") {
          setDailyKind(kind);
          setDailyDate(status.date);
          await loadDailyData(kind, status.date);
          showToast(kind === "ai" ? "AI 日报已更新" : "设计日报已更新");
        } else {
          showToast(status.error || "日报生成失败");
        }
      };
      window.setTimeout(() => void poll(), 1200);
    } catch (err) {
      setGeneratingDaily(false);
      showToast(err instanceof Error ? err.message : "触发日报生成失败");
    }
  };

  const handleDeleteDaily = async (kind: DailyReportKind, date: string) => {
    try {
      await loomInspirationApi.deleteDailyReport({ kind, date });
      const remaining = dailyIssues.filter(
        (entry) => !((entry.kind ?? "design") === kind && entry.date === date),
      );
      setDailyIssues(remaining);
      const deletingActive =
        (dailyReport?.kind ?? dailyKind) === kind &&
        (dailyDate === date || dailyReport?.date === date);
      if (deletingActive) {
        const nextSameKind = remaining.find((e) => (e.kind ?? "design") === kind);
        if (nextSameKind) {
          setDailyDate(nextSameKind.date);
          await loadDailyData(kind, nextSameKind.date);
        } else {
          setDailyDate(undefined);
          setDailyReport(null);
        }
      }
      showToast("已删除该期日报");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除日报失败");
    }
  };

  const totalCount = useMemo(() => {
    const sum = gallerySources.reduce((acc, s) => acc + (s.enabled ? s.count : 0), 0);
    return sum || items.length;
  }, [gallerySources, items.length]);

  // Balanced shortest-column masonry layout using each card's real aspect ratio
  const columns = useMemo(() => {
    const count = Math.max(1, columnCount);
    const cols: PromptGalleryListItem[][] = Array.from({ length: count }, () => []);
    const heights = new Array<number>(count).fill(0);
    for (const item of items) {
      let shortest = 0;
      for (let c = 1; c < count; c++) {
        if (heights[c]! < heights[shortest]!) shortest = c;
      }
      cols[shortest]!.push(item);
      const { heightWeight } = parseAspectMeta(item.aspect);
      heights[shortest]! += heightWeight + 0.06;
    }
    return cols;
  }, [columnCount, items]);

  const toActionPayload = useCallback(
    (item: PromptGalleryListItem): InspirationActionPayload => ({
      id: item.id,
      title: item.title || item.prompt?.slice(0, 28) || "灵感作品",
      prompt: item.prompt || "",
      source: item.source,
      sourceLabel: SOURCE_LABELS[item.source] ?? item.source,
      style: item.style,
      purpose: item.purpose,
      aspect: item.aspect ?? undefined,
      tags: item.tags,
      imageUrl: resolveInspirationImageUrl(item.thumbnailUrl),
      originalUrl: item.thumbnailUrl || "",
      itemId: item.source === "jimeng" ? item.id.replace(/^jimeng:/, "") : undefined,
      itemType: item.itemType,
    }),
    [],
  );

  const handleSelectItem = useCallback((item: PromptGalleryListItem) => {
    const idx = itemsRef.current.findIndex((x) => x.id === item.id);
    if (idx >= 0) setSelectedIdx(idx);
  }, []);

  const handleRemixItem = useCallback(
    (item: PromptGalleryListItem) => {
      onRemix(toActionPayload(item));
    },
    [onRemix, toActionPayload],
  );

  const handleCopyCardPrompt = useCallback(
    (item: PromptGalleryListItem) => {
      if (!item.prompt) {
        showToast("该条目暂无提示词");
        return;
      }
      navigator.clipboard?.writeText(item.prompt).catch(() => undefined);
      setCopiedId(item.id);
      showToast("提示词已复制");
      window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1600);
    },
    [showToast],
  );

  const handleHideItem = useCallback(
    async (item: PromptGalleryListItem) => {
      try {
        await loomInspirationApi.updateSafety({ hide: [item.id] });
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        setSelectedIdx(null);
        showToast("已隐藏该灵感");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "隐藏失败");
      }
    },
    [showToast],
  );

  const handleToggleCollect = async () => {
    try {
      if (collectStatus?.state === "running") {
        const next = await loomInspirationApi.pauseCollect();
        setCollectStatus(next);
        showToast("已暂停采集");
      } else {
        const next = await loomInspirationApi.startCollect();
        setCollectStatus(next);
        showToast("已启动灵感采集");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "操作采集任务失败");
    }
  };

  const purposeCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of purposeFacets) map.set(f.value, f.count);
    return map;
  }, [purposeFacets]);

  const styleCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of styleFacets) map.set(f.value, f.count);
    return map;
  }, [styleFacets]);

  const displayPurposes = useMemo(() => {
    const known = new Set<string>(DEFAULT_PURPOSES);
    const extra = purposeFacets.map((f) => f.value).filter((v) => !known.has(v) && v !== "其他");
    return [...DEFAULT_PURPOSES, ...extra];
  }, [purposeFacets]);

  const displayStyles = useMemo(() => {
    const known = new Set<string>(DEFAULT_STYLES);
    const extra = styleFacets.map((f) => f.value).filter((v) => !known.has(v) && v !== "其他");
    return [...DEFAULT_STYLES, ...extra];
  }, [styleFacets]);

  const selectedItem = selectedIdx !== null && items[selectedIdx] ? items[selectedIdx]! : null;

  return (
    <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
      {/* Unified 48px Titlebar Slot (5.html #topbar-explore) */}
      <ShellTopBarSlot owner="inspiration">
        {/* Left: Title + Segmented Sub-Tabs + Channel Customization */}
        <div className="app-no-drag flex min-w-0 items-center gap-3">
          <span className="shrink-0 text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap">
            灵感发现
          </span>
          <nav
            role="tablist"
            aria-label="灵感与应用频道切换"
            className="flex h-8 items-center gap-0.5 rounded-full bg-secondary/90 p-0.5"
          >
            {HUB_CHANNELS.filter(
              (ch) =>
                (marketplaceProps || ch.id === "gallery" || ch.id === "daily") &&
                (visibleTabs.includes(ch.id) || activeTab === ch.id),
            ).map((ch) => {
              const selected = activeTab === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`inspiration-tab-${ch.id}`}
                  onClick={() => setActiveTab(ch.id)}
                  className={`inline-flex h-7 items-center whitespace-nowrap rounded-full px-3 text-[12px] font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    selected
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{ch.label}</span>
                </button>
              );
            })}
          </nav>

          <div ref={channelMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setChannelMenuOpen((v) => !v)}
              title="自定义显示频道"
              aria-label="自定义显示频道"
              aria-expanded={channelMenuOpen}
              className={`inline-flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
                channelMenuOpen
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <SlidersHorizontal className="size-3.5" strokeWidth={1.8} />
            </button>

            {channelMenuOpen ? (
              <div className="absolute start-0 top-9 z-50 w-60 rounded-2xl border border-border/70 bg-card/98 p-2.5 shadow-[0_14px_36px_rgba(20,21,24,0.12)] backdrop-blur-xl">
                <div className="mb-1.5 flex items-center justify-between px-1.5 py-0.5">
                  <span className="text-label font-semibold text-foreground">自定义显示频道</span>
                  {visibleTabs.length < ALL_HUB_TAB_IDS.length ? (
                    <button
                      type="button"
                      onClick={resetVisibleTabs}
                      className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      恢复全部
                    </button>
                  ) : null}
                </div>
                <div className="flex flex-col gap-0.5">
                  {HUB_CHANNELS.filter(
                    (ch) => marketplaceProps || ch.id === "gallery" || ch.id === "daily",
                  ).map((ch) => {
                    const Icon = ch.icon;
                    const checked = visibleTabs.includes(ch.id);
                    const locked = checked && visibleTabs.length <= 1;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        disabled={locked}
                        onClick={() => toggleVisibleTab(ch.id)}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-start transition-colors hover:bg-secondary/70 disabled:opacity-50"
                      >
                        <Icon
                          className="size-3.5 shrink-0 text-muted-foreground"
                          strokeWidth={1.8}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-body-sm font-medium text-foreground">
                            {ch.label}
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {ch.desc}
                          </span>
                        </span>
                        <span
                          className={`flex size-4 shrink-0 items-center justify-center rounded-md border transition-colors ${
                            checked
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background"
                          }`}
                        >
                          {checked ? <Check className="size-3" strokeWidth={2.4} /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Right Controls */}
        {activeTab === "gallery" ? (
          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                setCommittedQuery(searchInput.trim());
              }}
              className="flex h-8 w-52 items-center gap-1.5 rounded-full bg-secondary/90 px-3 transition-colors focus-within:bg-card focus-within:ring-1 focus-within:ring-border"
            >
              <Search className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchInput(val);
                  if (!val) setCommittedQuery("");
                }}
                aria-label="搜索关键词或 --sref"
                placeholder="搜索关键词或 --sref"
                className="w-full border-0 bg-transparent p-0 text-[12px] text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
            </form>
            <button
              type="button"
              onClick={() => setSort("latest")}
              className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium transition-colors duration-120 ${
                sort === "latest"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Clock className="size-3.5" strokeWidth={1.8} />
              <span>最新</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSort("random");
                setSeed(Math.floor(Math.random() * 100000));
              }}
              className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium transition-colors duration-120 ${
                sort === "random"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Shuffle className="size-3.5" strokeWidth={1.8} />
              <span>随缘</span>
            </button>
            <button
              type="button"
              onClick={() => void handleToggleCollect()}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-[12px] font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
            >
              {collectStatus?.state === "running" ? (
                <>
                  <Pause className="size-3.5" strokeWidth={1.8} />
                  <span>采集中…</span>
                </>
              ) : (
                <>
                  <RefreshCw className="size-3.5" strokeWidth={1.8} />
                  <span>采集</span>
                </>
              )}
            </button>
          </div>
        ) : (
          <div />
        )}
      </ShellTopBarSlot>

      {/* Main Content */}
      {activeTab === "gallery" ? (
        <div className="flex min-h-0 flex-1">
          {/* Left Filter Sidebar (5.html: w-56 bg-card/65 backdrop-blur-md border-e border-border/50 p-3) */}
          <aside className="flex w-56 shrink-0 flex-col justify-between gap-3 border-e border-border/50 bg-card/65 p-3 backdrop-blur-md">
            <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
              {/* Categories */}
              <div className="flex flex-col gap-1">
                <span className="px-2 pb-0.5 text-[12px] font-medium text-muted-foreground">
                  分类筛选
                </span>
                <button
                  type="button"
                  onClick={() => setPurpose(undefined)}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-[12px] transition-colors ${
                    purpose === undefined
                      ? "border border-border/60 bg-card font-medium text-foreground shadow-xs"
                      : "border border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground"
                  }`}
                >
                  <span>全部灵感</span>
                  <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
                    {totalCount}
                  </span>
                </button>
                {displayPurposes.map((bucket) => {
                  const active = purpose === bucket;
                  const count = purposeCountMap.get(bucket);
                  return (
                    <button
                      key={bucket}
                      type="button"
                      onClick={() => setPurpose(active ? undefined : bucket)}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-[12px] transition-colors ${
                        active
                          ? "border border-border/60 bg-card font-medium text-foreground shadow-xs"
                          : "border border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground"
                      }`}
                    >
                      <span>{bucket}</span>
                      {count !== undefined ? (
                        <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
                          {count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {/* Aspect Ratio Pills */}
              <div className="flex flex-col gap-1.5 pt-1">
                <span className="px-2 text-[12px] font-medium text-muted-foreground">画幅比例</span>
                <div className="grid grid-cols-3 gap-1 px-1">
                  {ASPECT_OPTIONS.map((opt) => {
                    const active = aspect === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAspect(active ? undefined : opt.id)}
                        className={`rounded-md py-1 text-[12px] font-medium transition-colors ${
                          active
                            ? "border border-border/60 bg-card text-foreground shadow-xs"
                            : "bg-secondary/90 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sources */}
              <div className="flex flex-col gap-1 pt-1">
                <span className="px-2 text-[12px] font-medium text-muted-foreground">灵感来源</span>
                {gallerySources
                  .filter((s) => s.enabled)
                  .map((src) => {
                    const active = source === src.source;
                    return (
                      <button
                        key={src.source}
                        type="button"
                        onClick={() => setSource(active ? undefined : src.source)}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-[12px] transition-colors ${
                          active
                            ? "border border-border/60 bg-card font-medium text-foreground shadow-xs"
                            : "border border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground"
                        }`}
                      >
                        <span>{src.label}</span>
                        {src.live ? (
                          <span className="inline-flex items-center gap-1.5 text-foreground">
                            <span className="size-1.5 rounded-full bg-success" />
                            <span className="font-mono text-[12px] tabular-nums">
                              {src.count > 0 ? src.count : "实时"}
                            </span>
                          </span>
                        ) : (
                          <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
                            {src.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setConfigOpen(true)}
              className="flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-white/80 bg-card/85 px-3 py-1.5 text-label font-medium text-muted-foreground shadow-[0_2px_8px_rgba(20,21,24,0.03)] transition-colors hover:bg-card hover:text-foreground dark:border-border"
            >
              <SlidersHorizontal className="size-3.5" strokeWidth={1.8} />
              <span>内容与来源配置</span>
            </button>
          </aside>

          {/* Main Gallery Grid */}
          <main
            ref={galleryScrollRef}
            className="rk-scroll flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
          >
            {/* Style Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {displayStyles.map((bucket) => {
                const active = style === bucket;
                const count = styleCountMap.get(bucket);
                return (
                  <button
                    key={bucket}
                    type="button"
                    onClick={() => setStyle(active ? undefined : bucket)}
                    className={`whitespace-nowrap rounded-full px-3 py-1 text-label font-medium tabular-nums transition-colors ${
                      active
                        ? "bg-card text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.06)] ring-1 ring-border/50"
                        : "bg-card/75 text-muted-foreground hover:bg-card hover:text-foreground"
                    }`}
                  >
                    {bucket}
                    {count !== undefined ? ` ${count}` : ""}
                  </button>
                );
              })}
            </div>

            {loadingGallery && items.length === 0 ? (
              <div className="flex flex-1 items-center justify-center py-20 text-body-sm text-muted-foreground">
                <Loader2 className="mr-2 size-4 animate-spin" />
                <span>正在加载灵感画廊…</span>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-6">
                <section className="flex w-full max-w-[440px] flex-col items-start gap-5">
                  <span className="font-mono text-[12px] tracking-wide text-muted-foreground">
                    灵感画廊 · 暂无匹配
                  </span>
                  <div className="flex flex-col gap-2">
                    <h2 className="text-[22px] font-semibold leading-[28px] tracking-[-0.44px] text-foreground">
                      当前筛选下没有灵感作品
                    </h2>
                    <p className="text-[14px] leading-relaxed text-muted-foreground">
                      可以放宽分类、画幅或关键词条件，或者点击「随缘逛逛」切换随机推荐。
                    </p>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput("");
                        setCommittedQuery("");
                        setPurpose(undefined);
                        setStyle(undefined);
                        setAspect(undefined);
                        setSource(undefined);
                      }}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-[13px] font-medium text-primary-foreground shadow-[0_4px_14px_rgba(20,21,24,0.16)] transition-colors hover:bg-primary/90"
                    >
                      <span>重置筛选</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput("");
                        setCommittedQuery("");
                        setPurpose(undefined);
                        setStyle(undefined);
                        setAspect(undefined);
                        setSource(undefined);
                        setSort("random");
                        setSeed(Math.floor(Math.random() * 100000));
                      }}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border/60 bg-card/90 px-5 py-2 text-[13px] font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                    >
                      <Shuffle className="size-3.5 text-muted-foreground" strokeWidth={1.8} />
                      <span>随缘逛逛</span>
                    </button>
                  </div>
                </section>
              </div>
            ) : (
              <>
                <div className="flex items-start gap-3">
                  {columns.map((colItems, colIdx) => (
                    <MasonryColumn
                      key={colIdx}
                      items={colItems}
                      onSelect={handleSelectItem}
                      onHide={handleHideItem}
                      onRemix={handleRemixItem}
                      onCopyPrompt={handleCopyCardPrompt}
                      copiedId={copiedId}
                    />
                  ))}
                </div>

                {/* Infinite scroll sentinel & status footer */}
                <div
                  ref={loadMoreSentinelRef}
                  className="flex min-h-12 items-center justify-center py-4 text-label text-muted-foreground"
                >
                  {loadingMore ? (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="size-3.5 animate-spin" />
                      <span>正在自动加载更多灵感…</span>
                    </span>
                  ) : loadMoreError && nextCursor ? (
                    <button
                      type="button"
                      onClick={() => void fetchGallery(true, nextCursor)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card/90 px-4 py-1.5 text-label font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                    >
                      <RefreshCw className="size-3.5" strokeWidth={1.8} />
                      <span>加载失败，点击重试</span>
                    </button>
                  ) : !nextCursor ? (
                    <span>已展示全部 {items.length} 条灵感</span>
                  ) : null}
                </div>
              </>
            )}
          </main>
        </div>
      ) : activeTab === "daily" ? (
        <LoomDailyReportView
          report={dailyReport}
          issues={dailyIssues}
          activeKind={dailyKind}
          activeDate={dailyDate}
          loading={loadingDaily}
          generating={generatingDaily}
          enabledSourcesCount={dailyEnabledSourcesCount}
          onSelectIssue={(kind, date) => {
            setDailyKind(kind);
            setDailyDate(date || undefined);
          }}
          onGenerate={(kind) => void handleGenerateDaily(kind)}
          onRegenerateIssue={(kind, date) => void handleGenerateDaily(kind, date)}
          onDeleteIssue={(kind, date) => void handleDeleteDaily(kind, date)}
          onOpenConfig={() => setConfigOpen(true)}
          onChatAboutItem={onChatAboutReportItem}
          onAddNewsToCanvas={onAddNewsToCanvas}
          onSaveNewsToLibrary={onSaveNewsToLibrary}
        />
      ) : (activeTab === "assistants" || activeTab === "skills" || activeTab === "apps") &&
        marketplaceProps ? (
        <LoomMarketplaceView
          embedded
          initialTab={activeTab}
          activeBotId={marketplaceProps.activeBotId}
          bots={marketplaceProps.bots}
          onConnectedAppsChange={marketplaceProps.onConnectedAppsChange}
          onOpenCustomMcp={marketplaceProps.onOpenCustomMcp}
          onOpenSkillsOverlay={marketplaceProps.onOpenSkillsOverlay}
          onOpenBot={marketplaceProps.onOpenBot}
        />
      ) : null}

      {/* Detail Lightbox Modal */}
      <LoomInspirationDetailModal
        item={selectedItem}
        onClose={() => setSelectedIdx(null)}
        onPrev={() => {
          if (selectedIdx === null || items.length === 0) return;
          setSelectedIdx((selectedIdx - 1 + items.length) % items.length);
        }}
        onNext={() => {
          if (selectedIdx === null || items.length === 0) return;
          setSelectedIdx((selectedIdx + 1) % items.length);
        }}
        onHide={(it) => void handleHideItem(it)}
        onRemix={async (payload) => {
          await onRemix(payload);
          setSelectedIdx(null);
        }}
        onSaveToLibrary={async (payload) => {
          await onSaveToLibrary(payload);
        }}
        onAddToCanvas={async (payload) => {
          await onAddToCanvas(payload);
          setSelectedIdx(null);
        }}
      />

      {/* Config Modal */}
      <LoomInspirationConfigModal
        open={configOpen}
        mode={activeTab === "daily" ? "daily" : "gallery"}
        onClose={() => setConfigOpen(false)}
        onUpdated={() => {
          if (activeTab === "gallery") {
            void fetchGallery(false);
            void fetchFacetsAndSources();
          } else {
            void loadDailyData(dailyKind, dailyDate);
          }
        }}
      />

      {/* Toast */}
      {toast ? (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-primary px-4 py-2 text-label font-medium text-primary-foreground shadow-[0_8px_24px_rgba(20,21,24,0.2)]">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
