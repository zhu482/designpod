"use client";

import { Button } from "@loom/components";
import { useReactFlow } from "@xyflow/react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Compass,
  ExternalLink,
  Hand,
  Link2,
  Lock,
  Maximize2,
  Monitor,
  Pipette,
  Play,
  RefreshCw,
  Search,
  Smartphone,
} from "lucide-react";
import type React from "react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { getCanvasHostContext } from "../platform/api-base";
import { useCanvasLocale } from "../platform/canvas-locale";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "../platform/canvas-event-bus";
import { notifyCanvasToast } from "../platform/canvas-toast";
import type { BasicCanvasNodeData, CanvasBasicNode } from "./BasicCanvasNode";
import { CanvasSendToChatButton } from "./BasicCanvasNode";
import { CanvasCardMoreMenu } from "./CanvasCardMoreMenu";
import { CanvasSaveAssetButton } from "./CanvasSaveAssetButton";
import { CanvasOutputNode } from "./CanvasOutputNode";
import { useCanvasRenderDetail } from "./CanvasRenderPolicy";
import { excludedCanvasDownstreamKinds } from "./canvas-node-catalog";

export const BROWSER_CARD_DEFAULT_WIDTH = 640;
export const BROWSER_CARD_DEFAULT_HEIGHT = 460;

interface BrowserQuickSite {
  readonly name: string;
  readonly nameEn?: string;
  readonly url: string;
  readonly badge: string;
  readonly badgeEn?: string;
  readonly color: string;
}

const QUICK_SITES: readonly BrowserQuickSite[] = [
  { name: "Dribbble", url: "https://dribbble.com", badge: "Dr", color: "#ea4c89" },
  { name: "Behance", url: "https://www.behance.net", badge: "Bē", color: "#1769ff" },
  { name: "Pinterest", url: "https://www.pinterest.com", badge: "P", color: "#e60023" },
  { name: "Mobbin", url: "https://mobbin.com", badge: "Mb", color: "#171717" },
  { name: "花瓣", nameEn: "Huaban", url: "https://huaban.com", badge: "花", badgeEn: "Hb", color: "#f43f5e" },
  { name: "Awwwards", url: "https://www.awwwards.com", badge: "W.", color: "#262626" },
  { name: "Godly", url: "https://godly.website", badge: "G", color: "#6366f1" },
  { name: "小红书", nameEn: "RedNote", url: "https://www.xiaohongshu.com", badge: "红", badgeEn: "R", color: "#ff2442" },
];

interface BrowserAiCursor {
  x: number;
  y: number;
  targetBox?: { x: number; y: number; width: number; height: number };
  gesture?: "move" | "click" | "type" | "scroll" | "scan";
  seq: number;
}

interface BrowserAiActivity {
  active: boolean;
  actionKind: string;
  label: string;
  updatedAt: number;
  cursor?: BrowserAiCursor;
}

interface BrowserSessionState {
  sessionId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  viewportMode: "desktop" | "mobile";
  viewportWidth: number;
  viewportHeight: number;
  loadError: string | null;
  active: boolean;
  controlMode?: "idle" | "ai" | "user";
  aiActivity?: BrowserAiActivity | null;
}

function cursorGestureTag(gesture: BrowserAiCursor["gesture"] | undefined, isZh: boolean): string {
  switch (gesture) {
    case "click":
      return isZh ? "AI · 正在点击" : "AI · Clicking";
    case "type":
      return isZh ? "AI · 正在输入" : "AI · Typing";
    case "scroll":
      return isZh ? "AI · 正在滑动" : "AI · Scrolling";
    case "scan":
      return isZh ? "AI · 正在识别" : "AI · Scanning";
    default:
      return isZh ? "AI 操作中" : "AI acting";
  }
}

interface ExtractedDesignSpecs {
  colors: Array<{ hex: string; count: number; role: string }>;
  fonts: Array<{
    family: string;
    role: "display" | "body" | "mono";
    sizePx: number;
    weight: string;
  }>;
  layoutSummary: string;
  viewportWidth: number;
  viewportHeight: number;
}

interface DesktopNativeBrowserState {
  sessionId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  loadError: string | null;
}

interface DesktopNativeBrowser {
  sync: (input: { sessionId: string; visible: boolean }) => Promise<DesktopNativeBrowserState | null>;
  navigate: (input: {
    sessionId: string;
    action: "load" | "back" | "forward" | "reload" | "home";
    url?: string;
  }) => Promise<DesktopNativeBrowserState | null>;
  extract: (sessionId: string) => Promise<{
    url: string;
    title: string;
    designSpecs?: ExtractedDesignSpecs;
  } | null>;
  capture: (
    sessionId: string,
    fullPage?: boolean,
  ) => Promise<{ base64: string; title: string; url: string } | null>;
  onState: (listener: (state: DesktopNativeBrowserState) => void) => () => void;
}

interface BrowserSyncPayload {
  sessionId: string;
  nodeId?: string;
  url: string;
  title?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
  frameDataUrl?: string;
  source: "card" | "detail";
  updatedAt: number;
}

function getDesktopNativeBrowser(): DesktopNativeBrowser | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { odbDesktop?: { browser?: DesktopNativeBrowser } })
    .odbDesktop?.browser;
}

function getBrowserSyncCache(): Record<string, BrowserSyncPayload> {
  const w = window as unknown as { __loomBrowserSyncCache?: Record<string, BrowserSyncPayload> };
  if (!w.__loomBrowserSyncCache) w.__loomBrowserSyncCache = {};
  return w.__loomBrowserSyncCache;
}

function normalizeUrlForCompare(raw: string | undefined): string {
  if (!raw) return "";
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return raw.trim().replace(/\/+$/, "");
  }
}

function browserSessionIdForNode(nodeId: string): string {
  return `node-${nodeId.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 48)}`;
}

function formatCompactUrl(raw: string): string {
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./, "");
    const suffix = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${host}${suffix}${parsed.search}`;
  } catch {
    return raw;
  }
}

export const BrowserCanvasNode = memo(function BrowserCanvasNode({
  data,
  selected,
}: {
  data: BasicCanvasNodeData;
  selected?: boolean;
}) {
  const item: CanvasBasicNode = data.node;
  const isZh = useCanvasLocale() === "zh-CN";
  const { nearby } = useCanvasRenderDetail();
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === "undefined" ? true : document.visibilityState === "visible",
  );
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const onVisibility = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  const { setNodes } = useReactFlow();
  const sessionId = browserSessionIdForNode(item.id);
  const initialMode: "desktop" | "mobile" = item.browserMode === "mobile" ? "mobile" : "desktop";

  const selectSelfOnInteract = useCallback(
    (event?: React.PointerEvent) => {
      if (event && (event.shiftKey || event.metaKey || event.ctrlKey)) return;
      if (selected) return;
      setNodes((current) =>
        current.map((node) => {
          if (node.id === item.id) {
            return node.selected ? node : { ...node, selected: true };
          }
          return node.selected ? { ...node, selected: false } : node;
        }),
      );
    },
    [item.id, selected, setNodes],
  );

  const [state, setState] = useState<BrowserSessionState>({
    sessionId,
    url: item.browserUrl || "",
    title: item.browserTitle || "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    viewportMode: initialMode,
    viewportWidth: initialMode === "mobile" ? 430 : 1280,
    viewportHeight: initialMode === "mobile" ? 844 : 800,
    loadError: null,
    active: false,
  });
  const [addressDraft, setAddressDraft] = useState(() => formatCompactUrl(item.browserUrl || ""));
  const [editingAddress, setEditingAddress] = useState(false);
  const [liveFrame, setLiveFrame] = useState<{ src: string; width: number; height: number } | null>(
    null,
  );
  const [capturing, setCapturing] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [takingOver, setTakingOver] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const lastMoveAtRef = useRef(0);
  const editingAddressRef = useRef(false);
  editingAddressRef.current = editingAddress;
  const autoLoadedUrlRef = useRef<string>("");
  const pinnedFrameUrlRef = useRef<string>("");
  const serverUrlRef = useRef<string>("");
  const lastServerSyncUrlRef = useRef<string>("");
  const nativeBrowser = getDesktopNativeBrowser();

  const flashNotice = useCallback((msg: string) => {
    notifyCanvasToast(msg);
  }, []);

  const syncNodeMetaRef = useRef<(next: BrowserSessionState) => void>(() => {});
  const syncNodeMeta = useCallback(
    (next: BrowserSessionState) => {
      const nextUrl = next.url || "";
      const nextTitle = next.title || "";
      const clampedMode: "desktop" | "mobile" =
        next.viewportMode === "mobile" ? "mobile" : "desktop";
      if (
        nextUrl !== (item.browserUrl || "") ||
        nextTitle !== (item.browserTitle || "") ||
        clampedMode !== (item.browserMode || "desktop")
      ) {
        data.onPatch(item.id, {
          browserUrl: nextUrl,
          browserTitle: nextTitle,
          browserMode: clampedMode,
          ...(nextTitle ? { title: nextTitle.slice(0, 48) } : {}),
        });
      }
    },
    [data, item.browserMode, item.browserTitle, item.browserUrl, item.id],
  );
  syncNodeMetaRef.current = syncNodeMeta;

  const navigate = useCallback(
    async (
      action: "load" | "back" | "forward" | "reload" | "home" | "set-mode",
      options?: { url?: string; mode?: "desktop" | "mobile"; silentSyncOnly?: boolean },
    ) => {
      if (action === "load" && !options?.silentSyncOnly) {
        // Explicit navigation from canvas card unpins any previous detail screenshot so new frames render immediately.
        pinnedFrameUrlRef.current = "";
        setState((prev) => ({
          ...prev,
          loading: true,
          loadError: null,
          url: options?.url || prev.url,
          active: true,
        }));
      } else if (action === "reload" && !options?.silentSyncOnly) {
        pinnedFrameUrlRef.current = "";
        setState((prev) => ({ ...prev, loading: true, loadError: null }));
      }
      if (!options?.silentSyncOnly && nativeBrowser && action !== "set-mode") {
        void nativeBrowser
          .navigate({
            sessionId,
            action,
            ...(options?.url ? { url: options.url } : {}),
          })
          .catch(() => undefined);
      }
      try {
        const res = await fetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/navigate`,
          {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action,
              ...(options?.url ? { url: options.url } : {}),
              ...(options?.mode ? { mode: options.mode } : {}),
            }),
          },
        );
        const payload = (await res.json()) as BrowserSessionState & { error?: string };
        if (!res.ok) {
          throw new Error(payload.error || (isZh ? "浏览器导航失败" : "Browser navigation failed"));
        }
        serverUrlRef.current = payload.url || "";
        if (
          pinnedFrameUrlRef.current &&
          normalizeUrlForCompare(payload.url) === normalizeUrlForCompare(pinnedFrameUrlRef.current)
        ) {
          pinnedFrameUrlRef.current = "";
        }
        if (options?.silentSyncOnly) return;
        setState(payload);
        if (!editingAddressRef.current) {
          setAddressDraft(formatCompactUrl(payload.url));
        }
        syncNodeMetaRef.current(payload);
        if (payload.url) {
          const syncDetail: BrowserSyncPayload = {
            sessionId,
            nodeId: item.id,
            url: payload.url,
            title: payload.title,
            canGoBack: payload.canGoBack,
            canGoForward: payload.canGoForward,
            source: "card",
            updatedAt: Date.now(),
          };
          getBrowserSyncCache()[sessionId] = syncDetail;
          emitLoomCanvasEvent("loom:browser-sync", syncDetail as unknown as Record<string, unknown>);
        }
      } catch (err) {
        if (options?.silentSyncOnly) return;
        const msg = err instanceof Error ? err.message : (isZh ? "浏览器加载失败" : "Browser failed to load");
        setState((prev) => ({ ...prev, loading: false, loadError: msg }));
      }
    },
    [isZh, item.id, nativeBrowser, sessionId],
  );

  // Apply external sync from Detail Tab (URL + title + real Electron WebContentsView screenshot!)
  const applyDetailSync = useCallback(
    (detail: BrowserSyncPayload) => {
      if (detail.sessionId !== sessionId || detail.source !== "detail" || !detail.url) return;
      setState((prev) => {
        const next: BrowserSessionState = {
          ...prev,
          url: detail.url,
          title: detail.title || prev.title,
          canGoBack: detail.canGoBack ?? prev.canGoBack,
          canGoForward: detail.canGoForward ?? prev.canGoForward,
          loading: false,
          loadError: null,
          active: true,
        };
        syncNodeMetaRef.current(next);
        return next;
      });
      if (!editingAddressRef.current) {
        setAddressDraft(formatCompactUrl(detail.url));
      }
      autoLoadedUrlRef.current = detail.url;
      if (detail.frameDataUrl) {
        pinnedFrameUrlRef.current = detail.url;
        setLiveFrame((prev) => ({
          src: detail.frameDataUrl!,
          width: prev?.width || (initialMode === "mobile" ? 430 : 1280),
          height: prev?.height || (initialMode === "mobile" ? 844 : 800),
        }));
      }
      // Keep headless server session aligned in background so in-card clicks/scrolls act on the same page
      if (
        normalizeUrlForCompare(serverUrlRef.current) !== normalizeUrlForCompare(detail.url) &&
        normalizeUrlForCompare(lastServerSyncUrlRef.current) !== normalizeUrlForCompare(detail.url)
      ) {
        lastServerSyncUrlRef.current = detail.url;
        void navigate("load", { url: detail.url, silentSyncOnly: true });
      }
    },
    [initialMode, navigate, sessionId],
  );

  useEffect(() => {
    const cached = getBrowserSyncCache()[sessionId];
    if (cached && cached.source === "detail" && cached.url) {
      applyDetailSync(cached);
    }
    return onLoomCanvasEvent("loom:browser-sync", (detail) => {
      if (detail) applyDetailSync(detail as unknown as BrowserSyncPayload);
    });
  }, [applyDetailSync, sessionId]);

  // Also subscribe to Electron nativeBrowser state changes directly for this sessionId
  useEffect(() => {
    if (!nativeBrowser) return;
    return nativeBrowser.onState((next) => {
      if (next.sessionId !== sessionId || !next.url) return;
      setState((prev) => {
        const merged: BrowserSessionState = {
          ...prev,
          url: next.url,
          title: next.title || prev.title,
          loading: next.loading,
          canGoBack: next.canGoBack,
          canGoForward: next.canGoForward,
          loadError: next.loadError,
          active: true,
        };
        syncNodeMetaRef.current(merged);
        return merged;
      });
      if (!editingAddressRef.current) {
        setAddressDraft(formatCompactUrl(next.url));
      }
    });
  }, [nativeBrowser, sessionId]);

  // Hydrate live session state and auto-open persisted browserUrl on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const cachedDetail = getBrowserSyncCache()[sessionId];
      if (cachedDetail && cachedDetail.source === "detail" && cachedDetail.url) {
        applyDetailSync(cachedDetail);
        return;
      }
      try {
        const res = await fetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/state?mode=${initialMode}`,
          { credentials: "include" },
        );
        if (!res.ok || cancelled) return;
        const remote = (await res.json()) as BrowserSessionState;
        if (cancelled) return;
        serverUrlRef.current = remote.url || "";
        if (
          item.browserUrl &&
          normalizeUrlForCompare(remote.url) !== normalizeUrlForCompare(item.browserUrl) &&
          autoLoadedUrlRef.current !== item.browserUrl &&
          remote.controlMode !== "ai"
        ) {
          autoLoadedUrlRef.current = item.browserUrl;
          await navigate("load", { url: item.browserUrl });
          return;
        }
        if (remote.controlMode === "ai" || (remote.active && remote.url)) {
          setState(remote);
          if (!editingAddressRef.current) setAddressDraft(formatCompactUrl(remote.url));
          if (remote.url) autoLoadedUrlRef.current = remote.url;
          syncNodeMetaRef.current(remote);
          return;
        }
        if (item.browserUrl && autoLoadedUrlRef.current !== item.browserUrl) {
          autoLoadedUrlRef.current = item.browserUrl;
          await navigate("load", { url: item.browserUrl });
        }
      } catch {
        // Ignore transient hydration error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyDetailSync, initialMode, item.browserUrl, navigate, sessionId]);

  const selectedRef = useRef(Boolean(selected));
  selectedRef.current = Boolean(selected);
  const controlModeRef = useRef(state.controlMode);
  controlModeRef.current = state.controlMode;
  const streamActive = pageVisible && (nearby || state.controlMode === "ai");

  // Subscribe once per active session to SSE live frame stream (paused offscreen or in detail tabs)
  useEffect(() => {
    if (!streamActive) return undefined;
    let closed = false;
    let rafId = 0;
    let pendingFrame: { src: string; width: number; height: number } | null = null;
    let lastFrameAppliedAt = 0;
    const source = new EventSource(
      `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/stream?mode=${initialMode}`,
      { withCredentials: true },
    );
    source.onopen = () => {
      void fetch(
        `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/state?mode=${initialMode}`,
        { credentials: "include" },
      )
        .then((res) => (res.ok ? (res.json() as Promise<BrowserSessionState>) : null))
        .then((remote) => {
          if (closed || !remote || (!remote.active && !remote.url && remote.controlMode !== "ai")) {
            return;
          }
          serverUrlRef.current = remote.url || "";
          // Never overwrite a newer pinned Detail Tab URL/screenshot with a stale server session state!
          if (
            pinnedFrameUrlRef.current &&
            normalizeUrlForCompare(remote.url) !== normalizeUrlForCompare(pinnedFrameUrlRef.current)
          ) {
            return;
          }
          setState(remote);
          if (!editingAddressRef.current) {
            setAddressDraft(formatCompactUrl(remote.url));
          }
          syncNodeMetaRef.current(remote);
        })
        .catch(() => undefined);
    };
    source.addEventListener("frame", (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as {
          data?: string;
          metadata?: { deviceWidth?: number; deviceHeight?: number };
        };
        if (
          pinnedFrameUrlRef.current &&
          normalizeUrlForCompare(serverUrlRef.current) !==
            normalizeUrlForCompare(pinnedFrameUrlRef.current)
        ) {
          // Ignore stale server frames from old URL while Detail Tab frame is pinned
          return;
        }
        if (msg.data) {
          const nextW = msg.metadata?.deviceWidth ?? (initialMode === "mobile" ? 430 : 1280);
          const nextH = msg.metadata?.deviceHeight ?? (initialMode === "mobile" ? 844 : 800);
          pendingFrame = {
            src: `data:image/jpeg;base64,${msg.data}`,
            width: nextW,
            height: nextH,
          };
          const now = performance.now();
          const minInterval = !selectedRef.current && controlModeRef.current !== "ai" ? 160 : 0;
          if (minInterval > 0 && now - lastFrameAppliedAt < minInterval) {
            return;
          }
          if (rafId === 0) {
            rafId = window.requestAnimationFrame(() => {
              rafId = 0;
              if (closed || !pendingFrame) return;
              lastFrameAppliedAt = performance.now();
              const frame = pendingFrame;
              pendingFrame = null;
              setLiveFrame((prev) => ({
                src: frame.src,
                width: frame.width || prev?.width || (initialMode === "mobile" ? 430 : 1280),
                height: frame.height || prev?.height || (initialMode === "mobile" ? 844 : 800),
              }));
            });
          }
        }
      } catch {
        // Ignore malformed frame
      }
    });
    source.addEventListener("state", (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as { state?: BrowserSessionState };
        if (
          msg.state &&
          (msg.state.active ||
            msg.state.url ||
            (msg.state.controlMode && msg.state.controlMode !== "idle"))
        ) {
          serverUrlRef.current = msg.state.url || "";
          if (
            pinnedFrameUrlRef.current &&
            normalizeUrlForCompare(msg.state.url) !==
              normalizeUrlForCompare(pinnedFrameUrlRef.current)
          ) {
            return;
          }
          setState(msg.state);
          if (!editingAddressRef.current) {
            setAddressDraft(formatCompactUrl(msg.state.url));
          }
          syncNodeMetaRef.current(msg.state);
        }
      } catch {
        // Ignore malformed state
      }
    });
    return () => {
      closed = true;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      source.close();
    };
  }, [initialMode, sessionId, streamActive]);

  const mapCoords = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const target = imgRef.current;
      if (!target) return null;
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const vw = liveFrame?.width || state.viewportWidth || 1280;
      const vh = liveFrame?.height || state.viewportHeight || 800;
      return {
        x: Math.max(0, Math.min(vw, Math.round(((clientX - rect.left) / rect.width) * vw))),
        y: Math.max(0, Math.min(vh, Math.round(((clientY - rect.top) / rect.height) * vh))),
      };
    },
    [liveFrame?.height, liveFrame?.width, state.viewportHeight, state.viewportWidth],
  );

  const postInput = useCallback(
    (payload: Record<string, unknown>) => {
      void fetch(`/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/input`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => undefined);
    },
    [sessionId],
  );

  const submitAddress = (inputEl?: HTMLInputElement | null) => {
    if (isAiControlling) return;
    const raw = addressDraft.trim();
    if (!raw) return;
    setEditingAddress(false);
    inputEl?.blur();
    void navigate("load", { url: raw });
  };

  const handleSubmitUrl = (event: React.FormEvent) => {
    event.preventDefault();
    submitAddress();
  };

  const handleCaptureToCanvas = async () => {
    const agentId = getCanvasHostContext().projectId;
    if (!agentId || !state.url || capturing) return;
    setCapturing(true);
    try {
      const res = await fetch(
        `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/capture`,
        {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ agentId, target: "canvas" }),
        },
      );
      const payload = (await res.json()) as {
        ok?: boolean;
        file?: { path: string; size?: number; mimeType?: string };
        error?: string;
      };
      if (!res.ok || !payload.ok || !payload.file?.path) {
        throw new Error(payload.error || (isZh ? "截屏失败" : "Screenshot failed"));
      }
      emitLoomCanvasEvent("loom:browser-spawn-image", {
        sourceNodeId: item.id,
        path: payload.file.path,
        title: state.title || (isZh ? "网页截屏" : "Web screenshot"),
      });
      flashNotice(isZh ? "已截屏并生成画布图片卡" : "Captured screenshot to canvas");
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : (isZh ? "截屏失败" : "Screenshot failed"));
    } finally {
      setCapturing(false);
    }
  };

  const handleExtractSpecsToCanvas = async () => {
    if (!state.url || extracting) return;
    setExtracting(true);
    try {
      const extractAsset = async () => {
        // 0. Electron desktop nativeBrowser path: reuse the exact logged-in WebContentsView!
        if (nativeBrowser) {
          try {
            const [nativePayload, nativeShot] = await Promise.all([
              nativeBrowser.extract(sessionId),
              nativeBrowser.capture(sessionId, false).catch(() => null),
            ]);
            if (nativePayload?.url) {
              const snapRes = await fetch("/api/loom/design-systems/extract", {
                method: "POST",
                credentials: "include",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  mode: "browser-snapshot",
                  captureMode: "quick",
                  ...(nativeShot?.base64 ? { coverBase64: nativeShot.base64 } : {}),
                  snapshot: {
                    url: nativePayload.url,
                    title: nativePayload.title || state.title || formatCompactUrl(nativePayload.url),
                    viewportWidth: nativePayload.designSpecs?.viewportWidth || state.viewportWidth,
                    colors: nativePayload.designSpecs?.colors || [],
                    fonts: nativePayload.designSpecs?.fonts || [],
                    layoutSummary: nativePayload.designSpecs?.layoutSummary || "",
                  },
                }),
              });
              if (snapRes.ok) {
                const snapPayload = (await snapRes.json()) as {
                  ok?: boolean;
                  asset?: import("@loom/contracts/design-system").DesignSystemAsset;
                };
                if (snapPayload.ok && snapPayload.asset) return snapPayload.asset;
              }
            }
          } catch {
            // Fall through to server browser-session
          }
        }

        // 1. Primary server path: live browser session DOM + cover capture
        const res = await fetch("/api/loom/design-systems/extract", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            mode: "browser-session",
            sessionId,
            captureMode: "quick",
          }),
        });
        if (res.ok) {
          const payload = (await res.json()) as {
            ok?: boolean;
            asset?: import("@loom/contracts/design-system").DesignSystemAsset;
            error?: string;
          };
          if (payload.ok && payload.asset) return payload.asset;
        }

        // 2. Fallback path: extract lightweight snapshot from browser session and compile via v2.4 pipeline
        const sniffRes = await fetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/extract`,
          { credentials: "include" },
        );
        const sniffPayload = (await sniffRes.json()) as {
          ok?: boolean;
          title?: string;
          url?: string;
          designSpecs?: ExtractedDesignSpecs;
          error?: string;
        };
        if (!sniffRes.ok || !sniffPayload.ok) {
          throw new Error(sniffPayload.error || (isZh ? "提取规范失败" : "Failed to extract design system"));
        }
        const snapRes = await fetch("/api/loom/design-systems/extract", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            mode: "browser-snapshot",
            captureMode: "quick",
            snapshot: {
              url: sniffPayload.url || state.url,
              title: sniffPayload.title || state.title || formatCompactUrl(state.url),
              viewportWidth: sniffPayload.designSpecs?.viewportWidth || state.viewportWidth,
              colors: sniffPayload.designSpecs?.colors || [],
              fonts: sniffPayload.designSpecs?.fonts || [],
              layoutSummary: sniffPayload.designSpecs?.layoutSummary || "",
            },
          }),
        });
        const snapPayload = (await snapRes.json()) as {
          ok?: boolean;
          asset?: import("@loom/contracts/design-system").DesignSystemAsset;
          error?: string;
        };
        if (!snapRes.ok || !snapPayload.ok || !snapPayload.asset) {
          throw new Error(snapPayload.error || (isZh ? "提取规范失败" : "Failed to extract design system"));
        }
        return snapPayload.asset;
      };

      const asset = await extractAsset();
      const light = asset.parsed.colors.light;
      const dark = asset.parsed.colors.dark;
      const topAccents = Object.values(asset.parsed.colors.topLevel).filter((v) =>
        /^#[0-9A-Fa-f]{6}$/.test(v),
      );
      const isDark =
        /dark|obsidian-beam|metal-beams/i.test(String(asset.parsed.materials.archetype || "")) ||
        /dark|暗黑/i.test(`${asset.name} ${asset.tags.join(" ")}`);
      const active = isDark ? dark : light;
      const dots = Array.from(
        new Set(
          [active.primary, ...topAccents, active.secondary, active.surface, active.background].filter(
            (v): v is string => Boolean(v && /^#[0-9A-Fa-f]{6}$/.test(v)),
          ),
        ),
      ).slice(0, 5);

      data.onPatch(item.id, { text: asset.markdown.slice(0, 8000) });
      emitLoomCanvasEvent("loom:browser-spawn-design-system", {
        sourceNodeId: item.id,
        designSystemId: asset.id,
        title: asset.name,
        markdown: asset.markdown,
        snapshot: {
          id: asset.id,
          name: asset.name,
          description: asset.description,
          source: asset.source,
          ...(asset.coverImageUrl ? { coverImageUrl: asset.coverImageUrl } : {}),
          ...(asset.brandIconUrl ? { brandIconUrl: asset.brandIconUrl } : {}),
          displayFont: asset.parsed.typography["display-md"]?.fontFamily || "Inter",
          bodyFont: asset.parsed.typography["body-md"]?.fontFamily || "Inter",
          auditScore: asset.audit.totalScore,
          previewTheme: {
            isDark,
            background: active.background || (isDark ? "#0C0D10" : "#F5F5F7"),
            surface: active.surface || (isDark ? "#17181E" : "#FFFFFF"),
            ink: active["on-background"] || (isDark ? "#F5F5F7" : "#141518"),
            mutedInk: active["on-surface-variant"] || (isDark ? "#9EA3B0" : "#6C727B"),
            primary: active.primary || (isDark ? "#FFFFFF" : "#141518"),
            onPrimary: active["on-primary"] || (isDark ? "#0C0D10" : "#FFFFFF"),
            border: active["outline-variant"] || (isDark ? "rgba(255,255,255,0.14)" : "rgba(12,18,24,0.10)"),
            dots,
          },
        },
      });
      flashNotice(isZh ? "已提取设计规范、存入「我的提取」并打开画布卡片" : "Design system extracted and added to canvas");
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : (isZh ? "提取规范失败" : "Failed to extract design system"));
    } finally {
      setExtracting(false);
    }
  };

  const handleControlMode = async (mode: "user" | "idle") => {
    if (takingOver) return;
    setTakingOver(true);
    try {
      const res = await fetch(
        `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/control`,
        {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode }),
        },
      );
      const payload = (await res.json()) as {
        ok?: boolean;
        state?: BrowserSessionState;
        error?: string;
      };
      if (!res.ok || !payload.ok || !payload.state) {
        throw new Error(payload.error || (isZh ? "切换控制权失败" : "Failed to switch control"));
      }
      setState(payload.state);
      if (mode === "user") {
        stageRef.current?.focus();
        flashNotice(isZh ? "已接管浏览器，可直接点击或输入" : "Took over browser — click or type directly");
      } else {
        flashNotice(isZh ? "已交回 AI 控制权" : "Returned control to AI");
      }
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : (isZh ? "切换控制权失败" : "Failed to switch control"));
    } finally {
      setTakingOver(false);
    }
  };

  const hasPage = Boolean(state.url);
  const controlMode = state.controlMode || "idle";
  const isAiControlling = controlMode === "ai";
  const isUserTakenOver = controlMode === "user";
  const aiCursor = isAiControlling ? state.aiActivity?.cursor : undefined;
  const cursorVw = liveFrame?.width || state.viewportWidth || 1280;
  const cursorVh = liveFrame?.height || state.viewportHeight || 800;

  const renderAiCursorLayer = (cursor: BrowserAiCursor) => {
    const xPct = Math.max(2, Math.min(98, (cursor.x / cursorVw) * 100));
    const yPct = Math.max(2, Math.min(96, (cursor.y / cursorVh) * 100));
    const flipX = cursor.x / cursorVw > 0.7;
    const flipY = cursor.y / cursorVh > 0.78;
    return (
      <div className="basic-browser-ai-cursor-layer" aria-hidden="true">
        {cursor.targetBox ? (
          <div
            className="basic-browser-ai-target-box"
            style={{
              left: `${Math.max(0, Math.min(100, (cursor.targetBox.x / cursorVw) * 100))}%`,
              top: `${Math.max(0, Math.min(100, (cursor.targetBox.y / cursorVh) * 100))}%`,
              width: `${Math.max(0, Math.min(100, (cursor.targetBox.width / cursorVw) * 100))}%`,
              height: `${Math.max(0, Math.min(100, (cursor.targetBox.height / cursorVh) * 100))}%`,
            }}
          />
        ) : null}
        <div
          className="basic-browser-ai-cursor"
          style={{
            left: `${xPct}%`,
            top: `${yPct}%`,
          }}
        >
          <span className="basic-browser-ai-tip-glow" />
          {cursor.gesture === "click" ? (
            <span key={`ripple-${cursor.seq}`} className="basic-browser-ai-ripple" />
          ) : null}
          <svg
            className="basic-browser-ai-pointer"
            viewBox="0 0 24 24"
            width="28"
            height="28"
            fill="none"
          >
            <path
              d="M4.5 3.5L19.5 11.4L12.6 13.4L10.3 20.1L4.5 3.5Z"
              fill="#141518"
              stroke="#FFFFFF"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
          </svg>
          <span
            className={`basic-browser-ai-tag${flipX ? " is-flip-x" : ""}${flipY ? " is-flip-y" : ""}`}
          >
            {cursorGestureTag(cursor.gesture, isZh)}
          </span>
        </div>
      </div>
    );
  };

  useEffect(() => {
    if (!isAiControlling) return;
    setEditingAddress(false);
    setAddressDraft(formatCompactUrl(state.url));
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (activeEl?.closest(".basic-browser-shell")) {
      activeEl.blur();
    }
  }, [isAiControlling, state.url]);
  const visibleTitle = state.title || item.title || (isZh ? "浏览器" : "Browser");
  const metaBadge =
    state.viewportMode === "mobile"
      ? `${isZh ? "手机" : "Mobile"} · ${state.viewportWidth}×${state.viewportHeight}`
      : `${isZh ? "桌面" : "Desktop"} · ${state.viewportWidth}×${state.viewportHeight}`;

  return (
    <CanvasOutputNode
      className={`basic-page-node basic-browser-node${isAiControlling ? " is-ai-controlling" : ""}`}
      excludedNodeKinds={excludedCanvasDownstreamKinds("browser")}
      selected={selected}
      title={visibleTitle}
      titleRight={
        <div className="basic-browser-title-right">
          {isAiControlling ? (
            <span className="basic-browser-ai-header-badge is-ai">
              <span className="basic-browser-ai-dot" aria-hidden="true" />
              <span>{isZh ? "AI 操作中" : "AI acting"}</span>
            </span>
          ) : isUserTakenOver ? (
            <span className="basic-browser-ai-header-badge is-user">
              <span className="basic-browser-ai-dot" aria-hidden="true" />
              <span>{isZh ? "已接管" : "In control"}</span>
            </span>
          ) : null}
          <span className="basic-output-meta-badge">{metaBadge}</span>
        </div>
      }
      hideNodeActions
      hideTargetHandle
      icon={<Compass size={15} />}
      minWidth={480}
      minHeight={360}
      onRemove={() => data.onRemove(item.id)}
      onDuplicate={() => data.onDuplicate(item.id)}
      onResizeEnd={(width, height) => data.onPatch(item.id, { width, height })}
      onRenameTitle={(nextTitle) => data.onPatch(item.id, { title: nextTitle })}
      sourceOrigin={{
        x: item.x,
        y: item.y,
        width: Math.max(item.width || 0, BROWSER_CARD_DEFAULT_WIDTH),
        height: Math.max(item.height || 0, BROWSER_CARD_DEFAULT_HEIGHT),
      }}
      onAddConnectedNode={(kind, origin) => data.onAddConnectedNode(item.id, kind, origin)}
    >
      {selected ? (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label={isZh ? "浏览器操作" : "Browser actions"}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip={isZh ? "在大屏标签页中打开" : "Open in full tab"}
            aria-label={isZh ? "大屏" : "Expand"}
            onClick={() =>
              emitLoomCanvasEvent("loom:open-browser-tab", {
                sessionId,
                nodeId: item.id,
                title: visibleTitle,
                url: state.url,
                mode: state.viewportMode,
              })
            }
          >
            <Maximize2 size={14} strokeWidth={1.75} />
            <span>{isZh ? "大屏" : "Expand"}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            disabled={!hasPage || capturing}
            data-tooltip={isZh ? "截屏生成图片卡" : "Capture screenshot card"}
            aria-label={isZh ? "截屏" : "Screenshot"}
            onClick={() => void handleCaptureToCanvas()}
          >
            <Camera size={14.5} strokeWidth={1.75} />
            <span>{isZh ? "截屏" : "Capture"}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            disabled={!hasPage || extracting}
            data-tooltip={isZh ? "提取页面设计规范并入画布" : "Extract design system to canvas"}
            aria-label={isZh ? "提取规范" : "Extract style"}
            onClick={() => void handleExtractSpecsToCanvas()}
          >
            <Pipette size={14.5} strokeWidth={1.75} />
            <span>{isZh ? "提取规范" : "Extract"}</span>
          </Button>
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasSendToChatButton node={item} />
          <CanvasSaveAssetButton nodeId={item.id} />
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            extraItems={[
              {
                id: "copy-url",
                label: isZh ? "复制链接" : "Copy link",
                icon: <Link2 size={14} strokeWidth={1.75} aria-hidden="true" />,
                disabled: !hasPage,
                onSelect: () => {
                  if (!state.url) return;
                  void navigator.clipboard?.writeText(state.url);
                  flashNotice(isZh ? "已复制页面链接" : "Copied page URL");
                },
              },
            ]}
            onDuplicate={() => data.onDuplicate(item.id)}
            onRemove={() => data.onRemove(item.id)}
          />
        </div>
      ) : null}

      <div className={`basic-browser-shell${isAiControlling ? " is-ai-readonly" : ""}`}>
        <div
          className={`basic-browser-bar nodrag nopan${isAiControlling ? " is-locked" : ""}`}
          onPointerDown={(e) => {
            selectSelfOnInteract(e);
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            className="basic-browser-icon-btn"
            disabled={isAiControlling || !state.canGoBack}
            title={isZh ? "后退" : "Back"}
            onClick={() => void navigate("back")}
          >
            <ArrowLeft size={13} />
          </button>
          <button
            type="button"
            className="basic-browser-icon-btn"
            disabled={isAiControlling || !state.canGoForward}
            title={isZh ? "前进" : "Forward"}
            onClick={() => void navigate("forward")}
          >
            <ArrowRight size={13} />
          </button>
          <button
            type="button"
            className="basic-browser-icon-btn"
            disabled={isAiControlling || !hasPage}
            title={isZh ? "刷新" : "Reload"}
            onClick={() => void navigate("reload")}
          >
            <RefreshCw size={12.5} className={state.loading ? "basic-browser-spin" : undefined} />
          </button>

          <form className="basic-browser-url-form" onSubmit={handleSubmitUrl}>
            <Search size={12} className="basic-browser-url-icon" />
            <input
              type="text"
              value={addressDraft}
              readOnly={isAiControlling}
              disabled={isAiControlling}
              placeholder={isZh ? "输入网址或关键词，回车直达…" : "Enter URL or search…"}
              aria-label={isZh ? "浏览器地址栏" : "Browser address bar"}
              onKeyDown={(e) => {
                // Prevent React Flow / canvas shortcuts from swallowing Enter, Backspace, Delete, or arrows
                e.stopPropagation();
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submitAddress(e.currentTarget);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setEditingAddress(false);
                  setAddressDraft(formatCompactUrl(state.url));
                  e.currentTarget.blur();
                }
              }}
              onFocus={(e) => {
                if (isAiControlling) {
                  e.currentTarget.blur();
                  return;
                }
                setEditingAddress(true);
                if (state.url) setAddressDraft(state.url);
                e.currentTarget.select();
              }}
              onBlur={() => {
                setEditingAddress(false);
                if (state.url) setAddressDraft(formatCompactUrl(state.url));
              }}
              onChange={(e) => setAddressDraft(e.target.value)}
            />
          </form>

          <button
            type="button"
            className={`basic-browser-icon-btn${state.viewportMode === "mobile" ? " is-active" : ""}`}
            disabled={isAiControlling}
            title={
              state.viewportMode === "mobile"
                ? isZh
                  ? "切换桌面视图"
                  : "Switch to desktop view"
                : isZh
                  ? "切换手机视图"
                  : "Switch to mobile view"
            }
            onClick={() =>
              void navigate("set-mode", {
                mode: state.viewportMode === "mobile" ? "desktop" : "mobile",
              })
            }
          >
            {state.viewportMode === "mobile" ? <Smartphone size={13} /> : <Monitor size={13} />}
          </button>

          {hasPage ? (
            <button
              type="button"
              className="basic-browser-icon-btn"
              disabled={isAiControlling}
              title={isZh ? "在系统浏览器中打开" : "Open in system browser"}
              onClick={() => window.open(state.url, "_blank", "noopener,noreferrer")}
            >
              <ExternalLink size={12.5} />
            </button>
          ) : null}
        </div>

        <div
          ref={stageRef}
          className={`basic-browser-stage${hasPage ? ` nodrag${selected ? " nowheel" : ""}` : ""}`}
          data-canvas-wheel-capture={hasPage && !isAiControlling ? "selected" : undefined}
          tabIndex={hasPage && !isAiControlling ? 0 : undefined}
          onPointerDown={(e) => {
            selectSelfOnInteract(e);
            if (hasPage) e.stopPropagation();
          }}
          onKeyDown={(e) => {
            if (!hasPage || isAiControlling) return;
            if (e.metaKey || e.ctrlKey) return;
            e.preventDefault();
            postInput({
              type: "input_keyboard",
              eventType: "keyDown",
              key: e.key,
              code: e.code,
              text: e.key.length === 1 ? e.key : undefined,
            });
          }}
          onKeyUp={(e) => {
            if (!hasPage || isAiControlling) return;
            if (e.metaKey || e.ctrlKey) return;
            e.preventDefault();
            postInput({
              type: "input_keyboard",
              eventType: "keyUp",
              key: e.key,
              code: e.code,
            });
          }}
        >
          {!hasPage ? (
            <div
              className="basic-browser-empty nodrag nopan"
              onPointerDown={(e) => {
                selectSelfOnInteract(e);
                e.stopPropagation();
              }}
            >
              <div className="basic-browser-empty-frame">
                <div className="basic-browser-empty-icon">
                  <Compass size={20} strokeWidth={1.75} />
                </div>
                <p className="basic-browser-empty-hint">
                  {isZh
                    ? "输入网址或点选常用灵感站，支持直接交互与 AI 协作操控"
                    : "Enter a URL or pick a site below for live browsing and AI control"}
                </p>
                <div className="basic-browser-quick-grid">
                  {QUICK_SITES.map((site) => (
                    <button
                      key={site.url}
                      type="button"
                      disabled={isAiControlling}
                      className="basic-browser-site-pill"
                      onClick={() => void navigate("load", { url: site.url })}
                    >
                      <span className="basic-browser-site-dot" style={{ background: site.color }}>
                        {isZh ? site.badge : (site.badgeEn ?? site.badge)}
                      </span>
                      <span>{isZh ? site.name : (site.nameEn ?? site.name)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : state.loadError ? (
            <div className="basic-browser-error">
              <strong>{isZh ? "页面加载失败" : "Page failed to load"}</strong>
              <p>{state.loadError}</p>
              <button
                type="button"
                disabled={isAiControlling}
                onClick={() => void navigate("reload")}
              >
                {isZh ? "重试" : "Retry"}
              </button>
            </div>
          ) : liveFrame ? (
            <div
              className="basic-browser-viewport-box"
              style={{
                width: `min(100cqw, calc(100cqh * ${cursorVw} / ${cursorVh}))`,
                height: `min(100cqh, calc(100cqw * ${cursorVh} / ${cursorVw}))`,
              }}
            >
              <img
                ref={imgRef}
                src={liveFrame.src}
                alt={visibleTitle}
                className="basic-browser-live-img"
                draggable={false}
                onPointerDown={(e) => {
                  if (isAiControlling) return;
                  stageRef.current?.focus();
                  const pos = mapCoords(e.clientX, e.clientY);
                  if (!pos) return;
                  postInput({
                    type: "input_mouse",
                    eventType: "mousePressed",
                    x: pos.x,
                    y: pos.y,
                    button: e.button === 2 ? "right" : e.button === 1 ? "middle" : "left",
                    clickCount: e.detail || 1,
                  });
                }}
                onPointerUp={(e) => {
                  if (isAiControlling) return;
                  const pos = mapCoords(e.clientX, e.clientY);
                  if (!pos) return;
                  postInput({
                    type: "input_mouse",
                    eventType: "mouseReleased",
                    x: pos.x,
                    y: pos.y,
                    button: e.button === 2 ? "right" : e.button === 1 ? "middle" : "left",
                    clickCount: e.detail || 1,
                  });
                }}
                onPointerMove={(e) => {
                  if (isAiControlling) return;
                  const now = Date.now();
                  if (now - lastMoveAtRef.current < 45) return;
                  lastMoveAtRef.current = now;
                  const pos = mapCoords(e.clientX, e.clientY);
                  if (!pos) return;
                  postInput({
                    type: "input_mouse",
                    eventType: "mouseMoved",
                    x: pos.x,
                    y: pos.y,
                  });
                }}
                onWheel={(e) => {
                  if (!selected || isAiControlling || e.ctrlKey || e.metaKey) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const pos = mapCoords(e.clientX, e.clientY);
                  if (!pos) return;
                  postInput({
                    type: "input_mouse",
                    eventType: "mouseWheel",
                    x: pos.x,
                    y: pos.y,
                    deltaX: Math.round(e.deltaX),
                    deltaY: Math.round(e.deltaY),
                  });
                }}
              />

              {aiCursor ? renderAiCursorLayer(aiCursor) : null}
            </div>
          ) : (
            <div className="basic-browser-loading">
              {isZh ? "正在启动内置浏览器画面…" : "Starting browser view…"}
            </div>
          )}

          {aiCursor && !liveFrame ? renderAiCursorLayer(aiCursor) : null}

          {isAiControlling ? (
            <div
              className={`basic-browser-ai-readonly-shield nodrag nopan${selected ? " nowheel" : ""}`}
              aria-hidden="true"
              onPointerDown={(e) => {
                selectSelfOnInteract(e);
                e.preventDefault();
                e.stopPropagation();
                flashNotice(
                  isZh
                    ? "AI 正在操作中，悬停卡片并点击「接管」即可编辑"
                    : "AI is controlling this view — click Take over to interact",
                );
              }}
              onWheel={(e) => {
                if (!selected || e.ctrlKey || e.metaKey) return;
                e.preventDefault();
                e.stopPropagation();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
            />
          ) : null}

          {isAiControlling || isUserTakenOver ? (
            <div
              className={`basic-browser-ai-hud nodrag nopan${isAiControlling ? " is-ai" : " is-user"}`}
              onPointerDown={(e) => {
                selectSelfOnInteract(e);
                e.stopPropagation();
              }}
            >
              <div className="basic-browser-ai-hud-status">
                <span className="basic-browser-ai-dot" aria-hidden="true" />
                {isAiControlling ? (
                  <Lock
                    size={11.5}
                    strokeWidth={1.75}
                    className="shrink-0 opacity-75"
                    aria-hidden="true"
                  />
                ) : null}
                <span className="basic-browser-ai-hud-text">
                  {isAiControlling
                    ? state.aiActivity?.label || (isZh ? "AI 正在操作页面…" : "AI is controlling the page…")
                    : isZh
                      ? "已由你接管 · 可点击与编辑"
                      : "You are in control · click or type"}
                </span>
              </div>
              {isAiControlling ? (
                <>
                  <span className="basic-browser-ai-readonly-pill">{isZh ? "只读观看" : "Read-only"}</span>
                  <div className="basic-browser-ai-takeover-wrap">
                    <button
                      type="button"
                      className="basic-browser-ai-takeover-btn"
                      disabled={takingOver}
                      onClick={() => void handleControlMode("user")}
                    >
                      <Hand size={12.5} strokeWidth={1.75} aria-hidden="true" />
                      <span>{takingOver ? (isZh ? "切换中…" : "Switching…") : isZh ? "接管" : "Take over"}</span>
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  className="basic-browser-ai-resume-btn"
                  disabled={takingOver}
                  onClick={() => void handleControlMode("idle")}
                >
                  <Play size={12} strokeWidth={1.75} aria-hidden="true" />
                  <span>{takingOver ? (isZh ? "切换中…" : "Switching…") : isZh ? "交回 AI" : "Return to AI"}</span>
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </CanvasOutputNode>
  );
});
