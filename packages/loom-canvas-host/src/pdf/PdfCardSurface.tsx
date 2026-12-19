import { FileText } from "lucide-react";
import React from "react";
import { isZhLocale } from "../locale-utils";
import type { PdfDocInfo } from "./pdf-cache";
import {
  appendPdfQuery,
  fetchCachedPdfBlobUrl,
  fetchCachedPdfInfo,
  peekCachedPdfBlobUrl,
  peekCachedPdfInfo,
} from "./pdf-cache";

export interface PdfCardSurfaceProps {
  readonly sourceUrl: string;
  readonly title: string;
  readonly selected?: boolean | undefined;
  readonly nearby?: boolean | undefined;
  readonly locale?: string | null | undefined;
  readonly onPageCount?: ((count: number) => void) | undefined;
}

/** Lightweight canvas-card PDF preview backed by the shared PDF raster/blob cache. */
export function PdfCardSurface({
  sourceUrl,
  title,
  selected = false,
  nearby = true,
  locale,
  onPageCount,
}: PdfCardSurfaceProps) {
  const isZh = isZhLocale(locale);
  const [pdfInfo, setPdfInfo] = React.useState<PdfDocInfo | null>(() =>
    sourceUrl ? peekCachedPdfInfo(sourceUrl) : null,
  );
  const [mode, setMode] = React.useState<"loading" | "raster" | "iframe" | "error">(() =>
    sourceUrl && peekCachedPdfInfo(sourceUrl) ? "raster" : "loading",
  );
  const [blobUrl, setBlobUrl] = React.useState<string | null>(() =>
    sourceUrl ? peekCachedPdfBlobUrl(sourceUrl) : null,
  );
  const [wheelActive, setWheelActive] = React.useState(false);
  const wheelTimerRef = React.useRef<number | null>(null);
  const onPageCountRef = React.useRef(onPageCount);
  onPageCountRef.current = onPageCount;

  React.useEffect(() => {
    if (pdfInfo?.pageCount) {
      onPageCountRef.current?.(pdfInfo.pageCount);
    }
  }, [pdfInfo?.pageCount]);

  React.useEffect(() => {
    if (!selected) {
      setWheelActive(false);
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
      }
    }
  }, [selected]);

  React.useEffect(
    () => () => {
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
      }
    },
    [],
  );

  React.useEffect(() => {
    if (!nearby) return;
    if (!sourceUrl) {
      setPdfInfo(null);
      setBlobUrl(null);
      setMode("error");
      return;
    }
    const cachedInfo = peekCachedPdfInfo(sourceUrl);
    if (cachedInfo) {
      setPdfInfo(cachedInfo);
      setMode("raster");
      return;
    }
    let cancelled = false;
    setMode("loading");
    void fetchCachedPdfInfo(sourceUrl).then(async (info) => {
      if (cancelled) return;
      if (info) {
        setPdfInfo(info);
        setMode("raster");
        return;
      }
      const cachedBlob = peekCachedPdfBlobUrl(sourceUrl);
      if (cachedBlob) {
        setBlobUrl(cachedBlob);
        setMode("iframe");
        return;
      }
      try {
        const url = await fetchCachedPdfBlobUrl(sourceUrl);
        if (!cancelled) {
          setBlobUrl(url);
          setMode("iframe");
        }
      } catch {
        if (!cancelled) setMode("error");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [nearby, sourceUrl]);

  const handleIframeWheelCapture = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!selected || mode !== "iframe") return;
    event.stopPropagation();
    if (!wheelActive) setWheelActive(true);
    if (wheelTimerRef.current !== null) {
      window.clearTimeout(wheelTimerRef.current);
    }
    wheelTimerRef.current = window.setTimeout(() => {
      wheelTimerRef.current = null;
      setWheelActive(false);
    }, 750);
  };

  if (nearby && mode === "raster" && pdfInfo && sourceUrl) {
    return (
      <div
        className={`basic-pdf-pages-scroll${selected ? " nowheel" : ""}`}
        onWheel={(event) => {
          if (selected) event.stopPropagation();
        }}
        style={{
          width: "100%",
          height: "100%",
          minHeight: 160,
          overflowY: "auto",
          overflowX: "hidden",
          background: "#ffffff",
        }}
      >
        <div
          style={{ display: "flex", flexDirection: "column", width: "100%", background: "#ffffff" }}
        >
          {pdfInfo.pages.map((p, idx) => (
            <div
              key={p.page}
              style={{
                width: "100%",
                aspectRatio: `${Math.max(1, p.width)} / ${Math.max(1, p.height)}`,
                background: "#ffffff",
                borderTop: idx > 0 ? "1px solid rgba(20, 21, 24, 0.06)" : undefined,
                overflow: "hidden",
                flexShrink: 0,
              }}
            >
              <img
                src={appendPdfQuery(sourceUrl, `pdf=page&page=${p.page}&width=900`)}
                alt={isZh ? `${title} - 第 ${p.page} 页` : `${title} - Page ${p.page}`}
                loading={idx < 2 ? "eager" : "lazy"}
                decoding="async"
                draggable={false}
                style={{ width: "100%", height: "auto", display: "block", background: "#ffffff" }}
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className={selected && mode === "iframe" ? "nowheel" : undefined}
      onWheel={handleIframeWheelCapture}
      onPointerLeave={() => {
        if (wheelActive) setWheelActive(false);
        if (wheelTimerRef.current !== null) {
          window.clearTimeout(wheelTimerRef.current);
          wheelTimerRef.current = null;
        }
      }}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        minHeight: 160,
        overflow: "hidden",
        background: "#ffffff",
      }}
    >
      {nearby && mode === "iframe" && blobUrl ? (
        <iframe
          title={title}
          src={`${blobUrl}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
          style={{
            position: "relative",
            left: "-12px",
            width: "calc(100% + 30px)",
            height: "100%",
            minHeight: 160,
            border: "none",
            pointerEvents: selected && wheelActive ? "auto" : "none",
            display: "block",
            background: "#ffffff",
          }}
        />
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            width: "100%",
            height: "100%",
            minHeight: 160,
            padding: 20,
            textAlign: "center",
            color: "#475569",
            background: "#ffffff",
          }}
        >
          <FileText size={24} strokeWidth={1.75} aria-hidden="true" />
          <span
            style={{ fontSize: 13, fontWeight: 600, color: "#0f172a", wordBreak: "break-word" }}
          >
            {title}
          </span>
          <span style={{ fontSize: 11.5, color: "#64748b" }}>
            {nearby && mode === "loading"
              ? isZh
                ? "PDF 预览加载中…"
                : "Loading PDF preview…"
              : isZh
                ? "PDF 文档"
                : "PDF Document"}
          </span>
        </div>
      )}
    </div>
  );
}
