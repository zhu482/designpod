// @vitest-environment jsdom

import type { WebInspirationResponse } from "@designpod/canvas-contracts/inspiration";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const searchSlidesInspirationMock = vi.fn();
const refreshSlidesInspirationMock = vi.fn();
const searchDatavizInspirationMock = vi.fn();
const refreshDatavizInspirationMock = vi.fn();
const searchWebInspirationMock = vi.fn();
const refreshWebInspirationMock = vi.fn();

vi.mock("../../../lib/loom/loom-api-client", () => ({
  loomInspirationApi: {
    searchSlidesInspiration: (...args: unknown[]) => searchSlidesInspirationMock(...args),
    refreshSlidesInspiration: (...args: unknown[]) => refreshSlidesInspirationMock(...args),
    searchDatavizInspiration: (...args: unknown[]) => searchDatavizInspirationMock(...args),
    refreshDatavizInspiration: (...args: unknown[]) => refreshDatavizInspirationMock(...args),
    searchWebInspiration: (...args: unknown[]) => searchWebInspirationMock(...args),
    refreshWebInspiration: (...args: unknown[]) => refreshWebInspirationMock(...args),
    resolveInspirationVideoUrl: (url?: string) => url,
  },
}));

import { GALLERY_CHANNEL_OPTIONS, LoomWebInspirationView } from "./LoomWebInspirationView";

function emptySyncResponse(refreshing: boolean): WebInspirationResponse {
  return {
    items: [],
    total: 0,
    scopeCounts: { all: 0, fullSite: 0, module: 0 },
    platformCounts: { web: 0, mobile: 0 },
    webScopeCounts: { all: 0, fullSite: 0, section: 0, bEnd: 0 },
    carrierCounts: { all: 0, livePage: 0, screenshot: 0 },
    toneCounts: { all: 0, light: 0, dark: 0 },
    fullSiteCategories: [],
    moduleCategories: [],
    categories: [],
    styles: [],
    industries: [],
    sources: [],
    updatedAt: "",
    refreshing,
  };
}

describe("LoomWebInspirationView brand launch sync cache resilience", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    i18n.load("zh-CN", {});
    i18n.activate("zh-CN");
    Element.prototype.scrollTo = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    searchSlidesInspirationMock.mockReset();
    refreshSlidesInspirationMock.mockReset();
    searchDatavizInspirationMock.mockReset();
    refreshDatavizInspirationMock.mockReset();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  it("shows loading while syncing empty dataviz catalog, resets refreshing on unmount, and never deadlocks cache on remount", async () => {
    const onRefreshingChange = vi.fn();
    searchDatavizInspirationMock.mockResolvedValueOnce(emptySyncResponse(true));

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="dataviz"
            searchQuery=""
            sort="random"
            seed={41}
            refreshSignal={0}
            onSwitchChannel={vi.fn()}
            onRefreshingChange={onRefreshingChange}
            onExtractDesignSystem={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });

    expect(host.textContent).toContain("Loading charts & diagrams…");
    expect(host.textContent).not.toContain(
      "No matching charts or diagrams under the current filters.",
    );
    expect(onRefreshingChange).toHaveBeenCalledWith(true);

    // Unmount mid-sync clears refreshing state cleanly
    act(() => {
      root.unmount();
    });
    expect(onRefreshingChange).toHaveBeenLastCalledWith(false);

    // Remount after background sync populated the catalog: must re-query and render items
    searchDatavizInspirationMock.mockResolvedValueOnce({
      ...emptySyncResponse(false),
      total: 1,
      items: [
        {
          id: "dataviz:1",
          title: "Revenue KPI Chart",
          thumbnailUrl: "/api/loom/inspiration/dataviz/image/abc.webp",
          scope: "module",
          carrier: "screenshot",
          liveUrl: "https://example.com",
          category: "KPI 指标卡",
          styles: ["极简"],
          tags: ["kpi"],
          sourceId: "dataviz",
          sourceName: "Dataviz",
          fetchedAt: 1796299200000,
        },
      ],
    });

    root = createRoot(host);
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="dataviz"
            searchQuery=""
            sort="random"
            seed={41}
            refreshSignal={0}
            onSwitchChannel={vi.fn()}
            onRefreshingChange={onRefreshingChange}
            onExtractDesignSystem={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });

    expect(searchDatavizInspirationMock).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("Revenue KPI Chart");
    expect(onRefreshingChange).toHaveBeenLastCalledWith(false);
  });

  it("folds charts & diagrams inside the renamed 演示 channel and toggles between slides and dataviz feeds", async () => {
    expect(GALLERY_CHANNEL_OPTIONS.map((o) => o.id)).toEqual(["visual", "web", "slides", "motion"]);

    searchSlidesInspirationMock.mockResolvedValueOnce({
      ...emptySyncResponse(false),
      total: 1,
      items: [
        {
          id: "slide:1",
          title: "Swiss Editorial Cover",
          thumbnailUrl: "/api/loom/inspiration/slides/image/s1.webp",
          scope: "module",
          carrier: "screenshot",
          liveUrl: "https://example.com/slide",
          category: "\u5c01\u9762 / \u7ae0\u8282\u8fc7\u6e21",
          styles: ["\u56fd\u9645\u745e\u58eb\u7f51\u683c"],
          tags: ["slide"],
          sourceId: "deck",
          sourceName: "Deck",
          fetchedAt: 1796299200000,
        },
      ],
    });
    searchDatavizInspirationMock.mockResolvedValueOnce({
      ...emptySyncResponse(false),
      total: 1,
      items: [
        {
          id: "dataviz:1",
          title: "System Architecture Flow",
          thumbnailUrl: "/api/loom/inspiration/dataviz/image/d1.webp",
          scope: "module",
          carrier: "screenshot",
          liveUrl: "https://example.com/dataviz",
          category: "\u67b6\u6784\u4e0e\u6d41\u7a0b\u56fe",
          styles: ["\u6781\u7b80\u514b\u5236"],
          tags: ["architecture"],
          sourceId: "dataviz",
          sourceName: "Dataviz",
          fetchedAt: 1796299200000,
        },
      ],
    });

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="slides"
            searchQuery=""
            sort="latest"
            seed={42}
            refreshSignal={0}
            onSwitchChannel={vi.fn()}
            onExtractDesignSystem={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });

    expect(host.querySelector('[data-testid="gallery-channel-dataviz"]')).toBeNull();
    const slidesChannelBtn = host.querySelector('[data-testid="gallery-channel-slides"]');
    expect(slidesChannelBtn?.textContent?.trim()).toBe("\u6f14\u793a");
    expect(slidesChannelBtn?.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).toContain("Swiss Editorial Cover");
    expect(searchSlidesInspirationMock).toHaveBeenCalledTimes(1);

    const datavizToggleBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Charts & Diagrams"),
    );
    expect(datavizToggleBtn).toBeDefined();
    await act(async () => {
      datavizToggleBtn?.click();
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });

    expect(searchDatavizInspirationMock).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("System Architecture Flow");
  });

  it("renders App carrier with Desktop/Mobile, 8 App categories, Brand Hue, 8 App Visual Styles, and omits Industry", async () => {
    searchWebInspirationMock.mockReset();
    searchWebInspirationMock.mockResolvedValue({
      ...emptySyncResponse(false),
      total: 1,
      platformCounts: { web: 6046, mobile: 1202 },
      webScopeCounts: { all: 6046, fullSite: 0, section: 5565, bEnd: 481 },
      categories: [
        { value: "AI \u667a\u80fd", count: 263 },
        { value: "\u6548\u7387\u534f\u4f5c", count: 360 },
      ],
      hues: [{ value: "blue", count: 120 }],
      styles: [
        { value: "minimalism", count: 120 },
        { value: "liquid-glass", count: 95 },
        { value: "soft-aurora", count: 80 },
        { value: "precision-ui", count: 70 },
        { value: "tactile-skeuo", count: 60 },
        { value: "editorial", count: 50 },
        { value: "playful-pop", count: 40 },
        { value: "neobrutalism", count: 30 },
      ],
      industries: [{ value: "AI", count: 90 }],
      items: [
        {
          id: "app:1",
          title: "Raycast AI Chat",
          thumbnailUrl: "/api/loom/inspiration/web/image/app1.webp",
          scope: "module",
          platform: "web",
          webScope: "b-end",
          carrier: "screenshot",
          liveUrl: "https://example.com/app",
          category: "AI \u667a\u80fd",
          styles: ["\u6781\u7b80\u4e3b\u4e49"],
          tags: ["ai"],
          sourceId: "appinspo",
          sourceName: "AppInspo",
          fetchedAt: 1796299200000,
        },
      ],
    });

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="web"
            initialPlatform="web"
            initialWebScope="b-end"
            searchQuery=""
            sort="latest"
            seed={42}
            refreshSignal={0}
            onSwitchChannel={vi.fn()}
            onExtractDesignSystem={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });

    expect(host.textContent).toContain("\u754c\u9762\u8f7d\u4f53");
    expect(host.textContent).toContain("\u7ec8\u7aef\u5e73\u53f0");
    expect(host.textContent).toContain("\u5e94\u7528\u5206\u7c7b");
    expect(host.textContent).toContain("AI \u667a\u80fd");
    expect(host.textContent).toContain("Brand Hue");
    expect(host.textContent).toContain("Visual Style");
    expect(host.textContent).toContain("\u6781\u7b80\u4e3b\u4e49");
    expect(host.textContent).toContain("\u6db2\u6001\u73bb\u7483");
    expect(host.textContent).toContain("\u5f25\u6563\u67d4\u5149");
    expect(host.textContent).toContain("\u7cbe\u5bc6\u5de5\u7a0b");
    expect(host.textContent).toContain("\u8f7b\u62df\u7269");
    expect(host.textContent).toContain("\u7eb8\u611f\u7f16\u8f91");
    expect(host.textContent).toContain("\u6ce2\u666e\u649e\u8272");
    expect(host.textContent).toContain("\u65b0\u7c97\u91ce");
    expect(host.textContent).not.toContain("Industry");
    expect(host.textContent).toContain("Raycast AI Chat");

    // Click Liquid Glass style pill and verify style: "liquid-glass" is forwarded
    const liquidGlassBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("\u6db2\u6001\u73bb\u7483"),
    );
    expect(liquidGlassBtn).toBeDefined();
    await act(async () => {
      liquidGlassBtn?.click();
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });
    expect(searchWebInspirationMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        platform: "web",
        webScope: "b-end",
        style: "liquid-glass",
      }),
    );

    // Switch to Mobile platform and verify style: "liquid-glass" is preserved
    const mobileBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("\u79fb\u52a8\u7aef"),
    );
    expect(mobileBtn).toBeDefined();
    await act(async () => {
      mobileBtn?.click();
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });
    expect(searchWebInspirationMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        platform: "mobile",
        style: "liquid-glass",
      }),
    );

    // Click blue brand hue swatch and verify colorHue query param is forwarded
    const blueBtn = host.querySelector('button[aria-label*="Blue"]');
    expect(blueBtn).not.toBeNull();
    await act(async () => {
      (blueBtn as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });
    expect(searchWebInspirationMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        platform: "mobile",
        style: "liquid-glass",
        colorHue: "blue",
      }),
    );
  });

  it("renders Website Section carrier with Page Scope & Visual Style while omitting Industry", async () => {
    searchWebInspirationMock.mockReset();
    searchWebInspirationMock.mockResolvedValue({
      ...emptySyncResponse(false),
      total: 1,
      platformCounts: { web: 6046, mobile: 1202 },
      webScopeCounts: { all: 6046, fullSite: 0, section: 5565, bEnd: 481 },
      categories: [{ value: "Hero \u9996\u5c4f", count: 1057 }],
      styles: [
        { value: "\u6781\u7b80\u514b\u5236", count: 500 },
        { value: "swiss-grid", count: 300 },
      ],
      industries: [{ value: "SaaS", count: 300 }],
      items: [],
    });

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="web"
            initialPlatform="web"
            initialWebScope="section"
            searchQuery=""
            sort="latest"
            seed={42}
            refreshSignal={0}
            onSwitchChannel={vi.fn()}
            onExtractDesignSystem={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });

    expect(host.textContent).toContain("\u754c\u9762\u8f7d\u4f53");
    expect(host.textContent).toContain("Page Scope");
    expect(host.textContent).toContain("\u533a\u5757\u5206\u7c7b");
    expect(host.textContent).toContain("Visual Style");
    expect(host.textContent).toContain("\u6781\u7b80\u514b\u5236");
    expect(host.textContent).toContain("\u745e\u58eb\u7f51\u683c");
    expect(host.textContent).not.toContain("Industry");

    const swissBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("\u745e\u58eb\u7f51\u683c"),
    );
    expect(swissBtn).toBeDefined();
    await act(async () => {
      swissBtn?.click();
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });
    expect(searchWebInspirationMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        platform: "web",
        webScope: "section",
        style: "swiss-grid",
      }),
    );
  });

  it("displays muted tabular asset counts on gallery channels and removes the active black dot", async () => {
    searchSlidesInspirationMock.mockResolvedValue({
      ...emptySyncResponse(false),
      total: 1079,
      items: [],
    });

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="slides"
            channelCounts={{ visual: 13842, web: 7554, slides: 1520 }}
            searchQuery=""
            sort="score"
            seed={7}
            refreshSignal={0}
            onSwitchChannel={vi.fn()}
            onExtractDesignSystem={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await Promise.resolve();
    });

    const visualCount = host.querySelector('[data-testid="gallery-channel-visual-count"]');
    const webCount = host.querySelector('[data-testid="gallery-channel-web-count"]');
    const slidesCount = host.querySelector('[data-testid="gallery-channel-slides-count"]');
    expect(visualCount?.textContent).toBe("13,842");
    expect(webCount?.textContent).toBe("7,554");
    expect(slidesCount?.textContent).toBe("1,520");

    // No obsidian active dot inside the channel switcher tabs
    const slidesTab = host.querySelector('[data-testid="gallery-channel-slides"]');
    expect(slidesTab?.querySelector(".rounded-full.bg-primary")).toBeNull();
  });

  it("stops prefetching and pagination when server reports hasMore=false or capped at browsableTotal", async () => {
    searchWebInspirationMock.mockReset();
    searchWebInspirationMock.mockResolvedValue({
      ...emptySyncResponse(false),
      total: 5491,
      browsableTotal: 360,
      hasMore: false,
      capped: true,
      items: [
        {
          id: "web:capped-1",
          title: "Capped Hero",
          url: "https://example.com",
          thumbnailUrl: "https://assets.bezier.top/web/media/sample.webp",
          sourceId: "mobbin",
          sourceLabel: "Mobbin",
          scope: "module",
          platform: "web",
          webScope: "section",
          carrier: "screenshot",
          category: "Hero 首屏",
          styles: ["极简克制"],
          tags: [],
          score: 9,
        },
      ],
    });

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="web"
            initialPlatform="web"
            initialWebScope="section"
            searchQuery=""
            sort="score"
            seed={9}
            refreshSignal={0}
            onSwitchChannel={vi.fn()}
            onExtractDesignSystem={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      await Promise.resolve();
    });

    expect(searchWebInspirationMock).toHaveBeenCalledTimes(1);
  });

  it("recovers cleanly via retry button when a tail page load fails", async () => {
    const observers: Array<{ callback: IntersectionObserverCallback }> = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          observers.push({ callback });
        }
        observe() {}
        disconnect() {}
      },
    );

    const makeItem = (id: string) => ({
      id,
      title: `Item ${id}`,
      url: "https://example.com",
      thumbnailUrl: "https://assets.bezier.top/web/media/sample.webp",
      sourceId: "mobbin",
      sourceLabel: "Mobbin",
      scope: "module" as const,
      platform: "web" as const,
      webScope: "section" as const,
      carrier: "screenshot" as const,
      category: "Hero 首屏",
      styles: ["极简克制"],
      tags: [],
      score: 9,
    });

    searchWebInspirationMock.mockReset();
    searchWebInspirationMock
      .mockResolvedValueOnce({
        ...emptySyncResponse(false),
        total: 120,
        browsableTotal: 120,
        hasMore: true,
        capped: false,
        items: [makeItem("web:p1")],
      })
      .mockRejectedValueOnce(new Error("transient network error"))
      .mockResolvedValueOnce({
        ...emptySyncResponse(false),
        total: 120,
        browsableTotal: 120,
        hasMore: false,
        capped: false,
        items: [makeItem("web:p2")],
      });

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="web"
            initialPlatform="web"
            initialWebScope="section"
            searchQuery=""
            sort="latest"
            seed={12}
            refreshSignal={0}
            onSwitchChannel={vi.fn()}
            onExtractDesignSystem={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      await Promise.resolve();
    });

    // Trigger page 2 via sentinel intersection (which rejects).
    await act(async () => {
      observers
        .at(-1)
        ?.callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
      await Promise.resolve();
      await Promise.resolve();
    });

    const retryBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Failed to load"),
    );
    expect(retryBtn).toBeDefined();

    // Clicking retry loads page 2 and clears the error button.
    await act(async () => {
      retryBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(searchWebInspirationMock).toHaveBeenCalledTimes(3);
    expect(host.textContent).toContain("Item web:p2");
  });
});
