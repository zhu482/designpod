import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type {
  DailyReport,
  DailyReportKind,
  DailyReportListEntry,
  PromptGalleryFacetsResponse,
  PromptGalleryListItem,
  PromptGallerySearchResponse,
  WebInspirationItem,
} from "@designpod/canvas-contracts/inspiration";
import { emitLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import { useTimeout } from "@designpod/chat-ui/hooks";
import type { Bot } from "@designpod/contracts";
import type { connectedAppMarks } from "@designpod/core";
import { humanizeUiError, ListSearchInput, toast } from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  LayoutGrid as Blocks,
  Bot as BotIcon,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  GripVertical,
  ImagePlus,
  LayoutGrid,
  LoaderCircle,
  Move,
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
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../../../components/ConfirmDialog";
import type { DesignSystemFilterState } from "../../../components/design-system/design-system-filters";
import {
  computeDesignSystemFilterCounts,
  countActiveDesignSystemFilters,
  DESIGN_SYSTEM_FONT_OPTIONS,
  DESIGN_SYSTEM_HUE_OPTIONS,
  DESIGN_SYSTEM_LAYOUT_OPTIONS,
  DESIGN_SYSTEM_STYLE_OPTIONS,
  DESIGN_SYSTEM_TONE_OPTIONS,
  DESIGN_SYSTEM_WEBSITE_CATEGORY_OPTIONS,
  EMPTY_DESIGN_SYSTEM_FILTERS,
  hasActiveDesignSystemFilters,
} from "../../../components/design-system/design-system-filters";
import {
  GALLERY_COLOR_NAME_LABELS,
  GALLERY_COLOR_SECTION_LABEL,
} from "../../../components/inspiration/color-bar/color-bar-labels";
import type { GalleryColorPick } from "../../../components/inspiration/color-bar/color-bar-model";
import { GALLERY_COLOR_TARGET_PCT } from "../../../components/inspiration/color-bar/color-bar-model";
import {
  buildColorIndex,
  scoreColorIndex,
} from "../../../components/inspiration/color-bar/color-match";
import { GalleryColorBar } from "../../../components/inspiration/color-bar/GalleryColorBar";
import {
  InspirationColumnTailSkeletons,
  InspirationMasonrySkeleton,
  InspirationTopProgressBar,
  ProgressiveGalleryImage,
} from "../../../components/inspiration/InspirationLoadingPrimitives";
import {
  PrefetchPageBuffer,
  scheduleLowPriorityWork,
  warmImageUrls,
} from "../../../components/inspiration/inspiration-prefetch";
import type { AtlasCatalog, FacetShardCursor } from "../../../components/inspiration/visual-zoom";
import {
  buildFacetShardQueue,
  filterAtlasItems,
  loadVisualAtlasCatalog,
  useGalleryZoom,
  VisualGalleryCanvas,
} from "../../../components/inspiration/visual-zoom";
import {
  loomDesignSystemsApi,
  loomInspirationApi,
  resolveInspirationImageUrl,
} from "../../../lib/loom/loom-api-client";
import { withSpaceHeaders } from "../../../lib/query/rpc";
import { useEventListener } from "../../../lib/use-event-listener";
import {
  LoomDesignAssetsView,
  warmDesignSystemMarketDefault,
} from "../../space/LoomDesignAssetsView";
import { ShellTopBarSlot } from "../shell-topbar-context";
import type { DailyReportChatPayload, NewsActionItem } from "./LoomDailyReportView";
import { LoomDailyReportView } from "./LoomDailyReportView";
import type { ExploreSegmentedOption } from "./LoomExploreFilterSidebar";
import {
  ExploreBrandHueRow,
  ExploreChannelGroup,
  ExploreFilterGrid,
  ExploreFilterPill,
  ExploreFilterSection,
  ExploreSegmentedBar,
  LoomExploreFilterSidebar,
  resolveExploreLabel,
} from "./LoomExploreFilterSidebar";
import { GalleryCardBottomAction } from "./LoomGalleryCardOverlay";
import { LoomInspirationConfigModal } from "./LoomInspirationConfigModal";
import type { InspirationActionPayload } from "./LoomInspirationDetailModal";
import { LoomInspirationDetailModal } from "./LoomInspirationDetailModal";
import type { UseLoomSkillPayload } from "./LoomMarketplaceView";
import { LoomMarketplaceView } from "./LoomMarketplaceView";
import type { UseMotionPayload } from "./LoomMotionInspirationView";
import { LoomMotionInspirationView, warmMotionChannelDefault } from "./LoomMotionInspirationView";
import type {
  GalleryChannel,
  GalleryChannelCounts,
  PresentationSubScope,
} from "./LoomWebInspirationView";
import {
  GALLERY_CHANNEL_OPTIONS,
  LoomWebInspirationView,
  warmWebChannelDefaults,
} from "./LoomWebInspirationView";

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

const PURPOSE_BUCKET_META: Record<string, { label: MessageDescriptor; zh: string }> = {
  商业海报: {
    label: msg({ id: "gallery.purpose.commercial_poster", message: "Commercial Poster" }),
    zh: "商业海报",
  },
  文化海报: {
    label: msg({ id: "gallery.purpose.cultural_poster", message: "Cultural Poster" }),
    zh: "文化海报",
  },
  媒体封面: {
    label: msg({ id: "gallery.purpose.media_cover", message: "Media Cover" }),
    zh: "媒体封面",
  },
  字效字体: {
    label: msg({ id: "gallery.purpose.typography_art", message: "Typography" }),
    zh: "字效字体",
  },
  Logo·VI: {
    label: msg({ id: "gallery.purpose.brand_vi_logo", message: "Logo & VI" }),
    zh: "Logo·VI",
  },
  包装设计: {
    label: msg({ id: "gallery.purpose.packaging", message: "Packaging" }),
    zh: "包装设计",
  },
  角色·IP: {
    label: msg({ id: "gallery.purpose.character_ip", message: "Character & IP" }),
    zh: "角色·IP",
  },
  人像·时尚: {
    label: msg({ id: "gallery.purpose.portrait_fashion", message: "Portrait & Fashion" }),
    zh: "人像·时尚",
  },
  产品静物: {
    label: msg({ id: "gallery.purpose.product_still", message: "Product & Still" }),
    zh: "产品静物",
  },
  场景·空间: {
    label: msg({ id: "gallery.purpose.scene_space", message: "Scene & Space" }),
    zh: "场景·空间",
  },
  艺术插画: {
    label: msg({ id: "gallery.purpose.illustration_art", message: "Illustration Art" }),
    zh: "艺术插画",
  },
  元素纹理: {
    label: msg({ id: "gallery.purpose.elements_bg", message: "Elements & Texture" }),
    zh: "元素纹理",
  },
  其他: { label: msg({ id: "gallery.purpose.other", message: "Other" }), zh: "其他" },
};

const STYLE_BUCKET_META: Record<string, { label: MessageDescriptor; zh: string }> = {
  摄影: { label: msg({ id: "gallery.medium.photography", message: "Photography" }), zh: "摄影" },
  "3D渲染": { label: msg({ id: "gallery.medium.render_3d", message: "3D Render" }), zh: "3D渲染" },
  平面排版: {
    label: msg({ id: "gallery.medium.graphic_2d", message: "Graphic & Type" }),
    zh: "平面排版",
  },
  插画绘画: {
    label: msg({ id: "gallery.medium.illustration", message: "Illustration" }),
    zh: "插画绘画",
  },
  综合媒介: {
    label: msg({ id: "gallery.medium.mixed_media", message: "Mixed Media" }),
    zh: "综合媒介",
  },
  超现实数字: {
    label: msg({ id: "gallery.medium.surreal_digital", message: "Surreal Digital" }),
    zh: "超现实数字",
  },
  其他: { label: msg({ id: "gallery.medium.other", message: "Other" }), zh: "其他" },
};

const PURPOSE_BUCKET_LABELS: Record<string, MessageDescriptor> = Object.fromEntries(
  Object.entries(PURPOSE_BUCKET_META).map(([k, v]) => [k, v.label]),
);

type GallerySubject = "human" | "object" | "graphic";

const LOCAL_MASONRY_PAGE = 60;

const SUBJECT_OPTIONS: readonly ExploreSegmentedOption<GallerySubject>[] = [
  {
    id: "human",
    label: msg({ id: "gallery.subject.human", message: "People" }),
    zhFallback: "\u4eba\u7269",
  },
  {
    id: "object",
    label: msg({ id: "gallery.subject.object", message: "Objects" }),
    zhFallback: "\u7269\u54c1",
  },
  {
    id: "graphic",
    label: msg({ id: "gallery.subject.graphic", message: "Graphics" }),
    zhFallback: "\u56fe\u5f62",
  },
];

const SUBJECT_SECTION_LABEL = {
  label: msg({ id: "gallery.section.main_subject", message: "Main Subject" }),
  zhFallback: "\u753b\u9762\u4e3b\u4f53",
} as const;

const STYLE_BUCKET_LABELS: Record<string, MessageDescriptor> = Object.fromEntries(
  Object.entries(STYLE_BUCKET_META).map(([k, v]) => [k, v.label]),
);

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

function computeVisualColumnCount(width: number): number {
  if (width >= 1520) return 5;
  if (width >= 1020) return 4;
  if (width >= 660) return 3;
  return 2;
}

let lastMeasuredVisualContainerWidth = 0;

function estimateInitialVisualColumnCount(): number {
  if (lastMeasuredVisualContainerWidth > 0) {
    return computeVisualColumnCount(lastMeasuredVisualContainerWidth);
  }
  if (typeof window !== "undefined") {
    return computeVisualColumnCount(Math.max(360, window.innerWidth - 312));
  }
  return 4;
}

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
  onSelect,
  onAddToCanvas,
}: {
  item: PromptGalleryListItem;
  eager?: boolean;
  onSelect: (item: PromptGalleryListItem) => void;
  onAddToCanvas: (item: PromptGalleryListItem) => void;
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

  const dominantColor = item.palette?.[0]?.hex;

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
      className="loom-gallery-card-enter group relative cursor-pointer overflow-hidden rounded-xl bg-card shadow-[0_6px_20px_rgba(20,21,24,0.05)] transition-shadow hover:shadow-[0_12px_32px_rgba(20,21,24,0.10)]"
    >
      {thumbSrc && !broken ? (
        <ProgressiveGalleryImage
          primarySrc={thumbSrc}
          alt={title}
          colorHint={dominantColor}
          hueHint={item.hue}
          eager={eager}
          containerStyle={{ aspectRatio: cssRatio ?? "4 / 5" }}
          containerClassName="relative w-full overflow-hidden bg-muted/45"
          className="block size-full object-cover"
          onBroken={() => setBroken(true)}
        />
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

      <GalleryCardBottomAction label={t`Add to canvas`} onClick={() => onAddToCanvas(item)} />
    </article>
  );
});

const MasonryColumn = memo(function MasonryColumn({
  items,
  columnIndex,
  showTailSkeleton = false,
  onSelect,
  onAddToCanvas,
}: {
  items: readonly PromptGalleryListItem[];
  columnIndex: number;
  showTailSkeleton?: boolean;
  onSelect: (item: PromptGalleryListItem) => void;
  onAddToCanvas: (item: PromptGalleryListItem) => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      {items.map((item, idx) => (
        <GalleryCard
          key={item.id}
          item={item}
          eager={idx < 4}
          onSelect={onSelect}
          onAddToCanvas={onAddToCanvas}
        />
      ))}
      {showTailSkeleton ? (
        <InspirationColumnTailSkeletons variant="visual" columnIndex={columnIndex} count={2} />
      ) : null}
    </div>
  );
});

const VISUAL_GALLERY_CAPABILITY_STORAGE_KEY = "dp:visual-gallery-enabled:v1";
const GALLERY_CHANNEL_COUNTS_STORAGE_KEY = "dp:gallery-channel-counts:v1";

function isNonTestBrowser(): boolean {
  if (typeof window === "undefined") return false;
  if (
    typeof import.meta !== "undefined" &&
    (import.meta as { env?: { MODE?: string } }).env?.MODE === "test"
  ) {
    return false;
  }
  return true;
}

function readPersistedVisualGalleryEnabled(): boolean | null {
  if (!isNonTestBrowser()) return null;
  try {
    const raw = window.localStorage.getItem(VISUAL_GALLERY_CAPABILITY_STORAGE_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // ignore storage errors
  }
  return null;
}

function writePersistedVisualGalleryEnabled(enabled: boolean): void {
  if (!isNonTestBrowser()) return;
  try {
    window.localStorage.setItem(VISUAL_GALLERY_CAPABILITY_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

function readPersistedGalleryChannelCounts(): GalleryChannelCounts | null {
  if (!isNonTestBrowser()) return null;
  try {
    const raw = window.localStorage.getItem(GALLERY_CHANNEL_COUNTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GalleryChannelCounts;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writePersistedGalleryChannelCounts(counts: GalleryChannelCounts): void {
  if (!isNonTestBrowser()) return;
  try {
    window.localStorage.setItem(GALLERY_CHANNEL_COUNTS_STORAGE_KEY, JSON.stringify(counts));
  } catch {
    // ignore storage errors
  }
}

let cachedVisualGalleryEnabled: boolean | null = readPersistedVisualGalleryEnabled();
let cachedGalleryChannelCounts: GalleryChannelCounts | null = readPersistedGalleryChannelCounts();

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
  onUseMotion,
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
  onUseMotion?: (payload: UseMotionPayload) => void;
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
  const [webInitialScope, setWebInitialScope] = useState<"all" | "section" | "b-end">("section");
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
  const [galleryChannelCounts, setGalleryChannelCounts] = useState<GalleryChannelCounts>(
    () => cachedGalleryChannelCounts ?? {},
  );
  const visibleGalleryChannels = useMemo(
    () =>
      (visualGalleryEnabled
        ? GALLERY_CHANNEL_OPTIONS
        : GALLERY_CHANNEL_OPTIONS.filter((ch) => ch.id !== "visual")
      ).map((ch) => {
        const count =
          ch.id === "visual"
            ? galleryChannelCounts.visual
            : ch.id === "web"
              ? galleryChannelCounts.web
              : ch.id === "slides"
                ? galleryChannelCounts.slides
                : ch.id === "motion"
                  ? galleryChannelCounts.motion
                  : undefined;
        return count !== undefined ? { ...ch, count } : ch;
      }),
    [visualGalleryEnabled, galleryChannelCounts],
  );
  const [webSearchInput, setWebSearchInput] = useState("");
  const [motionSearchInput, setMotionSearchInput] = useState("");
  const [webSort, setWebSort] = useState<"score" | "latest" | "random">("score");
  const [webSeed, setWebSeed] = useState<number>(() => Math.floor(Math.random() * 100000));
  const [webRefreshSignal, setWebRefreshSignal] = useState(0);
  const [webRefreshing, setWebRefreshing] = useState(false);

  // Design System Market filters (灵感 → 画廊 → 设计规范)
  const [dsSearchInput, setDsSearchInput] = useState("");
  const [dsFilters, setDsFilters] = useState<DesignSystemFilterState>(EMPTY_DESIGN_SYSTEM_FILTERS);
  const [dsMarketAssets, setDsMarketAssets] = useState<readonly DesignSystemAssetSummary[]>([]);
  const [dsMarketCatalogTotal, setDsMarketCatalogTotal] = useState<number>(0);
  const [dsServerCounts, setDsServerCounts] = useState<ReturnType<
    typeof computeDesignSystemFilterCounts
  > | null>(null);
  const [dsCreateModalSignal, setDsCreateModalSignal] = useState(0);

  const dsActiveCount = useMemo(() => countActiveDesignSystemFilters(dsFilters), [dsFilters]);
  const dsHasAnyFilter = useMemo(
    () => hasActiveDesignSystemFilters(dsFilters, dsSearchInput),
    [dsFilters, dsSearchInput],
  );
  const dsFilterCounts = useMemo(
    () =>
      dsServerCounts ?? computeDesignSystemFilterCounts(dsMarketAssets, dsFilters, dsSearchInput),
    [dsServerCounts, dsMarketAssets, dsFilters, dsSearchInput],
  );
  const dsTotalDisplayCount = dsMarketCatalogTotal || dsMarketAssets.length;
  const handleDsMarketMetaChange = useCallback(
    (meta: {
      readonly counts?: ReturnType<typeof computeDesignSystemFilterCounts> | undefined;
      readonly total: number;
      readonly catalogTotal: number;
    }) => {
      if (meta.counts) setDsServerCounts(meta.counts);
      if (meta.catalogTotal > 0) setDsMarketCatalogTotal(meta.catalogTotal);
    },
    [],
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

  const [capabilitiesRetryTick, setCapabilitiesRetryTick] = useState(0);
  const [capabilitiesRetryPending, setCapabilitiesRetryPending] = useState(false);
  const capabilitiesResolvedRef = useRef(false);

  useTimeout(
    () => {
      setCapabilitiesRetryPending(false);
      setCapabilitiesRetryTick((n) => n + 1);
    },
    capabilitiesRetryPending && active ? 1500 : null,
  );

  useEffect(() => {
    if (!active || capabilitiesResolvedRef.current) return;
    let cancelled = false;
    loomInspirationApi
      .getCapabilities()
      .then((caps) => {
        if (cancelled) return;
        capabilitiesResolvedRef.current = true;
        setCapabilitiesRetryPending(false);
        const enabled = Boolean(caps?.visualGalleryEnabled);
        cachedVisualGalleryEnabled = enabled;
        writePersistedVisualGalleryEnabled(enabled);
        setVisualGalleryEnabled(enabled);
        if (enabled && !userPickedChannelRef.current) {
          setGalleryChannel("visual");
        } else if (!enabled) {
          setGalleryChannel((curr) => (curr === "visual" ? "design-system" : curr));
        }
      })
      .catch(() => {
        if (cancelled) return;
        // Preserve any persisted capability snapshot across transient API restarts and retry cleanly.
        if (capabilitiesRetryTick < 3) {
          setCapabilitiesRetryPending(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, capabilitiesRetryTick]);

  // Idle cross-channel pre-warm: once the user enters Inspiration Gallery and the active
  // channel's priority first-fold images settle, warm default pages + first-fold thumbnails
  // for Slides, Web, Design Systems, and Motion so channel switches render at 0ms.
  useEffect(() => {
    if (!active || activeTab !== "gallery") return;
    return scheduleLowPriorityWork(() => {
      warmWebChannelDefaults(i18n.locale);
      warmDesignSystemMarketDefault();
      warmMotionChannelDefault();
    });
  }, [active, activeTab, i18n.locale]);

  const [schemaRetryTick, setSchemaRetryTick] = useState(0);
  const [schemaRetryPending, setSchemaRetryPending] = useState(false);
  const schemaResolvedRef = useRef(false);

  useTimeout(
    () => {
      setSchemaRetryPending(false);
      setSchemaRetryTick((n) => n + 1);
    },
    schemaRetryPending && active ? 1500 : null,
  );

  useEffect(() => {
    if (!active || schemaResolvedRef.current) return;
    let cancelled = false;
    loomInspirationApi
      .getSchema()
      .then((schema) => {
        if (cancelled || !Array.isArray(schema?.channels)) return;
        schemaResolvedRef.current = true;
        setSchemaRetryPending(false);
        const byId = new Map(schema.channels.map((ch) => [ch.id, ch.total]));
        const visualTotal = byId.get("visual");
        const webTotal = byId.get("web");
        const slidesTotal = byId.get("slides") ?? 0;
        const datavizTotal = byId.get("dataviz") ?? 0;
        const presentationTotal = slidesTotal + datavizTotal;
        const motionTotal = byId.get("motion");
        const nextCounts: GalleryChannelCounts = {
          ...(typeof visualTotal === "number" && visualTotal > 0 ? { visual: visualTotal } : {}),
          ...(typeof webTotal === "number" && webTotal > 0 ? { web: webTotal } : {}),
          ...(presentationTotal > 0 ? { slides: presentationTotal } : {}),
          ...(typeof motionTotal === "number" && motionTotal > 0 ? { motion: motionTotal } : {}),
        };
        cachedGalleryChannelCounts = nextCounts;
        writePersistedGalleryChannelCounts(nextCounts);
        setGalleryChannelCounts(nextCounts);
      })
      .catch(() => {
        if (cancelled) return;
        if (schemaRetryTick < 3) {
          setSchemaRetryPending(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, schemaRetryTick]);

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
  const [queryImage, setQueryImage] = useState<{
    readonly previewUrl: string;
    readonly imageBase64: string;
    readonly key: string;
  } | null>(null);
  const [imageDragActive, setImageDragActive] = useState(false);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);
  const [purpose, setPurpose] = useState<string | undefined>(undefined);
  const [subject, setSubject] = useState<GallerySubject | undefined>(undefined);
  const [colorPick, setColorPick] = useState<GalleryColorPick | null>(null);
  const [atlasCatalog, setAtlasCatalog] = useState<AtlasCatalog | null>(null);
  const [atlasLoadFailed, setAtlasLoadFailed] = useState(false);
  const [colorBarArmed, setColorBarArmed] = useState(false);
  // Plain browsing ranks colors on-device from the Atlas palettes so results follow the drag;
  // keyword, image and subject searches still rank by color on the server.
  const colorRanksLocally = Boolean(
    atlasCatalog && !committedQuery.trim() && !queryImage && !subject,
  );
  const searchColors = useMemo(
    () =>
      colorPick && !colorRanksLocally
        ? [{ hex: colorPick.hex, pct: GALLERY_COLOR_TARGET_PCT }]
        : undefined,
    [colorPick, colorRanksLocally],
  );
  const colorIndex = useMemo(
    () => (atlasCatalog ? buildColorIndex(atlasCatalog.items) : null),
    [atlasCatalog],
  );
  const colorScores = useMemo(
    () => (colorPick && colorIndex ? scoreColorIndex(colorIndex, colorPick) : undefined),
    [colorIndex, colorPick],
  );
  const [sort, setSort] = useState<"score" | "latest" | "random">("score");
  const [seed, setSeed] = useState<number>(() => Math.floor(Math.random() * 100000));

  const [items, setItems] = useState<PromptGalleryListItem[]>([]);
  const [visualFacets, setVisualFacets] = useState<PromptGalleryFacetsResponse | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [columnCount, setColumnCount] = useState<number>(() => estimateInitialVisualColumnCount());

  const galleryScrollRef = useRef<HTMLElement | null>(null);
  const [galleryScrollEl, setGalleryScrollEl] = useState<HTMLElement | null>(null);
  const setGalleryScrollNode = useCallback((node: HTMLElement | null) => {
    galleryScrollRef.current = node;
    setGalleryScrollEl(node);
  }, []);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingMoreRef = useRef(false);
  const nextCursorRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const itemsRef = useRef<PromptGalleryListItem[]>([]);
  const queryCacheRef = useRef(
    new Map<string, { items: PromptGalleryListItem[]; nextCursor: string | null }>(),
  );
  const prefetchBufferRef = useRef<PrefetchPageBuffer<PromptGallerySearchResponse> | null>(null);
  if (!prefetchBufferRef.current) {
    prefetchBufferRef.current = new PrefetchPageBuffer<PromptGallerySearchResponse>();
  }
  itemsRef.current = items;
  nextCursorRef.current = nextCursor;

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [detailOverrideItem, setDetailOverrideItem] = useState<PromptGalleryListItem | null>(null);
  const [lastSearchId, setLastSearchId] = useState<string | undefined>(undefined);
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
    async (
      append = false,
      cursorOverride?: string | null,
      bypassCache = false,
      limitOverride?: number,
    ) => {
      const cacheKey = JSON.stringify({
        q: committedQuery || "",
        img: queryImage?.key || "",
        p: purpose || "",
        sm: subject ?? "",
        c: searchColors?.[0]?.hex ?? "",
        so: sort,
        sd: sort === "random" ? seed : 0,
      });

      if (queryImage && append) return;

      const buildSearchParams = (cursorVal?: string, pageLimit?: number) => ({
        q: committedQuery || undefined,
        purpose,
        subjectMode: subject,
        colors: searchColors,
        sort,
        seed: sort === "random" ? seed : undefined,
        cursor: cursorVal,
        limit: pageLimit ?? GALLERY_PAGE_SIZE,
      });

      const scheduleNextPagePrefetch = (nextCur: string | null | undefined) => {
        if (!nextCur) return;
        prefetchBufferRef.current?.prefetch(
          cacheKey,
          nextCur,
          () => loomInspirationApi.searchGallery(buildSearchParams(nextCur)),
          {
            onResolved: (nextPage) => {
              warmImageUrls(
                nextPage.items.map((it) => resolveInspirationImageUrl(it.thumbnailUrl)),
                { maxCount: 24 },
              );
            },
          },
        );
      };

      let activeCursor: string | null = null;
      if (append) {
        if (loadingMoreRef.current) return;
        activeCursor = cursorOverride ?? nextCursorRef.current;
        if (!activeCursor) return;
        loadingMoreRef.current = true;
        const alreadyWarm = prefetchBufferRef.current?.hasReady(cacheKey, activeCursor) ?? false;
        if (!alreadyWarm) {
          setLoadingMore(true);
        }
        setLoadMoreError(false);
      } else {
        requestSeqRef.current += 1;
        loadingMoreRef.current = false;
        setLoadingMore(false);
        setLoadMoreError(false);
        prefetchBufferRef.current?.clear();

        if (!bypassCache) {
          const hit = queryCacheRef.current.get(cacheKey);
          if (hit) {
            setItems(hit.items);
            setNextCursor(hit.nextCursor);
            setLoadingGallery(false);
            galleryScrollRef.current?.scrollTo({ top: 0 });
            scheduleNextPagePrefetch(hit.nextCursor);
            return;
          }
        }
        setLoadingGallery(true);
      }
      const seq = requestSeqRef.current;
      try {
        const res = queryImage
          ? await loomInspirationApi.searchGalleryByImage({
              imageBase64: queryImage.imageBase64,
              q: committedQuery || undefined,
              purpose,
              limit: 48,
            })
          : append && activeCursor
            ? limitOverride
              ? await loomInspirationApi.searchGallery(
                  buildSearchParams(activeCursor, limitOverride),
                )
              : await prefetchBufferRef.current!.consumeOrFetch(cacheKey, activeCursor, () =>
                  loomInspirationApi.searchGallery(buildSearchParams(activeCursor ?? undefined)),
                )
            : await loomInspirationApi.searchGallery(buildSearchParams(undefined, limitOverride));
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
          setLastSearchId(res.searchId);
          galleryScrollRef.current?.scrollTo({ top: 0 });
        } else {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const fresh = res.items.filter((x) => !seen.has(x.id));
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
          setNextCursor(res.nextCursor);
        }
        scheduleNextPagePrefetch(res.nextCursor);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        if (append) setLoadMoreError(true);
        showToast(err instanceof Error ? err.message : coreT`Failed to load inspiration gallery`);
      } finally {
        if (seq === requestSeqRef.current) {
          loadingMoreRef.current = false;
          setLoadingGallery(false);
          setLoadingMore(false);
        }
      }
    },
    [committedQuery, purpose, queryImage, searchColors, seed, showToast, sort, subject],
  );

  const handleImageSearchFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith("image/")) {
        showToast(coreT`Please choose an image file`);
        return;
      }
      if (file.size > 20 * 1024 * 1024) {
        showToast(coreT`Image is too large (max 20MB)`);
        return;
      }
      try {
        const objectUrl = URL.createObjectURL(file);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error("Failed to decode image"));
            el.src = objectUrl;
          });
          const maxDim = 384;
          const scale = Math.min(
            1,
            maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1),
          );
          const w = Math.max(1, Math.round((img.naturalWidth || maxDim) * scale));
          const h = Math.max(1, Math.round((img.naturalHeight || maxDim) * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Canvas context unavailable");
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
          setQueryImage({
            previewUrl: dataUrl,
            imageBase64: dataUrl,
            key: `${Date.now()}-${file.size}-${w}x${h}`,
          });
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : coreT`Failed to read image`);
      }
    },
    [showToast],
  );

  useEventListener(
    active &&
      activeTab === "gallery" &&
      galleryChannel === "visual" &&
      selectedIdx === null &&
      !configOpen
      ? window
      : null,
    "paste",
    (e: ClipboardEvent) => {
      const itemsList = e.clipboardData?.items;
      if (!itemsList) return;
      for (let i = 0; i < itemsList.length; i += 1) {
        const entry = itemsList[i];
        if (entry?.kind === "file" && entry.type.startsWith("image/")) {
          const file = entry.getAsFile();
          if (file) {
            e.preventDefault();
            void handleImageSearchFile(file);
            return;
          }
        }
      }
    },
  );

  useEffect(() => {
    return () => {
      prefetchBufferRef.current?.clear();
    };
  }, []);

  useEffect(() => {
    if (!visualGalleryEnabled) return;
    void fetchGallery(false);
  }, [fetchGallery, visualGalleryEnabled]);

  useEffect(() => {
    if (!visualGalleryEnabled) return;
    let cancelled = false;
    loomInspirationApi
      .getGalleryFacets({})
      .then((res) => {
        if (!cancelled) setVisualFacets(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [visualGalleryEnabled]);

  // Responsive masonry column count synced to container width before first paint
  useLayoutEffect(() => {
    if (!active || activeTab !== "gallery" || galleryChannel !== "visual") return;
    const container = galleryScrollRef.current;
    if (!container) return;
    if (container.clientWidth > 0) {
      lastMeasuredVisualContainerWidth = container.clientWidth;
      setColumnCount(computeVisualColumnCount(container.clientWidth));
    }
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? container.clientWidth;
      if (w <= 0) return;
      lastMeasuredVisualContainerWidth = w;
      const next = computeVisualColumnCount(w);
      setColumnCount((prev) => (prev === next ? prev : next));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [active, activeTab, galleryChannel]);

  useEffect(() => {
    if (!colorPick) return;
    galleryScrollRef.current?.scrollTo({ top: 0 });
  }, [colorPick]);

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
        rootMargin: "0px 0px 900px 0px",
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

  const filterSignature = useMemo(
    () =>
      JSON.stringify({
        q: committedQuery,
        p: purpose ?? "",
        sm: subject ?? "",
        c: colorPick?.hex ?? "",
        so: sort,
        sd: sort === "random" ? seed : 0,
      }),
    [colorPick, committedQuery, purpose, seed, sort, subject],
  );

  const gridResetKey = useMemo(
    () =>
      JSON.stringify({
        q: committedQuery,
        p: purpose ?? "",
        sm: subject ?? "",
        so: sort,
        sd: sort === "random" ? seed : 0,
      }),
    [committedQuery, purpose, seed, sort, subject],
  );

  // 6-lane parallel facet-sharded expansion for Infinite Wall mode beyond cloud search's 300-item cursor cap
  const infiniteExpansionBusyRef = useRef(false);
  const [infiniteExhausted, setInfiniteExhausted] = useState(false);
  const infiniteExhaustedRef = useRef(false);
  const infiniteShardsRef = useRef<FacetShardCursor[]>([]);
  const infiniteShardIdxRef = useRef(0);

  useEffect(() => {
    infiniteExpansionBusyRef.current = false;
    infiniteExhaustedRef.current = false;
    setInfiniteExhausted(false);
    infiniteShardsRef.current = buildFacetShardQueue(
      { purpose, colorActive: Boolean(colorPick) },
      visualFacets,
    );
    infiniteShardIdxRef.current = 0;
  }, [colorPick, filterSignature, purpose, visualFacets]);

  const handleInfiniteExpand = useCallback(
    (missingVisibleCells: number) => {
      if (loadingGallery || infiniteExpansionBusyRef.current || infiniteExhaustedRef.current) {
        return;
      }

      // Launch 1..6 parallel lanes proportional to visible skeleton cells (~48 items/lane -> ~288 items/round)
      const laneCount = Math.max(1, Math.min(6, Math.ceil(missingVisibleCells / 48)));
      const seq = requestSeqRef.current;

      type LaneTask =
        | { readonly kind: "primary"; readonly cursor: string }
        | { readonly kind: "shard"; readonly shard: FacetShardCursor };

      const tasks: LaneTask[] = [];
      if (nextCursorRef.current) {
        tasks.push({ kind: "primary", cursor: nextCursorRef.current });
      }

      // Round-robin pick distinct unfinished facet shards for parallel expansion
      const shards = infiniteShardsRef.current;
      const pickedKeys = new Set<string>();
      if (shards.length > 0) {
        let scanned = 0;
        while (tasks.length < laneCount && scanned < shards.length) {
          const idx = infiniteShardIdxRef.current % shards.length;
          infiniteShardIdxRef.current += 1;
          scanned += 1;
          const shard = shards[idx];
          if (!shard || shard.done || pickedKeys.has(shard.key)) continue;
          pickedKeys.add(shard.key);
          tasks.push({ kind: "shard", shard });
        }
      }

      if (tasks.length === 0) {
        infiniteExhaustedRef.current = true;
        setInfiniteExhausted(true);
        return;
      }

      infiniteExpansionBusyRef.current = true;

      const promises = tasks.map((task) => {
        if (task.kind === "primary") {
          return loomInspirationApi
            .searchGallery({
              q: committedQuery || undefined,
              purpose,
              subjectMode: subject,
              colors: searchColors,
              sort,
              seed: sort === "random" ? seed : undefined,
              cursor: task.cursor,
              limit: 100,
            })
            .then((res) => ({ task, res }))
            .catch(() => ({ task, res: null as PromptGallerySearchResponse | null }));
        }
        return loomInspirationApi
          .searchGallery({
            q: committedQuery || undefined,
            purpose: task.shard.filter.purpose,
            style: task.shard.filter.style,
            aspect: task.shard.filter.aspect,
            tone: task.shard.filter.tone,
            hue: task.shard.filter.hue,
            subjectMode: subject,
            colors: searchColors,
            sort,
            seed: sort === "random" ? seed : undefined,
            cursor: task.shard.cursor ?? undefined,
            limit: 100,
          })
          .then((res) => ({ task, res }))
          .catch(() => ({ task, res: null as PromptGallerySearchResponse | null }));
      });

      void Promise.all(promises).then((outcomes) => {
        // Release lock BEFORE setItems so the canvas can immediately fire the next wave if skeletons remain
        infiniteExpansionBusyRef.current = false;
        if (seq !== requestSeqRef.current) return;

        const merged: PromptGalleryListItem[] = [];
        for (const { task, res } of outcomes) {
          if (task.kind === "primary") {
            if (res) {
              setNextCursor(res.nextCursor);
              for (const item of res.items) merged.push(item);
            }
          } else {
            task.shard.started = true;
            if (!res || !res.nextCursor || res.items.length === 0) {
              task.shard.cursor = null;
              task.shard.done = true;
            } else {
              task.shard.cursor = res.nextCursor;
            }
            if (res) {
              for (const item of res.items) merged.push(item);
            }
          }
        }

        const existingIds = new Set(itemsRef.current.map((x) => x.id));
        const fresh: PromptGalleryListItem[] = [];
        for (const item of merged) {
          if (existingIds.has(item.id)) continue;
          existingIds.add(item.id);
          fresh.push(item);
        }

        if (fresh.length > 0) {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const uniqueFresh = fresh.filter((x) => !seen.has(x.id));
            return uniqueFresh.length > 0 ? [...prev, ...uniqueFresh] : prev;
          });
        }

        const anyRemainingShard = infiniteShardsRef.current.some((s) => !s.done);
        if (!nextCursorRef.current && !anyRemainingShard) {
          infiniteExhaustedRef.current = true;
          setInfiniteExhausted(true);
        }
      });
    },
    [committedQuery, loadingGallery, purpose, searchColors, seed, sort, subject],
  );

  const galleryZoom = useGalleryZoom({
    enabled: active && activeTab === "gallery" && galleryChannel === "visual",
    autoColumns: columnCount,
    scrollContainer: galleryScrollEl,
  });

  // Pre-warm the compact R2 Sprite Atlas index during idle time on Visual Gallery so switching
  // to Infinite Wall or touching the color bar starts with all 25k posters ready at 0ms.
  useEffect(() => {
    if (!active || activeTab !== "gallery" || galleryChannel !== "visual" || atlasCatalog) return;
    return scheduleLowPriorityWork(() => {
      void loadVisualAtlasCatalog(undefined, withSpaceHeaders()).then((cat) => {
        if (cat) setAtlasCatalog(cat);
      });
    });
  }, [active, activeTab, atlasCatalog, galleryChannel]);

  // Eagerly load the Atlas index as soon as Infinite Wall or the color bar is actively used.
  const atlasWanted = galleryZoom.isInfiniteMode || colorBarArmed || colorPick !== null;
  useEffect(() => {
    if (!atlasWanted || atlasCatalog || atlasLoadFailed) return;
    let cancelled = false;
    void loadVisualAtlasCatalog(undefined, withSpaceHeaders()).then((cat) => {
      if (cancelled) return;
      if (cat) {
        setAtlasCatalog(cat);
      } else {
        setAtlasLoadFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [atlasWanted, atlasCatalog, atlasLoadFailed]);

  // Plain browsing reads straight from the full in-memory Atlas catalog: always on the Infinite Wall,
  // and in Masonry while a color is picked (0ms filter switch across the whole library).
  const atlasEligible = !committedQuery.trim() && !queryImage && !subject && !atlasLoadFailed;
  const waitingForAtlasInInfinite = galleryZoom.isInfiniteMode && atlasEligible && !atlasCatalog;
  const usingAtlasCatalog = colorRanksLocally && (galleryZoom.isInfiniteMode || colorPick !== null);
  const atlasItems = useMemo(() => {
    if (!usingAtlasCatalog || !atlasCatalog) return null;
    return filterAtlasItems(atlasCatalog, { query: "", purpose, sort, seed, colorScores });
  }, [usingAtlasCatalog, atlasCatalog, purpose, sort, seed, colorScores]);
  const infiniteDisplayItems = atlasItems ?? items;

  // Masonry reveals Atlas results a page at a time; the page count resets whenever filters change.
  const [localPage, setLocalPage] = useState({ key: "", count: LOCAL_MASONRY_PAGE });
  const localVisibleCount =
    localPage.key === filterSignature ? localPage.count : LOCAL_MASONRY_PAGE;
  const masonryItems = useMemo(
    () => (atlasItems ? atlasItems.slice(0, localVisibleCount) : items),
    [atlasItems, items, localVisibleCount],
  );
  const localHasMore = atlasItems !== null && localVisibleCount < atlasItems.length;

  useEffect(() => {
    if (!localHasMore || galleryZoom.isInfiniteMode) return;
    const root = galleryScrollRef.current;
    const sentinel = loadMoreSentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setLocalPage((prev) => ({
          key: filterSignature,
          count:
            (prev.key === filterSignature ? prev.count : LOCAL_MASONRY_PAGE) + LOCAL_MASONRY_PAGE,
        }));
      },
      { root, rootMargin: "0px 0px 900px 0px", threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [filterSignature, galleryZoom.isInfiniteMode, localHasMore, localVisibleCount]);

  // Balanced shortest-column masonry layout using each card's real aspect ratio
  const columns = useMemo(() => {
    if (galleryZoom.isInfiniteMode) return [];
    const count = Math.max(1, columnCount);
    const cols: PromptGalleryListItem[][] = Array.from({ length: count }, () => []);
    const heights = new Array<number>(count).fill(0);
    for (const item of masonryItems) {
      let shortest = 0;
      for (let c = 1; c < count; c++) {
        if (heights[c]! < heights[shortest]!) shortest = c;
      }
      cols[shortest]!.push(item);
      const { heightWeight } = parseAspectMeta(item.aspect);
      heights[shortest]! += heightWeight + 0.06;
    }
    return cols;
  }, [columnCount, galleryZoom.isInfiniteMode, masonryItems]);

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

  const activeDisplayItems = galleryZoom.isInfiniteMode
    ? infiniteDisplayItems
    : (atlasItems ?? items);
  const displayedCount = galleryZoom.isInfiniteMode
    ? infiniteDisplayItems.length
    : masonryItems.length;
  const activeDisplayItemsRef = useRef<readonly PromptGalleryListItem[]>(activeDisplayItems);
  activeDisplayItemsRef.current = activeDisplayItems;

  const handleSelectItem = useCallback((item: PromptGalleryListItem) => {
    const idx = activeDisplayItemsRef.current.findIndex((x) => x.id === item.id);
    if (idx >= 0) {
      setDetailOverrideItem(null);
      setSelectedIdx(idx);
    } else {
      setDetailOverrideItem(item);
      setSelectedIdx(null);
    }
  }, []);

  const handleAddCardToCanvas = useCallback(
    (item: PromptGalleryListItem) => {
      void onAddToCanvas(toActionPayload(item));
    },
    [onAddToCanvas, toActionPayload],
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

  const selectedItem =
    detailOverrideItem ??
    (selectedIdx !== null && activeDisplayItems[selectedIdx]
      ? activeDisplayItems[selectedIdx]!
      : null);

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
          <div
            role="group"
            aria-label={t`Visual search controls`}
            className={`app-no-drag flex shrink-0 items-center gap-1.5 rounded-full transition-colors ${
              imageDragActive ? "ring-2 ring-primary/50" : ""
            }`}
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes("Files")) {
                e.preventDefault();
                setImageDragActive(true);
              }
            }}
            onDragLeave={() => setImageDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setImageDragActive(false);
              const file = e.dataTransfer?.files?.[0];
              if (file) void handleImageSearchFile(file);
            }}
          >
            <input
              ref={imageFileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void handleImageSearchFile(file);
              }}
            />
            {queryImage ? (
              <div className="inline-flex h-7 items-center gap-1 rounded-full border border-border/70 bg-card pl-1 pr-1.5 shadow-xs">
                <img
                  src={queryImage.previewUrl}
                  alt=""
                  aria-hidden="true"
                  className="size-5 rounded-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => setQueryImage(null)}
                  aria-label={t`Clear reference image`}
                  className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </div>
            ) : null}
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
                label={queryImage ? t`Refine style with words` : t`Search keywords or --sref`}
                placeholder={queryImage ? t`Refine style with words` : t`Search keywords or --sref`}
                shape="pill"
                size="sm"
                surface="muted"
              />
            </form>
            <button
              type="button"
              onClick={() => imageFileInputRef.current?.click()}
              aria-label={t`Search by image`}
              title={t`Search by image (click, drop, or paste)`}
              className={`inline-flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
                queryImage
                  ? "bg-foreground text-background"
                  : "bg-secondary/70 text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <ImagePlus className="size-3.5" />
            </button>
            <div className="inline-flex items-center gap-0.5 rounded-full bg-secondary/70 p-0.5">
              <button
                type="button"
                aria-pressed={galleryZoom.viewMode === "masonry"}
                onClick={() => galleryZoom.setViewMode("masonry")}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                  galleryZoom.viewMode === "masonry"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <LayoutGrid className="size-3.5" />
                <span>
                  {resolveExploreLabel(
                    msg({ id: "gallery.view.masonry", message: "Masonry" }),
                    "瀑布流",
                    i18n,
                  )}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={galleryZoom.viewMode === "infinite"}
                onClick={() => galleryZoom.setViewMode("infinite")}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                  galleryZoom.viewMode === "infinite"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Move className="size-3.5" />
                <span>
                  {resolveExploreLabel(
                    msg({ id: "gallery.view.infinite", message: "Infinite Wall" }),
                    "无限墙",
                    i18n,
                  )}
                </span>
              </button>
            </div>
            <div className="inline-flex items-center gap-0.5 rounded-full bg-secondary/70 p-0.5">
              <button
                type="button"
                onClick={() => setSort("score")}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                  sort === "score"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Sparkles className="size-3.5" />
                <span>
                  {resolveExploreLabel(
                    msg({ id: "gallery.sort.score", message: "Top Rated" }),
                    "精选推荐",
                    i18n,
                  )}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSort("latest")}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                  sort === "latest"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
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
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                  sort === "random"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Shuffle className="size-3.5" />
                <span>
                  {resolveExploreLabel(
                    msg({ id: "gallery.sort.random", message: "Discover" }),
                    "随机漫游",
                    i18n,
                  )}
                </span>
              </button>
            </div>
          </div>
        ) : activeTab === "gallery" &&
          (galleryChannel === "web" ||
            galleryChannel === "dataviz" ||
            galleryChannel === "slides") ? (
          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <ListSearchInput
              query={webSearchInput}
              setQuery={setWebSearchInput}
              label={
                galleryChannel === "slides" || galleryChannel === "dataviz"
                  ? resolveExploreLabel(
                      msg`Search slides, charts, diagrams, KPI, timelines`,
                      "\u641c\u7d22\u6f14\u793a\u9875\u3001\u56fe\u8868\u3001\u67b6\u6784\u56fe\u3001KPI\u3001\u65f6\u95f4\u8f74",
                      i18n,
                    )
                  : t`Search websites, hero, 404, pricing, styles`
              }
              placeholder={
                galleryChannel === "slides" || galleryChannel === "dataviz"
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
            <div className="inline-flex items-center gap-0.5 rounded-full bg-secondary/70 p-0.5">
              <button
                type="button"
                onClick={() => setWebSort("score")}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                  webSort === "score"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Sparkles className="size-3.5" />
                <span>
                  {resolveExploreLabel(
                    msg({ id: "gallery.sort.score", message: "Top Rated" }),
                    "精选推荐",
                    i18n,
                  )}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setWebSort("latest")}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                  webSort === "latest"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Clock className="size-3.5" />
                <span>{t`Latest`}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebSort("random");
                  setWebSeed(Math.floor(Math.random() * 100000));
                }}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                  webSort === "random"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Shuffle className="size-3.5" />
                <span>
                  {resolveExploreLabel(
                    msg({ id: "gallery.sort.random", message: "Discover" }),
                    "随机漫游",
                    i18n,
                  )}
                </span>
              </button>
            </div>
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
        ) : activeTab === "gallery" && galleryChannel === "motion" ? (
          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <ListSearchInput
              query={motionSearchInput}
              setQuery={setMotionSearchInput}
              label={t`Search motion blocks by interaction, feel, or scene`}
              placeholder={resolveExploreLabel(
                msg`Search flip, dock, odometer, scroll…`,
                "\u641c\u7d22\u7ffb\u9762\u3001Dock\u3001\u6eda\u8f6e\u6570\u5b57\u3001\u5806\u53e0\u2026",
                i18n,
              )}
              shape="pill"
              size="sm"
              surface="muted"
              className="w-60"
            />
          </div>
        ) : (
          <div />
        )}
      </ShellTopBarSlot>

      {/* Main Content */}
      {activeTab === "gallery" && galleryChannel === "motion" ? (
        <LoomMotionInspirationView
          visualGalleryEnabled={visualGalleryEnabled}
          channelCounts={galleryChannelCounts}
          searchQuery={motionSearchInput}
          onSwitchChannel={handleSelectGalleryChannel}
          onUseMotion={onUseMotion}
        />
      ) : activeTab === "gallery" && galleryChannel === "design-system" ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <LoomExploreFilterSidebar ariaLabel={t`Design systems filter sidebar`}>
            <ExploreChannelGroup
              title={t`Content Type`}
              ariaLabel={t`Content Type`}
              hideActiveDot
              options={visibleGalleryChannels}
              activeId="web"
              onSelect={handleSelectGalleryChannel}
            />

            <ExploreFilterSection
              title={resolveExploreLabel(msg`UI Carrier`, "\u754c\u9762\u8f7d\u4f53", i18n)}
            >
              <ExploreSegmentedBar
                ariaLabel={resolveExploreLabel(msg`UI Carrier`, "\u754c\u9762\u8f7d\u4f53", i18n)}
                columns={2}
                options={[
                  { id: "app", label: msg`Apps`, zhFallback: "\u5e94\u7528" },
                  { id: "website", label: msg`Websites`, zhFallback: "\u7f51\u7ad9" },
                ]}
                activeId="website"
                onSelect={(nextCarrier) => {
                  if (nextCarrier === "app") {
                    setWebInitialPlatform("web");
                    setWebInitialScope("b-end");
                    setGalleryChannel("web");
                  }
                }}
              />
            </ExploreFilterSection>

            <ExploreFilterSection title={t`Page Scope`}>
              <ExploreSegmentedBar
                ariaLabel={t`Page Scope`}
                columns={2}
                options={[
                  {
                    id: "full-site",
                    label: msg`Full Site`,
                    zhFallback: "\u6574\u7ad9",
                    title:
                      dsTotalDisplayCount > 0
                        ? `${t`Full Site`} (${dsTotalDisplayCount})`
                        : undefined,
                  },
                  { id: "section", label: msg`Sections`, zhFallback: "\u533a\u5757" },
                ]}
                activeId="full-site"
                onSelect={(nextScope) => {
                  if (nextScope === "section") {
                    setWebInitialPlatform("web");
                    setWebInitialScope("section");
                    setGalleryChannel("web");
                  }
                }}
              />
            </ExploreFilterSection>

            <ExploreFilterSection
              title={resolveExploreLabel(msg`Website Category`, "\u7f51\u7ad9\u5206\u7c7b", i18n)}
            >
              <ExploreFilterGrid>
                {DESIGN_SYSTEM_WEBSITE_CATEGORY_OPTIONS.map((opt) => {
                  const active = dsFilters.websiteCategory === opt.id;
                  const optLabel = resolveExploreLabel(opt.label, opt.zhFallback, i18n);
                  const count = dsFilterCounts.websiteCategory[opt.id] ?? 0;
                  return (
                    <ExploreFilterPill
                      key={opt.id}
                      title={dsTotalDisplayCount > 0 ? `${optLabel} (${count})` : optLabel}
                      active={active}
                      onClick={() =>
                        setDsFilters((prev) => ({
                          ...prev,
                          websiteCategory: active ? "" : opt.id,
                        }))
                      }
                    >
                      <span className="truncate">{optLabel}</span>
                    </ExploreFilterPill>
                  );
                })}
              </ExploreFilterGrid>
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

            <ExploreFilterSection
              title={t`Brand Hue`}
              actionLabel={dsFilters.colorHue ? t`All` : undefined}
              onAction={() => setDsFilters((prev) => ({ ...prev, colorHue: "" }))}
            >
              <ExploreBrandHueRow
                ariaLabel={t`Brand Hue`}
                options={DESIGN_SYSTEM_HUE_OPTIONS}
                activeId={dsFilters.colorHue}
                counts={dsFilterCounts.colorHue}
                showCounts={dsTotalDisplayCount > 0}
                onSelect={(nextHue) =>
                  setDsFilters((prev) => ({
                    ...prev,
                    colorHue: nextHue,
                  }))
                }
              />
            </ExploreFilterSection>

            <ExploreFilterSection title={t`Visual Style`}>
              <ExploreFilterGrid>
                <ExploreFilterPill
                  active={!dsFilters.style}
                  onClick={() => setDsFilters((prev) => ({ ...prev, style: "" }))}
                >
                  <span className="truncate">{t`All`}</span>
                </ExploreFilterPill>
                {DESIGN_SYSTEM_STYLE_OPTIONS.map((opt) => {
                  const active = dsFilters.style === opt.id;
                  const optLabel = i18n._(opt.label);
                  const count = dsFilterCounts.style[opt.id] ?? 0;
                  return (
                    <ExploreFilterPill
                      key={opt.id}
                      title={dsTotalDisplayCount > 0 ? `${optLabel} (${count})` : optLabel}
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
                <ExploreFilterPill
                  active={!dsFilters.layout}
                  onClick={() => setDsFilters((prev) => ({ ...prev, layout: "" }))}
                >
                  <span className="truncate">{t`All`}</span>
                </ExploreFilterPill>
                {DESIGN_SYSTEM_LAYOUT_OPTIONS.map((opt) => {
                  const active = dsFilters.layout === opt.id;
                  const optLabel = i18n._(opt.label);
                  const count = dsFilterCounts.layout[opt.id] ?? 0;
                  return (
                    <ExploreFilterPill
                      key={opt.id}
                      title={dsTotalDisplayCount > 0 ? `${optLabel} (${count})` : optLabel}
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

            <ExploreFilterSection
              title={t`Typography`}
              actionLabel={dsFilters.fontStyle ? t`All` : undefined}
              onAction={() => setDsFilters((prev) => ({ ...prev, fontStyle: "" }))}
            >
              <ExploreSegmentedBar
                ariaLabel={t`Typography`}
                columns={3}
                options={DESIGN_SYSTEM_FONT_OPTIONS.map((opt) => ({
                  id: opt.id,
                  label: opt.label,
                  title:
                    dsTotalDisplayCount > 0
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
              onMarketMetaChange={handleDsMarketMetaChange}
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
          galleryChannel === "dataviz" ||
          galleryChannel === "slides") ? (
        <LoomWebInspirationView
          key={`${galleryChannel}:${webInitialPlatform}:${webInitialScope}:${slidesInitialScope}`}
          mode={galleryChannel}
          initialPlatform={webInitialPlatform}
          initialWebScope={webInitialScope}
          initialSlidesScope={slidesInitialScope}
          fullSiteCount={dsTotalDisplayCount > 0 ? dsTotalDisplayCount : undefined}
          channelCounts={galleryChannelCounts}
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
              galleryChannel === "slides" || galleryChannel === "dataviz"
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
                captureMode: useLiveUrlMode ? "deep" : "quick",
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
          onAddToCanvas={async (webItem: WebInspirationItem) => {
            const hasLiveUrl = Boolean(webItem.liveUrl && /^https?:\/\//i.test(webItem.liveUrl));
            const isLiveBrowserCard = webItem.carrier === "live-page" && hasLiveUrl;
            try {
              await onAddToCanvas({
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
              return true;
            } catch (error) {
              toast.error(
                humanizeUiError(error, t`Failed to add to canvas, please try again later`),
              );
              return false;
            }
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
              hideActiveDot
              options={visibleGalleryChannels}
              activeId={galleryChannel}
              onSelect={handleSelectGalleryChannel}
            />

            {/* 2. Subject / Purpose — 100% online API driven */}
            {(visualFacets?.purposes?.length ?? 0) > 0 ? (
              <ExploreFilterSection
                title={t`Subject`}
                actionLabel={purpose ? t`Reset` : undefined}
                onAction={() => setPurpose(undefined)}
              >
                <ExploreFilterGrid>
                  <ExploreFilterPill
                    active={purpose === undefined}
                    onClick={() => setPurpose(undefined)}
                  >
                    <span className="truncate">{t`All Inspiration`}</span>
                  </ExploreFilterPill>
                  {(visualFacets?.purposes ?? []).map((entry) => {
                    const active = purpose === entry.value;
                    const meta = PURPOSE_BUCKET_META[entry.value];
                    const bucketLabel = meta
                      ? resolveExploreLabel(meta.label, meta.zh, i18n)
                      : entry.value;
                    return (
                      <ExploreFilterPill
                        key={entry.value}
                        title={`${bucketLabel} (${entry.count})`}
                        active={active}
                        onClick={() => setPurpose(active ? undefined : entry.value)}
                      >
                        <span className="truncate">{bucketLabel}</span>
                      </ExploreFilterPill>
                    );
                  })}
                </ExploreFilterGrid>
              </ExploreFilterSection>
            ) : null}

            <ExploreFilterSection
              title={resolveExploreLabel(
                SUBJECT_SECTION_LABEL.label,
                SUBJECT_SECTION_LABEL.zhFallback,
                i18n,
              )}
            >
              <ExploreSegmentedBar
                ariaLabel={resolveExploreLabel(
                  SUBJECT_SECTION_LABEL.label,
                  SUBJECT_SECTION_LABEL.zhFallback,
                  i18n,
                )}
                columns={3}
                options={SUBJECT_OPTIONS}
                activeId={subject}
                onSelect={(next) => setSubject((cur) => (cur === next ? undefined : next))}
              />
            </ExploreFilterSection>

            <ExploreFilterSection
              title={resolveExploreLabel(
                GALLERY_COLOR_SECTION_LABEL.label,
                GALLERY_COLOR_SECTION_LABEL.zhFallback,
                i18n,
              )}
              actionLabel={colorPick ? t`All` : undefined}
              onAction={() => setColorPick(null)}
            >
              <GalleryColorBar
                value={colorPick}
                onChange={setColorPick}
                onArm={() => setColorBarArmed(true)}
                commitIntervalMs={colorRanksLocally ? 0 : 220}
                ariaLabel={resolveExploreLabel(
                  GALLERY_COLOR_SECTION_LABEL.label,
                  GALLERY_COLOR_SECTION_LABEL.zhFallback,
                  i18n,
                )}
                nameOf={(name) =>
                  resolveExploreLabel(
                    GALLERY_COLOR_NAME_LABELS[name].label,
                    GALLERY_COLOR_NAME_LABELS[name].zhFallback,
                    i18n,
                  )
                }
              />
            </ExploreFilterSection>
          </LoomExploreFilterSidebar>

          {/* Main Gallery Grid — 100% pure full-bleed waterfall or 2D infinite poster canvas */}
          <main
            ref={setGalleryScrollNode}
            className={`rk-scroll relative flex min-w-0 flex-1 flex-col ${
              galleryZoom.isInfiniteMode ? "gap-0 overflow-hidden p-0" : "gap-4 overflow-y-auto p-4"
            }`}
          >
            {loadingGallery && displayedCount === 0 && !atlasItems ? (
              <InspirationMasonrySkeleton
                variant="visual"
                columns={columnCount}
                itemsPerColumn={4}
                srLabel={t`Loading inspiration gallery…`}
              />
            ) : displayedCount === 0 ? (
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
                      {t`Try another color, category or keywords, or click "Surprise Me" for random picks.`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput("");
                        setCommittedQuery("");
                        setPurpose(undefined);
                        setSubject(undefined);
                        setColorPick(null);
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
                        setSubject(undefined);
                        setColorPick(null);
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
                <InspirationTopProgressBar
                  active={waitingForAtlasInInfinite || (loadingGallery && items.length > 0)}
                />
                {galleryZoom.isInfiniteMode ? (
                  waitingForAtlasInInfinite ? (
                    <div className="relative flex size-full flex-1 items-center justify-center bg-muted/20" />
                  ) : (
                    <VisualGalleryCanvas
                      items={infiniteDisplayItems}
                      initialColumns={galleryZoom.entryColumns}
                      filterSignature={filterSignature}
                      loading={usingAtlasCatalog ? false : loadingGallery}
                      hasMoreExpansion={
                        usingAtlasCatalog ? false : Boolean(nextCursor) || !infiniteExhausted
                      }
                      atlasSlotById={atlasCatalog?.slotById}
                      atlasSheetBaseUrl={atlasCatalog?.sheetBaseUrl}
                      onNeedMoreItems={handleInfiniteExpand}
                      onSelect={handleSelectItem}
                      onAddToCanvas={handleAddCardToCanvas}
                    />
                  )
                ) : (
                  <>
                    <div
                      key={gridResetKey}
                      className={`flex items-start gap-3 transition-opacity duration-150 ${
                        loadingGallery ? "opacity-75" : "opacity-100"
                      }`}
                    >
                      {columns.map((colItems, colIdx) => (
                        <MasonryColumn
                          key={colIdx}
                          columnIndex={colIdx}
                          items={colItems}
                          showTailSkeleton={loadingMore}
                          onSelect={handleSelectItem}
                          onAddToCanvas={handleAddCardToCanvas}
                        />
                      ))}
                    </div>

                    {/* Infinite scroll sentinel & status footer */}
                    <div
                      ref={loadMoreSentinelRef}
                      className="flex min-h-8 items-center justify-center py-3 text-label text-muted-foreground"
                    >
                      {loadingMore ? (
                        <span className="sr-only">{t`Loading more inspiration…`}</span>
                      ) : loadMoreError && nextCursor ? (
                        <button
                          type="button"
                          onClick={() => void fetchGallery(true, nextCursor)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card/90 px-4 py-1.5 text-label font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                        >
                          <RefreshCw className="size-3.5" />
                          <span>{t`Failed to load, click to retry`}</span>
                        </button>
                      ) : atlasItems ? (
                        localHasMore ? null : (
                          <span>{t`Showing all ${atlasItems.length} inspirations`}</span>
                        )
                      ) : !nextCursor ? (
                        <span>{t`Showing all ${items.length} inspirations`}</span>
                      ) : null}
                    </div>
                  </>
                )}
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
        searchId={lastSearchId}
        onSelectItem={(nextItem) => {
          const foundIdx = activeDisplayItems.findIndex((x) => x.id === nextItem.id);
          if (foundIdx >= 0) {
            setDetailOverrideItem(null);
            setSelectedIdx(foundIdx);
          } else {
            setDetailOverrideItem(nextItem);
          }
        }}
        onClose={() => {
          setDetailOverrideItem(null);
          setSelectedIdx(null);
        }}
        onPrev={() => {
          setDetailOverrideItem(null);
          if (selectedIdx === null || activeDisplayItems.length === 0) return;
          setSelectedIdx((selectedIdx - 1 + activeDisplayItems.length) % activeDisplayItems.length);
        }}
        onNext={() => {
          setDetailOverrideItem(null);
          if (selectedIdx === null || activeDisplayItems.length === 0) return;
          setSelectedIdx((selectedIdx + 1) % activeDisplayItems.length);
        }}
        onHide={(it) => void handleHideItem(it)}
        onRemix={async (payload) => {
          await onRemix(payload);
          setDetailOverrideItem(null);
          setSelectedIdx(null);
        }}
        onSaveToLibrary={async (payload) => {
          await onSaveToLibrary(payload);
        }}
        onAddToCanvas={async (payload) => {
          await onAddToCanvas(payload);
          setDetailOverrideItem(null);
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
