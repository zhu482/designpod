import type {
  MotionInspirationFacets,
  MotionInspirationIndexItem,
  MotionInspirationItemDetail,
  MotionInspirationPreviewTheme,
} from "@designpod/canvas-contracts/inspiration";
import { useTimeout } from "@designpod/chat-ui/hooks";
import { bestEffort } from "@designpod/logging/best-effort";
import { humanizeUiError, toast } from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Check, Copy, RefreshCw, Sparkles } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  InspirationTopProgressBar,
  ProgressiveGalleryImage,
} from "../../../components/inspiration/InspirationLoadingPrimitives";
import { shouldAutoPrefetch } from "../../../components/inspiration/inspiration-prefetch";
import { loomInspirationApi } from "../../../lib/loom/loom-api-client";
import {
  AssetEditorialCard,
  AssetIconButton,
  AssetPrimaryButton,
  AssetTagPills,
  LoomAssetPreviewModal,
} from "./LoomAssetPreviewModal";
import {
  ExploreChannelGroup,
  ExploreFilterGrid,
  ExploreFilterPill,
  ExploreFilterSection,
  LoomExploreFilterSidebar,
  resolveExploreLabel,
} from "./LoomExploreFilterSidebar";
import { GalleryCardBottomAction } from "./LoomGalleryCardOverlay";
import type { GalleryChannel, GalleryChannelCounts } from "./LoomWebInspirationView";
import { GALLERY_CHANNEL_OPTIONS } from "./LoomWebInspirationView";

export interface UseMotionPayload {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
}

const ENERGY_ROLE_META: Readonly<
  Record<string, { readonly label: MessageDescriptor; readonly zh: string }>
> = {
  signature: {
    label: msg`Signature`,
    zh: "\u62db\u724c\u9ad8\u6f6e",
  },
  choreographed: {
    label: msg`Choreographed`,
    zh: "\u4e3b\u53d9\u4e8b",
  },
  micro: {
    label: msg`Micro`,
    zh: "\u514b\u5236\u5fae\u52a8\u6548",
  },
};

const FEEL_META: Readonly<
  Record<string, { readonly label: MessageDescriptor; readonly zh: string }>
> = {
  crisp: { label: msg`Crisp`, zh: "\u5e72\u8106" },
  heavy: { label: msg`Heavy`, zh: "\u6c89\u7a33" },
  smooth: { label: msg`Smooth`, zh: "\u987a\u6ed1" },
  fluid: { label: msg`Fluid`, zh: "\u6db2\u6001" },
  light: { label: msg`Light`, zh: "\u8f7b\u76c8" },
};

const CATEGORY_META: Readonly<
  Record<string, { readonly label: MessageDescriptor; readonly zh: string }>
> = {
  interactions: {
    label: msg`Interactions`,
    zh: "\u4ea4\u4e92\u53cd\u9988",
  },
  transitions: {
    label: msg`Transitions`,
    zh: "\u8f6c\u573a\u53d8\u5f62",
  },
  "camera-spatial": {
    label: msg`Spatial`,
    zh: "\u955c\u5934\u7a7a\u95f4",
  },
  typography: {
    label: msg`Typography`,
    zh: "\u56fe\u6587\u6392\u7248",
  },
  "media-showcase": {
    label: msg`Media`,
    zh: "\u5a92\u4f53\u5c55\u793a",
  },
  "data-callouts": {
    label: msg`Metrics`,
    zh: "\u6570\u636e\u52a8\u6548",
  },
  "surfaces-optics": {
    label: msg`Optics`,
    zh: "\u8d28\u611f\u5149\u5b66",
  },
};

const DRIVER_META: Readonly<
  Record<string, { readonly label: MessageDescriptor; readonly zh: string }>
> = {
  timeline: { label: msg`Timeline`, zh: "\u65f6\u95f4\u8f74" },
  scroll: { label: msg`Scroll`, zh: "\u6eda\u8f6e\u9a71\u52a8" },
  pointer: { label: msg`Pointer`, zh: "\u6307\u9488\u8ddf\u968f" },
  click: { label: msg`Click`, zh: "\u70b9\u51fb\u89e6\u53d1" },
};

const NARRATIVE_JOB_META: Readonly<
  Record<string, { readonly label: MessageDescriptor; readonly zh: string }>
> = {
  "prove-contrast": { label: msg`Contrast`, zh: "\u524d\u540e\u5bf9\u6bd4" },
  "reveal-payoff": { label: msg`Reveal Payoff`, zh: "\u63ed\u793a\u7ed3\u8bba" },
  "unpack-steps": { label: msg`Unpack Steps`, zh: "\u5206\u6b65\u5c55\u5f00" },
  "focus-on-detail": { label: msg`Focus Detail`, zh: "\u805a\u7126\u7ec6\u8282" },
  "elevate-number": { label: msg`Highlight Metric`, zh: "\u653e\u5927\u6307\u6807" },
  "reward-interaction": { label: msg`Interactive Feedback`, zh: "\u4ea4\u4e92\u53cd\u9988" },
  "establish-atmosphere": { label: msg`Atmosphere`, zh: "\u5f00\u573a\u6c1b\u56f4" },
  "organize-items": { label: msg`Organize`, zh: "\u6392\u5e8f\u6574\u7406" },
};

const ENERGY_ORDER: Readonly<Record<string, number>> = {
  signature: 0,
  choreographed: 1,
  micro: 2,
};

function useDocumentDarkMode(): boolean {
  const [dark, setDark] = useState<boolean>(() =>
    typeof document !== "undefined" ? document.documentElement.classList.contains("dark") : false,
  );
  useEffect(() => {
    if (typeof document === "undefined") return;
    const el = document.documentElement;
    const sync = () => setDark(el.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

const CARD_STAGE_WIDTH = 960;
const CARD_STAGE_HEIGHT = 600;
const HOVER_PREVIEW_DELAY_MS = 120;

let cachedMotionDefault: {
  readonly items: readonly MotionInspirationIndexItem[];
  readonly facets: MotionInspirationFacets;
} | null = null;
let motionWarmAttempted = false;

function sortMotionItems(
  list: readonly MotionInspirationIndexItem[],
): readonly MotionInspirationIndexItem[] {
  return [...list].sort((a, b) => {
    const ra = ENERGY_ORDER[a.energy_role ?? ""] ?? 9;
    const rb = ENERGY_ORDER[b.energy_role ?? ""] ?? 9;
    if (ra !== rb) return ra - rb;
    return (b.quality_score ?? 0) - (a.quality_score ?? 0);
  });
}

/**
 * Background pre-warms the default unfiltered Motion channel catalog so switching to Motion opens at 0ms.
 */
export function warmMotionChannelDefault(): void {
  if (!shouldAutoPrefetch() || motionWarmAttempted || cachedMotionDefault) return;
  motionWarmAttempted = true;
  void bestEffort(
    "inspiration.warm.motion",
    loomInspirationApi.searchMotion({ limit: 500 }).then((res) => {
      if (!res || res.items.length === 0) return;
      cachedMotionDefault = {
        items: sortMotionItems(res.items),
        facets: res.facets,
      };
    }),
  );
}

const MotionGalleryCard = memo(function MotionGalleryCard({
  item,
  index,
  previewTheme,
  livePreviewActive,
  onHoverStart,
  onHoverEnd,
  onSelect,
  onUseMotion,
}: {
  readonly item: MotionInspirationIndexItem;
  readonly index: number;
  readonly previewTheme: MotionInspirationPreviewTheme;
  readonly livePreviewActive: boolean;
  readonly onHoverStart: (id: string) => void;
  readonly onHoverEnd: (id: string) => void;
  readonly onSelect: (item: MotionInspirationIndexItem) => void;
  readonly onUseMotion?: ((payload: UseMotionPayload) => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const [posterBroken, setPosterBroken] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [stageScale, setStageScale] = useState(0.38);

  const posterUrl = useMemo(
    () => loomInspirationApi.getMotionPosterUrl(item.id, previewTheme),
    [item.id, previewTheme],
  );

  useEffect(() => {
    setPosterBroken(false);
  }, [posterUrl]);

  useEffect(() => {
    if (!livePreviewActive) {
      setIframeLoaded(false);
      return;
    }
    const box = stageBoxRef.current;
    if (!box) return;
    const syncScale = (width: number) => {
      if (width > 0) {
        setStageScale(width / CARD_STAGE_WIDTH);
      }
    };
    syncScale(box.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? box.clientWidth;
      syncScale(width);
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [livePreviewActive]);

  const previewUrl = useMemo(
    () =>
      loomInspirationApi.getMotionPreviewUrl(item.id, {
        theme: previewTheme,
        mode: "card",
        autoplay: true,
      }),
    [item.id, previewTheme],
  );

  const energyMeta = item.energy_role ? ENERGY_ROLE_META[item.energy_role] : undefined;
  const displayName =
    i18n.locale.toLowerCase().startsWith("zh") || !item.name_en ? item.name : item.name_en;

  return (
    <article
      data-testid={`motion-card-${item.id}`}
      onMouseEnter={() => onHoverStart(item.id)}
      onMouseLeave={() => onHoverEnd(item.id)}
      className="group flex min-w-0 flex-col"
    >
      <div
        ref={stageBoxRef}
        className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-border/55 bg-muted/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_34px_rgba(12,18,24,0.09)]"
      >
        {!posterBroken ? (
          <ProgressiveGalleryImage
            primarySrc={posterUrl}
            alt={displayName}
            eager={index < 12}
            trackPriority={index < 6}
            className="block size-full object-cover"
            containerClassName="relative size-full overflow-hidden"
            onBroken={() => setPosterBroken(true)}
          />
        ) : null}

        {/* Single-Card Live Preview Overlay — mounted ONLY for the actively hovered card */}
        {livePreviewActive || posterBroken ? (
          <iframe
            src={previewUrl}
            title={displayName}
            sandbox="allow-scripts allow-same-origin"
            onLoad={() => setIframeLoaded(true)}
            style={{
              width: `${CARD_STAGE_WIDTH}px`,
              height: `${CARD_STAGE_HEIGHT}px`,
              transform: `scale(${stageScale.toFixed(4)})`,
              transformOrigin: "top left",
            }}
            className={`pointer-events-none absolute top-0 left-0 block border-0 transition-opacity duration-200 ${
              iframeLoaded ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : null}

        <button
          type="button"
          onClick={() => onSelect(item)}
          aria-label={displayName}
          className="absolute inset-0 z-10 cursor-pointer bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />

        {onUseMotion ? (
          <GalleryCardBottomAction
            label={t`Use in chat`}
            icon={<Sparkles className="size-3.5" />}
            onClick={() => onUseMotion({ id: item.id, name: displayName, summary: item.summary })}
          />
        ) : null}
      </div>

      {/* Pure Single-Line Footer Outside Card — identical to WebInspirationCard */}
      <div className="mt-2 flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={() => onSelect(item)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <span className="truncate text-body-sm font-medium text-foreground/90 group-hover:text-foreground">
            {displayName}
          </span>
        </button>
        {energyMeta ? (
          <span className="shrink-0 text-caption text-muted-foreground">
            {resolveExploreLabel(energyMeta.label, energyMeta.zh, i18n)}
          </span>
        ) : null}
      </div>
    </article>
  );
});

export function LoomMotionInspirationView({
  visualGalleryEnabled,
  channelCounts,
  searchQuery,
  onSwitchChannel,
  onUseMotion,
}: {
  readonly visualGalleryEnabled: boolean;
  readonly channelCounts?: GalleryChannelCounts | undefined;
  readonly searchQuery: string;
  readonly onSwitchChannel: (channel: GalleryChannel) => void;
  readonly onUseMotion?: ((payload: UseMotionPayload) => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const isDocDark = useDocumentDarkMode();
  const previewTheme: MotionInspirationPreviewTheme = isDocDark ? "obsidian" : "paper";

  const [energyRole, setEnergyRole] = useState<string>("");
  const [feel, setFeel] = useState<string>("");
  const [category, setCategory] = useState<string>("");
  const initialDefaultMotion =
    !searchQuery.trim() && shouldAutoPrefetch() ? cachedMotionDefault : null;
  const [items, setItems] = useState<readonly MotionInspirationIndexItem[]>(
    () => initialDefaultMotion?.items ?? [],
  );
  const [facets, setFacets] = useState<MotionInspirationFacets | null>(
    () => initialDefaultMotion?.facets ?? null,
  );
  const [loading, setLoading] = useState(() => initialDefaultMotion === null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MotionInspirationItemDetail | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [pendingHoverId, setPendingHoverId] = useState<string | null>(null);
  const [activeHoverId, setActiveHoverId] = useState<string | null>(null);

  useTimeout(() => setCopiedCode(false), copiedCode ? 1800 : null);
  useTimeout(
    () => {
      if (pendingHoverId && !selectedId) {
        setActiveHoverId(pendingHoverId);
      }
    },
    pendingHoverId && !selectedId && activeHoverId !== pendingHoverId
      ? HOVER_PREVIEW_DELAY_MS
      : null,
  );

  const handleCardHoverStart = useCallback((id: string) => {
    setPendingHoverId(id);
  }, []);

  const handleCardHoverEnd = useCallback((id: string) => {
    setPendingHoverId((cur) => (cur === id ? null : cur));
    setActiveHoverId((cur) => (cur === id ? null : cur));
  }, []);

  useEffect(() => {
    const isUnfiltered = !searchQuery.trim() && !energyRole && !feel && !category;
    if (isUnfiltered && shouldAutoPrefetch() && cachedMotionDefault) {
      setItems(cachedMotionDefault.items);
      setFacets(cachedMotionDefault.facets);
      setLoading(false);
      setLoadError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    loomInspirationApi
      .searchMotion({
        q: searchQuery.trim() || undefined,
        energyRole: energyRole || undefined,
        feel: feel || undefined,
        category: category || undefined,
        limit: 500,
      })
      .then((res) => {
        if (cancelled) return;
        const sorted = sortMotionItems(res.items);
        if (isUnfiltered && shouldAutoPrefetch()) {
          cachedMotionDefault = { items: sorted, facets: res.facets };
        }
        setItems(sorted);
        setFacets(res.facets);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(humanizeUiError(err, t`Failed to load motion inspiration`));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [searchQuery, energyRole, feel, category, t]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetail(null);
    loomInspirationApi
      .getMotionItem(selectedId)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const selectedIndex = useMemo(
    () => (selectedId ? items.findIndex((it) => it.id === selectedId) : -1),
    [items, selectedId],
  );
  const selectedItem = selectedIndex >= 0 ? items[selectedIndex] : null;

  const hasFilters = Boolean(energyRole || feel || category || searchQuery.trim());
  const resetFilters = useCallback(() => {
    setEnergyRole("");
    setFeel("");
    setCategory("");
  }, []);

  const channelOptions = useMemo(
    () =>
      (visualGalleryEnabled
        ? GALLERY_CHANNEL_OPTIONS
        : GALLERY_CHANNEL_OPTIONS.filter((opt) => opt.id !== "visual")
      ).map((opt) => {
        const count =
          opt.id === "visual"
            ? channelCounts?.visual
            : opt.id === "web"
              ? channelCounts?.web
              : opt.id === "slides"
                ? channelCounts?.slides
                : opt.id === "motion"
                  ? (channelCounts?.motion ?? facets?.total)
                  : undefined;
        return count !== undefined ? { ...opt, count } : opt;
      }),
    [visualGalleryEnabled, channelCounts, facets?.total],
  );

  const handleCopyCode = useCallback(async () => {
    if (!selectedItem) return;
    try {
      const targetDetail = detail ?? (await loomInspirationApi.getMotionItem(selectedItem.id));
      await navigator.clipboard.writeText(targetDetail.templateHtml);
      setCopiedCode(true);
      toast.success(t`Copied motion HTML snippet`);
    } catch (err) {
      toast.error(humanizeUiError(err, t`Failed to copy motion snippet`));
    }
  }, [selectedItem, detail, t]);

  const selectedDisplayName = selectedItem
    ? i18n.locale.toLowerCase().startsWith("zh") || !selectedItem.name_en
      ? selectedItem.name
      : selectedItem.name_en
    : "";

  const inspectPreviewUrl = useMemo(() => {
    if (!selectedItem) return "";
    return loomInspirationApi.getMotionPreviewUrl(selectedItem.id, {
      theme: previewTheme,
      mode: "inspect",
      autoplay: true,
    });
  }, [selectedItem, previewTheme]);

  const selectedCategoryBadge = useMemo(() => {
    if (!selectedItem) return undefined;
    const energy =
      selectedItem.energy_role && ENERGY_ROLE_META[selectedItem.energy_role]
        ? resolveExploreLabel(
            ENERGY_ROLE_META[selectedItem.energy_role]!.label,
            ENERGY_ROLE_META[selectedItem.energy_role]!.zh,
            i18n,
          )
        : undefined;
    const cat = CATEGORY_META[selectedItem.category]
      ? resolveExploreLabel(
          CATEGORY_META[selectedItem.category]!.label,
          CATEGORY_META[selectedItem.category]!.zh,
          i18n,
        )
      : undefined;
    return [energy, cat].filter(Boolean).join(" · ") || undefined;
  }, [selectedItem, i18n]);

  const selectedSubtitleSpecs = useMemo(() => {
    if (!selectedItem) return undefined;
    const feelLabel = FEEL_META[selectedItem.feel]
      ? resolveExploreLabel(
          FEEL_META[selectedItem.feel]!.label,
          FEEL_META[selectedItem.feel]!.zh,
          i18n,
        )
      : undefined;
    const driverLabels = selectedItem.drivers
      .map((d) => DRIVER_META[d])
      .filter((m): m is NonNullable<typeof m> => Boolean(m))
      .map((m) => resolveExploreLabel(m.label, m.zh, i18n));
    const specs = [feelLabel, ...driverLabels].filter(Boolean) as string[];
    return specs.length > 0 ? specs : undefined;
  }, [selectedItem, i18n]);

  const selectedLocalizedTags = useMemo(() => {
    if (!selectedItem) return [];
    const jobs = (selectedItem.narrative_jobs ?? [])
      .map((j) => NARRATIVE_JOB_META[j])
      .filter((m): m is NonNullable<typeof m> => Boolean(m))
      .map((m) => resolveExploreLabel(m.label, m.zh, i18n));
    return Array.from(new Set(jobs)).slice(0, 3);
  }, [selectedItem, i18n]);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <LoomExploreFilterSidebar ariaLabel={t`Motion inspiration filter sidebar`}>
        <ExploreChannelGroup
          title={t`Content Type`}
          ariaLabel={t`Content Type`}
          hideActiveDot
          options={channelOptions}
          activeId="motion"
          onSelect={onSwitchChannel}
        />

        {(facets?.energy_roles.length ?? 0) > 0 ? (
          <ExploreFilterSection
            title={resolveExploreLabel(msg`Energy Role`, "\u80fd\u91cf\u6863\u4f4d", i18n)}
            actionLabel={energyRole ? t`All` : undefined}
            onAction={() => setEnergyRole("")}
          >
            <ExploreFilterGrid>
              <ExploreFilterPill active={!energyRole} onClick={() => setEnergyRole("")}>
                {resolveExploreLabel(msg`All`, "\u5168\u90e8", i18n)}
              </ExploreFilterPill>
              {(facets?.energy_roles ?? []).map((entry) => {
                const meta = ENERGY_ROLE_META[entry.value];
                const label = meta ? resolveExploreLabel(meta.label, meta.zh, i18n) : entry.value;
                return (
                  <ExploreFilterPill
                    key={entry.value}
                    title={`${label} (${entry.count})`}
                    active={energyRole === entry.value}
                    onClick={() => setEnergyRole((cur) => (cur === entry.value ? "" : entry.value))}
                  >
                    {label}
                  </ExploreFilterPill>
                );
              })}
            </ExploreFilterGrid>
          </ExploreFilterSection>
        ) : null}

        {(facets?.feels.length ?? 0) > 0 ? (
          <ExploreFilterSection
            title={resolveExploreLabel(msg`Motion Feel`, "\u7269\u7406\u624b\u611f", i18n)}
            actionLabel={feel ? t`All` : undefined}
            onAction={() => setFeel("")}
          >
            <ExploreFilterGrid>
              {(facets?.feels ?? []).map((entry) => {
                const meta = FEEL_META[entry.value];
                const label = meta ? resolveExploreLabel(meta.label, meta.zh, i18n) : entry.value;
                return (
                  <ExploreFilterPill
                    key={entry.value}
                    title={`${label} (${entry.count})`}
                    active={feel === entry.value}
                    onClick={() => setFeel((cur) => (cur === entry.value ? "" : entry.value))}
                  >
                    {label}
                  </ExploreFilterPill>
                );
              })}
            </ExploreFilterGrid>
          </ExploreFilterSection>
        ) : null}

        {(facets?.categories.length ?? 0) > 0 ? (
          <ExploreFilterSection
            title={resolveExploreLabel(msg`Category`, "\u52a8\u6548\u5206\u7c7b", i18n)}
            actionLabel={category ? t`All` : undefined}
            onAction={() => setCategory("")}
          >
            <ExploreFilterGrid>
              {(facets?.categories ?? []).map((entry) => {
                const meta = CATEGORY_META[entry.value];
                const label = meta ? resolveExploreLabel(meta.label, meta.zh, i18n) : entry.value;
                return (
                  <ExploreFilterPill
                    key={entry.value}
                    title={`${label} (${entry.count})`}
                    active={category === entry.value}
                    onClick={() => setCategory((cur) => (cur === entry.value ? "" : entry.value))}
                  >
                    {label}
                  </ExploreFilterPill>
                );
              })}
            </ExploreFilterGrid>
          </ExploreFilterSection>
        ) : null}
      </LoomExploreFilterSidebar>

      <main className="rk-scroll relative flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        {loading && items.length === 0 ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="flex flex-col">
                <div className="loom-insp-shimmer aspect-[16/10] w-full rounded-2xl border border-border/50 bg-muted/50" />
                <div className="mt-2 h-5 w-2/3 rounded bg-muted/50" />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="flex max-w-sm flex-col items-start gap-3">
              <p className="text-body-sm text-muted-foreground">{loadError}</p>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-body-sm font-medium text-primary-foreground"
              >
                <RefreshCw className="size-3.5" />
                <span>{t`Retry`}</span>
              </button>
            </div>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="flex max-w-sm flex-col items-start gap-3">
              <h2 className="text-heading2 font-semibold text-foreground">
                {t`No motion blocks match your filters`}
              </h2>
              <p className="text-body-sm text-muted-foreground">
                {t`Try clearing energy role, feel, or category filters to explore all curated motion blocks.`}
              </p>
              {hasFilters ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-body-sm font-medium text-primary-foreground"
                >
                  <span>{t`Reset Filters`}</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <InspirationTopProgressBar active={loading && items.length > 0} />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {items.map((item, idx) => (
                <MotionGalleryCard
                  key={item.id}
                  item={item}
                  index={idx}
                  previewTheme={previewTheme}
                  livePreviewActive={!selectedId && activeHoverId === item.id}
                  onHoverStart={handleCardHoverStart}
                  onHoverEnd={handleCardHoverEnd}
                  onSelect={(picked) => {
                    setPendingHoverId(null);
                    setActiveHoverId(null);
                    setSelectedId(picked.id);
                  }}
                  onUseMotion={onUseMotion}
                />
              ))}
            </div>
            <div className="flex min-h-8 items-center justify-center py-2 text-label text-muted-foreground">
              <span>{t`Showing all ${items.length} motion inspirations`}</span>
            </div>
          </>
        )}
      </main>

      <LoomAssetPreviewModal
        open={Boolean(selectedItem)}
        itemKey={selectedItem?.id}
        title={selectedDisplayName}
        categoryBadge={selectedCategoryBadge}
        categoryBadgeVariant="plain"
        subtitleSpecs={selectedSubtitleSpecs}
        actionDock="bottom"
        pinnedBody
        stageMode="bare"
        allowZoom={false}
        allowFullscreen={false}
        onPrev={
          items.length > 1 && selectedIndex >= 0
            ? () => {
                const prev = items[(selectedIndex - 1 + items.length) % items.length];
                if (prev) setSelectedId(prev.id);
              }
            : undefined
        }
        onNext={
          items.length > 1 && selectedIndex >= 0
            ? () => {
                const next = items[(selectedIndex + 1) % items.length];
                if (next) setSelectedId(next.id);
              }
            : undefined
        }
        topRightActions={
          selectedItem ? (
            <AssetIconButton
              label={
                copiedCode
                  ? t`Copied`
                  : resolveExploreLabel(msg`Copy HTML`, "\u590d\u5236 HTML \u6e90\u7801", i18n)
              }
              onClick={() => void handleCopyCode()}
            >
              {copiedCode ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
            </AssetIconButton>
          ) : undefined
        }
        headerExtra={
          selectedItem ? (
            <>
              {selectedLocalizedTags.length > 0 ? (
                <AssetTagPills tags={selectedLocalizedTags} limit={3} />
              ) : null}
              <p className="text-body-sm leading-relaxed text-muted-foreground">
                {selectedItem.summary}
              </p>
            </>
          ) : undefined
        }
        stageContent={
          selectedItem ? (
            <iframe
              key={`${selectedItem.id}:${previewTheme}`}
              src={inspectPreviewUrl}
              title={selectedDisplayName}
              sandbox="allow-scripts allow-same-origin"
              className="block h-full w-full flex-1 rounded-xl border-0 bg-background"
            />
          ) : null
        }
        primaryAction={
          selectedItem && onUseMotion ? (
            <AssetPrimaryButton
              onClick={() => {
                onUseMotion({
                  id: selectedItem.id,
                  name: selectedDisplayName,
                  summary: selectedItem.summary,
                });
                setSelectedId(null);
              }}
            >
              <Sparkles className="size-4" />
              <span>{t`Use in chat`}</span>
            </AssetPrimaryButton>
          ) : undefined
        }
        onClose={() => setSelectedId(null)}
      >
        {selectedItem && (detail?.meta.use_when?.length ?? selectedItem.use_when.length) > 0 ? (
          <AssetEditorialCard
            title={resolveExploreLabel(msg`Best used for`, "\u9002\u7528\u573a\u666f", i18n)}
          >
            <ul className="flex flex-col gap-1.5 text-body-sm leading-relaxed text-muted-foreground">
              {(detail?.meta.use_when ?? selectedItem.use_when).map((tip) => (
                <li key={tip}>• {tip}</li>
              ))}
            </ul>
          </AssetEditorialCard>
        ) : null}
      </LoomAssetPreviewModal>
    </div>
  );
}
