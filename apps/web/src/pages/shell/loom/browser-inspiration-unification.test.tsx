// @vitest-environment jsdom
import {
  BROWSER_INSPIRATION_CATEGORIES,
  BROWSER_INSPIRATION_SITES,
  BROWSER_QUICK_LAUNCH_SITES,
  BrowserInspirationHome,
} from "@designpod/canvas-host/browser-inspiration";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../../../packages/loom-canvas-host/src/ipc-transport", () => ({
  buildLoomFileUrl: (agentId: string, filePath: string) => `/api/files/${agentId}/${filePath}`,
}));

import { CollectorBrowserTab } from "../../../../../../packages/loom-canvas-host/src/CollectorBrowserTab";
import type { LoomCanvasBackend } from "../../../../../../packages/loom-canvas-host/src/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactNode): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
});

describe("Unified BrowserInspirationHome & mobile-only CollectorBrowserTab", () => {
  it("renders the full 29-site catalog, 8 quick-launch pills, and filters by category", () => {
    const onOpenUrl = vi.fn();
    const host = mount(
      <BrowserInspirationHome variant="full" locale="zh-CN" onOpenUrl={onOpenUrl} />,
    );

    expect(host.textContent).toContain("发现并采集设计灵感");
    expect(host.textContent).toContain("灵感精选");
    expect(host.textContent).toContain(`29 / ${BROWSER_INSPIRATION_SITES.length}`);
    expect(BROWSER_QUICK_LAUNCH_SITES).toHaveLength(8);
    expect(BROWSER_INSPIRATION_CATEGORIES).toHaveLength(7);

    const grid = host.querySelector('[data-testid="browser-inspiration-sites"]');
    expect(grid?.querySelectorAll("button")).toHaveLength(29);

    const fullSitesTab = Array.from(host.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes("整站参考"),
    ) as HTMLButtonElement | undefined;
    expect(fullSitesTab).toBeTruthy();

    act(() => {
      fullSitesTab!.click();
    });
    expect(grid?.querySelectorAll("button")).toHaveLength(6);

    const landBookBtn = Array.from(grid!.querySelectorAll("button")).find((el) =>
      el.textContent?.includes("Land-book"),
    );
    expect(landBookBtn).toBeTruthy();

    act(() => {
      landBookBtn!.click();
    });
    expect(onOpenUrl).toHaveBeenCalledWith("https://land-book.com");
  });

  it("renders unified compact inspiration home in CollectorBrowserTab without desktop toggle and locks mobile mode", async () => {
    const navigate = vi.fn(async (input: { action: string; url?: string; mode?: string }) => ({
      url: input.url ?? "",
      title: "Land-book",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      viewportMode: "mobile" as const,
      loadError: null,
    }));

    const backend = {
      collectorBrowserGetState: vi.fn(async () => ({
        url: "",
        title: "",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        viewportMode: "mobile" as const,
        loadError: null,
      })),
      collectorBrowserNavigate: navigate,
      collectorBrowserSetBounds: vi.fn(async () => ({
        url: "",
        title: "",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        viewportMode: "mobile" as const,
        loadError: null,
      })),
      openExternalUrl: vi.fn(async () => undefined),
    } as unknown as LoomCanvasBackend;

    const host = mount(
      <CollectorBrowserTab
        active
        agentId="agent-1"
        locale="zh-CN"
        backend={backend}
        files={[]}
        onNotice={vi.fn()}
        onAddFileToCanvas={vi.fn()}
      />,
    );

    // Unified homepage renders the shared 29-site inspiration home
    expect(host.querySelector('[data-testid="loom-collector-home"]')).toBeTruthy();
    expect(host.textContent).toContain("发现并采集设计灵感");
    const grid = host.querySelector('[data-testid="browser-inspiration-sites"]');
    expect(grid?.querySelectorAll("button")).toHaveLength(29);

    // Desktop/mobile switcher button must not exist (collector is strictly mobile-only)
    expect(host.querySelector('[aria-label="切换为桌面视图"]')).toBeNull();
    expect(host.querySelector('[aria-label="切换为手机视图"]')).toBeNull();

    // Clicking a curated site navigates with mode: "mobile"
    const landBookBtn = Array.from(grid!.querySelectorAll("button")).find((el) =>
      el.textContent?.includes("Land-book"),
    );
    expect(landBookBtn).toBeTruthy();
    await act(async () => {
      landBookBtn!.click();
    });

    expect(navigate).toHaveBeenCalledWith({
      action: "load",
      url: "https://land-book.com",
      mode: "mobile",
    });
  });
});
