// @vitest-environment jsdom

import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@xyflow/react", () => ({
  Position: { Left: "left", Right: "right", Top: "top", Bottom: "bottom" },
  Handle: () => null,
  NodeResizer: () => null,
  useNodeId: () => "browser-1",
  useReactFlow: () => ({ setNodes: vi.fn() }),
  useStore: (selector?: (state: { transform: [number, number, number] }) => unknown) =>
    typeof selector === "function" ? selector({ transform: [0, 0, 1] }) : undefined,
}));

import { emitLoomCanvasEvent } from "../platform/canvas-event-bus";
import { CanvasLocaleProvider } from "../platform/canvas-locale";
import type { CanvasUiHost } from "../platform/ui-host";
import { CanvasUiHostProvider } from "../platform/ui-host";
import type { BasicCanvasNodeData } from "./BasicCanvasNode";
import { BrowserCanvasNode } from "./BrowserCanvasNode";

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onopen: (() => void) | null = null;
  private listeners = new Map<string, Array<(event: MessageEvent) => void>>();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: (event: MessageEvent) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }

  emit(type: string, data: unknown) {
    const event = { data: JSON.stringify(data) } as MessageEvent;
    for (const cb of this.listeners.get(type) ?? []) {
      cb(event);
    }
  }

  close() {}
}

function createTestUiHost(): CanvasUiHost {
  return {
    renderPopover: ({ trigger }) => <>{trigger}</>,
    renderHoverCard: ({ trigger }) => <>{trigger}</>,
    renderDialog: () => null,
    renderMenu: ({ trigger }) => <>{trigger}</>,
  };
}

describe("BrowserCanvasNode detail-tab screenshot pinning", () => {
  let container: HTMLDivElement;
  let root: Root;
  const origEventSource = globalThis.EventSource;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    MockEventSource.instances = [];
    (globalThis as unknown as { EventSource: typeof EventSource }).EventSource =
      MockEventSource as unknown as typeof EventSource;
    (
      globalThis as unknown as { __loomBrowserSyncCache?: Record<string, unknown> }
    ).__loomBrowserSyncCache = {};
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/navigate")) {
        return new Response(
          JSON.stringify({
            sessionId: "node-browser-1",
            url: "https://www.pinterest.com/pin/123",
            title: "Pinterest - Too Many Requests",
            loading: false,
            canGoBack: false,
            canGoForward: false,
            viewportMode: "desktop",
            viewportWidth: 1280,
            viewportHeight: 800,
            loadError: null,
            active: true,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          sessionId: "node-browser-1",
          url: "",
          title: "",
          loading: false,
          canGoBack: false,
          canGoForward: false,
          viewportMode: "desktop",
          viewportWidth: 1280,
          viewportHeight: 800,
          loadError: null,
          active: false,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.EventSource = origEventSource;
    globalThis.fetch = origFetch;
  });

  it("keeps Detail Tab WebContentsView screenshot pinned against headless SSE 429 frames until AI takes over", async () => {
    const onPatch = vi.fn();
    const data: BasicCanvasNodeData = {
      node: {
        id: "browser-1",
        kind: "browser",
        x: 0,
        y: 0,
        width: 640,
        height: 460,
        title: "Pinterest",
        browserUrl: "https://www.pinterest.com/pin/123",
        browserTitle: "Design Pin",
        browserMode: "desktop",
      },
      onPatch,
      onRemove: vi.fn(),
    };

    await act(async () => {
      root.render(
        <CanvasLocaleProvider locale="zh-CN">
          <CanvasUiHostProvider value={createTestUiHost()}>
            <BrowserCanvasNode data={data} selected={true} />
          </CanvasUiHostProvider>
        </CanvasLocaleProvider>,
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    const detailFrameUrl = "data:image/png;base64,DETAIL_VIEW_AUTH_SHOT";
    await act(async () => {
      emitLoomCanvasEvent("loom:browser-sync", {
        sessionId: "node-browser-1",
        nodeId: "browser-1",
        url: "https://www.pinterest.com/pin/123",
        title: "Design Pin",
        frameDataUrl: detailFrameUrl,
        source: "detail",
        updatedAt: Date.now(),
      });
      await new Promise((r) => setTimeout(r, 30));
    });

    const imgAfterDetail = container.querySelector<HTMLImageElement>("img");
    expect(imgAfterDetail?.getAttribute("src")).toBe(detailFrameUrl);

    // Even when headless server emits a frame and "Too Many Requests" state for the same URL,
    // the card must keep the authenticated Detail Tab frame pinned.
    const es = MockEventSource.instances[0]!;
    await act(async () => {
      es.emit("state", {
        state: {
          sessionId: "node-browser-1",
          url: "https://www.pinterest.com/pin/123",
          title: "Pinterest - Too Many Requests",
          loading: false,
          canGoBack: false,
          canGoForward: false,
          viewportMode: "desktop",
          viewportWidth: 1280,
          viewportHeight: 800,
          loadError: null,
          active: true,
          controlMode: "idle",
        },
      });
      es.emit("frame", {
        data: "HEADLESS_429_SHOT",
        metadata: { deviceWidth: 1280, deviceHeight: 800 },
      });
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.querySelector<HTMLImageElement>("img")?.getAttribute("src")).toBe(
      detailFrameUrl,
    );

    // When AI takes over controlMode="ai", pin clears so live AI activity frames appear.
    await act(async () => {
      es.emit("state", {
        state: {
          sessionId: "node-browser-1",
          url: "https://www.pinterest.com/search/pins",
          title: "AI Searching",
          loading: false,
          canGoBack: true,
          canGoForward: false,
          viewportMode: "desktop",
          viewportWidth: 1280,
          viewportHeight: 800,
          loadError: null,
          active: true,
          controlMode: "ai",
        },
      });
      es.emit("frame", {
        data: "AI_LIVE_SHOT",
        metadata: { deviceWidth: 1280, deviceHeight: 800 },
      });
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.querySelector<HTMLImageElement>("img")?.getAttribute("src")).toBe(
      "data:image/jpeg;base64,AI_LIVE_SHOT",
    );
  });

  it("uses single-engine nativeBrowser on Desktop without spawning headless SSE or /navigate fetches", async () => {
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockClear();

    let stateListener: ((state: Record<string, unknown>) => void) | null = null;
    const captureMock = vi.fn(async () => ({
      base64: "NATIVE_SHOT_1",
      title: "Linear",
      url: "https://linear.app",
    }));
    const setControlModeMock = vi.fn(async (_sessionId: string, mode: "idle" | "user") => ({
      sessionId: "node-browser-1",
      url: "https://linear.app/features",
      title: "Linear Features",
      loading: false,
      canGoBack: true,
      canGoForward: false,
      viewportMode: "desktop" as const,
      loadError: null,
      controlMode: mode,
      aiActivity: null,
    }));

    (window as unknown as { odbDesktop?: unknown }).odbDesktop = {
      browser: {
        getState: vi.fn(async () => ({
          sessionId: "node-browser-1",
          url: "https://linear.app",
          title: "Linear",
          loading: false,
          canGoBack: false,
          canGoForward: false,
          viewportMode: "desktop",
          loadError: null,
          controlMode: "idle",
          aiActivity: null,
        })),
        sync: vi.fn(async () => null),
        navigate: vi.fn(async () => null),
        setControlMode: setControlModeMock,
        extract: vi.fn(async () => null),
        capture: captureMock,
        onState: vi.fn((cb: (state: Record<string, unknown>) => void) => {
          stateListener = cb;
          return () => {
            stateListener = null;
          };
        }),
      },
    };

    try {
      const data: BasicCanvasNodeData = {
        node: {
          id: "browser-1",
          kind: "browser",
          x: 0,
          y: 0,
          width: 640,
          height: 460,
          title: "Linear",
          browserUrl: "https://linear.app",
          browserTitle: "Linear",
          browserMode: "desktop",
        },
        onPatch: vi.fn(),
        onRemove: vi.fn(),
      };

      await act(async () => {
        root.render(
          <CanvasLocaleProvider locale="en">
            <CanvasUiHostProvider value={createTestUiHost()}>
              <BrowserCanvasNode data={data} selected={true} />
            </CanvasUiHostProvider>
          </CanvasLocaleProvider>,
        );
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(MockEventSource.instances).toHaveLength(0);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(container.querySelector<HTMLImageElement>("img")?.getAttribute("src")).toBe(
        "data:image/png;base64,NATIVE_SHOT_1",
      );

      // AI drives the same native WebContentsView and pushes live activity + cursor via onState
      captureMock.mockResolvedValueOnce({
        base64: "NATIVE_AI_SHOT_2",
        title: "Linear Features",
        url: "https://linear.app/features",
      });
      await act(async () => {
        stateListener?.({
          sessionId: "node-browser-1",
          url: "https://linear.app/features",
          title: "Linear Features",
          loading: false,
          canGoBack: true,
          canGoForward: false,
          viewportMode: "desktop",
          viewportWidth: 1440,
          viewportHeight: 900,
          loadError: null,
          controlMode: "ai",
          aiActivity: {
            active: true,
            actionKind: "click",
            label: "AI clicking Features",
            updatedAt: Date.now() + 1000,
            cursor: {
              x: 420,
              y: 180,
              targetBox: { x: 360, y: 160, width: 120, height: 40 },
              gesture: "click",
              seq: 1,
            },
          },
        });
        await new Promise((r) => setTimeout(r, 40));
      });

      expect(container.textContent).toContain("AI acting");
      expect(container.querySelector(".basic-browser-ai-cursor")).toBeTruthy();
      expect(container.querySelector(".basic-browser-ai-target-box")).toBeTruthy();
      expect(container.querySelector(".basic-browser-ai-ripple")).toBeTruthy();
      expect(container.querySelector<HTMLImageElement>("img")?.getAttribute("src")).toBe(
        "data:image/png;base64,NATIVE_AI_SHOT_2",
      );
      expect(MockEventSource.instances).toHaveLength(0);
      expect(fetchMock).not.toHaveBeenCalled();

      // Clicking Take over routes through nativeBrowser.setControlMode("user")
      const takeOverBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("Take over"),
      );
      expect(takeOverBtn).toBeTruthy();
      await act(async () => {
        takeOverBtn!.click();
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(setControlModeMock).toHaveBeenCalledWith("node-browser-1", "user");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      delete (window as unknown as { odbDesktop?: unknown }).odbDesktop;
    }
  });
});
