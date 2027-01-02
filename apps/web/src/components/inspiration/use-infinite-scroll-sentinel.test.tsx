// @vitest-environment jsdom
import { act, useCallback, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useInfiniteScrollSentinel } from "./use-infinite-scroll-sentinel";

interface ObserverRecord {
  readonly callback: IntersectionObserverCallback;
  readonly options: IntersectionObserverInit | undefined;
  observed: Element[];
  disconnected: boolean;
}

describe("useInfiniteScrollSentinel", () => {
  let host: HTMLDivElement;
  let root: Root;
  let observers: ObserverRecord[];

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    observers = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private readonly rec: ObserverRecord;
        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          this.rec = { callback, options, observed: [], disconnected: false };
          observers.push(this.rec);
        }
        observe(el: Element) {
          this.rec.observed.push(el);
        }
        disconnect() {
          this.rec.disconnected = true;
        }
        unobserve() {}
      },
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  it("re-attaches automatically when the sentinel unmounts and remounts across mode switches", () => {
    const onLoadMore = vi.fn();
    let setInfiniteMode!: (next: boolean) => void;

    function Harness() {
      const [infinite, setInfinite] = useState(true);
      const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
      setInfiniteMode = setInfinite;
      const sentinelRef = useInfiniteScrollSentinel({
        enabled: !infinite,
        onLoadMore,
        root: scrollEl,
        preloadMarginPx: 900,
      });

      return (
        <main ref={setScrollEl}>
          {infinite ? <div>infinite-wall</div> : <div ref={sentinelRef}>sentinel</div>}
        </main>
      );
    }

    act(() => {
      root.render(<Harness />);
    });
    expect(observers).toHaveLength(0);

    // Switch back from Infinite Wall to Masonry: sentinel mounts and observer must attach immediately.
    act(() => {
      setInfiniteMode(false);
    });
    expect(observers).toHaveLength(1);
    expect(observers[0]?.observed).toHaveLength(1);

    act(() => {
      observers[0]?.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("continues loading via post-layout proximity check when sentinel stays inside the preload zone", () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const onLoadMore = vi.fn();
    let bumpItems!: () => void;

    function Harness() {
      const [count, setCount] = useState(36);
      const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
      bumpItems = useCallback(() => setCount((c) => c + 36), []);
      const sentinelRef = useInfiniteScrollSentinel({
        enabled: true,
        onLoadMore,
        root: scrollEl,
        preloadMarginPx: 480,
        recheckKey: count,
      });

      const attachScroll = useCallback((el: HTMLElement | null) => {
        if (el) {
          Object.defineProperty(el, "clientHeight", { configurable: true, value: 900 });
          el.getBoundingClientRect = () =>
            ({
              top: 0,
              bottom: 900,
              left: 0,
              right: 1200,
              width: 1200,
              height: 900,
            }) as DOMRect;
        }
        setScrollEl(el);
      }, []);

      const attachSentinel = useCallback(
        (el: HTMLElement | null) => {
          if (el) {
            el.getBoundingClientRect = () =>
              ({
                top: 1100,
                bottom: 1132,
                left: 0,
                right: 1200,
                width: 1200,
                height: 32,
              }) as DOMRect;
          }
          sentinelRef(el);
        },
        [sentinelRef],
      );

      return (
        <main ref={attachScroll}>
          <div ref={attachSentinel} />
        </main>
      );
    }

    act(() => {
      root.render(<Harness />);
    });
    act(() => {
      while (rafQueue.length > 0) rafQueue.shift()?.(0);
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    // Simulate a 0ms prefetched page increasing item count while sentinel remains within 480px.
    act(() => {
      bumpItems();
    });
    act(() => {
      while (rafQueue.length > 0) rafQueue.shift()?.(16);
    });
    expect(onLoadMore).toHaveBeenCalledTimes(2);
  });

  it("ignores collapsed hidden-tab observer entries with zero rootBounds height", () => {
    const onLoadMore = vi.fn();

    function Harness() {
      const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
      const sentinelRef = useInfiniteScrollSentinel({
        enabled: true,
        onLoadMore,
        root: scrollEl,
      });
      return (
        <main ref={setScrollEl}>
          <div ref={sentinelRef} />
        </main>
      );
    }

    act(() => {
      root.render(<Harness />);
    });
    expect(observers).toHaveLength(1);

    act(() => {
      observers[0]?.callback(
        [
          {
            isIntersecting: true,
            rootBounds: { height: 0, width: 0 } as DOMRectReadOnly,
          } as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver,
      );
    });
    expect(onLoadMore).not.toHaveBeenCalled();
  });
});
