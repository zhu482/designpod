// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./whiteboard", () => ({
  formatReasoningStatsBadge: () => "",
  DESIGNPOD_REASONING_SAVED_EVENT: "loom:reasoning-saved",
  parseReasoningFileEnvelope: () => null,
  REASONING_PREVIEW_VERSION: 1,
  reasoningDisplayName: () => "",
  renderWhiteboardEnvelopeFallbackDataUrl: () => null,
}));

import { serializeDocumentHtml } from "../../loom-canvas-workbench/src/workbench/webpage-dom-editor";
import {
  createLoomCanvasUiHost,
  hasUnpremultipliedWebglShader,
  measureLiveWebDocumentSize,
  stabilizeLiveCanvasIframeDocument,
} from "./LoomCanvasUiHost";
import type { LoomCanvasBackend } from "./types";
import { dispatchWebPageSaved } from "./webpage";

const STUB_BACKEND = {
  saveWorkspaceThumbnail: vi.fn(async () => null),
} as unknown as LoomCanvasBackend;

describe("LoomArtifactPreview single-live static screenshot policy", () => {
  let root: Root | null = null;
  let hostEl: HTMLDivElement | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    hostEl = document.createElement("div");
    document.body.appendChild(hostEl);
    root = createRoot(hostEl);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    hostEl?.remove();
    root = null;
    hostEl = null;
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("keeps unselected webpage cards on static screenshots (0 iframes), wakes 1 iframe only when active, and falls back if screenshot errors", () => {
    const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
      agentId: "bot-1",
      locale: "zh-CN",
    });
    const renderPreview = uiHost.renderArtifactPreview!;

    const renderWith = (props: {
      active: boolean;
      detail: boolean;
      nearby: boolean;
      src?: string;
    }) => {
      act(() => {
        root?.render(
          <div style={{ width: 600, height: 800 }}>
            {renderPreview({
              src: props.src ?? "/api/loom/files/agent/bot-1/outputs/pages/demo-a.html?v=1",
              title: "Demo A",
              presentation: false,
              detail: props.detail,
              nearby: props.nearby,
              active: props.active,
              viewportWidth: 1440,
              allowPointerEvents: false,
              onFrameReady: vi.fn(),
            })}
          </div>,
        );
      });
    };

    // 1. Unselected card at zoomed-in detail=true mounts static <img> (top-left full-width, never cropped) and ZERO <iframe>s
    renderWith({ active: false, detail: true, nearby: true });
    const staticImg = hostEl?.querySelector("img");
    expect(staticImg).not.toBeNull();
    expect(staticImg?.style.width).toBe("100%");
    expect(staticImg?.style.height).toBe("auto");
    expect(staticImg?.style.objectFit).not.toBe("cover");
    expect(hostEl?.querySelector("iframe")).toBeNull();

    // 2. Selecting the card wakes the live <iframe> after the 160ms drag-settle delay with 1440x900 desktop viewport
    renderWith({ active: true, detail: true, nearby: true });
    expect(hostEl?.querySelector("iframe")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(180);
    });
    const liveIframe = hostEl?.querySelector("iframe");
    expect(liveIframe).not.toBeNull();
    expect(liveIframe?.style.width).toBe("1440px");
    expect(liveIframe?.style.height).toBe("900px");
    // Static image stays underneath until iframe onLoad to prevent white flash
    expect(hostEl?.querySelector("img")).not.toBeNull();

    // 3. Deselecting immediately unmounts the heavy <iframe> back to lightweight static <img>
    renderWith({ active: false, detail: true, nearby: true });
    expect(hostEl?.querySelector("iframe")).toBeNull();
    expect(hostEl?.querySelector("img")).not.toBeNull();

    // 4. If static screenshot fails to load, fall back to live <iframe> so the card never goes blank
    const img = hostEl?.querySelector("img");
    act(() => {
      img?.dispatchEvent(new Event("error"));
    });
    expect(hostEl?.querySelector("iframe")).not.toBeNull();
  });

  it("reveals the live iframe immediately (opacity 1) when static screenshot has not finished rendering yet, preventing post-generation white screens", () => {
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(600);
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(800);

    try {
      const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
        agentId: "bot-1",
        locale: "zh-CN",
      });
      const renderPreview = uiHost.renderArtifactPreview!;

      const renderCard = (props: { active: boolean; src: string }) => {
        act(() => {
          root?.render(
            <div style={{ width: 600, height: 800 }}>
              {renderPreview({
                src: props.src,
                title: "Fresh Webpage",
                presentation: false,
                detail: true,
                nearby: true,
                active: props.active,
                viewportWidth: 1440,
                allowPointerEvents: false,
                onFrameReady: vi.fn(),
              })}
            </div>,
          );
        });
      };

      // Case A: Brand-new webpage just finished generating — server thumbnail <img> has NOT loaded yet.
      renderCard({
        active: true,
        src: "/api/loom/files/agent/bot-1/outputs/pages/fresh-page.html?v=1",
      });
      act(() => {
        vi.advanceTimersByTime(180);
      });
      const freshIframe = hostEl?.querySelector("iframe");
      expect(freshIframe).not.toBeNull();
      // Even before iframe.onLoad fires, iframe MUST be opacity 1 so user sees progressive HTML paint instead of a white box.
      expect(freshIframe?.style.opacity).toBe("1");

      // If the background thumbnail finishes loading mid-flight, the already-visible iframe MUST NOT flicker back to opacity 0.
      const bgImg = hostEl?.querySelector("img");
      act(() => {
        bgImg?.dispatchEvent(new Event("load"));
      });
      expect(hostEl?.querySelector("iframe")?.style.opacity).toBe("1");

      // Case B: Existing card whose static screenshot HAS already decoded stays smoothly cross-faded until iframe.onLoad.
      renderCard({
        active: false,
        src: "/api/loom/files/agent/bot-1/outputs/pages/cached-page.html?v=1",
      });
      const cachedImg = hostEl?.querySelector("img");
      expect(cachedImg).not.toBeNull();
      act(() => {
        cachedImg?.dispatchEvent(new Event("load"));
      });
      renderCard({
        active: true,
        src: "/api/loom/files/agent/bot-1/outputs/pages/cached-page.html?v=1",
      });
      act(() => {
        vi.advanceTimersByTime(180);
      });
      const cachedIframe = hostEl?.querySelector("iframe");
      expect(cachedIframe).not.toBeNull();
      expect(cachedIframe?.style.opacity).toBe("0");
      act(() => {
        cachedIframe?.dispatchEvent(new Event("load"));
      });
      expect(hostEl?.querySelector("iframe")?.style.opacity).toBe("1");
    } finally {
      clientWidthSpy.mockRestore();
      clientHeightSpy.mockRestore();
    }
  });

  it("double-buffers thumbnail updates on DESIGNPOD_WEB_SAVED_EVENT (reloadIframe=false keeps live iframe intact and swaps seamlessly)", () => {
    const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
      agentId: "bot-1",
      locale: "zh-CN",
    });
    const renderPreview = uiHost.renderArtifactPreview!;

    const renderCard = (active: boolean) => {
      act(() => {
        root?.render(
          <div style={{ width: 600, height: 800 }}>
            {renderPreview({
              src: "/api/loom/files/agent/bot-1/outputs/pages/live-edit.html?live=1",
              title: "Live Edit Page",
              presentation: false,
              detail: true,
              nearby: true,
              active,
              viewportWidth: 1440,
              allowPointerEvents: false,
              onFrameReady: vi.fn(),
            })}
          </div>,
        );
      });
    };

    // 1. Initial unselected load completes
    renderCard(false);
    const initialImg = hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])");
    expect(initialImg).not.toBeNull();
    const initialThumbSrc = initialImg?.getAttribute("src") ?? "";
    expect(initialThumbSrc).toContain("rev=0");
    act(() => {
      initialImg?.dispatchEvent(new Event("load"));
    });

    // 2. User selects card -> wakes live iframe
    renderCard(true);
    act(() => {
      vi.advanceTimersByTime(180);
    });
    const iframe = hostEl?.querySelector("iframe");
    expect(iframe).not.toBeNull();
    const iframeSrcBefore = iframe?.getAttribute("src");
    act(() => {
      iframe?.dispatchEvent(new Event("load"));
    });

    // 3. Inline DOM edit saves HTML (reloadIframe: false)
    act(() => {
      dispatchWebPageSaved({
        agentId: "bot-1",
        path: "outputs/pages/live-edit.html",
        savedAt: Date.now(),
        mtimeMs: 1796812000123,
        reloadIframe: false,
      });
    });

    // Live iframe URL must NOT reload when reloadIframe=false!
    expect(hostEl?.querySelector("iframe")?.getAttribute("src")).toBe(iframeSrcBefore);

    // Hidden preload image immediately requests updated mtime thumbnail while card is still selected
    const preloadImg = hostEl?.querySelector<HTMLImageElement>('img[data-thumb-preload="true"]');
    expect(preloadImg).not.toBeNull();
    const nextThumbSrc = preloadImg?.getAttribute("src") ?? "";
    expect(nextThumbSrc).not.toBe(initialThumbSrc);
    expect(nextThumbSrc).toContain("m=1796812000123");

    // Deselect before preload finishes -> previous thumbnail stays displayed with zero fallback cover flash!
    renderCard(false);
    expect(hostEl?.querySelector(".canvas-artifact-cover")).toBeNull();
    expect(
      hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])")?.getAttribute("src"),
    ).toBe(initialThumbSrc);

    // Preload finishes -> primary image seamlessly swaps to updated thumbnail
    const stillPreloading = hostEl?.querySelector<HTMLImageElement>(
      'img[data-thumb-preload="true"]',
    );
    expect(stillPreloading).not.toBeNull();
    act(() => {
      stillPreloading?.dispatchEvent(new Event("load"));
    });
    expect(
      hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])")?.getAttribute("src"),
    ).toBe(nextThumbSrc);
    expect(hostEl?.querySelector('img[data-thumb-preload="true"]')).toBeNull();
  });

  it("retries initial thumbnail load with backoff without permanent null poisoning", () => {
    const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
      agentId: "bot-1",
      locale: "zh-CN",
    });
    const renderPreview = uiHost.renderArtifactPreview!;

    act(() => {
      root?.render(
        <div style={{ width: 600, height: 800 }}>
          {renderPreview({
            src: "/api/loom/files/agent/bot-1/outputs/pages/retry-page.html?live=1",
            title: "Retry Page",
            presentation: false,
            detail: false,
            nearby: true,
            active: false,
            viewportWidth: 1440,
            allowPointerEvents: false,
            onFrameReady: vi.fn(),
          })}
        </div>,
      );
    });

    const firstImg = hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])");
    expect(firstImg).not.toBeNull();
    expect(firstImg?.getAttribute("src")).not.toContain("try=");

    // Transient 503/error -> cover appears temporarily while retry timer ticks
    act(() => {
      firstImg?.dispatchEvent(new Event("error"));
    });
    expect(hostEl?.querySelector(".canvas-artifact-cover")).not.toBeNull();

    // After 1500ms backoff -> self-heals with try=1
    act(() => {
      vi.advanceTimersByTime(1550);
    });
    const retryImg = hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])");
    expect(retryImg).not.toBeNull();
    expect(retryImg?.getAttribute("src")).toContain("try=1");

    act(() => {
      retryImg?.dispatchEvent(new Event("load"));
    });
    expect(hostEl?.querySelector(".canvas-artifact-cover")).toBeNull();
    expect(
      hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])")?.style.opacity,
    ).toBe("1");
  });

  it("adopts wide 1728x7673 thumbnail dimensions without re-fetching thumbnail URL and mounts live iframe at 1728px", () => {
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(600);
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(2664);

    try {
      const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
        agentId: "bot-1",
        locale: "zh-CN",
      });
      const renderPreview = uiHost.renderArtifactPreview!;
      const onContentSizeChange = vi.fn();

      const renderCard = (active: boolean) => {
        act(() => {
          root?.render(
            <div style={{ width: 600, height: 2664 }}>
              {renderPreview({
                src: "/api/loom/files/agent/bot-1/figma/MacBook-Pro-16-1/preview.html?live=1",
                title: "MacBook Pro 16",
                presentation: false,
                detail: true,
                nearby: true,
                active,
                viewportWidth: 1440,
                allowPointerEvents: false,
                onContentSizeChange,
                onFrameReady: vi.fn(),
              })}
            </div>,
          );
        });
      };

      renderCard(false);
      const img = hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])");
      expect(img).not.toBeNull();
      const thumbSrcBefore = img?.getAttribute("src") ?? "";
      expect(thumbSrcBefore).toContain("w=1440");

      Object.defineProperty(img!, "naturalWidth", { configurable: true, value: 1728 });
      Object.defineProperty(img!, "naturalHeight", { configurable: true, value: 7673 });
      act(() => {
        img?.dispatchEvent(new Event("load"));
      });

      expect(onContentSizeChange).toHaveBeenCalledWith({ width: 1728, height: 7673 });
      expect(
        hostEl
          ?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])")
          ?.getAttribute("src"),
      ).toBe(thumbSrcBefore);

      renderCard(true);
      act(() => {
        vi.advanceTimersByTime(180);
      });
      const iframe = hostEl?.querySelector("iframe");
      expect(iframe).not.toBeNull();
      expect(iframe?.style.width).toBe("1728px");
      expect(iframe?.style.height).toBe("7673px");
      expect(iframe?.style.transform).toContain(`scale(${600 / 1728})`);
    } finally {
      clientWidthSpy.mockRestore();
      clientHeightSpy.mockRestore();
    }
  });

  it("pins .min-h-screen and vh declarations to foldHeight and strips stabilizer artifacts on serialize", () => {
    const styleEl = document.createElement("style");
    styleEl.textContent = ".hero{min-height:100vh;padding-top:10svh;}";
    const section = document.createElement("section");
    section.id = "h";
    section.className = "min-h-screen";
    section.setAttribute("style", "height: calc(100vh - 40px); color: red;");
    section.textContent = "Hi";
    document.head.appendChild(styleEl);
    document.body.appendChild(section);

    try {
      stabilizeLiveCanvasIframeDocument(document, 900);

      const stabilizer = document.querySelector("style[data-loom-canvas-stabilizer]");
      expect(stabilizer).not.toBeNull();
      expect(stabilizer?.textContent).toContain(".min-h-screen{min-height:900px !important;}");
      expect(stabilizer?.textContent).toContain(
        "backdrop-filter:none!important;-webkit-backdrop-filter:none!important",
      );
      expect(stabilizer?.textContent).toContain("text-wrap:auto!important");
      expect(stabilizer?.textContent).toContain(
        ".hero{min-height:900px !important;padding-top:90px !important;}",
      );
      const token = section.getAttribute("data-loom-vh-id");
      expect(token).toBe("v1");
      expect(stabilizer?.textContent).toContain(
        '[data-loom-vh-id="v1"]{height:calc(900px - 40px) !important;}',
      );

      const serialized = serializeDocumentHtml(document);
      expect(serialized).not.toContain("data-loom-canvas-stabilizer");
      expect(serialized).not.toContain("data-loom-vh-id");
      expect(serialized).not.toContain("data-loom-canvas-backdrop");
      expect(serialized).not.toContain("data-loom-webgl-overexposed");
      expect(serialized).toContain("min-height:100vh");
    } finally {
      document.querySelector("style[data-loom-canvas-stabilizer]")?.remove();
      styleEl.remove();
      section.remove();
    }
  });

  it("detects unpremultiplied semi-transparent WebGL shaders without flagging premultiplied or opaque outputs", () => {
    expect(hasUnpremultipliedWebglShader("void main() { outColor = vec4(col, 0.55); }")).toBe(true);
    expect(hasUnpremultipliedWebglShader("void main() { gl_FragColor = vec4(base, .72); }")).toBe(
      true,
    );
    expect(
      hasUnpremultipliedWebglShader("void main() { outColor = vec4(col * 0.55, 0.55); }"),
    ).toBe(false);
    expect(hasUnpremultipliedWebglShader("void main() { outColor = vec4(col, 1.0); }")).toBe(false);
  });

  it("reveals scroll-reveal sections, expands fixed backdrops, and hides overexposed premultiplied WebGL canvases cleanly", () => {
    const backdrop = document.createElement("div");
    backdrop.className = "optics-fallback";
    backdrop.style.cssText = "position:fixed;inset:0;z-index:0;opacity:1;";
    backdrop.getBoundingClientRect = () =>
      ({ width: 1440, height: 900, top: 0, left: 0, right: 1440, bottom: 900 }) as DOMRect;

    const canvas = document.createElement("canvas");
    canvas.id = "optics-canvas";
    canvas.style.cssText = "position:fixed;inset:0;z-index:0;opacity:0.72;";
    const fakeProgram = {};
    const fakeShader = {};
    const fakeGl = {
      CURRENT_PROGRAM: 1,
      getContextAttributes: () => ({ alpha: true, premultipliedAlpha: true }),
      getParameter: () => fakeProgram,
      getAttachedShaders: () => [fakeShader],
      getShaderSource: () => "void main() { outColor = vec4(col, 0.55); }",
    };
    canvas.getContext = vi.fn((kind: string) =>
      kind === "webgl2" ? fakeGl : null,
    ) as unknown as typeof canvas.getContext;

    document.body.appendChild(backdrop);
    document.body.appendChild(canvas);

    try {
      stabilizeLiveCanvasIframeDocument(document, 900);
      const stabilizer = document.querySelector("style[data-loom-canvas-stabilizer]");
      expect(stabilizer?.textContent).toContain(
        ".reveal:not([aria-hidden='true']):not([hidden]):not(.is-hidden)",
      );
      expect(backdrop.getAttribute("data-loom-canvas-backdrop")).toBe("1");
      expect(canvas.getAttribute("data-loom-webgl-overexposed")).toBe("1");

      // Re-running stabilization must be idempotent (never strip & re-add backdrop/webgl attributes,
      // which previously triggered layout/WebGL flicker loops on every resize tick).
      const removeAttrSpy = vi.spyOn(backdrop, "removeAttribute");
      const removeCanvasAttrSpy = vi.spyOn(canvas, "removeAttribute");
      stabilizeLiveCanvasIframeDocument(document, 900);
      expect(removeAttrSpy).not.toHaveBeenCalledWith("data-loom-canvas-backdrop");
      expect(removeCanvasAttrSpy).not.toHaveBeenCalledWith("data-loom-webgl-overexposed");
      expect(backdrop.getAttribute("data-loom-canvas-backdrop")).toBe("1");
      expect(canvas.getAttribute("data-loom-webgl-overexposed")).toBe("1");
      removeAttrSpy.mockRestore();
      removeCanvasAttrSpy.mockRestore();

      const serialized = serializeDocumentHtml(document);
      expect(serialized).not.toContain("data-loom-canvas-backdrop");
      expect(serialized).not.toContain("data-loom-webgl-overexposed");
    } finally {
      document.querySelector("style[data-loom-canvas-stabilizer]")?.remove();
      backdrop.remove();
      canvas.remove();
    }
  });

  it("ignores a stale stretched iframe viewport floor when measuring live webpage document height", () => {
    const fakeDoc = {
      defaultView: { innerHeight: 12344 },
      documentElement: { scrollHeight: 12344 },
      body: { scrollHeight: 4619, hasAttribute: () => false },
      querySelector: () => null,
    } as unknown as Document;

    const measured = measureLiveWebDocumentSize(fakeDoc, 1440, 900, false);
    expect(measured).toEqual({ width: 1440, height: 4619 });
  });

  it("keeps static thumbnail mounted beneath live iframe and ignores stale async iframe onLoad after src changes", async () => {
    const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
      agentId: "bot-1",
      locale: "zh-CN",
    });
    const renderPreview = uiHost.renderArtifactPreview!;
    const onVisualReady = vi.fn();
    const onContentSizeChange = vi.fn();

    let resolveFonts!: () => void;
    const fontsReady = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });

    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(600);
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(800);

    try {
      const renderAt = (src: string, active: boolean) => {
        act(() => {
          root?.render(
            <div style={{ width: 600, height: 800 }}>
              {renderPreview({
                src,
                title: "Race Guard Page",
                presentation: false,
                detail: true,
                nearby: true,
                active,
                viewportWidth: 1440,
                allowPointerEvents: false,
                onContentSizeChange,
                onVisualReady,
                onFrameReady: vi.fn(),
              })}
            </div>,
          );
        });
      };

      // 1. Load static thumbnail while unselected
      renderAt("/api/loom/files/agent/bot-1/outputs/pages/race.html?live=1", false);
      const staticImg = hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])");
      expect(staticImg).not.toBeNull();
      act(() => {
        staticImg?.dispatchEvent(new Event("load"));
      });
      expect(onVisualReady).toHaveBeenCalledTimes(1);

      // 2. Select card -> live iframe wakes, static <img> remains mounted underneath!
      renderAt("/api/loom/files/agent/bot-1/outputs/pages/race.html?live=1", true);
      act(() => {
        vi.advanceTimersByTime(180);
      });
      expect(hostEl?.querySelector("img:not([data-thumb-preload])")).toBe(staticImg);
      const iframe = hostEl?.querySelector<HTMLIFrameElement>("iframe");
      expect(iframe).not.toBeNull();
      expect(iframe?.style.opacity).toBe("0");

      // Stub contentDocument with slow fonts.ready and real 2600px height
      const fakeDoc = {
        head: document.createElement("head"),
        body: {
          scrollHeight: 2600,
          hasAttribute: () => false,
          getAttribute: () => "",
          querySelectorAll: () => [],
        },
        documentElement: { scrollHeight: 2600 },
        styleSheets: [],
        fonts: { ready: fontsReady },
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: (tag: string) => document.createElement(tag),
      };
      Object.defineProperty(iframe, "contentDocument", {
        configurable: true,
        get: () => fakeDoc,
      });

      // Fire load on rev 1, then immediately switch src to rev 2 while fonts.ready is still pending
      act(() => {
        iframe?.dispatchEvent(new Event("load"));
      });
      expect(onContentSizeChange).toHaveBeenCalledWith({ width: 1440, height: 2600 });

      renderAt("/api/loom/files/agent/bot-1/outputs/pages/race.html?live=2", true);
      await act(async () => {
        resolveFonts();
        await Promise.resolve();
      });

      // Stale rev-1 onLoad must NOT flip rev-2 iframe opaque or emit duplicate onVisualReady
      expect(hostEl?.querySelector<HTMLIFrameElement>("iframe")?.style.opacity).toBe("0");
      expect(onVisualReady).toHaveBeenCalledTimes(1);

      // Late static thumbnail dimensions must NOT overwrite the already live-measured 2600px height
      Object.defineProperty(staticImg, "naturalWidth", { configurable: true, value: 1440 });
      Object.defineProperty(staticImg, "naturalHeight", { configurable: true, value: 900 });
      onContentSizeChange.mockClear();
      act(() => {
        staticImg?.dispatchEvent(new Event("load"));
      });
      expect(onContentSizeChange).not.toHaveBeenCalled();
    } finally {
      clientWidthSpy.mockRestore();
      clientHeightSpy.mockRestore();
    }
  });

  it("keeps stabilizer last in <head> for late-injected vh styles and collapses sticky scroll-spacer tracks cleanly", () => {
    const firstStyle = document.createElement("style");
    firstStyle.textContent = ".initial-hero { min-height: 100vh; }";
    document.head.appendChild(firstStyle);

    const track = document.createElement("section");
    track.style.cssText = "height: 2700px; position: relative;";
    track.getBoundingClientRect = () =>
      ({ width: 1440, height: 2700, top: 0, left: 0, right: 1440, bottom: 2700 }) as DOMRect;
    const stickyStage = document.createElement("div");
    stickyStage.style.cssText = "position: sticky; top: 0; height: 900px;";
    stickyStage.getBoundingClientRect = () =>
      ({ width: 1440, height: 900, top: 0, left: 0, right: 1440, bottom: 900 }) as DOMRect;
    track.appendChild(stickyStage);
    document.body.appendChild(track);

    const lateStyle = document.createElement("style");
    lateStyle.textContent = ".late-tailwind { min-height: 100vh; }";

    try {
      stabilizeLiveCanvasIframeDocument(document, 900);
      expect(track.getAttribute("data-loom-canvas-sticky-track")).toBe("1");

      // Simulate Tailwind CDN appending a new stylesheet AFTER the stabilizer
      document.head.appendChild(lateStyle);
      stabilizeLiveCanvasIframeDocument(document, 900);

      const stabilizer = document.querySelector("style[data-loom-canvas-stabilizer]");
      expect(document.head.lastElementChild).toBe(stabilizer);
      expect(stabilizer?.textContent).toContain(".late-tailwind{min-height:900px !important;}");
      expect(stabilizer?.textContent).toContain(
        "[data-loom-canvas-sticky-track='1']{height:auto!important;min-height:0!important;}",
      );

      // Saving/serializing strips the transient sticky-track attribute so detail view stays intact
      const serialized = serializeDocumentHtml(document);
      expect(serialized).not.toContain("data-loom-canvas-sticky-track");
      expect(serialized).not.toContain("data-loom-canvas-stabilizer");
    } finally {
      document.querySelector("style[data-loom-canvas-stabilizer]")?.remove();
      firstStyle.remove();
      lateStyle.remove();
      track.remove();
    }
  });

  it("extracts space-scoped agent file paths so zoomed-out presentations and webpages render static thumbnails instead of text cover", () => {
    window.localStorage.setItem("odb:space-id", "space-123");
    try {
      const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
        agentId: "bot-1",
        locale: "zh-CN",
      });
      const renderPreview = uiHost.renderArtifactPreview!;

      act(() => {
        root?.render(
          <div style={{ width: 640, height: 360 }}>
            {renderPreview({
              src: "/api/loom/spaces/space-123/files/agent/bot-1/outputs/presentations/%E5%B9%B4%E5%BA%A6%E5%A4%8D%E7%9B%98-demo.html?live=1",
              title: "2026 年度复盘（示例）",
              presentation: true,
              detail: false,
              nearby: true,
              active: false,
              allowPointerEvents: false,
              onFrameReady: vi.fn(),
            })}
          </div>,
        );
      });

      const thumbImg = hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])");
      expect(thumbImg).not.toBeNull();
      expect(thumbImg?.getAttribute("src")).toContain(
        "/api/loom/spaces/space-123/agents/bot-1/thumbnails/render?path=",
      );
      expect(thumbImg?.getAttribute("src")).toContain("mode=presentation");
      expect(hostEl?.querySelector(".canvas-artifact-cover")).toBeNull();
      expect(hostEl?.querySelector("iframe")).toBeNull();
    } finally {
      window.localStorage.removeItem("odb:space-id");
    }
  });

  it("falls back to server full-page renderUrl when desktop offscreen captureHtml fails instead of showing a blank cover", async () => {
    vi.useRealTimers();
    const captureHtml = vi.fn(async () => ({ ok: false, error: "cdp-capture-failed" }));
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 404 }));
    (
      window as unknown as { odbDesktop?: { thumbnail: { captureHtml: typeof captureHtml } } }
    ).odbDesktop = {
      thumbnail: { captureHtml },
    };

    try {
      const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
        agentId: "bot-1",
        locale: "zh-CN",
      });
      const renderPreview = uiHost.renderArtifactPreview!;

      act(() => {
        root?.render(
          <div style={{ width: 600, height: 800 }}>
            {renderPreview({
              src: "/api/loom/files/agent/bot-1/outputs/pages/cdp-fallback.html?live=1",
              title: "Tall Landing Page",
              presentation: false,
              detail: false,
              nearby: true,
              active: false,
              viewportWidth: 1440,
              allowPointerEvents: false,
              onFrameReady: vi.fn(),
            })}
          </div>,
        );
      });

      await vi.waitFor(() => {
        expect(captureHtml).toHaveBeenCalledTimes(1);
      });
      expect(captureHtml).toHaveBeenCalledWith(
        expect.objectContaining({
          fullPage: true,
          viewportWidth: 1440,
        }),
      );

      await vi.waitFor(() => {
        const img = hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])");
        expect(img?.getAttribute("src")).toContain(
          "/api/loom/agents/bot-1/thumbnails/render?path=",
        );
        expect(img?.getAttribute("src")).toContain("mode=canvas&w=1440");
      });
      expect(hostEl?.querySelector("iframe")).toBeNull();
      expect(hostEl?.querySelector(".canvas-artifact-cover")).toBeNull();
    } finally {
      delete (window as unknown as { odbDesktop?: unknown }).odbDesktop;
      fetchSpy.mockRestore();
    }
  });

  it("hides the static thumbnail bitmap once the live iframe finishes loading and restores it on deselect", async () => {
    const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
      agentId: "bot-1",
      locale: "zh-CN",
    });
    const renderPreview = uiHost.renderArtifactPreview!;

    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(600);
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(800);

    const renderCard = (active: boolean) => {
      act(() => {
        root?.render(
          <div style={{ width: 600, height: 800 }}>
            {renderPreview({
              src: "/api/loom/files/agent/bot-1/outputs/pages/hide-under-live.html?v=1",
              title: "Hide Under Live",
              presentation: false,
              detail: true,
              nearby: true,
              active,
              viewportWidth: 1440,
              allowPointerEvents: false,
              onFrameReady: vi.fn(),
            })}
          </div>,
        );
      });
    };

    try {
      renderCard(false);
      const img = hostEl?.querySelector<HTMLImageElement>("img:not([data-thumb-preload])");
      expect(img).not.toBeNull();
      act(() => {
        img?.dispatchEvent(new Event("load"));
      });
      expect(img?.style.opacity).toBe("1");
      expect(img?.style.visibility).toBe("visible");

      renderCard(true);
      act(() => {
        vi.advanceTimersByTime(180);
      });
      const iframe = hostEl?.querySelector<HTMLIFrameElement>("iframe");
      expect(iframe).not.toBeNull();
      await act(async () => {
        iframe?.dispatchEvent(new Event("load"));
        await Promise.resolve();
      });
      expect(hostEl?.querySelector("img:not([data-thumb-preload])")).toBe(img);
      expect(img?.style.opacity).toBe("0");
      expect(img?.style.visibility).toBe("hidden");

      renderCard(false);
      expect(hostEl?.querySelector("iframe")).toBeNull();
      expect(img?.style.opacity).toBe("1");
      expect(img?.style.visibility).toBe("visible");
    } finally {
      clientWidthSpy.mockRestore();
      clientHeightSpy.mockRestore();
    }
  });
});
