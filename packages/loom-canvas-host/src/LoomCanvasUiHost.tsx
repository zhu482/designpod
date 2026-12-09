import type {
  CanvasDialogRenderProps,
  CanvasHoverCardRenderProps,
  CanvasMenuRenderProps,
  CanvasPopoverRenderProps,
  CanvasTabsRenderProps,
  CanvasUiHost,
} from "@loom/canvas-workbench";
import { useAnchoredFloatingPosition } from "@loom/components";
import { Check, FilePenLine } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import {
  getCachedStaticHtmlThumbnail,
  hasDesktopThumbnailBridge,
  prewarmWorkspaceHtmlThumbnail,
  requestStaticHtmlThumbnail,
  setCachedStaticHtmlThumbnail,
} from "./html-thumbnail";
import { buildLoomFileUrl } from "./ipc-transport";
import { LoomInlineTextEditor } from "./LoomInlineTextEditor";
import { renderLoomAssetPicker } from "./LoomUnifiedResourcePicker";
import { isZhLocale, pickLocaleText } from "./locale-utils";
import { OPENBOT_COLOR_SCHEME_ATTRIBUTE, readOpenbotColorScheme } from "./openbot-color-scheme";
import { getDefaultNewPresentationHtml, LOOM_PRESENTATION_SAVED_EVENT } from "./presentation";
import type { LoomArtifactResource, LoomCanvasBackend, LoomPersonalAssetKind } from "./types";
import { formatTemplateCategoryLabel } from "./unified-resource-picker-helpers";
import { dispatchWebPageSaved, getDefaultNewWebpageHtml, LOOM_WEB_SAVED_EVENT } from "./webpage";
import type { LoomReasoningSavedDetail, LoomReasoningStats } from "./whiteboard";
import {
  formatReasoningStatsBadge,
  LOOM_REASONING_SAVED_EVENT,
  parseReasoningFileEnvelope,
  REASONING_PREVIEW_VERSION,
  reasoningDisplayName,
  renderWhiteboardEnvelopeFallbackDataUrl,
} from "./whiteboard";

const WEB_VIEWPORT = { designWidth: 1440, designHeight: 900 };
const DECK_VIEWPORT = { designWidth: 1280, designHeight: 720 };

function defaultWebViewportHeight(viewportWidth: number): number {
  if (viewportWidth <= 420) return 844;
  if (viewportWidth <= 900) return 1024;
  return WEB_VIEWPORT.designHeight;
}

function computePreviewFit(
  canvas: { width: number; height: number } | null,
  design: { designWidth: number; designHeight: number },
) {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return null;
  const scale = Math.min(canvas.width / design.designWidth, canvas.height / design.designHeight);
  return {
    left: Math.max(0, (canvas.width - design.designWidth * scale) / 2),
    top: Math.max(0, (canvas.height - design.designHeight * scale) / 2),
    scale,
  };
}

function handlePortalOverlayWheel(event: React.WheelEvent<HTMLDivElement>) {
  event.stopPropagation();
}

function useToggleOnAnchorClick(
  anchorRef: React.RefObject<HTMLSpanElement | null>,
  open: boolean,
  onOpenChange: (next: boolean) => void,
) {
  const openRef = React.useRef(open);
  openRef.current = open;
  const onOpenChangeRef = React.useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  React.useEffect(() => {
    const node = anchorRef.current;
    if (!node) return;
    const handleClick = (event: MouseEvent) => {
      event.stopPropagation();
      onOpenChangeRef.current(!openRef.current);
    };
    node.addEventListener("click", handleClick);
    return () => node.removeEventListener("click", handleClick);
  }, [anchorRef]);
}

function LoomPopover({
  open,
  onOpenChange,
  trigger,
  children,
  contentClassName,
  ariaLabel,
  wrapDomainMenu = true,
  role = "listbox",
  side = "top",
  align = "start",
  sideOffset = 10,
  portalContainer,
}: CanvasPopoverRenderProps) {
  const anchorRef = React.useRef<HTMLSpanElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  useToggleOnAnchorClick(anchorRef, open, onOpenChange);

  useAnchoredFloatingPosition({
    open,
    anchorRef,
    floatingRef: contentRef,
    side,
    align,
    sideOffset,
    margin: 12,
  });

  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (anchorRef.current?.contains(target) || contentRef.current?.contains(target)) return;
      // Keep parent popover open while user interacts with child menus or modal dialogs (e.g. resource picker / history menu).
      if (
        target instanceof Element &&
        target.closest('[data-loom-portal-layer="dialog"], [data-loom-portal-layer="menu"]')
      ) {
        return;
      }
      onOpenChange(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange]);

  // Always portal fixed-position popovers to document.body so CSS transforms on the
  // React Flow viewport never rescale them, while useAnchoredFloatingPosition locks
  // their coordinates to the anchor in real time on every pan/zoom/drag frame.
  const portalTarget = typeof document !== "undefined" ? document.body : null;
  const _ignoredPortalContainer = portalContainer;
  void _ignoredPortalContainer;

  const surfaceStyle: React.CSSProperties = wrapDomainMenu
    ? {
        position: "fixed",
        zIndex: 9990,
        width: "auto",
        height: "auto",
        overflow: "visible",
        background: "transparent",
      }
    : {
        position: "fixed",
        zIndex: 9990,
        height: "auto",
        maxWidth: "calc(100vw - 24px)",
        maxHeight: "min(82vh, calc(100vh - 24px))",
        overflowX: "hidden",
        overflowY: "auto",
        scrollbarWidth: "none",
        overscrollBehavior: "contain",
        borderRadius: 14,
        background: "var(--openbot-bg-sheet, var(--bg-panel, #ffffff))",
        border: "1px solid var(--openbot-border-strong, var(--border-default, #e5e5e5))",
        boxShadow: "0 14px 38px rgba(0, 0, 0, 0.14), 0 2px 8px rgba(0, 0, 0, 0.06)",
      };

  const body = wrapDomainMenu ? (
    <div className={`minimax-image-menu ${contentClassName}`}>{children}</div>
  ) : (
    children
  );
  const content =
    open && portalTarget
      ? createPortal(
          <div
            ref={contentRef}
            data-loom-portal-layer="popover"
            className={`canvas-workbench canvas-workbench-portal ${contentClassName ?? ""}`}
            role={role === "dialog" ? "dialog" : "listbox"}
            aria-label={ariaLabel}
            onWheel={handlePortalOverlayWheel}
            style={surfaceStyle}
          >
            {body}
          </div>,
          portalTarget,
        )
      : null;

  return (
    <span ref={anchorRef} className="loom-popover-anchor">
      {trigger}
      {content}
    </span>
  );
}

function LoomHoverCard({
  trigger,
  children,
  contentClassName,
  ariaLabel,
  side = "top",
  align = "start",
}: CanvasHoverCardRenderProps) {
  const [open, setOpen] = React.useState(false);
  const anchorRef = React.useRef<HTMLSpanElement>(null);
  const cardRef = React.useRef<HTMLDivElement>(null);
  const portalTarget = typeof document !== "undefined" ? document.body : null;

  useAnchoredFloatingPosition({
    open,
    anchorRef,
    floatingRef: cardRef,
    side,
    align,
    sideOffset: 8,
    margin: 12,
  });

  React.useEffect(() => {
    const node = anchorRef.current;
    if (!node) return;
    const enter = () => setOpen(true);
    const leave = () => setOpen(false);
    node.addEventListener("mouseenter", enter);
    node.addEventListener("mouseleave", leave);
    return () => {
      node.removeEventListener("mouseenter", enter);
      node.removeEventListener("mouseleave", leave);
    };
  }, []);

  return (
    <span ref={anchorRef} className="loom-hover-anchor">
      {trigger}
      {open && portalTarget
        ? createPortal(
            <div
              ref={cardRef}
              className={`canvas-workbench ${contentClassName ?? ""}`}
              role="tooltip"
              aria-label={ariaLabel}
              style={{
                position: "fixed",
                zIndex: 9999,
                width: "auto",
                height: "auto",
                padding: 8,
                borderRadius: 12,
                color: "var(--text-primary)",
                background: "var(--openbot-bg-sheet, var(--bg-surface, #fff))",
                border: "1px solid var(--openbot-border-strong, var(--border-default, #e5e5e5))",
                boxShadow: "var(--shadow-lg)",
              }}
            >
              {children}
            </div>,
            portalTarget,
          )
        : null}
    </span>
  );
}

function LoomMenu({
  open,
  onOpenChange,
  trigger,
  items,
  contentClassName,
  ariaLabel,
  label,
  selectedValue,
  onSelectedValueChange,
  side = "top",
  align = "start",
}: CanvasMenuRenderProps) {
  const anchorRef = React.useRef<HTMLSpanElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  useToggleOnAnchorClick(anchorRef, open, onOpenChange);

  useAnchoredFloatingPosition({
    open,
    anchorRef,
    floatingRef: menuRef,
    side,
    align,
    sideOffset: 10,
    margin: 12,
    horizontalNudge: align === "start" ? -4 : 0,
  });

  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (anchorRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      onOpenChange(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange]);

  const portalTarget = typeof document !== "undefined" ? document.body : null;
  return (
    <span ref={anchorRef} className="loom-menu-anchor">
      {trigger}
      {open && portalTarget
        ? createPortal(
            <div
              ref={menuRef}
              data-loom-portal-layer="menu"
              className={`canvas-workbench loom-canvas-menu ${contentClassName ?? ""}`}
              role="menu"
              aria-label={ariaLabel}
              onWheel={handlePortalOverlayWheel}
              style={{
                position: "fixed",
                zIndex: 9995,
                overscrollBehavior: "contain",
              }}
            >
              {label ? <div className="loom-canvas-menu-label">{label}</div> : null}
              {items.map((item) => {
                if (item.kind === "separator") {
                  return <div key={item.id} className="loom-canvas-menu-separator" />;
                }
                const selected = selectedValue !== undefined && item.value === selectedValue;
                const itemClassName = `loom-canvas-menu-item${selected ? " is-selected" : ""}${item.className ? ` ${item.className}` : ""}`;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    className={itemClassName}
                    onClick={() => {
                      if (item.value !== undefined && onSelectedValueChange) {
                        onSelectedValueChange(item.value);
                      } else {
                        item.onSelect?.();
                      }
                      onOpenChange(false);
                    }}
                  >
                    {item.content}
                    {selected ? (
                      <Check
                        className="loom-canvas-menu-check"
                        size={14}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>,
            portalTarget,
          )
        : null}
    </span>
  );
}

export function LoomDialog({
  open,
  onOpenChange,
  children,
  className,
  ariaLabelledBy,
  ariaLabel,
  backdrop = "dimmed",
}: CanvasDialogRenderProps) {
  React.useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onOpenChange]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div
      data-loom-portal-layer="dialog"
      className="canvas-workbench canvas-workbench-portal"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10010,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={() => onOpenChange(false)}
        style={{
          position: "absolute",
          inset: 0,
          border: 0,
          background: backdrop === "transparent" ? "transparent" : "rgba(0, 0, 0, 0.42)",
          cursor: "default",
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-label={ariaLabel}
        className={className}
        style={{
          position: "relative",
          zIndex: 1,
          maxWidth: "90vw",
          maxHeight: "88vh",
          overflow: "auto",
          borderRadius: 16,
          background: "var(--bg-surface, #ffffff)",
          color: "var(--text-primary, #171717)",
          boxShadow: "0 16px 48px rgba(0, 0, 0, 0.22)",
        }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function LoomTabs({
  value,
  onValueChange,
  items,
  ariaLabel,
  className,
}: CanvasTabsRenderProps) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={className}
      style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
    >
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={item.disabled}
            onClick={() => onValueChange(item.value)}
            style={{
              padding: "5px 12px",
              borderRadius: 999,
              fontSize: 12.5,
              fontWeight: selected ? 600 : 450,
              background: selected ? "#1c1c1e" : "rgba(0, 0, 0, 0.06)",
              color: selected ? "#ffffff" : "inherit",
              cursor: item.disabled ? "default" : "pointer",
              transition: "background 140ms ease, color 140ms ease",
            }}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function measureLiveWebDocumentHeight(doc: Document | null | undefined, fallback: number): number {
  if (!doc) return fallback;
  const htmlHeight = doc.documentElement?.scrollHeight ?? 0;
  const bodyHeight = doc.body?.scrollHeight ?? 0;
  const raw = Math.max(htmlHeight, bodyHeight, fallback);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.max(480, Math.min(8000, Math.ceil(raw)));
}

function extractAgentRelPathFromFileUrl(baseSrc: string): string | null {
  const match = /\/api\/loom\/files\/agent\/[^/]+\/(.+)$/.exec(baseSrc);
  if (!match?.[1]) return null;
  try {
    return match[1]
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join("/");
  } catch {
    return null;
  }
}

const THUMB_RETRY_DELAYS_MS = [1500, 4000, 10_000] as const;

function LoomArtifactPreview({
  src,
  title,
  presentation,
  detail,
  nearby,
  active = false,
  viewportWidth,
  allowPointerEvents = false,
  onContentHeightChange,
  agentId,
  backend,
  serverId,
  locale,
  onFrameReady,
}: {
  src: string;
  title: string;
  presentation: boolean;
  detail: boolean;
  nearby: boolean;
  active?: boolean;
  viewportWidth?: number;
  allowPointerEvents?: boolean;
  onContentHeightChange?: (naturalHeight: number) => void;
  agentId: string;
  backend: Pick<LoomCanvasBackend, "saveWorkspaceThumbnail">;
  serverId?: string | undefined;
  locale?: string | null | undefined;
  onFrameReady: (frame: HTMLIFrameElement) => void;
}) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const bodyObserverRef = React.useRef<ResizeObserver | null>(null);
  const heightDebounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const baseSrc = src.split("?")[0] ?? src;
  const relPath = React.useMemo(() => extractAgentRelPathFromFileUrl(baseSrc), [baseSrc]);
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(null);
  const [iframeRevision, setIframeRevision] = React.useState(0);
  const [thumbRevision, setThumbRevision] = React.useState(0);
  const [savedMtimeMs, setSavedMtimeMs] = React.useState(0);
  const [retryAttempt, setRetryAttempt] = React.useState(0);
  const effectiveWebWidth = viewportWidth ?? WEB_VIEWPORT.designWidth;
  const defaultWebHeight = defaultWebViewportHeight(effectiveWebWidth);
  const [webHeight, setWebHeight] = React.useState<number>(() => defaultWebHeight);
  const thumbVariant = presentation ? "presentation" : `canvas-${effectiveWebWidth}`;
  const srcQueryKey = src.includes("?") ? src.slice(src.indexOf("?") + 1) : "";
  const thumbIdentityKey = `canvas:v2:${agentId}:${baseSrc}:${thumbVariant}`;
  const thumbCacheKey = `${thumbIdentityKey}:${srcQueryKey}:r${thumbRevision}:m${Math.floor(savedMtimeMs)}`;
  const [requestedThumbSrc, setRequestedThumbSrc] = React.useState<string | null>(
    () => getCachedStaticHtmlThumbnail(thumbCacheKey) ?? null,
  );
  const [displayedThumbSrc, setDisplayedThumbSrc] = React.useState<string | null>(
    () => getCachedStaticHtmlThumbnail(thumbCacheKey) ?? null,
  );
  const displayedThumbSrcRef = React.useRef<string | null>(displayedThumbSrc);
  displayedThumbSrcRef.current = displayedThumbSrc;
  const [thumbLoaded, setThumbLoaded] = React.useState(false);
  const [thumbFailed, setThumbFailed] = React.useState(false);
  const [frameLoaded, setFrameLoaded] = React.useState(false);
  const [hideFrameBehindThumb, setHideFrameBehindThumb] = React.useState(false);
  const [settledActive, setSettledActive] = React.useState(Boolean(active || allowPointerEvents));
  const readyRef = React.useRef(onFrameReady);
  readyRef.current = onFrameReady;
  const heightRef = React.useRef(onContentHeightChange);
  heightRef.current = onContentHeightChange;
  const design = presentation
    ? DECK_VIEWPORT
    : { designWidth: effectiveWebWidth, designHeight: webHeight };

  const clearRetryTimer = React.useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const scheduleThumbRetry = React.useCallback(
    (attempt: number, resetInitialFailed: boolean) => {
      if (attempt >= THUMB_RETRY_DELAYS_MS.length) return;
      clearRetryTimer();
      const delay = THUMB_RETRY_DELAYS_MS[attempt]!;
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        if (resetInitialFailed) {
          setThumbFailed(false);
        }
        setRetryAttempt(attempt + 1);
      }, delay);
    },
    [clearRetryTimer],
  );

  React.useEffect(() => {
    if (!presentation) {
      setWebHeight(defaultWebHeight);
    }
  }, [presentation, defaultWebHeight, baseSrc]);

  React.useEffect(
    () => () => {
      bodyObserverRef.current?.disconnect();
      bodyObserverRef.current = null;
      if (heightDebounceRef.current) clearTimeout(heightDebounceRef.current);
      clearRetryTimer();
    },
    [clearRetryTimer],
  );

  React.useEffect(() => {
    const handleSaved = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const raw = event.detail;
      if (!raw || typeof raw !== "object") return;
      const evAgentId = Object.getOwnPropertyDescriptor(raw, "agentId")?.value;
      const evPath = Object.getOwnPropertyDescriptor(raw, "path")?.value;
      if (typeof evAgentId !== "string" || typeof evPath !== "string") return;
      const expectedBase = buildLoomFileUrl(evAgentId, evPath, serverId);
      if (expectedBase !== baseSrc) return;
      const evMtime = Object.getOwnPropertyDescriptor(raw, "mtimeMs")?.value;
      const evReload = Object.getOwnPropertyDescriptor(raw, "reloadIframe")?.value;
      setThumbRevision((prev) => prev + 1);
      if (typeof evMtime === "number" && Number.isFinite(evMtime) && evMtime > 0) {
        setSavedMtimeMs(evMtime);
      }
      if (evReload !== false) {
        setIframeRevision((prev) => prev + 1);
      }
    };
    window.addEventListener(LOOM_WEB_SAVED_EVENT, handleSaved);
    window.addEventListener(LOOM_PRESENTATION_SAVED_EVENT, handleSaved);
    return () => {
      window.removeEventListener(LOOM_WEB_SAVED_EVENT, handleSaved);
      window.removeEventListener(LOOM_PRESENTATION_SAVED_EVENT, handleSaved);
    };
  }, [serverId, baseSrc]);

  React.useLayoutEffect(() => {
    const target = containerRef.current;
    if (!target) return;
    const measure = (width: number, height: number) => {
      const nextW = Math.round(width);
      const nextH = Math.round(height);
      if (nextW <= 0 || nextH <= 0) return;
      setSize((prev) =>
        prev && Math.abs(prev.width - nextW) <= 1 && Math.abs(prev.height - nextH) <= 1
          ? prev
          : { width: nextW, height: nextH },
      );
    };
    measure(target.clientWidth, target.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries.find((item) => item.target === target);
      if (entry) measure(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  const syncWebHeight = React.useCallback(
    (target: HTMLIFrameElement | null) => {
      if (presentation || !target || !target.isConnected) return;
      try {
        const doc = target.contentDocument;
        if (!doc) return;
        const measured = measureLiveWebDocumentHeight(doc, defaultWebHeight);
        setWebHeight((prev) => (Math.abs(prev - measured) <= 4 ? prev : measured));
        heightRef.current?.(measured);
      } catch {
        /* cross-origin fallback */
      }
    },
    [presentation, defaultWebHeight],
  );

  const scheduleSyncWebHeight = React.useCallback(
    (target: HTMLIFrameElement | null) => {
      if (heightDebounceRef.current) clearTimeout(heightDebounceRef.current);
      heightDebounceRef.current = setTimeout(() => syncWebHeight(target), 120);
    },
    [syncWebHeight],
  );

  const fit = React.useMemo(() => {
    if (!size || size.width <= 0 || size.height <= 0) return null;
    if (presentation) return computePreviewFit(size, design);
    // Webpages fill card width top-aligned so tall pages read naturally without letterboxing.
    const scale = size.width / Math.max(1, design.designWidth);
    return { scale, left: 0, top: 0 };
  }, [size, design, presentation]);
  const resolvedSrc =
    iframeRevision > 0 ? `${src}${src.includes("?") ? "&" : "?"}rev=${iframeRevision}` : src;

  // Reset visible thumbnail only when the file identity or viewport preset changes;
  // content revisions keep the previous screenshot visible while preloading the new one.
  const prevIdentityRef = React.useRef(thumbIdentityKey);
  React.useEffect(() => {
    if (prevIdentityRef.current === thumbIdentityKey) return;
    prevIdentityRef.current = thumbIdentityKey;
    clearRetryTimer();
    const initialCached = getCachedStaticHtmlThumbnail(thumbCacheKey) ?? null;
    setDisplayedThumbSrc(initialCached);
    setRequestedThumbSrc(initialCached);
    setThumbLoaded(false);
    setThumbFailed(false);
    setRetryAttempt(0);
  }, [thumbIdentityKey, thumbCacheKey, clearRetryTimer]);

  React.useEffect(() => {
    clearRetryTimer();
    setRetryAttempt(0);
    setThumbFailed(false);
  }, [thumbCacheKey, clearRetryTimer]);

  // If a card re-enters viewport after retries were exhausted, allow a fresh recovery cycle.
  const prevNearbyRef = React.useRef(nearby);
  React.useEffect(() => {
    const wasNearby = prevNearbyRef.current;
    prevNearbyRef.current = nearby;
    if (!wasNearby && nearby && thumbFailed) {
      clearRetryTimer();
      setThumbFailed(false);
      setRetryAttempt(0);
    }
  }, [nearby, thumbFailed, clearRetryTimer]);

  React.useEffect(() => {
    if (!nearby) return;
    if (!relPath) {
      setRequestedThumbSrc(null);
      return;
    }
    let cancelled = false;
    const renderMode = presentation ? "presentation" : "canvas";
    const retrySuffix = retryAttempt > 0 ? `&try=${retryAttempt}` : "";
    const mtimeSuffix = savedMtimeMs > 0 ? `&m=${Math.floor(savedMtimeMs)}` : "";
    const renderUrl = `/api/loom/agents/${encodeURIComponent(agentId)}/thumbnails/render?path=${encodeURIComponent(relPath)}&mode=${renderMode}&w=${effectiveWebWidth}&v=2&rev=${thumbRevision}${mtimeSuffix}${srcQueryKey ? `&q=${encodeURIComponent(srcQueryKey)}` : ""}${retrySuffix}`;

    if (hasDesktopThumbnailBridge()) {
      const attemptCacheKey = retryAttempt > 0 ? `${thumbCacheKey}:try${retryAttempt}` : thumbCacheKey;
      const cached = getCachedStaticHtmlThumbnail(attemptCacheKey);
      if (typeof cached === "string" && cached) {
        setRequestedThumbSrc(cached);
        return;
      }
      void (async () => {
        try {
          const check = await fetch(`${renderUrl}&cacheOnly=1`, {
            method: "GET",
            credentials: "include",
          });
          if (!cancelled && check.ok) {
            setCachedStaticHtmlThumbnail(attemptCacheKey, renderUrl);
            setRequestedThumbSrc(renderUrl);
            return;
          }
        } catch {
          // Proceed to live desktop offscreen capture.
        }
        if (cancelled) return;
        const captured = await requestStaticHtmlThumbnail({
          cacheKey: attemptCacheKey,
          sourceUrl: resolvedSrc,
          isPresentation: presentation,
          fullPage: !presentation,
          viewportWidth: effectiveWebWidth,
          outputWidth: presentation ? 800 : 1080,
          maxHeight: 5600,
          onPersist: backend.saveWorkspaceThumbnail
            ? (dataUrl) =>
                backend.saveWorkspaceThumbnail!({
                  agentId,
                  path: relPath,
                  mtimeMs: savedMtimeMs,
                  dataUrl,
                  variant: thumbVariant,
                })
            : undefined,
        });
        if (!cancelled) {
          if (captured) {
            setRequestedThumbSrc(captured);
          } else if (!displayedThumbSrcRef.current) {
            setThumbFailed(true);
            scheduleThumbRetry(retryAttempt, true);
          } else {
            scheduleThumbRetry(retryAttempt, false);
          }
        }
      })();
    } else {
      setCachedStaticHtmlThumbnail(thumbCacheKey, renderUrl);
      setRequestedThumbSrc(renderUrl);
    }
    return () => {
      cancelled = true;
    };
  }, [
    agentId,
    backend,
    effectiveWebWidth,
    nearby,
    presentation,
    relPath,
    resolvedSrc,
    retryAttempt,
    savedMtimeMs,
    scheduleThumbRetry,
    srcQueryKey,
    thumbCacheKey,
    thumbRevision,
    thumbVariant,
  ]);

  const activePrimarySrc = displayedThumbSrc ?? (!thumbFailed ? requestedThumbSrc : null);
  const showStaticThumb = Boolean(activePrimarySrc);
  const hasLoadedStaticThumb = Boolean(displayedThumbSrc || (showStaticThumb && thumbLoaded));
  const preloadThumbSrc =
    displayedThumbSrc && requestedThumbSrc && requestedThumbSrc !== displayedThumbSrc
      ? requestedThumbSrc
      : null;
  const hasLoadedStaticThumbRef = React.useRef(hasLoadedStaticThumb);
  hasLoadedStaticThumbRef.current = hasLoadedStaticThumb;

  // Keep canvas pan/zoom at 120fps: unselected webpage cards stay on crisp static screenshots
  // (0 live iframes). Only wake a single live iframe when this card is actively selected/focused
  // (after a brief settle delay so quick drags don't spawn an iframe) or explicitly interactive,
  // or as a fallback when static thumbnail capture is unavailable.
  React.useEffect(() => {
    if (allowPointerEvents) {
      setSettledActive(true);
      return;
    }
    if (!active) {
      setSettledActive(false);
      return;
    }
    const delayMs = showStaticThumb ? 160 : 0;
    if (delayMs === 0) {
      setSettledActive(true);
      return;
    }
    const timer = setTimeout(() => setSettledActive(true), delayMs);
    return () => clearTimeout(timer);
  }, [active, allowPointerEvents, showStaticThumb]);

  const live =
    allowPointerEvents ||
    (nearby && settledActive) ||
    (nearby && detail && (!relPath || thumbFailed));

  React.useEffect(() => {
    if (live) {
      setFrameLoaded(false);
      // Only mask the waking iframe behind the static screenshot if that screenshot has
      // ACTUALLY finished decoding. If the server thumbnail is still rendering (brand-new
      // artifact), reveal the iframe immediately so it paints progressively with zero white screen.
      setHideFrameBehindThumb(hasLoadedStaticThumbRef.current);
      return;
    }
    setFrameLoaded(false);
    setHideFrameBehindThumb(false);
    bodyObserverRef.current?.disconnect();
    bodyObserverRef.current = null;
    if (heightDebounceRef.current) {
      clearTimeout(heightDebounceRef.current);
      heightDebounceRef.current = null;
    }
  }, [live, resolvedSrc]);

  const iframeOpaque = Boolean(fit && (frameLoaded || !hideFrameBehindThumb));

  return (
    <div
      ref={containerRef}
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        background: "#ffffff",
        contain: "layout paint",
      }}
    >
      {!live && !hasLoadedStaticThumb && !thumbFailed && Boolean(requestedThumbSrc) ? (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            background:
              "linear-gradient(135deg, #f8fafc 0%, #f1f5f9 50%, #f8fafc 100%)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
            padding: 24,
            pointerEvents: "none",
          }}
        >
          <div style={{ width: "42%", height: 14, borderRadius: 7, background: "#e2e8f0" }} />
          <div style={{ width: "100%", height: "38%", borderRadius: 12, background: "#e8edf3" }} />
          <div style={{ width: "78%", height: 10, borderRadius: 5, background: "#e2e8f0" }} />
          <div style={{ width: "60%", height: 10, borderRadius: 5, background: "#eaf0f6" }} />
        </div>
      ) : null}
      {showStaticThumb && (!live || !frameLoaded) ? (
        <img
          ref={(el) => {
            if (el && el.complete && el.naturalWidth > 0 && (!thumbLoaded || !displayedThumbSrc)) {
              setThumbLoaded(true);
              if (activePrimarySrc) setDisplayedThumbSrc(activePrimarySrc);
            }
          }}
          src={activePrimarySrc!}
          alt={title}
          draggable={false}
          decoding="async"
          style={
            presentation
              ? {
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  objectPosition: "center",
                  display: "block",
                  pointerEvents: "none",
                  opacity: hasLoadedStaticThumb ? 1 : 0,
                }
              : {
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: "auto",
                  display: "block",
                  pointerEvents: "none",
                  opacity: hasLoadedStaticThumb ? 1 : 0,
                }
          }
          onLoad={(event) => {
            clearRetryTimer();
            setThumbLoaded(true);
            setThumbFailed(false);
            setRetryAttempt(0);
            if (activePrimarySrc) {
              setDisplayedThumbSrc(activePrimarySrc);
            }
            if (presentation) return;
            const el = event.currentTarget;
            if (el.naturalWidth > 0 && el.naturalHeight > 0) {
              const inferredHeight = Math.round(
                (el.naturalHeight / el.naturalWidth) * effectiveWebWidth,
              );
              if (inferredHeight >= 400) {
                heightRef.current?.(inferredHeight);
              }
            }
          }}
          onError={() => {
            setThumbLoaded(false);
            if (!displayedThumbSrc) {
              setThumbFailed(true);
              scheduleThumbRetry(retryAttempt, true);
            } else {
              scheduleThumbRetry(retryAttempt, false);
            }
          }}
        />
      ) : null}
      {preloadThumbSrc ? (
        <img
          key={preloadThumbSrc}
          data-thumb-preload="true"
          aria-hidden="true"
          alt=""
          src={preloadThumbSrc}
          style={{ display: "none" }}
          onLoad={(event) => {
            clearRetryTimer();
            setCachedStaticHtmlThumbnail(thumbCacheKey, preloadThumbSrc);
            setDisplayedThumbSrc(preloadThumbSrc);
            setThumbLoaded(true);
            setThumbFailed(false);
            setRetryAttempt(0);
            if (presentation) return;
            const el = event.currentTarget;
            if (el.naturalWidth > 0 && el.naturalHeight > 0) {
              const inferredHeight = Math.round(
                (el.naturalHeight / el.naturalWidth) * effectiveWebWidth,
              );
              if (inferredHeight >= 400) {
                heightRef.current?.(inferredHeight);
              }
            }
          }}
          onError={() => {
            scheduleThumbRetry(retryAttempt, false);
          }}
        />
      ) : null}
      {live ? (
        <iframe
          ref={frameRef}
          src={resolvedSrc}
          title={title}
          className="basic-output-live-preview nodrag nopan"
          sandbox="allow-scripts allow-same-origin"
          style={{
            position: "absolute",
            width: design.designWidth,
            height: design.designHeight,
            maxWidth: "none",
            maxHeight: "none",
            border: 0,
            left: 0,
            top: 0,
            transform: `translate3d(${fit?.left ?? 0}px, ${fit?.top ?? 0}px, 0) scale(${fit?.scale ?? 1})`,
            transformOrigin: "top left",
            opacity: iframeOpaque ? 1 : 0,
            pointerEvents: allowPointerEvents ? "auto" : "none",
          }}
          onLoad={async (event) => {
            const target = event.currentTarget;
            if (!target || !target.isConnected) return;
            setFrameLoaded(true);
            if (!presentation) {
              syncWebHeight(target);
              bodyObserverRef.current?.disconnect();
              bodyObserverRef.current = null;
              try {
                const body = target.contentDocument?.body;
                if (body && typeof ResizeObserver !== "undefined") {
                  const ro = new ResizeObserver(() => scheduleSyncWebHeight(target));
                  ro.observe(body);
                  bodyObserverRef.current = ro;
                }
              } catch {
                /* ignore */
              }
            }
            readyRef.current(target);
            try {
              const fontsReady = target.isConnected
                ? target.contentDocument?.fonts?.ready
                : undefined;
              if (fontsReady) {
                await Promise.race([
                  fontsReady,
                  new Promise((resolve) => setTimeout(resolve, 2500)),
                ]);
              }
              if (!presentation && target.isConnected) syncWebHeight(target);
            } catch {
              /* ignore */
            }
          }}
        />
      ) : !showStaticThumb ? (
        <div className="canvas-artifact-cover">
          <small>
            {presentation
              ? pickLocaleText(locale, "演示文稿", "Presentation")
              : pickLocaleText(locale, "交互网页", "Webpage")}
          </small>
          <strong>{title}</strong>
        </div>
      ) : null}
    </div>
  );
}

function LoomReasoningCardCover({
  agentId,
  serverId,
  path,
  pending,
  onCreated,
  onStatsChange,
  backend,
  onOpenArtifact,
  locale,
}: {
  agentId: string;
  serverId?: string | undefined;
  path: string;
  pending: boolean;
  onCreated: () => Promise<void>;
  onStatsChange?: ((statsText: string) => void) | undefined;
  backend: LoomCanvasBackend;
  onOpenArtifact?: ((resource: LoomArtifactResource) => void | Promise<void>) | undefined;
  locale?: string | null | undefined;
}) {
  const isChinese = !locale || locale.toLowerCase().startsWith("zh");
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);
  const [fallbackDataUrl, setFallbackDataUrl] = React.useState<string | null>(null);
  const [stats, setStats] = React.useState<LoomReasoningStats | null>(null);
  const [revision, setRevision] = React.useState(0);
  const [opening, setOpening] = React.useState(false);
  const [scheme, setScheme] = React.useState<"light" | "dark">(() =>
    typeof document === "undefined" ? "dark" : readOpenbotColorScheme(),
  );

  React.useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const sync = () => setScheme(readOpenbotColorScheme());
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [OPENBOT_COLOR_SCHEME_ATTRIBUTE],
    });
    return () => observer.disconnect();
  }, []);

  const loadMeta = React.useCallback(async () => {
    try {
      const stat = await backend.statFile(agentId, path);
      if (!stat.exists) {
        setPreviewPath(null);
        setFallbackDataUrl(null);
        setStats(null);
        return;
      }
      const raw = await backend.readTextFile(agentId, path);
      const envelope = parseReasoningFileEnvelope(raw.content, path);
      setStats(envelope?.stats ?? null);
      const hasFreshPreview =
        Boolean(envelope?.previewPngPath) &&
        (envelope?.previewVersion ?? 0) >= REASONING_PREVIEW_VERSION;
      if (hasFreshPreview && envelope?.previewPngPath) {
        const pngStat = await backend
          .statFile(agentId, envelope.previewPngPath)
          .catch(() => ({ exists: false }));
        if (pngStat.exists) {
          setPreviewPath(envelope.previewPngPath);
          setFallbackDataUrl(null);
          return;
        }
      }
      setPreviewPath(null);
      const generated = envelope
        ? renderWhiteboardEnvelopeFallbackDataUrl(envelope, scheme === "dark")
        : null;
      setFallbackDataUrl(generated);
    } catch {
      setPreviewPath(null);
      setFallbackDataUrl(null);
      setStats(null);
    }
  }, [agentId, backend, path, scheme]);

  React.useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  React.useEffect(() => {
    const normalizedPath = path.replace(/\\/g, "/").replace(/^\/+/, "");
    const handleSaved = (event: Event) => {
      const detail = (event as CustomEvent<LoomReasoningSavedDetail>).detail;
      if (!detail || detail.agentId !== agentId) return;
      const savedPath = detail.path.replace(/\\/g, "/").replace(/^\/+/, "");
      if (savedPath !== normalizedPath) return;
      setStats(detail.stats);
      // Only refresh the thumbnail image when a new PNG snapshot was actually written;
      // never re-read the full JSON file from disk on routine text auto-saves.
      if (detail.previewUpdated && detail.previewPngPath) {
        setFallbackDataUrl(null);
        setPreviewPath(detail.previewPngPath);
        setRevision((prev) => prev + 1);
      }
    };
    window.addEventListener(LOOM_REASONING_SAVED_EVENT, handleSaved);
    return () => window.removeEventListener(LOOM_REASONING_SAVED_EVENT, handleSaved);
  }, [agentId, path]);

  const openReasoningBoard = React.useCallback(async () => {
    if (opening) return;
    setOpening(true);
    try {
      const stat = await backend.statFile(agentId, path).catch(() => ({ exists: false }));
      if (!stat.exists) {
        await backend.writeFile({ agentId, path, text: "{}\n" });
      }
      if (pending) {
        await onCreated();
      }
      await onOpenArtifact?.({ kind: "project-file", path, mimeType: "application/json" });
    } finally {
      setOpening(false);
    }
  }, [agentId, backend, onCreated, onOpenArtifact, opening, path, pending]);

  const statsText = stats ? formatReasoningStatsBadge(stats) : "";
  React.useEffect(() => {
    onStatsChange?.(statsText);
  }, [onStatsChange, statsText]);
  const thumbUrl = previewPath
    ? `${buildLoomFileUrl(agentId, previewPath, serverId)}?rev=${revision}`
    : fallbackDataUrl;
  const displayName = reasoningDisplayName(path);

  return (
    <div
      className="loom-reasoning-card-cover"
      data-empty={!thumbUrl ? "true" : "false"}
      onDoubleClick={(event) => {
        event.stopPropagation();
        void openReasoningBoard();
      }}
    >
      {thumbUrl ? (
        <img
          className="loom-reasoning-card-thumb"
          src={thumbUrl}
          alt={displayName}
          draggable={false}
        />
      ) : (
        <div className="loom-empty-card-wrap">
          <div className="loom-empty-card-frame is-interactive loom-reasoning-card-empty">
            <div className="loom-card-icon-badge" aria-hidden="true">
              <FilePenLine size={22} strokeWidth={1.75} />
            </div>
            <span className="loom-empty-card-hint">
              {isChinese
                ? "双击进入白板 · 支持导图、便签、流程图与手绘"
                : "Double-click to open · Mindmaps, sticky notes, flows & sketches"}
            </span>
          </div>
        </div>
      )}
      {statsText && !onStatsChange ? (
        <div className="loom-reasoning-card-footer">
          <span className="loom-reasoning-card-stats">{statsText}</span>
        </div>
      ) : null}
    </div>
  );
}

export interface LoomCanvasUiHostOptions {
  agentId: string;
  serverId?: string | undefined;
  locale?: string | null;
  selectTextReference?: CanvasUiHost["selectTextReference"];
  renderModelIcon?: CanvasUiHost["renderModelIcon"];
  onOpenArtifact?: (resource: LoomArtifactResource) => void | Promise<void>;
  onFilesMutated?: () => void;
}

function inferSavedAssetKind(
  filename: string,
  mime: string,
  explicitKind?: "text" | "script" | "slides" | "webpage" | "motion",
): import("./types").LoomPersonalAssetKind {
  if (explicitKind) return explicitKind;
  const lowerName = filename.toLowerCase();
  const lowerMime = mime.toLowerCase();
  if (lowerMime.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(lowerName))
    return "image";
  if (
    lowerMime.startsWith("video/") ||
    /\.(mp4|mov|webm|m4v)$/i.test(lowerName) ||
    /\.(timeline|video-edit)\.json$/i.test(lowerName)
  )
    return "video";
  if (lowerMime.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(lowerName))
    return "audio";
  if (/\.storyboard\.json$/i.test(lowerName)) return "script";
  if (
    /\.(pptx?|key|odp|ppt\.html)$/i.test(lowerName) ||
    (/\.html?$/i.test(lowerName) && /(ppt|deck|slide|presentation)/i.test(lowerName))
  )
    return "slides";
  if (lowerMime === "text/html" || /\.html?$/i.test(lowerName)) return "webpage";
  if (lowerMime.startsWith("text/") || /\.(md|txt|markdown|csv|tsv)$/i.test(lowerName))
    return "text";
  return "file";
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function createLoomCanvasUiHost(
  backend: LoomCanvasBackend,
  options: LoomCanvasUiHostOptions,
): CanvasUiHost {
  const isChinese = isZhLocale(options.locale);
  const pickerContext = {
    agentId: options.agentId,
    serverId: options.serverId,
    locale: options.locale,
    backend,
    renderDialog: (props: CanvasDialogRenderProps) => <LoomDialog {...props} />,
    renderTabs: (props: CanvasTabsRenderProps) => <LoomTabs {...props} />,
    onFilesMutated: options.onFilesMutated,
  };
  return {
    renderPopover: (props) => <LoomPopover {...props} />,
    renderHoverCard: (props) => <LoomHoverCard {...props} />,
    renderDialog: (props) => <LoomDialog {...props} />,
    renderMenu: (props) => <LoomMenu {...props} />,
    renderTabs: (props) => <LoomTabs {...props} />,
    ...(options.renderModelIcon ? { renderModelIcon: options.renderModelIcon } : {}),
    renderTemplateCategories: (props) => <LoomTabs {...props} />,
    renderAssetPicker: (props) => renderLoomAssetPicker(props, pickerContext),
    imageTemplatesEnabled: true,
    formatTemplateCategory: (category) => formatTemplateCategoryLabel(category, isChinese),
    renderTextEditor: (props) => (
      <LoomInlineTextEditor
        markdown={props.markdown}
        onChange={props.onChange}
        onOpenDetail={props.onOpenDetail}
        renderToolbar={props.renderToolbar}
        locale={options.locale}
        resolveAssetUrl={(relPath) => buildLoomFileUrl(options.agentId, relPath, options.serverId)}
      />
    ),
    renderArtifactPreview: (props) => (
      <LoomArtifactPreview
        key={props.src.split("?")[0] ?? props.src}
        agentId={options.agentId}
        backend={backend}
        serverId={options.serverId}
        locale={options.locale}
        {...props}
      />
    ),
    renderArtifactThumbnail: ({ title, presentation }) => (
      <div className="canvas-artifact-cover">
        <small>
          {presentation
            ? pickLocaleText(options.locale, "演示文稿", "Presentation")
            : pickLocaleText(options.locale, "交互网页", "Webpage")}
        </small>
        <strong>{title}</strong>
      </div>
    ),
    renderSketch: (sketchProps) => (
      <LoomReasoningCardCover
        agentId={options.agentId}
        serverId={options.serverId}
        path={sketchProps.path}
        pending={sketchProps.pending}
        onCreated={sketchProps.onCreated}
        onStatsChange={sketchProps.onStatsChange}
        backend={backend}
        onOpenArtifact={options.onOpenArtifact}
        locale={options.locale}
      />
    ),
    openSketch: async ({ path, pending, onCreated }) => {
      const stat = await backend.statFile(options.agentId, path).catch(() => ({ exists: false }));
      if (!stat.exists) {
        await backend.writeFile({ agentId: options.agentId, path, text: "{}\n" });
      }
      if (pending) {
        await onCreated();
      }
      await options.onOpenArtifact?.({ kind: "project-file", path, mimeType: "application/json" });
    },
    duplicateSketch: async (source, destination, pending) => {
      if (pending) {
        await backend.writeFile({ agentId: options.agentId, path: destination, text: "{}\n" });
        return;
      }
      const stat = await backend.statFile(options.agentId, source).catch(() => ({ exists: false }));
      if (!stat.exists) {
        await backend.writeFile({ agentId: options.agentId, path: destination, text: "{}\n" });
        return;
      }
      const existing = await backend.readTextFile(options.agentId, source);
      await backend.writeFile({
        agentId: options.agentId,
        path: destination,
        text: existing.content,
      });
    },
    createWebPageFile: async ({ path, title }) => {
      const stat = await backend.statFile(options.agentId, path).catch(() => ({ exists: false }));
      if (stat.exists) return;
      const fallbackTitle = isChinese ? "未命名网页" : "Untitled Webpage";
      const safeTitle = (title || fallbackTitle).replace(/[<>&"]/g, "");
      const html = getDefaultNewWebpageHtml(options.locale).replace(
        /<title>[^<]*<\/title>/,
        `<title>${safeTitle}</title>`,
      );
      const written = await backend.writeFile({ agentId: options.agentId, path, text: html });
      prewarmWorkspaceHtmlThumbnail({
        agentId: options.agentId,
        path,
        html,
        mtimeMs: written.mtimeMs,
        isPresentation: false,
        backend,
        baseUrl: buildLoomFileUrl(options.agentId, path, options.serverId),
      });
    },
    writeWebPageFile: async ({ path, html, notify = false }) => {
      const written = await backend.writeFile({ agentId: options.agentId, path, text: html });
      const isPpt =
        /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(html) ||
        /(?:^|\/)(?:presentations?|decks?|slides?|ppt)\//i.test(path) ||
        /canvas-ppt-/i.test(path);
      prewarmWorkspaceHtmlThumbnail({
        agentId: options.agentId,
        path,
        html,
        mtimeMs: written.mtimeMs,
        isPresentation: isPpt,
        backend,
        baseUrl: buildLoomFileUrl(options.agentId, path, options.serverId),
      });
      dispatchWebPageSaved({
        agentId: options.agentId,
        path,
        savedAt: Date.now(),
        mtimeMs: written.mtimeMs,
        reloadIframe: Boolean(notify),
      });
    },
    createPresentationFile: async ({ path, title }) => {
      const stat = await backend.statFile(options.agentId, path).catch(() => ({ exists: false }));
      if (stat.exists) return;
      const fallbackTitle = isChinese ? "未命名演示" : "Untitled Presentation";
      const safeTitle = (title || fallbackTitle).replace(/[<>&"]/g, "");
      const html = getDefaultNewPresentationHtml(options.locale).replace(
        /<title>[^<]*<\/title>/,
        `<title>${safeTitle}</title>`,
      );
      const written = await backend.writeFile({ agentId: options.agentId, path, text: html });
      prewarmWorkspaceHtmlThumbnail({
        agentId: options.agentId,
        path,
        html,
        mtimeMs: written.mtimeMs,
        isPresentation: true,
        backend,
        baseUrl: buildLoomFileUrl(options.agentId, path, options.serverId),
      });
    },
    ...(options?.selectTextReference ? { selectTextReference: options.selectTextReference } : {}),
    ...(backend.createPersonalAsset || backend.saveWorkspaceFileToPersonalAssets
      ? {
          saveResource: async (input) => {
            const normalizedPath = input.sourcePath
              ? input.sourcePath.trim().replace(/\\/g, "/").replace(/^\/+/, "")
              : "";
            const displayName = (
              input.name ||
              input.filename ||
              (isChinese ? "未命名资料" : "Untitled Asset")
            ).trim();
            const nodeId = input.nodeId?.trim() || undefined;
            const inferredKind = inferSavedAssetKind(input.filename, input.mime, input.kind);
            const previewUrl = normalizedPath
              ? buildLoomFileUrl(options.agentId, normalizedPath, options.serverId)
              : input.url;

            const draftDetail: {
              agentId: string;
              handled: boolean;
              draft: {
                name: string;
                filename: string;
                kind: LoomPersonalAssetKind;
                mime: string;
                sourcePath?: string | undefined;
                nodeId?: string | undefined;
                text?: string | undefined;
                url?: string | undefined;
                previewUrl?: string | undefined;
              };
              resolve?: (saved: boolean) => void;
              reject?: (error: Error) => void;
            } = {
              agentId: options.agentId,
              handled: false,
              draft: {
                name: displayName,
                filename: input.filename || normalizedPath.split("/").pop() || `${displayName}.md`,
                kind: inferredKind,
                mime: input.mime || "application/octet-stream",
                ...(normalizedPath ? { sourcePath: normalizedPath } : {}),
                ...(nodeId ? { nodeId } : {}),
                ...(input.text !== undefined ? { text: input.text } : {}),
                ...(input.url ? { url: input.url } : {}),
                ...(previewUrl ? { previewUrl } : {}),
              },
            };

            const draftPromise = new Promise<boolean>((resolve, reject) => {
              draftDetail.resolve = resolve;
              draftDetail.reject = reject;
            });
            window.dispatchEvent(
              new CustomEvent("loom:open-library-save-draft", { detail: draftDetail }),
            );
            if (draftDetail.handled) {
              return draftPromise;
            }

            try {
              let savedName = displayName;
              let savedAssetId = "";
              // 1. Inline text / script payloads (e.g. text cards & storyboard scripts)
              if (input.text !== undefined) {
                if (!backend.createPersonalAsset) {
                  throw new Error(
                    isChinese
                      ? "当前环境不支持保存到资料库"
                      : "Saving to the library is not supported in this environment",
                  );
                }
                const created = await backend.createPersonalAsset({
                  name: displayName,
                  kind: inferredKind,
                  content: input.text,
                  filename: input.filename || `${displayName}.md`,
                  mime: input.mime || "text/markdown",
                  source: {
                    projectId: options.agentId,
                    filename: normalizedPath || input.filename,
                    ...(nodeId ? { nodeId } : {}),
                  },
                });
                savedAssetId = created.id;
                savedName = created.name || displayName;
              } else if (input.kind === "slides" && normalizedPath && backend.createPersonalAsset) {
                // 2. Presentation HTML decks: preserve explicit `slides` category instead of generic `webpage`
                const { content } = await backend.readTextFile(options.agentId, normalizedPath);
                const created = await backend.createPersonalAsset({
                  name: displayName,
                  kind: "slides",
                  content,
                  filename:
                    input.filename || normalizedPath.split("/").pop() || "presentation.html",
                  mime: "text/html",
                  source: {
                    projectId: options.agentId,
                    filename: normalizedPath,
                    ...(nodeId ? { nodeId } : {}),
                  },
                });
                savedAssetId = created.id;
                savedName = created.name || displayName;
              } else if (normalizedPath && backend.saveWorkspaceFileToPersonalAssets) {
                // 3. Workspace-backed files (images, videos, webpages, artifacts, exported clips)
                const saved = await backend.saveWorkspaceFileToPersonalAssets({
                  agentId: options.agentId,
                  path: normalizedPath,
                  name: displayName,
                  ...(nodeId ? { nodeId } : {}),
                });
                savedAssetId = saved.id;
                savedName = saved.name || displayName;
              } else if (input.url && backend.createPersonalAsset) {
                // 4. Fallback for blob/data/external URLs without a workspace path
                const response = await fetch(input.url);
                if (!response.ok) {
                  throw new Error(
                    isChinese
                      ? `读取资源失败 (${response.status})`
                      : `Failed to read asset (${response.status})`,
                  );
                }
                const blob = await response.blob();
                const mime =
                  input.mime && input.mime !== "application/octet-stream"
                    ? input.mime
                    : blob.type || "application/octet-stream";
                const base64 = arrayBufferToBase64(await blob.arrayBuffer());
                const created = await backend.createPersonalAsset({
                  name: displayName,
                  kind: inferSavedAssetKind(input.filename, mime, input.kind),
                  base64,
                  filename: input.filename || "asset",
                  mime,
                  source: {
                    projectId: options.agentId,
                    ...(normalizedPath ? { filename: normalizedPath } : {}),
                    ...(nodeId ? { nodeId } : {}),
                    ...(/^https?:\/\//i.test(input.url) ? { url: input.url } : {}),
                  },
                });
                savedAssetId = created.id;
                savedName = created.name || displayName;
              } else {
                throw new Error(
                  isChinese ? "当前卡片暂无可保存的内容" : "This card has no content to save",
                );
              }
              window.dispatchEvent(
                new CustomEvent("loom:personal-asset-saved", {
                  detail: {
                    ok: true,
                    assetId: savedAssetId,
                    name: savedName,
                    agentId: options.agentId,
                    openInspector: true,
                  },
                }),
              );
              return true;
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              window.dispatchEvent(
                new CustomEvent("loom:personal-asset-saved", {
                  detail: { ok: false, error: message },
                }),
              );
              throw error;
            }
          },
        }
      : {}),
    downloadResource: async ({ url, fileName }) => {
      if (backend.downloadFile) {
        await backend.downloadFile({ url, fileName });
        return;
      }
      if (/^(loom-file:|blob:|data:)/i.test(url)) {
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error(
            isChinese ? `下载失败 (${response.status})` : `Download failed (${response.status})`,
          );
        }
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = fileName.split("/").pop() || "image";
          anchor.click();
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
        return;
      }
      await backend.openExternalUrl(url);
    },
  };
}
