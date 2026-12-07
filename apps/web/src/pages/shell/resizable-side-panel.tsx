import { t } from "@lingui/core/macro";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";
import { isComposingKey } from "./shell-shortcuts";
import { useBotsSidebarWidth } from "./sidebar/sidebar-layout";

const STORAGE_KEY = "odb:right-panel-width";
const MIN_WIDTH = 320;
const DEFAULT_WIDTH = 384;
const ABSOLUTE_MAX = 1000;
const MIN_CHAT_WIDTH = 320;
const MD_BREAKPOINT = 768;
const MOBILE_PANEL_MAX_WIDTH = 384; // Matches max-w-[384px] below.
const MAX_VISIBLE_CHAT_WIDTH = 48;

function maximumWidth(reservedLeadingPx: number, viewportWidth = window.innerWidth) {
  return Math.max(
    MIN_WIDTH,
    Math.min(ABSOLUTE_MAX, viewportWidth - reservedLeadingPx - MIN_CHAT_WIDTH),
  );
}

function readPreferredWidth() {
  try {
    const saved = Number(localStorage.getItem(STORAGE_KEY));
    if (saved >= MIN_WIDTH) return Math.min(ABSOLUTE_MAX, saved);
  } catch {
    /* Storage may be disabled. */
  }
  return DEFAULT_WIDTH;
}

export function ResizableSidePanel({
  open,
  panel,
  children,
  onCoversChat,
  onOverlays,
  onEscape,
}: {
  open: boolean;
  panel: string;
  /** Tells the shell when the open panel covers nearly all of the chat, so it can make the chat inert. */
  onCoversChat?: (covers: boolean) => void;
  /** Tells the shell when the open panel floats over the chat instead of sitting beside it. */
  onOverlays?: (overlays: boolean) => void;
  /** Closes the panel on Escape; left out for panels that may hold unsaved input. */
  onEscape?: () => void;
  children: ReactNode;
}) {
  const reservedLeadingPx = useBotsSidebarWidth();
  const [preferredWidth, setPreferredWidth] = useState(readPreferredWidth);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const maxWidth = maximumWidth(reservedLeadingPx, viewportWidth);
  const overlay = viewportWidth - reservedLeadingPx < MIN_CHAT_WIDTH + MIN_WIDTH;
  const [dragging, setDragging] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; width: number; direction: number } | null>(null);
  const latestWidthRef = useRef<number | null>(null);
  const dragFrameRef = useRef<number | null>(null);
  const width = Math.max(MIN_WIDTH, Math.min(maxWidth, preferredWidth));

  useEffect(() => {
    return () => {
      if (dragFrameRef.current !== null) {
        window.cancelAnimationFrame(dragFrameRef.current);
        dragFrameRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(preferredWidth));
    } catch {
      /* Storage may be disabled. */
    }
  }, [preferredWidth]);

  useEffect(() => {
    setViewportWidth(window.innerWidth);
  }, []);

  const belowMd = viewportWidth < MD_BREAKPOINT;
  const chatWidth = belowMd ? viewportWidth : viewportWidth - reservedLeadingPx;
  const panelWidth = belowMd ? Math.min(viewportWidth, MOBILE_PANEL_MAX_WIDTH) : width;
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (open) {
      opener.current = document.activeElement;
      return () => {
        // The panel is gone by now, so focus left inside it has fallen back to the page.
        const focused = document.activeElement;
        const target = opener.current;
        opener.current = null;
        if (
          target instanceof HTMLElement &&
          target !== document.body &&
          target.isConnected &&
          (!focused || focused === document.body || panelRef.current?.contains(focused))
        )
          target.focus({ preventScroll: true });
      };
    }
  }, [open]);
  useEventListener(open && onEscape ? document : null, "keydown", (event) => {
    if (!onEscape) return;
    if (event.key !== "Escape" || event.defaultPrevented || isComposingKey(event)) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !panelRef.current?.contains(focused)) return;
    // A field saves when it loses focus, and closing the panel would unmount it before that.
    if (focused?.matches("input, textarea, select, [contenteditable]:not([contenteditable=false])"))
      return;
    event.preventDefault();
    onEscape();
  });
  const covering = open && overlay && chatWidth - panelWidth < MAX_VISIBLE_CHAT_WIDTH;
  useEffect(() => {
    if (!covering) return;
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.closest('[data-space-switch="main"]')) {
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [covering]);
  useEffect(() => {
    onCoversChat?.(covering);
    return () => onCoversChat?.(false);
  }, [covering, onCoversChat]);
  const overlays = open && overlay;
  useEffect(() => {
    onOverlays?.(overlays);
    return () => onOverlays?.(false);
  }, [overlays, onOverlays]);
  useEventListener(window, "resize", () => setViewportWidth(window.innerWidth));

  function setWidthFromUser(next: number) {
    setPreferredWidth(Math.max(MIN_WIDTH, Math.min(maximumWidth(reservedLeadingPx), next)));
  }

  function flushDragWidth() {
    if (dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
    }
    const next = latestWidthRef.current;
    latestWidthRef.current = null;
    if (next !== null) {
      setWidthFromUser(next);
    }
  }

  function stopDrag(event: PointerEvent<HTMLHRElement>) {
    drag.current = null;
    flushDragWidth();
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      data-testid="side-panel"
      data-panel={panel}
      data-overlay={overlay || undefined}
      style={{ "--panel-width": `${width}px`, ...(open ? { contain: "layout paint style" } : {}) } as CSSProperties}
      className={`absolute inset-y-0 end-0 z-20 flex min-h-0 shrink-0 flex-col overflow-hidden focus:outline-none ${overlay ? "md:absolute" : "md:relative"} ${
        open
          ? `${dragging ? "" : "rk-hud-pop-left "}w-full max-w-[384px] bg-card md:my-3 md:me-3 md:w-(--panel-width) md:max-w-none md:rounded-3xl md:border md:border-black/[0.08] md:shadow-[0_8px_32px_rgba(20,21,24,0.06)] dark:md:border-border`
          : "pointer-events-none w-0"
      }`}
    >
      {open ? (
        <hr
          tabIndex={0}
          aria-label={t`Resize panel`}
          aria-orientation="vertical"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={maxWidth}
          aria-valuenow={Math.round(width)}
          className={`peer absolute inset-y-0 start-0 z-30 m-0 hidden h-full w-2 touch-none cursor-col-resize border-0 bg-transparent focus-visible:outline-none ${overlay ? "" : "md:block"}`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              x: event.clientX,
              width,
              direction: document.documentElement.dir === "rtl" ? -1 : 1,
            };
            setDragging(true);
          }}
          onPointerMove={(event) => {
            if (!drag.current) return;
            const rawNext =
              drag.current.width + (drag.current.x - event.clientX) * drag.current.direction;
            const clamped = Math.max(
              MIN_WIDTH,
              Math.min(maximumWidth(reservedLeadingPx), rawNext),
            );
            latestWidthRef.current = clamped;
            if (dragFrameRef.current === null) {
              dragFrameRef.current = window.requestAnimationFrame(() => {
                dragFrameRef.current = null;
                if (latestWidthRef.current !== null) {
                  panelRef.current?.style.setProperty("--panel-width", `${latestWidthRef.current}px`);
                }
              });
            }
          }}
          onPointerUp={stopDrag}
          onPointerCancel={stopDrag}
          onLostPointerCapture={() => {
            drag.current = null;
            flushDragWidth();
            setDragging(false);
          }}
          onKeyDown={(event) => {
            const direction = document.documentElement.dir === "rtl" ? -1 : 1;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              setWidthFromUser(width + (event.key === "ArrowLeft" ? 32 : -32) * direction);
            } else if (event.key === "Home") {
              event.preventDefault();
              setWidthFromUser(MIN_WIDTH);
            } else if (event.key === "End") {
              event.preventDefault();
              setWidthFromUser(maximumWidth(reservedLeadingPx));
            }
          }}
        />
      ) : null}
      {open && !overlay ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute start-[3px] top-1/2 z-30 hidden -translate-y-1/2 rounded-full transition-all duration-150 md:block ${
            dragging
              ? "h-10 w-[2.5px] bg-primary/55"
              : "h-7 w-[2px] bg-border/65 peer-hover:h-9 peer-hover:w-[2.5px] peer-hover:bg-foreground/30 peer-focus-visible:h-9 peer-focus-visible:w-[2.5px] peer-focus-visible:bg-foreground/40"
          }`}
        />
      ) : null}
      {children}
    </aside>
  );
}
