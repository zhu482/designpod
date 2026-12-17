// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deriveServerHtmlThumbnailUrl,
  requestStaticHtmlThumbnail,
  StaticHtmlThumb,
} from "./html-thumbnail";

describe("html-thumbnail client priority queue and StaticHtmlThumb deferred prewarm", () => {
  let hostEl: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    hostEl = document.createElement("div");
    document.body.appendChild(hostEl);
    root = createRoot(hostEl);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    hostEl?.remove();
    hostEl = null;
    root = null;
    delete (window as unknown as { odbDesktop?: unknown }).odbDesktop;
    vi.restoreAllMocks();
  });

  it("prioritizes high over low requests and cancels aborted queued low tasks without calling captureHtml", async () => {
    const captureOrder: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstHeld = false;

    const captureHtml = vi.fn(async (input: { url?: string; priority?: "high" | "low" }) => {
      const url = input.url ?? "";
      captureOrder.push(`${input.priority ?? "unset"}:${url.split("/").pop()}`);
      if (!firstHeld) {
        firstHeld = true;
        await firstGate;
      }
      return { ok: true, dataUrl: `data:image/jpeg;base64,ZmFrZQ==` };
    });

    (
      window as unknown as { odbDesktop: { thumbnail: { captureHtml: typeof captureHtml } } }
    ).odbDesktop = {
      thumbnail: { captureHtml },
    };

    const p1 = requestStaticHtmlThumbnail({
      cacheKey: "q-1",
      sourceUrl: "/api/loom/files/agent/a/outputs/pages/first.html",
      priority: "low",
    });

    const pLow = requestStaticHtmlThumbnail({
      cacheKey: "q-low",
      sourceUrl: "/api/loom/files/agent/a/outputs/pages/low.html",
      priority: "low",
    });

    const abortController = new AbortController();
    const pAborted = requestStaticHtmlThumbnail({
      cacheKey: "q-abort",
      sourceUrl: "/api/loom/files/agent/a/outputs/pages/aborted.html",
      priority: "low",
      signal: abortController.signal,
    });

    const pHigh = requestStaticHtmlThumbnail({
      cacheKey: "q-high",
      sourceUrl: "/api/loom/files/agent/a/outputs/pages/high.html",
      priority: "high",
    });

    // Abort q-abort while q-1 is still holding the bridge queue.
    abortController.abort();
    expect(await pAborted).toBeNull();

    releaseFirst();
    const [r1, rLow, rHigh] = await Promise.all([p1, pLow, pHigh]);
    expect(r1).toContain("data:image/jpeg");
    expect(rLow).toContain("data:image/jpeg");
    expect(rHigh).toContain("data:image/jpeg");

    // High preempted low, and aborted task never invoked captureHtml.
    expect(captureOrder).toEqual(["low:first.html", "high:high.html", "low:low.html"]);
  });

  it("StaticHtmlThumb with deferServerRender=true notifies prewarm coordinator instead of requesting /thumbnails/render, then renders cachedThumbnailUrl immediately", async () => {
    const onNeedVisiblePrewarm = vi.fn();
    const originalIo = globalThis.IntersectionObserver;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly cb: IntersectionObserverCallback) {}
        observe() {
          this.cb(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
        }
        disconnect() {}
        unobserve() {}
        takeRecords() {
          return [];
        }
        readonly root = null;
        readonly rootMargin = "0px";
        readonly thresholds = [];
      },
    );

    try {
      await act(async () => {
        root?.render(
          <StaticHtmlThumb
            cacheKey="ws:bot:outputs/pages/deferred.html@100"
            sourceUrl="/api/loom/files/agent/bot/outputs/pages/deferred.html?v=100"
            deferServerRender={true}
            onNeedVisiblePrewarm={onNeedVisiblePrewarm}
            fallback={<span data-testid="thumb-fallback">HTML</span>}
          />,
        );
      });

      expect(onNeedVisiblePrewarm).toHaveBeenCalledTimes(1);
      expect(hostEl?.querySelector("img")).toBeNull();
      expect(hostEl?.querySelector('[data-testid="thumb-fallback"]')).not.toBeNull();

      // Once coordinator resolves cachedThumbnailUrl, <img> paints immediately.
      await act(async () => {
        root?.render(
          <StaticHtmlThumb
            cacheKey="ws:bot:outputs/pages/deferred.html@100"
            sourceUrl="/api/loom/files/agent/bot/outputs/pages/deferred.html?v=100"
            cachedThumbnailUrl="/api/loom/agents/bot/thumbnails/abcdef0123456789-100.jpg"
            deferServerRender={true}
            onNeedVisiblePrewarm={onNeedVisiblePrewarm}
            fallback={<span data-testid="thumb-fallback">HTML</span>}
          />,
        );
      });

      const img = hostEl?.querySelector("img");
      expect(img).not.toBeNull();
      expect(img?.getAttribute("src")).toBe(
        "/api/loom/agents/bot/thumbnails/abcdef0123456789-100.jpg",
      );
    } finally {
      if (originalIo) vi.stubGlobal("IntersectionObserver", originalIo);
      else Reflect.deleteProperty(globalThis, "IntersectionObserver");
    }
  });

  it("deriveServerHtmlThumbnailUrl preserves the space prefix from space-scoped HTML file URLs", () => {
    expect(
      deriveServerHtmlThumbnailUrl(
        "/api/loom/spaces/space-team/files/agent/bot-1/outputs/pages/demo.html?v=42",
      ),
    ).toBe(
      "/api/loom/spaces/space-team/agents/bot-1/thumbnails/render?path=outputs%2Fpages%2Fdemo.html&mode=hero&w=1280&rev=42",
    );
  });
});
