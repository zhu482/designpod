import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Camera,
  ExternalLink,
  FileText,
  FolderPlus,
  Grid3X3,
  Hand,
  Home,
  Images,
  Loader2,
  Lock,
  Monitor,
  Palette,
  Pipette,
  Play,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Star,
  Tablet,
  X,
} from "lucide-react";
import type { FormEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import { desktopBridge } from "../../../lib/platform/desktop";
import {
  AssetEditorialCard,
  AssetPrimaryButton,
  AssetSecondaryButton,
  LoomAssetPreviewModal,
} from "./LoomAssetPreviewModal";

export type BrowserViewportMode = "desktop" | "tablet" | "mobile";
type InspectorTab = "specs" | "assets";
type SiteBrandId =
  | "godly"
  | "mobbin"
  | "awwwards"
  | "dribbble"
  | "behance"
  | "fontsinuse"
  | "pinterest"
  | "huaban";

interface QuickLaunchSite {
  readonly id: SiteBrandId;
  readonly name: string;
  readonly url: string;
}

const QUICK_LAUNCH_SITES: readonly QuickLaunchSite[] = [
  { id: "godly", name: "Godly", url: "https://godly.website" },
  { id: "mobbin", name: "Mobbin", url: "https://mobbin.com" },
  { id: "awwwards", name: "Awwwards", url: "https://www.awwwards.com" },
  { id: "dribbble", name: "Dribbble", url: "https://dribbble.com" },
  { id: "behance", name: "Behance", url: "https://www.behance.net" },
  { id: "fontsinuse", name: "Fonts In Use", url: "https://fontsinuse.com" },
  { id: "pinterest", name: "Pinterest", url: "https://www.pinterest.com" },
  { id: "huaban", name: "花瓣", url: "https://huaban.com" },
];

const PLACEHOLDER_SLOT_INDICES = [1, 2, 3, 4, 5, 6] as const;

function SiteBrandIcon({ id }: { readonly id: SiteBrandId }) {
  switch (id) {
    case "godly":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-3.5 shrink-0 text-foreground"
          fill="currentColor"
        >
          <path d="M8 1.2L9.65 6.35L14.8 8L9.65 9.65L8 14.8L6.35 9.65L1.2 8L6.35 6.35L8 1.2Z" />
        </svg>
      );
    case "mobbin":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-3.5 shrink-0 text-foreground"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2.5 12V4L5.8 9L8 5.5L10.2 9L13.5 4V12" />
        </svg>
      );
    case "awwwards":
      return (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-foreground text-[9px] font-bold tracking-tighter text-background"
        >
          W.
        </span>
      );
    case "dribbble":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-3.5 shrink-0 text-pink-500"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
        >
          <circle cx="8" cy="8" r="6.2" />
          <path d="M2.2 6.8C5.4 6.8 9 7.8 11.4 12.8" />
          <path d="M5.2 2.4C8.1 5.2 9.9 8.7 10.6 13.5" />
          <path d="M2.6 11.4C5.4 8.9 9.2 7.6 14 8.2" />
        </svg>
      );
    case "behance":
      return (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-blue-600 text-[9px] font-bold leading-none text-white"
        >
          Bē
        </span>
      );
    case "fontsinuse":
      return (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-border bg-secondary font-serif text-[10px] font-bold leading-none text-foreground"
        >
          F
        </span>
      );
    case "pinterest":
      return (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold leading-none text-white"
        >
          P
        </span>
      );
    case "huaban":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-3.5 shrink-0 text-rose-500"
          fill="currentColor"
        >
          <circle cx="8" cy="4" r="2.2" />
          <circle cx="11.8" cy="6.8" r="2.2" />
          <circle cx="10.4" cy="11.2" r="2.2" />
          <circle cx="5.6" cy="11.2" r="2.2" />
          <circle cx="4.2" cy="6.8" r="2.2" />
          <circle cx="8" cy="8" r="1.4" className="text-card" />
        </svg>
      );
  }
}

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
  viewportMode: BrowserViewportMode;
  viewportWidth: number;
  viewportHeight: number;
  loadError: string | null;
  active: boolean;
  controlMode?: "idle" | "ai" | "user";
  aiActivity?: BrowserAiActivity | null;
}

function detailCursorGestureTag(gesture?: BrowserAiCursor["gesture"]): string {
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

interface ExtractedImage {
  src: string;
  alt: string;
  width: number;
  height: number;
}

interface ExtractedColor {
  hex: string;
  count: number;
  role: "background" | "surface" | "text" | "accent";
}

interface ExtractedFont {
  family: string;
  role: "display" | "body" | "mono";
  sizePx: number;
  weight: string;
}

interface DesignSpecsPayload {
  colors: ExtractedColor[];
  fonts: ExtractedFont[];
  layoutSummary: string;
  viewportWidth: number;
  viewportHeight: number;
}

interface PageExtractPayload {
  ok?: boolean;
  url?: string;
  title?: string;
  description?: string;
  text?: string;
  images?: ExtractedImage[];
  designSpecs?: DesignSpecsPayload;
  error?: string;
}

interface CollectDraft {
  kind: "image" | "selection";
  name: string;
  style: string;
  usage: string;
  spaceId: string;
  tagsText: string;
  description: string;
  rating: number;
  autoAnalyze: boolean;
  pageUrl: string;
  pageTitle: string;
  text?: string;
  imageUrl?: string;
  image?: { base64: string; mime: string; ext: string };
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

function roleLabel(role: ExtractedFont["role"]): string {
  if (role === "display") return "标题";
  if (role === "mono") return "等宽";
  return "正文";
}

export interface LoomBrowserDetailWorkspaceProps {
  agentId: string;
  projectId?: string;
  sessionId: string;
  nodeId?: string;
  initialUrl?: string;
  initialMode?: BrowserViewportMode;
  onMetaChange?: (meta: { title: string; url: string }) => void;
  onStageText?: (text: string) => void;
  onBackToCanvas?: () => void;
  onNotice?: (message: string) => void;
}

export function LoomBrowserDetailWorkspace({
  agentId,
  sessionId,
  nodeId,
  initialUrl,
  initialMode = "desktop",
  onMetaChange,
  onStageText,
  onBackToCanvas,
  onNotice,
}: LoomBrowserDetailWorkspaceProps) {
  const nativeBrowser = desktopBridge()?.browser;
  const isNative = Boolean(nativeBrowser);

  const [state, setState] = useState<BrowserSessionState>(() => ({
    sessionId,
    url: initialUrl || "",
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    viewportMode: initialMode,
    viewportWidth: initialMode === "mobile" ? 390 : initialMode === "tablet" ? 768 : 1440,
    viewportHeight: initialMode === "mobile" ? 844 : initialMode === "tablet" ? 1024 : 900,
    loadError: null,
    active: false,
  }));
  const [addressDraft, setAddressDraft] = useState(() => formatCompactUrl(initialUrl || ""));
  const [startQuery, setStartQuery] = useState("");
  const [editingAddress, setEditingAddress] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [sniffing, setSniffing] = useState(false);
  const [sniffedForUrl, setSniffedForUrl] = useState("");
  const [extractedText, setExtractedText] = useState("");
  const [extractedImages, setExtractedImages] = useState<readonly ExtractedImage[]>([]);
  const [designSpecs, setDesignSpecs] = useState<DesignSpecsPayload | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("specs");
  const [gridOverlay, setGridOverlay] = useState(false);
  const [copiedColorHex, setCopiedColorHex] = useState<string | null>(null);
  const [savingImageUrl, setSavingImageUrl] = useState<string | null>(null);
  const [savingSpecsLibrary, setSavingSpecsLibrary] = useState(false);
  const [batchSavingImages, setBatchSavingImages] = useState(false);
  const [batchSavingLibrary, setBatchSavingLibrary] = useState(false);
  const [takingOver, setTakingOver] = useState(false);
  const [librarySpaces, setLibrarySpaces] = useState<ReadonlyArray<{ id: string; name: string }>>(
    [],
  );
  const [collectDraft, setCollectDraft] = useState<CollectDraft | null>(null);
  const [savingCollect, setSavingCollect] = useState(false);
  const [collectSaveError, setCollectSaveError] = useState<string | null>(null);
  const [collectNaturalDim, setCollectNaturalDim] = useState<{ w: number; h: number } | null>(null);

  const addressInputRef = useRef<HTMLInputElement>(null);
  const workspaceRootRef = useRef<HTMLDivElement>(null);
  const viewportHostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  // Zero-rerender screencast & coalesced input pipeline refs
  const frameMetaRef = useRef<{ width: number; height: number }>({
    width: initialMode === "mobile" ? 390 : initialMode === "tablet" ? 768 : 1440,
    height: initialMode === "mobile" ? 844 : initialMode === "tablet" ? 1024 : 900,
  });
  const pendingFrameSrcRef = useRef<string | null>(null);
  const frameRafRef = useRef<number | null>(null);
  const hasFrameRef = useRef(false);
  const lastMoveAtRef = useRef(0);
  const moveInFlightRef = useRef(false);
  const wheelPendingRef = useRef<{ x: number; y: number; deltaX: number; deltaY: number } | null>(
    null,
  );
  const wheelTimerRef = useRef<number | null>(null);
  const wheelInFlightRef = useRef(false);

  const editingAddressRef = useRef(false);
  editingAddressRef.current = editingAddress;
  const autoLoadedUrlRef = useRef("");
  const sniffInFlightUrlRef = useRef("");
  const onMetaChangeRef = useRef(onMetaChange);
  onMetaChangeRef.current = onMetaChange;
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;
  const stateRef = useRef(state);
  stateRef.current = state;

  const notify = useCallback((message: string) => {
    onNoticeRef.current?.(message);
  }, []);

  const returnToCanvas = useCallback(() => {
    if (nativeBrowser) {
      void nativeBrowser.sync({ sessionId, visible: false });
    }
    onBackToCanvas?.();
  }, [nativeBrowser, onBackToCanvas, sessionId]);

  const ensureLibrarySpaces = useCallback(async () => {
    try {
      const data = await loomPersonalAssetsApi.list();
      if (data.spaces.length > 0) {
        setLibrarySpaces(data.spaces.map((s) => ({ id: s.id, name: s.name })));
      }
    } catch {
      // Keep default space fallback
    }
  }, []);

  const openSaveToLibraryModal = useCallback(
    (draftInput: {
      kind: "image" | "selection";
      name: string;
      pageUrl: string;
      pageTitle: string;
      text?: string;
      imageUrl?: string;
      image?: { base64: string; mime: string; ext: string };
    }) => {
      setCollectSaveError(null);
      setCollectNaturalDim(null);
      setCollectDraft({
        kind: draftInput.kind,
        name: draftInput.name.slice(0, 60),
        style: "",
        usage: "",
        spaceId: "",
        tagsText: "",
        description: draftInput.pageTitle ? `来源：${draftInput.pageTitle}` : "",
        rating: 0,
        autoAnalyze: true,
        pageUrl: draftInput.pageUrl,
        pageTitle: draftInput.pageTitle,
        ...(draftInput.text ? { text: draftInput.text } : {}),
        ...(draftInput.imageUrl ? { imageUrl: draftInput.imageUrl } : {}),
        ...(draftInput.image ? { image: draftInput.image } : {}),
      });
      void ensureLibrarySpaces();
      if (
        draftInput.kind === "image" &&
        !draftInput.image &&
        draftInput.imageUrl &&
        nativeBrowser
      ) {
        const targetUrl = draftInput.imageUrl;
        void nativeBrowser
          .fetchImage(sessionId, targetUrl)
          .then((fetched) => {
            if (!fetched?.base64) return;
            setCollectDraft((prev) =>
              prev && prev.kind === "image" && prev.imageUrl === targetUrl && !prev.image
                ? { ...prev, image: fetched }
                : prev,
            );
          })
          .catch(() => undefined);
      }
    },
    [ensureLibrarySpaces, nativeBrowser, sessionId],
  );

  const syncMeta = useCallback((next: BrowserSessionState) => {
    if (next.url || next.title) {
      onMetaChangeRef.current?.({
        title: next.title || formatCompactUrl(next.url) || "浏览器",
        url: next.url || "",
      });
    }
  }, []);

  const measureDesktopHostSize = useCallback(() => {
    const host = viewportHostRef.current;
    if (host && host.clientWidth >= 320 && host.clientHeight >= 320) {
      return {
        width: Math.max(360, Math.min(1920, Math.round(host.clientWidth))),
        height: Math.max(420, Math.min(1280, Math.round(host.clientHeight))),
      };
    }
    const root = workspaceRootRef.current;
    if (!root) return null;
    const width = Math.round(root.clientWidth);
    const height = Math.round(root.clientHeight - 56);
    if (width < 320 || height < 320) return null;
    return {
      width: Math.max(360, Math.min(1920, width)),
      height: Math.max(420, Math.min(1280, height)),
    };
  }, []);

  // Keyboard shortcut Cmd+L / Ctrl+L focuses address bar.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "l") {
        event.preventDefault();
        addressInputRef.current?.focus();
        addressInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const fetchDesignSniff = useCallback(
    async (targetUrl: string, force = false) => {
      if (!targetUrl) return;
      if (!force && (sniffedForUrl === targetUrl || sniffInFlightUrlRef.current === targetUrl)) {
        return;
      }
      sniffInFlightUrlRef.current = targetUrl;
      setSniffing(true);
      try {
        if (nativeBrowser) {
          const payload = await nativeBrowser.extract(sessionId);
          if (!payload) {
            throw new Error("设计嗅探失败");
          }
          setExtractedImages(payload.images ?? []);
          setExtractedText(payload.text ?? "");
          setDesignSpecs(payload.designSpecs ?? null);
          setSniffedForUrl(targetUrl);
          return;
        }
        const res = await fetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/extract`,
          { credentials: "include" },
        );
        const payload = (await res.json()) as PageExtractPayload;
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || "设计嗅探失败");
        }
        setExtractedImages(payload.images ?? []);
        setExtractedText(payload.text ?? "");
        setDesignSpecs(payload.designSpecs ?? null);
        setSniffedForUrl(targetUrl);
      } catch (err) {
        if (force) {
          notify(err instanceof Error ? err.message : "设计嗅探失败");
        }
      } finally {
        if (sniffInFlightUrlRef.current === targetUrl) {
          sniffInFlightUrlRef.current = "";
        }
        setSniffing(false);
      }
    },
    [nativeBrowser, notify, sessionId, sniffedForUrl],
  );

  const navigate = useCallback(
    async (
      action: "load" | "back" | "forward" | "reload" | "home" | "set-mode" | "resize",
      options?: { url?: string; mode?: BrowserViewportMode; width?: number; height?: number },
    ) => {
      if (action === "load") {
        setSniffedForUrl("");
        setExtractedImages([]);
        setExtractedText("");
        setDesignSpecs(null);
        setCopiedColorHex(null);
        setHasFrame(false);
        hasFrameRef.current = false;
        setState((prev) => ({
          ...prev,
          loading: true,
          loadError: null,
          url: options?.url || prev.url,
        }));
      } else if (action === "reload") {
        setSniffedForUrl("");
      }

      if (nativeBrowser) {
        if (action === "resize") return;
        if (action === "set-mode") {
          const nextMode: BrowserViewportMode = options?.mode ?? "desktop";
          const nextW = nextMode === "mobile" ? 390 : nextMode === "tablet" ? 768 : 1440;
          const nextH = nextMode === "mobile" ? 844 : nextMode === "tablet" ? 1024 : 900;
          setState((prev) => ({
            ...prev,
            viewportMode: nextMode,
            viewportWidth: nextW,
            viewportHeight: nextH,
          }));
          const labels: Record<BrowserViewportMode, string> = {
            desktop: "桌面满屏",
            tablet: "平板 768px",
            mobile: "手机 390px",
          };
          notify(`已切换视口：${labels[nextMode]}`);
          return;
        }
        try {
          const next = await nativeBrowser.navigate({
            sessionId,
            action,
            ...(options?.url ? { url: options.url } : {}),
          });
          if (action === "home") {
            setSniffedForUrl("");
            setExtractedImages([]);
            setExtractedText("");
            setDesignSpecs(null);
            setInspectorOpen(false);
            setState((prev) => ({
              ...prev,
              url: "",
              title: "",
              loading: false,
              canGoBack: false,
              canGoForward: false,
              loadError: null,
              active: false,
            }));
            onMetaChangeRef.current?.({ title: "浏览器", url: "" });
            return;
          }
          if (next) {
            const merged: BrowserSessionState = {
              ...stateRef.current,
              url: next.url || stateRef.current.url,
              title: next.title,
              loading: next.loading,
              canGoBack: next.canGoBack,
              canGoForward: next.canGoForward,
              loadError: next.loadError,
              active: Boolean(next.url),
            };
            setState(merged);
            if (!editingAddressRef.current) {
              setAddressDraft(formatCompactUrl(merged.url));
            }
            syncMeta(merged);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "浏览器加载失败";
          setState((prev) => ({ ...prev, loading: false, loadError: msg }));
        }
        return;
      }

      let resolvedWidth = options?.width;
      let resolvedHeight = options?.height;
      const effectiveMode = options?.mode ?? stateRef.current.viewportMode;
      if (
        (action === "load" || (action === "set-mode" && effectiveMode === "desktop")) &&
        effectiveMode === "desktop" &&
        (resolvedWidth === undefined || resolvedHeight === undefined)
      ) {
        const measured = measureDesktopHostSize();
        if (measured) {
          resolvedWidth = measured.width;
          resolvedHeight = measured.height;
        }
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
              ...(resolvedWidth !== undefined ? { width: resolvedWidth } : {}),
              ...(resolvedHeight !== undefined ? { height: resolvedHeight } : {}),
            }),
          },
        );
        const payload = (await res.json()) as BrowserSessionState & { error?: string };
        if (!res.ok) {
          throw new Error(payload.error || "浏览器导航失败");
        }
        setState(payload);
        frameMetaRef.current = {
          width: payload.viewportWidth || frameMetaRef.current.width,
          height: payload.viewportHeight || frameMetaRef.current.height,
        };
        if (!editingAddressRef.current) {
          setAddressDraft(formatCompactUrl(payload.url));
        }
        if (action === "home") {
          if (imgRef.current) {
            imgRef.current.removeAttribute("src");
          }
          pendingFrameSrcRef.current = null;
          hasFrameRef.current = false;
          setHasFrame(false);
          setSniffedForUrl("");
          setExtractedImages([]);
          setExtractedText("");
          setDesignSpecs(null);
          setInspectorOpen(false);
          onMetaChangeRef.current?.({ title: "浏览器", url: "" });
        } else {
          syncMeta(payload);
        }
        if (action === "set-mode" && options?.mode) {
          const labels: Record<BrowserViewportMode, string> = {
            desktop: "桌面满屏",
            tablet: "平板 768px",
            mobile: "手机 390px",
          };
          notify(`已切换视口：${labels[options.mode]}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "浏览器加载失败";
        setState((prev) => ({ ...prev, loading: false, loadError: msg }));
      }
    },
    [measureDesktopHostSize, nativeBrowser, notify, sessionId, syncMeta],
  );

  // Hydrate existing session state or auto-open initialUrl on mount.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (nativeBrowser) {
        try {
          const remote = await nativeBrowser.sync({ sessionId, visible: false });
          if (cancelled) return;
          if (remote?.url) {
            const merged: BrowserSessionState = {
              ...stateRef.current,
              url: remote.url,
              title: remote.title,
              loading: remote.loading,
              canGoBack: remote.canGoBack,
              canGoForward: remote.canGoForward,
              loadError: remote.loadError,
              active: true,
            };
            setState(merged);
            if (!editingAddressRef.current) setAddressDraft(formatCompactUrl(remote.url));
            autoLoadedUrlRef.current = remote.url;
            syncMeta(merged);
            return;
          }
          if (initialUrl && autoLoadedUrlRef.current !== initialUrl) {
            autoLoadedUrlRef.current = initialUrl;
            await navigate("load", { url: initialUrl });
          }
        } catch {
          // Ignore transient IPC hydration errors.
        }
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
        if (remote.controlMode === "ai" || (remote.active && remote.url)) {
          setState(remote);
          frameMetaRef.current = {
            width: remote.viewportWidth || frameMetaRef.current.width,
            height: remote.viewportHeight || frameMetaRef.current.height,
          };
          if (!editingAddressRef.current) setAddressDraft(formatCompactUrl(remote.url));
          if (remote.url) autoLoadedUrlRef.current = remote.url;
          syncMeta(remote);
          return;
        }
        if (initialUrl && autoLoadedUrlRef.current !== initialUrl) {
          autoLoadedUrlRef.current = initialUrl;
          await navigate("load", { url: initialUrl });
        }
      } catch {
        // Ignore transient hydration failures.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialMode, initialUrl, nativeBrowser, navigate, sessionId, syncMeta]);

  // Native Electron WebContentsView live state updates + bounds/visibility synchronization.
  useEffect(() => {
    if (!nativeBrowser) return;
    const unsub = nativeBrowser.onState((next) => {
      if (next.sessionId !== sessionId) return;
      const merged: BrowserSessionState = {
        ...stateRef.current,
        url: next.url,
        title: next.title,
        loading: next.loading,
        canGoBack: next.canGoBack,
        canGoForward: next.canGoForward,
        loadError: next.loadError,
        active: Boolean(next.url),
      };
      setState(merged);
      if (!editingAddressRef.current) {
        setAddressDraft(formatCompactUrl(next.url));
      }
      syncMeta(merged);
    });
    const unsubCollect = nativeBrowser.onCollect((evt) => {
      if (evt.sessionId !== sessionId) return;
      if (evt.target === "canvas") {
        if (evt.kind === "selection" && evt.text) {
          const cardTitle = evt.title || evt.pageTitle || "网页选区";
          const md = `# ${cardTitle}\n\n来源：${evt.pageUrl}\n\n${evt.text}`;
          window.dispatchEvent(
            new CustomEvent("loom:browser-spawn-text", {
              detail: {
                ...(nodeId ? { sourceNodeId: nodeId } : {}),
                title: cardTitle.slice(0, 28),
                text: md.slice(0, 6000),
              },
            }),
          );
          notify("已将选中文字采回画布");
          returnToCanvas();
          return;
        }
        if (evt.kind === "image" && evt.imageUrl) {
          void (async () => {
            try {
              let pathResult = "";
              if (evt.image?.base64) {
                const upRes = await fetch("/api/loom/browser/upload-capture", {
                  method: "POST",
                  credentials: "include",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    agentId,
                    base64: evt.image.base64,
                    title: evt.title || evt.pageTitle || "网页参考图",
                  }),
                });
                const upJson = (await upRes.json()) as {
                  ok?: boolean;
                  file?: { path: string };
                  error?: string;
                };
                if (!upRes.ok || !upJson.ok || !upJson.file?.path) {
                  throw new Error(upJson.error || "保存图片失败");
                }
                pathResult = upJson.file.path;
              } else {
                const res = await fetch(
                  `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/save-image`,
                  {
                    method: "POST",
                    credentials: "include",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      agentId,
                      imageUrl: evt.imageUrl,
                      title: evt.title || evt.pageTitle || "网页参考图",
                      target: "canvas",
                    }),
                  },
                );
                const payload = (await res.json()) as {
                  ok?: boolean;
                  file?: { path: string };
                  error?: string;
                };
                if (!res.ok || !payload.ok || !payload.file?.path) {
                  throw new Error(payload.error || "抓取图片失败");
                }
                pathResult = payload.file.path;
              }
              window.dispatchEvent(
                new CustomEvent("loom:browser-spawn-image", {
                  detail: {
                    ...(nodeId ? { sourceNodeId: nodeId } : {}),
                    path: pathResult,
                    title: evt.title || evt.pageTitle || "网页参考图",
                  },
                }),
              );
              notify("已将图片采回画布");
              returnToCanvas();
            } catch (err) {
              notify(err instanceof Error ? err.message : "图片入画布失败");
            }
          })();
        }
        return;
      }

      // Open Loom's official "保存到个人素材库" modal (same dialog used by Inspiration)
      const defaultName =
        evt.title?.trim() ||
        (evt.kind === "selection" && evt.text
          ? evt.text.replace(/\s+/g, " ").trim().slice(0, 28)
          : evt.pageTitle || "网页采集");
      openSaveToLibraryModal({
        kind: evt.kind,
        name: defaultName,
        pageUrl: evt.pageUrl,
        pageTitle: evt.pageTitle,
        ...(evt.text ? { text: evt.text } : {}),
        ...(evt.imageUrl ? { imageUrl: evt.imageUrl } : {}),
        ...(evt.image ? { image: evt.image } : {}),
      });
    });
    return () => {
      unsub();
      unsubCollect();
      void nativeBrowser.sync({ sessionId, visible: false });
    };
  }, [
    agentId,
    nativeBrowser,
    nodeId,
    notify,
    openSaveToLibraryModal,
    returnToCanvas,
    sessionId,
    syncMeta,
  ]);

  const hasActiveUrl = Boolean(state.url);
  const hasCollectModal = Boolean(collectDraft);
  useEffect(() => {
    if (!nativeBrowser) return;
    const el = stageRef.current;
    if (!hasActiveUrl || state.loadError || !el || hasCollectModal) {
      void nativeBrowser.sync({ sessionId, visible: false });
      return;
    }

    let rafId: number | null = null;
    const syncBoundsNow = () => {
      rafId = null;
      const target = stageRef.current;
      if (!target) {
        void nativeBrowser.sync({ sessionId, visible: false });
        return;
      }
      const rect = target.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) {
        void nativeBrowser.sync({ sessionId, visible: false });
        return;
      }
      const hasBlockingOverlay = Boolean(
        document.querySelector('[role="dialog"], [data-testid="canvas-new-browser-tab"]'),
      );
      const centerEl = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      const isVisibleCenter =
        !hasBlockingOverlay &&
        Boolean(centerEl && (centerEl === target || target.contains(centerEl)));

      if (!isVisibleCenter) {
        void nativeBrowser.sync({ sessionId, visible: false });
        return;
      }

      void nativeBrowser.sync({
        sessionId,
        visible: true,
        bounds: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
      });
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(syncBoundsNow);
    };

    scheduleSync();
    const resizeObs = new ResizeObserver(scheduleSync);
    resizeObs.observe(el);
    const mutObs = new MutationObserver(scheduleSync);
    mutObs.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "hidden", "data-state"],
    });
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("scroll", scheduleSync, true);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      mutObs.disconnect();
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("scroll", scheduleSync, true);
    };
  }, [
    hasActiveUrl,
    hasCollectModal,
    inspectorOpen,
    nativeBrowser,
    sessionId,
    state.loadError,
    state.viewportMode,
  ]);

  // Subscribe to SSE live frame and state stream only while browsing a URL in non-native (web) mode.
  useEffect(() => {
    if (nativeBrowser || !hasActiveUrl) return;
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
          frameMetaRef.current = {
            width: remote.viewportWidth || frameMetaRef.current.width,
            height: remote.viewportHeight || frameMetaRef.current.height,
          };
          if (!editingAddressRef.current) {
            setAddressDraft(formatCompactUrl(remote.url));
          }
          syncMeta(remote);
        })
        .catch(() => undefined);
    };

    const flushFrame = () => {
      frameRafRef.current = null;
      const src = pendingFrameSrcRef.current;
      if (!src) return;
      pendingFrameSrcRef.current = null;
      if (imgRef.current) {
        imgRef.current.src = src;
      }
      if (!hasFrameRef.current) {
        hasFrameRef.current = true;
        setHasFrame(true);
      }
    };

    source.addEventListener("frame", (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as {
          data?: string;
          metadata?: { deviceWidth?: number; deviceHeight?: number };
        };
        if (msg.metadata?.deviceWidth || msg.metadata?.deviceHeight) {
          frameMetaRef.current = {
            width: msg.metadata?.deviceWidth ?? frameMetaRef.current.width,
            height: msg.metadata?.deviceHeight ?? frameMetaRef.current.height,
          };
        }
        if (msg.data) {
          pendingFrameSrcRef.current = `data:image/jpeg;base64,${msg.data}`;
          if (frameRafRef.current === null) {
            frameRafRef.current = window.requestAnimationFrame(flushFrame);
          }
        }
      } catch {
        // Ignore malformed SSE frame.
      }
    });

    source.addEventListener("state", (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as { state?: BrowserSessionState };
        if (msg.state) {
          setState(msg.state);
          frameMetaRef.current = {
            width: msg.state.viewportWidth || frameMetaRef.current.width,
            height: msg.state.viewportHeight || frameMetaRef.current.height,
          };
          if (!editingAddressRef.current) {
            setAddressDraft(formatCompactUrl(msg.state.url));
          }
          syncMeta(msg.state);
        }
      } catch {
        // Ignore malformed SSE state.
      }
    });

    return () => {
      closed = true;
      source.close();
      if (frameRafRef.current !== null) {
        window.cancelAnimationFrame(frameRafRef.current);
        frameRafRef.current = null;
      }
    };
  }, [hasActiveUrl, initialMode, nativeBrowser, sessionId, syncMeta]);

  // Keep Chromium's desktop viewport matched to the actual container dimensions in non-native (web) mode.
  useEffect(() => {
    const host = viewportHostRef.current;
    if (nativeBrowser || !hasActiveUrl || state.viewportMode !== "desktop" || !host) return;

    let timer: number | null = null;
    const scheduleResize = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        const measured = measureDesktopHostSize();
        if (!measured) return;
        const curr = stateRef.current;
        if (curr.viewportMode !== "desktop" || !curr.active) return;
        if (
          Math.abs(measured.width - curr.viewportWidth) <= 8 &&
          Math.abs(measured.height - curr.viewportHeight) <= 8
        ) {
          return;
        }
        void navigate("resize", measured);
      }, 320);
    };

    scheduleResize();
    const observer = new ResizeObserver(scheduleResize);
    observer.observe(host);

    return () => {
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [hasActiveUrl, measureDesktopHostSize, navigate, state.viewportMode]);

  // Auto-sniff design specs & images ONLY when the inspector drawer is explicitly open.
  useEffect(() => {
    if (!inspectorOpen || !state.active || !state.url || state.loading || state.loadError) return;
    if (sniffedForUrl === state.url) return;
    const timer = window.setTimeout(() => {
      void fetchDesignSniff(state.url);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    fetchDesignSniff,
    inspectorOpen,
    sniffedForUrl,
    state.active,
    state.loadError,
    state.loading,
    state.url,
  ]);

  const mapCoords = useCallback((clientX: number, clientY: number) => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const vw = frameMetaRef.current.width || stateRef.current.viewportWidth || 1440;
    const vh = frameMetaRef.current.height || stateRef.current.viewportHeight || 900;
    return {
      x: Math.max(0, Math.min(vw, Math.round(((clientX - rect.left) / rect.width) * vw))),
      y: Math.max(0, Math.min(vh, Math.round(((clientY - rect.top) / rect.height) * vh))),
    };
  }, []);

  const postInput = useCallback(
    async (payload: Record<string, unknown>) => {
      await fetch(`/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/input`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => undefined);
    },
    [sessionId],
  );

  const flushWheel = useCallback(() => {
    if (wheelTimerRef.current !== null) {
      window.clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
    }
    if (wheelInFlightRef.current || !wheelPendingRef.current) return;
    const batch = wheelPendingRef.current;
    wheelPendingRef.current = null;
    wheelInFlightRef.current = true;
    void postInput({
      type: "input_mouse",
      eventType: "mouseWheel",
      x: batch.x,
      y: batch.y,
      deltaX: Math.round(batch.deltaX),
      deltaY: Math.round(batch.deltaY),
    }).finally(() => {
      wheelInFlightRef.current = false;
      if (wheelPendingRef.current) {
        flushWheel();
      }
    });
  }, [postInput]);

  useEffect(() => {
    return () => {
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current);
      }
    };
  }, []);

  const isAiControlling = !isNative && state.controlMode === "ai";
  const isUserTakenOver = !isNative && state.controlMode === "user";
  const aiCursor = isAiControlling ? state.aiActivity?.cursor : undefined;
  const cursorVw = frameMetaRef.current.width || state.viewportWidth || 1440;
  const cursorVh = frameMetaRef.current.height || state.viewportHeight || 900;

  useEffect(() => {
    if (!isAiControlling) return;
    setEditingAddress(false);
    setAddressDraft(formatCompactUrl(state.url));
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (activeEl?.closest("header") || activeEl === stageRef.current) {
      activeEl.blur();
    }
  }, [isAiControlling, state.url]);

  const handleControlMode = useCallback(
    async (mode: "user" | "idle") => {
      if (isNative || takingOver) return;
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
          notify("已接管浏览器，可直接点击或输入");
        } else {
          notify("已交回 AI 控制权");
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : "切换控制权失败");
      } finally {
        setTakingOver(false);
      }
    },
    [isNative, notify, sessionId, takingOver],
  );

  const handleSubmitUrl = (event: FormEvent) => {
    event.preventDefault();
    if (isAiControlling) return;
    const raw = addressDraft.trim();
    if (!raw) return;
    setEditingAddress(false);
    void navigate("load", { url: raw });
  };

  const handleStartSubmit = (event: FormEvent) => {
    event.preventDefault();
    const raw = startQuery.trim();
    if (!raw) return;
    setAddressDraft(raw);
    void navigate("load", { url: raw });
  };

  const handleOpenInspectorTab = (tab: InspectorTab) => {
    if (!state.url) {
      notify("先打开一个网页，再进行设计规范提取或资源嗅探");
      return;
    }
    if (inspectorOpen && inspectorTab === tab) {
      setInspectorOpen(false);
      return;
    }
    setInspectorTab(tab);
    setInspectorOpen(true);
    if (sniffedForUrl !== state.url) {
      void fetchDesignSniff(state.url);
    }
  };

  const handleToggleGrid = () => {
    if (!state.url) {
      notify("打开网页后即可开启 12 栏参考网格");
      return;
    }
    const next = !gridOverlay;
    setGridOverlay(next);
    if (nativeBrowser) {
      void nativeBrowser.setGrid(sessionId, next);
    }
    notify(next ? "已开启 12 栏参考网格" : "已关闭参考网格");
  };

  const handleCaptureToCanvas = async (fullPage = false) => {
    if (!agentId || !state.url || capturing) return;
    setCapturing(true);
    try {
      let filePath = "";
      if (nativeBrowser) {
        const shot = await nativeBrowser.capture(sessionId, fullPage);
        if (!shot?.base64) {
          throw new Error("截屏失败");
        }
        const uploadRes = await fetch("/api/loom/browser/upload-capture", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            agentId,
            base64: shot.base64,
            title: shot.title || state.title || "网页截屏",
          }),
        });
        const uploadPayload = (await uploadRes.json()) as {
          ok?: boolean;
          file?: { path: string };
          error?: string;
        };
        if (!uploadRes.ok || !uploadPayload.ok || !uploadPayload.file?.path) {
          throw new Error(uploadPayload.error || "保存截屏失败");
        }
        filePath = uploadPayload.file.path;
      } else {
        const res = await fetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/capture`,
          {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              agentId,
              target: "canvas",
              ...(fullPage ? { fullPage: true } : {}),
            }),
          },
        );
        const payload = (await res.json()) as {
          ok?: boolean;
          file?: { path: string };
          error?: string;
        };
        if (!res.ok || !payload.ok || !payload.file?.path) {
          throw new Error(payload.error || "截屏失败");
        }
        filePath = payload.file.path;
      }
      window.dispatchEvent(
        new CustomEvent("loom:browser-spawn-image", {
          detail: {
            ...(nodeId ? { sourceNodeId: nodeId } : {}),
            path: filePath,
            title: state.title || "网页截屏",
          },
        }),
      );
      notify(fullPage ? "已整页截屏并采回画布" : "已截屏并生成画布图片卡");
      returnToCanvas();
    } catch (err) {
      notify(err instanceof Error ? err.message : "截屏失败");
    } finally {
      setCapturing(false);
    }
  };

  const handleCopyColor = async (hex: string) => {
    setCopiedColorHex(hex);
    try {
      await navigator.clipboard.writeText(hex);
    } catch {
      // Ignore clipboard permission errors in restricted contexts.
    }
    notify(`已复制色值 ${hex}`);
  };

  const formatDesignSpecsMarkdown = useCallback(() => {
    const title = state.title || formatCompactUrl(state.url) || "网页设计规范";
    const colorsLine =
      designSpecs && designSpecs.colors.length > 0
        ? designSpecs.colors
            .map((c) => `- \`${c.hex}\`（${c.role} · 出现 ${c.count} 处）`)
            .join("\n")
        : "- 暂未检测到显式色值";
    const fontsLine =
      designSpecs && designSpecs.fonts.length > 0
        ? designSpecs.fonts
            .map((f) => `- **${roleLabel(f.role)}**：\`${f.family}\` · ${f.sizePx}px / ${f.weight}`)
            .join("\n")
        : "- 暂未检测到字体信息";
    const summary =
      designSpecs?.layoutSummary || "已完成网页视觉规范采集，可用于参考布局、配色与字体层级。";
    return `# ${title} · 设计规范\n\n来源：${state.url}\n视口：${state.viewportWidth}px\n\n## 配色提取\n${colorsLine}\n\n## 字体与字阶\n${fontsLine}\n\n## 布局特征\n${summary}`;
  }, [designSpecs, state.title, state.url, state.viewportWidth]);

  const handleSavePaletteToCanvas = () => {
    if (!state.url || !designSpecs?.colors.length) {
      notify("暂未提取到有效色值");
      return;
    }
    const md = `# ${state.title || formatCompactUrl(state.url)} · 配色板\n\n来源：${state.url}\n\n${designSpecs.colors
      .map((c) => `- \`${c.hex}\`（${c.role}）`)
      .join("\n")}`;
    window.dispatchEvent(
      new CustomEvent("loom:browser-spawn-text", {
        detail: {
          ...(nodeId ? { sourceNodeId: nodeId } : {}),
          title: `${(state.title || "网页").slice(0, 18)} · 色板`,
          text: md,
        },
      }),
    );
    notify(`已将 ${designSpecs.colors.length} 个色值存为画布色板卡`);
    returnToCanvas();
  };

  const handleSpawnSpecsToCanvas = () => {
    if (!state.url) return;
    window.dispatchEvent(
      new CustomEvent("loom:browser-spawn-text", {
        detail: {
          ...(nodeId ? { sourceNodeId: nodeId } : {}),
          title: `${(state.title || "网页").slice(0, 18)} · 设计规范`,
          text: formatDesignSpecsMarkdown(),
        },
      }),
    );
    notify("已提取页面设计规范并生成画布卡片");
    returnToCanvas();
  };

  const handleSendSpecsToAi = () => {
    if (!state.url || !onStageText) return;
    onStageText(
      `请参考以下网页设计规范与结构，在当前画布为我复刻设计方案：\n\n${formatDesignSpecsMarkdown()}`,
    );
    notify("已将页面规范发送给 AI 对话框");
  };

  const handleExtractTextToCanvas = () => {
    if (!state.url) return;
    if (!extractedText.trim()) {
      void fetchDesignSniff(state.url, true);
      notify("正在扫描网页正文，请稍后再试");
      return;
    }
    const bodyText = `# ${state.title || "网页摘要"}\n\n来源：${state.url}\n\n${extractedText.trim()}`;
    window.dispatchEvent(
      new CustomEvent("loom:browser-spawn-text", {
        detail: {
          ...(nodeId ? { sourceNodeId: nodeId } : {}),
          title: `${(state.title || "网页").slice(0, 22)} · 正文`,
          text: bodyText.slice(0, 6000),
        },
      }),
    );
    notify("已提取网页正文为文本卡");
    returnToCanvas();
  };

  const saveOneImageToCanvas = useCallback(
    async (img: ExtractedImage, silent = false) => {
      if (!agentId) return false;
      let savedPath = "";
      if (nativeBrowser) {
        const fetched = await nativeBrowser.fetchImage(sessionId, img.src);
        if (fetched?.base64) {
          const uploadRes = await fetch("/api/loom/browser/upload-capture", {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              agentId,
              base64: fetched.base64,
              title: img.alt || state.title || "网页参考图",
            }),
          });
          const uploadPayload = (await uploadRes.json()) as {
            ok?: boolean;
            file?: { path: string };
          };
          if (uploadRes.ok && uploadPayload.ok && uploadPayload.file?.path) {
            savedPath = uploadPayload.file.path;
          }
        }
      }

      if (!savedPath) {
        const res = await fetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/save-image`,
          {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              agentId,
              imageUrl: img.src,
              title: img.alt || state.title || "网页参考图",
              target: "canvas",
            }),
          },
        );
        const payload = (await res.json()) as {
          ok?: boolean;
          file?: { path: string };
          error?: string;
        };
        if (!res.ok || !payload.ok || !payload.file?.path) {
          if (!silent) {
            throw new Error(payload.error || "抓取图片失败");
          }
          return false;
        }
        savedPath = payload.file.path;
      }

      window.dispatchEvent(
        new CustomEvent("loom:browser-spawn-image", {
          detail: {
            ...(nodeId ? { sourceNodeId: nodeId } : {}),
            path: savedPath,
            title: img.alt || state.title || "网页参考图",
          },
        }),
      );
      return true;
    },
    [agentId, nativeBrowser, nodeId, sessionId, state.title],
  );

  const saveOneImageToLibrary = useCallback(
    async (img: ExtractedImage, silent = false) => {
      if (nativeBrowser) {
        const fetched = await nativeBrowser.fetchImage(sessionId, img.src);
        if (fetched?.base64) {
          const title = (img.alt || state.title || "网页参考图").slice(0, 64);
          await loomPersonalAssetsApi.create({
            name: title,
            kind: "image",
            base64: fetched.base64,
            mime: fetched.mime,
            filename: `${title}${fetched.ext}`,
            source: { url: state.url },
          });
          return true;
        }
      }
      if (!agentId) return false;
      const res = await fetch(
        `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/save-image`,
        {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            agentId,
            imageUrl: img.src,
            title: img.alt || state.title || "网页参考图",
            target: "personal-asset",
          }),
        },
      );
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        if (!silent) {
          throw new Error(payload.error || "保存到资料库失败");
        }
        return false;
      }
      return true;
    },
    [agentId, nativeBrowser, sessionId, state.title, state.url],
  );

  const handleSaveExtractedImage = async (img: ExtractedImage) => {
    if (savingImageUrl || batchSavingImages) return;
    setSavingImageUrl(img.src);
    try {
      const saved = await saveOneImageToCanvas(img);
      if (saved) {
        notify("已将图片采回画布");
        returnToCanvas();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "抓取图片失败");
    } finally {
      setSavingImageUrl(null);
    }
  };

  const handleSaveExtractedImageToLibrary = (img: ExtractedImage) => {
    if (savingImageUrl || batchSavingLibrary) return;
    openSaveToLibraryModal({
      kind: "image",
      name: img.alt || state.title || "网页参考图",
      imageUrl: img.src,
      pageUrl: state.url,
      pageTitle: state.title || formatCompactUrl(state.url) || "网页参考图",
    });
  };

  const handleBatchSaveImages = async () => {
    if (batchSavingImages || extractedImages.length === 0) return;
    const targets = extractedImages.slice(0, 6);
    setBatchSavingImages(true);
    let successCount = 0;
    try {
      for (const img of targets) {
        const ok = await saveOneImageToCanvas(img, true);
        if (ok) successCount += 1;
      }
      if (successCount > 0) {
        notify(`已将 ${successCount} 项页面图片采回当前画布`);
        returnToCanvas();
      } else {
        notify("外链图片受防盗链限制，请使用「整页截屏入画布」");
      }
    } finally {
      setBatchSavingImages(false);
    }
  };

  const handleBatchSaveLibraryImages = async () => {
    if (batchSavingLibrary || extractedImages.length === 0) return;
    const targets = extractedImages.slice(0, 6);
    setBatchSavingLibrary(true);
    let successCount = 0;
    try {
      for (const img of targets) {
        const ok = await saveOneImageToLibrary(img, true);
        if (ok) successCount += 1;
      }
      if (successCount > 0) {
        notify(`已将 ${successCount} 项图片保存到资料库`);
      } else {
        notify("部分图片受防盗链限制，可在页面中右键直接保存");
      }
    } finally {
      setBatchSavingLibrary(false);
    }
  };

  const handleSaveSpecsToLibrary = async () => {
    if (!state.url || savingSpecsLibrary) return;
    setSavingSpecsLibrary(true);
    try {
      const title = state.title || formatCompactUrl(state.url) || "网页";
      await loomPersonalAssetsApi.create({
        name: `${title.slice(0, 48)} · 设计规范`,
        kind: "text",
        content: formatDesignSpecsMarkdown(),
        filename: `${title.slice(0, 32)}-design-specs.md`,
        mime: "text/markdown",
        source: { url: state.url },
      });
      notify("已将页面设计规范保存到资料库");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存规范失败");
    } finally {
      setSavingSpecsLibrary(false);
    }
  };

  const handleSaveCollectDraftToLibrary = async () => {
    if (!collectDraft || savingCollect) return;
    const cleanName = collectDraft.name.trim();
    if (!cleanName) {
      setCollectSaveError("请输入素材名称");
      return;
    }
    setSavingCollect(true);
    setCollectSaveError(null);
    try {
      const tags = collectDraft.tagsText
        .split(/[,，、\n]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const description = collectDraft.description.trim();
      const style = collectDraft.style.trim();
      const usage = collectDraft.usage.trim();
      const sharedMeta = {
        spaceId: collectDraft.spaceId || "default",
        tags,
        ...(description ? { description } : {}),
        ...(style ? { style } : {}),
        ...(usage ? { usage } : {}),
        ...(collectDraft.rating > 0 ? { rating: collectDraft.rating } : {}),
        source: { url: collectDraft.pageUrl },
        skipAutoAnalyze: !collectDraft.autoAnalyze,
      };
      if (collectDraft.kind === "selection") {
        const body = `# ${cleanName}\n\n来源：${collectDraft.pageUrl}\n\n${collectDraft.text || ""}`;
        await loomPersonalAssetsApi.create({
          name: cleanName,
          kind: "text",
          content: body,
          filename: `${cleanName.slice(0, 40)}.md`,
          mime: "text/markdown",
          ...sharedMeta,
        });
      } else {
        let fetched = collectDraft.image;
        if (!fetched && collectDraft.imageUrl && nativeBrowser) {
          fetched = (await nativeBrowser.fetchImage(sessionId, collectDraft.imageUrl)) ?? undefined;
        }
        if (!fetched?.base64) {
          throw new Error("未能读取图片数据，可改用「入画布」或整页截屏");
        }
        await loomPersonalAssetsApi.create({
          name: cleanName,
          kind: "image",
          base64: fetched.base64,
          mime: fetched.mime,
          filename: `${cleanName.slice(0, 40)}${fetched.ext}`,
          ...sharedMeta,
        });
      }
      notify(
        collectDraft.autoAnalyze ? "已保存到资料库，AI 正在提炼标签与提示词" : "已保存到资料库",
      );
      setCollectDraft(null);
      setCollectSaveError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "保存到资料库失败，请稍后重试";
      setCollectSaveError(msg);
      notify(msg);
    } finally {
      setSavingCollect(false);
    }
  };

  const hasPage = Boolean(state.url);
  const isDesktop = state.viewportMode === "desktop";

  return (
    <div
      ref={workspaceRootRef}
      data-testid="loom-browser-detail-workspace"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Ambient Ethereal Mist Glows on Start Page */}
      {!hasPage ? (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-32 left-1/4 size-96 rounded-full bg-violet-300/18 blur-3xl dark:bg-violet-500/10" />
          <div className="absolute right-1/4 bottom-0 size-96 rounded-full bg-orange-200/18 blur-3xl dark:bg-amber-500/10" />
        </div>
      ) : null}

      {/* Unified Top Chrome: Navigation + Centered Address Bar + Designer Tools */}
      <header className="relative z-20 grid h-14 shrink-0 grid-cols-12 items-center gap-2.5 border-b border-border/60 bg-card/90 px-4 backdrop-blur-md">
        {/* Left: Browser Navigation */}
        <div className="col-span-3 flex items-center gap-0.5 lg:col-span-4">
          <button
            type="button"
            disabled={isAiControlling || !state.canGoBack}
            title="后退"
            aria-label="后退"
            onClick={() => void navigate("back")}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <ArrowLeft className="size-4" />
          </button>
          <button
            type="button"
            disabled={isAiControlling || !state.canGoForward}
            title="前进"
            aria-label="前进"
            onClick={() => void navigate("forward")}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <ArrowRight className="size-4" />
          </button>
          <button
            type="button"
            disabled={isAiControlling || !hasPage}
            title="刷新"
            aria-label="刷新"
            onClick={() => void navigate("reload")}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <RefreshCw className={`size-3.5 ${state.loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            disabled={isAiControlling || !hasPage}
            title="返回起始页"
            aria-label="返回起始页"
            onClick={() => void navigate("home")}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <Home className="size-3.5" />
          </button>
        </div>

        {/* Center: Dead-Center Sleek Address Bar */}
        <form
          onSubmit={handleSubmitUrl}
          className="col-span-5 flex min-w-0 justify-center lg:col-span-4"
        >
          <div className="relative w-full max-w-md">
            <Search
              className="pointer-events-none absolute start-3.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.85}
            />
            <input
              ref={addressInputRef}
              type="text"
              value={addressDraft}
              readOnly={isAiControlling}
              disabled={isAiControlling}
              placeholder="输入网址或搜索灵感…"
              aria-label="浏览器地址栏"
              data-testid="browser-tab-url-input"
              onFocus={(event) => {
                if (isAiControlling) {
                  event.currentTarget.blur();
                  return;
                }
                setEditingAddress(true);
                if (state.url) setAddressDraft(state.url);
                event.currentTarget.select();
              }}
              onBlur={() => {
                setEditingAddress(false);
                setAddressDraft(formatCompactUrl(state.url));
              }}
              onChange={(event) => setAddressDraft(event.target.value)}
              className="h-8 w-full rounded-full border border-border/70 bg-secondary/75 ps-9 pe-11 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-primary/40 focus:bg-card focus:outline-none focus:ring-2 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-70"
            />
            <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 font-mono text-[11px] text-muted-foreground">
              ⌘L
            </span>
          </div>
        </form>

        {/* Right: Viewport + Grid Aids & Core Design Inspector Actions */}
        <div className="col-span-4 flex items-center justify-end gap-1.5">
          <div className="hidden items-center rounded-full border border-border/60 bg-secondary/80 p-0.5 xl:inline-flex">
            <button
              type="button"
              title="桌面满屏"
              aria-label="桌面视口"
              onClick={() => void navigate("set-mode", { mode: "desktop" })}
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                state.viewportMode === "desktop"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Monitor className="size-3.5" />
            </button>
            <button
              type="button"
              title="平板视口 768px"
              aria-label="平板视口"
              onClick={() => void navigate("set-mode", { mode: "tablet" })}
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                state.viewportMode === "tablet"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Tablet className="size-3.5" />
            </button>
            <button
              type="button"
              title="手机视口 390px"
              aria-label="手机视口"
              onClick={() => void navigate("set-mode", { mode: "mobile" })}
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                state.viewportMode === "mobile"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Smartphone className="size-3.5" />
            </button>
            <span className="mx-0.5 h-3.5 w-px bg-border/70" />
            <button
              type="button"
              title="12 栏参考网格"
              aria-label="参考网格"
              onClick={handleToggleGrid}
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                gridOverlay
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Grid3X3 className="size-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => handleOpenInspectorTab("assets")}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12px] font-medium transition-colors ${
              hasPage && inspectorOpen && inspectorTab === "assets"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <Images className="size-3.5" />
            <span>资源嗅探</span>
          </button>

          <button
            type="button"
            onClick={() => handleOpenInspectorTab("specs")}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12px] font-medium transition-colors ${
              hasPage && inspectorOpen && inspectorTab === "specs"
                ? "bg-primary text-primary-foreground shadow-2xs hover:bg-primary/90"
                : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <Pipette className="size-3.5" />
            <span>提取规范</span>
          </button>

          {hasPage ? (
            <button
              type="button"
              title="在系统浏览器打开"
              aria-label="在系统浏览器打开"
              onClick={() => window.open(state.url, "_blank", "noopener,noreferrer")}
              className="hidden size-8 items-center justify-center rounded-full border border-border/70 bg-card text-muted-foreground transition-colors hover:text-foreground sm:flex"
            >
              <ExternalLink className="size-3.5" />
            </button>
          ) : null}
        </div>
      </header>

      {/* Main Content Area */}
      {!hasPage ? (
        /* ======================================================= */
        /* VIEW 1: Editorial Visual Start Page                     */
        /* ======================================================= */
        <main className="rk-scroll relative z-10 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-6 py-8 pb-20 sm:px-8">
            {/* Serene Floating Hero Search */}
            <section className="flex flex-col items-center gap-5 pt-2 text-center">
              <div className="flex max-w-xl flex-col gap-1.5">
                <h1 className="text-balance text-[28px] font-semibold tracking-[-0.025em] text-foreground sm:text-[34px]">
                  发现与采撷设计灵感
                </h1>
                <p className="text-pretty text-[14px] text-muted-foreground">
                  浏览全球精选设计站点，实时嗅探配色与字体规范，一键采回当前画布。
                </p>
              </div>

              <div className="flex w-full max-w-2xl flex-col gap-3.5">
                <form
                  onSubmit={handleStartSubmit}
                  className="relative flex items-center rounded-full border border-border/70 bg-card/95 p-1.5 ps-5 shadow-[0_6px_24px_rgba(20,21,24,0.05)] backdrop-blur-md focus-within:ring-2 focus-within:ring-primary/15 dark:shadow-none"
                >
                  <Search className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.85} />
                  <input
                    type="text"
                    value={startQuery}
                    onChange={(event) => setStartQuery(event.target.value)}
                    placeholder="输入网址（如 godly.website）或搜索「极简建筑排版」「SaaS 仪表盘」…"
                    aria-label="快速打开网址或搜索灵感"
                    className="flex-1 border-none bg-transparent px-3 py-2 text-[14px] text-foreground placeholder:text-muted-foreground/85 focus:outline-none focus:ring-0"
                  />
                  <button
                    type="submit"
                    className="shrink-0 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    前往浏览
                  </button>
                </form>

                {/* Sleek Horizontal Site Dock with Brand Icons */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {QUICK_LAUNCH_SITES.map((site) => (
                    <button
                      key={site.url}
                      type="button"
                      onClick={() => void navigate("load", { url: site.url })}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border/60 bg-card/90 px-3.5 py-1.5 text-[12px] font-medium text-foreground shadow-2xs transition-colors hover:border-border hover:bg-card"
                    >
                      <SiteBrandIcon id={site.id} />
                      <span>{site.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Curated Websites Section (Clean Placeholders Ready for Future Web Curations) */}
            <section className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-foreground">
                  灵感精选
                </h2>
                <span className="text-[12px] text-muted-foreground">
                  常用灵感网页展区 · 敬请期待
                </span>
              </div>

              <div
                data-testid="browser-inspiration-placeholders"
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3"
              >
                {PLACEHOLDER_SLOT_INDICES.map((slot) => (
                  <div
                    key={`placeholder-slot-${slot}`}
                    className="flex aspect-[16/10] items-center justify-center rounded-2xl border border-dashed border-border/75 bg-card/55 backdrop-blur-xs"
                  >
                    <span className="text-[12px] text-muted-foreground/75">精选网页占位</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </main>
      ) : (
        /* ======================================================= */
        /* VIEW 2: Normal Full-Bleed Browser + Optional Docked Drawer */
        /* ======================================================= */
        <main
          className={`relative z-10 flex min-h-0 flex-1 overflow-hidden ${
            isDesktop ? "bg-card" : "bg-secondary/40"
          }`}
        >
          {/* Webpage Viewport */}
          <section
            ref={viewportHostRef}
            className={`relative flex min-w-0 flex-1 overflow-hidden ${
              isDesktop ? "items-stretch justify-stretch" : "items-center justify-center p-4"
            }`}
          >
            {state.loading ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 animate-pulse bg-primary/80"
              />
            ) : null}

            {state.loadError ? (
              <div className="m-auto max-w-md rounded-2xl border border-border/70 bg-card/95 p-6 text-center shadow-sm backdrop-blur-md">
                <div className="text-[15px] font-semibold text-foreground">页面加载失败</div>
                <p className="mt-1.5 break-all text-[12px] text-muted-foreground">
                  {state.loadError}
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void navigate("reload")}
                    className="rounded-full bg-primary px-4 py-1.5 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    重试
                  </button>
                  <button
                    type="button"
                    onClick={() => void navigate("home")}
                    className="rounded-full border border-border/70 bg-card px-4 py-1.5 text-[12px] font-medium text-foreground hover:bg-secondary"
                  >
                    返回首页
                  </button>
                </div>
              </div>
            ) : (
              <div
                ref={stageRef}
                role="application"
                aria-label="内置浏览器视口"
                tabIndex={isAiControlling ? undefined : -1}
                onKeyDown={(event) => {
                  if (isNative || isAiControlling || event.metaKey || event.ctrlKey) return;
                  event.preventDefault();
                  void postInput({
                    type: "input_keyboard",
                    eventType: "keyDown",
                    key: event.key,
                    code: event.code,
                    text: event.key.length === 1 ? event.key : undefined,
                  });
                }}
                onKeyUp={(event) => {
                  if (isNative || isAiControlling || event.metaKey || event.ctrlKey) return;
                  event.preventDefault();
                  void postInput({
                    type: "input_keyboard",
                    eventType: "keyUp",
                    key: event.key,
                    code: event.code,
                  });
                }}
                className={
                  isDesktop
                    ? "group/ai-stage relative h-full w-full overflow-hidden bg-card outline-none"
                    : state.viewportMode === "mobile"
                      ? "group/ai-stage relative aspect-[390/844] h-full max-h-[844px] w-auto overflow-hidden rounded-[28px] border border-border/80 bg-card shadow-[0_12px_36px_rgba(20,21,24,0.08)] outline-none dark:shadow-none"
                      : "group/ai-stage relative h-full w-full max-w-[768px] overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_12px_36px_rgba(20,21,24,0.08)] outline-none dark:shadow-none"
                }
              >
                {!isNative && gridOverlay ? (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-10 grid grid-cols-12 gap-3 px-4"
                  >
                    {Array.from({ length: 12 }, (_, idx) => (
                      <div
                        key={`grid-col-${idx}`}
                        className="h-full border-x border-foreground/[0.08] bg-foreground/[0.025]"
                      />
                    ))}
                  </div>
                ) : null}

                {!isNative ? (
                  <>
                    <img
                      ref={imgRef}
                      alt={state.title || state.url}
                      draggable={false}
                      className={`h-full w-full select-none object-contain object-top ${
                        hasFrame ? "opacity-100" : "opacity-0"
                      } ${isAiControlling ? "cursor-default" : ""}`}
                      onPointerDown={(event) => {
                        if (isAiControlling) return;
                        stageRef.current?.focus();
                        const pos = mapCoords(event.clientX, event.clientY);
                        if (!pos) return;
                        void postInput({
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
                        if (isAiControlling) return;
                        const pos = mapCoords(event.clientX, event.clientY);
                        if (!pos) return;
                        void postInput({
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
                        if (isAiControlling) return;
                        const now = Date.now();
                        if (
                          wheelInFlightRef.current ||
                          moveInFlightRef.current ||
                          now - lastMoveAtRef.current < 90
                        ) {
                          return;
                        }
                        const pos = mapCoords(event.clientX, event.clientY);
                        if (!pos) return;
                        lastMoveAtRef.current = now;
                        moveInFlightRef.current = true;
                        void postInput({
                          type: "input_mouse",
                          eventType: "mouseMoved",
                          x: pos.x,
                          y: pos.y,
                        }).finally(() => {
                          moveInFlightRef.current = false;
                        });
                      }}
                      onWheel={(event) => {
                        if (isAiControlling) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const pos = mapCoords(event.clientX, event.clientY);
                        if (!pos) return;
                        const prev = wheelPendingRef.current;
                        wheelPendingRef.current = {
                          x: pos.x,
                          y: pos.y,
                          deltaX: (prev?.deltaX ?? 0) + event.deltaX,
                          deltaY: (prev?.deltaY ?? 0) + event.deltaY,
                        };
                        if (!wheelInFlightRef.current && wheelTimerRef.current === null) {
                          wheelTimerRef.current = window.setTimeout(flushWheel, 32);
                        }
                      }}
                    />

                    {!hasFrame ? (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-card">
                        <div className="flex items-center gap-2 rounded-full border border-border/60 bg-secondary/75 px-4 py-2 text-[13px] text-muted-foreground">
                          <RefreshCw className="size-3.5 animate-spin" />
                          <span>正在加载网页…</span>
                        </div>
                      </div>
                    ) : null}

                    {aiCursor ? (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
                      >
                        {aiCursor.targetBox ? (
                          <div
                            className="absolute rounded-md border-2 border-foreground/85 bg-primary/10 shadow-[0_0_0_2px_rgba(255,255,255,0.8)] transition-all duration-200 ease-out"
                            style={{
                              left: `${Math.max(0, Math.min(100, (aiCursor.targetBox.x / cursorVw) * 100))}%`,
                              top: `${Math.max(0, Math.min(100, (aiCursor.targetBox.y / cursorVh) * 100))}%`,
                              width: `${Math.max(0, Math.min(100, (aiCursor.targetBox.width / cursorVw) * 100))}%`,
                              height: `${Math.max(0, Math.min(100, (aiCursor.targetBox.height / cursorVh) * 100))}%`,
                            }}
                          />
                        ) : null}
                        <div
                          className="absolute -translate-x-1 -translate-y-1 drop-shadow-[0_4px_12px_rgba(0,0,0,0.3)] transition-all duration-200 ease-out"
                          style={{
                            left: `${Math.max(2, Math.min(98, (aiCursor.x / cursorVw) * 100))}%`,
                            top: `${Math.max(2, Math.min(96, (aiCursor.y / cursorVh) * 100))}%`,
                          }}
                        >
                          {aiCursor.gesture === "click" ? (
                            <span
                              key={`detail-ripple-${aiCursor.seq}`}
                              className="absolute -left-2.5 -top-2.5 size-7 animate-ping rounded-full border-2 border-foreground/80 bg-background/40"
                            />
                          ) : null}
                          <svg viewBox="0 0 24 24" width="28" height="28" fill="none">
                            <path
                              d="M4.5 3.5L19.5 11.4L12.6 13.4L10.3 20.1L4.5 3.5Z"
                              className="fill-foreground stroke-background"
                              strokeWidth="2.2"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <span
                            className={`absolute whitespace-nowrap rounded-full bg-foreground px-2 py-0.5 text-[11px] font-medium text-background shadow-md ${
                              aiCursor.x / cursorVw > 0.7 ? "right-2" : "left-5"
                            } ${aiCursor.y / cursorVh > 0.78 ? "bottom-2" : "top-5"}`}
                          >
                            {detailCursorGestureTag(aiCursor.gesture)}
                          </span>
                        </div>
                      </div>
                    ) : null}

                    {isAiControlling ? (
                      <div
                        aria-hidden="true"
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          notify("AI 正在操作中，悬停下方提示并点击「接管」即可编辑");
                        }}
                        onWheel={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        className="absolute inset-0 z-[15] cursor-default bg-transparent"
                      />
                    ) : null}

                    {isAiControlling || isUserTakenOver ? (
                      <div className="absolute bottom-4 left-1/2 z-30 flex h-9 max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-border/70 bg-card/95 px-3 shadow-lg backdrop-blur-md">
                        <span
                          aria-hidden="true"
                          className={`size-2 shrink-0 rounded-full ${
                            isAiControlling ? "animate-pulse bg-emerald-500" : "bg-emerald-500"
                          }`}
                        />
                        {isAiControlling ? (
                          <Lock className="size-3 shrink-0 text-muted-foreground" />
                        ) : null}
                        <span className="max-w-[280px] truncate text-[12px] font-medium text-foreground">
                          {isAiControlling
                            ? state.aiActivity?.label || "AI 正在操作页面…"
                            : "已由你接管 · 可点击与编辑"}
                        </span>
                        {isAiControlling ? (
                          <>
                            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-all group-hover/ai-stage:hidden">
                              只读观看
                            </span>
                            <button
                              type="button"
                              disabled={takingOver}
                              onClick={() => void handleControlMode("user")}
                              className="hidden h-6.5 items-center gap-1 rounded-full bg-primary px-2.5 text-[11.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-55 group-hover/ai-stage:inline-flex"
                            >
                              <Hand className="size-3" />
                              <span>{takingOver ? "切换中…" : "接管"}</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={takingOver}
                            onClick={() => void handleControlMode("idle")}
                            className="inline-flex h-6.5 items-center gap-1 rounded-full bg-secondary px-2.5 text-[11.5px] font-semibold text-foreground transition-colors hover:bg-secondary/80 disabled:opacity-55"
                          >
                            <Play className="size-3" />
                            <span>{takingOver ? "切换中…" : "交回 AI"}</span>
                          </button>
                        )}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            )}
          </section>

          {/* Right: Docked Frosted Specs & Resource Inspector Drawer (On-Demand) */}
          {inspectorOpen ? (
            <aside
              data-testid="browser-inspector-drawer"
              className="rk-scroll flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border/60 bg-card/95 p-4 backdrop-blur-md"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center rounded-full border border-border/60 bg-secondary/80 p-0.5">
                  <button
                    type="button"
                    onClick={() => setInspectorTab("specs")}
                    className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                      inspectorTab === "specs"
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    提取规范
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorTab("assets")}
                    className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                      inspectorTab === "assets"
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    资源嗅探
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {designSpecs?.viewportWidth || state.viewportWidth}px
                  </span>
                  <button
                    type="button"
                    disabled={sniffing}
                    title="重新嗅探当前页面"
                    aria-label="重新嗅探当前页面"
                    onClick={() => void fetchDesignSniff(state.url, true)}
                    className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40"
                  >
                    <RefreshCw className={`size-3 ${sniffing ? "animate-spin" : ""}`} />
                  </button>
                  <button
                    type="button"
                    title="收起面板"
                    aria-label="收起面板"
                    onClick={() => setInspectorOpen(false)}
                    className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>

              {inspectorTab === "specs" ? (
                /* TAB 1: 提取规范 (Colors + Typography + AI Layout) */
                <div className="flex flex-col gap-4">
                  {/* 1. Extracted Color Palette */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-foreground">页面配色提取</span>
                      <button
                        type="button"
                        onClick={handleSavePaletteToCanvas}
                        className="whitespace-nowrap text-[12px] font-medium text-muted-foreground hover:text-foreground"
                      >
                        存为色板
                      </button>
                    </div>

                    {sniffing && !designSpecs ? (
                      <div className="grid grid-cols-5 gap-2">
                        {Array.from({ length: 5 }, (_, idx) => (
                          <div
                            key={`swatch-skel-${idx}`}
                            className="h-10 animate-pulse rounded-lg bg-secondary"
                          />
                        ))}
                      </div>
                    ) : designSpecs && designSpecs.colors.length > 0 ? (
                      <div className="grid grid-cols-5 gap-2">
                        {designSpecs.colors.slice(0, 5).map((swatch) => (
                          <button
                            key={swatch.hex}
                            type="button"
                            onClick={() => void handleCopyColor(swatch.hex)}
                            title={`${swatch.hex}（${swatch.role}）`}
                            aria-label={`复制色值 ${swatch.hex}`}
                            style={{ backgroundColor: swatch.hex }}
                            className="h-10 rounded-lg border border-border/70 shadow-2xs transition-transform hover:scale-105"
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 rounded-lg bg-secondary/60 px-3 py-2 text-[12px] text-muted-foreground">
                        <Palette className="size-3.5 shrink-0" />
                        <span>暂未检测到页面配色，可点击右上角刷新重试</span>
                      </div>
                    )}

                    <span className="font-mono text-[11px] text-muted-foreground">
                      {copiedColorHex
                        ? `已复制色值 ${copiedColorHex}`
                        : "点击任意色块复制 Hex 色值"}
                    </span>
                  </div>

                  {/* 2. Detected Typography */}
                  <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
                    <span className="text-[12px] font-medium text-foreground">字体与字阶规范</span>
                    <div className="flex flex-col gap-1.5 rounded-xl bg-secondary/70 p-3">
                      {designSpecs && designSpecs.fonts.length > 0 ? (
                        designSpecs.fonts.map((font) => (
                          <div
                            key={`${font.role}-${font.family}`}
                            className="flex items-center justify-between gap-2"
                          >
                            <span
                              className={`truncate ${
                                font.role === "display"
                                  ? "text-[13px] font-semibold text-foreground"
                                  : "text-[12px] text-muted-foreground"
                              }`}
                            >
                              {font.family} ({roleLabel(font.role)})
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                              {font.sizePx} / {font.weight}
                            </span>
                          </div>
                        ))
                      ) : (
                        <span className="text-[12px] text-muted-foreground">
                          {sniffing ? "正在分析网页字体规范…" : "暂未识别到显式字体样式"}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 3. AI Structural Breakdown CTA */}
                  <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3">
                    <span className="text-[12px] font-medium text-foreground">
                      AI 布局与规范复刻
                    </span>
                    <p className="text-[12px] leading-relaxed text-muted-foreground">
                      {designSpecs?.layoutSummary ||
                        (sniffing
                          ? "正在扫描页面区块、网格分布与交互元素…"
                          : "已准备就绪，可将当前页面设计规范提炼并写入画布卡片。")}
                    </p>

                    <button
                      type="button"
                      onClick={handleSpawnSpecsToCanvas}
                      className="flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-primary py-2.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                    >
                      <Sparkles className="size-3.5" />
                      <span>AI 提取规范并入画布</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={capturing}
                        onClick={() => void handleCaptureToCanvas(true)}
                        className="flex items-center justify-center gap-1 whitespace-nowrap rounded-full border border-border/70 bg-secondary/50 px-2.5 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
                      >
                        <Camera className="size-3" />
                        <span>{capturing ? "截屏中…" : "整页截屏"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleExtractTextToCanvas}
                        className="flex items-center justify-center gap-1 whitespace-nowrap rounded-full border border-border/70 bg-secondary/50 px-2.5 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
                      >
                        <FileText className="size-3" />
                        <span>提取正文</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={savingSpecsLibrary}
                      onClick={() => void handleSaveSpecsToLibrary()}
                      className="flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border/70 bg-secondary/60 py-2 text-[12px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
                    >
                      <FolderPlus className="size-3.5" />
                      <span>{savingSpecsLibrary ? "保存中…" : "存规范到资料库"}</span>
                    </button>

                    {onStageText ? (
                      <button
                        type="button"
                        onClick={handleSendSpecsToAi}
                        className="flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border/70 bg-card py-2 text-[12px] font-medium text-foreground transition-colors hover:bg-secondary"
                      >
                        <Send className="size-3" />
                        <span>发给 AI 助手复刻</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                /* TAB 2: 资源嗅探 (Images & Page Media Assets) */
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-foreground">
                      页面图片与媒体 ({extractedImages.length})
                    </span>
                    {extractedImages.length > 0 ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={batchSavingLibrary}
                          onClick={() => void handleBatchSaveLibraryImages()}
                          className="whitespace-nowrap text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-45"
                        >
                          {batchSavingLibrary ? "存库中…" : "存资料库"}
                        </button>
                        <button
                          type="button"
                          disabled={batchSavingImages}
                          onClick={() => void handleBatchSaveImages()}
                          className="whitespace-nowrap text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-45"
                        >
                          {batchSavingImages ? "采集中…" : "全部入画布"}
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {sniffing && extractedImages.length === 0 ? (
                    <div className="grid grid-cols-2 gap-2">
                      {Array.from({ length: 4 }, (_, idx) => (
                        <div
                          key={`asset-skel-${idx}`}
                          className="aspect-video animate-pulse rounded-lg bg-secondary"
                        />
                      ))}
                    </div>
                  ) : extractedImages.length > 0 ? (
                    <div className="grid grid-cols-2 gap-2">
                      {extractedImages.slice(0, 24).map((img) => (
                        <div
                          key={img.src}
                          className="overflow-hidden rounded-lg border border-border/60 bg-secondary/60"
                        >
                          <img
                            src={img.src}
                            alt={img.alt || "网页图片"}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="block aspect-video w-full object-cover"
                          />
                          <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                            <button
                              type="button"
                              disabled={batchSavingLibrary}
                              onClick={() => handleSaveExtractedImageToLibrary(img)}
                              className="rounded-full px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground disabled:opacity-45"
                            >
                              资料库
                            </button>
                            <button
                              type="button"
                              disabled={savingImageUrl === img.src || batchSavingImages}
                              onClick={() => void handleSaveExtractedImage(img)}
                              className="rounded-full bg-card px-2 py-0.5 text-[10px] font-semibold text-foreground shadow-2xs transition-colors hover:bg-primary hover:text-primary-foreground disabled:opacity-45"
                            >
                              {savingImageUrl === img.src ? "采集中" : "入画布"}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-secondary/60 p-4 text-center text-[12px] text-muted-foreground">
                      当前页面暂未检测到可直接抓取的大图，可直接整页截屏采集。
                    </div>
                  )}

                  {extractedImages.length > 0 ? (
                    <button
                      type="button"
                      disabled={batchSavingImages}
                      onClick={() => void handleBatchSaveImages()}
                      className="flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-primary py-2.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
                    >
                      <Images className="size-3.5" />
                      <span>
                        {batchSavingImages
                          ? "正在批量采集…"
                          : `批量采回当前画布 (${Math.min(extractedImages.length, 6)})`}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={capturing}
                      onClick={() => void handleCaptureToCanvas(true)}
                      className="flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-primary py-2.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
                    >
                      <Camera className="size-3.5" />
                      <span>{capturing ? "截屏中…" : "整页截屏采回画布"}</span>
                    </button>
                  )}
                </div>
              )}
            </aside>
          ) : null}
        </main>
      )}

      {collectDraft ? (
        <LoomAssetPreviewModal
          open
          itemKey={collectDraft.imageUrl || collectDraft.pageUrl || collectDraft.name}
          title="保存到个人素材库"
          subtitleSpecs={[
            formatCompactUrl(collectDraft.pageUrl),
            collectNaturalDim ? `${collectNaturalDim.w} × ${collectNaturalDim.h}` : "",
            "网页采集",
          ].filter(Boolean)}
          categoryBadge="保存表单"
          stageBadgeLeft={formatCompactUrl(collectDraft.pageUrl) || "网页采集"}
          stageBadgeRight={
            collectNaturalDim ? `${collectNaturalDim.w} × ${collectNaturalDim.h}` : undefined
          }
          stageMode={collectDraft.kind === "image" ? "image" : "framed"}
          allowZoom={collectDraft.kind === "image"}
          allowFullscreen={collectDraft.kind === "image"}
          onClose={() => {
            if (!savingCollect) setCollectDraft(null);
          }}
          stageContent={
            collectDraft.kind === "image" ? (
              collectDraft.image?.base64 || collectDraft.imageUrl ? (
                <img
                  src={
                    collectDraft.image?.base64
                      ? `data:${collectDraft.image.mime};base64,${collectDraft.image.base64}`
                      : collectDraft.imageUrl
                  }
                  alt={collectDraft.name}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                      setCollectNaturalDim({ w: el.naturalWidth, h: el.naturalHeight });
                    }
                  }}
                  className="block max-h-[min(520px,64vh)] w-auto max-w-full object-contain"
                />
              ) : (
                <div className="flex h-64 w-80 items-center justify-center text-body-sm text-muted-foreground">
                  暂无预览图
                </div>
              )
            ) : (
              <div className="max-h-[min(460px,56vh)] w-full max-w-xl overflow-y-auto whitespace-pre-wrap rounded-2xl border border-border/50 bg-card p-6 text-[14px] leading-relaxed text-foreground shadow-xs">
                {collectDraft.text}
              </div>
            )
          }
          fullscreenContent={
            collectDraft.kind === "image" &&
            (collectDraft.image?.base64 || collectDraft.imageUrl) ? (
              <img
                src={
                  collectDraft.image?.base64
                    ? `data:${collectDraft.image.mime};base64,${collectDraft.image.base64}`
                    : collectDraft.imageUrl
                }
                alt={collectDraft.name}
                draggable={false}
                referrerPolicy="no-referrer"
                className="block max-h-[88vh] max-w-[90vw] rounded-xl object-contain shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
              />
            ) : undefined
          }
          footerLeft="保存后可在左侧「资料库」随时复用"
          footerRight={
            /^https?:\/\//i.test(collectDraft.pageUrl) ? (
              <a
                href={collectDraft.pageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-foreground transition-colors hover:underline"
              >
                <span>在原站点查看</span>
                <ExternalLink className="size-3.5" strokeWidth={1.8} />
              </a>
            ) : null
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveCollectDraftToLibrary();
            }}
            className="flex flex-col gap-3.5"
          >
            <AssetEditorialCard
              title="素材档案信息"
              action={
                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      aria-label={`${star} 星`}
                      onClick={() =>
                        setCollectDraft((prev) =>
                          prev ? { ...prev, rating: prev.rating === star ? 0 : star } : null,
                        )
                      }
                      className="p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <Star
                        className={`size-3.5 ${
                          star <= collectDraft.rating ? "fill-amber-400 text-amber-500" : ""
                        }`}
                      />
                    </button>
                  ))}
                </div>
              }
            >
              <div className="flex flex-col gap-2.5">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted-foreground">素材名称</span>
                  <input
                    type="text"
                    required
                    value={collectDraft.name}
                    onChange={(e) =>
                      setCollectDraft((prev) => (prev ? { ...prev, name: e.target.value } : null))
                    }
                    placeholder="给这项参考素材起个好找的名字"
                    className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-muted-foreground">视觉风格</span>
                    <input
                      type="text"
                      value={collectDraft.style}
                      onChange={(e) =>
                        setCollectDraft((prev) =>
                          prev ? { ...prev, style: e.target.value } : null,
                        )
                      }
                      placeholder="如：复古·印刷"
                      className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-muted-foreground">适用用途</span>
                    <input
                      type="text"
                      value={collectDraft.usage}
                      onChange={(e) =>
                        setCollectDraft((prev) =>
                          prev ? { ...prev, usage: e.target.value } : null,
                        )
                      }
                      placeholder="如：海报·品牌"
                      className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                    />
                  </label>
                </div>

                {librarySpaces.length > 0 ? (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-muted-foreground">存入空间</span>
                    <select
                      value={collectDraft.spaceId}
                      onChange={(e) =>
                        setCollectDraft((prev) =>
                          prev ? { ...prev, spaceId: e.target.value } : null,
                        )
                      }
                      className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                    >
                      <option value="">默认空间</option>
                      {librarySpaces.map((sp) => (
                        <option key={sp.id} value={sp.id}>
                          {sp.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    标签（逗号分隔）
                  </span>
                  <input
                    type="text"
                    value={collectDraft.tagsText}
                    onChange={(e) =>
                      setCollectDraft((prev) =>
                        prev ? { ...prev, tagsText: e.target.value } : null,
                      )
                    }
                    placeholder="平面设计, 海报, 构图参考"
                    className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted-foreground">说明 / 备注</span>
                  <textarea
                    rows={2}
                    value={collectDraft.description}
                    onChange={(e) =>
                      setCollectDraft((prev) =>
                        prev ? { ...prev, description: e.target.value } : null,
                      )
                    }
                    placeholder="记录为什么收藏这项内容，方便以后检索…"
                    className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                  />
                </label>

                <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[12px] text-foreground">
                  <input
                    type="checkbox"
                    checked={collectDraft.autoAnalyze}
                    onChange={(e) =>
                      setCollectDraft((prev) =>
                        prev ? { ...prev, autoAnalyze: e.target.checked } : null,
                      )
                    }
                    className="size-3.5 rounded accent-primary"
                  />
                  <span>保存后自动开启 AI 分析（自动补全标签与视觉提示词）</span>
                </label>
              </div>
            </AssetEditorialCard>

            {collectSaveError ? (
              <p className="rounded-xl bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
                {collectSaveError}
              </p>
            ) : null}

            <div className="flex flex-col gap-2">
              <AssetPrimaryButton type="submit" disabled={savingCollect}>
                {savingCollect ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <BookmarkPlus className="size-4" strokeWidth={1.8} />
                )}
                <span>{savingCollect ? "正在保存到素材库…" : "确认保存到素材库"}</span>
              </AssetPrimaryButton>
              <AssetSecondaryButton
                disabled={savingCollect}
                onClick={() => setCollectDraft(null)}
                className="w-full"
              >
                <span>取消</span>
              </AssetSecondaryButton>
            </div>
          </form>
        </LoomAssetPreviewModal>
      ) : null}
    </div>
  );
}
