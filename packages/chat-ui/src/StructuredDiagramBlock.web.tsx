import { Dialog, DialogClose, DialogContent, DialogTitle } from "@designpod/ui-web";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RenderedDiagramBundle } from "./diagram";
import { renderStreamingStructuredDiagram, renderStructuredDiagram } from "./diagram";
import { buildSvgImageDataUrl, svgToPngBlob } from "./svg-preview";

export interface StructuredDiagramWhiteboardPayload {
  readonly kind: "whiteboard";
  readonly title: string;
  readonly whiteboardJson: string;
  readonly svg: string;
  readonly source: string;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function DiagramLightbox({
  open,
  onOpenChange,
  title,
  subtitle,
  dataUrl,
  isZh,
  onSendToWhiteboard,
  onDownloadSvg,
  onDownloadPng,
  exportingPng,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string | undefined;
  dataUrl: string;
  isZh: boolean;
  onSendToWhiteboard?: (() => void) | undefined;
  onDownloadSvg: () => void;
  onDownloadPng: () => void;
  exportingPng: boolean;
}) {
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);

  const resetView = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (open) resetView();
  }, [open, resetView]);

  const zoomBy = useCallback((delta: number) => {
    setScale((prev) => {
      const next = Math.round(Math.min(3.5, Math.max(0.4, prev + delta)) * 100) / 100;
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  useEffect(() => {
    if (!open || !stageEl) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const multiplier = Math.exp(-event.deltaY * 0.002);
      setScale((prev) => {
        const next = Math.round(Math.min(3.5, Math.max(0.4, prev * multiplier)) * 100) / 100;
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };
    stageEl.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      stageEl.removeEventListener("wheel", onWheel);
    };
  }, [open, stageEl]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoomBy(0.25);
      } else if (event.key === "-") {
        event.preventDefault();
        zoomBy(-0.25);
      } else if (event.key === "0") {
        event.preventDefault();
        resetView();
      }
    },
    [resetView, zoomBy],
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || scale <= 1) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
      dragOriginRef.current = {
        x: event.clientX,
        y: event.clientY,
        panX: pan.x,
        panY: pan.y,
      };
    },
    [pan.x, pan.y, scale],
  );

  const handlePointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    setPan({
      x: origin.panX + (event.clientX - origin.x),
      y: origin.panY + (event.clientY - origin.y),
    });
  }, []);

  const handlePointerUp = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (dragOriginRef.current) {
      dragOriginRef.current = null;
      setDragging(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  }, []);

  const handleDoubleClick = useCallback(() => {
    if (scale > 1.05) {
      resetView();
    } else {
      setScale(1.8);
      setPan({ x: 0, y: 0 });
    }
  }, [resetView, scale]);

  const zoomPctLabel = `${Math.round(scale * 100)}%`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="chat-diagram-lightbox"
        aria-label={title}
        showCloseButton={false}
        overlayClassName="bg-black/80 backdrop-blur-md"
        onKeyDown={handleKeyDown}
        onClick={(event) => {
          if (!(event.target as Element).closest("button, a, [data-lightbox-keep]")) {
            onOpenChange(false);
          }
        }}
        className="flex h-[min(92vh,58rem)] w-[min(95vw,76rem)] max-w-none flex-col gap-3 border-0 bg-transparent p-0 text-white shadow-none ring-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>

        <div data-lightbox-keep="" className="rk-chat-diagram-lb-topbar">
          <div className="rk-chat-diagram-lb-title-wrap">
            <span className="rk-chat-diagram-lb-title">{title}</span>
            {subtitle ? <span className="rk-chat-diagram-lb-subtitle">{subtitle}</span> : null}
          </div>

          <div className="rk-chat-diagram-lb-actions">
            {onSendToWhiteboard ? (
              <button
                type="button"
                className="rk-chat-diagram-lb-pill rk-chat-diagram-lb-pill-primary"
                onClick={() => {
                  onOpenChange(false);
                  onSendToWhiteboard();
                }}
              >
                {isZh ? "送进白板编辑" : "Edit on Whiteboard"}
              </button>
            ) : null}
            <button type="button" className="rk-chat-diagram-lb-pill" onClick={onDownloadSvg}>
              {isZh ? "下载 SVG" : "SVG"}
            </button>
            <button
              type="button"
              className="rk-chat-diagram-lb-pill"
              disabled={exportingPng}
              onClick={onDownloadPng}
            >
              {isZh ? "导出 PNG" : "PNG"}
            </button>
            <DialogClose
              aria-label={isZh ? "关闭预览" : "Close preview"}
              onClick={() => onOpenChange(false)}
              className="rk-chat-diagram-lb-close"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </DialogClose>
          </div>
        </div>

        <div
          ref={setStageEl}
          role="application"
          aria-label={title}
          data-lightbox-keep=""
          data-zoomed={scale > 1 ? "true" : "false"}
          data-dragging={dragging ? "true" : "false"}
          className="rk-chat-diagram-lb-stage"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleDoubleClick}
        >
          <div
            className="rk-chat-diagram-lb-paper"
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
            }}
          >
            <img src={dataUrl} alt={title} draggable={false} className="rk-chat-diagram-lb-img" />
          </div>
        </div>

        <div data-lightbox-keep="" className="rk-chat-diagram-lb-footer">
          <div className="rk-chat-diagram-lb-zoom-bar">
            <button
              type="button"
              className="rk-chat-diagram-lb-zoom-btn"
              aria-label={isZh ? "缩小" : "Zoom out"}
              onClick={() => zoomBy(-0.25)}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M5 12h14" />
              </svg>
            </button>
            <button
              type="button"
              className="rk-chat-diagram-lb-zoom-readout"
              title={isZh ? "点击重置缩放" : "Reset zoom"}
              onClick={resetView}
            >
              {zoomPctLabel}
            </button>
            <button
              type="button"
              className="rk-chat-diagram-lb-zoom-btn"
              aria-label={isZh ? "放大" : "Zoom in"}
              onClick={() => zoomBy(0.25)}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
            </button>
            <span className="rk-chat-diagram-lb-zoom-sep" aria-hidden="true" />
            <button type="button" className="rk-chat-diagram-lb-zoom-fit" onClick={resetView}>
              {isZh ? "自适应" : "Fit"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Self-contained streaming structured diagram block (` ```diagram `).
 * Handles progressive streaming rendering, hover action bar, code view, PNG/SVG export,
 * lightbox zoom/pan, and one-click whiteboard export.
 */
export function StructuredDiagramBlock({
  source,
  streaming = false,
  isZh,
  fallback,
  onSendToWhiteboard,
  renderSendButton,
  renderCopyButton,
}: {
  source: string;
  streaming?: boolean;
  isZh: boolean;
  fallback: ReactNode;
  onSendToWhiteboard?:
    | ((payload: StructuredDiagramWhiteboardPayload) => void | Promise<void>)
    | undefined;
  renderSendButton: (
    getPayload: () => StructuredDiagramWhiteboardPayload,
    label: string,
  ) => ReactNode;
  renderCopyButton: (read: () => string) => ReactNode;
}) {
  const [mode, setMode] = useState<"preview" | "code">("preview");
  const [zoomed, setZoomed] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const readSource = useCallback(() => source, [source]);
  const lastValidRef = useRef<{ bundle: RenderedDiagramBundle; dataUrl: string } | null>(null);
  const prevSourceRef = useRef(source);
  if (
    prevSourceRef.current &&
    source !== prevSourceRef.current &&
    !source.startsWith(prevSourceRef.current)
  ) {
    lastValidRef.current = null;
  }
  prevSourceRef.current = source;

  const computed = useMemo(() => {
    const parsed = streaming
      ? renderStreamingStructuredDiagram(source)
      : renderStructuredDiagram(source);
    if (!parsed) return null;
    const url = buildSvgImageDataUrl(parsed.svg);
    if (!url) return null;
    return { bundle: parsed, dataUrl: url };
  }, [source, streaming]);

  if (computed) {
    lastValidRef.current = computed;
  } else if (!streaming) {
    lastValidRef.current = null;
  }
  const resolved = computed ?? (streaming ? lastValidRef.current : null);

  if (!resolved) {
    if (streaming) {
      return (
        <div
          className="rk-chat-markdown-diagram-stream-placeholder"
          data-testid="chat-structured-diagram-streaming"
        >
          <span className="rk-chat-markdown-diagram-stream-dot" aria-hidden="true" />
          <span>{isZh ? "正在实时绘制结构图…" : "Drawing diagram…"}</span>
        </div>
      );
    }
    return fallback;
  }

  const { bundle, dataUrl } = resolved;

  const diagramTitle =
    bundle.title ??
    (bundle.spec.type === "tree"
      ? isZh
        ? "结构导图"
        : "Mind Map"
      : bundle.spec.type === "architecture"
        ? isZh
          ? "系统架构图"
          : "Architecture Diagram"
        : isZh
          ? "逻辑流程图"
          : "Flow Diagram");

  const getWhiteboardPayload = (): StructuredDiagramWhiteboardPayload => ({
    kind: "whiteboard",
    title: diagramTitle,
    whiteboardJson: bundle.buildWhiteboardJson(),
    svg: bundle.svg,
    source,
  });

  const downloadSvg = () => {
    triggerBlobDownload(
      new Blob([bundle.svg], { type: "image/svg+xml;charset=utf-8" }),
      `${bundle.spec.type}-diagram.svg`,
    );
  };

  const downloadPng = async () => {
    if (exportingPng) return;
    setExportingPng(true);
    try {
      const png = await svgToPngBlob(bundle.svg, 2, "white");
      if (png) triggerBlobDownload(png, `${bundle.spec.type}-diagram.png`);
    } finally {
      setExportingPng(false);
    }
  };

  const nodeCount = bundle.layout.nodes.length;
  const edgeCount = bundle.layout.edges.length;

  return (
    <div
      className="rk-chat-markdown-diagram-wrap"
      data-testid="chat-structured-diagram-preview"
      data-diagram-type={bundle.spec.type}
      data-streaming={streaming ? "true" : "false"}
    >
      {mode === "preview" ? (
        <div className="rk-chat-markdown-diagram-stage">
          {streaming ? (
            <div
              className="rk-chat-markdown-diagram-stream-badge"
              data-testid="chat-structured-diagram-streaming-badge"
            >
              <span className="rk-chat-markdown-diagram-stream-dot" aria-hidden="true" />
              <span>{isZh ? "绘制中" : "Drawing"}</span>
              <span>{isZh ? `${nodeCount} 节点` : `${nodeCount} nodes`}</span>
              {edgeCount > 0 ? (
                <span>{isZh ? `${edgeCount} 连线` : `${edgeCount} edges`}</span>
              ) : null}
            </div>
          ) : (
            <div className="rk-chat-markdown-diagram-hover-bar">
              {renderSendButton(getWhiteboardPayload, isZh ? "白板编辑" : "Edit on Whiteboard")}
              <button
                type="button"
                className="rk-chat-markdown-svg-action"
                disabled={exportingPng}
                onClick={() => void downloadPng()}
              >
                {isZh ? "导出 PNG" : "PNG"}
              </button>
              <button
                type="button"
                className="rk-chat-markdown-svg-action"
                onClick={() => setMode("code")}
              >
                {isZh ? "源码" : "Code"}
              </button>
              {renderCopyButton(readSource)}
            </div>
          )}
          <button
            type="button"
            className="rk-chat-markdown-diagram-zoom-btn"
            aria-label={isZh ? `放大查看${diagramTitle}` : `Zoom ${diagramTitle}`}
            onClick={() => setZoomed(true)}
          >
            <img src={dataUrl} alt={diagramTitle} className="rk-chat-markdown-diagram-img" />
          </button>
          <DiagramLightbox
            open={zoomed}
            onOpenChange={setZoomed}
            title={diagramTitle}
            subtitle={`${bundle.layout.width} × ${bundle.layout.height}`}
            dataUrl={dataUrl}
            isZh={isZh}
            onSendToWhiteboard={
              !streaming && onSendToWhiteboard
                ? () => {
                    void onSendToWhiteboard(getWhiteboardPayload());
                  }
                : undefined
            }
            onDownloadSvg={downloadSvg}
            onDownloadPng={() => void downloadPng()}
            exportingPng={exportingPng}
          />
        </div>
      ) : (
        <div className="rk-chat-markdown-html-preview rk-chat-markdown-svg-preview">
          <div className="rk-chat-markdown-html-toolbar">
            <button
              type="button"
              className="rk-chat-markdown-svg-action"
              onClick={() => setMode("preview")}
            >
              {isZh ? "返回图示" : "Back to Diagram"}
            </button>
            <div className="rk-chat-markdown-svg-actions">
              <button type="button" className="rk-chat-markdown-svg-action" onClick={downloadSvg}>
                {isZh ? "下载 SVG" : "SVG"}
              </button>
              {renderCopyButton(readSource)}
            </div>
          </div>
          <div className="rk-chat-markdown-html-code">{fallback}</div>
        </div>
      )}
    </div>
  );
}
