import type {
  PromptGalleryCollectStatus,
  PromptGalleryFacetsResponse,
  PromptGalleryFacetValue,
  PromptGalleryListItem,
  PromptGallerySafetyResponse,
  PromptGallerySourceInfo,
} from "@loom/contracts";
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import React, { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ASPECT_FILTERS,
  aspectRatio,
  columnsFor,
  displayTitle,
  distribute,
  EMPTY_FILTERS,
  formatLastCollected,
  type GalleryFilters,
  gallerySourceName,
  isJimengItem,
  isSrefPrompt,
  PAGE_SIZE,
  PROMPT_GALLERY_PURPOSE_BUCKETS,
  PROMPT_GALLERY_STYLE_BUCKETS,
  SOURCE_DOMAIN,
  tagLabel,
  thumbSrc,
} from "./gallery-helpers";
import { InspirationDetailModal } from "./InspirationDetailModal";
import type { LoomInspirationBridge } from "./types";

interface PromptGalleryViewProps {
  bridge: LoomInspirationBridge;
  theme?: "light" | "dark" | undefined;
  topBarLeft: React.ReactNode;
}

function useColumns(ref: React.RefObject<HTMLDivElement | null>): number {
  const [cols, setCols] = useState(4);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setCols(columnsFor(el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return cols;
}

const Tile: React.FC<{
  item: PromptGalleryListItem;
  similarBusy: boolean;
  copied: boolean;
  onOpen: (id: string) => void;
  onHide: (id: string) => void;
  onQuickSimilar: (item: PromptGalleryListItem) => void;
  onQuickCopy: (item: PromptGalleryListItem) => void;
}> = ({ item, similarBusy, copied, onOpen, onHide, onQuickSimilar, onQuickCopy }) => {
  const src = thumbSrc(item.thumbnailUrl);
  const [ratio, setRatio] = useState(() => aspectRatio(item.aspect));
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const sref = isSrefPrompt(item.prompt);

  if (!src || failed) return null;

  return (
    <div className="pg-tile">
      <button type="button" className="pg-tile__hit" onClick={() => onOpen(item.id)} aria-label={displayTitle(item)}>
        <span className="pg-tile__media" style={{ aspectRatio: String(ratio) }}>
          <img
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            data-loaded={loaded ? "1" : undefined}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (!item.aspect && img.naturalWidth && img.naturalHeight) {
                setRatio(Math.min(2.2, Math.max(0.5, img.naturalWidth / img.naturalHeight)));
              }
              setLoaded(true);
            }}
            onError={() => setFailed(true)}
          />
          <span className="pg-tile__veil">
            <span className="pg-tile__title">{displayTitle(item)}</span>
            {item.prompt ? <span className={`pg-tile__prompt${sref ? " is-sref" : ""}`}>{item.prompt}</span> : null}
          </span>
        </span>
      </button>
      <div className="pg-tile__actions">
        <button
          type="button"
          className="pg-tile__act pg-tile__act--primary"
          disabled={similarBusy}
          title="填入对话输入框做同款（可先修改主题）"
          onClick={(e) => {
            e.stopPropagation();
            onQuickSimilar(item);
          }}
        >
          {similarBusy ? <Loader2 size={11} className="insp-spin" /> : <Sparkles size={11} />}
          <span>{similarBusy ? "填入中" : "做同款"}</span>
        </button>
        {item.prompt ? (
          <button
            type="button"
            className="pg-tile__act"
            title="复制提示词"
            aria-label="复制提示词"
            onClick={(e) => {
              e.stopPropagation();
              onQuickCopy(item);
            }}
          >
            {copied ? <Check size={11} /> : <Copy size={11} />}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        className="pg-tile__hide"
        title="隐藏这张"
        aria-label="隐藏这张"
        onClick={(e) => {
          e.stopPropagation();
          onHide(item.id);
        }}
      >
        <X size={12} />
      </button>
    </div>
  );
};

export const PromptGalleryView: React.FC<PromptGalleryViewProps> = ({ bridge, theme = "light", topBarLeft }) => {
  const [subPage, setSubPage] = useState<"grid" | "sources">("grid");
  const [filters, setFilters] = useState<GalleryFilters>(EMPTY_FILTERS);
  const [searchDraft, setSearchDraft] = useState("");
  const [items, setItems] = useState<readonly PromptGalleryListItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [facets, setFacets] = useState<PromptGalleryFacetsResponse>({
    sources: [],
    models: [],
    tags: [],
    purposes: [],
    styles: [],
    aspects: [],
  });
  const [sources, setSources] = useState<readonly PromptGallerySourceInfo[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [savingSource, setSavingSource] = useState<string | null>(null);
  const [collect, setCollect] = useState<PromptGalleryCollectStatus | null>(null);
  const [collectBusy, setCollectBusy] = useState(false);
  const [safety, setSafety] = useState<PromptGallerySafetyResponse>({ showSensitive: false, hidden: [] });
  const [safetyBusy, setSafetyBusy] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [quickSimilarId, setQuickSimilarId] = useState<string | null>(null);
  const [quickCopiedId, setQuickCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  const mainScrollRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const searchReqIdRef = useRef(0);
  const cols = useColumns(gridRef);

  const showToast = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    setToast({ text, tone });
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const buildSearchPayload = useCallback(
    (f: GalleryFilters, cursor?: string | null) => ({
      ...(f.q.trim() ? { q: f.q.trim() } : {}),
      ...(f.source ? { source: f.source } : {}),
      ...(f.model ? { model: f.model } : {}),
      ...(f.tag ? { tag: f.tag } : {}),
      ...(f.purpose ? { purpose: f.purpose } : {}),
      ...(f.styles.length ? { style: f.styles.join(",") } : {}),
      ...(f.aspect ? { aspect: f.aspect } : {}),
      ...(f.sort !== "latest" ? { sort: f.sort } : {}),
      ...(f.sort === "random" && f.seed ? { seed: f.seed } : {}),
      ...(cursor ? { cursor } : {}),
      limit: PAGE_SIZE,
    }),
    [],
  );

  const loadFacets = useCallback(
    async (f: GalleryFilters) => {
      try {
        const res = await bridge.getGalleryFacets({
          ...(f.q.trim() ? { q: f.q.trim() } : {}),
          ...(f.source ? { source: f.source } : {}),
          ...(f.model ? { model: f.model } : {}),
          ...(f.tag ? { tag: f.tag } : {}),
          ...(f.purpose ? { purpose: f.purpose } : {}),
          ...(f.styles.length ? { style: f.styles.join(",") } : {}),
          ...(f.aspect ? { aspect: f.aspect } : {}),
        });
        setFacets(res);
      } catch {
        // non-fatal
      }
    },
    [bridge],
  );

  const runSearch = useCallback(
    async (f: GalleryFilters) => {
      const reqId = ++searchReqIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await bridge.searchGallery(buildSearchPayload(f));
        if (searchReqIdRef.current !== reqId) return;
        setItems(res.items);
        setNextCursor(res.nextCursor);
      } catch (err) {
        if (searchReqIdRef.current !== reqId) return;
        setError(err instanceof Error ? err.message : "加载画廊失败");
      } finally {
        if (searchReqIdRef.current === reqId) setLoading(false);
      }
    },
    [bridge, buildSearchPayload],
  );

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore || loading) return;
    setLoadingMore(true);
    try {
      const res = await bridge.searchGallery(buildSearchPayload(filters, nextCursor));
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...res.items.filter((x) => !seen.has(x.id))];
      });
      setNextCursor(res.nextCursor);
    } catch {
      // retry next intersection
    } finally {
      setLoadingMore(false);
    }
  }, [bridge, buildSearchPayload, filters, loading, loadingMore, nextCursor]);

  const loadSourcesAndSafety = useCallback(async () => {
    setSourcesLoading(true);
    try {
      const [srcRes, safeRes, colRes] = await Promise.all([
        bridge.getGallerySources(),
        bridge.getGallerySafety(),
        bridge.getGalleryCollectStatus(),
      ]);
      setSources(srcRes.sources);
      setSafety(safeRes);
      setCollect(colRes);
    } finally {
      setSourcesLoading(false);
    }
  }, [bridge]);

  const facetFilterSignature = useMemo(
    () =>
      JSON.stringify({
        q: filters.q,
        source: filters.source,
        model: filters.model,
        tag: filters.tag,
        purpose: filters.purpose,
        styles: filters.styles,
        aspect: filters.aspect,
      }),
    [filters.aspect, filters.model, filters.purpose, filters.q, filters.source, filters.styles, filters.tag],
  );

  useEffect(() => {
    void runSearch(filters);
  }, [filters, runSearch]);

  useEffect(() => {
    void loadFacets(filters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facetFilterSignature, loadFacets]);

  useEffect(() => {
    void loadSourcesAndSafety();
  }, [loadSourcesAndSafety]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((prev) => (prev.q === searchDraft ? prev : { ...prev, q: searchDraft }));
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  useEffect(() => {
    if (collect?.state !== "running") return undefined;
    const t = window.setInterval(() => {
      void bridge
        .getGalleryCollectStatus()
        .then((st) => {
          setCollect(st);
          if (st.state !== "running") {
            void runSearch(filters);
            void loadFacets(filters);
            void loadSourcesAndSafety();
          }
        })
        .catch(() => undefined);
    }, 2500);
    return () => window.clearInterval(t);
  }, [bridge, collect?.state, filters, loadFacets, loadSourcesAndSafety, runSearch]);

  useEffect(() => {
    const el = sentinelRef.current;
    const root = mainScrollRef.current;
    if (!el || !nextCursor || loading || loadingMore || subPage !== "grid") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { root, rootMargin: "720px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, loading, loadingMore, nextCursor, subPage]);

  const handleToggleStyle = (st: string) => {
    setSubPage("grid");
    setFilters((prev) => ({
      ...prev,
      styles: prev.styles.includes(st) ? prev.styles.filter((x) => x !== st) : [...prev.styles, st],
    }));
  };

  const handleToggleSort = (sort: "latest" | "random") => {
    setSubPage("grid");
    setFilters((prev) => ({
      ...prev,
      sort,
      seed: sort === "random" ? prev.seed || Math.floor(Math.random() * 1_000_000) + 1 : 0,
    }));
  };

  const handleHideItem = async (id: string) => {
    try {
      const nextSafety = await bridge.updateGallerySafety({ hide: [id] });
      setSafety(nextSafety);
      setItems((prev) => prev.filter((x) => x.id !== id));
      void loadFacets(filters);
    } catch {
      // ignore
    }
  };

  const handleQuickSimilar = async (item: PromptGalleryListItem) => {
    setQuickSimilarId(item.id);
    try {
      const jimeng = isJimengItem(item);
      const rawId = jimeng && item.id.startsWith("jimeng:") ? item.id.slice(7) : item.id;
      const res = await bridge.createSimilarInChat({
        title: displayTitle(item),
        prompt: item.prompt?.trim() || displayTitle(item),
        sourceName: gallerySourceName(item),
        style: item.style,
        aspect: item.aspect ?? undefined,
        imageUrl: item.thumbnailUrl ?? undefined,
        mode: "similar",
        ...(jimeng ? { itemId: rawId, itemType: item.itemType ?? 9, index: 0 } : {}),
      });
      if (!res.ok) {
        showToast(res.message || "填入对话失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "填入对话失败", "error");
    } finally {
      setQuickSimilarId(null);
    }
  };

  const handleQuickCopy = (item: PromptGalleryListItem) => {
    if (!item.prompt) return;
    void navigator.clipboard.writeText(item.prompt).then(() => {
      setQuickCopiedId(item.id);
      showToast("已复制提示词");
      window.setTimeout(() => setQuickCopiedId((cur) => (cur === item.id ? null : cur)), 1500);
    });
  };

  const handleToggleSensitive = async (showSensitive: boolean) => {
    setSafetyBusy(true);
    try {
      const next = await bridge.updateGallerySafety({ showSensitive });
      setSafety(next);
      void runSearch(filters);
      void loadFacets(filters);
    } finally {
      setSafetyBusy(false);
    }
  };

  const handleUnhideAll = async () => {
    if (!safety.hidden.length) return;
    setSafetyBusy(true);
    try {
      const next = await bridge.updateGallerySafety({ unhide: [...safety.hidden] });
      setSafety(next);
      void runSearch(filters);
      void loadFacets(filters);
    } finally {
      setSafetyBusy(false);
    }
  };

  const handleToggleSource = async (id: string, enabled: boolean) => {
    setSavingSource(id);
    try {
      const res = await bridge.setGallerySources({ sources: { [id]: enabled } });
      setSources(res.sources);
      void runSearch(filters);
      void loadFacets(filters);
    } finally {
      setSavingSource(null);
    }
  };

  const handleCollectAction = async () => {
    setCollectBusy(true);
    try {
      const st = collect?.state === "running" ? await bridge.pauseGalleryCollect() : await bridge.startGalleryCollect();
      setCollect(st);
    } catch (err) {
      const message = err instanceof Error ? err.message : "启动采集失败";
      showToast(message, "error");
      setCollect((prev) => ({
        state: "error",
        currentSource: prev?.currentSource ?? null,
        sources: prev?.sources ?? [],
        startedAt: prev?.startedAt ?? null,
        finishedAt: prev?.finishedAt ?? null,
        error: message,
      }));
    } finally {
      setCollectBusy(false);
    }
  };

  const purposeCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of facets.purposes ?? []) m.set(f.value, f.count);
    return m;
  }, [facets.purposes]);

  const styleCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of facets.styles ?? []) m.set(f.value, f.count);
    return m;
  }, [facets.styles]);

  const totalCount = useMemo(
    () => (facets.sources ?? []).reduce((sum: number, x: PromptGalleryFacetValue) => sum + x.count, 0),
    [facets.sources],
  );

  const hasActiveFilters = Boolean(
    filters.q ||
      filters.source ||
      filters.model ||
      filters.tag ||
      filters.purpose ||
      filters.styles.length ||
      filters.aspect,
  );

  const columns = useMemo(() => distribute(items, cols, (i) => aspectRatio(i.aspect)), [items, cols]);
  const activeIdx = activeId ? items.findIndex((i) => i.id === activeId) : -1;
  const activeItem = activeIdx >= 0 ? items[activeIdx]! : null;
  const collectRunning = collect?.state === "running";
  const collectAdded = (collect?.sources ?? []).reduce((n, s) => n + s.stored, 0);

  return (
    <div className="insp-shell">
      <header className="insp-topbar">
        <div className="insp-topbar__left">
          {topBarLeft}
          {subPage === "sources" ? (
            <button type="button" className="insp-top-btn" onClick={() => setSubPage("grid")}>
              <ArrowLeft size={13} />
              <span>返回画廊</span>
            </button>
          ) : null}
        </div>
        <div className="insp-topbar__drag" />
        <div className="insp-topbar__right">
          <div className="pg-searchbox pg-searchbox--top">
            <Search size={13} className="pg-searchbox__ico" />
            <input
              type="search"
              value={searchDraft}
              placeholder="搜关键词、中文或 --sref"
              onChange={(e) => {
                if (subPage !== "grid") setSubPage("grid");
                setSearchDraft(e.currentTarget.value);
              }}
            />
          </div>
          <div className="pg-sort" role="group" aria-label="排序方式">
            <button
              type="button"
              data-active={filters.sort === "latest" ? "1" : undefined}
              onClick={() => handleToggleSort("latest")}
            >
              <Clock size={12} /> 最新
            </button>
            <button
              type="button"
              data-active={filters.sort === "random" ? "1" : undefined}
              onClick={() => handleToggleSort("random")}
            >
              <Shuffle size={12} /> 随缘
            </button>
          </div>
          <button
            type="button"
            className="insp-top-btn"
            disabled={collectBusy}
            title={collectRunning ? `采集中 (+${collectAdded})，点击暂停` : "采集更多灵感图"}
            onClick={() => void handleCollectAction()}
          >
            {collectRunning ? <Pause size={13} /> : <RefreshCw size={13} className={collectBusy ? "insp-spin" : ""} />}
            <span>{collectRunning ? `采集中 +${collectAdded}` : "采集"}</span>
          </button>
          <button
            type="button"
            className="insp-top-icon"
            data-active={subPage === "sources" ? "1" : undefined}
            title="内容与来源配置"
            aria-label="内容与来源配置"
            onClick={() => setSubPage((p) => (p === "sources" ? "grid" : "sources"))}
          >
            <SlidersHorizontal size={14} />
          </button>
        </div>
      </header>

      <div className="insp-card-body">
        <aside className="insp-sidebar">
          <div className="pg-side__scroll">
            <div className="pg-side__label">分类筛选</div>
            <ul>
              <li>
                <button
                  type="button"
                  className="pg-side__row"
                  data-active={!filters.purpose && !filters.source && subPage === "grid" ? "1" : undefined}
                  onClick={() => {
                    setSubPage("grid");
                    setFilters((prev) => ({ ...prev, purpose: "", source: "", tag: "" }));
                  }}
                >
                  <span>全部灵感</span>
                  {totalCount > 0 ? <em className="pg-tnum">{totalCount}</em> : null}
                </button>
              </li>
              {PROMPT_GALLERY_PURPOSE_BUCKETS.map((p) => {
                const count = purposeCounts.get(p) ?? 0;
                return (
                  <li key={p}>
                    <button
                      type="button"
                      className="pg-side__row"
                      data-active={filters.purpose === p && subPage === "grid" ? "1" : undefined}
                      onClick={() => {
                        setSubPage("grid");
                        setFilters((prev) => ({ ...prev, purpose: prev.purpose === p ? "" : p }));
                      }}
                    >
                      <span>{p}</span>
                      {count > 0 ? <em className="pg-tnum">{count}</em> : null}
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="pg-side__label">画幅比例</div>
            <div className="pg-side__pills">
              {ASPECT_FILTERS.map((asp) => (
                <button
                  key={asp}
                  type="button"
                  className="pg-pill"
                  data-active={filters.aspect === asp && subPage === "grid" ? "1" : undefined}
                  onClick={() => {
                    setSubPage("grid");
                    setFilters((prev) => ({ ...prev, aspect: prev.aspect === asp ? "" : asp }));
                  }}
                >
                  {asp}
                </button>
              ))}
            </div>

            <div className="pg-side__label">来源</div>
            <ul>
              {sources.map((src) => (
                <li key={src.source}>
                  <button
                    type="button"
                    className="pg-side__row"
                    data-active={filters.source === src.source && subPage === "grid" ? "1" : undefined}
                    onClick={() => {
                      setSubPage("grid");
                      setFilters((prev) => ({ ...prev, source: prev.source === src.source ? "" : src.source }));
                    }}
                  >
                    <span>{src.label}</span>
                    <em className="pg-tnum">{src.live ? "实时" : src.count}</em>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="pg-side__foot">
            <button
              type="button"
              className="pg-side__set"
              data-active={subPage === "sources" ? "1" : undefined}
              onClick={() => setSubPage((p) => (p === "sources" ? "grid" : "sources"))}
            >
              <SlidersHorizontal size={14} />
              <span>内容与来源配置</span>
            </button>
          </div>
        </aside>

        <main className="insp-main" ref={mainScrollRef}>
          {subPage === "sources" ? (
            <div className="pg-root pg-root--sources">
              <div className="src-page">
                <div className="pg-srchead__row">
                  <h1>内容与来源</h1>
                  <button type="button" className="pg-back" onClick={() => setSubPage("grid")}>
                    <ArrowLeft size={14} /> 返回画廊
                  </button>
                </div>
                <p className="pg-srchead__meta">关闭的来源不会出现在画廊推荐里，也不会参与本地扩展采集。</p>

                <div className="src-page__section">
                  <div className="src-page__sec-head">
                    <h2>灵感数据源</h2>
                    <button
                      type="button"
                      className="pg-btn pg-btn--ghost pg-btn--sm"
                      disabled={collectBusy}
                      onClick={() => void handleCollectAction()}
                    >
                      {collectRunning ? <Pause size={13} /> : <Play size={13} />}
                      <span>{collectRunning ? `暂停采集 (+${collectAdded})` : "立即采集更新"}</span>
                    </button>
                  </div>
                  {collect?.state === "error" && collect.error ? (
                    <p className="pg-collect__err" role="alert">
                      采集失败：{collect.error}
                    </p>
                  ) : null}
                  {sourcesLoading && !sources.length ? (
                    <p className="src-page__note">正在读取来源配置…</p>
                  ) : (
                    <div className="pg-srclist">
                      {sources.map((src) => {
                        const domain = SOURCE_DOMAIN[src.source] ?? "";
                        return (
                          <div className="pg-srcrow" key={src.source}>
                            <div className="pg-srcrow__info">
                              <div className="pg-srcrow__name">
                                <strong>{src.label}</strong>
                                {domain ? <span>{domain}</span> : null}
                              </div>
                              <div className="pg-srcrow__hint pg-tnum">
                                {src.live ? (
                                  <span>实时流 · 打开即更新</span>
                                ) : (
                                  <>
                                    <span>{src.count.toLocaleString()} 条</span>
                                    <span className="pg-dot" />
                                    <span>{formatLastCollected(src.lastCollectedAt)}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <label className="insp-switch">
                              <input
                                type="checkbox"
                                checked={src.enabled}
                                disabled={savingSource === src.source}
                                onChange={(e) => void handleToggleSource(src.source, e.currentTarget.checked)}
                              />
                              <span className="insp-switch__track" />
                            </label>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="src-page__section">
                  <div className="src-page__sec-head">
                    <h2>内容过滤</h2>
                  </div>
                  <div className="pg-srcrow">
                    <div className="pg-srcrow__info">
                      <div className="pg-srcrow__name">
                        <strong>显示敏感内容</strong>
                      </div>
                      <div className="pg-srcrow__hint">默认自动隐藏敏感作品；也可以在任意卡片右上角手动屏蔽。</div>
                    </div>
                    <label className="insp-switch">
                      <input
                        type="checkbox"
                        checked={safety.showSensitive}
                        disabled={safetyBusy}
                        onChange={(e) => void handleToggleSensitive(e.currentTarget.checked)}
                      />
                      <span className="insp-switch__track" />
                    </label>
                  </div>
                  {safety.hidden.length > 0 ? (
                    <div className="pg-srcrow">
                      <div className="pg-srcrow__info">
                        <div className="pg-srcrow__name">
                          <strong>已隐藏作品 ({safety.hidden.length})</strong>
                        </div>
                        <div className="pg-srcrow__hint">恢复全部已手动隐藏的作品卡片。</div>
                      </div>
                      <button
                        type="button"
                        className="pg-btn pg-btn--ghost pg-btn--sm"
                        disabled={safetyBusy}
                        onClick={() => void handleUnhideAll()}
                      >
                        全部恢复
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="pg-root">
              <div className="pg-sticky-bar">
                <div className="pg-facets">
                  <div className="pg-style-rail">
                    {PROMPT_GALLERY_STYLE_BUCKETS.map((st) => {
                      const active = filters.styles.includes(st);
                      const count = styleCounts.get(st);
                      return (
                        <button
                          key={st}
                          type="button"
                          className="pg-chip"
                          data-active={active ? "1" : undefined}
                          onClick={() => handleToggleStyle(st)}
                        >
                          <span>{st}</span>
                          {count ? <em className="pg-tnum">{count}</em> : null}
                        </button>
                      );
                    })}
                  </div>
                  {filters.tag ? (
                    <button
                      type="button"
                      className="pg-tag-filter"
                      onClick={() => setFilters((prev) => ({ ...prev, tag: "" }))}
                    >
                      <span>#{tagLabel(filters.tag)}</span>
                      <X size={11} />
                    </button>
                  ) : null}
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      className="pg-reset"
                      onClick={() => {
                        setSearchDraft("");
                        setFilters(EMPTY_FILTERS);
                      }}
                    >
                      清空筛选
                    </button>
                  ) : null}
                </div>
              </div>

              {error ? (
                <div className="pg-state" role="alert">
                  <div className="pg-state__mark">
                    <ImageIcon size={20} />
                  </div>
                  <p className="pg-state__t">画廊加载遇到一点问题</p>
                  <p className="pg-state__d">{error}</p>
                  <button type="button" className="pg-btn pg-btn--primary" onClick={() => void runSearch(filters)}>
                    重试
                  </button>
                </div>
              ) : loading && !items.length ? (
                <div className="pg-grid pg-grid--skeleton" style={{ "--pg-cols": 4 } as CSSProperties}>
                  {[0, 1, 2, 3].map((col) => (
                    <div key={col} className="pg-col">
                      {[1, 0.78, 1.3].map((ratio, idx) => (
                        <span key={idx} className="pg-skel" style={{ aspectRatio: String(ratio) }} />
                      ))}
                    </div>
                  ))}
                </div>
              ) : !items.length ? (
                <div className="pg-state" role="status">
                  <div className="pg-state__mark">
                    <ImageIcon size={20} />
                  </div>
                  <p className="pg-state__t">没有找到匹配的灵感</p>
                  <p className="pg-state__d">可以换个关键词、放宽风格筛选，或打开更多灵感数据源。</p>
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      className="pg-btn pg-btn--primary"
                      onClick={() => {
                        setSearchDraft("");
                        setFilters(EMPTY_FILTERS);
                      }}
                    >
                      查看全部灵感
                    </button>
                  ) : null}
                </div>
              ) : (
                <>
                  <div
                    ref={gridRef}
                    className="pg-grid"
                    data-dim={loading ? "1" : undefined}
                    style={{ "--pg-cols": cols } as CSSProperties}
                  >
                    {columns.map((col, idx) => (
                      <div key={idx} className="pg-col">
                        {col.map((it) => (
                          <Tile
                            key={it.id}
                            item={it}
                            similarBusy={quickSimilarId === it.id}
                            copied={quickCopiedId === it.id}
                            onOpen={(id) => setActiveId(id)}
                            onHide={(id) => void handleHideItem(id)}
                            onQuickSimilar={(target) => void handleQuickSimilar(target)}
                            onQuickCopy={handleQuickCopy}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                  <div ref={sentinelRef} className="pg-end pg-tnum">
                    {loadingMore ? (
                      <span className="pg-spinner" aria-label="正在加载更多" />
                    ) : nextCursor ? null : (
                      <span>已显示全部结果</span>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </main>
      </div>

      {activeItem && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-insp-portal" data-loom-theme={theme}>
              <InspirationDetailModal
                preview={activeItem}
                bridge={bridge}
                hasPrev={activeIdx > 0}
                hasNext={activeIdx >= 0 && activeIdx < items.length - 1}
                onPrev={() => {
                  if (activeIdx > 0) setActiveId(items[activeIdx - 1]!.id);
                }}
                onNext={() => {
                  if (activeIdx >= 0 && activeIdx < items.length - 1) setActiveId(items[activeIdx + 1]!.id);
                }}
                onClose={() => setActiveId(null)}
                onHide={handleHideItem}
                onSelectTag={(tag) => {
                  setSubPage("grid");
                  setFilters((prev) => ({ ...prev, tag }));
                }}
              />
            </div>,
            document.body,
          )
        : null}

      {toast && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-insp-portal" data-loom-theme={theme}>
              <div className="nd-toast" data-tone={toast.tone} role="status">
                {toast.text}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
};
