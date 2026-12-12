import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { emitLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type {
  DailyReport,
  DailyReportKind,
  DailyReportListEntry,
  PromptGalleryCollectStatus,
  PromptGalleryListItem,
  WebInspirationItem,
} from "@designpod/canvas-contracts/inspiration";
import type { Bot } from "@designpod/contracts";
import type { connectedAppMarks } from "@designpod/core";
import { humanizeUiError, ListSearchInput, toast } from "@designpod/ui-web";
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
  LoaderCircle,
  Newspaper,
  Pause,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../../../components/ConfirmDialog";
import type { DesignSystemFilterState } from "../../../components/design-system/design-system-filters";
import {
  computeDesignSystemFilterCounts,
  countActiveDesignSystemFilters,
  DESIGN_SYSTEM_DOMAIN_OPTIONS,
  DESIGN_SYSTEM_FONT_OPTIONS,
  DESIGN_SYSTEM_HUE_OPTIONS,
  DESIGN_SYSTEM_LAYOUT_OPTIONS,
  DESIGN_SYSTEM_STYLE_OPTIONS,
  DESIGN_SYSTEM_TONE_OPTIONS,
  EMPTY_DESIGN_SYSTEM_FILTERS,
  hasActiveDesignSystemFilters,
} from "../../../components/design-system/design-system-filters";
import {
  loomDesignSystemsApi,
  loomInspirationApi,
  resolveInspirationImageUrl,
} from "../../../lib/loom/loom-api-client";
import { LoomDesignAssetsView } from "../../space/LoomDesignAssetsView";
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
  resolveExploreLabel,
} from "./LoomExploreFilterSidebar";
import { LoomInspirationConfigModal } from "./LoomInspirationConfigModal";
import type { InspirationActionPayload } from "./LoomInspirationDetailModal";
import { LoomInspirationDetailModal } from "./LoomInspirationDetailModal";
import type { UseLoomSkillPayload } from "./LoomMarketplaceView";
import { LoomMarketplaceView } from "./LoomMarketplaceView";
import type { GalleryChannel, PresentationSubScope } from "./LoomWebInspirationView";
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
const TAB_ORDER_STORAGE_KEY = "loom:inspiration-tab-order:v2";

const HUB_CHANNELS: readonly {
  id: InspirationHubTab;
  label: MessageDescriptor;
  desc: MessageDescriptor;
  icon: typeof LayoutGrid;
}[] = [
  {
    id: "gallery",
    label: msg`Gallery`,
    desc: msg`Visual references & style prompts`,
    icon: LayoutGrid,
  },
  {
    id: "daily",
    label: msg`News`,
    desc: msg`Live news stream & AI daily briefing`,
    icon: Newspaper,
  },
  {
    id: "skills",
    label: msg`Skills`,
    desc: msg`Installable creation & analysis abilities`,
    icon: Wand2,
  },
  {
    id: "assistants",
    label: msg`Assistants`,
    desc: msg`Ready-to-use domain specialists`,
    icon: BotIcon,
  },
  {
    id: "apps",
    label: msg`Apps`,
    desc: msg`External design tools & connections`,
    icon: Blocks,
  },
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

const PURPOSE_BUCKET_LABELS: Record<string, MessageDescriptor> = {
  海报·品牌: msg`Poster · Brand`,
  电商·产品: msg`E-commerce · Product`,
  人像·时尚: msg`Portrait · Fashion`,
  角色·IP: msg`Character · IP`,
  场景·空间: msg`Scene · Space`,
  自然·静物: msg`Nature · Still Life`,
  图形·元素: msg`Graphics · Elements`,
  图标·UI: msg`Icons · UI`,
  其他: msg`Other`,
};

const STYLE_BUCKET_LABELS: Record<string, MessageDescriptor> = {
  摄影写实: msg`Photorealistic`,
  "3D·CG": msg`3D · CG`,
  插画·绘画: msg`Illustration`,
  动漫·卡通: msg`Anime · Cartoon`,
  国风·东方: msg`Eastern · Ink`,
  平面·极简: msg`Flat · Minimal`,
  复古·印刷: msg`Vintage · Print`,
  奇幻·科幻: msg`Fantasy · Sci-Fi`,
  其他: msg`Other`,
};

const DEFAULT_PURPOSES: readonly { value: string; label: MessageDescriptor }[] = [
  { value: "海报·品牌", label: PURPOSE_BUCKET_LABELS["海报·品牌"]! },
  { value: "电商·产品", label: PURPOSE_BUCKET_LABELS["电商·产品"]! },
  { value: "人像·时尚", label: PURPOSE_BUCKET_LABELS["人像·时尚"]! },
  { value: "角色·IP", label: PURPOSE_BUCKET_LABELS["角色·IP"]! },
  { value: "场景·空间", label: PURPOSE_BUCKET_LABELS["场景·空间"]! },
  { value: "自然·静物", label: PURPOSE_BUCKET_LABELS["自然·静物"]! },
  { value: "图形·元素", label: PURPOSE_BUCKET_LABELS["图形·元素"]! },
];

const DEFAULT_STYLES: readonly { value: string; label: MessageDescriptor }[] = [
  { value: "摄影写实", label: STYLE_BUCKET_LABELS["摄影写实"]! },
  { value: "3D·CG", label: STYLE_BUCKET_LABELS["3D·CG"]! },
  { value: "插画·绘画", label: STYLE_BUCKET_LABELS["插画·绘画"]! },
  { value: "动漫·卡通", label: STYLE_BUCKET_LABELS["动漫·卡通"]! },
  { value: "国风·东方", label: STYLE_BUCKET_LABELS["国风·东方"]! },
  { value: "平面·极简", label: STYLE_BUCKET_LABELS["平面·极简"]! },
  { value: "复古·印刷", label: STYLE_BUCKET_LABELS["复古·印刷"]! },
  { value: "奇幻·科幻", label: STYLE_BUCKET_LABELS["奇幻·科幻"]! },
];

const ASPECT_OPTIONS: readonly ExploreSegmentedOption<"方图" | "竖图" | "横图">[] = [
  {
    id: "方图",
    label: msg`Square`,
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
    label: msg`Portrait`,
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
    label: msg`Landscape`,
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

const SOURCE_LABELS: Record<string, MessageDescriptor> = {
  "odb-curated": msg`Curated`,
  cosmos: msg`Cosmos`,
  savee: msg`Savee`,
  arena: msg`Are.na`,
  same_energy: msg`Same Energy`,
  designspiration: msg`Designspiration`,
  huaban: msg`Huaban`,
  pinterest: msg`Pinterest`,
  "sref-archive": msg`Sref Archive`,
  designhint: msg`DesignHint`,
  kajimelo: msg`Kajimelo`,
  promptsgalleryai: msg`PromptsGallery`,
  "east-asian-graphics-archive": msg`East Asian Graphics Archive`,
  jimeng: msg`Jimeng`,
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
  const { t, i18n } = useLingui();
  const [broken, setBroken] = useState(false);
  const thumbSrc = useMemo(
    () => resolveInspirationImageUrl(item.thumbnailUrl),
    [item.thumbnailUrl],
  );
  const { cssRatio, heightWeight } = useMemo(() => parseAspectMeta(item.aspect), [item.aspect]);
  const title = item.title || item.prompt || t`Inspiration Work`;
  const sourceDescriptor = SOURCE_LABELS[item.source];
  const styleDescriptor = item.style ? STYLE_BUCKET_LABELS[item.style] : undefined;
  const purposeDescriptor = item.purpose ? PURPOSE_BUCKET_LABELS[item.purpose] : undefined;
  const localizedStyle = styleDescriptor ? i18n._(styleDescriptor) : item.style;
  const localizedPurpose = purposeDescriptor ? i18n._(purposeDescriptor) : item.purpose;
  const fallbackBadge =
    localizedStyle ||
    localizedPurpose ||
    (sourceDescriptor ? i18n._(sourceDescriptor) : t`Inspiration`);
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
        <div className="flex h-48 w-full flex-col justify-between bg-gradient-to-br from-muted via-card to-[#F0B699]/20 p-4 dark:from-[#26282E] dark:via-card dark:to-[#2E2623]">
          <span className="w-fit rounded-full bg-card/85 px-2.5 py-0.5 text-caption font-medium text-muted-foreground">
            {fallbackBadge}
          </span>
          <p className="line-clamp-3 text-body-sm font-medium leading-relaxed text-foreground/85">
            {title}
          </p>
        </div>
      )}

      <button
        type="button"
        aria-label={t`Hide`}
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
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-card px-3 py-1 text-label font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.16)] transition-colors hover:bg-card/90"
          >
            <Sparkles className="size-3.5" />
            <span>{t`Remix Style`}</span>
          </button>
          <button
            type="button"
            aria-label={t`Copy prompt`}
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

let cachedVisualGalleryEnabled: boolean | null = null;

export function LoomInspirationView({
  active = true,
  initialTab,
  initialGalleryChannel,
  marketplaceProps,
  onRemix,
  onSaveToLibrary,
  onAddToCanvas,
  onChatAboutReportItem,
  onAddNewsToCanvas,
  onSaveNewsToLibrary,
  onUseDesignSystem,
}: {
  active?: boolean;
  initialTab?: InspirationHubTab;
  initialGalleryChannel?: GalleryChannel;
  marketplaceProps?: InspirationMarketplaceProps;
  onRemix: (payload: InspirationActionPayload) => Promise<void> | void;
  onSaveToLibrary: (payload: InspirationActionPayload) => Promise<void>;
  onAddToCanvas: (payload: InspirationActionPayload) => Promise<void>;
  onChatAboutReportItem: (payload: DailyReportChatPayload) => void;
  onAddNewsToCanvas?: (items: readonly NewsActionItem[]) => Promise<void> | void;
  onSaveNewsToLibrary?: (items: readonly NewsActionItem[]) => Promise<void> | void;
  onUseDesignSystem?: (asset: {
    readonly id: string;
    readonly name: string;
    readonly description: string;
  }) => void;
}) {
  const { t, i18n } = useLingui();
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
    return available[0] ?? saved[0] ?? "gallery";
  });
  const [channelMenuOpen, setChannelMenuOpen] = useState(false);
  const channelMenuRef = useRef<HTMLDivElement | null>(null);

  // Gallery sub-channel: 视觉图像 (opt-in via DESIGNPOD_VISUAL_GALLERY_ENABLED) vs 网页灵感 vs 品牌宣发 vs 设计规范
  const [visualGalleryEnabled, setVisualGalleryEnabled] = useState<boolean>(
    () => cachedVisualGalleryEnabled === true,
  );
  const userPickedChannelRef = useRef(Boolean(initialGalleryChannel));
  const [galleryChannel, setGalleryChannel] = useState<GalleryChannel>(() => {
    if (
      initialGalleryChannel &&
      (initialGalleryChannel !== "visual" || cachedVisualGalleryEnabled === true)
    ) {
      return initialGalleryChannel === "dataviz" ? "slides" : initialGalleryChannel;
    }
    return cachedVisualGalleryEnabled === true ? "visual" : "design-system";
  });
  const [webInitialPlatform, setWebInitialPlatform] = useState<"web" | "mobile">("web");
  const [webInitialScope, setWebInitialScope] = useState<"all" | "section" | "b-end">("all");
  const [slidesInitialScope, setSlidesInitialScope] = useState<PresentationSubScope>(() =>
    initialGalleryChannel === "dataviz" ? "dataviz" : "slides",
  );
  const handleSelectGalleryChannel = useCallback(
    (next: GalleryChannel) => {
      if (next === "visual" && !visualGalleryEnabled) return;
      userPickedChannelRef.current = true;
      if (next === "dataviz") {
        setSlidesInitialScope("dataviz");
        setGalleryChannel("slides");
        return;
      }
      if (next === "slides") {
        setSlidesInitialScope("slides");
      }
      // Unified UI Inspiration channel: selecting "web" lands on Full Site & Design Systems first.
      setGalleryChannel(next === "web" ? "design-system" : next);
    },
    [visualGalleryEnabled],
  );
  const visibleGalleryChannels = useMemo(
    () =>
      visualGalleryEnabled
        ? GALLERY_CHANNEL_OPTIONS
        : GALLERY_CHANNEL_OPTIONS.filter((ch) => ch.id !== "visual"),
    [visualGalleryEnabled],
  );
  const [webSearchInput, setWebSearchInput] = useState("");
  const [webSort, setWebSort] = useState<"latest" | "random">("latest");
  const [webSeed, setWebSeed] = useState<number>(() => Math.floor(Math.random() * 100000));
  const [webRefreshSignal, setWebRefreshSignal] = useState(0);
  const [webRefreshing, setWebRefreshing] = useState(false);

  // Design System Market filters (灵感 → 画廊 → 设计规范)
  const [dsSearchInput, setDsSearchInput] = useState("");
  const [dsFilters, setDsFilters] = useState<DesignSystemFilterState>(EMPTY_DESIGN_SYSTEM_FILTERS);
  const [dsMarketAssets, setDsMarketAssets] = useState<readonly DesignSystemAssetSummary[]>([]);
  const [dsCreateModalSignal, setDsCreateModalSignal] = useState(0);

  const dsActiveCount = useMemo(() => countActiveDesignSystemFilters(dsFilters), [dsFilters]);
  const dsHasAnyFilter = useMemo(
    () => hasActiveDesignSystemFilters(dsFilters, dsSearchInput),
    [dsFilters, dsSearchInput],
  );
  const dsFilterCounts = useMemo(
    () => computeDesignSystemFilterCounts(dsMarketAssets, dsFilters, dsSearchInput),
    [dsMarketAssets, dsFilters, dsSearchInput],
  );
  const resetDsFilters = useCallback(() => {
    setDsFilters(EMPTY_DESIGN_SYSTEM_FILTERS);
    setDsSearchInput("");
  }, []);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!initialGalleryChannel) return;
    if (initialGalleryChannel === "visual" && !visualGalleryEnabled) return;
    userPickedChannelRef.current = true;
    if (initialGalleryChannel === "dataviz") {
      setSlidesInitialScope("dataviz");
      setGalleryChannel("slides");
      return;
    }
    setGalleryChannel(initialGalleryChannel);
  }, [initialGalleryChannel, visualGalleryEnabled]);

  useEffect(() => {
    let cancelled = false;
    loomInspirationApi
      .getCapabilities()
      .then((caps) => {
        if (cancelled) return;
        const enabled = Boolean(caps?.visualGalleryEnabled);
        cachedVisualGalleryEnabled = enabled;
        setVisualGalleryEnabled(enabled);
        if (enabled && !userPickedChannelRef.current) {
          setGalleryChannel("visual");
        } else if (!enabled) {
          setGalleryChannel((curr) => (curr === "visual" ? "design-system" : curr));
        }
      })
      .catch(() => {
        if (cancelled) return;
        cachedVisualGalleryEnabled = false;
        setVisualGalleryEnabled(false);
        setGalleryChannel((curr) => (curr === "visual" ? "design-system" : curr));
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
            ch !== undefined &&
            (Boolean(marketplaceProps) || ch.id === "gallery" || ch.id === "daily"),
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

  const showToast = useCallback((msgText: string) => {
    if (/fail|error|unable|timeout|失败|错误|异常|未能|超时|无法/i.test(msgText)) {
      toast.error(humanizeUiError(msgText));
    } else {
      toast.success(msgText);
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
          startTransition(() => {
            setItems((prev) => {
              const seen = new Set(prev.map((x) => x.id));
              const fresh = res.items.filter((x) => !seen.has(x.id));
              return fresh.length > 0 ? [...prev, ...fresh] : prev;
            });
            setNextCursor(res.nextCursor);
          });
        }
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        if (append) setLoadMoreError(true);
        showToast(err instanceof Error ? err.message : coreT`Failed to load inspiration gallery`);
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
    if (!visualGalleryEnabled) return;
    void fetchGallery(false);
  }, [fetchGallery, visualGalleryEnabled]);

  useEffect(() => {
    if (!visualGalleryEnabled) return;
    loomInspirationApi
      .getCollectStatus()
      .then((res) => setCollectStatus(res))
      .catch(() => undefined);
  }, [visualGalleryEnabled]);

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
        rootMargin: "0px 0px 2000px 0px",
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
        showToast(err instanceof Error ? err.message : coreT`Failed to load daily report`);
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
          showToast(kind === "ai" ? t`AI daily report updated` : t`Design daily report updated`);
        } else {
          showToast(status.error || t`Daily report generation failed`);
        }
      };
      window.setTimeout(() => void poll(), 1200);
    } catch (err) {
      setGeneratingDaily(false);
      showToast(err instanceof Error ? err.message : t`Failed to trigger daily report generation`);
    }
  };

  const { confirm, dialog: confirmDialog } = useConfirm();

  const handleDeleteDaily = async (kind: DailyReportKind, date: string) => {
    const ok = await confirm({
      title: t`Delete daily report for ${date}?`,
      description: t`This will remove all versions and cached thumbnails for this issue. This cannot be undone.`,
      confirmLabel: t`Confirm Delete`,
    });
    if (!ok) return;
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
      showToast(t`Daily report deleted`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t`Failed to delete daily report`);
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
    (item: PromptGalleryListItem): InspirationActionPayload => {
      const sourceDescriptor = SOURCE_LABELS[item.source];
      return {
        id: item.id,
        title: item.title || item.prompt?.slice(0, 28) || coreT`Inspiration Work`,
        prompt: item.prompt || "",
        source: item.source,
        sourceLabel: sourceDescriptor ? i18n._(sourceDescriptor) : item.source,
        style: item.style,
        purpose: item.purpose,
        aspect: item.aspect ?? undefined,
        tags: item.tags,
        imageUrl: resolveInspirationImageUrl(item.thumbnailUrl),
        originalUrl: item.thumbnailUrl || "",
        itemId: item.source === "jimeng" ? item.id.replace(/^jimeng:/, "") : undefined,
        itemType: item.itemType,
      };
    },
    [i18n],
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
        showToast(coreT`This item has no prompt`);
        return;
      }
      navigator.clipboard?.writeText(item.prompt).catch(() => undefined);
      setCopiedId(item.id);
      showToast(coreT`Prompt copied`);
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
        showToast(coreT`Inspiration hidden`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : coreT`Failed to hide item`);
      }
    },
    [showToast],
  );

  const handleToggleCollect = async () => {
    try {
      if (collectStatus?.state === "running") {
        const next = await loomInspirationApi.pauseCollect();
        setCollectStatus(next);
        showToast(t`Collection paused`);
      } else {
        const next = await loomInspirationApi.startCollect();
        setCollectStatus(next);
        showToast(t`Inspiration collection started`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t`Failed to update collection task`);
    }
  };

  const selectedItem = selectedIdx !== null && items[selectedIdx] ? items[selectedIdx]! : null;

  return (
    <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
      {/* Unified 48px Titlebar Slot (5.html #topbar-explore) */}
      <ShellTopBarSlot owner="inspiration">
        {/* Left: Title + Segmented Sub-Tabs + Channel Customization */}
        <div className="app-no-drag flex min-w-0 items-center gap-3">
          <span className="shrink-0 text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap">
            {t`Inspiration`}
          </span>
          <nav
            role="tablist"
            aria-label={t`Switch between inspiration and apps channels`}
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
                    className={`inline-flex h-7 items-center whitespace-nowrap rounded-full px-3 text-label font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      selected
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    } ${isDragOver ? "ring-1 ring-primary/60" : ""} ${
                      draggingTabId === ch.id ? "opacity-55" : ""
                    }`}
                  >
                    <span>{i18n._(ch.label)}</span>
                  </button>
                );
              })}
          </nav>

          <div ref={channelMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setChannelMenuOpen((v) => !v)}
              title={t`Customize visibility & order`}
              aria-label={t`Customize visibility & order`}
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
                  <span className="text-label font-semibold text-foreground">{t`Channel Visibility & Order`}</span>
                  {visibleTabs.length < DEFAULT_HUB_TAB_ORDER.length || !isDefaultOrder ? (
                    <button
                      type="button"
                      onClick={resetChannelPrefs}
                      className="text-caption font-medium text-muted-foreground hover:text-foreground"
                    >
                      {t`Reset`}
                    </button>
                  ) : null}
                </div>
                <p className="mb-2 px-1.5 text-caption text-muted-foreground">
                  {t`Drag the handle or use arrows to reorder; saved automatically`}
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
                          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-body-sm font-medium text-foreground">
                              {i18n._(ch.label)}
                            </span>
                            <span className="block truncate text-caption text-muted-foreground">
                              {i18n._(ch.desc)}
                            </span>
                          </span>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            disabled={isFirst}
                            aria-label={(() => {
                              const label = i18n._(ch.label);
                              return t`Move ${label} up`;
                            })()}
                            onClick={() => handleMoveTab(ch.id, -1)}
                            className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:opacity-25"
                          >
                            <ChevronUp className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isLast}
                            aria-label={(() => {
                              const label = i18n._(ch.label);
                              return t`Move ${label} down`;
                            })()}
                            onClick={() => handleMoveTab(ch.id, 1)}
                            className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:opacity-25"
                          >
                            <ChevronDown className="size-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={locked}
                          aria-label={(() => {
                            const label = i18n._(ch.label);
                            return checked ? t`Hide ${label}` : t`Show ${label}`;
                          })()}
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
              className="w-52"
            >
              <ListSearchInput
                query={searchInput}
                setQuery={(val) => {
                  setSearchInput(val);
                  if (!val) setCommittedQuery("");
                }}
                label={t`Search keywords or --sref`}
                placeholder={t`Search keywords or --sref`}
                shape="pill"
                size="sm"
                surface="muted"
              />
            </form>
            <button
              type="button"
              onClick={() => setSort("latest")}
              className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                sort === "latest"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Clock className="size-3.5" />
              <span>{t`Latest`}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSort("random");
                setSeed(Math.floor(Math.random() * 100000));
              }}
              className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                sort === "random"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Shuffle className="size-3.5" />
              <span>{t`Shuffle`}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleToggleCollect()}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
            >
              {collectStatus?.state === "running" ? (
                <>
                  <Pause className="size-3.5" />
                  <span>{t`Collecting…`}</span>
                </>
              ) : (
                <>
                  <RefreshCw className="size-3.5" />
                  <span>{t`Collect`}</span>
                </>
              )}
            </button>
          </div>
        ) : activeTab === "gallery" &&
          (galleryChannel === "web" ||
            galleryChannel === "brand" ||
            galleryChannel === "dataviz" ||
            galleryChannel === "slides") ? (
          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <ListSearchInput
              query={webSearchInput}
              setQuery={setWebSearchInput}
              label={
                galleryChannel === "brand"
                  ? t`Search brands, launches, posters, OG cards`
                  : galleryChannel === "slides" || galleryChannel === "dataviz"
                    ? resolveExploreLabel(
                        msg`Search slides, charts, diagrams, KPI, timelines`,
                        "\u641c\u7d22\u6f14\u793a\u9875\u3001\u56fe\u8868\u3001\u67b6\u6784\u56fe\u3001KPI\u3001\u65f6\u95f4\u8f74",
                        i18n,
                      )
                    : t`Search websites, hero, 404, pricing, styles`
              }
              placeholder={
                galleryChannel === "brand"
                  ? t`Search brands, launches, OG cards…`
                  : galleryChannel === "slides" || galleryChannel === "dataviz"
                    ? resolveExploreLabel(
                        msg`Search slides, charts, diagrams, KPI…`,
                        "\u641c\u7d22\u6f14\u793a\u9875\u3001\u56fe\u8868\u3001\u67b6\u6784\u56fe\u3001KPI\u2026",
                        i18n,
                      )
                    : t`Search websites, hero, 404, pricing…`
              }
              shape="pill"
              size="sm"
              surface="muted"
              className="w-56"
            />
            <button
              type="button"
              onClick={() => setWebSort("latest")}
              className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                webSort === "latest"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Clock className="size-3.5" />
              <span>{t`Featured`}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setWebSort("random");
                setWebSeed(Math.floor(Math.random() * 100000));
              }}
              className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                webSort === "random"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Shuffle className="size-3.5" />
              <span>{t`Shuffle`}</span>
            </button>
            <button
              type="button"
              disabled={webRefreshing}
              onClick={() => setWebRefreshSignal((n) => n + 1)}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-60"
            >
              {webRefreshing ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              <span>{webRefreshing ? t`Syncing…` : t`Sync`}</span>
            </button>
          </div>
        ) : activeTab === "gallery" && galleryChannel === "design-system" ? (
          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <ListSearchInput
              query={dsSearchInput}
              setQuery={setDsSearchInput}
              label={t`Search design systems, styles, fonts, or tags`}
              placeholder={t`Search design systems, fonts, tags…`}
              shape="pill"
              size="sm"
              surface="muted"
              className="w-60"
            />
            <button
              type="button"
              onClick={() => setDsCreateModalSignal((n) => n + 1)}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
            >
              <Plus className="size-3.5" />
              <span>{t`Extract Spec`}</span>
            </button>
          </div>
        ) : (
          <div />
        )}
      </ShellTopBarSlot>

      {/* Main Content */}
      {activeTab === "gallery" && galleryChannel === "design-system" ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <LoomExploreFilterSidebar ariaLabel={t`Design systems filter sidebar`}>
            <ExploreChannelGroup
              title={t`Content Type`}
              ariaLabel={t`Content Type`}
              options={visibleGalleryChannels}
              activeId="web"
              onSelect={handleSelectGalleryChannel}
            />

            <ExploreFilterSection title={t`Platform`}>
              <ExploreSegmentedBar
                ariaLabel={t`Platform`}
                columns={2}
                options={[
                  { id: "web", label: msg`Web Platform` },
                  { id: "mobile", label: msg`Mobile` },
                ]}
                activeId="web"
                onSelect={(nextPlatform) => {
                  if (nextPlatform === "mobile") {
                    setWebInitialPlatform("mobile");
                    setWebInitialScope("section");
                    setGalleryChannel("web");
                  }
                }}
              />
            </ExploreFilterSection>

            <ExploreFilterSection title={t`Page Scope`}>
              <ExploreSegmentedBar
                ariaLabel={t`Page Scope`}
                columns={4}
                options={[
                  { id: "all", label: msg`All` },
                  {
                    id: "full-site",
                    label: msg`Full Site`,
                    title:
                      dsMarketAssets.length > 0
                        ? `${t`Full Site`} (${dsMarketAssets.length})`
                        : undefined,
                  },
                  { id: "section", label: msg`Page Sections` },
                  { id: "b-end", label: msg`B2B` },
                ]}
                activeId="full-site"
                onSelect={(nextScope) => {
                  if (nextScope === "all" || nextScope === "section" || nextScope === "b-end") {
                    setWebInitialPlatform("web");
                    setWebInitialScope(nextScope);
                    setGalleryChannel("web");
                  }
                }}
              />
            </ExploreFilterSection>

            <ExploreFilterSection
              title={t`Color Polarity`}
              actionLabel={
                dsHasAnyFilter
                  ? dsActiveCount > 0
                    ? t`Reset (${dsActiveCount})`
                    : t`Reset`
                  : undefined
              }
              onAction={resetDsFilters}
            >
              <ExploreSegmentedBar
                ariaLabel={t`Color Polarity`}
                options={DESIGN_SYSTEM_TONE_OPTIONS}
                activeId={dsFilters.tone}
                onSelect={(tone) => setDsFilters((prev) => ({ ...prev, tone }))}
              />
            </ExploreFilterSection>

            <ExploreFilterSection title={t`Brand Hue`}>
              <div
                role="group"
                aria-label={t`Brand Hue`}
                className="flex items-center justify-between px-1 py-0.5"
              >
                {DESIGN_SYSTEM_HUE_OPTIONS.map((hue) => {
                  const active = dsFilters.colorHue === hue.id;
                  const hueLabel = i18n._(hue.label);
                  const count = dsFilterCounts.colorHue[hue.id] ?? 0;
                  return (
                    <button
                      key={hue.id}
                      type="button"
                      title={dsMarketAssets.length > 0 ? `${hueLabel} (${count})` : hueLabel}
                      aria-label={hueLabel}
                      aria-pressed={active}
                      onClick={() =>
                        setDsFilters((prev) => ({
                          ...prev,
                          colorHue: active ? "" : hue.id,
                        }))
                      }
                      style={
                        hue.id === "neutral"
                          ? { background: "linear-gradient(135deg, #141518 50%, #F5F5F7 50%)" }
                          : { backgroundColor: hue.hex }
                      }
                      className={`size-6 shrink-0 rounded-full transition-transform duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        active
                          ? "scale-110 ring-2 ring-primary ring-offset-2 ring-offset-card"
                          : "ring-1 ring-border/70 hover:scale-105"
                      }`}
                    />
                  );
                })}
              </div>
            </ExploreFilterSection>

            <ExploreFilterSection title={t`Industry`}>
              <ExploreFilterGrid>
                {DESIGN_SYSTEM_DOMAIN_OPTIONS.map((opt) => {
                  const active = dsFilters.domain === opt.id;
                  const optLabel = i18n._(opt.label);
                  const count = dsFilterCounts.domain[opt.id] ?? 0;
                  return (
                    <ExploreFilterPill
                      key={opt.id}
                      title={dsMarketAssets.length > 0 ? `${optLabel} (${count})` : optLabel}
                      active={active}
                      onClick={() =>
                        setDsFilters((prev) => ({
                          ...prev,
                          domain: active ? "" : opt.id,
                        }))
                      }
                    >
                      <span className="truncate">{optLabel}</span>
                    </ExploreFilterPill>
                  );
                })}
              </ExploreFilterGrid>
            </ExploreFilterSection>

            <ExploreFilterSection title={t`Visual Style`}>
              <ExploreFilterGrid>
                {DESIGN_SYSTEM_STYLE_OPTIONS.map((opt) => {
                  const active = dsFilters.style === opt.id;
                  const optLabel = i18n._(opt.label);
                  const count = dsFilterCounts.style[opt.id] ?? 0;
                  return (
                    <ExploreFilterPill
                      key={opt.id}
                      title={dsMarketAssets.length > 0 ? `${optLabel} (${count})` : optLabel}
                      active={active}
                      onClick={() =>
                        setDsFilters((prev) => ({
                          ...prev,
                          style: active ? "" : opt.id,
                        }))
                      }
                    >
                      <span className="truncate">{optLabel}</span>
                    </ExploreFilterPill>
                  );
                })}
              </ExploreFilterGrid>
            </ExploreFilterSection>

            <ExploreFilterSection title={t`Layout Structure`}>
              <ExploreFilterGrid>
                {DESIGN_SYSTEM_LAYOUT_OPTIONS.map((opt) => {
                  const active = dsFilters.layout === opt.id;
                  const optLabel = i18n._(opt.label);
                  const count = dsFilterCounts.layout[opt.id] ?? 0;
                  return (
                    <ExploreFilterPill
                      key={opt.id}
                      title={dsMarketAssets.length > 0 ? `${optLabel} (${count})` : optLabel}
                      active={active}
                      onClick={() =>
                        setDsFilters((prev) => ({
                          ...prev,
                          layout: active ? "" : opt.id,
                        }))
                      }
                    >
                      <span className="truncate">{optLabel}</span>
                    </ExploreFilterPill>
                  );
                })}
              </ExploreFilterGrid>
            </ExploreFilterSection>

            <ExploreFilterSection title={t`Typography`}>
              <ExploreSegmentedBar
                ariaLabel={t`Typography`}
                columns={3}
                options={DESIGN_SYSTEM_FONT_OPTIONS.map((opt) => ({
                  id: opt.id,
                  label: opt.label,
                  title:
                    dsMarketAssets.length > 0
                      ? `${i18n._(opt.label)} (${dsFilterCounts.fontStyle[opt.id] ?? 0})`
                      : i18n._(opt.label),
                }))}
                activeId={dsFilters.fontStyle || undefined}
                onSelect={(next) =>
                  setDsFilters((prev) => ({
                    ...prev,
                    fontStyle: prev.fontStyle === next ? "" : next,
                  }))
                }
              />
            </ExploreFilterSection>
          </LoomExploreFilterSidebar>

          <div className="rk-scroll min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <LoomDesignAssetsView
              embedded
              scope="market"
              hideToolbar
              externalQuery={dsSearchInput}
              externalFilters={dsFilters}
              onAssetsLoaded={setDsMarketAssets}
              onClearExternalFilters={resetDsFilters}
              onRemoveExternalFilter={(key) =>
                setDsFilters((prev) => ({
                  ...prev,
                  [key]: key === "tone" ? "all" : "",
                }))
              }
              createModalSignal={dsCreateModalSignal}
              onSelectTag={(tag) => setDsSearchInput(tag)}
              onUseInChat={onUseDesignSystem}
            />
          </div>
        </div>
      ) : activeTab === "gallery" &&
        (galleryChannel === "web" ||
          galleryChannel === "brand" ||
          galleryChannel === "dataviz" ||
          galleryChannel === "slides") ? (
        <LoomWebInspirationView
          key={`${galleryChannel}:${webInitialPlatform}:${webInitialScope}:${slidesInitialScope}`}
          mode={galleryChannel}
          initialPlatform={webInitialPlatform}
          initialWebScope={webInitialScope}
          initialSlidesScope={slidesInitialScope}
          fullSiteCount={dsMarketAssets.length > 0 ? dsMarketAssets.length : undefined}
          visualGalleryEnabled={visualGalleryEnabled}
          searchQuery={webSearchInput}
          sort={webSort}
          seed={webSeed}
          refreshSignal={webRefreshSignal}
          onSwitchChannel={handleSelectGalleryChannel}
          onRefreshingChange={setWebRefreshing}
          onExtractDesignSystem={async (webItem: WebInspirationItem) => {
            const hasLiveUrl = Boolean(webItem.liveUrl && /^https?:\/\//i.test(webItem.liveUrl));
            const useLiveUrlMode = webItem.carrier === "live-page" && hasLiveUrl;
            const rawImageUrl =
              webItem.thumbnailUrl && /^https?:\/\//i.test(webItem.thumbnailUrl)
                ? webItem.thumbnailUrl
                : undefined;
            const channelTag =
              galleryChannel === "brand"
                ? t`Brand Launch`
                : galleryChannel === "slides" || galleryChannel === "dataviz"
                  ? resolveExploreLabel(
                      msg({ id: "gallery.channel.presentations", message: "Presentations" }),
                      "\u6f14\u793a",
                      i18n,
                    )
                  : t`Web Inspiration`;
            const tags = [channelTag, webItem.category, ...webItem.styles].filter(Boolean);
            const toastId = toast.loading(t`Extracting design system for "${webItem.title}"…`);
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
              toast.success(
                t`Extracted "${res.asset.name}" design system (DESIGN.md) and saved to library`,
                {
                  id: toastId,
                },
              );
            } catch (err) {
              toast.error(humanizeUiError(err, t`Failed to extract design system`), {
                id: toastId,
              });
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
          <LoomExploreFilterSidebar ariaLabel={t`Inspiration filter sidebar`}>
            {/* 1. Scalable Content-Type Navigation */}
            <ExploreChannelGroup
              title={t`Content Type`}
              ariaLabel={t`Content Type`}
              options={visibleGalleryChannels}
              activeId={galleryChannel}
              onSelect={handleSelectGalleryChannel}
            />

            {/* 2. Scene / Purpose (Equal-Width 2-Column Borderless Mist Pills) */}
            <ExploreFilterSection
              title={t`Subject`}
              actionLabel={purpose || style || aspect ? t`Reset` : undefined}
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
                  <span className="truncate">{t`All Inspiration`}</span>
                </ExploreFilterPill>
                {DEFAULT_PURPOSES.map((bucket) => {
                  const active = purpose === bucket.value;
                  const bucketLabel = i18n._(bucket.label);
                  return (
                    <ExploreFilterPill
                      key={bucket.value}
                      title={bucketLabel}
                      active={active}
                      onClick={() => setPurpose(active ? undefined : bucket.value)}
                    >
                      <span className="truncate">{bucketLabel}</span>
                    </ExploreFilterPill>
                  );
                })}
              </ExploreFilterGrid>
            </ExploreFilterSection>

            {/* 3. Visual Style (Equal-Width 2-Column Borderless Mist Pills) */}
            <ExploreFilterSection title={t`Visual Style`}>
              <ExploreFilterGrid>
                {DEFAULT_STYLES.map((bucket) => {
                  const active = style === bucket.value;
                  const bucketLabel = i18n._(bucket.label);
                  return (
                    <ExploreFilterPill
                      key={bucket.value}
                      title={bucketLabel}
                      active={active}
                      onClick={() => setStyle(active ? undefined : bucket.value)}
                    >
                      <span className="truncate">{bucketLabel}</span>
                    </ExploreFilterPill>
                  );
                })}
              </ExploreFilterGrid>
            </ExploreFilterSection>

            {/* 4. Aspect Ratio (Unified Segmented Geometric Bar) */}
            <ExploreFilterSection title={t`Aspect Ratio`}>
              <ExploreSegmentedBar
                ariaLabel={t`Aspect Ratio`}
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
                <LoaderCircle className="mr-2 size-4 animate-spin" />
                <span>{t`Loading inspiration gallery…`}</span>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-6">
                <section className="flex w-full max-w-[440px] flex-col items-start gap-5">
                  <span className="font-mono text-label tracking-wide text-muted-foreground">
                    {t`Inspiration Gallery · No Matches`}
                  </span>
                  <div className="flex flex-col gap-2">
                    <h2 className="text-heading2 font-semibold leading-[28px] tracking-[-0.44px] text-foreground">
                      {t`No inspiration matches your filters`}
                    </h2>
                    <p className="text-body leading-relaxed text-muted-foreground">
                      {t`Try broadening category, aspect ratio, or keywords, or click "Surprise Me" for random picks.`}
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
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-body-sm font-medium text-primary-foreground shadow-[0_4px_14px_rgba(20,21,24,0.16)] transition-colors hover:bg-primary/90"
                    >
                      <span>{t`Reset Filters`}</span>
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
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border/60 bg-card/90 px-5 py-2 text-body-sm font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                    >
                      <Shuffle className="size-3.5 text-muted-foreground" />
                      <span>{t`Surprise Me`}</span>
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
                      <LoaderCircle className="size-3.5 animate-spin" />
                      <span>{t`Loading more inspiration…`}</span>
                    </span>
                  ) : loadMoreError && nextCursor ? (
                    <button
                      type="button"
                      onClick={() => void fetchGallery(true, nextCursor)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card/90 px-4 py-1.5 text-label font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                    >
                      <RefreshCw className="size-3.5" />
                      <span>{t`Failed to load, click to retry`}</span>
                    </button>
                  ) : !nextCursor ? (
                    <span>{t`Showing all ${items.length} inspirations`}</span>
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
      {confirmDialog}
    </div>
  );
}
