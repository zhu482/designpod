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
import { useCallback, useEffect, useRef, useState } from "react";
import { getCanvasHostContext } from "../platform/api-base";
import type { BasicCanvasNodeData, CanvasBasicNode } from "./BasicCanvasNode";
import { CanvasSendToChatButton } from "./BasicCanvasNode";
import { CanvasCardMoreMenu } from "./CanvasCardMoreMenu";
import { CanvasOutputNode } from "./CanvasOutputNode";
import { excludedCanvasDownstreamKinds } from "./canvas-node-catalog";

export const BROWSER_CARD_DEFAULT_WIDTH = 640;
export const BROWSER_CARD_DEFAULT_HEIGHT = 460;

interface BrowserQuickSite {
  readonly name: string;
  readonly url: string;
  readonly badge: string;
  readonly color: string;
}

const QUICK_SITES: readonly BrowserQuickSite[] = [
  { name: "Dribbble", url: "https://dribbble.com", badge: "Dr", color: "#ea4c89" },
  { name: "Behance", url: "https://www.behance.net", badge: "Bē", color: "#1769ff" },
  { name: "Pinterest", url: "https://www.pinterest.com", badge: "P", color: "#e60023" },
  { name: "Mobbin", url: "https://mobbin.com", badge: "Mb", color: "#171717" },
  { name: "花瓣", url: "https://huaban.com", badge: "花", color: "#f43f5e" },
  { name: "Awwwards", url: "https://www.awwwards.com", badge: "W.", color: "#262626" },
  { name: "Godly", url: "https://godly.website", badge: "G", color: "#6366f1" },
  { name: "小红书", url: "https://www.xiaohongshu.com", badge: "红", color: "#ff2442" },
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

function cursorGestureTag(gesture?: BrowserAiCursor["gesture"]): string {
  switch (gesture) {
    case "click":
      return "AI · 正在点击";
    case "type":
      return "AI · 正在输入";
    case "scroll":
      return "AI · 正在滑动";
    case "scan":
      return "AI · 正在识别";
    default:
      return "AI 操作中";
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

function specFontRoleLabel(role: "display" | "body" | "mono"): string {
  if (role === "display") return "标题";
  if (role === "mono") return "等宽";
  return "正文";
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

export function BrowserCanvasNode({
  data,
  selected,
}: {
  data: BasicCanvasNodeData;
  selected?: boolean;
}) {
  const item: CanvasBasicNode = data.node;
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
  const [notice, setNotice] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const lastMoveAtRef = useRef(0);
  const editingAddressRef = useRef(false);
  editingAddressRef.current = editingAddress;
  const autoLoadedUrlRef = useRef<string>("");
  const noticeTimerRef = useRef<number | null>(null);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2600);
  }, []);

  useEffect(
    () => () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    },
    [],
  );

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
      options?: { url?: string; mode?: "desktop" | "mobile" },
    ) => {
      if (action === "load") {
        setState((prev) => ({
          ...prev,
          loading: true,
          loadError: null,
          url: options?.url || prev.url,
        }));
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
          throw new Error(payload.error || "浏览器导航失败");
        }
        setState(payload);
        if (!editingAddressRef.current) {
          setAddressDraft(formatCompactUrl(payload.url));
        }
        syncNodeMetaRef.current(payload);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "浏览器加载失败";
        setState((prev) => ({ ...prev, loading: false, loadError: msg }));
      }
    },
    [sessionId],
  );

  // Hydrate live session state and auto-open persisted browserUrl on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/state?mode=${initialMode}`,
          { credentials: "include" },
        );
        if (!res.ok || cancelled) return;
        const remote = (await res.json()) as BrowserSessionState;
        if (cancelled) return;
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
  }, [initialMode, item.browserUrl, navigate, sessionId]);

  // Subscribe once per sessionId to SSE live frame stream (never tear down on canvas re-renders)
  useEffect(() => {
    let closed = false;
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
        if (msg.data) {
          setLiveFrame((prev) => ({
            src: `data:image/jpeg;base64,${msg.data}`,
            width:
              msg.metadata?.deviceWidth ?? prev?.width ?? (initialMode === "mobile" ? 430 : 1280),
            height:
              msg.metadata?.deviceHeight ?? prev?.height ?? (initialMode === "mobile" ? 844 : 800),
          }));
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
      source.close();
    };
  }, [initialMode, sessionId]);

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

  const handleSubmitUrl = (event: React.FormEvent) => {
    event.preventDefault();
    if (isAiControlling) return;
    const raw = addressDraft.trim();
    if (!raw) return;
    setEditingAddress(false);
    void navigate("load", { url: raw });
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
        throw new Error(payload.error || "截屏失败");
      }
      window.dispatchEvent(
        new CustomEvent("loom:browser-spawn-image", {
          detail: {
            sourceNodeId: item.id,
            path: payload.file.path,
            title: state.title || "网页截屏",
          },
        }),
      );
      flashNotice("已截屏并生成画布图片卡");
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : "截屏失败");
    } finally {
      setCapturing(false);
    }
  };

  const handleExtractSpecsToCanvas = async () => {
    if (!state.url || extracting) return;
    setExtracting(true);
    try {
      const res = await fetch(
        `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/extract`,
        {
          credentials: "include",
        },
      );
      const payload = (await res.json()) as {
        ok?: boolean;
        title?: string;
        url?: string;
        designSpecs?: ExtractedDesignSpecs;
        error?: string;
      };
      if (!res.ok || !payload.ok) throw new Error(payload.error || "提取规范失败");
      const pageUrl = payload.url || state.url;
      const pageTitle = payload.title || state.title || formatCompactUrl(pageUrl) || "网页设计规范";
      const specs = payload.designSpecs;
      const vw = specs?.viewportWidth || state.viewportWidth;
      const colorsLine =
        specs && specs.colors.length > 0
          ? specs.colors.map((c) => `- \`${c.hex}\`（${c.role} · 出现 ${c.count} 处）`).join("\n")
          : "- 暂未检测到显式色值";
      const fontsLine =
        specs && specs.fonts.length > 0
          ? specs.fonts
              .map(
                (f) =>
                  `- **${specFontRoleLabel(f.role)}**：\`${f.family}\` · ${f.sizePx}px / ${f.weight}`,
              )
              .join("\n")
          : "- 暂未检测到字体信息";
      const summary =
        specs?.layoutSummary || "已完成网页视觉规范采集，可用于参考布局、配色与字体层级。";
      const md = `# ${pageTitle} · 设计规范\n\n来源：${pageUrl}\n视口：${vw}px\n\n## 配色提取\n${colorsLine}\n\n## 字体与字阶\n${fontsLine}\n\n## 布局特征\n${summary}`;
      data.onPatch(item.id, { text: md.slice(0, 6000) });
      window.dispatchEvent(
        new CustomEvent("loom:browser-spawn-text", {
          detail: {
            sourceNodeId: item.id,
            title: `${pageTitle.slice(0, 18)} · 设计规范`,
            text: md.slice(0, 6000),
          },
        }),
      );
      flashNotice("已提取页面设计规范并生成画布卡片");
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : "提取规范失败");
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
        throw new Error(payload.error || "切换控制权失败");
      }
      setState(payload.state);
      if (mode === "user") {
        stageRef.current?.focus();
        flashNotice("已接管浏览器，可直接点击或输入");
      } else {
        flashNotice("已交回 AI 控制权");
      }
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : "切换控制权失败");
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
            {cursorGestureTag(cursor.gesture)}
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
  const visibleTitle = state.title || item.title || "浏览器";
  const metaBadge =
    state.viewportMode === "mobile"
      ? `手机 · ${state.viewportWidth}×${state.viewportHeight}`
      : `桌面 · ${state.viewportWidth}×${state.viewportHeight}`;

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
              <span>AI 操作中</span>
            </span>
          ) : isUserTakenOver ? (
            <span className="basic-browser-ai-header-badge is-user">
              <span className="basic-browser-ai-dot" aria-hidden="true" />
              <span>已接管</span>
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
          aria-label="浏览器操作"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip="在大屏标签页中打开"
            aria-label="大屏"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("loom:open-browser-tab", {
                  detail: {
                    sessionId,
                    nodeId: item.id,
                    title: visibleTitle,
                    url: state.url,
                    mode: state.viewportMode,
                  },
                }),
              )
            }
          >
            <Maximize2 size={14} strokeWidth={1.85} />
            <span>大屏</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            disabled={!hasPage || capturing}
            data-tooltip="截屏生成图片卡"
            aria-label="截屏"
            onClick={() => void handleCaptureToCanvas()}
          >
            <Camera size={14.5} strokeWidth={1.85} />
            <span>截屏</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            disabled={!hasPage || extracting}
            data-tooltip="提取页面设计规范并入画布"
            aria-label="提取规范"
            onClick={() => void handleExtractSpecsToCanvas()}
          >
            <Pipette size={14.5} strokeWidth={1.85} />
            <span>提取规范</span>
          </Button>
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasSendToChatButton node={item} />
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            extraItems={[
              {
                id: "copy-url",
                label: "复制链接",
                icon: <Link2 size={14} strokeWidth={1.85} aria-hidden="true" />,
                disabled: !hasPage,
                onSelect: () => {
                  if (!state.url) return;
                  void navigator.clipboard?.writeText(state.url);
                  flashNotice("已复制页面链接");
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
            title="后退"
            onClick={() => void navigate("back")}
          >
            <ArrowLeft size={13} />
          </button>
          <button
            type="button"
            className="basic-browser-icon-btn"
            disabled={isAiControlling || !state.canGoForward}
            title="前进"
            onClick={() => void navigate("forward")}
          >
            <ArrowRight size={13} />
          </button>
          <button
            type="button"
            className="basic-browser-icon-btn"
            disabled={isAiControlling || !hasPage}
            title="刷新"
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
              placeholder="输入网址或关键词，回车直达…"
              aria-label="浏览器地址栏"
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
                setAddressDraft(formatCompactUrl(state.url));
              }}
              onChange={(e) => setAddressDraft(e.target.value)}
            />
          </form>

          <button
            type="button"
            className={`basic-browser-icon-btn${state.viewportMode === "mobile" ? " is-active" : ""}`}
            disabled={isAiControlling}
            title={state.viewportMode === "mobile" ? "切换桌面视图" : "切换手机视图"}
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
              title="在系统浏览器中打开"
              onClick={() => window.open(state.url, "_blank", "noopener,noreferrer")}
            >
              <ExternalLink size={12.5} />
            </button>
          ) : null}
        </div>

        <div
          ref={stageRef}
          className={`basic-browser-stage${hasPage ? " nodrag nowheel" : ""}`}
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
          {notice ? <div className="basic-browser-toast">{notice}</div> : null}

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
                  <Compass size={20} strokeWidth={1.7} />
                </div>
                <p className="basic-browser-empty-hint">
                  输入网址或点选常用灵感站，支持直接交互与 AI 协作操控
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
                        {site.badge}
                      </span>
                      <span>{site.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : state.loadError ? (
            <div className="basic-browser-error">
              <strong>页面加载失败</strong>
              <p>{state.loadError}</p>
              <button
                type="button"
                disabled={isAiControlling}
                onClick={() => void navigate("reload")}
              >
                重试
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
                  if (isAiControlling) return;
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
            <div className="basic-browser-loading">正在启动内置浏览器画面…</div>
          )}

          {aiCursor && !liveFrame ? renderAiCursorLayer(aiCursor) : null}

          {isAiControlling ? (
            <div
              className="basic-browser-ai-readonly-shield nodrag nopan nowheel"
              aria-hidden="true"
              onPointerDown={(e) => {
                selectSelfOnInteract(e);
                e.preventDefault();
                e.stopPropagation();
                flashNotice("AI 正在操作中，悬停卡片并点击「接管」即可编辑");
              }}
              onWheel={(e) => {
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
                    strokeWidth={2}
                    className="shrink-0 opacity-75"
                    aria-hidden="true"
                  />
                ) : null}
                <span className="basic-browser-ai-hud-text">
                  {isAiControlling
                    ? state.aiActivity?.label || "AI 正在操作页面…"
                    : "已由你接管 · 可点击与编辑"}
                </span>
              </div>
              {isAiControlling ? (
                <>
                  <span className="basic-browser-ai-readonly-pill">只读观看</span>
                  <div className="basic-browser-ai-takeover-wrap">
                    <button
                      type="button"
                      className="basic-browser-ai-takeover-btn"
                      disabled={takingOver}
                      onClick={() => void handleControlMode("user")}
                    >
                      <Hand size={12.5} strokeWidth={1.9} aria-hidden="true" />
                      <span>{takingOver ? "切换中…" : "接管"}</span>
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
                  <Play size={12} strokeWidth={1.9} aria-hidden="true" />
                  <span>{takingOver ? "切换中…" : "交回 AI"}</span>
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </CanvasOutputNode>
  );
}
