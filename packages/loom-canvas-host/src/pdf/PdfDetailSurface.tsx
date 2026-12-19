import { Button } from "@designpod/canvas-components";
import { FileText } from "lucide-react";
import React from "react";
import { isZhLocale } from "../locale-utils";
import type { PdfDocInfo } from "./pdf-cache";
import {
  appendPdfQuery,
  evictCachedPdf,
  fetchCachedPdfBlobUrl,
  fetchCachedPdfInfo,
  peekCachedPdfInfo,
} from "./pdf-cache";

function PdfDetailPageItem({
  page,
  width,
  height,
  sourceUrl,
  title,
  zoom,
  locale,
  scrollRoot,
  onBecomeVisible,
}: {
  readonly page: number;
  readonly width: number;
  readonly height: number;
  readonly sourceUrl: string;
  readonly title: string;
  readonly zoom: number;
  readonly locale?: string | null | undefined;
  readonly scrollRoot: HTMLDivElement | null;
  readonly onBecomeVisible: (page: number, ratio: number) => void;
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [shouldRender, setShouldRender] = React.useState(page <= 3);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setShouldRender(true);
      return undefined;
    }
    const nearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setShouldRender(true);
        }
      },
      { root: scrollRoot, rootMargin: "900px 0px", threshold: 0 },
    );
    const activeObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            onBecomeVisible(page, entry.intersectionRatio);
          }
        }
      },
      { root: scrollRoot, threshold: [0.15, 0.5, 0.85] },
    );
    nearObserver.observe(el);
    activeObserver.observe(el);
    return () => {
      nearObserver.disconnect();
      activeObserver.disconnect();
    };
  }, [onBecomeVisible, page, scrollRoot]);

  const targetWidth = Math.round(840 * zoom);

  return (
    <div
      ref={containerRef}
      style={{
        width: `${targetWidth}px`,
        maxWidth: zoom <= 1 ? "100%" : undefined,
        aspectRatio: `${Math.max(1, width)} / ${Math.max(1, height)}`,
        borderRadius: 12,
        overflow: "hidden",
        background: "#ffffff",
        border: "1px solid rgba(20, 21, 24, 0.06)",
        boxShadow: "0 8px 28px rgba(20, 21, 24, 0.07)",
        flexShrink: 0,
      }}
    >
      {shouldRender ? (
        <img
          src={appendPdfQuery(sourceUrl, `pdf=page&page=${page}&width=1600`)}
          alt={isZhLocale(locale) ? `${title} - 第 ${page} 页` : `${title} - Page ${page}`}
          loading={page <= 2 ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          style={{ width: "100%", height: "auto", display: "block", background: "#ffffff" }}
        />
      ) : null}
    </div>
  );
}

export interface PdfDetailViewerState {
  readonly state: "idle" | "loading" | "ready" | "error";
  readonly info: PdfDocInfo | null;
  readonly blobUrl: string | null;
  readonly fallbackIframe: boolean;
  readonly retry: () => void;
}

export function usePdfDetailSource(enabled: boolean, sourceUrl: string): PdfDetailViewerState {
  const [info, setInfo] = React.useState<PdfDocInfo | null>(null);
  const [blobUrl, setBlobUrl] = React.useState<string | null>(null);
  const [fallbackIframe, setFallbackIframe] = React.useState(false);
  const [state, setState] = React.useState<"idle" | "loading" | "ready" | "error">("idle");
  const [retryNonce, setRetryNonce] = React.useState(0);

  React.useEffect(() => {
    if (!enabled) {
      setBlobUrl(null);
      setInfo(null);
      setFallbackIframe(false);
      setState("idle");
      return;
    }
    if (!sourceUrl) {
      setBlobUrl(null);
      setInfo(null);
      setFallbackIframe(false);
      setState("error");
      return;
    }
    if (retryNonce > 0) {
      evictCachedPdf(sourceUrl);
    }
    const cachedInfo = retryNonce === 0 ? peekCachedPdfInfo(sourceUrl) : null;
    if (cachedInfo) {
      setInfo(cachedInfo);
      setFallbackIframe(false);
      setState("ready");
      return;
    }
    const controller = new AbortController();
    setState("loading");
    setInfo(null);
    setBlobUrl(null);
    setFallbackIframe(false);
    void fetchCachedPdfInfo(sourceUrl, controller.signal)
      .then(async (loadedInfo) => {
        if (controller.signal.aborted) return;
        if (loadedInfo) {
          setInfo(loadedInfo);
          setFallbackIframe(false);
          setState("ready");
          return;
        }
        const blob = await fetchCachedPdfBlobUrl(sourceUrl, controller.signal);
        if (controller.signal.aborted) return;
        setBlobUrl(blob);
        setFallbackIframe(true);
        setState("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("error");
      });
    return () => {
      controller.abort();
    };
  }, [enabled, retryNonce, sourceUrl]);

  const retry = React.useCallback(() => {
    setRetryNonce((n) => n + 1);
  }, []);

  return { state, info, blobUrl, fallbackIframe, retry };
}

export interface PdfDetailSurfaceProps {
  readonly fileName: string;
  readonly sourceUrl: string;
  readonly zoom: number;
  readonly locale?: string | undefined;
  readonly viewer: PdfDetailViewerState;
  readonly onActivePageChange: (page: number) => void;
}

export function PdfDetailSurface({
  fileName,
  sourceUrl,
  zoom,
  locale,
  viewer,
  onActivePageChange,
}: PdfDetailSurfaceProps) {
  const isEn = !isZhLocale(locale);
  const [scrollEl, setScrollEl] = React.useState<HTMLDivElement | null>(null);

  if (viewer.state === "ready" && viewer.info && !viewer.fallbackIframe) {
    return (
      <div ref={setScrollEl} className="loom-detail-pdf-scroll">
        <div className="mx-auto flex w-full flex-col items-center gap-5">
          {viewer.info.pages.map((p) => (
            <PdfDetailPageItem
              key={p.page}
              page={p.page}
              width={p.width}
              height={p.height}
              sourceUrl={sourceUrl}
              title={fileName}
              zoom={zoom}
              locale={locale}
              scrollRoot={scrollEl}
              onBecomeVisible={onActivePageChange}
            />
          ))}
        </div>
      </div>
    );
  }

  if (viewer.state === "ready" && viewer.blobUrl) {
    return (
      <div
        className="loom-detail-pdf-wrap"
        style={{
          position: "relative",
          flex: "1 1 auto",
          minHeight: 0,
          width: "100%",
          height: "100%",
          overflow: "hidden",
          background: "#ffffff",
        }}
      >
        <iframe
          title={fileName}
          src={viewer.blobUrl}
          style={{
            position: "relative",
            left: "-12px",
            width: "calc(100% + 28px)",
            height: "100%",
            border: 0,
            display: "block",
            background: "#ffffff",
          }}
        />
      </div>
    );
  }

  if (viewer.state === "error") {
    return (
      <div className="grid h-full w-full place-items-center p-6 text-center text-sm text-muted-foreground">
        <div className="flex flex-col items-center gap-3">
          <FileText size={28} aria-hidden="true" />
          <div>
            {isEn ? "Failed to load PDF preview. Click to retry." : "PDF 预览加载失败，可点击重试"}
          </div>
          <Button type="button" variant="secondary" size="xs" onClick={viewer.retry}>
            {isEn ? "Reload" : "重新加载"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid h-full w-full place-items-center text-sm text-muted-foreground">
      {isEn ? "Loading PDF preview…" : "正在加载 PDF 预览…"}
    </div>
  );
}
