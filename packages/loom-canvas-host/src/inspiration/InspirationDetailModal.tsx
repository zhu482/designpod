import type { InspirationItem, PromptGalleryItem, PromptGalleryListItem } from "@loom/contracts";
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  compactParams,
  galleryByline,
  gallerySourceLink,
  gallerySourceName,
  isJimengItem,
  isSrefPrompt,
  samplePrompts,
  tagLabel,
  thumbSrc,
  toInspirationItem,
} from "./gallery-helpers";
import type { LoomInspirationBridge } from "./types";

interface InspirationDetailModalProps {
  preview: PromptGalleryListItem;
  bridge: LoomInspirationBridge;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onHide: (id: string) => Promise<void> | void;
  onSelectTag?: (tag: string) => void;
}

function base64ToBlob(base64: string, contentType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: contentType || "image/png" });
}

function extFromMime(mime: string): string {
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("avif")) return "avif";
  return "jpg";
}

export const InspirationDetailModal: React.FC<InspirationDetailModalProps> = ({
  preview,
  bridge,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  onHide,
  onSelectTag,
}) => {
  const drawerRef = useRef<HTMLDivElement>(null);
  const jimeng = isJimengItem(preview);
  const [fullItem, setFullItem] = useState<PromptGalleryItem | null>(null);
  const [jimengItem, setJimengItem] = useState<InspirationItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [heroSrc, setHeroSrc] = useState<string | null>(() => thumbSrc(preview.thumbnailUrl));
  const [loadingFullImg, setLoadingFullImg] = useState(false);
  const [descOpen, setDescOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [savingAsset, setSavingAsset] = useState(false);
  const [savedAssetMsg, setSavedAssetMsg] = useState<string | null>(null);
  const [creatingSimilar, setCreatingSimilar] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    drawerRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setFullItem(null);
    setJimengItem(null);
    setActiveIndex(0);
    setHeroSrc(thumbSrc(preview.thumbnailUrl));
    setDescOpen(false);
    setSavedAssetMsg(null);
    setActionError(null);
    setLoadingDetail(true);

    if (jimeng) {
      const rawId = preview.id.startsWith("jimeng:") ? preview.id.slice(7) : preview.id;
      void bridge
        .getJimengDetail(rawId, preview.itemType ?? 9)
        .then((res) => {
          if (!cancelled) setJimengItem(res.item);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setLoadingDetail(false);
        });
    } else {
      void bridge
        .getGalleryItem(preview.id)
        .then((item) => {
          if (!cancelled && item) setFullItem(item);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setLoadingDetail(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [bridge, jimeng, preview.id, preview.itemType, preview.thumbnailUrl]);

  const item: InspirationItem = useMemo(() => {
    if (jimengItem) return jimengItem;
    if (fullItem) return toInspirationItem(fullItem);
    return toInspirationItem(preview);
  }, [fullItem, jimengItem, preview]);

  const merged = fullItem ?? preview;
  const images = item.images;
  const currentImage = images[activeIndex] ?? images[0];

  useEffect(() => {
    let cancelled = false;
    let revokeUrl: string | null = null;
    const rawUrl = currentImage?.url ?? preview.thumbnailUrl;
    const fallbackSrc = thumbSrc(rawUrl) ?? thumbSrc(preview.thumbnailUrl);
    if (fallbackSrc) setHeroSrc(fallbackSrc);

    if ((!rawUrl && !jimeng) || (!jimeng && rawUrl && rawUrl === preview.thumbnailUrl && fallbackSrc)) {
      setLoadingFullImg(false);
      return () => undefined;
    }

    setLoadingFullImg(true);
    void bridge
      .fetchInspirationImage({
        url: rawUrl || preview.url,
        ...(jimeng ? { itemId: item.id, itemType: item.itemType, index: activeIndex } : {}),
      })
      .then((data) => {
        if (cancelled || !data.base64) return;
        const blob = base64ToBlob(data.base64, data.contentType);
        revokeUrl = URL.createObjectURL(blob);
        setHeroSrc(revokeUrl);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingFullImg(false);
      });

    return () => {
      cancelled = true;
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [activeIndex, bridge, currentImage?.url, item.id, item.itemType, jimeng, preview.thumbnailUrl, preview.url]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft" && hasPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === "ArrowRight" && hasNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasNext, hasPrev, onClose, onNext, onPrev]);

  const copyText = useCallback((key: string, text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
    });
  }, []);

  const handleDownload = useCallback(async () => {
    const rawUrl = currentImage?.url ?? preview.thumbnailUrl ?? "";
    if (!rawUrl && !jimeng) return;
    setDownloading(true);
    setActionError(null);
    try {
      const data = await bridge.fetchInspirationImage({
        url: rawUrl || preview.url,
        ...(jimeng ? { itemId: item.id, itemType: item.itemType, index: activeIndex } : {}),
      });
      const blob = base64ToBlob(data.base64, data.contentType);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeName = (item.title || "inspiration").replace(/[^\w\u4e00-\u9fff-]+/g, "_").slice(0, 48);
      a.download = `${safeName}.${extFromMime(data.contentType)}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "原图下载失败");
    } finally {
      setDownloading(false);
    }
  }, [
    activeIndex,
    bridge,
    currentImage?.url,
    item.id,
    item.itemType,
    item.title,
    jimeng,
    preview.thumbnailUrl,
    preview.url,
  ]);

  const handleSaveAsset = useCallback(async () => {
    setSavingAsset(true);
    setActionError(null);
    setSavedAssetMsg(null);
    try {
      const res = await bridge.saveToPersonalAssets({
        name: item.title || merged.title || (merged.prompt ?? "").slice(0, 40) || "灵感收藏",
        description: merged.prompt ?? undefined,
        prompt: merged.prompt ?? undefined,
        tags: [...(merged.tags ?? [])],
        sourceUrl: gallerySourceLink(preview) ?? undefined,
        imageUrl: currentImage?.url ?? preview.thumbnailUrl ?? undefined,
        ...(jimeng ? { itemId: item.id, itemType: item.itemType, index: activeIndex } : {}),
      });
      if (!res.ok) {
        setActionError(res.message || "保存到素材库失败");
      } else {
        setSavedAssetMsg("已存入素材库");
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "保存到素材库失败");
    } finally {
      setSavingAsset(false);
    }
  }, [
    activeIndex,
    bridge,
    currentImage?.url,
    item.id,
    item.itemType,
    item.title,
    jimeng,
    merged.prompt,
    merged.tags,
    merged.title,
    preview,
  ]);

  const handleCreateSimilar = useCallback(async () => {
    setCreatingSimilar(true);
    setActionError(null);
    try {
      const promptText = item.prompt?.trim() || merged.prompt?.trim() || item.title || "";
      const res = await bridge.createSimilarInChat({
        title: item.title || merged.title || "灵感参考",
        prompt: promptText,
        sourceName: gallerySourceName(preview),
        style: merged.style,
        aspect: merged.aspect ?? undefined,
        imageUrl: currentImage?.url ?? preview.thumbnailUrl ?? undefined,
        mode: "similar",
        ...(jimeng ? { itemId: item.id, itemType: item.itemType, index: activeIndex } : {}),
      });
      if (!res.ok) {
        setActionError(res.message || "填入对话失败");
      } else {
        onClose();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "填入对话失败");
    } finally {
      setCreatingSimilar(false);
    }
  }, [
    activeIndex,
    bridge,
    currentImage?.url,
    item.id,
    item.itemType,
    item.prompt,
    item.title,
    jimeng,
    merged.aspect,
    merged.prompt,
    merged.style,
    merged.title,
    onClose,
    preview,
  ]);

  const byline = galleryByline({
    author: item.author?.name || merged.author,
    model: item.model || merged.model,
    publishedAt: item.publishedAt ?? fullItem?.publishedAt ?? null,
  });
  const params = fullItem ? compactParams(fullItem) : [];
  const samples = fullItem ? samplePrompts(fullItem) : [];
  const srcLink = gallerySourceLink(preview);
  const promptText = item.prompt ?? merged.prompt ?? "";
  const description = fullItem?.description?.trim() ?? "";

  return (
    <div
      className="pg-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={item.title || "灵感详情"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pg-drawer" ref={drawerRef} tabIndex={-1}>
        <header className="pg-drawer__bar">
          <div className="pg-drawer__src">
            <span>来源：{gallerySourceName(preview)}</span>
            {merged.purpose ? <span className="pg-dot" /> : null}
            {merged.purpose ? <span>{merged.purpose}</span> : null}
            {merged.style ? <span className="pg-dot" /> : null}
            {merged.style ? <span>{merged.style}</span> : null}
          </div>
          <div className="pg-drawer__nav">
            <button
              type="button"
              className="pg-icon"
              title="上一张 (←)"
              aria-label="上一张"
              disabled={!hasPrev}
              onClick={onPrev}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="pg-icon"
              title="下一张 (→)"
              aria-label="下一张"
              disabled={!hasNext}
              onClick={onNext}
            >
              <ChevronRight size={16} />
            </button>
            <button
              type="button"
              className="pg-icon"
              title="隐藏这张"
              aria-label="隐藏这张"
              onClick={() => {
                void onHide(preview.id);
                onClose();
              }}
            >
              <EyeOff size={15} />
            </button>
            <button type="button" className="pg-icon" title="关闭 (Esc)" aria-label="关闭" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="pg-drawer__body">
          <div className="pg-drawer__media">
            <figure className="pg-hero">
              {heroSrc ? <img src={heroSrc} alt={item.title || ""} /> : null}
              {loadingFullImg ? (
                <span className="pg-hero__badge">
                  <Loader2 size={12} className="insp-spin" /> 加载高清原图…
                </span>
              ) : null}
            </figure>
            {images.length > 1 ? (
              <div className="pg-strip" role="list" aria-label="作品图片">
                {images.map((img, i) => {
                  const s = thumbSrc(img.url);
                  return (
                    <button
                      key={`${img.url}-${i}`}
                      type="button"
                      className="pg-strip__thumb"
                      data-active={activeIndex === i || undefined}
                      onClick={() => setActiveIndex(i)}
                      aria-label={`查看第 ${i + 1} 张图`}
                    >
                      {s ? <img src={s} alt="" loading="lazy" /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="pg-info">
            <h2 className="pg-info__title">{item.title || "灵感作品"}</h2>
            {byline.length > 0 ? (
              <div className="pg-info__by">
                {byline.map((seg, i) => (
                  <React.Fragment key={seg}>
                    {i > 0 ? <span className="pg-dot" /> : null}
                    <span>{seg}</span>
                  </React.Fragment>
                ))}
                {merged.aspect ? (
                  <>
                    <span className="pg-dot" />
                    <span className="pg-tnum">{merged.aspect}</span>
                  </>
                ) : null}
              </div>
            ) : null}

            <div className="pg-detail-actions">
              <button
                type="button"
                className="pg-btn pg-btn--primary"
                disabled={creatingSimilar}
                onClick={() => void handleCreateSimilar()}
              >
                {creatingSimilar ? <Loader2 size={14} className="insp-spin" /> : <Sparkles size={14} />}
                <span>{creatingSimilar ? "正在填入…" : "做同款"}</span>
              </button>
              <button
                type="button"
                className="pg-btn pg-btn--ghost"
                disabled={savingAsset}
                onClick={() => void handleSaveAsset()}
              >
                {savingAsset ? (
                  <Loader2 size={14} className="insp-spin" />
                ) : savedAssetMsg ? (
                  <Check size={14} />
                ) : (
                  <BookmarkPlus size={14} />
                )}
                <span>{savedAssetMsg ?? "保存到素材库"}</span>
              </button>
              <button
                type="button"
                className="pg-btn pg-btn--ghost"
                disabled={downloading}
                onClick={() => void handleDownload()}
                title="下载原图"
              >
                {downloading ? <Loader2 size={14} className="insp-spin" /> : <Download size={14} />}
                <span>下载</span>
              </button>
            </div>

            {actionError ? (
              <p className="pg-inline-err" role="alert">
                {actionError}
              </p>
            ) : null}

            {loadingDetail && !promptText ? <p className="pg-inline-err">正在加载完整提示词与参数…</p> : null}

            {promptText ? (
              <section className="pg-sec">
                <div className="pg-sec__head">
                  <span>提示词 Prompt</span>
                  <button
                    type="button"
                    className="pg-copy"
                    data-state={copiedKey === "main" ? "ok" : undefined}
                    onClick={() => copyText("main", promptText)}
                  >
                    {copiedKey === "main" ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedKey === "main" ? "已复制" : "复制"}</span>
                  </button>
                </div>
                <pre className={`pg-prompt${isSrefPrompt(promptText) ? " is-sref" : ""}`}>{promptText}</pre>
              </section>
            ) : null}

            {samples.length > 0 ? (
              <section className="pg-sec">
                <div className="pg-sec__head">
                  <span>
                    示例提示词 <em>({samples.length})</em>
                  </span>
                </div>
                <ul className="pg-samples">
                  {samples.map((sp, i) => (
                    <li key={`${i}-${sp.slice(0, 16)}`}>
                      <p>{sp}</p>
                      <button
                        type="button"
                        className="pg-copy"
                        data-state={copiedKey === `s-${i}` ? "ok" : undefined}
                        onClick={() => copyText(`s-${i}`, sp)}
                      >
                        {copiedKey === `s-${i}` ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedKey === `s-${i}` ? "已复制" : "复制"}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {params.length > 0 ? (
              <section className="pg-sec">
                <div className="pg-sec__head">
                  <span>生成参数</span>
                </div>
                <dl className="pg-params">
                  {params.map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ) : null}

            {description ? (
              <section className="pg-sec">
                <div className="pg-sec__head">
                  <span>说明</span>
                </div>
                <p className={`pg-desc${descOpen ? " is-open" : ""}`}>{description}</p>
                {description.length > 180 ? (
                  <button type="button" className="pg-link" onClick={() => setDescOpen((v) => !v)}>
                    {descOpen ? "收起" : "展开全部"}
                  </button>
                ) : null}
              </section>
            ) : null}

            {merged.tags && merged.tags.length > 0 ? (
              <section className="pg-sec">
                <div className="pg-sec__head">
                  <span>标签</span>
                </div>
                <div className="pg-tags">
                  {merged.tags.slice(0, 16).map((t) => (
                    <button
                      key={t}
                      type="button"
                      className="pg-tag"
                      data-cat={t.startsWith("cat:") ? "1" : undefined}
                      onClick={() => {
                        onSelectTag?.(t);
                        onClose();
                      }}
                    >
                      {tagLabel(t)}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {srcLink ? (
              <button type="button" className="pg-source" onClick={() => void bridge.openExternalUrl(srcLink)}>
                <span>在原站点查看</span>
                <ExternalLink size={13} />
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};
