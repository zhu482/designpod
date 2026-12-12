// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { WebInspirationResponse } from "@designpod/canvas-contracts/inspiration";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const searchBrandInspirationMock = vi.fn();
const refreshBrandInspirationMock = vi.fn();
const searchSlidesInspirationMock = vi.fn();
const refreshSlidesInspirationMock = vi.fn();
const searchDatavizInspirationMock = vi.fn();
const refreshDatavizInspirationMock = vi.fn();

vi.mock("../../../lib/loom/loom-api-client", () => ({
  loomInspirationApi: {
    searchBrandInspiration: (...args: unknown[]) => searchBrandInspirationMock(...args),
    refreshBrandInspiration: (...args: unknown[]) => refreshBrandInspirationMock(...args),
    searchSlidesInspiration: (...args: unknown[]) => searchSlidesInspirationMock(...args),
    refreshSlidesInspiration: (...args: unknown[]) => refreshSlidesInspirationMock(...args),
    searchDatavizInspiration: (...args: unknown[]) => searchDatavizInspirationMock(...args),
    refreshDatavizInspiration: (...args: unknown[]) => refreshDatavizInspirationMock(...args),
    searchWebInspiration: vi.fn(),
    refreshWebInspiration: vi.fn(),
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
    searchBrandInspirationMock.mockReset();
    refreshBrandInspirationMock.mockReset();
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

  it("shows loading while syncing empty brand catalog, resets refreshing on unmount, and never deadlocks cache on remount", async () => {
    const onRefreshingChange = vi.fn();
    searchBrandInspirationMock.mockResolvedValueOnce(emptySyncResponse(true));

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="brand"
            searchQuery=""
            sort="latest"
            seed={42}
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

    expect(host.textContent).toContain("Loading brand launch inspiration…");
    expect(host.textContent).not.toContain(
      "No matching brand launch items under the current filters.",
    );
    expect(onRefreshingChange).toHaveBeenCalledWith(true);

    // Unmount mid-sync clears refreshing state cleanly
    act(() => {
      root.unmount();
    });
    expect(onRefreshingChange).toHaveBeenLastCalledWith(false);

    // Remount after background sync populated the catalog: must re-query and render items
    searchBrandInspirationMock.mockResolvedValueOnce({
      ...emptySyncResponse(false),
      total: 1,
      items: [
        {
          id: "brand:posts:1",
          title: "FLUX 3.1 Image",
          thumbnailUrl: "/api/loom/inspiration/brand/image/abc.webp",
          scope: "module",
          carrier: "screenshot",
          liveUrl: "https://bfl.ai",
          category: "新品与功能发布",
          styles: ["创意动效"],
          tags: ["ai"],
          sourceId: "posts-design",
          sourceName: "Posts.design",
          fetchedAt: 1796299200000,
        },
      ],
    });

    root = createRoot(host);
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomWebInspirationView
            mode="brand"
            searchQuery=""
            sort="latest"
            seed={42}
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

    expect(searchBrandInspirationMock).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("FLUX 3.1 Image");
    expect(onRefreshingChange).toHaveBeenLastCalledWith(false);
  });

  it("folds charts & diagrams inside the renamed 演示 channel and toggles between slides and dataviz feeds", async () => {
    expect(GALLERY_CHANNEL_OPTIONS.map((o) => o.id)).toEqual(["visual", "web", "brand", "slides"]);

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
});
