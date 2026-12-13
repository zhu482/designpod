import { useLingui } from "@lingui/react/macro";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Layers,
  LayoutTemplate,
  LoaderCircle,
  Palette,
  Pipette,
  RefreshCw,
  Tag,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { resolveGalleryImageSources } from "../../../lib/loom/gallery-image-url";
import { loomInspirationApi } from "../../../lib/loom/loom-api-client";

function extractHostname(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function LoomWebDetailModal({
  item,
  index,
  total,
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
  index: number;
  total: number;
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
  const { t } = useLingui();
  const [adding, setAdding] = useState(false);
  const [copied, setCopied] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [hdMode, setHdMode] = useState(false);
  const [imgStatus, setImgStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [useFallbackImg, setUseFallbackImg] = useState(false);
  const [imgRetryKey, setImgRetryKey] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setCopied(false);
    setVideoFailed(false);
    setHdMode(false);
    setImgStatus("loading");
    setUseFallbackImg(false);
    setImgRetryKey(0);
  }, [item?.id]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !item || videoFailed) return;
    el.defaultMuted = true;
    el.muted = true;
    void el.play().catch(() => {});
  }, [hdMode, item, videoFailed]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft" && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === "ArrowRight" && onNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, onClose, onNext, onPrev]);

  const isLiveWeb = item?.carrier === "live-page" && Boolean(item.liveUrl);
  const previewVideoSrc = item ? loomInspirationApi.resolveInspirationVideoUrl(item.previewVideoUrl) : undefined;
  const hdVideoSrc = item ? loomInspirationApi.resolveInspirationVideoUrl(item.videoUrl) : undefined;
  const hasDistinctHd = Boolean(previewVideoSrc && hdVideoSrc && previewVideoSrc !== hdVideoSrc);
  // Reuse the already-warm card preview stream by default for 0ms instant modal playback;
  // allow 1-click switch to full HD original when available.
  const videoSrc = hdMode ? hdVideoSrc || previewVideoSrc : previewVideoSrc || hdVideoSrc;
  const showVideo = Boolean(videoSrc) && !videoFailed;

  useEffect(() => {
    if (!item || showVideo) return;
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      setImgStatus("loaded");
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

  if (!item || typeof document === "undefined") return null;

  async function addToCanvas() {
    if (!item || !onAddToCanvas || adding) return;
    setAdding(true);
    try {
      if (await onAddToCanvas(item)) onClose();
    } finally {
      setAdding(false);
    }
  }

  const imgSources = resolveGalleryImageSources(item.thumbnailUrl);
  const resolvedThumbUrl = useFallbackImg ? imgSources.fallback : imgSources.primary;
  const host = extractHostname(item.liveUrl || item.detailUrl);
  const copyTargetUrl = item.liveUrl || item.detailUrl || item.thumbnailUrl;
  const sourceOpenUrl = item.detailUrl || item.liveUrl;
  const imgSrc =
    imgRetryKey > 0
      ? `${resolvedThumbUrl}${resolvedThumbUrl.includes("?") ? "&" : "?"}retry=${imgRetryKey}`
      : resolvedThumbUrl;

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(copyTargetUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      onClick={onClose}
      className="fixed inset-0 z-[var(--z-modal,60)] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm md:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[88vh] w-full max-w-[1280px] flex-col overflow-hidden rounded-[16px] border border-border/80 bg-dialog shadow-[0_18px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] md:flex-row dark:shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
      >
        {/* Left Visual Stage */}
        <div className="relative flex min-h-0 flex-1 flex-col bg-muted/60 dark:bg-secondary/40">
          <div className="rk-scroll flex min-h-0 flex-1 items-center justify-center overflow-auto p-6 md:p-10">
            {showVideo ? (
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
                className="max-h-full w-auto max-w-full rounded-2xl border border-black/[0.06] bg-black object-contain shadow-[0_14px_42px_rgba(20,21,24,0.12)] dark:border-white/10"
              />
            ) : (
              <div className="relative flex max-h-full max-w-full items-center justify-center">
                {imgStatus === "loading" ? (
                  <div className="flex h-[320px] w-[480px] max-w-[70vw] flex-col items-center justify-center gap-3 rounded-2xl border border-black/[0.06] bg-card/85 shadow-[0_14px_42px_rgba(20,21,24,0.06)] backdrop-blur-sm dark:border-white/10">
                    <div className="absolute inset-0 animate-pulse rounded-2xl bg-gradient-to-br from-secondary/60 via-muted/30 to-secondary/50" />
                    <LoaderCircle className="relative size-5 animate-spin text-muted-foreground" />
                    <span className="relative text-body-sm text-muted-foreground">{t`Loading…`}</span>
                  </div>
                ) : null}

                {imgStatus === "error" ? (
                  <div className="flex h-[320px] w-[480px] max-w-[70vw] flex-col items-center justify-center gap-3.5 rounded-2xl border border-border/70 bg-card/95 px-6 text-center shadow-[0_14px_42px_rgba(20,21,24,0.08)]">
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
                  referrerPolicy="no-referrer"
                  onLoad={() => setImgStatus("loaded")}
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
                      : `max-h-full w-auto max-w-full rounded-2xl border border-black/[0.06] bg-white object-contain shadow-[0_14px_42px_rgba(20,21,24,0.10)] transition-opacity duration-200 dark:border-white/10 ${
                          imgStatus === "loaded"
                            ? "opacity-100"
                            : "pointer-events-none absolute inset-0 opacity-0"
                        }`
                  }
                />
              </div>
            )}
          </div>

          {/* Bottom-Left Index Counter Pill + Optional HD Quality Toggle */}
          {total > 1 || (showVideo && hasDistinctHd) ? (
            <div className="absolute bottom-5 left-5 flex items-center gap-2">
              {total > 1 ? (
                <span className="pointer-events-none inline-flex items-center rounded-full bg-black/45 px-3 py-1 font-mono text-label font-medium tabular-nums text-white backdrop-blur-md">
                  {index + 1} / {total}
                </span>
              ) : null}
              {showVideo && hasDistinctHd ? (
                <button
                  type="button"
                  onClick={() => setHdMode((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-full bg-black/55 px-3 py-1 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-black/75"
                >
                  <span>{hdMode ? t`HD original` : t`Switch to HD`}</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Bottom-Right Prev/Next Circular Arrows */}
          {total > 1 && (onPrev || onNext) ? (
            <div className="absolute bottom-5 right-5 flex items-center gap-2">
              {onPrev ? (
                <button
                  type="button"
                  aria-label={t`Previous`}
                  onClick={onPrev}
                  className="flex size-9 items-center justify-center rounded-full border border-border/70 bg-card/95 text-foreground shadow-sm backdrop-blur-md transition-all hover:scale-105 hover:bg-card"
                >
                  <ArrowLeft className="size-4" />
                </button>
              ) : null}
              {onNext ? (
                <button
                  type="button"
                  aria-label={t`Next`}
                  onClick={onNext}
                  className="flex size-9 items-center justify-center rounded-full border border-border/70 bg-card/95 text-foreground shadow-sm backdrop-blur-md transition-all hover:scale-105 hover:bg-card"
                >
                  <ArrowRight className="size-4" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Right Editorial Sidebar (Mobbin-inspired clean metadata + actions) */}
        <aside className="flex w-full shrink-0 flex-col justify-between border-t border-border/60 bg-card md:w-[340px] md:border-l md:border-t-0">
          {/* Header Identity Card + Close */}
          <div className="flex items-start gap-2.5 px-5 pt-5 pb-3">
            <div className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl bg-secondary/75 px-3.5 py-2.5">
              <div
                className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-card text-body-sm font-semibold text-foreground shadow-2xs"
                style={
                  item.color
                    ? { backgroundColor: `${item.color}18`, borderColor: `${item.color}35` }
                    : undefined
                }
              >
                {item.color ? (
                  <span className="size-3.5 rounded-full" style={{ backgroundColor: item.color }} />
                ) : (
                  <Globe className="size-4 text-muted-foreground" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-body font-semibold leading-snug text-foreground">
                  {item.title}
                </h2>
                <p className="truncate text-label text-muted-foreground">
                  {host || item.sourceName}
                </p>
              </div>
            </div>

            <button
              type="button"
              aria-label={t`Close details`}
              onClick={onClose}
              className="mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>

          {/* Structured Metadata Sections */}
          <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-3">
            {item.description ? (
              <p className="text-body-sm leading-[1.65] text-muted-foreground">
                {item.description}
              </p>
            ) : null}

            {/* Page Type */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-label font-medium text-muted-foreground">
                <LayoutTemplate className="size-3.5" />
                <span>{t`Page Type`}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <span className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-label font-medium text-foreground">
                  {item.scope === "full-site" ? t`Full Site` : t`Section Module`}
                </span>
                <span className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-label font-medium text-foreground">
                  {item.category}
                </span>
                <span className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-label font-medium text-muted-foreground">
                  {isLiveWeb
                    ? t`Live website`
                    : showVideo
                      ? t`Motion video`
                      : t`Static screenshot`}
                </span>
              </div>
            </div>

            {/* Visual Style */}
            {item.styles.length > 0 ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-label font-medium text-muted-foreground">
                  <Palette className="size-3.5" />
                  <span>{t`Visual Style`}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {item.styles.map((st) => (
                    <span
                      key={st}
                      className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-label font-medium text-foreground"
                    >
                      {st}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Tags & Elements */}
            {item.tags.length > 0 ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-label font-medium text-muted-foreground">
                  <Tag className="size-3.5" />
                  <span>{t`Elements & Features`}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {item.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-label text-foreground/85"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Source & Primary Color */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-label font-medium text-muted-foreground">
                <Globe className="size-3.5" />
                <span>{t`Source`}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-label text-foreground/85">
                  {item.sourceName}
                </span>
                {item.color ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-border/75 bg-card px-2.5 py-1 font-mono text-label text-foreground/85">
                    <span
                      className="size-2.5 rounded-full border border-black/15"
                      style={{ backgroundColor: item.color }}
                    />
                    <span>{item.color.toUpperCase()}</span>
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {/* Sticky Bottom Action Area */}
          <div className="flex flex-col gap-2.5 border-t border-border/50 px-5 py-4">
            {hideExtractDesignSystem ? (
              <>
                <div className="flex items-center gap-2">
                  {sourceOpenUrl ? (
                    <a
                      href={sourceOpenUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-secondary px-4 text-body-sm font-medium text-foreground transition-colors hover:bg-secondary/80"
                    >
                      <Globe className="size-4" />
                      <span>{t`View original page`}</span>
                      <ExternalLink className="size-3.5 opacity-70" />
                    </a>
                  ) : null}
                  <button
                    type="button"
                    aria-label={t`Copy URL`}
                    title={copied ? t`URL copied` : t`Copy URL`}
                    onClick={() => void handleCopyUrl()}
                    className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-secondary text-body-sm font-medium text-foreground transition-colors hover:bg-secondary/80 ${
                      sourceOpenUrl ? "w-10 shrink-0" : "flex-1 px-4"
                    }`}
                  >
                    {copied ? (
                      <Check className="size-4 text-emerald-600" />
                    ) : (
                      <Copy className="size-4" />
                    )}
                    {!sourceOpenUrl ? <span>{copied ? t`Copied` : t`Copy URL`}</span> : null}
                  </button>
                </div>

                {onAddToCanvas ? (
                  <button
                    type="button"
                    disabled={adding}
                    onClick={addToCanvas}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 text-body font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
                  >
                    <Layers className="size-4 shrink-0" />
                    <span>{adding ? t`Adding…` : t`Add to canvas`}</span>
                  </button>
                ) : null}
              </>
            ) : (
              <>
                {/* Secondary Row */}
                <div className="flex items-center gap-2">
                  {onAddToCanvas ? (
                    <button
                      type="button"
                      title={
                        isLiveWeb
                          ? t`Add to canvas as a browser web card`
                          : t`Add to canvas as an image reference card`
                      }
                      disabled={adding}
                      onClick={addToCanvas}
                      className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-secondary px-3.5 text-body-sm font-medium text-foreground transition-colors hover:bg-secondary/80"
                    >
                      <Layers className="size-4 shrink-0" />
                      <span>{adding ? t`Adding…` : t`Add to canvas`}</span>
                    </button>
                  ) : null}

                  {isLiveWeb ? (
                    <button
                      type="button"
                      disabled={extracting}
                      onClick={() => {
                        onExtractDesignSystem(item);
                      }}
                      title={t`Extract DESIGN.md design system from this page`}
                      className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-secondary px-3.5 text-body-sm font-medium text-foreground transition-colors hover:bg-secondary/80 disabled:opacity-65"
                    >
                      {extracting ? (
                        <LoaderCircle className="size-4 shrink-0 animate-spin" />
                      ) : (
                        <Pipette className="size-4 shrink-0" />
                      )}
                      <span>{extracting ? t`Extracting…` : t`Extract Spec`}</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    aria-label={t`Copy URL`}
                    title={copied ? t`URL copied` : t`Copy URL`}
                    onClick={() => void handleCopyUrl()}
                    className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground transition-colors hover:bg-secondary/80"
                  >
                    {copied ? (
                      <Check className="size-4 text-emerald-600" />
                    ) : (
                      <Copy className="size-4" />
                    )}
                  </button>

                  {!isLiveWeb && item.detailUrl ? (
                    <a
                      href={item.detailUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t`View source page`}
                      title={t`View source page`}
                      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground transition-colors hover:bg-secondary/80"
                    >
                      <Globe className="size-4" />
                    </a>
                  ) : null}
                </div>

                {/* Primary Full-Width Obsidian CTA */}
                {isLiveWeb && item.liveUrl ? (
                  <a
                    href={item.liveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-body font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
                  >
                    <Globe className="size-4" />
                    <span>{t`Visit Website`}</span>
                    <ExternalLink className="size-3.5 opacity-80" />
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={extracting}
                    onClick={() => {
                      onExtractDesignSystem(item);
                    }}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-body font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:opacity-65"
                  >
                    {extracting ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : (
                      <Pipette className="size-4" />
                    )}
                    <span>{extracting ? t`Extracting design system…` : t`Extract Design System`}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </aside>
      </div>
    </div>,
    document.body,
  );
}
