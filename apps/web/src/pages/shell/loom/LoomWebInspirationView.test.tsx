// @vitest-environment jsdom
import type { WebInspirationResponse } from "@loom/contracts/inspiration";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const searchBrandInspirationMock = vi.fn();
const refreshBrandInspirationMock = vi.fn();

const stableT = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce(
    (acc, part, idx) => acc + part + (idx < values.length ? String(values[idx]) : ""),
    "",
  );

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: stableT,
    i18n: {
      locale: "zh-CN",
      _: (desc: string | { id?: string; message?: string }) =>
        typeof desc === "string" ? desc : (desc.message ?? desc.id ?? ""),
    },
  }),
}));

vi.mock("../../../lib/loom/loom-api-client", () => ({
  loomInspirationApi: {
    searchBrandInspiration: (...args: unknown[]) => searchBrandInspirationMock(...args),
    refreshBrandInspiration: (...args: unknown[]) => refreshBrandInspirationMock(...args),
    searchWebInspiration: vi.fn(),
    refreshWebInspiration: vi.fn(),
    resolveInspirationVideoUrl: (url?: string) => url,
  },
}));

import { LoomWebInspirationView } from "./LoomWebInspirationView";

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
        <LoomWebInspirationView
          mode="brand"
          searchQuery=""
          sort="latest"
          seed={42}
          refreshSignal={0}
          onSwitchChannel={vi.fn()}
          onRefreshingChange={onRefreshingChange}
          onExtractDesignSystem={vi.fn()}
        />,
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
        <LoomWebInspirationView
          mode="brand"
          searchQuery=""
          sort="latest"
          seed={42}
          refreshSignal={0}
          onSwitchChannel={vi.fn()}
          onRefreshingChange={onRefreshingChange}
          onExtractDesignSystem={vi.fn()}
        />,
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
});
