import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { useLingui } from "@lingui/react/macro";
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Layers,
  LoaderCircle,
  Pipette,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { InspirationMasonrySkeleton } from "../../../components/inspiration/InspirationLoadingPrimitives";
import {
  resolveAmbientPlaceholderStyle,
  warmImageUrls,
} from "../../../components/inspiration/inspiration-prefetch";
import { resolveGalleryImageSources } from "../../../lib/loom/gallery-image-url";
import { loomInspirationApi } from "../../../lib/loom/loom-api-client";
import {
  AssetIconButton,
  AssetPrimaryButton,
  AssetSecondaryButton,
  AssetTagPills,
  LoomAssetPreviewModal,
} from "./LoomAssetPreviewModal";

function extractHostname(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function parseWebTileAspect(item: WebInspirationItem): {
  cssRatio: string;
  heightWeight: number;
} {
  if (
    typeof item.imageWidth === "number" &&
    typeof item.imageHeight === "number" &&
    item.imageWidth > 0 &&
    item.imageHeight > 0
  ) {
    const ratio = Math.min(2.1, Math.max(0.5, item.imageHeight / item.imageWidth));
    return { cssRatio: `${item.imageWidth} / ${item.imageHeight}`, heightWeight: ratio };
  }
  if (item.platform === "mobile") {
    return { cssRatio: "9 / 16", heightWeight: 1.78 };
  }
  return { cssRatio: "16 / 10", heightWeight: 0.625 };
}

function SimilarWebMasonryTile({
  sim,
  isQuickAdding,
  isQuickAdded,
  addLabel,
  onSelect,
  onQuickAdd,
}: {
  sim: WebInspirationItem;
  isQuickAdding: boolean;
  isQuickAdded: boolean;
  addLabel: string;
  onSelect: () => void;
  onQuickAdd?: (() => void) | undefined;
}) {
  const [loaded, setLoaded] = useState(false);
  const thumb = resolveGalleryImageSources(sim.thumbnailUrl).primary;
  const { cssRatio } = parseWebTileAspect(sim);
  const ambientStyle = resolveAmbientPlaceholderStyle(sim.color);

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      style={{ aspectRatio: cssRatio, ...ambientStyle }}
      className="group relative w-full cursor-pointer overflow-hidden rounded-lg bg-muted/55 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {!loaded ? (
        <div
          aria-hidden="true"
          className="loom-insp-shimmer pointer-events-none absolute inset-0 opacity-75"
        />
      ) : null}
      <img
        src={thumb}
        alt={sim.title || sim.category || ""}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => setLoaded(true)}
        className={`block size-full object-cover transition-[opacity,transform] duration-200 ease-out group-hover:scale-105 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-1 bg-gradient-to-t from-black/65 via-black/20 to-transparent p-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
        <span className="truncate text-caption font-medium text-white">
          {sim.category || sim.styles[0] || ""}
        </span>
        {onQuickAdd ? (
          <button
            type="button"
            aria-label={addLabel}
            disabled={isQuickAdding}
            onClick={(e) => {
              e.stopPropagation();
              onQuickAdd();
            }}
            className="pointer-events-auto flex size-6 shrink-0 items-center justify-center rounded-full bg-card/90 text-foreground shadow-sm transition-transform duration-150 hover:scale-105 hover:bg-card disabled:opacity-60"
          >
            {isQuickAdding ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : isQuickAdded ? (
              <Check className="size-3.5 text-success" />
            ) : (
              <Plus className="size-3.5" />
            )}
          </button>
        ) : null}
      </div>
    </article>
  );
}

export function LoomWebDetailModal({
  item,
  channel = "web",
  searchId,
  onSelectItem,
  prevThumbnailUrl,
  nextThumbnailUrl,
  extracting = false,
  hideExtractDesignSystem = false,
  onClose,
  onPrev,
  onNext,
  onExtractDesignSystem,
  onAddToCanvas,
}: {
  item: WebInspirationItem | null;
  channel?: "web" | "slides" | "dataviz" | undefined;
  searchId?: string | undefined;
  onSelectItem?: ((nextItem: WebInspirationItem) => void) | undefined;
  index?: number;
  total?: number;
  prevThumbnailUrl?: string;
  nextThumbnailUrl?: string;
  extracting?: boolean;
  hideExtractDesignSystem?: boolean;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onExtractDesignSystem: (item: WebInspirationItem) => void;
  onAddToCanvas?: (item: WebInspirationItem) => Promise<boolean>;
}) {
  const { t, i18n } = useLingui();
  const [adding, setAdding] = useState(false);
  const [copied, setCopied] = useState(false);
  const [similarItems, setSimilarItems] = useState<readonly WebInspirationItem[]>([]);
  const [loadingSimilar, setLoadingSimilar] = useState(false);
  const [quickAddingId, setQuickAddingId] = useState<string | null>(null);
  const [quickAddedIds, setQuickAddedIds] = useState<Record<string, boolean>>({});
  const [videoFailed, setVideoFailed] = useState(false);
  const [hdMode, setHdMode] = useState(false);
  const [imgStatus, setImgStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [naturalDim, setNaturalDim] = useState<{ w: number; h: number } | null>(null);
  const [useFallbackImg, setUseFallbackImg] = useState(false);
  const [imgRetryKey, setImgRetryKey] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setCopied(false);
    setVideoFailed(false);
    setHdMode(false);
    setImgStatus("loading");
    setNaturalDim(null);
    setUseFallbackImg(false);
    setImgRetryKey(0);
    setSimilarItems([]);
    setQuickAddingId(null);
    setQuickAddedIds({});
    if (!item?.id) {
      setLoadingSimilar(false);
      return;
    }
    let cancelled = false;
    setLoadingSimilar(true);
    loomInspirationApi
      .similarChannel({ channel, seedId: item.id, searchId, limit: 12 })
      .then((res) => {
        if (cancelled) return;
        const next = res.items ?? [];
        setSimilarItems(next);
        warmImageUrls(
          next.map((sim) => resolveGalleryImageSources(sim.thumbnailUrl).primary),
          { maxCount: 12 },
        );
      })
      .catch(() => {
        if (!cancelled) setSimilarItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSimilar(false);
      });
    return () => {
      cancelled = true;
    };
  }, [channel, item?.id, searchId]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !item || videoFailed) return;
    el.defaultMuted = true;
    el.muted = true;
    void el.play().catch(() => {});
  }, [hdMode, item, videoFailed]);

  const isLiveWeb = item?.carrier === "live-page" && Boolean(item.liveUrl);
  const previewVideoSrc = item
    ? loomInspirationApi.resolveInspirationVideoUrl(item.previewVideoUrl)
    : undefined;
  const hdVideoSrc = item
    ? loomInspirationApi.resolveInspirationVideoUrl(item.videoUrl)
    : undefined;
  const hasDistinctHd = Boolean(previewVideoSrc && hdVideoSrc && previewVideoSrc !== hdVideoSrc);
  const videoSrc = hdMode ? hdVideoSrc || previewVideoSrc : previewVideoSrc || hdVideoSrc;
  const showVideo = Boolean(videoSrc) && !videoFailed;

  useEffect(() => {
    if (!item || showVideo) return;
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      setImgStatus("loaded");
      setNaturalDim({ w: el.naturalWidth, h: el.naturalHeight });
    }
  }, [item, showVideo, imgRetryKey]);

  useEffect(() => {
    if (!item) return;
    for (const url of [prevThumbnailUrl, nextThumbnailUrl]) {
      if (!url || url === item.thumbnailUrl) continue;
      const preloader = new Image();
      preloader.referrerPolicy = "no-referrer";
      preloader.src = url;
    }
  }, [item, prevThumbnailUrl, nextThumbnailUrl]);

  const mergedTags = useMemo(() => {
    if (!item) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of [...item.styles, ...item.tags]) {
      const cleaned = raw?.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(cleaned);
    }
    return result;
  }, [item]);

  const similarColumns = useMemo(() => {
    const left: WebInspirationItem[] = [];
    const right: WebInspirationItem[] = [];
    let leftH = 0;
    let rightH = 0;
    for (const sim of similarItems.slice(0, 12)) {
      const { heightWeight } = parseWebTileAspect(sim);
      if (leftH <= rightH) {
        left.push(sim);
        leftH += heightWeight + 0.08;
      } else {
        right.push(sim);
        rightH += heightWeight + 0.08;
      }
    }
    return [left, right] as const;
  }, [similarItems]);

  const handleQuickAddSimilar = async (sim: WebInspirationItem) => {
    if (!onAddToCanvas || quickAddingId === sim.id) return;
    setQuickAddingId(sim.id);
    try {
      const ok = await onAddToCanvas(sim);
      if (ok) {
        setQuickAddedIds((prev) => ({ ...prev, [sim.id]: true }));
      }
    } finally {
      setQuickAddingId((cur) => (cur === sim.id ? null : cur));
    }
  };

  if (!item) return null;

  const isZh = i18n.locale.toLowerCase().startsWith("zh");
  const imgSources = resolveGalleryImageSources(item.thumbnailUrl);
  const resolvedThumbUrl = useFallbackImg ? imgSources.fallback : imgSources.primary;
  const imgSrc =
    imgRetryKey > 0
      ? `${resolvedThumbUrl}${resolvedThumbUrl.includes("?") ? "&" : "?"}retry=${imgRetryKey}`
      : resolvedThumbUrl;

  const host = extractHostname(item.liveUrl || item.detailUrl);
  const copyTargetUrl = item.liveUrl || item.detailUrl || item.thumbnailUrl;
  const sourceOpenUrl = item.detailUrl || item.liveUrl;

  const scopeLabel = item.scope === "full-site" ? t`Full Site` : t`Section Module`;
  const categoryBadge = [scopeLabel, item.category].filter(Boolean).join(" · ");

  const imgW = item.imageWidth || naturalDim?.w || null;
  const imgH = item.imageHeight || naturalDim?.h || null;
  const dimLabel = imgW && imgH ? `${imgW} × ${imgH}` : undefined;
  const mediaLabel = isLiveWeb
    ? t`Live website`
    : showVideo
      ? t`Motion video`
      : t`Static screenshot`;
  const subtitleParts = [dimLabel, mediaLabel, host || item.sourceName].filter(Boolean) as string[];

  const descriptionText = (item.description || "").trim();
  const showDescription =
    descriptionText.length > 0 && descriptionText.toLowerCase() !== item.title.trim().toLowerCase();

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(copyTargetUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  async function addToCanvas() {
    if (!item || !onAddToCanvas || adding) return;
    setAdding(true);
    try {
      if (await onAddToCanvas(item)) onClose();
    } finally {
      setAdding(false);
    }
  }

  const showExtractBtn = !hideExtractDesignSystem;

  const addToCanvasButton = onAddToCanvas ? (
    <AssetPrimaryButton
      disabled={adding}
      onClick={() => void addToCanvas()}
      title={
        isLiveWeb
          ? t`Add to canvas as a browser web card`
          : t`Add to canvas as an image reference card`
      }
    >
      {adding ? <LoaderCircle className="size-4 animate-spin" /> : <Layers className="size-4" />}
      <span>{adding ? t`Adding…` : t`Add to canvas`}</span>
    </AssetPrimaryButton>
  ) : null;

  const extractButton = showExtractBtn ? (
    <AssetSecondaryButton
      disabled={extracting}
      onClick={() => onExtractDesignSystem(item)}
      title={t`Extract DESIGN.md design system from this page`}
      className="py-2.5 text-body-sm"
    >
      {extracting ? (
        <LoaderCircle className="size-4 animate-spin" />
      ) : (
        <Pipette className="size-4" />
      )}
      <span>
        {extracting ? (isZh ? "提取中…" : t`Extracting…`) : isZh ? "提取设计规范" : t`Extract Spec`}
      </span>
    </AssetSecondaryButton>
  ) : null;

  return (
    <LoomAssetPreviewModal
      open
      itemKey={item.id}
      onClose={onClose}
      onPrev={onPrev}
      onNext={onNext}
      stageMode="image"
      allowZoom={!showVideo && imgStatus === "loaded"}
      allowFullscreen={!showVideo && imgStatus === "loaded"}
      stageContent={
        showVideo ? (
          <div className="relative flex max-h-full max-w-full flex-col items-center justify-center">
            <video
              ref={videoRef}
              key={item.id}
              src={videoSrc}
              poster={resolvedThumbUrl}
              autoPlay
              loop
              muted
              playsInline
              controls
              onCanPlay={(e) => {
                const el = e.currentTarget;
                el.defaultMuted = true;
                el.muted = true;
                void el.play().catch(() => {});
              }}
              onError={() => setVideoFailed(true)}
              className="max-h-[min(672px,84vh)] w-auto max-w-full rounded-[14px] bg-black object-contain shadow-[0_14px_40px_rgba(20,21,24,0.14)]"
            />
            {hasDistinctHd ? (
              <button
                type="button"
                onClick={() => setHdMode((prev) => !prev)}
                className="mt-3 inline-flex items-center gap-1 rounded-full bg-neutral-950/80 px-3 py-1 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-neutral-950"
              >
                <span>{hdMode ? t`HD original` : t`Switch to HD`}</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div className="relative flex max-h-full max-w-full items-center justify-center">
            {imgStatus === "loading" ? (
              <div
                style={resolveAmbientPlaceholderStyle(item.color)}
                className="loom-insp-shimmer flex h-[320px] w-[480px] max-w-[70vw] items-center justify-center rounded-[14px] border border-border/50 bg-muted/55 shadow-[0_14px_40px_rgba(20,21,24,0.06)]"
              >
                <span className="sr-only">{t`Loading…`}</span>
              </div>
            ) : null}

            {imgStatus === "error" ? (
              <div className="flex h-[320px] w-[480px] max-w-[70vw] flex-col items-center justify-center gap-3.5 rounded-[14px] border border-border/70 bg-card/95 px-6 text-center shadow-[0_14px_40px_rgba(20,21,24,0.08)]">
                <div className="flex size-11 items-center justify-center rounded-full bg-secondary/80 text-muted-foreground">
                  <Globe className="size-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-body-sm font-medium text-foreground">{t`Could not load`}</p>
                  <p className="line-clamp-1 max-w-[320px] text-label text-muted-foreground">
                    {item.title} · {item.sourceName}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setImgStatus("loading");
                      setImgRetryKey((prev) => prev + 1);
                    }}
                    className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-4 text-label font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
                  >
                    <RefreshCw className="size-3.5 shrink-0" />
                    <span>{t`Retry`}</span>
                  </button>
                  {sourceOpenUrl ? (
                    <a
                      href={sourceOpenUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-secondary px-4 text-label font-medium text-foreground transition-colors hover:bg-secondary/80"
                    >
                      <ExternalLink className="size-3.5 shrink-0" />
                      <span>{t`View original page`}</span>
                    </a>
                  ) : null}
                </div>
              </div>
            ) : null}

            <img
              ref={imgRef}
              key={`${item.id}-${imgRetryKey}`}
              src={imgSrc}
              alt={item.title}
              draggable={false}
              referrerPolicy="no-referrer"
              onLoad={(e) => {
                setImgStatus("loaded");
                const { naturalWidth, naturalHeight } = e.currentTarget;
                if (naturalWidth > 0 && naturalHeight > 0) {
                  setNaturalDim({ w: naturalWidth, h: naturalHeight });
                }
              }}
              onError={() => {
                if (
                  !useFallbackImg &&
                  imgSources.fallback &&
                  imgSources.fallback !== imgSources.primary
                ) {
                  setUseFallbackImg(true);
                  return;
                }
                setImgStatus("error");
              }}
              className={
                imgStatus === "error"
                  ? "hidden"
                  : `max-h-[min(672px,84vh)] w-auto max-w-full rounded-[14px] object-contain shadow-[0_14px_40px_rgba(20,21,24,0.12)] transition-opacity duration-200 ${
                      imgStatus === "loaded"
                        ? "opacity-100"
                        : "pointer-events-none absolute inset-0 opacity-0"
                    }`
              }
            />
          </div>
        )
      }
      actionDock="bottom"
      pinnedBody
      headerExtra={
        <>
          {mergedTags.length > 0 ? <AssetTagPills tags={mergedTags} limit={3} /> : null}
          {showDescription ? (
            <p className="line-clamp-2 text-body-sm leading-relaxed text-muted-foreground">
              {descriptionText}
            </p>
          ) : null}
        </>
      }
      categoryBadge={categoryBadge}
      categoryBadgeVariant="plain"
      title={item.title}
      subtitleSpecs={subtitleParts.length > 0 ? subtitleParts : undefined}
      topRightActions={
        <>
          <AssetIconButton
            label={copied ? t`URL copied` : t`Copy URL`}
            onClick={() => void handleCopyUrl()}
          >
            {copied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
          </AssetIconButton>
          {sourceOpenUrl ? (
            <AssetIconButton
              label={t`View original page`}
              onClick={() => {
                window.open(sourceOpenUrl, "_blank", "noopener,noreferrer");
              }}
            >
              <ExternalLink className="size-4" />
            </AssetIconButton>
          ) : null}
        </>
      }
      primaryAction={
        showExtractBtn && addToCanvasButton ? undefined : (addToCanvasButton ?? extractButton)
      }
      secondaryActions={
        showExtractBtn && addToCanvasButton ? (
          <>
            {extractButton}
            {addToCanvasButton}
          </>
        ) : undefined
      }
    >
      {loadingSimilar || similarItems.length > 0 ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 pb-2.5">
            <span className="text-body-sm font-medium text-foreground">
              {t`Similar aesthetics`}
            </span>
          </div>

          <div className="rk-scroll flex-1 overflow-y-auto pe-1 pb-5">
            {loadingSimilar && similarItems.length === 0 ? (
              <InspirationMasonrySkeleton
                variant="similar"
                columns={2}
                itemsPerColumn={3}
                srLabel={t`Finding similar visual references…`}
              />
            ) : (
              <div className="grid grid-cols-2 items-start gap-2.5">
                {similarColumns.map((col, colIdx) => (
                  <div key={colIdx} className="flex min-w-0 flex-col gap-2.5">
                    {col.map((sim) => (
                      <SimilarWebMasonryTile
                        key={sim.id}
                        sim={sim}
                        isQuickAdding={quickAddingId === sim.id}
                        isQuickAdded={Boolean(quickAddedIds[sim.id])}
                        addLabel={t`Add to canvas`}
                        onSelect={() => onSelectItem?.(sim)}
                        onQuickAdd={
                          onAddToCanvas
                            ? () => {
                                void handleQuickAddSimilar(sim);
                              }
                            : undefined
                        }
                      />
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </LoomAssetPreviewModal>
  );
}
