import { deferred } from "@designpod/core/test-async";
import { describe, expect, it, vi } from "vitest";
import { PrefetchPageBuffer, resolveAmbientPlaceholderStyle } from "./inspiration-prefetch";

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
