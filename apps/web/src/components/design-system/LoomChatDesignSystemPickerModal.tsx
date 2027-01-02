import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import { bestEffort } from "@designpod/logging/best-effort";
import { ListSearchInput } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Check, RefreshCw, X } from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { resolveGalleryImageSources } from "../../lib/loom/gallery-image-url";
import { loomDesignSystemsApi } from "../../lib/loom/loom-api-client";
import { useInfiniteScrollSentinel } from "../inspiration/use-infinite-scroll-sentinel";

export interface LoomChatDesignSystemPickerModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSelect: (asset: DesignSystemAssetSummary) => Promise<void> | void;
}

type SourceTab = "all" | "custom" | "preset";
type ToneFilter = "all" | "light" | "dark";
const PAGE_BATCH = 36;

function swatchesOf(item: DesignSystemAssetSummary): readonly string[] {
  const raw =
    item.previewTheme?.dots && item.previewTheme.dots.length > 0
      ? item.previewTheme.dots
      : item.previewSwatches.map((s) => s.value);
  const valid = raw.filter((v) => /^#[0-9a-f]{3,8}$/i.test(v));
  return valid.length > 0 ? valid.slice(0, 4) : ["#141518", "#6C727B", "#F5F5F7", "#FFFFFF"];
}

function PickerCoverImage({
  coverImageUrl,
  isPreset,
  alt,
  displayFont,
  ink,
}: {
  readonly coverImageUrl?: string | undefined;
  readonly isPreset: boolean;
  readonly alt: string;
  readonly displayFont: string;
  readonly ink: string;
}) {
  const sources = useMemo(
    () => resolveGalleryImageSources(coverImageUrl, { allowDirectCdn: isPreset }),
    [coverImageUrl, isPreset],
  );
  const [useFallback, setUseFallback] = useState(false);
  const [broken, setBroken] = useState(false);
  const src = useFallback ? sources.fallback : sources.primary;

  if (!src || broken) {
    return (
      <div
        className="absolute inset-0 flex h-full w-full items-center justify-center text-[30px] font-semibold tracking-[-0.04em]"
        style={{
          color: ink,
          fontFamily: `"${displayFont}", sans-serif`,
        }}
      >
        Aa
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (!useFallback && sources.fallback && sources.fallback !== sources.primary) {
          setUseFallback(true);
          return;
        }
        setBroken(true);
      }}
      className="absolute inset-0 h-full w-full object-cover object-top"
    />
  );
}

export function LoomChatDesignSystemPickerModal({
  open,
  onClose,
  onSelect,
}: LoomChatDesignSystemPickerModalProps) {
  const { t } = useLingui();
  const [assets, setAssets] = useState<readonly DesignSystemAssetSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query.trim());
  const [sourceTab, setSourceTab] = useState<SourceTab>("all");
  const [toneFilter, setToneFilter] = useState<ToneFilter>("all");
  const [hasMore, setHasMore] = useState(false);
  const [tabCounts, setTabCounts] = useState<{ all: number; custom: number; preset: number }>({
    all: 0,
    custom: 0,
    preset: 0,
  });
  const [selectedId, setSelectedId] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollContainerEl, setScrollContainerEl] = useState<HTMLDivElement | null>(null);
  const setScrollContainerNode = useCallback((node: HTMLDivElement | null) => {
    scrollContainerRef.current = node;
    setScrollContainerEl(node);
  }, []);
  const reqSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const assetsLenRef = useRef(0);
  assetsLenRef.current = assets.length;

  const customCountRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSourceTab("all");
      setToneFilter("all");
      setSelectedId("");
      setSubmitting(false);
      setAssets([]);
      setHasMore(false);
      setLoadMoreError(false);
      setError(null);
      return;
    }
    let active = true;
    void bestEffort(
      "chat-ds-picker.load-library-count",
      loomDesignSystemsApi.list({ scope: "library" }),
    ).then((libRes) => {
      if (!active || !libRes) return;
      const custom = libRes.assets.filter((item) => !item.isPreset).length;
      customCountRef.current = custom;
      setTabCounts((prev) => ({
        all: custom + prev.preset,
        custom,
        preset: prev.preset,
      }));
    });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const seq = ++reqSeqRef.current;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setLoadMoreError(false);
    setLoading(true);
    setError(null);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    const apiScope = sourceTab === "custom" ? "library" : sourceTab === "preset" ? "market" : "all";
    void loomDesignSystemsApi
      .search({
        scope: apiScope,
        ...(deferredQuery ? { q: deferredQuery } : {}),
        tone: toneFilter,
        offset: 0,
        limit: PAGE_BATCH,
        includeCounts: false,
      })
      .then((res) => {
        if (reqSeqRef.current !== seq) return;
        setAssets(res.items);
        setHasMore(res.hasMore);
        if (apiScope === "all" && !deferredQuery && toneFilter === "all") {
          const custom = customCountRef.current;
          const preset = Math.max(0, res.catalogTotal - custom);
          setTabCounts({ all: res.catalogTotal, custom, preset });
        } else if (apiScope === "market" && !deferredQuery && toneFilter === "all") {
          const custom = customCountRef.current;
          setTabCounts({ all: custom + res.catalogTotal, custom, preset: res.catalogTotal });
        }
      })
      .catch((err) => {
        if (reqSeqRef.current !== seq) return;
        setError(err instanceof Error ? err.message : t`Failed to load design systems`);
      })
      .finally(() => {
        if (reqSeqRef.current === seq) setLoading(false);
      });
  }, [deferredQuery, open, sourceTab, t, toneFilter]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  const loadMore = useCallback(() => {
    if (!open || !hasMore || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(false);
    const seq = reqSeqRef.current;
    const apiScope = sourceTab === "custom" ? "library" : sourceTab === "preset" ? "market" : "all";
    const offset = assetsLenRef.current;
    void loomDesignSystemsApi
      .search({
        scope: apiScope,
        ...(deferredQuery ? { q: deferredQuery } : {}),
        tone: toneFilter,
        offset,
        limit: PAGE_BATCH,
        includeCounts: false,
      })
      .then((res) => {
        if (reqSeqRef.current !== seq) return;
        assetsLenRef.current = offset + res.items.length;
        setAssets((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          const fresh = res.items.filter((x) => !seen.has(x.id));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
        setHasMore(res.hasMore && res.items.length > 0);
      })
      .catch(() => {
        if (reqSeqRef.current === seq) {
          setLoadMoreError(true);
        }
      })
      .finally(() => {
        if (reqSeqRef.current === seq) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      });
  }, [deferredQuery, hasMore, open, sourceTab, toneFilter]);

  const counts = tabCounts;
  const visible = assets;

  const sentinelRef = useInfiniteScrollSentinel({
    enabled: open && hasMore && !loading && !loadingMore && !loadMoreError,
    onLoadMore: loadMore,
    root: scrollContainerEl,
    preloadMarginPx: 360,
    recheckKey: `${sourceTab}:${toneFilter}:${deferredQuery}:${assets.length}:${loadingMore ? 1 : 0}`,
  });

  const selectedAsset = useMemo(
    () => assets.find((item) => item.id === selectedId) ?? null,
    [assets, selectedId],
  );

  if (!open) return null;

  const handleConfirm = async (asset: DesignSystemAssetSummary | null) => {
    if (!asset || submitting) return;
    setSubmitting(true);
    try {
      await onSelect(asset);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t`Choose design system`}
      className="pointer-events-auto fixed inset-0 z-[120] flex items-center justify-center bg-black/35 p-6 backdrop-blur-xs"
      onWheel={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[min(680px,calc(100vh-56px))] w-[min(1000px,calc(100vw-48px))] flex-col overflow-hidden rounded-[24px] border border-border bg-card px-6 pt-6 pb-5 shadow-[0_20px_60px_rgba(20,21,24,0.14)]">
        <header className="flex items-center justify-between pb-4">
          <h2 className="text-[18px] leading-6 font-semibold tracking-[-0.015em] text-foreground">
            {t`Choose design system`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t`Close design system picker`}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-3">
          <div
            className="inline-flex items-center gap-1 rounded-full bg-muted/80 p-1"
            role="tablist"
            aria-label={t`Design system source`}
          >
            {(
              [
                { id: "all", label: t`All (${counts.all})` },
                { id: "custom", label: t`Extracted (${counts.custom})` },
                { id: "preset", label: t`Official (${counts.preset})` },
              ] as const
            ).map((tab) => {
              const active = sourceTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSourceTab(tab.id)}
                  className={`h-7 rounded-full px-3 text-body-sm font-medium tabular-nums transition-colors duration-120 ${
                    active
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <ListSearchInput
            query={query}
            setQuery={setQuery}
            label={t`Search design systems`}
            placeholder={t`Search design systems…`}
            shape="pill"
            size="default"
            surface="muted"
            autoFocus
            className="w-[260px] max-w-full"
          />
        </div>

        <div
          className="flex items-center gap-2 pt-3 pb-2"
          role="tablist"
          aria-label={t`Filter by tone`}
        >
          {(
            [
              { id: "all", label: t`All` },
              { id: "light", label: t`Light` },
              { id: "dark", label: t`Dark` },
            ] as const
          ).map((chip) => {
            const active = toneFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setToneFilter(chip.id)}
                className={`h-7 rounded-full px-3 text-label font-medium transition-colors duration-120 ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div
          ref={setScrollContainerNode}
          className="rk-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-1 pt-2 pb-4"
        >
          {loading ? (
            <div className="grid h-full place-items-center text-body-sm text-muted-foreground">
              {t`Loading design systems…`}
            </div>
          ) : error ? (
            <div className="rounded-xl bg-destructive/10 px-4 py-3 text-body-sm text-destructive">
              {error}
            </div>
          ) : visible.length === 0 ? (
            <div className="grid h-full place-items-center text-body-sm text-muted-foreground">
              {t`No matching design systems`}
            </div>
          ) : (
            <div className="grid grid-cols-2 content-start items-start gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
              {visible.map((item) => {
                const checked = selectedId === item.id;
                const dots = swatchesOf(item);
                const bg = item.previewTheme?.background || "#F5F5F7";
                const ink = item.previewTheme?.ink || "#141518";
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId((cur) => (cur === item.id ? "" : item.id))}
                    onDoubleClick={() => void handleConfirm(item)}
                    className="group block w-full min-w-0 text-left focus-visible:outline-none"
                  >
                    <div
                      className={`relative h-0 w-full overflow-hidden rounded-[12px] border pb-[62.5%] transition-all duration-140 ${
                        checked
                          ? "border-primary ring-1 ring-primary"
                          : "border-border group-hover:-translate-y-0.5 group-hover:border-foreground/30 group-hover:shadow-[0_8px_20px_rgba(20,21,24,0.08)]"
                      }`}
                      style={{ backgroundColor: bg }}
                    >
                      <PickerCoverImage
                        coverImageUrl={item.coverImageUrl}
                        isPreset={item.isPreset}
                        alt={item.name}
                        displayFont={item.displayFont}
                        ink={ink}
                      />
                      {checked ? (
                        <span className="absolute top-2 right-2 flex size-5.5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                          <Check className="size-3" />
                        </span>
                      ) : null}
                    </div>
                    <span className="mt-2 block truncate px-0.5 text-body-sm leading-[18px] font-semibold text-foreground">
                      {item.name}
                    </span>
                    <div className="mt-1 flex items-center justify-between gap-2 px-0.5">
                      <span className="min-w-0 flex-1 truncate text-label leading-4 text-muted-foreground">
                        {item.displayFont}
                      </span>
                      <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                        {dots.map((hex, idx) => (
                          <span
                            key={`${item.id}:dot:${idx}`}
                            className="size-2.5 rounded-full border border-black/15"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </span>
                    </div>
                  </button>
                );
              })}
              {hasMore ? (
                <div
                  ref={sentinelRef}
                  className="col-span-full flex min-h-6 w-full items-center justify-center py-2"
                >
                  {loadMoreError ? (
                    <button
                      type="button"
                      onClick={() => loadMore()}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card/90 px-4 py-1.5 text-label font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                    >
                      <RefreshCw className="size-3.5" />
                      <span>{t`Failed to load, click to retry`}</span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-full bg-muted px-4.5 text-body-sm font-medium text-foreground transition-colors duration-120 hover:bg-muted/80"
          >
            {t`Cancel`}
          </button>
          <button
            type="button"
            disabled={!selectedAsset || submitting}
            onClick={() => void handleConfirm(selectedAsset)}
            className="h-9 rounded-full bg-primary px-5 text-body-sm font-medium text-primary-foreground transition-opacity duration-120 hover:opacity-90 disabled:cursor-default disabled:opacity-35"
          >
            {submitting ? t`Loading…` : t`Use design system`}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
