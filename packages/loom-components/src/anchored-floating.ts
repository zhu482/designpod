import { useLayoutEffect, type RefObject } from "react";

export type FloatingSide = "top" | "bottom" | "left" | "right";
export type FloatingAlign = "start" | "center" | "end";

export interface RectLike {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
}

export interface ComputeAnchoredPositionInput {
  readonly anchor: RectLike;
  readonly floating: { readonly width: number; readonly height: number };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly side?: FloatingSide;
  readonly align?: FloatingAlign;
  readonly sideOffset?: number;
  readonly margin?: number;
  readonly horizontalNudge?: number;
  readonly offscreenBuffer?: number;
}

export interface ComputedAnchoredPosition {
  readonly left: number;
  readonly top: number;
  readonly hidden: boolean;
}

/**
 * Pure geometry solver for viewport-fixed floating menus/popovers/tooltips anchored to a live DOM
 * element (including elements inside CSS-transformed React Flow canvas viewports).
 */
export function computeAnchoredFloatingPosition({
  anchor,
  floating,
  viewport,
  side = "top",
  align = "start",
  sideOffset = 10,
  margin = 12,
  horizontalNudge = 0,
  offscreenBuffer = 4,
}: ComputeAnchoredPositionInput): ComputedAnchoredPosition {
  const vw = viewport.width;
  const vh = viewport.height;
  const fw = floating.width;
  const fh = floating.height;

  // Only treat a zero-size box at the origin (0, 0) as detached/collapsed.
  // Fixed 0x0 pointer anchors placed at screen coordinates (e.g. canvas double-click menu) are valid.
  const collapsed =
    anchor.width <= 0 &&
    anchor.height <= 0 &&
    anchor.left === 0 &&
    anchor.top === 0;
  const offscreen =
    anchor.bottom < -offscreenBuffer ||
    anchor.top > vh + offscreenBuffer ||
    anchor.right < -offscreenBuffer ||
    anchor.left > vw + offscreenBuffer;

  if (collapsed || offscreen) {
    return { left: margin, top: margin, hidden: true };
  }

  let left: number;
  let top: number;

  if (side === "left" || side === "right") {
    left =
      side === "right"
        ? anchor.right + sideOffset
        : anchor.left - sideOffset - fw;
    if (side === "right" && left + fw > vw - margin) {
      const altLeft = anchor.left - sideOffset - fw;
      if (altLeft >= margin) left = altLeft;
    } else if (side === "left" && left < margin) {
      const altRight = anchor.right + sideOffset;
      if (altRight + fw <= vw - margin) left = altRight;
    }
    left = Math.max(margin, Math.min(left, Math.max(margin, vw - fw - margin)));

    const rawTop =
      align === "end"
        ? anchor.bottom - fh
        : align === "center"
          ? anchor.top + (anchor.height - fh) / 2
          : anchor.top;
    top = Math.max(margin, Math.min(rawTop, Math.max(margin, vh - fh - margin)));
    return { left: Math.round(left), top: Math.round(top), hidden: false };
  }

  const rawLeft =
    align === "end"
      ? anchor.right - fw
      : align === "center"
        ? anchor.left + (anchor.width - fw) / 2
        : anchor.left + horizontalNudge;
  left = Math.max(margin, Math.min(rawLeft, Math.max(margin, vw - fw - margin)));

  const aboveTop = anchor.top - sideOffset - fh;
  const belowTop = anchor.bottom + sideOffset;

  if (side === "bottom") {
    if (belowTop + fh <= vh - margin) {
      top = belowTop;
    } else if (aboveTop >= margin) {
      top = aboveTop;
    } else {
      top = Math.max(margin, Math.min(belowTop, vh - fh - margin));
    }
  } else {
    if (aboveTop >= margin) {
      top = aboveTop;
    } else if (belowTop + fh <= vh - margin) {
      top = belowTop;
    } else {
      top = Math.max(margin, Math.min(aboveTop, vh - fh - margin));
    }
  }

  return { left: Math.round(left), top: Math.round(top), hidden: false };
}

function measureAnchorElement(el: HTMLElement): DOMRect {
  const box = el.getBoundingClientRect();
  if (box.width === 0 && box.height === 0 && el.firstElementChild) {
    return el.firstElementChild.getBoundingClientRect();
  }
  return box;
}

export interface UseAnchoredFloatingPositionOptions {
  readonly open: boolean;
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly floatingRef: RefObject<HTMLElement | null>;
  readonly side?: FloatingSide;
  readonly align?: FloatingAlign;
  readonly sideOffset?: number;
  readonly margin?: number;
  readonly horizontalNudge?: number;
  /** Keep floating width at least equal to anchor width (e.g. Select dropdowns). */
  readonly matchMinWidth?: number;
  readonly enabled?: boolean;
}

/**
 * Keeps a `position: fixed` floating portal glued to its anchor at 60-120fps with zero React
 * re-renders per frame:
 * - Observes `.react-flow__viewport` `style` mutations directly so GPU canvas pan/zoom syncs
 *   on the exact same frame before browser paint (0ms lag).
 * - Runs a lightweight rAF loop while open (skipping all DOM writes when coordinates are
 *   unchanged) so node drags, composer vertical auto-grow, scrolling, and resizing stay locked.
 */
export function useAnchoredFloatingPosition({
  open,
  anchorRef,
  floatingRef,
  side = "top",
  align = "start",
  sideOffset = 10,
  margin = 12,
  horizontalNudge = 0,
  matchMinWidth,
  enabled = true,
}: UseAnchoredFloatingPositionOptions): void {
  useLayoutEffect(() => {
    if (!open || !enabled || typeof window === "undefined") return;

    let rafId: number | null = null;
    let lastKey = "";

    const sync = (force = false) => {
      const anchorEl = anchorRef.current;
      const floatingEl = floatingRef.current;
      if (!anchorEl || !floatingEl) return;

      const box = measureAnchorElement(anchorEl);
      if (matchMinWidth !== undefined) {
        const minW = Math.max(matchMinWidth, Math.round(box.width));
        floatingEl.style.minWidth = `${minW}px`;
      }

      const fw = floatingEl.offsetWidth;
      const fh = floatingEl.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const key = `${Math.round(box.left * 2)},${Math.round(box.top * 2)},${Math.round(box.right * 2)},${Math.round(box.bottom * 2)},${fw},${fh},${vw},${vh}`;
      if (!force && key === lastKey) return;
      lastKey = key;

      const pos = computeAnchoredFloatingPosition({
        anchor: box,
        floating: { width: fw, height: fh },
        viewport: { width: vw, height: vh },
        side,
        align,
        sideOffset,
        margin,
        horizontalNudge,
      });

      floatingEl.style.position = "fixed";
      floatingEl.style.bottom = "auto";
      floatingEl.style.right = "auto";
      floatingEl.style.left = `${pos.left}px`;
      floatingEl.style.top = `${pos.top}px`;
      floatingEl.style.visibility = pos.hidden ? "hidden" : "visible";
      floatingEl.style.pointerEvents = pos.hidden ? "none" : "";
    };

    // Synchronous placement before first paint (eliminates initial frame jump).
    sync(true);

    const tick = () => {
      sync(false);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    const onViewportChange = () => sync(false);
    window.addEventListener("resize", onViewportChange, { passive: true });
    window.addEventListener("scroll", onViewportChange, { capture: true, passive: true });

    // Zero-frame-lag lockstep with React Flow GPU viewport transforms & node transforms.
    let mutationObserver: MutationObserver | null = null;
    const anchorEl = anchorRef.current;
    if (anchorEl && typeof MutationObserver !== "undefined") {
      const viewportEl = anchorEl.closest(".react-flow__viewport");
      const nodeEl = anchorEl.closest(".react-flow__node");
      if (viewportEl || nodeEl) {
        mutationObserver = new MutationObserver(() => sync(false));
        if (viewportEl) {
          mutationObserver.observe(viewportEl, { attributes: true, attributeFilter: ["style"] });
        }
        if (nodeEl) {
          mutationObserver.observe(nodeEl, { attributes: true, attributeFilter: ["style"] });
        }
      }
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => sync(true));
      if (floatingRef.current) resizeObserver.observe(floatingRef.current);
      if (anchorEl) resizeObserver.observe(anchorEl);
    }

    // Native non-passive wheel listener on the portal stops horizontal trackpad swipes
    // over non-horizontally-scrollable menus from triggering browser back/forward navigation.
    const floatingEl = floatingRef.current;
    const onFloatingWheel = (event: WheelEvent) => {
      if (
        floatingEl &&
        floatingEl.scrollWidth <= floatingEl.clientWidth + 1 &&
        Math.abs(event.deltaX) > Math.abs(event.deltaY)
      ) {
        event.preventDefault();
      }
    };
    floatingEl?.addEventListener("wheel", onFloatingWheel, { passive: false });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, { capture: true });
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      floatingEl?.removeEventListener("wheel", onFloatingWheel);
    };
  }, [
    open,
    enabled,
    anchorRef,
    floatingRef,
    side,
    align,
    sideOffset,
    margin,
    horizontalNudge,
    matchMinWidth,
  ]);
}
