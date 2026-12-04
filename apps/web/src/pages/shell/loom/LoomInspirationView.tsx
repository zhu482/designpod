import { emitLoomCanvasEvent } from "@loom/canvas-workbench";
import type {
  DailyReport,
  DailyReportKind,
  DailyReportListEntry,
  PromptGalleryCollectStatus,
  PromptGalleryListItem,
  WebInspirationItem,
} from "@loom/contracts/inspiration";
import type { Bot } from "@opendesignbot/contracts";
import type { connectedAppMarks } from "@opendesignbot/core";
import { humanizeUiError, toast } from "@opendesignbot/ui-web";
import {
  LayoutGrid as Blocks,
  Bot as BotIcon,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  GripVertical,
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
import {
  loomDesignSystemsApi,
  loomInspirationApi,
  resolveInspirationImageUrl,
} from "../../../lib/loom/loom-api-client";
import { ShellTopBarSlot } from "../shell-topbar-context";
import type { DailyReportChatPayload, NewsActionItem } from "./LoomDailyReportView";
import { LoomDailyReportView } from "./LoomDailyReportView";
import type { ExploreSegmentedOption } from "./LoomExploreFilterSidebar";
import {
  ExploreChannelGroup,
  ExploreFilterGrid,
  ExploreFilterPill,
  ExploreFilterSection,
  ExploreSegmentedBar,
  LoomExploreFilterSidebar,
} from "./LoomExploreFilterSidebar";
import { LoomInspirationConfigModal } from "./LoomInspirationConfigModal";
import type { InspirationActionPayload } from "./LoomInspirationDetailModal";
import { LoomInspirationDetailModal } from "./LoomInspirationDetailModal";
import type { UseLoomSkillPayload } from "./LoomMarketplaceView";
import { LoomMarketplaceView } from "./LoomMarketplaceView";
import type { GalleryChannel } from "./LoomWebInspirationView";
import { GALLERY_CHANNEL_OPTIONS, LoomWebInspirationView } from "./LoomWebInspirationView";

export type InspirationHubTab = "gallery" | "daily" | "assistants" | "skills" | "apps";

export interface InspirationMarketplaceProps {
  activeBotId?: string;
  bots?: readonly Bot[];
  onConnectedAppsChange?: (apps: ReturnType<typeof connectedAppMarks>) => void;
  onOpenCustomMcp: (add?: boolean) => void;
  onCreateSkillWithAi?: () => void;
  onEditSkillWithAi?: (skill: { name: string; description: string }) => void;
  onCreateBot?: () => void;
  onOpenBot: (bot: Bot) => void;
  onUseSkill?: (payload: UseLoomSkillPayload) => void;
}

const VISIBLE_TABS_STORAGE_KEY = "loom:inspiration-visible-tabs";
const TAB_ORDER_STORAGE_KEY = "loom:inspiration-tab-order";

const HUB_CHANNELS: readonly {
  id: InspirationHubTab;
  label: string;
  desc: string;
  icon: typeof LayoutGrid;
}[] = [
  { id: "skills", label: "技能", desc: "可装配的创作与分析能力", icon: Wand2 },
  { id: "gallery", label: "画廊", desc: "视觉参考与风格词", icon: LayoutGrid },
  { id: "daily", label: "新闻", desc: "实时资讯流与 AI 日报总结", icon: Newspaper },
  { id: "assistants", label: "助手", desc: "开箱即用的专业角色", icon: BotIcon },
  { id: "apps", label: "应用", desc: "外部设计工具与服务连接", icon: Blocks },
];

const HUB_CHANNEL_MAP = new Map(HUB_CHANNELS.map((ch) => [ch.id, ch] as const));
export const DEFAULT_HUB_TAB_ORDER: readonly InspirationHubTab[] = HUB_CHANNELS.map((c) => c.id);

export function loadHubTabOrder(): InspirationHubTab[] {
  try {
    const raw = window.localStorage.getItem(TAB_ORDER_STORAGE_KEY);
    if (!raw) return [...DEFAULT_HUB_TAB_ORDER];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_HUB_TAB_ORDER];
    const validSet = new Set<InspirationHubTab>(DEFAULT_HUB_TAB_ORDER);
    const seen = new Set<InspirationHubTab>();
    const ordered: InspirationHubTab[] = [];
    for (const item of parsed) {
      if (typeof item === "string" && validSet.has(item as InspirationHubTab)) {
        const id = item as InspirationHubTab;
        if (!seen.has(id)) {
          seen.add(id);
          ordered.push(id);
        }
      }
    }
    for (const id of DEFAULT_HUB_TAB_ORDER) {
      if (!seen.has(id)) ordered.push(id);
    }
    return ordered;
  } catch {
    return [...DEFAULT_HUB_TAB_ORDER];
  }
}

export function reorderHubTabs(
  order: readonly InspirationHubTab[],
  fromId: InspirationHubTab,
  toId: InspirationHubTab,
): InspirationHubTab[] {
  if (fromId === toId) return [...order];
  const next = [...order];
  const fromIdx = next.indexOf(fromId);
  const toIdx = next.indexOf(toId);
  if (fromIdx === -1 || toIdx === -1) return next;
  next.splice(fromIdx, 1);
  next.splice(toIdx, 0, fromId);
  return next;
}

export function moveHubTabByDelta(
  order: readonly InspirationHubTab[],
  id: InspirationHubTab,
  delta: -1 | 1,
): InspirationHubTab[] {
  const idx = order.indexOf(id);
  if (idx === -1) return [...order];
  const target = idx + delta;
  if (target < 0 || target >= order.length) return [...order];
  const next = [...order];
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved!);
  return next;
}

function loadVisibleTabs(
  order: readonly InspirationHubTab[] = DEFAULT_HUB_TAB_ORDER,
): InspirationHubTab[] {
  try {
    const raw = window.localStorage.getItem(VISIBLE_TABS_STORAGE_KEY);
    if (!raw) return [...order];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...order];
    const valid = order.filter((id) => parsed.includes(id));
    return valid.length > 0 ? valid : [...order];
  } catch {
    return [...order];
  }
}

const DEFAULT_PURPOSES = [
  "海报·品牌",
  "电商·产品",
  "人像·时尚",
  "角色·IP",
  "场景·空间",
  "自然·静物",
  "图形·元素",
] as const;

const DEFAULT_STYLES = [
  "摄影写实",
  "3D·CG",
  "插画·绘画",
  "动漫·卡通",
  "国风·东方",
  "平面·极简",
  "复古·印刷",
  "奇幻·科幻",
] as const;

const ASPECT_OPTIONS: readonly ExploreSegmentedOption<"方图" | "竖图" | "横图">[] = [
  {
    id: "方图",
    label: "方图",
    icon: (
      <svg
        className="size-3.5 shrink-0"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
      </svg>
    ),
  },
  {
    id: "竖图",
    label: "竖图",
    icon: (
      <svg
        className="size-3.5 shrink-0"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <rect x="4" y="2" width="8" height="12" rx="2" />
      </svg>
    ),
  },
  {
    id: "横图",
    label: "横图",
    icon: (
      <svg
        className="size-3.5 shrink-0"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <rect x="2" y="4" width="12" height="8" rx="2" />
      </svg>
    ),
  },
];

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
  eager = false,
  isCopied,
  onSelect,
  onHide,
  onRemix,
  onCopyPrompt,
}: {
  item: PromptGalleryListItem;
  eager?: boolean;
  isCopied: boolean;
  onSelect: (item: PromptGalleryListItem) => void;
  onHide: (item: PromptGalleryListItem) => void;
  onRemix: (item: PromptGalleryListItem) => void;
  onCopyPrompt: (item: PromptGalleryListItem) => void;
}) {
  const [broken, setBroken] = useState(false);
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
      style={
        eager
          ? undefined
          : {
              contentVisibility: "auto",
              containIntrinsicSize: `260px ${intrinsicHeight}px`,
            }
      }
      className="group relative cursor-pointer overflow-hidden rounded-xl bg-card shadow-[0_6px_20px_rgba(20,21,24,0.05)] transition-shadow hover:shadow-[0_12px_32px_rgba(20,21,24,0.10)]"
    >
      {thumbSrc && !broken ? (
        <div
          style={cssRatio ? { aspectRatio: cssRatio } : undefined}
          className="relative w-full overflow-hidden bg-muted/45"
        >
          <img
            src={thumbSrc}
            alt={title}
            loading={eager ? "eager" : "lazy"}
            decoding={eager ? "sync" : "async"}
            fetchPriority={eager ? "high" : undefined}
            onError={() => setBroken(true)}
            className={`block w-full object-cover ${cssRatio ? "h-full" : "h-auto"}`}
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
        <X className="size-3.5" />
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
            <Sparkles className="size-3.5" />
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
              <Check className="size-3.5 text-emerald-300" />
            ) : (
              <Copy className="size-3.5" />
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
      {items.map((item, idx) => (
        <GalleryCard
          key={item.id}
          item={item}
          eager={idx < 4}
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
  active = true,
  initialTab,
  marketplaceProps,
  onRemix,
  onSaveToLibrary,
  onAddToCanvas,
  onChatAboutReportItem,
  onAddNewsToCanvas,
  onSaveNewsToLibrary,
}: {
  active?: boolean;
  initialTab?: InspirationHubTab;
  marketplaceProps?: InspirationMarketplaceProps;
  onRemix: (payload: InspirationActionPayload) => Promise<void> | void;
  onSaveToLibrary: (payload: InspirationActionPayload) => Promise<void>;
  onAddToCanvas: (payload: InspirationActionPayload) => Promise<void>;
  onChatAboutReportItem: (payload: DailyReportChatPayload) => void;
  onAddNewsToCanvas?: (items: readonly NewsActionItem[]) => Promise<void> | void;
  onSaveNewsToLibrary?: (items: readonly NewsActionItem[]) => Promise<void> | void;
}) {
  const [tabOrder, setTabOrder] = useState<InspirationHubTab[]>(() => loadHubTabOrder());
  const [visibleTabs, setVisibleTabs] = useState<InspirationHubTab[]>(() =>
    loadVisibleTabs(loadHubTabOrder()),
  );
  const [draggingTabId, setDraggingTabId] = useState<InspirationHubTab | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<InspirationHubTab | null>(null);
  const [activeTab, setActiveTab] = useState<InspirationHubTab>(() => {
    const order = loadHubTabOrder();
    const saved = loadVisibleTabs(order);
    const available = saved.filter(
      (id) => Boolean(marketplaceProps) || id === "gallery" || id === "daily",
    );
    if (initialTab) return initialTab;
    return available[0] ?? saved[0] ?? (marketplaceProps ? "skills" : "gallery");
  });
  const [channelMenuOpen, setChannelMenuOpen] = useState(false);
  const channelMenuRef = useRef<HTMLDivElement | null>(null);

  // Gallery sub-channel: 视觉图像 vs 网页
  const [galleryChannel, setGalleryChannel] = useState<GalleryChannel>("visual");
  const [webSearchInput, setWebSearchInput] = useState("");
  const [webSort, setWebSort] = useState<"latest" | "random">("latest");
  const [webSeed, setWebSeed] = useState<number>(() => Math.floor(Math.random() * 100000));
  const [webRefreshSignal, setWebRefreshSignal] = useState(0);
  const [webRefreshing, setWebRefreshing] = useState(false);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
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

  const orderedChannels = useMemo(
    () =>
      tabOrder
        .map((id) => HUB_CHANNEL_MAP.get(id))
        .filter(
          (ch): ch is (typeof HUB_CHANNELS)[number] =>
            ch !== undefined && (Boolean(marketplaceProps) || ch.id === "gallery" || ch.id === "daily"),
        ),
    [tabOrder, marketplaceProps],
  );

  const isDefaultOrder = useMemo(
    () =>
      tabOrder.length === DEFAULT_HUB_TAB_ORDER.length &&
      tabOrder.every((id, index) => id === DEFAULT_HUB_TAB_ORDER[index]),
    [tabOrder],
  );

  const persistTabOrder = useCallback((nextOrder: InspirationHubTab[]) => {
    setTabOrder(nextOrder);
    try {
      window.localStorage.setItem(TAB_ORDER_STORAGE_KEY, JSON.stringify(nextOrder));
    } catch {
      // Ignore storage write failure
    }
    setVisibleTabs((prevVisible) => {
      const nextVisible = nextOrder.filter((id) => prevVisible.includes(id));
      try {
        window.localStorage.setItem(VISIBLE_TABS_STORAGE_KEY, JSON.stringify(nextVisible));
      } catch {
        // Ignore storage write failure
      }
      return nextVisible;
    });
  }, []);

  const handleReorderTab = useCallback(
    (fromId: InspirationHubTab, toId: InspirationHubTab) => {
      if (fromId === toId) return;
      persistTabOrder(reorderHubTabs(tabOrder, fromId, toId));
    },
    [tabOrder, persistTabOrder],
  );

  const handleMoveTab = useCallback(
    (id: InspirationHubTab, delta: -1 | 1) => {
      const visibleIds = orderedChannels.map((ch) => ch.id);
      const idx = visibleIds.indexOf(id);
      const targetId = visibleIds[idx + delta];
      if (!targetId) return;
      persistTabOrder(reorderHubTabs(tabOrder, id, targetId));
    },
    [orderedChannels, tabOrder, persistTabOrder],
  );

  const toggleVisibleTab = useCallback(
    (id: InspirationHubTab) => {
      setVisibleTabs((prev) => {
        const exists = prev.includes(id);
        if (exists && prev.length <= 1) return prev;
        const next = exists
          ? prev.filter((item) => item !== id)
          : tabOrder.filter((tabId) => tabId === id || prev.includes(tabId));
        try {
          window.localStorage.setItem(VISIBLE_TABS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage write failure
        }
        setActiveTab((current) => (next.includes(current) ? current : (next[0] ?? "skills")));
        return next;
      });
    },
    [tabOrder],
  );

  const resetChannelPrefs = useCallback(() => {
    const nextOrder = [...DEFAULT_HUB_TAB_ORDER];
    setTabOrder(nextOrder);
    setVisibleTabs(nextOrder);
    try {
      window.localStorage.setItem(TAB_ORDER_STORAGE_KEY, JSON.stringify(nextOrder));
      window.localStorage.setItem(VISIBLE_TABS_STORAGE_KEY, JSON.stringify(nextOrder));
    } catch {
      // Ignore storage write failure
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    if (/失败|错误|异常|未能|超时|无法/.test(msg)) {
      toast.error(humanizeUiError(msg));
    } else {
      toast.success(msg);
    }
  }, []);

  // --- Gallery state ---
  const [searchInput, setSearchInput] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  const [purpose, setPurpose] = useState<string | undefined>(undefined);
  const [style, setStyle] = useState<string | undefined>(undefined);
  const [aspect, setAspect] = useState<string | undefined>(undefined);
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
  const queryCacheRef = useRef(
    new Map<string, { items: PromptGalleryListItem[]; nextCursor: string | null }>(),
  );
  itemsRef.current = items;
  nextCursorRef.current = nextCursor;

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
    async (append = false, cursorOverride?: string | null, bypassCache = false) => {
      const cacheKey = JSON.stringify({
        q: committedQuery || "",
        p: purpose || "",
        st: style || "",
        a: aspect || "",
        so: sort,
        sd: sort === "random" ? seed : 0,
      });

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
        setLoadingMore(false);
        setLoadMoreError(false);

        if (!bypassCache) {
          const hit = queryCacheRef.current.get(cacheKey);
          if (hit) {
            setItems(hit.items);
            setNextCursor(hit.nextCursor);
            setLoadingGallery(false);
            galleryScrollRef.current?.scrollTo({ top: 0 });
            return;
          }
        }
        setLoadingGallery(true);
      }
      const seq = requestSeqRef.current;
      try {
        const res = await loomInspirationApi.searchGallery({
          q: committedQuery || undefined,
          purpose,
          style,
          aspect,
          sort,
          seed: sort === "random" ? seed : undefined,
          cursor: append ? (cursorOverride ?? nextCursorRef.current ?? undefined) : undefined,
          limit: GALLERY_PAGE_SIZE,
        });
        if (seq !== requestSeqRef.current) return;
        if (!append) {
          const nextList = [...res.items];
          queryCacheRef.current.set(cacheKey, { items: nextList, nextCursor: res.nextCursor });
          if (queryCacheRef.current.size > 48) {
            const oldest = queryCacheRef.current.keys().next().value as string | undefined;
            if (oldest !== undefined) queryCacheRef.current.delete(oldest);
          }
          setItems(nextList);
          setNextCursor(res.nextCursor);
          galleryScrollRef.current?.scrollTo({ top: 0 });
        } else {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const fresh = res.items.filter((x) => !seen.has(x.id));
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
          setNextCursor(res.nextCursor);
        }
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
    [aspect, committedQuery, purpose, seed, showToast, sort, style],
  );

  useEffect(() => {
    void fetchGallery(false);
  }, [fetchGallery]);

  useEffect(() => {
    loomInspirationApi
      .getCollectStatus()
      .then((res) => setCollectStatus(res))
      .catch(() => undefined);
  }, []);

  // Responsive masonry column count synced to container width
  useEffect(() => {
    if (!active || activeTab !== "gallery" || galleryChannel !== "visual") return;
    const container = galleryScrollRef.current;
    if (!container) return;
    const computeCols = (width: number) => {
      if (width >= 1520) return 5;
      if (width >= 1020) return 4;
      if (width >= 660) return 3;
      return 2;
    };
    if (container.clientWidth > 0) {
      setColumnCount(computeCols(container.clientWidth));
    }
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? container.clientWidth;
      if (w <= 0) return;
      const next = computeCols(w);
      setColumnCount((prev) => (prev === next ? prev : next));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [active, activeTab, galleryChannel]);

  // Automatic infinite scroll via IntersectionObserver (preloads 1200px before bottom)
  useEffect(() => {
    if (
      !active ||
      activeTab !== "gallery" ||
      galleryChannel !== "visual" ||
      !nextCursor ||
      loadingGallery ||
      loadMoreError
    )
      return;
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
  }, [
    active,
    activeTab,
    galleryChannel,
    fetchGallery,
    items.length,
    loadMoreError,
    loadingGallery,
    nextCursor,
  ]);

  useEffect(() => {
    if (!active || collectStatus?.state !== "running") return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      loomInspirationApi
        .getCollectStatus()
        .then((next) => {
          setCollectStatus(next);
          if (next.state !== "running") {
            queryCacheRef.current.clear();
            void fetchGallery(false, undefined, true);
          }
        })
        .catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [active, collectStatus?.state, fetchGallery]);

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
    if (!active || activeTab !== "daily") return;
    void loadDailyData(dailyKind, dailyDate);
  }, [active, activeTab, dailyDate, dailyKind, loadDailyData]);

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
        queryCacheRef.current.clear();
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
            {orderedChannels
              .filter((ch) => visibleTabs.includes(ch.id) || activeTab === ch.id)
              .map((ch) => {
                const selected = activeTab === ch.id;
                const isDragOver = dragOverTabId === ch.id && draggingTabId !== ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    role="tab"
                    draggable
                    aria-selected={selected}
                    data-testid={`inspiration-tab-${ch.id}`}
                    onClick={() => setActiveTab(ch.id)}
                    onDragStart={(e) => {
                      setDraggingTabId(ch.id);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", ch.id);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverTabId !== ch.id) setDragOverTabId(ch.id);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const from =
                        draggingTabId ??
                        (e.dataTransfer.getData("text/plain") as InspirationHubTab);
                      if (from && HUB_CHANNEL_MAP.has(from)) {
                        handleReorderTab(from, ch.id);
                      }
                      setDraggingTabId(null);
                      setDragOverTabId(null);
                    }}
                    onDragEnd={() => {
                      setDraggingTabId(null);
                      setDragOverTabId(null);
                    }}
                    className={`inline-flex h-7 items-center whitespace-nowrap rounded-full px-3 text-[12px] font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      selected
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    } ${isDragOver ? "ring-1 ring-primary/60" : ""} ${
                      draggingTabId === ch.id ? "opacity-55" : ""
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
              title="自定义显示与排序"
              aria-label="自定义显示与排序"
              aria-expanded={channelMenuOpen}
              data-testid="inspiration-channel-customize"
              className={`inline-flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
                channelMenuOpen
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <SlidersHorizontal className="size-3.5" />
            </button>

            {channelMenuOpen ? (
              <div
                data-testid="inspiration-channel-menu"
                className="absolute start-0 top-9 z-50 w-72 rounded-2xl border border-border/70 bg-card/98 p-2.5 shadow-[0_14px_36px_rgba(20,21,24,0.12)] backdrop-blur-xl"
              >
                <div className="mb-1 flex items-center justify-between px-1.5 py-0.5">
                  <span className="text-label font-semibold text-foreground">频道显示与排序</span>
                  {visibleTabs.length < DEFAULT_HUB_TAB_ORDER.length || !isDefaultOrder ? (
                    <button
                      type="button"
                      onClick={resetChannelPrefs}
                      className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      恢复默认
                    </button>
                  ) : null}
                </div>
                <p className="mb-2 px-1.5 text-[11px] text-muted-foreground">
                  拖拽左侧手柄或点击箭头调整顺序，自动记住
                </p>
                <div className="flex flex-col gap-0.5">
                  {orderedChannels.map((ch, idx) => {
                    const Icon = ch.icon;
                    const checked = visibleTabs.includes(ch.id);
                    const locked = checked && visibleTabs.length <= 1;
                    const isFirst = idx === 0;
                    const isLast = idx === orderedChannels.length - 1;
                    const isDragOver = dragOverTabId === ch.id && draggingTabId !== ch.id;
                    return (
                      <div
                        key={ch.id}
                        draggable
                        data-testid={`channel-row-${ch.id}`}
                        onDragStart={(e) => {
                          setDraggingTabId(ch.id);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", ch.id);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                          if (dragOverTabId !== ch.id) setDragOverTabId(ch.id);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const from =
                            draggingTabId ??
                            (e.dataTransfer.getData("text/plain") as InspirationHubTab);
                          if (from && HUB_CHANNEL_MAP.has(from)) {
                            handleReorderTab(from, ch.id);
                          }
                          setDraggingTabId(null);
                          setDragOverTabId(null);
                        }}
                        onDragEnd={() => {
                          setDraggingTabId(null);
                          setDragOverTabId(null);
                        }}
                        className={`flex w-full items-center gap-1.5 rounded-xl border px-1.5 py-1.5 transition-colors ${
                          isDragOver
                            ? "border-primary/60 bg-secondary/80"
                            : "border-transparent hover:bg-secondary/60"
                        } ${draggingTabId === ch.id ? "opacity-50" : ""}`}
                      >
                        <span
                          aria-hidden="true"
                          className="inline-flex cursor-grab items-center justify-center text-muted-foreground/60 active:cursor-grabbing"
                        >
                          <GripVertical className="size-3.5" />
                        </span>
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => toggleVisibleTab(ch.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-start disabled:opacity-50"
                        >
                          <Icon
                            className="size-3.5 shrink-0 text-muted-foreground"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block text-body-sm font-medium text-foreground">
                              {ch.label}
                            </span>
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {ch.desc}
                            </span>
                          </span>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            disabled={isFirst}
                            aria-label={`上移 ${ch.label}`}
                            onClick={() => handleMoveTab(ch.id, -1)}
                            className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:opacity-25"
                          >
                            <ChevronUp className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isLast}
                            aria-label={`下移 ${ch.label}`}
                            onClick={() => handleMoveTab(ch.id, 1)}
                            className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:opacity-25"
                          >
                            <ChevronDown className="size-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={locked}
                          aria-label={checked ? `隐藏 ${ch.label}` : `显示 ${ch.label}`}
                          aria-pressed={checked}
                          onClick={() => toggleVisibleTab(ch.id)}
                          className={`ms-0.5 flex size-4 shrink-0 items-center justify-center rounded-md border transition-colors disabled:opacity-50 ${
                            checked
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background"
                          }`}
                        >
                          {checked ? <Check className="size-3" /> : null}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Right Controls */}
        {activeTab === "gallery" && galleryChannel === "visual" ? (
          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                setCommittedQuery(searchInput.trim());
              }}
              className="flex h-8 w-52 items-center gap-1.5 rounded-full bg-secondary/90 px-3 transition-colors focus-within:bg-card focus-within:ring-1 focus-within:ring-border"
            >
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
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
              <Clock className="size-3.5" />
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
              <Shuffle className="size-3.5" />
              <span>随缘</span>
            </button>
            <button
              type="button"
              onClick={() => void handleToggleCollect()}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-[12px] font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
            >
              {collectStatus?.state === "running" ? (
                <>
                  <Pause className="size-3.5" />
                  <span>采集中…</span>
                </>
              ) : (
                <>
                  <RefreshCw className="size-3.5" />
                  <span>采集</span>
                </>
              )}
            </button>
          </div>
        ) : activeTab === "gallery" && (galleryChannel === "web" || galleryChannel === "brand") ? (
          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <div className="flex h-8 w-56 items-center gap-1.5 rounded-full bg-secondary/90 px-3 transition-colors focus-within:bg-card focus-within:ring-1 focus-within:ring-border">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                type="search"
                value={webSearchInput}
                onChange={(e) => setWebSearchInput(e.target.value)}
                aria-label={
                  galleryChannel === "brand"
                    ? "搜索品牌、新品发布、海报、OG 卡片"
                    : "搜索网页、Hero、404、定价页、风格"
                }
                placeholder={
                  galleryChannel === "brand"
                    ? "搜索品牌、新品发布、OG 卡…"
                    : "搜索网页、Hero、404、定价页…"
                }
                className="w-full border-0 bg-transparent p-0 text-[12px] text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setWebSort("latest")}
              className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium transition-colors duration-120 ${
                webSort === "latest"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Clock className="size-3.5" />
              <span>推荐</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setWebSort("random");
                setWebSeed(Math.floor(Math.random() * 100000));
              }}
              className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium transition-colors duration-120 ${
                webSort === "random"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Shuffle className="size-3.5" />
              <span>随缘</span>
            </button>
            <button
              type="button"
              disabled={webRefreshing}
              onClick={() => setWebRefreshSignal((n) => n + 1)}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-[12px] font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-60"
            >
              {webRefreshing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              <span>{webRefreshing ? "同步中…" : "同步"}</span>
            </button>
          </div>
        ) : (
          <div />
        )}
      </ShellTopBarSlot>

      {/* Main Content */}
      {activeTab === "gallery" && (galleryChannel === "web" || galleryChannel === "brand") ? (
        <LoomWebInspirationView
          key={galleryChannel}
          mode={galleryChannel}
          searchQuery={webSearchInput}
          sort={webSort}
          seed={webSeed}
          refreshSignal={webRefreshSignal}
          onSwitchChannel={setGalleryChannel}
          onRefreshingChange={setWebRefreshing}
          onExtractDesignSystem={async (webItem: WebInspirationItem) => {
            const hasLiveUrl = Boolean(webItem.liveUrl && /^https?:\/\//i.test(webItem.liveUrl));
            const useLiveUrlMode = webItem.carrier === "live-page" && hasLiveUrl;
            const rawImageUrl =
              webItem.thumbnailUrl && /^https?:\/\//i.test(webItem.thumbnailUrl)
                ? webItem.thumbnailUrl
                : undefined;
            const channelTag = galleryChannel === "brand" ? "品牌宣发" : "网页灵感";
            const tags = [channelTag, webItem.category, ...webItem.styles].filter(Boolean);
            const toastId = toast.loading(`正在提取「${webItem.title}」设计规范…`);
            try {
              const res = await loomDesignSystemsApi.extract({
                mode: useLiveUrlMode ? "url" : "image",
                ...(useLiveUrlMode ? { url: webItem.liveUrl } : {}),
                ...(rawImageUrl ? { imageUrl: rawImageUrl } : {}),
                name: webItem.title,
                captureMode: "quick",
                tags,
              });
              emitLoomCanvasEvent("loom:design-systems-updated", { assetId: res.asset.id });
              toast.success(`已提取「${res.asset.name}」设计规范（DESIGN.md），已存入设计规范库`, {
                id: toastId,
              });
            } catch (err) {
              toast.error(humanizeUiError(err, "提取设计规范失败"), { id: toastId });
            }
          }}
          onAddToCanvas={(webItem: WebInspirationItem) => {
            const hasLiveUrl = Boolean(webItem.liveUrl && /^https?:\/\//i.test(webItem.liveUrl));
            const isLiveBrowserCard = webItem.carrier === "live-page" && hasLiveUrl;
            void onAddToCanvas({
              id: webItem.id,
              title: webItem.title,
              description: webItem.description,
              prompt: [webItem.category, ...webItem.styles].filter(Boolean).join(" · "),
              source: webItem.sourceId,
              sourceLabel: webItem.sourceName,
              style: webItem.styles[0],
              purpose: webItem.category,
              tags: webItem.tags,
              imageUrl: webItem.thumbnailUrl,
              originalUrl: webItem.thumbnailUrl,
              thumbnailRawUrl: webItem.thumbnailUrl,
              cardKind: isLiveBrowserCard ? "browser" : "image",
              ...(isLiveBrowserCard ? { browserUrl: webItem.liveUrl } : {}),
            });
          }}
        />
      ) : activeTab === "gallery" ? (
        <div className="flex min-h-0 flex-1">
          {/* Unified Filter Sidebar (w-64, studio hierarchy & borderless mist pills) */}
          <LoomExploreFilterSidebar ariaLabel="灵感发现筛选栏">
            {/* 1. Scalable Content-Type Navigation */}
            <ExploreChannelGroup
              title="内容类型"
              ariaLabel="内容类型"
              options={GALLERY_CHANNEL_OPTIONS}
              activeId={galleryChannel}
              onSelect={setGalleryChannel}
            />

            {/* 2. 场景题材 (Equal-Width 2-Column Borderless Mist Pills) */}
            <ExploreFilterSection
              title="场景题材"
              actionLabel={purpose || style || aspect ? "重置" : undefined}
              onAction={() => {
                setPurpose(undefined);
                setStyle(undefined);
                setAspect(undefined);
              }}
            >
              <ExploreFilterGrid>
                <ExploreFilterPill
                  active={purpose === undefined}
                  onClick={() => setPurpose(undefined)}
                >
                  <span className="truncate">全部灵感</span>
                </ExploreFilterPill>
                {DEFAULT_PURPOSES.map((bucket) => {
                  const active = purpose === bucket;
                  return (
                    <ExploreFilterPill
                      key={bucket}
                      title={bucket}
                      active={active}
                      onClick={() => setPurpose(active ? undefined : bucket)}
                    >
                      <span className="truncate">{bucket}</span>
                    </ExploreFilterPill>
                  );
                })}
              </ExploreFilterGrid>
            </ExploreFilterSection>

            {/* 3. 视觉风格 (Equal-Width 2-Column Borderless Mist Pills) */}
            <ExploreFilterSection title="视觉风格">
              <ExploreFilterGrid>
                {DEFAULT_STYLES.map((bucket) => {
                  const active = style === bucket;
                  return (
                    <ExploreFilterPill
                      key={bucket}
                      title={bucket}
                      active={active}
                      onClick={() => setStyle(active ? undefined : bucket)}
                    >
                      <span className="truncate">{bucket}</span>
                    </ExploreFilterPill>
                  );
                })}
              </ExploreFilterGrid>
            </ExploreFilterSection>

            {/* 4. 画幅比例 (Unified Segmented Geometric Bar) */}
            <ExploreFilterSection title="画幅比例">
              <ExploreSegmentedBar
                ariaLabel="画幅比例"
                options={ASPECT_OPTIONS}
                activeId={aspect as "方图" | "竖图" | "横图" | undefined}
                onSelect={(id) => setAspect(aspect === id ? undefined : id)}
              />
            </ExploreFilterSection>
          </LoomExploreFilterSidebar>

          {/* Main Gallery Grid — 100% pure full-bleed waterfall with zero top filter clutter */}
          <main
            ref={galleryScrollRef}
            className="rk-scroll flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
          >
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
                        setSort("random");
                        setSeed(Math.floor(Math.random() * 100000));
                      }}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border/60 bg-card/90 px-5 py-2 text-[13px] font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                    >
                      <Shuffle className="size-3.5 text-muted-foreground" />
                      <span>随缘逛逛</span>
                    </button>
                  </div>
                </section>
              </div>
            ) : (
              <>
                <div
                  className={`flex items-start gap-3 transition-opacity duration-150 ${
                    loadingGallery ? "opacity-75" : "opacity-100"
                  }`}
                >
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
                      <RefreshCw className="size-3.5" />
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
          onCreateSkillWithAi={marketplaceProps.onCreateSkillWithAi}
          onEditSkillWithAi={marketplaceProps.onEditSkillWithAi}
          onCreateBot={marketplaceProps.onCreateBot}
          onOpenBot={marketplaceProps.onOpenBot}
          onUseSkill={marketplaceProps.onUseSkill}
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

      {/* Daily Report Config Modal */}
      <LoomInspirationConfigModal
        open={configOpen && activeTab === "daily"}
        onClose={() => setConfigOpen(false)}
        onUpdated={() => {
          void loadDailyData(dailyKind, dailyDate);
        }}
      />
    </div>
  );
}
