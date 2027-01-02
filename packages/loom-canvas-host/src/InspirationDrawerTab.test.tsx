// @vitest-environment jsdom
import type { InspirationCanvasDragPayload } from "@designpod/canvas-contracts";
import { INSPIRATION_DRAG_MIME, INSPIRATION_DROP_EVENT } from "@designpod/canvas-contracts";
import type { DesignSystemAsset, DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type { WebInspirationResponse } from "@designpod/canvas-contracts/inspiration";
import { act, StrictMode } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./whiteboard", () => ({
  isReasoningFilePath: (p: string) => /\.(?:reasoning|sketch)\.json$/i.test(p),
  parseReasoningFileEnvelope: () => null,
  REASONING_PREVIEW_VERSION: 1,
  renderWhiteboardEnvelopeFallbackDataUrl: () => null,
}));

import { distributeMasonryColumns, registerInspirationDropListener } from "./InspirationDrawerTab";
import { ProjectFilesDrawer } from "./ProjectFilesDrawer";
import type { LoomCanvasBackend } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 10));
  });
}

function createMockBackend(overrides: Partial<LoomCanvasBackend> = {}): LoomCanvasBackend {
  const sampleDs: DesignSystemAssetSummary = {
    id: "ds-ethereal",
    name: "Ethereal Mist",
    description: "Light frosted workspace design system",
    source: "preset",
    modality: "preset",
    density: "comfortable",
    confidence: 0.98,
    tags: ["minimal", "light"],
    isPreset: true,
    currentVersionId: "v1",
    versionCount: 1,
    previewSwatches: [{ key: "primary", label: "Obsidian", value: "#141518" }],
    previewTheme: {
      isDark: false,
      background: "#f8f9fb",
      surface: "#ffffff",
      ink: "#141518",
      mutedInk: "#6b7280",
      primary: "#141518",
      onPrimary: "#ffffff",
      border: "#e5e7eb",
      dots: ["#141518", "#6b7280", "#f8f9fb"],
    },
    materialArchetype: "glass-minimal",
    auditScore: 98,
    auditPassed: true,
    displayFont: "Inter",
    bodyFont: "Inter",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };

  return {
    getCanvasState: vi.fn(async () => ({ state: {}, revision: 1 })),
    getCanvasRevision: vi.fn(async () => ({ revision: 1 })),
    patchCanvasState: vi.fn(async () => ({ state: {}, revision: 2 })),
    statFile: vi.fn(async () => ({ exists: false, size: 0, mtimeMs: 0 })),
    listFiles: vi.fn(async () => []),
    readTextFile: vi.fn(async () => ({ content: "", size: 0 })),
    writeFile: vi.fn(async () => ({
      path: "test.txt",
      size: 0,
      mtimeMs: 1,
      mimeType: "text/plain",
    })),
    deleteFile: vi.fn(async () => undefined),
    openExternalUrl: vi.fn(async () => undefined),
    listPersonalAssets: vi.fn(async () => ({ assets: [], spaces: [] })),
    collectorBrowserNavigate: vi.fn(async () => ({
      url: "",
      title: "",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      viewportMode: "desktop" as const,
    })),
    collectorBrowserSetBounds: vi.fn(async () => ({
      url: "",
      title: "",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      viewportMode: "desktop" as const,
    })),
    getInspirationCapabilities: vi.fn(async () => ({ ok: true, visualGalleryEnabled: true })),
    searchInspirationGallery: vi.fn(async () => ({
      items: [
        {
          id: "vis-1",
          source: "sref-archive",
          url: "https://example.com/vis-1",
          title: "极简建筑光影",
          prompt: "minimalist architectural shadow",
          model: "midjourney",
          tags: ["architecture"],
          thumbnailUrl: "loom-file://gallery-thumb/vis-1.webp",
          author: null,
          aspect: "3:4",
          purpose: "场景·空间",
          style: "摄影写实",
        },
      ],
      nextCursor: null,
      totalCount: 1,
    })),
    getInspirationGalleryFacets: vi.fn(async () => ({
      sources: [],
      models: [],
      tags: [],
      purposes: [{ value: "场景·空间", count: 1 }],
      styles: [{ value: "摄影写实", count: 1 }],
    })),
    searchWebInspiration: vi.fn(
      async (): Promise<WebInspirationResponse> => ({
        items: [
          {
            id: "web-1",
            title: "Linear Landing",
            thumbnailUrl: "https://example.com/web-1.webp",
            scope: "full-site",
            carrier: "live-page",
            liveUrl: "https://linear.app",
            category: "SaaS 工具",
            styles: ["暗黑科技"],
            tags: ["saas"],
            sourceId: "godly",
            sourceName: "Godly",
            fetchedAt: 1,
          },
        ],
        total: 1,
        scopeCounts: { all: 1, fullSite: 1, module: 0 },
        carrierCounts: { all: 1, livePage: 1, screenshot: 0 },
        fullSiteCategories: [{ value: "SaaS 工具", count: 1 }],
        moduleCategories: [],
        styles: [{ value: "暗黑科技", count: 1 }],
        sources: [],
        updatedAt: null,
        refreshing: false,
      }),
    ),
    listDesignSystems: vi.fn(async () => [sampleDs]),
    getDesignSystem: vi.fn(
      async (id) =>
        ({
          id,
          name: "Ethereal Mist",
          description: "Light frosted workspace design system",
          source: "preset",
          modality: "preset",
          density: "comfortable",
          confidence: 0.98,
          tags: ["minimal"],
          isPreset: true,
          currentVersionId: "v1",
          versionCount: 1,
          versions: [],
          markdown: "# Ethereal Mist\n",
          tokensCss: ":root {}",
        }) as unknown as DesignSystemAsset,
    ),
    addInspirationToCanvas: vi.fn(async () => ({
      cardId: "insp-img-1",
      cardKind: "image" as const,
      relPath: "assets/insp-1.webp",
      src: "/api/loom/files/agent/agent-1/assets/insp-1.webp",
    })),
    resolveInspirationImageUrl: (raw) => (raw ? `/proxy?u=${encodeURIComponent(raw)}` : ""),
    resolveInspirationVideoUrl: (raw) => (raw ? `/video?u=${encodeURIComponent(raw)}` : undefined),
    ...overrides,
  };
}

describe("ProjectFilesDrawer + InspirationDrawerTab", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders 灵感 tab directly before 采集 with all 4 channels and full-hub button", async () => {
    const backend = createMockBackend();
    const onOpenInspiration = vi.fn();
    await act(async () => {
      root.render(
        <ProjectFilesDrawer
          open
          agentId="agent-1"
          projectId="default"
          locale="zh-CN"
          backend={backend}
          width={320}
          onWidthChange={vi.fn()}
          onClose={vi.fn()}
          onOpenInspiration={onOpenInspiration}
        />,
      );
    });
    await flushMicrotasks();

    const tabs = Array.from(container.querySelectorAll('.loom-assets-seg-tabs [role="tab"]')).map(
      (el) => el.textContent?.trim(),
    );
    expect(tabs).toEqual(["画布", "资料库", "灵感", "采集"]);

    const inspireTabBtn = Array.from(
      container.querySelectorAll('.loom-assets-seg-tabs [role="tab"]'),
    ).find((el) => el.textContent?.trim() === "灵感") as HTMLButtonElement;
    await act(async () => {
      inspireTabBtn.click();
    });
    await flushMicrotasks();

    expect(container.querySelector('[data-testid="loom-inspiration-drawer-tab"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="inspiration-channel-visual"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="inspiration-channel-web"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="inspiration-channel-brand"]')).toBeNull();
    expect(container.querySelector('[data-testid="inspiration-channel-design-system"]')).toBeNull();

    const openFullBtn = container.querySelector(
      'button[title="打开完整灵感库"]',
    ) as HTMLButtonElement | null;
    expect(openFullBtn).not.toBeNull();
    act(() => {
      openFullBtn?.click();
    });
    expect(onOpenInspiration).toHaveBeenCalledTimes(1);
  });

  it("stages a real style file in chat, never publishes context for rejected or unreadable images", async () => {
    const original = "https://example.invalid/original.png";
    const image = {
      base64:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      contentType: "image/png",
    };
    const read = vi.fn(async () => image);
    const backend = createMockBackend({
      getInspirationOriginalUrl: async () => original,
      fetchInspirationOriginalImage: read,
      writeFile: vi.fn(async ({ path }: { path: string }) => ({
        path,
        size: 68,
        mtimeMs: 1,
        mimeType: "image/png",
      })),
    });
    const attach = vi.fn(async (_files: File[]) => {});
    const context = vi.fn();
    const notices = vi.fn();
    window.addEventListener("loom:toast", notices);
    window.addEventListener("loom:stage-composer-context", context);
    try {
      await act(async () => {
        root.render(
          <ProjectFilesDrawer
            open
            agentId="agent-1"
            projectId="default"
            locale="zh-CN"
            backend={backend}
            width={320}
            onWidthChange={vi.fn()}
            onClose={vi.fn()}
            onStageChatAttachments={attach}
          />,
        );
      });
      await flushMicrotasks();
      const tab = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.loom-assets-seg-tabs [role="tab"]'),
      ).find((el) => el.textContent?.trim() === "灵感")!;
      await act(async () => tab.click());
      await flushMicrotasks();
      async function cite() {
        const btn = container.querySelector<HTMLButtonElement>(
          '[data-testid="inspiration-card-vis-1"] [aria-label="引用给 AI"]',
        )!;
        await act(async () => btn.click());
        await flushMicrotasks();
      }
      await cite();
      expect(read).toHaveBeenCalledWith(expect.objectContaining({ url: original }));
      expect(attach.mock.calls[0]?.[0][0]?.size).toBeGreaterThan(0);
      expect(backend.writeFile).toHaveBeenCalledWith(
        expect.objectContaining({ base64: image.base64, agentId: "agent-1" }),
      );
      expect(backend.addInspirationToCanvas).not.toHaveBeenCalled();
      const ctx = context.mock.calls[0]![0].detail.hiddenContext;
      expect(ctx).toContain(`inputs/references/${attach.mock.calls[0]![0][0]!.name}`);
      expect(ctx).toContain("reference_roles 为 style");
      attach.mockRejectedValueOnce(new Error("full"));
      await cite();
      expect(notices.mock.calls.at(-1)?.[0].detail).toMatchObject({
        tone: "error",
        message: expect.stringContaining("请重试"),
      });
      read.mockRejectedValue(new Error("offline"));
      await cite();
      expect(context).toHaveBeenCalledTimes(1);
      expect(attach).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("loom:stage-composer-context", context);
      window.removeEventListener("loom:toast", notices);
    }
  });

  it("clicking a visual inspiration card adds it to canvas and dispatches locate + refresh events", async () => {
    const backend = createMockBackend();
    const onFilesMutated = vi.fn();
    const locateSpy = vi.fn();
    const refreshSpy = vi.fn();
    const onLocate = (e: Event) => locateSpy((e as CustomEvent).detail);
    const onRefresh = () => refreshSpy();
    window.addEventListener("loom:locate-canvas-node", onLocate);
    window.addEventListener("loom:canvas-refresh-now", onRefresh);

    try {
      await act(async () => {
        root.render(
          <ProjectFilesDrawer
            open
            agentId="agent-1"
            projectId="proj-1"
            locale="zh-CN"
            backend={backend}
            width={320}
            onWidthChange={vi.fn()}
            onClose={vi.fn()}
            onFilesMutated={onFilesMutated}
          />,
        );
      });
      await flushMicrotasks();

      const inspireTabBtn = Array.from(
        container.querySelectorAll('.loom-assets-seg-tabs [role="tab"]'),
      ).find((el) => el.textContent?.trim() === "灵感") as HTMLButtonElement;
      await act(async () => {
        inspireTabBtn.click();
      });
      await flushMicrotasks();

      const card = container.querySelector('[data-testid="inspiration-card-vis-1"]') as HTMLElement;
      expect(card).not.toBeNull();

      // Verify drag payload population
      const dataStore = new Map<string, string>();
      const dragEvent = new Event("dragstart", { bubbles: true, cancelable: true }) as Event & {
        dataTransfer: DataTransfer;
      };
      Object.defineProperty(dragEvent, "dataTransfer", {
        value: {
          effectAllowed: "none",
          setData: (type: string, value: string) => dataStore.set(type, value),
          getData: (type: string) => dataStore.get(type) ?? "",
        },
      });
      act(() => {
        card.dispatchEvent(dragEvent);
      });
      const parsedPayload = JSON.parse(
        dataStore.get(INSPIRATION_DRAG_MIME) || "null",
      ) as InspirationCanvasDragPayload | null;
      expect(parsedPayload).toMatchObject({
        kind: "media",
        projectId: "agent-1",
        title: "极简建筑光影",
      });

      // Click card to seamlessly add to canvas & locate
      await act(async () => {
        card.click();
      });
      await flushMicrotasks();

      expect(backend.addInspirationToCanvas).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: "agent-1",
          projectId: "proj-1",
          url: "loom-file://gallery-thumb/vis-1.webp",
          title: "极简建筑光影",
        }),
      );
      expect(onFilesMutated).toHaveBeenCalled();
      expect(refreshSpy).toHaveBeenCalled();
      expect(locateSpy).toHaveBeenCalledWith({ nodeId: "insp-img-1" });
    } finally {
      window.removeEventListener("loom:locate-canvas-node", onLocate);
      window.removeEventListener("loom:canvas-refresh-now", onRefresh);
    }
  });

  it("spawns and focuses design system cards when clicked in 设计规范 channel", async () => {
    const backend = createMockBackend();
    const spawnSpy = vi.fn();
    const focusSpy = vi.fn();
    const onSpawn = (e: Event) => spawnSpy((e as CustomEvent).detail);
    const onFocus = (e: Event) => focusSpy((e as CustomEvent).detail);
    window.addEventListener("loom:browser-spawn-design-system", onSpawn);
    window.addEventListener("loom:focus-design-system-card", onFocus);

    try {
      await act(async () => {
        root.render(
          <ProjectFilesDrawer
            open
            agentId="agent-1"
            locale="zh-CN"
            backend={backend}
            width={320}
            onWidthChange={vi.fn()}
            onClose={vi.fn()}
          />,
        );
      });
      await flushMicrotasks();

      const inspireTabBtn = Array.from(
        container.querySelectorAll('.loom-assets-seg-tabs [role="tab"]'),
      ).find((el) => el.textContent?.trim() === "灵感") as HTMLButtonElement;
      await act(async () => {
        inspireTabBtn.click();
      });
      await flushMicrotasks();

      // Design Systems are integrated under UI Web -> default scope "整站规范"
      const webChannelBtn = container.querySelector(
        '[data-testid="inspiration-channel-web"]',
      ) as HTMLButtonElement;
      await act(async () => {
        webChannelBtn.click();
      });
      await flushMicrotasks();

      const scopeBtn = container.querySelector(
        '[data-testid="inspiration-filter-web-scope"]',
      ) as HTMLButtonElement;
      expect(scopeBtn).not.toBeNull();
      expect(scopeBtn.textContent).toContain("整站规范");

      const dsCard = container.querySelector(
        '[data-testid="inspiration-card-ds-ethereal"]',
      ) as HTMLElement;
      expect(dsCard).not.toBeNull();
      await act(async () => {
        dsCard.click();
      });
      await flushMicrotasks();

      expect(backend.getDesignSystem).toHaveBeenCalledWith("ds-ethereal");
      expect(spawnSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          designSystemId: "ds-ethereal",
          title: "Ethereal Mist",
          markdown: "# Ethereal Mist\n",
        }),
      );
      expect(focusSpy).toHaveBeenCalledWith({ designSystemId: "ds-ethereal" });

      // Switching scope popover to "网站区块" queries web inspiration section scope
      await act(async () => {
        scopeBtn.click();
      });
      const sectionChip = Array.from(document.body.querySelectorAll(".loom-insp-filter-chip")).find(
        (el) => el.textContent?.includes("网站区块"),
      );
      expect(sectionChip).toBeInstanceOf(HTMLButtonElement);
      await act(async () => {
        (sectionChip as HTMLButtonElement).click();
      });
      await flushMicrotasks();
      expect(backend.searchWebInspiration).toHaveBeenCalledWith(
        expect.objectContaining({ platform: "web", webScope: "section" }),
      );
    } finally {
      window.removeEventListener("loom:browser-spawn-design-system", onSpawn);
      window.removeEventListener("loom:focus-design-system-card", onFocus);
    }
  });

  it("handles INSPIRATION_DROP_EVENT with exact canvas coordinates for media and design systems", async () => {
    const backend = createMockBackend();
    const spawnSpy = vi.fn();
    const onSpawn = (e: Event) => spawnSpy((e as CustomEvent).detail);
    window.addEventListener("loom:browser-spawn-design-system", onSpawn);
    const cleanup = registerInspirationDropListener({
      agentId: "agent-1",
      projectId: "proj-1",
      locale: "zh-CN",
      backend,
    });

    try {
      await act(async () => {
        window.dispatchEvent(
          new CustomEvent(INSPIRATION_DROP_EVENT, {
            detail: {
              payload: {
                kind: "media",
                projectId: "agent-1",
                url: "https://example.com/a.png",
                title: "Dropped Card",
              },
              x: 420,
              y: 310,
              clientX: 420,
              clientY: 310,
            },
          }),
        );
      });
      await flushMicrotasks();

      expect(backend.addInspirationToCanvas).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: "agent-1",
          projectId: "proj-1",
          title: "Dropped Card",
          x: 420,
          y: 310,
        }),
      );

      await act(async () => {
        window.dispatchEvent(
          new CustomEvent(INSPIRATION_DROP_EVENT, {
            detail: {
              payload: {
                kind: "design-system",
                projectId: "agent-1",
                designSystemId: "ds-ethereal",
                name: "Ethereal Mist",
              },
              x: 800,
              y: 600,
              clientX: 800,
              clientY: 600,
            },
          }),
        );
      });
      await flushMicrotasks();

      expect(spawnSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          designSystemId: "ds-ethereal",
          x: 800,
          y: 600,
        }),
      );
    } finally {
      cleanup();
      window.removeEventListener("loom:browser-spawn-design-system", onSpawn);
    }
  });

  it("loads inspiration feed reliably under React StrictMode double-invocation", async () => {
    const backend = createMockBackend();
    await act(async () => {
      root.render(
        <StrictMode>
          <ProjectFilesDrawer
            open
            agentId="agent-1"
            projectId="default"
            locale="zh-CN"
            backend={backend}
            width={320}
            onWidthChange={vi.fn()}
            onClose={vi.fn()}
          />
        </StrictMode>,
      );
    });
    await flushMicrotasks();

    const inspireTabBtn = Array.from(
      container.querySelectorAll('.loom-assets-seg-tabs [role="tab"]'),
    ).find((el) => el.textContent?.trim() === "灵感") as HTMLButtonElement;
    await act(async () => {
      inspireTabBtn.click();
    });
    await flushMicrotasks();

    expect(backend.searchInspirationGallery).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="inspiration-card-vis-1"]')).not.toBeNull();
    expect(container.querySelector(".loom-assets-filter-count")?.textContent?.trim()).toBe("1 项");
  });

  it("balances tall and wide items into shortest columns with distributeMasonryColumns", () => {
    const items = [
      { id: "tall", aspectRatioNum: 0.75 }, // est height ~1.57
      { id: "wide1", aspectRatioNum: 1.6 }, // est height ~0.865
      { id: "wide2", aspectRatioNum: 1.6 }, // col 1 becomes ~1.73 > 1.57
      { id: "square", aspectRatioNum: 1.0 }, // goes to shorter col 0
    ];
    const [col0, col1] = distributeMasonryColumns(items, 2);
    expect(col0?.map((i) => i.id)).toEqual(["tall", "square"]);
    expect(col1?.map((i) => i.id)).toEqual(["wide1", "wide2"]);
  });

  it("opens tag-cloud filter popover and renders Ethereal Mist hover detail for media and design systems", async () => {
    vi.useFakeTimers();
    try {
      const backend = createMockBackend();
      await act(async () => {
        root.render(
          <ProjectFilesDrawer
            open
            agentId="agent-1"
            projectId="default"
            locale="zh-CN"
            backend={backend}
            width={320}
            onWidthChange={vi.fn()}
            onClose={vi.fn()}
          />,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      const inspireTabBtn = Array.from(
        container.querySelectorAll('.loom-assets-seg-tabs [role="tab"]'),
      ).find((el) => el.textContent?.trim() === "灵感") as HTMLButtonElement;
      await act(async () => {
        inspireTabBtn.click();
        await vi.advanceTimersByTimeAsync(50);
      });

      // Open tag-cloud filter popover
      const purposeTrigger = container.querySelector(
        '[data-testid="inspiration-filter-purpose"]',
      ) as HTMLButtonElement;
      expect(purposeTrigger).not.toBeNull();
      act(() => {
        purposeTrigger.click();
      });
      const chip = Array.from(document.body.querySelectorAll(".loom-insp-filter-chip")).find((el) =>
        el.textContent?.includes("场景·空间"),
      ) as HTMLButtonElement | undefined;
      expect(chip).toBeDefined();
      await act(async () => {
        chip?.click();
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(backend.searchInspirationGallery).toHaveBeenCalledWith(
        expect.objectContaining({ purpose: "场景·空间" }),
      );

      // Hover media card -> shows Ethereal Mist hover card
      const mediaCard = container.querySelector(
        '[data-testid="inspiration-card-vis-1"]',
      ) as HTMLElement;
      expect(mediaCard).not.toBeNull();
      await act(async () => {
        mediaCard.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(250);
      });
      const mediaHover = document.body.querySelector('[data-testid="loom-insp-hover-card"]');
      expect(mediaHover).not.toBeNull();
      expect(mediaHover?.textContent).toContain("放入画布");
      expect(mediaHover?.textContent).toContain("复制提示词");

      // Switch to UI Web (defaults to 整站规范 / Design Systems) & hover -> shows Design System detail hover card
      const webChannelBtn = container.querySelector(
        '[data-testid="inspiration-channel-web"]',
      ) as HTMLButtonElement;
      await act(async () => {
        webChannelBtn.click();
        await vi.advanceTimersByTimeAsync(50);
      });
      const dsCard = container.querySelector(
        '[data-testid="inspiration-card-ds-ethereal"]',
      ) as HTMLElement;
      expect(dsCard).not.toBeNull();
      await act(async () => {
        dsCard.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(250);
      });
      const dsHover = document.body.querySelector('[data-testid="loom-insp-hover-ds-card"]');
      expect(dsHover).not.toBeNull();
      expect(dsHover?.textContent).toContain("Ethereal Mist");
      expect(dsHover?.textContent).toContain("#141518");
      expect(dsHover?.textContent).toContain("放入画布");
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders unified Ethereal Mist hover cards in Canvas and Library tabs", async () => {
    vi.useFakeTimers();
    try {
      const backend = createMockBackend({
        listFiles: vi.fn(async () => [
          {
            path: "outputs/images/hero-dog.png",
            size: 2621440,
            mtimeMs: Date.now(),
            mimeType: "image/png",
          },
        ]),
        listPersonalAssets: vi.fn(async () => ({
          assets: [
            {
              id: "pa-1",
              owner: "local-personal" as const,
              name: "夏日海滩参考图",
              kind: "image" as const,
              parentId: null,
              description: "胶片感日落配色参考",
              tags: ["胶片", "日落"],
              favorite: false,
              revision: 1,
              source: { projectId: "agent-1", url: "https://dribbble.com/shots/1" },
              versions: [
                {
                  id: "v1",
                  hash: "sha256-beach",
                  filename: "beach.png",
                  mime: "image/png",
                  size: 1048576,
                  createdAt: Date.now(),
                  imageMetadata: {
                    width: 1200,
                    height: 900,
                    colors: [],
                    status: "ready" as const,
                  },
                },
              ],
              createdAt: Date.now(),
              updatedAt: Date.now(),
              deletedAt: null,
            },
          ],
          spaces: [],
        })),
      });

      await act(async () => {
        root.render(
          <ProjectFilesDrawer
            open
            agentId="agent-1"
            projectId="default"
            locale="zh-CN"
            backend={backend}
            width={320}
            onWidthChange={vi.fn()}
            onClose={vi.fn()}
          />,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      // Hover canvas file item -> Ethereal Mist hover card
      const canvasItem = container.querySelector(".loom-assets-item") as HTMLElement;
      expect(canvasItem).not.toBeNull();
      await act(async () => {
        canvasItem.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(200);
      });
      const canvasHover = document.body.querySelector(
        '[data-testid="loom-canvas-file-hover-card"]',
      );
      expect(canvasHover).not.toBeNull();
      expect(canvasHover?.textContent).toContain("放入画布");
      expect(canvasHover?.textContent).toContain("2.5 MB");

      // Switch to Library tab and hover personal asset -> Ethereal Mist hover card
      const libraryTabBtn = Array.from(
        container.querySelectorAll('.loom-assets-seg-tabs [role="tab"]'),
      ).find((el) => el.textContent?.trim() === "资料库") as HTMLButtonElement;
      await act(async () => {
        libraryTabBtn.click();
        await vi.advanceTimersByTimeAsync(50);
      });
      const assetItem = container.querySelector(
        '[data-testid="personal-asset-item-pa-1"]',
      ) as HTMLElement;
      expect(assetItem).not.toBeNull();
      await act(async () => {
        assetItem.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(200);
      });
      const libraryHover = document.body.querySelector(
        '[data-testid="loom-personal-asset-hover-card"]',
      );
      expect(libraryHover).not.toBeNull();
      expect(libraryHover?.textContent).toContain("夏日海滩参考图");
      expect(libraryHover?.textContent).toContain("1200×900");
      expect(libraryHover?.textContent).toContain("放入画布");
    } finally {
      vi.useRealTimers();
    }
  });

  it("parses DOCX binary assets cleanly in Library hover instead of showing ZIP garbage", async () => {
    vi.useFakeTimers();
    const originalFetch = globalThis.fetch;
    try {
      // Build a minimal stored ZIP containing word/document.xml (starts with PK\x03\x04)
      const enc = new TextEncoder();
      const xmlName = enc.encode("word/document.xml");
      const xmlBody = enc.encode(
        `<w:document><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>一、项目管理，本质是上下文的传递</w:t></w:r></w:p><w:p><w:r><w:t>AI 时代项目协同正文内容。</w:t></w:r></w:p></w:body></w:document>`,
      );
      const local = new Uint8Array(30 + xmlName.length + xmlBody.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(8, 0, true);
      lv.setUint32(18, xmlBody.length, true);
      lv.setUint32(22, xmlBody.length, true);
      lv.setUint16(26, xmlName.length, true);
      local.set(xmlName, 30);
      local.set(xmlBody, 30 + xmlName.length);

      const cd = new Uint8Array(46 + xmlName.length);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(20, xmlBody.length, true);
      cv.setUint32(24, xmlBody.length, true);
      cv.setUint16(28, xmlName.length, true);
      cv.setUint32(42, 0, true);
      cd.set(xmlName, 46);

      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, 1, true);
      ev.setUint16(10, 1, true);
      ev.setUint32(12, cd.length, true);
      ev.setUint32(16, local.length, true);

      const docxBytes = new Uint8Array(local.length + cd.length + eocd.length);
      docxBytes.set(local, 0);
      docxBytes.set(cd, local.length);
      docxBytes.set(eocd, local.length + cd.length);

      globalThis.fetch = vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => docxBytes.buffer.slice(0),
        text: async () => "PK\u0003\u0004[Content_Types].xmlGARBAGE",
      })) as unknown as typeof fetch;

      const backend = createMockBackend({
        listPersonalAssets: vi.fn(async () => ({
          assets: [
            {
              id: "pa-docx",
              owner: "local-personal" as const,
              name: "80% 的活 AI 在干，项目管理该谁来做？.docx",
              kind: "file" as const,
              parentId: null,
              description: "资料探讨 AI 承担大量工作时的项目管理职责。",
              tags: [],
              favorite: false,
              revision: 1,
              source: {},
              versions: [
                {
                  id: "v-docx",
                  hash: "sha256-docx",
                  filename: "pm.docx",
                  mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                  size: docxBytes.byteLength,
                  createdAt: Date.now(),
                },
              ],
              createdAt: Date.now(),
              updatedAt: Date.now(),
              deletedAt: null,
            },
          ],
          spaces: [],
        })),
      });

      await act(async () => {
        root.render(
          <ProjectFilesDrawer
            open
            agentId="agent-1"
            projectId="default"
            locale="zh-CN"
            backend={backend}
            width={320}
            onWidthChange={vi.fn()}
            onClose={vi.fn()}
          />,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      const libraryTabBtn = Array.from(
        container.querySelectorAll('.loom-assets-seg-tabs [role="tab"]'),
      ).find((el) => el.textContent?.trim() === "资料库") as HTMLButtonElement;
      await act(async () => {
        libraryTabBtn.click();
        await vi.advanceTimersByTimeAsync(50);
      });

      const docxItem = container.querySelector(
        '[data-testid="personal-asset-item-pa-docx"]',
      ) as HTMLElement;
      expect(docxItem).not.toBeNull();
      await act(async () => {
        docxItem.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(200);
      });

      const hoverCard = document.body.querySelector(
        '[data-testid="loom-personal-asset-hover-card"]',
      );
      expect(hoverCard).not.toBeNull();
      expect(hoverCard?.textContent).toContain("一、项目管理，本质是上下文的传递");
      expect(hoverCard?.textContent).toContain("AI 时代项目协同正文内容");
      expect(hoverCard?.textContent).not.toContain("[Content_Types].xml");
      expect(hoverCard?.textContent).not.toContain("PK");
    } finally {
      globalThis.fetch = originalFetch;
      vi.useRealTimers();
    }
  });

  it("merges charts & diagrams under the 演示 channel in the canvas drawer", async () => {
    const searchSlidesInspiration = vi.fn(
      async (): Promise<WebInspirationResponse> => ({
        items: [
          {
            id: "slide-1",
            title: "Executive Summary Deck",
            thumbnailUrl: "https://example.com/slide-1.webp",
            scope: "module",
            carrier: "screenshot",
            liveUrl: "https://example.com/slide-1",
            category: "封面 / 章节过渡",
            styles: ["国际瑞士网格"],
            tags: ["deck"],
            sourceId: "slides",
            sourceName: "Slides",
            fetchedAt: 1,
          },
        ],
        total: 1,
        scopeCounts: { all: 1, fullSite: 0, module: 1 },
        carrierCounts: { all: 1, livePage: 0, screenshot: 1 },
        fullSiteCategories: [],
        moduleCategories: [{ value: "封面 / 章节过渡", count: 1 }],
        styles: [{ value: "国际瑞士网格", count: 1 }],
        sources: [],
        updatedAt: null,
        refreshing: false,
      }),
    );
    const searchDatavizInspiration = vi.fn(
      async (): Promise<WebInspirationResponse> => ({
        items: [
          {
            id: "dv-1",
            title: "Cloud System Architecture",
            thumbnailUrl: "https://example.com/dv-1.webp",
            scope: "module",
            carrier: "screenshot",
            liveUrl: "https://example.com/dv-1",
            category: "架构与流程图",
            styles: ["极简克制"],
            tags: ["diagram"],
            sourceId: "dataviz",
            sourceName: "Dataviz",
            fetchedAt: 1,
          },
        ],
        total: 1,
        scopeCounts: { all: 1, fullSite: 0, module: 1 },
        carrierCounts: { all: 1, livePage: 0, screenshot: 1 },
        fullSiteCategories: [],
        moduleCategories: [{ value: "架构与流程图", count: 1 }],
        styles: [{ value: "极简克制", count: 1 }],
        sources: [],
        updatedAt: null,
        refreshing: false,
      }),
    );
    const backend = createMockBackend({
      searchSlidesInspiration,
      searchDatavizInspiration,
    });

    await act(async () => {
      root.render(
        <ProjectFilesDrawer
          open
          agentId="agent-1"
          projectId="default"
          locale="zh-CN"
          backend={backend}
          width={320}
          onWidthChange={vi.fn()}
          onClose={vi.fn()}
        />,
      );
    });
    await flushMicrotasks();

    const inspTabBtn = Array.from(
      container.querySelectorAll('.loom-assets-seg-tabs [role="tab"]'),
    ).find((el) => el.textContent?.trim() === "灵感") as HTMLButtonElement;
    await act(async () => {
      inspTabBtn.click();
    });
    await flushMicrotasks();

    expect(container.querySelector('[data-testid="inspiration-channel-dataviz"]')).toBeNull();
    const slidesTabBtn = container.querySelector(
      '[data-testid="inspiration-channel-slides"]',
    ) as HTMLButtonElement;
    expect(slidesTabBtn).not.toBeNull();
    expect(slidesTabBtn.textContent?.trim()).toBe("演示");

    await act(async () => {
      slidesTabBtn.click();
    });
    await flushMicrotasks();

    expect(searchSlidesInspiration).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Executive Summary Deck");

    const scopeBtn = container.querySelector(
      '[data-testid="inspiration-filter-slides-scope"]',
    ) as HTMLButtonElement;
    expect(scopeBtn).not.toBeNull();
    await act(async () => {
      scopeBtn.click();
    });
    await flushMicrotasks();

    const datavizOpt = Array.from(document.body.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("图表与架构图"),
    );
    expect(datavizOpt).toBeDefined();
    await act(async () => {
      datavizOpt?.click();
    });
    await flushMicrotasks();

    expect(searchDatavizInspiration).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Cloud System Architecture");
  });
});
