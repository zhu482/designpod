import type { ProjectFileDragPayload } from "@designpod/canvas-contracts";
import { PROJECT_FILE_DRAG_MIME } from "@designpod/canvas-contracts";
import { formatCompactBrowserUrl } from "@designpod/canvas-contracts/browser-protocol";
import {
  ArrowLeft,
  BookmarkPlus,
  Camera,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Home,
  Images,
  PanelTopOpen,
  Plus,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import React from "react";
import { BrowserInspirationHome, resolveBrowserAddressInput } from "./browser-inspiration";
import { formatWorkspaceFileTitle } from "./html-thumbnail";
import { buildLoomFileUrl } from "./ipc-transport";
import { isZhLocale, pickLocaleText } from "./locale-utils";
import type { LoomCanvasBackend, LoomCanvasFileInfo, LoomCollectorBrowserState } from "./types";

const EMPTY_STATE: LoomCollectorBrowserState = {
  url: "",
  title: "",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  viewportMode: "mobile",
  loadError: null,
};

function formatDisplayUrl(raw: string): string {
  return formatCompactBrowserUrl(raw);
}

export interface CollectorBrowserTabProps {
  active: boolean;
  agentId: string;
  serverId?: string | undefined;
  locale?: string | null;
  backend: LoomCanvasBackend;
  files: readonly LoomCanvasFileInfo[];
  onNotice: (message: string | null) => void;
  onFilesMutated?: () => void;
  onAddFileToCanvas: (file: LoomCanvasFileInfo) => void;
  onStateChange?: (state: LoomCollectorBrowserState) => void;
}

export function CollectorBrowserTab({
  active,
  agentId,
  serverId,
  locale,
  backend,
  files,
  onNotice,
  onFilesMutated,
  onAddFileToCanvas,
  onStateChange,
}: CollectorBrowserTabProps) {
  const zh = isZhLocale(locale);
  const t = (zhText: string, enText: string) => pickLocaleText(locale, zhText, enText);
  const [browserState, setBrowserState] = React.useState<LoomCollectorBrowserState>(EMPTY_STATE);
  const [addressDraft, setAddressDraft] = React.useState("");
  const [editingAddress, setEditingAddress] = React.useState(false);
  const [capturing, setCapturing] = React.useState(false);
  const [trayExpanded, setTrayExpanded] = React.useState(false);
  const [isIntersecting, setIsIntersecting] = React.useState(true);
  const [liveFrame, setLiveFrame] = React.useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);
  const [streamStalled, setStreamStalled] = React.useState(false);
  const [extractingImages, setExtractingImages] = React.useState(false);
  const [extractedImages, setExtractedImages] = React.useState<
    readonly { src: string; alt: string; width: number; height: number }[] | null
  >(null);
  const [savingImageUrl, setSavingImageUrl] = React.useState<string | null>(null);

  const viewportRef = React.useRef<HTMLDivElement>(null);
  const imgRef = React.useRef<HTMLImageElement>(null);
  const lastMoveSentAtRef = React.useRef(0);
  const lastBoundsKeyRef = React.useRef<string>("");
  const overlayOpenRef = React.useRef(false);
  const editingAddressRef = React.useRef(false);
  editingAddressRef.current = editingAddress;
  const usesStreamMode = Boolean(
    backend.collectorBrowserStreamUrl && !backend.collectorBrowserSetBounds,
  );

  const collectedFiles = React.useMemo(
    () =>
      files
        .filter((item) => item.path.replace(/\\/g, "/").startsWith("inputs/collected/"))
        .sort((a, b) => b.mtimeMs - a.mtimeMs),
    [files],
  );

  // Hydrate initial collector state on mount
  React.useEffect(() => {
    let mounted = true;
    void backend
      .collectorBrowserGetState?.()
      .then((state) => {
        if (!mounted || !state) return;
        const normalizedState: LoomCollectorBrowserState = { ...state, viewportMode: "mobile" };
        setBrowserState(normalizedState);
        onStateChange?.(normalizedState);
        if (!editingAddressRef.current) {
          setAddressDraft(formatDisplayUrl(normalizedState.url));
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [backend, onStateChange]);

  // Subscribe to main-process collector events (state updates, right-click captures, errors)
  React.useEffect(() => {
    const unsub = backend.subscribeCollectorBrowserEvent?.((event) => {
      if (event.type === "state") {
        const normalizedState: LoomCollectorBrowserState = {
          ...event.state,
          viewportMode: "mobile",
        };
        setBrowserState(normalizedState);
        onStateChange?.(normalizedState);
        if (!editingAddressRef.current) {
          setAddressDraft(formatDisplayUrl(normalizedState.url));
        }
      } else if (event.type === "captured-to-canvas") {
        if (event.agentId === agentId) {
          onFilesMutated?.();
          onAddFileToCanvas(event.file);
          setTrayExpanded(true);
        }
      } else if (event.type === "captured-to-library") {
        onNotice(zh ? `已存到资料库「${event.name}」` : `Saved to library "${event.name}"`);
      } else if (event.type === "error") {
        onNotice(event.message);
      }
    });
    return () => {
      unsub?.();
    };
  }, [agentId, backend, onAddFileToCanvas, onFilesMutated, onNotice, onStateChange, zh]);

  const hideNativeView = React.useCallback(() => {
    if (lastBoundsKeyRef.current === "hidden") return;
    lastBoundsKeyRef.current = "hidden";
    void backend.collectorBrowserSetBounds?.({ visible: false }).catch(() => undefined);
  }, [backend]);

  const syncBounds = React.useCallback(() => {
    if (
      !active ||
      !browserState.url ||
      browserState.loadError ||
      !isIntersecting ||
      overlayOpenRef.current ||
      extractedImages !== null
    ) {
      hideNativeView();
      return;
    }
    const el = viewportRef.current;
    if (!el || !el.isConnected) {
      hideNativeView();
      return;
    }
    const rect = el.getBoundingClientRect();
    // Reserve 6px on the right edge so the drawer resize handle stays uncovered above the native view
    const x = Math.round(rect.left);
    const y = Math.round(rect.top);
    const width = Math.round(rect.width) - 6;
    const height = Math.round(rect.height);
    if (width < 24 || height < 24 || x + width <= 0 || y + height <= 0) {
      hideNativeView();
      return;
    }
    const key = `${agentId}:${x},${y},${width},${height}`;
    if (lastBoundsKeyRef.current === key) return;
    lastBoundsKeyRef.current = key;
    void backend
      .collectorBrowserSetBounds?.({
        visible: true,
        agentId,
        x,
        y,
        width,
        height,
      })
      .catch(() => undefined);
  }, [
    active,
    agentId,
    backend,
    browserState.loadError,
    browserState.url,
    extractedImages,
    hideNativeView,
    isIntersecting,
  ]);

  // Track intersection visibility so switching outer tabs hides the native WebContentsView immediately
  React.useEffect(() => {
    const el = viewportRef.current;
    if (!el || !browserState.url || typeof IntersectionObserver === "undefined") {
      setIsIntersecting(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setIsIntersecting(Boolean(entry && entry.isIntersecting && entry.intersectionRatio > 0.05));
      },
      { threshold: [0, 0.05, 0.5] },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [browserState.url]);

  React.useEffect(() => {
    const onInspectorVisibility = (event: Event) => {
      if (
        !(event instanceof CustomEvent) ||
        typeof event.detail !== "object" ||
        event.detail === null
      )
        return;
      if (event.detail.open === true) {
        overlayOpenRef.current = true;
        hideNativeView();
      } else {
        overlayOpenRef.current = false;
        syncBounds();
      }
    };
    window.addEventListener("loom:inspector-visibility-changed", onInspectorVisibility);
    return () => {
      window.removeEventListener("loom:inspector-visibility-changed", onInspectorVisibility);
    };
  }, [hideNativeView, syncBounds]);

  // Continuously sync bounds on resize, layout shift, drawer width drag, or side-panel drag
  React.useEffect(() => {
    syncBounds();
    if (!active || !browserState.url) return;

    let rafId: number | null = null;
    const scheduleSync = () => {
      if (rafId != null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncBounds();
      });
    };

    const el = viewportRef.current;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleSync) : null;
    if (ro && el) {
      ro.observe(el);
      const sidebar = el.closest(".loom-assets-sidebar");
      if (sidebar) ro.observe(sidebar);
      if (document.body) ro.observe(document.body);
    }

    // Also poll briefly during CSS width transition (220ms drawer open animation)
    const transitionTimer = window.setInterval(scheduleSync, 120);
    const stopPollTimer = window.setTimeout(() => window.clearInterval(transitionTimer), 600);

    window.addEventListener("resize", scheduleSync);
    window.addEventListener("scroll", scheduleSync, true);

    return () => {
      if (rafId != null) window.cancelAnimationFrame(rafId);
      window.clearInterval(transitionTimer);
      window.clearTimeout(stopPollTimer);
      ro?.disconnect();
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("scroll", scheduleSync, true);
    };
  }, [active, browserState.url, syncBounds, trayExpanded, collectedFiles.length]);

  // Always detach native WebContentsView on unmount
  React.useEffect(() => {
    return () => {
      lastBoundsKeyRef.current = "hidden";
      void backend.collectorBrowserSetBounds?.({ visible: false }).catch(() => undefined);
    };
  }, [backend]);

  const navigate = React.useCallback(
    async (action: "load" | "back" | "forward" | "reload" | "home", options?: { url?: string }) => {
      if (!backend.collectorBrowserNavigate) return;
      if (action === "home" || action === "load" || action === "reload") {
        setLiveFrame(null);
        setStreamStalled(false);
      }
      try {
        const next = await backend.collectorBrowserNavigate({
          action,
          ...(options?.url ? { url: options.url } : {}),
          ...(action === "load" ? { mode: "mobile" as const } : {}),
        });
        const normalizedNext: LoomCollectorBrowserState = { ...next, viewportMode: "mobile" };
        setBrowserState(normalizedNext);
        onStateChange?.(normalizedNext);
        if (!editingAddressRef.current) {
          setAddressDraft(formatDisplayUrl(normalizedNext.url));
        }
      } catch (error) {
        onNotice(error instanceof Error ? error.message : t("页面加载失败", "Failed to load page"));
      }
    },
    [backend, locale, onNotice, onStateChange],
  );

  const handleOpenRawQuery = React.useCallback(
    (raw: string) => {
      const resolved = resolveBrowserAddressInput(raw);
      if (!resolved) return;
      setEditingAddress(false);
      void navigate("load", { url: resolved });
    },
    [navigate],
  );

  const handleSubmitAddress = (event: React.FormEvent) => {
    event.preventDefault();
    handleOpenRawQuery(addressDraft);
  };

  const onStateChangeRef = React.useRef(onStateChange);
  onStateChangeRef.current = onStateChange;
  const hasStreamPage = Boolean(browserState.url);

  // Connect live SSE screencast stream when running via agent-browser backend
  React.useEffect(() => {
    if (!usesStreamMode || !active || !hasStreamPage || !backend.collectorBrowserStreamUrl) {
      setStreamStalled(false);
      return;
    }
    setStreamStalled(false);
    let receivedFrame = false;
    const stallTimer = window.setTimeout(() => {
      if (!receivedFrame) {
        setStreamStalled(true);
      }
    }, 10_000);

    const source = new EventSource(backend.collectorBrowserStreamUrl, { withCredentials: true });
    source.addEventListener("frame", (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as {
          data?: string;
          metadata?: { deviceWidth?: number; deviceHeight?: number };
        };
        if (msg.data) {
          receivedFrame = true;
          setStreamStalled(false);
          setLiveFrame((prev) => ({
            src: `data:image/jpeg;base64,${msg.data}`,
            width: msg.metadata?.deviceWidth ?? prev?.width ?? 430,
            height: msg.metadata?.deviceHeight ?? prev?.height ?? 844,
          }));
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });
    let errorStallTimer: number | null = null;
    source.addEventListener("state", (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as {
          state?: LoomCollectorBrowserState;
        };
        if (msg.state) {
          const normalizedState: LoomCollectorBrowserState = {
            ...msg.state,
            viewportMode: "mobile",
          };
          setBrowserState(normalizedState);
          onStateChangeRef.current?.(normalizedState);
          if (!editingAddressRef.current) {
            setAddressDraft(formatDisplayUrl(normalizedState.url));
          }
          if (!normalizedState.url) {
            setLiveFrame(null);
            setStreamStalled(false);
          }
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });
    source.onerror = () => {
      if (!receivedFrame && errorStallTimer === null) {
        errorStallTimer = window.setTimeout(() => {
          errorStallTimer = null;
          if (!receivedFrame) setStreamStalled(true);
        }, 3_000);
      }
    };
    return () => {
      window.clearTimeout(stallTimer);
      if (errorStallTimer !== null) window.clearTimeout(errorStallTimer);
      source.close();
    };
  }, [active, backend.collectorBrowserStreamUrl, hasStreamPage, usesStreamMode]);

  const mapPointerCoords = React.useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const target = imgRef.current;
      if (!target) return null;
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const vw = liveFrame?.width || 430;
      const vh = liveFrame?.height || 844;
      const x = Math.max(0, Math.min(vw, Math.round(((clientX - rect.left) / rect.width) * vw)));
      const y = Math.max(0, Math.min(vh, Math.round(((clientY - rect.top) / rect.height) * vh)));
      return { x, y };
    },
    [liveFrame?.height, liveFrame?.width],
  );

  const sendBrowserInput = React.useCallback(
    (payload: Record<string, unknown>) => {
      if (!backend.collectorBrowserSendInput) return;
      void backend.collectorBrowserSendInput(payload).catch(() => undefined);
    },
    [backend],
  );

  const handleCaptureViewport = async (target: "canvas" | "personal-asset" = "canvas") => {
    if (!backend.collectorBrowserCapturePage || !browserState.url || capturing) return;
    setCapturing(true);
    try {
      const res = await backend.collectorBrowserCapturePage({ agentId, target });
      if (!res.ok) {
        onNotice(t("当前画面暂无法截取", "Unable to capture current view"));
      } else if (target === "personal-asset") {
        onFilesMutated?.();
        onNotice(t("已截屏存到资料库", "Screenshot saved to library"));
      } else if (res.file) {
        onFilesMutated?.();
        onAddFileToCanvas(res.file);
        setTrayExpanded(true);
        onNotice(t("已截屏并添加到画布", "Screenshot added to canvas"));
      }
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : t("截取画面失败", "Failed to capture screenshot"),
      );
    } finally {
      setCapturing(false);
    }
  };

  const handleExtractImages = async () => {
    if (!backend.collectorBrowserExtractPage || !browserState.url || extractingImages) return;
    if (extractedImages !== null) {
      setExtractedImages(null);
      return;
    }
    setExtractingImages(true);
    try {
      const res = await backend.collectorBrowserExtractPage();
      setExtractedImages(res.images ?? []);
      if (!res.images?.length) {
        onNotice(
          t(
            "当前页面未检测到可抓取的大图，可直接用相机截屏",
            "No large images detected on this page. Use the camera button to capture a screenshot.",
          ),
        );
      }
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : t("抓取页面图片失败", "Failed to extract page images"),
      );
    } finally {
      setExtractingImages(false);
    }
  };

  const handleSaveExtractedImage = async (
    img: { src: string; alt: string },
    target: "canvas" | "personal-asset",
  ) => {
    if (!backend.collectorBrowserSaveImage || savingImageUrl) return;
    setSavingImageUrl(img.src);
    try {
      const res = await backend.collectorBrowserSaveImage({
        agentId,
        imageUrl: img.src,
        title: img.alt || browserState.title || "web-image",
        target,
      });
      if (!res.ok) {
        onNotice(t("保存图片失败", "Failed to save image"));
        return;
      }
      if (target === "personal-asset") {
        onNotice(t("已存到资料库", "Saved to library"));
      } else if (res.file) {
        onFilesMutated?.();
        onAddFileToCanvas(res.file);
        setTrayExpanded(true);
        onNotice(t("已添加到画布", "Added to canvas"));
      }
    } catch (error) {
      onNotice(error instanceof Error ? error.message : t("抓取图片失败", "Failed to save image"));
    } finally {
      setSavingImageUrl(null);
    }
  };

  const handlePromoteToCanvasNode = () => {
    window.dispatchEvent(
      new CustomEvent("loom:create-browser-node", {
        detail: {
          url: browserState.url || "",
          title: browserState.title || t("浏览器", "Browser"),
          mode: "mobile",
        },
      }),
    );
    onNotice(t("已在画布创建浏览器节点", "Created browser node on canvas"));
  };

  const handleBack = () => {
    if (browserState.canGoBack) {
      void navigate("back");
    } else if (browserState.url) {
      void navigate("home");
    }
  };

  const handleOpenInBuiltIn = () => {
    if (!browserState.url) return;
    if (backend.openInBuiltInBrowser) {
      void backend.openInBuiltInBrowser(browserState.url);
    } else {
      void backend.openExternalUrl(browserState.url);
    }
  };

  const hasPage = Boolean(browserState.url);

  return (
    <div className="loom-collector-tab" data-testid="loom-collector-tab">
      <div className="loom-collector-bar">
        <button
          type="button"
          className="loom-collector-nav-btn"
          title={browserState.canGoBack ? t("后退", "Back") : t("返回灵感首页", "Back to home")}
          aria-label={t("后退", "Back")}
          disabled={!hasPage}
          onClick={handleBack}
        >
          <ArrowLeft size={14} />
        </button>

        <button
          type="button"
          className="loom-collector-nav-btn"
          title={t("刷新页面", "Reload page")}
          aria-label={t("刷新页面", "Reload page")}
          disabled={!hasPage}
          onClick={() => void navigate("reload")}
        >
          <RotateCw size={13} className={browserState.loading ? "loom-assets-spin" : undefined} />
        </button>

        <button
          type="button"
          className="loom-collector-nav-btn"
          title={t("灵感首页", "Inspiration home")}
          aria-label={t("灵感首页", "Inspiration home")}
          disabled={!hasPage}
          onClick={() => void navigate("home")}
        >
          <Home size={13.5} />
        </button>

        <form className="loom-collector-url-form" onSubmit={handleSubmitAddress}>
          <Search size={12.5} className="loom-collector-url-icon" />
          <input
            type="text"
            value={addressDraft}
            placeholder={t("输入网址或搜索灵感…", "Enter URL or search inspiration…")}
            aria-label={t("采集浏览器地址栏", "Collector browser address bar")}
            onFocus={(event) => {
              setEditingAddress(true);
              if (browserState.url) setAddressDraft(browserState.url);
              event.currentTarget.select();
            }}
            onBlur={() => {
              setEditingAddress(false);
              setAddressDraft(formatDisplayUrl(browserState.url));
            }}
            onChange={(event) => setAddressDraft(event.target.value)}
          />
        </form>

        <button
          type="button"
          className="loom-collector-nav-btn"
          title={t("放到画布（创建浏览器节点）", "Add to canvas (create browser node)")}
          aria-label={t("放到画布", "Add to canvas")}
          onClick={handlePromoteToCanvasNode}
        >
          <PanelTopOpen size={13.5} />
        </button>
      </div>

      {hasPage && !browserState.loadError ? (
        <div className="loom-collector-actions-bar">
          {backend.collectorBrowserExtractPage ? (
            <button
              type="button"
              className={`loom-collector-action-pill${extractedImages !== null ? " is-active" : ""}`}
              title={t("扒取本页图片", "Extract page images")}
              disabled={extractingImages}
              onClick={() => void handleExtractImages()}
            >
              <Images size={12.5} />
              <span>{t("扒图", "Images")}</span>
            </button>
          ) : null}

          <button
            type="button"
            className="loom-collector-action-pill is-primary"
            title={t("截取当前画面到画布", "Capture screenshot to canvas")}
            disabled={capturing}
            onClick={() => void handleCaptureViewport("canvas")}
          >
            <Camera size={12.5} />
            <span>{t("截屏到画布", "To canvas")}</span>
          </button>

          <button
            type="button"
            className="loom-collector-action-pill"
            title={t("截取当前画面存到资料库", "Capture screenshot to library")}
            disabled={capturing}
            onClick={() => void handleCaptureViewport("personal-asset")}
          >
            <BookmarkPlus size={12.5} />
            <span>{t("存资料库", "Save")}</span>
          </button>
        </div>
      ) : null}

      <div className="loom-collector-stage">
        {hasPage ? (
          browserState.loadError ? (
            <div className="loom-collector-error">
              <strong>{t("页面未能打开", "Page could not be loaded")}</strong>
              <p>{browserState.loadError}</p>
              <div className="loom-collector-error-actions">
                <button
                  type="button"
                  className="is-primary"
                  onClick={() => void navigate("reload")}
                >
                  {t("重试", "Retry")}
                </button>
                <button type="button" onClick={() => void navigate("home")}>
                  <Home size={12} />
                  {t("返回首页", "Back home")}
                </button>
                <button type="button" onClick={handleOpenInBuiltIn}>
                  <ExternalLink size={12} />
                  {t("在浏览器标签打开", "Open in Browser Tab")}
                </button>
              </div>
            </div>
          ) : (
            <div
              ref={viewportRef}
              className="loom-collector-viewport"
              data-testid="loom-collector-viewport"
              tabIndex={usesStreamMode ? 0 : undefined}
              onKeyDown={(event) => {
                if (!usesStreamMode) return;
                if (event.metaKey || event.ctrlKey) return;
                event.preventDefault();
                sendBrowserInput({
                  type: "input_keyboard",
                  eventType: "keyDown",
                  key: event.key,
                  code: event.code,
                  text: event.key.length === 1 ? event.key : undefined,
                });
              }}
              onKeyUp={(event) => {
                if (!usesStreamMode) return;
                if (event.metaKey || event.ctrlKey) return;
                event.preventDefault();
                sendBrowserInput({
                  type: "input_keyboard",
                  eventType: "keyUp",
                  key: event.key,
                  code: event.code,
                });
              }}
            >
              {browserState.loading ? <div className="loom-collector-progress" /> : null}
              {usesStreamMode ? (
                liveFrame ? (
                  <img
                    ref={imgRef}
                    src={liveFrame.src}
                    alt={browserState.title || browserState.url}
                    className="loom-collector-live-frame"
                    draggable={false}
                    onPointerDown={(event) => {
                      viewportRef.current?.focus();
                      const pos = mapPointerCoords(event.clientX, event.clientY);
                      if (!pos) return;
                      sendBrowserInput({
                        type: "input_mouse",
                        eventType: "mousePressed",
                        x: pos.x,
                        y: pos.y,
                        button:
                          event.button === 2 ? "right" : event.button === 1 ? "middle" : "left",
                        clickCount: event.detail || 1,
                      });
                    }}
                    onPointerUp={(event) => {
                      const pos = mapPointerCoords(event.clientX, event.clientY);
                      if (!pos) return;
                      sendBrowserInput({
                        type: "input_mouse",
                        eventType: "mouseReleased",
                        x: pos.x,
                        y: pos.y,
                        button:
                          event.button === 2 ? "right" : event.button === 1 ? "middle" : "left",
                        clickCount: event.detail || 1,
                      });
                    }}
                    onPointerMove={(event) => {
                      const now = Date.now();
                      if (now - lastMoveSentAtRef.current < 45) return;
                      lastMoveSentAtRef.current = now;
                      const pos = mapPointerCoords(event.clientX, event.clientY);
                      if (!pos) return;
                      sendBrowserInput({
                        type: "input_mouse",
                        eventType: "mouseMoved",
                        x: pos.x,
                        y: pos.y,
                      });
                    }}
                    onWheel={(event) => {
                      event.preventDefault();
                      const pos = mapPointerCoords(event.clientX, event.clientY);
                      if (!pos) return;
                      sendBrowserInput({
                        type: "input_mouse",
                        eventType: "mouseWheel",
                        x: pos.x,
                        y: pos.y,
                        deltaX: Math.round(event.deltaX),
                        deltaY: Math.round(event.deltaY),
                      });
                    }}
                  />
                ) : (
                  <div className="loom-collector-live-placeholder">
                    <span>
                      {streamStalled
                        ? t(
                            "实时画面暂未就绪，可能因后台重启或页面无响应",
                            "Live stream unavailable or timed out",
                          )
                        : t("正在加载实时网页画面…", "Loading live page stream…")}
                    </span>
                    {streamStalled ? (
                      <div className="loom-collector-error-actions">
                        <button
                          type="button"
                          className="is-primary"
                          onClick={() => void navigate("reload")}
                        >
                          {t("重新加载", "Reload")}
                        </button>
                        <button type="button" onClick={() => void navigate("home")}>
                          <Home size={12} />
                          {t("返回首页", "Back home")}
                        </button>
                      </div>
                    ) : null}
                  </div>
                )
              ) : null}

              {extractedImages !== null ? (
                <div
                  className="loom-collector-extract-overlay"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="loom-collector-extract-header">
                    <span>
                      {zh
                        ? `页面图片（${extractedImages.length}）`
                        : `Page images (${extractedImages.length})`}
                    </span>
                    <button
                      type="button"
                      className="loom-collector-nav-btn"
                      onClick={() => setExtractedImages(null)}
                      aria-label={t("关闭图片列表", "Close image list")}
                    >
                      <X size={13} />
                    </button>
                  </div>
                  {extractedImages.length === 0 ? (
                    <div className="loom-collector-extract-empty">
                      {t(
                        "未检测到页面大图，可点右上角相机直接截屏",
                        "No large images detected. Use the camera button to capture a screenshot.",
                      )}
                    </div>
                  ) : (
                    <div className="loom-collector-extract-grid">
                      {extractedImages.map((img) => (
                        <div key={img.src} className="loom-collector-extract-card">
                          <img
                            src={img.src}
                            alt={img.alt}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                          />
                          <div className="loom-collector-extract-actions">
                            <button
                              type="button"
                              disabled={savingImageUrl === img.src}
                              title={t("添加到画布", "Add to canvas")}
                              onClick={() => void handleSaveExtractedImage(img, "canvas")}
                            >
                              <Plus size={12} />
                            </button>
                            <button
                              type="button"
                              disabled={savingImageUrl === img.src}
                              title={t("存到资料库", "Save to library")}
                              onClick={() => void handleSaveExtractedImage(img, "personal-asset")}
                            >
                              <BookmarkPlus size={11.5} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )
        ) : (
          <BrowserInspirationHome
            variant="compact"
            locale={locale}
            testId="loom-collector-home"
            onOpenUrl={(url) => void navigate("load", { url })}
            onSubmitQuery={handleOpenRawQuery}
            footerTip={t(
              "浏览时右键网页图片即可添加到画布，或点击上方截屏按钮",
              "Right-click any image while browsing to add it to canvas, or use the capture bar above.",
            )}
          />
        )}
      </div>

      <div
        className={`loom-collector-tray${trayExpanded && collectedFiles.length > 0 ? " is-expanded" : ""}`}
      >
        <button
          type="button"
          className="loom-collector-tray-header"
          onClick={() => {
            if (collectedFiles.length > 0) setTrayExpanded((v) => !v);
          }}
          disabled={collectedFiles.length === 0}
        >
          <span className="loom-collector-tray-title">
            {t("已采集", "Collected")}
            {collectedFiles.length > 0 ? (
              <span className="loom-collector-tray-count">{collectedFiles.length}</span>
            ) : null}
          </span>
          {collectedFiles.length > 0 ? (
            <span className="loom-collector-tray-toggle">
              {trayExpanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            </span>
          ) : (
            <span className="loom-collector-tray-hint">
              {t("右键网页图片快速收集", "Right-click images to collect")}
            </span>
          )}
        </button>

        {trayExpanded && collectedFiles.length > 0 ? (
          <div className="loom-collector-tray-strip">
            {collectedFiles.slice(0, 20).map((file) => {
              const fileUrl = `${buildLoomFileUrl(agentId, file.path, serverId)}?v=${Math.floor(file.mtimeMs)}`;
              const name = formatWorkspaceFileTitle(file, locale);
              return (
                <div
                  key={file.path}
                  className="loom-collector-tray-item"
                  title={
                    zh ? `拖拽或点击添加到画布：${name}` : `Drag or click to add to canvas: ${name}`
                  }
                  draggable
                  onDragStart={(event) => {
                    const payload: ProjectFileDragPayload = {
                      projectId: agentId,
                      name: file.path,
                      size: file.size,
                      mtime: file.mtimeMs,
                      kind: "image",
                      mime: file.mimeType,
                    };
                    event.dataTransfer.effectAllowed = "copy";
                    event.dataTransfer.setData(PROJECT_FILE_DRAG_MIME, JSON.stringify(payload));
                    event.dataTransfer.setData("text/plain", file.path);
                  }}
                >
                  <img src={fileUrl} alt={name} draggable={false} loading="lazy" decoding="async" />
                  <div className="loom-collector-tray-item-actions">
                    <button
                      type="button"
                      title={t("添加到画布", "Add to canvas")}
                      onClick={() => onAddFileToCanvas(file)}
                    >
                      <Plus size={12} />
                    </button>
                    {backend.saveWorkspaceFileToPersonalAssets ? (
                      <button
                        type="button"
                        title={t("存到资料库", "Save to library")}
                        onClick={() => {
                          const draftDetail: {
                            agentId: string;
                            handled: boolean;
                            draft: {
                              name: string;
                              filename: string;
                              kind: "image";
                              mime: string;
                              size: number;
                              sourcePath: string;
                              previewUrl: string;
                            };
                            resolve?: (saved: boolean) => void;
                            reject?: (error: Error) => void;
                          } = {
                            agentId,
                            handled: false,
                            draft: {
                              name: name.replace(/\.[^.]+$/, "") || name,
                              filename: name,
                              kind: "image",
                              mime: file.mimeType || "image/png",
                              size: file.size,
                              sourcePath: file.path,
                              previewUrl: fileUrl,
                            },
                          };
                          const waitConfirm = new Promise<boolean>((resolve, reject) => {
                            draftDetail.resolve = resolve;
                            draftDetail.reject = reject;
                          });
                          window.dispatchEvent(
                            new CustomEvent("loom:open-library-save-draft", {
                              detail: draftDetail,
                            }),
                          );
                          if (draftDetail.handled) {
                            void waitConfirm.catch((error) =>
                              onNotice(
                                error instanceof Error
                                  ? error.message
                                  : t("保存失败", "Save failed"),
                              ),
                            );
                            return;
                          }
                          void backend
                            .saveWorkspaceFileToPersonalAssets?.({ agentId, path: file.path })
                            .then((saved) => {
                              onNotice(t("已存到资料库", "Saved to library"));
                              if (saved?.id) {
                                window.dispatchEvent(
                                  new CustomEvent("loom:open-library-inspector", {
                                    detail: { assetId: saved.id, agentId },
                                  }),
                                );
                              }
                            })
                            .catch((error) =>
                              onNotice(
                                error instanceof Error
                                  ? error.message
                                  : t("保存失败", "Save failed"),
                              ),
                            );
                        }}
                      >
                        <BookmarkPlus size={11.5} />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
