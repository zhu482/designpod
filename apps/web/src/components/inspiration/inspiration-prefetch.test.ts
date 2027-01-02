import { deferred } from "@designpod/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeAlignedGridTailCount } from "./InspirationLoadingPrimitives";
import {
  __resetPreloadSchedulerForTests,
  PrefetchPageBuffer,
  resolveAmbientPlaceholderStyle,
  trackPriorityImageLoad,
  warmImageUrls,
} from "./inspiration-prefetch";

describe("PrefetchPageBuffer", () => {
  it("reuses an in-flight prefetch without issuing a duplicate request", async () => {
    const buffer = new PrefetchPageBuffer<{ items: string[] }>();
    const pending = deferred<{ items: string[] }>();
    const fetcher = vi.fn(() => pending.promise);

    buffer.prefetch("q1", "cursor-2", fetcher, { force: true });
    expect(fetcher).toHaveBeenCalledTimes(1);

    const consumedPromise = buffer.consumeOrFetch("q1", "cursor-2", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    pending.resolve({ items: ["a", "b"] });
    await expect(consumedPromise).resolves.toEqual({ items: ["a", "b"] });
  });

  it("marks ready after prefetch resolves and serves immediately on consume", async () => {
    const buffer = new PrefetchPageBuffer<number>();
    const onResolved = vi.fn();

    buffer.prefetch("q1", "36", async () => 42, { force: true, onResolved });
    await vi.waitFor(() => {
      expect(buffer.hasReady("q1", "36")).toBe(true);
    });
    expect(onResolved).toHaveBeenCalledWith(42);

    const fallbackFetcher = vi.fn(async () => 99);
    const value = await buffer.consumeOrFetch("q1", "36", fallbackFetcher);
    expect(value).toBe(42);
    expect(fallbackFetcher).not.toHaveBeenCalled();
  });

  it("drops stale prefetched results after clear()", async () => {
    const buffer = new PrefetchPageBuffer<string>();
    const pending = deferred<string>();
    const onResolved = vi.fn();

    buffer.prefetch("q1", "p2", () => pending.promise, { force: true, onResolved });
    buffer.clear();
    pending.resolve("stale");
    await Promise.resolve();

    expect(buffer.hasReady("q1", "p2")).toBe(false);
    expect(onResolved).not.toHaveBeenCalled();
  });
});

describe("resolveAmbientPlaceholderStyle", () => {
  it("mixes safe dominant colors with theme muted surface and rejects unsafe input", () => {
    expect(resolveAmbientPlaceholderStyle("#3a7bd5")?.backgroundColor).toContain(
      "color-mix(in srgb, #3a7bd5 18%, var(--muted))",
    );
    expect(resolveAmbientPlaceholderStyle(undefined, "blue")?.backgroundColor).toContain("oklch(");
    expect(resolveAmbientPlaceholderStyle("url(javascript:alert(1))")).toBeUndefined();
  });
});

describe("warmImageUrls scheduler", () => {
  const originalImage = globalThis.Image;

  afterEach(() => {
    __resetPreloadSchedulerForTests();
    globalThis.Image = originalImage;
    vi.restoreAllMocks();
  });

  function installMockImage() {
    const created: Array<{
      src: string;
      onload: (() => void) | null;
      onerror: (() => void) | null;
    }> = [];
    class MockImage {
      decoding = "";
      referrerPolicy = "";
      fetchPriority = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = "";
      get src() {
        return this._src;
      }
      set src(value: string) {
        this._src = value;
        created.push(this);
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;
    return created;
  }

  it("caps concurrent background preloads at 6 and drains queued items as slots free", () => {
    const created = installMockImage();
    warmImageUrls(
      [
        "https://assets.bezier.top/1.webp",
        "https://assets.bezier.top/2.webp",
        "https://assets.bezier.top/3.webp",
        "https://assets.bezier.top/4.webp",
        "https://assets.bezier.top/5.webp",
        "https://assets.bezier.top/6.webp",
        "https://assets.bezier.top/7.webp",
        "https://assets.bezier.top/8.webp",
      ],
      { force: true },
    );

    expect(created.map((img) => img.src)).toEqual([
      "https://assets.bezier.top/1.webp",
      "https://assets.bezier.top/2.webp",
      "https://assets.bezier.top/3.webp",
      "https://assets.bezier.top/4.webp",
      "https://assets.bezier.top/5.webp",
      "https://assets.bezier.top/6.webp",
    ]);

    created[0]!.onload?.();
    expect(created.map((img) => img.src)).toEqual([
      "https://assets.bezier.top/1.webp",
      "https://assets.bezier.top/2.webp",
      "https://assets.bezier.top/3.webp",
      "https://assets.bezier.top/4.webp",
      "https://assets.bezier.top/5.webp",
      "https://assets.bezier.top/6.webp",
      "https://assets.bezier.top/7.webp",
    ]);

    created[1]!.onload?.();
    expect(created).toHaveLength(8);
  });

  it("yields background preloads while above-the-fold priority images are active and skips cancelled items", () => {
    const created = installMockImage();
    const release = trackPriorityImageLoad();
    const cancel = warmImageUrls(
      ["https://assets.bezier.top/a.webp", "https://assets.bezier.top/b.webp"],
      { force: true },
    );

    expect(created).toHaveLength(0);
    cancel();
    release();

    // Cancelled batch must not start even after priority gate clears
    warmImageUrls(["https://assets.bezier.top/c.webp"], { force: true });
    expect(created.map((img) => img.src)).toEqual(["https://assets.bezier.top/c.webp"]);
  });
});

describe("computeAlignedGridTailCount", () => {
  it("completes partial rows cleanly and adds a full row when already aligned", () => {
    expect(computeAlignedGridTailCount(36, 3)).toBe(3);
    expect(computeAlignedGridTailCount(37, 3)).toBe(2);
    expect(computeAlignedGridTailCount(38, 3)).toBe(1);
    expect(computeAlignedGridTailCount(36, 4)).toBe(4);
    expect(computeAlignedGridTailCount(37, 4)).toBe(3);
    expect(computeAlignedGridTailCount(0, 3)).toBe(3);
  });
});
