import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
  DesignSystemCaptureMode,
} from "@loom/contracts/design-system";
import {
  Button,
  FailureStateCard,
  humanizeUiError,
  InlineFieldError,
  Spinner,
  toast,
} from "@opendesignbot/ui-web";
import {
  ArrowLeft,
  Download,
  FileCode2,
  Film,
  Globe,
  Image as ImageIcon,
  Layers,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DesignSystemBrandMark,
  DesignSystemMiniScreen,
  DesignSystemVisualizerCard,
  type MiniSpecimenPalette,
} from "../../components/design-system/DesignSystemVisualizerCard";
import { loomDesignSystemsApi } from "../../lib/loom/loom-api-client";

type SourceFilter = "all" | "preset" | "custom";
type ToneFilter = "all" | "light" | "dark";
type CreateMode = "url" | "image" | "video" | "markdown";
const GALLERY_PAGE_SIZE = 24;

function fileToBase64(file: File): Promise<string> {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  });
}

function triggerDownloadText(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function summaryToMiniPalette(item: DesignSystemAssetSummary): MiniSpecimenPalette {
  const pt = item.previewTheme;
  const sw = item.previewSwatches;
  const isDark = pt?.isDark ?? /dark|beam/i.test(item.materialArchetype);
  const background = pt?.background || (isDark ? "#07080A" : "#F5F5F7");
  const surface = pt?.surface || sw[3]?.value || (isDark ? "#131419" : "#FFFFFF");
  const primary = pt?.primary || sw[0]?.value || (isDark ? "#FFFFFF" : "#141518");
  const onPrimary = pt?.onPrimary || (isDark ? "#07080A" : "#FFFFFF");
  const ink = pt?.ink || (isDark ? "#F5F5F7" : "#141518");
  const mutedInk = pt?.mutedInk || sw[1]?.value || (isDark ? "#9EA3B0" : "#6C727B");
  const accent1 = sw[2]?.value || pt?.dots[1] || "#C7BEDB";
  const accent2 = pt?.dots[2] || "#EFB490";
  const border = pt?.border || (isDark ? "rgba(255,255,255,0.10)" : "rgba(12,18,24,0.08)");
  return {
    isDark,
    background,
    surface,
    subtleSurface: isDark ? "rgba(255,255,255,0.06)" : "rgba(12,18,24,0.04)",
    ink,
    mutedInk,
    primary,
    onPrimary,
    accent1,
    accent2,
    border,
    displayFont: item.displayFont,
    archetype: item.materialArchetype,
    title: item.name,
  };
}

export interface LoomDesignAssetsViewProps {
  readonly embedded?: boolean;
  readonly onCountChange?: (count: number) => void;
}

const DESIGN_SYSTEMS_CACHE_TTL_MS = 60_000;
let cachedDesignSystemsList: { at: number; assets: readonly DesignSystemAssetSummary[] } | null = null;

/**
 * Refero-inspired Editorial Design Assets Gallery & Detail View.
 * Embedded cleanly inside Loom's Library ("设计资产" modality tab).
 */
export function LoomDesignAssetsView({
  embedded = false,
  onCountChange,
}: LoomDesignAssetsViewProps = {}) {
  const isTestMode =
    typeof import.meta !== "undefined" &&
    (import.meta as { env?: { MODE?: string } }).env?.MODE === "test";
  const initialCached =
    !isTestMode &&
    cachedDesignSystemsList &&
    Date.now() - cachedDesignSystemsList.at < DESIGN_SYSTEMS_CACHE_TTL_MS
      ? cachedDesignSystemsList.assets
      : null;
  const [assets, setAssets] = useState<readonly DesignSystemAssetSummary[]>(
    () => initialCached ?? [],
  );
  const [loading, setLoading] = useState(() => initialCached === null);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [toneFilter, setToneFilter] = useState<ToneFilter>("all");
  const [visibleCount, setVisibleCount] = useState(GALLERY_PAGE_SIZE);
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const [selectedAsset, setSelectedAsset] = useState<DesignSystemAsset | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>("url");
  const [createName, setCreateName] = useState("");
  const [createUrl, setCreateUrl] = useState("");
  const [captureMode, setCaptureMode] = useState<DesignSystemCaptureMode>("quick");
  const [createMarkdown, setCreateMarkdown] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mdFileInputRef = useRef<HTMLInputElement>(null);

  const loadList = useCallback(
    async (silent = false, force = false) => {
      if (
        !force &&
        !isTestMode &&
        cachedDesignSystemsList &&
        Date.now() - cachedDesignSystemsList.at < DESIGN_SYSTEMS_CACHE_TTL_MS
      ) {
        setAssets(cachedDesignSystemsList.assets);
        onCountChange?.(cachedDesignSystemsList.assets.length);
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await loomDesignSystemsApi.list();
        if (!isTestMode) {
          cachedDesignSystemsList = { at: Date.now(), assets: res.assets };
        }
        setAssets(res.assets);
        onCountChange?.(res.assets.length);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : "加载设计资产列表失败");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [isTestMode, onCountChange],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    setError(null);
    try {
      const res = await loomDesignSystemsApi.get(id);
      setSelectedAsset(res.asset);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载设计资产详情失败");
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const counts = useMemo(() => {
    let preset = 0;
    let custom = 0;
    for (const item of assets) {
      if (item.isPreset) preset++;
      else custom++;
    }
    return { all: assets.length, preset, custom };
  }, [assets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((item) => {
      const isDark =
        item.previewTheme?.isDark ??
        /dark|暗黑/i.test(`${item.materialArchetype} ${item.tags.join(" ")}`);
      if (sourceFilter === "preset" && !item.isPreset) return false;
      if (sourceFilter === "custom" && item.isPreset) return false;
      if (toneFilter === "dark" && !isDark) return false;
      if (toneFilter === "light" && isDark) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.displayFont.toLowerCase().includes(q) ||
        item.materialArchetype.toLowerCase().includes(q) ||
        item.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [assets, sourceFilter, toneFilter, query]);

  useEffect(() => {
    setVisibleCount(GALLERY_PAGE_SIZE);
  }, [sourceFilter, toneFilter, query]);

  const visibleItems = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount],
  );
  const hasMore = visibleCount < filtered.length;

  useEffect(() => {
    if (!hasMore) return;
    const node = loadMoreRef.current;
    if (!node) return;
    const scrollRoot = node.closest(".rk-scroll") as HTMLElement | null;

    const loadNextPage = () => {
      setVisibleCount((prev) => Math.min(filtered.length, prev + GALLERY_PAGE_SIZE));
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            loadNextPage();
          }
        },
        { root: scrollRoot, rootMargin: "420px 0px" },
      );
      observer.observe(node);
    }

    const onScroll = () => {
      if (!scrollRoot) return;
      if (scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 480) {
        loadNextPage();
      }
    };
    scrollRoot?.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      observer?.disconnect();
      scrollRoot?.removeEventListener("scroll", onScroll);
    };
  }, [hasMore, filtered.length, visibleCount]);

  async function handleExport(id: string) {
    setError(null);
    try {
      const res = await loomDesignSystemsApi.exportBundle(id);
      const slug =
        res.bundle.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-") || "design-system";
      triggerDownloadText(
        `${slug}-DESIGN.md`,
        res.bundle.files["DESIGN.md"],
        "text/markdown;charset=utf-8",
      );
      triggerDownloadText(
        `${slug}-tokens.css`,
        res.bundle.files["tokens.css"],
        "text/css;charset=utf-8",
      );
      toast.success("已导出 DESIGN.md 与 tokens.css");
    } catch (err) {
      setError(err instanceof Error ? err.message : "导出规范包失败");
    }
  }

  async function handleDelete(item: { id: string; name: string; isPreset: boolean }) {
    if (item.isPreset) {
      setError("官方精选样板受保护，不可直接删除。");
      return;
    }
    setError(null);
    try {
      await loomDesignSystemsApi.remove(item.id);
      if (selectedAsset?.id === item.id) setSelectedAsset(null);
      await loadList(false, true);
      toast.success(`已删除设计资产「${item.name}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除设计资产失败");
    }
  }

  async function handleRollback(versionId: string) {
    if (!selectedAsset) return;
    setError(null);
    try {
      const res = await loomDesignSystemsApi.rollback(selectedAsset.id, versionId);
      setSelectedAsset(res.asset);
      await loadList(false, true);
      toast.success(`已回退至版本 ${versionId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "版本回退失败");
    }
  }

  function resetCreateModal() {
    setCreateName("");
    setCreateUrl("");
    setCreateMarkdown("");
    setSelectedFile(null);
    setCreateError(null);
    setCreating(false);
  }

  async function handleCreateSubmit() {
    setCreateError(null);
    setCreating(true);
    try {
      let created: DesignSystemAsset;
      if (createMode === "url") {
        const cleanUrl = createUrl.trim();
        if (!/^https?:\/\//i.test(cleanUrl)) {
          throw new Error("请输入以 http:// 或 https:// 开头的有效网址");
        }
        const res = await loomDesignSystemsApi.extract({
          mode: "url",
          url: cleanUrl,
          captureMode,
          ...(createName.trim() ? { name: createName.trim() } : {}),
        });
        created = res.asset;
      } else if (createMode === "image" || createMode === "video") {
        if (!selectedFile) {
          throw new Error(
            createMode === "image" ? "请先选择一张参考图片" : "请先选择一段参考视频",
          );
        }
        const base64 = await fileToBase64(selectedFile);
        const res = await loomDesignSystemsApi.extract({
          mode: createMode,
          base64,
          filename: selectedFile.name,
          mime: selectedFile.type,
          captureMode,
          ...(createName.trim() ? { name: createName.trim() } : {}),
        });
        created = res.asset;
      } else {
        if (!createMarkdown.trim()) {
          throw new Error("请粘贴或上传 DESIGN.md 内容");
        }
        const res = await loomDesignSystemsApi.importMarkdown({
          markdown: createMarkdown,
          ...(createName.trim() ? { name: createName.trim() } : {}),
        });
        created = res.asset;
      }

      setShowCreateModal(false);
      resetCreateModal();
      await loadList(false, true);
      setSelectedAsset(created);
      toast.success(`设计资产「${created.name}」已生成并通过 ${created.audit.totalScore}/100 体检`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "提取或导入失败");
    } finally {
      setCreating(false);
    }
  }

  // Detail View (Refero Editorial Detail Layout)
  if (selectedAsset) {
    return (
      <div
        className={
          embedded
            ? "flex shrink-0 flex-col pt-1 pb-12"
            : "rk-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5"
        }
      >
        <div className="mx-auto mb-3 flex w-full max-w-[1160px] items-center justify-between">
          <button
            type="button"
            onClick={() => setSelectedAsset(null)}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span>返回全部设计资产</span>
          </button>
        </div>

        {error ? (
          <FailureStateCard
            variant="bar"
            className="mx-auto mb-4 w-full max-w-[1160px]"
            error={error}
            reason={humanizeUiError(error)}
            onDismiss={() => setError(null)}
          />
        ) : null}

        <DesignSystemVisualizerCard
          asset={selectedAsset}
          onRollbackVersion={handleRollback}
          onExport={() => void handleExport(selectedAsset.id)}
          onDelete={() => void handleDelete(selectedAsset)}
        />
      </div>
    );
  }

  // Refero-Style Gallery Grid View
  return (
    <div
      className={
        embedded
          ? "flex shrink-0 flex-col pt-1 pb-12"
          : "rk-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5"
      }
    >
      {/* Clean Top Controls Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex h-9 w-72 max-w-full items-center gap-2 rounded-full border border-border/80 bg-card px-3.5 text-muted-foreground shadow-[0_2px_8px_rgba(20,21,24,0.03)]">
            <Search className="size-3.5 shrink-0 opacity-70" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索风格、字体、材质或标签…"
              className="min-w-0 flex-1 bg-transparent text-body-sm text-foreground placeholder:text-faint-foreground outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="设计资产来源筛选"
            className="inline-flex items-center gap-0.5 rounded-full bg-muted/85 p-0.5"
          >
            {(
              [
                { id: "all", label: `全部 ${counts.all}` },
                { id: "preset", label: `官方精选 ${counts.preset}` },
                { id: "custom", label: `我的提取 ${counts.custom}` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSourceFilter(f.id)}
                className={`h-7 whitespace-nowrap rounded-full px-3 text-[12px] font-medium tabular-nums transition-all ${
                  sourceFilter === f.id
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="设计资产明暗筛选"
            className="inline-flex items-center gap-0.5 rounded-full bg-muted/70 p-0.5"
          >
            {(
              [
                { id: "all", label: "全部色系" },
                { id: "light", label: "浅色" },
                { id: "dark", label: "暗黑" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setToneFilter(t.id)}
                className={`h-7 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-medium transition-all ${
                  toneFilter === t.id
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <Button
          size="sm"
          onClick={() => {
            resetCreateModal();
            setShowCreateModal(true);
          }}
          className="h-9 gap-1.5 rounded-full px-4 shadow-[0_4px_14px_rgba(20,21,24,0.14)]"
        >
          <Plus className="size-4" />
          <span>新建设计资产</span>
        </Button>
      </div>

      {error ? (
        <FailureStateCard
          variant="bar"
          className="mb-4"
          error={error}
          reason={humanizeUiError(error)}
          onDismiss={() => setError(null)}
        />
      ) : null}

      {loading || loadingDetail ? (
        <div className="grid flex-1 place-items-center py-20 text-body-sm text-muted-foreground">
          <Spinner aria-label="正在加载设计资产…" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="grid flex-1 place-items-center py-16 text-center">
          <div className="max-w-sm">
            <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <Layers className="size-5" />
            </div>
            <h2 className="text-body-lg font-semibold text-foreground">
              {sourceFilter === "custom" && counts.custom === 0
                ? "还没有自己提取的设计资产"
                : "暂无匹配的设计资产"}
            </h2>
            <p className="mt-1 text-body-sm text-muted-foreground">
              {sourceFilter === "custom" && counts.custom === 0
                ? "官方预置风格都在「官方精选」里；点击右上角「新建设计资产」，贴入网址、上传参考图/视频或导入 DESIGN.md，你的专属资产就会收录在这里。"
                : "点击右上角「新建设计资产」，贴入网址、上传参考图/视频或导入 DESIGN.md 即可生成可视化设计规范。"}
            </p>
          </div>
        </div>
      ) : (
        /* Refero-Style Spacious 2-Column Editorial Style Cards (Chunked Progressive Load) */
        <>
          <div className="grid grid-cols-1 gap-x-6 gap-y-8 lg:grid-cols-2">
            {visibleItems.map((item) => {
            const palette = summaryToMiniPalette(item);
            const dots =
              item.previewTheme?.dots && item.previewTheme.dots.length > 0
                ? item.previewTheme.dots
                : item.previewSwatches.map((s) => s.value);

            return (
              <article key={item.id} className="group flex flex-col">
                {/* Living Style Specimen Card Frame (Refero Signature!) */}
                <button
                  type="button"
                  onClick={() => void openDetail(item.id)}
                  className="relative flex w-full flex-col overflow-hidden rounded-[24px] text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_44px_rgba(12,18,24,0.10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  style={{
                    backgroundColor: palette.background,
                    border: `1px solid ${palette.border}`,
                  }}
                >
                  {/* Top Specimen Row: Giant Display Aa + Crisp Circular Palette Dots */}
                  <div className="flex items-start justify-between gap-4 px-7 pt-6 pb-5">
                    <span
                      className="text-[44px] leading-none font-semibold tracking-[-1.2px]"
                      style={{
                        color: palette.ink,
                        fontFamily: `"${item.displayFont}", sans-serif`,
                      }}
                    >
                      Aa
                    </span>
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1.5">
                      {dots.slice(0, 5).map((hex, i) => (
                        <span
                          key={`${item.id}-dot-${i}`}
                          title={hex}
                          className="size-[22px] rounded-full shadow-xs"
                          style={{
                            backgroundColor: hex,
                            border: palette.isDark
                              ? "1px solid rgba(255,255,255,0.22)"
                              : "1px solid rgba(12,18,24,0.12)",
                          }}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Flush-Bottom Inset Preview Window (Real Cover Image OR Live Token Specimen) */}
                  <div
                    className="mx-6 h-[204px] overflow-hidden rounded-t-[16px] shadow-[0_-2px_20px_rgba(12,18,24,0.06)] transition-transform duration-300 group-hover:scale-[1.012]"
                    style={{
                      borderTop: `1px solid ${palette.border}`,
                      borderLeft: `1px solid ${palette.border}`,
                      borderRight: `1px solid ${palette.border}`,
                      backgroundColor: palette.surface,
                    }}
                  >
                    {item.coverImageUrl ? (
                      <img
                        src={item.coverImageUrl}
                        alt={item.name}
                        loading="lazy"
                        className="h-full w-full object-cover object-top"
                      />
                    ) : (
                      <DesignSystemMiniScreen palette={palette} variant="hero" />
                    )}
                  </div>
                </button>

                {/* Minimal Editorial Caption Outside Below Card (Refero Signature!) */}
                <div className="mt-3 flex items-center justify-between gap-3 px-0.5">
                  <button
                    type="button"
                    onClick={() => void openDetail(item.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    {item.brandIconUrl ? (
                      <img
                        src={item.brandIconUrl}
                        alt=""
                        className="size-9 shrink-0 rounded-[11px] border border-border/70 object-cover shadow-xs"
                      />
                    ) : (
                      <DesignSystemBrandMark
                        primary={palette.primary}
                        accent1={palette.accent1}
                        accent2={palette.accent2}
                        size="sm"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[14px] font-semibold text-foreground group-hover:underline">
                          {item.name}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">
                        {item.description}
                      </p>
                    </div>
                  </button>

                  {/* Quiet Hover-Revealed Quick Actions */}
                  <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      title="导出规范包"
                      aria-label={`导出 ${item.name}`}
                      onClick={() => void handleExport(item.id)}
                      className="flex size-7 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-xs hover:text-foreground"
                    >
                      <Download className="size-3.5" />
                    </button>
                    {!item.isPreset ? (
                      <button
                        type="button"
                        title="删除设计资产"
                        aria-label={`删除 ${item.name}`}
                        onClick={() => void handleDelete(item)}
                        className="flex size-7 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-xs hover:border-destructive/40 hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
          </div>

          {hasMore ? (
            <div ref={loadMoreRef} className="h-6 w-full" aria-hidden="true" />
          ) : null}
        </>
      )}

      {/* + 新建设计资产 Modal */}
      {showCreateModal ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="新建设计资产"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-lg overflow-hidden rounded-[24px] border border-border bg-card shadow-[0_24px_64px_rgba(12,18,24,0.22)]">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">新建设计资产</h2>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  自动完成色彩/字体/质感提取与对比度体检，直出可视化卡片与 DESIGN.md
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭弹窗"
                onClick={() => setShowCreateModal(false)}
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div className="grid grid-cols-4 gap-1 rounded-2xl bg-muted p-1">
                {(
                  [
                    { id: "url", label: "贴网址", icon: Globe },
                    { id: "image", label: "传图片", icon: ImageIcon },
                    { id: "video", label: "传视频", icon: Film },
                    { id: "markdown", label: "导入 MD", icon: FileCode2 },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = createMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setCreateMode(m.id);
                        setCreateError(null);
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-[12px] font-medium transition-all ${
                        active
                          ? "bg-card text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Icon className="size-3.5" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-foreground">
                  资产名称（选填，留空自动命名）
                </label>
                <input
                  type="text"
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  placeholder="例如：极简磨砂玻璃设计系统"
                  className="h-9 w-full rounded-xl border border-border bg-background px-3 text-[13px] text-foreground outline-none focus:border-foreground/40"
                />
              </div>

              {createMode === "url" ? (
                <div className="space-y-3">
                  <div>
                    <label className="mb-1.5 block text-[12px] font-medium text-foreground">
                      目标网页 URL
                    </label>
                    <input
                      type="url"
                      value={createUrl}
                      onChange={(e) => setCreateUrl(e.target.value)}
                      placeholder="https://linear.app"
                      className="h-9 w-full rounded-xl border border-border bg-background px-3 text-[13px] text-foreground outline-none focus:border-foreground/40"
                    />
                  </div>
                  <div className="flex items-center gap-2 text-[12px]">
                    <span className="text-muted-foreground">采集档位：</span>
                    {(["quick", "deep"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setCaptureMode(m)}
                        className={`rounded-full px-3 py-1 text-[11.5px] font-medium ${
                          captureMode === m
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {m === "quick" ? "快速提取（约 8 秒）" : "深度提取"}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {createMode === "image" || createMode === "video" ? (
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={createMode === "image" ? "image/*" : "video/*"}
                    className="hidden"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/35 px-4 py-8 text-center transition-colors hover:border-foreground/30 hover:bg-muted/55"
                  >
                    <Upload className="mb-2 size-6 text-muted-foreground" />
                    <div className="text-[13px] font-medium text-foreground">
                      {selectedFile
                        ? selectedFile.name
                        : createMode === "image"
                          ? "点击选择参考图（自动剥离展示图外框）"
                          : "点击选择产品录屏视频（自动抽帧测动效）"}
                    </div>
                    <div className="mt-1 text-[11.5px] text-muted-foreground">
                      {createMode === "image" ? "支持 PNG / JPG / WebP" : "支持 MP4 / MOV / WebM"}
                    </div>
                  </button>
                </div>
              ) : null}

              {createMode === "markdown" ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[12px] font-medium text-foreground">
                      粘贴 DESIGN.md 内容
                    </label>
                    <input
                      ref={mdFileInputRef}
                      type="file"
                      accept=".md,.markdown,text/markdown,text/plain"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        void file.text().then((txt) => {
                          setCreateMarkdown(txt);
                          if (!createName.trim()) {
                            setCreateName(file.name.replace(/\.[^.]+$/, ""));
                          }
                        });
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => mdFileInputRef.current?.click()}
                      className="text-[11.5px] font-medium text-foreground underline-offset-2 hover:underline"
                    >
                      从本地 .md 文件载入
                    </button>
                  </div>
                  <textarea
                    rows={7}
                    value={createMarkdown}
                    onChange={(e) => setCreateMarkdown(e.target.value)}
                    placeholder="粘贴符合 v2.4 / 标准 YAML 规范的 DESIGN.md…"
                    className="w-full rounded-xl border border-border bg-background p-3 font-mono text-[11.5px] text-foreground outline-none focus:border-foreground/40"
                  />
                </div>
              ) : null}

              <InlineFieldError message={createError ? humanizeUiError(createError) : null} />
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
              <Button
                size="sm"
                variant="ghost"
                disabled={creating}
                onClick={() => setShowCreateModal(false)}
              >
                取消
              </Button>
              <Button
                size="sm"
                disabled={creating}
                onClick={() => void handleCreateSubmit()}
                className="gap-1.5 rounded-full px-5"
              >
                {creating ? <Spinner className="size-3.5" /> : <Sparkles className="size-3.5" />}
                <span>{creating ? "提取与体检中…" : "立即生成设计资产"}</span>
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
