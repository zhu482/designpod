import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";

export interface UseInfiniteScrollSentinelOptions {
  /** Whether more data can be loaded right now. */
  readonly enabled: boolean;
  /**
   * Invoked when the sentinel enters or stays inside the preload zone.
   * Callers should guard against concurrent duplicate fetches.
   */
  readonly onLoadMore: () => void;
  /**
   * Explicit scroll container element.
   * - Pass an `HTMLElement` when the view owns a dedicated scroll `<main>` / `<div>`.
   * - Pass `null` while an explicit scroll container is not yet mounted (waits until mounted).
   * - Omit (`undefined`) to auto-discover the nearest scrollable ancestor (or viewport).
   */
  readonly root?: HTMLElement | null | undefined;
  /** Preload distance below the visible fold in pixels (default 720). */
  readonly preloadMarginPx?: number | undefined;
  /**
   * Monotonic or changing token (e.g. `items.length` or a filter/mode key) that triggers
   * a post-layout proximity re-check so a sentinel still inside the preload zone keeps
   * loading even when a cached/prefetched page resolves without flipping a spinner state.
   */
  readonly recheckKey?: string | number | undefined;
}

function findScrollableAncestor(node: HTMLElement | null): HTMLElement | null {
  if (!node) return null;
  const rkScroll = node.closest(".rk-scroll");
  if (rkScroll instanceof HTMLElement && rkScroll !== node) {
    return rkScroll;
  }
  let current = node.parentElement;
  while (current) {
    const { overflowY } = window.getComputedStyle(current);
    if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function isSentinelWithinPreloadZone(
  sentinel: HTMLElement,
  root: HTMLElement | null,
  preloadMarginPx: number,
): boolean {
  if (!sentinel.isConnected) return false;
  const sentinelRect = sentinel.getBoundingClientRect();
  if (sentinelRect.width <= 0 && sentinelRect.height <= 0) return false;

  if (root) {
    if (!root.isConnected || root.clientHeight <= 0) return false;
    const rootRect = root.getBoundingClientRect();
    if (rootRect.height <= 0) return false;
    return sentinelRect.top <= rootRect.bottom + preloadMarginPx;
  }

  const viewportHeight = typeof window !== "undefined" ? window.innerHeight : 0;
  if (viewportHeight <= 0) return false;
  return sentinelRect.top <= viewportHeight + preloadMarginPx;
}

/**
 * Shared infinite-scroll sentinel hook for all DesignPod gallery, library, news, and picker views.
 *
 * Solves three chronic failure modes of hand-rolled observers:
 * 1. Callback ref tracks real sentinel mount/unmount across mode toggles, skeletons, and empty states.
 * 2. Post-layout rAF proximity check continues loading when the sentinel stays inside the preload
 *    zone after a page settles (including 0ms prefetched pages that never flip `loadingMore`).
 * 3. Passive scroll listener backs up IntersectionObserver during fast trackpad flicks.
 */
export function useInfiniteScrollSentinel({
  enabled,
  onLoadMore,
  root,
  preloadMarginPx = 720,
  recheckKey,
}: UseInfiniteScrollSentinelOptions): (node: HTMLElement | null) => void {
  const [sentinelEl, setSentinelEl] = useState<HTMLElement | null>(null);
  const sentinelRef = useCallback((node: HTMLElement | null) => {
    setSentinelEl((prev) => (prev === node ? prev : node));
  }, []);

  const onLoadMoreRef = useRef(onLoadMore);
  useLayoutEffect(() => {
    onLoadMoreRef.current = onLoadMore;
  }, [onLoadMore]);

  // Distinguish explicit `root: null` (wait until caller's scroll element mounts)
  // from omitted `root: undefined` (auto-discover scrollable ancestor).
  const hasExplicitRoot = root !== undefined;
  const resolvedRoot = hasExplicitRoot
    ? root
    : sentinelEl && typeof window !== "undefined"
      ? findScrollableAncestor(sentinelEl)
      : null;

  const canObserve = enabled && sentinelEl !== null && (!hasExplicitRoot || resolvedRoot !== null);

  const rafIdRef = useRef<number | null>(null);
  const cancelScheduledCheck = useCallback(() => {
    if (rafIdRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  const scheduleProximityCheck = useCallback(() => {
    if (!canObserve || !sentinelEl || typeof window === "undefined") return;
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      if (!isSentinelWithinPreloadZone(sentinelEl, resolvedRoot, preloadMarginPx)) return;
      onLoadMoreRef.current();
    });
  }, [canObserve, preloadMarginPx, resolvedRoot, sentinelEl]);

  useEffect(() => cancelScheduledCheck, [cancelScheduledCheck]);

  // Primary trigger: IntersectionObserver on the live sentinel element.
  useEffect(() => {
    if (!canObserve || !sentinelEl || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (entry.rootBounds && entry.rootBounds.height <= 0) continue;
          onLoadMoreRef.current();
          return;
        }
      },
      {
        root: resolvedRoot,
        rootMargin: `0px 0px ${preloadMarginPx}px 0px`,
        threshold: 0,
      },
    );
    observer.observe(sentinelEl);
    return () => observer.disconnect();
  }, [canObserve, preloadMarginPx, recheckKey, resolvedRoot, sentinelEl]);

  // Post-layout continuation check: handles tall screens, short rows, and 0ms prefetched pages
  // where the sentinel remains inside the preload margin without re-crossing the boundary.
  useEffect(() => {
    if (!canObserve) {
      cancelScheduledCheck();
      return;
    }
    scheduleProximityCheck();
    return cancelScheduledCheck;
  }, [canObserve, cancelScheduledCheck, recheckKey, scheduleProximityCheck]);

  // Passive scroll fallback so rapid trackpad/wheel flicks never stall between observer ticks.
  const scrollTarget: EventTarget | null = canObserve
    ? (resolvedRoot ?? (typeof window !== "undefined" ? window : null))
    : null;
  useEventListener(scrollTarget, "scroll", scheduleProximityCheck, { passive: true });

  return sentinelRef;
}
