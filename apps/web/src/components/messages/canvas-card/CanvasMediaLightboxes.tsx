import {
  formatReasoningStatsBadge,
  parseReasoningFileEnvelope,
  renderWhiteboardEnvelopeFallbackDataUrl,
} from "@designpod/canvas-host/html-thumbnail";
import { Spinner } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight as ArrowUpRightIcon, Download as DownloadIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useRef, useState } from "react";
import { encodeLoomAgentFileUrl } from "../../../lib/loom/loom-api-client";
import { useEventListener } from "../../../lib/use-event-listener";
import { MediaLightbox as SharedMediaLightbox } from "../../MediaLightbox";
import { resolveCanvasCardDownloadFilename } from "./resolve-canvas-card-preview";

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = (el.tagName ?? "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

const LIGHTBOX_HIDE_SCROLLBAR_STYLE_ID = "dp-lightbox-chrome-style";

function fitWebpageHorizontal(win: Window | null): void {
  if (!win) return;
  try {
    const doc = win.document;
    const root = doc?.documentElement;
    const body = doc?.body;
    if (!root || !body) return;
    body.style.zoom = "";
    const viewportW = win.innerWidth;
    if (viewportW <= 0) return;
    const contentW = Math.max(root.scrollWidth, body.scrollWidth);
    if (contentW > viewportW + 2) {
      body.style.zoom = String(viewportW / contentW);
    }
  } catch {
    // Ignore cross-origin or detached iframe errors
  }
}

function injectLightboxScrollbarStyles(win: Window, mode: "webpage" | "slide"): void {
  try {
    const doc = win.document;
    if (!doc?.head) return;
    let styleEl = doc.getElementById(LIGHTBOX_HIDE_SCROLLBAR_STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = doc.createElement("style");
      styleEl.id = LIGHTBOX_HIDE_SCROLLBAR_STYLE_ID;
      doc.head.appendChild(styleEl);
    }
    styleEl.textContent =
      mode === "slide"
        ? `html,body{overflow:hidden!important;scrollbar-width:none!important;-ms-overflow-style:none!important;}html::-webkit-scrollbar,body::-webkit-scrollbar,*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}`
        : `html,body{overflow-x:hidden!important;overflow-y:auto!important;scrollbar-width:none!important;-ms-overflow-style:none!important;}*{scrollbar-width:none!important;-ms-overflow-style:none!important;}html::-webkit-scrollbar,body::-webkit-scrollbar,*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}`;
  } catch {
    // Ignore cross-origin iframe errors
  }
}

/**
 * Forwards Escape (close lightbox) and optional ArrowLeft/ArrowRight (slide pagination)
 * from a same-origin preview iframe back to the parent lightbox, and enforces scrollbar-free
 * horizontal-fit presentation inside the lightbox.
 */
export function useIframeKeyForwarder({
  onEscape,
  onPrev,
  onNext,
  chromeMode = "webpage",
}: {
  onEscape: () => void;
  onPrev?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  chromeMode?: "webpage" | "slide" | undefined;
}) {
  const [iframeWindow, setIframeWindow] = useState<Window | null>(null);

  useEventListener(iframeWindow, "keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onEscape();
      return;
    }
    if (isEditableKeyboardTarget(event.target)) return;
    if (event.key === "ArrowLeft" && onPrev) {
      event.preventDefault();
      onPrev();
    } else if (event.key === "ArrowRight" && onNext) {
      event.preventDefault();
      onNext();
    }
  });

  useEventListener(chromeMode === "webpage" ? iframeWindow : null, "resize", () => {
    fitWebpageHorizontal(iframeWindow);
  });

  return useCallback(
    (event: React.SyntheticEvent<HTMLIFrameElement>) => {
      try {
        const win = event.currentTarget.contentWindow;
        // Touching document verifies same-origin access before subscribing.
        if (win?.document) {
          setIframeWindow(win);
          injectLightboxScrollbarStyles(win, chromeMode);
          if (chromeMode === "webpage") {
            fitWebpageHorizontal(win);
            win.requestAnimationFrame(() => fitWebpageHorizontal(win));
          }
        }
      } catch {
        setIframeWindow(null);
      }
    },
    [chromeMode],
  );
}

export function triggerBlobDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function CanvasActionPill({ onOpenCanvas }: { onOpenCanvas: () => void }) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      onClick={onOpenCanvas}
      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-white/15 bg-white/12 px-3 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-white/22"
    >
      <span>{t`View on canvas`}</span>
      <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
    </button>
  );
}

export function BlobDownloadPill({ label, onDownload }: { label: string; onDownload: () => void }) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onDownload}
      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-white/12 px-3 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-white/22"
    >
      <DownloadIcon className="size-3.5" aria-hidden="true" />
      <span>{t`Download`}</span>
    </button>
  );
}

export function MediaAssetLightbox({
  kind,
  mediaUrl,
  accessibleTitle,
  displayTitle,
  aspectRatio,
  onOpenCanvas,
  onClose,
}: {
  kind: "image" | "video";
  mediaUrl: string;
  accessibleTitle: string;
  displayTitle: ReactNode;
  aspectRatio?: string | undefined;
  onOpenCanvas?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const downloadFilename = resolveCanvasCardDownloadFilename(accessibleTitle, {
    kind,
    mediaUrl,
  });

  return (
    <SharedMediaLightbox
      open
      onClose={onClose}
      title={accessibleTitle}
      displayTitle={displayTitle}
      subtitle={aspectRatio}
      downloadHref={mediaUrl}
      downloadFilename={downloadFilename}
      downloadLabel={kind === "video" ? t`Download video` : t`Download image`}
      closeLabel={kind === "video" ? t`Close video preview` : t`Close image preview`}
      topActions={onOpenCanvas ? <CanvasActionPill onOpenCanvas={onOpenCanvas} /> : null}
    >
      {kind === "video" ? (
        // biome-ignore lint/a11y/useMediaCaption: AI-generated video previews do not have subtitle tracks
        <video
          src={mediaUrl}
          controls
          autoPlay
          playsInline
          className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
        />
      ) : (
        <img
          src={mediaUrl}
          alt={accessibleTitle}
          className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
        />
      )}
    </SharedMediaLightbox>
  );
}

const WHITEBOARD_MIN_ZOOM = 0.4;
const WHITEBOARD_MAX_ZOOM = 4;

function clampWhiteboardZoom(next: number): number {
  return Math.round(Math.min(WHITEBOARD_MAX_ZOOM, Math.max(WHITEBOARD_MIN_ZOOM, next)) * 100) / 100;
}

export function WhiteboardLightbox({
  mediaUrl,
  accessibleTitle,
  displayTitle,
  subtitle,
  onOpenCanvas,
  onClose,
}: {
  mediaUrl: string;
  accessibleTitle: string;
  displayTitle: ReactNode;
  subtitle?: string | undefined;
  onOpenCanvas?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const downloadFilename = resolveCanvasCardDownloadFilename(accessibleTitle, {
    kind: "image",
    mediaUrl,
  });
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const resetView = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const zoomBy = useCallback((delta: number) => {
    setScale((prev) => {
      const next = clampWhiteboardZoom(prev + delta);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  useEventListener(
    stageEl,
    "wheel",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      const delta = event.deltaY < 0 ? 0.16 : -0.16;
      zoomBy(delta);
    },
    { passive: false },
  );

  const keyTarget: Window | null = typeof window !== "undefined" ? window : null;
  useEventListener(keyTarget, "keydown", (event) => {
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
  });

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || scale <= 1) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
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

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    setPan({
      x: origin.panX + (event.clientX - origin.x),
      y: origin.panY + (event.clientY - origin.y),
    });
  }, []);

  const handlePointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    dragOriginRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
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

  const pct = Math.round(scale * 100);
  const stageCursor = dragging ? "cursor-grabbing" : scale > 1 ? "cursor-grab" : "cursor-zoom-in";

  return (
    <SharedMediaLightbox
      open
      wide
      onClose={onClose}
      title={accessibleTitle}
      displayTitle={displayTitle}
      subtitle={subtitle}
      downloadHref={mediaUrl}
      downloadFilename={downloadFilename}
      downloadLabel={t`Download image`}
      closeLabel={t`Close image preview`}
      topActions={onOpenCanvas ? <CanvasActionPill onOpenCanvas={onOpenCanvas} /> : null}
      footer={
        <div className="flex justify-center">
          <div className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/65 px-1.5 py-1 backdrop-blur-md">
            <button
              type="button"
              aria-label={t`Zoom out`}
              onClick={() => zoomBy(-0.25)}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-body-sm font-medium text-white/90 transition-colors hover:bg-white/15 hover:text-white"
            >
              −
            </button>
            <button
              type="button"
              data-testid="loom-whiteboard-lightbox-zoom-readout"
              aria-label={t`Fit to view`}
              onClick={resetView}
              className="inline-flex h-7 min-w-12 cursor-pointer items-center justify-center rounded-full px-1.5 font-mono text-caption font-medium text-white/90 tabular-nums transition-colors hover:bg-white/15 hover:text-white"
            >
              {pct}%
            </button>
            <button
              type="button"
              aria-label={t`Zoom in`}
              onClick={() => zoomBy(0.25)}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-body-sm font-medium text-white/90 transition-colors hover:bg-white/15 hover:text-white"
            >
              +
            </button>
            <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-white/15" />
            <button
              type="button"
              onClick={resetView}
              className="inline-flex h-7 cursor-pointer items-center justify-center rounded-full px-2.5 text-caption font-medium text-white/90 transition-colors hover:bg-white/15 hover:text-white"
            >
              {t`Fit to view`}
            </button>
          </div>
        </div>
      }
    >
      <div
        ref={setStageEl}
        role="application"
        aria-label={accessibleTitle}
        data-testid="loom-whiteboard-lightbox-stage"
        data-lightbox-keep=""
        data-zoomed={scale > 1 ? "true" : "false"}
        data-dragging={dragging ? "true" : "false"}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        className={`relative flex size-full items-center justify-center overflow-hidden rounded-2xl bg-white shadow-2xl select-none touch-none ${stageCursor}`}
      >
        <div
          className={`flex max-h-full max-w-full items-center justify-center p-6 ${
            dragging ? "" : "transition-transform duration-75 ease-out"
          }`}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
            transformOrigin: "center center",
            willChange: "transform",
          }}
        >
          <img
            src={mediaUrl}
            alt={accessibleTitle}
            draggable={false}
            className="pointer-events-none block max-h-[min(74vh,46rem)] max-w-[min(90vw,72rem)] object-contain"
          />
        </div>
      </div>
    </SharedMediaLightbox>
  );
}

/**
 * Resolves a canvas whiteboard `.reasoning.json` file into PNG/SVG preview media and renders
 * the zoomable `WhiteboardLightbox` (used when opening whiteboard deliverables from workflow chips).
 */
export function SketchRefLightbox({
  agentId,
  sourceUrl,
  directThumbnailUrl,
  cacheVersion,
  accessibleTitle,
  kindLabel,
  onOpenCanvas,
  onClose,
}: {
  agentId: string;
  sourceUrl?: string | undefined;
  directThumbnailUrl?: string | undefined;
  cacheVersion?: string | undefined;
  accessibleTitle: string;
  kindLabel: string;
  onOpenCanvas?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const [pngFailed, setPngFailed] = useState(false);

  const sketchQuery = useQuery({
    queryKey: ["loom-sketch-ref-lightbox", agentId, sourceUrl ?? "", cacheVersion ?? "0"],
    enabled: Boolean(sourceUrl),
    staleTime: 10_000,
    queryFn: async () => {
      if (!sourceUrl) return null;
      const res = await fetch(sourceUrl);
      if (!res.ok) return null;
      const raw = await res.text();
      const envelope = parseReasoningFileEnvelope(raw, "board.reasoning.json", i18n.locale);
      if (!envelope) return null;
      const revToken = encodeURIComponent(envelope.updatedAt || cacheVersion || "0");
      const pngUrl = envelope.previewPngPath
        ? `${encodeLoomAgentFileUrl(agentId, envelope.previewPngPath)}?rev=${revToken}`
        : undefined;
      const svgDataUrl = renderWhiteboardEnvelopeFallbackDataUrl(envelope, false);
      const statsBadge = formatReasoningStatsBadge(envelope.stats, i18n.locale);
      return { pngUrl, svgDataUrl, statsBadge };
    },
  });

  const resolvedPngUrl = sketchQuery.isSuccess
    ? sketchQuery.data?.pngUrl
    : (directThumbnailUrl ?? sketchQuery.data?.pngUrl);
  const displaySrc = (!pngFailed ? resolvedPngUrl : undefined) ?? sketchQuery.data?.svgDataUrl;

  if (displaySrc) {
    return (
      <WhiteboardLightbox
        mediaUrl={displaySrc}
        accessibleTitle={accessibleTitle}
        displayTitle={accessibleTitle}
        subtitle={sketchQuery.data?.statsBadge || kindLabel}
        onOpenCanvas={onOpenCanvas}
        onClose={() => {
          setPngFailed(false);
          onClose();
        }}
      />
    );
  }

  return (
    <SharedMediaLightbox
      open
      wide
      onClose={onClose}
      title={accessibleTitle}
      subtitle={kindLabel}
      closeLabel={t`Close preview`}
      topActions={onOpenCanvas ? <CanvasActionPill onOpenCanvas={onOpenCanvas} /> : null}
    >
      <div
        data-lightbox-keep=""
        className="grid size-full max-w-lg place-items-center rounded-2xl border border-border/60 bg-dialog p-8 text-body-sm text-muted-foreground shadow-2xl"
      >
        {sketchQuery.isLoading ? (
          <Spinner aria-label={t`Loading preview…`} />
        ) : (
          <span>{t`Open on canvas to view this whiteboard.`}</span>
        )}
      </div>
    </SharedMediaLightbox>
  );
}
