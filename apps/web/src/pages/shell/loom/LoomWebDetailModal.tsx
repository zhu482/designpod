import type { WebInspirationItem } from "@loom/contracts/inspiration";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Layers,
  LayoutTemplate,
  Loader2,
  Palette,
  Pipette,
  Tag,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  extracting?: boolean;
  hideExtractDesignSystem?: boolean;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onExtractDesignSystem: (item: WebInspirationItem) => void;
  onAddToCanvas?: (item: WebInspirationItem) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [hdMode, setHdMode] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setCopied(false);
    setVideoFailed(false);
    setHdMode(false);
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

  if (!item || typeof document === "undefined") return null;

  const isLiveWeb = item.carrier === "live-page" && Boolean(item.liveUrl);
  const previewVideoSrc = loomInspirationApi.resolveInspirationVideoUrl(item.previewVideoUrl);
  const hdVideoSrc = loomInspirationApi.resolveInspirationVideoUrl(item.videoUrl);
  const hasDistinctHd = Boolean(previewVideoSrc && hdVideoSrc && previewVideoSrc !== hdVideoSrc);
  // Reuse the already-warm card preview stream by default for 0ms instant modal playback;
  // allow 1-click switch to full HD original when available.
  const videoSrc = hdMode ? (hdVideoSrc || previewVideoSrc) : (previewVideoSrc || hdVideoSrc);
  const showVideo = Boolean(videoSrc) && !videoFailed;
  const host = extractHostname(item.liveUrl || item.detailUrl);
  const copyTargetUrl = item.liveUrl || item.detailUrl || item.thumbnailUrl;
  const sourceOpenUrl = item.detailUrl || item.liveUrl;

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
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm md:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[88vh] w-full max-w-[1280px] flex-col overflow-hidden rounded-3xl border border-border/60 bg-card shadow-[0_28px_80px_rgba(20,21,24,0.28)] md:flex-row"
      >
        {/* Left Visual Stage */}
        <div className="relative flex min-h-0 flex-1 flex-col bg-muted/60 dark:bg-secondary/40">
          <div className="rk-scroll flex min-h-0 flex-1 items-center justify-center overflow-auto p-6 md:p-10">
            {showVideo ? (
              <video
                ref={videoRef}
                key={item.id}
                src={videoSrc}
                poster={item.thumbnailUrl}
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
              <img
                src={item.thumbnailUrl}
                alt={item.title}
                referrerPolicy="no-referrer"
                className="max-h-full w-auto max-w-full rounded-2xl border border-black/[0.06] bg-white object-contain shadow-[0_14px_42px_rgba(20,21,24,0.10)] dark:border-white/10"
              />
            )}
          </div>

          {/* Bottom-Left Index Counter Pill + Optional HD Quality Toggle */}
          {total > 1 || (showVideo && hasDistinctHd) ? (
            <div className="absolute bottom-5 left-5 flex items-center gap-2">
              {total > 1 ? (
                <span className="pointer-events-none inline-flex items-center rounded-full bg-black/45 px-3 py-1 font-mono text-[12px] font-medium tabular-nums text-white backdrop-blur-md">
                  {index + 1} / {total}
                </span>
              ) : null}
              {showVideo && hasDistinctHd ? (
                <button
                  type="button"
                  onClick={() => setHdMode((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-full bg-black/55 px-3 py-1 text-[11.5px] font-medium text-white backdrop-blur-md transition-colors hover:bg-black/75"
                >
                  <span>{hdMode ? "高清原片" : "切换高清原片"}</span>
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
                  aria-label="上一个"
                  onClick={onPrev}
                  className="flex size-9 items-center justify-center rounded-full border border-border/70 bg-card/95 text-foreground shadow-sm backdrop-blur-md transition-all hover:scale-105 hover:bg-card"
                >
                  <ArrowLeft className="size-4" />
                </button>
              ) : null}
              {onNext ? (
                <button
                  type="button"
                  aria-label="下一个"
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
                className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-card text-[13px] font-semibold text-foreground shadow-2xs"
                style={
                  item.color
                    ? { backgroundColor: `${item.color}18`, borderColor: `${item.color}35` }
                    : undefined
                }
              >
                {item.color ? (
                  <span
                    className="size-3.5 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                ) : (
                  <Globe className="size-4 text-muted-foreground" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[14px] font-semibold leading-snug text-foreground">
                  {item.title}
                </h2>
                <p className="truncate text-[12px] text-muted-foreground">
                  {host || item.sourceName}
                </p>
              </div>
            </div>

            <button
              type="button"
              aria-label="关闭详情"
              onClick={onClose}
              className="mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>

          {/* Structured Metadata Sections */}
          <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-3">
            {item.description ? (
              <p className="text-[12.5px] leading-[1.65] text-muted-foreground">
                {item.description}
              </p>
            ) : null}

            {/* 页面类型 */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                <LayoutTemplate className="size-3.5" />
                <span>页面类型</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <span className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-[12px] font-medium text-foreground">
                  {item.scope === "full-site" ? "整站" : "模块化页面"}
                </span>
                <span className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-[12px] font-medium text-foreground">
                  {item.category}
                </span>
                <span className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-[12px] font-medium text-muted-foreground">
                  {isLiveWeb ? "可访问原站" : showVideo ? "动态视频" : "静态截图"}
                </span>
              </div>
            </div>

            {/* 视觉风格 */}
            {item.styles.length > 0 ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                  <Palette className="size-3.5" />
                  <span>视觉风格</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {item.styles.map((st) => (
                    <span
                      key={st}
                      className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-[12px] font-medium text-foreground"
                    >
                      {st}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {/* 设计特征 / 标签 */}
            {item.tags.length > 0 ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                  <Tag className="size-3.5" />
                  <span>页面元素与特征</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {item.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-[12px] text-foreground/85"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {/* 来源与主色 */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                <Globe className="size-3.5" />
                <span>来源信息</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-lg border border-border/75 bg-card px-2.5 py-1 text-[12px] text-foreground/85">
                  {item.sourceName}
                </span>
                {item.color ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-border/75 bg-card px-2.5 py-1 font-mono text-[11.5px] text-foreground/85">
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
                      className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-secondary px-4 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary/80"
                    >
                      <Globe className="size-4" />
                      <span>查看原页面</span>
                      <ExternalLink className="size-3.5 opacity-70" />
                    </a>
                  ) : null}
                  <button
                    type="button"
                    aria-label="复制链接"
                    title={copied ? "已复制链接" : "复制链接"}
                    onClick={() => void handleCopyUrl()}
                    className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-secondary text-[13px] font-medium text-foreground transition-colors hover:bg-secondary/80 ${
                      sourceOpenUrl ? "w-10 shrink-0" : "flex-1 px-4"
                    }`}
                  >
                    {copied ? (
                      <Check className="size-4 text-emerald-600" />
                    ) : (
                      <Copy className="size-4" />
                    )}
                    {!sourceOpenUrl ? <span>{copied ? "已复制" : "复制链接"}</span> : null}
                  </button>
                </div>

                {onAddToCanvas ? (
                  <button
                    type="button"
                    onClick={() => {
                      onAddToCanvas(item);
                      onClose();
                    }}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-[13.5px] font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
                  >
                    <Layers className="size-4" />
                    <span>图片卡入画布</span>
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
                      title={isLiveWeb ? "作为浏览器网页卡写入画布" : "作为图片参考卡写入画布"}
                      onClick={() => {
                        onAddToCanvas(item);
                        onClose();
                      }}
                      className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-secondary px-4 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary/80"
                    >
                      <Layers className="size-4" />
                      <span>{isLiveWeb ? "网页卡入画布" : "图片卡入画布"}</span>
                    </button>
                  ) : null}

                  {isLiveWeb ? (
                    <button
                      type="button"
                      disabled={extracting}
                      onClick={() => {
                        onExtractDesignSystem(item);
                      }}
                      title="提取该网页的 DESIGN.md 设计规范"
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-secondary px-3.5 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary/80 disabled:opacity-65"
                    >
                      {extracting ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Pipette className="size-4" />
                      )}
                      <span>{extracting ? "提取中…" : "提取规范"}</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    aria-label="复制链接"
                    title={copied ? "已复制链接" : "复制链接"}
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
                      aria-label="查看来源页"
                      title="查看来源页"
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
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-[13.5px] font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
                  >
                    <Globe className="size-4" />
                    <span>参观网页</span>
                    <ExternalLink className="size-3.5 opacity-80" />
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={extracting}
                    onClick={() => {
                      onExtractDesignSystem(item);
                    }}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-[13.5px] font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:opacity-65"
                  >
                    {extracting ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Pipette className="size-4" />
                    )}
                    <span>{extracting ? "正在提取设计规范…" : "提取设计规范"}</span>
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
