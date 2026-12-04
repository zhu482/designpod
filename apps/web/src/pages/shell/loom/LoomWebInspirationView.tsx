import type {
  WebInspirationItem,
  WebInspirationResponse,
  WebInspirationScope,
} from "@loom/contracts/inspiration";
import { Globe, Image as ImageIcon, Loader2, Sparkles } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loomInspirationApi } from "../../../lib/loom/loom-api-client";
import type { ExploreChannelOption } from "./LoomExploreFilterSidebar";
import {
  ExploreChannelGroup,
  ExploreFilterPill,
  ExploreFilterSection,
  ExploreSegmentedBar,
  LoomExploreFilterSidebar,
} from "./LoomExploreFilterSidebar";
import { LoomWebDetailModal } from "./LoomWebDetailModal";

export type GalleryChannel = "visual" | "web";

const GALLERY_CHANNEL_OPTIONS: readonly ExploreChannelOption<GalleryChannel>[] = [
  { id: "visual", label: "视觉图像", icon: ImageIcon, testId: "gallery-channel-visual" },
  { id: "web", label: "网页灵感", icon: Globe, testId: "gallery-channel-web" },
];

const webInspirationCache = new Map<string, WebInspirationResponse>();

const SCOPE_OPTIONS: readonly { id: "all" | WebInspirationScope; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "full-site", label: "整站" },
  { id: "module", label: "模块" },
];

const WebInspirationCard = memo(function WebInspirationCard({
  item,
  index,
  onSelect,
  onReplicate,
}: {
  item: WebInspirationItem;
  index: number;
  onSelect: (index: number) => void;
  onReplicate: (item: WebInspirationItem) => void;
}) {
  const [broken, setBroken] = useState(false);

  const useFixedFrame =
    item.scope === "full-site" ||
    item.category === "404 / 空状态" ||
    item.category === "Hero 首屏";

  if (broken) return null;

  const eager = index < 12;

  return (
    <article
      onClick={() => onSelect(index)}
      className="group mb-4 break-inside-avoid cursor-pointer overflow-hidden rounded-2xl border border-border/60 bg-card shadow-[0_6px_20px_rgba(20,21,24,0.04)] transition-all duration-150 hover:border-foreground/20 hover:shadow-[0_14px_34px_rgba(20,21,24,0.09)]"
    >
      <div
        className={`relative w-full overflow-hidden bg-muted/45 ${
          useFixedFrame ? "aspect-[16/10]" : "min-h-[120px] max-h-72"
        }`}
      >
        <img
          src={item.thumbnailUrl}
          alt={item.title}
          loading={eager ? "eager" : "lazy"}
          decoding={eager ? "sync" : "async"}
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className={`block w-full transition-transform duration-300 group-hover:scale-[1.02] ${
            useFixedFrame ? "h-full object-cover object-top" : "h-auto max-h-72 object-cover object-top"
          }`}
        />

        {/* Centered Hover Action: Only AI 复刻 */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center bg-gradient-to-t from-black/65 via-black/25 to-transparent p-3.5 pt-10 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
        >
          <button
            type="button"
            onClick={() => onReplicate(item)}
            className="pointer-events-auto inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 py-1.5 text-[12px] font-medium text-[#141518] shadow-[0_4px_14px_rgba(20,21,24,0.22)] transition-transform duration-150 hover:scale-[1.03] hover:bg-[#F5F5F7]"
          >
            <Sparkles className="size-3.5" strokeWidth={1.8} />
            <span>AI 复刻</span>
          </button>
        </div>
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
  searchQuery,
  sort,
  seed,
  refreshSignal,
  onSwitchChannel,
  onRefreshingChange,
  onReplicateWithAi,
  onAddToCanvas,
}: {
  searchQuery: string;
  sort: "latest" | "random";
  seed: number;
  refreshSignal: number;
  onSwitchChannel: (channel: GalleryChannel) => void;
  onRefreshingChange?: (refreshing: boolean) => void;
  onReplicateWithAi: (item: WebInspirationItem) => void;
  onAddToCanvas?: (item: WebInspirationItem) => void;
}) {
  const [scope, setScope] = useState<"all" | WebInspirationScope>("all");
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [style, setStyle] = useState<string | undefined>(undefined);

  const [data, setData] = useState<WebInspirationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const lastRefreshSignalRef = useRef(refreshSignal);

  const loadWebItems = useCallback(
    async (opts?: { silent?: boolean; forceRefresh?: boolean }) => {
      const query = {
        scope,
        category,
        style,
        q: searchQuery.trim() || undefined,
        sort,
        seed: sort === "random" ? seed : undefined,
        limit: 180,
      };
      const cacheKey = JSON.stringify(query);
      if (opts?.forceRefresh) {
        webInspirationCache.clear();
      } else if (!opts?.silent) {
        const hit = webInspirationCache.get(cacheKey);
        if (hit) {
          setData(hit);
          setLoading(false);
          onRefreshingChange?.(hit.refreshing);
          return;
        }
      }
      if (!opts?.silent) setLoading(true);
      if (opts?.forceRefresh) onRefreshingChange?.(true);
      try {
        const res = opts?.forceRefresh
          ? await loomInspirationApi.refreshWebInspiration(query)
          : await loomInspirationApi.searchWebInspiration(query);
        webInspirationCache.set(cacheKey, res);
        if (webInspirationCache.size > 32) {
          const oldest = webInspirationCache.keys().next().value as string | undefined;
          if (oldest !== undefined) webInspirationCache.delete(oldest);
        }
        setData(res);
        onRefreshingChange?.(res.refreshing);
        if (res.refreshing) {
          if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
          pollTimerRef.current = window.setTimeout(() => {
            void loadWebItems({ silent: true });
          }, 2200);
        }
      } catch {
        onRefreshingChange?.(false);
      } finally {
        if (!opts?.silent) setLoading(false);
        if (opts?.forceRefresh) onRefreshingChange?.(false);
      }
    },
    [category, onRefreshingChange, scope, searchQuery, seed, sort, style],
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
  }, [category, scope, searchQuery, sort, style]);

  const items = data?.items ?? [];
  const fullSiteCategories = data?.fullSiteCategories ?? [];
  const moduleCategories = data?.moduleCategories ?? [];
  const styles = data?.styles ?? [];

  // Flat, dynamically linked categories matching the active scope
  const visibleCategories = useMemo(() => {
    if (scope === "full-site") return fullSiteCategories;
    if (scope === "module") return moduleCategories;
    return [...fullSiteCategories, ...moduleCategories];
  }, [fullSiteCategories, moduleCategories, scope]);

  const allCategoryLabel =
    scope === "full-site" ? "全部整站" : scope === "module" ? "全部模块" : "全部网页";
  const hasFilters = Boolean(scope !== "all" || category || style || searchQuery.trim());

  const resetFilters = () => {
    setScope("all");
    setCategory(undefined);
    setStyle(undefined);
  };

  return (
    <div className="flex min-h-0 flex-1">
      {/* Unified Filter Sidebar (matches Visual Gallery & Daily News pixel-for-pixel) */}
      <LoomExploreFilterSidebar ariaLabel="网页灵感筛选栏">
        {/* 1. Primary Gallery Channel Switcher */}
        <ExploreChannelGroup
          title="内容类型"
          ariaLabel="内容类型"
          options={GALLERY_CHANNEL_OPTIONS}
          activeId="web"
          onSelect={onSwitchChannel}
        />

        {/* 2. 页面范围 (Unified Segmented Bar) */}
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

        {/* 3. 页面分类 (Fluid Borderless Mist Pills) */}
        <ExploreFilterSection title="页面分类">
          <div className="flex flex-wrap gap-1.5">
            <ExploreFilterPill active={category === undefined} onClick={() => setCategory(undefined)}>
              <span>{allCategoryLabel}</span>
            </ExploreFilterPill>
            {visibleCategories.map((cat) => {
              const active = category === cat.value;
              return (
                <ExploreFilterPill
                  key={cat.value}
                  active={active}
                  onClick={() => setCategory(active ? undefined : cat.value)}
                >
                  <span className="truncate">{cat.value}</span>
                </ExploreFilterPill>
              );
            })}
          </div>
        </ExploreFilterSection>

        {/* 4. 视觉风格 (Fluid Borderless Mist Pills) */}
        {styles.length > 0 ? (
          <ExploreFilterSection title="视觉风格">
            <div className="flex flex-wrap gap-1.5">
              {styles.map((st) => {
                const active = style === st.value;
                return (
                  <ExploreFilterPill
                    key={st.value}
                    active={active}
                    onClick={() => setStyle(active ? undefined : st.value)}
                  >
                    <span className="truncate">{st.value}</span>
                  </ExploreFilterPill>
                );
              })}
            </div>
          </ExploreFilterSection>
        ) : null}
      </LoomExploreFilterSidebar>

      {/* Main Waterfall Area — 100% pure full-bleed waterfall with zero top filter clutter */}
      <main className="rk-scroll flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4">

        {/* Content Masonry Waterfall */}
        {loading && !data ? (
          <div className="flex flex-1 items-center justify-center py-24 text-[13px] text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" />
            <span>正在加载网页灵感…</span>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border/60 bg-card/75 py-20 text-center">
            <Globe className="size-7 text-muted-foreground/60" strokeWidth={1.5} />
            <p className="text-[13px] text-muted-foreground">
              当前筛选条件下没有匹配的网页灵感。
            </p>
            {hasFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-full bg-primary px-4 py-1.5 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
              >
                查看全部网页灵感
              </button>
            ) : null}
          </div>
        ) : (
          <div
            className={`columns-1 gap-4 transition-opacity duration-150 md:columns-2 xl:columns-3 2xl:columns-4 ${
              loading ? "opacity-75" : "opacity-100"
            }`}
          >
            {items.map((item, idx) => (
              <WebInspirationCard
                key={item.id}
                item={item}
                index={idx}
                onSelect={setSelectedIdx}
                onReplicate={onReplicateWithAi}
              />
            ))}
          </div>
        )}
      </main>

      {/* Split Editorial Detail Modal (Mobbin-style) */}
      <LoomWebDetailModal
        item={selectedIdx !== null ? (items[selectedIdx] ?? null) : null}
        index={selectedIdx ?? 0}
        total={items.length}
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
        onReplicate={onReplicateWithAi}
        onAddToCanvas={onAddToCanvas}
      />
    </div>
  );
}
