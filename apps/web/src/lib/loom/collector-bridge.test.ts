// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OdbDesktopBrowserCollectEvent, OdbDesktopBrowserState } from "@opendesignbot/contracts";
import { createOdbLoomBackend, emitPersonalAssetsChanged } from "./loom-api-client";

describe("createOdbLoomBackend collector & library unification", () => {
  const originalDesktop = window.odbDesktop;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.odbDesktop = originalDesktop;
    globalThis.fetch = originalFetch;
  });

  it("embeds desktop native browser with default mobile mode when odbDesktop.browser is available", async () => {
    const sync = vi.fn(async () => ({
      sessionId: "collector",
      url: "https://huaban.com",
      title: "花瓣",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      viewportMode: "mobile" as const,
      loadError: null,
    }));
    const navigate = vi.fn(async (input: { url?: string; mode?: "mobile" | "desktop" }) => ({
      sessionId: "collector",
      url: input.url ?? "https://huaban.com",
      title: "花瓣",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      viewportMode: input.mode ?? ("mobile" as const),
      loadError: null,
    }));
    let onCollectListener: ((event: OdbDesktopBrowserCollectEvent) => void) | null = null;
    let onStateListener: ((state: OdbDesktopBrowserState) => void) | null = null;

    window.odbDesktop = {
      platform: "darwin",
      browser: {
        sync,
        navigate,
        setGrid: vi.fn(async () => true),
        extract: vi.fn(async () => null),
        capture: vi.fn(async () => null),
        fetchImage: vi.fn(async () => null),
        close: vi.fn(async () => true),
        onState: (cb) => {
          onStateListener = cb;
          return () => {
            onStateListener = null;
          };
        },
        onCollect: (cb) => {
          onCollectListener = cb;
          return () => {
            onCollectListener = null;
          };
        },
      },
    } as unknown as typeof window.odbDesktop;

    const backend = createOdbLoomBackend({
      getAgents: () => [{ id: "bot-1", name: "设计助手" }],
    });

    // Native mode disables SSE stream fallback and enables bounds sync
    expect(backend.collectorBrowserStreamUrl).toBeUndefined();
    expect(typeof backend.collectorBrowserSetBounds).toBe("function");
    expect(typeof backend.listDesignSystems).toBe("function");
    expect(typeof backend.subscribePersonalAssetsChanged).toBe("function");

    // Default navigation uses mobile mode
    const navState = await backend.collectorBrowserNavigate!({
      action: "load",
      url: "https://huaban.com",
    });
    expect(navigate).toHaveBeenCalledWith({
      sessionId: "collector",
      action: "load",
      url: "https://huaban.com",
      mode: "mobile",
    });
    expect(navState.viewportMode).toBe("mobile");

    // Collector sidebar stays locked to mobile even if desktop mode is requested
    const lockedState = await backend.collectorBrowserNavigate!({
      action: "set-mode",
      mode: "desktop",
    });
    expect(navigate).toHaveBeenLastCalledWith({
      sessionId: "collector",
      action: "set-mode",
      mode: "mobile",
    });
    expect(lockedState.viewportMode).toBe("mobile");

    // Bounds sync passes collector sessionId & coordinates
    await backend.collectorBrowserSetBounds!({
      visible: true,
      agentId: "bot-1",
      x: 12,
      y: 64,
      width: 314,
      height: 600,
    });
    expect(sync).toHaveBeenCalledWith({
      sessionId: "collector",
      visible: true,
      bounds: { x: 12, y: 64, width: 314, height: 600 },
    });

    // Subscribing receives collector state & library collection events and triggers asset refresh
    const changed = vi.fn();
    const offChanged = backend.subscribePersonalAssetsChanged!(changed);
    const events: unknown[] = [];
    const offEvents = backend.subscribeCollectorBrowserEvent!((evt) => events.push(evt));

    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "pa_1",
          name: "灵感图",
          kind: "image",
          owner: "local-personal",
          parentId: null,
          description: "",
          tags: [],
          favorite: false,
          source: {},
          versions: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          deletedAt: null,
          revision: 1,
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    onStateListener?.({
      sessionId: "collector",
      url: "https://huaban.com/pins/1",
      title: "灵感图",
      loading: false,
      canGoBack: true,
      canGoForward: false,
      viewportMode: "mobile",
      loadError: null,
    });
    expect(events).toHaveLength(1);

    onCollectListener?.({
      sessionId: "collector",
      kind: "image",
      target: "library",
      pageUrl: "https://huaban.com/pins/1",
      pageTitle: "灵感图",
      title: "灵感图",
      image: { base64: "AQID", mime: "image/png", ext: ".png" },
    });

    await vi.waitFor(() => {
      expect(changed).toHaveBeenCalledTimes(1);
      expect(events).toContainEqual({
        type: "captured-to-library",
        assetId: "pa_1",
        name: "灵感图",
      });
    });

    offEvents();
    offChanged();
  });

  it("falls back to mobile SSE stream on pure web and emits personal asset change notifications", () => {
    window.odbDesktop = undefined;
    const backend = createOdbLoomBackend({ getAgents: () => [] });

    expect(backend.collectorBrowserStreamUrl).toBe(
      "/api/loom/browser/sessions/collector/stream?mode=mobile",
    );
    expect(backend.collectorBrowserSetBounds).toBeUndefined();

    const listener = vi.fn();
    const unsub = backend.subscribePersonalAssetsChanged!(listener);
    emitPersonalAssetsChanged();
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });
});
